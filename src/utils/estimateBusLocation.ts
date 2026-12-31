import { getDistance } from "./index";

export interface StopCoord {
  lat: number;
  lng: number;
}

export interface EstimatedBus {
  lat: number;
  lng: number;
  bearing: number;
  confidence: number;
  nextStopSeq: number;
  etaMinutes: number;
  /** Arrival time (ms) at the next stop. */
  nextArrival: number;
  /** Arrival time (ms) at the previous stop (segment anchor). */
  prevArrival: number;
  /** Route progress in stop-index units (segment index + fraction 0..1). */
  progress: number;
  /** True while the marker is held at a stop (dwell). */
  dwelling: boolean;
}

type Waypoint = [number, number]; // [lng, lat]

function normalizeWaypoints(
  waypoints: unknown
): Waypoint[] | null {
  if (!Array.isArray(waypoints) || waypoints.length === 0) return null;
  const flat: Waypoint[] = [];
  for (const item of waypoints) {
    if (
      Array.isArray(item) &&
      item.length >= 2 &&
      typeof item[0] === "number" &&
      typeof item[1] === "number"
    ) {
      flat.push([item[0], item[1]]);
    } else if (Array.isArray(item)) {
      for (const sub of item) {
        if (
          Array.isArray(sub) &&
          sub.length >= 2 &&
          typeof sub[0] === "number" &&
          typeof sub[1] === "number"
        ) {
          flat.push([sub[0], sub[1]]);
        }
      }
    }
  }
  return flat.length >= 2 ? flat : null;
}

function nearestIndex(points: Waypoint[], lng: number, lat: number): number {
  let best = -1;
  let bestDist = Infinity;
  points.forEach((p, idx) => {
    const d = (p[0] - lng) * (p[0] - lng) + (p[1] - lat) * (p[1] - lat);
    if (d < bestDist) {
      bestDist = d;
      best = idx;
    }
  });
  return best;
}

function segmentPoints(
  stops: StopCoord[],
  waypoints: Waypoint[] | null,
  i: number
): Waypoint[] {
  const fallback: Waypoint[] = [
    [stops[i].lng, stops[i].lat],
    [stops[i + 1].lng, stops[i + 1].lat],
  ];
  if (!waypoints) return fallback;
  const startIdx = nearestIndex(waypoints, stops[i].lng, stops[i].lat);
  const endIdx = nearestIndex(waypoints, stops[i + 1].lng, stops[i + 1].lat);
  if (startIdx < 0 || endIdx < 0 || startIdx === endIdx) return fallback;
  let slice: Waypoint[];
  if (startIdx < endIdx) {
    slice = waypoints.slice(startIdx, endIdx + 1);
  } else {
    slice = waypoints.slice(endIdx, startIdx + 1).reverse();
  }
  if (slice.length < 2) return fallback;
  return slice;
}

/** Shortest-path angle interpolation, handling 359° → 0° wrap-around. */
export function interpolateBearing(a: number, b: number, t: number): number {
  const diff = ((b - a + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

function bearingBetween(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): number {
  const φ1 = (fromLat * Math.PI) / 180;
  const φ2 = (toLat * Math.PI) / 180;
  const Δλ = ((toLng - fromLng) * Math.PI) / 180;
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x =
    Math.cos(φ1) * Math.sin(φ2) -
    Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  const θ = Math.atan2(y, x);
  return ((θ * 180) / Math.PI + 360) % 360;
}

function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Order-preserving greedy matching: pair each next-stop arrival with the
 * largest unused prev-stop arrival that is still before it. This keeps
 * matching stable when some buses terminate mid-route (they simply stay
 * unmatched) instead of shifting every subsequent index.
 * `isPlausible` rejects pairs whose implied travel time is impossible for
 * the segment (e.g. a previous-stop ETA from a different bus).
 */
function matchPairs(
  prevTimes: number[],
  nextTimes: number[],
  now: number,
  isPlausible?: (prev: number, next: number) => boolean
): { prev: number; next: number }[] {
  const pairs: { prev: number; next: number }[] = [];
  const used = new Set<number>();
  for (const n of nextTimes) {
    let best = -1;
    for (let k = 0; k < prevTimes.length; k++) {
      if (used.has(k)) continue;
      const p = prevTimes[k];
      if (p >= n) continue;
      if (n - p > 60 * 60 * 1000) continue; // implausible gap (> 1h)
      if (p < now - 60 * 60 * 1000) continue; // stale
      if (isPlausible && !isPlausible(p, n)) continue;
      if (best === -1 || p > prevTimes[best]) best = k;
    }
    if (best !== -1) {
      used.add(best);
      pairs.push({ prev: prevTimes[best], next: n });
    }
  }
  pairs.sort((a, b) => a.prev - b.prev);
  return pairs;
}

export function estimateBusLocations(
  stops: StopCoord[] | null | undefined,
  waypoints: unknown,
  stopEtas: Array<Array<{ eta: string }> | null | undefined> | null | undefined,
  now: number = Date.now()
): EstimatedBus[] {
  if (!Array.isArray(stops) || stops.length < 2) return [];
  if (!Array.isArray(stopEtas)) return [];

  const wp = normalizeWaypoints(waypoints);
  const hasWaypoints = wp !== null;

  // Parse ETA timestamps per stop.
  const timesByStop: number[][] = stops.map((_, idx) => {
    const arr = stopEtas[idx];
    if (!Array.isArray(arr)) return [];
    const times = arr
      .map((e) => (e && typeof e.eta === "string" ? new Date(e.eta).getTime() : NaN))
      .filter((t) => Number.isFinite(t));
    return Array.from(new Set(times)).sort((a, b) => a - b);
  });

  // Build segment geometry once.
  const segments: {
    pts: Waypoint[];
    cumDist: number[];
    totalDist: number;
    pairs: { prev: number; next: number }[];
    expectedDuration: number;
  }[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    const pts = segmentPoints(stops, wp, i);
    const cumDist: number[] = [0];
    for (let j = 1; j < pts.length; j++) {
      const from = { lat: pts[j - 1][1], lng: pts[j - 1][0] };
      const to = { lat: pts[j][1], lng: pts[j][0] };
      cumDist.push(cumDist[j - 1] + getDistance(from, to));
    }
    segments.push({
      pts,
      cumDist,
      totalDist: cumDist[cumDist.length - 1],
      pairs: [],
      expectedDuration: 0,
    });
  }

  // Implied speed must be roughly bus-like (2.5 km/h .. 108 km/h). This
  // rejects pairings where the previous-stop ETA belongs to another bus
  // (e.g. one that already left the stop, so it is missing from the API).
  const isPlausible = (segIdx: number, p: number, n: number) => {
    const durSec = (n - p) / 1000;
    if (!(durSec > 0)) return false;
    const dist = segments[segIdx].totalDist;
    if (dist <= 1) return durSec <= 3600;
    const speed = dist / durSec; // m/s
    return speed >= 0.7 && speed <= 30;
  };

  // First pass: plausible pairs per segment, and typical travel speed.
  const speedSamples: number[] = [];
  for (let i = 0; i < segments.length; i++) {
    const pairs = matchPairs(
      timesByStop[i],
      timesByStop[i + 1],
      now,
      (p, n) => isPlausible(i, p, n)
    );
    segments[i].pairs = pairs;
    const dist = segments[i].totalDist;
    if (dist > 1) {
      for (const { prev, next } of pairs) {
        const durSec = (next - prev) / 1000;
        if (durSec > 0) speedSamples.push(dist / durSec);
      }
    }
  }
  const typicalSpeed = Number.isFinite(median(speedSamples))
    ? median(speedSamples)
    : 5.5; // ~20 km/h fallback

  // Expected segment duration: median of this segment's plausible pairs,
  // else distance / typical route speed (min 30s).
  for (const seg of segments) {
    const durations = seg.pairs.map(({ prev, next }) => (next - prev) / 1000);
    if (durations.length > 0) {
      seg.expectedDuration = median(durations);
    } else {
      seg.expectedDuration = Math.max(
        30,
        seg.totalDist > 1 ? seg.totalDist / typicalSpeed : 30
      );
    }
  }

  const result: EstimatedBus[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const { pts, cumDist, totalDist } = seg;

    // Add synthetic pairs for next-stop arrivals with no previous-stop ETA
    // (the API drops a stop's ETA once the bus leaves). Assume the bus took
    // the segment's expected duration to reach this stop.
    const matchedNext = new Set(seg.pairs.map((p) => p.next));
    const pairs = [...seg.pairs];
    const expectedDurMs = seg.expectedDuration * 1000;
    for (const n of timesByStop[i + 1]) {
      if (matchedNext.has(n)) continue;
      if (n < now) continue; // already arrived / expired
      const prev = n - expectedDurMs;
      if (prev > now) continue; // still upstream of this segment
      pairs.push({ prev, next: n });
    }

    const isLastSegment = i === stops.length - 2;

    for (const { prev, next } of pairs) {
      const denom = next - prev;
      if (!(denom > 0)) continue;
      const tRaw = (now - prev) / denom;
      if (!Number.isFinite(tRaw)) continue;

      // Dwell window (~0.15 of segment duration, capped ~20s).
      const dwellMs = Math.min(20000, Math.max(0, 0.15 * denom));
      const d = denom > 0 ? Math.min(0.4, dwellMs / denom) : 0;

      // Only emit when genuinely on this segment. A non-final segment ends
      // exactly at its next stop's arrival time: the following segment then
      // takes over at that same stop. This keeps a bus that crosses a stop
      // from being emitted by two segments at once (which showed two icons).
      // The final segment keeps the post-arrival hold at the terminus.
      if (tRaw < 0) continue;
      const maxTRaw = isLastSegment ? 1 + d : 1;
      if (tRaw > maxTRaw) continue;

      let dwelling = false;
      let travelU = 0;
      if (tRaw <= d) {
        travelU = 0;
        dwelling = true;
      } else if (tRaw >= 1 - d) {
        travelU = 1;
        dwelling = true;
      } else {
        const span = 1 - 2 * d;
        const u = span > 0 ? (tRaw - d) / span : 0.5;
        const uc = Math.min(1, Math.max(0, u));
        const eased =
          uc < 0.5
            ? 4 * uc * uc * uc
            : 1 - Math.pow(-2 * uc + 2, 3) / 2;
        // A pure cubic ease parks the marker on the next stop long before
        // arrival (the last 10% of time covers under 1% of the distance), so
        // the icon looks already at the stop while the ETA still shows
        // "1 min". Use a mostly linear glide with a light ease at both ends.
        travelU = 0.8 * uc + 0.2 * eased;
        dwelling = false;
      }

      const t = dwelling ? (travelU === 0 ? 0 : 1) : travelU;

      let lat: number;
      let lng: number;
      if (totalDist <= 0) {
        if (travelU <= 0) {
          lat = pts[0][1];
          lng = pts[0][0];
        } else {
          lat = pts[pts.length - 1][1];
          lng = pts[pts.length - 1][0];
        }
      } else {
        const target = t * totalDist;
        let idx = 0;
        while (idx < cumDist.length - 2 && cumDist[idx + 1] < target) {
          idx++;
        }
        const segStartDist = cumDist[idx];
        const segEndDist = cumDist[idx + 1];
        const segLen = segEndDist - segStartDist;
        const segT = segLen > 0 ? (target - segStartDist) / segLen : 0;
        const a = pts[idx];
        const b = pts[idx + 1];
        lng = a[0] + (b[0] - a[0]) * segT;
        lat = a[1] + (b[1] - a[1]) * segT;
      }

      // If dwelling at a stop, snap exactly to that stop's coordinate.
      if (dwelling) {
        if (travelU <= 0) {
          lat = stops[i].lat;
          lng = stops[i].lng;
        } else {
          lat = stops[i + 1].lat;
          lng = stops[i + 1].lng;
        }
      }

      // Bearing: tangent along the polyline segment at the current position.
      let bearing = 0;
      if (pts.length >= 2) {
        if (dwelling) {
          bearing = bearingBetween(
            stops[i].lat,
            stops[i].lng,
            stops[i + 1].lat,
            stops[i + 1].lng
          );
        } else {
          let idx = 0;
          if (totalDist > 0) {
            const target = t * totalDist;
            while (idx < cumDist.length - 2 && cumDist[idx + 1] < target) {
              idx++;
            }
          }
          const a = pts[idx];
          const b = pts[idx + 1] ?? pts[idx];
          if (
            !(Math.abs(b[1] - a[1]) < 1e-12 && Math.abs(b[0] - a[0]) < 1e-12)
          ) {
            bearing = bearingBetween(a[1], a[0], b[1], b[0]);
          } else {
            bearing = bearingBetween(
              stops[i].lat,
              stops[i].lng,
              stops[i + 1].lat,
              stops[i + 1].lng
            );
          }
        }
      }

      result.push({
        lat,
        lng,
        bearing,
        confidence: hasWaypoints ? 0.85 : 0.6,
        nextStopSeq: i + 1,
        etaMinutes: Math.max(0, (next - now) / 60000),
        nextArrival: next,
        prevArrival: prev,
        progress: i + Math.min(1, Math.max(0, tRaw)),
        dwelling,
      });
    }
  }

  // Collapse stacked markers at the same stop (e.g. one segment holding at
  // the stop while the next segment also starts there). Prefer the marker
  // that is further along the route.
  const byPos = new Map<string, EstimatedBus>();
  for (const bus of result) {
    const k = `${bus.lat.toFixed(5)},${bus.lng.toFixed(5)}`;
    const existing = byPos.get(k);
    if (!existing || bus.nextStopSeq > existing.nextStopSeq) {
      byPos.set(k, bus);
    }
  }
  return Array.from(byPos.values());
}

/** How long a missing bus stays visible before it starts to fade out. */
export const BUS_GRACE_MS = 60000;

/** Max difference in ETA anchor time for two observations to be the same bus. */
const MATCH_WINDOW_MS = 5 * 60 * 1000;
/** Max route progress jump (in stops) for two observations to be the same bus. */
const MAX_PROGRESS_JUMP = 1.5;

export interface TrackedEstimatedBus extends EstimatedBus {
  /** Stable id that survives ETA refreshes, stop handoffs and short drop-outs. */
  id: string;
  /** Time (ms) when this bus was last present in fresh estimates. */
  lastSeen: number;
}

export interface BusTrackerState {
  buses: TrackedEstimatedBus[];
  nextId: number;
}

export function createBusTracker(): BusTrackerState {
  return { buses: [], nextId: 1 };
}

/**
 * Compare the ETA anchor of an estimate with a tracked bus. Buses on the
 * same segment share the next-stop arrival. Across a segment handoff, the
 * new estimate's previous-stop arrival must match the old next-stop arrival.
 */
function anchorTimeDiff(a: EstimatedBus, b: EstimatedBus): number {
  if (a.nextStopSeq === b.nextStopSeq) {
    return Math.abs(a.nextArrival - b.nextArrival);
  }
  if (a.nextStopSeq === b.nextStopSeq + 1) {
    return Math.abs(a.prevArrival - b.nextArrival);
  }
  if (a.nextStopSeq === b.nextStopSeq - 1) {
    return Math.abs(a.nextArrival - b.prevArrival);
  }
  return Infinity;
}

/**
 * Match each fresh estimate to the closest tracked bus by route progress,
 * gated by the expected travel window (ETA anchor time). Unmatched tracked
 * buses stay in the state as stale until the grace period ends.
 */
export function trackEstimatedBuses(
  state: BusTrackerState,
  estimates: EstimatedBus[],
  now: number,
  graceMs: number = BUS_GRACE_MS
): TrackedEstimatedBus[] {
  const alive = state.buses.filter((b) => now - b.lastSeen <= graceMs);
  const used = new Set<string>();
  const fresh: TrackedEstimatedBus[] = [];

  for (const est of estimates) {
    let best: TrackedEstimatedBus | null = null;
    let bestCost = Infinity;
    for (const cand of alive) {
      if (used.has(cand.id)) continue;
      const progressDiff = Math.abs(est.progress - cand.progress);
      if (progressDiff > MAX_PROGRESS_JUMP) continue;
      const timeDiff = anchorTimeDiff(est, cand);
      if (timeDiff > MATCH_WINDOW_MS) continue;
      // Progress is the main signal; anchor time breaks near-ties.
      const cost = progressDiff * 1000 + timeDiff / 60000;
      if (cost < bestCost) {
        bestCost = cost;
        best = cand;
      }
    }
    if (best) {
      used.add(best.id);
      fresh.push({ ...est, id: best.id, lastSeen: now });
    } else {
      fresh.push({ ...est, id: `bus-${state.nextId++}`, lastSeen: now });
    }
  }

  const stale = alive.filter((b) => !used.has(b.id));
  state.buses = [...fresh, ...stale];
  return state.buses;
}

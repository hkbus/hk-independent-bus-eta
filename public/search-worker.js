const R = 6371e3; // metres

const getDistance = (a, b) => {
  const φ1 = (a.lat * Math.PI) / 180;
  const φ2 = (b.lat * Math.PI) / 180;
  const Δφ = ((b.lat - a.lat) * Math.PI) / 180;
  const Δλ = ((b.lng - a.lng) * Math.PI) / 180;

  const aa =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));
  return R * c;
};

// Fast equirectangular filter before computing exact haversine distance
const getStopsWithin = (stopList, stopIds, target, maxDist) => {
  const latPad = maxDist / 110540;
  const lngPad = maxDist / (111320 * Math.max(0.2, Math.cos((target.lat * Math.PI) / 180)));
  const hits = [];
  for (let i = 0; i < stopIds.length; i++) {
    const id = stopIds[i];
    const loc = stopList[id]?.location;
    if (!loc) continue;
    if (
      Math.abs(loc.lat - target.lat) > latPad ||
      Math.abs(loc.lng - target.lng) > lngPad
    ) {
      continue;
    }
    const dist = getDistance(loc, target);
    if (dist <= maxDist) {
      hits.push({ stopId: id, dist });
    }
  }
  return hits;
};

const pickCanonicalStops = (route) => {
  const entries = Object.entries(route.stops || {}).filter(
    ([, arr]) => Array.isArray(arr) && arr.length > 0
  );
  if (entries.length === 0) return { co: "", stops: [] };
  let best = entries[0];
  for (let i = 1; i < entries.length; i++) {
    if (entries[i][1].length > best[1].length) best = entries[i];
  }
  return { co: best[0], stops: best[1] };
};

const parseFare = (route, onIdx, isHoliday) => {
  const list =
    isHoliday && Array.isArray(route.faresHoliday) && route.faresHoliday.length > onIdx
      ? route.faresHoliday
      : route.fares;
  if (!Array.isArray(list) || list[onIdx] == null || list[onIdx] === "") {
    return null;
  }
  const num = parseFloat(String(list[onIdx]).replace(/[^0-9.]/g, ""));
  return Number.isFinite(num) ? num : null;
};

const estimateWalkMin = (meters) => Math.max(1, Math.round(meters / 75));

const estimateRideMin = (co, route, stopList, stops, on, off) => {
  const stopCount = Math.max(1, off - on);
  let dist = 0;
  let weightedTime = 0;
  for (let i = on; i < off; i++) {
    const a = stopList[stops[i]]?.location;
    const b = stopList[stops[i + 1]]?.location;
    if (!a || !b) continue;
    const seg = getDistance(a, b);
    dist += seg;
    if (co === "mtr") {
      const spd = seg > 2500 ? 1200 : seg > 1200 ? 950 : 650;
      weightedTime += seg / spd + 0.6;
    } else if (co === "lightRail") {
      weightedTime += seg / 420 + 0.6;
    } else if (co && co.startsWith("gmb")) {
      const spd = seg > 1500 ? 650 : seg > 600 ? 450 : 350;
      weightedTime += seg / spd + 0.4;
    } else if (co === "sunferry" || co === "hkkf" || co === "fortuneferry") {
      weightedTime += seg / 420 + 0.8;
    } else {
      // Buses: express/highway segments move much faster than urban stops
      const spd = seg > 1500 ? 750 : seg > 600 ? 460 : 300;
      weightedTime += seg / spd + 0.6;
    }
  }

  // Prefer official full-route journey time (`jt`) when available (most KMB/CTB/NLB routes)
  const jtMin = Number(route?.jt);
  if (Number.isFinite(jtMin) && jtMin > 0 && stops.length > 1) {
    let totalDist = 0;
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stopList[stops[i]]?.location;
      const b = stopList[stops[i + 1]]?.location;
      if (a && b) totalDist += getDistance(a, b);
    }
    if (totalDist > 0 && dist > 0) {
      const distRatio = dist / totalDist;
      const stopRatio = stopCount / (stops.length - 1);
      const scaled = jtMin * (0.75 * distRatio + 0.25 * stopRatio);
      return Math.max(2, Math.round(scaled));
    }
  }

  if (weightedTime > 0) {
    return Math.max(2, Math.round(weightedTime));
  }
  return Math.max(2, Math.round(stopCount * 2.5));
};

const buildItinerary = (
  routeList,
  stopList,
  start,
  end,
  legsSpec,
  isHoliday
) => {
  const legs = [];
  let totalWalkMeters = 0;
  let totalRideMin = 0;
  let totalWalkMin = 0;
  let totalFare = 0;
  let hasAllFares = true;

  const firstSpec = legsSpec[0];
  const firstMeta = pickCanonicalStops(routeList[firstSpec.routeId]);
  const firstOnLoc = stopList[firstMeta.stops[firstSpec.on]].location;
  const startWalkM = Math.round(getDistance(start, firstOnLoc));
  const startWalkMin = estimateWalkMin(startWalkM);
  totalWalkMeters += startWalkM;
  totalWalkMin += startWalkMin;
  legs.push({
    type: "walk",
    from: start,
    to: firstOnLoc,
    distanceMeters: startWalkM,
    estMin: startWalkMin,
    labelKey: "origin",
  });

  for (let i = 0; i < legsSpec.length; i++) {
    const spec = legsSpec[i];
    const route = routeList[spec.routeId];
    const { co, stops } = pickCanonicalStops(route);
    const fare = parseFare(route, spec.on, isHoliday);
    if (fare === null) hasAllFares = false;
    else totalFare += fare;

    const estRideMin = estimateRideMin(
      co,
      route,
      stopList,
      stops,
      spec.on,
      spec.off
    );
    totalRideMin += estRideMin;

    const transitKey = `${spec.routeId}-${spec.on}-${spec.off}-${i}`;
    legs.push({
      type: "transit",
      key: transitKey,
      routeId: spec.routeId,
      route: route.route || spec.routeId.split("-")[0],
      co,
      on: spec.on,
      off: spec.off,
      stopIds: stops.slice(spec.on, spec.off + 1),
      stopCount: spec.off - spec.on,
      estRideMin,
      fare,
    });

    const offLoc = stopList[stops[spec.off]].location;
    if (i < legsSpec.length - 1) {
      const nextSpec = legsSpec[i + 1];
      const nextMeta = pickCanonicalStops(routeList[nextSpec.routeId]);
      const nextOnLoc = stopList[nextMeta.stops[nextSpec.on]].location;
      const xferM = Math.round(getDistance(offLoc, nextOnLoc));
      const xferMin = estimateWalkMin(xferM);
      totalWalkMeters += xferM;
      totalWalkMin += xferMin;
      legs.push({
        type: "walk",
        from: offLoc,
        to: nextOnLoc,
        distanceMeters: xferM,
        estMin: xferMin,
        labelKey: "transfer",
        warn: xferM > 200 ? "long-walk" : undefined,
      });
    } else {
      const endWalkM = Math.round(getDistance(offLoc, end));
      const endWalkMin = estimateWalkMin(endWalkM);
      totalWalkMeters += endWalkM;
      totalWalkMin += endWalkMin;
      legs.push({
        type: "walk",
        from: offLoc,
        to: end,
        distanceMeters: endWalkM,
        estMin: endWalkMin,
        labelKey: "dest",
      });
    }
  }

  const transfers = legsSpec.length - 1;
  const estTotalMin = totalWalkMin + totalRideMin + transfers * 4;
  const id = legsSpec.map((l) => `${l.routeId}:${l.on}-${l.off}`).join("|");

  return {
    id,
    estTotalMin,
    totalWalkMeters,
    totalFare: hasAllFares ? Math.round(totalFare * 10) / 10 : null,
    transfers,
    legs,
  };
};

// Best-per-route-key dedupe helper so we don't spam near-duplicate variants
const keepBestByKey = (items, keyFn, limit) => {
  const bestMap = new Map();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const k = keyFn(it);
    const prev = bestMap.get(k);
    if (
      !prev ||
      it.estTotalMin < prev.estTotalMin ||
      (it.estTotalMin === prev.estTotalMin && it.totalWalkMeters < prev.totalWalkMeters)
    ) {
      bestMap.set(k, it);
    }
  }
  return Array.from(bestMap.values())
    .sort((a, b) => a.estTotalMin - b.estTotalMin || a.totalWalkMeters - b.totalWalkMeters)
    .slice(0, limit);
};

// Base route key without serviceType noise? Keep exact routeId so fares/ETAs match
const routeChainKey = (it) =>
  it.legs
    .filter((l) => l.type === "transit")
    .map((l) => `${l.co}:${l.route}`)
    .join(">");

const getWeeklyTimestamp = (day, hhmm) =>
  day * 1440 + parseInt(hhmm.slice(0, 2), 10) * 60 + parseInt(hhmm.slice(2), 10);

const isBetweenWithPad = (start, end, target, padBefore, padAfter) => {
  if (start - padBefore <= target && target <= end + padAfter) return true;
  const week = 7 * 1440;
  return (
    (start - padBefore <= target + week && target + week <= end + padAfter) ||
    (start - padBefore <= target - week && target - week <= end + padAfter)
  );
};

// Keep routes operating within [refTime - 30m, refTime + 100m] so transfer
// legs starting later in the trip are retained while peak-only / overnight
// routes don't consume search result slots.
const isRouteOperatingAround = (
  freq,
  isHoliday,
  serviceDayMap,
  refTimeMs
) => {
  if (!freq || !serviceDayMap || !Number.isFinite(refTimeMs)) return true;
  const entries = Object.entries(freq);
  if (entries.length === 0) return true;
  const hkt = new Date(refTimeMs + 8 * 60 * 60 * 1000);
  const target = getWeeklyTimestamp(
    isHoliday ? 0 : hkt.getUTCDay(),
    `${String(hkt.getUTCHours()).padStart(2, "0")}${String(
      hkt.getUTCMinutes()
    ).padStart(2, "0")}`
  );
  for (let i = 0; i < entries.length; i++) {
    const [serviceId, startTimes] = entries[i];
    const days = serviceDayMap[serviceId];
    if (!days) return true;
    const ranges = Object.entries(startTimes || {});
    for (let d = 0; d < days.length; d++) {
      if (!Number(days[d])) continue;
      for (let r = 0; r < ranges.length; r++) {
        const [startTime, endSpec] = ranges[r];
        const timeA = getWeeklyTimestamp(d, startTime);
        let timeB = getWeeklyTimestamp(d, endSpec ? endSpec[0] : startTime);
        if (timeB < timeA) timeB += 1440;
        if (isBetweenWithPad(timeA, timeB, target, 100, 30)) return true;
      }
    }
  }
  return false;
};

const computeCumMin = (co, route, stopList, stops) => {
  const n = stops.length;
  const cum = new Array(n).fill(0);
  let totalDist = 0;
  const segDists = new Array(Math.max(0, n - 1)).fill(0);
  for (let i = 0; i < n - 1; i++) {
    const a = stopList[stops[i]]?.location;
    const b = stopList[stops[i + 1]]?.location;
    if (!a || !b) continue;
    const seg = getDistance(a, b);
    segDists[i] = seg;
    totalDist += seg;
  }
  const jtMin = Number(route?.jt);
  if (Number.isFinite(jtMin) && jtMin > 0 && totalDist > 0 && n > 1) {
    let accDist = 0;
    for (let i = 1; i < n; i++) {
      accDist += segDists[i - 1];
      cum[i] = jtMin * (0.75 * (accDist / totalDist) + 0.25 * (i / (n - 1)));
    }
    return cum;
  }
  let t = 0;
  for (let i = 1; i < n; i++) {
    const seg = segDists[i - 1];
    if (co === "mtr") {
      const spd = seg > 2500 ? 1200 : seg > 1200 ? 950 : 650;
      t += seg / spd + 0.6;
    } else if (co === "lightRail") {
      t += seg / 420 + 0.6;
    } else if (co && co.startsWith("gmb")) {
      const spd = seg > 1500 ? 650 : seg > 600 ? 450 : 350;
      t += seg / spd + 0.4;
    } else if (co === "sunferry" || co === "hkkf" || co === "fortuneferry") {
      t += seg / 420 + 0.8;
    } else {
      const spd = seg > 1500 ? 750 : seg > 600 ? 460 : 300;
      t += seg / spd + 0.6;
    }
    cum[i] = t;
  }
  return cum;
};

onmessage = (e) => {
  const {
    routeList,
    stopList,
    start,
    end,
    walkCapMeters = 800,
    transferWalkCapMeters,
    isHoliday = false,
    serviceDayMap = null,
    refTimeMs = null,
  } = e.data || {};

  if (!routeList || !stopList || !start || !end) {
    postMessage({ type: "done", count: 0 });
    return;
  }

  const maxWalk = Math.max(200, Math.min(1200, walkCapMeters));
  const maxXferWalk =
    typeof transferWalkCapMeters === "number"
      ? transferWalkCapMeters
      : Math.min(maxWalk, 450);

  const stopIds = Object.keys(stopList);

  // Build route meta cache + stop -> [{ routeId, idx }] index
  const routeStopsCache = {};
  const stopToRoutes = {};

  const routeEntries = Object.entries(routeList);
  const scheduledCoRoutes = new Set();
  for (let r = 0; r < routeEntries.length; r++) {
    const [, route] = routeEntries[r];
    if (route?.freq && route?.co?.[0] && route?.route) {
      scheduledCoRoutes.add(`${route.co[0]}:${route.route}`);
    }
  }

  for (let r = 0; r < routeEntries.length; r++) {
    const [routeId, route] = routeEntries[r];
    if (!route || !route.stops) continue;
    const primaryCo = route.co?.[0];
    // All KMB/CTB entries with freq:null also lack gtfsId, jt, and fares:
    // they are event/racecourse/special/orphan-duplicate services (e.g. PN12,
    // PB3, 945, SP*, 101R, 888, duplicate 962C/N962) with no defined schedule.
    if (!route.freq && (primaryCo === "kmb" || primaryCo === "ctb")) {
      continue;
    }
    if (
      !route.freq &&
      primaryCo &&
      primaryCo !== "mtr" &&
      primaryCo !== "lightRail" &&
      scheduledCoRoutes.has(`${primaryCo}:${route.route}`)
    ) {
      continue;
    }
    if (
      !isRouteOperatingAround(route.freq, isHoliday, serviceDayMap, refTimeMs)
    ) {
      continue;
    }
    const { co, stops } = pickCanonicalStops(route);
    if (!co || stops.length < 2) continue;
    const cumMin = computeCumMin(co, route, stopList, stops);
    routeStopsCache[routeId] = { co, stops, cumMin };
    for (let idx = 0; idx < stops.length; idx++) {
      const sid = stops[idx];
      if (!stopList[sid]?.location) continue;
      if (!stopToRoutes[sid]) stopToRoutes[sid] = [];
      stopToRoutes[sid].push({ routeId, idx });
    }
  }

  // 1) Origin & destination nearby stops
  const startStops = getStopsWithin(stopList, stopIds, start, maxWalk);
  const endStops = getStopsWithin(stopList, stopIds, end, maxWalk);

  if (startStops.length === 0 || endStops.length === 0) {
    postMessage({ type: "done", count: 0 });
    return;
  }

  // Map routeId -> best (earliest valid on index, dist) near start
  const startRouteMap = {};
  for (let i = 0; i < startStops.length; i++) {
    const { stopId, dist } = startStops[i];
    const refs = stopToRoutes[stopId];
    if (!refs) continue;
    for (let j = 0; j < refs.length; j++) {
      const { routeId, idx } = refs[j];
      const prev = startRouteMap[routeId];
      if (!prev || dist < prev.dist || (dist === prev.dist && idx < prev.idx)) {
        // Keep the nearest start stop, store earliest index for that stop
        if (!prev) startRouteMap[routeId] = { idx, dist, options: [] };
        else if (dist < prev.dist) {
          prev.idx = idx;
          prev.dist = dist;
        }
        startRouteMap[routeId].options.push({ idx, dist });
      }
    }
  }

  // Map routeId -> nearest end stops
  const endRouteMap = {};
  for (let i = 0; i < endStops.length; i++) {
    const { stopId, dist } = endStops[i];
    const refs = stopToRoutes[stopId];
    if (!refs) continue;
    for (let j = 0; j < refs.length; j++) {
      const { routeId, idx } = refs[j];
      const prev = endRouteMap[routeId];
      if (!prev || dist < prev.dist) {
        endRouteMap[routeId] = { idx, dist, options: prev ? prev.options : [] };
      }
      endRouteMap[routeId].options.push({ idx, dist });
    }
  }

  // 2) Phase 1: Direct routes (0 transfers)
  const directCandidates = [];
  const directRouteSet = new Set();

  for (const routeId of Object.keys(startRouteMap)) {
    const endInfo = endRouteMap[routeId];
    if (!endInfo) continue;
    const startOpts = startRouteMap[routeId].options;
    const endOpts = endInfo.options;

    let bestPair = null;
    for (let a = 0; a < startOpts.length; a++) {
      const s = startOpts[a];
      for (let b = 0; b < endOpts.length; b++) {
        const t = endOpts[b];
        if (s.idx >= t.idx) continue;
        // Favor minimal walking + reasonable stop span
        const score = s.dist + t.dist + (t.idx - s.idx) * 20;
        if (!bestPair || score < bestPair.score) {
          bestPair = { on: s.idx, off: t.idx, score };
        }
      }
    }
    if (!bestPair) continue;
    directRouteSet.add(routeId);
    directCandidates.push(
      buildItinerary(
        routeList,
        stopList,
        start,
        end,
        [{ routeId, on: bestPair.on, off: bestPair.off }],
        isHoliday
      )
    );
  }

  const directResults = keepBestByKey(directCandidates, routeChainKey, 30);
  if (directResults.length > 0) {
    postMessage({ type: "result", phase: "direct", value: directResults });
  }

  // 3) Phase 2: 1-transfer routes (leg 1 -> short walk -> leg 2)
  // Build fast index of reachable end-route stops using spatial grid
  const CELL = Math.max(250, maxXferWalk);
  const refLat = start.lat;
  const mPerLat = 110540;
  const mPerLng = 111320 * Math.max(0.2, Math.cos((refLat * Math.PI) / 180));
  const toCellKey = (cx, cy) => `${cx},${cy}`;

  // Grid contains stops belonging to routes that can reach the destination
  const endGrid = new Map();
  const endRouteIds = Object.keys(endRouteMap);
  for (let i = 0; i < endRouteIds.length; i++) {
    const r2Id = endRouteIds[i];
    if (directRouteSet.has(r2Id)) continue;
    const { stops } = routeStopsCache[r2Id];
    const maxEndIdx = endRouteMap[r2Id].options.reduce(
      (mx, o) => (o.idx > mx ? o.idx : mx),
      -1
    );
    // Only need boarding stops strictly before the latest alighting stop
    for (let idx = 0; idx < maxEndIdx; idx++) {
      const sid = stops[idx];
      const loc = stopList[sid]?.location;
      if (!loc) continue;
      const cx = Math.floor((loc.lng * mPerLng) / CELL);
      const cy = Math.floor((loc.lat * mPerLat) / CELL);
      const key = toCellKey(cx, cy);
      let bucket = endGrid.get(key);
      if (!bucket) {
        bucket = [];
        endGrid.set(key, bucket);
      }
      bucket.push({ routeId: r2Id, idx, loc });
    }
  }

  const maxXferWalkSq = maxXferWalk * maxXferWalk;
  const flatDistSq = (a, b) => {
    const dx = (b.lng - a.lng) * mPerLng;
    const dy = (b.lat - a.lat) * mPerLat;
    return dx * dx + dy * dy;
  };

  // Track best transfer option per (r1, r2) pair
  const bestXferPairs = new Map();
  const directBestMin =
    directResults.length > 0 ? directResults[0].estTotalMin : Infinity;

  const startRouteIds = Object.keys(startRouteMap);
  for (let i = 0; i < startRouteIds.length; i++) {
    const r1Id = startRouteIds[i];
    if (directRouteSet.has(r1Id)) continue;
    const { stops: s1 } = routeStopsCache[r1Id];
    const s1Entry = startRouteMap[r1Id];
    const minStartIdx = s1Entry.options.reduce(
      (mn, o) => (o.idx < mn ? o.idx : mn),
      Infinity
    );

    // Sample stops along r1 after boarding
    for (let off1 = minStartIdx + 1; off1 < s1.length; off1++) {
      const sid = s1[off1];
      const loc1 = stopList[sid]?.location;
      if (!loc1) continue;
      const cx = Math.floor((loc1.lng * mPerLng) / CELL);
      const cy = Math.floor((loc1.lat * mPerLat) / CELL);

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = endGrid.get(toCellKey(cx + dx, cy + dy));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const cand = bucket[b];
            const dSq = flatDistSq(loc1, cand.loc);
            if (dSq > maxXferWalkSq) continue;
            const xferDist = Math.sqrt(dSq);

            // Quick lower bound on exact pair key
            const r2Id = cand.routeId;
            const pairKey = `${r1Id}>${r2Id}`;
            const endInfo = endRouteMap[r2Id];
            // Pick best valid on1 strictly before off1
            let bestOn1 = -1;
            let bestOn1Dist = Infinity;
            for (let k = 0; k < s1Entry.options.length; k++) {
              const o = s1Entry.options[k];
              if (o.idx < off1 && o.dist < bestOn1Dist) {
                bestOn1 = o.idx;
                bestOn1Dist = o.dist;
              }
            }
            if (bestOn1 === -1) continue;

            // Pick best valid off2 strictly after on2
            let bestOff2 = -1;
            let bestOff2Dist = Infinity;
            for (let k = 0; k < endInfo.options.length; k++) {
              const o = endInfo.options[k];
              if (o.idx > cand.idx && o.dist < bestOff2Dist) {
                bestOff2 = o.idx;
                bestOff2Dist = o.dist;
              }
            }
            if (bestOff2 === -1) continue;

            const score =
              bestOn1Dist +
              xferDist * 1.4 +
              bestOff2Dist +
              (off1 - bestOn1 + bestOff2 - cand.idx) * 28;
            const prev = bestXferPairs.get(pairKey);
            if (!prev || score < prev.score) {
              bestXferPairs.set(pairKey, {
                r1Id,
                on1: bestOn1,
                off1,
                r2Id,
                on2: cand.idx,
                off2: bestOff2,
                score,
              });
            }
          }
        }
      }
    }
  }

  const transferCandidates = [];
  bestXferPairs.forEach((p) => {
    const it = buildItinerary(
      routeList,
      stopList,
      start,
      end,
      [
        { routeId: p.r1Id, on: p.on1, off: p.off1 },
        { routeId: p.r2Id, on: p.on2, off: p.off2 },
      ],
      isHoliday
    );
    // Skip absurdly slow transfers when a fast direct route already exists
    if (it.estTotalMin <= directBestMin + 28) {
      transferCandidates.push(it);
    }
  });

  const transferResults = keepBestByKey(transferCandidates, routeChainKey, 35);
  if (transferResults.length > 0) {
    postMessage({ type: "result", phase: "transfer", value: transferResults });
  }

  // 4) Phase 3: 2-transfer routes (3 legs: r1 -> r2 -> r3) via O(total_stops)
  // meet-in-the-middle. Skipped when a very fast direct route already exists.
  const transferBestMin =
    transferResults.length > 0 ? transferResults[0].estTotalMin : Infinity;
  let transfer2Results = [];
  const shouldRunPhase3 =
    !(directResults.length > 0 && directBestMin <= 18) &&
    !(transferResults.length >= 3 && transferBestMin <= 22);

  if (shouldRunPhase3) {
    const modeBucket = (co) => {
      if (co === "mtr") return "mtr";
      if (co === "lightRail") return "lr";
      if (co && co.startsWith("gmb")) return "gmb";
      if (co === "sunferry" || co === "hkkf" || co === "fortuneferry") {
        return "ferry";
      }
      return "bus";
    };

    const insertBestPerStop = (map, sid, entry) => {
      let arr = map.get(sid);
      if (!arr) {
        map.set(sid, [entry]);
        return;
      }
      const sameModeIdx = arr.findIndex((x) => x.mode === entry.mode);
      if (sameModeIdx !== -1) {
        if (entry.cost < arr[sameModeIdx].cost) {
          arr[sameModeIdx] = entry;
        }
        return;
      }
      if (arr.length < 3) {
        arr.push(entry);
      } else {
        let worstIdx = 0;
        for (let k = 1; k < arr.length; k++) {
          if (arr[k].cost > arr[worstIdx].cost) worstIdx = k;
        }
        if (entry.cost < arr[worstIdx].cost) {
          arr[worstIdx] = entry;
        }
      }
    };

    // Stops reachable after riding 1 leg from start (cost in minutes)
    const startReachByStop = new Map();
    for (let i = 0; i < startRouteIds.length; i++) {
      const r1Id = startRouteIds[i];
      if (directRouteSet.has(r1Id)) continue;
      const { co: co1, stops: s1, cumMin: cum1 } = routeStopsCache[r1Id];
      const m1 = modeBucket(co1);
      const opts = startRouteMap[r1Id].options;
      const minStartIdx = opts.reduce((mn, o) => (o.idx < mn ? o.idx : mn), Infinity);
      for (let off1 = minStartIdx + 1; off1 < s1.length; off1++) {
        const sid = s1[off1];
        if (!stopList[sid]?.location) continue;
        let bestOn1 = -1;
        let bestCost = Infinity;
        for (let k = 0; k < opts.length; k++) {
          const o = opts[k];
          if (o.idx < off1) {
            const c = o.dist / 75 + (cum1[off1] - cum1[o.idx]);
            if (c < bestCost) {
              bestOn1 = o.idx;
              bestCost = c;
            }
          }
        }
        if (bestOn1 === -1) continue;
        insertBestPerStop(startReachByStop, sid, {
          routeId: r1Id,
          mode: m1,
          on: bestOn1,
          off: off1,
          cost: bestCost,
        });
      }
    }

    // Stops from which 1 leg reaches end (cost in minutes)
    const endReachByStop = new Map();
    for (let i = 0; i < endRouteIds.length; i++) {
      const r3Id = endRouteIds[i];
      if (directRouteSet.has(r3Id)) continue;
      const { co: co3, stops: s3, cumMin: cum3 } = routeStopsCache[r3Id];
      const m3 = modeBucket(co3);
      const opts = endRouteMap[r3Id].options;
      const maxEndIdx = opts.reduce((mx, o) => (o.idx > mx ? o.idx : mx), -1);
      for (let on3 = 0; on3 < maxEndIdx; on3++) {
        const sid = s3[on3];
        if (!stopList[sid]?.location) continue;
        let bestOff3 = -1;
        let bestCost = Infinity;
        for (let k = 0; k < opts.length; k++) {
          const o = opts[k];
          if (o.idx > on3) {
            const c = o.dist / 75 + (cum3[o.idx] - cum3[on3]);
            if (c < bestCost) {
              bestOff3 = o.idx;
              bestCost = c;
            }
          }
        }
        if (bestOff3 === -1) continue;
        insertBestPerStop(endReachByStop, sid, {
          routeId: r3Id,
          mode: m3,
          on: on3,
          off: bestOff3,
          cost: bestCost,
        });
      }
    }

    const indexStopMapToGrid = (stopMap) => {
      const grid = new Map();
      stopMap.forEach((entries, sid) => {
        const loc = stopList[sid]?.location;
        if (!loc) return;
        const cx = Math.floor((loc.lng * mPerLng) / CELL);
        const cy = Math.floor((loc.lat * mPerLat) / CELL);
        const key = toCellKey(cx, cy);
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push({ loc, entries });
      });
      return grid;
    };

    const startReachGrid = indexStopMapToGrid(startReachByStop);
    const endReachGrid = indexStopMapToGrid(endReachByStop);

    const bestTriples = new Map();
    const MAX_PREFIXES = 4;
    const allRouteIds = Object.keys(routeStopsCache);
    for (let r = 0; r < allRouteIds.length; r++) {
      const r2Id = allRouteIds[r];
      if (directRouteSet.has(r2Id)) continue;
      if (startRouteMap[r2Id] && endRouteMap[r2Id]) continue;
      const { stops: s2, cumMin: cum2 } = routeStopsCache[r2Id];

      let bestPrefixes = []; // top 4 distinct r1 prefixes seen before current index

      for (let i = 0; i < s2.length; i++) {
        const loc = stopList[s2[i]]?.location;
        if (!loc) continue;
        const cx = Math.floor((loc.lng * mPerLng) / CELL);
        const cy = Math.floor((loc.lat * mPerLat) / CELL);

        // Combine current best prefixes with suffixes reachable at stop i
        if (bestPrefixes.length > 0) {
          for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
              const eBucket = endReachGrid.get(toCellKey(cx + dx, cy + dy));
              if (!eBucket) continue;
              for (let b = 0; b < eBucket.length; b++) {
                const { loc: loc3, entries } = eBucket[b];
                const dSq2 = flatDistSq(loc, loc3);
                if (dSq2 > maxXferWalkSq) continue;
                const xfer2Min = Math.sqrt(dSq2) / 75 + 4;
                for (let eIdx = 0; eIdx < entries.length; eIdx++) {
                  const suf = entries[eIdx];
                  if (suf.routeId === r2Id) continue;
                  for (let pIdx = 0; pIdx < bestPrefixes.length; pIdx++) {
                    const pre = bestPrefixes[pIdx];
                    if (pre.on2 >= i || pre.r1Id === suf.routeId) continue;
                    const totalCost =
                      pre.normCost + cum2[i] + xfer2Min + suf.cost;
                    const tripleKey = `${pre.r1Id}>${r2Id}>${suf.routeId}`;
                    const prev = bestTriples.get(tripleKey);
                    if (!prev || totalCost < prev.cost) {
                      bestTriples.set(tripleKey, {
                        r1Id: pre.r1Id,
                        on1: pre.on1,
                        off1: pre.off1,
                        r2Id,
                        on2: pre.on2,
                        off2: i,
                        r3Id: suf.routeId,
                        on3: suf.on,
                        off3: suf.off,
                        cost: totalCost,
                      });
                    }
                  }
                }
              }
            }
          }
        }

        // Update best prefixes boarding r2 at stop i
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const sBucket = startReachGrid.get(toCellKey(cx + dx, cy + dy));
            if (!sBucket) continue;
            for (let b = 0; b < sBucket.length; b++) {
              const { loc: loc1, entries } = sBucket[b];
              const dSq1 = flatDistSq(loc1, loc);
              if (dSq1 > maxXferWalkSq) continue;
              const xfer1Min = Math.sqrt(dSq1) / 75 + 4;
              for (let eIdx = 0; eIdx < entries.length; eIdx++) {
                const pre = entries[eIdx];
                if (pre.routeId === r2Id) continue;
                const candCost = pre.cost + xfer1Min;
                // Exact DP normalization: cost(start -> i) - cum2[i]
                const normCost = candCost - cum2[i];
                const existingIdx = bestPrefixes.findIndex(
                  (x) => x.r1Id === pre.routeId
                );
                if (existingIdx !== -1) {
                  if (normCost < bestPrefixes[existingIdx].normCost) {
                    bestPrefixes[existingIdx] = {
                      r1Id: pre.routeId,
                      on1: pre.on,
                      off1: pre.off,
                      on2: i,
                      normCost,
                    };
                  }
                } else if (bestPrefixes.length < MAX_PREFIXES) {
                  bestPrefixes.push({
                    r1Id: pre.routeId,
                    on1: pre.on,
                    off1: pre.off,
                    on2: i,
                    normCost,
                  });
                } else {
                  let worstIdx = 0;
                  for (let k = 1; k < bestPrefixes.length; k++) {
                    if (bestPrefixes[k].normCost > bestPrefixes[worstIdx].normCost) {
                      worstIdx = k;
                    }
                  }
                  if (normCost < bestPrefixes[worstIdx].normCost) {
                    bestPrefixes[worstIdx] = {
                      r1Id: pre.routeId,
                      on1: pre.on,
                      off1: pre.off,
                      on2: i,
                      normCost,
                    };
                  }
                }
              }
            }
          }
        }
      }
    }

    const sortedTriples = Array.from(bestTriples.values())
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 350);
    const maxAllowed3LegMin = Math.min(
      directBestMin + 30,
      transferBestMin + 25
    );
    const hasBaseline =
      directResults.length > 0 || transferResults.length > 0;
    const transfer2Candidates = [];
    for (let i = 0; i < sortedTriples.length; i++) {
      const t = sortedTriples[i];
      const it = buildItinerary(
        routeList,
        stopList,
        start,
        end,
        [
          { routeId: t.r1Id, on: t.on1, off: t.off1 },
          { routeId: t.r2Id, on: t.on2, off: t.off2 },
          { routeId: t.r3Id, on: t.on3, off: t.off3 },
        ],
        isHoliday
      );
      if (!hasBaseline || it.estTotalMin <= maxAllowed3LegMin) {
        transfer2Candidates.push(it);
      }
    }

    transfer2Results = keepBestByKey(transfer2Candidates, routeChainKey, 40);
    if (transfer2Results.length > 0) {
      postMessage({
        type: "result",
        phase: "transfer2",
        value: transfer2Results,
      });
    }
  }

  // 5) Phase 4: Rail-only 3- and 4-transfer routes (4–5 legs: MTR, Light Rail,
  // or MTR+Light Rail). The entire rail network is tiny (~52 routes, ~180 stops),
  // so a bounded best-first search finds real multi-interchange rail trips like
  // LR -> TML -> EAL -> KTL -> TKL in a few milliseconds.
  let railResults = [];
  const transfer2BestMin =
    transfer2Results.length > 0 ? transfer2Results[0].estTotalMin : Infinity;
  const bestSoFar = Math.min(directBestMin, transferBestMin, transfer2BestMin);
  const hasAnyBaseline =
    directResults.length > 0 ||
    transferResults.length > 0 ||
    transfer2Results.length > 0;
  const shouldRunRailPhase =
    !(directResults.length > 0 && directBestMin <= 18) &&
    !(transferResults.length >= 2 && transferBestMin <= 20);

  if (shouldRunRailPhase) {
    const isRailCo = (co) => co === "mtr" || co === "lightRail";
    const railLineKey = (routeId, routeObj) =>
      String(routeObj?.route || routeId.split("+")[0] || "")
        .replace(/\*+$/, "")
        .toUpperCase();

    const railRouteIds = Object.keys(routeStopsCache).filter((rid) =>
      isRailCo(routeStopsCache[rid].co)
    );
    const railStopSet = new Set();
    const stopToRailRoutes = new Map();
    const railLineByRoute = new Map();

    for (let i = 0; i < railRouteIds.length; i++) {
      const rid = railRouteIds[i];
      const { stops } = routeStopsCache[rid];
      railLineByRoute.set(rid, railLineKey(rid, routeList[rid]));
      for (let idx = 0; idx < stops.length; idx++) {
        const sid = stops[idx];
        if (!stopList[sid]?.location) continue;
        railStopSet.add(sid);
        let list = stopToRailRoutes.get(sid);
        if (!list) {
          list = [];
          stopToRailRoutes.set(sid, list);
        }
        list.push({ routeId: rid, idx });
      }
    }

    const railStopIds = Array.from(railStopSet);
    // Precompute walkable rail->rail transfers (same stop + stops within maxXferWalk),
    // keeping only the closest boarding index per target routeId.
    const railTransfersByStop = new Map();
    for (let i = 0; i < railStopIds.length; i++) {
      const sidA = railStopIds[i];
      const locA = stopList[sidA].location;
      const bestByRoute = new Map();
      for (let j = 0; j < railStopIds.length; j++) {
        const sidB = railStopIds[j];
        let dist = 0;
        if (sidA !== sidB) {
          const dSq = flatDistSq(locA, stopList[sidB].location);
          if (dSq > maxXferWalkSq) continue;
          dist = Math.sqrt(dSq);
        }
        const entries = stopToRailRoutes.get(sidB);
        if (!entries) continue;
        for (let k = 0; k < entries.length; k++) {
          const rid = entries[k].routeId;
          const prev = bestByRoute.get(rid);
          if (!prev || dist < prev.dist) {
            bestByRoute.set(rid, {
              routeId: rid,
              onIdx: entries[k].idx,
              dist,
              line: railLineByRoute.get(rid),
              co: routeStopsCache[rid].co,
            });
          }
        }
      }
      if (bestByRoute.size > 0) {
        railTransfersByStop.set(sidA, Array.from(bestByRoute.values()));
      }
    }

    const maxAllowedRailMin = hasAnyBaseline ? bestSoFar + 30 : Infinity;
    const endRailMap = new Map();
    for (let i = 0; i < endRouteIds.length; i++) {
      const rid = endRouteIds[i];
      if (!isRailCo(routeStopsCache[rid]?.co)) continue;
      endRailMap.set(rid, endRouteMap[rid].options);
    }

    // Only expand if end is actually reachable by rail
    if (endRailMap.size > 0) {
      const startRailIds = startRouteIds.filter((rid) =>
        isRailCo(routeStopsCache[rid]?.co)
      );

      // Admissible A* lower bound (minutes) using MTR express cruise speed
      const heuristicCache = new Map();
      const heuristicMin = (sid) => {
        let h = heuristicCache.get(sid);
        if (h === undefined) {
          const loc = stopList[sid]?.location;
          h = loc ? getDistance(loc, end) / 1300 : 0;
          heuristicCache.set(sid, h);
        }
        return h;
      };

      // Tiny binary min-heap on state.f (= cost + heuristic)
      const heap = [];
      const heapPush = (node) => {
        heap.push(node);
        let idx = heap.length - 1;
        while (idx > 0) {
          const parent = (idx - 1) >> 1;
          if (heap[parent].f <= heap[idx].f) break;
          const tmp = heap[parent];
          heap[parent] = heap[idx];
          heap[idx] = tmp;
          idx = parent;
        }
      };
      const heapPop = () => {
        const top = heap[0];
        const last = heap.pop();
        if (heap.length > 0) {
          heap[0] = last;
          let idx = 0;
          const len = heap.length;
          while (true) {
            const left = idx * 2 + 1;
            const right = left + 1;
            let smallest = idx;
            if (left < len && heap[left].f < heap[smallest].f) {
              smallest = left;
            }
            if (right < len && heap[right].f < heap[smallest].f) {
              smallest = right;
            }
            if (smallest === idx) break;
            const tmp = heap[idx];
            heap[idx] = heap[smallest];
            heap[smallest] = tmp;
            idx = smallest;
          }
        }
        return top;
      };

      // Label-setting budget checked on pop so overlapping Light Rail routes
      // (507/610/614/615/614P/615P) cannot starve MTR interchanges.
      const poppedPerStop = new Map();
      const canPopState = (sid, legCount, isLr) => {
        const key = isLr ? `${sid}|lr|${legCount}` : `${sid}|mtr|${legCount}`;
        const count = poppedPerStop.get(key) || 0;
        const limit = isLr ? 2 : 4;
        if (count >= limit) return false;
        poppedPerStop.set(key, count + 1);
        return true;
      };
      const bestPushed = new Map();
      const shouldPushState = (sid, cost, legCount, isLr) => {
        const key = isLr ? `${sid}|lr|${legCount}` : `${sid}|mtr|${legCount}`;
        const prev = bestPushed.get(key);
        const slack = isLr ? 3 : 6;
        if (prev === undefined || cost < prev) {
          bestPushed.set(key, cost);
          return true;
        }
        return cost <= prev + slack;
      };

      const bestRailChains = new Map();
      const MAX_EXPANSIONS = 3500;
      let expansions = 0;

      // Seed states for leg 1 (boarding rail routes near start)
      for (let i = 0; i < startRailIds.length; i++) {
        const rid = startRailIds[i];
        const { co, stops, cumMin } = routeStopsCache[rid];
        const isLr = co === "lightRail";
        const opts = startRouteMap[rid].options;
        const line = railLineByRoute.get(rid);
        const minStartIdx = opts.reduce((mn, o) => (o.idx < mn ? o.idx : mn), Infinity);
        for (let off = minStartIdx + 1; off < stops.length; off++) {
          const sid = stops[off];
          if (!stopList[sid]?.location) continue;
          // Only enqueue stops where at least one other rail line is reachable
          const xfers = railTransfersByStop.get(sid);
          if (!xfers || !xfers.some((x) => x.line !== line)) continue;
          let bestOn = -1;
          let bestCost = Infinity;
          for (let k = 0; k < opts.length; k++) {
            const o = opts[k];
            if (o.idx < off) {
              const c = o.dist / 75 + (cumMin[off] - cumMin[o.idx]);
              if (c < bestCost) {
                bestOn = o.idx;
                bestCost = c;
              }
            }
          }
          if (bestOn === -1) continue;
          const f = bestCost + heuristicMin(sid);
          if (f > maxAllowedRailMin) continue;
          if (!shouldPushState(sid, bestCost, 1, isLr)) continue;
          heapPush({
            sid,
            co,
            cost: bestCost,
            f,
            lrXfers: 0,
            legs: [{ routeId: rid, on: bestOn, off }],
            lines: [line],
            stopsSeen: [stops[bestOn], sid],
          });
        }
      }

      while (heap.length > 0 && expansions < MAX_EXPANSIONS) {
        const state = heapPop();
        if (state.f > maxAllowedRailMin) break;
        const legCount = state.legs.length;
        if (legCount >= 5) continue;
        if (!canPopState(state.sid, legCount, state.co === "lightRail")) {
          continue;
        }
        expansions++;

        const transfers = railTransfersByStop.get(state.sid);
        if (!transfers) continue;
        const stopHasMtr = transfers.some((x) => x.co === "mtr");

        for (let t = 0; t < transfers.length; t++) {
          const xfer = transfers[t];
          if (state.lines.includes(xfer.line)) continue;
          const isLrToLr = state.co === "lightRail" && xfer.co === "lightRail";
          if (isLrToLr && (state.lrXfers >= 1 || stopHasMtr)) continue;
          const nextRid = xfer.routeId;
          const { stops: sNext, cumMin: cumNext } = routeStopsCache[nextRid];
          const nextOn = xfer.onIdx;
          if (nextOn >= sNext.length - 1) continue;

          const xferMin = xfer.dist / 75 + 4;
          const baseCost = state.cost + xferMin;
          if (baseCost > maxAllowedRailMin) continue;

          const endOpts = endRailMap.get(nextRid);
          const nextLegCount = legCount + 1;

          // If this route reaches the destination and has 4 or 5 legs, record it!
          if (endOpts && nextLegCount >= 4) {
            let bestOff = -1;
            let bestEndCost = Infinity;
            for (let k = 0; k < endOpts.length; k++) {
              const o = endOpts[k];
              if (o.idx > nextOn) {
                const c = baseCost + (cumNext[o.idx] - cumNext[nextOn]) + o.dist / 75;
                if (c < bestEndCost) {
                  bestOff = o.idx;
                  bestEndCost = c;
                }
              }
            }
            if (bestOff !== -1 && bestEndCost <= maxAllowedRailMin) {
              const fullLegs = state.legs.concat([
                { routeId: nextRid, on: nextOn, off: bestOff },
              ]);
              const chainKey = fullLegs
                .map((l) => `${routeStopsCache[l.routeId].co}:${routeList[l.routeId].route || l.routeId.split("+")[0]}`)
                .join(">");
              const prev = bestRailChains.get(chainKey);
              if (!prev || bestEndCost < prev.cost) {
                bestRailChains.set(chainKey, { legs: fullLegs, cost: bestEndCost });
              }
            }
          }

          // Continue expanding up to leg 4 (so leg 5 can reach destination)
          if (nextLegCount <= 4) {
            const nextIsLr = xfer.co === "lightRail";
            for (let off = nextOn + 1; off < sNext.length; off++) {
              const nextSid = sNext[off];
              if (!stopList[nextSid]?.location) continue;
              if (state.stopsSeen.includes(nextSid)) continue;
              const nextXfers = railTransfersByStop.get(nextSid);
              if (!nextXfers || !nextXfers.some((x) => !state.lines.includes(x.line) && x.line !== xfer.line)) {
                continue;
              }
              const nextCost = baseCost + (cumNext[off] - cumNext[nextOn]);
              const nextF = nextCost + heuristicMin(nextSid);
              if (nextF > maxAllowedRailMin) continue;
              if (!shouldPushState(nextSid, nextCost, nextLegCount, nextIsLr)) continue;
              heapPush({
                sid: nextSid,
                co: xfer.co,
                cost: nextCost,
                f: nextF,
                lrXfers: state.lrXfers + (isLrToLr ? 1 : 0),
                legs: state.legs.concat([{ routeId: nextRid, on: nextOn, off }]),
                lines: state.lines.concat([xfer.line]),
                stopsSeen: state.stopsSeen.concat([nextSid]),
              });
            }
          }
        }
      }

      const sortedRail = Array.from(bestRailChains.values())
        .sort((a, b) => a.cost - b.cost)
        .slice(0, 60);
      const railCandidates = [];
      for (let i = 0; i < sortedRail.length; i++) {
        const it = buildItinerary(
          routeList,
          stopList,
          start,
          end,
          sortedRail[i].legs,
          isHoliday
        );
        if (!hasAnyBaseline || it.estTotalMin <= maxAllowedRailMin) {
          railCandidates.push(it);
        }
      }
      railResults = keepBestByKey(railCandidates, routeChainKey, 15);
      if (railResults.length > 0) {
        postMessage({
          type: "result",
          phase: "rail",
          value: railResults,
        });
      }
    }
  }

  postMessage({
    type: "done",
    count:
      directResults.length +
      transferResults.length +
      transfer2Results.length +
      railResults.length,
  });
};
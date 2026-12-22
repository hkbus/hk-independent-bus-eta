import type { Location } from "hk-bus-eta";

export interface WalkRouteResult {
  coordinates: [number, number][];
  distanceMeters: number;
  durationMin: number;
}

const LANDSD_PEDROUTE_URL =
  "https://mapapi.hkmapservice.gov.hk/PedRoute/NAServer/route/solve";
const DEFAULT_OSRM_FOOT_BASE = "https://routing.openstreetmap.de/routed-foot";
const VALHALLA_ROUTE_URL = "https://valhalla1.openstreetmap.de/route";
const HK_WALK_METERS_PER_MIN = 75;
const REQUEST_TIMEOUT_MS = 8000;
const RATE_LIMIT_COOLDOWN_MS = 20000;
const PRIORITY_RETRY_DELAYS_MS = [500, 1000, 2000, 3000];
const BG_RETRY_DELAYS_MS = [1000, 2500];
const MAX_CACHE_ENTRIES = 500;
const MAX_PRIORITY_CONCURRENT = 8;
const MAX_BG_CONCURRENT = 6;

const walkCache = new Map<string, WalkRouteResult>();
const inFlight = new Map<string, Promise<WalkRouteResult | null>>();
const listeners = new Set<() => void>();
let cacheVersion = 0;

let landsdCooldownUntil = 0;
let osrmCooldownUntil = 0;
let valhallaCooldownUntil = 0;

interface QueuedTask {
  key: string;
  lane: "priority" | "bg";
  start: () => void;
}

let activePriority = 0;
let activeBg = 0;
const priorityQueue: QueuedTask[] = [];
const bgQueue: QueuedTask[] = [];
const queuedBgByKey = new Map<string, QueuedTask>();
const promotedKeys = new Set<string>();

const pumpQueues = () => {
  while (activePriority < MAX_PRIORITY_CONCURRENT && priorityQueue.length > 0) {
    const task = priorityQueue.shift()!;
    activePriority++;
    task.start();
  }
  while (activeBg < MAX_BG_CONCURRENT && bgQueue.length > 0) {
    const task = bgQueue.shift()!;
    queuedBgByKey.delete(task.key);
    activeBg++;
    task.start();
  }
};

const enqueueTask = (
  key: string,
  fn: () => Promise<WalkRouteResult | null>,
  priority: boolean
): Promise<WalkRouteResult | null> =>
  new Promise<WalkRouteResult | null>((resolve) => {
    let started = false;
    const task: QueuedTask = {
      key,
      lane: priority ? "priority" : "bg",
      start: () => {
        if (started) return;
        started = true;
        const ranOn = task.lane;
        fn()
          .then(resolve, () => resolve(null))
          .finally(() => {
            if (ranOn === "priority") activePriority--;
            else activeBg--;
            pumpQueues();
          });
      },
    };

    if (priority) {
      priorityQueue.push(task);
    } else {
      bgQueue.push(task);
      queuedBgByKey.set(key, task);
    }
    pumpQueues();
  });

const promoteQueuedTask = (key: string) => {
  promotedKeys.add(key);
  const task = queuedBgByKey.get(key);
  if (!task) return;
  const idx = bgQueue.indexOf(task);
  if (idx === -1) return;
  bgQueue.splice(idx, 1);
  queuedBgByKey.delete(key);
  task.lane = "priority";
  priorityQueue.unshift(task);
  pumpQueues();
};

export const getWalkCacheVersion = (): number => cacheVersion;

export const subscribeWalkCache = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const getCustomRouterBase = (): string | null => {
  const custom = import.meta.env.VITE_WALK_ROUTER_URL as string | undefined;
  return custom ? custom.replace(/\/+$/, "") : null;
};

export const getWalkCacheKey = (from: Location, to: Location): string =>
  `${from.lat.toFixed(5)},${from.lng.toFixed(5)};${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;

export const getCachedWalkRoute = (
  from: Location,
  to: Location
): WalkRouteResult | null => walkCache.get(getWalkCacheKey(from, to)) ?? null;

const approxMeters = (a: Location, b: Location): number => {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};

const remember = (key: string, result: WalkRouteResult) => {
  if (walkCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = walkCache.keys().next().value;
    if (oldest) walkCache.delete(oldest);
  }
  walkCache.set(key, result);
  cacheVersion++;
  listeners.forEach((fn) => fn());
};

const decodePolyline6 = (encoded: string): [number, number][] => {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let b: number;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index <= encoded.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index <= encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lng / 1e6, lat / 1e6]);
  }
  return coords;
};

interface RequestOutcome {
  result: WalkRouteResult | null;
  retryable: boolean;
}

/**
 * Official HK Lands Department 3D Pedestrian Route Search API (CSDI open data).
 * Uses `travelMode=5` (Unpaid Area Preferable Path) to favor public streets,
 * footbridges, and subways while avoiding paid-area MTR concourse shortcuts.
 */
const requestLandsD = (
  from: Location,
  to: Location
): Promise<RequestOutcome> => {
  const stops = {
    features: [
      {
        attributes: { Name: "Start" },
        geometry: {
          spatialReference: { latestWkid: 4326 },
          x: from.lng,
          y: from.lat,
        },
      },
      {
        attributes: { Name: "End" },
        geometry: {
          spatialReference: { latestWkid: 4326 },
          x: to.lng,
          y: to.lat,
        },
      },
    ],
  };
  const url = `${LANDSD_PEDROUTE_URL}?stops=${encodeURIComponent(
    JSON.stringify(stops)
  )}&travelMode=5&directionsLanguage=en&directionsLengthUnits=esriNAUMeters&outSR=4326&f=json&returnZ=false`;
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );
  return fetch(url, { signal: controller.signal })
    .then(async (res): Promise<RequestOutcome> => {
      if (res.status === 429) {
        landsdCooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
        return { result: null, retryable: true };
      }
      if (res.status >= 500) {
        return { result: null, retryable: true };
      }
      if (!res.ok) return { result: null, retryable: false };
      const json = (await res.json()) as {
        error?: { code?: number };
        routes?: {
          features?: Array<{
            attributes?: { Total_Length?: number };
            geometry?: { paths?: number[][][] };
          }>;
        };
        directions?: Array<{
          summary?: { totalLength?: number };
        }>;
      };
      if (json?.error) {
        return { result: null, retryable: false };
      }
      const feature = json?.routes?.features?.[0];
      const paths = feature?.geometry?.paths;
      if (!Array.isArray(paths) || paths.length === 0) {
        return { result: null, retryable: false };
      }
      const coords: [number, number][] = [];
      for (const path of paths) {
        for (const pt of path) {
          if (
            Array.isArray(pt) &&
            typeof pt[0] === "number" &&
            typeof pt[1] === "number" &&
            Number.isFinite(pt[0]) &&
            Number.isFinite(pt[1])
          ) {
            coords.push([pt[0], pt[1]]);
          }
        }
      }
      const rawLength =
        feature?.attributes?.Total_Length ??
        json?.directions?.[0]?.summary?.totalLength;
      if (coords.length < 2 || typeof rawLength !== "number") {
        return { result: null, retryable: false };
      }
      const distanceMeters = Math.round(rawLength);
      return {
        result: {
          coordinates: coords,
          distanceMeters,
          // Match search-worker.js HK pedestrian pace (~4.5 km/h = 75 m/min)
          durationMin: Math.max(
            1,
            Math.round(distanceMeters / HK_WALK_METERS_PER_MIN)
          ),
        },
        retryable: false,
      };
    })
    .catch(() => ({ result: null, retryable: true }))
    .finally(() => {
      window.clearTimeout(timeout);
    });
};

const requestOsrm = (
  base: string,
  from: Location,
  to: Location
): Promise<RequestOutcome> => {
  const url = `${base}/route/v1/foot/${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}?overview=full&geometries=geojson`;
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );
  return fetch(url, { signal: controller.signal })
    .then(async (res): Promise<RequestOutcome> => {
      if (res.status === 429) {
        osrmCooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
        return { result: null, retryable: true };
      }
      if (res.status >= 500) {
        return { result: null, retryable: true };
      }
      if (!res.ok) return { result: null, retryable: false };
      const json = (await res.json()) as {
        code?: string;
        routes?: Array<{
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: [number, number][] };
        }>;
      };
      const route = json?.code === "Ok" ? json.routes?.[0] : undefined;
      const coords = route?.geometry?.coordinates;
      if (
        !route ||
        !Array.isArray(coords) ||
        coords.length < 2 ||
        typeof route.distance !== "number" ||
        typeof route.duration !== "number"
      ) {
        return { result: null, retryable: false };
      }
      return {
        result: {
          coordinates: coords,
          distanceMeters: Math.round(route.distance),
          durationMin: Math.max(1, Math.round(route.duration / 60)),
        },
        retryable: false,
      };
    })
    .catch(() => ({ result: null, retryable: true }))
    .finally(() => {
      window.clearTimeout(timeout);
    });
};

const requestValhalla = (
  from: Location,
  to: Location
): Promise<RequestOutcome> => {
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );
  return fetch(VALHALLA_ROUTE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      locations: [
        { lat: from.lat, lon: from.lng },
        { lat: to.lat, lon: to.lng },
      ],
      costing: "pedestrian",
    }),
    signal: controller.signal,
  })
    .then(async (res): Promise<RequestOutcome> => {
      if (res.status === 429) {
        valhallaCooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
        return { result: null, retryable: true };
      }
      if (res.status >= 500) {
        return { result: null, retryable: true };
      }
      if (!res.ok) return { result: null, retryable: false };
      const json = (await res.json()) as {
        trip?: {
          summary?: { length?: number; time?: number };
          legs?: Array<{ shape?: string }>;
        };
      };
      const summary = json?.trip?.summary;
      const shape = json?.trip?.legs?.[0]?.shape;
      if (
        !summary ||
        typeof summary.length !== "number" ||
        typeof summary.time !== "number" ||
        typeof shape !== "string" ||
        shape.length === 0
      ) {
        return { result: null, retryable: false };
      }
      const coords = decodePolyline6(shape);
      if (coords.length < 2) return { result: null, retryable: false };
      return {
        result: {
          coordinates: coords,
          // Valhalla returns summary.length in km and summary.time in seconds
          distanceMeters: Math.round(summary.length * 1000),
          durationMin: Math.max(1, Math.round(summary.time / 60)),
        },
        retryable: false,
      };
    })
    .catch(() => ({ result: null, retryable: true }))
    .finally(() => {
      window.clearTimeout(timeout);
    });
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

/**
 * Fetches pedestrian footpath geometry + distance/duration using open-data
 * routers with automatic failover and per-provider cooldowns:
 * - Priority calls (active map / detail view) use HK Lands Department's
 *   3D Pedestrian Route Search API first, failing over to OSRM routed-foot
 *   and Valhalla pedestrian.
 * - Background calls (list walk times) use Valhalla → OSRM so they never
 *   send burst traffic to the LandsD Map API.
 */
export const fetchWalkRoute = async (
  from: Location,
  to: Location,
  priority: boolean = false
): Promise<WalkRouteResult | null> => {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;
  if (approxMeters(from, to) < 25) return null;

  const key = getWalkCacheKey(from, to);
  const cached = walkCache.get(key);
  if (cached) return cached;

  const pending = inFlight.get(key);
  if (pending) {
    if (priority) promoteQueuedTask(key);
    return pending;
  }

  const customBase = getCustomRouterBase();
  const osrmBase = customBase ?? DEFAULT_OSRM_FOOT_BASE;

  const req = enqueueTask(
    key,
    async () => {
      const delays =
        priority || promotedKeys.has(key)
          ? PRIORITY_RETRY_DELAYS_MS
          : BG_RETRY_DELAYS_MS;

      for (let attempt = 0; attempt <= delays.length; attempt++) {
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          return null;
        }
        const now = Date.now();
        const isHigh = priority || promotedKeys.has(key);
        const providers: Array<() => Promise<RequestOutcome>> = [];
        if (customBase) {
          providers.push(() => requestOsrm(customBase, from, to));
        } else if (isHigh) {
          if (now >= landsdCooldownUntil) {
            providers.push(() => requestLandsD(from, to));
          }
          if (now >= osrmCooldownUntil) {
            providers.push(() => requestOsrm(osrmBase, from, to));
          }
          if (now >= valhallaCooldownUntil) {
            providers.push(() => requestValhalla(from, to));
          }
        } else {
          if (now >= valhallaCooldownUntil) {
            providers.push(() => requestValhalla(from, to));
          }
          if (now >= osrmCooldownUntil) {
            providers.push(() => requestOsrm(osrmBase, from, to));
          }
        }
        // If all providers are in cooldown, still try fallbacks to recover promptly
        if (providers.length === 0) {
          if (isHigh) providers.push(() => requestLandsD(from, to));
          providers.push(
            () => requestValhalla(from, to),
            () => requestOsrm(osrmBase, from, to)
          );
        }

        let anyRetryable = false;
        for (const call of providers) {
          const outcome = await call();
          if (outcome.result) {
            remember(key, outcome.result);
            return outcome.result;
          }
          if (outcome.retryable) anyRetryable = true;
        }
        if (!anyRetryable) return null;
        if (attempt >= delays.length) return null;
        await sleep(delays[attempt]);
      }
      return null;
    },
    priority
  ).finally(() => {
    inFlight.delete(key);
    promotedKeys.delete(key);
  });

  inFlight.set(key, req);
  return req;
};

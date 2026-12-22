import type { Location } from "hk-bus-eta";

export interface WalkRouteResult {
  coordinates: [number, number][];
  distanceMeters: number;
  durationMin: number;
}

const DEFAULT_WALK_ROUTER_BASE = "https://routing.openstreetmap.de/routed-foot";
const REQUEST_TIMEOUT_MS = 7000;
const RETRY_DELAY_MS = 700;
const MAX_CACHE_ENTRIES = 300;
const MAX_PRIORITY_CONCURRENT = 4;
const MAX_BG_CONCURRENT = 2;

const walkCache = new Map<string, WalkRouteResult>();
const inFlight = new Map<string, Promise<WalkRouteResult | null>>();
const listeners = new Set<() => void>();
let cacheVersion = 0;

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

const getRouterBase = (): string => {
  const custom = import.meta.env.VITE_WALK_ROUTER_URL as string | undefined;
  return (custom || DEFAULT_WALK_ROUTER_BASE).replace(/\/+$/, "");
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

const requestOnce = (url: string): Promise<WalkRouteResult | null> => {
  const controller = new AbortController();
  const timeout = window.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );
  return fetch(url, { signal: controller.signal })
    .then(async (res) => {
      if (!res.ok) return null;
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
        return null;
      }
      return {
        coordinates: coords,
        distanceMeters: Math.round(route.distance),
        // Match comfortable HK walking pace (~4.5 km/h) when duration is present
        durationMin: Math.max(1, Math.round(route.duration / 60)),
      };
    })
    .catch(() => null)
    .finally(() => {
      window.clearTimeout(timeout);
    });
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });

/**
 * Fetches pedestrian footpath geometry + distance/duration from an OSRM-compatible
 * foot router (defaulting to FOSSGIS public routed-foot; configurable via
 * `VITE_WALK_ROUTER_URL`). Priority requests (active map / detail view) use a
 * dedicated fast lane, promote already-queued background requests, and retry once
 * on transient failure.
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

  const url = `${getRouterBase()}/route/v1/foot/${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}?overview=full&geometries=geojson`;

  const req = enqueueTask(
    key,
    async () => {
      let result = await requestOnce(url);
      if (!result && priority) {
        await sleep(RETRY_DELAY_MS);
        result = await requestOnce(url);
      }
      if (result) remember(key, result);
      return result;
    },
    priority
  ).finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, req);
  return req;
};

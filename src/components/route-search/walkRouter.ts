import type { Location } from "hk-bus-eta";

export interface WalkRouteResult {
  coordinates: [number, number][];
  distanceMeters: number;
  durationMin: number;
}

const DEFAULT_WALK_ROUTER_BASE = "https://routing.openstreetmap.de/routed-foot";
const REQUEST_TIMEOUT_MS = 4500;
const MAX_CACHE_ENTRIES = 300;
const MAX_CONCURRENT_REQUESTS = 4;

const walkCache = new Map<string, WalkRouteResult>();
const inFlight = new Map<string, Promise<WalkRouteResult | null>>();
const listeners = new Set<() => void>();
let cacheVersion = 0;

let activeRequests = 0;
const pendingQueue: Array<() => void> = [];

const runWithLimit = <T>(
  fn: () => Promise<T>,
  priority: boolean = false
): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const start = () => {
      activeRequests++;
      fn()
        .then(resolve, reject)
        .finally(() => {
          activeRequests--;
          const next = pendingQueue.shift();
          if (next) next();
        });
    };
    if (activeRequests < MAX_CONCURRENT_REQUESTS) {
      start();
    } else if (priority) {
      pendingQueue.unshift(start);
    } else {
      pendingQueue.push(start);
    }
  });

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

/**
 * Fetches pedestrian footpath geometry + distance/duration from an OSRM-compatible
 * foot router (defaulting to FOSSGIS public routed-foot; configurable via
 * `VITE_WALK_ROUTER_URL`). Returns `null` when offline, too short, timed out, or
 * unavailable so callers fall back cleanly to the straight-line estimate.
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
  if (pending) return pending;

  const url = `${getRouterBase()}/route/v1/foot/${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}?overview=full&geometries=geojson`;

  const req = runWithLimit(() => {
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
        const result: WalkRouteResult = {
          coordinates: coords,
          distanceMeters: Math.round(route.distance),
          // Match comfortable HK walking pace (~4.5 km/h) when duration is present
          durationMin: Math.max(1, Math.round(route.duration / 60)),
        };
        remember(key, result);
        return result;
      })
      .catch(() => null)
      .finally(() => {
        window.clearTimeout(timeout);
      });
  }, priority).finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, req);
  return req;
};

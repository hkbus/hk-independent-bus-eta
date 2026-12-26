// MTR station exit location lookup.
// Fetched at runtime from https://data.hkbus.app/exits.mtr.json (published by
// hkbus/hk-bus-crawling from official MTR CSVs and LandsD map.gov.hk).

import type {
  Location as GeoLocation,
  RouteListEntry,
  StopListEntry,
} from "hk-bus-eta";
import { getDistance } from "../../utils";
import {
  SearchItinerary,
  SearchTransitLeg,
  getRouteStopsForCompany,
} from "./types";

const MTR_EXITS_URL = "https://data.hkbus.app/exits.mtr.json";
const RETRY_BACKOFF_MS = 5 * 60 * 1000;
// Skip suggesting a specific exit when the user explicitly picked the generic
// station center pin itself (no street-level origin/destination direction).
const MIN_EXIT_HINT_DISTANCE_M = 30;

export interface MtrExitInfo {
  name: {
    zh: string;
    en: string;
  };
  exit: string;
  lat: number;
  lng: number;
  barrierFree: boolean;
}

export interface WalkLegMtrExits {
  /** Exit used when leaving an MTR station at the start of this walk leg. */
  fromExit?: MtrExitInfo;
  /** Exit used when entering an MTR station at the end of this walk leg. */
  toExit?: MtrExitInfo;
}

let cachedByZh: Map<string, MtrExitInfo[]> | null = null;
let cachedByEn: Map<string, MtrExitInfo[]> | null = null;
let inFlight: Promise<boolean> | null = null;
let failedAt = 0;
let mtrExitsVersion = 0;
const listeners = new Set<() => void>();

const notifyListeners = () => {
  mtrExitsVersion += 1;
  listeners.forEach((fn) => fn());
};

const normalizeZh = (text: string): string => text.replace(/茘/g, "荔").trim();
const normalizeEn = (text: string): string => text.trim().toLowerCase();

export const getMtrExitsVersion = (): number => mtrExitsVersion;

export const subscribeMtrExits = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const loadMtrExits = (): Promise<boolean> => {
  if (cachedByZh && cachedByEn) return Promise.resolve(true);
  if (inFlight) return inFlight;
  if (failedAt > 0 && Date.now() - failedAt < RETRY_BACKOFF_MS) {
    return Promise.resolve(false);
  }
  inFlight = fetch(MTR_EXITS_URL)
    .then((r) => (r.ok ? (r.json() as Promise<MtrExitInfo[]>) : null))
    .then((rows) => {
      if (Array.isArray(rows) && rows.length > 0) {
        const byZh = new Map<string, MtrExitInfo[]>();
        const byEn = new Map<string, MtrExitInfo[]>();
        for (const row of rows) {
          if (
            !row?.name ||
            typeof row.exit !== "string" ||
            typeof row.lat !== "number" ||
            typeof row.lng !== "number"
          ) {
            continue;
          }
          const zhKey = normalizeZh(row.name.zh || "");
          if (zhKey) {
            const list = byZh.get(zhKey);
            if (list) list.push(row);
            else byZh.set(zhKey, [row]);
          }
          const enKey = normalizeEn(row.name.en || "");
          if (enKey) {
            const list = byEn.get(enKey);
            if (list) list.push(row);
            else byEn.set(enKey, [row]);
          }
        }
        cachedByZh = byZh;
        cachedByEn = byEn;
        failedAt = 0;
        notifyListeners();
        return true;
      }
      failedAt = Date.now();
      return false;
    })
    .catch(() => {
      failedAt = Date.now();
      return false;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
};

export const getMtrExitsForStation = (
  stationName?: { zh?: string; en?: string }
): MtrExitInfo[] => {
  if (!stationName || (!cachedByZh && !cachedByEn)) return [];
  if (stationName.zh && cachedByZh) {
    const byZh = cachedByZh.get(normalizeZh(stationName.zh));
    if (byZh && byZh.length > 0) return byZh;
  }
  if (stationName.en && cachedByEn) {
    const byEn = cachedByEn.get(normalizeEn(stationName.en));
    if (byEn && byEn.length > 0) return byEn;
  }
  return [];
};

export const findNearestMtrExit = (
  stationName: { zh?: string; en?: string } | undefined,
  target: GeoLocation | null | undefined,
  stationLocation?: GeoLocation | null
): MtrExitInfo | null => {
  if (!stationName || !target) return null;
  if (
    stationLocation &&
    getDistance(stationLocation, target) < MIN_EXIT_HINT_DISTANCE_M
  ) {
    return null;
  }
  const exits = getMtrExitsForStation(stationName);
  if (exits.length === 0) return null;
  let best = exits[0];
  let bestDist = getDistance(target, { lat: best.lat, lng: best.lng });
  for (let i = 1; i < exits.length; i += 1) {
    const d = getDistance(target, { lat: exits[i].lat, lng: exits[i].lng });
    if (d < bestDist) {
      bestDist = d;
      best = exits[i];
    }
  }
  return best;
};

const getStopEntryForLeg = (
  leg: SearchTransitLeg,
  seq: number,
  routeList: Record<string, RouteListEntry>,
  stopList: Record<string, StopListEntry>
): StopListEntry | null => {
  const route = routeList[leg.routeId];
  if (!route) return null;
  const stops = getRouteStopsForCompany(route.stops, leg.co);
  return stopList[stops[seq]] ?? null;
};

/**
 * Resolve recommended MTR exits for every walking leg in an itinerary that
 * connects an MTR station with the origin, destination, or a non-MTR stop.
 * Keyed by the walk leg index inside `itinerary.legs`.
 */
export const resolveWalkLegMtrExits = (
  itinerary: SearchItinerary | null,
  start: GeoLocation | null,
  end: GeoLocation | null,
  stopOverrides: Record<string, number>,
  routeList: Record<string, RouteListEntry>,
  stopList: Record<string, StopListEntry>
): Map<number, WalkLegMtrExits> => {
  const map = new Map<number, WalkLegMtrExits>();
  if (!itinerary || (!cachedByZh && !cachedByEn)) return map;

  const { legs } = itinerary;
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i];
    if (leg.type !== "walk") continue;

    const prevLeg = i > 0 ? legs[i - 1] : null;
    const nextLeg = i < legs.length - 1 ? legs[i + 1] : null;

    // Indoor MTR-to-MTR transfers stay inside the station; no street exit needed
    if (
      prevLeg?.type === "transit" &&
      nextLeg?.type === "transit" &&
      prevLeg.co === "mtr" &&
      nextLeg.co === "mtr"
    ) {
      continue;
    }

    const entry: WalkLegMtrExits = {};

    if (prevLeg?.type === "transit" && prevLeg.co === "mtr") {
      const mtrStop = getStopEntryForLeg(
        prevLeg,
        prevLeg.off,
        routeList,
        stopList
      );
      let target: GeoLocation | null = end;
      if (nextLeg?.type === "transit") {
        const nextOn = Math.min(
          nextLeg.off - 1,
          Math.max(nextLeg.on, nextLeg.on + (stopOverrides[nextLeg.key] ?? 0))
        );
        target =
          getStopEntryForLeg(nextLeg, nextOn, routeList, stopList)?.location ??
          null;
      }
      const exit = findNearestMtrExit(mtrStop?.name, target, mtrStop?.location);
      if (exit) entry.fromExit = exit;
    }

    if (nextLeg?.type === "transit" && nextLeg.co === "mtr") {
      const nextOn = Math.min(
        nextLeg.off - 1,
        Math.max(nextLeg.on, nextLeg.on + (stopOverrides[nextLeg.key] ?? 0))
      );
      const mtrStop = getStopEntryForLeg(nextLeg, nextOn, routeList, stopList);
      let target: GeoLocation | null = start;
      if (prevLeg?.type === "transit") {
        target =
          getStopEntryForLeg(prevLeg, prevLeg.off, routeList, stopList)
            ?.location ?? null;
      }
      const exit = findNearestMtrExit(mtrStop?.name, target, mtrStop?.location);
      if (exit) entry.toExit = exit;
    }

    if (entry.fromExit || entry.toExit) {
      map.set(i, entry);
    }
  }

  return map;
};

// MTR, Airport Express, and Light Rail adult Octopus fare table lookup.
// Fetched at runtime from https://data.hkbus.app/ (published by
// hkbus/hk-bus-crawling from official MTR / HK Gov open-data CSVs):
// - fares.mtr.json (mtr_lines_fares.csv)
// - fares.ael.json (airport_express_fares.csv)
// - fares.lightRail.json (light_rail_fares.csv)
//
// Each table loads independently and soft-fails cleanly if unavailable.

import type { SearchItinerary, SearchLeg, SearchTransitLeg } from "./types";

const MTR_FARES_URL = "https://data.hkbus.app/fares.mtr.json";
const AEL_FARES_URL = "https://data.hkbus.app/fares.ael.json";
const LIGHT_RAIL_FARES_URL = "https://data.hkbus.app/fares.lightRail.json";
const RETRY_BACKOFF_MS = 5 * 60 * 1000;

interface FareTablePayload {
  stations: string[];
  fares: (number | null)[][];
}

interface ParsedFareTable {
  index: Map<string, number>;
  fares: (number | null)[][];
}

interface FareTableLoader {
  get: () => ParsedFareTable | null;
  load: () => Promise<boolean>;
}

let mtrFaresVersion = 0;
const listeners = new Set<() => void>();

const notifyListeners = () => {
  mtrFaresVersion += 1;
  listeners.forEach((fn) => fn());
};

const createFareTableLoader = (url: string): FareTableLoader => {
  let cached: ParsedFareTable | null = null;
  let inFlight: Promise<ParsedFareTable | null> | null = null;
  let failedAt = 0;

  return {
    get: () => cached,
    load: () => {
      if (cached) return Promise.resolve(true);
      if (inFlight) return inFlight.then((res) => res !== null);
      if (failedAt > 0 && Date.now() - failedAt < RETRY_BACKOFF_MS) {
        return Promise.resolve(false);
      }
      inFlight = fetch(url)
        .then((r) => (r.ok ? (r.json() as Promise<FareTablePayload>) : null))
        .then((data) => {
          if (
            data &&
            Array.isArray(data.stations) &&
            Array.isArray(data.fares) &&
            data.stations.length === data.fares.length
          ) {
            const index = new Map<string, number>();
            for (let i = 0; i < data.stations.length; i += 1) {
              index.set(data.stations[i].toUpperCase(), i);
            }
            cached = { index, fares: data.fares };
            failedAt = 0;
            notifyListeners();
            return cached;
          }
          failedAt = Date.now();
          return null;
        })
        .catch(() => {
          failedAt = Date.now();
          return null;
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight.then((res) => res !== null);
    },
  };
};

const mtrLoader = createFareTableLoader(MTR_FARES_URL);
const aelLoader = createFareTableLoader(AEL_FARES_URL);
const lightRailLoader = createFareTableLoader(LIGHT_RAIL_FARES_URL);

export const subscribeMtrFares = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getMtrFaresVersion = (): number => mtrFaresVersion;

export const preloadMtrFares = (): Promise<boolean> =>
  Promise.all([
    mtrLoader.load(),
    aelLoader.load(),
    lightRailLoader.load(),
  ]).then(([mtrOk]) => mtrOk);

const lookupFare = (
  table: ParsedFareTable | null,
  fromStopId: string,
  toStopId: string
): number | null => {
  if (!table) return null;
  const from = fromStopId.toUpperCase();
  const to = toStopId.toUpperCase();
  if (from === to) return 0;
  let i = table.index.get(from);
  let j = table.index.get(to);
  if (i === undefined || j === undefined) return null;
  if (i > j) {
    const tmp = i;
    i = j;
    j = tmp;
  }
  const fare = table.fares[i]?.[j - i - 1];
  return typeof fare === "number" && Number.isFinite(fare) ? fare : null;
};

export const getMtrFare = (
  fromStopId: string,
  toStopId: string
): number | null => lookupFare(mtrLoader.get(), fromStopId, toStopId);

export const getAelFare = (
  fromStopId: string,
  toStopId: string
): number | null => lookupFare(aelLoader.get(), fromStopId, toStopId);

export const getLightRailFare = (
  fromStopId: string,
  toStopId: string
): number | null => lookupFare(lightRailLoader.get(), fromStopId, toStopId);

const isAelLeg = (leg: SearchTransitLeg): boolean =>
  leg.co === "mtr" && leg.route.toUpperCase() === "AEL";

const isRegularMtrLeg = (leg: SearchTransitLeg): boolean =>
  leg.co === "mtr" && leg.route.toUpperCase() !== "AEL";

const getLegEndpoints = (leg: SearchTransitLeg): [string, string] | null => {
  if (!Array.isArray(leg.stopIds) || leg.stopIds.length < 2) return null;
  const from = leg.stopIds[0];
  const to = leg.stopIds[leg.stopIds.length - 1];
  if (!from || !to) return null;
  return [from, to];
};

/**
 * Computes an itinerary's total adult Octopus fare using published fare tables:
 * - Contiguous regular MTR legs connected by `isMtrTransfer` (incl. CEN/HOK &
 *   TST/ETS) are priced as a single MTR journey via `fares.mtr.json`.
 * - Airport Express legs are priced via `fares.ael.json`.
 * - Contiguous Light Rail legs are priced as a single Light Rail journey via
 *   `fares.lightRail.json`.
 * Returns null if any leg's required fare table is unavailable or lacks a fare
 * (soft fail; search results remain unaffected).
 * Note: cross-system Octopus interchange discounts (e.g. AEL free MTR transfer
 * or MTR<->Light Rail concessions) are not modeled.
 */
export const getItineraryTotalFare = (
  itinerary: SearchItinerary
): number | null => {
  const hasRail = itinerary.legs.some(
    (leg) =>
      leg.type === "transit" && (leg.co === "mtr" || leg.co === "lightRail")
  );
  if (!hasRail) return itinerary.totalFare;

  let total = 0;
  let mtrRunStart: string | null = null;
  let mtrRunEnd: string | null = null;
  let lrRunStart: string | null = null;
  let lrRunEnd: string | null = null;

  const flushMtrRun = (): boolean => {
    if (mtrRunStart === null || mtrRunEnd === null) return true;
    const fare = getMtrFare(mtrRunStart, mtrRunEnd);
    mtrRunStart = null;
    mtrRunEnd = null;
    if (fare === null) return false;
    total += fare;
    return true;
  };

  const flushLrRun = (): boolean => {
    if (lrRunStart === null || lrRunEnd === null) return true;
    const fare = getLightRailFare(lrRunStart, lrRunEnd);
    lrRunStart = null;
    lrRunEnd = null;
    if (fare === null) return false;
    total += fare;
    return true;
  };

  for (const leg of itinerary.legs) {
    if (leg.type === "walk") {
      if (!leg.isMtrTransfer) {
        if (!flushMtrRun()) return null;
      }
      continue;
    }
    if (isRegularMtrLeg(leg)) {
      if (!flushLrRun()) return null;
      const endpoints = getLegEndpoints(leg);
      if (!endpoints) return null;
      if (mtrRunStart === null) mtrRunStart = endpoints[0];
      mtrRunEnd = endpoints[1];
      continue;
    }
    if (isAelLeg(leg)) {
      if (!flushMtrRun() || !flushLrRun()) return null;
      const endpoints = getLegEndpoints(leg);
      if (!endpoints) return null;
      const fare = getAelFare(endpoints[0], endpoints[1]);
      if (fare === null) return null;
      total += fare;
      continue;
    }
    if (leg.co === "lightRail") {
      if (!flushMtrRun()) return null;
      const endpoints = getLegEndpoints(leg);
      if (!endpoints) return null;
      if (lrRunStart === null) lrRunStart = endpoints[0];
      lrRunEnd = endpoints[1];
      continue;
    }
    if (!flushMtrRun() || !flushLrRun()) return null;
    if (leg.fare === null || !Number.isFinite(leg.fare)) return null;
    total += leg.fare;
  }

  if (!flushMtrRun() || !flushLrRun()) return null;
  return Math.round(total * 10) / 10;
};

/**
 * For leg detail rows: returns the fare to display on a single transit leg.
 * - Standalone regular MTR, Airport Express, and Light Rail legs show their
 *   exact station-to-station adult Octopus fare (or null if soft-failed).
 * - Legs inside a multi-leg regular MTR or Light Rail journey return null so
 *   individual fares are not shown as if charged separately (the combined fare
 *   is displayed in the header).
 */
export const getDisplayLegFare = (
  legs: SearchLeg[],
  legIdx: number,
  leg: SearchTransitLeg
): number | null => {
  if (isAelLeg(leg)) {
    const endpoints = getLegEndpoints(leg);
    return endpoints ? getAelFare(endpoints[0], endpoints[1]) : null;
  }

  if (isRegularMtrLeg(leg)) {
    if (!mtrLoader.get()) return null;
    const prevLeg = legIdx > 0 ? legs[legIdx - 1] : null;
    const prevPrevLeg = legIdx > 1 ? legs[legIdx - 2] : null;
    const linkedPrev =
      (prevLeg?.type === "walk" &&
        Boolean(prevLeg.isMtrTransfer) &&
        prevPrevLeg?.type === "transit" &&
        isRegularMtrLeg(prevPrevLeg)) ||
      (prevLeg?.type === "transit" && isRegularMtrLeg(prevLeg));

    const nextLeg = legIdx + 1 < legs.length ? legs[legIdx + 1] : null;
    const nextNextLeg = legIdx + 2 < legs.length ? legs[legIdx + 2] : null;
    const linkedNext =
      (nextLeg?.type === "walk" &&
        Boolean(nextLeg.isMtrTransfer) &&
        nextNextLeg?.type === "transit" &&
        isRegularMtrLeg(nextNextLeg)) ||
      (nextLeg?.type === "transit" && isRegularMtrLeg(nextLeg));

    if (linkedPrev || linkedNext) return null;
    const endpoints = getLegEndpoints(leg);
    return endpoints ? getMtrFare(endpoints[0], endpoints[1]) : null;
  }

  if (leg.co === "lightRail") {
    if (!lightRailLoader.get()) return null;
    const prevLeg = legIdx > 0 ? legs[legIdx - 1] : null;
    const prevPrevLeg = legIdx > 1 ? legs[legIdx - 2] : null;
    const linkedPrev =
      (prevLeg?.type === "walk" &&
        prevPrevLeg?.type === "transit" &&
        prevPrevLeg.co === "lightRail") ||
      (prevLeg?.type === "transit" && prevLeg.co === "lightRail");

    const nextLeg = legIdx + 1 < legs.length ? legs[legIdx + 1] : null;
    const nextNextLeg = legIdx + 2 < legs.length ? legs[legIdx + 2] : null;
    const linkedNext =
      (nextLeg?.type === "walk" &&
        nextNextLeg?.type === "transit" &&
        nextNextLeg.co === "lightRail") ||
      (nextLeg?.type === "transit" && nextLeg.co === "lightRail");

    if (linkedPrev || linkedNext) return null;
    const endpoints = getLegEndpoints(leg);
    return endpoints ? getLightRailFare(endpoints[0], endpoints[1]) : null;
  }

  return leg.fare;
};

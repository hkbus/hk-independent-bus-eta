// MTR adult Octopus fare table lookup.
// Fetched at runtime from https://data.hkbus.app/fares.mtr.json
// (published by hkbus/hk-bus-crawling from HK Gov Open Data
// https://opendata.mtr.com.hk/data/mtr_lines_fares.csv).

import type { SearchItinerary, SearchLeg, SearchTransitLeg } from "./types";

const MTR_FARES_URL = "https://data.hkbus.app/fares.mtr.json";

interface MtrFareTable {
  stations: string[];
  fares: (number | null)[][];
}

interface ParsedMtrFares {
  index: Map<string, number>;
  fares: (number | null)[][];
}

let cachedFares: ParsedMtrFares | null = null;
let inFlightFetch: Promise<ParsedMtrFares | null> | null = null;
let mtrFaresVersion = 0;
const listeners = new Set<() => void>();

export const subscribeMtrFares = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getMtrFaresVersion = (): number => mtrFaresVersion;

export const preloadMtrFares = (): Promise<boolean> => {
  if (cachedFares) return Promise.resolve(true);
  if (inFlightFetch) return inFlightFetch.then((res) => res !== null);
  inFlightFetch = fetch(MTR_FARES_URL)
    .then((r) => (r.ok ? (r.json() as Promise<MtrFareTable>) : null))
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
        cachedFares = { index, fares: data.fares };
        mtrFaresVersion += 1;
        listeners.forEach((fn) => fn());
        return cachedFares;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inFlightFetch = null;
    });
  return inFlightFetch.then((res) => res !== null);
};

export const getMtrFare = (
  fromStopId: string,
  toStopId: string
): number | null => {
  if (!cachedFares) return null;
  const from = fromStopId.toUpperCase();
  const to = toStopId.toUpperCase();
  if (from === to) return 0;
  let i = cachedFares.index.get(from);
  let j = cachedFares.index.get(to);
  if (i === undefined || j === undefined) return null;
  if (i > j) {
    const tmp = i;
    i = j;
    j = tmp;
  }
  const fare = cachedFares.fares[i]?.[j - i - 1];
  return typeof fare === "number" && Number.isFinite(fare) ? fare : null;
};

const getLegEndpoints = (leg: SearchTransitLeg): [string, string] | null => {
  if (!Array.isArray(leg.stopIds) || leg.stopIds.length < 2) return null;
  const from = leg.stopIds[0];
  const to = leg.stopIds[leg.stopIds.length - 1];
  if (!from || !to) return null;
  return [from, to];
};

/**
 * Computes an itinerary's total fare, combining any contiguous MTR legs
 * connected via paid-area / Octopus interchanges (`isMtrTransfer`) into a
 * single MTR Octopus journey fare.
 */
export const getItineraryTotalFare = (
  itinerary: SearchItinerary
): number | null => {
  const hasMtr = itinerary.legs.some(
    (leg) => leg.type === "transit" && leg.co === "mtr"
  );
  if (!hasMtr) return itinerary.totalFare;
  if (!cachedFares) return null;

  let total = 0;
  let mtrRunStart: string | null = null;
  let mtrRunEnd: string | null = null;

  const flushMtrRun = (): boolean => {
    if (mtrRunStart === null || mtrRunEnd === null) return true;
    const fare = getMtrFare(mtrRunStart, mtrRunEnd);
    mtrRunStart = null;
    mtrRunEnd = null;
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
    if (leg.co === "mtr") {
      const endpoints = getLegEndpoints(leg);
      if (!endpoints) return null;
      if (mtrRunStart === null) {
        mtrRunStart = endpoints[0];
      }
      mtrRunEnd = endpoints[1];
      continue;
    }
    if (!flushMtrRun()) return null;
    if (leg.fare === null || !Number.isFinite(leg.fare)) return null;
    total += leg.fare;
  }

  if (!flushMtrRun()) return null;
  return total;
};

/**
 * For leg detail rows: returns the fare to display on a single transit leg.
 * Standalone MTR legs show their exact station-to-station Octopus fare; legs
 * inside a multi-leg MTR journey return null so individual fares are not
 * displayed as if charged separately (the combined fare is shown in the header).
 */
export const getDisplayLegFare = (
  legs: SearchLeg[],
  legIdx: number,
  leg: SearchTransitLeg
): number | null => {
  if (leg.co !== "mtr") return leg.fare;
  if (!cachedFares) return null;

  // Check if adjacent transit leg is also MTR linked by an MTR transfer walk
  const prevLeg = legIdx > 0 ? legs[legIdx - 1] : null;
  const prevPrevLeg = legIdx > 1 ? legs[legIdx - 2] : null;
  const linkedPrev =
    (prevLeg?.type === "walk" &&
      Boolean(prevLeg.isMtrTransfer) &&
      prevPrevLeg?.type === "transit" &&
      prevPrevLeg.co === "mtr") ||
    (prevLeg?.type === "transit" && prevLeg.co === "mtr");

  const nextLeg = legIdx + 1 < legs.length ? legs[legIdx + 1] : null;
  const nextNextLeg = legIdx + 2 < legs.length ? legs[legIdx + 2] : null;
  const linkedNext =
    (nextLeg?.type === "walk" &&
      Boolean(nextLeg.isMtrTransfer) &&
      nextNextLeg?.type === "transit" &&
      nextNextLeg.co === "mtr") ||
    (nextLeg?.type === "transit" && nextLeg.co === "mtr");

  if (linkedPrev || linkedNext) return null;
  const endpoints = getLegEndpoints(leg);
  return endpoints ? getMtrFare(endpoints[0], endpoints[1]) : null;
};

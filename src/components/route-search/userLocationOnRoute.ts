import type { Location, RouteList, StopList } from "hk-bus-eta";
import { getDistance } from "../../utils";
import { SearchLeg, getRouteStopsForCompany } from "./types";

/** Snap directly onto a stop when within this radius (metres). */
export const AT_STOP_MAX_METERS = 120;

/** Ignore locations farther than this from the leg's stop-to-stop polyline (metres). */
export const ON_ROUTE_MAX_METERS = 350;

/** Snap a projected segment ratio within this margin of either endpoint to that stop. */
const SEGMENT_SNAP_RATIO = 0.12;

export type UserRoutePosition =
  | {
      kind: "at";
      /** 0-based index within the leg's stops slice (0 = boarding, n-1 = alighting). */
      stopIdx: number;
      distanceMeters: number;
    }
  | {
      kind: "between";
      /** 0-based indices within the leg's stops slice (toIdx === fromIdx + 1). */
      fromIdx: number;
      toIdx: number;
      /** Projection ratio along [fromIdx, toIdx] in (0, 1). */
      t: number;
      distanceMeters: number;
    };

export interface UserItineraryMatch {
  legIdx: number;
  position: UserRoutePosition;
}

const isValidLocation = (loc: Location | null | undefined): loc is Location =>
  Boolean(
    loc &&
      typeof loc.lat === "number" &&
      Number.isFinite(loc.lat) &&
      typeof loc.lng === "number" &&
      Number.isFinite(loc.lng)
  );

/**
 * Project `userLocation` onto an ordered list of stop locations for one transit
 * leg. Returns the closest stop or segment position if within
 * `ON_ROUTE_MAX_METERS`, otherwise `null`.
 */
export const locateUserOnStops = (
  userLocation: Location | null | undefined,
  stopLocations: Array<Location | null | undefined>
): UserRoutePosition | null => {
  if (!isValidLocation(userLocation) || stopLocations.length < 2) return null;

  let bestStopIdx = -1;
  let bestStopDist = Infinity;

  for (let i = 0; i < stopLocations.length; i++) {
    const loc = stopLocations[i];
    if (!isValidLocation(loc)) continue;
    const d = getDistance(userLocation, loc);
    if (d < bestStopDist) {
      bestStopDist = d;
      bestStopIdx = i;
    }
  }

  if (bestStopIdx === -1) return null;

  // Check consecutive valid segments in local equirectangular metres.
  const mPerLat = 110540;
  const mPerLng =
    111320 * Math.max(0.2, Math.cos((userLocation.lat * Math.PI) / 180));

  let bestSegFrom = -1;
  let bestSegTo = -1;
  let bestSegT = 0;
  let bestSegDist = Infinity;

  for (let i = 0; i < stopLocations.length - 1; i++) {
    const a = stopLocations[i];
    const b = stopLocations[i + 1];
    if (!isValidLocation(a) || !isValidLocation(b)) continue;

    const ax = (a.lng - userLocation.lng) * mPerLng;
    const ay = (a.lat - userLocation.lat) * mPerLat;
    const bx = (b.lng - userLocation.lng) * mPerLng;
    const by = (b.lat - userLocation.lat) * mPerLat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 0) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    }
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d = Math.hypot(px, py);

    if (d < bestSegDist) {
      bestSegDist = d;
      bestSegFrom = i;
      bestSegTo = i + 1;
      bestSegT = t;
    }
  }

  if (bestStopDist <= AT_STOP_MAX_METERS && bestStopDist <= bestSegDist + 10) {
    return {
      kind: "at",
      stopIdx: bestStopIdx,
      distanceMeters: bestStopDist,
    };
  }

  if (bestSegFrom !== -1 && bestSegDist <= ON_ROUTE_MAX_METERS) {
    if (bestSegT <= SEGMENT_SNAP_RATIO) {
      return {
        kind: "at",
        stopIdx: bestSegFrom,
        distanceMeters: getDistance(
          userLocation,
          stopLocations[bestSegFrom]!
        ),
      };
    }
    if (bestSegT >= 1 - SEGMENT_SNAP_RATIO) {
      return {
        kind: "at",
        stopIdx: bestSegTo,
        distanceMeters: getDistance(userLocation, stopLocations[bestSegTo]!),
      };
    }
    return {
      kind: "between",
      fromIdx: bestSegFrom,
      toIdx: bestSegTo,
      t: bestSegT,
      distanceMeters: bestSegDist,
    };
  }

  return null;
};

/**
 * Find the single closest transit leg in an itinerary containing `userLocation`
 * so transfer stops never display duplicate location dots.
 */
export const findUserOnItinerary = (
  userLocation: Location | null | undefined,
  legs: SearchLeg[],
  routeList: RouteList,
  stopList: StopList
): UserItineraryMatch | null => {
  if (!isValidLocation(userLocation)) return null;

  let best: UserItineraryMatch | null = null;
  for (let legIdx = 0; legIdx < legs.length; legIdx++) {
    const leg = legs[legIdx];
    if (leg.type !== "transit") continue;
    const route = routeList[leg.routeId];
    if (!route) continue;
    const stops = getRouteStopsForCompany(route.stops, leg.co);
    const stopLocations = stops
      .slice(leg.on, leg.off + 1)
      .map((sid) => stopList[sid]?.location);
    const pos = locateUserOnStops(userLocation, stopLocations);
    if (!pos) continue;
    if (!best || pos.distanceMeters < best.position.distanceMeters) {
      best = { legIdx, position: pos };
    }
  }
  return best;
};

/**
 * Normalized progress in [0, 1] along a transit leg's vertical spine for
 * collapsed-view dot placement.
 */
export const getUserDotProgress = (
  position: UserRoutePosition,
  stopCount: number
): number => {
  if (stopCount <= 1) return 0;
  const span = stopCount - 1;
  if (position.kind === "at") {
    return Math.max(0, Math.min(1, position.stopIdx / span));
  }
  return Math.max(0, Math.min(1, (position.fromIdx + position.t) / span));
};

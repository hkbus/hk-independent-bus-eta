import type { EtaDb, RouteList, StopListEntry } from "hk-bus-eta";
import {
  estimateStopOffsetMin,
  getContinuationSchedule,
  getScheduledDepartures,
  getScheduledDeparturesBefore,
} from "../../timetable";
import { getCachedWalkRoute } from "./walkRouter";
import {
  LeaveTimeMode,
  SearchItinerary,
  SearchTransitLeg,
  getRouteStopsForCompany,
} from "./types";

export interface ScheduleEtaSnapshot {
  etaMsList: number[];
}

export interface MissedConnectionInfo {
  legIdx: number;
  labels: string[];
  lastEtaMs: number;
}

export interface ItineraryScheduleResult {
  missedConnection: MissedConnectionInfo | null;
  effectiveTotalMin: number;
  scheduleStartMs: number;
  scheduleEndMs: number;
  isEstimatedSchedule: boolean;
  maxWaitMin: number;
}

export interface RoutedWalkStats {
  totalWalkMin: number;
  totalWalkMeters: number;
}

/**
 * Sum walking minutes and meters using cached LandsD routed paths when
 * available, falling back to straight-line worker estimates. Matches the
 * exact numbers shown on RouteBadgeChain walk pills.
 */
export const getRoutedWalkStats = (it: SearchItinerary): RoutedWalkStats => {
  let totalWalkMin = 0;
  let totalWalkMeters = 0;
  for (const leg of it.legs) {
    if (leg.type !== "walk") continue;
    const routed = leg.isMtrTransfer
      ? null
      : getCachedWalkRoute(leg.from, leg.to);
    totalWalkMin += routed ? routed.durationMin : leg.estMin;
    totalWalkMeters += routed ? routed.distanceMeters : leg.distanceMeters;
  }
  return { totalWalkMin, totalWalkMeters };
};

export interface ComputeScheduleParams {
  itinerary: SearchItinerary;
  legOptions?: SearchTransitLeg[][];
  stopOverrides: Record<string, number>;
  routeList: RouteList;
  stopList: Record<string, StopListEntry>;
  holidays: string[];
  serviceDayMap: EtaDb["serviceDayMap"];
  leaveTimeMode: LeaveTimeMode;
  targetArriveMs?: number;
  departAnchorMs: number;
  displayTotalMin: number;
  canFetchEta?: boolean;
  legEtaKeys?: Array<{ key: string; label: string; legIdx: number }>;
  scheduleEtaResults?: Record<string, ScheduleEtaSnapshot>;
}

/**
 * Pure schedule & duration computation shared between SearchResultList (row
 * display) and RouteSearchPage (sorting), guaranteeing Fastest / Best / Less
 * walking / Fewest transfers always agree with the displayed values.
 */
export const computeItinerarySchedule = ({
  itinerary,
  legOptions,
  stopOverrides,
  routeList,
  stopList,
  holidays,
  serviceDayMap,
  leaveTimeMode,
  targetArriveMs,
  departAnchorMs,
  displayTotalMin,
  canFetchEta = false,
  legEtaKeys = [],
  scheduleEtaResults = {},
}: ComputeScheduleParams): ItineraryScheduleResult => {
  const getWalkMin = (leg: {
    from: { lat: number; lng: number };
    to: { lat: number; lng: number };
    estMin: number;
    isMtrTransfer?: boolean;
  }) => {
    if (leg.isMtrTransfer) return leg.estMin;
    const routed = getCachedWalkRoute(leg.from, leg.to);
    return routed ? routed.durationMin : leg.estMin;
  };
  const getTransitIdxAt = (idx: number) => {
    let c = 0;
    for (let k = 0; k < idx; k++) {
      if (itinerary.legs[k].type === "transit") c++;
    }
    return c;
  };

  if (leaveTimeMode === "arrive" && targetArriveMs !== undefined) {
    let hasMatchedEta = false;
    let hasScheduledLeg = false;
    let hasEstimatedLeg = false;
    let missed: MissedConnectionInfo | null = null;

    const picked: Array<{
      startMs: number;
      endMs: number;
      isUnknown: boolean;
    }> = new Array(itinerary.legs.length);

    let backCursor = targetArriveMs;
    for (let i = itinerary.legs.length - 1; i >= 0; i--) {
      const leg = itinerary.legs[i];
      if (leg.type === "walk") {
        const endMs = backCursor;
        const startMs = endMs - getWalkMin(leg) * 60000;
        picked[i] = { startMs, endMs, isUnknown: false };
        backCursor = startMs;
        continue;
      }

      const currentLegIdx = getTransitIdxAt(i);
      const legChecks = legEtaKeys.filter((b) => b.legIdx === currentLegIdx);
      const loaded = canFetchEta
        ? legChecks
            .map((b) => scheduleEtaResults[b.key])
            .filter((res): res is ScheduleEtaSnapshot => Boolean(res))
        : [];
      const allLoaded =
        canFetchEta &&
        legChecks.length > 0 &&
        loaded.length === legChecks.length;
      const allLiveMs = loaded.flatMap((res) => res.etaMsList);

      const latestAlightMs =
        i < itinerary.legs.length - 1 ? backCursor - 60000 : backCursor;
      const latestBoardMs = latestAlightMs - leg.estRideMin * 60000;
      const catchableMs = allLiveMs.filter((ms) => ms <= latestBoardMs);
      if (
        !missed &&
        allLoaded &&
        allLiveMs.length > 0 &&
        catchableMs.length === 0
      ) {
        missed = {
          legIdx: currentLegIdx,
          labels: legChecks.map((b) => b.label),
          lastEtaMs: Math.min(...allLiveMs),
        };
      }

      let scheduledBoardMs: number | null = null;
      let scheduledIsTerminus = false;
      if (catchableMs.length === 0 && !missed) {
        const alts = legOptions?.[currentLegIdx];
        const cands = alts && alts.length > 0 ? alts : [leg];
        for (const c of cands) {
          if (c.co === "mtr") continue;
          const cRoute = routeList[c.routeId];
          if (!cRoute?.freq) continue;
          const cSeq = Math.min(
            c.off - 1,
            Math.max(c.on, c.on + (stopOverrides[c.key] ?? 0))
          );
          const cStops = getRouteStopsForCompany(cRoute.stops, c.co);
          const stopOffsetMin =
            cSeq === 0
              ? 0
              : estimateStopOffsetMin(c.co, cRoute, stopList, cStops, cSeq);
          const prev = getScheduledDeparturesBefore(
            cRoute.freq,
            latestBoardMs,
            holidays,
            serviceDayMap,
            1,
            stopOffsetMin
          )[0];
          if (
            prev !== undefined &&
            (scheduledBoardMs === null || prev > scheduledBoardMs)
          ) {
            scheduledBoardMs = prev;
            scheduledIsTerminus = cSeq === 0;
          }
        }
      }

      if (catchableMs.length > 0) {
        hasMatchedEta = true;
      } else if (scheduledBoardMs !== null) {
        hasScheduledLeg = true;
        if (!scheduledIsTerminus) hasEstimatedLeg = true;
      } else {
        hasEstimatedLeg = true;
      }

      const boardMs =
        catchableMs.length > 0
          ? Math.max(...catchableMs)
          : scheduledBoardMs !== null
            ? scheduledBoardMs
            : latestBoardMs;
      const endMs = boardMs + leg.estRideMin * 60000;
      picked[i] = {
        startMs: boardMs,
        endMs,
        isUnknown: catchableMs.length === 0 && scheduledBoardMs === null,
      };
      backCursor = boardMs;
    }

    const startMs = picked[0]?.startMs ?? departAnchorMs;
    let fwdCursor = startMs;
    let lastEndMs = targetArriveMs;
    let longestWait = 0;
    for (let i = 0; i < itinerary.legs.length; i++) {
      const leg = itinerary.legs[i];
      if (leg.type === "walk") {
        fwdCursor += getWalkMin(leg) * 60000;
        lastEndMs = fwdCursor;
        continue;
      }
      const p = picked[i];
      if (!p.isUnknown) {
        const waitMin = Math.max(
          0,
          Math.round((p.startMs - fwdCursor) / 60000)
        );
        if (waitMin > longestWait) longestWait = waitMin;
      }
      lastEndMs = p.endMs;
      fwdCursor = p.endMs + 60000;
    }
    const endMs = lastEndMs;

    if (!hasMatchedEta && !hasScheduledLeg) {
      return {
        missedConnection: missed,
        effectiveTotalMin: displayTotalMin,
        scheduleStartMs: targetArriveMs - displayTotalMin * 60000,
        scheduleEndMs: targetArriveMs,
        isEstimatedSchedule: true,
        maxWaitMin: 0,
      };
    }
    return {
      missedConnection: missed,
      effectiveTotalMin: Math.max(1, Math.round((endMs - startMs) / 60000)),
      scheduleStartMs: startMs,
      scheduleEndMs: endMs,
      isEstimatedSchedule: hasEstimatedLeg,
      maxWaitMin: longestWait,
    };
  }

  let cursor = departAnchorMs;
  let tIdx = 0;
  let hasMatchedEta = false;
  let hasScheduledLeg = false;
  let hasEstimatedLeg = false;
  let longestWait = 0;
  for (const leg of itinerary.legs) {
    if (leg.type === "walk") {
      cursor += getWalkMin(leg) * 60000;
      continue;
    }
    const currentLegIdx = tIdx++;
    const legChecks = legEtaKeys.filter((b) => b.legIdx === currentLegIdx);
    const loaded = canFetchEta
      ? legChecks
          .map((b) => scheduleEtaResults[b.key])
          .filter((res): res is ScheduleEtaSnapshot => Boolean(res))
      : [];
    const allLiveMs = loaded.flatMap((res) => res.etaMsList);
    const catchableMs = allLiveMs.filter((ms) => ms >= cursor);
    const latestLiveMs = allLiveMs.length > 0 ? Math.max(...allLiveMs) : null;
    const alts = legOptions?.[currentLegIdx];
    const cands = alts && alts.length > 0 ? alts : [leg];

    let scheduledBoardMs: number | null = null;
    let scheduledIsTerminus = false;
    if (catchableMs.length === 0) {
      for (const c of cands) {
        if (c.co === "mtr") continue;
        const cRoute = routeList[c.routeId];
        if (!cRoute?.freq) continue;
        const cSeq = Math.min(
          c.off - 1,
          Math.max(c.on, c.on + (stopOverrides[c.key] ?? 0))
        );
        const cStops = getRouteStopsForCompany(cRoute.stops, c.co);
        const stopOffsetMin =
          cSeq === 0
            ? 0
            : estimateStopOffsetMin(c.co, cRoute, stopList, cStops, cSeq);
        const next =
          latestLiveMs !== null
            ? getContinuationSchedule(
                cRoute.freq,
                latestLiveMs,
                cursor,
                holidays,
                serviceDayMap,
                stopOffsetMin
              )
            : (getScheduledDepartures(
                cRoute.freq,
                cursor,
                holidays,
                serviceDayMap,
                1,
                stopOffsetMin
              )[0] ?? null);
        if (
          next !== null &&
          (scheduledBoardMs === null || next < scheduledBoardMs)
        ) {
          scheduledBoardMs = next;
          scheduledIsTerminus = cSeq === 0;
        }
      }
    }

    if (catchableMs.length > 0) {
      hasMatchedEta = true;
      const waitMin = Math.max(
        0,
        Math.round((Math.min(...catchableMs) - cursor) / 60000)
      );
      if (waitMin > longestWait) longestWait = waitMin;
    } else if (scheduledBoardMs !== null) {
      hasScheduledLeg = true;
      if (!scheduledIsTerminus) hasEstimatedLeg = true;
      const waitMin = Math.max(
        0,
        Math.round((scheduledBoardMs - cursor) / 60000)
      );
      if (waitMin > longestWait) longestWait = waitMin;
    } else {
      hasEstimatedLeg = true;
    }
    const boardMs =
      catchableMs.length > 0
        ? Math.min(...catchableMs)
        : scheduledBoardMs !== null
          ? scheduledBoardMs
          : cursor;
    cursor = boardMs + (leg.estRideMin + 1) * 60000;
  }

  if (!hasMatchedEta && !hasScheduledLeg) {
    return {
      missedConnection: null,
      effectiveTotalMin: displayTotalMin,
      scheduleStartMs: departAnchorMs,
      scheduleEndMs: departAnchorMs + displayTotalMin * 60000,
      isEstimatedSchedule: true,
      maxWaitMin: 0,
    };
  }
  return {
    missedConnection: null,
    effectiveTotalMin: Math.max(
      1,
      Math.round((cursor - departAnchorMs) / 60000)
    ),
    scheduleStartMs: departAnchorMs,
    scheduleEndMs: cursor,
    isEstimatedSchedule: hasEstimatedLeg,
    maxWaitMin: longestWait,
  };
};

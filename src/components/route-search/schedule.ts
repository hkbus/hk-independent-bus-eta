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
  isBeforeMinute,
} from "./types";

export interface ScheduleEtaSnapshot {
  etaMsList: number[];
}

export interface MissedConnectionInfo {
  legIdx: number;
  labels: string[];
  earliestEtaMs: number;
  latestBoardMs: number;
}

export interface ItineraryScheduleResult {
  missedConnection: MissedConnectionInfo | null;
  effectiveTotalMin: number;
  scheduleStartMs: number;
  scheduleEndMs: number;
  isEstimatedSchedule: boolean;
  maxWaitMin: number;
  sortedLegOptions?: SearchTransitLeg[][];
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

export interface SortLegAlternativesParams {
  alternatives: SearchTransitLeg[];
  leaveTimeMode: LeaveTimeMode;
  targetMs: number;
  routeList: RouteList;
  stopList: Record<string, StopListEntry>;
  holidays: string[];
  serviceDayMap: EtaDb["serviceDayMap"];
  canFetchEta: boolean;
  scheduleEtaResults: Record<string, ScheduleEtaSnapshot>;
}

/**
 * Order grouped alternative routes for a single transit leg so the route the
 * user is most likely to catch first appears first:
 * 1) catchable live ETA (soonest in forward mode, latest <= deadline in arrive-by)
 * 2) scheduled timetable fallback
 * 3) uncatchable live ETA only (soonest)
 * 4) no ETA or schedule (original order preserved)
 */
export const sortLegAlternativesByEta = ({
  alternatives,
  leaveTimeMode,
  targetMs,
  routeList,
  stopList,
  holidays,
  serviceDayMap,
  canFetchEta,
  scheduleEtaResults,
}: SortLegAlternativesParams): SearchTransitLeg[] => {
  if (alternatives.length <= 1) return alternatives;

  const isArrive = leaveTimeMode === "arrive";
  const ranked = alternatives.map((leg, origIdx) => {
    const key = `${leg.routeId.toUpperCase()}/${leg.on}`;
    const snap = canFetchEta ? scheduleEtaResults[key] : undefined;
    const liveMsList = snap?.etaMsList ?? [];
    const latestLiveMs = liveMsList.length > 0 ? Math.max(...liveMsList) : null;

    let tier = 3;
    let score = 0;

    if (isArrive) {
      const catchable = liveMsList.filter((ms) => !isBeforeMinute(targetMs, ms));
      const bestLiveMs =
        catchable.length > 0 ? Math.max(...catchable) : null;
      const cRoute = leg.co === "mtr" ? undefined : routeList[leg.routeId];
      const liveCoversPastDeadline =
        latestLiveMs !== null && latestLiveMs >= targetMs;
      let scheduledPrev: number | null = null;
      if (cRoute?.freq && !liveCoversPastDeadline) {
        const cStops = getRouteStopsForCompany(cRoute.stops, leg.co);
        const stopOffsetMin =
          leg.on === 0
            ? 0
            : estimateStopOffsetMin(leg.co, cRoute, stopList, cStops, leg.on);
        scheduledPrev =
          getScheduledDeparturesBefore(
            cRoute.freq,
            targetMs,
            holidays,
            serviceDayMap,
            1,
            stopOffsetMin
          )[0] ?? null;
      }
      if (bestLiveMs !== null) {
        tier = 0;
        const effectiveMs =
          scheduledPrev !== null && scheduledPrev > bestLiveMs
            ? scheduledPrev
            : bestLiveMs;
        score = -effectiveMs;
      } else if (scheduledPrev !== null) {
        tier = 1;
        score = -scheduledPrev;
      } else if (liveMsList.length > 0) {
        tier = 2;
        score = Math.min(...liveMsList);
      }
    } else {
      const catchable = liveMsList.filter((ms) => !isBeforeMinute(ms, targetMs));
      if (catchable.length > 0) {
        tier = 0;
        score = Math.min(...catchable);
      } else {
        const cRoute = leg.co === "mtr" ? undefined : routeList[leg.routeId];
        if (cRoute?.freq) {
          const cStops = getRouteStopsForCompany(cRoute.stops, leg.co);
          const stopOffsetMin =
            leg.on === 0
              ? 0
              : estimateStopOffsetMin(leg.co, cRoute, stopList, cStops, leg.on);
          const next =
            latestLiveMs !== null
              ? getContinuationSchedule(
                  cRoute.freq,
                  latestLiveMs,
                  targetMs,
                  holidays,
                  serviceDayMap,
                  stopOffsetMin
                )
              : (getScheduledDepartures(
                  cRoute.freq,
                  targetMs,
                  holidays,
                  serviceDayMap,
                  1,
                  stopOffsetMin
                )[0] ?? null);
          if (next !== null) {
            tier = 1;
            score = next;
          }
        }
        if (tier === 3 && liveMsList.length > 0) {
          tier = 2;
          score = Math.min(...liveMsList);
        }
      }
    }

    return { leg, origIdx, tier, score };
  });

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.score !== b.score) return a.score - b.score;
    return a.origIdx - b.origIdx;
  });

  return ranked.map((r) => r.leg);
};

/**
 * Pure schedule & duration computation shared between SearchResultList (row
 * display) and RouteSearchPage (sorting), guaranteeing Fastest / Best / Less
 * walking / Fewest transfers always agree with the displayed values.
 */
export const computeItinerarySchedule = ({
  itinerary,
  legOptions,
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
    const sortedLegOptions = legOptions
      ? new Array<SearchTransitLeg[]>(legOptions.length)
      : undefined;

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
      const hasEmptyLiveCandidate = loaded.some(
        (res) => res.etaMsList.length === 0
      );
      const allLiveMs = loaded.flatMap((res) => res.etaMsList);

      const latestAlightMs =
        i < itinerary.legs.length - 1 ? backCursor - 60000 : backCursor;
      const latestBoardMs = latestAlightMs - leg.estRideMin * 60000;
      if (sortedLegOptions && legOptions?.[currentLegIdx]) {
        sortedLegOptions[currentLegIdx] = sortLegAlternativesByEta({
          alternatives: legOptions[currentLegIdx],
          leaveTimeMode,
          targetMs: latestBoardMs,
          routeList,
          stopList,
          holidays,
          serviceDayMap,
          canFetchEta,
          scheduleEtaResults,
        });
      }
      const catchableMs = allLiveMs.filter(
        (ms) => !isBeforeMinute(latestBoardMs, ms)
      );
      const bestLiveMs =
        catchableMs.length > 0 ? Math.max(...catchableMs) : null;
      const latestLiveMs =
        allLiveMs.length > 0 ? Math.max(...allLiveMs) : null;
      const needScheduleFallback =
        hasEmptyLiveCandidate ||
        allLiveMs.length === 0 ||
        (latestLiveMs !== null && latestBoardMs > latestLiveMs);

      let scheduledBoardMs: number | null = null;
      let scheduledIsTerminus = false;
      if (needScheduleFallback) {
        const alts = legOptions?.[currentLegIdx];
        const cands = alts && alts.length > 0 ? alts : [leg];
        for (const c of cands) {
          if (c.co === "mtr") continue;
          const cRoute = routeList[c.routeId];
          if (!cRoute?.freq) continue;
          const cKey = `${c.routeId.toUpperCase()}/${c.on}`;
          const cLive = canFetchEta ? scheduleEtaResults[cKey] : undefined;
          // Skip candidates whose live ETAs already cover past latestBoardMs
          if (
            cLive &&
            cLive.etaMsList.length > 0 &&
            Math.max(...cLive.etaMsList) >= latestBoardMs
          ) {
            continue;
          }
          const cSeq = c.on;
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

      const useScheduled =
        scheduledBoardMs !== null &&
        (bestLiveMs === null || scheduledBoardMs > bestLiveMs);
      if (
        !missed &&
        allLoaded &&
        allLiveMs.length > 0 &&
        bestLiveMs === null &&
        !useScheduled
      ) {
        missed = {
          legIdx: currentLegIdx,
          labels: legChecks.map((b) => b.label),
          earliestEtaMs: Math.min(...allLiveMs),
          latestBoardMs,
        };
      }

      if (useScheduled) {
        hasScheduledLeg = true;
        if (!scheduledIsTerminus) hasEstimatedLeg = true;
      } else if (bestLiveMs !== null) {
        hasMatchedEta = true;
      } else {
        hasEstimatedLeg = true;
      }

      const boardMs =
        useScheduled && scheduledBoardMs !== null
          ? scheduledBoardMs
          : bestLiveMs !== null
            ? bestLiveMs
            : latestBoardMs;
      const endMs = boardMs + leg.estRideMin * 60000;
      picked[i] = {
        startMs: boardMs,
        endMs,
        isUnknown: !useScheduled && bestLiveMs === null,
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
        ...(sortedLegOptions ? { sortedLegOptions } : {}),
      };
    }
    return {
      missedConnection: missed,
      effectiveTotalMin: Math.max(1, Math.round((endMs - startMs) / 60000)),
      scheduleStartMs: startMs,
      scheduleEndMs: endMs,
      isEstimatedSchedule: hasEstimatedLeg,
      maxWaitMin: longestWait,
      ...(sortedLegOptions ? { sortedLegOptions } : {}),
    };
  }

  let cursor = departAnchorMs;
  let lastEndMs = departAnchorMs;
  let tIdx = 0;
  let hasMatchedEta = false;
  let hasScheduledLeg = false;
  let hasEstimatedLeg = false;
  let longestWait = 0;
  const sortedLegOptions = legOptions
    ? new Array<SearchTransitLeg[]>(legOptions.length)
    : undefined;
  for (const leg of itinerary.legs) {
    if (leg.type === "walk") {
      cursor += getWalkMin(leg) * 60000;
      lastEndMs = cursor;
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
    const catchableMs = allLiveMs.filter((ms) => !isBeforeMinute(ms, cursor));
    const latestLiveMs = allLiveMs.length > 0 ? Math.max(...allLiveMs) : null;
    const alts = legOptions?.[currentLegIdx];
    const cands = alts && alts.length > 0 ? alts : [leg];
    if (sortedLegOptions && alts) {
      sortedLegOptions[currentLegIdx] = sortLegAlternativesByEta({
        alternatives: alts,
        leaveTimeMode,
        targetMs: cursor,
        routeList,
        stopList,
        holidays,
        serviceDayMap,
        canFetchEta,
        scheduleEtaResults,
      });
    }

    let scheduledBoardMs: number | null = null;
    let scheduledIsTerminus = false;
    if (catchableMs.length === 0) {
      for (const c of cands) {
        if (c.co === "mtr") continue;
        const cRoute = routeList[c.routeId];
        if (!cRoute?.freq) continue;
        const cSeq = c.on;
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
        ? Math.max(cursor, Math.min(...catchableMs))
        : scheduledBoardMs !== null
          ? scheduledBoardMs
          : cursor;
    lastEndMs = boardMs + leg.estRideMin * 60000;
    cursor = lastEndMs + 60000;
  }

  if (!hasMatchedEta && !hasScheduledLeg) {
    return {
      missedConnection: null,
      effectiveTotalMin: displayTotalMin,
      scheduleStartMs: departAnchorMs,
      scheduleEndMs: departAnchorMs + displayTotalMin * 60000,
      isEstimatedSchedule: true,
      maxWaitMin: 0,
      ...(sortedLegOptions ? { sortedLegOptions } : {}),
    };
  }
  return {
    missedConnection: null,
    effectiveTotalMin: Math.max(
      1,
      Math.round((lastEndMs - departAnchorMs) / 60000)
    ),
    scheduleStartMs: departAnchorMs,
    scheduleEndMs: lastEndMs,
    isEstimatedSchedule: hasEstimatedLeg,
    maxWaitMin: longestWait,
    ...(sortedLegOptions ? { sortedLegOptions } : {}),
  };
};

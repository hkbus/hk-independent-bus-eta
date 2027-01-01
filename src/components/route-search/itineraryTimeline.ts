import type { DatabaseType } from "../../context/DbContext";
import {
  estimateStopOffsetMin,
  getContinuationSchedule,
  getScheduledDepartures,
  getScheduledDeparturesBefore,
} from "../../timetable";
import {
  SearchLeg,
  SearchTransitLeg,
  SearchWalkLeg,
  formatClockTime,
  getRouteStopsForCompany,
  isBeforeMinute,
} from "./types";

export interface LegTime {
  /** When the traveller is ready for this leg, before any waiting. */
  rawStartMs: number;
  startMs: number;
  endMs: number;
  waitMin: number;
  missedConnection: boolean;
  earliestMissedEtaMs: number | null;
  isEstimated: boolean;
  isScheduled: boolean;
  isEstScheduled: boolean;
  isUnknown: boolean;
  start: string;
  end: string;
}

interface TimelineParams {
  db: Pick<
    DatabaseType,
    "routeList" | "stopList" | "holidays" | "serviceDayMap"
  >;
  legs: SearchLeg[];
  legOptions?: SearchTransitLeg[][];
  /** Live departures by leg key; a missing key means not loaded yet. */
  legEtaLists: Record<string, number[]>;
  getWalkMin: (legIdx: number, leg: SearchWalkLeg) => number;
}

/** Works backwards: the latest departures that still arrive by targetArriveMs. */
export const buildArriveByTimeline = (
  {
    db: { routeList, stopList, holidays, serviceDayMap },
    legs,
    legOptions,
    legEtaLists,
    getWalkMin,
  }: TimelineParams,
  targetArriveMs: number
): LegTime[] => {
  const picked: Array<{
    startMs: number;
    endMs: number;
    missedConnection: boolean;
    earliestMissedEtaMs: number | null;
    isScheduledTerminus: boolean;
    isEstScheduled: boolean;
    isUnknown: boolean;
  }> = new Array(legs.length);

  let backCursor = targetArriveMs;
  for (let i = legs.length - 1; i >= 0; i--) {
    const leg = legs[i];
    if (leg.type === "walk") {
      const dur = getWalkMin(i, leg);
      const endMs = backCursor;
      const startMs = endMs - dur * 60000;
      picked[i] = {
        startMs,
        endMs,
        missedConnection: false,
        earliestMissedEtaMs: null,
        isScheduledTerminus: false,
        isEstScheduled: false,
        isUnknown: false,
      };
      backCursor = startMs;
      continue;
    }

    const tIdx = legs.slice(0, i).filter((l) => l.type === "transit").length;
    const alts = legOptions?.[tIdx];
    const candidates = alts && alts.length > 0 ? alts : [leg];
    const loadedLists = candidates
      .map((c) => legEtaLists[c.key])
      .filter((arr): arr is number[] => Array.isArray(arr));
    const allLoaded = loadedLists.length === candidates.length;
    const hasEmptyLiveCandidate = loadedLists.some((arr) => arr.length === 0);
    const allLiveMs = loadedLists.flat();

    const latestAlightMs =
      i < legs.length - 1 ? backCursor - 60000 : backCursor;
    const latestBoardMs = latestAlightMs - leg.estRideMin * 60000;
    const catchableMs = allLiveMs.filter(
      (ms) => !isBeforeMinute(latestBoardMs, ms)
    );
    const bestLiveMs = catchableMs.length > 0 ? Math.max(...catchableMs) : null;
    const latestLiveMs = allLiveMs.length > 0 ? Math.max(...allLiveMs) : null;
    const hasCatchable = bestLiveMs !== null;
    const needScheduleFallback =
      hasEmptyLiveCandidate ||
      allLiveMs.length === 0 ||
      (latestLiveMs !== null && latestBoardMs > latestLiveMs);

    let scheduledBoardMs: number | null = null;
    let scheduledIsTerminus = false;
    if (needScheduleFallback) {
      for (const c of candidates) {
        if (c.co === "mtr") continue;
        const cRoute = routeList[c.routeId];
        if (!cRoute?.freq) continue;
        const cLive = legEtaLists[c.key];
        if (cLive && cLive.length > 0 && Math.max(...cLive) >= latestBoardMs) {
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
    const missedConnection =
      allLoaded && allLiveMs.length > 0 && !hasCatchable && !useScheduled;
    const earliestMissedEtaMs = missedConnection
      ? Math.min(...allLiveMs)
      : null;
    const isScheduled = useScheduled;
    const isEstScheduled = isScheduled && !scheduledIsTerminus;
    const isUnknown = !useScheduled && bestLiveMs === null;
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
      missedConnection,
      earliestMissedEtaMs,
      isScheduledTerminus: isScheduled && scheduledIsTerminus,
      isEstScheduled,
      isUnknown,
    };
    backCursor = boardMs;
  }

  // Forward-pass to compute exact rawStartMs, waitMin, and estimated flags
  let fwdCursor = picked[0]?.startMs ?? targetArriveMs;
  let hasUnknownBoard = false;
  let hasEstScheduledChain = false;
  return legs.map((leg, i) => {
    const p = picked[i];
    const rawStartMs = fwdCursor;
    if (leg.type === "walk") {
      const dur = getWalkMin(i, leg);
      const start = new Date(fwdCursor);
      fwdCursor += dur * 60000;
      const end = new Date(fwdCursor);
      return {
        rawStartMs,
        startMs: start.getTime(),
        endMs: end.getTime(),
        waitMin: 0,
        missedConnection: false,
        earliestMissedEtaMs: null as number | null,
        isEstimated: hasUnknownBoard || hasEstScheduledChain,
        isScheduled: false,
        isEstScheduled: false,
        isUnknown: false,
        start: formatClockTime(start),
        end: formatClockTime(end),
      };
    }

    if (p.isEstScheduled) hasEstScheduledChain = true;
    if (p.isUnknown) hasUnknownBoard = true;
    const waitMin = p.isUnknown
      ? 0
      : Math.max(0, Math.round((p.startMs - rawStartMs) / 60000));
    const start = new Date(p.startMs);
    const end = new Date(p.endMs);
    fwdCursor = p.endMs + 60000;
    return {
      rawStartMs,
      startMs: p.startMs,
      endMs: p.endMs,
      waitMin,
      missedConnection: p.missedConnection,
      earliestMissedEtaMs: p.earliestMissedEtaMs,
      isEstimated:
        p.isEstScheduled ||
        p.isUnknown ||
        hasEstScheduledChain ||
        hasUnknownBoard,
      isScheduled: p.isScheduledTerminus,
      isEstScheduled: p.isEstScheduled,
      isUnknown: p.isUnknown,
      start: formatClockTime(start),
      end: formatClockTime(end),
    };
  });
};

/**
 * Works forwards from departMs, boarding the earliest catchable live ETA. Falls
 * back to published times: exact at the terminus, estimated mid-route.
 */
export const buildDepartAtTimeline = (
  {
    db: { routeList, stopList, holidays, serviceDayMap },
    legs,
    legOptions,
    legEtaLists,
    getWalkMin,
  }: TimelineParams,
  departMs: number
): LegTime[] => {
  let cursor = departMs;
  let tIdx = 0;
  let hasUnknownBoard = false;
  let hasEstScheduledChain = false;
  return legs.map((leg, i) => {
    const rawStartMs = cursor;
    if (leg.type === "walk") {
      const start = new Date(cursor);
      const dur = getWalkMin(i, leg);
      cursor += dur * 60000;
      const end = new Date(cursor);
      return {
        rawStartMs,
        startMs: start.getTime(),
        endMs: end.getTime(),
        waitMin: 0,
        missedConnection: false,
        earliestMissedEtaMs: null as number | null,
        isEstimated: hasUnknownBoard || hasEstScheduledChain,
        isScheduled: false,
        isEstScheduled: false,
        isUnknown: false,
        start: formatClockTime(start),
        end: formatClockTime(end),
      };
    }

    const alts = legOptions?.[tIdx++];
    const candidates = alts && alts.length > 0 ? alts : [leg];
    const loadedLists = candidates
      .map((c) => legEtaLists[c.key])
      .filter((arr): arr is number[] => Array.isArray(arr));
    const allLiveMs = loadedLists.flat();
    const catchableMs = allLiveMs.filter(
      (ms) => !isBeforeMinute(ms, rawStartMs)
    );
    const hasCatchable = catchableMs.length > 0;
    const latestLiveMs = allLiveMs.length > 0 ? Math.max(...allLiveMs) : null;

    let scheduledBoardMs: number | null = null;
    let scheduledIsTerminus = false;
    if (!hasCatchable) {
      for (const c of candidates) {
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
                rawStartMs,
                holidays,
                serviceDayMap,
                stopOffsetMin
              )
            : (getScheduledDepartures(
                cRoute.freq,
                rawStartMs,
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

    // Never infer "last bus/train passed" solely from the last returned live ETA
    // without an explicit indication from the operator API.
    const missedConnection = false;
    const earliestMissedEtaMs: number | null = null;

    const isScheduled = !hasCatchable && scheduledBoardMs !== null;
    const isEstScheduled = isScheduled && !scheduledIsTerminus;
    const isUnknown = !hasCatchable && !isScheduled;
    if (isEstScheduled) hasEstScheduledChain = true;
    if (isUnknown) hasUnknownBoard = true;

    const boardMs = hasCatchable
      ? Math.max(rawStartMs, Math.min(...catchableMs))
      : scheduledBoardMs !== null
        ? scheduledBoardMs
        : rawStartMs;
    const waitMin =
      hasCatchable || isScheduled
        ? Math.max(0, Math.round((boardMs - rawStartMs) / 60000))
        : 0;

    const start = new Date(boardMs);
    cursor = boardMs + leg.estRideMin * 60000;
    const end = new Date(cursor);
    cursor += 1 * 60000; // brief alight buffer
    return {
      rawStartMs,
      startMs: boardMs,
      endMs: end.getTime(),
      waitMin,
      missedConnection,
      earliestMissedEtaMs,
      isEstimated:
        isEstScheduled || isUnknown || hasEstScheduledChain || hasUnknownBoard,
      isScheduled: isScheduled && scheduledIsTerminus,
      isEstScheduled,
      isUnknown,
      start: formatClockTime(start),
      end: formatClockTime(end),
    };
  });
};

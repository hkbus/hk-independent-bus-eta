import type { DatabaseType } from "../../context/DbContext";
import {
  estimateStopOffsetMin,
  isHoliday,
  isRouteAvaliable,
} from "../../timetable";
import type { RawEtaResult } from "./SearchResultList";
import { getItineraryTotalFare } from "./mtrFares";
import { computeItinerarySchedule, getRoutedWalkStats } from "./schedule";
import {
  ETA_FETCH_PAST_GRACE_MS,
  ItineraryGroup,
  LeaveTimeMode,
  SearchItinerary,
  SearchModeFilter,
  SearchSortBy,
  SearchTransitLeg,
  getBestRouteScore,
  getModeCategory,
  getRouteStopsForCompany,
  groupItineraries,
  isBeforeMinute,
  isMtrOffHours,
  isNearEnoughForLiveEta,
} from "./types";
import { getCachedWalkRoute } from "./walkRouter";

interface RankingContext {
  db: DatabaseType;
  sortBy: SearchSortBy;
  leaveTimeMode: LeaveTimeMode;
  nowTick: number;
  isOnline: boolean;
  noEtaRouteKeys: Set<string>;
  missedItineraryIds: Set<string>;
  getItineraryDepartMs: (it: SearchItinerary) => number;
}

interface ActiveItinerariesParams extends RankingContext {
  results: SearchItinerary[];
  enabledModes: Record<SearchModeFilter, boolean>;
  isLiveDepartWindow: boolean;
  unavailableRouteKeys: Set<string>;
  settledEtaKeys: Set<string>;
  firstEtaMsByKey: Record<string, number>;
  missedFirstLegIds: Set<string>;
}

interface RankGroupsParams extends RankingContext {
  activeResults: SearchItinerary[];
  leaveMs: number;
  rawScheduleEtaResults: Record<string, RawEtaResult>;
  effectiveDurations: Record<string, number>;
  getItineraryWalkAdjustedTotalMin: (it: SearchItinerary) => number;
}

/** Keeps itineraries in the enabled modes whose every transit leg is operating. */
export const filterActiveItineraries = ({
  db: { routeList, stopList, holidays, serviceDayMap },
  results,
  sortBy,
  enabledModes,
  leaveTimeMode,
  nowTick,
  isOnline,
  isLiveDepartWindow,
  unavailableRouteKeys,
  noEtaRouteKeys,
  settledEtaKeys,
  firstEtaMsByKey,
  missedFirstLegIds,
  missedItineraryIds,
  getItineraryDepartMs,
}: ActiveItinerariesParams): SearchItinerary[] => {
  const nowMs = Date.now();
  const checkAllLegsActive = (it: SearchItinerary): boolean => {
    const departMs = getItineraryDepartMs(it);
    let cursorMs = departMs;
    let hasTransit = false;
    let hasPendingMtrUpstream = false;
    for (const leg of it.legs) {
      if (leg.type === "walk") {
        const routed = leg.isMtrTransfer
          ? null
          : getCachedWalkRoute(leg.from, leg.to);
        cursorMs += (routed ? routed.durationMin : leg.estMin) * 60000;
        continue;
      }
      hasTransit = true;
      const route = routeList[leg.routeId];
      if (!route) return false;
      const onSeq = leg.on;
      const legKey = `${leg.routeId.toUpperCase()}/${onSeq}`;
      if (unavailableRouteKeys.size > 0 && unavailableRouteKeys.has(legKey)) {
        return false;
      }
      const knownFirstEta = isLiveDepartWindow
        ? firstEtaMsByKey[legKey]
        : undefined;
      if (knownFirstEta !== undefined && knownFirstEta >= cursorMs) {
        cursorMs = knownFirstEta;
      }
      const modeCategory = getModeCategory(leg.co);
      if (leg.co === "mtr") {
        if (isMtrOffHours(cursorMs)) {
          if (
            !isOnline ||
            !isLiveDepartWindow ||
            leaveTimeMode !== "now" ||
            (settledEtaKeys.has(legKey) && noEtaRouteKeys.has(legKey))
          ) {
            return false;
          }
        }
        if (isOnline && isLiveDepartWindow && !settledEtaKeys.has(legKey)) {
          hasPendingMtrUpstream = true;
        }
      } else if (!hasPendingMtrUpstream) {
        const hasSchedule = Boolean(
          route.freq && Object.keys(route.freq).length > 0
        );
        const isImmediateLiveBoard =
          cursorMs >= nowMs - 30 * 60000 && cursorMs <= nowMs + 60 * 60000;
        if (
          isOnline &&
          isLiveDepartWindow &&
          !hasSchedule &&
          modeCategory !== "ferry" &&
          isImmediateLiveBoard &&
          settledEtaKeys.has(legKey) &&
          noEtaRouteKeys.has(legKey)
        ) {
          return false;
        }
        // route.freq holds terminus departure times, so shift back by the
        // estimated ride time from the terminus to this boarding stop.
        const stopListForCo = getRouteStopsForCompany(route.stops, leg.co);
        const stopOffsetMin =
          onSeq === 0
            ? 0
            : estimateStopOffsetMin(
                leg.co,
                route,
                stopList,
                stopListForCo,
                onSeq
              );
        const boardDate = new Date(cursorMs - stopOffsetMin * 60000);
        const boardHoliday = isHoliday(holidays, boardDate);
        if (
          !isRouteAvaliable(
            leg.route,
            route.freq,
            boardHoliday,
            serviceDayMap,
            boardDate
          )
        ) {
          return false;
        }
      }
      cursorMs += (leg.estRideMin + 1) * 60000;
    }
    return (
      hasTransit ||
      (it.legs.length > 0 && it.legs.every((l) => l.type === "walk"))
    );
  };

  const matchesModes = (it: SearchItinerary): boolean =>
    it.legs.every(
      (leg) => leg.type !== "transit" || enabledModes[getModeCategory(leg.co)]
    );

  const sortFn = (a: SearchItinerary, b: SearchItinerary) => {
    if (sortBy === "transfers") {
      return a.transfers - b.transfers || a.estTotalMin - b.estTotalMin;
    }
    if (sortBy === "walk") {
      return (
        a.totalWalkMeters - b.totalWalkMeters || a.estTotalMin - b.estTotalMin
      );
    }
    if (sortBy === "fastest") {
      return (
        a.estTotalMin - b.estTotalMin || a.totalWalkMeters - b.totalWalkMeters
      );
    }
    const scoreDiff =
      getBestRouteScore(
        a.estTotalMin,
        a.transfers,
        a.totalWalkMeters,
        a.totalFare,
        a.legs
      ) -
      getBestRouteScore(
        b.estTotalMin,
        b.transfers,
        b.totalWalkMeters,
        b.totalFare,
        b.legs
      );
    return scoreDiff !== 0 ? scoreDiff : a.estTotalMin - b.estTotalMin;
  };

  const candidates = results.filter(
    (it) => matchesModes(it) && checkAllLegsActive(it)
  );
  const isClearlyPastDepart = (it: SearchItinerary) =>
    leaveTimeMode === "arrive" &&
    getItineraryDepartMs(it) < nowTick - ETA_FETCH_PAST_GRACE_MS;
  const isItLive = (it: SearchItinerary) =>
    isLiveDepartWindow ||
    isNearEnoughForLiveEta(leaveTimeMode, getItineraryDepartMs(it), nowTick);
  const isFeasible = (it: SearchItinerary) =>
    !isClearlyPastDepart(it) &&
    (!isItLive(it) ||
      (!missedFirstLegIds.has(it.id) && !missedItineraryIds.has(it.id)));
  const hasFeasible = candidates.some(isFeasible);
  return (hasFeasible ? candidates.filter(isFeasible) : candidates).sort(
    sortFn
  );
};

/** Groups interchangeable itineraries and sorts them by the values the rows display. */
export const rankItineraryGroups = ({
  db: { routeList, stopList, stopMap, holidays, serviceDayMap },
  activeResults,
  sortBy,
  leaveTimeMode,
  leaveMs,
  nowTick,
  isOnline,
  noEtaRouteKeys,
  missedItineraryIds,
  rawScheduleEtaResults,
  effectiveDurations,
  getItineraryDepartMs,
  getItineraryWalkAdjustedTotalMin,
}: RankGroupsParams): ItineraryGroup[] => {
  const groups = groupItineraries(activeResults, routeList, stopList, stopMap);

  const legHasNoEta = (leg: { routeId: string; on: number }): boolean =>
    noEtaRouteKeys.has(`${leg.routeId.toUpperCase()}/${leg.on}`);

  const getGroupTier = (g: (typeof groups)[number]): number => {
    if (g.items.some((it) => missedItineraryIds.has(it.id))) return 2;
    if (g.legOptions.some((alts) => alts.length > 0 && alts.every(legHasNoEta)))
      return 1;
    return 0;
  };

  const getMinGroupFare = (g: (typeof groups)[number]): number | null => {
    const fares = g.items
      .map((it) => getItineraryTotalFare(it))
      .filter((f): f is number => f !== null && Number.isFinite(f));
    return fares.length > 0 ? Math.min(...fares) : null;
  };

  const targetArriveMs = leaveTimeMode === "arrive" ? leaveMs : undefined;

  // Precompute exact displayed duration and routed walk stats once per group
  // so Fastest / Less walking / Fewest transfers / Best always match rows.
  const meta = new Map<
    string,
    {
      tier: number;
      effectiveMin: number;
      walkMin: number;
      walkMeters: number;
      fare: number | null;
    }
  >();
  const sortedGroups = groups.map((g) => {
    const walkStats = getRoutedWalkStats(g.primary);
    const departMs = getItineraryDepartMs(g.primary);
    const isGroupLive =
      isOnline && isNearEnoughForLiveEta(leaveTimeMode, departMs, nowTick);

    const legEtaKeys: Array<{ key: string; label: string; legIdx: number }> =
      [];
    const scheduleEtaResults: Record<string, { etaMsList: number[] }> = {};
    if (isGroupLive) {
      let tIdx = 0;
      for (const leg of g.primary.legs) {
        if (leg.type !== "transit") continue;
        const legIdx = tIdx++;
        const alts = g.legOptions[legIdx];
        const cands = alts && alts.length > 0 ? alts : [leg];
        for (const c of cands) {
          const key = `${c.routeId.toUpperCase()}/${c.on}`;
          legEtaKeys.push({ key, label: c.route, legIdx });
          const raw = rawScheduleEtaResults[key];
          if (raw) {
            scheduleEtaResults[key] = {
              etaMsList:
                leaveTimeMode === "arrive"
                  ? raw.allFutureMs
                  : raw.allFutureMs.filter(
                      (ms) => !isBeforeMinute(ms, departMs)
                    ),
            };
          }
        }
      }
    }

    const sched = computeItinerarySchedule({
      itinerary: g.primary,
      legOptions: g.legOptions,
      routeList,
      stopList,
      holidays,
      serviceDayMap,
      leaveTimeMode: leaveTimeMode,
      targetArriveMs,
      departAnchorMs: departMs,
      displayTotalMin: getItineraryWalkAdjustedTotalMin(g.primary),
      canFetchEta: isGroupLive,
      legEtaKeys,
      scheduleEtaResults,
    });
    const liveMin = effectiveDurations[g.primary.id];
    const effectiveMin =
      liveMin !== undefined ? liveMin : sched.effectiveTotalMin;
    const isClearlyPastDepart =
      leaveTimeMode === "arrive" &&
      departMs < nowTick - ETA_FETCH_PAST_GRACE_MS;
    meta.set(g.primary.id, {
      tier: isClearlyPastDepart ? 2 : isGroupLive ? getGroupTier(g) : 0,
      effectiveMin,
      walkMin: walkStats.totalWalkMin,
      walkMeters: walkStats.totalWalkMeters,
      fare: getMinGroupFare(g),
    });
    return sched.sortedLegOptions
      ? { ...g, legOptions: sched.sortedLegOptions }
      : g;
  });

  return sortedGroups.sort((a, b) => {
    const ma = meta.get(a.primary.id)!;
    const mb = meta.get(b.primary.id)!;
    if (ma.tier !== mb.tier) {
      return ma.tier - mb.tier;
    }
    if (sortBy === "fastest") {
      if (ma.effectiveMin !== mb.effectiveMin) {
        return ma.effectiveMin - mb.effectiveMin;
      }
      if (ma.walkMin !== mb.walkMin) return ma.walkMin - mb.walkMin;
      return ma.walkMeters - mb.walkMeters;
    }
    if (sortBy === "walk") {
      if (ma.walkMin !== mb.walkMin) return ma.walkMin - mb.walkMin;
      if (ma.walkMeters !== mb.walkMeters) {
        return ma.walkMeters - mb.walkMeters;
      }
      return ma.effectiveMin - mb.effectiveMin;
    }
    if (sortBy === "transfers") {
      if (a.primary.transfers !== b.primary.transfers) {
        return a.primary.transfers - b.primary.transfers;
      }
      if (ma.effectiveMin !== mb.effectiveMin) {
        return ma.effectiveMin - mb.effectiveMin;
      }
      return ma.walkMin - mb.walkMin;
    }
    const scoreDiff =
      getBestRouteScore(
        ma.effectiveMin,
        a.primary.transfers,
        ma.walkMeters,
        ma.fare,
        a.primary.legs
      ) -
      getBestRouteScore(
        mb.effectiveMin,
        b.primary.transfers,
        mb.walkMeters,
        mb.fare,
        b.primary.legs
      );
    if (scoreDiff !== 0) return scoreDiff;
    return ma.effectiveMin - mb.effectiveMin;
  });
};

/** Route keys whose live ETA must be probed for the given groups. */
export const getExpectedEtaKeys = (
  groups: ItineraryGroup[],
  {
    leaveTimeMode,
    nowTick,
    getItineraryDepartMs,
  }: Pick<RankingContext, "leaveTimeMode" | "nowTick" | "getItineraryDepartMs">
): Array<{ key: string; isMtr: boolean }> => {
  const seen = new Map<string, boolean>();
  groups.forEach((g) => {
    const departMs = getItineraryDepartMs(g.primary);
    if (!isNearEnoughForLiveEta(leaveTimeMode, departMs, nowTick)) return;
    const transitLegs = g.primary.legs.filter(
      (l): l is SearchTransitLeg => l.type === "transit"
    );
    transitLegs.forEach((leg, tIdx) => {
      const alts = g.legOptions[tIdx];
      const cands = alts && alts.length > 0 ? alts : [leg];
      cands.forEach((c) => {
        const key = `${c.routeId.toUpperCase()}/${c.on}`;
        if (!seen.has(key)) seen.set(key, c.co === "mtr");
      });
    });
  });
  return Array.from(seen, ([key, isMtr]) => ({ key, isMtr }));
};

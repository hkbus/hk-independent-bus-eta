import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import SearchContext from "../../SearchContext";
import DbContext from "../../context/DbContext";
import {
  filterActiveItineraries,
  getExpectedEtaKeys,
  rankItineraryGroups,
} from "./itineraryRanking";
import {
  getMtrFaresVersion,
  preloadMtrFares,
  subscribeMtrFares,
} from "./mtrFares";
import { SearchItinerary } from "./types";
import type { EtaTracker } from "./useEtaTracker";
import {
  getCachedWalkRoute,
  getWalkCacheVersion,
  subscribeWalkCache,
} from "./walkRouter";

const PAGE_SIZE = 20;

/** Turns raw worker results plus live ETAs into the ordered groups shown in the list. */
const useRankedResults = ({
  leaveDate,
  nowTick,
  isOnline,
  isLiveDepartWindow,
  searchNonce,
  etaTracker: {
    unavailableRouteKeys,
    noEtaRouteKeys,
    settledEtaKeys,
    firstEtaMsByKey,
    missedFirstLegIds,
    missedItineraryIds,
    rawScheduleEtaResults,
    effectiveDurations,
  },
}: {
  leaveDate: Date;
  nowTick: number;
  isOnline: boolean;
  isLiveDepartWindow: boolean;
  searchNonce: number;
  etaTracker: EtaTracker;
}) => {
  const { db } = useContext(DbContext);
  const { locations, sortBy, enabledModes, leaveTime, status, results } =
    useContext(SearchContext);

  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const showMore = useCallback(() => setVisibleCount((c) => c + PAGE_SIZE), []);
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [
    sortBy,
    locations.start,
    locations.end,
    leaveTime,
    enabledModes,
    searchNonce,
  ]);

  const walkCacheVersion = useSyncExternalStore(
    subscribeWalkCache,
    getWalkCacheVersion
  );
  const mtrFaresVersion = useSyncExternalStore(
    subscribeMtrFares,
    getMtrFaresVersion
  );
  useEffect(() => {
    void preloadMtrFares();
  }, []);

  const getItineraryWalkAdjustedTotalMin = useCallback(
    (it: SearchItinerary) => {
      void walkCacheVersion;
      const delta = it.legs.reduce((sum, leg) => {
        if (leg.type !== "walk" || leg.isMtrTransfer) return sum;
        const routed = getCachedWalkRoute(leg.from, leg.to);
        return sum + (routed ? routed.durationMin - leg.estMin : 0);
      }, 0);
      return Math.max(1, it.estTotalMin + delta);
    },
    [walkCacheVersion]
  );

  const getItineraryDepartMs = useCallback(
    (it: SearchItinerary) =>
      leaveTime.mode === "arrive"
        ? leaveDate.getTime() - getItineraryWalkAdjustedTotalMin(it) * 60000
        : leaveDate.getTime(),
    [leaveTime.mode, leaveDate, getItineraryWalkAdjustedTotalMin]
  );

  const activeResults = useMemo(
    () =>
      filterActiveItineraries({
        db,
        results,
        sortBy,
        enabledModes,
        leaveTimeMode: leaveTime.mode,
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
      }),
    [
      db,
      results,
      sortBy,
      enabledModes,
      leaveTime.mode,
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
    ]
  );

  const groupedResults = useMemo(() => {
    void walkCacheVersion;
    void mtrFaresVersion;
    return rankItineraryGroups({
      db,
      activeResults,
      sortBy,
      leaveTimeMode: leaveTime.mode,
      leaveMs: leaveDate.getTime(),
      nowTick,
      isOnline,
      noEtaRouteKeys,
      missedItineraryIds,
      rawScheduleEtaResults,
      effectiveDurations,
      getItineraryDepartMs,
      getItineraryWalkAdjustedTotalMin,
    });
  }, [
    db,
    activeResults,
    sortBy,
    leaveTime.mode,
    leaveDate,
    nowTick,
    isOnline,
    noEtaRouteKeys,
    missedItineraryIds,
    rawScheduleEtaResults,
    effectiveDurations,
    getItineraryDepartMs,
    getItineraryWalkAdjustedTotalMin,
    walkCacheVersion,
    mtrFaresVersion,
  ]);

  const visibleGroups = useMemo(
    () => groupedResults.slice(0, visibleCount),
    [groupedResults, visibleCount]
  );

  const expectedEtaKeys = useMemo(
    () =>
      isOnline && status === "done"
        ? getExpectedEtaKeys(visibleGroups, {
            leaveTimeMode: leaveTime.mode,
            nowTick,
            getItineraryDepartMs,
          })
        : [],
    [
      isOnline,
      status,
      visibleGroups,
      getItineraryDepartMs,
      leaveTime.mode,
      nowTick,
    ]
  );

  return {
    activeResults,
    groupedResults,
    visibleGroups,
    expectedEtaKeys,
    showMore,
    getItineraryDepartMs,
    getItineraryWalkAdjustedTotalMin,
  };
};

export type RankedResults = ReturnType<typeof useRankedResults>;

export default useRankedResults;

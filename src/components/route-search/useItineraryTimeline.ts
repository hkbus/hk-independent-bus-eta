import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { Location } from "hk-bus-eta";
import DbContext from "../../context/DbContext";
import {
  buildArriveByTimeline,
  buildDepartAtTimeline,
} from "./itineraryTimeline";
import {
  getMtrExitsVersion,
  loadMtrExits,
  resolveWalkLegMtrExits,
  subscribeMtrExits,
} from "./mtrExits";
import { preloadMtrFares } from "./mtrFares";
import { preloadMtrStationIds } from "./mtrStationIds";
import {
  LeaveTimeMode,
  SearchItinerary,
  SearchTransitLeg,
  SearchWalkLeg,
} from "./types";
import {
  WalkRouteResult,
  fetchWalkRoute,
  getCachedWalkRoute,
  getWalkCacheKey,
} from "./walkRouter";

/** Loads walks, exits and ETAs of one itinerary and derives the clock time of each leg. */
const useItineraryTimeline = ({
  itinerary,
  legOptions,
  startLocation,
  endLocation,
  baseTimestamp,
  targetArriveMs,
  leaveTimeMode,
}: {
  itinerary: SearchItinerary;
  legOptions?: SearchTransitLeg[][];
  startLocation: Location;
  endLocation: Location;
  baseTimestamp?: number;
  targetArriveMs?: number;
  leaveTimeMode: LeaveTimeMode;
}) => {
  const { db } = useContext(DbContext);
  const { routeList, stopList } = db;
  const mtrExitsVersion = useSyncExternalStore(
    subscribeMtrExits,
    getMtrExitsVersion
  );
  useEffect(() => {
    loadMtrExits();
  }, []);
  const walkLegExits = useMemo(() => {
    void mtrExitsVersion;
    return resolveWalkLegMtrExits(
      itinerary,
      startLocation,
      endLocation,
      routeList,
      stopList
    );
  }, [
    itinerary,
    startLocation,
    endLocation,
    routeList,
    stopList,
    mtrExitsVersion,
  ]);
  const getWalkEndpoints = useCallback(
    (legIdx: number, leg: SearchWalkLeg) => {
      const exits = walkLegExits.get(legIdx);
      return {
        from: exits?.fromExit
          ? { lat: exits.fromExit.lat, lng: exits.fromExit.lng }
          : leg.from,
        to: exits?.toExit
          ? { lat: exits.toExit.lat, lng: exits.toExit.lng }
          : leg.to,
      };
    },
    [walkLegExits]
  );
  const [routedWalks, setRoutedWalks] = useState<
    Record<string, WalkRouteResult>
  >({});
  const [legEtaLists, setLegEtaLists] = useState<Record<string, number[]>>({});

  const handleLegEtas = useCallback((legKey: string, etaList: number[]) => {
    setLegEtaLists((prev) => {
      // Keep the first resolved ETA snapshot for the timeline so steps do not
      // shift mid-journey while LegLiveEtas continues refreshing live countdowns.
      if (legKey in prev) return prev;
      return { ...prev, [legKey]: etaList };
    });
  }, []);

  const scheduleAnchorKey =
    leaveTimeMode === "arrive" ? targetArriveMs : baseTimestamp;

  useEffect(() => {
    setLegEtaLists({});
    const hasMtr = itinerary.legs.some(
      (l) => l.type === "transit" && l.co === "mtr"
    );
    const hasRail =
      hasMtr ||
      itinerary.legs.some((l) => l.type === "transit" && l.co === "lightRail");
    if (hasMtr) {
      void preloadMtrStationIds();
    }
    if (hasRail) {
      void preloadMtrFares();
    }
  }, [itinerary.id, itinerary.legs, scheduleAnchorKey]);

  useEffect(() => {
    let cancelled = false;
    const walkLegs = itinerary.legs
      .map((l, idx) => ({ leg: l, idx }))
      .filter(
        (x): x is { leg: SearchWalkLeg; idx: number } =>
          x.leg.type === "walk" && !x.leg.isMtrTransfer
      );
    if (walkLegs.length === 0) return;

    const immediate: Record<string, WalkRouteResult> = {};
    const toFetch: Array<{
      key: string;
      from: Location;
      to: Location;
    }> = [];

    walkLegs.forEach(({ leg, idx }) => {
      const { from, to } = getWalkEndpoints(idx, leg);
      const key = getWalkCacheKey(from, to);
      const cached = getCachedWalkRoute(from, to);
      if (cached) {
        immediate[key] = cached;
      } else {
        toFetch.push({ key, from, to });
      }
    });

    if (Object.keys(immediate).length > 0) {
      setRoutedWalks((prev) => ({ ...prev, ...immediate }));
    }

    toFetch.forEach(({ key, from, to }) => {
      fetchWalkRoute(from, to, true).then((res) => {
        if (cancelled || !res) return;
        setRoutedWalks((prev) =>
          prev[key] === res ? prev : { ...prev, [key]: res }
        );
      });
    });

    return () => {
      cancelled = true;
    };
  }, [itinerary, getWalkEndpoints]);

  // Freeze the timeline anchor for the open journey so clock times don't drift
  // forward while live ETAs inside LegLiveEtas continue refreshing every 15s.
  const [anchorNowMs, setAnchorNowMs] = useState(() => Date.now());
  useEffect(() => {
    setAnchorNowMs(Date.now());
  }, [itinerary.id, scheduleAnchorKey]);

  const getRoutedWalk = useCallback(
    (legIdx: number, leg: SearchWalkLeg): WalkRouteResult | undefined => {
      if (leg.isMtrTransfer) return undefined;
      const { from, to } = getWalkEndpoints(legIdx, leg);
      return routedWalks[getWalkCacheKey(from, to)];
    },
    [getWalkEndpoints, routedWalks]
  );

  const legTimes = useMemo(() => {
    const params = {
      db,
      legs: itinerary.legs,
      legOptions,
      legEtaLists,
      getWalkMin: (legIdx: number, leg: SearchWalkLeg) => {
        if (leg.isMtrTransfer) return leg.estMin;
        const { from, to } = getWalkEndpoints(legIdx, leg);
        return (
          getRoutedWalk(legIdx, leg)?.durationMin ??
          getCachedWalkRoute(from, to)?.durationMin ??
          leg.estMin
        );
      },
    };
    return leaveTimeMode === "arrive" && targetArriveMs !== undefined
      ? buildArriveByTimeline(params, targetArriveMs)
      : buildDepartAtTimeline(params, baseTimestamp ?? anchorNowMs);
  }, [
    db,
    itinerary.legs,
    legOptions,
    legEtaLists,
    getWalkEndpoints,
    getRoutedWalk,
    leaveTimeMode,
    targetArriveMs,
    baseTimestamp,
    anchorNowMs,
  ]);

  return { legTimes, walkLegExits, getRoutedWalk, handleLegEtas, anchorNowMs };
};

export default useItineraryTimeline;

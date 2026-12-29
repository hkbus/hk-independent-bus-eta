import { useCallback, useEffect, useState } from "react";
import type { SearchContextState } from "../../SearchContext";
import { sameMsList, type RawEtaResult } from "./SearchResultList";

const clearSet = (prev: Set<string>) =>
  prev.size === 0 ? prev : new Set<string>();
const clearRecord = <T>(prev: Record<string, T>) =>
  Object.keys(prev).length === 0 ? prev : {};

/** Collects live ETA results reported by the probes and rows of the current search. */
const useEtaTracker = ({
  status,
  end,
  leaveTime,
  isLiveDepartWindow,
}: {
  status: SearchContextState["status"];
  end: SearchContextState["locations"]["end"];
  leaveTime: SearchContextState["leaveTime"];
  isLiveDepartWindow: boolean;
}) => {
  const [unavailableRouteKeys, setUnavailableRouteKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [noEtaRouteKeys, setNoEtaRouteKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [missedItineraryIds, setMissedItineraryIds] = useState<Set<string>>(
    () => new Set()
  );
  const [missedFirstLegIds, setMissedFirstLegIds] = useState<Set<string>>(
    () => new Set()
  );
  const [settledEtaKeys, setSettledEtaKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [rawEtaResults, setRawEtaResults] = useState<
    Record<string, RawEtaResult>
  >({});
  const [rawScheduleEtaResults, setRawScheduleEtaResults] = useState<
    Record<string, RawEtaResult>
  >({});
  const handleEtaResult = useCallback((key: string, result: RawEtaResult) => {
    setRawEtaResults((prev) => {
      const cur = prev[key];
      if (
        cur &&
        cur.hasRemark === result.hasRemark &&
        cur.remarkText === result.remarkText &&
        sameMsList(cur.allFutureMs, result.allFutureMs)
      ) {
        return prev;
      }
      return { ...prev, [key]: result };
    });
    // Keep the first resolved snapshot per leg so row duration, time span,
    // sort order, and missed-connection checks don't shift mid-journey.
    setRawScheduleEtaResults((prev) => {
      if (key in prev) return prev;
      return { ...prev, [key]: result };
    });
  }, []);
  const [firstEtaMsByKey, setFirstEtaMsByKey] = useState<
    Record<string, number>
  >({});
  const handleFirstEtaChange = useCallback(
    (routeKey: string, firstEtaMs: number | null) => {
      setFirstEtaMsByKey((prev) => {
        if (firstEtaMs === null) {
          if (!(routeKey in prev)) return prev;
          const next = { ...prev };
          delete next[routeKey];
          return next;
        }
        if (prev[routeKey] === firstEtaMs) return prev;
        return { ...prev, [routeKey]: firstEtaMs };
      });
    },
    []
  );
  const [effectiveDurations, setEffectiveDurations] = useState<
    Record<string, number>
  >({});
  const handleEffectiveDurationChange = useCallback(
    (itineraryId: string, totalMin: number) => {
      setEffectiveDurations((prev) =>
        prev[itineraryId] === totalMin
          ? prev
          : { ...prev, [itineraryId]: totalMin }
      );
    },
    []
  );
  const handleEtaSettled = useCallback((routeKey: string) => {
    setSettledEtaKeys((prev) => {
      if (prev.has(routeKey)) return prev;
      const next = new Set(prev);
      next.add(routeKey);
      return next;
    });
  }, []);
  const handleMissedConnectionChange = useCallback(
    (itineraryId: string, missed: boolean, isFirstLeg: boolean = false) => {
      setMissedItineraryIds((prev) => {
        if (missed && prev.has(itineraryId)) return prev;
        if (!missed && !prev.has(itineraryId)) return prev;
        const next = new Set(prev);
        if (missed) next.add(itineraryId);
        else next.delete(itineraryId);
        return next;
      });
      const firstMissed = missed && isFirstLeg;
      setMissedFirstLegIds((prev) => {
        if (firstMissed && prev.has(itineraryId)) return prev;
        if (!firstMissed && !prev.has(itineraryId)) return prev;
        const next = new Set(prev);
        if (firstMissed) next.add(itineraryId);
        else next.delete(itineraryId);
        return next;
      });
    },
    []
  );
  const handleUnavailableRoute = useCallback((routeKey: string) => {
    setUnavailableRouteKeys((prev) => {
      if (prev.has(routeKey)) return prev;
      const next = new Set(prev);
      next.add(routeKey);
      return next;
    });
  }, []);
  const handleEtaAvailabilityChange = useCallback(
    (routeKey: string, hasEta: boolean) => {
      setNoEtaRouteKeys((prev) => {
        if (hasEta && !prev.has(routeKey)) return prev;
        if (!hasEta && prev.has(routeKey)) return prev;
        const next = new Set(prev);
        if (hasEta) next.delete(routeKey);
        else next.add(routeKey);
        return next;
      });
    },
    []
  );

  const clearAvailability = useCallback(() => {
    setUnavailableRouteKeys(clearSet);
    setNoEtaRouteKeys(clearSet);
    setMissedItineraryIds(clearSet);
    setMissedFirstLegIds(clearSet);
  }, []);
  const clearEtas = useCallback(() => {
    setSettledEtaKeys(clearSet);
    setRawEtaResults(clearRecord);
    setRawScheduleEtaResults(clearRecord);
    setFirstEtaMsByKey(clearRecord);
    setEffectiveDurations(clearRecord);
  }, []);

  useEffect(() => {
    clearAvailability();
    clearEtas();
  }, [isLiveDepartWindow, leaveTime, clearAvailability, clearEtas]);

  useEffect(() => {
    if (status === "searching" || !end) clearEtas();
  }, [status, end, clearEtas]);

  return {
    unavailableRouteKeys,
    noEtaRouteKeys,
    missedItineraryIds,
    missedFirstLegIds,
    settledEtaKeys,
    rawEtaResults,
    rawScheduleEtaResults,
    firstEtaMsByKey,
    effectiveDurations,
    handleEtaResult,
    handleFirstEtaChange,
    handleEffectiveDurationChange,
    handleEtaSettled,
    handleMissedConnectionChange,
    handleUnavailableRoute,
    handleEtaAvailabilityChange,
    clearAvailability,
  };
};

export type EtaTracker = ReturnType<typeof useEtaTracker>;

export default useEtaTracker;

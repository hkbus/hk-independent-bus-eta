import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Eta, fetchEtas } from "hk-bus-eta";
import AppContext from "../context/AppContext";
import DbContext from "../context/DbContext";
import useLanguage from "./useTranslation";

export const useEstimatedBusLocations = (
  routeId: string,
  stops: Array<{ location: { lat: number; lng: number } }>,
  enabled: boolean
): Eta[][] | null => {
  const { isVisible, refreshInterval } = useContext(AppContext);
  const {
    db: { routeList, stopList, holidays, serviceDayMap },
  } = useContext(DbContext);
  const language = useLanguage();
  const [etasByStop, setEtasByStop] = useState<Eta[][] | null>(null);
  const isMounted = useRef(false);
  // Keep recently-seen ETA entries so a bus arriving at (or just past) a
  // stop stays matchable for a while after the API drops its old arrival.
  const mergedRef = useRef<Eta[][] | null>(null);
  // Time when each stop last returned a non-empty ETA list. Used to bridge a
  // single partial/empty stop response without dropping the bus.
  const lastNonEmptyRef = useRef<number[]>([]);

  const fetchData = useCallback(() => {
    if (!enabled || !isVisible || navigator.userAgent === "prerendering") {
      return;
    }
    const routeObj = routeList[routeId];
    if (!routeObj) return;
    Promise.all(
      stops.map((_, idx) =>
        fetchEtas({
          ...routeObj,
          seq: idx,
          stopList,
          language,
          holidays,
          serviceDayMap,
        })
      )
    ).then((results) => {
      if (!isMounted.current) return;
      const raw = results as Eta[][];
      const hasAny = raw.some((r) => Array.isArray(r) && r.length > 0);
      if (!hasAny) return;

      const now = Date.now();
      const prev = mergedRef.current;
      const merged: Eta[][] = raw.map((arr, idx) => {
        const cur = Array.isArray(arr) ? arr : [];
        const prevArr = prev?.[idx] ?? [];
        if (cur.length > 0) {
          lastNonEmptyRef.current[idx] = now;
        }
        const seen = new Set(cur.map((e) => e?.eta));
        const kept = prevArr.filter((e) => {
          if (!e || typeof e.eta !== "string" || seen.has(e.eta)) return false;
          const t = new Date(e.eta).getTime();
          if (!Number.isFinite(t)) return false;
          // Keep recent PAST arrivals (within 2 min) as anchors.
          if (t >= now - 120000 && t <= now) return true;
          // If this stop returned an empty list (partial poll), keep its
          // previous future arrivals for a short time so one API glitch does
          // not drop the bus. This never applies to stops with fresh data.
          if (cur.length === 0) {
            const lastAt = lastNonEmptyRef.current[idx] ?? 0;
            return t > now && now - lastAt <= 90000;
          }
          return false;
        });
        return kept.length ? [...cur, ...kept] : cur;
      });
      mergedRef.current = merged;
      setEtasByStop(merged);
    });
  }, [
    enabled,
    isVisible,
    routeId,
    routeList,
    stopList,
    stops,
    language,
    holidays,
    serviceDayMap,
  ]);

  useEffect(() => {
    if (!enabled) {
      setEtasByStop(null);
      mergedRef.current = null;
      lastNonEmptyRef.current = [];
      return;
    }
    isMounted.current = true;
    fetchData();
    const interval = Math.max(refreshInterval || 30000, 20000);
    const id = setInterval(() => {
      if (!document.hidden) fetchData();
    }, interval);
    return () => {
      isMounted.current = false;
      clearInterval(id);
    };
  }, [enabled, fetchData, refreshInterval]);

  return etasByStop;
};
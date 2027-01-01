import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Location } from "hk-bus-eta";
import SearchContext from "../../SearchContext";
import AppContext from "../../context/AppContext";
import DbContext, { type DatabaseType } from "../../context/DbContext";
import { isHoliday } from "../../timetable";
import type { Address } from "./AddressInput";
import { SearchItinerary, fromHktParts, getLeaveDate } from "./types";

const resolveCoords = (
  addr: Address | null,
  fallbackGps: Location
): Location =>
  !addr || addr.isCurrentLocation
    ? { lat: fallbackGps.lat, lng: fallbackGps.lng }
    : addr.location;

/** Owns the search worker and runs it whenever the search status turns to "searching". */
const useSearchRunner = (onSearchStart: () => void) => {
  const {
    db: { routeList, stopList, holidays, serviceDayMap },
  } = useContext(DbContext);
  const { geolocation } = useContext(AppContext);
  const { locations, leaveTime, status, results, setState } =
    useContext(SearchContext);
  const [searchNonce, setSearchNonce] = useState(0);
  const bumpSearchNonce = useCallback(() => setSearchNonce((n) => n + 1), []);
  const [searchedCoords, setSearchedCoords] = useState<{
    start: Location;
    end: Location;
  } | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const workerDbRef = useRef<{
    routeList: DatabaseType["routeList"];
    stopList: DatabaseType["stopList"];
    serviceDayMap: DatabaseType["serviceDayMap"];
  } | null>(null);
  const workerDbVersionRef = useRef(0);
  const requestIdRef = useRef(0);

  const terminateWorker = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    workerDbRef.current = null;
  }, []);

  const ensureWorkerReady = useCallback((): Worker | null => {
    if (typeof window.Worker === "undefined") return null;
    if (
      Object.keys(routeList).length === 0 ||
      Object.keys(stopList).length === 0
    ) {
      return null;
    }
    let worker = workerRef.current;
    if (!worker) {
      worker = new Worker(`${import.meta.env.BASE_URL}search-worker.js`);
      workerRef.current = worker;
      workerDbRef.current = null;
    }
    const prevDb = workerDbRef.current;
    if (
      !prevDb ||
      prevDb.routeList !== routeList ||
      prevDb.stopList !== stopList ||
      prevDb.serviceDayMap !== serviceDayMap
    ) {
      const dbVersion = ++workerDbVersionRef.current;
      worker.postMessage({
        type: "init",
        dbVersion,
        routeList,
        stopList,
        serviceDayMap,
      });
      workerDbRef.current = { routeList, stopList, serviceDayMap };
    }
    return worker;
  }, [routeList, stopList, serviceDayMap]);

  useEffect(() => {
    return () => {
      terminateWorker();
    };
  }, [terminateWorker]);

  // Pre-warm the persistent search worker once the database is ready
  useEffect(() => {
    ensureWorkerReady();
  }, [ensureWorkerReady]);

  const startLocation = useMemo(
    () =>
      searchedCoords?.start ??
      resolveCoords(locations.start, geolocation.current),
    [searchedCoords, locations.start, geolocation]
  );

  const endLocation = useMemo(
    () =>
      locations.end
        ? (searchedCoords?.end ??
          resolveCoords(locations.end, geolocation.current))
        : null,
    [searchedCoords, locations.end, geolocation]
  );

  useEffect(() => {
    if (!locations.end || status === "idle") {
      setSearchedCoords(null);
    }
  }, [status, locations.end]);

  const lastSearchedAtRef = useRef<number>(
    (() => {
      if (results.length > 0 && leaveTime.mode === "now") {
        const [yy, mo, dd] = (leaveTime.date || "").split("-").map(Number);
        const [hh, mm] = (leaveTime.time || "").split(":").map(Number);
        if (
          Number.isFinite(yy) &&
          Number.isFinite(mo) &&
          Number.isFinite(dd) &&
          Number.isFinite(hh) &&
          Number.isFinite(mm)
        ) {
          return fromHktParts(yy, mo, dd, hh, mm).getTime();
        }
      }
      return Date.now();
    })()
  );

  // Run persistent local worker whenever searching is triggered
  useEffect(() => {
    if (status !== "searching" || !locations.end) return;
    if (
      Object.keys(routeList).length === 0 ||
      Object.keys(stopList).length === 0
    ) {
      return;
    }
    lastSearchedAtRef.current = Date.now();
    onSearchStart();
    const freshStart = resolveCoords(locations.start, geolocation.current);
    const freshEnd = resolveCoords(locations.end, geolocation.current);
    setSearchedCoords({ start: freshStart, end: freshEnd });
    const worker = ensureWorkerReady();
    if (!worker) {
      setState((prev) => ({ ...prev, status: "done", phase: null }));
      return;
    }

    const requestId = ++requestIdRef.current;
    const refDate = getLeaveDate(leaveTime);
    const refHoliday = isHoliday(holidays, refDate);

    worker.onmessage = (e) => {
      const data = e.data;
      if (!data || data.type === "ready") return;
      if (data.requestId !== requestId || requestIdRef.current !== requestId) {
        return;
      }
      if (data.type === "result" && Array.isArray(data.value)) {
        const incoming: SearchItinerary[] = data.value;
        setState((prev) => {
          const seen = new Set(prev.results.map((r) => r.id));
          const merged = prev.results.concat(
            incoming.filter((it) => !seen.has(it.id))
          );
          return {
            ...prev,
            results: merged,
            phase: data.phase === "direct" ? "transfer" : prev.phase,
          };
        });
      } else if (data.type === "done") {
        setState((prev) => ({ ...prev, status: "done", phase: null }));
      }
    };

    worker.onerror = () => {
      if (requestIdRef.current !== requestId) return;
      terminateWorker();
      setState((prev) => ({ ...prev, status: "done", phase: null }));
    };

    worker.postMessage({
      type: "search",
      requestId,
      start: freshStart,
      end: freshEnd,
      walkCapMeters: 800,
      transferWalkCapMeters: 450,
      isHoliday: refHoliday,
      refTimeMs: refDate.getTime(),
      isArriveBy: leaveTime.mode === "arrive",
    });

    return () => {
      if (requestIdRef.current === requestId) {
        requestIdRef.current += 1;
      }
    };
  }, [
    status,
    locations.start,
    locations.end,
    geolocation,
    leaveTime,
    routeList,
    stopList,
    holidays,
    searchNonce,
    ensureWorkerReady,
    onSearchStart,
    setState,
    terminateWorker,
  ]);

  return {
    startLocation,
    endLocation,
    searchNonce,
    bumpSearchNonce,
    lastSearchedAtRef,
  };
};

export default useSearchRunner;

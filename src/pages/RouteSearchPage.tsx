import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Link,
  Paper,
  SxProps,
  Theme,
  Typography,
} from "@mui/material";
import { grey } from "@mui/material/colors";
import {
  ArrowBack as ArrowBackIcon,
  Close as CloseIcon,
  SwapVert as SwapVertIcon,
  Place as PlaceIcon,
  WifiOff as WifiOffIcon,
  OpenInNew as OpenInNewIcon,
  WarningAmberRounded as WarningIcon,
} from "@mui/icons-material";
import { useTranslation } from "react-i18next";

import AppContext from "../context/AppContext";
import DbContext from "../context/DbContext";
import SearchContext from "../SearchContext";
import useLanguage from "../hooks/useTranslation";
import useOnline from "../hooks/useOnline";
import { setSeoHeader, vibrate } from "../utils";
import {
  estimateStopOffsetMin,
  isHoliday,
  isRouteAvaliable,
} from "../timetable";
import type { Location } from "hk-bus-eta";
import {
  reverseGeocode,
  type ReverseGeocodeResult,
} from "../components/route-search/geocoder";
import AddressInput, { Address } from "../components/route-search/AddressInput";
import SearchMap from "../components/map/maplibre/SearchMap";
import SearchResultList, {
  BusEtaProbe,
  sameMsList,
  type RawEtaResult,
} from "../components/route-search/SearchResultList";
import SearchDetailSheet, {
  type ScheduleSummary,
} from "../components/route-search/SearchDetailSheet";
import SearchFilterBar from "../components/route-search/SearchFilterBar";
import RouteBadgeChain from "../components/route-search/RouteBadgeChain";
import DraggableSheet, {
  SheetSnap,
} from "../components/route-search/DraggableSheet";
import {
  getCachedWalkRoute,
  getWalkCacheVersion,
  subscribeWalkCache,
} from "../components/route-search/walkRouter";
import {
  computeItinerarySchedule,
  getRoutedWalkStats,
} from "../components/route-search/schedule";
import {
  getItineraryTotalFare,
  getMtrFaresVersion,
  preloadMtrFares,
  subscribeMtrFares,
} from "../components/route-search/mtrFares";
import {
  DEFAULT_ENABLED_MODES,
  ETA_FETCH_PAST_GRACE_MS,
  LeaveTime,
  SearchItinerary,
  SearchModeFilter,
  SearchSortBy,
  SearchTransitLeg,
  getBestRouteScore,
  formatClockTime,
  formatDuration,
  formatFare,
  fromHktParts,
  getDefaultLeaveTime,
  getLeaveDate,
  getModeCategory,
  getRouteStopsForCompany,
  groupItineraries,
  isBeforeMinute,
  isMtrOffHours,
  isNearEnoughForLiveEta,
  isSameNightWindow,
} from "../components/route-search/types";

const resolveCoords = (
  addr: Address | null,
  fallbackGps: Location
): Location =>
  !addr || addr.isCurrentLocation
    ? { lat: fallbackGps.lat, lng: fallbackGps.lng }
    : addr.location;

const RouteSearch = () => {
  const { t } = useTranslation();
  const language = useLanguage();
  const onlineStatus = useOnline();
  const isOnline = onlineStatus === "online";
  const {
    AppTitle,
    db: { routeList, stopList, stopMap, holidays, serviceDayMap },
  } = useContext(DbContext);
  const { geolocation, geoPermission, energyMode, vibrateDuration, openUrl } =
    useContext(AppContext);
  const {
    locations,
    sortBy,
    enabledModes,
    leaveTime,
    status,
    results,
    selectedId,
    view,
    recentLocations,
    addRecentLocation,
    removeRecentLocation,
    savedPlaces,
    setSavedPlace,
    toggleStarredPlace,
    setState,
  } = useContext(SearchContext);

  const [savedPlaceDialogSlot, setSavedPlaceDialogSlot] = useState<
    "home" | "work" | null
  >(null);
  const [mapPickTarget, setMapPickTarget] = useState<
    "start" | "end" | "home" | "work" | null
  >(null);
  const [mapPickCenter, setMapPickCenter] = useState<Location | null>(null);
  const [mapPickResolved, setMapPickResolved] =
    useState<ReverseGeocodeResult | null>(null);
  const [mapPickLoading, setMapPickLoading] = useState(false);

  useEffect(() => {
    if (!mapPickTarget || !mapPickCenter) {
      setMapPickResolved(null);
      setMapPickLoading(false);
      return;
    }
    const controller = new AbortController();
    setMapPickResolved(null);
    setMapPickLoading(true);
    const timer = window.setTimeout(() => {
      reverseGeocode(mapPickCenter, language, { signal: controller.signal })
        .then((res) => {
          if (controller.signal.aborted) return;
          setMapPickResolved(res);
          setMapPickLoading(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) setMapPickLoading(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [mapPickTarget, mapPickCenter, language]);

  const mtrStopIds = useMemo(() => {
    const ids = new Set<string>();
    Object.values(routeList).forEach((route) => {
      if (Array.isArray(route.co) && route.co.includes("mtr")) {
        Object.values(route.stops ?? {}).forEach((arr) => {
          if (Array.isArray(arr)) arr.forEach((id) => ids.add(id));
        });
      }
    });
    return ids;
  }, [routeList]);

  const [sheetSnap, setSheetSnap] = useState<SheetSnap>(() =>
    locations.end ? "default" : "minimized"
  );
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const [stageHeight, setStageHeight] = useState(0);

  useEffect(() => {
    if (!stageEl) return;
    const update = () => setStageHeight(stageEl.getBoundingClientRect().height);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [stageEl]);

  const getSheetHeightPx = (
    snap: SheetSnap,
    minPx: number,
    defRatio: number,
    expRatio: number
  ) => {
    if (snap === "minimized") return minPx;
    const h =
      stageHeight ||
      (typeof window !== "undefined" ? window.innerHeight * 0.7 : 500);
    return Math.round(h * (snap === "expanded" ? expRatio : defRatio));
  };

  const workerRef = useRef<Worker | null>(null);
  const workerDbRef = useRef<{
    routeList: typeof routeList;
    stopList: typeof stopList;
    serviceDayMap: typeof serviceDayMap;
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

  useEffect(() => {
    setSeoHeader({
      title: t("點對點路線搜尋") + " - " + t(AppTitle),
      description: t("route-search-page-description"),
      lang: language,
    });
  }, [language, t, AppTitle]);

  const [searchedCoords, setSearchedCoords] = useState<{
    start: Location;
    end: Location;
  } | null>(null);

  const isEndCurrentLocation = useMemo(() => {
    if (!locations.end) return false;
    return Boolean(locations.end.isCurrentLocation);
  }, [locations.end]);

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

  const isStartCurrentLocation = useMemo(() => {
    if (locations.start?.isCurrentLocation) return true;
    if (!locations.start) return !isEndCurrentLocation;
    if (geoPermission !== "granted") return false;
    const g = geolocation.current;
    return (
      Math.abs(locations.start.location.lat - g.lat) < 0.0001 &&
      Math.abs(locations.start.location.lng - g.lng) < 0.0001
    );
  }, [locations.start, geolocation, geoPermission, isEndCurrentLocation]);

  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (status === "searching") {
      setNowTick(Date.now());
    }
  }, [status]);
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState !== "hidden") setNowTick(Date.now());
    };
    const timer = window.setInterval(sync, 60000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const leaveDate = useMemo(() => getLeaveDate(leaveTime), [leaveTime]);
  const isFutureDeparture = leaveTime.mode !== "now";
  const isLiveDepartWindow = useMemo(
    () => !isFutureDeparture || isSameNightWindow(leaveDate.getTime(), nowTick),
    [isFutureDeparture, leaveDate, nowTick]
  );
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
  const [etaGateOpen, setEtaGateOpen] = useState(false);
  const [etaWaitTimedOut, setEtaWaitTimedOut] = useState(false);
  const [searchNonce, setSearchNonce] = useState(0);
  const [visibleCount, setVisibleCount] = useState(20);
  useEffect(() => {
    setVisibleCount(20);
  }, [sortBy, locations.start, locations.end, leaveTime, enabledModes, searchNonce]);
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
  const [detailSchedule, setDetailSchedule] = useState<ScheduleSummary | null>(
    null
  );
  useEffect(() => {
    if (status === "searching" || view !== "detail") {
      setDetailSchedule(null);
    }
  }, [status, view]);
  const handleScheduleChange = useCallback((summary: ScheduleSummary) => {
    setDetailSchedule((prev) =>
      prev &&
      prev.itineraryId === summary.itineraryId &&
      prev.start === summary.start &&
      prev.end === summary.end &&
      prev.totalMin === summary.totalMin &&
      prev.isEstimated === summary.isEstimated
        ? prev
        : summary
    );
  }, []);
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

  useEffect(() => {
    setUnavailableRouteKeys((prev) => (prev.size === 0 ? prev : new Set()));
    setNoEtaRouteKeys((prev) => (prev.size === 0 ? prev : new Set()));
    setMissedItineraryIds((prev) => (prev.size === 0 ? prev : new Set()));
    setMissedFirstLegIds((prev) => (prev.size === 0 ? prev : new Set()));
    setSettledEtaKeys((prev) => (prev.size === 0 ? prev : new Set()));
    setRawEtaResults((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    setRawScheduleEtaResults((prev) =>
      Object.keys(prev).length === 0 ? prev : {}
    );
    setFirstEtaMsByKey((prev) => (Object.keys(prev).length === 0 ? prev : {}));
    setEffectiveDurations((prev) =>
      Object.keys(prev).length === 0 ? prev : {}
    );
    setEtaGateOpen(false);
    setEtaWaitTimedOut(false);
  }, [isLiveDepartWindow, leaveTime]);

  useEffect(() => {
    if (status === "searching" || !locations.end) {
      setSettledEtaKeys((prev) => (prev.size === 0 ? prev : new Set()));
      setRawEtaResults((prev) => (Object.keys(prev).length === 0 ? prev : {}));
      setRawScheduleEtaResults((prev) =>
        Object.keys(prev).length === 0 ? prev : {}
      );
      setFirstEtaMsByKey((prev) =>
        Object.keys(prev).length === 0 ? prev : {}
      );
      setEffectiveDurations((prev) =>
        Object.keys(prev).length === 0 ? prev : {}
      );
      setEtaGateOpen(false);
      setEtaWaitTimedOut(false);
    }
    if (!locations.end || status === "idle") {
      setSearchedCoords(null);
    }
  }, [status, locations.end]);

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
    setUnavailableRouteKeys((prev) => (prev.size === 0 ? prev : new Set()));
    setNoEtaRouteKeys((prev) => (prev.size === 0 ? prev : new Set()));
    setMissedItineraryIds((prev) => (prev.size === 0 ? prev : new Set()));
    setMissedFirstLegIds((prev) => (prev.size === 0 ? prev : new Set()));
    setSheetSnap((prev) => (prev === "minimized" ? "default" : prev));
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
    isEndCurrentLocation,
    geolocation,
    leaveTime,
    routeList,
    stopList,
    holidays,
    searchNonce,
    ensureWorkerReady,
    setState,
    terminateWorker,
  ]);

  // Filter by enabled modes and keep only itineraries where every transit leg is operating
  const activeResults = useMemo(() => {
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
              leaveTime.mode !== "now" ||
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
      return hasTransit;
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
      leaveTime.mode === "arrive" &&
      getItineraryDepartMs(it) < nowTick - ETA_FETCH_PAST_GRACE_MS;
    const isItLive = (it: SearchItinerary) =>
      isLiveDepartWindow ||
      isNearEnoughForLiveEta(
        leaveTime.mode,
        getItineraryDepartMs(it),
        nowTick
      );
    const isFeasible = (it: SearchItinerary) =>
      !isClearlyPastDepart(it) &&
      (!isItLive(it) ||
        (!missedFirstLegIds.has(it.id) && !missedItineraryIds.has(it.id)));
    const hasFeasible = candidates.some(isFeasible);
    return (hasFeasible ? candidates.filter(isFeasible) : candidates).sort(
      sortFn
    );
  }, [
    results,
    routeList,
    stopList,
    holidays,
    serviceDayMap,
    sortBy,
    enabledModes,
    leaveTime.mode,
    nowTick,
    getItineraryDepartMs,
    isOnline,
    isLiveDepartWindow,
    unavailableRouteKeys,
    noEtaRouteKeys,
    settledEtaKeys,
    firstEtaMsByKey,
    missedFirstLegIds,
    missedItineraryIds,
  ]);

  const groupedResults = useMemo(() => {
    void walkCacheVersion;
    const groups = groupItineraries(
      activeResults,
      routeList,
      stopList,
      stopMap
    );

    const legHasNoEta = (leg: { routeId: string; on: number }): boolean =>
      noEtaRouteKeys.has(`${leg.routeId.toUpperCase()}/${leg.on}`);

    const getGroupTier = (g: (typeof groups)[number]): number => {
      if (g.items.some((it) => missedItineraryIds.has(it.id))) return 2;
      if (
        g.legOptions.some((alts) => alts.length > 0 && alts.every(legHasNoEta))
      )
        return 1;
      return 0;
    };

    const getMinGroupFare = (g: (typeof groups)[number]): number | null => {
      void mtrFaresVersion;
      const fares = g.items
        .map((it) => getItineraryTotalFare(it))
        .filter((f): f is number => f !== null && Number.isFinite(f));
      return fares.length > 0 ? Math.min(...fares) : null;
    };

    const targetArriveMs =
      leaveTime.mode === "arrive" ? leaveDate.getTime() : undefined;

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
        isOnline && isNearEnoughForLiveEta(leaveTime.mode, departMs, nowTick);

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
                  leaveTime.mode === "arrive"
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
        leaveTimeMode: leaveTime.mode,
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
        leaveTime.mode === "arrive" &&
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
  }, [
    activeResults,
    routeList,
    stopList,
    stopMap,
    holidays,
    serviceDayMap,
    leaveTime.mode,
    leaveDate,
    nowTick,
    getItineraryDepartMs,
    getItineraryWalkAdjustedTotalMin,
    walkCacheVersion,
    mtrFaresVersion,
    isOnline,
    rawScheduleEtaResults,
    noEtaRouteKeys,
    missedItineraryIds,
    effectiveDurations,
    sortBy,
  ]);

  const visibleGroups = useMemo(
    () => groupedResults.slice(0, visibleCount),
    [groupedResults, visibleCount]
  );

  const expectedEtaKeys = useMemo<Array<{ key: string; isMtr: boolean }>>(() => {
    if (!isOnline || status !== "done") return [];
    const seen = new Map<string, boolean>();
    visibleGroups.forEach((g) => {
      const departMs = getItineraryDepartMs(g.primary);
      if (!isNearEnoughForLiveEta(leaveTime.mode, departMs, nowTick)) return;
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
  }, [
    isOnline,
    status,
    visibleGroups,
    getItineraryDepartMs,
    leaveTime.mode,
    nowTick,
  ]);

  const allEtasSettled =
    expectedEtaKeys.length === 0 ||
    expectedEtaKeys.every((entry) => settledEtaKeys.has(entry.key));

  useEffect(() => {
    if (!locations.end || status !== "done" || etaGateOpen) return;
    if (allEtasSettled) {
      // Allow a brief tick so exclusion/missed-connection state updates flush cleanly
      const timer = window.setTimeout(() => setEtaGateOpen(true), 120);
      return () => window.clearTimeout(timer);
    }
    const timeout = window.setTimeout(() => {
      setEtaWaitTimedOut(true);
      setEtaGateOpen(true);
    }, 4500);
    return () => window.clearTimeout(timeout);
  }, [locations.end, status, etaGateOpen, allEtasSettled]);

  const resultsReady =
    !locations.end || (status === "done" && (etaGateOpen || etaWaitTimedOut));
  const etasStillLoadingAfterReveal =
    resultsReady && status === "done" && !allEtasSettled;

  const selectedItinerary = useMemo(
    () =>
      (view === "detail" && selectedId
        ? results.find((r) => r.id === selectedId)
        : undefined) ??
      groupedResults[0]?.primary ??
      activeResults[0] ??
      null,
    [view, selectedId, results, groupedResults, activeResults]
  );

  const liveSelectedGroup = useMemo(
    () =>
      selectedItinerary
        ? (groupedResults.find((g) =>
            g.items.some((item) => item.id === selectedItinerary.id)
          ) ?? null)
        : null,
    [groupedResults, selectedItinerary]
  );

  const [pinnedDetailGroup, setPinnedDetailGroup] = useState<
    (typeof groupedResults)[number] | null
  >(null);
  useEffect(() => {
    if (view !== "detail" || status === "searching" || !selectedId) {
      setPinnedDetailGroup(null);
      return;
    }
    if (
      liveSelectedGroup &&
      liveSelectedGroup.items.some((item) => item.id === selectedId)
    ) {
      setPinnedDetailGroup(liveSelectedGroup);
    } else if (
      pinnedDetailGroup &&
      !pinnedDetailGroup.items.some((item) => item.id === selectedId)
    ) {
      setPinnedDetailGroup(null);
    }
  }, [view, status, selectedId, liveSelectedGroup, pinnedDetailGroup]);

  const selectedGroup =
    liveSelectedGroup ??
    (view === "detail" &&
    selectedItinerary &&
    pinnedDetailGroup?.items.some((item) => item.id === selectedItinerary.id)
      ? pinnedDetailGroup
      : null);

  // Follow each grouped leg's first (catchable-by-ETA) alternative on the map
  // so route colors, polylines, and stops match the reordered badges.
  const selectedDisplayItinerary = useMemo<SearchItinerary | null>(() => {
    if (!selectedItinerary) return null;
    if (!selectedGroup) return selectedItinerary;
    let tIdx = 0;
    let changed = false;
    const nextLegs = selectedItinerary.legs.map((leg) => {
      if (leg.type !== "transit") return leg;
      const bestAlt = selectedGroup.legOptions[tIdx++]?.[0];
      if (
        bestAlt &&
        (bestAlt.routeId !== leg.routeId ||
          bestAlt.co !== leg.co ||
          bestAlt.on !== leg.on ||
          bestAlt.off !== leg.off)
      ) {
        changed = true;
        return { ...bestAlt, key: leg.key };
      }
      return leg;
    });
    return changed ? { ...selectedItinerary, legs: nextLegs } : selectedItinerary;
  }, [selectedItinerary, selectedGroup]);

  // If the user returns to an old "now" search (>= 2× the journey duration ago,
  // clamped to 10–30 min) while on the results list, reset "now" to the current
  // clock and reload. Never interrupt an active detail timeline mid-journey.
  useEffect(() => {
    if (
      view === "detail" ||
      leaveTime.mode !== "now" ||
      status !== "done" ||
      !locations.end ||
      groupedResults.length === 0
    ) {
      return;
    }

    const refJourneyMin =
      selectedItinerary?.estTotalMin ?? groupedResults[0].primary.estTotalMin;
    const staleAfterMs = Math.min(30, Math.max(10, refJourneyMin * 2)) * 60000;

    const checkAndReloadIfStale = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() - lastSearchedAtRef.current < staleAfterMs) return;
      lastSearchedAtRef.current = Date.now();
      setState((prev) => ({
        ...prev,
        leaveTime: getDefaultLeaveTime(),
        results: [],
        selectedId: null,
        status: "searching",
        phase: "direct",
      }));
    };

    checkAndReloadIfStale();
    const timer = window.setInterval(checkAndReloadIfStale, 60000);
    document.addEventListener("visibilitychange", checkAndReloadIfStale);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkAndReloadIfStale);
    };
  }, [
    view,
    leaveTime.mode,
    status,
    locations.end,
    groupedResults,
    selectedItinerary,
    setState,
  ]);

  const handleStartChange = useCallback(
    (address: Address | null) => {
      if (address && !address.isCurrentLocation) addRecentLocation(address);
      setState((prev) => {
        const endIsGps = Boolean(prev.locations.end?.isCurrentLocation);
        if (address?.isCurrentLocation && endIsGps) return prev;
        const canSearch = Boolean(
          prev.locations.end && (address || !endIsGps)
        );
        return {
          ...prev,
          locations: { ...prev.locations, start: address },
          leaveTime:
            prev.leaveTime.mode === "now"
              ? getDefaultLeaveTime()
              : prev.leaveTime,
          status: canSearch ? "searching" : "idle",
          phase: canSearch ? "direct" : null,
          results: [],
          selectedId: null,
          view: "list",
        };
      });
    },
    [setState, addRecentLocation]
  );

  const handleEndChange = useCallback(
    (address: Address | null) => {
      if (address && !address.isCurrentLocation) addRecentLocation(address);
      setSheetSnap(address ? "default" : "minimized");
      setState((prev) => {
        const startIsGps =
          prev.locations.start?.isCurrentLocation || !prev.locations.start;
        if (address?.isCurrentLocation && startIsGps) {
          // Allow picking Your location as destination by clearing implicit/explicit GPS start
          return {
            ...prev,
            locations: { start: null, end: address },
            leaveTime:
              prev.leaveTime.mode === "now"
                ? getDefaultLeaveTime()
                : prev.leaveTime,
            status: "idle",
            phase: null,
            results: [],
            selectedId: null,
            view: "list",
          };
        }
        return {
          ...prev,
          locations: { ...prev.locations, end: address },
          leaveTime:
            prev.leaveTime.mode === "now"
              ? getDefaultLeaveTime()
              : prev.leaveTime,
          status: address ? "searching" : "idle",
          phase: address ? "direct" : null,
          results: [],
          selectedId: null,
          view: "list",
        };
      });
    },
    [setState, addRecentLocation]
  );

  const handleConfirmMapPick = useCallback(() => {
    if (!mapPickTarget || !mapPickCenter) {
      setMapPickTarget(null);
      return;
    }
    vibrate(vibrateDuration);
    const resolved = mapPickLoading ? null : mapPickResolved;
    const label =
      resolved?.title ||
      `${mapPickCenter.lat.toFixed(5)}, ${mapPickCenter.lng.toFixed(5)}`;
    const subtitle = resolved?.subtitle || undefined;
    const picked: Address = {
      label,
      ...(subtitle ? { subtitle } : {}),
      location: { lat: mapPickCenter.lat, lng: mapPickCenter.lng },
    };
    if (mapPickTarget === "start") {
      handleStartChange(picked);
    } else if (mapPickTarget === "end") {
      handleEndChange(picked);
    } else if (mapPickTarget === "home" || mapPickTarget === "work") {
      setSavedPlace(mapPickTarget, picked);
    }
    setMapPickTarget(null);
    setMapPickCenter(null);
  }, [
    mapPickTarget,
    mapPickCenter,
    mapPickLoading,
    mapPickResolved,
    vibrateDuration,
    handleStartChange,
    handleEndChange,
    setSavedPlace,
  ]);

  const handleReverseClick = useCallback(() => {
    vibrate(vibrateDuration);
    setState((prev) => {
      if (
        (!prev.locations.start && !prev.locations.end) ||
        (!prev.locations.start && prev.locations.end?.isCurrentLocation) ||
        (prev.locations.start?.isCurrentLocation && !prev.locations.end)
      ) {
        return prev;
      }
      if (prev.locations.start && !prev.locations.end) {
        return {
          ...prev,
          locations: {
            start: null,
            end: prev.locations.start,
          },
          leaveTime:
            prev.leaveTime.mode === "now"
              ? getDefaultLeaveTime()
              : prev.leaveTime,
          status: "searching",
          phase: "direct",
          results: [],
          selectedId: null,
          view: "list",
        };
      }
      const effectiveStart: Address = prev.locations.start ?? {
        label: t("你的位置"),
        location: geolocation.current,
        isCurrentLocation: true,
      };
      const newStart = prev.locations.end;
      const newEnd = prev.locations.end ? effectiveStart : null;
      return {
        ...prev,
        locations: {
          start: newStart,
          end: newEnd,
        },
        leaveTime:
          prev.leaveTime.mode === "now"
            ? getDefaultLeaveTime()
            : prev.leaveTime,
        status: newEnd ? "searching" : "idle",
        phase: newEnd ? "direct" : null,
        results: [],
        selectedId: null,
        view: "list",
      };
    });
  }, [vibrateDuration, setState, t, geolocation]);

  const handleSelectItinerary = useCallback(
    (id: string) => {
      vibrate(vibrateDuration);
      setSheetSnap("default");
      setState((prev) => ({
        ...prev,
        selectedId: id,
        view: "detail",
      }));
    },
    [vibrateDuration, setState]
  );

  const handleRefresh = useCallback(() => {
    vibrate(vibrateDuration);
    setSearchNonce((n) => n + 1);
    setState((prev) => ({
      ...prev,
      leaveTime:
        prev.leaveTime.mode === "now" ? getDefaultLeaveTime() : prev.leaveTime,
      status: prev.locations.end ? "searching" : "idle",
      phase: prev.locations.end ? "direct" : null,
      results: [],
      selectedId: null,
    }));
  }, [vibrateDuration, setState]);

  const handleLeaveTimeChange = useCallback(
    (next: LeaveTime) => {
      vibrate(vibrateDuration);
      setDetailSchedule(null);
      setSearchNonce((n) => n + 1);
      setState((prev) => ({
        ...prev,
        leaveTime: next,
        status: prev.locations.end ? "searching" : "idle",
        phase: prev.locations.end ? "direct" : null,
        results: [],
        selectedId: null,
      }));
    },
    [vibrateDuration, setState]
  );

  const handleToggleMode = useCallback(
    (mode: SearchModeFilter) => {
      vibrate(vibrateDuration);
      setState((prev) => {
        const count = Object.values(prev.enabledModes).filter(Boolean).length;
        if (prev.enabledModes[mode] && count === 1) return prev;
        return {
          ...prev,
          enabledModes: {
            ...prev.enabledModes,
            [mode]: !prev.enabledModes[mode],
          },
        };
      });
    },
    [vibrateDuration, setState]
  );

  const handleSortChange = useCallback(
    (next: SearchSortBy) => {
      vibrate(vibrateDuration);
      setState((prev) => ({ ...prev, sortBy: next }));
    },
    [vibrateDuration, setState]
  );

  const isSearching = status === "searching";
  const allModesOn = Object.values(enabledModes).every(Boolean);

  // Google Maps Detail screen
  if (view === "detail" && selectedItinerary && locations.end && endLocation) {
    const groupItems = selectedGroup?.items ?? [selectedItinerary];
    void mtrFaresVersion;
    const groupFares = groupItems
      .map((item) => getItineraryTotalFare(item))
      .filter((f): f is number => f !== null && Number.isFinite(f));
    const fareText =
      groupFares.length === 0
        ? ""
        : Math.min(...groupFares) === Math.max(...groupFares)
          ? formatFare(Math.min(...groupFares))
          : `${formatFare(Math.min(...groupFares))}–${formatFare(Math.max(...groupFares))}`;
    const detailDepartMs = getItineraryDepartMs(selectedItinerary);
    const adjustedTotalMin =
      getItineraryWalkAdjustedTotalMin(selectedItinerary);
    const matchedSchedule =
      detailSchedule && detailSchedule.itineraryId === selectedItinerary.id
        ? detailSchedule
        : null;
    const arriveTime =
      matchedSchedule?.end ??
      formatClockTime(new Date(detailDepartMs + adjustedTotalMin * 60000));
    const departTime =
      matchedSchedule?.start ?? formatClockTime(new Date(detailDepartMs));
    const displayTotalMin = matchedSchedule?.totalMin ?? adjustedTotalMin;
    const isDetailEstimated =
      matchedSchedule?.isEstimated ?? (!isOnline || !isLiveDepartWindow);

    const handleBackToList = () => {
      setSheetSnap("default");
      setState((prev) => ({
        ...prev,
        view: "list",
      }));
    };

    const detailHeader = (
      <Box sx={detailHeaderSx}>
        <Box
          sx={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 1.5,
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
              <Typography component="h2" sx={bigDurationSx}>
                {formatDuration(displayTotalMin, language)}
              </Typography>
              {fareText && (
                <Typography component="span" sx={detailFareSx}>
                  {fareText}
                </Typography>
              )}
            </Box>
            <Typography component="div" sx={detailSpanSx}>
              {isDetailEstimated ? "~" : ""}
              {departTime} – {arriveTime}
            </Typography>
          </Box>
          <IconButton
            aria-label={t("返回搜尋結果")}
            onClick={handleBackToList}
            size="small"
            sx={sheetCloseBtnSx}
          >
            <CloseIcon sx={{ fontSize: 20 }} />
          </IconButton>
        </Box>
        <RouteBadgeChain
          legs={selectedItinerary.legs}
          legOptions={selectedGroup?.legOptions}
        />
      </Box>
    );

    if (energyMode) {
      return (
        <Paper sx={rootSx} square elevation={0}>
          <Box sx={energySheetSx}>
            <Box sx={{ px: 1, pt: 0.5 }}>
              <Button
                startIcon={<ArrowBackIcon />}
                size="small"
                onClick={handleBackToList}
                sx={{ color: "text.primary", textTransform: "none" }}
              >
                {t("返回搜尋結果")}
              </Button>
            </Box>
            <Box sx={scrollAreaSx}>
              <SearchDetailSheet
                itinerary={selectedItinerary}
                legOptions={selectedGroup?.legOptions}
                startLocation={startLocation}
                endLocation={endLocation}
                startLabel={locations.start?.label ?? t("你的位置")}
                endLabel={locations.end.label}
                baseTimestamp={detailDepartMs}
                targetArriveMs={
                  leaveTime.mode === "arrive" ? leaveDate.getTime() : undefined
                }
                isStartCurrentLocation={isStartCurrentLocation}
                leaveTimeMode={leaveTime.mode}
                onScheduleChange={handleScheduleChange}
              />
            </Box>
          </Box>
        </Paper>
      );
    }

    return (
      <Paper sx={rootSx} square elevation={0}>
        <Box ref={setStageEl} sx={stageSx}>
          <Box sx={fullMapSx}>
            <SearchMap
              itinerary={selectedDisplayItinerary}
              start={startLocation}
              end={endLocation}
              bottomInset={getSheetHeightPx(sheetSnap, 116, 0.62, 0.94)}
            />
          </Box>
          <DraggableSheet
            minimizedPx={116}
            defaultRatio={0.62}
            expandedRatio={0.94}
            snap={sheetSnap}
            onSnapChange={setSheetSnap}
            header={detailHeader}
          >
            <Box sx={scrollAreaSx}>
              <SearchDetailSheet
                itinerary={selectedItinerary}
                legOptions={selectedGroup?.legOptions}
                startLocation={startLocation}
                endLocation={endLocation}
                startLabel={locations.start?.label ?? t("你的位置")}
                endLabel={locations.end.label}
                baseTimestamp={detailDepartMs}
                targetArriveMs={
                  leaveTime.mode === "arrive" ? leaveDate.getTime() : undefined
                }
                hideHeader={true}
                isStartCurrentLocation={isStartCurrentLocation}
                leaveTimeMode={leaveTime.mode}
                onScheduleChange={handleScheduleChange}
              />
            </Box>
          </DraggableSheet>
        </Box>
      </Paper>
    );
  }

  // Google Maps List screen
  const googleFallbackUrl = endLocation
    ? `https://www.google.com/maps/dir/?api=1&origin=${startLocation.lat},${startLocation.lng}&destination=${endLocation.lat},${endLocation.lng}&travelmode=transit`
    : "";
  const appleFallbackUrl = endLocation
    ? `https://maps.apple.com/?saddr=${startLocation.lat},${startLocation.lng}&daddr=${endLocation.lat},${endLocation.lng}&dirflg=r`
    : "";

  const listHeader = (
    <Box sx={filterWrapSx}>
      <SearchFilterBar
        leaveTime={leaveTime}
        displayDate={leaveDate}
        enabledModes={enabledModes}
        sortBy={sortBy}
        onRefresh={handleRefresh}
        onLeaveTimeChange={handleLeaveTimeChange}
        onToggleMode={handleToggleMode}
        onSortChange={handleSortChange}
      />
    </Box>
  );

  const listBody = (
    <>
      {expectedEtaKeys.map(({ key, isMtr }) => (
        <BusEtaProbe
          key={key}
          routeKey={key}
          disabled={false}
          isLiveWindow={isLiveDepartWindow}
          isMtr={isMtr}
          onResult={handleEtaResult}
          onUnavailable={handleUnavailableRoute}
          onAvailabilityChange={handleEtaAvailabilityChange}
          onSettled={handleEtaSettled}
          onFirstEtaChange={handleFirstEtaChange}
        />
      ))}
      {(isSearching || etasStillLoadingAfterReveal) && (
        <Box sx={{ flexShrink: 0 }}>
          <LinearProgress sx={{ height: 2 }} />
          {isSearching && results.length > 0 && (
            <Typography sx={progressHintSx}>{t("正在搜尋轉乘路線")}</Typography>
          )}
        </Box>
      )}

      {!isOnline && locations.end && (
        <Box sx={offlineBannerSx}>
          <WifiOffIcon sx={{ fontSize: 15 }} />
          <span>{t("離線 — 依距離排序（暫停即時預報）")}</span>
        </Box>
      )}

      <Box sx={scrollAreaSx}>
        {!locations.end ? (
          <RouteSearchDetails />
        ) : (
          <>
            {!resultsReady && (
              <Box
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 1.5,
                  py: 6,
                  px: 2,
                  color: "text.secondary",
                }}
              >
                <CircularProgress size={26} />
                <Typography sx={{ fontSize: "0.85rem" }}>
                  {t("正在載入路線及即時預報")}
                </Typography>
              </Box>
            )}
            {status === "done" && activeResults.length === 0 && resultsReady ? (
              <Box sx={emptySx}>
                <Typography sx={{ fontSize: "0.95rem", fontWeight: 600 }}>
                  {t("找不到符合條件的路線")}
                </Typography>
                <Typography
                  sx={{ fontSize: "0.8rem", color: "text.secondary" }}
                >
                  {t("可以嘗試更改出發時間、開啟更多交通工具，或改用外部地圖。")}
                </Typography>
                <Box
                  sx={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "center",
                    gap: 1,
                    pt: 0.5,
                  }}
                >
                  {!allModesOn && (
                    <ButtonBase
                      onClick={() =>
                        setState((prev) => ({
                          ...prev,
                          enabledModes: { ...DEFAULT_ENABLED_MODES },
                        }))
                      }
                      sx={relaxBtnSx}
                    >
                      {t("交通工具")}：{t("all")}
                    </ButtonBase>
                  )}
                </Box>
                <Box
                  sx={{
                    display: "flex",
                    justifyContent: "center",
                    gap: 2,
                    pt: 0.5,
                  }}
                >
                  <Link
                    component="button"
                    type="button"
                    underline="none"
                    onClick={() => openUrl(googleFallbackUrl)}
                    sx={externalLinkSx}
                  >
                    Google Maps
                    <OpenInNewIcon sx={{ fontSize: 13 }} />
                  </Link>
                  <Link
                    component="button"
                    type="button"
                    underline="none"
                    onClick={() => openUrl(appleFallbackUrl)}
                    sx={externalLinkSx}
                  >
                    Apple Maps
                    <OpenInNewIcon sx={{ fontSize: 13 }} />
                  </Link>
                </Box>
              </Box>
            ) : (
              status === "done" &&
              groupedResults.length > 0 && (
                <Box sx={resultsReady ? undefined : { display: "none" }}>
                  {(!isOnline ||
                    (!isLiveDepartWindow &&
                      !Object.values(rawEtaResults).some(
                        (r) => r.allFutureMs.length > 0
                      ))) &&
                    (() => {
                      let anyExactScheduled = false;
                      let anyMidScheduled = false;
                      let anyUnknown = false;
                      for (const g of groupedResults) {
                        let tIdx = 0;
                        for (const leg of g.primary.legs) {
                          if (leg.type !== "transit") continue;
                          const alts = g.legOptions[tIdx++];
                          const cands = alts && alts.length > 0 ? alts : [leg];
                          let legHasExact = false;
                          let legHasMid = false;
                          for (const c of cands) {
                            if (c.co === "mtr") continue;
                            const freq = routeList[c.routeId]?.freq;
                            if (!freq || Object.keys(freq).length === 0)
                              continue;
                            if (c.on === 0) legHasExact = true;
                            else legHasMid = true;
                          }
                          if (legHasExact) anyExactScheduled = true;
                          else if (legHasMid) anyMidScheduled = true;
                          else anyUnknown = true;
                        }
                      }
                      const bannerText =
                        anyUnknown && (anyExactScheduled || anyMidScheduled)
                          ? t(
                              "暫無即時預報：部分班次按預定／預計時間計算，其餘未計入候車時間"
                            )
                          : anyUnknown
                            ? t("時間為估算值，未有即時預報及未計入候車時間")
                            : anyMidScheduled
                              ? t(
                                  "部分班次為預計時間（已按時間表估算候車，非即時預報）"
                                )
                              : t("以下為預定班次時間（非即時預報）");
                      return (
                        <Box sx={estimatedListBannerSx}>
                          <WarningIcon sx={{ fontSize: 15, flexShrink: 0 }} />
                          <span>{bannerText}</span>
                        </Box>
                      );
                    })()}
                  {visibleGroups.map((group) => (
                    <SearchResultList
                      key={group.key}
                      itinerary={group.primary}
                      group={group.items}
                      legOptions={group.legOptions}
                      selected={group.items.some(
                        (it) => it.id === selectedItinerary?.id
                      )}
                      isActive={true}
                      fetchLiveEta={true}
                      baseTimestamp={getItineraryDepartMs(group.primary)}
                      targetArriveMs={
                        leaveTime.mode === "arrive"
                          ? leaveDate.getTime()
                          : undefined
                      }
                      leaveTimeMode={leaveTime.mode}
                      onSelect={handleSelectItinerary}
                      rawEtaResults={rawEtaResults}
                      rawScheduleEtaResults={rawScheduleEtaResults}
                      etaTimedOut={etaWaitTimedOut}
                      liveNowMs={nowTick}
                      onEffectiveDurationChange={handleEffectiveDurationChange}
                      onMissedConnectionChange={handleMissedConnectionChange}
                    />
                  ))}
                  {groupedResults.length > visibleCount && (
                    <Box
                      sx={{
                        display: "flex",
                        justifyContent: "center",
                        py: 1.5,
                        px: 2,
                      }}
                    >
                      <ButtonBase
                        onClick={() => setVisibleCount((c) => c + 20)}
                        sx={{
                          width: "100%",
                          py: 1.1,
                          borderRadius: 2,
                          fontSize: "0.85rem",
                          fontWeight: 600,
                          color: "text.primary",
                          border: (theme) =>
                            `1px solid ${theme.palette.divider}`,
                          backgroundColor: (theme) =>
                            theme.palette.mode === "dark"
                              ? "rgba(255,255,255,0.04)"
                              : "rgba(0,0,0,0.02)",
                          "&:hover": {
                            backgroundColor: (theme) =>
                              theme.palette.mode === "dark"
                                ? "rgba(255,255,255,0.08)"
                                : "rgba(0,0,0,0.05)",
                          },
                        }}
                      >
                        {language === "zh"
                          ? `顯示更多路線（餘下 ${groupedResults.length - visibleCount} 個）`
                          : `Show more routes (${groupedResults.length - visibleCount} more)`}
                      </ButtonBase>
                    </Box>
                  )}
                </Box>
              )
            )}
          </>
        )}
      </Box>
    </>
  );

  return (
    <Paper sx={rootSx} square elevation={0}>
      {/* Top chrome matching hkbus.app #fedb00 / #000 */}
      <Box sx={topInputChromeSx}>
        <Box sx={connectorColSx} aria-hidden="true">
          <Box sx={connectorOriginSx(isStartCurrentLocation)} />
          <Box sx={connectorDotsSx} />
          <PlaceIcon sx={{ fontSize: 16, color: "#ea4335" }} />
        </Box>
        <Box sx={inputsColSx}>
          <AddressInput
            value={locations.start}
            placeholder={
              isEndCurrentLocation ? t("輸入起點") : t("你的位置")
            }
            onChange={handleStartChange}
            stopList={stopList}
            recentLocations={recentLocations}
            onRemoveRecent={removeRecentLocation}
            savedHome={savedPlaces.home}
            savedWork={savedPlaces.work}
            starredPlaces={savedPlaces.starred}
            onRequestSetSaved={setSavedPlaceDialogSlot}
            onClearSaved={(slot) => setSavedPlace(slot, null)}
            onToggleStarred={toggleStarredPlace}
            onPickOnMap={
              energyMode ? undefined : () => setMapPickTarget("start")
            }
            userLocation={geolocation.current}
            hasGeoFix={geoPermission === "granted"}
            isOtherCurrentLocation={isEndCurrentLocation}
            otherRole="end"
            mtrStopIds={mtrStopIds}
          />
          <AddressInput
            value={locations.end}
            placeholder={t("目的地")}
            onChange={handleEndChange}
            stopList={stopList}
            recentLocations={recentLocations}
            onRemoveRecent={removeRecentLocation}
            savedHome={savedPlaces.home}
            savedWork={savedPlaces.work}
            starredPlaces={savedPlaces.starred}
            onRequestSetSaved={setSavedPlaceDialogSlot}
            onClearSaved={(slot) => setSavedPlace(slot, null)}
            onToggleStarred={toggleStarredPlace}
            onPickOnMap={energyMode ? undefined : () => setMapPickTarget("end")}
            userLocation={geolocation.current}
            hasGeoFix={geoPermission === "granted"}
            isOtherCurrentLocation={isStartCurrentLocation}
            otherRole="start"
            mtrStopIds={mtrStopIds}
          />
        </Box>
        <IconButton
          sx={reverseBtnSx}
          aria-label={t("對調起點及終點")}
          onClick={handleReverseClick}
        >
          <SwapVertIcon />
        </IconButton>
      </Box>

      {energyMode ? (
        <Box sx={energySheetSx}>
          {listHeader}
          {listBody}
        </Box>
      ) : (
        <Box ref={setStageEl} sx={stageSx}>
          <Box sx={fullMapSx}>
            <SearchMap
              itinerary={
                !mapPickTarget && locations.end && resultsReady
                  ? selectedDisplayItinerary
                  : null
              }
              start={startLocation}
              end={endLocation}
              pickMode={Boolean(mapPickTarget)}
              onCenterChange={setMapPickCenter}
              bottomInset={
                mapPickTarget
                  ? 136
                  : getSheetHeightPx(sheetSnap, 78, 0.6, 0.94)
              }
            />
          </Box>
          {mapPickTarget ? (
            <>
              <Box
                aria-hidden="true"
                sx={{
                  position: "absolute",
                  top: "calc(50% - 68px)",
                  left: "50%",
                  transform: "translate(-50%, -100%)",
                  pointerEvents: "none",
                  zIndex: 9,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                }}
              >
                <PlaceIcon
                  sx={{
                    fontSize: 44,
                    color:
                      mapPickTarget === "start" || mapPickTarget === "home"
                        ? "#1a73e8"
                        : "#ea4335",
                    filter: "drop-shadow(0 3px 5px rgba(0,0,0,0.35))",
                  }}
                />
                <Box
                  sx={{
                    width: 10,
                    height: 4,
                    borderRadius: "50%",
                    backgroundColor: "rgba(0,0,0,0.35)",
                    mt: "-4px",
                  }}
                />
              </Box>
              <Paper
                elevation={6}
                sx={{
                  position: "absolute",
                  left: 12,
                  right: 12,
                  bottom: 12,
                  zIndex: 10,
                  borderRadius: "14px",
                  p: 1.75,
                  backgroundColor: (theme) =>
                    theme.palette.mode === "dark" ? "#1e1e1e" : "#ffffff",
                  border: (theme) =>
                    theme.palette.mode === "dark"
                      ? "1px solid rgba(255,255,255,0.12)"
                      : "1px solid rgba(0,0,0,0.08)",
                }}
              >
                <Typography
                  sx={{
                    fontSize: "0.75rem",
                    fontWeight: 700,
                    color: "text.secondary",
                    mb: 0.5,
                  }}
                >
                  {t(
                    mapPickTarget === "start"
                      ? "選擇起點"
                      : mapPickTarget === "end"
                        ? "選擇目的地"
                        : mapPickTarget === "home"
                          ? "設定住家位置"
                          : "設定公司位置"
                  )}
                </Typography>
                <Box
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    gap: 1,
                    minHeight: 36,
                    mb: 1.25,
                  }}
                >
                  {mapPickLoading ? (
                    <>
                      <CircularProgress size={16} thickness={5} />
                      <Typography sx={{ fontSize: "0.85rem", color: "text.secondary" }}>
                        {t("正在查詢地址")}
                      </Typography>
                    </>
                  ) : (
                    <Box sx={{ minWidth: 0 }}>
                      <Typography
                        sx={{
                          fontSize: "0.95rem",
                          fontWeight: 600,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {mapPickResolved?.title ?? t("拖曳地圖以定位")}
                      </Typography>
                      {mapPickResolved?.subtitle && (
                        <Typography
                          sx={{
                            fontSize: "0.78rem",
                            color: "text.secondary",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {mapPickResolved.subtitle}
                        </Typography>
                      )}
                    </Box>
                  )}
                </Box>
                <Box sx={{ display: "flex", gap: 1, justifyContent: "flex-end" }}>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => {
                      setMapPickTarget(null);
                      setMapPickCenter(null);
                    }}
                    sx={{
                      textTransform: "none",
                      borderRadius: "8px",
                      color: "text.primary",
                      borderColor: (theme) =>
                        theme.palette.mode === "dark"
                          ? "rgba(255,255,255,0.2)"
                          : "rgba(0,0,0,0.2)",
                    }}
                  >
                    {t("取消")}
                  </Button>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={!mapPickCenter}
                    onClick={handleConfirmMapPick}
                    sx={{
                      textTransform: "none",
                      borderRadius: "8px",
                      fontWeight: 700,
                      backgroundColor: "#fedb00",
                      color: "#111111",
                      "&:hover": { backgroundColor: "#e5c600" },
                    }}
                  >
                    {t("確定")}
                  </Button>
                </Box>
              </Paper>
            </>
          ) : (
            <DraggableSheet
              minimizedPx={78}
              defaultRatio={0.6}
              expandedRatio={0.94}
              snap={sheetSnap}
              onSnapChange={setSheetSnap}
              header={listHeader}
              headerTouchAction="pan-x"
            >
              {listBody}
            </DraggableSheet>
          )}
        </Box>
      )}
      <Dialog
        open={Boolean(savedPlaceDialogSlot)}
        onClose={() => setSavedPlaceDialogSlot(null)}
        fullWidth
        maxWidth="xs"
        disableEnforceFocus
        PaperProps={{
          sx: {
            borderRadius: "14px",
            backgroundColor: (theme) =>
              theme.palette.mode === "dark" ? "#1e1e1e" : "#ffffff",
            backgroundImage: "none",
          },
        }}
      >
        <DialogTitle sx={{ fontSize: "1rem", fontWeight: 700, pb: 1 }}>
          {t(
            savedPlaceDialogSlot === "home" ? "設定住家位置" : "設定公司位置"
          )}
        </DialogTitle>
        <DialogContent sx={{ overflow: "visible", pt: 1 }}>
          {savedPlaceDialogSlot && (
            <AddressInput
              value={savedPlaces[savedPlaceDialogSlot]}
              placeholder={t(
                savedPlaceDialogSlot === "home" ? "住家" : "公司"
              )}
              onChange={(addr) => {
                if (!savedPlaceDialogSlot) return;
                if (addr) {
                  setSavedPlace(savedPlaceDialogSlot, addr);
                  setSavedPlaceDialogSlot(null);
                } else {
                  setSavedPlace(savedPlaceDialogSlot, null);
                }
              }}
              stopList={stopList}
              recentLocations={recentLocations}
              starredPlaces={savedPlaces.starred}
              onPickOnMap={
                energyMode
                  ? undefined
                  : () => {
                      const slot = savedPlaceDialogSlot;
                      setSavedPlaceDialogSlot(null);
                      setMapPickTarget(slot);
                    }
              }
              userLocation={geolocation.current}
              hasGeoFix={geoPermission === "granted"}
              hideCurrentLocation
              mtrStopIds={mtrStopIds}
            />
          )}
        </DialogContent>
        <DialogActions sx={{ px: 2.5, pb: 2 }}>
          {savedPlaceDialogSlot && savedPlaces[savedPlaceDialogSlot] && (
            <Button
              size="small"
              color="error"
              onClick={() => {
                setSavedPlace(savedPlaceDialogSlot, null);
                setSavedPlaceDialogSlot(null);
              }}
              sx={{ mr: "auto", textTransform: "none" }}
            >
              {t("移除已儲存地點")}
            </Button>
          )}
          <Button
            size="small"
            onClick={() => setSavedPlaceDialogSlot(null)}
            sx={{ textTransform: "none", color: "text.secondary" }}
          >
            {t("取消")}
          </Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
};

const RouteSearchDetails = () => {
  const { t } = useTranslation();
  return (
    <Box sx={descriptionSx}>
      <Typography variant="subtitle1" fontWeight={700} gutterBottom>
        {t("Route Search header")}
      </Typography>
      <Typography variant="body2" color="text.secondary" gutterBottom>
        {t("Route Search description")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        1. {t("Route Search caption 1")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        2. {t("Route Search caption 2")}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        3. {t("Route Search caption 3")}
      </Typography>
    </Box>
  );
};

export default RouteSearch;

const rootSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  width: "100%",
  height: "100%",
  overflow: "hidden",
  textAlign: "left",
  backgroundColor: (t) =>
    t.palette.mode === "dark"
      ? t.palette.background.default
      : t.palette.background.paper,
};

const topInputChromeSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "center",
  gap: 1,
  px: 1.5,
  pt: 1,
  pb: 1.25,
  flexShrink: 0,
  backgroundColor: (t) => t.palette.background.default,
};

const connectorColSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "3px",
  width: 16,
  flexShrink: 0,
};

const connectorOriginSx = (isCurrentLocation: boolean): SxProps<Theme> => ({
  width: 10,
  height: 10,
  borderRadius: "50%",
  backgroundColor: isCurrentLocation ? "#1a73e8" : "#1e8e3e",
  boxShadow: (t) => `0 0 0 2px ${t.palette.background.default}`,
});

const connectorDotsSx: SxProps<Theme> = {
  width: 0,
  height: 22,
  borderLeft: (t) =>
    `2px dotted ${
      t.palette.mode === "dark" ? "rgba(255,255,255,0.4)" : "rgba(0,0,0,0.35)"
    }`,
};

const inputsColSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  gap: 0.75,
  flex: 1,
  minWidth: 0,
};

const reverseBtnSx: SxProps<Theme> = {
  minWidth: "36px",
  p: 0.75,
  color: "text.primary",
  opacity: 0.85,
  flexShrink: 0,
};

const filterWrapSx: SxProps<Theme> = {
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) => (t.palette.mode === "dark" ? grey[900] : grey[200]),
  flexShrink: 0,
};

const relaxBtnSx: SxProps<Theme> = {
  px: 1.75,
  py: 0.75,
  borderRadius: "10px",
  fontSize: "0.8rem",
  fontWeight: 500,
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#2a2a2a" : "#f1f3f4"),
  color: "text.primary",
};

const stageSx: SxProps<Theme> = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  width: "100%",
  overflow: "hidden",
};

const fullMapSx: SxProps<Theme> = {
  position: "absolute",
  inset: 0,
  zIndex: 0,
  isolation: "isolate",
  width: "100%",
  height: "100%",
};

const detailHeaderSx: SxProps<Theme> = {
  px: 2,
  pt: 0.25,
  pb: 1.5,
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) => (t.palette.mode === "dark" ? grey[900] : grey[200]),
  display: "flex",
  flexDirection: "column",
  gap: 0.75,
};

const bigDurationSx: SxProps<Theme> = {
  fontSize: "1.35rem",
  fontWeight: 700,
  lineHeight: 1.2,
  fontVariantNumeric: "tabular-nums",
};

const detailSpanSx: SxProps<Theme> = {
  fontSize: "0.78rem",
  color: "text.secondary",
  fontVariantNumeric: "tabular-nums",
};

const detailFareSx: SxProps<Theme> = {
  fontSize: "0.9rem",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
};

const sheetCloseBtnSx: SxProps<Theme> = {
  width: 36,
  height: 36,
  flexShrink: 0,
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#2a2a2a" : "#f1f3f4"),
  color: "text.primary",
  "&:hover": {
    backgroundColor: (t) => (t.palette.mode === "dark" ? "#383838" : "#e8eaed"),
  },
};

const energySheetSx: SxProps<Theme> = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#141414" : "#ffffff"),
};

const scrollAreaSx: SxProps<Theme> = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  WebkitOverflowScrolling: "touch",
};

const progressHintSx: SxProps<Theme> = {
  px: 2,
  py: 0.75,
  fontSize: "0.75rem",
  color: "text.secondary",
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) => (t.palette.mode === "dark" ? grey[900] : grey[200]),
};

const offlineBannerSx: SxProps<Theme> = {
  mx: 2,
  my: 1,
  px: 1.5,
  py: 0.75,
  borderRadius: "8px",
  display: "flex",
  alignItems: "center",
  gap: 1,
  fontSize: "0.75rem",
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#3b2f00" : "#fef3c7"),
  color: (t) => (t.palette.mode === "dark" ? "#fde68a" : "#92400e"),
  flexShrink: 0,
};

const emptySx: SxProps<Theme> = {
  px: 3,
  py: 5,
  textAlign: "center",
  display: "flex",
  flexDirection: "column",
  gap: 1.25,
};

const externalLinkSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  gap: "3px",
  fontSize: "0.8rem",
  fontWeight: 600,
  color: (t) => t.palette.warning.main,
  cursor: "pointer",
};

const estimatedListBannerSx: SxProps<Theme> = {
  mx: 2,
  mt: 1,
  mb: 0.5,
  px: 1.25,
  py: 0.75,
  borderRadius: "8px",
  display: "flex",
  alignItems: "center",
  gap: 0.75,
  fontSize: "0.75rem",
  lineHeight: 1.35,
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#3b2f00" : "#fef3c7"),
  color: (t) => (t.palette.mode === "dark" ? "#fde68a" : "#92400e"),
};

const descriptionSx: SxProps<Theme> = {
  px: 2.5,
  py: 2.5,
};

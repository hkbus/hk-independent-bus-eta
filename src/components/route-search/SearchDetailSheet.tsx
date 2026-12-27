import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import {
  Box,
  ButtonBase,
  Link,
  SxProps,
  Theme,
  Typography,
} from "@mui/material";
import { grey } from "@mui/material/colors";
import {
  Accessible as AccessibleIcon,
  DirectionsWalk as WalkIcon,
  KeyboardArrowDown as ArrowDownIcon,
  KeyboardArrowUp as ArrowUpIcon,
  Place as PlaceIcon,
  OpenInNew as OpenInNewIcon,
  Schedule as ScheduleIcon,
  WarningAmberRounded as WarningIcon,
} from "@mui/icons-material";
import type { Company, Freq, Location } from "hk-bus-eta";
import DbContext from "../../context/DbContext";
import AppContext from "../../context/AppContext";
import useLanguage from "../../hooks/useTranslation";
import useOnline from "../../hooks/useOnline";
import { useEtas } from "../../hooks/useEtas";
import {
  estimateStopOffsetMin,
  getContinuationSchedule,
  getScheduledDepartures,
  getScheduledDeparturesBefore,
} from "../../timetable";
import { getLineColor } from "../../utils";
import RouteBadgeChain from "./RouteBadgeChain";
import {
  LONG_WAIT_WARN_MIN,
  LeaveTimeMode,
  SearchItinerary,
  SearchTransitLeg,
  SearchWalkLeg,
  formatClockTime,
  formatDisplayName,
  formatDuration,
  formatEtaDisplay,
  formatFare,
  getBadgeTextColor,
  getReadableLineColor,
  getRouteStopsForCompany,
  isBeforeMinute,
  isEffectiveNowMode,
  isLastBusPassedRemark,
  isNearEnoughForLiveEta,
  isSameNightWindow,
  shouldUseExactEtaFormat,
} from "./types";
import { getMtrJourneyPlannerUrl, preloadMtrStationIds } from "./mtrStationIds";
import {
  getDisplayLegFare,
  getItineraryTotalFare,
  getMtrFaresVersion,
  preloadMtrFares,
  subscribeMtrFares,
} from "./mtrFares";
import {
  MtrExitInfo,
  getMtrExitsVersion,
  loadMtrExits,
  resolveWalkLegMtrExits,
  subscribeMtrExits,
} from "./mtrExits";
import {
  WalkRouteResult,
  fetchWalkRoute,
  getCachedWalkRoute,
  getWalkCacheKey,
} from "./walkRouter";

export interface ScheduleSummary {
  itineraryId: string;
  start: string;
  end: string;
  totalMin: number;
  isEstimated?: boolean;
}

interface SearchDetailSheetProps {
  itinerary: SearchItinerary;
  legOptions?: SearchTransitLeg[][];
  startLocation: Location;
  endLocation: Location;
  startLabel: string;
  endLabel: string;
  baseTimestamp?: number;
  targetArriveMs?: number;
  hideHeader?: boolean;
  isStartCurrentLocation?: boolean;
  leaveTimeMode?: LeaveTimeMode;
  onScheduleChange?: (summary: ScheduleSummary) => void;
}

const SearchDetailSheet = ({
  itinerary,
  legOptions,
  startLocation,
  endLocation,
  startLabel,
  endLabel,
  baseTimestamp,
  targetArriveMs,
  hideHeader = false,
  isStartCurrentLocation = true,
  leaveTimeMode = "now",
  onScheduleChange,
}: SearchDetailSheetProps) => {
  const {
    db: { routeList, stopList, holidays, serviceDayMap },
  } = useContext(DbContext);
  const { openUrl } = useContext(AppContext);
  const { t } = useTranslation();
  const language = useLanguage();
  const mtrFaresVersion = useSyncExternalStore(
    subscribeMtrFares,
    getMtrFaresVersion
  );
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
  const [expandedLegs, setExpandedLegs] = useState<Record<string, boolean>>({});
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
  const isEffectiveNow = isEffectiveNowMode(
    leaveTimeMode,
    baseTimestamp ?? anchorNowMs,
    anchorNowMs
  );

  // Build cumulative clock schedule aligned to the earliest catchable live ETA
  // (>= arrival time at each stop) in forward mode, or the latest departure
  // arriving by targetArriveMs in arrive-by mode. Fall back to published
  // scheduled times (exact at terminus, estimated via stop offset mid-route).
  const legTimes = useMemo(() => {
    const getWalkDur = (legIdx: number, leg: SearchWalkLeg) => {
      if (leg.isMtrTransfer) return leg.estMin;
      const { from, to } = getWalkEndpoints(legIdx, leg);
      const key = getWalkCacheKey(from, to);
      return (
        routedWalks[key]?.durationMin ??
        getCachedWalkRoute(from, to)?.durationMin ??
        leg.estMin
      );
    };

    const getTransitIdxAt = (idx: number) => {
      let c = 0;
      for (let k = 0; k < idx; k++) {
        if (itinerary.legs[k].type === "transit") c++;
      }
      return c;
    };

    if (leaveTimeMode === "arrive" && targetArriveMs !== undefined) {
      const picked: Array<{
        startMs: number;
        endMs: number;
        missedConnection: boolean;
        earliestMissedEtaMs: number | null;
        isScheduledTerminus: boolean;
        isEstScheduled: boolean;
        isUnknown: boolean;
      }> = new Array(itinerary.legs.length);

      let backCursor = targetArriveMs;
      for (let i = itinerary.legs.length - 1; i >= 0; i--) {
        const leg = itinerary.legs[i];
        if (leg.type === "walk") {
          const dur = getWalkDur(i, leg);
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

        const tIdx = getTransitIdxAt(i);
        const alts = legOptions?.[tIdx];
        const candidates = alts && alts.length > 0 ? alts : [leg];
        const loadedLists = candidates
          .map((c) => legEtaLists[c.key])
          .filter((arr): arr is number[] => Array.isArray(arr));
        const allLoaded = loadedLists.length === candidates.length;
        const hasEmptyLiveCandidate = loadedLists.some(
          (arr) => arr.length === 0
        );
        const allLiveMs = loadedLists.flat();

        const latestAlightMs =
          i < itinerary.legs.length - 1 ? backCursor - 60000 : backCursor;
        const latestBoardMs = latestAlightMs - leg.estRideMin * 60000;
        const catchableMs = allLiveMs.filter(
          (ms) => !isBeforeMinute(latestBoardMs, ms)
        );
        const bestLiveMs =
          catchableMs.length > 0 ? Math.max(...catchableMs) : null;
        const latestLiveMs =
          allLiveMs.length > 0 ? Math.max(...allLiveMs) : null;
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
            if (
              cLive &&
              cLive.length > 0 &&
              Math.max(...cLive) >= latestBoardMs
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
      return itinerary.legs.map((leg, i) => {
        const p = picked[i];
        const rawStartMs = fwdCursor;
        if (leg.type === "walk") {
          const dur = getWalkDur(i, leg);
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
    }

    let cursor = baseTimestamp ?? anchorNowMs;
    let tIdx = 0;
    let hasUnknownBoard = false;
    let hasEstScheduledChain = false;
    return itinerary.legs.map((leg, i) => {
      const rawStartMs = cursor;
      if (leg.type === "walk") {
        const start = new Date(cursor);
        const dur = getWalkDur(i, leg);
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
      const latestLiveMs =
        allLiveMs.length > 0 ? Math.max(...allLiveMs) : null;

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
          isEstScheduled ||
          isUnknown ||
          hasEstScheduledChain ||
          hasUnknownBoard,
        isScheduled: isScheduled && scheduledIsTerminus,
        isEstScheduled,
        isUnknown,
        start: formatClockTime(start),
        end: formatClockTime(end),
      };
    });
  }, [
    itinerary.legs,
    legOptions,
    baseTimestamp,
    targetArriveMs,
    leaveTimeMode,
    anchorNowMs,
    routedWalks,
    getWalkEndpoints,
    legEtaLists,
    routeList,
    stopList,
    holidays,
    serviceDayMap,
  ]);

  const fareText = useMemo(() => {
    void mtrFaresVersion;
    return formatFare(getItineraryTotalFare(itinerary));
  }, [itinerary, mtrFaresVersion]);
  const firstTime = legTimes[0]?.start ?? "";
  const lastTime = legTimes[legTimes.length - 1]?.end ?? "";
  const hasEstimatedTime = legTimes.some((lt) => lt.isEstimated);
  const hasScheduledTime = legTimes.some((lt) => lt.isScheduled);
  const hasEstScheduledTime = legTimes.some((lt) => lt.isEstScheduled);
  const hasUnknownTime = legTimes.some((lt) => lt.isUnknown);
  const totalScheduleMin =
    legTimes.length > 0
      ? Math.max(
          1,
          Math.round(
            (legTimes[legTimes.length - 1].endMs - legTimes[0].startMs) / 60000
          )
        )
      : itinerary.estTotalMin;

  useEffect(() => {
    if (!onScheduleChange || !firstTime || !lastTime) return;
    onScheduleChange({
      itineraryId: itinerary.id,
      start: firstTime,
      end: lastTime,
      totalMin: totalScheduleMin,
      isEstimated: hasEstimatedTime,
    });
  }, [
    onScheduleChange,
    itinerary.id,
    firstTime,
    lastTime,
    totalScheduleMin,
    hasEstimatedTime,
  ]);

  const googleUrl = `https://www.google.com/maps/dir/?api=1&origin=${startLocation.lat},${startLocation.lng}&destination=${endLocation.lat},${endLocation.lng}&travelmode=transit`;
  const appleUrl = `https://maps.apple.com/?saddr=${startLocation.lat},${startLocation.lng}&daddr=${endLocation.lat},${endLocation.lng}&dirflg=r`;

  return (
    <Box sx={rootSx}>
      {/* Summary header */}
      {!hideHeader && (
        <Box sx={headerSx}>
          <Box sx={headerTopSx}>
            <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
              <Typography component="h2" sx={bigDurationSx}>
                {totalScheduleMin} {t("分鐘")}
              </Typography>
              <Typography component="span" sx={spanSx}>
                {hasEstimatedTime ? "~" : ""}
                {firstTime} – {lastTime}
              </Typography>
            </Box>
            {fareText && (
              <Typography component="span" sx={headerFareSx}>
                {fareText}
              </Typography>
            )}
          </Box>
          <RouteBadgeChain legs={itinerary.legs} legOptions={legOptions} />
        </Box>
      )}

      {(hasEstimatedTime || hasScheduledTime) && (
        <Box sx={estimatedBannerSx}>
          <WarningIcon sx={{ fontSize: 15, flexShrink: 0 }} />
          <span>
            {hasUnknownTime
              ? hasScheduledTime || hasEstScheduledTime
                ? t("時間為估算值，部分班次未有預報及未計入候車時間")
                : t("時間為估算值，未有即時預報及未計入候車時間")
              : hasEstScheduledTime
                ? t("部分班次為預計時間（已按時間表估算候車，非即時預報）")
                : t("部分班次為預定時間（非即時預報）")}
          </span>
        </Box>
      )}

      {/* Step timeline */}
      <Box sx={timelineSx}>
        {(() => {
          let transitIdx = 0;
          return itinerary.legs.map((leg, idx) => {
            const times = legTimes[idx];
            if (leg.type === "walk") {
              const isFirst = idx === 0;
              const isLast = idx === itinerary.legs.length - 1;
              const routed = leg.isMtrTransfer
                ? undefined
                : (() => {
                    const { from, to } = getWalkEndpoints(idx, leg);
                    return routedWalks[getWalkCacheKey(from, to)];
                  })();
              const displayMin = routed ? routed.durationMin : leg.estMin;
              const displayMeters = routed
                ? routed.distanceMeters
                : leg.distanceMeters;
              const showMeters = displayMeters > 0;
              const walkDetail = (
                <Box
                  sx={{
                    ...walkInfoSx,
                    color: leg.warn ? "#b45309" : "text.secondary",
                  }}
                >
                  <WalkIcon sx={{ fontSize: 15 }} />
                  <span>
                    {t("步行約")} {displayMin} {t("分鐘")}
                    {showMeters ? `（${displayMeters}m）` : ""}
                    {leg.warn && !routed ? ` · ${t("直線距離較長")}` : ""}
                  </span>
                </Box>
              );

              if (isLast) {
                return (
                  <Box key={`walk-${idx}`}>
                    {/* Walking segment after the last transit stop */}
                    {leg.distanceMeters > 0 && (
                      <Box sx={stepRowSx}>
                        <Box />
                        <Box sx={spineColSx}>
                          <Box
                            sx={{
                              ...dottedLineSx,
                              minHeight: 24,
                              mt: 0,
                              mb: "-3px",
                            }}
                          />
                        </Box>
                        <Box sx={{ pb: 1.5, minWidth: 0 }}>{walkDetail}</Box>
                      </Box>
                    )}
                    {/* Final destination pin */}
                    <Box sx={stepRowSx}>
                      <Typography component="span" sx={timeGutterSx}>
                        {times.isEstimated ? "~" : ""}
                        {times.end}
                      </Typography>
                      <Box sx={spineColSx}>
                        <PlaceIcon
                          sx={{
                            fontSize: 18,
                            color: "#ea4335",
                            mt: "1px",
                            position: "relative",
                            zIndex: 1,
                          }}
                        />
                      </Box>
                      <Box sx={{ pb: 1, minWidth: 0 }}>
                        <Typography sx={stopTitleSx}>
                          {formatDisplayName(endLabel)}
                        </Typography>
                      </Box>
                    </Box>
                  </Box>
                );
              }

              const prevLeg = itinerary.legs[idx - 1];
              const nextLeg = itinerary.legs[idx + 1];
              const isMtrToMtr =
                prevLeg?.type === "transit" &&
                nextLeg?.type === "transit" &&
                prevLeg.co === "mtr" &&
                nextLeg.co === "mtr";
              const isCrossModeMtr =
                prevLeg?.type === "transit" &&
                nextLeg?.type === "transit" &&
                (prevLeg.co === "mtr") !== (nextLeg.co === "mtr");
              const isInStationTransfer =
                !isCrossModeMtr &&
                (isMtrToMtr
                  ? leg.distanceMeters < 200
                  : displayMeters < 100);
              const title = isFirst
                ? formatDisplayName(startLabel)
                : isInStationTransfer
                  ? t("站內轉乘")
                  : t("步行至下一站");

              const nextTimes = legTimes[idx + 1];
              const hasWaitStep = Boolean(nextTimes && nextTimes.waitMin >= 1);

              return (
                <Box key={`walk-${idx}`}>
                  <Box sx={stepRowSx}>
                    <Typography component="span" sx={timeGutterSx}>
                      {times.isEstimated || (isFirst && hasEstimatedTime)
                        ? "~"
                        : ""}
                      {times.start}
                    </Typography>
                    <Box sx={spineColSx}>
                      <Box sx={walkDotSx(isFirst, isStartCurrentLocation)} />
                      <Box sx={dottedLineSx} />
                    </Box>
                    <Box sx={{ pb: hasWaitStep ? 2 : 2.5, minWidth: 0 }}>
                      <Typography sx={stopTitleSx}>{title}</Typography>
                      {walkDetail}
                      {((nextTimes?.missedConnection &&
                        nextTimes.earliestMissedEtaMs !== null) ||
                        (isFirst &&
                          leaveTimeMode === "arrive" &&
                          isEffectiveNow &&
                          times.startMs < anchorNowMs - 60000)) && (
                        <Box
                          sx={{
                            ...walkInfoSx,
                            color: (theme) =>
                              theme.palette.mode === "dark"
                                ? "#fca5a5"
                                : "#b91c1c",
                            fontWeight: 600,
                          }}
                        >
                          <WarningIcon sx={{ fontSize: 14, flexShrink: 0 }} />
                          <span>
                            {nextTimes?.missedConnection &&
                            nextTimes.earliestMissedEtaMs !== null
                              ? `${t("未能按時到達")} — ${t("最早即時預報")} ${formatClockTime(
                                  new Date(nextTimes.earliestMissedEtaMs)
                                )}（${t("須於")} ${nextTimes.start}${t("前上車")}）`
                              : `${t("未能按時到達")}（${t("出發時間已過")}）`}
                          </span>
                        </Box>
                      )}
                    </Box>
                  </Box>
                  {hasWaitStep &&
                    (() => {
                      const isLongWait =
                        nextTimes.waitMin >= LONG_WAIT_WARN_MIN;
                      return (
                        <Box sx={stepRowSx}>
                          <Typography component="span" sx={timeGutterSx}>
                            {times.isEstimated ? "~" : ""}
                            {formatClockTime(new Date(nextTimes.rawStartMs))}
                          </Typography>
                          <Box sx={spineColSx}>
                            <Box sx={walkDotSx(false, false)} />
                            <Box sx={dottedLineSx} />
                          </Box>
                          <Box sx={{ pb: 2.5, minWidth: 0 }}>
                            <Typography sx={stopTitleSx}>
                              {t("候車")}
                            </Typography>
                            <Box
                              sx={{
                                ...walkInfoSx,
                                ...(isLongWait
                                  ? {
                                      color: (theme) =>
                                        theme.palette.mode === "dark"
                                          ? "#fbbf24"
                                          : "#b45309",
                                      fontWeight: 600,
                                    }
                                  : {}),
                              }}
                            >
                              {isLongWait ? (
                                <WarningIcon
                                  sx={{ fontSize: 14, flexShrink: 0 }}
                                />
                              ) : (
                                <ScheduleIcon sx={{ fontSize: 14 }} />
                              )}
                              <span>
                                {t(isLongWait ? "候車較長" : "候車約")}{" "}
                                {formatDuration(nextTimes.waitMin, language)}
                              </span>
                            </Box>
                          </Box>
                        </Box>
                      );
                    })()}
                </Box>
              );
            }

            const currentTransitIdx = transitIdx++;
            const groupAlts = legOptions?.[currentTransitIdx];
            const altLegs =
              groupAlts && groupAlts.length > 0 ? groupAlts : [leg];
            const isGrouped = altLegs.length > 1;
            const displayLeg = altLegs[0];

            const route = routeList[displayLeg.routeId];
            if (!route) return null;
            const stops = getRouteStopsForCompany(route.stops, displayLeg.co);
            const onSeq = displayLeg.on;
            const offSeq = displayLeg.off;
            const intermediateIds = stops.slice(onSeq + 1, offSeq);
            const onStopId = stops[onSeq];
            const offStopId = stops[offSeq];
            const onName = formatDisplayName(
              stopList[onStopId]?.name[language] ?? ""
            );
            const offName = formatDisplayName(
              stopList[offStopId]?.name[language] ?? ""
            );
            const companies = (route.co ?? [displayLeg.co]) as Company[];
            const lineColor = getReadableLineColor(
              companies,
              displayLeg.route,
              getLineColor(companies, displayLeg.route)
            );
            const isOpen = !!expandedLegs[leg.key];

            const boardExit =
              displayLeg.co === "mtr"
                ? walkLegExits.get(idx - 1)?.toExit
                : undefined;
            const alightExit =
              displayLeg.co === "mtr"
                ? walkLegExits.get(idx + 1)?.fromExit
                : undefined;
            const renderExitBadge = (exit: MtrExitInfo) => (
              <Box
                component="span"
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 0.35,
                  px: 0.65,
                  py: 0.15,
                  borderRadius: "4px",
                  backgroundColor: "#facc15",
                  color: "#111827",
                  border: "1px solid #111827",
                  fontSize: "0.7rem",
                  fontWeight: 700,
                  lineHeight: 1.2,
                  whiteSpace: "nowrap",
                  verticalAlign: "middle",
                  flexShrink: 0,
                }}
              >
                <span>
                  {language === "zh"
                    ? `${exit.exit} 出口`
                    : `Exit ${exit.exit}`}
                </span>
                {exit.barrierFree && (
                  <AccessibleIcon sx={{ fontSize: 12, color: "#111827" }} />
                )}
              </Box>
            );

            return (
              <Box key={leg.key}>
                <Box sx={stepRowSx}>
                  <Typography
                    component="span"
                    sx={{
                      ...timeGutterSx,
                      fontWeight: times.isEstimated ? 500 : 600,
                      color: times.isEstimated
                        ? "text.secondary"
                        : "text.primary",
                    }}
                  >
                    {times.isEstimated ? "~" : ""}
                    {times.start}
                  </Typography>
                  <Box sx={spineColSx}>
                    <Box sx={transitDotSx(lineColor)} />
                    <Box sx={{ ...solidLineSx, backgroundColor: lineColor }} />
                  </Box>
                  <Box sx={{ pb: 1.5, minWidth: 0 }}>
                    <Box sx={stopHeaderSx}>
                      <Box
                        sx={{
                          display: "inline-flex",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 0.75,
                          minWidth: 0,
                        }}
                      >
                        <Typography sx={stopTitleSx}>{onName}</Typography>
                        {boardExit && renderExitBadge(boardExit)}
                      </Box>
                      {!isGrouped && (
                        <Link
                          component={RouterLink}
                          to={`/${language}/route/${leg.routeId.toLowerCase()}/${onStopId},${onSeq}`}
                          underline="none"
                          sx={detailLinkSx}
                        >
                          {t("詳情")} ›
                        </Link>
                      )}
                    </Box>

                    {isGrouped ? (
                      <Box
                        sx={{
                          mt: 0.75,
                          display: "flex",
                          flexDirection: "column",
                          gap: 0.65,
                        }}
                      >
                        {altLegs.map((altLeg) => {
                          const altRoute = routeList[altLeg.routeId];
                          if (!altRoute) return null;
                          const altStops = getRouteStopsForCompany(
                            altRoute.stops,
                            altLeg.co
                          );
                          const altOnSeq = altLeg.on;
                          const altOnStopId = altStops[altOnSeq];
                          const altCos = (altRoute.co ?? [
                            altLeg.co,
                          ]) as Company[];
                          const altColor = getReadableLineColor(
                            altCos,
                            altLeg.route,
                            getLineColor(altCos, altLeg.route)
                          );
                          return (
                            <Box
                              key={altLeg.key}
                              sx={{
                                display: "flex",
                                alignItems: "flex-start",
                                justifyContent: "space-between",
                                gap: 1,
                              }}
                            >
                              <Box sx={{ minWidth: 0, flex: 1 }}>
                                <Box
                                  sx={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 0.75,
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <Box
                                    component="span"
                                    sx={{
                                      ...badgeSx,
                                      backgroundColor: altColor,
                                      color: getBadgeTextColor(altColor),
                                    }}
                                  >
                                    {altLeg.co === "mtr"
                                      ? t(altLeg.route)
                                      : altLeg.route}
                                  </Box>
                                  <Typography
                                    component="span"
                                    sx={{
                                      fontSize: "0.78rem",
                                      fontWeight: 500,
                                      color: "text.primary",
                                    }}
                                  >
                                    {t("往")}{" "}
                                    {formatDisplayName(altRoute.dest[language])}
                                  </Typography>
                                  {(() => {
                                    const altDisplayFare = getDisplayLegFare(
                                      itinerary.legs,
                                      idx,
                                      altLeg
                                    );
                                    return (
                                      altDisplayFare !== null && (
                                        <Typography
                                          component="span"
                                          sx={{
                                            ...metaSx,
                                            fontWeight: 500,
                                            fontVariantNumeric: "tabular-nums",
                                          }}
                                        >
                                          {formatFare(altDisplayFare)}
                                        </Typography>
                                      )
                                    );
                                  })()}
                                </Box>
                                <Box sx={{ mt: 0.25 }}>
                                  <LegLiveEtas
                                    legKey={altLeg.key}
                                    routeId={altLeg.routeId}
                                    seq={altOnSeq}
                                    leaveTimeMode={leaveTimeMode}
                                    itineraryDepartMs={baseTimestamp}
                                    targetDepartMs={times.rawStartMs}
                                    isTransfer={currentTransitIdx > 0}
                                    onEtaList={handleLegEtas}
                                    inline={true}
                                    freq={
                                      altLeg.co === "mtr" ? null : altRoute.freq
                                    }
                                    isTerminus={altOnSeq === 0}
                                    stopOffsetMin={
                                      altLeg.co === "mtr"
                                        ? 0
                                        : estimateStopOffsetMin(
                                            altLeg.co,
                                            altRoute,
                                            stopList,
                                            altStops,
                                            altOnSeq
                                          )
                                    }
                                  />
                                  {altLeg.co === "mtr" && (
                                    <Box sx={{ mt: 0.25 }}>
                                      <Link
                                        component="button"
                                        type="button"
                                        onClick={() =>
                                          openUrl(
                                            getMtrJourneyPlannerUrl(
                                              altLeg.route,
                                              altOnStopId,
                                              altStops[altLeg.off],
                                              stopList[altOnStopId]?.name[
                                                language
                                              ] ?? onName,
                                              stopList[altStops[altLeg.off]]
                                                ?.name[language] ?? offName,
                                              language
                                            )
                                          )
                                        }
                                        underline="none"
                                        sx={compareLinkSx}
                                      >
                                        {t("查看港鐵尾班車 / 行程指南")}
                                        <OpenInNewIcon sx={{ fontSize: 12 }} />
                                      </Link>
                                    </Box>
                                  )}
                                </Box>
                              </Box>
                              <Link
                                component={RouterLink}
                                to={`/${language}/route/${altLeg.routeId.toLowerCase()}/${altOnStopId},${altOnSeq}`}
                                underline="none"
                                sx={detailLinkSx}
                              >
                                {t("詳情")} ›
                              </Link>
                            </Box>
                          );
                        })}
                      </Box>
                    ) : (
                      <Box
                        sx={{
                          mt: 0.75,
                          display: "flex",
                          flexDirection: "column",
                          gap: 0.4,
                        }}
                      >
                        <Box
                          sx={{
                            display: "flex",
                            alignItems: "center",
                            gap: 1,
                            flexWrap: "wrap",
                          }}
                        >
                          <Box
                            component="span"
                            sx={{
                              ...badgeSx,
                              backgroundColor: lineColor,
                              color: getBadgeTextColor(lineColor),
                            }}
                          >
                            {leg.co === "mtr" ? t(leg.route) : leg.route}
                          </Box>
                          <Typography
                            component="span"
                            sx={{ fontSize: "0.8rem", fontWeight: 500 }}
                          >
                            {t("往")} {formatDisplayName(route.dest[language])}
                          </Typography>
                        </Box>
                        <Typography component="span" sx={metaSx}>
                          {companies.map((c) => t(c)).join("+")}
                          {(() => {
                            const displayFare = getDisplayLegFare(
                              itinerary.legs,
                              idx,
                              leg
                            );
                            return displayFare !== null
                              ? ` · ${formatFare(displayFare)}`
                              : "";
                          })()}
                        </Typography>
                        <LegLiveEtas
                          legKey={leg.key}
                          routeId={leg.routeId}
                          seq={onSeq}
                          leaveTimeMode={leaveTimeMode}
                          itineraryDepartMs={baseTimestamp}
                          targetDepartMs={times.rawStartMs}
                          isTransfer={currentTransitIdx > 0}
                          onEtaList={handleLegEtas}
                          freq={leg.co === "mtr" ? null : route.freq}
                          isTerminus={onSeq === 0}
                          stopOffsetMin={
                            leg.co === "mtr"
                              ? 0
                              : estimateStopOffsetMin(
                                  leg.co,
                                  route,
                                  stopList,
                                  stops,
                                  onSeq
                                )
                          }
                        />
                        {leg.co === "mtr" && (
                          <Box sx={{ mt: 0.25 }}>
                            <Link
                              component="button"
                              type="button"
                              onClick={() =>
                                openUrl(
                                  getMtrJourneyPlannerUrl(
                                    leg.route,
                                    onStopId,
                                    offStopId,
                                    stopList[onStopId]?.name[language] ??
                                      onName,
                                    stopList[offStopId]?.name[language] ??
                                      offName,
                                    language
                                  )
                                )
                              }
                              underline="none"
                              sx={compareLinkSx}
                            >
                              {t("查看港鐵尾班車 / 行程指南")}
                              <OpenInNewIcon sx={{ fontSize: 12 }} />
                            </Link>
                          </Box>
                        )}
                      </Box>
                    )}

                    {intermediateIds.length > 0 ? (
                      <Box sx={{ mt: 0.75 }}>
                        <ButtonBase
                          onClick={() =>
                            setExpandedLegs((prev) => ({
                              ...prev,
                              [leg.key]: !prev[leg.key],
                            }))
                          }
                          sx={stopsToggleSx}
                        >
                          <span>
                            {t("乘搭")} {offSeq - onSeq} {t("個站")}（
                            {displayLeg.estRideMin} {t("分鐘")}）
                          </span>
                          {isOpen ? (
                            <ArrowUpIcon sx={{ fontSize: 16 }} />
                          ) : (
                            <ArrowDownIcon sx={{ fontSize: 16 }} />
                          )}
                        </ButtonBase>
                        {isOpen && (
                          <Box component="ul" sx={stopsListSx}>
                            {intermediateIds.map((sid, sIdx) => (
                              <Box component="li" key={`${sid}-${sIdx}`}>
                                {formatDisplayName(
                                  stopList[sid]?.name[language] ?? sid
                                )}
                              </Box>
                            ))}
                          </Box>
                        )}
                      </Box>
                    ) : (
                      <Typography sx={{ ...metaSx, mt: 0.75 }}>
                        {t("乘搭")} {Math.max(1, offSeq - onSeq)} {t("個站")}（
                        {displayLeg.estRideMin} {t("分鐘")}）
                      </Typography>
                    )}
                  </Box>
                </Box>

                {/* Alighting stop row */}
                <Box sx={stepRowSx}>
                  <Typography component="span" sx={timeGutterSx}>
                    {times.isEstimated ? "~" : ""}
                    {times.end}
                  </Typography>
                  <Box sx={spineColSx}>
                    <Box sx={transitDotSx(lineColor)} />
                    <Box
                      sx={(() => {
                        const nextLeg = itinerary.legs[idx + 1];
                        return nextLeg &&
                          nextLeg.type === "walk" &&
                          idx + 1 === itinerary.legs.length - 1 &&
                          nextLeg.distanceMeters > 0
                          ? { ...dottedLineSx, mb: 0 }
                          : dottedLineSx;
                      })()}
                    />
                  </Box>
                  <Box
                    sx={{
                      pb: 1.5,
                      display: "inline-flex",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 0.75,
                      minWidth: 0,
                    }}
                  >
                    <Typography sx={stopTitleSx}>{offName}</Typography>
                    {alightExit && renderExitBadge(alightExit)}
                  </Box>
                </Box>
              </Box>
            );
          });
        })()}

        {/* Quiet external maps comparison footer */}
        <Box sx={compareFooterSx}>
          <Typography component="span" sx={metaSx}>
            {t("比較其他地圖規劃")}
          </Typography>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
            <Link
              component="button"
              type="button"
              onClick={() => openUrl(googleUrl)}
              underline="none"
              sx={compareLinkSx}
            >
              Google Maps
              <OpenInNewIcon sx={{ fontSize: 13 }} />
            </Link>
            <Link
              component="button"
              type="button"
              onClick={() => openUrl(appleUrl)}
              underline="none"
              sx={compareLinkSx}
            >
              Apple Maps
              <OpenInNewIcon sx={{ fontSize: 13 }} />
            </Link>
          </Box>
        </Box>
      </Box>
    </Box>
  );
};

const TRANSFER_ETA_LEAD_MS = 10 * 60 * 1000;

const LegLiveEtas = ({
  legKey,
  routeId,
  seq,
  leaveTimeMode = "now",
  itineraryDepartMs,
  targetDepartMs,
  isTransfer = false,
  onEtaList,
  inline = false,
  freq,
  isTerminus = false,
  stopOffsetMin = 0,
}: {
  legKey: string;
  routeId: string;
  seq: number;
  leaveTimeMode?: LeaveTimeMode;
  itineraryDepartMs?: number;
  targetDepartMs?: number;
  isTransfer?: boolean;
  onEtaList?: (legKey: string, etaList: number[]) => void;
  inline?: boolean;
  freq?: Freq | null;
  isTerminus?: boolean;
  stopOffsetMin?: number;
}) => {
  const { t } = useTranslation();
  const {
    db: { holidays, serviceDayMap },
  } = useContext(DbContext);
  const language = useLanguage();
  const onlineStatus = useOnline();
  const isOnline = onlineStatus === "online";
  const isNowMode = leaveTimeMode === "now";
  const [nowMs, setNowMs] = useState(() => Date.now());
  const departMs = targetDepartMs ?? nowMs;
  const nearEnough = isNearEnoughForLiveEta(
    leaveTimeMode,
    itineraryDepartMs ?? departMs,
    nowMs
  );
  const disabled = !isOnline || !nearEnough;

  useEffect(() => {
    if (disabled) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, [disabled]);

  const etas = useEtas(`${routeId.toUpperCase()}/${seq}`, disabled);

  const scheduledTimes = useMemo(
    () =>
      getScheduledDepartures(
        freq,
        departMs,
        holidays,
        serviceDayMap,
        3,
        stopOffsetMin
      ).map((ms) => `${isTerminus ? "" : "~"}${formatClockTime(new Date(ms))}`),
    [freq, departMs, holidays, serviceDayMap, isTerminus, stopOffsetMin]
  );

  const renderScheduledLine = () => {
    if (scheduledTimes.length === 0) return null;
    return (
      <Typography
        component={inline ? "span" : "div"}
        sx={{
          fontSize: "0.75rem",
          color: "text.secondary",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {t(isTerminus ? "預定班次" : "預計班次")} {scheduledTimes.join(" · ")}
      </Typography>
    );
  };

  const allFutureMs = useMemo(() => {
    if (!etas) return [];
    return etas
      .filter((e) => e.eta)
      .map((e) => new Date(e.eta).getTime())
      .filter((ms) => Number.isFinite(ms) && ms >= nowMs)
      .sort((a, b) => a - b);
  }, [etas, nowMs]);

  const validMs = useMemo(() => {
    if (!etas) return [];
    const floorMs = isTransfer
      ? Math.max(nowMs, departMs - TRANSFER_ETA_LEAD_MS)
      : isNowMode || leaveTimeMode === "arrive"
        ? nowMs
        : Math.max(nowMs, departMs);
    const filtered = etas
      .filter((e) => e.eta)
      .map((e) => ({ co: e.co, etaMs: new Date(e.eta).getTime() }))
      .filter(({ etaMs }) => Number.isFinite(etaMs) && etaMs >= floorMs)
      .sort((a, b) => a.etaMs - b.etaMs);
    // Reserve space for catchable ETAs (>= departMs) so earlier uncatchable
    // arrivals do not crowd out the earliest bus/train you can actually catch.
    const before = filtered.filter((e) => isBeforeMinute(e.etaMs, departMs));
    const catchable = filtered.filter((e) => !isBeforeMinute(e.etaMs, departMs));
    if (catchable.length === 0) {
      return before.slice(-2);
    }
    const maxBefore = Math.max(0, 3 - Math.min(2, catchable.length));
    return before.slice(maxBefore === 0 ? before.length : -maxBefore).concat(catchable).slice(0, 3);
  }, [etas, isTransfer, isNowMode, leaveTimeMode, nowMs, departMs]);

  useEffect(() => {
    if (disabled || etas === null) return;
    onEtaList?.(legKey, allFutureMs);
  }, [disabled, etas, legKey, allFutureMs, onEtaList]);

  if (!nearEnough) return renderScheduledLine();
  if (!isOnline) {
    return (
      <Typography component="span" sx={metaSx}>
        {t("離線")}
      </Typography>
    );
  }
  if (etas === null) return null;

  if (validMs.length === 0) {
    // If live ETAs exist earlier than the transfer window, show the last ETA calmly
    // instead of a misleading "no current ETA / out of schedule" warning.
    if (allFutureMs.length > 0) {
      const lastEtaMs = allFutureMs[allFutureMs.length - 1];
      const continuationMs = getContinuationSchedule(
        freq,
        lastEtaMs,
        departMs,
        holidays,
        serviceDayMap,
        stopOffsetMin
      );
      if (continuationMs !== null) {
        return renderScheduledLine();
      }
      // Never infer "last bus/train" purely from the last returned live ETA
      // without an explicit indication from the operator API.
      return null;
    }

    const remark =
      etas.length > 0 && etas.every((e) => !e.eta)
        ? etas[0].remark[language] || ""
        : "";
    if (!isNowMode && !isSameNightWindow(departMs, nowMs)) {
      if (!remark || isLastBusPassedRemark(remark)) {
        return renderScheduledLine();
      }
    }
    if (!remark && scheduledTimes.length > 0 && isTerminus) {
      return renderScheduledLine();
    }
    return (
      <Box
        component={inline ? "span" : "div"}
        sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}
      >
        <Box
          component="span"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            gap: "4px",
            fontSize: "0.75rem",
            fontWeight: 600,
            color: (theme) =>
              theme.palette.mode === "dark" ? "#fbbf24" : "#b45309",
          }}
        >
          <WarningIcon sx={{ fontSize: 14, flexShrink: 0 }} />
          <span>
            {remark
              ? remark
              : inline
                ? t("暫無即時預報")
                : t("暫無即時預報（可能已過服務時間或暫停）")}
          </span>
        </Box>
        {!remark && renderScheduledLine()}
      </Box>
    );
  }

  return (
    <Typography
      component={inline ? "span" : "div"}
      sx={{ fontSize: "0.78rem", fontVariantNumeric: "tabular-nums" }}
    >
      <Box component="span" sx={{ color: "text.secondary" }}>
        {t("即時預報")}{" "}
      </Box>
      {(() => {
        const useExact =
          isTransfer || shouldUseExactEtaFormat(leaveTimeMode, departMs, nowMs);
        const firstCatchableIdx = validMs.findIndex(
          (e) => !isBeforeMinute(e.etaMs, departMs)
        );
        return validMs.map((e, idx) => {
          const clock = formatClockTime(new Date(e.etaMs));
          const text = useExact
            ? clock
            : `${formatEtaDisplay(e.etaMs, nowMs, t, false, language)} (${clock})`;
          const beforeArrival = isBeforeMinute(e.etaMs, departMs);
          const isPrimary = idx === firstCatchableIdx;
          return (
            <Box component="span" key={`${e.co}-${e.etaMs}-${idx}`}>
              {idx > 0 && (
                <Box component="span" sx={{ color: "text.secondary" }}>
                  {" · "}
                </Box>
              )}
              <Box
                component="span"
                sx={{
                  fontWeight: isPrimary ? 700 : 400,
                  color: (theme) =>
                    isPrimary
                      ? theme.palette.warning.main
                      : beforeArrival
                        ? theme.palette.text.secondary
                        : theme.palette.text.primary,
                  opacity: isPrimary ? 1 : beforeArrival ? 0.65 : 0.85,
                  textDecoration: beforeArrival ? "line-through" : "none",
                }}
              >
                {text}
              </Box>
            </Box>
          );
        });
      })()}
    </Typography>
  );
};

export default SearchDetailSheet;

const rootSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
};

const headerSx: SxProps<Theme> = {
  px: 2,
  pt: 0.5,
  pb: 1.5,
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) => (t.palette.mode === "dark" ? grey[900] : grey[200]),
  display: "flex",
  flexDirection: "column",
  gap: 1,
};

const headerTopSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: 1,
};

const bigDurationSx: SxProps<Theme> = {
  fontSize: "1.45rem",
  fontWeight: 700,
  lineHeight: 1.2,
  fontVariantNumeric: "tabular-nums",
};

const headerFareSx: SxProps<Theme> = {
  fontSize: "0.9rem",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
};

const spanSx: SxProps<Theme> = {
  fontSize: "0.78rem",
  color: "text.secondary",
  fontVariantNumeric: "tabular-nums",
};

const estimatedBannerSx: SxProps<Theme> = {
  mx: 2,
  mt: 1.5,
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

const timelineSx: SxProps<Theme> = {
  px: 2,
  py: 2,
};

const stepRowSx: SxProps<Theme> = {
  display: "grid",
  gridTemplateColumns: "48px 22px 1fr",
  columnGap: "8px",
};

const timeGutterSx: SxProps<Theme> = {
  fontSize: "0.75rem",
  textAlign: "right",
  whiteSpace: "nowrap",
  color: "text.secondary",
  fontVariantNumeric: "tabular-nums",
  pt: "2px",
};

const spineColSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
};

const walkDotSx = (
  isFirst: boolean,
  isCurrentLocation: boolean
): SxProps<Theme> => {
  const originColor = isCurrentLocation ? "#1a73e8" : "#1e8e3e";
  return {
    width: 10,
    height: 10,
    borderRadius: "50%",
    mt: "5px",
    flexShrink: 0,
    position: "relative",
    zIndex: 1,
    backgroundColor: isFirst ? originColor : "background.paper",
    border: isFirst ? `2px solid ${originColor}` : "2px solid #757575",
  };
};

const transitDotSx = (color: string): SxProps<Theme> => ({
  width: 12,
  height: 12,
  borderRadius: "50%",
  mt: "4px",
  flexShrink: 0,
  position: "relative",
  zIndex: 1,
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#141414" : "#ffffff"),
  border: `3px solid ${color}`,
});

const solidLineSx: SxProps<Theme> = {
  width: "5px",
  flex: 1,
  minHeight: 48,
  mt: "-4px",
  mb: "-7px",
  position: "relative",
  zIndex: 0,
};

const dottedLineSx: SxProps<Theme> = {
  width: 0,
  flex: 1,
  minHeight: 18,
  mt: "-2px",
  mb: "-6px",
  position: "relative",
  zIndex: 0,
  borderLeft: "2px dotted #9e9e9e",
};

const stopHeaderSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 1,
};

const stopTitleSx: SxProps<Theme> = {
  fontSize: "0.9rem",
  fontWeight: 600,
  lineHeight: 1.35,
  color: "text.primary",
};

const detailLinkSx: SxProps<Theme> = {
  fontSize: "0.78rem",
  fontWeight: 600,
  color: (t) => t.palette.warning.main,
  whiteSpace: "nowrap",
  pt: "2px",
  flexShrink: 0,
};

const badgeSx: SxProps<Theme> = {
  px: "6px",
  py: "2px",
  borderRadius: "4px",
  color: "#ffffff",
  fontSize: "0.75rem",
  fontWeight: 700,
  lineHeight: 1.2,
  whiteSpace: "nowrap",
};

const walkInfoSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "center",
  gap: "4px",
  fontSize: "0.78rem",
  mt: 0.4,
};

const metaSx: SxProps<Theme> = {
  fontSize: "0.75rem",
  color: "text.secondary",
};

const stopsToggleSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  gap: "2px",
  fontSize: "0.78rem",
  fontWeight: 500,
  color: "text.secondary",
  py: "2px",
};

const stopsListSx: SxProps<Theme> = {
  m: 0,
  mt: 0.5,
  pl: 1.5,
  display: "flex",
  flexDirection: "column",
  gap: 0.5,
  fontSize: "0.78rem",
  color: "text.secondary",
  listStyle: "none",
};

const compareFooterSx: SxProps<Theme> = {
  mt: 1.5,
  pt: 1.5,
  borderTopWidth: "1px",
  borderTopStyle: "solid",
  borderTopColor: (t) => (t.palette.mode === "dark" ? grey[900] : grey[200]),
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: 1,
};

const compareLinkSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  gap: "3px",
  fontSize: "0.78rem",
  fontWeight: 600,
  color: (t) => t.palette.warning.main,
  cursor: "pointer",
};

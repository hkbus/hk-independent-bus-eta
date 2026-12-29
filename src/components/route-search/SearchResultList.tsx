import {
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { Box, ButtonBase, SxProps, Theme, Typography } from "@mui/material";
import { WarningAmberRounded as WarningIcon } from "@mui/icons-material";
import {
  getHoverSurface,
  getSelectedRowBg,
  getSelectedRowStrip,
  getSheetBg,
} from "./surfaceTheme";
import { useEtas } from "../../hooks/useEtas";
import useLanguage from "../../hooks/useTranslation";
import useOnline from "../../hooks/useOnline";
import DbContext from "../../context/DbContext";
import {
  estimateStopOffsetMin,
  getScheduledDepartures,
  getScheduledDeparturesBefore,
} from "../../timetable";
import { computeItinerarySchedule } from "./schedule";
import RouteBadgeChain from "./RouteBadgeChain";
import {
  getCachedWalkRoute,
  getWalkCacheVersion,
  subscribeWalkCache,
} from "./walkRouter";
import {
  getItineraryTotalFare,
  getMtrFaresVersion,
  subscribeMtrFares,
} from "./mtrFares";
import {
  LONG_WAIT_WARN_MIN,
  LeaveTimeMode,
  SearchItinerary,
  SearchTransitLeg,
  formatClockTime,
  formatDisplayName,
  formatDuration,
  formatEtaDisplay,
  formatFare,
  getRouteStopsForCompany,
  isBeforeMinute,
  isEffectiveNowMode,
  isLastBusPassedRemark,
  isMtrOffHours,
  isNearEnoughForLiveEta,
  shouldUseExactEtaFormat,
} from "./types";

export interface RawEtaResult {
  allFutureMs: number[];
  hasRemark: boolean;
  remarkText: string;
}

interface SearchResultRowProps {
  itinerary: SearchItinerary;
  group?: SearchItinerary[];
  legOptions?: SearchTransitLeg[][];
  selected: boolean;
  isActive: boolean;
  fetchLiveEta: boolean;
  baseTimestamp?: number;
  targetArriveMs?: number;
  leaveTimeMode?: LeaveTimeMode;
  onSelect: (id: string) => void;
  rawEtaResults: Record<string, RawEtaResult>;
  rawScheduleEtaResults: Record<string, RawEtaResult>;
  etaTimedOut?: boolean;
  liveNowMs?: number;
  onEffectiveDurationChange?: (itineraryId: string, totalMin: number) => void;
  onMissedConnectionChange?: (
    itineraryId: string,
    missed: boolean,
    isFirstLeg?: boolean
  ) => void;
}

interface EtaCheckItem {
  key: string;
  label: string;
  legIdx: number;
  isMtr: boolean;
}

interface EtaCheckResult {
  hasEta: boolean;
  hasAnyFutureEta: boolean;
  etaMsList: number[];
  hasRemark: boolean;
  remarkText: string;
}

export const sameMsList = (a: number[], b: number[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export const BusEtaProbe = ({
  routeKey,
  disabled,
  isLiveWindow,
  isMtr,
  onResult,
  onUnavailable,
  onAvailabilityChange,
  onSettled,
  onFirstEtaChange,
}: {
  routeKey: string;
  disabled: boolean;
  isLiveWindow: boolean;
  isMtr: boolean;
  onResult: (key: string, result: RawEtaResult) => void;
  onUnavailable?: (key: string) => void;
  onAvailabilityChange?: (key: string, hasEta: boolean) => void;
  onSettled?: (key: string) => void;
  onFirstEtaChange?: (key: string, firstEtaMs: number | null) => void;
}) => {
  const etas = useEtas(routeKey, disabled);
  const language = useLanguage();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (disabled) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 15000);
    return () => window.clearInterval(timer);
  }, [disabled]);

  useEffect(() => {
    if (disabled || etas === null) return;
    const nowMs = Date.now();
    const allFutureMs = etas
      .filter((e) => e.eta)
      .map((e) => new Date(e.eta).getTime())
      .filter((ms) => Number.isFinite(ms) && ms >= nowMs)
      .sort((a, b) => a - b);

    const hasAnyFutureEta = allFutureMs.length > 0;
    const remarkText =
      etas.length > 0 && etas.every((e) => !e.eta)
        ? etas[0].remark?.[language] ||
          etas[0].remark?.zh ||
          etas[0].remark?.en ||
          ""
        : "";
    const hasRemark = Boolean(remarkText);

    if (isLiveWindow) {
      onAvailabilityChange?.(routeKey, hasAnyFutureEta);
      // For MTR: empty UP/DOWN from live getSchedule.php means no trains are
      // currently operating on that direction; keep status:0 disruption messages
      // visible instead of silently hiding the route.
      if (
        !hasAnyFutureEta &&
        ((isMtr && !hasRemark && !isMtrOffHours(nowMs)) ||
          (!isMtr && hasRemark))
      ) {
        onUnavailable?.(routeKey);
      }
    }

    onResult(routeKey, {
      allFutureMs,
      hasRemark,
      remarkText,
    });
    if (isLiveWindow) {
      onFirstEtaChange?.(
        routeKey,
        allFutureMs.length > 0 ? allFutureMs[0] : null
      );
    }
    onSettled?.(routeKey);
  }, [
    routeKey,
    disabled,
    isLiveWindow,
    isMtr,
    etas,
    language,
    tick,
    onResult,
    onUnavailable,
    onAvailabilityChange,
    onSettled,
    onFirstEtaChange,
  ]);

  return null;
};

const SearchResultList = ({
  itinerary,
  group,
  legOptions,
  selected,
  isActive,
  fetchLiveEta,
  baseTimestamp,
  targetArriveMs,
  leaveTimeMode = "now",
  onSelect,
  rawEtaResults,
  rawScheduleEtaResults,
  etaTimedOut = false,
  liveNowMs,
  onEffectiveDurationChange,
  onMissedConnectionChange,
}: SearchResultRowProps) => {
  const {
    db: { routeList, stopList, holidays, serviceDayMap },
  } = useContext(DbContext);
  const { t } = useTranslation();
  const language = useLanguage();
  const onlineStatus = useOnline();
  const isOnline = onlineStatus === "online";

  const firstLeg = useMemo(
    () =>
      legOptions?.[0]?.[0] ??
      itinerary.legs.find((l): l is SearchTransitLeg => l.type === "transit") ??
      null,
    [legOptions, itinerary.legs]
  );

  const onSeq = firstLeg ? firstLeg.on : 0;

  const isNowMode = leaveTimeMode === "now";
  const nowMs = Date.now();
  const targetDepartMs = baseTimestamp ?? nowMs;
  const canFetchEta =
    isOnline &&
    isActive &&
    fetchLiveEta &&
    isNearEnoughForLiveEta(leaveTimeMode, targetDepartMs, liveNowMs ?? nowMs);

  // Check every transit leg and every grouped alternative bus in this row
  const busChecks = useMemo<EtaCheckItem[]>(() => {
    const transitLegs = itinerary.legs.filter(
      (l): l is SearchTransitLeg => l.type === "transit"
    );
    const seen = new Set<string>();
    const list: EtaCheckItem[] = [];
    transitLegs.forEach((leg, tIdx) => {
      const alts = legOptions?.[tIdx];
      const candidates = alts && alts.length > 0 ? alts : [leg];
      candidates.forEach((cand) => {
        const key = `${cand.routeId.toUpperCase()}/${cand.on}`;
        if (!seen.has(key)) {
          seen.add(key);
          list.push({
            key,
            label: cand.co === "mtr" ? t(cand.route) : cand.route,
            legIdx: tIdx,
            isMtr: cand.co === "mtr",
          });
        }
      });
    });
    return list;
  }, [itinerary.legs, legOptions, t]);

  // In arrive-by mode, keep every non-departed live ETA so earlier catchable
  // buses before the wait-free estimated departure are not discarded.
  const floorMs =
    isNowMode || leaveTimeMode === "arrive"
      ? nowMs
      : Math.max(nowMs, targetDepartMs);
  // Keep the list row's schedule anchor pinned to the search timestamp rather
  // than advancing on every 15s live ETA tick.
  const departAnchorMs = baseTimestamp ?? nowMs;

  const etaResults = useMemo<Record<string, EtaCheckResult>>(() => {
    const out: Record<string, EtaCheckResult> = {};
    for (const b of busChecks) {
      const raw = rawEtaResults[b.key];
      if (!raw) continue;
      const etaMsList = raw.allFutureMs.filter(
        (ms) => !isBeforeMinute(ms, floorMs)
      );
      out[b.key] = {
        hasEta: etaMsList.length > 0,
        hasAnyFutureEta: raw.allFutureMs.length > 0,
        etaMsList,
        hasRemark: raw.hasRemark,
        remarkText: raw.remarkText,
      };
    }
    return out;
  }, [busChecks, rawEtaResults, floorMs]);

  const scheduleEtaResults = useMemo<Record<string, EtaCheckResult>>(() => {
    const out: Record<string, EtaCheckResult> = {};
    for (const b of busChecks) {
      const raw = rawScheduleEtaResults[b.key];
      if (!raw) continue;
      // Filter frozen snapshots with a fixed anchor so durations and sort
      // order stay stable while live buses depart mid-browse.
      const etaMsList =
        leaveTimeMode === "arrive"
          ? raw.allFutureMs
          : raw.allFutureMs.filter((ms) => !isBeforeMinute(ms, departAnchorMs));
      out[b.key] = {
        hasEta: etaMsList.length > 0,
        hasAnyFutureEta: raw.allFutureMs.length > 0,
        etaMsList,
        hasRemark: raw.hasRemark,
        remarkText: raw.remarkText,
      };
    }
    return out;
  }, [busChecks, rawScheduleEtaResults, leaveTimeMode, departAnchorMs]);

  const mtrDisruptions = useMemo(() => {
    if (!canFetchEta) return [];
    const seen = new Set<string>();
    const items: Array<{ label: string; message: string }> = [];
    busChecks.forEach((b) => {
      if (!b.isMtr) return;
      const msg = etaResults[b.key]?.remarkText;
      if (!msg) return;
      const dedupeKey = `${b.label}|${msg}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      items.push({ label: b.label, message: msg });
    });
    return items;
  }, [canFetchEta, busChecks, etaResults]);

  const firstLegChecks = useMemo(
    () => busChecks.filter((b) => b.legIdx === 0),
    [busChecks]
  );
  const hasMultipleFirstLegBuses = firstLegChecks.length > 1;

  const walkCacheVersion = useSyncExternalStore(
    subscribeWalkCache,
    getWalkCacheVersion
  );
  const mtrFaresVersion = useSyncExternalStore(
    subscribeMtrFares,
    getMtrFaresVersion
  );

  const { initialWalkMin, displayTotalMin } = useMemo(() => {
    void walkCacheVersion;
    let delta = 0;
    let firstWalk = 0;
    itinerary.legs.forEach((leg, idx) => {
      if (leg.type !== "walk") return;
      const routed = leg.isMtrTransfer
        ? null
        : getCachedWalkRoute(leg.from, leg.to);
      const dur = routed ? routed.durationMin : leg.estMin;
      if (idx === 0) firstWalk = dur;
      delta += dur - leg.estMin;
    });
    return {
      initialWalkMin: firstWalk,
      displayTotalMin: Math.max(1, itinerary.estTotalMin + delta),
    };
  }, [walkCacheVersion, itinerary.legs, itinerary.estTotalMin]);

  const isEffectiveNow = isEffectiveNowMode(
    leaveTimeMode,
    targetDepartMs,
    nowMs
  );

  // Only warn for a transit leg when EVERY option on that leg has no live ETA
  const missingRoutes = useMemo(() => {
    if (!canFetchEta) return [];
    const byLeg = new Map<number, EtaCheckItem[]>();
    busChecks.forEach((b) => {
      const bucket = byLeg.get(b.legIdx);
      if (bucket) bucket.push(b);
      else byLeg.set(b.legIdx, [b]);
    });
    const labels: string[] = [];
    byLeg.forEach((checks) => {
      const allDown = checks.every((b) => {
        const res = etaResults[b.key];
        if (!res || res.hasEta) return false;
        if (isEffectiveNow) return !res.hasAnyFutureEta || res.hasRemark;
        if (!res.hasRemark) return false;
        return !isLastBusPassedRemark(res.remarkText);
      });
      if (allDown) {
        checks.forEach((b) => labels.push(b.label));
      }
    });
    return labels;
  }, [canFetchEta, busChecks, etaResults, isEffectiveNow]);

  const hasNoCurrentEta = missingRoutes.length > 0;
  const noEtaLabel =
    busChecks.length > 1 && missingRoutes.length > 0
      ? `${t("暫無即時預報")} (${missingRoutes.join(", ")})`
      : t("暫無即時預報");

  // Align total duration, timeSpan, and missed connections with SearchDetailSheet.
  // In arrive-by mode, schedule backward from targetArriveMs so itineraries
  // depart early enough to arrive on time instead of pushing arrival late.
  const {
    missedConnection,
    effectiveTotalMin,
    scheduleStartMs,
    scheduleEndMs,
    isEstimatedSchedule,
    maxWaitMin,
  } = useMemo(() => {
    void walkCacheVersion;
    return computeItinerarySchedule({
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
      canFetchEta,
      legEtaKeys: busChecks,
      scheduleEtaResults,
    });
  }, [
    walkCacheVersion,
    canFetchEta,
    leaveTimeMode,
    targetArriveMs,
    departAnchorMs,
    displayTotalMin,
    itinerary,
    legOptions,
    routeList,
    stopList,
    holidays,
    serviceDayMap,
    busChecks,
    scheduleEtaResults,
  ]);

  const isWalkOnly = !firstLeg;
  const walkOnlyMeters = useMemo(() => {
    void walkCacheVersion;
    if (!isWalkOnly) return 0;
    const leg = itinerary.legs[0];
    if (!leg || leg.type !== "walk") return itinerary.totalWalkMeters;
    const routed = leg.isMtrTransfer
      ? null
      : getCachedWalkRoute(leg.from, leg.to);
    return routed ? routed.distanceMeters : leg.distanceMeters;
  }, [isWalkOnly, walkCacheVersion, itinerary.legs, itinerary.totalWalkMeters]);

  const scheduledRefMs =
    (leaveTimeMode === "arrive" && isEffectiveNow
      ? Math.max(scheduleStartMs, nowMs)
      : scheduleStartMs) +
    initialWalkMin * 60000;
  // In arrive-by mode, earlier buses >= now + walk are still catchable on time;
  // never strike them out (or the row's own departure) against scheduleStartMs.
  const stopArrivalMs =
    (leaveTimeMode === "arrive" ? nowMs : scheduleStartMs) +
    initialWalkMin * 60000;

  // Keep list rows focused on catchable ETAs (up to 2). Only fall back to at most
  // 1 recently missed ETA (<= 10 min before arrival) when nothing is catchable.
  const topEtas = useMemo(() => {
    if (!canFetchEta || isWalkOnly) return [];
    const merged: Array<{ etaMs: number; label: string; key: string }> = [];
    firstLegChecks.forEach((b) => {
      const res = etaResults[b.key];
      if (!res || !res.etaMsList.length) return;
      res.etaMsList.forEach((etaMs) => {
        merged.push({ etaMs, label: b.label, key: b.key });
      });
    });
    merged.sort((a, b) => a.etaMs - b.etaMs);
    const catchable = merged.filter(
      (e) => !isBeforeMinute(e.etaMs, stopArrivalMs)
    );
    if (catchable.length > 0) {
      if (leaveTimeMode === "arrive") {
        // Prefer ETAs at or after the row's picked start time so the displayed
        // departure is always visible and never crowded out by earlier buses.
        const fromPicked = catchable.filter(
          (e) => !isBeforeMinute(e.etaMs, scheduleStartMs)
        );
        if (fromPicked.length > 0) return fromPicked.slice(0, 2);
      }
      return catchable.slice(0, 2);
    }
    const RECENT_MISS_WINDOW_MS = 10 * 60 * 1000;
    const recentMissed = merged.filter(
      (e) =>
        isBeforeMinute(e.etaMs, stopArrivalMs) &&
        stopArrivalMs - e.etaMs <= RECENT_MISS_WINDOW_MS
    );
    return recentMissed.slice(-1);
  }, [
    canFetchEta,
    isWalkOnly,
    firstLegChecks,
    etaResults,
    stopArrivalMs,
    leaveTimeMode,
    scheduleStartMs,
  ]);

  const topScheduled = useMemo(() => {
    if (!firstLeg || topEtas.length > 0) return [];
    const alts = legOptions?.[0];
    const cands = alts && alts.length > 0 ? alts : [firstLeg];
    const merged: Array<{ ms: number; isTerminus: boolean }> = [];
    for (const c of cands) {
      if (c.co === "mtr") continue;
      const cSeq = c.on;
      const stops = routeList[c.routeId]
        ? getRouteStopsForCompany(routeList[c.routeId].stops, c.co)
        : [];
      const stopOffsetMin =
        cSeq === 0
          ? 0
          : estimateStopOffsetMin(
              c.co,
              routeList[c.routeId],
              stopList,
              stops,
              cSeq
            );
      const list =
        leaveTimeMode === "arrive"
          ? getScheduledDeparturesBefore(
              routeList[c.routeId]?.freq,
              scheduledRefMs,
              holidays,
              serviceDayMap,
              2,
              stopOffsetMin
            ).reverse()
          : getScheduledDepartures(
              routeList[c.routeId]?.freq,
              scheduledRefMs,
              holidays,
              serviceDayMap,
              2,
              stopOffsetMin
            );
      list.forEach((ms) => merged.push({ ms, isTerminus: cSeq === 0 }));
    }
    merged.sort((a, b) => a.ms - b.ms);
    return leaveTimeMode === "arrive" ? merged.slice(-2) : merged.slice(0, 2);
  }, [
    firstLeg,
    topEtas.length,
    legOptions,
    routeList,
    stopList,
    leaveTimeMode,
    scheduledRefMs,
    holidays,
    serviceDayMap,
  ]);

  const allEtasLoaded =
    isWalkOnly ||
    !canFetchEta ||
    etaTimedOut ||
    (busChecks.length > 0 &&
      busChecks.every((b) => b.key in scheduleEtaResults));
  const isPastDeparture =
    !isWalkOnly &&
    leaveTimeMode === "arrive" &&
    allEtasLoaded &&
    scheduleStartMs < nowMs - 60000;

  useEffect(() => {
    const isMissed =
      !isWalkOnly && (Boolean(missedConnection) || isPastDeparture);
    const isFirstLegMissed =
      !isWalkOnly &&
      (missedConnection ? missedConnection.legIdx === 0 : isPastDeparture);
    onMissedConnectionChange?.(itinerary.id, isMissed, isFirstLegMissed);
  }, [
    onMissedConnectionChange,
    itinerary.id,
    isWalkOnly,
    missedConnection,
    isPastDeparture,
  ]);

  useEffect(() => {
    onEffectiveDurationChange?.(itinerary.id, effectiveTotalMin);
  }, [onEffectiveDurationChange, itinerary.id, effectiveTotalMin]);

  const fromStopName = useMemo(() => {
    if (isWalkOnly) {
      return walkOnlyMeters >= 1000
        ? `${(walkOnlyMeters / 1000).toFixed(1)} km`
        : `${Math.round(walkOnlyMeters)}m`;
    }
    if (!firstLeg) return "";
    const route = routeList[firstLeg.routeId];
    if (!route) return "";
    const stops = getRouteStopsForCompany(route.stops, firstLeg.co);
    const sid = stops[onSeq];
    return sid && stopList[sid]
      ? formatDisplayName(stopList[sid].name[language])
      : "";
  }, [
    isWalkOnly,
    walkOnlyMeters,
    firstLeg,
    onSeq,
    routeList,
    stopList,
    language,
  ]);

  const timeSpan = useMemo(() => {
    if (!isActive) return t("非服務時間路線");
    return `${isEstimatedSchedule ? "~" : ""}${formatClockTime(
      new Date(scheduleStartMs)
    )} – ${formatClockTime(new Date(scheduleEndMs))}`;
  }, [isActive, isEstimatedSchedule, scheduleStartMs, scheduleEndMs, t]);

  const fareText = useMemo(() => {
    if (isWalkOnly) return "";
    void mtrFaresVersion;
    const items = group && group.length > 0 ? group : [itinerary];
    const fares = items
      .map((item) => getItineraryTotalFare(item))
      .filter((f): f is number => f !== null && Number.isFinite(f));
    if (fares.length === 0) return "";
    const min = Math.min(...fares);
    const max = Math.max(...fares);
    return min === max
      ? formatFare(min)
      : `${formatFare(min)}–${formatFare(max)}`;
  }, [isWalkOnly, group, itinerary, mtrFaresVersion]);

  const transferLabel = isWalkOnly
    ? t("步行")
    : itinerary.transfers === 0
      ? t("直達")
      : language === "zh"
        ? `轉車${itinerary.transfers}次`
        : itinerary.transfers === 1
          ? "1 transfer"
          : `${itinerary.transfers} transfers`;

  return (
    <ButtonBase
      onClick={() => onSelect(itinerary.id)}
      sx={rowSx(selected, isActive)}
      focusRipple
    >
      <Box sx={topLineSx}>
        <RouteBadgeChain legs={itinerary.legs} legOptions={legOptions} />
        <Typography component="span" sx={durationSx}>
          {formatDuration(effectiveTotalMin, language)}
        </Typography>
      </Box>

      <Box sx={midLineSx}>
        <Box sx={etaLineSx}>
          {!isActive ? (
            <Typography component="span" sx={mutedTextSx}>
              {t("未有班次資料")}
            </Typography>
          ) : isWalkOnly || !isOnline ? (
            <Typography component="span" sx={mutedTextSx}>
              {transferLabel}
            </Typography>
          ) : topEtas.length > 0 ? (
            <>
              <Typography component="span" sx={mutedTextSx}>
                {t("即時預報")}{" "}
              </Typography>
              {(() => {
                const useExact = shouldUseExactEtaFormat(
                  leaveTimeMode,
                  targetDepartMs,
                  nowMs
                );
                const firstCatchableIdx = topEtas.findIndex(
                  (item) => !isBeforeMinute(item.etaMs, stopArrivalMs)
                );
                return topEtas.map((item, idx) => {
                  const beforeArrival = isBeforeMinute(
                    item.etaMs,
                    stopArrivalMs
                  );
                  const isPrimary = idx === firstCatchableIdx;
                  return (
                    <Box
                      component="span"
                      key={`${item.key}-${item.etaMs}-${idx}`}
                    >
                      {idx > 0 && (
                        <Typography component="span" sx={mutedTextSx}>
                          {" · "}
                        </Typography>
                      )}
                      {hasMultipleFirstLegBuses && (
                        <Typography
                          component="span"
                          sx={{
                            fontSize: "0.8rem",
                            fontWeight: 600,
                            color: "text.primary",
                            mr: "3px",
                            opacity: beforeArrival ? 0.6 : 1,
                          }}
                        >
                          {item.label}
                        </Typography>
                      )}
                      <Typography
                        component="span"
                        sx={{
                          ...etaHighlightSx,
                          fontWeight: isPrimary ? 700 : 500,
                          opacity: isPrimary ? 1 : beforeArrival ? 0.55 : 0.88,
                          ...(beforeArrival
                            ? {
                                color: "text.secondary",
                                textDecoration: "line-through",
                              }
                            : {}),
                        }}
                      >
                        {formatEtaDisplay(
                          item.etaMs,
                          nowMs,
                          t,
                          useExact,
                          language
                        )}
                      </Typography>
                    </Box>
                  );
                });
              })()}
              <Typography
                component="span"
                sx={{ ...mutedTextSx, whiteSpace: "nowrap" }}
              >
                {" "}
                · {transferLabel}
              </Typography>
            </>
          ) : hasNoCurrentEta ? (
            <Box
              component="span"
              sx={{
                display: "inline-flex",
                alignItems: "center",
                flexWrap: "wrap",
                columnGap: "3px",
                rowGap: "1px",
                verticalAlign: "middle",
              }}
            >
              <WarningIcon sx={noEtaWarnIconSx} />
              <Typography component="span" sx={noEtaWarnTextSx}>
                {noEtaLabel}
              </Typography>
              <Typography
                component="span"
                sx={{ ...mutedTextSx, whiteSpace: "nowrap", flexShrink: 0 }}
              >
                · {transferLabel}
              </Typography>
            </Box>
          ) : topScheduled.length > 0 ? (
            <>
              <Typography component="span" sx={mutedTextSx}>
                {t(topScheduled[0].isTerminus ? "預定班次" : "預計班次")}{" "}
                {topScheduled
                  .map(
                    (item) =>
                      `${item.isTerminus ? "" : "~"}${formatClockTime(
                        new Date(item.ms)
                      )}`
                  )
                  .join(" · ")}{" "}
                <Box component="span" sx={{ whiteSpace: "nowrap" }}>
                  · {transferLabel}
                </Box>
              </Typography>
            </>
          ) : (
            <Typography component="span" sx={mutedTextSx}>
              {transferLabel}
            </Typography>
          )}
        </Box>
        <Typography component="span" sx={spanSx}>
          {timeSpan}
        </Typography>
      </Box>

      {isActive && isOnline && topEtas.length > 0 && hasNoCurrentEta && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: "4px",
          }}
        >
          <WarningIcon sx={noEtaWarnIconSx} />
          <Typography component="span" sx={noEtaWarnTextSx}>
            {noEtaLabel}
          </Typography>
        </Box>
      )}

      {isActive && isOnline && maxWaitMin >= LONG_WAIT_WARN_MIN && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: "4px",
          }}
        >
          <WarningIcon sx={noEtaWarnIconSx} />
          <Typography component="span" sx={noEtaWarnTextSx}>
            {t("候車較長")}（{formatDuration(maxWaitMin, language)}）
          </Typography>
        </Box>
      )}

      {isActive && isOnline && (missedConnection || isPastDeparture) && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: "4px",
          }}
        >
          <WarningIcon
            sx={{
              fontSize: 14,
              color: (theme) =>
                theme.palette.mode === "dark" ? "#fca5a5" : "#b91c1c",
            }}
          />
          <Typography
            component="span"
            sx={{
              fontSize: "0.78rem",
              fontWeight: 600,
              color: (theme) =>
                theme.palette.mode === "dark" ? "#fca5a5" : "#b91c1c",
            }}
          >
            {missedConnection
              ? `${t("未能按時到達")} (${missedConnection.labels.join("/")} · ${t("最早即時預報")} ${formatClockTime(new Date(missedConnection.earliestEtaMs))})`
              : `${t("未能按時到達")}（${t("出發時間已過")}）`}
          </Typography>
        </Box>
      )}

      {isActive &&
        isOnline &&
        mtrDisruptions.map((d) => (
          <Box
            key={`${d.label}|${d.message}`}
            sx={{
              display: "flex",
              alignItems: "flex-start",
              gap: "4px",
            }}
          >
            <WarningIcon
              sx={{
                fontSize: 14,
                mt: "2px",
                flexShrink: 0,
                color: (theme) =>
                  theme.palette.mode === "dark" ? "#fca5a5" : "#b91c1c",
              }}
            />
            <Typography
              component="span"
              sx={{
                fontSize: "0.76rem",
                fontWeight: 600,
                lineHeight: 1.3,
                color: (theme) =>
                  theme.palette.mode === "dark" ? "#fca5a5" : "#b91c1c",
              }}
            >
              {d.label}: {d.message}
            </Typography>
          </Box>
        ))}

      <Box sx={bottomLineSx}>
        <Typography component="span" sx={fromSx}>
          {fromStopName}
        </Typography>
        {fareText && (
          <Typography component="span" sx={fareSx}>
            {fareText}
          </Typography>
        )}
      </Box>
    </ButtonBase>
  );
};

export default SearchResultList;

const rowSx = (selected: boolean, isActive: boolean): SxProps<Theme> => ({
  width: "100%",
  display: "flex",
  flexDirection: "column",
  alignItems: "stretch",
  textAlign: "left",
  px: 2,
  py: 1.5,
  gap: 0.6,
  opacity: isActive ? 1 : 0.68,
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) => t.palette.divider,
  backgroundColor: (t) => (selected ? getSelectedRowBg(t) : getSheetBg(t)),
  boxShadow: (t) => (selected ? getSelectedRowStrip(t) : "none"),
  "&:hover": {
    backgroundColor: getHoverSurface,
  },
});

const topLineSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 1.5,
};

const durationSx: SxProps<Theme> = {
  fontSize: "0.95rem",
  fontWeight: 600,
  lineHeight: 1.25,
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
  color: "text.primary",
  flexShrink: 0,
};

const midLineSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 1,
};

const etaLineSx: SxProps<Theme> = {
  minWidth: 0,
  lineHeight: 1.35,
  whiteSpace: "normal",
};

const etaHighlightSx: SxProps<Theme> = {
  fontSize: "0.8rem",
  fontWeight: 600,
  color: (t) => t.palette.warning.main,
  fontVariantNumeric: "tabular-nums",
};

const noEtaWarnIconSx: SxProps<Theme> = {
  fontSize: 14,
  color: (t) => (t.palette.mode === "dark" ? "#fbbf24" : "#b45309"),
};

const noEtaWarnTextSx: SxProps<Theme> = {
  fontSize: "0.78rem",
  fontWeight: 600,
  color: (t) => (t.palette.mode === "dark" ? "#fbbf24" : "#b45309"),
};

const mutedTextSx: SxProps<Theme> = {
  fontSize: "0.8rem",
  color: "text.secondary",
};

const spanSx: SxProps<Theme> = {
  fontSize: "0.75rem",
  color: "text.secondary",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
  flexShrink: 0,
};

const bottomLineSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 1,
};

const fromSx: SxProps<Theme> = {
  fontSize: "0.75rem",
  color: "text.secondary",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  minWidth: 0,
};

const fareSx: SxProps<Theme> = {
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "text.primary",
  fontVariantNumeric: "tabular-nums",
  flexShrink: 0,
};

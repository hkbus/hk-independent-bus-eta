import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { Box, ButtonBase, SxProps, Theme, Typography } from "@mui/material";
import { grey } from "@mui/material/colors";
import { WarningAmberRounded as WarningIcon } from "@mui/icons-material";
import { useEtas } from "../../hooks/useEtas";
import useLanguage from "../../hooks/useTranslation";
import useOnline from "../../hooks/useOnline";
import DbContext from "../../context/DbContext";
import {
  estimateStopOffsetMin,
  getContinuationSchedule,
  getScheduledDepartures,
  getScheduledDeparturesBefore,
} from "../../timetable";
import RouteBadgeChain from "./RouteBadgeChain";
import {
  getCachedWalkRoute,
  getWalkCacheVersion,
  subscribeWalkCache,
} from "./walkRouter";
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
  isEffectiveNowMode,
  isLastBusPassedRemark,
  isNearEnoughForLiveEta,
  isSameNightWindow,
  shouldUseExactEtaFormat,
} from "./types";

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
  stopOverrides: Record<string, number>;
  onUnavailableRoute?: (routeKey: string) => void;
  onEtaAvailabilityChange?: (routeKey: string, hasEta: boolean) => void;
  onEtaSettled?: (routeKey: string) => void;
  onFirstEtaChange?: (routeKey: string, firstEtaMs: number | null) => void;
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

const sameMsList = (a: number[], b: number[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

const BusEtaProbe = ({
  routeKey,
  disabled,
  isNowMode,
  isMtr,
  minEtaMs,
  onResult,
  onUnavailable,
  onAvailabilityChange,
  onSettled,
  onFirstEtaChange,
}: {
  routeKey: string;
  disabled: boolean;
  isNowMode: boolean;
  isMtr: boolean;
  minEtaMs: number | null;
  onResult: (key: string, result: EtaCheckResult) => void;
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
    const floorMs =
      isNowMode || minEtaMs === null ? nowMs : Math.max(nowMs, minEtaMs);
    const allFutureMs = etas
      .filter((e) => e.eta)
      .map((e) => new Date(e.eta).getTime())
      .filter((ms) => Number.isFinite(ms) && ms >= nowMs)
      .sort((a, b) => a - b);
    const etaMsList = allFutureMs.filter((ms) => ms >= floorMs);

    const hasEta = etaMsList.length > 0;
    const hasAnyFutureEta = allFutureMs.length > 0;
    const remarkText =
      etas.length > 0 && etas.every((e) => !e.eta)
        ? etas[0].remark?.[language] ||
          etas[0].remark?.zh ||
          etas[0].remark?.en ||
          ""
        : "";
    const hasRemark = Boolean(remarkText);
    const isLiveWindow =
      isNowMode || (minEtaMs !== null && isSameNightWindow(minEtaMs, nowMs));

    if (isLiveWindow) {
      onAvailabilityChange?.(routeKey, hasAnyFutureEta);
      // For MTR: empty UP/DOWN from live getSchedule.php means no trains are
      // currently operating on that direction; keep status:0 disruption messages
      // visible instead of silently hiding the route.
      if (
        !hasAnyFutureEta &&
        ((isMtr && !hasRemark) || (!isMtr && hasRemark))
      ) {
        onUnavailable?.(routeKey);
      }
    }

    onResult(routeKey, {
      hasEta,
      hasAnyFutureEta,
      etaMsList,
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
    isNowMode,
    isMtr,
    minEtaMs,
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
  stopOverrides,
  onUnavailableRoute,
  onEtaAvailabilityChange,
  onEtaSettled,
  onFirstEtaChange,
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
      itinerary.legs.find((l): l is SearchTransitLeg => l.type === "transit") ??
      null,
    [itinerary.legs]
  );

  const onSeq = firstLeg
    ? Math.min(
        firstLeg.off - 1,
        Math.max(firstLeg.on, firstLeg.on + (stopOverrides[firstLeg.key] ?? 0))
      )
    : 0;

  const isNowMode = leaveTimeMode === "now";
  const nowMs = Date.now();
  const targetDepartMs = baseTimestamp ?? nowMs;
  const canFetchEta =
    isOnline &&
    isActive &&
    fetchLiveEta &&
    isNearEnoughForLiveEta(leaveTimeMode, targetDepartMs, nowMs);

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
        const seq = Math.min(
          cand.off - 1,
          Math.max(cand.on, cand.on + (stopOverrides[cand.key] ?? 0))
        );
        const key = `${cand.routeId.toUpperCase()}/${seq}`;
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
  }, [itinerary.legs, legOptions, stopOverrides, t]);

  const [etaResults, setEtaResults] = useState<Record<string, EtaCheckResult>>(
    {}
  );
  const [scheduleEtaResults, setScheduleEtaResults] = useState<
    Record<string, EtaCheckResult>
  >({});

  useEffect(() => {
    setScheduleEtaResults({});
  }, [itinerary.id, baseTimestamp]);

  const handleEtaResult = useCallback((key: string, result: EtaCheckResult) => {
    setEtaResults((prev) => {
      const cur = prev[key];
      if (
        cur &&
        cur.hasEta === result.hasEta &&
        cur.hasAnyFutureEta === result.hasAnyFutureEta &&
        cur.hasRemark === result.hasRemark &&
        cur.remarkText === result.remarkText &&
        sameMsList(cur.etaMsList, result.etaMsList)
      ) {
        return prev;
      }
      return { ...prev, [key]: result };
    });
    // Keep the first resolved snapshot per leg for row duration, time span,
    // sort order, and missed-connection checks so the list doesn't shift
    // mid-journey while topEtas continues refreshing live countdowns.
    setScheduleEtaResults((prev) => {
      if (key in prev) return prev;
      return { ...prev, [key]: result };
    });
  }, []);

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

  const { initialWalkMin, displayTotalMin } = useMemo(() => {
    void walkCacheVersion;
    let delta = 0;
    let firstWalk = 0;
    itinerary.legs.forEach((leg, idx) => {
      if (leg.type !== "walk") return;
      const routed = getCachedWalkRoute(leg.from, leg.to);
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
  // Keep the list row's schedule anchor pinned to the search timestamp rather
  // than advancing on every 15s live ETA tick.
  const departAnchorMs = baseTimestamp ?? nowMs;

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
    const getWalkMin = (leg: {
      from: { lat: number; lng: number };
      to: { lat: number; lng: number };
      estMin: number;
    }) => {
      const routed = getCachedWalkRoute(leg.from, leg.to);
      return routed ? routed.durationMin : leg.estMin;
    };
    const getTransitIdxAt = (idx: number) => {
      let c = 0;
      for (let k = 0; k < idx; k++) {
        if (itinerary.legs[k].type === "transit") c++;
      }
      return c;
    };

    if (leaveTimeMode === "arrive" && targetArriveMs !== undefined) {
      let hasMatchedEta = false;
      let hasScheduledLeg = false;
      let hasEstimatedLeg = false;
      let missed: {
        legIdx: number;
        labels: string[];
        lastEtaMs: number;
      } | null = null;

      const picked: Array<{
        startMs: number;
        endMs: number;
        isUnknown: boolean;
      }> = new Array(itinerary.legs.length);

      let backCursor = targetArriveMs;
      for (let i = itinerary.legs.length - 1; i >= 0; i--) {
        const leg = itinerary.legs[i];
        if (leg.type === "walk") {
          const endMs = backCursor;
          const startMs = endMs - getWalkMin(leg) * 60000;
          picked[i] = { startMs, endMs, isUnknown: false };
          backCursor = startMs;
          continue;
        }

        const currentLegIdx = getTransitIdxAt(i);
        const legChecks = busChecks.filter((b) => b.legIdx === currentLegIdx);
        const loaded = canFetchEta
          ? legChecks
              .map((b) => scheduleEtaResults[b.key])
              .filter((res): res is EtaCheckResult => Boolean(res))
          : [];
        const allLoaded =
          canFetchEta &&
          legChecks.length > 0 &&
          loaded.length === legChecks.length;
        const allLiveMs = loaded.flatMap((res) => res.etaMsList);

        const latestAlightMs =
          i < itinerary.legs.length - 1 ? backCursor - 60000 : backCursor;
        const latestBoardMs = latestAlightMs - leg.estRideMin * 60000;
        const catchableMs = allLiveMs.filter((ms) => ms <= latestBoardMs);
        if (
          !missed &&
          allLoaded &&
          allLiveMs.length > 0 &&
          catchableMs.length === 0
        ) {
          missed = {
            legIdx: currentLegIdx,
            labels: legChecks.map((b) => b.label),
            lastEtaMs: Math.min(...allLiveMs),
          };
        }

        let scheduledBoardMs: number | null = null;
        let scheduledIsTerminus = false;
        if (catchableMs.length === 0 && !missed) {
          const alts = legOptions?.[currentLegIdx];
          const cands = alts && alts.length > 0 ? alts : [leg];
          for (const c of cands) {
            if (c.co === "mtr") continue;
            const cRoute = routeList[c.routeId];
            if (!cRoute?.freq) continue;
            const cSeq = Math.min(
              c.off - 1,
              Math.max(c.on, c.on + (stopOverrides[c.key] ?? 0))
            );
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

        if (catchableMs.length > 0) {
          hasMatchedEta = true;
        } else if (scheduledBoardMs !== null) {
          hasScheduledLeg = true;
          if (!scheduledIsTerminus) hasEstimatedLeg = true;
        } else {
          hasEstimatedLeg = true;
        }

        const boardMs =
          catchableMs.length > 0
            ? Math.max(...catchableMs)
            : scheduledBoardMs !== null
              ? scheduledBoardMs
              : latestBoardMs;
        const endMs = boardMs + leg.estRideMin * 60000;
        picked[i] = {
          startMs: boardMs,
          endMs,
          isUnknown: catchableMs.length === 0 && scheduledBoardMs === null,
        };
        backCursor = boardMs;
      }

      const startMs = picked[0]?.startMs ?? departAnchorMs;
      let fwdCursor = startMs;
      let lastEndMs = targetArriveMs;
      let longestWait = 0;
      for (let i = 0; i < itinerary.legs.length; i++) {
        const leg = itinerary.legs[i];
        if (leg.type === "walk") {
          fwdCursor += getWalkMin(leg) * 60000;
          lastEndMs = fwdCursor;
          continue;
        }
        const p = picked[i];
        if (!p.isUnknown) {
          const waitMin = Math.max(
            0,
            Math.round((p.startMs - fwdCursor) / 60000)
          );
          if (waitMin > longestWait) longestWait = waitMin;
        }
        lastEndMs = p.endMs;
        fwdCursor = p.endMs + 60000;
      }
      const endMs = lastEndMs;

      if (!hasMatchedEta && !hasScheduledLeg) {
        return {
          missedConnection: missed,
          effectiveTotalMin: displayTotalMin,
          scheduleStartMs: targetArriveMs - displayTotalMin * 60000,
          scheduleEndMs: targetArriveMs,
          isEstimatedSchedule: true,
          maxWaitMin: 0,
        };
      }
      return {
        missedConnection: missed,
        effectiveTotalMin: Math.max(1, Math.round((endMs - startMs) / 60000)),
        scheduleStartMs: startMs,
        scheduleEndMs: endMs,
        isEstimatedSchedule: hasEstimatedLeg,
        maxWaitMin: longestWait,
      };
    }

    let cursor = departAnchorMs;
    let tIdx = 0;
    let hasMatchedEta = false;
    let hasScheduledLeg = false;
    let hasEstimatedLeg = false;
    let longestWait = 0;
    let missed: {
      legIdx: number;
      labels: string[];
      lastEtaMs: number;
    } | null = null;
    for (const leg of itinerary.legs) {
      if (leg.type === "walk") {
        cursor += getWalkMin(leg) * 60000;
        continue;
      }
      const currentLegIdx = tIdx++;
      const legChecks = busChecks.filter((b) => b.legIdx === currentLegIdx);
      const loaded = canFetchEta
        ? legChecks
            .map((b) => scheduleEtaResults[b.key])
            .filter((res): res is EtaCheckResult => Boolean(res))
        : [];
      const allLoaded =
        canFetchEta &&
        legChecks.length > 0 &&
        loaded.length === legChecks.length;
      const allLiveMs = loaded.flatMap((res) => res.etaMsList);
      const catchableMs = allLiveMs.filter((ms) => ms >= cursor);
      const latestLiveMs =
        allLiveMs.length > 0 ? Math.max(...allLiveMs) : null;
      const alts = legOptions?.[currentLegIdx];
      const cands = alts && alts.length > 0 ? alts : [leg];

      let scheduledBoardMs: number | null = null;
      let scheduledIsTerminus = false;
      if (catchableMs.length === 0) {
        for (const c of cands) {
          if (c.co === "mtr") continue;
          const cRoute = routeList[c.routeId];
          if (!cRoute?.freq) continue;
          const cSeq = Math.min(
            c.off - 1,
            Math.max(c.on, c.on + (stopOverrides[c.key] ?? 0))
          );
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
                  cursor,
                  holidays,
                  serviceDayMap,
                  stopOffsetMin
                )
              : (getScheduledDepartures(
                  cRoute.freq,
                  cursor,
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

      void allLoaded;
      // Never infer "last bus/train passed" solely from the last returned live ETA
      // without an explicit indication from the operator API.

      if (catchableMs.length > 0) {
        hasMatchedEta = true;
        const waitMin = Math.max(
          0,
          Math.round((Math.min(...catchableMs) - cursor) / 60000)
        );
        if (waitMin > longestWait) longestWait = waitMin;
      } else if (scheduledBoardMs !== null) {
        hasScheduledLeg = true;
        if (!scheduledIsTerminus) hasEstimatedLeg = true;
        const waitMin = Math.max(
          0,
          Math.round((scheduledBoardMs - cursor) / 60000)
        );
        if (waitMin > longestWait) longestWait = waitMin;
      } else {
        hasEstimatedLeg = true;
      }
      const boardMs =
        catchableMs.length > 0
          ? Math.min(...catchableMs)
          : scheduledBoardMs !== null
            ? scheduledBoardMs
            : cursor;
      cursor = boardMs + (leg.estRideMin + 1) * 60000;
    }
    if (!hasMatchedEta && !hasScheduledLeg) {
      return {
        missedConnection: missed,
        effectiveTotalMin: displayTotalMin,
        scheduleStartMs: departAnchorMs,
        scheduleEndMs: departAnchorMs + displayTotalMin * 60000,
        isEstimatedSchedule: true,
        maxWaitMin: 0,
      };
    }
    return {
      missedConnection: missed,
      effectiveTotalMin: Math.max(
        1,
        Math.round((cursor - departAnchorMs) / 60000)
      ),
      scheduleStartMs: departAnchorMs,
      scheduleEndMs: cursor,
      isEstimatedSchedule: hasEstimatedLeg,
      maxWaitMin: longestWait,
    };
  }, [
    walkCacheVersion,
    canFetchEta,
    leaveTimeMode,
    targetArriveMs,
    departAnchorMs,
    displayTotalMin,
    itinerary.legs,
    legOptions,
    stopOverrides,
    routeList,
    stopList,
    holidays,
    serviceDayMap,
    busChecks,
    scheduleEtaResults,
  ]);

  const stopArrivalMs = scheduleStartMs + initialWalkMin * 60000;

  // Reserve space for catchable ETAs (>= stopArrivalMs) so earlier uncatchable
  // arrivals do not crowd out the earliest bus/train you can actually catch.
  const topEtas = useMemo(() => {
    if (!canFetchEta) return [];
    const merged: Array<{ etaMs: number; label: string; key: string }> = [];
    firstLegChecks.forEach((b) => {
      const res = etaResults[b.key];
      if (!res || !res.etaMsList.length) return;
      res.etaMsList.forEach((etaMs) => {
        merged.push({ etaMs, label: b.label, key: b.key });
      });
    });
    merged.sort((a, b) => a.etaMs - b.etaMs);
    const before = merged.filter((e) => e.etaMs < stopArrivalMs);
    const catchable = merged.filter((e) => e.etaMs >= stopArrivalMs);
    if (catchable.length === 0) {
      return before.slice(-2);
    }
    const maxBefore = Math.max(0, 2 - Math.min(1, catchable.length));
    return before
      .slice(maxBefore === 0 ? before.length : -maxBefore)
      .concat(catchable)
      .slice(0, 2);
  }, [canFetchEta, firstLegChecks, etaResults, stopArrivalMs]);

  const topScheduled = useMemo(() => {
    if (!firstLeg || topEtas.length > 0) return [];
    const alts = legOptions?.[0];
    const cands = alts && alts.length > 0 ? alts : [firstLeg];
    const merged: Array<{ ms: number; isTerminus: boolean }> = [];
    for (const c of cands) {
      if (c.co === "mtr") continue;
      const cSeq = Math.min(
        c.off - 1,
        Math.max(c.on, c.on + (stopOverrides[c.key] ?? 0))
      );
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
      const list = getScheduledDepartures(
        routeList[c.routeId]?.freq,
        stopArrivalMs,
        holidays,
        serviceDayMap,
        2,
        stopOffsetMin
      );
      list.forEach((ms) => merged.push({ ms, isTerminus: cSeq === 0 }));
    }
    merged.sort((a, b) => a.ms - b.ms);
    return merged.slice(0, 2);
  }, [
    firstLeg,
    topEtas.length,
    legOptions,
    stopOverrides,
    routeList,
    stopList,
    stopArrivalMs,
    holidays,
    serviceDayMap,
  ]);

  useEffect(() => {
    onMissedConnectionChange?.(
      itinerary.id,
      Boolean(missedConnection),
      missedConnection?.legIdx === 0
    );
  }, [onMissedConnectionChange, itinerary.id, missedConnection]);

  useEffect(() => {
    onEffectiveDurationChange?.(itinerary.id, effectiveTotalMin);
  }, [onEffectiveDurationChange, itinerary.id, effectiveTotalMin]);

  const fromStopName = useMemo(() => {
    if (!firstLeg) return "";
    const route = routeList[firstLeg.routeId];
    if (!route) return "";
    const stops = getRouteStopsForCompany(route.stops, firstLeg.co);
    const sid = stops[onSeq];
    return sid && stopList[sid]
      ? formatDisplayName(stopList[sid].name[language])
      : "";
  }, [firstLeg, onSeq, routeList, stopList, language]);

  const timeSpan = useMemo(() => {
    if (!isActive) return t("非服務時間路線");
    return `${isEstimatedSchedule ? "~" : ""}${formatClockTime(
      new Date(scheduleStartMs)
    )} – ${formatClockTime(new Date(scheduleEndMs))}`;
  }, [isActive, isEstimatedSchedule, scheduleStartMs, scheduleEndMs, t]);

  const fareText = useMemo(() => {
    const items = group && group.length > 0 ? group : [itinerary];
    const fares = items
      .map((item) => item.totalFare)
      .filter((f): f is number => f !== null && Number.isFinite(f));
    if (fares.length === 0) return "";
    const min = Math.min(...fares);
    const max = Math.max(...fares);
    return min === max
      ? formatFare(min)
      : `${formatFare(min)}–${formatFare(max)}`;
  }, [group, itinerary]);

  const transferLabel =
    itinerary.transfers === 0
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
      {canFetchEta &&
        busChecks.map((b) => (
          <BusEtaProbe
            key={b.key}
            routeKey={b.key}
            disabled={false}
            isNowMode={isNowMode}
            isMtr={b.isMtr}
            minEtaMs={isNowMode ? null : targetDepartMs}
            onResult={handleEtaResult}
            onUnavailable={onUnavailableRoute}
            onAvailabilityChange={onEtaAvailabilityChange}
            onSettled={onEtaSettled}
            onFirstEtaChange={onFirstEtaChange}
          />
        ))}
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
          ) : !isOnline ? (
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
                  (item) => item.etaMs >= stopArrivalMs
                );
                return topEtas.map((item, idx) => {
                  const beforeArrival = item.etaMs < stopArrivalMs;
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
              <Typography component="span" sx={mutedTextSx}>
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
                gap: "3px",
                verticalAlign: "middle",
              }}
            >
              <WarningIcon sx={noEtaWarnIconSx} />
              <Typography component="span" sx={noEtaWarnTextSx}>
                {noEtaLabel}
              </Typography>
              <Typography component="span" sx={mutedTextSx}>
                {" "}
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
                · {transferLabel}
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

      {isActive && isOnline && missedConnection && (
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
            {missedConnection.legIdx === 0
              ? t("趕不上尾班車")
              : t("趕不上轉乘")}{" "}
            ({missedConnection.labels.join("/")} · {t("最後即時預報")}{" "}
            {formatClockTime(new Date(missedConnection.lastEtaMs))})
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
  borderBottomColor: (t) => (t.palette.mode === "dark" ? grey[900] : grey[200]),
  backgroundColor: (t) => {
    if (selected) {
      return t.palette.mode === "dark" ? "#1b1b1b" : "#f8fafc";
    }
    return t.palette.mode === "dark" ? "#141414" : "#ffffff";
  },
  "&:hover": {
    backgroundColor: (t) => (t.palette.mode === "dark" ? "#1f1f1f" : "#f5f5f5"),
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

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
import RouteBadgeChain from "./RouteBadgeChain";
import {
  getCachedWalkRoute,
  getWalkCacheVersion,
  subscribeWalkCache,
} from "./walkRouter";
import {
  LeaveTimeMode,
  SearchItinerary,
  SearchTransitLeg,
  formatClockTime,
  formatDisplayName,
  formatEtaDisplay,
  formatFare,
  getRouteStopsForCompany,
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
  leaveTimeMode?: LeaveTimeMode;
  onSelect: (id: string) => void;
  stopOverrides: Record<string, number>;
  onUnavailableRoute?: (routeKey: string) => void;
  onEtaAvailabilityChange?: (routeKey: string, hasEta: boolean) => void;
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
}: {
  routeKey: string;
  disabled: boolean;
  isNowMode: boolean;
  isMtr: boolean;
  minEtaMs: number | null;
  onResult: (key: string, result: EtaCheckResult) => void;
  onUnavailable?: (key: string) => void;
  onAvailabilityChange?: (key: string, hasEta: boolean) => void;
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

    if (isNowMode) {
      onAvailabilityChange?.(routeKey, hasEta);
      // For MTR: empty UP/DOWN from live getSchedule.php means no trains are
      // currently operating on that direction; keep status:0 disruption messages
      // visible instead of silently hiding the route.
      if (!hasEta && ((isMtr && !hasRemark) || (!isMtr && hasRemark))) {
        onUnavailable?.(routeKey);
      }
    } else if (isLiveWindow) {
      onAvailabilityChange?.(routeKey, hasAnyFutureEta);
      if (
        !hasAnyFutureEta &&
        ((isMtr && !hasRemark) ||
          (!isMtr && hasRemark && isLastBusPassedRemark(remarkText)))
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
  leaveTimeMode = "now",
  onSelect,
  stopOverrides,
  onUnavailableRoute,
  onEtaAvailabilityChange,
  onMissedConnectionChange,
}: SearchResultRowProps) => {
  const {
    db: { routeList, stopList },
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

  // Pick the earliest 2 valid ETAs across all buses on the first boarding leg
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
    return merged.slice(0, 2);
  }, [canFetchEta, firstLegChecks, etaResults]);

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

  const departAnchorMs = isNowMode
    ? Math.max(baseTimestamp ?? nowMs, nowMs)
    : (baseTimestamp ?? nowMs);
  const stopArrivalMs = departAnchorMs + initialWalkMin * 60000;

  const earliestCatchableEtaMs = useMemo(() => {
    if (!canFetchEta) return null;
    let best: number | null = null;
    firstLegChecks.forEach((b) => {
      const res = etaResults[b.key];
      if (!res || !res.etaMsList.length) return;
      for (const etaMs of res.etaMsList) {
        if (etaMs >= stopArrivalMs && (best === null || etaMs < best)) {
          best = etaMs;
        }
      }
    });
    return best;
  }, [canFetchEta, firstLegChecks, etaResults, stopArrivalMs]);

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
    const isSameNightSearch =
      isNowMode || isSameNightWindow(targetDepartMs, nowMs);
    byLeg.forEach((checks) => {
      const allDown = checks.every((b) => {
        const res = etaResults[b.key];
        if (!res || res.hasEta) return false;
        if (isNowMode) return true;
        if (isSameNightSearch && !res.hasAnyFutureEta) return true;
        if (!res.hasRemark) return false;
        if (isLastBusPassedRemark(res.remarkText) && !isSameNightSearch) {
          return false;
        }
        return true;
      });
      if (allDown) {
        checks.forEach((b) => labels.push(b.label));
      }
    });
    return labels;
  }, [canFetchEta, busChecks, etaResults, isNowMode, targetDepartMs, nowMs]);

  const hasNoCurrentEta = missingRoutes.length > 0;
  const noEtaLabel =
    busChecks.length > 1 && missingRoutes.length > 0
      ? `${t("暫無即時預報")} (${missingRoutes.join(", ")})`
      : t("暫無即時預報");

  // Forward-check every leg against arrival time to detect missed last-bus connections
  const missedConnection = useMemo(() => {
    void walkCacheVersion;
    if (!canFetchEta) return null;
    let cursor = departAnchorMs;
    let tIdx = 0;
    for (const leg of itinerary.legs) {
      if (leg.type === "walk") {
        const routed = getCachedWalkRoute(leg.from, leg.to);
        cursor += (routed ? routed.durationMin : leg.estMin) * 60000;
        continue;
      }
      const legChecks = busChecks.filter((b) => b.legIdx === tIdx++);
      const loaded = legChecks
        .map((b) => etaResults[b.key])
        .filter((res): res is EtaCheckResult => Boolean(res));
      const allLoaded =
        legChecks.length > 0 && loaded.length === legChecks.length;
      const allLiveMs = loaded.flatMap((res) => res.etaMsList);
      const catchableMs = allLiveMs.filter((ms) => ms >= cursor);
      if (allLoaded && allLiveMs.length > 0 && catchableMs.length === 0) {
        return {
          legIdx: tIdx - 1,
          labels: legChecks.map((b) => b.label),
          lastEtaMs: Math.max(...allLiveMs),
        };
      }
      const boardMs =
        catchableMs.length > 0 ? Math.min(...catchableMs) : cursor;
      cursor = boardMs + (leg.estRideMin + 1) * 60000;
    }
    return null;
  }, [
    walkCacheVersion,
    canFetchEta,
    departAnchorMs,
    itinerary.legs,
    busChecks,
    etaResults,
  ]);

  useEffect(() => {
    onMissedConnectionChange?.(
      itinerary.id,
      Boolean(missedConnection),
      missedConnection?.legIdx === 0
    );
  }, [onMissedConnectionChange, itinerary.id, missedConnection]);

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
    const leaveMs =
      earliestCatchableEtaMs !== null
        ? Math.max(
            departAnchorMs,
            earliestCatchableEtaMs - initialWalkMin * 60000
          )
        : departAnchorMs;
    const arriveMs = leaveMs + displayTotalMin * 60000;
    return `${formatClockTime(new Date(leaveMs))} – ${formatClockTime(
      new Date(arriveMs)
    )}`;
  }, [
    isActive,
    departAnchorMs,
    earliestCatchableEtaMs,
    initialWalkMin,
    displayTotalMin,
    t,
  ]);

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
          />
        ))}
      <Box sx={topLineSx}>
        <RouteBadgeChain legs={itinerary.legs} legOptions={legOptions} />
        <Typography component="span" sx={durationSx}>
          {displayTotalMin} {t("分鐘")}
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
                        {formatEtaDisplay(item.etaMs, nowMs, t, useExact)}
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

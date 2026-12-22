import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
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
  ETA_RELOAD_COOLDOWN_MS,
  ETA_STALE_RELOAD_MS,
  LeaveTimeMode,
  SearchItinerary,
  SearchTransitLeg,
  formatClockTime,
  formatEtaDisplay,
  formatFare,
  getRouteStopsForCompany,
  isNearEnoughForLiveEta,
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
}

interface EtaCheckItem {
  key: string;
  label: string;
  isPrimary: boolean;
}

interface EtaCheckResult {
  hasEta: boolean;
  nextEtaMs: number | null;
  hasRemark: boolean;
}

const BusEtaProbe = ({
  routeKey,
  disabled,
  isNowMode,
  minEtaMs,
  onResult,
  onUnavailable,
  onAvailabilityChange,
}: {
  routeKey: string;
  disabled: boolean;
  isNowMode: boolean;
  minEtaMs: number | null;
  onResult: (key: string, result: EtaCheckResult) => void;
  onUnavailable?: (key: string) => void;
  onAvailabilityChange?: (key: string, hasEta: boolean) => void;
}) => {
  const [reloadKey, setReloadKey] = useState(0);
  const lastReloadAtRef = useRef(0);
  const etas = useEtas(routeKey, disabled, reloadKey);

  useEffect(() => {
    if (disabled || etas === null) return;
    const nowMs = Date.now();
    const candidates = etas
      .filter((e) => e.eta)
      .map((e) => new Date(e.eta).getTime())
      .filter((ms) => Number.isFinite(ms))
      .filter((ms) => (isNowMode || minEtaMs === null ? true : ms >= minEtaMs));

    const nextEtaMs = candidates.length > 0 ? candidates[0] : null;
    const hasRemark =
      etas.length > 0 &&
      etas.every((e) => !e.eta) &&
      Boolean(etas[0].remark?.zh || etas[0].remark?.en);

    if (
      isNowMode &&
      nextEtaMs !== null &&
      nowMs - nextEtaMs > ETA_STALE_RELOAD_MS &&
      nowMs - lastReloadAtRef.current > ETA_RELOAD_COOLDOWN_MS
    ) {
      lastReloadAtRef.current = nowMs;
      setReloadKey((n) => n + 1);
    }

    if (isNowMode) {
      onAvailabilityChange?.(routeKey, nextEtaMs !== null);
      if (nextEtaMs === null && hasRemark) {
        onUnavailable?.(routeKey);
      }
    }

    onResult(routeKey, { hasEta: nextEtaMs !== null, nextEtaMs, hasRemark });
  }, [
    routeKey,
    disabled,
    isNowMode,
    minEtaMs,
    etas,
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
            isPrimary: tIdx === 0 && cand.key === leg.key,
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
        cur.nextEtaMs === result.nextEtaMs &&
        cur.hasRemark === result.hasRemark
      ) {
        return prev;
      }
      return { ...prev, [key]: result };
    });
  }, []);

  const primaryCheck = busChecks.find((b) => b.isPrimary) ?? busChecks[0];
  const nextEtaMs =
    canFetchEta && primaryCheck
      ? (etaResults[primaryCheck.key]?.nextEtaMs ?? null)
      : null;

  const missingRoutes = useMemo(() => {
    if (!canFetchEta) return [];
    return busChecks
      .filter((b) => {
        const res = etaResults[b.key];
        if (!res || res.hasEta) return false;
        return isNowMode || res.hasRemark;
      })
      .map((b) => b.label);
  }, [canFetchEta, busChecks, etaResults, isNowMode]);

  const hasNoCurrentEta = missingRoutes.length > 0;
  const noEtaLabel =
    busChecks.length > 1 && missingRoutes.length > 0
      ? `${t("暫無即時預報")} (${missingRoutes.join(", ")})`
      : t("暫無即時預報");

  const fromStopName = useMemo(() => {
    if (!firstLeg) return "";
    const route = routeList[firstLeg.routeId];
    if (!route) return "";
    const stops = getRouteStopsForCompany(route.stops, firstLeg.co);
    const sid = stops[onSeq];
    return sid && stopList[sid] ? stopList[sid].name[language] : "";
  }, [firstLeg, onSeq, routeList, stopList, language]);

  const timeSpan = useMemo(() => {
    if (!isActive) return t("非服務時間路線");
    const base =
      nextEtaMs !== null && isNowMode
        ? nextEtaMs
        : nextEtaMs !== null
          ? nextEtaMs
          : (baseTimestamp ?? Date.now());
    const arrive = new Date(base + itinerary.estTotalMin * 60000);
    return `${formatClockTime(new Date(base))} – ${formatClockTime(arrive)}`;
  }, [isActive, baseTimestamp, nextEtaMs, isNowMode, itinerary.estTotalMin, t]);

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
      : `${itinerary.transfers} ${t("轉車")}`;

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
            minEtaMs={isNowMode ? null : targetDepartMs}
            onResult={handleEtaResult}
            onUnavailable={onUnavailableRoute}
            onAvailabilityChange={onEtaAvailabilityChange}
          />
        ))}
      <Box sx={topLineSx}>
        <RouteBadgeChain legs={itinerary.legs} legOptions={legOptions} />
        <Typography component="span" sx={durationSx}>
          {itinerary.estTotalMin} {t("分鐘")}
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
          ) : nextEtaMs !== null ? (
            <>
              <Typography component="span" sx={etaHighlightSx}>
                {formatEtaDisplay(nextEtaMs, nowMs, t)}
              </Typography>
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

      {isActive && isOnline && nextEtaMs !== null && hasNoCurrentEta && (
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
  alignItems: "center",
  justifyContent: "space-between",
  gap: 1,
};

const etaLineSx: SxProps<Theme> = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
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

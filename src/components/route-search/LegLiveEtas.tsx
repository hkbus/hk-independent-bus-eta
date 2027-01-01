import { useContext, useEffect, useMemo, useState } from "react";
import { Box, Typography } from "@mui/material";
import { WarningAmberRounded as WarningIcon } from "@mui/icons-material";
import type { Freq } from "hk-bus-eta";
import { useTranslation } from "react-i18next";
import DbContext from "../../context/DbContext";
import { useEtas } from "../../hooks/useEtas";
import useOnline from "../../hooks/useOnline";
import useLanguage from "../../hooks/useTranslation";
import {
  getContinuationSchedule,
  getScheduledDepartures,
} from "../../timetable";
import { metaSx } from "./timelineSx";
import {
  LeaveTimeMode,
  formatClockTime,
  formatEtaDisplay,
  isBeforeMinute,
  isLastBusPassedRemark,
  isNearEnoughForLiveEta,
  isSameNightWindow,
  shouldUseExactEtaFormat,
} from "./types";

const TRANSFER_ETA_LEAD_MS = 10 * 60 * 1000;
const RECENT_MISS_WINDOW_MS = 10 * 60 * 1000;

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

  // In arrive-by mode (first leg), any non-departed bus >= nowMs can still get
  // you there early; only strike out ETAs that have physically become unreachable.
  const catchableRefMs =
    leaveTimeMode === "arrive" && !isTransfer ? nowMs : departMs;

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
    const recentBefore = filtered.filter(
      (e) =>
        isBeforeMinute(e.etaMs, catchableRefMs) &&
        catchableRefMs - e.etaMs <= RECENT_MISS_WINDOW_MS
    );
    const catchable = filtered.filter(
      (e) => !isBeforeMinute(e.etaMs, catchableRefMs)
    );
    if (catchable.length === 0) {
      return recentBefore.slice(-1);
    }
    const maxBefore =
      catchable.length >= 3 ? 0 : Math.min(1, recentBefore.length);
    return recentBefore
      .slice(maxBefore === 0 ? recentBefore.length : -maxBefore)
      .concat(catchable)
      .slice(0, 3);
  }, [
    etas,
    isTransfer,
    isNowMode,
    leaveTimeMode,
    nowMs,
    departMs,
    catchableRefMs,
  ]);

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
      if (continuationMs !== null || scheduledTimes.length > 0) {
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
          (e) => !isBeforeMinute(e.etaMs, catchableRefMs)
        );
        return validMs.map((e, idx) => {
          const clock = formatClockTime(new Date(e.etaMs));
          const text = useExact
            ? clock
            : `${formatEtaDisplay(e.etaMs, nowMs, t, false, language)} (${clock})`;
          const beforeArrival = isBeforeMinute(e.etaMs, catchableRefMs);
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

export default LegLiveEtas;

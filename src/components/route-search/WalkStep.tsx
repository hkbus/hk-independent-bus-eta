import { Box, SxProps, Theme, Typography } from "@mui/material";
import {
  DirectionsWalk as WalkIcon,
  Place as PlaceIcon,
  Schedule as ScheduleIcon,
  WarningAmberRounded as WarningIcon,
} from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import useLanguage from "../../hooks/useTranslation";
import type { LegTime } from "./itineraryTimeline";
import {
  dottedLineSx,
  spineColSx,
  stepRowSx,
  stopTitleSx,
  timeGutterSx,
  walkInfoSx,
} from "./timelineSx";
import {
  LONG_WAIT_WARN_MIN,
  LeaveTimeMode,
  SearchLeg,
  SearchWalkLeg,
  formatClockTime,
  formatDisplayName,
  formatDuration,
} from "./types";
import type { WalkRouteResult } from "./walkRouter";

interface WalkStepProps {
  leg: SearchWalkLeg;
  idx: number;
  legs: SearchLeg[];
  legTimes: LegTime[];
  routed?: WalkRouteResult;
  startLabel: string;
  endLabel: string;
  isStartCurrentLocation: boolean;
  leaveTimeMode: LeaveTimeMode;
  anchorNowMs: number;
  hasEstimatedTime: boolean;
}

/** A walk plus the wait before the next ride; the last walk ends at the destination pin. */
const WalkStep = ({
  leg,
  idx,
  legs,
  legTimes,
  routed,
  startLabel,
  endLabel,
  isStartCurrentLocation,
  leaveTimeMode,
  anchorNowMs,
  hasEstimatedTime,
}: WalkStepProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const times = legTimes[idx];
  const isFirst = idx === 0;
  const isLast = idx === legs.length - 1;
  const displayMin = routed ? routed.durationMin : leg.estMin;
  const displayMeters = routed ? routed.distanceMeters : leg.distanceMeters;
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

  if (isFirst && isLast) {
    return (
      <Box>
        <Box sx={stepRowSx}>
          <Typography component="span" sx={timeGutterSx}>
            {times.isEstimated ? "~" : ""}
            {times.start}
          </Typography>
          <Box sx={spineColSx}>
            <Box sx={walkDotSx(true, isStartCurrentLocation)} />
            <Box sx={{ ...dottedLineSx, minHeight: 36 }} />
          </Box>
          <Box sx={{ pb: 1.5, minWidth: 0 }}>
            <Typography sx={stopTitleSx}>
              {formatDisplayName(startLabel)}
            </Typography>
            {walkDetail}
          </Box>
        </Box>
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

  if (isLast) {
    return (
      <Box>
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

  const prevLeg = legs[idx - 1];
  const nextLeg = legs[idx + 1];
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
    (isMtrToMtr ? leg.distanceMeters < 200 : displayMeters < 100);
  const title = isFirst
    ? formatDisplayName(startLabel)
    : isInStationTransfer
      ? t("站內轉乘")
      : t("步行至下一站");

  const nextTimes = legTimes[idx + 1];
  const hasWaitStep = Boolean(nextTimes && nextTimes.waitMin >= 1);

  return (
    <Box>
      <Box sx={stepRowSx}>
        <Typography component="span" sx={timeGutterSx}>
          {times.isEstimated || (isFirst && hasEstimatedTime) ? "~" : ""}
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
              times.startMs < anchorNowMs - 60000)) && (
            <Box
              sx={{
                ...walkInfoSx,
                color: (theme) =>
                  theme.palette.mode === "dark" ? "#fca5a5" : "#b91c1c",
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
          const isLongWait = nextTimes.waitMin >= LONG_WAIT_WARN_MIN;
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
                <Typography sx={stopTitleSx}>{t("候車")}</Typography>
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
                    <WarningIcon sx={{ fontSize: 14, flexShrink: 0 }} />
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
};

export default WalkStep;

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

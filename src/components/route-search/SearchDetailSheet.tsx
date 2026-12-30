import {
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import { Box, Link, SxProps, Theme, Typography } from "@mui/material";
import {
  OpenInNew as OpenInNewIcon,
  WarningAmberRounded as WarningIcon,
} from "@mui/icons-material";
import type { Location } from "hk-bus-eta";
import { useTranslation } from "react-i18next";
import AppContext from "../../context/AppContext";
import DbContext from "../../context/DbContext";
import useGeolocation from "../../hooks/useGeolocation";
import RouteBadgeChain from "./RouteBadgeChain";
import TransitStep from "./TransitStep";
import WalkStep from "./WalkStep";
import {
  getItineraryTotalFare,
  getMtrFaresVersion,
  subscribeMtrFares,
} from "./mtrFares";
import { getHoverSurface, getSelectedRowBg } from "./surfaceTheme";
import { compareLinkSx, metaSx } from "./timelineSx";
import {
  LeaveTimeMode,
  SearchItinerary,
  SearchTransitLeg,
  formatFare,
} from "./types";
import useItineraryTimeline from "./useItineraryTimeline";
import { findUserOnItinerary } from "./userLocationOnRoute";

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
  focusedLegIdx?: number | null;
  /** Makes each step clickable to focus it on the map. */
  onLegClick?: (legIdx: number) => void;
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
  focusedLegIdx = null,
  onLegClick,
}: SearchDetailSheetProps) => {
  const { openUrl, geoPermission, manualGeolocation } = useContext(AppContext);
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const hasLiveLocation =
    geoPermission === "granted" || Boolean(manualGeolocation);
  const userLocation = useGeolocation(hasLiveLocation);
  const { t } = useTranslation();
  const mtrFaresVersion = useSyncExternalStore(
    subscribeMtrFares,
    getMtrFaresVersion
  );
  const { legTimes, walkLegExits, getRoutedWalk, handleLegEtas, anchorNowMs } =
    useItineraryTimeline({
      itinerary,
      legOptions,
      startLocation,
      endLocation,
      baseTimestamp,
      targetArriveMs,
      leaveTimeMode,
    });

  const userRouteMatch = useMemo(() => {
    if (!hasLiveLocation) return null;
    let transitIdx = 0;
    const displayLegs = itinerary.legs.map((leg) => {
      if (leg.type !== "transit") return leg;
      const alt = legOptions?.[transitIdx++]?.[0];
      return alt ?? leg;
    });
    return findUserOnItinerary(userLocation, displayLegs, routeList, stopList);
  }, [hasLiveLocation, userLocation, itinerary.legs, legOptions, routeList, stopList]);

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
        {itinerary.legs.map((leg, idx) => {
          const stepProps = {
            sx: onLegClick && legSx(idx === focusedLegIdx),
            onClick: (e: MouseEvent<HTMLElement>) => {
              if ((e.target as Element).closest("a, button")) return;
              onLegClick?.(idx);
            },
          };
          if (leg.type === "walk") {
            return (
              <Box key={`walk-${idx}`} {...stepProps}>
                <WalkStep
                  leg={leg}
                  idx={idx}
                  legs={itinerary.legs}
                  legTimes={legTimes}
                  routed={getRoutedWalk(idx, leg)}
                  startLabel={startLabel}
                  endLabel={endLabel}
                  isStartCurrentLocation={isStartCurrentLocation}
                  leaveTimeMode={leaveTimeMode}
                  anchorNowMs={anchorNowMs}
                  hasEstimatedTime={hasEstimatedTime}
                />
              </Box>
            );
          }
          const transitIdx = itinerary.legs
            .slice(0, idx)
            .filter((l) => l.type === "transit").length;
          return (
            <Box key={leg.key} {...stepProps}>
              <TransitStep
                leg={leg}
                idx={idx}
                legs={itinerary.legs}
                options={legOptions?.[transitIdx]}
                times={legTimes[idx]}
                walkLegExits={walkLegExits}
                isTransfer={transitIdx > 0}
                leaveTimeMode={leaveTimeMode}
                itineraryDepartMs={baseTimestamp}
                userPosition={
                  userRouteMatch?.legIdx === idx
                    ? userRouteMatch.position
                    : null
                }
                onEtaList={handleLegEtas}
              />
            </Box>
          );
        })}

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
  borderBottomColor: (t) => t.palette.divider,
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

const legSx = (isFocused: boolean): SxProps<Theme> => ({
  cursor: "pointer",
  borderRadius: "8px",
  backgroundColor: isFocused ? getSelectedRowBg : undefined,
  "@media (hover: hover)": {
    "&:hover": { backgroundColor: getHoverSurface },
  },
});

const timelineSx: SxProps<Theme> = {
  px: 2,
  py: 2,
};

const compareFooterSx: SxProps<Theme> = {
  mt: 1.5,
  pt: 1.5,
  borderTopWidth: "1px",
  borderTopStyle: "solid",
  borderTopColor: (t) => t.palette.divider,
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: 1,
};

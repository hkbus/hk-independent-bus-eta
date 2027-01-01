import { Fragment, useContext, useState } from "react";
import {
  Box,
  ButtonBase,
  Link,
  SxProps,
  Theme,
  Typography,
} from "@mui/material";
import {
  KeyboardArrowDown as ArrowDownIcon,
  KeyboardArrowUp as ArrowUpIcon,
} from "@mui/icons-material";
import type { Company } from "hk-bus-eta";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import DbContext from "../../context/DbContext";
import useLanguage from "../../hooks/useTranslation";
import { estimateStopOffsetMin } from "../../timetable";
import { getLineColor } from "../../utils";
import LegLiveEtas from "./LegLiveEtas";
import MtrExitBadge from "./MtrExitBadge";
import MtrGuideLink from "./MtrGuideLink";
import TransitOption from "./TransitOption";
import type { LegTime } from "./itineraryTimeline";
import type { WalkLegMtrExits } from "./mtrExits";
import { getDisplayLegFare } from "./mtrFares";
import {
  badgeSx,
  detailLinkSx,
  dottedLineSx,
  metaSx,
  spineColSx,
  stepRowSx,
  stopTitleSx,
  timeGutterSx,
} from "./timelineSx";
import {
  LeaveTimeMode,
  SearchLeg,
  SearchTransitLeg,
  formatDisplayName,
  formatFare,
  getBadgeTextColor,
  getReadableLineColor,
  getRouteStopsForCompany,
} from "./types";
import { getSheetBg } from "./surfaceTheme";
import {
  type UserRoutePosition,
  getUserDotProgress,
} from "./userLocationOnRoute";

interface TransitStepProps {
  leg: SearchTransitLeg;
  idx: number;
  legs: SearchLeg[];
  options?: SearchTransitLeg[];
  times: LegTime;
  walkLegExits: Map<number, WalkLegMtrExits>;
  isTransfer: boolean;
  leaveTimeMode: LeaveTimeMode;
  itineraryDepartMs?: number;
  userPosition?: UserRoutePosition | null;
  onEtaList: (legKey: string, etaList: number[]) => void;
}

/** One ride: boarding stop, route or interchangeable routes, stops passed, alighting stop. */
const TransitStep = ({
  leg,
  idx,
  legs,
  options,
  times,
  walkLegExits,
  isTransfer,
  leaveTimeMode,
  itineraryDepartMs,
  userPosition = null,
  onEtaList,
}: TransitStepProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const [isOpen, setIsOpen] = useState(false);

  const altLegs = options && options.length > 0 ? options : [leg];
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
  const onName = formatDisplayName(stopList[onStopId]?.name[language] ?? "");
  const offName = formatDisplayName(stopList[offStopId]?.name[language] ?? "");
  const companies = (route.co ?? [displayLeg.co]) as Company[];
  const lineColor = getReadableLineColor(
    companies,
    displayLeg.route,
    getLineColor(companies, displayLeg.route)
  );

  const boardExit =
    displayLeg.co === "mtr" ? walkLegExits.get(idx - 1)?.toExit : undefined;
  const alightExit =
    displayLeg.co === "mtr" ? walkLegExits.get(idx + 1)?.fromExit : undefined;

  const totalLegStops = Math.max(1, offSeq - onSeq + 1);
  const isUserAtBoarding =
    userPosition?.kind === "at" && userPosition.stopIdx === 0;
  const isUserAtAlighting =
    userPosition?.kind === "at" && userPosition.stopIdx === totalLegStops - 1;
  const isUserInMiddle = Boolean(
    userPosition && !isUserAtBoarding && !isUserAtAlighting
  );
  const showDotOnCollapsedSpine =
    isUserInMiddle && (!isOpen || intermediateIds.length === 0);
  const spineDotPct = userPosition
    ? Math.max(
        18,
        Math.min(82, getUserDotProgress(userPosition, totalLegStops) * 100)
      )
    : 50;

  const userLocationBadge = (
    <Box component="span" sx={userLocationBadgeSx}>
      <Box component="span" sx={userInlineDotSx} />
      {t("你的位置")}
    </Box>
  );

  return (
    <Box>
      <Box sx={stepRowSx}>
        <Typography
          component="span"
          sx={{
            ...timeGutterSx,
            fontWeight: times.isEstimated ? 500 : 600,
            color: times.isEstimated ? "text.secondary" : "text.primary",
          }}
        >
          {times.isEstimated ? "~" : ""}
          {times.start}
        </Typography>
        <Box sx={spineColSx}>
          {isUserAtBoarding ? (
            <Box sx={userSpineDotSx} aria-label={t("你的位置")} />
          ) : (
            <Box sx={transitDotSx(lineColor)} />
          )}
          <Box sx={{ ...solidLineSx, backgroundColor: lineColor }}>
            {showDotOnCollapsedSpine && (
              <Box
                sx={userOnLineDotSx(spineDotPct)}
                aria-label={t("你的位置")}
              />
            )}
          </Box>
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
              {boardExit && <MtrExitBadge exit={boardExit} />}
              {isUserAtBoarding && userLocationBadge}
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
              {altLegs.map((altLeg) => (
                <TransitOption
                  key={altLeg.key}
                  leg={altLeg}
                  legIdx={idx}
                  legs={legs}
                  onName={onName}
                  offName={offName}
                  isTransfer={isTransfer}
                  leaveTimeMode={leaveTimeMode}
                  itineraryDepartMs={itineraryDepartMs}
                  targetDepartMs={times.rawStartMs}
                  onEtaList={onEtaList}
                />
              ))}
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
                  const displayFare = getDisplayLegFare(legs, idx, leg);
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
                itineraryDepartMs={itineraryDepartMs}
                targetDepartMs={times.rawStartMs}
                isTransfer={isTransfer}
                onEtaList={onEtaList}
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
                <MtrGuideLink
                  route={leg.route}
                  onStopId={onStopId}
                  offStopId={offStopId}
                  onName={onName}
                  offName={offName}
                />
              )}
            </Box>
          )}

          {intermediateIds.length > 0 ? (
            <Box sx={{ mt: 0.75 }}>
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 0.75,
                }}
              >
                <ButtonBase
                  onClick={() => setIsOpen((prev) => !prev)}
                  sx={stopsToggleSx}
                >
                  <span>
                    {t("乘搭")} {offSeq - onSeq} {t("個站")}（
                    {isGrouped ? leg.estRideMin : displayLeg.estRideMin}{" "}
                    {t("分鐘")}）
                  </span>
                  {isOpen ? (
                    <ArrowUpIcon sx={{ fontSize: 16 }} />
                  ) : (
                    <ArrowDownIcon sx={{ fontSize: 16 }} />
                  )}
                </ButtonBase>
                {showDotOnCollapsedSpine && userLocationBadge}
              </Box>
              {isOpen && (
                <Box component="ul" sx={stopsListSx(lineColor)}>
                  {userPosition?.kind === "between" &&
                    userPosition.fromIdx === 0 && (
                      <Box component="li" sx={stopItemSx}>
                        <Box component="span" sx={userStopDotSx} />
                        {userLocationBadge}
                      </Box>
                    )}
                  {intermediateIds.map((sid, sIdx) => {
                    const localIdx = sIdx + 1;
                    const isHere =
                      userPosition?.kind === "at" &&
                      userPosition.stopIdx === localIdx;
                    const isBetweenAfter =
                      userPosition?.kind === "between" &&
                      userPosition.fromIdx === localIdx;
                    return (
                      <Fragment key={`${sid}-${sIdx}`}>
                        <Box component="li" sx={stopItemSx}>
                          <Box
                            component="span"
                            sx={
                              isHere ? userStopDotSx : stopMiniDotSx(lineColor)
                            }
                          />
                          <Box
                            component="span"
                            sx={{
                              display: "inline-flex",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: 0.75,
                              color: isHere ? "text.primary" : undefined,
                              fontWeight: isHere ? 600 : undefined,
                            }}
                          >
                            {formatDisplayName(
                              stopList[sid]?.name[language] ?? sid
                            )}
                            {isHere && userLocationBadge}
                          </Box>
                        </Box>
                        {isBetweenAfter && (
                          <Box component="li" sx={stopItemSx}>
                            <Box component="span" sx={userStopDotSx} />
                            {userLocationBadge}
                          </Box>
                        )}
                      </Fragment>
                    );
                  })}
                </Box>
              )}
            </Box>
          ) : (
            <Box
              sx={{
                mt: 0.75,
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 0.75,
              }}
            >
              <Typography sx={metaSx}>
                {t("乘搭")} {Math.max(1, offSeq - onSeq)} {t("個站")}（
                {isGrouped ? leg.estRideMin : displayLeg.estRideMin} {t("分鐘")}
                ）
              </Typography>
              {showDotOnCollapsedSpine && userLocationBadge}
            </Box>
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
          {isUserAtAlighting ? (
            <Box sx={userSpineDotSx} aria-label={t("你的位置")} />
          ) : (
            <Box sx={transitDotSx(lineColor)} />
          )}
          <Box
            sx={(() => {
              const nextLeg = legs[idx + 1];
              return nextLeg &&
                nextLeg.type === "walk" &&
                idx + 1 === legs.length - 1 &&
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
          {alightExit && <MtrExitBadge exit={alightExit} />}
          {isUserAtAlighting && userLocationBadge}
        </Box>
      </Box>
    </Box>
  );
};

export default TransitStep;

const USER_LOCATION_BLUE = "#1a73e8";

const transitDotSx = (color: string): SxProps<Theme> => ({
  width: 12,
  height: 12,
  borderRadius: "50%",
  mt: "4px",
  flexShrink: 0,
  position: "relative",
  zIndex: 1,
  backgroundColor: getSheetBg,
  border: `3px solid ${color}`,
});

const userSpineDotSx: SxProps<Theme> = {
  width: 14,
  height: 14,
  borderRadius: "50%",
  mt: "3px",
  flexShrink: 0,
  position: "relative",
  zIndex: 2,
  backgroundColor: USER_LOCATION_BLUE,
  border: "2.5px solid #ffffff",
  boxShadow: "0 0 0 3px rgba(26, 115, 232, 0.25)",
};

const userOnLineDotSx = (topPct: number): SxProps<Theme> => ({
  width: 13,
  height: 13,
  borderRadius: "50%",
  position: "absolute",
  top: `${topPct}%`,
  left: "50%",
  transform: "translate(-50%, -50%)",
  zIndex: 2,
  backgroundColor: USER_LOCATION_BLUE,
  border: "2px solid #ffffff",
  boxShadow: "0 0 0 3px rgba(26, 115, 232, 0.25)",
});

const userInlineDotSx: SxProps<Theme> = {
  width: 7,
  height: 7,
  borderRadius: "50%",
  backgroundColor: USER_LOCATION_BLUE,
  flexShrink: 0,
};

const userLocationBadgeSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
  px: "6px",
  py: "1px",
  borderRadius: "999px",
  fontSize: "0.68rem",
  fontWeight: 600,
  lineHeight: 1.4,
  whiteSpace: "nowrap",
  color: (t) => (t.palette.mode === "dark" ? "#8ab4f8" : USER_LOCATION_BLUE),
  backgroundColor: (t) =>
    t.palette.mode === "dark"
      ? "rgba(138, 180, 248, 0.16)"
      : "rgba(26, 115, 232, 0.1)",
};

const solidLineSx: SxProps<Theme> = {
  width: "5px",
  flex: 1,
  minHeight: 48,
  mt: "-4px",
  mb: "-7px",
  position: "relative",
  zIndex: 0,
};

const stopHeaderSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: 1,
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

const stopsListSx = (color: string): SxProps<Theme> => ({
  m: 0,
  mt: 0.75,
  pl: "18px",
  position: "relative",
  display: "flex",
  flexDirection: "column",
  gap: 0.65,
  fontSize: "0.78rem",
  color: "text.secondary",
  listStyle: "none",
  "&::before": {
    content: '""',
    position: "absolute",
    left: "5px",
    top: "6px",
    bottom: "6px",
    width: "2px",
    borderRadius: "1px",
    backgroundColor: color,
    opacity: 0.45,
  },
});

const stopItemSx: SxProps<Theme> = {
  position: "relative",
  display: "flex",
  alignItems: "center",
  minHeight: 18,
};

const stopMiniDotSx = (color: string): SxProps<Theme> => ({
  position: "absolute",
  left: "-16px",
  top: "50%",
  transform: "translateY(-50%)",
  boxSizing: "border-box",
  width: 8,
  height: 8,
  borderRadius: "50%",
  backgroundColor: getSheetBg,
  border: `2px solid ${color}`,
});

const userStopDotSx: SxProps<Theme> = {
  position: "absolute",
  left: "-18px",
  top: "50%",
  transform: "translateY(-50%)",
  boxSizing: "border-box",
  width: 12,
  height: 12,
  borderRadius: "50%",
  backgroundColor: USER_LOCATION_BLUE,
  border: "2px solid #ffffff",
  boxShadow: "0 0 0 2.5px rgba(26, 115, 232, 0.25)",
  zIndex: 1,
};

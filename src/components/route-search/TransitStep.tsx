import { useContext, useState } from "react";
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
              {boardExit && <MtrExitBadge exit={boardExit} />}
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
              {isOpen && (
                <Box component="ul" sx={stopsListSx}>
                  {intermediateIds.map((sid, sIdx) => (
                    <Box component="li" key={`${sid}-${sIdx}`}>
                      {formatDisplayName(stopList[sid]?.name[language] ?? sid)}
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          ) : (
            <Typography sx={{ ...metaSx, mt: 0.75 }}>
              {t("乘搭")} {Math.max(1, offSeq - onSeq)} {t("個站")}（
              {isGrouped ? leg.estRideMin : displayLeg.estRideMin} {t("分鐘")}）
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
        </Box>
      </Box>
    </Box>
  );
};

export default TransitStep;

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

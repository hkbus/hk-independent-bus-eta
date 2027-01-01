import { useContext } from "react";
import { Box, Link, Typography } from "@mui/material";
import type { Company } from "hk-bus-eta";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import DbContext from "../../context/DbContext";
import useLanguage from "../../hooks/useTranslation";
import { estimateStopOffsetMin } from "../../timetable";
import { getLineColor } from "../../utils";
import LegLiveEtas from "./LegLiveEtas";
import MtrGuideLink from "./MtrGuideLink";
import { getDisplayLegFare } from "./mtrFares";
import { badgeSx, detailLinkSx, metaSx } from "./timelineSx";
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

interface TransitOptionProps {
  leg: SearchTransitLeg;
  legIdx: number;
  legs: SearchLeg[];
  onName: string;
  offName: string;
  isTransfer: boolean;
  leaveTimeMode: LeaveTimeMode;
  itineraryDepartMs?: number;
  targetDepartMs: number;
  onEtaList: (legKey: string, etaList: number[]) => void;
}

/** One of several interchangeable routes for the same ride. */
const TransitOption = ({
  leg,
  legIdx,
  legs,
  onName,
  offName,
  isTransfer,
  leaveTimeMode,
  itineraryDepartMs,
  targetDepartMs,
  onEtaList,
}: TransitOptionProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);

  const route = routeList[leg.routeId];
  if (!route) return null;
  const stops = getRouteStopsForCompany(route.stops, leg.co);
  const onSeq = leg.on;
  const onStopId = stops[onSeq];
  const companies = (route.co ?? [leg.co]) as Company[];
  const lineColor = getReadableLineColor(
    companies,
    leg.route,
    getLineColor(companies, leg.route)
  );
  return (
    <Box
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
              backgroundColor: lineColor,
              color: getBadgeTextColor(lineColor),
            }}
          >
            {leg.co === "mtr" ? t(leg.route) : leg.route}
          </Box>
          <Typography
            component="span"
            sx={{
              fontSize: "0.78rem",
              fontWeight: 500,
              color: "text.primary",
            }}
          >
            {t("往")} {formatDisplayName(route.dest[language])}
          </Typography>
          {(() => {
            const displayFare = getDisplayLegFare(legs, legIdx, leg);
            return (
              displayFare !== null && (
                <Typography
                  component="span"
                  sx={{
                    ...metaSx,
                    fontWeight: 500,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {formatFare(displayFare)}
                </Typography>
              )
            );
          })()}
        </Box>
        <Box sx={{ mt: 0.25 }}>
          <LegLiveEtas
            legKey={leg.key}
            routeId={leg.routeId}
            seq={onSeq}
            leaveTimeMode={leaveTimeMode}
            itineraryDepartMs={itineraryDepartMs}
            targetDepartMs={targetDepartMs}
            isTransfer={isTransfer}
            onEtaList={onEtaList}
            inline={true}
            freq={leg.co === "mtr" ? null : route.freq}
            isTerminus={onSeq === 0}
            stopOffsetMin={
              leg.co === "mtr"
                ? 0
                : estimateStopOffsetMin(leg.co, route, stopList, stops, onSeq)
            }
          />
          {leg.co === "mtr" && (
            <MtrGuideLink
              route={leg.route}
              onStopId={onStopId}
              offStopId={stops[leg.off]}
              onName={onName}
              offName={offName}
            />
          )}
        </Box>
      </Box>
      <Link
        component={RouterLink}
        to={`/${language}/route/${leg.routeId.toLowerCase()}/${onStopId},${onSeq}`}
        underline="none"
        sx={detailLinkSx}
      >
        {t("詳情")} ›
      </Link>
    </Box>
  );
};

export default TransitOption;

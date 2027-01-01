import { useContext, useEffect, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Box, SxProps, Theme } from "@mui/material";
import {
  DirectionsBus as BusIcon,
  Subway as SubwayIcon,
  Tram as TramIcon,
  DirectionsBoat as FerryIcon,
  DirectionsWalk as WalkIcon,
  ChevronRight as ChevronRightIcon,
} from "@mui/icons-material";
import type { Company } from "hk-bus-eta";
import DbContext from "../../context/DbContext";
import { getLineColor } from "../../utils";
import {
  SearchLeg,
  SearchTransitLeg,
  getBadgeTextColor,
  getReadableLineColor,
} from "./types";
import {
  fetchWalkRoute,
  getCachedWalkRoute,
  getWalkCacheVersion,
  subscribeWalkCache,
} from "./walkRouter";
import { getSubtleSurface } from "./surfaceTheme";

interface RouteBadgeChainProps {
  legs: SearchLeg[];
  /** Optional grouped alternative legs per transit leg index. */
  legOptions?: SearchTransitLeg[][];
}

const MAX_GROUP_BADGES = 4;

const isFerry = (co: Company) =>
  co === "sunferry" || co === "hkkf" || co === "fortuneferry";

export const ModeIcon = ({ co, sx }: { co: Company; sx?: SxProps<Theme> }) => {
  if (co === "mtr") return <SubwayIcon sx={sx} />;
  if (co === "lightRail") return <TramIcon sx={sx} />;
  if (isFerry(co)) return <FerryIcon sx={sx} />;
  return <BusIcon sx={sx} />;
};

const RouteBadgeChain = ({ legs, legOptions }: RouteBadgeChainProps) => {
  const {
    db: { routeList },
  } = useContext(DbContext);
  const { t } = useTranslation();
  // Re-read cached routed walking durations when walk routes resolve
  useSyncExternalStore(subscribeWalkCache, getWalkCacheVersion);

  const isWalkOnly =
    legs.length > 0 && legs.every((leg) => leg.type === "walk");

  useEffect(() => {
    legs.forEach((leg) => {
      if (
        leg.type !== "walk" ||
        leg.isMtrTransfer ||
        (!isWalkOnly && leg.distanceMeters < 25)
      ) {
        return;
      }
      if (!getCachedWalkRoute(leg.from, leg.to)) {
        void fetchWalkRoute(leg.from, leg.to);
      }
    });
  }, [legs, isWalkOnly]);

  // Show transit legs plus walk legs before first stop, at transfers, and after last stop
  const visible = legs.filter((leg) => {
    if (leg.type === "transit") return true;
    if (isWalkOnly) return true;
    if (leg.isMtrTransfer) return leg.estMin >= 4;
    const routed = getCachedWalkRoute(leg.from, leg.to);
    return (routed ? routed.distanceMeters : leg.distanceMeters) >= 30;
  });

  let transitIdx = 0;

  return (
    <Box sx={chainSx}>
      {visible.map((leg, idx) => {
        if (leg.type === "walk") {
          const routed = leg.isMtrTransfer
            ? null
            : getCachedWalkRoute(leg.from, leg.to);
          const walkMin = routed ? routed.durationMin : leg.estMin;
          return (
            <Box key={`w-${idx}`} sx={stepSx}>
              {idx > 0 && <ChevronRightIcon sx={chevSx} />}
              <Box sx={walkBadgeSx}>
                <WalkIcon sx={{ fontSize: 15 }} />
                <span>{walkMin}</span>
              </Box>
            </Box>
          );
        }

        const currentTransitIdx = transitIdx++;
        const groupLegs = legOptions?.[currentTransitIdx];
        const badges = groupLegs && groupLegs.length > 0 ? groupLegs : [leg];
        const shownBadges = badges.slice(0, MAX_GROUP_BADGES);
        const extraCount = badges.length - shownBadges.length;

        return (
          <Box key={leg.key} sx={stepSx}>
            {idx > 0 && <ChevronRightIcon sx={chevSx} />}
            <ModeIcon
              co={badges[0].co}
              sx={{ fontSize: 16, color: "text.secondary" }}
            />
            {shownBadges.map((badgeLeg) => {
              const companies = (routeList[badgeLeg.routeId]?.co ?? [
                badgeLeg.co,
              ]) as Company[];
              const bg = getReadableLineColor(
                companies,
                badgeLeg.route,
                getLineColor(companies, badgeLeg.route)
              );
              const fg = getBadgeTextColor(bg);
              return (
                <Box
                  key={badgeLeg.key}
                  component="span"
                  sx={{ ...lineBadgeSx, backgroundColor: bg, color: fg }}
                >
                  {badgeLeg.co === "mtr" ? t(badgeLeg.route) : badgeLeg.route}
                </Box>
              );
            })}
            {extraCount > 0 && (
              <Box component="span" sx={moreBadgeSx}>
                +{extraCount}
              </Box>
            )}
          </Box>
        );
      })}
    </Box>
  );
};

export default RouteBadgeChain;

const chainSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "3px",
  minWidth: 0,
};

const stepSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "3px",
};

const chevSx: SxProps<Theme> = {
  fontSize: 14,
  color: "text.disabled",
  mx: "-1px",
};

const lineBadgeSx: SxProps<Theme> = {
  px: "6px",
  py: "2px",
  borderRadius: "4px",
  color: "#ffffff",
  fontSize: "0.75rem",
  fontWeight: 700,
  lineHeight: 1.2,
  letterSpacing: "-0.01em",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
};

const moreBadgeSx: SxProps<Theme> = {
  px: "5px",
  py: "2px",
  borderRadius: "4px",
  fontSize: "0.7rem",
  fontWeight: 600,
  lineHeight: 1.2,
  color: "text.secondary",
  backgroundColor: getSubtleSurface,
  fontVariantNumeric: "tabular-nums",
};

const walkBadgeSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  gap: "2px",
  px: "5px",
  py: "2px",
  borderRadius: "5px",
  fontSize: "0.75rem",
  fontWeight: 500,
  fontVariantNumeric: "tabular-nums",
  color: "text.secondary",
  backgroundColor: getSubtleSurface,
  lineHeight: 1.2,
};

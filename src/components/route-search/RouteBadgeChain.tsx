import { useContext } from "react";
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
import { SearchLeg, getBadgeTextColor, getReadableLineColor } from "./types";

interface RouteBadgeChainProps {
  legs: SearchLeg[];
}

const isFerry = (co: Company) =>
  co === "sunferry" || co === "hkkf" || co === "fortuneferry";

export const ModeIcon = ({
  co,
  sx,
}: {
  co: Company;
  sx?: SxProps<Theme>;
}) => {
  if (co === "mtr") return <SubwayIcon sx={sx} />;
  if (co === "lightRail") return <TramIcon sx={sx} />;
  if (isFerry(co)) return <FerryIcon sx={sx} />;
  return <BusIcon sx={sx} />;
};

const RouteBadgeChain = ({ legs }: RouteBadgeChainProps) => {
  const {
    db: { routeList },
  } = useContext(DbContext);

  // Show transit legs plus walk legs before first stop, at transfers, and after last stop
  const visible = legs.filter((leg) => {
    if (leg.type === "transit") return true;
    return leg.distanceMeters >= 30;
  });

  return (
    <Box sx={chainSx}>
      {visible.map((leg, idx) => {
        if (leg.type === "walk") {
          return (
            <Box key={`w-${idx}`} sx={stepSx}>
              {idx > 0 && <ChevronRightIcon sx={chevSx} />}
              <Box sx={walkBadgeSx}>
                <WalkIcon sx={{ fontSize: 15 }} />
                <span>{leg.estMin}</span>
              </Box>
            </Box>
          );
        }

        const companies = (routeList[leg.routeId]?.co ?? [leg.co]) as Company[];
        const bg = getReadableLineColor(
          companies,
          leg.route,
          getLineColor(companies, leg.route)
        );
        const fg = getBadgeTextColor(bg);

        return (
          <Box key={leg.key} sx={stepSx}>
            {idx > 0 && <ChevronRightIcon sx={chevSx} />}
            <ModeIcon
              co={leg.co}
              sx={{ fontSize: 16, color: "text.secondary" }}
            />
            <Box
              component="span"
              sx={{ ...lineBadgeSx, backgroundColor: bg, color: fg }}
            >
              {leg.route}
            </Box>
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
  gap: "2px",
  minWidth: 0,
};

const stepSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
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
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#2a2a2a" : "#f1f3f4"),
  lineHeight: 1.2,
};

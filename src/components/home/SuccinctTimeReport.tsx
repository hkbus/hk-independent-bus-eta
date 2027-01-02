import {
  DeleteOutline as DeleteIcon,
  MyLocation as NearestIcon,
  Reorder as ReorderIcon,
} from "@mui/icons-material";
import {
  alpha,
  Box,
  Divider,
  IconButton,
  ListItem,
  ListItemText,
  SxProps,
  Theme,
  Typography,
} from "@mui/material";
import { Company, Eta, Location, RouteListEntry } from "hk-bus-eta";
import React, { useCallback, useContext, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import AppContext from "../../context/AppContext";
import { ManageMode } from "../../data";
import {
  getDistance,
  getDistanceWithUnit,
  getJoyYouFare,
  toProperCase,
  vibrate,
  routeSlug,
} from "../../utils";
import RouteNo from "../route-board/RouteNo";
import SuccinctEtas from "./SuccinctEtas";
import useLanguage from "../../hooks/useTranslation";
import DbContext from "../../context/DbContext";

interface DistAndFareProps {
  name: string;
  location: Location;
  fares: string[] | null;
  faresHoliday: string[] | null;
  joyYouFare: string;
  seq: number;
  isNearest: boolean;
}

const DistAndFare = ({
  name,
  location,
  fares,
  faresHoliday,
  joyYouFare,
  seq,
  isNearest,
}: DistAndFareProps) => {
  const { t } = useTranslation();
  const { geoPermission, geolocation, manualGeolocation } =
    useContext(AppContext);
  const _fareString = fares && fares[seq] ? "$" + fares[seq] : "";
  const _fareHolidayString =
    faresHoliday && faresHoliday[seq] ? "$" + faresHoliday[seq] : "";
  const fareString = [
    _fareString,
    _fareHolidayString,
    joyYouFare ? `$${joyYouFare}` : "",
  ]
    .filter((v) => v)
    .join(", ");

  const { distance, unit, decimalPlace } = getDistanceWithUnit(
    getDistance(location, manualGeolocation || geolocation.current)
  );

  if (geoPermission !== "granted" || location.lat === 0) {
    return <>{name + "　" + (fareString ? "(" + fareString + ")" : "")}</>;
  }

  return (
    <>
      {isNearest && (
        <NearestIcon sx={nearestIconSx} titleAccess={t("最近車站")} />
      )}
      {name +
        " - " +
        distance.toFixed(decimalPlace) +
        t(unit) +
        "　" +
        (fareString ? "(" + fareString + ")" : "")}
    </>
  );
};

interface SuccinctTimeReportProps {
  routeId: string;
  etas?: Eta[];
  mode?: ManageMode | "time";
  onDelete?: (e: React.MouseEvent<HTMLButtonElement, MouseEvent>) => void;
  // source list this row was drawn from; enables the nearest-following marker
  nearestFrom?: string[];
}

const SuccinctTimeReport = ({
  routeId,
  etas = undefined,
  mode = "time",
  onDelete = undefined,
  nearestFrom = undefined,
}: SuccinctTimeReportProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const { vibrateDuration } = useContext(AppContext);
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const [routeNo] = routeId.split("-");
  const [routeKey, seq] = routeId.split("/");
  // nearest-following ("star-the-line") row: its seq-less form is in the source
  // list but the formatHandling-resolved routeKey/seq is not, unlike a pinned row
  const src = nearestFrom ?? [];
  const isNearest = src.includes(routeKey) && !src.includes(routeId);
  const { co, stops, dest, fares, faresHoliday, serviceType } =
    routeList[routeKey] || DEFAULT_ROUTE;
  const stopId = getStops(co, stops)[parseInt(seq, 10)];
  const stop = stopList[stopId] || DEFAULT_STOP;
  const joyYouFare = useMemo<string>(
    () => getJoyYouFare(routeNo, co, fares, parseInt(seq, 10)),
    [co, fares, seq, routeNo]
  );

  const navigate = useNavigate();
  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      if (mode !== "time") return;
      vibrate(vibrateDuration);
      setTimeout(() => {
        navigate(`/${language}/route/${routeSlug(routeId)}`);
      }, 0);
    },
    [vibrateDuration, navigate, routeId, language, mode]
  );

  let isEndOfTrainLine = false;
  if (co[0] === "mtr") {
    isEndOfTrainLine = stops["mtr"].indexOf(stopId) + 1 >= stops["mtr"].length;
  } else if (co.includes("lightRail")) {
    isEndOfTrainLine =
      stops["lightRail"].indexOf(stopId) + 1 >= stops["lightRail"].length;
  }

  return (
    <>
      <ListItem
        onClick={handleClick}
        // rows navigate on click, so expose them as links to keyboard and AT users
        {...(mode === "time" && {
          role: "link",
          tabIndex: 0,
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === "Enter" && e.target === e.currentTarget)
              handleClick(e as unknown as React.MouseEvent);
          },
        })}
        sx={rootSx}
      >
        <ListItemText
          primary={
            <Box overflow="hidden">
              <RouteNo
                routeNo={language === "zh" ? t(routeNo) : routeNo}
                fontSize={co[0] === "mtr" ? "1.4667em" : undefined}
              />
              {parseInt(serviceType, 10) >= 2 && (
                <Typography variant="caption" sx={specialTripSx}>
                  {t("特別班")}
                </Typography>
              )}
            </Box>
          }
          secondary={
            <Typography component="div" variant="caption" sx={companySx}>
              {co.map((co) => t(co)).join("+")}
            </Typography>
          }
        />
        <ListItemText
          primary={
            <Typography
              component="div"
              variant="h6"
              color="textPrimary"
              sx={fromToWrapperSx}
            >
              <span>{t("往")}</span>
              <b>{toProperCase(dest[language])}</b>
            </Typography>
          }
          secondary={
            <DistAndFare
              name={toProperCase(stop.name[language])}
              location={stop.location}
              fares={fares}
              faresHoliday={faresHoliday}
              joyYouFare={joyYouFare}
              seq={parseInt(seq, 10)}
              isNearest={isNearest}
            />
          }
          secondaryTypographyProps={{
            component: "div",
            variant: "subtitle2",
          }}
          sx={routeDestSx}
        />
        {mode === "time" && (
          <SuccinctEtas
            routeId={routeId}
            value={etas}
            isEndOfTrainLine={isEndOfTrainLine}
          />
        )}
        {mode === "order" && (
          <Box sx={iconContainerSx}>
            <ReorderIcon />
          </Box>
        )}
        {mode === "edit" && (
          <Box sx={iconContainerSx}>
            <IconButton
              aria-label={t("移除")}
              onClick={(e) => onDelete && onDelete(e)}
            >
              <DeleteIcon />
            </IconButton>
          </Box>
        )}
      </ListItem>
      <Divider />
    </>
  );
};

const DEFAULT_ROUTE = {
  co: ["kmb"] as Company[],
  stops: { "": [""] },
  dest: { zh: "", en: "" },
  bound: "",
  nlbId: 0,
  fares: [],
  faresHoliday: [],
  route: "",
};
const DEFAULT_STOP = {
  location: { lat: 0, lng: 0 },
  name: { zh: "最近車站", en: "The nearest stop" },
};

export default SuccinctTimeReport;

// TODO: better handling on buggy data in database
const getStops = (co: Company[], stops: RouteListEntry["stops"]): string[] => {
  for (let i = 0; i < co.length; ++i) {
    if (co[i] in stops) {
      return stops[co[i]];
    }
  }
  return [];
};

const rootSx: SxProps<Theme> = {
  display: "grid",
  gap: (theme) => theme.spacing(1),
  gridTemplateColumns: "15% 1fr minmax(18%, max-content)",
  padding: (theme) => `${theme.spacing(0.5)} ${theme.spacing(1)}`,
  color: (theme) => theme.palette.text.primary,
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
  transition: "background-color 0.12s ease-out",
  "@media (hover: hover)": {
    "&:hover": {
      backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.06),
    },
  },
  "&:active": {
    backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.1),
  },
  "@media (prefers-reduced-motion: reduce)": {
    transition: "none",
  },
};

const routeDestSx: SxProps<Theme> = {
  overflow: "hidden",
};

const fromToWrapperSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "baseline",
  "& > span": {
    fontSize: "0.68em",
    marginRight: (theme) => theme.spacing(0.5),
  },
};

const iconContainerSx: SxProps<Theme> = {
  color: (theme) => theme.palette.text.primary,
  flex: 1,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const companySx: SxProps<Theme> = {
  color: (theme) => theme.palette.text.secondary,
  textOverflow: "ellipsis",
};

const specialTripSx: SxProps<Theme> = {
  color: (theme) => theme.palette.text.secondary,
  fontSize: "0.6em",
  marginLeft: "8px",
};

const nearestIconSx: SxProps<Theme> = {
  fontSize: "1.1429em",
  verticalAlign: "text-bottom",
  marginRight: "2px",
};

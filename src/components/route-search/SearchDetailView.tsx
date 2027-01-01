import { useCallback, useContext, useState } from "react";
import {
  Box,
  Button,
  IconButton,
  SxProps,
  Theme,
  Typography,
} from "@mui/material";
import { ArrowBackIosNew as BackIcon } from "@mui/icons-material";
import type { Location } from "hk-bus-eta";
import { useTranslation } from "react-i18next";
import SearchContext from "../../SearchContext";
import AppContext from "../../context/AppContext";
import useLanguage from "../../hooks/useTranslation";
import RouteBadgeChain from "./RouteBadgeChain";
import SheetPage from "./SheetPage";
import SearchDetailSheet, { type ScheduleSummary } from "./SearchDetailSheet";
import { getItineraryTotalFare } from "./mtrFares";
import { energySheetSx, scrollAreaSx } from "./searchLayoutSx";
import {
  ItineraryGroup,
  SearchItinerary,
  formatClockTime,
  formatDuration,
  formatFare,
} from "./types";

interface SearchDetailViewProps {
  selectedItinerary: SearchItinerary;
  selectedGroup: ItineraryGroup | null;
  startLocation: Location;
  endLocation: Location;
  endLabel: string;
  isStartCurrentLocation: boolean;
  leaveDate: Date;
  detailDepartMs: number;
  adjustedTotalMin: number;
  isEstimatedByDefault: boolean;
  focusedLegIdx: number | null;
  onLegClick: (legIdx: number) => void;
  onBack: () => void;
}

const SearchDetailView = ({
  selectedItinerary,
  selectedGroup,
  startLocation,
  endLocation,
  endLabel,
  isStartCurrentLocation,
  leaveDate,
  detailDepartMs,
  adjustedTotalMin,
  isEstimatedByDefault,
  focusedLegIdx,
  onLegClick,
  onBack,
}: SearchDetailViewProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const { energyMode } = useContext(AppContext);
  const { locations, leaveTime } = useContext(SearchContext);

  const [detailSchedule, setDetailSchedule] = useState<ScheduleSummary | null>(
    null
  );
  const handleScheduleChange = useCallback((summary: ScheduleSummary) => {
    setDetailSchedule((prev) =>
      prev &&
      prev.itineraryId === summary.itineraryId &&
      prev.start === summary.start &&
      prev.end === summary.end &&
      prev.totalMin === summary.totalMin &&
      prev.isEstimated === summary.isEstimated
        ? prev
        : summary
    );
  }, []);

  const groupItems = selectedGroup?.items ?? [selectedItinerary];
  const groupFares = groupItems
    .map((item) => getItineraryTotalFare(item))
    .filter((f): f is number => f !== null && Number.isFinite(f));
  const fareText =
    groupFares.length === 0
      ? ""
      : Math.min(...groupFares) === Math.max(...groupFares)
        ? formatFare(Math.min(...groupFares))
        : `${formatFare(Math.min(...groupFares))}–${formatFare(Math.max(...groupFares))}`;
  const matchedSchedule =
    detailSchedule && detailSchedule.itineraryId === selectedItinerary.id
      ? detailSchedule
      : null;
  const arriveTime =
    matchedSchedule?.end ??
    formatClockTime(new Date(detailDepartMs + adjustedTotalMin * 60000));
  const departTime =
    matchedSchedule?.start ?? formatClockTime(new Date(detailDepartMs));
  const displayTotalMin = matchedSchedule?.totalMin ?? adjustedTotalMin;
  const isDetailEstimated =
    matchedSchedule?.isEstimated ?? isEstimatedByDefault;

  const detailHeader = (
    <Box sx={detailHeaderSx}>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
        }}
      >
        <IconButton
          aria-label={t("返回搜尋結果")}
          onClick={onBack}
          edge="start"
        >
          <BackIcon />
        </IconButton>
        <Box sx={{ minWidth: 0 }}>
          <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
            <Typography component="h2" sx={bigDurationSx}>
              {formatDuration(displayTotalMin, language)}
            </Typography>
            {fareText && (
              <Typography component="span" sx={detailFareSx}>
                {fareText}
              </Typography>
            )}
          </Box>
          <Typography component="div" sx={detailSpanSx}>
            {isDetailEstimated ? "~" : ""}
            {departTime} – {arriveTime}
          </Typography>
        </Box>
      </Box>
      <RouteBadgeChain
        legs={selectedItinerary.legs}
        legOptions={selectedGroup?.legOptions}
      />
    </Box>
  );

  const detailSheet = (
    <SearchDetailSheet
      itinerary={selectedItinerary}
      legOptions={selectedGroup?.legOptions}
      startLocation={startLocation}
      endLocation={endLocation}
      startLabel={locations.start?.label ?? t("你的位置")}
      endLabel={endLabel}
      baseTimestamp={detailDepartMs}
      targetArriveMs={
        leaveTime.mode === "arrive" ? leaveDate.getTime() : undefined
      }
      hideHeader={!energyMode}
      isStartCurrentLocation={isStartCurrentLocation}
      leaveTimeMode={leaveTime.mode}
      onScheduleChange={handleScheduleChange}
      focusedLegIdx={focusedLegIdx}
      onLegClick={energyMode ? undefined : onLegClick}
    />
  );

  if (energyMode) {
    return (
      <Box sx={energySheetSx}>
        <Box sx={{ px: 1, pt: 0.5 }}>
          <Button
            startIcon={<BackIcon />}
            size="small"
            onClick={onBack}
            sx={{ color: "text.primary", textTransform: "none" }}
          >
            {t("返回搜尋結果")}
          </Button>
        </Box>
        <Box sx={scrollAreaSx}>{detailSheet}</Box>
      </Box>
    );
  }

  return (
    <SheetPage header={detailHeader}>
      <Box sx={scrollAreaSx}>{detailSheet}</Box>
    </SheetPage>
  );
};

export default SearchDetailView;

const detailHeaderSx: SxProps<Theme> = {
  px: 2,
  pt: 0.25,
  pb: 1.5,
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) => t.palette.divider,
  display: "flex",
  flexDirection: "column",
  gap: 0.75,
};

const bigDurationSx: SxProps<Theme> = {
  fontSize: "1.35rem",
  fontWeight: 700,
  lineHeight: 1.2,
  fontVariantNumeric: "tabular-nums",
};

const detailSpanSx: SxProps<Theme> = {
  fontSize: "0.78rem",
  color: "text.secondary",
  fontVariantNumeric: "tabular-nums",
};

const detailFareSx: SxProps<Theme> = {
  fontSize: "0.9rem",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
};

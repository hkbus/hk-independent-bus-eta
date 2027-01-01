import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Box,
  ButtonBase,
  Checkbox,
  IconButton,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Radio,
  SxProps,
  Theme,
} from "@mui/material";
import {
  Refresh as RefreshIcon,
  ArrowDropDown as ArrowDropDownIcon,
  Check as CheckIcon,
  DirectionsBus as BusIcon,
  Subway as SubwayIcon,
  AirportShuttle as MinibusIcon,
  Tram as TramIcon,
  DirectionsBoat as FerryIcon,
} from "@mui/icons-material";
import useLanguage from "../../hooks/useTranslation";
import FilterDialog from "./FilterDialog";
import LeaveTimePickerDialog from "./LeaveTimePickerDialog";
import {
  getActiveChipBg,
  getActiveChipBorder,
  getActiveChipHoverBg,
  getChipBorder,
  getHoverSurface,
} from "./surfaceTheme";
import {
  LeaveTime,
  MODE_FILTER_ORDER,
  SearchModeFilter,
  SearchSortBy,
  formatClockTime,
  formatIsoDate,
  getLeaveDate,
  toHktDate,
} from "./types";

interface SearchFilterBarProps {
  leaveTime: LeaveTime;
  displayDate?: Date;
  enabledModes: Record<SearchModeFilter, boolean>;
  sortBy: SearchSortBy;
  onRefresh: () => void;
  onLeaveTimeChange: (next: LeaveTime) => void;
  onToggleMode: (mode: SearchModeFilter) => void;
  onSortChange: (sort: SearchSortBy) => void;
}

const MODE_LABELS: Record<SearchModeFilter, string> = {
  bus: "bus",
  mtr: "mtr",
  gmb: "minibus",
  lightRail: "lightRail",
  ferry: "ferry",
};

const SORT_LABELS: Record<SearchSortBy, string> = {
  best: "最佳",
  fastest: "最快",
  transfers: "最少轉車",
  walk: "少步行",
};

const formatPillDate = (date: Date, language: string): string => {
  const hkt = toHktDate(date);
  const nowHkt = toHktDate(new Date());
  const sameYear = hkt.getUTCFullYear() === nowHkt.getUTCFullYear();
  if (language === "zh") {
    const yearPart = sameYear ? "" : `${hkt.getUTCFullYear()}年`;
    return `${yearPart}${hkt.getUTCMonth() + 1}月${hkt.getUTCDate()}日`;
  }
  return date.toLocaleDateString("en-US", {
    timeZone: "Asia/Hong_Kong",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
};

const SearchFilterBar = ({
  leaveTime,
  displayDate,
  enabledModes,
  sortBy,
  onRefresh,
  onLeaveTimeChange,
  onToggleMode,
  onSortChange,
}: SearchFilterBarProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [modesOpen, setModesOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);

  const isCustomTime = leaveTime.mode !== "now";
  const effectiveDate = displayDate ?? getLeaveDate(leaveTime);
  const displayTime = formatClockTime(effectiveDate);
  const isToday = formatIsoDate(effectiveDate) === formatIsoDate(new Date());
  const dateSuffix = isToday
    ? ""
    : `, ${formatPillDate(effectiveDate, language)}`;

  const leaveLabel = (() => {
    const prefix = leaveTime.mode === "arrive" ? t("到達") : t("出發");
    return `${prefix} ${displayTime}${dateSuffix}`;
  })();

  const enabledCount = MODE_FILTER_ORDER.filter((m) => enabledModes[m]).length;
  const modesFiltered = enabledCount < MODE_FILTER_ORDER.length;
  const sortFiltered = sortBy !== "best";

  return (
    <Box sx={barSx}>
      <Box sx={pillsSx}>
        {/* Dropdown 1: Leave / Arrive wheel picker */}
        <ButtonBase
          onClick={() => setTimePickerOpen(true)}
          sx={pillSx(isCustomTime, isCustomTime)}
          aria-haspopup="dialog"
          aria-expanded={timePickerOpen}
        >
          {isCustomTime && <CheckIcon sx={checkIconSx} />}
          <span>{leaveLabel}</span>
          <ArrowDropDownIcon sx={caretSx} />
        </ButtonBase>

        {/* Dropdown 2: Modes */}
        <ButtonBase
          onClick={() => setModesOpen(true)}
          sx={pillSx(modesFiltered)}
          aria-label={`${t("交通工具")}: ${modesFiltered ? enabledCount : t("all")}`}
          aria-haspopup="dialog"
          aria-expanded={modesOpen}
        >
          <span>
            {t("交通工具")}
            {modesFiltered ? ` (${enabledCount})` : ""}
          </span>
          <ArrowDropDownIcon sx={caretSx} />
        </ButtonBase>

        {/* Dropdown 3: Filter by */}
        <ButtonBase
          onClick={() => setSortOpen(true)}
          sx={pillSx(sortFiltered)}
          aria-label={`${t("篩選條件")}: ${t(SORT_LABELS[sortBy])}`}
          aria-haspopup="dialog"
          aria-expanded={sortOpen}
        >
          <span>{t(SORT_LABELS[sortBy])}</span>
          <ArrowDropDownIcon sx={caretSx} />
        </ButtonBase>
      </Box>

      <IconButton
        aria-label={t("重新搜尋")}
        onClick={onRefresh}
        size="small"
        sx={refreshBtnSx}
      >
        <RefreshIcon sx={{ fontSize: 22 }} />
      </IconButton>

      {/* Wheel Time Picker Dialog */}
      <LeaveTimePickerDialog
        open={timePickerOpen}
        value={leaveTime}
        onClose={() => setTimePickerOpen(false)}
        onConfirm={onLeaveTimeChange}
      />

      {/* Modes dialog */}
      <FilterDialog
        open={modesOpen}
        title={t("交通工具")}
        onClose={() => setModesOpen(false)}
      >
        {MODE_FILTER_ORDER.map((mode) => {
          const checked = enabledModes[mode];
          const isOnly = checked && enabledCount === 1;
          return (
            <ListItemButton
              key={mode}
              role="checkbox"
              aria-checked={checked}
              disabled={isOnly}
              onClick={() => onToggleMode(mode)}
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <Checkbox
                  size="small"
                  tabIndex={-1}
                  inputProps={{ "aria-hidden": true }}
                  checked={checked}
                  sx={controlSx}
                />
              </ListItemIcon>
              <ListItemText
                primaryTypographyProps={{
                  fontSize: "0.875rem",
                  sx: { display: "flex", alignItems: "center", gap: 0.75 },
                }}
                primary={
                  <>
                    {mode === "bus" && (
                      <BusIcon sx={{ fontSize: 18, color: "text.secondary" }} />
                    )}
                    {mode === "mtr" && (
                      <SubwayIcon
                        sx={{ fontSize: 18, color: "text.secondary" }}
                      />
                    )}
                    {mode === "gmb" && (
                      <MinibusIcon
                        sx={{ fontSize: 18, color: "text.secondary" }}
                      />
                    )}
                    {mode === "lightRail" && (
                      <TramIcon
                        sx={{ fontSize: 18, color: "text.secondary" }}
                      />
                    )}
                    {mode === "ferry" && (
                      <FerryIcon
                        sx={{ fontSize: 18, color: "text.secondary" }}
                      />
                    )}
                    <span>{t(MODE_LABELS[mode])}</span>
                  </>
                }
              />
            </ListItemButton>
          );
        })}
      </FilterDialog>

      {/* Filter by dialog */}
      <FilterDialog
        open={sortOpen}
        title={t("篩選條件")}
        onClose={() => setSortOpen(false)}
      >
        {(Object.keys(SORT_LABELS) as SearchSortBy[]).map((key) => (
          <ListItemButton
            key={key}
            role="radio"
            aria-checked={sortBy === key}
            onClick={() => {
              onSortChange(key);
              setSortOpen(false);
            }}
          >
            <ListItemIcon sx={{ minWidth: 32 }}>
              <Radio
                size="small"
                tabIndex={-1}
                inputProps={{ "aria-hidden": true }}
                checked={sortBy === key}
                sx={controlSx}
              />
            </ListItemIcon>
            <ListItemText
              primaryTypographyProps={{ fontSize: "0.875rem" }}
              primary={t(SORT_LABELS[key])}
            />
          </ListItemButton>
        ))}
      </FilterDialog>
    </Box>
  );
};

export default SearchFilterBar;

const barSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "center",
  gap: 0.5,
  px: 1.5,
  pt: 0.5,
  pb: 1.25,
  flexShrink: 0,
};

const pillsSx: SxProps<Theme> = {
  display: "flex",
  gap: 0.75,
  flex: 1,
  minWidth: 0,
  overflowX: "auto",
  touchAction: "pan-x",
  overscrollBehaviorX: "contain",
  "&::-webkit-scrollbar": { display: "none" },
  scrollbarWidth: "none",
};

const refreshBtnSx: SxProps<Theme> = {
  color: "text.primary",
  opacity: 0.85,
  p: 0.75,
  flexShrink: 0,
};

const pillSx = (active: boolean, hasLeadingIcon = false): SxProps<Theme> => ({
  display: "inline-flex",
  alignItems: "center",
  gap: hasLeadingIcon ? "5px" : "2px",
  pl: hasLeadingIcon ? 1.25 : 1.5,
  pr: 0.75,
  py: "7px",
  borderRadius: "10px",
  fontSize: "0.84rem",
  fontWeight: 500,
  lineHeight: 1.2,
  whiteSpace: "nowrap",
  flexShrink: 0,
  fontVariantNumeric: "tabular-nums",
  border: "1px solid",
  borderColor: (t) => (active ? getActiveChipBorder(t) : getChipBorder(t)),
  backgroundColor: (t) => (active ? getActiveChipBg(t) : "transparent"),
  color: (t) => (active ? t.palette.primary.main : t.palette.text.primary),
  transition: "background-color 120ms ease, border-color 120ms ease",
  "&:hover": {
    backgroundColor: (t) =>
      active ? getActiveChipHoverBg(t) : getHoverSurface(t),
  },
});

const checkIconSx: SxProps<Theme> = {
  fontSize: 17,
  mr: "1px",
};

const caretSx: SxProps<Theme> = {
  fontSize: 20,
  opacity: 0.85,
};

const controlSx: SxProps<Theme> = {
  p: 0,
  color: "text.secondary",
  "&.Mui-checked": {
    color: (t) => t.palette.primary.main,
  },
};

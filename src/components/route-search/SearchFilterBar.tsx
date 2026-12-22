import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Box,
  ButtonBase,
  Checkbox,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Radio,
  SxProps,
  Theme,
  Typography,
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
import LeaveTimePickerDialog from "./LeaveTimePickerDialog";
import {
  LeaveTime,
  MODE_FILTER_ORDER,
  SearchModeFilter,
  SearchSortBy,
  WalkCap,
  formatClockTime,
  formatIsoDate,
  getLeaveDate,
} from "./types";

interface SearchFilterBarProps {
  leaveTime: LeaveTime;
  enabledModes: Record<SearchModeFilter, boolean>;
  sortBy: SearchSortBy;
  walkCap: WalkCap;
  onRefresh: () => void;
  onLeaveTimeChange: (next: LeaveTime) => void;
  onToggleMode: (mode: SearchModeFilter) => void;
  onSortChange: (sort: SearchSortBy) => void;
  onWalkCapChange: (cap: WalkCap) => void;
}

const MODE_LABELS: Record<SearchModeFilter, string> = {
  bus: "bus",
  mtr: "mtr",
  gmb: "minibus",
  lightRail: "lightRail",
  ferry: "ferry",
};

const WALK_CAP_OPTIONS: WalkCap[] = [300, 500, 800];

const formatPillDate = (date: Date, language: string): string => {
  const sameYear = date.getFullYear() === new Date().getFullYear();
  if (language === "zh") {
    const yearPart = sameYear ? "" : `${date.getFullYear()}年`;
    return `${yearPart}${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
};

const SearchFilterBar = ({
  leaveTime,
  enabledModes,
  sortBy,
  walkCap,
  onRefresh,
  onLeaveTimeChange,
  onToggleMode,
  onSortChange,
  onWalkCapChange,
}: SearchFilterBarProps) => {
  const { t } = useTranslation();
  const language = useLanguage();
  const [timePickerOpen, setTimePickerOpen] = useState(false);
  const [modesAnchor, setModesAnchor] = useState<HTMLElement | null>(null);
  const [filterAnchor, setFilterAnchor] = useState<HTMLElement | null>(null);

  const isCustomTime = leaveTime.mode !== "now";
  const effectiveDate = getLeaveDate(leaveTime);
  const displayTime = formatClockTime(effectiveDate);
  const isToday = formatIsoDate(effectiveDate) === formatIsoDate(new Date());
  const dateSuffix = isToday
    ? ""
    : `, ${formatPillDate(effectiveDate, language)}`;

  const leaveLabel = (() => {
    if (leaveTime.mode === "last") {
      return `${t("尾班車")}${dateSuffix}`;
    }
    const prefix = leaveTime.mode === "arrive" ? t("到達") : t("出發");
    return `${prefix} ${displayTime}${dateSuffix}`;
  })();

  const enabledCount = MODE_FILTER_ORDER.filter((m) => enabledModes[m]).length;
  const modesFiltered = enabledCount < MODE_FILTER_ORDER.length;
  const sortFiltered = sortBy !== "best" || walkCap !== 500;

  return (
    <Box sx={barSx}>
      <IconButton
        aria-label={t("重新搜尋")}
        onClick={onRefresh}
        size="small"
        sx={refreshBtnSx}
      >
        <RefreshIcon sx={{ fontSize: 22 }} />
      </IconButton>

      {/* Dropdown 1: Leave / Arrive / Last wheel picker */}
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
        onClick={(e) => setModesAnchor(e.currentTarget)}
        sx={pillSx(modesFiltered)}
        aria-haspopup="menu"
        aria-expanded={Boolean(modesAnchor)}
      >
        <span>
          {t("交通工具")}
          {modesFiltered ? ` (${enabledCount})` : ""}
        </span>
        <ArrowDropDownIcon sx={caretSx} />
      </ButtonBase>

      {/* Dropdown 3: Filter by */}
      <ButtonBase
        onClick={(e) => setFilterAnchor(e.currentTarget)}
        sx={pillSx(sortFiltered)}
        aria-haspopup="menu"
        aria-expanded={Boolean(filterAnchor)}
      >
        <span>{t("篩選條件")}</span>
        <ArrowDropDownIcon sx={caretSx} />
      </ButtonBase>

      {/* Wheel Time Picker Dialog */}
      <LeaveTimePickerDialog
        open={timePickerOpen}
        value={leaveTime}
        onClose={() => setTimePickerOpen(false)}
        onConfirm={onLeaveTimeChange}
      />

      {/* Modes menu */}
      <Menu
        anchorEl={modesAnchor}
        open={Boolean(modesAnchor)}
        onClose={() => setModesAnchor(null)}
        PaperProps={{ sx: menuPaperSx }}
      >
        {MODE_FILTER_ORDER.map((mode) => {
          const checked = enabledModes[mode];
          const isOnly = checked && enabledCount === 1;
          return (
            <MenuItem
              key={mode}
              disabled={isOnly}
              onClick={() => onToggleMode(mode)}
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <Checkbox size="small" checked={checked} sx={controlSx} />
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
            </MenuItem>
          );
        })}
      </Menu>

      {/* Filter by menu */}
      <Menu
        anchorEl={filterAnchor}
        open={Boolean(filterAnchor)}
        onClose={() => setFilterAnchor(null)}
        PaperProps={{ sx: menuPaperSx }}
      >
        {(
          [
            ["best", t("最佳")],
            ["fastest", t("最快")],
            ["transfers", t("最少轉車")],
            ["walk", t("少步行")],
          ] as Array<[SearchSortBy, string]>
        ).map(([key, label]) => (
          <MenuItem
            key={key}
            onClick={() => {
              onSortChange(key);
              setFilterAnchor(null);
            }}
          >
            <ListItemIcon sx={{ minWidth: 32 }}>
              <Radio size="small" checked={sortBy === key} sx={controlSx} />
            </ListItemIcon>
            <ListItemText
              primaryTypographyProps={{ fontSize: "0.875rem" }}
              primary={label}
            />
          </MenuItem>
        ))}
        <Divider sx={{ my: 0.5 }} />
        <Typography sx={menuSectionLabelSx}>{t("步行距離上限")}</Typography>
        {WALK_CAP_OPTIONS.map((cap) => (
          <MenuItem
            key={cap}
            onClick={() => {
              onWalkCapChange(cap);
              setFilterAnchor(null);
            }}
          >
            <ListItemIcon sx={{ minWidth: 32 }}>
              <Radio size="small" checked={walkCap === cap} sx={controlSx} />
            </ListItemIcon>
            <ListItemText
              primaryTypographyProps={{ fontSize: "0.875rem" }}
              primary={`≤ ${cap}m`}
            />
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
};

export default SearchFilterBar;

const barSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "center",
  gap: 1,
  px: 1.5,
  pt: 0.5,
  pb: 1.25,
  flexShrink: 0,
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
  backgroundColor: (t) =>
    active
      ? t.palette.mode === "dark"
        ? "#2e2a00"
        : "#e8f0fe"
      : t.palette.mode === "dark"
        ? "#2a2a2a"
        : "#f1f3f4",
  color: (t) =>
    active
      ? t.palette.mode === "dark"
        ? t.palette.primary.main
        : "#1967d2"
      : t.palette.text.primary,
  transition: "background-color 120ms ease",
  "&:hover": {
    backgroundColor: (t) =>
      active
        ? t.palette.mode === "dark"
          ? "#3b3500"
          : "#dbeafe"
        : t.palette.mode === "dark"
          ? "#363636"
          : "#e8eaed",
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

const menuPaperSx: SxProps<Theme> = {
  minWidth: 196,
  borderRadius: "12px",
  mt: 0.5,
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#1f1f1f" : "#ffffff"),
  color: "text.primary",
  border: (t) =>
    t.palette.mode === "dark"
      ? "1px solid rgba(255,255,255,0.12)"
      : "1px solid rgba(0,0,0,0.08)",
};

const controlSx: SxProps<Theme> = {
  p: 0,
  color: "text.secondary",
  "&.Mui-checked": {
    color: (t) =>
      t.palette.mode === "dark" ? t.palette.primary.main : "#1967d2",
  },
};

const menuSectionLabelSx: SxProps<Theme> = {
  px: 2,
  pt: 0.5,
  pb: 0.25,
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "text.secondary",
};

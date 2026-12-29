import { SxProps, Theme } from "@mui/material";
import { getSheetBg } from "./surfaceTheme";

export const stageSx: SxProps<Theme> = {
  position: "relative",
  flex: 1,
  minHeight: 0,
  width: "100%",
  overflow: "hidden",
};

export const fullMapSx: SxProps<Theme> = {
  position: "absolute",
  inset: 0,
  zIndex: 0,
  isolation: "isolate",
  width: "100%",
  height: "100%",
};

export const energySheetSx: SxProps<Theme> = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
  backgroundColor: getSheetBg,
};

export const scrollAreaSx: SxProps<Theme> = {
  flex: 1,
  minHeight: 0,
  overflowY: "auto",
  WebkitOverflowScrolling: "touch",
};

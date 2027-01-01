import { SxProps, Theme } from "@mui/material";

export const stepRowSx: SxProps<Theme> = {
  display: "grid",
  gridTemplateColumns: "48px 22px 1fr",
  columnGap: "8px",
};

export const timeGutterSx: SxProps<Theme> = {
  fontSize: "0.75rem",
  textAlign: "right",
  whiteSpace: "nowrap",
  color: "text.secondary",
  fontVariantNumeric: "tabular-nums",
  pt: "2px",
};

export const spineColSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
};

export const dottedLineSx: SxProps<Theme> = {
  width: 0,
  flex: 1,
  minHeight: 18,
  mt: "-2px",
  mb: "-6px",
  position: "relative",
  zIndex: 0,
  borderLeft: "2px dotted #9e9e9e",
};

export const stopTitleSx: SxProps<Theme> = {
  fontSize: "0.9rem",
  fontWeight: 600,
  lineHeight: 1.35,
  color: "text.primary",
};

export const walkInfoSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "center",
  gap: "4px",
  fontSize: "0.78rem",
  mt: 0.4,
};

export const metaSx: SxProps<Theme> = {
  fontSize: "0.75rem",
  color: "text.secondary",
};

export const detailLinkSx: SxProps<Theme> = {
  fontSize: "0.78rem",
  fontWeight: 600,
  color: (t) => t.palette.warning.main,
  whiteSpace: "nowrap",
  pt: "2px",
  flexShrink: 0,
};

export const badgeSx: SxProps<Theme> = {
  px: "6px",
  py: "2px",
  borderRadius: "4px",
  color: "#ffffff",
  fontSize: "0.75rem",
  fontWeight: 700,
  lineHeight: 1.2,
  whiteSpace: "nowrap",
};

export const compareLinkSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  gap: "3px",
  fontSize: "0.78rem",
  fontWeight: 600,
  color: (t) => t.palette.warning.main,
  cursor: "pointer",
};

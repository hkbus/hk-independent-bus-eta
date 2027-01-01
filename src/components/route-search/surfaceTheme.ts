import { alpha, darken, lighten } from "@mui/material";
import type { Theme } from "@mui/material";

/**
 * Shared theme-native surface & accent helpers for Route Search components.
 *
 * Design rules matching HomePage / RouteBoardPage across all 15 presets:
 * - Dark mode uses `palette.background.default` as the sheet surface and lifts
 *   elevated controls/popovers slightly with `lighten()`.
 * - Light mode keeps dense list/detail sheets crisp `#ffffff` (no creamy tint
 *   wash), letting `palette.background.default` frame top/bottom chrome and
 *   `palette.primary.main` drive chip accents, borders, icons, and selection.
 * - Highlighted ETA/action links use `palette.warning.main` (mapped to
 *   `colors.eta` in `src/theme.ts`).
 * - Always compute contrast foreground via `getContrastText()`, because
 *   Classic Light sets `palette.primary.contrastText` to translucent black.
 */

export const getSheetBg = (t: Theme): string =>
  t.palette.mode === "dark" ? t.palette.background.default : "#ffffff";

export const getElevatedBg = (t: Theme): string =>
  t.palette.mode === "dark"
    ? lighten(t.palette.background.default, 0.08)
    : "#ffffff";

export const getSubtleSurface = (t: Theme): string =>
  alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.12 : 0.07);

export const getHoverSurface = (t: Theme): string =>
  alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.2 : 0.12);

export const getChipBorder = (t: Theme): string =>
  alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.3 : 0.22);

export const getActiveChipBg = (t: Theme): string =>
  alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.2 : 0.11);

export const getActiveChipHoverBg = (t: Theme): string =>
  alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.28 : 0.16);

export const getActiveChipBorder = (t: Theme): string =>
  t.palette.mode === "dark"
    ? alpha(t.palette.primary.main, 0.48)
    : t.palette.primary.main;

export const getSelectedRowBg = (t: Theme): string =>
  alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.12 : 0.06);

export const getSelectedRowStrip = (t: Theme): string =>
  `inset 3px 0 0 ${t.palette.primary.main}`;

export const getHandleColor = (t: Theme): string =>
  alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.45 : 0.28);

export const getEtaAccent = (t: Theme): string => t.palette.warning.main;

export const getPrimaryButtonColors = (t: Theme) => {
  const bg = t.palette.primary.main;
  return {
    bg,
    hoverBg: t.palette.mode === "dark" ? lighten(bg, 0.08) : darken(bg, 0.12),
    fg: t.palette.getContrastText(bg),
  };
};

export const getInputSurfaceBg = (t: Theme): string =>
  t.palette.mode === "dark"
    ? lighten(t.palette.background.default, 0.08)
    : "#ffffff";

export const getInputBorderColor = (t: Theme, focused: boolean): string => {
  if (focused) {
    return t.palette.primary.main;
  }
  return t.palette.mode === "dark"
    ? alpha(t.palette.primary.main, 0.28)
    : "rgba(0, 0, 0, 0.12)";
};

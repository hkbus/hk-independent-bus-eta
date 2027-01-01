import { alpha, darken, lighten } from "@mui/material";
import type {
  PaletteMode,
  SnackbarProps,
  Theme,
  ThemeOptions,
} from "@mui/material";

/**
 * Colour slots exposed to users for customisation. Each slot maps onto the
 * MUI palette so every component that already reads from the theme picks up
 * the change automatically.
 */
export interface ThemeColors {
  /** app background (palette.background.default) */
  background: string;
  /** main accent for text / icons / selected items (palette.primary.main) */
  primary: string;
  /** highlighted ETA text (palette.warning.main) */
  eta: string;
  /** secondary accent (palette.secondary.main) */
  secondary: string;
}

export type ThemeColorKey = keyof ThemeColors;

export const THEME_COLOR_KEYS: ThemeColorKey[] = [
  "background",
  "primary",
  "eta",
  "secondary",
];

/** translation keys for each colour slot */
export const THEME_COLOR_LABELS: Record<ThemeColorKey, string> = {
  background: "背景顏色",
  primary: "主要顏色",
  eta: "到站時間顏色",
  secondary: "次要顏色",
};

export interface ModeThemeColors {
  light: ThemeColors;
  dark: ThemeColors;
}

export interface ThemePreset {
  id: string;
  /** translation key */
  name: string;
  colors: ModeThemeColors;
}

export const CUSTOM_THEME_ID = "custom";
export const DEFAULT_THEME_ID = "classic";

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "classic",
    name: "經典",
    colors: {
      light: {
        background: "#fedb00",
        primary: "#444444",
        // deepened from #3285e3 so the highlighted ETA text meets WCAG AA
        eta: "#1b6bc5",
        secondary: "#000000",
      },
      dark: {
        background: "#000000",
        primary: "#fedb00",
        eta: "#fedb00",
        secondary: "#fedb00",
      },
    },
  },
  {
    id: "new_classic",
    name: "新經典",
    // more yellow background in light mode compared to the original
    colors: {
      light: {
        background: "#fedb00",
        primary: "#444444",
        // deepened from #3285e3 so the highlighted ETA text meets WCAG AA
        eta: "#1b6bc5",
        secondary: "#000000",
      },
      dark: {
        background: "#000000",
        primary: "#fedb00",
        eta: "#fedb00",
        secondary: "#fedb00",
      },
    },
  },
  {
    id: "black_white",
    name: "黑白",
    colors: {
      light: {
        background: "#ffffff",
        primary: "#000000",
        eta: "#000000",
        secondary: "#000000",
      },
      dark: {
        background: "#000000",
        primary: "#ffffff",
        eta: "#ffffff",
        secondary: "#ffffff",
      },
    },
  },
  {
    id: "grey",
    name: "港鐵",
    colors: {
      light: {
        background: "#c0c0c0",
        primary: "#404040",
        eta: "#404040",
        secondary: "#404040",
      },
      dark: {
        background: "#404040",
        primary: "#c0c0c0",
        eta: "#c0c0c0",
        secondary: "#c0c0c0",
      },
    },
  },
  {
    id: "blue_red",
    name: "九鐵",
    colors: {
      light: {
        background: "#c0c0c0",
        primary: "#b3203d",
        eta: "#1b5596",
        secondary: "#b3203d",
      },
      dark: {
        background: "#404040",
        primary: "#f0a1b1",
        eta: "#8eb5e4",
        secondary: "#f0a1b1",
      },
    },
  },
  {
    id: "HK_Tram_Green",
    name: "香港電車",
    colors: {
      light: {
        background: "#7fd1b0",
        primary: "#01633a",
        eta: "#01633a",
        secondary: "#01633a",
      },
      dark: {
        background: "#01633a",
        primary: "#7fd1b0",
        eta: "#7fd1b0",
        secondary: "#7fd1b0",
      },
    },
  },
  {
    id: "green_white",
    name: "天星小輪",
    colors: {
      light: {
        background: "#ffffff",
        primary: "#003d35",
        eta: "#007749",
        secondary: "#003d35",
      },
      dark: {
        background: "#003d35",
        primary: "#7fce9a",
        eta: "#ffffff",
        secondary: "#7fce9a",
      },
    },
  },
  {
    id: "red",
    name: "九巴紅",
    colors: {
      light: {
        background: "#ffd6d7",
        primary: "#ed1b23",
        eta: "#ed1b23",
        secondary: "#ed1b23",
      },
      dark: {
        background: "#5a090d",
        primary: "#ff6b72",
        eta: "#ff6b72",
        secondary: "#ff6b72",
      },
    },
  },
  {
    id: "green",
    name: "九巴綠",
    colors: {
      light: {
        background: "#00ff00",
        primary: "#003300",
        eta: "#003300",
        secondary: "#003300",
      },
      dark: {
        background: "#006400",
        primary: "#00ff00",
        eta: "#00ff00",
        secondary: "#00ff00",
      },
    },
  },
  {
    id: "brown_gold",
    name: "九巴金",
    colors: {
      light: {
        background: "#d9c39d",
        primary: "#694926",
        eta: "#694926",
        secondary: "#694926",
      },
      dark: {
        background: "#694926",
        primary: "#d9c39d",
        eta: "#d9c39d",
        secondary: "#d9c39d",
      },
    },
  },
  {
    id: "orange",
    name: "龍運巴士",
    colors: {
      light: {
        background: "#ffb38a",
        primary: "#a6360d",
        eta: "#a6360d",
        secondary: "#a6360d",
      },
      dark: {
        background: "#3c1405",
        primary: "#f05621",
        eta: "#f05621",
        secondary: "#f05621",
      },
    },
  },
  {
    id: "blue_yellow",
    name: "城巴",
    colors: {
      light: {
        background: "#ffe100",
        primary: "#0061a4",
        eta: "#ec1e31",
        secondary: "#0061a4",
      },
      dark: {
        background: "#0061a4",
        primary: "#ffe100",
        eta: "#ffe100",
        secondary: "#ffe100",
      },
    },
  },
  {
    id: "red_yellow",
    name: "城巴機場快線",
    colors: {
      light: {
        background: "#ffe100",
        primary: "#8a0908",
        eta: "#8a0908",
        secondary: "#8a0908",
      },
      dark: {
        background: "#8a0908",
        primary: "#ffe100",
        eta: "#ffe100",
        secondary: "#ffe100",
      },
    },
  },
  {
    id: "green_orange",
    name: "新巴",
    colors: {
      light: {
        background: "#ffffff",
        primary: "#00853f",
        eta: "#a64a00",
        secondary: "#00853f",
      },
      dark: {
        background: "#404040",
        primary: "#4fcc8b",
        eta: "#f37a22",
        secondary: "#4fcc8b",
      },
    },
  },
  {
    id: "maviskuku",
    name: "仿雞蛋妹",
    colors: {
      light: {
        background: "#c1d7db",
        primary: "#000000",
        // deepened from #3285e3 so the highlighted ETA text meets WCAG AA
        eta: "#1b5aa6",
        secondary: "#000000",
      },
      dark: {
        background: "#0c1719",
        primary: "#c1d7db",
        eta: "#7ab8ff",
        secondary: "#c1d7db",
      },
    },
  },
];

export const DEFAULT_THEME_COLORS: ModeThemeColors = THEME_PRESETS[0].colors;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const isHexColor = (input: unknown): input is string =>
  typeof input === "string" && HEX_COLOR_RE.test(input);

const isThemeColors = (input: unknown): input is ThemeColors =>
  input instanceof Object &&
  THEME_COLOR_KEYS.every((key) =>
    isHexColor((input as Record<string, unknown>)[key])
  );

export const isModeThemeColors = (input: unknown): input is ModeThemeColors =>
  input instanceof Object &&
  isThemeColors((input as Record<string, unknown>).light) &&
  isThemeColors((input as Record<string, unknown>).dark);

export const isThemeId = (input: unknown): input is string =>
  input === CUSTOM_THEME_ID ||
  THEME_PRESETS.some((preset) => preset.id === input);

export const getPreset = (themeId: string): ThemePreset =>
  THEME_PRESETS.find((preset) => preset.id === themeId) ?? THEME_PRESETS[0];

/**
 * Colours of the active theme. The custom theme falls back to the classic
 * palette until the user has set it up.
 */
export const resolveThemeColors = (
  themeId: string,
  customTheme: ModeThemeColors | null
): ModeThemeColors => {
  if (themeId === CUSTOM_THEME_ID) {
    return customTheme ?? DEFAULT_THEME_COLORS;
  }
  return getPreset(themeId).colors;
};

/**
 * Starting point for the colour editor: the saved custom colours, or a copy of
 * the theme in use so customising begins from what the user currently sees.
 * Always returns a fresh object so presets are never mutated.
 */
export const getEditableThemeColors = (
  themeId: string,
  customTheme: ModeThemeColors | null
): ModeThemeColors => {
  const colors = customTheme ?? resolveThemeColors(themeId, null);
  return { light: { ...colors.light }, dark: { ...colors.dark } };
};

declare module "@mui/material/styles" {
  interface TypeBackground {
    contrast: string;
    /** raised card that must stand out from the page (e.g. notices) */
    card: string;
  }
}

// Android WebView misreports env(); hkbus-app injects --rn-safe-area-inset-bottom instead.
const SAFE_AREA_INSET_BOTTOM =
  "var(--rn-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))";

export const getThemeTokens = (
  mode: PaletteMode,
  fontSize: number,
  colors: ThemeColors,
  isClassic: boolean,
  reduceMotion: boolean
): ThemeOptions =>
  ({
    ...(reduceMotion && {
      transitions: {
        // MUI transition components (Collapse, Fade, Slide...) read these durations
        duration: {
          shortest: 0,
          shorter: 0,
          short: 0,
          standard: 0,
          complex: 0,
          enteringScreen: 0,
          leavingScreen: 0,
        },
      },
    }),
    typography: {
      fontFamily: "'Chiron Hei HK WS'",
      h6: {
        fontWeight: 700,
      },
      fontSize,
    },
    avatar: {
      default: {
        color: mode === "light" ? "#000" : "white",
      },
    },
    palette: {
      mode,
      background: {
        default: colors.background,
        contrast: "rgba(255, 255, 255, 0.12)",
        card:
          mode === "light"
            ? darken(colors.background, 0.06)
            : lighten(colors.background, 0.06),
        // cards / keypad / notice: background nudged so they stay distinct
        ...(isClassic
          ? {}
          : {
              paper:
                mode === "light"
                  ? colors.background
                  : lighten(colors.background, 0.06),
            }),
      },
      // classic keeps MUI's default text colours
      ...(isClassic
        ? {}
        : {
            text: {
              // neutral text for legibility (elderly users); brand colour stays
              // on icons / accents. Secondary >= 4.5:1 on every preset surface
              primary: mode === "light" ? "#1a1a1a" : "#f5f5f5",
              secondary: mode === "light" ? "#4d4d4d" : "#c4c4c4",
            },
            divider: alpha(colors.primary, 0.2),
          }),
      primary: {
        main: colors.primary,
        // keep the long-standing look of the classic theme, let MUI compute a
        // readable contrast colour for every other theme
        ...(isClassic
          ? { contrastText: mode === "light" ? "rgba(0, 0, 0, 0.12)" : "#000" }
          : {}),
      },
      warning: {
        main: colors.eta,
      },
      secondary: {
        main: colors.secondary,
      },
    },
    components: {
      ...(reduceMotion && {
        MuiButtonBase: { defaultProps: { disableRipple: true } },
        MuiCssBaseline: {
          styleOverrides: {
            "*, *::before, *::after": {
              animationDuration: "0s !important",
              animationDelay: "0s !important",
              transitionDuration: "0s !important",
              transitionDelay: "0s !important",
              scrollBehavior: "auto !important",
            },
          },
        },
      }),
      MuiSnackbar: {
        styleOverrides: {
          root: ({
            ownerState,
            theme,
          }: {
            ownerState: SnackbarProps;
            theme: Theme;
          }) =>
            ownerState.anchorOrigin?.vertical === "bottom"
              ? {
                  bottom: `calc(8px + ${SAFE_AREA_INSET_BOTTOM})`,
                  [theme.breakpoints.up("sm")]: {
                    bottom: `calc(24px + ${SAFE_AREA_INSET_BOTTOM})`,
                  },
                }
              : {},
        },
      },
    },
    elements: {
      MuiCssBaseline: {
        styleOverrides: {
          body: {
            fontSize: "0.875rem",
            lineHeight: 1.43,
            scrollbarColor: "#3f3f3f",
            scrollbarWidth: "thin",
          },
        },
      },
    },
  }) as ThemeOptions;

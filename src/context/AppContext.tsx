import React, {
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
} from "react";
import type { ReactNode } from "react";
import {
  DEFAULT_GEOLOCATION,
  DEFAULT_SEARCH_RANGE,
  iOSRNWebView,
  iOSTracking,
  isStrings,
  vibrate,
} from "../utils";
import { produce, freeze } from "immer";
import type { Location as GeoLocation } from "hk-bus-eta";
import { ETA_FORMAT_NEXT_TYPES } from "../constants";
import { useTranslation } from "react-i18next";
import {
  BusSortOrder,
  ColorMode,
  EtaFormat,
  Language,
  NumPadOrder,
} from "../data";
import { DeviceOrientationPermission } from "react-world-compass";
import useLanguage from "../hooks/useTranslation";
import { getDaylightState } from "../sunTimes";
import {
  CUSTOM_THEME_ID,
  DEFAULT_THEME_ID,
  ModeThemeColors,
  ThemeColorKey,
  isHexColor,
  isModeThemeColors,
  isThemeId,
  getEditableThemeColors,
} from "../theme";

type GeoPermission =
  "opening" | "force-opening" | "granted" | "denied" | "closed" | null;

export interface AppState {
  searchRoute: string;
  selectedRoute: string;
  geoPermission: GeoPermission;
  /**
   * location set by user for home page nearby routes
   */
  manualGeolocation: GeoLocation | null;
  compassPermission: DeviceOrientationPermission;
  /**
   * route search history
   */
  routeSearchHistory: string[];
  /**
   * filter routes by route schedule against time
   */
  isRouteFilter: boolean;
  /**
   * bus sorting order
   */
  busSortOrder: BusSortOrder;
  /**
   * number pad order
   */
  numPadOrder: NumPadOrder;
  /**
   * time display format
   */
  etaFormat: EtaFormat;
  _colorMode: ColorMode;
  /**
   * selected colour theme (a preset id or "custom")
   */
  themeId: string;
  /**
   * user defined colours, used when themeId is "custom"
   */
  customTheme: ModeThemeColors | null;
  /**
   * energy saving mode
   */
  energyMode: boolean;
  /**
   * platform display mode
   */
  platformMode: boolean;
  /**
   * vibrate duration
   */
  vibrateDuration: number;
  /**
   * check if window is on active in mobile
   */
  isVisible: boolean;
  /**
   * enable analytics or not
   */
  analytics: boolean;
  /**
   * ETA refresh interval (millisecond)
   */
  refreshInterval: number;
  /**
   * Annotate scheduled bus
   */
  annotateScheduled: boolean;
  /**
   * Show recently searched
   */
  isRecentSearchShown: boolean;
  /**
   * Disable UI transitions and animations
   */
  reduceMotion: boolean;
  /**
   * Font size
   */
  fontSize: number;
  /**
   * Range for home page nearby search
   */
  searchRange: number;
  /**
   * Is input currently being entered
   */
  isSearching: boolean;
}

interface AppContextValue extends AppState {
  geolocation: React.MutableRefObject<GeoLocation>;
  colorMode: "light" | "dark";
  setSearchRoute: (searchRoute: string) => void;
  updateSearchRouteByButton: (buttonValue: string) => void;
  updateSelectedRoute: (route: string, seq?: string) => void;
  // UX
  setCompassPermission: (permission: DeviceOrientationPermission) => void;
  updateGeolocation: (geoLocation: GeoLocation) => void;
  setManualGeolocation: (manualGeoLocation: GeoLocation | null) => void;
  addSearchHistory: (routeSearchHistory: string) => void;
  removeSearchHistoryByRouteId: (routeSearchHistoryId: string) => void;
  resetUsageRecord: () => void;
  // settings
  updateGeoPermission: (
    geoPermission: AppState["geoPermission"],
    deniedCallback?: () => void
  ) => void;
  toggleRouteFilter: () => void;
  toggleBusSortOrder: () => void;
  toggleNumPadOrder: () => void;
  toggleEtaFormat: () => void;
  toggleColorMode: () => void;
  /** pick the appearance directly: light, dark, system or sunset-to-sunrise */
  updateColorMode: (colorMode: ColorMode) => void;
  setThemeId: (themeId: string) => void;
  setCustomThemeColor: (
    mode: "light" | "dark",
    key: ThemeColorKey,
    color: string
  ) => void;
  resetCustomTheme: () => void;
  toggleEnergyMode: () => void;
  togglePlatformMode: () => void;
  toggleVibrateDuration: () => void;
  toggleAnalytics: () => void; // not
  updateRefreshInterval: (interval: number) => void;
  toggleAnnotateScheduled: () => void;
  toggleIsRecentSearchShown: () => void;
  toggleReduceMotion: () => void;
  changeLanguage: (lang: Language) => void;
  setFontSize: (fontSize: number) => void;
  importAppState: (appState: AppState) => void;
  setSearchRange: (searchRange: number) => void;
  setIsSearching: (searching: boolean) => void;
  openUrl: (url: string) => void;
  // for React Native Context
  setGeoPermission: (geoPermission: AppState["geoPermission"]) => void;
}

interface AppContextProviderProps {
  children: ReactNode;
}

const AppContext = React.createContext<AppContextValue>({} as AppContextValue);

const isGeoPermission = (input: unknown): input is GeoPermission => {
  return (
    input === "opening" ||
    input === "force-opening" ||
    input === "granted" ||
    input === "denied" ||
    input === "closed" ||
    input === null
  );
};

const isGeoLocation = (input: unknown): input is GeoLocation => {
  if (input instanceof Object && input !== null && input !== undefined) {
    if (
      "lat" in input &&
      "lng" in input &&
      typeof input["lat"] === "number" &&
      typeof input["lng"] === "number"
    ) {
      return true;
    }
  }
  return false;
};

const isCompassPermission = (
  input: unknown
): input is DeviceOrientationPermission => {
  return input === "granted" || input === "denied" || input === "default";
};

export const isBusSortOrder = (input: unknown): input is BusSortOrder => {
  return input === "KMB first" || input === "CTB first";
};

const isNumPadOrder = (input: unknown): input is NumPadOrder => {
  return input === "789456123c0b" || input === "123456789c0b";
};

const isEtaFormat = (input: unknown): input is EtaFormat => {
  return input === "exact" || input === "diff" || input === "mixed";
};

const isColorMode = (input: unknown): input is ColorMode => {
  return (
    input === "dark" ||
    input === "light" ||
    input === "system" ||
    input === "sun"
  );
};

export const AppContextProvider = ({ children }: AppContextProviderProps) => {
  const _geolocation = useMemo<GeoLocation>(() => {
    const v = JSON.parse(localStorage.getItem("geolocation") ?? "null");
    return isGeoLocation(v) ? v : DEFAULT_GEOLOCATION;
  }, []);

  const getInitialState = (): AppState => {
    const devicePreferColorScheme =
      localStorage.getItem("colorMode") ||
      (navigator.userAgent === "prerendering" && "dark") || // set default color theme in prerendering to "dark"
      "system";
    const searchRoute = "";
    const geoPermission: unknown = localStorage.getItem("geoPermission");
    const compassPermission: unknown =
      localStorage.getItem("compassPermission");
    const busSortOrder: unknown = localStorage.getItem("busSortOrder");
    const numPadOrder: unknown = localStorage.getItem("numPadOrder");
    const etaFormat: unknown = localStorage.getItem("etaFormat");
    const routeSearchHistory: unknown = JSON.parse(
      localStorage.getItem("routeSearchHistory") ?? "null"
    );
    const themeId: unknown = localStorage.getItem("themeId");
    let customTheme: unknown = null;
    try {
      customTheme = JSON.parse(localStorage.getItem("customTheme") ?? "null");
    } catch {
      customTheme = null;
    }

    return {
      searchRoute: searchRoute,
      selectedRoute: "1-1-CHUK-YUEN-ESTATE-STAR-FERRY",
      geoPermission: isGeoPermission(geoPermission) ? geoPermission : null,
      manualGeolocation: null, // never save manual location
      compassPermission: isCompassPermission(compassPermission)
        ? compassPermission
        : "default",
      isRouteFilter: !!JSON.parse(
        localStorage.getItem("isRouteFilter") ?? "false"
      ),
      busSortOrder: isBusSortOrder(busSortOrder) ? busSortOrder : "KMB first",
      numPadOrder: isNumPadOrder(numPadOrder) ? numPadOrder : "123456789c0b",
      etaFormat: isEtaFormat(etaFormat) ? etaFormat : "diff",
      routeSearchHistory:
        Array.isArray(routeSearchHistory) && isStrings(routeSearchHistory)
          ? routeSearchHistory
          : [],
      _colorMode: isColorMode(devicePreferColorScheme)
        ? devicePreferColorScheme
        : "dark",
      themeId: isThemeId(themeId) ? themeId : DEFAULT_THEME_ID,
      customTheme: isModeThemeColors(customTheme) ? customTheme : null,
      energyMode: !!JSON.parse(localStorage.getItem("energyMode") ?? "false"),
      platformMode: !!JSON.parse(
        localStorage.getItem("platformMode") ?? "false"
      ),
      vibrateDuration: JSON.parse(
        localStorage.getItem("vibrateDuration") ?? "1"
      ),
      isRecentSearchShown: !!JSON.parse(
        localStorage.getItem("isRecentSearchShown") ?? "true"
      ),
      reduceMotion: JSON.parse(
        localStorage.getItem("reduceMotion") ??
          JSON.stringify(
            window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
              false
          )
      ),
      isVisible: true,
      analytics:
        iOSRNWebView() && !iOSTracking()
          ? false
          : JSON.parse(localStorage.getItem("analytics") || "true"),
      refreshInterval: JSON.parse(
        localStorage.getItem("refreshInterval") ?? "30000"
      ),
      annotateScheduled: JSON.parse(
        localStorage.getItem("annotateScheduled") ?? "false"
      ),
      fontSize: JSON.parse(localStorage.getItem("fontSize") ?? "14"),
      searchRange: JSON.parse(
        localStorage.getItem("searchRange") ?? `${DEFAULT_SEARCH_RANGE}`
      ),
      isSearching: false,
    };
  };
  const geolocation = useRef<GeoLocation>(_geolocation);

  const { i18n } = useTranslation();
  const language = useLanguage();
  type State = AppState;
  const [state, setStateRaw] = useState(getInitialState);
  const { geoPermission } = state;
  const setState = useCallback((updater: (state: State) => void | State) => {
    if (typeof updater === "function") {
      setStateRaw(produce(updater));
    } else {
      setStateRaw(freeze(updater));
    }
  }, []);
  const setSearchRoute = useCallback(
    (searchRoute: string) => {
      setState((state) => {
        state.searchRoute = searchRoute;
      });
    },
    [setState]
  );

  const updateGeolocation = useCallback((value: GeoLocation) => {
    geolocation.current = value;
    localStorage.setItem("geolocation", JSON.stringify(value));
  }, []);

  useEffect(() => {
    // Re-arm the geolocation watcher. Skipped while hidden (keeps GPS off in
    // the background) and on the iOS RN WebView (location comes via the bridge).
    const refreshGeoWatcher = () => {
      if (geoWatcherId.current) {
        navigator.geolocation.clearWatch(geoWatcherId.current);
        geoWatcherId.current = null;
      }
      if (
        geoPermission !== "granted" ||
        document.hidden ||
        window.iOSRNWebView === true
      ) {
        return;
      }
      try {
        navigator.geolocation.getCurrentPosition(
          ({ coords: { latitude, longitude } }) => {
            updateGeolocation({ lat: latitude, lng: longitude });
          },
          (err) => console.error("Fresh fix failed", err),
          { enableHighAccuracy: true }
        );
        const _geoWatcherId = navigator.geolocation.watchPosition(
          ({ coords: { latitude, longitude } }) => {
            updateGeolocation({ lat: latitude, lng: longitude });
          },
          () => {},
          { enableHighAccuracy: true }
        );
        geoWatcherId.current = _geoWatcherId;
      } catch (e) {
        console.error("cannot watch position", e);
      }
    };

    const setVisible = (visible: boolean) => {
      // Update visibility independent of the geolocation branch, so ETA polling
      // resumes even when the geo watcher early-returns (e.g. iOS RN WebView).
      setStateRaw(
        produce((state: State) => {
          state.isVisible = visible;
        })
      );
    };

    const onVisibilityChange = () => {
      const visible = !document.hidden;
      refreshGeoWatcher();
      setVisible(visible);
    };

    // Some Android WebViews (notably react-native-webview) do NOT reliably fire
    // `visibilitychange` — nor update `document.hidden` — when the app returns
    // from the background via the home button. Without an extra signal
    // `isVisible` stays false, so useEtas/useStopEtas keep short-circuiting to
    // empty and every ETA is stuck "loading". Treat focus / pageshow as an
    // additional "app is in foreground" trigger to force polling to resume.
    // Pair this with the native app dispatching `focus` on AppState "active".
    const onResume = () => {
      refreshGeoWatcher();
      setVisible(true);
    };

    onVisibilityChange();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onResume);
    window.addEventListener("pageshow", onResume);
    return () => {
      if (geoWatcherId.current) {
        navigator.geolocation.clearWatch(geoWatcherId.current);
      }
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("pageshow", onResume);
    };
  }, [geoPermission, updateGeolocation]);

  const setManualGeolocation = useCallback(
    (manualGeolocation: GeoLocation | null) => {
      setStateRaw(
        produce((state: State) => {
          state.manualGeolocation = manualGeolocation;
        })
      );
    },
    []
  );

  const setGeoPermission = useCallback(
    (geoPermission: AppState["geoPermission"]) => {
      setState((state) => {
        state.geoPermission = geoPermission;
      });
    },
    [setState]
  );
  const geoWatcherId = useRef<number | null>(null);

  const updateGeoPermission = useCallback(
    (geoPermission: AppState["geoPermission"], deniedCallback?: () => void) => {
      if (geoPermission === "opening" || geoPermission === "force-opening") {
        setGeoPermission(geoPermission);
        if (window.iOSRNWebView !== true) {
          navigator.geolocation.getCurrentPosition(
            ({ coords: { latitude, longitude } }) => {
              updateGeolocation({ lat: latitude, lng: longitude });
              setGeoPermission("granted");
            },
            (err) => console.error("Fresh fix failed", err),
            { enableHighAccuracy: true }
          );
          geoWatcherId.current = navigator.geolocation.watchPosition(
            ({ coords: { latitude, longitude } }) => {
              updateGeolocation({ lat: latitude, lng: longitude });
              setGeoPermission("granted");
            },
            (positionError: GeolocationPositionError) => {
              console.log(positionError);
              setGeoPermission("denied");
              if (deniedCallback) deniedCallback();
            },
            { enableHighAccuracy: true }
          );
        }
      } else if (geoWatcherId.current) {
        navigator.geolocation.clearWatch(geoWatcherId.current);
        geoWatcherId.current = null;
        setGeoPermission(geoPermission);
      } else {
        setGeoPermission(geoPermission);
      }
    },
    [setGeoPermission, updateGeolocation]
  );

  const setCompassPermission = useCallback(
    (compassPermission: AppState["compassPermission"]) => {
      setState((state) => {
        state.compassPermission = compassPermission;
      });
    },
    [setState]
  );

  const toggleRouteFilter = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prev = state.isRouteFilter;
        const isRouteFilter = prev ? false : true;
        state.isRouteFilter = isRouteFilter;
      })
    );
  }, []);

  const toggleBusSortOrder = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prevOrder = state.busSortOrder;
        const busSortOrder =
          prevOrder === "KMB first" ? "CTB first" : "KMB first";
        state.busSortOrder = busSortOrder;
      })
    );
  }, []);

  const toggleNumPadOrder = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prevOrder = state.numPadOrder;
        const numPadOrder =
          prevOrder === "123456789c0b" ? "789456123c0b" : "123456789c0b";
        state.numPadOrder = numPadOrder;
      })
    );
  }, []);

  const toggleEtaFormat = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prev = state.etaFormat;
        const etaFormat = ETA_FORMAT_NEXT_TYPES[prev];
        state.etaFormat = etaFormat;
      })
    );
  }, []);

  const updateColorMode = useCallback((colorMode: ColorMode) => {
    setStateRaw(
      produce((state: State) => {
        state._colorMode = colorMode;
      })
    );
  }, []);

  const toggleColorMode = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prevColorMode = state._colorMode;
        let colorMode: ColorMode = "dark";
        switch (prevColorMode) {
          case "dark":
            colorMode = "light";
            break;
          case "light":
            colorMode = "system";
            break;
          default:
            colorMode = "dark";
            break;
        }
        state._colorMode = colorMode;
      })
    );
  }, []);

  const setThemeId = useCallback((themeId: string) => {
    if (!isThemeId(themeId)) return;
    setStateRaw(
      produce((state: State) => {
        if (themeId === CUSTOM_THEME_ID && state.customTheme === null) {
          // start customising from the theme currently in use
          state.customTheme = getEditableThemeColors(state.themeId, null);
        }
        if (themeId !== CUSTOM_THEME_ID) {
          // copy the chosen preset into the custom palette (overwrites it)
          state.customTheme = getEditableThemeColors(themeId, null);
        }
        state.themeId = themeId;
      })
    );
  }, []);

  const setCustomThemeColor = useCallback(
    (mode: "light" | "dark", key: ThemeColorKey, color: string) => {
      if (!isHexColor(color)) return;
      setStateRaw(
        produce((state: State) => {
          if (state.customTheme === null) {
            state.customTheme = getEditableThemeColors(state.themeId, null);
          }
          state.customTheme[mode][key] = color;
          state.themeId = CUSTOM_THEME_ID;
        })
      );
    },
    []
  );

  const resetCustomTheme = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        state.customTheme = getEditableThemeColors(DEFAULT_THEME_ID, null);
      })
    );
  }, []);

  const toggleEnergyMode = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prevEnergyMode = state.energyMode;
        const energyMode = !prevEnergyMode;
        state.energyMode = energyMode;
      })
    );
  }, []);

  const togglePlatformMode = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prevPlatformMode = state.platformMode;
        const platformMode = !prevPlatformMode;
        state.platformMode = platformMode;
      })
    );
  }, []);

  const toggleAnalytics = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prev = state.analytics;
        const analytics = !prev;
        state.analytics = analytics;
      })
    );
  }, []);

  const updateRefreshInterval = useCallback((refreshInterval: number) => {
    setStateRaw(
      produce((state: State) => {
        state.refreshInterval = refreshInterval;
      })
    );
  }, []);

  const toggleAnnotateScheduled = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prev = state.annotateScheduled;
        const annotateScheduled = !prev;
        state.annotateScheduled = annotateScheduled;
      })
    );
  }, []);

  const toggleVibrateDuration = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prevVibrateDuration = state.vibrateDuration;
        const vibrateDuration = prevVibrateDuration ? 0 : 1;
        state.vibrateDuration = vibrateDuration;
      })
    );
  }, []);

  const updateSearchRouteByButton = useCallback(
    (buttonValue: string) => {
      vibrate(state.vibrateDuration);
      setTimeout(() => {
        setStateRaw(
          produce((state: State) => {
            const prevSearchRoute = state.searchRoute;
            let ret;
            switch (buttonValue) {
              case "b":
                ret = prevSearchRoute.slice(0, -1);
                break;
              case "c":
                ret = "";
                break;
              default:
                ret = prevSearchRoute + buttonValue;
            }
            state.searchRoute = ret;
          })
        );
      }, 0);
    },
    [state.vibrateDuration]
  );

  const updateSelectedRoute = useCallback((route: string, seq: string = "") => {
    setStateRaw(
      produce((state: State) => {
        state.selectedRoute = `${route}/${seq}`;
      })
    );
  }, []);

  const addSearchHistory = useCallback((route: string) => {
    setStateRaw(
      produce((state: State) => {
        const newSearchHistory = [route, ...state.routeSearchHistory]
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .slice(0, 20);
        state.routeSearchHistory = newSearchHistory;
      })
    );
  }, []);

  const removeSearchHistoryByRouteId = useCallback((routeId: string) => {
    setStateRaw(
      produce((state: State) => {
        const newSearchHistory = state.routeSearchHistory.filter(
          (item) => item !== routeId
        );
        state.routeSearchHistory = newSearchHistory;
      })
    );
  }, []);

  const resetUsageRecord = useCallback(() => {
    localStorage.clear();
    updateGeolocation(DEFAULT_GEOLOCATION);
  }, [updateGeolocation]);

  const toggleIsRecentSearchShown = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        const prev = state.isRecentSearchShown;
        state.isRecentSearchShown = !prev;
      })
    );
  }, []);

  const toggleReduceMotion = useCallback(() => {
    setStateRaw(
      produce((state: State) => {
        state.reduceMotion = !state.reduceMotion;
      })
    );
  }, []);

  const changeLanguage = useCallback(
    (lang: Language) => {
      i18n.changeLanguage(lang);
    },
    [i18n]
  );

  const setFontSize = useCallback((fontSize: number) => {
    setStateRaw(
      produce((state: State) => {
        state.fontSize = fontSize;
      })
    );
  }, []);

  const setSearchRange = useCallback((searchRange: number) => {
    setStateRaw(
      produce((state: State) => {
        state.searchRange = searchRange;
      })
    );
  }, []);

  const setIsSearching = useCallback((searching: boolean) => {
    setStateRaw(
      produce((state: State) => {
        state.isSearching = searching;
      })
    );
  }, []);

  const openUrl = useCallback((url: string) => {
    // @ts-expect-error harmonyBridger exists in Harmony OS only
    if (typeof harmonyBridger !== "undefined") {
      if (url.startsWith("/")) {
        // @ts-expect-error harmonyBridger exists in Harmony OS only
        harmonyBridger.openUrl(`https://${window.location.hostname}${url}`);
      } else {
        // @ts-expect-error harmonyBridger exists in Harmony OS only
        harmonyBridger.openUrl(url);
      }
    } else {
      window.open(url, "_blank");
    }
  }, []);

  const calculateColorMode = useCallback(() => {
    if (state._colorMode === "light" || state._colorMode === "dark") {
      return state._colorMode;
    } else if (state._colorMode === "sun") {
      // light from sunrise to sunset, dark otherwise
      const { lat, lng } = geolocation.current;
      return getDaylightState(new Date(), lat, lng).isDaytime
        ? "light"
        : "dark";
    } else {
      if (
        window.systemColorScheme?.value &&
        ["light", "dark"].includes(window.systemColorScheme?.value)
      ) {
        return window.systemColorScheme?.value;
      }
      return window.matchMedia("(prefers-color-scheme: light)").matches
        ? "light"
        : "dark";
    }
  }, [state._colorMode]);
  // bumped at each sunrise / sunset to schedule the following switch
  const [sunTick, setSunTick] = useState(0);
  const [colorMode, setColorMode] = useState<"light" | "dark">(
    calculateColorMode()
  );
  useEffect(() => {
    setColorMode(calculateColorMode());

    if (state._colorMode === "system") {
      const themeListener = () => setColorMode(calculateColorMode());

      const mql = window.matchMedia("(prefers-color-scheme: light)");
      mql.addEventListener("change", themeListener);
      if (
        window.systemColorSchemeCallbacks &&
        Array.isArray(window.systemColorSchemeCallbacks)
      ) {
        window.systemColorSchemeCallbacks.push(themeListener);
      }

      return () => {
        mql.removeEventListener("change", themeListener);
        if (
          window.systemColorSchemeCallbacks &&
          Array.isArray(window.systemColorSchemeCallbacks)
        ) {
          window.systemColorSchemeCallbacks =
            window.systemColorSchemeCallbacks.filter(
              (cb) => cb !== themeListener
            );
        }
      };
    }
  }, [state._colorMode, calculateColorMode]);

  useEffect(() => {
    if (state._colorMode !== "sun" || !state.isVisible) return;
    // re-evaluate on resume (timers may be frozen in background) and switch
    // again at the next sunrise / sunset
    setColorMode(calculateColorMode());
    const { lat, lng } = geolocation.current;
    const { nextChange } = getDaylightState(new Date(), lat, lng);
    if (nextChange === null) return;
    // setTimeout overflows beyond ~24.8 days; sunrise/sunset is always sooner
    const delay = Math.min(
      nextChange.valueOf() - Date.now() + 1000,
      2 ** 31 - 1
    );
    const timer = setTimeout(() => {
      setColorMode(calculateColorMode());
      setSunTick((v) => v + 1);
    }, delay);
    return () => clearTimeout(timer);
  }, [state._colorMode, state.isVisible, sunTick, calculateColorMode]);

  useEffect(() => {
    window.ReactNativeWebView?.postMessage(
      JSON.stringify({
        type: "color-mode",
        value: colorMode,
      })
    );
    // @ts-expect-error harmonyBridger exists in Harmony OS only
    if (typeof harmonyBridger !== "undefined") {
      // @ts-expect-error harmonyBridger exists in Harmony OS only
      harmonyBridger.setTheme(colorMode);
    }
  }, [colorMode]);

  const importAppState = useCallback((appState: AppState) => {
    setStateRaw(appState);
  }, []);

  useEffect(() => {
    localStorage.setItem("geoPermission", state.geoPermission ?? "null");
  }, [state.geoPermission]);

  useEffect(() => {
    localStorage.setItem("compassPermission", state.compassPermission);
  }, [state.compassPermission]);

  useEffect(() => {
    localStorage.setItem("isRouteFilter", JSON.stringify(state.isRouteFilter));
  }, [state.isRouteFilter]);

  useEffect(() => {
    localStorage.setItem("busSortOrder", state.busSortOrder);
  }, [state.busSortOrder]);

  useEffect(() => {
    localStorage.setItem("numPadOrder", state.numPadOrder);
  }, [state.numPadOrder]);

  useEffect(() => {
    localStorage.setItem("etaFormat", state.etaFormat);
  }, [state.etaFormat]);

  useEffect(() => {
    localStorage.setItem("colorMode", state._colorMode);
  }, [state._colorMode]);

  useEffect(() => {
    localStorage.setItem("themeId", state.themeId);
  }, [state.themeId]);

  useEffect(() => {
    if (state.customTheme) {
      localStorage.setItem("customTheme", JSON.stringify(state.customTheme));
    } else {
      localStorage.removeItem("customTheme");
    }
  }, [state.customTheme]);

  useEffect(() => {
    localStorage.setItem("energyMode", JSON.stringify(state.energyMode));
  }, [state.energyMode]);

  useEffect(() => {
    localStorage.setItem("platformMode", JSON.stringify(state.platformMode));
  }, [state.platformMode]);

  useEffect(() => {
    localStorage.setItem(
      "isRecentSearchShown",
      JSON.stringify(state.isRecentSearchShown)
    );
  }, [state.isRecentSearchShown]);

  useEffect(() => {
    localStorage.setItem("reduceMotion", JSON.stringify(state.reduceMotion));
  }, [state.reduceMotion]);

  useEffect(() => {
    localStorage.setItem("analytics", JSON.stringify(state.analytics));
  }, [state.analytics]);

  useEffect(() => {
    localStorage.setItem(
      "refreshInterval",
      JSON.stringify(state.refreshInterval)
    );
  }, [state.refreshInterval]);

  useEffect(() => {
    localStorage.setItem(
      "routeSearchHistory",
      JSON.stringify(state.routeSearchHistory)
    );
  }, [state.routeSearchHistory]);

  useEffect(() => {
    localStorage.setItem(
      "annotateScheduled",
      JSON.stringify(state.annotateScheduled)
    );
  }, [state.annotateScheduled]);

  useEffect(() => {
    localStorage.setItem(
      "vibrateDuration",
      JSON.stringify(state.vibrateDuration)
    );
  }, [state.vibrateDuration]);

  useEffect(() => {
    localStorage.setItem("lang", language);
  }, [language]);

  useEffect(() => {
    localStorage.setItem("fontSize", JSON.stringify(state.fontSize));
  }, [state.fontSize]);

  useEffect(() => {
    localStorage.setItem("searchRange", JSON.stringify(state.searchRange));
  }, [state.searchRange]);

  const contextValue: AppContextValue = useMemo(
    () => ({
      ...state,
      geolocation,
      colorMode,
      setSearchRoute,
      updateSearchRouteByButton,
      updateSelectedRoute,
      setCompassPermission,
      updateGeolocation,
      setManualGeolocation,
      addSearchHistory,
      removeSearchHistoryByRouteId,
      resetUsageRecord,
      updateGeoPermission,
      toggleRouteFilter,
      toggleBusSortOrder,
      toggleNumPadOrder,
      toggleEtaFormat,
      toggleColorMode,
      updateColorMode,
      setThemeId,
      setCustomThemeColor,
      resetCustomTheme,
      toggleEnergyMode,
      togglePlatformMode,
      toggleVibrateDuration,
      toggleAnalytics,
      updateRefreshInterval,
      toggleAnnotateScheduled,
      toggleIsRecentSearchShown,
      toggleReduceMotion,
      changeLanguage,
      setFontSize,
      importAppState,
      setGeoPermission,
      setSearchRange,
      setIsSearching,
      openUrl,
    }),
    [
      state,
      colorMode,
      setSearchRoute,
      updateSearchRouteByButton,
      updateSelectedRoute,
      setCompassPermission,
      updateGeolocation,
      setManualGeolocation,
      addSearchHistory,
      removeSearchHistoryByRouteId,
      resetUsageRecord,
      updateGeoPermission,
      toggleRouteFilter,
      toggleBusSortOrder,
      toggleNumPadOrder,
      toggleEtaFormat,
      toggleColorMode,
      updateColorMode,
      setThemeId,
      setCustomThemeColor,
      resetCustomTheme,
      toggleEnergyMode,
      togglePlatformMode,
      toggleVibrateDuration,
      toggleAnalytics,
      updateRefreshInterval,
      toggleAnnotateScheduled,
      toggleIsRecentSearchShown,
      toggleReduceMotion,
      changeLanguage,
      setFontSize,
      importAppState,
      setGeoPermission,
      setSearchRange,
      setIsSearching,
      openUrl,
    ]
  );

  return (
    <AppContext.Provider value={contextValue}>{children}</AppContext.Provider>
  );
};

export default AppContext;
export type { AppContextValue };

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Address } from "./components/route-search/AddressInput";
import {
  DEFAULT_ENABLED_MODES,
  LeaveTime,
  MODE_FILTER_ORDER,
  SearchItinerary,
  SearchModeFilter,
  SearchSortBy,
  getDefaultLeaveTime,
  getLeaveDate,
} from "./components/route-search/types";

export type SearchStatus = "idle" | "searching" | "done";
export type SearchPhase = "direct" | "transfer" | null;

const RECENT_LOCATIONS_STORAGE_KEY = "routeSearchRecentLocations";
const SAVED_PLACES_STORAGE_KEY = "routeSearchSavedPlaces";
const PREFERENCES_STORAGE_KEY = "routeSearchPreferences";
const SESSION_STORAGE_KEY = "routeSearchSession";
const MAX_RECENT_LOCATIONS = 10;

const VALID_SORT_BY = new Set<SearchSortBy>([
  "best",
  "fastest",
  "transfers",
  "walk",
]);
const VALID_LEAVE_MODES = new Set(["now", "leave", "arrive"]);

export interface SavedPlaces {
  home: Address | null;
  work: Address | null;
  starred: Address[];
}

interface StoredSearchPreferences {
  sortBy: SearchSortBy;
  enabledModes: Record<SearchModeFilter, boolean>;
}

const isValidAddress = (item: unknown): item is Address => {
  if (!item || typeof item !== "object") return false;
  const addr = item as Partial<Address>;
  return (
    typeof addr.label === "string" &&
    addr.label.trim().length > 0 &&
    Boolean(addr.location) &&
    typeof addr.location?.lat === "number" &&
    typeof addr.location?.lng === "number" &&
    Number.isFinite(addr.location.lat) &&
    Number.isFinite(addr.location.lng) &&
    Math.abs(addr.location.lat) <= 90 &&
    Math.abs(addr.location.lng) <= 180
  );
};

const sanitizeAddress = (addr: Address): Address => ({
  label: addr.label.trim(),
  ...(addr.subtitle?.trim() ? { subtitle: addr.subtitle.trim() } : {}),
  location: { lat: addr.location.lat, lng: addr.location.lng },
  ...(addr.isCurrentLocation ? { isCurrentLocation: true } : {}),
});

const isValidLeaveTime = (item: unknown): item is LeaveTime => {
  if (!item || typeof item !== "object") return false;
  const lt = item as Partial<LeaveTime>;
  if (
    typeof lt.mode !== "string" ||
    !VALID_LEAVE_MODES.has(lt.mode) ||
    typeof lt.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(lt.date) ||
    typeof lt.time !== "string" ||
    !/^\d{2}:\d{2}$/.test(lt.time)
  ) {
    return false;
  }
  const [y, m, d] = lt.date.split("-").map(Number);
  const [hh, mm] = lt.time.split(":").map(Number);
  if (
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > 31 ||
    hh < 0 ||
    hh > 23 ||
    mm < 0 ||
    mm > 59
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
};

interface StoredSearchSession {
  locations: SearchContextState["locations"];
  leaveTime: LeaveTime;
}

const loadSession = (): Partial<SearchContextState> => {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};

    let start = isValidAddress(parsed.locations?.start)
      ? sanitizeAddress(parsed.locations.start)
      : null;
    const end = isValidAddress(parsed.locations?.end)
      ? sanitizeAddress(parsed.locations.end)
      : null;

    const isInvalidGpsPair = Boolean(
      end?.isCurrentLocation && (!start || start.isCurrentLocation)
    );
    if (isInvalidGpsPair) {
      start = null;
    }

    const savedLeave: LeaveTime = isValidLeaveTime(parsed.leaveTime)
      ? parsed.leaveTime
      : getDefaultLeaveTime();
    // Refresh "now" and expired saved leave/arrive times on reload
    const leaveTime: LeaveTime =
      savedLeave.mode === "now" ||
      getLeaveDate(savedLeave).getTime() <= Date.now()
        ? getDefaultLeaveTime()
        : savedLeave;

    const canSearch = Boolean(end && !isInvalidGpsPair);
    return {
      locations: { start, end },
      leaveTime,
      status: canSearch ? "searching" : "idle",
      phase: canSearch ? "direct" : null,
      results: [],
      selectedId: null,
      view: "list",
    };
  } catch {
    return {};
  }
};

const saveSession = (session: StoredSearchSession) => {
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota or private-mode errors
  }
};

const loadPreferences = (): StoredSearchPreferences => {
  try {
    const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) {
      return {
        sortBy: "best",
        enabledModes: { ...DEFAULT_ENABLED_MODES },
      };
    }
    const parsed = JSON.parse(raw);
    const sortBy: SearchSortBy = VALID_SORT_BY.has(parsed?.sortBy)
      ? parsed.sortBy
      : "best";
    const enabledModes: Record<SearchModeFilter, boolean> = {
      ...DEFAULT_ENABLED_MODES,
    };
    if (parsed?.enabledModes && typeof parsed.enabledModes === "object") {
      for (const mode of MODE_FILTER_ORDER) {
        if (typeof parsed.enabledModes[mode] === "boolean") {
          enabledModes[mode] = parsed.enabledModes[mode];
        }
      }
      if (!MODE_FILTER_ORDER.some((m) => enabledModes[m])) {
        Object.assign(enabledModes, DEFAULT_ENABLED_MODES);
      }
    }
    return { sortBy, enabledModes };
  } catch {
    return {
      sortBy: "best",
      enabledModes: { ...DEFAULT_ENABLED_MODES },
    };
  }
};

const savePreferences = (prefs: StoredSearchPreferences) => {
  try {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private-mode errors
  }
};

export const getRecentAddressKey = (addr: Address): string =>
  addr.label.trim().toLowerCase();

const isSameLocation = (a: Address, b: Address): boolean =>
  Math.abs(a.location.lat - b.location.lat) < 0.0001 &&
  Math.abs(a.location.lng - b.location.lng) < 0.0001;

const loadRecentLocations = (): Address[] => {
  try {
    const raw = localStorage.getItem(RECENT_LOCATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidAddress)
      .map((item) => sanitizeAddress({ ...item, isCurrentLocation: false }))
      .slice(0, MAX_RECENT_LOCATIONS);
  } catch {
    return [];
  }
};

const saveRecentLocations = (items: Address[]) => {
  try {
    localStorage.setItem(RECENT_LOCATIONS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota or private-mode errors
  }
};

const loadSavedPlaces = (): SavedPlaces => {
  try {
    const raw = localStorage.getItem(SAVED_PLACES_STORAGE_KEY);
    if (!raw) return { home: null, work: null, starred: [] };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { home: null, work: null, starred: [] };
    }
    const home = isValidAddress(parsed.home)
      ? sanitizeAddress({ ...parsed.home, isCurrentLocation: false })
      : null;
    const work = isValidAddress(parsed.work)
      ? sanitizeAddress({ ...parsed.work, isCurrentLocation: false })
      : null;
    const starred = Array.isArray(parsed.starred)
      ? parsed.starred
          .filter(isValidAddress)
          .map((item: Address) =>
            sanitizeAddress({ ...item, isCurrentLocation: false })
          )
          .slice(0, 20)
      : [];
    return { home, work, starred };
  } catch {
    return { home: null, work: null, starred: [] };
  }
};

const saveSavedPlaces = (places: SavedPlaces) => {
  try {
    localStorage.setItem(SAVED_PLACES_STORAGE_KEY, JSON.stringify(places));
  } catch {
    // Ignore storage quota or private-mode errors
  }
};

export interface SearchContextState {
  locations: {
    start: Address | null;
    end: Address | null;
  };
  sortBy: SearchSortBy;
  enabledModes: Record<SearchModeFilter, boolean>;
  leaveTime: LeaveTime;
  status: SearchStatus;
  phase: SearchPhase;
  results: SearchItinerary[];
  selectedId: string | null;
  view: "list" | "detail";
}

interface SearchContextValue extends SearchContextState {
  recentLocations: Address[];
  addRecentLocation: (addr: Address) => void;
  removeRecentLocation: (addr: Address) => void;
  savedPlaces: SavedPlaces;
  setSavedPlace: (slot: "home" | "work", addr: Address | null) => void;
  toggleStarredPlace: (addr: Address) => void;
  setState: React.Dispatch<React.SetStateAction<SearchContextState>>;
}

const SearchContext = React.createContext({} as SearchContextValue);

export const SearchContextProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [state, setState] = useState<SearchContextState>(() => ({
    ...DEFAULT_STATE,
    ...loadPreferences(),
    ...loadSession(),
  }));
  const [recentLocations, setRecentLocations] = useState<Address[]>(() =>
    loadRecentLocations()
  );
  const [savedPlaces, setSavedPlaces] = useState<SavedPlaces>(() =>
    loadSavedPlaces()
  );

  useEffect(() => {
    savePreferences({
      sortBy: state.sortBy,
      enabledModes: state.enabledModes,
    });
  }, [state.sortBy, state.enabledModes]);

  useEffect(() => {
    saveSession({
      locations: state.locations,
      leaveTime: state.leaveTime,
    });
  }, [state.locations, state.leaveTime]);

  const addRecentLocation = useCallback((addr: Address) => {
    if (!addr || addr.isCurrentLocation || !addr.label.trim()) return;
    const clean = sanitizeAddress({ ...addr, isCurrentLocation: false });
    setRecentLocations((prev) => {
      const next = [
        clean,
        ...prev.filter((item) => !isSameLocation(item, clean)),
      ].slice(0, MAX_RECENT_LOCATIONS);
      saveRecentLocations(next);
      return next;
    });
  }, []);

  const removeRecentLocation = useCallback((addr: Address) => {
    setRecentLocations((prev) => {
      const next = prev.filter((item) => !isSameLocation(item, addr));
      saveRecentLocations(next);
      return next;
    });
  }, []);

  const setSavedPlace = useCallback(
    (slot: "home" | "work", addr: Address | null) => {
      const clean = addr
        ? sanitizeAddress({ ...addr, isCurrentLocation: false })
        : null;
      setSavedPlaces((prev) => {
        const next: SavedPlaces = { ...prev, [slot]: clean };
        saveSavedPlaces(next);
        return next;
      });
    },
    []
  );

  const toggleStarredPlace = useCallback((addr: Address) => {
    if (!addr || addr.isCurrentLocation || !addr.label.trim()) return;
    const clean = sanitizeAddress({ ...addr, isCurrentLocation: false });
    setSavedPlaces((prev) => {
      const exists = prev.starred.some((item) => isSameLocation(item, clean));
      const starred = exists
        ? prev.starred.filter((item) => !isSameLocation(item, clean))
        : [clean, ...prev.starred].slice(0, 20);
      const next: SavedPlaces = { ...prev, starred };
      saveSavedPlaces(next);
      return next;
    });
  }, []);

  const contextValue: SearchContextValue = useMemo(
    () => ({
      ...state,
      recentLocations,
      addRecentLocation,
      removeRecentLocation,
      savedPlaces,
      setSavedPlace,
      toggleStarredPlace,
      setState,
    }),
    [
      state,
      recentLocations,
      addRecentLocation,
      removeRecentLocation,
      savedPlaces,
      setSavedPlace,
      toggleStarredPlace,
    ]
  );

  return (
    <SearchContext.Provider value={contextValue}>
      {children}
    </SearchContext.Provider>
  );
};

export default SearchContext;

const DEFAULT_STATE: SearchContextState = {
  locations: {
    start: null,
    end: null,
  },
  sortBy: "best",
  enabledModes: { ...DEFAULT_ENABLED_MODES },
  leaveTime: getDefaultLeaveTime(),
  status: "idle",
  phase: null,
  results: [],
  selectedId: null,
  view: "list",
};

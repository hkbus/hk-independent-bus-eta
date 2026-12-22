import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Address } from "./components/route-search/AddressInput";
import {
  DEFAULT_ENABLED_MODES,
  LeaveTime,
  MODE_FILTER_ORDER,
  SearchItinerary,
  SearchModeFilter,
  SearchSortBy,
  WalkCap,
  getDefaultLeaveTime,
} from "./components/route-search/types";

export type SearchStatus = "idle" | "searching" | "done";
export type SearchPhase = "direct" | "transfer" | null;

const RECENT_LOCATIONS_STORAGE_KEY = "routeSearchRecentLocations";
const PREFERENCES_STORAGE_KEY = "routeSearchPreferences";
const SESSION_STORAGE_KEY = "routeSearchSession";
const MAX_RECENT_LOCATIONS = 10;

const VALID_SORT_BY = new Set<SearchSortBy>(["best", "transfers", "walk"]);
const VALID_WALK_CAPS = new Set<WalkCap>([300, 500, 800]);
const VALID_LEAVE_MODES = new Set(["now", "leave", "arrive", "last"]);

interface StoredSearchPreferences {
  sortBy: SearchSortBy;
  walkCap: WalkCap;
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
    Number.isFinite(addr.location.lng)
  );
};

const isValidLeaveTime = (item: unknown): item is LeaveTime => {
  if (!item || typeof item !== "object") return false;
  const lt = item as Partial<LeaveTime>;
  return (
    typeof lt.mode === "string" &&
    VALID_LEAVE_MODES.has(lt.mode) &&
    typeof lt.date === "string" &&
    typeof lt.time === "string"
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

    const start = isValidAddress(parsed.locations?.start)
      ? {
          label: parsed.locations.start.label,
          location: {
            lat: parsed.locations.start.location.lat,
            lng: parsed.locations.start.location.lng,
          },
          ...(parsed.locations.start.isCurrentLocation
            ? { isCurrentLocation: true }
            : {}),
        }
      : null;
    const end = isValidAddress(parsed.locations?.end)
      ? {
          label: parsed.locations.end.label,
          location: {
            lat: parsed.locations.end.location.lat,
            lng: parsed.locations.end.location.lng,
          },
        }
      : null;

    const savedLeave: LeaveTime = isValidLeaveTime(parsed.leaveTime)
      ? parsed.leaveTime
      : getDefaultLeaveTime();
    // Refresh "now" timestamp on reload so searches always reflect current time
    const leaveTime: LeaveTime =
      savedLeave.mode === "now" ? getDefaultLeaveTime() : savedLeave;

    return {
      locations: { start, end },
      leaveTime,
      status: end ? "searching" : "idle",
      phase: end ? "direct" : null,
      results: [],
      selectedId: null,
      view: "list",
      stopOverrides: {},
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
        walkCap: 500,
        enabledModes: { ...DEFAULT_ENABLED_MODES },
      };
    }
    const parsed = JSON.parse(raw);
    const sortBy: SearchSortBy = VALID_SORT_BY.has(parsed?.sortBy)
      ? parsed.sortBy
      : "best";
    const walkCap: WalkCap = VALID_WALK_CAPS.has(parsed?.walkCap)
      ? parsed.walkCap
      : 500;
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
    return { sortBy, walkCap, enabledModes };
  } catch {
    return {
      sortBy: "best",
      walkCap: 500,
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

const isSameLocation = (a: Address, b: Address): boolean => {
  if (getRecentAddressKey(a) === getRecentAddressKey(b)) return true;
  return (
    Math.abs(a.location.lat - b.location.lat) < 0.0001 &&
    Math.abs(a.location.lng - b.location.lng) < 0.0001
  );
};

const loadRecentLocations = (): Address[] => {
  try {
    const raw = localStorage.getItem(RECENT_LOCATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidAddress)
      .map((item) => ({
        label: item.label,
        location: { lat: item.location.lat, lng: item.location.lng },
      }))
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

export interface SearchContextState {
  locations: {
    start: Address | null;
    end: Address | null;
  };
  sortBy: SearchSortBy;
  walkCap: WalkCap;
  enabledModes: Record<SearchModeFilter, boolean>;
  leaveTime: LeaveTime;
  status: SearchStatus;
  phase: SearchPhase;
  results: SearchItinerary[];
  selectedId: string | null;
  view: "list" | "detail";
  stopOverrides: Record<string, number>;
}

interface SearchContextValue extends SearchContextState {
  recentLocations: Address[];
  addRecentLocation: (addr: Address) => void;
  removeRecentLocation: (addr: Address) => void;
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

  useEffect(() => {
    savePreferences({
      sortBy: state.sortBy,
      walkCap: state.walkCap,
      enabledModes: state.enabledModes,
    });
  }, [state.sortBy, state.walkCap, state.enabledModes]);

  useEffect(() => {
    saveSession({
      locations: state.locations,
      leaveTime: state.leaveTime,
    });
  }, [state.locations, state.leaveTime]);

  const addRecentLocation = useCallback((addr: Address) => {
    if (!addr || addr.isCurrentLocation || !addr.label.trim()) return;
    const clean: Address = {
      label: addr.label.trim(),
      location: { lat: addr.location.lat, lng: addr.location.lng },
    };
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

  const contextValue: SearchContextValue = useMemo(
    () => ({
      ...state,
      recentLocations,
      addRecentLocation,
      removeRecentLocation,
      setState,
    }),
    [state, recentLocations, addRecentLocation, removeRecentLocation]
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
  walkCap: 500,
  enabledModes: { ...DEFAULT_ENABLED_MODES },
  leaveTime: getDefaultLeaveTime(),
  status: "idle",
  phase: null,
  results: [],
  selectedId: null,
  view: "list",
  stopOverrides: {},
};

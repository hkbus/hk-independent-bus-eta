import React, { useCallback, useMemo, useState } from "react";
import { Address } from "./components/route-search/AddressInput";
import {
  DEFAULT_ENABLED_MODES,
  LeaveTime,
  SearchItinerary,
  SearchModeFilter,
  SearchSortBy,
  WalkCap,
  getDefaultLeaveTime,
} from "./components/route-search/types";

export type SearchStatus = "idle" | "searching" | "done";
export type SearchPhase = "direct" | "transfer" | null;

const RECENT_LOCATIONS_STORAGE_KEY = "routeSearchRecentLocations";
const MAX_RECENT_LOCATIONS = 10;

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
      .filter(
        (item): item is Address =>
          Boolean(item) &&
          typeof item.label === "string" &&
          item.label.trim().length > 0 &&
          Boolean(item.location) &&
          typeof item.location.lat === "number" &&
          typeof item.location.lng === "number" &&
          Number.isFinite(item.location.lat) &&
          Number.isFinite(item.location.lng)
      )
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
  const [state, setState] = useState<SearchContextState>(DEFAULT_STATE);
  const [recentLocations, setRecentLocations] = useState<Address[]>(() =>
    loadRecentLocations()
  );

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

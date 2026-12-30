import {
  useCallback,
  useContext,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import SearchContext, { type SearchContextState } from "../../SearchContext";
import AppContext from "../../context/AppContext";
import { vibrate } from "../../utils";
import type { Address } from "./AddressInput";
import type { SheetSnap } from "./DraggableSheet";
import {
  LeaveTime,
  SearchModeFilter,
  SearchSortBy,
  getDefaultLeaveTime,
} from "./types";

const refreshLeaveTime = (leaveTime: LeaveTime): LeaveTime =>
  leaveTime.mode === "now" ? getDefaultLeaveTime() : leaveTime;

const withLocations = (
  prev: SearchContextState,
  locations: SearchContextState["locations"],
  canSearch: boolean
): SearchContextState => ({
  ...prev,
  locations,
  leaveTime: refreshLeaveTime(prev.leaveTime),
  status: canSearch ? "searching" : "idle",
  phase: canSearch ? "direct" : null,
  results: [],
  selectedId: null,
  view: "list",
});

/** User actions of the search page that update the shared search state. */
const useSearchActions = ({
  setSheetSnap,
  bumpSearchNonce,
}: {
  setSheetSnap: Dispatch<SetStateAction<SheetSnap>>;
  bumpSearchNonce: () => void;
}) => {
  const { t } = useTranslation();
  const { geolocation, geoPermission, vibrateDuration } =
    useContext(AppContext);
  const { addRecentLocation, setState } = useContext(SearchContext);

  const handleStartChange = useCallback(
    (address: Address | null) => {
      if (address && !address.isCurrentLocation) addRecentLocation(address);
      setState((prev) => {
        const endIsGps = Boolean(prev.locations.end?.isCurrentLocation);
        if (address?.isCurrentLocation && endIsGps) return prev;
        return withLocations(
          prev,
          { ...prev.locations, start: address },
          Boolean(prev.locations.end && (address || !endIsGps))
        );
      });
    },
    [setState, addRecentLocation]
  );

  const handleEndChange = useCallback(
    (address: Address | null) => {
      if (address && !address.isCurrentLocation) addRecentLocation(address);
      setSheetSnap(address ? "default" : "minimized");
      setState((prev) => {
        const startIsGps =
          prev.locations.start?.isCurrentLocation || !prev.locations.start;
        if (address?.isCurrentLocation && startIsGps) {
          // Allow picking Your location as destination by clearing implicit/explicit GPS start
          return withLocations(prev, { start: null, end: address }, false);
        }
        return withLocations(
          prev,
          { ...prev.locations, end: address },
          Boolean(address)
        );
      });
    },
    [setState, addRecentLocation, setSheetSnap]
  );

  const handleReverseClick = useCallback(() => {
    vibrate(vibrateDuration);
    setState((prev) => {
      const { start, end } = prev.locations;
      if (
        (!start && !end) ||
        (!start && end?.isCurrentLocation) ||
        (start?.isCurrentLocation && !end)
      ) {
        return prev;
      }
      if (!end) {
        return withLocations(
          prev,
          { start: null, end: start },
          geoPermission === "granted"
        );
      }
      if (!start && geoPermission !== "granted") {
        return withLocations(prev, { start: end, end: null }, false);
      }
      const effectiveStart: Address = start ?? {
        label: t("你的位置"),
        location: geolocation.current,
        isCurrentLocation: true,
      };
      return withLocations(prev, { start: end, end: effectiveStart }, true);
    });
  }, [vibrateDuration, setState, t, geolocation, geoPermission]);

  const handleSelectItinerary = useCallback(
    (id: string) => {
      vibrate(vibrateDuration);
      setSheetSnap("default");
      setState((prev) => ({
        ...prev,
        selectedId: id,
        view: "detail",
      }));
    },
    [vibrateDuration, setState, setSheetSnap]
  );

  const handleRefresh = useCallback(() => {
    vibrate(vibrateDuration);
    bumpSearchNonce();
    setState((prev) => ({
      ...prev,
      leaveTime: refreshLeaveTime(prev.leaveTime),
      status: prev.locations.end ? "searching" : "idle",
      phase: prev.locations.end ? "direct" : null,
      results: [],
      selectedId: null,
    }));
  }, [vibrateDuration, setState, bumpSearchNonce]);

  const handleLeaveTimeChange = useCallback(
    (next: LeaveTime) => {
      vibrate(vibrateDuration);
      bumpSearchNonce();
      setState((prev) => ({
        ...prev,
        leaveTime: next,
        status: prev.locations.end ? "searching" : "idle",
        phase: prev.locations.end ? "direct" : null,
        results: [],
        selectedId: null,
      }));
    },
    [vibrateDuration, setState, bumpSearchNonce]
  );

  const handleToggleMode = useCallback(
    (mode: SearchModeFilter) => {
      vibrate(vibrateDuration);
      setState((prev) => {
        const count = Object.values(prev.enabledModes).filter(Boolean).length;
        if (prev.enabledModes[mode] && count === 1) return prev;
        return {
          ...prev,
          enabledModes: {
            ...prev.enabledModes,
            [mode]: !prev.enabledModes[mode],
          },
        };
      });
    },
    [vibrateDuration, setState]
  );

  const handleSortChange = useCallback(
    (next: SearchSortBy) => {
      vibrate(vibrateDuration);
      setState((prev) => ({ ...prev, sortBy: next }));
    },
    [vibrateDuration, setState]
  );

  const handleBackToList = useCallback(() => {
    setSheetSnap("default");
    setState((prev) => ({ ...prev, view: "list" }));
  }, [setSheetSnap, setState]);

  return {
    handleStartChange,
    handleEndChange,
    handleReverseClick,
    handleSelectItinerary,
    handleRefresh,
    handleLeaveTimeChange,
    handleToggleMode,
    handleSortChange,
    handleBackToList,
  };
};

export default useSearchActions;

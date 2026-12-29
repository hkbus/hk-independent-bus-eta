import { useContext, useEffect, type MutableRefObject } from "react";
import SearchContext from "../../SearchContext";
import {
  getDefaultLeaveTime,
  type ItineraryGroup,
  type SearchItinerary,
} from "./types";

const useStaleSearchReload = ({
  lastSearchedAtRef,
  groupedResults,
  selectedItinerary,
}: {
  lastSearchedAtRef: MutableRefObject<number>;
  groupedResults: ItineraryGroup[];
  selectedItinerary: SearchItinerary | null;
}) => {
  const { view, leaveTime, status, locations, setState } =
    useContext(SearchContext);

  // If the user returns to an old "now" search (>= 2× the journey duration ago,
  // clamped to 10–30 min) while on the results list, reset "now" to the current
  // clock and reload. Never interrupt an active detail timeline mid-journey.
  useEffect(() => {
    if (
      view === "detail" ||
      leaveTime.mode !== "now" ||
      status !== "done" ||
      !locations.end ||
      groupedResults.length === 0
    ) {
      return;
    }

    const refJourneyMin =
      selectedItinerary?.estTotalMin ?? groupedResults[0].primary.estTotalMin;
    const staleAfterMs = Math.min(30, Math.max(10, refJourneyMin * 2)) * 60000;

    const checkAndReloadIfStale = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() - lastSearchedAtRef.current < staleAfterMs) return;
      lastSearchedAtRef.current = Date.now();
      setState((prev) => ({
        ...prev,
        leaveTime: getDefaultLeaveTime(),
        results: [],
        selectedId: null,
        status: "searching",
        phase: "direct",
      }));
    };

    checkAndReloadIfStale();
    const timer = window.setInterval(checkAndReloadIfStale, 60000);
    document.addEventListener("visibilitychange", checkAndReloadIfStale);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkAndReloadIfStale);
    };
  }, [
    view,
    leaveTime.mode,
    status,
    locations.end,
    groupedResults,
    selectedItinerary,
    lastSearchedAtRef,
    setState,
  ]);
};

export default useStaleSearchReload;

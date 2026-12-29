import { useContext, useEffect, useMemo, useState } from "react";
import SearchContext from "../../SearchContext";
import type { ItineraryGroup, SearchItinerary } from "./types";
import type { RankedResults } from "./useRankedResults";

/** Resolves the selected itinerary, keeping its group pinned while the detail view is open. */
const useSelectedItinerary = ({
  activeResults,
  groupedResults,
}: Pick<RankedResults, "activeResults" | "groupedResults">) => {
  const { view, status, selectedId, results } = useContext(SearchContext);

  const selectedItinerary = useMemo(
    () =>
      (view === "detail" && selectedId
        ? results.find((r) => r.id === selectedId)
        : undefined) ??
      groupedResults[0]?.primary ??
      activeResults[0] ??
      null,
    [view, selectedId, results, groupedResults, activeResults]
  );

  const liveSelectedGroup = useMemo(
    () =>
      selectedItinerary
        ? (groupedResults.find((g) =>
            g.items.some((item) => item.id === selectedItinerary.id)
          ) ?? null)
        : null,
    [groupedResults, selectedItinerary]
  );

  const [pinnedDetailGroup, setPinnedDetailGroup] =
    useState<ItineraryGroup | null>(null);
  useEffect(() => {
    if (view !== "detail" || status === "searching" || !selectedId) {
      setPinnedDetailGroup(null);
      return;
    }
    if (
      liveSelectedGroup &&
      liveSelectedGroup.items.some((item) => item.id === selectedId)
    ) {
      setPinnedDetailGroup(liveSelectedGroup);
    } else if (
      pinnedDetailGroup &&
      !pinnedDetailGroup.items.some((item) => item.id === selectedId)
    ) {
      setPinnedDetailGroup(null);
    }
  }, [view, status, selectedId, liveSelectedGroup, pinnedDetailGroup]);

  const selectedGroup =
    liveSelectedGroup ??
    (view === "detail" &&
    selectedItinerary &&
    pinnedDetailGroup?.items.some((item) => item.id === selectedItinerary.id)
      ? pinnedDetailGroup
      : null);

  // Follow each grouped leg's first (catchable-by-ETA) alternative on the map
  // so route colors, polylines, and stops match the reordered badges.
  const selectedDisplayItinerary = useMemo<SearchItinerary | null>(() => {
    if (!selectedItinerary) return null;
    if (!selectedGroup) return selectedItinerary;
    let tIdx = 0;
    let changed = false;
    const nextLegs = selectedItinerary.legs.map((leg) => {
      if (leg.type !== "transit") return leg;
      const bestAlt = selectedGroup.legOptions[tIdx++]?.[0];
      if (
        bestAlt &&
        (bestAlt.routeId !== leg.routeId ||
          bestAlt.co !== leg.co ||
          bestAlt.on !== leg.on ||
          bestAlt.off !== leg.off)
      ) {
        changed = true;
        return { ...bestAlt, key: leg.key };
      }
      return leg;
    });
    return changed
      ? { ...selectedItinerary, legs: nextLegs }
      : selectedItinerary;
  }, [selectedItinerary, selectedGroup]);

  return { selectedItinerary, selectedGroup, selectedDisplayItinerary };
};

export default useSelectedItinerary;

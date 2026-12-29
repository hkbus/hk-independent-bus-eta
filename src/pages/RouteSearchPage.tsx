import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Box, Paper, SxProps, Theme } from "@mui/material";
import { useTranslation } from "react-i18next";
import AppContext from "../context/AppContext";
import DbContext from "../context/DbContext";
import SearchContext from "../SearchContext";
import useLanguage from "../hooks/useTranslation";
import useOnline from "../hooks/useOnline";
import { setSeoHeader } from "../utils";
import SearchMap from "../components/map/maplibre/SearchMap";
import DraggableSheet from "../components/route-search/DraggableSheet";
import MapPickOverlay from "../components/route-search/MapPickOverlay";
import SavedPlaceDialog from "../components/route-search/SavedPlaceDialog";
import SearchDetailView from "../components/route-search/SearchDetailView";
import SearchEndpointsBar from "../components/route-search/SearchEndpointsBar";
import SearchFilterBar from "../components/route-search/SearchFilterBar";
import SearchResultsPanel from "../components/route-search/SearchResultsPanel";
import SheetPage from "../components/route-search/SheetPage";
import SheetPager from "../components/route-search/SheetPager";
import {
  energySheetSx,
  fullMapSx,
  stageSx,
} from "../components/route-search/searchLayoutSx";
import {
  getLeaveDate,
  isSameNightWindow,
} from "../components/route-search/types";
import useEtaGate from "../components/route-search/useEtaGate";
import useEtaTracker from "../components/route-search/useEtaTracker";
import useMapPick from "../components/route-search/useMapPick";
import useNowTick from "../components/route-search/useNowTick";
import useRankedResults from "../components/route-search/useRankedResults";
import useSearchActions from "../components/route-search/useSearchActions";
import useSearchRunner from "../components/route-search/useSearchRunner";
import useSelectedItinerary from "../components/route-search/useSelectedItinerary";
import useSheetStage, {
  DETAIL_SHEET,
  LIST_SHEET,
} from "../components/route-search/useSheetStage";
import useStaleSearchReload from "../components/route-search/useStaleSearchReload";

const RouteSearch = () => {
  const { t } = useTranslation();
  const language = useLanguage();
  const isOnline = useOnline() === "online";
  const {
    AppTitle,
    db: { routeList },
  } = useContext(DbContext);
  const { geolocation, geoPermission, energyMode } = useContext(AppContext);
  const { locations, sortBy, enabledModes, leaveTime, status, view } =
    useContext(SearchContext);

  const [savedPlaceDialogSlot, setSavedPlaceDialogSlot] = useState<
    "home" | "work" | null
  >(null);

  const mtrStopIds = useMemo(() => {
    const ids = new Set<string>();
    Object.values(routeList).forEach((route) => {
      if (Array.isArray(route.co) && route.co.includes("mtr")) {
        Object.values(route.stops ?? {}).forEach((arr) => {
          if (Array.isArray(arr)) arr.forEach((id) => ids.add(id));
        });
      }
    });
    return ids;
  }, [routeList]);

  const stage = useSheetStage(() => (locations.end ? "default" : "minimized"));
  const { sheetSnap, setSheetSnap } = stage;

  useEffect(() => {
    setSeoHeader({
      title: t("點對點路線搜尋") + " - " + t(AppTitle),
      description: t("route-search-page-description"),
      lang: language,
    });
  }, [language, t, AppTitle]);

  const isEndCurrentLocation = Boolean(locations.end?.isCurrentLocation);
  const isStartCurrentLocation = useMemo(() => {
    if (locations.start?.isCurrentLocation) return true;
    if (!locations.start) return !isEndCurrentLocation;
    if (geoPermission !== "granted") return false;
    const g = geolocation.current;
    return (
      Math.abs(locations.start.location.lat - g.lat) < 0.0001 &&
      Math.abs(locations.start.location.lng - g.lng) < 0.0001
    );
  }, [locations.start, geolocation, geoPermission, isEndCurrentLocation]);

  const nowTick = useNowTick(status);
  const leaveDate = useMemo(() => getLeaveDate(leaveTime), [leaveTime]);
  const isFutureDeparture = leaveTime.mode !== "now";
  const isLiveDepartWindow = useMemo(
    () => !isFutureDeparture || isSameNightWindow(leaveDate.getTime(), nowTick),
    [isFutureDeparture, leaveDate, nowTick]
  );

  const etaTracker = useEtaTracker({
    status,
    end: locations.end,
    leaveTime,
    isLiveDepartWindow,
  });
  const { clearAvailability } = etaTracker;
  const handleSearchStart = useCallback(() => {
    clearAvailability();
    setSheetSnap((prev) => (prev === "minimized" ? "default" : prev));
  }, [clearAvailability, setSheetSnap]);
  const {
    startLocation,
    endLocation,
    searchNonce,
    bumpSearchNonce,
    lastSearchedAtRef,
  } = useSearchRunner(handleSearchStart);

  const ranked = useRankedResults({
    leaveDate,
    nowTick,
    isOnline,
    isLiveDepartWindow,
    searchNonce,
    etaTracker,
  });
  const etaGate = useEtaGate({
    status,
    end: locations.end,
    leaveTime,
    isLiveDepartWindow,
    expectedEtaKeys: ranked.expectedEtaKeys,
    settledEtaKeys: etaTracker.settledEtaKeys,
  });
  const { selectedItinerary, selectedGroup, selectedDisplayItinerary } =
    useSelectedItinerary(ranked);
  useStaleSearchReload({
    lastSearchedAtRef,
    groupedResults: ranked.groupedResults,
    selectedItinerary,
  });

  const actions = useSearchActions({ setSheetSnap, bumpSearchNonce });
  const mapPick = useMapPick({
    onPickStart: actions.handleStartChange,
    onPickEnd: actions.handleEndChange,
  });
  const { mapPickTarget, setMapPickTarget } = mapPick;

  const [focusedLegIdx, setFocusedLegIdx] = useState<number | null>(null);
  useEffect(() => {
    setFocusedLegIdx(null);
  }, [view, selectedItinerary?.id]);
  const handleLegClick = useCallback(
    (legIdx: number) => {
      setFocusedLegIdx((prev) => (prev === legIdx ? null : legIdx));
      // An expanded sheet covers the map.
      setSheetSnap((prev) => (prev === "expanded" ? "default" : prev));
    },
    [setSheetSnap]
  );

  const detailView =
    view === "detail" && selectedItinerary && locations.end && endLocation ? (
      <SearchDetailView
        key={selectedItinerary.id}
        selectedItinerary={selectedItinerary}
        selectedGroup={selectedGroup}
        startLocation={startLocation}
        endLocation={endLocation}
        endLabel={locations.end.label}
        isStartCurrentLocation={isStartCurrentLocation}
        leaveDate={leaveDate}
        detailDepartMs={ranked.getItineraryDepartMs(selectedItinerary)}
        adjustedTotalMin={ranked.getItineraryWalkAdjustedTotalMin(
          selectedItinerary
        )}
        isEstimatedByDefault={!isOnline || !isLiveDepartWindow}
        focusedLegIdx={focusedLegIdx}
        onLegClick={handleLegClick}
        onBack={actions.handleBackToList}
      />
    ) : null;

  const sheetSize = detailView ? DETAIL_SHEET : LIST_SHEET;
  const sheetHeight = stage.getSheetHeightPx(sheetSize);

  const listHeader = (
    <Box sx={filterWrapSx}>
      <SearchFilterBar
        leaveTime={leaveTime}
        displayDate={leaveDate}
        enabledModes={enabledModes}
        sortBy={sortBy}
        onRefresh={actions.handleRefresh}
        onLeaveTimeChange={actions.handleLeaveTimeChange}
        onToggleMode={actions.handleToggleMode}
        onSortChange={actions.handleSortChange}
      />
    </Box>
  );

  const listBody = (
    <SearchResultsPanel
      isActive={!detailView}
      {...etaGate}
      ranked={ranked}
      etaTracker={etaTracker}
      isOnline={isOnline}
      isLiveDepartWindow={isLiveDepartWindow}
      nowTick={nowTick}
      leaveDate={leaveDate}
      startLocation={startLocation}
      endLocation={endLocation}
      selectedItineraryId={selectedItinerary?.id}
      onSelect={actions.handleSelectItinerary}
    />
  );

  return (
    <Paper sx={rootSx} square elevation={0}>
      {!detailView && (
        <SearchEndpointsBar
          isStartCurrentLocation={isStartCurrentLocation}
          isEndCurrentLocation={isEndCurrentLocation}
          mtrStopIds={mtrStopIds}
          onStartChange={actions.handleStartChange}
          onEndChange={actions.handleEndChange}
          onReverse={actions.handleReverseClick}
          onRequestSetSaved={setSavedPlaceDialogSlot}
          onPickOnMap={setMapPickTarget}
        />
      )}

      {energyMode ? (
        (detailView ?? (
          <Box sx={energySheetSx}>
            {listHeader}
            {listBody}
          </Box>
        ))
      ) : (
        <Box ref={stage.setStageEl} sx={stageSx}>
          <Box sx={fullMapSx}>
            <SearchMap
              itinerary={
                detailView ||
                (!mapPickTarget && locations.end && etaGate.resultsReady)
                  ? selectedDisplayItinerary
                  : null
              }
              start={startLocation}
              end={endLocation}
              view={detailView ? "detail" : "list"}
              focusedLegIdx={detailView ? focusedLegIdx : null}
              pickMode={Boolean(mapPickTarget)}
              onCenterChange={mapPick.setMapPickCenter}
              bottomInset={mapPickTarget ? 136 : sheetHeight}
            />
          </Box>
          {mapPickTarget ? (
            <MapPickOverlay mapPick={mapPick} />
          ) : (
            <DraggableSheet
              {...sheetSize}
              height={sheetHeight}
              snap={sheetSnap}
              onSnapChange={setSheetSnap}
            >
              <SheetPager
                detail={detailView}
                onBack={actions.handleBackToList}
                list={
                  <SheetPage header={listHeader} headerTouchAction="pan-x">
                    {listBody}
                  </SheetPage>
                }
              />
            </DraggableSheet>
          )}
        </Box>
      )}
      <SavedPlaceDialog
        slot={savedPlaceDialogSlot}
        mtrStopIds={mtrStopIds}
        onClose={() => setSavedPlaceDialogSlot(null)}
        onPickOnMap={setMapPickTarget}
      />
    </Paper>
  );
};

export default RouteSearch;

const rootSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  width: "100%",
  height: "100%",
  overflow: "hidden",
  textAlign: "left",
  backgroundColor: (t) =>
    t.palette.mode === "dark"
      ? t.palette.background.default
      : t.palette.background.paper,
};

const filterWrapSx: SxProps<Theme> = {
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) => t.palette.divider,
  flexShrink: 0,
};

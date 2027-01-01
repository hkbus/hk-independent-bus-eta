import { useCallback, useContext, useEffect, useRef } from "react";
import { Box, IconButton, SxProps, Theme } from "@mui/material";
import {
  Place as PlaceIcon,
  SwapVert as SwapVertIcon,
} from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import SearchContext from "../../SearchContext";
import AppContext from "../../context/AppContext";
import DbContext from "../../context/DbContext";
import AddressInput, { type Address } from "./AddressInput";

interface SearchEndpointsBarProps {
  isStartCurrentLocation: boolean;
  isEndCurrentLocation: boolean;
  mtrStopIds: Set<string>;
  onStartChange: (address: Address | null) => void;
  onEndChange: (address: Address | null) => void;
  onReverse: () => void;
  onRequestSetSaved: (slot: "home" | "work") => void;
  onPickOnMap: (target: "start" | "end") => void;
}

const SearchEndpointsBar = ({
  isStartCurrentLocation,
  isEndCurrentLocation,
  mtrStopIds,
  onStartChange,
  onEndChange,
  onReverse,
  onRequestSetSaved,
  onPickOnMap,
}: SearchEndpointsBarProps) => {
  const { t } = useTranslation();
  const {
    db: { stopList },
  } = useContext(DbContext);
  const { geolocation, geoPermission, updateGeoPermission, energyMode } =
    useContext(AppContext);
  const {
    locations,
    recentLocations,
    removeRecentLocation,
    savedPlaces,
    setSavedPlace,
    toggleStarredPlace,
  } = useContext(SearchContext);

  const pendingGeoTargetRef = useRef<"start" | "end" | null>(null);

  const handleRequestCurrentLocation = useCallback(
    (target: "start" | "end") => {
      pendingGeoTargetRef.current = target;
      updateGeoPermission("opening");
    },
    [updateGeoPermission]
  );

  useEffect(() => {
    const target = pendingGeoTargetRef.current;
    if (!target) return;
    if (geoPermission === "granted") {
      pendingGeoTargetRef.current = null;
      const addr: Address = {
        label: t("你的位置"),
        location: geolocation.current,
        isCurrentLocation: true,
      };
      if (target === "start") {
        onStartChange(addr);
      } else {
        onEndChange(addr);
      }
    } else if (geoPermission === "denied") {
      pendingGeoTargetRef.current = null;
    }
  }, [geoPermission, geolocation, onStartChange, onEndChange, t]);

  return (
    <Box sx={topInputChromeSx}>
      <Box sx={connectorColSx} aria-hidden="true">
        <Box sx={connectorOriginSx(isStartCurrentLocation)} />
        <Box sx={connectorDotsSx} />
        <PlaceIcon sx={{ fontSize: 16, color: "#ea4335" }} />
      </Box>
      <Box sx={inputsColSx}>
        <AddressInput
          value={locations.start}
          placeholder={
            isEndCurrentLocation || geoPermission !== "granted"
              ? t("輸入起點")
              : t("你的位置")
          }
          onChange={onStartChange}
          stopList={stopList}
          recentLocations={recentLocations}
          onRemoveRecent={removeRecentLocation}
          savedHome={savedPlaces.home}
          savedWork={savedPlaces.work}
          starredPlaces={savedPlaces.starred}
          onRequestSetSaved={onRequestSetSaved}
          onClearSaved={(slot) => setSavedPlace(slot, null)}
          onToggleStarred={toggleStarredPlace}
          onPickOnMap={energyMode ? undefined : () => onPickOnMap("start")}
          onRequestCurrentLocation={() => handleRequestCurrentLocation("start")}
          isGeoDenied={geoPermission === "denied"}
          userLocation={geolocation.current}
          hasGeoFix={geoPermission === "granted"}
          isOtherCurrentLocation={isEndCurrentLocation}
          otherRole="end"
          mtrStopIds={mtrStopIds}
        />
        <AddressInput
          value={locations.end}
          placeholder={t("目的地")}
          onChange={onEndChange}
          stopList={stopList}
          recentLocations={recentLocations}
          onRemoveRecent={removeRecentLocation}
          savedHome={savedPlaces.home}
          savedWork={savedPlaces.work}
          starredPlaces={savedPlaces.starred}
          onRequestSetSaved={onRequestSetSaved}
          onClearSaved={(slot) => setSavedPlace(slot, null)}
          onToggleStarred={toggleStarredPlace}
          onPickOnMap={energyMode ? undefined : () => onPickOnMap("end")}
          onRequestCurrentLocation={() => handleRequestCurrentLocation("end")}
          isGeoDenied={geoPermission === "denied"}
          userLocation={geolocation.current}
          hasGeoFix={geoPermission === "granted"}
          isOtherCurrentLocation={isStartCurrentLocation}
          otherRole="start"
          mtrStopIds={mtrStopIds}
        />
      </Box>
      <IconButton
        sx={reverseBtnSx}
        aria-label={t("對調起點及終點")}
        onClick={onReverse}
      >
        <SwapVertIcon />
      </IconButton>
    </Box>
  );
};

export default SearchEndpointsBar;

const topInputChromeSx: SxProps<Theme> = {
  display: "flex",
  alignItems: "center",
  gap: 1,
  px: 1.5,
  pt: 1,
  pb: 1.25,
  flexShrink: 0,
  backgroundColor: (t) => t.palette.background.default,
};

const connectorColSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "3px",
  width: 16,
  flexShrink: 0,
};

const connectorOriginSx = (isCurrentLocation: boolean): SxProps<Theme> => ({
  width: 10,
  height: 10,
  borderRadius: "50%",
  backgroundColor: isCurrentLocation ? "#1a73e8" : "#1e8e3e",
  boxShadow: (t) => `0 0 0 2px ${t.palette.background.default}`,
});

const connectorDotsSx: SxProps<Theme> = {
  width: 0,
  height: 22,
  borderLeft: (t) =>
    `2px dotted ${
      t.palette.mode === "dark" ? "rgba(255,255,255,0.4)" : "rgba(0,0,0,0.35)"
    }`,
};

const inputsColSx: SxProps<Theme> = {
  display: "flex",
  flexDirection: "column",
  gap: 0.75,
  flex: 1,
  minWidth: 0,
};

const reverseBtnSx: SxProps<Theme> = {
  minWidth: "36px",
  p: 0.75,
  color: "text.primary",
  opacity: 0.85,
  flexShrink: 0,
};

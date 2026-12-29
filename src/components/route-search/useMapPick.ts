import { useCallback, useContext, useEffect, useState } from "react";
import type { Location } from "hk-bus-eta";
import SearchContext from "../../SearchContext";
import AppContext from "../../context/AppContext";
import useLanguage from "../../hooks/useTranslation";
import { vibrate } from "../../utils";
import type { Address } from "./AddressInput";
import { reverseGeocode, type ReverseGeocodeResult } from "./geocoder";

export type MapPickTarget = "start" | "end" | "home" | "work";

/** State of choosing a location by dragging the map under a fixed pin. */
const useMapPick = ({
  onPickStart,
  onPickEnd,
}: {
  onPickStart: (address: Address) => void;
  onPickEnd: (address: Address) => void;
}) => {
  const language = useLanguage();
  const { vibrateDuration } = useContext(AppContext);
  const { setSavedPlace } = useContext(SearchContext);
  const [mapPickTarget, setMapPickTarget] = useState<MapPickTarget | null>(
    null
  );
  const [mapPickCenter, setMapPickCenter] = useState<Location | null>(null);
  const [mapPickResolved, setMapPickResolved] =
    useState<ReverseGeocodeResult | null>(null);
  const [mapPickLoading, setMapPickLoading] = useState(false);

  useEffect(() => {
    if (!mapPickTarget || !mapPickCenter) {
      setMapPickResolved(null);
      setMapPickLoading(false);
      return;
    }
    const controller = new AbortController();
    setMapPickResolved(null);
    setMapPickLoading(true);
    const timer = window.setTimeout(() => {
      reverseGeocode(mapPickCenter, language, { signal: controller.signal })
        .then((res) => {
          if (controller.signal.aborted) return;
          setMapPickResolved(res);
          setMapPickLoading(false);
        })
        .catch(() => {
          if (!controller.signal.aborted) setMapPickLoading(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [mapPickTarget, mapPickCenter, language]);

  const handleConfirmMapPick = useCallback(() => {
    if (!mapPickTarget || !mapPickCenter) {
      setMapPickTarget(null);
      return;
    }
    vibrate(vibrateDuration);
    const resolved = mapPickLoading ? null : mapPickResolved;
    const label =
      resolved?.title ||
      `${mapPickCenter.lat.toFixed(5)}, ${mapPickCenter.lng.toFixed(5)}`;
    const subtitle = resolved?.subtitle || undefined;
    const picked: Address = {
      label,
      ...(subtitle ? { subtitle } : {}),
      location: { lat: mapPickCenter.lat, lng: mapPickCenter.lng },
    };
    if (mapPickTarget === "start") {
      onPickStart(picked);
    } else if (mapPickTarget === "end") {
      onPickEnd(picked);
    } else if (mapPickTarget === "home" || mapPickTarget === "work") {
      setSavedPlace(mapPickTarget, picked);
    }
    setMapPickTarget(null);
    setMapPickCenter(null);
  }, [
    mapPickTarget,
    mapPickCenter,
    mapPickLoading,
    mapPickResolved,
    vibrateDuration,
    onPickStart,
    onPickEnd,
    setSavedPlace,
  ]);

  const handleCancelMapPick = useCallback(() => {
    setMapPickTarget(null);
    setMapPickCenter(null);
  }, []);

  return {
    mapPickTarget,
    setMapPickTarget,
    mapPickCenter,
    setMapPickCenter,
    mapPickResolved,
    mapPickLoading,
    handleConfirmMapPick,
    handleCancelMapPick,
  };
};

export type MapPick = ReturnType<typeof useMapPick>;

export default useMapPick;

import { useContext, useEffect, useState } from "react";
import type { Location } from "hk-bus-eta";
import AppContext from "../context/AppContext";
import { getDistance } from "../utils";

// GPS drifts by tens of metres between Hong Kong high-rises.
const MIN_MOVE_METRES = 50;

// AppContext keeps the device location in a ref (no re-render per GPS tick),
// so poll it into state
const useGeolocation = (isFocus: boolean) => {
  const { manualGeolocation, geolocation } = useContext(AppContext);
  const [state, setState] = useState<Location>(
    manualGeolocation ?? geolocation.current
  );
  const [wasFocus, setWasFocus] = useState(isFocus);

  // Not in the effect: the list would first fetch ETAs for the old stop.
  if (isFocus !== wasFocus) {
    setWasFocus(isFocus);
    if (isFocus) setState(manualGeolocation ?? geolocation.current);
  }

  useEffect(() => {
    if (!isFocus) return;
    setState(manualGeolocation ?? geolocation.current);
    if (manualGeolocation) return;
    const interval = setInterval(() => {
      const current = geolocation.current;
      setState((prev) =>
        getDistance(prev, current) < MIN_MOVE_METRES ? prev : current
      );
    }, 1000);
    return () => {
      clearInterval(interval);
    };
  }, [isFocus, manualGeolocation, geolocation]);

  return state;
};

export default useGeolocation;

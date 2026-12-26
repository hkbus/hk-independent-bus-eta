import { useContext, useEffect, useState } from "react";
import type { Location } from "hk-bus-eta";
import AppContext from "../context/AppContext";
import { getDistance } from "../utils";

// GPS drifts by tens of metres between Hong Kong high-rises.
const MIN_MOVE_METRES = 50;

// AppContext keeps the device location in a ref (no re-render per GPS tick),
// so poll it into state
const useGeolocation = () => {
  const { manualGeolocation, geolocation } = useContext(AppContext);
  const [state, setState] = useState<Location>(
    manualGeolocation ?? geolocation.current
  );

  useEffect(() => {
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
  }, [manualGeolocation, geolocation]);

  return state;
};

export default useGeolocation;

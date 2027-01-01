import { useEffect, useState } from "react";
import type { SearchStatus } from "../../SearchContext";

/** Current time, refreshed every minute, on resume and when a search starts. */
const useNowTick = (status: SearchStatus) => {
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (status === "searching") {
      setNowTick(Date.now());
    }
  }, [status]);
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState !== "hidden") setNowTick(Date.now());
    };
    const timer = window.setInterval(sync, 60000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  return nowTick;
};

export default useNowTick;

import { useEffect, useState } from "react";
import type { SearchContextState } from "../../SearchContext";

/** Holds the list back until its ETAs settle, or 4.5s pass, so rows don't reshuffle on reveal. */
const useEtaGate = ({
  status,
  end,
  leaveTime,
  isLiveDepartWindow,
  expectedEtaKeys,
  settledEtaKeys,
}: {
  status: SearchContextState["status"];
  end: SearchContextState["locations"]["end"];
  leaveTime: SearchContextState["leaveTime"];
  isLiveDepartWindow: boolean;
  expectedEtaKeys: Array<{ key: string }>;
  settledEtaKeys: Set<string>;
}) => {
  const [etaGateOpen, setEtaGateOpen] = useState(false);
  const [etaWaitTimedOut, setEtaWaitTimedOut] = useState(false);

  useEffect(() => {
    setEtaGateOpen(false);
    setEtaWaitTimedOut(false);
  }, [isLiveDepartWindow, leaveTime]);

  useEffect(() => {
    if (status === "searching" || !end) {
      setEtaGateOpen(false);
      setEtaWaitTimedOut(false);
    }
  }, [status, end]);

  const allEtasSettled =
    expectedEtaKeys.length === 0 ||
    expectedEtaKeys.every((entry) => settledEtaKeys.has(entry.key));

  useEffect(() => {
    if (!end || status !== "done" || etaGateOpen) return;
    if (allEtasSettled) {
      // Allow a brief tick so exclusion/missed-connection state updates flush cleanly
      const timer = window.setTimeout(() => setEtaGateOpen(true), 120);
      return () => window.clearTimeout(timer);
    }
    const timeout = window.setTimeout(() => {
      setEtaWaitTimedOut(true);
      setEtaGateOpen(true);
    }, 4500);
    return () => window.clearTimeout(timeout);
  }, [end, status, etaGateOpen, allEtasSettled]);

  const resultsReady =
    !end || (status === "done" && (etaGateOpen || etaWaitTimedOut));
  const etasStillLoadingAfterReveal =
    resultsReady && status === "done" && !allEtasSettled;

  return { resultsReady, etasStillLoadingAfterReveal, etaWaitTimedOut };
};

export default useEtaGate;

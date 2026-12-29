import { useEffect, useState } from "react";
import type { SheetSnap } from "./DraggableSheet";

interface SheetSize {
  minimizedPx: number;
  defaultRatio: number;
  expandedRatio: number;
}

export const LIST_SHEET: SheetSize = {
  minimizedPx: 78,
  defaultRatio: 0.6,
  expandedRatio: 0.94,
};
export const DETAIL_SHEET: SheetSize = {
  minimizedPx: 116,
  defaultRatio: 0.62,
  expandedRatio: 0.94,
};

/** Sheet snap position and the pixel height it covers over the map stage. */
const useSheetStage = (initialSnap: () => SheetSnap) => {
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>(initialSnap);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);
  const [stageHeight, setStageHeight] = useState(0);

  useEffect(() => {
    if (!stageEl) return;
    const update = () => setStageHeight(stageEl.getBoundingClientRect().height);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(stageEl);
    return () => ro.disconnect();
  }, [stageEl]);

  const getSheetHeightPx = ({
    minimizedPx,
    defaultRatio,
    expandedRatio,
  }: SheetSize) => {
    if (sheetSnap === "minimized") return minimizedPx;
    const h =
      stageHeight ||
      (typeof window !== "undefined" ? window.innerHeight * 0.7 : 500);
    return Math.round(
      h * (sheetSnap === "expanded" ? expandedRatio : defaultRatio)
    );
  };

  return { sheetSnap, setSheetSnap, setStageEl, getSheetHeightPx };
};

export default useSheetStage;

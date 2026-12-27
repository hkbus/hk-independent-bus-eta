import React, { useCallback, useEffect, useRef, useState } from "react";
import { Box, SxProps, Theme } from "@mui/material";

export type SheetSnap = "minimized" | "default" | "expanded";

interface DraggableSheetProps {
  /** Height in px when minimized (e.g. handle + filter bar). */
  minimizedPx: number;
  /** Default fraction of container height (0..1). */
  defaultRatio?: number;
  /** Expanded fraction of container height (0..1). */
  expandedRatio?: number;
  /** Controlled snap state. */
  snap: SheetSnap;
  onSnapChange: (snap: SheetSnap) => void;
  /** Optional label for the drag handle button. */
  handleAriaLabel?: string;
  /** Fixed header rendered directly under the drag handle (stays visible when minimized). */
  header?: React.ReactNode;
  /** CSS touch-action for the header drag area. Use "pan-x" when the header itself scrolls horizontally. */
  headerTouchAction?: "none" | "pan-x";
  children: React.ReactNode;
}

type DragMode = "pending" | "vertical" | "horizontal";

interface DragState {
  pointerId: number | null;
  startX: number;
  startY: number;
  startTime: number;
  startHeight: number;
  parentHeight: number;
  moved: boolean;
  fromHandle: boolean;
  mode: DragMode;
  target: HTMLElement | null;
}

// Lower ratio biases conflicts strongly toward vertical sheet drag over horizontal scroll.
const VERTICAL_SLOP_PX = 5;
const HORIZONTAL_SLOP_PX = 8;
const VERTICAL_BIAS_RATIO = 0.65;

const DraggableSheet = ({
  minimizedPx,
  defaultRatio = 0.6,
  expandedRatio = 0.94,
  snap,
  onSnapChange,
  handleAriaLabel = "Resize sheet",
  header,
  headerTouchAction = "none",
  children,
}: DraggableSheetProps) => {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const dragState = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const [dragHeight, setDragHeight] = useState<number | null>(null);

  const getSnapHeight = useCallback(
    (s: SheetSnap, parentHeight: number) => {
      if (s === "minimized") return minimizedPx;
      if (s === "expanded") return Math.round(parentHeight * expandedRatio);
      return Math.round(parentHeight * defaultRatio);
    },
    [minimizedPx, defaultRatio, expandedRatio]
  );

  const classifyGesture = useCallback(
    (st: DragState, dx: number, dy: number): DragMode => {
      if (st.mode !== "pending") return st.mode;
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      // Wait for small movement so button taps remain effortless
      if (absY < VERTICAL_SLOP_PX && absX < HORIZONTAL_SLOP_PX) {
        return "pending";
      }
      // Bias conflicts toward vertical dragging so it overrides horizontal scroll
      if (absY >= VERTICAL_SLOP_PX && absY >= absX * VERTICAL_BIAS_RATIO) {
        st.mode = "vertical";
        return "vertical";
      }
      if (absX >= HORIZONTAL_SLOP_PX) {
        st.mode = "horizontal";
        return "horizontal";
      }
      return "pending";
    },
    []
  );

  const applyVerticalHeight = useCallback(
    (st: DragState, dy: number) => {
      if (Math.abs(dy) > 4) st.moved = true;
      const maxPx = Math.round(st.parentHeight * expandedRatio);
      const nextHeight = Math.max(
        minimizedPx,
        Math.min(maxPx, st.startHeight - dy)
      );
      setDragHeight(nextHeight);
    },
    [minimizedPx, expandedRatio]
  );

  const beginState = useCallback(
    (
      pointerId: number | null,
      clientX: number,
      clientY: number,
      fromHandle: boolean,
      target: HTMLElement | null
    ) => {
      const sheet = sheetRef.current;
      const parent = sheet?.parentElement;
      if (!sheet || !parent) return;

      const startHeight = sheet.getBoundingClientRect().height;
      const mode: DragMode = fromHandle ? "vertical" : "pending";
      dragState.current = {
        pointerId,
        startX: clientX,
        startY: clientY,
        startTime: performance.now(),
        startHeight,
        parentHeight: parent.getBoundingClientRect().height,
        moved: false,
        fromHandle,
        mode,
        target,
      };
      if (fromHandle) {
        setDragHeight(startHeight);
        if (pointerId !== null && target) {
          try {
            target.setPointerCapture(pointerId);
          } catch {
            // Ignore capture errors on unsupported browsers
          }
        }
      }
    },
    []
  );

  const startDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, fromHandle: boolean) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      // Ignore React synthetic events bubbling up from portaled overlays (e.g. Dialog, Menu)
      if (e.target instanceof Node && !e.currentTarget.contains(e.target)) {
        return;
      }
      beginState(
        e.pointerId,
        e.clientX,
        e.clientY,
        fromHandle,
        e.currentTarget
      );
    },
    [beginState]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const st = dragState.current;
      if (!st || st.pointerId !== e.pointerId) return;
      if (e.pointerType === "mouse" && (e.buttons & 1) === 0) {
        dragState.current = null;
        return;
      }
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      const prevMode = st.mode;
      const nextMode = classifyGesture(st, dx, dy);
      if (nextMode !== "vertical") return;

      if (prevMode !== "vertical") {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture errors
        }
      }
      applyVerticalHeight(st, dy);
    },
    [classifyGesture, applyVerticalHeight]
  );

  const finalizeGesture = useCallback(
    (clientY: number, cancelled: boolean) => {
      const st = dragState.current;
      if (!st) return;

      if (st.pointerId !== null && st.target) {
        try {
          if (st.target.hasPointerCapture(st.pointerId)) {
            st.target.releasePointerCapture(st.pointerId);
          }
        } catch {
          // Ignore release errors
        }
      }

      dragState.current = null;
      setDragHeight(null);

      if (cancelled || st.mode === "horizontal") return;

      const deltaY = clientY - st.startY;
      const elapsedMs = Math.max(1, performance.now() - st.startTime);
      const velocity = deltaY / elapsedMs; // px/ms (+ down, - up)

      // Tap on handle toggles minimized <-> default
      if (!st.moved) {
        if (st.fromHandle) {
          onSnapChange(snap === "minimized" ? "default" : "minimized");
        }
        return;
      }

      if (st.mode === "vertical") {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 60);
      }

      const minPx = getSnapHeight("minimized", st.parentHeight);
      const defPx = getSnapHeight("default", st.parentHeight);
      const expPx = getSnapHeight("expanded", st.parentHeight);

      // Sensitive distance OR velocity flick moves one snap cleanly
      if (deltaY > 18 || (deltaY > 8 && velocity > 0.25)) {
        onSnapChange(snap === "expanded" ? "default" : "minimized");
        return;
      }
      if (deltaY < -18 || (deltaY < -8 && velocity < -0.25)) {
        onSnapChange(snap === "minimized" ? "default" : "expanded");
        return;
      }

      // Otherwise snap to nearest anchor
      const finalPx = Math.max(minPx, Math.min(expPx, st.startHeight - deltaY));
      const candidates: Array<[SheetSnap, number]> = [
        ["minimized", Math.abs(finalPx - minPx)],
        ["default", Math.abs(finalPx - defPx)],
        ["expanded", Math.abs(finalPx - expPx)],
      ];
      candidates.sort((a, b) => a[1] - b[1]);
      onSnapChange(candidates[0][0]);
    },
    [snap, onSnapChange, getSnapHeight]
  );

  const finishDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const st = dragState.current;
      if (!st || st.pointerId !== e.pointerId) return;
      finalizeGesture(e.clientY, e.type === "pointercancel");
    },
    [finalizeGesture]
  );

  // Non-passive touchmove listener on the header lets a vertical drag immediately
  // call preventDefault() and override native horizontal scrolling on touch screens.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const st = dragState.current;
      if (!st || st.fromHandle) return;
      const touch = e.touches[0];
      const dx = touch.clientX - st.startX;
      const dy = touch.clientY - st.startY;
      const nextMode = classifyGesture(st, dx, dy);
      if (nextMode === "vertical") {
        if (e.cancelable) e.preventDefault();
        applyVerticalHeight(st, dy);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const st = dragState.current;
      if (!st || st.fromHandle || st.mode !== "vertical") return;
      const touch = e.changedTouches[0];
      if (touch) finalizeGesture(touch.clientY, e.type === "touchcancel");
    };

    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchEnd);
    return () => {
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [header, classifyGesture, applyVerticalHeight, finalizeGesture]);

  const handleHeaderClickCapture = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target instanceof Node && !e.currentTarget.contains(e.target)) {
        return;
      }
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
      }
    },
    []
  );

  const computedHeight =
    dragHeight !== null
      ? `${dragHeight}px`
      : snap === "minimized"
        ? `${minimizedPx}px`
        : snap === "expanded"
          ? `${Math.round(expandedRatio * 100)}%`
          : `${Math.round(defaultRatio * 100)}%`;

  return (
    <Box
      ref={sheetRef}
      sx={{
        ...sheetSx,
        height: computedHeight,
        transition:
          dragHeight !== null
            ? "none"
            : "height 200ms cubic-bezier(0.2, 0.8, 0.2, 1)",
      }}
    >
      {/* Generous drag / tap handle zone */}
      <Box
        role="button"
        tabIndex={0}
        aria-label={handleAriaLabel}
        onPointerDown={(e) => startDrag(e, true)}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSnapChange(snap === "minimized" ? "default" : "minimized");
          }
        }}
        sx={handleZoneSx}
      >
        <Box sx={handleBarSx} />
      </Box>

      {/* Entire pinned header supports pan-y drag, winning over horizontal scroll on conflict */}
      {header && (
        <Box
          ref={headerRef}
          onPointerDownCapture={(e) => startDrag(e, false)}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onClickCapture={handleHeaderClickCapture}
          sx={{
            flexShrink: 0,
            touchAction: headerTouchAction,
            cursor: "grab",
            userSelect: "none",
            "&:active": {
              cursor: "grabbing",
            },
          }}
        >
          {header}
        </Box>
      )}

      {/* Keep content mounted but hidden when minimized so scroll/ETAs preserve */}
      <Box
        sx={{
          ...contentSx,
          visibility:
            snap === "minimized" && dragHeight === null ? "hidden" : "visible",
        }}
      >
        {children}
      </Box>
    </Box>
  );
};

export default DraggableSheet;

const sheetSx: SxProps<Theme> = {
  position: "absolute",
  left: 0,
  right: 0,
  bottom: 0,
  zIndex: 10,
  display: "flex",
  flexDirection: "column",
  borderTopLeftRadius: "16px",
  borderTopRightRadius: "16px",
  overflow: "hidden",
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#141414" : "#ffffff"),
  boxShadow: "0 -3px 16px rgba(0,0,0,0.16)",
  maxHeight: "96%",
};

const handleZoneSx: SxProps<Theme> = {
  display: "flex",
  justifyContent: "center",
  alignItems: "center",
  minHeight: 28,
  pt: 1.5,
  pb: 1.25,
  flexShrink: 0,
  cursor: "grab",
  touchAction: "none",
  userSelect: "none",
  "&:active": {
    cursor: "grabbing",
  },
};

const handleBarSx: SxProps<Theme> = {
  width: 44,
  height: 4,
  borderRadius: "999px",
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#666" : "#c7ccd1"),
};

const contentSx: SxProps<Theme> = {
  flex: 1,
  minHeight: 0,
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};

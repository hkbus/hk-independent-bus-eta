import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Box,
  ButtonBase,
  Dialog,
  SxProps,
  Tab,
  Tabs,
  Theme,
  Typography,
} from "@mui/material";
import useLanguage from "../../hooks/useTranslation";
import {
  HKT_OFFSET_MS,
  LeaveTime,
  LeaveTimeMode,
  formatClockTime,
  formatIsoDate,
  toHktDate,
} from "./types";

interface LeaveTimePickerDialogProps {
  open: boolean;
  value: LeaveTime;
  onClose: () => void;
  onConfirm: (next: LeaveTime) => void;
}

const ITEM_HEIGHT = 40;
const VISIBLE_COUNT = 7;
const PICKER_HEIGHT = ITEM_HEIGHT * VISIBLE_COUNT;
const SPACER_HEIGHT = ITEM_HEIGHT * Math.floor(VISIBLE_COUNT / 2);

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) =>
  String(i).padStart(2, "0")
);

const LOOP_COPIES = 5;
const MIDDLE_COPY = Math.floor(LOOP_COPIES / 2);

interface WheelColumnProps {
  items: Array<{ value: string; label: string }>;
  selectedValue: string;
  onSelect: (value: string) => void;
  align?: "left" | "center" | "right";
  width?: number | string;
  loop?: boolean;
}

const WheelColumn = ({
  items,
  selectedValue,
  onSelect,
  align = "center",
  width,
  loop = false,
}: WheelColumnProps) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollTimer = useRef<number | null>(null);
  const progTimer = useRef<number | null>(null);
  const suppressTimer = useRef<number | null>(null);
  const isProgrammatic = useRef(false);
  const hasPositioned = useRef(false);
  const expectedValue = useRef<string | null>(null);
  const suppressClick = useRef(false);
  const wheelActive = useRef(false);
  const wheelSnapTimer = useRef<number | null>(null);
  const wheelTargetRaw = useRef<number | null>(null);
  const wheelLastAt = useRef(0);
  const wheelFrac = useRef(0);
  const recenterRaf = useRef<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startScrollTop: number;
    moved: boolean;
  } | null>(null);

  const len = items.length;
  const copyCount = loop && len > 0 ? LOOP_COPIES : 1;
  const baseOffset = loop && len > 0 ? MIDDLE_COPY * len : 0;
  const totalLen = len * copyCount;

  const selectedIndex = Math.max(
    0,
    items.findIndex((it) => it.value === selectedValue)
  );

  const [centeredIdx, setCenteredIdx] = useState(baseOffset + selectedIndex);

  const displayItems = useMemo(() => {
    if (!loop || items.length === 0) {
      return items.map((item, idx) => ({
        key: item.value,
        value: item.value,
        label: item.label,
        rawIdx: idx,
      }));
    }
    const out: Array<{
      key: string;
      value: string;
      label: string;
      rawIdx: number;
    }> = [];
    for (let copy = 0; copy < LOOP_COPIES; copy++) {
      for (let i = 0; i < items.length; i++) {
        out.push({
          key: `${copy}-${items[i].value}`,
          value: items[i].value,
          label: items[i].label,
          rawIdx: copy * items.length + i,
        });
      }
    }
    return out;
  }, [items, loop]);

  const recenterTo = (
    el: HTMLDivElement,
    targetTop: number,
    targetRaw: number
  ) => {
    isProgrammatic.current = true;
    const keepNoSnap = Boolean(
      dragRef.current || wheelActive.current || wheelTargetRaw.current !== null
    );
    if (!keepNoSnap) {
      el.style.scrollSnapType = "none";
    }
    el.scrollTop = targetTop;
    setCenteredIdx(targetRaw);
    if (progTimer.current !== null) {
      window.clearTimeout(progTimer.current);
    }
    if (recenterRaf.current !== null) {
      window.cancelAnimationFrame(recenterRaf.current);
    }
    recenterRaf.current = window.requestAnimationFrame(() => {
      recenterRaf.current = null;
      if (
        containerRef.current &&
        !dragRef.current &&
        !wheelActive.current &&
        wheelTargetRaw.current === null
      ) {
        containerRef.current.style.scrollSnapType = "";
      }
      progTimer.current = window.setTimeout(() => {
        isProgrammatic.current = false;
      }, 40);
    });
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || len === 0) return;
    const curRaw = Math.max(
      0,
      Math.min(totalLen - 1, Math.round(el.scrollTop / ITEM_HEIGHT))
    );
    const curMod = loop ? ((curRaw % len) + len) % len : curRaw;
    if (hasPositioned.current && expectedValue.current === selectedValue) {
      return;
    }
    if (!hasPositioned.current || curMod !== selectedIndex) {
      const targetRaw = baseOffset + selectedIndex;
      hasPositioned.current = true;
      expectedValue.current = selectedValue;
      recenterTo(el, targetRaw * ITEM_HEIGHT, targetRaw);
    }
  }, [selectedIndex, selectedValue, len, totalLen, baseOffset, loop]);

  useEffect(() => {
    return () => {
      if (scrollTimer.current !== null) {
        window.clearTimeout(scrollTimer.current);
      }
      if (progTimer.current !== null) {
        window.clearTimeout(progTimer.current);
      }
      if (suppressTimer.current !== null) {
        window.clearTimeout(suppressTimer.current);
      }
      if (wheelSnapTimer.current !== null) {
        window.clearTimeout(wheelSnapTimer.current);
      }
      if (recenterRaf.current !== null) {
        window.cancelAnimationFrame(recenterRaf.current);
      }
    };
  }, []);

  const scheduleSettle = (delayMs = 90) => {
    if (scrollTimer.current !== null) {
      window.clearTimeout(scrollTimer.current);
    }
    scrollTimer.current = window.setTimeout(() => {
      const el = containerRef.current;
      if (!el || dragRef.current || wheelActive.current || len === 0) return;
      const pendingTarget = wheelTargetRaw.current;
      wheelTargetRaw.current = null;
      el.style.scrollSnapType = "";
      const finalRaw =
        pendingTarget !== null
          ? Math.max(0, Math.min(totalLen - 1, pendingTarget))
          : Math.max(
              0,
              Math.min(totalLen - 1, Math.round(el.scrollTop / ITEM_HEIGHT))
            );
      const mod = loop ? ((finalRaw % len) + len) % len : finalRaw;
      const nextVal = items[mod]?.value;

      if (loop && (finalRaw < baseOffset || finalRaw >= baseOffset + len)) {
        const recenteredRaw = baseOffset + mod;
        recenterTo(el, recenteredRaw * ITEM_HEIGHT, recenteredRaw);
      } else {
        setCenteredIdx((prev) => (prev === finalRaw ? prev : finalRaw));
      }

      if (nextVal !== undefined && nextVal !== selectedValue) {
        expectedValue.current = nextVal;
        onSelect(nextVal);
      }
    }, delayMs);
  };

  const wrapIfNearEdge = (el: HTMLDivElement): number => {
    const raw = Math.max(
      0,
      Math.min(totalLen - 1, Math.round(el.scrollTop / ITEM_HEIGHT))
    );
    if (!loop || len === 0) return raw;
    const minSafe = Math.floor(len * 0.5);
    const maxSafe = totalLen - Math.ceil(len * 0.5);
    if (raw < minSafe || raw > maxSafe) {
      const mod = ((raw % len) + len) % len;
      const targetRaw = baseOffset + mod;
      const deltaPx = (targetRaw - raw) * ITEM_HEIGHT;
      if (dragRef.current) {
        dragRef.current.startScrollTop += deltaPx;
      }
      recenterTo(el, el.scrollTop + deltaPx, targetRaw);
      return targetRaw;
    }
    return raw;
  };

  const handleScroll = () => {
    if (isProgrammatic.current) return;
    const el = containerRef.current;
    if (!el || len === 0) return;

    const liveRaw = wrapIfNearEdge(el);
    setCenteredIdx((prev) => (prev === liveRaw ? prev : liveRaw));
    if (!wheelActive.current) {
      scheduleSettle(wheelTargetRaw.current !== null ? 220 : 90);
    }
  };

  const wheelCallbacksRef = useRef({
    scheduleSettle,
    wrapIfNearEdge,
    recenterTo,
  });
  wheelCallbacksRef.current = { scheduleSettle, wrapIfNearEdge, recenterTo };

  useEffect(() => {
    const el = containerRef.current;
    if (!el || len === 0) return;

    const onWheel = (e: WheelEvent) => {
      // Allow browser pinch-zoom and pure horizontal gestures
      if (e.ctrlKey || e.deltaY === 0) return;
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;

      e.preventDefault();
      e.stopPropagation();

      const {
        scheduleSettle: settle,
        wrapIfNearEdge: wrap,
        recenterTo: recenter,
      } = wheelCallbacksRef.current;

      const absY = Math.abs(e.deltaY);
      const isSteppedNotch =
        e.deltaMode !== 0 ||
        absY >= 100 ||
        (absY >= 50 && Number.isInteger(absY) && absY % 25 === 0);

      if (isSteppedNotch) {
        wheelActive.current = false;
        wheelFrac.current = 0;
        if (wheelSnapTimer.current !== null) {
          window.clearTimeout(wheelSnapTimer.current);
          wheelSnapTimer.current = null;
        }
        el.style.scrollSnapType = "";

        const step =
          e.deltaMode !== 0
            ? Math.max(
                -3,
                Math.min(3, Math.round(e.deltaY / 3) || Math.sign(e.deltaY))
              )
            : Math.max(
                -3,
                Math.min(3, Math.round(e.deltaY / 100) || Math.sign(e.deltaY))
              );

        const now = performance.now();
        let baseRaw =
          wheelTargetRaw.current !== null && now - wheelLastAt.current < 320
            ? wheelTargetRaw.current
            : Math.max(
                0,
                Math.min(totalLen - 1, Math.round(el.scrollTop / ITEM_HEIGHT))
              );

        if (loop) {
          const minSafe = Math.floor(len * 0.5);
          const maxSafe = totalLen - Math.ceil(len * 0.5);
          if (baseRaw < minSafe || baseRaw > maxSafe) {
            const mod = ((baseRaw % len) + len) % len;
            const recentered = baseOffset + mod;
            recenter(el, recentered * ITEM_HEIGHT, recentered);
            baseRaw = recentered;
          }
        }

        const nextRaw = Math.max(0, Math.min(totalLen - 1, baseRaw + step));
        wheelTargetRaw.current = nextRaw;
        wheelLastAt.current = now;
        el.scrollTo({ top: nextRaw * ITEM_HEIGHT, behavior: "smooth" });
        setCenteredIdx((prev) => (prev === nextRaw ? prev : nextRaw));
        settle(220);
        return;
      }

      // Smooth / high-res wheel or trackpad: accumulate without scroll-snap fighting tiny ticks
      wheelTargetRaw.current = null;
      if (!wheelActive.current) {
        wheelActive.current = true;
        el.style.scrollSnapType = "none";
      }
      const totalDelta = e.deltaY + wheelFrac.current;
      const wholeDelta = Math.trunc(totalDelta);
      wheelFrac.current = totalDelta - wholeDelta;
      if (wholeDelta !== 0) {
        el.scrollTop += wholeDelta;
      }
      const liveRaw = wrap(el);
      setCenteredIdx((prev) => (prev === liveRaw ? prev : liveRaw));

      if (wheelSnapTimer.current !== null) {
        window.clearTimeout(wheelSnapTimer.current);
      }
      wheelSnapTimer.current = window.setTimeout(() => {
        wheelSnapTimer.current = null;
        wheelActive.current = false;
        wheelFrac.current = 0;
        const target = containerRef.current;
        if (!target || dragRef.current) return;
        const snapRaw = Math.max(
          0,
          Math.min(totalLen - 1, Math.round(target.scrollTop / ITEM_HEIGHT))
        );
        wheelTargetRaw.current = snapRaw;
        const targetTop = snapRaw * ITEM_HEIGHT;
        if (Math.abs(target.scrollTop - targetTop) > 1) {
          target.scrollTo({ top: targetTop, behavior: "smooth" });
        }
        target.style.scrollSnapType = "";
        settle(160);
      }, 120);
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
    };
  }, [len, totalLen, baseOffset, loop]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const el = containerRef.current;
    if (!el) return;
    wheelTargetRaw.current = null;
    wheelActive.current = false;
    wheelFrac.current = 0;
    if (wheelSnapTimer.current !== null) {
      window.clearTimeout(wheelSnapTimer.current);
      wheelSnapTimer.current = null;
    }
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startScrollTop: el.scrollTop,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    const el = containerRef.current;
    if (!st || !el || st.pointerId !== e.pointerId) return;
    const dy = e.clientY - st.startY;
    if (!st.moved && Math.abs(dy) <= 4) return;
    if (!st.moved) {
      st.moved = true;
      el.style.scrollSnapType = "none";
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors
      }
    }
    el.scrollTop = st.startScrollTop - dy;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    const el = containerRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    if (el) {
      try {
        if (el.hasPointerCapture(e.pointerId)) {
          el.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors
      }
    }
    dragRef.current = null;
    if (st.moved && el) {
      suppressClick.current = true;
      if (suppressTimer.current !== null) {
        window.clearTimeout(suppressTimer.current);
      }
      suppressTimer.current = window.setTimeout(() => {
        suppressClick.current = false;
      }, 60);
      el.style.scrollSnapType = "";
      const targetRaw = Math.max(
        0,
        Math.min(totalLen - 1, Math.round(el.scrollTop / ITEM_HEIGHT))
      );
      const targetTop = targetRaw * ITEM_HEIGHT;
      if (Math.abs(el.scrollTop - targetTop) > 1) {
        el.scrollTo({ top: targetTop, behavior: "smooth" });
      }
      scheduleSettle();
    }
  };

  return (
    <Box
      ref={containerRef}
      onScroll={handleScroll}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      sx={{
        ...wheelColSx,
        width: width ?? "auto",
      }}
    >
      <Box sx={{ height: SPACER_HEIGHT, flexShrink: 0 }} />
      {displayItems.map((item) => {
        const dist = Math.abs(item.rawIdx - centeredIdx);
        const opacity =
          dist === 0
            ? 1
            : dist === 1
              ? 0.62
              : dist === 2
                ? 0.42
                : dist === 3
                  ? 0.25
                  : 0.14;
        const scale =
          dist === 0 ? 1 : dist === 1 ? 0.94 : dist === 2 ? 0.88 : 0.82;
        return (
          <Box
            key={item.key}
            onClick={() => {
              if (suppressClick.current) return;
              wheelTargetRaw.current = item.rawIdx;
              wheelLastAt.current = performance.now();
              wheelActive.current = false;
              wheelFrac.current = 0;
              if (wheelSnapTimer.current !== null) {
                window.clearTimeout(wheelSnapTimer.current);
                wheelSnapTimer.current = null;
              }
              expectedValue.current = item.value;
              onSelect(item.value);
              const el = containerRef.current;
              if (el) {
                el.style.scrollSnapType = "none";
                el.scrollTo({
                  top: item.rawIdx * ITEM_HEIGHT,
                  behavior: "smooth",
                });
              }
              setCenteredIdx(item.rawIdx);
              scheduleSettle(220);
            }}
            sx={{
              ...wheelItemSx,
              justifyContent:
                align === "right"
                  ? "flex-end"
                  : align === "left"
                    ? "flex-start"
                    : "center",
              opacity,
              transform: `scale(${scale})`,
              fontWeight: dist === 0 ? 500 : 400,
              color: "text.primary",
            }}
          >
            {item.label}
          </Box>
        );
      })}
      <Box sx={{ height: SPACER_HEIGHT, flexShrink: 0 }} />
    </Box>
  );
};

const LeaveTimePickerDialog = ({
  open,
  value,
  onClose,
  onConfirm,
}: LeaveTimePickerDialogProps) => {
  const { t } = useTranslation();
  const language = useLanguage();

  const [tab, setTab] = useState<LeaveTimeMode>(
    value.mode === "now" ? "leave" : value.mode
  );
  const [dateStr, setDateStr] = useState<string>(value.date);
  const [hourStr, setHourStr] = useState<string>(
    value.time.split(":")[0] || "12"
  );
  const [minStr, setMinStr] = useState<string>(
    value.time.split(":")[1] || "00"
  );

  useEffect(() => {
    if (!open) return;
    const now = new Date();
    const fallbackDate = formatIsoDate(now);
    const fallbackTime = formatClockTime(now);
    const [fbHour, fbMin] = fallbackTime.split(":");
    const isNow = value.mode === "now";
    const tStr = isNow ? fallbackTime : value.time || fallbackTime;
    const [rawHh, rawMm] = tStr.split(":");
    const nextHour = HOURS.includes(rawHh) ? rawHh : fbHour;
    const nextMin = MINUTES.includes(rawMm) ? rawMm : fbMin;

    let nextDate = fallbackDate;
    if (!isNow && value.date) {
      const nowHkt = toHktDate(now);
      const todayMs = Date.UTC(
        nowHkt.getUTCFullYear(),
        nowHkt.getUTCMonth(),
        nowHkt.getUTCDate()
      );
      const minMs = todayMs - 3 * 86400000;
      const maxMs = todayMs + 14 * 86400000;
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.date);
      if (match) {
        const y = Number(match[1]);
        const m = Number(match[2]);
        const d = Number(match[3]);
        const valMs = Date.UTC(y, m - 1, d);
        const dt = new Date(valMs);
        if (
          dt.getUTCFullYear() === y &&
          dt.getUTCMonth() === m - 1 &&
          dt.getUTCDate() === d
        ) {
          if (valMs < minMs) {
            const minD = new Date(minMs);
            nextDate = `${minD.getUTCFullYear()}-${String(minD.getUTCMonth() + 1).padStart(2, "0")}-${String(minD.getUTCDate()).padStart(2, "0")}`;
          } else if (valMs > maxMs) {
            const maxD = new Date(maxMs);
            nextDate = `${maxD.getUTCFullYear()}-${String(maxD.getUTCMonth() + 1).padStart(2, "0")}-${String(maxD.getUTCDate()).padStart(2, "0")}`;
          } else {
            nextDate = value.date;
          }
        }
      }
    }

    setTab(isNow ? "leave" : value.mode);
    setDateStr(nextDate);
    setHourStr(nextHour);
    setMinStr(nextMin);
  }, [open, value]);

  const todayIso = open ? formatIsoDate(new Date()) : "";
  const dayItems = useMemo(() => {
    const nowHkt = toHktDate(new Date());
    const hktTodayMidnightUtcMs = Date.UTC(
      nowHkt.getUTCFullYear(),
      nowHkt.getUTCMonth(),
      nowHkt.getUTCDate()
    );
    const currentTodayIso = todayIso || formatIsoDate(new Date());
    const list: Array<{ value: string; label: string }> = [];

    for (let offset = -3; offset <= 14; offset++) {
      const dayHktMs = hktTodayMidnightUtcMs + offset * 86400000;
      const dHkt = new Date(dayHktMs);
      const iso = `${dHkt.getUTCFullYear()}-${String(
        dHkt.getUTCMonth() + 1
      ).padStart(2, "0")}-${String(dHkt.getUTCDate()).padStart(2, "0")}`;
      let label: string;
      if (iso === currentTodayIso) {
        label = t("今日");
      } else if (language === "zh") {
        label = `${dHkt.getUTCMonth() + 1}月${dHkt.getUTCDate()}日 (${t(`weekday-${dHkt.getUTCDay()}`)})`;
      } else {
        label = new Date(dayHktMs - HKT_OFFSET_MS).toLocaleDateString("en-US", {
          timeZone: "Asia/Hong_Kong",
          weekday: "short",
          month: "short",
          day: "numeric",
        });
      }
      list.push({ value: iso, label });
    }
    return list;
  }, [language, t, todayIso]);

  const hourItems = useMemo(
    () => HOURS.map((h) => ({ value: h, label: h })),
    []
  );
  const minItems = useMemo(
    () => MINUTES.map((m) => ({ value: m, label: m })),
    []
  );

  const showTimeWheels = tab === "leave" || tab === "arrive";

  const handleDone = () => {
    if (tab === "now") {
      const now = new Date();
      onConfirm({
        mode: "now",
        date: formatIsoDate(now),
        time: formatClockTime(now),
      });
    } else {
      onConfirm({
        mode: tab,
        date: dateStr,
        time: `${hourStr}:${minStr}`,
      });
    }
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      PaperProps={{ sx: dialogPaperSx }}
    >
      {/* Top tab bar: Now | Leave | Arrive */}
      <Tabs
        value={tab}
        onChange={(_, next: LeaveTimeMode) => setTab(next)}
        variant="fullWidth"
        sx={tabsSx}
      >
        <Tab value="now" label={t("現在")} sx={tabSx} />
        <Tab value="leave" label={t("出發")} sx={tabSx} />
        <Tab value="arrive" label={t("到達")} sx={tabSx} />
      </Tabs>

      {/* Wheel picker area */}
      <Box sx={pickerWrapSx}>
        {showTimeWheels ? (
          <>
            {/* Rounded center highlight pill across wheel columns */}
            <Box sx={centerPillSx} aria-hidden="true" />
            <Box sx={wheelsRowSx}>
              <WheelColumn
                items={dayItems}
                selectedValue={dateStr}
                onSelect={setDateStr}
                align="right"
                width="46%"
              />
              {showTimeWheels && (
                <>
                  <WheelColumn
                    items={hourItems}
                    selectedValue={hourStr}
                    onSelect={setHourStr}
                    align="center"
                    width="22%"
                    loop
                  />
                  <WheelColumn
                    items={minItems}
                    selectedValue={minStr}
                    onSelect={setMinStr}
                    align="center"
                    width="22%"
                    loop
                  />
                </>
              )}
            </Box>
          </>
        ) : (
          <Box sx={placeholderPanelSx}>
            <Typography sx={{ fontSize: "0.95rem", color: "text.secondary" }}>
              {`${t("立即出發")} (${formatClockTime(new Date())})`}
            </Typography>
          </Box>
        )}
      </Box>

      {/* Bottom split Cancel | Done buttons */}
      <Box sx={footerSx}>
        <ButtonBase onClick={onClose} sx={cancelBtnSx}>
          {t("取消")}
        </ButtonBase>
        <Box sx={footerDividerSx} aria-hidden="true" />
        <ButtonBase onClick={handleDone} sx={doneBtnSx}>
          {t("確定")}
        </ButtonBase>
      </Box>
    </Dialog>
  );
};

export default LeaveTimePickerDialog;

const dialogPaperSx: SxProps<Theme> = {
  m: 0,
  position: "fixed",
  bottom: 0,
  left: "50%",
  transform: "translateX(-50%)",
  width: "100%",
  maxWidth: 444,
  borderTopLeftRadius: "16px",
  borderTopRightRadius: "16px",
  borderBottomLeftRadius: 0,
  borderBottomRightRadius: 0,
  overflow: "hidden",
  backgroundColor: (t) => (t.palette.mode === "dark" ? "#141414" : "#ffffff"),
  color: "text.primary",
  backgroundImage: "none",
};

const tabsSx: SxProps<Theme> = {
  minHeight: 48,
  borderBottomWidth: "1px",
  borderBottomStyle: "solid",
  borderBottomColor: (t) =>
    t.palette.mode === "dark" ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)",
  "& .MuiTabs-indicator": {
    height: 3,
    backgroundColor: (t) =>
      t.palette.mode === "dark" ? t.palette.primary.main : "#1b6bc5",
  },
};

const tabSx: SxProps<Theme> = {
  minHeight: 48,
  textTransform: "none",
  fontSize: "0.9rem",
  fontWeight: 500,
  color: "text.secondary",
  "&.Mui-selected": {
    color: (t) =>
      t.palette.mode === "dark" ? t.palette.primary.main : "#1b6bc5",
    fontWeight: 600,
  },
};

const pickerWrapSx: SxProps<Theme> = {
  position: "relative",
  height: PICKER_HEIGHT,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  px: 1.5,
  overflow: "hidden",
};

const centerPillSx: SxProps<Theme> = {
  position: "absolute",
  left: 12,
  right: 12,
  top: "50%",
  height: ITEM_HEIGHT + 4,
  transform: "translateY(-50%)",
  borderRadius: "999px",
  backgroundColor: (t) =>
    t.palette.mode === "dark" ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.06)",
  pointerEvents: "none",
};

const wheelsRowSx: SxProps<Theme> = {
  position: "relative",
  zIndex: 1,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "100%",
  height: "100%",
  maskImage:
    "linear-gradient(to bottom, transparent 0%, black 22%, black 78%, transparent 100%)",
  WebkitMaskImage:
    "linear-gradient(to bottom, transparent 0%, black 22%, black 78%, transparent 100%)",
};

const wheelColSx: SxProps<Theme> = {
  height: PICKER_HEIGHT,
  overflowY: "auto",
  overscrollBehavior: "contain",
  touchAction: "pan-y",
  scrollSnapType: "y mandatory",
  scrollbarWidth: "none",
  "&::-webkit-scrollbar": { display: "none" },
  WebkitOverflowScrolling: "touch",
  cursor: "grab",
  "&:active": { cursor: "grabbing" },
  px: 0.75,
};

const wheelItemSx: SxProps<Theme> = {
  height: ITEM_HEIGHT,
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  scrollSnapAlign: "center",
  fontSize: "1.18rem",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  cursor: "pointer",
  userSelect: "none",
  transition: "opacity 120ms ease, transform 120ms ease",
};

const placeholderPanelSx: SxProps<Theme> = {
  px: 3,
  textAlign: "center",
};

const footerSx: SxProps<Theme> = {
  display: "grid",
  gridTemplateColumns: "1fr 1px 1fr",
  height: 54,
  borderTopWidth: "1px",
  borderTopStyle: "solid",
  borderTopColor: (t) =>
    t.palette.mode === "dark" ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)",
};

const footerDividerSx: SxProps<Theme> = {
  height: "100%",
  backgroundColor: (t) =>
    t.palette.mode === "dark" ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)",
};

const cancelBtnSx: SxProps<Theme> = {
  fontSize: "0.95rem",
  fontWeight: 500,
  color: "text.primary",
};

const doneBtnSx: SxProps<Theme> = {
  fontSize: "0.95rem",
  fontWeight: 600,
  color: (t) =>
    t.palette.mode === "dark" ? t.palette.primary.main : "#1b6bc5",
};

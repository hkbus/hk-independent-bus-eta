import { useEffect, useRef, useState } from "react";
import { Marker, Popup } from "react-map-gl/maplibre";
import type { Eta } from "hk-bus-eta";
import useLanguage from "../../../hooks/useTranslation";
import { useTranslation } from "react-i18next";
import {
  BUS_GRACE_MS,
  createBusTracker,
  estimateBusLocations,
  interpolateBearing,
  trackEstimatedBuses,
  type BusTrackerState,
  type EstimatedBus,
} from "../../../utils/estimateBusLocation";

interface StopLike {
  location: { lat: number; lng: number };
  name?: { en?: string; zh?: string; [key: string]: string | undefined };
}

interface DisplayBus extends EstimatedBus {
  key: string;
  opacity: number;
  born: number;
  leaving: boolean;
  leaveStart: number;
  bearingSmoothed: number;
  renderLat: number;
  renderLng: number;
}

interface Props {
  stops: StopLike[];
  waypoints: [number, number][] | null;
  estimatedEtas: Eta[][] | null;
  showEstimated: boolean;
}

/** Duration of the fade-out when a bus reaches the terminus or grace ends. */
const FADE_MS = 400;

const EstimatedBusOverlay = ({
  stops,
  waypoints,
  estimatedEtas,
  showEstimated,
}: Props) => {
  const language = useLanguage();
  const { t } = useTranslation();
  const [buses, setBuses] = useState<DisplayBus[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const etasRef = useRef<Eta[][] | null>(estimatedEtas);
  const stopsRef = useRef<StopLike[]>(stops);
  const waypointsRef = useRef<[number, number][] | null>(waypoints);
  const showRef = useRef<boolean>(showEstimated);
  const displayRef = useRef<DisplayBus[]>([]);
  const trackerRef = useRef<BusTrackerState>(createBusTracker());
  const bearingRef = useRef<Map<string, number>>(new Map());
  const reducedMotionRef = useRef<boolean>(false);

  useEffect(() => {
    etasRef.current = estimatedEtas;
  }, [estimatedEtas]);
  useEffect(() => {
    stopsRef.current = stops;
  }, [stops]);
  useEffect(() => {
    waypointsRef.current = waypoints;
  }, [waypoints]);
  useEffect(() => {
    showRef.current = showEstimated;
  }, [showEstimated]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      reducedMotionRef.current = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;
    }
  }, []);

  // Main animation loop.
  useEffect(() => {
    if (!showEstimated) {
      setBuses([]);
      displayRef.current = [];
      trackerRef.current = createBusTracker();
      bearingRef.current.clear();
      return;
    }

    const reduced = reducedMotionRef.current;

    const computeTargets = (): EstimatedBus[] => {
      const etas = etasRef.current;
      const st = stopsRef.current;
      const wp = waypointsRef.current;
      if (!etas || !showRef.current) return [];
      const stopCoords = st.map((s) => ({
        lat: s.location.lat,
        lng: s.location.lng,
      }));
      return estimateBusLocations(stopCoords, wp, etas, Date.now());
    };

    const updateDisplay = (rawTargets: EstimatedBus[], now: number) => {
      const prev = displayRef.current;
      const stopsNow = stopsRef.current;
      const tracked = trackEstimatedBuses(
        trackerRef.current,
        rawTargets,
        now,
        BUS_GRACE_MS
      );
      const targetKeys = new Set(tracked.map((b) => b.id));
      const next: DisplayBus[] = [];

      for (const tgt of tracked) {
        const k = tgt.id;
        const existing = prev.find((d) => d.key === k);
        const isFresh = tgt.lastSeen === now;

        if (!isFresh) {
          // Missing from this poll: hold the marker for the grace period so a
          // flaky or partial ETA response does not make it blink out.
          if (!existing) continue;
          const atTerminus =
            tgt.nextStopSeq >= stopsNow.length - 1 && now >= tgt.nextArrival;
          if (atTerminus) {
            // The bus reached the last stop: fade out now.
            const leaveStart = existing.leaving ? existing.leaveStart : now;
            if (now - leaveStart >= FADE_MS) {
              bearingRef.current.delete(k);
              continue;
            }
            next.push({
              ...existing,
              leaving: true,
              leaveStart,
              opacity: 0,
              bearingSmoothed: existing.bearingSmoothed,
              renderLat: existing.renderLat,
              renderLng: existing.renderLng,
            });
          } else {
            const posFactor = reduced ? 1 : 0.22;
            const renderLat =
              existing.renderLat + (tgt.lat - existing.renderLat) * posFactor;
            const renderLng =
              existing.renderLng + (tgt.lng - existing.renderLng) * posFactor;
            next.push({
              ...existing,
              leaving: false,
              opacity: 1,
              renderLat,
              renderLng,
              bearingSmoothed: existing.bearingSmoothed,
            });
          }
          continue;
        }

        const lastB = bearingRef.current.get(k) ?? tgt.bearing;
        const factor = reduced ? 1 : 0.18;
        const smoothedB = interpolateBearing(lastB, tgt.bearing, factor);
        bearingRef.current.set(k, smoothedB);

        const posFactor = reduced ? 1 : 0.22;
        if (existing) {
          const renderLat =
            existing.renderLat + (tgt.lat - existing.renderLat) * posFactor;
          const renderLng =
            existing.renderLng + (tgt.lng - existing.renderLng) * posFactor;
          next.push({
            ...tgt,
            key: k,
            opacity: existing.leaving ? existing.opacity : 1,
            born: existing.born,
            leaving: false,
            leaveStart: existing.leaveStart,
            bearingSmoothed: smoothedB,
            renderLat,
            renderLng,
          });
        } else {
          next.push({
            ...tgt,
            key: k,
            opacity: 0,
            born: now,
            leaving: false,
            leaveStart: now,
            bearingSmoothed: smoothedB,
            renderLat: tgt.lat,
            renderLng: tgt.lng,
          });
        }
      }

      for (const d of prev) {
        if (targetKeys.has(d.key)) continue;
        // Tracker dropped this bus after its grace period: fade it out.
        const leaveStart = d.leaving ? d.leaveStart : now;
        if (now - leaveStart < FADE_MS) {
          next.push({
            ...d,
            leaving: true,
            leaveStart,
            opacity: 0,
            bearingSmoothed: d.bearingSmoothed,
            renderLat: d.renderLat,
            renderLng: d.renderLng,
          });
        } else {
          bearingRef.current.delete(d.key);
        }
      }

      // Fade in genuinely new markers after the first frame.
      for (const d of next) {
        if (!d.leaving && d.opacity === 0 && now - d.born > 16) {
          d.opacity = 1;
        }
      }

      displayRef.current = next;
      setBuses(next);
    };

    if (reduced) {
      const tick = () => {
        updateDisplay(computeTargets(), Date.now());
      };
      tick();
      const id = setInterval(tick, 1000);
      return () => clearInterval(id);
    }

    let running = true;
    const rafRef = { current: 0 as number };
    const tick = () => {
      if (!running) return;
      if (document.hidden) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      updateDisplay(computeTargets(), Date.now());
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      running = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [showEstimated]);

  // Keep popup selection valid.
  useEffect(() => {
    if (selectedKey !== null && !buses.some((b) => b.key === selectedKey)) {
      // Keep selection for leaving fade? close if gone
      const stillLeaving = displayRef.current.some(
        (b) => b.key === selectedKey
      );
      if (!stillLeaving) setSelectedKey(null);
    }
  }, [buses, selectedKey]);

  if (!showEstimated) return null;

  return (
    <>
      <style>{`
        @keyframes estimatedPulse {
          0% { transform: scale(0.8); opacity: 0.35; }
          50% { transform: scale(1.4); opacity: 0.1; }
          100% { transform: scale(0.8); opacity: 0.35; }
        }
      `}</style>
      {buses.map((bus) => {
        const key = bus.key;
        return (
          <Marker
            key={`estimated-bus-${key}`}
            longitude={bus.renderLng}
            latitude={bus.renderLat}
            anchor="center"
            onClick={() => setSelectedKey(key)}
          >
            <div
              style={{
                position: "relative",
                width: 24,
                height: 24,
                opacity: bus.opacity,
                transition: "opacity 400ms ease",
                transform: `rotate(${bus.bearingSmoothed}deg)`,
                cursor: "pointer",
              }}
              aria-label={t("estimated-position")}
            >
              <div
                style={{
                  position: "absolute",
                  inset: -6,
                  borderRadius: "50%",
                  border: "2px solid rgba(120, 120, 120, 0.45)",
                  animation: "estimatedPulse 2.5s ease-in-out infinite",
                  pointerEvents: "none",
                }}
              />
              <div
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: "50%",
                  border: "2px dashed rgba(0, 0, 0, 0.75)",
                  background: "rgba(255, 255, 255, 0.35)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <div
                  style={{
                    width: 0,
                    height: 0,
                    borderLeft: "4px solid transparent",
                    borderRight: "4px solid transparent",
                    borderBottom: "8px solid rgba(0, 0, 0, 0.85)",
                    transform: "translateY(-2px)",
                  }}
                />
              </div>
            </div>
          </Marker>
        );
      })}

      {(() => {
        const selectedBus =
          selectedKey !== null
            ? buses.find((b) => b.key === selectedKey) ??
              displayRef.current.find((b) => b.key === selectedKey)
            : null;
        if (!selectedBus) return null;
        return (
          <Popup
            longitude={selectedBus.renderLng}
            latitude={selectedBus.renderLat}
            anchor="bottom"
            onClose={() => setSelectedKey(null)}
            closeOnClick={false}
          >
            <div style={{ color: "#000" }}>
              <div>
                {t("estimated-position")} · ~
                {selectedBus.etaMinutes.toFixed(1)} min to{" "}
                {stops[selectedBus.nextStopSeq]?.name?.[language] ?? ""}
              </div>
              <div style={{ fontSize: 10, opacity: 0.7 }}>
                {t("estimated-not-gps")}
              </div>
            </div>
          </Popup>
        );
      })()}
    </>
  );
};

export default EstimatedBusOverlay;

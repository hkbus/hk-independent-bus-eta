import { useContext, useEffect, useId, useMemo, useState } from "react";
import { Marker, Source, Layer } from "react-map-gl/maplibre";
import useCompass, { type OrientationState } from "react-world-compass";
import type { Location } from "hk-bus-eta";
import type { Feature, Polygon } from "geojson";
import { Box, type SxProps, type Theme } from "@mui/material";
import AppContext from "../../../context/AppContext";
import { checkPosition } from "../../../utils";
import { buildGeodesicCirclePolygon } from "./geom";

interface SelfCircleProps {
  /**
   * "arrow" (default): legacy 20x20 wireframe arrow (used by RouteMap).
   * "dot": Google Maps-style blue dot with a translucent directional heading cone.
   */
  variant?: "arrow" | "dot";
}

/**
 * Visualizes the user's location:
 *   1. A 25 m geodesic accuracy circle.
 *   2. Either the legacy heading arrow ("arrow") or a blue dot with
 *      directional compass beam ("dot").
 */
const SelfCircle = ({ variant = "arrow" }: SelfCircleProps) => {
  const { geolocation, geoPermission, compassPermission } =
    useContext(AppContext);
  const gradientId = useId();
  const [state, setState] = useState<Location>(
    checkPosition(geolocation.current)
  );

  useEffect(() => {
    const interval = setInterval(() => {
      setState(checkPosition(geolocation.current));
    }, 100);
    return () => clearInterval(interval);
  }, [geolocation]);

  // Compass: prefer the browser-driven hook, fall back to the
  // native bridge postMessage payload that the mobile webview sends.
  const browserCompass = useCompass(100);
  const [compass, setCompass] = useState<OrientationState | null>(null);
  const [directHeadingDeg, setDirectHeadingDeg] = useState<number | null>(null);

  useEffect(() => {
    const handler = (nativeEvent: MessageEvent) => {
      try {
        const data = JSON.parse(nativeEvent.data);
        if (data?.type === "compass") {
          setCompass({ degree: data.degree, accuracy: data.accuracy });
        }
      } catch (e) {
        console.error(e);
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, []);

  useEffect(() => {
    setCompass(browserCompass);
  }, [browserCompass]);

  // Direct deviceorientation listener handles iOS Safari immediately after
  // Motion & Orientation permission is granted and avoids null webkitCompassHeading.
  useEffect(() => {
    if (variant !== "dot" || typeof window === "undefined") return;
    let hasAbsolute = false;
    const onOrientation = (
      e: DeviceOrientationEvent & { webkitCompassHeading?: number | null }
    ) => {
      if (e.absolute) hasAbsolute = true;
      if (
        typeof e.webkitCompassHeading === "number" &&
        Number.isFinite(e.webkitCompassHeading)
      ) {
        setDirectHeadingDeg((e.webkitCompassHeading + 360) % 360);
      } else if (
        e.absolute === hasAbsolute &&
        typeof e.alpha === "number" &&
        Number.isFinite(e.alpha)
      ) {
        setDirectHeadingDeg((360 - e.alpha + 360) % 360);
      }
    };
    window.addEventListener(
      "deviceorientationabsolute" as keyof WindowEventMap,
      onOrientation as EventListener
    );
    window.addEventListener("deviceorientation", onOrientation);
    return () => {
      window.removeEventListener(
        "deviceorientationabsolute" as keyof WindowEventMap,
        onOrientation as EventListener
      );
      window.removeEventListener("deviceorientation", onOrientation);
    };
  }, [variant, compassPermission]);

  const accuracyCircle = useMemo<Feature<Polygon> | null>(() => {
    if (!state) return null;
    return buildGeodesicCirclePolygon(state.lng, state.lat, 25);
  }, [state]);

  if (geoPermission !== "granted" || !state) return null;

  const headingDeg =
    variant === "dot" && directHeadingDeg !== null
      ? directHeadingDeg
      : compass
        ? (360 - compass.degree + 360) % 360
        : null;

  return (
    <>
      {accuracyCircle && (
        <Source id="self-accuracy" type="geojson" data={accuracyCircle}>
          <Layer
            id="self-accuracy-fill"
            type="fill"
            paint={{
              "fill-color": "#3388ff",
              "fill-opacity": 0.2,
            }}
          />
          <Layer
            id="self-accuracy-outline"
            type="line"
            paint={{
              "line-color": "#3388ff",
              "line-width": 1,
            }}
          />
        </Source>
      )}
      {variant === "dot" ? (
        <>
          {headingDeg !== null && (
            <Marker
              longitude={state.lng}
              latitude={state.lat}
              anchor="center"
              rotation={headingDeg}
              rotationAlignment="map"
              style={{ zIndex: 2, pointerEvents: "none" }}
            >
              <svg
                width="72"
                height="72"
                viewBox="0 0 72 72"
                aria-hidden="true"
                style={{ display: "block", pointerEvents: "none" }}
              >
                <defs>
                  <radialGradient
                    id={gradientId}
                    cx="36"
                    cy="36"
                    r="34"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="#1a73e8" stopOpacity="0.48" />
                    <stop offset="65%" stopColor="#1a73e8" stopOpacity="0.2" />
                    <stop offset="100%" stopColor="#1a73e8" stopOpacity="0" />
                  </radialGradient>
                </defs>
                {/* 70° directional cone pointing straight North (0°) */}
                <path
                  d="M36 36 L16.5 8.1 A34 34 0 0 1 55.5 8.1 Z"
                  fill={`url(#${gradientId})`}
                />
              </svg>
            </Marker>
          )}
          <Marker
            longitude={state.lng}
            latitude={state.lat}
            anchor="center"
            style={{ zIndex: 3, pointerEvents: "none" }}
          >
            <Box sx={selfDotSx} />
          </Marker>
        </>
      ) : (
        headingDeg !== null && (
          <Marker
            longitude={state.lng}
            latitude={state.lat}
            anchor="center"
            rotation={headingDeg}
            rotationAlignment="viewport"
          >
            <div className="self-center" style={{ width: 20, height: 20 }} />
          </Marker>
        )
      )}
    </>
  );
};

export default SelfCircle;

const selfDotSx: SxProps<Theme> = {
  width: 15,
  height: 15,
  borderRadius: "50%",
  backgroundColor: "#1a73e8",
  border: "2.5px solid #ffffff",
  boxShadow: "0 1px 6px rgba(26, 115, 232, 0.55)",
};

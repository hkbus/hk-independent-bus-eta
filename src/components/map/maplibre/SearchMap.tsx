import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Marker, Source, Layer } from "react-map-gl/maplibre";
import type { Feature, FeatureCollection, LineString } from "geojson";
import { useTranslation } from "react-i18next";
import { Box, CircularProgress, type SxProps, type Theme } from "@mui/material";
import { SwapHoriz as SwapHorizIcon } from "@mui/icons-material";
import type {
  Company,
  Location as GeoLocation,
  StopListEntry,
} from "hk-bus-eta";
import AppContext from "../../../context/AppContext";
import DbContext from "../../../context/DbContext";
import useLanguage from "../../../hooks/useTranslation";
import { useRoutePath } from "../../../hooks/useRoutePath";
import {
  type AlignmentPosition,
  buildRouteAlignment,
  buildRouteCandidatePaths,
  rotateClosedLoopToStart,
  snapStopSequenceToAlignment,
} from "../../../routeAlignment";
import { checkPosition, getDistance, getLineColor } from "../../../utils";
import BaseMap from "./BaseMap";
import { ROUTE_ARROW_ID, makeRouteArrow } from "./RouteMap";
import SelfCircle from "./SelfCircle";
import CompassControl, {
  requestMotionOrientationPermission,
  supportsMotionPermissionRequest,
} from "./CompassControl";
import CenterControl from "./CenterControl";
import { useImperativeMap } from "./useImperativeMap";
import {
  SearchItinerary,
  SearchTransitLeg,
  getBadgeTextColor,
  getReadableLineColor,
  getRouteStopsForCompany,
} from "../../route-search/types";
import {
  fetchWalkRoute,
  getCachedWalkRoute,
  getWalkCacheKey,
} from "../../route-search/walkRouter";
import {
  MtrExitInfo,
  getMtrExitsVersion,
  loadMtrExits,
  resolveWalkLegMtrExits,
  subscribeMtrExits,
} from "../../route-search/mtrExits";

interface MapEffectsProps {
  flyTarget: { loc: GeoLocation; seq: number; zoom?: number } | null;
  boundsPoints: GeoLocation[];
  fitKey: string;
  bottomInset: number;
  mapReady: number;
}

const getSafePadding = (canvasHeight: number, bottomInset: number) => {
  const safeBottom = Math.max(
    0,
    Math.min(Math.max(0, canvasHeight - 100), bottomInset)
  );
  return { top: 0, right: 0, bottom: safeBottom, left: 0 };
};

const MapEffects = ({
  flyTarget,
  boundsPoints,
  fitKey,
  bottomInset,
  mapReady,
}: MapEffectsProps) => {
  const m = useImperativeMap();
  const hasSyncedPadding = useRef(false);
  const lastFitKeyRef = useRef<string | null>(null);
  const lastFitAtRef = useRef(0);
  const lastBottomInsetRef = useRef<number | null>(null);

  const runFitBounds = useCallback(
    (rawMap: NonNullable<ReturnType<typeof m.getRawMap>>, duration: number) => {
      const valid = boundsPoints.filter(
        (pt) =>
          pt &&
          typeof pt.lat === "number" &&
          typeof pt.lng === "number" &&
          Number.isFinite(pt.lat) &&
          Number.isFinite(pt.lng)
      );
      if (valid.length === 0) return;

      const canvasHeight = rawMap.getContainer().clientHeight || 400;
      const { bottom: safeBottom } = getSafePadding(canvasHeight, bottomInset);

      let minLat = valid[0].lat;
      let maxLat = valid[0].lat;
      let minLng = valid[0].lng;
      let maxLng = valid[0].lng;
      for (let i = 1; i < valid.length; i++) {
        const { lat, lng } = valid[i];
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }

      lastFitAtRef.current = performance.now();

      // Degenerate single point (or identical start/end) -> zoom smoothly inside visible area
      if (
        Math.abs(maxLat - minLat) < 0.0005 &&
        Math.abs(maxLng - minLng) < 0.0005
      ) {
        rawMap.flyTo({
          center: [minLng, minLat],
          zoom: 15,
          padding: { top: 0, right: 0, bottom: safeBottom, left: 0 },
          duration,
        });
        return;
      }

      // MapLibre v5 adds options.padding ON TOP of transform.padding (tr.padding),
      // so set tr.padding to the sheet height and pass only inner margins here.
      rawMap.setPadding({ top: 0, right: 0, bottom: safeBottom, left: 0 });
      const visibleHeight = Math.max(0, canvasHeight - safeBottom);
      const maxMargin = Math.max(0, Math.floor((visibleHeight - 60) / 2));
      const padTop = Math.min(36, maxMargin);
      const padBottom = Math.min(28, maxMargin);

      // Always pass true [southWest, northEast] so MapLibre never wraps across the antimeridian
      rawMap.fitBounds(
        [
          [minLng, minLat],
          [maxLng, maxLat],
        ],
        {
          padding: { top: padTop, bottom: padBottom, left: 32, right: 32 },
          maxZoom: 16,
          duration,
        }
      );
    },
    [boundsPoints, bottomInset, m]
  );

  // Sync MapLibre viewport padding to the area above the bottom sheet without
  // canceling an active fitBounds animation right after selecting a route.
  useEffect(() => {
    const rawMap = m.getRawMap();
    if (!rawMap) return;
    const prevInset = lastBottomInsetRef.current;
    lastBottomInsetRef.current = bottomInset;

    const canvasHeight = rawMap.getContainer().clientHeight || 400;
    const padding = getSafePadding(canvasHeight, bottomInset);

    if (!hasSyncedPadding.current) {
      hasSyncedPadding.current = true;
      rawMap.setPadding(padding);
      return;
    }

    if (prevInset === bottomInset) return;

    // If we just fitted a route (e.g. sheet auto-opened or Safari bar resized),
    // re-fit with the updated inset instead of interrupting with easeTo({ padding }).
    if (
      boundsPoints.length > 0 &&
      performance.now() - lastFitAtRef.current < 600
    ) {
      runFitBounds(rawMap, 250);
      return;
    }

    rawMap.easeTo({ padding, duration: 200 });
  }, [m, bottomInset, mapReady, boundsPoints.length, runFitBounds]);

  useEffect(() => {
    const rawMap = m.getRawMap();
    if (!rawMap || !flyTarget) return;
    const canvasHeight = rawMap.getContainer().clientHeight || 400;
    const padding = getSafePadding(canvasHeight, bottomInset);
    rawMap.flyTo({
      center: [flyTarget.loc.lng, flyTarget.loc.lat],
      zoom: flyTarget.zoom ?? Math.max(rawMap.getZoom(), 15),
      padding,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyTarget, m, mapReady]);

  useEffect(() => {
    const rawMap = m.getRawMap();
    if (!rawMap || boundsPoints.length === 0) return;
    if (mapReady === 0 && lastFitKeyRef.current === fitKey) return;
    const isInitialFit = lastFitKeyRef.current === null;
    lastFitKeyRef.current = fitKey;
    runFitBounds(rawMap, isInitialFit ? 0 : 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, m, mapReady]);

  // Register the direction-arrow image via `styleimagemissing` so it survives
  // light/dark restyles (matching RouteMap) with no icon fetch.
  useEffect(() => {
    const map = m.getRawMap();
    if (!map) return;
    const ensure = (id?: string) => {
      if (id && id !== ROUTE_ARROW_ID) return;
      if (!map.style) return;
      if (!map.hasImage(ROUTE_ARROW_ID)) {
        map.addImage(ROUTE_ARROW_ID, makeRouteArrow(), { pixelRatio: 2 });
      }
    };
    const onMissing = (e: { id: string }) => ensure(e.id);
    map.on("styleimagemissing", onMissing);
    ensure();
    return () => {
      map.off("styleimagemissing", onMissing);
    };
  }, [m, mapReady]);

  return null;
};

const OriginDot = ({
  start,
  isCurrentLocation,
}: {
  start: GeoLocation | null;
  isCurrentLocation: boolean;
}) => {
  if (!start || isCurrentLocation) return null;
  return (
    <Marker
      longitude={start.lng}
      latitude={start.lat}
      anchor="center"
      style={{ zIndex: 1, pointerEvents: "none" }}
    >
      <Box sx={originDotSx(isCurrentLocation)} />
    </Marker>
  );
};

const DestinationPin = ({ end }: { end: GeoLocation | null }) => {
  if (
    !end ||
    !Number.isFinite(end.lat) ||
    !Number.isFinite(end.lng) ||
    Math.abs(end.lat) > 90 ||
    Math.abs(end.lng) > 180
  ) {
    return null;
  }
  return (
    <>
      <Marker
        longitude={end.lng}
        latitude={end.lat}
        anchor="center"
        style={{ zIndex: 4, pointerEvents: "none" }}
      >
        <Box sx={destTargetRingSx}>
          <Box sx={destTargetCenterSx} />
        </Box>
      </Marker>
      <Marker
        longitude={end.lng}
        latitude={end.lat}
        anchor="bottom"
        style={{ zIndex: 6, pointerEvents: "none" }}
      >
        <Box
          component="svg"
          viewBox="0 0 28 36.5"
          aria-hidden="true"
          sx={destPinSvgSx}
        >
          <path
            d="M14 1.5C6.82 1.5 1 7.32 1 14.5C1 24.08 14 36.5 14 36.5C14 36.5 27 24.08 27 14.5C27 7.32 21.18 1.5 14 1.5Z"
            fill="#ea4335"
            stroke="#b31412"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="14" cy="14.5" r="5" fill="#2b0f0e" />
        </Box>
      </Marker>
    </>
  );
};

// Reject waypoint slices only when any ridden stop sits > 120 m off the
// aligned road centerline (catches mismatched bounds or special detours).
// MTR interchange stations (e.g. Admiralty EAL/SIL platforms) have larger
// underground footprints than the single station pin.
const MAX_STOP_OFFSET_METRES = 120;
const MAX_MTR_STOP_OFFSET_METRES = 280;

interface SnappedLegResult {
  coordinates: [number, number][];
  stopCoords: Map<number, GeoLocation>;
  onEndpoint: GeoLocation;
  offEndpoint: GeoLocation;
}

interface ScoredLegResult extends SnappedLegResult {
  totalClamped: number;
  totalOffsetSq: number;
  legLength: number;
}

const isBetterLeg = (cand: ScoredLegResult, best: ScoredLegResult): boolean => {
  if (cand.totalClamped !== best.totalClamped) {
    return cand.totalClamped < best.totalClamped;
  }
  if (Math.abs(cand.totalOffsetSq - best.totalOffsetSq) > 1) {
    return cand.totalOffsetSq < best.totalOffsetSq;
  }
  return cand.legLength < best.legLength;
};

const alignLegOnPath = (
  alignedPath: GeoLocation[],
  validStops: Array<{ seq: number; loc: GeoLocation }>,
  onSeq: number,
  offSeq: number,
  maxStopOffsetMetres: number
): ScoredLegResult | null => {
  if (alignedPath.length < 2 || validStops.length < 2) return null;
  const alignment = buildRouteAlignment(alignedPath);
  const snapped = snapStopSequenceToAlignment(
    alignment,
    validStops.map((s) => s.loc),
    { maxOffsetMetres: maxStopOffsetMetres }
  );
  if (snapped.length !== validStops.length) return null;

  const bySeq = new Map<number, AlignmentPosition>();
  let totalClamped = 0;
  let totalOffsetSq = 0;
  validStops.forEach((s, i) => {
    const pos = snapped[i];
    bySeq.set(s.seq, pos);
    if (pos.clamped) totalClamped += 1;
    totalOffsetSq += pos.offsetMetres * pos.offsetMetres;
  });

  const start = bySeq.get(onSeq);
  const end = bySeq.get(offSeq);
  if (!start || !end || end.distanceMetres <= start.distanceMetres) {
    return null;
  }

  for (const s of validStops) {
    if (s.seq < onSeq || s.seq > offSeq) continue;
    const pos = bySeq.get(s.seq);
    if (!pos || pos.clamped || pos.offsetMetres > maxStopOffsetMetres) {
      return null;
    }
  }

  const coordinates: [number, number][] = [[start.lng, start.lat]];
  for (let i = 0; i < alignment.points.length; i++) {
    const d = alignment.cumulativeMetres[i];
    if (d > start.distanceMetres && d < end.distanceMetres) {
      coordinates.push([alignment.points[i].lng, alignment.points[i].lat]);
    }
  }
  coordinates.push([end.lng, end.lat]);

  const stopCoords = new Map<number, GeoLocation>();
  bySeq.forEach((pos, seq) => {
    stopCoords.set(seq, { lat: pos.lat, lng: pos.lng });
  });

  return {
    coordinates,
    stopCoords,
    onEndpoint: { lat: start.lat, lng: start.lng },
    offEndpoint: { lat: end.lat, lng: end.lng },
    totalClamped,
    totalOffsetSq,
    legLength: end.distanceMetres - start.distanceMetres,
  };
};

const snapLegToRoutePath = (
  candidatePaths: GeoLocation[][],
  allStopLocs: Array<GeoLocation | null>,
  onSeq: number,
  offSeq: number,
  maxStopOffsetMetres = MAX_STOP_OFFSET_METRES
): SnappedLegResult | null => {
  if (candidatePaths.length === 0) return null;
  const validStops: Array<{ seq: number; loc: GeoLocation }> = [];
  for (let seq = 0; seq < allStopLocs.length; seq++) {
    const loc = allStopLocs[seq];
    if (loc) validStops.push({ seq, loc });
  }
  let best: ScoredLegResult | null = null;
  const consider = (oriented: GeoLocation[]) => {
    const raw = alignLegOnPath(
      oriented,
      validStops,
      onSeq,
      offSeq,
      maxStopOffsetMetres
    );
    if (raw && (!best || isBetterLeg(raw, best))) best = raw;
    if (validStops.length > 0) {
      const rotated = rotateClosedLoopToStart(oriented, validStops[0].loc);
      if (rotated !== oriented) {
        const rot = alignLegOnPath(
          rotated,
          validStops,
          onSeq,
          offSeq,
          maxStopOffsetMetres
        );
        if (rot && (!best || isBetterLeg(rot, best))) best = rot;
      }
    }
  };
  for (const path of candidatePaths) {
    if (path.length < 2) continue;
    consider(path);
    consider([...path].reverse());
  }
  return best;
};

interface SnappedEndpoints {
  on: GeoLocation;
  off: GeoLocation;
}

interface TransitLegLayerProps {
  itineraryId: string | null;
  leg: SearchTransitLeg;
  lv: number;
  isTransferAlight?: boolean;
  isTransferBoard?: boolean;
  visible: boolean;
  onEndpointsChange: (
    legKey: string,
    endpoints: SnappedEndpoints | null
  ) => void;
  onReadyChange: (legKey: string, ready: boolean) => void;
}

const TransitLegLayer = ({
  itineraryId,
  leg,
  lv,
  isTransferAlight = false,
  isTransferBoard = false,
  visible,
  onEndpointsChange,
  onReadyChange,
}: TransitLegLayerProps) => {
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const { colorMode } = useContext(AppContext);
  const language = useLanguage();

  const route = routeList[leg.routeId];
  const allStops = useMemo(
    () => (route ? getRouteStopsForCompany(route.stops, leg.co) : []),
    [route, leg.co]
  );

  // Memoize stop entries so useRoutePath only fetches once per routeId
  const allStopEntries = useMemo<StopListEntry[]>(
    () => allStops.map((sid) => stopList[sid]).filter(Boolean),
    [allStops, stopList]
  );
  const allStopLocs = useMemo<Array<GeoLocation | null>>(
    () => allStops.map((sid) => stopList[sid]?.location ?? null),
    [allStops, stopList]
  );
  const routePath = useRoutePath(leg.routeId, allStopEntries);
  const [loadedRouteId, setLoadedRouteId] = useState<string | null>(null);
  useEffect(() => {
    if (routePath === null) {
      setLoadedRouteId((cur) => (cur === leg.routeId ? null : cur));
    } else {
      setLoadedRouteId(leg.routeId);
    }
  }, [routePath, leg.routeId]);

  useEffect(() => {
    onReadyChange(leg.key, routePath !== null && loadedRouteId === leg.routeId);
  }, [
    itineraryId,
    leg.key,
    leg.routeId,
    routePath,
    loadedRouteId,
    onReadyChange,
  ]);

  const candidatePaths = useMemo(
    () => buildRouteCandidatePaths(routePath),
    [routePath]
  );

  const activeOnSeq = leg.on;

  const visibleStops = useMemo(
    () => allStops.slice(leg.on, leg.off + 1),
    [allStops, leg.on, leg.off]
  );

  const companies = (route?.co ?? [leg.co]) as Company[];
  const lineColor = getReadableLineColor(
    companies,
    leg.route,
    getLineColor(companies, leg.route)
  );

  const maxStopOffset =
    leg.co === "mtr" ? MAX_MTR_STOP_OFFSET_METRES : MAX_STOP_OFFSET_METRES;

  const snapped = useMemo(
    () =>
      snapLegToRoutePath(
        candidatePaths,
        allStopLocs,
        activeOnSeq,
        leg.off,
        maxStopOffset
      ),
    [candidatePaths, allStopLocs, activeOnSeq, leg.off, maxStopOffset]
  );

  useEffect(() => {
    onEndpointsChange(
      leg.key,
      snapped ? { on: snapped.onEndpoint, off: snapped.offEndpoint } : null
    );
  }, [itineraryId, leg.key, snapped, onEndpointsChange]);

  const lineFeature = useMemo<Feature<LineString>>(() => {
    const rawCoordinates =
      snapped?.coordinates ??
      allStops
        .slice(activeOnSeq, leg.off + 1)
        .map((sid) => stopList[sid]?.location)
        .filter((loc): loc is GeoLocation => Boolean(loc))
        .map((loc) => [loc.lng, loc.lat] as [number, number]);
    const coordinates = rawCoordinates.length >= 2 ? rawCoordinates : [];
    return {
      type: "Feature",
      properties: {},
      geometry: {
        type: "LineString",
        coordinates,
      },
    };
  }, [snapped, activeOnSeq, leg.off, allStops, stopList]);

  // Stable IDs per leg slot prevent maplibre layer/source teardown crashes
  const sourceId = `search-transit-line-${lv}`;
  const borderLayerId = `search-transit-line-border-${lv}`;
  const layerId = `search-transit-line-layer-${lv}`;
  const arrowLayerId = `search-transit-line-arrows-${lv}`;
  const innerBg = colorMode === "dark" ? "#141414" : "#ffffff";
  const layerVis = visible ? "visible" : "none";

  return (
    <>
      <Source id={sourceId} type="geojson" data={lineFeature}>
        <Layer
          id={borderLayerId}
          type="line"
          paint={{
            "line-color": "#000000",
            "line-width": 6,
            "line-opacity": 0.65,
          }}
          layout={{
            "line-cap": "round",
            "line-join": "round",
            visibility: layerVis,
          }}
        />
        <Layer
          id={layerId}
          type="line"
          paint={{
            "line-color": lineColor,
            "line-width": 4,
            "line-opacity": 0.96,
          }}
          layout={{
            "line-cap": "round",
            "line-join": "round",
            visibility: layerVis,
          }}
        />
        <Layer
          id={arrowLayerId}
          type="symbol"
          layout={{
            "symbol-placement": "line",
            "symbol-spacing": 70,
            "icon-image": ROUTE_ARROW_ID,
            "icon-rotation-alignment": "map",
            "icon-allow-overlap": true,
            "icon-ignore-placement": true,
            visibility: layerVis,
          }}
        />
      </Source>
      {visible &&
        visibleStops.map((stopId, idx) => {
          const stop = stopList[stopId];
          if (!stop?.location) return null;
          const absSeq = leg.on + idx;
          const isBoarding = absSeq === activeOnSeq;
          const isAlighting = absSeq === leg.off;
          // Hide intermediate waypoint dots so users don't confuse them with transfer stops
          if (!isBoarding && !isAlighting) return null;
          const markerLoc = snapped?.stopCoords.get(absSeq) ?? stop.location;

          const isTransferStop =
            (isBoarding && isTransferBoard) ||
            (isAlighting && isTransferAlight);

          const size = isTransferStop ? 16 : 14;
          const border = 3;
          const bg = isBoarding ? lineColor : innerBg;
          const stroke = lineColor;

          return (
            <Marker
              key={`${leg.key}-${stopId}-${idx}`}
              longitude={markerLoc.lng}
              latitude={markerLoc.lat}
              anchor="center"
              style={isTransferStop ? { zIndex: 3 } : undefined}
            >
              <Box
                component="span"
                aria-label={`${leg.route} - ${stop.name[language]}`}
                sx={{
                  width: size,
                  height: size,
                  borderRadius: "50%",
                  backgroundColor: bg,
                  border: `${border}px solid ${stroke}`,
                  boxShadow: isTransferStop
                    ? `0 0 0 2px ${innerBg}, 0 0 0 3.5px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.35)`
                    : "0 1px 4px rgba(0,0,0,0.28)",
                  display: "block",
                }}
              />
            </Marker>
          );
        })}
    </>
  );
};

interface WalkLinesProps {
  itinerary: SearchItinerary | null;
  start: GeoLocation | null;
  end: GeoLocation | null;
  snappedEndpoints: Record<string, SnappedEndpoints>;
  visible: boolean;
  onReadyChange: (ready: boolean) => void;
}

const WalkLines = ({
  itinerary,
  start,
  end,
  snappedEndpoints,
  visible,
  onReadyChange,
}: WalkLinesProps) => {
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const { colorMode } = useContext(AppContext);
  const language = useLanguage();
  const [routedCoords, setRoutedCoords] = useState<
    Record<string, [number, number][]>
  >({});
  const [settledKeys, setSettledKeys] = useState<Set<string>>(() => new Set());
  const [mtrExitsVer, setMtrExitsVer] = useState(() => getMtrExitsVersion());

  useEffect(() => {
    const unsub = subscribeMtrExits(() => {
      setMtrExitsVer(getMtrExitsVersion());
    });
    loadMtrExits();
    return unsub;
  }, []);

  const walkLegExits = useMemo(() => {
    void mtrExitsVer;
    return resolveWalkLegMtrExits(itinerary, start, end, routeList, stopList);
  }, [itinerary, start, end, routeList, stopList, mtrExitsVer]);

  const segments = useMemo(() => {
    if (!start || !end || !itinerary) return [];
    const getLegLoc = (
      leg: SearchTransitLeg,
      seq: number,
      kind: "on" | "off"
    ): GeoLocation | null => {
      const snapped = snappedEndpoints[leg.key]?.[kind];
      if (snapped) return snapped;
      const route = routeList[leg.routeId];
      if (!route) return null;
      const stops = getRouteStopsForCompany(route.stops, leg.co);
      return stopList[stops[seq]]?.location ?? null;
    };

    const list: Array<{ key: string; from: GeoLocation; to: GeoLocation }> = [];
    const pushSeg = (from: GeoLocation | null, to: GeoLocation | null) => {
      if (!from || !to) return;
      list.push({ key: getWalkCacheKey(from, to), from, to });
    };

    const { legs } = itinerary;
    for (let i = 0; i < legs.length; i += 1) {
      if (legs[i].type !== "walk") continue;
      const prevLeg = i > 0 ? legs[i - 1] : null;
      const nextLeg = i < legs.length - 1 ? legs[i + 1] : null;
      const exits = walkLegExits.get(i);

      let from: GeoLocation | null = start;
      if (exits?.fromExit) {
        from = { lat: exits.fromExit.lat, lng: exits.fromExit.lng };
      } else if (prevLeg?.type === "transit") {
        from = getLegLoc(prevLeg, prevLeg.off, "off");
      }

      let to: GeoLocation | null = end;
      if (exits?.toExit) {
        to = { lat: exits.toExit.lat, lng: exits.toExit.lng };
      } else if (nextLeg?.type === "transit") {
        to = getLegLoc(nextLeg, nextLeg.on, "on");
      }

      pushSeg(from, to);
    }

    return list;
  }, [
    itinerary,
    start,
    end,
    snappedEndpoints,
    routeList,
    stopList,
    walkLegExits,
  ]);

  const exitMarkers = useMemo<MtrExitInfo[]>(() => {
    const seen = new Set<string>();
    const list: MtrExitInfo[] = [];
    walkLegExits.forEach(({ fromExit, toExit }) => {
      for (const ex of [fromExit, toExit]) {
        if (!ex) continue;
        const k = `${ex.name.en}-${ex.exit}`;
        if (seen.has(k)) continue;
        seen.add(k);
        list.push(ex);
      }
    });
    return list;
  }, [walkLegExits]);

  useEffect(() => {
    if (segments.length === 0) {
      onReadyChange(true);
      return;
    }
    let cancelled = false;
    const immediate: Record<string, [number, number][]> = {};
    const cachedKeys: string[] = [];
    const toFetch: typeof segments = [];

    segments.forEach((seg) => {
      const cached = getCachedWalkRoute(seg.from, seg.to);
      if (cached) {
        immediate[seg.key] = cached.coordinates;
        cachedKeys.push(seg.key);
      } else {
        toFetch.push(seg);
      }
    });

    if (Object.keys(immediate).length > 0) {
      setRoutedCoords((prev) => ({ ...prev, ...immediate }));
    }
    if (cachedKeys.length > 0) {
      setSettledKeys((prev) => {
        if (cachedKeys.every((k) => prev.has(k))) return prev;
        const next = new Set(prev);
        cachedKeys.forEach((k) => next.add(k));
        return next;
      });
    }
    if (toFetch.length === 0) {
      onReadyChange(true);
      return;
    }

    toFetch.forEach((seg) => {
      fetchWalkRoute(seg.from, seg.to, true).then((res) => {
        if (cancelled) return;
        if (res) {
          setRoutedCoords((prev) =>
            prev[seg.key] === res.coordinates
              ? prev
              : { ...prev, [seg.key]: res.coordinates }
          );
        }
        setSettledKeys((prev) => {
          if (prev.has(seg.key)) return prev;
          const next = new Set(prev);
          next.add(seg.key);
          return next;
        });
      });
    });

    return () => {
      cancelled = true;
    };
  }, [segments, onReadyChange]);

  useEffect(() => {
    const ready =
      segments.length === 0 || segments.every((s) => settledKeys.has(s.key));
    onReadyChange(ready);
  }, [segments, settledKeys, onReadyChange]);

  const data = useMemo<FeatureCollection | null>(() => {
    if (segments.length === 0) return null;
    const features: Feature<LineString>[] = segments.map((seg) => ({
      type: "Feature",
      properties: {},
      geometry: {
        type: "LineString",
        coordinates: routedCoords[seg.key] ?? [
          [seg.from.lng, seg.from.lat],
          [seg.to.lng, seg.to.lat],
        ],
      },
    }));
    return { type: "FeatureCollection", features };
  }, [segments, routedCoords]);

  if (!data || data.features.length === 0) return null;

  return (
    <>
      <Source id="search-walk-lines" type="geojson" data={data}>
        <Layer
          id="search-walk-lines-layer"
          type="line"
          paint={{
            "line-color": colorMode === "dark" ? "#93c5fd" : "#1a73e8",
            "line-width": 3,
            "line-dasharray": [1.5, 2],
          }}
          layout={{
            "line-cap": "round",
            "line-join": "round",
            visibility: visible ? "visible" : "none",
          }}
        />
      </Source>
      {visible &&
        exitMarkers.map((ex) => (
          <Marker
            key={`mtr-exit-${ex.name.en}-${ex.exit}`}
            longitude={ex.lng}
            latitude={ex.lat}
            anchor="center"
            style={{ zIndex: 5, pointerEvents: "none" }}
          >
            <Box
              aria-label={
                language === "zh"
                  ? `${ex.name.zh} ${ex.exit} 出口`
                  : `${ex.name.en} Exit ${ex.exit}`
              }
              sx={{
                minWidth: 20,
                height: 20,
                px: 0.5,
                borderRadius: "4px",
                backgroundColor: "#facc15",
                color: "#111827",
                border: "1.5px solid #111827",
                boxShadow: "0 1px 4px rgba(0,0,0,0.32)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "0.68rem",
                fontWeight: 800,
                lineHeight: 1,
                whiteSpace: "nowrap",
              }}
            >
              {ex.exit}
            </Box>
          </Marker>
        ))}
    </>
  );
};

const TRANSFER_MERGE_METERS = 120;

interface TransferMarkersProps {
  transitLegs: SearchTransitLeg[];
  snappedEndpoints: Record<string, SnappedEndpoints>;
}

const TransferMarkers = ({
  transitLegs,
  snappedEndpoints,
}: TransferMarkersProps) => {
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const { colorMode } = useContext(AppContext);
  const { t } = useTranslation();

  const transfers = useMemo(() => {
    if (transitLegs.length < 2) return [];

    const getLegLoc = (
      leg: SearchTransitLeg,
      seq: number,
      kind: "on" | "off"
    ): GeoLocation | null => {
      const snapped = snappedEndpoints[leg.key]?.[kind];
      if (snapped) return snapped;
      const route = routeList[leg.routeId];
      if (!route) return null;
      const stops = getRouteStopsForCompany(route.stops, leg.co);
      return stopList[stops[seq]]?.location ?? null;
    };

    const items: Array<{
      key: string;
      offLoc: GeoLocation;
      onLoc: GeoLocation;
      merged: boolean;
      nextLabel: string;
      nextColor: string;
    }> = [];

    for (let i = 0; i < transitLegs.length - 1; i++) {
      const cur = transitLegs[i];
      const next = transitLegs[i + 1];
      const offLoc = getLegLoc(cur, cur.off, "off");
      const onLoc = getLegLoc(next, next.on, "on");
      if (!offLoc || !onLoc) continue;

      const nextRoute = routeList[next.routeId];
      const nextCos = (nextRoute?.co ?? [next.co]) as Company[];
      const nextColor = getReadableLineColor(
        nextCos,
        next.route,
        getLineColor(nextCos, next.route)
      );
      items.push({
        key: `${cur.key}->${next.key}`,
        offLoc,
        onLoc,
        merged: getDistance(offLoc, onLoc) <= TRANSFER_MERGE_METERS,
        nextLabel: next.co === "mtr" ? t(next.route) : next.route,
        nextColor,
      });
    }

    return items;
  }, [transitLegs, snappedEndpoints, routeList, stopList, t]);

  if (transfers.length === 0) return null;
  const pillBg = colorMode === "dark" ? "#1e1e1e" : "#ffffff";
  const pillBorder = colorMode === "dark" ? "#4b5563" : "#d1d5db";
  const iconColor = colorMode === "dark" ? "#f9fafb" : "#111827";

  return (
    <>
      {transfers.map((tr) => {
        const pillLoc = tr.merged
          ? {
              lat: (tr.offLoc.lat + tr.onLoc.lat) / 2,
              lng: (tr.offLoc.lng + tr.onLoc.lng) / 2,
            }
          : tr.onLoc;

        return (
          <div key={tr.key}>
            {!tr.merged && (
              <Marker
                longitude={tr.offLoc.lng}
                latitude={tr.offLoc.lat}
                anchor="bottom"
                offset={[0, -10]}
                style={{ zIndex: 5, pointerEvents: "none" }}
              >
                <Box
                  sx={{
                    width: 22,
                    height: 22,
                    borderRadius: "50%",
                    backgroundColor: pillBg,
                    border: `1.5px solid ${pillBorder}`,
                    boxShadow: "0 2px 6px rgba(0,0,0,0.32)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: iconColor,
                  }}
                >
                  <SwapHorizIcon sx={{ fontSize: 14 }} />
                </Box>
              </Marker>
            )}
            <Marker
              longitude={pillLoc.lng}
              latitude={pillLoc.lat}
              anchor="bottom"
              offset={[0, -10]}
              style={{ zIndex: 5, pointerEvents: "none" }}
            >
              <Box
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  px: "6px",
                  py: "2px",
                  borderRadius: "999px",
                  backgroundColor: pillBg,
                  border: `1.5px solid ${pillBorder}`,
                  boxShadow: "0 2px 8px rgba(0,0,0,0.32)",
                  color: iconColor,
                  whiteSpace: "nowrap",
                }}
              >
                <SwapHorizIcon sx={{ fontSize: 14, flexShrink: 0 }} />
                <Box
                  component="span"
                  sx={{
                    px: "5px",
                    py: "1px",
                    borderRadius: "4px",
                    backgroundColor: tr.nextColor,
                    color: getBadgeTextColor(tr.nextColor),
                    fontSize: "0.7rem",
                    fontWeight: 700,
                    lineHeight: 1.25,
                  }}
                >
                  {tr.nextLabel}
                </Box>
              </Box>
            </Marker>
          </div>
        );
      })}
    </>
  );
};

interface SearchMapProps {
  itinerary: SearchItinerary | null;
  start: GeoLocation;
  end: GeoLocation | null;
  /** Height in px covered by the bottom sheet so camera centers in the visible area. */
  bottomInset?: number;
  /** Re-fits the map and stops following the user whenever it changes. */
  view: "list" | "detail";
  /** Index in itinerary.legs to fit instead of the whole route. */
  focusedLegIdx: number | null;
  pickMode?: boolean;
  onCenterChange?: (loc: GeoLocation) => void;
}

const MAP_ROUTE_TIMEOUT_MS = 1500;

const MapCenterReporter = ({
  pickMode,
  onCenterChange,
}: {
  pickMode: boolean;
  onCenterChange?: (loc: GeoLocation) => void;
}) => {
  const m = useImperativeMap();
  useEffect(() => {
    if (!pickMode || !onCenterChange) return;
    const rawMap = m.getRawMap();
    if (!rawMap) return;
    const report = () => {
      const c = rawMap.getCenter();
      if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
        onCenterChange({ lat: c.lat, lng: c.lng });
      }
    };
    report();
    rawMap.on("moveend", report);
    return () => {
      rawMap.off("moveend", report);
    };
  }, [m, pickMode, onCenterChange]);
  return null;
};

const SearchMap = ({
  itinerary,
  start,
  end,
  bottomInset = 0,
  view,
  focusedLegIdx,
  pickMode = false,
  onCenterChange,
}: SearchMapProps) => {
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const {
    geolocation,
    geoPermission,
    updateGeoPermission,
    setCompassPermission,
    colorMode,
  } = useContext(AppContext);
  const { t } = useTranslation();

  const [flyState, setFlyState] = useState<{
    loc: GeoLocation;
    seq: number;
    zoom?: number;
  } | null>(null);
  const [isFollow, setIsFollow] = useState(false);
  const [mapReady, setMapReady] = useState(0);
  const [snappedEndpoints, setSnappedEndpoints] = useState<
    Record<string, SnappedEndpoints>
  >({});
  const [transitReadyByLeg, setTransitReadyByLeg] = useState<
    Record<string, boolean>
  >({});
  const [walkReady, setWalkReady] = useState(false);
  const [routeRevealTimedOut, setRouteRevealTimedOut] = useState(false);

  const routeSignature = useMemo(
    () =>
      itinerary
        ? `${itinerary.id}|${itinerary.legs
            .map((l) =>
              l.type === "transit" ? `${l.routeId}:${l.on}:${l.off}` : "w"
            )
            .join(",")}`
        : null,
    [itinerary]
  );
  const [prevRouteSignature, setPrevRouteSignature] = useState<string | null>(
    routeSignature
  );
  if (prevRouteSignature !== routeSignature) {
    setPrevRouteSignature(routeSignature);
    setSnappedEndpoints({});
    setTransitReadyByLeg({});
    setWalkReady(false);
    setRouteRevealTimedOut(false);
  }

  const viewKey = `${view}|${focusedLegIdx ?? "all"}`;
  const [prevViewKey, setPrevViewKey] = useState(viewKey);
  if (prevViewKey !== viewKey) {
    setPrevViewKey(viewKey);
    setIsFollow(false);
  }

  useEffect(() => {
    if (!routeSignature) return;
    const timer = window.setTimeout(
      () => setRouteRevealTimedOut(true),
      MAP_ROUTE_TIMEOUT_MS
    );
    return () => window.clearTimeout(timer);
  }, [routeSignature]);

  const handleTransitReadyChange = useCallback(
    (legKey: string, ready: boolean) => {
      setTransitReadyByLeg((prev) =>
        prev[legKey] === ready ? prev : { ...prev, [legKey]: ready }
      );
    },
    []
  );

  const handleEndpointsChange = useCallback(
    (legKey: string, endpoints: SnappedEndpoints | null) => {
      setSnappedEndpoints((prev) => {
        const cur = prev[legKey];
        if (!endpoints) {
          if (!cur) return prev;
          const next = { ...prev };
          delete next[legKey];
          return next;
        }
        if (
          cur &&
          cur.on.lat === endpoints.on.lat &&
          cur.on.lng === endpoints.on.lng &&
          cur.off.lat === endpoints.off.lat &&
          cur.off.lng === endpoints.off.lng
        ) {
          return prev;
        }
        return { ...prev, [legKey]: endpoints };
      });
    },
    []
  );

  const transitLegs = useMemo(
    () =>
      itinerary
        ? itinerary.legs.filter(
            (l): l is SearchTransitLeg => l.type === "transit"
          )
        : [],
    [itinerary]
  );

  const activeTransitLegs = useMemo(
    () => transitLegs.filter((leg) => Boolean(routeList[leg.routeId])),
    [transitLegs, routeList]
  );

  const allTransitReady =
    activeTransitLegs.length === 0 ||
    activeTransitLegs.every((leg) => Boolean(transitReadyByLeg[leg.key]));
  const mapRouteReady =
    !itinerary || (allTransitReady && walkReady) || routeRevealTimedOut;

  const safeStart = checkPosition(start);

  const initialCenter = useMemo<GeoLocation>(() => {
    if (end) {
      return {
        lat: (safeStart.lat + end.lat) / 2,
        lng: (safeStart.lng + end.lng) / 2,
      };
    }
    return safeStart;
  }, [safeStart, end]);

  const boundsPoints = useMemo<GeoLocation[]>(() => {
    if (!end) return [];
    const focusedLeg =
      focusedLegIdx !== null ? itinerary?.legs[focusedLegIdx] : undefined;
    if (focusedLeg?.type === "walk") {
      const { from, to } = focusedLeg;
      const path = getCachedWalkRoute(from, to)?.coordinates ?? [];
      return [from, to, ...path.map(([lng, lat]) => ({ lat, lng }))];
    }
    const pts: GeoLocation[] = focusedLeg ? [] : [safeStart, end];
    (focusedLeg ? [focusedLeg] : transitLegs).forEach((leg) => {
      const route = routeList[leg.routeId];
      if (!route) return;
      const stops = getRouteStopsForCompany(route.stops, leg.co);
      for (let i = leg.on; i <= leg.off; i++) {
        const loc = stopList[stops[i]]?.location;
        if (loc) pts.push(loc);
      }
    });
    return pts;
  }, [
    safeStart,
    end,
    itinerary,
    focusedLegIdx,
    transitLegs,
    routeList,
    stopList,
  ]);

  const fitKey = `${safeStart.lat.toFixed(4)},${safeStart.lng.toFixed(4)}|${
    end ? `${end.lat.toFixed(4)},${end.lng.toFixed(4)}` : "none"
  }|${itinerary?.id ?? "none"}|${viewKey}`;

  const onDragEnd = useCallback(() => {
    setIsFollow(false);
  }, []);

  const handleMapLoad = useCallback(() => {
    setMapReady((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!isFollow || geoPermission !== "granted") return;
    const syncPosition = () => {
      const g = checkPosition(geolocation.current);
      setFlyState((prev) =>
        prev &&
        Math.abs(prev.loc.lat - g.lat) < 0.00001 &&
        Math.abs(prev.loc.lng - g.lng) < 0.00001
          ? prev
          : { loc: g, seq: (prev?.seq ?? 0) + 1 }
      );
    };
    syncPosition();
    const interval = window.setInterval(syncPosition, 2000);
    return () => window.clearInterval(interval);
  }, [geolocation, geoPermission, isFollow]);

  return (
    <Box
      sx={[
        ...(Array.isArray(rootSx) ? rootSx : [rootSx]),
        {
          "& .maplibregl-ctrl-bottom-right, & .maplibregl-ctrl-bottom-left": {
            bottom: bottomInset > 0 ? `${bottomInset}px` : "0px",
            transition: "bottom 200ms ease-out",
          },
        },
      ]}
    >
      <BaseMap
        initialViewState={{
          longitude: initialCenter.lng,
          latitude: initialCenter.lat,
          zoom: 15,
        }}
        bottomInset={bottomInset}
        onLoad={handleMapLoad}
        onDragEnd={onDragEnd}
        style={{ width: "100%", height: "100%" }}
      >
        <MapEffects
          flyTarget={flyState}
          boundsPoints={pickMode ? [] : boundsPoints}
          fitKey={pickMode ? "pick" : fitKey}
          bottomInset={bottomInset}
          mapReady={mapReady}
        />
        <MapCenterReporter
          pickMode={pickMode}
          onCenterChange={onCenterChange}
        />
        <WalkLines
          key={routeSignature ?? "none"}
          itinerary={itinerary}
          start={safeStart}
          end={end}
          snappedEndpoints={snappedEndpoints}
          visible={mapRouteReady}
          onReadyChange={setWalkReady}
        />
        {activeTransitLegs.map((leg, idx, arr) => (
          <TransitLegLayer
            key={`slot-${idx}`}
            itineraryId={routeSignature}
            lv={idx}
            leg={leg}
            isTransferBoard={idx > 0}
            isTransferAlight={idx < arr.length - 1}
            visible={mapRouteReady}
            onEndpointsChange={handleEndpointsChange}
            onReadyChange={handleTransitReadyChange}
          />
        ))}
        {mapRouteReady && (
          <TransferMarkers
            transitLegs={transitLegs}
            snappedEndpoints={snappedEndpoints}
          />
        )}
        <OriginDot
          start={end ? safeStart : null}
          isCurrentLocation={(() => {
            if (geoPermission !== "granted") return false;
            const g = checkPosition(geolocation.current);
            return (
              Math.abs(safeStart.lat - g.lat) < 0.0001 &&
              Math.abs(safeStart.lng - g.lng) < 0.0001
            );
          })()}
        />
        <DestinationPin end={end} />
        <SelfCircle variant="dot" />
        <CenterControl
          sx={{
            top: 12,
            right: 12,
            bottom: "auto",
            width: 38,
            height: 38,
            borderRadius: "50%",
            boxShadow: "0 2px 8px rgba(0,0,0,0.22)",
          }}
          onClick={() => {
            if (supportsMotionPermissionRequest()) {
              requestMotionOrientationPermission().then((r) => {
                setCompassPermission(r);
              });
            }
            if (geoPermission === "granted") {
              setIsFollow(true);
              const g = checkPosition(geolocation.current);
              setFlyState((prev) => ({
                loc: g,
                seq: (prev?.seq ?? 0) + 1,
                zoom: 15,
              }));
            } else if (geoPermission !== "denied") {
              setIsFollow(true);
              updateGeoPermission("opening");
            }
          }}
        />
        <CompassControl
          sx={{
            top: 58,
            right: 12,
            bottom: "auto",
            width: 38,
            height: 38,
            borderRadius: "50%",
            boxShadow: "0 2px 8px rgba(0,0,0,0.22)",
          }}
        />
      </BaseMap>
      {itinerary && !mapRouteReady && (
        <Box
          sx={{
            position: "absolute",
            top: 12,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 8,
            pointerEvents: "none",
            display: "inline-flex",
            alignItems: "center",
            gap: 1,
            px: 1.5,
            py: 0.75,
            borderRadius: "999px",
            backgroundColor:
              colorMode === "dark"
                ? "rgba(28,28,28,0.92)"
                : "rgba(255,255,255,0.94)",
            color: colorMode === "dark" ? "#f9fafb" : "#111827",
            boxShadow: "0 2px 10px rgba(0,0,0,0.2)",
            fontSize: "0.78rem",
            fontWeight: 600,
            whiteSpace: "nowrap",
          }}
        >
          <CircularProgress size={14} thickness={5} />
          <span>{t("正在載入路線")}</span>
        </Box>
      )}
    </Box>
  );
};

export default SearchMap;

const rootSx: SxProps<Theme> = {
  position: "relative",
  isolation: "isolate",
  width: "100%",
  height: "100%",
  filter: (theme) =>
    theme.palette.mode === "dark" ? "brightness(0.85)" : "none",
  "& .maplibregl-map": {
    width: "100%",
    height: "100%",
  },
  "& .self-center": {
    backgroundImage: `url(${import.meta.env.BASE_URL}img/self.svg)`,
    backgroundSize: "contain",
    backgroundRepeat: "no-repeat",
    backgroundPosition: "center",
    transition: "transform 0.1s ease-out",
    transformOrigin: "center",
  },
};

const originDotSx = (isCurrentLocation: boolean): SxProps<Theme> => ({
  width: isCurrentLocation ? 14 : 15,
  height: isCurrentLocation ? 14 : 15,
  borderRadius: "50%",
  backgroundColor: isCurrentLocation ? "#1a73e8" : "#ffffff",
  border: isCurrentLocation ? "2.5px solid #ffffff" : "2.5px solid #000000",
  boxShadow: isCurrentLocation
    ? "0 1px 6px rgba(0,0,0,0.35)"
    : "0 1px 6px rgba(0,0,0,0.45)",
});

const destTargetRingSx: SxProps<Theme> = {
  width: 16,
  height: 16,
  borderRadius: "50%",
  backgroundColor: "#ffffff",
  border: "2.5px solid #000000",
  boxShadow: "0 1px 6px rgba(0,0,0,0.4)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const destTargetCenterSx: SxProps<Theme> = {
  width: 5,
  height: 5,
  borderRadius: "50%",
  backgroundColor: "#111111",
};

const destPinSvgSx: SxProps<Theme> = {
  width: 26,
  height: 35,
  display: "block",
  filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.4))",
};

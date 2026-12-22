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
import { Box, type SxProps, type Theme } from "@mui/material";
import type {
  Company,
  Location as GeoLocation,
  StopListEntry,
} from "hk-bus-eta";
import AppContext from "../../../context/AppContext";
import DbContext from "../../../context/DbContext";
import useLanguage from "../../../hooks/useTranslation";
import { useRoutePath } from "../../../hooks/useRoutePath";
import { flattenRouteGeoJson } from "../../../routeAlignment";
import { checkPosition, getLineColor } from "../../../utils";
import BaseMap from "./BaseMap";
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
  getReadableLineColor,
  getRouteStopsForCompany,
} from "../../route-search/types";
import {
  fetchWalkRoute,
  getCachedWalkRoute,
  getWalkCacheKey,
} from "../../route-search/walkRouter";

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

  return null;
};

const OriginDot = ({
  start,
  isCurrentLocation,
}: {
  start: GeoLocation | null;
  isCurrentLocation: boolean;
}) => {
  if (!start) return null;
  return (
    <Marker longitude={start.lng} latitude={start.lat} anchor="center">
      <Box sx={originDotSx(isCurrentLocation)} />
    </Marker>
  );
};

const DestinationPin = ({ end }: { end: GeoLocation | null }) => {
  if (!end) return null;
  return (
    <Marker longitude={end.lng} latitude={end.lat} anchor="center">
      <Box sx={destPinSx} />
    </Marker>
  );
};

// Reject waypoint slices if any ridden stop sits > ~80 m from the road centerline
// (catches mismatched bounds, special detours, or wrong-direction circular shapes).
const MAX_STOP_SNAP_DEG_SQ = 0.00072 * 0.00072;

interface SegmentMatch {
  segIdx: number;
  t: number; // 0..1 along segment [segIdx, segIdx + 1]
  point: [number, number]; // [lng, lat]
  distSq: number;
}

const projectPointToSegment = (
  a: GeoLocation,
  b: GeoLocation,
  p: GeoLocation,
  cosLat: number
): { t: number; point: [number, number]; distSq: number } => {
  const ax = a.lng * cosLat;
  const ay = a.lat;
  const bx = b.lng * cosLat;
  const by = b.lat;
  const px = p.lng * cosLat;
  const py = p.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t =
    lenSq > 0
      ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq))
      : 0;
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return {
    t,
    point: [a.lng + t * (b.lng - a.lng), a.lat + t * (b.lat - a.lat)],
    distSq: ex * ex + ey * ey,
  };
};

const snapStopsForward = (
  path: GeoLocation[],
  stops: GeoLocation[]
): { matches: SegmentMatch[]; avgDistSq: number } => {
  const cosLat = Math.cos((path[0].lat * Math.PI) / 180);
  const segCount = Math.max(0, path.length - 1);
  const matches: SegmentMatch[] = [];
  let minSeg = 0;
  let minT = 0;
  let totalDistSq = 0;

  for (let s = 0; s < stops.length; s++) {
    const stop = stops[s];
    let best: SegmentMatch = {
      segIdx: minSeg,
      t: minT,
      point: [path[minSeg].lng, path[minSeg].lat],
      distSq: Infinity,
    };
    for (let i = minSeg; i < segCount; i++) {
      const proj = projectPointToSegment(path[i], path[i + 1], stop, cosLat);
      if (i === minSeg && proj.t < minT) continue;
      if (proj.distSq < best.distSq) {
        best = { segIdx: i, t: proj.t, point: proj.point, distSq: proj.distSq };
      }
    }
    matches.push(best);
    totalDistSq += best.distSq;
    minSeg = best.segIdx;
    minT = best.t;
  }

  return {
    matches,
    avgDistSq: stops.length > 0 ? totalDistSq / stops.length : Infinity,
  };
};

const isMatchValidForRange = (
  matches: SegmentMatch[],
  onPos: number,
  offPos: number
): boolean => {
  const start = matches[onPos];
  const end = matches[offPos];
  if (
    end.segIdx < start.segIdx ||
    (end.segIdx === start.segIdx && end.t <= start.t)
  ) {
    return false;
  }
  for (let i = onPos; i <= offPos; i++) {
    if (matches[i].distSq > MAX_STOP_SNAP_DEG_SQ) return false;
  }
  return true;
};

const buildSlicedCoords = (
  path: GeoLocation[],
  matches: SegmentMatch[],
  guideLocs: GeoLocation[],
  onPos: number,
  offPos: number
): [number, number][] => {
  const start = matches[onPos];
  const end = matches[offPos];
  const coords: [number, number][] = [
    [guideLocs[onPos].lng, guideLocs[onPos].lat],
    start.point,
  ];
  for (let i = start.segIdx + 1; i <= end.segIdx; i++) {
    coords.push([path[i].lng, path[i].lat]);
  }
  coords.push(end.point);
  coords.push([guideLocs[offPos].lng, guideLocs[offPos].lat]);
  return coords;
};

const slicePathForLeg = (
  path: GeoLocation[],
  allStopLocs: Array<GeoLocation | null>,
  onSeq: number,
  offSeq: number
): [number, number][] | null => {
  if (path.length < 2) return null;
  const guidePairs: Array<{ seq: number; loc: GeoLocation }> = [];
  for (let seq = 0; seq <= offSeq && seq < allStopLocs.length; seq++) {
    const loc = allStopLocs[seq];
    if (loc) guidePairs.push({ seq, loc });
  }
  const onPos = guidePairs.findIndex((p) => p.seq >= onSeq);
  const offPos = guidePairs.length - 1;
  if (onPos < 0 || offPos <= onPos) return null;

  const guideLocs = guidePairs.map((p) => p.loc);
  const forward = snapStopsForward(path, guideLocs);
  if (isMatchValidForRange(forward.matches, onPos, offPos)) {
    return buildSlicedCoords(path, forward.matches, guideLocs, onPos, offPos);
  }

  const revPath = [...path].reverse();
  const reversed = snapStopsForward(revPath, guideLocs);
  if (isMatchValidForRange(reversed.matches, onPos, offPos)) {
    return buildSlicedCoords(
      revPath,
      reversed.matches,
      guideLocs,
      onPos,
      offPos
    );
  }

  return null;
};

interface TransitLegLayerProps {
  leg: SearchTransitLeg;
  lv: number;
  overrideOffset: number;
  onStopClick: (legKey: string, offset: number) => void;
}

const TransitLegLayer = ({
  leg,
  lv,
  overrideOffset,
  onStopClick,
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
  const flattenedPath = useMemo(
    () => flattenRouteGeoJson(routePath),
    [routePath]
  );

  const activeOnSeq = Math.min(
    leg.off - 1,
    Math.max(leg.on, leg.on + overrideOffset)
  );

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

  const lineFeature = useMemo<Feature<LineString>>(() => {
    const sliced = slicePathForLeg(
      flattenedPath,
      allStopLocs,
      activeOnSeq,
      leg.off
    );
    const coordinates =
      sliced ??
      allStops
        .slice(activeOnSeq, leg.off + 1)
        .map((sid) => stopList[sid]?.location)
        .filter((loc): loc is GeoLocation => Boolean(loc))
        .map((loc) => [loc.lng, loc.lat] as [number, number]);
    return {
      type: "Feature",
      properties: {},
      geometry: {
        type: "LineString",
        coordinates,
      },
    };
  }, [flattenedPath, allStopLocs, activeOnSeq, leg.off, allStops, stopList]);

  // Stable IDs per leg slot prevent maplibre layer/source teardown crashes
  const sourceId = `search-transit-line-${lv}`;
  const layerId = `search-transit-line-layer-${lv}`;
  const innerBg = colorMode === "dark" ? "#141414" : "#ffffff";

  return (
    <>
      <Source id={sourceId} type="geojson" data={lineFeature}>
        <Layer
          id={layerId}
          type="line"
          paint={{
            "line-color": lineColor,
            "line-width": 4.5,
            "line-opacity": 0.92,
          }}
          layout={{ "line-cap": "round", "line-join": "round" }}
        />
      </Source>
      {visibleStops.map((stopId, idx) => {
        const stop = stopList[stopId];
        if (!stop?.location) return null;
        const absSeq = leg.on + idx;
        const isBoarding = absSeq === activeOnSeq;
        const isAlighting = absSeq === leg.off;
        const isPassed = absSeq < activeOnSeq;

        // Show prominent dots for boarding/alighting; compact clickable dots in between
        const size = isBoarding || isAlighting ? 14 : 9;
        const border = isBoarding || isAlighting ? 3 : 2;
        const bg = isBoarding ? lineColor : innerBg;
        const stroke = isPassed ? "#9e9e9e" : lineColor;

        return (
          <Marker
            key={`${leg.key}-${stopId}-${idx}`}
            longitude={stop.location.lng}
            latitude={stop.location.lat}
            anchor="center"
          >
            <Box
              component="button"
              type="button"
              aria-label={`${leg.route} - ${stop.name[language]}`}
              onClick={() => {
                if (absSeq < leg.off) {
                  onStopClick(leg.key, idx);
                }
              }}
              sx={{
                width: size,
                height: size,
                borderRadius: "50%",
                backgroundColor: bg,
                border: `${border}px solid ${stroke}`,
                boxShadow: "0 1px 4px rgba(0,0,0,0.28)",
                p: 0,
                cursor: absSeq < leg.off ? "pointer" : "default",
                opacity: isPassed ? 0.6 : 1,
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
  stopOverrides: Record<string, number>;
}

const WalkLines = ({
  itinerary,
  start,
  end,
  stopOverrides,
}: WalkLinesProps) => {
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const { colorMode } = useContext(AppContext);
  const [routedCoords, setRoutedCoords] = useState<
    Record<string, [number, number][]>
  >({});

  const segments = useMemo(() => {
    if (!start || !end || !itinerary) return [];
    const transitLegs = itinerary.legs.filter(
      (l): l is SearchTransitLeg => l.type === "transit"
    );
    if (transitLegs.length === 0) return [];

    const getLegLoc = (
      leg: SearchTransitLeg,
      seq: number
    ): GeoLocation | null => {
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

    const first = transitLegs[0];
    const firstOn = Math.min(
      first.off - 1,
      Math.max(first.on, first.on + (stopOverrides[first.key] ?? 0))
    );
    pushSeg(start, getLegLoc(first, firstOn));

    for (let i = 0; i < transitLegs.length - 1; i++) {
      const cur = transitLegs[i];
      const next = transitLegs[i + 1];
      const nextOn = Math.min(
        next.off - 1,
        Math.max(next.on, next.on + (stopOverrides[next.key] ?? 0))
      );
      pushSeg(getLegLoc(cur, cur.off), getLegLoc(next, nextOn));
    }

    const last = transitLegs[transitLegs.length - 1];
    pushSeg(getLegLoc(last, last.off), end);

    return list;
  }, [itinerary, start, end, stopOverrides, routeList, stopList]);

  useEffect(() => {
    if (segments.length === 0) return;
    let cancelled = false;
    const immediate: Record<string, [number, number][]> = {};
    const toFetch: typeof segments = [];

    segments.forEach((seg) => {
      const cached = getCachedWalkRoute(seg.from, seg.to);
      if (cached) {
        immediate[seg.key] = cached.coordinates;
      } else {
        toFetch.push(seg);
      }
    });

    if (Object.keys(immediate).length > 0) {
      setRoutedCoords((prev) => ({ ...prev, ...immediate }));
    }
    if (toFetch.length === 0) return;

    toFetch.forEach((seg) => {
      fetchWalkRoute(seg.from, seg.to).then((res) => {
        if (cancelled || !res) return;
        setRoutedCoords((prev) =>
          prev[seg.key] === res.coordinates
            ? prev
            : { ...prev, [seg.key]: res.coordinates }
        );
      });
    });

    return () => {
      cancelled = true;
    };
  }, [segments]);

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
    <Source id="search-walk-lines" type="geojson" data={data}>
      <Layer
        id="search-walk-lines-layer"
        type="line"
        paint={{
          "line-color": colorMode === "dark" ? "#93c5fd" : "#1a73e8",
          "line-width": 3,
          "line-dasharray": [1.5, 2],
        }}
        layout={{ "line-cap": "round", "line-join": "round" }}
      />
    </Source>
  );
};

interface SearchMapProps {
  itinerary: SearchItinerary | null;
  start: GeoLocation;
  end: GeoLocation | null;
  stopOverrides: Record<string, number>;
  onStopClick: (legKey: string, offset: number) => void;
  /** Height in px covered by the bottom sheet so camera centers in the visible area. */
  bottomInset?: number;
}

const SearchMap = ({
  itinerary,
  start,
  end,
  stopOverrides,
  onStopClick,
  bottomInset = 0,
}: SearchMapProps) => {
  const {
    db: { routeList, stopList },
  } = useContext(DbContext);
  const {
    geolocation,
    geoPermission,
    updateGeoPermission,
    setCompassPermission,
  } = useContext(AppContext);

  const [flyState, setFlyState] = useState<{
    loc: GeoLocation;
    seq: number;
    zoom?: number;
  } | null>(null);
  const [isFollow, setIsFollow] = useState(false);
  const [mapReady, setMapReady] = useState(0);

  const transitLegs = useMemo(
    () =>
      itinerary
        ? itinerary.legs.filter(
            (l): l is SearchTransitLeg => l.type === "transit"
          )
        : [],
    [itinerary]
  );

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
    const pts: GeoLocation[] = [safeStart, end];
    transitLegs.forEach((leg) => {
      const route = routeList[leg.routeId];
      if (!route) return;
      const stops = getRouteStopsForCompany(route.stops, leg.co);
      for (let i = leg.on; i <= leg.off; i++) {
        const loc = stopList[stops[i]]?.location;
        if (loc) pts.push(loc);
      }
    });
    return pts;
  }, [safeStart, end, transitLegs, routeList, stopList]);

  const fitKey = `${safeStart.lat.toFixed(4)},${safeStart.lng.toFixed(4)}|${
    end ? `${end.lat.toFixed(4)},${end.lng.toFixed(4)}` : "none"
  }|${itinerary?.id ?? "none"}`;

  const onDragEnd = useCallback(() => {
    setIsFollow(false);
  }, []);

  const handleMapLoad = useCallback(() => {
    setMapReady((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!isFollow || geoPermission !== "granted") return;
    const g = checkPosition(geolocation.current);
    setFlyState((prev) =>
      prev && prev.loc.lat === g.lat && prev.loc.lng === g.lng
        ? prev
        : { loc: g, seq: (prev?.seq ?? 0) + 1 }
    );
  }, [geolocation, geoPermission, isFollow]);

  return (
    <Box sx={rootSx}>
      <BaseMap
        initialViewState={{
          longitude: initialCenter.lng,
          latitude: initialCenter.lat,
          zoom: 15,
        }}
        onLoad={handleMapLoad}
        onDragEnd={onDragEnd}
        style={{ width: "100%", height: "100%" }}
      >
        <MapEffects
          flyTarget={flyState}
          boundsPoints={boundsPoints}
          fitKey={fitKey}
          bottomInset={bottomInset}
          mapReady={mapReady}
        />
        <WalkLines
          itinerary={itinerary}
          start={safeStart}
          end={end}
          stopOverrides={stopOverrides}
        />
        {transitLegs
          .filter((leg) => Boolean(routeList[leg.routeId]))
          .map((leg, idx) => (
            <TransitLegLayer
              key={`slot-${idx}`}
              lv={idx}
              leg={leg}
              overrideOffset={stopOverrides[leg.key] ?? 0}
              onStopClick={onStopClick}
            />
          ))}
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
    </Box>
  );
};

export default SearchMap;

const rootSx: SxProps<Theme> = {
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
  width: 14,
  height: 14,
  borderRadius: "50%",
  backgroundColor: isCurrentLocation ? "#1a73e8" : "#1e8e3e",
  border: "2.5px solid #ffffff",
  boxShadow: "0 1px 6px rgba(0,0,0,0.35)",
});

const destPinSx: SxProps<Theme> = {
  width: 14,
  height: 14,
  borderRadius: "50%",
  backgroundColor: "#ea4335",
  border: "2.5px solid #ffffff",
  boxShadow: "0 1px 6px rgba(0,0,0,0.35)",
};

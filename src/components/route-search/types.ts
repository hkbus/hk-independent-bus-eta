import type { Company, Location, StopListEntry, StopMap } from "hk-bus-eta";

export type SearchSortBy = "best" | "transfers" | "walk";
export type WalkCap = 300 | 500 | 800;
export type SearchModeFilter = "bus" | "mtr" | "gmb" | "lightRail" | "ferry";
export type LeaveTimeMode = "now" | "leave" | "arrive" | "last";

export interface LeaveTime {
  mode: LeaveTimeMode;
  /** "YYYY-MM-DD" string */
  date: string;
  /** 24h "HH:mm" string */
  time: string;
}

export const DEFAULT_ENABLED_MODES: Record<SearchModeFilter, boolean> = {
  bus: true,
  mtr: true,
  gmb: true,
  lightRail: true,
  ferry: true,
};

export const MODE_FILTER_ORDER: SearchModeFilter[] = [
  "bus",
  "mtr",
  "gmb",
  "lightRail",
  "ferry",
];

export const getModeCategory = (co: Company): SearchModeFilter => {
  if (co === "mtr") return "mtr";
  if (co === "lightRail") return "lightRail";
  if (co.startsWith("gmb")) return "gmb";
  if (co === "sunferry" || co === "hkkf" || co === "fortuneferry") {
    return "ferry";
  }
  return "bus";
};

export const formatIsoDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;

export const formatClockTime = (date: Date): string =>
  `${String(date.getHours()).padStart(2, "0")}:${String(
    date.getMinutes()
  ).padStart(2, "0")}`;

export const getDefaultLeaveTime = (): LeaveTime => {
  const now = new Date();
  return {
    mode: "now",
    date: formatIsoDate(now),
    time: formatClockTime(now),
  };
};

export const getLeaveDate = (leaveTime: LeaveTime): Date => {
  const now = new Date();
  if (leaveTime.mode === "now") return now;
  const [yy, mo, dd] = (leaveTime.date || formatIsoDate(now))
    .split("-")
    .map((n) => parseInt(n, 10));
  if (leaveTime.mode === "last") {
    if (!Number.isFinite(yy) || !Number.isFinite(mo) || !Number.isFinite(dd)) {
      const d = new Date(now);
      d.setHours(23, 30, 0, 0);
      return d;
    }
    return new Date(yy, mo - 1, dd, 23, 30, 0, 0);
  }
  const [hh, mm] = (leaveTime.time || formatClockTime(now))
    .split(":")
    .map((n) => parseInt(n, 10));
  if (
    !Number.isFinite(yy) ||
    !Number.isFinite(mo) ||
    !Number.isFinite(dd) ||
    !Number.isFinite(hh) ||
    !Number.isFinite(mm)
  ) {
    return now;
  }
  return new Date(yy, mo - 1, dd, hh, mm, 0, 0);
};

export const ETA_FETCH_HORIZON_MS = 90 * 60 * 1000;
export const ETA_EXACT_TIME_THRESHOLD_MIN = 30;

export const isNearEnoughForLiveEta = (
  leaveMode: LeaveTimeMode,
  departMs: number,
  nowMs: number = Date.now()
): boolean => {
  if (leaveMode === "now") return true;
  return departMs - nowMs <= ETA_FETCH_HORIZON_MS;
};

export const shouldUseExactEtaFormat = (
  leaveMode: LeaveTimeMode,
  departMs: number,
  nowMs: number = Date.now()
): boolean => {
  if (leaveMode === "now") return false;
  return departMs - nowMs >= ETA_EXACT_TIME_THRESHOLD_MIN * 60000;
};

export const formatEtaDisplay = (
  etaMs: number,
  nowMs: number,
  t: (key: string) => string,
  useExact: boolean = false
): string => {
  if (useExact) {
    return formatClockTime(new Date(etaMs));
  }
  const diffMin = Math.round((etaMs - nowMs) / 60000);
  if (diffMin < 1) {
    return t("即將抵達");
  }
  return `${diffMin} ${t("分鐘")}`;
};

// Typical daily operating windows in HKT minutes from midnight (values >= 1440
// wrap past midnight). hkbus routeFareList has `freq: null` for all MTR lines.
const MTR_SERVICE_HOURS: Record<string, [number, number]> = {
  AEL: [5 * 60 + 50, 25 * 60 + 13], // 05:50 - 01:13
  DRL: [6 * 60 + 15, 24 * 60 + 45], // 06:15 - 00:45
  EAL: [5 * 60 + 30, 25 * 60], // 05:30 - 01:00 (Admiralty - Sheung Shui)
  ISL: [5 * 60 + 55, 25 * 60 + 5], // 05:55 - 01:05
  KTL: [6 * 60, 25 * 60 + 5], // 06:00 - 01:05
  SIL: [6 * 60, 25 * 60 + 5], // 06:00 - 01:05
  TCL: [5 * 60 + 55, 25 * 60], // 05:55 - 01:00
  TKL: [6 * 60, 25 * 60 + 12], // 06:00 - 01:12
  TML: [5 * 60 + 35, 25 * 60 + 10], // 05:35 - 01:10
  TWL: [6 * 60, 25 * 60 + 5], // 06:00 - 01:05
};

const isWithinHktWindow = (
  minsFromMidnight: number,
  startMin: number,
  endMin: number
): boolean => {
  if (minsFromMidnight >= startMin && minsFromMidnight <= endMin) return true;
  if (endMin >= 1440 && minsFromMidnight + 1440 <= endMin) return true;
  return false;
};

/**
 * Checks whether an MTR line (and cross-boundary LOW/LMC stops when used as
 * boarding or alighting stations) is inside regular daily service hours (HKT).
 */
export const isMtrOperating = (
  lineCode: string,
  onStopId: string | undefined,
  offStopId: string | undefined,
  refDate: Date
): boolean => {
  const hkt = new Date(refDate.getTime() + 8 * 60 * 60 * 1000);
  const mins = hkt.getUTCHours() * 60 + hkt.getUTCMinutes();

  if (lineCode === "EAL") {
    if (offStopId === "LMC") {
      // Northbound to Lok Ma Chau: last train from Admiralty ~21:29, border closes 22:30
      return isWithinHktWindow(mins, 6 * 60, 22 * 60 + 30);
    }
    if (onStopId === "LMC") {
      // Southbound from Lok Ma Chau: last train departs 22:55
      return isWithinHktWindow(mins, 6 * 60 + 30, 22 * 60 + 55);
    }
    if (offStopId === "LOW") {
      // Northbound to Lo Wu: border closes 00:00
      return isWithinHktWindow(mins, 6 * 60, 24 * 60);
    }
    if (onStopId === "LOW") {
      // Southbound from Lo Wu: last train departs ~00:30
      return isWithinHktWindow(mins, 6 * 60 + 30, 24 * 60 + 30);
    }
  }

  const window = MTR_SERVICE_HOURS[lineCode.toUpperCase()];
  if (!window) return true;
  return isWithinHktWindow(mins, window[0], window[1]);
};

const SPECIAL_CASING: Record<string, string> = {
  CITYU: "CityU",
  POLYU: "PolyU",
};

const KEEP_UPPER_WORDS = new Set([
  "MTR",
  "BBI",
  "HK",
  "HKG",
  "HKIA",
  "HZMB",
  "HKUST",
  "CUHK",
  "HKU",
  "KMB",
  "CTB",
  "LWB",
  "NLB",
  "GMB",
  "LRT",
  "PTI",
  "NT",
  "II",
  "III",
  "IV",
  "VI",
  "VII",
  "VIII",
  "IX",
  "GF",
  "MF",
  "BF",
  "UG",
  "LG",
  "PH",
  "BLDG",
]);

const LOWER_CONNECTORS = new Set([
  "of",
  "the",
  "at",
  "to",
  "in",
  "on",
  "for",
  "and",
  "or",
  "by",
]);

export const formatDisplayName = (raw: string): string => {
  if (!raw) return raw;
  const letters = raw.match(/[A-Za-z]/g);
  if (!letters || letters.length < 2) return raw;
  // Leave already mixed-case / lowercase strings untouched
  if (raw !== raw.toUpperCase()) return raw;

  let isWordStart = true;
  return raw.replace(
    /([A-Za-z0-9']+)|([–—/(\s-]+)/g,
    (match, word?: string, sep?: string) => {
      if (sep) {
        if (/[–—/(-]/.test(sep)) isWordStart = true;
        return sep;
      }
      if (!word) return match;
      const upper = word.toUpperCase();
      const lower = word.toLowerCase();
      let result: string;
      if (SPECIAL_CASING[upper]) {
        result = SPECIAL_CASING[upper];
      } else if (KEEP_UPPER_WORDS.has(upper)) {
        result = upper;
      } else if (/^\d+[A-Z]$/.test(upper)) {
        result = upper;
      } else if (!isWordStart && LOWER_CONNECTORS.has(lower)) {
        result = lower;
      } else {
        result = lower.replace(/^[a-z]/, (c) => c.toUpperCase());
      }
      isWordStart = false;
      return result;
    }
  );
};

export interface SearchWalkLeg {
  type: "walk";
  from: Location;
  to: Location;
  distanceMeters: number;
  estMin: number;
  labelKey?: "origin" | "dest" | "transfer";
  warn?: "long-walk";
}

export interface SearchTransitLeg {
  type: "transit";
  key: string;
  routeId: string;
  route: string;
  co: Company;
  on: number;
  off: number;
  stopIds: string[];
  stopCount: number;
  estRideMin: number;
  fare: number | null;
}

export type SearchLeg = SearchWalkLeg | SearchTransitLeg;

export interface SearchItinerary {
  id: string;
  estTotalMin: number;
  totalWalkMeters: number;
  totalFare: number | null;
  transfers: number;
  legs: SearchLeg[];
}

export const getRouteStopsForCompany = (
  stops: Record<string, string[]>,
  preferredCo?: Company
): string[] => {
  if (
    preferredCo &&
    Array.isArray(stops[preferredCo]) &&
    stops[preferredCo].length > 0
  ) {
    return stops[preferredCo];
  }
  const arrays = Object.values(stops).filter(
    (a) => Array.isArray(a) && a.length > 0
  );
  if (arrays.length === 0) return [];
  return arrays.reduce(
    (best, cur) => (cur.length > best.length ? cur : best),
    arrays[0]
  );
};

export const getReadableLineColor = (
  companies: Company[],
  route: string,
  baseColor: string
): string => {
  if (companies[0]?.startsWith("gmb")) return "#047857";
  if (companies.includes("ctb") && !companies.includes("kmb")) return "#FDDC01";
  if (companies.includes("lrtfeeder")) return "#1d4ed8";
  if (companies.includes("mtr") && route === "SIL") return "#CBD300";
  if (companies.includes("lightRail") && route === "615") return "#FFDD00";
  if (companies.includes("kmb")) return "#c81e1e";
  return baseColor;
};

export const getBadgeTextColor = (hexColor: string): string => {
  const hex = hexColor.replace("#", "");
  if (hex.length !== 6) return "#ffffff";
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return lum > 0.62 ? "#111111" : "#ffffff";
};

export const isRailCompany = (co: Company): boolean =>
  co === "mtr" || co === "lightRail";

export const formatFare = (fare: number | null): string => {
  if (fare === null || !Number.isFinite(fare)) return "";
  return `$${fare % 1 === 0 ? fare.toFixed(0) : fare.toFixed(1)}`;
};

export interface ItineraryGroup {
  key: string;
  primary: SearchItinerary;
  items: SearchItinerary[];
  /** Unique route alternatives at each transit leg index across items in the group. */
  legOptions: SearchTransitLeg[][];
}

const getDistanceMeters = (a: Location, b: Location): number => {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};

const getBearingDeg = (from: Location, to: Location): number | null => {
  if (getDistanceMeters(from, to) < 5) return null;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
};

const getBearingDiffDeg = (a: number, b: number): number => {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
};

const isStopMapLinked = (a: string, b: string, stopMap: StopMap): boolean => {
  if (a === b) return true;
  if (stopMap[a]?.some(([, mappedId]) => mappedId === b)) return true;
  if (stopMap[b]?.some(([, mappedId]) => mappedId === a)) return true;
  return false;
};

interface LegEndpointMeta {
  mode: SearchModeFilter;
  boardId: string;
  alightId: string;
  boardLoc: Location | null;
  alightLoc: Location | null;
  boardBearing: number | null;
  alightBearing: number | null;
}

const getLegEndpoints = (
  leg: SearchTransitLeg,
  routeList: Record<string, { stops: Record<string, string[]> }>,
  stopList: Record<string, StopListEntry>
): LegEndpointMeta => {
  const route = routeList[leg.routeId];
  const stops = route ? getRouteStopsForCompany(route.stops, leg.co) : [];
  const boardId = stops[leg.on] ?? `${leg.routeId}:${leg.on}`;
  const alightId = stops[leg.off] ?? `${leg.routeId}:${leg.off}`;
  const boardLoc = stopList[boardId]?.location ?? null;
  const alightLoc = stopList[alightId]?.location ?? null;
  const nextBoardLoc =
    stopList[stops[Math.min(leg.off, leg.on + 1)]]?.location ?? alightLoc;
  const prevAlightLoc =
    stopList[stops[Math.max(leg.on, leg.off - 1)]]?.location ?? boardLoc;

  return {
    mode: getModeCategory(leg.co),
    boardId,
    alightId,
    boardLoc,
    alightLoc,
    boardBearing:
      boardLoc && nextBoardLoc ? getBearingDeg(boardLoc, nextBoardLoc) : null,
    alightBearing:
      prevAlightLoc && alightLoc
        ? getBearingDeg(prevAlightLoc, alightLoc)
        : null,
  };
};

const CLOSE_STOP_METERS = 45;

const areStopsSameSide = (
  idA: string,
  locA: Location | null,
  bearingA: number | null,
  idB: string,
  locB: Location | null,
  bearingB: number | null,
  stopMap: StopMap
): boolean => {
  if (idA === idB) return true;

  // Reject opposite-side stops when travel bearings diverge significantly
  const bearingDiff =
    bearingA !== null && bearingB !== null
      ? getBearingDiffDeg(bearingA, bearingB)
      : null;

  if (isStopMapLinked(idA, idB, stopMap)) {
    return bearingDiff === null || bearingDiff <= 95;
  }

  if (!locA || !locB) return false;
  if (bearingDiff !== null && bearingDiff > 75) return false;

  return getDistanceMeters(locA, locB) <= CLOSE_STOP_METERS;
};

export const getItineraryStopSignature = (
  it: SearchItinerary,
  routeList: Record<string, { stops: Record<string, string[]> }>
): string => {
  const parts: string[] = [];
  for (const leg of it.legs) {
    if (leg.type !== "transit") continue;
    const route = routeList[leg.routeId];
    const stops = route ? getRouteStopsForCompany(route.stops, leg.co) : [];
    const onStopId = stops[leg.on] ?? `${leg.routeId}:${leg.on}`;
    const offStopId = stops[leg.off] ?? `${leg.routeId}:${leg.off}`;
    parts.push(`${getModeCategory(leg.co)}:${onStopId}->${offStopId}`);
  }
  return parts.join("|");
};

export const groupItineraries = (
  itineraries: SearchItinerary[],
  routeList: Record<string, { stops: Record<string, string[]> }>,
  stopList: Record<string, StopListEntry> = {},
  stopMap: StopMap = {}
): ItineraryGroup[] => {
  const groups: Array<{ group: ItineraryGroup; endpoints: LegEndpointMeta[] }> =
    [];

  for (const it of itineraries) {
    const transitLegs = it.legs.filter(
      (l): l is SearchTransitLeg => l.type === "transit"
    );
    if (transitLegs.length === 0) continue;
    const endpoints = transitLegs.map((leg) =>
      getLegEndpoints(leg, routeList, stopList)
    );

    const matched = groups.find((entry) => {
      if (entry.endpoints.length !== endpoints.length) return false;
      return endpoints.every((ep, idx) => {
        const ref = entry.endpoints[idx];
        if (ref.mode !== ep.mode) return false;
        return (
          areStopsSameSide(
            ref.boardId,
            ref.boardLoc,
            ref.boardBearing,
            ep.boardId,
            ep.boardLoc,
            ep.boardBearing,
            stopMap
          ) &&
          areStopsSameSide(
            ref.alightId,
            ref.alightLoc,
            ref.alightBearing,
            ep.alightId,
            ep.alightLoc,
            ep.alightBearing,
            stopMap
          )
        );
      });
    });

    if (!matched) {
      groups.push({
        endpoints,
        group: {
          key: getItineraryStopSignature(it, routeList),
          primary: it,
          items: [it],
          legOptions: transitLegs.map((leg) => [leg]),
        },
      });
      continue;
    }

    matched.group.items.push(it);
    transitLegs.forEach((leg, idx) => {
      const list = matched.group.legOptions[idx];
      if (!list) {
        matched.group.legOptions[idx] = [leg];
        return;
      }
      if (
        !list.some(
          (existing) => existing.route === leg.route && existing.co === leg.co
        )
      ) {
        list.push(leg);
      }
    });
  }

  return groups.map((entry) => entry.group);
};

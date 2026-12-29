import type { Company, Location, StopListEntry, StopMap } from "hk-bus-eta";

export type SearchSortBy = "best" | "fastest" | "transfers" | "walk";
export type SearchModeFilter = "bus" | "mtr" | "gmb" | "lightRail" | "ferry";
export type LeaveTimeMode = "now" | "leave" | "arrive";

export interface LeaveTime {
  mode: LeaveTimeMode;
  /** "YYYY-MM-DD" string */
  date: string;
  /** 24h "HH:mm" string */
  time: string;
}

export const LONG_WAIT_WARN_MIN = 30;

const SAME_STOP_TRANSFER_MAX_METERS = 50;

/**
 * Mode-aware transfer penalty (perceived minutes). Paid-area MTR→MTR
 * interchanges are fast, frequent, climate-controlled, and single-fare,
 * so a 3-leg MTR route ranks well above a 3-leg bus route and can outrank
 * a slower or less convenient 2-leg bus route.
 *
 * Non-rail transfers use two tiers:
 * - Same-stop / cross-platform interchange (<= 50 m walk, e.g. BBI): +4
 * - Walked transfer (> 50 m): +6
 */
const getTransferPenalty = (
  transfers: number,
  legs?: Array<{ type: string; co?: Company; distanceMeters?: number }>
): number => {
  if (!legs || legs.length === 0) return transfers * 6;
  const transitIndices: number[] = [];
  for (let i = 0; i < legs.length; i++) {
    if (legs[i].type === "transit" && legs[i].co) {
      transitIndices.push(i);
    }
  }
  if (transitIndices.length <= 1) return 0;
  let penalty = 0;
  for (let i = 0; i < transitIndices.length - 1; i++) {
    const idxA = transitIndices[i];
    const idxB = transitIndices[i + 1];
    const a = legs[idxA].co;
    const b = legs[idxB].co;
    if (a === "mtr" && b === "mtr") {
      penalty += 2.5;
    } else if (
      (a === "mtr" && b === "lightRail") ||
      (a === "lightRail" && b === "mtr")
    ) {
      penalty += 6;
    } else if (a === "lightRail" && b === "lightRail") {
      penalty += 5;
    } else {
      let xferWalkMeters = 0;
      for (let k = idxA + 1; k < idxB; k++) {
        if (
          legs[k].type === "walk" &&
          typeof legs[k].distanceMeters === "number"
        ) {
          xferWalkMeters += legs[k].distanceMeters!;
        }
      }
      penalty += xferWalkMeters <= SAME_STOP_TRANSFER_MAX_METERS ? 4 : 6;
    }
  }
  return penalty;
};

const DIRECT_WALK_BONUS_CAP_MIN = 4;

/**
 * Generalized cost (perceived minutes) modeled after Google Maps "Best"
 * transit ranking: balances total travel time against mode-aware transfer
 * hassle, extra walking effort, and fare differences. Lower is better.
 *
 * Direct walk-only itineraries get a capped reverse walk penalty (bonus) so
 * short walks outrank taking transit just to save a minute or two, without
 * letting long walks (e.g. 2.5 km) beat much faster transit routes.
 */
export const getBestRouteScore = (
  totalMin: number,
  transfers: number,
  totalWalkMeters: number,
  fare: number | null,
  legs?: Array<{ type: string; co?: Company; distanceMeters?: number }>
): number => {
  const isWalkOnly = Boolean(
    legs && legs.length > 0 && legs.every((l) => l.type === "walk")
  );
  const transferPenalty = getTransferPenalty(transfers, legs);
  const walkPenalty = isWalkOnly
    ? -Math.min(DIRECT_WALK_BONUS_CAP_MIN, totalWalkMeters / 150)
    : totalWalkMeters / 150;
  const farePenalty =
    fare !== null && Number.isFinite(fare) ? Math.min(fare, 80) * 0.15 : 0;
  return totalMin + transferPenalty + walkPenalty + farePenalty;
};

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

export const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Shift an instant so its UTC fields (`getUTC*`) represent Hong Kong Time
 * (UTC+8, no DST), independent of the user's device timezone.
 */
export const toHktDate = (date: Date): Date =>
  new Date(date.getTime() + HKT_OFFSET_MS);

/** Construct an instant from Hong Kong Time (UTC+8) calendar/clock parts. */
export const fromHktParts = (
  year: number,
  month1Based: number,
  day: number,
  hour: number = 0,
  minute: number = 0
): Date =>
  new Date(
    Date.UTC(year, month1Based - 1, day, hour, minute, 0, 0) - HKT_OFFSET_MS
  );

export const formatIsoDate = (date: Date): string => {
  const hkt = toHktDate(date);
  return `${hkt.getUTCFullYear()}-${String(hkt.getUTCMonth() + 1).padStart(
    2,
    "0"
  )}-${String(hkt.getUTCDate()).padStart(2, "0")}`;
};

export const formatClockTime = (date: Date): string => {
  const hkt = toHktDate(date);
  return `${String(hkt.getUTCHours()).padStart(2, "0")}:${String(
    hkt.getUTCMinutes()
  ).padStart(2, "0")}`;
};

/** Compare two timestamps at displayed minute granularity (matching formatClockTime). */
export const isBeforeMinute = (etaMs: number, targetMs: number): boolean =>
  Math.floor(etaMs / 60000) < Math.floor(targetMs / 60000);

/**
 * Returns true during typical MTR overnight engineering hours (01:00–05:29 HKT)
 * so non-live searches do not suggest trains when the railway is closed.
 */
export const isMtrOffHours = (ms: number): boolean => {
  const hkt = toHktDate(new Date(ms));
  const minOfDay = hkt.getUTCHours() * 60 + hkt.getUTCMinutes();
  return minOfDay >= 60 && minOfDay < 330;
};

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
  return fromHktParts(yy, mo, dd, hh, mm);
};

export const ETA_FETCH_HORIZON_MS = 90 * 60 * 1000;
export const ETA_FETCH_PAST_GRACE_MS = 30 * 60 * 1000;
export const ETA_EXACT_TIME_THRESHOLD_MIN = 30;

export const isNearEnoughForLiveEta = (
  leaveMode: LeaveTimeMode,
  departMs: number,
  nowMs: number = Date.now()
): boolean => {
  if (leaveMode === "now") return true;
  const diffMs = departMs - nowMs;
  return diffMs >= -ETA_FETCH_PAST_GRACE_MS && diffMs <= ETA_FETCH_HORIZON_MS;
};

export const isLastBusPassedRemark = (text: string): boolean =>
  /最後班次|尾班車|末班車|尾班列車|末班列車|final (?:bus|train)|last (?:bus|train)/i.test(
    text
  );

export const isSameNightWindow = (
  targetMs: number,
  nowMs: number = Date.now()
): boolean => {
  const diffMs = targetMs - nowMs;
  if (diffMs < -ETA_FETCH_PAST_GRACE_MS || diffMs > ETA_FETCH_HORIZON_MS) {
    return false;
  }
  const nowHktDate = toHktDate(new Date(nowMs));
  const targetHktDate = toHktDate(new Date(targetMs));
  const nowMinOfDay =
    nowHktDate.getUTCHours() * 60 + nowHktDate.getUTCMinutes();
  const targetMinOfDay =
    targetHktDate.getUTCHours() * 60 + targetHktDate.getUTCMinutes();
  // Don't let tonight's late-night "last bus/train passed" or MTR pre-05:30
  // closed response affect morning 05:30+ service.
  if (targetMs > nowMs && nowMinOfDay < 330 && targetMinOfDay >= 330)
    return false;
  return true;
};

export const isEffectiveNowMode = (
  leaveMode: LeaveTimeMode,
  departMs: number,
  nowMs: number = Date.now()
): boolean => leaveMode === "now" || isSameNightWindow(departMs, nowMs);

export const shouldUseExactEtaFormat = (
  leaveMode: LeaveTimeMode,
  departMs: number,
  nowMs: number = Date.now()
): boolean => {
  if (leaveMode === "now") return false;
  return departMs - nowMs >= ETA_EXACT_TIME_THRESHOLD_MIN * 60000;
};

export const formatDuration = (
  totalMin: number,
  language: "zh" | "en"
): string => {
  const safeMin = Math.max(0, Math.round(totalMin));
  const days = Math.floor(safeMin / 1440);
  const hours = Math.floor((safeMin % 1440) / 60);
  const mins = safeMin % 60;
  const parts: string[] = [];

  if (language === "zh") {
    if (days > 0) parts.push(`${days} 日`);
    if (hours > 0) parts.push(`${hours} 小時`);
    if (mins > 0 || parts.length === 0) parts.push(`${mins} 分鐘`);
    return parts.join(" ");
  }

  if (days > 0) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hr" : "hrs"}`);
  if (mins > 0 || parts.length === 0) parts.push(`${mins} min`);
  return parts.join(" ");
};

export const formatEtaDisplay = (
  etaMs: number,
  nowMs: number,
  t: (key: string) => string,
  useExact: boolean = false,
  language?: "zh" | "en"
): string => {
  if (useExact) {
    return formatClockTime(new Date(etaMs));
  }
  const diffMin = Math.round((etaMs - nowMs) / 60000);
  if (diffMin < 1) {
    return t("即將抵達");
  }
  if (language) {
    return formatDuration(diffMin, language);
  }
  return `${diffMin} ${t("分鐘")}`;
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
  isMtrTransfer?: boolean;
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
  const rounded = Math.round(fare * 10) / 10;
  return `$${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}`;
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
  mode: SearchModeFilter | "ael";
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

  const baseMode = getModeCategory(leg.co);
  return {
    mode:
      leg.co === "mtr" && leg.route.toUpperCase() === "AEL" ? "ael" : baseMode,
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

export const MAX_GROUP_RIDE_DIFF_MIN = 5;

export const groupItineraries = (
  itineraries: SearchItinerary[],
  routeList: Record<string, { stops: Record<string, string[]> }>,
  stopList: Record<string, StopListEntry> = {},
  stopMap: StopMap = {}
): ItineraryGroup[] => {
  const groups: Array<{
    group: ItineraryGroup;
    endpoints: LegEndpointMeta[];
    primaryLegs: SearchTransitLeg[];
  }> = [];

  for (const it of itineraries) {
    const transitLegs = it.legs.filter(
      (l): l is SearchTransitLeg => l.type === "transit"
    );
    if (transitLegs.length === 0) {
      groups.push({
        endpoints: [],
        primaryLegs: [],
        group: {
          key: it.id,
          primary: it,
          items: [it],
          legOptions: [],
        },
      });
      continue;
    }
    const endpoints = transitLegs.map((leg) =>
      getLegEndpoints(leg, routeList, stopList)
    );

    const matched = groups.find((entry) => {
      if (entry.endpoints.length !== endpoints.length) return false;
      return endpoints.every((ep, idx) => {
        const ref = entry.endpoints[idx];
        if (ref.mode !== ep.mode) return false;
        const candRide = transitLegs[idx].estRideMin;
        const existingLegs = entry.group.legOptions[idx] ?? [
          entry.primaryLegs[idx],
        ];
        if (
          !Number.isFinite(candRide) ||
          existingLegs.some(
            (ex) =>
              !Number.isFinite(ex.estRideMin) ||
              Math.abs(ex.estRideMin - candRide) >= MAX_GROUP_RIDE_DIFF_MIN
          )
        ) {
          return false;
        }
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
        primaryLegs: transitLegs,
        group: {
          key: it.id,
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

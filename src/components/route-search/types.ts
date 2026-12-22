import type { Company, Location } from "hk-bus-eta";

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
    parts.push(`${onStopId}->${offStopId}`);
  }
  return parts.join("|");
};

export const groupItineraries = (
  itineraries: SearchItinerary[],
  routeList: Record<string, { stops: Record<string, string[]> }>
): ItineraryGroup[] => {
  const map = new Map<string, ItineraryGroup>();
  for (const it of itineraries) {
    const key = getItineraryStopSignature(it, routeList);
    if (!key) continue;
    let group = map.get(key);
    const transitLegs = it.legs.filter(
      (l): l is SearchTransitLeg => l.type === "transit"
    );
    if (!group) {
      group = {
        key,
        primary: it,
        items: [it],
        legOptions: transitLegs.map((leg) => [leg]),
      };
      map.set(key, group);
      continue;
    }
    group.items.push(it);
    transitLegs.forEach((leg, idx) => {
      if (!group!.legOptions[idx]) {
        group!.legOptions[idx] = [leg];
        return;
      }
      const exists = group!.legOptions[idx].some(
        (existing) => existing.route === leg.route && existing.co === leg.co
      );
      if (!exists) {
        group!.legOptions[idx].push(leg);
      }
    });
  }
  return Array.from(map.values());
};

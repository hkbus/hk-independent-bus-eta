import proj4 from "proj4";
import type { Location } from "hk-bus-eta";
import { formatDisplayName } from "./types";

const EPSG_2326 =
  "+proj=tmerc +lat_0=22.31213333333334 +lon_0=114.1785555555556 +k=1 +x_0=836694.05 +y_0=819069.8 +ellps=intl +towgs84=-162.619,-276.959,-161.764,0.067753,-2.24365,-1.15883,-1.09425 +units=m +no_defs";
const EPSG_4326 = "+proj=longlat +ellps=WGS84 +datum=WGS84 +no_defs";

export interface GeocodedPlace {
  title: string;
  subtitle: string;
  location: Location;
  source: "landsd" | "als";
  sourceScore: number;
}

interface GeoAddrData {
  x: number;
  y: number;
  addressZH?: string;
  addressEN?: string;
  nameZH?: string;
  nameEN?: string;
}

interface AlsPremisesBlock {
  BuildingName?: string;
  EngEstate?: { EstateName?: string };
  ChiEstate?: { EstateName?: string };
  EngStreet?: { StreetName?: string; BuildingNoFrom?: string };
  ChiStreet?: { StreetName?: string; BuildingNoFrom?: string };
  EngDistrict?: { DcDistrict?: string };
  ChiDistrict?: { DcDistrict?: string };
  Region?: string;
}

interface AlsSuggestedAddress {
  Address?: {
    PremisesAddress?: {
      EngPremisesAddress?: AlsPremisesBlock;
      ChiPremisesAddress?: AlsPremisesBlock;
      GeospatialInformation?: {
        Latitude?: string;
        Longitude?: string;
      };
    };
  };
  ValidationInformation?: {
    Score?: number;
  };
}

interface AlsResponse {
  SuggestedAddress?: AlsSuggestedAddress[];
}

interface IdentifyAddressInfo {
  ename?: string;
  cname?: string;
  eaddress?: string | null;
  caddress?: string | null;
  addressType?: string;
  facility?: Array<{
    addressInfo?: Array<{
      ename?: string;
      cname?: string;
      eaddress?: string | null;
      caddress?: string | null;
    }>;
  }>;
}

interface IdentifyResponse {
  results?: Array<{
    type?: string;
    addressInfo?: IdentifyAddressInfo[];
  }>;
}

export const haversineDistanceMeters = (a: Location, b: Location): number => {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const p1 = toRad(a.lat);
  const p2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

export const formatDistance = (meters: number): string => {
  if (!Number.isFinite(meters) || meters < 0) return "";
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  const km = meters / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
};

const titleCaseIfAllCaps = (text: string): string => {
  const trimmed = text.trim();
  if (!trimmed) return "";
  // Reuse project formatter for consistent display casing
  return formatDisplayName(trimmed);
};

const formatAlsBlock = (
  block: AlsPremisesBlock | undefined,
  lang: "zh" | "en"
): { title: string; subtitle: string } => {
  if (!block) return { title: "", subtitle: "" };
  const estate =
    lang === "zh"
      ? block.ChiEstate?.EstateName?.trim()
      : block.EngEstate?.EstateName?.trim();
  const building = block.BuildingName?.trim();
  const streetName =
    lang === "zh"
      ? block.ChiStreet?.StreetName?.trim()
      : block.EngStreet?.StreetName?.trim();
  const streetNo =
    lang === "zh"
      ? block.ChiStreet?.BuildingNoFrom?.trim()
      : block.EngStreet?.BuildingNoFrom?.trim();
  const district =
    lang === "zh"
      ? block.ChiDistrict?.DcDistrict?.trim()
      : block.EngDistrict?.DcDistrict?.trim();

  const streetPart = streetName
    ? lang === "zh"
      ? `${streetName}${streetNo ? `${streetNo}號` : ""}`
      : `${streetNo ? `${streetNo} ` : ""}${streetName}`
    : "";

  const rawTitle =
    estate && building
      ? lang === "zh"
        ? `${estate}${building}`
        : `${estate} ${building}`
      : estate || building || streetPart || "";

  const subtitleParts: string[] = [];
  if (streetPart && streetPart !== rawTitle) subtitleParts.push(streetPart);
  if (district) {
    subtitleParts.push(
      lang === "en" ? district.replace(/\s*DISTRICT$/i, "") : district
    );
  }

  return {
    title: titleCaseIfAllCaps(rawTitle),
    subtitle: titleCaseIfAllCaps(subtitleParts.join(lang === "zh" ? " · " : ", ")),
  };
};

const fetchLandsDPlaces = async (
  query: string,
  lang: "zh" | "en",
  options: RequestInit
): Promise<GeocodedPlace[]> => {
  const res = await fetch(
    `https://www.map.gov.hk/gs/api/v1.0.0/locationSearch?q=${encodeURIComponent(
      query
    )}`,
    options
  );
  if (!res.ok) return [];
  const data: GeoAddrData[] = await res.json();
  if (!Array.isArray(data)) return [];

  const results: GeocodedPlace[] = [];
  for (const sug of data) {
    if (!Number.isFinite(sug?.x) || !Number.isFinite(sug?.y)) continue;
    const [lng, lat] = proj4(EPSG_2326, EPSG_4326, [sug.x, sug.y]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const name = (lang === "zh" ? sug.nameZH : sug.nameEN)?.trim() ?? "";
    const addr = (lang === "zh" ? sug.addressZH : sug.addressEN)?.trim() ?? "";
    const title = titleCaseIfAllCaps(name || addr);
    const subtitle = name && addr && addr !== name ? titleCaseIfAllCaps(addr) : "";
    if (!title) continue;
    results.push({
      title,
      subtitle,
      location: { lat, lng },
      source: "landsd",
      sourceScore: 60,
    });
  }
  return results;
};

const fetchAlsPlaces = async (
  query: string,
  lang: "zh" | "en",
  options: RequestInit
): Promise<GeocodedPlace[]> => {
  const res = await fetch(
    `https://www.als.gov.hk/lookup?q=${encodeURIComponent(query)}&n=8`,
    {
      ...options,
      headers: {
        Accept: "application/json",
      },
    }
  );
  if (!res.ok) return [];
  const data: AlsResponse = await res.json();
  const list = data?.SuggestedAddress;
  if (!Array.isArray(list)) return [];

  const results: GeocodedPlace[] = [];
  for (const item of list) {
    const prem = item?.Address?.PremisesAddress;
    const geo = prem?.GeospatialInformation;
    const lat = Number(geo?.Latitude);
    const lng = Number(geo?.Longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const block =
      lang === "zh" ? prem?.ChiPremisesAddress : prem?.EngPremisesAddress;
    const { title, subtitle } = formatAlsBlock(block, lang);
    if (!title) continue;
    const score = Number(item?.ValidationInformation?.Score ?? 50);
    results.push({
      title,
      subtitle,
      location: { lat, lng },
      source: "als",
      sourceScore: Number.isFinite(score) ? score : 50,
    });
  }
  return results;
};

/**
 * Searches HK Government open-data endpoints (LandsD Location Search +
 * DPO Address Lookup Service) in parallel and deduplicates near-identical entries.
 */
export const searchPlaces = async (
  query: string,
  lang: "zh" | "en",
  options: RequestInit = {}
): Promise<GeocodedPlace[]> => {
  const trimmed = query.trim();
  if (!trimmed || typeof navigator === "undefined" || !navigator.onLine) {
    return [];
  }

  const [landsdRes, alsRes] = await Promise.allSettled([
    fetchLandsDPlaces(trimmed, lang, options),
    fetchAlsPlaces(trimmed, lang, options),
  ]);

  const combined: GeocodedPlace[] = [];
  if (landsdRes.status === "fulfilled") combined.push(...landsdRes.value);
  if (alsRes.status === "fulfilled") combined.push(...alsRes.value);

  const deduped: GeocodedPlace[] = [];
  for (const item of combined) {
    const normTitle = item.title.toLowerCase();
    const dupIdx = deduped.findIndex((existing) => {
      const sameTitle = existing.title.toLowerCase() === normTitle;
      const dist = haversineDistanceMeters(existing.location, item.location);
      return (sameTitle && dist < 120) || (dist < 25 && sameTitle);
    });
    if (dupIdx === -1) {
      deduped.push(item);
    } else if (!deduped[dupIdx].subtitle && item.subtitle) {
      deduped[dupIdx] = item;
    }
  }
  return deduped;
};

/**
 * Scores a candidate suggestion purely by text match quality, multi-token
 * relevance, title conciseness, and source relevance (distance is NOT used
 * for ranking — only displayed as reference info on each row).
 */
export const scorePlaceMatch = (
  title: string,
  subtitle: string,
  query: string,
  baseBoost: number = 0
): number => {
  const q = query.trim().toLowerCase();
  const t = title.trim().toLowerCase();
  const s = subtitle.trim().toLowerCase();
  const combined = `${t} ${s}`;
  let score = baseBoost;

  if (q) {
    const tokens = q.split(/\s+/).filter(Boolean);
    const normalizedT = t
      .replace(/\s*\(.*?\)\s*/g, " ")
      .replace(/\s+station$/i, "")
      .replace(/站$/, "")
      .trim();

    if (t === q) {
      score += 200;
    } else if (normalizedT === q) {
      score += 170;
    } else if (t.startsWith(q)) {
      score += 110;
    } else if (
      t.includes(` ${q}`) ||
      t.includes(`-${q}`) ||
      t.includes(`(${q}`) ||
      t.includes(`,${q}`)
    ) {
      score += 75;
    } else if (t.includes(q)) {
      score += 55;
    } else if (
      tokens.length > 1 &&
      tokens.every((tok) => t.includes(tok))
    ) {
      score += 65;
    } else if (
      tokens.length > 1 &&
      tokens.every((tok) => combined.includes(tok))
    ) {
      score += 35;
    } else if (s.startsWith(q)) {
      score += 25;
    } else if (s.includes(q)) {
      score += 12;
    }

    // Prefer concise landmark/place titles over long compound building/block strings
    const excess = Math.max(0, t.length - q.length);
    score -= Math.min(28, excess * 0.5);
  }

  return score;
};

export interface ReverseGeocodeResult {
  title: string;
  subtitle: string;
}

/**
 * Reverse-geocodes a WGS84 coordinate using LandsD/CSDI's open Identify API.
 * Falls back to formatted coordinates when no building/place is at that point.
 */
export const reverseGeocode = async (
  location: Location,
  lang: "zh" | "en",
  options: RequestInit = {}
): Promise<ReverseGeocodeResult> => {
  const coordFallback: ReverseGeocodeResult = {
    title: `${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}`,
    subtitle: "",
  };
  if (typeof navigator === "undefined" || !navigator.onLine) {
    return coordFallback;
  }

  try {
    const [x, y] = proj4(EPSG_4326, EPSG_2326, [location.lng, location.lat]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return coordFallback;
    const res = await fetch(
      `https://www.map.gov.hk/gs/api/v1.0.0/identify?x=${Math.round(x)}&y=${Math.round(y)}&lang=${lang}`,
      options
    );
    if (!res.ok) return coordFallback;
    const data: IdentifyResponse = await res.json();
    const firstAddr = data?.results?.find((r) => r.type === "ADDRESS")
      ?.addressInfo?.[0];
    if (!firstAddr) return coordFallback;
    const rawName = (lang === "zh" ? firstAddr.cname : firstAddr.ename) ?? "";
    const rawAddr =
      (lang === "zh" ? firstAddr.caddress : firstAddr.eaddress) ?? "";
    const title = titleCaseIfAllCaps(rawName || rawAddr);
    const subtitle =
      rawName && rawAddr && rawAddr !== rawName
        ? titleCaseIfAllCaps(rawAddr)
        : "";
    return title ? { title, subtitle } : coordFallback;
  } catch {
    return coordFallback;
  }
};

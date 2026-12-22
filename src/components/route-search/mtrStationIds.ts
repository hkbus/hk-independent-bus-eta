// Station numeric IDs for linking out to the official MTR Journey Planner.
// Fetched at runtime from https://data.hkbus.app/stationIds.mtr.json
// (published by hkbus/hk-bus-crawling from HK Gov Open Data
// https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv).
// No service hours or timetable data is stored here.

const MTR_STATION_IDS_URL = "https://data.hkbus.app/stationIds.mtr.json";

type MtrStationIdMap = Record<string, Record<string, string>>;

let cachedStationIds: MtrStationIdMap | null = null;
let inFlightFetch: Promise<MtrStationIdMap | null> | null = null;

export const preloadMtrStationIds = (): Promise<MtrStationIdMap | null> => {
  if (cachedStationIds) return Promise.resolve(cachedStationIds);
  if (inFlightFetch) return inFlightFetch;
  inFlightFetch = fetch(MTR_STATION_IDS_URL)
    .then((r) => (r.ok ? (r.json() as Promise<MtrStationIdMap>) : null))
    .then((data) => {
      if (data && typeof data === "object") {
        cachedStationIds = data;
        return data;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inFlightFetch = null;
    });
  return inFlightFetch;
};

const resolveMtrStationId = (lineCode: string, stopCode: string): string => {
  const line = lineCode.toUpperCase();
  const stop = stopCode.toUpperCase();
  return cachedStationIds?.[line]?.[stop] ?? "";
};

export const getMtrJourneyPlannerUrl = (
  lineCode: string,
  fromStopCode: string,
  toStopCode: string,
  fromName: string,
  toName: string,
  language: "zh" | "en"
): string => {
  const jpLang = language === "zh" ? "ch" : "en";
  const base = `https://www.mtr.com.hk/${jpLang}/customer/jp/index.php`;
  const oValue = resolveMtrStationId(lineCode, fromStopCode);
  const dValue = resolveMtrStationId(lineCode, toStopCode);
  if (!oValue || !dValue) return base;
  const params = new URLSearchParams({
    oLabel: fromName,
    oType: "HRStation",
    oValue,
    dLabel: toName,
    dType: "HRStation",
    dValue,
  });
  return `${base}?${params.toString()}`;
};

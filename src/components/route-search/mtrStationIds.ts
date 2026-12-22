// Station numeric IDs for linking out to the official MTR Journey Planner.
// Source: HK Gov Open Data (data.gov.hk)
// https://opendata.mtr.com.hk/data/mtr_lines_and_stations.csv
// No service hours or timetable data is stored here.

const MTR_STATION_IDS: Record<string, string> = {
  AWE: "56",
  AIR: "47",
  TSY: "46",
  KOW: "45",
  HOK: "44",
  SUN: "54",
  DIS: "55",
  LOW: "76",
  SHS: "75",
  FAN: "74",
  TWO: "73",
  TAP: "72",
  UNI: "71",
  FOT: "69",
  SHT: "68",
  TAW: "67",
  KOT: "8",
  MKK: "65",
  HUH: "64",
  EXC: "94",
  ADM: "2",
  LMC: "78",
  CHW: "37",
  HFC: "36",
  SKW: "35",
  SWH: "34",
  TAK: "33",
  QUB: "32",
  NOP: "31",
  FOH: "30",
  TIH: "29",
  CAB: "28",
  WAC: "27",
  CEN: "1",
  SHW: "26",
  SYP: "81",
  HKU: "82",
  KET: "83",
  TIK: "49",
  YAT: "48",
  LAT: "38",
  KWT: "15",
  NTK: "14",
  KOB: "13",
  CHH: "12",
  DIH: "11",
  WTS: "10",
  LOF: "9",
  SKM: "7",
  PRE: "16",
  MOK: "6",
  YMT: "5",
  HOM: "84",
  WHA: "85",
  WKS: "103",
  MOS: "102",
  HEO: "101",
  TSH: "100",
  SHM: "99",
  CIO: "98",
  STW: "97",
  CKT: "96",
  HIK: "90",
  KAT: "91",
  SUW: "92",
  TKW: "93",
  ETS: "80",
  AUS: "111",
  NAC: "53",
  MEF: "20",
  TWW: "114",
  KSR: "115",
  YUL: "116",
  LOP: "117",
  TIS: "118",
  SIH: "119",
  TUM: "120",
  TUC: "43",
  LAK: "21",
  OLY: "41",
  POA: "52",
  HAH: "51",
  TKO: "50",
  LHP: "57",
  TSW: "25",
  TWH: "24",
  KWH: "23",
  KWF: "22",
  LCK: "19",
  CSW: "18",
  SSP: "17",
  JOR: "4",
  TST: "3",
  OCP: "86",
  WCH: "87",
  LET: "88",
  SOH: "89",
};

const MTR_LINE_STATION_OVERRIDES: Record<string, string> = {
  "TCL:TSY": "42",
  "TCL:KOW": "40",
  "TCL:HOK": "39",
};

const resolveMtrStationId = (lineCode: string, stopCode: string): string => {
  const line = lineCode.toUpperCase();
  const stop = stopCode.toUpperCase();
  return (
    MTR_LINE_STATION_OVERRIDES[`${line}:${stop}`] ?? MTR_STATION_IDS[stop] ?? ""
  );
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

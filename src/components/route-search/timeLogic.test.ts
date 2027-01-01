import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { isRouteAvaliable } from "../../timetable";
import { computeItinerarySchedule, sortLegAlternativesByEta } from "./schedule";
import {
  formatFare,
  fromHktParts,
  getBestRouteScore,
  groupItineraries,
  isMtrOffHours,
  isSameNightWindow,
  type SearchItinerary,
} from "./types";
import {
  buildRouteAlignment,
  buildRouteCandidatePaths,
  snapStopSequenceToAlignment,
} from "../../routeAlignment";

/**
 * Extract the pure operating-window helpers directly from public/search-worker.js
 * so regression tests exercise the exact worker implementation.
 */
const loadWorkerOperatingHelpers = () => {
  const workerPath = path.resolve(process.cwd(), "public/search-worker.js");
  const src = fs.readFileSync(workerPath, "utf8");
  const wtsMatch = src.match(/const getWeeklyTimestamp =[\s\S]*?;\n/);
  const compileMatch = src.match(/const compileFreqWindows =[\s\S]*?\n\};\n/);
  const opMatch = src.match(/const isOperatingCompiled =[\s\S]*?\n\};\n/);
  assert.ok(wtsMatch && compileMatch && opMatch, "worker helpers not found");

  const context: Record<string, unknown> = {};
  vm.createContext(context);
  vm.runInContext(
    `${wtsMatch[0]}\n${compileMatch[0]}\n${opMatch[0]}\nthis.exports = { getWeeklyTimestamp, compileFreqWindows, isOperatingCompiled };`,
    context
  );
  return context.exports as {
    getWeeklyTimestamp: (day: number, hhmm: string) => number;
    compileFreqWindows: (
      freq: Record<string, Record<string, [string, string] | null>>,
      serviceDayMap: Record<string, string[]>
    ) => Int32Array | null;
    isOperatingCompiled: (
      windows: Int32Array | null,
      target: number,
      rideEndPadMin?: number
    ) => boolean;
  };
};

describe("route-search time logic", () => {
  it("keeps last bus en route at mid-route stops in worker and page checks", () => {
    const { getWeeklyTimestamp, compileFreqWindows, isOperatingCompiled } =
      loadWorkerOperatingHelpers();

    // Daily route departing terminus 06:00–00:00 (24:00), ~55 min full ride
    const serviceDayMap: Record<
      string,
      [
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
      ]
    > = {
      "1": ["1", "1", "1", "1", "1", "1", "1"],
    };
    const freq = {
      "1": {
        "0600": ["2400", "900"] as [string, string],
      },
    };
    const windows = compileFreqWindows(freq, serviceDayMap);
    // Searching on Monday 00:41 HKT (Sunday's last 00:00/24:00 trip is still en route)
    const target0041 = getWeeklyTimestamp(1, "0041");

    // Without rideEndPadMin, 00:41 is past 24:00 + 30m and would be dropped
    assert.equal(isOperatingCompiled(windows, target0041, 0), false);
    // With fullRideMin = 55, the en-route last bus is retained
    assert.equal(isOperatingCompiled(windows, target0041, 55), true);

    // Page check subtracts stopOffsetMin (46m to mid-route stop) before calling isRouteAvaliable
    const searchAt0041 = fromHktParts(2026, 12, 28, 0, 41); // Monday 00:41 HKT
    const shiftedToTerminus = new Date(searchAt0041.getTime() - 46 * 60000); // Sunday 23:55 HKT
    assert.equal(
      isRouteAvaliable("107", freq, false, serviceDayMap, shiftedToTerminus),
      true
    );
  });

  it("treats same-minute ETA as catchable in computeItinerarySchedule", () => {
    // Arriving at stop at 14:05:40 HKT; buses at 14:05:00 and 14:20:00 HKT
    const arriveMs = fromHktParts(2026, 12, 27, 14, 5).getTime() + 40_000;
    const bus1405 = fromHktParts(2026, 12, 27, 14, 5).getTime();
    const bus1420 = fromHktParts(2026, 12, 27, 14, 20).getTime();

    const itinerary: SearchItinerary = {
      id: "it-same-min",
      transfers: 0,
      totalWalkMeters: 0,
      estTotalMin: 10,
      totalFare: 5,
      legs: [
        {
          type: "transit",
          key: "leg-0",
          routeId: "1+1+A+B",
          co: "kmb",
          route: "1",
          on: 0,
          off: 2,
          stopIds: ["S0", "S1", "S2"],
          stopCount: 2,
          estRideMin: 10,
          fare: 5,
        },
      ],
    };

    const result = computeItinerarySchedule({
      itinerary,
      routeList: {},
      stopList: {},
      holidays: [],
      serviceDayMap: {},
      leaveTimeMode: "leave",
      departAnchorMs: arriveMs,
      displayTotalMin: 10,
      canFetchEta: true,
      legEtaKeys: [{ key: "1+1+A+B/0", label: "1", legIdx: 0 }],
      scheduleEtaResults: {
        "1+1+A+B/0": { etaMsList: [bus1405, bus1420] },
      },
    });

    // Must catch the 14:05 bus (10 min ride with no trailing walk, wait 0),
    // NOT miss it and jump to 14:20 (~25 min).
    assert.equal(result.maxWaitMin, 0);
    assert.equal(result.effectiveTotalMin, 10);
    assert.equal(result.scheduleStartMs, arriveMs);
    assert.equal(result.scheduleEndMs, arriveMs + 10 * 60_000);
  });

  it("identifies MTR overnight off-hours accurately in HKT", () => {
    assert.equal(
      isMtrOffHours(fromHktParts(2026, 12, 27, 0, 59).getTime()),
      false
    );
    assert.equal(
      isMtrOffHours(fromHktParts(2026, 12, 27, 1, 0).getTime()),
      true
    );
    assert.equal(
      isMtrOffHours(fromHktParts(2026, 12, 27, 3, 30).getTime()),
      true
    );
    assert.equal(
      isMtrOffHours(fromHktParts(2026, 12, 27, 5, 29).getTime()),
      true
    );
    assert.equal(
      isMtrOffHours(fromHktParts(2026, 12, 27, 5, 30).getTime()),
      false
    );
    assert.equal(
      isMtrOffHours(fromHktParts(2026, 12, 27, 14, 0).getTime()),
      false
    );
  });

  it("reports earliest live ETA and latest boarding deadline for missed arrive-by", () => {
    // Target arrive 13:45 HKT with a 30 min ride -> must board by 13:15
    const targetArriveMs = fromHktParts(2026, 12, 27, 13, 45).getTime();
    const eta1334 = fromHktParts(2026, 12, 27, 13, 34).getTime();
    const eta1346 = fromHktParts(2026, 12, 27, 13, 46).getTime();

    const itinerary: SearchItinerary = {
      id: "it-missed-arrive",
      transfers: 0,
      totalWalkMeters: 0,
      estTotalMin: 30,
      totalFare: 9,
      legs: [
        {
          type: "transit",
          key: "leg-0",
          routeId: "87D+1+A+B",
          co: "kmb",
          route: "87D",
          on: 0,
          off: 5,
          stopIds: ["S0", "S1", "S2", "S3", "S4", "S5"],
          stopCount: 5,
          estRideMin: 30,
          fare: 9,
        },
      ],
    };

    const result = computeItinerarySchedule({
      itinerary,
      routeList: {},
      stopList: {},
      holidays: [],
      serviceDayMap: {},
      leaveTimeMode: "arrive",
      targetArriveMs,
      departAnchorMs: targetArriveMs - 30 * 60_000,
      displayTotalMin: 30,
      canFetchEta: true,
      legEtaKeys: [{ key: "87D+1+A+B/0", label: "87D", legIdx: 0 }],
      scheduleEtaResults: {
        "87D+1+A+B/0": { etaMsList: [eta1334, eta1346] },
      },
    });

    assert.ok(result.missedConnection);
    assert.equal(result.missedConnection.earliestEtaMs, eta1334);
    assert.equal(
      result.missedConnection.latestBoardMs,
      fromHktParts(2026, 12, 27, 13, 15).getTime()
    );
  });

  it("keeps catchable earlier live bus in arrive-by mode (Item 1)", () => {
    // 14:50 search, arrive by 16:00, 5m walk + 30m ride (latestBoard = 15:30)
    // Live buses: 14:58, 15:10, 15:35 -> must pick 15:10 (leave 15:05, arrive 15:40), NOT miss
    const targetArriveMs = fromHktParts(2026, 12, 27, 16, 0).getTime();
    const eta1458 = fromHktParts(2026, 12, 27, 14, 58).getTime();
    const eta1510 = fromHktParts(2026, 12, 27, 15, 10).getTime();
    const eta1535 = fromHktParts(2026, 12, 27, 15, 35).getTime();

    const itinerary: SearchItinerary = {
      id: "it-arrive-catchable",
      transfers: 0,
      totalWalkMeters: 400,
      estTotalMin: 35,
      totalFare: 8,
      legs: [
        {
          type: "walk",
          from: { lat: 22.3, lng: 114.1 },
          to: { lat: 22.303, lng: 114.1 },
          distanceMeters: 400,
          estMin: 5,
        },
        {
          type: "transit",
          key: "leg-0",
          routeId: "10+1+A+B",
          co: "kmb",
          route: "10",
          on: 0,
          off: 5,
          stopIds: ["S0", "S1", "S2", "S3", "S4", "S5"],
          stopCount: 5,
          estRideMin: 30,
          fare: 8,
        },
      ],
    };

    const result = computeItinerarySchedule({
      itinerary,
      routeList: {},
      stopList: {},
      holidays: [],
      serviceDayMap: {},
      leaveTimeMode: "arrive",
      targetArriveMs,
      departAnchorMs: targetArriveMs - 35 * 60_000,
      displayTotalMin: 35,
      canFetchEta: true,
      legEtaKeys: [{ key: "10+1+A+B/0", label: "10", legIdx: 0 }],
      scheduleEtaResults: {
        "10+1+A+B/0": { etaMsList: [eta1458, eta1510, eta1535] },
      },
    });

    assert.equal(result.missedConnection, null);
    assert.equal(
      result.scheduleStartMs,
      fromHktParts(2026, 12, 27, 15, 5).getTime()
    );
    assert.equal(
      result.scheduleEndMs,
      fromHktParts(2026, 12, 27, 15, 40).getTime()
    );
  });

  it("uses timetable in arrive-by mode when latestBoardMs exceeds last live ETA (Item 2)", () => {
    // 14:00 search, arrive by 16:00, 30m ride + 1m alight + 15m final walk -> latestBoard = 15:14
    // Route runs every 10 min from 06:00-23:00; live ETAs only go up to 14:25.
    // Must pick scheduled 15:10 (arrive 15:56), NOT live 14:25.
    const targetArriveMs = fromHktParts(2026, 12, 27, 16, 0).getTime();
    const eta1405 = fromHktParts(2026, 12, 27, 14, 5).getTime();
    const eta1415 = fromHktParts(2026, 12, 27, 14, 15).getTime();
    const eta1425 = fromHktParts(2026, 12, 27, 14, 25).getTime();

    const serviceDayMap: Record<
      string,
      [
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
      ]
    > = {
      "1": ["1", "1", "1", "1", "1", "1", "1"],
    };
    const routeList = {
      "20+1+A+B": {
        route: "20",
        co: ["kmb" as const],
        orig: { zh: "A", en: "A" },
        dest: { zh: "B", en: "B" },
        fares: ["8.0"],
        faresHoliday: ["8.0"],
        freq: {
          "1": {
            "0600": ["2300", "600"] as [string, string],
          },
        },
        jt: "30",
        nlbId: null,
        stops: { kmb: ["S0", "S1", "S2"] },
        bound: { kmb: "O" as const },
        serviceType: "1",
        gtfsId: "20",
        seq: 0,
      },
    } as unknown as Parameters<typeof computeItinerarySchedule>[0]["routeList"];

    const itinerary: SearchItinerary = {
      id: "it-arrive-schedule-fallback",
      transfers: 0,
      totalWalkMeters: 1200,
      estTotalMin: 45,
      totalFare: 8,
      legs: [
        {
          type: "transit",
          key: "leg-0",
          routeId: "20+1+A+B",
          co: "kmb",
          route: "20",
          on: 0,
          off: 2,
          stopIds: ["S0", "S1", "S2"],
          stopCount: 2,
          estRideMin: 30,
          fare: 8,
        },
        {
          type: "walk",
          from: { lat: 22.3, lng: 114.1 },
          to: { lat: 22.31, lng: 114.1 },
          distanceMeters: 1200,
          estMin: 15,
        },
      ],
    };

    const result = computeItinerarySchedule({
      itinerary,
      routeList,
      stopList: {},
      holidays: [],
      serviceDayMap,
      leaveTimeMode: "arrive",
      targetArriveMs,
      departAnchorMs: targetArriveMs - 45 * 60_000,
      displayTotalMin: 45,
      canFetchEta: true,
      legEtaKeys: [{ key: "20+1+A+B/0", label: "20", legIdx: 0 }],
      scheduleEtaResults: {
        "20+1+A+B/0": { etaMsList: [eta1405, eta1415, eta1425] },
      },
    });

    assert.equal(result.missedConnection, null);
    assert.equal(
      result.scheduleStartMs,
      fromHktParts(2026, 12, 27, 15, 10).getTime()
    );
    assert.equal(
      result.scheduleEndMs,
      fromHktParts(2026, 12, 27, 15, 56).getTime()
    );
  });

  it("treats same-minute arrive-by ETA as catchable (#2)", () => {
    // Target arrive 13:45:00, ride 30m -> latestBoardMs = 13:15:00.
    // Live ETA at 13:15:30 must still be catchable (minute granularity).
    const targetArriveMs = fromHktParts(2026, 12, 27, 13, 45).getTime();
    const eta131530 = fromHktParts(2026, 12, 27, 13, 15).getTime() + 30_000;

    const itinerary: SearchItinerary = {
      id: "it-arrive-same-min",
      transfers: 0,
      totalWalkMeters: 0,
      estTotalMin: 30,
      totalFare: 6,
      legs: [
        {
          type: "transit",
          key: "leg-0",
          routeId: "1+1+A+B",
          co: "kmb",
          route: "1",
          on: 0,
          off: 2,
          stopIds: ["S0", "S1", "S2"],
          stopCount: 2,
          estRideMin: 30,
          fare: 6,
        },
      ],
    };

    const result = computeItinerarySchedule({
      itinerary,
      routeList: {},
      stopList: {},
      holidays: [],
      serviceDayMap: {},
      leaveTimeMode: "arrive",
      targetArriveMs,
      departAnchorMs: targetArriveMs - 30 * 60_000,
      displayTotalMin: 30,
      canFetchEta: true,
      legEtaKeys: [{ key: "1+1+A+B/0", label: "1", legIdx: 0 }],
      scheduleEtaResults: {
        "1+1+A+B/0": { etaMsList: [eta131530] },
      },
    });

    assert.equal(result.missedConnection, null);
    assert.equal(result.scheduleStartMs, eta131530);
  });

  it("checks timetable for empty-live sibling in grouped arrive-by leg (#4)", () => {
    // Arrive by 15:50, ride 45m -> latestBoardMs = 15:05.
    // Route A returns [15:15, 15:30] (missed); Route B returns [] (freq every 20m -> 15:00).
    // Must pick Route B's scheduled 15:00 and NOT report missed.
    const targetArriveMs = fromHktParts(2026, 12, 27, 15, 50).getTime();
    const eta1515 = fromHktParts(2026, 12, 27, 15, 15).getTime();
    const eta1530 = fromHktParts(2026, 12, 27, 15, 30).getTime();

    const serviceDayMap: Record<
      string,
      [
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
      ]
    > = {
      "1": ["1", "1", "1", "1", "1", "1", "1"],
    };
    const routeList = {
      "A+1+X+Y": {
        route: "A",
        co: ["kmb" as const],
        orig: { zh: "X", en: "X" },
        dest: { zh: "Y", en: "Y" },
        fares: ["8.0"],
        faresHoliday: ["8.0"],
        freq: null,
        jt: "45",
        nlbId: null,
        stops: { kmb: ["S0", "S1"] },
        bound: { kmb: "O" as const },
        serviceType: "1",
        gtfsId: "A",
        seq: 0,
      },
      "B+1+X+Y": {
        route: "B",
        co: ["kmb" as const],
        orig: { zh: "X", en: "X" },
        dest: { zh: "Y", en: "Y" },
        fares: ["8.0"],
        faresHoliday: ["8.0"],
        freq: {
          "1": {
            "0600": ["2300", "1200"] as [string, string],
          },
        },
        jt: "45",
        nlbId: null,
        stops: { kmb: ["S0", "S1"] },
        bound: { kmb: "O" as const },
        serviceType: "1",
        gtfsId: "B",
        seq: 0,
      },
    } as unknown as Parameters<typeof computeItinerarySchedule>[0]["routeList"];

    const legA = {
      type: "transit" as const,
      key: "leg-A",
      routeId: "A+1+X+Y",
      co: "kmb" as const,
      route: "A",
      on: 0,
      off: 1,
      stopIds: ["S0", "S1"],
      stopCount: 1,
      estRideMin: 45,
      fare: 8,
    };
    const legB = { ...legA, key: "leg-B", routeId: "B+1+X+Y", route: "B" };
    const itinerary: SearchItinerary = {
      id: "it-grouped-empty-live",
      transfers: 0,
      totalWalkMeters: 0,
      estTotalMin: 45,
      totalFare: 8,
      legs: [legA],
    };

    const result = computeItinerarySchedule({
      itinerary,
      legOptions: [[legA, legB]],
      routeList,
      stopList: {},
      holidays: [],
      serviceDayMap,
      leaveTimeMode: "arrive",
      targetArriveMs,
      departAnchorMs: targetArriveMs - 45 * 60_000,
      displayTotalMin: 45,
      canFetchEta: true,
      legEtaKeys: [
        { key: "A+1+X+Y/0", label: "A", legIdx: 0 },
        { key: "B+1+X+Y/0", label: "B", legIdx: 0 },
      ],
      scheduleEtaResults: {
        "A+1+X+Y/0": { etaMsList: [eta1515, eta1530] },
        "B+1+X+Y/0": { etaMsList: [] },
      },
    });

    assert.equal(result.missedConnection, null);
    assert.equal(
      result.scheduleStartMs,
      fromHktParts(2026, 12, 27, 15, 0).getTime()
    );
  });

  it("handles Saturday->Sunday overnight boundary in isRouteAvaliable (#12)", () => {
    // Route operates only Sunday 00:15-05:30; checked on Saturday 23:30 HKT
    const serviceDayMap: Record<
      string,
      [
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
      ]
    > = {
      "1": ["1", "0", "0", "0", "0", "0", "0"],
    };
    const freq = {
      "1": {
        "0015": ["0530", "1800"] as [string, string],
      },
    };
    const sat2330 = fromHktParts(2026, 12, 26, 23, 30);
    assert.equal(
      isRouteAvaliable("N1", freq, false, serviceDayMap, sat2330),
      true
    );
  });

  it("keeps 05:10 -> 06:15 outside same-night live window (#3)", () => {
    const now0510 = fromHktParts(2026, 12, 27, 5, 10).getTime();
    const target0615 = fromHktParts(2026, 12, 27, 6, 15).getTime();
    assert.equal(isSameNightWindow(target0615, now0510), false);
    const now0530 = fromHktParts(2026, 12, 27, 5, 30).getTime();
    assert.equal(isSameNightWindow(target0615, now0530), true);
  });

  it("rounds floating-point fare sums cleanly in formatFare", () => {
    assert.equal(formatFare(5.3 + 4.6 + 0.1), "$10");
    assert.equal(formatFare(9.99), "$10");
    assert.equal(formatFare(10.04), "$10");
    assert.equal(formatFare(10.06), "$10.1");
    assert.equal(formatFare(12.5), "$12.5");
  });

  it("does not merge Airport Express (AEL) with regular MTR (TCL) in groupItineraries", () => {
    const stopList = {
      "MTR-HK": {
        location: { lat: 22.285, lng: 114.158 },
        name: { zh: "香港", en: "Hong Kong" },
      },
      "MTR-TSY": {
        location: { lat: 22.358, lng: 114.107 },
        name: { zh: "青衣", en: "Tsing Yi" },
      },
    } as unknown as Parameters<typeof groupItineraries>[1];
    const makeRail = (
      id: string,
      route: string,
      fare: number
    ): SearchItinerary => ({
      id,
      transfers: 0,
      totalWalkMeters: 0,
      estTotalMin: 15,
      totalFare: fare,
      legs: [
        {
          type: "transit",
          key: `${route}-leg`,
          routeId: `${route}+1+HK+TSY`,
          co: "mtr",
          route,
          on: 0,
          off: 1,
          stopIds: ["MTR-HK", "MTR-TSY"],
          stopCount: 1,
          estRideMin: 15,
          fare,
        },
      ],
    });
    const groups = groupItineraries(
      [makeRail("ael-1", "AEL", 70), makeRail("tcl-1", "TCL", 15)],
      stopList
    );
    assert.equal(groups.length, 2);
  });

  it("splices branch-first MultiLineString parts transitively in buildRouteCandidatePaths", () => {
    // Part 0 is a branch attached mid-way to Part 1 (trunk); Part 2 attaches to Part 0's end
    const geoJson = {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          properties: {},
          geometry: {
            type: "MultiLineString" as const,
            coordinates: [
              // Branch A (mid-trunk to junction)
              [
                [114.105, 22.3],
                [114.105, 22.305],
              ],
              // Trunk (west to east through 114.105)
              [
                [114.1, 22.3],
                [114.105, 22.3],
                [114.11, 22.3],
              ],
              // Sub-branch attached to Branch A's end
              [
                [114.105, 22.305],
                [114.108, 22.308],
              ],
            ] as [number, number][][],
          },
        },
      ],
    };
    const candidates = buildRouteCandidatePaths(geoJson);
    const hasFullPath = candidates.some(
      (p) =>
        p.some((pt) => Math.abs(pt.lng - 114.1) < 1e-6) &&
        p.some((pt) => Math.abs(pt.lng - 114.108) < 1e-6)
    );
    assert.equal(hasFullPath, true);
  });

  it("keeps stop distances monotonic after fallback clamped DP layer", () => {
    const alignment = buildRouteAlignment([
      { lat: 22.3, lng: 114.1 },
      { lat: 22.3, lng: 114.11 }, // ~1030m east
    ]);
    // Stop 0 at ~500m, Stop 1 far off-route near ~100m (triggers fallback clamp),
    // Stop 2 near ~400m (must NOT step backwards past Stop 0's clamped distance floor)
    const snapped = snapStopSequenceToAlignment(
      alignment,
      [
        { lat: 22.3, lng: 114.105 },
        { lat: 22.31, lng: 114.101 },
        { lat: 22.3, lng: 114.104 },
      ],
      { maxOffsetMetres: 100 }
    );
    assert.equal(snapped.length, 3);
    assert.ok(snapped[1].distanceMetres >= snapped[0].distanceMetres - 1e-6);
    assert.ok(snapped[2].distanceMetres >= snapped[1].distanceMetres - 1e-6);
  });

  it("sorts grouped leg alternatives by catchable ETA in forward mode", () => {
    const arriveStopMs = fromHktParts(2026, 12, 27, 16, 10).getTime();
    const makeLeg = (route: string) => ({
      type: "transit" as const,
      key: `leg-${route}`,
      routeId: `${route}+1+A+B`,
      co: "kmb" as const,
      route,
      on: 0,
      off: 2,
      stopIds: ["S0", "S1", "S2"],
      stopCount: 2,
      estRideMin: 15,
      fare: 6,
    });
    const serviceDayMap: Record<
      string,
      [
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
      ]
    > = {
      "1": ["1", "1", "1", "1", "1", "1", "1"],
    };
    const routeList = {
      "SCHED+1+A+B": {
        freq: { "1": { "0600": ["2300", "600"] as [string, string] } },
        stops: { kmb: ["S0", "S1", "S2"] },
      },
    } as unknown as Parameters<typeof sortLegAlternativesByEta>[0]["routeList"];

    const alts = [
      makeLeg("NONE"), // no ETA, no schedule (tier 3)
      makeLeg("MISSED"), // only 16:05 (tier 2)
      makeLeg("SCHED"), // no live ETA, scheduled 16:10 (tier 1)
      makeLeg("LATE"), // catchable 16:20 (tier 0)
      makeLeg("SOON"), // catchable 16:12 (tier 0)
    ];

    const sorted = sortLegAlternativesByEta({
      alternatives: alts,
      leaveTimeMode: "leave",
      targetMs: arriveStopMs,
      routeList,
      stopList: {},
      holidays: [],
      serviceDayMap,
      canFetchEta: true,
      scheduleEtaResults: {
        "MISSED+1+A+B/0": {
          etaMsList: [fromHktParts(2026, 12, 27, 16, 5).getTime()],
        },
        "LATE+1+A+B/0": {
          etaMsList: [fromHktParts(2026, 12, 27, 16, 20).getTime()],
        },
        "SOON+1+A+B/0": {
          etaMsList: [
            fromHktParts(2026, 12, 27, 16, 6).getTime(),
            fromHktParts(2026, 12, 27, 16, 12).getTime(),
          ],
        },
      },
    });

    assert.deepEqual(
      sorted.map((l) => l.route),
      ["SOON", "LATE", "SCHED", "MISSED", "NONE"]
    );
  });

  it("sorts grouped leg alternatives by latest catchable ETA in arrive-by mode", () => {
    const latestBoardMs = fromHktParts(2026, 12, 27, 15, 30).getTime();
    const makeLeg = (route: string) => ({
      type: "transit" as const,
      key: `leg-${route}`,
      routeId: `${route}+1+A+B`,
      co: "kmb" as const,
      route,
      on: 0,
      off: 2,
      stopIds: ["S0", "S1", "S2"],
      stopCount: 2,
      estRideMin: 30,
      fare: 8,
    });
    const itinerary: SearchItinerary = {
      id: "it-sorted-arrive",
      transfers: 0,
      totalWalkMeters: 0,
      estTotalMin: 30,
      totalFare: 8,
      legs: [makeLeg("EARLY")],
    };
    const legEarly = makeLeg("EARLY"); // live 15:10
    const legBest = makeLeg("BEST"); // live 15:28
    const legLate = makeLeg("LATE"); // live 15:35 (missed)

    const result = computeItinerarySchedule({
      itinerary,
      legOptions: [[legEarly, legLate, legBest]],
      routeList: {},
      stopList: {},
      holidays: [],
      serviceDayMap: {},
      leaveTimeMode: "arrive",
      targetArriveMs: fromHktParts(2026, 12, 27, 16, 0).getTime(),
      departAnchorMs: latestBoardMs,
      displayTotalMin: 30,
      canFetchEta: true,
      legEtaKeys: [
        { key: "EARLY+1+A+B/0", label: "EARLY", legIdx: 0 },
        { key: "LATE+1+A+B/0", label: "LATE", legIdx: 0 },
        { key: "BEST+1+A+B/0", label: "BEST", legIdx: 0 },
      ],
      scheduleEtaResults: {
        "EARLY+1+A+B/0": {
          etaMsList: [fromHktParts(2026, 12, 27, 15, 10).getTime()],
        },
        "LATE+1+A+B/0": {
          etaMsList: [fromHktParts(2026, 12, 27, 15, 35).getTime()],
        },
        "BEST+1+A+B/0": {
          etaMsList: [fromHktParts(2026, 12, 27, 15, 28).getTime()],
        },
      },
    });

    assert.deepEqual(
      result.sortedLegOptions?.[0].map((l) => l.route),
      ["BEST", "EARLY", "LATE"]
    );
  });

  it("keeps routes with >= 5 min ride-time difference ungrouped (e.g. A11 vs E11A)", () => {
    const stopList = {
      S1: {
        location: { lat: 22.316, lng: 113.936 },
        name: { zh: "機場", en: "Airport" },
      },
      S2: {
        location: { lat: 22.282, lng: 114.158 },
        name: { zh: "中環", en: "Central" },
      },
    } as unknown as Parameters<typeof groupItineraries>[2];
    const makeAirportBus = (
      id: string,
      route: string,
      estRideMin: number
    ): SearchItinerary => ({
      id,
      transfers: 0,
      totalWalkMeters: 0,
      estTotalMin: estRideMin,
      totalFare: 40,
      legs: [
        {
          type: "transit",
          key: `${route}-leg`,
          routeId: `${route}+1+AIR+CEN`,
          co: "ctb",
          route,
          on: 0,
          off: 1,
          stopIds: ["S1", "S2"],
          stopCount: 1,
          estRideMin,
          fare: 40,
        },
      ],
    });
    const routeList = {
      "A11+1+AIR+CEN": { stops: { ctb: ["S1", "S2"] } },
      "E11A+1+AIR+CEN": { stops: { ctb: ["S1", "S2"] } },
      "A11P+1+AIR+CEN": { stops: { ctb: ["S1", "S2"] } },
    };
    const separateGroups = groupItineraries(
      [makeAirportBus("a11", "A11", 65), makeAirportBus("e11a", "E11A", 110)],
      routeList,
      stopList
    );
    assert.equal(separateGroups.length, 2);
    assert.notEqual(separateGroups[0].key, separateGroups[1].key);

    const closeGroups = groupItineraries(
      [makeAirportBus("a11", "A11", 65), makeAirportBus("a11b", "A11P", 69)],
      routeList,
      stopList
    );
    assert.equal(closeGroups.length, 1);
  });

  it("keeps MTR enabled in worker from 04:30 onward so early post-05:30 trips are found", () => {
    const workerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "public/search-worker.js"),
      "utf8"
    );
    assert.match(workerSrc, /!isArriveBy && minOfDay >= 60 && minOfDay < 270/);
    assert.match(workerSrc, /\*[\s\n]+75;/);
  });

  it("checks arrive-by schedule fallback per candidate even if another sibling has live ETA past deadline", () => {
    const targetArriveMs = fromHktParts(2026, 12, 27, 16, 0).getTime();
    const makeLeg = (route: string) => ({
      type: "transit" as const,
      key: `leg-${route}`,
      routeId: `${route}+1+A+B`,
      co: "kmb" as const,
      route,
      on: 0,
      off: 1,
      stopIds: ["S0", "S1"],
      stopCount: 1,
      estRideMin: 30,
      fare: 8,
    });
    const serviceDayMap: Record<
      string,
      [
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
      ]
    > = {
      "1": ["1", "1", "1", "1", "1", "1", "1"],
    };
    const routeList = {
      "A+1+A+B": {
        freq: { "1": { "0600": ["2300", "600"] as [string, string] } },
        stops: { kmb: ["S0", "S1"] },
      },
      "B+1+A+B": {
        freq: null,
        stops: { kmb: ["S0", "S1"] },
      },
    } as unknown as Parameters<typeof computeItinerarySchedule>[0]["routeList"];
    const legA = makeLeg("A");
    const legB = makeLeg("B");
    const res = computeItinerarySchedule({
      itinerary: {
        id: "it-per-cand-arrive",
        transfers: 0,
        totalWalkMeters: 0,
        estTotalMin: 30,
        totalFare: 8,
        legs: [legA],
      },
      legOptions: [[legA, legB]],
      routeList,
      stopList: {},
      holidays: [],
      serviceDayMap,
      leaveTimeMode: "arrive",
      targetArriveMs,
      departAnchorMs: targetArriveMs - 30 * 60_000,
      displayTotalMin: 30,
      canFetchEta: true,
      legEtaKeys: [
        { key: "A+1+A+B/0", label: "A", legIdx: 0 },
        { key: "B+1+A+B/0", label: "B", legIdx: 0 },
      ],
      scheduleEtaResults: {
        "A+1+A+B/0": {
          etaMsList: [
            fromHktParts(2026, 12, 27, 14, 30).getTime(),
            fromHktParts(2026, 12, 27, 14, 40).getTime(),
          ],
        },
        "B+1+A+B/0": {
          etaMsList: [fromHktParts(2026, 12, 27, 15, 35).getTime()],
        },
      },
    });
    assert.equal(
      res.scheduleStartMs,
      fromHktParts(2026, 12, 27, 15, 30).getTime()
    );
  });

  it("ranks scheduled-only winner ahead of earlier live+later-scheduled fallback in arrive-by sort", () => {
    const targetMs = fromHktParts(2026, 12, 27, 15, 30).getTime();
    const makeLeg = (route: string) => ({
      type: "transit" as const,
      key: `leg-${route}`,
      routeId: `${route}+1+A+B`,
      co: "kmb" as const,
      route,
      on: 0,
      off: 1,
      stopIds: ["S0", "S1"],
      stopCount: 1,
      estRideMin: 30,
      fare: 8,
    });
    const serviceDayMap: Record<
      string,
      [
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
        "0" | "1",
      ]
    > = {
      "1": ["1", "1", "1", "1", "1", "1", "1"],
    };
    const routeList = {
      "A+1+A+B": {
        freq: { "1": { "0600": ["2300", "3600"] as [string, string] } }, // 15:00
        stops: { kmb: ["S0", "S1"] },
      },
      "B+1+A+B": {
        freq: { "1": { "0620": ["2320", "3600"] as [string, string] } }, // 15:20
        stops: { kmb: ["S0", "S1"] },
      },
    } as unknown as Parameters<typeof sortLegAlternativesByEta>[0]["routeList"];

    const sorted = sortLegAlternativesByEta({
      alternatives: [makeLeg("A"), makeLeg("B")],
      leaveTimeMode: "arrive",
      targetMs,
      routeList,
      stopList: {},
      holidays: [],
      serviceDayMap,
      canFetchEta: true,
      scheduleEtaResults: {
        "A+1+A+B/0": {
          etaMsList: [fromHktParts(2026, 12, 27, 14, 5).getTime()],
        },
        "B+1+A+B/0": { etaMsList: [] },
      },
    });
    assert.deepEqual(
      sorted.map((l) => l.route),
      ["B", "A"]
    );
  });

  it("prevents transitive >4 min ride spread in groupItineraries", () => {
    const stopList = {
      S1: { location: { lat: 22.3, lng: 114.1 }, name: { zh: "A", en: "A" } },
      S2: { location: { lat: 22.31, lng: 114.1 }, name: { zh: "B", en: "B" } },
    } as unknown as Parameters<typeof groupItineraries>[2];
    const makeIt = (route: string, estRideMin: number): SearchItinerary => ({
      id: route,
      transfers: 0,
      totalWalkMeters: 0,
      estTotalMin: estRideMin,
      totalFare: 6,
      legs: [
        {
          type: "transit",
          key: route,
          routeId: `${route}+1+A+B`,
          co: "kmb",
          route,
          on: 0,
          off: 1,
          stopIds: ["S1", "S2"],
          stopCount: 1,
          estRideMin,
          fare: 6,
        },
      ],
    });
    const routeList = {
      "R1+1+A+B": { stops: { kmb: ["S1", "S2"] } },
      "R2+1+A+B": { stops: { kmb: ["S1", "S2"] } },
      "R3+1+A+B": { stops: { kmb: ["S1", "S2"] } },
    };
    const groups = groupItineraries(
      [makeIt("R1", 20), makeIt("R2", 16), makeIt("R3", 24)],
      routeList,
      stopList
    );
    assert.equal(groups.length, 2);
  });

  it("drops bus stops more than 100m farther than the nearest valid stop", () => {
    const workerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "public/search-worker.js"),
      "utf8"
    );
    const weightMatch = workerSrc.match(/const WALK_MIN_WEIGHT = [\d.]+;/);
    const capMatch = workerSrc.match(
      /const MAX_NON_NEAREST_BUS_STOP_DIST_DIFF = \d+;/
    );
    const helperMatch = workerSrc.match(
      /const filterValidBusStopOptions =[\s\S]*?\n\};\n/
    );
    assert.ok(weightMatch && capMatch && helperMatch, "worker helpers missing");

    const ctx: Record<string, unknown> = {};
    vm.createContext(ctx);
    vm.runInContext(
      `${weightMatch[0]}\n${capMatch[0]}\n${helperMatch[0]}\nthis.exports = { WALK_MIN_WEIGHT, MAX_NON_NEAREST_BUS_STOP_DIST_DIFF, filterValidBusStopOptions };`,
      ctx
    );
    const {
      WALK_MIN_WEIGHT,
      MAX_NON_NEAREST_BUS_STOP_DIST_DIFF,
      filterValidBusStopOptions,
    } = ctx.exports as {
      WALK_MIN_WEIGHT: number;
      MAX_NON_NEAREST_BUS_STOP_DIST_DIFF: number;
      filterValidBusStopOptions: (
        options: Array<{ idx: number; dist: number }>,
        isRail: boolean,
        isValid: (o: { idx: number; dist: number }) => boolean
      ) => Array<{ idx: number; dist: number }>;
    };

    assert.ok(WALK_MIN_WEIGHT >= 1.5);
    assert.equal(MAX_NON_NEAREST_BUS_STOP_DIST_DIFF, 100);

    // 118-style loop: nearest 130m, next 228m (+98m kept), far 399m (+269m dropped)
    const busOpts = [
      { idx: 5, dist: 130 },
      { idx: 6, dist: 228 },
      { idx: 9, dist: 399 },
    ];
    assert.deepEqual(
      [
        ...filterValidBusStopOptions(busOpts, false, (o) => o.idx < 25).map(
          (o) => o.idx
        ),
      ],
      [5, 6]
    );

    // Even when all stops are >200m away, keep near-equidistant stops within +100m
    const midBusOpts = [
      { idx: 6, dist: 225 },
      { idx: 9, dist: 250 },
      { idx: 7, dist: 379 },
    ];
    assert.deepEqual(
      [
        ...filterValidBusStopOptions(midBusOpts, false, (o) => o.idx < 25).map(
          (o) => o.idx
        ),
      ],
      [6, 9]
    );

    // If absolute nearest stop is invalid (idx >= off), measure diff from nearest *valid* stop
    const loopBusOpts = [
      { idx: 26, dist: 40 },
      { idx: 5, dist: 260 },
      { idx: 9, dist: 410 },
    ];
    assert.deepEqual(
      [
        ...filterValidBusStopOptions(loopBusOpts, false, (o) => o.idx < 25).map(
          (o) => o.idx
        ),
      ],
      [5]
    );

    // Rail routes keep all valid candidates regardless of 100m diff cap
    assert.deepEqual(
      [
        ...filterValidBusStopOptions(busOpts, true, (o) => o.idx < 25).map(
          (o) => o.idx
        ),
      ],
      [5, 6, 9]
    );
  });

  it("uses two-tier bus transfer penalty and walk/150 in getBestRouteScore", () => {
    const direct = getBestRouteScore(82, 0, 1400, 18.8, [
      { type: "transit", co: "kmb" },
    ]);
    // Same-stop / BBI interchange (<=50m walk between legs): +4
    const bbiSameStop = getBestRouteScore(80, 1, 750, 18.8, [
      { type: "transit", co: "kmb" },
      { type: "walk", distanceMeters: 0 },
      { type: "transit", co: "kmb" },
    ]);
    // No walk leg between bus legs also qualifies as same-stop: +4
    const bbiNoWalkLeg = getBestRouteScore(80, 1, 750, 18.8, [
      { type: "transit", co: "kmb" },
      { type: "transit", co: "kmb" },
    ]);
    // Walked transfer (>50m): +6
    const walkedXfer = getBestRouteScore(80, 1, 750, 18.8, [
      { type: "transit", co: "kmb" },
      { type: "walk", distanceMeters: 120 },
      { type: "transit", co: "kmb" },
    ]);
    assert.equal(bbiSameStop, bbiNoWalkLeg);
    assert.ok(Math.abs(walkedXfer - bbiSameStop - 2) < 1e-9);
    // 258D/259D -> 59M at BBI beats 259D direct with 11-min walk
    assert.ok(bbiSameStop < direct);

    // Rail penalties unchanged
    const base = getBestRouteScore(40, 0, 0, 0, [
      { type: "transit", co: "mtr" },
    ]);
    assert.ok(
      Math.abs(
        getBestRouteScore(40, 1, 0, 0, [
          { type: "transit", co: "mtr" },
          { type: "transit", co: "mtr" },
        ]) -
          base -
          2.5
      ) < 1e-9
    );
    assert.ok(
      Math.abs(
        getBestRouteScore(40, 1, 0, 0, [
          { type: "transit", co: "lightRail" },
          { type: "transit", co: "lightRail" },
        ]) -
          base -
          5
      ) < 1e-9
    );
    assert.ok(
      Math.abs(
        getBestRouteScore(40, 1, 0, 0, [
          { type: "transit", co: "mtr" },
          { type: "transit", co: "lightRail" },
        ]) -
          base -
          6
      ) < 1e-9
    );
  });

  it("allows Phase 2 transfers reusing direct routes when saving >= DIRECT_BYPASS_MIN_SAVING", () => {
    const workerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "public/search-worker.js"),
      "utf8"
    );
    assert.match(workerSrc, /const DIRECT_BYPASS_MIN_SAVING = 3;/);
    assert.match(
      workerSrc,
      /directScoreByRoute\.set\(routeId, bestPair\.score\)/
    );
    assert.match(
      workerSrc,
      /score \/ 75 \+ DIRECT_BYPASS_MIN_SAVING >= minDirectRef/
    );
    // Phase 2 endGrid/startRouteIds no longer blanket-skip directRouteSet
    const phase2Slice = workerSrc.slice(
      workerSrc.indexOf("// 3) Phase 2:"),
      workerSrc.indexOf("const transferCandidates = [];")
    );
    assert.ok(!phase2Slice.includes("if (directRouteSet.has("));
  });

  it("preserves walk-only itineraries in groupItineraries and emits walk-direct in worker", () => {
    const walkIt: SearchItinerary = {
      id: "walk-direct",
      transfers: 0,
      totalWalkMeters: 420,
      estTotalMin: 6,
      totalFare: 0,
      legs: [
        {
          type: "walk",
          from: { lat: 22.32, lng: 114.16 },
          to: { lat: 22.323, lng: 114.162 },
          distanceMeters: 420,
          estMin: 6,
          labelKey: "origin",
        },
      ],
    };
    const groups = groupItineraries([walkIt], {}, {});
    assert.equal(groups.length, 1);
    assert.equal(groups[0].primary.id, "walk-direct");
    assert.equal(groups[0].legOptions.length, 0);

    const workerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "public/search-worker.js"),
      "utf8"
    );
    assert.match(workerSrc, /id:\s*"walk-direct"/);
    assert.match(
      workerSrc,
      /directWalkMeters >= 20 && directWalkMeters <= 2500/
    );
  });

  it("returns no options when origin and destination are the same stop (<20m)", () => {
    const workerSrc = fs.readFileSync(
      path.resolve(process.cwd(), "public/search-worker.js"),
      "utf8"
    );
    const messages: Array<Record<string, unknown>> = [];
    const ctx = {
      postMessage: (msg: Record<string, unknown>) => {
        messages.push(msg);
      },
      self: {} as Record<string, unknown>,
      onmessage: null as
        ((e: { data: Record<string, unknown> }) => void) | null,
      Math,
      Date,
      Map,
      Set,
      Object,
      Array,
      Number,
      String,
      Boolean,
      JSON,
      Infinity,
      NaN,
      isFinite,
      isNaN,
      parseInt,
      parseFloat,
    };
    vm.createContext(ctx);
    vm.runInContext(workerSrc, ctx);

    assert.equal(typeof ctx.onmessage, "function");
    const stopA = { lat: 22.3193, lng: 114.1694 };
    const stopB = { lat: 22.323, lng: 114.1694 };
    ctx.onmessage!({
      data: {
        type: "init",
        routeList: {
          "1+1+A+B": {
            route: "1",
            co: ["kmb"],
            stops: { kmb: ["A", "B"] },
            orig: { zh: "A", en: "A" },
            dest: { zh: "B", en: "B" },
            freq: {},
            fares: ["5.0"],
            serviceType: "1",
          },
        },
        stopList: {
          A: { name: { zh: "A", en: "A" }, location: stopA },
          B: { name: { zh: "B", en: "B" }, location: stopB },
        },
      },
    });
    messages.length = 0;

    // Exact same stop (0 m)
    ctx.onmessage!({
      data: {
        type: "search",
        requestId: 1,
        start: stopA,
        end: { ...stopA },
        walkCapMeters: 800,
      },
    });
    assert.deepEqual(
      messages.map((m) => ({ ...m })),
      [{ type: "done", count: 0, requestId: 1 }]
    );

    // Almost identical location (~11 m)
    messages.length = 0;
    ctx.onmessage!({
      data: {
        type: "search",
        requestId: 2,
        start: stopA,
        end: { lat: stopA.lat + 0.0001, lng: stopA.lng },
        walkCapMeters: 800,
      },
    });
    assert.deepEqual(
      messages.map((m) => ({ ...m })),
      [{ type: "done", count: 0, requestId: 2 }]
    );
  });

  it("applies capped reverse walk penalty only to direct walk-only itineraries", () => {
    const shortWalk = getBestRouteScore(8, 0, 600, 0, [
      { type: "walk", distanceMeters: 600 },
    ]);
    assert.equal(shortWalk, 4); // 8 - min(4, 600/150)

    const veryShortWalk = getBestRouteScore(4, 0, 300, 0, [
      { type: "walk", distanceMeters: 300 },
    ]);
    assert.equal(veryShortWalk, 2); // 4 - min(4, 300/150)

    const longWalk = getBestRouteScore(33, 0, 2500, 0, [
      { type: "walk", distanceMeters: 2500 },
    ]);
    assert.equal(longWalk, 29); // capped at -4, not -2500/150

    const shortBus = getBestRouteScore(8, 0, 150, 5, [
      { type: "walk", distanceMeters: 150 },
      { type: "transit", co: "kmb" },
    ]);
    // Transit keeps positive walk/150 penalty
    assert.ok(Math.abs(shortBus - (8 + 1 + 0.75)) < 1e-9);
    assert.ok(shortWalk < shortBus);

    const fastBus = getBestRouteScore(20, 0, 300, 10, [
      { type: "walk", distanceMeters: 300 },
      { type: "transit", co: "kmb" },
    ]);
    assert.ok(fastBus < longWalk);
  });
});

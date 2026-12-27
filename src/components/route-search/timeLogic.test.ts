import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { isRouteAvaliable } from "../../timetable";
import { computeItinerarySchedule } from "./schedule";
import { fromHktParts, isMtrOffHours, type SearchItinerary } from "./types";

/**
 * Extract the pure operating-window helpers directly from public/search-worker.js
 * so regression tests exercise the exact worker implementation.
 */
const loadWorkerOperatingHelpers = () => {
  const workerPath = path.resolve(
    process.cwd(),
    "public/search-worker.js"
  );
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
      ["0" | "1", "0" | "1", "0" | "1", "0" | "1", "0" | "1", "0" | "1", "0" | "1"]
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

    // Must catch the 14:05 bus (total ~11 min incl. 1 min alight buffer, wait 0),
    // NOT miss it and jump to 14:20 (~25 min).
    assert.equal(result.maxWaitMin, 0);
    assert.equal(result.effectiveTotalMin, 11);
    assert.equal(result.scheduleStartMs, arriveMs);
    assert.equal(result.scheduleEndMs, arriveMs + 11 * 60_000);
  });

  it("identifies MTR overnight off-hours accurately in HKT", () => {
    assert.equal(isMtrOffHours(fromHktParts(2026, 12, 27, 0, 59).getTime()), false);
    assert.equal(isMtrOffHours(fromHktParts(2026, 12, 27, 1, 0).getTime()), true);
    assert.equal(isMtrOffHours(fromHktParts(2026, 12, 27, 3, 30).getTime()), true);
    assert.equal(isMtrOffHours(fromHktParts(2026, 12, 27, 5, 29).getTime()), true);
    assert.equal(isMtrOffHours(fromHktParts(2026, 12, 27, 5, 30).getTime()), false);
    assert.equal(isMtrOffHours(fromHktParts(2026, 12, 27, 14, 0).getTime()), false);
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
});

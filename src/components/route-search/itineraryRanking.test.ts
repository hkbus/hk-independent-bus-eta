import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DatabaseType } from "../../context/DbContext";
import {
  filterActiveItineraries,
  getExpectedEtaKeys,
  rankItineraryGroups,
} from "./itineraryRanking";
import { DEFAULT_ENABLED_MODES, type SearchItinerary } from "./types";

const NOW = Date.UTC(2026, 11, 28, 2, 0);

const route = (co: string) => ({ co: [co], stops: { [co]: ["A", "B"] } });
const db = {
  routeList: { R1: route("kmb"), R2: route("gmb") },
  stopList: {},
  stopMap: {},
  holidays: [],
  serviceDayMap: {},
} as unknown as DatabaseType;

const itinerary = (
  routeId: string,
  co: "kmb" | "gmb",
  estTotalMin: number,
  totalWalkMeters: number
): SearchItinerary => ({
  id: routeId,
  estTotalMin,
  totalWalkMeters,
  totalFare: 5,
  transfers: 0,
  legs: [
    {
      type: "transit",
      key: routeId,
      routeId,
      route: routeId,
      co,
      on: 0,
      off: 1,
      stopIds: ["A", "B"],
      stopCount: 1,
      estRideMin: estTotalMin,
      fare: 5,
    },
  ],
});

const slowBus = itinerary("R1", "kmb", 30, 100);
const fastMinibus = itinerary("R2", "gmb", 20, 400);

const context = {
  db,
  sortBy: "fastest" as const,
  leaveTimeMode: "now" as const,
  nowTick: NOW,
  isOnline: true,
  noEtaRouteKeys: new Set<string>(),
  missedItineraryIds: new Set<string>(),
  getItineraryDepartMs: () => NOW,
};

const filter = (
  overrides: Partial<Parameters<typeof filterActiveItineraries>[0]> = {}
) =>
  filterActiveItineraries({
    ...context,
    results: [slowBus, fastMinibus],
    enabledModes: DEFAULT_ENABLED_MODES,
    isLiveDepartWindow: true,
    unavailableRouteKeys: new Set(),
    settledEtaKeys: new Set(),
    firstEtaMsByKey: {},
    missedFirstLegIds: new Set(),
    ...overrides,
  }).map((it) => it.id);

const rank = (
  overrides: Partial<Parameters<typeof rankItineraryGroups>[0]> = {}
) =>
  rankItineraryGroups({
    ...context,
    activeResults: [slowBus, fastMinibus],
    leaveMs: NOW,
    rawScheduleEtaResults: {},
    effectiveDurations: {},
    getItineraryWalkAdjustedTotalMin: (it) => it.estTotalMin,
    ...overrides,
  });

describe("itinerary ranking", () => {
  it("drops disabled modes, unknown routes and unavailable legs", () => {
    assert.deepEqual(filter(), ["R2", "R1"]);
    assert.deepEqual(
      filter({ enabledModes: { ...DEFAULT_ENABLED_MODES, gmb: false } }),
      ["R1"]
    );
    assert.deepEqual(filter({ unavailableRouteKeys: new Set(["R2/0"]) }), [
      "R1",
    ]);
    assert.deepEqual(
      filter({ results: [slowBus, itinerary("GONE", "kmb", 5, 0)] }),
      ["R1"]
    );
  });

  it("hides missed connections only while a feasible option remains", () => {
    assert.deepEqual(filter({ missedItineraryIds: new Set(["R2"]) }), ["R1"]);
    assert.deepEqual(filter({ missedItineraryIds: new Set(["R1", "R2"]) }), [
      "R2",
      "R1",
    ]);
  });

  it("sorts groups by live duration and sinks routes without ETA", () => {
    const ids = (groups: ReturnType<typeof rank>) =>
      groups.map((g) => g.primary.id);
    assert.deepEqual(ids(rank()), ["R2", "R1"]);
    assert.deepEqual(ids(rank({ effectiveDurations: { R2: 45 } })), [
      "R1",
      "R2",
    ]);
    assert.deepEqual(ids(rank({ noEtaRouteKeys: new Set(["R2/0"]) })), [
      "R1",
      "R2",
    ]);
  });

  it("probes ETAs only for departures near enough to be live", () => {
    assert.deepEqual(getExpectedEtaKeys(rank(), context), [
      { key: "R2/0", isMtr: false },
      { key: "R1/0", isMtr: false },
    ]);
    assert.deepEqual(
      getExpectedEtaKeys(rank(), {
        ...context,
        leaveTimeMode: "leave",
        getItineraryDepartMs: () => NOW + 24 * 60 * 60000,
      }),
      []
    );
  });
});

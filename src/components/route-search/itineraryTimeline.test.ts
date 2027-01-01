import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildArriveByTimeline,
  buildDepartAtTimeline,
} from "./itineraryTimeline";
import { fromHktParts, type SearchLeg } from "./types";

const at = (hour: number, minute: number) =>
  fromHktParts(2026, 12, 28, hour, minute).getTime();
const here = { lat: 22.3, lng: 114.17 };

const walk: SearchLeg = {
  type: "walk",
  from: here,
  to: here,
  distanceMeters: 300,
  estMin: 5,
};
const bus: SearchLeg = {
  type: "transit",
  key: "bus",
  routeId: "1+1+A+B",
  route: "1",
  co: "kmb",
  on: 0,
  off: 1,
  stopIds: ["A", "B"],
  stopCount: 1,
  estRideMin: 10,
  fare: 5,
};

const params = (etas: number[] | null) => ({
  db: { routeList: {}, stopList: {}, holidays: [], serviceDayMap: {} },
  legs: [walk, bus, walk],
  legEtaLists: etas ? { bus: etas } : ({} as Record<string, number[]>),
  getWalkMin: () => 5,
});
const clock = (times: ReturnType<typeof buildDepartAtTimeline>) =>
  times.map((t) => `${t.start}-${t.end}`);

describe("itinerary timeline", () => {
  it("boards the first catchable live ETA and counts the wait", () => {
    const times = buildDepartAtTimeline(
      params([at(10, 3), at(10, 12)]),
      at(10, 0)
    );
    assert.deepEqual(clock(times), [
      "10:00-10:05",
      "10:12-10:22",
      "10:23-10:28",
    ]);
    assert.equal(times[1].waitMin, 7);
    assert.equal(times[2].isEstimated, false);
  });

  it("marks the ride and everything after it as estimated without ETA or timetable", () => {
    const times = buildDepartAtTimeline(params(null), at(10, 0));
    assert.deepEqual(
      times.map((t) => t.isEstimated),
      [false, true, true]
    );
    assert.equal(times[1].isUnknown, true);
    assert.equal(times[1].waitMin, 0);
  });

  it("picks the latest live departure that still arrives on time", () => {
    const times = buildArriveByTimeline(
      params([at(10, 10), at(10, 30), at(10, 50)]),
      at(11, 0)
    );
    assert.equal(times[1].start, "10:30");
    assert.equal(times[0].start, "10:25");
    assert.equal(times[1].missedConnection, false);
  });

  it("reports a missed connection when every live departure is too late", () => {
    const times = buildArriveByTimeline(
      params([at(10, 50), at(10, 58)]),
      at(11, 0)
    );
    assert.equal(times[1].missedConnection, true);
    assert.equal(times[1].earliestMissedEtaMs, at(10, 50));
  });
});

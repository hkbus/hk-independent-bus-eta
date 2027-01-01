import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Location, RouteList, StopList } from "hk-bus-eta";
import {
  findUserOnItinerary,
  getUserDotProgress,
  locateUserOnStops,
} from "./userLocationOnRoute";
import type { SearchLeg } from "./types";

// Roughly north-south corridor in Kowloon (~400 m between stops)
const S0: Location = { lat: 22.31, lng: 114.17 };
const S1: Location = { lat: 22.314, lng: 114.17 };
const S2: Location = { lat: 22.318, lng: 114.17 };
const S3: Location = { lat: 22.322, lng: 114.17 };

describe("userLocationOnRoute", () => {
  it("snaps onto boarding, intermediate, and alighting stops within 120m", () => {
    const atStart = locateUserOnStops({ lat: S0.lat + 0.0003, lng: S0.lng }, [
      S0,
      S1,
      S2,
      S3,
    ]);
    assert.ok(atStart);
    assert.equal(atStart.kind, "at");
    if (atStart.kind === "at") assert.equal(atStart.stopIdx, 0);

    const atMid = locateUserOnStops({ lat: S2.lat - 0.0004, lng: S2.lng }, [
      S0,
      S1,
      S2,
      S3,
    ]);
    assert.ok(atMid);
    assert.equal(atMid.kind, "at");
    if (atMid.kind === "at") assert.equal(atMid.stopIdx, 2);

    const atEnd = locateUserOnStops({ lat: S3.lat + 0.0002, lng: S3.lng }, [
      S0,
      S1,
      S2,
      S3,
    ]);
    assert.ok(atEnd);
    assert.equal(atEnd.kind, "at");
    if (atEnd.kind === "at") assert.equal(atEnd.stopIdx, 3);
  });

  it("places user between consecutive stops when offset within 350m", () => {
    const mid = { lat: (S1.lat + S2.lat) / 2, lng: S1.lng + 0.0008 }; // ~82m east
    const pos = locateUserOnStops(mid, [S0, S1, S2, S3]);
    assert.ok(pos);
    assert.equal(pos.kind, "between");
    if (pos.kind === "between") {
      assert.equal(pos.fromIdx, 1);
      assert.equal(pos.toIdx, 2);
      assert.ok(Math.abs(pos.t - 0.5) < 0.05);
      assert.ok(pos.distanceMeters > 70 && pos.distanceMeters < 100);
    }
    const progress = getUserDotProgress(pos, 4);
    assert.ok(Math.abs(progress - 0.5) < 0.02);
  });

  it("snaps segment ratios near endpoints to the adjacent stop", () => {
    const nearS1 = { lat: S1.lat + 0.0003, lng: S1.lng + 0.0015 }; // ~154m east, t ~ 0.075
    const pos = locateUserOnStops(nearS1, [S0, S1, S2]);
    assert.ok(pos);
    assert.equal(pos.kind, "at");
    if (pos.kind === "at") assert.equal(pos.stopIdx, 1);
  });

  it("returns null when user is far away from the route (>350m)", () => {
    const far = { lat: S1.lat, lng: S1.lng + 0.006 }; // ~615m east
    assert.equal(locateUserOnStops(far, [S0, S1, S2, S3]), null);
  });

  it("ignores missing stop coordinates safely", () => {
    const pos = locateUserOnStops({ lat: S1.lat, lng: S1.lng }, [
      S0,
      undefined,
      S2,
      S3,
    ]);
    // With S1 missing, segment [S2, S3] is ~440m away -> null
    assert.equal(pos, null);
    const posNearS2 = locateUserOnStops({ lat: S2.lat, lng: S2.lng }, [
      S0,
      undefined,
      S2,
      S3,
    ]);
    assert.ok(posNearS2);
    assert.equal(posNearS2.kind, "at");
    if (posNearS2.kind === "at") assert.equal(posNearS2.stopIdx, 2);
  });

  it("picks the single closest transit leg on a transfer itinerary", () => {
    const routeList = {
      R1: {
        route: "1",
        co: ["kmb"],
        stops: { kmb: ["A", "B", "C"] },
        orig: { zh: "A", en: "A" },
        dest: { zh: "C", en: "C" },
        freq: {},
      },
      R2: {
        route: "2",
        co: ["kmb"],
        stops: { kmb: ["C", "D"] },
        orig: { zh: "C", en: "C" },
        dest: { zh: "D", en: "D" },
        freq: {},
      },
    } as unknown as RouteList;
    const stopList = {
      A: { name: { zh: "A", en: "A" }, location: S0 },
      B: { name: { zh: "B", en: "B" }, location: S1 },
      C: { name: { zh: "C", en: "C" }, location: S2 },
      D: { name: { zh: "D", en: "D" }, location: S3 },
    } as unknown as StopList;
    const legs: SearchLeg[] = [
      {
        type: "transit",
        key: "R1/0",
        routeId: "R1",
        route: "1",
        co: "kmb",
        on: 0,
        off: 2,
        stopIds: ["A", "B", "C"],
        stopCount: 3,
        estRideMin: 8,
        fare: 5,
      },
      {
        type: "transit",
        key: "R2/0",
        routeId: "R2",
        route: "2",
        co: "kmb",
        on: 0,
        off: 1,
        stopIds: ["C", "D"],
        stopCount: 2,
        estRideMin: 5,
        fare: 5,
      },
    ];
    // Right at transfer stop C -> matches only one leg (R1, earlier tie-break)
    const atTransfer = findUserOnItinerary(S2, legs, routeList, stopList);
    assert.ok(atTransfer);
    assert.equal(atTransfer.legIdx, 0);
    assert.equal(atTransfer.position.kind, "at");
    if (atTransfer.position.kind === "at") {
      assert.equal(atTransfer.position.stopIdx, 2);
    }

    // Halfway between C and D -> matches leg 1 (R2)
    const onSecondLeg = findUserOnItinerary(
      { lat: (S2.lat + S3.lat) / 2, lng: S2.lng },
      legs,
      routeList,
      stopList
    );
    assert.ok(onSecondLeg);
    assert.equal(onSecondLeg.legIdx, 1);
    assert.equal(onSecondLeg.position.kind, "between");
  });
});

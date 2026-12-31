import {
  BUS_GRACE_MS,
  createBusTracker,
  estimateBusLocations,
  interpolateBearing,
  trackEstimatedBuses,
} from "./estimateBusLocation";

describe("estimateBusLocations", () => {
  it("estimates a mid-segment position with waypoints", () => {
    const now = 1_000_000;
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
    ];
    const waypoints: [number, number][] = [
      [0, 0],
      [0.005, 0],
      [0.01, 0],
    ];
    const etas = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now + 60_000).toISOString() }],
    ];
    const result = estimateBusLocations(stops, waypoints, etas, now);
    expect(result).toHaveLength(1);
    expect(result[0].lat).toBeCloseTo(0, 5);
    expect(result[0].lng).toBeCloseTo(0.005, 5);
    expect(result[0].nextStopSeq).toBe(1);
  });

  it("follows a bent polyline instead of a straight line", () => {
    const now = 1_000_000;
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
    ];
    // Waypoints are [lng, lat]. Both legs are symmetric.
    const waypoints: [number, number][] = [
      [0, 0],
      [0.005, 0.003],
      [0.01, 0],
    ];
    const etas = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now + 60_000).toISOString() }],
    ];
    const result = estimateBusLocations(stops, waypoints, etas, now);
    expect(result).toHaveLength(1);
    // Midpoint is the bend (lng 0.005, lat 0.003), not the straight line.
    expect(result[0].lng).toBeCloseTo(0.005, 3);
    expect(result[0].lat).toBeCloseTo(0.003, 3);
  });

  it("normalizes bearings across the 359° → 0° wrap", () => {
    const now = 1_000_000;
    const etas = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now + 60_000).toISOString() }],
    ];
    const westOfNorth = estimateBusLocations(
      [
        { lat: 0, lng: 0 },
        { lat: 0.01, lng: -0.00001 },
      ],
      null,
      etas,
      now
    );
    const eastOfNorth = estimateBusLocations(
      [
        { lat: 0, lng: 0 },
        { lat: 0.01, lng: 0.00001 },
      ],
      null,
      etas,
      now
    );
    expect(westOfNorth[0].bearing).toBeGreaterThan(359);
    expect(westOfNorth[0].bearing).toBeLessThan(360);
    expect(eastOfNorth[0].bearing).toBeGreaterThan(0);
    expect(eastOfNorth[0].bearing).toBeLessThan(1);

    // Smoothing takes the short way across north.
    expect(interpolateBearing(359, 0, 0.5)).toBeCloseTo(359.5, 5);
    expect(interpolateBearing(350, 10, 0.5)).toBeCloseTo(0, 5);
    expect(interpolateBearing(10, 350, 0.5)).toBeCloseTo(0, 5);
  });

  it("holds at the stop during dwell windows and never overshoots", () => {
    const now = 1_000_000;
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
    ];
    const prev = now - 60_000;
    const next = now + 60_000;
    const etas = [
      [{ eta: new Date(prev).toISOString() }],
      [{ eta: new Date(next).toISOString() }],
    ];

    // Start dwell: held exactly at stop i.
    const atStart = estimateBusLocations(stops, null, etas, prev);
    expect(atStart).toHaveLength(1);
    expect(atStart[0].dwelling).toBe(true);
    expect(atStart[0].lat).toBeCloseTo(0, 5);
    expect(atStart[0].lng).toBeCloseTo(0, 5);

    // Mid-segment: between stops, not dwelling.
    const mid = estimateBusLocations(stops, null, etas, now);
    expect(mid[0].dwelling).toBe(false);
    expect(mid[0].lng).toBeCloseTo(0.005, 5);

    // End dwell: already held at stop i+1, never past it.
    const nearEnd = estimateBusLocations(stops, null, etas, next - 1000);
    expect(nearEnd).toHaveLength(1);
    expect(nearEnd[0].dwelling).toBe(true);
    expect(nearEnd[0].lng).toBeCloseTo(0.01, 5);

    const atEnd = estimateBusLocations(stops, null, etas, next);
    expect(atEnd[0].dwelling).toBe(true);
    expect(atEnd[0].lng).toBeCloseTo(0.01, 5);

    // Just after the hold window (tRaw > 1 + d): no marker, no overshoot.
    const afterHold = estimateBusLocations(
      stops,
      null,
      etas,
      next + 30_000
    );
    expect(afterHold).toEqual([]);
  });

  it("clamps t at the boundaries", () => {
    const now = 1_000_000;
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
    ];
    const etasStart = [
      [{ eta: new Date(now).toISOString() }],
      [{ eta: new Date(now + 60_000).toISOString() }],
    ];
    const atStart = estimateBusLocations(stops, null, etasStart, now);
    expect(atStart[0].lng).toBeCloseTo(0, 5);

    const etasEnd = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now).toISOString() }],
    ];
    const atEnd = estimateBusLocations(stops, null, etasEnd, now);
    expect(atEnd[0].lng).toBeCloseTo(0.01, 5);
  });

  it("stays short of the next stop while 1 minute of ETA remains", () => {
    const now = 1_000_000;
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
    ];
    // A 10-minute segment; we are 1 minute before the next stop.
    const etas = [
      [{ eta: new Date(now - 9 * 60_000).toISOString() }],
      [{ eta: new Date(now + 60_000).toISOString() }],
    ];
    const result = estimateBusLocations(stops, null, etas, now);
    expect(result).toHaveLength(1);
    expect(result[0].dwelling).toBe(false);
    // Still visibly before the stop, not parked on it.
    expect(result[0].lng).toBeLessThan(0.01 * 0.98);
  });

  it("emits one marker when a bus crosses a stop (no duplicate)", () => {
    const now = 0;
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
      { lat: 0, lng: 0.02 },
    ];
    // Arrivals: stop 0 at -300s, stop 1 at 0s (just reached), stop 2 at +60s.
    // The first leg is slow (20s hold at stop 1), the second leg is short
    // (9s hold). The old code emitted the same bus on both segments.
    const etas = [
      [{ eta: new Date(-300_000).toISOString() }],
      [{ eta: new Date(0).toISOString() }],
      [{ eta: new Date(60_000).toISOString() }],
    ];
    const atStop = estimateBusLocations(stops, null, etas, now);
    expect(atStop).toHaveLength(1);
    expect(atStop[0].lng).toBeCloseTo(0.01, 5);
    expect(atStop[0].nextStopSeq).toBe(2);

    // 15s after the stop: the bus has left stop 1 and must appear once.
    const moving = estimateBusLocations(stops, null, etas, now + 15_000);
    expect(moving).toHaveLength(1);
    expect(moving[0].nextStopSeq).toBe(2);
    expect(moving[0].lng).toBeGreaterThan(0.01);
  });

  it("keeps a bus whose previous-stop ETA has already disappeared", () => {
    const now = 0;
    // Long segment 0->1 (~5.5 km), short segment 1->2.
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.05 },
      { lat: 0, lng: 0.06 },
    ];
    // Stop 0 still shows a later bus (6 min). Stop 1 has the bus that left
    // stop 0 (7 min) and a later one (17 min). Stop 2 follows at 18 min.
    const etas = [
      [{ eta: new Date(6 * 60_000).toISOString() }],
      [
        { eta: new Date(7 * 60_000).toISOString() },
        { eta: new Date(17 * 60_000).toISOString() },
      ],
      [{ eta: new Date(18 * 60_000).toISOString() }],
    ];
    const result = estimateBusLocations(stops, null, etas, now);
    expect(result).toHaveLength(1);
    expect(result[0].nextStopSeq).toBe(1);
    expect(result[0].lng).toBeGreaterThan(0);
    expect(result[0].lng).toBeLessThan(0.05);
  });

  it("falls back to a straight segment when waypoints are missing", () => {
    const now = 1_000_000;
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0.01, lng: 0.01 },
    ];
    const etas = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now + 60_000).toISOString() }],
    ];
    const result = estimateBusLocations(stops, null, etas, now);
    expect(result).toHaveLength(1);
    expect(result[0].lat).toBeCloseTo(0.005, 5);
    expect(result[0].lng).toBeCloseTo(0.005, 5);

    // Bad waypoint shapes also fall back cleanly.
    const badWp = estimateBusLocations(stops, "nope", etas, now);
    expect(badWp).toHaveLength(1);
    expect(badWp[0].lat).toBeCloseTo(0.005, 5);
  });

  it("returns no markers for empty or invalid ETA data", () => {
    const now = 1_000_000;
    const stops = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
    ];
    expect(estimateBusLocations(stops, null, null, now)).toEqual([]);
    expect(estimateBusLocations(stops, null, [[], []], now)).toEqual([]);
    expect(
      estimateBusLocations(stops, null, [[{ eta: "not-a-date" }], []], now)
    ).toEqual([]);
    // Missing/empty stops.
    expect(estimateBusLocations(null, null, null, now)).toEqual([]);
    expect(
      estimateBusLocations([{ lat: 0, lng: 0 }], null, null, now)
    ).toEqual([]);
  });
});

describe("trackEstimatedBuses", () => {
  const stops = [
    { lat: 0, lng: 0 },
    { lat: 0, lng: 0.01 },
    { lat: 0, lng: 0.02 },
  ];

  it("keeps a bus and its id through a dropped/empty single poll", () => {
    const now = 1_000_000;
    const etas = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now + 60_000).toISOString() }],
      [],
    ];
    const tracker = createBusTracker();

    const first = trackEstimatedBuses(
      tracker,
      estimateBusLocations(stops, null, etas, now),
      now
    );
    expect(first).toHaveLength(1);
    const id = first[0].id;

    // Next poll returns nothing for this bus.
    const missed = trackEstimatedBuses(tracker, [], now + 30_000);
    expect(missed).toHaveLength(1);
    expect(missed[0].id).toBe(id);
    expect(missed[0].lastSeen).toBe(now);

    // Following poll brings the bus back: same id, no new marker.
    const recovered = trackEstimatedBuses(
      tracker,
      estimateBusLocations(stops, null, etas, now + 30_000),
      now + 30_000
    );
    expect(recovered).toHaveLength(1);
    expect(recovered[0].id).toBe(id);
    expect(recovered[0].lastSeen).toBe(now + 30_000);

    // After the grace period the stale bus is removed.
    const expired = trackEstimatedBuses(
      tracker,
      [],
      now + 30_000 + BUS_GRACE_MS + 1
    );
    expect(expired).toEqual([]);
  });

  it("keeps a stable id across ETA drift and a stop handoff", () => {
    const now = 1_000_000;
    const tracker = createBusTracker();

    // Poll 1: bus on segment 0 -> 1.
    const etas1 = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now + 60_000).toISOString() }],
      [],
    ];
    const p1 = trackEstimatedBuses(
      tracker,
      estimateBusLocations(stops, null, etas1, now),
      now
    );
    expect(p1).toHaveLength(1);
    expect(p1[0].nextStopSeq).toBe(1);
    const id = p1[0].id;

    // Poll 2: ETA at stop 1 moves by 1 minute (old key would change).
    const now2 = now + 30_000;
    const etas2 = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now + 90_000).toISOString() }],
      [],
    ];
    const p2 = trackEstimatedBuses(
      tracker,
      estimateBusLocations(stops, null, etas2, now2),
      now2
    );
    expect(p2).toHaveLength(1);
    expect(p2[0].nextStopSeq).toBe(1);
    expect(p2[0].id).toBe(id);

    // Poll 3: bus crossed stop 1 and moves to segment 1 -> 2.
    const now3 = now + 65_000;
    const etas3 = [
      [{ eta: new Date(now - 60_000).toISOString() }],
      [{ eta: new Date(now + 5_000).toISOString() }],
      [{ eta: new Date(now + 95_000).toISOString() }],
    ];
    const p3 = trackEstimatedBuses(
      tracker,
      estimateBusLocations(stops, null, etas3, now3),
      now3
    );
    expect(p3).toHaveLength(1);
    expect(p3[0].nextStopSeq).toBe(2);
    expect(p3[0].id).toBe(id);
  });
});

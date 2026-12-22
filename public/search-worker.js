const R = 6371e3; // metres

const getDistance = (a, b) => {
  const φ1 = (a.lat * Math.PI) / 180;
  const φ2 = (b.lat * Math.PI) / 180;
  const Δφ = ((b.lat - a.lat) * Math.PI) / 180;
  const Δλ = ((b.lng - a.lng) * Math.PI) / 180;

  const aa =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(aa), Math.sqrt(1 - aa));
  return R * c;
};

// Fast equirectangular filter before computing exact haversine distance
const getStopsWithin = (stopList, stopIds, target, maxDist) => {
  const latPad = maxDist / 110540;
  const lngPad = maxDist / (111320 * Math.max(0.2, Math.cos((target.lat * Math.PI) / 180)));
  const hits = [];
  for (let i = 0; i < stopIds.length; i++) {
    const id = stopIds[i];
    const loc = stopList[id]?.location;
    if (!loc) continue;
    if (
      Math.abs(loc.lat - target.lat) > latPad ||
      Math.abs(loc.lng - target.lng) > lngPad
    ) {
      continue;
    }
    const dist = getDistance(loc, target);
    if (dist <= maxDist) {
      hits.push({ stopId: id, dist });
    }
  }
  return hits;
};

const pickCanonicalStops = (route) => {
  const entries = Object.entries(route.stops || {}).filter(
    ([, arr]) => Array.isArray(arr) && arr.length > 0
  );
  if (entries.length === 0) return { co: "", stops: [] };
  let best = entries[0];
  for (let i = 1; i < entries.length; i++) {
    if (entries[i][1].length > best[1].length) best = entries[i];
  }
  return { co: best[0], stops: best[1] };
};

const parseFare = (route, onIdx, isHoliday) => {
  const list =
    isHoliday && Array.isArray(route.faresHoliday) && route.faresHoliday.length > onIdx
      ? route.faresHoliday
      : route.fares;
  if (!Array.isArray(list) || list[onIdx] == null || list[onIdx] === "") {
    return null;
  }
  const num = parseFloat(String(list[onIdx]).replace(/[^0-9.]/g, ""));
  return Number.isFinite(num) ? num : null;
};

const estimateWalkMin = (meters) => Math.max(1, Math.round(meters / 75));

const estimateRideMin = (co, route, stopList, stops, on, off) => {
  const stopCount = Math.max(1, off - on);
  let dist = 0;
  let weightedTime = 0;
  for (let i = on; i < off; i++) {
    const a = stopList[stops[i]]?.location;
    const b = stopList[stops[i + 1]]?.location;
    if (!a || !b) continue;
    const seg = getDistance(a, b);
    dist += seg;
    if (co === "mtr") {
      weightedTime += seg / 800 + 0.6;
    } else if (co === "lightRail") {
      weightedTime += seg / 420 + 0.6;
    } else if (co && co.startsWith("gmb")) {
      const spd = seg > 1500 ? 650 : seg > 600 ? 450 : 350;
      weightedTime += seg / spd + 0.4;
    } else if (co === "sunferry" || co === "hkkf" || co === "fortuneferry") {
      weightedTime += seg / 420 + 0.8;
    } else {
      // Buses: express/highway segments move much faster than urban stops
      const spd = seg > 1500 ? 750 : seg > 600 ? 460 : 300;
      weightedTime += seg / spd + 0.6;
    }
  }

  // Prefer official full-route journey time (`jt`) when available (most KMB/CTB/NLB routes)
  const jtMin = Number(route?.jt);
  if (Number.isFinite(jtMin) && jtMin > 0 && stops.length > 1) {
    let totalDist = 0;
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stopList[stops[i]]?.location;
      const b = stopList[stops[i + 1]]?.location;
      if (a && b) totalDist += getDistance(a, b);
    }
    if (totalDist > 0 && dist > 0) {
      const distRatio = dist / totalDist;
      const stopRatio = stopCount / (stops.length - 1);
      const scaled = jtMin * (0.75 * distRatio + 0.25 * stopRatio);
      return Math.max(2, Math.round(scaled));
    }
  }

  if (weightedTime > 0) {
    return Math.max(2, Math.round(weightedTime));
  }
  return Math.max(2, Math.round(stopCount * 2.5));
};

const buildItinerary = (
  routeList,
  stopList,
  start,
  end,
  legsSpec,
  isHoliday
) => {
  const legs = [];
  let totalWalkMeters = 0;
  let totalRideMin = 0;
  let totalWalkMin = 0;
  let totalFare = 0;
  let hasAllFares = true;

  const firstSpec = legsSpec[0];
  const firstMeta = pickCanonicalStops(routeList[firstSpec.routeId]);
  const firstOnLoc = stopList[firstMeta.stops[firstSpec.on]].location;
  const startWalkM = Math.round(getDistance(start, firstOnLoc));
  const startWalkMin = estimateWalkMin(startWalkM);
  totalWalkMeters += startWalkM;
  totalWalkMin += startWalkMin;
  legs.push({
    type: "walk",
    from: start,
    to: firstOnLoc,
    distanceMeters: startWalkM,
    estMin: startWalkMin,
    labelKey: "origin",
  });

  for (let i = 0; i < legsSpec.length; i++) {
    const spec = legsSpec[i];
    const route = routeList[spec.routeId];
    const { co, stops } = pickCanonicalStops(route);
    const fare = parseFare(route, spec.on, isHoliday);
    if (fare === null) hasAllFares = false;
    else totalFare += fare;

    const estRideMin = estimateRideMin(
      co,
      route,
      stopList,
      stops,
      spec.on,
      spec.off
    );
    totalRideMin += estRideMin;

    const transitKey = `${spec.routeId}-${spec.on}-${spec.off}-${i}`;
    legs.push({
      type: "transit",
      key: transitKey,
      routeId: spec.routeId,
      route: route.route || spec.routeId.split("-")[0],
      co,
      on: spec.on,
      off: spec.off,
      stopIds: stops.slice(spec.on, spec.off + 1),
      stopCount: spec.off - spec.on,
      estRideMin,
      fare,
    });

    const offLoc = stopList[stops[spec.off]].location;
    if (i < legsSpec.length - 1) {
      const nextSpec = legsSpec[i + 1];
      const nextMeta = pickCanonicalStops(routeList[nextSpec.routeId]);
      const nextOnLoc = stopList[nextMeta.stops[nextSpec.on]].location;
      const xferM = Math.round(getDistance(offLoc, nextOnLoc));
      const xferMin = estimateWalkMin(xferM);
      totalWalkMeters += xferM;
      totalWalkMin += xferMin;
      legs.push({
        type: "walk",
        from: offLoc,
        to: nextOnLoc,
        distanceMeters: xferM,
        estMin: xferMin,
        labelKey: "transfer",
        warn: xferM > 200 ? "long-walk" : undefined,
      });
    } else {
      const endWalkM = Math.round(getDistance(offLoc, end));
      const endWalkMin = estimateWalkMin(endWalkM);
      totalWalkMeters += endWalkM;
      totalWalkMin += endWalkMin;
      legs.push({
        type: "walk",
        from: offLoc,
        to: end,
        distanceMeters: endWalkM,
        estMin: endWalkMin,
        labelKey: "dest",
      });
    }
  }

  const transfers = legsSpec.length - 1;
  const estTotalMin = totalWalkMin + totalRideMin + transfers * 4;
  const id = legsSpec.map((l) => `${l.routeId}:${l.on}-${l.off}`).join("|");

  return {
    id,
    estTotalMin,
    totalWalkMeters,
    totalFare: hasAllFares ? Math.round(totalFare * 10) / 10 : null,
    transfers,
    legs,
  };
};

// Best-per-route-key dedupe helper so we don't spam near-duplicate variants
const keepBestByKey = (items, keyFn, limit) => {
  const bestMap = new Map();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const k = keyFn(it);
    const prev = bestMap.get(k);
    if (
      !prev ||
      it.estTotalMin < prev.estTotalMin ||
      (it.estTotalMin === prev.estTotalMin && it.totalWalkMeters < prev.totalWalkMeters)
    ) {
      bestMap.set(k, it);
    }
  }
  return Array.from(bestMap.values())
    .sort((a, b) => a.estTotalMin - b.estTotalMin || a.totalWalkMeters - b.totalWalkMeters)
    .slice(0, limit);
};

// Base route key without serviceType noise? Keep exact routeId so fares/ETAs match
const routeChainKey = (it) =>
  it.legs
    .filter((l) => l.type === "transit")
    .map((l) => `${l.co}:${l.route}`)
    .join(">");

onmessage = (e) => {
  const {
    routeList,
    stopList,
    start,
    end,
    walkCapMeters = 500,
    transferWalkCapMeters,
    isHoliday = false,
  } = e.data || {};

  if (!routeList || !stopList || !start || !end) {
    postMessage({ type: "done", count: 0 });
    return;
  }

  const maxWalk = Math.max(200, Math.min(1200, walkCapMeters));
  const maxXferWalk =
    typeof transferWalkCapMeters === "number"
      ? transferWalkCapMeters
      : Math.min(maxWalk, 350);

  const stopIds = Object.keys(stopList);

  // Build route meta cache + stop -> [{ routeId, idx }] index
  const routeStopsCache = {};
  const stopToRoutes = {};

  const routeEntries = Object.entries(routeList);
  for (let r = 0; r < routeEntries.length; r++) {
    const [routeId, route] = routeEntries[r];
    if (!route || !route.stops) continue;
    const { co, stops } = pickCanonicalStops(route);
    if (!co || stops.length < 2) continue;
    routeStopsCache[routeId] = { co, stops };
    for (let idx = 0; idx < stops.length; idx++) {
      const sid = stops[idx];
      if (!stopList[sid]?.location) continue;
      if (!stopToRoutes[sid]) stopToRoutes[sid] = [];
      stopToRoutes[sid].push({ routeId, idx });
    }
  }

  // 1) Origin & destination nearby stops
  const startStops = getStopsWithin(stopList, stopIds, start, maxWalk);
  const endStops = getStopsWithin(stopList, stopIds, end, maxWalk);

  if (startStops.length === 0 || endStops.length === 0) {
    postMessage({ type: "done", count: 0 });
    return;
  }

  // Map routeId -> best (earliest valid on index, dist) near start
  const startRouteMap = {};
  for (let i = 0; i < startStops.length; i++) {
    const { stopId, dist } = startStops[i];
    const refs = stopToRoutes[stopId];
    if (!refs) continue;
    for (let j = 0; j < refs.length; j++) {
      const { routeId, idx } = refs[j];
      const prev = startRouteMap[routeId];
      if (!prev || dist < prev.dist || (dist === prev.dist && idx < prev.idx)) {
        // Keep the nearest start stop, store earliest index for that stop
        if (!prev) startRouteMap[routeId] = { idx, dist, options: [] };
        else if (dist < prev.dist) {
          prev.idx = idx;
          prev.dist = dist;
        }
        startRouteMap[routeId].options.push({ idx, dist });
      }
    }
  }

  // Map routeId -> nearest end stops
  const endRouteMap = {};
  for (let i = 0; i < endStops.length; i++) {
    const { stopId, dist } = endStops[i];
    const refs = stopToRoutes[stopId];
    if (!refs) continue;
    for (let j = 0; j < refs.length; j++) {
      const { routeId, idx } = refs[j];
      const prev = endRouteMap[routeId];
      if (!prev || dist < prev.dist) {
        endRouteMap[routeId] = { idx, dist, options: prev ? prev.options : [] };
      }
      endRouteMap[routeId].options.push({ idx, dist });
    }
  }

  // 2) Phase 1: Direct routes (0 transfers)
  const directCandidates = [];
  const directRouteSet = new Set();

  for (const routeId of Object.keys(startRouteMap)) {
    const endInfo = endRouteMap[routeId];
    if (!endInfo) continue;
    const startOpts = startRouteMap[routeId].options;
    const endOpts = endInfo.options;

    let bestPair = null;
    for (let a = 0; a < startOpts.length; a++) {
      const s = startOpts[a];
      for (let b = 0; b < endOpts.length; b++) {
        const t = endOpts[b];
        if (s.idx >= t.idx) continue;
        // Favor minimal walking + reasonable stop span
        const score = s.dist + t.dist + (t.idx - s.idx) * 20;
        if (!bestPair || score < bestPair.score) {
          bestPair = { on: s.idx, off: t.idx, score };
        }
      }
    }
    if (!bestPair) continue;
    directRouteSet.add(routeId);
    directCandidates.push(
      buildItinerary(
        routeList,
        stopList,
        start,
        end,
        [{ routeId, on: bestPair.on, off: bestPair.off }],
        isHoliday
      )
    );
  }

  const directResults = keepBestByKey(directCandidates, routeChainKey, 30);
  if (directResults.length > 0) {
    postMessage({ type: "result", phase: "direct", value: directResults });
  }

  // 3) Phase 2: 1-transfer routes (leg 1 -> short walk -> leg 2)
  // Build fast index of reachable end-route stops using spatial grid
  const CELL = Math.max(250, maxXferWalk);
  const refLat = start.lat;
  const mPerLat = 110540;
  const mPerLng = 111320 * Math.max(0.2, Math.cos((refLat * Math.PI) / 180));
  const toCellKey = (cx, cy) => `${cx},${cy}`;

  // Grid contains stops belonging to routes that can reach the destination
  const endGrid = new Map();
  const endRouteIds = Object.keys(endRouteMap);
  for (let i = 0; i < endRouteIds.length; i++) {
    const r2Id = endRouteIds[i];
    if (directRouteSet.has(r2Id)) continue;
    const { stops } = routeStopsCache[r2Id];
    const maxEndIdx = endRouteMap[r2Id].options.reduce(
      (mx, o) => (o.idx > mx ? o.idx : mx),
      -1
    );
    // Only need boarding stops strictly before the latest alighting stop
    for (let idx = 0; idx < maxEndIdx; idx++) {
      const sid = stops[idx];
      const loc = stopList[sid]?.location;
      if (!loc) continue;
      const cx = Math.floor((loc.lng * mPerLng) / CELL);
      const cy = Math.floor((loc.lat * mPerLat) / CELL);
      const key = toCellKey(cx, cy);
      let bucket = endGrid.get(key);
      if (!bucket) {
        bucket = [];
        endGrid.set(key, bucket);
      }
      bucket.push({ routeId: r2Id, idx, loc });
    }
  }

  // Track best transfer option per (r1, r2) pair
  const bestXferPairs = new Map();
  const directBestMin =
    directResults.length > 0 ? directResults[0].estTotalMin : Infinity;

  const startRouteIds = Object.keys(startRouteMap);
  for (let i = 0; i < startRouteIds.length; i++) {
    const r1Id = startRouteIds[i];
    if (directRouteSet.has(r1Id)) continue;
    const { stops: s1 } = routeStopsCache[r1Id];
    const s1Entry = startRouteMap[r1Id];
    const minStartIdx = s1Entry.options.reduce(
      (mn, o) => (o.idx < mn ? o.idx : mn),
      Infinity
    );

    // Sample stops along r1 after boarding
    for (let off1 = minStartIdx + 1; off1 < s1.length; off1++) {
      const sid = s1[off1];
      const loc1 = stopList[sid]?.location;
      if (!loc1) continue;
      const cx = Math.floor((loc1.lng * mPerLng) / CELL);
      const cy = Math.floor((loc1.lat * mPerLat) / CELL);

      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const bucket = endGrid.get(toCellKey(cx + dx, cy + dy));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const cand = bucket[b];
            const xferDist = getDistance(loc1, cand.loc);
            if (xferDist > maxXferWalk) continue;

            // Quick lower bound on exact pair key
            const r2Id = cand.routeId;
            const pairKey = `${r1Id}>${r2Id}`;
            const endInfo = endRouteMap[r2Id];
            // Pick best valid on1 strictly before off1
            let bestOn1 = -1;
            let bestOn1Dist = Infinity;
            for (let k = 0; k < s1Entry.options.length; k++) {
              const o = s1Entry.options[k];
              if (o.idx < off1 && o.dist < bestOn1Dist) {
                bestOn1 = o.idx;
                bestOn1Dist = o.dist;
              }
            }
            if (bestOn1 === -1) continue;

            // Pick best valid off2 strictly after on2
            let bestOff2 = -1;
            let bestOff2Dist = Infinity;
            for (let k = 0; k < endInfo.options.length; k++) {
              const o = endInfo.options[k];
              if (o.idx > cand.idx && o.dist < bestOff2Dist) {
                bestOff2 = o.idx;
                bestOff2Dist = o.dist;
              }
            }
            if (bestOff2 === -1) continue;

            const score =
              bestOn1Dist +
              xferDist * 1.4 +
              bestOff2Dist +
              (off1 - bestOn1 + bestOff2 - cand.idx) * 28;
            const prev = bestXferPairs.get(pairKey);
            if (!prev || score < prev.score) {
              bestXferPairs.set(pairKey, {
                r1Id,
                on1: bestOn1,
                off1,
                r2Id,
                on2: cand.idx,
                off2: bestOff2,
                score,
              });
            }
          }
        }
      }
    }
  }

  const transferCandidates = [];
  bestXferPairs.forEach((p) => {
    const it = buildItinerary(
      routeList,
      stopList,
      start,
      end,
      [
        { routeId: p.r1Id, on: p.on1, off: p.off1 },
        { routeId: p.r2Id, on: p.on2, off: p.off2 },
      ],
      isHoliday
    );
    // Skip absurdly slow transfers when a fast direct route already exists
    if (it.estTotalMin <= directBestMin + 28) {
      transferCandidates.push(it);
    }
  });

  const transferResults = keepBestByKey(transferCandidates, routeChainKey, 35);
  if (transferResults.length > 0) {
    postMessage({ type: "result", phase: "transfer", value: transferResults });
  }

  postMessage({
    type: "done",
    count: directResults.length + transferResults.length,
  });
};
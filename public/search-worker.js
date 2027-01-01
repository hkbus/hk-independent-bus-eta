const R = 6371e3; // metres
// Straight-line walking penalty relative to 1 min of riding (accounts for ~1.3x
// street detour plus riders preferring shorter walks over marginal ride savings).
const WALK_MIN_WEIGHT = 1.75;
// For non-rail routes (bus/minibus), ignore valid boarding/alighting stops more
// than this straight-line distance farther than the nearest valid stop (~120–140 m
// street walk), so loops don't bypass the stop right outside while equidistant
// stops (>200 m from origin/dest) can still be compared fairly.
const MAX_NON_NEAREST_BUS_STOP_DIST_DIFF = 100;
// Minimum perceived minutes a 1-transfer route reusing a direct route must save
// over that direct route (to allow genuine shortcuts like 259D -> 59M at BBI
// without flooding results with redundant transfers).
const DIRECT_BYPASS_MIN_SAVING = 3;

const filterValidBusStopOptions = (options, isRail, isValid) => {
  if (isRail || options.length <= 1) {
    const out = [];
    for (let i = 0; i < options.length; i++) {
      if (isValid(options[i])) out.push(options[i]);
    }
    return out;
  }
  let minDist = Infinity;
  const valid = [];
  for (let i = 0; i < options.length; i++) {
    const o = options[i];
    if (!isValid(o)) continue;
    valid.push(o);
    if (o.dist < minDist) minDist = o.dist;
  }
  if (valid.length <= 1) return valid;
  return valid.filter(
    (o) => o.dist - minDist <= MAX_NON_NEAREST_BUS_STOP_DIST_DIFF
  );
};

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

// Real-world paid-area & linked MTR interchange walking times (minutes) where
// straight-line station-center distance underestimates actual corridor length.
const MTR_TRANSFER_MIN = {
  "MEF|MEF": 7, // Mei Foo (TWL <-> TML long underground corridor)
  "AUS|KOW": 8, // Austin <-> Kowloon (footbridge / Elements)
  "CEN|HOK": 6, // Central <-> Hong Kong (moving-walkway concourse)
  "ETS|TST": 6, // East TST <-> TST (out-of-station subway)
  "QUB|QUB": 5, // Quarry Bay (ISL <-> TKL long escalator tunnel)
  "ADM|ADM": 4, // Admiralty (4-line mega-interchange)
  "HOM|HOM": 4, // Ho Man Tin (KTL <-> TML multi-level)
  "HUH|HUH": 4, // Hung Hom (EAL <-> TML multi-level)
  "KOT|KOT": 4, // Kowloon Tong (EAL <-> KTL corridor)
  "DIH|DIH": 3, // Diamond Hill (KTL <-> TML)
  "NAC|NAC": 3, // Nam Cheong (TCL <-> TML)
  "TAW|TAW": 3, // Tai Wai (EAL <-> TML)
  "LAK|LAK": 2, // Lai King (TWL <-> TCL cross-platform)
  "MOK|MOK": 2, // Mong Kok (cross-platform)
  "NOP|NOP": 2, // North Point (ISL <-> TKL)
  "PRE|PRE": 2, // Prince Edward (cross-platform)
  "TIK|TIK": 2, // Tiu Keng Leng (KTL <-> TKL cross-platform)
  "YAT|YAT": 2, // Yau Tong (KTL <-> TKL cross-platform)
  "YMT|YMT": 2, // Yau Ma Tei (cross-platform / 1-level)
};

const getMtrTransferWalkMin = (stopIdA, stopIdB, meters) => {
  const a = String(stopIdA || "").toUpperCase();
  const b = String(stopIdB || "").toUpperCase();
  const key = a <= b ? `${a}|${b}` : `${b}|${a}`;
  if (Object.prototype.hasOwnProperty.call(MTR_TRANSFER_MIN, key)) {
    return MTR_TRANSFER_MIN[key];
  }
  return Math.max(3, estimateWalkMin(meters));
};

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
      const spd = seg > 2500 ? 1200 : seg > 1200 ? 950 : 650;
      weightedTime += seg / spd + 0.6;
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

  let mtrToMtrTransfers = 0;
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
      route: route.route || spec.routeId.split("+")[0],
      co,
      on: spec.on,
      off: spec.off,
      stopIds: stops.slice(spec.on, spec.off + 1),
      stopCount: spec.off - spec.on,
      estRideMin,
      fare,
    });

    const offStopId = stops[spec.off];
    const offLoc = stopList[offStopId].location;
    if (i < legsSpec.length - 1) {
      const nextSpec = legsSpec[i + 1];
      const nextMeta = pickCanonicalStops(routeList[nextSpec.routeId]);
      const nextOnStopId = nextMeta.stops[nextSpec.on];
      const nextOnLoc = stopList[nextOnStopId].location;
      const xferM = Math.round(getDistance(offLoc, nextOnLoc));
      const isMtrTransfer = co === "mtr" && nextMeta.co === "mtr";
      if (isMtrTransfer) mtrToMtrTransfers++;
      const xferMin = isMtrTransfer
        ? getMtrTransferWalkMin(offStopId, nextOnStopId, xferM)
        : estimateWalkMin(xferM);
      totalWalkMeters += xferM;
      totalWalkMin += xferMin;
      legs.push({
        type: "walk",
        from: offLoc,
        to: nextOnLoc,
        distanceMeters: xferM,
        estMin: xferMin,
        labelKey: "transfer",
        ...(isMtrTransfer
          ? { isMtrTransfer: true }
          : xferM > 200
            ? { warn: "long-walk" }
            : {}),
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
  // MTR->MTR transfers already include realistic corridor walk time in xferMin,
  // so add a 2 min train wait instead of a 4 min street transfer buffer.
  const transferWaitMin =
    mtrToMtrTransfers * 2 + (transfers - mtrToMtrTransfers) * 4;
  const estTotalMin = totalWalkMin + totalRideMin + transferWaitMin;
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

// Keep exact routeId so different serviceType / branch variants are not collapsed
const routeChainKey = (it) =>
  it.legs
    .filter((l) => l.type === "transit")
    .map((l) => l.routeId)
    .join(">");

const getWeeklyTimestamp = (day, hhmm) =>
  day * 1440 + parseInt(hhmm.slice(0, 2), 10) * 60 + parseInt(hhmm.slice(2), 10);

const computeCumMin = (co, route, stopList, stops) => {
  const n = stops.length;
  const cum = new Array(n).fill(0);
  let totalDist = 0;
  const segDists = new Array(Math.max(0, n - 1)).fill(0);
  for (let i = 0; i < n - 1; i++) {
    const a = stopList[stops[i]]?.location;
    const b = stopList[stops[i + 1]]?.location;
    if (!a || !b) continue;
    const seg = getDistance(a, b);
    segDists[i] = seg;
    totalDist += seg;
  }
  const jtMin = Number(route?.jt);
  if (Number.isFinite(jtMin) && jtMin > 0 && totalDist > 0 && n > 1) {
    let accDist = 0;
    for (let i = 1; i < n; i++) {
      accDist += segDists[i - 1];
      cum[i] = jtMin * (0.75 * (accDist / totalDist) + 0.25 * (i / (n - 1)));
    }
    return cum;
  }
  let t = 0;
  for (let i = 1; i < n; i++) {
    const seg = segDists[i - 1];
    if (co === "mtr") {
      const spd = seg > 2500 ? 1200 : seg > 1200 ? 950 : 650;
      t += seg / spd + 0.6;
    } else if (co === "lightRail") {
      t += seg / 420 + 0.6;
    } else if (co && co.startsWith("gmb")) {
      const spd = seg > 1500 ? 650 : seg > 600 ? 450 : 350;
      t += seg / spd + 0.4;
    } else if (co === "sunferry" || co === "hkkf" || co === "fortuneferry") {
      t += seg / 420 + 0.8;
    } else {
      const spd = seg > 1500 ? 750 : seg > 600 ? 460 : 300;
      t += seg / spd + 0.6;
    }
    cum[i] = t;
  }
  return cum;
};

const HK_REF_LAT = 22.32;
const HK_M_PER_LAT = 110540;
const HK_M_PER_LNG =
  111320 * Math.max(0.2, Math.cos((HK_REF_LAT * Math.PI) / 180));
const STOP_GRID_CELL = 1200;
const TRIPLE_STRIDE = 8192;
const TRIPLE_STRIDE_SQ = TRIPLE_STRIDE * TRIPLE_STRIDE;

const toGridKey = (cx, cy) => (cx + 32768) * 65536 + (cy + 32768);

const isRailCo = (co) => co === "mtr" || co === "lightRail";
const railLineKey = (routeId, routeObj) =>
  String(routeObj?.route || routeId.split("+")[0] || "")
    .replace(/\*+$/, "")
    .toUpperCase();

// Precompile route.freq into flat [timeA, timeB, ...] weekly-minute intervals.
// Returns null when the route should always be treated as operating.
const compileFreqWindows = (freq, serviceDayMap) => {
  if (!freq || !serviceDayMap) return null;
  const entries = Object.entries(freq);
  if (entries.length === 0) return null;
  const out = [];
  for (let i = 0; i < entries.length; i++) {
    const [serviceId, startTimes] = entries[i];
    const days = serviceDayMap[serviceId];
    if (!days) return null;
    const ranges = Object.entries(startTimes || {});
    for (let d = 0; d < days.length; d++) {
      if (!Number(days[d])) continue;
      for (let r = 0; r < ranges.length; r++) {
        const [startTime, endSpec] = ranges[r];
        const timeA = getWeeklyTimestamp(d, startTime);
        let timeB = getWeeklyTimestamp(d, endSpec ? endSpec[0] : startTime);
        if (timeB < timeA) timeB += 1440;
        out.push(timeA, timeB);
      }
    }
  }
  return new Int32Array(out);
};

const isOperatingCompiled = (windows, target, rideEndPadMin = 0) => {
  if (windows === null) return true;
  if (target < 0) return true;
  const n = windows.length;
  const targetPlus = target + 10080;
  const targetMinus = target - 10080;
  for (let i = 0; i < n; i += 2) {
    const a = windows[i] - 100;
    const b = windows[i + 1] + 30 + rideEndPadMin;
    if (
      (a <= target && target <= b) ||
      (a <= targetPlus && targetPlus <= b) ||
      (a <= targetMinus && targetMinus <= b)
    ) {
      return true;
    }
  }
  return false;
};

const getStopsWithinGrid = (stopGrid, target, maxDist) => {
  const maxSq = maxDist * maxDist;
  const cx = Math.floor((target.lng * HK_M_PER_LNG) / STOP_GRID_CELL);
  const cy = Math.floor((target.lat * HK_M_PER_LAT) / STOP_GRID_CELL);
  const res = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = stopGrid.get(toGridKey(cx + dx, cy + dy));
      if (!bucket) continue;
      for (let i = 0; i < bucket.length; i++) {
        const s = bucket[i];
        const dxm = (s.loc.lng - target.lng) * HK_M_PER_LNG;
        const dym = (s.loc.lat - target.lat) * HK_M_PER_LAT;
        if (dxm * dxm + dym * dym <= maxSq * 1.04) {
          const dist = getDistance(s.loc, target);
          if (dist <= maxDist) {
            res.push({ stopId: s.sid, dist });
          }
        }
      }
    }
  }
  res.sort((a, b) => a.dist - b.dist);
  return res;
};

let dbState = null;

const initDbIndex = (routeList, stopList, serviceDayMap, dbVersion) => {
  const stopIds = Object.keys(stopList);
  const stopGrid = new Map();
  for (let i = 0; i < stopIds.length; i++) {
    const sid = stopIds[i];
    const loc = stopList[sid]?.location;
    if (!loc) continue;
    const key = toGridKey(
      Math.floor((loc.lng * HK_M_PER_LNG) / STOP_GRID_CELL),
      Math.floor((loc.lat * HK_M_PER_LAT) / STOP_GRID_CELL)
    );
    let bucket = stopGrid.get(key);
    if (!bucket) {
      bucket = [];
      stopGrid.set(key, bucket);
    }
    bucket.push({ sid, loc });
  }

  const routeEntries = Object.entries(routeList);
  const scheduledCoRoutes = new Set();
  for (let r = 0; r < routeEntries.length; r++) {
    const [, route] = routeEntries[r];
    if (route?.freq && route?.co?.[0] && route?.route) {
      scheduledCoRoutes.add(`${route.co[0]}:${route.route}`);
    }
  }

  const staticRoutes = [];
  const lineDestMap = new Map();
  let nextLineDestId = 1;
  for (let r = 0; r < routeEntries.length; r++) {
    const [routeId, route] = routeEntries[r];
    if (!route || !route.stops) continue;
    const primaryCo = route.co?.[0];
    // All KMB/CTB entries with freq:null also lack gtfsId, jt, and fares:
    // they are event/racecourse/special/orphan-duplicate services (e.g. PN12,
    // PB3, 945, SP*, 101R, 888, duplicate 962C/N962) with no defined schedule.
    // Skip internal/special Light Rail variants (SPR, 506P*, 507P*, 610P*,
    // 720*, 751*) so only regular scheduled Light Rail routes appear.
    if (
      primaryCo === "lightRail" &&
      (route.route === "SPR" || /\*$/.test(String(route.route || "")))
    ) {
      continue;
    }
    if (!route.freq && (primaryCo === "kmb" || primaryCo === "ctb")) {
      continue;
    }
    if (
      !route.freq &&
      primaryCo &&
      primaryCo !== "mtr" &&
      primaryCo !== "lightRail" &&
      scheduledCoRoutes.has(`${primaryCo}:${route.route}`)
    ) {
      continue;
    }
    const { co, stops } = pickCanonicalStops(route);
    if (!co || stops.length < 2) continue;
    const cumMin = computeCumMin(co, route, stopList, stops);
    const name = route.route || routeId.split("+")[0];
    const destEn = (route.dest?.en || "").trim().toLowerCase();
    let lineDestId = -1;
    if (destEn) {
      const ldKey = `${co}|${name}|${destEn}`;
      lineDestId = lineDestMap.get(ldKey);
      if (lineDestId === undefined) {
        lineDestId = nextLineDestId++;
        lineDestMap.set(ldKey, lineDestId);
      }
    }
    staticRoutes.push({
      rIdx: staticRoutes.length,
      routeId,
      route,
      freqWindows: compileFreqWindows(route.freq, serviceDayMap),
      co,
      stops,
      cumMin,
      name,
      destEn,
      lineDestId,
      line: isRailCo(co) ? railLineKey(routeId, route) : "",
    });
  }

  dbState = {
    dbVersion: dbVersion ?? null,
    routeList,
    stopList,
    serviceDayMap,
    stopIds,
    stopGrid,
    staticRoutes,
    railIndexCache: new Map(),
  };
};

const getRailTransferIndex = (db, maxXferWalk) => {
  const cached = db.railIndexCache.get(maxXferWalk);
  if (cached) return cached;

  const { stopList, staticRoutes } = db;
  const railStopSet = new Set();
  const stopToRailRoutes = new Map();
  const railLineByRoute = new Map();
  const coByRoute = new Map();

  for (let i = 0; i < staticRoutes.length; i++) {
    const entry = staticRoutes[i];
    if (!isRailCo(entry.co)) continue;
    railLineByRoute.set(entry.routeId, entry.line);
    coByRoute.set(entry.routeId, entry.co);
    const { stops, routeId } = entry;
    for (let idx = 0; idx < stops.length; idx++) {
      const sid = stops[idx];
      if (!stopList[sid]?.location) continue;
      railStopSet.add(sid);
      let list = stopToRailRoutes.get(sid);
      if (!list) {
        list = [];
        stopToRailRoutes.set(sid, list);
      }
      list.push({ routeId, idx });
    }
  }

  const railStopIds = Array.from(railStopSet);
  const maxXferWalkSq = maxXferWalk * maxXferWalk;
  const railTransfersByStop = new Map();
  for (let i = 0; i < railStopIds.length; i++) {
    const sidA = railStopIds[i];
    const locA = stopList[sidA].location;
    const bestByRoute = new Map();
    for (let j = 0; j < railStopIds.length; j++) {
      const sidB = railStopIds[j];
      let dist = 0;
      if (sidA !== sidB) {
        const locB = stopList[sidB].location;
        const dx = (locB.lng - locA.lng) * HK_M_PER_LNG;
        const dy = (locB.lat - locA.lat) * HK_M_PER_LAT;
        const dSq = dx * dx + dy * dy;
        if (dSq > maxXferWalkSq) continue;
        dist = Math.sqrt(dSq);
      }
      const entries = stopToRailRoutes.get(sidB);
      if (!entries) continue;
      for (let k = 0; k < entries.length; k++) {
        const rid = entries[k].routeId;
        const prev = bestByRoute.get(rid);
        if (!prev || dist < prev.dist) {
          bestByRoute.set(rid, {
            routeId: rid,
            onIdx: entries[k].idx,
            toSid: sidB,
            dist,
            line: railLineByRoute.get(rid),
            co: coByRoute.get(rid),
          });
        }
      }
    }
    if (bestByRoute.size > 0) {
      railTransfersByStop.set(sidA, Array.from(bestByRoute.values()));
    }
  }

  const built = {
    railStopIds,
    stopToRailRoutes,
    railLineByRoute,
    railTransfersByStop,
  };
  db.railIndexCache.set(maxXferWalk, built);
  return built;
};

const runSearch = (db, params) => {
  const {
    requestId,
    start,
    end,
    walkCapMeters = 800,
    transferWalkCapMeters,
    isHoliday = false,
    refTimeMs = null,
    isArriveBy = false,
  } = params;

  const emit = (msg) =>
    postMessage(requestId !== undefined ? { ...msg, requestId } : msg);

  if (!db || !start || !end) {
    emit({ type: "done", count: 0 });
    return;
  }

  const directWalkMeters = Math.round(getDistance(start, end));
  if (directWalkMeters < 20) {
    emit({ type: "done", count: 0 });
    return;
  }

  const { routeList, stopList, stopGrid, staticRoutes } = db;
  const maxWalk = Math.max(200, Math.min(1200, walkCapMeters));
  const maxXferWalk =
    typeof transferWalkCapMeters === "number"
      ? transferWalkCapMeters
      : Math.min(maxWalk, 450);

  let targetWts = -1;
  let isMtrOffHours = false;
  if (Number.isFinite(refTimeMs)) {
    const hkt = new Date(refTimeMs + 8 * 60 * 60 * 1000);
    const minOfDay = hkt.getUTCHours() * 60 + hkt.getUTCMinutes();
    targetWts = (isHoliday ? 0 : hkt.getUTCDay()) * 1440 + minOfDay;
    // Skip MTR during overnight engineering hours (01:00–04:29) on leave/now
    // searches so closed rail doesn't crowd out night-bus caps. Arrive-by
    // targets are exempt because boarding can still happen before 01:00; the
    // page filters every MTR leg by its actual boarding time (01:00–05:29).
    isMtrOffHours = !isArriveBy && minOfDay >= 60 && minOfDay < 270;
  }

  // Build active route cache + stop -> [{ routeId, idx }] index from precomputed static routes
  const routeStopsCache = {};
  const stopToRoutes = {};

  for (let r = 0; r < staticRoutes.length; r++) {
    const entry = staticRoutes[r];
    if (isMtrOffHours && entry.co === "mtr") {
      continue;
    }
    const fullRideMin =
      entry.cumMin.length > 0
        ? Math.ceil(entry.cumMin[entry.cumMin.length - 1])
        : 0;
    if (!isOperatingCompiled(entry.freqWindows, targetWts, fullRideMin)) {
      continue;
    }
    const { routeId, co, stops, cumMin, rIdx, lineDestId } = entry;
    routeStopsCache[routeId] = { co, stops, cumMin, rIdx, lineDestId };
    for (let idx = 0; idx < stops.length; idx++) {
      const sid = stops[idx];
      if (!stopList[sid]?.location) continue;
      if (!stopToRoutes[sid]) stopToRoutes[sid] = [];
      stopToRoutes[sid].push({ routeId, idx });
    }
  }

  // 1) Origin & destination nearby stops via precomputed spatial grid
  const startStops = getStopsWithinGrid(stopGrid, start, maxWalk);
  const endStops = getStopsWithinGrid(stopGrid, end, maxWalk);

  if (directWalkMeters >= 20 && directWalkMeters <= 2500) {
    const directWalkMin = estimateWalkMin(directWalkMeters);
    emit({
      type: "result",
      phase: "direct",
      value: [
        {
          id: "walk-direct",
          estTotalMin: directWalkMin,
          totalWalkMeters: directWalkMeters,
          totalFare: 0,
          transfers: 0,
          legs: [
            {
              type: "walk",
              from: start,
              to: end,
              distanceMeters: directWalkMeters,
              estMin: directWalkMin,
              labelKey: "origin",
            },
          ],
        },
      ],
    });
  }

  if (startStops.length === 0 || endStops.length === 0) {
    emit({ type: "done", count: 0 });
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
      if (!prev) {
        startRouteMap[routeId] = { idx, dist, options: [] };
      } else if (dist < prev.dist || (dist === prev.dist && idx < prev.idx)) {
        prev.idx = idx;
        prev.dist = dist;
      }
      startRouteMap[routeId].options.push({ idx, dist });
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
  const directScoreByRoute = new Map();

  for (const routeId of Object.keys(startRouteMap)) {
    const endInfo = endRouteMap[routeId];
    if (!endInfo) continue;
    const { co, cumMin } = routeStopsCache[routeId];
    const isRail = isRailCo(co);
    const startOpts = startRouteMap[routeId].options;
    const endOpts = endInfo.options;

    let maxEndIdx = -1;
    for (let b = 0; b < endOpts.length; b++) {
      if (endOpts[b].idx > maxEndIdx) maxEndIdx = endOpts[b].idx;
    }
    const validStartOpts = filterValidBusStopOptions(
      startOpts,
      isRail,
      (s) => s.idx < maxEndIdx
    );
    if (validStartOpts.length === 0) continue;

    let minStartIdx = Infinity;
    for (let a = 0; a < validStartOpts.length; a++) {
      if (validStartOpts[a].idx < minStartIdx) {
        minStartIdx = validStartOpts[a].idx;
      }
    }
    const validEndOpts = filterValidBusStopOptions(
      endOpts,
      isRail,
      (t) => t.idx > minStartIdx
    );

    let bestPair = null;
    for (let a = 0; a < validStartOpts.length; a++) {
      const s = validStartOpts[a];
      for (let b = 0; b < validEndOpts.length; b++) {
        const t = validEndOpts[b];
        if (s.idx >= t.idx) continue;
        // Weight straight-line walking higher than ride minutes (matches Phases 2-4)
        const score =
          ((s.dist + t.dist) / 75) * WALK_MIN_WEIGHT +
          (cumMin[t.idx] - cumMin[s.idx]);
        if (!bestPair || score < bestPair.score) {
          bestPair = { on: s.idx, off: t.idx, score };
        }
      }
    }
    if (!bestPair) continue;
    directRouteSet.add(routeId);
    directScoreByRoute.set(routeId, bestPair.score);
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
    emit({ type: "result", phase: "direct", value: directResults });
  }

  // 3) Phase 2: 1-transfer routes (leg 1 -> short walk -> leg 2)
  // Build fast index of reachable end-route stops using spatial grid
  const CELL = Math.max(250, maxXferWalk);
  const refLat = start.lat;
  const mPerLat = 110540;
  const mPerLng = 111320 * Math.max(0.2, Math.cos((refLat * Math.PI) / 180));
  const toCellKey = toGridKey;

  // Grid contains stops belonging to routes that can reach the destination
  const endGrid = new Map();
  const endRouteIds = Object.keys(endRouteMap);
  for (let i = 0; i < endRouteIds.length; i++) {
    const r2Id = endRouteIds[i];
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

  const maxXferWalkSq = maxXferWalk * maxXferWalk;
  const flatDistSq = (a, b) => {
    const dx = (b.lng - a.lng) * mPerLng;
    const dy = (b.lat - a.lat) * mPerLat;
    return dx * dx + dy * dy;
  };

  const isSameLineSameDest = (idA, idB) => {
    if (idA === idB) return true;
    const a = routeStopsCache[idA];
    const b = routeStopsCache[idB];
    return Boolean(a && b && a.lineDestId !== -1 && a.lineDestId === b.lineDestId);
  };
  const hasRedundantRailLeg = (fullLegs) => {
    for (let i = 0; i < fullLegs.length - 1; i++) {
      const a = fullLegs[i];
      const b = fullLegs[i + 1];
      const ra = routeStopsCache[a.routeId];
      const rb = routeStopsCache[b.routeId];
      if (!ra || !rb || !isRailCo(ra.co) || !isRailCo(rb.co)) continue;
      if (isSameLineSameDest(a.routeId, b.routeId)) return true;
      const onStopA = ra.stops[a.on];
      for (let k = 0; k <= b.off; k++) {
        if (rb.stops[k] === onStopA) return true;
      }
      const offStopB = rb.stops[b.off];
      for (let k = a.on; k < ra.stops.length; k++) {
        if (ra.stops[k] === offStopB) return true;
      }
    }
    return false;
  };

  // Track best transfer option per (r1, r2) pair
  const bestXferPairs = new Map();
  const directBestMin =
    directResults.length > 0 ? directResults[0].estTotalMin : Infinity;

  const startRouteIds = Object.keys(startRouteMap);
  for (let i = 0; i < startRouteIds.length; i++) {
    const r1Id = startRouteIds[i];
    const { stops: s1, cumMin: cum1 } = routeStopsCache[r1Id];
    const s1Entry = startRouteMap[r1Id];
    const directScore1 = directScoreByRoute.get(r1Id);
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
            const dSq = flatDistSq(loc1, cand.loc);
            if (dSq > maxXferWalkSq) continue;
            const xferDist = Math.sqrt(dSq);

            // Quick lower bound on exact pair key
            const r2Id = cand.routeId;
            if (isSameLineSameDest(r1Id, r2Id)) continue;
            const pairKey = `${r1Id}>${r2Id}`;
            const endInfo = endRouteMap[r2Id];
            const cum2 = routeStopsCache[r2Id].cumMin;
            const isRail1 = isRailCo(routeStopsCache[r1Id].co);
            const validOn1 = filterValidBusStopOptions(
              s1Entry.options,
              isRail1,
              (o) => o.idx < off1
            );
            // Pick best valid on1 strictly before off1 (weighted walk + ride minutes)
            let bestOn1 = -1;
            let bestOn1Dist = Infinity;
            let bestOn1Cost = Infinity;
            for (let k = 0; k < validOn1.length; k++) {
              const o = validOn1[k];
              const cost =
                (o.dist / 75) * WALK_MIN_WEIGHT + (cum1[off1] - cum1[o.idx]);
              if (cost < bestOn1Cost) {
                bestOn1Cost = cost;
                bestOn1 = o.idx;
                bestOn1Dist = o.dist;
              }
            }
            if (bestOn1 === -1) continue;

            const isRail2 = isRailCo(routeStopsCache[r2Id].co);
            const validOff2 = filterValidBusStopOptions(
              endInfo.options,
              isRail2,
              (o) => o.idx > cand.idx
            );
            // Pick best valid off2 strictly after on2 (weighted walk + ride minutes)
            let bestOff2 = -1;
            let bestOff2Dist = Infinity;
            let bestOff2Cost = Infinity;
            for (let k = 0; k < validOff2.length; k++) {
              const o = validOff2[k];
              const cost =
                (o.dist / 75) * WALK_MIN_WEIGHT +
                (cum2[o.idx] - cum2[cand.idx]);
              if (cost < bestOff2Cost) {
                bestOff2Cost = cost;
                bestOff2 = o.idx;
                bestOff2Dist = o.dist;
              }
            }
            if (bestOff2 === -1) continue;

            const isMtrPair =
              routeStopsCache[r1Id].co === "mtr" &&
              routeStopsCache[r2Id].co === "mtr";
            const xferPenalty = isMtrPair
              ? getMtrTransferWalkMin(
                  s1[off1],
                  routeStopsCache[r2Id].stops[cand.idx],
                  xferDist
                ) * 75
              : xferDist * 1.4;
            const score =
              (bestOn1Dist + bestOff2Dist) * WALK_MIN_WEIGHT +
              xferPenalty +
              (cum1[off1] - cum1[bestOn1] + cum2[bestOff2] - cum2[cand.idx]) *
                75;
            const directScore2 = directScoreByRoute.get(r2Id);
            const minDirectRef = Math.min(
              directScore1 !== undefined ? directScore1 : Infinity,
              directScore2 !== undefined ? directScore2 : Infinity
            );
            if (
              minDirectRef !== Infinity &&
              score / 75 + DIRECT_BYPASS_MIN_SAVING >= minDirectRef
            ) {
              continue;
            }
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
    const legs = [
      { routeId: p.r1Id, on: p.on1, off: p.off1 },
      { routeId: p.r2Id, on: p.on2, off: p.off2 },
    ];
    if (hasRedundantRailLeg(legs)) return;
    const it = buildItinerary(
      routeList,
      stopList,
      start,
      end,
      legs,
      isHoliday
    );
    // Skip absurdly slow transfers when a fast direct route already exists
    if (it.estTotalMin <= directBestMin + 28) {
      transferCandidates.push(it);
    }
  });

  const transferResults = keepBestByKey(transferCandidates, routeChainKey, 35);
  if (transferResults.length > 0) {
    emit({ type: "result", phase: "transfer", value: transferResults });
  }

  // 4) Phase 3: 2-transfer routes (3 legs: r1 -> r2 -> r3) via O(total_stops)
  // meet-in-the-middle. Skipped when a very fast direct route already exists.
  const transferBestMin =
    transferResults.length > 0 ? transferResults[0].estTotalMin : Infinity;
  let transfer2Results = [];
  const shouldRunPhase3 =
    !(directResults.length > 0 && directBestMin <= 18) &&
    !(transferResults.length >= 3 && transferBestMin <= 22);

  if (shouldRunPhase3) {
    const modeBucket = (co) => {
      if (co === "mtr") return "mtr";
      if (co === "lightRail") return "lr";
      if (co && co.startsWith("gmb")) return "gmb";
      if (co === "sunferry" || co === "hkkf" || co === "fortuneferry") {
        return "ferry";
      }
      return "bus";
    };

    const insertBestPerStop = (map, sid, entry) => {
      let arr = map.get(sid);
      if (!arr) {
        map.set(sid, [entry]);
        return;
      }
      const sameModeIdx = arr.findIndex((x) => x.mode === entry.mode);
      if (sameModeIdx !== -1) {
        if (entry.cost < arr[sameModeIdx].cost) {
          arr[sameModeIdx] = entry;
        }
        return;
      }
      if (arr.length < 3) {
        arr.push(entry);
      } else {
        let worstIdx = 0;
        for (let k = 1; k < arr.length; k++) {
          if (arr[k].cost > arr[worstIdx].cost) worstIdx = k;
        }
        if (entry.cost < arr[worstIdx].cost) {
          arr[worstIdx] = entry;
        }
      }
    };

    // Stops reachable after riding 1 leg from start (cost in minutes)
    const startReachByStop = new Map();
    for (let i = 0; i < startRouteIds.length; i++) {
      const r1Id = startRouteIds[i];
      if (directRouteSet.has(r1Id)) continue;
      const {
        co: co1,
        stops: s1,
        cumMin: cum1,
        rIdx: r1Idx,
        lineDestId: ld1,
      } = routeStopsCache[r1Id];
      const m1 = modeBucket(co1);
      const opts = startRouteMap[r1Id].options;
      const minStartIdx = opts.reduce((mn, o) => (o.idx < mn ? o.idx : mn), Infinity);
      for (let off1 = minStartIdx + 1; off1 < s1.length; off1++) {
        const sid = s1[off1];
        if (!stopList[sid]?.location) continue;
        let bestOn1 = -1;
        let bestCost = Infinity;
        for (let k = 0; k < opts.length; k++) {
          const o = opts[k];
          if (o.idx < off1) {
            const c = o.dist / 75 + (cum1[off1] - cum1[o.idx]);
            if (c < bestCost) {
              bestOn1 = o.idx;
              bestCost = c;
            }
          }
        }
        if (bestOn1 === -1) continue;
        insertBestPerStop(startReachByStop, sid, {
          routeId: r1Id,
          rIdx: r1Idx,
          lineDestId: ld1,
          mode: m1,
          on: bestOn1,
          off: off1,
          cost: bestCost,
        });
      }
    }

    // Stops from which 1 leg reaches end (cost in minutes)
    const endReachByStop = new Map();
    for (let i = 0; i < endRouteIds.length; i++) {
      const r3Id = endRouteIds[i];
      if (directRouteSet.has(r3Id)) continue;
      const {
        co: co3,
        stops: s3,
        cumMin: cum3,
        rIdx: r3Idx,
        lineDestId: ld3,
      } = routeStopsCache[r3Id];
      const m3 = modeBucket(co3);
      const opts = endRouteMap[r3Id].options;
      const maxEndIdx = opts.reduce((mx, o) => (o.idx > mx ? o.idx : mx), -1);
      for (let on3 = 0; on3 < maxEndIdx; on3++) {
        const sid = s3[on3];
        if (!stopList[sid]?.location) continue;
        let bestOff3 = -1;
        let bestCost = Infinity;
        for (let k = 0; k < opts.length; k++) {
          const o = opts[k];
          if (o.idx > on3) {
            const c = o.dist / 75 + (cum3[o.idx] - cum3[on3]);
            if (c < bestCost) {
              bestOff3 = o.idx;
              bestCost = c;
            }
          }
        }
        if (bestOff3 === -1) continue;
        insertBestPerStop(endReachByStop, sid, {
          routeId: r3Id,
          rIdx: r3Idx,
          lineDestId: ld3,
          mode: m3,
          on: on3,
          off: bestOff3,
          cost: bestCost,
        });
      }
    }

    const indexStopMapToGrid = (stopMap) => {
      const grid = new Map();
      stopMap.forEach((entries, sid) => {
        const loc = stopList[sid]?.location;
        if (!loc) return;
        const cx = Math.floor((loc.lng * mPerLng) / CELL);
        const cy = Math.floor((loc.lat * mPerLat) / CELL);
        const key = toCellKey(cx, cy);
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push({ sid, loc, entries });
      });
      return grid;
    };

    const startReachGrid = indexStopMapToGrid(startReachByStop);
    const endReachGrid = indexStopMapToGrid(endReachByStop);

    const bestTriples = new Map();
    const MAX_PREFIXES = 4;
    const MAX_RAIL_PREFIXES = 2;
    const upsertPrefix = (list, maxLen, cand) => {
      const r1Idx = cand.r1Idx;
      for (let k = 0; k < list.length; k++) {
        if (list[k].r1Idx === r1Idx) {
          if (cand.normCost < list[k].normCost) list[k] = cand;
          return;
        }
      }
      if (list.length < maxLen) {
        list.push(cand);
        return;
      }
      let worstIdx = 0;
      for (let k = 1; k < list.length; k++) {
        if (list[k].normCost > list[worstIdx].normCost) {
          worstIdx = k;
        }
      }
      if (cand.normCost < list[worstIdx].normCost) {
        list[worstIdx] = cand;
      }
    };
    const tryPrefixList = (
      prefixes,
      suf,
      r2Id,
      r2BaseKey,
      cum2i,
      off2,
      xfer2Min
    ) => {
      const r3Idx = suf.rIdx;
      const ld3 = suf.lineDestId;
      const tailCost = cum2i + xfer2Min + suf.cost;
      const r23Key = r2BaseKey + r3Idx;
      for (let pIdx = 0; pIdx < prefixes.length; pIdx++) {
        const pre = prefixes[pIdx];
        if (pre.on2 >= off2) continue;
        if (
          pre.r1Idx === r3Idx ||
          (ld3 !== -1 && pre.lineDestId === ld3)
        ) {
          continue;
        }
        const totalCost = pre.normCost + tailCost;
        const tripleKey = pre.r1Idx * TRIPLE_STRIDE_SQ + r23Key;
        const prev = bestTriples.get(tripleKey);
        if (!prev || totalCost < prev.cost) {
          bestTriples.set(tripleKey, {
            r1Id: pre.r1Id,
            on1: pre.on1,
            off1: pre.off1,
            r2Id,
            on2: pre.on2,
            off2,
            r3Id: suf.routeId,
            on3: suf.on,
            off3: suf.off,
            cost: totalCost,
          });
        }
      }
    };
    const allRouteIds = Object.keys(routeStopsCache);
    for (let r = 0; r < allRouteIds.length; r++) {
      const r2Id = allRouteIds[r];
      if (directRouteSet.has(r2Id)) continue;
      if (startRouteMap[r2Id] && endRouteMap[r2Id]) continue;
      const {
        co: co2,
        stops: s2,
        cumMin: cum2,
        rIdx: r2Idx,
        lineDestId: ld2,
      } = routeStopsCache[r2Id];
      const r2IsMtr = co2 === "mtr";
      const r2BaseKey = r2Idx * TRIPLE_STRIDE;

      const bestPrefixes = []; // top 4 distinct r1 prefixes seen before current index
      const bestRailPrefixes = []; // reserved top 2 MTR/Light Rail r1 prefixes

      for (let i = 0; i < s2.length; i++) {
        const sid2 = s2[i];
        const loc = stopList[sid2]?.location;
        if (!loc) continue;
        const cx = Math.floor((loc.lng * mPerLng) / CELL);
        const cy = Math.floor((loc.lat * mPerLat) / CELL);

        // Combine current best prefixes with suffixes reachable at stop i
        if (bestPrefixes.length > 0 || bestRailPrefixes.length > 0) {
          const cum2i = cum2[i];
          for (let dx = -1; dx <= 1; dx++) {
            const gx = cx + dx;
            for (let dy = -1; dy <= 1; dy++) {
              const eBucket = endReachGrid.get(toCellKey(gx, cy + dy));
              if (!eBucket) continue;
              for (let b = 0; b < eBucket.length; b++) {
                const { sid: sid3, loc: loc3, entries } = eBucket[b];
                const dSq2 = flatDistSq(loc, loc3);
                if (dSq2 > maxXferWalkSq) continue;
                const d2 = Math.sqrt(dSq2);
                const xfer2Default = d2 / 75 + 4;
                for (let eIdx = 0; eIdx < entries.length; eIdx++) {
                  const suf = entries[eIdx];
                  if (
                    suf.rIdx === r2Idx ||
                    (ld2 !== -1 && suf.lineDestId === ld2)
                  ) {
                    continue;
                  }
                  const xfer2Min =
                    r2IsMtr && suf.mode === "mtr"
                      ? getMtrTransferWalkMin(sid2, sid3, d2) + 2
                      : xfer2Default;
                  if (bestPrefixes.length > 0) {
                    tryPrefixList(
                      bestPrefixes,
                      suf,
                      r2Id,
                      r2BaseKey,
                      cum2i,
                      i,
                      xfer2Min
                    );
                  }
                  if (bestRailPrefixes.length > 0) {
                    tryPrefixList(
                      bestRailPrefixes,
                      suf,
                      r2Id,
                      r2BaseKey,
                      cum2i,
                      i,
                      xfer2Min
                    );
                  }
                }
              }
            }
          }
        }

        // Update best prefixes boarding r2 at stop i
        const cum2i = cum2[i];
        for (let dx = -1; dx <= 1; dx++) {
          const gx = cx + dx;
          for (let dy = -1; dy <= 1; dy++) {
            const sBucket = startReachGrid.get(toCellKey(gx, cy + dy));
            if (!sBucket) continue;
            for (let b = 0; b < sBucket.length; b++) {
              const { sid: sid1, loc: loc1, entries } = sBucket[b];
              const dSq1 = flatDistSq(loc1, loc);
              if (dSq1 > maxXferWalkSq) continue;
              const d1 = Math.sqrt(dSq1);
              const xfer1Default = d1 / 75 + 4;
              for (let eIdx = 0; eIdx < entries.length; eIdx++) {
                const pre = entries[eIdx];
                if (
                  pre.rIdx === r2Idx ||
                  (ld2 !== -1 && pre.lineDestId === ld2)
                ) {
                  continue;
                }
                const xfer1Min =
                  r2IsMtr && pre.mode === "mtr"
                    ? getMtrTransferWalkMin(sid1, sid2, d1) + 2
                    : xfer1Default;
                const cand = {
                  r1Id: pre.routeId,
                  r1Idx: pre.rIdx,
                  lineDestId: pre.lineDestId,
                  on1: pre.on,
                  off1: pre.off,
                  on2: i,
                  normCost: pre.cost + xfer1Min - cum2i,
                };
                upsertPrefix(bestPrefixes, MAX_PREFIXES, cand);
                if (pre.mode === "mtr" || pre.mode === "lr") {
                  upsertPrefix(bestRailPrefixes, MAX_RAIL_PREFIXES, cand);
                }
              }
            }
          }
        }
      }
    }

    const sortedTriples = Array.from(bestTriples.values())
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 350);
    const maxAllowed3LegMin = Math.min(
      directBestMin + 30,
      transferBestMin + 25
    );
    const hasBaseline =
      directResults.length > 0 || transferResults.length > 0;
    const transfer2Candidates = [];
    for (let i = 0; i < sortedTriples.length; i++) {
      const t = sortedTriples[i];
      const legs = [
        { routeId: t.r1Id, on: t.on1, off: t.off1 },
        { routeId: t.r2Id, on: t.on2, off: t.off2 },
        { routeId: t.r3Id, on: t.on3, off: t.off3 },
      ];
      if (hasRedundantRailLeg(legs)) continue;
      const it = buildItinerary(
        routeList,
        stopList,
        start,
        end,
        legs,
        isHoliday
      );
      if (!hasBaseline || it.estTotalMin <= maxAllowed3LegMin) {
        transfer2Candidates.push(it);
      }
    }

    transfer2Results = keepBestByKey(transfer2Candidates, routeChainKey, 40);
    if (transfer2Results.length > 0) {
      emit({
        type: "result",
        phase: "transfer2",
        value: transfer2Results,
      });
    }
  }

  // 5) Phase 4: Rail-anchored 3- and 4-transfer routes (4–5 legs where at least
  // 2 legs are MTR or Light Rail). Covers pure rail (4–5 legs), feeder + 3–4
  // rail, 3–4 rail + last-mile, feeder + 2–3 rail + last-mile itineraries.
  let railResults = [];
  const transfer2BestMin =
    transfer2Results.length > 0 ? transfer2Results[0].estTotalMin : Infinity;
  const bestSoFar = Math.min(directBestMin, transferBestMin, transfer2BestMin);
  const hasAnyBaseline =
    directResults.length > 0 ||
    transferResults.length > 0 ||
    transfer2Results.length > 0;
  const shouldRunRailPhase =
    !(directResults.length > 0 && directBestMin <= 18) &&
    !(transferResults.length >= 2 && transferBestMin <= 20);

  if (shouldRunRailPhase) {
    const {
      railStopIds,
      stopToRailRoutes,
      railLineByRoute,
      railTransfersByStop,
    } = getRailTransferIndex(db, maxXferWalk);

    // Index rail stops on the spatial grid for O(1) feeder/last-mile lookup
    const railStopGrid = new Map();
    for (let i = 0; i < railStopIds.length; i++) {
      const sid = railStopIds[i];
      const loc = stopList[sid].location;
      const key = toCellKey(
        Math.floor((loc.lng * mPerLng) / CELL),
        Math.floor((loc.lat * mPerLat) / CELL)
      );
      let bucket = railStopGrid.get(key);
      if (!bucket) {
        bucket = [];
        railStopGrid.set(key, bucket);
      }
      bucket.push({ sid, loc });
    }

    const pushBestFeeder = (map, railSid, entry, maxPerStop = 2) => {
      let arr = map.get(railSid);
      if (!arr) {
        map.set(railSid, [entry]);
        return;
      }
      const sameIdx = arr.findIndex((x) => x.routeId === entry.routeId);
      if (sameIdx !== -1) {
        if (entry.cost < arr[sameIdx].cost) arr[sameIdx] = entry;
        return;
      }
      if (arr.length < maxPerStop) {
        arr.push(entry);
        return;
      }
      let worstIdx = 0;
      for (let k = 1; k < arr.length; k++) {
        if (arr[k].cost > arr[worstIdx].cost) worstIdx = k;
      }
      if (entry.cost < arr[worstIdx].cost) arr[worstIdx] = entry;
    };

    const maxAllowedRailMin = hasAnyBaseline ? bestSoFar + 30 : Infinity;

    // Non-rail 1-leg feeders from start -> rail stop (best 2 per rail stop)
    const startFeedersByRailStop = new Map();
    for (let i = 0; i < startRouteIds.length; i++) {
      const rid = startRouteIds[i];
      if (directRouteSet.has(rid)) continue;
      const { co, stops, cumMin } = routeStopsCache[rid];
      if (isRailCo(co)) continue;
      const opts = startRouteMap[rid].options;
      const minStartIdx = opts.reduce((mn, o) => (o.idx < mn ? o.idx : mn), Infinity);
      for (let off = minStartIdx + 1; off < stops.length; off++) {
        const sid = stops[off];
        const loc = stopList[sid]?.location;
        if (!loc) continue;
        const validOpts = filterValidBusStopOptions(
          opts,
          false,
          (o) => o.idx < off
        );
        let bestOn = -1;
        let bestRideCost = Infinity;
        for (let k = 0; k < validOpts.length; k++) {
          const o = validOpts[k];
          const c = (o.dist / 75) * WALK_MIN_WEIGHT + (cumMin[off] - cumMin[o.idx]);
          if (c < bestRideCost) {
            bestOn = o.idx;
            bestRideCost = c;
          }
        }
        if (bestOn === -1 || bestRideCost > maxAllowedRailMin) continue;
        const cx = Math.floor((loc.lng * mPerLng) / CELL);
        const cy = Math.floor((loc.lat * mPerLat) / CELL);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const bucket = railStopGrid.get(toCellKey(cx + dx, cy + dy));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const { sid: rSid, loc: rLoc } = bucket[b];
              const dSq = flatDistSq(loc, rLoc);
              if (dSq > maxXferWalkSq) continue;
              const cost = bestRideCost + Math.sqrt(dSq) / 75 + 4;
              if (cost > maxAllowedRailMin) continue;
              pushBestFeeder(startFeedersByRailStop, rSid, {
                routeId: rid,
                on: bestOn,
                off,
                cost,
              });
            }
          }
        }
      }
    }

    // Non-rail 1-leg last-mile routes from rail stop -> end (best 2 per rail stop)
    const endFeedersByRailStop = new Map();
    for (let i = 0; i < endRouteIds.length; i++) {
      const rid = endRouteIds[i];
      if (directRouteSet.has(rid)) continue;
      const { co, stops, cumMin } = routeStopsCache[rid];
      if (isRailCo(co)) continue;
      const opts = endRouteMap[rid].options;
      const maxEndIdx = opts.reduce((mx, o) => (o.idx > mx ? o.idx : mx), -1);
      for (let on = 0; on < maxEndIdx; on++) {
        const sid = stops[on];
        const loc = stopList[sid]?.location;
        if (!loc) continue;
        const validOpts = filterValidBusStopOptions(
          opts,
          false,
          (o) => o.idx > on
        );
        let bestOff = -1;
        let bestRideCost = Infinity;
        for (let k = 0; k < validOpts.length; k++) {
          const o = validOpts[k];
          const c = (o.dist / 75) * WALK_MIN_WEIGHT + (cumMin[o.idx] - cumMin[on]);
          if (c < bestRideCost) {
            bestOff = o.idx;
            bestRideCost = c;
          }
        }
        if (bestOff === -1 || bestRideCost > maxAllowedRailMin) continue;
        const cx = Math.floor((loc.lng * mPerLng) / CELL);
        const cy = Math.floor((loc.lat * mPerLat) / CELL);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            const bucket = railStopGrid.get(toCellKey(cx + dx, cy + dy));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const { sid: rSid, loc: rLoc } = bucket[b];
              const dSq = flatDistSq(loc, rLoc);
              if (dSq > maxXferWalkSq) continue;
              const cost = bestRideCost + Math.sqrt(dSq) / 75 + 4;
              if (cost > maxAllowedRailMin) continue;
              pushBestFeeder(endFeedersByRailStop, rSid, {
                routeId: rid,
                on,
                off: bestOff,
                cost,
              });
            }
          }
        }
      }
    }

    const endRailMap = new Map();
    for (let i = 0; i < endRouteIds.length; i++) {
      const rid = endRouteIds[i];
      if (!isRailCo(routeStopsCache[rid]?.co)) continue;
      endRailMap.set(rid, endRouteMap[rid].options);
    }

    if (endRailMap.size > 0 || endFeedersByRailStop.size > 0) {
      const startRailIds = startRouteIds.filter((rid) =>
        isRailCo(routeStopsCache[rid]?.co)
      );

      // Admissible A* lower bound (minutes) using MTR express cruise speed
      const heuristicCache = new Map();
      const heuristicMin = (sid) => {
        let h = heuristicCache.get(sid);
        if (h === undefined) {
          const loc = stopList[sid]?.location;
          h = loc ? getDistance(loc, end) / 1300 : 0;
          heuristicCache.set(sid, h);
        }
        return h;
      };

      // Tiny binary min-heap on state.f (= cost + heuristic)
      const heap = [];
      const heapPush = (node) => {
        heap.push(node);
        let idx = heap.length - 1;
        while (idx > 0) {
          const parent = (idx - 1) >> 1;
          if (heap[parent].f <= heap[idx].f) break;
          const tmp = heap[parent];
          heap[parent] = heap[idx];
          heap[idx] = tmp;
          idx = parent;
        }
      };
      const heapPop = () => {
        const top = heap[0];
        const last = heap.pop();
        if (heap.length > 0) {
          heap[0] = last;
          let idx = 0;
          const len = heap.length;
          for (;;) {
            const left = idx * 2 + 1;
            const right = left + 1;
            let smallest = idx;
            if (left < len && heap[left].f < heap[smallest].f) {
              smallest = left;
            }
            if (right < len && heap[right].f < heap[smallest].f) {
              smallest = right;
            }
            if (smallest === idx) break;
            const tmp = heap[idx];
            heap[idx] = heap[smallest];
            heap[smallest] = tmp;
            idx = smallest;
          }
        }
        return top;
      };

      // Separate pure-rail ("r") and feeder+rail ("f") budgets so neither
      // crowds out the other, and cap Light Rail pops so overlapping LR lines
      // cannot starve MTR interchanges.
      const poppedPerStop = new Map();
      const canPopState = (sid, railCount, isLr, hasFeeder) => {
        const key = `${sid}|${isLr ? "lr" : "mtr"}|${railCount}|${hasFeeder ? "f" : "r"}`;
        const count = poppedPerStop.get(key) || 0;
        const limit = isLr ? 2 : 3;
        if (count >= limit) return false;
        poppedPerStop.set(key, count + 1);
        return true;
      };
      const bestPushed = new Map();
      const shouldPushState = (sid, cost, railCount, isLr, hasFeeder) => {
        const key = `${sid}|${isLr ? "lr" : "mtr"}|${railCount}|${hasFeeder ? "f" : "r"}`;
        const prev = bestPushed.get(key);
        const slack = isLr ? 3 : 6;
        if (prev === undefined || cost < prev) {
          bestPushed.set(key, cost);
          return true;
        }
        return cost <= prev + slack;
      };

      const bestPureRailChains = new Map();
      const bestMixedRailChains = new Map();
      const recordChain = (fullLegs, endCost, isPure) => {
        if (hasRedundantRailLeg(fullLegs)) return;
        const chainKey = fullLegs.map((l) => l.routeId).join(">");
        const targetMap = isPure ? bestPureRailChains : bestMixedRailChains;
        const prev = targetMap.get(chainKey);
        if (!prev || endCost < prev.cost) {
          targetMap.set(chainKey, { legs: fullLegs, cost: endCost });
        }
      };

      const seedRailLeg1 = (rid, baseCost, prefixLegs, hasFeeder, firstStopSid) => {
        const cachedRoute = routeStopsCache[rid];
        if (!cachedRoute) return;
        const { co, stops, cumMin } = cachedRoute;
        const isLr = co === "lightRail";
        const line = railLineByRoute.get(rid);
        let opts;
        if (!hasFeeder) {
          opts = startRouteMap[rid].options;
        } else {
          const entries = stopToRailRoutes.get(firstStopSid);
          if (!entries) return;
          opts = [];
          for (let k = 0; k < entries.length; k++) {
            if (entries[k].routeId === rid) {
              opts.push({ idx: entries[k].idx, dist: 0 });
            }
          }
          if (opts.length === 0) return;
        }
        const minStartIdx = opts.reduce((mn, o) => (o.idx < mn ? o.idx : mn), Infinity);
        for (let off = minStartIdx + 1; off < stops.length; off++) {
          const sid = stops[off];
          if (!stopList[sid]?.location) continue;
          const xfers = railTransfersByStop.get(sid);
          if (!xfers || !xfers.some((x) => x.line !== line)) continue;
          let bestOn = -1;
          let bestCost = Infinity;
          for (let k = 0; k < opts.length; k++) {
            const o = opts[k];
            if (o.idx < off) {
              const c =
                baseCost +
                (o.dist / 75) * WALK_MIN_WEIGHT +
                (cumMin[off] - cumMin[o.idx]);
              if (c < bestCost) {
                bestOn = o.idx;
                bestCost = c;
              }
            }
          }
          if (bestOn === -1) continue;
          const f = bestCost + heuristicMin(sid);
          if (f > maxAllowedRailMin) continue;
          if (!shouldPushState(sid, bestCost, 1, isLr, hasFeeder)) continue;
          heapPush({
            sid,
            co,
            cost: bestCost,
            f,
            railCount: 1,
            hasFeeder,
            lrXfers: 0,
            legs: prefixLegs.concat([{ routeId: rid, on: bestOn, off }]),
            lines: [line],
            stopsSeen: [stops[bestOn], sid],
          });
        }
      };

      // Seed direct rail leg 1
      for (let i = 0; i < startRailIds.length; i++) {
        seedRailLeg1(startRailIds[i], 0, [], false, null);
      }

      // Seed non-rail feeder -> rail leg 1
      startFeedersByRailStop.forEach((feeders, railSid) => {
        const railEntries = stopToRailRoutes.get(railSid);
        if (!railEntries) return;
        const uniqueRailIds = new Set();
        for (let k = 0; k < railEntries.length; k++) {
          uniqueRailIds.add(railEntries[k].routeId);
        }
        for (let fIdx = 0; fIdx < feeders.length; fIdx++) {
          const feeder = feeders[fIdx];
          uniqueRailIds.forEach((rid) => {
            seedRailLeg1(
              rid,
              feeder.cost,
              [{ routeId: feeder.routeId, on: feeder.on, off: feeder.off }],
              true,
              railSid
            );
          });
        }
      });

      const MAX_EXPANSIONS = 5500;
      let expansions = 0;

      while (heap.length > 0 && expansions < MAX_EXPANSIONS) {
        const state = heapPop();
        if (state.f > maxAllowedRailMin) break;
        const railCount = state.railCount;
        // Max total legs = 5, so once we have 5 total legs (or 5 rail legs) stop expanding
        if (railCount >= 5 || state.legs.length >= 5) continue;
        if (
          !canPopState(
            state.sid,
            railCount,
            state.co === "lightRail",
            state.hasFeeder
          )
        ) {
          continue;
        }
        expansions++;

        const transfers = railTransfersByStop.get(state.sid);
        if (!transfers) continue;
        const stopHasMtr = transfers.some((x) => x.co === "mtr");

        for (let t = 0; t < transfers.length; t++) {
          const xfer = transfers[t];
          if (state.lines.includes(xfer.line)) continue;
          const isLrToLr = state.co === "lightRail" && xfer.co === "lightRail";
          if (isLrToLr && (state.lrXfers >= 1 || stopHasMtr)) continue;
          const nextRid = xfer.routeId;
          const nextCached = routeStopsCache[nextRid];
          if (!nextCached) continue;
          const { stops: sNext, cumMin: cumNext } = nextCached;
          const nextOn = xfer.onIdx;
          if (nextOn >= sNext.length - 1) continue;

          const xferMin =
            state.co === "mtr" && xfer.co === "mtr"
              ? getMtrTransferWalkMin(state.sid, xfer.toSid, xfer.dist) + 2
              : xfer.dist / 75 + 4;
          const baseCost = state.cost + xferMin;
          if (baseCost > maxAllowedRailMin) continue;

          const nextRailCount = railCount + 1;
          const nextTotalLegs = state.legs.length + 1;

          // Case A: finish directly on this rail route (4–5 legs, >= 3 rail)
          const endOpts = endRailMap.get(nextRid);
          if (
            endOpts &&
            nextRailCount >= 3 &&
            nextTotalLegs >= 4 &&
            nextTotalLegs <= 5
          ) {
            let bestOff = -1;
            let bestEndCost = Infinity;
            for (let k = 0; k < endOpts.length; k++) {
              const o = endOpts[k];
              if (o.idx > nextOn) {
                const c =
                  baseCost + (cumNext[o.idx] - cumNext[nextOn]) + o.dist / 75;
                if (c < bestEndCost) {
                  bestOff = o.idx;
                  bestEndCost = c;
                }
              }
            }
            if (bestOff !== -1 && bestEndCost <= maxAllowedRailMin) {
              recordChain(
                state.legs.concat([
                  { routeId: nextRid, on: nextOn, off: bestOff },
                ]),
                bestEndCost,
                !state.hasFeeder
              );
            }
          }

          // Case B: finish via 1 non-rail last-mile leg (4–5 legs, >= 2 rail)
          if (
            nextRailCount >= 2 &&
            nextTotalLegs + 1 >= 4 &&
            nextTotalLegs + 1 <= 5 &&
            endFeedersByRailStop.size > 0
          ) {
            let bestDirectEndCost = Infinity;
            if (endOpts) {
              for (let k = 0; k < endOpts.length; k++) {
                const o = endOpts[k];
                if (o.idx > nextOn) {
                  const c =
                    baseCost + (cumNext[o.idx] - cumNext[nextOn]) + o.dist / 75;
                  if (c < bestDirectEndCost) bestDirectEndCost = c;
                }
              }
            }
            const firstRouteId = state.legs[0]?.routeId;
            for (let off = nextOn + 1; off < sNext.length; off++) {
              const nextSid = sNext[off];
              const lastMiles = endFeedersByRailStop.get(nextSid);
              if (!lastMiles) continue;
              if (state.stopsSeen.includes(nextSid)) continue;
              const arriveCost = baseCost + (cumNext[off] - cumNext[nextOn]);
              if (arriveCost > maxAllowedRailMin) continue;
              for (let lIdx = 0; lIdx < lastMiles.length; lIdx++) {
                const lm = lastMiles[lIdx];
                if (lm.routeId === firstRouteId) continue;
                const endCost = arriveCost + lm.cost;
                if (endCost > maxAllowedRailMin) continue;
                if (bestDirectEndCost <= endCost + 5) continue;
                recordChain(
                  state.legs.concat([
                    { routeId: nextRid, on: nextOn, off },
                    { routeId: lm.routeId, on: lm.on, off: lm.off },
                  ]),
                  endCost,
                  false
                );
              }
            }
          }

          // Continue expanding rail legs while another leg can still fit in <= 5 total
          if (nextTotalLegs <= 4) {
            const nextIsLr = xfer.co === "lightRail";
            for (let off = nextOn + 1; off < sNext.length; off++) {
              const nextSid = sNext[off];
              if (!stopList[nextSid]?.location) continue;
              if (state.stopsSeen.includes(nextSid)) continue;
              const nextXfers = railTransfersByStop.get(nextSid);
              if (
                !nextXfers ||
                !nextXfers.some(
                  (x) => !state.lines.includes(x.line) && x.line !== xfer.line
                )
              ) {
                continue;
              }
              const nextCost = baseCost + (cumNext[off] - cumNext[nextOn]);
              const nextF = nextCost + heuristicMin(nextSid);
              if (nextF > maxAllowedRailMin) continue;
              if (
                !shouldPushState(
                  nextSid,
                  nextCost,
                  nextRailCount,
                  nextIsLr,
                  state.hasFeeder
                )
              ) {
                continue;
              }
              heapPush({
                sid: nextSid,
                co: xfer.co,
                cost: nextCost,
                f: nextF,
                railCount: nextRailCount,
                hasFeeder: state.hasFeeder,
                lrXfers: state.lrXfers + (isLrToLr ? 1 : 0),
                legs: state.legs.concat([
                  { routeId: nextRid, on: nextOn, off },
                ]),
                lines: state.lines.concat([xfer.line]),
                stopsSeen:
                  xfer.toSid !== state.sid
                    ? state.stopsSeen.concat([xfer.toSid, nextSid])
                    : state.stopsSeen.concat([nextSid]),
              });
            }
          }
        }
      }

      const buildAndFilter = (chainMap, limit) => {
        const sorted = Array.from(chainMap.values())
          .sort((a, b) => a.cost - b.cost)
          .slice(0, 60);
        const cands = [];
        for (let i = 0; i < sorted.length; i++) {
          const it = buildItinerary(
            routeList,
            stopList,
            start,
            end,
            sorted[i].legs,
            isHoliday
          );
          if (!hasAnyBaseline || it.estTotalMin <= maxAllowedRailMin) {
            cands.push(it);
          }
        }
        return keepBestByKey(cands, routeChainKey, limit);
      };

      const pureResults = buildAndFilter(bestPureRailChains, 15);
      const mixedResults = buildAndFilter(bestMixedRailChains, 20);
      railResults = pureResults.concat(mixedResults);
      if (railResults.length > 0) {
        emit({
          type: "result",
          phase: "rail",
          value: railResults,
        });
      }
    }
  }

  emit({
    type: "done",
    count:
      directResults.length +
      transferResults.length +
      transfer2Results.length +
      railResults.length,
  });
};

onmessage = (e) => {
  const data = e.data || {};
  if (data.type === "init") {
    if (!data.routeList || !data.stopList) {
      postMessage({ type: "ready", dbVersion: data.dbVersion ?? null });
      return;
    }
    initDbIndex(
      data.routeList,
      data.stopList,
      data.serviceDayMap || null,
      data.dbVersion ?? null
    );
    postMessage({ type: "ready", dbVersion: data.dbVersion ?? null });
    return;
  }
  if (data.type === "search") {
    runSearch(dbState, data);
    return;
  }
  // Legacy one-shot payload fallback
  if (!data.routeList || !data.stopList || !data.start || !data.end) {
    postMessage({ type: "done", count: 0 });
    return;
  }
  if (
    !dbState ||
    dbState.routeList !== data.routeList ||
    dbState.stopList !== data.stopList ||
    dbState.serviceDayMap !== (data.serviceDayMap || null)
  ) {
    initDbIndex(data.routeList, data.stopList, data.serviceDayMap || null, null);
  }
  runSearch(dbState, data);
};
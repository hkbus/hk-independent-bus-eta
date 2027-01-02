import { EtaDb, Freq } from "hk-bus-eta";

// return minute offset start from sunday 00:00
const getWeeklyTimestamp = (day: number, dayTime: string): number => {
  let ret = day * 24 * 60;
  ret +=
    parseInt(dayTime.slice(0, 2), 10) * 60 + parseInt(dayTime.slice(2), 10);
  return ret;
};

const checkValueBetween = (
  start: number,
  end: number,
  target: number
): boolean => {
  if (start - 60 <= target && target <= end + 60) return true;

  // special handle for overnight route crossing week boundary in either direction
  const wholeWeek = 24 * 7 * 60;
  if (start - 60 <= target + wholeWeek && target + wholeWeek <= end + 60)
    return true;
  if (start - 60 <= target - wholeWeek && target - wholeWeek <= end + 60)
    return true;
  return false;
};

export const isHoliday = (holidays: string[], date: Date): boolean => {
  const hkt = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return holidays.includes(
    `${hkt.getUTCFullYear()}${(hkt.getUTCMonth() + 1)
      .toString()
      .padStart(2, "0")}${hkt.getUTCDate().toString().padStart(2, "0")}`
  );
};

export const isRouteAvaliable = (
  routeNo: string,
  freq: Freq | null,
  isHoliday: boolean,
  serviceDayMap: EtaDb["serviceDayMap"],
  refDate?: Date
): boolean => {
  if (!freq) return true;
  let isAvailable = false;
  let now = refDate ? new Date(refDate.getTime()) : new Date();
  now.setTime(now.getTime() + 8 * 60 * 60 * 1000);
  let currentWts = getWeeklyTimestamp(
    isHoliday ? 0 : now.getUTCDay(),
    ("0" + now.getUTCHours()).slice(-2) + ("0" + now.getUTCMinutes()).slice(-2)
  );
  Object.entries(freq).forEach(([serviceId, startTimes]) => {
    try {
      serviceDayMap[serviceId].forEach((validDay, idx: number) => {
        if (Number(validDay) === 1) {
          Object.entries(startTimes).forEach(([startTime, endTime]) => {
            let time_a = getWeeklyTimestamp(idx, startTime);
            let time_b = getWeeklyTimestamp(
              idx,
              endTime ? endTime[0] : startTime
            );
            if (time_b < time_a) {
              time_b += 24 * 60;
            }
            isAvailable =
              isAvailable || checkValueBetween(time_a, time_b, currentWts);
          });
        }
      });
    } catch (e) {
      console.log(routeNo + " has unknown service ID");
      isAvailable = true;
    }
  });
  return isAvailable;
};

const parseHHMM = (hhmm: string): number => {
  const h = parseInt(hhmm.slice(0, 2), 10);
  const m = parseInt(hhmm.slice(2, 4), 10);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return -1;
  return h * 60 + m;
};

const haversineMeters = (
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number => {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const p1 = toRad(a.lat);
  const p2 = toRad(b.lat);
  const dp = toRad(b.lat - a.lat);
  const dl = toRad(b.lng - a.lng);
  const h =
    Math.sin(dp / 2) * Math.sin(dp / 2) +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
};

/**
 * Estimates ride time in minutes from the route's first stop (index 0) to
 * `onSeq`, matching public/search-worker.js `estimateRideMin`.
 */
export const estimateStopOffsetMin = (
  co: string,
  route: { jt?: number | string | null } | undefined,
  stopList: EtaDb["stopList"],
  stops: string[],
  onSeq: number
): number => {
  if (onSeq <= 0 || stops.length <= 1) return 0;
  const targetSeq = Math.min(onSeq, stops.length - 1);
  let dist = 0;
  let weightedTime = 0;
  for (let i = 0; i < targetSeq; i++) {
    const a = stopList[stops[i]]?.location;
    const b = stopList[stops[i + 1]]?.location;
    if (!a || !b) continue;
    const seg = haversineMeters(a, b);
    dist += seg;
    if (co === "mtr") {
      weightedTime += seg / 800 + 0.6;
    } else if (co === "lightRail") {
      weightedTime += seg / 420 + 0.6;
    } else if (co.startsWith("gmb")) {
      const spd = seg > 1500 ? 650 : seg > 600 ? 450 : 350;
      weightedTime += seg / spd + 0.4;
    } else if (co === "sunferry" || co === "hkkf" || co === "fortuneferry") {
      weightedTime += seg / 420 + 0.8;
    } else {
      const spd = seg > 1500 ? 750 : seg > 600 ? 460 : 300;
      weightedTime += seg / spd + 0.6;
    }
  }

  const jtMin = Number(route?.jt);
  if (Number.isFinite(jtMin) && jtMin > 0) {
    let totalDist = 0;
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stopList[stops[i]]?.location;
      const b = stopList[stops[i + 1]]?.location;
      if (a && b) totalDist += haversineMeters(a, b);
    }
    if (totalDist > 0 && dist > 0) {
      const distRatio = dist / totalDist;
      const stopRatio = targetSeq / (stops.length - 1);
      return Math.max(
        1,
        Math.round(jtMin * (0.75 * distRatio + 0.25 * stopRatio))
      );
    }
  }

  if (weightedTime > 0) return Math.max(1, Math.round(weightedTime));
  return Math.max(1, Math.round(targetSeq * 2.5));
};

/**
 * Returns upcoming scheduled departure/arrival timestamps (epoch ms) >= boardMs
 * derived from route.freq and serviceDayMap (HKT, UTC+8).
 * Pass `stopOffsetMin` for mid-route stops to shift terminus departures to the
 * estimated arrival time at that stop.
 */
export const getScheduledDepartures = (
  freq: Freq | null | undefined,
  boardMs: number,
  holidays: string[],
  serviceDayMap: EtaDb["serviceDayMap"],
  limit: number = 3,
  stopOffsetMin: number = 0
): number[] => {
  if (!freq || !Number.isFinite(boardMs)) return [];
  const offsetMin = Math.max(0, Math.round(stopOffsetMin));
  const offsetMs = offsetMin * 60000;
  const originFloorMs = boardMs - offsetMs;
  const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;
  const hktNow = new Date(originFloorMs + HKT_OFFSET_MS);
  const hktMidnightUtcMs = Date.UTC(
    hktNow.getUTCFullYear(),
    hktNow.getUTCMonth(),
    hktNow.getUTCDate()
  );

  const candidates = new Set<number>();

  for (let dayOffset = -1; dayOffset <= 2; dayOffset++) {
    const dayHktMs = hktMidnightUtcMs + dayOffset * 86400000;
    const dayHktDate = new Date(dayHktMs);
    const yyyymmdd = `${dayHktDate.getUTCFullYear()}${String(
      dayHktDate.getUTCMonth() + 1
    ).padStart(2, "0")}${String(dayHktDate.getUTCDate()).padStart(2, "0")}`;
    const serviceIdx = holidays.includes(yyyymmdd) ? 0 : dayHktDate.getUTCDay();
    const dayStartEpochMs = dayHktMs - HKT_OFFSET_MS;

    for (const [serviceId, startTimes] of Object.entries(freq)) {
      const days = serviceDayMap[serviceId];
      if (!days || Number(days[serviceIdx]) !== 1) continue;

      for (const [startTime, endSpec] of Object.entries(startTimes)) {
        const startMin = parseHHMM(startTime);
        if (startMin < 0) continue;
        if (!endSpec) {
          const ts = dayStartEpochMs + startMin * 60000 + offsetMs;
          if (ts >= boardMs) candidates.add(ts);
          continue;
        }
        let endMin = parseHHMM(endSpec[0]);
        if (endMin < 0) continue;
        if (endMin < startMin) endMin += 1440;
        const rawStep = Number(endSpec[1]);
        const stepMin =
          Number.isFinite(rawStep) && rawStep > 0
            ? Math.max(1, Math.round(rawStep / 60))
            : 0;
        if (stepMin <= 0 || endMin === startMin) {
          const ts = dayStartEpochMs + startMin * 60000 + offsetMs;
          if (ts >= boardMs) candidates.add(ts);
          continue;
        }
        // Fast-forward to the first departure that reaches this stop >= boardMs
        const minOriginRel = Math.floor(
          (originFloorMs - dayStartEpochMs) / 60000
        );
        const firstIdx =
          minOriginRel > startMin
            ? Math.ceil((minOriginRel - startMin) / stepMin)
            : 0;
        let emitted = 0;
        for (
          let t = startMin + firstIdx * stepMin;
          t <= endMin && emitted < limit;
          t += stepMin
        ) {
          const ts = dayStartEpochMs + t * 60000 + offsetMs;
          if (ts >= boardMs) {
            candidates.add(ts);
            emitted++;
          }
        }
      }
    }
  }

  const maxMs = boardMs + 12 * 60 * 60 * 1000;
  return Array.from(candidates)
    .filter((ts) => ts <= maxMs)
    .sort((a, b) => a - b)
    .slice(0, limit);
};

/**
 * Returns scheduled departure/arrival timestamps (epoch ms) <= latestBoardMs
 * derived from route.freq and serviceDayMap (HKT, UTC+8), sorted descending
 * (latest first). Used for backward scheduling in arrive-by mode.
 */
export const getScheduledDeparturesBefore = (
  freq: Freq | null | undefined,
  latestBoardMs: number,
  holidays: string[],
  serviceDayMap: EtaDb["serviceDayMap"],
  limit: number = 3,
  stopOffsetMin: number = 0
): number[] => {
  if (!freq || !Number.isFinite(latestBoardMs)) return [];
  const offsetMin = Math.max(0, Math.round(stopOffsetMin));
  const offsetMs = offsetMin * 60000;
  const originCeilMs = latestBoardMs - offsetMs;
  const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;
  const hktNow = new Date(originCeilMs + HKT_OFFSET_MS);
  const hktMidnightUtcMs = Date.UTC(
    hktNow.getUTCFullYear(),
    hktNow.getUTCMonth(),
    hktNow.getUTCDate()
  );

  const candidates = new Set<number>();

  for (let dayOffset = -2; dayOffset <= 1; dayOffset++) {
    const dayHktMs = hktMidnightUtcMs + dayOffset * 86400000;
    const dayHktDate = new Date(dayHktMs);
    const yyyymmdd = `${dayHktDate.getUTCFullYear()}${String(
      dayHktDate.getUTCMonth() + 1
    ).padStart(2, "0")}${String(dayHktDate.getUTCDate()).padStart(2, "0")}`;
    const serviceIdx = holidays.includes(yyyymmdd) ? 0 : dayHktDate.getUTCDay();
    const dayStartEpochMs = dayHktMs - HKT_OFFSET_MS;

    for (const [serviceId, startTimes] of Object.entries(freq)) {
      const days = serviceDayMap[serviceId];
      if (!days || Number(days[serviceIdx]) !== 1) continue;

      for (const [startTime, endSpec] of Object.entries(startTimes)) {
        const startMin = parseHHMM(startTime);
        if (startMin < 0) continue;
        if (!endSpec) {
          const ts = dayStartEpochMs + startMin * 60000 + offsetMs;
          if (ts <= latestBoardMs) candidates.add(ts);
          continue;
        }
        let endMin = parseHHMM(endSpec[0]);
        if (endMin < 0) continue;
        if (endMin < startMin) endMin += 1440;
        const rawStep = Number(endSpec[1]);
        const stepMin =
          Number.isFinite(rawStep) && rawStep > 0
            ? Math.max(1, Math.round(rawStep / 60))
            : 0;
        if (stepMin <= 0 || endMin === startMin) {
          const ts = dayStartEpochMs + startMin * 60000 + offsetMs;
          if (ts <= latestBoardMs) candidates.add(ts);
          continue;
        }
        const maxOriginRel = Math.floor(
          (originCeilMs - dayStartEpochMs) / 60000
        );
        if (maxOriginRel < startMin) continue;
        const lastIdx = Math.min(
          Math.floor((endMin - startMin) / stepMin),
          Math.floor((maxOriginRel - startMin) / stepMin)
        );
        let emitted = 0;
        for (
          let t = startMin + lastIdx * stepMin;
          t >= startMin && emitted < limit;
          t -= stepMin
        ) {
          const ts = dayStartEpochMs + t * 60000 + offsetMs;
          if (ts <= latestBoardMs) {
            candidates.add(ts);
            emitted++;
          }
        }
      }
    }
  }

  const minMs = latestBoardMs - 12 * 60 * 60 * 1000;
  return Array.from(candidates)
    .filter((ts) => ts >= minMs)
    .sort((a, b) => b - a)
    .slice(0, limit);
};

/**
 * Returns the next scheduled departure >= departMs when service continues past
 * `lastEtaMs` (i.e. `lastEtaMs` is NOT the last departure of the day), or null
 * when `lastEtaMs` is genuinely near the end of service or no timetable exists.
 */
export const getContinuationSchedule = (
  freq: Freq | null | undefined,
  lastEtaMs: number,
  departMs: number,
  holidays: string[],
  serviceDayMap: EtaDb["serviceDayMap"],
  stopOffsetMin: number = 0
): number | null => {
  if (!freq || !Number.isFinite(lastEtaMs) || !Number.isFinite(departMs)) {
    return null;
  }
  const next = getScheduledDepartures(
    freq,
    departMs,
    holidays,
    serviceDayMap,
    1,
    stopOffsetMin
  )[0];
  if (next === undefined) return null;
  if (next - lastEtaMs <= 180 * 60 * 1000) return next;
  const immediateNext = getScheduledDepartures(
    freq,
    lastEtaMs + 60000,
    holidays,
    serviceDayMap,
    1,
    stopOffsetMin
  )[0];
  if (
    immediateNext !== undefined &&
    immediateNext - lastEtaMs <= 90 * 60 * 1000
  ) {
    return next;
  }
  return null;
};

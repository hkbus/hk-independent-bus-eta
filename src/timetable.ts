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

  // special handle for overnight route
  let wholeWeek = +24 * 7 * 60;
  if (start - 60 <= target + wholeWeek && target + wholeWeek <= end + 60)
    return true;
  return false;
};

export const isHoliday = (holidays: string[], date: Date): boolean => {
  return holidays.includes(
    `${date.getFullYear()}${(date.getMonth() + 1).toString().padStart(2, "0")}${date
      .getDate()
      .toString()
      .padStart(2, "0")}`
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
        if (validDay) {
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

/**
 * Returns upcoming scheduled terminus departure timestamps (epoch ms) >= boardMs
 * derived from route.freq and serviceDayMap (HKT, UTC+8).
 */
export const getScheduledDepartures = (
  freq: Freq | null | undefined,
  boardMs: number,
  holidays: string[],
  serviceDayMap: EtaDb["serviceDayMap"],
  limit: number = 3,
  lookbackMin: number = 0
): number[] => {
  if (!freq || !Number.isFinite(boardMs)) return [];
  const floorMs = boardMs - Math.max(0, lookbackMin) * 60000;
  const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;
  const hktNow = new Date(floorMs + HKT_OFFSET_MS);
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
          const ts = dayStartEpochMs + startMin * 60000;
          if (ts >= floorMs) candidates.add(ts);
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
          const ts = dayStartEpochMs + startMin * 60000;
          if (ts >= floorMs) candidates.add(ts);
          continue;
        }
        // Fast-forward to the first departure on or after floorMs when possible
        const minRel = Math.floor((floorMs - dayStartEpochMs) / 60000);
        const firstIdx =
          minRel > startMin ? Math.ceil((minRel - startMin) / stepMin) : 0;
        let emitted = 0;
        for (
          let t = startMin + firstIdx * stepMin;
          t <= endMin && emitted < limit;
          t += stepMin
        ) {
          const ts = dayStartEpochMs + t * 60000;
          if (ts >= floorMs) {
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

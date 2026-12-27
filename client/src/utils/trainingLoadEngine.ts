import type { RideSummaryRecord } from './rideMetricsEngine.ts';

export type ProgressionRange = '7d' | '30d' | '90d' | '180d' | 'all';
export type ProgressionSubTab = 'load' | 'balance' | 'consistency' | 'perf_vs_load';
export type LoadConfidence = 'INSUFFICIENT' | 'LOW' | 'MODERATE' | 'HIGH';

export interface DailyLoadPoint {
  dayIndex: number;
  dateStr: string;
  tsMs: number;
  dailyTss: number | null; // null if no valid TSS ride recorded on this day
  rideCount: number;
  ctl: number;
  atl: number;
  tsb: number;
  rolling7dTss: number;
  rolling28dTss: number;
}

export interface WeeklyLoadBucket {
  weekIndex: number;
  weekStartStr: string;
  weekStartMs: number;
  rideCount: number;
  tssRideCount: number;
  totalHours: number;
  weeklyTss: number | null; // null if no valid TSS rides in week
  avgPowerW: number | null;
  avgNpW: number | null;
  avgWkg: number | null;
  avgEf: number | null;
  avgDecouplingPct: number | null;
}

export interface TrainingLoadSummary {
  range: ProgressionRange;
  confidence: LoadConfidence;
  coverageNote: string;
  earliestRideMs: number | null;
  latestRideMs: number | null;
  coverageDays: number;
  totalRecordedRides: number;
  validTssRides: number;
  missingTssRides: number;
  ridesInRange: number;
  validTssRidesInRange: number;
  currentCtl: number | null;
  currentAtl: number | null;
  currentTsb: number | null;
  ctlDelta7d: number | null;
  atlDelta7d: number | null;
  tsbDelta7d: number | null;
  ctlDelta28d: number | null;
  rolling7dTss: number | null;
  rolling28dTss: number | null;
  workloadRatio7to28: number | null; // 7d vs 28d weekly avg (rolling7d / (rolling28d / 4))
  dailySeries: DailyLoadPoint[];
  weeklySeries: WeeklyLoadBucket[];
  consistency: {
    activeWeeksCount: number;
    longestConsecutiveActiveWeeks: number;
    avgRidesPerActiveWeek: number | null;
    avgHoursPerActiveWeek: number | null;
  };
}

export const CTL_TIME_CONSTANT_DAYS = 42;
export const ATL_TIME_CONSTANT_DAYS = 7;

/**
 * Maps a timestamp to a DST-invariant local civil day index.
 * Using Date.UTC on the local Y/M/D guarantees every calendar day is exactly 1 unit
 * regardless of 23h or 25h Daylight Saving Time transitions.
 */
export function toLocalCivilDayIndex(tsMs: number): number {
  const d = new Date(tsMs);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

export function civilDayIndexToDateStr(dayIndex: number): string {
  const d = new Date(dayIndex * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toMondayWeekIndex(dayIndex: number): number {
  // 1970-01-01 (dayIndex 0) was a Thursday (weekday 3 in Mon=0..Sun=6).
  // Adding 3 aligns Monday to multiples of 7.
  return Math.floor((dayIndex + 3) / 7);
}

export function mondayWeekIndexToDateStr(weekIndex: number): string {
  const mondayDayIndex = weekIndex * 7 - 3;
  return civilDayIndexToDateStr(mondayDayIndex);
}

export function computeTrainingLoadProgression(
  rawRecords: RideSummaryRecord[],
  range: ProgressionRange,
  nowMs = Date.now()
): TrainingLoadSummary {
  // Deduplicate by id / rideKey so multiple windows or retries never double-count
  const dedupMap = new Map<string, RideSummaryRecord>();
  for (const r of rawRecords) {
    const key = r.rideKey || r.id;
    if (!dedupMap.has(key)) {
      dedupMap.set(key, r);
    }
  }
  const records = Array.from(dedupMap.values()).sort((a, b) => a.startedAtMs - b.startedAtMs);

  if (records.length === 0) {
    return {
      range,
      confidence: 'INSUFFICIENT',
      coverageNote: 'No recorded Ride Metrics history available yet.',
      earliestRideMs: null,
      latestRideMs: null,
      coverageDays: 0,
      totalRecordedRides: 0,
      validTssRides: 0,
      missingTssRides: 0,
      ridesInRange: 0,
      validTssRidesInRange: 0,
      currentCtl: null,
      currentAtl: null,
      currentTsb: null,
      ctlDelta7d: null,
      atlDelta7d: null,
      tsbDelta7d: null,
      ctlDelta28d: null,
      rolling7dTss: null,
      rolling28dTss: null,
      workloadRatio7to28: null,
      dailySeries: [],
      weeklySeries: [],
      consistency: {
        activeWeeksCount: 0,
        longestConsecutiveActiveWeeks: 0,
        avgRidesPerActiveWeek: null,
        avgHoursPerActiveWeek: null,
      },
    };
  }

  const earliestRideMs = records[0].startedAtMs;
  const latestRideMs = records[records.length - 1].startedAtMs;
  const earliestDay = toLocalCivilDayIndex(earliestRideMs);
  const todayDay = Math.max(toLocalCivilDayIndex(nowMs), toLocalCivilDayIndex(latestRideMs));
  const coverageDays = todayDay - earliestDay + 1;

  const validTssList = records.filter(
    (r) => r.tss !== null && r.tss !== undefined && Number.isFinite(r.tss) && r.tss >= 0
  );
  const missingTssRides = records.length - validTssList.length;

  // Group daily TSS (only valid TSS rides) & daily ride count
  const dailyTssMap = new Map<number, number>();
  const dailyCountMap = new Map<number, number>();
  for (const r of records) {
    const day = toLocalCivilDayIndex(r.startedAtMs);
    dailyCountMap.set(day, (dailyCountMap.get(day) ?? 0) + 1);
    if (r.tss !== null && r.tss !== undefined && Number.isFinite(r.tss) && r.tss >= 0) {
      dailyTssMap.set(day, (dailyTssMap.get(day) ?? 0) + r.tss);
    }
  }

  const kCtl = 1 - Math.exp(-1 / CTL_TIME_CONSTANT_DAYS);
  const kAtl = 1 - Math.exp(-1 / ATL_TIME_CONSTANT_DAYS);

  const allDaily: DailyLoadPoint[] = [];
  let ctl = 0;
  let atl = 0;
  const hasAnyTss = validTssList.length > 0;
  const firstTssDay = hasAnyTss ? toLocalCivilDayIndex(validTssList[0].startedAtMs) : earliestDay;

  for (let d = earliestDay; d <= todayDay; d += 1) {
    const tssToday = dailyTssMap.get(d) ?? null;
    const rideCount = dailyCountMap.get(d) ?? 0;
    const loadInput = tssToday ?? 0;

    if (hasAnyTss && d >= firstTssDay) {
      ctl = ctl + (loadInput - ctl) * kCtl;
      atl = atl + (loadInput - atl) * kAtl;
    }

    let r7 = 0;
    for (let k = Math.max(earliestDay, d - 6); k <= d; k += 1) {
      r7 += dailyTssMap.get(k) ?? 0;
    }
    let r28 = 0;
    for (let k = Math.max(earliestDay, d - 27); k <= d; k += 1) {
      r28 += dailyTssMap.get(k) ?? 0;
    }

    allDaily.push({
      dayIndex: d,
      dateStr: civilDayIndexToDateStr(d),
      tsMs: d * 86_400_000,
      dailyTss: tssToday !== null ? Number(tssToday.toFixed(1)) : null,
      rideCount,
      ctl: Number(ctl.toFixed(1)),
      atl: Number(atl.toFixed(1)),
      tsb: Number((ctl - atl).toFixed(1)),
      rolling7dTss: Number(r7.toFixed(1)),
      rolling28dTss: Number(r28.toFixed(1)),
    });
  }

  const rangeDaysMap: Record<ProgressionRange, number | null> = {
    '7d': 7,
    '30d': 30,
    '90d': 90,
    '180d': 180,
    all: null,
  };
  const rDays = rangeDaysMap[range];
  const rangeStartDay = rDays !== null ? todayDay - rDays + 1 : earliestDay;
  const dailySeries = allDaily.filter((pt) => pt.dayIndex >= rangeStartDay);

  const ridesInRangeList = records.filter((r) => toLocalCivilDayIndex(r.startedAtMs) >= rangeStartDay);
  const validTssRidesInRange = ridesInRangeList.filter(
    (r) => r.tss !== null && r.tss !== undefined && Number.isFinite(r.tss) && r.tss >= 0
  ).length;

  // Weekly aggregation over rides in range
  const weekGroups = new Map<number, RideSummaryRecord[]>();
  for (const r of ridesInRangeList) {
    const wk = toMondayWeekIndex(toLocalCivilDayIndex(r.startedAtMs));
    const arr = weekGroups.get(wk) ?? [];
    arr.push(r);
    weekGroups.set(wk, arr);
  }
  const sortedWeeks = Array.from(weekGroups.keys()).sort((a, b) => a - b);
  const avgOrNull = (vals: Array<number | null | undefined>, dec: number): number | null => {
    const valid = vals.filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v));
    if (valid.length === 0) return null;
    const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
    return Number(mean.toFixed(dec));
  };

  const weeklySeries: WeeklyLoadBucket[] = sortedWeeks.map((wk) => {
    const wr = weekGroups.get(wk)!;
    const tssVals = wr
      .map((r) => r.tss)
      .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v) && v >= 0);
    const totalSec = wr.reduce((a, b) => a + Math.max(0, b.activeDurationSec), 0);
    return {
      weekIndex: wk,
      weekStartStr: mondayWeekIndexToDateStr(wk),
      weekStartMs: (wk * 7 - 3) * 86_400_000,
      rideCount: wr.length,
      tssRideCount: tssVals.length,
      totalHours: Number((totalSec / 3600).toFixed(2)),
      weeklyTss: tssVals.length > 0 ? Number(tssVals.reduce((a, b) => a + b, 0).toFixed(1)) : null,
      avgPowerW: avgOrNull(wr.map((r) => r.avgPowerW), 0),
      avgNpW: avgOrNull(wr.map((r) => r.normalizedPowerW), 0),
      avgWkg: avgOrNull(wr.map((r) => r.avgWkg), 2),
      avgEf: avgOrNull(wr.map((r) => r.efficiencyFactor), 2),
      avgDecouplingPct: avgOrNull(wr.map((r) => r.decouplingPct), 1),
    };
  });

  // Consistency across recorded active weeks (never inventing zero-activity weeks)
  let longestStreak = 0;
  let curStreak = 0;
  let prevWk: number | null = null;
  for (const wk of sortedWeeks) {
    if (prevWk !== null && wk === prevWk + 1) {
      curStreak += 1;
    } else {
      curStreak = 1;
    }
    if (curStreak > longestStreak) longestStreak = curStreak;
    prevWk = wk;
  }
  const activeWeeksCount = weeklySeries.length;
  const avgRidesPerActiveWeek =
    activeWeeksCount > 0 ? Number((ridesInRangeList.length / activeWeeksCount).toFixed(1)) : null;
  const totalHoursInRange = weeklySeries.reduce((a, b) => a + b.totalHours, 0);
  const avgHoursPerActiveWeek =
    activeWeeksCount > 0 ? Number((totalHoursInRange / activeWeeksCount).toFixed(2)) : null;

  const latestPt = allDaily[allDaily.length - 1] ?? null;
  const pt7dAgo = allDaily.find((p) => p.dayIndex === todayDay - 7) ?? null;
  const pt28dAgo = allDaily.find((p) => p.dayIndex === todayDay - 28) ?? null;

  const confidence: LoadConfidence =
    !hasAnyTss || validTssList.length < 2
      ? 'INSUFFICIENT'
      : coverageDays < 14 || validTssList.length < 4
        ? 'LOW'
        : coverageDays < 42
          ? 'MODERATE'
          : 'HIGH';

  const coverageNote =
    !hasAnyTss
      ? 'No rides with valid TSS/FTP recorded yet. Set FTP and complete rides to estimate CTL/ATL/TSB.'
      : missingTssRides > 0
        ? `Coverage: ${coverageDays}d (${validTssList.length} TSS rides; ${missingTssRides} ride(s) excluded due to missing TSS/FTP).`
        : `Coverage: ${coverageDays}d across ${validTssList.length} recorded TSS ride(s).`;

  const rolling7dTss = hasAnyTss && latestPt ? latestPt.rolling7dTss : null;
  const rolling28dTss = hasAnyTss && latestPt ? latestPt.rolling28dTss : null;
  const weekly28dAvg = rolling28dTss !== null ? rolling28dTss / 4 : null;
  const workloadRatio7to28 =
    rolling7dTss !== null && weekly28dAvg !== null && weekly28dAvg > 0
      ? Number((rolling7dTss / weekly28dAvg).toFixed(2))
      : null;

  return {
    range,
    confidence,
    coverageNote,
    earliestRideMs,
    latestRideMs,
    coverageDays,
    totalRecordedRides: records.length,
    validTssRides: validTssList.length,
    missingTssRides,
    ridesInRange: ridesInRangeList.length,
    validTssRidesInRange,
    currentCtl: hasAnyTss && latestPt ? latestPt.ctl : null,
    currentAtl: hasAnyTss && latestPt ? latestPt.atl : null,
    currentTsb: hasAnyTss && latestPt ? latestPt.tsb : null,
    ctlDelta7d: hasAnyTss && latestPt && pt7dAgo ? Number((latestPt.ctl - pt7dAgo.ctl).toFixed(1)) : null,
    atlDelta7d: hasAnyTss && latestPt && pt7dAgo ? Number((latestPt.atl - pt7dAgo.atl).toFixed(1)) : null,
    tsbDelta7d: hasAnyTss && latestPt && pt7dAgo ? Number((latestPt.tsb - pt7dAgo.tsb).toFixed(1)) : null,
    ctlDelta28d: hasAnyTss && latestPt && pt28dAgo ? Number((latestPt.ctl - pt28dAgo.ctl).toFixed(1)) : null,
    rolling7dTss,
    rolling28dTss,
    workloadRatio7to28,
    dailySeries,
    weeklySeries,
    consistency: {
      activeWeeksCount,
      longestConsecutiveActiveWeeks: longestStreak,
      avgRidesPerActiveWeek,
      avgHoursPerActiveWeek,
    },
  };
}

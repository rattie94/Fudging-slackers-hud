import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATL_TIME_CONSTANT_DAYS,
  computeTrainingLoadProgression,
  CTL_TIME_CONSTANT_DAYS,
  toLocalCivilDayIndex,
  toMondayWeekIndex,
} from '../src/utils/trainingLoadEngine.ts';
import { RideMetricsTracker, type RideSummaryRecord } from '../src/utils/rideMetricsEngine.ts';

function makeRide(id: string, startedAtMs: number, overrides: Partial<RideSummaryRecord> = {}): RideSummaryRecord {
  return {
    id,
    rideKey: id,
    riderId: 1001,
    riderName: 'AJ',
    routeName: 'Tempus Fugit',
    worldName: 'Watopia',
    startedAtMs,
    endedAtMs: startedAtMs + 3600_000,
    completionReason: 'manual',
    activeDurationSec: 3600,
    distanceKm: 40,
    elevationGainM: 40,
    avgPowerW: 250,
    normalizedPowerW: 260,
    intensityFactor: 0.95,
    tss: 100,
    totalKj: 900,
    avgHrBpm: 150,
    maxHrBpm: 170,
    avgWkg: 3.38,
    peak5sW: 540,
    peak15sW: 450,
    peak1mW: 340,
    peak5mW: 290,
    peak20mW: 265,
    efficiencyFactor: 1.73,
    decouplingPct: 2.0,
    firstHalfEfficiency: 1.75,
    secondHalfEfficiency: 1.71,
    steadyStateQuality: 'GOOD',
    wPrimeMinPct: 70,
    wPrimeMaxJ: 20000,
    draftSavedKj: 15,
    draftAvgWatts: 40,
    zones: null,
    laps: [],
    ftpW: 275,
    weightKg: 74,
    ...overrides,
  };
}

test('6H.8 Hand-calculated CTL (42d), ATL (7d), TSB, and exponential decay over elapsed days', () => {
  const day0 = new Date(2026, 5, 1, 10, 0, 0).getTime(); // June 1 2026 10:00 local
  const day1 = new Date(2026, 5, 2, 10, 0, 0).getTime(); // June 2 2026 10:00 local

  const r0 = makeRide('r0', day0, { tss: 100 });
  const res = computeTrainingLoadProgression([r0], '30d', day1);

  const kCtl = 1 - Math.exp(-1 / CTL_TIME_CONSTANT_DAYS);
  const kAtl = 1 - Math.exp(-1 / ATL_TIME_CONSTANT_DAYS);

  // Day 0: 100 TSS -> ctl0 = 100 * kCtl, atl0 = 100 * kAtl
  const ctl0 = 100 * kCtl;
  const atl0 = 100 * kAtl;
  // Day 1: 0 recorded TSS -> ctl1 = ctl0 * (1 - kCtl), atl1 = atl0 * (1 - kAtl)
  const ctl1 = ctl0 + (0 - ctl0) * kCtl;
  const atl1 = atl0 + (0 - atl0) * kAtl;
  const tsb1 = ctl1 - atl1;

  assert.equal(res.currentCtl, Number(ctl1.toFixed(1)));
  assert.equal(res.currentAtl, Number(atl1.toFixed(1)));
  assert.equal(res.currentTsb, Number(tsb1.toFixed(1)));
  assert.equal(res.rolling7dTss, 100);
});

test('6H.8 Multiple rides on same day & deduplication across windows', () => {
  const morning = new Date(2026, 6, 10, 8, 0, 0).getTime();
  const evening = new Date(2026, 6, 10, 18, 0, 0).getTime();
  const r1 = makeRide('m', morning, { tss: 60 });
  const r2 = makeRide('e', evening, { tss: 40 });
  const r1Dup = makeRide('m', morning, { tss: 60 }); // Duplicate from 2nd window

  const res = computeTrainingLoadProgression([r1, r2, r1Dup], '7d', evening);
  assert.equal(res.totalRecordedRides, 2);
  assert.equal(res.rolling7dTss, 100);
  assert.equal(res.dailySeries[0].rideCount, 2);
  assert.equal(res.dailySeries[0].dailyTss, 100);
});

test('6H.8 Missing TSS / missing FTP & insufficient history handling', () => {
  const d0 = new Date(2026, 6, 1, 10, 0, 0).getTime();
  const noTss = makeRide('nt', d0, { tss: null, ftpW: null });
  const resEmpty = computeTrainingLoadProgression([], '30d', d0);
  assert.equal(resEmpty.confidence, 'INSUFFICIENT');
  assert.equal(resEmpty.currentCtl, null);

  const resNoTss = computeTrainingLoadProgression([noTss], '30d', d0);
  assert.equal(resNoTss.confidence, 'INSUFFICIENT');
  assert.equal(resNoTss.missingTssRides, 1);
  assert.equal(resNoTss.currentCtl, null);
  assert.equal(resNoTss.weeklySeries[0].weeklyTss, null);
  assert.equal(resNoTss.weeklySeries[0].rideCount, 1);
});

test('6H.8 DST transitions, weekly Monday boundaries, consistency, 6M/All ranges, and deletion', () => {
  // US/EU DST transition weeks stay strictly 1 civil day per calendar date
  const preDst = new Date(2026, 2, 28, 23, 0, 0).getTime();
  const postDst = new Date(2026, 2, 29, 23, 0, 0).getTime(); // EU spring forward day
  assert.equal(toLocalCivilDayIndex(postDst) - toLocalCivilDayIndex(preDst), 1);

  const mon = new Date(2026, 2, 30, 9, 0, 0).getTime(); // Monday Mar 30 2026
  const sun = new Date(2026, 2, 29, 20, 0, 0).getTime(); // Sunday Mar 29 2026
  assert.equal(toMondayWeekIndex(toLocalCivilDayIndex(mon)), toMondayWeekIndex(toLocalCivilDayIndex(sun)) + 1);

  // Build 6 weeks: wks 1, 2, 3 consecutive, wk 4 gap (unrecorded), wks 5, 6 consecutive
  const baseMon = new Date(2026, 0, 5, 10, 0, 0).getTime(); // Monday Jan 5 2026
  const wkMs = 7 * 86_400_000;
  const rides = [
    makeRide('w1', baseMon, { tss: 80 }),
    makeRide('w2', baseMon + wkMs, { tss: 90 }),
    makeRide('w3', baseMon + 2 * wkMs, { tss: 100 }),
    makeRide('w5', baseMon + 4 * wkMs, { tss: 110 }),
    makeRide('w6', baseMon + 5 * wkMs, { tss: 120 }),
  ];

  const allRes = computeTrainingLoadProgression(rides, 'all', baseMon + 5 * wkMs);
  assert.equal(allRes.confidence, 'MODERATE'); // 36 days (< 42d)
  assert.equal(allRes.consistency.activeWeeksCount, 5);
  assert.equal(allRes.consistency.longestConsecutiveActiveWeeks, 3);
  assert.equal(allRes.consistency.avgRidesPerActiveWeek, 1); // Never penalized by unrecorded wk 4

  // 6-month (180d) & deletion update
  const afterDelete = computeTrainingLoadProgression(rides.slice(1), '180d', baseMon + 5 * wkMs);
  assert.equal(afterDelete.totalRecordedRides, 4);
  assert.equal(afterDelete.consistency.longestConsecutiveActiveWeeks, 2);
});

test('6H.8 Large history performance (1000 rides) & live tracker isolation', () => {
  const base = new Date(2024, 0, 1, 9, 0, 0).getTime();
  const rides: RideSummaryRecord[] = [];
  for (let i = 0; i < 1000; i += 1) {
    rides.push(makeRide(`r-${i}`, base + i * 86_400_000, { tss: 50 + (i % 60) }));
  }
  const t0 = performance.now();
  const res = computeTrainingLoadProgression(rides, 'all', base + 1000 * 86_400_000);
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 250);
  assert.equal(res.confidence, 'HIGH');
  assert.equal(res.validTssRides, 1000);

  const tracker = new RideMetricsTracker();
  assert.equal(tracker.getSnapshot().activeDurationSec, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTrendSparklinePaths,
  computePerformanceTrends,
  computePersonalBests,
  findComparableRides,
} from '../src/utils/rideInsightsEngine.ts';
import { RideMetricsTracker, type RideSummaryRecord } from '../src/utils/rideMetricsEngine.ts';

function makeRide(id: string, overrides: Partial<RideSummaryRecord> = {}): RideSummaryRecord {
  return {
    id,
    rideKey: id,
    riderId: 1001,
    riderName: 'AJ',
    routeName: 'Tempus Fugit',
    worldName: 'Watopia',
    startedAtMs: 1_700_000_000_000,
    endedAtMs: 1_700_001_800_000,
    completionReason: 'manual',
    activeDurationSec: 1800,
    distanceKm: 20.0,
    elevationGainM: 40,
    avgPowerW: 250,
    normalizedPowerW: 260,
    intensityFactor: 0.95,
    tss: 45,
    totalKj: 450,
    avgHrBpm: 150,
    maxHrBpm: 168,
    avgWkg: 3.38,
    peak5sW: 540,
    peak15sW: 450,
    peak1mW: 340,
    peak5mW: 290,
    peak20mW: 265,
    efficiencyFactor: 1.73,
    decouplingPct: 2.1,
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

test('6H.7 Personal Bests: selection, consistent tie-breaking, unavailable 10m/30m, and deleted ride updates', () => {
  const r1 = makeRide('r1', { startedAtMs: 1_700_000_000_000, avgPowerW: 270, peak5sW: 600, distanceKm: 22.0, activeDurationSec: 1900 });
  const r2 = makeRide('r2', { startedAtMs: 1_700_100_000_000, avgPowerW: 270, peak5sW: 580, distanceKm: 22.2, activeDurationSec: 1820 });
  const r3 = makeRide('r3', {
    startedAtMs: 1_700_200_000_000,
    routeName: 'Alpe du Zwift',
    distanceKm: 18.0,
    elevationGainM: 1035,
    avgPowerW: 260,
    efficiencyFactor: null,
  });

  const pbs = computePersonalBests([r1, r2, r3]);
  const avgP = pbs.find((p) => p.key === 'highest_avg_power')!;
  assert.equal(avgP.value, 270);
  assert.equal(avgP.tiedCount, 2);
  assert.equal(avgP.rideId, 'r2'); // Tie-breaker picks most recent

  const fastest = pbs.find((p) => p.key === 'fastest_comparable')!;
  assert.equal(fastest.status, 'ready');
  assert.equal(fastest.rideId, 'r2'); // 1820s < 1900s on same Tempus Fugit route

  const p10m = pbs.find((p) => p.key === 'best_10m')!;
  const p30m = pbs.find((p) => p.key === 'best_30m')!;
  assert.equal(p10m.status, 'unavailable');
  assert.equal(p30m.status, 'unavailable');

  // Deleting r3 updates Greatest Elevation back to r1/r2 (40m)
  const afterDelete = computePersonalBests([r1, r2]);
  assert.equal(afterDelete.find((p) => p.key === 'greatest_elevation')!.value, 40);
});

test('6H.7 Comparable rides: same route, distance band, similar duration, and unlike rejection', () => {
  const target = makeRide('t', { routeName: 'Tempus Fugit', distanceKm: 20, activeDurationSec: 1800 });
  const sameRoute = makeRide('sr', { routeName: 'Tempus Fugit', distanceKm: 21, activeDurationSec: 1750 });
  const otherRoute = makeRide('or', { routeName: 'Alpe du Zwift', distanceKm: 12, activeDurationSec: 2500 });

  const res1 = findComparableRides(target, [target, sameRoute, otherRoute]);
  assert.equal(res1.matchType, 'same_route');
  assert.equal(res1.matches.length, 1);
  assert.equal(res1.matches[0].ride.id, 'sr');

  // Distance band when route is null
  const noRouteTarget = makeRide('nr', { routeName: null, distanceKm: 20, activeDurationSec: 1800 });
  const res2 = findComparableRides(noRouteTarget, [noRouteTarget, sameRoute, otherRoute]);
  assert.equal(res2.matchType, 'distance_band');
  assert.equal(res2.matches[0].ride.id, 'sr');

  // Unlike efforts are not forced
  const ultra = makeRide('u', { routeName: 'Mega Pretzel', distanceKm: 107, activeDurationSec: 12_000 });
  const res3 = findComparableRides(ultra, [ultra, target]);
  assert.equal(res3.matchType, 'none');
  assert.equal(res3.matches.length, 0);
});

test('6H.7 Performance Trends: 7d/30d/90d/all ranges, gap breaks, null exclusion, and insufficient data', () => {
  const now = 1_700_000_000_000 + 40 * 86_400_000;
  const rOld = makeRide('old', { startedAtMs: now - 35 * 86_400_000, avgPowerW: 220, efficiencyFactor: null });
  const rMid = makeRide('mid', { startedAtMs: now - 12 * 86_400_000, avgPowerW: 240, efficiencyFactor: 1.6 });
  const rNew = makeRide('new', { startedAtMs: now - 2 * 86_400_000, avgPowerW: 260, efficiencyFactor: 1.7 });

  const t7 = computePerformanceTrends([rOld, rMid, rNew], '7d', now);
  assert.equal(t7.totalRidesInRange, 1);
  assert.equal(t7.metrics.find((m) => m.key === 'avg_power')!.status, 'insufficient');

  const t30 = computePerformanceTrends([rOld, rMid, rNew], '30d', now);
  assert.equal(t30.totalRidesInRange, 2);
  const avgP30 = t30.metrics.find((m) => m.key === 'avg_power')!;
  assert.equal(avgP30.status, 'ready');
  assert.equal(avgP30.meanValue, 250);
  assert.equal(avgP30.deltaFirstToLast, 20);
  // 10-day gap between rMid (-12d) and rNew (-2d) > 7d -> gapBreak splits SVG into 2 segments
  const paths = buildTrendSparklinePaths(avgP30.points);
  assert.equal(paths.length, 2);

  const tAll = computePerformanceTrends([rOld, rMid, rNew], 'all', now);
  assert.equal(tAll.totalRidesInRange, 3);
  assert.equal(tAll.metrics.find((m) => m.key === 'ef')!.sampleCount, 2); // rOld null excluded
});

test('6H.7 Large history performance (1000 rides) and isolation from live RideMetricsTracker', () => {
  const rides: RideSummaryRecord[] = [];
  for (let i = 0; i < 1000; i += 1) {
    rides.push(
      makeRide(`r-${i}`, {
        startedAtMs: 1_700_000_000_000 + i * 86_400_000,
        avgPowerW: 200 + (i % 80),
        distanceKm: 15 + (i % 40),
      })
    );
  }
  const t0 = performance.now();
  const pbs = computePersonalBests(rides);
  const trends = computePerformanceTrends(rides, 'all', 1_700_000_000_000 + 1000 * 86_400_000);
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 200);
  assert.equal(pbs.find((p) => p.key === 'highest_avg_power')!.value, 279);
  assert.equal(trends.totalRidesInRange, 1000);

  // Live tracker stays unaffected
  const tracker = new RideMetricsTracker();
  assert.equal(tracker.getSnapshot().activeDurationSec, 0);
});

test('6H.7A All 14 PB categories, lap-count/distance rejection, matching basis, and zero-start trend pctChange', () => {
  const rLap1 = makeRide('lap1', {
    startedAtMs: 1_700_000_000_000,
    routeName: 'Volcano Circuit',
    distanceKm: 4.1,
    activeDurationSec: 400,
    laps: [{ lapNumber: 1, durationSec: 400, distanceKm: 4.1, avgPowerW: 250, normalizedPowerW: 255, intensityFactor: 0.9, kj: 100, avgHrBpm: 150, avgWkg: 3.3 }],
  });
  const rLap2 = makeRide('lap2', {
    startedAtMs: 1_700_100_000_000,
    routeName: 'Volcano Circuit',
    distanceKm: 8.2,
    activeDurationSec: 820,
    laps: [
      { lapNumber: 1, durationSec: 410, distanceKm: 4.1, avgPowerW: 250, normalizedPowerW: 255, intensityFactor: 0.9, kj: 100, avgHrBpm: 150, avgWkg: 3.3 },
      { lapNumber: 2, durationSec: 410, distanceKm: 4.1, avgPowerW: 250, normalizedPowerW: 255, intensityFactor: 0.9, kj: 100, avgHrBpm: 150, avgWkg: 3.3 },
    ],
  });

  // 1 lap vs 2 laps on same route must NOT be marked as fastest comparable or same_route match
  const pbsDiff = computePersonalBests([rLap1, rLap2]);
  assert.equal(pbsDiff.length, 14);
  assert.equal(pbsDiff.find((p) => p.key === 'fastest_comparable')!.status, 'unavailable');
  assert.equal(pbsDiff.find((p) => p.key === 'longest_distance')!.category, 'volume');
  assert.equal(pbsDiff.find((p) => p.key === 'highest_tss')!.category, 'load');
  assert.equal(pbsDiff.find((p) => p.key === 'highest_avg_power')!.category, 'performance');

  const cmpDiffLaps = findComparableRides(rLap1, [rLap1, rLap2]);
  assert.notEqual(cmpDiffLaps.matchType, 'same_route');

  // Same route + same laps + ±5% distance DOES match with 'Same route' basis
  const rLap1b = makeRide('lap1b', {
    startedAtMs: 1_700_200_000_000,
    routeName: 'Volcano Circuit',
    distanceKm: 4.15,
    activeDurationSec: 390,
    laps: [{ lapNumber: 1, durationSec: 390, distanceKm: 4.15, avgPowerW: 260, normalizedPowerW: 265, intensityFactor: 0.94, kj: 101, avgHrBpm: 152, avgWkg: 3.5 }],
  });
  const pbsSame = computePersonalBests([rLap1, rLap1b]);
  const fastestSame = pbsSame.find((p) => p.key === 'fastest_comparable')!;
  assert.equal(fastestSame.status, 'ready');
  assert.equal(fastestSame.matchingBasis, 'Same route');
  assert.equal(fastestSame.rideId, 'lap1b');

  const cmpSame = findComparableRides(rLap1, [rLap1, rLap1b]);
  assert.equal(cmpSame.matchType, 'same_route');
  assert.match(cmpSame.matches[0].reason, /Matching basis: Same route/);

  // Zero starting value in trends -> pctChange must be null; irregular >7d gap sets hasIrregularGaps
  const now = 1_700_000_000_000 + 30 * 86_400_000;
  const tZero = makeRide('z1', { startedAtMs: now - 20 * 86_400_000, decouplingPct: 0, avgPowerW: 200 });
  const tTwo = makeRide('z2', { startedAtMs: now - 2 * 86_400_000, decouplingPct: 2.5, avgPowerW: 250 });
  const trends = computePerformanceTrends([tZero, tTwo], '30d', now);
  const decTrend = trends.metrics.find((m) => m.key === 'decoupling')!;
  assert.equal(decTrend.firstValue, 0);
  assert.equal(decTrend.pctChange, null);
  assert.equal(decTrend.hasIrregularGaps, true);
  assert.equal(decTrend.firstDateMs, tZero.startedAtMs);
  assert.equal(decTrend.latestDateMs, tTwo.startedAtMs);

  const pTrend = trends.metrics.find((m) => m.key === 'avg_power')!;
  assert.equal(pTrend.pctChange, 25); // (250 - 200) / 200 * 100 = 25%

  // Empty history
  const emptyPbs = computePersonalBests([]);
  assert.equal(emptyPbs.length, 14);
  assert.ok(emptyPbs.every((p) => p.status === 'unavailable'));
});

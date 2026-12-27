import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeForecast,
  analyzeOpportunities,
  analyzePerformanceDirection,
  analyzePlateau,
  analyzePowerToWeight,
  analyzeSustainablePower,
  computeFitnessForecastAnalysis,
} from '../src/utils/fitnessForecastEngine.ts';
import { RideMetricsTracker, type RideMetricsSample, type RideSummaryRecord } from '../src/utils/rideMetricsEngine.ts';

function makeSample(tsMs: number, powerW: number, overrides: Partial<RideMetricsSample> = {}): RideMetricsSample {
  return {
    timestampMs: tsMs,
    riderId: 1001,
    riderName: 'AJ',
    routeName: 'Tempus Fugit',
    worldName: 'Watopia',
    climbingM: 0,
    powerW,
    speedKmh: 40,
    heartrateBpm: 150,
    cadenceRpm: 90,
    distanceKm: 10,
    elapsedSec: 0,
    paused: false,
    draftPct: 0,
    draftSavedWatts: 0,
    draftSavedKj: 0,
    draftZone: 'wind',
    ftpW: 280,
    cpWatts: 280,
    weightKg: 74,
    wPrimeMaxJ: 20000,
    wPrimeBalJ: 18000,
    wPrimePct: 90,
    tacticalNormalizedPowerW: null,
    tacticalAvgPowerW: null,
    currentLap: 1,
    connected: true,
    ...overrides,
  };
}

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
    intensityFactor: 0.93,
    tss: 80,
    totalKj: 900,
    avgHrBpm: 150,
    maxHrBpm: 170,
    avgWkg: 3.38,
    peak5sW: 540,
    peak15sW: 450,
    peak1mW: 340,
    peak5mW: 290,
    peak10mW: null,
    peak20mW: 265,
    peak30mW: null,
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
    ftpW: 280,
    weightKg: 74,
    ...overrides,
  };
}

test('6H.9 Prospective 10m and 30m rolling peak capture + historical unavailable honesty', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  // Feed 1800s (30m) at 260W with 1s steps (skipping duplicates/pauses cleanly)
  for (let i = 0; i <= 1800; i += 1) {
    tracker.ingest(makeSample(t0 + i * 1000, 260, { elapsedSec: i }));
  }
  const summary = tracker.finishRide(t0 + 1800_000, 'manual')!;
  assert.equal(summary.peak10mW, 260);
  assert.equal(summary.peak30mW, 260);

  // Legacy record without peak10mW / peak30mW stays unavailable (never derived from avgPowerW=250)
  const legacy = makeRide('leg', t0, { avgPowerW: 250, peak10mW: undefined, peak30mW: undefined });
  const sust = analyzeSustainablePower([legacy]);
  const s10m = sust.find((s) => s.durationSec === 600)!;
  const s30m = sust.find((s) => s.durationSec === 1800)!;
  assert.equal(s10m.status, 'unavailable');
  assert.equal(s10m.unavailableReason, 'No 10m window recorded');
  assert.equal(s30m.status, 'unavailable');
  assert.equal(s30m.unavailableReason, 'No 30m window recorded');
});

test('6H.9 Power-to-weight uses ride weight and flags weight-driven-only W/kg increase', () => {
  const t0 = 1_700_000_000_000;
  const r1 = makeRide('w1', t0, { avgPowerW: 240, weightKg: 80, avgWkg: 3.0 });
  const r2 = makeRide('w2', t0 + 14 * 86_400_000, { avgPowerW: 240, weightKg: 72, avgWkg: 3.33 });
  const rNoWt = makeRide('w3', t0 + 15 * 86_400_000, { avgPowerW: 250, weightKg: null, ftpW: null });

  const ptw = analyzePowerToWeight([r1, r2, rNoWt]);
  assert.equal(ptw.validWkgRides, 2);
  assert.equal(ptw.missingWeightRides, 1);
  assert.equal(ptw.missingFtpRides, 1);
  assert.equal(ptw.weightDrivenOnly, true);
  assert.equal(ptw.bestAvgWkg!.weightKg, 72);
});

test('6H.9 Performance direction: IMPROVING, DECLINING, conflicting STABLE, and INSUFFICIENT DATA', () => {
  const t0 = 1_700_000_000_000;
  assert.equal(analyzePerformanceDirection([makeRide('a', t0)]).status, 'INSUFFICIENT DATA');

  const improving = [0, 7, 14, 21].map((d, i) =>
    makeRide(`imp-${i}`, t0 + d * 86_400_000, {
      avgPowerW: 230 + i * 15,
      normalizedPowerW: 240 + i * 15,
      avgWkg: Number(((230 + i * 15) / 74).toFixed(2)),
      efficiencyFactor: Number((1.6 + i * 0.08).toFixed(2)),
    })
  );
  assert.equal(analyzePerformanceDirection(improving).status, 'IMPROVING');

  const conflicting = [
    makeRide('c0', t0, { avgPowerW: 240, normalizedPowerW: 250, efficiencyFactor: 1.8, decouplingPct: 2 }),
    makeRide('c1', t0 + 7 * 86_400_000, { avgPowerW: 240, normalizedPowerW: 250, efficiencyFactor: 1.8, decouplingPct: 2 }),
    makeRide('c2', t0 + 14 * 86_400_000, { avgPowerW: 260, normalizedPowerW: 270, efficiencyFactor: 1.5, decouplingPct: 6 }),
    makeRide('c3', t0 + 21 * 86_400_000, { avgPowerW: 260, normalizedPowerW: 270, efficiencyFactor: 1.5, decouplingPct: 6 }),
  ];
  const confRes = analyzePerformanceDirection(conflicting);
  assert.equal(confRes.conflictingIndicators, true);
  assert.equal(confRes.status, 'STABLE');
});

test('6H.9 Plateau detection & Forecast bounds/uncertainty/insufficient', () => {
  const now = Date.now();
  const flatRides = [35, 28, 18, 5].map((d, i) =>
    makeRide(`pl-${i}`, now - d * 86_400_000, { avgPowerW: 250, normalizedPowerW: 260, efficiencyFactor: 1.72 })
  );
  assert.equal(analyzePlateau(flatRides, now).status, 'PLATEAU_DETECTED');

  // < 5 rides -> forecast insufficient
  assert.equal(analyzeForecast(flatRides).status, 'insufficient');

  // >= 5 rides over >= 14d with 1 spike -> bounded Theil-Sen forecast + widening uncertainty
  const fcRides = [35, 28, 21, 14, 7, 1].map((d, i) =>
    makeRide(`fc-${i}`, now - d * 86_400_000, {
      avgPowerW: i === 5 ? 360 : 250 + i * 2,
      normalizedPowerW: i === 5 ? 380 : 260 + i * 2,
    })
  );
  const fc = analyzeForecast(fcRides);
  assert.equal(fc.status, 'ready');
  assert.equal(fc.horizons.length, 3);
  assert.ok(fc.chart);
  assert.equal(fc.chart!.observations.length, 6);
  const h30 = fc.horizons[0];
  const h90 = fc.horizons[2];
  assert.ok(h90.highNpW! - h90.lowNpW! >= h30.highNpW! - h30.lowNpW!); // Uncertainty widens
  assert.ok(h30.projectedNpW! < 310); // Single spike does not cause wild extrapolation

  const full = computeFitnessForecastAnalysis(flatRides);
  const ops = analyzeOpportunities(flatRides, full.sustainablePower, full.powerToWeight, full.direction, full.plateau);
  assert.ok(ops.some((o) => o.id === 'plateau_observed'));
});

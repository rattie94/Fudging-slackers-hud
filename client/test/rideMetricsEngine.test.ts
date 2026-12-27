import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RIDE_METRICS_SETTINGS,
  getRideMetricsStorageKey,
  moveItemInList,
  sanitizeRideMetricsSettings,
} from '../src/utils/rideMetricsConfig.ts';
import { RideMetricsTracker, type RideMetricsSample } from '../src/utils/rideMetricsEngine.ts';

function makeSample(overrides: Partial<RideMetricsSample> = {}): RideMetricsSample {
  return {
    timestampMs: 1_700_000_000_000,
    powerW: 250,
    speedKmh: 40,
    heartrateBpm: 155,
    cadenceRpm: 90,
    distanceKm: 10,
    elapsedSec: 900,
    paused: false,
    draftPct: 22,
    draftSavedWatts: 55,
    draftSavedKj: 12.4,
    draftZone: 'sweet_spot',
    ftpW: 250,
    cpWatts: null,
    weightKg: 75,
    wPrimeMaxJ: 20000,
    wPrimeBalJ: 16500,
    wPrimePct: 82.5,
    tacticalNormalizedPowerW: null,
    tacticalAvgPowerW: null,
    currentLap: 1,
    connected: true,
    ...overrides,
  };
}

test('RideMetricsTracker: rolling averages, NP/IF/TSS/kJ, duplicate prevention, and warmup honesty', () => {
  const tracker = new RideMetricsTracker();
  const baseMs = 1_700_000_000_000;

  // Before any sample: unavailable
  assert.equal(tracker.getSnapshot(baseMs).status, 'unavailable');
  assert.equal(tracker.getSnapshot(baseMs).power.currentW.status, 'unavailable');

  // Feed 65 seconds at steady 250W (= FTP) -> IF should be 1.00, NP 250W, 65s TSS ~ 1.8
  for (let s = 0; s <= 65; s += 1) {
    tracker.ingest(
      makeSample({
        timestampMs: baseMs + s * 1000,
        powerW: 250,
        elapsedSec: s,
        distanceKm: s * 0.011,
      })
    );
  }

  // Duplicate packet with same timestampMs must NOT double-count energy or duration
  const beforeDup = tracker.getSnapshot(baseMs + 65_000);
  tracker.ingest(makeSample({ timestampMs: baseMs + 65_000, powerW: 500, elapsedSec: 65 }));
  const afterDup = tracker.getSnapshot(baseMs + 65_000);
  assert.equal(afterDup.trainingLoad.accumulatedKj.value, beforeDup.trainingLoad.accumulatedKj.value);
  assert.equal(afterDup.activeDurationSec, 65);

  assert.equal(afterDup.power.currentW.value, 250);
  assert.equal(afterDup.power.avg3sW.value, 250);
  assert.equal(afterDup.power.avg5sW.value, 250);
  assert.equal(afterDup.power.avg10sW.value, 250);
  assert.equal(afterDup.power.avg1mW.value, 250);
  assert.equal(afterDup.power.avg5mW.status, 'warming_up');
  assert.equal(afterDup.power.avg20mW.status, 'warming_up');
  assert.equal(afterDup.power.wkg.value, 3.33);
  assert.equal(afterDup.trainingLoad.normalizedPowerW.value, 250);
  assert.equal(afterDup.trainingLoad.intensityFactor.value, 1);
  assert.ok(Math.abs((afterDup.trainingLoad.tss.value ?? 0) - 1.8) < 0.2);
  assert.ok(Math.abs((afterDup.trainingLoad.accumulatedKj.value ?? 0) - 16.3) < 0.3);
  assert.equal(afterDup.effort.zones.value?.[3].pct, 100); // Z4 Threshold (100% FTP)
  assert.equal(afterDup.draft.savedWatts.value, 55);
  assert.equal(afterDup.draft.zone, 'sweet_spot');
});

test('RideMetricsTracker: missing FTP/weight/draft/W\' remain unavailable (never fabricated as 0) and laps track cleanly', () => {
  const tracker = new RideMetricsTracker();
  const baseMs = 1_700_000_100_000;

  for (let s = 1; s <= 40; s += 1) {
    tracker.ingest(
      makeSample({
        timestampMs: baseMs + s * 1000,
        powerW: 200,
        ftpW: null,
        weightKg: null,
        wPrimeMaxJ: null,
        wPrimeBalJ: null,
        wPrimePct: null,
        draftPct: null,
        draftSavedWatts: null,
        draftSavedKj: null,
        draftZone: null,
        distanceKm: 5 + s * 0.01,
        currentLap: 1,
      })
    );
  }

  const snap1 = tracker.getSnapshot(baseMs + 40_000);
  assert.equal(snap1.power.wkg.status, 'unavailable');
  assert.equal(snap1.trainingLoad.intensityFactor.status, 'unavailable');
  assert.equal(snap1.trainingLoad.tss.status, 'unavailable');
  assert.equal(snap1.effort.zones.status, 'unavailable');
  assert.equal(snap1.effort.wPrimeBalJ.status, 'unavailable');
  assert.equal(snap1.draft.savedWatts.status, 'unavailable');
  assert.equal(snap1.draft.trend, 'unavailable');

  // Advance to Lap 2 at 300W
  for (let s = 41; s <= 50; s += 1) {
    tracker.ingest(
      makeSample({
        timestampMs: baseMs + s * 1000,
        powerW: 300,
        ftpW: null,
        weightKg: null,
        distanceKm: 5 + s * 0.01,
        currentLap: 2,
      })
    );
  }
  const snap2 = tracker.getSnapshot(baseMs + 50_000);
  assert.equal(snap2.effort.lapNumber, 2);
  assert.equal(snap2.effort.lapAvgPowerW.value, 300);
  assert.equal(snap2.effort.lapDurationSec.value, 10);
});

test('RideMetricsConfig: multi-instance keys, sanitization, and section/metric reordering', () => {
  assert.equal(getRideMetricsStorageKey('default'), 'fs-ride-metrics-v1');
  assert.equal(getRideMetricsStorageKey('m2'), 'fs-ride-metrics-v1:m2');

  const reordered = moveItemInList(DEFAULT_RIDE_METRICS_SETTINGS.sectionOrder, 0, 1);
  assert.deepEqual(reordered, [
    'training_load',
    'power',
    'efficiency',
    'live_trends',
    'effort',
    'draft',
    'lap_history',
    'ride_summary',
    'ride_history',
    'performance_insights',
    'training_progression',
    'fitness_forecast',
  ]);

  const sanitized = sanitizeRideMetricsSettings({
    layoutMode: 'compact',
    sectionOrder: ['draft', 'power'],
  });
  assert.equal(sanitized.layoutMode, 'compact');
  assert.deepEqual(sanitized.sectionOrder, [
    'draft',
    'power',
    'training_load',
    'efficiency',
    'live_trends',
    'effort',
    'lap_history',
    'ride_summary',
    'ride_history',
    'performance_insights',
    'training_progression',
    'fitness_forecast',
  ]);
});

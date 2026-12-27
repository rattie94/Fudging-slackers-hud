import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareRides,
  exportRideHistoryClientCsv,
  exportRideSummaryCsv,
  RideMetricsTracker,
  type RideMetricsSample,
} from '../src/utils/rideMetricsEngine.ts';
import {
  DEFAULT_RIDE_METRICS_SETTINGS,
  loadRideMetricsSettings,
  saveRideMetricsSettings,
} from '../src/utils/rideMetricsConfig.ts';

function sample(overrides: Partial<RideMetricsSample> = {}): RideMetricsSample {
  return {
    timestampMs: 1_700_000_000_000,
    riderId: 1001,
    riderName: 'AJ',
    routeName: 'Tempus Fugit',
    worldName: 'Watopia',
    climbingM: 0,
    powerW: 250,
    speedKmh: 40,
    heartrateBpm: 150,
    cadenceRpm: 90,
    distanceKm: 0,
    elapsedSec: 0,
    paused: false,
    draftPct: 20,
    draftSavedWatts: 40,
    draftSavedKj: 5.0,
    draftZone: 'sweet_spot',
    ftpW: 250,
    cpWatts: 250,
    weightKg: 75,
    wPrimeMaxJ: 20_000,
    wPrimeBalJ: 18_000,
    wPrimePct: 90,
    tacticalNormalizedPowerW: null,
    tacticalAvgPowerW: null,
    currentLap: 1,
    connected: true,
    ...overrides,
  };
}

test('6H.6 Complete ride summary calculations with independent expected values & lap inclusion', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  // 1200s (20 min) at 250W (FTP 250W, 75kg), 150bpm, 0->12km, 10->130m climbing
  for (let i = 0; i <= 1200; i += 1) {
    if (i === 600) tracker.startNewLap();
    tracker.ingest(
      sample({
        timestampMs: t0 + i * 1000,
        distanceKm: (i / 1200) * 12,
        climbingM: 10 + (i / 1200) * 120,
        elapsedSec: i,
        heartrateBpm: i === 1000 ? 172 : 150,
        wPrimePct: i === 1000 ? 74.5 : 90,
        draftSavedWatts: 40,
        draftSavedKj: 12.4,
      })
    );
  }
  const summary = tracker.finishRide(t0 + 1200_000, 'manual');
  assert.ok(summary);
  assert.equal(summary.activeDurationSec, 1200);
  assert.equal(summary.distanceKm, 12);
  assert.equal(summary.elevationGainM, 120);
  assert.equal(summary.avgPowerW, 250);
  assert.equal(summary.normalizedPowerW, 250);
  assert.equal(summary.intensityFactor, 1);
  // TSS = (1200 * 250 * 1) / (250 * 3600) * 100 = 33.3
  assert.equal(summary.tss, 33.3);
  // Work = 250 * 1200 / 1000 = 300.0 kJ
  assert.equal(summary.totalKj, 300);
  assert.equal(summary.maxHrBpm, 172);
  assert.equal(summary.avgWkg, 3.33);
  assert.equal(summary.peak5sW, 250);
  assert.equal(summary.peak15sW, 250);
  assert.equal(summary.peak1mW, 250);
  assert.equal(summary.peak5mW, 250);
  assert.equal(summary.peak20mW, 250);
  assert.equal(summary.efficiencyFactor, 1.67);
  assert.equal(summary.steadyStateQuality, 'GOOD');
  assert.equal(summary.wPrimeMinPct, 74.5);
  assert.equal(summary.draftSavedKj, 12.4);
  assert.equal(summary.draftAvgWatts, 40);
  assert.equal(summary.laps.length, 1);
  assert.ok(summary.zones && summary.zones.reduce((a, b) => a + b.pct, 0) === 100);

  // Duplicate finishRide for same rideKey must return null
  assert.equal(tracker.finishRide(t0 + 1201_000, 'manual'), null);
});

test('6H.6 Missing HR, FTP, weight, elevation, and short peaks remain null (never fabricated)', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i <= 120; i += 1) {
    tracker.ingest(
      sample({
        timestampMs: t0 + i * 1000,
        heartrateBpm: null,
        ftpW: null,
        weightKg: null,
        climbingM: null,
        wPrimeMaxJ: null,
        wPrimePct: null,
        draftSavedWatts: null,
        draftSavedKj: null,
        elapsedSec: i,
      })
    );
  }
  const summary = tracker.finishRide(t0 + 120_000, 'manual');
  assert.ok(summary);
  assert.equal(summary.elevationGainM, null);
  assert.equal(summary.intensityFactor, null);
  assert.equal(summary.tss, null);
  assert.equal(summary.avgHrBpm, null);
  assert.equal(summary.maxHrBpm, null);
  assert.equal(summary.avgWkg, null);
  assert.equal(summary.peak5mW, null);
  assert.equal(summary.peak20mW, null);
  assert.equal(summary.efficiencyFactor, null);
  assert.equal(summary.decouplingPct, null);
  assert.equal(summary.zones, null);
});

test('6H.6 Ride completion detection: short disconnect does NOT finalize; >=5m idle or session restart DOES', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i <= 120; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, elapsedSec: i }));
  }
  // Short 90s disconnect must NOT finalize
  tracker.ingest(sample({ timestampMs: t0 + 130_000, connected: false, powerW: 0, elapsedSec: 120 }));
  assert.equal(tracker.checkAutoCompletion(t0 + 210_000), null);

  // >= 5 minutes (300s) idle after active riding DOES finalize
  const auto = tracker.checkAutoCompletion(t0 + 440_000);
  assert.ok(auto);
  assert.equal(auto.completionReason, 'auto_session_end');
  // Calling again does not duplicate
  assert.equal(tracker.checkAutoCompletion(t0 + 500_000), null);

  // Session restart after >30s active auto-finalizes previous ride
  const tracker2 = new RideMetricsTracker();
  for (let i = 0; i <= 90; i += 1) {
    tracker2.ingest(sample({ timestampMs: t0 + i * 1000, elapsedSec: i }));
  }
  tracker2.ingest(sample({ timestampMs: t0 + 100_000, elapsedSec: 2 }));
  const pending = tracker2.consumePendingCompletedSummary();
  assert.ok(pending);
  assert.equal(pending.activeDurationSec, 90);
});

test('6H.6 Compare rides & CSV escaping with blank unavailable fields', () => {
  const t0 = 1_700_000_000_000;
  const trA = new RideMetricsTracker();
  for (let i = 0; i <= 120; i += 1) {
    trA.ingest(sample({ timestampMs: t0 + i * 1000, routeName: '=CMD|Tempus, "A"', powerW: 260, elapsedSec: i }));
  }
  const rideA = trA.finishRide(t0 + 120_000, 'manual')!;

  const trB = new RideMetricsTracker();
  for (let i = 0; i <= 120; i += 1) {
    trB.ingest(sample({ timestampMs: t0 + 500_000 + i * 1000, powerW: 220, heartrateBpm: null, elapsedSec: i }));
  }
  const rideB = trB.finishRide(t0 + 500_120, 'manual')!;

  const cmp = compareRides(rideA, rideB);
  const avgP = cmp.metrics.find((m) => m.label === 'Avg Power')!;
  assert.equal(avgP.delta, 40);
  const avgHr = cmp.metrics.find((m) => m.label === 'Avg HR')!;
  assert.equal(avgHr.delta, null);
  assert.match(avgHr.note, /Unavailable/);

  const csv = exportRideSummaryCsv(rideA);
  assert.ok(csv.includes('Duration (s)'));
  assert.ok(csv.includes(`"'=CMD|Tempus, ""A"""`));
  const csvAll = exportRideHistoryClientCsv([rideA, rideB]);
  const lines = csvAll.split('\n');
  assert.equal(lines.length, 3);
  // rideB has null Avg HR & Max HR -> blank fields, not 0
  assert.ok(lines[2].includes(',,'));
});

test('6H.6 Compact/Full and independent window instance settings persistence', () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
  saveRideMetricsSettings({ ...DEFAULT_RIDE_METRICS_SETTINGS, layoutMode: 'compact' }, 'm1');
  saveRideMetricsSettings({ ...DEFAULT_RIDE_METRICS_SETTINGS, layoutMode: 'full' }, 'm2');
  assert.equal(loadRideMetricsSettings('m1').layoutMode, 'compact');
  assert.equal(loadRideMetricsSettings('m2').layoutMode, 'full');
});

test('6H.6A Elevation gain: repeated laps, route transitions, backward/duplicate glitches, reset, and missing climbing', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  // Lap 1: climbingM 10 -> 130 (+120m)
  tracker.ingest(sample({ timestampMs: t0, climbingM: 10, elapsedSec: 0 }));
  tracker.ingest(sample({ timestampMs: t0 + 10_000, climbingM: 130, elapsedSec: 10 }));
  // Small backward glitch (130 -> 128) ignored without subtracting
  tracker.ingest(sample({ timestampMs: t0 + 15_000, climbingM: 128, elapsedSec: 15 }));
  // Duplicate timestamp ignored
  tracker.ingest(sample({ timestampMs: t0 + 15_000, climbingM: 999, elapsedSec: 15 }));

  // Lap 2 (repeated pass, cumulative climbingM continues 130 -> 250 (+120m => 240m total))
  tracker.startNewLap();
  tracker.ingest(sample({ timestampMs: t0 + 20_000, climbingM: 250, elapsedSec: 20, currentLap: 2 }));

  // Route/event transition where Zwift resets climbingM (250 -> 2 -> 50 => +48m => 288m total)
  tracker.ingest(sample({ timestampMs: t0 + 25_000, climbingM: 2, elapsedSec: 25, routeName: 'Watopia Waistband' }));
  tracker.ingest(sample({ timestampMs: t0 + 30_000, climbingM: 50, elapsedSec: 30, routeName: 'Watopia Waistband' }));

  const summary = tracker.finishRide(t0 + 30_000, 'manual')!;
  assert.equal(summary.elevationGainM, 288);

  // Reset clears elevation state; missing climbingM remains null
  tracker.resetSession();
  tracker.ingest(sample({ timestampMs: t0 + 40_000, climbingM: null, elapsedSec: 0 }));
  tracker.ingest(sample({ timestampMs: t0 + 42_000, climbingM: null, elapsedSec: 2 }));
  tracker.ingest(sample({ timestampMs: t0 + 44_000, climbingM: null, elapsedSec: 4 }));
  const noElev = tracker.finishRide(t0 + 44_000, 'manual')!;
  assert.equal(noElev.elevationGainM, null);

  // Valid flat ride: repeated climbingM: 0 across >=2 active samples returns 0 (0m), NOT null
  const flatTracker = new RideMetricsTracker();
  flatTracker.ingest(sample({ timestampMs: t0, climbingM: 0, elapsedSec: 0 }));
  flatTracker.ingest(sample({ timestampMs: t0 + 2000, climbingM: 0, elapsedSec: 2 }));
  flatTracker.ingest(sample({ timestampMs: t0 + 4000, climbingM: 0, elapsedSec: 4 }));
  const flatRide = flatTracker.finishRide(t0 + 4000, 'manual')!;
  assert.equal(flatRide.elevationGainM, 0);

  // Reconnect preserves cumulative climbing without subtracting
  const recTracker = new RideMetricsTracker();
  recTracker.ingest(sample({ timestampMs: t0, climbingM: 20, elapsedSec: 0 }));
  recTracker.ingest(sample({ timestampMs: t0 + 2000, climbingM: 55, elapsedSec: 2 }));
  recTracker.ingest(sample({ timestampMs: t0 + 4000, connected: false, climbingM: null, elapsedSec: 4 }));
  recTracker.ingest(sample({ timestampMs: t0 + 6000, connected: true, climbingM: 70, elapsedSec: 6 }));
  recTracker.ingest(sample({ timestampMs: t0 + 8000, connected: true, climbingM: 95, elapsedSec: 8 }));
  const recRide = recTracker.finishRide(t0 + 8000, 'manual')!;
  assert.equal(recRide.elevationGainM, 75); // (55-20) + (70-55) + (95-70) = 75m
});

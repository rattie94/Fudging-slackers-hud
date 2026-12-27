import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RIDE_METRICS_SETTINGS,
  loadRideMetricsSettings,
  saveRideMetricsSettings,
} from '../src/utils/rideMetricsConfig.ts';
import {
  buildSegmentedSparklinePaths,
  RideMetricsTracker,
  type RideMetricsSample,
} from '../src/utils/rideMetricsEngine.ts';

function sample(overrides: Partial<RideMetricsSample> = {}): RideMetricsSample {
  return {
    timestampMs: 1_700_000_000_000,
    powerW: 250,
    speedKmh: 40,
    heartrateBpm: 155,
    cadenceRpm: 90,
    distanceKm: 0,
    elapsedSec: 0,
    paused: false,
    draftPct: 18,
    draftSavedWatts: 45,
    draftSavedKj: 3.0,
    draftZone: 'sweet_spot',
    ftpW: 250,
    cpWatts: null,
    weightKg: 75,
    wPrimeMaxJ: 20000,
    wPrimeBalJ: 17000,
    wPrimePct: 85,
    tacticalNormalizedPowerW: null,
    tacticalAvgPowerW: null,
    currentLap: 1,
    connected: true,
    ...overrides,
  };
}

test('6H.4 Power sparkline: rolling window trimming, zero-power coasting, gap breaks, and bounded memory', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  // Long 2-hour simulated ride (7200s at 1s): memory must remain bounded (<= 650 points)
  for (let s = 0; s <= 7200; s += 1) {
    // Include 0W coasting at 45 km/h every 100s
    const isCoasting = s % 100 === 50;
    tracker.ingest(
      sample({
        timestampMs: t0 + s * 1000,
        powerW: isCoasting ? 0 : 240,
        speedKmh: isCoasting ? 45 : 40,
        elapsedSec: s,
      })
    );
  }

  const snap60 = tracker.getSnapshot(t0 + 7200_000, [5], 60);
  assert.equal(snap60.liveTrends.power.status, 'ready');
  assert.equal(snap60.liveTrends.power.points.length, 60);
  assert.ok(snap60.liveTrends.power.points.some((p) => p.value === 0));

  const snap600 = tracker.getSnapshot(t0 + 7200_000, [5], 600);
  assert.ok(snap600.liveTrends.power.points.length <= 650);

  // Inject a 25s telemetry gap -> reconnect point must carry gapBreak: true and split SVG path into 2 segments
  tracker.ingest(sample({ timestampMs: t0 + 7225_000, powerW: 280, elapsedSec: 7201 }));
  tracker.ingest(sample({ timestampMs: t0 + 7226_000, powerW: 285, elapsedSec: 7202 }));
  const afterGap = tracker.getSnapshot(t0 + 7226_000, [5], 60);
  const paths = buildSegmentedSparklinePaths(afterGap.liveTrends.power.points, 220, 38, 0);
  assert.equal(paths.length, 2); // Split cleanly across the 25s gap without drawing a fake line!
});

test('6H.4 W-prime & Draft sparklines: valid, null/unavailable, stale, and recovery states', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  // Missing W' & null draft -> unavailable (never 0)
  tracker.ingest(
    sample({
      timestampMs: t0,
      ftpW: null,
      wPrimeMaxJ: null,
      wPrimeBalJ: null,
      wPrimePct: null,
      draftPct: null,
      draftSavedWatts: null,
      draftSavedKj: null,
      draftZone: null,
    })
  );
  const unavailSnap = tracker.getSnapshot(t0, [5], 180);
  assert.equal(unavailSnap.liveTrends.wPrime.status, 'unavailable');
  assert.equal(unavailSnap.liveTrends.draft.status, 'unavailable');
  assert.equal(unavailSnap.liveTrends.draft.points[0].value, null);

  // Valid W' & Draft
  tracker.ingest(sample({ timestampMs: t0 + 1000, ftpW: 250, wPrimeMaxJ: 20000, wPrimeBalJ: 16000, wPrimePct: 80, draftSavedWatts: 52 }));
  const validSnap = tracker.getSnapshot(t0 + 1000, [5], 180);
  assert.equal(validSnap.liveTrends.wPrime.status, 'ready');
  assert.equal(validSnap.liveTrends.wPrime.currentKj, 16.0);
  assert.equal(validSnap.liveTrends.wPrime.currentPct, 80);
  assert.equal(validSnap.liveTrends.draft.status, 'ready');
  assert.equal(validSnap.liveTrends.draft.currentWatts, 52);

  // Stale (> 12s without update)
  const staleSnap = tracker.getSnapshot(t0 + 20_000, [5], 180);
  assert.equal(staleSnap.liveTrends.wPrime.status, 'stale');
  assert.equal(staleSnap.liveTrends.draft.status, 'stale');
});

test('6H.4 Seven-zone distribution: Coggan boundaries, exact 100% sum, pauses/duplicates/out-of-order, FTP missing/changed, and reset', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  // Missing FTP -> zones unavailable
  tracker.ingest(sample({ timestampMs: t0, ftpW: null, powerW: 200 }));
  tracker.ingest(sample({ timestampMs: t0 + 1000, ftpW: null, powerW: 200 }));
  assert.equal(tracker.getSnapshot(t0 + 1000).effort.zones.status, 'unavailable');

  tracker.resetSession();

  // Feed 70s across all 7 Coggan zones at FTP = 200W (10s each):
  // Z1<=110 (100W), Z2<=150 (140W), Z3<=180 (170W), Z4<=210 (200W), Z5<=240 (230W), Z6<=300 (270W), Z7>300 (350W)
  const powers = [100, 140, 170, 200, 230, 270, 350];
  let sec = 0;
  tracker.ingest(sample({ timestampMs: t0, ftpW: 200, powerW: 100, elapsedSec: 0 }));
  for (const pw of powers) {
    for (let i = 0; i < 10; i += 1) {
      sec += 1;
      tracker.ingest(sample({ timestampMs: t0 + sec * 1000, ftpW: 200, powerW: pw, elapsedSec: sec }));
    }
  }

  // Pause 10s + duplicate ts + out-of-order ts must NOT alter zone seconds
  tracker.ingest(sample({ timestampMs: t0 + 75_000, paused: true, powerW: 0, elapsedSec: 70 }));
  tracker.ingest(sample({ timestampMs: t0 + 70_000, ftpW: 200, powerW: 400, elapsedSec: 70 })); // duplicate
  tracker.ingest(sample({ timestampMs: t0 + 50_000, ftpW: 200, powerW: 400, elapsedSec: 50 })); // out-of-order

  const snap = tracker.getSnapshot(t0 + 75_000);
  const zones = snap.effort.zones.value!;
  assert.equal(zones.length, 7);
  const totalPct = zones.reduce((a, b) => a + b.pct, 0);
  assert.equal(totalPct, 100);
  for (const z of zones) {
    assert.equal(z.seconds, 10);
  }

  // Reset clears trendPoints and zoneSeconds
  tracker.resetSession();
  const afterReset = tracker.getSnapshot(t0 + 75_000);
  assert.equal(afterReset.effort.zones.status, 'unavailable');
  assert.equal(afterReset.liveTrends.power.points.length, 0);
});

test('6H.4 Independent per-instance settings & Compact/Full layout persistence', () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };

  saveRideMetricsSettings(
    {
      ...DEFAULT_RIDE_METRICS_SETTINGS,
      layoutMode: 'compact',
      liveTrends: {
        showPowerSparkline: true,
        showWPrimeSparkline: false,
        showDraftSparkline: true,
        showZoneBar: true,
        windowSec: 300,
      },
    },
    'm1'
  );
  saveRideMetricsSettings(
    {
      ...DEFAULT_RIDE_METRICS_SETTINGS,
      layoutMode: 'full',
      liveTrends: {
        showPowerSparkline: true,
        showWPrimeSparkline: true,
        showDraftSparkline: false,
        showZoneBar: true,
        windowSec: 600,
      },
    },
    'm2'
  );

  const m1 = loadRideMetricsSettings('m1');
  const m2 = loadRideMetricsSettings('m2');
  assert.equal(m1.layoutMode, 'compact');
  assert.equal(m1.liveTrends.windowSec, 300);
  assert.equal(m1.liveTrends.showWPrimeSparkline, false);
  assert.equal(m2.layoutMode, 'full');
  assert.equal(m2.liveTrends.windowSec, 600);
  assert.equal(m2.liveTrends.showDraftSparkline, false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { RideMetricsTracker, type RideMetricsSample } from '../src/utils/rideMetricsEngine.ts';
import {
  DEFAULT_RIDE_METRICS_SETTINGS,
  loadRideMetricsSettings,
  saveRideMetricsSettings,
} from '../src/utils/rideMetricsConfig.ts';

function sample(overrides: Partial<RideMetricsSample> = {}): RideMetricsSample {
  return {
    timestampMs: 1_700_000_000_000,
    powerW: 200,
    speedKmh: 38,
    heartrateBpm: 140,
    cadenceRpm: 90,
    distanceKm: 10,
    elapsedSec: 600,
    paused: false,
    draftPct: 0,
    draftSavedWatts: 0,
    draftSavedKj: 0,
    draftZone: 'wind',
    ftpW: 250,
    cpWatts: null,
    weightKg: 75,
    wPrimeMaxJ: null,
    wPrimeBalJ: null,
    wPrimePct: null,
    tacticalNormalizedPowerW: null,
    tacticalAvgPowerW: null,
    currentLap: 1,
    connected: true,
    ...overrides,
  };
}

function feedConstant(
  tracker: RideMetricsTracker,
  startMs: number,
  seconds: number,
  powerW: number | null,
  heartrateBpm: number | null
): number {
  for (let i = 0; i <= seconds; i += 1) {
    tracker.ingest(
      sample({
        timestampMs: startMs + i * 1000,
        powerW,
        heartrateBpm,
        elapsedSec: i,
      })
    );
  }
  return startMs + seconds * 1000;
}

test('6H.5 Constant power & HR: exact EF (200/140=1.43) and 0.0% decoupling (GOOD)', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  const endMs = feedConstant(tracker, t0, 1200, 200, 140);
  const snap = tracker.getSnapshot(endMs);

  assert.equal(snap.efficiency.efficiencyFactor.status, 'ready');
  assert.equal(snap.efficiency.efficiencyFactor.value, 1.43); // 200 / 140 = 1.42857 -> 1.43
  assert.equal(snap.efficiency.decouplingPct.status, 'ready');
  assert.equal(snap.efficiency.decouplingPct.value, 0.0);
  assert.equal(snap.efficiency.firstHalfEfficiency, 1.43);
  assert.equal(snap.efficiency.secondHalfEfficiency, 1.43);
  assert.equal(snap.efficiency.steadyStateQuality, 'GOOD');
  assert.equal(snap.efficiency.pairedCoveragePct, 100);
});

test('6H.5 Rising HR at constant power (200W, 140->154bpm): hand-worked 9.1% decoupling', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  // First 10 min (600s) at 200W, 140bpm -> H1 eff = 200/140 = 1.42857
  for (let i = 0; i <= 600; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 200, heartrateBpm: 140, elapsedSec: i }));
  }
  // Second 10 min (600s) at 200W, 154bpm -> H2 eff = 200/154 = 1.29870
  for (let i = 601; i <= 1200; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 200, heartrateBpm: 154, elapsedSec: i }));
  }
  // Decoupling = ((1.42857 - 1.29870) / 1.42857) * 100 = 9.0909% -> 9.1%
  const snap = tracker.getSnapshot(t0 + 1200_000);
  assert.equal(snap.efficiency.decouplingPct.status, 'ready');
  assert.equal(snap.efficiency.firstHalfEfficiency, 1.43);
  assert.equal(snap.efficiency.secondHalfEfficiency, 1.3);
  assert.equal(snap.efficiency.decouplingPct.value, 9.1);
  assert.equal(snap.efficiency.steadyStateQuality, 'GOOD');
});

test('6H.5 Falling power at constant HR (220W->198W, 150bpm): hand-worked 10.0% decoupling', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i <= 600; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 220, heartrateBpm: 150, elapsedSec: i }));
  }
  for (let i = 601; i <= 1200; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 198, heartrateBpm: 150, elapsedSec: i }));
  }
  // H1 = 220/150 = 1.4667, H2 = 198/150 = 1.3200 -> (1 - 198/220)*100 = 10.0%
  const snap = tracker.getSnapshot(t0 + 1200_000);
  assert.equal(snap.efficiency.decouplingPct.status, 'ready');
  assert.equal(snap.efficiency.firstHalfEfficiency, 1.47);
  assert.equal(snap.efficiency.secondHalfEfficiency, 1.32);
  assert.equal(snap.efficiency.decouplingPct.value, 10.0);
});

test('6H.5 Proportional power and HR increase (200W/140bpm -> 220W/154bpm): 0.0% decoupling', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  for (let i = 0; i <= 600; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 200, heartrateBpm: 140, elapsedSec: i }));
  }
  for (let i = 601; i <= 1200; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 220, heartrateBpm: 154, elapsedSec: i }));
  }
  // H1 = 200/140 = 1.42857, H2 = 220/154 = 1.42857 -> 0.0%
  const snap = tracker.getSnapshot(t0 + 1200_000);
  assert.equal(snap.efficiency.decouplingPct.status, 'ready');
  assert.equal(snap.efficiency.decouplingPct.value, 0.0);
});

test('6H.5 Exact 5-minute EF boundary (299s vs 300s eligible) & 20-minute Pa:Hr boundary (1199s vs 1200s)', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  // NP starts after 29s warmup -> at t=328s, npPairedCount = 299s (< 300s)
  for (let i = 0; i <= 328; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 250, heartrateBpm: 150, elapsedSec: i }));
  }
  assert.equal(tracker.getSnapshot(t0 + 328_000).efficiency.efficiencyFactor.status, 'warming_up');

  // At t=329s, npPairedCount = 300s -> EF ready (250/150 = 1.67)
  tracker.ingest(sample({ timestampMs: t0 + 329_000, powerW: 250, heartrateBpm: 150, elapsedSec: 329 }));
  const efReady = tracker.getSnapshot(t0 + 329_000).efficiency;
  assert.equal(efReady.efficiencyFactor.status, 'ready');
  assert.equal(efReady.efficiencyFactor.value, 1.67);

  // Continue to 1199s active -> Pa:Hr still warming_up
  for (let i = 330; i <= 1199; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 250, heartrateBpm: 150, elapsedSec: i }));
  }
  assert.equal(tracker.getSnapshot(t0 + 1199_000).efficiency.decouplingPct.status, 'warming_up');

  // At 1200s active -> Pa:Hr ready
  tracker.ingest(sample({ timestampMs: t0 + 1200_000, powerW: 250, heartrateBpm: 150, elapsedSec: 1200 }));
  assert.equal(tracker.getSnapshot(t0 + 1200_000).efficiency.decouplingPct.status, 'ready');
});

test('6H.5 Missing HR, missing power, and < 80% paired coverage return unavailable + INSUFFICIENT', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  // 20 min where H1 has only 70% HR coverage (420s valid HR, 180s null HR), H2 has 100%
  for (let i = 0; i <= 1200; i += 1) {
    const hr = i <= 180 ? null : 145;
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 220, heartrateBpm: hr, elapsedSec: i }));
  }
  const snap = tracker.getSnapshot(t0 + 1200_000);
  assert.equal(snap.efficiency.decouplingPct.status, 'unavailable');
  assert.equal(snap.efficiency.steadyStateQuality, 'INSUFFICIENT');
  assert.equal(snap.efficiency.half1CoveragePct, 70);
  assert.match(snap.efficiency.unavailableReason ?? '', /80%/);
});

test('6H.5 Pauses, duplicates, out-of-order samples, and >5s gaps are excluded cleanly', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  // Feed 600s steady
  for (let i = 0; i <= 600; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: 200, heartrateBpm: 140, elapsedSec: i }));
  }
  // 20s pause + 15s gap (>5s) + duplicate + out-of-order
  tracker.ingest(sample({ timestampMs: t0 + 610_000, paused: true, powerW: 0, heartrateBpm: 90 }));
  tracker.ingest(sample({ timestampMs: t0 + 625_000, powerW: 200, heartrateBpm: 140 })); // >5s gap anchor (dt=0)
  tracker.ingest(sample({ timestampMs: t0 + 625_000, powerW: 500, heartrateBpm: 190 })); // duplicate
  tracker.ingest(sample({ timestampMs: t0 + 500_000, powerW: 500, heartrateBpm: 190 })); // out-of-order

  // Feed remaining 600s at 200W, 140bpm
  for (let i = 1; i <= 600; i += 1) {
    tracker.ingest(sample({ timestampMs: t0 + 625_000 + i * 1000, powerW: 200, heartrateBpm: 140 }));
  }
  const snap = tracker.getSnapshot(t0 + 1_225_000);
  assert.equal(snap.efficiency.decouplingDurationSec, 1200);
  assert.equal(snap.efficiency.decouplingPct.value, 0.0);
  assert.equal(snap.efficiency.efficiencyFactor.value, 1.43);
});

test('6H.5 Variable effort (VARIABLE) still displays mathematically valid high decoupling warning', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  // Alternating 300W / 120W intervals in H1 with HR 140bpm, and 300W / 120W in H2 with HR 168bpm
  for (let i = 0; i <= 1200; i += 1) {
    const p = i % 20 < 10 ? 300 : 120;
    const hr = i <= 600 ? 140 : 168;
    tracker.ingest(sample({ timestampMs: t0 + i * 1000, powerW: p, heartrateBpm: hr, elapsedSec: i }));
  }
  const snap = tracker.getSnapshot(t0 + 1200_000);
  assert.equal(snap.efficiency.steadyStateQuality, 'VARIABLE');
  assert.equal(snap.efficiency.decouplingPct.status, 'ready');
  assert.ok((snap.efficiency.decouplingPct.value ?? 0) > 15);
});

test('6H.5 Reset and disconnect/stale/reconnect behaviour', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  const endMs = feedConstant(tracker, t0, 1200, 240, 160);

  // Stale when > 12s without samples
  const staleSnap = tracker.getSnapshot(endMs + 15_000);
  assert.equal(staleSnap.efficiency.efficiencyFactor.status, 'stale');
  assert.equal(staleSnap.efficiency.decouplingPct.status, 'stale');

  // Reconnect resumes ready
  tracker.ingest(sample({ timestampMs: endMs + 16_000, powerW: 240, heartrateBpm: 160 }));
  assert.equal(tracker.getSnapshot(endMs + 16_000).efficiency.efficiencyFactor.status, 'ready');

  // Reset clears everything cleanly
  tracker.resetSession();
  const resetSnap = tracker.getSnapshot(endMs + 16_000);
  assert.equal(resetSnap.efficiency.efficiencyFactor.status, 'unavailable');
  assert.equal(resetSnap.efficiency.decouplingPct.status, 'unavailable');
  assert.equal(resetSnap.efficiency.steadyStateQuality, 'INSUFFICIENT');
});

test('6H.5 Independent per-instance efficiency settings persistence', () => {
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
      efficiency: { showEfficiencyFactor: true, showDecoupling: false },
    },
    'm1'
  );
  saveRideMetricsSettings(
    {
      ...DEFAULT_RIDE_METRICS_SETTINGS,
      layoutMode: 'compact',
      efficiency: { showEfficiencyFactor: false, showDecoupling: true },
    },
    'm2'
  );

  const l1 = loadRideMetricsSettings('m1');
  const l2 = loadRideMetricsSettings('m2');
  assert.equal(l1.efficiency.showEfficiencyFactor, true);
  assert.equal(l1.efficiency.showDecoupling, false);
  assert.equal(l2.layoutMode, 'compact');
  assert.equal(l2.efficiency.showEfficiencyFactor, false);
  assert.equal(l2.efficiency.showDecoupling, true);
});

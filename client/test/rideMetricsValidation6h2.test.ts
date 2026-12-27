import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RIDE_METRICS_SETTINGS,
  loadRideMetricsSettings,
  saveRideMetricsSettings,
} from '../src/utils/rideMetricsConfig.ts';
import { RideMetricsTracker, type RideMetricsSample } from '../src/utils/rideMetricsEngine.ts';

function sample(overrides: Partial<RideMetricsSample> = {}): RideMetricsSample {
  return {
    timestampMs: 1_700_000_000_000,
    powerW: 200,
    speedKmh: 38,
    heartrateBpm: 145,
    cadenceRpm: 88,
    distanceKm: 0,
    elapsedSec: 0,
    paused: false,
    draftPct: 18,
    draftSavedWatts: 40,
    draftSavedKj: 5.0,
    draftZone: 'sweet_spot',
    ftpW: 250,
    cpWatts: null,
    weightKg: 75,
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

test('6H.2 Independent Math: Constant 200W for 60s (FTP 250W, 75kg)', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  // 61 samples at 1s intervals -> exact 60.0s elapsed
  for (let s = 0; s <= 60; s += 1) {
    tracker.ingest(sample({ timestampMs: t0 + s * 1000, powerW: 200, elapsedSec: s, distanceKm: s * 0.01 }));
  }

  const snap = tracker.getSnapshot(t0 + 60_000);
  // Independent expected values:
  // kJ = 200 * 60 / 1000 = 12.0
  // NP = 200, IF = 200/250 = 0.80, TSS = (60 * 200 * 0.80)/(250*3600)*100 = 1.067 -> 1.1
  assert.equal(snap.activeDurationSec, 60);
  assert.equal(snap.power.currentW.value, 200);
  assert.equal(snap.power.avg3sW.value, 200);
  assert.equal(snap.power.avg5sW.value, 200);
  assert.equal(snap.power.avg10sW.value, 200);
  assert.equal(snap.power.avg1mW.value, 200);
  assert.equal(snap.power.avg5mW.status, 'warming_up');
  assert.equal(snap.power.avg20mW.status, 'warming_up');
  assert.equal(snap.power.wkg.value, Number((200 / 75).toFixed(2)));
  assert.equal(snap.trainingLoad.accumulatedKj.value, 12.0);
  assert.equal(snap.trainingLoad.normalizedPowerW.value, 200);
  assert.equal(snap.trainingLoad.intensityFactor.value, 0.8);
  assert.equal(snap.trainingLoad.tss.value, 1.1);
  assert.equal(snap.effort.zones.value?.[2].pct, 100); // Z3 Tempo (80% FTP)
});

test('6H.2 Independent Math: Constant at FTP (250W for 300s) & Variable Intervals', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  for (let s = 0; s <= 300; s += 1) {
    tracker.ingest(sample({ timestampMs: t0 + s * 1000, powerW: 250, elapsedSec: s, distanceKm: s * 0.011 }));
  }
  const ftpSnap = tracker.getSnapshot(t0 + 300_000);
  // kJ = 250*300/1000 = 75.0; NP=250; IF=1.00; TSS=(300*250*1)/(250*3600)*100 = 8.33 -> 8.3
  assert.equal(ftpSnap.trainingLoad.accumulatedKj.value, 75.0);
  assert.equal(ftpSnap.trainingLoad.normalizedPowerW.value, 250);
  assert.equal(ftpSnap.trainingLoad.intensityFactor.value, 1.0);
  assert.equal(ftpSnap.trainingLoad.tss.value, 8.3);
  assert.equal(ftpSnap.power.avg5mW.value, 250);
  assert.equal(ftpSnap.effort.zones.value?.[3].pct, 100); // Z4 Threshold

  // Variable intervals: 30s at 360W (s=1..30), 30s at 180W (s=31..60), repeated twice = exact 120s
  const varTracker = new RideMetricsTracker();
  for (let s = 0; s <= 120; s += 1) {
    const p = s === 0 ? 360 : Math.floor((s - 1) / 30) % 2 === 0 ? 360 : 180;
    varTracker.ingest(sample({ timestampMs: t0 + s * 1000, powerW: p, elapsedSec: s }));
  }
  const varSnap = varTracker.getSnapshot(t0 + 120_000);
  // Exact 120s: (60*360 + 60*180)/1000 = 32.4 kJ; avg = 270W; NP > 270W; Z6 = 50%, Z2 = 50%
  assert.equal(varSnap.activeDurationSec, 120);
  assert.equal(varSnap.trainingLoad.accumulatedKj.value, 32.4);
  assert.ok((varSnap.trainingLoad.normalizedPowerW.value ?? 0) > 270);
  assert.equal(varSnap.power.peaks.find((p) => p.durationSec === 5)?.metric.value, 360);
  assert.equal(varSnap.power.peaks.find((p) => p.durationSec === 60)?.metric.value, 270);
  assert.equal(varSnap.effort.zones.value?.[5].pct, 50); // Z6 Anaerobic (60/120s)
  assert.equal(varSnap.effort.zones.value?.[1].pct, 50); // Z2 Endurance (60/120s)
});

test('6H.2 Independent Math: Zero-power coasting and short 15s warming-up session', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  // 40s at 250W, then 20s coasting at 0W (45 km/h)
  for (let s = 0; s <= 60; s += 1) {
    const isCoasting = s > 40;
    tracker.ingest(
      sample({
        timestampMs: t0 + s * 1000,
        powerW: isCoasting ? 0 : 250,
        speedKmh: isCoasting ? 45 : 40,
        elapsedSec: s,
      })
    );
  }
  const snap = tracker.getSnapshot(t0 + 60_000);
  assert.equal(snap.trainingLoad.accumulatedKj.value, 10.0); // 250W * 40s / 1000
  assert.equal(snap.activeDurationSec, 60);
  assert.ok((snap.effort.zones.value?.[0].pct ?? 0) >= 30); // Z1 Recovery ~33%

  // Short 15s session
  const shortT = new RideMetricsTracker();
  for (let s = 0; s <= 15; s += 1) {
    shortT.ingest(sample({ timestampMs: t0 + s * 1000, powerW: 220, elapsedSec: s }));
  }
  const shortSnap = shortT.getSnapshot(t0 + 15_000);
  assert.equal(shortSnap.power.avg3sW.status, 'ready');
  assert.equal(shortSnap.power.avg10sW.status, 'ready');
  assert.equal(shortSnap.power.avg1mW.status, 'warming_up');
  assert.equal(shortSnap.trainingLoad.normalizedPowerW.status, 'warming_up');
});

test('6H.2 Realistic Ride Conditions: pause/resume, out-of-order, stale, disconnect/reconnect, FTP/weight change, long gap, persistence', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  for (let s = 0; s <= 40; s += 1) {
    tracker.ingest(sample({ timestampMs: t0 + s * 1000, powerW: 250, elapsedSec: s, distanceKm: s * 0.01 }));
  }
  const beforePause = tracker.getSnapshot(t0 + 40_000);

  // Pause for 20s: must NOT add energy or duration
  for (let s = 41; s <= 60; s += 1) {
    tracker.ingest(sample({ timestampMs: t0 + s * 1000, powerW: 0, paused: true, elapsedSec: 40 }));
  }
  const duringPause = tracker.getSnapshot(t0 + 60_000);
  assert.equal(duringPause.trainingLoad.accumulatedKj.value, beforePause.trainingLoad.accumulatedKj.value);
  assert.equal(duringPause.activeDurationSec, 40);

  // Out-of-order packet (older timestamp) & duplicate identical packet
  tracker.ingest(sample({ timestampMs: t0 + 20_000, powerW: 600, elapsedSec: 20 }));
  tracker.ingest(sample({ timestampMs: t0 + 60_000, powerW: 600, elapsedSec: 40 }));
  assert.equal(tracker.getSnapshot(t0 + 60_000).trainingLoad.accumulatedKj.value, 10.0);

  // Long 25s telemetry gap (t=60s -> t=85s): uncertain interval is EXCLUDED (0 invented kJ/duration)
  tracker.ingest(sample({ timestampMs: t0 + 85_000, powerW: 300, elapsedSec: 65, ftpW: 300, weightKg: 80 }));
  const afterGap = tracker.getSnapshot(t0 + 85_000);
  assert.equal(afterGap.trainingLoad.accumulatedKj.value, 10.0); // Zero invented energy during 25s gap
  assert.equal(afterGap.activeDurationSec, 40);
  assert.equal(afterGap.power.wkg.value, Number((300 / 80).toFixed(2))); // Updated weight reflected immediately

  // Stale detection (> 12s without update) and disconnect/reconnect
  const staleSnap = tracker.getSnapshot(t0 + 100_000);
  assert.equal(staleSnap.status, 'stale');
  assert.equal(staleSnap.power.currentW.status, 'stale');

  tracker.ingest(sample({ timestampMs: t0 + 101_000, powerW: 260, connected: false }));
  assert.equal(tracker.getSnapshot(t0 + 101_000).status, 'stale');
  tracker.ingest(sample({ timestampMs: t0 + 102_000, powerW: 260, connected: true, elapsedSec: 67 }));
  assert.equal(tracker.getSnapshot(t0 + 102_000).power.currentW.status, 'ready');

  // Manual lap & reset
  tracker.startNewLap();
  assert.equal(tracker.getSnapshot(t0 + 102_000).effort.lapNumber, 2);
  tracker.resetSession();
  assert.equal(tracker.getSnapshot(t0 + 102_000).activeDurationSec, 0);

  // Settings persistence round-trip (close & reopen simulation via localStorage mock)
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };
  saveRideMetricsSettings({ ...DEFAULT_RIDE_METRICS_SETTINGS, layoutMode: 'compact' }, 'm9');
  assert.equal(loadRideMetricsSettings('m9').layoutMode, 'compact');
});

test('6H.2A W-prime balance: independent numerical depletion/recovery check and unavailable guards', () => {
  // Independent model: CP = 250W, W' = 20000J
  // 1) 60s at 350W -> drain = (350 - 250) * 60 = 6000J -> W'bal = 14000J (70.0%)
  // 2) 30s at 150W -> dcp = 100W, tau = 546 * exp(-1) + 316 = 516.863s
  //    W'bal = 20000 - (20000 - 14000) * exp(-30 / 516.863) = 14338.3J (71.7%)
  const cp = 250;
  const wMax = 20000;
  const afterDrainJ = wMax - (350 - cp) * 60;
  assert.equal(afterDrainJ, 14000);
  const tau = 546 * Math.exp(-0.01 * (cp - 150)) + 316;
  const expectedRecJ = Math.round(wMax - (wMax - afterDrainJ) * Math.exp(-30 / tau));
  assert.equal(expectedRecJ, 14338);

  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  tracker.ingest(
    sample({
      timestampMs: t0,
      powerW: 150,
      ftpW: cp,
      cpWatts: cp,
      wPrimeMaxJ: wMax,
      wPrimeBalJ: expectedRecJ,
      wPrimePct: Number(((expectedRecJ / wMax) * 100).toFixed(1)),
    })
  );
  const snap = tracker.getSnapshot(t0);
  assert.equal(snap.effort.wPrimeBalJ.status, 'ready');
  assert.equal(snap.effort.wPrimeBalJ.value, 14338);
  assert.equal(snap.effort.wPrimePct.value, 71.7);

  // Missing or invalid inputs must produce 'unavailable'
  const badTracker = new RideMetricsTracker();
  badTracker.ingest(sample({ timestampMs: t0, ftpW: null, cpWatts: null, wPrimeMaxJ: 20000, wPrimeBalJ: 15000 }));
  assert.equal(badTracker.getSnapshot(t0).effort.wPrimeBalJ.status, 'unavailable');
  badTracker.ingest(sample({ timestampMs: t0 + 1000, ftpW: 250, wPrimeMaxJ: 1000, wPrimeBalJ: 500 }));
  assert.equal(badTracker.getSnapshot(t0 + 1000).effort.wPrimeBalJ.status, 'unavailable');
});

test('6H.2A Normalised Power readiness: requires full 30s window across regular, irregular, and gap conditions', () => {
  const t0 = 1_700_000_000_000;

  // 1) Regular 1s samples: warming_up at 29s, ready at 30s
  const reg = new RideMetricsTracker();
  for (let s = 0; s <= 29; s += 1) {
    reg.ingest(sample({ timestampMs: t0 + s * 1000, powerW: 240, elapsedSec: s }));
  }
  assert.equal(reg.getSnapshot(t0 + 29_000).trainingLoad.normalizedPowerW.status, 'warming_up');
  reg.ingest(sample({ timestampMs: t0 + 30_000, powerW: 240, elapsedSec: 30 }));
  assert.equal(reg.getSnapshot(t0 + 30_000).trainingLoad.normalizedPowerW.status, 'ready');
  assert.equal(reg.getSnapshot(t0 + 30_000).trainingLoad.normalizedPowerW.value, 240);

  // 2) Irregular intervals (0.5s, 2.5s, 3s): only ready once actual integrated dt >= 30s
  const irr = new RideMetricsTracker();
  let curMs = t0;
  irr.ingest(sample({ timestampMs: curMs, powerW: 250, elapsedSec: 0 }));
  const stepsMs = [500, 2500, 3000, 2000, 2000, 2500, 1500, 3000, 2000, 3000, 2500, 1500, 2000]; // sums to 28000ms
  for (const d of stepsMs) {
    curMs += d;
    irr.ingest(sample({ timestampMs: curMs, powerW: 250, elapsedSec: (curMs - t0) / 1000 }));
  }
  assert.equal(irr.getSnapshot(curMs).trainingLoad.normalizedPowerW.status, 'warming_up');
  curMs += 2000; // now exact 30.0s
  irr.ingest(sample({ timestampMs: curMs, powerW: 250, elapsedSec: 30 }));
  assert.equal(irr.getSnapshot(curMs).trainingLoad.normalizedPowerW.status, 'ready');

  // 3) Long gap (10s riding + 25s gap + 5s riding = 40s wall-clock, only 15s actual riding): must NOT be ready!
  const gapped = new RideMetricsTracker();
  for (let s = 0; s <= 10; s += 1) {
    gapped.ingest(sample({ timestampMs: t0 + s * 1000, powerW: 260, elapsedSec: s }));
  }
  for (let s = 35; s <= 40; s += 1) {
    gapped.ingest(sample({ timestampMs: t0 + s * 1000, powerW: 260, elapsedSec: s - 25 }));
  }
  assert.equal(gapped.getSnapshot(t0 + 40_000).trainingLoad.normalizedPowerW.status, 'warming_up');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLapHistoryCsv, RideMetricsTracker, type RideMetricsSample } from '../src/utils/rideMetricsEngine.ts';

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
    draftPct: 15,
    draftSavedWatts: 35,
    draftSavedKj: 2.0,
    draftZone: 'partial',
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

test('6H.3 Three consecutive laps with different durations, distances, variable NP, HR, comparisons, and CSV export', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;
  let curT = t0;
  let dist = 0;

  // Lap 1: 60s steady 220W, 145 bpm, 0.60 km (FTP 250W, 75kg)
  // Independent expected: dur=60s, dist=0.60km, avgW=220, NP=220, IF=0.88, kJ=13.2, HR=145, W/kg=2.93
  for (let s = 0; s <= 60; s += 1) {
    curT = t0 + s * 1000;
    dist = s * 0.01;
    tracker.ingest(sample({ timestampMs: curT, powerW: 220, heartrateBpm: 145, distanceKm: dist, elapsedSec: s, currentLap: 1 }));
  }

  // Lap 2 (auto transition at route.currentLap = 2): 40s variable (20s @ 320W + 20s @ 240W), 165 bpm, 0.44 km
  // Independent expected: dur=40s, dist=0.44km, avgW=280, NP > 280, kJ=11.2, HR=165, W/kg=3.73
  for (let s = 61; s <= 100; s += 1) {
    curT = t0 + s * 1000;
    dist += 0.011;
    const p = s <= 80 ? 320 : 240;
    tracker.ingest(sample({ timestampMs: curT, powerW: p, heartrateBpm: 165, distanceKm: dist, elapsedSec: s, currentLap: 2 }));
  }

  // Lap 3 (manual transition via startNewLap): 20s short sprint @ 350W, 172 bpm, 0.24 km (NP warming_up < 30s!)
  tracker.startNewLap();
  for (let s = 101; s <= 120; s += 1) {
    curT = t0 + s * 1000;
    dist += 0.012;
    tracker.ingest(sample({ timestampMs: curT, powerW: 350, heartrateBpm: 172, distanceKm: dist, elapsedSec: s, currentLap: 2 }));
  }
  tracker.startNewLap(); // Finalize Lap 3

  const snap = tracker.getSnapshot(curT);
  const laps = snap.lapHistory.completedLaps;
  assert.equal(laps.length, 3);

  // Lap 1 independent checks
  assert.equal(laps[0].lapNumber, 1);
  assert.equal(laps[0].durationSec, 60);
  assert.equal(laps[0].distanceKm, 0.6);
  assert.equal(laps[0].avgPowerW, 220);
  assert.equal(laps[0].normalizedPowerW.value, 220);
  assert.equal(laps[0].intensityFactor.value, 0.88);
  assert.equal(laps[0].kj, 13.2);
  assert.equal(laps[0].avgHrBpm, 145);
  assert.equal(laps[0].avgWkg, 2.93);

  // Lap 2 independent checks
  assert.equal(laps[1].lapNumber, 2);
  assert.equal(laps[1].durationSec, 40);
  assert.equal(laps[1].avgPowerW, 280);
  assert.ok((laps[1].normalizedPowerW.value ?? 0) >= 280);
  assert.equal(laps[1].kj, 11.2);
  assert.equal(laps[1].avgHrBpm, 165);
  assert.equal(laps[1].deltaPowerW, 60);
  assert.equal(laps[1].deltaDurationSec, -20);

  // Lap 3 (short 20s): NP must NOT borrow from Lap 2 -> warming_up!
  assert.equal(laps[2].lapNumber, 3);
  assert.equal(laps[2].durationSec, 20);
  assert.equal(laps[2].avgPowerW, 350);
  assert.equal(laps[2].normalizedPowerW.status, 'warming_up');
  assert.equal(laps[2].intensityFactor.status, 'warming_up');
  assert.equal(laps[2].kj, 7.0);
  assert.equal(laps[2].avgHrBpm, 172);

  // Comparisons
  assert.equal(snap.lapHistory.comparisons.bestAvgPowerLap, 3);
  assert.equal(snap.lapHistory.comparisons.bestNpLap, 2);
  assert.equal(snap.lapHistory.comparisons.highestAvgHrLap, 3);
  assert.equal(snap.lapHistory.comparisons.fastestLap, 3);

  // CSV export
  const csv = formatLapHistoryCsv(laps);
  const lines = csv.split('\n');
  assert.equal(lines.length, 4);
  assert.ok(lines[0].startsWith('Lap,DurationSec,DistanceKm,AvgPowerW'));
  assert.ok(lines[1].startsWith('1,60,0.60,220,220,0.88,13.2,145,2.93'));
});

test('6H.3 Data integrity: missing FTP/weight/HR, simultaneous manual+auto lap, pause/resume, duplicates, out-of-order, long gap, and reset', () => {
  const tracker = new RideMetricsTracker();
  const t0 = 1_700_000_000_000;

  for (let s = 0; s <= 35; s += 1) {
    tracker.ingest(
      sample({
        timestampMs: t0 + s * 1000,
        powerW: 240,
        heartrateBpm: null,
        ftpW: null,
        weightKg: null,
        distanceKm: s * 0.01,
        elapsedSec: s,
        currentLap: 1,
      })
    );
  }

  // Pause 10s + duplicate + out-of-order + 20s gap
  tracker.ingest(sample({ timestampMs: t0 + 40_000, powerW: 0, paused: true, elapsedSec: 35, currentLap: 1 }));
  tracker.ingest(sample({ timestampMs: t0 + 35_000, powerW: 999, elapsedSec: 35, currentLap: 1 })); // duplicate ts
  tracker.ingest(sample({ timestampMs: t0 + 20_000, powerW: 999, elapsedSec: 20, currentLap: 1 })); // out-of-order
  tracker.ingest(sample({ timestampMs: t0 + 60_000, powerW: 240, heartrateBpm: null, ftpW: null, weightKg: null, elapsedSec: 36, distanceKm: 0.35, currentLap: 1 })); // 20s gap excluded

  // Simultaneous manual + automatic lap transition must NOT create an empty duplicate lap row
  tracker.startNewLap();
  tracker.ingest(sample({ timestampMs: t0 + 61_000, powerW: 260, elapsedSec: 37, distanceKm: 0.36, currentLap: 2 }));

  const snap = tracker.getSnapshot(t0 + 61_000);
  assert.equal(snap.lapHistory.completedLaps.length, 1);
  const l1 = snap.lapHistory.completedLaps[0];
  assert.equal(l1.durationSec, 35);
  assert.equal(l1.avgPowerW, 240);
  assert.equal(l1.kj, 8.4); // 240W * 35s / 1000 (no phantom pause/gap/duplicate energy)
  assert.equal(l1.intensityFactor.status, 'unavailable');
  assert.equal(l1.avgHrBpm, null);
  assert.equal(l1.avgWkg, null);

  // Clear lap history & session reset
  tracker.clearLapHistory();
  assert.equal(tracker.getSnapshot(t0 + 61_000).lapHistory.completedLaps.length, 0);
  tracker.resetSession();
  assert.equal(tracker.getSnapshot(t0 + 61_000).effort.lapNumber, 1);
});

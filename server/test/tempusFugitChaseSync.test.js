import test from 'node:test';
import assert from 'node:assert/strict';
import { ChaseEngine } from '../dist/chase/engine.js';

function setupTempusFugitEngine() {
  const engine = new ChaseEngine();
  engine.setStatus({ source: 'zwift', connected: true });
  engine.updateConfig({
    targetPen: 'PEN D',
    chaserPen: 'PEN C',
    courseKm: 100,
    courseTotalKm: 100,
    courseKmLocked: true,
    gapSec: 120,
    initialGapSec: 120,
    elapsedSec: 600,
  });
  engine.updateMatchup({ mode: 'Pen vs Pen', deficitSec: 120 });
  engine.togglePause(false);

  // Set roster with designated leaders: D = 101 (Target), C = 201 (Chaser)
  engine.setRoster([
    { id: 101, name: 'D Leader', pen: 'D', status: 'Riding', powerW: 230, wkg: 3.1, speedKmh: 38, distanceM: 0, weightKg: 74 },
    { id: 102, name: 'D Sprinter', pen: 'D', status: 'Riding', powerW: 260, wkg: 3.5, speedKmh: 39, distanceM: 0, weightKg: 74 },
    { id: 201, name: 'C Leader', pen: 'C', status: 'Riding', powerW: 290, wkg: 3.9, speedKmh: 42, distanceM: 0, weightKg: 74 },
    { id: 202, name: 'C Chaser', pen: 'C', status: 'Riding', powerW: 295, wkg: 4.0, speedKmh: 42, distanceM: 0, weightKg: 74 },
    { id: 301, name: 'A Flyer', pen: 'A', status: 'Riding', powerW: 360, wkg: 4.8, speedKmh: 46, distanceM: 0, weightKg: 75 },
  ]);
  engine.setPenLeader('D', 101);
  engine.setPenLeader('C', 201);
  return engine;
}

test('Phase 6G.6: 100 km Tempus Fugit multi-lap race with warmup offsets, opposing-direction pass-bys, and designated leader protection', () => {
  const engine = setupTempusFugitEngine();
  const LAP_M = 17300;
  let nowMs = 1_700_000_000_000;

  // Simulate 100 km Tempus Fugit progression across 5+ laps
  // D Leader has 4.2 km pre-event warmup in ps.distance; C Leader has 0 km warmup.
  // Both have authoritative eventDistanceM.
  const steps = 100; // 1 km per step for C Leader
  const gaps = [];

  for (let km = 1; km <= steps; km += 1) {
    nowMs += 85_714; // ~42 km/h => ~85.7s per km
    const cEventM = km * 1000;
    const dEventM = cEventM + 1200 - km * 6; // D starts 1200m ahead, slowly caught

    const cLap = Math.floor(cEventM / LAP_M);
    const dLap = Math.floor(dEventM / LAP_M);

    // Scenario 5 & 6: Opposing-direction pass-by at lap transitions (km 17, 35, 52, 69, 86)
    // Both riders are physically within 40m in 3D space (x, z) while travelling in OPPOSITE directions!
    const isOpposingPassBy = km % 17 === 0 || km % 17 === 1;
    const cX = 10000;
    const cZ = 20000;
    const dX = isOpposingPassBy ? 10000 + 2500 : 10000 + 120000; // 25m apart vs 1200m apart
    const dZ = 20000;

    // D Sprinter (102) tries to surge ahead of D Leader (101), and Pen A Flyer (301) is way ahead
    engine.recordLiveRiderState({
      riderId: 101,
      distanceM: dEventM + 4200, // includes 4.2km warmup!
      eventDistanceM: dEventM,
      laps: dLap,
      reverse: isOpposingPassBy ? true : false,
      speedKmh: 38.5,
      powerW: 235,
      timeSec: km * 86,
      eventSubgroupId: 5004,
      x: dX,
      z: dZ,
      updatedAtMs: nowMs,
    });

    engine.recordLiveRiderState({
      riderId: 102,
      distanceM: dEventM + 900, // surges ahead of designated D Leader 101
      eventDistanceM: dEventM + 900,
      laps: dLap,
      reverse: false,
      speedKmh: 40,
      powerW: 265,
      timeSec: km * 86,
      eventSubgroupId: 5004,
      updatedAtMs: nowMs,
    });

    engine.recordLiveRiderState({
      riderId: 301, // Pen A approaching/passing
      distanceM: cEventM + 5000,
      eventDistanceM: cEventM + 5000,
      laps: cLap + 1,
      reverse: true,
      speedKmh: 46,
      powerW: 360,
      timeSec: km * 86,
      eventSubgroupId: 5001,
      x: cX + 1000,
      z: cZ,
      updatedAtMs: nowMs,
    });

    engine.recordLiveRiderState({
      riderId: 201,
      distanceM: cEventM,
      eventDistanceM: cEventM,
      laps: cLap,
      reverse: false,
      speedKmh: 42.0,
      powerW: 292,
      timeSec: km * 86,
      eventSubgroupId: 5003,
      x: cX,
      z: cZ,
      updatedAtMs: nowMs,
    });

    engine.recomputeLiveGap(nowMs);
    const tel = engine.getTelemetry();
    gaps.push(tel.config.gapSec);

    // Designated leaders must NEVER be replaced by 102 or 301
    const dLead = tel.penLeaders.find((l) => l.pen === 'D');
    const cLead = tel.penLeaders.find((l) => l.pen === 'C');
    assert.equal(dLead?.riderId, 101);
    assert.equal(cLead?.riderId, 201);

    // Opposing-direction pass-by must NEVER collapse gapSec to ~0 while still > 600m apart
    if (dEventM - cEventM > 600) {
      assert.ok(tel.config.gapSec > 10, `At km ${km}, opposing pass-by collapsed gapSec to ${tel.config.gapSec}`);
    }
  }

  // Verify smooth continuous progression across all 100 km once Virtual Timing Gate breadcrumbs overlap (km >= 4)
  for (let i = 4; i < gaps.length; i += 1) {
    assert.ok(Math.abs(gaps[i] - gaps[i - 1]) < 15, `Discontinuous gap jump at step ${i}: ${gaps[i - 1]} -> ${gaps[i]}`);
  }
});

test('Phase 6G.6: Single impossible distance jump, temporary telemetry loss, missing eventDistanceM, and missing heading/subgroup', () => {
  const engine = setupTempusFugitEngine();
  let nowMs = 1_700_000_500_000;

  // Normal samples at 20 km
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 21000,
    eventDistanceM: 21000,
    speedKmh: 38,
    powerW: 230,
    timeSec: 1800,
    updatedAtMs: nowMs,
  });
  engine.recordLiveRiderState({
    riderId: 201,
    distanceM: 20000,
    eventDistanceM: 20000,
    speedKmh: 42,
    powerW: 290,
    timeSec: 1800,
    updatedAtMs: nowMs,
  });
  engine.recomputeLiveGap(nowMs);
  const baseGap = engine.getTelemetry().config.gapSec;
  assert.ok(baseGap > 50);

  // Scenario 10: Single impossible forward teleport (+50 km in 1s) is rejected
  nowMs += 1000;
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 71000,
    eventDistanceM: 71000,
    speedKmh: 38,
    powerW: 230,
    timeSec: 1801,
    updatedAtMs: nowMs,
  });
  engine.recomputeLiveGap(nowMs);
  assert.ok(Math.abs(engine.getTelemetry().config.gapSec - baseGap) < 10);

  // Scenario 8: Temporary telemetry loss (> 20s stale) retains designated leader & last reliable gap
  nowMs += 25000;
  engine.recomputeLiveGap(nowMs);
  const afterLoss = engine.getTelemetry();
  assert.equal(afterLoss.penLeaders.find((l) => l.pen === 'D')?.riderId, 101);
  assert.ok(Math.abs(afterLoss.config.gapSec - baseGap) < 10);

  // Scenario 11 & 12: Missing eventDistanceM, missing heading/reverse, missing subgroup falls back safely to distanceM
  nowMs += 1000;
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 21300,
    speedKmh: 38,
    powerW: 230,
    timeSec: 1827,
    updatedAtMs: nowMs,
  });
  engine.recordLiveRiderState({
    riderId: 201,
    distanceM: 20350,
    speedKmh: 42,
    powerW: 290,
    timeSec: 1827,
    updatedAtMs: nowMs,
  });
  engine.recomputeLiveGap(nowMs);
  assert.ok(Number.isFinite(engine.getTelemetry().config.gapSec));

  // Scenario 9: Explicit user leader switch updates designated leader cleanly
  engine.setPenLeader('D', 102);
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.riderId, 102);
});

test('Phase 6G.6: Auto mode (no designated leader) rejects opposing-direction riders, recognises legitimate group joiners, and applies hysteresis', () => {
  const engine = new ChaseEngine();
  engine.setStatus({ source: 'zwift', connected: true });
  engine.updateConfig({ targetPen: 'PEN D', chaserPen: 'PEN C', gapSec: 60, manualPenLeaders: {} });
  engine.updateMatchup({ mode: 'Pen vs Pen', deficitSec: 60 });
  engine.togglePause(false);

  let nowMs = 1_700_001_000_000;
  engine.setRoster([
    { id: 101, name: 'D Lead', pen: 'D', status: 'Riding', powerW: 240, wkg: 3.2, speedKmh: 38, distanceM: 10000, weightKg: 75 },
    { id: 109, name: 'D Opposing', pen: 'D', status: 'Riding', powerW: 240, wkg: 3.2, speedKmh: 38, distanceM: 15000, weightKg: 75 },
    { id: 201, name: 'C Self', pen: 'C', status: 'Riding', powerW: 290, wkg: 3.9, speedKmh: 42, distanceM: 9400, weightKg: 75 },
    { id: 205, name: 'C Joiner', pen: 'C', status: 'Riding', powerW: 300, wkg: 4.0, speedKmh: 42, distanceM: 9415, weightKg: 75 },
  ]);

  engine.recordLiveRiderState({ riderId: 201, distanceM: 9400, eventDistanceM: 9400, reverse: false, speedKmh: 42, powerW: 290, timeSec: 900, updatedAtMs: nowMs });
  engine.recordLiveRiderState({ riderId: 101, distanceM: 10000, eventDistanceM: 10000, reverse: false, speedKmh: 38, powerW: 240, timeSec: 900, updatedAtMs: nowMs });
  // Opposing-direction rider ahead in distance should be ignored when reference is reverse: false
  engine.recordLiveRiderState({ riderId: 109, distanceM: 15000, eventDistanceM: 15000, reverse: true, speedKmh: 38, powerW: 240, timeSec: 900, updatedAtMs: nowMs });
  // Legitimate rider joining Pen C within 15m (under 25m hysteresis)
  engine.recordLiveRiderState({ riderId: 205, distanceM: 9415, eventDistanceM: 9415, reverse: false, speedKmh: 42, powerW: 300, timeSec: 900, updatedAtMs: nowMs });

  engine.recomputeLiveGap(nowMs);
  const gap = engine.getTelemetry().config.gapSec;
  // Gap should reflect 101 (10000m) vs C (9400m) = ~56s, NOT 109 (15000m = ~500s)
  assert.ok(gap >= 30 && gap <= 80, `Expected gap around ~56s (ignoring opposing 109), got ${gap}`);
});

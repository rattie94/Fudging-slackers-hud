import test from 'node:test';
import assert from 'node:assert/strict';
import { ChaseEngine } from '../dist/chase/engine.js';

function createConfiguredEngine() {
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
  });
  engine.updateMatchup({ mode: 'Pen vs Pen', deficitSec: 120 });
  engine.togglePause(false);
  engine.setRoster([
    { id: 101, name: 'D Leader', pen: 'D', status: 'Riding', powerW: 240, wkg: 3.2, speedKmh: 38, distanceM: 0, weightKg: 75 },
    { id: 201, name: 'C Leader', pen: 'C', status: 'Riding', powerW: 295, wkg: 3.9, speedKmh: 42, distanceM: 0, weightKg: 75 },
  ]);
  engine.setPenLeader('D', 101);
  engine.setPenLeader('C', 201);
  return engine;
}

test('Phase 6G.8 Duplicate telemetry: identical packets, same-ts different distance, repeated eventDistanceM, and late duplicates', () => {
  const engine = createConfiguredEngine();
  const baseMs = 1_700_000_000_000;

  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 25000,
    eventDistanceM: 21000,
    speedKmh: 39.0,
    powerW: 245,
    timeSec: 1800,
    updatedAtMs: baseMs,
  });
  engine.recordLiveRiderState({
    riderId: 201,
    distanceM: 19800,
    eventDistanceM: 19800,
    speedKmh: 42.0,
    powerW: 295,
    timeSec: 1800,
    updatedAtMs: baseMs,
  });
  engine.recomputeLiveGap(baseMs);
  const initialTel = engine.getTelemetry();
  const initialGap = initialTel.config.gapSec;

  // 1. Identical telemetry packet received repeatedly
  for (let i = 0; i < 5; i += 1) {
    engine.recordLiveRiderState({
      riderId: 101,
      distanceM: 25000,
      eventDistanceM: 21000,
      speedKmh: 39.0,
      powerW: 245,
      timeSec: 1800,
      updatedAtMs: baseMs,
    });
  }
  engine.recomputeLiveGap(baseMs);
  assert.equal(engine.getTelemetry().config.gapSec, initialGap);
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.distanceM, 21000);

  // 2. Same timestamp with different distance/speed values must NOT overwrite accepted packet
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 25999,
    eventDistanceM: 21999,
    speedKmh: 55.0,
    powerW: 500,
    timeSec: 1800,
    updatedAtMs: baseMs,
  });
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.distanceM, 21000);
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.speedKmh, 39.0);

  // 3. Repeated eventDistanceM with advancing timestamps (e.g. stationary or duplicate distance)
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 25000,
    eventDistanceM: 21000,
    speedKmh: 39.0,
    powerW: 245,
    timeSec: 1801,
    updatedAtMs: baseMs + 1000,
  });
  engine.recomputeLiveGap(baseMs + 1000);
  assert.ok(Math.abs(engine.getTelemetry().config.gapSec - initialGap) <= 2);

  // 4. Duplicate packet arriving after newer packet
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 25040,
    eventDistanceM: 21040,
    speedKmh: 40.0,
    powerW: 250,
    timeSec: 1804,
    updatedAtMs: baseMs + 4000,
  });
  // Late duplicate from baseMs + 1000
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 25000,
    eventDistanceM: 21000,
    speedKmh: 39.0,
    powerW: 245,
    timeSec: 1801,
    updatedAtMs: baseMs + 1000,
  });
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.distanceM, 21040);
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.speedKmh, 40.0);
});

test('Phase 6G.8 Out-of-order telemetry: older timestamps, older distances, post-recovery delayed packets, and lap boundaries', () => {
  const engine = createConfiguredEngine();
  let nowMs = 1_700_000_500_000;

  // Cross Tempus Fugit Lap 1 boundary (2355.5 + 17231.3 = 19586.8 m)
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 24000,
    eventDistanceM: 19620,
    laps: 2,
    speedKmh: 40.0,
    powerW: 255,
    timeSec: 1700,
    updatedAtMs: nowMs,
  });
  engine.recordLiveRiderState({
    riderId: 201,
    distanceM: 18400,
    eventDistanceM: 18400,
    laps: 1,
    speedKmh: 42.0,
    powerW: 295,
    timeSec: 1700,
    updatedAtMs: nowMs,
  });
  engine.recomputeLiveGap(nowMs);
  const gapAtLap2 = engine.getTelemetry().config.gapSec;

  // 1. Older timestamp & older pre-lap distance arriving after newer Lap 2 packet
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 23800,
    eventDistanceM: 19420,
    laps: 1,
    speedKmh: 36.0,
    powerW: 210,
    timeSec: 1682,
    updatedAtMs: nowMs - 18000,
  });
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.distanceM, 19620);
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.speedKmh, 40.0);

  // 2. Delayed pre-outage packet arriving AFTER recovery with a newer receipt updatedAtMs but older timeSec
  nowMs += 10000;
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 24110,
    eventDistanceM: 19730,
    laps: 2,
    speedKmh: 40.5,
    powerW: 260,
    timeSec: 1710,
    updatedAtMs: nowMs,
  });
  nowMs += 1000;
  // Stale ride-clock packet (timeSec: 1690 < 1710) arriving late
  engine.recordLiveRiderState({
    riderId: 101,
    distanceM: 23900,
    eventDistanceM: 19510,
    laps: 1,
    speedKmh: 35.0,
    powerW: 200,
    timeSec: 1690,
    updatedAtMs: nowMs,
  });
  engine.recomputeLiveGap(nowMs);
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.distanceM, 19730);
  assert.equal(engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.speedKmh, 40.5);
  assert.ok(Math.abs(engine.getTelemetry().config.gapSec - gapAtLap2) < 15);
});

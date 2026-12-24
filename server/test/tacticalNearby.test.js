import assert from 'node:assert/strict';
import test from 'node:test';
import { ChaseEngine } from '../dist/chase/engine.js';
import { LIVE_NEARBY_FEED_MAX_AGE_MS } from '../dist/chase/nearbyFeed.js';

function createEngine() {
  const engine = new ChaseEngine({ paused: true });
  engine.setStatus({
    source: 'zwift',
    connected: true,
    message: 'Zwift Live',
    lastUpdateTs: Date.now(),
  });
  engine.setWatching({
    id: 1,
    firstName: 'Test',
    lastName: 'Rider',
    fullName: 'Test Rider',
    weightKg: 75,
    ftp: 250,
    pen: 'A',
    state: {
      power: 250,
      speed: 35,
      heartrate: 150,
      cadence: 90,
      draft: 0,
      distanceKm: 1,
      elapsedSec: 10,
      grade: 0,
    },
    stats: { powerAvg: 250, powerMax: 500, speedAvg: 35 },
  });
  return engine;
}

const nearbyRiders = [
  {
    athleteId: 1,
    fullName: 'Test Rider',
    pen: 'A',
    gapSec: 0,
    gapMeters: 0,
    speedKmh: 35,
    powerW: 250,
    wkg: 3.3,
    isWatching: true,
  },
  {
    athleteId: 2,
    fullName: 'Pack Rider',
    pen: 'A',
    gapSec: -1,
    gapMeters: 1,
    speedKmh: 35,
    powerW: 188,
    wkg: 2.5,
  },
  {
    athleteId: 3,
    fullName: 'Attacking Rider',
    pen: 'A',
    gapSec: -1,
    gapMeters: 10,
    speedKmh: 35,
    powerW: 450,
    wkg: 6,
  },
];

test('only raises attack alerts from a fresh live nearby feed', () => {
  const liveEngine = createEngine();
  liveEngine.setNearby(nearbyRiders, 'live');
  liveEngine.tick(1);
  assert.ok(
    liveEngine.getTelemetry().tactical.activeAlerts.some((alert) => alert.kind === 'attack')
  );

  const snapshotEngine = createEngine();
  snapshotEngine.setNearby(nearbyRiders, 'snapshot');
  snapshotEngine.tick(1);
  assert.equal(snapshotEngine.getTelemetry().nearby.length, nearbyRiders.length);
  assert.equal(snapshotEngine.getTelemetry().peloton.totalNearby, nearbyRiders.length);
  assert.equal(
    snapshotEngine.getTelemetry().tactical.activeAlerts.some((alert) => alert.kind === 'attack'),
    false
  );

  const staleEngine = createEngine();
  staleEngine.setNearby(
    nearbyRiders,
    'live',
    Date.now() - LIVE_NEARBY_FEED_MAX_AGE_MS - 1
  );
  staleEngine.tick(1);
  assert.equal(staleEngine.getTelemetry().nearby.length, 0);
  assert.equal(staleEngine.getTelemetry().peloton.totalNearby, 0);
  assert.equal(
    staleEngine.getTelemetry().tactical.activeAlerts.some((alert) => alert.kind === 'attack'),
    false
  );
});

test('only raises gap-opening alerts from fresh live nearby data', () => {
  const frontRider = (gapMeters) => [
    nearbyRiders[0],
    {
      athleteId: 4,
      fullName: 'Front Rider',
      pen: 'A',
      gapSec: -1,
      gapMeters,
      speedKmh: 35,
      powerW: 225,
      wkg: 3,
    },
  ];

  const liveEngine = createEngine();
  liveEngine.setNearby(frontRider(2), 'live');
  liveEngine.tick(1);
  liveEngine.setNearby(frontRider(8), 'live');
  liveEngine.tick(1);
  assert.ok(
    liveEngine.getTelemetry().tactical.activeAlerts.some((alert) => alert.kind === 'split')
  );

  const snapshotEngine = createEngine();
  snapshotEngine.setNearby(frontRider(2), 'snapshot');
  snapshotEngine.tick(1);
  snapshotEngine.setNearby(frontRider(8), 'snapshot');
  snapshotEngine.tick(1);
  assert.equal(
    snapshotEngine.getTelemetry().tactical.activeAlerts.some((alert) => alert.kind === 'split'),
    false
  );

  const staleEngine = createEngine();
  const staleAt = Date.now() - LIVE_NEARBY_FEED_MAX_AGE_MS - 1;
  staleEngine.setNearby(frontRider(2), 'live', staleAt);
  staleEngine.tick(1);
  staleEngine.setNearby(frontRider(8), 'live', staleAt);
  staleEngine.tick(1);
  assert.equal(
    staleEngine.getTelemetry().tactical.activeAlerts.some((alert) => alert.kind === 'split'),
    false
  );
});

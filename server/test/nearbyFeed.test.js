import assert from 'node:assert/strict';
import test from 'node:test';
import { ChaseEngine } from '../dist/chase/engine.js';
import {
  filterFreshAndHeldUdpRiders,
  FREE_RIDE_LATERAL_TOLERANCE_M,
  isRiderWithinFreeRideLateralBounds,
  LIVE_NEARBY_FEED_MAX_AGE_MS,
  REST_NEARBY_POLL_INTERVAL_MS,
  selectRestNearbyFallback,
  shouldApplyRestNearbySnapshot,
  shouldPollRestNearby,
  UDP_RIDER_RETENTION_MS,
} from '../dist/chase/nearbyFeed.js';

test('polls REST nearby when a streaming relay has no nearby riders', () => {
  assert.equal(
    shouldPollRestNearby(true, 0, 10_000, 10_000 + REST_NEARBY_POLL_INTERVAL_MS),
    true
  );
  assert.equal(shouldPollRestNearby(true, 0, 10_000, 14_999), false);
});

test('does not poll REST nearby when the relay has nearby riders', () => {
  assert.equal(
    shouldPollRestNearby(true, 1, 0, REST_NEARBY_POLL_INTERVAL_MS * 2),
    false
  );
});

test('uses a recent REST snapshot only while relay nearby is empty', () => {
  const cached = [{ athleteId: 12 }];

  assert.deepEqual(selectRestNearbyFallback([], cached, 10_000, 19_000), cached);
  assert.equal(selectRestNearbyFallback([], cached, 10_000, 20_001), null);
  assert.equal(selectRestNearbyFallback([{ athleteId: 13 }], cached, 10_000, 11_000), null);
});

test('retains UDP riders across 3s-8s packet gaps and drops genuinely departed riders after 8s', () => {
  assert.equal(UDP_RIDER_RETENTION_MS, 8_000);
  const now = 50_000;
  const entries = [
    { state: { id: 1 }, receivedAt: now - 1_500 }, // fresh
    { state: { id: 2 }, receivedAt: now - 4_500 }, // 3s-8s gap -> held (stale grace)
    { state: { id: 3 }, receivedAt: now - 8_000 }, // boundary 8s -> still held
    { state: { id: 4 }, receivedAt: now - 8_001 }, // >8s -> genuinely departed
  ];

  const kept = filterFreshAndHeldUdpRiders(entries, now);
  assert.deepEqual(
    kept.map((e) => ({ id: e.state.id, isStaleGrace: e.isStaleGrace })),
    [
      { id: 1, isStaleGrace: false },
      { id: 2, isStaleGrace: true },
      { id: 3, isStaleGrace: true },
    ]
  );
});

test('rider reappearing after a temporary 5s packet gap transitions back to fresh', () => {
  const t0 = 100_000;
  const gapPass = filterFreshAndHeldUdpRiders([{ state: { id: 42 }, receivedAt: t0 - 5_000 }], t0);
  assert.equal(gapPass.length, 1);
  assert.equal(gapPass[0].isStaleGrace, true);

  const t1 = 100_500;
  const freshPass = filterFreshAndHeldUdpRiders([{ state: { id: 42 }, receivedAt: t1 - 200 }], t1);
  assert.equal(freshPass.length, 1);
  assert.equal(freshPass[0].isStaleGrace, false);
});

test('large RoboPacer pack with staggered UDP updates stays stable within 8s window', () => {
  const now = 200_000;
  const pack = Array.from({ length: 65 }, (_, i) => ({
    state: { id: 1000 + i },
    receivedAt: now - (i % 8) * 1_000, // staggered 0..7s
  }));

  const kept = filterFreshAndHeldUdpRiders(pack, now);
  assert.equal(kept.length, 65);
  assert.equal(kept.filter((r) => !r.isStaleGrace).length, 33); // 0..3s
  assert.equal(kept.filter((r) => r.isStaleGrace).length, 32); // 4..7s
});

test('free-ride bend tolerance accepts 38m lateral on bends while rejecting distant parallel riders', () => {
  assert.equal(FREE_RIDE_LATERAL_TOLERANCE_M, 38);
  // Rider on inside/outside of hairpin bend (34m lateral, 60m along) -> kept
  assert.equal(isRiderWithinFreeRideLateralBounds(69, 60, 34, false), true);
  // Rider genuinely far outside group (>38m lateral) -> excluded
  assert.equal(isRiderWithinFreeRideLateralBounds(55, 30, 40, false), false);
  // Far rider on a parallel road (>180m sep, >22m lateral) -> excluded
  assert.equal(isRiderWithinFreeRideLateralBounds(200, 195, 26, false), false);
});

test('REST snapshot does not overwrite active UDP nearby or clear valid peloton summary', () => {
  const now = Date.now();
  // UDP active 2s ago -> REST snapshot must NOT apply
  assert.equal(shouldApplyRestNearbySnapshot(now - 2_000, now), false);
  // UDP active 7.5s ago (within 8s grace) -> REST snapshot must NOT apply
  assert.equal(shouldApplyRestNearbySnapshot(now - 7_500, now), false);
  // UDP unavailable (>8s ago or never) -> REST snapshot applies
  assert.equal(shouldApplyRestNearbySnapshot(now - 8_500, now), true);
  assert.equal(shouldApplyRestNearbySnapshot(0, now), true);

  const engine = new ChaseEngine({ paused: true });
  engine.setStatus({
    source: 'zwift',
    connected: true,
    message: 'Zwift Live',
    lastUpdateTs: now,
  });
  const pelotonSummary = {
    totalNearby: 20,
    aheadCount: 10,
    behindCount: 9,
    groups: [],
    radarDots: [],
    trail: [],
  };
  engine.setPeloton(pelotonSummary);
  engine.setNearby([{ athleteId: 1, fullName: 'Pacer', pen: 'B', gapSec: 0, speedKmh: 38, powerW: 260, wkg: 3.5, heartrate: 140, distanceKm: 10, isWatching: true }], 'live', now - 2_000);
  // Snapshot arriving 2s later must not wipe valid peloton summary
  engine.setNearby([{ athleteId: 1, fullName: 'Pacer', pen: 'B', gapSec: 0, speedKmh: 38, powerW: 260, wkg: 3.5, heartrate: 140, distanceKm: 10, isWatching: true }], 'snapshot', now);
  assert.deepEqual(engine.getTelemetry().peloton, pelotonSummary);
});

test('stale rider entries (>3s) are flagged stale and not treated as fresh live tactical telemetry', () => {
  const now = 400_000;
  const held = filterFreshAndHeldUdpRiders(
    [{ state: { id: 77 }, receivedAt: now - (LIVE_NEARBY_FEED_MAX_AGE_MS + 500) }],
    now
  );
  assert.equal(held.length, 1);
  assert.equal(held[0].isStaleGrace, true);
});

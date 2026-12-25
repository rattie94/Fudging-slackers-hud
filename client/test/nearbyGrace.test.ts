import assert from 'node:assert/strict';
import test from 'node:test';
import type { FsNearbyRider } from '../src/types';
import {
  createNearbyGraceState,
  NEARBY_VISUAL_GRACE_MS,
  pruneExpiredNearbyGrace,
  reconcileNearbyWithGrace,
} from '../src/utils/nearbyGrace.ts';

function makeRider(id: number, overrides: Partial<FsNearbyRider> = {}): FsNearbyRider {
  return {
    athleteId: id,
    fullName: `Rider ${id}`,
    pen: 'C',
    gapSec: id === 1 ? 0 : 2,
    gapMeters: id === 1 ? 0 : -20,
    speedKmh: 38,
    powerW: 240,
    wkg: 3.2,
    heartrate: 145,
    distanceKm: 12.5,
    isWatching: id === 1,
    ...overrides,
  };
}

test('retains briefly omitted rider for up to 2,000ms without altering fresh ordering', () => {
  assert.equal(NEARBY_VISUAL_GRACE_MS, 2_000);
  const state = createNearbyGraceState();
  const r1 = makeRider(1, { gapSec: 0, isWatching: true });
  const r2 = makeRider(2, { gapSec: -3 });
  const r3 = makeRider(3, { gapSec: 4 });

  const t0 = 10_000;
  const first = reconcileNearbyWithGrace(state, [r2, r1, r3], 1, t0, true);
  assert.deepEqual(first.riders.map((r) => r.athleteId), [2, 1, 3]);
  assert.equal(first.hasRetained, false);

  // Rider 2 omitted at t0 + 1,200ms -> visually retained, marked stale internally
  const second = reconcileNearbyWithGrace(state, [r1, r3], 1, t0 + 1_200, true);
  assert.deepEqual(second.riders.map((r) => r.athleteId), [2, 1, 3]);
  assert.equal(second.hasRetained, true);
  assert.deepEqual(second.staleIds, [2]);
  assert.equal(state.entries.get(2)?.isStaleGrace, true);
  assert.equal(state.entries.get(1)?.isStaleGrace, false);
});

test('removes rider after 2,000ms without a fresh update (including timer expiry)', () => {
  const state = createNearbyGraceState();
  const r1 = makeRider(1, { gapSec: 0, isWatching: true });
  const r2 = makeRider(2, { gapSec: 3 });

  const t0 = 20_000;
  reconcileNearbyWithGrace(state, [r1, r2], 1, t0, true);
  const held = reconcileNearbyWithGrace(state, [r1], 1, t0 + 1_500, true);
  assert.deepEqual(held.riders.map((r) => r.athleteId), [1, 2]);

  // Expiry timer fires at t0 + 2,001ms with no new WS messages
  const pruned = pruneExpiredNearbyGrace(state, held.riders, t0 + 2_001);
  assert.equal(pruned.changed, true);
  assert.deepEqual(pruned.riders.map((r) => r.athleteId), [1]);
  assert.equal(pruned.hasRetained, false);
  assert.equal(state.entries.has(2), false);
});

test('reappearance within 2,000ms immediately replaces retained data with fresh telemetry', () => {
  const state = createNearbyGraceState();
  const r1 = makeRider(1, { gapSec: 0, isWatching: true });
  const r2Old = makeRider(2, { gapSec: 2, powerW: 210, speedKmh: 36 });

  const t0 = 30_000;
  reconcileNearbyWithGrace(state, [r1, r2Old], 1, t0, true);
  reconcileNearbyWithGrace(state, [r1], 1, t0 + 500, true);
  assert.equal(state.entries.get(2)?.isStaleGrace, true);

  const r2Fresh = makeRider(2, { gapSec: 1, powerW: 340, speedKmh: 42 });
  const reappeared = reconcileNearbyWithGrace(state, [r1, r2Fresh], 1, t0 + 1_000, true);
  assert.equal(reappeared.hasRetained, false);
  assert.equal(state.entries.get(2)?.isStaleGrace, false);
  const outR2 = reappeared.riders.find((r) => r.athleteId === 2);
  assert.equal(outR2?.powerW, 340);
  assert.equal(outR2?.speedKmh, 42);
});

test('clears retained riders immediately when watched target changes or disconnects', () => {
  const state = createNearbyGraceState();
  const r1 = makeRider(1, { gapSec: 0, isWatching: true });
  const r2 = makeRider(2, { gapSec: 2 });

  const t0 = 40_000;
  reconcileNearbyWithGrace(state, [r1, r2], 1, t0, true);
  reconcileNearbyWithGrace(state, [r1], 1, t0 + 500, true);
  assert.equal(state.entries.has(2), true);

  // Switch watched rider to 99 -> rider 2 must NOT linger
  const switched = reconcileNearbyWithGrace(
    state,
    [makeRider(99, { gapSec: 0, isWatching: true })],
    99,
    t0 + 800,
    true
  );
  assert.deepEqual(switched.riders.map((r) => r.athleteId), [99]);
  assert.equal(state.entries.has(2), false);

  // Disconnect clears retained state
  reconcileNearbyWithGrace(state, [makeRider(99, { gapSec: 0, isWatching: true }), r2], 99, t0 + 1_000, true);
  reconcileNearbyWithGrace(state, [makeRider(99, { gapSec: 0, isWatching: true })], 99, t0 + 1_200, true);
  const disconnected = reconcileNearbyWithGrace(state, [], 99, t0 + 1_300, false);
  assert.deepEqual(disconnected.riders, []);
  assert.equal(state.entries.size, 0);
});

test('brief empty update retains non-watched riders up to 2s, never retains watched rider, and expires after 2s', () => {
  const state = createNearbyGraceState();
  const r1 = makeRider(1, { gapSec: 0, isWatching: true });
  const r2 = makeRider(2, { gapSec: -2 });
  const r3 = makeRider(3, { gapSec: 3 });

  const t0 = 50_000;
  reconcileNearbyWithGrace(state, [r2, r1, r3], 1, t0, true);

  // Brief empty [] frame at +1,000ms -> r2 and r3 retained, watched r1 NOT retained
  const briefEmpty = reconcileNearbyWithGrace(state, [], 1, t0 + 1_000, true);
  assert.deepEqual(briefEmpty.riders.map((r) => r.athleteId), [2, 3]);
  assert.equal(briefEmpty.hasRetained, true);

  // Still empty past 2,000ms -> all cleared
  const expired = reconcileNearbyWithGrace(state, [], 1, t0 + 2_001, true);
  assert.deepEqual(expired.riders, []);
  assert.equal(expired.hasRetained, false);
});

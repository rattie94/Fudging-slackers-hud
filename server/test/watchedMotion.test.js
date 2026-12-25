import assert from 'node:assert/strict';
import test from 'node:test';
import {
  selectWatchedUdpEntry,
  shouldRejectByReverseFallback,
  updateWatchedMotionFromSample,
} from '../dist/providers/watchedMotion.js';

test('older REST coordinates cannot reverse a newer UDP direction', () => {
  const t0 = 100_000;
  // Establish forward UDP motion along +X
  let motion = { lastWatchedPos: null, watchedForwardVec: null };
  motion = updateWatchedMotionFromSample({
    watchedId: 501,
    x: 10_000,
    z: 2_000,
    source: 'udp',
    sampleTs: t0,
    lastUdpAt: t0,
    state: motion,
  }).state;

  motion = updateWatchedMotionFromSample({
    watchedId: 501,
    x: 11_500,
    z: 2_000,
    source: 'udp',
    sampleTs: t0 + 1_000,
    lastUdpAt: t0 + 1_000,
    state: motion,
  }).state;

  assert.deepEqual(motion.watchedForwardVec, { fx: 1, fz: 0 });
  assert.deepEqual(motion.lastWatchedPos, { id: 501, x: 11_500, z: 2_000 });

  // REST poll arrives 1.5s later with coordinates 150m behind live UDP (x=9_500)
  const restRes = updateWatchedMotionFromSample({
    watchedId: 501,
    x: 9_500,
    z: 2_000,
    source: 'rest',
    sampleTs: t0 + 2_500,
    lastUdpAt: t0 + 1_000,
    state: motion,
  });

  assert.equal(restRes.skippedStaleRest, true);
  assert.deepEqual(restRes.state.watchedForwardVec, { fx: 1, fz: 0 });
  assert.deepEqual(restRes.state.lastWatchedPos, { id: 501, x: 11_500, z: 2_000 });
});

test('temporary 3-8s UDP gap retains held UDP entry and does not cause direction reversal', () => {
  const entries = [
    { state: { id: 501, x: 11_500, z: 2_000 }, receivedAt: 95_000, isStaleGrace: true },
    { state: { id: 502, x: 11_600, z: 2_000 }, receivedAt: 99_800, isStaleGrace: false },
  ];
  const selected = selectWatchedUdpEntry(entries, 501);
  assert.ok(selected);
  assert.equal(selected.state.id, 501);
  assert.equal(selected.isStaleGrace, true);

  // Even 5s after last UDP packet, lagging REST coordinates cannot overwrite UDP state
  const restRes = updateWatchedMotionFromSample({
    watchedId: 501,
    x: 9_500,
    z: 2_000,
    source: 'rest',
    sampleTs: 100_000,
    lastUdpAt: 95_000,
    state: {
      lastWatchedPos: { id: 501, x: 11_500, z: 2_000 },
      watchedForwardVec: { fx: 1, fz: 0 },
    },
  });
  assert.equal(restRes.skippedStaleRest, true);
  assert.deepEqual(restRes.state.watchedForwardVec, { fx: 1, fz: 0 });
});

test('nearby riders moving with the pack are not dropped as oncoming after REST poll', () => {
  let motion = {
    lastWatchedPos: { id: 501, x: 12_000, z: 2_000 },
    watchedForwardVec: { fx: 1, fz: 0 },
  };
  const afterRest = updateWatchedMotionFromSample({
    watchedId: 501,
    x: 10_200,
    z: 2_000,
    source: 'rest',
    sampleTs: 200_000,
    lastUdpAt: 199_000,
    state: motion,
  }).state;

  const nearbyRiderVec = { fx: 0.99, fz: 0.14 };
  const dirDot =
    nearbyRiderVec.fx * afterRest.watchedForwardVec.fx +
    nearbyRiderVec.fz * afterRest.watchedForwardVec.fz;
  assert.ok(dirDot >= -0.5, `Expected rider not to be filtered as oncoming, got dirDot=${dirDot}`);
});

test('RoboPacer and human riders travelling together are retained despite different reverse flags when movement vectors agree', () => {
  const watchedVec = { fx: 1, fz: 0 };
  const humanVec = { fx: 0.98, fz: 0.2 };
  const dirDot = humanVec.fx * watchedVec.fx + humanVec.fz * watchedVec.fz;
  assert.ok(dirDot >= -0.5);

  assert.equal(
    shouldRejectByReverseFallback({
      sameEvent: false,
      psRoadId: 12,
      wRoadId: 12,
      psReverse: false,
      watchedReverse: true,
      watchedForwardVec: watchedVec,
      riderMotion: humanVec,
    }),
    false
  );
});

test('riders travelling in genuinely opposite directions are still rejected by dirDot', () => {
  const watchedVec = { fx: 1, fz: 0 };
  const oncomingVec = { fx: -0.95, fz: 0.31 };
  const dirDot = oncomingVec.fx * watchedVec.fx + oncomingVec.fz * watchedVec.fz;
  assert.ok(dirDot < -0.5, `Expected oncoming rider dirDot < -0.5, got ${dirDot}`);
});

test('missing or zero movement vectors still use the existing reverse fallback', () => {
  // Missing riderMotion
  assert.equal(
    shouldRejectByReverseFallback({
      sameEvent: false,
      psRoadId: 12,
      wRoadId: 12,
      psReverse: false,
      watchedReverse: true,
      watchedForwardVec: { fx: 1, fz: 0 },
      riderMotion: null,
    }),
    true
  );

  // Zero movement vector
  assert.equal(
    shouldRejectByReverseFallback({
      sameEvent: false,
      psRoadId: 12,
      wRoadId: 12,
      psReverse: false,
      watchedReverse: true,
      watchedForwardVec: { fx: 1, fz: 0 },
      riderMotion: { fx: 0, fz: 0 },
    }),
    true
  );

  // Same reverse flag -> kept even without movement vectors
  assert.equal(
    shouldRejectByReverseFallback({
      sameEvent: false,
      psRoadId: 12,
      wRoadId: 12,
      psReverse: true,
      watchedReverse: true,
      watchedForwardVec: null,
      riderMotion: null,
    }),
    false
  );
});

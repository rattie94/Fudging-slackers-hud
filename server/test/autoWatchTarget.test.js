import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAutoWatchTarget } from '../dist/providers/autoWatchTarget.js';
import { ChaseEngine } from '../dist/chase/engine.js';
import { ZwiftApiProvider } from '../dist/providers/zwift.js';

test('keeps following the selected rider through missing watch-target reports', () => {
  const first = resolveAutoWatchTarget(10, null, 20, 0);
  const second = resolveAutoWatchTarget(
    10,
    undefined,
    first.lastAutoWatchId,
    first.selfConfirmCount
  );

  assert.equal(first.targetRiderId, 20);
  assert.equal(second.targetRiderId, 20);
  assert.equal(second.selfConfirmCount, 0);
});

test('switches to self only after three consecutive self confirmations', () => {
  const first = resolveAutoWatchTarget(10, 10, 20, 0);
  const second = resolveAutoWatchTarget(
    10,
    10,
    first.lastAutoWatchId,
    first.selfConfirmCount
  );
  const third = resolveAutoWatchTarget(
    10,
    10,
    second.lastAutoWatchId,
    second.selfConfirmCount
  );

  assert.equal(first.targetRiderId, 20);
  assert.equal(second.targetRiderId, 20);
  assert.equal(third.targetRiderId, 10);
  assert.equal(third.lastAutoWatchId, null);
});

test('resets self confirmation after a missing watch-target report', () => {
  const first = resolveAutoWatchTarget(10, 10, 20, 0);
  const missing = resolveAutoWatchTarget(10, undefined, first.lastAutoWatchId, first.selfConfirmCount);
  const next = resolveAutoWatchTarget(10, 10, missing.lastAutoWatchId, missing.selfConfirmCount);

  assert.equal(missing.targetRiderId, 20);
  assert.equal(next.targetRiderId, 20);
  assert.equal(next.selfConfirmCount, 1);
});

test('resets self confirmations when Zwift reports another watched rider', () => {
  const next = resolveAutoWatchTarget(10, 30, 20, 2);

  assert.equal(next.targetRiderId, 30);
  assert.equal(next.lastAutoWatchId, 30);
  assert.equal(next.selfConfirmCount, 0);
});

test('repeated Zwift Nearby selection switches A -> B -> A -> RoboPacer -> Self cleanly', () => {
  // 1. Select Rider A (101)
  const s1 = resolveAutoWatchTarget(10, 101, null, 0);
  assert.equal(s1.targetRiderId, 101);

  // 2. Click Rider B (202) in Zwift Nearby
  const s2 = resolveAutoWatchTarget(10, 202, s1.lastAutoWatchId, s1.selfConfirmCount);
  assert.equal(s2.targetRiderId, 202);
  assert.equal(s2.lastAutoWatchId, 202);

  // 3. Switch back to Rider A (101)
  const s3 = resolveAutoWatchTarget(10, 101, s2.lastAutoWatchId, s2.selfConfirmCount);
  assert.equal(s3.targetRiderId, 101);

  // 4. Switch to RoboPacer (5147311)
  const s4 = resolveAutoWatchTarget(10, 5147311, s3.lastAutoWatchId, s3.selfConfirmCount);
  assert.equal(s4.targetRiderId, 5147311);

  // 5. Switch back to local rider (10) after 3 confirmations
  const c1 = resolveAutoWatchTarget(10, 10, s4.lastAutoWatchId, s4.selfConfirmCount);
  const c2 = resolveAutoWatchTarget(10, 10, c1.lastAutoWatchId, c1.selfConfirmCount);
  const c3 = resolveAutoWatchTarget(10, 10, c2.lastAutoWatchId, c2.selfConfirmCount);
  assert.equal(c3.targetRiderId, 10);
  assert.equal(c3.lastAutoWatchId, null);
});

test('ZwiftApiProvider follows Zwift Nearby selection A -> B via UDP watchingRiderId and clears stale state', () => {
  const engine = new ChaseEngine();
  let broadcasts = 0;
  const provider = new ZwiftApiProvider(engine, () => {
    broadcasts += 1;
  });

  const p = provider;
  p.profile = { id: 10, firstName: 'Local', lastName: 'Rider', worldId: 1, riding: false };
  p.watchMode = 'auto';
  // Prevent pollOnce network calls during synchronous UDP unit test
  p.lastAutoWatchPollAt = Date.now() + 60_000;
  p.activeWatchedId = 101;
  p.lastAutoWatchId = 101;
  p.lastWatchedRestState = { id: 101, state: { id: 101, x: 1000, z: 1000 } };

  const now = Date.now();
  const baseState = {
    worldTime: 1000,
    x: 1000,
    z: 1000,
    roadId: 1,
    reverse: false,
    speedKmh: 38,
    power: 250,
    distance: 5000,
    timeSec: 400,
  };
  const liveStates = [
    { state: { ...baseState, id: 10, watchingRiderId: 202 }, receivedAt: now },
    { state: { ...baseState, id: 101, x: 1020, z: 1000 }, receivedAt: now },
    { state: { ...baseState, id: 202, x: 1500, z: 1000, power: 310, speedKmh: 41 }, receivedAt: now },
  ];
  p.gameRelay = {
    getLiveStates: () => liveStates,
    isStreaming: () => true,
    getStatus: () => ({ enabled: true, worldId: 1, nearbyTracked: 3 }),
    setWatchTarget: () => {},
  };

  // UDP packet reports local rider (10) is now watching Rider B (202)
  p.handleRelayPlayerStates(liveStates.map((e) => e.state));

  assert.equal(p.activeWatchedId, 202);
  assert.equal(p.lastAutoWatchId, 202);
  assert.equal(p.lastWatchedRestState, null);
  assert.ok(broadcasts >= 1);
});

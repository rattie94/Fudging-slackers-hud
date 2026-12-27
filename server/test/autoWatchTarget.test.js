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

test('switches back to self immediately when Zwift confirms self identity', () => {
  const first = resolveAutoWatchTarget(10, 10, 20, 0);

  assert.equal(first.targetRiderId, 10);
  assert.equal(first.lastAutoWatchId, null);
  assert.equal(first.selfConfirmCount, 0);
});

test('does not switch to self on missing watch-target report', () => {
  const first = resolveAutoWatchTarget(10, 20, null, 0);
  const missing = resolveAutoWatchTarget(10, undefined, first.lastAutoWatchId, first.selfConfirmCount);
  const nullReport = resolveAutoWatchTarget(10, null, missing.lastAutoWatchId, missing.selfConfirmCount);

  assert.equal(missing.targetRiderId, 20);
  assert.equal(nullReport.targetRiderId, 20);
  assert.equal(nullReport.selfConfirmCount, 0);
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

  // 5. Switch back to local rider (10) promptly on self confirmation
  const c1 = resolveAutoWatchTarget(10, 10, s4.lastAutoWatchId, s4.selfConfirmCount);
  assert.equal(c1.targetRiderId, 10);
  assert.equal(c1.lastAutoWatchId, null);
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

  // Now simulate "Back to Me" via UDP watchingRiderId === 10: must recover promptly and clear stale spectator state
  p.lastRelayBroadcastTs = 0;
  liveStates[0] = { state: { ...baseState, id: 10, watchingRiderId: 10 }, receivedAt: now };
  p.lastWatchedRestState = { id: 202, state: { id: 202, x: 1500, z: 1000 } };
  p.handleRelayPlayerStates(liveStates.map((e) => e.state));

  assert.equal(p.activeWatchedId, 10);
  assert.equal(p.lastAutoWatchId, null);
  assert.equal(p.lastWatchedRestState, null);
});

test('Phase 6N.6: does not classify another rider as self on zero/missing/conflicting identity', () => {
  const s0 = resolveAutoWatchTarget(1518280, 752166, null, 0);
  assert.equal(s0.targetRiderId, 752166);
  // Zero or undefined watchingRiderId must not falsely revert to self
  const sZero = resolveAutoWatchTarget(1518280, 0, s0.lastAutoWatchId, s0.selfConfirmCount);
  assert.equal(sZero.targetRiderId, 752166);
  const sMissing = resolveAutoWatchTarget(1518280, undefined, sZero.lastAutoWatchId, sZero.selfConfirmCount);
  assert.equal(sMissing.targetRiderId, 752166);
  // Rapid switch to another rider then back to self
  const sOther = resolveAutoWatchTarget(1518280, 5147285, sMissing.lastAutoWatchId, sMissing.selfConfirmCount);
  assert.equal(sOther.targetRiderId, 5147285);
  const sBack = resolveAutoWatchTarget(1518280, 1518280, sOther.lastAutoWatchId, sOther.selfConfirmCount);
  assert.equal(sBack.targetRiderId, 1518280);
  assert.equal(sBack.lastAutoWatchId, null);
});

test('Phase 6N.6: isUdpRouteProgressFresh rejects UDP without route position so REST recovers position', async () => {
  const { isUdpRouteProgressFresh } = await import('../dist/providers/zwift.js');
  const now = Date.now();
  assert.equal(
    isUdpRouteProgressFresh({ id: 1518280, distanceM: 1947, updatedAt: now - 1000, hasRoutePosition: false }, 1518280, 1947, now),
    false
  );
  assert.equal(
    isUdpRouteProgressFresh({ id: 1518280, distanceM: 2573, updatedAt: now - 1000, hasRoutePosition: true }, 1518280, 2500, now),
    true
  );
});

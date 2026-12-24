import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAutoWatchTarget } from '../dist/providers/autoWatchTarget.js';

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

import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveWatchedIdentity } from '../dist/chase/identity.js';
import { CumulativeClimbingTracker } from '../dist/chase/climbingTracker.js';
import { ChaseEngine } from '../dist/chase/engine.js';

test('Phase 6N.2.3: resolveWatchedIdentity distinguishes self, spectated rider, Pace Partner, and unresolved', () => {
  const selfRes = resolveWatchedIdentity({ watchedId: 1518280, selfId: 1518280, fullName: 'A. Jones' });
  assert.deepEqual(selfRes, {
    isWatchingSelf: true,
    isSpectating: false,
    isPacePartner: false,
    identityResolution: 'self',
  });

  const spectatedRes = resolveWatchedIdentity({ watchedId: 2002, selfId: 1518280, fullName: 'M. Van Der Berg' });
  assert.deepEqual(spectatedRes, {
    isWatchingSelf: false,
    isSpectating: true,
    isPacePartner: false,
    identityResolution: 'spectating_rider',
  });

  const cocoRes = resolveWatchedIdentity({ watchedId: 5147285, selfId: 1518280, fullName: 'C Coco' });
  assert.deepEqual(cocoRes, {
    isWatchingSelf: false,
    isSpectating: true,
    isPacePartner: true,
    identityResolution: 'pace_partner',
  });

  const unresolvedRes = resolveWatchedIdentity({ watchedId: 5147285, selfId: null, fullName: 'C Coco' });
  assert.deepEqual(unresolvedRes, {
    isWatchingSelf: null,
    isSpectating: null,
    isPacePartner: true,
    identityResolution: 'unresolved',
  });
});

test('Phase 6N.2.3: ChaseEngine populates and updates watching identity when zwiftUser arrives before or after setWatching', () => {
  const engine = new ChaseEngine();
  engine.setWatching({
    id: 5147285,
    firstName: 'C',
    lastName: 'Coco',
    fullName: 'C Coco',
    weightKg: 75,
    ftp: 250,
    pen: 'C',
    state: { power: 214, speed: 30, heartrate: 0, cadence: 85, draft: 0, distanceKm: 10, elapsedSec: 100, grade: 0 },
    stats: { powerAvg: 214, powerMax: 214, speedAvg: 30 },
  });
  // Unresolved before zwiftUser is known
  assert.equal(engine.getTelemetry().watching.isWatchingSelf, null);
  assert.equal(engine.getTelemetry().watching.isSpectating, null);
  assert.equal(engine.getTelemetry().watching.identityResolution, 'unresolved');

  // Once zwiftUser is known, identity resolves to pace_partner / spectating
  engine.setStatus({ zwiftUser: { id: 1518280, firstName: 'A.', lastName: 'Jones', fullName: 'A. Jones' } });
  const tCoco = engine.getTelemetry();
  assert.equal(tCoco.watching.isWatchingSelf, false);
  assert.equal(tCoco.watching.isSpectating, true);
  assert.equal(tCoco.watching.isPacePartner, true);
  assert.equal(tCoco.watching.identityResolution, 'pace_partner');

  // Switching to own rider resolves to self
  engine.setWatching({
    ...tCoco.watching,
    id: 1518280,
    fullName: 'A. Jones',
  });
  const tSelf = engine.getTelemetry();
  assert.equal(tSelf.watching.isWatchingSelf, true);
  assert.equal(tSelf.watching.isSpectating, false);
  assert.equal(tSelf.watching.isPacePartner, false);
  assert.equal(tSelf.watching.identityResolution, 'self');
});

test('Phase 6N.2.3: CumulativeClimbingTracker handles climbing, descending, flat, noise, duplicates, jumps, resets, and route changes', () => {
  const tracker = new CumulativeClimbingTracker();
  const rId = 5147285;
  const route = 'Ocean Lava Cliffside Loop';

  // Flat + noisy samples (+/- 0.5m jitter) -> 0m
  assert.equal(tracker.recordSample(1.0, 20.0, rId, route), 0);
  assert.equal(tracker.recordSample(1.1, 20.5, rId, route), 0);
  assert.equal(tracker.recordSample(1.2, 19.6, rId, route), 0);
  assert.equal(tracker.recordSample(1.3, 20.4, rId, route), 0);

  // Genuine climb: 20.0 -> 21.0 -> 22.5 -> 25.0 (+5m)
  assert.equal(tracker.recordSample(1.4, 21.0, rId, route), 1);
  assert.equal(tracker.recordSample(1.5, 22.5, rId, route), 3);
  assert.equal(tracker.recordSample(1.6, 25.0, rId, route), 5);

  // Duplicate distance sample -> must not inflate
  assert.equal(tracker.recordSample(1.6, 28.0, rId, route), 5);
  assert.equal(tracker.recordSample(1.55, 28.0, rId, route), 5);

  // Descending: 25.0 -> 18.0 -> must not add climbing
  assert.equal(tracker.recordSample(1.7, 22.0, rId, route), 5);
  assert.equal(tracker.recordSample(1.8, 18.0, rId, route), 5);

  // Large implausible altitude jump (18.0 -> 500.0) -> rejected, re-anchored
  assert.equal(tracker.recordSample(1.9, 500.0, rId, route), 5);

  // Normal climb after re-anchor (500.0 -> 502.0) -> +2m (total 7m)
  assert.equal(tracker.recordSample(2.0, 502.0, rId, route), 7);

  // Route change resets climbing
  assert.equal(tracker.recordSample(2.1, 505.0, rId, 'Watopia Flat'), 0);
  assert.equal(tracker.recordSample(2.2, 507.0, rId, 'Watopia Flat'), 2);

  // Session/reconnect backward distance reset (> 0.5km) resets climbing
  assert.equal(tracker.recordSample(0.1, 10.0, rId, 'Watopia Flat'), 0);
});

test('Phase 6N.2.3: ChaseEngine.recordLiveElevation accumulates climbingM and never lets feed 0 overwrite it', () => {
  const engine = new ChaseEngine();
  engine.setStatus({ source: 'zwift' });
  engine.setRouteMeta({ routeName: 'Ocean Lava Cliffside Loop', climbingM: 0 });
  engine.recordLiveElevation(9.0, 43.0, 5147285);
  engine.recordLiveElevation(9.05, 44.0, 5147285);
  engine.recordLiveElevation(9.1, 45.0, 5147285);
  assert.equal(engine.getTelemetry().route.climbingM, 2);

  // Subsequent feed packet with climbingM: 0 must NOT zero out accumulated climbing
  engine.setRouteMeta({ climbingM: 0 });
  assert.equal(engine.getTelemetry().route.climbingM, 2);
});

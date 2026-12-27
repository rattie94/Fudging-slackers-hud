import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChaseEngine } from '../dist/chase/engine.js';
import { buildUniversalEventContext } from '../dist/providers/universalEvent.js';
import { LocalStore } from '../dist/storage/store.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

const SELF_ID = 1518280;

function seedEngine(storeDir) {
  const store = new LocalStore(path.join(storeDir, 'state.json'));
  const engine = new ChaseEngine(
    {
      chaserPen: 'PEN A',
      targetPen: 'PEN D',
      gapSec: 490.6,
      initialGapSec: 540,
      targetStartIso: '2026-12-26T06:15:00.000Z',
      chaserStartIso: '2026-12-26T06:24:00.000Z',
      autoStartEnabled: true,
      manualPenLeaders: { D: 2056448 },
    },
    store
  );
  engine.updateMatchup({ targetRiderId: 2056448, chaserRiderId: SELF_ID, deficitSec: 540, mode: 'Matchup' });
  engine.setStatus({ source: 'zwift', connected: true, message: 'Live' });
  engine.setWatching({
    id: SELF_ID,
    firstName: 'AJ',
    lastName: '(FS)',
    fullName: 'AJ (FS)',
    weightKg: 67,
    ftp: 250,
    pen: 'PEN A',
    state: {
      power: 230,
      speed: 39.5,
      heartrate: 155,
      cadence: 90,
      draft: 15,
      distanceKm: 12.0,
      elapsedSec: 900,
      grade: 0,
      eventSubgroupId: 7533051,
    },
  });
  return engine;
}

const Z_RACING_EVENT = buildUniversalEventContext(
  {
    id: 5836026,
    name: 'Stage 3 - ZRacing - Halo Series - Crepe Escape',
    eventStart: '2026-12-27T08:10:00Z',
    eventType: 'RACE',
    subgroups: [
      { id: 7533051, subgroupLabel: 'A', name: 'Pen A', routeId: 3141079998, distanceInMeters: 0, laps: 1, eventSubgroupStart: '2026-12-27T08:10:00Z', delaySeconds: 0 },
      { id: 7533052, subgroupLabel: 'B', name: 'Pen B', routeId: 3141079998, distanceInMeters: 0, laps: 1, eventSubgroupStart: '2026-12-27T08:11:00Z', delaySeconds: 60 },
    ],
  },
  'A',
  'Crêpe Escape'
);

const CHASE_EVENT = buildUniversalEventContext(
  {
    id: 9001,
    name: 'Saturday Chase Ride',
    eventStart: '2026-12-27T08:10:00Z',
    eventType: 'RACE',
    subgroups: [
      { id: 91, subgroupLabel: 'D', name: 'Pen D', routeId: 1, distanceInMeters: 50000, laps: 1, eventSubgroupStart: '2026-12-27T08:10:00Z', delaySeconds: 0 },
      { id: 92, subgroupLabel: 'A', name: 'Pen A', routeId: 1, distanceInMeters: 50000, laps: 1, eventSubgroupStart: '2026-12-27T08:19:00Z', delaySeconds: 540 },
    ],
  },
  'A',
  'Watopia'
);

test('Phase 6N.9 Mode A: competitive race ignores stale target, excludes self, applies cooldown/hysteresis, handles stale telemetry, respects manual override, and restores on end', () => {
  const tmpDir = makeTempDir('chase-6n9-mode-a-');
  try {
    const engine = seedEngine(tmpDir);
    const baseMs = Date.now();

    // Activate competitive race -> yesterday's target 2056448 must NOT be inherited
    engine.setActiveEventContext(Z_RACING_EVENT);
    assert.equal(engine.isIntelligentTargetingActive(), true);
    let tel = engine.getTelemetry();
    assert.equal(tel.matchup.targetRiderId, null);
    assert.equal(tel.config.autoStartEnabled, false);
    assert.equal(tel.config.targetStartIso, null);

    // Nearby riders: self (highest raw W/kg) + rival 301 (moderate) + rival 302 (strongest)
    engine.setNearby([
      { athleteId: SELF_ID, fullName: 'AJ (FS)', pen: 'A', gapSec: 0, gapMeters: 0, speedKmh: 45, powerW: 400, wkg: 6.0, heartrate: 165, distanceKm: 12, isWatching: true, freshnessMs: 500 },
      { athleteId: 301, fullName: 'Rival One', pen: 'A', gapSec: -18, gapMeters: 200, speedKmh: 38, powerW: 220, wkg: 3.1, heartrate: 150, distanceKm: 12.2, freshnessMs: 500 },
      { athleteId: 302, fullName: 'Strongest Rival', pen: 'A', gapSec: -6, gapMeters: 65, speedKmh: 43, powerW: 360, wkg: 5.1, heartrate: 170, distanceKm: 12.065, freshnessMs: 500 },
    ], 'live');
    engine.recomputeLiveGap(baseMs);
    tel = engine.getTelemetry();
    assert.equal(tel.matchup.targetRiderId, 302);
    assert.equal(tel.matchup.chaserRiderId, SELF_ID);
    assert.equal(tel.config.gapSec, 6);

    // Within 8s cooldown: rival 303 slightly stronger -> stays locked on 302 (no rapid switching)
    engine.setNearby([
      { athleteId: 302, fullName: 'Strongest Rival', pen: 'A', gapSec: -8, gapMeters: 85, speedKmh: 40, powerW: 290, wkg: 4.1, heartrate: 165, distanceKm: 12.1, freshnessMs: 500 },
      { athleteId: 303, fullName: 'Approaching Rival', pen: 'A', gapSec: -3, gapMeters: 30, speedKmh: 45, powerW: 380, wkg: 5.5, heartrate: 175, distanceKm: 12.03, freshnessMs: 500 },
    ], 'live');
    engine.recomputeLiveGap(baseMs + 3000);
    assert.equal(engine.getTelemetry().matchup.targetRiderId, 302);

    // After 8s cooldown: 303 decisively stronger -> switches to 303
    engine.recomputeLiveGap(baseMs + 9000);
    assert.equal(engine.getTelemetry().matchup.targetRiderId, 303);

    // Stale / missing nearby telemetry -> clears target cleanly without reverting to yesterday's 2056448
    engine.setNearby([
      { athleteId: 303, fullName: 'Approaching Rival', pen: 'A', gapSec: 3, gapMeters: 30, speedKmh: 45, powerW: 380, wkg: 5.5, heartrate: 175, distanceKm: 12.03, isStale: true, freshnessMs: 25000 },
    ], 'live');
    engine.recomputeLiveGap(baseMs + 10000);
    tel = engine.getTelemetry();
    assert.equal(tel.matchup.targetRiderId, null);
    assert.equal(tel.config.gapSec, 0);

    // Deliberate manual override during active event -> respected
    engine.updateMatchup({ targetRiderId: 301 });
    engine.setNearby([
      { athleteId: 301, fullName: 'Rival One', pen: 'A', gapSec: -18, gapMeters: 200, speedKmh: 38, powerW: 220, wkg: 3.1, heartrate: 150, distanceKm: 12.2, freshnessMs: 500 },
      { athleteId: 303, fullName: 'Approaching Rival', pen: 'A', gapSec: -3, gapMeters: 30, speedKmh: 45, powerW: 380, wkg: 5.5, heartrate: 175, distanceKm: 12.03, freshnessMs: 500 },
    ], 'live');
    engine.recomputeLiveGap(baseMs + 20000);
    assert.equal(engine.getTelemetry().matchup.targetRiderId, 301);

    // Event ends -> pre-event configuration restored
    engine.setActiveEventContext(null);
    tel = engine.getTelemetry();
    assert.equal(engine.isIntelligentTargetingActive(), false);
    assert.equal(tel.matchup.targetRiderId, 2056448);
    assert.equal(tel.config.targetPen, 'PEN D');
    assert.equal(tel.config.autoStartEnabled, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 6N.9 Mode B: generic Chase ignores distance, pacedChaseMode preserves matchup until manual or <=5km fence release, and resets on event end', () => {
  const tmpDir = makeTempDir('chase-6n9-mode-b-');
  try {
    const engine = seedEngine(tmpDir);
    const nowMs = Date.now();

    // Generic Chase event with pacedChaseMode=false must NOT trigger fence release even at 3km remaining
    engine.setActiveEventContext(CHASE_EVENT);
    engine.setRouteProgress(47, 50);
    engine.setNearby([
      { athleteId: 302, fullName: 'Strongest Rival', pen: 'A', gapSec: -5, gapMeters: 50, speedKmh: 42, powerW: 350, wkg: 5.0, heartrate: 170, distanceKm: 47.05, freshnessMs: 500 },
    ], 'live');
    engine.recomputeLiveGap(nowMs);
    assert.equal(engine.isIntelligentTargetingActive(), false);
    assert.equal(engine.getTelemetry().matchup.targetRiderId, 2056448);
    assert.equal(engine.getTelemetry().config.pacedChaseMode, false);

    // Safeguard: fenceDropped cannot be latched when pacedChaseMode is false
    engine.updateConfig({ fenceDropped: true });
    assert.equal(engine.getTelemetry().config.fenceDropped, false);

    // Enable pacedChaseMode with 20km remaining (> 5km default) -> fence is still UP, matchup preserved
    engine.updateConfig({ pacedChaseMode: true, fenceDropRemainingKm: 5 });
    engine.setRouteProgress(30, 50);
    engine.recomputeLiveGap(nowMs + 1000);
    assert.equal(engine.getTelemetry().config.fenceDropped, false);
    assert.equal(engine.isIntelligentTargetingActive(), false);
    assert.equal(engine.getTelemetry().matchup.targetRiderId, 2056448);

    // Cross into final 5 km (remainingKm = 4.8) -> fence releases automatically, targets 302
    engine.setRouteProgress(45.2, 50);
    engine.recomputeLiveGap(nowMs + 2000);
    assert.equal(engine.getTelemetry().config.fenceDropped, true);
    assert.equal(engine.isIntelligentTargetingActive(), true);
    assert.equal(engine.getTelemetry().matchup.targetRiderId, 302);

    // Event ends -> restores pre-event state & resets fenceDropped
    engine.setActiveEventContext(null);
    assert.equal(engine.getTelemetry().config.fenceDropped, false);
    assert.equal(engine.getTelemetry().matchup.targetRiderId, 2056448);

    // Also verify one-click Fence Dropped / Go Racing button path
    engine.setActiveEventContext(CHASE_EVENT);
    engine.updateConfig({ pacedChaseMode: true, fenceDropped: true });
    engine.recomputeLiveGap(nowMs + 3000);
    assert.equal(engine.isIntelligentTargetingActive(), true);
    assert.equal(engine.getTelemetry().matchup.targetRiderId, 302);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

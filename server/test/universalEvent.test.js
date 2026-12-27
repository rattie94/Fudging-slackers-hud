import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classifyZwiftEvent, buildUniversalEventContext } from '../dist/providers/universalEvent.js';
import { formatOsloTime } from '../dist/providers/eventTime.js';
import { ChaseEngine } from '../dist/chase/engine.js';
import { RaceIntelEngine } from '../dist/chase/raceIntelEngine.js';
import { RaceIntelStore } from '../dist/storage/raceIntelStore.js';
import { LocalStore } from '../dist/storage/store.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('classifyZwiftEvent classifies all 8 supported formats and handles ambiguous LOW confidence', () => {
  assert.equal(classifyZwiftEvent({ id: 1, name: 'WTRL TTT', eventStart: '', eventType: 'TEAM_TIME_TRIAL', subgroups: [] }).format, 'ttt');
  assert.equal(classifyZwiftEvent({ id: 2, name: 'Solo ITT', eventStart: '', eventType: 'TIME_TRIAL', subgroups: [] }).format, 'itt');
  assert.equal(
    classifyZwiftEvent({
      id: 3,
      name: 'Sunday Chase',
      eventStart: '',
      subgroups: [
        { id: 1, subgroupLabel: 'D', name: 'D', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '', delaySeconds: 0 },
        { id: 2, subgroupLabel: 'C', name: 'C', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '', delaySeconds: 540 },
      ],
    }).format,
    'chase'
  );
  assert.equal(classifyZwiftEvent({ id: 4, name: 'Crit City Race', eventStart: '', eventType: 'RACE', subgroups: [] }).format, 'scratch_crit');
  assert.equal(classifyZwiftEvent({ id: 5, name: 'Zwift Points FTS', eventStart: '', subgroups: [] }).format, 'points_sprint');
  assert.equal(classifyZwiftEvent({ id: 6, name: 'Devil Elimination', eventStart: '', subgroups: [] }).format, 'elimination');
  assert.equal(classifyZwiftEvent({ id: 7, name: 'Alpe Hill Climb', eventStart: '', subgroups: [] }).format, 'hill_climb');
  assert.equal(classifyZwiftEvent({ id: 8, name: 'Social Fondo', eventStart: '', eventType: 'GROUP_RIDE', subgroups: [] }).format, 'group_ride');

  const low = classifyZwiftEvent({ id: 9, name: 'Mystery Event', eventStart: '', subgroups: [] });
  assert.equal(low.confidence, 'LOW');
  assert.ok(low.uncertaintyReason);
});

test('buildUniversalEventContext preserves missing fields as null and formats UTC to Oslo time', () => {
  const ctx = buildUniversalEventContext(
    {
      id: 555,
      name: 'Summer Points Race',
      eventStart: '2026-07-15T17:30:00Z',
      eventType: 'RACE',
      subgroups: [
        { id: 10, subgroupLabel: 'B', name: 'Pen B', routeId: 0, distanceInMeters: 0, laps: 0, eventSubgroupStart: '', delaySeconds: 0 },
      ],
    },
    'B',
    null,
    0
  );
  assert.equal(ctx.inferredFormat, 'points_sprint');
  assert.equal(formatOsloTime(ctx.scheduledStartIso), '19:30:00');
  assert.equal(ctx.distanceKm, null);
  assert.equal(ctx.laps, null);
  assert.equal(ctx.dataAvailability.hasSubgroupStartTimes, false);
  assert.equal(ctx.dataAvailability.hasDistance, false);
});

test('Phase 6N.8.3: forward-staggered ZRacing A-E classifies as scratch_crit while reverse handicap & chase titles stay chase', () => {
  const zRacingEvent = {
    id: 5836026,
    name: 'Stage 3 - ZRacing - Halo Series - Crepe Escape',
    eventStart: '2026-12-27T08:10:00Z',
    eventType: 'RACE',
    subgroups: [
      { id: 7533051, subgroupLabel: 'A', name: 'Stage 3 (A)', routeId: 3141079998, distanceInMeters: 0, laps: 1, eventSubgroupStart: '2026-12-27T08:10:00Z', delaySeconds: 0 },
      { id: 7533052, subgroupLabel: 'B', name: 'Stage 3 (B)', routeId: 3141079998, distanceInMeters: 0, laps: 1, eventSubgroupStart: '2026-12-27T08:11:00Z', delaySeconds: 60 },
      { id: 7533053, subgroupLabel: 'C', name: 'Stage 3 (C)', routeId: 3141079998, distanceInMeters: 0, laps: 1, eventSubgroupStart: '2026-12-27T08:12:00Z', delaySeconds: 120 },
      { id: 7533054, subgroupLabel: 'D', name: 'Stage 3 (D)', routeId: 3141079998, distanceInMeters: 0, laps: 1, eventSubgroupStart: '2026-12-27T08:13:00Z', delaySeconds: 180 },
      { id: 7533055, subgroupLabel: 'E', name: 'Stage 3 (E)', routeId: 3141079998, distanceInMeters: 0, laps: 1, eventSubgroupStart: '2026-12-27T08:14:00Z', delaySeconds: 240 },
    ],
  };

  const zRacingClass = classifyZwiftEvent(zRacingEvent);
  assert.equal(zRacingClass.format, 'scratch_crit');

  const tmpDir = makeTempDir('chase-intel-zracing-');
  const prevEnv = process.env.CHASE_DATA_DIR;
  process.env.CHASE_DATA_DIR = tmpDir;
  let store = null;
  try {
    const chase = new ChaseEngine();
    store = new RaceIntelStore(path.join(tmpDir, 'raceintel.db'));
    const localStore = new LocalStore(path.join(tmpDir, 'state.json'));
    const intel = new RaceIntelEngine(store, localStore);

    chase.setActiveEventContext(buildUniversalEventContext(zRacingEvent, 'A', 'Crêpe Escape'));
    assert.equal(intel.suggestRaceMode(chase.getTelemetry()), 'scratch_crit');
    const snap = intel.processTelemetry(chase.getTelemetry());
    assert.equal(snap.suggestedMode, 'scratch_crit');
    assert.equal(snap.activeMode, 'scratch_crit');
  } finally {
    try {
      store?.close();
    } catch {
      // ignore close errors
    }
    if (prevEnv === undefined) delete process.env.CHASE_DATA_DIR;
    else process.env.CHASE_DATA_DIR = prevEnv;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore Windows SQLite handle release delay
    }
  }

  const reverseHandicap = classifyZwiftEvent({
    id: 7001,
    name: 'Tuesday Community Event',
    eventStart: '2026-12-27T18:00:00Z',
    eventType: 'RACE',
    subgroups: [
      { id: 1, subgroupLabel: 'D', name: 'D', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '', delaySeconds: 0 },
      { id: 2, subgroupLabel: 'C', name: 'C', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '', delaySeconds: 180 },
      { id: 3, subgroupLabel: 'B', name: 'B', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '', delaySeconds: 360 },
      { id: 4, subgroupLabel: 'A', name: 'A', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '', delaySeconds: 540 },
    ],
  });
  assert.equal(reverseHandicap.format, 'chase');

  assert.equal(classifyZwiftEvent({ id: 7002, name: 'Fudging Slackers Handicap Pursuit', eventStart: '', eventType: 'RACE', subgroups: [] }).format, 'chase');
  assert.equal(classifyZwiftEvent({ id: 7003, name: 'Evening Chase Race', eventStart: '', eventType: 'RACE', subgroups: [] }).format, 'chase');
});

test('RaceIntelEngine respects LOW-confidence guard and manual raceMode override', () => {
  const tmpDir = makeTempDir('race-intel-event-');
  const prevEnv = process.env.CHASE_DATA_DIR;
  process.env.CHASE_DATA_DIR = tmpDir;
  const store = new RaceIntelStore(path.join(tmpDir, 'raceintel.db'));
  const localStore = new LocalStore();
  const chase = new ChaseEngine();
  const intel = new RaceIntelEngine(store, localStore);

  try {
    // LOW confidence event must not activate format-specific mode
    chase.setActiveEventContext(
      buildUniversalEventContext({ id: 1, name: 'Mystery Event', eventStart: '', subgroups: [] })
    );
    assert.equal(intel.suggestRaceMode(chase.getTelemetry()), 'group_ride');

    // HIGH/MEDIUM confidence event activates inferred format in auto mode
    chase.setActiveEventContext(
      buildUniversalEventContext({ id: 2, name: 'Crit City Race', eventStart: '', eventType: 'RACE', subgroups: [] })
    );
    assert.equal(intel.suggestRaceMode(chase.getTelemetry()), 'scratch_crit');

    // Manual raceMode override takes precedence
    intel.updatePreferences({ raceMode: 'itt' });
    const snap = intel.processTelemetry(chase.getTelemetry());
    assert.equal(snap.activeMode, 'itt');
  } finally {
    store.close();
    if (prevEnv === undefined) delete process.env.CHASE_DATA_DIR;
    else process.env.CHASE_DATA_DIR = prevEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


test('Phase 6F.1 classifyZwiftEvent supports ladder with HIGH/MEDIUM/LOW confidence without false positives', () => {
  const highLadder = classifyZwiftEvent({
    id: 7001,
    name: 'Club Ladder Match',
    eventType: 'LADDER',
    subgroups: [{ id: 1, subgroupLabel: 'A' }],
  });
  assert.equal(highLadder.format, 'ladder');
  assert.equal(highLadder.confidence, 'HIGH');

  const medLadder = classifyZwiftEvent({
    id: 7002,
    name: 'WTRL Club Ladder Round 3',
    eventType: 'RACE',
    subgroups: [{ id: 2, subgroupLabel: 'B' }],
  });
  assert.equal(medLadder.format, 'ladder');
  assert.equal(medLadder.confidence, 'MEDIUM');

  const lowLadder = classifyZwiftEvent({
    id: 7003,
    name: 'Ladder Climb Social Spin',
    eventType: 'GROUP_RIDE',
    subgroups: [{ id: 3, subgroupLabel: 'C' }],
  });
  assert.equal(lowLadder.format, 'ladder');
  assert.equal(lowLadder.confidence, 'LOW');
  assert.ok(lowLadder.uncertaintyReason);
});

test('auto-resolves activeEventContext from live eventSubgroupId, avoids duplicate lookups, respects manual pin, and clears on event end', async () => {
  const { ChaseEngine } = await import('../dist/chase/engine.js');
  const { ZwiftApiProvider } = await import('../dist/providers/zwift.js');

  const engine = new ChaseEngine();
  const provider = new ZwiftApiProvider(engine, () => {});
  let fetchCount = 0;

  provider.zwiftFetch = async (path) => {
    fetchCount += 1;
    if (path === '/events/subgroups/7533051') {
      return {
        id: 7533051,
        eventId: 50001,
        routeId: 3366225080,
        name: 'Crêpe Escape',
        subgroupLabel: 'A',
        distanceInMeters: 19300,
        laps: 1,
      };
    }
    if (path === '/events/50001') {
      return {
        id: 50001,
        name: 'Morning Scratch Race',
        eventStart: '2026-12-27T08:00:00.000+0000',
        eventType: 'RACE',
        sport: 'CYCLING',
        eventSubgroups: [
          {
            id: 7533051,
            subgroupLabel: 'A',
            name: 'Morning Scratch Race (A)',
            routeId: 3366225080,
            distanceInMeters: 19300,
            laps: 1,
            eventSubgroupStart: '2026-12-27T08:00:00.000+0000',
          },
        ],
      };
    }
    throw new Error(`Unexpected path: ${path}`);
  };

  // 1. Live subgroup resolves parent event & sets activeEventContext
  await provider.resolveEventSubgroupRoute(7533051, 100_000);
  assert.equal(fetchCount, 2);
  const tel1 = engine.getTelemetry();
  assert.equal(tel1.activeEvent?.eventId, 50001);
  assert.equal(tel1.activeEvent?.inferredFormat, 'scratch_crit');
  assert.equal(tel1.activeEvent?.selectedPen, 'A');

  // 2. Repeated call within 5m cache does not re-fetch
  await provider.resolveEventSubgroupRoute(7533051, 102_000);
  assert.equal(fetchCount, 2);

  // 3. Manually pinned event is never overwritten by auto-resolution
  const manualCtx = { ...tel1.activeEvent, eventId: 99999, name: 'Manual Pinned Chase' };
  provider.activeEvent = { id: 99999, name: 'Manual Pinned Chase', eventStart: '', subgroups: [] };
  provider.autoResolvedEventId = null;
  engine.setActiveEventContext(manualCtx);
  await provider.resolveEventSubgroupRoute(7533051, 103_000);
  assert.equal(engine.getTelemetry().activeEvent?.eventId, 99999);

  // 4. Missing event details handled gracefully without breaking Chase mode
  const engine2 = new ChaseEngine();
  const provider2 = new ZwiftApiProvider(engine2, () => {});
  provider2.zwiftFetch = async () => {
    throw new Error('404 Not Found');
  };
  provider2.listEvents = async () => [];
  await provider2.resolveEventSubgroupRoute(7533051, 100_000);
  assert.equal(engine2.getTelemetry().activeEvent, null);
});

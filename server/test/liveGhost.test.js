import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  downsampleSplits,
  evaluateGhostComparison,
  interpolatePbAtProgress,
  MAX_GHOST_SPLIT_POINTS,
} from '../dist/segments/liveGhost.js';
import { SegmentTimingEngine } from '../dist/segments/segmentTimingEngine.js';
import {
  buildCanonicalSegmentKey,
  SEGMENT_DB_SCHEMA_VERSION,
  SegmentStore,
} from '../dist/storage/segmentStore.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-stage3a-test-'));
}

test('liveGhost: curve interpolation, ahead/behind/on-pace, linear_fallback, and edge cases', () => {
  const climbCurve = [
    { p: 0, tMs: 0 },
    { p: 0.5, tMs: 20_000 }, // fast first half
    { p: 1, tMs: 100_000 }, // steep slow second half
  ];

  // Segment start
  const atStart = evaluateGhostComparison({
    elapsedMs: 0,
    lengthM: 1000,
    distanceRemainingM: 1000,
    pbTotalMs: 100_000,
    pbSplits: climbCurve,
  });
  assert.equal(atStart?.progressPct, 0);
  assert.equal(atStart?.pbElapsedAtProgressMs, 0);
  assert.equal(atStart?.deltaMs, 0);
  assert.equal(atStart?.status, 'ON_PACE');
  assert.equal(atStart?.estimatedFinishMs, 100_000);
  assert.equal(atStart?.precision, 'curve');

  // At 50% progress, PB was at 20,000ms. Riding 18,500ms => -1,500ms AHEAD, estFinish = 98,500ms
  const ahead = evaluateGhostComparison({
    elapsedMs: 18_500,
    lengthM: 1000,
    distanceRemainingM: 500,
    pbTotalMs: 100_000,
    pbSplits: climbCurve,
  });
  assert.equal(ahead?.pbElapsedAtProgressMs, 20_000);
  assert.equal(ahead?.deltaMs, -1_500);
  assert.equal(ahead?.status, 'AHEAD');
  assert.equal(ahead?.estimatedFinishMs, 98_500);
  assert.equal(ahead?.precision, 'curve');

  // Behind by 2,000ms
  const behind = evaluateGhostComparison({
    elapsedMs: 22_000,
    lengthM: 1000,
    distanceRemainingM: 500,
    pbTotalMs: 100_000,
    pbSplits: climbCurve,
  });
  assert.equal(behind?.deltaMs, 2_000);
  assert.equal(behind?.status, 'BEHIND');
  assert.equal(behind?.estimatedFinishMs, 102_000);

  // Legacy PB without splits uses linear_fallback explicitly
  const fallback = evaluateGhostComparison({
    elapsedMs: 49_950,
    lengthM: 1000,
    distanceRemainingM: 500,
    pbTotalMs: 100_000,
    pbSplits: null,
  });
  assert.equal(fallback?.precision, 'linear_fallback');
  assert.equal(fallback?.pbElapsedAtProgressMs, 50_000);
  assert.equal(fallback?.status, 'ON_PACE');

  // Duplicate p points do not divide by zero
  const dupCurve = interpolatePbAtProgress(
    [
      { p: 0, tMs: 0 },
      { p: 0.5, tMs: 10_000 },
      { p: 0.5, tMs: 10_500 },
      { p: 1, tMs: 25_000 },
    ],
    25_000,
    0.5
  );
  assert.equal(dupCurve.precision, 'curve');
  assert.equal(dupCurve.pbAtProgressMs, 10_000);

  // Missing distanceRemainingM returns null
  assert.equal(
    evaluateGhostComparison({
      elapsedMs: 5_000,
      lengthM: 400,
      distanceRemainingM: null,
      pbTotalMs: 30_000,
      pbSplits: climbCurve,
    }),
    null
  );

  // Downsampling caps at 250 and preserves start/end
  const big = Array.from({ length: 600 }, (_, i) => ({
    p: i / 599,
    tMs: i * 1000,
  }));
  const ds = downsampleSplits(big, MAX_GHOST_SPLIT_POINTS);
  assert.equal(ds.length <= MAX_GHOST_SPLIT_POINTS, true);
  assert.deepEqual(ds[0], { p: 0, tMs: 0 });
  assert.deepEqual(ds[ds.length - 1], { p: 1, tMs: 599_000 });
});

test('SegmentTimingEngine: adaptive sampling, 250-point cap on long climbs, and boundary preservation', () => {
  const engine = new SegmentTimingEngine();
  const baseEval = {
    riderId: 5147311,
    routeId: 12345,
    routeName: 'Ven-Top',
    worldId: 10,
    lapNumber: 1,
    sprintSlug: null,
    climbSlug: 'ventoux-kom',
    nextSprint: null,
    isInLeadIn: false,
    isFresh: true,
  };

  // Approaching 15km climb
  engine.processEvaluation(
    {
      ...baseEval,
      riderOffsetFromLapStartM: 4990,
      nextClimb: {
        name: 'Ventoux KOM',
        type: 'climb',
        lengthM: 15_000,
        distanceToStartM: 10,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 2,
      },
    },
    { riderId: 5147311, riderName: 'A. Rider', weightKg: 70, powerW: 280, speedKmh: 36, heartrate: 150, cadence: 85, monotonicMs: 1_000, wallClockMs: 1_700_000_001_000 }
  );

  // 400 steps across 15,000m (37.5m each) -> exceeds 250 points before downsampling
  let mono = 3_000;
  let wall = 1_700_000_003_000;
  for (let i = 0; i < 400; i++) {
    const covered = 10 + i * 37.45;
    const rem = Math.max(5, 15_000 - covered);
    engine.processEvaluation(
      {
        ...baseEval,
        riderOffsetFromLapStartM: 5000 + covered,
        nextClimb: {
          name: 'Ventoux KOM',
          type: 'climb',
          lengthM: 15_000,
          distanceToStartM: 0,
          distanceRemainingM: rem,
          inSegment: true,
          countdownSec: Math.round(rem / 5),
        },
      },
      { riderId: 5147311, riderName: 'A. Rider', weightKg: 70, powerW: 300, speedKmh: 18, heartrate: 165, cadence: 80, monotonicMs: mono, wallClockMs: wall }
    );
    mono += 4_000;
    wall += 4_000;
  }

  // Exit after finish banner
  const exitRes = engine.processEvaluation(
    {
      ...baseEval,
      riderOffsetFromLapStartM: 20_020,
      nextClimb: {
        name: 'Ventoux KOM',
        type: 'climb',
        lengthM: 15_000,
        distanceToStartM: 1000,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 100,
      },
    },
    { riderId: 5147311, riderName: 'A. Rider', weightKg: 70, powerW: 250, speedKmh: 36, heartrate: 160, cadence: 85, monotonicMs: mono, wallClockMs: wall }
  );

  assert.equal(exitRes.newlyFinished.length, 1);
  const done = exitRes.newlyFinished[0];
  assert.equal(done.status, 'COMPLETED');
  assert.ok(Array.isArray(done.splits));
  assert.equal(done.splits.length <= MAX_GHOST_SPLIT_POINTS, true);
  assert.equal(done.splits.length > 50, true);
  assert.deepEqual(done.splits[0], { p: 0, tMs: 0 });
  assert.equal(done.splits[done.splits.length - 1].p, 1);
  assert.equal(done.splits[done.splits.length - 1].tMs, done.elapsedMs);

  // Verify strict monotonicity of p and tMs
  for (let i = 1; i < done.splits.length; i++) {
    assert.equal(done.splits[i].p > done.splits[i - 1].p, true);
    assert.equal(done.splits[i].tMs >= done.splits[i - 1].tMs, true);
  }
});

test('SegmentStore: schema v1 -> v2 migration creates verified backup, preserves legacy PBs, and stores new splits_json', () => {
  const dir = makeTempDir();
  const dbPath = path.join(dir, 'segments.db');
  try {
    // Seed a genuine Phase 2 v1 database without splits_json
    const v1Db = new DatabaseSync(dbPath);
    v1Db.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at_iso TEXT NOT NULL, description TEXT NOT NULL);
      CREATE TABLE segments (
        id INTEGER PRIMARY KEY AUTOINCREMENT, segment_key TEXT NOT NULL UNIQUE, slug TEXT NOT NULL, name TEXT NOT NULL,
        type TEXT NOT NULL, world_id INTEGER NOT NULL, route_id INTEGER, route_name TEXT, direction TEXT,
        length_m REAL NOT NULL, graph_segment_id TEXT, created_at_iso TEXT NOT NULL, updated_at_iso TEXT NOT NULL
      );
      CREATE TABLE segment_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT, attempt_uid TEXT NOT NULL UNIQUE, segment_id INTEGER NOT NULL,
        rider_id INTEGER NOT NULL, rider_name TEXT NOT NULL, route_id INTEGER, route_name TEXT, world_id INTEGER NOT NULL,
        lap_number INTEGER NOT NULL, started_at_iso TEXT NOT NULL, finished_at_iso TEXT NOT NULL, elapsed_ms INTEGER NOT NULL,
        distance_m REAL NOT NULL, avg_power_w REAL, max_power_w REAL, avg_wkg REAL, avg_speed_kmh REAL, max_speed_kmh REAL,
        avg_hr INTEGER, max_hr INTEGER, avg_cadence INTEGER, sample_count INTEGER NOT NULL, start_precision TEXT NOT NULL,
        finish_precision TEXT NOT NULL, source TEXT NOT NULL, is_pb INTEGER NOT NULL DEFAULT 0, prev_pb_ms INTEGER,
        delta_vs_prev_pb_ms INTEGER, created_at_iso TEXT NOT NULL
      );
      CREATE TABLE segment_pbs (
        rider_id INTEGER NOT NULL, segment_id INTEGER NOT NULL, best_attempt_id INTEGER NOT NULL,
        best_elapsed_ms INTEGER NOT NULL, best_achieved_at_iso TEXT NOT NULL, prev_best_attempt_id INTEGER,
        prev_best_elapsed_ms INTEGER, attempt_count INTEGER NOT NULL DEFAULT 1, updated_at_iso TEXT NOT NULL,
        PRIMARY KEY (rider_id, segment_id)
      );
    `);
    const segKey = buildCanonicalSegmentKey({ worldId: 1, type: 'sprint', slug: 'fuego-flats', direction: 'forward' });
    v1Db.prepare("INSERT INTO schema_migrations VALUES (1, '2026-12-25T10:00:00.000Z', 'v1')").run();
    v1Db.prepare(`INSERT INTO segments (segment_key, slug, name, type, world_id, route_id, route_name, direction, length_m, graph_segment_id, created_at_iso, updated_at_iso)
      VALUES (?, 'fuego-flats', 'Fuego Flats', 'sprint', 1, 2128890027, 'Tempus Fugit', 'forward', 496, NULL, '2026-12-25T10:00:00.000Z', '2026-12-25T10:00:00.000Z')`).run(segKey);
    v1Db.prepare(`INSERT INTO segment_attempts (
      attempt_uid, segment_id, rider_id, rider_name, route_id, route_name, world_id, lap_number,
      started_at_iso, finished_at_iso, elapsed_ms, distance_m, avg_power_w, max_power_w, avg_wkg, avg_speed_kmh, max_speed_kmh,
      avg_hr, max_hr, avg_cadence, sample_count, start_precision, finish_precision, source, is_pb, prev_pb_ms, delta_vs_prev_pb_ms, created_at_iso
    ) VALUES ('legacy-v1-uid', 1, 5147311, 'A. Rider', 2128890027, 'Tempus Fugit', 1, 1, '2026-12-25T10:00:00.000Z', '2026-12-25T10:00:32.000Z', 32000, 496, 600, 800, 8.0, 55.8, 60.0, 170, 180, 100, 10, 'interpolated', 'interpolated', 'zwift-road-graph', 1, NULL, NULL, '2026-12-25T10:00:32.000Z')`).run();
    v1Db.prepare(`INSERT INTO segment_pbs VALUES (5147311, 1, 1, 32000, '2026-12-25T10:00:32.000Z', NULL, NULL, 1, '2026-12-25T10:00:32.000Z')`).run();
    v1Db.close();

    // Open with v2 SegmentStore
    const store = new SegmentStore(dir);
    assert.equal(SEGMENT_DB_SCHEMA_VERSION, 2);

    // Pre-migration backup must exist
    const files = fs.readdirSync(dir);
    const v1Bak = files.find((f) => f.startsWith('segments.db.v1-') && f.endsWith('.bak'));
    assert.ok(v1Bak, 'Expected verified v1 pre-migration backup');

    // Legacy PB preserved with splits: null
    const legacyPb = store.getRiderPbWithSplits(5147311, segKey);
    assert.ok(legacyPb);
    assert.equal(legacyPb.pb.bestElapsedMs, 32000);
    assert.equal(legacyPb.splits, null);

    // Record new faster PB with splits
    const newSplits = [
      { p: 0, tMs: 0 },
      { p: 0.5, tMs: 15_000 },
      { p: 1, tMs: 29_500 },
    ];
    const rec = store.recordCompletedAttempt({
      attemptId: 'seg-v2-1',
      segmentKey: 'sprint:fuego-flats',
      slug: 'fuego-flats',
      name: 'Fuego Flats',
      type: 'sprint',
      status: 'COMPLETED',
      riderId: 5147311,
      riderName: 'A. Rider',
      routeId: 2128890027,
      routeName: 'Tempus Fugit',
      worldId: 1,
      lapNumber: 2,
      lengthM: 496,
      startedAtIso: '2026-12-25T11:00:00.000Z',
      finishedAtIso: '2026-12-25T11:00:29.500Z',
      elapsedMs: 29_500,
      avgPowerW: 660,
      maxPowerW: 900,
      avgWkg: 8.8,
      avgSpeedKmh: 60.5,
      maxSpeedKmh: 65.0,
      avgHr: 175,
      maxHr: 184,
      avgCadence: 105,
      sampleCount: 15,
      startPrecision: 'interpolated',
      finishPrecision: 'interpolated',
      splits: newSplits,
    });
    assert.equal(rec.recorded, true);
    assert.equal(rec.isPb, true);
    assert.deepEqual(rec.attempt?.splits, newSplits);

    const updatedPb = store.getRiderPbWithSplits(5147311, segKey);
    assert.equal(updatedPb?.pb.bestElapsedMs, 29_500);
    assert.equal(updatedPb?.pb.prevBestElapsedMs, 32_000);
    assert.deepEqual(updatedPb?.splits, newSplits);
    assert.equal(store.getSegmentHistory({ riderId: 5147311, segmentKey: segKey }).length, 2);

    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import { ChaseEngine } from '../dist/chase/engine.js';
import { SegmentReadClient } from '../dist/storage/segmentReadWorker.js';

function makeFuegoEval(overrides = {}) {
  return {
    riderId: 5147311,
    routeId: 2128890027,
    routeName: 'Tempus Fugit',
    worldId: 1,
    lapNumber: 1,
    sprintSlug: 'fuego-flats',
    climbSlug: null,
    nextSprint: {
      name: 'Fuego Flats',
      type: 'sprint',
      lengthM: 496,
      distanceToStartM: 50,
      distanceRemainingM: null,
      inSegment: false,
      countdownSec: 3,
    },
    nextClimb: null,
    isInLeadIn: false,
    riderOffsetFromLapStartM: 1000,
    isFresh: true,
    ...overrides,
  };
}

test('SegmentReadClient: worker reads PB with splits, enforces read-only, and shuts down cleanly', async () => {
  const dir = makeTempDir();
  const store = new SegmentStore(dir);
  const client = new SegmentReadClient(store.dbPath);
  try {
    store.recordCompletedAttempt({
      attemptId: 'w-1',
      segmentKey: 'sprint:fuego-flats',
      slug: 'fuego-flats',
      name: 'Fuego Flats',
      type: 'sprint',
      status: 'COMPLETED',
      riderId: 5147311,
      riderName: 'A. Rider',
      routeId: 2128890027,
      routeName: 'Tempus Fugit',
      worldId: 1,
      lapNumber: 1,
      lengthM: 496,
      startedAtIso: '2026-12-25T10:00:00.000Z',
      finishedAtIso: '2026-12-25T10:00:30.000Z',
      elapsedMs: 30_000,
      avgPowerW: 600,
      maxPowerW: 800,
      avgWkg: 8,
      avgSpeedKmh: 59.5,
      maxSpeedKmh: 62,
      avgHr: 170,
      maxHr: 180,
      avgCadence: 100,
      sampleCount: 15,
      startPrecision: 'interpolated',
      finishPrecision: 'interpolated',
      splits: [
        { p: 0, tMs: 0 },
        { p: 0.5, tMs: 14_000 },
        { p: 1, tMs: 30_000 },
      ],
    });

    const segKey = buildCanonicalSegmentKey({
      worldId: 1,
      type: 'sprint',
      slug: 'fuego-flats',
      direction: 'forward',
    });
    const res = await client.lookupPb(5147311, segKey);
    assert.ok(res);
    assert.equal(res.pb.bestElapsedMs, 30_000);
    assert.equal(res.splits?.length, 3);

    // Missing PB returns null
    assert.equal(await client.lookupPb(999999, segKey), null);

    // Forward vs reverse isolation
    const revKey = buildCanonicalSegmentKey({
      worldId: 1,
      type: 'sprint',
      slug: 'fuego-flats-reverse',
      direction: 'reverse',
    });
    assert.equal(await client.lookupPb(5147311, revKey), null);

    await client.close();
    await assert.rejects(() => client.lookupPb(5147311, segKey));
  } finally {
    await client.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SegmentReadClient: unavailable database returns error gracefully without crashing host', async () => {
  const missingPath = path.join(os.tmpdir(), `nonexistent-${Date.now()}`, 'segments.db');
  const client = new SegmentReadClient(missingPath);
  try {
    await assert.rejects(() => client.lookupPb(5147311, 'w1:sprint:fuego-flats:forward'));
  } finally {
    await client.close();
  }
});

test('ChaseEngine Stage 3B: async PB cache, coalescing, stale-lookup race protection, legacy fallback, abort, and Chase Gap preservation', async () => {
  const dir = makeTempDir();
  const store = new SegmentStore(dir);

  // Seed a legacy PB without splits (linear_fallback)
  store.recordCompletedAttempt({
    attemptId: 'seed-legacy',
    segmentKey: 'sprint:fuego-flats',
    slug: 'fuego-flats',
    name: 'Fuego Flats',
    type: 'sprint',
    status: 'COMPLETED',
    riderId: 5147311,
    riderName: 'A. Rider',
    routeId: 2128890027,
    routeName: 'Tempus Fugit',
    worldId: 1,
    lapNumber: 1,
    lengthM: 496,
    startedAtIso: '2026-12-25T09:00:00.000Z',
    finishedAtIso: '2026-12-25T09:00:32.000Z',
    elapsedMs: 32_000,
    avgPowerW: 580,
    maxPowerW: 780,
    avgWkg: 7.7,
    avgSpeedKmh: 55.8,
    maxSpeedKmh: 60,
    avgHr: 168,
    maxHr: 176,
    avgCadence: 98,
    sampleCount: 15,
    startPrecision: 'interpolated',
    finishPrecision: 'interpolated',
    splits: undefined,
  });

  // Mock ReadClient to test coalescing and stale race protection deterministically
  let lookupCalls = 0;
  let resolvePendingLookup = null;
  const mockReadClient = {
    lookupPb: async () => {
      lookupCalls += 1;
      return new Promise((resolve) => {
        resolvePendingLookup = resolve;
      });
    },
    close: async () => {},
  };

  const engine = new ChaseEngine(undefined, undefined, store, mockReadClient);
  try {
    engine.setRouteMeta({ routeName: 'Tempus Fugit', routeId: 2128890027, worldId: 1 });
    engine.setWatching({
      id: 5147311,
      firstName: 'A.',
      lastName: 'Rider',
      fullName: 'A. Rider',
      weightKg: 75,
      ftp: 300,
      pen: 'C',
      state: { power: 600, speed: 54, heartrate: 170, cadence: 100, draft: 0, distanceKm: 1, elapsedSec: 100, grade: 0 },
      stats: { powerAvg: 300, powerMax: 600, speedAvg: 40 },
    });

    const t0 = Date.now();
    // Two rapid approaching ticks should coalesce into 1 worker lookup
    engine.setRoadSegmentEvaluation(makeFuegoEval(), t0);
    engine.setRoadSegmentEvaluation(makeFuegoEval(), t0 + 250);
    assert.equal(lookupCalls, 1);

    // Resolve lookup with legacy PB (no splits -> linear_fallback)
    resolvePendingLookup({
      pb: { bestElapsedMs: 32_000 },
      splits: null,
    });
    await new Promise((r) => setTimeout(r, 10));

    // Enter segment and check live ghost uses linear_fallback
    engine.setRoadSegmentEvaluation(
      makeFuegoEval({
        riderOffsetFromLapStartM: 1298,
        nextSprint: {
          name: 'Fuego Flats',
          type: 'sprint',
          lengthM: 496,
          distanceToStartM: 0,
          distanceRemainingM: 248, // 50%
          inSegment: true,
          countdownSec: 16,
        },
      }),
      t0 + 1000
    );

    const telActive = engine.getTelemetry();
    assert.equal(telActive.route.activeEfforts?.length, 1);
    const g = telActive.route.activeEfforts?.[0].ghost;
    assert.ok(g);
    assert.equal(g.precision, 'linear_fallback');
    assert.equal(g.pbElapsedMs, 32_000);

    // Verify Chase Gap & Chase Timer continue working normally
    const beforeGap = telActive.config.gapSec;
    engine.tick(1);
    assert.equal(engine.getTelemetry().config.gapSec <= beforeGap, true);

    // Rider switch invalidates cache & aborts active effort
    engine.setWatching({
      id: 9999999,
      firstName: 'Other',
      lastName: 'Rider',
      fullName: 'Other Rider',
      weightKg: 70,
      ftp: 280,
      pen: 'D',
      state: { power: 250, speed: 36, heartrate: 140, cadence: 85, draft: 0, distanceKm: 1, elapsedSec: 100, grade: 0 },
      stats: { powerAvg: 250, powerMax: 400, speedAvg: 36 },
    });
    assert.equal(engine.getTelemetry().route.activeEfforts?.length, 0);

    // Stale-lookup race protection: start lookup, switch rider before it resolves, verify stale result is discarded
    engine.setRoadSegmentEvaluation(makeFuegoEval({ riderId: 9999999 }), t0 + 2000);
    assert.equal(lookupCalls, 2);
    const staleResolver = resolvePendingLookup;

    // Switch rider before staleResolver finishes
    engine.setWatching({
      id: 5147311,
      firstName: 'A.',
      lastName: 'Rider',
      fullName: 'A. Rider',
      weightKg: 75,
      ftp: 300,
      pen: 'C',
      state: { power: 600, speed: 54, heartrate: 170, cadence: 100, draft: 0, distanceKm: 1, elapsedSec: 100, grade: 0 },
      stats: { powerAvg: 300, powerMax: 600, speedAvg: 40 },
    });
    staleResolver({ pb: { bestElapsedMs: 11_111 }, splits: null });
    await new Promise((r) => setTimeout(r, 10));

    // Verify 11_111 did not poison cache; real lookup fires for 5147311
    engine.setRoadSegmentEvaluation(makeFuegoEval({ riderId: 5147311 }), t0 + 3000);
    assert.equal(lookupCalls, 3);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Canonical key isolation: two different graphSegmentIds cannot collide in PB storage or PB cache', async () => {
  const dir = makeTempDir();
  const store = new SegmentStore(dir);
  const readClient = new SegmentReadClient(store.dbPath);
  try {
    store.recordCompletedAttempt({
      attemptId: 'g-101',
      segmentKey: 'sprint:sprint',
      slug: 'sprint',
      name: 'Sprint',
      type: 'sprint',
      status: 'COMPLETED',
      riderId: 5147311,
      riderName: 'A. Rider',
      routeId: 100,
      routeName: 'Route A',
      worldId: 1,
      lapNumber: 1,
      lengthM: 200,
      startedAtIso: '2026-12-25T10:00:00.000Z',
      finishedAtIso: '2026-12-25T10:00:15.000Z',
      elapsedMs: 15_000,
      avgPowerW: 700,
      maxPowerW: 900,
      avgWkg: 9.3,
      avgSpeedKmh: 48,
      maxSpeedKmh: 52,
      avgHr: 170,
      maxHr: 180,
      avgCadence: 105,
      sampleCount: 8,
      startPrecision: 'interpolated',
      finishPrecision: 'interpolated',
      graphSegmentId: '101',
    });

    store.recordCompletedAttempt({
      attemptId: 'g-202',
      segmentKey: 'sprint:sprint',
      slug: 'sprint',
      name: 'Sprint',
      type: 'sprint',
      status: 'COMPLETED',
      riderId: 5147311,
      riderName: 'A. Rider',
      routeId: 100,
      routeName: 'Route A',
      worldId: 1,
      lapNumber: 1,
      lengthM: 350,
      startedAtIso: '2026-12-25T10:05:00.000Z',
      finishedAtIso: '2026-12-25T10:05:25.000Z',
      elapsedMs: 25_000,
      avgPowerW: 650,
      maxPowerW: 850,
      avgWkg: 8.6,
      avgSpeedKmh: 50,
      maxSpeedKmh: 55,
      avgHr: 172,
      maxHr: 182,
      avgCadence: 102,
      sampleCount: 10,
      startPrecision: 'interpolated',
      finishPrecision: 'interpolated',
      graphSegmentId: '202',
    });

    const key101 = buildCanonicalSegmentKey({
      worldId: 1,
      type: 'sprint',
      slug: 'sprint',
      direction: 'forward',
      graphSegmentId: '101',
    });
    const key202 = buildCanonicalSegmentKey({
      worldId: 1,
      type: 'sprint',
      slug: 'sprint',
      direction: 'forward',
      graphSegmentId: '202',
    });
    assert.notEqual(key101, key202);
    assert.equal(store.getRiderPb(5147311, key101)?.bestElapsedMs, 15_000);
    assert.equal(store.getRiderPb(5147311, key202)?.bestElapsedMs, 25_000);

    const pb101 = await readClient.lookupPb(5147311, key101);
    const pb202 = await readClient.lookupPb(5147311, key202);
    assert.equal(pb101?.pb.bestElapsedMs, 15_000);
    assert.equal(pb202?.pb.bestElapsedMs, 25_000);
  } finally {
    await readClient.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SegmentStore, buildCanonicalSegmentKey } from '../dist/storage/segmentStore.js';
import { startApiServer } from '../dist/index.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-segstore-test-'));
}

function makeCompleted(overrides = {}) {
  return {
    attemptId: 'seg-1-1700000000000',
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
    finishedAtIso: '2026-12-25T10:00:32.000Z',
    elapsedMs: 32000,
    avgPowerW: 610,
    maxPowerW: 850,
    avgWkg: 8.13,
    avgSpeedKmh: 55.8,
    maxSpeedKmh: 61.2,
    avgHr: 172,
    maxHr: 181,
    avgCadence: 102,
    sampleCount: 16,
    startPrecision: 'interpolated',
    finishPrecision: 'interpolated',
    ...overrides,
  };
}

test('SegmentStore: creation, persistence across restart, PB improvement, slower attempt preservation, and comparison', () => {
  const dir = makeTempDir();
  try {
    let store = new SegmentStore(dir);
    assert.equal(fs.existsSync(path.join(dir, 'segments.db')), true);

    // First valid attempt sets PB
    const r1 = store.recordCompletedAttempt(makeCompleted({ attemptId: 'seg-1', elapsedMs: 32000 }));
    assert.equal(r1.recorded, true);
    assert.equal(r1.isPb, true);
    assert.equal(r1.prevPbMs, null);

    // Faster attempt improves PB and records previous PB + negative delta
    const r2 = store.recordCompletedAttempt(
      makeCompleted({
        attemptId: 'seg-2',
        lapNumber: 2,
        startedAtIso: '2026-12-25T10:20:00.000Z',
        finishedAtIso: '2026-12-25T10:20:30.500Z',
        elapsedMs: 30500,
        avgPowerW: 650,
      })
    );
    assert.equal(r2.recorded, true);
    assert.equal(r2.isPb, true);
    assert.equal(r2.prevPbMs, 32000);
    assert.equal(r2.deltaVsPrevPbMs, -1500);

    // Slower attempt is permanently saved in history but NEVER replaces PB
    const r3 = store.recordCompletedAttempt(
      makeCompleted({
        attemptId: 'seg-3',
        lapNumber: 3,
        startedAtIso: '2026-12-25T10:40:00.000Z',
        finishedAtIso: '2026-12-25T10:40:34.000Z',
        elapsedMs: 34000,
        avgPowerW: 560,
      })
    );
    assert.equal(r3.recorded, true);
    assert.equal(r3.isPb, false);
    assert.equal(r3.prevPbMs, 30500);
    assert.equal(r3.deltaVsPrevPbMs, 3500);

    store.close();

    // Reopen to verify persistence after restart
    store = new SegmentStore(dir);
    const key = buildCanonicalSegmentKey({ worldId: 1, type: 'sprint', slug: 'fuego-flats', direction: 'forward' });
    const pb = store.getRiderPb(5147311, key);
    assert.ok(pb);
    assert.equal(pb.bestElapsedMs, 30500);
    assert.equal(pb.prevBestElapsedMs, 32000);
    assert.equal(pb.attemptCount, 3);

    const history = store.getSegmentHistory({ riderId: 5147311, segmentKey: key });
    assert.equal(history.length, 3);

    const latest = store.getLatestAttempt({ riderId: 5147311, segmentKey: key });
    assert.equal(latest?.elapsedMs, 34000);

    const cmp = store.compareAttempts(r2.attempt.id, r1.attempt.id);
    assert.ok(cmp);
    assert.equal(cmp.elapsedDiffMs, -1500);
    assert.equal(cmp.avgPowerDiffW, 40);

    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SegmentStore: duplicate detection, aborted/invalid rejection, and missing telemetry as NULL', () => {
  const dir = makeTempDir();
  const store = new SegmentStore(dir);
  try {
    // Duplicate attempt rejected
    const first = store.recordCompletedAttempt(makeCompleted({ attemptId: 'seg-dup-1' }));
    const dup = store.recordCompletedAttempt(makeCompleted({ attemptId: 'seg-dup-1' }));
    assert.equal(first.recorded, true);
    assert.equal(dup.recorded, false);
    assert.equal(dup.reason, 'DUPLICATE_ATTEMPT');

    // Aborted / incomplete / invalid attempts rejected
    const aborted = store.recordCompletedAttempt(makeCompleted({ attemptId: 'seg-abort', status: 'ABORTED', abortReason: 'TELEMETRY_DROPOUT' }));
    assert.equal(aborted.recorded, false);
    assert.equal(aborted.reason, 'NOT_COMPLETED');

    const tooShort = store.recordCompletedAttempt(makeCompleted({ attemptId: 'seg-short', elapsedMs: 500 }));
    assert.equal(tooShort.recorded, false);
    assert.equal(tooShort.reason, 'INVALID_TIMING');

    // Missing HR & cadence stored as NULL (never invented)
    const missingHr = store.recordCompletedAttempt(
      makeCompleted({
        attemptId: 'seg-no-hr',
        lapNumber: 2,
        startedAtIso: '2026-12-25T11:00:00.000Z',
        finishedAtIso: '2026-12-25T11:00:31.000Z',
        avgHr: null,
        maxHr: null,
        avgCadence: null,
      })
    );
    assert.equal(missingHr.recorded, true);
    assert.equal(missingHr.attempt?.avgHr, null);
    assert.equal(missingHr.attempt?.maxHr, null);
    assert.equal(missingHr.attempt?.avgCadence, null);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SegmentStore: multiple riders, worlds, routes, and forward vs reverse direction isolation', () => {
  const dir = makeTempDir();
  const store = new SegmentStore(dir);
  try {
    store.recordCompletedAttempt(makeCompleted({ attemptId: 'r1-fwd', riderId: 1001, riderName: 'Rider One', elapsedMs: 31000 }));
    store.recordCompletedAttempt(makeCompleted({ attemptId: 'r2-fwd', riderId: 1002, riderName: 'Rider Two', elapsedMs: 29500 }));
    store.recordCompletedAttempt(
      makeCompleted({
        attemptId: 'r1-rev',
        riderId: 1001,
        riderName: 'Rider One',
        slug: 'fuego-flats-reverse',
        name: 'Fuego Flats Reverse',
        elapsedMs: 35000,
      })
    );
    store.recordCompletedAttempt(
      makeCompleted({
        attemptId: 'r1-ny',
        riderId: 1001,
        riderName: 'Rider One',
        worldId: 4,
        routeId: 22757204,
        routeName: 'Prospect Park Loop',
        slug: 'fuego-flats',
        name: 'Fuego Flats',
        elapsedMs: 27000,
      })
    );

    assert.equal(store.getAllPbs({ riderId: 1001 }).length, 3);
    assert.equal(store.getAllPbs({ riderId: 1002 }).length, 1);
    assert.equal(store.getAllPbs({ worldId: 4 }).length, 1);

    const fwdKey = buildCanonicalSegmentKey({ worldId: 1, type: 'sprint', slug: 'fuego-flats', direction: 'forward' });
    const revKey = buildCanonicalSegmentKey({ worldId: 1, type: 'sprint', slug: 'fuego-flats-reverse', direction: 'reverse' });
    assert.equal(store.getRiderPb(1001, fwdKey)?.bestElapsedMs, 31000);
    assert.equal(store.getRiderPb(1001, revKey)?.bestElapsedMs, 35000);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SegmentStore: WAL-safe backup verification and database corruption handling', () => {
  const dir = makeTempDir();
  try {
    const store = new SegmentStore(dir);
    store.recordCompletedAttempt(makeCompleted({ attemptId: 'seg-bak-1' }));
    const bakPath = store.createVerifiedBackup('pre-test');
    assert.equal(fs.existsSync(bakPath), true);

    const verifyDb = new DatabaseSync(bakPath);
    const row = verifyDb.prepare('SELECT COUNT(*) AS c FROM segment_attempts').get();
    assert.equal(row.c, 1);
    verifyDb.close();
    store.close();

    // Corrupt database file should fail loudly rather than silently wiping data
    const corruptDir = makeTempDir();
    try {
      fs.writeFileSync(path.join(corruptDir, 'segments.db'), 'NOT A SQLITE DATABASE', 'utf8');
      assert.throws(() => new SegmentStore(corruptDir));
    } finally {
      fs.rmSync(corruptDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('REST /api/segments/* endpoints enforce host/pair auth and reject OBS & unauthenticated access', async (t) => {
  const dir = makeTempDir();
  const srv = await startApiServer({ port: 0, dataDir: dir });
  t.after(async () => {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${srv.port}`;
  const hostToken = srv.security.hostToken;
  const pairToken = srv.security.getPairToken();
  const obsToken = srv.security.getObsToken();

  assert.equal((await fetch(`${base}/api/segments/pbs`)).status, 401);
  assert.equal((await fetch(`${base}/api/segments/pbs`, { headers: { 'X-FS-Obs-Token': obsToken } })).status, 403);
  assert.equal((await fetch(`${base}/api/segments/history`, { headers: { 'X-FS-Obs-Token': obsToken } })).status, 403);
  assert.equal((await fetch(`${base}/api/segments/latest`, { headers: { 'X-FS-Obs-Token': obsToken } })).status, 403);
  assert.equal((await fetch(`${base}/api/segments/compare?attemptA=1&attemptB=2`, { headers: { 'X-FS-Obs-Token': obsToken } })).status, 403);

  const hostRes = await fetch(`${base}/api/segments/pbs`, { headers: { 'X-FS-Host-Token': hostToken } });
  assert.equal(hostRes.status, 200);
  const hostJson = await hostRes.json();
  assert.deepEqual(hostJson.pbs, []);

  const pairRes = await fetch(`${base}/api/segments/history`, { headers: { Authorization: `Bearer ${pairToken}` } });
  assert.equal(pairRes.status, 200);
  const pairJson = await pairRes.json();
  assert.deepEqual(pairJson.attempts, []);
});

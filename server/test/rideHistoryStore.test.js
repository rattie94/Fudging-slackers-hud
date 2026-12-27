import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RideHistoryStore, exportRideHistoryCsv } from '../dist/storage/rideHistoryStore.js';

function makeSummary(idSuffix, overrides = {}) {
  return {
    id: `ride-1001-${idSuffix}`,
    rideKey: `1001-${idSuffix}`,
    riderId: 1001,
    riderName: 'AJ',
    routeName: 'Tempus Fugit',
    worldName: 'Watopia',
    startedAtMs: 1_700_000_000_000 + idSuffix,
    endedAtMs: 1_700_001_200_000 + idSuffix,
    completionReason: 'manual',
    activeDurationSec: 1200,
    distanceKm: 12.5,
    elevationGainM: 80,
    avgPowerW: 250,
    normalizedPowerW: 255,
    intensityFactor: 1.02,
    tss: 35,
    totalKj: 300,
    avgHrBpm: 152,
    maxHrBpm: 171,
    avgWkg: 3.33,
    peak5sW: 540,
    peak15sW: 480,
    peak1mW: 360,
    peak5mW: 290,
    peak20mW: 255,
    efficiencyFactor: 1.68,
    decouplingPct: 2.4,
    firstHalfEfficiency: 1.7,
    secondHalfEfficiency: 1.66,
    steadyStateQuality: 'GOOD',
    wPrimeMinPct: 68.5,
    wPrimeMaxJ: 20000,
    draftSavedKj: 14.2,
    draftAvgWatts: 42,
    zones: null,
    laps: [],
    ftpW: 250,
    weightKg: 75,
    ...overrides,
  };
}

test('6H.6 RideHistoryStore: SQLite persistence, isolation, deduplication, sorting, restart recovery, and delete', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-ride-history-'));
  try {
    // Seed unrelated user files to prove preservation/isolation
    const statePath = path.join(tmpDir, 'state.json');
    fs.writeFileSync(statePath, JSON.stringify({ profiles: ['Default'] }));

    const store = new RideHistoryStore(tmpDir);
    assert.equal(store.getSchemaVersion(), 2);
    assert.ok(fs.existsSync(path.join(tmpDir, 'ride-metrics-history.db')));

    const r1 = makeSummary(1000, { distanceKm: 10.0, tss: 25, normalizedPowerW: 220, activeDurationSec: 900 });
    const r2 = makeSummary(2000, { distanceKm: 25.0, tss: 65, normalizedPowerW: 270, activeDurationSec: 1800 });

    const res1 = store.saveSummary(r1);
    assert.equal(res1.deduplicated, false);
    const res1Dup = store.saveSummary(r1);
    assert.equal(res1Dup.deduplicated, true);
    store.saveSummary(r2);

    // Sorting checks
    assert.equal(store.listSummaries({ sortBy: 'date', sortDir: 'desc' })[0].id, r2.id);
    assert.equal(store.listSummaries({ sortBy: 'distance', sortDir: 'asc' })[0].id, r1.id);
    assert.equal(store.listSummaries({ sortBy: 'tss', sortDir: 'desc' })[0].id, r2.id);
    assert.equal(store.listSummaries({ sortBy: 'np', sortDir: 'asc' })[0].id, r1.id);
    assert.equal(store.listSummaries({ sortBy: 'duration', sortDir: 'desc' })[0].id, r2.id);

    // Simulate restart
    store.close();
    const reopened = new RideHistoryStore(tmpDir);
    assert.equal(reopened.listSummaries().length, 2);

    // Delete one ride without affecting others
    assert.equal(reopened.deleteSummary(r1.id), true);
    const remaining = reopened.listSummaries();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, r2.id);

    // CSV export
    const csv = exportRideHistoryCsv(remaining);
    assert.ok(csv.includes('Ride ID,Date (UTC)'));
    assert.ok(csv.includes(r2.id));

    // Existing state.json untouched
    assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).profiles[0], 'Default');
    reopened.close();
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});

test('6H.6A Saving ride 501 never silently removes ride 1; retention requires explicit confirmation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-ride-ret-'));
  try {
    const store = new RideHistoryStore(tmpDir);
    assert.equal(store.getSchemaVersion(), 2);

    // Save 501 rides
    for (let i = 1; i <= 501; i += 1) {
      store.saveSummary(makeSummary(i * 1000, { routeName: `Route ${i}` }));
    }
    const all501 = store.listSummaries({ sortBy: 'date', sortDir: 'asc', limit: 1000 });
    assert.equal(all501.length, 501);
    assert.equal(all501[0].id, 'ride-1001-1000'); // Ride 1 preserved!

    // Setting retention limit to 500 does NOT delete ride 1 automatically
    const warn = store.setRetentionLimit(500);
    assert.equal(warn.totalRides, 501);
    assert.equal(warn.exceedsLimit, true);
    assert.equal(warn.excessCount, 1);
    assert.equal(warn.candidatesForRemoval[0].id, 'ride-1001-1000');
    assert.equal(store.listSummaries({ limit: 1000 }).length, 501);

    // Unconfirmed prune throws and preserves all 501 rides
    assert.throws(() => store.pruneExcessRides(false));
    assert.equal(store.listSummaries({ limit: 1000 }).length, 501);

    // Explicit confirmation removes only excess oldest ride (ride 1)
    const pruned = store.pruneExcessRides(true);
    assert.equal(pruned.deletedCount, 1);
    assert.equal(pruned.retentionStatus.totalRides, 500);
    assert.equal(store.getSummary('ride-1001-1000'), null);
    assert.ok(store.getSummary('ride-1001-2000'));
    assert.ok(store.getSummary('ride-1001-501000'));

    store.close();
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch {}
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { FsNearbyRider } from '../src/types';
import {
  computePelotonRowLayoutMetrics,
  PELOTON_ROW_HEIGHT_PX,
  sliceNearbyWindow,
  splitPelotonRadarOrder,
} from '../src/utils/nearbyOrder.ts';
import {
  applyPelotonPreset,
  buildOrderedPelotonRows,
  DEFAULT_PELOTON_WINDOW_SETTINGS,
  getPelotonSettingsStorageKey,
  movePelotonColumn,
  resolveActiveColumns,
  sanitizePelotonWindowSettings,
} from '../src/utils/pelotonStripConfig.ts';

function makeRider(
  id: number,
  gapMeters: number,
  isWatching = false,
  overrides: Partial<FsNearbyRider> = {}
): FsNearbyRider {
  return {
    athleteId: id,
    fullName: `Rider ${id}`,
    pen: 'C',
    gapSec: Math.round(-gapMeters / 10),
    gapMeters,
    speedKmh: 38,
    powerW: 250,
    wkg: 3.3,
    heartrate: 145,
    distanceKm: 10,
    isWatching,
    ...overrides,
  };
}

test('both windows preserve the same incoming server order despite small gap fluctuations', () => {
  const incoming = [
    makeRider(11, 8),
    makeRider(12, 10),
    makeRider(1, 0, true),
    makeRider(21, -11),
    makeRider(22, -9),
  ];

  const nearbyOut = sliceNearbyWindow(incoming, 1, 6, 6);
  const radarOut = splitPelotonRadarOrder(incoming, 1, 10.5);

  assert.deepEqual(nearbyOut.map((r) => r.athleteId), [11, 12, 1, 21, 22]);
  assert.deepEqual(radarOut.ahead.map((e) => e.rider.athleteId), [12, 11]);
  assert.deepEqual(radarOut.behind.map((e) => e.rider.athleteId), [21, 22]);
});

test('a genuine server-side order change is reflected immediately by both windows', () => {
  const updated = [
    makeRider(12, 14),
    makeRider(11, 6),
    makeRider(1, 0, true),
    makeRider(22, -7),
    makeRider(21, -15),
  ];

  const nearbyOut = sliceNearbyWindow(updated, 1, 6, 6);
  const radarOut = splitPelotonRadarOrder(updated, 1, 10.5);

  assert.deepEqual(nearbyOut.map((r) => r.athleteId), [12, 11, 1, 22, 21]);
  assert.deepEqual(radarOut.ahead.map((e) => e.rider.athleteId), [11, 12]);
  assert.deepEqual(radarOut.behind.map((e) => e.rider.athleteId), [22, 21]);
});

test('ahead/behind slicing around watched rider preserves slot limits', () => {
  const ahead = Array.from({ length: 12 }, (_, i) => makeRider(100 + i, 120 - i * 10));
  const watched = makeRider(1, 0, true);
  const behind = Array.from({ length: 12 }, (_, i) => makeRider(200 + i, -(i + 1) * 10));
  const incoming = [...ahead, watched, ...behind];

  const nearbyOut = sliceNearbyWindow(incoming, 1, 6, 6);
  assert.equal(nearbyOut.length, 13);
  assert.equal(nearbyOut[6].athleteId, 1);
  assert.deepEqual(nearbyOut.slice(0, 6).map((r) => r.athleteId), [106, 107, 108, 109, 110, 111]);
  assert.deepEqual(nearbyOut.slice(7).map((r) => r.athleteId), [200, 201, 202, 203, 204, 205]);
});

test('Phase 6G.4: Peloton row layout scales cleanly across narrow, medium, and wide window dimensions', () => {
  assert.equal(PELOTON_ROW_HEIGHT_PX, 22);

  const narrow = computePelotonRowLayoutMetrics({ widthPx: 420, heightPx: 128 });
  const medium = computePelotonRowLayoutMetrics({ widthPx: 940, heightPx: 128 });
  const wide = computePelotonRowLayoutMetrics({ widthPx: 1800, heightPx: 180 });

  assert.equal(narrow.columns, 1);
  assert.equal(narrow.visibleCapacity, 4);
  assert.equal(medium.columns, 2);
  assert.equal(medium.visibleCapacity, 8);
  assert.equal(medium.showSpeedCol, true);
  assert.equal(medium.showHrCol, true);
  assert.equal(wide.columns, 3);
  assert.ok(wide.visibleCapacity >= 18);

  console.log('Peloton layout capacities:', JSON.stringify({ narrow, medium, wide }));
});

test('Phase 6G.4: Peloton configurable window supports presets, column reordering, horizontal/vertical switching, sorting, maxRiders, and independent instances', () => {
  // Presets preserve orientation and column order
  const horiz = sanitizePelotonWindowSettings({
    ...DEFAULT_PELOTON_WINDOW_SETTINGS,
    orientation: 'horizontal',
    columnOrder: movePelotonColumn(DEFAULT_PELOTON_WINDOW_SETTINGS.columnOrder, 'wkg', -1),
  });
  const compactHoriz = applyPelotonPreset(horiz, 'compact');
  assert.equal(compactHoriz.orientation, 'horizontal');
  assert.deepEqual(compactHoriz.columnOrder, horiz.columnOrder);
  assert.equal(compactHoriz.visibleColumns.power, false);
  assert.equal(compactHoriz.visibleColumns.wkg, true);

  const fullTel = applyPelotonPreset(compactHoriz, 'full_telemetry');
  assert.equal(fullTel.orientation, 'horizontal');
  assert.equal(fullTel.density, 'expanded');
  assert.equal(fullTel.visibleColumns.hr, true);
  assert.equal(fullTel.visibleColumns.cadence, true);
  assert.equal(fullTel.visibleColumns.flag, true);

  const activeCols = resolveActiveColumns(fullTel);
  assert.equal(activeCols.indexOf('wkg') < activeCols.indexOf('power'), true);

  // Sorting & maxRiders
  const riders = [
    makeRider(10, 50, false, { powerW: 210, wkg: 2.8 }),
    makeRider(11, 25, false, { powerW: 410, wkg: 5.5 }),
    makeRider(1, 0, true, { powerW: 300, wkg: 4.0 }),
    makeRider(12, -30, false, { powerW: 330, wkg: 4.4 }),
  ];
  const byPower = buildOrderedPelotonRows({
    riders,
    watchedRow: riders[2],
    watchedId: 1,
    refSpeedMps: 10,
    settings: sanitizePelotonWindowSettings({ sortBy: 'power', maxRiders: 4 }),
  });
  assert.deepEqual(
    byPower.unified.map((e) => e.rider.athleteId),
    [1, 11, 12, 10]
  );

  // Independent storage keys per window instance
  assert.notEqual(getPelotonSettingsStorageKey('default'), getPelotonSettingsStorageKey('w2'));
});

test('Phase 6G.4: PelotonRadarWindow wires layout, columns, presets, stale cues, highlights, and multi-window support', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'PelotonRadarWindow.tsx'),
    'utf8'
  );
  assert.equal(src.includes('applyPelotonPreset'), true);
  assert.equal(src.includes('movePelotonColumn'), true);
  assert.equal(src.includes('handleOpenNewWindow'), true);
  assert.equal(src.includes("settings.orientation === 'horizontal'"), true);
  assert.equal(src.includes('rosterIds.has(rider.athleteId)'), true);
  assert.equal(src.includes('Boolean(rider.isStale)'), true);
  assert.equal(src.includes('onWatchRider?.(rider.athleteId)'), true);
  assert.equal(src.includes('telemetry.peloton?.liveRiders'), true);
  assert.equal(src.includes('expandedList'), true);
});

test('Phase 6I: Default Peloton Rider Strip prioritises 5 ahead + YOU + 5 behind in-position', () => {
  const ahead = Array.from({ length: 8 }, (_, i) => makeRider(100 + i, 80 - i * 10));
  const you = makeRider(1, 0, true, { powerW: 318, wkg: 4.3 });
  const behind = Array.from({ length: 8 }, (_, i) => makeRider(200 + i, -(i + 1) * 10));
  const riders = [...ahead, you, ...behind];

  const ordered = buildOrderedPelotonRows({
    riders,
    watchedRow: you,
    watchedId: 1,
    refSpeedMps: 11,
    settings: DEFAULT_PELOTON_WINDOW_SETTINGS,
  });

  assert.equal(ordered.unified.length, 11);
  assert.equal(ordered.unified[5].direction, 'you');
  assert.equal(ordered.unified[5].position, 9);
  assert.equal(ordered.unified[0].position, 4);
  assert.equal(ordered.unified[10].position, 14);
});

test('Phase 6I: Independent ridersBehind (1-20) and ridersAhead (1-20) slicing and sanitization', () => {
  const ahead = Array.from({ length: 12 }, (_, i) => makeRider(100 + i, 120 - i * 10));
  const you = makeRider(1, 0, true, { powerW: 318, wkg: 4.3 });
  const behind = Array.from({ length: 12 }, (_, i) => makeRider(200 + i, -(i + 1) * 10));
  const riders = [...ahead, you, ...behind];

  const custom = sanitizePelotonWindowSettings({
    ridersBehind: 2,
    ridersAhead: 7,
    avatarSizePx: 44,
  });
  assert.equal(custom.ridersBehind, 2);
  assert.equal(custom.ridersAhead, 7);
  assert.equal(custom.avatarSizePx, 44);

  const ordered = buildOrderedPelotonRows({
    riders,
    watchedRow: you,
    watchedId: 1,
    refSpeedMps: 11,
    settings: custom,
  });
  assert.equal(ordered.behind.length, 2);
  assert.equal(ordered.ahead.length, 7);
  assert.equal(ordered.unified.length, 10);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ALL_PANEL_IDS,
  PANEL_REGISTRY,
  resolveLegacyPanelId,
} from '../dist/panelRegistry.js';
import {
  loadOrInitProfileStore,
  migrateLegacyBoundsMap,
  migrateLegacyProfile,
} from '../dist/profileStore.js';

test('Phase 6N.3: routecard is removed from visible panel registry and resolves to raceoverview', () => {
  assert.equal(ALL_PANEL_IDS.includes('routecard'), false);
  assert.equal(PANEL_REGISTRY.some((p) => p.id === 'routecard'), false);
  assert.equal(PANEL_REGISTRY.some((p) => p.id === 'raceoverview'), true);
  assert.equal(PANEL_REGISTRY.some((p) => p.id === 'gears'), true);
  assert.equal(PANEL_REGISTRY.some((p) => p.id === 'route'), true);
  assert.equal(PANEL_REGISTRY.some((p) => p.id === 'chasecards'), true);
  assert.equal(resolveLegacyPanelId('routecard'), 'raceoverview');
  assert.equal(resolveLegacyPanelId('raceoverview'), 'raceoverview');
  assert.equal(resolveLegacyPanelId('livedata'), 'livedata');
});

test('Phase 6N.3: profile with routecard only migrates to raceoverview and preserves bounds and unrelated panels', () => {
  const input = {
    id: 'p1',
    name: 'Legacy Climber',
    openPanels: ['livedata', 'routecard', 'route', 'gears'],
    bounds: {
      routecard: { x: 120, y: 80, width: 320, height: 540 },
      livedata: { x: 10, y: 10, width: 900, height: 120 },
    },
    updatedAt: 1000,
  };
  const { profile, changed } = migrateLegacyProfile(input);
  assert.equal(changed, true);
  assert.deepEqual(profile.openPanels, ['livedata', 'raceoverview', 'route', 'gears']);
  assert.deepEqual(profile.bounds.raceoverview, { x: 120, y: 80, width: 320, height: 540 });
  assert.equal(profile.bounds.routecard, undefined);
  assert.deepEqual(profile.bounds.livedata, { x: 10, y: 10, width: 900, height: 120 });
});

test('Phase 6N.3: profile with raceoverview only remains unchanged', () => {
  const input = {
    id: 'p2',
    name: 'Modern',
    openPanels: ['livedata', 'raceoverview', 'chasecards'],
    bounds: {
      raceoverview: { x: 40, y: 50, width: 460, height: 820 },
    },
    updatedAt: 2000,
  };
  const { profile, changed } = migrateLegacyProfile(input);
  assert.equal(changed, false);
  assert.deepEqual(profile.openPanels, ['livedata', 'raceoverview', 'chasecards']);
  assert.deepEqual(profile.bounds.raceoverview, { x: 40, y: 50, width: 460, height: 820 });
});

test('Phase 6N.3: profile containing both routecard and raceoverview deduplicates without overwriting raceoverview bounds', () => {
  const input = {
    id: 'p3',
    name: 'Both',
    openPanels: ['routecard', 'livedata', 'raceoverview', 'nearby'],
    bounds: {
      routecard: { x: 10, y: 10, width: 250, height: 460 },
      raceoverview: { x: 500, y: 120, width: 480, height: 900 },
    },
    updatedAt: 3000,
  };
  const { profile, changed } = migrateLegacyProfile(input);
  assert.equal(changed, true);
  assert.deepEqual(profile.openPanels, ['raceoverview', 'livedata', 'nearby']);
  assert.deepEqual(profile.bounds.raceoverview, { x: 500, y: 120, width: 480, height: 900 });
  assert.equal(profile.bounds.routecard, undefined);
});

test('Phase 6N.3: migrateLegacyBoundsMap and loadOrInitProfileStore persist migrated profile on disk', () => {
  const bRes = migrateLegacyBoundsMap({
    routecard: { x: 33, y: 44, width: 300, height: 500 },
    chasecards: { x: 100, y: 200, width: 520, height: 220 },
  });
  assert.equal(bRes.changed, true);
  assert.deepEqual(bRes.bounds.raceoverview, { x: 33, y: 44, width: 300, height: 500 });
  assert.equal(bRes.bounds.routecard, undefined);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-prof-mig-'));
  try {
    const filePath = path.join(tmpDir, 'profiles.json');
    fs.writeFileSync(
      filePath,
      JSON.stringify({
        activeProfileId: 'custom',
        profiles: [
          {
            id: 'custom',
            name: 'Custom',
            openPanels: ['routecard', 'livedata'],
            bounds: { routecard: { x: 77, y: 88, width: 310, height: 520 } },
            updatedAt: 1234,
          },
        ],
      })
    );
    const loaded = loadOrInitProfileStore(filePath);
    assert.equal(loaded.initialized, false);
    assert.deepEqual(loaded.store.profiles[0].openPanels, ['raceoverview', 'livedata']);
    assert.deepEqual(loaded.store.profiles[0].bounds.raceoverview, {
      x: 77,
      y: 88,
      width: 310,
      height: 520,
    });
    const onDisk = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    assert.deepEqual(onDisk.profiles[0].openPanels, ['raceoverview', 'livedata']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

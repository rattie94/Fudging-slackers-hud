import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_3D_CAMERA,
  PACK_MAP_VIEW_OPTIONS,
  PACK_MAP_VIEW_STORAGE_KEY,
  clampCameraState,
  getFsRiderColor,
  getGradeElevationM,
  loadPackMapPreferences,
  project3DPoint,
  savePackMapPreferences,
} from '../src/utils/packMap3d.ts';

function withMockStorage(fn: () => void) {
  const store = new Map<string, string>();
  const prev = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  try {
    fn();
  } finally {
    if (prev === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = prev;
    }
  }
}

test('Live Pack Map: default view is 3d and preferences persist safely', () => {
  assert.deepEqual(
    PACK_MAP_VIEW_OPTIONS.map((v) => v.id),
    ['3d', '2d', 'side']
  );

  withMockStorage(() => {
    const def = loadPackMapPreferences();
    assert.equal(def.viewMode, '3d');
    assert.equal(def.zoomIdx, 1);

    savePackMapPreferences({ viewMode: '2d', zoomIdx: 2 });
    const loaded = loadPackMapPreferences();
    assert.equal(loaded.viewMode, '2d');
    assert.equal(loaded.zoomIdx, 2);

    localStorage.setItem(PACK_MAP_VIEW_STORAGE_KEY, '{corrupt');
    assert.equal(loadPackMapPreferences().viewMode, '3d');
  });
});

test('Live Pack Map: 3D projection orders ahead riders deeper than behind riders and clamps camera', () => {
  const ahead = project3DPoint(0, 0, 50, 320, 240, 120, DEFAULT_3D_CAMERA);
  const center = project3DPoint(0, 0, 0, 320, 240, 120, DEFAULT_3D_CAMERA);
  const behind = project3DPoint(0, 0, -50, 320, 240, 120, DEFAULT_3D_CAMERA);

  assert.equal(ahead.visible, true);
  assert.equal(center.visible, true);
  assert.equal(behind.visible, true);
  assert.ok(ahead.depth > center.depth && center.depth > behind.depth);
  assert.ok(ahead.y < center.y && center.y < behind.y);

  const clamped = clampCameraState({ yaw: 1.5, pitch: 5, zoom: 10, panX: 500, panY: -500 });
  assert.equal(clamped.pitch, 1.38);
  assert.equal(clamped.zoom, 2.6);
  assert.equal(clamped.panX, 160);
  assert.equal(clamped.panY, -120);

  assert.equal(getGradeElevationM(100, 5), 5);
});

test('Live Pack Map: uses Fudging Slackers palette only and excludes colour/opacity settings', () => {
  const allowed = new Set(['#ff1f8e', '#f97316', '#f4f4f5', '#a1a1aa']);
  for (const wkg of [1.5, 2.5, 3.5, 4.8]) {
    assert.equal(allowed.has(getFsRiderColor(wkg, false)), true);
  }
  assert.equal(getFsRiderColor(2.0, true), '#ff1f8e');

  const src = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/PackMapWindow.tsx'),
    'utf8'
  );
  assert.equal(src.includes('PanelAppearanceBar'), false);
  assert.equal(src.includes('useWindowDrag'), true);
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { clampBoundsToWorkArea, snapBoundsToEdges } from '../dist/windowBounds.js';
import {
  getDefaultProfileStore,
  loadOrInitProfileStore,
  writeProfileStoreFile,
} from '../dist/profileStore.js';

const PRIMARY_MONITOR = { x: 0, y: 0, width: 1920, height: 1040 };
const SECOND_MONITOR = { x: 1920, y: 0, width: 2560, height: 1400 };

test('clampBoundsToWorkArea restores off-screen window onto nearest monitor workArea', () => {
  const clamped = clampBoundsToWorkArea(
    { x: 5000, y: -200, width: 400, height: 300 },
    SECOND_MONITOR,
    200,
    150
  );
  assert.equal(clamped.x, 1920 + 2560 - 400);
  assert.equal(clamped.y, 0);
  assert.equal(clamped.width, 400);
  assert.equal(clamped.height, 300);
});

test('clampBoundsToWorkArea preserves valid multi-monitor bounds', () => {
  const clamped = clampBoundsToWorkArea(
    { x: 2100, y: 120, width: 600, height: 220 },
    SECOND_MONITOR,
    200,
    100
  );
  assert.deepEqual(clamped, { x: 2100, y: 120, width: 600, height: 220 });
});

test('snapBoundsToEdges snaps within 10px to workArea and same-monitor siblings only', () => {
  const sibling = { x: 500, y: 200, width: 300, height: 200 };
  // Window left edge is 807 (7px from sibling right edge 800), top edge is 206 (6px from 200)
  const snapped = snapBoundsToEdges(
    { x: 807, y: 206, width: 400, height: 180 },
    PRIMARY_MONITOR,
    [sibling],
    10
  );
  assert.deepEqual(snapped, { x: 800, y: 200, width: 400, height: 180 });
});

test('snapBoundsToEdges allows free positioning outside 10px threshold', () => {
  const sibling = { x: 500, y: 200, width: 300, height: 200 };
  const free = snapBoundsToEdges(
    { x: 815, y: 235, width: 400, height: 180 },
    PRIMARY_MONITOR,
    [sibling],
    10
  );
  assert.deepEqual(free, { x: 815, y: 235, width: 400, height: 180 });
});

test('new-install profile initialization seeds default and starter profiles', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-prof-new-'));
  const file = path.join(tmpDir, 'profiles.json');
  const { store, initialized } = loadOrInitProfileStore(file);
  assert.equal(initialized, true);
  assert.equal(store.activeProfileId, 'default');
  assert.ok(store.profiles.some((p) => p.id === 'default'));
  assert.ok(store.profiles.some((p) => p.id === 'racing-minimal'));
  assert.ok(store.profiles.some((p) => p.id === 'broadcast-tv'));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('existing-user profiles and saved bounds are never overwritten', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-prof-exist-'));
  const file = path.join(tmpDir, 'profiles.json');
  const customStore = {
    activeProfileId: 'my-custom',
    lockPositions: true,
    profiles: [
      {
        id: 'my-custom',
        name: 'My Race Setup',
        openPanels: ['livedata', 'ttt'],
        bounds: { livedata: { x: 100, y: 20, width: 760, height: 118 } },
        updatedAt: 123456,
      },
    ],
  };
  writeProfileStoreFile(file, customStore);

  const { store, initialized } = loadOrInitProfileStore(file);
  assert.equal(initialized, false);
  assert.equal(store.activeProfileId, 'my-custom');
  assert.equal(store.lockPositions, true);
  assert.equal(store.profiles.length, 1);
  assert.deepEqual(store.profiles[0].bounds.livedata, { x: 100, y: 20, width: 760, height: 118 });
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('empty profiles.json creates byte-for-byte .bak backup before re-initializing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-prof-empty-'));
  const file = path.join(tmpDir, 'profiles.json');
  fs.writeFileSync(file, Buffer.alloc(0));

  const { store, initialized, backupPath } = loadOrInitProfileStore(file);
  assert.equal(initialized, true);
  assert.equal(backupPath, `${file}.bak`);
  assert.ok(fs.existsSync(backupPath));
  assert.equal(fs.readFileSync(backupPath).length, 0);
  assert.ok(store.profiles.some((p) => p.id === 'default'));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('corrupt profiles.json creates unique .bak backup without overwriting existing .bak', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-prof-corrupt-'));
  const file = path.join(tmpDir, 'profiles.json');
  const existingBak = `${file}.bak`;
  const existingBakBytes = Buffer.from('previous-backup-content', 'utf8');
  const corruptBytes = Buffer.from('{bad-json', 'utf8');

  fs.writeFileSync(existingBak, existingBakBytes);
  fs.writeFileSync(file, corruptBytes);

  const { store, initialized, backupPath } = loadOrInitProfileStore(file);
  assert.equal(initialized, true);
  assert.ok(backupPath && backupPath !== existingBak && backupPath.endsWith('.bak'));
  assert.equal(Buffer.compare(fs.readFileSync(existingBak), existingBakBytes), 0);
  assert.equal(Buffer.compare(fs.readFileSync(backupPath), corruptBytes), 0);
  assert.ok(store.profiles.some((p) => p.id === 'default'));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('empty profiles array triggers verified .bak backup before re-initializing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-prof-emptyarr-'));
  const file = path.join(tmpDir, 'profiles.json');
  const originalBytes = Buffer.from(JSON.stringify({ activeProfileId: 'default', lockPositions: false, profiles: [] }), 'utf8');
  fs.writeFileSync(file, originalBytes);

  const { store, initialized, backupPath } = loadOrInitProfileStore(file);
  assert.equal(initialized, true);
  assert.equal(backupPath, `${file}.bak`);
  assert.equal(Buffer.compare(fs.readFileSync(backupPath), originalBytes), 0);
  assert.ok(store.profiles.some((p) => p.id === 'default'));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

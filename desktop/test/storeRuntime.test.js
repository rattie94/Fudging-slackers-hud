import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  executeInstallUpdateWithGuard,
  isMicrosoftStoreBuild,
  shouldCreateWindowsDesktopShortcut,
  shouldRunNsisCleanup,
  STORE_MANAGED_UPDATE_MESSAGE,
} from '../dist/storeRuntime.js';

test('Phase 7.8B: isMicrosoftStoreBuild detects only explicit process.windowsStore === true', () => {
  assert.equal(isMicrosoftStoreBuild({ windowsStore: true }), true);
  assert.equal(isMicrosoftStoreBuild({ windowsStore: false }), false);
  assert.equal(isMicrosoftStoreBuild({ windowsStore: undefined }), false);
  assert.equal(isMicrosoftStoreBuild({}), false);
  assert.equal(isMicrosoftStoreBuild(undefined), false);
});

test('Phase 7.8B: NSIS cleanup and desktop shortcut creation are skipped in Store mode and retained in standalone mode', () => {
  assert.equal(shouldRunNsisCleanup({ windowsStore: true }), false);
  assert.equal(shouldRunNsisCleanup({ windowsStore: false }), true);
  assert.equal(shouldRunNsisCleanup({}), true);

  assert.equal(shouldCreateWindowsDesktopShortcut({ windowsStore: true }, 'win32', true), false);
  assert.equal(shouldCreateWindowsDesktopShortcut({ windowsStore: false }, 'win32', true), true);
  assert.equal(shouldCreateWindowsDesktopShortcut({}, 'win32', false), false);
  assert.equal(shouldCreateWindowsDesktopShortcut({}, 'linux', true), false);
});

test('Phase 7.8B: executeInstallUpdateWithGuard blocks installer execution in Store mode', () => {
  let spawned = false;
  const allowedDir = path.join('C:', 'tmp', 'fudging-slacker-hud-update');
  const installerPath = path.join(allowedDir, 'Fudging-Slacker-Hud-Setup-1.5.12.exe');

  const res = executeInstallUpdateWithGuard(installerPath, {
    proc: { windowsStore: true },
    platform: 'win32',
    allowedDir,
    existsSync: () => true,
    spawnInstaller: () => {
      spawned = true;
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.blockedByStore, true);
  assert.equal(res.error, STORE_MANAGED_UPDATE_MESSAGE);
  assert.equal(spawned, false);
});

test('Phase 7.8B: executeInstallUpdateWithGuard preserves standalone GitHub NSIS installer launch', () => {
  let spawnedPath = '';
  let spawnedArgs = [];
  let exited = false;
  const allowedDir = path.join('C:', 'tmp', 'fudging-slacker-hud-update');
  const installerPath = path.join(allowedDir, 'Fudging-Slacker-Hud-Setup-1.5.12.exe');

  const res = executeInstallUpdateWithGuard(installerPath, {
    proc: { windowsStore: false },
    platform: 'win32',
    allowedDir,
    existsSync: () => true,
    spawnInstaller: (p, args) => {
      spawnedPath = p;
      spawnedArgs = args;
    },
    onWindowsSpawned: () => {
      exited = true;
    },
  });

  assert.equal(res.ok, true);
  assert.equal(spawnedPath, path.resolve(installerPath));
  assert.deepEqual(spawnedArgs, ['/S', '--updated', '--force-run']);
  assert.equal(exited, true);
});

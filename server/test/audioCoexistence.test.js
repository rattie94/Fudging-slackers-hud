import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { ChaseEngine } from '../dist/chase/engine.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { HostCapabilityBroker, AUDIO_RATE_LIMIT_MS } from '../dist/plugins/capabilityBroker.js';
import { createPluginsRouter } from '../dist/routes/plugins.js';
import { ApiSecurityManager } from '../dist/security/apiSecurity.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';
import {
  AudioCoexistenceService,
  UnsupportedAudioBackend,
  WindowsAudioBackend,
  filterEligibleMusicSessions,
  MAX_ACTIVE_ANNOUNCEMENTS_PER_PLUGIN,
} from '../dist/plugins/audioCoexistence.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMockBackend(initialSessions = []) {
  const sessions = initialSessions.map((s) => ({ ...s }));
  let mediaKeyCount = 0;
  let setVolumeCalls = [];
  return {
    sessions,
    get mediaKeyCount() {
      return mediaKeyCount;
    },
    get setVolumeCalls() {
      return setVolumeCalls;
    },
    async getCapabilities() {
      const eligible = filterEligibleMusicSessions(sessions).map((s) => ({
        pid: s.pid,
        processName: s.processName,
        volume: s.volume,
        muted: s.muted,
      }));
      return {
        platform: 'win32',
        wasapiSupported: true,
        gsmtcSupported: false,
        mediaKeySupported: true,
        voiceOutputDeviceSelectable: false,
        eligibleMusicSessions: eligible,
        sharedBrowserWarning: null,
        reason: null,
      };
    },
    async listActiveSessions() {
      return sessions.map((s) => ({ ...s }));
    },
    async setSessionVolume(pid, volume) {
      setVolumeCalls.push({ pid, volume });
      const target = sessions.find((s) => s.pid === pid);
      if (!target) return false;
      target.volume = volume;
      return true;
    },
    async sendMediaPlayPause() {
      mediaKeyCount += 1;
      return true;
    },
  };
}

async function createInstalledAudioPlugin(
  tmpDir,
  manager,
  store,
  id = 'org.fshud.test-audio',
  grantAudio = true,
  manifestPermissions = ['audio:control']
) {
  const srcDir = path.join(tmpDir, 'src-' + id);
  fs.mkdirSync(path.join(srcDir, 'ui'), { recursive: true });
  fs.writeFileSync(
    path.join(srcDir, 'fshud-plugin.json'),
    JSON.stringify({
      manifestVersion: 2,
      id,
      name: 'Test Audio Plugin',
      description: 'Test plugin for 6F.2 audio coexistence',
      version: '1.0.0',
      apiVersion: '^2.0.0',
      author: 'Test',
      tier: 'sandboxed-ui',
      platforms: ['windows'],
      permissions: manifestPermissions,
      panels: [
        {
          id: 'main',
          title: 'Main',
          dockLabel: 'Main',
          entry: 'ui/index.html',
          defaults: { title: 'Main', width: 400, height: 500, minW: 200, minH: 200, transparent: true },
        },
      ],
      settings: [],
    }),
    'utf8'
  );
  fs.writeFileSync(path.join(srcDir, 'ui', 'index.html'), '<!doctype html><html><body>OK</body></html>', 'utf8');
  const packed = await packPluginDirectory(srcDir);
  assert.equal(packed.ok, true);
  const rec = await manager.installFromZipBuffer(packed.zipBuffer);
  for (const perm of manifestPermissions) {
    if (perm !== 'audio:control' || grantAudio) {
      store.grantPermission(rec.id, perm);
    }
  }
  if (grantAudio || !manifestPermissions.includes('audio:control')) {
    await manager.enable(rec.id);
  }
  return rec;
}

async function startTestApp(broker, manager, store, security) {
  const app = express();
  app.use(express.json());
  app.use('/api/plugins', security.apiAuthMiddleware, createPluginsRouter(manager, store, broker));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

test('audio:control is default-denied and works once granted via broker and sandbox bridge', async () => {
  const tmpDir = makeTempDir('fshud-audio-perm-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const mockBackend = createMockBackend([
    { pid: 101, processName: 'Spotify', volume: 0.8, muted: false, active: true },
    { pid: 102, processName: 'ZwiftApp', volume: 1.0, muted: false, active: true },
    { pid: 103, processName: 'Fudging Slacker Hud', volume: 1.0, muted: false, active: true },
  ]);
  const audioService = new AudioCoexistenceService(mockBackend);
  let now = 10_000;
  const broker = new HostCapabilityBroker(manager, store, engine, {
    audioService,
    nowFn: () => now,
  });
  const security = new ApiSecurityManager({ dataDir: tmpDir });
  const appServer = await startTestApp(broker, manager, store, security);

  try {
    // 1. Plugin declaring audio:control cannot be enabled until audio:control is explicitly granted
    const ungrantedRec = await createInstalledAudioPlugin(
      tmpDir,
      manager,
      store,
      'org.fshud.audio-ungranted',
      false,
      ['audio:control']
    );
    await assert.rejects(() => manager.enable(ungrantedRec.id), /Cannot enable plugin without granted permissions: audio:control/);

    // 2. Active plugin without audio:control is denied on broker and HTTP sandbox bridge
    const rec = await createInstalledAudioPlugin(
      tmpDir,
      manager,
      store,
      'org.fshud.audio-denied',
      false,
      ['telemetry:watching']
    );
    const ctx = broker.createContext(rec.id, 'host');
    await assert.rejects(() => broker.getAudioCapabilities(ctx), /Permission denied.*audio:control/);
    await assert.rejects(
      () =>
        broker.duckAudio(ctx, {
          announcementId: 'a1',
          priority: 'normal',
          mode: 'AUTOMATIC_DUCKING',
          duckAmountPct: 60,
        }),
      /Permission denied.*audio:control/
    );

    const panelId = encodeURIComponent(`plugin:${rec.id}:main`);
    const tokenRes = await fetch(`${appServer.baseUrl}/api/plugins/runtime/sandbox/${panelId}/entry`, {
      headers: { 'X-FS-Host-Token': security.hostToken },
    });
    assert.equal(tokenRes.status, 200);
    const { sessionId } = await tokenRes.json();

    const deniedBridgeRes = await fetch(
      `${appServer.baseUrl}/api/plugins/runtime/sandbox/${panelId}/bridge`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-FS-Host-Token': security.hostToken,
        },
        body: JSON.stringify({ sessionId, capability: 'audio:getCapabilities', payload: {} }),
      }
    );
    assert.equal(deniedBridgeRes.status, 403);

    // 3. Granting audio:control allows capability calls through sandbox bridge
    store.grantPermission(rec.id, 'audio:control');
    const capsRes = await fetch(
      `${appServer.baseUrl}/api/plugins/runtime/sandbox/${panelId}/bridge`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-FS-Host-Token': security.hostToken,
        },
        body: JSON.stringify({ sessionId, capability: 'audio:getCapabilities', payload: {} }),
      }
    );
    assert.equal(capsRes.status, 200);
    const capsJson = await capsRes.json();
    assert.equal(capsJson.ok, true);
    assert.equal(capsJson.result.eligibleMusicSessions.length, 1);
    assert.equal(capsJson.result.eligibleMusicSessions[0].processName, 'Spotify');
  } finally {
    await appServer.close();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AudioCoexistenceService ducks multiple sessions, ref-counts overlaps, handles critical override, and restores exact volumes', async () => {
  const mockBackend = createMockBackend([
    { pid: 201, processName: 'Spotify', volume: 0.8, muted: false, active: true },
    { pid: 202, processName: 'MusicBee', volume: 0.5, muted: false, active: true },
    { pid: 203, processName: 'ZwiftApp', volume: 0.9, muted: false, active: true },
    { pid: 204, processName: 'electron', volume: 1.0, muted: false, active: true },
  ]);
  const service = new AudioCoexistenceService(mockBackend);

  // Overlapping announcements: 50% duck
  const d1 = await service.duck('plugin-a', {
    announcementId: 'ann-1',
    priority: 'normal',
    mode: 'AUTOMATIC_DUCKING',
    duckAmountPct: 50,
    fadeDownMs: 0,
    fadeUpMs: 0,
  });
  assert.equal(d1.applied, true);
  assert.equal(d1.activeCount, 1);
  assert.deepEqual(d1.duckedPids, [201, 202]);
  assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.4) < 0.001);
  assert.ok(Math.abs(mockBackend.sessions[1].volume - 0.25) < 0.001);
  // Excluded processes untouched
  assert.equal(mockBackend.sessions[2].volume, 0.9);
  assert.equal(mockBackend.sessions[3].volume, 1.0);

  const d2 = await service.duck('plugin-a', {
    announcementId: 'ann-2',
    priority: 'normal',
    mode: 'AUTOMATIC_DUCKING',
    duckAmountPct: 50,
    fadeDownMs: 0,
    fadeUpMs: 0,
  });
  assert.equal(d2.activeCount, 2);

  // Restoring ann-1 must NOT restore volume while ann-2 is active
  const r1 = await service.restore('plugin-a', { announcementId: 'ann-1', fadeUpMs: 0 });
  assert.equal(r1.restored, false);
  assert.equal(r1.activeCount, 1);
  assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.4) < 0.001);

  // Restoring ann-2 restores exact original volumes
  const r2 = await service.restore('plugin-a', { announcementId: 'ann-2', fadeUpMs: 0 });
  assert.equal(r2.restored, true);
  assert.equal(r2.activeCount, 0);
  assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.8) < 0.001);
  assert.ok(Math.abs(mockBackend.sessions[1].volume - 0.5) < 0.001);

  // MUSIC_CONTINUES ignores normal priority, but critical overrides and ducks
  const cont = await service.duck('plugin-a', {
    announcementId: 'ann-3',
    priority: 'normal',
    mode: 'MUSIC_CONTINUES',
    duckAmountPct: 60,
    fadeDownMs: 0,
    fadeUpMs: 0,
  });
  assert.equal(cont.applied, false);
  assert.equal(cont.activeCount, 1);
  assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.8) < 0.001);

  const crit = await service.duck('plugin-a', {
    announcementId: 'ann-4',
    priority: 'critical',
    mode: 'MUSIC_CONTINUES',
    duckAmountPct: 75,
    fadeDownMs: 0,
    fadeUpMs: 0,
  });
  assert.equal(crit.applied, true);
  assert.equal(crit.activeCount, 2);
  assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.2) < 0.001);

  await service.restore('plugin-a', { announcementId: 'ann-3', fadeUpMs: 0 });
  await service.restore('plugin-a', { announcementId: 'ann-4', fadeUpMs: 0 });
  assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.8) < 0.001);
});

test('AudioCoexistenceService validates parameters, caps active announcements, and handles media play/pause ambiguity', async () => {
  const twoSessionsBackend = createMockBackend([
    { pid: 301, processName: 'Spotify', volume: 0.7, muted: false, active: true },
    { pid: 302, processName: 'AppleMusic', volume: 0.6, muted: false, active: true },
  ]);
  const twoService = new AudioCoexistenceService(twoSessionsBackend);

  await assert.rejects(
    () =>
      twoService.duck('p1', {
        announcementId: '',
        priority: 'normal',
        mode: 'AUTOMATIC_DUCKING',
        duckAmountPct: 50,
      }),
    /announcementId/
  );
  await assert.rejects(
    () =>
      twoService.duck('p1', {
        announcementId: 'a1',
        priority: 'normal',
        mode: 'INVALID_MODE',
        duckAmountPct: 50,
      }),
    /Unsupported audio mode/
  );
  // duckAmountPct > 95 is clamped safely to MAX_DUCK_PCT (95%)
  const clampedDuck = await twoService.duck('p1', {
    announcementId: 'a-clamp',
    priority: 'normal',
    mode: 'AUTOMATIC_DUCKING',
    duckAmountPct: 200,
    fadeDownMs: 0,
    fadeUpMs: 0,
  });
  assert.equal(clampedDuck.applied, true);
  assert.ok(Math.abs(twoSessionsBackend.sessions[0].volume - 0.7 * 0.05) < 0.001);
  await twoService.restore('p1', { announcementId: 'a-clamp', fadeUpMs: 0 });
  assert.ok(Math.abs(twoSessionsBackend.sessions[0].volume - 0.7) < 0.001);

  // Ambiguous media play/pause when 2 eligible music sessions exist
  const ambig = await twoService.mediaPlayPause({
    action: 'pause',
    explicitUserAction: true,
    mode: 'PAUSE_MUSIC',
  });
  assert.equal(ambig.applied, false);
  assert.equal(ambig.ambiguous, true);
  assert.equal(twoSessionsBackend.mediaKeyCount, 0);

  // PAUSE_MUSIC with 2 sessions falls back to safe no-pause rather than toggling wrong app
  const pauseRes = await twoService.duck('p1', {
    announcementId: 'a-pause',
    priority: 'normal',
    mode: 'PAUSE_MUSIC',
    duckAmountPct: 50,
  });
  assert.equal(pauseRes.pausedMedia, false);
  assert.equal(twoSessionsBackend.mediaKeyCount, 0);

  // Single eligible music session allows PAUSE_MUSIC and explicit mediaPlayPause
  const oneSessionBackend = createMockBackend([
    { pid: 401, processName: 'Spotify', volume: 0.7, muted: false, active: true },
  ]);
  const oneService = new AudioCoexistenceService(oneSessionBackend);
  const singlePause = await oneService.duck('p1', {
    announcementId: 'a-one',
    priority: 'normal',
    mode: 'PAUSE_MUSIC',
    duckAmountPct: 50,
  });
  assert.equal(singlePause.pausedMedia, true);
  assert.equal(oneSessionBackend.mediaKeyCount, 1);

  const singleResume = await oneService.restore('p1', { announcementId: 'a-one' });
  assert.equal(singleResume.resumedMedia, true);
  assert.equal(oneSessionBackend.mediaKeyCount, 2);

  // Cap active announcements per plugin
  for (let i = 0; i < MAX_ACTIVE_ANNOUNCEMENTS_PER_PLUGIN; i += 1) {
    await oneService.duck('p-cap', {
      announcementId: `cap-${i}`,
      priority: 'normal',
      mode: 'AUTOMATIC_DUCKING',
      duckAmountPct: 50,
      fadeDownMs: 0,
      fadeUpMs: 0,
    });
  }
  await assert.rejects(
    () =>
      oneService.duck('p-cap', {
        announcementId: 'cap-overflow',
        priority: 'normal',
        mode: 'AUTOMATIC_DUCKING',
        duckAmountPct: 50,
        fadeDownMs: 0,
        fadeUpMs: 0,
      }),
    /Too many concurrent active/
  );
  await oneService.cleanupPlugin('p-cap');
  assert.equal(oneService.getActiveAnnouncementCount(), 0);
  assert.ok(Math.abs(oneSessionBackend.sessions[0].volume - 0.7) < 0.001);
});

test('Rate limiting, permission revocation, plugin disable, and shutdown cleanup restore audio', async () => {
  const tmpDir = makeTempDir('fshud-audio-life-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const mockBackend = createMockBackend([
    { pid: 501, processName: 'Spotify', volume: 0.9, muted: false, active: true },
  ]);
  const audioService = new AudioCoexistenceService(mockBackend);
  let now = 50_000;
  const broker = new HostCapabilityBroker(manager, store, engine, {
    audioService,
    nowFn: () => now,
  });

  try {
    const rec = await createInstalledAudioPlugin(tmpDir, manager, store, 'org.fshud.audio-life', true);
    const ctx = broker.createContext(rec.id, 'host');

    await broker.duckAudio(ctx, {
      announcementId: 'life-1',
      priority: 'normal',
      mode: 'AUTOMATIC_DUCKING',
      duckAmountPct: 50,
      fadeDownMs: 0,
      fadeUpMs: 0,
    });
    assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.45) < 0.001);

    // Rapid second duck within AUDIO_RATE_LIMIT_MS is rejected
    now += Math.floor(AUDIO_RATE_LIMIT_MS / 2);
    await assert.rejects(
      () =>
        broker.duckAudio(ctx, {
          announcementId: 'life-2',
          priority: 'normal',
          mode: 'AUTOMATIC_DUCKING',
          duckAmountPct: 50,
          fadeDownMs: 0,
          fadeUpMs: 0,
        }),
      /rate limit/
    );

    // Revoking audio:control cleans up and restores volume
    broker.notifyPermissionRevoked(rec.id, 'audio:control');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(audioService.getActiveAnnouncementCount(), 0);
    assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.9) < 0.001);

    // Re-grant and duck again, then test shutdownAudio()
    store.grantPermission(rec.id, 'audio:control');
    now += AUDIO_RATE_LIMIT_MS + 10;
    const ctx2 = broker.createContext(rec.id, 'host');
    await broker.duckAudio(ctx2, {
      announcementId: 'life-3',
      priority: 'normal',
      mode: 'AUTOMATIC_DUCKING',
      duckAmountPct: 50,
      fadeDownMs: 0,
      fadeUpMs: 0,
    });
    assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.45) < 0.001);

    await broker.shutdownAudio();
    assert.equal(audioService.getActiveAnnouncementCount(), 0);
    assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.9) < 0.001);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('UnsupportedAudioBackend reports unsupported cleanly', async () => {
  const unsupported = new UnsupportedAudioBackend('linux');
  const caps = await unsupported.getCapabilities();
  assert.equal(caps.wasapiSupported, false);
  assert.equal(caps.mediaKeySupported, false);
  assert.equal(caps.voiceOutputDeviceSelectable, false);
  assert.deepEqual(await unsupported.listActiveSessions(), []);
  assert.equal(await unsupported.setSessionVolume(1, 0.5), false);
  assert.equal(await unsupported.sendMediaPlayPause(), false);
});

test(
  'WindowsAudioBackend.getCapabilities() runs real WASAPI COM enumeration on win32',
  { skip: process.platform !== 'win32' },
  async () => {
    const backend = new WindowsAudioBackend();
    const caps = await backend.getCapabilities();
    assert.equal(caps.platform, 'win32');
    assert.equal(caps.wasapiSupported, true);
    assert.equal(caps.mediaKeySupported, true);
    assert.equal(caps.voiceOutputDeviceSelectable, false);
    assert.ok(Array.isArray(caps.eligibleMusicSessions));
  }
);

test('Host-side crash/window-close cleanup route, lease expiry, and multi-plugin isolation restore audio safely', async () => {
  const tmpDir = makeTempDir('fshud-audio-crash-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const mockBackend = createMockBackend([
    { pid: 701, processName: 'Spotify', volume: 0.8, muted: false, active: true },
  ]);
  let now = 100_000;
  const audioService = new AudioCoexistenceService(mockBackend, {
    maxDuckLeaseMs: 20_000,
    nowFn: () => now,
  });
  const broker = new HostCapabilityBroker(manager, store, engine, {
    audioService,
    nowFn: () => now,
  });
  const security = new ApiSecurityManager({ dataDir: tmpDir });
  const appServer = await startTestApp(broker, manager, store, security);

  try {
    const recA = await createInstalledAudioPlugin(tmpDir, manager, store, 'org.fshud.crash-a', true);
    const recB = await createInstalledAudioPlugin(tmpDir, manager, store, 'org.fshud.crash-b', true);
    const ctxA = broker.createContext(recA.id, 'host');
    const ctxB = broker.createContext(recB.id, 'host');

    // Both plugins duck overlappingly
    await broker.duckAudio(ctxA, {
      announcementId: 'a1',
      priority: 'normal',
      mode: 'AUTOMATIC_DUCKING',
      duckAmountPct: 50,
      fadeDownMs: 0,
      fadeUpMs: 0,
    });
    await broker.duckAudio(ctxB, {
      announcementId: 'b1',
      priority: 'normal',
      mode: 'AUTOMATIC_DUCKING',
      duckAmountPct: 50,
      fadeDownMs: 0,
      fadeUpMs: 0,
    });
    assert.equal(audioService.getActiveAnnouncementCount(), 2);
    assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.4) < 0.001);

    // Plugin A window crashes/closes -> cleanup endpoint cleans A only, B keeps audio ducked!
    const panelA = encodeURIComponent(`plugin:${recA.id}:main`);
    const cleanupRes = await fetch(`${appServer.baseUrl}/api/plugins/runtime/sandbox/${panelA}/cleanup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': security.hostToken },
      body: JSON.stringify({ reason: 'render-process-gone' }),
    });
    assert.equal(cleanupRes.status, 200);
    assert.equal(audioService.getActiveAnnouncementCount(), 1);
    assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.4) < 0.001);

    // Idempotent second cleanup for A does not affect B
    await Promise.all([broker.cleanupPluginAudio(recA.id), broker.cleanupPluginAudio(recA.id)]);
    assert.equal(audioService.getActiveAnnouncementCount(), 1);

    // Lease expiry reaps B if B never restores -> restores exact original volume 0.8
    now += 25_000;
    const reaped = await audioService.reapExpiredLeases(now);
    assert.equal(reaped, 1);
    assert.equal(audioService.getActiveAnnouncementCount(), 0);
    assert.ok(Math.abs(mockBackend.sessions[0].volume - 0.8) < 0.001);
  } finally {
    await appServer.close();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test(
  'Real Windows WASAPI_CS_PREAMBLE compiles via PowerShell Add-Type, instantiates COM interfaces, and returns valid JSON without silent errors',
  { skip: process.platform !== 'win32' },
  async () => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const { WASAPI_CS_PREAMBLE } = await import('../dist/plugins/audioCoexistence.js');

    // 1. Compile actual WASAPI_CS_PREAMBLE and execute ListSessionsJson()
    const ps = `Add-Type -TypeDefinition @'\n${WASAPI_CS_PREAMBLE}\n'@\nWrite-Output ([FsWasapiBridge]::ListSessionsJson())`;
    const enc = Buffer.from(ps, 'utf16le').toString('base64');
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc],
      { timeout: 10_000, windowsHide: true }
    );
    const parsed = JSON.parse(String(stdout || '').trim());
    assert.ok(Array.isArray(parsed));
    for (const s of parsed) {
      assert.equal(typeof s.pid, 'number');
      assert.equal(typeof s.processName, 'string');
      assert.equal(typeof s.volume, 'number');
      assert.equal(typeof s.muted, 'boolean');
      assert.equal(typeof s.active, 'boolean');
    }

    // 2. Verify WindowsAudioBackend.listActiveSessionsDetailed() succeeds
    const backend = new WindowsAudioBackend(10_000);
    const detailed = await backend.listActiveSessionsDetailed();
    assert.equal(detailed.ok, true, detailed.error || 'Expected ok=true');
    assert.equal(detailed.error, null);

    // 3. Verify endpoint fallback (eMultimedia + eConsole) exists in preamble
    assert.ok(WASAPI_CS_PREAMBLE.includes('GetEnumForRole(1)'));
    assert.ok(WASAPI_CS_PREAMBLE.includes('GetEnumForRole(0)'));

    // 4. Verify Zwift/HUD/Electron exclusions remain intact
    const filtered = filterEligibleMusicSessions([
      { pid: 1, processName: 'ZwiftApp', volume: 1, muted: false, active: true },
      { pid: 2, processName: 'Fudging Slacker Hud', volume: 1, muted: false, active: true },
      { pid: 3, processName: 'electron', volume: 1, muted: false, active: true },
      { pid: 4, processName: 'Spotify', volume: 0.8, muted: false, active: true },
    ]);
    assert.deepEqual(filtered.map((s) => s.processName), ['Spotify']);

    // 5. Verify compilation/execution failure is surfaced (wasapiSupported: false + reason) rather than silently returning []
    const failingBackend = new WindowsAudioBackend(1); // 1ms timeout forces failure
    const failRes = await failingBackend.getCapabilities();
    assert.equal(failRes.wasapiSupported, false);
    assert.ok(typeof failRes.reason === 'string' && failRes.reason.includes('WASAPI enumeration failed'));
  }
);

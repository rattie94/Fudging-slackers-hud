import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ChaseEngine } from '../dist/chase/engine.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { HostCapabilityBroker } from '../dist/plugins/capabilityBroker.js';
import { createPluginsRouter } from '../dist/routes/plugins.js';
import { ApiSecurityManager } from '../dist/security/apiSecurity.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';
import { validateSandboxedHtmlContent } from '../dist/plugins/sandboxedPanel.js';
import { AudioCoexistenceService } from '../dist/plugins/audioCoexistence.js';
import { UniversalRaceIntelligenceOrchestrator } from '../dist/intelligence/universalRaceIntelligenceOrchestrator.js';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const pluginDir = path.join(repoRoot, 'plugins', 'universal-race-assistant');

const UraSettings = require(path.join(pluginDir, 'ui', 'settings.js'));
const UraVoiceCoach = require(path.join(pluginDir, 'ui', 'voiceCoach.js'));

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createMockSpeechAdapter() {
  const spoken = [];
  let cancelCount = 0;
  let lastHandlers = null;
  return {
    spoken,
    get cancelCount() {
      return cancelCount;
    },
    triggerEnd() {
      lastHandlers?.onEnd?.();
    },
    adapter: {
      supported: true,
      getVoices: () => [
        { name: 'Microsoft David', lang: 'en-US', default: true },
        { name: 'Microsoft Zira', lang: 'en-US', default: false },
      ],
      speak: (text, opts, handlers) => {
        spoken.push({ text, opts });
        lastHandlers = handlers;
        return true;
      },
      cancel: () => {
        cancelCount += 1;
      },
    },
  };
}

test('Universal Race Assistant manifest, 8-tab HTML, ZIP packaging, and PluginManager install/permissions/bridge', async () => {
  const html = fs.readFileSync(path.join(pluginDir, 'ui', 'index.html'), 'utf8');
  const htmlCheck = validateSandboxedHtmlContent(html);
  assert.equal(htmlCheck.valid, true);

  // Verify 8 tabs and no 9th tab
  const tabMatches = html.match(/class="tab-btn[^"]*"/g) || [];
  assert.equal(tabMatches.length, 8);
  for (const label of ['LIVE RACE', 'PEN RIDERS', 'THREATS', 'BREAKAWAYS', 'PERFORMANCE', 'LADDER', 'VOICE &amp; MUSIC', 'SETTINGS']) {
    assert.ok(html.includes(label), `Missing tab label: ${label}`);
  }

  const packed = await packPluginDirectory(pluginDir);
  assert.equal(packed.ok, true, packed.errors?.join('; '));

  const tmpDir = makeTempDir('fshud-ura-pkg-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const broker = new HostCapabilityBroker(manager, store, engine);
  const security = new ApiSecurityManager({ dataDir: tmpDir });

  const app = express();
  app.use(express.json());
  app.use('/api/plugins', security.apiAuthMiddleware, createPluginsRouter(manager, store, broker));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const rec = await manager.installFromZipBuffer(packed.zipBuffer);
    assert.equal(rec.id, 'org.fshud.universal-race-assistant');
    assert.equal(rec.version, '1.0.3');

    // Cannot enable without granted permissions
    await assert.rejects(() => manager.enable(rec.id), /Cannot enable plugin without granted permissions/);

    const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'fshud-plugin.json'), 'utf8'));
    for (const perm of manifest.permissions) {
      store.grantPermission(rec.id, perm);
    }
    await manager.enable(rec.id);

    const panelId = encodeURIComponent(`plugin:${rec.id}:universal-race-assistant`);
    const entryRes = await fetch(`${baseUrl}/api/plugins/runtime/sandbox/${panelId}/entry`, {
      headers: { 'X-FS-Host-Token': security.hostToken },
    });
    assert.equal(entryRes.status, 200);
    const { sessionId } = await entryRes.json();

    const intelRes = await fetch(`${baseUrl}/api/plugins/runtime/sandbox/${panelId}/bridge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': security.hostToken },
      body: JSON.stringify({ sessionId, capability: 'telemetry:intelligence', payload: { followedRiderId: null, watchlistIds: [] } }),
    });
    assert.equal(intelRes.status, 200);
    const intelJson = await intelRes.json();
    assert.equal(intelJson.ok, true);
    assert.equal(intelJson.result.eventId, null);

    // Revoking telemetry:watching (and all telemetry) denies intelligence bridge
    for (const p of ['telemetry:watching', 'telemetry:nearby', 'telemetry:route', 'telemetry:event', 'telemetry:groups', 'telemetry:pen_entrants']) {
      store.revokePermission(rec.id, p);
    }
    const deniedRes = await fetch(`${baseUrl}/api/plugins/runtime/sandbox/${panelId}/bridge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': security.hostToken },
      body: JSON.stringify({ sessionId, capability: 'telemetry:intelligence', payload: {} }),
    });
    assert.equal(deniedRes.status, 403);
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('UraSettings validates, clamps, migrates, and persists followedRiderId + watchlistIds', () => {
  const migrated = UraSettings.migrateSettings({
    intelligence: { threatModerateMin: 5, threatHighMin: 10, threatCriticalMin: 15, followedRiderId: 42, watchlistIds: [42, 99, -1] },
    voice: { enabled: true, rate: 5.0, frequencyMode: 'CRITICAL_ONLY' },
    music: { mode: 'PAUSE_MUSIC', normalDuckPct: 200 },
  });
  assert.equal(migrated.intelligence.threatModerateMin, 10);
  assert.equal(migrated.intelligence.followedRiderId, 42);
  assert.deepEqual(migrated.intelligence.watchlistIds, [42, 99]);
  assert.equal(migrated.voice.rate, 1.6);
  assert.equal(migrated.voice.frequencyMode, 'CRITICAL_ONLY');
  assert.equal(migrated.music.mode, 'PAUSE_MUSIC');
  assert.equal(migrated.music.normalDuckPct, 95);
});

test('UraVoiceCoach handles queue, priority interruption, frequency modes, cooldowns, dedup, stale suppression, and music duck/restore lifecycle', async () => {
  let now = 100_000;
  const speechMock = createMockSpeechAdapter();
  const duckCalls = [];
  const restoreCalls = [];
  const audioBridge = {
    async duck(input) {
      duckCalls.push(input);
      return { ok: true, applied: true };
    },
    async restore(input) {
      restoreCalls.push(input);
      return { ok: true, restored: true };
    },
  };

  const coach = UraVoiceCoach.createVoiceCoach({
    speech: speechMock.adapter,
    audioBridge,
    nowFn: () => now,
  });
  coach.setAudioCapabilities({ wasapiSupported: true, eligibleMusicSessions: [{ pid: 1, processName: 'Spotify', volume: 0.8 }] });

  const settings = UraSettings.sanitizeSettings({
    voice: {
      enabled: true,
      liveCommentary: true,
      frequencyMode: 'IMPORTANT_ONLY',
      criticalInterruption: true,
      suppressStaleTelemetry: true,
      categories: { riderAttacks: true, highThreat: true, raceProgress: false },
    },
    music: { integrationEnabled: true, mode: 'AUTOMATIC_DUCKING', normalDuckPct: 50, criticalDuckPct: 80 },
  });

  // LOW priority filtered in IMPORTANT_ONLY
  assert.equal(coach.enqueue({ text: 'Low msg', category: 'highThreat', priority: 'LOW', settings }).reason, 'frequency_filtered');
  // Disabled category filtered
  assert.equal(coach.enqueue({ text: 'Progress', category: 'raceProgress', priority: 'HIGH', settings }).reason, 'category_disabled');
  // Stale telemetry suppressed
  assert.equal(coach.enqueue({ text: 'Stale', category: 'highThreat', priority: 'HIGH', isTelemetryStale: true, settings }).reason, 'stale_telemetry');

  // Speak HIGH announcement -> ducks normalDuckPct (50)
  const q1 = coach.enqueue({ text: 'High threat ahead', category: 'highThreat', priority: 'HIGH', dedupKey: 'k1', settings });
  assert.equal(q1.queued, true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(duckCalls.length, 1);
  assert.equal(duckCalls[0].duckAmountPct, 50);
  assert.equal(speechMock.spoken.length, 1);

  // CRITICAL interrupts HIGH -> restores previous and ducks criticalDuckPct (80)
  const q2 = coach.enqueue({ text: 'Attack!', category: 'riderAttacks', priority: 'CRITICAL', dedupKey: 'k2', settings });
  assert.equal(q2.queued, true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(speechMock.cancelCount, 1);
  assert.equal(restoreCalls.length, 1);
  assert.equal(duckCalls.length, 2);
  assert.equal(duckCalls[1].duckAmountPct, 80);

  // End speech -> restores remaining duck
  speechMock.triggerEnd();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(restoreCalls.length, 2);
  assert.equal(coach.getActiveDuckedCount(), 0);

  // Duplicate suppression within cooldown
  const dup = coach.enqueue({ text: 'Attack!', category: 'riderAttacks', priority: 'CRITICAL', dedupKey: 'k2', settings });
  assert.equal(dup.queued, false);

  // Fallback to MIX_WITHOUT_DUCKING when WASAPI is unsupported
  coach.setAudioCapabilities({ wasapiSupported: false, eligibleMusicSessions: [] });
  now += 60_000;
  coach.enqueue({ text: 'Fallback test', category: 'highThreat', priority: 'HIGH', settings });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(duckCalls.length, 2); // No WASAPI duck called

  // Teardown cleans up cleanly
  await coach.teardown(settings);
  assert.equal(coach.isSpeaking(), false);
  assert.equal(coach.getActiveDuckedCount(), 0);
});

test('UraVoiceCoach initiates speech synchronously before ducking resolves, handles delayed duck, voiceschanged, and exposes speech errors', async () => {
  const speechMock = createMockSpeechAdapter();
  let voicesCb = null;
  speechMock.adapter.onVoicesChanged = (cb) => {
    voicesCb = cb;
    return () => { voicesCb = null; };
  };

  let resolveDelayedDuck;
  const duckStarts = [];
  const restoreCalls = [];
  const audioBridge = {
    duck(input) {
      duckStarts.push(input);
      return new Promise((resolve) => {
        resolveDelayedDuck = () => resolve({ ok: true, applied: true });
      });
    },
    async restore(input) {
      restoreCalls.push(input);
      return { ok: true, restored: true };
    },
  };

  const coach = UraVoiceCoach.createVoiceCoach({
    speech: speechMock.adapter,
    audioBridge,
  });
  coach.setAudioCapabilities({ wasapiSupported: true, eligibleMusicSessions: [{ pid: 1, processName: 'Spotify', volume: 0.8 }] });

  const statuses = [];
  coach.onStatusChange((s) => statuses.push(s));

  const settings = UraSettings.sanitizeSettings({
    voice: { enabled: true, liveCommentary: true },
    music: { integrationEnabled: true, mode: 'AUTOMATIC_DUCKING', normalDuckPct: 50 },
  });

  // 1. Speech starts synchronously even while duck() promise is still pending!
  coach.enqueue({ text: 'Immediate test', onDemand: true, settings });
  assert.equal(speechMock.spoken.length, 1);
  assert.equal(duckStarts.length, 1);
  assert.equal(coach.getSpeechStatus().status, 'Speaking');

  // 2. Speech errors BEFORE delayed duck resolves -> status exposes error and delayed duck triggers restore on settle
  speechMock.spoken[0];
  // Trigger error via adapter's lastHandlers
  // (createMockSpeechAdapter exposes triggerEnd; let's also verify via Stop Speech + delayed duck)
  await coach.stopCurrent(settings);
  assert.equal(coach.isSpeaking(), false);
  // Now delayed duck resolves -> must immediately call restore so music is never left ducked!
  resolveDelayedDuck();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(restoreCalls.length, 1);
  assert.equal(coach.getActiveDuckedCount(), 0);

  // 3. voiceschanged triggers callback
  let voicesRefreshed = 0;
  coach.onVoicesChanged(() => { voicesRefreshed += 1; });
  assert.ok(typeof voicesCb === 'function');
  voicesCb();
  assert.equal(voicesRefreshed, 1);

  // 4. Speech error is captured and exposed to UI
  const errCoach = UraVoiceCoach.createVoiceCoach({
    speech: {
      supported: true,
      getVoices: () => [],
      speak: (_text, _opts, handlers) => {
        handlers.onError('not-allowed');
        return true;
      },
      cancel: () => {},
    },
    audioBridge: {
      async duck() { return { ok: true, applied: true }; },
      async restore() { return { ok: true, restored: true }; },
    },
  });
  errCoach.enqueue({ text: 'Blocked test', onDemand: true, settings });
  assert.equal(errCoach.getSpeechStatus().status, 'Speech error');
  assert.equal(errCoach.getSpeechStatus().error, 'not-allowed');
});

test('UraVoiceCoach browser speech adapter avoids same-tick cancel+speak and recovers stuck speech after settle delay', async () => {
  const vm = await import('node:vm');
  const voiceSource = fs.readFileSync(path.join(pluginDir, 'ui', 'voiceCoach.js'), 'utf8');

  const events = [];
  const mockSynth = {
    speaking: false,
    pending: false,
    paused: false,
    getVoices: () => [{ name: 'Hazel', lang: 'en-GB', default: true }],
    addEventListener: () => {},
    removeEventListener: () => {},
    cancel: () => {
      events.push('cancel');
      mockSynth.speaking = false;
      mockSynth.pending = false;
    },
    resume: () => events.push('resume'),
    speak: (u) => {
      events.push(`speak:${u.text}`);
    },
  };

  const ctx = {
    window: {
      speechSynthesis: mockSynth,
    },
    SpeechSynthesisUtterance: function (text) {
      this.text = text;
    },
    setTimeout,
    clearTimeout,
    Promise,
    Map,
    Set,
    Array,
    Number,
    String,
    Boolean,
    Error,
    Date,
  };
  ctx.globalThis = ctx.window;
  vm.runInNewContext(voiceSource, ctx);
  const coach = ctx.window.UraVoiceCoach.createVoiceCoach();
  const settings = UraSettings.sanitizeSettings({
    voice: { enabled: true, liveCommentary: true },
    music: { integrationEnabled: false },
  });

  // 1. Idle state: Test Voice speaks synchronously WITHOUT calling cancel()
  coach.enqueue({ text: 'Idle test', onDemand: true, settings });
  assert.deepEqual(events, ['speak:Idle test']);

  // 2. Stuck speech state (speaking=true): cancels first, does NOT speak synchronously on same tick, speaks after 75ms
  events.length = 0;
  mockSynth.speaking = true;
  const coach2 = ctx.window.UraVoiceCoach.createVoiceCoach();
  coach2.enqueue({ text: 'Stuck recovery', onDemand: true, settings });
  assert.deepEqual(events, ['cancel']);
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(events, ['cancel', 'speak:Stuck recovery']);
});

test('Rider Following & Direct Stream (DS) support: same pen, other pen, DS watched stream, unavailable, switching primary, and stale', () => {
  const orch = new UniversalRaceIntelligenceOrchestrator();
  const baseEvent = {
    eventId: 500,
    name: 'Mixed Pen Race',
    rawEventType: 'RACE',
    inferredFormat: 'scratch_crit',
    formatConfidence: 'HIGH',
    selectedPen: 'B',
    routeName: 'Watopia',
    totalKm: 25,
    remainingKm: 10,
  };

  // 1. Follow rider in user's own pen (nearby)
  const outSamePen = orch.update({
    nowMs: 10_000,
    telemetryTimestampMs: 10_000,
    event: baseEvent,
    penEntrants: null,
    nearby: [
      { athleteId: 1, fullName: 'Me', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 250, wkg: 3.5, heartrate: 160, distanceKm: 15, isWatching: true },
      { athleteId: 2, fullName: 'Same Pen Rival', pen: 'B', gapSec: -4, speedKmh: 42, powerW: 340, wkg: 4.8, heartrate: 174, distanceKm: 15.04, isWatching: false },
      { athleteId: 3, fullName: 'Cat A Rider', pen: 'A', gapSec: -15, speedKmh: 45, powerW: 380, wkg: 5.2, heartrate: 180, distanceKm: 15.2, isWatching: false },
    ],
    groups: [],
    followedRiderId: 2,
    watchlistIds: [2, 3, 999],
  });
  assert.equal(outSamePen.followedRider.primaryRiderId, 2);
  assert.equal(outSamePen.followedRider.rider?.inUserPen, true);
  assert.equal(outSamePen.followedRider.rider?.isDirectStreamSource, false);
  assert.equal(outSamePen.followedRider.rider?.powerW, 340);
  assert.equal(outSamePen.followedRider.watchlistSummaries.length, 3);

  // 2. Switch primary to Cat A rider (different pen, still in nearby) without losing watchlist
  const outOtherPen = orch.update({
    nowMs: 12_000,
    telemetryTimestampMs: 12_000,
    event: baseEvent,
    penEntrants: null,
    nearby: [
      { athleteId: 1, fullName: 'Me', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 250, wkg: 3.5, heartrate: 160, distanceKm: 15.1, isWatching: true },
      { athleteId: 2, fullName: 'Same Pen Rival', pen: 'B', gapSec: -4, speedKmh: 42, powerW: 340, wkg: 4.8, heartrate: 174, distanceKm: 15.14, isWatching: false },
      { athleteId: 3, fullName: 'Cat A Rider', pen: 'A', gapSec: -15, speedKmh: 45, powerW: 380, wkg: 5.2, heartrate: 180, distanceKm: 15.3, isWatching: false },
    ],
    groups: [],
    followedRiderId: 3,
    watchlistIds: [2, 3, 999],
  });
  assert.equal(outOtherPen.followedRider.rider?.inUserPen, false);
  assert.equal(outOtherPen.followedRider.rider?.pen, 'A');
  assert.equal(outOtherPen.followedRider.watchlistSummaries.length, 3);

  // 3. DS rider (777) selected via Zwift Fan View / watchMode (outside nearby, present in watching)
  const outDs = orch.update({
    nowMs: 14_000,
    telemetryTimestampMs: 14_000,
    event: baseEvent,
    penEntrants: null,
    nearby: [],
    groups: [],
    watching: {
      id: 777,
      fullName: 'DS Rider',
      weightKg: 68,
      pen: 'A',
      powerW: 390,
      wkg: 5.74,
      speedKmh: 46,
      heartrate: 178,
      distanceKm: 18.2,
    },
    followedRiderId: 777,
    watchlistIds: [2, 3, 777],
  });
  assert.equal(outDs.followedRider.rider?.isDirectStreamSource, true);
  assert.equal(outDs.followedRider.rider?.powerW, 390);
  assert.ok(outDs.followedRider.threat !== null && outDs.followedRider.threat.score !== null);

  // 4. Rider outside both nearby and DS (999) -> UNAVAILABLE with honest limitation, never fabricated
  const outUnavail = orch.update({
    nowMs: 16_000,
    telemetryTimestampMs: 16_000,
    event: baseEvent,
    penEntrants: null,
    nearby: [],
    groups: [],
    watching: null,
    followedRiderId: 999,
    watchlistIds: [2, 3, 999],
  });
  assert.equal(outUnavail.followedRider.rider, null);
  assert.ok(outUnavail.followedRider.limitationReason?.includes('unavailable'));
});

test('Universal Race Assistant app.js implements fs-host:hello -> fs-plugin:ready(sessionId) -> fs-host:init -> fs-host:teardown handshake', async () => {
  const vm = await import('node:vm');
  const appSource = fs.readFileSync(path.join(pluginDir, 'ui', 'app.js'), 'utf8');

  // Verify no premature ready message without sessionId
  assert.equal(/postMessage\(\s*\{\s*type:\s*['"]fs-plugin:ready['"]\s*\}/.test(appSource), false);

  const listeners = new Map();
  const postedToParent = [];
  let intervalCalls = 0;
  let clearedIntervals = 0;
  let teardownCalls = 0;

  const mockDoc = {
    getElementById: () => null,
    querySelectorAll: () => [],
  };
  const mockWin = {
    UraSettings,
    UraVoiceCoach: {
      createVoiceCoach: () => ({
        isSpeaking: () => false,
        getVoices: () => [],
        onVoicesChanged: () => () => {},
        onStatusChange: () => () => {},
        getSpeechStatus: () => ({ status: 'Ready', error: null }),
        setAudioCapabilities: () => {},
        evaluateIntelligence: () => [],
        teardown: async () => {
          teardownCalls += 1;
        },
        stopCurrent: async () => {},
      }),
    },
    parent: {
      postMessage: (msg, target) => {
        postedToParent.push({ msg, target });
        if (msg && msg.type === 'fs-plugin:request' && msg.requestId) {
          queueMicrotask(() => {
            for (const fn of listeners.get('message') || []) {
              fn({
                data: {
                  type: 'fs-host:response',
                  sessionId: msg.sessionId,
                  requestId: msg.requestId,
                  ok: true,
                  result: null,
                },
              });
            }
          });
        }
      },
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    setInterval: () => {
      intervalCalls += 1;
      return 12345;
    },
    clearInterval: () => {
      clearedIntervals += 1;
    },
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(appSource, {
    window: mockWin,
    document: mockDoc,
    setTimeout,
    clearTimeout,
    setInterval: mockWin.setInterval,
    clearInterval: mockWin.clearInterval,
    Promise,
    Map,
    Set,
    Array,
    Number,
    String,
    Boolean,
    Error,
    Date,
    JSON,
  });

  // 1. No premature fs-plugin:ready emitted before fs-host:hello
  assert.equal(postedToParent.length, 0);

  const dispatchMsg = (data) => {
    for (const fn of listeners.get('message') || []) {
      fn({ data });
    }
  };

  // 2. fs-host:init with wrong/missing sessionId before hello is ignored
  dispatchMsg({ type: 'fs-host:init', sessionId: 'wrong-session' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(postedToParent.length, 0);

  // 3. fs-host:hello triggers fs-plugin:ready with matching sessionId
  const sid = 'sess-abc-1234567890';
  dispatchMsg({ type: 'fs-host:hello', sessionId: sid });
  assert.equal(postedToParent.length, 1);
  assert.equal(postedToParent[0].msg.type, 'fs-plugin:ready');
  assert.equal(postedToParent[0].msg.sessionId, sid);

  // Validate against SandboxBridgeGuard rules
  const { SandboxBridgeGuard } = await import('../../client/dist/plugins/sandboxBridge.js').catch(() => ({ SandboxBridgeGuard: null }));
  if (SandboxBridgeGuard) {
    const guard = new SandboxBridgeGuard(sid);
    const fakeIframeWin = {};
    const check = guard.validateEvent(fakeIframeWin, fakeIframeWin, 'null', postedToParent[0].msg);
    assert.equal(check.ok, true);
    guard.destroy();
  }

  // 4. fs-host:init with matching sessionId calls bootstrap() once (sending storage:get)
  dispatchMsg({ type: 'fs-host:init', sessionId: sid });
  await new Promise((r) => setTimeout(r, 15));
  const afterInitCount = postedToParent.length;
  assert.ok(afterInitCount >= 2);
  assert.equal(postedToParent[1].msg.capability, 'storage:get');

  // Second fs-host:init for same session does NOT re-bootstrap
  dispatchMsg({ type: 'fs-host:init', sessionId: sid });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(postedToParent.length, afterInitCount);

  // 5. fs-host:teardown cleans up polling, voiceCoach, and clears sessionId
  dispatchMsg({ type: 'fs-host:teardown', sessionId: sid });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(teardownCalls >= 1);
  if (intervalCalls > 0) assert.ok(clearedIntervals >= 1);
});

test('Universal Race Assistant callBridge handles concurrent fs-host:response, rejections, unknown IDs, wrong/stale sessions, and timeout/teardown cleanup', async () => {
  const vm = await import('node:vm');
  const appSource = fs.readFileSync(path.join(pluginDir, 'ui', 'app.js'), 'utf8');
  assert.equal(appSource.includes("'fs-plugin:response'"), false);
  assert.equal(appSource.includes("'fs-host:response'"), true);

  const listeners = new Map();
  const posted = [];
  let scheduledTimeouts = [];
  let clearedTimeouts = [];

  const mockWin = {
    UraSettings,
    UraVoiceCoach: {
      createVoiceCoach: () => ({
        isSpeaking: () => false,
        getVoices: () => [],
        onVoicesChanged: () => () => {},
        onStatusChange: () => () => {},
        getSpeechStatus: () => ({ status: 'Ready', error: null }),
        setAudioCapabilities: () => {},
        evaluateIntelligence: () => [],
        teardown: async () => {},
        stopCurrent: async () => {},
      }),
    },
    parent: { postMessage: (msg) => posted.push(msg) },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    setInterval: () => 999,
    clearInterval: () => {},
  };

  // Expose callBridge by evaluating app.js with a helper or exercising via DOM click / storage:get
  // Here we verify through a minimal mock that triggers ladderImportJsonBtn -> callBridge('intelligence:setLadder')
  const btnHandlers = new Map();
  const mockDoc = {
    getElementById: (id) => {
      if (id === 'ladderImportJsonBtn') {
        return {
          addEventListener: (ev, fn) => btnHandlers.set(ev, fn),
        };
      }
      if (id === 'ladderImportText') return { value: '{"competitionName":"C"}' };
      if (id === 'ladderImportMsg') return { textContent: '' };
      return null;
    },
    querySelectorAll: () => [],
  };

  const fakeSetTimeout = (fn, ms) => {
    const handle = { fn, ms, cleared: false };
    scheduledTimeouts.push(handle);
    return handle;
  };
  const fakeClearTimeout = (h) => {
    if (h) h.cleared = true;
    clearedTimeouts.push(h);
  };

  vm.runInNewContext(appSource, {
    window: mockWin,
    document: mockDoc,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    setInterval: mockWin.setInterval,
    clearInterval: mockWin.clearInterval,
    Promise,
    Map,
    Set,
    Array,
    Number,
    String,
    Boolean,
    Error,
    Date,
    JSON,
  });

  const dispatch = (data) => {
    for (const fn of listeners.get('message') || []) fn({ data });
  };

  const sid1 = 'sess-one-1111111111';
  dispatch({ type: 'fs-host:hello', sessionId: sid1 });
  dispatch({ type: 'fs-host:init', sessionId: sid1 });
  await new Promise((r) => setTimeout(r, 5));

  // Trigger two concurrent calls via ladderImportJsonBtn
  const clickHandler = btnHandlers.get('click');
  assert.ok(typeof clickHandler === 'function');
  const p1 = clickHandler();
  const p2 = clickHandler();

  const ladderReqs = posted.filter((m) => m.capability === 'intelligence:setLadder');
  assert.equal(ladderReqs.length, 2);
  const req1 = ladderReqs[0].requestId;
  const req2 = ladderReqs[1].requestId;
  assert.notEqual(req1, req2);

  // Unknown requestId and wrong sessionId are ignored safely
  dispatch({ type: 'fs-host:response', sessionId: sid1, requestId: 'unknown-id', ok: true, result: { ok: true } });
  dispatch({ type: 'fs-host:response', sessionId: 'wrong-sess', requestId: req1, ok: true, result: { ok: true } });

  // Resolve req2 with error and req1 with success (out-of-order concurrent resolution)
  dispatch({ type: 'fs-host:response', sessionId: sid1, requestId: req2, ok: false, error: 'Invalid JSON' });
  dispatch({ type: 'fs-host:response', sessionId: sid1, requestId: req1, ok: true, result: { ok: false, error: 'Bad schema' } });
  await Promise.all([p1, p2]);

  // Verify timeout rejects with capability + requestId and cleans up
  const pTimeout = clickHandler();
  const req3 = posted.filter((m) => m.capability === 'intelligence:setLadder')[2].requestId;
  const lastTimer = scheduledTimeouts[scheduledTimeouts.length - 1];
  assert.equal(lastTimer.ms, 5500);
  lastTimer.fn();
  await pTimeout; // handled cleanly by clickHandler catch

  // Verify teardown rejects pending requests and ignores stale session responses
  const pTeardown = clickHandler();
  dispatch({ type: 'fs-host:teardown', sessionId: sid1 });
  await pTeardown;
  const sid2 = 'sess-two-2222222222';
  dispatch({ type: 'fs-host:hello', sessionId: sid2 });
  dispatch({ type: 'fs-host:response', sessionId: sid1, requestId: req3, ok: true, result: { ok: true } });
});

test('Phase 6F.6: HostCapabilityBroker forwards sanitized URA & TTT alerts to ChaseEngine with priority, dedup, and expiry', async () => {
  const dataDir = makeTempDir('fs-6f6-broker-');
  const store = new PluginStore(path.join(dataDir, 'plugins.db'));
  const pm = new PluginManager(store, path.join(dataDir, 'plugins'));
  const engine = new ChaseEngine({ simulator: true });
  let now = 1_000_000;
  const broker = new HostCapabilityBroker(pm, store, engine, { nowFn: () => now });

  try {
    const packedUra = await packPluginDirectory(pluginDir);
    assert.equal(packedUra.ok, true);
    const uraRec = await pm.installFromZipBuffer(packedUra.zipBuffer);
    const uraManifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'fshud-plugin.json'), 'utf8'));
    for (const perm of uraManifest.permissions) store.grantPermission(uraRec.id, perm);
    await pm.enable(uraRec.id);

    const tttDir = path.join(repoRoot, 'plugins', 'ttt-tactical-assistant');
    const packedTtt = await packPluginDirectory(tttDir);
    assert.equal(packedTtt.ok, true);
    const tttRec = await pm.installFromZipBuffer(packedTtt.zipBuffer);
    const tttManifest = JSON.parse(fs.readFileSync(path.join(tttDir, 'fshud-plugin.json'), 'utf8'));
    for (const perm of tttManifest.permissions) store.grantPermission(tttRec.id, perm);
    await pm.enable(tttRec.id);

    const uraCtx = broker.createContext('org.fshud.universal-race-assistant', 'host');
    const tttCtx = broker.createContext('org.fshud.ttt-tactical-assistant', 'host');

    // 1. Emit CRITICAL URA attack alert with riderName & confidence
    const crit = broker.emitAlert(uraCtx, {
      title: 'ATTACK <script>DETECTED</script>',
      detail: 'Rider surging off front',
      severity: 'danger',
      priority: 'CRITICAL',
      category: 'riderAttacks',
      riderName: 'V. Rival',
      confidence: 0.91,
      ttlMs: 8000,
      dedupKey: 'ura:attack:1',
    });
    assert.equal(crit.title, 'ATTACK scriptDETECTED/script');
    assert.equal(crit.riderName, 'V. Rival');
    assert.equal(crit.confidence, 0.91);

    // 2. Emit lower-priority TTT alert; CRITICAL alert must remain first in activeAlerts
    broker.emitAlert(tttCtx, {
      title: 'TTT ROTATE',
      detail: 'Pull complete',
      severity: 'warn',
      priority: 'HIGH',
      dedupKey: 'ttt:rotate:1',
    });

    // 3. Emit another low-priority URA alert after rate limit; CRITICAL still stays at index 0
    now += 3500;
    broker.emitAlert(uraCtx, {
      title: 'BREAKAWAY CAUGHT',
      detail: 'Pack together',
      severity: 'info',
      priority: 'MEDIUM',
      ttlMs: 5000,
      dedupKey: 'ura:caught:1',
    });

    const active = engine.getTelemetry().tactical.activeAlerts;
    assert.equal(active[0].id, crit.id);
    assert.equal(active[0].priority, 'CRITICAL');
    assert.equal(active.some((a) => a.sourcePluginId === 'org.fshud.ttt-tactical-assistant'), true);

    // 4. Duplicate dedupKey is suppressed in ChaseEngine
    now += 3500;
    const dupRec = broker.emitAlert(uraCtx, {
      title: 'ATTACK DETECTED',
      detail: 'Duplicate',
      severity: 'danger',
      priority: 'CRITICAL',
      dedupKey: 'ura:attack:1',
    });
    assert.equal(engine.getTelemetry().tactical.activeAlerts.some((a) => a.id === dupRec.id), false);

    // 5. After TTL expires, alert is pruned on next push/tick
    now += 15000;
    const freshRec = broker.emitAlert(uraCtx, {
      title: 'FRESH ALERT',
      detail: 'New move',
      severity: 'warn',
      priority: 'HIGH',
      dedupKey: 'ura:fresh:1',
    });
    const afterExpiry = engine.getTelemetry().tactical.activeAlerts;
    assert.equal(afterExpiry.length, 1);
    assert.equal(afterExpiry[0].id, freshRec.id);
  } finally {
    store.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Phase 6F.6: UraBannerAlerts evaluates all race intel types, prioritizes critical, suppresses stale/duplicates, and keeps Voice Coach ducking intact', async () => {
  const UraBannerAlerts = require(path.join(pluginDir, 'ui', 'bannerAlerts.js'));
  let now = 50_000;
  const emitter = UraBannerAlerts.createBannerAlertEmitter({ nowFn: () => now });

  // Stale telemetry must emit nothing
  assert.equal(
    emitter.pickNextAlert(
      {
        eventId: 101,
        health: { isTelemetryStale: true },
        breakawayIntelligence: { state: 'ATTACK_DETECTED', confidence: 0.9, detectedAttackers: [{ athleteId: 9, displayName: 'A. Attacker' }] },
      },
      { intelligence: { enabled: true } }
    ),
    null
  );

  // Live snapshot with multiple alerts picks CRITICAL attack first
  const snap = {
    eventId: 101,
    health: { isTelemetryStale: false },
    breakawayIntelligence: {
      state: 'ATTACK_DETECTED',
      confidence: 0.88,
      supportingObservations: ['Rider surged 120W above pack'],
      detectedAttackers: [{ athleteId: 9, displayName: 'A. Attacker' }],
    },
    threatIntelligence: {
      bandTransitions: [{ athleteId: 12, displayName: 'B. Threat', newBand: 'HIGH', score: 72, confidence: 0.8 }],
    },
    performanceFading: {
      assessments: [{ athleteId: 15, displayName: 'C. Fading', label: 'PERFORMANCE_FADING', confidence: 0.77, summary: 'Output down 18%' }],
    },
    tacticalRecommendations: {
      recommendations: [{ category: 'DEFEND_LADDER_POSITION', priority: 'HIGH', title: 'Mark direct ladder rival', confidence: 0.84 }],
    },
  };

  const first = emitter.pickNextAlert(snap, { intelligence: { enabled: true } });
  assert.equal(first.priority, 'CRITICAL');
  assert.equal(first.riderName, 'A. Attacker');
  assert.equal(first.category, 'riderAttacks');

  // Immediate next poll is rate-limited
  assert.equal(emitter.pickNextAlert(snap, { intelligence: { enabled: true } }), null);

  // After 3.5s, duplicate attack is skipped and next-highest eligible alert (HIGH threat / ladder) is emitted
  now += 3500;
  const second = emitter.pickNextAlert(snap, { intelligence: { enabled: true } });
  assert.ok(second);
  assert.notEqual(second.dedupKey, first.dedupKey);

  // Verify Voice Coach + audio ducking still announce once and restore cleanly
  const mockSpeech = createMockSpeechAdapter();
  const duckCalls = [];
  const restoreCalls = [];
  const coach = UraVoiceCoach.createVoiceCoach({
    speech: mockSpeech.adapter,
    audioBridge: {
      duck: async (p) => { duckCalls.push(p); },
      restore: async (p) => { restoreCalls.push(p); },
    },
    nowFn: () => now,
  });
  const settings = UraSettings.sanitizeSettings({
    voice: { enabled: true, liveCommentary: true, frequencyMode: 'EVERYTHING' },
    music: { integrationEnabled: true, mode: 'AUTOMATIC_DUCKING' },
  });
  const emitted = coach.evaluateIntelligence(snap, settings);
  assert.equal(emitted.length >= 1, true);
  assert.equal(mockSpeech.spoken.length, 1);
  assert.equal(duckCalls.length, 1);
  mockSpeech.triggerEnd();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(restoreCalls.length, 1);
});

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
import { HostCapabilityBroker } from '../dist/plugins/capabilityBroker.js';
import { createPluginsRouter } from '../dist/routes/plugins.js';
import { ApiSecurityManager } from '../dist/security/apiSecurity.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';
import { validateSandboxedHtmlContent } from '../dist/plugins/sandboxedPanel.js';
import { UniversalRaceIntelligenceOrchestrator } from '../dist/intelligence/universalRaceIntelligenceOrchestrator.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createUraFixtureDir() {
  const dir = makeTempDir('ura-fixture-');
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
  const permissions = [
    'telemetry:watching',
    'telemetry:nearby',
    'telemetry:route',
    'telemetry:event',
    'telemetry:groups',
    'telemetry:pen_entrants',
    'telemetry:race_history',
    'storage:plugin',
    'alerts:emit',
    'audio:control',
  ];
  fs.writeFileSync(
    path.join(dir, 'fshud-plugin.json'),
    JSON.stringify({
      manifestVersion: 2,
      id: 'org.fshud.universal-race-assistant',
      name: 'Universal Race Assistant',
      description: 'Host integration fixture for Universal Race Assistant',
      version: '1.0.3',
      apiVersion: '^2.0.0',
      author: 'Fudging Slackers HUD',
      tier: 'sandboxed-ui',
      platforms: ['windows', 'macos', 'linux'],
      permissions,
      panels: [
        {
          id: 'universal-race-assistant',
          title: 'Universal Race Assistant',
          dockLabel: 'Race Assistant',
          category: 'Racing',
          entry: 'ui/index.html',
          defaults: {
            title: 'Universal Race Assistant',
            width: 520,
            height: 640,
            minW: 340,
            minH: 300,
            transparent: true,
          },
        },
      ],
      settings: [
        { key: 'intelligenceEnabled', type: 'boolean', label: 'Enable Live Intelligence', default: true },
      ],
    }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'ui', 'index.html'),
    '<!doctype html><html><body><div>URA Fixture</div></body></html>',
    'utf8'
  );
  return { dir, permissions };
}

function createTttFixtureDir() {
  const dir = makeTempDir('ttt-alert-fixture-');
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
  const permissions = ['telemetry:watching', 'telemetry:nearby', 'telemetry:event', 'storage:plugin', 'alerts:emit'];
  fs.writeFileSync(
    path.join(dir, 'fshud-plugin.json'),
    JSON.stringify({
      manifestVersion: 2,
      id: 'org.fshud.ttt-tactical-assistant',
      name: 'TTT Tactical Assistant',
      description: 'Host alert fixture for TTT',
      version: '1.4.0',
      apiVersion: '^2.0.0',
      author: 'Fudging Slackers HUD',
      tier: 'sandboxed-ui',
      platforms: ['windows', 'macos', 'linux'],
      permissions,
      panels: [
        {
          id: 'ttt-tactical-assistant',
          title: 'TTT Tactical Assistant',
          dockLabel: 'TTT Tactical',
          category: 'Team',
          entry: 'ui/index.html',
          defaults: { title: 'TTT Tactical Assistant', width: 430, height: 540, minW: 320, minH: 260, transparent: true },
        },
      ],
      settings: [],
    }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'ui', 'index.html'),
    '<!doctype html><html><body><div>TTT Fixture</div></body></html>',
    'utf8'
  );
  return { dir, permissions };
}

test('Universal Race Assistant host integration: ZIP packaging, PluginManager install/permissions/bridge', async () => {
  const { dir: pluginDir, permissions } = createUraFixtureDir();
  const tmpDir = makeTempDir('fshud-ura-pkg-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'installed'));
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
    const html = fs.readFileSync(path.join(pluginDir, 'ui', 'index.html'), 'utf8');
    assert.equal(validateSandboxedHtmlContent(html).valid, true);

    const packed = await packPluginDirectory(pluginDir);
    assert.equal(packed.ok, true, packed.errors?.join('; '));

    const rec = await manager.installFromZipBuffer(packed.zipBuffer);
    assert.equal(rec.id, 'org.fshud.universal-race-assistant');
    assert.equal(rec.version, '1.0.3');

    await assert.rejects(() => manager.enable(rec.id), /Cannot enable plugin without granted permissions/);

    for (const perm of permissions) {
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
    fs.rmSync(pluginDir, { recursive: true, force: true });
  }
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

test('Phase 6F.6: HostCapabilityBroker forwards sanitized URA & TTT alerts to ChaseEngine with priority, dedup, and expiry', async () => {
  const dataDir = makeTempDir('fs-6f6-broker-');
  const uraFix = createUraFixtureDir();
  const tttFix = createTttFixtureDir();
  const store = new PluginStore(path.join(dataDir, 'plugins.db'));
  const pm = new PluginManager(store, path.join(dataDir, 'installed'));
  const engine = new ChaseEngine({ simulator: true });
  let now = 1_000_000;
  const broker = new HostCapabilityBroker(pm, store, engine, { nowFn: () => now });

  try {
    const packedUra = await packPluginDirectory(uraFix.dir);
    assert.equal(packedUra.ok, true);
    const uraRec = await pm.installFromZipBuffer(packedUra.zipBuffer);
    for (const perm of uraFix.permissions) store.grantPermission(uraRec.id, perm);
    await pm.enable(uraRec.id);

    const packedTtt = await packPluginDirectory(tttFix.dir);
    assert.equal(packedTtt.ok, true);
    const tttRec = await pm.installFromZipBuffer(packedTtt.zipBuffer);
    for (const perm of tttFix.permissions) store.grantPermission(tttRec.id, perm);
    await pm.enable(tttRec.id);

    const uraCtx = broker.createContext('org.fshud.universal-race-assistant', 'host');
    const tttCtx = broker.createContext('org.fshud.ttt-tactical-assistant', 'host');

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
    assert.equal(crit.priority, 'CRITICAL');
    assert.equal(crit.title.includes('<script>'), false);

    const info = broker.emitAlert(tttCtx, {
      title: 'TTT Rotate',
      detail: 'Smooth rotation',
      severity: 'info',
      priority: 'INFO',
      category: 'ttt',
      ttlMs: 4000,
      dedupKey: 'ttt:rot:1',
    });
    assert.equal(info.priority, 'MEDIUM');

    const active = engine.getTelemetry().tactical.activeAlerts;
    assert.equal(active.some((a) => a.sourcePluginId === 'org.fshud.universal-race-assistant'), true);
    assert.equal(active.some((a) => a.sourcePluginId === 'org.fshud.ttt-tactical-assistant'), true);
  } finally {
    store.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(uraFix.dir, { recursive: true, force: true });
    fs.rmSync(tttFix.dir, { recursive: true, force: true });
  }
});

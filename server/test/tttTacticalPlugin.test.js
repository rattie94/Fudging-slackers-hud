import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChaseEngine } from '../dist/chase/engine.js';
import { buildUniversalEventContext } from '../dist/providers/universalEvent.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { HostCapabilityBroker } from '../dist/plugins/capabilityBroker.js';
import { validatePluginDirectory, packPluginDirectory } from '../dist/plugins/pluginPackager.js';
import {
  PANEL_REGISTRY,
  getRegisteredPluginPanels,
  buildPluginPanelId,
} from '../dist/plugins/panelRegistry.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createTttFixtureDir(version = '1.4.0', permissions = [
  'telemetry:watching',
  'telemetry:nearby',
  'telemetry:event',
  'storage:plugin',
  'alerts:emit',
  'squad:sync',
]) {
  const dir = makeTempDir(`ttt-fixture-${version}-`);
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'fshud-plugin.json'),
    JSON.stringify({
      manifestVersion: 2,
      id: 'org.fshud.ttt-tactical-assistant',
      name: 'TTT Tactical Assistant',
      description: 'Host integration fixture for TTT Tactical Assistant',
      version,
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
          defaults: {
            title: 'TTT Tactical Assistant',
            width: 430,
            height: 540,
            minW: 320,
            minH: 260,
            transparent: true,
          },
        },
      ],
      settings: [
        { key: 'defaultTeamName', type: 'string', label: 'Default Team Name', default: 'TTT Squad' },
      ],
    }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(dir, 'ui', 'index.html'),
    '<!doctype html><html><body><div>TTT Fixture</div></body></html>',
    'utf8'
  );
  return dir;
}

test('TTT Tactical Assistant manifest validates, packs cleanly, and coexists with legacy ttt panel', async () => {
  const fixtureDir = createTttFixtureDir('1.4.0');
  try {
    const validation = validatePluginDirectory(fixtureDir);
    assert.equal(validation.valid, true, `Validation errors: ${validation.errors.join('; ')}`);
    assert.equal(validation.manifest.id, 'org.fshud.ttt-tactical-assistant');
    assert.equal(validation.manifest.tier, 'sandboxed-ui');
    assert.deepEqual(validation.manifest.permissions, [
      'telemetry:watching',
      'telemetry:nearby',
      'telemetry:event',
      'storage:plugin',
      'alerts:emit',
      'squad:sync',
    ]);

    const packResult = await packPluginDirectory(fixtureDir);
    assert.equal(packResult.ok, true, `Pack errors: ${(packResult.errors || []).join('; ')}`);
    assert.ok(packResult.zipBuffer && packResult.zipBuffer.length > 200);
    assert.match(packResult.sha256, /^[a-f0-9]{64}$/);

    const legacyTtt = PANEL_REGISTRY.find((p) => p.id === 'ttt');
    assert.ok(legacyTtt, 'Legacy ttt entry remains in PANEL_REGISTRY for backward compatibility');
    assert.equal(legacyTtt.includeInCatalog, false, 'Legacy ttt must be hidden from panel catalog');
    assert.equal(legacyTtt.includeInDockMenu, false, 'Legacy ttt must be hidden from dock menu');
    assert.equal(PANEL_REGISTRY.some((p) => p.id === 'ttt-tactical-assistant'), false);
  } finally {
    fs.rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test('TTT Tactical Assistant lifecycle: install, permissions, enable, storage, disable, upgrade, rollback, uninstall', async () => {
  const tmpDir = makeTempDir('ttt-plugin-test-');
  const dir100 = createTttFixtureDir('1.0.0', ['telemetry:watching', 'telemetry:nearby', 'telemetry:event', 'storage:plugin', 'alerts:emit']);
  const dir110 = createTttFixtureDir('1.1.0', ['telemetry:watching', 'telemetry:nearby', 'telemetry:event', 'storage:plugin', 'alerts:emit']);
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'installed'));
  const broker = new HostCapabilityBroker(manager, store, null);

  try {
    const zipV100 = (await packPluginDirectory(dir100)).zipBuffer;
    const zipV110 = (await packPluginDirectory(dir110)).zipBuffer;

    const installed = await manager.installFromZipBuffer(zipV100);
    assert.equal(installed.id, 'org.fshud.ttt-tactical-assistant');
    assert.equal(installed.version, '1.0.0');
    assert.equal(installed.enabled, false);

    for (const perm of ['telemetry:watching', 'telemetry:nearby', 'telemetry:event', 'storage:plugin', 'alerts:emit']) {
      store.grantPermission(installed.id, perm);
    }

    const enabled = await manager.enable(installed.id);
    assert.equal(enabled.enabled, true);
    const expectedPanelId = buildPluginPanelId(installed.id, 'ttt-tactical-assistant');
    assert.equal(
      getRegisteredPluginPanels().filter((p) => p.id === expectedPanelId).length,
      1,
      'Exactly one dynamic panel should be registered when enabled'
    );

    const ctx = broker.createContext(installed.id, 'host');
    broker.setStorageItem(ctx, 'tttConfig', { teamName: 'Alpha Squad', targetTeamSize: 6 });
    assert.deepEqual(broker.getStorageItem(ctx, 'tttConfig'), { teamName: 'Alpha Squad', targetTeamSize: 6 });

    const alertRes = broker.emitAlert(ctx, {
      title: 'TTT Rider Dropping',
      detail: 'Rider 4 dropped',
      severity: 'danger',
    });
    assert.equal(alertRes.pluginId, installed.id);

    const upgraded = await manager.installFromZipBuffer(zipV110, { allowUpdate: true });
    assert.equal(upgraded.id, installed.id);
    assert.equal(upgraded.version, '1.1.0');
    assert.equal(upgraded.enabled, true);
    assert.equal(getRegisteredPluginPanels().filter((p) => p.id === expectedPanelId).length, 1);
    const ctxAfterUpgrade = broker.createContext(installed.id, 'host');
    assert.deepEqual(broker.getStorageItem(ctxAfterUpgrade, 'tttConfig'), { teamName: 'Alpha Squad', targetTeamSize: 6 });

    const rolledBack = await manager.rollback(installed.id);
    assert.equal(rolledBack.version, '1.0.0');
    const ctxAfterRollback = broker.createContext(installed.id, 'host');
    assert.deepEqual(broker.getStorageItem(ctxAfterRollback, 'tttConfig'), { teamName: 'Alpha Squad', targetTeamSize: 6 });

    await manager.disable(installed.id);
    assert.equal(getRegisteredPluginPanels().some((p) => p.id === expectedPanelId), false);

    await manager.uninstall(installed.id);
    assert.equal(store.getPlugin(installed.id), null);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(dir100, { recursive: true, force: true });
    fs.rmSync(dir110, { recursive: true, force: true });
  }
});

test('Phase 6D.3A: Tier 2 telemetry snapshot forwards telemetry:event and revoking permission omits event', async () => {
  const tmpDir = makeTempDir('ttt-event-bridge-');
  const dir130 = createTttFixtureDir('1.3.0', ['telemetry:watching', 'telemetry:nearby', 'telemetry:event', 'storage:plugin', 'alerts:emit']);
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'installed'));
  const chase = new ChaseEngine();
  const broker = new HostCapabilityBroker(manager, store, chase);

  try {
    const zip130 = (await packPluginDirectory(dir130)).zipBuffer;
    const installed = await manager.installFromZipBuffer(zip130);
    for (const p of ['telemetry:watching', 'telemetry:nearby', 'telemetry:event', 'storage:plugin', 'alerts:emit']) {
      store.grantPermission(installed.id, p);
    }
    await manager.enable(installed.id);
    const ctx = broker.createContext(installed.id, 'host');

    let tel = broker.getTelemetrySnapshot(ctx);
    assert.equal(tel.event, null);

    chase.setActiveEventContext(
      buildUniversalEventContext(
        {
          id: 9100,
          name: 'WTRL TTT Thursday',
          eventStart: '2026-12-26T18:30:00Z',
          eventType: 'TEAM_TIME_TRIAL',
          subgroups: [
            { id: 1, subgroupLabel: 'A', name: 'Pen A', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '2026-12-26T18:30:00Z', delaySeconds: 0, totalEntrantCount: 25 },
            { id: 2, subgroupLabel: 'B', name: 'Pen B', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '2026-12-26T18:35:00Z', delaySeconds: 300, totalEntrantCount: 40 },
          ],
        },
        'A',
        'Tempus Fugit'
      )
    );
    tel = broker.getTelemetrySnapshot(ctx);
    assert.equal(tel.event?.inferredFormat, 'ttt');
    assert.equal(tel.event?.formatConfidence, 'HIGH');
    assert.equal(tel.event?.selectedPen, 'A');

    chase.setActiveEventContext(null);
    assert.equal(broker.getTelemetrySnapshot(ctx).event, null);

    store.revokePermission(installed.id, 'telemetry:event');
    assert.equal('event' in broker.getTelemetrySnapshot(ctx), false);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(dir130, { recursive: true, force: true });
  }
});

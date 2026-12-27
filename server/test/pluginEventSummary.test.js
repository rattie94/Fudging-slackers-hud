import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { HostCapabilityBroker } from '../dist/plugins/capabilityBroker.js';
import { ChaseEngine } from '../dist/chase/engine.js';
import { buildUniversalEventContext } from '../dist/providers/universalEvent.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createTestPluginDir(rootDir, id, permissions) {
  const dir = path.join(rootDir, id);
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'ui', 'index.html'),
    '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Test</title></head><body><div>OK</div></body></html>'
  );
  fs.writeFileSync(
    path.join(dir, 'fshud-plugin.json'),
    JSON.stringify({
      manifestVersion: 2,
      id,
      name: `Plugin ${id}`,
      description: 'Test plugin',
      version: '1.0.0',
      apiVersion: '^2.0.0',
      author: 'Test',
      tier: 'sandboxed-ui',
      platforms: ['windows'],
      permissions,
      settings: [],
      panels: [
        {
          id: 'main',
          title: 'Main',
          dockLabel: 'Main',
          category: 'Mod',
          entry: 'ui/index.html',
          defaults: { title: 'Main', width: 320, height: 240, minW: 200, minH: 150 },
        },
      ],
    })
  );
  return dir;
}

test('telemetry:event is denied by default, granted explicitly, and revoked immediately', async () => {
  const tmpDir = makeTempDir('plugin-event-cap-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const broker = new HostCapabilityBroker(manager, store, engine);

  try {
    const srcA = createTestPluginDir(tmpDir, 'com.test.event-reader', ['telemetry:watching', 'telemetry:event']);
    const srcB = createTestPluginDir(tmpDir, 'com.test.legacy-watcher', ['telemetry:watching']);
    const zipA = await packPluginDirectory(srcA);
    assert.equal(zipA.ok, true, (zipA.errors || []).join('; '));
    const zipB = await packPluginDirectory(srcB);
    assert.equal(zipB.ok, true, (zipB.errors || []).join('; '));
    await manager.installFromZipBuffer(zipA.zipBuffer);
    await manager.installFromZipBuffer(zipB.zipBuffer);

    // Grant telemetry:watching + telemetry:event to A (required to enable), and only telemetry:watching to B
    store.grantPermission('com.test.event-reader', 'telemetry:watching');
    store.grantPermission('com.test.event-reader', 'telemetry:event');
    store.grantPermission('com.test.legacy-watcher', 'telemetry:watching');
    await manager.enable('com.test.event-reader');
    await manager.enable('com.test.legacy-watcher');

    engine.setActiveEventContext(
      buildUniversalEventContext({
        id: 7001,
        name: 'Crit\x00 Race\nEvening',
        eventStart: '2026-12-26T18:30:00Z',
        eventType: 'RACE',
        subgroups: [
          { id: 11, subgroupLabel: 'C', name: 'Pen C', routeId: 5, distanceInMeters: 25000, laps: 5, eventSubgroupStart: '2026-12-26T18:30:00Z', delaySeconds: 0, totalEntrantCount: 42 },
        ],
      }, 'C', 'Crit City', 12)
    );
    engine.addRosterRider({ id: 99999, name: 'Private Rider Name', pen: 'C', weightKg: 68 });

    const ctxA = broker.createContext('com.test.event-reader', 'host');
    const ctxB = broker.createContext('com.test.legacy-watcher', 'host');

    // Legacy plugin without telemetry:event is denied by default and omits event from telemetry snapshot
    assert.throws(() => broker.getEventSummary(ctxB), /Permission denied/);
    const telB = broker.getTelemetrySnapshot(ctxB);
    assert.ok(telB.watching);
    assert.equal('event' in telB, false);

    // Authorised plugin receives sanitized summary without personal entrant info or credentials
    const summary = broker.getEventSummary(ctxA);
    assert.ok(summary);
    assert.equal(summary.eventId, 7001);
    assert.equal(summary.name, 'Crit  Race Evening'); // control chars stripped
    assert.equal(summary.inferredFormat, 'scratch_crit');
    assert.equal(summary.subgroups[0].entrantCount, 42);
    const serialized = JSON.stringify(summary);
    assert.equal(serialized.includes('Private Rider Name'), false);
    assert.equal(serialized.includes('99999'), false);

    // Revocation takes effect immediately
    store.revokePermission('com.test.event-reader', 'telemetry:event');
    assert.throws(() => broker.getEventSummary(ctxA), /Permission denied/);
    assert.equal('event' in broker.getTelemetrySnapshot(ctxA), false);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('subscribeEventSummary emits updates on change, handles clearing, and stops on disable/uninstall', async () => {
  const tmpDir = makeTempDir('plugin-event-sub-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const broker = new HostCapabilityBroker(manager, store, engine);

  try {
    const src = createTestPluginDir(tmpDir, 'com.test.event-sub', ['telemetry:event']);
    const zip = await packPluginDirectory(src);
    assert.equal(zip.ok, true, (zip.errors || []).join('; '));
    await manager.installFromZipBuffer(zip.zipBuffer);
    store.grantPermission('com.test.event-sub', 'telemetry:event');
    await manager.enable('com.test.event-sub');

    const ctx = broker.createContext('com.test.event-sub', 'host');
    const seen = [];
    const unsub = broker.subscribeEventSummary(ctx, (s) => seen.push(s), 250);

    // Initial state: no active event (null)
    assert.equal(seen.length, 1);
    assert.equal(seen[0], null);

    // Select events and wait past 250ms poll interval
    for (const [idx, fmt] of [
      ['TEAM_TIME_TRIAL', 'WTRL TTT'],
      ['TIME_TRIAL', 'Solo ITT'],
    ].entries()) {
      engine.setActiveEventContext(
        buildUniversalEventContext({ id: 8000 + idx, name: fmt[1], eventStart: '', eventType: fmt[0], subgroups: [] })
      );
      await new Promise((r) => setTimeout(r, 290));
    }
    assert.equal(seen.length, 3);
    assert.equal(seen[1].inferredFormat, 'ttt');
    assert.equal(seen[2].inferredFormat, 'itt');

    // Clear active event -> explicit null
    engine.setActiveEventContext(null);
    await new Promise((r) => setTimeout(r, 290));
    assert.equal(seen.at(-1), null);

    // Disable stops context & subscription
    await manager.disable('com.test.event-sub');
    assert.throws(() => broker.getEventSummary(ctx), /disabled|not enabled|expired/i);

    unsub();

    // Fresh engine (simulating server restart) has no stale activeEvent
    const freshEngine = new ChaseEngine();
    assert.equal(freshEngine.getTelemetry().activeEvent, null);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

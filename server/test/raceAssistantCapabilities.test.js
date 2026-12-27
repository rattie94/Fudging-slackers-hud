import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { ChaseEngine } from '../dist/chase/engine.js';
import { RaceIntelStore } from '../dist/storage/raceIntelStore.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { HostCapabilityBroker } from '../dist/plugins/capabilityBroker.js';
import { createPluginsRouter } from '../dist/routes/plugins.js';
import { ApiSecurityManager } from '../dist/security/apiSecurity.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function createInstalledSandboxPlugin(tmpDir, manager, store, id = 'org.fshud.test-race-assist') {
  const srcDir = path.join(tmpDir, 'src-' + id);
  fs.mkdirSync(path.join(srcDir, 'ui'), { recursive: true });
  fs.writeFileSync(
    path.join(srcDir, 'fshud-plugin.json'),
    JSON.stringify({
      manifestVersion: 2,
      id,
      name: 'Test Race Assist',
      description: 'Test plugin for 6F.1 capabilities',
      version: '1.0.0',
      apiVersion: '^2.0.0',
      author: 'Test',
      tier: 'sandboxed-ui',
      platforms: ['windows'],
      permissions: ['telemetry:pen_entrants'],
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
  store.grantPermission(rec.id, 'telemetry:pen_entrants');
  await manager.enable(rec.id);
  return rec;
}

test('Phase 6F.1 capability broker: pen_entrants, groups, race_history, default-deny, and revocation', async () => {
  const tmpDir = makeTempDir('fshud-6f1-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const raceStore = new RaceIntelStore(tmpDir);
  const broker = new HostCapabilityBroker(manager, store, engine);
  broker.setRaceIntelStore(raceStore);

  try {
    // Seed active event + groups + race session
    engine.setActiveEventContext({
      eventId: 55123,
      name: 'Universal Scratch Race',
      rawEventType: 'RACE',
      inferredFormat: 'scratch_crit',
      formatConfidence: 'HIGH',
      classificationEvidence: 'eventType=RACE',
      uncertaintyReason: null,
      scheduledStartIso: '2026-12-26T18:00:00.000Z',
      selectedPen: 'B',
      routeId: 101,
      routeName: 'Flat Route',
      distanceKm: 32.5,
      laps: 2,
      entrantsImportedCount: 2,
      subgroups: [
        {
          subgroupId: 9002,
          pen: 'B',
          name: 'Cat B',
          startIso: '2026-12-26T18:00:00.000Z',
          delayFromEventSec: 0,
          routeId: 101,
          distanceKm: 32.5,
          laps: 2,
          entrantCount: 150,
        },
      ],
      dataAvailability: { hasSubgroupStartTimes: true, hasDistance: true, hasEntrants: true },
    });

    engine.setGroups([
      {
        id: 'g1',
        label: 'Lead Pack',
        pen: 'B',
        size: 8,
        speedKmh: 43.2,
        powerW: 295,
        wkg: 4.35,
        gapSec: -12,
        intervalSec: 12,
        distanceRemainingKm: 20.5,
        watching: false,
      },
      {
        id: 'g2',
        label: 'Main Bunch',
        pen: 'B',
        size: 24,
        speedKmh: 40.8,
        powerW: 265,
        wkg: 3.92,
        gapSec: 0,
        intervalSec: 12,
        distanceRemainingKm: 20.5,
        watching: true,
      },
    ]);
    engine.setStatus({ source: 'zwift-api', connected: true, lastUpdateTs: Date.now() });

    broker.setPenEntrantsProvider({
      getCachedSubgroupEntrants: (sgId) => {
        if (sgId !== 9002) return null;
        return {
          fetchedAt: 1700000000000,
          entrants: [
            { id: 101, fullName: 'Alice <script>alert(1)</script>', weightKg: 61.4 },
            { id: 102, fullName: 'Bob\x00Rider', weightKg: null },
          ],
        };
      },
    });

    raceStore.upsertSession({
      id: 'sess-1',
      sessionKey: 'key-1',
      riderId: 101,
      riderName: 'Alice',
      sessionType: 'structured_race',
      raceMode: 'scratch_crit',
      eventId: 55123,
      eventName: 'Universal Scratch Race',
      routeName: 'Flat Route',
      worldName: 'Watopia',
      startedAtMs: 1700000000000,
      endedAtMs: 1700002400000,
      status: 'completed',
      durationSec: 2400,
      distanceKm: 32.5,
      avgPowerW: 268,
      maxPowerW: 790,
      normalizedPowerW: 281,
      peak5sW: 750,
      peak1mW: 410,
      peak5mW: 325,
      peak20mW: 295,
      avgWkg: 4.36,
      minWPrimePct: 18,
      segmentCompletions: [{ name: 'Fuego Flats', type: 'sprint', elapsedMs: 31200, isNewPb: true, completedAtMs: 1700001000000 }],
      summary: { intensityFactor: 0.94, tss: 59 },
    });

    const plugin = await createInstalledSandboxPlugin(tmpDir, manager, store);
    const ctx = broker.createContext(plugin.id, 'host');

    // 1. Groups & Race History are default-denied until granted
    assert.throws(() => broker.getGroupsSnapshot(ctx), /Permission denied/);
    assert.throws(() => broker.getRaceHistorySummary(ctx), /Permission denied/);

    // 2. Pen entrants granted -> returns sanitised & truncated summary
    const entrants = broker.getPenEntrantsSummary(ctx);
    assert.equal(entrants.eventId, 55123);
    assert.equal(entrants.subgroupId, 9002);
    assert.equal(entrants.pen, 'B');
    assert.equal(entrants.retrievalStatus, 'partial');
    assert.equal(entrants.truncated, true);
    assert.equal(entrants.isComplete, false);
    assert.equal(entrants.totalKnownEntrants, 2);
    assert.equal(entrants.expectedEntrantCount, 150);
    assert.equal(entrants.entrants[0].fullName, 'Alice scriptalert(1)/script');
    assert.equal(entrants.entrants[0].weightKg, 61.4);
    assert.equal(entrants.entrants[1].weightKg, null);
    assert.equal(entrants.entrants[1].fullName, 'Bob Rider');

    // 3. Grant groups & race_history
    store.grantPermission(plugin.id, 'telemetry:groups');
    store.grantPermission(plugin.id, 'telemetry:race_history');

    const groupsSnap = broker.getGroupsSnapshot(ctx);
    assert.equal(groupsSnap.groups.length, 2);
    assert.equal(groupsSnap.groups[0].label, 'Lead Pack');
    assert.equal(groupsSnap.groups[1].isWatchingGroup, true);

    const telSnap = broker.getTelemetrySnapshot(ctx);
    assert.equal(telSnap.groups?.length, 2);

    const hist = broker.getRaceHistorySummary(ctx, { limit: 10 });
    assert.equal(hist.totalSessionsReturned, 1);
    assert.equal(hist.sessions[0].normalizedPowerW, 281);
    assert.equal(hist.sessions[0].ifFactor, 0.94);
    assert.equal(hist.sessions[0].tss, 59);
    assert.equal(hist.sessions[0].segmentCompletions[0].isNewPb, true);

    // 4. Revoking permission blocks immediately
    store.revokePermission(plugin.id, 'telemetry:pen_entrants');
    broker.notifyPermissionRevoked(plugin.id, 'telemetry:pen_entrants');
    assert.throws(() => broker.getPenEntrantsSummary(ctx), /Permission denied/);

    // 5. Disabling plugin invalidates context for all remaining capabilities
    await manager.disable(plugin.id);
    broker.notifyPermissionRevoked(plugin.id);
    assert.throws(() => broker.getGroupsSnapshot(ctx), /Stale plugin execution context|disabled/);
    assert.throws(() => broker.getRaceHistorySummary(ctx), /Stale plugin execution context|disabled/);
  } finally {
    raceStore.close();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 6F.1 HTTP sandbox bridge enforces auth, permissions, and teardown for new capabilities', async () => {
  const tmpDir = makeTempDir('fshud-6f1-http-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const raceStore = new RaceIntelStore(tmpDir);
  const broker = new HostCapabilityBroker(manager, store, engine);
  broker.setRaceIntelStore(raceStore);
  const security = new ApiSecurityManager({ dataDir: tmpDir, port: 0 });

  const app = express();
  app.use(express.json());
  app.use('/api/plugins', security.apiAuthMiddleware, createPluginsRouter(manager, store, broker));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/plugins`;
  const hostHeaders = { 'X-FS-Host-Token': security.hostToken, 'Content-Type': 'application/json' };

  try {
    const plugin = await createInstalledSandboxPlugin(tmpDir, manager, store, 'org.fshud.test-http-6f1');
    const panelIdEnc = encodeURIComponent(`plugin:${plugin.id}:main`);

    // Unauthenticated request blocked
    const unauth = await fetch(`${baseUrl}/runtime/sandbox/${panelIdEnc}/entry`);
    assert.equal(unauth.status, 401);

    // Authenticated entry
    const entryRes = await fetch(`${baseUrl}/runtime/sandbox/${panelIdEnc}/entry`, { headers: hostHeaders });
    const entryJson = await entryRes.json();
    assert.equal(entryRes.status, 200);

    // Bridge call for telemetry:groups denied before grant
    const deniedRes = await fetch(`${baseUrl}/runtime/sandbox/${panelIdEnc}/bridge`, {
      method: 'POST',
      headers: hostHeaders,
      body: JSON.stringify({ sessionId: entryJson.sessionId, capability: 'telemetry:groups', payload: {} }),
    });
    assert.equal(deniedRes.status, 403);

    // Grant telemetry:groups & telemetry:race_history -> allowed
    store.grantPermission(plugin.id, 'telemetry:groups');
    store.grantPermission(plugin.id, 'telemetry:race_history');

    const okGroups = await fetch(`${baseUrl}/runtime/sandbox/${panelIdEnc}/bridge`, {
      method: 'POST',
      headers: hostHeaders,
      body: JSON.stringify({ sessionId: entryJson.sessionId, capability: 'telemetry:groups', payload: {} }),
    });
    assert.equal(okGroups.status, 200);
    const groupsBody = await okGroups.json();
    assert.equal(groupsBody.result.stale, true);

    const okHist = await fetch(`${baseUrl}/runtime/sandbox/${panelIdEnc}/bridge`, {
      method: 'POST',
      headers: hostHeaders,
      body: JSON.stringify({ sessionId: entryJson.sessionId, capability: 'telemetry:race_history', payload: { limit: 5 } }),
    });
    assert.equal(okHist.status, 200);

    // Teardown invalidates session
    await fetch(`${baseUrl}/runtime/sandbox/${panelIdEnc}/teardown`, {
      method: 'POST',
      headers: hostHeaders,
      body: JSON.stringify({ sessionId: entryJson.sessionId }),
    });
    const afterTd = await fetch(`${baseUrl}/runtime/sandbox/${panelIdEnc}/bridge`, {
      method: 'POST',
      headers: hostHeaders,
      body: JSON.stringify({ sessionId: entryJson.sessionId, capability: 'telemetry:groups', payload: {} }),
    });
    assert.equal(afterTd.status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    raceStore.close();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

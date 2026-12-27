import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  NetSyncProvider,
  generateSecureRoomCode,
  MAX_NETSYNC_RX_BUFFER_BYTES,
  MAX_NETSYNC_PAYLOAD_BYTES,
} from '../dist/providers/netSync.js';
import { ChaseEngine } from '../dist/chase/engine.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { HostCapabilityBroker } from '../dist/plugins/capabilityBroker.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createSquadPluginDir(rootDir, id, permissions) {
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

test('generateSecureRoomCode produces unpredictable TTT-XXXX-XXXX codes', () => {
  const codes = new Set();
  for (let i = 0; i < 20; i += 1) {
    const code = generateSecureRoomCode();
    assert.match(code, /^TTT-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    codes.add(code);
  }
  assert.equal(codes.size, 20);
});

test('NetSyncProvider validates v1 packets, strips control chars, rejects prototype pollution and oversized payloads', () => {
  const engine = new ChaseEngine();
  const ns = new NetSyncProvider(engine, () => {}, 'local-id');
  // Set roomCode without opening external socket by calling private state via connect + disconnect-free test
  ns['roomCode'] = 'FS-CHASE';

  // Valid v1 legacy packet with control characters -> sanitized and accepted
  ns['handleIncomingPayload'](
    JSON.stringify({
      v: 1,
      id: 'legacy-peer-1',
      room: 'FS-CHASE',
      role: 'squad',
      name: 'Alex\x00\nRider',
      pen: 'C',
      distanceM: 1234,
      speedKmh: 41.2,
      powerW: 285,
      wkg: 4.0,
      wPrimePct: 88,
      heartrate: 162,
      cadence: 92,
      elapsedSec: 300,
      powerUp: 'aero',
      callout: 'ROTATE!\x07',
      ts: Date.now(),
    })
  );
  assert.equal(ns['peers'].size, 1);
  const peer = ns['peers'].get('legacy-peer-1');
  assert.equal(peer.name, 'AlexRider');
  assert.equal(peer.callout, 'ROTATE!');

  // Prototype-pollution payload -> rejected
  ns['handleIncomingPayload']('{"v":1,"id":"evil","room":"FS-CHASE","__proto__":{"polluted":true}}');
  assert.equal(ns['peers'].has('evil'), false);

  // Oversized payload (> 4 KB) -> rejected
  const huge = JSON.stringify({ v: 1, id: 'big', room: 'FS-CHASE', name: 'A'.repeat(MAX_NETSYNC_PAYLOAD_BYTES + 100) });
  ns['handleIncomingPayload'](huge);
  assert.equal(ns['peers'].has('big'), false);

  // Malformed JSON -> safely ignored, existing peer intact
  ns['handleIncomingPayload']('{bad-json');
  assert.equal(ns['peers'].size, 1);
  assert.ok(MAX_NETSYNC_RX_BUFFER_BYTES >= 65536);
});

test('HostCapabilityBroker squad:sync enforces permissions, rate limits, host-room protection, and cleanup', async () => {
  const tmpDir = makeTempDir('squad-broker-test-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const netSync = new NetSyncProvider(engine, () => {});
  let now = 100_000;
  const broker = new HostCapabilityBroker(manager, store, engine, { nowFn: () => now });
  broker.setNetSyncProvider(netSync);

  try {
    const srcA = createSquadPluginDir(tmpDir, 'com.test.squad-plugin', ['telemetry:watching', 'squad:sync']);
    const zipA = await packPluginDirectory(srcA);
    assert.equal(zipA.ok, true);
    await manager.installFromZipBuffer(zipA.zipBuffer);
    store.grantPermission('com.test.squad-plugin', 'telemetry:watching');
    store.grantPermission('com.test.squad-plugin', 'squad:sync');
    await manager.enable('com.test.squad-plugin');

    const ctx = broker.createContext('com.test.squad-plugin', 'host');
    const pairCtx = broker.createContext('com.test.squad-plugin', 'pair');

    // Pair role cannot join rooms
    assert.throws(() => broker.joinSquadRoom(pairCtx, { roomCode: 'TTT-ABCD-EFGH' }), /Only host desktop/);

    // Secure room code generation
    const genCode = broker.generateSquadRoomCode(ctx);
    assert.match(genCode, /^TTT-/);

    // Host Settings Hub owns a room -> plugin cannot hijack or disconnect it
    netSync['roomCode'] = 'HOST-ROOM';
    netSync['connectionOwner'] = 'host';
    netSync['connected'] = true;
    assert.throws(() => broker.joinSquadRoom(ctx, { roomCode: 'OTHER-ROOM' }), /host Settings Hub/);

    now += 2000;
    const snap = broker.leaveSquadRoom(ctx);
    assert.equal(snap.roomCode, 'HOST-ROOM'); // host room untouched!

    // Clean up host mock state, then simulate plugin-owned room & disable cleanup
    netSync.disconnect();
    netSync['roomCode'] = 'PLUGIN-ROOM';
    netSync['connectionOwner'] = 'plugin';
    netSync['owningPluginId'] = 'com.test.squad-plugin';
    netSync['connected'] = true;

    const pluginSnap = broker.getSquadSnapshot(ctx);
    assert.equal(pluginSnap.ownedByPlugin, true);
    assert.equal('brokerUrl' in pluginSnap, false);

    // Rate limit check on callout
    now += 2000;
    assert.throws(() => broker.publishSquadCallout(ctx, '   '), /Callout text is required/);
    now += 2000;
    assert.equal(broker.publishSquadCallout(ctx, 'HOLD PACE').accepted, true);
    assert.throws(() => broker.publishSquadCallout(ctx, 'ROTATE!'), /rate limit/i);

    // Permission revocation immediately stops access & cleans up plugin-owned room
    store.revokePermission('com.test.squad-plugin', 'squad:sync');
    broker.notifyPermissionRevoked('com.test.squad-plugin', 'squad:sync');
    assert.throws(() => broker.getSquadSnapshot(ctx), /Permission denied/);
    assert.equal(netSync.getStatus().roomCode, null);
  } finally {
    netSync.disconnect();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

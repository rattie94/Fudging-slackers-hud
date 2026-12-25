import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_PLUGIN_KV_VALUE_BYTES,
  PluginStore,
} from '../dist/plugins/pluginStore.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-plugin-store-'));
}

function makePluginInput(id, version = '1.0.0') {
  return {
    id,
    name: `Plugin ${id}`,
    version,
    apiVersion: '^2.0.0',
    tier: 'declarative',
    manifestJson: JSON.stringify({ manifestVersion: 2, id, version }),
  };
}

test('PluginStore: creates plugins.db in WAL mode, registers/updates plugins, and persists across reopen', () => {
  const dir = makeTempDir();
  try {
    const store1 = new PluginStore(dir);
    assert.equal(fs.existsSync(path.join(dir, 'plugins.db')), true);
    assert.equal(store1.getJournalMode(), 'wal');

    const reg = store1.registerPlugin(makePluginInput('com.test.alpha'));
    assert.equal(reg.id, 'com.test.alpha');
    assert.equal(reg.enabled, false);
    assert.equal(reg.status, 'installed');

    const updated = store1.updatePluginState('com.test.alpha', {
      enabled: true,
      status: 'enabled',
    });
    assert.equal(updated?.enabled, true);
    assert.equal(updated?.status, 'enabled');

    const ver = store1.recordInstalledVersion(
      'com.test.alpha',
      '1.1.0',
      JSON.stringify({ manifestVersion: 2, id: 'com.test.alpha', version: '1.1.0' })
    );
    assert.equal(ver?.version, '1.1.0');
    store1.close();

    const store2 = new PluginStore(dir);
    const list = store2.listPlugins();
    assert.equal(list.length, 1);
    assert.equal(list[0].version, '1.1.0');
    assert.equal(list[0].enabled, true);
    store2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PluginStore: permissions default to denied and support explicit grant & revoke', () => {
  const dir = makeTempDir();
  try {
    const store = new PluginStore(dir);
    store.registerPlugin(makePluginInput('com.test.perms'));

    assert.equal(store.hasPermission('com.test.perms', 'telemetry:watching'), false);
    assert.deepEqual(store.listGrantedPermissions('com.test.perms'), []);

    store.grantPermission('com.test.perms', 'telemetry:watching');
    store.grantPermission('com.test.perms', 'storage:plugin');
    assert.equal(store.hasPermission('com.test.perms', 'telemetry:watching'), true);
    assert.deepEqual(store.listGrantedPermissions('com.test.perms'), [
      'storage:plugin',
      'telemetry:watching',
    ]);

    store.revokePermission('com.test.perms', 'telemetry:watching');
    assert.equal(store.hasPermission('com.test.perms', 'telemetry:watching'), false);
    assert.deepEqual(store.listGrantedPermissions('com.test.perms'), ['storage:plugin']);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PluginStore: KV storage isolates plugins, enforces quotas/value limits, and rolls back on failure', () => {
  const dir = makeTempDir();
  try {
    const store = new PluginStore(dir);
    store.registerPlugin(makePluginInput('com.test.one'));
    store.registerPlugin(makePluginInput('com.test.two'));

    store.setKv('com.test.one', 'theme', { color: 'pink' });
    store.setKv('com.test.two', 'theme', { color: 'orange' });

    assert.deepEqual(store.getKv('com.test.one', 'theme'), { color: 'pink' });
    assert.deepEqual(store.getKv('com.test.two', 'theme'), { color: 'orange' });

    // Individual value limit (> 64 KB)
    const tooBigValue = 'x'.repeat(MAX_PLUGIN_KV_VALUE_BYTES + 100);
    assert.throws(() => store.setKv('com.test.one', 'big', tooBigValue), /exceeds maximum/);
    assert.equal(store.getKv('com.test.one', 'big'), null);

    // Quota enforcement (custom 200-byte quota -> rollback preserves existing key)
    assert.throws(
      () => store.setKv('com.test.one', 'extra', 'y'.repeat(200), 200),
      /quota exceeded/
    );
    assert.equal(store.getKv('com.test.one', 'extra'), null);
    assert.deepEqual(store.getKv('com.test.one', 'theme'), { color: 'pink' });

    // Invalid keys & plugin IDs rejected
    assert.throws(() => store.setKv('Invalid..ID', 'k', 1), /Invalid plugin ID/);
    assert.throws(() => store.setKv('com.test.one', '../bad', 1), /Invalid plugin KV key/);
    assert.throws(() => store.setKv('com.test.one', 'undef', undefined), /cannot be undefined/);

    // Removing plugin one does not affect plugin two
    assert.equal(store.removePlugin('com.test.one'), true);
    assert.equal(store.getPlugin('com.test.one'), null);
    assert.equal(store.getKv('com.test.one', 'theme'), null);
    assert.deepEqual(store.getKv('com.test.two', 'theme'), { color: 'orange' });
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

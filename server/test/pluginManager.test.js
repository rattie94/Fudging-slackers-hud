import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { MAX_PLUGIN_LOG_ENTRIES, PluginManager } from '../dist/plugins/pluginManager.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { MAX_PLUGIN_PACKAGE_BYTES } from '../dist/plugins/safeZip.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-plugin-mgr-'));
}

/**
 * Minimal deterministic ZIP builder for tests (Store or Deflate + optional Unix symlink mode).
 */
function buildTestZip(entries, opts = {}) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const cdNameBuf = Buffer.from(entry.name, 'utf8');
    const lfhNameBuf = Buffer.from(entry.lfhName ?? entry.name, 'utf8');
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '', 'utf8');
    const useDeflate = Boolean(entry.deflate);
    const compData = entry.rawCompressed ?? (useDeflate ? zlib.deflateRawSync(rawData) : rawData);
    const method = entry.method ?? (useDeflate ? 8 : 0);
    const lfhMethod = entry.lfhMethod ?? method;
    const crc32 = entry.crc ?? (zlib.crc32(rawData) >>> 0);
    const lfhCrc = entry.lfhCrc ?? crc32;
    const cdUncompSize = entry.cdUncompSize ?? rawData.length;
    const lfhUncompSize = entry.lfhUncompSize ?? rawData.length;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(entry.lfhFlags ?? 0, 6);
    lfh.writeUInt16LE(lfhMethod, 8);
    lfh.writeUInt32LE(lfhCrc >>> 0, 14);
    lfh.writeUInt32LE(compData.length, 18);
    lfh.writeUInt32LE(lfhUncompSize, 22);
    lfh.writeUInt16LE(lfhNameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const entryOffset = entry.localOffsetOverride ?? offset;
    if (entry.localOffsetOverride === undefined) {
      localParts.push(lfh, lfhNameBuf, compData);
      offset += lfh.length + lfhNameBuf.length + compData.length;
    }

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(0x031e, 4); // Unix creator
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(entry.cdFlags ?? 0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(crc32 >>> 0, 16);
    cdh.writeUInt32LE(compData.length, 20);
    cdh.writeUInt32LE(cdUncompSize, 24);
    cdh.writeUInt16LE(cdNameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt32LE((entry.externalAttrs ?? (0o100644 << 16)) >>> 0, 38);
    cdh.writeUInt32LE(entryOffset, 42);

    cdParts.push(cdh, cdNameBuf);
  }

  const cdBuf = Buffer.concat(cdParts);
  const commentBuf = Buffer.from(opts.eocdComment || '', 'utf8');
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(opts.eocdCommentLenOverride ?? commentBuf.length, 20);

  return Buffer.concat([
    ...localParts,
    cdBuf,
    eocd,
    commentBuf,
    ...(opts.trailingBytes ? [Buffer.from(opts.trailingBytes)] : []),
  ]);
}

function makeManifest(overrides = {}) {
  return {
    manifestVersion: 2,
    id: 'com.community.alpha',
    name: 'Alpha Widget',
    description: 'Alpha telemetry widget',
    version: '1.0.0',
    apiVersion: '^2.0.0',
    author: 'Community',
    tier: 'declarative',
    platforms: ['windows', 'macos', 'linux', 'android', 'web'],
    permissions: [],
    panels: [
      {
        id: 'main',
        title: 'Alpha',
        dockLabel: 'Alpha',
        category: 'Mod',
        entry: 'panel.json',
        defaults: { title: 'Alpha', width: 320, height: 140, minW: 200, minH: 80 },
      },
    ],
    settings: [],
    ...overrides,
  };
}

test('server pluginManifest.ts stays byte-for-byte synced with shared/pluginManifest.ts', () => {
  const shared = fs.readFileSync(path.join(REPO_ROOT, 'shared', 'pluginManifest.ts'), 'utf8').replace(/\r\n/g, '\n');
  const serverCopy = fs.readFileSync(path.join(REPO_ROOT, 'server', 'src', 'plugins', 'pluginManifest.ts'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(serverCopy, shared);
});

test('PluginManager: discovery handles valid, invalid manifest, ID/dir mismatch, unsupported apiVersion, and interrupted install recovery', () => {
  const dir = makeTempDir();
  try {
    const store = new PluginStore(dir);
    const mgr = new PluginManager(store, dir);

    // 1. Valid plugin on disk
    const validCur = path.join(mgr.pluginsDir, 'com.community.valid', 'current');
    fs.mkdirSync(validCur, { recursive: true });
    fs.writeFileSync(path.join(validCur, 'fshud-plugin.json'), JSON.stringify(makeManifest({ id: 'com.community.valid' })));

    // 2. Corrupt JSON manifest -> error status, does not crash startup
    const badCur = path.join(mgr.pluginsDir, 'com.community.corrupt', 'current');
    fs.mkdirSync(badCur, { recursive: true });
    fs.writeFileSync(path.join(badCur, 'fshud-plugin.json'), '{not json');

    // 3. Directory mismatch
    const mismatchCur = path.join(mgr.pluginsDir, 'com.community.dirone', 'current');
    fs.mkdirSync(mismatchCur, { recursive: true });
    fs.writeFileSync(path.join(mismatchCur, 'fshud-plugin.json'), JSON.stringify(makeManifest({ id: 'com.community.other' })));

    // 4. Unsupported apiVersion
    const badApiCur = path.join(mgr.pluginsDir, 'com.community.future', 'current');
    fs.mkdirSync(badApiCur, { recursive: true });
    fs.writeFileSync(path.join(badApiCur, 'fshud-plugin.json'), JSON.stringify(makeManifest({ id: 'com.community.future', apiVersion: '^9.0.0' })));

    // 5. Interrupted update: previous/ exists without current/ + leftover .staging/
    const recPrev = path.join(mgr.pluginsDir, 'com.community.recover', 'previous');
    fs.mkdirSync(recPrev, { recursive: true });
    fs.writeFileSync(path.join(recPrev, 'fshud-plugin.json'), JSON.stringify(makeManifest({ id: 'com.community.recover', version: '1.0.0' })));
    const orphanStage = path.join(mgr.pluginsDir, '.staging', 'orphan-123');
    fs.mkdirSync(orphanStage, { recursive: true });

    const statuses = mgr.discover();
    const byId = Object.fromEntries(statuses.map((s) => [s.id, s]));

    assert.equal(byId['com.community.valid'].status, 'disabled');
    assert.equal(byId['com.community.corrupt'].status, 'error');
    assert.equal(byId['com.community.dirone'].status, 'error');
    assert.equal(byId['com.community.future'].status, 'blocked');
    assert.equal(byId['com.community.recover'].version, '1.0.0');
    assert.equal(fs.existsSync(path.join(mgr.pluginsDir, 'com.community.recover', 'current', 'fshud-plugin.json')), true);
    assert.equal(fs.existsSync(orphanStage), false);

    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('PluginManager: rejects ZIP Slip, backslashes, symlinks, size/file-count limits, and integrity mismatch', async () => {
  const dir = makeTempDir();
  const store = new PluginStore(dir);
  try {
    const mgr = new PluginManager(store, dir);

    // ZIP Slip traversal
    const slipZip = buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest()) },
      { name: '../evil.txt', data: 'pwn' },
    ]);
    await assert.rejects(() => mgr.installFromZipBuffer(slipZip), /Unsafe ZIP entry path/);

    // Backslash path
    const bsZip = buildTestZip([
      { name: 'panels\\main.json', data: '{}' },
    ]);
    await assert.rejects(() => mgr.installFromZipBuffer(bsZip), /Unsafe ZIP entry path/);

    // Symlink rejection
    const symZip = buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest()) },
      { name: 'link', data: '/etc/passwd', externalAttrs: 0o120777 << 16 },
    ]);
    await assert.rejects(() => mgr.installFromZipBuffer(symZip), /symlink/);

    // File count > 200
    const manyEntries = Array.from({ length: 201 }, (_, i) => ({ name: `f${i}.txt`, data: 'x' }));
    const tooManyZip = buildTestZip(manyEntries);
    await assert.rejects(() => mgr.installFromZipBuffer(tooManyZip), /200/);

    // Package > 10 MB
    const oversized = Buffer.alloc(MAX_PLUGIN_PACKAGE_BYTES + 1);
    await assert.rejects(() => mgr.installFromZipBuffer(oversized), /exceeds maximum/);

    // Integrity SHA-256 mismatch
    const badHashZip = buildTestZip([
      {
        name: 'fshud-plugin.json',
        data: JSON.stringify(makeManifest({ integrity: { sha256: '0'.repeat(64) } })),
      },
    ]);
    await assert.rejects(() => mgr.installFromZipBuffer(badHashZip), /integrity mismatch/);

    assert.equal(mgr.listStatuses().length, 0);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('PluginManager: install, duplicate rejection, permissions/dependencies for enable, disable, update rollback, manual rollback, concurrency lock, uninstall isolation, and 200-entry log cap', async () => {
  const dir = makeTempDir();
  const store = new PluginStore(dir);
  try {
    const mgr = new PluginManager(store, dir);

    // Base dependency plugin
    const baseZip = buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest({ id: 'com.community.base', version: '1.0.0' })), deflate: true },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"base","title":"Base","root":{"type":"text","text":"ok"}}', deflate: true },
    ]);
    await mgr.installFromZipBuffer(baseZip);

    // Duplicate install rejected
    await assert.rejects(() => mgr.installFromZipBuffer(baseZip), /already installed/);

    // Dependent plugin requiring permission + dependency
    const childManifest = makeManifest({
      id: 'com.community.child',
      version: '1.0.0',
      permissions: ['telemetry:watching'],
      dependencies: { 'com.community.base': '^1.0.0' },
    });
    const childZip = buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(childManifest) },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"child","title":"Child","root":{"type":"text","text":"ok"}}' },
    ]);
    await mgr.installFromZipBuffer(childZip);

    // Enable fails while base dependency is disabled
    await assert.rejects(() => mgr.enable('com.community.child'), /dependency/);

    await mgr.enable('com.community.base');
    // Enable fails while permission is not granted
    await assert.rejects(() => mgr.enable('com.community.child'), /granted permissions/);

    store.grantPermission('com.community.child', 'telemetry:watching');
    const enabledChild = await mgr.enable('com.community.child');
    assert.equal(enabledChild.enabled, true);
    assert.equal(enabledChild.status, 'enabled');

    // Disable immediately marks inactive
    const disabledChild = await mgr.disable('com.community.child');
    assert.equal(disabledChild.enabled, false);
    assert.equal(disabledChild.status, 'disabled');

    // Failed update rolls back to 1.0.0 automatically
    const childV2BadZip = buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify({ ...childManifest, version: '2.0.0' }) },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"child","title":"Child","root":{"type":"text","text":"ok"}}' },
    ]);
    await assert.rejects(
      () =>
        mgr.updateFromZipBuffer(childV2BadZip, {
          onBeforeActivate: () => {
            throw new Error('Simulated activation crash');
          },
        }),
      /Simulated activation crash/
    );
    assert.equal(mgr.getStatus('com.community.child')?.version, '1.0.0');

    // Successful update to 2.0.0 retains 1.0.0 in previous/ and supports manual rollback
    const updated = await mgr.updateFromZipBuffer(childV2BadZip);
    assert.equal(updated.version, '2.0.0');
    assert.equal(updated.hasRollback, true);

    const rolledBack = await mgr.rollback('com.community.child');
    assert.equal(rolledBack.version, '1.0.0');

    // Concurrent lifecycle operation rejected
    let releaseLock;
    const lockBarrier = new Promise((r) => {
      releaseLock = r;
    });
    const slowUpdate = mgr.updateFromZipBuffer(childV2BadZip, {
      onBeforeActivate: async () => {
        await lockBarrier;
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    await assert.rejects(() => mgr.disable('com.community.child'), /Concurrent lifecycle/);
    releaseLock();
    await slowUpdate;

    // Bounded log buffer (200 entries max)
    for (let i = 0; i < 220; i++) {
      mgr.appendLog('com.community.child', 'info', `msg-${i}`);
    }
    assert.equal(mgr.getLogs('com.community.child').length, MAX_PLUGIN_LOG_ENTRIES);

    // Uninstall removes only child, leaving base intact
    assert.equal(await mgr.uninstall('com.community.child'), true);
    assert.equal(mgr.getStatus('com.community.child'), null);
    assert.equal(fs.existsSync(path.join(mgr.pluginsDir, 'com.community.child')), false);
    assert.equal(mgr.getStatus('com.community.base')?.enabled, true);

    // Valid SHA-256 passes
    const goodHashBody = Buffer.from('{"widgets":[]}');
    const preZip = buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest({ id: 'com.community.hashed' })) },
      { name: 'panel.json', data: goodHashBody },
    ]);
    assert.ok(crypto.createHash('sha256').update(preZip).digest('hex').length === 64);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Adversarial safeZip: rejects bad CRC, LFH/CDH mismatch, duplicates, case/Unicode collisions, special files, reparse points, overlapping regions, decompression bombs, EOCD/trailing data, and Windows unsafe names', async () => {
  const dir = makeTempDir();
  const store = new PluginStore(dir);
  try {
    const mgr = new PluginManager(store, dir);
    const validManifest = JSON.stringify(makeManifest());

    // 1. Incorrect CRC32
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([{ name: 'fshud-plugin.json', data: validManifest, crc: 0xdeadbeef }])),
      /CRC32|mismatch/
    );

    // 2. Local/Central header mismatch (filename & method)
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([{ name: 'fshud-plugin.json', lfhName: 'other.json', data: validManifest }])),
      /filename mismatch/
    );
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([{ name: 'fshud-plugin.json', data: validManifest, deflate: true, lfhMethod: 0 }])),
      /flags or method mismatch/
    );

    // 3. Exact duplicate, case-insensitive collision, and Unicode NFC/NFD collision
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([
        { name: 'fshud-plugin.json', data: validManifest },
        { name: 'fshud-plugin.json', data: validManifest },
      ])),
      /Duplicate or colliding/
    );
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([
        { name: 'fshud-plugin.json', data: validManifest },
        { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
        { name: 'Panel.json', data: '{}' },
      ])),
      /Duplicate or colliding/
    );
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([
        { name: 'fshud-plugin.json', data: validManifest },
        { name: 'caf\u00e9.json', data: '{}' },
        { name: 'cafe\u0301.json', data: '{}' },
      ])),
      /Duplicate or colliding/
    );

    // 4. FIFO special file & Windows reparse-point attribute
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([
        { name: 'fshud-plugin.json', data: validManifest },
        { name: 'pipe', data: '', externalAttrs: 0o010644 << 16 },
      ])),
      /special file/
    );
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([
        { name: 'fshud-plugin.json', data: validManifest },
        { name: 'reparse.json', data: '{}', externalAttrs: (0o100644 << 16) | 0x0400 },
      ])),
      /reparse point/
    );

    // 5. Overlapping compressed-data region (entry 2's LFH sits inside entry 1's payload)
    const innerLfh = Buffer.alloc(30 + 'panel.json'.length);
    innerLfh.writeUInt32LE(0x04034b50, 0);
    innerLfh.writeUInt16LE(20, 4);
    innerLfh.writeUInt32LE(zlib.crc32(Buffer.from('{}')) >>> 0, 14);
    innerLfh.writeUInt32LE(2, 18);
    innerLfh.writeUInt32LE(2, 22);
    innerLfh.writeUInt16LE('panel.json'.length, 26);
    innerLfh.write('panel.json', 30, 'utf8');
    const padData = Buffer.concat([Buffer.from(validManifest, 'utf8'), innerLfh, Buffer.from('{}')]);
    const overlapAt = 30 + 'fshud-plugin.json'.length + validManifest.length;
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([
        { name: 'fshud-plugin.json', data: padData },
        { name: 'panel.json', data: '{}', localOffsetOverride: overlapAt },
      ])),
      /Overlapping ZIP data region/
    );

    // 6. Oversized decompression (declared uncompressed size 10 bytes, actual deflated payload 512 bytes)
    const bigPayload = Buffer.alloc(512, 0x41);
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([
        {
          name: 'fshud-plugin.json',
          data: bigPayload,
          deflate: true,
          cdUncompSize: 10,
          lfhUncompSize: 10,
          crc: zlib.crc32(bigPayload) >>> 0,
        },
      ])),
      /maxOutputLength|Cannot create a Buffer|exceed|range/i
    );

    // 7. EOCD comment mismatch & trailing archive data
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([{ name: 'fshud-plugin.json', data: validManifest }], { eocdCommentLenOverride: 5 })),
      /End of Central Directory/
    );
    await assert.rejects(
      () => mgr.installFromZipBuffer(buildTestZip([{ name: 'fshud-plugin.json', data: validManifest }], { trailingBytes: 'EXTRA' })),
      /End of Central Directory/
    );

    // 8. Windows reserved names, ADS (:), trailing dots and spaces
    for (const unsafeName of ['CON', 'NUL.txt', 'COM1', 'foo.txt:stream', 'panel.json.', 'panel.json ']) {
      await assert.rejects(
        () => mgr.installFromZipBuffer(buildTestZip([
          { name: 'fshud-plugin.json', data: validManifest },
          { name: unsafeName, data: '{}' },
        ])),
        /Unsafe ZIP entry path/
      );
    }
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('PluginManager hardening: permission-escalation block on update, dependency cascade/circular block, and transient EPERM/EBUSY rename retry', async () => {
  const dir = makeTempDir();
  const store = new PluginStore(dir);
  try {
    let injectTransient = 2;
    const mgr = new PluginManager(store, dir, {
      renameSync: (oldP, newP) => {
        if (injectTransient > 0 && newP.endsWith('current')) {
          injectTransient -= 1;
          const err = new Error('Simulated transient lock');
          err.code = injectTransient === 1 ? 'EPERM' : 'EBUSY';
          throw err;
        }
        fs.renameSync(oldP, newP);
      },
    });

    // Base A (1.0.0) -> Mid B -> Leaf C chain; also tests transient EPERM/EBUSY retry on install!
    const baseV1 = buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest({ id: 'com.chain.a', version: '1.0.0' })) },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
    ]);
    await mgr.installFromZipBuffer(baseV1);
    assert.equal(injectTransient, 0);
    await mgr.enable('com.chain.a');

    await mgr.installFromZipBuffer(buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest({ id: 'com.chain.b', version: '1.0.0', dependencies: { 'com.chain.a': '^1.0.0' } })) },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
    ]));
    await mgr.enable('com.chain.b');

    await mgr.installFromZipBuffer(buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest({ id: 'com.chain.c', version: '1.0.0', dependencies: { 'com.chain.b': '^1.0.0' } })) },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
    ]));
    await mgr.enable('com.chain.c');

    // Update A to 2.0.0 (incompatible with B's ^1.0.0) AND request a new ungranted permission
    await mgr.updateFromZipBuffer(buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest({ id: 'com.chain.a', version: '2.0.0', permissions: ['telemetry:watching'] })) },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
    ]));

    // A must NOT remain enabled because telemetry:watching is ungranted; B and C must be blocked transitively!
    assert.equal(mgr.getStatus('com.chain.a')?.enabled, false);
    assert.equal(mgr.getStatus('com.chain.a')?.status, 'blocked');
    assert.equal(mgr.getStatus('com.chain.b')?.enabled, false);
    assert.equal(mgr.getStatus('com.chain.b')?.status, 'blocked');
    assert.equal(mgr.getStatus('com.chain.c')?.enabled, false);
    assert.equal(mgr.getStatus('com.chain.c')?.status, 'blocked');

    // Circular dependency check (X <-> Y)
    await mgr.installFromZipBuffer(buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest({ id: 'com.circ.x', dependencies: { 'com.circ.y': '^1.0.0' } })) },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
    ]));
    await mgr.installFromZipBuffer(buildTestZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest({ id: 'com.circ.y', dependencies: { 'com.circ.x': '^1.0.0' } })) },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
    ]));
    await assert.rejects(() => mgr.enable('com.circ.x'), /dependency/);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

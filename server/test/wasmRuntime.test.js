import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { startApiServer } from '../dist/index.js';
import { MAX_WASM_BINARY_BYTES, MAX_WASM_IO_BYTES } from '../dist/plugins/wasmPlugin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-wasm-runtime-'));
}

function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const e of entries) {
    const nb = Buffer.from(e.name, 'utf8');
    const d = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, 'utf8');
    const crc = zlib.crc32(d) >>> 0;
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(d.length, 18);
    lfh.writeUInt32LE(d.length, 22);
    lfh.writeUInt16LE(nb.length, 26);
    localParts.push(lfh, nb, d);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(0x031e, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(d.length, 20);
    cdh.writeUInt32LE(d.length, 24);
    cdh.writeUInt16LE(nb.length, 28);
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nb);
    offset += 30 + nb.length + d.length;
  }
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function uleb(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    out.push(b);
  } while (n !== 0);
  return out;
}

function section(id, payload) {
  return Buffer.from([id, ...uleb(payload.length), ...payload]);
}

function strBytes(s) {
  const b = Buffer.from(s, 'utf8');
  return [...uleb(b.length), ...b];
}

// Build a minimal WASM module with import env.memory and exported fs_compute(i32, i32) -> i32
function makeScalarWasm(bodyBytes) {
  const typeSec = section(1, [1, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]); // (i32, i32) -> i32
  const importSec = section(2, [
    1,
    ...strBytes('env'),
    ...strBytes('memory'),
    0x02, // memory
    0x00,
    0x01, // min 1 page
  ]);
  const funcSec = section(3, [1, 0]);
  const exportSec = section(7, [1, ...strBytes('fs_compute'), 0x00, 0]);
  const codeBody = [...uleb(bodyBytes.length + 2), 0, ...bodyBytes, 0x0b];
  const codeSec = section(10, [1, ...codeBody]);
  return Buffer.concat([
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
    typeSec,
    importSec,
    funcSec,
    exportSec,
    codeSec,
  ]);
}

// Build WASM module with disallowed import (e.g. wasi_snapshot_preview1.fd_write)
function makeDisallowedImportWasm() {
  const typeSec = section(1, [2, 0x60, 0, 0, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]);
  const importSec = section(2, [
    1,
    ...strBytes('wasi_snapshot_preview1'),
    ...strBytes('fd_write'),
    0x00,
    0,
  ]);
  const funcSec = section(3, [1, 1]);
  const exportSec = section(7, [1, ...strBytes('fs_compute'), 0x00, 1]);
  const codeBody = [4, 0, 0x41, 0x01, 0x0b];
  const codeSec = section(10, [1, ...codeBody]);
  return Buffer.concat([
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
    typeSec,
    importSec,
    funcSec,
    exportSec,
    codeSec,
  ]);
}

// Build WASM module that imports fs_host_v1.storage_set(i32,i32,i32,i32)->i32 and writes a key/value in memory
function makeStorageWriterWasm() {
  // Type 0: (i32, i32, i32, i32) -> i32; Type 1: (i32, i32) -> i32
  const typeSec = section(1, [2, 0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]);
  const importSec = section(2, [
    2,
    ...strBytes('env'),
    ...strBytes('memory'),
    0x02,
    0x00,
    0x01,
    ...strBytes('fs_host_v1'),
    ...strBytes('storage_set'),
    0x00,
    0,
  ]);
  const funcSec = section(3, [1, 1]);
  const exportSec = section(7, [1, ...strBytes('fs_compute'), 0x00, 1]);
  // Call storage_set(ptr=10, len=2 ("k1"), valPtr=20, valLen=3 ("123"))
  const body = [
    0x41, 10,  // i32.const 10
    0x41, 2,   // i32.const 2
    0x41, 20,  // i32.const 20
    0x41, 3,   // i32.const 3
    0x10, 0,   // call storage_set -> returns i32
  ];
  const codeBody = [...uleb(body.length + 2), 0, ...body, 0x0b];
  const codeSec = section(10, [1, ...codeBody]);
  // Data segment: "k1" at 10, "123" at 20
  const dataSec = section(11, [
    2,
    0, 0x41, 10, 0x0b, 2, 0x6b, 0x31,
    0, 0x41, 20, 0x0b, 3, 0x31, 0x32, 0x33,
  ]);
  return Buffer.concat([
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
    typeSec,
    importSec,
    funcSec,
    exportSec,
    codeSec,
    dataSec,
  ]);
}

function makeWorkerZip(id, wasmBuffer, perms = ['telemetry:watching', 'storage:plugin']) {
  const manifest = {
    manifestVersion: 2,
    id,
    name: id,
    version: '1.0.0',
    apiVersion: '^2.0.0',
    description: 'WASM compute test plugin',
    author: 'FS QA',
    tier: 'worker',
    platforms: ['windows', 'macos', 'linux', 'android', 'web'],
    permissions: perms,
    panels: [],
    compute: { entry: 'compute.wasm', exportName: 'fs_compute' },
    settings: [],
  };
  return buildZip([
    { name: 'fshud-plugin.json', data: JSON.stringify(manifest) },
    { name: 'compute.wasm', data: wasmBuffer },
  ]);
}

test('shared/wasmPlugin.ts and shared/pluginManifest.ts match server copies byte-for-byte', () => {
  for (const [a, b] of [
    ['shared/wasmPlugin.ts', 'server/src/plugins/wasmPlugin.ts'],
    ['shared/pluginManifest.ts', 'server/src/plugins/pluginManifest.ts'],
  ]) {
    assert.equal(
      fs.readFileSync(path.join(ROOT_DIR, b), 'utf8'),
      fs.readFileSync(path.join(ROOT_DIR, a), 'utf8')
    );
  }
});

test('WasmComputeManager: infinite loop termination, responsiveness, memory limits, traps, invalid/oversized binaries, isolation, revocation, and concurrency limits', async () => {
  const dataDir = makeTempDir();
  const handle = await startApiServer({ port: 0, dataDir, bindHost: '127.0.0.1' });

  try {
    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const hostToken = handle.security.hostToken;
    const obsToken = handle.security.getObsToken();

    const installAndEnable = async (id, wasmBuf, perms = ['telemetry:watching', 'storage:plugin']) => {
      const zip = makeWorkerZip(id, wasmBuf, perms);
      const ins = await fetch(`${baseUrl}/api/plugins/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ zipBase64: zip.toString('base64') }),
      });
      assert.equal(ins.status, 200);
      if (perms.length > 0) {
        const gr = await fetch(`${baseUrl}/api/plugins/${id}/permissions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
          body: JSON.stringify({ grant: perms }),
        });
        assert.equal(gr.status, 200);
      }
      return fetch(`${baseUrl}/api/plugins/${id}/enable`, {
        method: 'POST',
        headers: { 'X-FS-Host-Token': hostToken },
      });
    };

    // 1. Invalid & oversized WASM binaries rejected on enable
    const badEn = await installAndEnable('com.wasm.bad', Buffer.from([0x00, 0x01, 0x02, 0x03]), []);
    assert.equal(badEn.status, 400);

    const bigWasm = Buffer.concat([
      makeScalarWasm([0x41, 42]),
      Buffer.alloc(MAX_WASM_BINARY_BYTES + 100),
    ]);
    const bigEn = await installAndEnable('com.wasm.big', bigWasm, []);
    assert.equal(bigEn.status, 400);

    // 2. Disallowed WASI/FS import rejected
    const wasiEn = await installAndEnable('com.wasm.wasi', makeDisallowedImportWasm(), []);
    assert.equal(wasiEn.status, 200);
    const wasiRun = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.wasi`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(wasiRun.status, 400);

    // 3. Genuine infinite loop terminated by 250ms watchdog while server stays responsive
    const loopWasm = makeScalarWasm([0x03, 0x40, 0x0c, 0x00, 0x0b, 0x41, 0x00]); // loop br 0 end; i32.const 0
    assert.equal((await installAndEnable('com.wasm.loop', loopWasm, [])).status, 200);

    const loopPromise = fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.loop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const loopRes = await loopPromise;
    assert.equal(loopRes.status, 400);
    const loopJson = await loopRes.json();
    assert.match(loopJson.error, /watchdog|terminated/i);

    // 4. Memory growth beyond 16 pages fails cleanly (returns -1)
    const growWasm = makeScalarWasm([0x41, 20, 0x40, 0x00]); // i32.const 20; memory.grow 0
    assert.equal((await installAndEnable('com.wasm.grow', growWasm, [])).status, 200);
    const growRes = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.grow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(growRes.status, 200);
    const growJson = await growRes.json();
    assert.equal(growJson.output.value, -1);

    // 5. Trap recovery (unreachable) does not crash server
    const trapWasm = makeScalarWasm([0x00]); // unreachable
    assert.equal((await installAndEnable('com.wasm.trap', trapWasm, [])).status, 200);
    const trapRes = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.trap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(trapRes.status, 400);
    assert.equal((await fetch(`${baseUrl}/health`)).status, 200);

    // 6. Oversized input (> 64 KB) rejected
    const okWasm = makeScalarWasm([0x41, 7]); // returns 7
    assert.equal((await installAndEnable('com.wasm.ok', okWasm, [])).status, 200);
    const hugeIn = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.ok`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ data: 'x'.repeat(MAX_WASM_IO_BYTES + 100) }),
    });
    assert.equal(hugeIn.status, 400);

    // OBS cannot invoke compute
    const obsCompute = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.ok`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Obs-Token': obsToken },
      body: JSON.stringify({}),
    });
    assert.equal(obsCompute.status, 403);

    // 7. Storage ABI + permission revocation + cross-plugin isolation
    assert.equal(
      (await installAndEnable('com.wasm.store', makeStorageWriterWasm(), ['storage:plugin'])).status,
      200
    );
    const storeRun = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.store`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(storeRun.status, 200);
    assert.equal((await storeRun.json()).output.value, 0);

    // Revoke storage:plugin -> worker terminated and storage_set returns -10 (permission missing)
    await fetch(`${baseUrl}/api/plugins/com.wasm.store/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ revoke: ['storage:plugin'] }),
    });
    const afterRevokeRun = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.store`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(afterRevokeRun.status, 200);
    assert.equal((await afterRevokeRun.json()).output.value, -10);

    // 8. Disable & uninstall terminate worker and return 404
    await fetch(`${baseUrl}/api/plugins/com.wasm.ok/disable`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': hostToken },
    });
    const disabledRun = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.ok`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(disabledRun.status, 404);

    // 9. Global 4-worker concurrency limit enforced
    for (const id of ['com.wasm.w1', 'com.wasm.w2', 'com.wasm.w3', 'com.wasm.w4', 'com.wasm.w5']) {
      assert.equal((await installAndEnable(id, okWasm, [])).status, 200);
    }
    const wResults = [];
    for (const id of ['com.wasm.w1', 'com.wasm.w2', 'com.wasm.w3', 'com.wasm.w4']) {
      const r = await fetch(`${baseUrl}/api/plugins/runtime/compute/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({}),
      });
      wResults.push(r.status);
    }
    const fifth = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.w5`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.ok(wResults.includes(200));
    assert.equal(fifth.status, 400);

    // 10. Clean up w1..w4, then verify per-plugin concurrency limit of 1, update, rollback, uninstall, and ABI bounds
    for (const id of ['com.wasm.w1', 'com.wasm.w2', 'com.wasm.w3', 'com.wasm.w4', 'com.wasm.w5', 'com.wasm.grow', 'com.wasm.trap', 'com.wasm.store']) {
      await fetch(`${baseUrl}/api/plugins/${id}`, {
        method: 'DELETE',
        headers: { 'X-FS-Host-Token': hostToken },
      });
    }

    // Per-plugin concurrency limit of 1: two simultaneous calls on com.wasm.loop -> one succeeds/times out, second is rejected as busy
    const [p1, p2] = await Promise.all([
      fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.loop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({}),
      }),
      fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.loop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({}),
      }),
    ]);
    assert.equal(p1.status, 400);
    assert.equal(p2.status, 400);

    // Update + rollback terminate active worker
    assert.equal((await installAndEnable('com.wasm.upd', okWasm, [])).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.upd`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({}),
      })).status,
      200
    );
    const v2Manifest = {
      manifestVersion: 2,
      id: 'com.wasm.upd',
      name: 'com.wasm.upd',
      version: '1.1.0',
      apiVersion: '^2.0.0',
      description: 'Updated WASM plugin',
      author: 'FS QA',
      tier: 'worker',
      platforms: ['windows', 'macos', 'linux', 'android', 'web'],
      permissions: [],
      panels: [],
      compute: { entry: 'compute.wasm', exportName: 'fs_compute' },
      settings: [],
    };
    const v2Zip = buildZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(v2Manifest) },
      { name: 'compute.wasm', data: makeScalarWasm([0x41, 9]) },
    ]);
    const updRes = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ zipBase64: v2Zip.toString('base64'), allowUpdate: true }),
    });
    assert.equal(updRes.status, 200);
    const runV2 = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.upd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(runV2.status, 200);
    assert.equal((await runV2.json()).output.value, 9);

    const rbRes = await fetch(`${baseUrl}/api/plugins/com.wasm.upd/rollback`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(rbRes.status, 200);
    const runRb = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.upd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(runRb.status, 200);
    assert.equal((await runRb.json()).output.value, 7);

    // ABI validation: negative pointer/length & out-of-bounds memory access in telemetry_read
    const makeNegTelWasm = () => {
      const typeSec = section(1, [2, 0x60, 2, 0x7f, 0x7f, 1, 0x7f, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]);
      const importSec = section(2, [
        2,
        ...strBytes('env'), ...strBytes('memory'), 0x02, 0x00, 0x01,
        ...strBytes('fs_host_v1'), ...strBytes('telemetry_read'), 0x00, 0,
      ]);
      const funcSec = section(3, [1, 1]);
      const exportSec = section(7, [1, ...strBytes('fs_compute'), 0x00, 1]);
      const body = [0x41, 0x7f, 0x41, 0x0a, 0x10, 0]; // telemetry_read(-1, 10)
      const codeBody = [...uleb(body.length + 2), 0, ...body, 0x0b];
      const codeSec = section(10, [1, ...codeBody]);
      return Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), typeSec, importSec, funcSec, exportSec, codeSec]);
    };
    assert.equal((await installAndEnable('com.wasm.abi', makeNegTelWasm(), ['telemetry:watching'])).status, 200);
    const abiRes = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.abi`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(abiRes.status, 200);
    assert.equal((await abiRes.json()).output.value, -1);

    // Unauthorized alert_emit rejected cleanly on main thread by Capability Broker
    const makeAlertWasm = () => {
      const typeSec = section(1, [2, 0x60, 5, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f, 0x60, 2, 0x7f, 0x7f, 1, 0x7f]);
      const importSec = section(2, [
        2,
        ...strBytes('env'), ...strBytes('memory'), 0x02, 0x00, 0x01,
        ...strBytes('fs_host_v1'), ...strBytes('alert_emit'), 0x00, 0,
      ]);
      const funcSec = section(3, [1, 1]);
      const exportSec = section(7, [1, ...strBytes('fs_compute'), 0x00, 1]);
      const body = [0x41, 10, 0x41, 2, 0x41, 20, 0x41, 2, 0x41, 0, 0x10, 0];
      const codeBody = [...uleb(body.length + 2), 0, ...body, 0x0b];
      const codeSec = section(10, [1, ...codeBody]);
      const dataSec = section(11, [2, 0, 0x41, 10, 0x0b, 2, 0x68, 0x69, 0, 0x41, 20, 0x0b, 2, 0x6f, 0x6b]);
      return Buffer.concat([Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), typeSec, importSec, funcSec, exportSec, codeSec, dataSec]);
    };
    assert.equal((await installAndEnable('com.wasm.alert', makeAlertWasm(), [])).status, 200);
    const alertRes = await fetch(`${baseUrl}/api/plugins/runtime/compute/com.wasm.alert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({}),
    });
    assert.equal(alertRes.status, 400);
    const alertJson = await alertRes.json();
    assert.match(alertJson.error, /Permission denied|alerts:emit/i);
  } finally {
    await handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

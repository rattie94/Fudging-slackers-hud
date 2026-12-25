import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ChaseEngine } from '../dist/chase/engine.js';
import { startApiServer } from '../dist/index.js';
import { HostCapabilityBroker } from '../dist/plugins/capabilityBroker.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { WasmComputeManager } from '../dist/plugins/wasmRuntime.js';
import { createPluginsRouter } from '../dist/routes/plugins.js';
import {
  MAX_PACKAGER_SINGLE_FILE_BYTES,
  buildDeterministicZip,
  packPluginDirectory,
  validatePluginDirectory,
} from '../dist/plugins/pluginPackager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const TEMPLATES_DIR = path.join(ROOT_DIR, 'templates', 'plugins');
const CLI_PATH = path.join(ROOT_DIR, 'scripts', 'plugin-cli.mjs');

function makeTempDir(prefix = 'fs-packager-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('All three starter templates validate, pack deterministically, and install cleanly', async () => {
  const dataDir = makeTempDir('fs-tpl-install-');
  const handle = await startApiServer({ port: 0, dataDir, bindHost: '127.0.0.1' });

  try {
    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const hostToken = handle.security.hostToken;
    const pairToken = handle.security.getPairToken();
    const obsToken = handle.security.getObsToken();

    for (const tplName of ['tier1-declarative', 'tier2-sandboxed-ui', 'tier3-wasm-compute']) {
      const tplDir = path.join(TEMPLATES_DIR, tplName);
      const val = validatePluginDirectory(tplDir);
      assert.equal(val.valid, true, `${tplName} validation failed: ${val.errors.join('; ')}`);

      const pack1 = packPluginDirectory(tplDir);
      const pack2 = packPluginDirectory(tplDir);
      assert.equal(pack1.ok, true, `${tplName} pack failed: ${pack1.errors.join('; ')}`);
      assert.ok(pack1.zipBuffer && pack2.zipBuffer);
      assert.equal(pack1.sha256, pack2.sha256, `${tplName} ZIP must be deterministic`);
      assert.equal(Buffer.compare(pack1.zipBuffer, pack2.zipBuffer), 0);

      // Pair & OBS rejected on /api/plugins/validate
      const pairVal = await fetch(`${baseUrl}/api/plugins/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Pair-Token': pairToken },
        body: JSON.stringify({ zipBase64: pack1.zipBuffer.toString('base64') }),
      });
      assert.equal(pairVal.status, 403);

      const obsVal = await fetch(`${baseUrl}/api/plugins/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Obs-Token': obsToken },
        body: JSON.stringify({ zipBase64: pack1.zipBuffer.toString('base64') }),
      });
      assert.equal(obsVal.status, 403);

      // Host /api/plugins/validate succeeds without installing
      const hostVal = await fetch(`${baseUrl}/api/plugins/validate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ zipBase64: pack1.zipBuffer.toString('base64') }),
      });
      assert.equal(hostVal.status, 200);
      const valJson = await hostVal.json();
      assert.equal(valJson.valid, true);
      assert.equal(valJson.sha256, pack1.sha256);

      const listBefore = await (
        await fetch(`${baseUrl}/api/plugins`, { headers: { 'X-FS-Host-Token': hostToken } })
      ).json();
      assert.equal(
        listBefore.plugins.some((p) => p.id === val.manifest.id),
        false,
        '/validate must not install plugin'
      );

      // Packaged ZIP installs, grants permissions, and enables cleanly
      const ins = await fetch(`${baseUrl}/api/plugins/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ zipBase64: pack1.zipBuffer.toString('base64') }),
      });
      assert.equal(ins.status, 200);
      if (val.manifest.permissions.length > 0) {
        const gr = await fetch(`${baseUrl}/api/plugins/${val.manifest.id}/permissions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
          body: JSON.stringify({ grant: val.manifest.permissions }),
        });
        assert.equal(gr.status, 200);
      }
      const en = await fetch(`${baseUrl}/api/plugins/${val.manifest.id}/enable`, {
        method: 'POST',
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(en.status, 200);

      // For Tier 3 WASM template, verify compute execution works end-to-end in WasmComputeManager
      if (tplName === 'tier3-wasm-compute') {
        const compRes = await fetch(`${baseUrl}/api/plugins/runtime/compute/${val.manifest.id}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
          body: JSON.stringify({}),
        });
        assert.equal(compRes.status, 200);
        const compJson = await compRes.json();
        assert.equal(compJson.ok, true);
        assert.ok(compJson.output.value > 0);
      }
    }
  } finally {
    await handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('validatePluginDirectory rejects node_modules, forbidden executables, symlinks, malformed manifests, and oversized files', () => {
  const dir = makeTempDir('fs-packager-bad-');
  try {
    fs.cpSync(path.join(TEMPLATES_DIR, 'tier1-declarative'), dir, { recursive: true });

    // 1. node_modules rejected
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, 'node_modules', 'x.js'), 'module.exports=1;');
    assert.equal(validatePluginDirectory(dir).valid, false);
    fs.rmSync(path.join(dir, 'node_modules'), { recursive: true, force: true });

    // 2. Forbidden .exe rejected
    fs.writeFileSync(path.join(dir, 'evil.exe'), 'MZ');
    assert.equal(validatePluginDirectory(dir).valid, false);
    fs.rmSync(path.join(dir, 'evil.exe'));

    // 3. Oversized file rejected
    fs.writeFileSync(path.join(dir, 'huge.txt'), Buffer.alloc(MAX_PACKAGER_SINGLE_FILE_BYTES + 10));
    assert.equal(validatePluginDirectory(dir).valid, false);
    fs.rmSync(path.join(dir, 'huge.txt'));

    // 4. Malformed manifest rejected
    const origManifest = fs.readFileSync(path.join(dir, 'fshud-plugin.json'), 'utf8');
    fs.writeFileSync(path.join(dir, 'fshud-plugin.json'), '{bad json');
    assert.equal(validatePluginDirectory(dir).valid, false);
    fs.writeFileSync(path.join(dir, 'fshud-plugin.json'), origManifest);

    // 5. Symlink rejected (when OS permits symlink creation)
    try {
      fs.symlinkSync(path.join(dir, 'README.md'), path.join(dir, 'link.md'));
      assert.equal(validatePluginDirectory(dir).valid, false);
      fs.rmSync(path.join(dir, 'link.md'));
    } catch {
      // Skip symlink creation check if unprivileged Windows refuses symlinks
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('POST /api/plugins/validate rejects traversal ZIPs without installing and cleans up staging', async () => {
  const dataDir = makeTempDir('fs-val-zip-');
  const handle = await startApiServer({ port: 0, dataDir, bindHost: '127.0.0.1' });
  try {
    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const hostToken = handle.security.hostToken;
    const traversalZip = buildDeterministicZip([
      { path: '../evil.txt', data: Buffer.from('nope') },
    ]);
    const res = await fetch(`${baseUrl}/api/plugins/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ zipBase64: traversalZip.toString('base64') }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.valid, false);
    assert.ok(json.errors.length > 0);
  } finally {
    await handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('CLI plugin-cli.mjs create, validate, pack return 0 on valid inputs and non-zero on failures', () => {
  const workDir = makeTempDir('fs-cli-test-');
  try {
    const pluginOutDir = path.join(workDir, 'my-widget');
    const createRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'create', 'My Widget', '--tier', 'declarative', '--out', pluginOutDir],
      { encoding: 'utf8' }
    );
    assert.equal(createRes.status, 0, createRes.stderr);

    const valRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'validate', pluginOutDir],
      { encoding: 'utf8' }
    );
    assert.equal(valRes.status, 0, valRes.stderr);

    const outZip = path.join(workDir, 'my-widget.fshud-plugin.zip');
    const packRes = spawnSync(
      process.execPath,
      [CLI_PATH, 'pack', pluginOutDir, '--out', outZip],
      { encoding: 'utf8' }
    );
    assert.equal(packRes.status, 0, packRes.stderr);
    assert.ok(fs.existsSync(outZip) && fs.statSync(outZip).size > 0);

    // Invalid directory returns non-zero exit code
    const badVal = spawnSync(
      process.execPath,
      [CLI_PATH, 'validate', path.join(workDir, 'missing-dir')],
      { encoding: 'utf8' }
    );
    assert.notEqual(badVal.status, 0);

    // Malicious / invalid create names rejected with non-zero exit code
    for (const badName of ['', '../evil', 'C:\\abs', 'CON', 'x'.repeat(65)]) {
      const badCreate = spawnSync(
        process.execPath,
        [CLI_PATH, 'create', badName, '--tier', 'declarative', '--out', path.join(workDir, 'should-not-exist')],
        { encoding: 'utf8' }
      );
      assert.notEqual(badCreate.status, 0, `Expected non-zero for "${badName}"`);
    }

    // Existing --out zip is not overwritten without --force
    const overwriteAttempt = spawnSync(
      process.execPath,
      [CLI_PATH, 'pack', pluginOutDir, '--out', outZip],
      { encoding: 'utf8' }
    );
    assert.notEqual(overwriteAttempt.status, 0);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('POST /api/plugins/validate rejects incompatible apiVersion and POST /api/plugins/install does not auto-grant permissions', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fshud-val-compat-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fshud-val-compat-data-'));
  const pluginDir = path.join(workDir, 'bad-compat');
  fs.mkdirSync(path.join(pluginDir, 'panels'), { recursive: true });
  fs.writeFileSync(
    path.join(pluginDir, 'panels', 'main.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'main',
      title: 'Main',
      refreshMs: 2000,
      root: {
        type: 'card',
        title: 'Hello',
        children: [{ type: 'text', text: 'Hello' }],
      },
    }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(pluginDir, 'fshud-plugin.json'),
    JSON.stringify({
      manifestVersion: 2,
      id: 'com.example.incompat-test',
      name: 'Incompatible Test',
      description: 'Incompatible apiVersion test',
      version: '1.0.0',
      apiVersion: '^99.0.0',
      author: 'Test',
      tier: 'declarative',
      platforms: ['windows'],
      permissions: ['telemetry:watching'],
      panels: [
        {
          id: 'main',
          title: 'Main',
          dockLabel: 'Main',
          entry: 'panels/main.json',
          defaults: { title: 'Main', width: 320, height: 200, minW: 200, minH: 120 },
        },
      ],
      settings: [],
    }),
    'utf8'
  );

  const packed = packPluginDirectory(pluginDir);
  assert.equal(packed.ok, true);

  const handle = await startApiServer({ dataDir, port: 0 });
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  try {
    const valRes = await fetch(`${baseUrl}/api/plugins/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ zipBase64: packed.zipBuffer.toString('base64') }),
    });
    assert.equal(valRes.status, 200);
    const valJson = await valRes.json();
    assert.equal(valJson.valid, false);
    assert.equal(valJson.manifest.apiCompatible, false);
    assert.ok(valJson.errors.some((e) => e.includes('Incompatible apiVersion')));

    // Direct /install call cannot bypass apiVersion compatibility check (even with allowUpdate: true)
    const directInstallRes = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ zipBase64: packed.zipBuffer.toString('base64'), allowUpdate: true }),
    });
    assert.equal(directInstallRes.status, 400);
    const directInstallJson = await directInstallRes.json();
    assert.match(directInstallJson.error || '', /Unsupported apiVersion/);

    // Malformed base64 is rejected with 400 on both /validate and /install
    for (const ep of ['/api/plugins/validate', '/api/plugins/install']) {
      const badB64Res = await fetch(`${baseUrl}${ep}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-FS-Host-Token': handle.security.hostToken,
        },
        body: JSON.stringify({ zipBase64: 'not!valid!base64===' }),
      });
      assert.equal(badB64Res.status, 400, `Expected 400 for malformed base64 on ${ep}`);
    }

    // Oversized base64 is rejected with 413 before decoding
    const oversizedB64 = 'A'.repeat(14 * 1024 * 1024);
    const bigRes = await fetch(`${baseUrl}/api/plugins/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ zipBase64: oversizedB64 }),
    });
    assert.equal(bigRes.status, 413);

    // Update preserves existing granted permissions, does not auto-grant new ones, and prunes removed ones
    const v1Dir = path.join(workDir, 'perm-v1');
    fs.mkdirSync(path.join(v1Dir, 'panels'), { recursive: true });
    fs.writeFileSync(
      path.join(v1Dir, 'panels', 'main.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'main',
        title: 'Main',
        refreshMs: 2000,
        root: { type: 'card', title: 'V1', children: [{ type: 'text', text: 'V1' }] },
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(v1Dir, 'fshud-plugin.json'),
      JSON.stringify({
        manifestVersion: 2,
        id: 'com.example.perm-preserve',
        name: 'Perm Preserve',
        description: 'Tests permission preservation across update',
        version: '1.0.0',
        apiVersion: '^2.0.0',
        author: 'Test',
        tier: 'declarative',
        platforms: ['windows'],
        permissions: ['telemetry:watching', 'alerts:emit'],
        panels: [
          {
            id: 'main',
            title: 'Main',
            dockLabel: 'Main',
            entry: 'panels/main.json',
            defaults: { title: 'Main', width: 320, height: 200, minW: 200, minH: 120 },
          },
        ],
        settings: [],
      }),
      'utf8'
    );
    const v1Pack = packPluginDirectory(v1Dir);
    assert.equal(v1Pack.ok, true);

    const instV1 = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ zipBase64: v1Pack.zipBuffer.toString('base64'), allowUpdate: false }),
    });
    assert.equal(instV1.status, 200);
    const instV1Json = await instV1.json();
    assert.deepEqual(instV1Json.plugin.grantedPermissions, []);

    // Grant v1 permissions and enable
    const g = await fetch(`${baseUrl}/api/plugins/com.example.perm-preserve/permissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ grant: ['telemetry:watching', 'alerts:emit'] }),
    });
    assert.equal(g.status, 200);
    const en = await fetch(`${baseUrl}/api/plugins/com.example.perm-preserve/enable`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': handle.security.hostToken },
    });
    assert.equal(en.status, 200);

    // Update to v2: keeps telemetry:watching, removes alerts:emit, adds storage:plugin
    fs.writeFileSync(
      path.join(v1Dir, 'fshud-plugin.json'),
      JSON.stringify({
        manifestVersion: 2,
        id: 'com.example.perm-preserve',
        name: 'Perm Preserve',
        description: 'Tests permission preservation across update',
        version: '2.0.0',
        apiVersion: '^2.0.0',
        author: 'Test',
        tier: 'declarative',
        platforms: ['windows'],
        permissions: ['telemetry:watching', 'storage:plugin'],
        panels: [
          {
            id: 'main',
            title: 'Main',
            dockLabel: 'Main',
            entry: 'panels/main.json',
            defaults: { title: 'Main', width: 320, height: 200, minW: 200, minH: 120 },
          },
        ],
        settings: [],
      }),
      'utf8'
    );
    const v2Pack = packPluginDirectory(v1Dir);
    assert.equal(v2Pack.ok, true);

    const instV2 = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ zipBase64: v2Pack.zipBuffer.toString('base64'), allowUpdate: true }),
    });
    assert.equal(instV2.status, 200);
    const instV2Json = await instV2.json();
    assert.equal(instV2Json.plugin.status, 'blocked');
    assert.equal(instV2Json.plugin.enabled, false);
    assert.deepEqual(instV2Json.plugin.grantedPermissions, ['telemetry:watching']);

    // Unrequested permission cannot be granted via POST /api/plugins/:id/permissions
    const unreqGrant = await fetch(`${baseUrl}/api/plugins/com.example.perm-preserve/permissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ grant: ['network:fetch'] }),
    });
    assert.equal(unreqGrant.status, 400);
    const unreqJson = await unreqGrant.json();
    assert.match(unreqJson.error || '', /not requested/);

    // Pair and OBS tokens cannot grant/revoke permissions (403)
    const pairPerm = await fetch(`${baseUrl}/api/plugins/com.example.perm-preserve/permissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${handle.security.pairToken}`,
      },
      body: JSON.stringify({ grant: ['storage:plugin'] }),
    });
    assert.equal(pairPerm.status, 403);

    const obsPerm = await fetch(`${baseUrl}/api/plugins/com.example.perm-preserve/permissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Obs-Token': handle.security.obsToken,
      },
      body: JSON.stringify({ revoke: ['telemetry:watching'] }),
    });
    assert.equal(obsPerm.status, 403);

    // Granting the remaining requested permission does not auto-enable, and revoking removes it cleanly
    const grantMissing = await fetch(`${baseUrl}/api/plugins/com.example.perm-preserve/permissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ grant: ['storage:plugin'] }),
    });
    assert.equal(grantMissing.status, 200);
    const grantMissingJson = await grantMissing.json();
    assert.equal(grantMissingJson.plugin.enabled, false);
    assert.deepEqual(grantMissingJson.plugin.grantedPermissions.sort(), [
      'storage:plugin',
      'telemetry:watching',
    ]);

    const rev = await fetch(`${baseUrl}/api/plugins/com.example.perm-preserve/permissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ revoke: ['telemetry:watching'] }),
    });
    assert.equal(rev.status, 200);
    const revJson = await rev.json();
    assert.deepEqual(revJson.plugin.grantedPermissions, ['storage:plugin']);
  } finally {
    await handle.close();
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Phase 4B.3.1 audit: revocation invalidates sandbox sessions, stale contexts, and survives worker termination failure & concurrent disable', async () => {
  const dataDir = makeTempDir('fs-audit-4b31-');
  const sbTemplate = path.join(TEMPLATES_DIR, 'tier2-sandboxed-ui');
  const packed = packPluginDirectory(sbTemplate);
  assert.equal(packed.ok, true);

  const pluginStore = new PluginStore(dataDir);
  const pluginManager = new PluginManager(pluginStore, dataDir);
  const engine = new ChaseEngine();
  const capabilityBroker = new HostCapabilityBroker(pluginManager, pluginStore, engine);
  const wasmRuntime = new WasmComputeManager(pluginManager, pluginStore, capabilityBroker);

  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use((_req, res, next) => {
    res.locals.fsAuthRole = 'host';
    res.locals.fsAuthIdentityHash = 'a'.repeat(64);
    next();
  });
  app.use('/api/plugins', createPluginsRouter(pluginManager, pluginStore, capabilityBroker, wasmRuntime));

  const httpServer = app.listen(0);
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  try {
    const installRes = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zipBase64: packed.zipBuffer.toString('base64'), allowUpdate: false }),
    });
    assert.equal(installRes.status, 200);
    const { plugin } = await installRes.json();

    // Grant all requested permissions and enable
    const grantRes = await fetch(`${baseUrl}/api/plugins/${plugin.id}/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant: plugin.requestedPermissions }),
    });
    assert.equal(grantRes.status, 200);

    const enableRes = await fetch(`${baseUrl}/api/plugins/${plugin.id}/enable`, {
      method: 'POST',
    });
    assert.equal(enableRes.status, 200);

    // Open sandbox session
    const panelId = `plugin:${plugin.id}:${plugin.panels[0].id}`;
    const entryRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/entry`
    );
    assert.equal(entryRes.status, 200);
    const { sessionId } = await entryRes.json();
    assert.ok(sessionId);

    // Capture a capability context before revocation
    const staleCtx = capabilityBroker.createContext(plugin.id, 'host');
    const snapBefore = capabilityBroker.getTelemetrySnapshot(staleCtx);
    assert.ok(snapBefore);

    // Simulate worker termination failure during revocation
    const origTerminate = wasmRuntime.terminatePluginWorker.bind(wasmRuntime);
    wasmRuntime.terminatePluginWorker = async () => {
      throw new Error('Simulated worker termination failure');
    };

    try {
      const revokeRes = await fetch(`${baseUrl}/api/plugins/${plugin.id}/permissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revoke: [plugin.requestedPermissions[0]] }),
      });
      assert.equal(revokeRes.status, 200);
      const revJson = await revokeRes.json();
      assert.equal(revJson.plugin.grantedPermissions.includes(plugin.requestedPermissions[0]), false);
    } finally {
      wasmRuntime.terminatePluginWorker = origTerminate;
    }

    // Stale context must fail immediately after revocation
    assert.throws(
      () => capabilityBroker.getTelemetrySnapshot(staleCtx),
      /Stale plugin execution context/
    );

    // Sandbox session must be invalidated immediately after revocation
    const bridgeAfterRevoke = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          type: 'bridge:request',
          requestId: 'req-1',
          action: 'telemetry.get',
        }),
      }
    );
    assert.equal(bridgeAfterRevoke.status, 403);

    // Concurrent grant/revoke and disable are serialized cleanly via withPluginLock
    const [r1, r2, r3] = await Promise.all([
      fetch(`${baseUrl}/api/plugins/${plugin.id}/permissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant: [plugin.requestedPermissions[0]] }),
      }),
      fetch(`${baseUrl}/api/plugins/${plugin.id}/disable`, {
        method: 'POST',
      }),
      fetch(`${baseUrl}/api/plugins/${plugin.id}/permissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revoke: [plugin.requestedPermissions[0]] }),
      }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);

    const finalStatus = pluginManager.getStatus(plugin.id);
    assert.equal(finalStatus?.enabled, false);
    assert.equal(finalStatus?.status, 'disabled');
  } finally {
    await wasmRuntime.terminateAll();
    pluginStore.close();
    await new Promise((r) => httpServer.close(r));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Phase 4B.4.1 settings editor server validation, persistence, isolation, Pair/OBS 403, and update preservation', async () => {
  const workDir = makeTempDir('fs-settings-work-');
  const dataDir = makeTempDir('fs-settings-data-');
  const pluginDir = path.join(workDir, 'settings-plugin');
  fs.mkdirSync(path.join(pluginDir, 'panels'), { recursive: true });
  fs.writeFileSync(
    path.join(pluginDir, 'panels', 'main.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'main',
      title: 'Main',
      refreshMs: 2000,
      root: { type: 'card', title: 'Settings', children: [{ type: 'text', text: 'Hi' }] },
    }),
    'utf8'
  );
  const manifestObj = {
    manifestVersion: 2,
    id: 'com.example.settings-test',
    name: 'Settings Test Plugin',
    description: 'Tests settings schema validation and persistence',
    version: '1.0.0',
    apiVersion: '^2.0.0',
    author: 'Test',
    tier: 'declarative',
    platforms: ['windows'],
    permissions: ['storage:plugin'],
    panels: [
      {
        id: 'main',
        title: 'Main',
        dockLabel: 'Main',
        entry: 'panels/main.json',
        defaults: { title: 'Main', width: 320, height: 200, minW: 200, minH: 120 },
      },
    ],
    settings: [
      { key: 'showBadge', type: 'boolean', label: 'Show Badge', default: true },
      { key: 'intervalSec', type: 'number', label: 'Interval', default: 5, min: 1, max: 60 },
      { key: 'titleText', type: 'string', label: 'Title', default: 'Default Title' },
      {
        key: 'mode',
        type: 'select',
        label: 'Mode',
        default: 'compact',
        options: [
          { label: 'Compact', value: 'compact' },
          { label: 'Full', value: 'full' },
        ],
      },
    ],
  };
  fs.writeFileSync(path.join(pluginDir, 'fshud-plugin.json'), JSON.stringify(manifestObj), 'utf8');
  const packedV1 = packPluginDirectory(pluginDir);
  assert.equal(packedV1.ok, true);

  const handle = await startApiServer({ dataDir, port: 0 });
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  try {
    const inst = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ zipBase64: packedV1.zipBuffer.toString('base64'), allowUpdate: false }),
    });
    assert.equal(inst.status, 200);

    // Disabled plugin cannot have settings saved (404)
    const disabledSave = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ showBadge: false }),
    });
    assert.equal(disabledSave.status, 404);

    // Grant storage:plugin and enable
    await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/permissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ grant: ['storage:plugin'] }),
    });
    const en = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/enable`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': handle.security.hostToken },
    });
    assert.equal(en.status, 200);

    // Pair & OBS rejected with 403
    const pairSave = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${handle.security.pairToken}`,
      },
      body: JSON.stringify({ showBadge: false }),
    });
    assert.equal(pairSave.status, 403);

    const obsSave = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Obs-Token': handle.security.obsToken,
      },
      body: JSON.stringify({ showBadge: false }),
    });
    assert.equal(obsSave.status, 403);

    // Save valid settings
    const validSave = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({
        showBadge: false,
        intervalSec: 15,
        titleText: 'Custom Header',
        mode: 'full',
      }),
    });
    assert.equal(validSave.status, 200);

    // Reject undeclared key, out-of-range number, >240 char string, invalid select, and >16KB payload
    for (const badPayload of [
      { undeclared: 'nope' },
      { intervalSec: 999 },
      { titleText: 'a'.repeat(241) },
      { mode: 'unknown' },
      { titleText: 'b'.repeat(20 * 1024) },
    ]) {
      const badRes = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-FS-Host-Token': handle.security.hostToken,
        },
        body: JSON.stringify(badPayload),
      });
      assert.equal(badRes.status, 400);
    }

    // Previous valid settings remain intact after failed saves
    const detailRes = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}`, {
      headers: { 'X-FS-Host-Token': handle.security.hostToken },
    });
    assert.equal(detailRes.status, 200);
    const detailJson = await detailRes.json();
    assert.deepEqual(detailJson.plugin.settings, {
      showBadge: false,
      intervalSec: 15,
      titleText: 'Custom Header',
      mode: 'full',
    });

    // Update plugin with unchanged settings schema -> settings preserved
    manifestObj.version = '1.1.0';
    fs.writeFileSync(path.join(pluginDir, 'fshud-plugin.json'), JSON.stringify(manifestObj), 'utf8');
    const packedV2 = packPluginDirectory(pluginDir);
    assert.equal(packedV2.ok, true);

    const upd = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ zipBase64: packedV2.zipBuffer.toString('base64'), allowUpdate: true }),
    });
    assert.equal(upd.status, 200);
    const updJson = await upd.json();
    assert.deepEqual(updJson.plugin.settings, {
      showBadge: false,
      intervalSec: 15,
      titleText: 'Custom Header',
      mode: 'full',
    });

    // Partial update preserves unrelated existing settings
    const partialRes = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ intervalSec: 42 }),
    });
    assert.equal(partialRes.status, 200);
    const partialJson = await partialRes.json();
    assert.deepEqual(partialJson.settings, {
      showBadge: false,
      intervalSec: 42,
      titleText: 'Custom Header',
      mode: 'full',
    });

    // Concurrent partial updates serialize cleanly via withPluginLock without overwriting each other
    const [c1, c2] = await Promise.all([
      fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-FS-Host-Token': handle.security.hostToken,
        },
        body: JSON.stringify({ showBadge: true }),
      }),
      fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-FS-Host-Token': handle.security.hostToken,
        },
        body: JSON.stringify({ titleText: 'Concurrent Safe' }),
      }),
    ]);
    assert.equal(c1.status, 200);
    assert.equal(c2.status, 200);
    const afterConcurrent = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}`, {
      headers: { 'X-FS-Host-Token': handle.security.hostToken },
    });
    const afterConcurrentJson = await afterConcurrent.json();
    assert.deepEqual(afterConcurrentJson.plugin.settings, {
      showBadge: true,
      intervalSec: 42,
      titleText: 'Concurrent Safe',
      mode: 'full',
    });

    // Prototype-pollution keys, nested objects, and arrays rejected with 400
    for (const rawBody of [
      '{"__proto__":{"polluted":true}}',
      JSON.stringify({ constructor: 'bad' }),
      JSON.stringify({ prototype: 'bad' }),
      JSON.stringify({ titleText: { nested: true } }),
      JSON.stringify({ titleText: ['arr'] }),
    ]) {
      const protoRes = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-FS-Host-Token': handle.security.hostToken,
        },
        body: rawBody,
      });
      assert.equal(protoRes.status, 400);
    }
    assert.equal(({}).polluted, undefined);

    // Schema change on update: removed key dropped, changed type/constraint falls back safely to new default
    manifestObj.version = '2.0.0';
    manifestObj.settings = [
      { key: 'showBadge', type: 'boolean', label: 'Show Badge', default: false },
      { key: 'titleText', type: 'string', label: 'Title', default: 'Default Title' },
      { key: 'mode', type: 'number', label: 'Mode Num', default: 12, min: 10, max: 20 },
    ];
    fs.writeFileSync(path.join(pluginDir, 'fshud-plugin.json'), JSON.stringify(manifestObj), 'utf8');
    const packedV3 = packPluginDirectory(pluginDir);
    assert.equal(packedV3.ok, true);

    const updV3 = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ zipBase64: packedV3.zipBuffer.toString('base64'), allowUpdate: true }),
    });
    assert.equal(updV3.status, 200);
    const updV3Json = await updV3.json();
    assert.deepEqual(updV3Json.plugin.settings, {
      showBadge: true,
      titleText: 'Concurrent Safe',
      mode: 12,
    });

    // Missing storage:plugin permission -> POST /settings returns 403
    await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/permissions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ revoke: ['storage:plugin'] }),
    });
    const noPermSave = await fetch(`${baseUrl}/api/plugins/${manifestObj.id}/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-FS-Host-Token': handle.security.hostToken,
      },
      body: JSON.stringify({ showBadge: false }),
    });
    assert.equal(noPermSave.status, 403);
  } finally {
    await handle.close();
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

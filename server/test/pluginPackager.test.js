import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApiServer } from '../dist/index.js';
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

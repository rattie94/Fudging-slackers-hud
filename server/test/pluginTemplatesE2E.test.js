import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApiServer } from '../dist/index.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const TEMPLATES_DIR = path.join(ROOT_DIR, 'templates', 'plugins');
const CLI_PATH = path.join(ROOT_DIR, 'scripts', 'plugin-cli.mjs');

function makeTempDir(prefix = 'fs-4c3-e2e-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(args, cwd) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

test('Phase 4C.3 CLI workflow: create, validate, deterministic pack, and invalid-input rejection across all 3 tiers', () => {
  const workDir = makeTempDir('fs-4c3-cli-');
  try {
    const tiers = [
      ['declarative', 'e2e-tier1'],
      ['sandboxed-ui', 'e2e-tier2'],
      ['worker', 'e2e-tier3'],
    ];

    for (const [tier, name] of tiers) {
      const pluginDir = path.join(workDir, `com.community.${name}`);
      const createRes = runCli(['create', name, '--tier', tier, '--out', pluginDir], workDir);
      assert.equal(createRes.status, 0, `plugin:create failed for ${tier}: ${createRes.stderr}`);
      assert.match(createRes.stdout, new RegExp(`Created ${tier} plugin`));

      const valRes = runCli(['validate', pluginDir], workDir);
      assert.equal(valRes.status, 0, `plugin:validate failed for ${tier}: ${valRes.stderr}`);
      assert.match(valRes.stdout, /^VALID:/m);

      const zip1 = path.join(workDir, `${name}-1.fshud-plugin.zip`);
      const zip2 = path.join(workDir, `${name}-2.fshud-plugin.zip`);
      const pack1 = runCli(['pack', pluginDir, '--out', zip1], workDir);
      const pack2 = runCli(['pack', pluginDir, '--out', zip2], workDir);
      assert.equal(pack1.status, 0, `pack1 failed for ${tier}: ${pack1.stderr}`);
      assert.equal(pack2.status, 0, `pack2 failed for ${tier}: ${pack2.stderr}`);
      assert.equal(sha256File(zip1), sha256File(zip2), `${tier} repeated pack SHA-256 mismatch`);
      assert.equal(Buffer.compare(fs.readFileSync(zip1), fs.readFileSync(zip2)), 0);
    }

    // Invalid names rejected safely
    for (const badName of ['../escape', 'CON', '']) {
      const badCreate = runCli(['create', badName, '--tier', 'declarative'], workDir);
      assert.notEqual(badCreate.status, 0, `Expected failure for invalid plugin name: ${badName}`);
    }

    // Invalid manifest fails validation & packaging safely
    const brokenDir = path.join(workDir, 'broken-plugin');
    fs.mkdirSync(brokenDir, { recursive: true });
    fs.writeFileSync(path.join(brokenDir, 'fshud-plugin.json'), '{"manifestVersion": 2}', 'utf8');
    const badVal = runCli(['validate', brokenDir], workDir);
    assert.notEqual(badVal.status, 0);
    const badPack = runCli(['pack', brokenDir, '--out', path.join(workDir, 'broken.zip')], workDir);
    assert.notEqual(badPack.status, 0);
    assert.equal(fs.existsSync(path.join(workDir, 'broken.zip')), false);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('Phase 4C.3 E2E template verification: Tier 1, Tier 2, and Tier 3 create/pack -> install -> grant -> enable -> execute -> logs/diagnostics -> uninstall', async () => {
  const dataDir = makeTempDir('fs-4c3-data-');
  const handle = await startApiServer({ port: 0, dataDir, bindHost: '127.0.0.1' });

  try {
    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const hostToken = handle.security.hostToken;
    const pairToken = handle.security.getPairToken();
    const obsToken = handle.security.getObsToken();

    const hostHeaders = {
      'Content-Type': 'application/json',
      'X-FS-Host-Token': hostToken,
    };

    const packTemplate = (tplName) => {
      const tplDir = path.join(TEMPLATES_DIR, tplName);
      const p1 = packPluginDirectory(tplDir);
      const p2 = packPluginDirectory(tplDir);
      assert.equal(p1.ok, true, `${tplName} pack failed: ${p1.errors.join('; ')}`);
      assert.equal(p1.sha256, p2.sha256, `${tplName} deterministic hash mismatch`);
      assert.ok(p1.zipBuffer);
      return p1.zipBuffer.toString('base64');
    };

    // --- TIER 1: Declarative Template ---
    {
      const pluginId = 'com.example.tier1-power-glance';
      const panelId = `plugin:${pluginId}:glance`;
      const zipBase64 = packTemplate('tier1-declarative');

      // Validate endpoint
      const valRes = await fetch(`${baseUrl}/api/plugins/validate`, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({ zipBase64 }),
      });
      assert.equal(valRes.status, 200);
      const valJson = await valRes.json();
      assert.equal(valJson.valid, true);
      assert.equal(valJson.manifest?.apiCompatible, true);

      // Install -> installed, 0 permissions granted
      const instRes = await fetch(`${baseUrl}/api/plugins/install`, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({ zipBase64, allowUpdate: false }),
      });
      assert.equal(instRes.status, 200);
      const instJson = await instRes.json();
      assert.equal(instJson.plugin.status, 'installed');
      assert.deepEqual(instJson.plugin.grantedPermissions, []);

      // Unauthenticated & Pair/OBS rejections on host-only endpoints
      assert.equal((await fetch(`${baseUrl}/api/plugins/${pluginId}/enable`, { method: 'POST' })).status, 401);
      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/${pluginId}/enable`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${pairToken}` },
          })
        ).status,
        403
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/${pluginId}/enable`, {
            method: 'POST',
            headers: { 'X-FS-Obs-Token': obsToken },
          })
        ).status,
        403
      );

      // Grant declared permissions & enable
      const grantRes = await fetch(`${baseUrl}/api/plugins/${pluginId}/permissions`, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({ grant: ['telemetry:watching', 'telemetry:route'] }),
      });
      assert.equal(grantRes.status, 200);

      const enRes = await fetch(`${baseUrl}/api/plugins/${pluginId}/enable`, {
        method: 'POST',
        headers: hostHeaders,
      });
      assert.equal(enRes.status, 200);

      // Runtime panels & data endpoint
      const panelsRes = await fetch(`${baseUrl}/api/plugins/runtime/panels`, {
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(panelsRes.status, 200);
      const panelsJson = await panelsRes.json();
      assert.ok(panelsJson.panels.some((p) => p.id === panelId));

      const dataRes = await fetch(`${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`, {
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(dataRes.status, 200);
      const dataJson = await dataRes.json();
      assert.equal(dataJson.panelId, panelId);
      assert.equal(dataJson.settings.headerLabel, 'Live Effort');
      assert.ok(dataJson.telemetry.watching);
      assert.ok(dataJson.telemetry.route);
      assert.equal(dataJson.telemetry.nearby, undefined);
      assert.equal(dataJson.telemetry.segments, undefined);

      // Settings write rejected when storage:plugin was not declared/granted
      const setRes = await fetch(`${baseUrl}/api/plugins/${pluginId}/settings`, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({ headerLabel: 'Blocked Write' }),
      });
      assert.equal(setRes.status >= 400, true);

      // Logs & diagnostics (no secret/path leakage)
      const logsRes = await fetch(`${baseUrl}/api/plugins/${pluginId}/logs`, {
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(logsRes.status, 200);
      const diagRes = await fetch(`${baseUrl}/api/plugins/${pluginId}/diagnostics`, {
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(diagRes.status, 200);
      const diagText = JSON.stringify(await diagRes.json());
      assert.equal(diagText.includes(hostToken), false);
      assert.equal(diagText.includes(pairToken), false);
      assert.equal(diagText.includes(obsToken), false);
      assert.equal(diagText.includes(dataDir), false);

      // Uninstall & verify cleanup
      const delRes = await fetch(`${baseUrl}/api/plugins/${pluginId}`, {
        method: 'DELETE',
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(delRes.status, 200);
      const afterDel = await fetch(`${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`, {
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(afterDel.status, 404);
    }

    // --- TIER 2: Sandboxed UI Template ---
    {
      const pluginId = 'com.example.tier2-sandboxed-widget';
      const panelId = `plugin:${pluginId}:widget`;
      const zipBase64 = packTemplate('tier2-sandboxed-ui');

      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/install`, {
            method: 'POST',
            headers: hostHeaders,
            body: JSON.stringify({ zipBase64, allowUpdate: false }),
          })
        ).status,
        200
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/${pluginId}/permissions`, {
            method: 'POST',
            headers: hostHeaders,
            body: JSON.stringify({ grant: ['telemetry:watching', 'storage:plugin'] }),
          })
        ).status,
        200
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/${pluginId}/enable`, {
            method: 'POST',
            headers: hostHeaders,
          })
        ).status,
        200
      );

      // Entry endpoint & CSP / no-credential checks
      const entryRes = await fetch(
        `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/entry`,
        { headers: { 'X-FS-Host-Token': hostToken } }
      );
      assert.equal(entryRes.status, 200);
      const entryJson = await entryRes.json();
      assert.ok(entryJson.sessionId);
      assert.match(entryJson.csp, /default-src 'none'/);
      assert.match(entryJson.csp, /connect-src 'none'/);
      assert.equal(entryJson.html.includes(hostToken), false);
      assert.equal(entryJson.html.includes(pairToken), false);
      assert.equal(entryJson.html.includes(obsToken), false);

      const bridgeUrl = `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/bridge`;

      // Bridge telemetry:get
      const telRes = await fetch(bridgeUrl, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({ sessionId: entryJson.sessionId, capability: 'telemetry:get', payload: {} }),
      });
      assert.equal(telRes.status, 200);
      const telJson = await telRes.json();
      assert.equal(telJson.ok, true);
      assert.ok(telJson.result.watching);
      assert.equal(telJson.result.nearby, undefined);

      // Bridge storage:get / storage:set (visitCount)
      const get1 = await fetch(bridgeUrl, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({
          sessionId: entryJson.sessionId,
          capability: 'storage:get',
          payload: { key: 'visitCount' },
        }),
      });
      assert.equal((await get1.json()).result, null);

      const set1 = await fetch(bridgeUrl, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({
          sessionId: entryJson.sessionId,
          capability: 'storage:set',
          payload: { key: 'visitCount', value: 1 },
        }),
      });
      assert.equal((await set1.json()).result, true);

      const get2 = await fetch(bridgeUrl, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({
          sessionId: entryJson.sessionId,
          capability: 'storage:get',
          payload: { key: 'visitCount' },
        }),
      });
      assert.equal((await get2.json()).result, 1);

      // Unrequested network:fetch rejected; OBS role rejected on bridge
      const netDeny = await fetch(bridgeUrl, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({
          sessionId: entryJson.sessionId,
          capability: 'network:fetch',
          payload: { url: 'https://example.com' },
        }),
      });
      assert.equal(netDeny.status, 403);

      const obsBridge = await fetch(bridgeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Obs-Token': obsToken },
        body: JSON.stringify({ sessionId: entryJson.sessionId, capability: 'telemetry:get', payload: {} }),
      });
      assert.equal(obsBridge.status, 403);

      // Teardown invalidates session
      const tdRes = await fetch(
        `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/teardown`,
        {
          method: 'POST',
          headers: hostHeaders,
          body: JSON.stringify({ sessionId: entryJson.sessionId }),
        }
      );
      assert.equal(tdRes.status, 200);
      const afterTd = await fetch(bridgeUrl, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({ sessionId: entryJson.sessionId, capability: 'telemetry:get', payload: {} }),
      });
      assert.equal(afterTd.status, 403);

      // Logs, diagnostics & uninstall
      assert.equal(
        (await fetch(`${baseUrl}/api/plugins/${pluginId}/logs`, { headers: { 'X-FS-Host-Token': hostToken } })).status,
        200
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/plugins/${pluginId}/diagnostics`, { headers: { 'X-FS-Host-Token': hostToken } }))
          .status,
        200
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/plugins/${pluginId}`, { method: 'DELETE', headers: { 'X-FS-Host-Token': hostToken } }))
          .status,
        200
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/entry`, {
            headers: { 'X-FS-Host-Token': hostToken },
          })
        ).status,
        404
      );
    }

    // --- TIER 3: WASM Compute Template ---
    {
      const pluginId = 'com.example.tier3-wasm-compute';
      const zipBase64 = packTemplate('tier3-wasm-compute');

      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/install`, {
            method: 'POST',
            headers: hostHeaders,
            body: JSON.stringify({ zipBase64, allowUpdate: false }),
          })
        ).status,
        200
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/${pluginId}/permissions`, {
            method: 'POST',
            headers: hostHeaders,
            body: JSON.stringify({ grant: ['telemetry:watching'] }),
          })
        ).status,
        200
      );
      assert.equal(
        (
          await fetch(`${baseUrl}/api/plugins/${pluginId}/enable`, {
            method: 'POST',
            headers: hostHeaders,
          })
        ).status,
        200
      );

      // OBS cannot invoke compute
      const obsComp = await fetch(`${baseUrl}/api/plugins/runtime/compute/${pluginId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Obs-Token': obsToken },
        body: JSON.stringify({}),
      });
      assert.equal(obsComp.status, 403);

      // Host invokes prebuilt compute.wasm -> returns telemetry byte count
      const compRes = await fetch(`${baseUrl}/api/plugins/runtime/compute/${pluginId}`, {
        method: 'POST',
        headers: hostHeaders,
        body: JSON.stringify({}),
      });
      assert.equal(compRes.status, 200);
      const compJson = await compRes.json();
      assert.equal(compJson.ok, true);
      assert.equal(typeof compJson.output?.value, 'number');
      assert.ok(compJson.output.value > 0);

      const latestRes = await fetch(`${baseUrl}/api/plugins/runtime/compute/${pluginId}/latest`, {
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(latestRes.status, 200);
      const latestJson = await latestRes.json();
      assert.equal(latestJson.latest?.output?.value, compJson.output.value);

      // Logs, diagnostics, disable -> blocked runtime, uninstall
      assert.equal(
        (await fetch(`${baseUrl}/api/plugins/${pluginId}/logs`, { headers: { 'X-FS-Host-Token': hostToken } })).status,
        200
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/plugins/${pluginId}/diagnostics`, { headers: { 'X-FS-Host-Token': hostToken } }))
          .status,
        200
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/plugins/${pluginId}/disable`, { method: 'POST', headers: hostHeaders })).status,
        200
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/plugins/runtime/compute/${pluginId}`, { method: 'POST', headers: hostHeaders, body: '{}' })).status,
        404
      );
      assert.equal(
        (await fetch(`${baseUrl}/api/plugins/${pluginId}`, { method: 'DELETE', headers: { 'X-FS-Host-Token': hostToken } })).status,
        200
      );
    }
  } finally {
    await handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

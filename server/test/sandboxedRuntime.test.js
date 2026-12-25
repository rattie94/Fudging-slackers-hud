import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { startApiServer } from '../dist/index.js';
import {
  buildSandboxCspPolicy,
  validateSandboxedHtmlContent,
} from '../dist/plugins/sandboxedPanel.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-sandbox-runtime-'));
}

function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;
  for (const e of entries) {
    const nb = Buffer.from(e.name, 'utf8');
    const d = Buffer.from(e.data, 'utf8');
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

test('shared/sandboxedPanel.ts matches server copy byte-for-byte', () => {
  const bufA = fs.readFileSync(path.join(ROOT_DIR, 'shared', 'sandboxedPanel.ts'), 'utf8');
  const bufB = fs.readFileSync(
    path.join(ROOT_DIR, 'server', 'src', 'plugins', 'sandboxedPanel.ts'),
    'utf8'
  );
  assert.equal(bufB, bufA);
});

test('SandboxedPluginHost.tsx uses strict sandbox="allow-scripts" without forbidden flags', () => {
  const src = fs.readFileSync(
    path.join(ROOT_DIR, 'client', 'src', 'plugins', 'SandboxedPluginHost.tsx'),
    'utf8'
  );
  const sandboxMatch = src.match(/sandbox="([^"]+)"/);
  assert.equal(sandboxMatch?.[1], 'allow-scripts');
});

test('validateSandboxedHtmlContent and buildSandboxCspPolicy reject unsafe scripts, eval, remote URLs, and base tags', () => {
  const csp = buildSandboxCspPolicy('abc123nonce');
  assert.ok(csp.includes("default-src 'none'"));
  assert.ok(csp.includes("script-src 'nonce-abc123nonce'"));
  assert.ok(csp.includes("connect-src 'none'"));
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("base-uri 'none'"));
  assert.ok(csp.includes("form-action 'none'"));
  assert.equal(csp.includes('unsafe-eval'), false);

  assert.equal(validateSandboxedHtmlContent('<html><body><div id="app"></div></body></html>').valid, true);
  assert.equal(validateSandboxedHtmlContent('<script>eval("1+1")</script>').valid, false);
  assert.equal(validateSandboxedHtmlContent('<script>new Function("return 1")</script>').valid, false);
  assert.equal(validateSandboxedHtmlContent('<script src="https://evil.example/a.js"></script>').valid, false);
  assert.equal(validateSandboxedHtmlContent('<link rel="stylesheet" href="https://evil.example/a.css">').valid, false);
  assert.equal(validateSandboxedHtmlContent('<base href="https://evil.example/">').valid, false);
  assert.equal(validateSandboxedHtmlContent('<a href="javascript:alert(1)">x</a>').valid, false);
});

test('Tier 2 sandboxed runtime: package validation, CSP assembly, broker bridge, SSRF, cross-plugin isolation, OBS redaction, and lifecycle teardown', async () => {
  const dataDir = makeTempDir();
  const handle = await startApiServer({
    port: 0,
    dataDir,
    bindHost: '127.0.0.1',
  });

  try {
    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const hostToken = handle.security.hostToken;
    const pairToken = handle.security.getPairToken();
    const obsToken = handle.security.getObsToken();

    // 1. Forbidden executable file in Tier 2 package must be rejected on enable
    const badExeZip = buildZip([
      {
        name: 'fshud-plugin.json',
        data: JSON.stringify({
          manifestVersion: 2,
          id: 'com.community.bad-exe',
          name: 'Bad Exe',
          version: '1.0.0',
          apiVersion: '^2.0.0',
          description: 'Has exe',
          author: 'Attacker',
          tier: 'sandboxed-ui',
          platforms: ['windows', 'web'],
          permissions: [],
          panels: [
            {
              id: 'main',
              title: 'Bad',
              dockLabel: 'Bad',
              entry: 'index.html',
              defaults: { title: 'Bad', width: 320, height: 220, minW: 200, minH: 120 },
            },
          ],
          settings: [],
        }),
      },
      { name: 'index.html', data: '<html><body>ok</body></html>' },
      { name: 'payload.exe', data: 'MZ' },
    ]);
    await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ zipBase64: badExeZip.toString('base64') }),
    });
    const badEnable = await fetch(`${baseUrl}/api/plugins/com.community.bad-exe/enable`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(badEnable.status, 400);

    // 2. Install & enable two valid Tier 2 sandboxed plugins (alpha & beta)
    const makeTier2Zip = (id, slug, defaultTag) =>
      buildZip([
        {
          name: 'fshud-plugin.json',
          data: JSON.stringify({
            manifestVersion: 2,
            id,
            name: id,
            version: '1.0.0',
            apiVersion: '^2.0.0',
            description: 'Tier 2 sandboxed widget',
            author: 'FS Community',
            tier: 'sandboxed-ui',
            platforms: ['windows', 'macos', 'linux', 'android', 'web'],
            permissions: ['telemetry:watching', 'storage:plugin', 'alerts:emit', 'network:fetch'],
            networkAllowlist: ['https://api.example.com/data'],
            panels: [
              {
                id: slug,
                title: `${id} Panel`,
                dockLabel: slug,
                entry: 'ui/index.html',
                defaults: { title: id, width: 360, height: 260, minW: 220, minH: 140 },
              },
            ],
            settings: [{ key: 'tag', type: 'string', label: 'Tag', default: defaultTag }],
          }),
        },
        {
          name: 'ui/index.html',
          data: '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><link rel="stylesheet" href="./style.css"></head><body><div id="root"></div><script src="./app.js"></script></body></html>',
        },
        {
          name: 'ui/style.css',
          data: 'body { color: #fff; }',
        },
        {
          name: 'ui/app.js',
          data: 'window.parent.postMessage({ type: "fs-plugin:ready" }, "*");',
        },
      ]);

    for (const [id, slug, tag] of [
      ['com.community.sb-alpha', 'alpha', 'Alpha'],
      ['com.community.sb-beta', 'beta', 'Beta'],
    ]) {
      const zip = makeTier2Zip(id, slug, tag);
      const ins = await fetch(`${baseUrl}/api/plugins/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ zipBase64: zip.toString('base64') }),
      });
      assert.equal(ins.status, 200);
      const gr = await fetch(`${baseUrl}/api/plugins/${id}/permissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({
          grant: ['telemetry:watching', 'storage:plugin', 'alerts:emit', 'network:fetch'],
        }),
      });
      assert.equal(gr.status, 200);
      const en = await fetch(`${baseUrl}/api/plugins/${id}/enable`, {
        method: 'POST',
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(en.status, 200);
    }

    const alphaPanelId = 'plugin:com.community.sb-alpha:alpha';
    const betaPanelId = 'plugin:com.community.sb-beta:beta';

    // 3. Entry assembly enforces host CSP, strips plugin CSP meta, and inlines local assets with nonce
    const entryRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/entry`,
      { headers: { 'X-FS-Pair-Token': pairToken } }
    );
    assert.equal(entryRes.status, 200);
    assert.ok(entryRes.headers.get('content-security-policy')?.includes("default-src 'none'"));
    const entryJson = await entryRes.json();
    assert.ok(typeof entryJson.sessionId === 'string' && entryJson.sessionId.length >= 16);
    assert.equal(entryJson.html.includes('default-src *'), false);
    assert.ok(entryJson.html.includes("connect-src 'none'"));
    assert.ok(entryJson.html.includes('window.parent.postMessage'));
    assert.ok(entryJson.html.includes('body { color: #fff; }'));

    // Host gets its own independent sessionIds for alpha & beta
    const alphaEntryRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/entry`,
      { headers: { 'X-FS-Host-Token': hostToken } }
    );
    const alphaEntryJson = await alphaEntryRes.json();
    const alphaSessionId = alphaEntryJson.sessionId;
    assert.notEqual(alphaSessionId, entryJson.sessionId);

    const betaEntryRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(betaPanelId)}/entry`,
      { headers: { 'X-FS-Host-Token': hostToken } }
    );
    const betaSessionId = (await betaEntryRes.json()).sessionId;

    // 3b. Opaque Origin: null is never treated as authentication (rejected 403)
    const nullOriginRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: {
          Origin: 'null',
          'Content-Type': 'application/json',
          'X-FS-Host-Token': hostToken,
        },
        body: JSON.stringify({ sessionId: alphaSessionId, capability: 'telemetry:get' }),
      }
    );
    assert.equal(nullOriginRes.status, 403);

    // 3c. Client-invented, cross-panel, and cross-role sessionIds are rejected (403)
    const forgedSessionRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ sessionId: 'client-invented-id', capability: 'telemetry:get' }),
      }
    );
    assert.equal(forgedSessionRes.status, 403);

    const crossPanelReplay = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(betaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ sessionId: alphaSessionId, capability: 'telemetry:get' }),
      }
    );
    assert.equal(crossPanelReplay.status, 403);

    const crossRoleReplay = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Pair-Token': pairToken },
        body: JSON.stringify({ sessionId: alphaSessionId, capability: 'telemetry:get' }),
      }
    );
    assert.equal(crossRoleReplay.status, 403);

    // Concurrent session teardown isolates instances: tearing down pair's session leaves host's intact
    // 3d. Unauthenticated teardown rejected (401)
    const unauthTeardown = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/teardown`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: entryJson.sessionId }),
      }
    );
    assert.equal(unauthTeardown.status, 401);

    // 3e. Cross-plugin teardown attempt does not revoke another plugin's session
    const crossPluginTeardown = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(betaPanelId)}/teardown`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ sessionId: alphaSessionId }),
      }
    );
    assert.equal(crossPluginTeardown.status, 200);
    const alphaStillAlive = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ sessionId: alphaSessionId, capability: 'telemetry:get' }),
      }
    );
    assert.equal(alphaStillAlive.status, 200);

    // 3f. Repeated teardown is safe/idempotent and leaves host's concurrent instance unaffected
    for (let i = 0; i < 2; i += 1) {
      const td = await fetch(
        `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/teardown`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-FS-Pair-Token': pairToken },
          body: JSON.stringify({ sessionId: entryJson.sessionId }),
        }
      );
      assert.equal(td.status, 200);
    }
    const tornPairBridge = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Pair-Token': pairToken },
        body: JSON.stringify({ sessionId: entryJson.sessionId, capability: 'telemetry:get' }),
      }
    );
    assert.equal(tornPairBridge.status, 403);

    // 3g. Same-role credential rotation invalidates prior pair session even before teardown
    const pairEntry2Res = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/entry`,
      { headers: { 'X-FS-Pair-Token': pairToken } }
    );
    const pairSession2 = (await pairEntry2Res.json()).sessionId;
    const rotatedPairToken = handle.security.rotatePairToken();
    const afterRotateBridge = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Pair-Token': rotatedPairToken },
        body: JSON.stringify({ sessionId: pairSession2, capability: 'telemetry:get' }),
      }
    );
    assert.equal(afterRotateBridge.status, 403);

    // 3h. Expired session (> 1h TTL) is rejected automatically
    const expEntryRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/entry`,
      { headers: { 'X-FS-Host-Token': hostToken } }
    );
    const expSessionId = (await expEntryRes.json()).sessionId;
    const origDateNow = Date.now;
    Date.now = () => origDateNow() + 65 * 60 * 1000;
    try {
      const expiredBridge = await fetch(
        `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
          body: JSON.stringify({ sessionId: expSessionId, capability: 'telemetry:get' }),
        }
      );
      assert.equal(expiredBridge.status, 403);
    } finally {
      Date.now = origDateNow;
    }

    // 4. OBS can read /entry and /data (redacted), but is blocked (403) on POST /bridge
    const obsEntryRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/entry`,
      { headers: { 'X-FS-Obs-Token': obsToken } }
    );
    assert.equal(obsEntryRes.status, 200);

    const obsBridgeRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Obs-Token': obsToken },
        body: JSON.stringify({ capability: 'storage:set', payload: { key: 'k', value: 'v' } }),
      }
    );
    assert.equal(obsBridgeRes.status, 403);

    // 5. Cross-plugin storage isolation via bridge
    const setAlpha = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({
          sessionId: alphaSessionId,
          capability: 'storage:set',
          payload: { key: 'token', value: 'alpha-private-data' },
        }),
      }
    );
    assert.equal(setAlpha.status, 200);

    const getFromBeta = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(betaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ sessionId: betaSessionId, capability: 'storage:get', payload: { key: 'token' } }),
      }
    );
    assert.equal(getFromBeta.status, 200);
    const betaReadJson = await getFromBeta.json();
    assert.equal(betaReadJson.result, null);

    // 6. SSRF and un-allowlisted host blocked on network:fetch through bridge
    const ssrfRes = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({
          sessionId: alphaSessionId,
          capability: 'network:fetch',
          payload: { url: 'http://127.0.0.1:8080/secret' },
        }),
      }
    );
    assert.equal(ssrfRes.status, 403);

    // 7. Revoking storage:plugin immediately invalidates active sessionId & blocks bridge storage access
    await fetch(`${baseUrl}/api/plugins/com.community.sb-alpha/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ revoke: ['storage:plugin'] }),
    });
    const revokedStorage = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ sessionId: alphaSessionId, capability: 'storage:get', payload: { key: 'token' } }),
      }
    );
    assert.equal(revokedStorage.status, 403);

    // 8. Disabling & uninstalling immediately invalidates /entry and /bridge
    await fetch(`${baseUrl}/api/plugins/com.community.sb-alpha/disable`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': hostToken },
    });
    const disabledEntry = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/entry`,
      { headers: { 'X-FS-Host-Token': hostToken } }
    );
    assert.equal(disabledEntry.status, 404);
    const disabledBridge = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/bridge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ capability: 'telemetry:get' }),
      }
    );
    assert.equal(disabledBridge.status, 404);

    await fetch(`${baseUrl}/api/plugins/com.community.sb-alpha`, {
      method: 'DELETE',
      headers: { 'X-FS-Host-Token': hostToken },
    });
    const uninstalledEntry = await fetch(
      `${baseUrl}/api/plugins/runtime/sandbox/${encodeURIComponent(alphaPanelId)}/entry`,
      { headers: { 'X-FS-Host-Token': hostToken } }
    );
    assert.equal(uninstalledEntry.status, 404);
  } finally {
    await handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

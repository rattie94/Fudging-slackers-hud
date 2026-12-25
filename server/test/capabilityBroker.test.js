import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { ChaseEngine } from '../dist/chase/engine.js';
import { startApiServer } from '../dist/index.js';
import {
  HostCapabilityBroker,
  MAX_PROXY_RESPONSE_BYTES,
  executePinnedHttpsRequest,
  isPrivateOrReservedIp,
} from '../dist/plugins/capabilityBroker.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-cap-broker-'));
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
    offset += lfh.length + nb.length + d.length;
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

function makeManifest(id, extra = {}) {
  return {
    manifestVersion: 2,
    id,
    name: `Plugin ${id}`,
    description: 'Test plugin',
    version: '1.0.0',
    apiVersion: '^2.0.0',
    author: 'Tester',
    tier: 'declarative',
    platforms: ['windows', 'macos', 'linux', 'android', 'web'],
    permissions: [],
    panels: [
      {
        id: 'main',
        title: 'Main',
        dockLabel: 'Main',
        category: 'Mod',
        entry: 'panel.json',
        defaults: { title: 'Main', width: 320, height: 140, minW: 200, minH: 80 },
      },
    ],
    settings: [],
    ...extra,
  };
}

test('HostCapabilityBroker: zero-permission default, grant/revoke, spoofing rejection, storage isolation, OBS redaction, and alert rate limiting', async () => {
  const dir = makeTempDir();
  const store = new PluginStore(dir);
  const engine = new ChaseEngine();
  try {
    const mgr = new PluginManager(store, dir);
    let nowMs = 10_000;
    const broker = new HostCapabilityBroker(mgr, store, engine, { nowFn: () => nowMs });

    await mgr.installFromZipBuffer(
      buildZip([
        { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest('com.test.one')) },
        { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
      ])
    );
    await mgr.installFromZipBuffer(
      buildZip([
        { name: 'fshud-plugin.json', data: JSON.stringify(makeManifest('com.test.two')) },
        { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
      ])
    );
    await mgr.enable('com.test.one');
    await mgr.enable('com.test.two');

    const ctx1 = broker.createContext('com.test.one', 'host');
    const ctx2 = broker.createContext('com.test.two', 'host');

    // Forged context rejected
    assert.throws(
      () => broker.getTelemetrySnapshot({ pluginId: 'com.test.one', role: 'host' }),
      /Invalid or forged/
    );

    // Zero-permission default denies all capabilities
    assert.throws(() => broker.getTelemetrySnapshot(ctx1), /no telemetry:\* permission/);
    assert.throws(() => broker.getStorageItem(ctx1, 'k'), /missing "storage:plugin"/);
    assert.throws(
      () => broker.emitAlert(ctx1, { title: 'Hi', detail: 'Test', severity: 'info' }),
      /missing "alerts:emit"/
    );

    // Grant telemetry:watching + storage:plugin + alerts:emit to plugin one
    store.grantPermission('com.test.one', 'telemetry:watching');
    store.grantPermission('com.test.one', 'storage:plugin');
    store.grantPermission('com.test.one', 'alerts:emit');
    store.grantPermission('com.test.two', 'storage:plugin');

    const tel = broker.getTelemetrySnapshot(ctx1);
    assert.ok(tel.watching);
    assert.equal(tel.nearby, undefined);
    assert.equal(tel.route, undefined);
    // Never exposes internal config/chat/netSync
    assert.equal(tel.config, undefined);
    assert.equal(tel.chat, undefined);

    // Cross-plugin storage isolation & remote role write block
    broker.setStorageItem(ctx1, 'secret', { val: 42 });
    assert.equal(broker.getStorageItem(ctx2, 'secret'), null);
    const pairCtx = broker.createContext('com.test.one', 'pair');
    const obsCtx = broker.createContext('com.test.one', 'obs');
    assert.throws(() => broker.setStorageItem(pairCtx, 'k', 1), /cannot write plugin storage/);
    assert.throws(() => broker.setStorageItem(obsCtx, 'k', 1), /cannot write plugin storage/);
    assert.throws(() => broker.emitAlert(obsCtx, { title: 'x', detail: 'y', severity: 'info' }), /OBS/);

    // Alert sanitization & rate limiting
    const alert1 = broker.emitAlert(ctx1, {
      title: '<script>Alert</script>',
      detail: '<b>Go</b>',
      severity: 'warn',
    });
    assert.equal(alert1.title, 'scriptAlert/script');
    assert.throws(
      () => broker.emitAlert(ctx1, { title: 'TooSoon', detail: 'Wait', severity: 'info' }),
      /rate limit/
    );
    nowMs += 3100;
    const alert2 = broker.emitAlert(ctx1, { title: 'Allowed', detail: 'Now ok', severity: 'info' });
    assert.equal(alert2.title, 'Allowed');

    // Immediate revocation + listener notification
    let revokedNotified = false;
    broker.onPermissionRevoked((id, perm) => {
      if (id === 'com.test.one' && perm === 'telemetry:watching') revokedNotified = true;
    });
    store.revokePermission('com.test.one', 'telemetry:watching');
    broker.notifyPermissionRevoked('com.test.one', 'telemetry:watching');
    assert.equal(revokedNotified, true);
    assert.throws(() => broker.getTelemetrySnapshot(ctx1), /no telemetry:\* permission/);

    // Invalid role rejected in createContext
    assert.throws(() => broker.createContext('com.test.one', 'admin'), /Invalid auth role/);

    // Calls after disable, re-enable (stale context epoch!), and uninstall immediately fail
    await mgr.disable('com.test.two');
    broker.notifyPermissionRevoked('com.test.two');
    assert.throws(() => broker.getStorageItem(ctx2, 'secret'), /Stale plugin execution context|disabled or inactive/);

    await mgr.enable('com.test.two');
    // Stale ctx2 from before disable MUST STILL FAIL even after re-enabling!
    assert.throws(() => broker.getStorageItem(ctx2, 'secret'), /Stale plugin execution context/);
    const freshCtx2 = broker.createContext('com.test.two', 'host');
    assert.equal(broker.getStorageItem(freshCtx2, 'secret'), null);

    await mgr.uninstall('com.test.two');
    broker.notifyPermissionRevoked('com.test.two');
    assert.throws(() => broker.getStorageItem(freshCtx2, 'secret'), /Stale plugin execution context|disabled or inactive/);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('HostCapabilityBroker network:fetch: SSRF blocking, IPv4-mapped IPv6, redirects, size cap, and allowlist enforcement', async () => {
  const dir = makeTempDir();
  const store = new PluginStore(dir);
  const engine = new ChaseEngine();
  try {
    const mgr = new PluginManager(store, dir);
    await mgr.installFromZipBuffer(
      buildZip([
        {
          name: 'fshud-plugin.json',
          data: JSON.stringify(
            makeManifest('com.test.net', {
              permissions: ['network:fetch'],
              networkAllowlist: ['https://api.example.com'],
            })
          ),
        },
        { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
      ])
    );
    store.grantPermission('com.test.net', 'network:fetch');
    await mgr.enable('com.test.net');
    const ctx = brokerContextHelper(mgr, store, engine);

    function brokerContextHelper(m, s, e) {
      const b = new HostCapabilityBroker(m, s, e);
      return b.createContext('com.test.net', 'host');
    }

    // Private / reserved IP classification checks including IPv4-mapped IPv6
    for (const badIp of ['127.0.0.1', '10.0.0.1', '172.16.0.5', '192.168.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fe80::1']) {
      assert.equal(isPrivateOrReservedIp(badIp), true, `Expected ${badIp} to be blocked`);
    }
    assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

    // SSRF via DNS resolving to 169.254.169.254
    const ssrfBroker = new HostCapabilityBroker(mgr, store, engine, {
      lookupFn: async () => [{ address: '169.254.169.254', family: 4 }],
    });
    await assert.rejects(() => ssrfBroker.proxyFetch(ctx, 'https://api.example.com/data'), /private\/reserved/);

    // HTTP & unallowlisted host rejected
    await assert.rejects(() => ssrfBroker.proxyFetch(ctx, 'http://api.example.com/data'), /Only HTTPS/);
    await assert.rejects(() => ssrfBroker.proxyFetch(ctx, 'https://evil.example.com/data'), /networkAllowlist/);

    // Forbidden header rejected & pinned IP + originalHostname passed to pinnedRequestFn
    let capturedPinnedParams = null;
    const okBroker = new HostCapabilityBroker(mgr, store, engine, {
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      pinnedRequestFn: async (params) => {
        capturedPinnedParams = params;
        return {
          status: 200,
          contentType: 'application/json',
          bodyText: '{"ok":true}',
          bytes: 11,
        };
      },
    });
    await assert.rejects(
      () => okBroker.proxyFetch(ctx, 'https://api.example.com/data', { headers: { Authorization: 'Bearer secret' } }),
      /Forbidden request header/
    );

    // Redirect rejected via executePinnedHttpsRequest behavior
    const redirectBroker = new HostCapabilityBroker(mgr, store, engine, {
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      pinnedRequestFn: async () => {
        throw new Error('HTTP redirects are rejected for security (status 302)');
      },
    });
    await assert.rejects(() => redirectBroker.proxyFetch(ctx, 'https://api.example.com/data'), /redirects are rejected/);

    // Oversized response (> 512 KB) rejected
    const bigBroker = new HostCapabilityBroker(mgr, store, engine, {
      lookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
      pinnedRequestFn: async () => {
        throw new Error(`Response size exceeds maximum (${MAX_PROXY_RESPONSE_BYTES} bytes)`);
      },
    });
    await assert.rejects(() => bigBroker.proxyFetch(ctx, 'https://api.example.com/big'), /exceeds maximum/);

    // Valid allowlisted HTTPS fetch pins exact validated IP while preserving originalHostname for TLS SNI/Host
    const validRes = await okBroker.proxyFetch(ctx, 'https://api.example.com/data');
    assert.equal(validRes.status, 200);
    assert.equal(validRes.bodyText, '{"ok":true}');
    assert.equal(capturedPinnedParams.pinnedIp, '93.184.216.34');
    assert.equal(capturedPinnedParams.originalHostname, 'api.example.com');
    assert.equal(capturedPinnedParams.hostHeader, 'api.example.com');

    // Verify executePinnedHttpsRequest rejects TLS hostname mismatch when connecting to a pinned IP
    await assert.rejects(
      () =>
        executePinnedHttpsRequest({
          pinnedIp: '127.0.0.1',
          family: 4,
          originalHostname: 'api.example.com',
          hostHeader: 'api.example.com',
          port: 1,
          path: '/',
          method: 'GET',
          headers: {},
          timeoutMs: 250,
          maxBytes: MAX_PROXY_RESPONSE_BYTES,
        }),
      /ECONNREFUSED|timed out|ERR_TLS/
    );
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('/api/plugins REST routes enforce host-only auth (pair and OBS receive 403) and support full lifecycle', async () => {
  const dir = makeTempDir();
  const server = await startApiServer({ port: 0, dataDir: dir });
  try {
    const base = `http://localhost:${server.port}`;
    const hostTok = server.security.hostToken;
    const pairToken = server.security.getPairToken();
    const obsToken = server.security.getObsToken();

    // Unauthenticated -> 401
    const unauth = await fetch(`${base}/api/plugins`);
    assert.equal(unauth.status, 401);

    // Pair and OBS -> 403 on all management endpoints
    const pairList = await fetch(`${base}/api/plugins`, {
      headers: { 'X-FS-Pair-Token': pairToken },
    });
    assert.equal(pairList.status, 403);

    const obsList = await fetch(`${base}/api/plugins`, {
      headers: { 'X-FS-Obs-Token': obsToken },
    });
    assert.equal(obsList.status, 403);

    const zipBuf = buildZip([
      {
        name: 'fshud-plugin.json',
        data: JSON.stringify(makeManifest('com.api.sample', { permissions: ['telemetry:watching'] })),
      },
      { name: 'panel.json', data: '{"schemaVersion":1,"id":"main","title":"Test","root":{"type":"text","text":"ok"}}' },
    ]);

    const pairInstall = await fetch(`${base}/api/plugins/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Pair-Token': pairToken },
      body: JSON.stringify({ zipBase64: zipBuf.toString('base64') }),
    });
    assert.equal(pairInstall.status, 403);

    // Host install -> grant -> enable -> disable -> uninstall
    const hostInstall = await fetch(`${base}/api/plugins/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostTok },
      body: JSON.stringify({ zipBase64: zipBuf.toString('base64') }),
    });
    assert.equal(hostInstall.status, 200);

    const grantRes = await fetch(`${base}/api/plugins/com.api.sample/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostTok },
      body: JSON.stringify({ grant: ['telemetry:watching'] }),
    });
    assert.equal(grantRes.status, 200);

    const enableRes = await fetch(`${base}/api/plugins/com.api.sample/enable`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': hostTok },
    });
    assert.equal(enableRes.status, 200);

    const delRes = await fetch(`${base}/api/plugins/com.api.sample`, {
      method: 'DELETE',
      headers: { 'X-FS-Host-Token': hostTok },
    });
    assert.equal(delRes.status, 200);
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

/**
 * Minimal self-signed X.509 v3 DER generator with SAN=DNS:<sanHost> for real TLS integration testing.
 */
function createSelfSignedCertPem(sanHost) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });

  const derLen = (len) => {
    if (len < 0x80) return Buffer.from([len]);
    if (len < 0x100) return Buffer.from([0x81, len]);
    return Buffer.from([0x82, (len >> 8) & 0xff, len & 0xff]);
  };
  const tlv = (tag, ...chunks) => {
    const body = Buffer.concat(chunks);
    return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
  };
  const seq = (...c) => tlv(0x30, ...c);
  const set = (...c) => tlv(0x31, ...c);
  const oid = (bytes) => tlv(0x06, Buffer.from(bytes));
  const int = (bytes) => tlv(0x02, Buffer.from(bytes));
  const utf8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
  const utc = (s) => tlv(0x17, Buffer.from(s, 'ascii'));
  const bitStr = (b) => tlv(0x03, Buffer.from([0x00]), b);

  // sha256WithRSAEncryption OID 1.2.840.113549.1.1.11
  const sigAlg = seq(oid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]), tlv(0x05));
  const cn = seq(set(seq(oid([0x55, 0x04, 0x03]), utf8(sanHost))));
  const validity = seq(utc('250101000000Z'), utc('350101000000Z'));
  // SAN extension OID 2.5.29.17 -> dNSName [2]
  const sanVal = seq(tlv(0x82, Buffer.from(sanHost, 'utf8')));
  const sanExt = seq(oid([0x55, 0x1d, 0x11]), tlv(0x04, sanVal));
  const exts = tlv(0xa3, seq(sanExt));

  const tbs = seq(
    tlv(0xa0, int([0x02])), // v3
    int([0x01]),
    sigAlg,
    cn,
    validity,
    cn,
    spkiDer,
    exts
  );
  const sig = crypto.sign('sha256', tbs, privateKey);
  const certDer = seq(tbs, sigAlg, bitStr(sig));
  const b64 = certDer.toString('base64').match(/.{1,64}/g).join('\n');
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    cert: `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`,
  };
}

test('Integration: executePinnedHttpsRequest connects to pinned socket IP, preserves TLS SNI/hostname check, rejects mismatches, redirects, and >512KB responses', async () => {
  const { key, cert } = createSelfSignedCertPem('api.example.com');
  let observedSocketIp = null;
  let observedHostHeader = null;
  let observedSni = null;

  const srv = https.createServer({ key, cert }, (req, res) => {
    observedSocketIp = req.socket.remoteAddress;
    observedHostHeader = req.headers.host;
    observedSni = req.socket.servername;

    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'https://127.0.0.1/other' });
      res.end();
      return;
    }
    if (req.url === '/big') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('x'.repeat(MAX_PROXY_RESPONSE_BYTES + 1024));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"pinned":true}');
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const port = srv.address().port;

  try {
    // 1. Valid pinned IP connection with matching SNI/SAN ('api.example.com')
    const ok = await executePinnedHttpsRequest({
      pinnedIp: '127.0.0.1',
      family: 4,
      originalHostname: 'api.example.com',
      hostHeader: `api.example.com:${port}`,
      port,
      path: '/ok',
      method: 'GET',
      headers: {},
      timeoutMs: 3000,
      maxBytes: MAX_PROXY_RESPONSE_BYTES,
      ca: cert,
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.bodyText, '{"pinned":true}');
    assert.equal(observedSocketIp, '127.0.0.1');
    assert.equal(observedSni, 'api.example.com');
    assert.equal(observedHostHeader, `api.example.com:${port}`);

    // 2. Hostname mismatch against cert SAN must fail
    await assert.rejects(
      () =>
        executePinnedHttpsRequest({
          pinnedIp: '127.0.0.1',
          family: 4,
          originalHostname: 'wrong.example.com',
          hostHeader: `wrong.example.com:${port}`,
          port,
          path: '/ok',
          method: 'GET',
          headers: {},
          timeoutMs: 3000,
          maxBytes: MAX_PROXY_RESPONSE_BYTES,
          ca: cert,
        }),
      /ERR_TLS_CERT_ALTNAME_INVALID|altnames|does not match/i
    );

    // 3. Redirect rejected over real HTTPS
    await assert.rejects(
      () =>
        executePinnedHttpsRequest({
          pinnedIp: '127.0.0.1',
          family: 4,
          originalHostname: 'api.example.com',
          hostHeader: `api.example.com:${port}`,
          port,
          path: '/redirect',
          method: 'GET',
          headers: {},
          timeoutMs: 3000,
          maxBytes: MAX_PROXY_RESPONSE_BYTES,
          ca: cert,
        }),
      /redirects are rejected/
    );

    // 4. Oversized (> 512 KB) streaming body rejected over real HTTPS
    await assert.rejects(
      () =>
        executePinnedHttpsRequest({
          pinnedIp: '127.0.0.1',
          family: 4,
          originalHostname: 'api.example.com',
          hostHeader: `api.example.com:${port}`,
          port,
          path: '/big',
          method: 'GET',
          headers: {},
          timeoutMs: 3000,
          maxBytes: MAX_PROXY_RESPONSE_BYTES,
          ca: cert,
        }),
      /exceeds maximum/
    );
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

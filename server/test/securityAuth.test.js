import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { startApiServer } from '../dist/index.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-sec-test-'));
}

function connectWs(url, headers = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    let settled = false;
    ws.once('open', () => {
      if (settled) return;
      settled = true;
      resolve({ opened: true, ws, code: null });
    });
    ws.once('close', (code) => {
      if (settled) return;
      settled = true;
      resolve({ opened: false, ws: null, code });
    });
    ws.once('error', () => {
      // handled by close
    });
  });
}

test('Phase 1 Security: CORS, Origin null rejection, Host/Pair/OBS auth, WS tickets, and Chase continuity', async (t) => {
  const dataDir = makeTempDir();
  const srv = await startApiServer({ port: 0, dataDir });
  t.after(async () => {
    await srv.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${srv.port}`;
  const wsBase = `ws://127.0.0.1:${srv.port}/api/ws/events`;
  const hostToken = srv.security.hostToken;
  const pairToken = srv.security.getPairToken();
  const obsToken = srv.security.getObsToken();

  // 1. Opaque origin (null) and untrusted external origins are rejected with 403
  const nullOriginRes = await fetch(`${base}/api/chase`, {
    headers: { Origin: 'null', 'X-FS-Host-Token': hostToken },
  });
  assert.equal(nullOriginRes.status, 403);

  const evilOriginRes = await fetch(`${base}/api/chase`, {
    headers: { Origin: 'https://evil.example', 'X-FS-Host-Token': hostToken },
  });
  assert.equal(evilOriginRes.status, 403);

  // Allowed origin echoes exact origin (not *) and includes Referrer-Policy: no-referrer
  const capOriginRes = await fetch(`${base}/api/chase`, {
    headers: { Origin: 'capacitor://localhost', Authorization: `Bearer ${pairToken}` },
  });
  assert.equal(capOriginRes.status, 200);
  assert.equal(capOriginRes.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  assert.equal(capOriginRes.headers.get('referrer-policy'), 'no-referrer');

  // 2. Unauthenticated requests to telemetry and privileged routes are rejected (401)
  assert.equal((await fetch(`${base}/api/chase`)).status, 401);
  assert.equal((await fetch(`${base}/api/settings`)).status, 401);
  assert.equal((await fetch(`${base}/api/security/tokens`)).status, 401);

  // 3. Host-only security endpoints: host succeeds, pair & obs get 403, hostToken never leaked
  const secRes = await fetch(`${base}/api/security/tokens`, {
    headers: { 'X-FS-Host-Token': hostToken },
  });
  assert.equal(secRes.status, 200);
  const secJson = await secRes.json();
  assert.equal(secJson.pairToken, pairToken);
  assert.equal(secJson.obsToken, obsToken);
  assert.equal('hostToken' in secJson, false);

  assert.equal(
    (await fetch(`${base}/api/security/tokens`, { headers: { Authorization: `Bearer ${pairToken}` } })).status,
    403
  );
  assert.equal(
    (
      await fetch(`${base}/api/security/obs-token/rotate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${pairToken}` },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await fetch(`${base}/api/security/pair-token/rotate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${pairToken}` },
      })
    ).status,
    403
  );
  assert.equal((await fetch(`${base}/api/security/tokens?obsToken=${obsToken}`)).status, 403);

  const settingsRes = await fetch(`${base}/api/settings`, {
    headers: { Authorization: `Bearer ${pairToken}` },
  });
  assert.equal(settingsRes.status, 200);

  // 4. OBS token is strictly read-only and redacts private netSync.roomCode / chat
  const obsChaseRes = await fetch(`${base}/api/chase`, {
    headers: { 'X-FS-Obs-Token': obsToken },
  });
  assert.equal(obsChaseRes.status, 200);
  const obsChase = await obsChaseRes.json();
  assert.equal(obsChase.netSync?.roomCode ?? null, null);
  assert.equal(obsChase.squad?.roomCode ?? null, null);
  assert.deepEqual(obsChase.chat, []);

  assert.equal((await fetch(`${base}/api/status`, { headers: { 'X-FS-Obs-Token': obsToken } })).status, 200);
  const obsRpcRes = await fetch(`${base}/api/rpc/v1/getChase`, {
    headers: { 'X-FS-Obs-Token': obsToken },
  });
  assert.equal(obsRpcRes.status, 200);
  const obsRpc = await obsRpcRes.json();
  assert.equal(obsRpc.value.netSync?.roomCode ?? null, null);
  assert.equal(obsRpc.value.squad?.roomCode ?? null, null);
  assert.deepEqual(obsRpc.value.chat, []);

  assert.equal((await fetch(`${base}/api/settings?obsToken=${obsToken}`)).status, 403);
  assert.equal(
    (
      await fetch(`${base}/api/chase/config?obsToken=${obsToken}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gapSec: 123 }),
      })
    ).status,
    403
  );

  // 5. Chase Gap & Chase Timer core functionality works over authenticated REST + WS
  const patchRes = await fetch(`${base}/api/chase/config`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
    body: JSON.stringify({ gapSec: 320 }),
  });
  assert.equal(patchRes.status, 200);
  const patched = await patchRes.json();
  assert.equal(patched.config.gapSec, 320);

  const nudgeRes = await fetch(`${base}/api/chase/action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pairToken}` },
    body: JSON.stringify({ action: 'nudge', deltaSec: 10 }),
  });
  assert.equal(nudgeRes.status, 200);
  const nudged = await nudgeRes.json();
  assert.equal(nudged.config.gapSec, 330);

  // 6. WebSocket authentication: reject reusable URL tokens, enforce single-use role-bound tickets & expiry
  const wsNullOrigin = await connectWs(`${wsBase}?wsTicket=dummy`, { Origin: 'null' });
  assert.equal(wsNullOrigin.opened, false);

  const wsNoAuth = await connectWs(wsBase);
  assert.equal(wsNoAuth.opened, false);

  // Reusable pair/OBS tokens in WS URLs must be rejected
  assert.equal((await connectWs(`${wsBase}?token=${pairToken}`)).opened, false);
  assert.equal((await connectWs(`${wsBase}?obsToken=${obsToken}`)).opened, false);

  // Unauthenticated /api/ws/ticket is rejected
  assert.equal((await fetch(`${base}/api/ws/ticket`, { method: 'POST' })).status, 401);

  const ticket = srv.security.issueWsTicket('host');
  const wsTicketOk = await connectWs(`${wsBase}?wsTicket=${ticket}`);
  assert.equal(wsTicketOk.opened, true);
  wsTicketOk.ws.close();

  // Reusing the same single-use ticket must fail
  const wsTicketReuse = await connectWs(`${wsBase}?wsTicket=${ticket}`);
  assert.equal(wsTicketReuse.opened, false);

  // Expired ticket must fail
  const expiredTicket = srv.security.issueWsTicket('pair', -1);
  assert.equal((await connectWs(`${wsBase}?wsTicket=${expiredTicket}`)).opened, false);

  // OBS obtains a role-bound ticket via HTTP POST /api/ws/ticket, receives redacted telemetry,
  // and cannot send privileged/diagnostic WS messages
  const obsTicketRes = await fetch(`${base}/api/ws/ticket`, {
    method: 'POST',
    headers: { 'X-FS-Obs-Token': obsToken },
  });
  assert.equal(obsTicketRes.status, 200);
  const obsTicketJson = await obsTicketRes.json();
  assert.equal(obsTicketJson.role, 'obs');

  // Outstanding unconsumed OBS ticket is invalidated if OBS token is rotated before use
  const staleObsTicketRes = await fetch(`${base}/api/ws/ticket`, {
    method: 'POST',
    headers: { 'X-FS-Obs-Token': obsToken },
  });
  const staleObsTicketJson = await staleObsTicketRes.json();

  const wsObs = await connectWs(`${wsBase}?wsTicket=${obsTicketJson.wsTicket}`);
  assert.equal(wsObs.opened, true);
  const obsEventPromise = new Promise((resolve) => {
    wsObs.ws.once('message', (raw) => resolve(JSON.parse(raw.toString())));
  });
  const obsEvt = await obsEventPromise;
  assert.equal(obsEvt.event, 'chase');
  assert.equal(obsEvt.data.netSync?.roomCode ?? null, null);
  assert.equal(obsEvt.data.squad?.roomCode ?? null, null);
  assert.deepEqual(obsEvt.data.chat, []);

  // OBS WS client cannot issue diag_client
  const obsErrPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      wsObs.ws.off('message', onMsg);
      reject(new Error('Timed out waiting for OBS diag_client error'));
    }, 2_000);
    const onMsg = (raw) => {
      const parsed = JSON.parse(raw.toString());
      if (parsed.type === 'error') {
        clearTimeout(timer);
        wsObs.ws.off('message', onMsg);
        resolve(parsed);
      }
    };
    wsObs.ws.on('message', onMsg);
  });
  wsObs.ws.send(JSON.stringify({ type: 'diag_client', data: { test: 1 } }));
  const obsErr = await obsErrPromise;
  assert.equal(obsErr.type, 'error');

  const closedPromise = new Promise((resolve) => wsObs.ws.once('close', (code) => resolve(code)));

  const rotateRes = await fetch(`${base}/api/security/obs-token/rotate`, {
    method: 'POST',
    headers: { 'X-FS-Host-Token': hostToken },
  });
  assert.equal(rotateRes.status, 200);
  const rotated = await rotateRes.json();
  assert.notEqual(rotated.obsToken, obsToken);

  const obsCloseCode = await closedPromise;
  assert.equal(obsCloseCode, 4001);

  // Unconsumed OBS ticket issued before rotation must now be rejected
  assert.equal((await connectWs(`${wsBase}?wsTicket=${staleObsTicketJson.wsTicket}`)).opened, false);

  // Old OBS token is rejected on REST after rotation; new OBS token works
  assert.equal((await fetch(`${base}/api/chase`, { headers: { 'X-FS-Obs-Token': obsToken } })).status, 401);
  assert.equal((await fetch(`${base}/api/chase`, { headers: { 'X-FS-Obs-Token': rotated.obsToken } })).status, 200);

  // Pair client obtains role-bound ticket via HTTP; rotation invalidates outstanding tickets & disconnects active WS
  const pairTicketRes = await fetch(`${base}/api/ws/ticket`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${pairToken}` },
  });
  assert.equal(pairTicketRes.status, 200);
  const pairTicketJson = await pairTicketRes.json();
  assert.equal(pairTicketJson.role, 'pair');

  const stalePairTicketRes = await fetch(`${base}/api/ws/ticket`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${pairToken}` },
  });
  const stalePairTicketJson = await stalePairTicketRes.json();

  const wsPair = await connectWs(`${wsBase}?wsTicket=${pairTicketJson.wsTicket}`);
  assert.equal(wsPair.opened, true);
  const pairClosedPromise = new Promise((resolve) => wsPair.ws.once('close', (code) => resolve(code)));

  const rotatePairRes = await fetch(`${base}/api/security/pair-token/rotate`, {
    method: 'POST',
    headers: { 'X-FS-Host-Token': hostToken },
  });
  assert.equal(rotatePairRes.status, 200);
  const rotatedPair = await rotatePairRes.json();
  assert.notEqual(rotatedPair.pairToken, pairToken);
  assert.equal(await pairClosedPromise, 4001);
  assert.equal((await connectWs(`${wsBase}?wsTicket=${stalePairTicketJson.wsTicket}`)).opened, false);
  assert.equal((await fetch(`${base}/api/chase`, { headers: { Authorization: `Bearer ${pairToken}` } })).status, 401);
  assert.equal(
    (await fetch(`${base}/api/chase`, { headers: { Authorization: `Bearer ${rotatedPair.pairToken}` } })).status,
    200
  );
});

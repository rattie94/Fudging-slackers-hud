import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BRIDGE_MESSAGES_PER_SEC } from '../../shared/sandboxedPanel.ts';
import { SandboxBridgeGuard } from '../src/plugins/sandboxBridge.ts';

test('SandboxBridgeGuard validates event.source, opaque origin, sessionId, schema, size, and rate limits', () => {
  const iframeWin = { id: 'iframe-a' };
  const otherWin = { id: 'iframe-b' };
  const guard = new SandboxBridgeGuard('sess-1234');

  // Valid ready message
  const okReady = guard.validateEvent(iframeWin, iframeWin, 'null', {
    type: 'fs-plugin:ready',
    sessionId: 'sess-1234',
  });
  assert.equal(okReady.ok, true);

  // Wrong event.source (forged or cross-plugin frame)
  const wrongSource = guard.validateEvent(otherWin, iframeWin, 'null', {
    type: 'fs-plugin:ping',
    sessionId: 'sess-1234',
  });
  assert.equal(wrongSource.ok, false);

  // Non-opaque origin rejected
  const badOrigin = guard.validateEvent(iframeWin, iframeWin, 'http://localhost:1080', {
    type: 'fs-plugin:ping',
    sessionId: 'sess-1234',
  });
  assert.equal(badOrigin.ok, false);

  // Stale / replayed sessionId rejected
  const badSession = guard.validateEvent(iframeWin, iframeWin, 'null', {
    type: 'fs-plugin:ping',
    sessionId: 'stale-sess',
  });
  assert.equal(badSession.ok, false);

  // Unknown message type rejected
  const unknownType = guard.validateEvent(iframeWin, iframeWin, 'null', {
    type: 'fs-plugin:eval-host',
    sessionId: 'sess-1234',
  });
  assert.equal(unknownType.ok, false);

  // Oversized message (> 64 KB) rejected
  const oversized = guard.validateEvent(iframeWin, iframeWin, 'null', {
    type: 'fs-plugin:request',
    sessionId: 'sess-1234',
    requestId: 'r1',
    capability: 'storage:set',
    payload: { key: 'k', value: 'x'.repeat(70_000) },
  });
  assert.equal(oversized.ok, false);

  // Prototype-pollution keys rejected
  const protoAttempt = guard.validateEvent(iframeWin, iframeWin, 'null', {
    type: 'fs-plugin:request',
    sessionId: 'sess-1234',
    requestId: 'r2',
    capability: 'storage:set',
    payload: JSON.parse('{"__proto__":{"polluted":true}}'),
  });
  assert.equal(protoAttempt.ok, false);

  // Rate limit enforced
  const floodGuard = new SandboxBridgeGuard('sess-flood');
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < MAX_BRIDGE_MESSAGES_PER_SEC; i += 1) {
    const res = floodGuard.validateEvent(
      iframeWin,
      iframeWin,
      'null',
      { type: 'fs-plugin:ping', sessionId: 'sess-flood' },
      t0
    );
    assert.equal(res.ok, true);
  }
  const flooded = floodGuard.validateEvent(
    iframeWin,
    iframeWin,
    'null',
    { type: 'fs-plugin:ping', sessionId: 'sess-flood' },
    t0 + 10
  );
  assert.equal(flooded.ok, false);

  // Destroyed guard rejects all subsequent/replayed messages
  guard.destroy();
  const afterDestroy = guard.validateEvent(iframeWin, iframeWin, 'null', {
    type: 'fs-plugin:ping',
    sessionId: 'sess-1234',
  });
  assert.equal(afterDestroy.ok, false);
});

import { SANDBOX_BRIDGE_CAPABILITIES } from '../../shared/sandboxedPanel.ts';

test('SandboxBridgeGuard accepts every capability in SANDBOX_BRIDGE_CAPABILITIES and rejects unsupported capabilities', () => {
  const iframeWin = { id: 'iframe-caps' };
  const guard = new SandboxBridgeGuard('sess-caps');

  SANDBOX_BRIDGE_CAPABILITIES.forEach((cap, idx) => {
    const res = guard.validateEvent(
      iframeWin,
      iframeWin,
      'null',
      {
        type: 'fs-plugin:request',
        sessionId: 'sess-caps',
        requestId: `req-${idx}`,
        capability: cap,
        payload: {},
      },
      1_700_000_000_000 + idx * 100
    );
    assert.equal(res.ok, true, `Expected ${cap} to be accepted, got: ${res.error}`);
  });

  const unsupported = guard.validateEvent(
    iframeWin,
    iframeWin,
    'null',
    {
      type: 'fs-plugin:request',
      sessionId: 'sess-caps',
      requestId: 'req-bad',
      capability: 'shell:exec',
      payload: {},
    },
    1_700_000_010_000
  );
  assert.equal(unsupported.ok, false);
  assert.match(unsupported.error || '', /Unsupported bridge capability/);
});

import { shouldCancelSpeechOnLegacySync } from '../src/utils/panelTheme.ts';

test('Host legacy voiceCallouts sync never cancels shared Chromium speechSynthesis for standalone plugins', () => {
  assert.equal(
    shouldCancelSpeechOnLegacySync(false, 'plugin:org.fshud.universal-race-assistant:universal-race-assistant'),
    false
  );
  assert.equal(shouldCancelSpeechOnLegacySync(false, 'chasehud'), false);
});

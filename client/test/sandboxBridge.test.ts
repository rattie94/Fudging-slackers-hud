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

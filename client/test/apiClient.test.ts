import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAuthenticatedWsUrl,
  getSavedPairToken,
  setSavedPairToken,
  stripSensitiveParamsFromUrl,
} from '../src/utils/apiClient.ts';

test('stripSensitiveParamsFromUrl removes only sensitive tokens while preserving panel and OBS params', () => {
  const cleaned = stripSensitiveParamsFromUrl(
    'http://localhost:1080/?panel=route&obs=1&obsToken=secret123&token=pair456&settings=1',
    ['obsToken', 'token', 'pairToken']
  );
  assert.equal(cleaned, '/?panel=route&obs=1&settings=1');

  const unchanged = stripSensitiveParamsFromUrl('http://localhost:1080/?panel=route&obs=1', [
    'obsToken',
    'token',
  ]);
  assert.equal(unchanged, null);
});

test('getSavedPairToken persists, replaces, clears, and strips URL query token', () => {
  const storage = new Map<string, string>();
  let replacedUrl: string | null = null;
  (globalThis as unknown as { window: unknown; localStorage: unknown }).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  };
  (globalThis as unknown as { window: unknown }).window = {
    location: {
      search: '?panel=chasecards&token=pair-abc',
      href: 'http://192.168.1.10:1080/?panel=chasecards&token=pair-abc',
    },
    history: {
      replaceState: (_s: unknown, _t: string, url: string) => {
        replacedUrl = url;
      },
    },
  };

  assert.equal(getSavedPairToken(), 'pair-abc');
  assert.equal(replacedUrl, '/?panel=chasecards');
  assert.equal(storage.get('fshud-pair-token-v1'), 'pair-abc');

  setSavedPairToken('pair-xyz');
  assert.equal(storage.get('fshud-pair-token-v1'), 'pair-xyz');

  setSavedPairToken('');
  assert.equal(storage.has('fshud-pair-token-v1'), false);
});

test('buildAuthenticatedWsUrl exchanges pair/OBS token via POST /api/ws/ticket and never embeds reusable token in WS URL', async () => {
  const storage = new Map<string, string>([['fshud-pair-token-v1', 'pair-secret-xyz']]);
  (globalThis as unknown as { localStorage: unknown; sessionStorage: unknown }).localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  };
  (globalThis as unknown as { sessionStorage: unknown }).sessionStorage = {
    getItem: () => null,
    setItem: () => {},
  };
  (globalThis as unknown as { window: unknown }).window = {
    location: { protocol: 'http:', host: '192.168.1.50:1080', search: '', origin: 'http://192.168.1.50:1080' },
  };
  let requestedUrl = '';
  let requestedAuth = '';
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestedUrl = String(input);
    requestedAuth = new Headers(init?.headers).get('authorization') || '';
    return new Response(JSON.stringify({ wsTicket: 'single-use-ticket-123', role: 'pair' }), { status: 200 });
  }) as typeof fetch;

  try {
    const wsUrl = await buildAuthenticatedWsUrl('http://192.168.1.50:1080');
    assert.equal(requestedUrl, 'http://192.168.1.50:1080/api/ws/ticket');
    assert.equal(requestedAuth, 'Bearer pair-secret-xyz');
    assert.equal(wsUrl, 'ws://192.168.1.50:1080/api/ws/events?wsTicket=single-use-ticket-123');
    assert.equal(wsUrl.includes('pair-secret-xyz'), false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

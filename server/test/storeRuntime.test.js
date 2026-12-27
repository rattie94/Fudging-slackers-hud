import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createApiRouter } from '../dist/routes/api.js';
import {
  isMicrosoftStoreRuntime,
  STORE_MANAGED_UPDATE_MESSAGE,
} from '../dist/utils/storeRuntime.js';

function createMinimalRouter() {
  return createApiRouter({
    engine: {
      getTelemetry: () => ({}),
      getActiveConfig: () => ({}),
    },
    zwift: {},
    zwiftLog: {},
    fsBridge: {},
    netSync: {},
    store: { getState: () => ({}) },
    segmentStore: {},
    broadcast: () => {},
  });
}

async function withServer(fn) {
  const app = express();
  app.use(express.json());
  app.use('/api', createMinimalRouter());
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Phase 7.8B: isMicrosoftStoreRuntime detects windowsStore or FSHUD_WINDOWS_STORE=1', () => {
  assert.equal(isMicrosoftStoreRuntime({ windowsStore: true, env: {} }), true);
  assert.equal(isMicrosoftStoreRuntime({ windowsStore: false, env: { FSHUD_WINDOWS_STORE: '1' } }), true);
  assert.equal(isMicrosoftStoreRuntime({ windowsStore: false, env: { FSHUD_WINDOWS_STORE: '0' } }), false);
  assert.equal(isMicrosoftStoreRuntime({ env: {} }), false);
});

test('Phase 7.8B: Store mode returns Store-managed update-check and blocks .exe download with 403', async () => {
  const prev = process.env.FSHUD_WINDOWS_STORE;
  process.env.FSHUD_WINDOWS_STORE = '1';
  try {
    await withServer(async (baseUrl) => {
      const checkRes = await fetch(`${baseUrl}/api/app/update-check`);
      assert.equal(checkRes.status, 200);
      const checkBody = await checkRes.json();
      assert.equal(checkBody.isStoreManaged, true);
      assert.equal(checkBody.updateAvailable, false);
      assert.equal(checkBody.downloadUrl, null);
      assert.equal(checkBody.storeMessage, STORE_MANAGED_UPDATE_MESSAGE);

      const dlRes = await fetch(`${baseUrl}/api/app/download-update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          downloadUrl: 'https://github.com/rattie94/Fudging-slackers-hud/releases/download/v1.5.12/Fudging-Slacker-Hud-Setup-1.5.12.exe',
          assetName: 'Fudging-Slacker-Hud-Setup-1.5.12.exe',
        }),
      });
      assert.equal(dlRes.status, 403);
      const dlBody = await dlRes.json();
      assert.equal(dlBody.isStoreManaged, true);
      assert.equal(dlBody.error, STORE_MANAGED_UPDATE_MESSAGE);
    });
  } finally {
    if (prev === undefined) delete process.env.FSHUD_WINDOWS_STORE;
    else process.env.FSHUD_WINDOWS_STORE = prev;
  }
});

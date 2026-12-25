import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { startApiServer } from '../dist/index.js';
import {
  ALLOWED_DECLARATIVE_COMPONENTS,
  validateDeclarativePanelDefinition,
} from '../dist/plugins/declarativePanel.js';
import {
  ALL_PANEL_IDS,
  getPanelDefinition,
  registerPluginPanel,
  unregisterPluginPanel,
} from '../dist/plugins/panelRegistry.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fs-decl-runtime-'));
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

test('shared/declarativePanel.ts and shared/panelRegistry.ts match server copies byte-for-byte', () => {
  const pairs = [
    ['shared/declarativePanel.ts', 'server/src/plugins/declarativePanel.ts'],
    ['shared/panelRegistry.ts', 'server/src/plugins/panelRegistry.ts'],
  ];
  for (const [a, b] of pairs) {
    const bufA = fs.readFileSync(path.join(ROOT_DIR, a), 'utf8');
    const bufB = fs.readFileSync(path.join(ROOT_DIR, b), 'utf8');
    assert.equal(bufB, bufA, `${b} must stay byte-for-byte synced with ${a}`);
  }
});

test('validateDeclarativePanelDefinition accepts all 12 whitelisted components and rejects unsafe inputs', () => {
  assert.equal(ALLOWED_DECLARATIVE_COMPONENTS.length, 12);

  const valid = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'all-components',
    title: 'All Components',
    refreshMs: 500,
    root: {
      type: 'card',
      title: 'Rider Overview',
      children: [
        { type: 'heading', level: 2, text: 'Rider Overview' },
        { type: 'text', text: { bind: 'watching.name', fallback: 'No rider' } },
        {
          type: 'metric-group',
          children: [
            { type: 'metric', label: 'Power', value: { bind: 'watching.power', format: 'integer' }, unit: 'W', tone: 'pink' },
            { type: 'metric', label: 'HR', value: { bind: 'watching.heartrate', format: 'integer' }, unit: 'bpm' },
          ],
        },
        { type: 'badge', text: { bind: 'settings.badgeLabel', fallback: 'LIVE' }, tone: 'pink' },
        { type: 'progress-bar', label: 'Route', progress: { bind: 'route.progressPct' }, max: 100 },
        { type: 'status', label: 'Feed', value: 'ok', tone: 'success' },
        { type: 'divider' },
        { type: 'list', itemsBind: 'nearby', itemLabelKey: 'name', itemValueKey: 'gapSec' },
        {
          type: 'table',
          columns: [{ key: 'name', label: 'Rider' }],
          itemsBind: 'nearby',
        },
        { type: 'chart', chartType: 'sparkline', title: 'Trend', seriesBind: 'nearby', valueKey: 'power' },
      ],
    },
  });
  assert.equal(valid.valid, true, JSON.stringify(valid.errors));

  // Unknown component
  const unknownComp = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'bad-comp',
    title: 'Bad',
    root: { type: 'iframe', src: 'https://evil.example' },
  });
  assert.equal(unknownComp.valid, false);

  // Excessive depth (> 6)
  let deepNode = { type: 'text', text: 'leaf' };
  for (let i = 0; i < 7; i += 1) {
    deepNode = { type: 'card', children: [deepNode] };
  }
  const tooDeep = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'too-deep',
    title: 'Too Deep',
    root: deepNode,
  });
  assert.equal(tooDeep.valid, false);

  // Excessive node count (> 64)
  const manyNodes = Array.from({ length: 65 }, (_, i) => ({ type: 'text', text: `row ${i}` }));
  const tooMany = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'too-many',
    title: 'Too Many',
    root: { type: 'card', children: manyNodes },
  });
  assert.equal(tooMany.valid, false);

  // Oversized text (> 240)
  const longText = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'long-text',
    title: 'Long Text',
    root: { type: 'text', text: 'x'.repeat(241) },
  });
  assert.equal(longText.valid, false);

  // Unsafe HTML / script string
  const htmlInject = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'html-inject',
    title: 'XSS',
    root: { type: 'text', text: '<script>alert(1)</script>' },
  });
  assert.equal(htmlInject.valid, false);

  // Invalid binding prefix
  const badBinding = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'bad-bind',
    title: 'Bad Bind',
    root: { type: 'text', text: { bind: 'credentials.zwiftPassword' } },
  });
  assert.equal(badBinding.valid, false);

  // Refresh interval bounds
  const tooFast = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'too-fast',
    title: 'Too Fast',
    refreshMs: 50,
    root: { type: 'divider' },
  });
  assert.equal(tooFast.valid, false);
});

test('built-in panel IDs cannot be overwritten or unregistered by plugins', () => {
  for (const builtinId of ALL_PANEL_IDS) {
    const res = registerPluginPanel({
      id: builtinId,
      pluginId: 'evil-plugin',
      panelSlug: builtinId,
      label: 'Hijack',
      dockLabel: 'Hijack',
      category: 'Mod',
      includeInCatalog: true,
      includeInDockMenu: true,
      defaults: { title: 'Hijack', width: 300, height: 200, minW: 200, minH: 150, transparent: true },
    });
    assert.equal(res.ok, false);
    assert.equal(unregisterPluginPanel(builtinId), false);
    assert.ok(getPanelDefinition(builtinId)?.id === builtinId);
  }
});

test('Tier 1 declarative runtime HTTP lifecycle: auth, permissions, settings, disable/uninstall, and OBS redaction', async () => {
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

    const manifest = {
      manifestVersion: 2,
      id: 'com.community.power-glance',
      name: 'Power Glance',
      version: '1.0.0',
      apiVersion: '^2.0.0',
      description: 'Tier 1 declarative power glance panel',
      author: 'FS Community',
      tier: 'declarative',
      platforms: ['windows', 'macos', 'linux', 'android', 'web'],
      permissions: ['telemetry:watching', 'telemetry:route', 'storage:plugin'],
      panels: [
        {
          id: 'glance',
          title: 'Power Glance',
          dockLabel: 'Glance',
          category: 'Mod',
          entry: 'panels/glance.json',
          defaults: { title: 'Power Glance', width: 340, height: 240, minW: 200, minH: 120 },
        },
      ],
      settings: [
        { key: 'titleText', type: 'string', label: 'Title', default: 'Live Effort', maxLength: 60 },
        { key: 'showHr', type: 'boolean', label: 'Show HR', default: true },
      ],
    };

    const panelDef = {
      schemaVersion: 1,
      id: 'glance',
      title: 'Power Glance',
      refreshMs: 500,
      root: {
        type: 'card',
        title: { bind: 'settings.titleText', fallback: 'Live Effort' },
        children: [
          {
            type: 'metric-group',
            children: [
              { type: 'metric', label: 'Power', value: { bind: 'watching.power', format: 'integer' }, unit: 'W', tone: 'pink' },
              { type: 'metric', label: 'Route', value: { bind: 'route.routeName', fallback: 'Free Ride' } },
            ],
          },
        ],
      },
    };

    const zipBuf = buildZip([
      { name: 'fshud-plugin.json', data: JSON.stringify(manifest) },
      { name: 'panels/glance.json', data: JSON.stringify(panelDef) },
    ]);

    const installRes = await fetch(`${baseUrl}/api/plugins/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ zipBase64: zipBuf.toString('base64') }),
    });
    assert.equal(installRes.status, 200, await installRes.text());

    const grantRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ grant: ['telemetry:watching', 'telemetry:route', 'storage:plugin'] }),
    });
    assert.equal(grantRes.status, 200);

    const enableRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance/enable`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(enableRes.status, 200);

    // 1. Unauthenticated /runtime/panels must fail
    const unauthPanels = await fetch(`${baseUrl}/api/plugins/runtime/panels`);
    assert.equal(unauthPanels.status, 401);

    // 2. Host & Pair can list active declarative panels
    const hostPanelsRes = await fetch(`${baseUrl}/api/plugins/runtime/panels`, {
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(hostPanelsRes.status, 200);
    const hostPanelsJson = await hostPanelsRes.json();
    assert.equal(hostPanelsJson.panels.length, 1);
    assert.equal(hostPanelsJson.panels[0].id, 'plugin:com.community.power-glance:glance');

    const pairPanelsRes = await fetch(`${baseUrl}/api/plugins/runtime/panels`, {
      headers: { 'X-FS-Pair-Token': pairToken },
    });
    assert.equal(pairPanelsRes.status, 200);

    // 3. Settings update: host-only
    const pairSettingsRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Pair-Token': pairToken },
      body: JSON.stringify({ settings: { titleText: 'Hacked' } }),
    });
    assert.equal(pairSettingsRes.status, 403);

    const obsSettingsRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Obs-Token': obsToken },
      body: JSON.stringify({ settings: { titleText: 'Hacked' } }),
    });
    assert.equal(obsSettingsRes.status, 403);

    const hostSettingsRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ titleText: 'Sprint Mode', showHr: false }),
    });
    assert.equal(hostSettingsRes.status, 200);
    const hostSettingsJson = await hostSettingsRes.json();
    assert.equal(hostSettingsJson.settings.titleText, 'Sprint Mode');

    // 4. Fetch panel data via trusted registered panelId with Pair token & OBS token
    const panelId = 'plugin:com.community.power-glance:glance';
    const pairDataRes = await fetch(`${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`, {
      headers: { 'X-FS-Pair-Token': pairToken },
    });
    assert.equal(pairDataRes.status, 200);
    const pairData = await pairDataRes.json();
    assert.equal(pairData.panelId, panelId);
    assert.equal(pairData.settings.titleText, 'Sprint Mode');
    assert.ok('telemetry' in pairData);
    assert.equal(JSON.stringify(pairData).includes(hostToken), false);
    assert.equal(JSON.stringify(pairData).includes(pairToken), false);

    const obsDataRes = await fetch(`${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`, {
      headers: { 'X-FS-Obs-Token': obsToken },
    });
    assert.equal(obsDataRes.status, 200);
    const obsData = await obsDataRes.json();
    assert.equal(obsData.telemetry.nearby, undefined);

    // 5. Revoke telemetry:watching -> watching telemetry is immediately stripped; revoke telemetry:route -> no telemetry remains
    const revokeRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ revoke: ['telemetry:watching'] }),
    });
    assert.equal(revokeRes.status, 200);
    const revokedRes = await fetch(`${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`, {
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(revokedRes.status, 200);
    const revokedJson = await revokedRes.json();
    assert.equal(revokedJson.telemetry.watching, undefined);

    const revokeRouteRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ revoke: ['telemetry:route'] }),
    });
    assert.equal(revokeRouteRes.status, 200);
    const noTelRes = await fetch(`${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`, {
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(noTelRes.status, 200);
    const noTelJson = await noTelRes.json();
    assert.deepEqual(noTelJson.telemetry, {});

    // 6. Disable plugin -> removed from runtime/panels & data returns 404
    const disableRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance/disable`, {
      method: 'POST',
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(disableRes.status, 200);
    const afterDisablePanels = await fetch(`${baseUrl}/api/plugins/runtime/panels`, {
      headers: { 'X-FS-Host-Token': hostToken },
    });
    const afterDisableJson = await afterDisablePanels.json();
    assert.equal(afterDisableJson.panels.length, 0);

    const afterDisableData = await fetch(`${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`, {
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(afterDisableData.status, 404);

    // 7. Uninstall plugin -> clean removal
    const uninstallRes = await fetch(`${baseUrl}/api/plugins/com.community.power-glance`, {
      method: 'DELETE',
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(uninstallRes.status, 200);
    assert.equal(getPanelDefinition('plugin:com.community.power-glance:glance'), undefined);
    const afterUninstallData = await fetch(`${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`, {
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(afterUninstallData.status, 404);
  } finally {
    await handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Runtime identity boundary: forged/unknown panel IDs rejected and cross-plugin settings/storage isolated', async () => {
  const dataDir = makeTempDir();
  const handle = await startApiServer({
    port: 0,
    dataDir,
    bindHost: '127.0.0.1',
  });

  try {
    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const hostToken = handle.security.hostToken;

    const makePluginZip = (id, slug, defaultTitle) => {
      const manifest = {
        manifestVersion: 2,
        id,
        name: id,
        version: '1.0.0',
        apiVersion: '^2.0.0',
        description: 'Isolation test plugin',
        author: 'FS Community',
        tier: 'declarative',
        platforms: ['windows', 'macos', 'linux', 'android', 'web'],
        permissions: ['telemetry:watching', 'storage:plugin'],
        panels: [
          {
            id: slug,
            title: id,
            dockLabel: slug,
            category: 'Mod',
            entry: 'panel.json',
            defaults: { title: id, width: 320, height: 220, minW: 200, minH: 120 },
          },
        ],
        settings: [{ key: 'secretTag', type: 'string', label: 'Tag', default: defaultTitle }],
      };
      const panelDef = {
        schemaVersion: 1,
        id: slug,
        title: id,
        refreshMs: 500,
        root: { type: 'text', text: { bind: 'settings.secretTag' } },
      };
      return buildZip([
        { name: 'fshud-plugin.json', data: JSON.stringify(manifest) },
        { name: 'panel.json', data: JSON.stringify(panelDef) },
      ]);
    };

    for (const [id, slug, defTitle] of [
      ['com.community.alpha', 'alpha-panel', 'Alpha Default'],
      ['com.community.beta', 'beta-panel', 'Beta Default'],
    ]) {
      const zip = makePluginZip(id, slug, defTitle);
      const ins = await fetch(`${baseUrl}/api/plugins/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ zipBase64: zip.toString('base64') }),
      });
      assert.equal(ins.status, 200);
      const gr = await fetch(`${baseUrl}/api/plugins/${id}/permissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
        body: JSON.stringify({ grant: ['telemetry:watching', 'storage:plugin'] }),
      });
      assert.equal(gr.status, 200);
      const en = await fetch(`${baseUrl}/api/plugins/${id}/enable`, {
        method: 'POST',
        headers: { 'X-FS-Host-Token': hostToken },
      });
      assert.equal(en.status, 200);
    }

    await fetch(`${baseUrl}/api/plugins/com.community.alpha/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ secretTag: 'ALPHA-ONLY-SECRET' }),
    });
    await fetch(`${baseUrl}/api/plugins/com.community.beta/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ secretTag: 'BETA-ONLY-SECRET' }),
    });

    // Forged / unknown / built-in panel IDs rejected
    for (const badPanelId of [
      'plugin:com.community.alpha:nonexistent',
      'plugin:com.community.unknown:alpha-panel',
      'chasecards',
      'route',
      '../etc/passwd',
    ]) {
      const badRes = await fetch(
        `${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(badPanelId)}/data`,
        { headers: { 'X-FS-Host-Token': hostToken } }
      );
      assert.equal(badRes.status, 404, `Expected 404 for ${badPanelId}`);
    }

    // Legacy /:pluginId/:panelSlug/data shape is no longer accepted
    const legacyShapeRes = await fetch(
      `${baseUrl}/api/plugins/runtime/panels/com.community.alpha/alpha-panel/data`,
      { headers: { 'X-FS-Host-Token': hostToken } }
    );
    assert.equal(legacyShapeRes.status, 404);

    // Query-string pluginId cannot override registered panel identity
    const alphaDataRes = await fetch(
      `${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(
        'plugin:com.community.alpha:alpha-panel'
      )}/data?pluginId=com.community.beta`,
      { headers: { 'X-FS-Host-Token': hostToken } }
    );
    assert.equal(alphaDataRes.status, 200);
    const alphaData = await alphaDataRes.json();
    assert.equal(alphaData.panelId, 'plugin:com.community.alpha:alpha-panel');
    assert.equal(alphaData.settings.secretTag, 'ALPHA-ONLY-SECRET');

    // Revoking storage:plugin on alpha immediately stops returning stored settings
    await fetch(`${baseUrl}/api/plugins/com.community.alpha/permissions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ revoke: ['storage:plugin'] }),
    });
    const afterStorageRevoke = await fetch(
      `${baseUrl}/api/plugins/runtime/panels/${encodeURIComponent(
        'plugin:com.community.alpha:alpha-panel'
      )}/data`,
      { headers: { 'X-FS-Host-Token': hostToken } }
    );
    assert.equal(afterStorageRevoke.status, 200);
    const afterStorageJson = await afterStorageRevoke.json();
    assert.equal(afterStorageJson.settings.secretTag, 'Alpha Default');
  } finally {
    await handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  canAccessPluginManagerUi,
  fetchInstalledPlugins,
  fetchPluginDetail,
  formatApiCompatibilityLabel,
  formatPluginStatusBadge,
  formatPluginTierLabel,
  sanitizePluginSummary,
  type InstalledPluginSummary,
} from '../src/utils/pluginManagerClient.ts';

function makePlugin(overrides: Partial<InstalledPluginSummary> = {}): InstalledPluginSummary {
  return {
    id: 'com.example.demo-plugin',
    name: 'Demo Telemetry Plugin',
    description: 'Displays custom rider telemetry metrics.',
    author: 'Fudging Slackers',
    version: '1.2.3',
    apiVersion: '^2.0.0',
    hostApiVersion: '2.0.0',
    apiCompatible: true,
    tier: 'declarative',
    enabled: true,
    status: 'enabled',
    errorMessage: null,
    hasRollback: true,
    platforms: ['windows', 'web'],
    requestedPermissions: ['telemetry:watching', 'storage:plugin'],
    grantedPermissions: ['telemetry:watching'],
    networkAllowlist: ['api.example.com'],
    dependencies: {},
    panels: [
      {
        id: 'main',
        title: 'Demo Panel',
        dockLabel: 'Demo',
        category: 'Mod',
        entry: 'panels/main.json',
        defaults: { title: 'Demo Panel', width: 320, height: 220, minW: 240, minH: 160 },
      },
    ],
    compute: null,
    settingsSchema: [{ key: 'showUnits', type: 'boolean', label: 'Show Units' }],
    installedAtIso: '2026-12-25T10:00:00.000Z',
    updatedAtIso: '2026-12-25T11:00:00.000Z',
    ...overrides,
  };
}

test('formatPluginTierLabel and formatPluginStatusBadge cover all tiers and lifecycle statuses', () => {
  assert.equal(formatPluginTierLabel('declarative'), 'Declarative');
  assert.equal(formatPluginTierLabel('sandboxed-ui'), 'Sandboxed UI');
  assert.equal(formatPluginTierLabel('worker'), 'WASM Compute');

  assert.deepEqual(formatPluginStatusBadge({ enabled: true, status: 'enabled' }), {
    label: 'Enabled',
    tone: 'enabled',
  });
  assert.deepEqual(formatPluginStatusBadge({ enabled: false, status: 'disabled' }), {
    label: 'Disabled',
    tone: 'disabled',
  });
  assert.deepEqual(formatPluginStatusBadge({ enabled: false, status: 'blocked' }), {
    label: 'Blocked',
    tone: 'blocked',
  });
  assert.deepEqual(formatPluginStatusBadge({ enabled: false, status: 'error' }), {
    label: 'Error',
    tone: 'error',
  });
  assert.deepEqual(formatPluginStatusBadge({ enabled: false, status: 'installed' }), {
    label: 'Installed',
    tone: 'installed',
  });

  const compat = formatApiCompatibilityLabel({
    apiVersion: '^2.0.0',
    apiCompatible: true,
    hostApiVersion: '2.0.0',
  });
  assert.equal(compat.compatible, true);
  assert.match(compat.label, /Compatible/);

  const incompat = formatApiCompatibilityLabel({
    apiVersion: '^3.0.0',
    apiCompatible: false,
    hostApiVersion: '2.0.0',
  });
  assert.equal(incompat.compatible, false);
  assert.match(incompat.label, /Incompatible/);
});

test('fetchInstalledPlugins handles ready, empty, unavailable, and auth/server error states', async () => {
  const sample = makePlugin();

  const readyRes = await fetchInstalledPlugins('http://localhost:1080', async () =>
    new Response(JSON.stringify({ plugins: [sample] }), { status: 200 })
  );
  assert.equal(readyRes.state, 'ready');
  assert.equal(readyRes.plugins.length, 1);
  assert.equal(readyRes.plugins[0].id, sample.id);

  const emptyRes = await fetchInstalledPlugins('http://localhost:1080', async () =>
    new Response(JSON.stringify({ plugins: [] }), { status: 200 })
  );
  assert.equal(emptyRes.state, 'empty');
  assert.equal(emptyRes.plugins.length, 0);

  const unavailRes = await fetchInstalledPlugins('http://localhost:1080', async () =>
    new Response(JSON.stringify({ error: 'Service down' }), { status: 503 })
  );
  assert.equal(unavailRes.state, 'unavailable');

  const netErrRes = await fetchInstalledPlugins('http://localhost:1080', async () => {
    throw new TypeError('Failed to fetch');
  });
  assert.equal(netErrRes.state, 'unavailable');

  const forbiddenRes = await fetchInstalledPlugins('http://localhost:1080', async () =>
    new Response(JSON.stringify({ error: 'Host authentication required' }), { status: 403 })
  );
  assert.equal(forbiddenRes.state, 'error');
  assert.match(forbiddenRes.errorMessage || '', /Host authentication required/);

  const unauthRes = await fetchInstalledPlugins('http://localhost:1080', async () =>
    new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401 })
  );
  assert.equal(unauthRes.state, 'error');
  assert.match(unauthRes.errorMessage || '', /Host authentication required/);
});

test('fetchPluginDetail and sanitizePluginSummary never expose secrets, logs, tokens, or filesystem paths', async () => {
  const rawWithSecrets = {
    ...makePlugin(),
    logs: [{ ts: '2026-12-25', level: 'info', message: 'secret log entry' }],
    hostToken: 'super-secret-host-token',
    pairToken: 'super-secret-pair-token',
    sessionId: 'internal-session-123',
    dataDir: 'C:\\Users\\secret\\AppData\\plugins',
    kvSecrets: { apiKey: 'sk-live-secret' },
  } as unknown as InstalledPluginSummary;

  const sanitized = sanitizePluginSummary(rawWithSecrets);
  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes('super-secret-host-token'), false);
  assert.equal(serialized.includes('super-secret-pair-token'), false);
  assert.equal(serialized.includes('internal-session-123'), false);
  assert.equal(serialized.includes('C:\\\\Users\\\\secret'), false);
  assert.equal(serialized.includes('sk-live-secret'), false);
  assert.equal(serialized.includes('secret log entry'), false);

  const detailRes = await fetchPluginDetail('http://localhost:1080', 'com.example.demo-plugin', async () =>
    new Response(JSON.stringify({ plugin: rawWithSecrets, logs: ['do-not-render'] }), { status: 200 })
  );
  assert.equal(detailRes.ok, true);
  assert.ok(detailRes.plugin);
  assert.equal(JSON.stringify(detailRes.plugin).includes('do-not-render'), false);
});

test('canAccessPluginManagerUi restricts plugin management to host desktop outside OBS mode', () => {
  assert.equal(canAccessPluginManagerUi({ isElectron: true, isObsMode: false }), true);
  assert.equal(canAccessPluginManagerUi({ isElectron: false, isObsMode: false }), false);
  assert.equal(canAccessPluginManagerUi({ isElectron: true, isObsMode: true }), false);
  assert.equal(canAccessPluginManagerUi({ isElectron: false, isObsMode: true }), false);
});

test('PluginsManagerSection.tsx implements all read-only states without mutation controls', () => {
  const sectionPath = path.resolve(
    import.meta.dirname,
    '../src/components/PluginsManagerSection.tsx'
  );
  const src = fs.readFileSync(sectionPath, 'utf8');

  assert.match(src, /plugins-role-restricted/);
  assert.match(src, /plugins-loading-state/);
  assert.match(src, /plugins-unavailable-state/);
  assert.match(src, /plugins-error-state/);
  assert.match(src, /plugins-empty-state/);
  assert.match(src, /plugins-list/);
  assert.match(src, /plugins-detail-view/);
  assert.match(src, /handleSelectPlugin/);
  assert.match(src, /fetchPluginDetail/);
  assert.match(src, /Declared \(Not Granted\)/);

  // Must not call mutation or log endpoints
  assert.equal(src.includes('/install'), false);
  assert.equal(src.includes('/uninstall'), false);
  assert.equal(src.includes('/enable'), false);
  assert.equal(src.includes('/disable'), false);
  assert.equal(src.includes('/rollback'), false);
  assert.equal(src.includes('/logs'), false);
});

test('SettingsHubWindow preserves v1 MODS tab alongside host-only v2 PLUGINS tab', () => {
  const settingsPath = path.resolve(
    import.meta.dirname,
    '../src/components/SettingsHubWindow.tsx'
  );
  const src = fs.readFileSync(settingsPath, 'utf8');
  assert.match(src, /\{\s*id:\s*'mods',\s*label:\s*'MODS'\s*\}/);
  assert.match(src, /\{tab === 'mods' && \(/);
  assert.match(src, /canManagePlugins \? \[\{\s*id:\s*'plugins' as const,\s*label:\s*'PLUGINS'\s*\}\] : \[\]/);
  assert.match(src, /\{tab === 'plugins' && canManagePlugins && \(/);
});

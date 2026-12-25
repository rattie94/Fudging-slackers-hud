import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  arePluginSettingsDirty,
  buildInitialSettingsDraft,
  buildPluginPermissionRows,
  canAccessPluginManagerUi,
  canInstallValidatedPackage,
  computeUnapprovedPermissions,
  fetchInstalledPlugins,
  fetchPluginDetail,
  formatApiCompatibilityLabel,
  formatPluginStatusBadge,
  formatPluginTierLabel,
  getPermissionDescription,
  installOrUpdatePluginPackage,
  MAX_PLUGIN_ZIP_BYTES,
  PERMISSION_DESCRIPTIONS,
  sanitizePluginSummary,
  savePluginSettings,
  updatePluginPermissions,
  validatePluginPackage,
  validatePluginSettingsDraft,
  validatePluginZipSelection,
  type InstalledPluginSettingSchemaItem,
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
  assert.match(src, /Not Granted • Awaiting Review/);

  // Must not call permission-grant, settings-write, log, or rollback/uninstall endpoints
  assert.equal(src.includes('/uninstall'), false);
  assert.equal(src.includes('/enable'), false);
  assert.equal(src.includes('/disable'), false);
  assert.equal(src.includes('/rollback'), false);
  assert.equal(src.includes('/logs'), false);
  assert.equal(src.includes('/permissions'), false);

  // Must include Phase 4B.2 host-only ZIP selection, validation review, explicit confirmation & duplicate-submit lock
  assert.match(src, /plugins-select-zip-btn/);
  assert.match(src, /plugins-validation-review/);
  assert.match(src, /plugins-confirm-install-btn/);
  assert.match(src, /plugins-new-permissions-notice/);
  assert.match(src, /operationLockRef/);
  assert.match(src, /disabled=\{installingZip \|\| validatingZip\}/);
});

test('Phase 4B.2 validatePluginZipSelection handles cancellation, invalid types, empty, and oversized archives', () => {
  const canceled = validatePluginZipSelection({ canceled: true });
  assert.equal(canceled.ok, false);
  assert.equal(canceled.canceled, true);
  assert.equal(canceled.error, null);

  const wrongExt = validatePluginZipSelection({
    canceled: false,
    fileName: 'malware.exe',
    sizeBytes: 128,
    zipBase64: 'AAAA',
  });
  assert.equal(wrongExt.ok, false);
  assert.match(wrongExt.error || '', /Only \.zip/);

  const empty = validatePluginZipSelection({
    canceled: false,
    fileName: 'empty.zip',
    sizeBytes: 0,
    zipBase64: '',
  });
  assert.equal(empty.ok, false);
  assert.match(empty.error || '', /empty/i);

  const oversized = validatePluginZipSelection({
    canceled: false,
    fileName: 'huge.zip',
    sizeBytes: MAX_PLUGIN_ZIP_BYTES + 1,
    zipBase64: 'AAAA',
  });
  assert.equal(oversized.ok, false);
  assert.match(oversized.error || '', /limit/);

  const valid = validatePluginZipSelection({
    canceled: false,
    fileName: 'plugin.zip',
    sizeBytes: 4,
    zipBase64: 'UEsDBA==',
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.fileName, 'plugin.zip');
});

test('Phase 4B.2 validatePluginPackage, compatibility gate, and install/update workflow', async () => {
  // Oversized base64 rejected client-side without hitting API
  let called = false;
  const tooBigB64 = 'A'.repeat(Math.ceil((MAX_PLUGIN_ZIP_BYTES + 32) * 4 / 3));
  const sizeBlocked = await validatePluginPackage('http://localhost:1080', tooBigB64, async () => {
    called = true;
    return new Response('{}', { status: 200 });
  });
  assert.equal(called, false);
  assert.equal(sizeBlocked.ok, false);

  // Validation with warnings & compatible manifest
  const valOk = await validatePluginPackage('http://localhost:1080', 'UEsDBA==', async () =>
    new Response(
      JSON.stringify({
        valid: true,
        fileCount: 3,
        totalBytes: 512,
        manifest: {
          id: 'com.fs.test',
          name: 'Test Plugin',
          version: '1.1.0',
          apiVersion: '^2.0.0',
          hostApiVersion: '2.0.0',
          apiCompatible: true,
          tier: 'declarative',
          permissions: ['telemetry:watching', 'storage:plugin'],
          panels: ['main'],
        },
        errors: [],
        warnings: ['Requests permissions'],
      }),
      { status: 200 }
    )
  );
  assert.equal(valOk.ok, true);
  assert.equal(valOk.valid, true);
  assert.equal(valOk.warnings.length, 1);
  assert.equal(canInstallValidatedPackage(valOk), true);

  // Incompatible package cannot be installed
  const valIncompat = await validatePluginPackage('http://localhost:1080', 'UEsDBA==', async () =>
    new Response(
      JSON.stringify({
        valid: false,
        fileCount: 3,
        totalBytes: 512,
        manifest: {
          id: 'com.fs.test',
          name: 'Test Plugin',
          version: '1.1.0',
          apiVersion: '^99.0.0',
          hostApiVersion: '2.0.0',
          apiCompatible: false,
          tier: 'declarative',
          permissions: [],
          panels: ['main'],
        },
        errors: ['Incompatible apiVersion'],
        warnings: [],
      }),
      { status: 200 }
    )
  );
  assert.equal(canInstallValidatedPackage(valIncompat), false);

  // New install & update permission-grant preservation
  assert.deepEqual(
    computeUnapprovedPermissions(['telemetry:watching', 'storage:plugin'], null),
    ['telemetry:watching', 'storage:plugin']
  );
  const existing = makePlugin({ grantedPermissions: ['telemetry:watching'] });
  assert.deepEqual(
    computeUnapprovedPermissions(['telemetry:watching', 'storage:plugin'], existing),
    ['storage:plugin']
  );

  // New install sends allowUpdate: false; Update sends allowUpdate: true
  const seenBodies: Array<{ allowUpdate: boolean }> = [];
  const newInstall = await installOrUpdatePluginPackage(
    'http://localhost:1080',
    { zipBase64: 'UEsDBA==', allowUpdate: false },
    async (_url, init) => {
      seenBodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          success: true,
          plugin: makePlugin({ enabled: false, status: 'blocked', grantedPermissions: [] }),
        }),
        { status: 200 }
      );
    }
  );
  assert.equal(newInstall.ok, true);
  assert.equal(newInstall.plugin?.status, 'blocked');
  assert.deepEqual(newInstall.plugin?.grantedPermissions, []);
  assert.equal(seenBodies[0].allowUpdate, false);

  const updateInstall = await installOrUpdatePluginPackage(
    'http://localhost:1080',
    { zipBase64: 'UEsDBA==', allowUpdate: true },
    async (_url, init) => {
      seenBodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          success: true,
          plugin: makePlugin({ version: '1.3.0', enabled: false, status: 'blocked' }),
        }),
        { status: 200 }
      );
    }
  );
  assert.equal(updateInstall.ok, true);
  assert.equal(updateInstall.plugin?.version, '1.3.0');
  assert.equal(seenBodies[1].allowUpdate, true);

  // Auth error on install
  const forbiddenInstall = await installOrUpdatePluginPackage(
    'http://localhost:1080',
    { zipBase64: 'UEsDBA==', allowUpdate: false },
    async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  );
  assert.equal(forbiddenInstall.ok, false);
  assert.match(forbiddenInstall.errorMessage || '', /Host authentication required/);
});

test('Electron preload & main IPC expose narrowly scoped selectPluginZip without raw path leakage', () => {
  const preloadSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../desktop/src/preload.cts'),
    'utf8'
  );
  const mainSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../desktop/src/main.ts'),
    'utf8'
  );
  assert.match(preloadSrc, /selectPluginZip:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('overlay:selectPluginZip'\)/);
  assert.match(mainSrc, /ipcMain\.handle\('overlay:selectPluginZip'/);
  assert.match(mainSrc, /extensions:\s*\['zip'\]/);
  assert.match(mainSrc, /MAX_PLUGIN_ZIP_BYTES/);
  assert.match(mainSrc, /lstat\.isSymbolicLink\(\)/);
  assert.match(mainSrc, /fs\.openSync\(selectedPath,\s*'r'\)/);
  assert.match(mainSrc, /fs\.fstatSync\(fd\)/);
  assert.match(mainSrc, /fs\.readSync\(fd,/);
  assert.match(mainSrc, /fileName:\s*path\.basename\(selectedPath\)/);
});

test('Phase 4B.3 permission descriptions, row state, and updatePluginPermissions cover all 9 broker permissions', async () => {
  const allSupported = [
    'telemetry:watching',
    'telemetry:nearby',
    'telemetry:route',
    'telemetry:segments',
    'storage:plugin',
    'alerts:emit',
    'network:fetch',
    'ws:subscribe',
    'hardware:desktop',
  ];
  assert.deepEqual(Object.keys(PERMISSION_DESCRIPTIONS).sort(), [...allSupported].sort());
  for (const perm of allSupported) {
    const desc = getPermissionDescription(perm);
    assert.ok(desc.length > 15, `Expected meaningful description for ${perm}`);
  }

  const plugin = makePlugin({
    requestedPermissions: ['telemetry:watching', 'network:fetch'],
    grantedPermissions: ['telemetry:watching', 'storage:plugin'],
  });
  const rows = buildPluginPermissionRows(plugin);
  const byPerm = Object.fromEntries(rows.map((r) => [r.permission, r]));

  assert.equal(byPerm['telemetry:watching'].requested, true);
  assert.equal(byPerm['telemetry:watching'].granted, true);
  assert.equal(byPerm['telemetry:watching'].canGrant, false);
  assert.equal(byPerm['telemetry:watching'].canRevoke, true);

  assert.equal(byPerm['network:fetch'].requested, true);
  assert.equal(byPerm['network:fetch'].granted, false);
  assert.equal(byPerm['network:fetch'].canGrant, true);
  assert.equal(byPerm['network:fetch'].canRevoke, false);

  // Unrequested permission must never be grantable
  assert.equal(byPerm['storage:plugin'].requested, false);
  assert.equal(byPerm['storage:plugin'].granted, true);
  assert.equal(byPerm['storage:plugin'].canGrant, false);
  assert.equal(byPerm['storage:plugin'].canRevoke, true);

  // updatePluginPermissions validation & API responses
  const emptyChange = await updatePluginPermissions('http://localhost:1080', plugin.id, {});
  assert.equal(emptyChange.ok, false);

  const grantOk = await updatePluginPermissions(
    'http://localhost:1080',
    plugin.id,
    { grant: ['network:fetch'] },
    async (url, init) => {
      assert.match(url, /\/api\/plugins\/com\.example\.demo-plugin\/permissions$/);
      assert.deepEqual(JSON.parse(String(init?.body)), { grant: ['network:fetch'], revoke: [] });
      return new Response(
        JSON.stringify({
          success: true,
          plugin: makePlugin({ grantedPermissions: ['telemetry:watching', 'network:fetch'] }),
        }),
        { status: 200 }
      );
    }
  );
  assert.equal(grantOk.ok, true);
  assert.ok(grantOk.plugin?.grantedPermissions.includes('network:fetch'));

  const revokeOk = await updatePluginPermissions(
    'http://localhost:1080',
    plugin.id,
    { revoke: ['telemetry:watching'] },
    async () =>
      new Response(
        JSON.stringify({ success: true, plugin: makePlugin({ grantedPermissions: [] }) }),
        { status: 200 }
      )
  );
  assert.equal(revokeOk.ok, true);
  assert.deepEqual(revokeOk.plugin?.grantedPermissions, []);

  const forbidden = await updatePluginPermissions(
    'http://localhost:1080',
    plugin.id,
    { grant: ['network:fetch'] },
    async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  );
  assert.equal(forbidden.ok, false);
  assert.match(forbidden.errorMessage || '', /Host authentication required/);
});

test('Phase 4B.3 PluginsManagerSection enforces individual confirmation, no blanket grant-all, and lock guards', () => {
  const sectionSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/PluginsManagerSection.tsx'),
    'utf8'
  );
  assert.match(sectionSrc, /plugins-permissions-section/);
  assert.match(sectionSrc, /plugins-permission-confirm/);
  assert.match(sectionSrc, /plugins-permission-confirm-btn/);
  assert.match(sectionSrc, /handleConfirmPermissionChange/);
  assert.match(sectionSrc, /Allowed hosts:/);
  assert.match(sectionSrc, /disabled=\{updatingPermission \|\| validatingZip \|\| installingZip\}/);
  assert.equal(/grant\s*all/i.test(sectionSrc), false);
});

test('Phase 4B.4.1 settings draft, validation, dirty state, and savePluginSettings cover all 4 setting types', async () => {
  const schema: InstalledPluginSettingSchemaItem[] = [
    { key: 'enabledFeature', type: 'boolean', label: 'Enable Feature', default: true },
    { key: 'refreshSec', type: 'number', label: 'Refresh (s)', default: 5, min: 1, max: 60 },
    { key: 'header', type: 'string', label: 'Header', default: 'Live' },
    {
      key: 'theme',
      type: 'select',
      label: 'Theme',
      default: 'pink',
      options: [
        { label: 'Pink', value: 'pink' },
        { label: 'Amber', value: 'amber' },
      ],
    },
  ];

  const initial = buildInitialSettingsDraft(schema, { refreshSec: 10 });
  assert.deepEqual(initial, {
    enabledFeature: true,
    refreshSec: 10,
    header: 'Live',
    theme: 'pink',
  });
  assert.equal(arePluginSettingsDirty(schema, { refreshSec: 10 }, initial), false);

  const modified = { ...initial, header: 'Updated' };
  assert.equal(arePluginSettingsDirty(schema, { refreshSec: 10 }, modified), true);
  assert.deepEqual(validatePluginSettingsDraft(schema, modified), {});

  // Invalid constraints & undeclared key
  const errs = validatePluginSettingsDraft(schema, {
    enabledFeature: 'yes',
    refreshSec: 999,
    header: 'x'.repeat(241),
    theme: 'invalid-opt',
    extraKey: 123,
  });
  assert.ok(errs.enabledFeature);
  assert.ok(errs.refreshSec);
  assert.ok(errs.header);
  assert.ok(errs.theme);
  assert.ok(errs.extraKey);

  // savePluginSettings success & failure
  const saveOk = await savePluginSettings(
    'http://localhost:1080',
    'com.example.demo-plugin',
    modified,
    async (url, init) => {
      assert.match(url, /\/api\/plugins\/com\.example\.demo-plugin\/settings$/);
      assert.deepEqual(JSON.parse(String(init?.body)), modified);
      return new Response(JSON.stringify({ success: true, settings: modified }), { status: 200 });
    }
  );
  assert.equal(saveOk.ok, true);
  assert.deepEqual(saveOk.settings, modified);

  const saveForbidden = await savePluginSettings(
    'http://localhost:1080',
    'com.example.demo-plugin',
    modified,
    async () => new Response(JSON.stringify({ error: 'Permission denied' }), { status: 403 })
  );
  assert.equal(saveForbidden.ok, false);
  assert.match(saveForbidden.errorMessage || '', /Permission denied/);

  const sectionSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/PluginsManagerSection.tsx'),
    'utf8'
  );
  assert.match(sectionSrc, /plugins-settings-section/);
  assert.match(sectionSrc, /plugins-settings-unsaved-badge/);
  assert.match(sectionSrc, /plugins-settings-save-btn/);
  assert.match(sectionSrc, /plugins-settings-cancel-btn/);
  assert.match(sectionSrc, /plugins-settings-disabled-notice/);
  assert.match(sectionSrc, /plugins-settings-permission-notice/);
  assert.match(sectionSrc, /handleSaveSettings/);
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

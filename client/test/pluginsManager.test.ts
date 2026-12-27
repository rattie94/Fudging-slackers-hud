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
  createPluginLogsController,
  disablePlugin,
  enablePlugin,
  exportPluginDiagnosticsReport,
  fetchInstalledPlugins,
  fetchPluginDetail,
  fetchPluginDiagnostics,
  fetchPluginLogs,
  formatApiCompatibilityLabel,
  formatPluginStatusBadge,
  formatPluginTierLabel,
  getPermissionDescription,
  installOrUpdatePluginPackage,
  MAX_DIAGNOSTICS_JSON_BYTES,
  MAX_DISPLAYED_PLUGIN_LOGS,
  MAX_PLUGIN_ZIP_BYTES,
  PERMISSION_DESCRIPTIONS,
  rollbackPlugin,
  sanitizeClientLogEntry,
  sanitizePluginSummary,
  savePluginSettings,
  uninstallPlugin,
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
    'telemetry:event',
    'telemetry:pen_entrants',
    'telemetry:groups',
    'telemetry:race_history',
    'squad:sync',
    'storage:plugin',
    'alerts:emit',
    'network:fetch',
    'ws:subscribe',
    'hardware:desktop',
    'audio:control',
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

test('Phase 4B.4.2 fetchPluginLogs, sanitizeClientLogEntry, and read-only log viewer UI boundaries', async () => {
  const malformed = sanitizeClientLogEntry(null);
  assert.equal(malformed.level, 'warn');
  assert.equal(malformed.message, '[malformed log entry]');

  const scriptEntry = sanitizeClientLogEntry({
    tsIso: '2026-12-25T22:00:00.000Z',
    level: 'error',
    category: 'runtime',
    message: '<script>alert(1)</script>',
  });
  assert.equal(scriptEntry.level, 'error');
  assert.equal(scriptEntry.message, '<script>alert(1)</script>');

  const logsOk = await fetchPluginLogs(
    'http://localhost:1080',
    'com.example.demo-plugin',
    MAX_DISPLAYED_PLUGIN_LOGS,
    async (url) => {
      assert.match(url, /\/api\/plugins\/com\.example\.demo-plugin\/logs\?limit=50$/);
      return new Response(
        JSON.stringify({
          logs: [scriptEntry],
          truncated: false,
        }),
        { status: 200 }
      );
    }
  );
  assert.equal(logsOk.ok, true);
  assert.equal(logsOk.logs.length, 1);

  const logsForbidden = await fetchPluginLogs(
    'http://localhost:1080',
    'com.example.demo-plugin',
    50,
    async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  );
  assert.equal(logsForbidden.ok, false);
  assert.match(logsForbidden.errorMessage || '', /Host authentication required/);

  const logsNetErr = await fetchPluginLogs(
    'http://localhost:1080',
    'com.example.demo-plugin',
    50,
    async () => {
      throw new TypeError('Network down');
    }
  );
  assert.equal(logsNetErr.ok, false);
  assert.match(logsNetErr.errorMessage || '', /unavailable/i);

  const sectionSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/PluginsManagerSection.tsx'),
    'utf8'
  );
  assert.match(sectionSrc, /plugins-logs-section/);
  assert.match(sectionSrc, /plugins-logs-refresh-btn/);
  assert.match(sectionSrc, /plugins-logs-loading/);
  assert.match(sectionSrc, /plugins-logs-error/);
  assert.match(sectionSrc, /plugins-logs-empty/);
  assert.match(sectionSrc, /plugins-logs-list/);
  assert.match(sectionSrc, /createPluginLogsController/);
  assert.match(sectionSrc, /controller\.dispose\(\)/);
  assert.match(sectionSrc, /logsState === 'ready' && pluginLogs\.length > 0/);
  assert.equal(sectionSrc.includes('dangerouslySetInnerHTML'), false);
  assert.equal(sectionSrc.includes('setInterval'), false);
});

test('Phase 4B.4.2.2 async log viewer race verification: switch, late response, refresh, states, and unmount', async () => {
  type Deferred = {
    url: string;
    resolve: (res: Response) => void;
    reject: (err: unknown) => void;
  };
  const pending: Deferred[] = [];
  const fetchImpl = (url: string) =>
    new Promise<Response>((resolve, reject) => {
      pending.push({ url, resolve, reject });
    });

  const observedChanges: Array<{ activePluginId: string | null; status: string; count: number }> = [];
  const ctrl = createPluginLogsController({
    apiBase: 'http://localhost:1080',
    fetchImpl,
    onChange: (st) => {
      observedChanges.push({
        activePluginId: st.activePluginId,
        status: st.status,
        count: st.logs.length,
      });
    },
  });

  // 1. Select Plugin A and start loading its logs
  const pA = ctrl.selectPlugin('com.fs.plugin-a', true);
  assert.equal(ctrl.getState().activePluginId, 'com.fs.plugin-a');
  assert.equal(ctrl.getState().status, 'loading');
  assert.equal(ctrl.getState().logs.length, 0);
  assert.equal(pending.length, 1);

  // 2. Switch to Plugin B before Plugin A's request completes
  const pB = ctrl.selectPlugin('com.fs.plugin-b', true);
  assert.equal(ctrl.getState().activePluginId, 'com.fs.plugin-b');
  assert.equal(ctrl.getState().status, 'loading');
  assert.equal(ctrl.getState().logs.length, 0);
  assert.equal(pending.length, 2);

  // 3 & 4. Complete Plugin A's request after the switch -> must NOT appear in Plugin B's log view
  pending[0].resolve(
    new Response(
      JSON.stringify({
        logs: [{ tsIso: '2026-12-25T22:00:00.000Z', level: 'info', message: 'Plugin A log' }],
        truncated: false,
      }),
      { status: 200 }
    )
  );
  await pA;
  assert.equal(ctrl.getState().activePluginId, 'com.fs.plugin-b');
  assert.equal(ctrl.getState().status, 'loading');
  assert.deepEqual(ctrl.getState().logs, []);

  // 5. Complete Plugin B's request -> only Plugin B's logs appear
  pending[1].resolve(
    new Response(
      JSON.stringify({
        logs: [{ tsIso: '2026-12-25T22:01:00.000Z', level: 'warn', message: 'Plugin B log' }],
        truncated: false,
      }),
      { status: 200 }
    )
  );
  await pB;
  assert.equal(ctrl.getState().activePluginId, 'com.fs.plugin-b');
  assert.equal(ctrl.getState().status, 'ready');
  assert.equal(ctrl.getState().logs.length, 1);
  assert.equal(ctrl.getState().logs[0].message, 'Plugin B log');

  // 6. Start a refresh for active Plugin B -> loading clears stale logs, then displays refreshed logs
  const pRefB = ctrl.refresh();
  assert.equal(ctrl.getState().status, 'loading');
  assert.deepEqual(ctrl.getState().logs, []);
  pending[2].resolve(
    new Response(
      JSON.stringify({
        logs: [
          { tsIso: '2026-12-25T22:01:00.000Z', level: 'warn', message: 'Plugin B log' },
          { tsIso: '2026-12-25T22:02:00.000Z', level: 'info', message: 'Plugin B refreshed' },
        ],
        truncated: false,
      }),
      { status: 200 }
    )
  );
  await pRefB;
  assert.equal(ctrl.getState().status, 'ready');
  assert.equal(ctrl.getState().logs.length, 2);
  assert.equal(ctrl.getState().logs[1].message, 'Plugin B refreshed');

  // 7. Switch plugins while a refresh is pending -> old refresh response is ignored
  const pRefB2 = ctrl.refresh();
  const pA2 = ctrl.selectPlugin('com.fs.plugin-a', true);
  assert.equal(ctrl.getState().activePluginId, 'com.fs.plugin-a');
  assert.equal(ctrl.getState().status, 'loading');
  pending[3].resolve(
    new Response(
      JSON.stringify({
        logs: [{ tsIso: '2026-12-25T22:03:00.000Z', level: 'info', message: 'Stale B refresh' }],
      }),
      { status: 200 }
    )
  );
  await pRefB2;
  assert.equal(ctrl.getState().activePluginId, 'com.fs.plugin-a');
  assert.equal(ctrl.getState().status, 'loading');
  assert.deepEqual(ctrl.getState().logs, []);

  // 8. Empty & error states do not display stale entries
  pending[4].resolve(new Response(JSON.stringify({ logs: [], truncated: false }), { status: 200 }));
  await pA2;
  assert.equal(ctrl.getState().status, 'ready');
  assert.deepEqual(ctrl.getState().logs, []);

  const pErr = ctrl.refresh();
  pending[5].resolve(new Response(JSON.stringify({ error: 'Server error' }), { status: 500 }));
  await pErr;
  assert.equal(ctrl.getState().status, 'error');
  assert.deepEqual(ctrl.getState().logs, []);
  assert.match(ctrl.getState().errorMessage || '', /Server error/);

  // 9. Unmounting (dispose) prevents pending requests from updating state
  const changeCountBeforeUnmount = observedChanges.length;
  const pUnmount = ctrl.refresh();
  // Reset change count right after synchronous loading transition
  const countAtDispose = observedChanges.length;
  assert.ok(countAtDispose > changeCountBeforeUnmount);
  ctrl.dispose();
  pending[6].resolve(
    new Response(
      JSON.stringify({
        logs: [{ tsIso: '2026-12-25T22:04:00.000Z', level: 'info', message: 'After unmount' }],
      }),
      { status: 200 }
    )
  );
  await pUnmount;
  assert.equal(observedChanges.length, countAtDispose);
});

test('Phase 4B.4.3 fetchPluginDiagnostics, exportPluginDiagnosticsReport, and Electron save IPC', async () => {
  const sampleReport = {
    reportSchemaVersion: 1,
    generatedAtIso: '2026-12-25T23:00:00.000Z',
    application: { name: 'Fudging Slacker Hud', version: '1.3.6', pluginApiVersion: '2.0.0' },
    plugin: {
      id: 'com.example.demo-plugin',
      name: 'Demo',
      version: '1.0.0',
      author: 'FS',
      description: 'Desc',
      tier: 'declarative',
      apiVersion: '^2.0.0',
      apiCompatible: true,
      platforms: ['windows'],
    },
    lifecycle: {
      enabled: true,
      status: 'enabled',
      hasRollback: false,
      installedAtIso: '2026-12-25T22:00:00.000Z',
      updatedAtIso: '2026-12-25T22:00:00.000Z',
      errorMessage: null,
    },
    permissions: { requested: ['telemetry:watching'], granted: ['telemetry:watching'], networkAllowlist: [] },
    capabilities: { declarativePanels: [], sandboxedUiPanels: null, wasmCompute: null },
    dependencies: {},
    settingsSchema: [],
    recentLogs: [],
    omittedSections: [],
    limits: { maxJsonBytes: MAX_DIAGNOSTICS_JSON_BYTES, maxLogEntries: 50, maxStringLength: 500, maxDepth: 6, maxArrayItems: 100 },
  };

  // Missing desktop save dialog -> clean error
  const noDialog = await exportPluginDiagnosticsReport('http://localhost:1080', 'com.example.demo-plugin', {
    fetchImpl: async () => new Response(JSON.stringify({ report: sampleReport }), { status: 200 }),
  });
  assert.equal(noDialog.ok, false);
  assert.match(noDialog.errorMessage || '', /host desktop app/);

  // User cancels save dialog -> canceled: true, ok: false
  const canceled = await exportPluginDiagnosticsReport('http://localhost:1080', 'com.example.demo-plugin', {
    fetchImpl: async () => new Response(JSON.stringify({ report: sampleReport }), { status: 200 }),
    saveJsonImpl: async () => ({ canceled: true, saved: false }),
  });
  assert.equal(canceled.canceled, true);
  assert.equal(canceled.ok, false);

  // Switching plugins while diagnostics fetch is pending aborts save without calling saveJsonImpl
  let saveCalledAfterSwitch = false;
  const switchedMidFlight = await exportPluginDiagnosticsReport('http://localhost:1080', 'com.example.demo-plugin', {
    fetchImpl: async () => new Response(JSON.stringify({ report: sampleReport }), { status: 200 }),
    saveJsonImpl: async () => {
      saveCalledAfterSwitch = true;
      return { canceled: false, saved: true };
    },
    shouldProceed: () => false,
  });
  assert.equal(saveCalledAfterSwitch, false);
  assert.equal(switchedMidFlight.canceled, true);
  assert.equal(switchedMidFlight.ok, false);

  // Successful export
  let savedText = '';
  const exported = await exportPluginDiagnosticsReport('http://localhost:1080', 'com.example.demo-plugin', {
    fetchImpl: async () => new Response(JSON.stringify({ report: sampleReport }), { status: 200 }),
    saveJsonImpl: async (name, text) => {
      assert.equal(name, 'com.example.demo-plugin-diagnostics.json');
      savedText = text;
      return { canceled: false, saved: true, fileName: name };
    },
  });
  assert.equal(exported.ok, true);
  assert.equal(exported.fileName, 'com.example.demo-plugin-diagnostics.json');
  assert.equal(JSON.parse(savedText).reportSchemaVersion, 1);

  // 403 error
  const forbidden = await fetchPluginDiagnostics('http://localhost:1080', 'com.example.demo-plugin', async () =>
    new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  );
  assert.equal(forbidden.ok, false);
  assert.match(forbidden.errorMessage || '', /Host authentication required/);

  // Check Electron preload/main IPC & UI section
  const preloadSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../desktop/src/preload.cts'),
    'utf8'
  );
  const mainSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../desktop/src/main.ts'),
    'utf8'
  );
  const sectionSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/PluginsManagerSection.tsx'),
    'utf8'
  );
  assert.match(preloadSrc, /savePluginDiagnosticsJson:/);
  assert.match(mainSrc, /ipcMain\.handle\(\s*'overlay:savePluginDiagnosticsJson'/);
  assert.match(sectionSrc, /plugins-diagnostics-section/);
  assert.match(sectionSrc, /plugins-export-diagnostics-btn/);
});

test('Phase 4B.5.1 lifecycle client helpers, error handling, confirmation, and uninstall cleanup', async () => {
  const sample = makePlugin({ enabled: true, status: 'enabled', hasRollback: true });

  const enOk = await enablePlugin('http://localhost:1080', sample.id, async (url, init) => {
    assert.match(url, /\/api\/plugins\/com\.example\.demo-plugin\/enable$/);
    assert.equal(init?.method, 'POST');
    return new Response(JSON.stringify({ success: true, plugin: sample }), { status: 200 });
  });
  assert.equal(enOk.ok, true);
  assert.equal(enOk.plugin?.enabled, true);

  const disOk = await disablePlugin('http://localhost:1080', sample.id, async (url, init) => {
    assert.match(url, /\/api\/plugins\/com\.example\.demo-plugin\/disable$/);
    assert.equal(init?.method, 'POST');
    return new Response(
      JSON.stringify({ success: true, plugin: makePlugin({ enabled: false, status: 'disabled' }) }),
      { status: 200 }
    );
  });
  assert.equal(disOk.ok, true);
  assert.equal(disOk.plugin?.enabled, false);

  const rbOk = await rollbackPlugin('http://localhost:1080', sample.id, async (url, init) => {
    assert.match(url, /\/api\/plugins\/com\.example\.demo-plugin\/rollback$/);
    assert.equal(init?.method, 'POST');
    return new Response(
      JSON.stringify({ success: true, plugin: makePlugin({ version: '1.0.0' }) }),
      { status: 200 }
    );
  });
  assert.equal(rbOk.ok, true);
  assert.equal(rbOk.plugin?.version, '1.0.0');

  const uninstOk = await uninstallPlugin('http://localhost:1080', sample.id, async (url, init) => {
    assert.match(url, /\/api\/plugins\/com\.example\.demo-plugin$/);
    assert.equal(init?.method, 'DELETE');
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  });
  assert.equal(uninstOk.ok, true);

  // HTTP 400, 403, 404 error handling
  const en400 = await enablePlugin('http://localhost:1080', sample.id, async () =>
    new Response(JSON.stringify({ error: 'Missing permissions' }), { status: 400 })
  );
  assert.equal(en400.ok, false);
  assert.match(en400.errorMessage || '', /Missing permissions/);

  const dis403 = await disablePlugin('http://localhost:1080', sample.id, async () =>
    new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  );
  assert.equal(dis403.ok, false);
  assert.match(dis403.errorMessage || '', /Host authentication required/);

  const uninst404 = await uninstallPlugin('http://localhost:1080', sample.id, async () =>
    new Response(JSON.stringify({ error: 'Plugin not found' }), { status: 404 })
  );
  assert.equal(uninst404.ok, false);
  assert.match(uninst404.errorMessage || '', /Plugin not found/);

  // UI lifecycle controls, confirmations, duplicate-submission lock, and unmount/uninstall guards
  const sectionSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/PluginsManagerSection.tsx'),
    'utf8'
  );
  assert.match(sectionSrc, /plugins-lifecycle-section/);
  assert.match(sectionSrc, /plugins-enable-btn/);
  assert.match(sectionSrc, /plugins-disable-btn/);
  assert.match(sectionSrc, /plugins-rollback-btn/);
  assert.match(sectionSrc, /plugins-uninstall-btn/);
  assert.match(sectionSrc, /plugins-lifecycle-confirm/);
  assert.match(sectionSrc, /plugins-lifecycle-confirm-btn/);
  assert.match(sectionSrc, /mountedRef/);
  assert.match(sectionSrc, /lifecycleSeqRef/);
  assert.match(sectionSrc, /detailSeqRef/);
  assert.match(sectionSrc, /activeDetailIdRef\.current !== plugin\.id/);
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


test('Phase 6E.5B dynamic plugin panel discovery, opening, defaults, lifecycle, and legacy TTT hiding', async () => {
  const {
    buildRuntimePluginPanelId,
    fetchActiveRuntimePanels,
    openRuntimePluginPanel,
  } = await import('../src/utils/pluginManagerClient.ts');

  // 1. Safe panel ID construction (rejects untrusted/traversal/arbitrary IDs)
  assert.equal(
    buildRuntimePluginPanelId('org.fshud.ttt-tactical-assistant', 'ttt-tactical-assistant'),
    'plugin:org.fshud.ttt-tactical-assistant:ttt-tactical-assistant'
  );
  assert.equal(buildRuntimePluginPanelId('../evil', 'panel'), null);
  assert.equal(buildRuntimePluginPanelId('org.fshud.demo', 'bad/slug'), null);
  assert.equal(buildRuntimePluginPanelId('', 'panel'), null);

  // 2. Runtime panel discovery
  const activeRes = await fetchActiveRuntimePanels('http://localhost:1080', async (url) => {
    assert.match(url, /\/api\/plugins\/runtime\/panels$/);
    return new Response(
      JSON.stringify({
        panels: [
          {
            id: 'plugin:org.fshud.ttt-tactical-assistant:ttt-tactical-assistant',
            pluginId: 'org.fshud.ttt-tactical-assistant',
            panelSlug: 'ttt-tactical-assistant',
            tier: 'sandboxed-ui',
            title: 'TTT Tactical Assistant',
            dockLabel: 'TTT Tactical',
            category: 'Team',
          },
        ],
      }),
      { status: 200 }
    );
  });
  assert.equal(activeRes.ok, true);
  assert.equal(activeRes.panels.length, 1);
  assert.equal(activeRes.panels[0].dockLabel, 'TTT Tactical');

  // 3. Opening from Electron & web mode + failure handling
  let openedId = '';
  const elOk = await openRuntimePluginPanel({
    pluginId: 'org.fshud.ttt-tactical-assistant',
    panelSlug: 'ttt-tactical-assistant',
    isElectron: true,
    electronOverlay: {
      openPanel: async (id) => {
        openedId = id;
        return true;
      },
    },
  });
  assert.equal(elOk.ok, true);
  assert.equal(openedId, 'plugin:org.fshud.ttt-tactical-assistant:ttt-tactical-assistant');

  const elFalse = await openRuntimePluginPanel({
    pluginId: 'org.fshud.ttt-tactical-assistant',
    panelSlug: 'ttt-tactical-assistant',
    isElectron: true,
    electronOverlay: { openPanel: async () => false },
  });
  assert.equal(elFalse.ok, false);
  assert.match(elFalse.errorMessage || '', /enabled and registered/);

  const elThrow = await openRuntimePluginPanel({
    pluginId: 'org.fshud.ttt-tactical-assistant',
    panelSlug: 'ttt-tactical-assistant',
    isElectron: true,
    electronOverlay: {
      openPanel: async () => {
        throw new Error('IPC error');
      },
    },
  });
  assert.equal(elThrow.ok, false);
  assert.match(elThrow.errorMessage || '', /IPC error/);

  let webUrl = '';
  const webOk = await openRuntimePluginPanel({
    pluginId: 'org.fshud.ttt-tactical-assistant',
    panelSlug: 'ttt-tactical-assistant',
    isElectron: false,
    openBrowserWindow: (u) => {
      webUrl = u;
    },
  });
  assert.equal(webOk.ok, true);
  assert.equal(
    webUrl,
    '/?panel=plugin%3Aorg.fshud.ttt-tactical-assistant%3Attt-tactical-assistant'
  );

  // 4. Dock, Plugin Manager, and Electron main.ts wiring + legacy TTT hidden
  const dockSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/FudgingSlackersDock.tsx'),
    'utf8'
  );
  assert.match(dockSrc, /runtimePluginPanels/);
  assert.match(dockSrc, /onTogglePluginPanel/);
  assert.match(dockSrc, /onRefreshPluginPanels/);

  const sectionSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/PluginsManagerSection.tsx'),
    'utf8'
  );
  assert.match(sectionSrc, /plugin-open-panel-btn-/);
  assert.match(sectionSrc, /activeRuntimePanelIds/);
  assert.match(sectionSrc, /fs-plugins-changed/);

  const mainSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../desktop/src/main.ts'),
    'utf8'
  );
  assert.match(mainSrc, /resolvePanelDefaults/);
  assert.match(mainSrc, /\/api\/plugins\/runtime\/panels/);

  const regSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../shared/panelRegistry.ts'),
    'utf8'
  );
  assert.match(regSrc, /id:\s*'ttt'[\s\S]*includeInCatalog:\s*false[\s\S]*includeInDockMenu:\s*false/);
});


test('Phase 6E.5D dynamic plugin panel free resizing and iframe resize-capture fix', () => {
  const sandboxHostSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/plugins/SandboxedPluginHost.tsx'),
    'utf8'
  );
  assert.doesNotMatch(sandboxHostSrc, /min-h-\[180px\]/);
  assert.match(sandboxHostSrc, /min-h-0/);
  assert.match(sandboxHostSrc, /CornerResizeGrip\s+standaloneWindow=\{standaloneWindow\}\s+minWidth=\{160\}\s+minHeight=\{120\}/);

  const ctxMenuSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/WindowContextMenu.tsx'),
    'utf8'
  );
  assert.match(ctxMenuSrc, /fs-resizing/);

  const cssSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/index.css'),
    'utf8'
  );
  assert.match(cssSrc, /body\.fs-resizing\s+iframe\s*\{\s*pointer-events:\s*none\s*!important;/);
});


test('Phase 6E.5G standalone plugin panels use h-screen w-full and Tier 1 includes CornerResizeGrip', () => {
  const sandboxHostSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/plugins/SandboxedPluginHost.tsx'),
    'utf8'
  );
  assert.match(sandboxHostSrc, /standaloneWindow \? 'h-screen w-full' : 'w-full min-h-\[220px\]'/);

  const declSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/plugins/DeclarativePanelRenderer.tsx'),
    'utf8'
  );
  assert.match(declSrc, /standaloneWindow \? 'h-screen w-full' : 'w-full'/);
  assert.match(declSrc, /CornerResizeGrip\s+standaloneWindow=\{standaloneWindow\}\s+minWidth=\{160\}\s+minHeight=\{120\}/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validatePluginManifestV2,
} from '../../shared/pluginManifest.ts';
import {
  ALL_PANEL_IDS,
  PANEL_REGISTRY,
  buildPluginPanelId,
  clearPluginPanels,
  getAllPanels,
  getPanelDefinition,
  getRegisteredPluginPanels,
  registerPluginPanel,
  unregisterPluginPanel,
  unregisterPluginPanels,
} from '../../shared/panelRegistry.ts';

function makeValidManifest(overrides = {}) {
  return {
    manifestVersion: 2,
    id: 'com.community.power-widget',
    name: 'Power Widget',
    description: 'Displays custom power metrics',
    version: '1.2.3',
    apiVersion: '^2.0.0',
    author: 'Community Dev',
    tier: 'declarative',
    platforms: ['windows', 'macos', 'linux', 'android', 'web'],
    permissions: ['telemetry:watching', 'storage:plugin'],
    networkAllowlist: ['https://api.example.com'],
    dependencies: { 'com.community.base-lib': '^1.0.0' },
    panels: [
      {
        id: 'main',
        title: 'Power Widget',
        dockLabel: 'Power Widget',
        category: 'Mod',
        entry: 'panels/main.json',
        defaults: {
          title: 'Power Widget',
          width: 340,
          height: 140,
          minW: 240,
          minH: 90,
        },
      },
    ],
    settings: [
      { key: 'showWkg', type: 'boolean', label: 'Show W/kg', default: true },
      { key: 'windowSec', type: 'number', label: 'Smoothing (s)', default: 5, min: 1, max: 30 },
      {
        key: 'mode',
        type: 'select',
        label: 'Mode',
        default: 'compact',
        options: [
          { label: 'Compact', value: 'compact' },
          { label: 'Full', value: 'full' },
        ],
      },
    ],
    ...overrides,
  };
}

test('validatePluginManifestV2 accepts a valid v2 manifest', () => {
  const res = validatePluginManifestV2(makeValidManifest());
  assert.equal(res.valid, true, `Unexpected errors: ${res.errors.join(', ')}`);
  assert.equal(res.errors.length, 0);
  assert.equal(res.manifest?.id, 'com.community.power-widget');
});

test('validatePluginManifestV2 rejects missing required fields, bad ID, bad semver, bad tier, bad permission', () => {
  assert.equal(validatePluginManifestV2(null).valid, false);
  assert.equal(validatePluginManifestV2({}).valid, false);

  const badId = validatePluginManifestV2(makeValidManifest({ id: 'Invalid..ID' }));
  assert.equal(badId.valid, false);

  const badVer = validatePluginManifestV2(makeValidManifest({ version: '1.2' }));
  assert.equal(badVer.valid, false);

  const badTier = validatePluginManifestV2(makeValidManifest({ tier: 'unrestricted-root' }));
  assert.equal(badTier.valid, false);

  const badPerm = validatePluginManifestV2(makeValidManifest({ permissions: ['zwift:credentials'] }));
  assert.equal(badPerm.valid, false);

  const badNet = validatePluginManifestV2(makeValidManifest({ networkAllowlist: ['http://insecure.example.com'] }));
  assert.equal(badNet.valid, false);
});

test('validatePluginManifestV2 rejects invalid panels, duplicate panel IDs, bad settings defaults, and unsafe entry paths', () => {
  const dupPanels = validatePluginManifestV2(
    makeValidManifest({
      panels: [
        makeValidManifest().panels[0],
        makeValidManifest().panels[0],
      ],
    })
  );
  assert.equal(dupPanels.valid, false);

  const badEntryTraversal = validatePluginManifestV2(
    makeValidManifest({
      panels: [{ ...makeValidManifest().panels[0], entry: '../secret.json' }],
    })
  );
  assert.equal(badEntryTraversal.valid, false);

  const badEntryAbs = validatePluginManifestV2(
    makeValidManifest({
      panels: [{ ...makeValidManifest().panels[0], entry: '/etc/passwd' }],
    })
  );
  assert.equal(badEntryAbs.valid, false);

  const badEntryBackslash = validatePluginManifestV2(
    makeValidManifest({
      panels: [{ ...makeValidManifest().panels[0], entry: 'panels\\main.json' }],
    })
  );
  assert.equal(badEntryBackslash.valid, false);

  const badSettingDefault = validatePluginManifestV2(
    makeValidManifest({
      settings: [{ key: 'showWkg', type: 'boolean', label: 'Show W/kg', default: 'yes' }],
    })
  );
  assert.equal(badSettingDefault.valid, false);

  const badSelectDefault = validatePluginManifestV2(
    makeValidManifest({
      settings: [
        {
          key: 'mode',
          type: 'select',
          label: 'Mode',
          default: 'nonexistent',
          options: [{ label: 'Compact', value: 'compact' }],
        },
      ],
    })
  );
  assert.equal(badSelectDefault.valid, false);
});

test('Dynamic panelRegistry preserves built-ins, registers valid plugin panels, rejects duplicates/collisions, and removes cleanly', () => {
  clearPluginPanels();
  try {
    const builtinCount = PANEL_REGISTRY.length;
    assert.ok(ALL_PANEL_IDS.includes('livedata'));
    assert.ok(ALL_PANEL_IDS.includes('route'));

    const pluginId = 'com.community.power-widget';
    const fullId = buildPluginPanelId(pluginId, 'main');
    assert.equal(fullId, 'plugin:com.community.power-widget:main');

    // Register valid plugin panel
    const reg1 = registerPluginPanel({
      id: fullId,
      pluginId,
      label: 'Power Widget',
      dockLabel: 'Power Widget',
      category: 'Mod',
      includeInCatalog: true,
      includeInDockMenu: true,
      defaults: { title: 'Power Widget', width: 320, height: 140, minW: 240, minH: 90 },
    });
    assert.equal(reg1.ok, true);
    assert.equal(getRegisteredPluginPanels().length, 1);
    assert.equal(getAllPanels().length, builtinCount + 1);
    assert.equal(getPanelDefinition(fullId)?.id, fullId);

    // Reject duplicate
    const dup = registerPluginPanel({
      id: fullId,
      pluginId,
      label: 'Power Widget',
      dockLabel: 'Power Widget',
      category: 'Mod',
      includeInCatalog: true,
      includeInDockMenu: true,
      defaults: { title: 'Power Widget', width: 320, height: 140, minW: 240, minH: 90 },
    });
    assert.equal(dup.ok, false);

    // Reject built-in collision
    const collision = registerPluginPanel({
      id: 'livedata',
      pluginId: 'livedata',
      label: 'Fake',
      dockLabel: 'Fake',
      category: 'Mod',
      includeInCatalog: true,
      includeInDockMenu: true,
      defaults: { title: 'Fake', width: 300, height: 120, minW: 200, minH: 80 },
    });
    assert.equal(collision.ok, false);

    // Built-in cannot be unregistered
    assert.equal(unregisterPluginPanel('livedata'), false);

    // Remove plugin panels cleanly without affecting built-ins
    assert.equal(unregisterPluginPanels(pluginId), 1);
    assert.equal(getRegisteredPluginPanels().length, 0);
    assert.equal(getAllPanels().length, builtinCount);
    assert.ok(getPanelDefinition('livedata'));
  } finally {
    clearPluginPanels();
  }
});

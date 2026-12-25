import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptV1ModToV2 } from '../src/utils/modRegistry.ts';
import { ALL_PANEL_IDS } from '../../shared/panelRegistry.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODS_DIR = path.resolve(__dirname, '..', '..', 'mods');

test('All four existing v1 manifests in mods/ adapt to virtual v2 descriptors without altering IDs or panel mappings', () => {
  const expected = [
    { file: 'beacon-chat.fshud-mod.json', id: 'beacon-chat', panelId: 'voice' },
    { file: 'bike-wheel-advisor.fshud-mod.json', id: 'bike-wheel-advisor', panelId: 'bikeadvisor' },
    { file: 'kickr-gear-overview.fshud-mod.json', id: 'kickr-gear-overview', panelId: 'gears' },
    { file: 'workout-interval-power.fshud-mod.json', id: 'workout-interval-power', panelId: 'workout' },
  ];

  for (const item of expected) {
    const raw = JSON.parse(fs.readFileSync(path.join(MODS_DIR, item.file), 'utf8'));
    const adapted = adaptV1ModToV2({
      ...raw,
      enabled: true,
      installedAt: 1700000000000,
      unknownFutureField: { foo: 'bar' },
    });
    assert.ok(adapted, `Failed to adapt ${item.file}`);
    assert.equal(adapted.source, 'builtin-v1-compat');
    assert.equal(adapted.isBuiltinCompat, true);
    assert.equal(adapted.legacyModId, item.id);
    assert.equal(adapted.legacyPanelId, item.panelId);
    assert.equal(adapted.enabled, true);
    assert.equal(adapted.manifest.manifestVersion, 2);
    assert.equal(adapted.manifest.id, item.id);
    assert.deepEqual(adapted.manifest.permissions, []);
    assert.ok(ALL_PANEL_IDS.includes(adapted.legacyPanelId));
  }
});

test('adaptV1ModToV2 preserves disabled state, normalizes legacy voiceattack-quickchat alias, and rejects invalid inputs safely', () => {
  const disabled = adaptV1ModToV2({
    manifestVersion: 1,
    id: 'voiceattack-quickchat',
    panelId: 'voice',
    name: 'VoiceAttack QuickChat',
    enabled: false,
    extraField: 123,
  });
  assert.ok(disabled);
  assert.equal(disabled.legacyModId, 'beacon-chat');
  assert.equal(disabled.legacyPanelId, 'voice');
  assert.equal(disabled.enabled, false);

  assert.equal(adaptV1ModToV2({}), null);
  assert.equal(adaptV1ModToV2(null as unknown as Record<string, unknown>), null);
});

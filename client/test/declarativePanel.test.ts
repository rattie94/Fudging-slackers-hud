import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_DECLARATIVE_COMPONENTS,
  validateDeclarativePanelDefinition,
} from '../../shared/declarativePanel.ts';
import { ALL_PANEL_IDS, isValidPluginPanelId } from '../../shared/panelRegistry.ts';
import {
  parsePluginPanelId,
  resolveBindingPath,
  resolveTextOrBinding,
  type DeclarativeDataContext,
} from '../src/plugins/declarativeBindings.ts';

test('resolveBindingPath resolves approved telemetry and settings paths safely', () => {
  const ctx: DeclarativeDataContext = {
    watching: { name: 'A. Rider', power: 312.4, heartrate: 162, isWatchingOther: false },
    nearby: [{ name: 'B. Rider', gapSec: -1.8 }],
    route: { routeName: 'Tempus Fugit', progressPct: 48.2 },
    segments: { nextSprint: { name: 'Fuego Flats', distanceM: 320 } },
    settings: { label: 'Sprint Watch' },
  };

  assert.equal(resolveBindingPath('watching.name', ctx), 'A. Rider');
  assert.equal(resolveBindingPath('nearby.0.name', ctx), 'B. Rider');
  assert.equal(resolveBindingPath('nearby.length', ctx), 1);
  assert.equal(resolveBindingPath('route.routeName', ctx), 'Tempus Fugit');
  assert.equal(resolveBindingPath('segments.nextSprint.distanceM', ctx), 320);
  assert.equal(resolveBindingPath('settings.label', ctx), 'Sprint Watch');

  // Disallowed / prototype paths must resolve to undefined
  assert.equal(resolveBindingPath('credentials.password', ctx), undefined);
  assert.equal(resolveBindingPath('watching.__proto__', ctx), undefined);
  assert.equal(resolveBindingPath('watching.constructor', ctx), undefined);
  assert.equal(resolveBindingPath('auth.hostToken', ctx), undefined);
});

test('resolveTextOrBinding formats numbers, booleans, and fallbacks accurately', () => {
  const ctx: DeclarativeDataContext = {
    watching: { power: 285.67, active: true },
    settings: {},
  };

  assert.equal(
    resolveTextOrBinding({ bind: 'watching.power', format: 'integer' }, ctx),
    '286'
  );
  assert.equal(
    resolveTextOrBinding({ bind: 'watching.power', format: 'decimal1' }, ctx),
    '285.7'
  );
  assert.equal(
    resolveTextOrBinding({ bind: 'watching.active' }, ctx),
    'Yes'
  );
  assert.equal(
    resolveTextOrBinding({ bind: 'watching.missing', fallback: 'N/A' }, ctx),
    'N/A'
  );
});

test('client validateDeclarativePanelDefinition enforces whitelist and rejects unsafe schemas', () => {
  assert.equal(ALLOWED_DECLARATIVE_COMPONENTS.length, 12);

  const ok = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'hud-widget',
    title: 'HUD Widget',
    refreshMs: 1000,
    root: {
      type: 'card',
      title: 'Stats',
      children: [
        { type: 'heading', level: 1, text: 'HUD Widget' },
        { type: 'chart', chartType: 'bar', title: 'Power', seriesBind: 'nearby', valueKey: 'power' },
      ],
    },
  });
  assert.equal(ok.valid, true, JSON.stringify(ok.errors));

  const bad = validateDeclarativePanelDefinition({
    schemaVersion: 1,
    id: 'bad-widget',
    title: 'Bad',
    root: { type: 'html', content: '<img src=x onerror=alert(1)>' },
  });
  assert.equal(bad.valid, false);
});

test('parsePluginPanelId validates plugin:<pluginId>:<panelSlug> and rejects built-in panel IDs', () => {
  assert.deepEqual(parsePluginPanelId('plugin:power-glance:summary'), {
    pluginId: 'power-glance',
    panelSlug: 'summary',
  });
  for (const builtinId of ALL_PANEL_IDS) {
    assert.equal(isValidPluginPanelId(builtinId), false);
    assert.equal(parsePluginPanelId(builtinId), null);
  }
});

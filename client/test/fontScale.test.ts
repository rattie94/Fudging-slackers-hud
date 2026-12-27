import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_GLOBAL_PREFS,
  DEFAULT_PANEL_THEME,
  HUD_FONT_SCALE,
  fontZoomStyle,
  resolveFontScale,
} from '../src/utils/panelTheme.ts';

test('Phase 6N.4: global font size defaults to normal (1) and maps all 4 levels', () => {
  assert.equal(DEFAULT_GLOBAL_PREFS.fontSize, 'normal');
  assert.equal(DEFAULT_PANEL_THEME.fontSize, 'inherit');
  assert.equal(HUD_FONT_SCALE.small, 0.9);
  assert.equal(HUD_FONT_SCALE.normal, 1);
  assert.equal(HUD_FONT_SCALE.large, 1.12);
  assert.equal(HUD_FONT_SCALE.xlarge, 1.24);
  assert.equal(resolveFontScale(undefined, undefined), 1);
  assert.equal(fontZoomStyle(1), undefined);
  assert.deepEqual(fontZoomStyle(1.12), { zoom: 1.12 });
});

test('Phase 6N.4: per-window font size override takes precedence and inherit resets to global', () => {
  // Inherit follows global
  assert.equal(resolveFontScale('small', 'inherit'), 0.9);
  assert.equal(resolveFontScale('large', 'inherit'), 1.12);
  assert.equal(resolveFontScale('xlarge', 'inherit'), 1.24);

  // Explicit window override beats global
  assert.equal(resolveFontScale('large', 'small'), 0.9);
  assert.equal(resolveFontScale('small', 'xlarge'), 1.24);
  assert.equal(resolveFontScale('xlarge', 'normal'), 1);

  // Resetting back to inherit restores global
  assert.equal(resolveFontScale('large', 'inherit'), 1.12);
});

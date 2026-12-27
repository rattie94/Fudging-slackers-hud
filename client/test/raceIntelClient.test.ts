import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  confidenceBadgeClasses,
  exportRaceSession,
  fetchLiveRaceIntel,
  fetchRaceSessions,
  formatRaceModeLabel,
  formatSessionTypeLabel,
  updateRaceIntelPreferences,
} from '../src/utils/raceIntelClient.ts';
import {
  canInitiateWindowDragFromTarget,
  ToolbarAutoHideController,
} from '../src/utils/raceOverviewUx.ts';

test('Phase 6B raceIntelClient helpers: modes, sessions, preferences, OBS 403, and exports', async () => {
  assert.equal(formatRaceModeLabel('scratch_crit'), 'Scratch / Crit');
  assert.equal(formatSessionTypeLabel('chase_race'), 'Chase Race');
  assert.match(confidenceBadgeClasses('HIGH'), /#ff1f8e/);
  assert.match(confidenceBadgeClasses('INSUFFICIENT'), /zinc/);

  const liveRes = await fetchLiveRaceIntel('http://localhost:1080', async (url) => {
    assert.match(url, /\/api\/race-intel\/live$/);
    return new Response(JSON.stringify({ activeMode: 'chase', suggestedMode: 'chase' }), {
      status: 200,
    });
  });
  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.data?.activeMode, 'chase');

  const sessRes = await fetchRaceSessions('http://localhost:1080', 10, async () =>
    new Response(JSON.stringify({ sessions: [{ id: 'sess_1' }] }), { status: 200 })
  );
  assert.equal(sessRes.ok, true);
  assert.equal(sessRes.sessions.length, 1);

  const obsPref = await updateRaceIntelPreferences(
    'http://localhost:1080',
    { raceMode: 'ttt' },
    async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 })
  );
  assert.equal(obsPref.ok, false);
  assert.match(obsPref.errorMessage || '', /OBS/);

  const expJson = await exportRaceSession('http://localhost:1080', 'sess_1', 'json', async () =>
    new Response('{"exportSchemaVersion":1}', { status: 200 })
  );
  assert.equal(expJson.ok, true);
  assert.equal(expJson.fileName, 'sess_1.json');

  const expErr = await exportRaceSession('http://localhost:1080', 'sess_missing', 'csv', async () =>
    new Response(JSON.stringify({ error: 'Session not found' }), { status: 404 })
  );
  assert.equal(expErr.ok, false);
  assert.match(expErr.errorMessage || '', /Session not found/);
});

test('Phase 6B RaceOverviewWindow & panelRegistry preserve existing chase panels and register raceoverview', () => {
  const registrySrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../../shared/panelRegistry.ts'),
    'utf8'
  );
  assert.match(registrySrc, /id:\s*'chasecards'/);
  assert.match(registrySrc, /id:\s*'chasehud'/);
  assert.match(registrySrc, /id:\s*'raceoverview'/);

  const windowSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/RaceOverviewWindow.tsx'),
    'utf8'
  );
  assert.match(windowSrc, /race-overview-window/);
  assert.match(windowSrc, /Group Ladder/);
  assert.match(windowSrc, /Measured Gap/);
  assert.match(windowSrc, /Catch Prediction \(Calculated\)/);
  assert.match(windowSrc, /Out of nearby telemetry range/);
  assert.match(windowSrc, /#ff1f8e/);
  assert.match(windowSrc, /#f97316/);
  assert.match(windowSrc, /useWindowDrag\(standaloneWindow && isElectron, false\)/);
  assert.match(windowSrc, /ToolbarAutoHideController/);
  assert.match(windowSrc, /race-overview-toolbar/);
  assert.match(windowSrc, /race-overview-settings-btn/);
  assert.equal(windowSrc.includes('Palette'), false, 'Duplicate Palette control should be removed');
  assert.match(windowSrc, /CornerResizeGrip/);
  assert.match(windowSrc, /usePanelTheme\('raceoverview'/);
  assert.match(windowSrc, /PanelAppearanceBar/);
});

test('Phase 6B.2 drag-anywhere, resize grip exclusion, toolbar auto-hide, and right-click reveal', async () => {
  // 1. Dragging from multiple non-interactive areas allowed
  const cardTarget = { closest: () => null };
  const headerAreaTarget = { closest: () => null };
  assert.equal(canInitiateWindowDragFromTarget(cardTarget, 0), true);
  assert.equal(canInitiateWindowDragFromTarget(headerAreaTarget, 0), true);

  // 2. Interactive controls & resize grip do not initiate drag; right-click does not initiate drag
  const interactiveButton = { closest: (sel: string) => (sel.includes('button') ? {} : null) };
  const resizeGrip = { closest: (sel: string) => (sel.includes('data-resize-grip') ? {} : null) };
  assert.equal(canInitiateWindowDragFromTarget(interactiveButton, 0), false);
  assert.equal(canInitiateWindowDragFromTarget(resizeGrip, 0), false);
  assert.equal(canInitiateWindowDragFromTarget(cardTarget, 2), false);

  // 3. Toolbar auto-hide after inactivity, stays visible during active interaction, right-click reveals & suppresses context menu
  const transitions: boolean[] = [];
  const ctrl = new ToolbarAutoHideController({
    hideDelayMs: 60,
    onVisibilityChange: (v) => transitions.push(v),
  });
  assert.equal(ctrl.isVisible(), true);

  // Active interaction keeps toolbar visible past delay
  ctrl.setInteracting(true);
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(ctrl.isVisible(), true);

  // Ending interaction lets it auto-hide
  ctrl.setInteracting(false);
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(ctrl.isVisible(), false);

  // Right-click reveals toolbar and suppresses default context menu
  let prevented = false;
  let stopped = false;
  ctrl.handleRightClick({
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {
      stopped = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(ctrl.isVisible(), true);
  assert.deepEqual(transitions, [false, true]);
  ctrl.destroy();
});

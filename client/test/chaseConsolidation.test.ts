import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCatchPowerTarget, computeChaseTimingView, formatPenLeaderHeading } from '../src/utils/chaseMetrics.ts';
import { PANEL_REGISTRY } from '../../shared/panelRegistry.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RACE_OVERVIEW_SRC = fs.readFileSync(
  path.resolve(__dirname, '../src/components/RaceOverviewWindow.tsx'),
  'utf8'
);

function makeTelemetry(overrides = {}) {
  const base = {
    timestamp: 100000,
    source: 'zwift-udp',
    connected: true,
    sourceLabel: 'Zwift UDP',
    live: true,
    paused: false,
    config: {
      targetPen: 'PEN D',
      chaserPen: 'PEN C',
      courseKm: 24.5,
      gapSec: 45,
      elapsedSec: 320,
      speedKmh: 40.0,
      powerW: 260,
      riderWeightKg: 75,
      paused: false,
      targetStartIso: null,
      chaserStartIso: null,
    },
    derived: {
      racePhase: 'ACTIVE_CHASE',
      targetCountdownSec: null,
      chaserCountdownSec: null,
      chaserElapsedSec: 260,
      gapStatus: 'CLOSING',
      gapDistanceM: 480,
      netTimeSec: -15,
      liveGapSource: 'road',
      targetSpeedKmh: 36.0,
      timeToCatchSec: 405,
      distanceToCatchKm: 4.5,
      powerNeededW: 280,
      powerDeltaW: 20,
      powerNeededWkg: 3.73,
      atTheLineStatus: 'CAUGHT',
      atTheLineGapSec: 0,
      kmToSpare: 18.2,
      catchPredicted: true,
      progressPct: 55,
    },
    timingRows: [],
    watching: {
      id: 1518280,
      fullName: 'Test Chaser',
      weightKg: 75,
      pen: 'C',
      state: {
        power: 260,
        speed: 40.0,
        heartrate: 162,
        cadence: 90,
        draft: 0,
        distanceKm: 6.3,
        elapsedSec: 260,
        grade: 0,
      },
    },
    nearby: [],
    route: {
      worldName: 'Watopia',
      routeName: 'Tempus Fugit',
      totalKm: 24.5,
      riddenKm: 6.3,
      remainingKm: 18.2,
      gradePct: 0,
    },
    roster: [
      { id: 101, name: 'Target Leader', pen: 'D' },
      { id: 1518280, name: 'Test Chaser', pen: 'C' },
    ],
    matchup: {
      mode: 'Pen vs Pen',
      targetRiderId: 101,
      chaserRiderId: 1518280,
      deficitSec: 60,
    },
  };
  return {
    ...base,
    ...overrides,
    config: { ...base.config, ...(overrides.config || {}) },
    derived: { ...base.derived, ...(overrides.derived || {}) },
    watching: {
      ...base.watching,
      ...(overrides.watching || {}),
      state: { ...base.watching.state, ...((overrides.watching && overrides.watching.state) || {}) },
    },
    matchup: { ...base.matchup, ...(overrides.matchup || {}) },
  };
}

test('computeChaseTimingView handles PRE_TARGET, TARGET_OUT_CHASER_WAITING, and ACTIVE_CHASE phases', () => {
  // PRE_TARGET
  const pre = computeChaseTimingView(
    makeTelemetry({
      derived: {
        racePhase: 'PRE_TARGET',
        targetCountdownSec: 120,
        chaserCountdownSec: 180,
        netTimeSec: -60,
      },
    })
  );
  assert.equal(pre.chaseTimerTitle, 'CHASER ROLLOUT');
  assert.equal(pre.chaseTimerDisplay, '-3m 00s');
  assert.equal(pre.raceTimerDisplay, '-2m 00s');
  assert.equal(pre.netTimeDisplay, '--');
  assert.equal(pre.gapDisplay, '+1m 00s');

  // TARGET_OUT_CHASER_WAITING
  const waiting = computeChaseTimingView(
    makeTelemetry({
      derived: {
        racePhase: 'TARGET_OUT_CHASER_WAITING',
        chaserCountdownSec: 42,
        netTimeSec: 0,
      },
    })
  );
  assert.equal(waiting.chaseTimerTitle, 'CHASER ROLLOUT');
  assert.equal(waiting.chaseTimerDisplay, '0m 42s');
  assert.equal(waiting.netTimeDisplay, '0m 00s');

  // ACTIVE_CHASE
  const active = computeChaseTimingView(makeTelemetry());
  assert.equal(active.chaseTimerTitle, 'CHASE TIMER');
  assert.equal(active.chaseTimerDisplay, '4m 20s');
  assert.equal(active.raceTimerDisplay, '5m 20s');
  assert.equal(active.netTimeDisplay, '-0m 15s');
  assert.equal(active.gapDisplay, '+0m 45s');
});

test('computeCatchPowerTarget computes watts, W/kg, and ON PACE vs PUSH +W advice', () => {
  // High gap -> needs PUSH +W
  const push = computeCatchPowerTarget(
    makeTelemetry({
      config: { courseKm: 15, gapSec: 120, speedKmh: 36, powerW: 230 },
      derived: { targetSpeedKmh: 36 },
    })
  );
  assert.ok(push.watts > 230);
  assert.ok(push.wkg !== null);
  assert.match(push.adviceLabel, /^PUSH \+\d+W$/);
  assert.equal(push.onPace, false);

  // Small gap & strong current speed -> ON PACE (-W)
  const onPace = computeCatchPowerTarget(
    makeTelemetry({
      config: { courseKm: 25, gapSec: 5, speedKmh: 42, powerW: 310 },
      derived: { targetSpeedKmh: 36 },
    })
  );
  assert.equal(onPace.onPace, true);
  assert.match(onPace.adviceLabel, /^ON PACE \(-\d+W\)$/);
});

test('RaceOverviewWindow integrates pop-out, pause/reset, VS swap, Chase Setup, event browser, course lock, catch distance, pen leaders, and host-only gating', () => {
  assert.match(RACE_OVERVIEW_SRC, /data-testid="active-event-banner"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="active-event-empty"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="open-chase-popout-btn"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="chase-pause-btn"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="vs-swap-btn"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="chase-setup-toggle"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="chase-setup-panel"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="browse-events-btn"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid=\{`course-preset-\$\{km\}`\}/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="course-unlock-btn"/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid=\{`catch-preset-\$\{km\}`\}/);
  assert.match(RACE_OVERVIEW_SRC, /data-testid="race-overview-pen-leaders"/);
  assert.match(RACE_OVERVIEW_SRC, /!isObsMode && onSendAction/);
  assert.match(RACE_OVERVIEW_SRC, /!isObsMode && onUpdateMatchup/);
  assert.match(RACE_OVERVIEW_SRC, /\/api\/zwift\/events/);
  assert.match(RACE_OVERVIEW_SRC, /\/api\/zwift\/select-event/);
  assert.match(RACE_OVERVIEW_SRC, /\/api\/roster\/import-event/);
  assert.match(RACE_OVERVIEW_SRC, /\/api\/chase\/pen-leader/);
});

test('computeCatchPowerTarget respects configurable catchMarginKm (Finish, 1km, 2km, 5km)', () => {
  const finish = computeCatchPowerTarget(makeTelemetry({ config: { courseKm: 20, gapSec: 60, catchMarginKm: 0 } }));
  assert.equal(finish.catchLabel, 'CATCH @ FINISH');

  const fiveKm = computeCatchPowerTarget(makeTelemetry({ config: { courseKm: 20, gapSec: 60, catchMarginKm: 5 } }));
  assert.equal(fiveKm.catchLabel, 'CATCH @ -5KM');
  assert.ok(fiveKm.watts >= finish.watts);
});

test('formatPenLeaderHeading formats Cat D/C leader headings, Unavailable, and fallback', () => {
  const tel = makeTelemetry({
    penLeaders: [
      { pen: 'D', role: 'target', riderId: 101, riderName: 'AJ Smith', selectionMode: 'auto', powerW: 210, wkg: 3.1, speedKmh: 36, distanceM: 5000, status: 'Riding', gapToTargetSec: 0 },
      { pen: 'C', role: 'chaser', riderId: 202, riderName: 'Stefan K', selectionMode: 'manual', powerW: 275, wkg: 3.8, speedKmh: 40, distanceM: 4500, status: 'Riding', gapToTargetSec: 45 },
    ],
  });
  assert.equal(formatPenLeaderHeading(tel, 'PEN D', 'CHASE GAP'), 'D GROUP — AJ');
  assert.equal(formatPenLeaderHeading(tel, 'PEN C', 'CHASER ROLLOUT'), 'C GROUP — STEFAN');

  const unavail = makeTelemetry({
    penLeaders: [
      { pen: 'D', role: 'target', riderId: 999, riderName: 'Unavailable (#999)', selectionMode: 'manual', powerW: null, wkg: null, speedKmh: null, distanceM: null, status: 'Unavailable', gapToTargetSec: 0 },
      { pen: 'C', role: 'chaser', riderId: null, riderName: 'Pen C (No riders)', selectionMode: 'auto', powerW: null, wkg: null, speedKmh: null, distanceM: null, status: 'Ready', gapToTargetSec: 45 },
    ],
  });
  assert.equal(formatPenLeaderHeading(unavail, 'PEN D', 'CHASE GAP'), 'D GROUP — UNAVAILABLE');
  assert.equal(formatPenLeaderHeading(unavail, 'PEN C', 'CHASER ROLLOUT'), 'CHASER ROLLOUT');
});

test('Strict retirement rule: chasecards, chasehud, and vs remain registered and visible', () => {
  for (const id of ['chasecards', 'chasehud', 'vs', 'raceoverview']) {
    const entry = PANEL_REGISTRY.find((p) => p.id === id);
    assert.ok(entry, `Expected ${id} in PANEL_REGISTRY`);
    assert.equal(entry.includeInCatalog, true, `Expected ${id} to remain in catalog`);
  }
});

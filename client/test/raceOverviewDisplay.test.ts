import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  FEATURE_CATEGORIES,
  FEATURE_DEFINITIONS,
  FEATURE_DEFINITION_MAP,
  RACE_OVERVIEW_DISPLAY_STORAGE_KEY,
  RACE_OVERVIEW_DISPLAY_VERSION,
  applyDisplayPreset,
  clampPopupDurationSec,
  createDefaultDisplayConfig,
  getFeaturePopupDurationMs,
  isFeaturePopupConfigured,
  isFeatureRendered,
  loadRaceOverviewDisplayConfig,
  migrateRaceOverviewDisplayConfig,
  saveRaceOverviewDisplayConfig,
  shouldRenderFormatEventsSection,
} from '../src/utils/raceOverviewDisplay.ts';

function withMockStorage(fn: () => void) {
  const store = new Map<string, string>();
  const prev = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  try {
    fn();
  } finally {
    if (prev === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = prev;
    }
  }
}

test('Phase 6N.1: all 6 categories and approved default modes match specification', () => {
  assert.equal(FEATURE_CATEGORIES.length, 6);
  const cfg = createDefaultDisplayConfig();
  assert.equal(cfg.version, RACE_OVERVIEW_DISPLAY_VERSION);

  const expectedDefaults: Record<string, string> = {
    sessionTypeBadge: 'ALWAYS_SHOW',
    watchingSummary: 'HIDDEN',
    routeSummary: 'HIDDEN',
    eventBanner: 'ALWAYS_SHOW',
    eventStatus: 'POPUP',
    chaseTimingSection: 'ALWAYS_SHOW',
    chaseGap: 'BOTH',
    chaseTimer: 'ALWAYS_SHOW',
    distanceGap: 'ALWAYS_SHOW',
    catchTarget: 'ALWAYS_SHOW',
    catchPowerTarget: 'ALWAYS_SHOW',
    penLeaders: 'HIDDEN',
    catchIntelSection: 'ALWAYS_SHOW',
    measuredGap: 'ALWAYS_SHOW',
    closingRate: 'ALWAYS_SHOW',
    catchPrediction: 'BOTH',
    catchConfidence: 'ALWAYS_SHOW',
    groupLadder: 'ALWAYS_SHOW',
    groupsAhead: 'ALWAYS_SHOW',
    groupsBehind: 'ALWAYS_SHOW',
    yourPack: 'ALWAYS_SHOW',
    bridgingRiders: 'POPUP',
    droppingRiders: 'POPUP',
    groupFormation: 'POPUP',
    groupDropped: 'POPUP',
    breakawayDetection: 'POPUP',
    strongestCompetitor: 'BOTH',
    competitorThreatChanges: 'POPUP',
    riderAttacks: 'POPUP',
    headToHeadMatchup: 'ALWAYS_SHOW',
    pinnedRiderCompare: 'ALWAYS_SHOW',
    formatSpecificIntel: 'ALWAYS_SHOW',
    sprintInfo: 'HIDDEN',
    komInfo: 'HIDDEN',
    tttTacticalInfo: 'BOTH',
    eventRoster: 'HIDDEN',
    riderProfiles: 'HIDDEN',
    sessionHistory: 'ALWAYS_SHOW',
    liveGhostInfo: 'ALWAYS_SHOW',
    segmentPbCelebration: 'BOTH',
  };

  for (const [id, mode] of Object.entries(expectedDefaults)) {
    assert.equal(cfg.features[id]?.mode, mode, `unexpected default mode for ${id}`);
  }
  assert.equal(Object.keys(expectedDefaults).length, FEATURE_DEFINITIONS.length);
});

test('Phase 6N.1: 4 display modes, popup duration clamping, and persistence migration', () => {
  assert.equal(clampPopupDurationSec(1), 2);
  assert.equal(clampPopupDurationSec(99), 30);
  assert.equal(clampPopupDurationSec(12), 12);

  withMockStorage(() => {
    // Missing or malformed storage falls back safely
    assert.equal(loadRaceOverviewDisplayConfig().version, 1);
    localStorage.setItem(RACE_OVERVIEW_DISPLAY_STORAGE_KEY, '{broken-json');
    assert.equal(loadRaceOverviewDisplayConfig().version, 1);

    // Outdated/partial config migrates safely without losing valid overrides
    const migrated = migrateRaceOverviewDisplayConfig({
      version: 0,
      layoutMode: 'compact',
      sectionCollapsed: { groups: true },
      sectionOrder: ['groups', 'chase'],
      features: {
        chaseGap: { mode: 'POPUP', popupDurationSec: 45, notifyEnabled: false },
        watchingSummary: { mode: 'ALWAYS_SHOW' },
        // Non-trigger feature retains saved POPUP/BOTH preference without enabling popup emission
        chaseTimer: { mode: 'POPUP', popupDurationSec: 5, notifyEnabled: true },
        distanceGap: { mode: 'BOTH', popupDurationSec: 8, notifyEnabled: true },
        closingRate: { mode: 'INVALID_MODE' as unknown as 'ALWAYS_SHOW' },
      },
    });
    assert.equal(migrated.layoutMode, 'compact');
    assert.equal(migrated.sectionCollapsed.groups, true);
    assert.equal(migrated.sectionOrder[0], 'groups');
    assert.equal(migrated.sectionOrder.length, 6);
    assert.equal(migrated.features.chaseGap.mode, 'POPUP');
    assert.equal(migrated.features.chaseGap.popupDurationSec, 30);
    assert.equal(migrated.features.chaseGap.notifyEnabled, false);
    assert.equal(isFeatureRendered(migrated, 'chaseGap'), false);
    assert.equal(isFeaturePopupConfigured(migrated, 'chaseGap'), false);
    assert.equal(isFeatureRendered(migrated, 'watchingSummary'), true);
    // Unsupported POPUP/BOTH retained on migration, never rendered artificially as popup
    assert.equal(migrated.features.chaseTimer.mode, 'POPUP');
    assert.equal(isFeatureRendered(migrated, 'chaseTimer'), false);
    assert.equal(isFeaturePopupConfigured(migrated, 'chaseTimer'), false);
    assert.equal(migrated.features.distanceGap.mode, 'BOTH');
    assert.equal(isFeatureRendered(migrated, 'distanceGap'), true);
    assert.equal(isFeaturePopupConfigured(migrated, 'distanceGap'), false);
    // Invalid mode falls back to defaultMode
    assert.equal(migrated.features.closingRate.mode, 'ALWAYS_SHOW');

    // Supported feature with POPUP/BOTH + notifyEnabled=true configures popup normally
    migrated.features.chaseGap.notifyEnabled = true;
    assert.equal(isFeaturePopupConfigured(migrated, 'chaseGap'), true);

    // UI keeps unsupported POPUP/BOTH disabled with explanation
    const settingsSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/components/RaceOverviewDisplaySettings.tsx'),
      'utf8'
    );
    assert.match(settingsSrc, /No event popup trigger for this item/);

    // Round-trip save/load
    saveRaceOverviewDisplayConfig(migrated);
    const reloaded = loadRaceOverviewDisplayConfig();
    assert.deepEqual(reloaded, migrated);
  });
});

test('Phase 6N.1: presets populate individual modes and allow subsequent manual overrides', () => {
  const base = createDefaultDisplayConfig();
  const quiet = applyDisplayPreset(base, 'quiet');
  assert.equal(quiet.features.chaseGap.mode, 'ALWAYS_SHOW');
  assert.equal(quiet.features.strongestCompetitor.mode, 'POPUP');
  assert.equal(quiet.features.groupLadder.mode, 'HIDDEN');

  // Manual override after preset works independently
  quiet.features.groupLadder.mode = 'ALWAYS_SHOW';
  assert.equal(isFeatureRendered(quiet, 'groupLadder'), true);

  const full = applyDisplayPreset(quiet, 'full');
  assert.equal(full.features.strongestCompetitor.mode, 'BOTH');
  assert.equal(full.features.watchingSummary.mode, 'ALWAYS_SHOW');
  assert.equal(FEATURE_DEFINITION_MAP.riderAttacks.hasPopupTrigger, true);
});

test('Phase 6N.1: RaceOverviewWindow moves nav into auto-hide toolbar with single Settings button', () => {
  const src = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/components/RaceOverviewWindow.tsx'),
    'utf8'
  );
  const settingsBtnMatches = src.match(/race-overview-settings-btn/g) ?? [];
  assert.equal(settingsBtnMatches.length, 1, 'expected exactly one Settings button');
  assert.match(src, /data-testid="race-overview-nav"/);
  assert.match(src, /RaceOverviewDisplaySettings/);
  assert.match(src, /minWidth=\{340\}/);
  // Phase 6N.2 Route & Rider integration checks
  assert.match(src, /useGlobalHudPrefs/);
  assert.match(src, /buildActiveGhostDisplay/);
  assert.match(src, /buildCompletedSegmentViewModel/);
  assert.match(src, /shouldTriggerPbCelebration/);
  assert.match(src, /\/api\/chase\/banner-alert/);
  assert.match(src, /next-segment-card/);
  assert.match(src, /live-ghost-card/);
  assert.match(src, /completed-segment-pb-card/);
  assert.doesNotMatch(src, /4500/);
  assert.match(src, /getFeaturePopupDurationMs\(displayConfig,\s*'segmentPbCelebration'\)/);
});

test('Phase 6N.2.1: getFeaturePopupDurationMs reads segmentPbCelebration.popupDurationSec consistently', () => {
  const cfg = createDefaultDisplayConfig();
  assert.equal(getFeaturePopupDurationMs(cfg, 'segmentPbCelebration'), 5000);
  cfg.features.segmentPbCelebration.popupDurationSec = 9;
  assert.equal(getFeaturePopupDurationMs(cfg, 'segmentPbCelebration'), 9000);
  cfg.features.segmentPbCelebration.popupDurationSec = 2;
  assert.equal(getFeaturePopupDurationMs(cfg, 'segmentPbCelebration'), 2000);
});

test('Phase 6N.2.3: shouldRenderFormatEventsSection hides empty state and shows partial/full states', () => {
  // Empty: no format card, no next segment, no active ghost, no PB, no roster
  assert.equal(
    shouldRenderFormatEventsSection({
      hasFormatCard: false,
      hasNextSegmentCard: false,
      hasLiveGhostCard: false,
      hasPbCard: false,
      hasRosterCard: false,
    }),
    false
  );

  // Partial: only next segment OR only live ghost OR only PB OR only format card OR only roster
  for (const key of [
    'hasFormatCard',
    'hasNextSegmentCard',
    'hasLiveGhostCard',
    'hasPbCard',
    'hasRosterCard',
  ] as const) {
    assert.equal(
      shouldRenderFormatEventsSection({
        hasFormatCard: false,
        hasNextSegmentCard: false,
        hasLiveGhostCard: false,
        hasPbCard: false,
        hasRosterCard: false,
        [key]: true,
      }),
      true
    );
  }

  // Full: all populated
  assert.equal(
    shouldRenderFormatEventsSection({
      hasFormatCard: true,
      hasNextSegmentCard: true,
      hasLiveGhostCard: true,
      hasPbCard: true,
      hasRosterCard: true,
    }),
    true
  );
});

test('Phase 6N.3: resolveFontScale handles global font size and per-window override', async () => {
  const { resolveFontScale } = await import('../src/utils/panelTheme.ts');
  assert.equal(resolveFontScale('normal', 'inherit'), 1);
  assert.equal(resolveFontScale('small', 'inherit'), 0.9);
  assert.equal(resolveFontScale('large', 'inherit'), 1.12);
  assert.equal(resolveFontScale('xlarge', 'inherit'), 1.24);
  assert.equal(resolveFontScale('small', 'xlarge'), 1.24);
  assert.equal(resolveFontScale('xlarge', 'normal'), 1);
});

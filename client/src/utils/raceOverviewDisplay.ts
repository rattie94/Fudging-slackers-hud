export type DisplayMode = 'ALWAYS_SHOW' | 'POPUP' | 'BOTH' | 'HIDDEN';

export type FeatureCategoryId =
  | 'summary'
  | 'chase'
  | 'catch_intel'
  | 'groups'
  | 'competitors'
  | 'format_events';

export type OverviewSectionId =
  | 'summary'
  | 'chase'
  | 'catch_intel'
  | 'groups'
  | 'competitors'
  | 'format_events';

export type OverviewLayoutMode = 'auto' | 'compact' | 'expanded';
export type DisplayPresetId = 'quiet' | 'balanced' | 'full';

export interface FeatureDisplayPreference {
  mode: DisplayMode;
  popupDurationSec: number;
  notifyEnabled: boolean;
}

export interface FeatureDefinition {
  id: string;
  category: FeatureCategoryId;
  sectionId: OverviewSectionId;
  name: string;
  description: string;
  defaultMode: DisplayMode;
  hasPopupTrigger: boolean;
  defaultDurationSec: number;
  defaultNotifyEnabled: boolean;
  note?: string;
}

export interface RaceOverviewDisplayConfig {
  version: 1;
  layoutMode: OverviewLayoutMode;
  sectionOrder: OverviewSectionId[];
  sectionCollapsed: Record<OverviewSectionId, boolean>;
  autoHideEmptyEventBanner: boolean;
  features: Record<string, FeatureDisplayPreference>;
}

export const RACE_OVERVIEW_DISPLAY_STORAGE_KEY = 'fs_race_overview_display_v1';
export const RACE_OVERVIEW_DISPLAY_VERSION = 1;
export const MIN_POPUP_DURATION_SEC = 2;
export const MAX_POPUP_DURATION_SEC = 30;

export const FEATURE_CATEGORIES: Array<{
  id: FeatureCategoryId;
  title: string;
  shortTitle: string;
  description: string;
}> = [
  {
    id: 'summary',
    title: 'A — Summary & Context',
    shortTitle: 'Summary',
    description: 'Session badge, rider/route summaries, active event banner, and phase status.',
  },
  {
    id: 'chase',
    title: 'B — Chase Timing',
    shortTitle: 'Chase Timing',
    description: 'Chase gap, timers, distance gap, catch target, required power, and pen leaders.',
  },
  {
    id: 'catch_intel',
    title: 'C — Catch Intelligence',
    shortTitle: 'Catch Intel',
    description: 'Measured gap, closing rate, calculated catch ETA, and confidence.',
  },
  {
    id: 'groups',
    title: 'D — Group Intelligence',
    shortTitle: 'Group Intel',
    description: 'Group ladder, pack splits, bridging/dropping riders, and breakaway detection.',
  },
  {
    id: 'competitors',
    title: 'E — Competitors',
    shortTitle: 'Competitors',
    description: 'Strongest competitor, approaching threats, attacks, and rider comparison.',
  },
  {
    id: 'format_events',
    title: 'F — Format, Events & Roster',
    shortTitle: 'Format & Roster',
    description: 'Format-specific race cards, segments, TTT intel, roster, profiles, and history.',
  },
];

export const DEFAULT_SECTION_ORDER: OverviewSectionId[] = [
  'summary',
  'chase',
  'catch_intel',
  'groups',
  'competitors',
  'format_events',
];

export const FEATURE_DEFINITIONS: FeatureDefinition[] = [
  // A — Summary & Context
  {
    id: 'sessionTypeBadge',
    category: 'summary',
    sectionId: 'summary',
    name: 'Session Type Badge',
    description: 'Displays active session or race mode badge in the toolbar.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'watchingSummary',
    category: 'summary',
    sectionId: 'summary',
    name: 'Watching Summary',
    description: 'Measured power, W/kg, HR, speed, and nearby count for the watched rider.',
    defaultMode: 'HIDDEN',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'routeSummary',
    category: 'summary',
    sectionId: 'summary',
    name: 'Route Summary',
    description: 'World, route name, progress percentage, and next segment summary.',
    defaultMode: 'HIDDEN',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'eventBanner',
    category: 'summary',
    sectionId: 'summary',
    name: 'Event Banner',
    description: 'Active Zwift event details, format, confidence, start time, and pen.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
    note: 'Auto-hides when no Zwift event is selected.',
  },
  {
    id: 'eventStatus',
    category: 'summary',
    sectionId: 'summary',
    name: 'Event Status',
    description: 'Race phase status transitions (Pre-Target, Racing, Caught, Finished).',
    defaultMode: 'POPUP',
    hasPopupTrigger: true,
    defaultDurationSec: 6,
    defaultNotifyEnabled: true,
  },

  // B — Chase Timing
  {
    id: 'chaseTimingSection',
    category: 'chase',
    sectionId: 'chase',
    name: 'Chase Timing Section',
    description: 'Master container for Chase Timing & Target controls.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'chaseGap',
    category: 'chase',
    sectionId: 'chase',
    name: 'Chase Gap',
    description: 'Live chase gap time and net delta against target.',
    defaultMode: 'BOTH',
    hasPopupTrigger: true,
    defaultDurationSec: 6,
    defaultNotifyEnabled: true,
  },
  {
    id: 'chaseTimer',
    category: 'chase',
    sectionId: 'chase',
    name: 'Chase Timer',
    description: 'Target/chaser countdown and elapsed race timer.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'distanceGap',
    category: 'chase',
    sectionId: 'chase',
    name: 'Distance Gap',
    description: 'Distance gap to target, course lock state, and remaining km.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'catchTarget',
    category: 'chase',
    sectionId: 'chase',
    name: 'Catch Target',
    description: 'Configured catch distance marker before finish.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'catchPowerTarget',
    category: 'chase',
    sectionId: 'chase',
    name: 'Catch Power Target',
    description: 'Required watts, W/kg, and ON PACE / PUSH +W guidance.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'penLeaders',
    category: 'chase',
    sectionId: 'chase',
    name: 'Pen Leaders',
    description: 'Designated Target and Chaser pen leader cards and selectors.',
    defaultMode: 'HIDDEN',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },

  // C — Catch Intelligence
  {
    id: 'catchIntelSection',
    category: 'catch_intel',
    sectionId: 'catch_intel',
    name: 'Catch Intel Section',
    description: 'Master container for Measured Gap & Catch Prediction.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'measuredGap',
    category: 'catch_intel',
    sectionId: 'catch_intel',
    name: 'Measured Gap',
    description: 'Measured gap in seconds and CLOSING / OPENING / HOLDING state.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'closingRate',
    category: 'catch_intel',
    sectionId: 'catch_intel',
    name: 'Closing Rate',
    description: 'Rate of gap change in seconds per kilometre.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'catchPrediction',
    category: 'catch_intel',
    sectionId: 'catch_intel',
    name: 'Catch Prediction',
    description: 'Calculated ETA, distance to catch, and projected line gap.',
    defaultMode: 'BOTH',
    hasPopupTrigger: true,
    defaultDurationSec: 10,
    defaultNotifyEnabled: true,
  },
  {
    id: 'catchConfidence',
    category: 'catch_intel',
    sectionId: 'catch_intel',
    name: 'Catch Confidence',
    description: 'Confidence badge (HIGH / MEDIUM / LOW / INSUFFICIENT) and reason.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },

  // D — Group Intelligence
  {
    id: 'groupLadder',
    category: 'groups',
    sectionId: 'groups',
    name: 'Group Ladder',
    description: 'Master Group Ladder showing detected packs around you.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'groupsAhead',
    category: 'groups',
    sectionId: 'groups',
    name: 'Groups Ahead',
    description: 'Rows for packs ahead with size, speed, W/kg, and gap.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'groupsBehind',
    category: 'groups',
    sectionId: 'groups',
    name: 'Groups Behind',
    description: 'Rows for chasing packs behind with size, speed, W/kg, and gap.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'yourPack',
    category: 'groups',
    sectionId: 'groups',
    name: 'Your Pack',
    description: 'Highlighted row for the watched rider’s current pack.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
  },
  {
    id: 'bridgingRiders',
    category: 'groups',
    sectionId: 'groups',
    name: 'Bridging Riders',
    description: 'Riders actively bridging up to a group ahead.',
    defaultMode: 'POPUP',
    hasPopupTrigger: true,
    defaultDurationSec: 8,
    defaultNotifyEnabled: true,
  },
  {
    id: 'droppingRiders',
    category: 'groups',
    sectionId: 'groups',
    name: 'Dropping Riders',
    description: 'Riders losing contact and dropping off the pack.',
    defaultMode: 'POPUP',
    hasPopupTrigger: true,
    defaultDurationSec: 6,
    defaultNotifyEnabled: true,
  },
  {
    id: 'groupFormation',
    category: 'groups',
    sectionId: 'groups',
    name: 'Group Formation',
    description: 'New split or group forming ahead in the peloton.',
    defaultMode: 'POPUP',
    hasPopupTrigger: true,
    defaultDurationSec: 8,
    defaultNotifyEnabled: true,
  },
  {
    id: 'groupDropped',
    category: 'groups',
    sectionId: 'groups',
    name: 'Group Dropped',
    description: 'Chasing group falling back beyond gap threshold.',
    defaultMode: 'POPUP',
    hasPopupTrigger: true,
    defaultDurationSec: 6,
    defaultNotifyEnabled: true,
  },
  {
    id: 'breakawayDetection',
    category: 'groups',
    sectionId: 'groups',
    name: 'Breakaway Detection',
    description: 'Rider or small group pulling clear with sustained effort.',
    defaultMode: 'POPUP',
    hasPopupTrigger: true,
    defaultDurationSec: 8,
    defaultNotifyEnabled: true,
  },

  // E — Competitors
  {
    id: 'strongestCompetitor',
    category: 'competitors',
    sectionId: 'competitors',
    name: 'Strongest Competitor',
    description: 'Identifies strongest relevant competitor and highlights changes.',
    defaultMode: 'BOTH',
    hasPopupTrigger: true,
    defaultDurationSec: 8,
    defaultNotifyEnabled: true,
  },
  {
    id: 'competitorThreatChanges',
    category: 'competitors',
    sectionId: 'competitors',
    name: 'Dangerous Rider Approaching',
    description: 'Rival closing rapidly from behind above threat threshold.',
    defaultMode: 'POPUP',
    hasPopupTrigger: true,
    defaultDurationSec: 8,
    defaultNotifyEnabled: true,
  },
  {
    id: 'riderAttacks',
    category: 'competitors',
    sectionId: 'competitors',
    name: 'Rider Attacks',
    description: 'Nearby or watched rider surging above attack threshold.',
    defaultMode: 'POPUP',
    hasPopupTrigger: true,
    defaultDurationSec: 6,
    defaultNotifyEnabled: true,
  },
  {
    id: 'headToHeadMatchup',
    category: 'competitors',
    sectionId: 'competitors',
    name: 'Head-to-Head Matchup',
    description: 'Target vs Chaser VS bar and Swap control on the Compare tab.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
    note: 'Displayed on Compare tab.',
  },
  {
    id: 'pinnedRiderCompare',
    category: 'competitors',
    sectionId: 'competitors',
    name: 'Pinned Rider Comparison',
    description: 'Custom pinned Zwift rider telemetry list on the Compare tab.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
    note: 'Displayed on Compare tab.',
  },

  // F — Format, Events & Roster
  {
    id: 'formatSpecificIntel',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'Format-Specific Card',
    description: 'ITT, Scratch/Crit, Points/Sprint, Elimination, Hill Climb, or Ladder card.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
    note: 'Shown when an applicable race format is active.',
  },
  {
    id: 'sprintInfo',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'Sprint Info',
    description: 'Upcoming/active sprint segment and ghost/PB delta.',
    defaultMode: 'HIDDEN',
    hasPopupTrigger: true,
    defaultDurationSec: 8,
    defaultNotifyEnabled: false,
  },
  {
    id: 'komInfo',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'KOM Info',
    description: 'Upcoming/active climb segment, grade, and climbing total.',
    defaultMode: 'HIDDEN',
    hasPopupTrigger: true,
    defaultDurationSec: 8,
    defaultNotifyEnabled: false,
  },
  {
    id: 'tttTacticalInfo',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'TTT Tactical Info',
    description: 'Front rider, pull timer, blob spread, and TTT rotation alerts.',
    defaultMode: 'BOTH',
    hasPopupTrigger: true,
    defaultDurationSec: 8,
    defaultNotifyEnabled: true,
    note: 'Shown when in a TTT session.',
  },
  {
    id: 'eventRoster',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'Event Roster',
    description: 'Compact roster summary and quick access to pen entrants.',
    defaultMode: 'HIDDEN',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
    note: 'Always accessible on demand in Settings → Chase Setup.',
  },
  {
    id: 'riderProfiles',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'Rider Profiles',
    description: 'On-demand rider profile lookup (category, FTP, racing score).',
    defaultMode: 'HIDDEN',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
    note: 'Always accessible on demand in Settings → Chase Setup.',
  },
  {
    id: 'sessionHistory',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'Session History',
    description: 'Recorded session intelligence list and JSON/CSV export.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
    note: 'Displayed on History tab.',
  },
  {
    id: 'liveGhostInfo',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'Live Ghost PB Comparison',
    description: 'Live segment PB delta, progress, elapsed, PB at progress, and est finish.',
    defaultMode: 'ALWAYS_SHOW',
    hasPopupTrigger: false,
    defaultDurationSec: 6,
    defaultNotifyEnabled: false,
    note: 'Reuses shared ghostDisplay calculations.',
  },
  {
    id: 'segmentPbCelebration',
    category: 'format_events',
    sectionId: 'format_events',
    name: 'Completed Segment / New PB',
    description: 'Completed segment result, previous PB comparison, and New PB celebration.',
    defaultMode: 'BOTH',
    hasPopupTrigger: true,
    defaultDurationSec: 5,
    defaultNotifyEnabled: true,
    note: 'Configurable inline celebration + banner alert duration on New PB (5s default).',
  },
];

export const FEATURE_DEFINITION_MAP: Record<string, FeatureDefinition> = Object.fromEntries(
  FEATURE_DEFINITIONS.map((f) => [f.id, f])
);

const VALID_MODES = new Set<DisplayMode>(['ALWAYS_SHOW', 'POPUP', 'BOTH', 'HIDDEN']);

export function clampPopupDurationSec(val: unknown, fallback = 6): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MIN_POPUP_DURATION_SEC, Math.min(MAX_POPUP_DURATION_SEC, Math.round(n)));
}

export function createDefaultDisplayConfig(): RaceOverviewDisplayConfig {
  const features: Record<string, FeatureDisplayPreference> = {};
  for (const def of FEATURE_DEFINITIONS) {
    features[def.id] = {
      mode: def.defaultMode,
      popupDurationSec: def.defaultDurationSec,
      notifyEnabled: def.defaultNotifyEnabled,
    };
  }
  return {
    version: RACE_OVERVIEW_DISPLAY_VERSION,
    layoutMode: 'auto',
    sectionOrder: [...DEFAULT_SECTION_ORDER],
    sectionCollapsed: {
      summary: false,
      chase: false,
      catch_intel: false,
      groups: false,
      competitors: false,
      format_events: false,
    },
    autoHideEmptyEventBanner: true,
    features,
  };
}

export function migrateRaceOverviewDisplayConfig(raw: unknown): RaceOverviewDisplayConfig {
  const base = createDefaultDisplayConfig();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  if (obj.layoutMode === 'auto' || obj.layoutMode === 'compact' || obj.layoutMode === 'expanded') {
    base.layoutMode = obj.layoutMode;
  }

  if (typeof obj.autoHideEmptyEventBanner === 'boolean') {
    base.autoHideEmptyEventBanner = obj.autoHideEmptyEventBanner;
  }

  if (Array.isArray(obj.sectionOrder)) {
    const seen = new Set<OverviewSectionId>();
    const valid = obj.sectionOrder.filter(
      (id): id is OverviewSectionId =>
        typeof id === 'string' &&
        (DEFAULT_SECTION_ORDER as string[]).includes(id) &&
        !seen.has(id as OverviewSectionId) &&
        Boolean(seen.add(id as OverviewSectionId))
    );
    for (const id of DEFAULT_SECTION_ORDER) {
      if (!seen.has(id)) valid.push(id);
    }
    base.sectionOrder = valid;
  }

  if (obj.sectionCollapsed && typeof obj.sectionCollapsed === 'object') {
    const rawCollapsed = obj.sectionCollapsed as Record<string, unknown>;
    for (const id of DEFAULT_SECTION_ORDER) {
      if (typeof rawCollapsed[id] === 'boolean') {
        base.sectionCollapsed[id] = rawCollapsed[id] as boolean;
      }
    }
  }

  if (obj.features && typeof obj.features === 'object') {
    const rawFeatures = obj.features as Record<string, unknown>;
    for (const def of FEATURE_DEFINITIONS) {
      const entry = rawFeatures[def.id];
      if (!entry || typeof entry !== 'object') continue;
      const e = entry as Record<string, unknown>;
      const rawMode = typeof e.mode === 'string' ? (e.mode as DisplayMode) : def.defaultMode;
      const mode: DisplayMode = VALID_MODES.has(rawMode) ? rawMode : def.defaultMode;
      base.features[def.id] = {
        mode,
        popupDurationSec: clampPopupDurationSec(e.popupDurationSec, def.defaultDurationSec),
        notifyEnabled:
          typeof e.notifyEnabled === 'boolean' ? e.notifyEnabled : def.defaultNotifyEnabled,
      };
    }
  }

  return base;
}

export function loadRaceOverviewDisplayConfig(): RaceOverviewDisplayConfig {
  try {
    if (typeof localStorage === 'undefined') return createDefaultDisplayConfig();
    const raw = localStorage.getItem(RACE_OVERVIEW_DISPLAY_STORAGE_KEY);
    if (!raw) return createDefaultDisplayConfig();
    return migrateRaceOverviewDisplayConfig(JSON.parse(raw));
  } catch {
    return createDefaultDisplayConfig();
  }
}

export function saveRaceOverviewDisplayConfig(config: RaceOverviewDisplayConfig): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(RACE_OVERVIEW_DISPLAY_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

export function applyDisplayPreset(
  current: RaceOverviewDisplayConfig,
  preset: DisplayPresetId
): RaceOverviewDisplayConfig {
  const nextFeatures: Record<string, FeatureDisplayPreference> = {};
  for (const def of FEATURE_DEFINITIONS) {
    const existing = current.features[def.id] ?? {
      mode: def.defaultMode,
      popupDurationSec: def.defaultDurationSec,
      notifyEnabled: def.defaultNotifyEnabled,
    };

    if (preset === 'balanced') {
      nextFeatures[def.id] = {
        mode: def.defaultMode,
        popupDurationSec: def.defaultDurationSec,
        notifyEnabled: def.defaultNotifyEnabled,
      };
    } else if (preset === 'quiet') {
      let mode: DisplayMode = 'HIDDEN';
      if (
        def.id === 'sessionTypeBadge' ||
        def.id === 'eventBanner' ||
        def.id === 'chaseTimingSection' ||
        def.id === 'chaseGap' ||
        def.id === 'chaseTimer' ||
        def.id === 'distanceGap' ||
        def.id === 'catchTarget' ||
        def.id === 'catchPowerTarget' ||
        def.id === 'catchIntelSection' ||
        def.id === 'measuredGap' ||
        def.id === 'closingRate' ||
        def.id === 'catchConfidence' ||
        def.id === 'headToHeadMatchup' ||
        def.id === 'pinnedRiderCompare' ||
        def.id === 'formatSpecificIntel' ||
        def.id === 'sessionHistory'
      ) {
        mode = 'ALWAYS_SHOW';
      } else if (def.id === 'catchPrediction' || def.id === 'strongestCompetitor') {
        mode = 'POPUP';
      }
      nextFeatures[def.id] = {
        mode,
        popupDurationSec: existing.popupDurationSec,
        notifyEnabled: mode === ('POPUP' as DisplayMode) || mode === ('BOTH' as DisplayMode),
      };
    } else {
      // Full Race Intelligence
      const mode: DisplayMode = def.hasPopupTrigger ? 'BOTH' : 'ALWAYS_SHOW';
      nextFeatures[def.id] = {
        mode,
        popupDurationSec: existing.popupDurationSec,
        notifyEnabled: def.hasPopupTrigger,
      };
    }
  }

  return {
    ...current,
    features: nextFeatures,
  };
}

export function isFeatureRendered(
  config: RaceOverviewDisplayConfig,
  featureId: string
): boolean {
  const mode = config.features[featureId]?.mode ?? FEATURE_DEFINITION_MAP[featureId]?.defaultMode ?? 'ALWAYS_SHOW';
  return mode === 'ALWAYS_SHOW' || mode === 'BOTH';
}

export function isFeaturePopupConfigured(
  config: RaceOverviewDisplayConfig,
  featureId: string
): boolean {
  const pref = config.features[featureId];
  const def = FEATURE_DEFINITION_MAP[featureId];
  if (!def?.hasPopupTrigger) return false;
  const mode = pref?.mode ?? def.defaultMode;
  const notifyEnabled = pref?.notifyEnabled ?? def.defaultNotifyEnabled;
  return (mode === 'POPUP' || mode === 'BOTH') && notifyEnabled;
}

export function shouldRenderFormatEventsSection(flags: {
  hasFormatCard: boolean;
  hasNextSegmentCard: boolean;
  hasLiveGhostCard: boolean;
  hasPbCard: boolean;
  hasRosterCard: boolean;
}): boolean {
  return (
    flags.hasFormatCard ||
    flags.hasNextSegmentCard ||
    flags.hasLiveGhostCard ||
    flags.hasPbCard ||
    flags.hasRosterCard
  );
}

export function getFeaturePopupDurationMs(
  config: RaceOverviewDisplayConfig,
  featureId: string
): number {
  const pref = config.features[featureId];
  const def = FEATURE_DEFINITION_MAP[featureId];
  const sec = clampPopupDurationSec(pref?.popupDurationSec, def?.defaultDurationSec ?? 5);
  return sec * 1000;
}

export function summarizeDisplayModes(
  config: RaceOverviewDisplayConfig
): Record<DisplayMode, number> {
  const counts: Record<DisplayMode, number> = {
    ALWAYS_SHOW: 0,
    POPUP: 0,
    BOTH: 0,
    HIDDEN: 0,
  };
  for (const def of FEATURE_DEFINITIONS) {
    const mode = config.features[def.id]?.mode ?? def.defaultMode;
    counts[mode] += 1;
  }
  return counts;
}

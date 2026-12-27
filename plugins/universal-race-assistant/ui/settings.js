(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.UraSettings = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SETTINGS_VERSION = 1;

  const ANNOUNCEMENT_CATEGORIES = [
    { key: 'raceBriefing', label: 'Race Briefing', defaultCooldownSec: 60 },
    { key: 'penBriefing', label: 'Pen Briefing', defaultCooldownSec: 60 },
    { key: 'highThreat', label: 'High-Threat Riders', defaultCooldownSec: 25 },
    { key: 'criticalThreat', label: 'Critical Threats', defaultCooldownSec: 15 },
    { key: 'riderAttacks', label: 'Rider Attacks', defaultCooldownSec: 15 },
    { key: 'breakawayForming', label: 'Breakaway Forming', defaultCooldownSec: 20 },
    { key: 'breakawayEstablished', label: 'Established Breakaway', defaultCooldownSec: 30 },
    { key: 'chaseDeveloping', label: 'Chase Developing', defaultCooldownSec: 25 },
    { key: 'breakawayCaught', label: 'Breakaway Caught', defaultCooldownSec: 20 },
    { key: 'performanceFading', label: 'Possible Performance Fading', defaultCooldownSec: 45 },
    { key: 'ladderPosition', label: 'Ladder Position Changes', defaultCooldownSec: 30 },
    { key: 'promotionRelegation', label: 'Promotion / Relegation Threats', defaultCooldownSec: 40 },
    { key: 'directRivalAttacks', label: 'Direct Rival Attacks', defaultCooldownSec: 20 },
    { key: 'sprintKom', label: 'Sprint & KOM Opportunities', defaultCooldownSec: 30 },
    { key: 'tacticalRecs', label: 'Tactical Recommendations', defaultCooldownSec: 25 },
    { key: 'raceProgress', label: 'Race Progress', defaultCooldownSec: 60 },
    { key: 'chaseGap', label: 'Chase & Gap Information', defaultCooldownSec: 25 },
    { key: 'teamGroup', label: 'Team & Group Information', defaultCooldownSec: 30 },
  ];

  const VALID_MUSIC_MODES = [
    'MUSIC_CONTINUES',
    'AUTOMATIC_DUCKING',
    'PAUSE_MUSIC',
    'MIX_WITHOUT_DUCKING',
  ];

  const VALID_FREQUENCY_MODES = ['EVERYTHING', 'IMPORTANT_ONLY', 'CRITICAL_ONLY'];

  function buildDefaultCategories() {
    const enabled = {};
    const cooldowns = {};
    for (const c of ANNOUNCEMENT_CATEGORIES) {
      enabled[c.key] = true;
      cooldowns[c.key] = c.defaultCooldownSec;
    }
    return { enabled, cooldowns };
  }

  const defCats = buildDefaultCategories();

  const DEFAULT_SETTINGS = {
    version: SETTINGS_VERSION,
    intelligence: {
      enabled: true,
      pollIntervalMs: 1500,
      staleThresholdMs: 10000,
      threatModerateMin: 35,
      threatHighMin: 60,
      threatCriticalMin: 80,
      fadingWindowSec: 180,
      breakawaySensitivity: 'NORMAL', // CONSERVATIVE | NORMAL | SENSITIVE
      fadingSensitivity: 'NORMAL',
      maxActiveRecommendations: 8,
      preferredFormatBehavior: 'AUTO',
      retentionLimit: 240,
      followedRiderId: null,
      watchlistIds: [],
      debugVisible: false,
    },
    voice: {
      enabled: false,
      muted: false,
      liveCommentary: true,
      voiceName: '',
      rate: 1.05,
      volume: 0.9,
      frequencyMode: 'IMPORTANT_ONLY',
      criticalInterruption: true,
      suppressStaleTelemetry: true,
      categories: defCats.enabled,
      cooldownsSec: defCats.cooldowns,
    },
    music: {
      integrationEnabled: true,
      muted: false,
      mode: 'AUTOMATIC_DUCKING',
      normalDuckPct: 55,
      criticalDuckPct: 75,
      fadeDownMs: 250,
      fadeUpMs: 450,
      restoreAfterRace: true,
      emergencyOverride: false,
    },
    ladder: {
      savedStandings: null,
    },
    display: {
      compactMode: false,
      activeTab: 'live',
    },
  };

  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const intel = src.intelligence && typeof src.intelligence === 'object' ? src.intelligence : {};
    const voice = src.voice && typeof src.voice === 'object' ? src.voice : {};
    const music = src.music && typeof src.music === 'object' ? src.music : {};
    const ladder = src.ladder && typeof src.ladder === 'object' ? src.ladder : {};
    const display = src.display && typeof src.display === 'object' ? src.display : {};

    const modMin = Number.isFinite(Number(intel.threatModerateMin))
      ? clamp(Math.round(Number(intel.threatModerateMin)), 10, 70)
      : DEFAULT_SETTINGS.intelligence.threatModerateMin;
    const highMin = Number.isFinite(Number(intel.threatHighMin))
      ? clamp(Math.round(Number(intel.threatHighMin)), modMin + 5, 85)
      : Math.max(modMin + 5, DEFAULT_SETTINGS.intelligence.threatHighMin);
    const critMin = Number.isFinite(Number(intel.threatCriticalMin))
      ? clamp(Math.round(Number(intel.threatCriticalMin)), highMin + 5, 98)
      : Math.max(highMin + 5, DEFAULT_SETTINGS.intelligence.threatCriticalMin);

    const rawCats = voice.categories && typeof voice.categories === 'object' ? voice.categories : {};
    const rawCds = voice.cooldownsSec && typeof voice.cooldownsSec === 'object' ? voice.cooldownsSec : {};
    const categories = {};
    const cooldownsSec = {};
    for (const c of ANNOUNCEMENT_CATEGORIES) {
      categories[c.key] = typeof rawCats[c.key] === 'boolean' ? rawCats[c.key] : true;
      cooldownsSec[c.key] = Number.isFinite(Number(rawCds[c.key]))
        ? clamp(Math.round(Number(rawCds[c.key])), 3, 300)
        : c.defaultCooldownSec;
    }

    const followedRiderId =
      Number.isInteger(Number(intel.followedRiderId)) && Number(intel.followedRiderId) > 0
        ? Number(intel.followedRiderId)
        : null;

    const watchlistIds = Array.isArray(intel.watchlistIds)
      ? intel.watchlistIds
          .map((x) => Number(x))
          .filter((x) => Number.isInteger(x) && x > 0)
          .slice(0, 50)
      : [];

    return {
      version: SETTINGS_VERSION,
      intelligence: {
        enabled: typeof intel.enabled === 'boolean' ? intel.enabled : true,
        pollIntervalMs: Number.isFinite(Number(intel.pollIntervalMs))
          ? clamp(Math.round(Number(intel.pollIntervalMs)), 750, 5000)
          : DEFAULT_SETTINGS.intelligence.pollIntervalMs,
        staleThresholdMs: Number.isFinite(Number(intel.staleThresholdMs))
          ? clamp(Math.round(Number(intel.staleThresholdMs)), 3000, 30000)
          : DEFAULT_SETTINGS.intelligence.staleThresholdMs,
        threatModerateMin: modMin,
        threatHighMin: highMin,
        threatCriticalMin: critMin,
        fadingWindowSec: Number.isFinite(Number(intel.fadingWindowSec))
          ? clamp(Math.round(Number(intel.fadingWindowSec)), 180, 600)
          : DEFAULT_SETTINGS.intelligence.fadingWindowSec,
        breakawaySensitivity: ['CONSERVATIVE', 'NORMAL', 'SENSITIVE'].includes(intel.breakawaySensitivity)
          ? intel.breakawaySensitivity
          : 'NORMAL',
        fadingSensitivity: ['CONSERVATIVE', 'NORMAL', 'SENSITIVE'].includes(intel.fadingSensitivity)
          ? intel.fadingSensitivity
          : 'NORMAL',
        maxActiveRecommendations: Number.isFinite(Number(intel.maxActiveRecommendations))
          ? clamp(Math.round(Number(intel.maxActiveRecommendations)), 2, 16)
          : DEFAULT_SETTINGS.intelligence.maxActiveRecommendations,
        preferredFormatBehavior: typeof intel.preferredFormatBehavior === 'string'
          ? intel.preferredFormatBehavior.slice(0, 24)
          : 'AUTO',
        retentionLimit: Number.isFinite(Number(intel.retentionLimit))
          ? clamp(Math.round(Number(intel.retentionLimit)), 60, 600)
          : DEFAULT_SETTINGS.intelligence.retentionLimit,
        followedRiderId,
        watchlistIds,
        debugVisible: Boolean(intel.debugVisible),
      },
      voice: {
        enabled: typeof voice.enabled === 'boolean' ? voice.enabled : false,
        muted: typeof voice.muted === 'boolean' ? voice.muted : false,
        liveCommentary: typeof voice.liveCommentary === 'boolean' ? voice.liveCommentary : true,
        voiceName: typeof voice.voiceName === 'string' ? voice.voiceName.slice(0, 100) : '',
        rate: Number.isFinite(Number(voice.rate))
          ? Number(clamp(Number(voice.rate), 0.7, 1.6).toFixed(2))
          : DEFAULT_SETTINGS.voice.rate,
        volume: Number.isFinite(Number(voice.volume))
          ? Number(clamp(Number(voice.volume), 0, 1).toFixed(2))
          : DEFAULT_SETTINGS.voice.volume,
        frequencyMode: VALID_FREQUENCY_MODES.includes(voice.frequencyMode)
          ? voice.frequencyMode
          : DEFAULT_SETTINGS.voice.frequencyMode,
        criticalInterruption:
          typeof voice.criticalInterruption === 'boolean' ? voice.criticalInterruption : true,
        suppressStaleTelemetry:
          typeof voice.suppressStaleTelemetry === 'boolean' ? voice.suppressStaleTelemetry : true,
        categories,
        cooldownsSec,
      },
      music: {
        integrationEnabled:
          typeof music.integrationEnabled === 'boolean' ? music.integrationEnabled : true,
        muted: typeof music.muted === 'boolean' ? music.muted : false,
        mode: VALID_MUSIC_MODES.includes(music.mode)
          ? music.mode
          : DEFAULT_SETTINGS.music.mode,
        normalDuckPct: Number.isFinite(Number(music.normalDuckPct))
          ? clamp(Math.round(Number(music.normalDuckPct)), 0, 95)
          : DEFAULT_SETTINGS.music.normalDuckPct,
        criticalDuckPct: Number.isFinite(Number(music.criticalDuckPct))
          ? clamp(Math.round(Number(music.criticalDuckPct)), 0, 95)
          : DEFAULT_SETTINGS.music.criticalDuckPct,
        fadeDownMs: Number.isFinite(Number(music.fadeDownMs))
          ? clamp(Math.round(Number(music.fadeDownMs)), 0, 1500)
          : DEFAULT_SETTINGS.music.fadeDownMs,
        fadeUpMs: Number.isFinite(Number(music.fadeUpMs))
          ? clamp(Math.round(Number(music.fadeUpMs)), 0, 2000)
          : DEFAULT_SETTINGS.music.fadeUpMs,
        restoreAfterRace:
          typeof music.restoreAfterRace === 'boolean' ? music.restoreAfterRace : true,
        emergencyOverride: Boolean(music.emergencyOverride),
      },
      ladder: {
        savedStandings:
          ladder.savedStandings && typeof ladder.savedStandings === 'object'
            ? ladder.savedStandings
            : null,
      },
      display: {
        compactMode: Boolean(display.compactMode),
        activeTab: typeof display.activeTab === 'string' ? display.activeTab.slice(0, 24) : 'live',
      },
    };
  }

  function migrateSettings(raw) {
    if (!raw || typeof raw !== 'object') {
      return sanitizeSettings(DEFAULT_SETTINGS);
    }
    // Preserve all existing user fields when migrating from v0/unversioned or v1
    return sanitizeSettings(raw);
  }

  return {
    SETTINGS_VERSION,
    ANNOUNCEMENT_CATEGORIES,
    VALID_MUSIC_MODES,
    VALID_FREQUENCY_MODES,
    DEFAULT_SETTINGS,
    sanitizeSettings,
    migrateSettings,
  };
});

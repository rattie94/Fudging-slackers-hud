import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isBannerOnlyPluginAlert,
  isStandalonePanelWindow,
  shouldCancelLegacyTacticalSpeech,
  speakTacticalCallout,
} from '../src/utils/voiceAlerts.ts';
import { selectBannerAlert } from '../src/utils/bannerAlert.ts';

test('Phase 6F.5K: repeated telemetry updates with enabled=false never cancel shared speechSynthesis', () => {
  let wasEnabled = false;
  let cancelCount = 0;

  for (let tick = 0; tick < 10; tick += 1) {
    const enabled = false;
    if (shouldCancelLegacyTacticalSpeech(wasEnabled, enabled, false)) {
      cancelCount += 1;
    }
    wasEnabled = enabled;
  }

  assert.equal(cancelCount, 0);
});

test('Phase 6F.5K: standalone plugin and panel windows never cancel shared speechSynthesis', () => {
  assert.equal(
    isStandalonePanelWindow('?panel=plugin:org.fshud.universal-race-assistant:universal-race-assistant'),
    true
  );
  assert.equal(isStandalonePanelWindow('?panel=raceoverview'), true);
  assert.equal(isStandalonePanelWindow(''), false);

  // Even on a true->false transition, standalone windows must never cancel shared speech
  assert.equal(shouldCancelLegacyTacticalSpeech(true, false, true), false);
  assert.equal(shouldCancelLegacyTacticalSpeech(false, false, true), false);
});

test('Phase 6F.5K: true-to-false transition in primary dock cancels once and subsequent updates do not cancel again', () => {
  let wasEnabled = false;
  const cancels: number[] = [];

  // Tick 1: enabled=true -> no cancel
  let enabled = true;
  if (shouldCancelLegacyTacticalSpeech(wasEnabled, enabled, false)) cancels.push(1);
  wasEnabled = enabled;

  // Tick 2: enabled transitions true->false -> cancel exactly once
  enabled = false;
  if (shouldCancelLegacyTacticalSpeech(wasEnabled, enabled, false)) cancels.push(2);
  wasEnabled = enabled;

  // Ticks 3..6: enabled remains false -> no further cancels
  for (let tick = 3; tick <= 6; tick += 1) {
    if (shouldCancelLegacyTacticalSpeech(wasEnabled, false, false)) cancels.push(tick);
    wasEnabled = false;
  }

  assert.deepEqual(cancels, [2]);
});

test('Phase 6F.5K: legacy speakTacticalCallout still speaks when voiceCallouts is enabled', () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevUtterance = (globalThis as Record<string, unknown>).SpeechSynthesisUtterance;

  const events: string[] = [];
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: () => JSON.stringify({ voiceCallouts: true }),
    setItem: () => {},
  };
  (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = function (this: { text: string }, text: string) {
    this.text = text;
  };
  (globalThis as Record<string, unknown>).window = {
    location: { search: '' },
    speechSynthesis: {
      cancel: () => events.push('cancel'),
      speak: (u: { text: string }) => events.push(`speak:${u.text}`),
    },
  };

  try {
    speakTacticalCallout('Attack! Rider off the front');
    assert.deepEqual(events, ['cancel', 'speak:Attack! Rider off the front']);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = prevUtterance;
  }
});

test('Phase 6F.6: selectBannerAlert displays HUD & URA alerts, prioritizes CRITICAL, and filters expired', () => {
  const now = 100_000;
  const hudAlert = {
    id: 'split-1',
    kind: 'split' as const,
    severity: 'warn' as const,
    title: 'SPLIT',
    detail: 'Group splitting',
    ts: now - 1000,
    expiresAt: now + 8000,
  };
  const uraCritical = {
    id: 'ura-1',
    kind: 'plugin_intel' as const,
    severity: 'danger' as const,
    priority: 'CRITICAL' as const,
    category: 'riderAttacks',
    riderName: 'A. Rider',
    confidence: 0.92,
    title: 'ATTACK DETECTED',
    detail: 'Surging at 7.2 W/kg',
    ts: now - 2000,
    expiresAt: now + 8000,
    sourcePluginId: 'org.fshud.universal-race-assistant',
  };
  const expiredAlert = {
    id: 'ura-old',
    kind: 'plugin_intel' as const,
    severity: 'danger' as const,
    priority: 'CRITICAL' as const,
    title: 'EXPIRED',
    detail: 'Old alert',
    ts: now - 12000,
    expiresAt: now - 1000,
  };

  // Existing HUD alert renders when alone
  assert.equal(selectBannerAlert([hudAlert], true, now)?.id, 'split-1');
  // Critical URA alert beats newer warn/info HUD alerts and expired alerts are excluded
  assert.equal(selectBannerAlert([expiredAlert, hudAlert, uraCritical], true, now)?.id, 'ura-1');
  // Disabled attackAlerts suppresses banner
  assert.equal(selectBannerAlert([uraCritical], false, now), null);
});

test('Phase 6F.6: isBannerOnlyPluginAlert prevents duplicate legacy speech for URA banner alerts', () => {
  assert.equal(
    isBannerOnlyPluginAlert({
      kind: 'plugin_intel',
      sourcePluginId: 'org.fshud.universal-race-assistant',
    }),
    true
  );
  assert.equal(isBannerOnlyPluginAlert({ kind: 'attack' }), false);
});

test('Phase 6F.6: LiveDataWindow no longer attaches audio/voice toggle controls', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'LiveDataWindow.tsx'),
    'utf8'
  );
  assert.equal(src.includes('voiceCallouts'), false);
  assert.equal(src.includes('Volume2'), false);
  assert.equal(src.includes('VolumeX'), false);
  // Flashing banner remains intact
  assert.equal(src.includes('selectBannerAlert'), true);
});

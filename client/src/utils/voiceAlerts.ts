import { useEffect, useRef } from 'react';
import type { ChaseTelemetry } from '../types';
import { readGlobalHudPrefs } from './panelTheme.ts';

let sharedAudioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playTacticalChime(kind: 'attack' | 'split' | 'arch' | 'rotate' | 'milestone') {
  if (!readGlobalHudPrefs().voiceCallouts) return;
  const ctx = getAudioCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const tones: Array<{ freq: number; start: number; dur: number; type?: OscillatorType }> =
      kind === 'attack'
        ? [
            { freq: 880, start: 0, dur: 0.09, type: 'triangle' },
            { freq: 1175, start: 0.1, dur: 0.14, type: 'triangle' },
          ]
        : kind === 'split'
          ? [
              { freq: 660, start: 0, dur: 0.1, type: 'sawtooth' },
              { freq: 520, start: 0.12, dur: 0.15, type: 'sawtooth' },
            ]
          : kind === 'rotate'
            ? [
                { freq: 587, start: 0, dur: 0.08, type: 'sine' },
                { freq: 784, start: 0.09, dur: 0.08, type: 'sine' },
                { freq: 1046, start: 0.18, dur: 0.18, type: 'sine' },
              ]
            : [
                { freq: 740, start: 0, dur: 0.1, type: 'sine' },
                { freq: 988, start: 0.11, dur: 0.14, type: 'sine' },
              ];

    for (const t of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.type ?? 'sine';
      osc.frequency.setValueAtTime(t.freq, now + t.start);
      gain.gain.setValueAtTime(0.001, now + t.start);
      gain.gain.exponentialRampToValueAtTime(0.08, now + t.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.dur + 0.02);
    }
  } catch {
    // ignore Web Audio blocks
  }
}

export function speakTacticalCallout(text: string) {
  try {
    if (!('speechSynthesis' in window)) return;
    if (!readGlobalHudPrefs().voiceCallouts) {
      window.speechSynthesis.cancel();
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.08;
    utter.pitch = 1.0;
    utter.volume = 0.85;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech errors
  }
}

export function isStandalonePanelWindow(search?: string): boolean {
  try {
    const query =
      typeof search === 'string'
        ? search
        : typeof window !== 'undefined'
          ? window.location.search
          : '';
    return Boolean(new URLSearchParams(query).get('panel'));
  } catch {
    return false;
  }
}

export function shouldCancelLegacyTacticalSpeech(
  wasEnabled: boolean,
  enabled: boolean,
  isStandalonePanel: boolean
): boolean {
  if (isStandalonePanel) return false;
  return wasEnabled && !enabled;
}

export function isBannerOnlyPluginAlert(alert: { kind?: string; sourcePluginId?: string } | null | undefined): boolean {
  if (!alert) return false;
  return alert.kind === 'plugin_intel' || Boolean(alert.sourcePluginId);
}

/**
 * Hands-free voice & chime callouts for arches, attacks, splits, TTT rotations, and Chase milestones.
 * Deduplicates announcements so it never spams while riding.
 */
export function useVoiceTacticalCallouts(telemetry: ChaseTelemetry | null, enabled: boolean) {
  const spokenIdsRef = useRef<Set<string>>(new Set());
  const lastArchKeyRef = useRef<string | null>(null);
  const lastMilestoneRef = useRef<number | null>(null);
  const wasEnabledRef = useRef<boolean>(false);

  useEffect(() => {
    const wasEnabled = wasEnabledRef.current;
    wasEnabledRef.current = enabled;

    if (!enabled) {
      if (shouldCancelLegacyTacticalSpeech(wasEnabled, enabled, isStandalonePanelWindow())) {
        try {
          window.speechSynthesis?.cancel();
        } catch {
          // ignore
        }
      }
      if (sharedAudioCtx && sharedAudioCtx.state === 'running') {
        void sharedAudioCtx.suspend().catch(() => {});
      }
      if (telemetry) {
        for (const alert of telemetry.tactical?.activeAlerts ?? []) {
          spokenIdsRef.current.add(alert.id);
        }
      }
      return;
    }
    if (!telemetry) return;

    // 1. Live Tactical Alerts (Attack / Split / TTT Rotate / TTT Drop)
    for (const alert of telemetry.tactical?.activeAlerts ?? []) {
      if (isBannerOnlyPluginAlert(alert)) continue;
      if (spokenIdsRef.current.has(alert.id)) continue;
      spokenIdsRef.current.add(alert.id);
      if (spokenIdsRef.current.size > 60) {
        spokenIdsRef.current.clear();
        spokenIdsRef.current.add(alert.id);
      }
      if (alert.kind === 'attack') {
        playTacticalChime('attack');
        speakTacticalCallout(`Attack! ${alert.title.replace(/^ATTACK:\s*/i, '')}`);
      } else if (alert.kind === 'split') {
        playTacticalChime('split');
        speakTacticalCallout(`Gap opening! ${alert.detail}`);
      } else if (alert.kind === 'ttt_rotate') {
        playTacticalChime('rotate');
        speakTacticalCallout('Rotate now! Next rider up.');
      } else if (alert.kind === 'ttt_drop') {
        playTacticalChime('split');
        speakTacticalCallout(alert.title);
      }
    }

    // 2. Upcoming Sprint / KOM Arch (500m callout + recommended Power-Up)
    const seg = telemetry.route.nextSprint || telemetry.route.nextClimb;
    if (seg && !seg.inSegment && seg.distanceToStartM > 0 && seg.distanceToStartM <= 500) {
      const key = `${seg.name}-${Math.round(seg.lengthM)}`;
      if (lastArchKeyRef.current !== key) {
        lastArchKeyRef.current = key;
        const puHint = seg.type === 'climb' ? 'Feather recommended' : 'Aero recommended';
        playTacticalChime('arch');
        speakTacticalCallout(`${seg.name} in ${Math.round(seg.distanceToStartM)} meters. ${puHint}.`);
      }
    }

    // 3. Chase Race Gap Milestones (60s, 30s, 10s, CAUGHT)
    const gap = Math.round(telemetry.config.gapSec);
    if (telemetry.derived.racePhase === 'RACING' || telemetry.derived.gapStatus === 'CLOSING') {
      const milestones = [180, 120, 60, 30, 10, 0];
      for (const m of milestones) {
        if (gap <= m && (lastMilestoneRef.current === null || lastMilestoneRef.current > m)) {
          lastMilestoneRef.current = m;
          playTacticalChime('milestone');
          if (m === 0) speakTacticalCallout('Catch made! You caught the target group!');
          else speakTacticalCallout(`Chase gap down to ${m >= 60 ? `${m / 60} minute${m > 60 ? 's' : ''}` : `${m} seconds`}.`);
          break;
        }
      }
    }
  }, [telemetry, enabled]);
}

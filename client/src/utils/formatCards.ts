import type { ChaseTelemetry } from '../types';
import type { LiveRaceIntelSnapshot, RaceMode } from './raceIntelClient';

export type ActiveFormatViewMode =
  | 'chase'
  | 'ttt'
  | 'itt'
  | 'scratch_crit'
  | 'points_sprint'
  | 'elimination'
  | 'hill_climb'
  | 'ladder'
  | 'group_ride'
  | 'uncertain';

export interface FormatResolution {
  viewMode: ActiveFormatViewMode;
  source: 'manual' | 'event' | 'default';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  uncertaintyReason: string | null;
}

export function resolveActiveFormatView(
  telemetry: ChaseTelemetry,
  snapshot: LiveRaceIntelSnapshot | null
): FormatResolution {
  const manualMode: RaceMode | undefined = snapshot?.preferences?.raceMode;
  if (manualMode && manualMode !== 'auto') {
    return {
      viewMode: manualMode,
      source: 'manual',
      confidence: null,
      uncertaintyReason: null,
    };
  }

  const ev = telemetry.activeEvent;
  if (ev) {
    if (ev.formatConfidence === 'LOW') {
      return {
        viewMode: 'uncertain',
        source: 'event',
        confidence: 'LOW',
        uncertaintyReason:
          ev.uncertaintyReason || 'Insufficient explicit event metadata to activate format-specific cards.',
      };
    }
    return {
      viewMode: ev.inferredFormat,
      source: 'event',
      confidence: ev.formatConfidence,
      uncertaintyReason: ev.uncertaintyReason,
    };
  }

  return {
    viewMode: 'chase',
    source: 'default',
    confidence: null,
    uncertaintyReason: null,
  };
}

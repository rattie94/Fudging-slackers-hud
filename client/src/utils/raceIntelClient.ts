import { apiFetch } from './apiClient.ts';

export type RaceMode =
  | 'auto'
  | 'chase'
  | 'scratch_crit'
  | 'points_sprint'
  | 'hill_climb'
  | 'elimination'
  | 'itt'
  | 'ttt'
  | 'ladder'
  | 'group_ride';

export type RaceSessionType =
  | 'free_ride'
  | 'group_ride'
  | 'structured_race'
  | 'chase_race'
  | 'ttt'
  | 'training';

export type PredictionConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT';

export interface RaceIntelPreferences {
  raceMode: RaceMode;
  sessionRecordingEnabled: boolean;
  sessionRetentionLimit: number;
  watchlistRiderIds: number[];
  showChasePredictions: boolean;
  chaseSampleIntervalSec: number;
}

export interface RaceSessionSummary {
  id: string;
  riderId: number;
  riderName: string;
  sessionType: RaceSessionType;
  raceMode: RaceMode;
  eventName: string | null;
  routeName: string | null;
  worldName: string | null;
  startedAtMs: number;
  endedAtMs: number | null;
  status: 'active' | 'completed' | 'interrupted';
  durationSec: number;
  distanceKm: number;
  avgPowerW: number | null;
  maxPowerW: number | null;
  normalizedPowerW: number | null;
  peak5sW: number | null;
  peak1mW: number | null;
  peak5mW: number | null;
  peak20mW: number | null;
  avgWkg: number | null;
  minWPrimePct: number | null;
  segmentCompletions: Array<{
    name: string;
    type: string;
    elapsedMs: number;
    isNewPb: boolean;
    completedAtMs: number;
  }>;
}

export interface LiveRaceIntelSnapshot {
  tsMs: number;
  dataFreshnessMs: number;
  isStale: boolean;
  activeMode: RaceMode;
  suggestedMode: RaceMode;
  sessionType: RaceSessionType;
  activeSession: RaceSessionSummary | null;
  watching: {
    id: number;
    fullName: string;
    powerW: number;
    wkg: number | null;
    heartrate: number;
    cadence: number;
    speedKmh: number;
    distanceKm: number;
  };
  route: {
    worldName: string;
    routeName: string;
    progressPct: number;
    riddenKm: number;
    remainingKm: number;
    nextSprint: { name?: string; distanceToStartM?: number; inSegment?: boolean } | null;
    nextClimb: { name?: string; distanceToStartM?: number; inSegment?: boolean } | null;
  };
  chase: {
    groupLadder: Array<{
      id: string;
      label: string;
      riders: number;
      speedKmh: number;
      avgWkg: number | null;
      gapSec: number;
      isWatchingGroup: boolean;
    }>;
    measuredGapSec: number | null;
    gapStatus: string;
    closingSecPerKm: number | null;
    predictionsEnabled: boolean;
    confidence: PredictionConfidence;
    confidenceReason: string;
    catchPredicted: boolean;
    timeToCatchSec: number | null;
    distanceToCatchKm: number | null;
    atTheLineGapSec: number | null;
    bridgingRiders: Array<{
      athleteId: number;
      fullName: string;
      gapSec: number;
      deltaSec: number;
      powerW: number;
      wkg: number | null;
    }>;
    droppedRiders: Array<{
      athleteId: number;
      fullName: string;
      gapSec: number;
      deltaSec: number;
      powerW: number;
      wkg: number | null;
    }>;
  };
  tacticalAlerts: Array<{
    id: string;
    kind: string;
    severity: 'info' | 'warn' | 'danger';
    title: string;
    detail: string;
  }>;
  nearbyCount: number;
  comparison: Array<{
    athleteId: number;
    inRange: boolean;
    fullName: string | null;
    powerW: number | null;
    wkg: number | null;
    heartrate: number | null;
    speedKmh: number | null;
    gapSec: number | null;
    activePowerUp: string | null;
    groupLabel: string | null;
  }>;
  preferences: RaceIntelPreferences;
}

export const RACE_MODE_OPTIONS: Array<{ value: RaceMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'chase', label: 'Chase' },
  { value: 'scratch_crit', label: 'Scratch / Crit' },
  { value: 'points_sprint', label: 'Points / Sprint' },
  { value: 'hill_climb', label: 'Hill Climb' },
  { value: 'elimination', label: 'Elimination' },
  { value: 'itt', label: 'Individual TT' },
  { value: 'ttt', label: 'Team TT' },
  { value: 'group_ride', label: 'Group Ride' },
];

export function formatRaceModeLabel(mode: RaceMode): string {
  return RACE_MODE_OPTIONS.find((m) => m.value === mode)?.label ?? mode;
}

export function formatSessionTypeLabel(sessionType: RaceSessionType): string {
  switch (sessionType) {
    case 'chase_race':
      return 'Chase Race';
    case 'ttt':
      return 'Team Time Trial';
    case 'structured_race':
      return 'Structured Race';
    case 'group_ride':
      return 'Group Ride';
    case 'training':
      return 'Training';
    default:
      return 'Free Ride';
  }
}

export function confidenceBadgeClasses(conf: PredictionConfidence): string {
  switch (conf) {
    case 'HIGH':
      return 'border-[#ff1f8e]/60 bg-[#ff1f8e]/20 text-pink-200';
    case 'MEDIUM':
      return 'border-amber-400/50 bg-amber-500/20 text-amber-200';
    case 'LOW':
      return 'border-orange-400/50 bg-orange-500/20 text-orange-200';
    default:
      return 'border-zinc-500/50 bg-zinc-700/40 text-zinc-300';
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function getBase(apiBase: string): string {
  return apiBase ? apiBase.replace(/\/+$/, '') : '';
}

export async function fetchLiveRaceIntel(
  apiBase: string,
  fetchImpl: FetchLike = apiFetch
): Promise<{ ok: boolean; data?: LiveRaceIntelSnapshot; errorMessage?: string }> {
  try {
    const res = await fetchImpl(`${getBase(apiBase)}/api/race-intel/live`);
    if (!res.ok) {
      return { ok: false, errorMessage: `HTTP ${res.status}` };
    }
    return { ok: true, data: (await res.json()) as LiveRaceIntelSnapshot };
  } catch (err) {
    return { ok: false, errorMessage: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function fetchRaceSessions(
  apiBase: string,
  limit = 25,
  fetchImpl: FetchLike = apiFetch
): Promise<{ ok: boolean; sessions: RaceSessionSummary[]; errorMessage?: string }> {
  try {
    const res = await fetchImpl(`${getBase(apiBase)}/api/race-intel/sessions?limit=${limit}`);
    if (!res.ok) {
      return { ok: false, sessions: [], errorMessage: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as { sessions?: RaceSessionSummary[] };
    return { ok: true, sessions: Array.isArray(json.sessions) ? json.sessions : [] };
  } catch (err) {
    return { ok: false, sessions: [], errorMessage: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function updateRaceIntelPreferences(
  apiBase: string,
  patch: Partial<RaceIntelPreferences>,
  fetchImpl: FetchLike = apiFetch
): Promise<{ ok: boolean; preferences?: RaceIntelPreferences; errorMessage?: string }> {
  try {
    const res = await fetchImpl(`${getBase(apiBase)}/api/race-intel/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const json = (await res.json().catch(() => ({}))) as {
      preferences?: RaceIntelPreferences;
      error?: string;
    };
    if (!res.ok || !json.preferences) {
      return {
        ok: false,
        errorMessage:
          res.status === 403
            ? 'Read-only OBS sessions cannot modify race preferences.'
            : json.error || `HTTP ${res.status}`,
      };
    }
    return { ok: true, preferences: json.preferences };
  } catch (err) {
    return { ok: false, errorMessage: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function exportRaceSession(
  apiBase: string,
  sessionId: string,
  format: 'json' | 'csv',
  fetchImpl: FetchLike = apiFetch
): Promise<{ ok: boolean; content?: string; fileName?: string; errorMessage?: string }> {
  try {
    const res = await fetchImpl(
      `${getBase(apiBase)}/api/race-intel/sessions/${encodeURIComponent(sessionId)}/export?format=${format}`
    );
    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        errorMessage:
          res.status === 403
            ? 'OBS sessions cannot export session files.'
            : json.error || `Export failed (HTTP ${res.status})`,
      };
    }
    const content = await res.text();
    return {
      ok: true,
      content,
      fileName: `${sessionId}.${format}`,
    };
  } catch (err) {
    return { ok: false, errorMessage: err instanceof Error ? err.message : 'Export failed' };
  }
}

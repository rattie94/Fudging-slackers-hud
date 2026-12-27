import type { ActiveSegmentEffort, CompletedSegmentResult } from '../types';

export interface ActiveGhostViewModel {
  segmentName: string;
  elapsedLabel: string;
  pbAtProgressLabel: string;
  pbTotalLabel: string;
  deltaLabel: string;
  estFinishLabel: string;
  progressPctLabel: string;
  status: 'AHEAD' | 'BEHIND' | 'ON_PACE';
  statusLabel: 'AHEAD' | 'BEHIND' | 'ON PACE';
  precision: 'curve' | 'linear_fallback';
  isLinearFallback: boolean;
}

export interface CompletedSegmentViewModel {
  attemptId: string;
  segmentName: string;
  elapsedLabel: string;
  isNewPb: boolean;
  prevPbLabel: string | null;
  deltaLabel: string | null;
}

export type ActiveGhostDisplayState =
  | { kind: 'ready'; vm: ActiveGhostViewModel }
  | { kind: 'loading'; segmentName: string }
  | { kind: 'no_pb'; segmentName: string };

export function formatGhostDurationMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSec = safe / 1000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(1)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const remSec = totalSec - mins * 60;
  return `${mins}:${remSec < 10 ? '0' : ''}${remSec.toFixed(1)}`;
}

export function formatGhostDeltaMs(deltaMs: number): string {
  const roundedTenths = Math.round(deltaMs / 100) / 10;
  if (Math.abs(roundedTenths) < 0.05) {
    return '0.0s';
  }
  const sign = roundedTenths > 0 ? '+' : '-';
  return `${sign}${Math.abs(roundedTenths).toFixed(1)}s`;
}

export function isPersonalTelemetryAllowed(
  watching: { isWatchingSelf?: boolean | null } | null | undefined
): boolean {
  return watching?.isWatchingSelf === true;
}

export function selectActiveGhostEffort(
  activeEfforts: ActiveSegmentEffort[] | undefined,
  watchingRiderId: number | null | undefined,
  preferredSegmentName?: string | null,
  isWatchingSelf?: boolean | null
): ActiveSegmentEffort | null {
  if (isWatchingSelf !== undefined && isWatchingSelf !== true) return null;
  if (!activeEfforts || activeEfforts.length === 0) return null;
  const riderMatches = activeEfforts.filter(
    (e) => e.state === 'IN_SEGMENT' && (watchingRiderId == null || e.riderId === watchingRiderId)
  );
  if (riderMatches.length === 0) return null;
  if (preferredSegmentName) {
    const named = riderMatches.find((e) => e.name === preferredSegmentName);
    if (named) return named;
  }
  return riderMatches[0];
}

export function buildActiveGhostViewModel(
  effort: ActiveSegmentEffort | null | undefined
): ActiveGhostViewModel | null {
  if (!effort || effort.state !== 'IN_SEGMENT' || !effort.ghost) {
    return null;
  }
  const g = effort.ghost;
  return {
    segmentName: effort.name,
    elapsedLabel: formatGhostDurationMs(effort.elapsedMs),
    pbAtProgressLabel: formatGhostDurationMs(g.pbElapsedAtProgressMs),
    pbTotalLabel: formatGhostDurationMs(g.pbElapsedMs),
    deltaLabel: formatGhostDeltaMs(g.deltaMs),
    estFinishLabel: formatGhostDurationMs(g.estimatedFinishMs),
    progressPctLabel: `${Math.round(g.progressPct * 100)}%`,
    status: g.status,
    statusLabel: g.status === 'ON_PACE' ? 'ON PACE' : g.status,
    precision: g.precision,
    isLinearFallback: g.precision === 'linear_fallback',
  };
}

export function buildActiveGhostDisplay(
  effort: ActiveSegmentEffort | null | undefined
): ActiveGhostDisplayState | null {
  if (!effort || effort.state !== 'IN_SEGMENT') {
    return null;
  }
  const vm = buildActiveGhostViewModel(effort);
  if (vm) {
    return { kind: 'ready', vm };
  }
  if (effort.ghostStatus === 'loading') {
    return { kind: 'loading', segmentName: effort.name };
  }
  if (effort.ghostStatus === 'no_pb') {
    return { kind: 'no_pb', segmentName: effort.name };
  }
  return null;
}

export function buildCompletedSegmentViewModel(
  completed: CompletedSegmentResult | null | undefined,
  watchingRiderId: number | null | undefined,
  isWatchingSelf?: boolean | null
): CompletedSegmentViewModel | null {
  if (isWatchingSelf !== undefined && isWatchingSelf !== true) return null;
  if (!completed || completed.status !== 'COMPLETED') return null;
  if (watchingRiderId != null && completed.riderId !== watchingRiderId) return null;
  return {
    attemptId: completed.attemptId,
    segmentName: completed.name,
    elapsedLabel: formatGhostDurationMs(completed.elapsedMs),
    isNewPb: Boolean(completed.isPb),
    prevPbLabel: completed.prevPbMs != null ? formatGhostDurationMs(completed.prevPbMs) : null,
    deltaLabel:
      completed.deltaVsPrevPbMs != null ? formatGhostDeltaMs(completed.deltaVsPrevPbMs) : null,
  };
}

export function shouldTriggerPbCelebration(
  lastCelebratedAttemptId: string | null,
  completed: CompletedSegmentViewModel | null
): boolean {
  if (!completed || !completed.isNewPb) return false;
  return lastCelebratedAttemptId !== completed.attemptId;
}

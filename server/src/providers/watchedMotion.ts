import {
  UDP_RIDER_RETENTION_MS,
  type RetainedRiderEntry,
} from '../chase/nearbyFeed.js';

export interface WatchedMotionState {
  lastWatchedPos: { id: number; x: number; z: number } | null;
  watchedForwardVec: { fx: number; fz: number } | null;
}

export interface UpdateWatchedMotionInput {
  watchedId: number;
  x: number;
  z: number;
  source: 'udp' | 'rest';
  sampleTs: number;
  lastUdpAt: number;
  state: WatchedMotionState;
  retentionMs?: number;
}

export function updateWatchedMotionFromSample(
  input: UpdateWatchedMotionInput
): { state: WatchedMotionState; stepped: boolean; skippedStaleRest: boolean } {
  const {
    watchedId,
    x,
    z,
    source,
    sampleTs,
    lastUdpAt,
    state,
    retentionMs = UDP_RIDER_RETENTION_MS,
  } = input;

  if (
    source === 'rest' &&
    lastUdpAt > 0 &&
    sampleTs - lastUdpAt >= 0 &&
    sampleTs - lastUdpAt <= retentionMs &&
    state.lastWatchedPos?.id === watchedId
  ) {
    return { state, stepped: false, skippedStaleRest: true };
  }

  if (state.lastWatchedPos && state.lastWatchedPos.id === watchedId) {
    const dx = x - state.lastWatchedPos.x;
    const dz = z - state.lastWatchedPos.z;
    const step = Math.hypot(dx, dz);
    if (step >= 120) {
      return {
        state: {
          lastWatchedPos: { id: watchedId, x, z },
          watchedForwardVec: { fx: dx / step, fz: dz / step },
        },
        stepped: true,
        skippedStaleRest: false,
      };
    }
    return { state, stepped: false, skippedStaleRest: false };
  }

  return {
    state: {
      lastWatchedPos: { id: watchedId, x, z },
      watchedForwardVec: null,
    },
    stepped: false,
    skippedStaleRest: false,
  };
}

export function selectWatchedUdpEntry<T extends { id?: number }>(
  allLive: readonly RetainedRiderEntry<T>[],
  watchedId: number | null
): RetainedRiderEntry<T> | undefined {
  if (!watchedId) return undefined;
  let heldFallback: RetainedRiderEntry<T> | undefined;
  for (const entry of allLive) {
    if (entry.state.id !== watchedId) continue;
    if (!entry.isStaleGrace) return entry;
    if (!heldFallback) heldFallback = entry;
  }
  return heldFallback;
}

export interface ReverseFallbackInput {
  sameEvent: boolean;
  psRoadId?: number;
  wRoadId?: number;
  psReverse?: boolean;
  watchedReverse?: boolean;
  watchedForwardVec: { fx: number; fz: number } | null;
  riderMotion?: { fx: number; fz: number } | null;
}

export function shouldRejectByReverseFallback(input: ReverseFallbackInput): boolean {
  const {
    sameEvent,
    psRoadId,
    wRoadId,
    psReverse,
    watchedReverse,
    watchedForwardVec,
    riderMotion,
  } = input;

  const hasReliableMovementVectors = Boolean(
    watchedForwardVec &&
      (watchedForwardVec.fx !== 0 || watchedForwardVec.fz !== 0) &&
      riderMotion &&
      (riderMotion.fx !== 0 || riderMotion.fz !== 0)
  );
  if (hasReliableMovementVectors) {
    return false;
  }

  return Boolean(
    !sameEvent &&
      psRoadId !== undefined &&
      wRoadId !== undefined &&
      psRoadId === wRoadId &&
      psReverse !== undefined &&
      watchedReverse !== undefined &&
      psReverse !== watchedReverse
  );
}

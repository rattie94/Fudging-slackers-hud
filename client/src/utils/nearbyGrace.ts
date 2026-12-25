import type { FsNearbyRider } from '../types';

export const NEARBY_VISUAL_GRACE_MS = 2_000;

export interface NearbyGraceEntry {
  rider: FsNearbyRider;
  seenAt: number;
  isStaleGrace: boolean;
}

export interface NearbyGraceState {
  watchedId: number | null;
  entries: Map<number, NearbyGraceEntry>;
}

export interface ReconciledNearbyResult {
  riders: FsNearbyRider[];
  hasRetained: boolean;
  staleIds: number[];
}

export function createNearbyGraceState(): NearbyGraceState {
  return {
    watchedId: null,
    entries: new Map(),
  };
}

export function clearNearbyGraceState(state: NearbyGraceState): void {
  state.entries.clear();
}

export function reconcileNearbyWithGrace(
  state: NearbyGraceState,
  incomingRiders: readonly FsNearbyRider[],
  watchedId: number | null,
  now: number,
  connected = true,
  graceMs = NEARBY_VISUAL_GRACE_MS
): ReconciledNearbyResult {
  if (!connected) {
    state.entries.clear();
    state.watchedId = watchedId;
    return {
      riders: deduplicateFreshRiders(incomingRiders),
      hasRetained: false,
      staleIds: [],
    };
  }

  if (state.watchedId !== null && state.watchedId !== watchedId) {
    state.entries.clear();
  }
  state.watchedId = watchedId;

  const freshRiders = deduplicateFreshRiders(incomingRiders);
  const incomingIds = new Set<number>();

  for (const rider of freshRiders) {
    incomingIds.add(rider.athleteId);
    state.entries.set(rider.athleteId, {
      rider,
      seenAt: now,
      isStaleGrace: false,
    });
  }

  const retained: FsNearbyRider[] = [];
  const staleIds: number[] = [];

  for (const [id, entry] of Array.from(state.entries.entries())) {
    if (incomingIds.has(id)) continue;

    // Never retain the watched rider when its data disappears
    if (entry.rider.isWatching || (watchedId !== null && id === watchedId)) {
      state.entries.delete(id);
      continue;
    }

    const age = now - entry.seenAt;
    if (age >= 0 && age <= graceMs) {
      entry.isStaleGrace = true;
      retained.push(entry.rider);
      staleIds.push(id);
    } else {
      state.entries.delete(id);
    }
  }

  if (retained.length === 0) {
    return { riders: freshRiders, hasRetained: false, staleIds: [] };
  }

  // Preserve exact fresh rider ordering; insert retained riders at their last known gapSec position
  const merged = [...freshRiders];
  retained.sort((a, b) => a.gapSec - b.gapSec);
  for (const r of retained) {
    const idx = merged.findIndex((m) => m.gapSec > r.gapSec);
    if (idx === -1) merged.push(r);
    else merged.splice(idx, 0, r);
  }

  return {
    riders: merged,
    hasRetained: true,
    staleIds,
  };
}

export function pruneExpiredNearbyGrace(
  state: NearbyGraceState,
  currentRiders: readonly FsNearbyRider[],
  now: number,
  graceMs = NEARBY_VISUAL_GRACE_MS
): { changed: boolean; riders: FsNearbyRider[]; hasRetained: boolean } {
  const expiredIds = new Set<number>();
  let remainingRetained = 0;

  for (const [id, entry] of Array.from(state.entries.entries())) {
    if (!entry.isStaleGrace) continue;
    const age = now - entry.seenAt;
    if (age < 0 || age > graceMs) {
      state.entries.delete(id);
      expiredIds.add(id);
    } else {
      remainingRetained++;
    }
  }

  if (expiredIds.size === 0) {
    return {
      changed: false,
      riders: currentRiders as FsNearbyRider[],
      hasRetained: remainingRetained > 0,
    };
  }

  return {
    changed: true,
    riders: currentRiders.filter((r) => !expiredIds.has(r.athleteId)),
    hasRetained: remainingRetained > 0,
  };
}

function deduplicateFreshRiders(riders: readonly FsNearbyRider[]): FsNearbyRider[] {
  const seen = new Set<number>();
  const out: FsNearbyRider[] = [];
  for (const r of riders) {
    if (seen.has(r.athleteId)) continue;
    seen.add(r.athleteId);
    out.push(r);
  }
  return out;
}

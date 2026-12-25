import type { FsNearbyRider } from '../types';

export function getAuthoritativeSignedGapM(
  rider: FsNearbyRider,
  refSpeedMps: number
): number {
  if (rider.isWatching) return 0;
  if (
    typeof rider.gapMeters === 'number' &&
    Number.isFinite(rider.gapMeters) &&
    rider.gapMeters !== 0
  ) {
    return rider.gapMeters;
  }
  return -rider.gapSec * refSpeedMps;
}

export function sliceNearbyWindow(
  riders: readonly FsNearbyRider[],
  watchedId: number,
  slotsAhead = 6,
  slotsBehind = 6
): FsNearbyRider[] {
  if (riders.length === 0) return [];
  const activeIdx = riders.findIndex(
    (r) => Boolean(r.isWatching) || r.athleteId === watchedId
  );
  if (activeIdx === -1) {
    return riders.slice(0, slotsAhead + slotsBehind + 1);
  }
  const start = Math.max(0, activeIdx - slotsAhead);
  const end = Math.min(riders.length, activeIdx + slotsBehind + 1);
  return riders.slice(start, end);
}

export interface PelotonPositionedEntry {
  rider: FsNearbyRider;
  gapM: number;
}

export function splitPelotonRadarOrder(
  riders: readonly FsNearbyRider[],
  watchedId: number,
  refSpeedMps: number
): { ahead: PelotonPositionedEntry[]; behind: PelotonPositionedEntry[] } {
  const activeIdx = riders.findIndex(
    (r) => Boolean(r.isWatching) || r.athleteId === watchedId
  );

  if (activeIdx >= 0) {
    const ahead = riders
      .slice(0, activeIdx)
      .map((rider) => ({
        rider,
        gapM: Math.abs(getAuthoritativeSignedGapM(rider, refSpeedMps)),
      }))
      .reverse();

    const behind = riders.slice(activeIdx + 1).map((rider) => ({
      rider,
      gapM: -Math.abs(getAuthoritativeSignedGapM(rider, refSpeedMps)),
    }));

    return { ahead, behind };
  }

  const ahead: PelotonPositionedEntry[] = [];
  const behind: PelotonPositionedEntry[] = [];
  for (const rider of riders) {
    const gapM = getAuthoritativeSignedGapM(rider, refSpeedMps);
    if (gapM >= 0) ahead.push({ rider, gapM });
    else behind.push({ rider, gapM });
  }
  ahead.reverse();
  return { ahead, behind };
}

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

export const PELOTON_ROW_HEIGHT_PX = 22;

export interface PelotonRowLayoutMetrics {
  columns: 1 | 2 | 3;
  paneWidthPx: number;
  visibleRowsPerCol: number;
  visibleCapacity: number;
  showSpeedCol: boolean;
  showHrCol: boolean;
}

export function computePelotonRowLayoutMetrics(params: {
  widthPx: number;
  heightPx: number;
}): PelotonRowLayoutMetrics {
  const safeW = Number.isFinite(params.widthPx) ? Math.max(240, params.widthPx) : 940;
  const safeH = Number.isFinite(params.heightPx) ? Math.max(80, params.heightPx) : 128;
  const columns: 1 | 2 | 3 = safeW >= 1280 ? 3 : safeW >= 640 ? 2 : 1;
  const paneWidthPx = Math.floor(safeW / columns);
  const visibleRowsPerCol = Math.max(2, Math.floor((safeH - 28) / PELOTON_ROW_HEIGHT_PX));
  return {
    columns,
    paneWidthPx,
    visibleRowsPerCol,
    visibleCapacity: columns * visibleRowsPerCol,
    showSpeedCol: paneWidthPx >= 285,
    showHrCol: paneWidthPx >= 340,
  };
}

export const PELOTON_RIDER_CARD_WIDTH = 74;
export const PELOTON_RIDER_CARD_GAP = 1;
export const PELOTON_STRIP_CENTER_RESERVE_PX = 12 + 4 + PELOTON_RIDER_CARD_WIDTH; // px-1.5 + dividers + center cell
export const PELOTON_EXTRA_BADGE_RESERVE_PX = 24;

export function computePelotonVisibleSideCapacity(params: {
  stripWidthPx: number;
  totalSideRiders: number;
  limitMode?: 'auto' | 'manual';
  manualLimit?: number;
}): number {
  const safeWidth = Number.isFinite(params.stripWidthPx) ? Math.max(0, params.stripWidthPx) : 0;
  const sideWidth = Math.max(0, (safeWidth - PELOTON_STRIP_CENTER_RESERVE_PX) / 2);
  const step = PELOTON_RIDER_CARD_WIDTH + PELOTON_RIDER_CARD_GAP;
  const maxWithoutBadge = Math.max(1, Math.floor((sideWidth + PELOTON_RIDER_CARD_GAP) / step));
  const maxWithBadge = Math.max(
    1,
    Math.floor((sideWidth - PELOTON_EXTRA_BADGE_RESERVE_PX + PELOTON_RIDER_CARD_GAP) / step)
  );
  const autoCapacity =
    params.totalSideRiders > maxWithoutBadge ? maxWithBadge : maxWithoutBadge;
  if (
    params.limitMode === 'manual' &&
    typeof params.manualLimit === 'number' &&
    Number.isFinite(params.manualLimit) &&
    params.manualLimit >= 1
  ) {
    return Math.max(1, Math.min(Math.round(params.manualLimit), autoCapacity));
  }
  return autoCapacity;
}

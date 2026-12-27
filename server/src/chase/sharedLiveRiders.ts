import type { FsNearbyRider } from '../types.js';

export const MAX_SHARED_LIVE_RIDERS = 80;
export const MAX_REST_NEARBY_CANDIDATES = 80;

export interface SharedLiveRiderInput extends FsNearbyRider {
  absDistM?: number;
  isAhead?: boolean;
}

function getEffectiveGapMeters(r: SharedLiveRiderInput, refSpeedMps: number): number {
  if (r.isWatching) return 0;
  if (typeof r.gapMeters === 'number' && Number.isFinite(r.gapMeters)) {
    return r.gapMeters;
  }
  return -r.gapSec * Math.max(5, refSpeedMps);
}

/**
 * Builds the bounded, deduplicated, gap-ordered shared live-rider collection for HUD strips.
 * Keeps up to `maxNonWatched` (default 80) riders with live telemetry balanced around the watched
 * rider (up to half ahead and half behind, filling any remaining budget from the opposite side)
 * plus the watched rider.
 */
export function buildSharedLiveRiders(
  candidates: readonly SharedLiveRiderInput[],
  watchedRow: FsNearbyRider | null | undefined,
  refSpeedMps = 9.5,
  maxNonWatched = MAX_SHARED_LIVE_RIDERS
): FsNearbyRider[] {
  const byId = new Map<number, SharedLiveRiderInput>();
  const watchedId = watchedRow?.athleteId ?? null;

  for (const cand of candidates) {
    if (!cand || !Number.isInteger(cand.athleteId) || cand.athleteId <= 0) continue;
    if (!Number.isFinite(cand.gapSec)) continue;
    if (cand.isWatching || (watchedId !== null && cand.athleteId === watchedId)) continue;

    const existing = byId.get(cand.athleteId);
    if (!existing) {
      byId.set(cand.athleteId, cand);
      continue;
    }
    // Prefer fresh telemetry over stale grace telemetry
    if (existing.isStale && !cand.isStale) {
      byId.set(cand.athleteId, cand);
    } else if (Boolean(existing.isStale) === Boolean(cand.isStale)) {
      const existingDist = existing.absDistM ?? Math.abs(getEffectiveGapMeters(existing, refSpeedMps));
      const nextDist = cand.absDistM ?? Math.abs(getEffectiveGapMeters(cand, refSpeedMps));
      if (nextDist < existingDist) {
        byId.set(cand.athleteId, cand);
      }
    }
  }

  const withGap = Array.from(byId.values()).map((r) => {
    const gapM = getEffectiveGapMeters(r, refSpeedMps);
    const absDistM =
      typeof r.absDistM === 'number' && Number.isFinite(r.absDistM)
        ? r.absDistM
        : Math.abs(gapM);
    const isAhead = typeof r.isAhead === 'boolean' ? r.isAhead : r.gapSec < 0 || gapM > 0;
    return { rider: r, gapM, absDistM, isAhead };
  });

  const aheadClosest = withGap
    .filter((x) => x.isAhead)
    .sort((a, b) => a.absDistM - b.absDistM || a.rider.athleteId - b.rider.athleteId);
  const behindClosest = withGap
    .filter((x) => !x.isAhead)
    .sort((a, b) => a.absDistM - b.absDistM || a.rider.athleteId - b.rider.athleteId);

  const half = Math.floor(maxNonWatched / 2);
  let aheadTake = Math.min(half, aheadClosest.length);
  let behindTake = Math.min(maxNonWatched - aheadTake, behindClosest.length);

  // Fill remaining slots from whichever side still has more live riders
  const remaining = maxNonWatched - (aheadTake + behindTake);
  if (remaining > 0) {
    if (aheadClosest.length > aheadTake) {
      aheadTake += Math.min(remaining, aheadClosest.length - aheadTake);
    } else if (behindClosest.length > behindTake) {
      behindTake += Math.min(remaining, behindClosest.length - behindTake);
    }
  }

  const sanitize = (item: SharedLiveRiderInput): FsNearbyRider => {
    const clean: FsNearbyRider = {
      athleteId: item.athleteId,
      fullName: item.fullName,
      pen: item.pen,
      gapSec: item.gapSec,
      speedKmh: item.speedKmh,
      powerW: item.powerW,
      wkg: item.wkg,
      heartrate: item.heartrate,
      distanceKm: item.distanceKm,
      ...(item.gapMeters !== undefined ? { gapMeters: item.gapMeters } : {}),
      ...(item.avatarUrl ? { avatarUrl: item.avatarUrl } : {}),
      ...(item.activePowerUp ? { activePowerUp: item.activePowerUp } : {}),
      ...(item.isWatching ? { isWatching: true } : {}),
      ...(item.isStale ? { isStale: true } : {}),
      ...(item.freshnessMs !== undefined ? { freshnessMs: item.freshnessMs } : {}),
    };
    return clean;
  };

  // Order ahead from furthest-ahead -> closest-ahead, then watchedRow, then closest-behind -> furthest-behind
  const selectedAhead = aheadClosest
    .slice(0, aheadTake)
    .sort((a, b) => b.absDistM - a.absDistM || a.rider.athleteId - b.rider.athleteId)
    .map((x) => sanitize(x.rider));

  const selectedBehind = behindClosest
    .slice(0, behindTake)
    .map((x) => sanitize(x.rider));

  const result: FsNearbyRider[] = [...selectedAhead];
  if (watchedRow && Number.isInteger(watchedRow.athleteId) && watchedRow.athleteId > 0) {
    result.push(sanitize({ ...watchedRow, isWatching: true, gapSec: 0, gapMeters: 0 }));
  }
  result.push(...selectedBehind);
  return result;
}

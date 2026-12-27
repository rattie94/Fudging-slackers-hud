import type { FsNearbyRider } from '../types.js';
import type { DecodedPlayerState } from '../providers/zwiftProto.js';
import { shouldRejectByReverseFallback } from '../providers/watchedMotion.js';
import {
  isRiderWithinFreeRideLateralBounds,
  LIVE_NEARBY_FEED_MAX_AGE_MS,
  UDP_RIDER_RETENTION_MS,
} from './nearbyFeed.js';

export interface TrackedRiderRecord {
  athleteId: number;
  state: DecodedPlayerState;
  lastPacketAt: number;
  lastSpatialPacketAt: number;
  isStale: boolean;
  motionVec: { x: number; z: number; fx: number; fz: number; seenAt: number } | null;
  side: 'ahead' | 'behind' | null;
  lastFreshAbsDistM: number | null;
  lastFreshGapSec: number | null;
  lastFreshGapMeters: number | null;
}

export interface NearbyEvaluateWatchedContext {
  watchedId: number;
  x: number;
  z: number;
  speedKmh: number;
  distanceM: number;
  roadId?: number;
  altitudeM?: number;
  reverse?: boolean;
  groupId?: number;
  forwardVec: { fx: number; fz: number } | null;
}

export interface EvaluatedRiderEntry {
  athleteId: number;
  gapSec: number;
  gapMeters: number;
  absDistM: number;
  isAhead: boolean;
  isStale: boolean;
  speedKmh: number;
  powerW: number;
  heartrate: number | null;
  distanceKm: number;
  state: DecodedPlayerState;
}

export interface EvaluateNearbyResult {
  allActiveCount: number;
  freshCount: number;
  staleCount: number;
  draftersAhead: number;
  riders: EvaluatedRiderEntry[];
  tacticalRiders: EvaluatedRiderEntry[];
}

export class NearbyRiderTracker {
  private watchedId: number | null = null;
  private worldId: number | null = null;
  private records = new Map<number, TrackedRiderRecord>();
  private prevAheadOrder: number[] = [];
  private prevBehindOrder: number[] = [];

  public clear(): void {
    this.records.clear();
    this.prevAheadOrder = [];
    this.prevBehindOrder = [];
  }

  public setWatchedTarget(watchedId: number | null, worldId?: number | null): void {
    const watchedChanged = this.watchedId !== null && this.watchedId !== watchedId;
    const worldChanged =
      worldId !== undefined && worldId !== null && this.worldId !== null && this.worldId !== worldId;
    if (watchedChanged || worldChanged) {
      this.clear();
    }
    this.watchedId = watchedId;
    if (worldId !== undefined) {
      this.worldId = worldId;
    }
  }

  public ingestPackets(
    states: readonly DecodedPlayerState[],
    now = Date.now(),
    retentionMs = UDP_RIDER_RETENTION_MS,
    freshMs = LIVE_NEARBY_FEED_MAX_AGE_MS
  ): void {
    for (const ps of states) {
      if (!ps.id || ps.id <= 0) continue;
      const existing = this.records.get(ps.id);
      const mergedState = existing ? mergePlayerStates(existing.state, ps) : ps;
      let motionVec = existing?.motionVec ?? null;

      const hasExplicitSpatial = ps.x !== undefined || ps.z !== undefined;
      const hasFreshValidCoords = Boolean(
        ps.x !== undefined &&
          ps.z !== undefined &&
          Number.isFinite(ps.x) &&
          Number.isFinite(ps.z) &&
          !(ps.x === 0 && ps.z === 0)
      );

      if (hasFreshValidCoords) {
        if (motionVec) {
          const dx = ps.x! - motionVec.x;
          const dz = ps.z! - motionVec.z;
          const step = Math.hypot(dx, dz);
          if (step >= 80) {
            motionVec = { x: ps.x!, z: ps.z!, fx: dx / step, fz: dz / step, seenAt: now };
          } else {
            motionVec = { ...motionVec, seenAt: now };
          }
        } else {
          motionVec = { x: ps.x!, z: ps.z!, fx: 0, fz: 0, seenAt: now };
        }
      } else if (hasExplicitSpatial) {
        // Explicit invalid/reset spatial coordinates clear stale motion vector
        motionVec = null;
      }

      const lastSpatialPacketAt = hasFreshValidCoords
        ? now
        : hasExplicitSpatial
          ? 0
          : (existing?.lastSpatialPacketAt ?? 0);

      this.records.set(ps.id, {
        athleteId: ps.id,
        state: mergedState,
        lastPacketAt: now,
        lastSpatialPacketAt,
        isStale: now - lastSpatialPacketAt > freshMs,
        motionVec,
        side: existing?.side ?? null,
        lastFreshAbsDistM: existing?.lastFreshAbsDistM ?? null,
        lastFreshGapSec: existing?.lastFreshGapSec ?? null,
        lastFreshGapMeters: existing?.lastFreshGapMeters ?? null,
      });
    }

    this.prune(now, retentionMs, freshMs);
  }

  public prune(
    now = Date.now(),
    retentionMs = UDP_RIDER_RETENTION_MS,
    freshMs = LIVE_NEARBY_FEED_MAX_AGE_MS
  ): void {
    for (const [id, rec] of this.records.entries()) {
      const age = now - rec.lastPacketAt;
      if (age < 0 || age > retentionMs) {
        this.records.delete(id);
        continue;
      }
      const spatialAge = now - rec.lastSpatialPacketAt;
      rec.isStale = rec.lastSpatialPacketAt === 0 || spatialAge < 0 || spatialAge > freshMs;
      if (rec.motionVec && now - rec.motionVec.seenAt > retentionMs) {
        rec.motionVec = null;
      }
    }
  }

  public getRecord(athleteId: number): TrackedRiderRecord | undefined {
    return this.records.get(athleteId);
  }

  public size(): number {
    return this.records.size;
  }

  public evaluate(
    ctx: NearbyEvaluateWatchedContext,
    now = Date.now(),
    retentionMs = UDP_RIDER_RETENTION_MS,
    freshMs = LIVE_NEARBY_FEED_MAX_AGE_MS
  ): EvaluateNearbyResult {
    this.setWatchedTarget(ctx.watchedId);
    this.prune(now, retentionMs, freshMs);

    const refSpeedMps = ctx.speedKmh > 5 ? ctx.speedKmh / 3.6 : 9.5;
    const sameRoadCount =
      ctx.roadId !== undefined && ctx.roadId > 0
        ? Array.from(this.records.values()).filter(
            (r) => r.athleteId !== ctx.watchedId && r.state.roadId === ctx.roadId
          ).length
        : 0;
    const filterByRoadId = ctx.roadId !== undefined && ctx.roadId > 0 && sameRoadCount >= 3;

    const SIDE_DEADBAND_M = 5.5;
    const ORDER_DEADBAND_M = 2.0;

    let freshCount = 0;
    let staleCount = 0;
    let draftersAhead = 0;
    const aheadPool: EvaluatedRiderEntry[] = [];
    const behindPool: EvaluatedRiderEntry[] = [];

    for (const rec of this.records.values()) {
      const id = rec.athleteId;
      if (id === ctx.watchedId) continue;

      const ps = rec.state;
      if (ps.justWatching === 1) continue;

      const hasCoords = Boolean(
        ps.x !== undefined && ps.z !== undefined && !(ps.x === 0 && ps.z === 0)
      );
      const rawSepM = hasCoords
        ? Math.hypot((ps.x! - ctx.x) / 100, (ps.z! - ctx.z) / 100)
        : Infinity;

      if (
        filterByRoadId &&
        rawSepM > 280 &&
        ps.roadId !== undefined &&
        ps.roadId > 0 &&
        ps.roadId !== ctx.roadId
      ) {
        continue;
      }

      const rm = rec.motionVec;
      if (ctx.forwardVec && rm && (rm.fx !== 0 || rm.fz !== 0)) {
        const dirDot = rm.fx * ctx.forwardVec.fx + rm.fz * ctx.forwardVec.fz;
        if (dirDot < -0.5) continue;
      }

      const sameEvent = Boolean(
        ctx.groupId && ps.groupId && ctx.groupId === ps.groupId && ctx.distanceM > 0 && ps.distance
      );
      const useSpatial = hasCoords && (!sameEvent || rawSepM <= 80);

      let gapSec = 0;
      let absDistM = 0;
      let isAhead = false;

      if (!useSpatial && sameEvent && ps.distance !== undefined) {
        const diffM = ctx.distanceM - ps.distance;
        gapSec = Math.round(diffM / refSpeedMps);
        absDistM = Math.abs(diffM);
        isAhead = diffM < 0;
      } else if (hasCoords) {
        const dxM = (ps.x! - ctx.x) / 100;
        const dzM = (ps.z! - ctx.z) / 100;
        const sepM = rawSepM;

        if (
          shouldRejectByReverseFallback({
            sameEvent,
            psRoadId: ps.roadId,
            wRoadId: ctx.roadId,
            psReverse: ps.reverse,
            watchedReverse: ctx.reverse,
            watchedForwardVec: ctx.forwardVec,
            riderMotion: rm,
          })
        ) {
          continue;
        }

        const maxSepM = sameEvent ? 800 : 220;
        if (sepM > maxSepM) continue;

        if (
          ctx.altitudeM !== undefined &&
          ps.altitudeM !== undefined &&
          sepM < 45 &&
          Math.abs(ps.altitudeM - ctx.altitudeM) > 15
        ) {
          continue;
        }

        const powerW = ps.power ?? 0;
        if (ctx.speedKmh > 12 && (ps.speedKmh ?? 0) < 1.5 && powerW === 0 && sepM > 15) {
          continue;
        }

        if (ctx.forwardVec) {
          const alongM = dxM * ctx.forwardVec.fx + dzM * ctx.forwardVec.fz;
          const lateralM = Math.abs(-dxM * ctx.forwardVec.fz + dzM * ctx.forwardVec.fx);
          if (!isRiderWithinFreeRideLateralBounds(sepM, alongM, lateralM, sameEvent)) {
            continue;
          }
          isAhead = alongM > 0;
          absDistM = sepM < 40 ? Math.abs(alongM) : sepM;
          if (!rec.isStale && alongM >= 0.5 && alongM <= 12 && lateralM <= 2.5) {
            draftersAhead++;
          }
        } else {
          absDistM = sepM;
          isAhead = id % 2 === 0;
        }

        const magSec = Math.round(absDistM / refSpeedMps);
        gapSec = isAhead ? -magSec : magSec;
      } else {
        absDistM = 50;
        gapSec = 0;
        isAhead = false;
      }

      if (rec.isStale) {
        staleCount++;
      } else {
        freshCount++;
      }

      let side: 'ahead' | 'behind';
      let finalAbsDistM = absDistM;
      let finalGapSec = gapSec;
      let finalGapMeters: number;

      if (
        rec.isStale &&
        rec.side !== null &&
        rec.lastFreshAbsDistM !== null &&
        rec.lastFreshGapSec !== null &&
        rec.lastFreshGapMeters !== null
      ) {
        // Freeze last fresh side, distance, and gap so stale coordinates cannot affect rankings
        side = rec.side;
        finalAbsDistM = rec.lastFreshAbsDistM;
        finalGapSec = rec.lastFreshGapSec;
        finalGapMeters = rec.lastFreshGapMeters;
      } else {
        if (rec.side === 'ahead') {
          side = !isAhead && absDistM > SIDE_DEADBAND_M ? 'behind' : 'ahead';
        } else if (rec.side === 'behind') {
          side = isAhead && absDistM > SIDE_DEADBAND_M ? 'ahead' : 'behind';
        } else {
          side = isAhead ? 'ahead' : 'behind';
        }
        rec.side = side;
        finalGapMeters = Number((side === 'ahead' ? absDistM : -absDistM).toFixed(1));
        if (!rec.isStale) {
          rec.lastFreshAbsDistM = absDistM;
          rec.lastFreshGapSec = finalGapSec;
          rec.lastFreshGapMeters = finalGapMeters;
        }
      }

      const entry: EvaluatedRiderEntry = {
        athleteId: id,
        gapSec: finalGapSec,
        gapMeters: finalGapMeters,
        absDistM: finalAbsDistM,
        isAhead: side === 'ahead',
        isStale: rec.isStale,
        speedKmh: ps.speedKmh ?? 0,
        powerW: ps.power ?? 0,
        heartrate: ps.heartrate && ps.heartrate > 0 ? ps.heartrate : null,
        distanceKm: Number(((ps.distance ?? 0) / 1000).toFixed(1)),
        state: ps,
      };

      if (side === 'ahead') aheadPool.push(entry);
      else behindPool.push(entry);
    }

    const stabilize = (
      pool: EvaluatedRiderEntry[],
      prevOrder: number[]
    ): EvaluatedRiderEntry[] => {
      const sorted = [...pool].sort((a, b) => a.absDistM - b.absDistM || a.athleteId - b.athleteId);
      const byId = new Map(sorted.map((r) => [r.athleteId, r]));
      const ordered: EvaluatedRiderEntry[] = prevOrder
        .map((id) => byId.get(id))
        .filter((r): r is EvaluatedRiderEntry => Boolean(r));
      const seen = new Set(ordered.map((r) => r.athleteId));
      for (const r of sorted) {
        if (!seen.has(r.athleteId)) {
          const idx = ordered.findIndex((x) => x.absDistM > r.absDistM);
          if (idx === -1) ordered.push(r);
          else ordered.splice(idx, 0, r);
        }
      }
      let swapped = true;
      let guard = 0;
      while (swapped && guard++ < ordered.length * 2) {
        swapped = false;
        for (let i = 0; i < ordered.length - 1; i++) {
          if (ordered[i + 1].absDistM < ordered[i].absDistM - ORDER_DEADBAND_M) {
            const tmp = ordered[i];
            ordered[i] = ordered[i + 1];
            ordered[i + 1] = tmp;
            swapped = true;
          }
        }
      }
      return ordered;
    };

    const stabilizedAhead = stabilize(aheadPool, this.prevAheadOrder);
    const stabilizedBehind = stabilize(behindPool, this.prevBehindOrder);
    this.prevAheadOrder = stabilizedAhead.map((r) => r.athleteId);
    this.prevBehindOrder = stabilizedBehind.map((r) => r.athleteId);

    const riders = [...[...stabilizedAhead].reverse(), ...stabilizedBehind];
    const tacticalRiders = riders.filter((r) => !r.isStale);

    return {
      allActiveCount: riders.length,
      freshCount,
      staleCount,
      draftersAhead,
      riders,
      tacticalRiders,
    };
  }
}

export function toFsNearbyRider(
  entry: EvaluatedRiderEntry,
  fullName: string,
  pen: string,
  weightKg: number,
  avatarUrl: string | null = null,
  activePowerUp: FsNearbyRider['activePowerUp'] = null
): FsNearbyRider {
  return {
    athleteId: entry.athleteId,
    fullName,
    pen,
    gapSec: entry.gapSec,
    gapMeters: entry.gapMeters,
    speedKmh: entry.speedKmh,
    powerW: entry.powerW,
    wkg: entry.powerW > 0 ? Number((entry.powerW / weightKg).toFixed(1)) : 0,
    heartrate: entry.heartrate,
    distanceKm: entry.distanceKm,
    avatarUrl,
    activePowerUp,
    isWatching: false,
    ...(entry.isStale ? { isStale: true } : {}),
  };
}

function mergePlayerStates(
  prev: DecodedPlayerState,
  incoming: DecodedPlayerState
): DecodedPlayerState {
  const merged: DecodedPlayerState = { ...prev };
  for (const [key, val] of Object.entries(incoming) as Array<
    [keyof DecodedPlayerState, DecodedPlayerState[keyof DecodedPlayerState]]
  >) {
    if (val !== undefined) {
      (merged as Record<string, unknown>)[key] = val;
    }
  }
  return merged;
}

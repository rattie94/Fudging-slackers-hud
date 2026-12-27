import { zwiftRoadGraph } from './zwiftRoadGraph.js';
import type { ChaseEngine } from '../chase/engine.js';
import type {
  PelotonGroup,
  PelotonRadarDot,
  FsAthlete,
  FsGroup,
  FsNearbyRider,
  ZwiftEventInfo,
  ZwiftEventSubgroup,
} from '../types.js';
import { decodePlayerState, type DecodedPlayerState } from './zwiftProto.js';
import { ZwiftGameRelay, type ZwiftRelayStatus } from './zwiftRelay.js';
import { findZwiftRoute } from './routeCatalog.js';
import { computePenSchedule, formatOsloTime, parseZwiftUtcIso } from './eventTime.js';
import { buildUniversalEventContext } from './universalEvent.js';
import { resolveAutoWatchTarget } from './autoWatchTarget.js';
import { computeRiderRouteProgress } from './routeProgress.js';
import {
  selectWatchedUdpEntry,
  updateWatchedMotionFromSample,
} from './watchedMotion.js';
import { isNearbyDiagEnabled, nearbyDiag } from '../diag/nearbyDiag.js';
import { roadSegmentDiag } from '../diag/roadSegmentDiag.js';
import {
  filterFreshAndHeldUdpRiders,
  LIVE_NEARBY_FEED_MAX_AGE_MS,
  selectRestNearbyFallback,
  shouldApplyRestNearbySnapshot,
  shouldPollRestNearby,
  UDP_RIDER_RETENTION_MS,
} from '../chase/nearbyFeed.js';
import { NearbyRiderTracker, toFsNearbyRider } from '../chase/nearbyTracker.js';
import {
  buildSharedLiveRiders,
  MAX_REST_NEARBY_CANDIDATES,
  MAX_SHARED_LIVE_RIDERS,
} from '../chase/sharedLiveRiders.js';

const ZWIFT_AUTH_URL =
  'https://secure.zwift.com/auth/realms/zwift/protocol/openid-connect/token';
const ZWIFT_HOST = 'https://us-or-rly101.zwift.com';
const ZWIFT_API_BASE = `${ZWIFT_HOST}/api`;

const WORLD_NAMES: Record<number, string> = {
  1: 'Watopia',
  2: 'Richmond',
  3: 'London',
  4: 'New York',
  5: 'Innsbruck',
  6: 'Bologna',
  7: 'Yorkshire',
  8: 'Crit City',
  9: 'Makuri Islands',
  10: 'France',
  11: 'Paris',
  13: 'Scotland',
};

const WORLD_ID_BY_NAME: Record<string, number> = Object.fromEntries(
  Object.entries(WORLD_NAMES).map(([id, name]) => [name.toLowerCase(), Number(id)])
);

export function resolveActiveRouteWorldId(
  routeWorldName: string | undefined,
  relayWorldId: number | undefined
): number | undefined {
  const routeWorldId = WORLD_ID_BY_NAME[(routeWorldName || '').trim().toLowerCase()];
  if (routeWorldId !== undefined) return routeWorldId;
  return relayWorldId && relayWorldId > 0 ? relayWorldId : undefined;
}

export function isUdpRouteProgressFresh(
  lastUdp:
    | { id: number; distanceM: number; updatedAt: number; hasRoutePosition?: boolean }
    | null
    | undefined,
  watchedId: number,
  restDistanceM: number | undefined,
  nowMs: number
): boolean {
  return Boolean(
    lastUdp &&
      lastUdp.id === watchedId &&
      lastUdp.hasRoutePosition !== false &&
      nowMs - lastUdp.updatedAt < 5_000 &&
      (restDistanceM === undefined || lastUdp.distanceM >= restDistanceM)
  );
}

interface ZwiftTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
}

export interface ZwiftLoginRequest {
  username: string;
  password: string;
  monitorUsername?: string;
  monitorPassword?: string;
}

function parseZwiftWeightKg(
  p?: { weight?: number | null; weightInGrams?: number | null } | null
): number | null {
  const raw = (p?.weight && p.weight > 0 ? p.weight : p?.weightInGrams) ?? 0;
  if (!raw || raw <= 0) return null;
  const kg = raw > 300 ? raw / 1000 : raw;
  return kg >= 20 && kg <= 250 ? Number(kg.toFixed(1)) : null;
}

export class ZwiftApiProvider {
  private mainTokens: ZwiftTokens | null = null;
  private monitorTokens: ZwiftTokens | null = null;
  private monitorProfileId: number | null = null;
  private lastCredentials: ZwiftLoginRequest | null = null;
  private mainRefreshPromise: Promise<ZwiftTokens> | null = null;
  private monitorRefreshPromise: Promise<ZwiftTokens> | null = null;
  private lastMonitorHealAt = 0;
  private profile: {
    id: number;
    firstName: string;
    lastName: string;
    weight?: number;
    weightInGrams?: number;
    ftp?: number;
    worldId?: number;
    imageSrc?: string;
  } | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private activeEvent: ZwiftEventInfo | null = null;
  private chaserSubgroupId: number | null = null;
  private targetSubgroupId: number | null = null;
  private lastRiderSample: { distance: number; ts: number } | null = null;
  private watchMode: 'auto' | 'self' | number = 'auto';
  private activeWatchedId: number | null = null;
  private activeWatchedName: string | null = null;
  private lastAutoWatchId: number | null = null;
  private autoSelfConfirmCount = 0;
  private lastAutoWatchPollAt = 0;
  private lastStalePosPollAt = 0;
  private nearbyTracker = new NearbyRiderTracker();
  private lastHysteresisWatchId: number | null = null;
  private gameRelay: ZwiftGameRelay;
  private lastRelayBroadcastTs = 0;
  private lastUdpRelayPacketAt = 0;
  private lastRelayNearbyCount = 0;
  private lastRestNearbyPollAt = 0;
  private lastRestNearbyFetchedAt = 0;
  private lastRestNearbyRiders: FsNearbyRider[] = [];
  private lastRestSharedRiders: FsNearbyRider[] = [];
  private worldCountCache = new Map<number, { count: number; fetchedAt: number }>();
  private lastWatchedPos: { id: number; x: number; z: number } | null = null;
  private lastWatchedRestState: { id: number; state: DecodedPlayerState; updatedAt: number } | null = null;
  private watchedForwardVec: { fx: number; fz: number } | null = null;
  private watchedTrail: Array<{ x: number; z: number }> = [];
  private profileLookupQueue: number[] = [];
  private profileLookupInFlight = new Set<number>();
  private profileQueueTimer: NodeJS.Timeout | null = null;
  private profileCache = new Map<
    number,
    {
      id: number;
      firstName: string;
      lastName: string;
      fullName: string;
      weightKg: number | null;
      ftp: number | null;
      zFtp?: number | null;
      racingScore?: number | null;
      category?: string | null;
      fetchedAtMs?: number;
      avatarUrl: string | null;
    }
  >();
  private riderWorldCache = new Map<number, { worldId: number | null; eventSubgroupId?: number; checkedAt: number }>();
  private subgroupEntrantsCache = new Map<
    number,
    {
      fetchedAt: number;
      entrants: Array<{ id: number; fullName: string; weightKg: number | null }>;
    }
  >();
  private subgroupRouteCache = new Map<
    number,
    {
      fetchedAt: number;
      routeId?: number;
      name?: string;
      subgroupLabel?: string;
      distanceInMeters?: number;
      laps?: number;
      eventId?: number;
      eventInfo?: ZwiftEventInfo;
    }
  >();
  private lastAutoResolvedSubgroupId: number | null = null;
  private autoResolvedEventId: number | null = null;
  private dropinCache: {
    fetchedAt: number;
    byWorld: Map<
      number,
      Array<{
        playerId: number;
        fullName: string;
        distanceM: number;
        x?: number;
        z?: number;
        weightKg: number | null;
      }>
    >;
  } | null = null;
  private nearbyStateCache = new Map<
    number,
    {
      st: NonNullable<Awaited<ReturnType<ZwiftApiProvider['fetchRelayPlayerState']>>>;
      fetchedAt: number;
    }
  >();
  private lastUdpWatched: {
    id: number;
    distanceM: number;
    state: DecodedPlayerState;
    updatedAt: number;
    hasRoutePosition: boolean;
  } | null = null;
  private riderPowerUps = new Map<
    number,
    {
      id: 'aero' | 'feather' | 'draft' | 'anvil' | 'ghost' | 'steamroller' | 'burrito';
      startedAt: number;
      durationSec: number;
    }
  >();

  private resolveRiderPowerUp(
    riderId: number,
    activePu: DecodedPlayerState['activePowerUp'],
    now: number
  ): {
    id: 'aero' | 'feather' | 'draft' | 'anvil' | 'ghost' | 'steamroller' | 'burrito';
    remainingSec: number;
    durationSec: number;
  } | null {
    const DURATIONS: Record<
      'aero' | 'feather' | 'draft' | 'anvil' | 'ghost' | 'steamroller' | 'burrito',
      number
    > = {
      aero: 15,
      feather: 30,
      draft: 30,
      anvil: 30,
      ghost: 10,
      steamroller: 30,
      burrito: 10,
    };

    if (!activePu) {
      this.riderPowerUps.delete(riderId);
      return null;
    }

    const existing = this.riderPowerUps.get(riderId);
    if (!existing || existing.id !== activePu || now - existing.startedAt > existing.durationSec * 1000 + 2000) {
      const durationSec = DURATIONS[activePu];
      const entry = { id: activePu, startedAt: now, durationSec };
      this.riderPowerUps.set(riderId, entry);
      return { id: activePu, remainingSec: durationSec, durationSec };
    }

    const elapsedSec = (now - existing.startedAt) / 1000;
    const remainingSec = Math.max(0, Number((existing.durationSec - elapsedSec).toFixed(1)));
    if (remainingSec <= 0) {
      this.riderPowerUps.delete(riderId);
      return null;
    }
    return { id: existing.id, remainingSec, durationSec: existing.durationSec };
  }

  constructor(private engine: ChaseEngine, private onBroadcast: () => void) {
    this.gameRelay = new ZwiftGameRelay(
      (states) => this.handleRelayPlayerStates(states),
      (chats) => {
        for (const c of chats) {
          this.engine.addChatMessage({ from: c.from, message: c.message });
        }
        this.onBroadcast();
      }
    );
  }

  public getRelayStatus(): ZwiftRelayStatus {
    return this.gameRelay.getStatus();
  }

  private enqueueProfileLookup(riderId: number, priority = false) {
    if (
      riderId <= 0 ||
      this.profileCache.has(riderId) ||
      this.profileLookupInFlight.has(riderId)
    ) {
      return;
    }
    const existingIdx = this.profileLookupQueue.indexOf(riderId);
    if (existingIdx >= 0) {
      if (priority && existingIdx > 0) {
        this.profileLookupQueue.splice(existingIdx, 1);
        this.profileLookupQueue.unshift(riderId);
      }
      return;
    }
    if (priority) {
      this.profileLookupQueue.unshift(riderId);
      if (this.profileLookupQueue.length > 150) {
        this.profileLookupQueue.pop();
      }
    } else if (this.profileLookupQueue.length < 150) {
      this.profileLookupQueue.push(riderId);
    }
    if (!this.profileQueueTimer) {
      this.profileQueueTimer = setInterval(() => {
        void this.drainProfileLookupQueue();
      }, 300);
    }
  }

  private async drainProfileLookupQueue() {
    if (!this.mainTokens && !this.monitorTokens) {
      this.profileLookupQueue = [];
      if (this.profileQueueTimer) {
        clearInterval(this.profileQueueTimer);
        this.profileQueueTimer = null;
      }
      return;
    }
    const batch = this.profileLookupQueue.splice(0, 3);
    if (batch.length === 0) {
      if (this.profileQueueTimer) {
        clearInterval(this.profileQueueTimer);
        this.profileQueueTimer = null;
      }
      return;
    }
    await Promise.all(
      batch.map(async (id) => {
        this.profileLookupInFlight.add(id);
        try {
          await this.getCachedProfile(id);
        } finally {
          this.profileLookupInFlight.delete(id);
        }
      })
    );
  }

  private handleRelayPlayerStates(incoming: DecodedPlayerState[]) {
    const now = Date.now();
    const rosterIds = new Set(this.engine.getRoster().map((r) => r.id));

    this.nearbyTracker.ingestPackets(incoming, now);
    for (const ps of incoming) {
      if (!ps.id || ps.id <= 0) continue;
      if (rosterIds.has(ps.id)) {
        this.engine.recordLiveRiderState({
          riderId: ps.id,
          distanceM: ps.distance ?? 0,
          eventDistanceM: ps.eventDistanceM,
          laps: ps.laps,
          reverse: ps.reverse,
          speedKmh: ps.speedKmh ?? 0,
          powerW: ps.power ?? 0,
          timeSec: ps.timeSec ?? 0,
          worldTime: ps.worldTime,
          eventSubgroupId: ps.groupId,
          x: ps.x,
          z: ps.z,
          updatedAtMs: now,
        });
      }
      this.enqueueProfileLookup(ps.id);
    }

    if (rosterIds.size > 0) {
      this.engine.recomputeLiveGap(now);
    }

    // 4 Hz (250ms) live UDP broadcast so rider pin & sprint progress bar update smoothly in real time
    if (now - this.lastRelayBroadcastTs < 250) return;
    this.lastRelayBroadcastTs = now;

    const allLive = filterFreshAndHeldUdpRiders(
      this.gameRelay.getLiveStates(),
      now,
      UDP_RIDER_RETENTION_MS,
      LIVE_NEARBY_FEED_MAX_AGE_MS
    );
    if (this.gameRelay.getLiveStates().length === 0) {
      this.nearbyTracker.clear();
    }
    if (allLive.length === 0) {
      this.lastRelayNearbyCount = 0;
      nearbyDiag.record('relay_allLive_empty', { liveStatesSize: this.gameRelay.getLiveStates().length }, 'relay_allLive_empty');
      return;
    }
    if (allLive.some((e) => !e.isStaleGrace)) {
      this.lastUdpRelayPacketAt = now;
    }

    if (this.watchMode === 'auto' && this.profile?.id) {
      const selfUdpEntry = allLive.find(
        (e) => !e.isStaleGrace && e.state.id === this.profile!.id
      );
      if (selfUdpEntry && selfUdpEntry.state.watchingRiderId !== undefined) {
        const nextWatch = resolveAutoWatchTarget(
          this.profile.id,
          selfUdpEntry.state.watchingRiderId,
          this.lastAutoWatchId,
          this.autoSelfConfirmCount
        );
        this.lastAutoWatchId = nextWatch.lastAutoWatchId;
        this.autoSelfConfirmCount = nextWatch.selfConfirmCount;
        if (nextWatch.targetRiderId !== this.activeWatchedId) {
          this.activeWatchedId = nextWatch.targetRiderId;
          (this as any).lastAutoUdpRouteId = null;
          this.lastWatchedRestState = null;
          this.lastWatchedPos = null;
          this.watchedForwardVec = null;
          this.lastRestNearbyRiders = [];
          this.lastRestSharedRiders = [];
          this.lastRestNearbyFetchedAt = 0;
          if (now - this.lastAutoWatchPollAt >= 400) {
            this.lastAutoWatchPollAt = now;
            void this.pollOnce();
          }
        }
      }
    }

    const watchedId = this.activeWatchedId ?? this.profile?.id ?? null;
    const watchedUdpEntry = selectWatchedUdpEntry(allLive, watchedId);
    const watchedUdp = watchedUdpEntry?.state;
    const watchedUdpIsFresh = Boolean(watchedUdpEntry && !watchedUdpEntry.isStaleGrace);
    const watchedRest =
      watchedId && this.lastWatchedRestState?.id === watchedId
        ? this.lastWatchedRestState.state
        : undefined;
    const watchedEntry = watchedUdp ?? watchedRest;
    const watchedPosTs = watchedUdpEntry?.receivedAt ?? this.lastWatchedRestState?.updatedAt ?? now;

    // Feed real-time 0-lag UDP distance, altitude, grade & route position directly into the engine!
    const hasUdpRoutePos = Boolean(
      watchedUdp &&
        watchedUdp.distance !== undefined &&
        watchedUdp.roadId !== undefined &&
        watchedUdp.roadTime !== undefined
    );
    const isOutOfOrderUdp = Boolean(
      watchedUdp &&
        watchedId &&
        this.lastUdpWatched &&
        this.lastUdpWatched.id === watchedId &&
        this.lastUdpWatched.state.worldTime !== undefined &&
        watchedUdp.worldTime !== undefined &&
        BigInt(watchedUdp.worldTime) < BigInt(this.lastUdpWatched.state.worldTime)
    );
    if (
      watchedUdp &&
      watchedUdpIsFresh &&
      watchedId &&
      !hasUdpRoutePos &&
      (watchedUdp.power !== undefined || watchedUdp.speedKmh !== undefined) &&
      (!this.lastUdpWatched ||
        this.lastUdpWatched.id !== watchedId ||
        !this.lastUdpWatched.hasRoutePosition ||
        now - this.lastUdpWatched.updatedAt > 3_000) &&
      now - this.lastStalePosPollAt >= 2_500
    ) {
      this.lastStalePosPollAt = now;
      void this.pollOnce();
    }
    if (watchedUdp && watchedUdpIsFresh && watchedId && watchedUdp.distance !== undefined && !isOutOfOrderUdp) {
      this.lastUdpWatched = {
        id: watchedId,
        distanceM: watchedUdp.distance,
        state: watchedUdp,
        updatedAt: now,
        hasRoutePosition: hasUdpRoutePos,
      };
      const inEventNow = Boolean(
        this.engine.getStatus().zwiftUser?.activeEventId || (watchedUdp.groupId ?? 0) > 0
      );
      const rawUdpKm =
        inEventNow && watchedUdp.eventDistanceM !== undefined && watchedUdp.eventDistanceM > 0
          ? Number((watchedUdp.eventDistanceM / 1000).toFixed(3))
          : Number((watchedUdp.distance / 1000).toFixed(3));
      if (watchedUdp.altitudeM !== undefined) {
        this.engine.recordLiveElevation(rawUdpKm, watchedUdp.altitudeM, watchedId);
      }
      void zwiftRoadGraph.ensureLoaded();
      if (watchedUdp.routeId && watchedUdp.routeId > 0 && (this as any).lastAutoUdpRouteId !== watchedUdp.routeId) {
        (this as any).lastAutoUdpRouteId = watchedUdp.routeId;
        this.engine.applyZwiftRoute({ id: watchedUdp.routeId }, undefined, undefined, false, inEventNow);
      }
      const activeUdpWorldId = resolveActiveRouteWorldId(
        this.engine.getTelemetry().route.worldName,
        this.gameRelay.getStatus().worldId
      );
      const graphLoc = zwiftRoadGraph.locateRiderOnRoute({ routeId: watchedUdp.routeId, routeName: this.engine.getTelemetry().route.routeName, worldId: activeUdpWorldId, roadId: watchedUdp.roadId, roadTime: watchedUdp.roadTime, reverse: watchedUdp.reverse, riderId: watchedId });
      const gpsMatch = graphLoc ? { lapKmPos: graphLoc.lapKmPos, isInLeadIn: graphLoc.isInLeadIn } :
        watchedUdp.x !== undefined && watchedUdp.z !== undefined
          ? this.engine.recordLiveGpsPosition(watchedUdp.x, watchedUdp.z, watchedId)
          : null;
      const isWatchingOtherNow = Boolean(this.profile && watchedId !== this.profile.id);
      const freshLoopMeta = this.engine.getRouteLoopMeta();
      const {
        routeProgressKm,
        routeProgressTotalKm,
        totalKm,
        effectiveRiddenKm,
        nextTotalKm,
        lapNumber,
        isInLeadIn,
      } = computeRiderRouteProgress({
        rawKm: rawUdpKm,
        courseTotalKm: this.engine.getConfig().courseTotalKm,
        loopMeta: freshLoopMeta,
        gpsMatch,
        hasGraphLoc: Boolean(graphLoc),
        preferGraphLocOnLap1: false,
        laps: watchedUdp.laps,
        isWatchingOther: isWatchingOtherNow,
        inEventNow,
      });
      this.engine.setActiveLapMode(lapNumber, isInLeadIn);
      this.engine.setRouteProgress(routeProgressKm, routeProgressTotalKm);
      const roadSegEval = zwiftRoadGraph.evaluateNextSegments({
        routeId: watchedUdp.routeId,
        routeName: this.engine.getTelemetry().route.routeName,
        worldId: activeUdpWorldId,
        roadId: watchedUdp.roadId,
        roadTime: watchedUdp.roadTime,
        reverse: watchedUdp.reverse,
        riderId: watchedId,
        speedKmh: watchedUdp.speedKmh ?? this.engine.getConfig().speedKmh,
        currentLap: lapNumber,
      });
      roadSegmentDiag.record(
        'zwift_feed',
        {
          source: 'udp',
          riderId: watchedId,
          routeId: watchedUdp.routeId ?? null,
          routeName: this.engine.getTelemetry().route.routeName,
          activeWorldId: activeUdpWorldId ?? null,
          roadId: watchedUdp.roadId ?? null,
          roadTime: watchedUdp.roadTime ?? null,
          reverse: Boolean(watchedUdp.reverse),
          lapNumber,
          resultPresent: Boolean(roadSegEval),
        },
        `feed:udp:${watchedId}`,
        `udp:${Boolean(roadSegEval)}:${watchedUdp.routeId ?? 0}:${this.engine.getTelemetry().route.routeName}:${activeUdpWorldId ?? 0}:${watchedUdp.roadId ?? ''}`
      );
      this.engine.setRoadSegmentEvaluation(roadSegEval, now);
      const remainingKm =
        totalKm > 0 ? Number(Math.max(0, totalKm - effectiveRiddenKm).toFixed(3)) : 0;
      const courseConfig = this.engine.getConfig();
      const courseRemainingKm = courseConfig.courseKmLocked
        ? Number(Math.max(0, courseConfig.courseTotalKm - rawUdpKm).toFixed(3))
        : remainingKm;
      const cfgPatch: Partial<ReturnType<ChaseEngine['getConfig']>> = {
        courseKm: courseRemainingKm,
        ...(!courseConfig.courseKmLocked && nextTotalKm !== undefined
          ? { courseTotalKm: nextTotalKm }
          : {}),
        ...(watchedUdp.power !== undefined ? { powerW: watchedUdp.power } : {}),
        ...(watchedUdp.speedKmh !== undefined ? { speedKmh: watchedUdp.speedKmh } : {}),
      };
      this.engine.updateConfig(cfgPatch);

      if (watchedUdp.climbing !== undefined) {
        this.engine.setRouteMeta({ climbingM: watchedUdp.climbing });
      }
      const curWatching = this.engine.getTelemetry().watching;
      if (curWatching.id === watchedId) {
        this.engine.setWatching({
          ...curWatching,
          state: {
            ...curWatching.state,
            power: watchedUdp.power ?? curWatching.state.power,
            speed: watchedUdp.speedKmh ?? curWatching.state.speed,
            heartrate: watchedUdp.heartrate ?? curWatching.state.heartrate,
            cadence:
              watchedUdp.cadenceRpm !== undefined &&
              (watchedUdp.cadenceRpm > 0 || (watchedUdp.power ?? 0) === 0)
                ? watchedUdp.cadenceRpm
                : curWatching.state.cadence,
            distanceKm: rawUdpKm,
            elapsedSec: watchedUdp.timeSec ?? curWatching.state.elapsedSec,
            grade: this.engine.getTelemetry().route.gradePct,
          },
        });
      }
    }

    const tel = this.engine.getTelemetry();

    const wDist = watchedEntry?.distance ?? tel.watching.state.distanceKm * 1000;
    const wSpeedKmh = watchedEntry?.speedKmh ?? tel.watching.state.speed;
    const refSpeedMps = wSpeedKmh > 5 ? wSpeedKmh / 3.6 : 9.5;
    const wGroup = watchedEntry?.groupId ?? tel.watching.state.eventSubgroupId;

    let wx = watchedUdp?.x ?? watchedRest?.x;
    let wz = watchedUdp?.z ?? watchedRest?.z;
    // Do NOT invent a fake position from random riders on Shard 0 if we don't yet have the
    // watched rider's actual coordinates (e.g. while still in Zwift menus or before first REST/UDP sync).
    if (wx === undefined || wz === undefined || (wx === 0 && wz === 0)) {
      if (!watchedUdp) {
        return;
      }
      const validCoords = allLive
        .map((e) => e.state)
        .filter(
          (s) =>
            s.id !== watchedId &&
            s.x !== undefined &&
            s.z !== undefined &&
            !(s.x === 0 && s.z === 0)
        );
      if (validCoords.length > 0) {
        const xs = validCoords.map((s) => s.x!).sort((a, b) => a - b);
        const zs = validCoords.map((s) => s.z!).sort((a, b) => a - b);
        wx = xs[Math.floor(xs.length / 2)];
        wz = zs[Math.floor(zs.length / 2)];
      }
    }

    // Update watched rider's unit forward direction vector from raw (x, z) motion BEFORE extrapolation
    if (watchedId && wx !== undefined && wz !== undefined && !(wx === 0 && wz === 0)) {
      const prevTrailId = this.lastWatchedPos?.id;
      const prevVec = this.watchedForwardVec;
      const res = updateWatchedMotionFromSample({
        watchedId,
        x: wx,
        z: wz,
        source: watchedUdp ? 'udp' : 'rest',
        sampleTs: watchedPosTs,
        lastUdpAt:
          this.lastUdpWatched?.id === watchedId ? this.lastUdpWatched.updatedAt : 0,
        state: {
          lastWatchedPos: this.lastWatchedPos,
          watchedForwardVec: this.watchedForwardVec,
        },
      });
      this.lastWatchedPos = res.state.lastWatchedPos;
      this.watchedForwardVec = res.state.watchedForwardVec;
      if (isNearbyDiagEnabled() && prevTrailId !== watchedId) {
        nearbyDiag.record('watched_id_changed', { prevId: prevTrailId ?? null, nextId: watchedId, wx, wz });
      }
      if (isNearbyDiagEnabled() && prevVec && res.state.watchedForwardVec) {
        const vecDot = prevVec.fx * res.state.watchedForwardVec.fx + prevVec.fz * res.state.watchedForwardVec.fz;
        if (vecDot < 0.7) {
          nearbyDiag.record('watched_vec_rotation', {
            watchedId,
            vecDot: Number(vecDot.toFixed(3)),
            prevVec,
            nextVec: res.state.watchedForwardVec,
            source: watchedUdp ? (watchedUdpIsFresh ? 'udp_fresh' : 'udp_held') : 'rest',
          });
        }
      }
      if (prevTrailId !== watchedId) {
        this.watchedTrail = [{ x: wx, z: wz }];
      } else if (res.stepped) {
        this.watchedTrail.push({ x: wx, z: wz });
        if (this.watchedTrail.length > 45) this.watchedTrail.shift();
      }
    }

    // Only dead-reckon watched rider if their position is older than nearby UDP riders,
    // capped at 1.5s so REST/UDP skew never creates a fake +10s gap ahead of the pack!
    if (
      wx !== undefined &&
      wz !== undefined &&
      this.watchedForwardVec &&
      wSpeedKmh > 5
    ) {
      const latestNearbyTs = allLive.reduce(
        (mx, e) => (!e.isStaleGrace && e.state.id !== watchedId && e.receivedAt > mx ? e.receivedAt : mx),
        0
      );
      const skewSec =
        latestNearbyTs > watchedPosTs
          ? Math.max(0, Math.min(1.5, (latestNearbyTs - watchedPosTs) / 1000))
          : 0;
      if (skewSec > 0.25) {
        const advanceCm = (wSpeedKmh / 3.6) * skewSec * 100;
        wx += this.watchedForwardVec.fx * advanceCm;
        wz += this.watchedForwardVec.fz * advanceCm;
      }
    }

    const currentWatchKey = watchedId ?? tel.watching.id ?? null;
    if (currentWatchKey !== this.lastHysteresisWatchId) {
      this.lastHysteresisWatchId = currentWatchKey;
      this.lastRelayNearbyCount = 0;
      this.lastRestNearbyPollAt = 0;
      this.lastRestNearbyFetchedAt = 0;
      this.lastRestNearbyRiders = [];
      this.lastRestSharedRiders = [];
    }
    this.nearbyTracker.setWatchedTarget(currentWatchKey, this.profile?.worldId ?? null);

    const wRoadId = watchedEntry?.roadId;
    const wAltM = watchedEntry?.altitudeM;
    const evalResult = this.nearbyTracker.evaluate(
      {
        watchedId: currentWatchKey ?? 0,
        x: wx!,
        z: wz!,
        speedKmh: wSpeedKmh,
        distanceM: wDist,
        roadId: wRoadId,
        altitudeM: wAltM,
        reverse: watchedEntry?.reverse,
        groupId: wGroup,
        forwardVec: this.watchedForwardVec,
      },
      now
    );

    const diagEnabled = isNearbyDiagEnabled();
    const diagSampleIds = diagEnabled
      ? nearbyDiag.updateSampleRiders(
          allLive.map((e) => e.state.id!).filter((id) => id > 0),
          watchedId,
          now
        )
      : [];
    const diagSampleSet = new Set(diagSampleIds);
    const diagSampleStatus: Record<number, string> = {};
    const diagCounts = {
      liveStatesTotal: diagEnabled ? this.gameRelay.getLiveStates().length : 0,
      allLiveCount: allLive.length,
      allLiveFresh: evalResult.freshCount,
      allLiveGrace: evalResult.staleCount,
    };

    const draftersAhead = evalResult.draftersAhead;
    const rosterList = this.engine.getRoster();
    const scored: Array<FsNearbyRider & { absDistM: number; isAhead: boolean }> = evalResult.riders.map(
      (entry) => {
        const prof = this.profileCache.get(entry.athleteId);
        const rosterMatch = rosterList.find((r) => r.id === entry.athleteId);
        const fullName = rosterMatch?.name || prof?.fullName || `Rider #${entry.athleteId}`;
        const weight = rosterMatch?.weightKg || prof?.weightKg || 75;
        if (diagEnabled && diagSampleSet.has(entry.athleteId)) {
          diagSampleStatus[entry.athleteId] = entry.isStale
            ? 'KEPT_SCORED(grace)'
            : 'KEPT_SCORED(fresh)';
        }
        return {
          ...toFsNearbyRider(
            entry,
            fullName,
            rosterMatch?.pen || '—',
            weight,
            prof?.avatarUrl ?? null,
            this.resolveRiderPowerUp(entry.athleteId, entry.state.activePowerUp, now)
          ),
          ...(prof?.racingScore !== undefined ? { racingScore: prof.racingScore } : {}),
          ...(prof?.category !== undefined ? { category: prof.category } : {}),
          ...(prof?.zFtp !== undefined ? { zFtp: prof.zFtp } : {}),
          ...(prof?.ftp !== undefined ? { ftp: prof.ftp } : {}),
          ...(prof?.fetchedAtMs !== undefined ? { profileFetchedAtMs: prof.fetchedAtMs } : {}),
          absDistM: entry.absDistM,
          isAhead: entry.isAhead,
        };
      }
    );

    // Update watched rider's real-time power/speed/HR/cadence/draft directly from the relay stream
    const watchedProfEarly = watchedId ? this.profileCache.get(watchedId) : undefined;
    const watchedWeightKg = watchedProfEarly?.weightKg ?? tel.watching.weightKg ?? null;
    if (watchedUdp && watchedUdpIsFresh && watchedId) {
      const estDraftPct = Math.min(34, draftersAhead > 0 ? Math.min(34, 14 + draftersAhead * 4) : 0);
      // Zwift PlayerState.draft (f10) is a 0..250 draft factor (~0.2% per unit -> 120 = 24%, max ~40%)
      const liveDraftPct =
        watchedUdp.draft !== undefined && watchedUdp.draft > 0
          ? Math.min(40, Math.round(watchedUdp.draft * 0.2))
          : estDraftPct;
      this.engine.setWatching({
        ...tel.watching,
        id: watchedId,
        fullName:
          watchedProfEarly?.fullName ||
          this.activeWatchedName ||
          tel.watching.fullName,
        weightKg: watchedWeightKg,
        state: {
          ...tel.watching.state,
          power: watchedUdp.power ?? tel.watching.state.power,
          speed: watchedUdp.speedKmh ?? tel.watching.state.speed,
          heartrate: watchedUdp.heartrate ?? tel.watching.state.heartrate,
          cadence:
            watchedUdp.cadenceRpm !== undefined &&
            (watchedUdp.cadenceRpm > 0 || (watchedUdp.power ?? 0) === 0)
              ? watchedUdp.cadenceRpm
              : tel.watching.state.cadence,
          draft: liveDraftPct,
          distanceKm:
            watchedUdp.distance !== undefined
              ? Number((watchedUdp.distance / 1000).toFixed(2))
              : tel.watching.state.distanceKm,
        },
      });
    }

    this.lastRelayNearbyCount = scored.length;

    const ahead = scored.filter((r) => r.isAhead).slice(-12);
    const behind = scored.filter((r) => !r.isAhead).slice(0, 12);


    // Prioritize profile name lookups for the visible riders immediately!
    for (const vis of [...ahead, ...behind]) {
      if (!this.profileCache.has(vis.athleteId)) {
        this.enqueueProfileLookup(vis.athleteId, true);
      }
    }

    const wPower = watchedEntry?.power ?? tel.watching.state.power;
    const watchedProf = watchedProfEarly;
    const wWeight = watchedWeightKg || 75;
    const watchedAvatar =
      watchedProf?.avatarUrl ??
      (watchedId && this.profile?.id === watchedId ? this.profile.imageSrc ?? null : null);
    const watchedFullName =
      watchedProf?.fullName ||
      this.activeWatchedName ||
      tel.watching.fullName;
    const watchedRow: FsNearbyRider = {
      athleteId: watchedId ?? tel.watching.id,
      fullName: watchedFullName,
      pen: tel.watching.pen.replace(/^PEN\s+/i, ''),
      gapSec: 0,
      gapMeters: 0,
      speedKmh: wSpeedKmh,
      powerW: wPower,
      wkg: wPower > 0 ? Number((wPower / wWeight).toFixed(1)) : 0,
      heartrate:
        (watchedEntry?.heartrate ?? tel.watching.state.heartrate) > 0
          ? watchedEntry?.heartrate ?? tel.watching.state.heartrate
          : null,
      distanceKm: Number((wDist / 1000).toFixed(1)),
      avatarUrl: watchedAvatar,
      activePowerUp: watchedId
        ? this.resolveRiderPowerUp(watchedId, watchedEntry?.activePowerUp, now)
        : null,
      isWatching: true,
    };

    const relayNearby = [
      ...ahead.map(({ absDistM: _d, isAhead: _a, ...r }) => r),
      watchedRow,
      ...behind.map(({ absDistM: _d, isAhead: _a, ...r }) => r),
    ];
    const restFallback = selectRestNearbyFallback(
      scored,
      this.lastRestNearbyRiders,
      this.lastRestNearbyFetchedAt,
      now
    );
    const nearby = restFallback
      ? [...restFallback, watchedRow]
          .filter((r) => r.isWatching || r.athleteId !== watchedRow.athleteId)
          .sort((a, b) => a.gapSec - b.gapSec)
      : relayNearby;
    const summaryScored: typeof scored = restFallback
      ? restFallback.map((r) => ({
          ...r,
          absDistM: Math.abs(r.gapMeters ?? -r.gapSec * refSpeedMps),
          isAhead: r.gapSec < 0,
        }))
      : scored;

    // Build Peloton Summary (pack groups + 2D radar dots + trail) for Peloton Strip, Groups, and Pack Map!
    const aheadTotal = summaryScored.filter((r) => r.isAhead).length;
    const behindTotal = summaryScored.filter((r) => !r.isAhead).length;

    // Cluster riders within 3s of each other into peloton groups
    const allForGroups = [
      ...summaryScored.map((r) => ({
        gapSec: r.gapSec,
        wkg: r.wkg ?? 0,
        speedKmh: r.speedKmh,
        isWatched: false,
      })),
      {
        gapSec: 0,
        wkg: watchedRow.wkg ?? 0,
        speedKmh: watchedRow.speedKmh,
        isWatched: true,
      },
    ].sort((a, b) => a.gapSec - b.gapSec);

    const clusters: Array<typeof allForGroups> = [];
    for (const item of allForGroups) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(item.gapSec - last[last.length - 1].gapSec) <= 3) {
        last.push(item);
      } else {
        clusters.push([item]);
      }
    }
    const groups: PelotonGroup[] = clusters
      .map((cl, idx) => {
        const isWatchingGroup = cl.some((c) => c.isWatched);
        const avgGap = isWatchingGroup
          ? 0
          : Math.round(cl.reduce((s, c) => s + c.gapSec, 0) / cl.length);
        const wkgVals = cl.filter((c) => c.wkg > 0);
        const avgWkg =
          wkgVals.length > 0
            ? Number((wkgVals.reduce((s, c) => s + c.wkg, 0) / wkgVals.length).toFixed(1))
            : 0;
        const avgSpd = Number(
          (cl.reduce((s, c) => s + c.speedKmh, 0) / Math.max(1, cl.length)).toFixed(1)
        );
        const label = isWatchingGroup
          ? 'Your Pack'
          : avgGap < 0
            ? `Ahead #${idx + 1}`
            : `Behind #${idx + 1}`;
        return {
          id: `grp-${idx}-${avgGap}`,
          label,
          gapSec: avgGap,
          riders: cl.length,
          avgWkg,
          speedKmh: avgSpd,
          isWatchingGroup,
        };
      })
      .sort((a, b) => a.gapSec - b.gapSec)
      .slice(0, 12);

    // Build heading-aligned 2D radar dots (x = lateral right/left in m, z = forward/back in m)
    const fx = this.watchedForwardVec?.fx ?? 0;
    const fz = this.watchedForwardVec?.fz ?? 1;
    const radarDots: PelotonRadarDot[] = [];
    if (wx !== undefined && wz !== undefined) {
      const sortedByDist = [...summaryScored].sort(
        (a, b) => a.absDistM - b.absDistM || a.athleteId - b.athleteId
      );
      const picked = new Map<number, (typeof sortedByDist)[number]>();
      // Include 50 closest pack riders + up to 30 further-spread riders along the road (for Elevation strip!)
      for (const r of sortedByDist.slice(0, 50)) picked.set(r.athleteId, r);
      if (sortedByDist.length > 50) {
        const rest = sortedByDist.slice(50);
        const stride = Math.max(1, Math.floor(rest.length / 30));
        for (let i = 0; i < rest.length && picked.size < 80; i += stride) {
          picked.set(rest[i].athleteId, rest[i]);
        }
      }
      for (const r of picked.values()) {
        const raw = allLive.find((e) => e.state.id === r.athleteId)?.state;
        if (raw?.x === undefined || raw?.z === undefined) continue;
        const dxW = (raw.x - wx) / 100;
        const dzW = (raw.z - wz) / 100;
        const forwardM = dxW * fx + dzW * fz;
        const lateralM = -dxW * fz + dzW * fx;
        radarDots.push({
          athleteId: r.athleteId,
          name: r.fullName,
          dxM: Number(lateralM.toFixed(1)),
          dzM: Number(forwardM.toFixed(1)),
          wkg: r.wkg ?? 0,
          powerW: r.powerW,
          gapSec: r.gapSec,
          isAhead: r.isAhead,
          avatarUrl: r.avatarUrl ?? null,
        });
      }
      radarDots.push({
        athleteId: watchedRow.athleteId,
        name: watchedRow.fullName,
        dxM: 0,
        dzM: 0,
        wkg: watchedRow.wkg ?? 0,
        powerW: watchedRow.powerW,
        gapSec: 0,
        isAhead: false,
        avatarUrl: watchedRow.avatarUrl ?? null,
        isWatching: true,
      });
    }

    const trail =
      wx !== undefined && wz !== undefined
        ? this.watchedTrail.map((pt) => {
            const dxW = (pt.x - wx) / 100;
            const dzW = (pt.z - wz) / 100;
            return {
              dxM: Number((-dxW * fz + dzW * fx).toFixed(1)),
              dzM: Number((dxW * fx + dzW * fz).toFixed(1)),
            };
          })
        : [];

    const relayZwifters = this.gameRelay.getStatus().zwifters;
    const cachedWorldCount = relayZwifters && relayZwifters > 0 ? relayZwifters : this.worldCountCache.get(this.profile?.worldId || 1)?.count;
    const sharedLiveRiders = restFallback
      ? (this.lastRestSharedRiders.length > 0 ? this.lastRestSharedRiders : nearby)
      : buildSharedLiveRiders(scored, watchedRow, refSpeedMps, MAX_SHARED_LIVE_RIDERS);
    this.engine.setPeloton({
      totalNearby: Math.max(summaryScored.length + 1, sharedLiveRiders.length),
      ...(cachedWorldCount && cachedWorldCount > summaryScored.length + 1
        ? { totalInWorld: cachedWorldCount }
        : {}),
      aheadCount: aheadTotal,
      behindCount: behindTotal,
      groups,
      radarDots,
      trail,
      liveRiders: sharedLiveRiders,
    });
    if (diagEnabled) {
      const outIds = new Set(nearby.map((r) => r.athleteId));
      for (const sid of diagSampleIds) {
        if (!diagSampleStatus[sid]) {
          diagSampleStatus[sid] = 'ABSENT_ALL_LIVE';
        } else if (diagSampleStatus[sid].startsWith('KEPT_SCORED') && !outIds.has(sid)) {
          diagSampleStatus[sid] = 'DROP:slice12';
        } else if (outIds.has(sid)) {
          diagSampleStatus[sid] = `IN_NEARBY(${diagSampleStatus[sid].includes('grace') ? 'grace' : 'fresh'})`;
        }
      }
      nearbyDiag.record(
        'relay_pipeline_summary',
        {
          watchedId,
          watchedPosSource: watchedUdp ? (watchedUdpIsFresh ? 'udp_fresh' : 'udp_held') : watchedRest ? 'rest' : 'none',
          ...diagCounts,
          scoredCount: scored.length,
          relayNearbyCount: relayNearby.length,
          finalNearbyCount: nearby.length,
          usedRestFallback: Boolean(restFallback),
          sampleIds: diagSampleIds,
          sampleStatus: diagSampleStatus,
        },
        nearby.length <= 1 ? undefined : 'relay_pipeline_summary'
      );
    }
    this.engine.setNearby(
      nearby,
      restFallback ? 'snapshot' : 'live',
      restFallback ? this.lastRestNearbyFetchedAt : now
    );
    this.onBroadcast();
  }

  private async authenticate(username: string, password: string): Promise<ZwiftTokens> {
    const body = new URLSearchParams({
      username,
      password,
      grant_type: 'password',
      client_id: 'Zwift_Mobile_Link',
    });

    const res = await fetch(ZWIFT_AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Zwift auth failed (${res.status}): ${text.slice(0, 180) || res.statusText}`);
    }

    const data = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
    };
  }

  private async refreshAccessToken(tokens: ZwiftTokens): Promise<ZwiftTokens> {
    if (!tokens.refreshToken) {
      throw new Error('Zwift session expired and no refresh token is available');
    }
    const body = new URLSearchParams({
      refresh_token: tokens.refreshToken,
      grant_type: 'refresh_token',
      client_id: 'Zwift_Mobile_Link',
    });

    const res = await fetch(ZWIFT_AUTH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) {
      throw new Error(`Zwift token refresh failed (${res.status})`);
    }
    const data = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? tokens.refreshToken,
      expiresAt: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000,
    };
  }

  private async refreshOrReauth(isMonitor: boolean): Promise<ZwiftTokens> {
    const existing = isMonitor ? this.monitorRefreshPromise : this.mainRefreshPromise;
    if (existing) return existing;

    const run = (async (): Promise<ZwiftTokens> => {
      const current = isMonitor ? this.monitorTokens : this.mainTokens;
      if (current?.refreshToken) {
        try {
          const fresh = await this.refreshAccessToken(current);
          if (isMonitor) this.monitorTokens = fresh;
          else this.mainTokens = fresh;
          return fresh;
        } catch {
          // Fall through to silent credential re-authentication if refresh token was rotated/expired
        }
      }

      const creds = this.lastCredentials;
      const user = isMonitor ? creds?.monitorUsername : creds?.username;
      const pass = isMonitor ? creds?.monitorPassword : creds?.password;
      if (user && pass) {
        const fresh = await this.authenticate(user, pass);
        if (isMonitor) this.monitorTokens = fresh;
        else this.mainTokens = fresh;
        return fresh;
      }

      throw new Error(
        isMonitor ? 'Monitor Zwift session expired' : 'Main Zwift session expired'
      );
    })();

    if (isMonitor) this.monitorRefreshPromise = run;
    else this.mainRefreshPromise = run;

    try {
      return await run;
    } finally {
      if (isMonitor && this.monitorRefreshPromise === run) this.monitorRefreshPromise = null;
      if (!isMonitor && this.mainRefreshPromise === run) this.mainRefreshPromise = null;
    }
  }

  private async getValidToken(preferMonitor = false, forceRefresh = false): Promise<string> {
    const useMonitor = Boolean(
      preferMonitor && (this.monitorTokens || (this.lastCredentials?.monitorUsername && this.lastCredentials?.monitorPassword))
    );
    let tokens = useMonitor ? this.monitorTokens : this.mainTokens;
    if (!tokens) {
      if (useMonitor && this.lastCredentials?.monitorUsername && this.lastCredentials?.monitorPassword) {
        tokens = await this.refreshOrReauth(true);
        return tokens.accessToken;
      }
      throw new Error('Not logged in to Zwift');
    }
    if (forceRefresh || Date.now() >= tokens.expiresAt - 30_000) {
      tokens = await this.refreshOrReauth(useMonitor);
    }
    return tokens.accessToken;
  }

  private async zwiftFetch<T>(path: string, preferMonitor = false): Promise<T> {
    const doFetch = async (useMon: boolean, forceRef: boolean) => {
      const token = await this.getValidToken(useMon, forceRef);
      return fetch(`${ZWIFT_API_BASE}${path}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json, text/plain, */*',
          'User-Agent': 'Zwift/1.0 (FudgingSlackerHud)',
        },
      });
    };

    let res: Response;
    try {
      res = await doFetch(preferMonitor, false);
    } catch (err) {
      if (preferMonitor && this.mainTokens) {
        res = await doFetch(false, false);
      } else {
        throw err;
      }
    }

    if (res.status === 401) {
      try {
        res = await doFetch(preferMonitor, true);
      } catch {
        if (preferMonitor && this.mainTokens) {
          res = await doFetch(false, true);
        } else {
          throw new Error(`Zwift API ${path} returned 401`);
        }
      }
    }

    if (!res.ok) {
      const errTxt = await res.text().catch(() => ''); throw new Error(`Zwift API ${path} returned ${res.status}${errTxt ? ': ' + errTxt.slice(0, 140) : ''}`);
    }
    return (await res.json()) as T;
  }

  public async connect(req: ZwiftLoginRequest) {
    this.stopPolling();
    this.lastWatchedRestState = null;
    this.lastWatchedPos = null;
    this.watchedForwardVec = null;
    this.watchedTrail = [];
    this.lastAutoWatchId = null;
    this.autoSelfConfirmCount = 0;
    this.nearbyTracker.clear();
    this.lastUdpRelayPacketAt = 0;
    this.lastRelayNearbyCount = 0;
    this.lastRestNearbyPollAt = 0;
    this.lastRestNearbyFetchedAt = 0;
    this.lastRestNearbyRiders = [];
    this.lastRestSharedRiders = [];
    this.engine.setNearby([]);
    this.engine.setPeloton({
      totalNearby: 0,
      aheadCount: 0,
      behindCount: 0,
      groups: [],
      radarDots: [],
      trail: [],
      liveRiders: [],
    });
    this.lastCredentials = {
      username: req.username,
      password: req.password,
      monitorUsername: req.monitorUsername,
      monitorPassword: req.monitorPassword,
    };
    this.mainTokens = await this.authenticate(req.username, req.password);

    if (req.monitorUsername && req.monitorPassword) {
      this.monitorTokens = await this.authenticate(req.monitorUsername, req.monitorPassword);
      try {
        const monProf = await this.zwiftFetch<{ id: number }>('/profiles/me', true);
        this.monitorProfileId = monProf.id;
      } catch {
        this.monitorProfileId = null;
      }
    } else {
      this.monitorTokens = null;
      this.monitorProfileId = null;
    }

    const me = await this.zwiftFetch<{
      id: number;
      firstName: string;
      lastName: string;
      weight?: number;
      weightInGrams?: number;
      ftp?: number;
      worldId?: number;
      riding?: boolean;
      imageSrc?: string;
    }>('/profiles/me');

    const meWeightKg = parseZwiftWeightKg(me);
    this.profile = me;
    this.profileCache.set(me.id, {
      id: me.id,
      firstName: me.firstName ?? '',
      lastName: me.lastName ?? '',
      fullName: `${me.firstName ?? ''} ${me.lastName ?? ''}`.trim() || `Rider #${me.id}`,
      weightKg: meWeightKg,
      ftp: me.ftp ?? null,
      avatarUrl: me.imageSrc && /^https?:\/\//i.test(me.imageSrc) ? me.imageSrc : null,
    });

    const weightKg = meWeightKg;
    if (weightKg) {
      this.engine.updateConfig({ riderWeightKg: weightKg });
    }

    // Zero out any prior simulator/stale numbers before first live Zwift ride frame arrives
    this.engine.setMonitorConfigured(Boolean(this.monitorTokens || req.monitorUsername));
    this.engine.setIdleState();
    this.engine.resetTacticalSession();
    const curWatching = this.engine.getTelemetry().watching;
    this.engine.setWatching({
      ...curWatching,
      id: me.id,
      firstName: me.firstName ?? curWatching.firstName,
      lastName: me.lastName ?? curWatching.lastName,
      fullName: `${me.firstName ?? ''} ${me.lastName ?? ''}`.trim() || curWatching.fullName,
      weightKg: meWeightKg ?? curWatching.weightKg,
      ftp: me.ftp && me.ftp > 50 ? me.ftp : curWatching.ftp,
    });

    this.engine.setStatus({
      source: 'zwift',
      connected: true,
      message: `Connected to Zwift as ${me.firstName} ${me.lastName}`,
      lastUpdateTs: Date.now(),
      zwiftUser: {
        id: me.id,
        name: `${me.firstName} ${me.lastName}`.trim(),
        activeEventId: this.activeEvent?.id,
        activeEventName: this.activeEvent?.name,
      },
    });

    this.startPolling();

    // Start standalone Zwift TCP/UDP Game Relay whenever a Monitor Account is provided!
    if (this.monitorTokens && this.monitorProfileId) {
      void this.gameRelay.start({
        monitorRiderId: (this.monitorProfileId ?? this.profile?.id ?? 0),
        watchingRiderId: me.id,
        worldId: me.worldId || 1,
        getMonitorToken: () => this.getValidToken(Boolean(this.monitorTokens)),
      });
    } else {
      this.gameRelay.stop();
    }

    this.onBroadcast();
    return {
      profile: me,
      hasMonitorAccount: Boolean(this.monitorTokens),
      relayStatus: this.gameRelay.getStatus(),
    };
  }

  public disconnect() {
    this.stopPolling();
    this.gameRelay.stop();
    this.mainTokens = null;
    this.monitorTokens = null;
    this.monitorProfileId = null;
    this.lastCredentials = null;
    this.profile = null;
    this.activeEvent = null;
    this.engine.setMonitorConfigured(false);
    this.engine.setStatus({
      source: 'manual',
      connected: false,
      message: 'Disconnected from Zwift — start Zwift or enable Simulator in Settings',
      zwiftUser: null,
      lastUpdateTs: Date.now(),
    });
    this.engine.setIdleState();
    this.onBroadcast();
  }

  private normalizeZwiftEvent(ev: {
    id: number;
    name: string;
    description?: string;
    eventStart: string;
    eventType?: string;
    sport?: string;
    eventSubgroups?: Array<{
      id: number;
      subgroupLabel: string;
      name: string;
      routeId: number;
      distanceInMeters?: number;
      laps?: number;
      eventSubgroupStart: string;
      totalEntrantCount?: number;
    }>;
  }): ZwiftEventInfo {
    const eventStartUtc = parseZwiftUtcIso(ev.eventStart) ?? ev.eventStart;
    const baseStart = Date.parse(eventStartUtc);
    const subgroups: ZwiftEventSubgroup[] = (ev.eventSubgroups ?? []).map((sg) => {
      const sgStartUtc = parseZwiftUtcIso(sg.eventSubgroupStart);
      const sgStartMs = sgStartUtc ? Date.parse(sgStartUtc) : NaN;
      return {
        id: sg.id,
        subgroupLabel: sg.subgroupLabel,
        name: sg.name,
        routeId: sg.routeId,
        distanceInMeters: sg.distanceInMeters ?? 0,
        laps: sg.laps ?? 1,
        eventSubgroupStart: sgStartUtc ?? '',
        delaySeconds:
          !Number.isNaN(sgStartMs) && !Number.isNaN(baseStart)
            ? Math.max(0, Math.round((sgStartMs - baseStart) / 1000))
            : 0,
        totalEntrantCount: sg.totalEntrantCount,
      };
    });
    return {
      id: ev.id,
      name: ev.name,
      description: ev.description,
      eventStart: eventStartUtc,
      eventType: ev.eventType,
      sport: ev.sport,
      subgroups,
    };
  }

  public async listEvents(): Promise<ZwiftEventInfo[]> {
    const url = `${ZWIFT_API_BASE}/public/events/upcoming`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'Zwift/1.0 (StandaloneChaseAPI)',
    };
    if (this.mainTokens) {
      try {
        const token = await this.getValidToken(false);
        headers.Authorization = `Bearer ${token}`;
      } catch {
        // Public endpoint works even without auth
      }
    }

    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(`Zwift events API returned ${res.status}`);
    }

    const raw = (await res.json()) as Array<{
      id: number;
      name: string;
      description?: string;
      eventStart: string;
      eventType?: string;
      sport?: string;
      eventSubgroups?: Array<{
        id: number;
        subgroupLabel: string;
        name: string;
        routeId: number;
        distanceInMeters?: number;
        laps?: number;
        eventSubgroupStart: string;
        totalEntrantCount?: number;
      }>;
    }>;

    const nowMinus30m = Date.now() - 30 * 60 * 1000;

    return raw
      .filter((ev) => !ev.sport || ev.sport === 'CYCLING')
      .filter((ev) => new Date(ev.eventStart).getTime() >= nowMinus30m)
      .slice(0, 120)
      .map((ev) => this.normalizeZwiftEvent(ev));
  }

  public disconnectMonitor() {
    this.gameRelay.stop();
    this.monitorTokens = null;
    this.monitorProfileId = null;
    if (this.lastCredentials) {
      this.lastCredentials = {
        username: this.lastCredentials.username,
        password: this.lastCredentials.password,
      };
    }
    this.onBroadcast();
  }

  public getMainProfileInfo(): { id: number; name: string; imageSrc: string | null } | null {
    if (!this.profile) return null;
    return {
      id: this.profile.id,
      name: `${this.profile.firstName ?? ''} ${this.profile.lastName ?? ''}`.trim() || `Rider #${this.profile.id}`,
      imageSrc: this.profile.imageSrc ?? null,
    };
  }

  public isAuthenticated(): boolean {
    return Boolean(this.mainTokens);
  }

  public async lookupProfile(zwiftId: number) {
    const raw = await this.zwiftFetch<{
      id: number; firstName: string; lastName: string; weight?: number; weightInGrams?: number;
      height?: number; heightInMillimeters?: number; ftp?: number; age?: number; countryAlpha3?: string;
      riding?: boolean; worldId?: number; eventSubgroupId?: number; imageSrc?: string | null; imageSrcLarge?: string | null;
      totalDistance?: number; totalDistanceClimbed?: number; followersCount?: number;
      competitionMetrics?: { racingScore?: number; category?: string; categoryWomen?: string; zFtp?: number };
    }>(`/profiles/${zwiftId}`, !this.mainTokens && Boolean(this.monitorTokens));

    const weightKg = parseZwiftWeightKg(raw);
    const heightCm =
      raw.heightInMillimeters && raw.heightInMillimeters > 500
        ? Math.round(raw.heightInMillimeters / 10)
        : raw.height && raw.height > 80
          ? Math.round(raw.height > 500 ? raw.height / 10 : raw.height)
          : null;
    const ftp = raw.ftp && raw.ftp > 0 ? Math.round(raw.ftp) : null;
    const zFtp = raw.competitionMetrics?.zFtp && raw.competitionMetrics.zFtp > 0 ? Math.round(raw.competitionMetrics.zFtp) : null;
    const racingScore = raw.competitionMetrics?.racingScore && raw.competitionMetrics.racingScore > 0 ? Math.round(raw.competitionMetrics.racingScore) : null;
    const category = raw.competitionMetrics?.category || raw.competitionMetrics?.categoryWomen || null;

    const ws = this.engine.getTelemetry().watching;
    let livePower: number | null = null, liveWkg: number | null = null, liveSpeedKmh: number | null = null, liveHr: number | null = null;
    if (ws.id === zwiftId) {
      livePower = ws.state.power > 0 ? Math.round(ws.state.power) : null;
      liveWkg = livePower && weightKg && weightKg > 30 ? Number((livePower / weightKg).toFixed(2)) : null;
      liveSpeedKmh = ws.state.speed > 0 ? Number(ws.state.speed.toFixed(1)) : null;
      liveHr = ws.state.heartrate && ws.state.heartrate > 0 ? Math.round(ws.state.heartrate) : null;
    } else {
      const relaySt = this.gameRelay?.getLiveStates?.()?.find((e) => e.state.id === zwiftId)?.state;
      const worldSt = !relaySt && raw.riding && raw.worldId
        ? await this.fetchRelayPlayerState(raw.worldId, zwiftId).catch(() => null)
        : null;
      const st = relaySt ?? worldSt;
      if (st) {
        if (st.power && st.power > 0) livePower = Math.round(st.power);
        if (livePower && weightKg && weightKg > 30) liveWkg = Number((livePower / weightKg).toFixed(2));
        if (st.speedKmh && st.speedKmh > 0) liveSpeedKmh = Number(st.speedKmh.toFixed(1));
        if (st.heartrate && st.heartrate > 0) liveHr = Math.round(st.heartrate);
      }
    }

    return {
      ...raw,
      fullName: `${raw.firstName ?? ''} ${raw.lastName ?? ''}`.trim() || `Rider #${raw.id}`,
      weightKg, heightCm, ftp, zFtp, racingScore, category,
      careerKm: raw.totalDistance && raw.totalDistance > 0 ? Math.round(raw.totalDistance / 1000) : null,
      careerClimbM: raw.totalDistanceClimbed && raw.totalDistanceClimbed > 0 ? Math.round(raw.totalDistanceClimbed) : null,
      avatarUrl: raw.imageSrcLarge || raw.imageSrc || null,
      live: { powerWatts: livePower, wkg: liveWkg, speedKmh: liveSpeedKmh, heartRateBpm: liveHr },
    };
  }
  private async fetchSubgroupEntrantsList(subgroupId: number) {
    type EntrantRow = { id: number; firstName?: string; lastName?: string; weight?: number; weightInGrams?: number };
    const extractRows = (raw: unknown): EntrantRow[] => {
      if (Array.isArray(raw)) return raw as EntrantRow[];
      if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        for (const key of ['entries', 'entrants', 'data', 'riders', 'items']) {
          if (Array.isArray(obj[key])) return obj[key] as EntrantRow[];
        }
      }
      return [];
    };

    // Zwift requires BOTH type= and participation= query params and limit <= 50
    const merged = new Map<number, EntrantRow>();
    for (const combo of [
      'type=all&participation=all',
      'type=all&participation=signed_up',
      'type=all&participation=participating',
    ]) {
      merged.clear();
      for (let start = 0; start < 500; start += 50) {
        const q = `/events/subgroups/entrants/${subgroupId}?${combo}&start=${start}&limit=50`;
        const raw = await this.zwiftFetch<unknown>(q).catch(() => null);
        const rows = extractRows(raw);
        for (const row of rows) {
          if (row?.id) merged.set(row.id, row);
        }
        if (rows.length < 50) break;
      }
      if (merged.size > 0) break;
    }
    return Array.from(merged.values());
  }
  public async importEventEntrants(eventId?: number) {
    let targetEventId = eventId ?? this.activeEvent?.id;
    const tel = this.engine.getTelemetry();
    const liveSubgroupId =
      tel.watching.state.eventSubgroupId ||
      this.lastAutoResolvedSubgroupId ||
      this.chaserSubgroupId ||
      this.targetSubgroupId;

    // Resolve parent eventId from liveSubgroupId so ALL pens (A, B, C, D, E) are pulled
    if (!targetEventId && liveSubgroupId && liveSubgroupId > 0) {
      const sgDetail = await this.zwiftFetch<{ eventId?: number }>(
        `/events/subgroups/${liveSubgroupId}`
      ).catch(() => null);
      if (sgDetail?.eventId) {
        targetEventId = sgDetail.eventId;
      } else {
        const upcoming = await this.listEvents().catch(() => []);
        const matchedEv = upcoming.find((ev) => ev.subgroups?.some((s) => s.id === liveSubgroupId));
        if (matchedEv) targetEventId = matchedEv.id;
      }
    }

    const importedMap = new Map<number, { id: number; name: string; pen: string }>();
    const sgLabelMap = new Map<number, string>();

    if (targetEventId) {
      let subgroups: Array<{ id: number; subgroupLabel: string }> =
        this.activeEvent?.id === targetEventId && this.activeEvent.subgroups?.length
          ? this.activeEvent.subgroups.map((s) => ({ id: s.id, subgroupLabel: s.subgroupLabel }))
          : [];
      if (subgroups.length === 0) {
        const ev = await this.zwiftFetch<{
          eventSubgroups?: Array<{
            id: number;
            subgroupLabel: string;
          }>;
        }>(`/events/${targetEventId}`).catch(() => null);
        subgroups = ev?.eventSubgroups ?? [];
      }

      for (const sg of subgroups) {
        const penLabel = (sg.subgroupLabel || 'PEN').replace(/^PEN\s+/i, '').trim().toUpperCase();
        sgLabelMap.set(sg.id, penLabel);
        const entrants = await this.fetchSubgroupEntrantsList(sg.id);
        const cachedRows: Array<{ id: number; fullName: string; weightKg: number | null }> = [];
        for (const e of entrants) {
          const fullName = `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() || `ZWIFT #${e.id}`;
          const weightKg = parseZwiftWeightKg(e);
          cachedRows.push({ id: e.id, fullName, weightKg });
          this.engine.addRosterRider({
            id: e.id,
            name: fullName.toUpperCase(),
            pen: penLabel,
            weightKg,
            status: 'Ready',
          });
          importedMap.set(e.id, { id: e.id, name: fullName, pen: penLabel });
        }
        this.subgroupEntrantsCache.set(sg.id, { fetchedAt: Date.now(), entrants: cachedRows });
      }
    } else if (liveSubgroupId && liveSubgroupId > 0) {
      const entrants = await this.fetchSubgroupEntrantsList(liveSubgroupId);
      const cachedRows: Array<{ id: number; fullName: string; weightKg: number | null }> = [];
      for (const e of entrants) {
        const fullName = `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() || `ZWIFT #${e.id}`;
        const weightKg = parseZwiftWeightKg(e);
        cachedRows.push({ id: e.id, fullName, weightKg });
        this.engine.addRosterRider({
          id: e.id,
          name: fullName.toUpperCase(),
          pen: 'PEN',
          weightKg,
          status: 'Ready',
        });
        importedMap.set(e.id, { id: e.id, name: fullName, pen: 'PEN' });
      }
      this.subgroupEntrantsCache.set(liveSubgroupId, { fetchedAt: Date.now(), entrants: cachedRows });
    }

    // Also pull any live riders physically detected in the event pens via gameRelay or watched rider
    const candidates: Array<{ id: number; fullName: string; sgId: number; weightKg: number }> = [
      {
        id: tel.watching.id,
        fullName: tel.watching.fullName,
        sgId: tel.watching.state?.eventSubgroupId ?? 0,
        weightKg: tel.watching.weightKg ?? 75,
      },
    ];
    const relayMap = this.gameRelay?.getLiveStates?.();
    if (relayMap) {
      for (const entry of relayMap.values()) {
        const st = entry.state;
        if (!st.id) continue;
        const cached = this.profileCache.get(st.id);
        candidates.push({
          id: st.id,
          fullName: cached?.fullName || `ZWIFT #${st.id}`,
          sgId: st.groupId ?? 0,
          weightKg: cached?.weightKg && cached.weightKg > 30 ? cached.weightKg : 75,
        });
      }
    }
    for (const r of candidates) {
      const matchesEvent =
        (sgLabelMap.size > 0 && sgLabelMap.has(r.sgId)) ||
        (liveSubgroupId && liveSubgroupId > 0 && r.sgId === liveSubgroupId);
      if (matchesEvent && r.id > 0 && !importedMap.has(r.id)) {
        const penLabel = sgLabelMap.get(r.sgId) || 'PEN';
        const name = (r.fullName || `ZWIFT #${r.id}`).trim();
        this.engine.addRosterRider({
          id: r.id,
          name: name.toUpperCase(),
          pen: penLabel,
          weightKg: r.weightKg > 30 ? r.weightKg : 75,
          status: 'Ready',
        });
        importedMap.set(r.id, { id: r.id, name, pen: penLabel });
      }
    }

    if (importedMap.size === 0 && !targetEventId && (!liveSubgroupId || liveSubgroupId <= 0)) {
      throw new Error('Join an event pen in Zwift or select an event in Pull Events first');
    }

    const existingCtx = this.engine.getActiveEventContext();
    if (existingCtx && targetEventId && existingCtx.eventId === targetEventId) {
      this.engine.setActiveEventContext({
        ...existingCtx,
        entrantsImportedCount: importedMap.size,
        dataAvailability: {
          ...existingCtx.dataAvailability,
          hasEntrants: existingCtx.dataAvailability.hasEntrants || importedMap.size > 0,
        },
      });
    }

    this.onBroadcast();
    return Array.from(importedMap.values());
  }
  public async selectEvent(
    eventId: number,
    chaserPenLabel = 'C',
    targetPenLabel = 'D'
  ): Promise<ZwiftEventInfo> {
    const events = await this.listEvents();
    const found = events.find((e) => e.id === eventId);
    if (!found) {
      throw new Error(`Event ${eventId} not found in upcoming/active Zwift events`);
    }
    this.activeEvent = found;
    this.autoResolvedEventId = null;

    const clean = (s: string) => s.replace(/^PEN\s+/i, '').trim().toUpperCase();
    const chaserSg = found.subgroups.find((s) => clean(s.subgroupLabel) === clean(chaserPenLabel));
    const targetSg = found.subgroups.find((s) => clean(s.subgroupLabel) === clean(targetPenLabel));

    this.chaserSubgroupId = chaserSg?.id ?? null;
    this.targetSubgroupId = targetSg?.id ?? null;

    const schedule = computePenSchedule(found, targetPenLabel, chaserPenLabel);
    const curCfg = this.engine.getConfig();
    const preserveManualTimes = Boolean(curCfg.manualPenTimesLocked);

    const delaySec =
      schedule.delaySec !== null
        ? schedule.delaySec
        : chaserSg && targetSg
          ? Math.abs(chaserSg.delaySeconds - targetSg.delaySeconds)
          : 0;
    const distanceKm =
      (chaserSg?.distanceInMeters || targetSg?.distanceInMeters || 40000) / 1000;

    const penStartTime = schedule.chaserStartIso ? formatOsloTime(schedule.chaserStartIso).slice(0, 5) : '';

    const routeId = chaserSg?.routeId || targetSg?.routeId;
    if (routeId) {
      this.engine.applyZwiftRoute({ id: routeId });
    }
    const routeName = this.engine.getTelemetry().route?.routeName ?? null;
    const universalCtx = buildUniversalEventContext(found, clean(chaserPenLabel), routeName);
    this.engine.setActiveEventContext(universalCtx);

    const evDistM = chaserSg?.distanceInMeters || targetSg?.distanceInMeters || 0;
    if (evDistM > 500) {
      const evKm = Number((evDistM / 1000).toFixed(2));
      this.engine.updateConfig({
        detectedRouteKm: evKm,
        ...(!curCfg.courseKmLocked ? { courseTotalKm: evKm, courseKm: evKm } : {}),
      });
    } else {
      this.engine.setRouteMeta({ routeName: found.name });
    }

    const isChaseRelevant =
      universalCtx.inferredFormat === 'chase' ||
      (schedule.delaySec !== null && schedule.delaySec > 0);
    if (isChaseRelevant && !preserveManualTimes && schedule.delaySec !== null) {
      this.engine.updateMatchup({ deficitSec: delaySec });
    }
    this.engine.updateConfig({
      chaserPen: `PEN ${clean(chaserPenLabel)}`,
      targetPen: `PEN ${clean(targetPenLabel)}`,
      ...(isChaseRelevant && !preserveManualTimes
        ? {
            ...(schedule.delaySec !== null
              ? {
                  startDelayMin: Number((delaySec / 60).toFixed(1)),
                  gapSec: delaySec,
                  initialGapSec: Math.max(60, delaySec),
                }
              : {}),
            penStartTime,
            targetStartIso: schedule.targetStartIso,
            chaserStartIso: schedule.chaserStartIso,
          }
        : {}),
    });

    if (this.profile) {
      this.engine.setStatus({
        zwiftUser: {
          id: this.profile.id,
          name: `${this.profile.firstName} ${this.profile.lastName}`.trim(),
          activeEventId: found.id,
          activeEventName: found.name,
        },
      });
    }

    this.onBroadcast();
    return found;
  }

  public getWatchState() {
    return {
      watchMode: this.watchMode,
      activeRiderId: this.activeWatchedId ?? this.profile?.id ?? null,
      activeRiderName:
        this.activeWatchedName ??
        (this.profile ? `${this.profile.firstName} ${this.profile.lastName}`.trim() : null),
    };
  }

  public async setWatchTarget(target: 'auto' | 'self' | number) {
    this.watchMode = target;
    await this.pollOnce();
    return this.getWatchState();
  }

  public async forceRefresh() {
    this.dropinCache = null;
    this.subgroupEntrantsCache.clear();
    this.riderWorldCache.clear();
    if (this.mainTokens && this.profile) {
      await this.pollOnce();
      if (this.gameRelay.getStatus().enabled && !this.gameRelay.isStreaming()) {
        this.gameRelay.reconnectNow('Manual refresh');
      } else if (
        this.lastCredentials?.monitorUsername &&
        this.lastCredentials?.monitorPassword &&
        !this.gameRelay.getStatus().enabled
      ) {
        this.lastMonitorHealAt = 0;
        await this.ensureMonitorRelayActive(
          this.activeWatchedId ?? this.profile.id,
          this.profile.worldId || 1
        );
      }
    }
    this.onBroadcast();
  }

  private async ensureMonitorRelayActive(watchingRiderId: number, worldId: number) {
    const creds = this.lastCredentials;
    if (!creds?.monitorUsername || !creds?.monitorPassword) return;
    const now = Date.now();
    if (this.gameRelay.getStatus().enabled && this.monitorProfileId) return;
    if (now - this.lastMonitorHealAt < 15_000) return;
    this.lastMonitorHealAt = now;
    try {
      await this.getValidToken(Boolean(this.monitorTokens), !this.monitorTokens);
      if (!this.monitorProfileId && this.monitorTokens) {
        const monProf = await this.zwiftFetch<{ id: number }>('/profiles/me', true);
        this.monitorProfileId = monProf.id;
      }
      if (this.monitorProfileId && this.profile?.id && this.monitorProfileId === this.profile.id) { return; }
      const relayUserId = this.monitorProfileId; if (relayUserId) {
        void this.gameRelay.start({
          monitorRiderId: relayUserId,
          watchingRiderId,
          worldId: worldId || 1,
          getMonitorToken: () => this.getValidToken(Boolean(this.monitorTokens)),
        });
      }
    } catch {
      // Will retry automatically on next 15s heal window
    }
  }

  private async getCachedProfile(riderId: number) {
    const existing = this.profileCache.get(riderId);
    if (existing) return existing;
    try {
      const p = await this.lookupProfile(riderId);
      const fullName = `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || `Rider #${riderId}`;
      const rawAvatar = p.imageSrc || p.imageSrcLarge || null;
      const avatarUrl = rawAvatar && /^https?:\/\//i.test(rawAvatar) ? rawAvatar : null;
      const record = {
        id: p.id,
        firstName: p.firstName ?? '',
        lastName: p.lastName ?? '',
        fullName,
        weightKg: p.weightKg ?? parseZwiftWeightKg(p),
        ftp: p.ftp ?? null,
        zFtp: p.zFtp ?? null,
        racingScore: p.racingScore ?? null,
        category: p.category ?? null,
        fetchedAtMs: Date.now(),
        avatarUrl,
      };
      this.profileCache.set(riderId, record);
      return record;
    } catch {
      return {
        id: riderId,
        firstName: `Rider`,
        lastName: `#${riderId}`,
        fullName: `Rider #${riderId}`,
        weightKg: null,
        ftp: null,
        avatarUrl: null,
      };
    }
  }

  /**
   * Allows pushing live telemetry directly from a local Zwift UDP/protobuf packet
   * sniffer or Companion relay into the Fudging Slackers engine.
   */
  public ingestTelemetryFrame(frame: {
    athlete?: {
      id?: number;
      firstName?: string;
      lastName?: string;
      fullName?: string;
      weightKg?: number | null;
    };
    chaser?: Partial<FsAthlete['state']> & { pen?: string };
    groups?: FsGroup[];
    gapSec?: number;
    closingSecPerKm?: number;
    courseRemainingKm?: number;
    courseTotalKm?: number;
  }) {
    const current = this.engine.getTelemetry();
    const nextWatching: FsAthlete = {
      ...current.watching,
      ...(frame.athlete?.id !== undefined ? { id: frame.athlete.id } : {}),
      ...(frame.athlete?.firstName !== undefined ? { firstName: frame.athlete.firstName } : {}),
      ...(frame.athlete?.lastName !== undefined ? { lastName: frame.athlete.lastName } : {}),
      ...(frame.athlete?.fullName !== undefined ? { fullName: frame.athlete.fullName } : {}),
      ...(frame.athlete?.weightKg !== undefined ? { weightKg: frame.athlete.weightKg } : {}),
      pen: frame.chaser?.pen ?? current.watching.pen,
      state: {
        ...current.watching.state,
        ...frame.chaser,
      },
    };
    this.engine.setWatching(nextWatching);

    if (frame.groups && frame.groups.length > 0) {
      this.engine.setGroups(frame.groups);
    }

    const patch: Record<string, number> = {};
    const watchingIsTargetOnly =
      this.engine.hasActivePairedLiveGap() &&
      frame.athlete?.id !== undefined &&
      current.matchup.targetRiderId === frame.athlete.id &&
      current.matchup.chaserRiderId !== frame.athlete.id;

    if (!watchingIsTargetOnly) {
      if (frame.chaser?.speed !== undefined) patch.speedKmh = frame.chaser.speed;
      if (frame.chaser?.power !== undefined) patch.powerW = frame.chaser.power;
    }
    if (frame.chaser?.elapsedSec !== undefined && !current.config.autoStartEnabled) {
      patch.elapsedSec = frame.chaser.elapsedSec;
    }
    if (frame.athlete?.weightKg !== undefined && frame.athlete.weightKg !== null) {
      patch.riderWeightKg = frame.athlete.weightKg;
    }
    if (frame.gapSec !== undefined) patch.gapSec = frame.gapSec;
    if (frame.closingSecPerKm !== undefined) patch.closingSecPerKm = frame.closingSecPerKm;
    if (frame.courseTotalKm !== undefined) patch.courseTotalKm = frame.courseTotalKm;
    if (frame.courseRemainingKm !== undefined) patch.courseKm = frame.courseRemainingKm;

    if (Object.keys(patch).length > 0) {
      this.engine.updateConfig(patch);
    }
    this.engine.setStatus({ lastUpdateTs: Date.now() });
    this.onBroadcast();
  }

  private startPolling() {
    this.stopPolling();
    void this.pollOnce();
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, 1500);
  }

  private stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async fetchRelayPlayerState(worldId: number, playerId: number) {
    const token = await this.getValidToken(!this.mainTokens && Boolean(this.monitorTokens));
    const res = await fetch(`${ZWIFT_HOST}/relay/worlds/${worldId}/players/${playerId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: '*/*',
        'User-Agent': 'Zwift/115 CFNetwork/758.0.2 Darwin/15.0.0',
      },
    });
    if (!res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0) return null;
    return decodePlayerState(new Uint8Array(arrayBuf));
  }

  private async fetchSubgroupEntrants(
    subgroupId: number,
    nowMs: number
  ): Promise<Array<{ id: number; fullName: string; weightKg: number | null }>> {
    const cached = this.subgroupEntrantsCache.get(subgroupId);
    if (cached && nowMs - cached.fetchedAt < 45_000) {
      return cached.entrants;
    }
    type RawEntrant = {
      id: number;
      firstName?: string;
      lastName?: string;
      weightInGrams?: number;
    };
    let raw: RawEntrant[] = [];
    try {
      raw = await this.zwiftFetch<RawEntrant[]>(
        `/events/subgroups/entrants/${subgroupId}?type=participating&limit=50`
      );
    } catch {
      raw = await this.zwiftFetch<RawEntrant[]>(
        `/events/subgroups/entrants/${subgroupId}?limit=50`
      ).catch(() => []);
    }
    const entrants = (Array.isArray(raw) ? raw : []).map((e) => ({
      id: e.id,
      fullName: `${e.firstName ?? ''} ${e.lastName ?? ''}`.trim() || `Rider #${e.id}`,
      weightKg: e.weightInGrams ? Number((e.weightInGrams / 1000).toFixed(1)) : null,
    }));
    this.subgroupEntrantsCache.set(subgroupId, { fetchedAt: nowMs, entrants });
    return entrants;
  }

  public getCachedSubgroupEntrants(subgroupId: number): {
    fetchedAt: number;
    entrants: Array<{ id: number; fullName: string; weightKg: number | null }>;
  } | null {
    const cached = this.subgroupEntrantsCache.get(subgroupId);
    if (!cached) return null;
    return {
      fetchedAt: cached.fetchedAt,
      entrants: cached.entrants.map((e) => ({ ...e })),
    };
  }

  /**
   * Automatically resolves the exact Zwift routeId & distance for whatever Event / Group Workout
   * starting pen the watched rider is currently sitting in or racing.
   */
  private async resolveEventSubgroupRoute(subgroupId: number, nowMs: number): Promise<void> {
    if (!subgroupId || subgroupId <= 0) return;
    if (this.engine.getRouteLoopMeta().manualRouteLocked) return;

    let cached = this.subgroupRouteCache.get(subgroupId);
    if (!cached || nowMs - cached.fetchedAt > 5 * 60_000) {
      let routeId: number | undefined;
      let name: string | undefined;
      let subgroupLabel: string | undefined;
      let distanceInMeters: number | undefined;
      let laps: number | undefined;
      let eventId: number | undefined;
      let eventInfo: ZwiftEventInfo | undefined;

      // 1. Direct subgroup metadata endpoint
      try {
        const raw = await this.zwiftFetch<{
          id?: number;
          eventId?: number;
          routeId?: number;
          name?: string;
          subgroupLabel?: string;
          distanceInMeters?: number;
          laps?: number;
        }>(`/events/subgroups/${subgroupId}`);
        if (raw) {
          eventId = raw.eventId;
          routeId = raw.routeId;
          name = raw.name;
          subgroupLabel = raw.subgroupLabel;
          distanceInMeters = raw.distanceInMeters;
          laps = raw.laps;
        }
      } catch {
        // Fallback to public upcoming events list below
      }

      // 2. Resolve parent event details when eventId is known
      if (eventId && eventId > 0) {
        try {
          const rawEv = await this.zwiftFetch<Parameters<ZwiftApiProvider['normalizeZwiftEvent']>[0]>(
            `/events/${eventId}`
          );
          if (rawEv && rawEv.id) {
            eventInfo = this.normalizeZwiftEvent(rawEv);
          }
        } catch {
          // Fallback to public events list below
        }
      }

      // 3. Fallback: scan upcoming/live public events for this exact subgroupId
      if (!routeId || !eventInfo) {
        try {
          const events = await this.listEvents();
          for (const ev of events) {
            const sg = ev.subgroups.find((s) => s.id === subgroupId);
            if (sg) {
              eventId = eventId ?? ev.id;
              eventInfo = eventInfo ?? ev;
              routeId = routeId ?? sg.routeId;
              name = name ?? (sg.name || ev.name);
              subgroupLabel = subgroupLabel ?? sg.subgroupLabel;
              distanceInMeters = distanceInMeters ?? sg.distanceInMeters;
              laps = laps ?? sg.laps;
              break;
            }
          }
        } catch {
          // ignore
        }
      }

      cached = {
        fetchedAt: nowMs,
        routeId,
        name,
        subgroupLabel,
        distanceInMeters,
        laps,
        eventId,
        eventInfo,
      };
      this.subgroupRouteCache.set(subgroupId, cached);
    }

    if (cached.routeId || cached.name) {
      this.lastAutoResolvedSubgroupId = subgroupId;
      this.engine.applyZwiftRoute(
        {
          id: cached.routeId,
          name: cached.name,
        },
        undefined,
        undefined,
        false,
        true
      );
      if (cached.distanceInMeters && cached.distanceInMeters > 500) {
        const km = Number((cached.distanceInMeters / 1000).toFixed(2));
        this.engine.updateConfig({
          detectedRouteKm: km,
          ...(!this.engine.getConfig().courseKmLocked ? { courseTotalKm: km, courseKm: km } : {}),
        });
      } else if (!this.engine.getConfig().courseKmLocked && cached.laps && cached.laps > 1) {
        const meta = this.engine.getRouteLoopMeta();
        if (meta.lapKm > 0) {
          this.engine.updateConfig({
            courseTotalKm: Number((meta.lapKm * cached.laps + meta.leadInKm).toFixed(2)),
          });
        }
      }
      if (cached.subgroupLabel && /^[A-E]$/i.test(cached.subgroupLabel.trim())) {
        this.engine.updateConfig({
          chaserPen: `PEN ${cached.subgroupLabel.trim().toUpperCase()}`,
        });
      }
    }

    if (!this.activeEvent && cached.eventInfo) {
      this.lastAutoResolvedSubgroupId = subgroupId;
      const cleanLabel = cached.subgroupLabel
        ? cached.subgroupLabel.replace(/^PEN\s+/i, '').trim().toUpperCase()
        : null;
      const routeName = this.engine.getTelemetry().route?.routeName ?? null;
      const universalCtx = buildUniversalEventContext(cached.eventInfo, cleanLabel, routeName);
      this.engine.setActiveEventContext(universalCtx);
      this.autoResolvedEventId = cached.eventInfo.id;
    }
  }

  private async fetchDropinWorldRiders(worldId: number, nowMs: number) {
    if (!this.dropinCache || nowMs - this.dropinCache.fetchedAt >= 15_000) {
      const byWorld = new Map<
        number,
        Array<{
          playerId: number;
          fullName: string;
          distanceM: number;
          x?: number;
          z?: number;
          weightKg: number | null;
        }>
      >();
      try {
        const token = await this.getValidToken(false);
        const res = await fetch(`${ZWIFT_HOST}/relay/dropin`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            'User-Agent': 'Zwift/115 CFNetwork/758.0.2 Darwin/15.0.0',
          },
        });
        if (res.ok) {
          type DropinPlayer = {
            playerId?: number;
            id?: number;
            firstName?: string;
            lastName?: string;
            totalDistanceInMeters?: number;
            x?: number;
            y?: number;
            z?: number;
            weightInGrams?: number;
          };
          const data = (await res.json()) as {
            worlds?: Array<{
              worldId: number;
              name?: string;
              friends?: DropinPlayer[];
              followees?: DropinPlayer[];
              others?: DropinPlayer[];
              pacerBots?: DropinPlayer[];
              proPlayers?: DropinPlayer[];
            }>;
          };
          for (const w of data.worlds ?? []) {
            if (w.worldId === worldId && w.name) {
              this.engine.setRouteMeta({ worldName: w.name.replace(/^Public\s+/i, '') });
            }
            const seen = new Set<number>();
            const list: Array<{
              playerId: number;
              fullName: string;
              distanceM: number;
              x?: number;
              z?: number;
              weightKg: number | null;
            }> = [];
            const buckets = [
              ...(w.friends ?? []),
              ...(w.followees ?? []),
              ...(w.pacerBots ?? []),
              ...(w.proPlayers ?? []),
              ...(w.others ?? []),
            ];
            for (const p of buckets) {
              const pid = p.playerId ?? p.id;
              if (!pid || seen.has(pid)) continue;
              seen.add(pid);
              list.push({
                playerId: pid,
                fullName: `${p.firstName ?? ''} ${p.lastName ?? ''}`.trim() || `Rider #${pid}`,
                distanceM: p.totalDistanceInMeters ?? 0,
                x: typeof p.x === 'number' ? p.x : undefined,
                z: typeof p.z === 'number' ? p.z : typeof p.y === 'number' ? p.y : undefined,
                weightKg: p.weightInGrams ? Number((p.weightInGrams / 1000).toFixed(1)) : null,
              });
            }
            byWorld.set(w.worldId, list);
          }
        }
      } catch {
        // non-critical
      }
      this.dropinCache = { fetchedAt: nowMs, byWorld };
    }
    return this.dropinCache.byWorld.get(worldId) ?? [];
  }

  private async pollNearbyRiders(
    worldId: number,
    watched: {
      id: number;
      fullName: string;
      weightKg: number | null;
      pen: string;
      subgroupId?: number;
      player: NonNullable<Awaited<ReturnType<ZwiftApiProvider['fetchRelayPlayerState']>>>;
    },
    alreadyFetched: Map<number, NonNullable<Awaited<ReturnType<ZwiftApiProvider['fetchRelayPlayerState']>>>>,
    nowMs: number
  ) {
    interface Candidate {
      id: number;
      fullName: string;
      pen: string;
      weightKg: number | null;
      priority: number; // 0 = subgroup/roster, 1 = world/friends
      estDistM?: number;
      x?: number;
      z?: number;
    }

    const candidates = new Map<number, Candidate>();
    const addCandidate = (c: Candidate) => {
      if (c.id === watched.id) return;
      const existing = candidates.get(c.id);
      if (!existing || c.priority < existing.priority) {
        candidates.set(c.id, {
          ...existing,
          ...c,
          pen: c.pen !== '—' ? c.pen : existing?.pen ?? '—',
          weightKg: c.weightKg ?? existing?.weightKg ?? null,
        });
      }
    };

    // 1. Live Roster riders
    for (const r of this.engine.getRoster()) {
      if (r.status === 'Riding' || alreadyFetched.has(r.id)) {
        addCandidate({
          id: r.id,
          fullName: r.name,
          pen: r.pen,
          weightKg: r.weightKg,
          priority: 0,
          estDistM: r.distanceM,
        });
      }
    }

    // 2. Event subgroup entrants (when watched rider is in a race / group ride)
    const subgroupId = watched.player.groupId || watched.subgroupId;
    if (subgroupId && subgroupId > 0) {
      const entrants = await this.fetchSubgroupEntrants(subgroupId, nowMs);
      for (const e of entrants) {
        addCandidate({
          id: e.id,
          fullName: e.fullName,
          pen: watched.pen,
          weightKg: e.weightKg,
          priority: 0,
        });
      }
    }

    // 3. Active riders in the same world from /relay/dropin + /relay/worlds/{id}
    const [dropinRiders, worldFriends] = await Promise.all([
      this.fetchDropinWorldRiders(worldId, nowMs),
      (async () => {
        try {
          const token = await this.getValidToken(false);
          const res = await fetch(`${ZWIFT_HOST}/relay/worlds/${worldId}`, {
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
              'User-Agent': 'Zwift/115 CFNetwork/758.0.2 Darwin/15.0.0',
            },
          });
          if (!res.ok) return [];
          const data = (await res.json()) as {
            name?: string;
            playerCount?: number;
            totalPlayers?: number;
            worldAttributes?: { playerCount?: number };
            friendsInWorld?: Array<{
              playerId: number;
              firstName?: string;
              lastName?: string;
              mapId?: number;
              totalDistanceInMeters?: number;
              x?: number;
              y?: number;
            }>;
          };
          const wCount =
            typeof data.playerCount === 'number'
              ? data.playerCount
              : typeof data.worldAttributes?.playerCount === 'number'
              ? data.worldAttributes.playerCount
              : typeof data.totalPlayers === 'number'
              ? data.totalPlayers
              : undefined;
          if (wCount && wCount > 0) {
            this.worldCountCache.set(worldId, { count: wCount, fetchedAt: nowMs });
          }
          if (data.name) {
            this.engine.setRouteMeta({ worldName: data.name.replace(/^Public\s+/i, '') });
          }
          return (data.friendsInWorld ?? []).filter((f) => !f.mapId || f.mapId === worldId);
        } catch {
          return [];
        }
      })(),
    ]);

    const liveUdpStates = (this.gameRelay?.getLiveStates?.() ?? []).filter((e) => nowMs - e.receivedAt <= 12_000);
    for (const entry of liveUdpStates) {
      const st = entry?.state;
      const pid = st?.id;
      if (!pid || pid === watched.id) continue;
      alreadyFetched.set(pid, st);
      const cached = this.profileCache.get(pid);
      addCandidate({
        id: pid,
        fullName: cached?.fullName || `Rider #${pid}`,
        pen: '—',
        weightKg: cached?.weightKg ?? null,
        priority: 0,
        estDistM: st.distance ?? 0,
        x: st.x,
        z: st.z,
      });
    }

    // Only fall back to world drop-ins / friends when UDP proximity relay has no riders
    for (const d of dropinRiders) {
      addCandidate({
        id: d.playerId,
        fullName: d.fullName,
        pen: '—',
        weightKg: d.weightKg,
        priority: 1,
        estDistM: d.distanceM,
        x: d.x,
        z: d.z,
      });
    }
    for (const f of worldFriends) {
      addCandidate({
        id: f.playerId,
        fullName: `${f.firstName ?? ''} ${f.lastName ?? ''}`.trim() || `Rider #${f.playerId}`,
        pen: '—',
        weightKg: null,
        priority: 1,
        estDistM: f.totalDistanceInMeters,
        x: f.x,
        z: f.y,
      });
    }

    const watchedDistM = watched.player.distance ?? 0;
    const watchedX = watched.player.x;
    const watchedZ = watched.player.z;
    const watchedSpeedKmh = watched.player.speedKmh ?? 0;
    const refSpeedMps = watchedSpeedKmh > 5 ? watchedSpeedKmh / 3.6 : 9.5;

    // Pre-rank candidates by priority & proximity so we poll the closest 20 live riders
    const ranked = Array.from(candidates.values()).sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      const distA =
        watchedX !== undefined && watchedZ !== undefined && a.x !== undefined && a.z !== undefined
          ? Math.hypot(watchedX - a.x, watchedZ - a.z)
          : a.estDistM !== undefined
            ? Math.abs(watchedDistM - a.estDistM) * 100
            : Number.MAX_SAFE_INTEGER;
      const distB =
        watchedX !== undefined && watchedZ !== undefined && b.x !== undefined && b.z !== undefined
          ? Math.hypot(watchedX - b.x, watchedZ - b.z)
          : b.estDistM !== undefined
            ? Math.abs(watchedDistM - b.estDistM) * 100
            : Number.MAX_SAFE_INTEGER;
      return distA - distB;
    });

    const toConsider = ranked.slice(0, MAX_REST_NEARBY_CANDIDATES);
    // Avoid Zwift relay rate-limiting: reuse fresh cached PlayerStates and only fetch up to 8 stale riders per cycle
    const staleToFetch = toConsider
      .filter((c) => {
        if (alreadyFetched.has(c.id)) return false;
        const cached = this.nearbyStateCache.get(c.id);
        return !cached || nowMs - cached.fetchedAt >= 5000;
      })
      .sort((a, b) => {
        const ta = this.nearbyStateCache.get(a.id)?.fetchedAt ?? 0;
        const tb = this.nearbyStateCache.get(b.id)?.fetchedAt ?? 0;
        return ta - tb;
      })
      .slice(0, 8);

    await Promise.all(
      staleToFetch.map(async (cand) => {
        const st = await this.fetchRelayPlayerState(worldId, cand.id).catch(() => null);
        if (this.isValidPlayerState(st)) {
          this.nearbyStateCache.set(cand.id, { st, fetchedAt: nowMs });
        }
      })
    );

    // Update cache with any already-fetched states (roster / watched)
    for (const [id, st] of alreadyFetched.entries()) {
      this.nearbyStateCache.set(id, { st, fetchedAt: nowMs });
    }

    const liveEntries: Array<FsNearbyRider & { sortDistM: number; priority: number }> = [];

    for (const cand of toConsider) {
      const cached = this.nearbyStateCache.get(cand.id);
      const st =
        alreadyFetched.get(cand.id) ??
        (cached && nowMs - cached.fetchedAt <= 45_000 ? cached.st : null);

      const powerW = st?.power ?? 0;
      const speedKmh = st?.speedKmh ?? 0;
      const candDistM = st?.distance ?? cand.estDistM ?? 0;
      const weight = cand.weightKg || 75;
      const wkg = st ? (powerW > 0 ? Number((powerW / weight).toFixed(1)) : 0) : null;

      let gapSec = 0;
      let sortDistM = 0;
      const sameGroup = Boolean(subgroupId && st?.groupId && st.groupId === subgroupId);
      const candX = st?.x ?? cand.x;
      const candZ = st?.z ?? cand.z;

      if (sameGroup && watchedDistM > 0 && candDistM > 0) {
        const diffM = watchedDistM - candDistM;
        gapSec = Math.round(diffM / refSpeedMps);
        sortDistM = Math.abs(diffM);
      } else if (
        watchedX !== undefined &&
        watchedZ !== undefined &&
        candX !== undefined &&
        candZ !== undefined
      ) {
        const dx = candX - watchedX;
        const dz = candZ - watchedZ;
        const rawDist = Math.hypot(dx, dz);
        const euclidM = rawDist / 100;
        const fwd = this.watchedForwardVec;
        const sign = fwd ? ((dx * fwd.fx + dz * fwd.fz) >= 0 ? -1 : 1) : (candDistM > watchedDistM ? -1 : 1);
        gapSec = Math.round((euclidM / refSpeedMps) * sign);
        sortDistM = euclidM;
      } else {
        continue;
      }

      const maxNearbyDistM = sameGroup ? 1500 : 450;
      if (sortDistM > maxNearbyDistM || Math.abs(gapSec) > (sameGroup ? 120 : 45)) {
        continue;
      }
      const cachedProf = this.profileCache.get(cand.id);
      const restEntryStale =
        !alreadyFetched.has(cand.id) &&
        (!cached || nowMs - cached.fetchedAt > 5000);
      liveEntries.push({
        athleteId: cand.id,
        fullName: cand.fullName,
        pen: cand.pen,
        gapSec,
        gapMeters: Number((gapSec < 0 ? sortDistM : -sortDistM).toFixed(1)),
        speedKmh,
        powerW,
        wkg,
        heartrate: st?.heartrate && st.heartrate > 0 ? st.heartrate : null,
        distanceKm: Number((candDistM / 1000).toFixed(1)),
        avatarUrl: cachedProf?.avatarUrl ?? null,
        isWatching: false,
        ...(restEntryStale ? { isStale: true } : {}),
        sortDistM,
        priority: cand.priority,
      });
    }

    const watchedPower = watched.player.power ?? 0;
    const watchedWkg =
      watched.weightKg && watched.weightKg > 0
        ? Number((watchedPower / watched.weightKg).toFixed(1))
        : watchedPower > 0
          ? Number((watchedPower / 75).toFixed(1))
          : null;

    const watchedEntry: FsNearbyRider = {
      athleteId: watched.id,
      fullName: watched.fullName,
      pen: watched.pen,
      gapSec: 0,
      speedKmh: watchedSpeedKmh,
      powerW: watchedPower,
      wkg: watchedWkg,
      heartrate:
        watched.player.heartrate && watched.player.heartrate > 0
          ? watched.player.heartrate
          : null,
      distanceKm: Number((watchedDistM / 1000).toFixed(2)),
      isWatching: true,
    };

    // Keep the 14 physically closest riders for legacy telemetry.nearby compatibility,
    // while exposing up to 80 evaluated REST live riders in peloton.liveRiders.
    liveEntries.sort((a, b) => a.sortDistM - b.sortDistM);
    const closest = liveEntries.slice(0, 14).map(({ sortDistM: _s, priority: _p, ...rider }) => rider);
    const combined = [...closest, watchedEntry].sort((a, b) => a.gapSec - b.gapSec);
    const sharedRestRiders = buildSharedLiveRiders(
      liveEntries,
      watchedEntry,
      refSpeedMps,
      MAX_SHARED_LIVE_RIDERS
    );
    this.lastRestNearbyRiders = closest;
    this.lastRestSharedRiders = sharedRestRiders;
    this.lastRestNearbyFetchedAt = nowMs;
    if (shouldApplyRestNearbySnapshot(this.lastUdpRelayPacketAt, nowMs)) {
      nearbyDiag.record('rest_snapshot_applied', { count: combined.length, sharedCount: sharedRestRiders.length, watchedId: watched.id });
      this.engine.setNearby(combined, 'snapshot', nowMs);
      this.engine.setPeloton({
        totalNearby: sharedRestRiders.length,
        aheadCount: liveEntries.filter((r) => r.gapSec < 0).length,
        behindCount: liveEntries.filter((r) => r.gapSec >= 0).length,
        groups: [],
        radarDots: [],
        trail: [],
        liveRiders: sharedRestRiders,
      });
    } else {
      nearbyDiag.record('rest_snapshot_skipped', { count: combined.length, udpAgeMs: nowMs - this.lastUdpRelayPacketAt }, 'rest_snapshot_skipped');
    }
  }

  private isValidPlayerState(
    st: Awaited<ReturnType<ZwiftApiProvider['fetchRelayPlayerState']>>
  ): st is NonNullable<Awaited<ReturnType<ZwiftApiProvider['fetchRelayPlayerState']>>> {
    return Boolean(
      st &&
        (st.id !== undefined ||
          st.distance !== undefined ||
          st.timeSec !== undefined ||
          st.power !== undefined ||
          st.speedKmh !== undefined)
    );
  }

  private async resolveRiderWorldId(riderId: number, fallbackWorldId: number, nowMs: number): Promise<number> {
    const cached = this.riderWorldCache.get(riderId);
    if (cached && nowMs - cached.checkedAt < 30_000) {
      return cached.worldId ?? fallbackWorldId;
    }
    try {
      const prof = await this.lookupProfile(riderId);
      const foundWorld = prof.riding && prof.worldId ? prof.worldId : null;
      this.riderWorldCache.set(riderId, { worldId: foundWorld, checkedAt: nowMs });
      return foundWorld ?? fallbackWorldId;
    } catch {
      this.riderWorldCache.set(riderId, { worldId: null, checkedAt: nowMs });
      return fallbackWorldId;
    }
  }

  private async pollRosterLiveTelemetry(
    worldId: number,
    alreadyFetched: Map<number, NonNullable<Awaited<ReturnType<ZwiftApiProvider['fetchRelayPlayerState']>>>>,
    nowMs: number
  ) {
    const riderIds = this.engine.getActivePollRiderIds(12);
    if (riderIds.length === 0) return;

    await Promise.all(
      riderIds.map(async (riderId) => {
        let st = alreadyFetched.get(riderId) ?? null;
        if (!st) {
          st = await this.fetchRelayPlayerState(worldId, riderId).catch(() => null);
          if (!this.isValidPlayerState(st)) {
            const altWorld = await this.resolveRiderWorldId(riderId, worldId, nowMs);
            if (altWorld !== worldId) {
              st = await this.fetchRelayPlayerState(altWorld, riderId).catch(() => null);
            }
          }
        }

        if (!this.isValidPlayerState(st)) {
          this.engine.markRiderOffline(riderId);
          return;
        }

        this.engine.recordLiveRiderState({
          riderId,
          distanceM: st.distance ?? 0,
          eventDistanceM: st.eventDistanceM,
          laps: st.laps,
          reverse: st.reverse,
          speedKmh: st.speedKmh ?? 0,
          powerW: st.power ?? 0,
          timeSec: st.timeSec ?? 0,
          worldTime: st.worldTime,
          eventSubgroupId: st.groupId,
          x: st.x,
          z: st.z,
          updatedAtMs: nowMs,
        });
      })
    );

    this.engine.recomputeLiveGap(nowMs);
  }

  private async pollOnce() {
    if (!this.mainTokens || !this.profile) return;
    try {
      const me = await this.zwiftFetch<{
        id: number;
        worldId?: number;
        riding?: boolean;
        currentActivityId?: number;
        totalDistance?: number;
        eventSubgroupId?: number;
      }>(`/profiles/${this.profile.id}`, !this.mainTokens && Boolean(this.monitorTokens));

      const now = Date.now();
      let gotLiveRelay = false;

      const worldId = me.worldId || 1;
      const selfUdpEntry = this.gameRelay
        .getLiveStates()
        .find((e) => now - e.receivedAt <= UDP_RIDER_RETENTION_MS && e.state.id === me.id);
      const selfUdp = selfUdpEntry?.state;
      const selfPlayer =
        (me.riding && me.worldId) || this.watchMode === 'auto'
          ? await this.fetchRelayPlayerState(worldId, me.id).catch(() => null)
          : null;

      let targetRiderId = me.id;
      if (typeof this.watchMode === 'number') {
        targetRiderId = this.watchMode;
        this.lastAutoWatchId = null;
        this.autoSelfConfirmCount = 0;
      } else if (this.watchMode === 'self') {
        targetRiderId = me.id;
        this.lastAutoWatchId = null;
        this.autoSelfConfirmCount = 0;
      } else if (this.watchMode === 'auto') {
        const wId =
          selfUdp?.watchingRiderId !== undefined
            ? selfUdp.watchingRiderId
            : selfPlayer?.watchingRiderId;
        const nextWatch = resolveAutoWatchTarget(
          me.id,
          wId,
          this.lastAutoWatchId,
          this.autoSelfConfirmCount
        );
        targetRiderId = nextWatch.targetRiderId;
        this.lastAutoWatchId = nextWatch.lastAutoWatchId;
        this.autoSelfConfirmCount = nextWatch.selfConfirmCount;
      }

      const isWatchingOther = targetRiderId !== me.id;
      let activePlayer = selfPlayer;
      let activeWorldId = worldId;
      let athleteMeta = {
        id: me.id,
        firstName: this.profile.firstName,
        lastName: this.profile.lastName,
        fullName: `${this.profile.firstName} ${this.profile.lastName}`.trim(),
        weightKg: parseZwiftWeightKg(this.profile),
      };

      let watchedSubgroupId: number | undefined = me.eventSubgroupId;

      if (isWatchingOther) {
        const watchedProf = await this.getCachedProfile(targetRiderId);
        // Resolve watched rider's actual world & event subgroup (cached 20s)
        const cachedWorld = this.riderWorldCache.get(targetRiderId);
        let profDetails: Awaited<ReturnType<ZwiftApiProvider['lookupProfile']>> | null = null;
        if (!cachedWorld || now - cachedWorld.checkedAt >= 20_000) {
          profDetails = await this.lookupProfile(targetRiderId).catch(() => null);
          if (profDetails) {
            this.riderWorldCache.set(targetRiderId, {
              worldId: profDetails.riding && profDetails.worldId ? profDetails.worldId : null,
              eventSubgroupId: profDetails.eventSubgroupId,
              checkedAt: now,
            });
          }
        }
        const curRoute = this.engine.getTelemetry().route;
        const catalogRoute = curRoute.routeName
          ? findZwiftRoute({ name: curRoute.routeName })
          : null;
        const catalogWorldName = (catalogRoute?.world || curRoute.worldName || '')
          .replace(/\s*\(\d+\)\s*$/, '')
          .trim()
          .toLowerCase();
        const catalogWorldId = catalogWorldName ? WORLD_ID_BY_NAME[catalogWorldName] : undefined;

        const resolvedWorld = profDetails?.worldId ?? cachedWorld?.worldId;
        if (catalogWorldId) {
          activeWorldId = catalogWorldId;
        } else if (resolvedWorld) {
          activeWorldId = resolvedWorld;
        }
        watchedSubgroupId = profDetails?.eventSubgroupId ?? cachedWorld?.eventSubgroupId;

        athleteMeta = {
          id: watchedProf.id,
          firstName: watchedProf.firstName,
          lastName: watchedProf.lastName,
          fullName: watchedProf.fullName,
          weightKg: watchedProf.weightKg,
        };
        let watchedPlayer = await this.fetchRelayPlayerState(activeWorldId, targetRiderId).catch(
          () => null
        );
        // If the watched rider wasn't found in activeWorldId (even if profile worldId was stale), probe active Zwift worlds!
        if (!watchedPlayer) {
          const probeOrder = [
            ...(resolvedWorld && resolvedWorld !== activeWorldId ? [resolvedWorld] : []),
            13, 1, 9, 10, 11, 2, 3, 4, 5, 7, 8,
          ];
          for (const candidateWorld of probeOrder) {
            if (candidateWorld === activeWorldId) continue;
            const probe = await this.fetchRelayPlayerState(candidateWorld, targetRiderId).catch(
              () => null
            );
            if (probe && (probe.id !== undefined || probe.distance !== undefined || probe.x !== undefined)) {
              activeWorldId = candidateWorld;
              watchedPlayer = probe;
              this.riderWorldCache.set(targetRiderId, {
                worldId: candidateWorld,
                eventSubgroupId: watchedSubgroupId,
                checkedAt: now,
              });
              break;
            }
          }
        }
        if (
          watchedPlayer &&
          (watchedPlayer.id !== undefined ||
            watchedPlayer.distance !== undefined ||
            watchedPlayer.timeSec !== undefined ||
            watchedPlayer.power !== undefined ||
            watchedPlayer.speedKmh !== undefined)
        ) {
          activePlayer = watchedPlayer;
        }
      }

      const prevWatchedId = this.activeWatchedId;
      this.activeWatchedId = athleteMeta.id;
      this.activeWatchedName = athleteMeta.fullName;
      if (prevWatchedId !== null && prevWatchedId !== athleteMeta.id) {
        (this as any).lastAutoUdpRouteId = null;
        this.lastWatchedRestState = null;
        this.lastWatchedPos = null;
        this.watchedForwardVec = null;
        this.lastRestNearbyRiders = [];
        this.lastRestSharedRiders = [];
        this.lastRestNearbyFetchedAt = 0;
      }
      if (activePlayer && (activePlayer.x !== undefined || activePlayer.z !== undefined)) {
        this.lastWatchedRestState = { id: athleteMeta.id, state: activePlayer, updatedAt: now };
        if (activePlayer.x !== undefined && activePlayer.z !== undefined) {
          const res = updateWatchedMotionFromSample({
            watchedId: athleteMeta.id,
            x: activePlayer.x,
            z: activePlayer.z,
            source: 'rest',
            sampleTs: now,
            lastUdpAt:
              this.lastUdpWatched?.id === athleteMeta.id ? this.lastUdpWatched.updatedAt : 0,
            state: {
              lastWatchedPos: this.lastWatchedPos,
              watchedForwardVec: this.watchedForwardVec,
            },
          });
          this.lastWatchedPos = res.state.lastWatchedPos;
          this.watchedForwardVec = res.state.watchedForwardVec;
        }
      }
      const effectiveRestWorldId =
        resolveActiveRouteWorldId(
          this.engine.getTelemetry().route.worldName,
          activeWorldId
        ) ?? activeWorldId;
      if (this.monitorTokens && this.monitorProfileId && this.gameRelay.getStatus().enabled) {
        const freshRelayPos =
          this.lastUdpWatched &&
          this.lastUdpWatched.id === athleteMeta.id &&
          now - this.lastUdpWatched.updatedAt <= UDP_RIDER_RETENTION_MS
            ? this.lastUdpWatched.state
            : activePlayer;
        this.gameRelay.setWatchTarget(athleteMeta.id, effectiveRestWorldId, {
          x: freshRelayPos?.x ?? activePlayer?.x,
          z: freshRelayPos?.z ?? activePlayer?.z,
          yRaw: freshRelayPos?.yRaw ?? activePlayer?.yRaw,
          f19: freshRelayPos?.f19 ?? activePlayer?.f19,
        });
      } else if (this.lastCredentials?.monitorUsername && this.lastCredentials?.monitorPassword) {
        void this.ensureMonitorRelayActive(athleteMeta.id, effectiveRestWorldId);
      }

      if (
        activePlayer &&
        (activePlayer.id !== undefined ||
          activePlayer.distance !== undefined ||
          activePlayer.timeSec !== undefined ||
          activePlayer.power !== undefined ||
          activePlayer.speedKmh !== undefined)
      ) {
        gotLiveRelay = true;
        // Prefer fresher real-time UDP packet over lagging REST poll (REST can lag 10-15s behind live!)
        const udpFresh = isUdpRouteProgressFresh(
          this.lastUdpWatched,
          athleteMeta.id,
          activePlayer.distance,
          now
        );
        const bestPlayer = udpFresh ? this.lastUdpWatched!.state : activePlayer;

        const liveSubgroupId =
          bestPlayer.groupId || (isWatchingOther ? watchedSubgroupId : me.eventSubgroupId) || 0;
        const inEventNow = Boolean(
          this.engine.getStatus().zwiftUser?.activeEventId || liveSubgroupId > 0
        );
        const rawRiddenKm =
          inEventNow && bestPlayer.eventDistanceM !== undefined && bestPlayer.eventDistanceM > 0
            ? Number((bestPlayer.eventDistanceM / 1000).toFixed(3))
            : bestPlayer.distance !== undefined
              ? Number((bestPlayer.distance / 1000).toFixed(3))
              : 0;
        if (!udpFresh && bestPlayer.altitudeM !== undefined) {
          this.engine.recordLiveElevation(rawRiddenKm, bestPlayer.altitudeM, athleteMeta.id);
        }
        void zwiftRoadGraph.ensureLoaded();
      if ((bestPlayer as any).routeId && (bestPlayer as any).routeId > 0 && (this as any).lastAutoUdpRouteId !== (bestPlayer as any).routeId) {
        (this as any).lastAutoUdpRouteId = (bestPlayer as any).routeId;
        this.engine.applyZwiftRoute({ id: (bestPlayer as any).routeId }, undefined, undefined, false, inEventNow);
      }
        if (liveSubgroupId > 0) {
          if (this.lastAutoResolvedSubgroupId !== liveSubgroupId) {
            await this.resolveEventSubgroupRoute(liveSubgroupId, now).catch(() => undefined);
          }
        } else if (this.lastAutoResolvedSubgroupId !== null) {
          this.lastAutoResolvedSubgroupId = null;
          if (!this.activeEvent && this.autoResolvedEventId !== null) {
            this.autoResolvedEventId = null;
            this.engine.setActiveEventContext(null);
          }
        }

        let remainingKm = this.engine.getTelemetry().route.remainingKm;
        let nextTotalKm: number | undefined;
        if (!udpFresh) {
          const graphLoc = zwiftRoadGraph.locateRiderOnRoute({
            routeId: (bestPlayer as any).routeId,
            routeName: this.engine.getTelemetry().route.routeName,
            worldId: effectiveRestWorldId,
            roadId: bestPlayer.roadId,
            roadTime: bestPlayer.roadTime,
            reverse: bestPlayer.reverse,
            riderId: athleteMeta.id,
          });
          const gpsMatch = graphLoc
            ? { lapKmPos: graphLoc.lapKmPos, isInLeadIn: graphLoc.isInLeadIn }
            : bestPlayer.x !== undefined && bestPlayer.z !== undefined
              ? this.engine.recordLiveGpsPosition(bestPlayer.x, bestPlayer.z, athleteMeta.id)
              : null;

          const freshLoopMeta = this.engine.getRouteLoopMeta();
          const progress = computeRiderRouteProgress({
            rawKm: rawRiddenKm,
            courseTotalKm: this.engine.getConfig().courseTotalKm,
            loopMeta: freshLoopMeta,
            gpsMatch,
            hasGraphLoc: Boolean(graphLoc),
            preferGraphLocOnLap1: true,
            laps: bestPlayer.laps,
            isWatchingOther,
            inEventNow,
          });
          nextTotalKm = progress.nextTotalKm;
          remainingKm =
            progress.totalKm > 0
              ? Number(Math.max(0, progress.totalKm - progress.effectiveRiddenKm).toFixed(3))
              : 0;
          this.engine.setActiveLapMode(progress.lapNumber, progress.isInLeadIn);
          this.engine.setRouteProgress(progress.routeProgressKm, progress.routeProgressTotalKm);
          const roadSegEval = zwiftRoadGraph.evaluateNextSegments({
            routeId: (bestPlayer as any).routeId,
            routeName: this.engine.getTelemetry().route.routeName,
            worldId: effectiveRestWorldId,
            roadId: bestPlayer.roadId,
            roadTime: bestPlayer.roadTime,
            reverse: bestPlayer.reverse,
            riderId: athleteMeta.id,
            speedKmh: bestPlayer.speedKmh ?? this.engine.getConfig().speedKmh,
            currentLap: progress.lapNumber,
          });
          roadSegmentDiag.record(
            'zwift_feed',
            {
              source: 'rest',
              riderId: athleteMeta.id,
              routeId: (bestPlayer as any).routeId ?? null,
              routeName: this.engine.getTelemetry().route.routeName,
              activeWorldId: effectiveRestWorldId,
              roadId: bestPlayer.roadId ?? null,
              roadTime: bestPlayer.roadTime ?? null,
              reverse: Boolean(bestPlayer.reverse),
              lapNumber: progress.lapNumber,
              resultPresent: Boolean(roadSegEval),
            },
            `feed:rest:${athleteMeta.id}`,
            `rest:${Boolean(roadSegEval)}:${(bestPlayer as any).routeId ?? 0}:${this.engine.getTelemetry().route.routeName}:${effectiveRestWorldId}:${bestPlayer.roadId ?? ''}`
          );
          this.engine.setRoadSegmentEvaluation(roadSegEval, now);
        }

        const powerW = bestPlayer.power ?? 0;
        const speedKmh = bestPlayer.speedKmh ?? 0;
        const heartrate = bestPlayer.heartrate ?? 0;
        const cadence = bestPlayer.cadenceRpm ?? 0;
        const courseConfig = this.engine.getConfig();
        const courseRemainingKm = courseConfig.courseKmLocked
          ? Number(Math.max(0, courseConfig.courseTotalKm - rawRiddenKm).toFixed(3))
          : remainingKm;

        if (bestPlayer.climbing !== undefined || WORLD_NAMES[activeWorldId]) {
          const curRouteName = this.engine.getTelemetry().route.routeName;
          const catalogWorld = curRouteName ? findZwiftRoute({ name: curRouteName })?.world : undefined;
          this.engine.setRouteMeta({
            ...(bestPlayer.climbing !== undefined ? { climbingM: bestPlayer.climbing } : {}),
            ...(!catalogWorld && WORLD_NAMES[activeWorldId] ? { worldName: WORLD_NAMES[activeWorldId] } : {}),
          });
        }

        this.ingestTelemetryFrame({
          athlete: athleteMeta,
          chaser: {
            speed: speedKmh,
            power: powerW,
            heartrate,
            cadence,
            distanceKm: rawRiddenKm,
            elapsedSec: bestPlayer.timeSec ?? 0,
            eventSubgroupId:
              bestPlayer.groupId ?? (isWatchingOther ? watchedSubgroupId : me.eventSubgroupId) ?? 0,
          },
          ...(!courseConfig.courseKmLocked && nextTotalKm !== undefined
            ? { courseTotalKm: nextTotalKm }
            : {}),
          courseRemainingKm,
        });

        const worldLabel = WORLD_NAMES[activeWorldId] || `World ${activeWorldId}`;
        const relaySt = this.gameRelay.getStatus();
        const relayTag = this.gameRelay.isStreaming()
          ? ` · Relay (${relaySt.nearbyTracked})`
          : relaySt.enabled || Boolean(this.lastCredentials?.monitorUsername)
            ? ' · Relay (syncing)'
            : '';
        this.engine.setStatus({
          lastUpdateTs: now,
          message: isWatchingOther
            ? `Watching ${athleteMeta.fullName} · ${powerW}W · ${speedKmh} km/h${relayTag}`
            : `Zwift Live · ${worldLabel} (${powerW}W · ${speedKmh} km/h)${relayTag}`,
        });

        const alreadyFetched = new Map<
          number,
          NonNullable<Awaited<ReturnType<ZwiftApiProvider['fetchRelayPlayerState']>>>
        >();
        alreadyFetched.set(athleteMeta.id, activePlayer);
        if (this.isValidPlayerState(selfPlayer) && me.id !== athleteMeta.id) {
          alreadyFetched.set(me.id, selfPlayer);
        }
        await this.pollRosterLiveTelemetry(activeWorldId, alreadyFetched, now);

        // Use REST snapshots when the relay is idle or has stopped reporting nearby riders.
        const cachedWc = this.worldCountCache.get(activeWorldId);
        if (!cachedWc || now - cachedWc.fetchedAt >= 15_000) {
          this.worldCountCache.set(activeWorldId, { count: cachedWc?.count ?? 0, fetchedAt: now });
          void this.getValidToken(false)
            .then((tok) =>
              fetch(`${ZWIFT_HOST}/relay/worlds/${activeWorldId}`, {
                headers: {
                  Authorization: `Bearer ${tok}`,
                  Accept: 'application/json',
                  'User-Agent': 'Zwift/115 CFNetwork/758.0.2 Darwin/15.0.0',
                },
              })
            )
            .then((r) => (r.ok ? r.json() : null))
            .then((d: any) => {
              const cnt =
                typeof d?.playerCount === 'number'
                  ? d.playerCount
                  : typeof d?.worldAttributes?.playerCount === 'number'
                  ? d.worldAttributes.playerCount
                  : typeof d?.totalPlayers === 'number'
                  ? d.totalPlayers
                  : 0;
              if (cnt > 0) {
                this.worldCountCache.set(activeWorldId, { count: cnt, fetchedAt: Date.now() });
              }
            })
            .catch(() => {});
        }
        if (
          shouldPollRestNearby(
            this.gameRelay.isStreaming(),
            this.lastRelayNearbyCount,
            this.lastRestNearbyPollAt,
            now
          )
        ) {
          this.lastRestNearbyPollAt = now;
          const watchedRoster = this.engine.getRoster().find((r) => r.id === athleteMeta.id);
          await this.pollNearbyRiders(
            activeWorldId,
            {
              id: athleteMeta.id,
              fullName: athleteMeta.fullName,
              weightKg: athleteMeta.weightKg,
              pen:
                watchedRoster?.pen ||
                this.engine.getConfig().chaserPen.replace(/^PEN\s+/i, ''),
              subgroupId: activePlayer.groupId || watchedSubgroupId,
              player: activePlayer,
            },
            alreadyFetched,
            now
          );
        }
      } else {
        // Still poll active roster/matchup riders even while spectating from menus
        await this.pollRosterLiveTelemetry(activeWorldId, new Map(), now);
      }

      if (!gotLiveRelay && me.totalDistance !== undefined && this.lastRiderSample) {
        const dtSec = (now - this.lastRiderSample.ts) / 1000;
        const ddM = me.totalDistance - this.lastRiderSample.distance;
        if (dtSec > 0 && ddM > 0) {
          const estSpeedKmh = Number(((ddM / dtSec) * 3.6).toFixed(1));
          this.engine.updateConfig({ speedKmh: estSpeedKmh });
        }
      }

      if (me.totalDistance !== undefined) {
        this.lastRiderSample = { distance: me.totalDistance, ts: now };
      }

      if (!gotLiveRelay) {
        const hasRecentUdp =
          this.lastUdpWatched !== null && now - this.lastUdpWatched.updatedAt < 12_000;
        if (!me.riding && !hasRecentUdp) {
          this.engine.setIdleState(
            `Zwift Connected (${this.profile.firstName}) — start riding in Zwift to stream live data`
          );
        } else {
          this.engine.setStatus({
            lastUpdateTs: now,
            message: me.riding
              ? `Zwift Live · World ${me.worldId ?? 1} (syncing telemetry)`
              : `Zwift Connected (${this.profile.firstName}) — start riding in Zwift to stream live data`,
          });
        }
      }
      this.onBroadcast();
    } catch (err) {
      this.engine.setStatus({
        message: `Zwift sync warning: ${err instanceof Error ? err.message : 'Unknown error'}`,
      });
    }
  }
}

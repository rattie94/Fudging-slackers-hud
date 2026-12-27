import crypto from 'node:crypto';
import type { ChaseTelemetry, FsNearbyRider, PelotonGroup, TacticalAlert } from '../types.js';
import {
  DEFAULT_SESSION_RETENTION_LIMIT,
  MAX_SESSION_RETENTION_LIMIT,
  MIN_SESSION_RETENTION_LIMIT,
  type PredictionConfidence,
  type RaceIntelStore,
  type RaceMode,
  type RaceSessionRecord,
  type RaceSessionType,
} from '../storage/raceIntelStore.js';
import type { LocalStore } from '../storage/store.js';

export interface RaceIntelPreferences {
  raceMode: RaceMode;
  sessionRecordingEnabled: boolean;
  sessionRetentionLimit: number;
  watchlistRiderIds: number[];
  showChasePredictions: boolean;
  chaseSampleIntervalSec: number;
}

export interface ChaseGroupLadderItem {
  id: string;
  label: string;
  riders: number;
  speedKmh: number;
  avgWkg: number | null;
  gapSec: number;
  isWatchingGroup: boolean;
}

export interface RiderMovementItem {
  athleteId: number;
  fullName: string;
  kind: 'bridging' | 'dropping';
  gapSec: number;
  deltaSec: number;
  powerW: number;
  wkg: number | null;
}

export interface WatchlistComparisonItem {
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
}

export interface RaceIntelSnapshot {
  tsMs: number;
  dataFreshnessMs: number;
  isStale: boolean;
  activeMode: RaceMode;
  suggestedMode: RaceMode;
  sessionType: RaceSessionType;
  activeSession: RaceSessionRecord | null;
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
    nextSprint: unknown;
    nextClimb: unknown;
  };
  chase: {
    groupLadder: ChaseGroupLadderItem[];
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
    bridgingRiders: RiderMovementItem[];
    droppedRiders: RiderMovementItem[];
  };
  tacticalAlerts: TacticalAlert[];
  nearbyCount: number;
  comparison: WatchlistComparisonItem[];
  preferences: RaceIntelPreferences;
}

const VALID_RACE_MODES: readonly RaceMode[] = [
  'auto',
  'chase',
  'scratch_crit',
  'points_sprint',
  'hill_climb',
  'elimination',
  'itt',
  'ttt',
  'group_ride',
];

export function normalizeRaceMode(raw: unknown): RaceMode {
  return typeof raw === 'string' && VALID_RACE_MODES.includes(raw as RaceMode)
    ? (raw as RaceMode)
    : 'auto';
}

export class RaceIntelEngine {
  private activeSession: RaceSessionRecord | null = null;
  private powerSamples: number[] = [];
  private rolling30Sum = 0;
  private rolling30Window: number[] = [];
  private npFourthSum = 0;
  private npFourthCount = 0;
  private lastSampleTsMs = 0;
  private lastChaseSampleTsMs = 0;
  private gapHistoryCount = 0;
  private prevGapStatus: string | null = null;
  private prevGroupCount = 0;
  private recentGroupSignatures: string[] = [];
  private prevNearbyMap = new Map<number, { gapSec: number; tsMs: number }>();
  private seenSegmentAttemptIds = new Set<string>();
  private lastMovementEventTs = new Map<string, number>();

  constructor(
    private readonly raceStore: RaceIntelStore,
    private readonly localStore?: LocalStore
  ) {
    this.raceStore.recoverInterruptedSessions();
  }

  public getPreferences(): RaceIntelPreferences {
    const prefs = this.localStore?.getState().preferences;
    const rawLimit = Number(prefs?.sessionRetentionLimit ?? DEFAULT_SESSION_RETENTION_LIMIT);
    const retention = Number.isFinite(rawLimit)
      ? Math.max(MIN_SESSION_RETENTION_LIMIT, Math.min(MAX_SESSION_RETENTION_LIMIT, Math.floor(rawLimit)))
      : DEFAULT_SESSION_RETENTION_LIMIT;
    const rawInterval = Number(prefs?.chaseSampleIntervalSec ?? 5);
    const interval = Number.isFinite(rawInterval)
      ? Math.max(2, Math.min(30, Math.floor(rawInterval)))
      : 5;
    const rawWatchlist = Array.isArray(prefs?.watchlistRiderIds) ? prefs.watchlistRiderIds : [];
    const watchlist = Array.from(
      new Set(rawWatchlist.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0))
    ).slice(0, 20);

    return {
      raceMode: normalizeRaceMode(prefs?.raceMode),
      sessionRecordingEnabled: prefs?.sessionRecordingEnabled !== false,
      sessionRetentionLimit: retention,
      watchlistRiderIds: watchlist,
      showChasePredictions: prefs?.showChasePredictions !== false,
      chaseSampleIntervalSec: interval,
    };
  }

  public updatePreferences(patch: Partial<RaceIntelPreferences>): RaceIntelPreferences {
    const current = this.getPreferences();
    const next: RaceIntelPreferences = {
      raceMode: patch.raceMode !== undefined ? normalizeRaceMode(patch.raceMode) : current.raceMode,
      sessionRecordingEnabled:
        typeof patch.sessionRecordingEnabled === 'boolean'
          ? patch.sessionRecordingEnabled
          : current.sessionRecordingEnabled,
      sessionRetentionLimit:
        typeof patch.sessionRetentionLimit === 'number' && Number.isFinite(patch.sessionRetentionLimit)
          ? Math.max(
              MIN_SESSION_RETENTION_LIMIT,
              Math.min(MAX_SESSION_RETENTION_LIMIT, Math.floor(patch.sessionRetentionLimit))
            )
          : current.sessionRetentionLimit,
      watchlistRiderIds: Array.isArray(patch.watchlistRiderIds)
        ? Array.from(
            new Set(
              patch.watchlistRiderIds.filter(
                (n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0
              )
            )
          ).slice(0, 20)
        : current.watchlistRiderIds,
      showChasePredictions:
        typeof patch.showChasePredictions === 'boolean'
          ? patch.showChasePredictions
          : current.showChasePredictions,
      chaseSampleIntervalSec:
        typeof patch.chaseSampleIntervalSec === 'number' && Number.isFinite(patch.chaseSampleIntervalSec)
          ? Math.max(2, Math.min(30, Math.floor(patch.chaseSampleIntervalSec)))
          : current.chaseSampleIntervalSec,
    };

    if (this.localStore) {
      this.localStore.savePreferences(next);
    }
    this.raceStore.enforceRetention(next.sessionRetentionLimit);
    return next;
  }

  public suggestRaceMode(telemetry: ChaseTelemetry): RaceMode {
    if (telemetry.ttt?.active) return 'ttt';
    if (telemetry.activeEvent && telemetry.activeEvent.formatConfidence !== 'LOW') {
      return telemetry.activeEvent.inferredFormat;
    }
    if (
      telemetry.derived.racePhase === 'RACING' ||
      telemetry.derived.racePhase === 'PRE_TARGET' ||
      telemetry.derived.racePhase === 'TARGET_OUT_CHASER_WAITING' ||
      telemetry.config.targetStartIso !== null
    ) {
      return 'chase';
    }
    return 'group_ride';
  }

  private resolveSessionType(mode: RaceMode, telemetry: ChaseTelemetry): RaceSessionType {
    switch (mode) {
      case 'chase':
        return 'chase_race';
      case 'ttt':
        return 'ttt';
      case 'scratch_crit':
      case 'points_sprint':
      case 'hill_climb':
      case 'elimination':
      case 'itt':
        return 'structured_race';
      case 'group_ride':
        return telemetry.nearby.length > 0 ? 'group_ride' : 'free_ride';
      default:
        return telemetry.nearby.length > 0 ? 'group_ride' : 'free_ride';
    }
  }

  private computeWindowPeak(samples: number[], windowSize: number): number | null {
    if (samples.length < windowSize) return null;
    let sum = 0;
    for (let i = 0; i < windowSize; i++) sum += samples[i];
    let best = sum / windowSize;
    for (let i = windowSize; i < samples.length; i++) {
      sum += samples[i] - samples[i - windowSize];
      const avg = sum / windowSize;
      if (avg > best) best = avg;
    }
    return Math.round(best);
  }

  private buildGroupLadder(telemetry: ChaseTelemetry): ChaseGroupLadderItem[] {
    const pelotonGroups: PelotonGroup[] = telemetry.peloton?.groups ?? [];
    if (pelotonGroups.length > 0) {
      return pelotonGroups.map((g) => ({
        id: g.id,
        label: g.label,
        riders: g.riders,
        speedKmh: Number(g.speedKmh.toFixed(1)),
        avgWkg: Number.isFinite(g.avgWkg) && g.avgWkg > 0 ? Number(g.avgWkg.toFixed(2)) : null,
        gapSec: Number(g.gapSec.toFixed(1)),
        isWatchingGroup: Boolean(g.isWatchingGroup),
      }));
    }
    return (telemetry.groups ?? []).map((g) => ({
      id: g.id,
      label: g.label,
      riders: g.size,
      speedKmh: Number(g.speedKmh.toFixed(1)),
      avgWkg: g.wkg !== null ? Number(g.wkg.toFixed(2)) : null,
      gapSec: Number(g.gapSec.toFixed(1)),
      isWatchingGroup: Boolean(g.watching),
    }));
  }

  private evaluateChaseConfidence(
    telemetry: ChaseTelemetry,
    groupLadder: ChaseGroupLadderItem[],
    nowMs: number
  ): { confidence: PredictionConfidence; reason: string; allowPrediction: boolean } {
    if (telemetry.paused) {
      return {
        confidence: 'INSUFFICIENT',
        reason: 'Telemetry paused',
        allowPrediction: false,
      };
    }
    const ageMs = Math.max(0, nowMs - (telemetry.timestamp || 0));
    if (!telemetry.connected || ageMs > 5000) {
      return {
        confidence: 'INSUFFICIENT',
        reason: 'Telemetry stale or disconnected (> 5s)',
        allowPrediction: false,
      };
    }
    const hasChasePair =
      groupLadder.length >= 2 ||
      telemetry.derived.liveGapSource === 'net' ||
      telemetry.derived.liveGapSource === 'road' ||
      telemetry.derived.racePhase === 'RACING';
    if (!hasChasePair) {
      return {
        confidence: 'INSUFFICIENT',
        reason: 'Fewer than two active groups observed',
        allowPrediction: false,
      };
    }
    if (!Number.isFinite(telemetry.config.courseTotalKm) || telemetry.config.courseTotalKm <= 0) {
      return {
        confidence: 'INSUFFICIENT',
        reason: 'Remaining course distance unknown',
        allowPrediction: false,
      };
    }

    const sig = groupLadder.map((g) => `${g.id}:${g.riders}`).join('|');
    this.recentGroupSignatures.push(sig);
    if (this.recentGroupSignatures.length > 5) {
      this.recentGroupSignatures.shift();
    }
    const groupCompositionUnstable = new Set(this.recentGroupSignatures).size > 2;

    if (ageMs <= 3000 && this.gapHistoryCount >= 15 && groupLadder.length >= 2) {
      if (groupCompositionUnstable) {
        return {
          confidence: 'MEDIUM',
          reason: 'Group composition changed during recent window',
          allowPrediction: true,
        };
      }
      return {
        confidence: 'HIGH',
        reason: 'Fresh multi-group telemetry (>= 15s window)',
        allowPrediction: true,
      };
    }
    if (ageMs <= 3000 && (this.gapHistoryCount >= 5 || telemetry.derived.liveGapSource === 'net')) {
      return {
        confidence: 'MEDIUM',
        reason: 'Fresh telemetry (short window or single-target estimate)',
        allowPrediction: true,
      };
    }
    return {
      confidence: 'LOW',
      reason: 'Warming up gap window (< 5 samples)',
      allowPrediction: true,
    };
  }

  private detectRiderMovement(
    nearby: FsNearbyRider[],
    nowMs: number
  ): { bridging: RiderMovementItem[]; dropped: RiderMovementItem[] } {
    const bridging: RiderMovementItem[] = [];
    const dropped: RiderMovementItem[] = [];
    const nextMap = new Map<number, { gapSec: number; tsMs: number }>();

    for (const r of nearby) {
      nextMap.set(r.athleteId, { gapSec: r.gapSec, tsMs: nowMs });
      const prev = this.prevNearbyMap.get(r.athleteId);
      if (!prev || nowMs - prev.tsMs > 6000) continue;

      const delta = r.gapSec - prev.gapSec;
      // Moving forward relative to watched/front group while separated
      if (
        (r.gapSec >= 1.5 && r.gapSec <= 30 && delta <= -0.5) ||
        (r.gapSec <= -1.5 && r.gapSec >= -30 && delta >= 0.5)
      ) {
        bridging.push({
          athleteId: r.athleteId,
          fullName: r.fullName,
          kind: 'bridging',
          gapSec: Number(r.gapSec.toFixed(1)),
          deltaSec: Number(delta.toFixed(1)),
          powerW: r.powerW,
          wkg: r.wkg,
        });
      } else if (r.gapSec <= -1.0 && delta <= -1.0) {
        dropped.push({
          athleteId: r.athleteId,
          fullName: r.fullName,
          kind: 'dropping',
          gapSec: Number(r.gapSec.toFixed(1)),
          deltaSec: Number(delta.toFixed(1)),
          powerW: r.powerW,
          wkg: r.wkg,
        });
      }
    }

    this.prevNearbyMap = nextMap;
    return {
      bridging: bridging.slice(0, 8),
      dropped: dropped.slice(0, 8),
    };
  }

  public finalizeActiveSession(nowMs = Date.now()): RaceSessionRecord | null {
    if (!this.activeSession) return null;
    this.activeSession.status = 'completed';
    this.activeSession.endedAtMs = nowMs;
    this.raceStore.upsertSession(this.activeSession);
    const done = this.activeSession;
    this.activeSession = null;
    this.powerSamples = [];
    this.rolling30Sum = 0;
    this.rolling30Window = [];
    this.npFourthSum = 0;
    this.npFourthCount = 0;
    this.lastSampleTsMs = 0;
    this.lastChaseSampleTsMs = 0;
    this.gapHistoryCount = 0;
    this.recentGroupSignatures = [];
    this.seenSegmentAttemptIds.clear();
    return done;
  }

  public processTelemetry(telemetry: ChaseTelemetry, nowMs = Date.now()): RaceIntelSnapshot {
    const prefs = this.getPreferences();
    const suggestedMode = this.suggestRaceMode(telemetry);
    const activeMode = prefs.raceMode === 'auto' ? suggestedMode : prefs.raceMode;
    const sessionType = this.resolveSessionType(activeMode, telemetry);
    const groupLadder = this.buildGroupLadder(telemetry);
    const movement = this.detectRiderMovement(telemetry.nearby ?? [], nowMs);
    const evalConf = this.evaluateChaseConfidence(telemetry, groupLadder, nowMs);

    const watching = telemetry.watching;
    const watchedWkg =
      watching.weightKg && watching.weightKg > 0
        ? Number((watching.state.power / watching.weightKg).toFixed(2))
        : null;

    const isMoving =
      watching.id > 0 &&
      (watching.state.speed > 1 || watching.state.power > 0 || watching.state.distanceKm > 0.01);

    // Session lifecycle & recording
    if (prefs.sessionRecordingEnabled && isMoving) {
      if (this.activeSession && this.activeSession.riderId !== watching.id) {
        this.finalizeActiveSession(nowMs);
      }
      if (!this.activeSession) {
        const startMinute = Math.floor(nowMs / 60000);
        const sessionKey = `${watching.id}:${startMinute}`;
        this.activeSession = {
          id: `sess_${crypto.randomUUID()}`,
          sessionKey,
          riderId: watching.id,
          riderName: watching.fullName || `Rider ${watching.id}`,
          sessionType,
          raceMode: activeMode,
          eventId: null,
          eventName: null,
          routeName: telemetry.route?.routeName ?? null,
          worldName: telemetry.route?.worldName ?? null,
          startedAtMs: nowMs,
          endedAtMs: null,
          status: 'active',
          durationSec: 0,
          distanceKm: 0,
          avgPowerW: null,
          maxPowerW: null,
          normalizedPowerW: null,
          peak5sW: null,
          peak1mW: null,
          peak5mW: null,
          peak20mW: null,
          avgWkg: null,
          minWPrimePct: null,
          segmentCompletions: [],
          summary: {
            powerMetricSource: 'measured',
            npSource: 'calculated',
          },
        };
        this.lastSampleTsMs = 0;
        this.lastChaseSampleTsMs = 0;
        this.raceStore.upsertSession(this.activeSession);
        this.raceStore.enforceRetention(prefs.sessionRetentionLimit);
      }

      const sess = this.activeSession;
      sess.sessionType = sessionType;
      sess.raceMode = activeMode;
      sess.riderName = watching.fullName || sess.riderName;
      sess.routeName = telemetry.route?.routeName ?? sess.routeName;
      sess.worldName = telemetry.route?.worldName ?? sess.worldName;
      sess.durationSec = Math.max(sess.durationSec, watching.state.elapsedSec || (nowMs - sess.startedAtMs) / 1000);
      sess.distanceKm = Math.max(sess.distanceKm, watching.state.distanceKm || 0);

      if (!telemetry.paused && telemetry.connected && nowMs - this.lastSampleTsMs >= 900) {
        const rawPower = watching.state.power;
        if (typeof rawPower === 'number' && Number.isFinite(rawPower) && rawPower >= 0) {
          this.lastSampleTsMs = nowMs;
          const p = Math.round(rawPower);
          this.powerSamples.push(p);
          if (this.powerSamples.length > 7200) {
            this.powerSamples.shift();
          }
          const sum = this.powerSamples.reduce((a, b) => a + b, 0);
          sess.avgPowerW = Math.round(sum / this.powerSamples.length);
          sess.maxPowerW = Math.max(sess.maxPowerW ?? 0, p);

          this.rolling30Window.push(p);
          this.rolling30Sum += p;
          if (this.rolling30Window.length > 30) {
            this.rolling30Sum -= this.rolling30Window.shift()!;
          }
          if (this.rolling30Window.length >= 30) {
            const avg30 = this.rolling30Sum / 30;
            this.npFourthSum += Math.pow(avg30, 4);
            this.npFourthCount += 1;
            if (this.powerSamples.length >= 300) {
              sess.normalizedPowerW = Math.round(Math.pow(this.npFourthSum / this.npFourthCount, 0.25));
            }
          }

          sess.peak5sW = this.computeWindowPeak(this.powerSamples, 5);
          sess.peak1mW = this.computeWindowPeak(this.powerSamples, 60);
          sess.peak5mW = this.computeWindowPeak(this.powerSamples, 300);
          sess.peak20mW = this.computeWindowPeak(this.powerSamples, 1200);

          if (watching.weightKg && watching.weightKg > 0 && sess.avgPowerW !== null) {
            sess.avgWkg = Number((sess.avgPowerW / watching.weightKg).toFixed(2));
          }
          if (telemetry.tactical && Number.isFinite(telemetry.tactical.wPrimeMinPct)) {
            sess.minWPrimePct = Number(telemetry.tactical.wPrimeMinPct.toFixed(1));
          }
        }
      }

      const lastSeg = telemetry.route?.lastCompletedSegment;
      if (lastSeg && !this.seenSegmentAttemptIds.has(lastSeg.attemptId)) {
        this.seenSegmentAttemptIds.add(lastSeg.attemptId);
        sess.segmentCompletions.push({
          name: lastSeg.name,
          type: lastSeg.type,
          elapsedMs: lastSeg.elapsedMs,
          isNewPb: Boolean(lastSeg.isPb),
          completedAtMs: Date.parse(lastSeg.finishedAtIso) || nowMs,
        });
      }

      this.raceStore.upsertSession(sess);

      // Downsampled chase history recording
      if (groupLadder.length >= 2 || telemetry.derived.racePhase === 'RACING') {
        this.gapHistoryCount += 1;
        if (nowMs - this.lastChaseSampleTsMs >= prefs.chaseSampleIntervalSec * 1000) {
          this.lastChaseSampleTsMs = nowMs;
          const g1 = groupLadder[0];
          const g2 = groupLadder[1];
          this.raceStore.addChaseSample({
            sessionId: sess.id,
            tsMs: nowMs,
            elapsedSec: sess.durationSec,
            gapSec: Number((g2?.gapSec ?? telemetry.config.gapSec).toFixed(1)),
            closingSecPerKm: Number.isFinite(telemetry.config.closingSecPerKm)
              ? Number(telemetry.config.closingSecPerKm.toFixed(2))
              : null,
            gapStatus: telemetry.derived.gapStatus,
            leaderSpeedKmh: g1 ? g1.speedKmh : null,
            chaserSpeedKmh: g2 ? g2.speedKmh : telemetry.config.speedKmh,
            leaderCount: g1 ? g1.riders : null,
            chaserCount: g2 ? g2.riders : null,
            confidence: evalConf.confidence,
          });
        }

        // Milestone events
        if (this.prevGroupCount < 2 && groupLadder.length >= 2) {
          this.raceStore.addChaseEvent({
            sessionId: sess.id,
            tsMs: nowMs,
            elapsedSec: sess.durationSec,
            eventType: 'breakaway',
            athleteId: null,
            athleteName: null,
            detail: `Split detected: ${groupLadder.length} groups formed`,
          });
        }
        if (this.prevGapStatus !== 'CAUGHT' && telemetry.derived.gapStatus === 'CAUGHT') {
          this.raceStore.addChaseEvent({
            sessionId: sess.id,
            tsMs: nowMs,
            elapsedSec: sess.durationSec,
            eventType: 'catch_confirmed',
            athleteId: null,
            athleteName: null,
            detail: 'Chasing group closed gap to target',
          });
        }
        if (this.prevGapStatus === 'CLOSING' && telemetry.derived.gapStatus === 'WIDENING') {
          this.raceStore.addChaseEvent({
            sessionId: sess.id,
            tsMs: nowMs,
            elapsedSec: sess.durationSec,
            eventType: 'momentum_lost',
            athleteId: null,
            athleteName: null,
            detail: 'Chase trend shifted from CLOSING to WIDENING',
          });
        }

        for (const b of movement.bridging.slice(0, 2)) {
          const key = `bridge:${b.athleteId}`;
          if (nowMs - (this.lastMovementEventTs.get(key) ?? 0) > 30_000) {
            this.lastMovementEventTs.set(key, nowMs);
            this.raceStore.addChaseEvent({
              sessionId: sess.id,
              tsMs: nowMs,
              elapsedSec: sess.durationSec,
              eventType: 'bridge_attempt',
              athleteId: b.athleteId,
              athleteName: b.fullName,
              detail: `${b.fullName} bridging (${b.deltaSec}s)`,
            });
          }
        }
        for (const d of movement.dropped.slice(0, 2)) {
          const key = `drop:${d.athleteId}`;
          if (nowMs - (this.lastMovementEventTs.get(key) ?? 0) > 30_000) {
            this.lastMovementEventTs.set(key, nowMs);
            this.raceStore.addChaseEvent({
              sessionId: sess.id,
              tsMs: nowMs,
              elapsedSec: sess.durationSec,
              eventType: 'rider_dropped',
              athleteId: d.athleteId,
              athleteName: d.fullName,
              detail: `${d.fullName} dropping (+${d.deltaSec}s)`,
            });
          }
        }
      }
      this.prevGroupCount = groupLadder.length;
      this.prevGapStatus = telemetry.derived.gapStatus;
    }

    // Rider comparison watchlist
    const nearbyById = new Map<number, FsNearbyRider>();
    for (const r of telemetry.nearby ?? []) {
      nearbyById.set(r.athleteId, r);
    }
    const comparison: WatchlistComparisonItem[] = prefs.watchlistRiderIds.map((athleteId) => {
      if (athleteId === watching.id) {
        return {
          athleteId,
          inRange: true,
          fullName: watching.fullName,
          powerW: Math.round(watching.state.power),
          wkg: watchedWkg,
          heartrate: Math.round(watching.state.heartrate),
          speedKmh: Number(watching.state.speed.toFixed(1)),
          gapSec: 0,
          activePowerUp: null,
          groupLabel: groupLadder.find((g) => g.isWatchingGroup)?.label ?? null,
        };
      }
      const match = nearbyById.get(athleteId);
      if (!match) {
        return {
          athleteId,
          inRange: false,
          fullName: null,
          powerW: null,
          wkg: null,
          heartrate: null,
          speedKmh: null,
          gapSec: null,
          activePowerUp: null,
          groupLabel: null,
        };
      }
      return {
        athleteId,
        inRange: true,
        fullName: match.fullName,
        powerW: match.powerW,
        wkg: match.wkg,
        heartrate: match.heartrate,
        speedKmh: match.speedKmh,
        gapSec: match.gapSec,
        activePowerUp: match.activePowerUp?.id ?? null,
        groupLabel: null,
      };
    });

    const dataFreshnessMs = Math.max(0, nowMs - (telemetry.timestamp || 0));
    const showPred = prefs.showChasePredictions && evalConf.allowPrediction;

    return {
      tsMs: nowMs,
      dataFreshnessMs,
      isStale: !telemetry.connected || dataFreshnessMs > 5000,
      activeMode,
      suggestedMode,
      sessionType,
      activeSession: this.activeSession,
      watching: {
        id: watching.id,
        fullName: watching.fullName,
        powerW: Math.round(watching.state.power),
        wkg: watchedWkg,
        heartrate: Math.round(watching.state.heartrate),
        cadence: Math.round(watching.state.cadence),
        speedKmh: Number(watching.state.speed.toFixed(1)),
        distanceKm: Number(watching.state.distanceKm.toFixed(2)),
      },
      route: {
        worldName: telemetry.route?.worldName ?? 'Watopia',
        routeName: telemetry.route?.routeName ?? 'Free Ride',
        progressPct: Number((telemetry.derived.progressPct || 0).toFixed(1)),
        riddenKm: Number((telemetry.route?.riddenKm ?? 0).toFixed(2)),
        remainingKm: Number((telemetry.route?.remainingKm ?? 0).toFixed(2)),
        nextSprint: telemetry.route?.nextSprint ?? null,
        nextClimb: telemetry.route?.nextClimb ?? null,
      },
      chase: {
        groupLadder,
        measuredGapSec:
          groupLadder.length >= 2
            ? Number(Math.abs(groupLadder[1].gapSec - groupLadder[0].gapSec).toFixed(1))
            : telemetry.derived.racePhase === 'RACING'
              ? Number(telemetry.config.gapSec.toFixed(1))
              : null,
        gapStatus: telemetry.derived.gapStatus,
        closingSecPerKm: Number.isFinite(telemetry.config.closingSecPerKm)
          ? Number(telemetry.config.closingSecPerKm.toFixed(2))
          : null,
        predictionsEnabled: prefs.showChasePredictions,
        confidence: evalConf.confidence,
        confidenceReason: evalConf.reason,
        catchPredicted: showPred ? telemetry.derived.catchPredicted : false,
        timeToCatchSec: showPred ? telemetry.derived.timeToCatchSec : null,
        distanceToCatchKm: showPred ? telemetry.derived.distanceToCatchKm : null,
        atTheLineGapSec: showPred ? telemetry.derived.atTheLineGapSec : null,
        bridgingRiders: movement.bridging,
        droppedRiders: movement.dropped,
      },
      tacticalAlerts: telemetry.tactical?.activeAlerts ?? [],
      nearbyCount: telemetry.nearby?.length ?? 0,
      comparison,
      preferences: prefs,
    };
  }
}

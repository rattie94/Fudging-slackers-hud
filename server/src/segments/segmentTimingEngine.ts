import { performance } from 'node:perf_hooks';
import type { RoadGraphSegmentEvaluation } from '../providers/zwiftRoadGraph.js';
import {
  downsampleSplits,
  MAX_GHOST_SPLIT_POINTS,
  type GhostSplitPoint,
} from './liveGhost.js';
import type {
  ActiveSegmentEffort,
  CompletedSegmentResult,
  NextSegmentCountdown,
  SegmentTimingPrecision,
} from '../types.js';

export interface SegmentTelemetrySample {
  riderId: number;
  riderName: string;
  weightKg: number | null;
  powerW: number | null;
  speedKmh: number | null;
  heartrate: number | null;
  cadence: number | null;
  wallClockMs?: number;
  monotonicMs?: number;
}

export interface SegmentEvaluationInput extends RoadGraphSegmentEvaluation {
  /** Optional additional segments (e.g., overlapping climbs) evaluated at the same instant. */
  overlappingSegments?: Array<{
    slug: string;
    countdown: NextSegmentCountdown;
  }>;
}

export interface SegmentTimingConfig {
  /** Maximum gap between consecutive fresh samples before interpolating/recovering (ms). */
  maxDropoutMs: number;
  /** Maximum telemetry-stall gap allowed for plausible segment recovery (ms). */
  maxRecoveryDropoutMs: number;
  /** Maximum single-tick along-route jump before treating as a teleport/discontinuity (m). */
  maxJumpM: number;
  /** Maximum along-route jump allowed when recovering from a telemetry stall (m). */
  maxRecoveryJumpM: number;
  /** Maximum plausible cycling speed before rejecting as invalid telemetry (km/h). */
  maxValidSpeedKmh: number;
  /** Maximum backward movement inside a segment before aborting as reverse travel (m). */
  maxReverseGainM: number;
  /** Maximum distance remaining on the last in-segment sample for a valid exit (m, or 25% of length). */
  maxExitRemainingM: number;
  /** Minimum fraction of segment length that must be traversed for a valid completion. */
  minCoverageRatio: number;
  /** Minimum elapsed duration for a valid completion (ms). */
  minElapsedMs: number;
  /** Maximum number of completed/aborted results retained in memory. */
  maxCompletedResults: number;
  /** How long a completed result remains surfaced as lastCompletedSegment (ms). */
  recentResultDisplayMs: number;
}

export const DEFAULT_SEGMENT_TIMING_CONFIG: SegmentTimingConfig = {
  maxDropoutMs: 8_000,
  maxRecoveryDropoutMs: 120_000,
  maxJumpM: 250,
  maxRecoveryJumpM: 2_500,
  maxValidSpeedKmh: 130,
  maxReverseGainM: 25,
  maxExitRemainingM: 80,
  minCoverageRatio: 0.85,
  minElapsedMs: 1_000,
  maxCompletedResults: 100,
  recentResultDisplayMs: 15_000,
};

interface ApproachingState {
  segmentKey: string;
  slug: string;
  name: string;
  type: 'sprint' | 'climb' | 'segment';
  riderId: number;
  routeId: number;
  routeName: string;
  worldId: number;
  lapNumber: number;
  lengthM: number;
  distanceToStartM: number;
  offsetM: number;
  wallClockMs: number;
  monotonicMs: number;
}

interface ActiveEffortInternal {
  attemptId: string;
  segmentKey: string;
  slug: string;
  name: string;
  type: 'sprint' | 'climb' | 'segment';
  riderId: number;
  riderName: string;
  weightKg: number | null;
  routeId: number;
  routeName: string;
  worldId: number;
  lapNumber: number;
  lengthM: number;
  startWallMs: number;
  startMonotonicMs: number;
  startPrecision: SegmentTimingPrecision;
  lastWallMs: number;
  lastMonotonicMs: number;
  lastOffsetM: number;
  lastRemainingM: number | null;
  minRemainingM: number | null;
  initialCoveredM: number;
  maxCoveredM: number;
  joinedMidSegment: boolean;
  sampleCount: number;
  powerSampleSum: number;
  powerSampleCount: number;
  maxPowerW: number;
  wkgSampleSum: number;
  wkgSampleCount: number;
  speedSampleSum: number;
  speedSampleCount: number;
  maxSpeedKmh: number;
  hrSampleSum: number;
  hrSampleCount: number;
  maxHr: number | null;
  cadenceSampleSum: number;
  cadenceSampleCount: number;
  lastSpeedKmh: number;
  splits: GhostSplitPoint[];
  lastSplitP: number;
  lastSplitTMs: number;
}

interface CandidateObservation {
  segmentKey: string;
  slug: string;
  countdown: NextSegmentCountdown;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function buildSegmentKey(type: 'sprint' | 'climb' | 'segment', slug: string | null, name: string): string {
  const cleanSlug = (slug && slug.trim()) || slugify(name) || 'unknown';
  return `${type}:${cleanSlug}`;
}

/**
 * Stateful, road-graph-independent Sprint & KOM timing engine.
 * Consumes fresh RoadGraphSegmentEvaluation snapshots and rider telemetry to
 * track segment entry, boundary-interpolated start/finish timestamps, live effort
 * metrics, and validated completions/aborts.
 */
export class SegmentTimingEngine {
  private readonly config: SegmentTimingConfig;
  private approaching = new Map<string, ApproachingState>();
  private activeEfforts = new Map<string, ActiveEffortInternal>();
  private completedResults: CompletedSegmentResult[] = [];
  private dedupKeys = new Set<string>();
  private dedupQueue: string[] = [];
  private lastContext: { riderId: number; routeId: number; routeName: string; worldId: number } | null = null;
  private lastProcessedMonotonicMs: number | null = null;
  private attemptSeq = 0;

  constructor(config?: Partial<SegmentTimingConfig>) {
    this.config = { ...DEFAULT_SEGMENT_TIMING_CONFIG, ...config };
    this.config.maxRecoveryDropoutMs = Math.max(this.config.maxRecoveryDropoutMs, this.config.maxDropoutMs);
    this.config.maxRecoveryJumpM = Math.max(this.config.maxRecoveryJumpM, this.config.maxJumpM);
  }

  /**
   * Processes a fresh segment evaluation and rider telemetry sample.
   * Stale evaluations (`isFresh === false`) are ignored so cached frames never
   * trigger segment entry, exit, or metric accumulation.
   */
  public processEvaluation(
    evalRes: SegmentEvaluationInput | null,
    sample: SegmentTelemetrySample
  ): {
    activeEfforts: ActiveSegmentEffort[];
    newlyFinished: CompletedSegmentResult[];
  } {
    if (!evalRes || !evalRes.isFresh) {
      return {
        activeEfforts: this.getActiveEfforts(sample.monotonicMs ?? performance.now()),
        newlyFinished: [],
      };
    }

    const wallMs = sample.wallClockMs ?? Date.now();
    const monoMs = sample.monotonicMs ?? performance.now();
    const newlyFinished: CompletedSegmentResult[] = [];

    // Deduplicate identical or out-of-order monotonic timestamps.
    if (this.lastProcessedMonotonicMs !== null && monoMs <= this.lastProcessedMonotonicMs) {
      return {
        activeEfforts: this.getActiveEfforts(monoMs),
        newlyFinished: [],
      };
    }

    // Check rider / route / world context continuity before advancing any efforts.
    if (this.lastContext) {
      if (this.lastContext.riderId !== evalRes.riderId) {
        newlyFinished.push(...this.abortAllActive('RIDER_CHANGED', wallMs, monoMs));
        this.approaching.clear();
      } else if (
        this.lastContext.worldId !== evalRes.worldId ||
        this.lastContext.routeId !== evalRes.routeId ||
        this.lastContext.routeName !== evalRes.routeName
      ) {
        newlyFinished.push(...this.abortAllActive('ROUTE_OR_WORLD_CHANGED', wallMs, monoMs));
        this.approaching.clear();
      }
    }
    this.lastContext = {
      riderId: evalRes.riderId,
      routeId: evalRes.routeId,
      routeName: evalRes.routeName,
      worldId: evalRes.worldId,
    };

    const observations = this.collectObservations(evalRes);
    const activeInEval = new Map<string, CandidateObservation>();
    const approachingInEval = new Map<string, CandidateObservation>();

    for (const obs of observations) {
      if (obs.countdown.inSegment) {
        activeInEval.set(obs.segmentKey, obs);
      } else {
        approachingInEval.set(obs.segmentKey, obs);
      }
    }

    // 1. Update or finish currently active efforts.
    const abortedThisTick = new Set<string>();
    for (const [segKey, active] of [...this.activeEfforts.entries()]) {
      const dtMs = monoMs - active.lastMonotonicMs;
      const isRecoveryGap = dtMs > this.config.maxDropoutMs;
      if (dtMs > this.config.maxRecoveryDropoutMs) {
        newlyFinished.push(this.finalizeAbort(active, 'TELEMETRY_DROPOUT', wallMs, monoMs));
        this.activeEfforts.delete(segKey);
        abortedThisTick.add(segKey);
        continue;
      }

      const speedKmh = sample.speedKmh ?? 0;
      if (speedKmh > this.config.maxValidSpeedKmh) {
        newlyFinished.push(this.finalizeAbort(active, 'INVALID_SPEED', wallMs, monoMs));
        this.activeEfforts.delete(segKey);
        abortedThisTick.add(segKey);
        continue;
      }

      // Check lap continuity: allow +1 lap for cross-lap segments, abort backwards or >1 lap jumps.
      if (evalRes.lapNumber < active.lapNumber || evalRes.lapNumber - active.lapNumber > 1) {
        newlyFinished.push(this.finalizeAbort(active, 'LAP_CHANGED', wallMs, monoMs));
        this.activeEfforts.delete(segKey);
        abortedThisTick.add(segKey);
        continue;
      }

      const lapWrapped = evalRes.lapNumber === active.lapNumber + 1 && evalRes.riderOffsetFromLapStartM < active.lastOffsetM;
      const rawDeltaOffsetM = evalRes.riderOffsetFromLapStartM - active.lastOffsetM;
      const allowedJumpM = isRecoveryGap ? this.config.maxRecoveryJumpM : this.config.maxJumpM;
      if (!lapWrapped && Math.abs(rawDeltaOffsetM) > allowedJumpM) {
        newlyFinished.push(this.finalizeAbort(active, 'TELEMETRY_JUMP', wallMs, monoMs));
        this.activeEfforts.delete(segKey);
        abortedThisTick.add(segKey);
        continue;
      }

      const obs = activeInEval.get(segKey);
      if (obs) {
        // Still inside segment: validate forward progression & accumulate metrics.
        const currRemM = obs.countdown.distanceRemainingM;
        if (
          currRemM !== null &&
          active.minRemainingM !== null &&
          currRemM - active.minRemainingM > this.config.maxReverseGainM
        ) {
          newlyFinished.push(this.finalizeAbort(active, 'REVERSED_DIRECTION', wallMs, monoMs));
          this.activeEfforts.delete(segKey);
          abortedThisTick.add(segKey);
          continue;
        }
        if (!lapWrapped && rawDeltaOffsetM < -this.config.maxReverseGainM) {
          newlyFinished.push(this.finalizeAbort(active, 'REVERSED_DIRECTION', wallMs, monoMs));
          this.activeEfforts.delete(segKey);
          abortedThisTick.add(segKey);
          continue;
        }
        if (isRecoveryGap && dtMs > 0) {
          const deltaCoveredM =
            currRemM !== null && active.lastRemainingM !== null
              ? active.lastRemainingM - currRemM
              : !lapWrapped && rawDeltaOffsetM > 0
                ? rawDeltaOffsetM
                : 0;
          const impliedSpeedKmh = (Math.max(0, deltaCoveredM) / (dtMs / 1000)) * 3.6;
          if (impliedSpeedKmh > this.config.maxValidSpeedKmh) {
            newlyFinished.push(this.finalizeAbort(active, 'TELEMETRY_JUMP', wallMs, monoMs));
            this.activeEfforts.delete(segKey);
            abortedThisTick.add(segKey);
            continue;
          }
        }

        this.accumulateSample(active, obs.countdown, evalRes.riderOffsetFromLapStartM, sample, wallMs, monoMs);
      } else {
        // Exited segment: determine whether rider crossed the finish banner or left early.
        const result = this.handleSegmentExit(active, evalRes, sample, rawDeltaOffsetM, lapWrapped, wallMs, monoMs);
        if (result) {
          newlyFinished.push(result);
        }
        this.activeEfforts.delete(segKey);
      }
    }

    // 2. Start any newly entered segments.
    for (const [segKey, obs] of activeInEval.entries()) {
      if (this.activeEfforts.has(segKey) || abortedThisTick.has(segKey)) continue;
      const started = this.startEffort(segKey, obs, evalRes, sample, wallMs, monoMs);
      this.activeEfforts.set(segKey, started);
      this.approaching.delete(segKey);
    }

    // 3. Track approaching segments for start-boundary interpolation.
    for (const [segKey, obs] of approachingInEval.entries()) {
      this.approaching.set(segKey, {
        segmentKey: segKey,
        slug: obs.slug,
        name: obs.countdown.name,
        type: obs.countdown.type,
        riderId: evalRes.riderId,
        routeId: evalRes.routeId,
        routeName: evalRes.routeName,
        worldId: evalRes.worldId,
        lapNumber: evalRes.lapNumber,
        lengthM: obs.countdown.lengthM,
        distanceToStartM: obs.countdown.distanceToStartM,
        offsetM: evalRes.riderOffsetFromLapStartM,
        wallClockMs: wallMs,
        monotonicMs: monoMs,
      });
    }

    this.lastProcessedMonotonicMs = monoMs;
    return {
      activeEfforts: this.getActiveEfforts(monoMs),
      newlyFinished,
    };
  }

  /**
   * Aborts active efforts immediately when the watched rider, route, or world
   * changes outside of an evaluation packet (e.g. `setWatching` or `reset`).
   */
  public handleContextChange(
    reason: 'RIDER_CHANGED' | 'ROUTE_OR_WORLD_CHANGED' | 'RESET',
    wallClockMs = Date.now(),
    monotonicMs = performance.now()
  ): CompletedSegmentResult[] {
    const aborted = this.abortAllActive(reason, wallClockMs, monotonicMs);
    this.approaching.clear();
    if (reason === 'RESET') {
      this.lastContext = null;
      this.lastProcessedMonotonicMs = null;
    }
    return aborted;
  }

  public getActiveEfforts(monotonicMs = performance.now()): ActiveSegmentEffort[] {
    const list: ActiveSegmentEffort[] = [];
    for (const active of this.activeEfforts.values()) {
      const elapsedMs = Math.max(0, Math.round(monotonicMs - active.startMonotonicMs));
      const metrics = this.computeMetrics(active);
      const avgSpeedMps = metrics.avgSpeedKmh > 0.5 ? metrics.avgSpeedKmh / 3.6 : 0;
      const estFinishMs =
        avgSpeedMps > 0 && active.lastRemainingM !== null
          ? Math.round(elapsedMs + (active.lastRemainingM / avgSpeedMps) * 1000)
          : null;

      list.push({
        segmentKey: active.segmentKey,
        slug: active.slug,
        name: active.name,
        type: active.type,
        state: 'IN_SEGMENT',
        riderId: active.riderId,
        routeId: active.routeId,
        routeName: active.routeName,
        worldId: active.worldId,
        lapNumber: active.lapNumber,
        lengthM: active.lengthM,
        distanceToStartM: 0,
        distanceRemainingM: active.lastRemainingM,
        elapsedMs,
        estFinishMs,
        startedAtIso: new Date(active.startWallMs).toISOString(),
        avgPowerW: metrics.avgPowerW,
        maxPowerW: metrics.maxPowerW,
        avgWkg: metrics.avgWkg,
        avgSpeedKmh: metrics.avgSpeedKmh,
        maxSpeedKmh: metrics.maxSpeedKmh,
        avgHr: metrics.avgHr,
        maxHr: metrics.maxHr,
        avgCadence: metrics.avgCadence,
        sampleCount: active.sampleCount,
        startPrecision: active.startPrecision,
      });
    }
    return list;
  }

  public getCompletedResults(includeAborted = false): CompletedSegmentResult[] {
    if (includeAborted) return [...this.completedResults];
    return this.completedResults.filter((r) => r.status === 'COMPLETED');
  }

  public getLastCompletedResult(nowWallMs = Date.now()): CompletedSegmentResult | null {
    for (let i = this.completedResults.length - 1; i >= 0; i--) {
      const r = this.completedResults[i];
      if (r.status !== 'COMPLETED') continue;
      const finishedMs = Date.parse(r.finishedAtIso);
      if (Number.isFinite(finishedMs) && nowWallMs - finishedMs <= this.config.recentResultDisplayMs) {
        return r;
      }
      break;
    }
    return null;
  }

  private collectObservations(evalRes: SegmentEvaluationInput): CandidateObservation[] {
    const out: CandidateObservation[] = [];
    const seen = new Set<string>();

    const add = (slug: string | null, countdown: NextSegmentCountdown | null) => {
      if (!countdown) return;
      const cleanSlug = (slug && slug.trim()) || slugify(countdown.name);
      const key = buildSegmentKey(countdown.type, cleanSlug, countdown.name);
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ segmentKey: key, slug: cleanSlug, countdown });
    };

    add(evalRes.sprintSlug, evalRes.nextSprint);
    add(evalRes.climbSlug, evalRes.nextClimb);
    if (evalRes.overlappingSegments) {
      for (const extra of evalRes.overlappingSegments) {
        add(extra.slug, extra.countdown);
      }
    }
    return out;
  }

  private startEffort(
    segmentKey: string,
    obs: CandidateObservation,
    evalRes: SegmentEvaluationInput,
    sample: SegmentTelemetrySample,
    wallMs: number,
    monoMs: number
  ): ActiveEffortInternal {
    const lengthM = Math.max(1, obs.countdown.lengthM);
    const coveredM =
      obs.countdown.distanceRemainingM !== null
        ? Math.max(0, lengthM - obs.countdown.distanceRemainingM)
        : 0;

    const prevApp = this.approaching.get(segmentKey);
    let startMonotonicMs = monoMs;
    let startWallMs = wallMs;
    let startPrecision: SegmentTimingPrecision = 'sample';
    let joinedMidSegment = false;

    if (
      prevApp &&
      prevApp.riderId === evalRes.riderId &&
      prevApp.routeId === evalRes.routeId &&
      prevApp.worldId === evalRes.worldId
    ) {
      const dtMs = monoMs - prevApp.monotonicMs;
      const spanM = prevApp.distanceToStartM + coveredM;
      if (dtMs > 0 && dtMs <= this.config.maxDropoutMs && prevApp.distanceToStartM > 0 && spanM > 0) {
        const alpha = clamp(prevApp.distanceToStartM / spanM, 0, 1);
        startMonotonicMs = prevApp.monotonicMs + alpha * dtMs;
        startWallMs = prevApp.wallClockMs + alpha * (wallMs - prevApp.wallClockMs);
        startPrecision = 'interpolated';
      }
    } else if (coveredM > Math.max(50, lengthM * (1 - this.config.minCoverageRatio))) {
      // Entered telemetry mid-segment with no approaching context.
      joinedMidSegment = true;
    }

    const active: ActiveEffortInternal = {
      attemptId: `seg-${++this.attemptSeq}-${Math.round(startWallMs)}`,
      segmentKey,
      slug: obs.slug,
      name: obs.countdown.name,
      type: obs.countdown.type,
      riderId: evalRes.riderId,
      riderName: sample.riderName,
      weightKg: sample.weightKg,
      routeId: evalRes.routeId,
      routeName: evalRes.routeName,
      worldId: evalRes.worldId,
      lapNumber: evalRes.lapNumber,
      lengthM,
      startWallMs,
      startMonotonicMs,
      startPrecision,
      lastWallMs: wallMs,
      lastMonotonicMs: monoMs,
      lastOffsetM: evalRes.riderOffsetFromLapStartM,
      lastRemainingM: obs.countdown.distanceRemainingM,
      minRemainingM: obs.countdown.distanceRemainingM,
      initialCoveredM: coveredM,
      maxCoveredM: coveredM,
      joinedMidSegment,
      sampleCount: 0,
      powerSampleSum: 0,
      powerSampleCount: 0,
      maxPowerW: 0,
      wkgSampleSum: 0,
      wkgSampleCount: 0,
      speedSampleSum: 0,
      speedSampleCount: 0,
      maxSpeedKmh: 0,
      hrSampleSum: 0,
      hrSampleCount: 0,
      maxHr: null,
      cadenceSampleSum: 0,
      cadenceSampleCount: 0,
      lastSpeedKmh: sample.speedKmh ?? 0,
      splits: [{ p: 0, tMs: 0 }],
      lastSplitP: 0,
      lastSplitTMs: 0,
    };

    // Weight initial sample by elapsed time since interpolated/actual start.
    this.recordSampleMetrics(active, sample);
    this.recordSplitCheckpoint(active, obs.countdown.distanceRemainingM, monoMs);
    return active;
  }

  private recordSplitCheckpoint(
    active: ActiveEffortInternal,
    distanceRemainingM: number | null,
    monoMs: number
  ) {
    if (distanceRemainingM === null || !Number.isFinite(distanceRemainingM)) return;
    const rawP = clamp((active.lengthM - distanceRemainingM) / active.lengthM, 0, 1);
    const p = Math.max(active.lastSplitP, Number(rawP.toFixed(5)));
    const tMs = Math.max(active.lastSplitTMs, Math.round(monoMs - active.startMonotonicMs));
    const stepM = clamp(active.lengthM / 200, 10, 50);

    if (
      p > active.lastSplitP &&
      ((p - active.lastSplitP) * active.lengthM >= stepM || tMs - active.lastSplitTMs >= 2_000)
    ) {
      active.splits.push({ p, tMs });
      active.lastSplitP = p;
      active.lastSplitTMs = tMs;
      if (active.splits.length > MAX_GHOST_SPLIT_POINTS * 2) {
        active.splits = downsampleSplits(active.splits, MAX_GHOST_SPLIT_POINTS);
      }
    }
  }

  private accumulateSample(
    active: ActiveEffortInternal,
    countdown: NextSegmentCountdown,
    offsetM: number,
    sample: SegmentTelemetrySample,
    wallMs: number,
    monoMs: number
  ) {
    this.recordSampleMetrics(active, sample);
    this.recordSplitCheckpoint(active, countdown.distanceRemainingM, monoMs);

    active.lastWallMs = wallMs;
    active.lastMonotonicMs = monoMs;
    active.lastOffsetM = offsetM;
    active.lastRemainingM = countdown.distanceRemainingM;
    if (countdown.distanceRemainingM !== null) {
      active.minRemainingM =
        active.minRemainingM === null
          ? countdown.distanceRemainingM
          : Math.min(active.minRemainingM, countdown.distanceRemainingM);
      const covered = Math.max(0, active.lengthM - countdown.distanceRemainingM);
      active.maxCoveredM = Math.max(active.maxCoveredM, covered);
    }
    if (sample.speedKmh !== null && Number.isFinite(sample.speedKmh)) {
      active.lastSpeedKmh = sample.speedKmh;
    }
  }

  private recordSampleMetrics(active: ActiveEffortInternal, sample: SegmentTelemetrySample) {
    active.sampleCount += 1;

    if (sample.powerW !== null && Number.isFinite(sample.powerW) && sample.powerW >= 0) {
      active.powerSampleSum += sample.powerW;
      active.powerSampleCount += 1;
      active.maxPowerW = Math.max(active.maxPowerW, sample.powerW);
      if (active.weightKg && active.weightKg > 0) {
        const wkg = sample.powerW / active.weightKg;
        active.wkgSampleSum += wkg;
        active.wkgSampleCount += 1;
      }
    }

    if (sample.speedKmh !== null && Number.isFinite(sample.speedKmh) && sample.speedKmh >= 0) {
      active.speedSampleSum += sample.speedKmh;
      active.speedSampleCount += 1;
      active.maxSpeedKmh = Math.max(active.maxSpeedKmh, sample.speedKmh);
    }

    if (sample.heartrate !== null && Number.isFinite(sample.heartrate) && sample.heartrate > 0) {
      active.hrSampleSum += sample.heartrate;
      active.hrSampleCount += 1;
      active.maxHr = active.maxHr === null ? sample.heartrate : Math.max(active.maxHr, sample.heartrate);
    }

    if (sample.cadence !== null && Number.isFinite(sample.cadence) && sample.cadence > 0) {
      active.cadenceSampleSum += sample.cadence;
      active.cadenceSampleCount += 1;
    }
  }

  private handleSegmentExit(
    active: ActiveEffortInternal,
    evalRes: SegmentEvaluationInput,
    sample: SegmentTelemetrySample,
    rawDeltaOffsetM: number,
    lapWrapped: boolean,
    wallMs: number,
    monoMs: number
  ): CompletedSegmentResult | null {
    const dtMs = monoMs - active.lastMonotonicMs;
    const isRecoveryGap = dtMs > this.config.maxDropoutMs;
    const prevRemM = active.lastRemainingM ?? 0;

    // Estimate forward distance travelled since the last in-segment sample.
    const currSpeedKmh = sample.speedKmh ?? active.lastSpeedKmh;
    const avgSpeedMps = Math.max(0, ((active.lastSpeedKmh + currSpeedKmh) / 2) / 3.6);
    const speedDistM = dtMs > 0 ? avgSpeedMps * (dtMs / 1000) : 0;
    const maxAllowedJumpM = isRecoveryGap ? this.config.maxRecoveryJumpM : this.config.maxJumpM;
    const hasReliablePostGapOffset = !lapWrapped && rawDeltaOffsetM > 0 && rawDeltaOffsetM <= maxAllowedJumpM;
    const travelledM = hasReliablePostGapOffset ? rawDeltaOffsetM : speedDistM;

    if (!lapWrapped && rawDeltaOffsetM < -this.config.maxReverseGainM) {
      return this.finalizeAbort(active, 'REVERSED_DIRECTION', wallMs, monoMs);
    }

    if (isRecoveryGap) {
      if (active.joinedMidSegment || active.sampleCount < 1 || active.lastRemainingM === null) {
        return this.finalizeAbort(active, 'TELEMETRY_DROPOUT', wallMs, monoMs);
      }
      if (!hasReliablePostGapOffset || rawDeltaOffsetM < prevRemM) {
        return this.finalizeAbort(active, 'UNVERIFIED_TIMING_GAP', wallMs, monoMs);
      }
      const impliedGapSpeedKmh = dtMs > 0 ? (rawDeltaOffsetM / (dtMs / 1000)) * 3.6 : Infinity;
      if (!Number.isFinite(impliedGapSpeedKmh) || impliedGapSpeedKmh > this.config.maxValidSpeedKmh) {
        return this.finalizeAbort(active, 'TELEMETRY_JUMP', wallMs, monoMs);
      }
    }

    const maxAllowedExitRemM = Math.max(this.config.maxExitRemainingM, active.lengthM * 0.25);
    const reachedFinish =
      prevRemM <= maxAllowedExitRemM ||
      (travelledM > 0 && travelledM >= prevRemM * 0.85);
    if (!reachedFinish) {
      return this.finalizeAbort(active, 'LEFT_SEGMENT_EARLY', wallMs, monoMs);
    }

    if (active.joinedMidSegment) {
      return this.finalizeAbort(active, 'INCOMPLETE_COVERAGE', wallMs, monoMs);
    }

    const coveredSpanM = active.maxCoveredM + Math.min(prevRemM, travelledM);
    if (coveredSpanM < active.lengthM * this.config.minCoverageRatio) {
      return this.finalizeAbort(active, 'INCOMPLETE_COVERAGE', wallMs, monoMs);
    }

    let finishMonotonicMs = monoMs;
    let finishWallMs = wallMs;
    let finishPrecision: SegmentTimingPrecision = 'sample';

    if (prevRemM === 0) {
      finishMonotonicMs = active.lastMonotonicMs;
      finishWallMs = active.lastWallMs;
      finishPrecision = 'sample';
    } else if (
      dtMs > 0 &&
      dtMs <= this.config.maxRecoveryDropoutMs &&
      travelledM >= prevRemM &&
      travelledM > 0
    ) {
      const alpha = clamp(prevRemM / travelledM, 0, 1);
      finishMonotonicMs = active.lastMonotonicMs + alpha * dtMs;
      finishWallMs = active.lastWallMs + alpha * (wallMs - active.lastWallMs);
      finishPrecision = 'interpolated';
    }

    const elapsedMs = Math.round(finishMonotonicMs - active.startMonotonicMs);
    if (elapsedMs < this.config.minElapsedMs) {
      return this.finalizeAbort(active, 'DURATION_TOO_SHORT', wallMs, monoMs);
    }
    const segmentAvgSpeedKmh = elapsedMs > 0 ? (active.lengthM / (elapsedMs / 1000)) * 3.6 : Infinity;
    if (!Number.isFinite(segmentAvgSpeedKmh) || segmentAvgSpeedKmh > this.config.maxValidSpeedKmh) {
      return this.finalizeAbort(active, 'INVALID_SPEED', wallMs, monoMs);
    }

    const dedupKey = `${active.riderId}:${active.segmentKey}:${active.lapNumber}:${Math.round(active.startMonotonicMs)}`;
    if (this.dedupKeys.has(dedupKey)) {
      return null;
    }
    this.dedupKeys.add(dedupKey);
    this.dedupQueue.push(dedupKey);
    if (this.dedupQueue.length > 500) {
      const oldest = this.dedupQueue.shift();
      if (oldest) this.dedupKeys.delete(oldest);
    }

    const finalSplits = [...active.splits];
    const lastSplit = finalSplits[finalSplits.length - 1];
    if (!lastSplit || lastSplit.p < 1) {
      finalSplits.push({
        p: 1,
        tMs: lastSplit ? Math.max(lastSplit.tMs, elapsedMs) : elapsedMs,
      });
    } else {
      lastSplit.tMs = Math.max(lastSplit.tMs, elapsedMs);
    }
    const boundedSplits = downsampleSplits(finalSplits, MAX_GHOST_SPLIT_POINTS);

    const metrics = this.computeMetrics(active);
    const result: CompletedSegmentResult = {
      attemptId: active.attemptId,
      segmentKey: active.segmentKey,
      slug: active.slug,
      name: active.name,
      type: active.type,
      status: 'COMPLETED',
      riderId: active.riderId,
      riderName: active.riderName,
      routeId: active.routeId,
      routeName: active.routeName,
      worldId: active.worldId,
      lapNumber: active.lapNumber,
      lengthM: active.lengthM,
      startedAtIso: new Date(active.startWallMs).toISOString(),
      finishedAtIso: new Date(finishWallMs).toISOString(),
      elapsedMs,
      avgPowerW: metrics.avgPowerW,
      maxPowerW: metrics.maxPowerW,
      avgWkg: metrics.avgWkg,
      avgSpeedKmh: metrics.avgSpeedKmh,
      maxSpeedKmh: metrics.maxSpeedKmh,
      avgHr: metrics.avgHr,
      maxHr: metrics.maxHr,
      avgCadence: metrics.avgCadence,
      sampleCount: active.sampleCount,
      startPrecision: active.startPrecision,
      finishPrecision,
      splits: boundedSplits,
    };

    this.pushResult(result);
    return result;
  }

  private finalizeAbort(
    active: ActiveEffortInternal,
    reason: string,
    wallMs: number,
    monoMs: number
  ): CompletedSegmentResult {
    const metrics = this.computeMetrics(active);
    const result: CompletedSegmentResult = {
      attemptId: active.attemptId,
      segmentKey: active.segmentKey,
      slug: active.slug,
      name: active.name,
      type: active.type,
      status: 'ABORTED',
      abortReason: reason,
      riderId: active.riderId,
      riderName: active.riderName,
      routeId: active.routeId,
      routeName: active.routeName,
      worldId: active.worldId,
      lapNumber: active.lapNumber,
      lengthM: active.lengthM,
      startedAtIso: new Date(active.startWallMs).toISOString(),
      finishedAtIso: new Date(wallMs).toISOString(),
      elapsedMs: Math.max(0, Math.round(monoMs - active.startMonotonicMs)),
      avgPowerW: metrics.avgPowerW,
      maxPowerW: metrics.maxPowerW,
      avgWkg: metrics.avgWkg,
      avgSpeedKmh: metrics.avgSpeedKmh,
      maxSpeedKmh: metrics.maxSpeedKmh,
      avgHr: metrics.avgHr,
      maxHr: metrics.maxHr,
      avgCadence: metrics.avgCadence,
      sampleCount: active.sampleCount,
      startPrecision: active.startPrecision,
      finishPrecision: 'sample',
    };

    this.pushResult(result);
    return result;
  }

  private abortAllActive(reason: string, wallMs: number, monoMs: number): CompletedSegmentResult[] {
    const out: CompletedSegmentResult[] = [];
    for (const active of this.activeEfforts.values()) {
      out.push(this.finalizeAbort(active, reason, wallMs, monoMs));
    }
    this.activeEfforts.clear();
    return out;
  }

  private pushResult(result: CompletedSegmentResult) {
    this.completedResults.push(result);
    if (this.completedResults.length > this.config.maxCompletedResults) {
      this.completedResults.splice(0, this.completedResults.length - this.config.maxCompletedResults);
    }
  }

  private computeMetrics(active: ActiveEffortInternal) {
    const avgPowerW =
      active.powerSampleCount > 0
        ? Math.round(active.powerSampleSum / active.powerSampleCount)
        : 0;
    const avgWkg =
      active.wkgSampleCount > 0
        ? Number((active.wkgSampleSum / active.wkgSampleCount).toFixed(2))
        : 0;
    const avgSpeedKmh =
      active.speedSampleCount > 0
        ? Number((active.speedSampleSum / active.speedSampleCount).toFixed(1))
        : 0;
    const avgHr =
      active.hrSampleCount > 0
        ? Math.round(active.hrSampleSum / active.hrSampleCount)
        : null;
    const avgCadence =
      active.cadenceSampleCount > 0
        ? Math.round(active.cadenceSampleSum / active.cadenceSampleCount)
        : null;

    return {
      avgPowerW,
      maxPowerW: Math.round(active.maxPowerW),
      avgWkg,
      avgSpeedKmh,
      maxSpeedKmh: Number(active.maxSpeedKmh.toFixed(1)),
      avgHr,
      maxHr: active.maxHr !== null ? Math.round(active.maxHr) : null,
      avgCadence,
    };
  }
}

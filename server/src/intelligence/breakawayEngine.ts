import type {
  BreakawayEngineConfig,
  BreakawayRiderSummary,
  BreakawaySnapshot,
  BreakawayState,
  IntelEventInput,
  IntelGroupInput,
  IntelligenceConfidence,
  PenIntelligenceSnapshot,
} from './types.js';

export const DEFAULT_BREAKAWAY_CONFIG: BreakawayEngineConfig = {
  staleThresholdMs: 10_000,
  spikeWindowMs: 8_000,
  formingDurationMs: 10_000,
  establishedDurationMs: 25_000,
  minAttackDeltaWkg: 0.9,
  minBreakGapSec: 5,
};

interface GapHistorySample {
  timestampMs: number;
  gapSec: number;
}

export class BreakawayEngine {
  private readonly config: BreakawayEngineConfig;
  private attackStartedAtMs: number | null = null;
  private currentState: BreakawayState = 'NO_ATTACK';
  private gapHistory: GapHistorySample[] = [];
  private lastBreakRiders = new Map<number, BreakawayRiderSummary>();

  constructor(config: Partial<BreakawayEngineConfig> = {}) {
    this.config = { ...DEFAULT_BREAKAWAY_CONFIG, ...config };
  }

  public reset(): void {
    this.attackStartedAtMs = null;
    this.currentState = 'NO_ATTACK';
    this.gapHistory = [];
    this.lastBreakRiders.clear();
  }

  public update(params: {
    nowMs: number;
    telemetryTimestampMs: number | null;
    penSnapshot: PenIntelligenceSnapshot;
    groups: IntelGroupInput[];
    event: IntelEventInput | null;
  }): BreakawaySnapshot {
    const { nowMs, telemetryTimestampMs, penSnapshot, groups } = params;

    const stale =
      telemetryTimestampMs === null ||
      !Number.isFinite(telemetryTimestampMs) ||
      nowMs - telemetryTimestampMs > this.config.staleThresholdMs;

    if (stale) {
      return {
        timestampMs: nowMs,
        state: 'UNKNOWN',
        detectedAttackers: [],
        breakawayRiders: [],
        chaseGroup: null,
        gapSec: null,
        gapTrendSecPerMin: null,
        durationSec: 0,
        confidence: 'UNAVAILABLE',
        supportingObservations: ['Telemetry is missing or stale; breakaway state cannot be determined.'],
        lastUpdateMs: telemetryTimestampMs ?? nowMs,
        estimatedCatchSec: null,
        catchEstimateReason: 'Telemetry is missing or stale.',
      };
    }

    const liveRiders = penSnapshot.riders.filter(
      (r) => !r.isStale && (r.availabilityStatus === 'TRACKED' || r.availabilityStatus === 'VISIBLE')
    );

    if (liveRiders.length === 0 && groups.length === 0) {
      return {
        timestampMs: nowMs,
        state: 'UNKNOWN',
        detectedAttackers: [],
        breakawayRiders: [],
        chaseGroup: null,
        gapSec: null,
        gapTrendSecPerMin: null,
        durationSec: 0,
        confidence: 'LOW',
        supportingObservations: ['No live riders or groups available.'],
        lastUpdateMs: nowMs,
        estimatedCatchSec: null,
        catchEstimateReason: 'Insufficient group and rider data.',
      };
    }

    // Identify pack baseline W/kg and speed
    const wkgValues = liveRiders
      .map((r) => r.observedWkg)
      .filter((w): w is number => w !== null && Number.isFinite(w));
    const packAvgWkg =
      wkgValues.length > 0 ? wkgValues.reduce((a, b) => a + b, 0) / wkgValues.length : null;

    // Identify riders ahead of watched rider (gapSec < -minBreakGapSec) or surging hard
    const aheadRiders: BreakawayRiderSummary[] = [];
    const surgingRiders: BreakawayRiderSummary[] = [];

    for (const r of liveRiders) {
      if (r.isWatching) continue;
      const summary: BreakawayRiderSummary = {
        athleteId: r.athleteId,
        displayName: r.displayName,
        gapSec: r.gapSec ?? 0,
        powerW: r.observedPowerW ?? 0,
        wkg: r.observedWkg,
        speedKmh: r.observedSpeedKmh ?? 0,
      };
      if ((r.gapSec ?? 0) <= -this.config.minBreakGapSec) {
        aheadRiders.push(summary);
      }
      const baselineW = r.observedBaselinePowerW;
      const wkgDelta =
        packAvgWkg !== null && r.observedWkg !== null ? r.observedWkg - packAvgWkg : null;
      const powerSpike =
        (wkgDelta !== null && wkgDelta >= this.config.minAttackDeltaWkg) ||
        (baselineW !== null && baselineW > 60 && (r.observedPowerW ?? 0) >= baselineW * 1.35);
      if (powerSpike) {
        surgingRiders.push(summary);
      }
    }

    // Inspect group separation (e.g. front group ahead of watching group)
    const watchingGroup = groups.find((g) => g.isWatchingGroup) ?? groups[groups.length - 1] ?? null;
    const frontGroup =
      groups.length >= 2
        ? groups.reduce((best, g) => (g.gapSec < best.gapSec ? g : best), groups[0])
        : null;

    const groupGapSec =
      frontGroup && watchingGroup && frontGroup.id !== watchingGroup.id
        ? Math.max(0, Math.round(watchingGroup.gapSec - frontGroup.gapSec))
        : null;

    const maxAheadGapSec =
      aheadRiders.length > 0
        ? Math.max(...aheadRiders.map((r) => Math.abs(r.gapSec)))
        : null;

    const activeGapSec =
      groupGapSec !== null && groupGapSec >= this.config.minBreakGapSec
        ? groupGapSec
        : maxAheadGapSec;

    if (activeGapSec !== null) {
      this.gapHistory.push({ timestampMs: nowMs, gapSec: activeGapSec });
      if (this.gapHistory.length > 30) {
        this.gapHistory.shift();
      }
    } else if (this.gapHistory.length > 0 && aheadRiders.length === 0) {
      this.gapHistory.push({ timestampMs: nowMs, gapSec: 0 });
      if (this.gapHistory.length > 30) {
        this.gapHistory.shift();
      }
    }

    // Compute recent gap trend (sec/min) using the most recent interval >= 3s (or up to 4 samples)
    let gapTrendSecPerMin: number | null = null;
    if (this.gapHistory.length >= 2) {
      const latest = this.gapHistory[this.gapHistory.length - 1];
      let recentStart = this.gapHistory[this.gapHistory.length - 2];
      if ((latest.timestampMs - recentStart.timestampMs) / 60_000 <= 0.05) {
        recentStart = this.gapHistory[Math.max(0, this.gapHistory.length - 4)];
      }
      const dtMin = (latest.timestampMs - recentStart.timestampMs) / 60_000;
      if (dtMin > 0.05) {
        gapTrendSecPerMin = Number(((latest.gapSec - recentStart.gapSec) / dtMin).toFixed(1));
      }
    }

    const observations: string[] = [];
    let nextState: BreakawayState = 'NO_ATTACK';
    const hasBreakGap = activeGapSec !== null && activeGapSec >= this.config.minBreakGapSec;

    if (hasBreakGap || surgingRiders.length > 0) {
      if (this.attackStartedAtMs === null) {
        this.attackStartedAtMs = nowMs;
      }
      const durationMs = nowMs - this.attackStartedAtMs;

      if (!hasBreakGap && surgingRiders.length > 0) {
        // Isolated power spike without gap separation yet
        if (durationMs < this.config.spikeWindowMs) {
          nextState = 'NO_ATTACK';
          observations.push(
            `Brief power surge by ${surgingRiders.map((r) => r.displayName).join(', ')} without gap separation yet.`
          );
        } else {
          nextState = 'ATTACK_DETECTED';
          observations.push(
            `Sustained attack effort by ${surgingRiders.map((r) => r.displayName).join(', ')}.`
          );
        }
      } else if (hasBreakGap) {
        if (
          this.currentState === 'BREAKAWAY_ESTABLISHED' &&
          gapTrendSecPerMin !== null &&
          gapTrendSecPerMin <= -2.0
        ) {
          nextState = 'CHASE_FORMING';
          observations.push(
            `Chase closing at ${Math.abs(gapTrendSecPerMin).toFixed(1)} s/min on ${activeGapSec}s breakaway.`
          );
        } else if (durationMs >= this.config.establishedDurationMs) {
          nextState = 'BREAKAWAY_ESTABLISHED';
          observations.push(
            `Breakaway established with ${activeGapSec}s gap for ${Math.round(durationMs / 1000)}s.`
          );
        } else if (durationMs >= this.config.formingDurationMs) {
          nextState = 'BREAKAWAY_FORMING';
          observations.push(`Breakaway forming with ${activeGapSec}s gap.`);
        } else {
          nextState = 'ATTACK_DETECTED';
          observations.push(`Attack opening a ${activeGapSec}s gap.`);
        }
      }
    } else {
      // Gap closed
      if (this.currentState === 'CHASE_FORMING') {
        nextState = 'CHASE_CAUGHT';
        observations.push('Chase closed the gap to the front.');
      } else if (
        this.currentState === 'BREAKAWAY_ESTABLISHED' ||
        this.currentState === 'BREAKAWAY_FORMING'
      ) {
        nextState = 'BREAKAWAY_CAUGHT';
        observations.push('Breakaway has been brought back to the pack.');
      } else {
        nextState = 'NO_ATTACK';
        observations.push('Pack riding together with no active breakaway.');
      }
      this.attackStartedAtMs = null;
    }

    this.currentState = nextState;
    for (const r of aheadRiders) {
      this.lastBreakRiders.set(r.athleteId, r);
    }
    if (nextState === 'NO_ATTACK' || nextState === 'BREAKAWAY_CAUGHT' || nextState === 'CHASE_CAUGHT') {
      this.lastBreakRiders.clear();
    }

    const durationSec =
      this.attackStartedAtMs !== null ? Math.max(0, Math.round((nowMs - this.attackStartedAtMs) / 1000)) : 0;

    // Catch estimate ONLY when gap is active, closing, and backed by >=3 samples
    let estimatedCatchSec: number | null = null;
    let catchEstimateReason: string | null = null;
    if (activeGapSec !== null && activeGapSec > 0) {
      if (this.gapHistory.length < 3 || gapTrendSecPerMin === null) {
        catchEstimateReason = 'Insufficient gap history to estimate catch time.';
      } else if (gapTrendSecPerMin >= -0.5) {
        catchEstimateReason = 'Gap is stable or growing; no catch projected.';
      } else {
        const closingSecPerSec = Math.abs(gapTrendSecPerMin) / 60;
        estimatedCatchSec = Math.round(activeGapSec / closingSecPerSec);
        catchEstimateReason = `Estimated from ${Math.abs(gapTrendSecPerMin).toFixed(1)} s/min observed closing rate.`;
      }
    }

    const chaseGroup =
      watchingGroup && (nextState === 'CHASE_FORMING' || nextState === 'BREAKAWAY_ESTABLISHED')
        ? {
            id: watchingGroup.id,
            label: watchingGroup.label,
            riders: watchingGroup.riders,
            gapSec: watchingGroup.gapSec,
            speedKmh: watchingGroup.speedKmh,
            avgWkg: watchingGroup.avgWkg,
          }
        : null;

    let confidence: IntelligenceConfidence = 'LOW';
    if (this.gapHistory.length >= 4 && liveRiders.length >= 2) {
      confidence = 'HIGH';
    } else if (liveRiders.length >= 1 || groups.length >= 1) {
      confidence = 'MEDIUM';
    }

    return {
      timestampMs: nowMs,
      state: nextState,
      detectedAttackers: surgingRiders,
      breakawayRiders: aheadRiders,
      chaseGroup,
      gapSec: activeGapSec,
      gapTrendSecPerMin,
      durationSec,
      confidence,
      supportingObservations: observations,
      lastUpdateMs: nowMs,
      estimatedCatchSec,
      catchEstimateReason,
    };
  }
}

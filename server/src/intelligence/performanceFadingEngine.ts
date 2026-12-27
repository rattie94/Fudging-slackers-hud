import type {
  IntelligenceConfidence,
  PenIntelligenceSnapshot,
  PerformanceFadingConfig,
  PerformanceFadingSnapshot,
  PerformanceTrendLabel,
  RiderPerformanceFadingAssessment,
} from './types.js';
import type { RiderObservationSample } from './penIntelligenceEngine.js';

export const DEFAULT_PERFORMANCE_FADING_CONFIG: PerformanceFadingConfig = {
  minObservationWindowSec: 180,
  staleThresholdMs: 10_000,
  possibleFadePct: 12,
  confirmedFadePct: 20,
};

export class PerformanceFadingEngine {
  private readonly config: PerformanceFadingConfig;

  constructor(config: Partial<PerformanceFadingConfig> = {}) {
    this.config = { ...DEFAULT_PERFORMANCE_FADING_CONFIG, ...config };
  }

  public evaluate(params: {
    nowMs: number;
    penSnapshot: PenIntelligenceSnapshot;
    getSamples: (athleteId: number) => readonly RiderObservationSample[];
  }): PerformanceFadingSnapshot {
    const { nowMs, penSnapshot, getSamples } = params;
    const assessments: RiderPerformanceFadingAssessment[] = [];

    for (const rider of penSnapshot.riders) {
      if (
        rider.availabilityStatus === 'UNAVAILABLE' ||
        rider.availabilityStatus === 'REGISTERED' ||
        rider.isStale
      ) {
        continue;
      }

      const samples = getSamples(rider.athleteId);
      const assessment = this.assessRider(nowMs, rider.athleteId, rider.displayName, samples);
      assessments.push(assessment);
    }

    return {
      timestampMs: nowMs,
      minObservationWindowSec: this.config.minObservationWindowSec,
      assessments,
    };
  }

  private assessRider(
    nowMs: number,
    athleteId: number,
    displayName: string,
    samples: readonly RiderObservationSample[]
  ): RiderPerformanceFadingAssessment {
    const spanSec =
      samples.length >= 2
        ? Math.max(0, Math.round((samples[samples.length - 1].timestampMs - samples[0].timestampMs) / 1000))
        : 0;

    if (samples.length < 6 || spanSec < this.config.minObservationWindowSec) {
      return {
        athleteId,
        displayName,
        label: 'INSUFFICIENT_DATA',
        confidence: 'LOW',
        observationWindowSec: spanSec,
        requiredMinWindowSec: this.config.minObservationWindowSec,
        observedEvidence: [],
        limitations: [
          `Observed ${spanSec}s across ${samples.length} sample(s); minimum ${this.config.minObservationWindowSec}s required before assessing performance trend.`,
          'Observation-only metric; does not diagnose physical fatigue or medical state.',
        ],
        baselinePowerW: null,
        recentPowerW: null,
        powerDeltaPct: null,
        baselineWkg: null,
        recentWkg: null,
        gapChangeSec: null,
        calculatedAtMs: nowMs,
      };
    }

    // Split into earlier baseline (first 2/3) and recent window (last 1/3)
    const splitIdx = Math.max(2, Math.floor((samples.length * 2) / 3));
    const baselineSamples = samples.slice(0, splitIdx);
    const recentSamples = samples.slice(splitIdx);

    const avgPower = (arr: readonly RiderObservationSample[]) =>
      arr.reduce((sum, s) => sum + s.powerW, 0) / arr.length;

    const baselinePowerW = Math.round(avgPower(baselineSamples));
    const recentPowerW = Math.round(avgPower(recentSamples));

    if (baselinePowerW < 60) {
      return {
        athleteId,
        displayName,
        label: 'INSUFFICIENT_DATA',
        confidence: 'LOW',
        observationWindowSec: spanSec,
        requiredMinWindowSec: this.config.minObservationWindowSec,
        observedEvidence: [],
        limitations: ['Observed baseline power is too low (<60 W) for a meaningful trend comparison.'],
        baselinePowerW,
        recentPowerW,
        powerDeltaPct: null,
        baselineWkg: null,
        recentWkg: null,
        gapChangeSec: null,
        calculatedAtMs: nowMs,
      };
    }

    const powerDeltaPct = Number((((recentPowerW - baselinePowerW) / baselinePowerW) * 100).toFixed(1));

    const avgWkg = (arr: readonly RiderObservationSample[]): number | null => {
      const vals = arr.map((s) => s.wkg).filter((w): w is number => w !== null);
      if (vals.length === 0) return null;
      return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2));
    };

    const baselineWkg = avgWkg(baselineSamples);
    const recentWkg = avgWkg(recentSamples);

    const baselineGap = baselineSamples.reduce((s, x) => s + x.gapSec, 0) / baselineSamples.length;
    const recentGap = recentSamples.reduce((s, x) => s + x.gapSec, 0) / recentSamples.length;
    const gapChangeSec = Number((recentGap - baselineGap).toFixed(1)); // positive = dropping further behind

    // Count high-output surges in baseline followed by lower recent output
    let priorSurges = 0;
    for (const s of baselineSamples) {
      if (s.powerW >= baselinePowerW * 1.3) priorSurges += 1;
    }

    const evidence: string[] = [];
    const limitations: string[] = [
      'Compares recent output against the rider’s own observed baseline in this session only; does not diagnose physical fatigue or medical conditions.',
    ];

    if (powerDeltaPct <= -this.config.possibleFadePct) {
      evidence.push(
        `Observed output declined ${Math.abs(powerDeltaPct).toFixed(1)}% (${baselinePowerW} W -> ${recentPowerW} W) over ${spanSec}s.`
      );
    }
    if (baselineWkg !== null && recentWkg !== null && recentWkg - baselineWkg <= -0.4) {
      evidence.push(`Observed W/kg dropped from ${baselineWkg.toFixed(2)} to ${recentWkg.toFixed(2)} W/kg.`);
    }
    if (gapChangeSec >= 4) {
      evidence.push(`Gap widened by +${gapChangeSec.toFixed(1)}s relative to earlier position.`);
    }
    if (priorSurges >= 2 && powerDeltaPct <= -10) {
      evidence.push(`Declining output followed ${priorSurges} earlier surge sample(s).`);
    }

    let label: PerformanceTrendLabel = 'NO_CLEAR_DECLINE';
    if (
      powerDeltaPct <= -this.config.confirmedFadePct &&
      (gapChangeSec >= 3 || priorSurges >= 1)
    ) {
      label = 'PERFORMANCE_FADING';
    } else if (
      powerDeltaPct <= -this.config.possibleFadePct ||
      (powerDeltaPct <= -8 && gapChangeSec >= 5)
    ) {
      label = 'POSSIBLE_PERFORMANCE_FADING';
    } else {
      evidence.push(`Output remained within ${powerDeltaPct >= 0 ? '+' : ''}${powerDeltaPct.toFixed(1)}% of observed baseline.`);
    }

    let confidence: IntelligenceConfidence = 'MEDIUM';
    if (spanSec >= this.config.minObservationWindowSec * 2 && samples.length >= 20) {
      confidence = 'HIGH';
    }

    return {
      athleteId,
      displayName,
      label,
      confidence,
      observationWindowSec: spanSec,
      requiredMinWindowSec: this.config.minObservationWindowSec,
      observedEvidence: evidence,
      limitations,
      baselinePowerW,
      recentPowerW,
      powerDeltaPct,
      baselineWkg,
      recentWkg,
      gapChangeSec,
      calculatedAtMs: nowMs,
    };
  }
}

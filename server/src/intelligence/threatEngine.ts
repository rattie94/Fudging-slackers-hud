import {
  DEFAULT_THREAT_THRESHOLDS,
  type IntelEventInput,
  type IntelligenceConfidence,
  type PenIntelligenceSnapshot,
  type PenRiderRecord,
  type RiderThreatAssessment,
  type ThreatBand,
  type ThreatEngineConfig,
  type ThreatEngineSnapshot,
} from './types.js';
import type { RiderObservationSample } from './penIntelligenceEngine.js';

export const DEFAULT_THREAT_ENGINE_CONFIG: ThreatEngineConfig = {
  thresholds: { ...DEFAULT_THREAT_THRESHOLDS },
  staleThresholdMs: 10_000,
  surgeWindowMs: 120_000,
  alertCooldownMs: 30_000,
};

interface RiderThreatMemory {
  lastBand: ThreatBand | null;
  lastAlertAtMs: number;
  surgeTimestamps: number[];
}

export class ThreatEngine {
  private readonly config: ThreatEngineConfig;
  private readonly memory = new Map<number, RiderThreatMemory>();

  constructor(config: Partial<ThreatEngineConfig> = {}) {
    this.config = {
      ...DEFAULT_THREAT_ENGINE_CONFIG,
      ...config,
      thresholds: {
        ...DEFAULT_THREAT_THRESHOLDS,
        ...(config.thresholds ?? {}),
      },
    };
  }

  public reset(): void {
    this.memory.clear();
  }

  private classifyBand(score: number): ThreatBand {
    const { moderateMin, highMin, criticalMin } = this.config.thresholds;
    if (score >= criticalMin) return 'CRITICAL';
    if (score >= highMin) return 'HIGH';
    if (score >= moderateMin) return 'MODERATE';
    return 'LOW';
  }

  public evaluate(params: {
    nowMs: number;
    penSnapshot: PenIntelligenceSnapshot;
    getSamples: (athleteId: number) => readonly RiderObservationSample[];
    event: IntelEventInput | null;
    followedRiderId?: number | null;
  }): ThreatEngineSnapshot {
    const { nowMs, penSnapshot, getSamples, event, followedRiderId } = params;
    const assessments: RiderThreatAssessment[] = [];
    const bandTransitions: ThreatEngineSnapshot['bandTransitions'] = [];
    let assessedCount = 0;
    let unavailableCount = 0;

    for (const rider of penSnapshot.riders) {
      if (rider.isWatching && rider.athleteId !== followedRiderId) continue; // Do not score self unless explicitly followed

      if (
        rider.availabilityStatus === 'UNAVAILABLE' ||
        rider.availabilityStatus === 'REGISTERED' ||
        rider.isStale ||
        rider.observedPowerW === null
      ) {
        unavailableCount += 1;
        assessments.push({
          athleteId: rider.athleteId,
          displayName: rider.displayName,
          score: null,
          band: null,
          confidence: 'UNAVAILABLE',
          supportingEvidence: [],
          dataFreshnessMs: rider.freshnessMs,
          calculatedAtMs: nowMs,
          reason:
            rider.availabilityStatus === 'REGISTERED'
              ? 'Rider is registered only; no live telemetry observed yet.'
              : 'Rider is outside live telemetry bubble or telemetry is stale.',
          missingDataWarnings: ['No fresh live telemetry available; live threat score withheld.'],
          observedVsProjectedNote: 'Not scored — observed live telemetry is required.',
          surgeCountRecent: 0,
          bandChanged: false,
        });
        continue;
      }

      const samples = getSamples(rider.athleteId);
      const assessment = this.scoreRider(nowMs, rider, samples, event);
      assessedCount += 1;

      const mem = this.memory.get(rider.athleteId) ?? {
        lastBand: null,
        lastAlertAtMs: 0,
        surgeTimestamps: [],
      };
      if (assessment.band && mem.lastBand !== assessment.band) {
        if (nowMs - mem.lastAlertAtMs >= this.config.alertCooldownMs || mem.lastBand === null) {
          assessment.bandChanged = true;
          bandTransitions.push({
            athleteId: rider.athleteId,
            displayName: rider.displayName,
            previousBand: mem.lastBand,
            newBand: assessment.band,
            score: assessment.score ?? 0,
            timestampMs: nowMs,
          });
          mem.lastBand = assessment.band;
          mem.lastAlertAtMs = nowMs;
        }
      }
      this.memory.set(rider.athleteId, mem);
      assessments.push(assessment);
    }

    assessments.sort((a, b) => {
      const sa = a.score ?? -1;
      const sb = b.score ?? -1;
      if (sa !== sb) return sb - sa;
      return a.athleteId - b.athleteId;
    });

    return {
      timestampMs: nowMs,
      thresholds: { ...this.config.thresholds },
      assessedCount,
      unavailableCount,
      assessments,
      bandTransitions,
    };
  }

  private scoreRider(
    nowMs: number,
    rider: PenRiderRecord,
    samples: readonly RiderObservationSample[],
    event: IntelEventInput | null
  ): RiderThreatAssessment {
    const evidence: string[] = [];
    const warnings: string[] = [];
    let score = 0;

    const powerW = rider.observedPowerW ?? 0;
    const wkg = rider.observedWkg;
    const baselineW = rider.observedBaselinePowerW;
    const baselineWkg = rider.observedBaselineWkg;
    const peak5s = rider.observedPeak5sPowerW ?? powerW;
    const sustained = rider.observedSustainedPowerW ?? powerW;

    // 1. W/kg or raw power level (up to 30 pts)
    if (wkg !== null) {
      const wkgPts = Math.min(30, Math.max(0, Math.round((wkg - 2.0) * 8)));
      score += wkgPts;
      if (wkg >= 4.5) evidence.push(`High observed output (${wkg.toFixed(2)} W/kg)`);
    } else {
      warnings.push('Weight/W/kg unavailable; scoring uses raw watts only.');
      const wattPts = Math.min(25, Math.max(0, Math.round((powerW - 150) / 10)));
      score += wattPts;
    }

    // 2. Surge vs rider's own observed baseline (up to 25 pts)
    const mem = this.memory.get(rider.athleteId) ?? {
      lastBand: null,
      lastAlertAtMs: 0,
      surgeTimestamps: [],
    };
    mem.surgeTimestamps = mem.surgeTimestamps.filter((ts) => nowMs - ts <= this.config.surgeWindowMs);

    if (baselineW && baselineW > 50 && samples.length >= 3) {
      const ratio = powerW / baselineW;
      if (ratio >= 1.25) {
        const lastSurge = mem.surgeTimestamps[mem.surgeTimestamps.length - 1] ?? 0;
        if (nowMs - lastSurge >= 10_000) {
          mem.surgeTimestamps.push(nowMs);
        }
        const surgePts = Math.min(25, Math.round((ratio - 1.0) * 40));
        score += surgePts;
        evidence.push(`Surging +${Math.round((ratio - 1) * 100)}% above observed baseline (${baselineW} W)`);
      }
    } else {
      warnings.push('Short observation history; baseline comparison is preliminary.');
    }

    // 3. Repeated surges (up to 15 pts)
    const surgeCountRecent = mem.surgeTimestamps.length;
    if (surgeCountRecent >= 2) {
      score += Math.min(15, surgeCountRecent * 5);
      evidence.push(`${surgeCountRecent} recent surges observed within ${Math.round(this.config.surgeWindowMs / 1000)}s`);
    }
    this.memory.set(rider.athleteId, mem);

    // 4. Recent acceleration & sprint burst (up to 15 pts)
    if (samples.length >= 2) {
      const prev = samples[samples.length - 2];
      const curr = samples[samples.length - 1];
      const accelKmh = curr.speedKmh - prev.speedKmh;
      if (accelKmh >= 2.0) {
        score += Math.min(15, Math.round(accelKmh * 3));
        evidence.push(`Accelerating (+${accelKmh.toFixed(1)} km/h)`);
      }
    }
    if (peak5s >= 550 && baselineW && peak5s >= baselineW * 1.6) {
      score += 10;
      evidence.push(`Strong 5s burst observed (${peak5s} W)`);
    }

    // 5. Tactical position & finish proximity (up to 15 pts)
    if (rider.gapSec !== null && Math.abs(rider.gapSec) <= 15) {
      score += 8;
      if (rider.gapSec < -2) {
        evidence.push(`Positioned ${Math.abs(rider.gapSec)}s ahead`);
      }
    }
    if (event?.remainingKm !== null && event?.remainingKm !== undefined && event.remainingKm <= 2.0) {
      score += 7;
      evidence.push(`Late-race proximity (${event.remainingKm.toFixed(1)} km remaining)`);
    } else if (!event || event.remainingKm === undefined || event.remainingKm === null) {
      warnings.push('Remaining race distance unknown.');
    }

    // Sustained high effort bonus
    if (baselineWkg !== null && sustained > 0 && wkg !== null && wkg >= 4.0 && rider.observationSpanSec >= 30) {
      score += 5;
    }

    const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
    const band = this.classifyBand(clampedScore);

    let confidence: IntelligenceConfidence = 'LOW';
    if (rider.sampleCount >= 10 && wkg !== null && baselineW !== null) {
      confidence = 'HIGH';
    } else if (rider.sampleCount >= 3) {
      confidence = 'MEDIUM';
    }

    const reason =
      evidence.length > 0
        ? evidence.join('; ')
        : `Observed ${powerW} W${wkg !== null ? ` (${wkg.toFixed(2)} W/kg)` : ''} in ${rider.groupLabel ?? 'pack'}.`;

    return {
      athleteId: rider.athleteId,
      displayName: rider.displayName,
      score: clampedScore,
      band,
      confidence,
      supportingEvidence: evidence,
      dataFreshnessMs: rider.freshnessMs,
      calculatedAtMs: nowMs,
      reason,
      missingDataWarnings: warnings,
      observedVsProjectedNote:
        'Score reflects observed recent telemetry only; it does not guarantee future physiological capacity.',
      surgeCountRecent,
      bandChanged: false,
    };
  }
}

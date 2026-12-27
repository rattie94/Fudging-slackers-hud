import type { FsNearbyRider } from '../types.js';

export type ThreatDirection = 'CHASING_ME' | 'CHASING_TARGET' | 'GROUP_ATTACK';
export type CompetitorThreatLevel = 'HIGH' | 'MODERATE' | 'WATCH' | 'LOW';
export type CompetitorConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNAVAILABLE';

export interface CompetitorAssessment {
  athleteId: number;
  fullName: string;
  pen: string;
  threatDirection: ThreatDirection;
  gapSec: number;
  gapMeters: number | null;
  speedKmh: number;
  relativeSpeedKmh: number;
  powerW: number;
  wkg: number | null;
  emaWkg: number | null;
  closingRateSecPerSec: number | null;
  estimatedCatchSec: number | null;
  isAttacking: boolean;
  threatScore: number;
  threatLevel: CompetitorThreatLevel;
  confidence: CompetitorConfidence;
  reason: string;
}

export interface CompetitorRiderHistory {
  athleteId: number;
  emaWkg: number | null;
  prevGapSec: number;
  prevTs: number;
  sampleCount: number;
  lastClosingRate: number | null;
}

export interface CompetitorTrackerState {
  riders: Record<number, CompetitorRiderHistory>;
  incumbentId: number | null;
  incumbentSinceTs: number;
  challengerId: number | null;
  challengerStreak: number;
}

export interface EvaluateCompetitorsInput {
  nearby: FsNearbyRider[];
  watching: {
    id: number;
    speedKmh: number;
    powerW: number;
    wkg: number | null;
  };
  prevState?: CompetitorTrackerState;
  nowMs?: number;
}

export interface EvaluateCompetitorsResult {
  strongest: CompetitorAssessment | null;
  byDirection: {
    chasingMe: CompetitorAssessment | null;
    chasingTarget: CompetitorAssessment | null;
    groupAttack: CompetitorAssessment | null;
  };
  confidence: CompetitorConfidence;
  nextState: CompetitorTrackerState;
}

const MAX_FRESHNESS_MS = 10_000;
const MAX_COMPETITOR_GAP_SEC = 75;
const MAX_COMPETITOR_GAP_METERS = 1_000;
const MAX_REALISTIC_CATCH_SEC = 240;
const MIN_MEANINGFUL_THREAT_SCORE = 28;
const HYSTERESIS_MARGIN = 10;
const DECISIVE_MARGIN = 18;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function createCompetitorTrackerState(): CompetitorTrackerState {
  return {
    riders: {},
    incumbentId: null,
    incumbentSinceTs: 0,
    challengerId: null,
    challengerStreak: 0,
  };
}

function classifyThreatLevel(score: number): CompetitorThreatLevel {
  if (score >= 70) return 'HIGH';
  if (score >= 50) return 'MODERATE';
  if (score >= 32) return 'WATCH';
  return 'LOW';
}

export function isEligibleCompetitor(r: FsNearbyRider, watchingId: number): boolean {
  if (r.isWatching || r.athleteId === watchingId) return false;
  if (r.isStale) return false;
  if (typeof r.freshnessMs === 'number' && r.freshnessMs > MAX_FRESHNESS_MS) return false;
  if (!Number.isFinite(r.gapSec) || Math.abs(r.gapSec) > MAX_COMPETITOR_GAP_SEC) return false;
  if (typeof r.gapMeters === 'number' && Math.abs(r.gapMeters) > MAX_COMPETITOR_GAP_METERS) {
    return false;
  }
  return r.speedKmh > 2 || r.powerW > 0;
}

function computeHistoricalContextBonus(r: FsNearbyRider): number {
  // Racing Score & zFtp provide context only (0..6 pts) and never independently create a threat.
  let bonus = 0;
  if (typeof r.racingScore === 'number' && r.racingScore > 0) {
    bonus += clamp((r.racingScore - 350) / 80, 0, 4);
  }
  if (typeof r.zFtp === 'number' && r.zFtp > 0 && r.powerW > 0) {
    bonus += clamp((r.zFtp - 240) / 60, 0, 2);
  }
  return clamp(bonus, 0, 6);
}

/**
 * Evaluates nearby riders across three distinct personal threat directions:
 *  A. CHASING_ME: behind user, actively closing, realistic catch ETA
 *  B. CHASING_TARGET: ahead of user, realistically catchable / vulnerable or close attack target
 *  C. GROUP_ATTACK: in/near user's group making a meaningful acceleration / breakaway
 */
export function evaluateStrongestCompetitor(
  input: EvaluateCompetitorsInput
): EvaluateCompetitorsResult {
  const nowMs = input.nowMs ?? Date.now();
  const prevState = input.prevState ?? createCompetitorTrackerState();
  const nextRiders: Record<number, CompetitorRiderHistory> = {};

  const eligible = input.nearby.filter((r) => isEligibleCompetitor(r, input.watching.id));

  if (eligible.length === 0) {
    return {
      strongest: null,
      byDirection: { chasingMe: null, chasingTarget: null, groupAttack: null },
      confidence: 'UNAVAILABLE',
      nextState: {
        ...prevState,
        riders: prevState.riders,
        incumbentId: null,
        challengerId: null,
        challengerStreak: 0,
      },
    };
  }

  const userWkg = input.watching.wkg ?? null;
  const userSpeed = input.watching.speedKmh;
  const scored: CompetitorAssessment[] = [];

  for (const r of eligible) {
    const prev = prevState.riders[r.athleteId];
    const dtSec = prev ? (nowMs - prev.prevTs) / 1000 : 0;

    const emaWkg =
      r.wkg !== null && Number.isFinite(r.wkg)
        ? prev?.emaWkg !== null && prev?.emaWkg !== undefined
          ? prev.emaWkg * 0.7 + r.wkg * 0.3
          : r.wkg
        : prev?.emaWkg ?? null;

    // Positive closingRate = |gapSec| shrinking over time; clamped to reject GPS jitter spikes.
    let closingRate: number | null = prev?.lastClosingRate ?? null;
    if (prev && dtSec >= 0.8 && dtSec <= 15) {
      const rawRate = clamp((Math.abs(prev.prevGapSec) - Math.abs(r.gapSec)) / dtSec, -3.0, 3.0);
      closingRate =
        prev.lastClosingRate !== null
          ? prev.lastClosingRate * 0.55 + rawRate * 0.45
          : rawRate;
    }

    const sampleCount = (prev?.sampleCount ?? 0) + 1;
    nextRiders[r.athleteId] = {
      athleteId: r.athleteId,
      emaWkg,
      prevGapSec: r.gapSec,
      prevTs: nowMs,
      sampleCount,
      lastClosingRate: closingRate,
    };

    const absGapSec = Math.abs(r.gapSec);
    const relSpeed = r.speedKmh - userSpeed; // positive = rival faster than user
    const wkgDelta =
      r.wkg !== null && userWkg !== null
        ? r.wkg - userWkg
        : r.wkg !== null
          ? r.wkg - 3.0
          : 0;
    const emaSurge = emaWkg !== null && r.wkg !== null ? r.wkg - emaWkg : 0;
    const freshnessBonus = typeof r.freshnessMs === 'number' && r.freshnessMs <= 3000 ? 4 : 2;
    const stabilityBonus = sampleCount >= 2 ? 2 : 0;

    const isAttacking =
      (emaSurge >= 0.8 && r.wkg !== null && r.wkg >= 4.0) ||
      (wkgDelta >= 1.1 && relSpeed >= 2.2);

    const candidates: CompetitorAssessment[] = [];

    // --- C. GROUP_ATTACK: attacking from user's group ---
    if (absGapSec <= 12 && (isAttacking || (relSpeed >= 2.2 && r.gapSec <= 1.5 && (wkgDelta >= 0.65 || emaSurge >= 0.6)))) {
      const surgeScore = clamp(Math.max(emaSurge, wkgDelta) * 18, 0, 35);
      const sepScore = clamp(relSpeed * 6.5, 0, 25);
      const proxScore = clamp(20 - absGapSec * 1.4, 4, 20);
      const effortScore = clamp((r.wkg ?? 3.2) * 2.5, 0, 10);
      const baseScore = surgeScore + sepScore + proxScore + effortScore + freshnessBonus + stabilityBonus;
      if (baseScore >= 20) {
        const total = Math.round(clamp(baseScore + computeHistoricalContextBonus(r), 0, 100));
        candidates.push({
          athleteId: r.athleteId,
          fullName: r.fullName,
          pen: r.pen,
          threatDirection: 'GROUP_ATTACK',
          gapSec: Number(r.gapSec.toFixed(1)),
          gapMeters: typeof r.gapMeters === 'number' ? Math.round(r.gapMeters) : null,
          speedKmh: Number(r.speedKmh.toFixed(1)),
          relativeSpeedKmh: Number(relSpeed.toFixed(1)),
          powerW: Math.round(r.powerW),
          wkg: r.wkg,
          emaWkg: emaWkg !== null ? Number(emaWkg.toFixed(2)) : null,
          closingRateSecPerSec: closingRate !== null ? Number(closingRate.toFixed(2)) : null,
          estimatedCatchSec: null,
          isAttacking: true,
          threatScore: total,
          threatLevel: classifyThreatLevel(total),
          confidence: r.wkg !== null && sampleCount >= 2 ? 'HIGH' : r.wkg !== null || r.powerW > 0 ? 'MEDIUM' : 'LOW',
          reason: `Attacking group (+${relSpeed.toFixed(1)} km/h${r.wkg !== null ? `, ${r.wkg.toFixed(1)} W/kg` : ''})`,
        });
      }
    }

    // --- A. CHASING_ME: behind user (gapSec > 1.0 in FsNearbyRider) and actively closing ---
    if (r.gapSec > 1.0) {
      const speedClosingRate = relSpeed > 0.4 ? (relSpeed / Math.max(userSpeed, 20)) * 0.8 : 0;
      const effectiveClosing =
        sampleCount >= 2 && closingRate !== null ? closingRate : speedClosingRate;
      const isMovingAway =
        (sampleCount >= 2 && closingRate !== null && closingRate <= -0.1) ||
        relSpeed <= -1.0;

      if (!isMovingAway && (effectiveClosing >= 0.08 || relSpeed >= 1.0)) {
        const etaSec =
          effectiveClosing > 0.05
            ? absGapSec / effectiveClosing
            : relSpeed > 0.5
              ? (absGapSec * Math.max(userSpeed, 20)) / relSpeed
              : Infinity;

        if (etaSec <= MAX_REALISTIC_CATCH_SEC || absGapSec <= 15) {
          const urgencyScore = clamp(34 - absGapSec * 0.45 - Math.min(etaSec, 240) * 0.06, 0, 34);
          const closingScore = clamp(effectiveClosing * 28 + relSpeed * 2.5, 0, 28);
          const effortScore =
            r.wkg !== null
              ? clamp(10 + wkgDelta * 8, 0, 22)
              : clamp((r.powerW - input.watching.powerW) / 20 + 10, 0, 20);
          const baseScore = urgencyScore + closingScore + effortScore + freshnessBonus + stabilityBonus;
          if (baseScore >= 20) {
            const total = Math.round(clamp(baseScore + computeHistoricalContextBonus(r), 0, 100));
            candidates.push({
              athleteId: r.athleteId,
              fullName: r.fullName,
              pen: r.pen,
              threatDirection: 'CHASING_ME',
              gapSec: Number(r.gapSec.toFixed(1)),
              gapMeters: typeof r.gapMeters === 'number' ? Math.round(r.gapMeters) : null,
              speedKmh: Number(r.speedKmh.toFixed(1)),
              relativeSpeedKmh: Number(relSpeed.toFixed(1)),
              powerW: Math.round(r.powerW),
              wkg: r.wkg,
              emaWkg: emaWkg !== null ? Number(emaWkg.toFixed(2)) : null,
              closingRateSecPerSec: closingRate !== null ? Number(closingRate.toFixed(2)) : null,
              estimatedCatchSec: Number.isFinite(etaSec) ? Math.round(etaSec) : null,
              isAttacking,
              threatScore: total,
              threatLevel: classifyThreatLevel(total),
              confidence: r.wkg !== null && sampleCount >= 2 ? 'HIGH' : r.wkg !== null || r.powerW > 0 ? 'MEDIUM' : 'LOW',
              reason: `Chasing behind (${absGapSec.toFixed(0)}s, +${Math.max(0, relSpeed).toFixed(1)} km/h)`,
            });
          }
        }
      }
    }

    // --- B. CHASING_TARGET: ahead of user (gapSec < -1.0 in FsNearbyRider), catchable or attackable ---
    if (r.gapSec < -1.0) {
      const userAdvSpeed = userSpeed - r.speedKmh; // positive = user faster than target
      const speedClosingRate = userAdvSpeed > 0.4 ? (userAdvSpeed / Math.max(r.speedKmh, 20)) * 0.8 : 0;
      const effectiveClosing =
        sampleCount >= 2 && closingRate !== null ? closingRate : speedClosingRate;

      const isCatchable =
        effectiveClosing >= 0.05 ||
        userAdvSpeed >= 0.6 ||
        (userWkg !== null && r.wkg !== null && userWkg - r.wkg >= 0.25);
      const isCloseAttackTarget = absGapSec <= 18 && relSpeed < 3.5;

      if (isCatchable || isCloseAttackTarget) {
        const etaSec =
          effectiveClosing > 0.05
            ? absGapSec / effectiveClosing
            : userAdvSpeed > 0.5
              ? (absGapSec * Math.max(r.speedKmh, 20)) / userAdvSpeed
              : Infinity;

        if (etaSec <= MAX_REALISTIC_CATCH_SEC || isCloseAttackTarget) {
          const proxScore = clamp(34 - absGapSec * 0.48, 0, 34);
          const vulnScore = clamp(
            effectiveClosing * 26 + userAdvSpeed * 3.0 + (userWkg !== null && r.wkg !== null ? (userWkg - r.wkg) * 8 : 0),
            0,
            28
          );
          const tacticalScore = isCloseAttackTarget ? clamp(22 - absGapSec * 0.6, 8, 22) : 8;
          const baseScore = proxScore + vulnScore + tacticalScore + freshnessBonus + stabilityBonus;
          if (baseScore >= 20) {
            const total = Math.round(clamp(baseScore + computeHistoricalContextBonus(r), 0, 100));
            candidates.push({
              athleteId: r.athleteId,
              fullName: r.fullName,
              pen: r.pen,
              threatDirection: 'CHASING_TARGET',
              gapSec: Number(r.gapSec.toFixed(1)),
              gapMeters: typeof r.gapMeters === 'number' ? Math.round(r.gapMeters) : null,
              speedKmh: Number(r.speedKmh.toFixed(1)),
              relativeSpeedKmh: Number(relSpeed.toFixed(1)),
              powerW: Math.round(r.powerW),
              wkg: r.wkg,
              emaWkg: emaWkg !== null ? Number(emaWkg.toFixed(2)) : null,
              closingRateSecPerSec: closingRate !== null ? Number(closingRate.toFixed(2)) : null,
              estimatedCatchSec: Number.isFinite(etaSec) ? Math.round(etaSec) : null,
              isAttacking,
              threatScore: total,
              threatLevel: classifyThreatLevel(total),
              confidence: r.wkg !== null && sampleCount >= 2 ? 'HIGH' : r.wkg !== null || r.powerW > 0 ? 'MEDIUM' : 'LOW',
              reason: isCatchable
                ? `Catchable ahead (+${absGapSec.toFixed(0)}s)`
                : `Attack target (+${absGapSec.toFixed(0)}s)`,
            });
          }
        }
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => b.threatScore - a.threatScore);
      if (candidates[0].threatScore >= MIN_MEANINGFUL_THREAT_SCORE) {
        scored.push(candidates[0]);
      }
    }
  }

  if (scored.length === 0) {
    return {
      strongest: null,
      byDirection: { chasingMe: null, chasingTarget: null, groupAttack: null },
      confidence: 'UNAVAILABLE',
      nextState: {
        riders: nextRiders,
        incumbentId: null,
        incumbentSinceTs: 0,
        challengerId: null,
        challengerStreak: 0,
      },
    };
  }

  scored.sort(
    (a, b) =>
      b.threatScore - a.threatScore ||
      Math.abs(a.gapSec) - Math.abs(b.gapSec) ||
      a.athleteId - b.athleteId
  );

  const chasingMe = scored.find((s) => s.threatDirection === 'CHASING_ME') ?? null;
  const chasingTarget = scored.find((s) => s.threatDirection === 'CHASING_TARGET') ?? null;
  const groupAttack = scored.find((s) => s.threatDirection === 'GROUP_ATTACK') ?? null;

  const top = scored[0];
  const incumbent =
    prevState.incumbentId !== null
      ? scored.find((s) => s.athleteId === prevState.incumbentId) ?? null
      : null;

  let chosen = top;
  let nextIncumbentSince = prevState.incumbentSinceTs || nowMs;
  let nextChallengerId: number | null = null;
  let nextChallengerStreak = 0;

  if (incumbent && incumbent.athleteId !== top.athleteId) {
    const margin = top.threatScore - incumbent.threatScore;
    if (margin < HYSTERESIS_MARGIN) {
      chosen = incumbent;
    } else if (margin < DECISIVE_MARGIN) {
      const streak = prevState.challengerId === top.athleteId ? prevState.challengerStreak + 1 : 1;
      if (streak < 2) {
        chosen = incumbent;
        nextChallengerId = top.athleteId;
        nextChallengerStreak = streak;
      } else {
        chosen = top;
        nextIncumbentSince = nowMs;
      }
    } else {
      chosen = top;
      nextIncumbentSince = nowMs;
    }
  } else if (!incumbent) {
    nextIncumbentSince = nowMs;
  }

  return {
    strongest: chosen,
    byDirection: { chasingMe, chasingTarget, groupAttack },
    confidence: chosen.confidence,
    nextState: {
      riders: nextRiders,
      incumbentId: chosen.athleteId,
      incumbentSinceTs: nextIncumbentSince,
      challengerId: nextChallengerId,
      challengerStreak: nextChallengerStreak,
    },
  };
}

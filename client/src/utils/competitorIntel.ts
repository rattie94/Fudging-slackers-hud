import type { FsNearbyRider } from '../types.ts';

export type CompetitorThreatLevel = 'HIGH' | 'MODERATE' | 'WATCH' | 'LOW';
export type CompetitorConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNAVAILABLE';

export type CompetitorAlertKind =
  | 'NEW_STRONGEST'
  | 'CLOSING_FAST'
  | 'ATTACK'
  | 'THREAT_EASED';

export interface CompetitorAlertEvent {
  kind: CompetitorAlertKind;
  athleteId: number;
  riderName: string;
  title: string;
  detail: string;
  priority: 'HIGH' | 'MEDIUM';
  severity: 'warn' | 'info';
  dedupKey: string;
}

export interface CompetitorHistoricalProfile {
  athleteId: number;
  source: 'zwiftpower' | 'zwift_metrics' | 'custom';
  zpCategory?: string | null;
  zpRank?: number | null;
  racingScore?: number | null;
  zFtp?: number | null;
  recentFinishPct?: number | null;
  sprintRating?: number | null;
  climbRating?: number | null;
  fetchedAtMs?: number;
}

export interface CompetitorHistoryProvider {
  readonly id: string;
  getProfile: (athleteId: number) => CompetitorHistoricalProfile | null | undefined;
}

export interface CompetitorAssessment {
  athleteId: number;
  fullName: string;
  pen: string;
  positionLabel: string;
  gapSec: number;
  gapMeters: number | null;
  speedKmh: number;
  relativeSpeedKmh: number;
  powerW: number;
  wkg: number | null;
  emaWkg: number | null;
  closingRateSecPerSec: number | null;
  closingTrend: 'CLOSING' | 'PULLING_AWAY' | 'STEADY' | 'UNKNOWN';
  isAttacking: boolean;
  threatScore: number;
  threatLevel: CompetitorThreatLevel;
  confidence: CompetitorConfidence;
  reason: string;
  changedSincePrev: boolean;
  historicalSource: CompetitorHistoricalProfile['source'] | null;
  racingScore: number | null;
  zpCategory: string | null;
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
  incumbentThreatLevel: CompetitorThreatLevel | null;
  challengerId: number | null;
  challengerStreak: number;
  lastAlertTs: number;
  lastAlertByKey: Record<string, number>;
}

export interface EvaluateCompetitorsInput {
  nearby: FsNearbyRider[];
  watching: {
    id: number;
    speedKmh: number;
    powerW: number;
    wkg: number | null;
    isWatchingSelf?: boolean | null;
    isSpectating?: boolean | null;
  };
  historyProvider?: CompetitorHistoryProvider;
  historicalProfiles?: Record<number, CompetitorHistoricalProfile>;
  prevState?: CompetitorTrackerState;
  nowMs?: number;
}

export interface EvaluateCompetitorsResult {
  strongest: CompetitorAssessment | null;
  runnerUp: CompetitorAssessment | null;
  confidence: CompetitorConfidence;
  statusMessage: string;
  alert: CompetitorAlertEvent | null;
  nextState: CompetitorTrackerState;
}

const MAX_FRESHNESS_MS = 10_000;
const MAX_COMPETITOR_GAP_SEC = 90;
const MAX_COMPETITOR_GAP_METERS = 1_200;
const HYSTERESIS_MARGIN = 8;
const DECISIVE_MARGIN = 16;
const GLOBAL_ALERT_COOLDOWN_MS = 25_000;
const SAME_KEY_ALERT_COOLDOWN_MS = 45_000;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function createInitialCompetitorState(): CompetitorTrackerState {
  return {
    riders: {},
    incumbentId: null,
    incumbentSinceTs: 0,
    incumbentThreatLevel: null,
    challengerId: null,
    challengerStreak: 0,
    lastAlertTs: 0,
    lastAlertByKey: {},
  };
}

function formatPositionLabel(gapSec: number): string {
  const abs = Math.abs(gapSec);
  if (abs < 0.8) return 'In Pack';
  return gapSec < 0 ? `${Math.round(abs)}s ahead` : `${Math.round(abs)}s behind`;
}

function isRiderTelemetryValid(r: FsNearbyRider, watchingId: number): boolean {
  if (!r || r.isWatching || r.athleteId === watchingId) return false;
  if (r.isStale === true) return false;
  if (typeof r.freshnessMs === 'number' && r.freshnessMs > MAX_FRESHNESS_MS) return false;
  if (!Number.isFinite(r.gapSec)) return false;
  if (Math.abs(r.gapSec) > MAX_COMPETITOR_GAP_SEC) return false;
  if (typeof r.gapMeters === 'number' && Math.abs(r.gapMeters) > MAX_COMPETITOR_GAP_METERS) {
    return false;
  }
  const hasPower = (r.wkg !== null && r.wkg > 0) || r.powerW > 0;
  const hasSpeed = Number.isFinite(r.speedKmh) && r.speedKmh > 1;
  return hasPower || hasSpeed;
}

function buildReason(opts: {
  isAttacking: boolean;
  closingTrend: CompetitorAssessment['closingTrend'];
  relativeSpeedKmh: number;
  emaWkg: number | null;
  gapSec: number;
}): string {
  const parts: string[] = [];
  if (opts.isAttacking) {
    parts.push('Surging');
  } else if (opts.closingTrend === 'CLOSING') {
    const spdStr = opts.relativeSpeedKmh >= 1 ? ` +${opts.relativeSpeedKmh.toFixed(1)} km/h` : '';
    parts.push(`Closing${spdStr}`);
  } else if (opts.closingTrend === 'PULLING_AWAY' && opts.gapSec < 0) {
    parts.push('Pulling away');
  }

  if (opts.emaWkg !== null && opts.emaWkg > 0) {
    parts.push(`${opts.emaWkg.toFixed(1)} W/kg`);
  }
  parts.push(formatPositionLabel(opts.gapSec));
  return parts.join(' · ');
}

function scoreCandidate(
  r: FsNearbyRider,
  watching: EvaluateCompetitorsInput['watching'],
  prevHist: CompetitorRiderHistory | undefined,
  historical: CompetitorHistoricalProfile | null,
  nowMs: number
): { assessment: CompetitorAssessment; history: CompetitorRiderHistory } {
  const rawWkg = r.wkg !== null && Number.isFinite(r.wkg) && r.wkg > 0 ? r.wkg : null;
  const prevEma = prevHist?.emaWkg ?? null;
  const emaWkg =
    rawWkg !== null
      ? prevEma !== null
        ? Number((prevEma * 0.65 + rawWkg * 0.35).toFixed(2))
        : rawWkg
      : prevEma;

  const dtSec = prevHist ? (nowMs - prevHist.prevTs) / 1000 : 0;
  let closingRateSecPerSec: number | null = prevHist?.lastClosingRate ?? null;
  if (prevHist && dtSec >= 0.8 && dtSec <= 15) {
    const gapDelta = prevHist.prevGapSec - r.gapSec;
    // If behind (gapSec > 0), decreasing gapSec means closing (+).
    // If ahead (gapSec < 0), increasing gapSec toward 0 means watching is closing;
    // decreasing gapSec (more negative) means rival is pulling away.
    const instRate = r.gapSec >= 0 ? gapDelta / dtSec : -gapDelta / dtSec;
    closingRateSecPerSec =
      prevHist.lastClosingRate !== null
        ? Number((prevHist.lastClosingRate * 0.6 + instRate * 0.4).toFixed(2))
        : Number(instRate.toFixed(2));
  }

  const relativeSpeedKmh = Number((r.speedKmh - watching.speedKmh).toFixed(1));
  let closingTrend: CompetitorAssessment['closingTrend'] = 'UNKNOWN';
  if (r.gapSec > 0.8) {
    if ((closingRateSecPerSec !== null && closingRateSecPerSec >= 0.15) || relativeSpeedKmh >= 1.2) {
      closingTrend = 'CLOSING';
    } else if (closingRateSecPerSec !== null && closingRateSecPerSec <= -0.2) {
      closingTrend = 'PULLING_AWAY';
    } else if (prevHist) {
      closingTrend = 'STEADY';
    }
  } else if (r.gapSec < -0.8) {
    if ((closingRateSecPerSec !== null && closingRateSecPerSec >= 0.2) || relativeSpeedKmh >= 1.5) {
      closingTrend = 'PULLING_AWAY';
    } else if (prevHist) {
      closingTrend = 'STEADY';
    }
  } else if (prevHist) {
    closingTrend = 'STEADY';
  }

  const effectiveWkg = emaWkg ?? 0;
  const watchWkg = watching.wkg ?? 0;
  const deltaWkg = effectiveWkg - watchWkg;
  const isAttacking = Boolean(
    rawWkg !== null &&
      r.speedKmh >= 24 &&
      ((prevEma !== null && rawWkg >= 4.0 && rawWkg - prevEma >= 0.65) ||
        (watchWkg > 0 && rawWkg >= 4.2 && rawWkg - watchWkg >= 1.2))
  );

  // 1. Proximity (0..40 pts) — distant riders decay rapidly
  const absGap = Math.abs(r.gapSec);
  const proximityPts = 40 * Math.exp(-absGap / 26);

  // 2. Sustained W/kg + relative power (0..30 pts)
  const effortPts =
    effectiveWkg > 0
      ? clamp((effectiveWkg / 5.2) * 20, 0, 20) + clamp(deltaWkg * 5, -3, 10)
      : clamp((r.speedKmh / 45) * 10, 0, 10);

  // 3. Closing / surge threat (0..22 pts)
  let threatMomentumPts = 0;
  if (r.gapSec > 0 && closingTrend === 'CLOSING') {
    const rateBonus = closingRateSecPerSec !== null ? clamp(closingRateSecPerSec * 12, 0, 14) : 0;
    const spdBonus = clamp(relativeSpeedKmh * 1.8, 0, 8);
    threatMomentumPts = Math.min(18, Math.max(rateBonus, spdBonus) + 4);
  } else if (r.gapSec < 0 && absGap <= 25 && closingTrend === 'PULLING_AWAY') {
    threatMomentumPts = 12;
  }
  if (isAttacking && absGap <= 30) {
    threatMomentumPts = Math.min(22, threatMomentumPts + 8);
  }

  // 4. Tactical position + optional modular historical strength (0..12 pts)
  // Position/Racing Score provide context only when a genuine directional threat exists.
  const behindMovingAway =
    r.gapSec > 1.0 && (closingTrend === 'PULLING_AWAY' || relativeSpeedKmh <= -1.2);
  const farAheadUnreachable =
    r.gapSec < -25 && relativeSpeedKmh >= 0;

  const positionPts =
    behindMovingAway || farAheadUnreachable
      ? 0
      : r.gapSec <= 0 && absGap <= 25
        ? 8
        : absGap <= 12
          ? 6
          : 2;

  const baseDirectionalScore = proximityPts + effortPts + threatMomentumPts + positionPts;
  let historicalPts = 0;
  if (historical && baseDirectionalScore >= 25 && !behindMovingAway && !farAheadUnreachable) {
    if (typeof historical.racingScore === 'number' && historical.racingScore > 0) {
      historicalPts += clamp((historical.racingScore / 800) * 4, 0, 4);
    } else if (typeof historical.zpRank === 'number' && historical.zpRank > 0) {
      historicalPts += clamp(4 - historical.zpRank / 150, 0, 4);
    }
  }

  const rawThreatScore = Math.round(clamp(baseDirectionalScore + historicalPts, 0, 100));
  const threatScore =
    behindMovingAway || farAheadUnreachable ? Math.min(20, rawThreatScore) : rawThreatScore;

  const sampleCount = (prevHist?.sampleCount ?? 0) + 1;
  let confidence: CompetitorConfidence = 'LOW';
  if (rawWkg !== null && sampleCount >= 3 && threatScore >= 45 && historical !== null) {
    confidence = 'HIGH';
  } else if (rawWkg !== null && (sampleCount >= 2 || threatScore >= 32)) {
    confidence = 'MEDIUM';
  }

  const threatLevel: CompetitorThreatLevel =
    threatScore >= 65
      ? 'HIGH'
      : threatScore >= 45
        ? 'MODERATE'
        : threatScore >= 28
          ? 'WATCH'
          : 'LOW';

  const history: CompetitorRiderHistory = {
    athleteId: r.athleteId,
    emaWkg,
    prevGapSec: r.gapSec,
    prevTs: nowMs,
    sampleCount,
    lastClosingRate: closingRateSecPerSec,
  };

  const assessment: CompetitorAssessment = {
    athleteId: r.athleteId,
    fullName: r.fullName,
    pen: r.pen,
    positionLabel: formatPositionLabel(r.gapSec),
    gapSec: r.gapSec,
    gapMeters: typeof r.gapMeters === 'number' ? r.gapMeters : null,
    speedKmh: r.speedKmh,
    relativeSpeedKmh,
    powerW: r.powerW,
    wkg: rawWkg,
    emaWkg,
    closingRateSecPerSec,
    closingTrend,
    isAttacking,
    threatScore,
    threatLevel,
    confidence,
    reason: buildReason({
      isAttacking,
      closingTrend,
      relativeSpeedKmh,
      emaWkg,
      gapSec: r.gapSec,
    }),
    changedSincePrev: false,
    historicalSource: historical?.source ?? null,
    racingScore: historical?.racingScore ?? null,
    zpCategory: historical?.zpCategory ?? null,
  };

  return { assessment, history };
}

function extractEmbeddedHistory(r: FsNearbyRider, nowMs: number): CompetitorHistoricalProfile | null {
  const MAX_HIST_AGE_MS = 30 * 60 * 1000;
  if (typeof r.profileFetchedAtMs === 'number' && nowMs - r.profileFetchedAtMs > MAX_HIST_AGE_MS) {
    return null;
  }
  const hasAny =
    (typeof r.racingScore === 'number' && r.racingScore > 0) ||
    Boolean(r.category && r.category.trim()) ||
    (typeof r.zFtp === 'number' && r.zFtp > 0);
  if (!hasAny) return null;
  return {
    athleteId: r.athleteId,
    source: 'zwift_metrics',
    zpCategory: r.category ?? null,
    racingScore: r.racingScore ?? null,
    zFtp: r.zFtp ?? r.ftp ?? null,
    fetchedAtMs: r.profileFetchedAtMs ?? undefined,
  };
}

export function evaluateStrongestCompetitor(
  input: EvaluateCompetitorsInput
): EvaluateCompetitorsResult {
  const nowMs = input.nowMs ?? Date.now();
  const prevState = input.prevState ?? createInitialCompetitorState();
  const nextRiders: Record<number, CompetitorRiderHistory> = {};

  const scored: CompetitorAssessment[] = [];
  for (const r of input.nearby) {
    if (!isRiderTelemetryValid(r, input.watching.id)) continue;
    const rawHist =
      input.historyProvider?.getProfile(r.athleteId) ??
      input.historicalProfiles?.[r.athleteId] ??
      extractEmbeddedHistory(r, nowMs);
    const historical =
      rawHist && typeof rawHist.fetchedAtMs === 'number' && nowMs - rawHist.fetchedAtMs > 30 * 60 * 1000
        ? null
        : rawHist;
    const { assessment, history } = scoreCandidate(
      r,
      input.watching,
      prevState.riders[r.athleteId],
      historical,
      nowMs
    );
    nextRiders[r.athleteId] = history;
    scored.push(assessment);
  }

  scored.sort((a, b) => b.threatScore - a.threatScore || Math.abs(a.gapSec) - Math.abs(b.gapSec));

  if (scored.length === 0) {
    return {
      strongest: null,
      runnerUp: null,
      confidence: 'UNAVAILABLE',
      statusMessage: 'No fresh rival telemetry in competitive range',
      alert: null,
      nextState: {
        ...prevState,
        riders: nextRiders,
        incumbentId: null,
        incumbentThreatLevel: null,
        challengerId: null,
        challengerStreak: 0,
      },
    };
  }

  const top = scored[0];
  const incumbent =
    prevState.incumbentId !== null
      ? scored.find((s) => s.athleteId === prevState.incumbentId) ?? null
      : null;

  let chosen = top;
  let nextChallengerId: number | null = null;
  let nextChallengerStreak = 0;

  if (incumbent && incumbent.athleteId !== top.athleteId) {
    const margin = top.threatScore - incumbent.threatScore;
    if (margin >= DECISIVE_MARGIN) {
      chosen = top;
    } else if (margin >= HYSTERESIS_MARGIN) {
      const streak = prevState.challengerId === top.athleteId ? prevState.challengerStreak + 1 : 1;
      if (streak >= 2) {
        chosen = top;
      } else {
        chosen = incumbent;
        nextChallengerId = top.athleteId;
        nextChallengerStreak = streak;
      }
    } else {
      chosen = incumbent;
    }
  }

  const runnerUp = scored.find((s) => s.athleteId !== chosen.athleteId) ?? null;
  const changedSincePrev =
    prevState.incumbentId !== null && prevState.incumbentId !== chosen.athleteId;
  const finalStrongest: CompetitorAssessment = { ...chosen, changedSincePrev };

  // Intelligent change alerts (only when watching self & confidence is sufficient)
  const isSelfEligible =
    input.watching.isWatchingSelf === true && input.watching.isSpectating !== true;
  let alert: CompetitorAlertEvent | null = null;
  const nextAlertByKey = { ...prevState.lastAlertByKey };
  let nextLastAlertTs = prevState.lastAlertTs;

  if (isSelfEligible && finalStrongest.confidence !== 'LOW') {
    const canAlertGlobally =
      prevState.lastAlertTs === 0 || nowMs - prevState.lastAlertTs >= GLOBAL_ALERT_COOLDOWN_MS;
    const tryEmit = (candidate: CompetitorAlertEvent) => {
      const lastSame = nextAlertByKey[candidate.dedupKey] ?? 0;
      if (
        canAlertGlobally &&
        (lastSame === 0 || nowMs - lastSame >= SAME_KEY_ALERT_COOLDOWN_MS)
      ) {
        alert = candidate;
        nextAlertByKey[candidate.dedupKey] = nowMs;
        nextLastAlertTs = nowMs;
      }
    };

    if (finalStrongest.isAttacking && finalStrongest.threatLevel !== 'LOW') {
      tryEmit({
        kind: 'ATTACK',
        athleteId: finalStrongest.athleteId,
        riderName: finalStrongest.fullName,
        title: `ATTACK · ${finalStrongest.fullName}`,
        detail: finalStrongest.reason,
        priority: 'HIGH',
        severity: 'warn',
        dedupKey: `comp-attack:${finalStrongest.athleteId}`,
      });
    } else if (
      changedSincePrev &&
      (finalStrongest.threatLevel === 'HIGH' || finalStrongest.threatLevel === 'MODERATE')
    ) {
      tryEmit({
        kind: 'NEW_STRONGEST',
        athleteId: finalStrongest.athleteId,
        riderName: finalStrongest.fullName,
        title: `NEW THREAT · ${finalStrongest.fullName}`,
        detail: finalStrongest.reason,
        priority: finalStrongest.threatLevel === 'HIGH' ? 'HIGH' : 'MEDIUM',
        severity: finalStrongest.threatLevel === 'HIGH' ? 'warn' : 'info',
        dedupKey: `comp-new:${finalStrongest.athleteId}`,
      });
    } else if (
      finalStrongest.gapSec > 0 &&
      finalStrongest.gapSec <= 25 &&
      finalStrongest.closingTrend === 'CLOSING' &&
      (finalStrongest.closingRateSecPerSec ?? 0) >= 0.4
    ) {
      tryEmit({
        kind: 'CLOSING_FAST',
        athleteId: finalStrongest.athleteId,
        riderName: finalStrongest.fullName,
        title: `CLOSING FAST · ${finalStrongest.fullName}`,
        detail: finalStrongest.reason,
        priority: 'HIGH',
        severity: 'warn',
        dedupKey: `comp-closing:${finalStrongest.athleteId}`,
      });
    } else if (
      prevState.incumbentId === finalStrongest.athleteId &&
      prevState.incumbentThreatLevel === 'HIGH' &&
      finalStrongest.threatLevel === 'LOW' &&
      nowMs - prevState.incumbentSinceTs >= 10_000
    ) {
      tryEmit({
        kind: 'THREAT_EASED',
        athleteId: finalStrongest.athleteId,
        riderName: finalStrongest.fullName,
        title: `THREAT EASED · ${finalStrongest.fullName}`,
        detail: finalStrongest.reason,
        priority: 'MEDIUM',
        severity: 'info',
        dedupKey: `comp-eased:${finalStrongest.athleteId}`,
      });
    }
  }

  return {
    strongest: finalStrongest,
    runnerUp,
    confidence: finalStrongest.confidence,
    statusMessage:
      finalStrongest.confidence === 'LOW'
        ? 'Low confidence — limited telemetry'
        : finalStrongest.reason,
    alert,
    nextState: {
      riders: nextRiders,
      incumbentId: finalStrongest.athleteId,
      incumbentSinceTs:
        prevState.incumbentId === finalStrongest.athleteId
          ? prevState.incumbentSinceTs
          : nowMs,
      incumbentThreatLevel: finalStrongest.threatLevel,
      challengerId: nextChallengerId,
      challengerStreak: nextChallengerStreak,
      lastAlertTs: nextLastAlertTs,
      lastAlertByKey: nextAlertByKey,
    },
  };
}

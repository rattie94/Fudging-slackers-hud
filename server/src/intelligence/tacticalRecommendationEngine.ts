import type {
  BreakawaySnapshot,
  IntelEventInput,
  IntelligenceConfidence,
  LadderStandingsContext,
  PenIntelligenceSnapshot,
  PerformanceFadingSnapshot,
  TacticalCategory,
  TacticalEngineConfig,
  TacticalPriority,
  TacticalRecommendation,
  TacticalRecommendationSnapshot,
  ThreatEngineSnapshot,
} from './types.js';

export const DEFAULT_TACTICAL_CONFIG: TacticalEngineConfig = {
  defaultExpiryMs: 45_000,
  dedupCooldownMs: 25_000,
  maxActiveRecommendations: 8,
};

const PRIORITY_RANK: Record<TacticalPriority, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

export class TacticalRecommendationEngine {
  private readonly config: TacticalEngineConfig;
  private readonly activeByKey = new Map<string, TacticalRecommendation>();
  private readonly lastCreatedAtByKey = new Map<string, number>();
  private suppressedDuplicateCount = 0;

  constructor(config: Partial<TacticalEngineConfig> = {}) {
    this.config = { ...DEFAULT_TACTICAL_CONFIG, ...config };
  }

  public reset(): void {
    this.activeByKey.clear();
    this.lastCreatedAtByKey.clear();
    this.suppressedDuplicateCount = 0;
  }

  public evaluate(params: {
    nowMs: number;
    event: IntelEventInput | null;
    pen: PenIntelligenceSnapshot;
    threat: ThreatEngineSnapshot;
    breakaway: BreakawaySnapshot;
    fading: PerformanceFadingSnapshot;
    ladder: LadderStandingsContext;
  }): TacticalRecommendationSnapshot {
    const { nowMs, event, pen, threat, breakaway, fading, ladder } = params;
    const raceFormat = event?.inferredFormat ?? 'unknown';

    // Expire or clear stale active recommendations
    for (const [key, rec] of this.activeByKey.entries()) {
      if (rec.expiresAtMs !== null && nowMs >= rec.expiresAtMs) {
        this.activeByKey.delete(key);
      }
    }

    const candidates: Array<Omit<TacticalRecommendation, 'id' | 'createdAtMs' | 'status' | 'conflictNotice'> & { key: string }> = [];

    // 1. Format-specific tactical recommendations
    if (raceFormat === 'ladder') {
      for (const ctx of ladder.tacticalContexts) {
        const category: TacticalCategory =
          ctx.context === 'DEFEND_POSITION'
            ? 'DEFEND_LADDER_POSITION'
            : ctx.context === 'ATTACK_RIVAL'
              ? 'ATTACK_DIRECT_RIVAL'
              : ctx.context === 'FOLLOW_RIVAL'
                ? 'FOLLOW_ATTACK'
                : ctx.context === 'SAVE_ENERGY'
                  ? 'SAVE_ENERGY'
                  : 'HOLD_POSITION';
        candidates.push({
          key: `ladder:${ctx.context}:${ctx.targetCompetitorId ?? 'general'}`,
          category,
          priority: ctx.context === 'DEFEND_POSITION' || ctx.context === 'FOLLOW_RIVAL' ? 'HIGH' : 'MEDIUM',
          title: ctx.title,
          explanation: ctx.evidence.join(' '),
          evidence: ctx.evidence,
          confidence: ctx.confidence,
          supportingRiderIds: ctx.targetAthleteId ? [ctx.targetAthleteId] : [],
          supportingGroupIds: [],
          expiresAtMs: nowMs + this.config.defaultExpiryMs,
          clearingCondition: 'Gap or ladder standings context changes.',
        });
      }
    } else if (raceFormat === 'ttt') {
      candidates.push({
        key: 'ttt:support',
        category: 'SUPPORT_TEAMMATE',
        priority: 'MEDIUM',
        title: 'Maintain smooth TTT paceline rotations',
        explanation: 'Team Time Trial format active; prioritise even draft and controlled turns.',
        evidence: ['Event format classified as TTT.'],
        confidence: event?.formatConfidence ?? 'MEDIUM',
        supportingRiderIds: [],
        supportingGroupIds: [],
        expiresAtMs: nowMs + this.config.defaultExpiryMs,
        clearingCondition: 'Event ends or format changes.',
      });
    } else if (raceFormat === 'itt') {
      candidates.push({
        key: 'itt:pacing',
        category: 'SAVE_ENERGY',
        priority: 'MEDIUM',
        title: 'Hold steady aero ITT pacing',
        explanation: 'Individual Time Trial format; avoid unnecessary early surges.',
        evidence: ['Event format classified as ITT.'],
        confidence: event?.formatConfidence ?? 'MEDIUM',
        supportingRiderIds: [],
        supportingGroupIds: [],
        expiresAtMs: nowMs + this.config.defaultExpiryMs,
        clearingCondition: 'Event ends or finish reached.',
      });
    } else if (raceFormat === 'chase') {
      if (breakaway.chaseGroup) {
        candidates.push({
          key: 'chase:organise',
          category: 'ORGANISE_CHASE',
          priority: 'HIGH',
          title: 'Coordinate chase group rotation',
          explanation: `Chase group (${breakaway.chaseGroup.riders} riders) tracking ${breakaway.gapSec ?? 0}s gap.`,
          evidence: breakaway.supportingObservations,
          confidence: breakaway.confidence,
          supportingRiderIds: [],
          supportingGroupIds: [breakaway.chaseGroup.id],
          expiresAtMs: nowMs + this.config.defaultExpiryMs,
          clearingCondition: 'Breakaway caught or race ends.',
        });
      }
    } else if (raceFormat === 'group_social') {
      candidates.push({
        key: 'social:hold',
        category: 'HOLD_POSITION',
        priority: 'LOW',
        title: 'Stay comfortably in the group draft',
        explanation: 'Group/social ride active; conserve energy in the main bunch.',
        evidence: ['Event format classified as group/social ride.'],
        confidence: event?.formatConfidence ?? 'MEDIUM',
        supportingRiderIds: [],
        supportingGroupIds: [],
        expiresAtMs: nowMs + this.config.defaultExpiryMs,
        clearingCondition: 'Event ends.',
      });
    }

    // 2. Breakaway recommendations (scratch/crit, points, elimination, chase, hill_climb, ladder)
    if (breakaway.state === 'ATTACK_DETECTED' || breakaway.state === 'BREAKAWAY_FORMING') {
      const attackerIds = breakaway.detectedAttackers.map((r) => r.athleteId);
      candidates.push({
        key: `breakaway:${breakaway.state}`,
        category: 'FOLLOW_ATTACK',
        priority: 'CRITICAL',
        title: breakaway.state === 'ATTACK_DETECTED' ? 'Attack detected off the front' : 'Breakaway forming ahead',
        explanation: breakaway.supportingObservations.join(' '),
        evidence: breakaway.supportingObservations,
        confidence: breakaway.confidence,
        supportingRiderIds: attackerIds,
        supportingGroupIds: breakaway.chaseGroup ? [breakaway.chaseGroup.id] : [],
        expiresAtMs: nowMs + this.config.defaultExpiryMs,
        clearingCondition: 'Breakaway caught or gap stabilises.',
      });
    } else if (breakaway.state === 'BREAKAWAY_ESTABLISHED') {
      candidates.push({
        key: 'breakaway:established',
        category: 'CLOSE_GAP',
        priority: 'HIGH',
        title: `Established breakaway at ${breakaway.gapSec ?? 0}s`,
        explanation: breakaway.supportingObservations.join(' '),
        evidence: breakaway.supportingObservations,
        confidence: breakaway.confidence,
        supportingRiderIds: breakaway.breakawayRiders.map((r) => r.athleteId),
        supportingGroupIds: breakaway.chaseGroup ? [breakaway.chaseGroup.id] : [],
        expiresAtMs: nowMs + this.config.defaultExpiryMs,
        clearingCondition: 'Breakaway caught.',
      });
    }

    // 3. High/Critical Threat Rider Watch
    for (const t of threat.assessments) {
      if (t.band === 'CRITICAL' || t.band === 'HIGH') {
        candidates.push({
          key: `threat:${t.athleteId}:${t.band}`,
          category: 'WATCH_RIDER',
          priority: t.band === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
          title: `Watch ${t.displayName} (${t.band} threat, ${t.score}/100)`,
          explanation: t.reason,
          evidence: t.supportingEvidence.length > 0 ? t.supportingEvidence : [t.reason],
          confidence: t.confidence,
          supportingRiderIds: [t.athleteId],
          supportingGroupIds: [],
          expiresAtMs: nowMs + this.config.defaultExpiryMs,
          clearingCondition: 'Rider threat drops below HIGH or rider leaves telemetry range.',
        });
      }
    }

    // 4. Late-race sprint preparation (scratch/crit, points_sprint)
    if (
      (raceFormat === 'scratch_crit' || raceFormat === 'points_sprint') &&
      event?.remainingKm !== null &&
      event?.remainingKm !== undefined &&
      event.remainingKm <= 1.5
    ) {
      candidates.push({
        key: 'sprint:prepare',
        category: 'PREPARE_SPRINT',
        priority: 'HIGH',
        title: `Prepare for finish sprint (${event.remainingKm.toFixed(1)} km left)`,
        explanation: 'Move toward the front third of the pack and conserve final match.',
        evidence: [`${event.remainingKm.toFixed(1)} km remaining in ${raceFormat} event.`],
        confidence: 'HIGH',
        supportingRiderIds: [],
        supportingGroupIds: [],
        expiresAtMs: nowMs + 30_000,
        clearingCondition: 'Event finishes.',
      });
    }

    // 5. Watched-rider performance fading -> SAVE_ENERGY
    const watched = pen.riders.find((r) => r.isWatching);
    if (watched) {
      const watchedFade = fading.assessments.find((a) => a.athleteId === watched.athleteId);
      if (
        watchedFade &&
        (watchedFade.label === 'POSSIBLE_PERFORMANCE_FADING' || watchedFade.label === 'PERFORMANCE_FADING')
      ) {
        candidates.push({
          key: `fade:save:${watched.athleteId}`,
          category: 'SAVE_ENERGY',
          priority: 'MEDIUM',
          title: 'Conserve energy in draft',
          explanation: 'Observed output has declined relative to earlier session baseline; prioritise shelter.',
          evidence: watchedFade.observedEvidence,
          confidence: watchedFade.confidence,
          supportingRiderIds: [watched.athleteId],
          supportingGroupIds: [],
          expiresAtMs: nowMs + this.config.defaultExpiryMs,
          clearingCondition: 'Output recovers to baseline or race finishes.',
        });
      }
    }

    // Deduplicate and merge into active map
    const currentCandidateKeys = new Set(candidates.map((c) => c.key));
    for (const [existingKey, existingRec] of this.activeByKey.entries()) {
      if (!currentCandidateKeys.has(existingKey)) {
        existingRec.status = 'CLEARED';
        this.activeByKey.delete(existingKey);
      }
    }

    for (const c of candidates) {
      const lastCreated = this.lastCreatedAtByKey.get(c.key);
      if (this.activeByKey.has(c.key)) {
        // Already active; suppress duplicate re-emission within cooldown
        this.suppressedDuplicateCount += 1;
        continue;
      }
      if (lastCreated !== undefined && nowMs - lastCreated < this.config.dedupCooldownMs) {
        this.suppressedDuplicateCount += 1;
        continue;
      }
      this.lastCreatedAtByKey.set(c.key, nowMs);
      this.activeByKey.set(c.key, {
        id: `rec:${c.key}:${nowMs}`,
        category: c.category,
        priority: c.priority,
        title: c.title,
        explanation: c.explanation,
        evidence: c.evidence,
        confidence: c.confidence,
        supportingRiderIds: c.supportingRiderIds,
        supportingGroupIds: c.supportingGroupIds,
        createdAtMs: nowMs,
        expiresAtMs: c.expiresAtMs,
        clearingCondition: c.clearingCondition,
        status: 'ACTIVE',
        conflictNotice: null,
      });
    }

    // Detect contradictory recommendations (e.g. SAVE_ENERGY vs FOLLOW_ATTACK / CLOSE_GAP / ATTACK_DIRECT_RIVAL)
    const activeList = Array.from(this.activeByKey.values());
    const hasSaveEnergy = activeList.some((r) => r.category === 'SAVE_ENERGY');
    const aggressiveCats = new Set<TacticalCategory>(['FOLLOW_ATTACK', 'CLOSE_GAP', 'ATTACK_DIRECT_RIVAL']);
    const hasAggressive = activeList.some((r) => aggressiveCats.has(r.category));

    let activeConflictCount = 0;
    if (hasSaveEnergy && hasAggressive) {
      activeConflictCount = 1;
      for (const r of activeList) {
        if (r.category === 'SAVE_ENERGY' || aggressiveCats.has(r.category)) {
          r.conflictNotice =
            'Trade-off detected: conserving energy conflicts with bridging/attacking; follow the higher-priority tactical call.';
        }
      }
    }

    activeList.sort((a, b) => {
      const pa = PRIORITY_RANK[a.priority];
      const pb = PRIORITY_RANK[b.priority];
      if (pa !== pb) return pa - pb;
      return b.createdAtMs - a.createdAtMs;
    });

    const recommendations = activeList.slice(0, this.config.maxActiveRecommendations);
    const overallConfidence: IntelligenceConfidence =
      recommendations.length > 0 ? recommendations[0].confidence : 'LOW';
    void overallConfidence;

    return {
      timestampMs: nowMs,
      raceFormat,
      recommendations,
      suppressedDuplicateCount: this.suppressedDuplicateCount,
      activeConflictCount,
    };
  }
}

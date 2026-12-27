import { BreakawayEngine } from './breakawayEngine.js';
import { LadderIntelligenceEngine } from './ladderIntelligenceEngine.js';
import { PenIntelligenceEngine } from './penIntelligenceEngine.js';
import { PerformanceFadingEngine } from './performanceFadingEngine.js';
import { TacticalRecommendationEngine } from './tacticalRecommendationEngine.js';
import { ThreatEngine } from './threatEngine.js';
import type {
  BreakawayEngineConfig,
  FollowedRiderIntelligence,
  IntelEventInput,
  IntelGroupInput,
  IntelNearbyRiderInput,
  IntelPenEntrantsInput,
  IntelWatchingRiderInput,
  LadderStandingsInput,
  PenIntelligenceConfig,
  PerformanceFadingConfig,
  TacticalEngineConfig,
  ThreatEngineConfig,
  UniversalRaceIntelligenceOutput,
} from './types.js';

export interface UniversalOrchestratorConfig {
  staleThresholdMs?: number;
  pen?: Partial<PenIntelligenceConfig>;
  threat?: Partial<ThreatEngineConfig>;
  breakaway?: Partial<BreakawayEngineConfig>;
  fading?: Partial<PerformanceFadingConfig>;
  tactical?: Partial<TacticalEngineConfig>;
}

export class UniversalRaceIntelligenceOrchestrator {
  public readonly penEngine: PenIntelligenceEngine;
  public readonly threatEngine: ThreatEngine;
  public readonly breakawayEngine: BreakawayEngine;
  public readonly fadingEngine: PerformanceFadingEngine;
  public readonly ladderEngine: LadderIntelligenceEngine;
  public readonly tacticalEngine: TacticalRecommendationEngine;
  private readonly staleThresholdMs: number;
  private lastEventId: number | null = null;
  private lastPen: string | null = null;

  constructor(config: UniversalOrchestratorConfig = {}) {
    this.staleThresholdMs = config.staleThresholdMs ?? 10_000;
    this.penEngine = new PenIntelligenceEngine(config.pen);
    this.threatEngine = new ThreatEngine(config.threat);
    this.breakawayEngine = new BreakawayEngine(config.breakaway);
    this.fadingEngine = new PerformanceFadingEngine(config.fading);
    this.ladderEngine = new LadderIntelligenceEngine();
    this.tacticalEngine = new TacticalRecommendationEngine(config.tactical);
  }

  public setLadderStandings(standings: LadderStandingsInput | null): void {
    this.ladderEngine.setStandings(standings);
  }

  public reset(): void {
    this.penEngine.reset();
    this.threatEngine.reset();
    this.breakawayEngine.reset();
    this.tacticalEngine.reset();
    this.ladderEngine.reset();
    this.lastEventId = null;
    this.lastPen = null;
  }

  public update(params: {
    nowMs: number;
    telemetryTimestampMs: number | null;
    event: IntelEventInput | null;
    penEntrants: IntelPenEntrantsInput | null;
    nearby: IntelNearbyRiderInput[];
    groups: IntelGroupInput[];
    watching?: IntelWatchingRiderInput | null;
    followedRiderId?: number | null;
    watchlistIds?: number[];
  }): UniversalRaceIntelligenceOutput {
    const {
      nowMs,
      telemetryTimestampMs,
      event,
      penEntrants,
      nearby,
      groups,
      watching = null,
      followedRiderId = null,
      watchlistIds = [],
    } = params;
    const eventId = event?.eventId ?? penEntrants?.eventId ?? null;
    const pen = event?.selectedPen ?? penEntrants?.pen ?? null;

    if (
      eventId !== this.lastEventId ||
      (pen && this.lastPen && pen.toUpperCase() !== this.lastPen.toUpperCase())
    ) {
      this.penEngine.reset();
      this.threatEngine.reset();
      this.breakawayEngine.reset();
      this.tacticalEngine.reset();
      this.lastEventId = eventId;
      this.lastPen = pen;
    } else if (pen && !this.lastPen) {
      this.lastPen = pen;
    }

    const penIntelligence = this.penEngine.update({
      nowMs,
      telemetryTimestampMs,
      penEntrants,
      nearby,
      groups,
      watching,
    });

    const getSamples = (athleteId: number) => this.penEngine.getRiderSamples(athleteId);

    const threatIntelligence = this.threatEngine.evaluate({
      nowMs,
      penSnapshot: penIntelligence,
      getSamples,
      event,
      followedRiderId,
    });

    const breakawayIntelligence = this.breakawayEngine.update({
      nowMs,
      telemetryTimestampMs,
      penSnapshot: penIntelligence,
      groups,
      event,
    });

    const performanceFading = this.fadingEngine.evaluate({
      nowMs,
      penSnapshot: penIntelligence,
      getSamples,
    });

    const ladderStandings = this.ladderEngine.evaluate({
      nowMs,
      penSnapshot: penIntelligence,
    });

    const tacticalRecommendations = this.tacticalEngine.evaluate({
      nowMs,
      event,
      pen: penIntelligence,
      threat: threatIntelligence,
      breakaway: breakawayIntelligence,
      fading: performanceFading,
      ladder: ladderStandings,
    });

    const telemetryFreshnessMs =
      telemetryTimestampMs !== null && Number.isFinite(telemetryTimestampMs)
        ? Math.max(0, nowMs - telemetryTimestampMs)
        : null;
    const isTelemetryStale =
      telemetryFreshnessMs === null || telemetryFreshnessMs > this.staleThresholdMs;

    const warnings = [
      ...penIntelligence.warnings,
      ...ladderStandings.warnings,
    ];
    if (isTelemetryStale) {
      warnings.push('Live telemetry is disconnected or stale.');
    }

    const riderMap = new Map(penIntelligence.riders.map((r) => [r.athleteId, r]));
    const threatMap = new Map(threatIntelligence.assessments.map((t) => [t.athleteId, t]));
    const fadingMap = new Map(performanceFading.assessments.map((f) => [f.athleteId, f]));

    const cleanWatchlist = Array.from(
      new Set(watchlistIds.filter((id) => Number.isInteger(id) && id > 0))
    ).slice(0, 50);

    let followedRiderSection: FollowedRiderIntelligence['rider'] = null;
    let followedThreat = null;
    let followedTrend = null;
    let breakawayContext: string | null = null;
    let tacticalContext: string | null = null;
    let limitationReason: string | null = null;

    if (followedRiderId !== null && Number.isInteger(followedRiderId) && followedRiderId > 0) {
      const target = riderMap.get(followedRiderId) ?? null;
      const inNearby = nearby.some((r) => r.athleteId === followedRiderId);
      const isDirectStreamSource = Boolean(!inNearby && watching && watching.id === followedRiderId);
      const inUserPen = Boolean(
        target?.pen && pen && target.pen.toUpperCase() === pen.toUpperCase()
      );

      if (target) {
        followedRiderSection = {
          athleteId: target.athleteId,
          displayName: target.displayName,
          eventId: target.eventId,
          subgroupId: target.subgroupId,
          pen: target.pen,
          inUserPen,
          isDirectStreamSource,
          availabilityStatus: target.availabilityStatus,
          telemetryTimestampMs: target.telemetryTimestampMs,
          freshnessMs: target.freshnessMs,
          isStale: target.isStale,
          powerW: target.observedPowerW,
          wkg: target.observedWkg,
          speedKmh: target.observedSpeedKmh,
          heartrate: target.observedHeartrate,
          gapSec: target.gapSec,
          distanceKm: target.distanceKm,
          groupId: target.groupId,
          groupLabel: target.groupLabel,
          observedPeak5sPowerW: target.observedPeak5sPowerW,
          observedSustainedPowerW: target.observedSustainedPowerW,
          sampleCount: target.sampleCount,
          observationSpanSec: target.observationSpanSec,
        };
        followedThreat = threatMap.get(followedRiderId) ?? null;
        followedTrend = fadingMap.get(followedRiderId) ?? null;

        if (target.availabilityStatus === 'UNAVAILABLE' || target.isStale) {
          limitationReason =
            'Followed rider is outside the nearby telemetry bubble and is not currently watched in Zwift (Fan View / host watch mode). No other rider telemetry is substituted.';
        } else if (isDirectStreamSource) {
          limitationReason =
            'Sourced from Zwift watched/Direct Stream telemetry; pack-wide nearby context may be limited to the watched rider’s bubble.';
        }

        const inBreak = breakawayIntelligence.breakawayRiders.some((r) => r.athleteId === followedRiderId);
        const isAttacker = breakawayIntelligence.detectedAttackers.some((r) => r.athleteId === followedRiderId);
        if (inBreak) breakawayContext = `In active breakaway (${breakawayIntelligence.state}).`;
        else if (isAttacker) breakawayContext = `Currently attacking (${breakawayIntelligence.state}).`;
        else breakawayContext = `Breakaway state: ${breakawayIntelligence.state}.`;

        const relatedRec = tacticalRecommendations.recommendations.find((rec) =>
          rec.supportingRiderIds.includes(followedRiderId)
        );
        tacticalContext = relatedRec ? relatedRec.title : null;
      } else {
        limitationReason =
          'Followed rider is not in the registered pen list, nearby bubble, or active Zwift watched/DS stream. Live telemetry is unavailable.';
      }
    }

    const watchlistSummaries = cleanWatchlist.map((id) => {
      const r = riderMap.get(id);
      const th = threatMap.get(id);
      return {
        athleteId: id,
        displayName: r?.displayName ?? `Rider #${id}`,
        pen: r?.pen ?? null,
        availabilityStatus: r?.availabilityStatus ?? 'UNAVAILABLE',
        powerW: r?.observedPowerW ?? null,
        wkg: r?.observedWkg ?? null,
        gapSec: r?.gapSec ?? null,
        freshnessMs: r?.freshnessMs ?? null,
        threatScore: th?.score ?? null,
        threatBand: th?.band ?? null,
      };
    });

    const followedRider: FollowedRiderIntelligence = {
      primaryRiderId: followedRiderId,
      watchlistIds: cleanWatchlist,
      rider: followedRiderSection,
      threat: followedThreat,
      performanceTrend: followedTrend,
      breakawayContext,
      tacticalContext,
      limitationReason,
      watchlistSummaries,
    };

    return {
      timestampMs: nowMs,
      eventId,
      pen,
      raceFormat: event?.inferredFormat ?? 'unknown',
      penIntelligence,
      threatIntelligence,
      breakawayIntelligence,
      performanceFading,
      ladderStandings,
      tacticalRecommendations,
      followedRider,
      health: {
        timestampMs: nowMs,
        telemetryConnected: telemetryTimestampMs !== null && !isTelemetryStale,
        telemetryFreshnessMs,
        isTelemetryStale,
        penDataComplete: penIntelligence.isComplete,
        ladderDataAvailable: ladderStandings.available,
        warnings,
      },
    };
  }
}

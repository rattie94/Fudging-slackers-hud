// Shared Universal Race Intelligence contracts (Phase 6F.3).
// Pure serialisable types — no host handles, tokens, or SQLite references.

export type IntelligenceConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNAVAILABLE';

export type PenRiderAvailabilityStatus =
  | 'REGISTERED'
  | 'VISIBLE'
  | 'TRACKED'
  | 'UNAVAILABLE';

export type ThreatBand = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';

export type BreakawayState =
  | 'NO_ATTACK'
  | 'ATTACK_DETECTED'
  | 'BREAKAWAY_FORMING'
  | 'BREAKAWAY_ESTABLISHED'
  | 'CHASE_FORMING'
  | 'CHASE_CAUGHT'
  | 'BREAKAWAY_CAUGHT'
  | 'UNKNOWN';

export type PerformanceTrendLabel =
  | 'NO_CLEAR_DECLINE'
  | 'POSSIBLE_PERFORMANCE_FADING'
  | 'PERFORMANCE_FADING'
  | 'INSUFFICIENT_DATA';

export type LadderDataSource =
  | 'IMPORTED'
  | 'USER_PROVIDED'
  | 'CALCULATED'
  | 'UNAVAILABLE';

export type LadderTacticalContext =
  | 'DEFEND_POSITION'
  | 'FOLLOW_RIVAL'
  | 'ATTACK_RIVAL'
  | 'MOVE_UP'
  | 'HOLD_POSITION'
  | 'SAVE_ENERGY';

export type TacticalCategory =
  | 'WATCH_RIDER'
  | 'FOLLOW_ATTACK'
  | 'CLOSE_GAP'
  | 'PROTECT_POSITION'
  | 'SAVE_ENERGY'
  | 'PREPARE_SPRINT'
  | 'SUPPORT_TEAMMATE'
  | 'ORGANISE_CHASE'
  | 'DEFEND_LADDER_POSITION'
  | 'ATTACK_DIRECT_RIVAL'
  | 'HOLD_POSITION';

export type TacticalPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type TacticalStatus = 'ACTIVE' | 'EXPIRED' | 'CLEARED';

export interface ThreatThresholds {
  moderateMin: number;
  highMin: number;
  criticalMin: number;
}

export const DEFAULT_THREAT_THRESHOLDS: ThreatThresholds = {
  moderateMin: 35,
  highMin: 60,
  criticalMin: 80,
};

export interface PenIntelligenceConfig {
  staleThresholdMs: number;
  trackedMinSamples: number;
  maxHistoryPerRider: number;
}

export interface ThreatEngineConfig {
  thresholds: ThreatThresholds;
  staleThresholdMs: number;
  surgeWindowMs: number;
  alertCooldownMs: number;
}

export interface BreakawayEngineConfig {
  staleThresholdMs: number;
  spikeWindowMs: number;
  formingDurationMs: number;
  establishedDurationMs: number;
  minAttackDeltaWkg: number;
  minBreakGapSec: number;
}

export interface PerformanceFadingConfig {
  minObservationWindowSec: number;
  staleThresholdMs: number;
  possibleFadePct: number;
  confirmedFadePct: number;
}

export interface TacticalEngineConfig {
  defaultExpiryMs: number;
  dedupCooldownMs: number;
  maxActiveRecommendations: number;
}

// ---------------------------------------------------------------------------
// Input contracts (derived from Phase 6F.1 Sanitised Host Capabilities)
// ---------------------------------------------------------------------------

export interface IntelPenEntrantInput {
  athleteId: number;
  fullName: string;
  eventId: number;
  subgroupId: number | null;
  pen: string | null;
  weightKg: number | null;
}

export interface IntelPenEntrantsInput {
  eventId: number | null;
  subgroupId: number | null;
  pen: string | null;
  retrievalStatus: 'ready' | 'partial' | 'unavailable' | 'no_event';
  isComplete: boolean;
  truncated: boolean;
  totalKnownEntrants: number;
  expectedEntrantCount: number | null;
  fetchedAtMs: number | null;
  entrants: IntelPenEntrantInput[];
}

export interface IntelNearbyRiderInput {
  athleteId: number;
  fullName: string;
  pen: string;
  gapSec: number;
  speedKmh: number;
  powerW: number;
  wkg: number | null;
  heartrate: number;
  distanceKm: number;
  isWatching: boolean;
}

export interface IntelWatchingRiderInput {
  id: number;
  fullName: string;
  weightKg: number | null;
  pen: string;
  powerW: number;
  wkg: number | null;
  speedKmh: number;
  heartrate: number;
  distanceKm: number;
}

export interface IntelGroupInput {
  id: string;
  label: string;
  pen: string;
  gapSec: number;
  intervalSec: number;
  riders: number;
  avgWkg: number | null;
  speedKmh: number;
  isWatchingGroup: boolean;
}

export interface IntelEventInput {
  eventId: number;
  name: string;
  rawEventType: string;
  inferredFormat:
    | 'ttt'
    | 'itt'
    | 'chase'
    | 'scratch_crit'
    | 'points_sprint'
    | 'elimination'
    | 'hill_climb'
    | 'group_social'
    | 'ladder'
    | 'unknown';
  formatConfidence: 'HIGH' | 'MEDIUM' | 'LOW';
  selectedPen: string | null;
  routeName: string | null;
  totalKm: number | null;
  remainingKm?: number | null;
}

export interface IntelRaceHistorySessionInput {
  id: string;
  avgPowerW: number | null;
  normalizedPowerW: number | null;
  peak5sW: number | null;
  peak1mW: number | null;
  peak5mW: number | null;
  peak20mW: number | null;
  avgWkg: number | null;
}

// ---------------------------------------------------------------------------
// 1. Pen Intelligence Snapshot
// ---------------------------------------------------------------------------

export interface PenRiderRecord {
  athleteId: number;
  displayName: string;
  eventId: number | null;
  subgroupId: number | null;
  pen: string | null;
  registered: boolean;
  availabilityStatus: PenRiderAvailabilityStatus;
  telemetryTimestampMs: number | null;
  freshnessMs: number | null;
  isStale: boolean;
  weightKg: number | null;
  observedPowerW: number | null;
  observedWkg: number | null;
  observedSpeedKmh: number | null;
  observedHeartrate: number | null;
  distanceKm: number | null;
  gapSec: number | null;
  groupId: string | null;
  groupLabel: string | null;
  observedBaselinePowerW: number | null;
  observedBaselineWkg: number | null;
  observedPeak5sPowerW: number | null;
  observedSustainedPowerW: number | null;
  sampleCount: number;
  observationSpanSec: number;
  isWatching: boolean;
}

export interface PenIntelligenceSnapshot {
  timestampMs: number;
  eventId: number | null;
  subgroupId: number | null;
  pen: string | null;
  retrievalStatus: 'ready' | 'partial' | 'unavailable' | 'no_event';
  isComplete: boolean;
  truncated: boolean;
  totalKnownEntrants: number;
  expectedEntrantCount: number | null;
  countsByStatus: {
    REGISTERED: number;
    VISIBLE: number;
    TRACKED: number;
    UNAVAILABLE: number;
  };
  duplicateEntrantsDropped: number;
  riders: PenRiderRecord[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// 2. Threat Engine
// ---------------------------------------------------------------------------

export interface RiderThreatAssessment {
  athleteId: number;
  displayName: string;
  score: number | null; // 0-100 when available; null when UNAVAILABLE
  band: ThreatBand | null;
  confidence: IntelligenceConfidence;
  supportingEvidence: string[];
  dataFreshnessMs: number | null;
  calculatedAtMs: number;
  reason: string;
  missingDataWarnings: string[];
  observedVsProjectedNote: string;
  surgeCountRecent: number;
  bandChanged: boolean;
}

export interface ThreatEngineSnapshot {
  timestampMs: number;
  thresholds: ThreatThresholds;
  assessedCount: number;
  unavailableCount: number;
  assessments: RiderThreatAssessment[];
  bandTransitions: Array<{
    athleteId: number;
    displayName: string;
    previousBand: ThreatBand | null;
    newBand: ThreatBand;
    score: number;
    timestampMs: number;
  }>;
}

// ---------------------------------------------------------------------------
// 3. Breakaway Engine
// ---------------------------------------------------------------------------

export interface BreakawayRiderSummary {
  athleteId: number;
  displayName: string;
  gapSec: number;
  powerW: number;
  wkg: number | null;
  speedKmh: number;
}

export interface BreakawaySnapshot {
  timestampMs: number;
  state: BreakawayState;
  detectedAttackers: BreakawayRiderSummary[];
  breakawayRiders: BreakawayRiderSummary[];
  chaseGroup: {
    id: string;
    label: string;
    riders: number;
    gapSec: number;
    speedKmh: number;
    avgWkg: number | null;
  } | null;
  gapSec: number | null;
  gapTrendSecPerMin: number | null; // positive = growing, negative = closing
  durationSec: number;
  confidence: IntelligenceConfidence;
  supportingObservations: string[];
  lastUpdateMs: number;
  estimatedCatchSec: number | null;
  catchEstimateReason: string | null;
}

// ---------------------------------------------------------------------------
// 4. Performance Fading Engine
// ---------------------------------------------------------------------------

export interface RiderPerformanceFadingAssessment {
  athleteId: number;
  displayName: string;
  label: PerformanceTrendLabel;
  confidence: IntelligenceConfidence;
  observationWindowSec: number;
  requiredMinWindowSec: number;
  observedEvidence: string[];
  limitations: string[];
  baselinePowerW: number | null;
  recentPowerW: number | null;
  powerDeltaPct: number | null;
  baselineWkg: number | null;
  recentWkg: number | null;
  gapChangeSec: number | null;
  calculatedAtMs: number;
}

export interface PerformanceFadingSnapshot {
  timestampMs: number;
  minObservationWindowSec: number;
  assessments: RiderPerformanceFadingAssessment[];
}

// ---------------------------------------------------------------------------
// 5. Ladder Intelligence Engine
// ---------------------------------------------------------------------------

export interface LadderStandingsEntry {
  rank: number;
  competitorId: string;
  competitorName: string;
  athleteId?: number | null;
  points: number;
  wins: number;
  losses: number;
  isUserOrTeam?: boolean;
  isDirectRival?: boolean;
}

export interface LadderPreviousResult {
  round: number;
  opponentName: string;
  outcome: 'WIN' | 'LOSS' | 'DRAW';
  pointsDelta: number;
}

export interface LadderStandingsInput {
  competitionName: string;
  division: string;
  season: string;
  round: number;
  source: 'IMPORTED' | 'USER_PROVIDED';
  promotionCutoffRank: number | null;
  relegationCutoffRank: number | null;
  entries: LadderStandingsEntry[];
  directRivalIds?: string[];
  previousResults?: LadderPreviousResult[];
}

export interface LadderTacticalAdvice {
  context: LadderTacticalContext;
  title: string;
  evidence: string[];
  confidence: IntelligenceConfidence;
  targetCompetitorId: string | null;
  targetAthleteId: number | null;
}

export interface LadderStandingsContext {
  timestampMs: number;
  available: boolean;
  standingsSource: LadderDataSource;
  projectionSource: 'CALCULATED' | 'UNAVAILABLE';
  competitionName: string | null;
  division: string | null;
  season: string | null;
  round: number | null;
  currentRank: number | null;
  currentPoints: number | null;
  wins: number | null;
  losses: number | null;
  promotionCutoffRank: number | null;
  relegationCutoffRank: number | null;
  pointsToPromotion: number | null;
  pointsAboveRelegation: number | null;
  previousResults: LadderPreviousResult[];
  directRivals: Array<
    LadderStandingsEntry & {
      liveStatus: PenRiderAvailabilityStatus | 'NOT_IN_PEN';
      liveGapSec: number | null;
    }
  >;
  adjacentCompetitors: LadderStandingsEntry[];
  projectedRankDelta: number | null;
  projectedPointsDelta: number | null;
  projectionBasis: string | null;
  tacticalContexts: LadderTacticalAdvice[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// 6. Tactical Recommendation Engine
// ---------------------------------------------------------------------------

export interface TacticalRecommendation {
  id: string;
  category: TacticalCategory;
  priority: TacticalPriority;
  title: string;
  explanation: string;
  evidence: string[];
  confidence: IntelligenceConfidence;
  supportingRiderIds: number[];
  supportingGroupIds: string[];
  createdAtMs: number;
  expiresAtMs: number | null;
  clearingCondition: string;
  status: TacticalStatus;
  conflictNotice: string | null;
}

export interface TacticalRecommendationSnapshot {
  timestampMs: number;
  raceFormat: IntelEventInput['inferredFormat'];
  recommendations: TacticalRecommendation[];
  suppressedDuplicateCount: number;
  activeConflictCount: number;
}

// ---------------------------------------------------------------------------
// 7. Unified Shared Intelligence Output
// ---------------------------------------------------------------------------

export interface UniversalRaceIntelligenceHealth {
  timestampMs: number;
  telemetryConnected: boolean;
  telemetryFreshnessMs: number | null;
  isTelemetryStale: boolean;
  penDataComplete: boolean;
  ladderDataAvailable: boolean;
  warnings: string[];
}

export interface FollowedRiderSummaryItem {
  athleteId: number;
  displayName: string;
  pen: string | null;
  availabilityStatus: PenRiderAvailabilityStatus;
  powerW: number | null;
  wkg: number | null;
  gapSec: number | null;
  freshnessMs: number | null;
  threatScore: number | null;
  threatBand: ThreatBand | null;
}

export interface FollowedRiderIntelligence {
  primaryRiderId: number | null;
  watchlistIds: number[];
  rider: {
    athleteId: number;
    displayName: string;
    eventId: number | null;
    subgroupId: number | null;
    pen: string | null;
    inUserPen: boolean;
    isDirectStreamSource: boolean;
    availabilityStatus: PenRiderAvailabilityStatus;
    telemetryTimestampMs: number | null;
    freshnessMs: number | null;
    isStale: boolean;
    powerW: number | null;
    wkg: number | null;
    speedKmh: number | null;
    heartrate: number | null;
    gapSec: number | null;
    distanceKm: number | null;
    groupId: string | null;
    groupLabel: string | null;
    observedPeak5sPowerW: number | null;
    observedSustainedPowerW: number | null;
    sampleCount: number;
    observationSpanSec: number;
  } | null;
  threat: RiderThreatAssessment | null;
  performanceTrend: RiderPerformanceFadingAssessment | null;
  breakawayContext: string | null;
  tacticalContext: string | null;
  limitationReason: string | null;
  watchlistSummaries: FollowedRiderSummaryItem[];
}

export interface UniversalRaceIntelligenceOutput {
  timestampMs: number;
  eventId: number | null;
  pen: string | null;
  raceFormat: IntelEventInput['inferredFormat'];
  penIntelligence: PenIntelligenceSnapshot;
  threatIntelligence: ThreatEngineSnapshot;
  breakawayIntelligence: BreakawaySnapshot;
  performanceFading: PerformanceFadingSnapshot;
  ladderStandings: LadderStandingsContext;
  tacticalRecommendations: TacticalRecommendationSnapshot;
  followedRider: FollowedRiderIntelligence;
  health: UniversalRaceIntelligenceHealth;
}

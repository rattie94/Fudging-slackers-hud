export type TelemetrySource = 'simulator' | 'zwift' | 'fs-bridge' | 'manual';

export interface FsAthlete {
  id: number;
  firstName: string;
  lastName: string;
  fullName: string;
  weightKg: number | null;
  ftp: number | null;
  pen: string;
  isWatchingSelf?: boolean | null;
  isSpectating?: boolean | null;
  isPacePartner?: boolean | null;
  identityResolution?: 'self' | 'spectating_rider' | 'pace_partner' | 'unresolved';
  state: {
    power: number;
    speed: number; // km/h
    heartrate: number;
    cadence: number;
    draft: number;
    distanceKm: number;
    elapsedSec: number;
    grade: number;
    eventSubgroupId?: number;
  };
  stats: {
    powerAvg: number;
    powerMax: number;
    speedAvg: number;
  };
}

export interface FsGroup {
  id: string;
  label: string;
  pen: string;
  size: number;
  speedKmh: number;
  powerW: number;
  wkg: number | null;
  gapSec: number; // gap behind race leader (0 for leader)
  intervalSec: number; // gap behind group immediately ahead
  distanceRemainingKm: number;
  watching: boolean;
}

export type ZwiftPowerUpType =
  | 'aero'
  | 'feather'
  | 'draft'
  | 'anvil'
  | 'ghost'
  | 'steamroller'
  | 'burrito';

export interface ActivePowerUpInfo {
  id: ZwiftPowerUpType;
  remainingSec: number;
  durationSec: number;
}

export interface FsNearbyRider {
  athleteId: number;
  fullName: string;
  pen: string;
  gapSec: number;
  gapMeters?: number;
  speedKmh: number;
  powerW: number;
  wkg: number | null;
  heartrate: number | null;
  distanceKm: number;
  avatarUrl?: string | null;
  activePowerUp?: ActivePowerUpInfo | null;
  isWatching?: boolean;
  isStale?: boolean;
  freshnessMs?: number;
  racingScore?: number | null;
  category?: string | null;
  zFtp?: number | null;
  ftp?: number | null;
  profileFetchedAtMs?: number | null;
}

export interface PelotonRadarDot {
  athleteId: number;
  name: string;
  dxM: number;
  dzM: number;
  wkg: number;
  powerW: number;
  gapSec: number;
  isAhead: boolean;
  avatarUrl?: string | null;
  isWatching?: boolean;
}

export interface PelotonGroup {
  id: string;
  label: string;
  gapSec: number;
  riders: number;
  avgWkg: number;
  speedKmh: number;
  isWatchingGroup?: boolean;
}

export interface ChatMessage {
  id: string;
  ts: number;
  from: string;
  message: string;
}

export interface PelotonSummary {
  totalNearby: number;
  totalInWorld?: number;
  aheadCount: number;
  behindCount: number;
  groups: PelotonGroup[];
  radarDots: PelotonRadarDot[];
  trail: Array<{ dxM: number; dzM: number }>;
  /** Unified live-rider feed (up to 80 evaluated nearby riders + watched rider), deduped & ordered ahead-to-behind. */
  liveRiders?: FsNearbyRider[];
}

export interface RouteSegmentInfo {
  name: string;
  slug: string;
  type: 'sprint' | 'climb' | 'segment';
  fromKm: number;
  toKm: number;
  lengthM: number;
  avgIncline: number;
}

export interface NextSegmentCountdown {
  name: string;
  type: 'sprint' | 'climb' | 'segment';
  lengthM: number;
  distanceToStartM: number;
  distanceRemainingM: number | null;
  inSegment: boolean;
  countdownSec: number | null;
}

export type SegmentEffortState = 'APPROACHING' | 'IN_SEGMENT' | 'COMPLETED' | 'ABORTED';
export type SegmentTimingPrecision = 'interpolated' | 'sample';

export interface GhostComparison {
  pbElapsedMs: number;
  pbElapsedAtProgressMs: number;
  deltaMs: number;
  status: 'AHEAD' | 'BEHIND' | 'ON_PACE';
  estimatedFinishMs: number;
  precision: 'curve' | 'linear_fallback';
  progressPct: number;
}

export interface ActiveSegmentEffort {
  segmentKey: string;
  slug: string;
  name: string;
  type: 'sprint' | 'climb' | 'segment';
  state: 'APPROACHING' | 'IN_SEGMENT';
  riderId: number;
  routeId: number;
  routeName: string;
  worldId: number;
  lapNumber: number;
  lengthM: number;
  distanceToStartM: number;
  distanceRemainingM: number | null;
  elapsedMs: number;
  estFinishMs: number | null;
  startedAtIso: string | null;
  avgPowerW: number;
  maxPowerW: number;
  avgWkg: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  avgHr: number | null;
  maxHr: number | null;
  avgCadence: number | null;
  sampleCount: number;
  startPrecision: SegmentTimingPrecision | null;
  graphSegmentId?: string | null;
  ghost?: GhostComparison | null;
  ghostStatus?: 'loading' | 'no_pb' | 'ready';
}

export interface CompletedSegmentResult {
  attemptId: string;
  segmentKey: string;
  slug: string;
  name: string;
  type: 'sprint' | 'climb' | 'segment';
  status: 'COMPLETED' | 'ABORTED';
  abortReason?: string;
  riderId: number;
  riderName: string;
  routeId: number;
  routeName: string;
  worldId: number;
  lapNumber: number;
  lengthM: number;
  startedAtIso: string;
  finishedAtIso: string;
  elapsedMs: number;
  avgPowerW: number;
  maxPowerW: number;
  avgWkg: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  avgHr: number | null;
  maxHr: number | null;
  avgCadence: number | null;
  sampleCount: number;
  startPrecision: SegmentTimingPrecision;
  finishPrecision: SegmentTimingPrecision;
  splits?: Array<{ p: number; tMs: number }>;
  graphSegmentId?: string | null;
  isPb?: boolean;
  prevPbMs?: number | null;
  deltaVsPrevPbMs?: number | null;
}

export interface RouteElevationPoint {
  km: number;
  alt: number;
  grade: number;
}

export interface RouteTelemetry {
  worldName: string;
  routeName: string;
  totalKm: number;
  riddenKm: number;
  remainingKm: number;
  leadInKm?: number;
  lapKm?: number;
  isInLeadIn?: boolean;
  currentLap?: number;
  climbingM: number;
  gradePct: number;
  currentAltM?: number;
  expectedFinishSec: number | null;
  progressPct: number;
  elevationProfile: RouteElevationPoint[];
  segments: RouteSegmentInfo[];
  nextSprint: NextSegmentCountdown | null;
  nextClimb: NextSegmentCountdown | null;
  activeEfforts?: ActiveSegmentEffort[];
  lastCompletedSegment?: CompletedSegmentResult | null;
}

export interface ZwiftEventSubgroup {
  id: number;
  subgroupLabel: string; // 'A' | 'B' | 'C' | 'D' | 'E'
  name: string;
  routeId: number;
  distanceInMeters: number;
  laps: number;
  eventSubgroupStart: string;
  delaySeconds: number;
  totalEntrantCount?: number;
}

export interface ZwiftEventInfo {
  id: number;
  name: string;
  description?: string;
  eventStart: string;
  eventType?: string;
  sport?: string;
  subgroups: ZwiftEventSubgroup[];
}

export type GapTrend = 'CLOSING' | 'WIDENING' | 'HOLDING' | 'CAUGHT';

export interface TimingRow {
  pos: number;
  pen: string;
  gapSec: number | null;
  intervalSec: number | null;
  speedKmh: number;
  wkg: number | null;
  riders: number;
  isChaser: boolean;
  isTarget: boolean;
}

export interface RosterRider {
  id: number;
  name: string;
  pen: string; // 'A' | 'B' | 'C' | 'D' | 'E'
  status: 'Ready' | 'Riding' | 'Finished';
  powerW: number;
  wkg: number;
  speedKmh: number;
  distanceM: number;
  weightKg: number | null;
}

export interface MatchupState {
  targetRiderId: number | null;
  chaserRiderId: number | null;
  mode: 'Matchup' | 'Pen vs Pen';
  deficitSec: number;
}

export type RacePhase = 'MANUAL' | 'PRE_TARGET' | 'TARGET_OUT_CHASER_WAITING' | 'RACING';

export interface ChaseConfig {
  chaserPen: string;
  targetPen: string;
  gapSec: number;
  initialGapSec: number;
  startDelayMin: number;
  closingSecPerKm: number;
  courseKm: number;
  courseTotalKm: number;
  courseKmLocked?: boolean;
  detectedRouteKm?: number | null;
  catchMarginKm?: number;
  manualPenLeaders?: Record<string, number | null>;
  speedKmh: number;
  powerW: number;
  riderWeightKg: number | null;
  penStartTime: string;
  autoStartEnabled: boolean;
  targetStartIso: string | null;
  chaserStartIso: string | null;
  manualPenTimesLocked?: boolean;
  /** Mode B: Explicit toggle marking a paced endurance / category chase ride. Default false. */
  pacedChaseMode?: boolean;
  /** Mode B: True once the category fence has dropped (manually or via fenceDropRemainingKm). */
  fenceDropped?: boolean;
  /** Mode B: Optional distance remaining (km) at which pacedChaseMode releases into competitive targeting. Default 5. */
  fenceDropRemainingKm?: number | null;
  elapsedSec: number;
  paused: boolean;
  /** Draft aero multiplier (1.0 solo, ~0.72 in peloton). */
  draftFactor: number;
}

export interface TacticalAlert {
  id: string;
  kind: 'attack' | 'split' | 'climb' | 'sprint' | 'ttt_rotate' | 'ttt_drop' | 'plugin_intel';
  severity: 'info' | 'warn' | 'danger';
  title: string;
  detail: string;
  ts: number;
  priority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  category?: string;
  riderName?: string;
  confidence?: number;
  expiresAt?: number;
  sourcePluginId?: string;
  dedupKey?: string;
}

export interface TacticalTelemetry {
  wPrimeMaxJ: number;
  wPrimeBalJ: number;
  wPrimePct: number;
  wPrimeMinPct: number;
  matchesBurned: number;
  recoveryEtaSec: number | null;
  draftZone: 'sweet_spot' | 'partial' | 'wind';
  draftSavedWatts: number;
  draftSavedKj: number;
  normalizedPowerW: number;
  avgPowerW: number;
  peak5sW: number;
  peak1mW: number;
  peak5mW: number;
  packAvgWkg: number;
  activeAlerts: TacticalAlert[];
}

export interface TttPacelineRider {
  id: number;
  name: string;
  wkg: number | null;
  powerW: number;
  speedKmh: number;
  gapFromFrontM: number;
  gapFromFrontSec: number;
  isWatching?: boolean;
  isSquad?: boolean;
}

export interface TttState {
  active: boolean;
  pullTargetSec: number;
  pullElapsedSec: number;
  frontRiderId?: number | null;
  frontRiderName: string | null;
  frontRiderWkg: number | null;
  draftAvgWkg?: number | null;
  blobSpeedKmh?: number;
  blobSpreadM: number;
  fourthWheelGapM?: number | null;
  fourthWheelGapSec?: number | null;
  lastPullName?: string | null;
  lastPullSec?: number;
  lastPullAvgWkg?: number | null;
  paceline?: TttPacelineRider[];
  droppedRiders: Array<{ name: string; gapM: number; gapSec: number }>;
  rotateNow: boolean;
  rotationCount: number;
}

export type NetSyncRole = 'squad' | 'chaser' | 'target' | 'observer';

export interface NetSyncStatus {
  connected: boolean;
  connecting: boolean;
  roomCode: string | null;
  role: NetSyncRole;
  brokerUrl: string;
  peerCount: number;
  targetConnected: boolean;
  chaserConnected: boolean;
  chaseSyncActive: boolean;
  latencyMs: number | null;
  lastError: string | null;
}

export interface SquadMember {
  id: string;
  roomCode: string;
  name: string;
  role?: NetSyncRole;
  powerW: number;
  wkg: number;
  wPrimePct: number;
  speedKmh?: number;
  distanceKm?: number;
  powerUp: string | null;
  gapSec: number;
  callout: string | null;
  updatedAt: number;
}

export interface PenLeaderSummary {
  pen: string;
  role: 'target' | 'chaser' | 'other';
  riderId: number | null;
  riderName: string;
  selectionMode: 'auto' | 'manual';
  powerW: number | null;
  wkg: number | null;
  speedKmh: number | null;
  distanceM: number | null;
  status: string;
  gapToTargetSec: number | null;
}

export interface UniversalEventSubgroup {
  subgroupId: number;
  pen: string;
  name: string;
  startIso: string | null;
  delayFromEventSec: number | null;
  routeId: number | null;
  distanceKm: number | null;
  laps: number | null;
  entrantCount: number | null;
}

export interface UniversalEventContext {
  eventId: number;
  name: string;
  rawEventType: string | null;
  inferredFormat:
    | 'chase'
    | 'scratch_crit'
    | 'points_sprint'
    | 'hill_climb'
    | 'elimination'
    | 'itt'
    | 'ttt'
    | 'ladder'
    | 'group_ride';
  formatConfidence: 'HIGH' | 'MEDIUM' | 'LOW';
  classificationEvidence: string;
  uncertaintyReason: string | null;
  scheduledStartIso: string | null;
  selectedPen: string | null;
  routeId: number | null;
  routeName: string | null;
  distanceKm: number | null;
  laps: number | null;
  subgroups: UniversalEventSubgroup[];
  entrantsImportedCount: number;
  dataAvailability: {
    hasSubgroupStartTimes: boolean;
    hasDistance: boolean;
    hasEntrants: boolean;
    hasTeamStructure: false;
  };
}

export interface ChaseTelemetry {
  timestamp: number;
  source: TelemetrySource;
  connected: boolean;
  sourceLabel: string;
  live: boolean;
  paused: boolean;
  config: ChaseConfig;
  derived: {
    racePhase: RacePhase;
    targetCountdownSec: number | null;
    chaserCountdownSec: number | null;
    chaserElapsedSec: number;
    gapStatus: GapTrend;
    gapDistanceM: number | null;
    netTimeSec: number;
    liveGapSource: 'net' | 'road' | 'delta' | 'pace';
    targetSpeedKmh: number;
    timeToCatchSec: number | null;
    distanceToCatchKm: number | null;
    powerNeededW: number | null;
    powerDeltaW: number | null;
    powerNeededWkg: number | null;
    atTheLineStatus: 'CAUGHT' | 'BEHIND' | 'HOLDING';
    atTheLineGapSec: number;
    kmToSpare: number | null;
    catchPredicted: boolean;
    progressPct: number;
  };
  timingRows: TimingRow[];
  watching: FsAthlete;
  groups: FsGroup[];
  nearby: FsNearbyRider[];
  peloton?: PelotonSummary;
  chat?: ChatMessage[];
  route: RouteTelemetry;
  roster: RosterRider[];
  matchup: MatchupState;
  penLeaders?: PenLeaderSummary[];
  activeEvent?: UniversalEventContext | null;
  tactical?: TacticalTelemetry;
  ttt?: TttState;
  squad?: {
    roomCode: string | null;
    members: SquadMember[];
  };
  netSync?: NetSyncStatus;
  hasMonitorAccount?: boolean;
}

export interface ProviderStatus {
  source: TelemetrySource;
  connected: boolean;
  message: string;
  lastUpdateTs: number | null;
  zwiftUser?: {
    id: number;
    name: string;
    activeEventId?: number;
    activeEventName?: string;
  } | null;
  upstreamUrl?: string | null;
}

export type TelemetrySource = 'simulator' | 'zwift' | 'fs-bridge' | 'manual';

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
  speedKmh: number;
  powerW: number;
  riderWeightKg: number | null;
  penStartTime: string;
  autoStartEnabled: boolean;
  targetStartIso: string | null;
  chaserStartIso: string | null;
  elapsedSec: number;
  paused: boolean;
  draftFactor: number;
}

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
  pen: string;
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

export interface TacticalAlert {
  id: string;
  kind: 'attack' | 'split' | 'climb' | 'sprint' | 'ttt_rotate' | 'ttt_drop';
  severity: 'info' | 'warn' | 'danger';
  title: string;
  detail: string;
  ts: number;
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
    gapStatus: 'CLOSING' | 'WIDENING' | 'HOLDING' | 'CAUGHT';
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
  watching: {
    id: number;
    fullName: string;
    weightKg: number | null;
    ftp?: number | null;
    pen: string;
    state: {
      power: number;
      speed: number;
      heartrate: number;
      cadence: number;
      draft: number;
      distanceKm: number;
      elapsedSec: number;
      grade: number;
      eventSubgroupId?: number;
    };
  };
  nearby: FsNearbyRider[];
  peloton?: PelotonSummary;
  chat?: ChatMessage[];
  route: RouteTelemetry;
  roster: RosterRider[];
  matchup: MatchupState;
  tactical?: TacticalTelemetry;
  ttt?: TttState;
  squad?: {
    roomCode: string | null;
    members: SquadMember[];
  };
  netSync?: NetSyncStatus;
  hasMonitorAccount?: boolean;
}

export interface ZwiftEventSubgroup {
  id: number;
  subgroupLabel: string;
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
  subgroups: ZwiftEventSubgroup[];
}

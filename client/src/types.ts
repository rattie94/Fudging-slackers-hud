export type TelemetrySource = 'simulator' | 'zwift' | 'sauce-bridge' | 'manual';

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

export interface SauceNearbyRider {
  athleteId: number;
  fullName: string;
  pen: string;
  gapSec: number;
  speedKmh: number;
  powerW: number;
  wkg: number | null;
  heartrate: number | null;
  distanceKm: number;
  isWatching?: boolean;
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
  climbingM: number;
  gradePct: number;
  currentAltM?: number;
  expectedFinishSec: number | null;
  progressPct: number;
  elevationProfile: RouteElevationPoint[];
  segments: RouteSegmentInfo[];
  nextSprint: NextSegmentCountdown | null;
  nextClimb: NextSegmentCountdown | null;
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
    gapStatus: 'CLOSING' | 'WIDENING' | 'HOLDING' | 'CAUGHT';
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
    };
  };
  nearby: SauceNearbyRider[];
  route: RouteTelemetry;
  roster: RosterRider[];
  matchup: MatchupState;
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

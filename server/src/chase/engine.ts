import { buildRouteWithLeadIn, findZwiftRoute, type RouteGpsPoint } from '../providers/routeCatalog.js';
import type { RoadGraphSegmentEvaluation } from '../providers/zwiftRoadGraph.js';
import { SegmentTimingEngine } from '../segments/segmentTimingEngine.js';
import { evaluateGhostComparison, type GhostSplitPoint } from '../segments/liveGhost.js';
import { CumulativeClimbingTracker } from './climbingTracker.js';
import { resolveWatchedIdentity } from './identity.js';
import { buildCanonicalSegmentKey, inferDirection, type SegmentStore } from '../storage/segmentStore.js';
import type { SegmentReadClient } from '../storage/segmentReadWorker.js';
import { roadSegmentDiag } from '../diag/roadSegmentDiag.js';
import type { LocalStore } from '../storage/store.js';
import type {
  ActiveSegmentEffort,
  ChaseConfig,
  ChaseTelemetry,
  CompletedSegmentResult,
  GapTrend,
  MatchupState,
  NetSyncStatus,
  NextSegmentCountdown,
  ProviderStatus,
  ChatMessage,
  PelotonSummary,
  PenLeaderSummary,
  RacePhase,
  RosterRider,
  RouteElevationPoint,
  RouteSegmentInfo,
  RouteTelemetry,
  FsAthlete,
  FsGroup,
  FsNearbyRider,
  SquadMember,
  TacticalAlert,
  UniversalEventContext,
  TacticalTelemetry,
  TimingRow,
  TttState,
} from '../types.js';
import {
  createCompetitorTrackerState,
  evaluateStrongestCompetitor,
  isEligibleCompetitor,
  type CompetitorTrackerState,
} from './competitorIntel.js';
import {
  isNearbyFeedFresh,
  UDP_RIDER_RETENTION_MS,
  type NearbyFeedKind,
} from './nearbyFeed.js';
import { isNearbyDiagEnabled, nearbyDiag } from '../diag/nearbyDiag.js';

export const DEFAULT_CHASE_CONFIG: ChaseConfig = {
  chaserPen: 'PEN C',
  targetPen: 'PEN D',
  gapSec: 498.7,
  initialGapSec: 540, // 9 min default start delay
  startDelayMin: 9,
  closingSecPerKm: 15,
  courseKm: 37.42,
  courseTotalKm: 100.0,
  courseKmLocked: false,
  detectedRouteKm: null,
  catchMarginKm: 1,
  manualPenLeaders: {},
  speedKmh: 38,
  powerW: 230,
  riderWeightKg: null,
  penStartTime: '',
  autoStartEnabled: false,
  targetStartIso: null,
  chaserStartIso: null,
  manualPenTimesLocked: false,
  pacedChaseMode: false,
  fenceDropped: false,
  fenceDropRemainingKm: 5,
  elapsedSec: 0,
  paused: true,
  draftFactor: 0.78,
};

export function computeAutoTimerPhase(
  config: ChaseConfig,
  deficitSec: number,
  nowMs = Date.now()
): {
  racePhase: RacePhase;
  targetCountdownSec: number | null;
  chaserCountdownSec: number | null;
  targetMs: number | null;
  chaserMs: number | null;
} {
  if (!config.autoStartEnabled || (!config.targetStartIso && !config.chaserStartIso)) {
    return {
      racePhase: 'MANUAL',
      targetCountdownSec: null,
      chaserCountdownSec: null,
      targetMs: null,
      chaserMs: null,
    };
  }

  let targetMs = config.targetStartIso ? Date.parse(config.targetStartIso) : NaN;
  let chaserMs = config.chaserStartIso ? Date.parse(config.chaserStartIso) : NaN;

  const delayMs = Math.max(0, deficitSec) * 1000;
  if (Number.isNaN(targetMs) && !Number.isNaN(chaserMs)) {
    targetMs = chaserMs - delayMs;
  } else if (!Number.isNaN(targetMs) && Number.isNaN(chaserMs)) {
    chaserMs = targetMs + delayMs;
  }

  if (Number.isNaN(targetMs) || Number.isNaN(chaserMs)) {
    return {
      racePhase: 'MANUAL',
      targetCountdownSec: null,
      chaserCountdownSec: null,
      targetMs: null,
      chaserMs: null,
    };
  }

  if (nowMs < targetMs) {
    return {
      racePhase: 'PRE_TARGET',
      targetCountdownSec: Math.max(0, Math.ceil((targetMs - nowMs) / 1000)),
      chaserCountdownSec: Math.max(0, Math.ceil((chaserMs - nowMs) / 1000)),
      targetMs,
      chaserMs,
    };
  }

  if (nowMs < chaserMs) {
    return {
      racePhase: 'TARGET_OUT_CHASER_WAITING',
      targetCountdownSec: 0,
      chaserCountdownSec: Math.max(0, Math.ceil((chaserMs - nowMs) / 1000)),
      targetMs,
      chaserMs,
    };
  }

  return {
    racePhase: 'RACING',
    targetCountdownSec: 0,
    chaserCountdownSec: 0,
    targetMs,
    chaserMs,
  };
}

/**
 * Computes cycling power required at speed `vKmh` given current operating point `(v0Kmh, p0W)`.
 * Uses a calibrated aerodynamic (v^3) + rolling resistance (v) model so power scaling
 * stays realistic across solo and pack speeds.
 */
export function estimatePowerForSpeed(
  targetSpeedKmh: number,
  refSpeedKmh: number,
  refPowerW: number,
  weightKg: number | null,
  draftFactor = 0.78
): number {
  const safeTarget = Math.max(5, targetSpeedKmh);
  const safeRefSpeed = Math.max(5, refSpeedKmh);
  const safeRefPower = Math.max(40, refPowerW);

  const m = (weightKg ?? 75) + 8; // rider + bike kg
  const crr = 0.004;
  const g = 9.81;
  const vRef = safeRefSpeed / 3.6;
  const vTarget = safeTarget / 3.6;

  // Estimate effective aero drag area kAero from the current operating point
  const rollRef = crr * m * g * vRef;
  const aeroRef = Math.max(safeRefPower * 0.65, safeRefPower - rollRef);
  const kAero = aeroRef / Math.pow(vRef, 3);

  const rawPower =
    kAero * Math.pow(vTarget, 3) * (draftFactor / 0.78) +
    crr * m * g * vTarget;
  return Math.round(Math.max(40, rawPower));
}

export interface LiveRiderSample {
  riderId: number;
  distanceM: number;
  eventDistanceM?: number;
  laps?: number;
  reverse?: boolean;
  headingDeg?: number;
  speedKmh: number;
  powerW: number;
  timeSec: number;
  worldTime?: number;
  eventSubgroupId?: number;
  x?: number;
  z?: number;
  updatedAtMs: number;
}

interface DistanceBreadcrumb {
  distanceM: number;
  tsMs: number;
}

interface LiveDerivedContext {
  gapDistanceM: number | null;
  targetSpeedKmh: number | null;
  chaserSpeedKmh: number | null;
  liveGapSource: 'net' | 'road' | 'delta' | 'pace';
}

function interpolateTimeAtDistance(
  crumbs: DistanceBreadcrumb[],
  targetDistM: number
): number | null {
  if (crumbs.length < 2) return null;
  if (targetDistM < crumbs[0].distanceM || targetDistM > crumbs[crumbs.length - 1].distanceM) {
    return null;
  }
  let lo = 0;
  let hi = crumbs.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (crumbs[mid].distanceM <= targetDistM) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const a = crumbs[lo];
  const b = crumbs[hi];
  const span = b.distanceM - a.distanceM;
  if (span <= 0.001) return a.tsMs;
  const frac = Math.max(0, Math.min(1, (targetDistM - a.distanceM) / span));
  return a.tsMs + frac * (b.tsMs - a.tsMs);
}

/**
 * Computes chaser speed needed to catch target in the remaining course distance.
 */
export function computeDerivedChase(
  config: ChaseConfig,
  deficitSec = 540,
  liveCtx?: LiveDerivedContext
) {
  const autoPhase = computeAutoTimerPhase(config, deficitSec);
  const {
    gapSec,
    initialGapSec,
    closingSecPerKm,
    courseKm,
    speedKmh,
    powerW,
    riderWeightKg,
    draftFactor,
  } = config;

  const activeChaserSpeed =
    liveCtx?.chaserSpeedKmh !== null &&
    liveCtx?.chaserSpeedKmh !== undefined &&
    liveCtx.chaserSpeedKmh > 1
      ? liveCtx.chaserSpeedKmh
      : speedKmh > 1
        ? speedKmh
        : 36;
  const safeSpeed = Math.max(1, activeChaserSpeed);
  const hasCourseRemaining = courseKm >= 0.1;
  const safeCourse = Math.max(0.1, courseKm);
  const chaserSecPerKm = 3600 / safeSpeed;

  // If closingSecPerKm > 0, target is slower in sec/km -> targetSecPerKm = chaserSecPerKm + closingSecPerKm
  const derivedTargetSecPerKm = Math.max(20, chaserSecPerKm + closingSecPerKm);
  const targetSpeedKmh =
    liveCtx?.targetSpeedKmh !== null && liveCtx?.targetSpeedKmh !== undefined
      ? Number(liveCtx.targetSpeedKmh.toFixed(1))
      : Number((3600 / derivedTargetSecPerKm).toFixed(2));
  const targetSecPerKm =
    targetSpeedKmh > 1 ? Math.max(20, 3600 / targetSpeedKmh) : derivedTargetSecPerKm;

  const liveGapSource = liveCtx?.liveGapSource ?? 'pace';

  // Physical gap distance in meters (live road/delta gap if available, otherwise estimated from gapSec)
  let gapDistanceM: number | null = null;
  if (autoPhase.racePhase === 'PRE_TARGET') {
    gapDistanceM = null;
  } else if (liveCtx?.gapDistanceM !== null && liveCtx?.gapDistanceM !== undefined) {
    gapDistanceM = Math.round(liveCtx.gapDistanceM);
  } else if (Math.abs(gapSec) > 0.05) {
    const refSpeedKmh = targetSpeedKmh > 5 ? targetSpeedKmh : safeSpeed > 5 ? safeSpeed : 34;
    gapDistanceM = Math.round(gapSec * (refSpeedKmh / 3.6));
  } else {
    gapDistanceM = 0;
  }

  // Net time relative to starting deficit (negative = chaser clawed back time)
  const netTimeSec =
    autoPhase.racePhase === 'PRE_TARGET' || autoPhase.racePhase === 'TARGET_OUT_CHASER_WAITING'
      ? 0
      : Math.round(gapSec - deficitSec);

  const liveSpeedDiffKmh =
    liveCtx?.targetSpeedKmh !== null &&
    liveCtx?.targetSpeedKmh !== undefined &&
    activeChaserSpeed > 1
      ? activeChaserSpeed - liveCtx.targetSpeedKmh
      : null;

  let gapStatus: GapTrend = 'HOLDING';
  if (gapSec <= 0) {
    gapStatus = 'CAUGHT';
  } else if (activeChaserSpeed <= 1) {
    gapStatus =
      liveCtx?.targetSpeedKmh !== null &&
      liveCtx?.targetSpeedKmh !== undefined &&
      liveCtx.targetSpeedKmh > 1
        ? 'WIDENING'
        : 'HOLDING';
  } else if (
    (liveSpeedDiffKmh !== null && liveSpeedDiffKmh > 0.3) ||
    closingSecPerKm > 0.2
  ) {
    gapStatus = 'CLOSING';
  } else if (
    (liveSpeedDiffKmh !== null && liveSpeedDiffKmh < -0.3) ||
    closingSecPerKm < -0.2
  ) {
    gapStatus = 'WIDENING';
  }

  let distanceToCatchKm: number | null = null;
  let timeToCatchSec: number | null = null;
  let kmToSpare: number | null = null;
  let atTheLineGapSec = gapSec;
  let atTheLineStatus: 'CAUGHT' | 'BEHIND' | 'HOLDING' = 'BEHIND';
  let catchPredicted = false;

  if (gapSec <= 0) {
    gapStatus = 'CAUGHT';
    distanceToCatchKm = 0;
    timeToCatchSec = 0;
    kmToSpare = hasCourseRemaining ? Number(safeCourse.toFixed(2)) : null;
    atTheLineGapSec = 0;
    atTheLineStatus = 'CAUGHT';
    catchPredicted = true;
  } else if (
    liveSpeedDiffKmh !== null &&
    liveSpeedDiffKmh > 0.2 &&
    gapDistanceM !== null &&
    gapDistanceM > 0 &&
    activeChaserSpeed > 1
  ) {
    // Exact direct closing physics: handles slow or stopped target cleanly without division-by-zero
    const closingSpeedMps = liveSpeedDiffKmh / 3.6;
    timeToCatchSec = gapDistanceM / closingSpeedMps;
    distanceToCatchKm = (activeChaserSpeed * timeToCatchSec) / 3600;
    if (hasCourseRemaining) {
      const spare = safeCourse - distanceToCatchKm;
      if (spare >= 0) {
        atTheLineStatus = 'CAUGHT';
        catchPredicted = true;
        kmToSpare = Number(spare.toFixed(2));
        atTheLineGapSec = Number((-spare * Math.max(0.1, closingSecPerKm)).toFixed(1));
      } else {
        atTheLineStatus = 'BEHIND';
        catchPredicted = false;
        kmToSpare = Number(spare.toFixed(2));
        atTheLineGapSec = Number((gapSec - safeCourse * Math.max(0, closingSecPerKm)).toFixed(1));
      }
    }
  } else if (closingSecPerKm > 0.2 && activeChaserSpeed > 1) {
    distanceToCatchKm = gapSec / closingSecPerKm;
    timeToCatchSec = (distanceToCatchKm / safeSpeed) * 3600;
    if (hasCourseRemaining) {
      const spare = safeCourse - distanceToCatchKm;
      if (spare >= 0) {
        atTheLineStatus = 'CAUGHT';
        catchPredicted = true;
        kmToSpare = Number(spare.toFixed(2));
        atTheLineGapSec = Number((-spare * closingSecPerKm).toFixed(1));
      } else {
        atTheLineStatus = 'BEHIND';
        catchPredicted = false;
        kmToSpare = Number(spare.toFixed(2)); // negative means km short
        atTheLineGapSec = Number((gapSec - safeCourse * closingSecPerKm).toFixed(1));
      }
    }
  } else {
    atTheLineStatus = closingSecPerKm < -0.2 ? 'BEHIND' : 'HOLDING';
    atTheLineGapSec = hasCourseRemaining
      ? Number((gapSec - safeCourse * closingSecPerKm).toFixed(1))
      : gapSec;
  }

  // Required closing rate to catch at the configured catch target (default 1 km before finish)
  const catchMarginKm = Math.max(0, config.catchMarginKm ?? 1);
  const targetCatchCourse = Math.max(0.5, safeCourse - catchMarginKm);
  let powerNeededW: number | null = null;
  if (gapSec <= 0) {
    powerNeededW = powerW > 0 ? Math.round(powerW) : null;
  } else if (activeChaserSpeed >= 5 && powerW >= 20) {
    let requiredSpeedKmh: number;
    if (hasCourseRemaining) {
      const requiredClosingSecPerKm = gapSec / targetCatchCourse;
      // Cap required speed at a realistic cycling ceiling (60 km/h -> 60 s/km)
      const requiredChaserSecPerKm = Math.max(60, targetSecPerKm - requiredClosingSecPerKm);
      requiredSpeedKmh = Math.min(60, 3600 / requiredChaserSecPerKm);
    } else {
      // No course distance remaining: show watts required to actively close (+2.5 km/h over target)
      requiredSpeedKmh = Math.min(60, Math.max(targetSpeedKmh + 2.5, safeSpeed + 1.5));
    }
    const estPower = estimatePowerForSpeed(
      Math.max(requiredSpeedKmh, targetSpeedKmh + 2.5),
      safeSpeed,
      powerW,
      riderWeightKg,
      draftFactor
    );
    powerNeededW = Math.min(1800, estPower);
  }

  const powerDeltaW = powerNeededW !== null ? powerNeededW - Math.round(powerW) : null;
  const powerNeededWkg =
    powerNeededW !== null && riderWeightKg && riderWeightKg > 0
      ? Number((powerNeededW / riderWeightKg).toFixed(2))
      : null;

  const denom = Math.max(1, initialGapSec, gapSec);
  const progressPct =
    gapSec <= 0 ? 100 : Math.max(0, Math.min(100, ((denom - gapSec) / denom) * 100));

  const chaserElapsedSec =
    autoPhase.racePhase === 'PRE_TARGET' || autoPhase.racePhase === 'TARGET_OUT_CHASER_WAITING'
      ? 0
      : autoPhase.racePhase === 'RACING' && autoPhase.chaserMs !== null
        ? Math.max(0, Math.round((Date.now() - autoPhase.chaserMs) / 1000))
        : Math.max(0, Math.round(config.elapsedSec));

  return {
    racePhase: autoPhase.racePhase,
    targetCountdownSec: autoPhase.targetCountdownSec,
    chaserCountdownSec: autoPhase.chaserCountdownSec,
    chaserElapsedSec,
    gapStatus,
    gapDistanceM,
    netTimeSec,
    liveGapSource,
    targetSpeedKmh,
    timeToCatchSec: timeToCatchSec !== null ? Math.round(timeToCatchSec) : null,
    distanceToCatchKm:
      distanceToCatchKm !== null ? Number(distanceToCatchKm.toFixed(1)) : null,
    powerNeededW,
    powerDeltaW,
    powerNeededWkg,
    atTheLineStatus,
    atTheLineGapSec,
    kmToSpare,
    catchPredicted,
    progressPct: Number(progressPct.toFixed(1)),
  };
}

export class ChaseEngine {
  private config: ChaseConfig;
  private groups: FsGroup[] = [];
  private nearby: FsNearbyRider[] = [];
  private nearbyFeedKind: NearbyFeedKind = 'live';
  private nearbyUpdatedAt = 0;
  private peloton: PelotonSummary | null = null;
  private chatMessages: ChatMessage[] = [];
  private routeMeta: {
    routeId?: number;
    worldId?: number;
    worldName: string;
    routeName: string;
    lap: boolean;
    lapKm: number;
    leadInKm: number;
    leadInFreeRideKm: number;
    leadInElevationM: number;
    leadInElevationFreeRideM: number;
    activeLeadInKm: number;
    activeLeadInElevM: number;
    currentLap: number;
    lastCheckpointAtMs: number;
    climbingM: number;
    gradePct: number;
    currentAltM?: number;
    routeProgressKm: number | null;
    routeProgressTotalKm: number | null;
    lapSegments: RouteSegmentInfo[];
    leadInSegments: RouteSegmentInfo[];
    leadInProfile: RouteElevationPoint[];
    leadInEndSegments: RouteSegmentInfo[];
    lapProfile: RouteElevationPoint[];
    segments: RouteSegmentInfo[];
    elevationProfile: RouteElevationPoint[];
  } = {
    worldName: 'Watopia',
    routeName: "Watopia's Waistband",
    lap: true,
    lapKm: 25.46,
    leadInKm: 2.28,
    leadInFreeRideKm: 0,
    leadInElevationM: 0,
    leadInElevationFreeRideM: 0,
    activeLeadInKm: 0,
    activeLeadInElevM: 0,
    currentLap: 1,
    lastCheckpointAtMs: 0,
    climbingM: 12,
    gradePct: 0.0,
    routeProgressKm: null,
    routeProgressTotalKm: null,
    lapSegments: [],
    leadInSegments: [],
    leadInProfile: [],
    leadInEndSegments: [],
    lapProfile: [],
    segments: [],
    elevationProfile: [],
  };
  private lastAltSample: { km: number; alt: number; riderId?: number } | null = null;
  private readonly climbingTracker = new CumulativeClimbingTracker();
  private lastAltUpdateMs = 0;
  private gpsTrack: RouteGpsPoint[] = [];
  private gpsTrackRiderId: number | null = null;
  private gpsPosHistory: Array<{ xM: number; zM: number }> = [];
  private lastGpsSearchMs = 0;
  private roadSegmentEvalCache: (RoadGraphSegmentEvaluation & { updatedAtMs: number }) | null = null;
  private segmentTiming = new SegmentTimingEngine();
  private lastGpsSearchLen = 0;
  private gpsTransform: {
    cosT: number;
    sinT: number;
    x0: number;
    z0: number;
    e0: number;
    n0: number;
    lastKm: number;
    missCount: number;
    updatedAtMs: number;
  } | null = null;
  private altTrackHistory: Array<{ km: number; alt: number }> = [];
  private altTrackRiderId: number | null = null;
  private lapPhaseOffsetKm: number | null = null;
  private manualRouteLocked = false;
  private watching: FsAthlete;
  private roster: RosterRider[] = [];
  private matchup: MatchupState = {
    targetRiderId: null,
    chaserRiderId: null,
    mode: 'Matchup',
    deficitSec: 540,
  };
  private status: ProviderStatus = {
    source: 'simulator',
    connected: true,
    message: 'Live race simulator active',
    lastUpdateTs: Date.now(),
    zwiftUser: null,
    upstreamUrl: null,
  };

  private store?: LocalStore;
  private lastAutoPhase: RacePhase = 'MANUAL';
  private activeEventContext: UniversalEventContext | null = null;
  private autoStartTriggeredTarget = false;
  private autoStartTriggeredChaser = false;
  private competitorTrackerState: CompetitorTrackerState = createCompetitorTrackerState();
  private intelligentTargetId: number | null = null;
  private lastIntelligentSwitchMs = 0;
  private manualOverrideEventId: number | null = null;
  private preEventChaseSnapshot: {
    eventId: number | null;
    config: {
      chaserPen: string;
      targetPen: string;
      gapSec: number;
      initialGapSec: number;
      startDelayMin: number;
      courseKm: number;
      courseTotalKm: number;
      manualPenLeaders: Record<string, number | null>;
      autoStartEnabled: boolean;
      targetStartIso: string | null;
      chaserStartIso: string | null;
      pacedChaseMode: boolean;
      fenceDropped: boolean;
      fenceDropRemainingKm: number | null;
    };
    matchup: MatchupState;
  } | null = null;

  // Live Zwift gap tracking state (in-memory only, never persisted to disk)
  private liveRiders = new Map<number, LiveRiderSample>();
  private targetBreadcrumbs: DistanceBreadcrumb[] = [];
  private chaserBreadcrumbs: DistanceBreadcrumb[] = [];
  private prevPairDist: { targetM: number; chaserM: number } | null = null;
  private liveGapDistanceM: number | null = null;
  private liveTargetSpeedKmh: number | null = null;
  private liveChaserSpeedKmh: number | null = null;
  private liveGapSource: 'net' | 'road' | 'delta' | 'pace' = 'pace';
  private lastPairedGapUpdateMs = 0;
  private lastNetChaseUpdateMs = 0;
  private smoothedClosingSecPerKm: number | null = null;
  private manualGapOverride = false;
  private checkpointOdometerOffsetKm: number | null = null;
  private netSyncStatus: NetSyncStatus | null = null;

  // Tactical W'bal, Draft kJ, Power Peaks, Attack/Split, TTT & Squad state
  private wPrimeMaxJ = 20000;
  private wPrimeBalJ = 20000;
  private cpWattsOverride: number | null = null;
  private wPrimeMinPct = 100;
  private matchesBurned = 0;
  private currentMatchDrainJ = 0;
  private inMatchBurn = false;
  private draftSavedKj = 0;
  private powerHistory1s: number[] = [];
  private powerSumTotal = 0;
  private powerSampleCount = 0;
  private np30RollingSum4 = 0;
  private np30Count = 0;
  private peak5sW = 0;
  private peak1mW = 0;
  private peak5mW = 0;
  private prevClosestAheadM: number | null = null;
  private prevClosestAheadId: number | null = null;
  private hasMonitorConfigured = false;
  private tacticalAlerts: TacticalAlert[] = [];
  private tttActive = false;
  private tttPullTargetSec = 45;
  private tttPullElapsedSec = 0;
  private tttLastFrontRiderId: number | null = null;
  private tttLastFrontRiderName: string | null = null;
  private tttFrontCandidateId: number | null = null;
  private tttFrontCandidateTicks = 0;
  private tttCurrentPullWkgSum = 0;
  private tttCurrentPullSamples = 0;
  private tttLastPullName: string | null = null;
  private tttLastPullSec = 0;
  private tttLastPullAvgWkg: number | null = null;
  private tttRotationCount = 0;
  private squadRoomCode: string | null = null;
  private squadLocalPowerUp: string | null = null;
  private squadLocalCallout: string | null = null;
  private squadMembers = new Map<string, SquadMember>();
  private segmentStore?: SegmentStore;
  private segmentReadClient?: SegmentReadClient;
  private pbCurveCache = new Map<string, { pbElapsedMs: number; splits: GhostSplitPoint[] | null } | null>();
  private pbGenByKey = new Map<string, number>();
  private pbContextGen = 0;
  private pendingPbKeys = new Set<string>();
  private lastCompletedOutcome: CompletedSegmentResult | null = null;

  constructor(
    initial?: Partial<ChaseConfig>,
    store?: LocalStore,
    segmentStore?: SegmentStore,
    segmentReadClient?: SegmentReadClient
  ) {
    this.store = store;
    this.segmentStore = segmentStore;
    this.segmentReadClient = segmentReadClient;
    const saved = store?.getState();
    const prefs = saved?.preferences;

    this.config = {
      ...DEFAULT_CHASE_CONFIG,
      ...(prefs?.chaserPen ? { chaserPen: prefs.chaserPen } : {}),
      ...(prefs?.targetPen ? { targetPen: prefs.targetPen } : {}),
      ...(prefs?.riderWeightKg !== undefined ? { riderWeightKg: prefs.riderWeightKg } : {}),
      ...(prefs?.autoStartEnabled !== undefined ? { autoStartEnabled: prefs.autoStartEnabled } : {}),
      ...(prefs?.targetStartIso !== undefined ? { targetStartIso: prefs.targetStartIso } : {}),
      ...(prefs?.chaserStartIso !== undefined ? { chaserStartIso: prefs.chaserStartIso } : {}),
      ...(prefs?.manualPenTimesLocked !== undefined ? { manualPenTimesLocked: prefs.manualPenTimesLocked } : {}),
      ...(prefs?.courseTotalKm !== undefined ? { courseTotalKm: prefs.courseTotalKm } : {}),
      ...(prefs?.courseKm !== undefined ? { courseKm: prefs.courseKm } : {}),
      ...(prefs?.courseKmLocked !== undefined ? { courseKmLocked: prefs.courseKmLocked } : {}),
      ...(prefs?.catchMarginKm !== undefined ? { catchMarginKm: prefs.catchMarginKm } : {}),
      ...(prefs?.manualPenLeaders !== undefined ? { manualPenLeaders: prefs.manualPenLeaders } : {}),
      ...(prefs?.pacedChaseMode !== undefined ? { pacedChaseMode: prefs.pacedChaseMode } : {}),
      ...(prefs?.fenceDropRemainingKm !== undefined ? { fenceDropRemainingKm: prefs.fenceDropRemainingKm } : {}),
      fenceDropped: false,
      paused: prefs?.chasePaused ?? true,
      elapsedSec: prefs?.chaseElapsedSec ?? 0,
      ...initial,
    };

    this.roster =
      saved?.roster && Array.isArray(saved.roster)
        ? saved.roster.map((r) => ({
            ...r,
            // Reset stale live session statuses on startup so offline riders don't look live
            status: 'Ready' as const,
            powerW: 0,
            wkg: 0,
            speedKmh: 0,
          }))
        : this.buildDefaultRoster();

    if (saved?.matchup) {
      this.matchup = { ...this.matchup, ...saved.matchup };
    } else {
      this.matchup.targetRiderId = this.roster[0]?.id ?? null;
      this.matchup.chaserRiderId = this.roster[1]?.id ?? null;
    }

    this.watching = this.buildWatchingAthlete();
    this.groups = this.buildDefaultGroups();
    this.syncPensFromMatchup();
    if (typeof prefs?.wPrimeKj === 'number' && prefs.wPrimeKj >= 5 && prefs.wPrimeKj <= 50) {
      this.wPrimeMaxJ = Math.round(prefs.wPrimeKj * 1000);
      this.wPrimeBalJ = this.wPrimeMaxJ;
    }
    if (typeof prefs?.cpWatts === 'number' && prefs.cpWatts >= 80 && prefs.cpWatts <= 600) {
      this.cpWattsOverride = Math.round(prefs.cpWatts);
    }
    this.applyZwiftRoute({ name: "Watopia's Waistband" });
  }

  private buildDefaultRoster(): RosterRider[] {
    return [
      {
        id: 100401,
        name: 'TARGET RIDER (PEN D)',
        pen: 'D',
        status: 'Ready',
        powerW: 195,
        wkg: 2.6,
        speedKmh: 33.0,
        distanceM: 0,
        weightKg: 75,
      },
      {
        id: 100301,
        name: 'CHASER RIDER (PEN C)',
        pen: 'C',
        status: 'Ready',
        powerW: 230,
        wkg: 3.1,
        speedKmh: 38.0,
        distanceM: 0,
        weightKg: 74,
      },
    ];
  }

  public getRoster(): RosterRider[] {
    return [...this.roster];
  }

  public addRosterRider(rider: Partial<RosterRider> & { id: number }): RosterRider {
    const existing = this.roster.find((r) => r.id === rider.id);
    if (existing) {
      Object.assign(existing, rider);
      this.store?.saveRoster(this.roster);
      return existing;
    }
    const created: RosterRider = {
      id: rider.id,
      name: rider.name || `ZWIFT #${rider.id}`,
      pen: (rider.pen || 'C').replace(/^PEN\s+/i, '').toUpperCase(),
      status: rider.status || 'Ready',
      powerW: rider.powerW ?? 0,
      wkg: rider.wkg ?? 0,
      speedKmh: rider.speedKmh ?? 0,
      distanceM: rider.distanceM ?? 0,
      weightKg: rider.weightKg ?? null,
    };
    this.roster.push(created);
    if (!this.matchup.targetRiderId && created.pen === 'D') {
      this.matchup.targetRiderId = created.id;
    } else if (!this.matchup.chaserRiderId && created.pen === 'C') {
      this.matchup.chaserRiderId = created.id;
    }
    this.store?.saveRoster(this.roster);
    this.store?.saveMatchup(this.matchup);
    return created;
  }

  public updateRosterRider(id: number, patch: Partial<RosterRider>): RosterRider | null {
    const found = this.roster.find((r) => r.id === id);
    if (!found) return null;
    if (patch.pen) {
      patch.pen = patch.pen.replace(/^PEN\s+/i, '').toUpperCase();
    }
    Object.assign(found, patch);
    this.syncPensFromMatchup();
    this.store?.saveRoster(this.roster);
    return found;
  }

  public removeRosterRider(id: number): boolean {
    const before = this.roster.length;
    this.roster = this.roster.filter((r) => r.id !== id);
    if (this.matchup.targetRiderId === id) {
      this.matchup.targetRiderId = this.roster.find((r) => r.id !== this.matchup.chaserRiderId)?.id ?? null;
    }
    if (this.matchup.chaserRiderId === id) {
      this.matchup.chaserRiderId = this.roster.find((r) => r.id !== this.matchup.targetRiderId)?.id ?? null;
    }
    if (this.roster.length !== before) {
      this.store?.saveRoster(this.roster);
      this.store?.saveMatchup(this.matchup);
    }
    return this.roster.length !== before;
  }

  public setRoster(riders: RosterRider[]) {
    this.roster = riders;
    this.store?.saveRoster(this.roster);
  }

  private resetLiveGapTracking(clearOverride = false) {
    this.targetBreadcrumbs = [];
    this.chaserBreadcrumbs = [];
    this.prevPairDist = null;
    this.smoothedClosingSecPerKm = null;
    this.liveGapDistanceM = null;
    if (clearOverride) {
      this.manualGapOverride = false;
    }
  }

  public updateMatchup(patch: Partial<MatchupState> & { swap?: boolean; deficitDeltaSec?: number }): ChaseTelemetry {
    const pairingChanged = Boolean(
      patch.swap ||
        (patch.targetRiderId !== undefined && patch.targetRiderId !== this.matchup.targetRiderId) ||
        (patch.chaserRiderId !== undefined && patch.chaserRiderId !== this.matchup.chaserRiderId) ||
        (patch.mode !== undefined && patch.mode !== this.matchup.mode)
    );

    if (patch.swap) {
      const prevTarget = this.matchup.targetRiderId;
      this.matchup.targetRiderId = this.matchup.chaserRiderId;
      this.matchup.chaserRiderId = prevTarget;
    }
    if (patch.targetRiderId !== undefined) this.matchup.targetRiderId = patch.targetRiderId;
    if (patch.chaserRiderId !== undefined) this.matchup.chaserRiderId = patch.chaserRiderId;
    if (patch.mode !== undefined) this.matchup.mode = patch.mode;

    if (pairingChanged) {
      this.resetLiveGapTracking(true);
      if (
        this.isCompetitiveAutoEvent(this.activeEventContext) ||
        (this.config.pacedChaseMode && this.config.fenceDropped)
      ) {
        this.manualOverrideEventId = this.activeEventContext?.eventId ?? -1;
        this.intelligentTargetId = null;
        this.lastIntelligentSwitchMs = 0;
      }
    }

    if (patch.deficitDeltaSec !== undefined) {
      const nextDef = Math.max(0, this.matchup.deficitSec + patch.deficitDeltaSec);
      this.matchup.deficitSec = nextDef;
      this.prevPairDist = null;
      this.manualGapOverride = this.status.source === 'zwift' && this.hasActivePairedLiveGap();
      this.updateConfig({
        startDelayMin: Number((nextDef / 60).toFixed(2)),
        gapSec: nextDef,
        initialGapSec: Math.max(60, nextDef),
      });
    } else if (patch.deficitSec !== undefined) {
      const nextDef = Math.max(0, patch.deficitSec);
      this.matchup.deficitSec = nextDef;
      this.prevPairDist = null;
      this.manualGapOverride = this.status.source === 'zwift' && this.hasActivePairedLiveGap();
      this.updateConfig({
        startDelayMin: Number((nextDef / 60).toFixed(2)),
        gapSec: nextDef,
        initialGapSec: Math.max(60, nextDef),
      });
    }
    this.syncPensFromMatchup();
    this.store?.saveMatchup(this.matchup);
    return this.getTelemetry();
  }

  private syncPensFromMatchup() {
    const target = this.roster.find((r) => r.id === this.matchup.targetRiderId);
    const chaser = this.roster.find((r) => r.id === this.matchup.chaserRiderId);
    const patch: Partial<ChaseConfig> = {};
    if (target) patch.targetPen = `PEN ${target.pen}`;
    if (chaser) patch.chaserPen = `PEN ${chaser.pen}`;
    if (Object.keys(patch).length > 0) {
      this.config = { ...this.config, ...patch };
    }
  }

  public getConfig(): ChaseConfig {
    return { ...this.config };
  }

  public getStatus(): ProviderStatus {
    return { ...this.status };
  }

  public setStatus(patch: Partial<ProviderStatus>) {
    this.status = { ...this.status, ...patch };
    if (patch.zwiftUser !== undefined || patch.source !== undefined) {
      const idRes = resolveWatchedIdentity({
        watchedId: this.watching.id,
        selfId: this.status.zwiftUser?.id ?? null,
        fullName: this.watching.fullName,
        isPacePartnerHint: this.watching.isPacePartner,
      });
      this.watching = { ...this.watching, ...idRes };
    }
  }

  public setMonitorConfigured(configured: boolean) {
    this.hasMonitorConfigured = configured;
  }

  /**
   * Zeros out live rider power/speed/HR/cadence/draft/nearby so fake simulator numbers
   * NEVER appear on screen when Zwift isn't running or the rider isn't riding.
   */
  public setIdleState(message?: string) {
    this.config.powerW = 0;
    this.config.speedKmh = 0;
    this.watching = {
      ...this.watching,
      state: {
        ...this.watching.state,
        power: 0,
        speed: 0,
        heartrate: 0,
        cadence: 0,
        draft: 0,
        grade: 0,
      },
      stats: {
        powerAvg: 0,
        powerMax: 0,
        speedAvg: 0,
      },
    };
    this.nearby = [];
    this.peloton = null;
    this.tacticalAlerts = [];
    this.prevClosestAheadM = null;
    this.prevClosestAheadId = null;
    if (message !== undefined) {
      this.status = {
        ...this.status,
        message,
        lastUpdateTs: Date.now(),
      };
    }
  }

  public updateConfig(
    patch: Partial<ChaseConfig>,
    options?: { manualGap?: boolean }
  ): ChaseTelemetry {
    if (options?.manualGap && patch.gapSec !== undefined) {
      this.manualGapOverride = true;
      this.prevPairDist = null;
    }
    const next = { ...this.config, ...patch };
    if (patch.startDelayMin !== undefined && patch.initialGapSec === undefined) {
      next.initialGapSec = Math.max(60, patch.startDelayMin * 60);
    }
    if (patch.courseKmLocked === true && patch.courseKm !== undefined && patch.courseTotalKm === undefined) {
      next.courseTotalKm = Math.max(0.5, patch.courseKm);
    }
    if (
      patch.courseKmLocked === false &&
      patch.courseKm === undefined &&
      this.config.detectedRouteKm &&
      this.config.detectedRouteKm > 0
    ) {
      next.courseTotalKm = this.config.detectedRouteKm;
      next.courseKm = this.config.detectedRouteKm;
    }
    if (patch.catchMarginKm !== undefined) {
      next.catchMarginKm = Math.max(0, Math.min(50, Number(patch.catchMarginKm) || 0));
    }
    if (patch.fenceDropRemainingKm !== undefined) {
      next.fenceDropRemainingKm =
        patch.fenceDropRemainingKm === null
          ? null
          : Math.max(0.5, Math.min(50, Number(patch.fenceDropRemainingKm) || 5));
    }
    if (patch.pacedChaseMode === false) {
      next.fenceDropped = false;
      this.intelligentTargetId = null;
      this.lastIntelligentSwitchMs = 0;
      this.competitorTrackerState = createCompetitorTrackerState();
      if (this.manualOverrideEventId === -1) {
        this.manualOverrideEventId = null;
      }
      if (this.preEventChaseSnapshot && this.preEventChaseSnapshot.eventId === null) {
        this.restorePreEventSnapshot(false);
        next.pacedChaseMode = false;
        next.fenceDropped = false;
      }
    } else if (patch.fenceDropped === true) {
      if (next.pacedChaseMode) {
        this.capturePreEventSnapshot(this.activeEventContext?.eventId ?? null);
        next.fenceDropped = true;
      } else {
        // Safeguard: generic Chase events without pacedChaseMode cannot latch fenceDropped
        next.fenceDropped = false;
      }
    } else if (patch.fenceDropped === false) {
      next.fenceDropped = false;
      this.intelligentTargetId = null;
      this.lastIntelligentSwitchMs = 0;
      this.competitorTrackerState = createCompetitorTrackerState();
      if (this.manualOverrideEventId === -1) {
        this.manualOverrideEventId = null;
      }
      if (this.preEventChaseSnapshot && this.preEventChaseSnapshot.eventId === null) {
        this.restorePreEventSnapshot(true);
      }
    }
    if (
      patch.autoStartEnabled !== undefined ||
      patch.targetStartIso !== undefined ||
      patch.chaserStartIso !== undefined
    ) {
      this.autoStartTriggeredTarget = false;
      this.autoStartTriggeredChaser = false;
    }
    next.gapSec = Math.max(-600, next.gapSec);
    next.courseKm = Math.max(0, next.courseKm);
    next.speedKmh = Math.max(0, Math.min(95, next.speedKmh));
    next.powerW = Math.max(0, Math.min(2000, next.powerW));
    this.config = next;
    if (
      patch.chaserPen !== undefined ||
      patch.targetPen !== undefined ||
      patch.riderWeightKg !== undefined ||
      patch.autoStartEnabled !== undefined ||
      patch.targetStartIso !== undefined ||
      patch.chaserStartIso !== undefined ||
      patch.manualPenTimesLocked !== undefined ||
      patch.courseTotalKm !== undefined ||
      patch.courseKm !== undefined ||
      patch.courseKmLocked !== undefined ||
      patch.catchMarginKm !== undefined ||
      patch.manualPenLeaders !== undefined ||
      patch.pacedChaseMode !== undefined ||
      patch.fenceDropRemainingKm !== undefined ||
      patch.paused !== undefined ||
      patch.elapsedSec !== undefined
    ) {
      this.store?.savePreferences({
        chaserPen: next.chaserPen,
        targetPen: next.targetPen,
        riderWeightKg: next.riderWeightKg,
        autoStartEnabled: next.autoStartEnabled,
        targetStartIso: next.targetStartIso,
        chaserStartIso: next.chaserStartIso,
        manualPenTimesLocked: next.manualPenTimesLocked,
        courseTotalKm: next.courseTotalKm,
        courseKm: next.courseKm,
        courseKmLocked: next.courseKmLocked,
        catchMarginKm: next.catchMarginKm,
        manualPenLeaders: next.manualPenLeaders,
        pacedChaseMode: next.pacedChaseMode,
        fenceDropRemainingKm: next.fenceDropRemainingKm,
        chasePaused: next.paused,
        chaseElapsedSec: next.elapsedSec,
      });
    }
    this.syncDefaultGroupsFromConfig();
    return this.getTelemetry();
  }

  public nudgeGap(deltaSec: number): ChaseTelemetry {
    this.manualGapOverride = true;
    this.prevPairDist = null;
    return this.updateConfig({
      gapSec: Number((this.config.gapSec + deltaSec).toFixed(1)),
    });
  }

  public togglePause(force?: boolean): ChaseTelemetry {
    const paused = force !== undefined ? force : !this.config.paused;
    return this.updateConfig({ paused });
  }

  public reset(): ChaseTelemetry {
    const resetGap = Math.max(60, this.config.startDelayMin * 60);
    this.resetLiveGapTracking(true);
    this.segmentTiming.handleContextChange('RESET');
    this.invalidatePbCache();
    this.autoStartTriggeredTarget = false;
    this.autoStartTriggeredChaser = false;
    return this.updateConfig({
      gapSec: resetGap,
      initialGapSec: resetGap,
      courseKm: this.config.courseTotalKm,
      elapsedSec: 0,
      paused: true,
    });
  }

  /**
   * Returns prioritized Zwift rider IDs to poll on every live telemetry cycle:
   * matchup target & chaser first, then all riders in the target & chaser pens,
   * then any remaining roster riders (capped at 12).
   */
  public getActivePollRiderIds(maxCount = 12): number[] {
    const ordered: number[] = [];
    const seen = new Set<number>();
    const add = (id: number | null | undefined) => {
      if (id && id > 0 && !seen.has(id) && ordered.length < maxCount) {
        seen.add(id);
        ordered.push(id);
      }
    };

    add(this.matchup.targetRiderId);
    add(this.matchup.chaserRiderId);

    const targetPenClean = this.config.targetPen.replace(/^PEN\s+/i, '').trim().toUpperCase();
    const chaserPenClean = this.config.chaserPen.replace(/^PEN\s+/i, '').trim().toUpperCase();
    for (const r of this.roster) {
      const pen = r.pen.replace(/^PEN\s+/i, '').trim().toUpperCase();
      if (pen === targetPenClean || pen === chaserPenClean) {
        add(r.id);
      }
    }
    for (const r of this.roster) {
      add(r.id);
    }
    return ordered;
  }

  private lastAutoLeaderByPen = new Map<string, { riderId: number; challengerId?: number; challengerStreak: number }>();
  private resetStreakByRider = new Map<number, number>();

  private resolveEffectiveDistanceM(sample: LiveRiderSample): number {
    if (
      sample.eventDistanceM !== undefined &&
      Number.isFinite(sample.eventDistanceM) &&
      sample.eventDistanceM > 0
    ) {
      return sample.eventDistanceM;
    }
    return sample.distanceM;
  }

  private isOppositeDirection(a: LiveRiderSample, b: LiveRiderSample): boolean {
    if (a.reverse !== undefined && b.reverse !== undefined && a.reverse !== b.reverse) {
      return true;
    }
    if (a.headingDeg !== undefined && b.headingDeg !== undefined) {
      const diff = Math.abs(((a.headingDeg - b.headingDeg + 540) % 360) - 180);
      if (diff > 110) return true;
    }
    return false;
  }

  /**
   * Records a live Zwift PlayerState sample for a rider in memory and updates
   * their roster card without churning state.json on disk.
   */
  public recordLiveRiderState(sample: LiveRiderSample) {
    const prev = this.liveRiders.get(sample.riderId);
    const rawEffectiveDist = this.resolveEffectiveDistanceM(sample);

    // Reject duplicate-timestamp and out-of-order (older timestamp or older ride clock) packets
    if (prev) {
      if (sample.updatedAtMs <= prev.updatedAtMs) {
        return;
      }
      if (
        sample.timeSec > 0 &&
        prev.timeSec > 0 &&
        sample.timeSec < prev.timeSec - 2 &&
        rawEffectiveDist > 300
      ) {
        return;
      }
    }

    let acceptedDist = rawEffectiveDist;

    if (prev && prev.distanceM > 0 && Number.isFinite(rawEffectiveDist)) {
      const dtSec = Math.max(0.2, (sample.updatedAtMs - prev.updatedAtMs) / 1000);
      const maxPlausibleAdvanceM = Math.max(350, dtSec * 35); // <= 126 km/h + margin
      const deltaM = rawEffectiveDist - prev.distanceM;

      if (deltaM > maxPlausibleAdvanceM) {
        // Reject impossible single-sample forward teleport jump; keep last valid distance
        acceptedDist = prev.distanceM;
      } else if (deltaM < -200) {
        // Only accept large backward reset after 3 consecutive samples near start (< 300m)
        if (rawEffectiveDist <= 300) {
          const streak = (this.resetStreakByRider.get(sample.riderId) ?? 0) + 1;
          this.resetStreakByRider.set(sample.riderId, streak);
          if (streak < 3) {
            acceptedDist = prev.distanceM;
          } else {
            this.resetStreakByRider.delete(sample.riderId);
          }
        } else {
          // Single-sample backward jump or lap-wrap glitch: preserve previous cumulative progress
          acceptedDist = prev.distanceM;
        }
      } else {
        this.resetStreakByRider.delete(sample.riderId);
      }
    }

    const normalized: LiveRiderSample = {
      ...sample,
      distanceM: acceptedDist,
    };
    this.liveRiders.set(sample.riderId, normalized);
    const found = this.roster.find((r) => r.id === sample.riderId);
    if (found) {
      const weight = found.weightKg || 75;
      found.status = 'Riding';
      found.powerW = Math.round(sample.powerW);
      found.speedKmh = Number(sample.speedKmh.toFixed(1));
      found.wkg = Number((sample.powerW / weight).toFixed(2));
      if (acceptedDist > 0 || found.distanceM === 0) {
        found.distanceM = Math.round(acceptedDist);
      }
    }
  }

  public markRiderOffline(riderId: number) {
    this.liveRiders.delete(riderId);
    const found = this.roster.find((r) => r.id === riderId);
    if (found && found.status === 'Riding') {
      found.status = found.distanceM > 0 ? 'Finished' : 'Ready';
      found.powerW = 0;
      found.wkg = 0;
      found.speedKmh = 0;
    }
  }

  public hasActivePairedLiveGap(nowMs = Date.now()): boolean {
    return nowMs - this.lastPairedGapUpdateMs <= 6000;
  }

  private pushBreadcrumb(crumbs: DistanceBreadcrumb[], distanceM: number, tsMs: number) {
    if (!Number.isFinite(distanceM) || distanceM < 0) return;
    if (crumbs.length > 0) {
      const last = crumbs[crumbs.length - 1];
      // Reject backward/out-of-order samples instead of wiping valid timing history;
      // only reset when a genuine new ride/event restart occurs near 0m.
      if (distanceM < last.distanceM - 200) {
        if (distanceM <= 150 && last.distanceM > 1500) {
          crumbs.length = 0;
        } else {
          return;
        }
      } else if (distanceM < last.distanceM + 3) {
        return;
      }
    }
    crumbs.push({ distanceM, tsMs });
    if (crumbs.length > 2400) {
      crumbs.shift();
    }
  }

  private resolveLiveSide(
    role: 'target' | 'chaser',
    nowMs: number
  ): (LiveRiderSample & { riderCount: number }) | null {
    const MAX_AGE_MS = 20_000;
    const isFresh = (s: LiveRiderSample | undefined): s is LiveRiderSample =>
      Boolean(s && nowMs - s.updatedAtMs <= MAX_AGE_MS);

    const selectedId =
      role === 'target' ? this.matchup.targetRiderId : this.matchup.chaserRiderId;

    const penClean = (role === 'target' ? this.config.targetPen : this.config.chaserPen)
      .replace(/^PEN\s+/i, '')
      .trim()
      .toUpperCase();

    // CRITICAL: Designated ride leader takes strict precedence in BOTH Matchup and Pen vs Pen modes.
    // Never silently replace the designated leader with another pen's leader, nearest rider, or highest-distance rider.
    const designatedManualId = this.config.manualPenLeaders?.[penClean] ?? null;
    const authoritativeId =
      designatedManualId !== null
        ? designatedManualId
        : this.matchup.mode === 'Matchup'
          ? selectedId
          : null;

    if (authoritativeId !== null) {
      const sample = this.liveRiders.get(authoritativeId);
      if (isFresh(sample)) {
        return { ...sample, riderCount: 1 };
      }
      // If watching this exact designated rider and watching state is fresh, use watching state
      if (this.watching.id === authoritativeId && (this.watching.state.speed > 0 || this.watching.state.power > 0)) {
        return {
          riderId: authoritativeId,
          distanceM: Math.round(this.watching.state.distanceKm * 1000),
          speedKmh: this.watching.state.speed,
          powerW: this.watching.state.power,
          timeSec: this.watching.state.elapsedSec,
          eventSubgroupId: this.watching.state.eventSubgroupId,
          updatedAtMs: nowMs,
          riderCount: 1,
        };
      }
      return null;
    }

    // Auto Pen vs Pen mode (only when no designated ride leader is set)
    const activeSubgroupId = this.watching.state.eventSubgroupId;
    const refSample =
      this.watching.id > 0 ? this.liveRiders.get(this.watching.id) : undefined;

    const penSamples: LiveRiderSample[] = [];
    const seenIds = new Set<number>();
    for (const r of this.roster) {
      const rPen = r.pen.replace(/^PEN\s+/i, '').trim().toUpperCase();
      if (rPen !== penClean) continue;
      const s = this.liveRiders.get(r.id);
      if (isFresh(s)) {
        // Reject opposing-direction riders when direction/heading is available
        if (refSample && isFresh(refSample) && this.isOppositeDirection(s, refSample)) {
          continue;
        }
        // If active event subgroup is known for both sides and rider belongs to a different event subgroup
        // without explicit pen membership in active event, skip mismatched subgroup
        if (
          activeSubgroupId &&
          activeSubgroupId > 0 &&
          s.eventSubgroupId &&
          s.eventSubgroupId > 0 &&
          role === 'chaser' &&
          s.eventSubgroupId !== activeSubgroupId &&
          this.activeEventContext?.subgroups?.some((sg) => sg.subgroupId === s.eventSubgroupId)
        ) {
          continue;
        }
        penSamples.push(s);
        seenIds.add(r.id);
      }
    }
    const watchPenClean = (this.watching.pen || '').replace(/^PEN\s+/i, '').trim().toUpperCase();
    if (this.watching.id > 0 && !seenIds.has(this.watching.id) && (watchPenClean === penClean || (role === 'chaser' && !watchPenClean))) {
      const ws = this.liveRiders.get(this.watching.id);
      if (isFresh(ws)) {
        penSamples.push(ws);
      } else if (this.watching.state.speed > 0 || this.watching.state.power > 0) {
        penSamples.push({
          riderId: this.watching.id,
          distanceM: Math.round(this.watching.state.distanceKm * 1000),
          speedKmh: this.watching.state.speed,
          powerW: this.watching.state.power,
          timeSec: this.watching.state.elapsedSec,
          updatedAtMs: nowMs,
        });
      }
    }

    if (penSamples.length === 0) {
      const fallback = selectedId ? this.liveRiders.get(selectedId) : undefined;
      return isFresh(fallback) ? { ...fallback, riderCount: 1 } : null;
    }

    // Prefer actively moving riders when available; otherwise riders with recorded distance
    const moving = penSamples.filter((s) => s.speedKmh > 1);
    const pool = moving.length > 0 ? moving : penSamples.filter((s) => s.distanceM > 0);
    const active = pool.length > 0 ? pool : penSamples;

    // Front of the pen (highest distance) with leader-switch hysteresis
    active.sort((a, b) => b.distanceM - a.distanceM);
    const topChallenger = active[0];
    const hysteresisState = this.lastAutoLeaderByPen.get(penClean);
    let lead = topChallenger;
    if (hysteresisState) {
      const currentLeaderSample = active.find((s) => s.riderId === hysteresisState.riderId);
      if (currentLeaderSample) {
        const leadGapM = topChallenger.distanceM - currentLeaderSample.distanceM;
        if (topChallenger.riderId !== currentLeaderSample.riderId && leadGapM < 25) {
          lead = currentLeaderSample;
          this.lastAutoLeaderByPen.set(penClean, { riderId: currentLeaderSample.riderId, challengerStreak: 0 });
        } else if (topChallenger.riderId !== currentLeaderSample.riderId) {
          const nextStreak =
            hysteresisState.challengerId === topChallenger.riderId
              ? hysteresisState.challengerStreak + 1
              : 1;
          if (nextStreak < 2) {
            lead = currentLeaderSample;
            this.lastAutoLeaderByPen.set(penClean, {
              riderId: currentLeaderSample.riderId,
              challengerId: topChallenger.riderId,
              challengerStreak: nextStreak,
            });
          } else {
            this.lastAutoLeaderByPen.set(penClean, { riderId: topChallenger.riderId, challengerStreak: 0 });
          }
        }
      } else {
        this.lastAutoLeaderByPen.set(penClean, { riderId: topChallenger.riderId, challengerStreak: 0 });
      }
    } else {
      this.lastAutoLeaderByPen.set(penClean, { riderId: topChallenger.riderId, challengerStreak: 0 });
    }

    const frontPack = active.filter((s) => lead.distanceM - s.distanceM <= 150);

    const avgDist =
      frontPack.reduce((sum, s) => sum + s.distanceM, 0) / frontPack.length;
    const avgSpeed =
      frontPack.reduce((sum, s) => sum + s.speedKmh, 0) / frontPack.length;
    const avgPower =
      frontPack.reduce((sum, s) => sum + s.powerW, 0) / frontPack.length;

    return {
      riderId: lead.riderId,
      distanceM: avgDist,
      speedKmh: Number(avgSpeed.toFixed(1)),
      powerW: Math.round(avgPower),
      timeSec: lead.timeSec,
      worldTime: lead.worldTime,
      eventSubgroupId: lead.eventSubgroupId,
      x: lead.x,
      z: lead.z,
      updatedAtMs: lead.updatedAtMs,
      riderCount: active.length,
    };
  }

  public setNetSyncStatus(status: NetSyncStatus) {
    this.netSyncStatus = { ...status };
  }

  public clearNetChaseSync() {
    this.lastNetChaseUpdateMs = 0;
    if (this.liveGapSource === 'net') {
      this.liveGapSource = 'pace';
    }
  }

  /**
   * High-precision 1Hz Chase Race time tracking fed directly by Live Net-Connect
   * (Target Pen computer <-> Chaser Pen computer over the internet).
   * Uses the exact Virtual Timing Gate (distance breadcrumb interpolator) + live speed closing rate.
   */
  public ingestNetChasePair(
    target: {
      name: string;
      distanceM: number;
      speedKmh: number;
      powerW: number;
      elapsedSec: number;
      riderCount: number;
    },
    chaser: {
      name: string;
      distanceM: number;
      speedKmh: number;
      powerW: number;
      elapsedSec: number;
      riderCount: number;
    },
    nowMs = Date.now()
  ) {
    if (this.config.paused) return;

    this.pushBreadcrumb(this.targetBreadcrumbs, target.distanceM, nowMs);
    this.pushBreadcrumb(this.chaserBreadcrumbs, chaser.distanceM, nowMs);

    this.liveTargetSpeedKmh = target.speedKmh;
    this.liveChaserSpeedKmh = chaser.speedKmh;

    if (chaser.speedKmh > 0) this.config.speedKmh = chaser.speedKmh;
    if (chaser.powerW > 0) this.config.powerW = chaser.powerW;

    // Live closing rate (sec/km) from exact Target vs Chaser speed
    if (chaser.speedKmh > 2 && target.speedKmh > 2) {
      const rawClosing = Math.max(
        -120,
        Math.min(120, 3600 / target.speedKmh - 3600 / chaser.speedKmh)
      );
      this.smoothedClosingSecPerKm =
        this.smoothedClosingSecPerKm === null
          ? rawClosing
          : this.smoothedClosingSecPerKm * 0.65 + rawClosing * 0.35;
      this.config.closingSecPerKm = Number(this.smoothedClosingSecPerKm.toFixed(1));
    } else if (chaser.speedKmh > 2 && target.speedKmh <= 2) {
      this.config.closingSecPerKm = Number(Math.min(120, 3600 / chaser.speedKmh).toFixed(1));
    } else if (chaser.speedKmh <= 2 && target.speedKmh > 2) {
      this.config.closingSecPerKm = Number((-Math.min(120, 3600 / target.speedKmh)).toFixed(1));
    }

    const distGapM = target.distanceM - chaser.distanceM;
    const refSpeedMps =
      target.speedKmh > 5
        ? target.speedKmh / 3.6
        : chaser.speedKmh > 5
          ? chaser.speedKmh / 3.6
          : 9.5;

    let computedGapSec: number;
    if (distGapM >= 0) {
      const tPassed = interpolateTimeAtDistance(this.targetBreadcrumbs, chaser.distanceM);
      computedGapSec = tPassed !== null ? Math.max(0, (nowMs - tPassed) / 1000) : distGapM / refSpeedMps;
    } else {
      const cPassed = interpolateTimeAtDistance(this.chaserBreadcrumbs, target.distanceM);
      computedGapSec = cPassed !== null ? -Math.max(0, (nowMs - cPassed) / 1000) : distGapM / refSpeedMps;
    }

    if (!this.manualGapOverride) {
      this.config.gapSec = Number(Math.max(-600, computedGapSec).toFixed(2));
    }
    this.liveGapDistanceM = Math.round(distGapM);
    this.liveGapSource = 'net';
    this.lastPairedGapUpdateMs = nowMs;
    this.lastNetChaseUpdateMs = nowMs;

    this.groups = [
      {
        id: 'pen-target',
        label: this.config.targetPen,
        pen: this.config.targetPen,
        size: target.riderCount,
        speedKmh: target.speedKmh,
        powerW: target.powerW,
        wkg: null,
        gapSec: 0,
        intervalSec: 0,
        distanceRemainingKm: Number(
          Math.max(
            0,
            this.config.courseKm - (this.config.gapSec / 3600) * Math.max(5, target.speedKmh)
          ).toFixed(2)
        ),
        watching: false,
      },
      {
        id: 'pen-chaser',
        label: this.config.chaserPen,
        pen: this.config.chaserPen,
        size: chaser.riderCount,
        speedKmh: chaser.speedKmh,
        powerW: chaser.powerW,
        wkg:
          this.config.riderWeightKg && this.config.riderWeightKg > 0
            ? Number((chaser.powerW / this.config.riderWeightKg).toFixed(2))
            : null,
        gapSec: Math.max(0, Number(this.config.gapSec.toFixed(1))),
        intervalSec: Math.max(0, Number(this.config.gapSec.toFixed(1))),
        distanceRemainingKm: this.config.courseKm,
        watching: true,
      },
    ];
  }

  /**
   * Recomputes the live chase gap, closing rate, and gap distance from real Zwift
   * PlayerState telemetry for Target & Chaser (supporting both Matchup and Pen vs Pen).
   */
  public recomputeLiveGap(nowMs = Date.now()) {
    // When Live Net-Connect has an active 1Hz Target <-> Chaser feed (<6s fresh), prefer it over slow Zwift REST!
    if (this.lastNetChaseUpdateMs > 0 && nowMs - this.lastNetChaseUpdateMs <= 6_000) {
      return;
    }
    if (this.status.source !== 'zwift') return;

    // Mode B: distance-based fence release ONLY when pacedChaseMode is explicitly enabled
    // and fresh, valid route progress/remaining distance is available.
    if (
      this.config.pacedChaseMode === true &&
      !this.config.fenceDropped &&
      typeof this.config.fenceDropRemainingKm === 'number' &&
      this.config.fenceDropRemainingKm > 0 &&
      this.status.connected &&
      this.routeMeta.routeProgressTotalKm !== null &&
      this.routeMeta.routeProgressKm !== null &&
      this.routeMeta.routeProgressTotalKm > 0 &&
      this.routeMeta.routeProgressKm > 0
    ) {
      const remainingKm = this.routeMeta.routeProgressTotalKm - this.routeMeta.routeProgressKm;
      if (remainingKm > 0 && remainingKm <= this.config.fenceDropRemainingKm) {
        this.capturePreEventSnapshot(this.activeEventContext?.eventId ?? null);
        this.config.fenceDropped = true;
      }
    }

    if (this.isIntelligentTargetingActive()) {
      this.recomputeIntelligentTargetGap(nowMs);
      return;
    }

    const auto = computeAutoTimerPhase(this.config, this.matchup.deficitSec, nowMs);
    if (auto.racePhase === 'PRE_TARGET') {
      this.resetLiveGapTracking(false);
      return;
    }

    const target = this.resolveLiveSide('target', nowMs);
    const chaser = this.resolveLiveSide('chaser', nowMs);

    // While Target is out on course and Chaser is still waiting in the pen,
    // record Target's distance breadcrumbs so the virtual timing gate is warm at Chaser rollout!
    if (auto.racePhase === 'TARGET_OUT_CHASER_WAITING') {
      if (target && target.distanceM > 0) {
        this.pushBreadcrumb(this.targetBreadcrumbs, target.distanceM, nowMs);
        this.liveGapDistanceM = Math.round(target.distanceM);
        this.liveTargetSpeedKmh = target.speedKmh;
      }
      this.prevPairDist = null;
      return;
    }

    if (this.config.paused) return;

    // Guard against accidentally selecting the exact same rider on both sides
    if (
      !target ||
      !chaser ||
      (this.matchup.mode === 'Matchup' && target.riderId === chaser.riderId)
    ) {
      this.prevPairDist = null;
      if (chaser) {
        this.liveChaserSpeedKmh = chaser.speedKmh;
        if (chaser.speedKmh > 0) this.config.speedKmh = chaser.speedKmh;
        if (chaser.powerW > 0) this.config.powerW = chaser.powerW;
      } else if (this.watching.state.speed > 0 || this.watching.state.power > 0) {
        this.liveChaserSpeedKmh = this.watching.state.speed;
        if (this.watching.state.speed > 0) this.config.speedKmh = this.watching.state.speed;
        if (this.watching.state.power > 0) this.config.powerW = this.watching.state.power;
      } else {
        this.liveChaserSpeedKmh = null;
      }
      this.liveTargetSpeedKmh = target ? target.speedKmh : null;
      return;
    }

    // Both Target and Chaser are live in Zwift!
    this.pushBreadcrumb(this.targetBreadcrumbs, target.distanceM, nowMs);
    this.pushBreadcrumb(this.chaserBreadcrumbs, chaser.distanceM, nowMs);

    this.liveTargetSpeedKmh = target.speedKmh;
    this.liveChaserSpeedKmh = chaser.speedKmh;

    // Keep chase engine chaser speed & power aligned when actively pedaling (never clobber configured pace with 0 while stopped)
    if (chaser.speedKmh > 1) {
      this.config.speedKmh = chaser.speedKmh;
    }
    if (chaser.powerW > 0) {
      this.config.powerW = chaser.powerW;
    }

    // Update live closing rate (sec/km) from Target vs Chaser speed
    if (chaser.speedKmh > 2 && target.speedKmh > 2) {
      const rawClosing = Math.max(
        -120,
        Math.min(120, 3600 / target.speedKmh - 3600 / chaser.speedKmh)
      );
      this.smoothedClosingSecPerKm =
        this.smoothedClosingSecPerKm === null
          ? rawClosing
          : this.smoothedClosingSecPerKm * 0.7 + rawClosing * 0.3;
      this.config.closingSecPerKm = Number(this.smoothedClosingSecPerKm.toFixed(1));
    } else if (chaser.speedKmh > 2 && target.speedKmh <= 2) {
      // Target stopped, chaser closing at full speed
      const closingFast = Math.min(120, 3600 / chaser.speedKmh);
      this.smoothedClosingSecPerKm =
        this.smoothedClosingSecPerKm === null
          ? closingFast
          : this.smoothedClosingSecPerKm * 0.7 + closingFast * 0.3;
      this.config.closingSecPerKm = Number(this.smoothedClosingSecPerKm.toFixed(1));
    } else if (chaser.speedKmh <= 2 && target.speedKmh > 2) {
      const widening = -Math.min(120, 3600 / target.speedKmh);
      this.smoothedClosingSecPerKm =
        this.smoothedClosingSecPerKm === null
          ? widening
          : this.smoothedClosingSecPerKm * 0.7 + widening * 0.3;
      this.config.closingSecPerKm = Number(this.smoothedClosingSecPerKm.toFixed(1));
    }

    const deficit = Math.max(0, this.matchup.deficitSec);
    const sameEvent = Boolean(
      target.eventSubgroupId &&
        chaser.eventSubgroupId &&
        target.eventSubgroupId > 0 &&
        chaser.eventSubgroupId > 0
    );
    const timeDiffConsistent =
      target.timeSec > 0 &&
      chaser.timeSec > 0 &&
      Math.abs(target.timeSec - chaser.timeSec - deficit) <= 300;
    const distPlausible =
      target.distanceM > 0 &&
      chaser.distanceM > 0 &&
      Math.abs(target.distanceM - chaser.distanceM) <= Math.max(18_000, deficit * 22);

    const useRoadGap =
      !this.manualGapOverride &&
      target.distanceM > 0 &&
      chaser.distanceM > 0 &&
      (sameEvent || timeDiffConsistent || (distPlausible && target.timeSec > 0 && chaser.timeSec > 0 && Math.abs(target.timeSec - chaser.timeSec) <= Math.max(900, deficit + 300)));

    const targetAvgMps =
      target.timeSec >= 20 && target.distanceM >= 50
        ? Math.max(3.5, Math.min(18, target.distanceM / target.timeSec))
        : null;
    const liveRefSpeedMps =
      target.speedKmh > 5
        ? target.speedKmh / 3.6
        : chaser.speedKmh > 5
          ? chaser.speedKmh / 3.6
          : targetAvgMps ?? 9.5;
    const roadRefSpeedMps =
      target.speedKmh > 5 || chaser.speedKmh > 5
        ? liveRefSpeedMps
        : targetAvgMps ?? liveRefSpeedMps;

    // Physical 3D proximity check: if Target and Chaser are literally riding side-by-side / within 150m
    // in the same world, use true physical separation so warm-up odometer offsets NEVER say you're minutes behind!
    const hasBothCoords =
      target.x !== undefined &&
      target.z !== undefined &&
      chaser.x !== undefined &&
      chaser.z !== undefined &&
      !(target.x === 0 && target.z === 0) &&
      !(chaser.x === 0 && chaser.z === 0);
    const physicalSepM = hasBothCoords
      ? Math.hypot((target.x! - chaser.x!) / 100, (target.z! - chaser.z!) / 100)
      : Infinity;

    // Physical 3D proximity check: ONLY when travelling in the same direction AND race progress gap is <= 350m,
    // so opposing-direction pass-bys on out-and-back routes like Tempus Fugit NEVER collapse the chase gap!
    const oppositeHeading = this.isOppositeDirection(target, chaser);
    const progressDiffM = Math.abs(target.distanceM - chaser.distanceM);
    const sameProgressWindow =
      (target.distanceM === 0 && chaser.distanceM === 0) || progressDiffM <= 350;

    if (!this.manualGapOverride && physicalSepM <= 150 && !oppositeHeading && sameProgressWindow) {
      const nearbyTarget = this.nearby.find((r) => r.athleteId === target.riderId);
      let signedDistM = physicalSepM;
      if (nearbyTarget) {
        signedDistM =
          nearbyTarget.gapMeters !== undefined
            ? nearbyTarget.gapMeters
            : -nearbyTarget.gapSec * liveRefSpeedMps;
      } else if (physicalSepM <= 6) {
        signedDistM = 0;
      }
      const proxGapSec = Math.abs(signedDistM) <= 5 ? 0 : signedDistM / liveRefSpeedMps;
      this.config.gapSec = Number(Math.max(-600, proxGapSec).toFixed(1));
      this.liveGapDistanceM = Math.round(signedDistM);
      this.liveGapSource = 'road';
    } else if (useRoadGap) {
      const distGapM = target.distanceM - chaser.distanceM;
      let computedGapSec: number;
      let usedBreadcrumb = false;

      if (distGapM >= 0) {
        const targetPassedTs = interpolateTimeAtDistance(
          this.targetBreadcrumbs,
          chaser.distanceM
        );
        if (targetPassedTs !== null) {
          computedGapSec = Math.max(0, (nowMs - targetPassedTs) / 1000);
          usedBreadcrumb = true;
        } else {
          computedGapSec = distGapM / roadRefSpeedMps;
        }
      } else {
        const chaserPassedTs = interpolateTimeAtDistance(
          this.chaserBreadcrumbs,
          target.distanceM
        );
        if (chaserPassedTs !== null) {
          computedGapSec = -Math.max(0, (nowMs - chaserPassedTs) / 1000);
          usedBreadcrumb = true;
        } else {
          const chaserRefMps =
            chaser.speedKmh > 5 ? chaser.speedKmh / 3.6 : roadRefSpeedMps;
          computedGapSec = distGapM / chaserRefMps;
        }
      }

      const nextGap =
        usedBreadcrumb || this.liveGapSource !== 'road'
          ? computedGapSec
          : this.config.gapSec * 0.35 + computedGapSec * 0.65;

      this.config.gapSec = Math.max(-600, Number(nextGap.toFixed(1)));
      this.liveGapDistanceM = Math.round(distGapM);
      this.liveGapSource = 'road';
    } else {
      // Delta-distance tracking anchored to current gapSec (works for warmup offsets & manual nudges!)
      if (this.prevPairDist) {
        const dTargetM = Math.max(0, target.distanceM - this.prevPairDist.targetM);
        const dChaserM = Math.max(0, chaser.distanceM - this.prevPairDist.chaserM);
        // Guard against single-poll teleport/reset spikes (> 300m in 1.5s)
        if (dTargetM < 300 && dChaserM < 300) {
          const netClosedM = dChaserM - dTargetM;
          const gapDeltaSec = netClosedM / liveRefSpeedMps;
          this.config.gapSec = Math.max(
            -600,
            Number((this.config.gapSec - gapDeltaSec).toFixed(2))
          );
        }
      }
      this.liveGapDistanceM = Math.round(this.config.gapSec * liveRefSpeedMps);
      this.liveGapSource = 'delta';
    }

    this.prevPairDist = { targetM: target.distanceM, chaserM: chaser.distanceM };
    this.lastPairedGapUpdateMs = nowMs;

    // Keep live pen groups updated for RPC / timing views
    this.groups = [
      {
        id: 'pen-target',
        label: this.config.targetPen,
        pen: this.config.targetPen,
        size: target.riderCount,
        speedKmh: target.speedKmh,
        powerW: target.powerW,
        wkg: null,
        gapSec: 0,
        intervalSec: 0,
        distanceRemainingKm: Number(
          Math.max(
            0,
            this.config.courseKm - (this.config.gapSec / 3600) * Math.max(5, target.speedKmh)
          ).toFixed(2)
        ),
        watching: this.watching.id === target.riderId,
      },
      {
        id: 'pen-chaser',
        label: this.config.chaserPen,
        pen: this.config.chaserPen,
        size: chaser.riderCount,
        speedKmh: chaser.speedKmh,
        powerW: chaser.powerW,
        wkg:
          this.config.riderWeightKg && this.config.riderWeightKg > 0
            ? Number((chaser.powerW / this.config.riderWeightKg).toFixed(2))
            : null,
        gapSec: Number(this.config.gapSec.toFixed(1)),
        intervalSec: Number(this.config.gapSec.toFixed(1)),
        distanceRemainingKm: Number(this.config.courseKm.toFixed(2)),
        watching: this.watching.id === chaser.riderId,
      },
    ];
  }

  public setGroups(groups: FsGroup[]) {
    this.groups = groups;
  }

  public setNearby(
    riders: FsNearbyRider[],
    feedKind: NearbyFeedKind = 'live',
    updatedAt = Date.now()
  ) {
    const prevCount = this.nearby.length;
    const prevWasLiveRecent =
      this.nearbyFeedKind === 'live' &&
      updatedAt - this.nearbyUpdatedAt >= 0 &&
      updatedAt - this.nearbyUpdatedAt <= UDP_RIDER_RETENTION_MS;
    this.nearby = riders;
    this.nearbyFeedKind = feedKind;
    this.nearbyUpdatedAt = updatedAt;
    if (feedKind === 'snapshot' && !prevWasLiveRecent) {
      this.peloton = null;
    }
    if (isNearbyDiagEnabled() && (riders.length === 0 || prevCount - riders.length >= 3)) {
      nearbyDiag.record('engine_set_nearby_drop', {
        feedKind,
        prevCount,
        nextCount: riders.length,
        updatedAt,
      });
    }
  }

  private getNearbyForDisplay(now: number): FsNearbyRider[] {
    if (isNearbyFeedFresh(this.nearbyFeedKind, this.nearbyUpdatedAt, now)) {
      return this.nearby;
    }
    if (isNearbyDiagEnabled() && this.nearby.length > 0 && this.status.source !== 'simulator') {
      nearbyDiag.record(
        'engine_feed_expired',
        {
          feedKind: this.nearbyFeedKind,
          ageMs: now - this.nearbyUpdatedAt,
          droppedCount: this.nearby.length,
        },
        'engine_feed_expired'
      );
    }
    return this.status.source === 'simulator' ? this.buildSimulatedNearby() : [];
  }

  private getNearbyForTactics(now: number): FsNearbyRider[] {
    if (
      this.nearbyFeedKind === 'live' &&
      isNearbyFeedFresh('live', this.nearbyUpdatedAt, now)
    ) {
      return this.nearby;
    }
    return this.status.source === 'simulator' ? this.buildSimulatedNearby() : [];
  }

  public setPeloton(summary: PelotonSummary) {
    this.peloton = summary;
  }

  public addChatMessage(msg: { from: string; message: string; ts?: number }) {
    const cleanText = msg.message.trim();
    if (!cleanText) return;
    const now = msg.ts ?? Date.now();
    // Deduplicate identical messages within 5s
    const dup = this.chatMessages.some(
      (c) => c.from === msg.from && c.message === cleanText && Math.abs(now - c.ts) < 5000
    );
    if (dup) return;
    this.chatMessages.push({
      id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
      ts: now,
      from: msg.from || 'Zwifter',
      message: cleanText,
    });
    if (this.chatMessages.length > 40) {
      this.chatMessages = this.chatMessages.slice(-40);
    }
  }

  public setRouteMeta(patch: Partial<typeof this.routeMeta>) {
    const prevRouteName = this.routeMeta.routeName;
    const nextRouteName = patch.routeName ?? prevRouteName;
    if (patch.routeName && prevRouteName && patch.routeName !== prevRouteName) {
      this.climbingTracker.reset();
    }
    const { climbingM: incomingClimbingM, ...rest } = patch;
    this.routeMeta = { ...this.routeMeta, ...rest };
    if (incomingClimbingM !== undefined && Number.isFinite(incomingClimbingM)) {
      if (this.status.source === 'simulator') {
        this.routeMeta.climbingM = incomingClimbingM;
      } else {
        this.climbingTracker.seedFromFeed(incomingClimbingM, this.watching.id, nextRouteName);
        this.routeMeta.climbingM = this.climbingTracker.getClimbingM();
      }
    }
  }

  public setRouteProgress(riddenKm: number, totalKm: number) {
    if (!Number.isFinite(riddenKm) || !Number.isFinite(totalKm) || totalKm <= 0) return;
    this.routeMeta.routeProgressKm = Math.max(0, Math.min(totalKm, riddenKm));
    this.routeMeta.routeProgressTotalKm = totalKm;
  }

  public getRouteLoopMeta() {
    const activeLeadIn = this.routeMeta.activeLeadInKm || this.routeMeta.leadInFreeRideKm || 0;
    return {
      lap: this.routeMeta.lap,
      lapKm: this.routeMeta.lapKm,
      leadInKm: this.routeMeta.leadInKm,
      leadInFreeRideKm: this.routeMeta.leadInFreeRideKm,
      activeLeadInKm: this.routeMeta.activeLeadInKm,
      currentLap: this.routeMeta.currentLap,
      lastCheckpointAtMs: this.routeMeta.lastCheckpointAtMs,
      lapPhaseOffsetKm: this.lapPhaseOffsetKm,
      checkpointOdometerOffsetKm: this.checkpointOdometerOffsetKm,
      manualRouteLocked: this.manualRouteLocked,
      firstLapKm: Number((this.routeMeta.lapKm + activeLeadIn).toFixed(2)),
    };
  }

  /**
   * Switches active elevation profile & segments cleanly between:
   * - Lap 1 (includeLeadIn=true): 0.00 km (Start Pen Banner) -> leadInKm (Lap Start Banner) -> leadInKm + lapKm (Finish)
   * - Lap 2+ (includeLeadIn=false): 0.00 km (Lap Start Banner) -> lapKm (Finish)
   */
  public setActiveLapMode(lapNumber: number, includeLeadIn: boolean) {
    const cleanLap = Math.max(1, Math.round(lapNumber));
    const desiredLeadIn = includeLeadIn
      ? this.routeMeta.activeLeadInKm || this.routeMeta.leadInFreeRideKm || this.routeMeta.leadInKm
      : 0;
    const currentlyHasLeadIn =
      this.routeMeta.elevationProfile.length > 0 &&
      this.routeMeta.lapKm > 0 &&
      this.routeMeta.elevationProfile[this.routeMeta.elevationProfile.length - 1].km >
        this.routeMeta.lapKm + 0.08;
    const wantLeadIn = desiredLeadIn >= 0.05;

    if (cleanLap === this.routeMeta.currentLap && wantLeadIn === currentlyHasLeadIn) {
      return;
    }

    if (cleanLap !== this.routeMeta.currentLap) {
      this.roadSegmentEvalCache = null;
    }
    this.routeMeta.currentLap = cleanLap;
    if (this.routeMeta.lapProfile.length > 0) {
      const lapSegsAdjusted = this.routeMeta.lapSegments;
      const built = buildRouteWithLeadIn(
        this.routeMeta.lapProfile,
        lapSegsAdjusted,
        wantLeadIn ? desiredLeadIn : 0,
        wantLeadIn ? this.routeMeta.activeLeadInElevM : 0,
        wantLeadIn ? this.routeMeta.leadInEndSegments : [],
        wantLeadIn ? this.routeMeta.leadInSegments : [],
        wantLeadIn ? this.routeMeta.leadInProfile : [],
        this.routeMeta.leadInKm
      );
      this.routeMeta.elevationProfile = built.elevationProfile;
      const customSegs = this.store?.getCustomRouteSegments(this.routeMeta.routeName);
      this.routeMeta.segments = customSegs ?? built.segments;
    }
  }

  public setCustomRouteSegments(segments: RouteSegmentInfo[]): RouteSegmentInfo[] {
    const cleaned: RouteSegmentInfo[] = segments
      .filter(
        (s) =>
          s &&
          typeof s.name === 'string' &&
          Number.isFinite(s.fromKm) &&
          Number.isFinite(s.toKm) &&
          s.toKm > s.fromKm
      )
      .map((s, idx) => {
        const fromKm = Number(Math.max(0, s.fromKm).toFixed(3));
        const toKm = Number(Math.max(fromKm + 0.02, s.toKm).toFixed(3));
        const segType: RouteSegmentInfo['type'] =
          s.type === 'climb' ? 'climb' : s.type === 'segment' ? 'segment' : 'sprint';
        return {
          name: s.name.trim() || `Segment ${idx + 1}`,
          slug:
            (s.slug && s.slug.trim()) ||
            `custom-${s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${idx}`,
          type: segType,
          fromKm,
          toKm,
          lengthM: Math.max(20, Math.round((toKm - fromKm) * 1000)),
          avgIncline: Number.isFinite(s.avgIncline) ? Number(s.avgIncline) : 0,
        };
      })
      .sort((a, b) => a.fromKm - b.fromKm);

    this.routeMeta.segments = cleaned;
    this.roadSegmentEvalCache = null;
    if (this.routeMeta.routeName) {
      this.store?.saveCustomRouteSegments(this.routeMeta.routeName, cleaned);
    }
    return cleaned;
  }

  public resetCustomRouteSegments(): RouteSegmentInfo[] {
    this.roadSegmentEvalCache = null;
    if (this.routeMeta.routeName) {
      this.store?.clearCustomRouteSegments(this.routeMeta.routeName);
    }
    const wantLeadIn =
      this.routeMeta.currentLap <= 1 && (this.routeMeta.activeLeadInKm ?? 0) >= 0.05;
    if (this.routeMeta.lapProfile.length > 0) {
      const lapSegsAdjusted = this.routeMeta.lapSegments;
      const built = buildRouteWithLeadIn(
        this.routeMeta.lapProfile,
        lapSegsAdjusted,
        wantLeadIn ? this.routeMeta.activeLeadInKm : 0,
        wantLeadIn ? this.routeMeta.activeLeadInElevM : 0,
        wantLeadIn ? this.routeMeta.leadInEndSegments : [],
        wantLeadIn ? this.routeMeta.leadInSegments : [],
        wantLeadIn ? this.routeMeta.leadInProfile : [],
        this.routeMeta.leadInKm
      );
      this.routeMeta.segments = built.segments;
    } else {
      this.routeMeta.segments = [];
    }
    return this.routeMeta.segments;
  }

  public setManualRouteLock(locked: boolean) {
    this.manualRouteLocked = locked;
    if (!locked) {
      this.lapPhaseOffsetKm = null;
      this.altTrackHistory = [];
    }
  }

  public nudgeRoutePosition(opts: { deltaKm?: number; resetPhase?: boolean }) {
    if (opts.resetPhase) {
      this.lapPhaseOffsetKm = null;
      this.altTrackHistory = [];
      return;
    }
    if (typeof opts.deltaKm === 'number' && Number.isFinite(opts.deltaKm) && this.routeMeta.lapKm > 0) {
      const lapKm = this.routeMeta.lapKm;
      const base = this.lapPhaseOffsetKm ?? 0;
      this.lapPhaseOffsetKm = Number((((base + opts.deltaKm) % lapKm + lapKm) % lapKm).toFixed(2));
    }
  }

  public applyZwiftRoute(
    query: { id?: number; name?: string; world?: string },
    checkpoint?: number,
    totalCheckpoints?: number,
    isManualOverride = false,
    inEvent = false
  ) {
    // Respect user's explicit Route Picker selection against stale Log.txt / auto detections
    if (!isManualOverride && this.manualRouteLocked) {
      return;
    }
    if (isManualOverride) {
      this.manualRouteLocked = true;
    }

    const resolved = findZwiftRoute({
      ...query,
      world: query.world ?? (isManualOverride ? undefined : this.routeMeta.worldName || undefined),
    });
    if (resolved) {
      const sameRoute = this.routeMeta.routeName === resolved.name;
      const isInAnyEvent = Boolean(
        inEvent ||
          this.status.zwiftUser?.activeEventId ||
          (this.watching.state.eventSubgroupId ?? 0) > 0
      );
      const effectiveLeadIn = isInAnyEvent
        ? resolved.leadInKm
        : resolved.leadInFreeRideKm || resolved.leadInKm;
      const effectiveLeadInElev = isInAnyEvent
        ? resolved.leadInElevationM
        : resolved.leadInElevationFreeRideM || resolved.leadInElevationM;

      const leadInChanged =
        Math.abs((this.routeMeta.activeLeadInKm ?? 0) - effectiveLeadIn) > 0.05;

      this.routeMeta.routeId = resolved.id;
      this.routeMeta.worldName = resolved.world;
      this.routeMeta.routeName = resolved.name;
      this.routeMeta.lap = resolved.lap;
      this.routeMeta.lapKm = resolved.totalKm;
      this.routeMeta.leadInKm = resolved.leadInKm;
      this.routeMeta.leadInFreeRideKm = resolved.leadInFreeRideKm;
      this.routeMeta.leadInElevationM = resolved.leadInElevationM;
      this.routeMeta.leadInElevationFreeRideM = resolved.leadInElevationFreeRideM;
      this.routeMeta.activeLeadInKm = effectiveLeadIn;
      this.routeMeta.activeLeadInElevM = effectiveLeadInElev;
      this.routeMeta.lapSegments = resolved.segments;
      this.routeMeta.leadInSegments = resolved.leadInSegments ?? [];
      this.routeMeta.leadInProfile = resolved.leadInProfile ?? [];
      this.routeMeta.leadInEndSegments = resolved.leadInEndSegments ?? [];
      this.routeMeta.lapProfile = resolved.baselineProfile;
      this.gpsTrack = resolved.gpsTrack ?? [];
      if (!sameRoute || isManualOverride) {
        this.gpsTransform = null;
        this.gpsPosHistory = [];
        this.roadSegmentEvalCache = null;
        this.segmentTiming.handleContextChange('ROUTE_OR_WORLD_CHANGED');
        this.invalidatePbCache();
      }

      if (
        !sameRoute ||
        isManualOverride ||
        leadInChanged ||
        this.routeMeta.elevationProfile.length === 0
      ) {
        this.routeMeta.currentLap = 1;
        if (!sameRoute || isManualOverride) {
          this.routeMeta.routeProgressKm = null;
          this.routeMeta.routeProgressTotalKm = null;
        }
        const built = buildRouteWithLeadIn(
          resolved.baselineProfile,
          resolved.segments,
          effectiveLeadIn,
          effectiveLeadInElev,
          resolved.leadInEndSegments,
          resolved.leadInSegments,
          resolved.leadInProfile,
          resolved.leadInKm
        );
        this.routeMeta.elevationProfile = built.elevationProfile;
        const customSegs = this.store?.getCustomRouteSegments(resolved.name);
        this.routeMeta.segments = customSegs ?? built.segments;
        if (!this.config.courseKmLocked && (!sameRoute || isManualOverride)) {
          this.lastAltSample = null;
          this.altTrackHistory = [];
          this.lapPhaseOffsetKm = null;
          this.checkpointOdometerOffsetKm = null;
          this.routeMeta.lastCheckpointAtMs = 0;
        }
      }
      const newTotalKm = Number((resolved.totalKm + effectiveLeadIn).toFixed(2));
      this.config.detectedRouteKm = newTotalKm;
      if (!this.config.courseKmLocked) { this.config.courseTotalKm = newTotalKm; }
      if (!this.config.courseKmLocked && (!sameRoute || isManualOverride)) {
        const liveRiddenKm = Math.max(0, this.watching.state.distanceKm || 0);
        this.config.courseKm = Number(Math.max(0, newTotalKm - liveRiddenKm).toFixed(2));
      }
    } else if (query.name) {
      const sameRoute = this.routeMeta.routeName === query.name;
      this.routeMeta.routeName = query.name;
      if (!sameRoute) {
        this.routeMeta.routeId = undefined;
        this.routeMeta.worldId = undefined;
        this.roadSegmentEvalCache = null;
        this.segmentTiming.handleContextChange('ROUTE_OR_WORLD_CHANGED');
        this.invalidatePbCache();
        // Clear stale segments & elevation profile from the previous route so old arches never stick!
        const customSegs = this.store?.getCustomRouteSegments(query.name);
        this.routeMeta.segments = customSegs ?? [];
        this.routeMeta.lapSegments = [];
        this.routeMeta.leadInSegments = [];
        this.routeMeta.leadInProfile = [];
        this.routeMeta.leadInEndSegments = [];
        this.routeMeta.elevationProfile = [];
        this.routeMeta.lapProfile = [];
        this.gpsTrack = [];
        this.gpsTransform = null;
        this.gpsPosHistory = [];
        this.routeMeta.routeProgressKm = null;
        this.routeMeta.routeProgressTotalKm = null;
        this.routeMeta.lap = false;
        this.routeMeta.lapKm = 0;
        this.routeMeta.leadInKm = 0;
        this.routeMeta.leadInFreeRideKm = 0;
        this.routeMeta.activeLeadInKm = 0;
        this.routeMeta.activeLeadInElevM = 0;
        this.routeMeta.currentLap = 1;
        this.lastAltSample = null;
        this.altTrackHistory = [];
        this.lapPhaseOffsetKm = null;
        this.checkpointOdometerOffsetKm = null;
        this.routeMeta.lastCheckpointAtMs = 0;
      }
    }

    if (
      checkpoint !== undefined &&
      totalCheckpoints !== undefined &&
      totalCheckpoints > 0
    ) {
      const frac = Math.max(0, Math.min(1, checkpoint / totalCheckpoints));
      // For brand-new uncatalogued Zwift routes, auto-calibrate true total distance directly
      // from live odometer / Zwift checkpoint fraction (e.g. 2.2 km at 22% -> 10.0 km total!)
      if (!resolved && checkpoint >= 2 && frac >= 0.04 && frac <= 0.98) {
        const liveRiddenKm = Math.max(0, this.watching.state.distanceKm || 0);
        if (liveRiddenKm >= 0.3) {
          const inferredTotalKm = Number((liveRiddenKm / frac).toFixed(2));
          if (!this.config.courseKmLocked && inferredTotalKm >= 1 && inferredTotalKm <= 250) {
            this.config.courseTotalKm = inferredTotalKm;
          }
        }
      }
      this.routeMeta.lastCheckpointAtMs = Date.now();
      const liveOdoKm = this.watching.state.distanceKm || 0;
      const cpRiddenKm = this.config.courseTotalKm * frac;
      // Zwift checkpoints sit at uneven road intersections (NOT linear in distance!).
      // For catalogued routes started from 0 km, exact Zwift odometer is far more accurate than checkpoint/total!
      // Only lock a checkpoint offset when uncatalogued OR when rider joined mid-ride with prior warm-up distance.
      const needsOffset =
        !resolved ||
        (liveOdoKm > 0 &&
          (liveOdoKm > this.config.courseTotalKm + 1.2 ||
            Math.abs(liveOdoKm - cpRiddenKm) > 2.2));

      if (!this.config.courseKmLocked && needsOffset) {
        const remaining = Math.max(0, this.config.courseTotalKm * (1 - frac));
        this.config.courseKm = Number(remaining.toFixed(2));
        if (liveOdoKm > 0) {
          this.checkpointOdometerOffsetKm = Number((liveOdoKm - cpRiddenKm).toFixed(3));
        }
      } else if (!this.config.courseKmLocked) {
        this.checkpointOdometerOffsetKm = null;
      }
    }
  }

  private sampleProfileAlt(km: number, useFullFirstLap = false): number {
    const pts =
      useFullFirstLap || this.routeMeta.lapProfile.length === 0
        ? this.routeMeta.elevationProfile
        : this.routeMeta.lapProfile;
    if (pts.length === 0) return 0;
    const total = pts[pts.length - 1].km || this.routeMeta.lapKm || 1;
    const wrapped = this.routeMeta.lap && !useFullFirstLap
      ? ((km % total) + total) % total
      : Math.max(0, Math.min(total, km));
    if (wrapped <= pts[0].km) return pts[0].alt;
    if (wrapped >= pts[pts.length - 1].km) return pts[pts.length - 1].alt;
    // Binary search for fast correlation
    let lo = 0;
    let hi = pts.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].km <= wrapped) lo = mid;
      else hi = mid;
    }
    const span = Math.max(0.0001, pts[hi].km - pts[lo].km);
    const t = (wrapped - pts[lo].km) / span;
    return pts[lo].alt + t * (pts[hi].alt - pts[lo].alt);
  }

  private sampleProfileGrade(km: number): number | null {
    const pts = this.routeMeta.elevationProfile;
    if (pts.length < 2) return null;
    const total = pts[pts.length - 1].km || this.routeMeta.lapKm || 1;
    const clamped = Math.max(0, Math.min(total, km));
    let lo = 0;
    let hi = pts.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].km <= clamped) lo = mid;
      else hi = mid;
    }
    return pts[lo].grade;
  }

  public recordLiveGpsPosition(
    xCm: number,
    zCm: number,
    riderId?: number
  ): { lapKmPos: number } | null {
    if (
      !Number.isFinite(xCm) ||
      !Number.isFinite(zCm) ||
      (xCm === 0 && zCm === 0) ||
      this.gpsTrack.length < 15
    ) {
      return null;
    }

    const xM = xCm / 100;
    const zM = zCm / 100;
    const nowMs = Date.now();

    if (riderId !== undefined && riderId !== this.gpsTrackRiderId) {
      this.gpsTrackRiderId = riderId;
      this.gpsPosHistory = [];
      this.gpsTransform = null;
    }

    const lastPt = this.gpsPosHistory[this.gpsPosHistory.length - 1];
    if (!lastPt) {
      this.gpsPosHistory.push({ xM, zM });
    } else {
      const stepM = Math.hypot(xM - lastPt.xM, zM - lastPt.zM);
      if (stepM > 400) {
        // Teleported / warped
        this.gpsPosHistory = [{ xM, zM }];
        this.gpsTransform = null;
      } else if (stepM >= 10) {
        this.gpsPosHistory.push({ xM, zM });
        if (this.gpsPosHistory.length > 36) {
          this.gpsPosHistory.shift();
        }
      }
    }

    // Fast-path: project using locked 2D transform
    if (this.gpsTransform) {
      const tf = this.gpsTransform;
      const dx = xM - tf.x0;
      const dz = zM - tf.z0;
      const predE = tf.e0 + dx * tf.cosT - dz * tf.sinT;
      const predN = tf.n0 + dx * tf.sinT + dz * tf.cosT;

      let bestDistSq = Infinity;
      let bestIdx = 0;
      for (let i = 0; i < this.gpsTrack.length; i++) {
        const pt = this.gpsTrack[i];
        const dSq = (pt.eastM - predE) ** 2 + (pt.northM - predN) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      }

      if (bestDistSq <= 45 * 45) {
        // Sub-meter linear interpolation along the nearest segment [bestIdx, neighbor]
        let interpKm = this.gpsTrack[bestIdx].km;
        const p0 = this.gpsTrack[bestIdx];
        const neighbors = [
          bestIdx > 0 ? this.gpsTrack[bestIdx - 1] : null,
          bestIdx + 1 < this.gpsTrack.length ? this.gpsTrack[bestIdx + 1] : null,
        ];
        let bestSegDistSq = bestDistSq;
        for (const p1 of neighbors) {
          if (!p1) continue;
          const se = p1.eastM - p0.eastM;
          const sn = p1.northM - p0.northM;
          const segLenSq = se * se + sn * sn;
          if (segLenSq < 0.01) continue;
          const t = Math.max(0, Math.min(1, ((predE - p0.eastM) * se + (predN - p0.northM) * sn) / segLenSq));
          const projE = p0.eastM + t * se;
          const projN = p0.northM + t * sn;
          const dSq = (projE - predE) ** 2 + (projN - predN) ** 2;
          if (dSq < bestSegDistSq) {
            bestSegDistSq = dSq;
            interpKm = p0.km + t * (p1.km - p0.km);
          }
        }
        tf.missCount = 0;
        tf.lastKm = Number(interpKm.toFixed(4));
        tf.updatedAtMs = nowMs;
        return { lapKmPos: tf.lastKm };
      }

      tf.missCount++;
      if (tf.missCount >= 4) {
        this.gpsTransform = null;
      }
      return null;
    }

    // Acquire 2D trajectory match at most once every 2s once we have >= 8 samples spanning >= 110m
    if (this.gpsPosHistory.length < 8) return null;
    if (nowMs - this.lastGpsSearchMs < 2_000 && this.gpsPosHistory.length < this.lastGpsSearchLen + 4) {
      return null;
    }
    const nHist = this.gpsPosHistory.length;
    const newest = this.gpsPosHistory[nHist - 1];
    const oldest = this.gpsPosHistory[0];
    const chordM = Math.hypot(newest.xM - oldest.xM, newest.zM - oldest.zM);
    if (chordM < 120) return null;

    // Require at least an 18-degree turn in the trail so a straight road can NEVER lock with a 40m along-track offset!
    const mid = this.gpsPosHistory[Math.floor(nHist / 2)];
    const a1 = Math.atan2(mid.zM - oldest.zM, mid.xM - oldest.xM);
    const a2 = Math.atan2(newest.zM - mid.zM, newest.xM - mid.xM);
    let turnRad = Math.abs(a2 - a1);
    if (turnRad > Math.PI) turnRad = 2 * Math.PI - turnRad;
    if (turnRad < 0.31) return null; // ~18 degrees

    this.lastGpsSearchMs = nowMs;
    this.lastGpsSearchLen = nHist;

    // Heading over last ~40m
    let headIdx = Math.max(0, nHist - 5);
    while (
      headIdx > 0 &&
      Math.hypot(newest.xM - this.gpsPosHistory[headIdx].xM, newest.zM - this.gpsPosHistory[headIdx].zM) < 35
    ) {
      headIdx--;
    }
    const hBase = this.gpsPosHistory[headIdx];
    const hLen = Math.hypot(newest.xM - hBase.xM, newest.zM - hBase.zM);
    if (hLen < 15) return null;
    const riderAngle = Math.atan2(newest.zM - hBase.zM, newest.xM - hBase.xM);

    // Subsample up to 10 points along history for fast matching
    const sampleIndices: number[] = [];
    for (let k = 0; k < 10; k++) {
      sampleIndices.push(Math.round((k * (nHist - 1)) / 9));
    }

    let bestScore = Infinity;
    let bestIdx = -1;
    let bestCosT = 1;
    let bestSinT = 0;
    const scores: Array<{ km: number; rms: number }> = [];
    const nTrack = this.gpsTrack.length;

    for (let i = 0; i < nTrack; i++) {
      const iPrev = i > 0 ? i - 1 : this.routeMeta.lap ? nTrack - 2 : 0;
      const iNext = i < nTrack - 1 ? i + 1 : this.routeMeta.lap ? 1 : nTrack - 1;
      const te = this.gpsTrack[iNext].eastM - this.gpsTrack[iPrev].eastM;
      const tn = this.gpsTrack[iNext].northM - this.gpsTrack[iPrev].northM;
      if (te === 0 && tn === 0) continue;

      const routeAngle = Math.atan2(tn, te);
      const theta = routeAngle - riderAngle;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const anchor = this.gpsTrack[i];

      let sumSq = 0;
      for (const hi of sampleIndices) {
        const hp = this.gpsPosHistory[hi];
        const dx = hp.xM - newest.xM;
        const dz = hp.zM - newest.zM;
        const pe = anchor.eastM + dx * cosT - dz * sinT;
        const pn = anchor.northM + dx * sinT + dz * cosT;

        // Check nearest point in a local window around i
        let localMinSq = Infinity;
        for (let off = -30; off <= 30; off++) {
          let j = i + off;
          if (this.routeMeta.lap) {
            j = ((j % nTrack) + nTrack) % nTrack;
          } else if (j < 0 || j >= nTrack) {
            continue;
          }
          const tp = this.gpsTrack[j];
          const dSq = (tp.eastM - pe) ** 2 + (tp.northM - pn) ** 2;
          if (dSq < localMinSq) localMinSq = dSq;
        }
        sumSq += localMinSq;
      }

      const rms = Math.sqrt(sumSq / sampleIndices.length);
      scores.push({ km: anchor.km, rms });
      if (rms < bestScore) {
        bestScore = rms;
        bestIdx = i;
        bestCosT = cosT;
        bestSinT = sinT;
      }
    }

    if (bestIdx < 0 || bestScore > 14) return null;

    // Ensure match is unambiguous vs distant parts of the route
    const totalTrackKm = this.gpsTrack[nTrack - 1].km || 1;
    const bestKm = this.gpsTrack[bestIdx].km;
    let secondBest = Infinity;
    for (const sc of scores) {
      const rawDiff = Math.abs(sc.km - bestKm);
      const distKm = this.routeMeta.lap ? Math.min(rawDiff, totalTrackKm - rawDiff) : rawDiff;
      if (distKm >= 0.35 && sc.rms < secondBest) {
        secondBest = sc.rms;
      }
    }
    if (secondBest < bestScore * 1.45 + 3.5) {
      return null;
    }

    const anchor = this.gpsTrack[bestIdx];
    this.gpsTransform = {
      cosT: bestCosT,
      sinT: bestSinT,
      x0: newest.xM,
      z0: newest.zM,
      e0: anchor.eastM,
      n0: anchor.northM,
      lastKm: anchor.km,
      missCount: 0,
      updatedAtMs: nowMs,
    };
    return { lapKmPos: anchor.km };
  }

  public recordLiveElevation(distanceKm: number, altitudeM: number, riderId?: number) {
    if (!Number.isFinite(altitudeM) || !Number.isFinite(distanceKm)) return;
    this.routeMeta.currentAltM = Number(altitudeM.toFixed(1));
    if (this.status.source !== 'simulator') {
      this.routeMeta.climbingM = this.climbingTracker.recordSample(
        distanceKm,
        altitudeM,
        riderId ?? this.watching.id,
        this.routeMeta.routeName
      );
    }
    const nowMs = Date.now();

    // Ignore slightly out-of-order packets (< 0.5km behind) without blowing away grade/history
    if (
      this.lastAltSample &&
      (riderId === undefined || this.lastAltSample.riderId === riderId) &&
      distanceKm < this.lastAltSample.km &&
      this.lastAltSample.km - distanceKm <= 0.5
    ) {
      return;
    }

    // Reset grade & altitude correlation track when switching watched riders or jumping in distance
    if (
      !this.lastAltSample ||
      (riderId !== undefined && this.lastAltSample.riderId !== riderId) ||
      Math.abs(distanceKm - this.lastAltSample.km) > 0.5
    ) {
      this.lastAltSample = { km: distanceKm, alt: altitudeM, riderId };
      this.lastAltUpdateMs = nowMs;
      this.routeMeta.gradePct = 0;
      this.watching.state.grade = 0;
      if (riderId !== undefined && riderId !== this.altTrackRiderId) {
        this.altTrackRiderId = riderId;
        this.altTrackHistory = [{ km: distanceKm, alt: altitudeM }];
        this.lapPhaseOffsetKm = null;
      }
      return;
    }

    // Require >= 35m step so 0.5m altitude quantization doesn't spike to -6% on flat roads
    if (distanceKm >= this.lastAltSample.km + 0.035) {
      const dMeters = (distanceKm - this.lastAltSample.km) * 1000;
      const dAlt = altitudeM - this.lastAltSample.alt;
      const rawGrade =
        Math.abs(dAlt) < 0.2 && dMeters < 60
          ? 0
          : Math.max(-25, Math.min(25, (dAlt / dMeters) * 100));
      const profGrade =
        this.routeMeta.routeProgressKm !== null
          ? this.sampleProfileGrade(this.routeMeta.routeProgressKm)
          : null;
      const blendedRaw = rawGrade;
      const smoothed = Number((this.routeMeta.gradePct * 0.15 + blendedRaw * 0.85).toFixed(1));
      const finalGrade = Math.abs(smoothed) < 0.3 ? 0 : smoothed;
      this.routeMeta.gradePct = finalGrade;
      this.watching.state.grade = finalGrade;
      this.lastAltSample = { km: distanceKm, alt: altitudeM, riderId };
      this.lastAltUpdateMs = nowMs;

      // Record rolling altitude fingerprint for automatic multi-lap/RoboPacer phase locking
      this.altTrackHistory.push({ km: distanceKm, alt: altitudeM });
      if (this.altTrackHistory.length > 48) {
        this.altTrackHistory.shift();
      }

      const lapKm = this.routeMeta.lapKm;
      const firstLapFullKm = lapKm + (this.routeMeta.activeLeadInKm || this.routeMeta.leadInFreeRideKm || 0);
      const isSpectatingOther = Boolean(
        this.status.zwiftUser && riderId !== undefined && riderId !== this.status.zwiftUser.id
      );
      const useFullFirstLap = !this.routeMeta.lap || distanceKm <= firstLapFullKm;
      const searchSpanKm = useFullFirstLap
        ? this.routeMeta.elevationProfile[this.routeMeta.elevationProfile.length - 1]?.km || firstLapFullKm || lapKm
        : lapKm;
      const expectedAtRawKm = this.sampleProfileAlt(distanceKm, useFullFirstLap);
      const altDiverged = Math.abs(altitudeM - expectedAtRawKm) > 5.5;

      if (
        searchSpanKm > 2 &&
        (distanceKm > firstLapFullKm || isSpectatingOther || this.manualRouteLocked || altDiverged) &&
        this.routeMeta.elevationProfile.length >= 40 &&
        this.altTrackHistory.length >= 4
      ) {
        const n = this.altTrackHistory.length;
        const latest = this.altTrackHistory[n - 1];
        const spanKm = latest.km - this.altTrackHistory[0].km;
        if (spanKm >= 0.12) {
          let sumObs = 0;
          let minObs = Infinity;
          let maxObs = -Infinity;
          for (const s of this.altTrackHistory) {
            sumObs += s.alt;
            if (s.alt < minObs) minObs = s.alt;
            if (s.alt > maxObs) maxObs = s.alt;
          }
          const meanObs = sumObs / n;
          const obsRange = maxObs - minObs;

          // If we already have a lock and terrain is totally flat (<2m range), hold lock steadily
          if (this.lapPhaseOffsetKm === null || obsRange >= 2.0) {
            let bestScore = Infinity;
            let bestShapeRms = Infinity;
            let bestAbsRms = Infinity;
            let bestRouteKm = 0;
            const step = 0.05;
            const expAlts = new Array<number>(n);
            const candidates: Array<{ km: number; score: number }> = [];

            for (let candKm = 0; candKm < searchSpanKm; candKm += step) {
              let sumExp = 0;
              for (let j = 0; j < n; j++) {
                const deltaBack = latest.km - this.altTrackHistory[j].km;
                const a = this.sampleProfileAlt(candKm - deltaBack, useFullFirstLap);
                expAlts[j] = a;
                sumExp += a;
              }
              const meanExp = sumExp / n;
              // Reject impossible sea-level datum jumps (>18m off)
              if (Math.abs(meanObs - meanExp) > 18) continue;

              let shapeSumSq = 0;
              let absSumSq = 0;
              for (let j = 0; j < n; j++) {
                const obs = this.altTrackHistory[j].alt;
                const exp = expAlts[j];
                const dShape = obs - meanObs - (exp - meanExp);
                const dAbs = obs - exp;
                shapeSumSq += dShape * dShape;
                absSumSq += dAbs * dAbs;
              }
              const shapeMs = shapeSumSq / n;
              const absMs = absSumSq / n;
              // Strongly prioritize zero-mean contour shape (immune to Zwift sea-level datum offsets)
              const score = shapeMs * 0.96 + Math.min(absMs, 25) * 0.04;
              candidates.push({ km: candKm, score });
              if (score < bestScore) {
                bestScore = score;
                bestShapeRms = Math.sqrt(shapeMs);
                bestAbsRms = Math.sqrt(absMs);
                bestRouteKm = candKm;
              }
            }

            // Check whether a distant symmetric section ties closely (e.g., figure-8 overlap)
            let secondBestDistant = Infinity;
            for (const c of candidates) {
              const rawDist = Math.abs(c.km - bestRouteKm);
              const wrapDist = this.routeMeta.lap && !useFullFirstLap
                ? Math.min(rawDist, searchSpanKm - rawDist)
                : rawDist;
              if (wrapDist >= 1.2 && c.score < secondBestDistant) {
                secondBestDistant = c.score;
              }
            }
            const isAmbiguous =
              this.lapPhaseOffsetKm !== null && secondBestDistant < bestScore * 1.35 + 0.12;

            if (!isAmbiguous && bestShapeRms <= 1.8 && bestAbsRms <= 12.0) {
              if (this.routeMeta.lap && !useFullFirstLap) {
                const rawMod = ((latest.km % searchSpanKm) + searchSpanKm) % searchSpanKm;
                const offset = ((bestRouteKm - rawMod) % searchSpanKm + searchSpanKm) % searchSpanKm;
                this.lapPhaseOffsetKm = Number(offset.toFixed(2));
              } else {
                this.lapPhaseOffsetKm = Number((bestRouteKm - latest.km).toFixed(2));
              }
            }
          }
        }
      }
    }
  }

  public setWatching(athlete: FsAthlete) {
    const switchedRider = athlete.id !== this.watching.id;
    const idRes = resolveWatchedIdentity({
      watchedId: athlete.id,
      selfId: this.status.zwiftUser?.id ?? null,
      fullName: athlete.fullName,
      isPacePartnerHint: athlete.isPacePartner,
    });
    this.watching = { ...athlete, ...idRes };
    if (switchedRider) {
      this.climbingTracker.reset();
      this.roadSegmentEvalCache = null;
      this.segmentTiming.handleContextChange('RIDER_CHANGED');
      this.invalidatePbCache();
      this.resetTacticalSession();
    }
  }

  /**
   * Advances auto pen-leave timer & simulation by `dtSec` seconds.
   */
  public tick(dtSec: number): ChaseTelemetry {
    const now = Date.now();
    const auto = computeAutoTimerPhase(this.config, this.matchup.deficitSec, now);

    if (auto.racePhase === 'PRE_TARGET') {
      this.lastAutoPhase = 'PRE_TARGET';
      this.config.paused = true;
      this.config.elapsedSec = 0;
      this.config.gapSec = 0;
      this.syncDefaultGroupsFromConfig();
      return this.getTelemetry();
    }

    if (auto.racePhase === 'TARGET_OUT_CHASER_WAITING' && auto.targetMs !== null) {
      this.lastAutoPhase = 'TARGET_OUT_CHASER_WAITING';
      if (!this.autoStartTriggeredTarget) {
        this.autoStartTriggeredTarget = true;
        this.config.paused = false;
      }
      if (!this.config.paused) {
        const sinceTargetSec = Math.max(0, (now - auto.targetMs) / 1000);
        this.config.elapsedSec = Number(sinceTargetSec.toFixed(1));
        this.config.gapSec = Number(sinceTargetSec.toFixed(1));
      }
      this.syncDefaultGroupsFromConfig();
      this.status.lastUpdateTs = now;
      return this.getTelemetry();
    }

    if (auto.racePhase === 'RACING' && auto.targetMs !== null && auto.chaserMs !== null) {
      if (this.lastAutoPhase !== 'RACING') {
        // Chaser pen just rolled out! Trigger auto-start at most once.
        const fullDelaySec = Math.max(0, Math.round((auto.chaserMs - auto.targetMs) / 1000));
        if (!this.autoStartTriggeredChaser) {
          this.autoStartTriggeredChaser = true;
          this.config.paused = false;
        }
        this.config.initialGapSec = Math.max(60, fullDelaySec);
        if (fullDelaySec > 0) {
          this.matchup.deficitSec = fullDelaySec;
        }
        if (this.lastAutoPhase === 'TARGET_OUT_CHASER_WAITING' || this.lastAutoPhase === 'PRE_TARGET') {
          this.config.gapSec = Number(fullDelaySec.toFixed(1));
          this.config.courseKm = this.config.courseTotalKm;
          this.prevPairDist = null;
          this.manualGapOverride = false;
        }
      }
      this.lastAutoPhase = 'RACING';
      if (!this.config.paused) {
        this.config.elapsedSec = Number(Math.max(0, (now - auto.targetMs) / 1000).toFixed(1));
      }
    } else {
      this.lastAutoPhase = 'MANUAL';
    }

    const hasNetPair = this.lastNetChaseUpdateMs > 0 && now - this.lastNetChaseUpdateMs <= 8_000;
    if (!this.config.paused && this.status.source === 'simulator' && !hasNetPair) {
      const distDeltaKm = (this.config.speedKmh / 3600) * dtSec;
      const nextCourseKm = Math.max(0, this.config.courseKm - distDeltaKm);
      const gapDelta = this.config.closingSecPerKm * distDeltaKm;
      const nextGap = this.config.gapSec - gapDelta;

      this.config.courseKm = Number(nextCourseKm.toFixed(3));
      this.config.gapSec = Number(nextGap.toFixed(2));
      this.liveGapSource = 'pace';
      this.liveGapDistanceM = null;
      if (auto.racePhase === 'MANUAL') {
        this.config.elapsedSec = Number((this.config.elapsedSec + dtSec).toFixed(1));
      }
      if (this.config.courseKm <= 0) {
        this.config.paused = true;
      }
      this.syncDefaultGroupsFromConfig();
      this.status.lastUpdateTs = now;
    } else if (
      !this.config.paused &&
      this.status.source === 'zwift' &&
      !this.hasActivePairedLiveGap(now)
    ) {
      // Single-rider or Pen-vs-Pen fallback when opposing pen has no live telemetry yet:
      const activeSpd =
        this.watching.state.speed > 1
          ? this.watching.state.speed
          : this.config.speedKmh > 1
            ? this.config.speedKmh
            : 36;
      if (this.watching.state.speed > 1) this.config.speedKmh = this.watching.state.speed;
      if (this.watching.state.power > 0) this.config.powerW = this.watching.state.power;
      if (activeSpd > 1) {
        const distDeltaKm = (activeSpd / 3600) * dtSec;
        const nextCourseKm = Math.max(0, this.config.courseKm - distDeltaKm);
        const gapDelta = this.config.closingSecPerKm * distDeltaKm;
        this.config.courseKm = Number(nextCourseKm.toFixed(3));
        this.config.gapSec = Math.max(-600, Number((this.config.gapSec - gapDelta).toFixed(2)));
      }
      this.liveGapSource = 'pace';
      this.liveGapDistanceM = null;
    }
    this.tickTacticalAndTtt(dtSec, now);
    return this.getTelemetry();
  }

  public updateTttConfig(patch: { active?: boolean; pullTargetSec?: number }) {
    if (patch.active !== undefined) {
      this.tttActive = Boolean(patch.active);
      if (this.tttActive) {
        this.tttPullElapsedSec = 0;
      }
    }
    if (typeof patch.pullTargetSec === 'number' && Number.isFinite(patch.pullTargetSec)) {
      this.tttPullTargetSec = Math.max(10, Math.min(300, Math.round(patch.pullTargetSec)));
    }
  }

  public triggerTttRotate() {
    this.tttPullElapsedSec = 0;
    this.tttRotationCount += 1;
    this.pushTacticalAlert('ttt_rotate', 'info', 'ROTATE NOW!', `Pull #${this.tttRotationCount} complete — next rider up!`);
  }

  public resetTtt() {
    this.tttPullElapsedSec = 0;
    this.tttRotationCount = 0;
    this.tttLastFrontRiderId = null;
    this.tttLastFrontRiderName = null;
    this.tttFrontCandidateId = null;
    this.tttFrontCandidateTicks = 0;
    this.tttCurrentPullWkgSum = 0;
    this.tttCurrentPullSamples = 0;
    this.tttLastPullName = null;
    this.tttLastPullSec = 0;
    this.tttLastPullAvgWkg = null;
  }

  public getTacticalConfig() {
    return {
      wPrimeKj: Number((this.wPrimeMaxJ / 1000).toFixed(1)),
      cpWatts: this.cpWattsOverride,
    };
  }

  public updateTacticalConfig(patch: { wPrimeKj?: number; cpWatts?: number | null }) {
    if (typeof patch.wPrimeKj === 'number' && Number.isFinite(patch.wPrimeKj)) {
      const clampedKj = Math.max(5, Math.min(50, Number(patch.wPrimeKj.toFixed(1))));
      const prevMax = this.wPrimeMaxJ;
      const ratio = prevMax > 0 ? this.wPrimeBalJ / prevMax : 1;
      this.wPrimeMaxJ = Math.round(clampedKj * 1000);
      this.wPrimeBalJ = Math.round(this.wPrimeMaxJ * Math.max(0, Math.min(1, ratio)));
      this.store?.savePreferences({ wPrimeKj: clampedKj });
    }
    if (patch.cpWatts !== undefined) {
      const cleanCp =
        patch.cpWatts === null || patch.cpWatts === 0
          ? null
          : Math.max(80, Math.min(600, Math.round(patch.cpWatts)));
      this.cpWattsOverride = cleanCp;
      this.store?.savePreferences({ cpWatts: cleanCp });
    }
  }

  public resetTacticalSession() {
    this.wPrimeBalJ = this.wPrimeMaxJ;
    this.wPrimeMinPct = 100;
    this.matchesBurned = 0;
    this.currentMatchDrainJ = 0;
    this.inMatchBurn = false;
    this.draftSavedKj = 0;
    this.powerHistory1s = [];
    this.powerSumTotal = 0;
    this.powerSampleCount = 0;
    this.np30RollingSum4 = 0;
    this.np30Count = 0;
    this.peak5sW = 0;
    this.peak1mW = 0;
    this.peak5mW = 0;
    this.tacticalAlerts = [];
  }

  public setSquadRoom(roomCode: string | null) {
    const clean = roomCode ? roomCode.trim().toUpperCase().slice(0, 20) : null;
    this.squadRoomCode = clean || null;
    if (!this.squadRoomCode) {
      this.squadMembers.clear();
    }
  }

  public setLocalSquadStatus(patch: { powerUp?: string | null; callout?: string | null }) {
    if (patch.powerUp !== undefined) this.squadLocalPowerUp = patch.powerUp;
    if (patch.callout !== undefined) this.squadLocalCallout = patch.callout;
  }

  public upsertSquadMember(member: Omit<SquadMember, 'updatedAt'>) {
    const key = `${member.roomCode}:${member.id}`;
    this.squadMembers.set(key, { ...member, updatedAt: Date.now() });
  }

  private alertPriorityRank(a: Pick<TacticalAlert, 'severity' | 'priority'>): number {
    if (a.priority === 'CRITICAL' || a.severity === 'danger') return 3;
    if (a.priority === 'HIGH' || a.severity === 'warn') return 2;
    if (a.priority === 'MEDIUM' || a.severity === 'info') return 1;
    return 0;
  }

  private sortAndPruneTacticalAlerts(now = Date.now()) {
    this.tacticalAlerts = this.tacticalAlerts
      .filter((a) => (typeof a.expiresAt === 'number' ? now <= a.expiresAt : now - a.ts <= 9000))
      .sort((a, b) => {
        const rankDiff = this.alertPriorityRank(b) - this.alertPriorityRank(a);
        return rankDiff !== 0 ? rankDiff : b.ts - a.ts;
      })
      .slice(0, 8);
  }

  public pushExternalAlert(input: {
    id: string;
    severity: TacticalAlert['severity'];
    title: string;
    detail: string;
    ts: number;
    priority?: TacticalAlert['priority'];
    category?: string;
    riderName?: string;
    confidence?: number;
    expiresAt?: number;
    sourcePluginId: string;
    dedupKey?: string;
  }): boolean {
    const now = input.ts || Date.now();
    this.sortAndPruneTacticalAlerts(now);
    if (typeof input.expiresAt === 'number' && now > input.expiresAt) {
      return false;
    }
    const dedup = input.dedupKey || `${input.sourcePluginId}:${input.title}:${input.detail}`;
    if (this.tacticalAlerts.some((a) => (a.dedupKey || `${a.sourcePluginId ?? ''}:${a.title}:${a.detail}`) === dedup)) {
      return false;
    }
    this.tacticalAlerts.push({
      id: input.id,
      kind: 'plugin_intel',
      severity: input.severity,
      title: input.title,
      detail: input.detail,
      ts: now,
      priority: input.priority,
      category: input.category,
      riderName: input.riderName,
      confidence: input.confidence,
      expiresAt: input.expiresAt,
      sourcePluginId: input.sourcePluginId,
      dedupKey: dedup,
    });
    this.sortAndPruneTacticalAlerts(now);
    return true;
  }

  private pushTacticalAlert(
    kind: TacticalAlert['kind'],
    severity: TacticalAlert['severity'],
    title: string,
    detail: string
  ) {
    const now = Date.now();
    // Deduplicate same alert kind within 6 seconds
    if (this.tacticalAlerts.some((a) => a.kind === kind && now - a.ts < 6000)) {
      return;
    }
    this.tacticalAlerts.unshift({
      id: `${kind}-${now}`,
      kind,
      severity,
      title,
      detail,
      ts: now,
    });
    this.sortAndPruneTacticalAlerts(now);
  }

  private tickTacticalAndTtt(dtSec: number, now: number) {
    const dt = Math.max(0.1, Math.min(5, dtSec));
    const powerW = Math.max(0, Math.round(this.watching.state.power || this.config.powerW || 0));
    const cp = Math.max(120, Math.round(this.cpWattsOverride ?? this.watching.ftp ?? 260));

    // 1. Skiba W'bal Model
    if (powerW > cp) {
      const drain = (powerW - cp) * dt;
      this.wPrimeBalJ = Math.max(0, this.wPrimeBalJ - drain);
      this.currentMatchDrainJ += drain;
      if (!this.inMatchBurn && this.currentMatchDrainJ >= 1500) {
        this.inMatchBurn = true;
        this.matchesBurned += 1;
      }
    } else {
      const dcp = Math.max(1, cp - powerW);
      const tau = 546 * Math.exp(-0.01 * dcp) + 316;
      const deficit = this.wPrimeMaxJ - this.wPrimeBalJ;
      this.wPrimeBalJ = Math.min(this.wPrimeMaxJ, this.wPrimeMaxJ - deficit * Math.exp(-dt / tau));
      if (this.currentMatchDrainJ > 0) {
        this.currentMatchDrainJ = Math.max(0, this.currentMatchDrainJ - 250 * dt);
        if (this.currentMatchDrainJ === 0) this.inMatchBurn = false;
      }
    }
    const wPct = Number(((this.wPrimeBalJ / this.wPrimeMaxJ) * 100).toFixed(1));
    if (wPct < this.wPrimeMinPct) this.wPrimeMinPct = wPct;

    // 2. Power Peaks (5s / 1m / 5m) & Session Average Power (only while actively riding/simulating!)
    const isActivelyRiding =
      this.status.source === 'simulator'
        ? !this.config.paused && powerW > 0
        : powerW > 0 || (this.watching.state.speed || 0) > 1.0;

    if (isActivelyRiding && powerW > 0) {
      this.powerHistory1s.push(powerW);
      if (this.powerHistory1s.length > 300) this.powerHistory1s.shift();
      this.powerSumTotal += powerW;
      this.powerSampleCount += 1;

      const avgTail = (len: number) => {
        if (this.powerHistory1s.length < len) return 0;
        let s = 0;
        for (let i = this.powerHistory1s.length - len; i < this.powerHistory1s.length; i++) {
          s += this.powerHistory1s[i];
        }
        return Math.round(s / len);
      };
      this.peak5sW = Math.max(this.peak5sW, avgTail(5));
      this.peak1mW = Math.max(this.peak1mW, avgTail(60));
      this.peak5mW = Math.max(this.peak5mW, avgTail(300));
      if (this.powerHistory1s.length >= 30) {
        const avg30 = avgTail(30);
        this.np30RollingSum4 += Math.pow(avg30, 4);
        this.np30Count += 1;
      }
    }

    // 3. Draft Energy Saved (kJ)
    const draftPct = Math.max(0, Math.min(40, this.watching.state.draft || 0));
    const draftSavedWatts =
      powerW > 20 && draftPct > 0
        ? Math.min(135, Math.round(powerW * (draftPct / Math.max(50, 100 - draftPct))))
        : 0;
    if (draftSavedWatts > 0 && (this.watching.state.speed || 0) > 5) {
      this.draftSavedKj = Number((this.draftSavedKj + (draftSavedWatts * dt) / 1000).toFixed(1));
    }

    // 4. Live Attack & Split Detection + TTT Pull Tracking
    const activeNearby = this.getNearbyForTactics(now);
    const speedMps = Math.max(5, (this.watching.state.speed || 32) / 3.6);
    const others = activeNearby
      .filter((r) => !r.isWatching)
      .map((r) => ({
        ...r,
        offsetM: r.gapMeters !== undefined ? r.gapMeters : -r.gapSec * speedMps,
      }));

    const packRiders = others.filter((r) => Math.abs(r.offsetM) <= 18 && r.wkg !== null);
    const packAvgWkg =
      packRiders.length > 0
        ? packRiders.reduce((acc, r) => acc + (r.wkg ?? 0), 0) / packRiders.length
        : this.watching.weightKg && this.watching.weightKg > 0
          ? powerW / this.watching.weightKg
          : 2.8;

    // Detect rider attacking ahead (+1.5 W/kg over pack avg & >= 4.5 W/kg)
    const attacker = others.find(
      (r) =>
        r.offsetM >= -2 &&
        r.offsetM <= 25 &&
        r.wkg !== null &&
        r.wkg >= 4.5 &&
        r.wkg >= packAvgWkg + 1.5
    );
    if (attacker && attacker.wkg !== null) {
      const surge = Number((attacker.wkg - packAvgWkg).toFixed(1));
      this.pushTacticalAlert(
        'attack',
        'danger',
        `ATTACK: ${attacker.fullName}`,
        `${attacker.wkg.toFixed(1)} w/kg (+${surge} over pack)`
      );
    }

    // Detect split opening right in front of you — ONLY when the SAME rider physically ahead pulls away
    // (never triggers on riders behind you or when you overtake a rider!)
    const mySpeedKmh = this.watching.state.speed || this.config.speedKmh || 0;
    const aheadRiders = others
      .filter((r) => r.offsetM > 0.8 && r.gapSec <= 0)
      .sort((a, b) => a.offsetM - b.offsetM);
    const closestAhead = aheadRiders[0];
    if (closestAhead && mySpeedKmh >= 15 && powerW >= 40) {
      if (
        this.prevClosestAheadId === closestAhead.athleteId &&
        this.prevClosestAheadM !== null &&
        this.prevClosestAheadM <= 3.0 &&
        closestAhead.offsetM >= 4.2 &&
        closestAhead.offsetM <= 18 &&
        closestAhead.speedKmh >= mySpeedKmh - 1.5
      ) {
        this.pushTacticalAlert(
          'split',
          'warn',
          `GAP OPENING: ${closestAhead.offsetM.toFixed(1)}m`,
          `Close onto ${closestAhead.fullName} now!`
        );
      }
      this.prevClosestAheadM = closestAhead.offsetM;
      this.prevClosestAheadId = closestAhead.athleteId;
    } else {
      this.prevClosestAheadM = null;
      this.prevClosestAheadId = null;
    }

    // TTT front rider pull timer & tail drop tracking
    if (this.tttActive) {
      const blob = others.filter((r) => Math.abs(r.offsetM) <= 60);
      const frontMost = blob.reduce<(typeof blob)[number] | null>(
        (best, r) => (!best || r.offsetM > best.offsetM ? r : best),
        null
      );
      const frontId = frontMost && frontMost.offsetM > 0.5 ? frontMost.athleteId : this.watching.id;
      if (this.tttLastFrontRiderId !== null && this.tttLastFrontRiderId !== frontId) {
        this.tttPullElapsedSec = 0;
        this.tttRotationCount += 1;
      }
      this.tttLastFrontRiderId = frontId;
      this.tttPullElapsedSec = Number((this.tttPullElapsedSec + dt).toFixed(1));

      if (this.tttPullElapsedSec >= this.tttPullTargetSec) {
        this.pushTacticalAlert(
          'ttt_rotate',
          'warn',
          'TTT ROTATE NOW!',
          `Pull hit ${this.tttPullTargetSec}s — swing off cleanly`
        );
      }
      const dropped = blob.filter((r) => r.offsetM < -10);
      if (dropped.length > 0) {
        this.pushTacticalAlert(
          'ttt_drop',
          'danger',
          `RIDER SLIPPING: ${dropped[0].fullName}`,
          `${Math.abs(Math.round(dropped[0].offsetM))}m off the back — ease 0.2 w/kg`
        );
      }
    }

    // Prune expired alerts
    this.sortAndPruneTacticalAlerts(now);

    // Auto-sync local rider into active FS Squad Room & prune > 35s stale members
    if (this.squadRoomCode) {
      const myWkg =
        this.watching.weightKg && this.watching.weightKg > 0
          ? Number((powerW / this.watching.weightKg).toFixed(2))
          : Number((powerW / 75).toFixed(2));
      this.upsertSquadMember({
        id: String(this.watching.id || 'local'),
        roomCode: this.squadRoomCode,
        name: this.watching.fullName || 'You',
        role: this.netSyncStatus?.role ?? 'squad',
        powerW,
        wkg: myWkg,
        wPrimePct: wPct,
        speedKmh: Number((this.watching.state.speed || this.config.speedKmh || 0).toFixed(1)),
        distanceKm: Number((this.watching.state.distanceKm || 0).toFixed(2)),
        powerUp: this.squadLocalPowerUp,
        gapSec: 0,
        callout: this.squadLocalCallout,
      });
      for (const [k, m] of this.squadMembers.entries()) {
        if (now - m.updatedAt > 35_000 || m.roomCode !== this.squadRoomCode) {
          this.squadMembers.delete(k);
        }
      }
    }
  }

  private buildTacticalTelemetry(activeNearby: FsNearbyRider[]): TacticalTelemetry {
    const powerW = Math.max(0, Math.round(this.watching.state.power || this.config.powerW || 0));
    const cp = Math.max(120, Math.round(this.cpWattsOverride ?? this.watching.ftp ?? 260));
    const draftPct = Math.max(0, Math.min(40, this.watching.state.draft || 0));
    const draftSavedWatts =
      powerW > 20 && draftPct > 0
        ? Math.min(135, Math.round(powerW * (draftPct / Math.max(50, 100 - draftPct))))
        : 0;
    const draftZone: TacticalTelemetry['draftZone'] =
      draftPct >= 18 ? 'sweet_spot' : draftPct >= 6 ? 'partial' : 'wind';

    const wPct = Number(((this.wPrimeBalJ / this.wPrimeMaxJ) * 100).toFixed(1));
    let recoveryEtaSec: number | null = null;
    if (wPct < 90 && powerW < cp) {
      const dcp = Math.max(1, cp - powerW);
      const tau = 546 * Math.exp(-0.01 * dcp) + 316;
      const targetDeficit = this.wPrimeMaxJ * 0.1;
      const curDeficit = Math.max(targetDeficit + 1, this.wPrimeMaxJ - this.wPrimeBalJ);
      recoveryEtaSec = Math.max(1, Math.round(tau * Math.log(curDeficit / targetDeficit)));
    }

    const avgPowerW =
      this.powerSampleCount > 0 ? Math.round(this.powerSumTotal / this.powerSampleCount) : powerW;
    const normalizedPowerW =
      this.np30Count > 0 ? Math.round(Math.pow(this.np30RollingSum4 / this.np30Count, 0.25)) : avgPowerW;

    const wkgSamples = activeNearby.filter((r) => !r.isWatching && r.wkg !== null);
    const packAvgWkg =
      wkgSamples.length > 0
        ? Number((wkgSamples.reduce((s, r) => s + (r.wkg ?? 0), 0) / wkgSamples.length).toFixed(2))
        : 0;

    return {
      wPrimeMaxJ: this.wPrimeMaxJ,
      wPrimeBalJ: Math.round(this.wPrimeBalJ),
      wPrimePct: wPct,
      wPrimeMinPct: this.wPrimeMinPct,
      matchesBurned: this.matchesBurned,
      recoveryEtaSec,
      draftZone,
      draftSavedWatts,
      draftSavedKj: this.draftSavedKj,
      normalizedPowerW,
      avgPowerW,
      peak5sW: this.peak5sW || powerW,
      peak1mW: this.peak1mW || avgPowerW,
      peak5mW: this.peak5mW || avgPowerW,
      packAvgWkg,
      activeAlerts: [...this.tacticalAlerts],
    };
  }

  private buildTttState(activeNearby: FsNearbyRider[]): TttState {
    const speedKmh = this.watching.state.speed || 35;
    const speedMps = Math.max(5, speedKmh / 3.6);
    const squadNames = new Set(Array.from(this.squadMembers.values()).map((m) => m.name.trim().toLowerCase()));
    const rosterIds = new Set(this.roster.map((r) => r.id));
    const allBlob = activeNearby
      .filter((r) => !r.isWatching)
      .map((r) => ({
        ...r,
        offsetM: r.gapMeters !== undefined ? r.gapMeters : -r.gapSec * speedMps,
        isSquad: squadNames.has(r.fullName.trim().toLowerCase()) || rosterIds.has(r.athleteId),
      }))
      .filter((r) => Math.abs(r.offsetM) <= 60);
    const squadBlob = allBlob.filter((r) => r.isSquad);
    const blob = squadBlob.length > 0 ? squadBlob : allBlob;
    const myWkg =
      this.watching.weightKg && this.watching.weightKg > 0
        ? Number(((this.watching.state.power || 0) / this.watching.weightKg).toFixed(2))
        : null;
    const combined = [
      { id: this.watching.id, name: this.watching.fullName, wkg: myWkg, powerW: Math.round(this.watching.state.power || 0), speedKmh: Number(speedKmh.toFixed(1)), offsetM: 0, isWatching: true, isSquad: true },
      ...blob.map((r) => ({ id: r.athleteId, name: r.fullName, wkg: r.wkg, powerW: Math.round(r.powerW || 0), speedKmh: Number((r.speedKmh || speedKmh).toFixed(1)), offsetM: r.offsetM, isWatching: false, isSquad: r.isSquad })),
    ].sort((a, b) => b.offsetM - a.offsetM);
    const frontOffsetM = combined[0]?.offsetM ?? 0;
    const paceline = combined.slice(0, 8).map((r) => {
      const gapFromFrontM = Math.max(0, Math.round(frontOffsetM - r.offsetM));
      return { id: r.id, name: r.name, wkg: r.wkg, powerW: r.powerW, speedKmh: r.speedKmh, gapFromFrontM, gapFromFrontSec: Number((gapFromFrontM / speedMps).toFixed(1)), isWatching: r.isWatching, isSquad: r.isSquad };
    });
    const leader = paceline[0];
    const frontRiderId = leader?.id ?? this.watching.id;
    const frontRiderName = leader?.name ?? this.watching.fullName;
    const frontRiderWkg = leader?.wkg ?? myWkg;
    if (this.tttActive && frontRiderId) {
      if (this.tttLastFrontRiderId === null) {
        this.tttLastFrontRiderId = frontRiderId;
        this.tttLastFrontRiderName = frontRiderName;
      } else if (frontRiderId !== this.tttLastFrontRiderId) {
        this.tttFrontCandidateTicks = this.tttFrontCandidateId === frontRiderId ? this.tttFrontCandidateTicks + 1 : 1;
        this.tttFrontCandidateId = frontRiderId;
        if (this.tttFrontCandidateTicks >= 3 && this.tttPullElapsedSec >= 8) {
          this.tttLastPullName = this.tttLastFrontRiderName;
          this.tttLastPullSec = Math.round(this.tttPullElapsedSec);
          this.tttLastPullAvgWkg = this.tttCurrentPullSamples > 0 ? Number((this.tttCurrentPullWkgSum / this.tttCurrentPullSamples).toFixed(2)) : null;
          this.tttPullElapsedSec = 0;
          this.tttRotationCount += 1;
          this.tttLastFrontRiderId = frontRiderId;
          this.tttLastFrontRiderName = frontRiderName;
          this.tttFrontCandidateId = null;
          this.tttFrontCandidateTicks = 0;
          this.tttCurrentPullWkgSum = 0;
          this.tttCurrentPullSamples = 0;
        }
      } else {
        this.tttFrontCandidateId = null;
        this.tttFrontCandidateTicks = 0;
      }
      if (frontRiderWkg !== null && frontRiderWkg > 0) {
        this.tttCurrentPullWkgSum += frontRiderWkg;
        this.tttCurrentPullSamples += 1;
      }
    }
    const drafters = paceline.slice(1).filter((r) => r.wkg !== null && r.wkg > 0);
    const draftAvgWkg = drafters.length > 0 ? Number((drafters.reduce((s, r) => s + (r.wkg ?? 0), 0) / drafters.length).toFixed(2)) : null;
    const offsets = combined.map((r) => r.offsetM);
    const spread = offsets.length > 1 ? Math.round(Math.max(...offsets) - Math.min(...offsets)) : 0;
    const fourth = paceline[3];
    const droppedRiders = paceline.slice(1).filter((r) => r.gapFromFrontM > 10).sort((a, b) => b.gapFromFrontM - a.gapFromFrontM).slice(0, 4).map((r) => ({ name: r.name, gapM: r.gapFromFrontM, gapSec: Math.round(r.gapFromFrontSec) }));
    return {
      active: this.tttActive,
      pullTargetSec: this.tttPullTargetSec,
      pullElapsedSec: Math.round(this.tttPullElapsedSec),
      frontRiderId,
      frontRiderName,
      frontRiderWkg,
      draftAvgWkg,
      blobSpeedKmh: Number(speedKmh.toFixed(1)),
      blobSpreadM: spread,
      fourthWheelGapM: fourth ? fourth.gapFromFrontM : null,
      fourthWheelGapSec: fourth ? fourth.gapFromFrontSec : null,
      lastPullName: this.tttLastPullName,
      lastPullSec: this.tttLastPullSec,
      lastPullAvgWkg: this.tttLastPullAvgWkg,
      paceline,
      droppedRiders,
      rotateNow: this.tttActive && this.tttPullElapsedSec >= this.tttPullTargetSec,
      rotationCount: this.tttRotationCount,
    };
  }

  private buildWatchingAthlete(): FsAthlete {
    const prev = this.watching?.state;
    const isSimSource = this.status.source === 'simulator';
    const isSim = isSimSource && !this.config.paused;
    const phase = this.config.elapsedSec * 0.25;
    const simHr = isSim ? Math.round(156 + Math.sin(phase * 0.6) * 4) : (prev?.heartrate ?? 158);
    const simCadence = isSim ? Math.round(90 + Math.cos(phase * 0.9) * 3) : (prev?.cadence ?? 91);
    const simDraft = isSim
      ? Math.round((1 - this.config.draftFactor) * 100 + Math.sin(phase) * 3)
      : (prev?.draft ?? Math.round((1 - this.config.draftFactor) * 100));
    const simGrade = isSim ? Number((0.6 + Math.sin(phase * 0.35) * 1.4).toFixed(1)) : (prev?.grade ?? 0.4);

    return {
      id: this.watching?.id ?? 100001,
      firstName: this.watching?.firstName ?? 'You',
      lastName: this.watching?.lastName ?? '(Chaser)',
      fullName: this.watching?.fullName ?? 'You (Chaser)',
      weightKg: this.config.riderWeightKg,
      ftp: this.watching?.ftp ?? 285,
      pen: this.config.chaserPen,
      state: {
        power: Math.round(this.config.powerW),
        speed: Number(this.config.speedKmh.toFixed(1)),
        heartrate: isSimSource ? simHr : (prev?.heartrate ?? 0),
        cadence: isSimSource ? simCadence : (prev?.cadence ?? 0),
        draft: isSimSource ? Math.max(0, simDraft) : (prev?.draft ?? 0),
        distanceKm: Number(
          Math.max(0, this.config.courseTotalKm - this.config.courseKm).toFixed(2)
        ),
        elapsedSec: Math.round(this.config.elapsedSec),
        grade: isSimSource ? simGrade : (prev?.grade ?? 0),
      },
      stats: {
        powerAvg: Math.round(this.config.powerW * 0.96),
        powerMax: Math.round(this.config.powerW * 1.45),
        speedAvg: Number((this.config.speedKmh * 0.98).toFixed(1)),
      },
    };
  }

  private buildDefaultGroups(): FsGroup[] {
    const derived = computeDerivedChase(this.config);
    return [
      {
        id: 'pen-d',
        label: this.config.targetPen,
        pen: this.config.targetPen,
        size: 18,
        speedKmh: derived.targetSpeedKmh,
        powerW: Math.round(this.config.powerW * 0.78),
        wkg: 2.3,
        gapSec: 0,
        intervalSec: 0,
        distanceRemainingKm: Number(
          Math.max(0, this.config.courseKm - (this.config.gapSec / 3600) * derived.targetSpeedKmh).toFixed(2)
        ),
        watching: false,
      },
      {
        id: 'pen-c',
        label: this.config.chaserPen,
        pen: this.config.chaserPen,
        size: 24,
        speedKmh: this.config.speedKmh,
        powerW: Math.round(this.config.powerW),
        wkg:
          this.config.riderWeightKg && this.config.riderWeightKg > 0
            ? Number((this.config.powerW / this.config.riderWeightKg).toFixed(2))
            : null,
        gapSec: Number(this.config.gapSec.toFixed(1)),
        intervalSec: Number(this.config.gapSec.toFixed(1)),
        distanceRemainingKm: Number(this.config.courseKm.toFixed(2)),
        watching: true,
      },
    ];
  }

  private syncDefaultGroupsFromConfig() {
    if (this.status.source !== 'zwift') {
      this.watching = this.buildWatchingAthlete();
    }
    if (this.status.source === 'simulator' || this.status.source === 'manual') {
      this.groups = this.buildDefaultGroups();
    }
  }

  private buildSimulatedNearby(): FsNearbyRider[] {
    const myDist = Math.max(0, this.config.courseTotalKm - this.config.courseKm);
    const myWeight = this.config.riderWeightKg ?? 75;
    const myWkg = Number((this.config.powerW / myWeight).toFixed(1));
    const names = [
      'A. Rider (FS)',
      'L. Van Der Berg',
      'M. Novak [SYN]',
      'K. Lindqvist',
      'J. Morales',
      'S. Okafor',
      'T. Becker',
    ];

    const simClockSec = Math.floor(Date.now() / 1000);
    const simPuCycle: Array<{
      id: 'aero' | 'feather' | 'draft' | 'anvil' | 'ghost';
      dur: number;
    }> = [
      { id: 'aero', dur: 15 },
      { id: 'feather', dur: 30 },
      { id: 'draft', dur: 30 },
      { id: 'ghost', dur: 10 },
      { id: 'anvil', dur: 30 },
    ];

    const list: FsNearbyRider[] = names.map((name, idx) => {
      const gapOffset = (idx - 3) * 4 + (idx < 3 ? -2 : 2);
      const riderWkg = Number(Math.max(1.2, myWkg + (3 - idx) * 0.2).toFixed(1));
      let activePowerUp: FsNearbyRider['activePowerUp'] = null;
      if (idx === 1 || idx === 4) {
        const pu = simPuCycle[(idx + Math.floor(simClockSec / 35)) % simPuCycle.length];
        const cyclePos = (simClockSec + idx * 9) % 35;
        if (cyclePos < pu.dur) {
          activePowerUp = {
            id: pu.id,
            durationSec: pu.dur,
            remainingSec: Number(Math.max(0.5, pu.dur - cyclePos).toFixed(1)),
          };
        }
      }
      return {
        athleteId: 900100 + idx,
        fullName: name,
        pen: this.config.chaserPen.replace(/^PEN\s+/i, ''),
        gapSec: gapOffset,
        speedKmh: Number((this.config.speedKmh + (3 - idx) * 0.4).toFixed(1)),
        powerW: Math.round(riderWkg * 74),
        wkg: riderWkg,
        heartrate: 142 + idx * 4,
        distanceKm: Number((myDist + (gapOffset * -0.01)).toFixed(2)),
        activePowerUp,
        isWatching: false,
      };
    });

    list.push({
      athleteId: this.watching.id,
      fullName: this.watching.fullName,
      pen: this.config.chaserPen.replace(/^PEN\s+/i, ''),
      gapSec: 0,
      speedKmh: this.watching.state.speed,
      powerW: this.watching.state.power,
      wkg: myWkg,
      heartrate: this.watching.state.heartrate || null,
      distanceKm: myDist,
      isWatching: true,
    });

    return list.sort((a, b) => a.gapSec - b.gapSec);
  }

  public setRoadSegmentEvaluation(evalRes: RoadGraphSegmentEvaluation | null, nowMs = Date.now()) {
    if (!evalRes) return;
    if (evalRes.worldId) {
      this.routeMeta.worldId = evalRes.worldId;
    }
    this.roadSegmentEvalCache = {
      ...evalRes,
      isFresh: true,
      updatedAtMs: nowMs,
    };
    if (evalRes.isFresh) {
      if (evalRes.nextSprint) {
        this.warmPbCacheIfNeeded(
          evalRes.riderId,
          evalRes.worldId,
          evalRes.nextSprint.type,
          evalRes.sprintSlug || evalRes.nextSprint.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          evalRes.nextSprint.name,
          null
        );
      }
      if (evalRes.nextClimb) {
        this.warmPbCacheIfNeeded(
          evalRes.riderId,
          evalRes.worldId,
          evalRes.nextClimb.type,
          evalRes.climbSlug || evalRes.nextClimb.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          evalRes.nextClimb.name,
          null
        );
      }

      const timingRes = this.segmentTiming.processEvaluation(evalRes, {
        riderId: this.watching.id,
        riderName: this.watching.fullName,
        weightKg: this.watching.weightKg ?? this.config.riderWeightKg ?? null,
        powerW: this.watching.state.power ?? null,
        speedKmh: this.watching.state.speed ?? null,
        heartrate: this.watching.state.heartrate ?? null,
        cadence: this.watching.state.cadence ?? null,
        wallClockMs: nowMs,
      });
      if (timingRes.newlyFinished.length > 0) {
        const src = this.status.source === 'simulator' ? 'simulator' : 'zwift-road-graph';
        for (const done of timingRes.newlyFinished) {
          if (done.status !== 'COMPLETED') continue;
          let enriched: CompletedSegmentResult = done;
          if (this.segmentStore) {
            try {
              const outcome = this.segmentStore.recordCompletedAttempt(done, { source: src });
              if (outcome.recorded) {
                enriched = {
                  ...done,
                  isPb: outcome.isPb,
                  prevPbMs: outcome.prevPbMs,
                  deltaVsPrevPbMs: outcome.deltaVsPrevPbMs,
                };
                if (outcome.isPb) {
                  const cacheKey = this.buildPbCacheKey(
                    done.riderId,
                    done.worldId,
                    done.type,
                    done.slug,
                    done.name,
                    done.graphSegmentId
                  );
                  this.pbGenByKey.set(cacheKey, (this.pbGenByKey.get(cacheKey) ?? 0) + 1);
                  this.setBoundedPbCache(cacheKey, {
                    pbElapsedMs: done.elapsedMs,
                    splits: done.splits ?? null,
                  });
                }
              }
            } catch (err) {
              console.error(
                '[ChaseEngine] Failed to persist segment attempt:',
                err instanceof Error ? err.message : String(err)
              );
            }
          }
          this.lastCompletedOutcome = enriched;
        }
      }
    }
  }

  private invalidatePbCache() {
    this.pbContextGen += 1;
    this.pbCurveCache.clear();
    this.pendingPbKeys.clear();
    this.lastCompletedOutcome = null;
  }

  private setBoundedPbCache(
    cacheKey: string,
    entry: { pbElapsedMs: number; splits: GhostSplitPoint[] | null } | null
  ) {
    if (this.pbCurveCache.has(cacheKey)) {
      this.pbCurveCache.delete(cacheKey);
    } else if (this.pbCurveCache.size >= 100) {
      const oldest = this.pbCurveCache.keys().next().value;
      if (oldest !== undefined) this.pbCurveCache.delete(oldest);
    }
    this.pbCurveCache.set(cacheKey, entry);
  }

  private buildPbCacheKey(
    riderId: number,
    worldId: number,
    type: 'sprint' | 'climb' | 'segment',
    slug: string,
    name: string,
    graphSegmentId?: string | null
  ): string {
    const canonicalKey = buildCanonicalSegmentKey({
      worldId,
      type,
      slug,
      direction: inferDirection(slug, name),
      graphSegmentId: graphSegmentId ?? null,
    });
    return `${riderId}:${canonicalKey}`;
  }

  private warmPbCacheIfNeeded(
    riderId: number,
    worldId: number,
    type: 'sprint' | 'climb' | 'segment',
    slug: string,
    name: string,
    graphSegmentId?: string | null
  ) {
    if (!this.segmentReadClient || !slug || !Number.isFinite(worldId) || worldId <= 0 || !Number.isFinite(riderId) || riderId <= 0) {
      return;
    }
    const canonicalKey = buildCanonicalSegmentKey({
      worldId,
      type,
      slug,
      direction: inferDirection(slug, name),
      graphSegmentId: graphSegmentId ?? null,
    });
    const cacheKey = `${riderId}:${canonicalKey}`;
    if (this.pbCurveCache.has(cacheKey)) return;

    const ctxGen = this.pbContextGen;
    const keyGen = this.pbGenByKey.get(cacheKey) ?? 0;
    const pendingId = `${cacheKey}:${ctxGen}:${keyGen}`;
    if (this.pendingPbKeys.has(pendingId)) return;

    this.pendingPbKeys.add(pendingId);
    void this.segmentReadClient
      .lookupPb(riderId, canonicalKey)
      .then((res) => {
        if (ctxGen !== this.pbContextGen) return;
        if ((this.pbGenByKey.get(cacheKey) ?? 0) !== keyGen) return;
        this.setBoundedPbCache(
          cacheKey,
          res ? { pbElapsedMs: res.pb.bestElapsedMs, splits: res.splits } : null
        );
      })
      .catch((err) => {
        console.error(
          '[ChaseEngine] Async PB lookup failed:',
          err instanceof Error ? err.message : String(err)
        );
      })
      .finally(() => {
        this.pendingPbKeys.delete(pendingId);
      });
  }

  public getCompletedSegmentResults(includeAborted = false): CompletedSegmentResult[] {
    return this.segmentTiming.getCompletedResults(includeAborted);
  }

  public getActiveSegmentEfforts(): ActiveSegmentEffort[] {
    return this.segmentTiming.getActiveEfforts();
  }

  public clearRoadSegmentEvaluation() {
    this.roadSegmentEvalCache = null;
  }

  public getRoadSegmentEvaluationState(nowMs = Date.now()): (RoadGraphSegmentEvaluation & { isCached: boolean }) | null {
    return this.resolveRoadSegmentSelection(nowMs).evalState;
  }

  private resolveRoadSegmentSelection(nowMs = Date.now()): {
    evalState: (RoadGraphSegmentEvaluation & { isCached: boolean }) | null;
    sourcePath: 'road_graph_fresh' | 'road_graph_cache' | 'legacy_1d_fallback';
    reason:
      | 'CACHE_FRESH'
      | 'CACHE_STALE_GRACE'
      | 'CACHE_EMPTY'
      | 'CACHE_EXPIRED'
      | 'CACHE_IDENTITY_MISMATCH'
      | 'CUSTOM_SEGMENTS_ACTIVE';
    cacheAgeMs: number | null;
    cacheIdentityValid: boolean;
    hasCustomSegments: boolean;
  } {
    const hasCustomSegments =
      this.routeMeta.segments.some((s) => s.slug.startsWith('custom-')) ||
      Boolean(this.routeMeta.routeName && this.store?.getCustomRouteSegments(this.routeMeta.routeName));
    if (hasCustomSegments) {
      return {
        evalState: null,
        sourcePath: 'legacy_1d_fallback',
        reason: 'CUSTOM_SEGMENTS_ACTIVE',
        cacheAgeMs: null,
        cacheIdentityValid: false,
        hasCustomSegments: true,
      };
    }
    if (!this.roadSegmentEvalCache) {
      return {
        evalState: null,
        sourcePath: 'legacy_1d_fallback',
        reason: 'CACHE_EMPTY',
        cacheAgeMs: null,
        cacheIdentityValid: false,
        hasCustomSegments: false,
      };
    }

    const cache = this.roadSegmentEvalCache;
    const ageMs = nowMs - cache.updatedAtMs;
    if (ageMs > 2500) {
      this.roadSegmentEvalCache = null;
      return {
        evalState: null,
        sourcePath: 'legacy_1d_fallback',
        reason: 'CACHE_EXPIRED',
        cacheAgeMs: ageMs,
        cacheIdentityValid: true,
        hasCustomSegments: false,
      };
    }
    const identityMatches =
      cache.riderId === this.watching.id &&
      cache.routeName === this.routeMeta.routeName &&
      (!this.routeMeta.routeId || cache.routeId === this.routeMeta.routeId) &&
      (!this.routeMeta.worldId || cache.worldId === this.routeMeta.worldId) &&
      cache.lapNumber === Math.max(1, this.routeMeta.currentLap);
    if (!identityMatches) {
      this.roadSegmentEvalCache = null;
      return {
        evalState: null,
        sourcePath: 'legacy_1d_fallback',
        reason: 'CACHE_IDENTITY_MISMATCH',
        cacheAgeMs: ageMs,
        cacheIdentityValid: false,
        hasCustomSegments: false,
      };
    }
    const isCached = ageMs > 400;
    return {
      evalState: {
        ...cache,
        isFresh: !isCached,
        isCached,
      },
      sourcePath: isCached ? 'road_graph_cache' : 'road_graph_fresh',
      reason: isCached ? 'CACHE_STALE_GRACE' : 'CACHE_FRESH',
      cacheAgeMs: ageMs,
      cacheIdentityValid: true,
      hasCustomSegments: false,
    };
  }

  private computeNextSegment(
    type: 'sprint' | 'climb',
    riddenKm: number,
    totalKm: number,
    speedKmh: number
  ): NextSegmentCountdown | null {
    const candidates = this.routeMeta.segments.filter((s) => s.type === type);
    if (candidates.length === 0) return null;

    const speedMps = speedKmh > 1 ? speedKmh / 3.6 : null;

    // 1. Are we currently inside one of these segments? (+5m front-wheel lead)
    const effectiveSegKm = speedKmh > 5 ? riddenKm + 0.005 : riddenKm;
    const active = candidates.find((s) => effectiveSegKm >= s.fromKm && effectiveSegKm <= s.toKm);
    if (active) {
      const remM = Math.max(0, Math.round((active.toKm - effectiveSegKm) * 1000));
      return {
        name: active.name,
        type: active.type,
        lengthM: active.lengthM,
        distanceToStartM: 0,
        distanceRemainingM: remM,
        inSegment: true,
        countdownSec: speedMps ? Math.round(remM / speedMps) : null,
      };
    }

    // 2. Next segment ahead on this lap
    let next = candidates.find((s) => s.fromKm > riddenKm);
    let distToStartM: number | null = null;
    if (next) {
      distToStartM = Math.max(0, Math.round((next.fromKm - riddenKm) * 1000));
    } else if (this.routeMeta.lap && candidates.length > 0) {
      // Wrap around lap finish to first segment on next lap
      next = candidates[0];
      distToStartM = Math.max(0, Math.round((totalKm - riddenKm + next.fromKm) * 1000));
    }

    if (!next || distToStartM === null) return null;

    return {
      name: next.name,
      type: next.type,
      lengthM: next.lengthM,
      distanceToStartM: distToStartM,
      distanceRemainingM: null,
      inSegment: false,
      countdownSec: speedMps ? Math.round(distToStartM / speedMps) : null,
    };
  }

  private buildRouteTelemetry(): RouteTelemetry {
    const profileEndKm =
      this.routeMeta.elevationProfile[this.routeMeta.elevationProfile.length - 1]?.km;
    const isLap2OrLater = this.routeMeta.currentLap >= 2;
    const effectiveTotalKm =
      isLap2OrLater && (this.routeMeta.lapKm || 0) > 0
        ? this.routeMeta.lapKm
        : this.config.courseTotalKm;
    const totalKm = isLap2OrLater && effectiveTotalKm > 0 ? effectiveTotalKm : Math.max(
      0.1,
      this.routeMeta.routeProgressTotalKm ??
        profileEndKm ??
        effectiveTotalKm
    );
    const riddenKm = Math.max(
      0,
      Number(
        (
          this.routeMeta.routeProgressKm ??
          totalKm - Math.max(0, this.config.courseKm)
        ).toFixed(3)
      )
    );
    const remainingKm = Math.max(0, Number((totalKm - riddenKm).toFixed(3)));
    const progressPct = Math.min(
      100,
      Math.max(0, Number(((riddenKm / totalKm) * 100).toFixed(1)))
    );
    const safeSpeed = Math.max(5, this.config.speedKmh);
    const expectedFinishSec = remainingKm > 0 ? Math.round((remainingKm / safeSpeed) * 3600) : 0;

    const simClimbing =
      this.status.source === 'simulator'
        ? Math.round(this.routeMeta.climbingM + riddenKm * 4.5)
        : this.routeMeta.climbingM;

    let gradePct =
      this.status.source === 'simulator'
        ? this.watching.state.grade
        : this.routeMeta.gradePct;
    if (
      this.status.source !== 'simulator' &&
      this.lastAltUpdateMs > 0 &&
      Date.now() - this.lastAltUpdateMs > 15000
    ) {
      const profGrade = this.sampleProfileGrade(riddenKm);
      if (profGrade !== null) {
        gradePct = Math.abs(profGrade) < 0.3 ? 0 : Number(profGrade.toFixed(1));
      }
    }

    const showingLeadIn =
      this.routeMeta.currentLap <= 1 && (this.routeMeta.activeLeadInKm ?? 0) >= 0.05;
    const displayedLeadInKm = showingLeadIn
      ? Number(this.routeMeta.activeLeadInKm.toFixed(3))
      : 0;
    const isInLeadIn = displayedLeadInKm > 0 && riddenKm < displayedLeadInKm;

    const selection = this.resolveRoadSegmentSelection();
    const roadEval = selection.evalState;
    const nextSprint = roadEval
      ? roadEval.nextSprint
      : this.computeNextSegment(
          'sprint',
          riddenKm,
          totalKm,
          this.config.speedKmh
        );
    const nextClimb = roadEval
      ? roadEval.nextClimb
      : this.computeNextSegment('climb', riddenKm, totalKm, this.config.speedKmh);

    roadSegmentDiag.record(
      'road_segment_diagnostic',
      {
        sourcePath: selection.sourcePath,
        reason: selection.sourcePath === 'legacy_1d_fallback' ? `LEGACY_1D_FALLBACK:${selection.reason}` : selection.reason,
        cacheAgeMs: selection.cacheAgeMs,
        cacheIdentityValid: selection.cacheIdentityValid,
        hasCustomSegments: selection.hasCustomSegments,
        riderId: this.watching.id,
        routeId: this.routeMeta.routeId ?? null,
        routeName: this.routeMeta.routeName,
        worldId: this.routeMeta.worldId ?? null,
        lapNumber: Math.max(1, this.routeMeta.currentLap),
        riddenKm,
        isFresh: roadEval ? roadEval.isFresh : false,
        nextSprint: nextSprint ? { name: nextSprint.name, inSegment: nextSprint.inSegment, toStart: nextSprint.distanceToStartM, rem: nextSprint.distanceRemainingM } : null,
        nextClimb: nextClimb ? { name: nextClimb.name, inSegment: nextClimb.inSegment, toStart: nextClimb.distanceToStartM, rem: nextClimb.distanceRemainingM } : null,
      },
      `telemetry:${this.watching.id}`,
      `${selection.sourcePath}:${selection.reason}:${this.routeMeta.routeName}:${Math.max(1, this.routeMeta.currentLap)}:${nextSprint?.name ?? ''}:${nextSprint?.inSegment ?? false}:${nextClimb?.name ?? ''}:${nextClimb?.inSegment ?? false}`
    );

    return {
      worldName: this.routeMeta.worldName,
      routeName: this.routeMeta.routeName,
      totalKm: Number(totalKm.toFixed(3)),
      riddenKm,
      remainingKm: Number(remainingKm.toFixed(2)),
      leadInKm: displayedLeadInKm,
      lapKm: Number((this.routeMeta.lapKm || totalKm).toFixed(2)),
      isInLeadIn,
      currentLap: isInLeadIn ? 0 : Math.max(1, this.routeMeta.currentLap),
      climbingM: simClimbing,
      gradePct,
      currentAltM: this.routeMeta.currentAltM,
      expectedFinishSec,
      progressPct,
      elevationProfile: this.routeMeta.elevationProfile,
      segments: this.routeMeta.segments,
      nextSprint,
      nextClimb,
      activeEfforts: this.segmentTiming.getActiveEfforts().map((effort) => {
        const cacheKey = this.buildPbCacheKey(
          effort.riderId,
          effort.worldId,
          effort.type,
          effort.slug,
          effort.name,
          effort.graphSegmentId
        );
        const hasEntry = this.pbCurveCache.has(cacheKey);
        if (!hasEntry) {
          this.warmPbCacheIfNeeded(
            effort.riderId,
            effort.worldId,
            effort.type,
            effort.slug,
            effort.name,
            effort.graphSegmentId
          );
        }
        const cached = this.pbCurveCache.get(cacheKey);
        const ghost = cached
          ? evaluateGhostComparison({
              elapsedMs: effort.elapsedMs,
              lengthM: effort.lengthM,
              distanceRemainingM: effort.distanceRemainingM,
              pbTotalMs: cached.pbElapsedMs,
              pbSplits: cached.splits,
            })
          : null;
        const ghostStatus: 'loading' | 'no_pb' | 'ready' = cached
          ? 'ready'
          : hasEntry
            ? 'no_pb'
            : 'loading';
        return { ...effort, ghost, ghostStatus };
      }),
      lastCompletedSegment: (() => {
        const recent = this.lastCompletedOutcome;
        if (recent) {
          const finishedMs = Date.parse(recent.finishedAtIso);
          if (Number.isFinite(finishedMs) && Date.now() - finishedMs <= 15_000) {
            return recent;
          }
        }
        return this.segmentTiming.getLastCompletedResult();
      })(),
    };
  }

  public setPenLeader(pen: string, riderId: number | null): ChaseTelemetry {
    const cleanPen = pen.replace(/^PEN\s+/i, '').trim().toUpperCase();
    if (!cleanPen) return this.getTelemetry();
    const nextManual = { ...(this.config.manualPenLeaders ?? {}) };
    if (riderId === null) {
      delete nextManual[cleanPen];
    } else {
      nextManual[cleanPen] = riderId;
    }
    const targetClean = this.config.targetPen.replace(/^PEN\s+/i, '').trim().toUpperCase();
    const chaserClean = this.config.chaserPen.replace(/^PEN\s+/i, '').trim().toUpperCase();
    if (riderId !== null) {
      if (cleanPen === targetClean) this.matchup.targetRiderId = riderId;
      if (cleanPen === chaserClean) this.matchup.chaserRiderId = riderId;
    } else {
      const leaders = this.computePenLeadersWithMap(nextManual);
      const match = leaders.find((l) => l.pen === cleanPen);
      if (cleanPen === targetClean && match?.riderId) this.matchup.targetRiderId = match.riderId;
      if (cleanPen === chaserClean && match?.riderId) this.matchup.chaserRiderId = match.riderId;
    }
    if (
      this.isCompetitiveAutoEvent(this.activeEventContext) ||
      (this.config.pacedChaseMode && this.config.fenceDropped)
    ) {
      this.manualOverrideEventId = this.activeEventContext?.eventId ?? -1;
      this.intelligentTargetId = null;
      this.lastIntelligentSwitchMs = 0;
    }
    this.store?.saveMatchup(this.matchup);
    return this.updateConfig({ manualPenLeaders: nextManual });
  }

  private computePenLeadersWithMap(manualMap: Record<string, number | null>): PenLeaderSummary[] {
    const cleanPen = (p: string) => p.replace(/^PEN\s+/i, '').trim().toUpperCase();
    const targetClean = cleanPen(this.config.targetPen);
    const chaserClean = cleanPen(this.config.chaserPen);
    const penSet = new Set<string>();
    if (targetClean) penSet.add(targetClean);
    if (chaserClean) penSet.add(chaserClean);
    for (const r of this.roster) {
      const p = cleanPen(r.pen);
      if (p) penSet.add(p);
    }

    const result: PenLeaderSummary[] = [];
    for (const pen of penSet) {
      const role: PenLeaderSummary['role'] =
        pen === targetClean ? 'target' : pen === chaserClean ? 'chaser' : 'other';
      const penRiders = this.roster.filter((r) => cleanPen(r.pen) === pen);
      const manualId = manualMap[pen] ?? null;
      const selectionMode: 'auto' | 'manual' = manualId !== null ? 'manual' : 'auto';
      let selected = manualId !== null ? penRiders.find((r) => r.id === manualId) ?? null : null;

      if (manualId !== null && !selected) {
        // Retain unavailable manual selection rather than silently falling back to another rider
        result.push({
          pen,
          role,
          riderId: manualId,
          riderName: `Unavailable (#${manualId})`,
          selectionMode: 'manual',
          powerW: null,
          wkg: null,
          speedKmh: null,
          distanceM: null,
          status: 'Unavailable',
          gapToTargetSec: role === 'target' ? 0 : role === 'chaser' ? Math.round(this.config.gapSec) : null,
        });
        continue;
      }

      if (manualId === null && penRiders.length > 0) {
        const riding = penRiders.filter((r) => r.status === 'Riding');
        const withDist = penRiders.filter((r) => (r.distanceM || 0) > 0);
        const pool = riding.length > 0 ? riding : withDist;
        selected =
          pool.length > 0
            ? [...pool].sort((a, b) => (b.distanceM || 0) - (a.distanceM || 0))[0] ?? null
            : null;
      }

      const live = selected ? this.liveRiders.get(selected.id) : undefined;
      result.push({
        pen,
        role,
        riderId: selected?.id ?? null,
        riderName: selected?.name ?? `Pen ${pen} (No riders)`,
        selectionMode,
        powerW: live ? Math.round(live.powerW) : selected?.powerW ?? null,
        wkg:
          live && (selected?.weightKg ?? 75) > 0
            ? Number((live.powerW / (selected?.weightKg ?? 75)).toFixed(2))
            : selected?.wkg ?? null,
        speedKmh: live ? Number(live.speedKmh.toFixed(1)) : selected?.speedKmh ?? null,
        distanceM: live ? Math.round(live.distanceM) : selected?.distanceM ?? null,
        status: selected?.status ?? 'Ready',
        gapToTargetSec: role === 'target' ? 0 : role === 'chaser' ? Math.round(this.config.gapSec) : null,
      });
    }

    return result.sort((a, b) => {
      const rank = (r: PenLeaderSummary['role']) => (r === 'target' ? 0 : r === 'chaser' ? 1 : 2);
      return rank(a.role) - rank(b.role) || a.pen.localeCompare(b.pen);
    });
  }

  private isCompetitiveAutoEvent(ctx: UniversalEventContext | null): boolean {
    if (!ctx || ctx.formatConfidence === 'LOW') return false;
    return (
      ctx.inferredFormat === 'scratch_crit' ||
      ctx.inferredFormat === 'points_sprint' ||
      ctx.inferredFormat === 'hill_climb' ||
      ctx.inferredFormat === 'elimination' ||
      ctx.inferredFormat === 'ladder' ||
      ctx.inferredFormat === 'itt' ||
      ctx.inferredFormat === 'ttt'
    );
  }

  private isManualOverrideActiveForEvent(): boolean {
    if (this.manualOverrideEventId === null) return false;
    if (this.activeEventContext?.eventId !== undefined) {
      return this.manualOverrideEventId === this.activeEventContext.eventId;
    }
    return this.manualOverrideEventId === -1;
  }

  public isIntelligentTargetingActive(): boolean {
    if (this.isManualOverrideActiveForEvent()) return false;
    if (this.isCompetitiveAutoEvent(this.activeEventContext)) return true;
    return this.config.pacedChaseMode === true && this.config.fenceDropped === true;
  }

  private capturePreEventSnapshot(eventId: number | null) {
    if (this.preEventChaseSnapshot !== null) return;
    this.preEventChaseSnapshot = {
      eventId,
      config: {
        chaserPen: this.config.chaserPen,
        targetPen: this.config.targetPen,
        gapSec: this.config.gapSec,
        initialGapSec: this.config.initialGapSec,
        startDelayMin: this.config.startDelayMin,
        courseKm: this.config.courseKm,
        courseTotalKm: this.config.courseTotalKm,
        manualPenLeaders: { ...(this.config.manualPenLeaders ?? {}) },
        autoStartEnabled: this.config.autoStartEnabled,
        targetStartIso: this.config.targetStartIso,
        chaserStartIso: this.config.chaserStartIso,
        pacedChaseMode: Boolean(this.config.pacedChaseMode),
        fenceDropped: Boolean(this.config.fenceDropped),
        fenceDropRemainingKm: this.config.fenceDropRemainingKm ?? 5,
      },
      matchup: { ...this.matchup },
    };
  }

  private restorePreEventSnapshot(keepPacedMode = false) {
    const snap = this.preEventChaseSnapshot;
    this.preEventChaseSnapshot = null;
    if (!snap) {
      this.config.fenceDropped = false;
      return;
    }
    this.config = {
      ...this.config,
      ...snap.config,
      manualPenLeaders: { ...snap.config.manualPenLeaders },
      pacedChaseMode: keepPacedMode ? snap.config.pacedChaseMode : false,
      fenceDropped: false,
    };
    this.matchup = { ...snap.matchup };
    this.resetLiveGapTracking(true);
    this.syncDefaultGroupsFromConfig();
    this.store?.saveMatchup(this.matchup);
    this.store?.savePreferences({
      chaserPen: this.config.chaserPen,
      targetPen: this.config.targetPen,
      manualPenLeaders: this.config.manualPenLeaders,
      autoStartEnabled: this.config.autoStartEnabled,
      targetStartIso: this.config.targetStartIso,
      chaserStartIso: this.config.chaserStartIso,
      courseTotalKm: this.config.courseTotalKm,
      courseKm: this.config.courseKm,
      pacedChaseMode: this.config.pacedChaseMode,
      fenceDropRemainingKm: this.config.fenceDropRemainingKm,
    });
  }

  private recomputeIntelligentTargetGap(nowMs: number) {
    const TARGET_SWITCH_COOLDOWN_MS = 8_000;
    const feedFresh =
      this.nearby.length > 0 &&
      (isNearbyFeedFresh(this.nearbyFeedKind, this.nearbyUpdatedAt, nowMs) ||
        this.nearby.some((r) => typeof r.freshnessMs === 'number' && r.freshnessMs <= 10_000));

    if (!feedFresh || this.watching.id <= 0) {
      this.intelligentTargetId = null;
      this.matchup.targetRiderId = null;
      this.liveGapDistanceM = null;
      this.liveTargetSpeedKmh = null;
      this.prevPairDist = null;
      this.config.gapSec = 0;
      this.liveGapSource = 'pace';
      return;
    }

    const userWkg =
      this.watching.weightKg && this.watching.weightKg > 0
        ? Number((this.watching.state.power / this.watching.weightKg).toFixed(2))
        : null;

    const result = evaluateStrongestCompetitor({
      nearby: this.nearby,
      watching: {
        id: this.watching.id,
        speedKmh: this.watching.state.speed,
        powerW: this.watching.state.power,
        wkg: userWkg,
      },
      prevState: this.competitorTrackerState,
      nowMs,
    });
    this.competitorTrackerState = result.nextState;

    let chosenId = result.strongest?.athleteId ?? null;
    if (
      this.intelligentTargetId !== null &&
      chosenId !== null &&
      this.intelligentTargetId !== chosenId &&
      nowMs - this.lastIntelligentSwitchMs < TARGET_SWITCH_COOLDOWN_MS
    ) {
      const currentRider = this.nearby.find((r) => r.athleteId === this.intelligentTargetId);
      if (currentRider && isEligibleCompetitor(currentRider, this.watching.id)) {
        chosenId = this.intelligentTargetId;
      }
    }

    const targetRider =
      chosenId !== null ? this.nearby.find((r) => r.athleteId === chosenId) ?? null : null;

    if (!targetRider || chosenId === null) {
      this.intelligentTargetId = null;
      this.matchup.targetRiderId = null;
      this.liveGapDistanceM = null;
      this.liveTargetSpeedKmh = null;
      this.prevPairDist = null;
      this.config.gapSec = 0;
      this.liveGapSource = 'pace';
      return;
    }

    if (this.intelligentTargetId !== chosenId) {
      this.intelligentTargetId = chosenId;
      this.lastIntelligentSwitchMs = nowMs;
    }

    this.matchup.targetRiderId = chosenId;
    this.matchup.chaserRiderId = this.watching.id;
    this.matchup.deficitSec = 0;

    this.liveTargetSpeedKmh = targetRider.speedKmh;
    this.liveChaserSpeedKmh = this.watching.state.speed;
    if (this.watching.state.speed > 1) {
      this.config.speedKmh = this.watching.state.speed;
    }
    if (this.watching.state.power > 0) {
      this.config.powerW = this.watching.state.power;
    }

    const refSpeedMps = Math.max(5.5, (targetRider.speedKmh || this.watching.state.speed || 35) / 3.6);
    this.liveGapDistanceM =
      typeof targetRider.gapMeters === 'number'
        ? Math.round(Math.abs(targetRider.gapMeters))
        : Math.round(Math.abs(targetRider.gapSec) * refSpeedMps);
    this.config.gapSec = Number(Math.abs(targetRider.gapSec).toFixed(1));
    this.liveGapSource = 'road';
    this.lastPairedGapUpdateMs = nowMs;
  }

  public setActiveEventContext(ctx: UniversalEventContext | null): void {
    const prevEventId = this.activeEventContext?.eventId ?? null;
    const nextEventId = ctx?.eventId ?? null;
    this.activeEventContext = ctx;

    if (ctx === null) {
      this.manualOverrideEventId = null;
      this.intelligentTargetId = null;
      this.lastIntelligentSwitchMs = 0;
      this.competitorTrackerState = createCompetitorTrackerState();
      if (this.preEventChaseSnapshot !== null) {
        this.restorePreEventSnapshot(false);
      } else {
        this.config.fenceDropped = false;
      }
      return;
    }

    if (prevEventId !== nextEventId) {
      if (this.preEventChaseSnapshot !== null) {
        this.restorePreEventSnapshot(false);
      }
      this.manualOverrideEventId = null;
      this.intelligentTargetId = null;
      this.lastIntelligentSwitchMs = 0;
      this.competitorTrackerState = createCompetitorTrackerState();

      if (this.isCompetitiveAutoEvent(ctx)) {
        this.capturePreEventSnapshot(ctx.eventId);
        // Safeguard: never inherit yesterday's persisted matchup or timing into today's competitive race
        this.config.autoStartEnabled = false;
        this.config.targetStartIso = null;
        this.config.chaserStartIso = null;
        this.config.manualPenLeaders = {};
        this.config.pacedChaseMode = false;
        this.config.fenceDropped = false;
        this.config.gapSec = 0;
        this.matchup.targetRiderId = null;
        this.matchup.chaserRiderId = this.watching.id > 0 ? this.watching.id : null;
        this.matchup.deficitSec = 0;
        this.resetLiveGapTracking(true);
      }
    }
  }

  public getActiveEventContext(): UniversalEventContext | null {
    return this.activeEventContext;
  }

  public getTelemetry(): ChaseTelemetry {
    const nowMs = Date.now();
    const hasNetPair = this.lastNetChaseUpdateMs > 0 && nowMs - this.lastNetChaseUpdateMs <= 8_000;
    const hasPaired =
      hasNetPair || (this.status.source === 'zwift' && this.hasActivePairedLiveGap(nowMs));
    const derived = computeDerivedChase(
      this.config,
      this.matchup.deficitSec,
      hasPaired
        ? {
            gapDistanceM: this.liveGapDistanceM,
            targetSpeedKmh: this.liveTargetSpeedKmh,
            chaserSpeedKmh: this.liveChaserSpeedKmh,
            liveGapSource: this.liveGapSource,
          }
        : {
            gapDistanceM: this.liveGapDistanceM,
            targetSpeedKmh: null,
            chaserSpeedKmh: null,
            liveGapSource: 'pace',
          }
    );

    // Build ordered timing table from active groups
    const sortedGroups = [...this.groups].sort((a, b) => a.gapSec - b.gapSec);
    const leaderGap = sortedGroups[0]?.gapSec ?? 0;

    const timingRows: TimingRow[] = sortedGroups.map((g, idx) => {
      const normalizedGap = Number((g.gapSec - leaderGap).toFixed(1));
      const prevGap =
        idx === 0 ? 0 : Number((sortedGroups[idx - 1].gapSec - leaderGap).toFixed(1));
      return {
        pos: idx + 1,
        pen: g.label,
        gapSec: idx === 0 ? null : normalizedGap,
        intervalSec: idx === 0 ? null : Number((normalizedGap - prevGap).toFixed(1)),
        speedKmh: g.speedKmh,
        wkg: g.wkg,
        riders: g.size,
        isChaser: g.label === this.config.chaserPen || g.watching,
        isTarget: g.label === this.config.targetPen,
      };
    });

    const activeNearby = this.getNearbyForDisplay(nowMs);
    const tacticalNearby = this.getNearbyForTactics(nowMs);
    const currentPeloton = isNearbyFeedFresh(
      this.nearbyFeedKind,
      this.nearbyUpdatedAt,
      nowMs
    )
      ? this.peloton
      : null;

    return {
      timestamp: Date.now(),
      source: this.status.source,
      connected: this.status.connected,
      sourceLabel: this.status.message,
      live: !this.config.paused && this.status.connected,
      paused: this.config.paused,
      config: { ...this.config },
      derived,
      timingRows,
      watching: this.watching,
      groups: sortedGroups,
      nearby: activeNearby,
      peloton: currentPeloton ?? {
        totalNearby: activeNearby.length,
        aheadCount: activeNearby.filter((r) => !r.isWatching && r.gapSec < 0).length,
        behindCount: activeNearby.filter((r) => !r.isWatching && r.gapSec > 0).length,
        groups: [],
        radarDots: [],
        trail: [],
        liveRiders: activeNearby,
      },
      chat: this.chatMessages,
      route: this.buildRouteTelemetry(),
      roster: [...this.roster],
      matchup: { ...this.matchup },
      penLeaders: this.computePenLeadersWithMap(this.config.manualPenLeaders ?? {}),
      activeEvent: this.activeEventContext,
      tactical: this.buildTacticalTelemetry(tacticalNearby),
      ttt: this.buildTttState(tacticalNearby),
      squad: {
        roomCode: this.squadRoomCode,
        members: Array.from(this.squadMembers.values()).sort((a, b) => a.gapSec - b.gapSec),
      },
      netSync: this.netSyncStatus ?? undefined,
      hasMonitorAccount:
        this.hasMonitorConfigured || Boolean(this.store?.getPublicAuthInfo().monitorUsername),
    };
  }
}

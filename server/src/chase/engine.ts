import { findZwiftRoute } from '../providers/routeCatalog.js';
import type { LocalStore } from '../storage/store.js';
import type {
  ChaseConfig,
  ChaseTelemetry,
  GapTrend,
  MatchupState,
  NextSegmentCountdown,
  ProviderStatus,
  RacePhase,
  RosterRider,
  RouteElevationPoint,
  RouteSegmentInfo,
  RouteTelemetry,
  SauceAthlete,
  SauceGroup,
  SauceNearbyRider,
  TimingRow,
} from '../types.js';

export const DEFAULT_CHASE_CONFIG: ChaseConfig = {
  chaserPen: 'PEN C',
  targetPen: 'PEN D',
  gapSec: 498.7,
  initialGapSec: 540, // 9 min default start delay
  startDelayMin: 9,
  closingSecPerKm: 15,
  courseKm: 37.42,
  courseTotalKm: 40.0,
  speedKmh: 38,
  powerW: 230,
  riderWeightKg: null,
  penStartTime: '',
  autoStartEnabled: false,
  targetStartIso: null,
  chaserStartIso: null,
  elapsedSec: 258, // 4:18
  paused: false,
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

/**
 * Computes chaser speed needed to catch target in the remaining course distance.
 */
export function computeDerivedChase(config: ChaseConfig, deficitSec = 540) {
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

  const safeSpeed = Math.max(1, speedKmh);
  const safeCourse = Math.max(0.01, courseKm);
  const chaserSecPerKm = 3600 / safeSpeed;

  // If closingSecPerKm > 0, target is slower in sec/km -> targetSecPerKm = chaserSecPerKm + closingSecPerKm
  const targetSecPerKm = Math.max(20, chaserSecPerKm + closingSecPerKm);
  const targetSpeedKmh = Number((3600 / targetSecPerKm).toFixed(2));

  let gapStatus: GapTrend = 'HOLDING';
  if (gapSec <= 0) {
    gapStatus = 'CAUGHT';
  } else if (closingSecPerKm > 0.2) {
    gapStatus = 'CLOSING';
  } else if (closingSecPerKm < -0.2) {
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
    kmToSpare = Number(safeCourse.toFixed(2));
    atTheLineGapSec = 0;
    atTheLineStatus = 'CAUGHT';
    catchPredicted = true;
  } else if (closingSecPerKm > 0.05) {
    distanceToCatchKm = gapSec / closingSecPerKm;
    timeToCatchSec = (distanceToCatchKm / safeSpeed) * 3600;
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
  } else {
    atTheLineStatus = closingSecPerKm < -0.05 ? 'BEHIND' : 'HOLDING';
    atTheLineGapSec = Number((gapSec - safeCourse * closingSecPerKm).toFixed(1));
  }

  // Required closing rate to catch exactly at the finish line
  const requiredClosingSecPerKm = gapSec > 0 ? gapSec / safeCourse : 0;
  const requiredChaserSecPerKm = Math.max(30, targetSecPerKm - requiredClosingSecPerKm);
  const requiredSpeedKmh = 3600 / requiredChaserSecPerKm;

  // Also compute power needed to match or catch at a decisive threshold
  const powerNeededW =
    gapSec <= 0
      ? powerW
      : estimatePowerForSpeed(
          Math.max(requiredSpeedKmh, targetSpeedKmh + 2.5),
          safeSpeed,
          powerW,
          riderWeightKg,
          draftFactor
        );

  const powerDeltaW = powerNeededW - Math.round(powerW);
  const powerNeededWkg =
    riderWeightKg && riderWeightKg > 0
      ? Number((powerNeededW / riderWeightKg).toFixed(2))
      : null;

  const denom = Math.max(1, initialGapSec, gapSec);
  const progressPct =
    gapSec <= 0 ? 100 : Math.max(0, Math.min(100, ((denom - gapSec) / denom) * 100));

  return {
    racePhase: autoPhase.racePhase,
    targetCountdownSec: autoPhase.targetCountdownSec,
    chaserCountdownSec: autoPhase.chaserCountdownSec,
    gapStatus,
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
  private groups: SauceGroup[] = [];
  private nearby: SauceNearbyRider[] = [];
  private routeMeta: {
    worldName: string;
    routeName: string;
    lap: boolean;
    lapKm: number;
    leadInKm: number;
    climbingM: number;
    gradePct: number;
    currentAltM?: number;
    segments: RouteSegmentInfo[];
    elevationProfile: RouteElevationPoint[];
  } = {
    worldName: 'Watopia',
    routeName: "Watopia's Waistband",
    lap: true,
    lapKm: 25.46,
    leadInKm: 2.28,
    climbingM: 12,
    gradePct: 0.0,
    segments: [],
    elevationProfile: [],
  };
  private lastAltSample: { km: number; alt: number; riderId?: number } | null = null;
  private watching: SauceAthlete;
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

  constructor(initial?: Partial<ChaseConfig>, store?: LocalStore) {
    this.store = store;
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
      ...initial,
    };

    this.roster =
      saved?.roster && Array.isArray(saved.roster)
        ? saved.roster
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

  public updateMatchup(patch: Partial<MatchupState> & { swap?: boolean; deficitDeltaSec?: number }): ChaseTelemetry {
    if (patch.swap) {
      const prevTarget = this.matchup.targetRiderId;
      this.matchup.targetRiderId = this.matchup.chaserRiderId;
      this.matchup.chaserRiderId = prevTarget;
    }
    if (patch.targetRiderId !== undefined) this.matchup.targetRiderId = patch.targetRiderId;
    if (patch.chaserRiderId !== undefined) this.matchup.chaserRiderId = patch.chaserRiderId;
    if (patch.mode !== undefined) this.matchup.mode = patch.mode;

    if (patch.deficitDeltaSec !== undefined) {
      const nextDef = Math.max(0, this.matchup.deficitSec + patch.deficitDeltaSec);
      this.matchup.deficitSec = nextDef;
      this.updateConfig({
        startDelayMin: Number((nextDef / 60).toFixed(2)),
        gapSec: nextDef,
        initialGapSec: Math.max(60, nextDef),
      });
    } else if (patch.deficitSec !== undefined) {
      const nextDef = Math.max(0, patch.deficitSec);
      this.matchup.deficitSec = nextDef;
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
  }

  public updateConfig(patch: Partial<ChaseConfig>): ChaseTelemetry {
    const next = { ...this.config, ...patch };
    if (patch.startDelayMin !== undefined && patch.initialGapSec === undefined) {
      next.initialGapSec = Math.max(60, patch.startDelayMin * 60);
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
      patch.chaserStartIso !== undefined
    ) {
      this.store?.savePreferences({
        chaserPen: next.chaserPen,
        targetPen: next.targetPen,
        riderWeightKg: next.riderWeightKg,
        autoStartEnabled: next.autoStartEnabled,
        targetStartIso: next.targetStartIso,
        chaserStartIso: next.chaserStartIso,
      });
    }
    this.syncDefaultGroupsFromConfig();
    return this.getTelemetry();
  }

  public nudgeGap(deltaSec: number): ChaseTelemetry {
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
    return this.updateConfig({
      gapSec: resetGap,
      initialGapSec: resetGap,
      courseKm: this.config.courseTotalKm,
      elapsedSec: 0,
      paused: false,
    });
  }

  public setGroups(groups: SauceGroup[]) {
    this.groups = groups;
  }

  public setNearby(riders: SauceNearbyRider[]) {
    this.nearby = riders;
  }

  public setRouteMeta(patch: Partial<typeof this.routeMeta>) {
    this.routeMeta = { ...this.routeMeta, ...patch };
  }

  public getRouteLoopMeta() {
    return {
      lap: this.routeMeta.lap,
      lapKm: this.routeMeta.lapKm,
      leadInKm: this.routeMeta.leadInKm,
      firstLapKm: Number((this.routeMeta.lapKm + this.routeMeta.leadInKm).toFixed(2)),
    };
  }

  public applyZwiftRoute(
    query: { id?: number; name?: string },
    checkpoint?: number,
    totalCheckpoints?: number
  ) {
    const resolved = findZwiftRoute(query);
    if (resolved) {
      const sameRoute = this.routeMeta.routeName === resolved.name;
      this.routeMeta.worldName = resolved.world;
      this.routeMeta.routeName = resolved.name;
      this.routeMeta.lap = resolved.lap;
      this.routeMeta.lapKm = resolved.totalKm;
      this.routeMeta.leadInKm = resolved.leadInKm;
      this.routeMeta.segments = resolved.segments;
      if (!sameRoute || this.routeMeta.elevationProfile.length === 0) {
        this.routeMeta.elevationProfile = resolved.baselineProfile;
        this.lastAltSample = null;
      }
      this.config.courseTotalKm = Number((resolved.totalKm + resolved.leadInKm).toFixed(2));
    } else if (query.name) {
      this.routeMeta.routeName = query.name;
    }

    if (
      checkpoint !== undefined &&
      totalCheckpoints !== undefined &&
      totalCheckpoints > 0
    ) {
      const frac = Math.max(0, Math.min(1, checkpoint / totalCheckpoints));
      const remaining = Math.max(0, this.config.courseTotalKm * (1 - frac));
      this.config.courseKm = Number(remaining.toFixed(2));
    }
  }

  public recordLiveElevation(distanceKm: number, altitudeM: number, riderId?: number) {
    if (!Number.isFinite(altitudeM) || !Number.isFinite(distanceKm)) return;
    this.routeMeta.currentAltM = Number(altitudeM.toFixed(1));

    // Reset grade baseline when switching watched riders or jumping in distance
    if (
      !this.lastAltSample ||
      (riderId !== undefined && this.lastAltSample.riderId !== riderId) ||
      Math.abs(distanceKm - this.lastAltSample.km) > 0.5
    ) {
      this.lastAltSample = { km: distanceKm, alt: altitudeM, riderId };
      this.routeMeta.gradePct = 0;
      this.watching.state.grade = 0;
      return;
    }

    if (distanceKm >= this.lastAltSample.km + 0.025) {
      const dMeters = (distanceKm - this.lastAltSample.km) * 1000;
      const dAlt = altitudeM - this.lastAltSample.alt;
      const rawGrade = Math.max(-25, Math.min(25, (dAlt / dMeters) * 100));
      const smoothed = Number((this.routeMeta.gradePct * 0.4 + rawGrade * 0.6).toFixed(1));
      const finalGrade = Math.abs(smoothed) < 0.25 ? 0 : smoothed;
      this.routeMeta.gradePct = finalGrade;
      this.watching.state.grade = finalGrade;
      this.lastAltSample = { km: distanceKm, alt: altitudeM, riderId };
    }
  }

  public setWatching(athlete: SauceAthlete) {
    this.watching = athlete;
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
      const sinceTargetSec = Math.max(0, (now - auto.targetMs) / 1000);
      this.config.paused = false;
      this.config.elapsedSec = Number(sinceTargetSec.toFixed(1));
      this.config.gapSec = Number(sinceTargetSec.toFixed(1));
      this.syncDefaultGroupsFromConfig();
      this.status.lastUpdateTs = now;
      return this.getTelemetry();
    }

    if (auto.racePhase === 'RACING' && auto.targetMs !== null && auto.chaserMs !== null) {
      if (this.lastAutoPhase !== 'RACING') {
        // Chaser pen just rolled out!
        const fullDelaySec = Math.max(0, (auto.chaserMs - auto.targetMs) / 1000);
        this.config.paused = false;
        this.config.initialGapSec = Math.max(60, fullDelaySec);
        if (this.lastAutoPhase === 'TARGET_OUT_CHASER_WAITING' || this.lastAutoPhase === 'PRE_TARGET') {
          this.config.gapSec = Number(fullDelaySec.toFixed(1));
          this.config.courseKm = this.config.courseTotalKm;
        }
      }
      this.lastAutoPhase = 'RACING';
      this.config.elapsedSec = Number(Math.max(0, (now - auto.targetMs) / 1000).toFixed(1));
    } else {
      this.lastAutoPhase = 'MANUAL';
    }

    if (!this.config.paused && this.status.source === 'simulator') {
      const distDeltaKm = (this.config.speedKmh / 3600) * dtSec;
      const nextCourseKm = Math.max(0, this.config.courseKm - distDeltaKm);
      const gapDelta = this.config.closingSecPerKm * distDeltaKm;
      const nextGap = this.config.gapSec - gapDelta;

      this.config.courseKm = Number(nextCourseKm.toFixed(3));
      this.config.gapSec = Number(nextGap.toFixed(2));
      if (auto.racePhase === 'MANUAL') {
        this.config.elapsedSec = Number((this.config.elapsedSec + dtSec).toFixed(1));
      }
      if (this.config.courseKm <= 0) {
        this.config.paused = true;
      }
      this.syncDefaultGroupsFromConfig();
      this.status.lastUpdateTs = now;
    }
    return this.getTelemetry();
  }

  private buildWatchingAthlete(): SauceAthlete {
    const prev = this.watching?.state;
    const isSim = this.status.source === 'simulator' && !this.config.paused;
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
        heartrate: this.status.source === 'zwift' ? (prev?.heartrate ?? 0) : simHr,
        cadence: this.status.source === 'zwift' ? (prev?.cadence ?? 0) : simCadence,
        draft: this.status.source === 'zwift' ? (prev?.draft ?? 0) : Math.max(0, simDraft),
        distanceKm: Number(
          Math.max(0, this.config.courseTotalKm - this.config.courseKm).toFixed(2)
        ),
        elapsedSec: Math.round(this.config.elapsedSec),
        grade: this.status.source === 'zwift' ? (prev?.grade ?? 0) : simGrade,
      },
      stats: {
        powerAvg: Math.round(this.config.powerW * 0.96),
        powerMax: Math.round(this.config.powerW * 1.45),
        speedAvg: Number((this.config.speedKmh * 0.98).toFixed(1)),
      },
    };
  }

  private buildDefaultGroups(): SauceGroup[] {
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
    this.watching = this.buildWatchingAthlete();
    if (this.status.source === 'simulator' || this.status.source === 'manual') {
      this.groups = this.buildDefaultGroups();
    }
  }

  private buildSimulatedNearby(): SauceNearbyRider[] {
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

    const list: SauceNearbyRider[] = names.map((name, idx) => {
      const gapOffset = (idx - 3) * 4 + (idx < 3 ? -2 : 2);
      const riderWkg = Number(Math.max(1.2, myWkg + (3 - idx) * 0.2).toFixed(1));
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

  private computeNextSegment(
    type: 'sprint' | 'climb',
    riddenKm: number,
    totalKm: number,
    speedKmh: number
  ): NextSegmentCountdown | null {
    const candidates = this.routeMeta.segments.filter((s) => s.type === type);
    if (candidates.length === 0) return null;

    const speedMps = speedKmh > 1 ? speedKmh / 3.6 : null;

    // 1. Are we currently inside one of these segments?
    const active = candidates.find((s) => riddenKm >= s.fromKm && riddenKm <= s.toKm);
    if (active) {
      const remM = Math.max(0, Math.round((active.toKm - riddenKm) * 1000));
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
    const totalKm = Math.max(0.1, this.config.courseTotalKm);
    const remainingKm = Math.max(0, this.config.courseKm);
    const riddenKm = Math.max(0, Number((totalKm - remainingKm).toFixed(2)));
    const progressPct = Math.min(100, Math.max(0, Number(((riddenKm / totalKm) * 100).toFixed(1))));
    const safeSpeed = Math.max(5, this.config.speedKmh);
    const expectedFinishSec = remainingKm > 0 ? Math.round((remainingKm / safeSpeed) * 3600) : 0;

    const simClimbing =
      this.status.source === 'simulator'
        ? Math.round(this.routeMeta.climbingM + riddenKm * 4.5)
        : this.routeMeta.climbingM;

    const gradePct =
      this.status.source === 'simulator'
        ? this.watching.state.grade
        : this.routeMeta.gradePct;

    return {
      worldName: this.routeMeta.worldName,
      routeName: this.routeMeta.routeName,
      totalKm: Number(totalKm.toFixed(2)),
      riddenKm,
      remainingKm: Number(remainingKm.toFixed(2)),
      climbingM: simClimbing,
      gradePct,
      currentAltM: this.routeMeta.currentAltM,
      expectedFinishSec,
      progressPct,
      elevationProfile: this.routeMeta.elevationProfile,
      segments: this.routeMeta.segments,
      nextSprint: this.computeNextSegment('sprint', riddenKm, totalKm, this.config.speedKmh),
      nextClimb: this.computeNextSegment('climb', riddenKm, totalKm, this.config.speedKmh),
    };
  }

  public getTelemetry(): ChaseTelemetry {
    const derived = computeDerivedChase(this.config, this.matchup.deficitSec);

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

    const activeNearby =
      this.nearby.length > 0 ? this.nearby : this.buildSimulatedNearby();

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
      route: this.buildRouteTelemetry(),
      roster: [...this.roster],
      matchup: { ...this.matchup },
    };
  }
}

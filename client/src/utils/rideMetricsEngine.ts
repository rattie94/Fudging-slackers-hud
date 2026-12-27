import type { ChaseTelemetry } from '../types';

export type MetricAvailability = 'ready' | 'warming_up' | 'unavailable' | 'stale';

export interface MetricValue<T> {
  value: T | null;
  status: MetricAvailability;
  warmupPct?: number;
}

export interface LapSplitSummary {
  lapNumber: number;
  durationSec: number;
  distanceKm: number | null;
  avgPowerW: number | null;
  normalizedPowerW: MetricValue<number>;
  intensityFactor: MetricValue<number>;
  kj: number;
  avgHrBpm: number | null;
  avgWkg: number | null;
  deltaPowerW: number | null;
  deltaDurationSec: number | null;
}

export interface LapHistoryComparisons {
  bestAvgPowerLap: number | null;
  bestNpLap: number | null;
  highestAvgHrLap: number | null;
  fastestLap: number | null;
}
export interface TrendPoint {
  tsMs: number;
  value: number | null;
  gapBreak?: boolean;
}

export interface LiveTrendsSnapshot {
  windowSec: number;
  power: { status: MetricAvailability; currentW: number | null; points: TrendPoint[] };
  wPrime: { status: MetricAvailability; currentPct: number | null; currentKj: number | null; points: TrendPoint[] };
  draft: {
    status: MetricAvailability;
    currentWatts: number | null;
    zone: 'wind' | 'partial' | 'sweet_spot' | null;
    points: TrendPoint[];
  };
}

export interface PowerZoneBucket {
  zone: number;
  label: string;
  seconds: number;
  pct: number;
}

export type RideCompletionReason = 'manual' | 'auto_session_end' | 'recovered';

export interface RideSummaryZoneBucket {
  zone: number;
  label: string;
  seconds: number;
  pct: number;
}

export interface RideSummaryLap {
  lapNumber: number;
  durationSec: number;
  distanceKm: number | null;
  avgPowerW: number | null;
  normalizedPowerW: number | null;
  intensityFactor: number | null;
  kj: number;
  avgHrBpm: number | null;
  avgWkg: number | null;
}

export interface RideSummaryRecord {
  id: string;
  rideKey: string;
  riderId: number;
  riderName: string;
  routeName: string | null;
  worldName: string | null;
  startedAtMs: number;
  endedAtMs: number;
  completionReason: RideCompletionReason;
  activeDurationSec: number;
  distanceKm: number | null;
  elevationGainM: number | null;
  avgPowerW: number | null;
  normalizedPowerW: number | null;
  intensityFactor: number | null;
  tss: number | null;
  totalKj: number | null;
  avgHrBpm: number | null;
  maxHrBpm: number | null;
  avgWkg: number | null;
  peak5sW: number | null;
  peak15sW: number | null;
  peak1mW: number | null;
  peak5mW: number | null;
  peak10mW?: number | null;
  peak20mW: number | null;
  peak30mW?: number | null;
  efficiencyFactor: number | null;
  decouplingPct: number | null;
  firstHalfEfficiency: number | null;
  secondHalfEfficiency: number | null;
  steadyStateQuality: SteadyStateQuality;
  wPrimeMinPct: number | null;
  wPrimeMaxJ: number | null;
  draftSavedKj: number | null;
  draftAvgWatts: number | null;
  zones: RideSummaryZoneBucket[] | null;
  laps: RideSummaryLap[];
  ftpW: number | null;
  weightKg: number | null;
}

export interface RideComparisonMetric {
  label: string;
  unit: string;
  valA: number | null;
  valB: number | null;
  delta: number | null;
  note: string;
}

export interface RideComparisonResult {
  rideA: RideSummaryRecord;
  rideB: RideSummaryRecord;
  metrics: RideComparisonMetric[];
  zoneDeltas: Array<{ zone: number; label: string; pctA: number | null; pctB: number | null; deltaPct: number | null }>;
  lapComparisonNote: string;
}

export interface RideMetricsSample {
  timestampMs: number;
  riderId?: number | null;
  riderName?: string | null;
  routeName?: string | null;
  worldName?: string | null;
  climbingM?: number | null;
  powerW: number | null;
  speedKmh: number | null;
  heartrateBpm: number | null;
  cadenceRpm: number | null;
  distanceKm: number | null;
  elapsedSec: number | null;
  paused: boolean;
  draftPct: number | null;
  draftSavedWatts: number | null;
  draftSavedKj: number | null;
  draftZone: 'wind' | 'partial' | 'sweet_spot' | null;
  ftpW: number | null;
  cpWatts: number | null;
  weightKg: number | null;
  wPrimeMaxJ: number | null;
  wPrimeBalJ: number | null;
  wPrimePct: number | null;
  tacticalNormalizedPowerW: number | null;
  tacticalAvgPowerW: number | null;
  currentLap: number | null;
  connected: boolean;
}

export type SteadyStateQuality = 'GOOD' | 'VARIABLE' | 'INSUFFICIENT';

export interface EfficiencySnapshot {
  efficiencyFactor: MetricValue<number>;
  efEligibleDurationSec: number;
  efHrCoveragePct: number | null;
  decouplingPct: MetricValue<number>;
  firstHalfEfficiency: number | null;
  secondHalfEfficiency: number | null;
  decouplingDurationSec: number;
  pairedCoveragePct: number | null;
  half1CoveragePct: number | null;
  half2CoveragePct: number | null;
  steadyStateQuality: SteadyStateQuality;
  powerCvPct: number | null;
  unavailableReason: string | null;
}

export interface RideMetricsSnapshot {
  status: MetricAvailability;
  lastUpdatedMs: number | null;
  activeDurationSec: number;
  power: {
    currentW: MetricValue<number>;
    avg3sW: MetricValue<number>;
    avg5sW: MetricValue<number>;
    avg10sW: MetricValue<number>;
    avg1mW: MetricValue<number>;
    avg5mW: MetricValue<number>;
    avg20mW: MetricValue<number>;
    wkg: MetricValue<number>;
    peaks: Array<{ durationSec: number; label: string; metric: MetricValue<number> }>;
  };
  trainingLoad: {
    normalizedPowerW: MetricValue<number>;
    intensityFactor: MetricValue<number>;
    tss: MetricValue<number>;
    accumulatedKj: MetricValue<number>;
  };
  effort: {
    lapNumber: number;
    lapAvgPowerW: MetricValue<number>;
    lapDurationSec: MetricValue<number>;
    lapDistanceKm: MetricValue<number>;
    lapAvgHrBpm: MetricValue<number>;
    lapKj: MetricValue<number>;
    lapNormalizedPowerW: MetricValue<number>;
    zones: MetricValue<PowerZoneBucket[]>;
    wPrimeBalJ: MetricValue<number>;
    wPrimePct: MetricValue<number>;
    wPrimeMaxJ: number | null;
  };
  lapHistory: {
    completedLaps: LapSplitSummary[];
    comparisons: LapHistoryComparisons;
  };
  liveTrends: LiveTrendsSnapshot;
  efficiency: EfficiencySnapshot;
  draft: {
    savedWatts: MetricValue<number>;
    savedKj: MetricValue<number>;
    zone: 'wind' | 'partial' | 'sweet_spot' | null;
    trend: 'rising' | 'steady' | 'falling' | 'unavailable';
  };
}

interface BufferedPowerSample {
  tsMs: number;
  powerW: number;
  dtSec: number;
}

const ZONE_DEFS = [
  { zone: 1, label: 'Z1 Rec', maxPct: 0.55 },
  { zone: 2, label: 'Z2 End', maxPct: 0.75 },
  { zone: 3, label: 'Z3 Tmp', maxPct: 0.90 },
  { zone: 4, label: 'Z4 Thr', maxPct: 1.05 },
  { zone: 5, label: 'Z5 VO2', maxPct: 1.20 },
  { zone: 6, label: 'Z6 Ana', maxPct: 1.50 },
  { zone: 7, label: 'Z7 Neu', maxPct: Infinity },
];

export function formatPeakDurationLabel(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec % 60 === 0) return `${sec / 60}m`;
  return `${sec}s`;
}

export function telemetryToRideMetricsSample(telemetry: ChaseTelemetry): RideMetricsSample {
  const tsMs =
    typeof telemetry.timestamp === 'number'
      ? telemetry.timestamp
      : telemetry.timestamp
        ? Date.parse(String(telemetry.timestamp)) || Date.now()
        : Date.now();
  const st = telemetry.watching?.state;
  const tac = telemetry.tactical;

  return {
    timestampMs: tsMs,
    riderId: typeof telemetry.watching?.id === 'number' ? telemetry.watching.id : null,
    riderName: telemetry.watching?.fullName ?? null,
    routeName: telemetry.route?.routeName ?? null,
    worldName: telemetry.route?.worldName ?? null,
    climbingM:
      typeof telemetry.route?.climbingM === 'number' &&
      Number.isFinite(telemetry.route.climbingM) &&
      telemetry.route.climbingM >= 0
        ? telemetry.route.climbingM
        : null,
    powerW: typeof st?.power === 'number' && Number.isFinite(st.power) ? st.power : null,
    speedKmh: typeof st?.speed === 'number' && Number.isFinite(st.speed) ? st.speed : null,
    heartrateBpm: typeof st?.heartrate === 'number' && Number.isFinite(st.heartrate) ? st.heartrate : null,
    cadenceRpm: typeof st?.cadence === 'number' && Number.isFinite(st.cadence) ? st.cadence : null,
    distanceKm: typeof st?.distanceKm === 'number' && Number.isFinite(st.distanceKm) ? st.distanceKm : null,
    elapsedSec: typeof st?.elapsedSec === 'number' && Number.isFinite(st.elapsedSec) ? st.elapsedSec : null,
    paused: Boolean(telemetry.paused || telemetry.config?.paused),
    draftPct: typeof st?.draft === 'number' && Number.isFinite(st.draft) ? st.draft : null,
    draftSavedWatts: typeof tac?.draftSavedWatts === 'number' && Number.isFinite(tac.draftSavedWatts) ? tac.draftSavedWatts : null,
    draftSavedKj: typeof tac?.draftSavedKj === 'number' && Number.isFinite(tac.draftSavedKj) ? tac.draftSavedKj : null,
    draftZone: tac?.draftZone ?? null,
    ftpW: typeof telemetry.watching?.ftp === 'number' && telemetry.watching.ftp > 0 ? telemetry.watching.ftp : null,
    cpWatts: null,
    weightKg:
      typeof telemetry.watching?.weightKg === 'number' && telemetry.watching.weightKg > 20
        ? telemetry.watching.weightKg
        : typeof telemetry.config?.riderWeightKg === 'number' && telemetry.config.riderWeightKg > 20
          ? telemetry.config.riderWeightKg
          : null,
    wPrimeMaxJ: typeof tac?.wPrimeMaxJ === 'number' && tac.wPrimeMaxJ >= 5000 ? tac.wPrimeMaxJ : null,
    wPrimeBalJ: typeof tac?.wPrimeBalJ === 'number' ? tac.wPrimeBalJ : null,
    wPrimePct: typeof tac?.wPrimePct === 'number' ? tac.wPrimePct : null,
    tacticalNormalizedPowerW: typeof tac?.normalizedPowerW === 'number' && tac.normalizedPowerW > 0 ? tac.normalizedPowerW : null,
    tacticalAvgPowerW: typeof tac?.avgPowerW === 'number' && tac.avgPowerW > 0 ? tac.avgPowerW : null,
    currentLap: typeof telemetry.route?.currentLap === 'number' ? telemetry.route.currentLap : null,
    connected: Boolean(telemetry.connected),
  };
}

export class RideMetricsTracker {
  private lastSampleTsMs: number | null = null;
  private lastElapsedSec: number | null = null;
  private lastRouteLap: number | null = null;
  private lastSample: RideMetricsSample | null = null;

  private samples: BufferedPowerSample[] = [];
  private trendPoints: Array<{
    tsMs: number;
    powerW: number | null;
    wPrimePct: number | null;
    draftSavedWatts: number | null;
    gapBreak: boolean;
  }> = [];
  private wasPausedOrDisconnected = false;
  private draftHistory: Array<{ tsMs: number; watts: number }> = [];

  private activeDurationSec = 0;
  private accumulatedKj = 0;
  private np30RollingSum4 = 0;
  private np30Count = 0;
  private npPairedRollingSum4 = 0;
  private npPairedCount = 0;
  private npEligibleHrSum = 0;
  private efficiencyIntervals: Array<{ dtSec: number; powerW: number; hrBpm: number | null }> = [];
  private zoneSeconds = [0, 0, 0, 0, 0, 0, 0];
  private peaksByDuration = new Map<number, number>();

  private lapNumber = 1;
  private lapDurationSec = 0;
  private lapPowerSum = 0;
  private lapPowerCount = 0;
  private lapKj = 0;
  private lapHrSum = 0;
  private lapHrCount = 0;
  private lapSamples: BufferedPowerSample[] = [];
  private lapNp30Sum4 = 0;
  private lapNp30Count = 0;
  private lapStartDistanceKm: number | null = null;
  private lastLapTriggerTsMs: number | null = null;
  private completedLaps: LapSplitSummary[] = [];

  private sessionStartedAtMs: number | null = null;
  private maxElapsedSec = 0;
  private idleSinceTsMs: number | null = null;
  private totalPowerSum = 0;
  private totalPowerCount = 0;
  private totalHrSum = 0;
  private totalHrCount = 0;
  private maxHrBpm: number | null = null;
  private startDistanceKm: number | null = null;
  private maxDistanceKm: number | null = null;
  private lastValidClimbingM: number | null = null;
  private accumulatedClimbingM = 0;
  private climbingSampleCount = 0;
  private hasReliableElevation = false;
  private wPrimeMinPct: number | null = null;
  private draftWattsSum = 0;
  private draftWattsCount = 0;
  private finalizedRideKeys = new Set<string>();
  private lastCompletedSummary: RideSummaryRecord | null = null;
  private pendingCompletedSummary: RideSummaryRecord | null = null;

  public resetSession(): void {
    this.lastSampleTsMs = null;
    this.lastElapsedSec = null;
    this.lastRouteLap = null;
    this.lastSample = null;
    this.samples = [];
    this.trendPoints = [];
    this.wasPausedOrDisconnected = false;
    this.draftHistory = [];
    this.activeDurationSec = 0;
    this.accumulatedKj = 0;
    this.np30RollingSum4 = 0;
    this.np30Count = 0;
    this.npPairedRollingSum4 = 0;
    this.npPairedCount = 0;
    this.npEligibleHrSum = 0;
    this.efficiencyIntervals = [];
    this.sessionStartedAtMs = null;
    this.maxElapsedSec = 0;
    this.idleSinceTsMs = null;
    this.totalPowerSum = 0;
    this.totalPowerCount = 0;
    this.totalHrSum = 0;
    this.totalHrCount = 0;
    this.maxHrBpm = null;
    this.startDistanceKm = null;
    this.maxDistanceKm = null;
    this.lastValidClimbingM = null;
    this.accumulatedClimbingM = 0;
    this.climbingSampleCount = 0;
    this.hasReliableElevation = false;
    this.wPrimeMinPct = null;
    this.draftWattsSum = 0;
    this.draftWattsCount = 0;
    this.zoneSeconds = [0, 0, 0, 0, 0, 0, 0];
    this.peaksByDuration.clear();
    this.completedLaps = [];
    this.lastLapTriggerTsMs = null;
    this.resetCurrentLapCounters(1);
  }

  public clearLapHistory(): void {
    this.completedLaps = [];
  }

  private resetCurrentLapCounters(nextLapNum: number): void {
    this.lapNumber = nextLapNum;
    this.lapDurationSec = 0;
    this.lapPowerSum = 0;
    this.lapPowerCount = 0;
    this.lapKj = 0;
    this.lapHrSum = 0;
    this.lapHrCount = 0;
    this.lapSamples = [];
    this.lapNp30Sum4 = 0;
    this.lapNp30Count = 0;
    this.lapStartDistanceKm = this.lastSample?.distanceKm ?? null;
  }

  public startNewLap(): void {
    // Guard against duplicate lap rows when manual & automatic lap events fire simultaneously
    if (
      this.lapDurationSec <= 0 &&
      this.lapPowerCount <= 0 &&
      this.lastLapTriggerTsMs !== null &&
      this.lastSampleTsMs !== null &&
      Math.abs(this.lastSampleTsMs - this.lastLapTriggerTsMs) <= 2000
    ) {
      return;
    }

    if (this.lapDurationSec > 0 || this.lapPowerCount > 0) {
      const avgPowerW = this.lapPowerCount > 0 ? Math.round(this.lapPowerSum / this.lapPowerCount) : null;
      const npVal: MetricValue<number> =
        this.lapNp30Count > 0
          ? { value: Math.round(Math.pow(this.lapNp30Sum4 / this.lapNp30Count, 0.25)), status: 'ready' }
          : { value: null, status: this.lapDurationSec > 0 ? 'warming_up' : 'unavailable' };
      const validFtp = this.lastSample?.ftpW && this.lastSample.ftpW > 0 ? this.lastSample.ftpW : null;
      const ifVal: MetricValue<number> =
        npVal.value !== null && validFtp
          ? { value: Number((npVal.value / validFtp).toFixed(2)), status: 'ready' }
          : { value: null, status: npVal.status === 'warming_up' && validFtp ? 'warming_up' : 'unavailable' };
      const distKm =
        this.lapStartDistanceKm !== null && this.lastSample?.distanceKm !== null && this.lastSample !== null
          ? Number(Math.max(0, this.lastSample.distanceKm - this.lapStartDistanceKm).toFixed(2))
          : null;
      const avgHrBpm = this.lapHrCount > 0 ? Math.round(this.lapHrSum / this.lapHrCount) : null;
      const validWeight =
        this.lastSample?.weightKg && this.lastSample.weightKg > 20 ? this.lastSample.weightKg : null;
      const avgWkg =
        avgPowerW !== null && validWeight ? Number((avgPowerW / validWeight).toFixed(2)) : null;

      const prevLap = this.completedLaps[this.completedLaps.length - 1] ?? null;
      const durationSec = Math.round(this.lapDurationSec);
      const deltaPowerW =
        avgPowerW !== null && prevLap?.avgPowerW !== null && prevLap?.avgPowerW !== undefined
          ? avgPowerW - prevLap.avgPowerW
          : null;
      const deltaDurationSec = prevLap ? durationSec - prevLap.durationSec : null;

      this.completedLaps.push({
        lapNumber: this.lapNumber,
        durationSec,
        distanceKm: distKm,
        avgPowerW,
        normalizedPowerW: npVal,
        intensityFactor: ifVal,
        kj: Number(this.lapKj.toFixed(1)),
        avgHrBpm,
        avgWkg,
        deltaPowerW,
        deltaDurationSec,
      });
    }

    this.lastLapTriggerTsMs = this.lastSampleTsMs;
    this.resetCurrentLapCounters(this.lapNumber + 1);
  }

  public ingest(sample: RideMetricsSample, peakDurationsSec: number[] = [5, 15, 60, 300, 1200]): void {
    // Prevent double-counting duplicate or out-of-order samples
    if (this.lastSampleTsMs !== null && sample.timestampMs <= this.lastSampleTsMs) {
      return;
    }

    const prevTsMs = this.lastSampleTsMs;
    this.lastSampleTsMs = sample.timestampMs;

    // Detect genuine session restart (elapsedSec resets near 0 after > 30s active)
    if (
      this.lastElapsedSec !== null &&
      sample.elapsedSec !== null &&
      this.lastElapsedSec > 30 &&
      sample.elapsedSec < 15 &&
      sample.elapsedSec < this.lastElapsedSec - 20
    ) {
      if (this.activeDurationSec >= 60) {
        const finalized = this.finishRide(sample.timestampMs, 'auto_session_end');
        if (finalized) {
          this.pendingCompletedSummary = finalized;
        }
      }
      this.resetSession();
    }
    if (sample.elapsedSec !== null) {
      this.lastElapsedSec = sample.elapsedSec;
      if (sample.elapsedSec > this.maxElapsedSec) {
        this.maxElapsedSec = sample.elapsedSec;
      }
    }

    // Automatic lap boundary increment if route.currentLap advances
    if (sample.currentLap !== null) {
      if (this.lastRouteLap !== null && sample.currentLap > this.lastRouteLap) {
        this.startNewLap();
      }
      this.lastRouteLap = sample.currentLap;
    }

    if (this.lapStartDistanceKm === null && sample.distanceKm !== null) {
      this.lapStartDistanceKm = sample.distanceKm;
    }

    this.lastSample = sample;

    if (sample.draftSavedWatts !== null) {
      this.draftHistory.push({ tsMs: sample.timestampMs, watts: sample.draftSavedWatts });
      const cutoffDraft = sample.timestampMs - 30_000;
      this.draftHistory = this.draftHistory.filter((d) => d.tsMs >= cutoffDraft);
    }

    if (sample.paused || sample.powerW === null || !sample.connected) {
      this.wasPausedOrDisconnected = true;
      if (this.idleSinceTsMs === null && this.activeDurationSec > 0) {
        this.idleSinceTsMs = sample.timestampMs;
      }
      return;
    }

    const rawDtSec = prevTsMs !== null ? (sample.timestampMs - prevTsMs) / 1000 : 0;
    // Exclude long telemetry gaps (> 5s) instead of inventing energy for uncertain intervals
    const isLongGap = prevTsMs !== null && rawDtSec > 5;
    const dtSec = prevTsMs !== null && !isLongGap ? Math.max(0.2, rawDtSec) : 0;

    const isActivelyRiding = sample.powerW > 0 || (sample.speedKmh ?? 0) > 2;
    if (!isActivelyRiding) {
      this.wasPausedOrDisconnected = true;
      if (this.idleSinceTsMs === null && this.activeDurationSec > 0) {
        this.idleSinceTsMs = sample.timestampMs;
      }
      return;
    }
    this.idleSinceTsMs = null;
    if (this.sessionStartedAtMs === null) {
      this.sessionStartedAtMs = sample.timestampMs;
    }
    if (sample.distanceKm !== null) {
      if (this.startDistanceKm === null) this.startDistanceKm = sample.distanceKm;
      if (this.maxDistanceKm === null || sample.distanceKm > this.maxDistanceKm) {
        this.maxDistanceKm = sample.distanceKm;
      }
    }
    if (sample.climbingM !== null && sample.climbingM !== undefined && sample.climbingM >= 0) {
      this.climbingSampleCount += 1;
      if (this.lastValidClimbingM === null) {
        this.lastValidClimbingM = sample.climbingM;
      } else if (sample.climbingM >= this.lastValidClimbingM) {
        const delta = sample.climbingM - this.lastValidClimbingM;
        this.accumulatedClimbingM += delta;
        this.lastValidClimbingM = sample.climbingM;
      } else if (sample.climbingM < this.lastValidClimbingM - 5) {
        // Zwift reset cumulative climbing counter (e.g. route/event transition) -> re-anchor baseline
        this.lastValidClimbingM = sample.climbingM;
      }
      if (this.climbingSampleCount >= 2) {
        this.hasReliableElevation = true;
      }
    }

    const validCpOrFtp = (sample.cpWatts && sample.cpWatts > 80) || (sample.ftpW && sample.ftpW > 80);
    const validWPrimePct =
      validCpOrFtp && sample.wPrimeMaxJ && sample.wPrimeMaxJ >= 5000 && sample.wPrimePct !== null
        ? Number(sample.wPrimePct.toFixed(1))
        : null;
    const validDraftW = sample.draftSavedWatts !== null ? Math.round(sample.draftSavedWatts) : null;

    this.trendPoints.push({
      tsMs: sample.timestampMs,
      powerW: Math.round(sample.powerW),
      wPrimePct: validWPrimePct,
      draftSavedWatts: validDraftW,
      gapBreak: isLongGap || this.wasPausedOrDisconnected,
    });
    this.wasPausedOrDisconnected = false;
    const trendCutoffMs = sample.timestampMs - 600_000; // Bounded 10-min trend window
    while (this.trendPoints.length > 0 && (this.trendPoints[0].tsMs < trendCutoffMs || this.trendPoints.length > 650)) {
      this.trendPoints.shift();
    }

    if (dtSec > 0) {
      this.samples.push({ tsMs: sample.timestampMs, powerW: sample.powerW, dtSec });
    } else if (this.samples.length === 0 || isLongGap) {
      // Anchor point without inventing duration/energy
      this.samples.push({ tsMs: sample.timestampMs, powerW: sample.powerW, dtSec: 0 });
    }
    const cutoffMs = sample.timestampMs - 1860_000; // Keep 31 min for 30m rolling peak window
    while (this.samples.length > 0 && this.samples[0].tsMs < cutoffMs) {
      this.samples.shift();
    }

    if (dtSec > 0) {
      this.activeDurationSec += dtSec;
      this.accumulatedKj += (sample.powerW * dtSec) / 1000;
      this.totalPowerSum += sample.powerW * dtSec;
      this.totalPowerCount += dtSec;
      if (sample.heartrateBpm !== null && sample.heartrateBpm > 0) {
        this.totalHrSum += sample.heartrateBpm * dtSec;
        this.totalHrCount += dtSec;
        if (this.maxHrBpm === null || sample.heartrateBpm > this.maxHrBpm) {
          this.maxHrBpm = Math.round(sample.heartrateBpm);
        }
      }
      if (validWPrimePct !== null) {
        if (this.wPrimeMinPct === null || validWPrimePct < this.wPrimeMinPct) {
          this.wPrimeMinPct = validWPrimePct;
        }
      }
      if (sample.draftSavedWatts !== null) {
        this.draftWattsSum += sample.draftSavedWatts * dtSec;
        this.draftWattsCount += dtSec;
      }

      // Lap effort accumulation (isolated to current lap; never includes previous lap power)
      this.lapDurationSec += dtSec;
      this.lapPowerSum += sample.powerW * dtSec;
      this.lapPowerCount += dtSec;
      this.lapKj += (sample.powerW * dtSec) / 1000;
      if (sample.heartrateBpm !== null && sample.heartrateBpm > 0) {
        this.lapHrSum += sample.heartrateBpm * dtSec;
        this.lapHrCount += dtSec;
      }
      this.lapSamples.push({ tsMs: sample.timestampMs, powerW: sample.powerW, dtSec });
      const lapAvg30 = this.computeRollingAvgFrom(this.lapSamples, 30, sample.timestampMs, true);
      if (lapAvg30.status === 'ready' && lapAvg30.value !== null) {
        this.lapNp30Sum4 += Math.pow(lapAvg30.value, 4) * dtSec;
        this.lapNp30Count += dtSec;
      }

      // Power-zone distribution (requires valid FTP)
      if (sample.ftpW !== null && sample.ftpW > 0) {
        const pct = sample.powerW / sample.ftpW;
        const idx = ZONE_DEFS.findIndex((z) => pct <= z.maxPct);
        const bucketIdx = idx >= 0 ? idx : 6;
        this.zoneSeconds[bucketIdx] += dtSec;
      }

      // 30s rolling NP accumulation (requires full 30s of valid samples, not just sample count)
      const avg30 = this.computeRollingAvg(30, sample.timestampMs, true);
      if (avg30.status === 'ready' && avg30.value !== null) {
        this.np30RollingSum4 += Math.pow(avg30.value, 4) * dtSec;
        this.np30Count += dtSec;
        if (sample.heartrateBpm !== null && sample.heartrateBpm > 0) {
          this.npPairedRollingSum4 += Math.pow(avg30.value, 4) * dtSec;
          this.npPairedCount += dtSec;
          this.npEligibleHrSum += sample.heartrateBpm * dtSec;
        }
      }

      this.efficiencyIntervals.push({
        dtSec,
        powerW: sample.powerW,
        hrBpm: sample.heartrateBpm !== null && sample.heartrateBpm > 0 ? sample.heartrateBpm : null,
      });
      if (this.efficiencyIntervals.length > 28_800) {
        this.efficiencyIntervals.shift();
      }
    }

    // Peak power tracking for configured durations + prospective 10m/30m sustainable windows
    const trackedDurations = new Set<number>([...peakDurationsSec, 600, 1800]);
    for (const dur of trackedDurations) {
      const roll = this.computeRollingAvg(dur, sample.timestampMs, true);
      if (roll.status === 'ready' && roll.value !== null) {
        const curPeak = this.peaksByDuration.get(dur) ?? 0;
        if (roll.value > curPeak) {
          this.peaksByDuration.set(dur, roll.value);
        }
      }
    }
  }

  private computeRollingAvg(
    windowSec: number,
    nowMs: number,
    strictFullWindow = false
  ): MetricValue<number> {
    return this.computeRollingAvgFrom(this.samples, windowSec, nowMs, strictFullWindow);
  }

  private computeRollingAvgFrom(
    buf: BufferedPowerSample[],
    windowSec: number,
    nowMs: number,
    strictFullWindow = false
  ): MetricValue<number> {
    if (buf.length === 0) {
      return { value: null, status: 'unavailable' };
    }
    const startMs = nowMs - windowSec * 1000;
    let sum = 0;
    let totalDt = 0;
    for (let i = buf.length - 1; i >= 0; i -= 1) {
      const s = buf[i];
      if (s.tsMs <= startMs) break;
      sum += s.powerW * s.dtSec;
      totalDt += s.dtSec;
    }
    if (totalDt <= 0) {
      return { value: null, status: 'unavailable' };
    }
    const requiredDt = strictFullWindow
      ? windowSec
      : windowSec <= 10
        ? windowSec * 0.7
        : windowSec * 0.85;
    if (totalDt < requiredDt && (strictFullWindow || this.activeDurationSec < windowSec)) {
      return {
        value: null,
        status: 'warming_up',
        warmupPct: Math.min(99, Math.round((totalDt / windowSec) * 100)),
      };
    }
    return {
      value: Math.round(sum / totalDt),
      status: 'ready',
    };
  }

  public getLastCompletedSummary(): RideSummaryRecord | null {
    return this.lastCompletedSummary;
  }

  public consumePendingCompletedSummary(): RideSummaryRecord | null {
    const p = this.pendingCompletedSummary;
    this.pendingCompletedSummary = null;
    return p;
  }

  public checkAutoCompletion(nowMs = Date.now()): RideSummaryRecord | null {
    if (
      this.idleSinceTsMs !== null &&
      nowMs - this.idleSinceTsMs >= 300_000 &&
      this.activeDurationSec >= 60
    ) {
      const rec = this.finishRide(nowMs, 'auto_session_end');
      if (rec) {
        this.pendingCompletedSummary = rec;
      }
      return rec;
    }
    return null;
  }

  public buildRideSummaryRecord(
    nowMs = Date.now(),
    reason: RideCompletionReason = 'manual'
  ): RideSummaryRecord | null {
    if (this.activeDurationSec <= 0 || this.sessionStartedAtMs === null) {
      return null;
    }
    const snap = this.getSnapshot(nowMs, [5, 15, 60, 300, 600, 1200, 1800]);
    const s = this.lastSample;
    const riderId = s?.riderId ?? 0;
    const rideKey = `${riderId}-${this.sessionStartedAtMs}`;
    const id = `ride-${rideKey}`;
    const avgPowerW =
      this.totalPowerCount > 0 ? Math.round(this.totalPowerSum / this.totalPowerCount) : null;
    const avgHrBpm =
      this.totalHrCount > 0 ? Math.round(this.totalHrSum / this.totalHrCount) : null;
    const validWeight = s?.weightKg && s.weightKg > 20 ? s.weightKg : null;
    const avgWkg =
      avgPowerW !== null && validWeight !== null
        ? Number((avgPowerW / validWeight).toFixed(2))
        : null;
    const distanceKm =
      this.startDistanceKm !== null && this.maxDistanceKm !== null
        ? Number(Math.max(0, this.maxDistanceKm - this.startDistanceKm).toFixed(2))
        : null;
    const elevationGainM =
      this.hasReliableElevation ? Math.round(this.accumulatedClimbingM) : null;

    const peakBy = (dur: number): number | null => {
      const p = snap.power.peaks.find((pk) => pk.durationSec === dur);
      return p && p.metric.status !== 'unavailable' && p.metric.status !== 'warming_up'
        ? p.metric.value
        : null;
    };

    const laps: RideSummaryLap[] = snap.lapHistory.completedLaps.map((l) => ({
      lapNumber: l.lapNumber,
      durationSec: l.durationSec,
      distanceKm: l.distanceKm,
      avgPowerW: l.avgPowerW,
      normalizedPowerW: l.normalizedPowerW.value,
      intensityFactor: l.intensityFactor.value,
      kj: l.kj,
      avgHrBpm: l.avgHrBpm,
      avgWkg: l.avgWkg,
    }));

    return {
      id,
      rideKey,
      riderId,
      riderName: s?.riderName ?? 'Rider',
      routeName: s?.routeName ?? null,
      worldName: s?.worldName ?? null,
      startedAtMs: this.sessionStartedAtMs,
      endedAtMs: this.lastSampleTsMs ?? nowMs,
      completionReason: reason,
      activeDurationSec: Math.round(this.activeDurationSec),
      distanceKm,
      elevationGainM,
      avgPowerW,
      normalizedPowerW: snap.trainingLoad.normalizedPowerW.value,
      intensityFactor: snap.trainingLoad.intensityFactor.value,
      tss: snap.trainingLoad.tss.value,
      totalKj: snap.trainingLoad.accumulatedKj.value,
      avgHrBpm,
      maxHrBpm: this.maxHrBpm,
      avgWkg,
      peak5sW: peakBy(5),
      peak15sW: peakBy(15),
      peak1mW: peakBy(60),
      peak5mW: peakBy(300),
      peak10mW: peakBy(600),
      peak20mW: peakBy(1200),
      peak30mW: peakBy(1800),
      efficiencyFactor: snap.efficiency.efficiencyFactor.value,
      decouplingPct: snap.efficiency.decouplingPct.value,
      firstHalfEfficiency: snap.efficiency.firstHalfEfficiency,
      secondHalfEfficiency: snap.efficiency.secondHalfEfficiency,
      steadyStateQuality: snap.efficiency.steadyStateQuality,
      wPrimeMinPct: this.wPrimeMinPct,
      wPrimeMaxJ: snap.effort.wPrimeMaxJ,
      draftSavedKj: snap.draft.savedKj.value,
      draftAvgWatts:
        this.draftWattsCount > 0 ? Math.round(this.draftWattsSum / this.draftWattsCount) : null,
      zones: snap.effort.zones.value,
      laps,
      ftpW: s?.ftpW ?? null,
      weightKg: validWeight,
    };
  }

  public finishRide(
    nowMs = Date.now(),
    reason: RideCompletionReason = 'manual'
  ): RideSummaryRecord | null {
    const summary = this.buildRideSummaryRecord(nowMs, reason);
    if (!summary) return null;
    if (this.finalizedRideKeys.has(summary.rideKey)) {
      return null;
    }
    this.finalizedRideKeys.add(summary.rideKey);
    this.lastCompletedSummary = summary;
    return summary;
  }

  public getSnapshot(
    nowMs = Date.now(),
    peakDurationsSec: number[] = [5, 15, 60, 300, 1200],
    trendWindowSec = 180
  ): RideMetricsSnapshot {
    const s = this.lastSample;
    const isStale =
      !s || !s.connected || (this.lastSampleTsMs !== null && nowMs - this.lastSampleTsMs > 12_000);

    const refNow = this.lastSampleTsMs ?? nowMs;
    const currentW: MetricValue<number> =
      !s || s.powerW === null
        ? { value: null, status: 'unavailable' }
        : { value: Math.round(s.powerW), status: isStale ? 'stale' : 'ready' };

    const wkg: MetricValue<number> =
      currentW.value !== null && s?.weightKg && s.weightKg > 20
        ? { value: Number((currentW.value / s.weightKg).toFixed(2)), status: currentW.status }
        : { value: null, status: 'unavailable' };

    const avg3sW = this.computeRollingAvg(3, refNow);
    const avg5sW = this.computeRollingAvg(5, refNow);
    const avg10sW = this.computeRollingAvg(10, refNow);
    const avg1mW = this.computeRollingAvg(60, refNow);
    const avg5mW = this.computeRollingAvg(300, refNow);
    const avg20mW = this.computeRollingAvg(1200, refNow);

    const peaks = peakDurationsSec.map((dur) => {
      const peakVal = this.peaksByDuration.get(dur);
      return {
        durationSec: dur,
        label: formatPeakDurationLabel(dur),
        metric:
          peakVal !== undefined
            ? { value: Math.round(peakVal), status: 'ready' as const }
            : {
                value: null,
                status: this.activeDurationSec > 0 ? ('warming_up' as const) : ('unavailable' as const),
                warmupPct:
                  this.activeDurationSec > 0
                    ? Math.min(99, Math.round((this.activeDurationSec / dur) * 100))
                    : undefined,
              },
      };
    });

    // Normalized Power
    let normalizedPowerW: MetricValue<number>;
    if (this.np30Count >= 1) {
      normalizedPowerW = {
        value: Math.round(Math.pow(this.np30RollingSum4 / this.np30Count, 0.25)),
        status: isStale ? 'stale' : 'ready',
      };
    } else if (s?.tacticalNormalizedPowerW && this.activeDurationSec >= 30) {
      normalizedPowerW = { value: Math.round(s.tacticalNormalizedPowerW), status: isStale ? 'stale' : 'ready' };
    } else if (this.activeDurationSec > 0) {
      normalizedPowerW = {
        value: null,
        status: 'warming_up',
        warmupPct: Math.min(99, Math.round((this.activeDurationSec / 30) * 100)),
      };
    } else {
      normalizedPowerW = { value: null, status: 'unavailable' };
    }

    const validFtp = s?.ftpW && s.ftpW > 0 ? s.ftpW : null;
    const intensityFactor: MetricValue<number> =
      normalizedPowerW.value !== null && validFtp
        ? { value: Number((normalizedPowerW.value / validFtp).toFixed(2)), status: normalizedPowerW.status }
        : { value: null, status: normalizedPowerW.status === 'warming_up' && validFtp ? 'warming_up' : 'unavailable' };

    const tss: MetricValue<number> =
      normalizedPowerW.value !== null && intensityFactor.value !== null && validFtp && this.activeDurationSec > 0
        ? {
            value: Number(
              (((this.activeDurationSec * normalizedPowerW.value * intensityFactor.value) / (validFtp * 3600)) * 100).toFixed(1)
            ),
            status: normalizedPowerW.status,
          }
        : { value: null, status: normalizedPowerW.status === 'warming_up' && validFtp ? 'warming_up' : 'unavailable' };

    const accumulatedKj: MetricValue<number> =
      this.activeDurationSec > 0
        ? { value: Number(this.accumulatedKj.toFixed(1)), status: isStale ? 'stale' : 'ready' }
        : { value: null, status: 'unavailable' };

    const lapAvgPowerW: MetricValue<number> =
      this.lapPowerCount > 0
        ? { value: Math.round(this.lapPowerSum / this.lapPowerCount), status: isStale ? 'stale' : 'ready' }
        : { value: null, status: 'unavailable' };

    const lapDurationSec: MetricValue<number> =
      this.lapDurationSec > 0
        ? { value: Math.round(this.lapDurationSec), status: isStale ? 'stale' : 'ready' }
        : { value: null, status: 'unavailable' };

    const lapDistanceKm: MetricValue<number> =
      this.lapStartDistanceKm !== null && s?.distanceKm !== null && s !== null
        ? { value: Number(Math.max(0, s.distanceKm - this.lapStartDistanceKm).toFixed(2)), status: isStale ? 'stale' : 'ready' }
        : { value: null, status: 'unavailable' };

    const lapAvgHrBpm: MetricValue<number> =
      this.lapHrCount > 0
        ? { value: Math.round(this.lapHrSum / this.lapHrCount), status: isStale ? 'stale' : 'ready' }
        : { value: null, status: 'unavailable' };

    const lapKj: MetricValue<number> =
      this.lapDurationSec > 0
        ? { value: Number(this.lapKj.toFixed(1)), status: isStale ? 'stale' : 'ready' }
        : { value: null, status: 'unavailable' };

    const lapNormalizedPowerW: MetricValue<number> =
      this.lapNp30Count > 0
        ? { value: Math.round(Math.pow(this.lapNp30Sum4 / this.lapNp30Count, 0.25)), status: isStale ? 'stale' : 'ready' }
        : this.lapDurationSec > 0
          ? { value: null, status: 'warming_up', warmupPct: Math.min(99, Math.round((this.lapDurationSec / 30) * 100)) }
          : { value: null, status: 'unavailable' };

    // Metric-specific lap comparisons across completed laps
    const comparisons: LapHistoryComparisons = {
      bestAvgPowerLap: null,
      bestNpLap: null,
      highestAvgHrLap: null,
      fastestLap: null,
    };
    let maxAvgW = -1;
    let maxNpW = -1;
    let maxHr = -1;
    let minDur = Infinity;
    for (const lap of this.completedLaps) {
      if (lap.avgPowerW !== null && lap.avgPowerW > maxAvgW) {
        maxAvgW = lap.avgPowerW;
        comparisons.bestAvgPowerLap = lap.lapNumber;
      }
      if (lap.normalizedPowerW.value !== null && lap.normalizedPowerW.value > maxNpW) {
        maxNpW = lap.normalizedPowerW.value;
        comparisons.bestNpLap = lap.lapNumber;
      }
      if (lap.avgHrBpm !== null && lap.avgHrBpm > maxHr) {
        maxHr = lap.avgHrBpm;
        comparisons.highestAvgHrLap = lap.lapNumber;
      }
      if (lap.durationSec > 0 && lap.durationSec < minDur) {
        minDur = lap.durationSec;
        comparisons.fastestLap = lap.lapNumber;
      }
    }

    const totalZoneSec = this.zoneSeconds.reduce((a, b) => a + b, 0);
    let zones: MetricValue<PowerZoneBucket[]> = { value: null, status: 'unavailable' };
    if (validFtp && totalZoneSec > 0) {
      // Largest-remainder rounding so valid Z1-Z7 percentages always sum to exact 100%
      const exactPcts = this.zoneSeconds.map((sec) => (sec / totalZoneSec) * 100);
      const floored = exactPcts.map((p) => Math.floor(p));
      let rem = 100 - floored.reduce((a, b) => a + b, 0);
      const order = exactPcts
        .map((p, i) => ({ i, frac: p - floored[i] }))
        .sort((a, b) => b.frac - a.frac);
      for (let k = 0; k < order.length && rem > 0; k += 1) {
        floored[order[k].i] += 1;
        rem -= 1;
      }
      zones = {
        status: isStale ? 'stale' : 'ready',
        value: ZONE_DEFS.map((zd, i) => ({
          zone: zd.zone,
          label: zd.label,
          seconds: Math.round(this.zoneSeconds[i]),
          pct: floored[i],
        })),
      };
    }

    const validCpOrFtp = (s?.cpWatts && s.cpWatts > 80) || (validFtp && validFtp > 80);
    const validWPrime = Boolean(validCpOrFtp && s?.wPrimeMaxJ && s.wPrimeMaxJ >= 5000 && s.wPrimeBalJ !== null);
    const wPrimeBalJ: MetricValue<number> = validWPrime
      ? { value: Math.round(s!.wPrimeBalJ!), status: isStale ? 'stale' : 'ready' }
      : { value: null, status: 'unavailable' };
    const wPrimePct: MetricValue<number> =
      validWPrime && s?.wPrimePct !== null
        ? { value: Number(s!.wPrimePct!.toFixed(1)), status: isStale ? 'stale' : 'ready' }
        : { value: null, status: 'unavailable' };

    const hasDraftTelemetry = s !== null && (s.draftSavedWatts !== null || s.draftPct !== null);
    let draftTrend: 'rising' | 'steady' | 'falling' | 'unavailable' = 'unavailable';
    if (this.draftHistory.length >= 4) {
      const mid = Math.floor(this.draftHistory.length / 2);
      const firstAvg = this.draftHistory.slice(0, mid).reduce((a, b) => a + b.watts, 0) / mid;
      const lastAvg =
        this.draftHistory.slice(mid).reduce((a, b) => a + b.watts, 0) / (this.draftHistory.length - mid);
      if (lastAvg - firstAvg > 8) draftTrend = 'rising';
      else if (firstAvg - lastAvg > 8) draftTrend = 'falling';
      else draftTrend = 'steady';
    } else if (hasDraftTelemetry && s!.draftSavedWatts !== null) {
      draftTrend = 'steady';
    }

    const overallStatus: MetricAvailability = !s
      ? 'unavailable'
      : isStale
        ? 'stale'
        : this.activeDurationSec < 3
          ? 'warming_up'
          : 'ready';

    return {
      status: overallStatus,
      lastUpdatedMs: this.lastSampleTsMs,
      activeDurationSec: Math.round(this.activeDurationSec),
      power: {
        currentW,
        avg3sW,
        avg5sW,
        avg10sW,
        avg1mW,
        avg5mW,
        avg20mW,
        wkg,
        peaks,
      },
      trainingLoad: {
        normalizedPowerW,
        intensityFactor,
        tss,
        accumulatedKj,
      },
      effort: {
        lapNumber: this.lapNumber,
        lapAvgPowerW,
        lapDurationSec,
        lapDistanceKm,
        lapAvgHrBpm,
        lapKj,
        lapNormalizedPowerW,
        zones,
        wPrimeBalJ,
        wPrimePct,
        wPrimeMaxJ: validWPrime ? s!.wPrimeMaxJ : null,
      },
      lapHistory: {
        completedLaps: [...this.completedLaps],
        comparisons,
      },
      liveTrends: this.buildTrendsSnapshot(refNow, trendWindowSec, isStale, currentW, wPrimeBalJ, wPrimePct, s),
      efficiency: this.computeEfficiencySnapshot(isStale),
      draft: {
        savedWatts:
          hasDraftTelemetry && s!.draftSavedWatts !== null
            ? { value: Math.round(s!.draftSavedWatts), status: isStale ? 'stale' : 'ready' }
            : { value: null, status: 'unavailable' },
        savedKj:
          hasDraftTelemetry && s!.draftSavedKj !== null
            ? { value: Number(s!.draftSavedKj.toFixed(1)), status: isStale ? 'stale' : 'ready' }
            : { value: null, status: 'unavailable' },
        zone: hasDraftTelemetry ? s!.draftZone : null,
        trend: draftTrend,
      },
    };
  }

  private computeEfficiencySnapshot(isStale: boolean): EfficiencySnapshot {
    const efHrCoveragePct =
      this.np30Count > 0 ? Math.round((this.npPairedCount / this.np30Count) * 100) : null;

    let efficiencyFactor: MetricValue<number>;
    if (this.np30Count === 0) {
      if (this.activeDurationSec >= 30 && this.npPairedCount === 0) {
        efficiencyFactor = { value: null, status: 'warming_up', warmupPct: Math.min(99, Math.round((this.activeDurationSec / 300) * 100)) };
      } else if (this.activeDurationSec > 0) {
        efficiencyFactor = { value: null, status: 'warming_up', warmupPct: Math.min(99, Math.round((this.activeDurationSec / 300) * 100)) };
      } else {
        efficiencyFactor = { value: null, status: 'unavailable' };
      }
    } else if (this.npPairedCount === 0) {
      efficiencyFactor = { value: null, status: 'unavailable' };
    } else if (this.np30Count >= 300 && this.npPairedCount / this.np30Count < 0.8) {
      efficiencyFactor = { value: null, status: 'unavailable' };
    } else if (this.npPairedCount < 300) {
      efficiencyFactor = {
        value: null,
        status: 'warming_up',
        warmupPct: Math.min(99, Math.round((this.npPairedCount / 300) * 100)),
      };
    } else {
      const npExact = Math.pow(this.npPairedRollingSum4 / this.npPairedCount, 0.25);
      const avgHrExact = this.npEligibleHrSum / this.npPairedCount;
      efficiencyFactor =
        avgHrExact > 0
          ? { value: Number((npExact / avgHrExact).toFixed(2)), status: isStale ? 'stale' : 'ready' }
          : { value: null, status: 'unavailable' };
    }

    let totalActiveSec = 0;
    let totalPairedSec = 0;
    for (const iv of this.efficiencyIntervals) {
      totalActiveSec += iv.dtSec;
      if (iv.hrBpm !== null && iv.hrBpm > 0) {
        totalPairedSec += iv.dtSec;
      }
    }

    if (totalActiveSec <= 0) {
      return {
        efficiencyFactor,
        efEligibleDurationSec: Math.round(this.npPairedCount),
        efHrCoveragePct,
        decouplingPct: { value: null, status: 'unavailable' },
        firstHalfEfficiency: null,
        secondHalfEfficiency: null,
        decouplingDurationSec: 0,
        pairedCoveragePct: null,
        half1CoveragePct: null,
        half2CoveragePct: null,
        steadyStateQuality: 'INSUFFICIENT',
        powerCvPct: null,
        unavailableReason: 'No active riding data',
      };
    }

    const overallCovPct = Math.round((totalPairedSec / totalActiveSec) * 100);
    if (totalActiveSec < 1200) {
      const noHr = totalPairedSec === 0 && totalActiveSec >= 60;
      return {
        efficiencyFactor,
        efEligibleDurationSec: Math.round(this.npPairedCount),
        efHrCoveragePct,
        decouplingPct: noHr
          ? { value: null, status: 'unavailable' }
          : {
              value: null,
              status: 'warming_up',
              warmupPct: Math.min(99, Math.round((totalActiveSec / 1200) * 100)),
            },
        firstHalfEfficiency: null,
        secondHalfEfficiency: null,
        decouplingDurationSec: Math.round(totalActiveSec),
        pairedCoveragePct: overallCovPct,
        half1CoveragePct: null,
        half2CoveragePct: null,
        steadyStateQuality: 'INSUFFICIENT',
        powerCvPct: null,
        unavailableReason: noHr ? 'Heart rate unavailable' : 'Need 20:00 active riding',
      };
    }

    const halfTarget = totalActiveSec / 2;
    let cumSec = 0;
    let h1PairedSec = 0;
    let h1PowerSum = 0;
    let h1HrSum = 0;
    let h2PairedSec = 0;
    let h2PowerSum = 0;
    let h2HrSum = 0;

    for (const iv of this.efficiencyIntervals) {
      const start = cumSec;
      const end = cumSec + iv.dtSec;
      cumSec = end;
      const isPaired = iv.hrBpm !== null && iv.hrBpm > 0;

      if (end <= halfTarget) {
        if (isPaired) {
          h1PairedSec += iv.dtSec;
          h1PowerSum += iv.powerW * iv.dtSec;
          h1HrSum += iv.hrBpm! * iv.dtSec;
        }
      } else if (start >= halfTarget) {
        if (isPaired) {
          h2PairedSec += iv.dtSec;
          h2PowerSum += iv.powerW * iv.dtSec;
          h2HrSum += iv.hrBpm! * iv.dtSec;
        }
      } else {
        const dt1 = halfTarget - start;
        const dt2 = end - halfTarget;
        if (isPaired) {
          h1PairedSec += dt1;
          h1PowerSum += iv.powerW * dt1;
          h1HrSum += iv.hrBpm! * dt1;
          h2PairedSec += dt2;
          h2PowerSum += iv.powerW * dt2;
          h2HrSum += iv.hrBpm! * dt2;
        }
      }
    }

    const half1CoveragePct = Math.round((h1PairedSec / halfTarget) * 100);
    const half2CoveragePct = Math.round((h2PairedSec / halfTarget) * 100);
    if (half1CoveragePct < 80 || half2CoveragePct < 80 || h1PairedSec <= 0 || h2PairedSec <= 0) {
      return {
        efficiencyFactor,
        efEligibleDurationSec: Math.round(this.npPairedCount),
        efHrCoveragePct,
        decouplingPct: { value: null, status: 'unavailable' },
        firstHalfEfficiency: null,
        secondHalfEfficiency: null,
        decouplingDurationSec: Math.round(totalActiveSec),
        pairedCoveragePct: overallCovPct,
        half1CoveragePct,
        half2CoveragePct,
        steadyStateQuality: 'INSUFFICIENT',
        powerCvPct: null,
        unavailableReason: 'Paired power/HR coverage < 80%',
      };
    }

    const avgP1 = h1PowerSum / h1PairedSec;
    const avgHr1 = h1HrSum / h1PairedSec;
    const avgP2 = h2PowerSum / h2PairedSec;
    const avgHr2 = h2HrSum / h2PairedSec;
    const eff1 = avgHr1 > 0 ? avgP1 / avgHr1 : 0;
    const eff2 = avgHr2 > 0 ? avgP2 / avgHr2 : 0;
    if (eff1 <= 0) {
      return {
        efficiencyFactor,
        efEligibleDurationSec: Math.round(this.npPairedCount),
        efHrCoveragePct,
        decouplingPct: { value: null, status: 'unavailable' },
        firstHalfEfficiency: null,
        secondHalfEfficiency: null,
        decouplingDurationSec: Math.round(totalActiveSec),
        pairedCoveragePct: overallCovPct,
        half1CoveragePct,
        half2CoveragePct,
        steadyStateQuality: 'INSUFFICIENT',
        powerCvPct: null,
        unavailableReason: 'Invalid first-half efficiency',
      };
    }

    const decoupling = ((eff1 - eff2) / eff1) * 100;
    const meanP = (h1PowerSum + h2PowerSum) / (h1PairedSec + h2PairedSec);
    let varSum = 0;
    for (const iv of this.efficiencyIntervals) {
      if (iv.hrBpm !== null && iv.hrBpm > 0) {
        varSum += iv.dtSec * Math.pow(iv.powerW - meanP, 2);
      }
    }
    const cvPct = meanP > 0 ? (Math.sqrt(varSum / (h1PairedSec + h2PairedSec)) / meanP) * 100 : 100;
    const powerShiftPct = meanP > 0 ? (Math.abs(avgP2 - avgP1) / meanP) * 100 : 100;
    const steadyStateQuality: SteadyStateQuality =
      cvPct <= 15 && powerShiftPct <= 10 ? 'GOOD' : 'VARIABLE';

    return {
      efficiencyFactor,
      efEligibleDurationSec: Math.round(this.npPairedCount),
      efHrCoveragePct,
      decouplingPct: { value: Number(decoupling.toFixed(1)), status: isStale ? 'stale' : 'ready' },
      firstHalfEfficiency: Number(eff1.toFixed(2)),
      secondHalfEfficiency: Number(eff2.toFixed(2)),
      decouplingDurationSec: Math.round(totalActiveSec),
      pairedCoveragePct: overallCovPct,
      half1CoveragePct,
      half2CoveragePct,
      steadyStateQuality,
      powerCvPct: Number(cvPct.toFixed(1)),
      unavailableReason: null,
    };
  }

  private buildTrendsSnapshot(
    refNowMs: number,
    windowSec: number,
    isStale: boolean,
    currentW: MetricValue<number>,
    wPrimeBalJ: MetricValue<number>,
    wPrimePct: MetricValue<number>,
    s: RideMetricsSample | null
  ): LiveTrendsSnapshot {
    const startMs = refNowMs - windowSec * 1000;
    const windowPts = this.trendPoints.filter((p) => p.tsMs > startMs);
    const powerPts: TrendPoint[] = windowPts.map((p) => ({
      tsMs: p.tsMs,
      value: p.powerW,
      gapBreak: p.gapBreak,
    }));
    const wPrimePts: TrendPoint[] = windowPts.map((p) => ({
      tsMs: p.tsMs,
      value: p.wPrimePct,
      gapBreak: p.gapBreak,
    }));
    const draftPts: TrendPoint[] = windowPts.map((p) => ({
      tsMs: p.tsMs,
      value: p.draftSavedWatts,
      gapBreak: p.gapBreak,
    }));

    return {
      windowSec,
      power: {
        status: powerPts.some((p) => p.value !== null) ? (isStale ? 'stale' : 'ready') : 'unavailable',
        currentW: currentW.value,
        points: powerPts,
      },
      wPrime: {
        status: wPrimeBalJ.status,
        currentPct: wPrimePct.value,
        currentKj: wPrimeBalJ.value !== null ? Number((wPrimeBalJ.value / 1000).toFixed(1)) : null,
        points: wPrimePts,
      },
      draft: {
        status:
          s && s.draftSavedWatts !== null
            ? isStale
              ? 'stale'
              : 'ready'
            : 'unavailable',
        currentWatts: s && s.draftSavedWatts !== null ? Math.round(s.draftSavedWatts) : null,
        zone: s && (s.draftSavedWatts !== null || s.draftPct !== null) ? s.draftZone : null,
        points: draftPts,
      },
    };
  }
}

export function buildSegmentedSparklinePaths(
  points: TrendPoint[],
  width: number,
  height: number,
  minVal?: number,
  maxVal?: number
): string[] {
  const validVals = points.map((p) => p.value).filter((v): v is number => v !== null);
  if (validVals.length === 0) return [];
  const startTs = points[0].tsMs;
  const endTs = points[points.length - 1].tsMs;
  const spanTs = Math.max(1000, endTs - startTs);
  const lo = minVal ?? Math.min(...validVals);
  const hi = maxVal ?? Math.max(...validVals, lo + 1);
  const spanVal = Math.max(1, hi - lo);

  const paths: string[] = [];
  let currentPath = '';
  for (const pt of points) {
    if (pt.value === null) {
      if (currentPath) {
        paths.push(currentPath);
        currentPath = '';
      }
      continue;
    }
    const x = (((pt.tsMs - startTs) / spanTs) * width).toFixed(1);
    const y = (height - 2 - ((pt.value - lo) / spanVal) * (height - 4)).toFixed(1);
    if (!currentPath || pt.gapBreak) {
      if (currentPath) paths.push(currentPath);
      currentPath = `M ${x} ${y}`;
    } else {
      currentPath += ` L ${x} ${y}`;
    }
  }
  if (currentPath) paths.push(currentPath);
  return paths;
}

export function formatLapHistoryCsv(laps: LapSplitSummary[]): string {
  const header = [
    'Lap',
    'DurationSec',
    'DistanceKm',
    'AvgPowerW',
    'NormalizedPowerW',
    'IntensityFactor',
    'EnergyKj',
    'AvgHrBpm',
    'AvgWkg',
  ].join(',');
  const rows = laps.map((l) =>
    [
      l.lapNumber,
      l.durationSec,
      l.distanceKm !== null ? l.distanceKm.toFixed(2) : '',
      l.avgPowerW ?? '',
      l.normalizedPowerW.value ?? '',
      l.intensityFactor.value !== null ? l.intensityFactor.value.toFixed(2) : '',
      l.kj.toFixed(1),
      l.avgHrBpm ?? '',
      l.avgWkg !== null ? l.avgWkg.toFixed(2) : '',
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportRideHistoryClientCsv(records: RideSummaryRecord[]): string {
  const header = [
    'Ride ID',
    'Date (UTC)',
    'Rider',
    'Route',
    'World',
    'Duration (s)',
    'Distance (km)',
    'Elevation (m)',
    'Avg Power (W)',
    'NP (W)',
    'IF',
    'TSS',
    'Work (kJ)',
    'Avg HR (bpm)',
    'Max HR (bpm)',
    'Avg W/kg',
    'Peak 5s (W)',
    'Peak 15s (W)',
    'Peak 1m (W)',
    'Peak 5m (W)',
    'Peak 20m (W)',
    'EF (W/bpm)',
    'Decoupling (%)',
    'Steady-State Quality',
  ]
    .map(csvCell)
    .join(',');

  const rows = records.map((r) =>
    [
      r.id,
      new Date(r.startedAtMs).toISOString(),
      r.riderName,
      r.routeName,
      r.worldName,
      Math.round(r.activeDurationSec),
      r.distanceKm,
      r.elevationGainM,
      r.avgPowerW,
      r.normalizedPowerW,
      r.intensityFactor,
      r.tss,
      r.totalKj,
      r.avgHrBpm,
      r.maxHrBpm,
      r.avgWkg,
      r.peak5sW,
      r.peak15sW,
      r.peak1mW,
      r.peak5mW,
      r.peak20mW,
      r.efficiencyFactor,
      r.decouplingPct,
      r.steadyStateQuality,
    ]
      .map(csvCell)
      .join(',')
  );

  return [header, ...rows].join('\n');
}

export function exportRideSummaryCsv(summary: RideSummaryRecord): string {
  return exportRideHistoryClientCsv([summary]);
}

export function compareRides(rideA: RideSummaryRecord, rideB: RideSummaryRecord): RideComparisonResult {
  const makeMetric = (
    label: string,
    unit: string,
    valA: number | null,
    valB: number | null,
    decimals = 0
  ): RideComparisonMetric => {
    if (valA === null || valB === null) {
      return {
        label,
        unit,
        valA,
        valB,
        delta: null,
        note: valA === null && valB === null ? 'Unavailable in both rides' : 'Unavailable in one ride',
      };
    }
    const delta = Number((valA - valB).toFixed(decimals));
    const sign = delta > 0 ? '+' : '';
    const note =
      delta === 0
        ? 'Equal'
        : `Ride A ${sign}${decimals > 0 ? delta.toFixed(decimals) : Math.round(delta)}${unit ? ` ${unit}` : ''} vs Ride B`;
    return { label, unit, valA, valB, delta, note };
  };

  const metrics: RideComparisonMetric[] = [
    makeMetric('Duration', 's', rideA.activeDurationSec, rideB.activeDurationSec, 0),
    makeMetric('Distance', 'km', rideA.distanceKm, rideB.distanceKm, 2),
    makeMetric('Avg Power', 'W', rideA.avgPowerW, rideB.avgPowerW, 0),
    makeMetric('Norm Power', 'W', rideA.normalizedPowerW, rideB.normalizedPowerW, 0),
    makeMetric('Intensity Factor', '', rideA.intensityFactor, rideB.intensityFactor, 2),
    makeMetric('TSS', '', rideA.tss, rideB.tss, 0),
    makeMetric('Avg HR', 'bpm', rideA.avgHrBpm, rideB.avgHrBpm, 0),
    makeMetric('Avg W/kg', 'W/kg', rideA.avgWkg, rideB.avgWkg, 2),
    makeMetric('Efficiency (EF)', 'W/bpm', rideA.efficiencyFactor, rideB.efficiencyFactor, 2),
    makeMetric('Decoupling', '%', rideA.decouplingPct, rideB.decouplingPct, 1),
  ];

  const zoneDeltas = ZONE_DEFS.map((zd) => {
    const zA = rideA.zones?.find((z) => z.zone === zd.zone) ?? null;
    const zB = rideB.zones?.find((z) => z.zone === zd.zone) ?? null;
    const pctA = zA ? zA.pct : null;
    const pctB = zB ? zB.pct : null;
    return {
      zone: zd.zone,
      label: zd.label,
      pctA,
      pctB,
      deltaPct: pctA !== null && pctB !== null ? pctA - pctB : null,
    };
  });

  const lapCountA = rideA.laps.length;
  const lapCountB = rideB.laps.length;
  const lapComparisonNote =
    lapCountA === 0 || lapCountB === 0
      ? 'Lap comparison unavailable (one or both rides have no completed laps).'
      : `Ride A: ${lapCountA} laps · Ride B: ${lapCountB} laps (${Math.min(lapCountA, lapCountB)} comparable).`;

  return { rideA, rideB, metrics, zoneDeltas, lapComparisonNote };
}

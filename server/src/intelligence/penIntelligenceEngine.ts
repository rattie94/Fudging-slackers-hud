import type {
  IntelGroupInput,
  IntelNearbyRiderInput,
  IntelPenEntrantsInput,
  IntelWatchingRiderInput,
  PenIntelligenceConfig,
  PenIntelligenceSnapshot,
  PenRiderAvailabilityStatus,
  PenRiderRecord,
} from './types.js';

export interface RiderObservationSample {
  timestampMs: number;
  powerW: number;
  wkg: number | null;
  speedKmh: number;
  gapSec: number;
  distanceKm: number;
}

interface InternalRiderState {
  athleteId: number;
  displayName: string;
  eventId: number | null;
  subgroupId: number | null;
  pen: string | null;
  registered: boolean;
  weightKg: number | null;
  groupId: string | null;
  groupLabel: string | null;
  isWatching: boolean;
  lastTelemetryMs: number | null;
  lastPowerW: number | null;
  lastWkg: number | null;
  lastSpeedKmh: number | null;
  lastHeartrate: number | null;
  lastDistanceKm: number | null;
  lastGapSec: number | null;
  samples: RiderObservationSample[];
}

export const DEFAULT_PEN_INTELLIGENCE_CONFIG: PenIntelligenceConfig = {
  staleThresholdMs: 10_000,
  trackedMinSamples: 3,
  maxHistoryPerRider: 240,
};

export class PenIntelligenceEngine {
  private readonly config: PenIntelligenceConfig;
  private readonly riders = new Map<number, InternalRiderState>();
  private activeEventId: number | null = null;
  private activePen: string | null = null;

  constructor(config: Partial<PenIntelligenceConfig> = {}) {
    this.config = { ...DEFAULT_PEN_INTELLIGENCE_CONFIG, ...config };
  }

  public reset(): void {
    this.riders.clear();
    this.activeEventId = null;
    this.activePen = null;
  }

  public getRiderSamples(athleteId: number): readonly RiderObservationSample[] {
    return this.riders.get(athleteId)?.samples ?? [];
  }

  public update(params: {
    nowMs: number;
    telemetryTimestampMs: number | null;
    penEntrants: IntelPenEntrantsInput | null;
    nearby: IntelNearbyRiderInput[];
    groups: IntelGroupInput[];
    watching?: IntelWatchingRiderInput | null;
  }): PenIntelligenceSnapshot {
    const { nowMs, telemetryTimestampMs, penEntrants, nearby, groups, watching } = params;
    const eventId = penEntrants?.eventId ?? null;
    const subgroupId = penEntrants?.subgroupId ?? null;
    const pen = penEntrants?.pen ?? null;

    // Reset state cleanly on event or pen change so stale riders never leak across events
    if (eventId !== this.activeEventId || (pen && this.activePen && pen.toUpperCase() !== this.activePen.toUpperCase())) {
      this.riders.clear();
      this.activeEventId = eventId;
      this.activePen = pen;
    } else if (pen && !this.activePen) {
      this.activePen = pen;
    }

    const warnings: string[] = [];
    const seenEntrantIds = new Set<number>();
    let duplicateEntrantsDropped = 0;

    // 1. Update registered entrants (never treating registration as live telemetry)
    if (penEntrants && Array.isArray(penEntrants.entrants)) {
      for (const e of penEntrants.entrants) {
        if (!Number.isInteger(e.athleteId) || e.athleteId <= 0) continue;
        if (seenEntrantIds.has(e.athleteId)) {
          duplicateEntrantsDropped += 1;
          continue;
        }
        seenEntrantIds.add(e.athleteId);

        const existing = this.riders.get(e.athleteId);
        if (existing) {
          existing.registered = true;
          existing.displayName = e.fullName || existing.displayName;
          existing.eventId = e.eventId;
          existing.subgroupId = e.subgroupId;
          existing.pen = e.pen ?? existing.pen;
          if (e.weightKg !== null && Number.isFinite(e.weightKg) && e.weightKg > 0) {
            existing.weightKg = e.weightKg;
          }
        } else {
          this.riders.set(e.athleteId, {
            athleteId: e.athleteId,
            displayName: e.fullName || `Rider #${e.athleteId}`,
            eventId: e.eventId,
            subgroupId: e.subgroupId,
            pen: e.pen,
            registered: true,
            weightKg: e.weightKg !== null && Number.isFinite(e.weightKg) && e.weightKg > 0 ? e.weightKg : null,
            groupId: null,
            groupLabel: null,
            isWatching: false,
            lastTelemetryMs: null,
            lastPowerW: null,
            lastWkg: null,
            lastSpeedKmh: null,
            lastHeartrate: null,
            lastDistanceKm: null,
            lastGapSec: null,
            samples: [],
          });
        }
      }
    }

    if (penEntrants?.truncated) {
      warnings.push('Pen entrant list is truncated or incomplete; unseen riders may exist.');
    }
    if (!penEntrants || penEntrants.retrievalStatus === 'unavailable') {
      warnings.push('Registered pen entrant list is unavailable; showing live telemetry riders only.');
    }
    if (duplicateEntrantsDropped > 0) {
      warnings.push(`Dropped ${duplicateEntrantsDropped} duplicate entrant record(s).`);
    }

    // 2. Match nearby riders to groups by closest gapSec when available
    const matchGroup = (gapSec: number, riderPen: string): IntelGroupInput | null => {
      if (!groups || groups.length === 0) return null;
      let best: IntelGroupInput | null = null;
      let bestDiff = Infinity;
      for (const g of groups) {
        if (riderPen && g.pen && g.pen.toUpperCase() !== riderPen.toUpperCase()) continue;
        const diff = Math.abs((g.gapSec ?? 0) - gapSec);
        if (diff <= 4 && diff < bestDiff) {
          best = g;
          bestDiff = diff;
        }
      }
      return best;
    };

    const telemetryIsFresh =
      telemetryTimestampMs !== null &&
      Number.isFinite(telemetryTimestampMs) &&
      nowMs - telemetryTimestampMs <= this.config.staleThresholdMs;

    if (telemetryTimestampMs !== null && !telemetryIsFresh) {
      warnings.push('Live telemetry is stale.');
    }

    // 3. Ingest live nearby telemetry (plus DS/watched rider if not already in nearby)
    const combinedNearby: IntelNearbyRiderInput[] = [...nearby];
    if (
      watching &&
      Number.isInteger(watching.id) &&
      watching.id > 0 &&
      !combinedNearby.some((r) => r.athleteId === watching.id)
    ) {
      combinedNearby.push({
        athleteId: watching.id,
        fullName: watching.fullName || `Rider #${watching.id}`,
        pen: watching.pen || '',
        gapSec: 0,
        speedKmh: watching.speedKmh,
        powerW: watching.powerW,
        wkg: watching.wkg,
        heartrate: watching.heartrate,
        distanceKm: watching.distanceKm,
        isWatching: true,
      });
    }

    const liveIdsThisTick = new Set<number>();
    if (telemetryTimestampMs !== null && Number.isFinite(telemetryTimestampMs)) {
      for (const r of combinedNearby) {
        if (!Number.isInteger(r.athleteId) || r.athleteId <= 0) continue;
        liveIdsThisTick.add(r.athleteId);
        const grp = matchGroup(r.gapSec, r.pen);
        const powerW = Number.isFinite(r.powerW) ? Math.max(0, Math.round(r.powerW)) : 0;
        const speedKmh = Number.isFinite(r.speedKmh) ? Math.max(0, Number(r.speedKmh.toFixed(1))) : 0;
        const heartrate = Number.isFinite(r.heartrate) && r.heartrate > 0 ? Math.round(r.heartrate) : null;
        const distanceKm = Number.isFinite(r.distanceKm) ? Number(r.distanceKm.toFixed(2)) : null;
        const gapSec = Number.isFinite(r.gapSec) ? Math.round(r.gapSec) : 0;
        const wkg = typeof r.wkg === 'number' && Number.isFinite(r.wkg) ? Number(r.wkg.toFixed(2)) : null;

        let state = this.riders.get(r.athleteId);
        if (!state) {
          state = {
            athleteId: r.athleteId,
            displayName: r.fullName || `Rider #${r.athleteId}`,
            eventId,
            subgroupId,
            pen: r.pen || pen,
            registered: false,
            weightKg: wkg && wkg > 0 && powerW > 0 ? Number((powerW / wkg).toFixed(1)) : null,
            groupId: grp?.id ?? null,
            groupLabel: grp?.label ?? null,
            isWatching: Boolean(r.isWatching),
            lastTelemetryMs: telemetryTimestampMs,
            lastPowerW: powerW,
            lastWkg: wkg,
            lastSpeedKmh: speedKmh,
            lastHeartrate: heartrate,
            lastDistanceKm: distanceKm,
            lastGapSec: gapSec,
            samples: [],
          };
          this.riders.set(r.athleteId, state);
        } else {
          state.displayName = r.fullName || state.displayName;
          if (!state.pen && r.pen) state.pen = r.pen;
          state.groupId = grp?.id ?? null;
          state.groupLabel = grp?.label ?? null;
          state.isWatching = Boolean(r.isWatching);
          state.lastTelemetryMs = telemetryTimestampMs;
          state.lastPowerW = powerW;
          state.lastWkg = wkg;
          state.lastSpeedKmh = speedKmh;
          state.lastHeartrate = heartrate;
          state.lastDistanceKm = distanceKm;
          state.lastGapSec = gapSec;
        }

        // Only append sample if timestamp advanced or first sample
        const lastSample = state.samples[state.samples.length - 1];
        if (!lastSample || telemetryTimestampMs > lastSample.timestampMs) {
          state.samples.push({
            timestampMs: telemetryTimestampMs,
            powerW,
            wkg,
            speedKmh,
            gapSec,
            distanceKm: Number.isFinite(r.distanceKm) ? r.distanceKm : 0,
          });
          if (state.samples.length > this.config.maxHistoryPerRider) {
            state.samples.shift();
          }
        }
      }
    }

    const hasAnyLiveFeed = telemetryTimestampMs !== null && combinedNearby.length > 0;
    const countsByStatus = {
      REGISTERED: 0,
      VISIBLE: 0,
      TRACKED: 0,
      UNAVAILABLE: 0,
    };

    const records: PenRiderRecord[] = [];
    for (const s of this.riders.values()) {
      const freshnessMs = s.lastTelemetryMs !== null ? Math.max(0, nowMs - s.lastTelemetryMs) : null;
      const isStale = freshnessMs === null || freshnessMs > this.config.staleThresholdMs;
      const seenLiveNow = liveIdsThisTick.has(s.athleteId) && !isStale;

      let availabilityStatus: PenRiderAvailabilityStatus;
      if (seenLiveNow) {
        availabilityStatus = s.samples.length >= this.config.trackedMinSamples ? 'TRACKED' : 'VISIBLE';
      } else if (s.registered && !hasAnyLiveFeed && s.lastTelemetryMs === null) {
        availabilityStatus = 'REGISTERED';
      } else {
        availabilityStatus = 'UNAVAILABLE';
      }

      countsByStatus[availabilityStatus] += 1;

      const sampleCount = s.samples.length;
      const observationSpanSec =
        sampleCount >= 2
          ? Math.max(0, Math.round((s.samples[sampleCount - 1].timestampMs - s.samples[0].timestampMs) / 1000))
          : 0;

      let baselinePowerW: number | null = null;
      let baselineWkg: number | null = null;
      let peak5sPowerW: number | null = null;
      let sustainedPowerW: number | null = null;

      if (sampleCount > 0) {
        const totalP = s.samples.reduce((acc, x) => acc + x.powerW, 0);
        baselinePowerW = Math.round(totalP / sampleCount);

        const wkgSamples = s.samples.map((x) => x.wkg).filter((w): w is number => w !== null);
        if (wkgSamples.length > 0) {
          baselineWkg = Number((wkgSamples.reduce((a, b) => a + b, 0) / wkgSamples.length).toFixed(2));
        }

        const recent5 = s.samples.slice(-5);
        peak5sPowerW = Math.round(recent5.reduce((a, b) => a + b.powerW, 0) / recent5.length);

        const recent30 = s.samples.slice(-30);
        sustainedPowerW = Math.round(recent30.reduce((a, b) => a + b.powerW, 0) / recent30.length);
      }

      records.push({
        athleteId: s.athleteId,
        displayName: s.displayName,
        eventId: s.eventId,
        subgroupId: s.subgroupId,
        pen: s.pen,
        registered: s.registered,
        availabilityStatus,
        telemetryTimestampMs: s.lastTelemetryMs,
        freshnessMs,
        isStale,
        weightKg: s.weightKg,
        observedPowerW: !isStale ? s.lastPowerW : null,
        observedWkg: !isStale ? s.lastWkg : null,
        observedSpeedKmh: !isStale ? s.lastSpeedKmh : null,
        observedHeartrate: !isStale ? s.lastHeartrate : null,
        distanceKm: !isStale ? s.lastDistanceKm : null,
        gapSec: !isStale ? s.lastGapSec : null,
        groupId: !isStale ? s.groupId : null,
        groupLabel: !isStale ? s.groupLabel : null,
        observedBaselinePowerW: baselinePowerW,
        observedBaselineWkg: baselineWkg,
        observedPeak5sPowerW: !isStale ? peak5sPowerW : null,
        observedSustainedPowerW: !isStale ? sustainedPowerW : null,
        sampleCount,
        observationSpanSec,
        isWatching: s.isWatching,
      });
    }

    // Sort: watched first, then TRACKED, VISIBLE, REGISTERED, UNAVAILABLE, then by gapSec
    const statusOrder: Record<PenRiderAvailabilityStatus, number> = {
      TRACKED: 0,
      VISIBLE: 1,
      REGISTERED: 2,
      UNAVAILABLE: 3,
    };
    records.sort((a, b) => {
      if (a.isWatching !== b.isWatching) return a.isWatching ? -1 : 1;
      if (a.availabilityStatus !== b.availabilityStatus) {
        return statusOrder[a.availabilityStatus] - statusOrder[b.availabilityStatus];
      }
      const ga = a.gapSec ?? 99999;
      const gb = b.gapSec ?? 99999;
      if (ga !== gb) return ga - gb;
      return a.athleteId - b.athleteId;
    });

    return {
      timestampMs: nowMs,
      eventId,
      subgroupId,
      pen,
      retrievalStatus: penEntrants?.retrievalStatus ?? 'unavailable',
      isComplete: Boolean(penEntrants?.isComplete),
      truncated: Boolean(penEntrants?.truncated),
      totalKnownEntrants: penEntrants?.totalKnownEntrants ?? 0,
      expectedEntrantCount: penEntrants?.expectedEntrantCount ?? null,
      countsByStatus,
      duplicateEntrantsDropped,
      riders: records,
      warnings,
    };
  }
}

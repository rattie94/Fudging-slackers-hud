import {
  compareRides,
  type RideComparisonMetric,
  type RideComparisonResult,
  type RideSummaryRecord,
} from './rideMetricsEngine.ts';

export type TrendRange = '7d' | '30d' | '90d' | 'all';
export type InsightsSubTab = 'pbs' | 'comparable' | 'trends';

export type PersonalBestCategory = 'performance' | 'volume' | 'load';

export interface PersonalBestRecord {
  key: string;
  label: string;
  category: PersonalBestCategory;
  value: number | null;
  unit: string;
  formattedValue: string;
  status: 'ready' | 'unavailable';
  rideId: string | null;
  rideName: string | null;
  achievedAtMs: number | null;
  tiedCount: number;
  matchingBasis?: string;
  scopeNote: string;
}

export type ComparableMatchType = 'same_route' | 'distance_band' | 'similar_duration' | 'none';

export interface ComparableRideMatch {
  ride: RideSummaryRecord;
  matchType: Exclude<ComparableMatchType, 'none'>;
  reason: string;
  comparison: RideComparisonResult;
  elevationDelta: RideComparisonMetric;
}

export interface ComparableRidesResult {
  target: RideSummaryRecord | null;
  matchType: ComparableMatchType;
  matches: ComparableRideMatch[];
  note: string;
}

export interface TrendSeriesPoint {
  tsMs: number;
  value: number;
  gapBreak: boolean;
}

export interface PerformanceTrendMetric {
  key: string;
  label: string;
  unit: string;
  decimals: number;
  sampleCount: number;
  status: 'ready' | 'insufficient';
  firstDateMs: number | null;
  latestDateMs: number | null;
  firstValue: number | null;
  latestValue: number | null;
  meanValue: number | null;
  deltaFirstToLast: number | null;
  pctChange: number | null;
  hasIrregularGaps: boolean;
  points: TrendSeriesPoint[];
}

export interface PerformanceTrendsResult {
  range: TrendRange;
  totalRidesInRange: number;
  metrics: PerformanceTrendMetric[];
}

function pickMaxRecord(
  records: RideSummaryRecord[],
  key: string,
  label: string,
  category: PersonalBestCategory,
  unit: string,
  decimals: number,
  extractor: (r: RideSummaryRecord) => number | null | undefined,
  scopeNote: string
): PersonalBestRecord {
  let bestVal = -Infinity;
  let bestRide: RideSummaryRecord | null = null;
  let tiedCount = 0;

  for (const r of records) {
    const v = extractor(r);
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    if (v > bestVal) {
      bestVal = v;
      bestRide = r;
      tiedCount = 1;
    } else if (v === bestVal) {
      tiedCount += 1;
      if (bestRide && r.startedAtMs > bestRide.startedAtMs) {
        bestRide = r; // Consistent tie-breaker: most recent ride
      }
    }
  }

  if (!bestRide || !Number.isFinite(bestVal)) {
    return {
      key,
      label,
      category,
      value: null,
      unit,
      formattedValue: 'N/A',
      status: 'unavailable',
      rideId: null,
      rideName: null,
      achievedAtMs: null,
      tiedCount: 0,
      scopeNote,
    };
  }

  const formatted = `${decimals > 0 ? bestVal.toFixed(decimals) : Math.round(bestVal)}${unit ? ` ${unit}` : ''}`;
  return {
    key,
    label,
    category,
    value: bestVal,
    unit,
    formattedValue: formatted,
    status: 'ready',
    rideId: bestRide.id,
    rideName: bestRide.routeName ?? 'Free Ride',
    achievedAtMs: bestRide.startedAtMs,
    tiedCount,
    scopeNote,
  };
}

function formatDurationCompact(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function pickFastestComparableRecord(records: RideSummaryRecord[]): PersonalBestRecord {
  // Prefer >=2 rides on the same route with compatible lap counts and +/-5% distance
  const routeRides = records.filter(
    (r) => r.routeName && r.distanceKm !== null && r.distanceKm > 0 && r.activeDurationSec > 0
  );
  let bestGroup: RideSummaryRecord[] | null = null;
  let matchingBasis = 'Insufficient';

  for (const anchor of routeRides) {
    const anchorRoute = anchor.routeName!.trim().toLowerCase();
    const cluster = routeRides.filter((cand) => {
      if (cand.routeName!.trim().toLowerCase() !== anchorRoute) return false;
      if (anchor.laps.length > 0 && cand.laps.length > 0 && cand.laps.length !== anchor.laps.length) {
        return false;
      }
      return Math.abs(cand.distanceKm! - anchor.distanceKm!) / anchor.distanceKm! <= 0.05;
    });
    if (cluster.length >= 2 && (!bestGroup || cluster.length > bestGroup.length)) {
      bestGroup = cluster;
      matchingBasis = 'Same route';
    }
  }

  if (!bestGroup) {
    // Fallback: largest >=2 ride cluster within +/-5% distance (different/missing routes)
    const distRides = records.filter(
      (r) => r.distanceKm !== null && r.distanceKm > 0 && r.activeDurationSec > 0
    );
    for (const anchor of distRides) {
      const band = distRides.filter(
        (cand) => Math.abs(cand.distanceKm! - anchor.distanceKm!) / anchor.distanceKm! <= 0.05
      );
      if (band.length >= 2 && (!bestGroup || band.length > bestGroup.length)) {
        bestGroup = band;
        matchingBasis = 'Similar distance (±5%)';
      }
    }
  }

  if (!bestGroup) {
    return {
      key: 'fastest_comparable',
      label: 'Fastest Comparable',
      category: 'performance',
      value: null,
      unit: '',
      formattedValue: 'N/A',
      status: 'unavailable',
      rideId: null,
      rideName: null,
      achievedAtMs: null,
      tiedCount: 0,
      matchingBasis: 'Insufficient',
      scopeNote: 'Requires >=2 rides on same route/laps or ±5% distance',
    };
  }

  const comparable = bestGroup;
  let fastest = comparable[0];
  let tiedCount = 1;
  for (let i = 1; i < comparable.length; i += 1) {
    const r = comparable[i];
    if (r.activeDurationSec < fastest.activeDurationSec) {
      fastest = r;
      tiedCount = 1;
    } else if (r.activeDurationSec === fastest.activeDurationSec) {
      tiedCount += 1;
      if (r.startedAtMs > fastest.startedAtMs) fastest = r;
    }
  }

  return {
    key: 'fastest_comparable',
    label: 'Fastest Comparable',
    category: 'performance',
    value: fastest.activeDurationSec,
    unit: 's',
    formattedValue: `${formatDurationCompact(fastest.activeDurationSec)} (${fastest.distanceKm!.toFixed(1)}km)`,
    status: 'ready',
    rideId: fastest.id,
    rideName: fastest.routeName ?? 'Free Ride',
    achievedAtMs: fastest.startedAtMs,
    tiedCount,
    matchingBasis,
    scopeNote: `${matchingBasis} · ${comparable.length} comparable rides`,
  };
}

export function computePersonalBests(records: RideSummaryRecord[]): PersonalBestRecord[] {
  const scope = `Recorded HUD history (${records.length} ride${records.length === 1 ? '' : 's'})`;
  return [
    pickMaxRecord(records, 'longest_distance', 'Longest Distance', 'volume', 'km', 2, (r) => r.distanceKm, scope),
    pickFastestComparableRecord(records),
    pickMaxRecord(records, 'highest_avg_power', 'Highest Avg Power', 'performance', 'W', 0, (r) => r.avgPowerW, scope),
    pickMaxRecord(records, 'highest_np', 'Highest Norm Power', 'performance', 'W', 0, (r) => r.normalizedPowerW, scope),
    pickMaxRecord(records, 'highest_wkg', 'Highest Avg W/kg', 'performance', 'W/kg', 2, (r) => r.avgWkg, scope),
    pickMaxRecord(records, 'highest_peak_5s', 'Peak Power (5s)', 'performance', 'W', 0, (r) => r.peak5sW, scope),
    pickMaxRecord(records, 'best_1m', 'Best 1m Power', 'performance', 'W', 0, (r) => r.peak1mW, scope),
    pickMaxRecord(records, 'best_5m', 'Best 5m Power', 'performance', 'W', 0, (r) => r.peak5mW, scope),
    {
      key: 'best_10m',
      label: 'Best 10m Power',
      category: 'performance',
      value: null,
      unit: 'W',
      formattedValue: 'N/A',
      status: 'unavailable',
      rideId: null,
      rideName: null,
      achievedAtMs: null,
      tiedCount: 0,
      scopeNote: '10m rolling peak samples not stored in summary',
    },
    pickMaxRecord(records, 'best_20m', 'Best 20m Power', 'performance', 'W', 0, (r) => r.peak20mW, scope),
    {
      key: 'best_30m',
      label: 'Best 30m Power',
      category: 'performance',
      value: null,
      unit: 'W',
      formattedValue: 'N/A',
      status: 'unavailable',
      rideId: null,
      rideName: null,
      achievedAtMs: null,
      tiedCount: 0,
      scopeNote: '30m rolling peak samples not stored in summary',
    },
    pickMaxRecord(records, 'highest_tss', 'Highest TSS', 'load', 'TSS', 0, (r) => r.tss, scope),
    pickMaxRecord(records, 'greatest_elevation', 'Greatest Elevation', 'volume', 'm', 0, (r) => r.elevationGainM, scope),
    pickMaxRecord(records, 'best_ef', 'Best Efficiency (EF)', 'performance', 'W/bpm', 2, (r) => r.efficiencyFactor, scope),
  ];
}

export function findComparableRides(
  target: RideSummaryRecord | null,
  allRides: RideSummaryRecord[]
): ComparableRidesResult {
  if (!target) {
    return { target: null, matchType: 'none', matches: [], note: 'Select a recorded ride to compare.' };
  }
  const others = allRides.filter((r) => r.id !== target.id);
  if (others.length === 0) {
    return { target, matchType: 'none', matches: [], note: 'Need at least 2 recorded rides to compare.' };
  }

  const targetRoute = target.routeName?.trim().toLowerCase() ?? '';
  let matchType: ComparableMatchType = 'none';
  let matched: Array<{ ride: RideSummaryRecord; reason: string }> = [];

  if (targetRoute) {
    const sameRoute = others.filter((r) => {
      if ((r.routeName?.trim().toLowerCase() ?? '') !== targetRoute) return false;
      if (target.laps.length > 0 && r.laps.length > 0 && r.laps.length !== target.laps.length) {
        return false;
      }
      if (target.distanceKm && target.distanceKm > 0 && r.distanceKm && r.distanceKm > 0) {
        return Math.abs(r.distanceKm - target.distanceKm) / target.distanceKm <= 0.1;
      }
      return true;
    });
    if (sameRoute.length > 0) {
      matchType = 'same_route';
      matched = sameRoute.map((ride) => ({ ride, reason: `Matching basis: Same route (${ride.routeName})` }));
    }
  }

  if (matched.length === 0 && target.distanceKm !== null && target.distanceKm > 0) {
    const distMatches = others.filter(
      (r) =>
        r.distanceKm !== null &&
        r.distanceKm > 0 &&
        Math.abs(r.distanceKm - target.distanceKm!) / target.distanceKm! <= 0.15
    );
    if (distMatches.length > 0) {
      matchType = 'distance_band';
      matched = distMatches.map((ride) => ({
        ride,
        reason: `Matching basis: Similar distance (~${target.distanceKm!.toFixed(1)} km ±15%)`,
      }));
    }
  }

  if (matched.length === 0 && target.activeDurationSec > 0) {
    const durMatches = others.filter(
      (r) =>
        r.activeDurationSec > 0 &&
        Math.abs(r.activeDurationSec - target.activeDurationSec) / target.activeDurationSec <= 0.15
    );
    if (durMatches.length > 0) {
      matchType = 'similar_duration';
      matched = durMatches.map((ride) => ({
        ride,
        reason: `Matching basis: Similar duration (~${formatDurationCompact(target.activeDurationSec)} ±15%)`,
      }));
    }
  }

  if (matched.length === 0 || matchType === 'none') {
    return {
      target,
      matchType: 'none',
      matches: [],
      note: 'No comparable rides found (unlike route/distance/duration efforts are not forced).',
    };
  }

  const finalType = matchType;
  const matches: ComparableRideMatch[] = matched.map(({ ride, reason }) => {
    const comparison = compareRides(target, ride);
    let elevationDelta: RideComparisonMetric;
    if (target.elevationGainM === null || ride.elevationGainM === null) {
      elevationDelta = {
        label: 'Elevation Gain',
        unit: 'm',
        valA: target.elevationGainM,
        valB: ride.elevationGainM,
        delta: null,
        note: 'Unavailable in one or both rides',
      };
    } else {
      const d = Math.round(target.elevationGainM - ride.elevationGainM);
      elevationDelta = {
        label: 'Elevation Gain',
        unit: 'm',
        valA: target.elevationGainM,
        valB: ride.elevationGainM,
        delta: d,
        note: d === 0 ? 'Equal' : `Ride A ${d > 0 ? `+${d}` : d} m vs Ride B`,
      };
    }
    return { ride, matchType: finalType, reason, comparison, elevationDelta };
  });

  return {
    target,
    matchType: finalType,
    matches,
    note: `${matches.length} comparable ride${matches.length === 1 ? '' : 's'} matched by ${finalType.replace('_', ' ')}.`,
  };
}

export function computePerformanceTrends(
  records: RideSummaryRecord[],
  range: TrendRange,
  nowMs = Date.now()
): PerformanceTrendsResult {
  const daysMap: Record<TrendRange, number | null> = {
    '7d': 7,
    '30d': 30,
    '90d': 90,
    all: null,
  };
  const days = daysMap[range];
  const cutoffMs = days !== null ? nowMs - days * 86_400_000 : -Infinity;
  const filtered = records
    .filter((r) => r.startedAtMs >= cutoffMs)
    .sort((a, b) => a.startedAtMs - b.startedAtMs);

  const buildMetric = (
    key: string,
    label: string,
    unit: string,
    decimals: number,
    extractor: (r: RideSummaryRecord) => number | null | undefined
  ): PerformanceTrendMetric => {
    const points: TrendSeriesPoint[] = [];
    let prevTs: number | null = null;
    for (const r of filtered) {
      const v = extractor(r);
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      const gapBreak = prevTs !== null && r.startedAtMs - prevTs > 7 * 86_400_000;
      points.push({ tsMs: r.startedAtMs, value: v, gapBreak });
      prevTs = r.startedAtMs;
    }

    if (points.length < 2) {
      return {
        key,
        label,
        unit,
        decimals,
        sampleCount: points.length,
        status: 'insufficient',
        firstDateMs: points.length === 1 ? points[0].tsMs : null,
        latestDateMs: points.length === 1 ? points[0].tsMs : null,
        firstValue: points.length === 1 ? points[0].value : null,
        latestValue: points.length === 1 ? points[0].value : null,
        meanValue: points.length === 1 ? points[0].value : null,
        deltaFirstToLast: null,
        pctChange: null,
        hasIrregularGaps: false,
        points,
      };
    }

    const sum = points.reduce((a, b) => a + b.value, 0);
    const mean = Number((sum / points.length).toFixed(decimals));
    const first = points[0].value;
    const last = points[points.length - 1].value;
    const delta = Number((last - first).toFixed(decimals));
    const pctChange = first !== 0 ? Number((((last - first) / Math.abs(first)) * 100).toFixed(1)) : null;
    const hasIrregularGaps = points.some((p) => p.gapBreak);

    return {
      key,
      label,
      unit,
      decimals,
      sampleCount: points.length,
      status: 'ready',
      firstDateMs: points[0].tsMs,
      latestDateMs: points[points.length - 1].tsMs,
      firstValue: Number(first.toFixed(decimals)),
      latestValue: Number(last.toFixed(decimals)),
      meanValue: mean,
      deltaFirstToLast: delta,
      pctChange,
      hasIrregularGaps,
      points,
    };
  };

  return {
    range,
    totalRidesInRange: filtered.length,
    metrics: [
      buildMetric('avg_power', 'Avg Power', 'W', 0, (r) => r.avgPowerW),
      buildMetric('np', 'Normalized Power', 'W', 0, (r) => r.normalizedPowerW),
      buildMetric('wkg', 'Avg W/kg', 'W/kg', 2, (r) => r.avgWkg),
      buildMetric('ef', 'Efficiency (EF)', 'W/bpm', 2, (r) => r.efficiencyFactor),
      buildMetric('decoupling', 'Pa:Hr Decoupling', '%', 1, (r) => r.decouplingPct),
      buildMetric('distance', 'Distance', 'km', 1, (r) => r.distanceKm),
      buildMetric('duration', 'Duration', 'min', 0, (r) =>
        r.activeDurationSec > 0 ? Math.round(r.activeDurationSec / 60) : null
      ),
    ],
  };
}

export function buildTrendSparklinePaths(
  points: TrendSeriesPoint[],
  width = 180,
  height = 28
): string[] {
  if (points.length < 2) return [];
  const startTs = points[0].tsMs;
  const endTs = points[points.length - 1].tsMs;
  const spanTs = Math.max(1, endTs - startTs);
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (const p of points) {
    if (p.value < minVal) minVal = p.value;
    if (p.value > maxVal) maxVal = p.value;
  }
  const spanVal = Math.max(1e-3, maxVal - minVal);
  const paths: string[] = [];
  let currentPath = '';
  for (const p of points) {
    const x = (((p.tsMs - startTs) / spanTs) * width).toFixed(1);
    const y = (height - 2 - ((p.value - minVal) / spanVal) * (height - 4)).toFixed(1);
    if (!currentPath || p.gapBreak) {
      if (currentPath) paths.push(currentPath);
      currentPath = `M ${x} ${y}`;
    } else {
      currentPath += ` L ${x} ${y}`;
    }
  }
  if (currentPath) paths.push(currentPath);
  return paths;
}

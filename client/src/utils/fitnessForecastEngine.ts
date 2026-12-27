import type { RideMetricsSnapshot, RideSummaryRecord } from './rideMetricsEngine.ts';

export type FitnessForecastSubTab =
  | 'sustainable'
  | 'wkg'
  | 'direction'
  | 'plateau'
  | 'forecast'
  | 'opportunities';

export interface SustainablePowerDuration {
  durationSec: number;
  label: string;
  historicalBestW: number | null;
  historicalRideId: string | null;
  historicalRideName: string | null;
  historicalDateMs: number | null;
  liveCurrentBestW: number | null;
  status: 'ready' | 'unavailable';
  unavailableReason: string | null;
}

export interface PowerToWeightSummary {
  bestAvgWkg: { value: number; rideName: string; dateMs: number; weightKg: number } | null;
  best1mWkg: { value: number; rideName: string; dateMs: number; weightKg: number } | null;
  best5mWkg: { value: number; rideName: string; dateMs: number; weightKg: number } | null;
  best20mWkg: { value: number; rideName: string; dateMs: number; weightKg: number } | null;
  validWkgRides: number;
  missingWeightRides: number;
  missingFtpRides: number;
  wkgDelta: number | null;
  powerDeltaW: number | null;
  weightDeltaKg: number | null;
  weightDrivenOnly: boolean;
  latestWeightKg: number | null;
  latestFtpW: number | null;
  note: string;
}

export type PerformanceDirectionStatus = 'IMPROVING' | 'STABLE' | 'DECLINING' | 'INSUFFICIENT DATA';

export interface DirectionIndicator {
  label: string;
  baselineAvg: number | null;
  recentAvg: number | null;
  pctChange: number | null;
  vote: -1 | 0 | 1;
  note: string;
}

export interface PerformanceDirectionResult {
  status: PerformanceDirectionStatus;
  rideCount: number;
  spanDays: number;
  dateRangeNote: string;
  conflictingIndicators: boolean;
  indicators: DirectionIndicator[];
  explanation: string;
}

export type PlateauStatus = 'PLATEAU_DETECTED' | 'NO_PLATEAU' | 'INSUFFICIENT_DATA';

export interface PlateauAnalysisResult {
  status: PlateauStatus;
  observationWindowDays: number;
  rideCount: number;
  minRidesRequired: number;
  npChangePct: number | null;
  avgPowerChangePct: number | null;
  efChangePct: number | null;
  thresholdPct: number;
  explanation: string;
}

export interface ForecastHorizonEstimate {
  horizonDays: 30 | 60 | 90;
  projectedNpW: number | null;
  lowNpW: number | null;
  highNpW: number | null;
  projectedAvgW: number | null;
  lowAvgW: number | null;
  highAvgW: number | null;
}

export interface ForecastChartObservation {
  dateMs: number;
  xDays: number;
  npW: number;
  avgW: number;
}

export interface ForecastChartData {
  startDateMs: number;
  lastDateMs: number;
  lastXDays: number;
  observations: ForecastChartObservation[];
  trendStartNpW: number;
  trendEndNpW: number;
}

export interface PerformanceForecastResult {
  status: 'ready' | 'insufficient';
  observationCount: number;
  periodDays: number;
  periodNote: string;
  weeklySlopeNpPct: number | null;
  horizons: ForecastHorizonEstimate[];
  chart?: ForecastChartData | null;
  unavailableReason: string | null;
  disclaimer: string;
}

export interface PerformanceOpportunity {
  id: string;
  title: string;
  evidence: string;
  limitation: string;
}

export interface FitnessForecastAnalysis {
  sustainablePower: SustainablePowerDuration[];
  powerToWeight: PowerToWeightSummary;
  direction: PerformanceDirectionResult;
  plateau: PlateauAnalysisResult;
  forecast: PerformanceForecastResult;
  opportunities: PerformanceOpportunity[];
}

export function analyzeSustainablePower(
  records: RideSummaryRecord[],
  liveSnapshot?: RideMetricsSnapshot | null
): SustainablePowerDuration[] {
  const defs: Array<{
    dur: number;
    label: string;
    extract: (r: RideSummaryRecord) => number | null | undefined;
  }> = [
    { dur: 5, label: '5s Peak', extract: (r) => r.peak5sW },
    { dur: 60, label: '1m Best', extract: (r) => r.peak1mW },
    { dur: 300, label: '5m Best', extract: (r) => r.peak5mW },
    { dur: 600, label: '10m Best', extract: (r) => r.peak10mW },
    { dur: 1200, label: '20m Best', extract: (r) => r.peak20mW },
    { dur: 1800, label: '30m Best', extract: (r) => r.peak30mW },
  ];

  return defs.map((d) => {
    let bestW = -Infinity;
    let bestRide: RideSummaryRecord | null = null;
    for (const r of records) {
      const v = d.extract(r);
      if (v === null || v === undefined || !Number.isFinite(v) || v <= 0) continue;
      if (v > bestW || (v === bestW && bestRide && r.startedAtMs > bestRide.startedAtMs)) {
        bestW = v;
        bestRide = r;
      }
    }

    const livePeak = liveSnapshot?.power.peaks.find((p) => p.durationSec === d.dur);
    const liveCurrentBestW =
      livePeak && livePeak.metric.status === 'ready' && livePeak.metric.value !== null
        ? livePeak.metric.value
        : null;

    if (!bestRide) {
      return {
        durationSec: d.dur,
        label: d.label,
        historicalBestW: null,
        historicalRideId: null,
        historicalRideName: null,
        historicalDateMs: null,
        liveCurrentBestW,
        status: 'unavailable',
        unavailableReason: `No ${d.label.split(' ')[0]} window recorded`,
      };
    }

    return {
      durationSec: d.dur,
      label: d.label,
      historicalBestW: Math.round(bestW),
      historicalRideId: bestRide.id,
      historicalRideName: bestRide.routeName ?? 'Free Ride',
      historicalDateMs: bestRide.startedAtMs,
      liveCurrentBestW,
      status: 'ready',
      unavailableReason: null,
    };
  });
}

export function analyzePowerToWeight(records: RideSummaryRecord[]): PowerToWeightSummary {
  const sorted = [...records].sort((a, b) => a.startedAtMs - b.startedAtMs);
  let bestAvgWkg: PowerToWeightSummary['bestAvgWkg'] = null;
  let best1mWkg: PowerToWeightSummary['best1mWkg'] = null;
  let best5mWkg: PowerToWeightSummary['best5mWkg'] = null;
  let best20mWkg: PowerToWeightSummary['best20mWkg'] = null;

  let validWkgRides = 0;
  let missingWeightRides = 0;
  let missingFtpRides = 0;

  const validAvgList: Array<{ wkg: number; powerW: number; weightKg: number }> = [];

  for (const r of sorted) {
    const wt = r.weightKg && r.weightKg > 20 ? r.weightKg : null;
    if (!wt) missingWeightRides += 1;
    if (!r.ftpW || r.ftpW <= 0) missingFtpRides += 1;

    if (wt && r.avgPowerW !== null && r.avgPowerW > 0) {
      const wkg = Number((r.avgPowerW / wt).toFixed(2));
      validWkgRides += 1;
      validAvgList.push({ wkg, powerW: r.avgPowerW, weightKg: wt });
      if (!bestAvgWkg || wkg > bestAvgWkg.value) {
        bestAvgWkg = { value: wkg, rideName: r.routeName ?? 'Free Ride', dateMs: r.startedAtMs, weightKg: wt };
      }
    }
    if (wt && r.peak1mW !== null && r.peak1mW > 0) {
      const wkg = Number((r.peak1mW / wt).toFixed(2));
      if (!best1mWkg || wkg > best1mWkg.value) {
        best1mWkg = { value: wkg, rideName: r.routeName ?? 'Free Ride', dateMs: r.startedAtMs, weightKg: wt };
      }
    }
    if (wt && r.peak5mW !== null && r.peak5mW > 0) {
      const wkg = Number((r.peak5mW / wt).toFixed(2));
      if (!best5mWkg || wkg > best5mWkg.value) {
        best5mWkg = { value: wkg, rideName: r.routeName ?? 'Free Ride', dateMs: r.startedAtMs, weightKg: wt };
      }
    }
    if (wt && r.peak20mW !== null && r.peak20mW > 0) {
      const wkg = Number((r.peak20mW / wt).toFixed(2));
      if (!best20mWkg || wkg > best20mWkg.value) {
        best20mWkg = { value: wkg, rideName: r.routeName ?? 'Free Ride', dateMs: r.startedAtMs, weightKg: wt };
      }
    }
  }

  let wkgDelta: number | null = null;
  let powerDeltaW: number | null = null;
  let weightDeltaKg: number | null = null;
  let weightDrivenOnly = false;

  if (validAvgList.length >= 2) {
    const first = validAvgList[0];
    const last = validAvgList[validAvgList.length - 1];
    wkgDelta = Number((last.wkg - first.wkg).toFixed(2));
    powerDeltaW = Math.round(last.powerW - first.powerW);
    weightDeltaKg = Number((last.weightKg - first.weightKg).toFixed(1));
    if (wkgDelta > 0 && powerDeltaW <= 0 && weightDeltaKg < 0) {
      weightDrivenOnly = true;
    }
  }

  const latestWithWt = [...sorted].reverse().find((r) => r.weightKg && r.weightKg > 20);
  const latestWithFtp = [...sorted].reverse().find((r) => r.ftpW && r.ftpW > 0);

  const note =
    validWkgRides === 0
      ? 'No rides with both valid power and recorded ride weight.'
      : weightDrivenOnly
        ? 'W/kg increase reflects lower recorded ride weight without higher power output.'
        : 'Uses each ride’s own recorded weight; historical weights are never overwritten.';

  return {
    bestAvgWkg,
    best1mWkg,
    best5mWkg,
    best20mWkg,
    validWkgRides,
    missingWeightRides,
    missingFtpRides,
    wkgDelta,
    powerDeltaW,
    weightDeltaKg,
    weightDrivenOnly,
    latestWeightKg: latestWithWt?.weightKg ?? null,
    latestFtpW: latestWithFtp?.ftpW ?? null,
    note,
  };
}

function meanOf(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function analyzePerformanceDirection(records: RideSummaryRecord[]): PerformanceDirectionResult {
  const sorted = [...records].sort((a, b) => a.startedAtMs - b.startedAtMs);
  if (sorted.length < 4) {
    return {
      status: 'INSUFFICIENT DATA',
      rideCount: sorted.length,
      spanDays: sorted.length >= 2 ? Math.round((sorted[sorted.length - 1].startedAtMs - sorted[0].startedAtMs) / 86_400_000) : 0,
      dateRangeNote: 'Need at least 4 recorded rides spanning >= 7 days.',
      conflictingIndicators: false,
      indicators: [],
      explanation: 'Insufficient completed rides to classify performance direction.',
    };
  }

  const spanDays = Math.round((sorted[sorted.length - 1].startedAtMs - sorted[0].startedAtMs) / 86_400_000);
  if (spanDays < 7) {
    return {
      status: 'INSUFFICIENT DATA',
      rideCount: sorted.length,
      spanDays,
      dateRangeNote: `Span ${spanDays}d (need >= 7d).`,
      conflictingIndicators: false,
      indicators: [],
      explanation: 'Recorded rides span fewer than 7 days; cannot determine multi-week direction.',
    };
  }

  const mid = Math.floor(sorted.length / 2);
  const base = sorted.slice(0, mid);
  const recent = sorted.slice(mid);

  const evalInd = (
    label: string,
    extractor: (r: RideSummaryRecord) => number | null,
    invertDirection = false,
    threshPct = 2.0
  ): DirectionIndicator => {
    const bVals = base.map(extractor).filter((v): v is number => v !== null && Number.isFinite(v));
    const rVals = recent.map(extractor).filter((v): v is number => v !== null && Number.isFinite(v));
    const bAvg = meanOf(bVals);
    const rAvg = meanOf(rVals);
    if (bAvg === null || rAvg === null || bAvg === 0) {
      return { label, baselineAvg: bAvg, recentAvg: rAvg, pctChange: null, vote: 0, note: 'Insufficient paired samples' };
    }
    const pct = Number((((rAvg - bAvg) / Math.abs(bAvg)) * 100).toFixed(1));
    const effectivePct = invertDirection ? -pct : pct;
    const vote: -1 | 0 | 1 = effectivePct >= threshPct ? 1 : effectivePct <= -threshPct ? -1 : 0;
    return {
      label,
      baselineAvg: Number(bAvg.toFixed(2)),
      recentAvg: Number(rAvg.toFixed(2)),
      pctChange: pct,
      vote,
      note: vote === 1 ? 'Positive shift' : vote === -1 ? 'Negative shift' : 'Within ±2% band',
    };
  };

  const indicators: DirectionIndicator[] = [
    evalInd('Normalized Power', (r) => r.normalizedPowerW),
    evalInd('Average Power', (r) => r.avgPowerW),
    evalInd('Avg W/kg', (r) => r.avgWkg),
    evalInd('Efficiency (EF)', (r) => r.efficiencyFactor),
    evalInd('Pa:Hr Decoupling', (r) => r.decouplingPct, true, 10),
  ];

  const posVotes = indicators.filter((i) => i.vote === 1).length;
  const negVotes = indicators.filter((i) => i.vote === -1).length;
  const net = posVotes - negVotes;
  const conflictingIndicators = posVotes > 0 && negVotes > 0;

  let status: PerformanceDirectionStatus;
  let explanation: string;
  if (conflictingIndicators && Math.abs(net) < 2) {
    status = 'STABLE';
    explanation = `Indicators disagree (${posVotes} positive, ${negVotes} negative); classified as STABLE with uncertainty.`;
  } else if (net >= 2) {
    status = 'IMPROVING';
    explanation = `${posVotes} of ${indicators.length} independent performance indicators shifted positively between baseline and recent halves.`;
  } else if (net <= -2) {
    status = 'DECLINING';
    explanation = `${negVotes} of ${indicators.length} independent performance indicators shifted downward between baseline and recent halves.`;
  } else {
    status = 'STABLE';
    explanation = 'Performance indicators remained broadly within ±2% between baseline and recent halves.';
  }

  return {
    status,
    rideCount: sorted.length,
    spanDays,
    dateRangeNote: `${new Date(sorted[0].startedAtMs).toLocaleDateString()} → ${new Date(sorted[sorted.length - 1].startedAtMs).toLocaleDateString()} (${sorted.length} rides)`,
    conflictingIndicators,
    indicators,
    explanation,
  };
}

export function analyzePlateau(records: RideSummaryRecord[], nowMs = Date.now()): PlateauAnalysisResult {
  const windowDays = 42;
  const minRides = 4;
  const thresholdPct = 2.0;
  const cutoff = nowMs - windowDays * 86_400_000;
  const inWin = records
    .filter((r) => r.startedAtMs >= cutoff)
    .sort((a, b) => a.startedAtMs - b.startedAtMs);

  if (inWin.length < minRides) {
    return {
      status: 'INSUFFICIENT_DATA',
      observationWindowDays: windowDays,
      rideCount: inWin.length,
      minRidesRequired: minRides,
      npChangePct: null,
      avgPowerChangePct: null,
      efChangePct: null,
      thresholdPct,
      explanation: `Need at least ${minRides} rides in the last ${windowDays} days (found ${inWin.length}).`,
    };
  }

  const spanDays = (inWin[inWin.length - 1].startedAtMs - inWin[0].startedAtMs) / 86_400_000;
  if (spanDays < 21) {
    return {
      status: 'INSUFFICIENT_DATA',
      observationWindowDays: windowDays,
      rideCount: inWin.length,
      minRidesRequired: minRides,
      npChangePct: null,
      avgPowerChangePct: null,
      efChangePct: null,
      thresholdPct,
      explanation: `Rides span ${Math.round(spanDays)}d; plateau detection requires >= 21 days of observations.`,
    };
  }

  const mid = Math.floor(inWin.length / 2);
  const h1 = inWin.slice(0, mid);
  const h2 = inWin.slice(mid);

  const pctDiff = (ext: (r: RideSummaryRecord) => number | null): number | null => {
    const a = meanOf(h1.map(ext).filter((v): v is number => v !== null && v > 0));
    const b = meanOf(h2.map(ext).filter((v): v is number => v !== null && v > 0));
    if (a === null || b === null || a === 0) return null;
    return Number((((b - a) / a) * 100).toFixed(1));
  };

  const npChangePct = pctDiff((r) => r.normalizedPowerW);
  const avgPowerChangePct = pctDiff((r) => r.avgPowerW);
  const efChangePct = pctDiff((r) => r.efficiencyFactor);

  const checks = [npChangePct, avgPowerChangePct, efChangePct].filter((v): v is number => v !== null);
  if (checks.length === 0) {
    return {
      status: 'INSUFFICIENT_DATA',
      observationWindowDays: windowDays,
      rideCount: inWin.length,
      minRidesRequired: minRides,
      npChangePct,
      avgPowerChangePct,
      efChangePct,
      thresholdPct,
      explanation: 'Insufficient valid NP/power/EF values in the 42-day window.',
    };
  }

  const allFlat = checks.every((c) => Math.abs(c) <= thresholdPct);
  return {
    status: allFlat ? 'PLATEAU_DETECTED' : 'NO_PLATEAU',
    observationWindowDays: windowDays,
    rideCount: inWin.length,
    minRidesRequired: minRides,
    npChangePct,
    avgPowerChangePct,
    efChangePct,
    thresholdPct,
    explanation: allFlat
      ? `Observed NP, Avg Power, and EF each stayed within ±${thresholdPct}% across ${inWin.length} rides over ${Math.round(spanDays)} days.`
      : `At least one observed performance indicator changed beyond ±${thresholdPct}% in the ${windowDays}-day window.`,
  };
}

function medianTheilSenSlopePerDay(pts: Array<{ xDays: number; y: number }>): { slope: number; intercept: number; sigma: number } {
  const slopes: number[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    for (let j = i + 1; j < pts.length; j += 1) {
      const dx = pts[j].xDays - pts[i].xDays;
      if (dx >= 0.5) {
        slopes.push((pts[j].y - pts[i].y) / dx);
      }
    }
  }
  slopes.sort((a, b) => a - b);
  const rawSlope = slopes.length > 0 ? slopes[Math.floor(slopes.length / 2)] : 0;
  const medY = [...pts].sort((a, b) => a.y - b.y)[Math.floor(pts.length / 2)].y;
  // Conservative physiological bound: clamp weekly trend to +/-0.5% per week
  const maxSlopePerDay = (medY * 0.005) / 7;
  const slope = Math.max(-maxSlopePerDay, Math.min(maxSlopePerDay, rawSlope));

  const intercepts = pts.map((p) => p.y - slope * p.xDays).sort((a, b) => a - b);
  const intercept = intercepts[Math.floor(intercepts.length / 2)];

  const sqErr = pts.reduce((acc, p) => acc + Math.pow(p.y - (intercept + slope * p.xDays), 2), 0);
  const sigma = Math.max(3, Math.sqrt(sqErr / Math.max(1, pts.length - 1)));
  return { slope, intercept, sigma };
}

export function analyzeForecast(records: RideSummaryRecord[]): PerformanceForecastResult {
  const disclaimer =
    'Cautious statistical trend estimates from recorded rides only—not guaranteed FTP, race times, or future outcomes.';
  const valid = records
    .filter((r) => r.normalizedPowerW !== null && r.normalizedPowerW > 0 && r.avgPowerW !== null && r.avgPowerW > 0)
    .sort((a, b) => a.startedAtMs - b.startedAtMs);

  if (valid.length < 5) {
    return {
      status: 'insufficient',
      observationCount: valid.length,
      periodDays: 0,
      periodNote: 'Need >= 5 valid rides',
      weeklySlopeNpPct: null,
      horizons: [],
      chart: null,
      unavailableReason: `Need at least 5 rides with valid NP and Avg Power to estimate trend (found ${valid.length}).`,
      disclaimer,
    };
  }

  const t0 = valid[0].startedAtMs;
  const tLast = valid[valid.length - 1].startedAtMs;
  const periodDays = Math.round((tLast - t0) / 86_400_000);
  if (periodDays < 14) {
    return {
      status: 'insufficient',
      observationCount: valid.length,
      periodDays,
      periodNote: `${periodDays}d span`,
      weeklySlopeNpPct: null,
      horizons: [],
      chart: null,
      unavailableReason: `Observations span ${periodDays} days; forecasting requires >= 14 days of history.`,
      disclaimer,
    };
  }

  const npPts = valid.map((r) => ({ xDays: (r.startedAtMs - t0) / 86_400_000, y: r.normalizedPowerW! }));
  const avgPts = valid.map((r) => ({ xDays: (r.startedAtMs - t0) / 86_400_000, y: r.avgPowerW! }));

  const npModel = medianTheilSenSlopePerDay(npPts);
  const avgModel = medianTheilSenSlopePerDay(avgPts);
  const lastX = (tLast - t0) / 86_400_000;
  const baseNp = npModel.intercept + npModel.slope * lastX;

  const horizons: ForecastHorizonEstimate[] = ([30, 60, 90] as const).map((h) => {
    const projNp = Math.round(npModel.intercept + npModel.slope * (lastX + h));
    const uncNp = Math.round(npModel.sigma * Math.sqrt(h / 30));
    const projAvg = Math.round(avgModel.intercept + avgModel.slope * (lastX + h));
    const uncAvg = Math.round(avgModel.sigma * Math.sqrt(h / 30));
    return {
      horizonDays: h,
      projectedNpW: projNp,
      lowNpW: Math.max(0, projNp - uncNp),
      highNpW: projNp + uncNp,
      projectedAvgW: projAvg,
      lowAvgW: Math.max(0, projAvg - uncAvg),
      highAvgW: projAvg + uncAvg,
    };
  });

  return {
    status: 'ready',
    observationCount: valid.length,
    periodDays,
    periodNote: `${new Date(t0).toLocaleDateString()} → ${new Date(tLast).toLocaleDateString()} (${periodDays}d)`,
    weeklySlopeNpPct: baseNp > 0 ? Number((((npModel.slope * 7) / baseNp) * 100).toFixed(2)) : 0,
    horizons,
    chart: {
      startDateMs: t0,
      lastDateMs: tLast,
      lastXDays: lastX,
      observations: valid.map((r) => ({
        dateMs: r.startedAtMs,
        xDays: (r.startedAtMs - t0) / 86_400_000,
        npW: Math.round(r.normalizedPowerW!),
        avgW: Math.round(r.avgPowerW!),
      })),
      trendStartNpW: Math.round(npModel.intercept),
      trendEndNpW: Math.round(baseNp),
    },
    unavailableReason: null,
    disclaimer,
  };
}

export function analyzeOpportunities(
  records: RideSummaryRecord[],
  sustainable: SustainablePowerDuration[],
  ptw: PowerToWeightSummary,
  direction: PerformanceDirectionResult,
  plateau: PlateauAnalysisResult
): PerformanceOpportunity[] {
  if (records.length === 0) return [];
  const ops: PerformanceOpportunity[] = [];

  const p5s = sustainable.find((s) => s.durationSec === 5)?.historicalBestW ?? null;
  const p10m = sustainable.find((s) => s.durationSec === 600)?.historicalBestW ?? null;
  const p30m = sustainable.find((s) => s.durationSec === 1800)?.historicalBestW ?? null;

  if (p5s !== null && (p10m === null || p30m === null)) {
    ops.push({
      id: 'missing_long_samples',
      title: 'Limited long-duration rolling power evidence',
      evidence: `Short peak recorded (${p5s}W 5s), while ${p10m === null ? '10m' : ''}${p10m === null && p30m === null ? ' & ' : ''}${p30m === null ? '30m' : ''} full windows are not yet recorded.`,
      limitation: 'Reflects missing/short sample windows only, not an inability to sustain power.',
    });
  }

  if (ptw.weightDrivenOnly) {
    ops.push({
      id: 'weight_driven_wkg',
      title: 'W/kg change driven by recorded weight variation',
      evidence: `W/kg changed by +${ptw.wkgDelta} W/kg while power changed by ${ptw.powerDeltaW}W and weight by ${ptw.weightDeltaKg} kg.`,
      limitation: 'Weight-driven W/kg shifts do not independently confirm higher power output.',
    });
  } else if (direction.status === 'IMPROVING' && ptw.weightDeltaKg !== null && Math.abs(ptw.weightDeltaKg) < 0.5) {
    ops.push({
      id: 'power_improving_stable_weight',
      title: 'Power indicators trending upward at stable weight',
      evidence: `${direction.explanation} Recorded weight delta: ${ptw.weightDeltaKg >= 0 ? '+' : ''}${ptw.weightDeltaKg} kg.`,
      limitation: 'Based solely on recorded HUD rides; external rides are excluded.',
    });
  }

  if (direction.conflictingIndicators) {
    ops.push({
      id: 'conflicting_indicators',
      title: 'Mixed performance indicator signals',
      evidence: direction.explanation,
      limitation: 'Route, pacing, and sample-count differences can cause indicators to diverge.',
    });
  }

  if (plateau.status === 'PLATEAU_DETECTED') {
    ops.push({
      id: 'plateau_observed',
      title: 'Broadly steady metrics over last 42 days',
      evidence: plateau.explanation,
      limitation: 'Steady values may reflect consistent pacing or route selection rather than a physiological limit.',
    });
  }

  return ops;
}

export function computeFitnessForecastAnalysis(
  records: RideSummaryRecord[],
  liveSnapshot?: RideMetricsSnapshot | null
): FitnessForecastAnalysis {
  const sustainablePower = analyzeSustainablePower(records, liveSnapshot);
  const powerToWeight = analyzePowerToWeight(records);
  const direction = analyzePerformanceDirection(records);
  const plateau = analyzePlateau(records);
  const forecast = analyzeForecast(records);
  const opportunities = analyzeOpportunities(records, sustainablePower, powerToWeight, direction, plateau);
  return { sustainablePower, powerToWeight, direction, plateau, forecast, opportunities };
}

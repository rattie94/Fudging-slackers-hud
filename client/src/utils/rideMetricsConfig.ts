export type RideMetricsSectionId =
  | 'power'
  | 'training_load'
  | 'efficiency'
  | 'effort'
  | 'draft'
  | 'live_trends'
  | 'lap_history'
  | 'ride_summary'
  | 'ride_history'
  | 'performance_insights'
  | 'training_progression'
  | 'fitness_forecast';

export type RideMetricKey =
  | 'power_current'
  | 'power_3s'
  | 'power_5s'
  | 'power_10s'
  | 'power_1m'
  | 'power_5m'
  | 'power_20m'
  | 'power_peaks'
  | 'power_wkg'
  | 'load_np'
  | 'load_if'
  | 'load_tss'
  | 'load_kj'
  | 'effort_lap_power'
  | 'effort_lap_time'
  | 'effort_lap_dist'
  | 'effort_zones'
  | 'effort_wprime'
  | 'draft_watts'
  | 'draft_status'
  | 'draft_kj';

export type RideMetricsLayoutMode = 'compact' | 'full';

export type LapHistoryColumnKey =
  | 'lap'
  | 'duration'
  | 'distance'
  | 'avgPower'
  | 'np'
  | 'if'
  | 'kj'
  | 'avgHr'
  | 'avgWkg';

export type LapHistorySortBy = 'lap' | 'duration' | 'avgPower' | 'np';

export interface LapHistorySettings {
  visibleColumns: Record<LapHistoryColumnKey, boolean>;
  sortBy: LapHistorySortBy;
  sortDir: 'asc' | 'desc';
  showCurrentLap: boolean;
  showCompletedLaps: boolean;
}

export type LiveTrendsWindowSec = 60 | 180 | 300 | 600;

export interface LiveTrendsSettings {
  showPowerSparkline: boolean;
  showWPrimeSparkline: boolean;
  showDraftSparkline: boolean;
  showZoneBar: boolean;
  windowSec: LiveTrendsWindowSec;
}

export interface EfficiencySettings {
  showEfficiencyFactor: boolean;
  showDecoupling: boolean;
}

export interface RideMetricsWindowSettings {
  layoutMode: RideMetricsLayoutMode;
  sectionOrder: RideMetricsSectionId[];
  visibleSections: Record<RideMetricsSectionId, boolean>;
  metricOrder: Record<RideMetricsSectionId, RideMetricKey[]>;
  visibleMetrics: Record<RideMetricKey, boolean>;
  peakDurationsSec: number[];
  showHeader: boolean;
  lapHistory: LapHistorySettings;
  liveTrends: LiveTrendsSettings;
  efficiency: EfficiencySettings;
}

export const LAP_HISTORY_COLUMN_LABELS: Record<LapHistoryColumnKey, string> = {
  lap: 'Lap',
  duration: 'Time',
  distance: 'Dist',
  avgPower: 'Avg W',
  np: 'NP',
  if: 'IF',
  kj: 'kJ',
  avgHr: 'HR',
  avgWkg: 'W/kg',
};

export const RIDE_METRICS_SECTION_LABELS: Record<RideMetricsSectionId, string> = {
  power: 'POWER',
  training_load: 'TRAINING LOAD',
  efficiency: 'EFFICIENCY',
  effort: 'EFFORT',
  draft: 'DRAFT',
  live_trends: 'LIVE TRENDS',
  lap_history: 'LAP HISTORY',
  ride_summary: 'RIDE SUMMARY',
  ride_history: 'HISTORY',
  performance_insights: 'PERFORMANCE INSIGHTS',
  training_progression: 'TRAINING PROGRESSION',
  fitness_forecast: 'FITNESS & PERFORMANCE',
};

export const RIDE_METRIC_LABELS: Record<RideMetricKey, string> = {
  power_current: 'Current Power',
  power_3s: '3s Avg',
  power_5s: '5s Avg',
  power_10s: '10s Avg',
  power_1m: '1m Avg',
  power_5m: '5m Avg',
  power_20m: '20m Avg',
  power_peaks: 'Peak Power',
  power_wkg: 'W/kg',
  load_np: 'Norm Power (NP)',
  load_if: 'Intensity Factor (IF)',
  load_tss: 'TSS',
  load_kj: 'Energy (kJ)',
  effort_lap_power: 'Lap Avg Power',
  effort_lap_time: 'Lap Duration',
  effort_lap_dist: 'Lap Distance',
  effort_zones: 'Power Zones (Z1–Z7)',
  effort_wprime: "W' Balance",
  draft_watts: 'Draft Savings (W)',
  draft_status: 'Draft Status & Trend',
  draft_kj: 'Draft Saved (kJ)',
};

export const DEFAULT_LAP_HISTORY_SETTINGS: LapHistorySettings = {
  visibleColumns: {
    lap: true,
    duration: true,
    distance: true,
    avgPower: true,
    np: true,
    if: true,
    kj: true,
    avgHr: true,
    avgWkg: true,
  },
  sortBy: 'lap',
  sortDir: 'asc',
  showCurrentLap: true,
  showCompletedLaps: true,
};

export const DEFAULT_LIVE_TRENDS_SETTINGS: LiveTrendsSettings = {
  showPowerSparkline: true,
  showWPrimeSparkline: true,
  showDraftSparkline: true,
  showZoneBar: true,
  windowSec: 180,
};

export const DEFAULT_EFFICIENCY_SETTINGS: EfficiencySettings = {
  showEfficiencyFactor: true,
  showDecoupling: true,
};

export const DEFAULT_RIDE_METRICS_SETTINGS: RideMetricsWindowSettings = {
  layoutMode: 'full',
  sectionOrder: [
    'power',
    'training_load',
    'efficiency',
    'live_trends',
    'effort',
    'draft',
    'lap_history',
    'ride_summary',
    'ride_history',
    'performance_insights',
    'training_progression',
    'fitness_forecast',
  ],
  visibleSections: {
    power: true,
    training_load: true,
    efficiency: true,
    live_trends: true,
    effort: true,
    draft: true,
    lap_history: true,
    ride_summary: true,
    ride_history: true,
    performance_insights: true,
    training_progression: true,
    fitness_forecast: true,
  },
  metricOrder: {
    power: [
      'power_current',
      'power_wkg',
      'power_3s',
      'power_5s',
      'power_10s',
      'power_1m',
      'power_5m',
      'power_20m',
      'power_peaks',
    ],
    training_load: ['load_np', 'load_if', 'load_tss', 'load_kj'],
    efficiency: [],
    live_trends: [],
    effort: ['effort_lap_power', 'effort_lap_time', 'effort_lap_dist', 'effort_wprime', 'effort_zones'],
    draft: ['draft_watts', 'draft_status', 'draft_kj'],
    lap_history: [],
    ride_summary: [],
    ride_history: [],
    performance_insights: [],
    training_progression: [],
    fitness_forecast: [],
  },
  visibleMetrics: {
    power_current: true,
    power_wkg: true,
    power_3s: true,
    power_5s: true,
    power_10s: true,
    power_1m: true,
    power_5m: true,
    power_20m: true,
    power_peaks: true,
    load_np: true,
    load_if: true,
    load_tss: true,
    load_kj: true,
    effort_lap_power: true,
    effort_lap_time: true,
    effort_lap_dist: true,
    effort_wprime: true,
    effort_zones: true,
    draft_watts: true,
    draft_status: true,
    draft_kj: true,
  },
  peakDurationsSec: [5, 15, 60, 300, 1200],
  showHeader: true,
  lapHistory: DEFAULT_LAP_HISTORY_SETTINGS,
  liveTrends: DEFAULT_LIVE_TRENDS_SETTINGS,
  efficiency: DEFAULT_EFFICIENCY_SETTINGS,
};

export function getRideMetricsStorageKey(instanceId = 'default'): string {
  const clean = instanceId.trim() || 'default';
  return clean === 'default' ? 'fs-ride-metrics-v1' : `fs-ride-metrics-v1:${clean}`;
}

export function sanitizeRideMetricsSettings(raw: unknown): RideMetricsWindowSettings {
  const def = DEFAULT_RIDE_METRICS_SETTINGS;
  if (!raw || typeof raw !== 'object') return def;
  const obj = raw as Partial<RideMetricsWindowSettings>;

  const validSections = new Set<RideMetricsSectionId>(def.sectionOrder);
  const sectionOrder: RideMetricsSectionId[] = [];
  if (Array.isArray(obj.sectionOrder)) {
    for (const s of obj.sectionOrder) {
      if (validSections.has(s) && !sectionOrder.includes(s)) sectionOrder.push(s);
    }
  }
  for (const s of def.sectionOrder) {
    if (!sectionOrder.includes(s)) sectionOrder.push(s);
  }

  const visibleSections = { ...def.visibleSections, ...(obj.visibleSections ?? {}) };
  const visibleMetrics = { ...def.visibleMetrics, ...(obj.visibleMetrics ?? {}) };
  const metricOrder = { ...def.metricOrder };
  for (const sec of def.sectionOrder) {
    const allowed = def.metricOrder[sec];
    const nextOrder: RideMetricKey[] = [];
    if (Array.isArray(obj.metricOrder?.[sec])) {
      for (const m of obj.metricOrder[sec]) {
        if (allowed.includes(m) && !nextOrder.includes(m)) nextOrder.push(m);
      }
    }
    for (const m of allowed) {
      if (!nextOrder.includes(m)) nextOrder.push(m);
    }
    metricOrder[sec] = nextOrder;
  }

  const peakDurationsSec = Array.isArray(obj.peakDurationsSec)
    ? obj.peakDurationsSec.filter((d) => typeof d === 'number' && Number.isFinite(d) && d >= 1 && d <= 3600)
    : def.peakDurationsSec;

  const lapHistory: LapHistorySettings = {
    visibleColumns: { ...DEFAULT_LAP_HISTORY_SETTINGS.visibleColumns, ...(obj.lapHistory?.visibleColumns ?? {}) },
    sortBy:
      obj.lapHistory?.sortBy === 'duration' ||
      obj.lapHistory?.sortBy === 'avgPower' ||
      obj.lapHistory?.sortBy === 'np'
        ? obj.lapHistory.sortBy
        : 'lap',
    sortDir: obj.lapHistory?.sortDir === 'desc' ? 'desc' : 'asc',
    showCurrentLap:
      typeof obj.lapHistory?.showCurrentLap === 'boolean' ? obj.lapHistory.showCurrentLap : true,
    showCompletedLaps:
      typeof obj.lapHistory?.showCompletedLaps === 'boolean' ? obj.lapHistory.showCompletedLaps : true,
  };

  const rawWin = obj.liveTrends?.windowSec;
  const liveTrends: LiveTrendsSettings = {
    showPowerSparkline:
      typeof obj.liveTrends?.showPowerSparkline === 'boolean' ? obj.liveTrends.showPowerSparkline : true,
    showWPrimeSparkline:
      typeof obj.liveTrends?.showWPrimeSparkline === 'boolean' ? obj.liveTrends.showWPrimeSparkline : true,
    showDraftSparkline:
      typeof obj.liveTrends?.showDraftSparkline === 'boolean' ? obj.liveTrends.showDraftSparkline : true,
    showZoneBar: typeof obj.liveTrends?.showZoneBar === 'boolean' ? obj.liveTrends.showZoneBar : true,
    windowSec: rawWin === 60 || rawWin === 180 || rawWin === 300 || rawWin === 600 ? rawWin : 180,
  };

  const efficiency: EfficiencySettings = {
    showEfficiencyFactor:
      typeof obj.efficiency?.showEfficiencyFactor === 'boolean'
        ? obj.efficiency.showEfficiencyFactor
        : true,
    showDecoupling:
      typeof obj.efficiency?.showDecoupling === 'boolean' ? obj.efficiency.showDecoupling : true,
  };

  return {
    layoutMode: obj.layoutMode === 'compact' ? 'compact' : 'full',
    sectionOrder,
    visibleSections,
    metricOrder,
    visibleMetrics,
    peakDurationsSec: peakDurationsSec.length > 0 ? peakDurationsSec : def.peakDurationsSec,
    showHeader: typeof obj.showHeader === 'boolean' ? obj.showHeader : def.showHeader,
    lapHistory,
    liveTrends,
    efficiency,
  };
}

export function loadRideMetricsSettings(instanceId = 'default'): RideMetricsWindowSettings {
  try {
    const raw = localStorage.getItem(getRideMetricsStorageKey(instanceId));
    if (!raw) return DEFAULT_RIDE_METRICS_SETTINGS;
    return sanitizeRideMetricsSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_RIDE_METRICS_SETTINGS;
  }
}

export function saveRideMetricsSettings(settings: RideMetricsWindowSettings, instanceId = 'default'): void {
  try {
    localStorage.setItem(getRideMetricsStorageKey(instanceId), JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export function moveItemInList<T>(list: T[], idx: number, dir: -1 | 1): T[] {
  const target = idx + dir;
  if (idx < 0 || target < 0 || target >= list.length) return list;
  const copy = [...list];
  const [item] = copy.splice(idx, 1);
  copy.splice(target, 0, item);
  return copy;
}

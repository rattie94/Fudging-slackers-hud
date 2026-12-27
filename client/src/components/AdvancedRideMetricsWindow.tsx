import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Download, Flag, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { apiFetch } from '../utils/apiClient';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudInfoTopBar, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { hexToRgba, useGlobalHudPrefs, usePanelTheme } from '../utils/panelTheme';
import {
  convertDistanceKm,
  distanceUnitLabel,
  formatDistanceKm,
  formatElevationM,
} from '../utils/units';
import { useWindowRefreshController } from '../utils/refreshManager';
import {
  DEFAULT_RIDE_METRICS_SETTINGS,
  LAP_HISTORY_COLUMN_LABELS,
  loadRideMetricsSettings,
  moveItemInList,
  RIDE_METRIC_LABELS,
  RIDE_METRICS_SECTION_LABELS,
  saveRideMetricsSettings,
  type LapHistoryColumnKey,
  type LapHistorySortBy,
  type LiveTrendsWindowSec,
  type RideMetricKey,
  type RideMetricsSectionId,
  type RideMetricsWindowSettings,
} from '../utils/rideMetricsConfig';
import {
  computeFitnessForecastAnalysis,
  type FitnessForecastSubTab,
} from '../utils/fitnessForecastEngine';
import {
  computeTrainingLoadProgression,
  type ProgressionRange,
  type ProgressionSubTab,
} from '../utils/trainingLoadEngine';
import {
  buildTrendSparklinePaths,
  computePerformanceTrends,
  computePersonalBests,
  findComparableRides,
  type InsightsSubTab,
  type TrendRange,
} from '../utils/rideInsightsEngine';
import {
  buildSegmentedSparklinePaths,
  compareRides,
  exportRideHistoryClientCsv,
  exportRideSummaryCsv,
  formatLapHistoryCsv,
  RideMetricsTracker,
  telemetryToRideMetricsSample,
  type MetricValue,
  type RideMetricsSnapshot,
  type RideSummaryRecord,
  type TrendPoint,
} from '../utils/rideMetricsEngine';

interface AdvancedRideMetricsWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

function getInstanceIdFromUrl(): string {
  try {
    const raw = new URLSearchParams(window.location.search).get('instance');
    return raw && /^[a-z0-9_-]{1,24}$/i.test(raw) ? raw : 'default';
  } catch {
    return 'default';
  }
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function formatMetricCell(
  metric: MetricValue<number>,
  unit = '',
  decimals = 0
): { text: string; muted: boolean } {
  if (metric.status === 'unavailable' || metric.value === null) {
    if (metric.status === 'warming_up') {
      return { text: `WARM ${metric.warmupPct ?? 0}%`, muted: true };
    }
    return { text: 'N/A', muted: true };
  }
  const formatted = decimals > 0 ? metric.value.toFixed(decimals) : String(Math.round(metric.value));
  return { text: `${formatted}${unit}`, muted: metric.status === 'stale' };
}

export const AdvancedRideMetricsWindow: React.FC<AdvancedRideMetricsWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onRefresh,
  onClose,
}) => {
  const instanceId = useMemo(() => getInstanceIdFromUrl(), []);
  const { prefs: globalPrefs } = useGlobalHudPrefs();
  const isImp = globalPrefs.units === 'imperial';
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<RideMetricsWindowSettings>(() =>
    loadRideMetricsSettings(instanceId)
  );
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme(
    instanceId === 'default' ? 'ridemetrics' : `ridemetrics:${instanceId}`,
    {
      bgColor: '#0e1015',
      bgOpacity: 92,
      borderColor: '#ff1f8e',
      accentColor: '#f97316',
      textColor: '#f4f4f5',
      showBorders: true,
      autoHideHeader: true,
    }
  );

  useEffect(() => {
    saveRideMetricsSettings(settings, instanceId);
  }, [settings, instanceId]);

  const trackerRef = useRef<RideMetricsTracker | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = new RideMetricsTracker();
  }

  const [snapshot, setSnapshot] = useState<RideMetricsSnapshot>(() =>
    trackerRef.current!.getSnapshot(Date.now(), settings.peakDurationsSec, settings.liveTrends.windowSec)
  );
  const [historyRecords, setHistoryRecords] = useState<RideSummaryRecord[]>([]);
  const [selectedSummary, setSelectedSummary] = useState<RideSummaryRecord | null>(null);
  const [historySortBy, setHistorySortBy] = useState<'date' | 'distance' | 'duration' | 'np' | 'tss'>('date');
  const [historySortDir, setHistorySortDir] = useState<'asc' | 'desc'>('desc');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<[string | null, string | null]>([null, null]);
  const [insightsTab, setInsightsTab] = useState<InsightsSubTab>('pbs');
  const [selectedPbKey, setSelectedPbKey] = useState<string | null>(null);
  const [trendRange, setTrendRange] = useState<TrendRange>('30d');
  const [comparableTargetId, setComparableTargetId] = useState<string | null>(null);
  const [selectedComparableId, setSelectedComparableId] = useState<string | null>(null);

  const personalBests = useMemo(() => computePersonalBests(historyRecords), [historyRecords]);
  const comparableTarget = useMemo(() => {
    if (comparableTargetId) {
      const found = historyRecords.find((r) => r.id === comparableTargetId);
      if (found) return found;
    }
    if (selectedSummary && historyRecords.some((r) => r.id === selectedSummary.id)) {
      return selectedSummary;
    }
    return historyRecords[0] ?? null;
  }, [comparableTargetId, selectedSummary, historyRecords]);
  const comparableResult = useMemo(
    () => findComparableRides(comparableTarget, historyRecords),
    [comparableTarget, historyRecords]
  );
  const performanceTrends = useMemo(
    () => computePerformanceTrends(historyRecords, trendRange),
    [historyRecords, trendRange]
  );
  const [progTab, setProgTab] = useState<ProgressionSubTab>('load');
  const [progRange, setProgRange] = useState<ProgressionRange>('30d');
  const trainingLoadSummary = useMemo(
    () => computeTrainingLoadProgression(historyRecords, progRange),
    [historyRecords, progRange]
  );
  const [fitnessTab, setFitnessTab] = useState<FitnessForecastSubTab>('sustainable');
  const fitnessForecast = useMemo(
    () => computeFitnessForecastAnalysis(historyRecords),
    [historyRecords]
  );
  const [retentionStatus, setRetentionStatus] = useState<{
    totalRides: number;
    retentionLimit: number | null;
    exceedsLimit: boolean;
    excessCount: number;
    candidatesForRemoval: Array<{ id: string; startedAtMs: number; routeName: string | null; activeDurationSec: number }>;
  } | null>(null);

  const loadHistory = async (
    sortBy = historySortBy,
    sortDir = historySortDir
  ) => {
    try {
      const res = await apiFetch(`/api/ride-history?sortBy=${sortBy}&sortDir=${sortDir}`);
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          summaries?: RideSummaryRecord[];
          retention?: typeof retentionStatus;
        };
        if (Array.isArray(data.summaries)) {
          setHistoryRecords(data.summaries);
        }
        if (data.retention) {
          setRetentionStatus(data.retention);
        }
      }
    } catch {
      // Offline/unauthenticated fallback: keep local state
    }
  };

  const updateRetentionLimit = async (limit: number | null) => {
    try {
      const res = await apiFetch('/api/ride-history/retention', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ retentionLimit: limit }),
      });
      if (res.ok) {
        const data = (await res.json()) as { retention?: typeof retentionStatus };
        if (data.retention) setRetentionStatus(data.retention);
      }
    } catch {
      // ignore
    }
  };

  const confirmPruneExcess = async () => {
    try {
      const res = await apiFetch('/api/ride-history/prune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      if (res.ok) {
        await loadHistory();
      }
    } catch {
      // ignore
    }
  };

  const persistCompletedSummary = async (summary: RideSummaryRecord) => {
    try {
      localStorage.setItem('fs-ride-summary-last-v1', JSON.stringify(summary));
      localStorage.setItem('fs-ride-summary-pending-v1', JSON.stringify(summary));
    } catch {
      // ignore storage errors
    }
    setSelectedSummary(summary);
    try {
      const res = await apiFetch('/api/ride-history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(summary),
      });
      if (res.ok) {
        try {
          localStorage.removeItem('fs-ride-summary-pending-v1');
        } catch {
          // ignore
        }
        await loadHistory();
      }
    } catch {
      // Will retry on next mount/reconnect from pending key
    }
  };

  useEffect(() => {
    try {
      const pendingRaw = localStorage.getItem('fs-ride-summary-pending-v1');
      if (pendingRaw) {
        const parsed = JSON.parse(pendingRaw) as RideSummaryRecord;
        void persistCompletedSummary(parsed);
      } else {
        const lastRaw = localStorage.getItem('fs-ride-summary-last-v1');
        if (lastRaw) {
          setSelectedSummary(JSON.parse(lastRaw) as RideSummaryRecord);
        }
      }
    } catch {
      // ignore corrupt draft
    }
    void loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadHistory(historySortBy, historySortDir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historySortBy, historySortDir]);

  useEffect(() => {
    const now = Date.now();
    const sample = telemetryToRideMetricsSample(telemetry);
    trackerRef.current!.ingest(sample, settings.peakDurationsSec);
    const pendingFromReset = trackerRef.current!.consumePendingCompletedSummary();
    if (pendingFromReset) {
      void persistCompletedSummary(pendingFromReset);
    }
    const autoDone = trackerRef.current!.checkAutoCompletion(now);
    if (autoDone) {
      void persistCompletedSummary(autoDone);
    }
    setSnapshot(
      trackerRef.current!.getSnapshot(now, settings.peakDurationsSec, settings.liveTrends.windowSec)
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [telemetry, settings.peakDurationsSec, settings.liveTrends.windowSec]);

  const telemetryTsMs =
    typeof telemetry.timestamp === 'number'
      ? telemetry.timestamp
      : telemetry.timestamp
        ? Date.parse(String(telemetry.timestamp)) || Date.now()
        : Date.now();

  const refreshCtrl = useWindowRefreshController({
    windowKey: `ridemetrics:${instanceId}`,
    dataType: 'telemetry',
    externalTimestampMs: telemetryTsMs,
    wsConnected: telemetry.connected,
    onRefresh: onRefresh ?? (async () => {}),
  });

  const showBar = barOpen || settingsOpen;
  const isCompact = settings.layoutMode === 'compact';

  const handleNewWindow = () => {
    const nextSuffix = `m${Date.now().toString(36).slice(-4)}`;
    if (isElectron && window.electronOverlay?.openPanel) {
      void window.electronOverlay.openPanel(`ridemetrics:${nextSuffix}` as never);
    } else {
      window.open(`${window.location.pathname}?panel=ridemetrics&instance=${nextSuffix}`, '_blank');
    }
  };

  const renderMetricTile = (key: RideMetricKey) => {
    if (!settings.visibleMetrics[key]) return null;

    if (key === 'power_peaks') {
      return (
        <div
          key={key}
          className="col-span-full flex flex-wrap items-center justify-between gap-1.5 rounded border border-white/10 bg-black/35 px-2 py-1"
        >
          <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-400">Peaks</span>
          <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[10px]">
            {snapshot.power.peaks.map((pk) => {
              const cell = formatMetricCell(pk.metric, 'W');
              return (
                <span key={pk.durationSec} className="inline-flex items-center gap-1">
                  <span className="text-zinc-500">{pk.label}</span>
                  <span className={cell.muted ? 'text-zinc-500' : 'font-bold text-[#ff1f8e]'}>
                    {cell.text}
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      );
    }

    if (key === 'effort_zones') {
      const zVal = snapshot.effort.zones;
      return (
        <div
          key={key}
          className="col-span-full rounded border border-white/10 bg-black/35 px-2 py-1.5"
        >
          <div className="mb-1 flex items-center justify-between text-[9px] uppercase tracking-wider text-zinc-400">
            <span className="font-bold">Power Zones</span>
            <span>{zVal.status === 'ready' ? 'FTP active' : 'FTP unavailable'}</span>
          </div>
          {zVal.value ? (
            <div className="grid grid-cols-7 gap-1 text-center font-mono-tabular text-[9px]">
              {zVal.value.map((b) => (
                <div key={b.zone} className="rounded bg-white/[0.04] px-1 py-0.5">
                  <div className="text-[8px] text-zinc-400">Z{b.zone}</div>
                  <div
                    className={`font-bold ${
                      b.zone >= 5
                        ? 'text-[#ff1f8e]'
                        : b.zone >= 3
                          ? 'text-[#f97316]'
                          : 'text-zinc-200'
                    }`}
                  >
                    {b.pct}%
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[10px] text-zinc-500">N/A (FTP required)</div>
          )}
        </div>
      );
    }

    let label = RIDE_METRIC_LABELS[key];
    let valText = 'N/A';
    let muted = true;
    let accent: 'pink' | 'orange' | 'white' = 'white';

    switch (key) {
      case 'power_current': {
        const c = formatMetricCell(snapshot.power.currentW, 'W');
        valText = c.text;
        muted = c.muted;
        accent = 'pink';
        break;
      }
      case 'power_wkg': {
        const c = formatMetricCell(snapshot.power.wkg, '', 2);
        valText = c.text;
        muted = c.muted;
        accent = 'orange';
        break;
      }
      case 'power_3s': {
        const c = formatMetricCell(snapshot.power.avg3sW, 'W');
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'power_5s': {
        const c = formatMetricCell(snapshot.power.avg5sW, 'W');
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'power_10s': {
        const c = formatMetricCell(snapshot.power.avg10sW, 'W');
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'power_1m': {
        const c = formatMetricCell(snapshot.power.avg1mW, 'W');
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'power_5m': {
        const c = formatMetricCell(snapshot.power.avg5mW, 'W');
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'power_20m': {
        const c = formatMetricCell(snapshot.power.avg20mW, 'W');
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'load_np': {
        label = 'NP';
        const c = formatMetricCell(snapshot.trainingLoad.normalizedPowerW, 'W');
        valText = c.text;
        muted = c.muted;
        accent = 'pink';
        break;
      }
      case 'load_if': {
        label = 'IF';
        const c = formatMetricCell(snapshot.trainingLoad.intensityFactor, '', 2);
        valText = c.text;
        muted = c.muted;
        accent = 'orange';
        break;
      }
      case 'load_tss': {
        label = 'TSS';
        const c = formatMetricCell(snapshot.trainingLoad.tss, '', 1);
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'load_kj': {
        label = 'Energy';
        const c = formatMetricCell(snapshot.trainingLoad.accumulatedKj, ' kJ', 1);
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'effort_lap_power': {
        label = `Lap ${snapshot.effort.lapNumber} Avg`;
        const c = formatMetricCell(snapshot.effort.lapAvgPowerW, 'W');
        valText = c.text;
        muted = c.muted;
        accent = 'orange';
        break;
      }
      case 'effort_lap_time': {
        label = 'Lap Time';
        const m = snapshot.effort.lapDurationSec;
        if (m.value !== null && m.status !== 'unavailable') {
          valText = formatDuration(m.value);
          muted = m.status === 'stale';
        }
        break;
      }
      case 'effort_lap_dist': {
        label = 'Lap Dist';
        const distMetric =
          isImp && snapshot.effort.lapDistanceKm.value !== null
            ? { ...snapshot.effort.lapDistanceKm, value: convertDistanceKm(snapshot.effort.lapDistanceKm.value, true) }
            : snapshot.effort.lapDistanceKm;
        const c = formatMetricCell(distMetric, ` ${distanceUnitLabel(isImp)}`, 2);
        valText = c.text;
        muted = c.muted;
        break;
      }
      case 'effort_wprime': {
        label = "W' Bal";
        const bal = snapshot.effort.wPrimeBalJ;
        const pct = snapshot.effort.wPrimePct;
        if (bal.value !== null && pct.value !== null) {
          valText = `${(bal.value / 1000).toFixed(1)}kJ (${pct.value}%)`;
          muted = bal.status === 'stale';
          accent = pct.value < 35 ? 'pink' : 'orange';
        }
        break;
      }
      case 'draft_watts': {
        label = 'Draft Saved';
        const c = formatMetricCell(snapshot.draft.savedWatts, 'W');
        valText = c.text;
        muted = c.muted;
        accent = 'pink';
        break;
      }
      case 'draft_status': {
        label = 'Draft Zone';
        if (snapshot.draft.zone !== null) {
          const zLabel =
            snapshot.draft.zone === 'sweet_spot'
              ? 'SWEET SPOT'
              : snapshot.draft.zone === 'partial'
                ? 'PARTIAL'
                : 'IN WIND';
          valText = `${zLabel} · ${snapshot.draft.trend.toUpperCase()}`;
          muted = false;
          accent = snapshot.draft.zone === 'sweet_spot' ? 'orange' : 'white';
        }
        break;
      }
      case 'draft_kj': {
        label = 'Draft kJ';
        const c = formatMetricCell(snapshot.draft.savedKj, ' kJ', 1);
        valText = c.text;
        muted = c.muted;
        break;
      }
    }

    const valColor = muted
      ? 'text-zinc-500'
      : accent === 'pink'
        ? 'text-[#ff1f8e]'
        : accent === 'orange'
          ? 'text-[#f97316]'
          : 'text-zinc-100';

    return (
      <div
        key={key}
        className={`flex items-baseline justify-between gap-1.5 rounded border border-white/[0.10] bg-black/50 ${
          isCompact ? 'px-1.5 py-0.5' : 'px-2 py-1'
        }`}
      >
        <span className="truncate text-[9px] font-semibold uppercase tracking-wide text-zinc-200">
          {label}
        </span>
        <span className={`font-mono-tabular font-bold ${isCompact ? 'text-[11px]' : 'text-xs'} ${valColor}`}>
          {valText}
        </span>
      </div>
    );
  };

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
        backgroundColor: hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}45` : 'rgba(255,255,255,0.08)',
      }}
      className={`group relative overflow-hidden rounded-lg border select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      <HudInfoTopBar
        title="Ride Metrics"
        info={snapshot.status === 'stale' ? 'STALE' : formatDuration(snapshot.activeDurationSec)}
        visible={!showBar && theme.showTopBar !== false}
        borderColor={theme.borderColor}
      />
      <HudWindowToolbar
        title={instanceId === 'default' ? 'Ride Metrics' : `Ride Metrics (${instanceId})`}
        subtitle={snapshot.status === 'stale' ? 'STALE' : `${formatDuration(snapshot.activeDurationSec)}`}
        visible={showBar}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
        onRefresh={onRefresh}
        refreshController={refreshCtrl}
        refreshDataType="telemetry"
        onClose={onClose}
        standaloneWindow={standaloneWindow}
        borderColor={theme.borderColor}
        accentColor={theme.accentColor}
      />

      {/* Quick Action Bar */}
      <div className="flex items-center justify-between gap-1.5 border-b border-white/[0.08] bg-black/30 px-2 py-1 text-[9px] no-drag">
        <div className="flex items-center gap-1.5">
          <span
            className={`rounded px-1.5 py-0.5 font-bold uppercase tracking-wider border ${
              snapshot.status === 'ready'
                ? 'border-[#ff1f8e]/45 bg-[#ff1f8e]/15 text-pink-200'
                : snapshot.status === 'warming_up'
                  ? 'border-[#f97316]/45 bg-[#f97316]/15 text-orange-200'
                  : 'border-white/15 bg-white/5 text-zinc-400'
            }`}
          >
            {snapshot.status.replace('_', ' ')}
          </span>
          <span className="text-zinc-400 font-mono-tabular">
            FTP {telemetry.watching?.ftp ? `${telemetry.watching.ftp}W` : 'N/A'} ·{' '}
            {telemetry.watching?.weightKg ? `${telemetry.watching.weightKg}kg` : 'Wt N/A'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              setSettings((s) => ({ ...s, layoutMode: s.layoutMode === 'compact' ? 'full' : 'compact' }))
            }
            className="cursor-pointer rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-zinc-300 hover:border-[#ff1f8e]/50 hover:text-white"
          >
            {isCompact ? 'Compact' : 'Full'}
          </button>
          <button
            type="button"
            onClick={() => {
              trackerRef.current?.startNewLap();
              setSnapshot(trackerRef.current!.getSnapshot(Date.now(), settings.peakDurationsSec, settings.liveTrends.windowSec));
            }}
            className="cursor-pointer inline-flex items-center gap-0.5 rounded border border-[#f97316]/40 bg-[#f97316]/15 px-1.5 py-0.5 font-semibold text-orange-200 hover:bg-[#f97316]/25"
            title="Start new lap"
          >
            <Flag className="h-2.5 w-2.5" />
            Lap
          </button>
          <button
            type="button"
            disabled={snapshot.activeDurationSec <= 0}
            onClick={() => {
              const summary = trackerRef.current?.finishRide(Date.now(), 'manual');
              if (summary) {
                void persistCompletedSummary(summary);
              }
            }}
            className="cursor-pointer inline-flex items-center gap-0.5 rounded border border-[#ff1f8e]/45 bg-[#ff1f8e]/15 px-1.5 py-0.5 font-semibold text-pink-200 hover:bg-[#ff1f8e]/25 disabled:opacity-40"
            title="Finish ride and save summary"
          >
            <Check className="h-2.5 w-2.5" />
            Finish
          </button>
          <button
            type="button"
            onClick={() => {
              trackerRef.current?.resetSession();
              setSnapshot(trackerRef.current!.getSnapshot(Date.now(), settings.peakDurationsSec));
            }}
            className="cursor-pointer rounded border border-white/10 bg-white/[0.04] p-0.5 text-zinc-300 hover:text-white"
            title="Reset session metrics"
          >
            <RotateCcw className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={handleNewWindow}
            className="cursor-pointer rounded border border-white/10 bg-white/[0.04] p-0.5 text-zinc-300 hover:text-white"
            title="Open independent Ride Metrics window"
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      {settingsOpen && (
        <div className="z-20 max-h-[260px] space-y-2 overflow-y-auto border-b border-[#ff1f8e]/35 bg-[#120616]/95 p-2 text-[10px] no-drag">
          <div className="flex items-center justify-between">
            <span className="font-bold uppercase text-[#f97316]">Sections (Order & Visibility)</span>
            <button
              type="button"
              onClick={() => setSettings(DEFAULT_RIDE_METRICS_SETTINGS)}
              className="cursor-pointer text-[9px] text-zinc-400 underline hover:text-white"
            >
              Reset Defaults
            </button>
          </div>
          <div className="space-y-1">
            {settings.sectionOrder.map((sec, idx) => (
              <div key={sec} className="rounded border border-white/10 bg-white/[0.03] p-1.5">
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-1.5 font-bold text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.visibleSections[sec]}
                      onChange={(e) =>
                        setSettings((c) => ({
                          ...c,
                          visibleSections: { ...c.visibleSections, [sec]: e.target.checked },
                        }))
                      }
                      className="accent-[#ff1f8e]"
                    />
                    {RIDE_METRICS_SECTION_LABELS[sec]}
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() =>
                        setSettings((c) => ({ ...c, sectionOrder: moveItemInList(c.sectionOrder, idx, -1) }))
                      }
                      className="cursor-pointer text-zinc-400 hover:text-white disabled:opacity-30"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === settings.sectionOrder.length - 1}
                      onClick={() =>
                        setSettings((c) => ({ ...c, sectionOrder: moveItemInList(c.sectionOrder, idx, 1) }))
                      }
                      className="cursor-pointer text-zinc-400 hover:text-white disabled:opacity-30"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {settings.metricOrder[sec].map((mKey, mIdx) => (
                    <div
                      key={mKey}
                      className="inline-flex items-center gap-1 rounded border border-white/10 bg-black/40 px-1.5 py-0.5 text-[9px]"
                    >
                      <input
                        type="checkbox"
                        checked={settings.visibleMetrics[mKey]}
                        onChange={(e) =>
                          setSettings((c) => ({
                            ...c,
                            visibleMetrics: { ...c.visibleMetrics, [mKey]: e.target.checked },
                          }))
                        }
                        className="accent-[#ff1f8e]"
                      />
                      <span className="text-zinc-200">{RIDE_METRIC_LABELS[mKey]}</span>
                      <button
                        type="button"
                        disabled={mIdx === 0}
                        onClick={() =>
                          setSettings((c) => ({
                            ...c,
                            metricOrder: { ...c.metricOrder, [sec]: moveItemInList(c.metricOrder[sec], mIdx, -1) },
                          }))
                        }
                        className="text-zinc-400 hover:text-white disabled:opacity-25"
                      >
                        ‹
                      </button>
                      <button
                        type="button"
                        disabled={mIdx === settings.metricOrder[sec].length - 1}
                        onClick={() =>
                          setSettings((c) => ({
                            ...c,
                            metricOrder: { ...c.metricOrder, [sec]: moveItemInList(c.metricOrder[sec], mIdx, 1) },
                          }))
                        }
                        className="text-zinc-400 hover:text-white disabled:opacity-25"
                      >
                        ›
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {/* Live Trends Settings */}
          <div className="rounded border border-white/10 bg-white/[0.03] p-1.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase text-[#f97316]">Live Trends Options</span>
              <select
                value={settings.liveTrends.windowSec}
                onChange={(e) =>
                  setSettings((c) => ({
                    ...c,
                    liveTrends: { ...c.liveTrends, windowSec: Number(e.target.value) as LiveTrendsWindowSec },
                  }))
                }
                className="rounded border border-white/15 bg-black/50 px-1 py-0.5 text-[9px] text-zinc-200"
              >
                <option value={60}>Window: 1m</option>
                <option value={180}>Window: 3m</option>
                <option value={300}>Window: 5m</option>
                <option value={600}>Window: 10m</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-2 text-[9px]">
              {(
                [
                  ['showPowerSparkline', 'Power'],
                  ['showWPrimeSparkline', "W' Bal"],
                  ['showDraftSparkline', 'Draft (Est)'],
                  ['showZoneBar', 'Z1-Z7 Bar'],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="inline-flex items-center gap-1 text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.liveTrends[k]}
                    onChange={(e) =>
                      setSettings((c) => ({
                        ...c,
                        liveTrends: { ...c.liveTrends, [k]: e.target.checked },
                      }))
                    }
                    className="accent-[#ff1f8e]"
                  />
                  {lbl}
                </label>
              ))}
            </div>
          </div>

          {/* Efficiency Options */}
          <div className="rounded border border-white/10 bg-white/[0.03] p-1.5 space-y-1">
            <span className="font-bold uppercase text-[#f97316]">Efficiency Options</span>
            <div className="flex flex-wrap gap-2 text-[9px]">
              <label className="inline-flex items-center gap-1 text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.efficiency.showEfficiencyFactor}
                  onChange={(e) =>
                    setSettings((c) => ({
                      ...c,
                      efficiency: { ...c.efficiency, showEfficiencyFactor: e.target.checked },
                    }))
                  }
                  className="accent-[#ff1f8e]"
                />
                Efficiency Factor (EF)
              </label>
              <label className="inline-flex items-center gap-1 text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.efficiency.showDecoupling}
                  onChange={(e) =>
                    setSettings((c) => ({
                      ...c,
                      efficiency: { ...c.efficiency, showDecoupling: e.target.checked },
                    }))
                  }
                  className="accent-[#ff1f8e]"
                />
                Aerobic Decoupling (Pa:Hr)
              </label>
            </div>
          </div>

          {/* Lap History Table Settings */}
          <div className="rounded border border-white/10 bg-white/[0.03] p-1.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="font-bold uppercase text-[#f97316]">Lap History Options</span>
              <div className="flex items-center gap-1.5">
                <select
                  value={settings.lapHistory.sortBy}
                  onChange={(e) =>
                    setSettings((c) => ({
                      ...c,
                      lapHistory: { ...c.lapHistory, sortBy: e.target.value as LapHistorySortBy },
                    }))
                  }
                  className="rounded border border-white/15 bg-black/50 px-1 py-0.5 text-[9px] text-zinc-200"
                >
                  <option value="lap">Sort: Lap</option>
                  <option value="duration">Sort: Time</option>
                  <option value="avgPower">Sort: Avg W</option>
                  <option value="np">Sort: NP</option>
                </select>
                <button
                  type="button"
                  onClick={() =>
                    setSettings((c) => ({
                      ...c,
                      lapHistory: {
                        ...c.lapHistory,
                        sortDir: c.lapHistory.sortDir === 'asc' ? 'desc' : 'asc',
                      },
                    }))
                  }
                  className="rounded border border-white/15 bg-black/50 px-1.5 py-0.5 text-[9px] text-zinc-200"
                >
                  {settings.lapHistory.sortDir.toUpperCase()}
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex items-center gap-1 text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.lapHistory.showCurrentLap}
                  onChange={(e) =>
                    setSettings((c) => ({
                      ...c,
                      lapHistory: { ...c.lapHistory, showCurrentLap: e.target.checked },
                    }))
                  }
                  className="accent-[#ff1f8e]"
                />
                Show Current Lap
              </label>
              <label className="inline-flex items-center gap-1 text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.lapHistory.showCompletedLaps}
                  onChange={(e) =>
                    setSettings((c) => ({
                      ...c,
                      lapHistory: { ...c.lapHistory, showCompletedLaps: e.target.checked },
                    }))
                  }
                  className="accent-[#ff1f8e]"
                />
                Show Completed Laps
              </label>
            </div>
            <div className="flex flex-wrap gap-1">
              {(Object.keys(LAP_HISTORY_COLUMN_LABELS) as LapHistoryColumnKey[]).map((col) => (
                <label
                  key={col}
                  className="inline-flex items-center gap-1 rounded border border-white/10 bg-black/40 px-1.5 py-0.5 text-[9px] text-zinc-200 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={settings.lapHistory.visibleColumns[col]}
                    onChange={(e) =>
                      setSettings((c) => ({
                        ...c,
                        lapHistory: {
                          ...c.lapHistory,
                          visibleColumns: { ...c.lapHistory.visibleColumns, [col]: e.target.checked },
                        },
                      }))
                    }
                    className="accent-[#ff1f8e]"
                  />
                  {LAP_HISTORY_COLUMN_LABELS[col]}
                </label>
              ))}
            </div>
          </div>
          <PanelAppearanceBar theme={theme} onChange={updateTheme} onReset={resetTheme} />
        </div>
      )}

      {/* Main Configurable Sections */}
      <div className={`flex-1 overflow-y-auto ${isCompact ? 'space-y-1.5 p-1.5' : 'space-y-2 p-2'}`}>
        {settings.sectionOrder.map((sec: RideMetricsSectionId) => {
          if (!settings.visibleSections[sec]) return null;
          if (sec === 'efficiency') {
            const effCfg = settings.efficiency;
            if (!effCfg.showEfficiencyFactor && !effCfg.showDecoupling) return null;
            const ef = snapshot.efficiency;
            const efFormatted = formatMetricCell(ef.efficiencyFactor, ' W/bpm', 2);
            const dec = ef.decouplingPct;
            const decFormatted =
              dec.status === 'ready' || dec.status === 'stale'
                ? dec.value !== null
                  ? {
                      text: `${dec.value > 0 ? '+' : ''}${dec.value.toFixed(1)}%${dec.status === 'stale' ? ' · STALE' : ''}`,
                      muted: dec.status === 'stale',
                    }
                  : { text: 'N/A', muted: true }
                : formatMetricCell(dec, '%', 1);
            const qualityClass =
              ef.steadyStateQuality === 'GOOD'
                ? 'border-[#ff1f8e]/45 bg-[#ff1f8e]/15 text-pink-200'
                : ef.steadyStateQuality === 'VARIABLE'
                  ? 'border-[#f97316]/50 bg-[#f97316]/20 text-orange-200'
                  : 'border-white/15 bg-white/5 text-zinc-400';

            return (
              <section key={sec} className="space-y-1">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                    {RIDE_METRICS_SECTION_LABELS[sec]}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono-tabular text-[8.5px] text-zinc-400">
                      {formatDuration(ef.decouplingDurationSec)}
                      {ef.pairedCoveragePct !== null ? ` · ${ef.pairedCoveragePct}% paired` : ''}
                    </span>
                    <span className={`rounded border px-1.5 py-0.5 text-[7.5px] font-bold uppercase ${qualityClass}`}>
                      {ef.steadyStateQuality}
                    </span>
                  </div>
                </div>
                <div
                  className={`grid gap-1 ${
                    effCfg.showEfficiencyFactor && effCfg.showDecoupling ? 'grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {effCfg.showEfficiencyFactor && (
                    <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[8.5px] font-bold uppercase tracking-wider text-zinc-400">
                          EFFICIENCY (EF)
                        </span>
                        <span className="font-mono-tabular text-[8px] text-zinc-500">
                          {formatDuration(ef.efEligibleDurationSec)}
                        </span>
                      </div>
                      <div
                        className={`mt-0.5 font-mono-tabular text-[12px] font-extrabold ${
                          efFormatted.muted ? 'text-zinc-400' : 'text-[#ff1f8e]'
                        }`}
                      >
                        {efFormatted.text}
                      </div>
                    </div>
                  )}
                  {effCfg.showDecoupling && (
                    <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[8.5px] font-bold uppercase tracking-wider text-zinc-400">
                          DECOUPLING (PA:HR)
                        </span>
                        {ef.powerCvPct !== null && (
                          <span className="font-mono-tabular text-[8px] text-zinc-500">
                            CV {ef.powerCvPct.toFixed(0)}%
                          </span>
                        )}
                      </div>
                      <div
                        className={`mt-0.5 font-mono-tabular text-[12px] font-extrabold ${
                          decFormatted.muted ? 'text-zinc-400' : 'text-[#f97316]'
                        }`}
                      >
                        {decFormatted.text}
                      </div>
                    </div>
                  )}
                </div>
                {effCfg.showDecoupling && (
                  <div className="flex items-center justify-between rounded border border-white/[0.06] bg-black/25 px-2 py-1 text-[8.5px] text-zinc-400">
                    {ef.firstHalfEfficiency !== null && ef.secondHalfEfficiency !== null ? (
                      <>
                        <span className="font-mono-tabular">
                          H1 <strong className="text-zinc-200">{ef.firstHalfEfficiency.toFixed(2)}</strong> → H2{' '}
                          <strong className="text-zinc-200">{ef.secondHalfEfficiency.toFixed(2)}</strong> W/bpm
                        </span>
                        {ef.steadyStateQuality === 'VARIABLE' ? (
                          <span className="text-[#f97316] font-semibold">Variable effort</span>
                        ) : (
                          <span className="text-zinc-400">Steady effort</span>
                        )}
                      </>
                    ) : (
                      <span className="text-zinc-500">
                        {ef.unavailableReason ?? 'Waiting for eligible paired power & HR'}
                      </span>
                    )}
                  </div>
                )}
              </section>
            );
          }
          if (sec === 'live_trends') {
            const lt = settings.liveTrends;
            const tr = snapshot.liveTrends;
            const winLabel = `${Math.round(tr.windowSec / 60)}m`;
            const sparkH = isCompact ? 28 : 38;
            const sparkW = 220;
            const renderSparkCard = (
              id: string,
              title: string,
              valueLabel: string,
              status: string,
              points: TrendPoint[],
              strokeColor: string,
              minVal?: number,
              maxVal?: number
            ) => {
              const paths = buildSegmentedSparklinePaths(points, sparkW, sparkH, minVal, maxVal);
              const isStaleStatus = status === 'stale';
              const isUnavail = status === 'unavailable';
              return (
                <div
                  key={id}
                  className="rounded border border-white/[0.08] bg-black/35 px-2 py-1"
                >
                  <div className="flex items-center justify-between text-[8.5px] mb-0.5">
                    <span className="font-bold uppercase tracking-wider text-zinc-400">
                      {title} <span className="text-zinc-500">({winLabel})</span>
                    </span>
                    <span
                      className={`font-mono-tabular font-bold ${
                        isUnavail
                          ? 'text-zinc-500'
                          : isStaleStatus
                            ? 'text-zinc-400'
                            : strokeColor === '#ff1f8e'
                              ? 'text-[#ff1f8e]'
                              : 'text-[#f97316]'
                      }`}
                    >
                      {isUnavail ? 'UNAVAILABLE' : isStaleStatus ? `${valueLabel} · STALE` : valueLabel}
                    </span>
                  </div>
                  {paths.length > 0 ? (
                    <svg
                      viewBox={`0 0 ${sparkW} ${sparkH}`}
                      className="w-full overflow-visible"
                      style={{ height: `${sparkH}px` }}
                      preserveAspectRatio="none"
                    >
                      {paths.map((d, idx) => (
                        <path
                          key={idx}
                          d={d}
                          fill="none"
                          stroke={isStaleStatus ? '#71717a' : strokeColor}
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ))}
                    </svg>
                  ) : (
                    <div
                      className="flex items-center justify-center text-[8.5px] text-zinc-500"
                      style={{ height: `${sparkH}px` }}
                    >
                      {isUnavail ? 'No source data' : 'Collecting samples...'}
                    </div>
                  )}
                </div>
              );
            };

            const zoneBarColors = ['#52525b', '#71717a', '#a1a1aa', '#fb923c', '#f97316', '#ec4899', '#ff1f8e'];
            const zonesVal = snapshot.effort.zones;

            return (
              <section key={sec} className="space-y-1">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                    {RIDE_METRICS_SECTION_LABELS[sec]}
                  </span>
                  <div className="h-px flex-1 ml-2 bg-white/10" />
                </div>
                <div className={`grid gap-1 ${isCompact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-3'}`}>
                  {lt.showPowerSparkline &&
                    renderSparkCard(
                      'power',
                      'Power',
                      tr.power.currentW !== null ? `${tr.power.currentW}W` : 'N/A',
                      tr.power.status,
                      tr.power.points,
                      '#ff1f8e',
                      0
                    )}
                  {lt.showWPrimeSparkline &&
                    renderSparkCard(
                      'wprime',
                      "W' Bal",
                      tr.wPrime.currentKj !== null && tr.wPrime.currentPct !== null
                        ? `${tr.wPrime.currentKj.toFixed(1)}kJ (${tr.wPrime.currentPct.toFixed(0)}%)`
                        : 'N/A',
                      tr.wPrime.status,
                      tr.wPrime.points,
                      '#f97316',
                      0,
                      100
                    )}
                  {lt.showDraftSparkline &&
                    renderSparkCard(
                      'draft',
                      'Draft Est',
                      tr.draft.currentWatts !== null
                        ? `${tr.draft.currentWatts}W${tr.draft.zone ? ` · ${tr.draft.zone.replace('_', ' ').toUpperCase()}` : ''}`
                        : 'N/A',
                      tr.draft.status,
                      tr.draft.points,
                      '#ff1f8e',
                      0
                    )}
                </div>
                {lt.showZoneBar && (
                  <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1.5">
                    <div className="mb-1 flex items-center justify-between text-[8.5px] uppercase tracking-wider text-zinc-400">
                      <span className="font-bold">Z1–Z7 Time in Zone</span>
                      <span>
                        {zonesVal.status === 'ready'
                          ? `${formatDuration(snapshot.activeDurationSec)} active`
                          : zonesVal.status === 'stale'
                            ? 'STALE'
                            : 'FTP UNAVAILABLE'}
                      </span>
                    </div>
                    {zonesVal.value ? (
                      <>
                        <div className="flex h-2.5 w-full overflow-hidden rounded bg-white/[0.06]">
                          {zonesVal.value.map((b, i) =>
                            b.pct > 0 ? (
                              <div
                                key={b.zone}
                                style={{ width: `${b.pct}%`, backgroundColor: zoneBarColors[i] }}
                                title={`Z${b.zone}: ${formatDuration(b.seconds)} (${b.pct}%)`}
                              />
                            ) : null
                          )}
                        </div>
                        <div className="mt-1 grid grid-cols-7 gap-0.5 text-center font-mono-tabular text-[8px]">
                          {zonesVal.value.map((b, i) => (
                            <div key={b.zone} className="truncate">
                              <span className="font-bold" style={{ color: zoneBarColors[i] }}>
                                Z{b.zone}
                              </span>{' '}
                              <span className="text-zinc-300">{b.pct}%</span>
                              {!isCompact && <div className="text-[7.5px] text-zinc-500">{formatDuration(b.seconds)}</div>}
                            </div>
                          ))}
                        </div>
                      </>
                    ) : (
                      <div className="text-[9px] text-zinc-500">N/A (valid FTP required)</div>
                    )}
                  </div>
                )}
              </section>
            );
          }

          if (sec === 'lap_history') {
            const lh = settings.lapHistory;
            const cols = (Object.keys(LAP_HISTORY_COLUMN_LABELS) as LapHistoryColumnKey[]).filter(
              (c) => lh.visibleColumns[c]
            );
            const sortedLaps = [...snapshot.lapHistory.completedLaps].sort((a, b) => {
              const mul = lh.sortDir === 'desc' ? -1 : 1;
              if (lh.sortBy === 'duration') return (a.durationSec - b.durationSec) * mul;
              if (lh.sortBy === 'avgPower') return ((a.avgPowerW ?? 0) - (b.avgPowerW ?? 0)) * mul;
              if (lh.sortBy === 'np') {
                return ((a.normalizedPowerW.value ?? 0) - (b.normalizedPowerW.value ?? 0)) * mul;
              }
              return (a.lapNumber - b.lapNumber) * mul;
            });
            const cmp = snapshot.lapHistory.comparisons;
            const handleExportCsv = () => {
              const csv = formatLapHistoryCsv(sortedLaps);
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `fshud-laps-${new Date().toISOString().slice(0, 10)}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            };
            return (
              <section key={sec} className="space-y-1">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                    {RIDE_METRICS_SECTION_LABELS[sec]}
                  </span>
                  <div className="h-px flex-1 mx-2 bg-white/10" />
                  <div className="flex items-center gap-1 no-drag">
                    {sortedLaps.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={handleExportCsv}
                          className="cursor-pointer inline-flex items-center gap-0.5 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[8.5px] text-zinc-300 hover:text-white"
                          title="Export lap history CSV"
                        >
                          <Download className="h-2.5 w-2.5" />
                          CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            trackerRef.current?.clearLapHistory();
                            setSnapshot(trackerRef.current!.getSnapshot(Date.now(), settings.peakDurationsSec));
                          }}
                          className="cursor-pointer inline-flex items-center gap-0.5 rounded border border-white/10 bg-white/[0.04] px-1 py-0.5 text-[8.5px] text-zinc-300 hover:text-white"
                          title="Clear completed laps"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {lh.showCurrentLap && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#ff1f8e]/35 bg-[#ff1f8e]/10 px-2 py-1 text-[10px]">
                    <span className="font-bold text-[#ff1f8e]">LAP {snapshot.effort.lapNumber} (LIVE)</span>
                    <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-zinc-100">
                      <span>
                        {snapshot.effort.lapDurationSec.value !== null
                          ? formatDuration(snapshot.effort.lapDurationSec.value)
                          : '0:00'}
                      </span>
                      <span>
                        {snapshot.effort.lapDistanceKm.value !== null
                          ? formatDistanceKm(snapshot.effort.lapDistanceKm.value, isImp, 2, true)
                          : 'N/A'}
                      </span>
                      <span className="font-bold text-[#f97316]">
                        {snapshot.effort.lapAvgPowerW.value !== null
                          ? `${snapshot.effort.lapAvgPowerW.value}W`
                          : 'N/A'}
                      </span>
                      <span className="text-zinc-300">
                        {snapshot.effort.lapAvgHrBpm.value !== null
                          ? `${snapshot.effort.lapAvgHrBpm.value}bpm`
                          : 'HR N/A'}
                      </span>
                      <span>
                        {snapshot.effort.lapKj.value !== null ? `${snapshot.effort.lapKj.value}kJ` : '0.0kJ'}
                      </span>
                    </div>
                  </div>
                )}

                {lh.showCompletedLaps && (
                  <div className="overflow-x-auto rounded border border-white/10 bg-black/35">
                    {sortedLaps.length === 0 ? (
                      <div className="px-2 py-1.5 text-[9.5px] text-zinc-500">
                        No completed laps yet. Press Lap or cross a route lap boundary.
                      </div>
                    ) : (
                      <table className="w-full border-collapse text-left font-mono-tabular text-[9.5px]">
                        <thead>
                          <tr className="border-b border-white/10 text-[8px] uppercase text-zinc-400">
                            {cols.map((c) => (
                              <th key={c} className={`px-1.5 py-1 ${c === 'lap' ? 'text-left' : 'text-right'}`}>
                                {LAP_HISTORY_COLUMN_LABELS[c]}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {sortedLaps.map((lap) => {
                            const isBestW = cmp.bestAvgPowerLap === lap.lapNumber;
                            const isBestNp = cmp.bestNpLap === lap.lapNumber;
                            const isPeakHr = cmp.highestAvgHrLap === lap.lapNumber;
                            const isFastest = cmp.fastestLap === lap.lapNumber;
                            return (
                              <tr
                                key={lap.lapNumber}
                                className="border-b border-white/[0.05] last:border-b-0 hover:bg-white/[0.03]"
                              >
                                {cols.map((c) => {
                                  if (c === 'lap') {
                                    return (
                                      <td key={c} className="px-1.5 py-1 font-bold text-zinc-100 whitespace-nowrap">
                                        L{lap.lapNumber}
                                        {isBestW && (
                                          <span className="ml-1 rounded bg-[#ff1f8e]/25 px-1 text-[7.5px] text-pink-200">
                                            W
                                          </span>
                                        )}
                                        {isBestNp && !isBestW && (
                                          <span className="ml-1 rounded bg-[#ff1f8e]/20 px-1 text-[7.5px] text-pink-200">
                                            NP
                                          </span>
                                        )}
                                        {isFastest && (
                                          <span className="ml-1 rounded bg-[#f97316]/25 px-1 text-[7.5px] text-orange-200">
                                            FAST
                                          </span>
                                        )}
                                      </td>
                                    );
                                  }
                                  if (c === 'duration') {
                                    return (
                                      <td key={c} className="px-1.5 py-1 text-right text-zinc-200 whitespace-nowrap">
                                        {formatDuration(lap.durationSec)}
                                        {!isCompact && lap.deltaDurationSec !== null && lap.deltaDurationSec !== 0 && (
                                          <span className="ml-1 text-[8px] text-zinc-400">
                                            {lap.deltaDurationSec > 0 ? `+${lap.deltaDurationSec}s` : `${lap.deltaDurationSec}s`}
                                          </span>
                                        )}
                                      </td>
                                    );
                                  }
                                  if (c === 'distance') {
                                    return (
                                      <td key={c} className="px-1.5 py-1 text-right text-zinc-300">
                                        {lap.distanceKm !== null ? convertDistanceKm(lap.distanceKm, isImp).toFixed(2) : 'N/A'}
                                      </td>
                                    );
                                  }
                                  if (c === 'avgPower') {
                                    return (
                                      <td
                                        key={c}
                                        className={`px-1.5 py-1 text-right font-bold whitespace-nowrap ${
                                          isBestW ? 'text-[#ff1f8e]' : 'text-[#f97316]'
                                        }`}
                                      >
                                        {lap.avgPowerW !== null ? `${lap.avgPowerW}` : 'N/A'}
                                        {!isCompact && lap.deltaPowerW !== null && lap.deltaPowerW !== 0 && (
                                          <span className="ml-1 text-[8px] font-normal text-zinc-400">
                                            {lap.deltaPowerW > 0 ? `+${lap.deltaPowerW}` : lap.deltaPowerW}
                                          </span>
                                        )}
                                      </td>
                                    );
                                  }
                                  if (c === 'np') {
                                    return (
                                      <td
                                        key={c}
                                        className={`px-1.5 py-1 text-right ${
                                          isBestNp ? 'font-bold text-[#ff1f8e]' : 'text-zinc-200'
                                        }`}
                                      >
                                        {lap.normalizedPowerW.value !== null
                                          ? `${lap.normalizedPowerW.value}`
                                          : lap.normalizedPowerW.status === 'warming_up'
                                            ? 'WARM'
                                            : 'N/A'}
                                      </td>
                                    );
                                  }
                                  if (c === 'if') {
                                    return (
                                      <td key={c} className="px-1.5 py-1 text-right text-zinc-300">
                                        {lap.intensityFactor.value !== null ? lap.intensityFactor.value.toFixed(2) : 'N/A'}
                                      </td>
                                    );
                                  }
                                  if (c === 'kj') {
                                    return (
                                      <td key={c} className="px-1.5 py-1 text-right text-zinc-300">
                                        {lap.kj.toFixed(1)}
                                      </td>
                                    );
                                  }
                                  if (c === 'avgHr') {
                                    return (
                                      <td
                                        key={c}
                                        className={`px-1.5 py-1 text-right ${
                                          isPeakHr ? 'font-bold text-[#f97316]' : 'text-zinc-300'
                                        }`}
                                      >
                                        {lap.avgHrBpm !== null ? `${lap.avgHrBpm}` : 'N/A'}
                                      </td>
                                    );
                                  }
                                  return (
                                    <td key={c} className="px-1.5 py-1 text-right text-zinc-300">
                                      {lap.avgWkg !== null ? lap.avgWkg.toFixed(2) : 'N/A'}
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </section>
            );
          }

          if (sec === 'ride_summary') {
            const summary = selectedSummary;
            const downloadSummaryCsv = () => {
              if (!summary) return;
              const csv = exportRideSummaryCsv(summary);
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `${summary.id}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            };
            const fmtOpt = (val: number | null | undefined, suffix = '', dec = 0) =>
              val === null || val === undefined
                ? 'N/A'
                : `${dec > 0 ? val.toFixed(dec) : Math.round(val)}${suffix}`;

            return (
              <section key={sec} className="space-y-1">
                <div className="flex items-center justify-between px-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                      {RIDE_METRICS_SECTION_LABELS[sec]}
                    </span>
                    {summary && (
                      <span className="rounded border border-[#ff1f8e]/40 bg-[#ff1f8e]/15 px-1 py-0.5 text-[7.5px] font-bold uppercase text-pink-200">
                        {summary.completionReason === 'manual' ? 'SAVED SUMMARY' : 'COMPLETED'}
                      </span>
                    )}
                  </div>
                  {summary && (
                    <button
                      type="button"
                      onClick={downloadSummaryCsv}
                      className="cursor-pointer inline-flex items-center gap-0.5 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[8.5px] text-zinc-300 hover:text-white"
                      title="Export Ride Summary CSV"
                    >
                      <Download className="h-2.5 w-2.5" />
                      CSV
                    </button>
                  )}
                </div>
                {!summary ? (
                  <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9.5px] text-zinc-500">
                    No completed ride summary yet. Press Finish when done or open a ride from History.
                  </div>
                ) : (
                  <div className="rounded border border-white/10 bg-black/35 p-1.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[9px] text-zinc-300">
                      <span className="truncate font-semibold text-zinc-100">
                        {summary.routeName ?? 'Free Ride'}
                        {summary.worldName ? ` · ${summary.worldName}` : ''}
                      </span>
                      <span className="font-mono-tabular text-[8.5px] text-zinc-400">
                        {new Date(summary.startedAtMs).toLocaleDateString()}
                      </span>
                    </div>
                    <div className={`grid gap-1 ${isCompact ? 'grid-cols-2' : 'grid-cols-3'} font-mono-tabular text-[9.5px]`}>
                      <div className="rounded bg-white/[0.03] px-1.5 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Duration</div>
                        <div className="font-bold text-zinc-100">{formatDuration(summary.activeDurationSec)}</div>
                      </div>
                      <div className="rounded bg-white/[0.03] px-1.5 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Distance / Elev</div>
                        <div className="font-bold text-zinc-100">
                          {summary.distanceKm !== null ? formatDistanceKm(summary.distanceKm, isImp, 2) : 'N/A'} ·{' '}
                          {summary.elevationGainM !== null ? formatElevationM(summary.elevationGainM, isImp) : 'N/A'}
                        </div>
                      </div>
                      <div className="rounded bg-white/[0.03] px-1.5 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Avg / NP</div>
                        <div className="font-bold text-[#ff1f8e]">
                          {fmtOpt(summary.avgPowerW, 'W')} / {fmtOpt(summary.normalizedPowerW, 'W')}
                        </div>
                      </div>
                      <div className="rounded bg-white/[0.03] px-1.5 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">IF / TSS / kJ</div>
                        <div className="font-bold text-[#f97316]">
                          {fmtOpt(summary.intensityFactor, '', 2)} · {fmtOpt(summary.tss)} · {fmtOpt(summary.totalKj, 'kJ', 1)}
                        </div>
                      </div>
                      <div className="rounded bg-white/[0.03] px-1.5 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Avg / Max HR</div>
                        <div className="font-bold text-zinc-100">
                          {fmtOpt(summary.avgHrBpm)} / {fmtOpt(summary.maxHrBpm, ' bpm')}
                        </div>
                      </div>
                      <div className="rounded bg-white/[0.03] px-1.5 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">W/kg · EF · Pa:Hr</div>
                        <div className="font-bold text-zinc-100">
                          {fmtOpt(summary.avgWkg, '', 2)} · {fmtOpt(summary.efficiencyFactor, '', 2)} ·{' '}
                          {fmtOpt(summary.decouplingPct, '%', 1)}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[8.5px] font-mono-tabular text-zinc-400">
                      <span>
                        Peaks: 5s {fmtOpt(summary.peak5sW, 'W')} · 15s {fmtOpt(summary.peak15sW, 'W')} · 1m{' '}
                        {fmtOpt(summary.peak1mW, 'W')} · 5m {fmtOpt(summary.peak5mW, 'W')} · 20m{' '}
                        {fmtOpt(summary.peak20mW, 'W')}
                      </span>
                      <span>
                        Quality: <strong className="text-zinc-200">{summary.steadyStateQuality}</strong> · Laps:{' '}
                        {summary.laps.length}
                      </span>
                    </div>
                    {summary.laps.length > 0 && (
                      <div className="rounded border border-white/[0.06] bg-black/30 overflow-x-auto">
                        <table className="w-full border-collapse text-left font-mono-tabular text-[8.5px]">
                          <thead>
                            <tr className="border-b border-white/10 text-[7.5px] uppercase text-zinc-400">
                              <th className="px-1.5 py-0.5">Lap</th>
                              <th className="px-1.5 py-0.5 text-right">Time</th>
                              <th className="px-1.5 py-0.5 text-right">Dist</th>
                              <th className="px-1.5 py-0.5 text-right">Avg W</th>
                              <th className="px-1.5 py-0.5 text-right">NP</th>
                              <th className="px-1.5 py-0.5 text-right">HR</th>
                            </tr>
                          </thead>
                          <tbody>
                            {summary.laps.map((l) => (
                              <tr key={l.lapNumber} className="border-b border-white/[0.04] last:border-b-0">
                                <td className="px-1.5 py-0.5 font-bold text-zinc-200">L{l.lapNumber}</td>
                                <td className="px-1.5 py-0.5 text-right text-zinc-300">{formatDuration(l.durationSec)}</td>
                                <td className="px-1.5 py-0.5 text-right text-zinc-300">
                                  {l.distanceKm !== null ? `${l.distanceKm.toFixed(2)}` : 'N/A'}
                                </td>
                                <td className="px-1.5 py-0.5 text-right text-[#ff1f8e]">
                                  {l.avgPowerW !== null ? `${l.avgPowerW}W` : 'N/A'}
                                </td>
                                <td className="px-1.5 py-0.5 text-right text-zinc-200">
                                  {l.normalizedPowerW !== null ? `${l.normalizedPowerW}W` : 'N/A'}
                                </td>
                                <td className="px-1.5 py-0.5 text-right text-[#f97316]">
                                  {l.avgHrBpm !== null ? `${l.avgHrBpm}` : 'N/A'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          }

          if (sec === 'ride_history') {
            const rideA = compareIds[0] ? historyRecords.find((r) => r.id === compareIds[0]) ?? null : null;
            const rideB = compareIds[1] ? historyRecords.find((r) => r.id === compareIds[1]) ?? null : null;
            const comparison = rideA && rideB ? compareRides(rideA, rideB) : null;
            const downloadAllCsv = () => {
              const csv = exportRideHistoryClientCsv(historyRecords);
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'ride-history.csv';
              a.click();
              URL.revokeObjectURL(url);
            };
            const handleDelete = async (id: string) => {
              try {
                const res = await apiFetch(`/api/ride-history/${encodeURIComponent(id)}`, { method: 'DELETE' });
                if (res.ok) {
                  setConfirmDeleteId(null);
                  setCompareIds(([a, b]) => [a === id ? null : a, b === id ? null : b]);
                  if (selectedSummary?.id === id) setSelectedSummary(null);
                  await loadHistory();
                }
              } catch {
                // ignore
              }
            };

            return (
              <section key={sec} className="space-y-1">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                    {RIDE_METRICS_SECTION_LABELS[sec]} ({historyRecords.length})
                  </span>
                  <div className="flex items-center gap-1">
                    <select
                      value={retentionStatus?.retentionLimit ?? 'unlimited'}
                      onChange={(e) => {
                        const val = e.target.value;
                        void updateRetentionLimit(val === 'unlimited' ? null : Number(val));
                      }}
                      className="rounded border border-white/15 bg-black/50 px-1 py-0.5 text-[8.5px] text-zinc-200"
                      title="Ride history retention limit"
                    >
                      <option value="unlimited">Keep: All</option>
                      <option value="100">Keep: 100</option>
                      <option value="250">Keep: 250</option>
                      <option value="500">Keep: 500</option>
                      {retentionStatus?.retentionLimit &&
                        ![100, 250, 500].includes(retentionStatus.retentionLimit) && (
                          <option value={retentionStatus.retentionLimit}>
                            Keep: {retentionStatus.retentionLimit}
                          </option>
                        )}
                    </select>
                    <select
                      value={historySortBy}
                      onChange={(e) =>
                        setHistorySortBy(e.target.value as 'date' | 'distance' | 'duration' | 'np' | 'tss')
                      }
                      className="rounded border border-white/15 bg-black/50 px-1 py-0.5 text-[8.5px] text-zinc-200"
                    >
                      <option value="date">Date</option>
                      <option value="distance">Dist</option>
                      <option value="duration">Time</option>
                      <option value="np">NP</option>
                      <option value="tss">TSS</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setHistorySortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
                      className="cursor-pointer rounded border border-white/10 bg-white/[0.04] px-1 py-0.5 text-[8.5px] text-zinc-300"
                    >
                      {historySortDir === 'desc' ? '↓' : '↑'}
                    </button>
                    {historyRecords.length > 0 && (
                      <button
                        type="button"
                        onClick={downloadAllCsv}
                        className="cursor-pointer inline-flex items-center gap-0.5 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[8.5px] text-zinc-300 hover:text-white"
                        title="Export all rides CSV"
                      >
                        <Download className="h-2.5 w-2.5" />
                        CSV
                      </button>
                    )}
                  </div>
                </div>

                {retentionStatus?.exceedsLimit && (
                  <div className="rounded border border-[#f97316]/50 bg-[#f97316]/10 p-1.5 text-[8.5px] space-y-1">
                    <div className="font-bold text-[#f97316]">
                      Retention limit ({retentionStatus.retentionLimit}) exceeded by {retentionStatus.excessCount} ride(s). No rides were deleted automatically.
                    </div>
                    <div className="text-zinc-300">
                      Oldest to remove if confirmed:{' '}
                      {retentionStatus.candidatesForRemoval
                        .slice(0, 3)
                        .map((c) => `${c.routeName ?? 'Free Ride'} (${new Date(c.startedAtMs).toLocaleDateString()})`)
                        .join(', ')}
                      {retentionStatus.candidatesForRemoval.length > 3
                        ? ` +${retentionStatus.candidatesForRemoval.length - 3} more`
                        : ''}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void confirmPruneExcess()}
                        className="cursor-pointer rounded border border-[#ff1f8e] bg-[#ff1f8e]/20 px-1.5 py-0.5 font-bold text-pink-100 hover:bg-[#ff1f8e]/30"
                      >
                        Confirm Remove Oldest ({retentionStatus.excessCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => void updateRetentionLimit(null)}
                        className="cursor-pointer rounded border border-white/15 bg-black/40 px-1.5 py-0.5 text-zinc-300 hover:text-white"
                      >
                        Keep All
                      </button>
                    </div>
                  </div>
                )}

                {historyRecords.length === 0 ? (
                  <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9.5px] text-zinc-500">
                    No recorded rides yet. Unrecorded rides cannot be reconstructed retrospectively from unavailable telemetry.
                  </div>
                ) : (
                  <div className="rounded border border-white/10 bg-black/35 divide-y divide-white/[0.06]">
                    {historyRecords.map((r) => {
                      const isA = compareIds[0] === r.id;
                      const isB = compareIds[1] === r.id;
                      return (
                        <div key={r.id} className="flex items-center justify-between gap-1.5 px-2 py-1 text-[9px]">
                          <button
                            type="button"
                            onClick={() => setSelectedSummary(r)}
                            className="cursor-pointer flex-1 text-left truncate hover:text-white"
                          >
                            <span className="font-semibold text-zinc-100">{r.routeName ?? 'Free Ride'}</span>{' '}
                            <span className="font-mono-tabular text-[8.5px] text-zinc-400">
                              {new Date(r.startedAtMs).toLocaleDateString()} · {formatDuration(r.activeDurationSec)}
                              {r.distanceKm !== null ? ` · ${formatDistanceKm(r.distanceKm, isImp, 1, true)}` : ''}
                              {r.normalizedPowerW !== null ? ` · NP ${r.normalizedPowerW}W` : ''}
                              {r.tss !== null ? ` · TSS ${Math.round(r.tss)}` : ''}
                            </span>
                          </button>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setCompareIds(([a, b]) =>
                                  isA ? [null, b] : isB ? [a, null] : !a ? [r.id, b] : [a, r.id]
                                )
                              }
                              className={`cursor-pointer rounded border px-1 py-0.5 text-[8px] font-bold ${
                                isA
                                  ? 'border-[#ff1f8e] bg-[#ff1f8e]/20 text-pink-200'
                                  : isB
                                    ? 'border-[#f97316] bg-[#f97316]/20 text-orange-200'
                                    : 'border-white/10 text-zinc-400 hover:text-white'
                              }`}
                            >
                              {isA ? 'A' : isB ? 'B' : 'Cmp'}
                            </button>
                            {confirmDeleteId === r.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(r.id)}
                                  className="cursor-pointer rounded border border-[#ff1f8e] bg-[#ff1f8e]/25 px-1 py-0.5 text-[8px] font-bold text-pink-100"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="cursor-pointer rounded border border-white/15 bg-black/40 px-1 py-0.5 text-[8px] text-zinc-300 hover:text-white"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(r.id)}
                                className="cursor-pointer text-zinc-500 hover:text-[#ff1f8e]"
                                title="Delete ride"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {comparison && (
                  <div className="rounded border border-[#f97316]/40 bg-black/45 p-1.5 space-y-1">
                    <div className="flex items-center justify-between text-[8.5px]">
                      <span className="font-bold uppercase text-[#f97316]">
                        Compare: A ({comparison.rideA.routeName ?? 'Ride'}) vs B ({comparison.rideB.routeName ?? 'Ride'})
                      </span>
                      <button
                        type="button"
                        onClick={() => setCompareIds([null, null])}
                        className="cursor-pointer text-zinc-400 hover:text-white"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1 font-mono-tabular text-[8.5px]">
                      {comparison.metrics.map((m) => (
                        <div key={m.label} className="rounded bg-white/[0.03] px-1.5 py-0.5 flex items-center justify-between">
                          <span className="text-zinc-400">{m.label}</span>
                          <span className="text-zinc-200">{m.note}</span>
                        </div>
                      ))}
                    </div>
                    <div className="text-[8px] text-zinc-400">{comparison.lapComparisonNote}</div>
                  </div>
                )}
              </section>
            );
          }

          if (sec === 'performance_insights') {
            const activePb = selectedPbKey
              ? personalBests.find((pb) => pb.key === selectedPbKey) ?? null
              : null;
            const pbSourceRide = activePb?.rideId
              ? historyRecords.find((r) => r.id === activePb.rideId) ?? null
              : null;
            const activeMatch =
              comparableResult.matches.find((m) => m.ride.id === selectedComparableId) ??
              comparableResult.matches[0] ??
              null;

            return (
              <section key={sec} className="space-y-1.5">
                <div className="flex items-center justify-between gap-1 px-0.5">
                  <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                    {RIDE_METRICS_SECTION_LABELS[sec]}
                  </span>
                  <div className="flex items-center gap-1 text-[8.5px]">
                    {(
                      [
                        ['pbs', 'Personal Bests'],
                        ['comparable', 'Comparable'],
                        ['trends', 'Trends'],
                      ] as const
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setInsightsTab(id)}
                        className={`cursor-pointer rounded border px-1.5 py-0.5 font-bold ${
                          insightsTab === id
                            ? 'border-[#ff1f8e] bg-[#ff1f8e]/20 text-pink-100'
                            : 'border-white/10 bg-black/30 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {historyRecords.length === 0 ? (
                  <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9.5px] text-zinc-500">
                    No recorded rides in history yet. Complete rides to populate Personal Bests, Comparable Rides, and Trends.
                  </div>
                ) : insightsTab === 'pbs' ? (
                  <div className="space-y-1">
                    <div className={`grid gap-1 ${isCompact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
                      {personalBests.map((pb) => {
                        const isSel = selectedPbKey === pb.key;
                        return (
                          <button
                            key={pb.key}
                            type="button"
                            onClick={() => setSelectedPbKey(isSel ? null : pb.key)}
                            className={`cursor-pointer rounded border px-2 py-1 text-left transition ${
                              isSel
                                ? 'border-[#ff1f8e] bg-[#ff1f8e]/15'
                                : 'border-white/[0.08] bg-black/35 hover:border-white/20'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate text-[8px] font-bold uppercase text-zinc-400">
                                {pb.label}
                              </span>
                              <span className="shrink-0 rounded bg-white/[0.06] px-1 text-[6.5px] font-bold uppercase text-zinc-400">
                                {pb.category === 'volume' ? 'VOL' : pb.category === 'load' ? 'LOAD' : 'PERF'}
                              </span>
                            </div>
                            <div
                              className={`font-mono-tabular text-[11px] font-extrabold ${
                                pb.status === 'unavailable' ? 'text-zinc-500' : 'text-[#ff1f8e]'
                              }`}
                            >
                              {pb.formattedValue}
                            </div>
                            <div className="truncate text-[7.5px] text-zinc-500">
                              {pb.status === 'ready' && pb.achievedAtMs
                                ? `${pb.rideName} · ${new Date(pb.achievedAtMs).toLocaleDateString()}${
                                    pb.tiedCount > 1 ? ` (tie ×${pb.tiedCount})` : ''
                                  }`
                                : pb.scopeNote}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                    {activePb && (
                      <div className="rounded border border-[#ff1f8e]/45 bg-black/45 p-1.5 text-[8.5px] space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#ff1f8e]">
                            {activePb.label}: {activePb.formattedValue}
                          </span>
                          <span className="text-zinc-400">{activePb.scopeNote}</span>
                        </div>
                        {pbSourceRide ? (
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-zinc-300 font-mono-tabular">
                              {pbSourceRide.routeName ?? 'Free Ride'} ·{' '}
                              {new Date(pbSourceRide.startedAtMs).toLocaleDateString()} · Laps:{' '}
                              {pbSourceRide.laps.length}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setSelectedSummary(pbSourceRide)}
                                className="cursor-pointer rounded border border-[#f97316]/50 bg-[#f97316]/15 px-1.5 py-0.5 font-bold text-orange-200 hover:bg-[#f97316]/25"
                              >
                                Open Summary
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setComparableTargetId(pbSourceRide.id);
                                  setInsightsTab('comparable');
                                }}
                                className="cursor-pointer rounded border border-white/15 bg-black/40 px-1.5 py-0.5 text-zinc-200 hover:text-white"
                              >
                                Compare
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="text-zinc-500">
                            Unavailable: {activePb.scopeNote}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : insightsTab === 'comparable' ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1 rounded border border-white/10 bg-black/35 px-2 py-1 text-[8.5px]">
                      <span className="text-zinc-400 font-bold uppercase">Target:</span>
                      <select
                        value={comparableTarget?.id ?? ''}
                        onChange={(e) => {
                          setComparableTargetId(e.target.value || null);
                          setSelectedComparableId(null);
                        }}
                        className="flex-1 rounded border border-white/15 bg-black/60 px-1 py-0.5 text-[8.5px] text-zinc-200"
                      >
                        {historyRecords.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.routeName ?? 'Free Ride'} ({new Date(r.startedAtMs).toLocaleDateString()} ·{' '}
                            {formatDuration(r.activeDurationSec)})
                          </option>
                        ))}
                      </select>
                    </div>
                    {comparableResult.matches.length === 0 ? (
                      <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9px] text-zinc-500">
                        {comparableResult.note}
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-1">
                          {comparableResult.matches.map((m) => (
                            <button
                              key={m.ride.id}
                              type="button"
                              onClick={() => setSelectedComparableId(m.ride.id)}
                              className={`cursor-pointer rounded border px-1.5 py-0.5 text-[8px] ${
                                activeMatch?.ride.id === m.ride.id
                                  ? 'border-[#f97316] bg-[#f97316]/20 text-orange-100'
                                  : 'border-white/10 bg-black/30 text-zinc-300'
                              }`}
                            >
                              {m.ride.routeName ?? 'Free Ride'} ({new Date(m.ride.startedAtMs).toLocaleDateString()})
                            </button>
                          ))}
                        </div>
                        {activeMatch && (
                          <div className="rounded border border-[#f97316]/40 bg-black/40 p-1.5 space-y-1">
                            <div className="flex items-center justify-between text-[8px] text-zinc-400">
                              <span>{activeMatch.reason}</span>
                              <span>{activeMatch.comparison.lapComparisonNote}</span>
                            </div>
                            <div className={`grid gap-1 ${isCompact ? 'grid-cols-1' : 'grid-cols-2'} font-mono-tabular text-[8.5px]`}>
                              {[...activeMatch.comparison.metrics, activeMatch.elevationDelta].map((m) => (
                                <div
                                  key={m.label}
                                  className="flex items-center justify-between rounded bg-white/[0.03] px-1.5 py-0.5"
                                >
                                  <span className="text-zinc-400">{m.label}</span>
                                  <span className="text-zinc-200">{m.note}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between px-0.5 text-[8.5px]">
                      <span className="text-zinc-400">
                        {performanceTrends.totalRidesInRange} ride(s) in range (trends ≠ personal bests)
                      </span>
                      <div className="flex items-center gap-1">
                        {(['7d', '30d', '90d', 'all'] as const).map((rng) => (
                          <button
                            key={rng}
                            type="button"
                            onClick={() => setTrendRange(rng)}
                            className={`cursor-pointer rounded border px-1.5 py-0.5 uppercase font-bold ${
                              trendRange === rng
                                ? 'border-[#f97316] bg-[#f97316]/20 text-orange-100'
                                : 'border-white/10 text-zinc-400 hover:text-white'
                            }`}
                          >
                            {rng}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className={`grid gap-1 ${isCompact ? 'grid-cols-1' : 'grid-cols-2'}`}>
                      {performanceTrends.metrics.map((tm) => {
                        const paths = buildTrendSparklinePaths(tm.points, 140, 22);
                        const stroke = tm.key === 'ef' || tm.key === 'decoupling' ? '#f97316' : '#ff1f8e';
                        return (
                          <div
                            key={tm.key}
                            className="rounded border border-white/[0.08] bg-black/35 px-2 py-1 space-y-0.5"
                          >
                            <div className="flex items-center justify-between text-[8px]">
                              <span className="font-bold uppercase text-zinc-400">
                                {tm.label} ({tm.sampleCount} rides)
                              </span>
                              <span className="font-mono-tabular text-zinc-200">
                                {tm.status === 'ready' && tm.firstValue !== null && tm.latestValue !== null
                                  ? `${tm.firstValue}→${tm.latestValue}${tm.unit} (${tm.deltaFirstToLast! >= 0 ? '+' : ''}${tm.deltaFirstToLast}${
                                      tm.pctChange !== null ? ` / ${tm.pctChange >= 0 ? '+' : ''}${tm.pctChange}%` : ''
                                    })`
                                  : 'Need ≥2 rides'}
                              </span>
                            </div>
                            {tm.status === 'ready' && tm.firstDateMs && tm.latestDateMs && (
                              <div className="flex items-center justify-between text-[7px] text-zinc-500 font-mono-tabular">
                                <span>
                                  {new Date(tm.firstDateMs).toLocaleDateString()} →{' '}
                                  {new Date(tm.latestDateMs).toLocaleDateString()}
                                </span>
                                {tm.hasIrregularGaps && (
                                  <span className="text-[#f97316]">Irregular gaps</span>
                                )}
                              </div>
                            )}
                            {paths.length > 0 ? (
                              <svg viewBox="0 0 140 22" className="w-full h-[22px]" preserveAspectRatio="none">
                                {paths.map((d, i) => (
                                  <path
                                    key={i}
                                    d={d}
                                    fill="none"
                                    stroke={stroke}
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                ))}
                              </svg>
                            ) : (
                              <div className="h-[22px] flex items-center text-[8px] text-zinc-500">
                                Insufficient data
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            );
          }

          if (sec === 'training_progression') {
            const tl = trainingLoadSummary;
            const fmtNum = (v: number | null, suffix = '', dec = 1) =>
              v === null ? 'N/A' : `${dec > 0 ? v.toFixed(dec) : Math.round(v)}${suffix}`;
            const fmtDelta = (v: number | null, suffix = '') =>
              v === null ? 'N/A' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}${suffix}`;

            const buildLinePath = (vals: number[], w = 220, h = 36): string => {
              if (vals.length < 2) return '';
              const minV = Math.min(...vals);
              const maxV = Math.max(...vals);
              const span = Math.max(1e-3, maxV - minV);
              return vals
                .map((v, i) => {
                  const x = ((i / (vals.length - 1)) * w).toFixed(1);
                  const y = (h - 3 - ((v - minV) / span) * (h - 6)).toFixed(1);
                  return `${i === 0 ? 'M' : 'L'} ${x} ${y}`;
                })
                .join(' ');
            };

            const tsbPath = buildLinePath(tl.dailySeries.map((d) => d.tsb));

            return (
              <section key={sec} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1 px-0.5">
                  <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                    {RIDE_METRICS_SECTION_LABELS[sec]}
                  </span>
                  <div className="flex flex-wrap items-center gap-1 text-[8px]">
                    {(
                      [
                        ['load', 'Load'],
                        ['balance', 'Balance'],
                        ['consistency', 'Consistency'],
                        ['perf_vs_load', 'Perf vs Load'],
                      ] as const
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setProgTab(id)}
                        className={`cursor-pointer rounded border px-1.5 py-0.5 font-bold ${
                          progTab === id
                            ? 'border-[#ff1f8e] bg-[#ff1f8e]/20 text-pink-100'
                            : 'border-white/10 bg-black/30 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Range + Coverage Header */}
                <div className="flex flex-wrap items-center justify-between gap-1 rounded border border-white/10 bg-black/35 px-2 py-1 text-[8px]">
                  <span className="text-zinc-400">
                    <strong className="text-zinc-200">{tl.confidence}</strong> · {tl.coverageNote}
                  </span>
                  <div className="flex items-center gap-0.5">
                    {(
                      [
                        ['7d', '7D'],
                        ['30d', '30D'],
                        ['90d', '90D'],
                        ['180d', '6M'],
                        ['all', 'ALL'],
                      ] as const
                    ).map(([rng, lbl]) => (
                      <button
                        key={rng}
                        type="button"
                        onClick={() => setProgRange(rng)}
                        className={`cursor-pointer rounded border px-1 py-0.5 font-bold ${
                          progRange === rng
                            ? 'border-[#f97316] bg-[#f97316]/20 text-orange-100'
                            : 'border-white/10 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {tl.totalRecordedRides === 0 ? (
                  <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9.5px] text-zinc-500">
                    No recorded rides yet. Recorded-HUD training-load estimates appear once rides are saved.
                  </div>
                ) : progTab === 'load' ? (
                  <div className="space-y-1">
                    <div className={`grid gap-1 ${isCompact ? 'grid-cols-2' : 'grid-cols-3'} font-mono-tabular text-[9px]`}>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">7d / 28d TSS</div>
                        <div className="font-bold text-[#ff1f8e]">
                          {fmtNum(tl.rolling7dTss, '', 0)} / {fmtNum(tl.rolling28dTss, '', 0)}
                        </div>
                      </div>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">CTL (42d) / ATL (7d)</div>
                        <div className="font-bold text-[#f97316]">
                          {fmtNum(tl.currentCtl)} / {fmtNum(tl.currentAtl)}
                        </div>
                      </div>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">TSB (CTL - ATL)</div>
                        <div className="font-bold text-zinc-100">{fmtNum(tl.currentTsb)}</div>
                      </div>
                    </div>
                    {tl.dailySeries.length >= 2 && (() => {
                      const svgW = 360;
                      const svgH = isCompact ? 68 : 74;
                      const padL = 28;
                      const padR = 10;
                      const padT = 7;
                      const padB = 15;
                      const plotW = svgW - padL - padR;
                      const plotH = svgH - padT - padB;
                      const allVals = tl.dailySeries.flatMap((d) => [d.ctl, d.atl]);
                      const rawMin = Math.min(0, ...allVals);
                      const rawMax = Math.max(10, ...allVals);
                      const minY = Math.floor(rawMin / 5) * 5;
                      const maxY = Math.max(minY + 10, Math.ceil(rawMax / 5) * 5);
                      const midY = Math.round((minY + maxY) / 2);
                      const spanY = Math.max(1e-3, maxY - minY);
                      const toX = (i: number) =>
                        padL + (i / (tl.dailySeries.length - 1)) * plotW;
                      const toY = (v: number) =>
                        padT + plotH - ((v - minY) / spanY) * plotH;
                      const ctlD = tl.dailySeries
                        .map((d, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(d.ctl).toFixed(1)}`)
                        .join(' ');
                      const atlD = tl.dailySeries
                        .map((d, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(d.atl).toFixed(1)}`)
                        .join(' ');
                      const fmtAxisDate = (ms: number) =>
                        new Date(ms).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
                      const firstPt = tl.dailySeries[0];
                      const midPt = tl.dailySeries[Math.floor((tl.dailySeries.length - 1) / 2)];
                      const lastPt = tl.dailySeries[tl.dailySeries.length - 1];
                      return (
                        <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1 space-y-0.5">
                          <div className="flex items-center justify-between text-[8px] text-zinc-400">
                            <span>CTL (pink) vs ATL (orange) · {tl.validTssRidesInRange} TSS ride(s) in range</span>
                            {tl.earliestRideMs && (
                              <span className="font-mono-tabular">
                                Since {new Date(tl.earliestRideMs).toLocaleDateString()}
                              </span>
                            )}
                          </div>
                          <svg viewBox={`0 0 ${svgW} ${svgH}`} className={`w-full ${isCompact ? 'h-[68px]' : 'h-[74px]'}`}>
                            {[maxY, midY, minY].map((tick) => {
                              const y = toY(tick);
                              return (
                                <g key={tick}>
                                  <line
                                    x1={padL}
                                    y1={y}
                                    x2={svgW - padR}
                                    y2={y}
                                    stroke="rgba(255,255,255,0.08)"
                                    strokeDasharray={tick === minY ? undefined : '2 2'}
                                  />
                                  <text
                                    x={padL - 4}
                                    y={y + 2.5}
                                    textAnchor="end"
                                    fill="#a1a1aa"
                                    fontSize="7.5"
                                    fontFamily="monospace"
                                  >
                                    {tick}
                                  </text>
                                </g>
                              );
                            })}
                            <path d={ctlD} fill="none" stroke="#ff1f8e" strokeWidth="1.6" />
                            <path d={atlD} fill="none" stroke="#f97316" strokeWidth="1.4" />
                            <text x={padL} y={svgH - 3} textAnchor="start" fill="#a1a1aa" fontSize="7.5" fontFamily="monospace">
                              {fmtAxisDate(firstPt.tsMs)}
                            </text>
                            {!isCompact && tl.dailySeries.length > 4 && (
                              <text
                                x={padL + plotW / 2}
                                y={svgH - 3}
                                textAnchor="middle"
                                fill="#71717a"
                                fontSize="7.5"
                                fontFamily="monospace"
                              >
                                {fmtAxisDate(midPt.tsMs)}
                              </text>
                            )}
                            <text x={svgW - padR} y={svgH - 3} textAnchor="end" fill="#a1a1aa" fontSize="7.5" fontFamily="monospace">
                              {fmtAxisDate(lastPt.tsMs)}
                            </text>
                          </svg>
                        </div>
                      );
                    })()}
                    {tl.weeklySeries.length > 0 && (
                      <div className="rounded border border-white/[0.08] bg-black/35 overflow-x-auto">
                        <table className="w-full border-collapse text-left font-mono-tabular text-[8.5px]">
                          <thead>
                            <tr className="border-b border-white/10 text-[7.5px] uppercase text-zinc-400">
                              <th className="px-1.5 py-0.5">Week</th>
                              <th className="px-1.5 py-0.5 text-right">Rides</th>
                              <th className="px-1.5 py-0.5 text-right">Hours</th>
                              <th className="px-1.5 py-0.5 text-right">TSS</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tl.weeklySeries.slice(-6).map((w) => (
                              <tr key={w.weekIndex} className="border-b border-white/[0.04] last:border-b-0">
                                <td className="px-1.5 py-0.5 text-zinc-300">{w.weekStartStr}</td>
                                <td className="px-1.5 py-0.5 text-right text-zinc-200">{w.rideCount}</td>
                                <td className="px-1.5 py-0.5 text-right text-zinc-200">{w.totalHours.toFixed(1)}h</td>
                                <td className="px-1.5 py-0.5 text-right font-bold text-[#ff1f8e]">
                                  {w.weeklyTss !== null ? Math.round(w.weeklyTss) : 'N/A'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <div className="text-[7.5px] text-zinc-500">
                      Recorded-HUD estimates only. Empty days mean no recorded HUD ride, not confirmed rest.
                    </div>
                  </div>
                ) : progTab === 'balance' ? (
                  <div className="space-y-1">
                    <div className={`grid gap-1 ${isCompact ? 'grid-cols-2' : 'grid-cols-3'} font-mono-tabular text-[9px]`}>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Est. CTL (7d / 28d)</div>
                        <div className="font-bold text-[#ff1f8e]">
                          {fmtNum(tl.currentCtl)} ({fmtDelta(tl.ctlDelta7d)} / {fmtDelta(tl.ctlDelta28d)})
                        </div>
                      </div>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Est. ATL (7d Δ)</div>
                        <div className="font-bold text-[#f97316]">
                          {fmtNum(tl.currentAtl)} ({fmtDelta(tl.atlDelta7d)})
                        </div>
                      </div>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Est. TSB (7d Δ)</div>
                        <div className="font-bold text-zinc-100">
                          {fmtNum(tl.currentTsb)} ({fmtDelta(tl.tsbDelta7d)})
                        </div>
                      </div>
                    </div>
                    {tsbPath && (
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1 space-y-0.5">
                        <div className="flex items-center justify-between text-[8px] text-zinc-400">
                          <span>TSB Trend (CTL - ATL)</span>
                          <span className="font-mono-tabular">
                            7d vs 28d avg ratio: {tl.workloadRatio7to28 !== null ? `${tl.workloadRatio7to28}×` : 'N/A'}
                          </span>
                        </div>
                        <svg viewBox="0 0 220 36" className="w-full h-[36px]" preserveAspectRatio="none">
                          <path d={tsbPath} fill="none" stroke="#f97316" strokeWidth="1.5" />
                        </svg>
                      </div>
                    )}
                    <div className="rounded border border-white/[0.06] bg-black/25 px-2 py-1 text-[8px] text-zinc-400 space-y-0.5">
                      <div>• CTL (42d) & ATL (7d) are mathematical exponential averages of recorded TSS—not measured fitness or fatigue.</div>
                      <div>• TSB (CTL − ATL) is a workload balance indicator only—not a recovery, readiness, or medical diagnosis.</div>
                    </div>
                  </div>
                ) : progTab === 'consistency' ? (
                  <div className="space-y-1">
                    <div className={`grid gap-1 ${isCompact ? 'grid-cols-2' : 'grid-cols-4'} font-mono-tabular text-[9px]`}>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Active Weeks</div>
                        <div className="font-bold text-zinc-100">{tl.consistency.activeWeeksCount}</div>
                      </div>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Longest Streak</div>
                        <div className="font-bold text-[#ff1f8e]">{tl.consistency.longestConsecutiveActiveWeeks} wk</div>
                      </div>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Avg Rides/Wk</div>
                        <div className="font-bold text-[#f97316]">
                          {fmtNum(tl.consistency.avgRidesPerActiveWeek)}
                        </div>
                      </div>
                      <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                        <div className="text-[7.5px] uppercase text-zinc-500">Avg Hours/Wk</div>
                        <div className="font-bold text-zinc-100">
                          {fmtNum(tl.consistency.avgHoursPerActiveWeek, 'h', 2)}
                        </div>
                      </div>
                    </div>
                    <div className="text-[7.5px] text-zinc-500">
                      Recorded-HUD activity statistics over active weeks only; unrecorded weeks are not penalized as zero activity.
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {tl.weeklySeries.length === 0 ? (
                      <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9px] text-zinc-500">
                        No rides in selected range to compare performance and workload.
                      </div>
                    ) : (
                      <div className="rounded border border-white/[0.08] bg-black/35 overflow-x-auto">
                        <table className="w-full border-collapse text-left font-mono-tabular text-[8.5px]">
                          <thead>
                            <tr className="border-b border-white/10 text-[7.5px] uppercase text-zinc-400">
                              <th className="px-1.5 py-0.5">Week (N)</th>
                              <th className="px-1.5 py-0.5 text-right">TSS</th>
                              <th className="px-1.5 py-0.5 text-right">Avg W</th>
                              <th className="px-1.5 py-0.5 text-right">NP</th>
                              <th className="px-1.5 py-0.5 text-right">W/kg</th>
                              <th className="px-1.5 py-0.5 text-right">EF</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tl.weeklySeries.slice(-6).map((w) => (
                              <tr key={w.weekIndex} className="border-b border-white/[0.04] last:border-b-0">
                                <td className="px-1.5 py-0.5 text-zinc-300">
                                  {w.weekStartStr} ({w.rideCount})
                                </td>
                                <td className="px-1.5 py-0.5 text-right text-[#f97316]">
                                  {w.weeklyTss !== null ? Math.round(w.weeklyTss) : 'N/A'}
                                </td>
                                <td className="px-1.5 py-0.5 text-right text-zinc-200">
                                  {w.avgPowerW !== null ? `${w.avgPowerW}W` : 'N/A'}
                                </td>
                                <td className="px-1.5 py-0.5 text-right text-[#ff1f8e]">
                                  {w.avgNpW !== null ? `${w.avgNpW}W` : 'N/A'}
                                </td>
                                <td className="px-1.5 py-0.5 text-right text-zinc-200">
                                  {w.avgWkg !== null ? w.avgWkg.toFixed(2) : 'N/A'}
                                </td>
                                <td className="px-1.5 py-0.5 text-right text-zinc-200">
                                  {w.avgEf !== null ? w.avgEf.toFixed(2) : 'N/A'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    <div className="text-[7.5px] text-zinc-500">
                      Performance and workload shown side-by-side; higher TSS does not imply causation or automatic improvement.
                    </div>
                  </div>
                )}
              </section>
            );
          }

          if (sec === 'fitness_forecast') {
            const ff = fitnessForecast;
            return (
              <section key={sec} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1 px-0.5">
                  <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                    {RIDE_METRICS_SECTION_LABELS[sec]}
                  </span>
                  <div className="flex flex-wrap items-center gap-1 text-[8px]">
                    {(
                      [
                        ['sustainable', 'Sustainable'],
                        ['wkg', 'W/kg'],
                        ['direction', 'Direction'],
                        ['plateau', 'Plateau'],
                        ['forecast', 'Forecast'],
                        ['opportunities', 'Opportunities'],
                      ] as const
                    ).map(([id, lbl]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setFitnessTab(id)}
                        className={`cursor-pointer rounded border px-1.5 py-0.5 font-bold ${
                          fitnessTab === id
                            ? 'border-[#ff1f8e] bg-[#ff1f8e]/20 text-pink-100'
                            : 'border-white/10 bg-black/30 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {historyRecords.length === 0 ? (
                  <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9.5px] text-zinc-500">
                    No recorded rides in history yet. Complete rides to unlock sustainable power, direction, plateau, and trend estimates.
                  </div>
                ) : fitnessTab === 'sustainable' ? (
                  <div className="space-y-1">
                    <div className={`grid gap-1 ${isCompact ? 'grid-cols-2' : 'grid-cols-3'} font-mono-tabular text-[9px]`}>
                      {ff.sustainablePower.map((sp) => (
                        <div key={sp.durationSec} className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                          <div className="text-[7.5px] uppercase text-zinc-400 font-bold">{sp.label}</div>
                          <div className={`text-[11px] font-extrabold ${sp.status === 'ready' ? 'text-[#ff1f8e]' : 'text-zinc-500'}`}>
                            {sp.historicalBestW !== null ? `${sp.historicalBestW}W` : 'N/A'}
                          </div>
                          <div className={`${sp.status === 'ready' ? 'truncate' : 'leading-tight'} text-[7.5px] text-zinc-500`}>
                            {sp.status === 'ready' && sp.historicalDateMs
                              ? `${sp.historicalRideName} · ${new Date(sp.historicalDateMs).toLocaleDateString()}`
                              : sp.unavailableReason}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="text-[7.5px] text-zinc-500">
                      Uses full rolling power windows only; never derived from ride averages or shorter durations.
                    </div>
                  </div>
                ) : fitnessTab === 'wkg' ? (
                  <div className="space-y-1">
                    <div className={`grid gap-1 ${isCompact ? 'grid-cols-2' : 'grid-cols-4'} font-mono-tabular text-[9px]`}>
                      {(
                        [
                          ['Best Avg W/kg', ff.powerToWeight.bestAvgWkg],
                          ['Best 1m W/kg', ff.powerToWeight.best1mWkg],
                          ['Best 5m W/kg', ff.powerToWeight.best5mWkg],
                          ['Best 20m W/kg', ff.powerToWeight.best20mWkg],
                        ] as const
                      ).map(([lbl, item]) => (
                        <div key={lbl} className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                          <div className="text-[7.5px] uppercase text-zinc-400">{lbl}</div>
                          <div className={`text-[11px] font-extrabold ${item ? 'text-[#f97316]' : 'text-zinc-500'}`}>
                            {item ? `${item.value.toFixed(2)}` : 'N/A'}
                          </div>
                          <div className="truncate text-[7.5px] text-zinc-500">
                            {item ? `${item.weightKg}kg · ${new Date(item.dateMs).toLocaleDateString()}` : 'Missing weight/power'}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1 text-[8px] text-zinc-300 flex flex-wrap items-center justify-between gap-1">
                      <span>
                        Valid W/kg rides: <strong>{ff.powerToWeight.validWkgRides}</strong> · Missing weight:{' '}
                        {ff.powerToWeight.missingWeightRides} · Missing FTP: {ff.powerToWeight.missingFtpRides}
                      </span>
                      {ff.powerToWeight.wkgDelta !== null && (
                        <span className="font-mono-tabular text-[#ff1f8e]">
                          Δ W/kg {ff.powerToWeight.wkgDelta >= 0 ? '+' : ''}{ff.powerToWeight.wkgDelta} (Power{' '}
                          {ff.powerToWeight.powerDeltaW! >= 0 ? '+' : ''}{ff.powerToWeight.powerDeltaW}W, Wt{' '}
                          {ff.powerToWeight.weightDeltaKg! >= 0 ? '+' : ''}{ff.powerToWeight.weightDeltaKg}kg)
                        </span>
                      )}
                    </div>
                    <div className="text-[7.5px] text-zinc-500">{ff.powerToWeight.note}</div>
                  </div>
                ) : fitnessTab === 'direction' ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between rounded border border-white/10 bg-black/35 px-2 py-1 text-[8.5px]">
                      <span className="font-bold text-[#ff1f8e]">{ff.direction.status}</span>
                      <span className="font-mono-tabular text-zinc-400">{ff.direction.dateRangeNote}</span>
                    </div>
                    <div className="text-[8px] text-zinc-300 px-0.5">{ff.direction.explanation}</div>
                    {ff.direction.indicators.length > 0 && (
                      <div className={`grid gap-1 ${isCompact ? 'grid-cols-1' : 'grid-cols-2'} font-mono-tabular text-[8.5px]`}>
                        {ff.direction.indicators.map((ind) => (
                          <div key={ind.label} className="flex items-center justify-between rounded bg-white/[0.03] px-1.5 py-0.5">
                            <span className="text-zinc-400">{ind.label}</span>
                            <span className={ind.vote === 1 ? 'text-[#ff1f8e]' : ind.vote === -1 ? 'text-[#f97316]' : 'text-zinc-400'}>
                              {ind.pctChange !== null ? `${ind.pctChange >= 0 ? '+' : ''}${ind.pctChange}%` : 'N/A'} ({ind.note})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : fitnessTab === 'plateau' ? (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between rounded border border-white/10 bg-black/35 px-2 py-1 text-[8.5px]">
                      <span className="font-bold text-[#f97316]">{ff.plateau.status.replace('_', ' ')}</span>
                      <span className="font-mono-tabular text-zinc-400">
                        {ff.plateau.observationWindowDays}d window · {ff.plateau.rideCount} rides (±{ff.plateau.thresholdPct}%)
                      </span>
                    </div>
                    <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1 text-[8px] text-zinc-300 space-y-0.5">
                      <div>{ff.plateau.explanation}</div>
                      <div className="font-mono-tabular text-zinc-400">
                        NP Δ: {ff.plateau.npChangePct !== null ? `${ff.plateau.npChangePct}%` : 'N/A'} · Avg W Δ:{' '}
                        {ff.plateau.avgPowerChangePct !== null ? `${ff.plateau.avgPowerChangePct}%` : 'N/A'} · EF Δ:{' '}
                        {ff.plateau.efChangePct !== null ? `${ff.plateau.efChangePct}%` : 'N/A'}
                      </div>
                    </div>
                  </div>
                ) : fitnessTab === 'forecast' ? (
                  <div className="space-y-1">
                    {ff.forecast.status === 'insufficient' ? (
                      <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9px] text-zinc-400">
                        Forecast unavailable: {ff.forecast.unavailableReason}
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between text-[8px] text-zinc-400 px-0.5">
                          <span>
                            Based on {ff.forecast.observationCount} rides · {ff.forecast.periodNote}
                          </span>
                          <span className="font-mono-tabular text-[#f97316]">
                            NP slope: {ff.forecast.weeklySlopeNpPct! >= 0 ? '+' : ''}{ff.forecast.weeklySlopeNpPct}%/wk
                          </span>
                        </div>
                        {ff.forecast.chart && ff.forecast.horizons.length === 3 && (() => {
                          const ch = ff.forecast.chart;
                          const hs = ff.forecast.horizons;
                          const svgW = 360;
                          const svgH = isCompact ? 104 : 114;
                          const padL = 36;
                          const padR = 14;
                          const padT = 14;
                          const padB = 18;
                          const plotW = svgW - padL - padR;
                          const plotH = svgH - padT - padB;
                          const totalDays = Math.max(1, ch.lastXDays + 90);
                          const allW = [
                            ...ch.observations.map((o) => o.npW),
                            ch.trendStartNpW,
                            ch.trendEndNpW,
                            ...hs.flatMap((h) => [h.lowNpW ?? h.projectedNpW ?? 0, h.highNpW ?? h.projectedNpW ?? 0]),
                          ].filter((v) => Number.isFinite(v) && v > 0);
                          const minW = Math.floor((Math.min(...allW) - 5) / 10) * 10;
                          const maxW = Math.max(minW + 20, Math.ceil((Math.max(...allW) + 5) / 10) * 10);
                          const midW = Math.round((minW + maxW) / 2);
                          const spanW = Math.max(1, maxW - minW);
                          const toX = (xDays: number) => padL + (xDays / totalDays) * plotW;
                          const toY = (w: number) => padT + plotH - ((w - minW) / spanW) * plotH;
                          const divX = toX(ch.lastXDays);
                          const obsPath = ch.observations
                            .map((o, i) => `${i === 0 ? 'M' : 'L'} ${toX(o.xDays).toFixed(1)} ${toY(o.npW).toFixed(1)}`)
                            .join(' ');
                          const projPts = hs.map((h) => ({
                            x: toX(ch.lastXDays + h.horizonDays),
                            y: toY(h.projectedNpW ?? ch.trendEndNpW),
                            yLow: toY(h.lowNpW ?? h.projectedNpW ?? ch.trendEndNpW),
                            yHigh: toY(h.highNpW ?? h.projectedNpW ?? ch.trendEndNpW),
                            label: `${h.horizonDays}d`,
                            val: h.projectedNpW,
                          }));
                          const bandPoly = [
                            `${divX.toFixed(1)},${toY(ch.trendEndNpW).toFixed(1)}`,
                            ...projPts.map((p) => `${p.x.toFixed(1)},${p.yHigh.toFixed(1)}`),
                            ...[...projPts].reverse().map((p) => `${p.x.toFixed(1)},${p.yLow.toFixed(1)}`),
                          ].join(' ');
                          const projPath = [
                            `M ${divX.toFixed(1)} ${toY(ch.trendEndNpW).toFixed(1)}`,
                            ...projPts.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`),
                          ].join(' ');
                          const fmtShortDate = (ms: number) =>
                            new Date(ms).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
                          return (
                            <div className="rounded border border-white/[0.08] bg-black/35 px-2 py-1 space-y-0.5">
                              <div className="flex flex-wrap items-center justify-between gap-1 text-[7.5px] text-zinc-400">
                                <span className="font-bold text-zinc-300">NP Trend &amp; 30/60/90d Projection (W)</span>
                                <div className="flex items-center gap-2">
                                  <span className="flex items-center gap-1">
                                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#f97316]" />
                                    Recorded
                                  </span>
                                  <span className="flex items-center gap-1">
                                    <span className="inline-block h-0.5 w-2.5 bg-[#ff1f8e]" />
                                    Trend
                                  </span>
                                  <span className="flex items-center gap-1">
                                    <span className="inline-block h-1.5 w-2.5 rounded-sm bg-[#ff1f8e]/30 border border-[#ff1f8e]/60" />
                                    ± Uncertainty
                                  </span>
                                </div>
                              </div>
                              <svg viewBox={`0 0 ${svgW} ${svgH}`} className={`w-full ${isCompact ? 'h-[104px]' : 'h-[114px]'}`}>
                                {/* Projected region tint */}
                                <rect
                                  x={divX}
                                  y={padT}
                                  width={svgW - padR - divX}
                                  height={plotH}
                                  fill="rgba(255,31,142,0.04)"
                                />
                                {/* Y-axis gridlines & labels (W) */}
                                {[maxW, midW, minW].map((tick) => {
                                  const y = toY(tick);
                                  return (
                                    <g key={tick}>
                                      <line
                                        x1={padL}
                                        y1={y}
                                        x2={svgW - padR}
                                        y2={y}
                                        stroke="rgba(255,255,255,0.08)"
                                        strokeDasharray={tick === minW ? undefined : '2 2'}
                                      />
                                      <text
                                        x={padL - 4}
                                        y={y + 2.5}
                                        textAnchor="end"
                                        fill="#a1a1aa"
                                        fontSize="7.5"
                                        fontFamily="monospace"
                                      >
                                        {tick}W
                                      </text>
                                    </g>
                                  );
                                })}
                                {/* Divider between Recorded and Projected */}
                                <line
                                  x1={divX}
                                  y1={padT}
                                  x2={divX}
                                  y2={padT + plotH}
                                  stroke="rgba(255,255,255,0.22)"
                                  strokeDasharray="2 2"
                                />
                                <text
                                  x={divX - 3}
                                  y={padT + 7}
                                  textAnchor="end"
                                  fill="#71717a"
                                  fontSize="6.5"
                                  fontFamily="sans-serif"
                                >
                                  RECORDED
                                </text>
                                <text
                                  x={divX + 3}
                                  y={padT + 7}
                                  textAnchor="start"
                                  fill="#f472b6"
                                  fontSize="6.5"
                                  fontFamily="sans-serif"
                                >
                                  PROJECTED
                                </text>
                                {/* Widening uncertainty band */}
                                <polygon points={bandPoly} fill="rgba(255,31,142,0.16)" />
                                <polyline
                                  points={`${divX.toFixed(1)},${toY(ch.trendEndNpW).toFixed(1)} ${projPts.map((p) => `${p.x.toFixed(1)},${p.yHigh.toFixed(1)}`).join(' ')}`}
                                  fill="none"
                                  stroke="rgba(255,31,142,0.4)"
                                  strokeWidth="0.9"
                                  strokeDasharray="2 2"
                                />
                                <polyline
                                  points={`${divX.toFixed(1)},${toY(ch.trendEndNpW).toFixed(1)} ${projPts.map((p) => `${p.x.toFixed(1)},${p.yLow.toFixed(1)}`).join(' ')}`}
                                  fill="none"
                                  stroke="rgba(255,31,142,0.4)"
                                  strokeWidth="0.9"
                                  strokeDasharray="2 2"
                                />
                                {/* Historical observations */}
                                {ch.observations.length >= 2 && (
                                  <path d={obsPath} fill="none" stroke="rgba(249,115,22,0.45)" strokeWidth="1.1" />
                                )}
                                {ch.observations.map((o, idx) => (
                                  <circle
                                    key={idx}
                                    cx={toX(o.xDays)}
                                    cy={toY(o.npW)}
                                    r="2.2"
                                    fill="#f97316"
                                    stroke="#09090b"
                                    strokeWidth="0.6"
                                  />
                                ))}
                                {/* Historical Theil-Sen trend */}
                                <line
                                  x1={toX(0)}
                                  y1={toY(ch.trendStartNpW)}
                                  x2={divX}
                                  y2={toY(ch.trendEndNpW)}
                                  stroke="#ff1f8e"
                                  strokeWidth="1.6"
                                />
                                {/* Statistical projection line + 30/60/90d markers */}
                                <path d={projPath} fill="none" stroke="#ff1f8e" strokeWidth="1.5" strokeDasharray="3 2" />
                                {projPts.map((p) => (
                                  <g key={p.label}>
                                    <circle cx={p.x} cy={p.y} r="2.5" fill="#09090b" stroke="#ff1f8e" strokeWidth="1.4" />
                                    {p.val !== null && (
                                      <text
                                        x={p.x}
                                        y={Math.max(padT + 8, p.yHigh - 3)}
                                        textAnchor="middle"
                                        fill="#fbcfe8"
                                        fontSize="7"
                                        fontFamily="monospace"
                                      >
                                        ~{p.val}
                                      </text>
                                    )}
                                  </g>
                                ))}
                                {/* X-axis ticks */}
                                <text x={padL} y={svgH - 3} textAnchor="start" fill="#a1a1aa" fontSize="7" fontFamily="monospace">
                                  {fmtShortDate(ch.startDateMs)}
                                </text>
                                <text x={divX} y={svgH - 3} textAnchor="middle" fill="#e4e4e7" fontSize="7" fontFamily="monospace">
                                  Now
                                </text>
                                {projPts.map((p) => (
                                  <text
                                    key={p.label}
                                    x={p.x}
                                    y={svgH - 3}
                                    textAnchor={p.label === '90d' ? 'end' : 'middle'}
                                    fill="#f472b6"
                                    fontSize="7"
                                    fontFamily="monospace"
                                  >
                                    +{p.label}
                                  </text>
                                ))}
                              </svg>
                            </div>
                          );
                        })()}
                        <div className={`grid gap-1 ${isCompact ? 'grid-cols-1' : 'grid-cols-3'} font-mono-tabular text-[8.5px]`}>
                          {ff.forecast.horizons.map((h) => (
                            <div key={h.horizonDays} className="rounded border border-white/[0.08] bg-black/35 px-2 py-1">
                              <div className="text-[7.5px] uppercase text-zinc-400 font-bold">{h.horizonDays}d Estimate</div>
                              <div className="font-bold text-[#ff1f8e]">
                                NP ~{h.projectedNpW}W <span className="text-[7.5px] text-zinc-400">({h.lowNpW}–{h.highNpW})</span>
                              </div>
                              <div className="text-zinc-300">
                                Avg ~{h.projectedAvgW}W <span className="text-[7.5px] text-zinc-500">({h.lowAvgW}–{h.highAvgW})</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                    <div className="text-[7.5px] text-zinc-500">{ff.forecast.disclaimer}</div>
                  </div>
                ) : (
                  <div className="space-y-1">
                    {ff.opportunities.length === 0 ? (
                      <div className="rounded border border-white/10 bg-black/35 px-2 py-1.5 text-[9px] text-zinc-500">
                        No specific evidence-backed opportunities flagged for current history.
                      </div>
                    ) : (
                      ff.opportunities.map((op) => (
                        <div key={op.id} className="rounded border border-white/[0.08] bg-black/35 px-2 py-1 text-[8px] space-y-0.5">
                          <div className="font-bold text-[#f97316]">{op.title}</div>
                          <div className="text-zinc-200">{op.evidence}</div>
                          <div className="text-zinc-500">Limitation: {op.limitation}</div>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </section>
            );
          }

          const visibleKeys = settings.metricOrder[sec].filter((k) => settings.visibleMetrics[k]);
          if (visibleKeys.length === 0) return null;
          return (
            <section key={sec} className="space-y-1">
              <div className="flex items-center justify-between px-0.5">
                <span className="text-[9px] font-extrabold uppercase tracking-[0.12em] text-[#f97316]">
                  {RIDE_METRICS_SECTION_LABELS[sec]}
                </span>
                <div className="h-px flex-1 ml-2 bg-white/10" />
              </div>
              <div className={`grid gap-1 ${isCompact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
                {visibleKeys.map((k) => renderMetricTile(k))}
              </div>
            </section>
          );
        })}
      </div>

      {standaloneWindow && <CornerResizeGrip />}
    </div>
  );
};

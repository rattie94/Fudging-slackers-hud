import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import type { ChaseTelemetry, FsNearbyRider } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { computePelotonRowLayoutMetrics } from '../utils/nearbyOrder';
import {
  applyPelotonPreset,
  buildOrderedPelotonRows,
  DEFAULT_PELOTON_WINDOW_SETTINGS,
  getPelotonSettingsStorageKey,
  movePelotonColumn,
  PELOTON_COLUMN_LABELS,
  PELOTON_PRESETS,
  resolveActiveColumns,
  sanitizePelotonWindowSettings,
  type OrderedPelotonEntry,
  type PelotonColumnKey,
  type PelotonPresetId,
  type PelotonSortBy,
  type PelotonWindowSettings,
} from '../utils/pelotonStripConfig';
import { getReadableTextShadow, hexToRgba, useGlobalHudPrefs, usePanelTheme } from '../utils/panelTheme';
import { formatMeters } from '../utils/units';
import { useWindowRefreshController } from '../utils/refreshManager';
import { RefreshControlBar } from './RefreshControlBar';

interface PelotonRadarWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onWatchRider?: (target: 'auto' | 'self' | number) => void;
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

function stripTags(name: string): string {
  return name.replace(/\[.*?\]|\(.*?\)/g, ' ').replace(/[^\p{L}\p{N}\s.'-]/gu, ' ').trim();
}

function getInitials(name: string): string {
  const parts = stripTags(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  return `${Array.from(parts[0])[0] ?? ''}${Array.from(parts[parts.length - 1])[0] ?? ''}`.toUpperCase();
}

function formatGapMeters(meters: number, imperial: boolean): string {
  return formatMeters(meters, imperial, { compact: true, subUnitThreshold: true, kmDecimals: 1 });
}

function formatGapSec(gapSec: number, isAhead: boolean): string {
  const abs = Math.abs(Math.round(gapSec));
  if (abs === 0) return '0s';
  if (abs >= 60) {
    const m = Math.floor(abs / 60);
    const s = abs % 60;
    return `${isAhead ? '-' : '+'}${m}:${String(s).padStart(2, '0')}`;
  }
  return `${isAhead ? '-' : '+'}${abs}s`;
}

function extractTeamTag(name: string): string | null {
  const match = name.match(/\[([A-Za-z0-9._-]{2,10})\]|\(([A-Za-z0-9._-]{2,10})\)/);
  return match ? (match[1] ?? match[2] ?? '').toUpperCase() : null;
}

function getPowerColorClass(powerW: number | null | undefined): string {
  if (powerW === null || powerW === undefined || !Number.isFinite(powerW)) return 'text-zinc-500';
  if (powerW >= 350) return 'text-[#ff1f8e]';
  if (powerW >= 250) return 'text-[#f97316]';
  if (powerW > 0) return 'text-white';
  return 'text-zinc-400';
}

function getWkgColorClass(wkg: number | null): string {
  if (wkg === null) return 'text-zinc-500';
  if (wkg >= 4.5) return 'text-[#ff1f8e]';
  if (wkg >= 3.5) return 'text-[#f97316]';
  if (wkg >= 2.5) return 'text-zinc-100';
  return 'text-zinc-400';
}

function getCatBadgeClass(pen: string): string {
  const p = pen.trim().toUpperCase();
  if (p === 'A' || p === 'A+') return 'bg-[#ff1f8e]/20 text-pink-200 border-[#ff1f8e]/45';
  if (p === 'B') return 'bg-[#f97316]/20 text-orange-200 border-[#f97316]/45';
  if (p === 'C') return 'bg-white/15 text-white border-white/30';
  if (p === 'D') return 'bg-zinc-700/50 text-zinc-200 border-zinc-500/45';
  return 'bg-white/10 text-zinc-300 border-white/15';
}

function loadWindowSettings(instanceId: string): PelotonWindowSettings {
  try {
    const key = getPelotonSettingsStorageKey(instanceId);
    const raw = localStorage.getItem(key);
    if (raw) {
      return sanitizePelotonWindowSettings(JSON.parse(raw) as Partial<PelotonWindowSettings>);
    }
    if (instanceId === 'default') {
      const legacyRaw = localStorage.getItem('fs-peloton-strip-settings-v1');
      if (legacyRaw) {
        return sanitizePelotonWindowSettings(JSON.parse(legacyRaw) as Partial<PelotonWindowSettings>);
      }
    }
    return DEFAULT_PELOTON_WINDOW_SETTINGS;
  } catch {
    return DEFAULT_PELOTON_WINDOW_SETTINGS;
  }
}

export const PelotonRadarWindow: React.FC<PelotonRadarWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onWatchRider,
  onRefresh,
  onClose,
}) => {
  const instanceId = useMemo(() => getInstanceIdFromUrl(), []);
  const themePanelKey = instanceId === 'default' ? 'packradar' : `packradar:${instanceId}`;
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<PelotonWindowSettings>(() =>
    loadWindowSettings(instanceId)
  );
  const [refreshing, setRefreshing] = useState(false);
  const [expandedList, setExpandedList] = useState(false);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const [panelSize, setPanelSize] = useState(() => ({
    width: window.innerWidth || 920,
    height: window.innerHeight || 175,
  }));
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';
  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme(themePanelKey, {
    bgColor: '#0b0d13',
    bgOpacity: 0,
    borderColor: '#ff1f8e',
    accentColor: '#f97316',
    textColor: '#ffffff',
    showBorders: false,
    autoHideHeader: true,
  });

  useEffect(() => {
    try {
      localStorage.setItem(getPelotonSettingsStorageKey(instanceId), JSON.stringify(settings));
    } catch {
      // Ignore unavailable storage
    }
  }, [instanceId, settings]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPanelSize((prev) =>
          Math.abs(prev.width - rect.width) > 2 || Math.abs(prev.height - rect.height) > 2
            ? { width: Math.round(rect.width), height: Math.round(rect.height) }
            : prev
        );
      }
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(el);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, []);

  const preSettingsHeightRef = useRef<number | null>(null);
  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    if (settingsOpen) {
      if (preSettingsHeightRef.current === null) {
        preSettingsHeightRef.current = window.innerHeight || 195;
      }
      void window.electronOverlay?.resizeSelf(null, Math.max(preSettingsHeightRef.current, 480));
    } else if (preSettingsHeightRef.current !== null) {
      const restoreH = preSettingsHeightRef.current;
      preSettingsHeightRef.current = null;
      void window.electronOverlay?.resizeSelf(null, restoreH);
    }
  }, [settingsOpen, standaloneWindow, isElectron]);

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const telemetryTsMs =
    typeof telemetry.timestamp === 'number'
      ? telemetry.timestamp
      : telemetry.timestamp
        ? Date.parse(String(telemetry.timestamp)) || Date.now()
        : Date.now();

  const refreshCtrl = useWindowRefreshController({
    windowKey: `packradar:${instanceId}`,
    dataType: 'telemetry',
    externalTimestampMs: telemetryTsMs,
    wsConnected: telemetry.connected,
    onRefresh: onRefresh ?? (async () => {}),
  });

  const handleOpenNewWindow = () => {
    const nextSuffix = `w${Date.now().toString(36).slice(-4)}`;
    if (isElectron && window.electronOverlay?.openPanel) {
      void window.electronOverlay.openPanel(`packradar:${nextSuffix}` as never);
    } else {
      window.open(`${window.location.pathname}?panel=packradar&instance=${nextSuffix}`, '_blank');
    }
  };

  const sharedLive = telemetry.peloton?.liveRiders;
  const nearby = sharedLive && sharedLive.length > 0 ? sharedLive : (telemetry.nearby ?? []);
  const rosterIds = useMemo(
    () => new Set((telemetry.roster ?? []).map((r) => r.id)),
    [telemetry.roster]
  );
  const refSpeedMps = Math.max(5, (telemetry.watching.state.speed || 32) / 3.6);

  const watchedRow =
    nearby.find((r) => r.isWatching || r.athleteId === telemetry.watching.id) ?? {
      athleteId: telemetry.watching.id,
      fullName: telemetry.watching.fullName,
      pen: telemetry.watching.pen,
      gapSec: 0,
      gapMeters: 0,
      speedKmh: telemetry.watching.state.speed,
      powerW: telemetry.watching.state.power,
      wkg: telemetry.watching.weightKg
        ? Number((telemetry.watching.state.power / telemetry.watching.weightKg).toFixed(2))
        : null,
      heartrate: telemetry.watching.state.heartrate || null,
      distanceKm: telemetry.watching.state.distanceKm,
      isWatching: true,
    };

  const nonWatchedLiveCount = useMemo(
    () => nearby.filter((r) => !r.isWatching && r.athleteId !== telemetry.watching.id).length,
    [nearby, telemetry.watching.id]
  );

  const effectiveSettings = useMemo<PelotonWindowSettings>(
    () =>
      expandedList
        ? { ...settings, limitMode: 'manual', ridersPerSide: 40, maxRiders: 80 }
        : settings,
    [settings, expandedList]
  );

  const ordered = useMemo(
    () =>
      buildOrderedPelotonRows({
        riders: nearby,
        watchedRow,
        watchedId: telemetry.watching.id,
        refSpeedMps,
        settings: effectiveSettings,
      }),
    [nearby, watchedRow, telemetry.watching.id, refSpeedMps, effectiveSettings]
  );

  const autoLayout = useMemo(
    () => computePelotonRowLayoutMetrics({ widthPx: panelSize.width, heightPx: panelSize.height }),
    [panelSize.width, panelSize.height]
  );
  const activeCols =
    settings.columnCount === 'auto' ? autoLayout.columns : settings.columnCount;

  const activeColumns = useMemo(() => resolveActiveColumns(settings), [settings]);
  const totalNearby = Math.max(telemetry.peloton?.totalNearby ?? 0, nonWatchedLiveCount);
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(noBg ? 0 : theme.bgOpacity);
  const showBar = barOpen || settingsOpen;

  const baseFontPx = Math.round(10.5 * settings.fontScale * 10) / 10;
  const effectiveRowH =
    settings.density === 'expanded'
      ? Math.max(26, settings.rowHeightPx + 4)
      : settings.rowHeightPx;

  const renderCell = (col: PelotonColumnKey, entry: OrderedPelotonEntry) => {
    const { rider, gapM, direction } = entry;
    const isYou = direction === 'you';
    const isAhead = direction === 'ahead';
    const isTeam = !isYou && rosterIds.has(rider.athleteId);
    const isWatched = !isYou && Boolean(rider.isWatching);
    const isAttacking = !isYou && rider.wkg !== null && rider.wkg >= 5.0;
    const isStale = Boolean(rider.isStale);
    const showPhoto = Boolean(rider.avatarUrl && !failedAvatars[rider.avatarUrl]);
    const cleanPen = rider.pen && rider.pen !== '—' ? rider.pen.trim() : '';
    const absM = Math.abs(gapM);
    const teamTag = extractTeamTag(rider.fullName);
    const displayName = stripTags(rider.fullName) || rider.fullName;
    const riderExt = rider as FsNearbyRider & { countryCode?: string | number; cadence?: number };

    switch (col) {
      case 'avatar':
        return (
          <span
            key={col}
            style={{ width: `${settings.avatarSizePx}px`, height: `${settings.avatarSizePx}px` }}
            className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/10 text-[6px] font-bold text-zinc-200"
          >
            {showPhoto ? (
              <img
                src={rider.avatarUrl!}
                alt=""
                draggable={false}
                onError={() => {
                  if (rider.avatarUrl) {
                    setFailedAvatars((prev) => ({ ...prev, [rider.avatarUrl!]: true }));
                  }
                }}
                className="h-full w-full object-cover"
              />
            ) : (
              getInitials(rider.fullName)
            )}
          </span>
        );
      case 'flag':
        return (
          <span
            key={col}
            className="w-[22px] shrink-0 text-center font-mono-tabular text-[8.5px] uppercase text-zinc-400"
          >
            {riderExt.countryCode ? String(riderExt.countryCode) : '—'}
          </span>
        );
      case 'cat':
        return (
          <span key={col} className="w-[20px] shrink-0 flex justify-center">
            {cleanPen ? (
              <span
                className={`rounded border px-1 py-[0.5px] text-[8px] font-bold leading-none ${getCatBadgeClass(cleanPen)}`}
              >
                {cleanPen}
              </span>
            ) : (
              <span className="text-[8px] text-zinc-600">—</span>
            )}
          </span>
        );
      case 'name':
        return (
          <span
            key={col}
            style={{ fontSize: `${baseFontPx}px`, textShadow, color: theme.textColor }}
            className="flex min-w-0 flex-1 items-center gap-1 leading-none"
          >
            <span
              className={`truncate ${
                isYou && settings.highlightYou
                  ? 'font-bold text-white'
                  : isTeam && settings.highlightTeam
                    ? 'font-semibold text-amber-200'
                    : 'font-medium text-zinc-100'
              }`}
            >
              {isYou && settings.highlightYou ? `YOU · ${displayName}` : displayName}
            </span>
            {settings.showTeamIndicator && (isTeam || teamTag) && (
              <span className="shrink-0 rounded border border-[#f97316]/45 bg-[#f97316]/15 px-1 text-[7.5px] font-bold text-orange-200">
                {teamTag ?? 'TM'}
              </span>
            )}
            {settings.showWatchedIndicator && isWatched && (
              <span className="shrink-0 rounded bg-[#f97316]/20 px-1 text-[7.5px] font-bold text-orange-200">
                W
              </span>
            )}
            {settings.showAttackIndicator && isAttacking && (
              <span className="shrink-0 rounded bg-pink-500/25 px-1 text-[7.5px] font-extrabold text-pink-300">
                ATK
              </span>
            )}
            {isStale && (
              <span className="shrink-0 text-[8px] font-semibold text-zinc-400" title="Stale">
                ~
              </span>
            )}
          </span>
        );
      case 'gap':
        return (
          <span
            key={col}
            style={{ fontSize: `${Math.max(8.5, baseFontPx - 1)}px` }}
            className={`w-[68px] shrink-0 text-right font-mono-tabular font-semibold leading-none ${
              isYou
                ? 'text-[#ff1f8e]'
                : isAhead
                  ? 'text-[#f97316]'
                  : 'text-zinc-300'
            }`}
          >
            {isYou
              ? '0m · 0s'
              : `${isAhead ? '▲' : '▼'} ${formatGapMeters(absM, isImp)} ${formatGapSec(rider.gapSec, isAhead)}`}
          </span>
        );
      case 'distance':
        return (
          <span
            key={col}
            style={{ fontSize: `${Math.max(8.5, baseFontPx - 1)}px` }}
            className="w-[46px] shrink-0 text-right font-mono-tabular text-zinc-300 leading-none"
          >
            {isImp ? `${(rider.distanceKm * 0.621371).toFixed(1)}mi` : `${rider.distanceKm.toFixed(1)}km`}
          </span>
        );
      case 'power':
        return (
          <span
            key={col}
            style={{ fontSize: `${Math.max(8.5, baseFontPx - 0.5)}px` }}
            className={`w-[38px] shrink-0 text-right font-mono-tabular font-bold leading-none ${getPowerColorClass(rider.powerW)}`}
          >
            {Number.isFinite(rider.powerW) ? `${Math.round(rider.powerW)}W` : '—'}
          </span>
        );
      case 'wkg':
        return (
          <span
            key={col}
            style={{ fontSize: `${Math.max(8.5, baseFontPx - 0.5)}px` }}
            className={`w-[28px] shrink-0 text-right font-mono-tabular font-semibold leading-none ${getWkgColorClass(rider.wkg)}`}
          >
            {rider.wkg !== null ? rider.wkg.toFixed(1) : '—'}
          </span>
        );
      case 'speed':
        return (
          <span
            key={col}
            style={{ fontSize: `${Math.max(8.5, baseFontPx - 1.2)}px` }}
            className="w-[38px] shrink-0 text-right font-mono-tabular text-zinc-300/90 leading-none"
          >
            {isImp ? `${Math.round(rider.speedKmh * 0.621371)}mph` : `${Math.round(rider.speedKmh)}kph`}
          </span>
        );
      case 'hr':
        return (
          <span
            key={col}
            style={{ fontSize: `${Math.max(8.5, baseFontPx - 1.2)}px` }}
            className={`w-[28px] shrink-0 text-right font-mono-tabular leading-none ${
              rider.heartrate && rider.heartrate > 0 ? 'text-zinc-200' : 'text-zinc-500'
            }`}
          >
            {rider.heartrate && rider.heartrate > 0 ? `${rider.heartrate}` : '—'}
          </span>
        );
      case 'cadence':
        return (
          <span
            key={col}
            style={{ fontSize: `${Math.max(8.5, baseFontPx - 1.2)}px` }}
            className="w-[28px] shrink-0 text-right font-mono-tabular text-zinc-400 leading-none"
          >
            {riderExt.cadence ? `${riderExt.cadence}` : '—'}
          </span>
        );
      default:
        return null;
    }
  };

  const renderRiderItem = (entry: OrderedPelotonEntry) => {
    const { rider, direction } = entry;
    const isYou = direction === 'you';
    const isTeam = !isYou && rosterIds.has(rider.athleteId);
    const isWatched = !isYou && Boolean(rider.isWatching);
    const isStale = Boolean(rider.isStale);

    const highlightCls =
      isYou && settings.highlightYou
        ? 'bg-[#ff1f8e]/16 border-l-2 border-l-[#ff1f8e]'
        : isTeam && settings.highlightTeam
          ? 'bg-[#f97316]/[0.06] border-l-2 border-l-[#f97316]/80 hover:bg-white/[0.06]'
          : isWatched && settings.highlightWatched
            ? 'bg-[#f97316]/[0.08] border-l-2 border-l-[#f97316] hover:bg-white/[0.06]'
            : 'hover:bg-white/[0.05]';

    const horizontalWidthPx = Math.max(
      140,
      activeColumns.length * 46 + (settings.visibleColumns.name ? 70 : 0)
    );

    return (
      <button
        key={`${direction}-${rider.athleteId}`}
        type="button"
        onDoubleClick={() => !isYou && onWatchRider?.(rider.athleteId)}
        title={
          isYou
            ? `${rider.fullName} · YOU`
            : `${rider.fullName}${isTeam ? ' · Team' : ''}${isStale ? ' · Stale' : ''} · double-click to watch`
        }
        style={{
          height: `${effectiveRowH}px`,
          ...(settings.orientation === 'horizontal'
            ? { minWidth: `${horizontalWidthPx}px` }
            : {}),
        }}
        className={`no-drag flex items-center gap-1.5 border-b border-white/[0.06] px-1.5 text-left transition-colors ${
          settings.orientation === 'horizontal'
            ? 'shrink-0 border-r border-white/[0.07]'
            : 'w-full'
        } ${highlightCls} ${isStale ? 'opacity-50' : ''}`}
      >
        {settings.orientation === 'vertical' && (
          <span
            style={{ fontSize: `${Math.max(8, baseFontPx - 1.5)}px` }}
            className={`w-[18px] shrink-0 text-right font-mono-tabular leading-none ${
              isYou ? 'font-extrabold text-[#ff1f8e]' : 'text-zinc-500'
            }`}
          >
            {entry.position}
          </span>
        )}
        {activeColumns.map((col) => renderCell(col, entry))}
      </button>
    );
  };

  const chainBaseAvatarPx = settings.visibleColumns.avatar
    ? Math.min(48, Math.max(10, settings.avatarSizePx))
    : 12;
  const chainYouAvatarPx = settings.visibleColumns.avatar
    ? Math.min(54, Math.max(16, chainBaseAvatarPx + 8))
    : 16;
  const availVerticalPx = Math.max(
    64,
    panelSize.height - (settings.showHeader ? 28 : 8) - chainYouAvatarPx - 14
  );
  const chainNameH = Math.max(32, Math.floor(availVerticalPx * 0.52));
  const chainMetricsH = Math.max(32, Math.floor(availVerticalPx * 0.48));
  const chainLineTopPx = (settings.visibleColumns.name ? chainNameH + 4 : 4) + chainYouAvatarPx / 2;

  const renderChainNode = (entry: OrderedPelotonEntry) => {
    const { rider, direction } = entry;
    const isYou = direction === 'you';
    const isTeam = !isYou && rosterIds.has(rider.athleteId);
    const isThreat = !isYou && rider.wkg !== null && rider.wkg >= 4.5;
    const showPhoto = Boolean(settings.visibleColumns.avatar && rider.avatarUrl && !failedAvatars[rider.avatarUrl]);
    const displayName = stripTags(rider.fullName) || rider.fullName;
    const teamTag = extractTeamTag(rider.fullName);
    const riderExt = rider as FsNearbyRider & { countryCode?: string | number };
    const circlePx = isYou ? chainYouAvatarPx : chainBaseAvatarPx;
    const ringStyle =
      isYou && settings.highlightYou
        ? 'border-[3px] border-[#ff1f8e] shadow-[0_0_14px_rgba(255,31,142,0.75)] bg-[#1b0b22]'
        : isThreat || (isTeam && settings.highlightTeam)
          ? 'border-[2.5px] border-[#f97316] bg-zinc-900/90'
          : 'border-[2.5px] border-zinc-400/75 bg-zinc-900/85';

    return (
      <button
        key={`${direction}-${rider.athleteId}`}
        type="button"
        onClick={() => {
          if (!isYou) onWatchRider?.(rider.athleteId);
        }}
        title={`${rider.fullName} · ${Math.round(rider.powerW)}W${rider.wkg !== null ? ` · ${rider.wkg.toFixed(1)} W/kg` : ''}`}
        style={{ textShadow: '0 1px 4px rgba(0,0,0,0.95), 0 0 8px rgba(0,0,0,0.8)' }}
        className={`no-drag group/node relative z-10 flex shrink-0 flex-col items-center justify-start px-1 cursor-pointer focus:outline-none ${
          rider.isStale ? 'opacity-55' : ''
        }`}
      >
        {/* Vertical rider name above avatar */}
        {settings.visibleColumns.name && (
          <div
            style={{
              writingMode: 'vertical-rl',
              height: `${chainNameH}px`,
              maxHeight: `${chainNameH}px`,
              fontSize: `${Math.round(10.5 * settings.fontScale * 10) / 10}px`,
            }}
            className={`flex items-center justify-end gap-0.5 overflow-hidden text-ellipsis whitespace-nowrap leading-none tracking-tight ${
              isYou && settings.highlightYou ? 'font-extrabold text-white' : 'font-semibold text-zinc-100 group-hover/node:text-[#ff1f8e]'
            }`}
          >
            {settings.visibleColumns.flag && riderExt.countryCode ? (
              <span className="text-[8px] font-bold text-zinc-400">{String(riderExt.countryCode)}</span>
            ) : null}
            {settings.showTeamIndicator && (isTeam || teamTag) ? (
              <span className="text-[8px] font-bold text-[#f97316]">{teamTag ?? 'TM'}</span>
            ) : null}
            <span>{displayName}</span>
          </div>
        )}

        {/* Fixed-height avatar slot so connecting line stays dead-center */}
        <div
          style={{ height: `${chainYouAvatarPx}px` }}
          className="my-1 flex shrink-0 items-center justify-center"
        >
          <div
            style={{ width: `${circlePx}px`, height: `${circlePx}px` }}
            className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full transition-transform group-hover/node:scale-105 ${ringStyle}`}
          >
            {!settings.visibleColumns.avatar ? null : showPhoto ? (
              <img
                src={rider.avatarUrl!}
                alt=""
                draggable={false}
                onError={() => {
                  if (rider.avatarUrl) {
                    setFailedAvatars((prev) => ({ ...prev, [rider.avatarUrl!]: true }));
                  }
                }}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className={`font-extrabold ${isYou ? 'text-[12px] text-white' : 'text-[10px] text-zinc-200'}`}>
                {circlePx >= 20 ? getInitials(rider.fullName) : ''}
              </span>
            )}
          </div>
        </div>

        {/* Vertical rotated Power / W/kg / Gap / HR below avatar */}
        <div
          style={{
            writingMode: 'vertical-rl',
            transform: 'rotate(180deg)',
            height: `${chainMetricsH}px`,
            maxHeight: `${chainMetricsH}px`,
          }}
          className="flex flex-col items-end justify-start gap-0.5 font-mono-tabular leading-none whitespace-nowrap"
        >
          {(settings.visibleColumns.power || settings.visibleColumns.wkg) && (
            <div className="flex items-center gap-1 whitespace-nowrap">
              {settings.visibleColumns.power && (
                <span className={`text-[11px] font-extrabold whitespace-nowrap ${getPowerColorClass(rider.powerW)}`}>
                  {Number.isFinite(rider.powerW) ? `${Math.round(rider.powerW)}w` : '—'}
                </span>
              )}
              {settings.visibleColumns.wkg && (
                <span className={`text-[9px] font-bold whitespace-nowrap ${getWkgColorClass(rider.wkg)}`}>
                  {rider.wkg !== null ? `${rider.wkg.toFixed(1)}` : '—'}
                </span>
              )}
            </div>
          )}
          {(settings.visibleColumns.gap || (settings.visibleColumns.hr && rider.heartrate && rider.heartrate > 0)) && (
            <div className="flex items-center gap-1 whitespace-nowrap">
              {settings.visibleColumns.gap && (
                <span className={`text-[8.5px] font-bold whitespace-nowrap ${isYou ? 'text-[#ff1f8e]' : 'text-zinc-300'}`}>
                  {isYou ? '0s' : formatGapSec(rider.gapSec, direction === 'ahead')}
                </span>
              )}
              {settings.visibleColumns.hr && rider.heartrate && rider.heartrate > 0 ? (
                <span className="text-[8.5px] font-semibold whitespace-nowrap text-zinc-400">
                  {rider.heartrate}
                </span>
              ) : null}
            </div>
          )}
        </div>
      </button>
    );
  };

  const remainingBehind = Math.max(
    0,
    (telemetry.peloton?.behindCount ?? 0) - ordered.behind.length
  );
  const remainingAhead = Math.max(
    0,
    (telemetry.peloton?.aheadCount ?? 0) - ordered.ahead.length
  );
  const horizontalChain = [
    ...[...ordered.behind].reverse(),
    { rider: watchedRow, gapM: 0, direction: 'you' as const, position: 0 },
    ...ordered.ahead,
  ];

  return (
    <div
      ref={containerRef}
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}40` : 'transparent',
      }}
      className={`group relative overflow-hidden rounded-lg border select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      <HudWindowToolbar
        title={instanceId === 'default' ? 'Peloton Strip' : `Peloton (${instanceId})`}
        subtitle={`${totalNearby} live`}
        visible={showBar}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
        onRefresh={onRefresh ? handleRefresh : undefined}
        refreshing={refreshing}
        onClose={onClose}
        standaloneWindow={standaloneWindow}
        floating={!settingsOpen}
        borderColor={theme.borderColor}
        accentColor={theme.accentColor}
      />

      {settingsOpen && (
        <div
          data-hud-settings="1"
          className="z-20 max-h-[260px] shrink-0 space-y-2.5 overflow-y-auto border-b border-pink-500/35 bg-[#120616]/95 px-2.5 py-2 text-[10px] no-drag"
        >
          {/* Presets + Multi-window */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-bold uppercase text-amber-300 mr-1">Preset:</span>
              {(['compact', 'race', 'full_telemetry'] as PelotonPresetId[]).map((pid) => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => setSettings((cur) => applyPelotonPreset(cur, pid))}
                  className="cursor-pointer rounded border border-white/15 bg-white/5 px-2 py-0.5 font-semibold text-zinc-200 hover:border-pink-400 hover:text-white"
                >
                  {PELOTON_PRESETS[pid].label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {onWatchRider && (
                <>
                  <button
                    type="button"
                    onClick={() => onWatchRider('auto')}
                    className="cursor-pointer rounded border border-amber-400/50 bg-amber-500/15 px-1.5 py-0.5 font-bold text-amber-200"
                  >
                    Auto
                  </button>
                  <button
                    type="button"
                    onClick={() => onWatchRider('self')}
                    className="cursor-pointer rounded border border-pink-400/50 bg-pink-500/15 px-1.5 py-0.5 font-bold text-pink-200"
                  >
                    Me
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setSettings({ ...DEFAULT_PELOTON_WINDOW_SETTINGS });
                  resetTheme();
                }}
                className="cursor-pointer rounded border border-white/15 bg-white/5 px-2 py-0.5 font-semibold text-zinc-300 hover:border-pink-400 hover:text-white"
              >
                Restore Defaults
              </button>
              <button
                type="button"
                onClick={handleOpenNewWindow}
                title="Open another independent Peloton Rider Window"
                className="cursor-pointer inline-flex items-center gap-1 rounded border border-emerald-400/50 bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-200 hover:bg-emerald-500/25"
              >
                <Plus className="h-3 w-3" />
                <span>New Window</span>
              </button>
            </div>
          </div>

          {/* Layout Controls */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <label className="flex flex-col gap-0.5">
              <span className="text-zinc-400">Layout</span>
              <select
                value={settings.orientation}
                onChange={(e) =>
                  setSettings((c) => ({
                    ...c,
                    orientation: e.target.value as PelotonWindowSettings['orientation'],
                  }))
                }
                className="rounded border border-white/15 bg-black/50 px-1.5 py-0.5 text-zinc-100"
              >
                <option value="horizontal">Circular Chain (Horizontal)</option>
                <option value="vertical">Vertical Table</option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-zinc-400">Columns</span>
              <select
                value={String(settings.columnCount)}
                onChange={(e) => {
                  const v = e.target.value;
                  setSettings((c) => ({
                    ...c,
                    columnCount: v === 'auto' ? 'auto' : (Number(v) as 1 | 2 | 3 | 4),
                  }));
                }}
                className="rounded border border-white/15 bg-black/50 px-1.5 py-0.5 text-zinc-100"
              >
                <option value="auto">Auto ({autoLayout.columns})</option>
                <option value="1">1 Col</option>
                <option value="2">2 Cols</option>
                <option value="3">3 Cols</option>
                <option value="4">4 Cols</option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-zinc-400">Sort by</span>
              <select
                value={settings.sortBy}
                onChange={(e) =>
                  setSettings((c) => ({ ...c, sortBy: e.target.value as PelotonSortBy }))
                }
                className="rounded border border-white/15 bg-black/50 px-1.5 py-0.5 text-zinc-100"
              >
                <option value="position">Race Position</option>
                <option value="gap_abs">Closest Gap</option>
                <option value="power">Power (W)</option>
                <option value="wkg">W/kg</option>
                <option value="speed">Speed</option>
                <option value="name">Name</option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5">
              <span className="text-zinc-400">Density</span>
              <select
                value={settings.density}
                onChange={(e) =>
                  setSettings((c) => ({
                    ...c,
                    density: e.target.value as PelotonWindowSettings['density'],
                  }))
                }
                className="rounded border border-white/15 bg-black/50 px-1.5 py-0.5 text-zinc-100"
              >
                <option value="compact">Compact</option>
                <option value="expanded">Expanded</option>
              </select>
            </label>
          </div>

          {/* Sliders: Row Height, Spacing, Text Scale, Avatar Size, Max Riders */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <label className="flex items-center justify-between gap-1">
              <span className="text-zinc-300">Row H ({settings.rowHeightPx}px)</span>
              <input
                type="range"
                min={18}
                max={38}
                value={settings.rowHeightPx}
                onChange={(e) => setSettings((c) => ({ ...c, rowHeightPx: Number(e.target.value) }))}
                className="w-20 accent-pink-500"
              />
            </label>
            <label className="flex items-center justify-between gap-1">
              <span className="text-zinc-300">Spacing ({settings.rowGapPx}px)</span>
              <input
                type="range"
                min={0}
                max={8}
                value={settings.rowGapPx}
                onChange={(e) => setSettings((c) => ({ ...c, rowGapPx: Number(e.target.value) }))}
                className="w-20 accent-pink-500"
              />
            </label>
            <label className="flex items-center justify-between gap-1">
              <span className="text-zinc-300">Text ({settings.fontScale.toFixed(2)}x)</span>
              <input
                type="range"
                min={0.8}
                max={1.35}
                step={0.05}
                value={settings.fontScale}
                onChange={(e) => setSettings((c) => ({ ...c, fontScale: Number(e.target.value) }))}
                className="w-20 accent-pink-500"
              />
            </label>
            <label className="flex items-center justify-between gap-1">
              <span className="text-zinc-300">Avatar ({settings.avatarSizePx}px)</span>
              <input
                type="range"
                min={10}
                max={48}
                value={settings.avatarSizePx}
                onChange={(e) =>
                  setSettings((c) => ({ ...c, avatarSizePx: Number(e.target.value) }))
                }
                className="w-20 accent-pink-500"
              />
            </label>
            <label className="flex items-center justify-between gap-1">
              <span className="text-zinc-300">Behind ({settings.ridersBehind})</span>
              <input
                type="range"
                min={1}
                max={20}
                value={settings.ridersBehind}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setSettings((c) => ({ ...c, limitMode: 'manual', ridersBehind: v }));
                }}
                className="w-20 accent-pink-500"
              />
            </label>
            <label className="flex items-center justify-between gap-1">
              <span className="text-zinc-300">Ahead ({settings.ridersAhead})</span>
              <input
                type="range"
                min={1}
                max={20}
                value={settings.ridersAhead}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setSettings((c) => ({ ...c, limitMode: 'manual', ridersAhead: v }));
                }}
                className="w-20 accent-pink-500"
              />
            </label>
            <label className="flex items-center justify-between gap-1">
              <span className="text-zinc-300">Max ({settings.maxRiders})</span>
              <input
                type="range"
                min={4}
                max={80}
                step={2}
                value={settings.maxRiders}
                onChange={(e) => setSettings((c) => ({ ...c, maxRiders: Number(e.target.value) }))}
                className="w-20 accent-pink-500"
              />
            </label>
          </div>

          {/* Toggles: Header & Highlights */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {(
              [
                ['showHeader', 'Header'],
                ['highlightYou', 'YOU highlight'],
                ['highlightTeam', 'Team highlight'],
                ['highlightWatched', 'Watched highlight'],
                ['showTeamIndicator', 'TM badge'],
                ['showWatchedIndicator', 'W badge'],
                ['showAttackIndicator', 'ATK badge'],
              ] as Array<[keyof PelotonWindowSettings, string]>
            ).map(([k, lbl]) => (
              <label key={k} className="inline-flex cursor-pointer items-center gap-1 text-zinc-200">
                <input
                  type="checkbox"
                  checked={Boolean(settings[k])}
                  onChange={(e) => setSettings((c) => ({ ...c, [k]: e.target.checked }))}
                  className="h-3 w-3 accent-pink-500"
                />
                {lbl}
              </label>
            ))}
          </div>

          {/* Columns: Show/Hide + Reorder */}
          <div className="space-y-1 border-t border-white/10 pt-1.5">
            <div className="font-bold uppercase text-zinc-400">Columns (Show / Reorder)</div>
            <div className="flex flex-wrap gap-1.5">
              {settings.columnOrder.map((col, idx) => (
                <div
                  key={col}
                  className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5"
                >
                  <input
                    type="checkbox"
                    checked={settings.visibleColumns[col]}
                    onChange={(e) =>
                      setSettings((c) => ({
                        ...c,
                        visibleColumns: { ...c.visibleColumns, [col]: e.target.checked },
                      }))
                    }
                    className="h-3 w-3 accent-pink-500"
                  />
                  <span className="text-zinc-200">{PELOTON_COLUMN_LABELS[col]}</span>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() =>
                      setSettings((c) => ({
                        ...c,
                        columnOrder: movePelotonColumn(c.columnOrder, col, -1),
                      }))
                    }
                    className="cursor-pointer text-zinc-400 hover:text-white disabled:opacity-25"
                    title="Move earlier"
                  >
                    <ArrowUp className="h-2.5 w-2.5 -rotate-90" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === settings.columnOrder.length - 1}
                    onClick={() =>
                      setSettings((c) => ({
                        ...c,
                        columnOrder: movePelotonColumn(c.columnOrder, col, 1),
                      }))
                    }
                    className="cursor-pointer text-zinc-400 hover:text-white disabled:opacity-25"
                    title="Move later"
                  >
                    <ArrowDown className="h-2.5 w-2.5 -rotate-90" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Accent"
            showTopBarToggle={false}
            alwaysOnTop={standaloneWindow && isElectron ? alwaysOnTop : undefined}
            onTogglePin={
              standaloneWindow && isElectron
                ? async () => {
                    const next = !alwaysOnTop;
                    setAlwaysOnTop(next);
                    await window.electronOverlay?.setAlwaysOnTop(next);
                  }
                : undefined
            }
          />
        </div>
      )}

      {/* Optional Header + Pinned YOU Bar + Column Headers */}
      {settings.showHeader && (
        <div className="shrink-0 border-b border-white/[0.1]">
          <div className="flex items-center justify-between gap-1.5 border-b border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 text-[9px]">
            <span className="font-bold uppercase tracking-wider text-zinc-200 truncate">
              {instanceId === 'default' ? 'Peloton' : `Peloton (${instanceId})`} · {totalNearby}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setExpandedList((v) => !v)}
                className={`no-drag cursor-pointer rounded border px-1.5 py-[1px] text-[8px] font-bold uppercase tracking-wider transition-colors ${
                  expandedList
                    ? 'border-[#ff1f8e]/60 bg-[#ff1f8e]/20 text-pink-200'
                    : 'border-white/15 bg-black/30 text-zinc-300 hover:text-white'
                }`}
                title={expandedList ? 'Collapse to 5 ahead + 5 behind' : 'Expand full tracked leaderboard'}
              >
                {expandedList ? `5+5` : `All (${ordered.unified.length}/${totalNearby + 1})`}
              </button>
              <RefreshControlBar controller={refreshCtrl} dataType="telemetry" compact />
            </div>
          </div>
          {settings.orientation === 'vertical' && activeCols === 1 && (
            <div className="flex h-[16px] items-center gap-1.5 border-t border-white/[0.05] bg-white/[0.02] px-1.5 text-[8px] font-bold uppercase tracking-wider text-zinc-400">
              <span className="w-[18px] shrink-0 text-right">#</span>
              {activeColumns.map((col) => (
                <span
                  key={col}
                  className={
                    col === 'name'
                      ? 'min-w-0 flex-1 truncate'
                      : col === 'avatar'
                        ? 'shrink-0'
                        : col === 'gap'
                          ? 'w-[68px] shrink-0 text-right'
                          : col === 'distance'
                            ? 'w-[46px] shrink-0 text-right'
                            : col === 'power' || col === 'speed'
                              ? 'w-[38px] shrink-0 text-right'
                              : col === 'wkg' || col === 'hr' || col === 'cadence'
                                ? 'w-[28px] shrink-0 text-right'
                                : 'w-[20px] shrink-0 text-center'
                  }
                  style={col === 'avatar' ? { width: `${settings.avatarSizePx}px` } : undefined}
                >
                  {col === 'avatar' ? '' : col === 'cat' ? 'Cat' : col === 'wkg' ? 'W/kg' : col}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Horizontal Circular-Avatar Chain OR Vertical Leaderboard Table */}
      {settings.orientation === 'horizontal' ? (
        <div
          className="relative min-h-0 flex-1 flex items-center justify-center px-2 overflow-x-auto overflow-y-hidden"
          aria-label="Nearby riders"
        >
          {/* Left overflow count (+N BEHIND) */}
          <span
            style={{ textShadow: '0 1px 4px rgba(0,0,0,0.95)' }}
            className="shrink-0 pr-2 font-mono-tabular text-[10px] font-extrabold uppercase tracking-wider text-zinc-200"
          >
            +{remainingBehind} BEHIND
          </span>

          {/* Continuous horizontal connecting line + circular nodes */}
          <div className="relative flex items-center gap-0.5">
            <div
              style={{ top: `${chainLineTopPx}px` }}
              className="pointer-events-none absolute left-4 right-4 h-[2px] -translate-y-1/2 bg-white/35"
            />
            {horizontalChain.map((entry) => renderChainNode(entry))}
          </div>

          {/* Right overflow count (+N AHEAD) */}
          <span
            style={{ textShadow: '0 1px 4px rgba(0,0,0,0.95)' }}
            className="shrink-0 pl-2 font-mono-tabular text-[10px] font-extrabold uppercase tracking-wider text-[#f97316]"
          >
            +{remainingAhead} AHEAD
          </span>
        </div>
      ) : (
        <div
          style={{
            gridTemplateColumns: `repeat(${activeCols}, minmax(0, 1fr))`,
            gap: `${settings.rowGapPx}px`,
          }}
          className="min-h-0 flex-1 grid overflow-y-auto content-start"
          aria-label="Nearby riders"
        >
          {ordered.unified.map((e) => renderRiderItem(e))}
        </div>
      )}

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

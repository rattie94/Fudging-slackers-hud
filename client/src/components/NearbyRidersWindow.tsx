import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Gauge,
  Heart,
  MapPin,
  Search,
  X,
  Zap,
} from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { ZWIFT_POWERUPS, ZwiftPowerUpBadge } from './ZwiftPowerUps';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { formatMinSecSigned } from '../utils/format';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

interface NearbyRidersWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onWatchRider?: (target: 'auto' | 'self' | number) => void;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

type NearbyRider = NonNullable<ChaseTelemetry['nearby']>[number];
type RiderFilter = 'all' | 'ahead' | 'behind';

interface NearbyDisplaySettings {
  showAhead: boolean;
  showPosition: boolean;
  showBehind: boolean;
  showHeaderCount: boolean;
  showFilters: boolean;
  showGap: boolean;
  showAvatar: boolean;
  showPen: boolean;
  showPower: boolean;
  showWkg: boolean;
  showHeartRate: boolean;
  showSpeed: boolean;
  showDistance: boolean;
  showPowerUp: boolean;
  showFooter: boolean;
}

type NearbyDisplaySetting = keyof NearbyDisplaySettings;

const NEARBY_SETTINGS_STORAGE_KEY = 'fs-nearby-window-settings-v1';
const DEFAULT_NEARBY_SETTINGS: NearbyDisplaySettings = {
  showAhead: true,
  showPosition: true,
  showBehind: true,
  showHeaderCount: true,
  showFilters: true,
  showGap: true,
  showAvatar: true,
  showPen: true,
  showPower: true,
  showWkg: true,
  showHeartRate: true,
  showSpeed: true,
  showDistance: true,
  showPowerUp: true,
  showFooter: true,
};
const NEARBY_DISPLAY_OPTIONS: Array<{ key: NearbyDisplaySetting; label: string }> = [
  { key: 'showAhead', label: 'Ahead summary' },
  { key: 'showPosition', label: 'Position summary' },
  { key: 'showBehind', label: 'Behind summary' },
  { key: 'showHeaderCount', label: 'Nearby count in title' },
  { key: 'showFilters', label: 'Filters and search' },
  { key: 'showGap', label: 'Gap and time' },
  { key: 'showAvatar', label: 'Rider avatars' },
  { key: 'showPen', label: 'Pen badges' },
  { key: 'showPower', label: 'Power' },
  { key: 'showWkg', label: 'W/kg' },
  { key: 'showHeartRate', label: 'Heart rate' },
  { key: 'showSpeed', label: 'Speed' },
  { key: 'showDistance', label: 'Ride distance' },
  { key: 'showPowerUp', label: 'Active power-ups' },
  { key: 'showFooter', label: 'Rider count footer' },
];

const GAP_DEADBAND_M = 1.2;

function loadNearbyDisplaySettings(): NearbyDisplaySettings {
  try {
    const raw = localStorage.getItem(NEARBY_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_NEARBY_SETTINGS;
    const stored = JSON.parse(raw) as Partial<NearbyDisplaySettings>;
    return Object.fromEntries(
      Object.entries(DEFAULT_NEARBY_SETTINGS).map(([key, defaultValue]) => [
        key,
        typeof stored[key as NearbyDisplaySetting] === 'boolean'
          ? stored[key as NearbyDisplaySetting]
          : defaultValue,
      ])
    ) as NearbyDisplaySettings;
  } catch (error) {
    console.warn('Unable to load nearby window display settings', error);
    return DEFAULT_NEARBY_SETTINGS;
  }
}

function getSignedGapM(r: NearbyRider, refSpeedMps: number): number {
  if (r.isWatching) return 0;
  if (typeof r.gapMeters === 'number' && Number.isFinite(r.gapMeters) && r.gapMeters !== 0) {
    return r.gapMeters;
  }
  return -r.gapSec * refSpeedMps;
}
const SLOTS_AHEAD = 6;
const SLOTS_BEHIND = 6;

function getWkgColor(wkg: number | null): string {
  if (wkg === null) return 'text-zinc-400';
  if (wkg >= 4.2) return 'text-pink-400';
  if (wkg >= 3.2) return 'text-amber-300';
  if (wkg >= 2.2) return 'text-emerald-300';
  return 'text-sky-300';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  return `${Array.from(parts[0])[0] ?? ''}${Array.from(parts[parts.length - 1])[0] ?? ''}`.toUpperCase();
}

function formatGapDistance(meters: number, imperial: boolean): string {
  if (imperial) {
    const feet = Math.round(meters * 3.28084);
    if (feet <= 2) return '<3ft';
    if (feet >= 5280) return `${(feet / 5280).toFixed(1)}mi`;
    return `${feet}ft`;
  }
  if (meters < 1) return '<1m';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.round(meters)}m`;
}

function formatRideDistance(km: number, imperial: boolean): string {
  return imperial ? `${(km * 0.621371).toFixed(1)}mi` : `${km.toFixed(1)}km`;
}

function formatSpeed(kmh: number, imperial: boolean): string {
  return imperial ? `${Math.round(kmh * 0.621371)}mph` : `${Math.round(kmh)}km/h`;
}

export const NearbyRidersWindow: React.FC<NearbyRidersWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onWatchRider,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [displaySettings, setDisplaySettings] = useState(loadNearbyDisplaySettings);
  const [refreshing, setRefreshing] = useState(false);
  const [riderFilter, setRiderFilter] = useState<RiderFilter>('all');
  const [searchText, setSearchText] = useState('');
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);

  const { theme, updateTheme, resetTheme } = usePanelTheme('nearby', {
    bgColor: '#120616',
    bgOpacity: 0,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: true,
  });

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(NEARBY_SETTINGS_STORAGE_KEY, JSON.stringify(displaySettings));
    } catch (error) {
      console.warn('Unable to save nearby window display settings', error);
    }
  }, [displaySettings]);

  const prevOrderRef = useRef<number[]>([]);
  const lastWatchedIdRef = useRef<number | null>(null);

  const rawRiders = telemetry.nearby ?? [];
  const refSpeedMps = Math.max(5, (telemetry.watching.state.speed || 32) / 3.6);

  const stabilizedWindow = useMemo(() => {
    if (rawRiders.length === 0) {
      prevOrderRef.current = [];
      return [];
    }

    const currentWatched = rawRiders.find((r) => Boolean(r.isWatching))?.athleteId ?? null;
    if (currentWatched !== lastWatchedIdRef.current) {
      lastWatchedIdRef.current = currentWatched;
      prevOrderRef.current = [];
    }

    const signedMap = new Map<number, number>(
      rawRiders.map((r) => [r.athleteId, getSignedGapM(r, refSpeedMps)])
    );
    const rawSorted = [...rawRiders].sort(
      (a, b) => (signedMap.get(b.athleteId) ?? 0) - (signedMap.get(a.athleteId) ?? 0)
    );
    const riderById = new Map<number, NearbyRider>(
      rawSorted.map((r) => [r.athleteId, r])
    );

    const ordered: NearbyRider[] = prevOrderRef.current
      .map((id) => riderById.get(id))
      .filter((r): r is NearbyRider => Boolean(r));

    const seenIds = new Set(ordered.map((r) => r.athleteId));
    for (const r of rawSorted) {
      const rGap = signedMap.get(r.athleteId) ?? 0;
      if (!seenIds.has(r.athleteId)) {
        const insertIdx = ordered.findIndex((item) => (signedMap.get(item.athleteId) ?? 0) < rGap);
        if (insertIdx === -1) ordered.push(r);
        else ordered.splice(insertIdx, 0, r);
      }
    }

    let swapped = true;
    let guard = 0;
    while (swapped && guard < ordered.length * 2) {
      swapped = false;
      guard++;
      for (let i = 0; i < ordered.length - 1; i++) {
        const ahead = ordered[i];
        const behind = ordered[i + 1];
        const aheadM = signedMap.get(ahead.athleteId) ?? 0;
        const behindM = signedMap.get(behind.athleteId) ?? 0;
        if (behindM > aheadM + GAP_DEADBAND_M) {
          ordered[i] = behind;
          ordered[i + 1] = ahead;
          swapped = true;
        }
      }
    }

    prevOrderRef.current = ordered.map((r) => r.athleteId);

    const activeIdx = ordered.findIndex((r) => Boolean(r.isWatching));
    if (activeIdx === -1) {
      return ordered.slice(0, SLOTS_AHEAD + SLOTS_BEHIND + 1);
    }

    const start = Math.max(0, activeIdx - SLOTS_AHEAD);
    const end = Math.min(ordered.length, activeIdx + SLOTS_BEHIND + 1);
    return ordered.slice(start, end);
  }, [rawRiders, telemetry.watching.state.speed]);

  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const prevTopsRef = useRef<Map<number, number>>(new Map());

  useLayoutEffect(() => {
    const nextTops = new Map<number, number>();
    rowRefs.current.forEach((el, id) => {
      const rect = el.getBoundingClientRect();
      nextTops.set(id, rect.top);

      const prevTop = prevTopsRef.current.get(id);
      if (prevTop !== undefined) {
        const deltaY = prevTop - rect.top;
        if (Math.abs(deltaY) > 1 && Math.abs(deltaY) < 220) {
          el.style.transition = 'none';
          el.style.transform = `translateY(${deltaY}px)`;
          requestAnimationFrame(() => {
            el.style.transition = 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)';
            el.style.transform = '';
          });
        }
      }
    });
    prevTopsRef.current = nextTops;
  }, [stabilizedWindow]);

  useEffect(() => {
    const activeIds = new Set(stabilizedWindow.map((r) => r.athleteId));
    rowRefs.current.forEach((_, id) => {
      if (!activeIds.has(id)) {
        rowRefs.current.delete(id);
        prevTopsRef.current.delete(id);
      }
    });
  }, [stabilizedWindow]);

  const activeIdx = stabilizedWindow.findIndex((r) => Boolean(r.isWatching));
  const riderRows = stabilizedWindow.map((rider, index) => {
    const gapM = getSignedGapM(rider, refSpeedMps);
    return {
      rider,
      index,
      gapM,
      isActive: Boolean(rider.isWatching),
      isAhead: activeIdx >= 0 ? index < activeIdx : gapM >= 0,
    };
  });
  const aheadRows = riderRows.filter((row) => !row.isActive && row.isAhead);
  const behindRows = riderRows.filter((row) => !row.isActive && !row.isAhead);
  const rawPositions = rawRiders
    .filter((rider) => !rider.isWatching)
    .map((rider) => ({ rider, gapM: getSignedGapM(rider, refSpeedMps) }));
  const nearestAheadM = rawPositions
    .filter((row) => row.gapM > 0)
    .reduce<number | null>(
      (nearest, row) => (nearest === null ? row.gapM : Math.min(nearest, row.gapM)),
      null
    );
  const nearestBehindM = rawPositions
    .filter((row) => row.gapM < 0)
    .reduce<number | null>(
      (nearest, row) => (nearest === null ? Math.abs(row.gapM) : Math.min(nearest, Math.abs(row.gapM))),
      null
    );
  const totalNearby = telemetry.peloton?.totalNearby ?? rawRiders.length;
  const totalInWorld = telemetry.peloton?.totalInWorld;
  const aheadCount =
    telemetry.peloton?.aheadCount ?? rawPositions.filter((row) => row.gapM > 0).length;
  const behindCount =
    telemetry.peloton?.behindCount ?? rawPositions.filter((row) => row.gapM < 0).length;
  const nearbyPosition = totalNearby > 0 ? aheadCount + 1 : null;
  const query = searchText.trim().toLowerCase();
  const filteredRows = riderRows.filter(({ rider, isActive, isAhead }) => {
    if (riderFilter === 'ahead' && (isActive || !isAhead)) return false;
    if (riderFilter === 'behind' && (isActive || isAhead)) return false;
    if (!query) return true;
    return rider.fullName.toLowerCase().includes(query) || rider.pen.toLowerCase().includes(query);
  });
  const filters: Array<{ id: RiderFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: riderRows.length },
    { id: 'ahead', label: 'Ahead', count: aheadRows.length },
    { id: 'behind', label: 'Behind', count: behindRows.length },
  ];

  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = !isObs;
  const showResizeGrip = !isObs && (barOpen || settingsOpen);
  const summaryCardCount =
    Number(displaySettings.showAhead) +
    Number(displaySettings.showPosition) +
    Number(displaySettings.showBehind);
  const summaryGridClass =
    summaryCardCount === 3
      ? 'grid-cols-3'
      : summaryCardCount === 2
        ? 'grid-cols-2'
        : 'grid-cols-1';

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
        boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)',
      }}
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      <HudWindowToolbar
        title="Zwifters Nearby"
        subtitle={displaySettings.showHeaderCount ? `${totalNearby} nearby` : undefined}
        visible={showBar}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
        onRefresh={onRefresh ? handleRefresh : undefined}
        refreshing={refreshing}
        onClose={onClose}
        standaloneWindow={standaloneWindow}
        borderColor={theme.borderColor}
        accentColor={theme.accentColor}
      />

      {summaryCardCount > 0 && (
        <div
          className={`grid ${summaryGridClass} gap-1.5 overflow-hidden px-2 transition-all duration-200 ease-out ${
            theme.autoHideHeader && !settingsOpen
              ? 'max-h-0 pt-0 pb-0 opacity-0 group-hover:max-h-24 group-hover:pt-2 group-hover:pb-1 group-hover:opacity-100'
              : 'max-h-24 pt-2 pb-1 opacity-100'
          }`}
        >
          {displaySettings.showAhead && (
            <div className="min-w-0 rounded-lg border border-amber-400/20 bg-amber-500/[0.07] px-2 py-1.5">
              <div className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-amber-300">
                <ArrowUpRight className="h-3 w-3" />
                Ahead
              </div>
              <div className="mt-0.5 flex items-baseline justify-between gap-1">
                <span className="font-mono-tabular text-lg font-black leading-none text-white">
                  {aheadCount}
                </span>
                <span className="truncate text-[9px] font-semibold text-amber-100/70">
                  {nearestAheadM === null
                    ? 'clear'
                    : `${formatGapDistance(nearestAheadM, isImp)} closest`}
                </span>
              </div>
            </div>
          )}
          {displaySettings.showPosition && (
            <div
              title={
                nearbyPosition === null
                  ? 'Position unavailable'
                  : `Position among ${totalNearby} detected nearby riders`
              }
              className="min-w-0 rounded-lg border border-sky-400/25 bg-sky-500/[0.09] px-2 py-1.5"
            >
              <div className="text-[9px] font-black uppercase tracking-wider text-sky-300">
                Position
              </div>
              <div className="mt-0.5 truncate text-[11px] font-extrabold leading-tight text-white">
                {telemetry.watching.fullName}
              </div>
              <div className="mt-0.5 flex items-center gap-2 font-mono-tabular text-[9px] font-semibold text-sky-100/75">
                <span>
                  {nearbyPosition === null ? '— / —' : `${nearbyPosition} / ${totalNearby}`}
                </span>
                <span>{Math.round(telemetry.watching.state.power)} W</span>
              </div>
            </div>
          )}
          {displaySettings.showBehind && (
            <div className="min-w-0 rounded-lg border border-emerald-400/20 bg-emerald-500/[0.07] px-2 py-1.5">
              <div className="flex items-center gap-1 text-[9px] font-black uppercase tracking-wider text-emerald-300">
                <ArrowDownRight className="h-3 w-3" />
                Behind
              </div>
              <div className="mt-0.5 flex items-baseline justify-between gap-1">
                <span className="font-mono-tabular text-lg font-black leading-none text-white">
                  {behindCount}
                </span>
                <span className="truncate text-[9px] font-semibold text-emerald-100/70">
                  {nearestBehindM === null
                    ? 'clear'
                    : `${formatGapDistance(nearestBehindM, isImp)} closest`}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {settingsOpen && !isObs && (
        <div
          data-hud-settings="1"
          className="p-2 border-b border-pink-500/30 bg-[#120616]/95 space-y-2 no-drag"
        >
          <div>
            <div className="mb-1 text-[10px] font-bold uppercase text-pink-300">
              Show in window
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              {NEARBY_DISPLAY_OPTIONS.map(({ key, label }) => (
                <label
                  key={key}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] font-semibold text-zinc-200"
                >
                  <input
                    type="checkbox"
                    checked={displaySettings[key]}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setDisplaySettings((current) => ({
                        ...current,
                        [key]: checked,
                      }));
                      if (key === 'showFilters' && !checked) {
                        setRiderFilter('all');
                        setSearchText('');
                      }
                    }}
                    className="h-3.5 w-3.5 accent-pink-500"
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
          {onWatchRider && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="font-bold uppercase text-pink-300">Watch Target:</span>
              <button
                type="button"
                onClick={() => onWatchRider('auto')}
                className="cursor-pointer rounded border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 font-bold text-amber-200 hover:border-amber-400"
              >
                Auto (Follow Zwift View)
              </button>
              <button
                type="button"
                onClick={() => onWatchRider('self')}
                className="cursor-pointer rounded border border-pink-400/50 bg-pink-500/15 px-2 py-0.5 font-bold text-pink-200 hover:border-pink-400"
              >
                Watch Me
              </button>
            </div>
          )}
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Highlight"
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

      {displaySettings.showFilters && (
        <div className="flex items-center gap-1.5 px-2 pb-1.5">
          <div
            role="tablist"
            aria-label="Filter nearby riders"
            className="flex shrink-0 items-center gap-1 rounded-lg border border-white/10 bg-black/30 p-0.5"
          >
            {filters.map(({ id, label, count }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={riderFilter === id}
                onClick={() => setRiderFilter(id)}
                className={`no-drag cursor-pointer rounded-md px-2 py-1 text-[9px] font-extrabold uppercase tracking-wide transition ${
                  riderFilter === id
                    ? 'bg-pink-500/20 text-pink-100 shadow-[inset_0_0_0_1px_rgba(244,114,182,0.35)]'
                    : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                }`}
              >
                {label} <span className="ml-0.5 font-mono-tabular opacity-70">{count}</span>
              </button>
            ))}
          </div>
          <label className="relative flex min-w-0 flex-1 items-center">
            <Search className="pointer-events-none absolute left-2 h-3 w-3 text-zinc-500" />
            <input
              type="search"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder="Find a rider or pen"
              aria-label="Find a nearby rider or pen"
              className="no-drag h-7 w-full rounded-lg border border-white/10 bg-black/30 pl-7 pr-7 text-[10px] text-white placeholder:text-zinc-500 focus:border-pink-400/50 focus:outline-none"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                aria-label="Clear rider search"
                className="no-drag absolute right-1 rounded p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </label>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="divide-y divide-white/[0.07]">
          {stabilizedWindow.length === 0 ? (
            <div
              style={{ textShadow }}
              className="px-3 py-8 text-center text-xs text-zinc-300 font-mono-tabular"
            >
              Scanning for riders around {telemetry.watching.fullName}...
            </div>
          ) : filteredRows.length === 0 ? (
            <div
              style={{ textShadow }}
              className="px-3 py-8 text-center text-xs text-zinc-300 font-mono-tabular"
            >
              No riders match this view.
            </div>
          ) : (
            filteredRows.map(({ rider, gapM, isActive, isAhead }) => {
              const pu = displaySettings.showPowerUp ? (rider.activePowerUp ?? null) : null;
              const puMeta = pu ? ZWIFT_POWERUPS[pu.id] : null;
              const puPct =
                pu && pu.durationSec > 0
                  ? Math.max(0, Math.min(100, (pu.remainingSec / pu.durationSec) * 100))
                  : 0;
              const showAvatar =
                displaySettings.showAvatar &&
                Boolean(rider.avatarUrl && !failedAvatars[rider.avatarUrl]);
              return (
                <button
                  key={rider.athleteId}
                  ref={(el) => {
                    if (el) rowRefs.current.set(rider.athleteId, el);
                    else rowRefs.current.delete(rider.athleteId);
                  }}
                  type="button"
                  onDoubleClick={() => !isActive && onWatchRider?.(rider.athleteId)}
                  title={
                    pu && puMeta
                      ? `${rider.fullName} — Using ${puMeta.name} (${Math.ceil(pu.remainingSec)}s left)`
                      : isActive
                        ? 'Currently watching'
                        : 'Double-click to watch rider'
                  }
                  style={
                    puMeta
                      ? {
                          backgroundColor: `${puMeta.bgTo}30`,
                          borderLeftColor: puMeta.border,
                        }
                      : isActive
                        ? {
                            backgroundColor: `${theme.accentColor}30`,
                            borderLeftColor: theme.accentColor,
                          }
                        : undefined
                  }
                  className={`group/rider no-drag relative grid w-full grid-cols-[66px_minmax(0,1fr)] items-center gap-2 overflow-hidden px-2.5 py-2 text-left transition-colors hover:bg-white/[0.04] ${
                    isActive || puMeta ? 'border-l-[3px]' : 'border-l-[3px] border-l-transparent'
                  }`}
                >
                  {pu && puMeta && (
                    <div
                      style={{
                        width: `${puPct}%`,
                        background: `linear-gradient(90deg, ${puMeta.bgFrom}b8 0%, ${puMeta.bgTo}85 100%)`,
                        borderRight: `2px solid ${puMeta.border}`,
                        boxShadow: `inset 0 0 14px ${puMeta.border}45`,
                      }}
                      className="pointer-events-none absolute inset-y-0 left-0 z-0 transition-[width] duration-300 ease-linear"
                    />
                  )}

                  <div className="relative z-10 flex min-w-0 flex-col items-start gap-0.5">
                    <div
                      className={`flex items-center gap-1 text-[8px] font-black uppercase tracking-wider ${
                        isActive ? 'text-sky-200' : isAhead ? 'text-amber-300' : 'text-emerald-300'
                      }`}
                    >
                      {isActive ? (
                        <span className="h-1.5 w-1.5 rounded-full bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.9)]" />
                      ) : isAhead ? (
                        <ArrowUpRight className="h-3 w-3" />
                      ) : (
                        <ArrowDownRight className="h-3 w-3" />
                      )}
                      {isActive ? 'You' : isAhead ? 'Ahead' : 'Behind'}
                    </div>
                    {displaySettings.showGap && (
                      <>
                        <span
                          className={`font-mono-tabular text-[13px] font-black leading-none ${
                            isActive ? 'text-white' : 'text-zinc-100'
                          }`}
                        >
                          {isActive ? 'LIVE' : formatGapDistance(Math.abs(gapM), isImp)}
                        </span>
                        {!isActive && (
                          <span className="font-mono-tabular text-[9px] font-semibold leading-none text-zinc-400">
                            {formatMinSecSigned(rider.gapSec)}
                          </span>
                        )}
                      </>
                    )}
                    {pu && puMeta && (
                      <span
                        title={`Active power-up: ${puMeta.name}`}
                        className="mt-0.5 inline-flex max-w-full items-center gap-0.5 rounded bg-black/30 px-1 py-0.5"
                      >
                        <ZwiftPowerUpBadge id={pu.id} size={14} />
                        <span className="truncate text-[8px] font-extrabold text-white">
                          {puMeta.name}
                        </span>
                        <span className="shrink-0 font-mono-tabular text-[8px] font-black text-white">
                          {Math.ceil(pu.remainingSec)}s
                        </span>
                      </span>
                    )}
                  </div>

                  <div className="relative z-10 min-w-0">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {displaySettings.showAvatar && (
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-slate-700 text-[8px] font-black text-white shadow-sm">
                          {showAvatar ? (
                            <img
                              src={rider.avatarUrl!}
                              alt=""
                              draggable={false}
                              onError={() => {
                                if (rider.avatarUrl) {
                                  setFailedAvatars((previous) => ({
                                    ...previous,
                                    [rider.avatarUrl!]: true,
                                  }));
                                }
                              }}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            getInitials(rider.fullName)
                          )}
                        </span>
                      )}
                      <span
                        className={`min-w-0 flex-1 truncate font-sans text-[11px] font-extrabold leading-tight ${
                          puMeta || isActive ? 'text-white' : theme.textColor
                        }`}
                      >
                        {rider.fullName}
                      </span>
                      {displaySettings.showPen && rider.pen && (
                        <span className="shrink-0 rounded border border-white/10 bg-black/25 px-1 py-0.5 font-mono-tabular text-[8px] font-bold text-zinc-300">
                          {rider.pen}
                        </span>
                      )}
                      {!isActive && onWatchRider && (
                        <span className="shrink-0 text-[8px] font-extrabold uppercase tracking-wide text-pink-200 opacity-0 transition-opacity group-hover/rider:opacity-100">
                          Follow
                        </span>
                      )}
                    </div>
                    {(displaySettings.showPower ||
                      displaySettings.showWkg ||
                      displaySettings.showHeartRate ||
                      displaySettings.showSpeed ||
                      displaySettings.showDistance) && (
                      <div className="mt-1.5 flex min-w-0 items-center gap-x-2.5 overflow-hidden font-mono-tabular text-[9px] leading-none">
                        {displaySettings.showPower && (
                          <span
                            className="inline-flex shrink-0 items-center gap-0.5 font-black text-white"
                            title="Power"
                          >
                            <Zap className="h-2.5 w-2.5 text-amber-300" />
                            {Math.round(rider.powerW)}W
                          </span>
                        )}
                        {displaySettings.showWkg && (
                          <span
                            className={`shrink-0 font-bold ${puMeta ? 'text-white' : getWkgColor(rider.wkg)}`}
                            title="Power per kilogram"
                          >
                            {rider.wkg !== null ? `${rider.wkg.toFixed(1)} W/kg` : '— W/kg'}
                          </span>
                        )}
                        {displaySettings.showHeartRate && (
                          <span
                            className="inline-flex shrink-0 items-center gap-0.5 text-pink-200"
                            title="Heart rate"
                          >
                            <Heart className="h-2.5 w-2.5 fill-pink-400 text-pink-400" />
                            {rider.heartrate ?? '—'}
                          </span>
                        )}
                        {displaySettings.showSpeed && (
                          <span
                            className="inline-flex shrink-0 items-center gap-0.5 text-cyan-200"
                            title="Speed"
                          >
                            <Gauge className="h-2.5 w-2.5" />
                            {formatSpeed(rider.speedKmh, isImp)}
                          </span>
                        )}
                        {displaySettings.showDistance && (
                          <span
                            className="inline-flex shrink-0 items-center gap-0.5 text-zinc-300"
                            title="Ride distance"
                          >
                            <MapPin className="h-2.5 w-2.5" />
                            {formatRideDistance(rider.distanceKm, isImp)}
                          </span>
                        )}
                      </div>
                    )}
                    {pu && puMeta && (
                      <div className="mt-1 text-[8px] font-semibold text-white/85">
                        Active now · {puMeta.name} · {Math.ceil(pu.remainingSec)}s remaining
                      </div>
                    )}
                  </div>
                </button>
              );
            })
          )}
        {rawRiders.length > 0 &&
          rawRiders.length <= 3 &&
          !telemetry.hasMonitorAccount &&
          !telemetry.sourceLabel.includes('Relay (') && (
          <div
            style={{ textShadow }}
            className="px-2.5 py-2 text-center text-[10px] text-pink-200/80 font-mono-tabular"
          >
            Add a free Monitor Account in Settings for full live peloton
          </div>
        )}
        {rawRiders.length <= 1 && telemetry.sourceLabel.includes('Relay (syncing)') && (
          <div
            style={{ textShadow }}
            className="px-2.5 py-2 text-center text-[10px] text-cyan-200/85 font-mono-tabular"
          >
            Syncing Monitor Relay for live peloton…
          </div>
        )}
        </div>
      </div>

      {displaySettings.showFooter && (
        <div
          style={{
            backgroundColor: noBg
              ? 'rgba(20, 6, 27, 0.78)'
              : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 16)),
            borderColor: `${theme.borderColor}45`,
            color: theme.accentColor,
            textShadow,
          }}
          className="border-t px-2.5 py-1 text-center text-[11px] font-black font-mono-tabular tracking-wide"
        >
          {totalInWorld && totalInWorld > totalNearby
            ? `${filteredRows.length} shown · ${totalNearby} nearby · ${totalInWorld.toLocaleString()} in world`
            : `${filteredRows.length} shown · ${totalNearby} riders nearby`}
        </div>
      )}

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showResizeGrip} />
    </div>
  );
};
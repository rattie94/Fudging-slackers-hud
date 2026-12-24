import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ChaseTelemetry, FsNearbyRider } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { getReadableTextShadow, hexToRgba, useGlobalHudPrefs, usePanelTheme } from '../utils/panelTheme';

interface PelotonStripSettings {
  showGap: boolean;
  showPower: boolean;
  showHeartRate: boolean;
  showSpeed: boolean;
  ridersPerSide: number;
}

type StripField = 'showGap' | 'showPower' | 'showHeartRate' | 'showSpeed';

const SETTINGS_STORAGE_KEY = 'fs-peloton-strip-settings-v1';
const DEFAULT_STRIP_SETTINGS: PelotonStripSettings = {
  showGap: true,
  showPower: true,
  showHeartRate: true,
  showSpeed: true,
  ridersPerSide: 4,
};
const RIDER_CARD_WIDTH = 94;
const RIDER_CARD_GAP = 6;

interface PelotonRadarWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onWatchRider?: (target: 'auto' | 'self' | number) => void;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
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

function getShortLabel(name: string): string {
  const parts = stripTags(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0) return name.slice(0, 11);
  if (parts.length === 1) return parts[0].slice(0, 11);
  return `${parts[0]} ${Array.from(parts[parts.length - 1])[0]}.`.slice(0, 13);
}

function formatGapMeters(meters: number, imperial: boolean): string {
  if (imperial) {
    const ft = Math.round(meters * 3.28084);
    if (ft <= 2) return '<3ft';
    if (ft >= 5280) return `${(ft / 5280).toFixed(1)}mi`;
    return `${ft}ft`;
  }
  if (meters <= 0.9) return '<1m';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.round(meters)}m`;
}

function getSignedGapM(rider: FsNearbyRider, refSpeedMps: number): number {
  if (rider.isWatching) return 0;
  if (typeof rider.gapMeters === 'number' && Number.isFinite(rider.gapMeters) && rider.gapMeters !== 0) {
    return rider.gapMeters;
  }
  return -rider.gapSec * refSpeedMps;
}

function getWkgColorClass(wkg: number | null): string {
  if (wkg === null) return 'text-zinc-400';
  if (wkg >= 4.2) return 'text-pink-300';
  if (wkg >= 3.2) return 'text-amber-300';
  if (wkg >= 2.2) return 'text-emerald-300';
  return 'text-sky-300';
}

function loadStripSettings(): PelotonStripSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_STRIP_SETTINGS;
    const stored = JSON.parse(raw) as Partial<PelotonStripSettings>;
    return {
      showGap: typeof stored.showGap === 'boolean' ? stored.showGap : DEFAULT_STRIP_SETTINGS.showGap,
      showPower:
        typeof stored.showPower === 'boolean' ? stored.showPower : DEFAULT_STRIP_SETTINGS.showPower,
      showHeartRate:
        typeof stored.showHeartRate === 'boolean'
          ? stored.showHeartRate
          : DEFAULT_STRIP_SETTINGS.showHeartRate,
      showSpeed:
        typeof stored.showSpeed === 'boolean' ? stored.showSpeed : DEFAULT_STRIP_SETTINGS.showSpeed,
      ridersPerSide:
        typeof stored.ridersPerSide === 'number' && Number.isFinite(stored.ridersPerSide)
          ? Math.max(1, Math.min(8, Math.round(stored.ridersPerSide)))
          : DEFAULT_STRIP_SETTINGS.ridersPerSide,
    };
  } catch {
    return DEFAULT_STRIP_SETTINGS;
  }
}

export const PelotonRadarWindow: React.FC<PelotonRadarWindowProps> = ({
  telemetry, standaloneWindow = false, onWatchRider, onRefresh, onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [stripSettings, setStripSettings] = useState<PelotonStripSettings>(loadStripSettings);
  const [refreshing, setRefreshing] = useState(false);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const stripRef = useRef<HTMLDivElement>(null);
  const [stripWidth, setStripWidth] = useState(() => window.innerWidth || 790);
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';
  const { theme, updateTheme, resetTheme } = usePanelTheme('packradar', {
    bgColor: '#120616', bgOpacity: 0, borderColor: '#ff1f8e',
    accentColor: '#f5b700', textColor: '#ffffff', showBorders: false, autoHideHeader: true,
  });

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(stripSettings));
    } catch {
      // Ignore unavailable browser storage; settings still apply for this session.
    }
  }, [stripSettings]);

  useEffect(() => {
    const element = stripRef.current;
    if (!element) return;
    const measure = () => {
      const nextWidth = element.getBoundingClientRect().width;
      if (nextWidth > 0) setStripWidth(nextWidth);
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    if (settingsOpen) {
      void window.electronOverlay?.resizeSelf(null, 300);
    }
  }, [settingsOpen, standaloneWindow, isElectron]);

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try { await onRefresh(); } finally { setTimeout(() => setRefreshing(false), 350); }
  };

  const nearby = telemetry.nearby ?? [];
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
  const hasWatchedRider = nearby.some(
    (r) => r.isWatching || r.athleteId === telemetry.watching.id
  );
  const ridersByPosition = useMemo(() => {
    const positioned = nearby
      .filter((r) => !r.isWatching && r.athleteId !== telemetry.watching.id)
      .map((r) => ({ rider: r, gapM: getSignedGapM(r, refSpeedMps) }));
    return {
      ahead: positioned
        .filter((entry) => entry.gapM >= 0)
        .sort((a, b) => a.gapM - b.gapM),
      behind: positioned
        .filter((entry) => entry.gapM < 0)
        .sort((a, b) => b.gapM - a.gapM),
    };
  }, [nearby, refSpeedMps, telemetry.watching.id]);
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = barOpen || settingsOpen;

  const totalNearby =
    telemetry.peloton?.totalNearby ?? Math.max(0, nearby.length - (hasWatchedRider ? 1 : 0));
  const cardCapacity = Math.max(
    1,
    Math.floor(
      ((stripWidth - 16 - 12 - RIDER_CARD_WIDTH) / 2 + RIDER_CARD_GAP) /
        (RIDER_CARD_WIDTH + RIDER_CARD_GAP)
    )
  );
  const visiblePerSide = Math.min(stripSettings.ridersPerSide, cardCapacity);
  const behindVisible = ridersByPosition.behind.slice(0, visiblePerSide);
  const aheadVisible = ridersByPosition.ahead.slice(0, visiblePerSide);
  const extraBehind = Math.max(0, ridersByPosition.behind.length - behindVisible.length);
  const extraAhead = Math.max(0, ridersByPosition.ahead.length - aheadVisible.length);

  const renderRiderCard = (rider: FsNearbyRider, gapM: number, isWatching = false) => {
    const shortName = getShortLabel(rider.fullName);
    const showPhoto = Boolean(rider.avatarUrl && !failedAvatars[rider.avatarUrl]);
    const isAhead = gapM >= 0;
    const absoluteGap = Math.abs(gapM);
    return (
      <button
        key={rider.athleteId}
        type="button"
        onDoubleClick={() => !isWatching && onWatchRider?.(rider.athleteId)}
        title={
          isWatching
            ? `${rider.fullName} · currently watching`
            : `${rider.fullName} · ${formatGapMeters(absoluteGap, isImp)} ${
                isAhead ? 'ahead' : 'behind'
              } · double-click to watch`
        }
        className={`no-drag group/rider relative flex h-[76px] w-[94px] shrink-0 flex-col justify-center overflow-hidden rounded-lg border border-t-2 px-2 py-1 text-left transition-colors ${
          isWatching
            ? 'border-sky-300/70 border-t-sky-300 bg-gradient-to-b from-sky-500/20 to-slate-950/90 shadow-[0_0_14px_rgba(56,189,248,0.2)]'
            : `border-white/10 bg-gradient-to-b from-white/[0.07] to-slate-950/85 hover:border-white/25 ${
                isAhead ? 'border-t-amber-400/70' : 'border-t-emerald-400/70'
              }`
        }`}
      >
        <div className="flex min-w-0 items-center gap-1">
          <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/20 bg-slate-700 text-[7px] font-black text-white">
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
          <span
            className={`min-w-0 truncate text-[10px] font-extrabold leading-none ${
              isWatching ? 'text-sky-100' : 'text-zinc-100'
            }`}
          >
            {isWatching ? 'YOU' : shortName}
          </span>
        </div>
        {stripSettings.showGap && (
          <div
            className={`mt-1 truncate font-mono-tabular text-[9px] font-black uppercase leading-none ${
              isWatching ? 'text-sky-200' : isAhead ? 'text-amber-300' : 'text-emerald-300'
            }`}
          >
            {isWatching
              ? 'WATCHING'
              : `${formatGapMeters(absoluteGap, isImp)} ${isAhead ? 'AHEAD' : 'BEHIND'}`}
          </div>
        )}
        {stripSettings.showPower && (
          <div className="mt-1 flex items-baseline justify-between gap-1 font-mono-tabular leading-none">
            <span className="text-[10px] font-black text-white">{Math.round(rider.powerW)}w</span>
            <span className={`truncate text-[9px] font-bold ${getWkgColorClass(rider.wkg)}`}>
              {rider.wkg !== null ? `${rider.wkg.toFixed(1)}w/kg` : '—'}
            </span>
          </div>
        )}
        {(stripSettings.showHeartRate || stripSettings.showSpeed) && (
          <div className="mt-1 flex items-center justify-between gap-1 font-mono-tabular text-[9px] font-semibold leading-none text-zinc-400">
            {stripSettings.showHeartRate && (
              <span className="truncate">{rider.heartrate ? `HR ${rider.heartrate}` : 'HR —'}</span>
            )}
            {stripSettings.showSpeed && (
              <span className="truncate">{Math.round(rider.speedKmh)} km/h</span>
            )}
          </div>
        )}
      </button>
    );
  };

  const fieldOptions: Array<{ key: StripField; label: string }> = [
    { key: 'showGap', label: 'Gap and position' },
    { key: 'showPower', label: 'Power and W/kg' },
    { key: 'showHeartRate', label: 'Heart rate' },
    { key: 'showSpeed', label: 'Speed' },
  ];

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
      className={`group relative overflow-hidden rounded-xl border select-none ${
        standaloneWindow ? 'h-screen flex flex-col justify-center' : 'flex flex-col'
      }`}
    >
      <HudWindowToolbar
        title="Peloton Strip"
        subtitle={`${totalNearby} nearby`}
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
          className="z-20 space-y-2 border-b border-pink-500/35 bg-[#120616]/95 px-2 py-2 no-drag"
        >
          {onWatchRider && (
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="font-bold uppercase text-pink-300">Watch target:</span>
              <button
                type="button"
                onClick={() => onWatchRider('auto')}
                className="cursor-pointer rounded border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 font-bold text-amber-200"
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => onWatchRider('self')}
                className="cursor-pointer rounded border border-pink-400/50 bg-pink-500/15 px-2 py-0.5 font-bold text-pink-200"
              >
                Watch me
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {fieldOptions.map(({ key, label }) => (
              <label
                key={key}
                className="inline-flex cursor-pointer items-center gap-1.5 text-[10px] font-semibold text-zinc-200"
              >
                <input
                  type="checkbox"
                  checked={stripSettings[key]}
                  onChange={(event) =>
                    setStripSettings((current) => ({
                      ...current,
                      [key]: event.target.checked,
                    }))
                  }
                  className="h-3.5 w-3.5 accent-pink-500"
                />
                {label}
              </label>
            ))}
          </div>

          <label className="flex items-center gap-2 text-[10px] font-semibold text-zinc-200">
            <span className="shrink-0">Riders each side</span>
            <input
              type="range"
              min={1}
              max={8}
              step={1}
              value={stripSettings.ridersPerSide}
              onChange={(event) =>
                setStripSettings((current) => ({
                  ...current,
                  ridersPerSide: Number(event.target.value),
                }))
              }
              className="w-28 accent-pink-500"
            />
            <span className="w-8 font-mono-tabular text-amber-200">
              {stripSettings.ridersPerSide}
            </span>
          </label>
          <div className="text-[9px] text-zinc-500">
            Resize the window to fit more rider cards across the strip.
          </div>

          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Center"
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

      {!showBar && (
        <div className="flex h-4 items-center justify-between px-3 text-[8px] font-extrabold uppercase tracking-[0.14em]">
          <span className="inline-flex items-center gap-1.5 text-zinc-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_7px_rgba(52,211,153,0.8)]" />
            Peloton field
          </span>
          <span className="flex items-center gap-3">
            <span className="text-emerald-300">Behind</span>
            <span className="text-sky-300">You</span>
            <span className="text-amber-300">Ahead</span>
          </span>
          <span className="font-mono-tabular text-zinc-400">{totalNearby} in range</span>
        </div>
      )}

      <div
        ref={stripRef}
        className="flex h-[84px] w-full items-center gap-1.5 px-2"
        aria-label="Nearby riders"
      >
        <div className="flex min-w-0 flex-1 flex-row-reverse items-center justify-start gap-1 overflow-hidden">
          {behindVisible.map(({ rider, gapM }) => renderRiderCard(rider, gapM))}
          {ridersByPosition.behind.length === 0 && (
            <span className="mr-1 shrink-0 text-[9px] font-semibold uppercase tracking-wide text-zinc-500">
              Clear behind
            </span>
          )}
          {extraBehind > 0 && (
            <span className="shrink-0 text-[9px] font-bold text-zinc-500">+{extraBehind}</span>
          )}
        </div>
        <div className="shrink-0">{renderRiderCard(watchedRow, 0, true)}</div>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          {aheadVisible.map(({ rider, gapM }) => renderRiderCard(rider, gapM))}
          {ridersByPosition.ahead.length === 0 && (
            <span className="ml-1 shrink-0 text-[9px] font-semibold uppercase tracking-wide text-zinc-500">
              Clear ahead
            </span>
          )}
          {extraAhead > 0 && (
            <span className="shrink-0 text-[9px] font-bold text-zinc-500">+{extraAhead}</span>
          )}
        </div>
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};
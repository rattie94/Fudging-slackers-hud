import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Palette,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
  Zap,
} from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { FsLogoMark } from './FudgingSlackersDock';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { HudInstructionsButton, HudTooltip } from './HudTooltip';
import { CornerResizeGrip, HudInfoTopBar, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  usePanelTheme,
} from '../utils/panelTheme';

export interface PowerZoneDef {
  id: number;
  short: string;
  name: string;
  minPct: number;
  maxPct: number; // Infinity for Z7
  color: string;
  glow: string;
}

export const ZWIFT_5_ZONES: PowerZoneDef[] = [
  { id: 1, short: 'Z1', name: 'RECOVERY', minPct: 0, maxPct: 59, color: '#71717a', glow: 'rgba(113,113,122,0.55)' },
  { id: 2, short: 'Z2', name: 'ENDURANCE', minPct: 60, maxPct: 75, color: '#a1a1aa', glow: 'rgba(161,161,170,0.65)' },
  { id: 3, short: 'Z3', name: 'TEMPO', minPct: 76, maxPct: 89, color: '#f59e0b', glow: 'rgba(245,158,11,0.65)' },
  { id: 4, short: 'Z4', name: 'THRESHOLD', minPct: 90, maxPct: 104, color: '#f97316', glow: 'rgba(249,115,22,0.75)' },
  { id: 5, short: 'Z5', name: 'VO2 MAX+', minPct: 105, maxPct: Infinity, color: '#ff1f8e', glow: 'rgba(255,31,142,0.8)' },
];

export const POWER_ZONES: PowerZoneDef[] = [
  { id: 1, short: 'Z1', name: 'RECOVERY', minPct: 0, maxPct: 59, color: '#71717a', glow: 'rgba(113,113,122,0.55)' },
  { id: 2, short: 'Z2', name: 'ENDURANCE', minPct: 60, maxPct: 75, color: '#a1a1aa', glow: 'rgba(161,161,170,0.65)' },
  { id: 3, short: 'Z3', name: 'TEMPO', minPct: 76, maxPct: 89, color: '#f59e0b', glow: 'rgba(245,158,11,0.65)' },
  { id: 4, short: 'Z4', name: 'THRESHOLD', minPct: 90, maxPct: 104, color: '#f97316', glow: 'rgba(249,115,22,0.75)' },
  { id: 5, short: 'Z5', name: 'VO2 MAX', minPct: 105, maxPct: 118, color: '#ff1f8e', glow: 'rgba(255,31,142,0.8)' },
  { id: 6, short: 'Z6', name: 'ANAEROBIC', minPct: 119, maxPct: 150, color: '#e11d48', glow: 'rgba(225,29,72,0.8)' },
  { id: 7, short: 'Z7', name: 'NEUROMUSCULAR', minPct: 151, maxPct: Infinity, color: '#fb7185', glow: 'rgba(251,113,133,0.8)' },
];

export interface PowerZonesSettings {
  ftpOverride: number; // 0 = auto from Zwift profile
  smooth3s: boolean;
  viewMode: 'both' | 'gauge' | 'distribution';
  barOrientation: 'columns' | 'rows';
  showZoneWatts: boolean;
  showPctFtp: boolean;
  showWkg: boolean;
  zoneSystem: 'zwift5' | 'coggan7';
  showZ7: boolean;
  fontScale: number;
}

const DEFAULT_SETTINGS: PowerZonesSettings = {
  ftpOverride: 0,
  smooth3s: true,
  viewMode: 'both',
  barOrientation: 'columns',
  showZoneWatts: true,
  showPctFtp: true,
  showWkg: true,
  zoneSystem: 'zwift5',
  showZ7: true,
  fontScale: 1.0,
};

const STORAGE_KEY = 'fs-powerzones-settings-v1';
const TIZ_STORAGE_KEY = 'fs-powerzones-tiz-v1';

function loadSettings(): PowerZonesSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<PowerZonesSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadTimeInZones(): number[] {
  try {
    const raw = localStorage.getItem(TIZ_STORAGE_KEY);
    if (!raw) return [0, 0, 0, 0, 0, 0, 0];
    const parsed = JSON.parse(raw) as number[];
    if (Array.isArray(parsed) && parsed.length === 7) {
      return parsed.map((n) => Math.max(0, Number(n) || 0));
    }
  } catch {
    // ignore
  }
  return [0, 0, 0, 0, 0, 0, 0];
}

function formatDurationShort(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}:${String(rem).padStart(2, '0')}`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h}h${String(rm).padStart(2, '0')}m`;
}

interface PowerZonesWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  initialSettingsOpen?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

export const PowerZonesWindow: React.FC<PowerZonesWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  initialSettingsOpen = false,
  onRefresh,
  onClose,
}) => {
  const [settings, setSettings] = useState<PowerZonesSettings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [zoneSeconds, setZoneSeconds] = useState<number[]>(loadTimeInZones);

  const powerBufRef = useRef<number[]>([]);
  const lastTickMsRef = useRef<number>(Date.now());
  const didInitResizeRef = useRef(false);

  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('powerzones', {
    bgColor: '#120616',
    bgOpacity: 82,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: true,
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  const update = <K extends keyof PowerZonesSettings>(key: K, val: PowerZonesSettings[K]) => {
    setSettings((prev) => ({ ...prev, [key]: val }));
  };

  const rawPower = Math.max(0, Math.round(telemetry.watching.state.power || 0));
  const rawSpeed = telemetry.watching.state.speed || 0;
  const watchedId = telemetry.watching.id;

  useEffect(() => {
    powerBufRef.current = [];
    lastTickMsRef.current = Date.now();
  }, [watchedId]);

  useEffect(() => {
    if (rawPower === 0 && rawSpeed === 0) {
      powerBufRef.current = [];
      lastTickMsRef.current = Date.now();
      return;
    }
    powerBufRef.current = [...powerBufRef.current, rawPower].slice(-3);
  }, [rawPower, rawSpeed, telemetry.timestamp, watchedId]);

  const activePower = useMemo(() => {
    if (rawPower === 0 && rawSpeed === 0) return 0;
    if (!settings.smooth3s || powerBufRef.current.length === 0) return rawPower;
    const sum = powerBufRef.current.reduce((a, b) => a + b, 0);
    return Math.round(sum / powerBufRef.current.length);
  }, [rawPower, rawSpeed, settings.smooth3s, telemetry.timestamp, watchedId]);

  const profileFtp = telemetry.watching.ftp && telemetry.watching.ftp >= 60 ? telemetry.watching.ftp : 260;
  const ftp = settings.ftpOverride >= 60 ? settings.ftpOverride : profileFtp;
  const weightKg =
    telemetry.watching.weightKg && telemetry.watching.weightKg > 0
      ? telemetry.watching.weightKg
      : null;
  const wkg = weightKg && activePower > 0 ? activePower / weightKg : null;
  const pctFtp = ftp > 0 ? (activePower / ftp) * 100 : 0;

  const visibleZones = useMemo(
    () => (settings.zoneSystem === 'zwift5' ? ZWIFT_5_ZONES : settings.showZ7 ? POWER_ZONES : POWER_ZONES.slice(0, 6)),
    [settings.zoneSystem, settings.showZ7]
  );

  const currentZone: PowerZoneDef | null = useMemo(() => {
    if (activePower <= 0) return null;
    if (settings.zoneSystem === 'zwift5') {
      for (let i = ZWIFT_5_ZONES.length - 1; i >= 0; i--) {
        if (pctFtp >= ZWIFT_5_ZONES[i].minPct) return ZWIFT_5_ZONES[i];
      }
      return ZWIFT_5_ZONES[0];
    }
    if (!settings.showZ7 && pctFtp >= 119) {
      return POWER_ZONES[5];
    }
    for (let i = POWER_ZONES.length - 1; i >= 0; i--) {
      if (pctFtp >= POWER_ZONES[i].minPct) return POWER_ZONES[i];
    }
    return POWER_ZONES[0];
  }, [activePower, pctFtp, settings.zoneSystem, settings.showZ7]);

  // Accumulate live time-in-zone whenever pedaling / moving
  useEffect(() => {
    const now = Date.now();
    const dtSec = Math.min(3, Math.max(0, (now - lastTickMsRef.current) / 1000));
    lastTickMsRef.current = now;
    if (activePower <= 0 || !currentZone || telemetry.paused || dtSec <= 0) return;

    setZoneSeconds((prev) => {
      const next = [...prev];
      const idx = Math.max(0, Math.min(6, currentZone.id - 1));
      next[idx] = Number((next[idx] + dtSec).toFixed(2));
      try {
        localStorage.setItem(TIZ_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, [telemetry.timestamp, activePower, currentZone, telemetry.paused]);

  const resetTimeInZones = () => {
    const zero = [0, 0, 0, 0, 0, 0, 0];
    setZoneSeconds(zero);
    try {
      localStorage.setItem(TIZ_STORAGE_KEY, JSON.stringify(zero));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    if (!didInitResizeRef.current) {
      didInitResizeRef.current = true;
      if (!settingsOpen) return;
    }
    const baseH =
      settings.viewMode === 'gauge'
        ? 126
        : settings.barOrientation === 'rows'
          ? 260
          : 195;
    const h = settingsOpen ? baseH + 340 : baseH;
    void window.electronOverlay?.resizeSelf(null, h);
  }, [settingsOpen, settings.viewMode, settings.barOrientation, standaloneWindow, isElectron]);

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const noBg = theme.bgOpacity <= 1;
  const containerBg = noBg ? 'rgba(18, 6, 22, 0.02)' : hexToRgba(theme.bgColor, theme.bgOpacity);
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = !isObs && (barOpen || settingsOpen);

  // Compute watt bounds & needle % across the full segmented gauge (0% .. 170% FTP mapped across 7 equal blocks)
  const zoneRanges = useMemo(() => {
    return visibleZones.map((z, i) => {
      const minW = i === 0 ? 1 : Math.round((z.minPct / 100) * ftp);
      const isLast = i === visibleZones.length - 1;
      const maxW = isLast ? null : Math.round((z.maxPct / 100) * ftp);
      return { zone: z, minW, maxW };
    });
  }, [visibleZones, ftp]);

  const activeRange = currentZone
    ? zoneRanges.find((r) => r.zone.id === currentZone.id) ?? null
    : null;

  const progressInZonePct = useMemo(() => {
    if (!currentZone || activePower <= 0) return 0;
    const lowPct = currentZone.minPct;
    const highPct = Number.isFinite(currentZone.maxPct) ? currentZone.maxPct : 185;
    return Math.max(4, Math.min(100, ((pctFtp - lowPct) / Math.max(1, highPct - lowPct)) * 100));
  }, [currentZone, activePower, pctFtp]);

  const totalRideZoneSec = useMemo(
    () => visibleZones.reduce((acc, z) => acc + (zoneSeconds[z.id - 1] ?? 0), 0),
    [visibleZones, zoneSeconds]
  );
  const maxZoneSec = useMemo(
    () => Math.max(1, ...visibleZones.map((z) => zoneSeconds[z.id - 1] ?? 0)),
    [visibleZones, zoneSeconds]
  );

  const heroValPx = Math.round(24 * settings.fontScale);

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
        backgroundColor: containerBg,
        borderColor: theme.showBorders && !noBg ? `${theme.borderColor}55` : 'transparent',
        boxShadow:
          !noBg && currentZone
            ? `0 0 22px ${currentZone.glow}`
            : noBg
              ? 'none'
              : '0 10px 30px rgba(0, 0, 0, 0.28)',
      }}
      className={`group relative rounded-2xl border overflow-hidden select-none ${
        standaloneWindow ? 'min-h-screen flex flex-col' : ''
      }`}
    >
      <HudInfoTopBar
        title="Power Zones"
        info={settings.zoneSystem === 'zwift5' ? '5-Zone' : '7-Zone'}
        visible={!isObs && !showBar && theme.showTopBar !== false}
        borderColor={theme.borderColor}
      />
      <HudWindowToolbar
        title="Power Zones"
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

      {/* Main Content */}
      <div className="px-3 py-2.5 space-y-2.5 flex-1 flex flex-col justify-center">
        {/* Top Row: Active Zone Pill + Live Watts / %FTP / W/kg */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <span
              style={{
                backgroundColor: currentZone ? `${currentZone.color}28` : 'rgba(148,163,184,0.16)',
                borderColor: currentZone ? currentZone.color : 'rgba(148,163,184,0.45)',
                color: currentZone ? currentZone.color : '#cbd5e1',
                boxShadow: currentZone ? `0 0 14px ${currentZone.glow}` : 'none',
                textShadow,
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border-2 px-2.5 py-1 text-xs font-black tracking-wider uppercase"
            >
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>
                {currentZone ? `${currentZone.short} · ${currentZone.name}` : 'IDLE · 0W'}
              </span>
            </span>
            {settings.showZoneWatts && activeRange && (
              <span
                style={{ textShadow }}
                className="text-[10px] font-mono-tabular font-bold text-zinc-300 whitespace-nowrap"
              >
                {activeRange.maxW !== null
                  ? `${activeRange.minW}–${activeRange.maxW}W`
                  : `${activeRange.minW}W+`}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 no-drag">
            <HudTooltip tip="Switch between Zwift's 5-Zone scale (Z1-Z5) and Coggan's 7-Zone scale (Z1-Z7)" position="bottom">
              <button
                type="button"
                onClick={() => update('zoneSystem', settings.zoneSystem === 'zwift5' ? 'coggan7' : 'zwift5')}
                className="cursor-pointer rounded border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 text-[10px] font-black uppercase text-amber-200 hover:bg-amber-500/25 transition"
              >
                {settings.zoneSystem === 'zwift5' ? '5Z ZWIFT' : '7Z PRO'}
              </button>
            </HudTooltip>
            <HudInstructionsButton
              title="Power Zone Bars"
              summary="Live FTP zone gauge and session time-in-zone power distribution."
              steps={[
                { title: 'Switch 5-Zone Zwift vs 7-Zone Mode', detail: 'Click 5Z ZWIFT / 7Z PRO to toggle between Zwift’s 5-zone color model (Z1–Z5) and the 7-zone Coggan model (Z1–Z7).', actionLabel: settings.zoneSystem === 'zwift5' ? 'Switch to 7 Zones' : 'Switch to 5 Zones (Zwift)', onAction: () => update('zoneSystem', settings.zoneSystem === 'zwift5' ? 'coggan7' : 'zwift5') },
                { title: 'Set Custom FTP Watts', detail: 'Open Settings to override your FTP watts or switch between vertical columns and horizontal bars.', actionLabel: 'Open Power Zone Settings', onAction: () => setSettingsOpen(true) },
                { title: 'Reset Session Time-in-Zone Bars', detail: 'Click Reset Session Bars inside Settings whenever you start a new race or interval session.', actionLabel: 'Reset Session Bars', onAction: resetTimeInZones },
              ]}
            />
          </div>
          <div className="flex items-baseline gap-2.5 font-mono-tabular">
            <div className="flex items-baseline gap-0.5">
              <span
                style={{
                  fontSize: `${heroValPx}px`,
                  color: currentZone ? currentZone.color : theme.textColor,
                  textShadow,
                }}
                className="font-black leading-none"
              >
                {activePower}
              </span>
              <span style={{ textShadow }} className="text-[10px] font-bold text-zinc-300">
                W
              </span>
            </div>
            {settings.showPctFtp && (
              <span
                style={{ textShadow }}
                className="text-xs font-extrabold text-amber-300 whitespace-nowrap"
              >
                {Math.round(pctFtp)}% FTP
              </span>
            )}
            {settings.showWkg && (
              <span
                style={{ textShadow }}
                className="text-xs font-extrabold text-pink-300 whitespace-nowrap"
              >
                {wkg !== null ? `${wkg.toFixed(2)} w/kg` : '— w/kg'}
              </span>
            )}
          </div>
        </div>

        {/* Live Segmented Power Zone Bar (highlights active zone + live position needle inside it) */}
        {(settings.viewMode === 'both' || settings.viewMode === 'gauge') && (
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${visibleZones.length}, minmax(0, 1fr))` }}>
            {zoneRanges.map(({ zone, minW, maxW }) => {
              const isCurrent = currentZone?.id === zone.id;
              const isPassed = currentZone !== null && currentZone.id > zone.id;
              return (
                <div key={zone.id} className="flex flex-col gap-0.5 min-w-0">
                  <div
                    style={{
                      borderColor: isCurrent ? '#ffffff' : `${zone.color}66`,
                      backgroundColor: noBg ? 'rgba(12, 6, 18, 0.72)' : 'rgba(0, 0, 0, 0.48)',
                      boxShadow: isCurrent ? `0 0 14px ${zone.glow}` : 'none',
                    }}
                    className={`relative h-5 rounded-md overflow-hidden transition-all duration-200 ${
                      isCurrent ? 'border-2 scale-[1.04] z-10' : 'border opacity-80'
                    }`}
                  >
                    <div
                      style={{
                        width: isPassed ? '100%' : isCurrent ? `${progressInZonePct}%` : '100%',
                        backgroundColor: zone.color,
                        opacity: isCurrent ? 0.95 : isPassed ? 0.48 : 0.18,
                      }}
                      className="h-full transition-all duration-200"
                    />
                    {isCurrent && (
                      <div
                        style={{ left: `calc(${progressInZonePct}% - 1px)` }}
                        className="pointer-events-none absolute inset-y-0 w-[2.5px] bg-white shadow-[0_0_8px_#ffffff]"
                      />
                    )}
                    <div
                      style={{ textShadow: '0 1px 3px rgba(0,0,0,0.95)' }}
                      className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] font-black tracking-wider text-white"
                    >
                      {zone.short}
                    </div>
                  </div>
                  {settings.showZoneWatts && (
                    <span
                      style={{ textShadow }}
                      className={`text-center font-mono-tabular text-[8.5px] leading-none truncate ${
                        isCurrent ? 'font-black text-white' : 'font-semibold text-zinc-400'
                      }`}
                    >
                      {maxW !== null ? `${minW}-${maxW}` : `${minW}+`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Session Time-in-Zone Power Bars */}
        {(settings.viewMode === 'both' || settings.viewMode === 'distribution') &&
          (settings.barOrientation === 'columns' ? (
            <div
              className="grid gap-1.5 pt-1 items-end"
              style={{
                gridTemplateColumns: `repeat(${visibleZones.length}, minmax(0, 1fr))`,
              }}
            >
              {visibleZones.map((zone) => {
                const sec = zoneSeconds[zone.id - 1] ?? 0;
                const pctOfRide = totalRideZoneSec > 0 ? Math.round((sec / totalRideZoneSec) * 100) : 0;
                const barH = sec > 0 ? Math.max(8, Math.round((sec / maxZoneSec) * 26)) : 3;
                const isCurrent = currentZone?.id === zone.id;
                return (
                  <div key={zone.id} className="flex flex-col items-center gap-0.5 min-w-0">
                    <span
                      style={{ textShadow, color: isCurrent ? zone.color : '#e4e4e7' }}
                      className="font-mono-tabular text-[9px] font-extrabold leading-none"
                    >
                      {pctOfRide > 0 ? `${pctOfRide}%` : '—'}
                    </span>
                    <div className="w-full h-[22px] flex items-end justify-center rounded bg-black/35 border border-white/10 px-1 py-0.5">
                      <div
                        style={{
                          height: `${sec > 0 ? Math.max(6, Math.round((sec / maxZoneSec) * 18)) : 3}px`,
                          backgroundColor: zone.color,
                          boxShadow: isCurrent ? `0 0 10px ${zone.glow}` : 'none',
                          opacity: isCurrent ? 1 : sec > 0 ? 0.82 : 0.25,
                        }}
                        className={`w-full rounded-sm transition-all duration-300 ${
                          isCurrent ? 'ring-1 ring-white' : ''
                        }`}
                      />
                    </div>
                    <span
                      style={{ textShadow }}
                      className={`font-mono-tabular text-[8.5px] leading-none truncate ${
                        isCurrent ? 'font-black text-white' : 'text-zinc-400'
                      }`}
                    >
                      {sec >= 1 ? formatDurationShort(sec) : zone.short}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-1 pt-0.5">
              {visibleZones.map((zone) => {
                const sec = zoneSeconds[zone.id - 1] ?? 0;
                const pctOfRide = totalRideZoneSec > 0 ? Math.round((sec / totalRideZoneSec) * 100) : 0;
                const barW = sec > 0 ? Math.max(4, Math.round((sec / maxZoneSec) * 100)) : 0;
                const isCurrent = currentZone?.id === zone.id;
                return (
                  <div
                    key={zone.id}
                    className="grid grid-cols-[30px_1fr_72px] items-center gap-2 text-[10px] font-mono-tabular"
                  >
                    <span
                      style={{ color: zone.color, textShadow }}
                      className={`font-black ${isCurrent ? 'underline' : ''}`}
                    >
                      {zone.short}
                    </span>
                    <div className="h-3 rounded bg-black/45 border border-white/10 overflow-hidden">
                      <div
                        style={{
                          width: `${barW}%`,
                          backgroundColor: zone.color,
                          boxShadow: isCurrent ? `0 0 10px ${zone.glow}` : 'none',
                        }}
                        className="h-full rounded transition-all duration-300"
                      />
                    </div>
                    <span
                      style={{ textShadow }}
                      className={`text-right ${isCurrent ? 'font-black text-white' : 'text-zinc-300'}`}
                    >
                      {formatDurationShort(sec)} ({pctOfRide}%)
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
      </div>

      {/* Unified Power Zones Settings & Appearance Drawer */}
      {settingsOpen && (
        <div
          data-hud-settings="1"
          className="border-t border-pink-500/30 bg-[#0d0713]/95 p-3.5 space-y-2.5 text-xs no-drag overflow-y-auto max-h-[380px]"
        >
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.14em] uppercase text-amber-400">
              <BarChart3 className="h-3.5 w-3.5" />
              POWER ZONE SETTINGS (FTP: {ftp}W)
            </span>
            <button
              type="button"
              onClick={resetTimeInZones}
              className="cursor-pointer rounded border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-500/25"
            >
              Reset Session Bars
            </button>
          </div>

          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Accent"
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">FTP Watts (0 = Zwift {profileFtp}W):</span>
              <input
                type="number"
                min={0}
                max={600}
                step={5}
                value={settings.ftpOverride}
                onChange={(e) => update('ftpOverride', Math.max(0, Math.min(600, Number(e.target.value) || 0)))}
                className="w-20 rounded border border-zinc-700 bg-[#180e22] px-2 py-1 text-right font-mono-tabular text-zinc-100"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Display layout:</span>
              <select
                value={settings.viewMode}
                onChange={(e) => update('viewMode', e.target.value as PowerZonesSettings['viewMode'])}
                className="rounded border border-zinc-700 bg-[#180e22] px-2 py-1 text-zinc-100"
              >
                <option value="both">Live Zone Bar + Time Bars</option>
                <option value="gauge">Live Zone Bar Only</option>
                <option value="distribution">Time-in-Zone Bars Only</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Time bars style:</span>
              <select
                value={settings.barOrientation}
                onChange={(e) =>
                  update('barOrientation', e.target.value as PowerZonesSettings['barOrientation'])
                }
                className="rounded border border-zinc-700 bg-[#180e22] px-2 py-1 text-zinc-100"
              >
                <option value="columns">Vertical Power Bars</option>
                <option value="rows">Horizontal Rows</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Font scale:</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="range"
                  min="0.7"
                  max="1.5"
                  step="0.1"
                  value={settings.fontScale}
                  onChange={(e) => update('fontScale', Number(e.target.value))}
                  className="w-20 accent-pink-500"
                />
                <span className="w-7 font-mono-tabular text-amber-300">
                  {settings.fontScale.toFixed(1)}
                </span>
              </div>
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 pt-1 border-t border-zinc-800">
            {[
              { key: 'smooth3s', label: 'Smooth power (3s)' },
              { key: 'showZoneWatts', label: 'Show watt ranges' },
              { key: 'showPctFtp', label: 'Show % FTP' },
              { key: 'showWkg', label: 'Show W/kg' },
              { key: 'showZ7', label: 'Include Z7 sprint' },
            ].map((opt) => (
              <label
                key={opt.key}
                className="flex items-center justify-between gap-2 rounded border border-zinc-800/80 bg-[#140b1c] px-2 py-1 cursor-pointer"
              >
                <span className="text-zinc-300">{opt.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings[opt.key as keyof PowerZonesSettings])}
                  onChange={(e) =>
                    update(opt.key as keyof PowerZonesSettings, e.target.checked as never)
                  }
                  className="h-3.5 w-3.5 accent-pink-500"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  Flame,
  Gauge,
  Heart,
  Mountain,
  Palette,
  Pin,
  PinOff,
  RefreshCw,
  Settings,
  Volume2,
  VolumeX,
  Wind,
  X,
} from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { FsLogoMark } from './FudgingSlackersDock';
import { ColorPaletteInput, PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, useRightClickBar } from './WindowContextMenu';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

export interface LiveDataSettings {
  theme: 'FS Neon' | 'FS Compact' | 'Semi' | 'Transparent';
  compactStrip: boolean;
  fontScale: number;
  direction: 'horizontal' | 'vertical';
  alignment: 'left' | 'center' | 'right';
  showSpeed: boolean;
  showPower: boolean;
  showPowerWkg: boolean;
  showAvgWkg: boolean;
  showAvgPower: boolean;
  powerSmooth5s: boolean;
  showDraft: boolean;
  showDraftWkg: boolean;
  showCadence: boolean;
  showHeartrate: boolean;
  showGrade: boolean;
  showWPrime: boolean;
  solidBackground: boolean;
  bgColor: string;
  bgOpacity: number;
}

export const DEFAULT_LIVEDATA_SETTINGS: LiveDataSettings = {
  theme: 'FS Neon',
  compactStrip: false,
  fontScale: 1.0,
  direction: 'horizontal',
  alignment: 'center',
  showSpeed: true,
  showPower: true,
  showPowerWkg: true,
  showAvgWkg: true,
  showAvgPower: false,
  powerSmooth5s: true,
  showDraft: true,
  showDraftWkg: false,
  showCadence: true,
  showHeartrate: true,
  showGrade: true,
  showWPrime: true,
  solidBackground: true,
  bgColor: '#120616',
  bgOpacity: 92,
};

const STORAGE_KEY = 'fs-livedata-settings-v1';

export function loadLiveDataSettings(): LiveDataSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LIVEDATA_SETTINGS;
    return { ...DEFAULT_LIVEDATA_SETTINGS, ...(JSON.parse(raw) as Partial<LiveDataSettings>) };
  } catch {
    return DEFAULT_LIVEDATA_SETTINGS;
  }
}

interface LiveDataWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  initialSettingsOpen?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

export const LiveDataWindow: React.FC<LiveDataWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  initialSettingsOpen = false,
  onRefresh,
  onClose,
}) => {
  const [settings, setSettings] = useState<LiveDataSettings>(loadLiveDataSettings);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const didInitResizeRef = useRef(false);
  const powerHistoryRef = useRef<number[]>([]);
  const { prefs, updatePrefs } = useGlobalHudPrefs();
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu } = useRightClickBar();
  const { theme, updateTheme, resetTheme } = usePanelTheme('livedata', {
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
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage quota errors
    }
  }, [settings]);

  // Listen for settings changes from another window
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try {
          setSettings({
            ...DEFAULT_LIVEDATA_SETTINGS,
            ...(JSON.parse(e.newValue) as Partial<LiveDataSettings>),
          });
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const rawPower = telemetry.watching.state.power;
  const rawSpeed = telemetry.watching.state.speed;
  useEffect(() => {
    if (rawPower === 0 && rawSpeed === 0) {
      powerHistoryRef.current = [];
      return;
    }
    const buf = [...powerHistoryRef.current, rawPower].slice(-5);
    powerHistoryRef.current = buf;
  }, [rawPower, rawSpeed, telemetry.timestamp]);

  const smoothedPower = useMemo(() => {
    if (rawPower === 0 && rawSpeed === 0) return 0;
    if (!settings.powerSmooth5s || powerHistoryRef.current.length === 0) {
      return Math.round(rawPower);
    }
    const sum = powerHistoryRef.current.reduce((a, b) => a + b, 0);
    return Math.round(sum / powerHistoryRef.current.length);
  }, [rawPower, rawSpeed, settings.powerSmooth5s, telemetry.timestamp]);

  const weightKg = telemetry.watching.weightKg || telemetry.config.riderWeightKg || 75;
  const wkg = Number((smoothedPower / weightKg).toFixed(2));
  const avgPowerW = Math.max(0, Math.round(telemetry.tactical?.avgPowerW ?? 0));
  const avgWkg = weightKg > 0 && avgPowerW > 0 ? Number((avgPowerW / weightKg).toFixed(2)) : 0;
  const draftPct = Math.min(45, Math.max(0, Math.round(telemetry.watching.state.draft)));
  const draftWatts = Math.round((smoothedPower * draftPct) / Math.max(1, 100 - draftPct));
  const draftWkg = Number((draftWatts / weightKg).toFixed(2));

  const update = <K extends keyof LiveDataSettings>(key: K, val: LiveDataSettings[K]) => {
    setSettings((s) => ({ ...s, [key]: val }));
  };

  const noBg = theme.bgOpacity <= 1;
  const containerBg = noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity);
  const tileBg = noBg ? 'transparent' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 8));
  const textShadow = getReadableTextShadow(theme.bgOpacity);

  const alignCls =
    settings.alignment === 'left'
      ? 'justify-start text-left'
      : settings.alignment === 'right'
        ? 'justify-end text-right'
        : 'justify-center text-center';

  const tac = telemetry.tactical;
  const draftZone = tac?.draftZone ?? (draftPct >= 18 ? 'sweet_spot' : draftPct >= 6 ? 'partial' : 'wind');
  const draftSavedKj = tac?.draftSavedKj ?? 0;
  const wPrimePct = Math.round(tac?.wPrimePct ?? 100);
  const matchesBurned = tac?.matchesBurned ?? 0;
  const topAlert = prefs.attackAlerts ? tac?.activeAlerts?.[0] ?? null : null;

  const metrics = [
    settings.showPower && {
      key: 'power',
      label: settings.powerSmooth5s ? 'POWER (5S)' : 'POWER',
      value: `${smoothedPower}`,
      unit: 'W',
      color: 'text-amber-400',
      border: 'border-amber-400/45',
      icon: Flame,
    },
    settings.showPowerWkg && {
      key: 'wkg',
      label: 'W/KG',
      value: wkg.toFixed(2),
      unit: 'W/KG',
      color: 'text-pink-400',
      border: 'border-pink-500/45',
      icon: Flame,
    },
    settings.showAvgWkg && {
      key: 'avgWkg',
      label: 'AVG W/KG',
      value: avgWkg.toFixed(2),
      unit: 'W/KG',
      color: 'text-cyan-300',
      border: 'border-cyan-400/45',
      icon: Flame,
    },
    settings.showAvgPower && {
      key: 'avgPower',
      label: 'AVG POWER',
      value: `${avgPowerW}`,
      unit: 'W',
      color: 'text-amber-300',
      border: 'border-amber-400/45',
      icon: Flame,
    },
    settings.showWPrime && {
      key: 'wprime',
      label: matchesBurned > 0 ? `W'BAL • 🔥${matchesBurned}` : "W'BAL TANK",
      value: `${wPrimePct}%`,
      unit: `${((tac?.wPrimeBalJ ?? 20000) / 1000).toFixed(1)}kJ`,
      color:
        wPrimePct <= 25
          ? 'text-red-400'
          : wPrimePct <= 55
            ? 'text-amber-300'
            : 'text-fuchsia-300',
      border: 'border-fuchsia-500/45',
      icon: BatteryCharging,
      barPct: wPrimePct,
    },
    settings.showHeartrate && {
      key: 'hr',
      label: 'HEARTRATE',
      value: `${telemetry.watching.state.heartrate || '—'}`,
      unit: 'BPM',
      color: 'text-pink-400',
      border: 'border-pink-500/45',
      icon: Heart,
    },
    settings.showSpeed && {
      key: 'speed',
      label: 'SPEED',
      value: telemetry.watching.state.speed.toFixed(1),
      unit: 'KM/H',
      color: 'text-white',
      border: 'border-pink-500/35',
      icon: Gauge,
    },
    settings.showCadence && {
      key: 'cadence',
      label: 'CADENCE',
      value: `${telemetry.watching.state.cadence || '—'}`,
      unit: 'RPM',
      color: 'text-purple-300',
      border: 'border-purple-500/35',
      icon: Gauge,
    },
    settings.showDraft && {
      key: 'draft',
      label:
        draftZone === 'sweet_spot'
          ? 'DRAFT • SWEET SPOT'
          : draftZone === 'partial'
            ? 'DRAFT • PARTIAL'
            : 'DRAFT • IN WIND',
      value: `${draftWatts}`,
      unit: draftSavedKj > 0 ? `W • ${draftSavedKj.toFixed(0)}kJ` : `W (${draftPct}%)`,
      color:
        draftZone === 'sweet_spot'
          ? 'text-emerald-300'
          : draftZone === 'partial'
            ? 'text-amber-300'
            : 'text-pink-300',
      border:
        draftZone === 'sweet_spot'
          ? 'border-emerald-400/45'
          : 'border-pink-500/35',
      icon: Wind,
      barPct: Math.min(100, Math.round((draftPct / 30) * 100)),
    },
    settings.showDraftWkg && {
      key: 'draftWkg',
      label: 'DRAFT W/KG',
      value: draftWkg.toFixed(2),
      unit: 'W/KG',
      color: 'text-emerald-300',
      border: 'border-emerald-400/35',
      icon: Wind,
    },
    settings.showGrade && {
      key: 'grade',
      label: 'GRADE',
      value: `${telemetry.watching.state.grade >= 0 ? '+' : ''}${telemetry.watching.state.grade.toFixed(1)}`,
      unit: '%',
      color: 'text-amber-300',
      border: 'border-amber-400/35',
      icon: Mountain,
    },
  ].filter(Boolean) as Array<{
    key: string;
    label: string;
    value: string;
    unit: string;
    color: string;
    border: string;
    icon: React.FC<{ className?: string }>;
    barPct?: number;
  }>;

  const isElectron = Boolean(window.electronOverlay?.isElectron);

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    if (!didInitResizeRef.current) {
      didInitResizeRef.current = true;
      if (!settingsOpen && !styleOpen) return;
    }
    const h = settingsOpen ? 540 : styleOpen ? 265 : 145;
    void window.electronOverlay?.resizeSelf(null, h);
  }, [settingsOpen, styleOpen, standaloneWindow, isElectron]);
  const isCompactMode = settings.compactStrip || settings.theme === 'FS Compact';
  const showBar = !isObs && (barOpen || settingsOpen || styleOpen);

  return (
    <div
      onContextMenu={onContextMenu}
      className={`group relative rounded-2xl border overflow-hidden ${
        standaloneWindow ? 'min-h-screen flex flex-col' : ''
      }`}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: containerBg,
        borderColor: theme.showBorders && !noBg ? `${theme.borderColor}88` : 'transparent',
        boxShadow: noBg ? 'none' : `0 0 20px ${theme.borderColor}35`,
      }}
    >
      {/* Auto-Hiding Header Bar */}
      <div
        style={{
          backgroundColor: noBg ? 'rgba(18, 7, 24, 0.86)' : 'transparent',
          borderColor: `${theme.borderColor}35`,
        }}
        className={`items-center justify-between border-b px-3.5 py-1.5 transition-all ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${showBar ? 'flex' : 'hidden'}`}
      >
        <div className="flex items-center gap-2.5">
          <FsLogoMark size="sm" />
          <span
            style={{ borderColor: `${theme.accentColor}66`, color: theme.accentColor }}
            className="rounded border bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold tracking-[0.14em] uppercase"
          >
            LIVE DATA
          </span>
        </div>

        <div className="flex items-center gap-1.5 no-drag">
          <button
            type="button"
            onClick={() => updatePrefs({ voiceCallouts: !prefs.voiceCallouts })}
            title={prefs.voiceCallouts ? 'Voice Tactical Callouts: ON' : 'Voice Tactical Callouts: OFF'}
            className={`rounded-lg border p-1.5 transition ${
              prefs.voiceCallouts
                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                : 'border-pink-500/35 bg-[#1b0b1e] text-zinc-400 hover:border-amber-400'
            }`}
          >
            {prefs.voiceCallouts ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => updateTheme({ bgOpacity: noBg ? 85 : 0 })}
            className={`rounded-lg border px-2 py-1 text-[10px] font-bold uppercase transition ${
              noBg
                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                : 'border-zinc-700 bg-[#1b0b1e] text-zinc-300 hover:border-amber-400'
            }`}
          >
            {noBg ? 'No BG' : 'BG'}
          </button>
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              title="Refresh live telemetry"
              className="rounded-lg border border-zinc-700 bg-[#1b0b1e] p-1.5 text-zinc-300 hover:border-emerald-400 hover:text-emerald-300 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setStyleOpen((o) => !o);
              if (settingsOpen) setSettingsOpen(false);
            }}
            title="Colors, Transparency & Auto-Hide"
            className={`rounded-lg border p-1.5 transition ${
              styleOpen
                ? 'border-pink-400 bg-pink-500/20 text-pink-200'
                : 'border-pink-500/35 bg-[#1b0b1e] text-zinc-200 hover:border-pink-400'
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
          </button>
          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              title="Toggle Always on Top"
              className={`rounded-lg border p-1.5 transition ${
                alwaysOnTop
                  ? 'border-amber-400/60 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-700 text-zinc-400'
              }`}
            >
              {alwaysOnTop ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSettingsOpen((o) => !o);
              if (styleOpen) setStyleOpen(false);
            }}
            title="Live Data Metrics Settings"
            className={`rounded-lg border p-1.5 transition ${
              settingsOpen
                ? 'border-pink-400 bg-pink-500/20 text-pink-300'
                : 'border-pink-500/35 bg-[#1b0b1e] text-zinc-200 hover:border-pink-400'
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close Live Data"
              className="rounded-lg border border-pink-500/35 bg-[#1b0b1e] p-1.5 text-zinc-300 hover:border-red-500 hover:text-red-400 transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Live Tactical Attack / Split Alert Banner */}
      {topAlert && (
        <div
          className={`mx-2.5 mt-1.5 flex items-center justify-center gap-2 rounded-lg border px-3 py-1 text-xs font-extrabold tracking-wide uppercase animate-pulse ${
            topAlert.severity === 'danger'
              ? 'border-pink-400 bg-pink-600/85 text-white shadow-[0_0_16px_rgba(255,31,142,0.7)]'
              : 'border-amber-300 bg-amber-500/85 text-black shadow-[0_0_14px_rgba(245,183,0,0.65)]'
          }`}
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>{topAlert.title}</span>
          <span className="opacity-90 font-semibold normal-case">— {topAlert.detail}</span>
        </div>
      )}

      {/* Metrics Strip / Grid */}
      <div
        className={`${isCompactMode ? 'px-2.5 py-2' : 'p-2.5'} flex ${
          settings.direction === 'vertical' ? 'flex-col gap-2' : 'flex-wrap gap-2'
        } ${alignCls} ${standaloneWindow && isElectron ? 'drag-region' : ''}`}
      >
        {metrics.map((m) => {
          const Icon = m.icon;
          const valPx = Math.round((isCompactMode ? 30 : 26) * settings.fontScale);
          const lblPx = Math.max(9, Math.round(10 * settings.fontScale));
          const cardStyle: React.CSSProperties = {
            backgroundColor: tileBg,
            borderColor: theme.showBorders ? `${theme.borderColor}70` : 'transparent',
          };

          if (isCompactMode) {
            return (
              <div
                key={m.key}
                style={cardStyle}
                className="rounded-lg border px-3 py-1.5 flex items-baseline gap-1 font-mono-tabular font-bold leading-none"
              >
                <span className={m.color} style={{ fontSize: `${valPx}px`, textShadow }}>
                  {m.value}
                </span>
                <span
                  style={{ textShadow }}
                  className="text-[11px] text-zinc-200 font-semibold lowercase"
                >
                  {m.unit.replace('KM/H', 'kph').replace('W/KG', 'wkg')}
                </span>
              </div>
            );
          }

          return (
            <div
              key={m.key}
              style={cardStyle}
              className="rounded-xl border px-3.5 py-2 min-w-[96px]"
            >
              <div
                className="flex items-center justify-center gap-1 font-bold tracking-[0.14em] uppercase text-zinc-300"
                style={{ fontSize: `${lblPx}px`, textShadow }}
              >
                <Icon className={`h-3 w-3 ${m.color}`} />
                <span>{m.label}</span>
              </div>
              <div className="mt-0.5 flex items-baseline justify-center gap-1 font-mono-tabular font-bold leading-none">
                <span className={m.color} style={{ fontSize: `${valPx}px`, textShadow }}>
                  {m.value}
                </span>
                <span
                  style={{ textShadow }}
                  className="text-[10px] text-zinc-300/85 font-semibold"
                >
                  {m.unit}
                </span>
              </div>
              {m.barPct !== undefined && (
                <div className="mt-1.5 h-1.5 w-full rounded-full bg-black/50 overflow-hidden border border-white/10">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      m.key === 'wprime'
                        ? m.barPct <= 25
                          ? 'bg-red-500'
                          : m.barPct <= 55
                            ? 'bg-amber-400'
                            : 'bg-gradient-to-r from-pink-500 to-fuchsia-400'
                        : 'bg-gradient-to-r from-amber-400 to-emerald-400'
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, m.barPct))}%` }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {styleOpen && (
        <div className="px-2.5 pb-2.5">
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Accent"
          />
        </div>
      )}

      {/* Window Settings Drawer (matches O101: Livedata - Settings) */}
      {settingsOpen && (
        <div className="border-t border-pink-500/30 bg-[#0d0713]/95 p-4 space-y-3 text-xs overflow-y-auto max-h-[420px]">
          <div className="text-[11px] font-bold tracking-[0.16em] uppercase text-amber-400">
            WINDOW SETTINGS
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Theme override:</span>
              <select
                value={settings.theme}
                onChange={(e) =>
                  update('theme', e.target.value as LiveDataSettings['theme'])
                }
                className="rounded border border-zinc-700 bg-[#180e22] px-2.5 py-1 text-zinc-100"
              >
                <option value="FS Neon">FS Neon</option>
                <option value="FS Compact">FS Compact</option>
                <option value="Semi">Semi</option>
                <option value="Transparent">Transparent</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Font scaling:</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min="0.6"
                  max="1.6"
                  step="0.1"
                  value={settings.fontScale}
                  onChange={(e) => update('fontScale', Number(e.target.value))}
                  className="w-24 accent-pink-500"
                />
                <span className="w-8 font-mono-tabular text-amber-300">
                  {settings.fontScale.toFixed(1)}
                </span>
              </div>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Direction:</span>
              <select
                value={settings.direction}
                onChange={(e) =>
                  update('direction', e.target.value as LiveDataSettings['direction'])
                }
                className="rounded border border-zinc-700 bg-[#180e22] px-2.5 py-1 text-zinc-100"
              >
                <option value="horizontal">horizontal</option>
                <option value="vertical">vertical</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Alignment:</span>
              <select
                value={settings.alignment}
                onChange={(e) =>
                  update('alignment', e.target.value as LiveDataSettings['alignment'])
                }
                className="rounded border border-zinc-700 bg-[#180e22] px-2.5 py-1 text-zinc-100"
              >
                <option value="left">left</option>
                <option value="center">center</option>
                <option value="right">right</option>
              </select>
            </label>
          </div>

          <div className="border-t border-zinc-800 pt-2.5 grid grid-cols-2 sm:grid-cols-3 gap-2">
            {[
              { key: 'showSpeed', label: 'Show speed' },
              { key: 'showPower', label: 'Show power' },
              { key: 'showPowerWkg', label: 'Show power W/kg' },
              { key: 'showAvgWkg', label: 'Show average W/kg' },
              { key: 'showAvgPower', label: 'Show average power' },
              { key: 'showWPrime', label: "Show W'bal tank" },
              { key: 'powerSmooth5s', label: 'Power smooth 5s' },
              { key: 'showDraft', label: 'Show draft' },
              { key: 'showDraftWkg', label: 'Show draft W/kg' },
              { key: 'showCadence', label: 'Show cadence' },
              { key: 'showHeartrate', label: 'Show heartrate' },
              { key: 'showGrade', label: 'Show grade' },
            ].map((opt) => (
              <label
                key={opt.key}
                className="flex items-center justify-between gap-2 rounded border border-zinc-800/80 bg-[#140b1c] px-2.5 py-1.5 cursor-pointer"
              >
                <span className="text-zinc-300">{opt.label}:</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings[opt.key as keyof LiveDataSettings])}
                  onChange={(e) =>
                    update(opt.key as keyof LiveDataSettings, e.target.checked as never)
                  }
                  className="h-3.5 w-3.5 accent-pink-500 cursor-pointer"
                />
              </label>
            ))}
          </div>

          <div className="border-t border-zinc-800 pt-2.5 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.compactStrip}
                onChange={(e) => update('compactStrip', e.target.checked)}
                className="h-3.5 w-3.5 accent-pink-500"
              />
              <span className="text-zinc-300">Compact strip (hover header)</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.solidBackground}
                onChange={(e) => update('solidBackground', e.target.checked)}
                className="h-3.5 w-3.5 accent-pink-500"
              />
              <span className="text-zinc-300">Solid background</span>
            </label>

            <div className="flex items-center gap-2">
              <ColorPaletteInput
                label="Bg"
                value={settings.bgColor}
                onChange={(hex) => update('bgColor', hex)}
                compact
              />
              <input
                type="number"
                min="10"
                max="100"
                value={settings.bgOpacity}
                onChange={(e) => update('bgOpacity', Math.max(10, Math.min(100, Number(e.target.value))))}
                className="w-14 rounded border border-pink-500/40 bg-[#180e22] px-2 py-0.5 text-center font-mono-tabular text-zinc-100"
              />
              <span className="text-zinc-400">%</span>
            </div>
          </div>
        </div>
      )}

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

import React, { useState } from 'react';
import {
  ArrowLeftRight,
  Bluetooth,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  Gauge,
  Palette,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import type { ChaseConfig, ChaseTelemetry, MatchupState, RosterRider } from '../types';
import { FsLogoMark } from './FudgingSlackersDock';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  formatMinSec,
  formatMinSecSigned,
  parseTimeInputToSec,
} from '../utils/format';
import { hexToRgba, usePanelTheme } from '../utils/panelTheme';

function getPenChipStyle(pen: string, active = false): string {
  const clean = pen.replace(/^PEN\s+/i, '').trim().toUpperCase();
  if (clean === 'D') {
    return active
      ? 'border-pink-400 bg-pink-500/20 text-pink-200 shadow-[0_0_10px_rgba(236,72,153,0.35)]'
      : 'border-pink-500/45 bg-[#1b0e18] text-pink-300 hover:border-pink-400';
  }
  if (clean === 'C') {
    return active
      ? 'border-amber-400 bg-amber-500/20 text-amber-200 shadow-[0_0_10px_rgba(245,183,0,0.35)]'
      : 'border-amber-500/50 bg-[#1a140a] text-amber-300 hover:border-amber-400';
  }
  if (clean === 'B') {
    return 'border-cyan-500/50 bg-[#0b1820] text-cyan-300 hover:border-cyan-400';
  }
  return 'border-red-500/50 bg-[#1d0c10] text-red-300 hover:border-red-400';
}

function getPenTextColor(pen: string): string {
  const clean = pen.replace(/^PEN\s+/i, '').trim().toUpperCase();
  if (clean === 'D') return 'text-pink-400';
  if (clean === 'C') return 'text-amber-400';
  if (clean === 'B') return 'text-cyan-400';
  return 'text-red-400';
}

function isoToTimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds()
  ).padStart(2, '0')}`;
}

function timeInputToTodayIso(timeStr: string): string | null {
  const parts = timeStr.split(':').map(Number);
  if (parts.length < 2 || parts.some(Number.isNaN)) return null;
  const d = new Date();
  d.setHours(parts[0], parts[1], parts[2] ?? 0, 0);
  if (d.getTime() < Date.now() - 12 * 3600 * 1000) {
    d.setDate(d.getDate() + 1);
  }
  return d.toISOString();
}

interface ChaseControlWindowProps {
  telemetry: ChaseTelemetry;
  wsConnected: boolean;
  bleConnected: boolean;
  apiBase: string;
  standaloneWindow?: boolean;
  initialSettingsOpen?: boolean;
  onUpdateConfig: (patch: Partial<ChaseConfig>) => Promise<void>;
  onSendAction: (
    action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset',
    deltaSec?: number
  ) => Promise<void>;
  onUpdateMatchup: (
    patch: Partial<MatchupState> & { swap?: boolean; deficitDeltaSec?: number }
  ) => Promise<void>;
  onAddRosterRider: (
    zwiftId: string,
    pen: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateRosterPen: (id: number, pen: string) => Promise<void>;
  onRemoveRosterRider: (id: number) => Promise<void>;
  onSetWatchTarget: (target: 'auto' | 'self' | number) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenAuthModal?: () => void;
  onToggleChaseCards?: () => void;
  onClose?: () => void;
}

export const ChaseControlWindow: React.FC<ChaseControlWindowProps> = ({
  telemetry,
  wsConnected,
  bleConnected,
  apiBase,
  standaloneWindow = false,
  initialSettingsOpen = false,
  onUpdateConfig,
  onSendAction,
  onUpdateMatchup,
  onAddRosterRider,
  onUpdateRosterPen,
  onRemoveRosterRider,
  onSetWatchTarget,
  onRefresh,
  onOpenAuthModal,
  onToggleChaseCards,
  onClose,
}) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const [showRoster, setShowRoster] = useState(true);
  const [showSettings, setShowSettings] = useState(initialSettingsOpen);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [zwiftIdInput, setZwiftIdInput] = useState('');
  const [newRiderPen, setNewRiderPen] = useState('C');
  const [addingRider, setAddingRider] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [importingEvent, setImportingEvent] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const { theme, updateTheme, resetTheme } = usePanelTheme('chasehud', {
    bgColor: '#0d0814',
    bgOpacity: 88,
    borderColor: '#ec4899',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const handleAddRider = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = zwiftIdInput.trim();
    if (!raw) return;
    setAddingRider(true);
    setRosterError(null);
    try {
      const result = await onAddRosterRider(raw, newRiderPen);
      if (!result.ok) {
        setRosterError(result.error || 'Enter a numeric Zwift ID');
        return;
      }
      setZwiftIdInput('');
    } finally {
      setAddingRider(false);
    }
  };

  const handleImportEventRoster = async () => {
    setImportingEvent(true);
    try {
      const res = await fetch(`${apiBase}/api/roster/import-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        onOpenAuthModal?.();
      } else {
        await onRefresh();
      }
    } finally {
      setImportingEvent(false);
    }
  };

  const handleSelectChip = (rider: RosterRider) => {
    const clean = rider.pen.toUpperCase();
    if (clean === 'D') {
      void onUpdateMatchup({ targetRiderId: rider.id });
    } else {
      void onUpdateMatchup({ chaserRiderId: rider.id });
    }
  };

  const { config, derived, roster, matchup } = telemetry;
  const noBg = theme.bgOpacity <= 1;
  const hideHeader = theme.autoHideHeader && !styleOpen && !showSettings;

  return (
    <div
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}88` : 'transparent',
        boxShadow: noBg ? 'none' : `0 0 24px ${theme.borderColor}35`,
      }}
      className={`group rounded-2xl border text-zinc-100 flex flex-col overflow-hidden ${
        standaloneWindow ? 'min-h-screen' : ''
      }`}
    >
      {/* Single Clean Window Header (auto-hide optional) */}
      <div
        style={{
          backgroundColor: noBg ? 'rgba(19, 8, 26, 0.88)' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 8)),
          borderColor: `${theme.borderColor}35`,
        }}
        className={`items-center justify-between gap-2 border-b px-3.5 py-2 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <FsLogoMark size="sm" />
          <span
            style={{ borderColor: `${theme.accentColor}66`, color: theme.accentColor }}
            className="rounded border bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold tracking-[0.12em] uppercase"
          >
            Chase Control
          </span>
          <span
            title={telemetry.sourceLabel}
            className="inline-flex items-center gap-1.5 rounded border border-zinc-800 bg-[#14111b] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                wsConnected && telemetry.live
                  ? 'bg-emerald-400 animate-pulse'
                  : wsConnected
                    ? 'bg-amber-400'
                    : 'bg-red-500'
              }`}
            />
            {telemetry.source === 'zwift' ? 'ZWIFT' : 'LIVE'}
            {bleConnected && <Bluetooth className="h-3 w-3 text-sky-400" />}
          </span>
        </div>

        <div className="flex items-center gap-1.5 no-drag">
          {onToggleChaseCards && (
            <button
              type="button"
              onClick={onToggleChaseCards}
              title="Open / Close Chase Gap & Timer Bar"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 text-[11px] font-semibold text-amber-300 hover:border-amber-400 transition"
            >
              <Gauge className="h-3 w-3" />
              Gap Cards
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleRefresh()}
            title="Refresh live telemetry"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-700/80 bg-[#171220] text-zinc-300 hover:border-emerald-400 hover:text-emerald-300 transition"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            title="Colors, Transparency & Auto-Hide"
            className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
              styleOpen
                ? 'border-pink-400 bg-pink-500/15 text-pink-200'
                : 'border-zinc-700/80 bg-[#171220] text-zinc-300 hover:border-pink-400/70'
            }`}
          >
            <Palette className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={() => setShowSettings((s) => !s)}
            title="Chase Settings (Rollout, Deficit & Manual Pace)"
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition ${
              showSettings
                ? 'border-pink-400 bg-pink-500/15 text-pink-200'
                : 'border-zinc-700/80 bg-[#171220] text-zinc-300 hover:border-pink-400/70'
            }`}
          >
            <Settings className="h-3 w-3" />
            Settings
          </button>

          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              title={alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}
              className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
                alwaysOnTop
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                  : 'border-zinc-700/80 bg-[#171220] text-zinc-400'
              }`}
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close Chase Control"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-700/80 bg-[#171220] text-zinc-300 hover:border-red-500/60 hover:text-red-300 transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-3 space-y-2.5 flex-1 flex flex-col min-h-0">
        {styleOpen && (
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Accent"
          />
        )}

        {/* Matchup Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <select
              value={matchup.targetRiderId ?? ''}
              onChange={(e) =>
                void onUpdateMatchup({
                  targetRiderId: e.target.value ? Number(e.target.value) : null,
                })
              }
              title="Target (leading / started first)"
              className="h-8 rounded-md border border-pink-500/35 bg-[#150e19] px-2.5 text-xs font-semibold text-pink-200 focus:border-pink-400 focus:outline-none cursor-pointer"
            >
              {roster.length === 0 && <option value="">{config.targetPen}</option>}
              {roster.map((r) => (
                <option key={r.id} value={r.id} className="bg-[#120e18] text-zinc-100">
                  {r.name} ({r.pen})
                </option>
              ))}
            </select>

            <span className="text-[11px] font-semibold tracking-wider text-zinc-500 px-0.5">
              VS
            </span>

            <select
              value={matchup.chaserRiderId ?? ''}
              onChange={(e) =>
                void onUpdateMatchup({
                  chaserRiderId: e.target.value ? Number(e.target.value) : null,
                })
              }
              title="Chaser (chasing from behind)"
              className="h-8 rounded-md border border-amber-500/35 bg-[#17120c] px-2.5 text-xs font-semibold text-amber-200 focus:border-amber-400 focus:outline-none cursor-pointer"
            >
              {roster.length === 0 && <option value="">{config.chaserPen}</option>}
              {roster.map((r) => (
                <option key={r.id} value={r.id} className="bg-[#120e18] text-zinc-100">
                  {r.name} ({r.pen})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void onUpdateMatchup({ swap: true })}
              title="Swap Target & Chaser"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600 hover:text-white transition"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <select
              value={matchup.mode}
              onChange={(e) =>
                void onUpdateMatchup({ mode: e.target.value as 'Matchup' | 'Pen vs Pen' })
              }
              className="h-8 rounded-md border border-zinc-800 bg-[#14111b] px-2.5 text-xs font-medium text-zinc-200 focus:border-zinc-600 focus:outline-none cursor-pointer"
            >
              <option value="Matchup">Matchup</option>
              <option value="Pen vs Pen">Pen vs Pen</option>
            </select>

            <button
              type="button"
              onClick={() => setShowRoster((s) => !s)}
              className={`inline-flex h-8 items-center gap-1 rounded-md px-3 text-xs font-semibold transition ${
                showRoster
                  ? 'border border-amber-400 bg-amber-500/10 text-amber-300'
                  : 'border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600'
              }`}
            >
              Roster
              {showRoster ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void onSendAction('reset')}
              title="Reset Chase Timer & Gap"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600 hover:text-white transition"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Live Auto Pen Rollout Banner */}
        {config.autoStartEnabled && derived.racePhase !== 'MANUAL' && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3.5 py-2 text-xs font-mono-tabular uppercase tracking-wider ${
              derived.racePhase === 'PRE_TARGET'
                ? 'border-pink-500/45 bg-pink-950/25 text-pink-200'
                : derived.racePhase === 'TARGET_OUT_CHASER_WAITING'
                  ? 'border-amber-400/60 bg-amber-950/30 text-amber-200'
                  : 'border-emerald-500/40 bg-emerald-950/20 text-emerald-300'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              <Clock className="h-3.5 w-3.5" />
              {derived.racePhase === 'PRE_TARGET' && (
                <span>
                  AUTO TIMER · {config.targetPen} LEAVES IN{' '}
                  {formatMinSec(derived.targetCountdownSec ?? 0)}
                </span>
              )}
              {derived.racePhase === 'TARGET_OUT_CHASER_WAITING' && (
                <span>
                  {config.targetPen} ON ROAD · {config.chaserPen} LEAVES IN{' '}
                  {formatMinSec(derived.chaserCountdownSec ?? 0)}
                </span>
              )}
              {derived.racePhase === 'RACING' && (
                <span>AUTO TIMER LIVE · ALL PENS ROLLED OUT</span>
              )}
            </div>
            <div className="text-[11px] text-zinc-300">
              {config.targetPen}: {isoToTimeInput(config.targetStartIso) || '--:--:--'} &nbsp;·&nbsp;{' '}
              {config.chaserPen}: {isoToTimeInput(config.chaserStartIso) || '--:--:--'}
            </div>
          </div>
        )}

        {/* Single Clean Settings Drawer */}
        {showSettings && (
          <div className="space-y-1.5 rounded-lg border border-pink-500/25 bg-[#12091a]/90 p-2">
            {/* AUTO PEN ROLLOUT TIMER Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-pink-500/30 bg-[#190c17]/90 px-3 py-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase text-pink-400">
                  <Clock className="h-3.5 w-3.5" />
                  PEN ROLLOUT:
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-mono-tabular text-zinc-300">
                  <span className="text-pink-300">{config.targetPen}</span>
                  <input
                    type="time"
                    step="1"
                    value={isoToTimeInput(config.targetStartIso)}
                    onChange={(e) => {
                      const iso = timeInputToTodayIso(e.target.value);
                      if (!iso) return;
                      const chaserIso = new Date(
                        new Date(iso).getTime() + Math.max(0, matchup.deficitSec) * 1000
                      ).toISOString();
                      void onUpdateConfig({
                        autoStartEnabled: true,
                        targetStartIso: iso,
                        chaserStartIso: chaserIso,
                      });
                    }}
                    className="rounded border border-zinc-700/80 bg-[#120d17] px-2 py-1 text-xs text-zinc-100 [color-scheme:dark] focus:border-pink-400 focus:outline-none"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-mono-tabular text-zinc-300">
                  <span className="text-amber-300">{config.chaserPen}</span>
                  <input
                    type="time"
                    step="1"
                    value={isoToTimeInput(config.chaserStartIso)}
                    onChange={(e) => {
                      const iso = timeInputToTodayIso(e.target.value);
                      if (!iso) return;
                      const targetIso =
                        config.targetStartIso ||
                        new Date(
                          new Date(iso).getTime() - Math.max(0, matchup.deficitSec) * 1000
                        ).toISOString();
                      const nextDelay = Math.max(
                        0,
                        Math.round(
                          (new Date(iso).getTime() - new Date(targetIso).getTime()) / 1000
                        )
                      );
                      void onUpdateMatchup({ deficitSec: nextDelay });
                      void onUpdateConfig({
                        autoStartEnabled: true,
                        targetStartIso: targetIso,
                        chaserStartIso: iso,
                      });
                    }}
                    className="rounded border border-zinc-700/80 bg-[#120d17] px-2 py-1 text-xs text-zinc-100 [color-scheme:dark] focus:border-amber-400 focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const now = Date.now();
                    const targetIso = new Date(now + 15 * 1000).toISOString();
                    const chaserIso = new Date(
                      now + (15 + Math.max(15, matchup.deficitSec)) * 1000
                    ).toISOString();
                    void onUpdateConfig({
                      autoStartEnabled: true,
                      targetStartIso: targetIso,
                      chaserStartIso: chaserIso,
                    });
                  }}
                  title="Schedule Target Pen rollout 15s from now to test auto timer"
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-pink-400 transition"
                >
                  +15s Test
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateConfig({ autoStartEnabled: !config.autoStartEnabled })
                  }
                  className={`rounded border px-2.5 py-1 text-[11px] font-mono-tabular font-bold transition ${
                    config.autoStartEnabled
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-700/80 bg-[#141118] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {config.autoStartEnabled ? 'AUTO ON' : 'AUTO OFF'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateConfig({
                      autoStartEnabled: false,
                      targetStartIso: null,
                      chaserStartIso: null,
                    })
                  }
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2 py-1 text-[11px] font-mono-tabular text-zinc-400 hover:text-red-300 transition"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* DEFICIT Row */}
            <div className="flex items-center justify-between rounded-md border border-amber-500/30 bg-[#1b140b]/90 px-3 py-2">
              <div className="flex items-center gap-2 text-xs font-bold tracking-wider uppercase">
                <span className="text-amber-400">DEFICIT:</span>
                <span className="font-mono-tabular text-white">
                  {formatMinSecSigned(matchup.deficitSec)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void onUpdateMatchup({ deficitDeltaSec: -60 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  -1m
                </button>
                <button
                  type="button"
                  onClick={() => void onUpdateMatchup({ deficitDeltaSec: 60 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  +1m
                </button>
                <button
                  type="button"
                  onClick={() => void onUpdateMatchup({ deficitSec: 540 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  +9m
                </button>
                <button
                  type="button"
                  onClick={() => void onUpdateMatchup({ deficitSec: 0 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  0
                </button>
              </div>
            </div>

            {/* Quick Manual Pace / Course Inputs */}
            <div className="grid grid-cols-5 gap-2 rounded-md border border-zinc-800/80 bg-[#110e17] px-3 py-2">
              <label className="block">
                <span className="block text-[9px] font-semibold tracking-[0.14em] uppercase text-zinc-500 mb-0.5">
                  GAP (M:S)
                </span>
                <input
                  type="text"
                  defaultValue={formatMinSec(config.gapSec)}
                  key={`gapSec-${Math.round(config.gapSec)}`}
                  onBlur={(e) => {
                    const parsed = parseTimeInputToSec(e.target.value);
                    if (parsed !== null) void onUpdateConfig({ gapSec: parsed });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const parsed = parseTimeInputToSec((e.target as HTMLInputElement).value);
                      if (parsed !== null) void onUpdateConfig({ gapSec: parsed });
                    }
                  }}
                  className="w-full rounded border border-zinc-800 bg-[#0b0910] px-2 py-1 text-xs font-mono-tabular text-zinc-100 focus:border-amber-400 focus:outline-none"
                />
              </label>
              {[
                { label: 'CLOSE S/KM', key: 'closingSecPerKm', val: config.closingSecPerKm },
                { label: 'COURSE KM', key: 'courseKm', val: Number(config.courseKm.toFixed(2)) },
                { label: 'SPEED KM/H', key: 'speedKmh', val: config.speedKmh },
                { label: 'POWER W', key: 'powerW', val: config.powerW },
              ].map((item) => (
                <label key={item.key} className="block">
                  <span className="flex items-center justify-between gap-1 text-[9px] font-semibold tracking-[0.12em] uppercase text-zinc-500 mb-0.5">
                    <span>{item.label}</span>
                    {item.key === 'closingSecPerKm' && (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.preventDefault();
                          const targetDist = Math.max(1, config.courseKm - 1);
                          const needed = Number((Math.max(0, config.gapSec) / targetDist).toFixed(2));
                          void onUpdateConfig({ closingSecPerKm: needed });
                        }}
                        title="Set closing s/km so C Pen catches D Pen with 1 km to spare"
                        className="cursor-pointer rounded border border-amber-400/60 bg-amber-500/15 px-1 text-[8px] font-black text-amber-300 hover:bg-amber-500/30"
                      >
                        @ -1KM
                      </button>
                    )}
                    {item.key === 'courseKm' && (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.preventDefault();
                          const nextLocked = !config.courseKmLocked;
                          void onUpdateConfig(
                            nextLocked
                              ? { courseKmLocked: true, courseTotalKm: 100, courseKm: 100 }
                              : { courseKmLocked: false }
                          );
                        }}
                        title="Toggle between Locked 100 km and Live Route KM"
                        className={`cursor-pointer rounded border px-1 text-[8px] font-black ${
                          config.courseKmLocked
                            ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {config.courseKmLocked ? 'LOCK 100' : 'ROUTE KM'}
                      </button>
                    )}
                  </span>
                  <input
                    type="number"
                    step="any"
                    defaultValue={item.val}
                    key={`${item.key}-${Math.round(item.val * 10)}`}
                    onBlur={(e) => {
                      const n = Number(e.target.value);
                      if (!Number.isNaN(n)) void onUpdateConfig(item.key === 'courseKm' ? { courseKm: n, courseTotalKm: n, courseKmLocked: true } : { [item.key]: n });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const n = Number((e.target as HTMLInputElement).value);
                        if (!Number.isNaN(n)) void onUpdateConfig(item.key === 'courseKm' ? { courseKm: n, courseTotalKm: n, courseKmLocked: true } : { [item.key]: n });
                      }
                    }}
                    className="w-full rounded border border-zinc-800 bg-[#0b0910] px-2 py-1 text-xs font-mono-tabular text-zinc-100 focus:border-amber-400 focus:outline-none"
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Roster Quick Chips */}
        {roster.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {roster.map((r) => {
              const isSelected =
                r.id === matchup.targetRiderId || r.id === matchup.chaserRiderId;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => handleSelectChip(r)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-bold tracking-wide uppercase transition ${getPenChipStyle(
                    r.pen,
                    isSelected
                  )}`}
                >
                  {r.name} · {r.pen}
                </button>
              );
            })}
          </div>
        )}

        {/* Roster Input + List */}
        {showRoster && (
          <div className="space-y-2 pt-1 flex-1 flex flex-col min-h-0">
            <form onSubmit={handleAddRider} className="flex items-center gap-2">
              <input
                type="text"
                value={zwiftIdInput}
                onChange={(e) => {
                  setZwiftIdInput(e.target.value);
                  if (rosterError) setRosterError(null);
                }}
                placeholder="Zwift ID (or comma-separated IDs)..."
                className="flex-1 h-9 rounded-md border border-zinc-800 bg-[#120f1a] px-3 text-xs font-mono-tabular text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
              />
              <select
                value={newRiderPen}
                onChange={(e) => setNewRiderPen(e.target.value)}
                className="h-9 rounded-md border border-zinc-800 bg-[#15121e] px-2 text-xs font-semibold text-zinc-200 focus:border-amber-400 focus:outline-none cursor-pointer"
              >
                {['A', 'B', 'C', 'D', 'E'].map((p) => (
                  <option key={p} value={p}>
                    Pen {p}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleImportEventRoster()}
                disabled={importingEvent}
                className="inline-flex h-9 items-center gap-1 rounded-md border border-zinc-800 bg-[#15121e] px-3 text-xs font-semibold text-zinc-200 hover:border-pink-500/50 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                Event/Live ({roster.length})
              </button>
              <button
                type="submit"
                disabled={addingRider}
                className="inline-flex h-9 items-center gap-1 rounded-md border border-zinc-700 bg-[#1b1726] px-3.5 text-xs font-semibold text-zinc-100 hover:border-amber-400 disabled:opacity-50 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                {addingRider ? 'Adding...' : 'Add'}
              </button>
            </form>
            {rosterError && (
              <div className="text-[11px] text-red-400 font-mono-tabular px-1">
                {rosterError}
              </div>
            )}

            <div className="space-y-1.5 overflow-y-auto pr-0.5">
              {roster.map((rider) => (
                <div
                  key={rider.id}
                  className="flex items-center justify-between rounded-md border border-zinc-800/70 bg-[#120f19]/90 px-3.5 py-2 hover:border-zinc-700 transition"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectChip(rider)}
                    className={`text-left text-xs font-bold tracking-wide uppercase ${getPenTextColor(
                      rider.pen
                    )}`}
                  >
                    {rider.name}
                  </button>

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void onSetWatchTarget(rider.id)}
                      title={`Watch ${rider.name} for all HUD stats`}
                      className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase transition inline-flex items-center gap-1 ${
                        telemetry.watching.id === rider.id
                          ? 'border-pink-400 bg-pink-500/20 text-pink-200'
                          : 'border-zinc-700/80 bg-[#171321] text-zinc-400 hover:border-pink-400 hover:text-pink-300'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      {telemetry.watching.id === rider.id ? 'Watching' : 'Watch'}
                    </button>

                    <select
                      value={rider.pen}
                      onChange={(e) => void onUpdateRosterPen(rider.id, e.target.value)}
                      className="h-7 rounded border border-zinc-700/80 bg-[#171321] px-2 text-xs font-semibold text-zinc-200 focus:border-amber-400 focus:outline-none cursor-pointer"
                    >
                      {['A', 'B', 'C', 'D', 'E'].map((p) => (
                        <option key={p} value={p}>
                          Pen {p}
                        </option>
                      ))}
                    </select>

                    <span className="w-16 text-right text-xs font-mono-tabular text-zinc-400">
                      {rider.wkg > 0 ? `${rider.wkg.toFixed(1)} W/kg` : rider.status}
                    </span>

                    <button
                      type="button"
                      onClick={() => void onRemoveRosterRider(rider.id)}
                      title="Remove rider"
                      className="text-zinc-500 hover:text-red-400 transition"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

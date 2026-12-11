import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Bluetooth,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  MousePointerClick,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import { useChaseSocket } from './hooks/useChaseSocket';
import { useBleTrainer } from './hooks/useBleTrainer';
import { HeroGlowCards } from './components/HeroGlowCards';
import { ConnectionModal } from './components/ConnectionModal';
import { FudgingSlackersDock, type ModPanelId } from './components/FudgingSlackersDock';
import { LiveDataWindow } from './components/LiveDataWindow';
import { VsMatchupPill } from './components/VsMatchupPill';
import { RouteInfoWindow } from './components/RouteInfoWindow';
import { NearbyRidersWindow } from './components/NearbyRidersWindow';
import { formatClockMmSs, formatMmSs } from './utils/format';
import type { RosterRider } from './types';

interface ElectronOverlayBridge {
  isElectron: boolean;
  setAlwaysOnTop: (enabled: boolean) => Promise<boolean>;
  setOpacity: (opacity: number) => Promise<void>;
  setCompact: (compact: boolean) => Promise<void>;
  setClickThrough: (locked: boolean) => Promise<boolean>;
  togglePanel: (panel: string, openSettings?: boolean) => Promise<boolean>;
  setHidePanels: (hidden: boolean) => Promise<void>;
  resizeSelf: (width: number | null, height: number) => Promise<void>;
  minimizeApp: () => void;
  onClickThroughChanged: (cb: (locked: boolean) => void) => () => void;
  onPanelClosed: (cb: (panel: string) => void) => () => void;
  closeApp: () => void;
}

declare global {
  interface Window {
    electronOverlay?: ElectronOverlayBridge;
  }
}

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
  // If more than 12 hours in the past, assume tomorrow's start
  if (d.getTime() < Date.now() - 12 * 3600 * 1000) {
    d.setDate(d.getDate() + 1);
  }
  return d.toISOString();
}

export function App() {
  const {
    telemetry,
    wsConnected,
    error,
    apiBase,
    updateConfig,
    sendAction,
    updateMatchup,
    addRosterRider,
    updateRosterPen,
    removeRosterRider,
    setWatchTarget,
    refresh,
  } = useChaseSocket();
  const ble = useBleTrainer(apiBase);

  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const searchParams = new URLSearchParams(window.location.search);
  const panelParam = searchParams.get('panel');
  const openLiveSettingsParam = searchParams.get('settings') === '1';

  const [showRoster, setShowRoster] = useState(true);
  const [showSettings, setShowSettings] = useState(true);
  const [panelsHidden, setPanelsHidden] = useState(false);
  const [openPanels, setOpenPanels] = useState<Record<ModPanelId, boolean>>({
    livedata: false,
    vs: false,
    route: false,
    nearby: false,
  });
  const [liveDataSettingsOpen, setLiveDataSettingsOpen] = useState(false);
  const [glowSizePct, setGlowSizePct] = useState(100);
  const [statSizePct, setStatSizePct] = useState(100);
  const [zwiftIdInput, setZwiftIdInput] = useState('');
  const [newRiderPen, setNewRiderPen] = useState('C');
  const [addingRider, setAddingRider] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [opacity, setOpacity] = useState(0.96);
  const [clickThrough, setClickThrough] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [importingEvent, setImportingEvent] = useState(false);

  useEffect(() => {
    if (!window.electronOverlay) return;
    const offClick = window.electronOverlay.onClickThroughChanged((locked) => {
      setClickThrough(locked);
    });
    const offPanel = window.electronOverlay.onPanelClosed((panel) => {
      if (panel === 'livedata' || panel === 'vs' || panel === 'route' || panel === 'nearby') {
        setOpenPanels((prev) => ({ ...prev, [panel]: false }));
      }
    });
    return () => {
      offClick();
      offPanel();
    };
  }, []);

  // Global hotkeys: ↑/↓ nudge gap, Space pause/resume
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'SELECT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if (isInput || modalOpen) return;

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        void sendAction('nudge', 5);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        void sendAction('nudge', -5);
      } else if (e.code === 'Space') {
        e.preventDefault();
        void sendAction('togglePause');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, sendAction]);

  const handleTogglePin = async () => {
    const next = !alwaysOnTop;
    setAlwaysOnTop(next);
    await window.electronOverlay?.setAlwaysOnTop(next);
  };

  const handleOpacityChange = async (val: number) => {
    setOpacity(val);
    await window.electronOverlay?.setOpacity(val);
  };

  const handleToggleClickThrough = async () => {
    const next = !clickThrough;
    setClickThrough(next);
    await window.electronOverlay?.setClickThrough(next);
  };

  const handleAddRider = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = zwiftIdInput.trim();
    if (!raw) return;
    setAddingRider(true);
    setRosterError(null);
    try {
      const result = await addRosterRider(raw, newRiderPen);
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
        // Open connection modal if no Zwift event is loaded yet
        setModalOpen(true);
      } else {
        await refresh();
      }
    } finally {
      setImportingEvent(false);
    }
  };

  const handleSelectChip = (rider: RosterRider) => {
    const clean = rider.pen.toUpperCase();
    if (clean === 'D') {
      void updateMatchup({ targetRiderId: rider.id });
    } else {
      void updateMatchup({ chaserRiderId: rider.id });
    }
  };

  if (!telemetry) {
    return (
      <div className="min-h-screen bg-[#0a070f] text-zinc-300 flex flex-col items-center justify-center gap-3 p-6">
        <div className="flex items-center gap-2 text-xs font-mono-tabular tracking-widest uppercase">
          <span className="h-2 w-2 rounded-full bg-pink-500 animate-pulse" />
          Connecting to Local Chase API...
        </div>
        {error && <div className="text-xs text-red-400">{error}</div>}
      </div>
    );
  }

  // Dedicated standalone floating mod windows
  if (panelParam === 'livedata') {
    return (
      <LiveDataWindow
        telemetry={telemetry}
        standaloneWindow
        initialSettingsOpen={openLiveSettingsParam}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }
  if (panelParam === 'vs') {
    return (
      <VsMatchupPill
        telemetry={telemetry}
        standaloneWindow
        onSwap={() => void updateMatchup({ swap: true })}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }
  if (panelParam === 'route') {
    return (
      <RouteInfoWindow
        telemetry={telemetry}
        standaloneWindow
        initialSettingsOpen={openLiveSettingsParam}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }
  if (panelParam === 'nearby') {
    return (
      <NearbyRidersWindow
        telemetry={telemetry}
        standaloneWindow
        onWatchRider={(target) => void setWatchTarget(target)}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  const handleTogglePanel = async (panel: ModPanelId, openSettings = false) => {
    if (isElectron && window.electronOverlay) {
      const isOpen = await window.electronOverlay.togglePanel(panel, openSettings);
      setOpenPanels((prev) => ({ ...prev, [panel]: isOpen }));
    } else {
      if (panel === 'livedata' && openSettings) {
        setOpenPanels((prev) => ({ ...prev, livedata: true }));
        setLiveDataSettingsOpen(true);
      } else {
        setOpenPanels((prev) => ({ ...prev, [panel]: !prev[panel] }));
      }
    }
  };

  const handleToggleHidePanels = async () => {
    const next = !panelsHidden;
    setPanelsHidden(next);
    await window.electronOverlay?.setHidePanels(next);
  };

  const { config, derived, roster, matchup } = telemetry;
  const isCaught = derived.gapStatus === 'CAUGHT';
  const gapDisplay =
    derived.racePhase === 'PRE_TARGET' ? '--:--' : formatMmSs(config.gapSec, true);
  const timerDisplay =
    derived.racePhase === 'PRE_TARGET' && derived.targetCountdownSec !== null
      ? `-${formatClockMmSs(derived.targetCountdownSec)}`
      : formatClockMmSs(config.elapsedSec);
  const netDeltaSec = Math.round(config.gapSec - matchup.deficitSec);
  const netTimeDisplay =
    config.elapsedSec === 0 ? '--:--' : formatMmSs(netDeltaSec, true);

  const statScale = Math.max(0.7, Math.min(1.25, statSizePct / 100));

  return (
    <div
      className={`min-h-screen text-zinc-100 flex flex-col ${
        isElectron
          ? 'bg-[#0a070f]/95 border border-zinc-800/80 rounded-xl overflow-hidden'
          : 'bg-[#0a070f]'
      }`}
      style={{
        backgroundImage:
          'radial-gradient(circle at 18% 0%, rgba(245,183,0,0.08), transparent 40%), radial-gradient(circle at 82% 0%, rgba(236,72,153,0.10), transparent 42%)',
      }}
    >
      <div className="mx-auto w-full max-w-5xl px-3 sm:px-4 py-3 space-y-2.5 flex-1 flex flex-col">
        {/* FS Slacker HUD Top Dock Bar */}
        <FudgingSlackersDock
          statusText={telemetry.sourceLabel}
          openPanels={openPanels}
          panelsHidden={panelsHidden}
          alwaysOnTop={alwaysOnTop}
          clickThrough={clickThrough}
          showSettings={showSettings}
          isElectron={isElectron}
          onTogglePanel={(panel, openSettings) => void handleTogglePanel(panel, openSettings)}
          onTogglePanelsHidden={() => void handleToggleHidePanels()}
          onToggleSettings={() => setShowSettings((s) => !s)}
          onOpenAuthModal={() => setModalOpen(true)}
          onTogglePin={() => void handleTogglePin()}
          onToggleClickThrough={() => void handleToggleClickThrough()}
          onMinimize={() => window.electronOverlay?.minimizeApp()}
          onQuit={() => (isElectron ? window.electronOverlay?.closeApp() : setModalOpen(true))}
        />

        {!panelsHidden && (
          <>
            {/* Inline Mod Panel Previews when toggled in browser mode */}
            {!isElectron && openPanels.livedata && (
              <LiveDataWindow
                telemetry={telemetry}
                initialSettingsOpen={liveDataSettingsOpen}
                onClose={() => {
                  setOpenPanels((p) => ({ ...p, livedata: false }));
                  setLiveDataSettingsOpen(false);
                }}
              />
            )}

            {!isElectron && openPanels.vs && (
              <VsMatchupPill
                telemetry={telemetry}
                onSwap={() => void updateMatchup({ swap: true })}
                onClose={() => setOpenPanels((p) => ({ ...p, vs: false }))}
              />
            )}

            {!isElectron && openPanels.route && (
              <RouteInfoWindow
                telemetry={telemetry}
                onClose={() => setOpenPanels((p) => ({ ...p, route: false }))}
              />
            )}

            {!isElectron && openPanels.nearby && (
              <NearbyRidersWindow
                telemetry={telemetry}
                onWatchRider={(target) => void setWatchTarget(target)}
                onClose={() => setOpenPanels((p) => ({ ...p, nearby: false }))}
              />
            )}

            {/* Top Angled Glowing Cards */}
            <HeroGlowCards
              gapDisplay={gapDisplay}
              timerDisplay={timerDisplay}
              scalePct={glowSizePct}
              isCaught={isCaught}
              isElectron={isElectron}
            />

        {/* Matchup & Toolbar Bar */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 pt-0.5 ${
            isElectron ? 'drag-region' : ''
          }`}
        >
          {/* Left: Rider / Pen Matchup Selectors */}
          <div className="flex items-center gap-1.5 no-drag flex-wrap">
            <select
              value={matchup.targetRiderId ?? ''}
              onChange={(e) =>
                void updateMatchup({
                  targetRiderId: e.target.value ? Number(e.target.value) : null,
                })
              }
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
                void updateMatchup({
                  chaserRiderId: e.target.value ? Number(e.target.value) : null,
                })
              }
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
              onClick={() => void updateMatchup({ swap: true })}
              title="Swap Target & Chaser"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600 hover:text-white transition"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Right: Roster, Mode, Live Zwift/BLE, Overlay Controls */}
          <div className="flex items-center gap-1.5 no-drag flex-wrap">
            {/* Live Source Pill (opens Zwift/BLE Modal) */}
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              title={telemetry.sourceLabel}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-zinc-800 bg-[#14111b] px-2.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-200 hover:border-pink-500/50 transition"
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
              {ble.connected && <Bluetooth className="h-3 w-3 text-sky-400" />}
            </button>

            <button
              type="button"
              onClick={() => setShowRoster((s) => !s)}
              className={`inline-flex h-8 items-center gap-1 rounded-md px-3 text-xs font-semibold transition ${
                showRoster
                  ? 'border border-amber-400 bg-amber-500/10 text-amber-300 shadow-[0_0_12px_rgba(245,183,0,0.2)]'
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

            <select
              value={matchup.mode}
              onChange={(e) =>
                void updateMatchup({ mode: e.target.value as 'Matchup' | 'Pen vs Pen' })
              }
              className="h-8 rounded-md border border-zinc-800 bg-[#14111b] px-2.5 text-xs font-medium text-zinc-200 focus:border-zinc-600 focus:outline-none cursor-pointer"
            >
              <option value="Matchup">Matchup</option>
              <option value="Pen vs Pen">Pen vs Pen</option>
            </select>

            {isElectron && (
              <div className="flex items-center gap-1 border-l border-zinc-800 pl-1.5">
                <input
                  type="range"
                  min="0.45"
                  max="1"
                  step="0.05"
                  value={opacity}
                  onChange={(e) => void handleOpacityChange(Number(e.target.value))}
                  title={`Opacity: ${Math.round(opacity * 100)}%`}
                  className="w-12 accent-pink-500 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => void handleTogglePin()}
                  title={alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}
                  className={`flex h-8 w-8 items-center justify-center rounded-md border transition ${
                    alwaysOnTop
                      ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                      : 'border-zinc-800 bg-[#14111b] text-zinc-400'
                  }`}
                >
                  {alwaysOnTop ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleClickThrough()}
                  title="Click-Through Lock (Ctrl+Shift+L)"
                  className={`flex h-8 w-8 items-center justify-center rounded-md border transition ${
                    clickThrough
                      ? 'border-pink-500/60 bg-pink-500/15 text-pink-300'
                      : 'border-zinc-800 bg-[#14111b] text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  <MousePointerClick className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowSettings((s) => !s)}
              title="Toggle Deficit & Size Sliders"
              className={`flex h-8 w-8 items-center justify-center rounded-md border transition ${
                showSettings
                  ? 'border-pink-500/50 bg-pink-500/10 text-pink-300'
                  : 'border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600'
              }`}
            >
              <Settings className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void sendAction('reset')}
              title="Reset Chase Timer & Gap"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600 hover:text-white transition"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => (isElectron ? window.electronOverlay?.closeApp() : setModalOpen(true))}
              title={isElectron ? 'Close Window' : 'Connection Settings'}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-red-500/60 hover:text-red-300 transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {clickThrough && (
          <div className="rounded border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-center text-[10px] font-mono-tabular uppercase tracking-widest text-amber-300">
            Click-Through Locked — Press Ctrl+Shift+L to unlock
          </div>
        )}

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
                  {formatClockMmSs(derived.targetCountdownSec ?? 0)}
                </span>
              )}
              {derived.racePhase === 'TARGET_OUT_CHASER_WAITING' && (
                <span>
                  {config.targetPen} ON ROAD · {config.chaserPen} LEAVES IN{' '}
                  {formatClockMmSs(derived.chaserCountdownSec ?? 0)}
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

        {/* Deficit & Card Size Sliders */}
        {showSettings && (
          <div className="space-y-1.5">
            {/* AUTO PEN ROLLOUT TIMER Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-pink-500/35 bg-[#190c17]/90 px-3.5 py-2">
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
                      void updateConfig({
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
                      void updateMatchup({ deficitSec: nextDelay });
                      void updateConfig({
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
                    void updateConfig({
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
                    void updateConfig({ autoStartEnabled: !config.autoStartEnabled })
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
                    void updateConfig({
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
            <div className="flex items-center justify-between rounded-md border border-amber-500/35 bg-[#1b140b]/90 px-3.5 py-2">
              <div className="flex items-center gap-2 text-xs font-bold tracking-wider uppercase">
                <span className="text-amber-400">DEFICIT:</span>
                <span className="font-mono-tabular text-white">
                  {formatMmSs(matchup.deficitSec, true)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void updateMatchup({ deficitDeltaSec: -60 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  -1m
                </button>
                <button
                  type="button"
                  onClick={() => void updateMatchup({ deficitDeltaSec: 60 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  +1m
                </button>
                <button
                  type="button"
                  onClick={() => void updateMatchup({ deficitSec: 540 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  +9m
                </button>
                <button
                  type="button"
                  onClick={() => void updateMatchup({ deficitSec: 0 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  0
                </button>
              </div>
            </div>

            {/* GLOWING CARDS SIZE Slider */}
            <div className="flex items-center justify-between gap-4 rounded-md border border-pink-500/30 bg-[#190c16]/90 px-3.5 py-2">
              <div className="text-xs font-bold tracking-wider uppercase text-pink-400">
                GLOWING CARDS SIZE: <span className="text-pink-200 font-mono-tabular">{glowSizePct}%</span>
              </div>
              <input
                type="range"
                min="65"
                max="130"
                step="5"
                value={glowSizePct}
                onChange={(e) => setGlowSizePct(Number(e.target.value))}
                className="w-40 sm:w-52 accent-sky-500 cursor-pointer"
              />
            </div>

            {/* RACE STAT CARDS SIZE Slider */}
            <div className="flex items-center justify-between gap-4 rounded-md border border-amber-500/30 bg-[#1b140b]/90 px-3.5 py-2">
              <div className="text-xs font-bold tracking-wider uppercase text-amber-400">
                RACE STAT CARDS SIZE: <span className="text-amber-200 font-mono-tabular">{statSizePct}%</span>
              </div>
              <input
                type="range"
                min="75"
                max="125"
                step="5"
                value={statSizePct}
                onChange={(e) => setStatSizePct(Number(e.target.value))}
                className="w-40 sm:w-52 accent-sky-500 cursor-pointer"
              />
            </div>

            {/* Quick Manual Pace / Course Inputs */}
            <div className="grid grid-cols-5 gap-2 rounded-md border border-zinc-800/80 bg-[#110e17] px-3 py-2">
              {[
                { label: 'GAP S', key: 'gapSec', val: Number(config.gapSec.toFixed(1)) },
                { label: 'CLOSE S/KM', key: 'closingSecPerKm', val: config.closingSecPerKm },
                { label: 'COURSE KM', key: 'courseKm', val: Number(config.courseKm.toFixed(2)) },
                { label: 'SPEED KM/H', key: 'speedKmh', val: config.speedKmh },
                { label: 'POWER W', key: 'powerW', val: config.powerW },
              ].map((item) => (
                <label key={item.key} className="block">
                  <span className="block text-[9px] font-semibold tracking-[0.14em] uppercase text-zinc-500 mb-0.5">
                    {item.label}
                  </span>
                  <input
                    type="number"
                    step="any"
                    defaultValue={item.val}
                    key={`${item.key}-${Math.round(item.val * 10)}`}
                    onBlur={(e) => {
                      const n = Number(e.target.value);
                      if (!Number.isNaN(n)) void updateConfig({ [item.key]: n });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const n = Number((e.target as HTMLInputElement).value);
                        if (!Number.isNaN(n)) void updateConfig({ [item.key]: n });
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
          <div className="flex flex-wrap gap-1.5 pt-0.5">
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

        {/* 4-Column Race Stat Cards */}
        <div
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
          style={{
            transform: `scale(${statScale})`,
            transformOrigin: 'top center',
          }}
        >
          {/* TIMER */}
          <button
            type="button"
            onClick={() => void sendAction('togglePause')}
            className="rounded-lg border border-zinc-800/90 bg-[#14121d] px-4 py-3 text-center hover:border-emerald-500/40 transition"
          >
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.14em] uppercase text-zinc-400">
              <span>TIMER</span>
              {config.paused ? (
                <Play className="h-3 w-3 text-emerald-400 fill-emerald-400" />
              ) : (
                <Pause className="h-3 w-3 text-amber-400" />
              )}
            </div>
            <div className="mt-1 text-2xl font-mono-tabular font-bold text-white">
              {timerDisplay}
            </div>
          </button>

          {/* NET TIME */}
          <div className="rounded-lg border border-zinc-800/90 bg-[#14121d] px-4 py-3 text-center">
            <div className="text-[11px] font-semibold tracking-[0.14em] uppercase text-zinc-400">
              NET TIME
            </div>
            <div
              className={`mt-1 text-2xl font-mono-tabular font-bold ${
                netDeltaSec < 0
                  ? 'text-emerald-400'
                  : netDeltaSec > 0
                    ? 'text-pink-400'
                    : 'text-sky-500'
              }`}
            >
              {netTimeDisplay}
            </div>
          </div>

          {/* DISTANCE */}
          <div className="rounded-lg border border-zinc-800/90 bg-[#14121d] px-4 py-3 text-center">
            <div className="text-[11px] font-semibold tracking-[0.14em] uppercase text-zinc-400">
              DISTANCE
            </div>
            <div className="mt-1 text-2xl font-mono-tabular font-bold text-zinc-100">
              {config.courseKm > 0 ? `${config.courseKm.toFixed(2)} km` : '-- m'}
            </div>
          </div>

          {/* TIME TO CATCH */}
          <div className="rounded-lg border border-zinc-800/90 bg-[#14121d] px-4 py-3 text-center">
            <div className="text-[11px] font-semibold tracking-[0.14em] uppercase text-zinc-400">
              TIME TO CATCH
            </div>
            <div className="mt-1 text-2xl font-mono-tabular font-bold text-zinc-100">
              {derived.timeToCatchSec !== null
                ? formatClockMmSs(derived.timeToCatchSec)
                : '--'}
            </div>
            <div className="mt-0.5 text-[10px] font-mono-tabular text-zinc-500">
              {derived.powerNeededW !== null ? `${derived.powerNeededW}W REQ` : ''}
              {derived.kmToSpare !== null && derived.kmToSpare >= 0
                ? ` · ${derived.kmToSpare.toFixed(1)}KM SPARE`
                : ''}
            </div>
          </div>
        </div>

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
                      onClick={() => void setWatchTarget(rider.id)}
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
                      onChange={(e) => void updateRosterPen(rider.id, e.target.value)}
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
                      onClick={() => void removeRosterRider(rider.id)}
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
          </>
        )}
      </div>

      <ConnectionModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        telemetry={telemetry}
        wsConnected={wsConnected}
        apiBase={apiBase || window.location.origin}
        ble={ble}
        onUpdateConfig={updateConfig}
        onRefresh={refresh}
      />
    </div>
  );
}

export default App;

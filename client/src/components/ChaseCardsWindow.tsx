import React, { useEffect, useState } from 'react';
import { Minus, Palette, Pause, Pin, PinOff, Play, Plus, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { HeroGlowCards } from './HeroGlowCards';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  CornerResizeGrip,
  useWindowContextMenu,
  WindowContextMenu,
} from './WindowContextMenu';
import {
  formatDistanceGap,
  formatMinSec,
  formatMinSecSigned,
} from '../utils/format';
import {
  getReadableTextShadow,
  hexToRgba,
  usePanelTheme,
} from '../utils/panelTheme';

const SCALE_STORAGE_KEY = 'fs-chase-cards-scale-v1';

interface ChaseCardsWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onSendAction?: (
    action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset',
    deltaSec?: number
  ) => Promise<void>;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

export const ChaseCardsWindow: React.FC<ChaseCardsWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onSendAction,
  onRefresh,
  onClose,
}) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const ctxMenu = useWindowContextMenu();
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [scalePct, setScalePct] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SCALE_STORAGE_KEY));
      return Number.isFinite(saved) && saved >= 65 && saved <= 130 ? saved : 100;
    } catch {
      return 100;
    }
  });

  const { theme, updateTheme, resetTheme } = usePanelTheme('chasecards', {
    bgColor: '#14121d',
    bgOpacity: 0,
    borderColor: '#ec4899',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: true,
  });

  useEffect(() => {
    try {
      localStorage.setItem(SCALE_STORAGE_KEY, String(scalePct));
    } catch {
      // ignore
    }
  }, [scalePct]);

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    const scale = Math.max(0.65, Math.min(1.3, scalePct / 100));
    const heroH = Math.round(92 * scale);
    const statsH = Math.round(94 * scale);
    const drawerH = styleOpen ? 132 : 0;
    const targetH = heroH + statsH + drawerH + 30;
    void window.electronOverlay?.resizeSelf(null, targetH);
  }, [scalePct, styleOpen, standaloneWindow, isElectron]);

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const { config, derived, matchup } = telemetry;
  const isCaught = derived.gapStatus === 'CAUGHT';
  const scale = Math.max(0.65, Math.min(1.3, scalePct / 100));
  const noBg = theme.bgOpacity <= 1;

  const gapDisplay =
    derived.racePhase === 'PRE_TARGET'
      ? formatMinSecSigned(matchup.deficitSec)
      : formatMinSecSigned(config.gapSec);

  const chaseTimerTitle =
    derived.racePhase === 'TARGET_OUT_CHASER_WAITING' || derived.racePhase === 'PRE_TARGET'
      ? 'CHASER ROLLOUT'
      : 'CHASE TIMER';
  const chaseTimerDisplay =
    derived.racePhase === 'PRE_TARGET' && derived.chaserCountdownSec !== null
      ? `-${formatMinSec(derived.chaserCountdownSec)}`
      : derived.racePhase === 'TARGET_OUT_CHASER_WAITING' && derived.chaserCountdownSec !== null
        ? formatMinSec(derived.chaserCountdownSec)
        : formatMinSec(derived.chaserElapsedSec ?? config.elapsedSec);

  const raceTimerDisplay =
    derived.racePhase === 'PRE_TARGET' && derived.targetCountdownSec !== null
      ? `-${formatMinSec(derived.targetCountdownSec)}`
      : formatMinSec(config.elapsedSec);

  const netDeltaSec = derived.netTimeSec ?? Math.round(config.gapSec - matchup.deficitSec);
  const netTimeDisplay =
    derived.racePhase === 'PRE_TARGET'
      ? '--'
      : derived.racePhase === 'TARGET_OUT_CHASER_WAITING'
        ? '0m 00s'
        : formatMinSecSigned(netDeltaSec);

  const statLabelPx = Math.max(9, Math.round(11 * scale));
  const statValuePx = Math.max(15, Math.round(21 * scale));
  const statSubPx = Math.max(8, Math.round(10 * scale));
  const statPadY = Math.max(6, Math.round(11 * scale));

  const statCardStyle: React.CSSProperties = {
    paddingTop: `${statPadY}px`,
    paddingBottom: `${statPadY}px`,
    backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
    borderColor: theme.showBorders
      ? noBg
        ? `${theme.accentColor}70`
        : `${theme.borderColor}45`
      : 'transparent',
    boxShadow: noBg ? 'none' : '0 10px 15px -3px rgba(0,0,0,0.4)',
  };

  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const toolbarVisibility =
    styleOpen || !theme.autoHideHeader
      ? 'opacity-100'
      : 'opacity-0 group-hover:opacity-100';

  return (
    <div
      onContextMenu={ctxMenu.onContextMenu}
      style={{ opacity: theme.windowOpacity }}
      className={`group relative w-full select-none ${
        standaloneWindow ? 'min-h-screen flex flex-col justify-center px-2 py-2 bg-transparent' : 'py-0.5'
      }`}
    >
      {/* Auto-Hiding Floating Top Bar */}
      <div
        className={`absolute right-2.5 top-1 z-30 flex items-center gap-1 transition-opacity duration-150 no-drag ${toolbarVisibility}`}
      >
        <button
          type="button"
          onClick={() => updateTheme({ bgOpacity: noBg ? 85 : 0 })}
          title={noBg ? 'Restore Card Background' : 'Transparent (No Background)'}
          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase transition ${
            noBg
              ? 'border-amber-400 bg-amber-500/20 text-amber-300'
              : 'border-zinc-700/80 bg-[#140a1a]/90 text-zinc-300 hover:border-amber-400 hover:text-amber-300'
          }`}
        >
          {noBg ? 'No BG: ON' : 'No BG'}
        </button>
        {onRefresh && (
          <button
            type="button"
            onClick={() => void handleRefresh()}
            title="Refresh live telemetry"
            className="rounded border border-zinc-700/80 bg-[#140a1a]/90 p-1 text-zinc-300 hover:border-emerald-400 hover:text-emerald-300"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setStyleOpen((o) => !o)}
          title="Colors, Opacity & Auto-Hide Settings"
          className={`rounded border p-1 transition ${
            styleOpen
              ? 'border-pink-400 bg-pink-500/20 text-pink-200'
              : 'border-zinc-700/80 bg-[#140a1a]/90 text-zinc-300 hover:border-pink-400 hover:text-white'
          }`}
        >
          <Palette className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => setScalePct((s) => Math.max(65, s - 5))}
          title="Smaller HUD"
          className="rounded border border-zinc-700/80 bg-[#140a1a]/90 p-1 text-zinc-300 hover:border-pink-400 hover:text-white"
        >
          <Minus className="h-3 w-3" />
        </button>
        <span className="rounded border border-zinc-800 bg-[#140a1a]/90 px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-300">
          {scalePct}%
        </span>
        <button
          type="button"
          onClick={() => setScalePct((s) => Math.min(130, s + 5))}
          title="Larger HUD"
          className="rounded border border-zinc-700/80 bg-[#140a1a]/90 p-1 text-zinc-300 hover:border-pink-400 hover:text-white"
        >
          <Plus className="h-3 w-3" />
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
            className="rounded border border-zinc-700/80 bg-[#140a1a]/90 p-1 text-amber-300 hover:border-amber-400"
          >
            {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
          </button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Close Chase Gap & Timer"
            className="rounded border border-zinc-700/80 bg-[#140a1a]/90 p-1 text-zinc-300 hover:border-red-500 hover:text-red-400"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      <div className="space-y-2">
        {/* Top: 2 Glowing Angled Cards + Neon Crosshair Bar */}
        <HeroGlowCards
          gapDisplay={gapDisplay}
          timerDisplay={chaseTimerDisplay}
          timerTitle={chaseTimerTitle}
          scalePct={scalePct}
          bgColor={theme.bgColor}
          bgOpacity={theme.bgOpacity}
          gapLineColor={theme.accentColor}
          timerLineColor={theme.borderColor}
          textColor={theme.textColor}
          isCaught={isCaught}
          isElectron={standaloneWindow && isElectron}
        />

        {/* Bottom: Attached 4-Column Race Stat Cards */}
        <div
          className={`grid grid-cols-4 gap-2 ${standaloneWindow && isElectron ? 'drag-region' : ''}`}
        >
          {/* TIMER */}
          <button
            type="button"
            onClick={() => void onSendAction?.('togglePause')}
            title="Click to Pause / Resume"
            style={statCardStyle}
            className="no-drag rounded-lg border px-2.5 text-center hover:border-emerald-500/60 transition"
          >
            <div
              className="inline-flex items-center gap-1.5 font-semibold tracking-[0.14em] uppercase text-zinc-300"
              style={{ fontSize: `${statLabelPx}px`, textShadow }}
            >
              <span>TIMER</span>
              {config.paused ? (
                <Play className="h-3 w-3 text-emerald-400 fill-emerald-400" />
              ) : (
                <Pause className="h-3 w-3 text-amber-400" />
              )}
            </div>
            <div
              className="mt-0.5 font-mono-tabular font-bold whitespace-nowrap leading-tight"
              style={{ fontSize: `${statValuePx}px`, color: theme.textColor, textShadow }}
            >
              {raceTimerDisplay}
            </div>
          </button>

          {/* NET TIME */}
          <div style={statCardStyle} className="rounded-lg border px-2.5 text-center">
            <div
              className="font-semibold tracking-[0.14em] uppercase text-zinc-300"
              style={{ fontSize: `${statLabelPx}px`, textShadow }}
            >
              NET TIME
            </div>
            <div
              className={`mt-0.5 font-mono-tabular font-bold whitespace-nowrap leading-tight ${
                netDeltaSec < 0
                  ? 'text-emerald-400'
                  : netDeltaSec > 0
                    ? 'text-pink-400'
                    : 'text-sky-400'
              }`}
              style={{ fontSize: `${statValuePx}px`, textShadow }}
            >
              {netTimeDisplay}
            </div>
          </div>

          {/* DISTANCE */}
          <div style={statCardStyle} className="rounded-lg border px-2.5 text-center">
            <div
              className="font-semibold tracking-[0.14em] uppercase text-zinc-300"
              style={{ fontSize: `${statLabelPx}px`, textShadow }}
            >
              DISTANCE
            </div>
            <div
              className="mt-0.5 font-mono-tabular font-bold whitespace-nowrap leading-tight"
              style={{ fontSize: `${statValuePx}px`, color: theme.textColor, textShadow }}
            >
              {derived.gapDistanceM !== null
                ? formatDistanceGap(derived.gapDistanceM)
                : config.courseKm > 0
                  ? `${config.courseKm.toFixed(2)} km`
                  : '-- m'}
            </div>
            <div
              className="mt-0.5 font-mono-tabular text-zinc-300/85"
              style={{ fontSize: `${statSubPx}px`, textShadow }}
            >
              {config.courseKm > 0
                ? `${config.courseKm.toFixed(1)}KM LEFT`
                : derived.liveGapSource === 'road'
                  ? 'LIVE ROAD GAP'
                  : ''}
            </div>
          </div>

          {/* TIME TO CATCH */}
          <div style={statCardStyle} className="rounded-lg border px-2.5 text-center">
            <div
              className="font-semibold tracking-[0.14em] uppercase text-zinc-300"
              style={{ fontSize: `${statLabelPx}px`, textShadow }}
            >
              TIME TO CATCH
            </div>
            <div
              className={`mt-0.5 font-mono-tabular font-bold whitespace-nowrap leading-tight ${
                isCaught ? 'text-emerald-400' : ''
              }`}
              style={{
                fontSize: `${statValuePx}px`,
                color: isCaught ? undefined : theme.textColor,
                textShadow,
              }}
            >
              {isCaught
                ? '0m 00s'
                : derived.timeToCatchSec !== null
                  ? formatMinSec(derived.timeToCatchSec)
                  : '--'}
            </div>
            <div
              className="mt-0.5 font-mono-tabular text-zinc-300/85"
              style={{ fontSize: `${statSubPx}px`, textShadow }}
            >
              {isCaught
                ? 'CAUGHT'
                : derived.timeToCatchSec === null
                  ? `${derived.gapStatus}${derived.powerNeededW !== null ? ` · ${derived.powerNeededW}W REQ` : ''}`
                  : `${derived.powerNeededW !== null ? `${derived.powerNeededW}W REQ` : ''}${
                      derived.kmToSpare !== null && derived.kmToSpare >= 0
                        ? ` · ${derived.kmToSpare.toFixed(1)}KM SPARE`
                        : ''
                    }`}
            </div>
          </div>
        </div>

        {/* Rich Color & Opacity Bar */}
        {styleOpen && (
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Timer Line"
            accentLabel="Gap Line"
          />
        )}
      </div>

      <WindowContextMenu
        menu={ctxMenu.menu}
        title="Chase Gap & Timer"
        panelId="chasecards"
        styleOpen={styleOpen}
        onToggleStyle={() => setStyleOpen((o) => !o)}
        onRefresh={onRefresh}
        alwaysOnTop={alwaysOnTop}
        onToggleAlwaysOnTop={async () => {
          const next = !alwaysOnTop;
          setAlwaysOnTop(next);
          await window.electronOverlay?.setAlwaysOnTop(next);
        }}
        onCloseWindow={onClose}
        onDismiss={ctxMenu.dismiss}
      />
      <CornerResizeGrip standaloneWindow={standaloneWindow} />
    </div>
  );
};

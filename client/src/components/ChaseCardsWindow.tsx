import React, { useEffect, useState } from 'react';
import { Minus, Palette, Pause, Pin, PinOff, Play, Plus, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { HeroGlowCards } from './HeroGlowCards';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import {
  formatDistanceGap,
  formatMinSec,
  formatMinSecSigned,
} from '../utils/format';
import { formatDistanceKm } from '../utils/units';
import {
  getReadableTextShadow,
  hexToRgba,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

const SCALE_STORAGE_KEY = 'fs-chase-cards-scale-v1';

interface ChaseCardsWindowProps {
  telemetry: ChaseTelemetry;
  apiBase?: string;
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
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const [refreshing, setRefreshing] = useState(false);
  const [scalePct, setScalePct] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SCALE_STORAGE_KEY));
      return Number.isFinite(saved) && saved >= 65 && saved <= 130 ? saved : 100;
    } catch {
      return 100;
    }
  });

  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('chasecards', {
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
    const drawerH = settingsOpen ? 195 : 0;
    const barH = barOpen || settingsOpen ? 36 : 0;
    const targetH = heroH + statsH + drawerH + barH + 26;
    void window.electronOverlay?.resizeSelf(null, targetH);
  }, [scalePct, settingsOpen, barOpen, standaloneWindow, isElectron]);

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
  const showBar = barOpen || settingsOpen;

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
      }}
      className={`group relative w-full select-none ${
        standaloneWindow ? 'min-h-screen flex flex-col justify-center px-2 py-2 bg-transparent' : 'py-0.5'
      }`}
    >
      <div className="mb-1.5">
        <HudWindowToolbar
          title="Chase Gap & Timer"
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
      </div>

      {settingsOpen && (
        <div
          data-hud-settings="1"
          className="mb-2 rounded-xl border border-pink-500/40 bg-[#120616]/95 p-2.5 space-y-2 no-drag"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-bold uppercase text-amber-300">Card Scale ({scalePct}%):</span>
            <div className="flex items-center gap-1">
              {[75, 90, 100, 115, 130].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setScalePct(pct)}
                  className={`cursor-pointer rounded border px-2 py-0.5 text-[10px] font-mono-tabular font-bold ${
                    scalePct === pct
                      ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                      : 'border-pink-500/30 bg-black/40 text-zinc-300 hover:border-pink-400'
                  }`}
                >
                  {pct}%
                </button>
              ))}
            </div>
          </div>
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Timer Line"
            accentLabel="Gap Line"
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
          isElectron={false}
          powerCard={(() => {
            const targetDist = Math.max(1, config.courseKm - 1);
            const reqCloseSpk = Math.max(0, config.gapSec) / targetDist;
            const tgtSpeed = Math.max(20, telemetry.derived.targetSpeedKmh || 35);
            const reqSpeedKmh = 3600 / Math.max(25, 3600 / tgtSpeed - reqCloseSpk);
            const curSpeed = config.speedKmh > 5 ? config.speedKmh : telemetry.watching.state.speed;
            const curPower = config.powerW > 0 ? config.powerW : telemetry.watching.state.power;
            const wKg = telemetry.watching.weightKg ?? config.riderWeightKg ?? 75;
            const watts =
              curSpeed > 8 && curPower > 20
                ? Math.round(curPower * Math.pow(reqSpeedKmh / curSpeed, 2.7))
                : telemetry.derived.powerNeededW ?? Math.round(215 * Math.pow(reqSpeedKmh / 38, 2.7));
            const wkg = wKg > 0 ? (watts / wKg).toFixed(2) : null;
            const deltaW = curPower > 0 ? watts - Math.round(curPower) : null;
            return { watts, wkg, deltaW, reqSpeedKmh };
          })()}
        />

        {/* Bottom: Attached 4-Column Race Stat Cards */}
        <div className="grid grid-cols-4 gap-2">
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
                ? formatDistanceGap(derived.gapDistanceM, isImp)
                : config.courseKm > 0
                  ? formatDistanceKm(config.courseKm, isImp, 2)
                  : isImp ? '-- ft' : '-- m'}
            </div>
            <div
              className="mt-0.5 font-mono-tabular text-zinc-300/85"
              style={{ fontSize: `${statSubPx}px`, textShadow }}
            >
              {derived.liveGapSource === 'net'
                ? `🌐 NET LIVE · ${config.courseKm > 0 ? `${formatDistanceKm(config.courseKm, isImp, 1).toUpperCase()} LEFT` : '1Hz SYNC'}`
                : config.courseKm > 0
                  ? `${formatDistanceKm(config.courseKm, isImp, 1).toUpperCase()} LEFT`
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
                        ? ` · ${formatDistanceKm(derived.kmToSpare, isImp, 1).toUpperCase()} SPARE`
                        : ''
                    }`}
            </div>
          </div>
        </div>
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

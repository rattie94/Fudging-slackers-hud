import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { formatMinSec, formatMinSecSigned } from '../utils/format';
import { formatDistanceKm, formatSpeedKmh } from '../utils/units';
import {
  getReadableTextShadow,
  hexToRgba,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

interface VsMatchupPillProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onSwap: () => void;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

export const VsMatchupPill: React.FC<VsMatchupPillProps> = ({
  telemetry,
  standaloneWindow = false,
  onSwap,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('vs', {
    bgColor: '#120718',
    bgOpacity: 0,
    borderColor: '#ec4899',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: true,
  });

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    void window.electronOverlay?.resizeSelf(null, settingsOpen ? 295 : barOpen ? 146 : 112);
  }, [settingsOpen, barOpen, standaloneWindow, isElectron]);

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const { config, derived, roster, matchup } = telemetry;
  const targetRider = roster.find((r) => r.id === matchup.targetRiderId);
  const chaserRider = roster.find((r) => r.id === matchup.chaserRiderId);
  const targetLabel = targetRider?.name || config.targetPen;
  const chaserLabel = chaserRider?.name || config.chaserPen;

  const isCaught = derived.gapStatus === 'CAUGHT';
  const progress = Math.max(4, Math.min(96, derived.progressPct));
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = barOpen || settingsOpen;

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
        boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)',
      }}
      className={`group relative rounded-2xl border overflow-hidden select-none ${
        standaloneWindow ? 'min-h-screen flex flex-col justify-center' : ''
      }`}
    >
      <HudWindowToolbar
        title="VS Matchup"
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

      {settingsOpen && (
        <div
          data-hud-settings="1"
          className="border-b border-pink-500/35 bg-[#120616]/95 p-2.5 space-y-2 no-drag"
        >
          <button
            type="button"
            onClick={onSwap}
            className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-amber-400/60 bg-amber-500/15 px-2.5 py-1 text-[10px] font-extrabold uppercase text-amber-200 hover:bg-amber-500/25"
          >
            <ArrowLeftRight className="h-3 w-3" />
            <span>Swap Target &amp; Chaser</span>
          </button>
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Target"
            accentLabel="Chaser"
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

      <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
        {/* Left: Target */}
        <div className="min-w-0 max-w-[155px]">
          <div className="flex items-center gap-1.5">
            <span
              style={{ borderColor: theme.borderColor, color: theme.borderColor }}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border bg-pink-500/15 text-[10px] font-black"
            >
              {targetRider?.pen || config.targetPen.replace(/^PEN\s+/i, '')}
            </span>
            <span
              style={{ color: theme.borderColor, textShadow }}
              className="truncate text-xs font-bold uppercase"
            >
              {targetLabel}
            </span>
          </div>
          <div style={{ textShadow }} className="mt-0.5 text-[10px] font-mono-tabular font-semibold text-white pl-6">
            {formatSpeedKmh(derived.targetSpeedKmh, isImp, 1)}
          </div>
        </div>

        {/* Center: VS + Gap Bar */}
        <div className="flex-1 flex flex-col items-center gap-1 min-w-[130px]">
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-zinc-700 bg-[#1b1024]/80 px-2 py-0.5 text-[10px] font-black tracking-widest text-zinc-200">
              VS
            </span>
            <span
              style={{
                color: isCaught ? '#ff1f8e' : theme.textColor,
                textShadow,
              }}
              className="text-base font-mono-tabular font-extrabold"
            >
              {formatMinSecSigned(config.gapSec)}
            </span>
          </div>

          <div className="relative h-2 w-full rounded-full bg-zinc-800/75 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${progress}%`,
                background: isCaught
                  ? '#ff1f8e'
                  : `linear-gradient(90deg, ${theme.accentColor} 0%, ${theme.borderColor} 100%)`,
              }}
            />
          </div>

          <div
            style={{ textShadow }}
            className="flex w-full justify-between text-[9px] font-mono-tabular font-bold uppercase tracking-wider text-white"
          >
            <span>{derived.gapStatus}</span>
            <span>
              {derived.timeToCatchSec !== null
                ? `ETA ${formatMinSec(derived.timeToCatchSec)}`
                : `${formatDistanceKm(config.courseKm, isImp, 1).toUpperCase()} LEFT`}
            </span>
          </div>
        </div>

        {/* Right: Chaser */}
        <div className="min-w-0 max-w-[155px] text-right">
          <div className="flex items-center justify-end gap-1.5">
            <span
              style={{ color: theme.accentColor, textShadow }}
              className="truncate text-xs font-bold uppercase"
            >
              {chaserLabel}
            </span>
            <span
              style={{ borderColor: theme.accentColor, color: theme.accentColor }}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border bg-amber-500/15 text-[10px] font-black"
            >
              {chaserRider?.pen || config.chaserPen.replace(/^PEN\s+/i, '')}
            </span>
          </div>
          <div style={{ textShadow }} className="mt-0.5 text-[10px] font-mono-tabular font-semibold text-white pr-6">
            {formatSpeedKmh(config.speedKmh, isImp, 1)} · {Math.round(config.powerW)}W
          </div>
        </div>
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

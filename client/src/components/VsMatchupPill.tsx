import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  CornerResizeGrip,
  useWindowContextMenu,
  WindowContextMenu,
} from './WindowContextMenu';
import { formatMinSec, formatMinSecSigned } from '../utils/format';
import {
  getReadableTextShadow,
  hexToRgba,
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
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const ctxMenu = useWindowContextMenu();
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const { theme, updateTheme, resetTheme } = usePanelTheme('vs', {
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
    void window.electronOverlay?.resizeSelf(null, styleOpen ? 236 : 112);
  }, [styleOpen, standaloneWindow, isElectron]);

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
  const toolbarVisibility =
    styleOpen || !theme.autoHideHeader ? 'opacity-100' : 'opacity-0 group-hover:opacity-100';

  return (
    <div
      onContextMenu={ctxMenu.onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}99` : 'transparent',
        boxShadow: noBg ? 'none' : `0 0 18px ${theme.borderColor}40`,
      }}
      className={`group relative rounded-2xl border px-3.5 py-2.5 space-y-2 ${
        standaloneWindow ? 'min-h-screen flex flex-col justify-center' : ''
      } ${standaloneWindow && isElectron ? 'drag-region' : ''}`}
    >
      {/* Auto-Hiding Top-Right Floating Controls */}
      <div
        className={`absolute right-2 top-1.5 flex items-center gap-1 transition-opacity no-drag z-20 ${toolbarVisibility}`}
      >
        <button
          type="button"
          onClick={() => updateTheme({ bgOpacity: noBg ? 85 : 0 })}
          title={noBg ? 'Restore background' : 'Transparent (No BG)'}
          className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${
            noBg
              ? 'border-amber-400 bg-amber-500/20 text-amber-300'
              : 'border-zinc-700 bg-[#1a0d22] text-zinc-300'
          }`}
        >
          {noBg ? 'No BG' : 'BG'}
        </button>
        {onRefresh && (
          <button
            type="button"
            onClick={() => void handleRefresh()}
            title="Refresh"
            className="rounded border border-zinc-700 bg-[#1a0d22] p-1 text-zinc-300 hover:border-emerald-400 hover:text-emerald-300"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
        <button
          type="button"
          onClick={() => setStyleOpen((o) => !o)}
          title="Colors & Transparency"
          className={`rounded border p-1 ${
            styleOpen
              ? 'border-pink-400 bg-pink-500/20 text-pink-200'
              : 'border-zinc-700 bg-[#1a0d22] text-zinc-300 hover:border-pink-400'
          }`}
        >
          <Palette className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={onSwap}
          title="Swap Target & Chaser"
          className="rounded border border-zinc-700 bg-[#1a0d22] p-1 text-zinc-300 hover:border-amber-400 hover:text-amber-300"
        >
          <ArrowLeftRight className="h-3 w-3" />
        </button>
        {standaloneWindow && isElectron && (
          <button
            type="button"
            onClick={async () => {
              const next = !alwaysOnTop;
              setAlwaysOnTop(next);
              await window.electronOverlay?.setAlwaysOnTop(next);
            }}
            title="Pin on Top"
            className="rounded border border-zinc-700 bg-[#1a0d22] p-1 text-amber-300"
          >
            {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
          </button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Close VS Pill"
            className="rounded border border-zinc-700 bg-[#1a0d22] p-1 text-zinc-300 hover:border-red-500 hover:text-red-400"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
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
          <div style={{ textShadow }} className="mt-0.5 text-[10px] font-mono-tabular text-zinc-300 pl-6">
            {derived.targetSpeedKmh.toFixed(1)} km/h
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
                color: isCaught ? '#34d399' : theme.textColor,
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
                  ? '#34d399'
                  : `linear-gradient(90deg, ${theme.accentColor} 0%, ${theme.borderColor} 100%)`,
              }}
            />
          </div>

          <div
            style={{ textShadow }}
            className="flex w-full justify-between text-[9px] font-mono-tabular uppercase tracking-wider text-zinc-300/85"
          >
            <span>{derived.gapStatus}</span>
            <span>
              {derived.timeToCatchSec !== null
                ? `ETA ${formatMinSec(derived.timeToCatchSec)}`
                : `${config.courseKm.toFixed(1)} KM LEFT`}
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
          <div style={{ textShadow }} className="mt-0.5 text-[10px] font-mono-tabular text-zinc-300 pr-6">
            {config.speedKmh.toFixed(1)} km/h · {Math.round(config.powerW)}W
          </div>
        </div>
      </div>

      {styleOpen && (
        <PanelAppearanceBar
          theme={theme}
          onChange={updateTheme}
          onReset={resetTheme}
          borderLabel="Target"
          accentLabel="Chaser"
        />
      )}

      <WindowContextMenu
        menu={ctxMenu.menu}
        title="VS Matchup"
        panelId="vs"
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

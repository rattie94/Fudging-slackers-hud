import React, { useState } from 'react';
import { Heart, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { formatMinSecSigned } from '../utils/format';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  usePanelTheme,
} from '../utils/panelTheme';

interface NearbyRidersWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onWatchRider?: (target: 'auto' | 'self' | number) => void;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

function getWkgColor(wkg: number | null): string {
  if (wkg === null) return 'text-zinc-400';
  if (wkg >= 4.2) return 'text-pink-400';
  if (wkg >= 3.2) return 'text-amber-300';
  if (wkg >= 2.2) return 'text-emerald-300';
  return 'text-sky-300';
}

export const NearbyRidersWindow: React.FC<NearbyRidersWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onWatchRider,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const isElectron = Boolean(window.electronOverlay?.isElectron);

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

  const riders = telemetry.nearby ?? [];
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const hideHeader = isObsBroadcastMode() || (theme.autoHideHeader && !styleOpen);

  return (
    <div
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}88` : 'transparent',
        boxShadow: noBg ? 'none' : `0 0 20px ${theme.borderColor}35`,
      }}
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      {/* Zwift-Style Top Header Bar (auto-hides controls unless hovered) */}
      <div
        style={{
          backgroundColor: noBg ? 'rgba(18, 7, 24, 0.72)' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 10)),
          borderColor: `${theme.borderColor}40`,
        }}
        className={`items-center justify-between border-b px-2.5 py-1 transition-all ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <span
          style={{ color: theme.textColor, textShadow }}
          className="text-[11px] font-extrabold tracking-wide uppercase truncate"
        >
          Zwifters Nearby ({riders.length})
        </span>

        <div className="flex items-center gap-1 no-drag">
          {onWatchRider && (
            <>
              <button
                type="button"
                onClick={() => onWatchRider('auto')}
                title="Auto-follow who you watch in Zwift"
                className="rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[10px] font-bold text-amber-300 hover:border-amber-400"
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => onWatchRider('self')}
                title="Watch yourself"
                className="rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[10px] font-bold text-pink-300 hover:border-pink-400"
              >
                Me
              </button>
            </>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              title="Refresh nearby riders"
              className="rounded border border-zinc-700 bg-[#1b0b1e] p-1 text-zinc-300 hover:border-emerald-400 hover:text-emerald-300"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            title="Colors, Transparency & Auto-Hide"
            className={`rounded border p-1 transition ${
              styleOpen
                ? 'border-pink-400 bg-pink-500/20 text-pink-200'
                : 'border-zinc-700 bg-[#1b0b1e] text-zinc-300 hover:border-pink-400'
            }`}
          >
            <Palette className="h-3 w-3" />
          </button>
          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              className="rounded border border-amber-400/50 bg-amber-500/10 p-1 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-pink-500/35 bg-[#1b0b1e] p-1 text-zinc-300 hover:border-red-500 hover:text-red-400"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Appearance Settings Drawer */}
      {styleOpen && (
        <div className="p-2 border-b border-pink-500/20">
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Highlight"
          />
        </div>
      )}

      {/* Zwift-Style Rider Rows */}
      <div
        className={`divide-y divide-white/10 overflow-y-auto flex-1 min-h-0 ${
          hideHeader && standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        {riders.length === 0 ? (
          <div
            style={{ textShadow }}
            className="px-3 py-6 text-center text-xs text-zinc-300 font-mono-tabular"
          >
            Scanning for live riders around {telemetry.watching.fullName}...
          </div>
        ) : (
          (() => {
            const activeIdx = riders.findIndex((x) => Boolean(x.isWatching));
            return riders.map((r, idx) => {
              const isActive = Boolean(r.isWatching);
              const isAheadRow = activeIdx >= 0 ? idx < activeIdx : r.gapSec < 0;
              const gapText =
                r.gapSec === 0
                  ? isAheadRow
                    ? '-0m 00s'
                    : '+0m 00s'
                  : formatMinSecSigned(r.gapSec);
              return (
                <button
                  key={r.athleteId}
                  type="button"
                  onDoubleClick={() => onWatchRider?.(r.athleteId)}
                  title={isActive ? 'Currently watching' : 'Double-click to watch rider'}
                  style={
                    isActive
                      ? {
                          backgroundColor: `${theme.accentColor}42`,
                          borderLeftColor: theme.accentColor,
                        }
                      : undefined
                  }
                  className={`no-drag w-full text-left grid grid-cols-[62px_1fr] items-center gap-1.5 px-2.5 py-1 transition ${
                    isActive ? 'border-l-[3px]' : 'hover:bg-white/[0.08]'
                  }`}
                >
                  {/* Left: Time Gap (like Zwift's -0:00 / +0:05 column) */}
                  <div
                    style={{
                      color: isActive ? theme.textColor : isAheadRow ? '#fbbf24' : '#e4e4e7',
                      textShadow,
                    }}
                    className="text-[11px] font-mono-tabular font-bold tracking-tight whitespace-nowrap"
                  >
                    {isActive ? 'YOU' : gapText}
                  </div>

                {/* Right: Rider Name + W/kg + km + HR (Zwifters Nearby style) */}
                <div className="min-w-0 text-right">
                  <div
                    style={{
                      color: theme.textColor,
                      textShadow,
                    }}
                    className="truncate font-sans text-xs font-extrabold leading-tight"
                  >
                    {r.fullName}
                  </div>
                  <div
                    style={{ textShadow }}
                    className="mt-0.5 flex items-center justify-end gap-2 text-[10px] font-mono-tabular leading-none"
                  >
                    <span className={`font-bold ${getWkgColor(r.wkg)}`}>
                      {r.wkg !== null ? `${r.wkg.toFixed(1)} w/kg` : '—'}
                    </span>
                    {r.heartrate && (
                      <span className="inline-flex items-center gap-0.5 text-pink-300">
                        <Heart className="h-2.5 w-2.5 fill-pink-400 text-pink-400" />
                        {r.heartrate}
                      </span>
                    )}
                    <span className="text-zinc-200/90 font-semibold">
                      {r.distanceKm.toFixed(1)} km
                    </span>
                  </div>
                </div>
              </button>
              );
            });
          })()
        )}
        {riders.length > 0 && riders.length <= 3 && !telemetry.sourceLabel.includes('Relay (') && (
          <div
            style={{ textShadow }}
            className="px-2.5 py-2 text-center text-[10px] text-zinc-400/90 font-mono-tabular"
          >
            Add a free Monitor Account in Settings for full live peloton
          </div>
        )}
      </div>

      {/* Live Peloton Count Footer (Photo 6 bottom-right style) */}
      <div
        style={{
          backgroundColor: noBg ? 'rgba(0, 0, 0, 0.55)' : 'rgba(255, 255, 255, 0.90)',
          color: noBg ? theme.textColor : '#09090b',
          textShadow: noBg ? textShadow : undefined,
        }}
        className="border-t border-white/15 px-2.5 py-1 text-center text-[11px] font-extrabold font-mono-tabular tracking-tight"
      >
        {telemetry.peloton?.totalNearby ?? riders.length} riders nearby
      </div>
    </div>
  );
};

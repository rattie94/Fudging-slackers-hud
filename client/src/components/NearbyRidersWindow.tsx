import React, { useState } from 'react';
import { Heart, Palette, Pin, PinOff, RefreshCw, UserCheck, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { ZWIFT_POWERUPS, ZwiftPowerUpBadge } from './ZwiftPowerUps';
import {
  CornerResizeGrip,
  useWindowContextMenu,
  WindowContextMenu,
} from './WindowContextMenu';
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
  const isObs = isObsBroadcastMode();
  const ctxMenu = useWindowContextMenu();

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
  const hideActions = isObs || !styleOpen;

  return (
    <div
      onContextMenu={ctxMenu.onContextMenu}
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
      {/* Permanent Title Bar — always displays "ZWIFTERS NEARBY", hides buttons until hover or right-click */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(20, 6, 27, 0.82)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 14)),
          borderColor: `${theme.borderColor}55`,
        }}
        className={`flex items-center justify-between border-b px-2.5 py-1.5 transition-all ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <img src="/fs-logo.png" alt="FS" className="h-3.5 w-3.5 object-contain shrink-0" draggable={false} />
          <span
            style={{ color: theme.accentColor, textShadow }}
            className="text-[11px] font-black tracking-wider uppercase truncate"
          >
            Zwifters Nearby
          </span>
        </div>

        <div
          className={`items-center gap-1 no-drag shrink-0 ${
            isObs ? 'hidden' : hideActions ? 'hidden group-hover:flex' : 'flex'
          }`}
        >
          {onWatchRider && (
            <>
              <button
                type="button"
                onClick={() => onWatchRider('auto')}
                title="Auto-follow who you watch in Zwift"
                className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] px-1.5 py-0.5 text-[10px] font-bold text-amber-300 hover:border-amber-400"
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => onWatchRider('self')}
                title="Watch yourself"
                className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] px-1.5 py-0.5 text-[10px] font-bold text-pink-300 hover:border-pink-400"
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
              className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] p-1 text-zinc-200 hover:border-emerald-400 hover:text-emerald-300"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            title="Colors, Palette Bar & Transparency"
            className={`cursor-pointer rounded border p-1 transition ${
              styleOpen
                ? 'border-pink-400 bg-pink-500/25 text-pink-200'
                : 'border-pink-500/40 bg-[#1b0924] text-zinc-200 hover:border-pink-400'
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
              className="cursor-pointer rounded border border-amber-400/50 bg-amber-500/10 p-1 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] p-1 text-zinc-300 hover:border-red-500 hover:text-red-400"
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

      {/* Zwift-Style Rider Rows (with Live Power-Up Badge & Running-Down Color Bar!) */}
      <div className="divide-y divide-pink-500/15 overflow-y-auto flex-1 min-h-0">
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
              const pu = r.activePowerUp ?? null;
              const puMeta = pu ? ZWIFT_POWERUPS[pu.id] : null;
              const puPct =
                pu && pu.durationSec > 0
                  ? Math.max(0, Math.min(100, (pu.remainingSec / pu.durationSec) * 100))
                  : 0;
              return (
                <button
                  key={r.athleteId}
                  type="button"
                  onDoubleClick={() => onWatchRider?.(r.athleteId)}
                  title={
                    pu && puMeta
                      ? `${r.fullName} — Using ${puMeta.name} (${Math.ceil(pu.remainingSec)}s left)`
                      : isActive
                        ? 'Currently watching'
                        : 'Double-click to watch rider'
                  }
                  style={
                    isActive
                      ? {
                          backgroundColor: `${theme.accentColor}38`,
                          borderLeftColor: theme.accentColor,
                        }
                      : puMeta
                        ? {
                            backgroundColor: `${puMeta.bgFrom}22`,
                          }
                        : undefined
                  }
                  className={`no-drag relative overflow-hidden w-full text-left grid grid-cols-[62px_1fr] items-center gap-1.5 px-2.5 py-1.5 transition ${
                    isActive ? 'border-l-[3px]' : 'hover:bg-pink-500/12'
                  }`}
                >
                  {/* Left: Time Gap + Active Power-Up Countdown */}
                  <div className="flex flex-col items-start gap-0.5">
                    <div
                      style={{
                        color: isActive ? theme.accentColor : isAheadRow ? '#fbbf24' : '#e4e4e7',
                        textShadow,
                      }}
                      className="text-[11px] font-mono-tabular font-bold tracking-tight whitespace-nowrap leading-none"
                    >
                      {isActive ? 'YOU' : gapText}
                    </div>
                    {pu && puMeta && (
                      <div className="inline-flex items-center gap-1">
                        <ZwiftPowerUpBadge id={pu.id} size={16} />
                        <span
                          style={{ color: puMeta.border, textShadow }}
                          className="text-[10px] font-mono-tabular font-black leading-none"
                        >
                          {Math.ceil(pu.remainingSec)}s
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Right: Rider Name + W/kg + km + HR */}
                  <div className="min-w-0 text-right">
                    <div
                      style={{
                        color: theme.textColor,
                        textShadow,
                      }}
                      className="truncate font-sans text-xs font-extrabold leading-tight flex items-center justify-end gap-1.5"
                    >
                      <span className="truncate">{r.fullName}</span>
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

                  {/* Matching Power-Up Color Bar Running Down as it Finishes */}
                  {pu && puMeta && (
                    <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-[3px] bg-black/55">
                      <div
                        style={{
                          width: `${puPct}%`,
                          background: `linear-gradient(90deg, ${puMeta.bgFrom}, ${puMeta.border})`,
                          boxShadow: `0 0 8px ${puMeta.bgFrom}`,
                        }}
                        className="h-full transition-[width] duration-300 ease-linear"
                      />
                    </div>
                  )}
                </button>
              );
            });
          })()
        )}
        {riders.length > 0 && riders.length <= 3 && !telemetry.sourceLabel.includes('Relay (') && (
          <div
            style={{ textShadow }}
            className="px-2.5 py-2 text-center text-[10px] text-pink-200/80 font-mono-tabular"
          >
            Add a free Monitor Account in Settings for full live peloton
          </div>
        )}
      </div>

      {/* FS Branded Live Peloton Count Footer */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(20, 6, 27, 0.78)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 16)),
          borderColor: `${theme.borderColor}45`,
          color: theme.accentColor,
          textShadow,
        }}
        className="border-t px-2.5 py-1 text-center text-[11px] font-black font-mono-tabular tracking-wide"
      >
        {telemetry.peloton?.totalNearby ?? riders.length} riders nearby
      </div>

      <WindowContextMenu
        menu={ctxMenu.menu}
        title="Zwifters Nearby"
        panelId="nearby"
        styleOpen={styleOpen}
        onToggleStyle={() => setStyleOpen((o) => !o)}
        extraItems={
          onWatchRider
            ? [
                {
                  label: 'Auto-Follow Watched Rider',
                  icon: <UserCheck className="h-3.5 w-3.5 text-amber-300 shrink-0" />,
                  onClick: () => onWatchRider('auto'),
                },
                {
                  label: 'Watch Myself',
                  icon: <UserCheck className="h-3.5 w-3.5 text-pink-300 shrink-0" />,
                  onClick: () => onWatchRider('self'),
                },
              ]
            : undefined
        }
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

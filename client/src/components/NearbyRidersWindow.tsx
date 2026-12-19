import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Heart, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { ZWIFT_POWERUPS, ZwiftPowerUpBadge } from './ZwiftPowerUps';
import { CornerResizeGrip, useRightClickBar } from './WindowContextMenu';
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

type NearbyRider = NonNullable<ChaseTelemetry['nearby']>[number];

const GAP_DEADBAND_M = 1.2;

function getSignedGapM(r: NearbyRider, refSpeedMps: number): number {
  if (r.isWatching) return 0;
  if (typeof r.gapMeters === 'number' && Number.isFinite(r.gapMeters) && r.gapMeters !== 0) {
    return r.gapMeters;
  }
  return -r.gapSec * refSpeedMps;
}
const SLOTS_AHEAD = 6;
const SLOTS_BEHIND = 6;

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
  const { barOpen, onContextMenu } = useRightClickBar();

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

  const prevOrderRef = useRef<number[]>([]);
  const lastWatchedIdRef = useRef<number | null>(null);

  const rawRiders = telemetry.nearby ?? [];

  const stabilizedWindow = useMemo(() => {
    if (rawRiders.length === 0) {
      prevOrderRef.current = [];
      return [];
    }

    const currentWatched = rawRiders.find((r) => Boolean(r.isWatching))?.athleteId ?? null;
    if (currentWatched !== lastWatchedIdRef.current) {
      lastWatchedIdRef.current = currentWatched;
      prevOrderRef.current = [];
    }

    const refSpeedMps = Math.max(5, (telemetry.watching.state.speed || 32) / 3.6);
    const signedMap = new Map<number, number>(
      rawRiders.map((r) => [r.athleteId, getSignedGapM(r, refSpeedMps)])
    );
    const rawSorted = [...rawRiders].sort(
      (a, b) => (signedMap.get(b.athleteId) ?? 0) - (signedMap.get(a.athleteId) ?? 0)
    );
    const riderById = new Map<number, NearbyRider>(
      rawSorted.map((r) => [r.athleteId, r])
    );

    const ordered: NearbyRider[] = prevOrderRef.current
      .map((id) => riderById.get(id))
      .filter((r): r is NearbyRider => Boolean(r));

    const seenIds = new Set(ordered.map((r) => r.athleteId));
    for (const r of rawSorted) {
      const rGap = signedMap.get(r.athleteId) ?? 0;
      if (!seenIds.has(r.athleteId)) {
        const insertIdx = ordered.findIndex((item) => (signedMap.get(item.athleteId) ?? 0) < rGap);
        if (insertIdx === -1) ordered.push(r);
        else ordered.splice(insertIdx, 0, r);
      }
    }

    let swapped = true;
    let guard = 0;
    while (swapped && guard < ordered.length * 2) {
      swapped = false;
      guard++;
      for (let i = 0; i < ordered.length - 1; i++) {
        const ahead = ordered[i];
        const behind = ordered[i + 1];
        const aheadM = signedMap.get(ahead.athleteId) ?? 0;
        const behindM = signedMap.get(behind.athleteId) ?? 0;
        if (behindM > aheadM + GAP_DEADBAND_M) {
          ordered[i] = behind;
          ordered[i + 1] = ahead;
          swapped = true;
        }
      }
    }

    prevOrderRef.current = ordered.map((r) => r.athleteId);

    const activeIdx = ordered.findIndex((r) => Boolean(r.isWatching));
    if (activeIdx === -1) {
      return ordered.slice(0, SLOTS_AHEAD + SLOTS_BEHIND + 1);
    }

    const start = Math.max(0, activeIdx - SLOTS_AHEAD);
    const end = Math.min(ordered.length, activeIdx + SLOTS_BEHIND + 1);
    return ordered.slice(start, end);
  }, [rawRiders, telemetry.watching.state.speed]);

  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const prevTopsRef = useRef<Map<number, number>>(new Map());

  useLayoutEffect(() => {
    const nextTops = new Map<number, number>();
    rowRefs.current.forEach((el, id) => {
      const rect = el.getBoundingClientRect();
      nextTops.set(id, rect.top);

      const prevTop = prevTopsRef.current.get(id);
      if (prevTop !== undefined) {
        const deltaY = prevTop - rect.top;
        if (Math.abs(deltaY) > 1 && Math.abs(deltaY) < 220) {
          el.style.transition = 'none';
          el.style.transform = `translateY(${deltaY}px)`;
          requestAnimationFrame(() => {
            el.style.transition = 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)';
            el.style.transform = '';
          });
        }
      }
    });
    prevTopsRef.current = nextTops;
  }, [stabilizedWindow]);

  useEffect(() => {
    const activeIds = new Set(stabilizedWindow.map((r) => r.athleteId));
    rowRefs.current.forEach((_, id) => {
      if (!activeIds.has(id)) {
        rowRefs.current.delete(id);
        prevTopsRef.current.delete(id);
      }
    });
  }, [stabilizedWindow]);

  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showActions = !isObs && (barOpen || styleOpen);

  return (
    <div
      onContextMenu={onContextMenu}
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
          <img
            src="/fs-logo.png"
            alt="FS"
            className="h-3.5 w-3.5 object-contain shrink-0"
            draggable={false}
          />
          <span
            style={{ color: theme.accentColor, textShadow }}
            className="text-[11px] font-black tracking-wider uppercase truncate"
          >
            Zwifters Nearby
          </span>
        </div>

        {showActions && (
          <div className="flex items-center gap-1 no-drag shrink-0">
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
        )}
      </div>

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

      {/* Stabilized Zwift-Style Rider Rows */}
      <div className="divide-y divide-pink-500/15 overflow-y-auto flex-1 min-h-0">
        {stabilizedWindow.length === 0 ? (
          <div
            style={{ textShadow }}
            className="px-3 py-6 text-center text-xs text-zinc-300 font-mono-tabular"
          >
            Scanning for live riders around {telemetry.watching.fullName}...
          </div>
        ) : (
          (() => {
            const activeIdx = stabilizedWindow.findIndex((x) => Boolean(x.isWatching));
            return stabilizedWindow.map((r, idx) => {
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
                  ref={(el) => {
                    if (el) rowRefs.current.set(r.athleteId, el);
                    else rowRefs.current.delete(r.athleteId);
                  }}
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
                    puMeta
                      ? {
                          backgroundColor: `${puMeta.bgTo}35`,
                          borderLeftColor: puMeta.border,
                        }
                      : isActive
                        ? {
                            backgroundColor: `${theme.accentColor}38`,
                            borderLeftColor: theme.accentColor,
                          }
                        : undefined
                  }
                  className={`no-drag relative overflow-hidden w-full text-left grid grid-cols-[68px_1fr] items-center gap-1.5 px-2.5 py-1.5 will-change-transform ${
                    isActive || puMeta ? 'border-l-[3px]' : 'hover:bg-pink-500/12'
                  }`}
                >
                  {pu && puMeta && (
                    <div
                      style={{
                        width: `${puPct}%`,
                        background: `linear-gradient(90deg, ${puMeta.bgFrom}d9 0%, ${puMeta.bgTo}cc 100%)`,
                        borderRight: `2px solid ${puMeta.border}`,
                        boxShadow: `inset 0 0 14px ${puMeta.border}55`,
                      }}
                      className="pointer-events-none absolute inset-y-0 left-0 z-0 transition-[width] duration-300 ease-linear"
                    />
                  )}

                  <div className="relative z-10 flex flex-col items-start gap-0.5">
                    <div
                      style={{
                        color: puMeta
                          ? '#ffffff'
                          : isActive
                            ? theme.accentColor
                            : isAheadRow
                              ? '#fbbf24'
                              : '#e4e4e7',
                        textShadow: '0 1px 4px rgba(0,0,0,0.95)',
                      }}
                      className="text-[11px] font-mono-tabular font-extrabold tracking-tight whitespace-nowrap leading-none"
                    >
                      {isActive ? 'YOU' : gapText}
                    </div>
                    {pu && puMeta && (
                      <div className="inline-flex items-center gap-1">
                        <ZwiftPowerUpBadge id={pu.id} size={17} />
                        <span
                          style={{ color: '#ffffff', textShadow: '0 1px 4px rgba(0,0,0,0.95)' }}
                          className="text-[10px] font-mono-tabular font-black leading-none"
                        >
                          {Math.ceil(pu.remainingSec)}s
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="relative z-10 min-w-0 text-right">
                    <div
                      style={{
                        color: puMeta ? '#ffffff' : theme.textColor,
                        textShadow: '0 1px 4px rgba(0,0,0,0.95)',
                      }}
                      className="truncate font-sans text-xs font-extrabold leading-tight flex items-center justify-end gap-1.5"
                    >
                      <span className="truncate">{r.fullName}</span>
                    </div>
                    <div
                      style={{ textShadow: '0 1px 4px rgba(0,0,0,0.95)' }}
                      className="mt-0.5 flex items-center justify-end gap-2 text-[10px] font-mono-tabular leading-none"
                    >
                      <span
                        className={`font-bold ${puMeta ? 'text-white' : getWkgColor(r.wkg)}`}
                      >
                        {r.wkg !== null ? `${r.wkg.toFixed(1)} w/kg` : '—'}
                      </span>
                      {r.heartrate && (
                        <span className="inline-flex items-center gap-0.5 text-pink-200">
                          <Heart className="h-2.5 w-2.5 fill-pink-400 text-pink-400" />
                          {r.heartrate}
                        </span>
                      )}
                      <span className="text-zinc-100 font-semibold">
                        {r.distanceKm.toFixed(1)} km
                      </span>
                    </div>
                  </div>
                </button>
              );
            });
          })()
        )}
        {rawRiders.length > 0 &&
          rawRiders.length <= 3 &&
          !telemetry.hasMonitorAccount &&
          !telemetry.sourceLabel.includes('Relay (') && (
          <div
            style={{ textShadow }}
            className="px-2.5 py-2 text-center text-[10px] text-pink-200/80 font-mono-tabular"
          >
            Add a free Monitor Account in Settings for full live peloton
          </div>
        )}
        {rawRiders.length <= 1 && telemetry.sourceLabel.includes('Relay (syncing)') && (
          <div
            style={{ textShadow }}
            className="px-2.5 py-2 text-center text-[10px] text-cyan-200/85 font-mono-tabular"
          >
            Syncing Monitor Relay for live peloton…
          </div>
        )}
      </div>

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
        {(() => {
          const nearbyCnt = telemetry.peloton?.totalNearby ?? rawRiders.length;
          const worldCnt = telemetry.peloton?.totalInWorld;
          const more = worldCnt && worldCnt > nearbyCnt ? worldCnt - nearbyCnt : 0;
          return more > 0
            ? `${nearbyCnt} nearby · +${more} more`
            : `${nearbyCnt} riders nearby`;
        })()}
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showActions} />
    </div>
  );
};
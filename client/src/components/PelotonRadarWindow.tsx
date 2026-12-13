import React, { useState } from 'react';
import { Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry, SauceNearbyRider } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  CornerResizeGrip,
  useWindowContextMenu,
  WindowContextMenu,
} from './WindowContextMenu';
import {
  getReadableTextShadow,
  hexToRgba,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

interface PelotonRadarWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onWatchRider?: (target: 'auto' | 'self' | number) => void;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

function getInitials(name: string): string {
  // Strip bracketed club tags and emojis/symbols so UTF-16 surrogate pairs never split into 
  const cleaned = name
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .trim();
  const parts = cleaned.split(/\s+/).filter((p) => /[\p{L}\p{N}]/u.test(p));
  if (parts.length === 0) return '??';
  if (parts.length === 1) {
    return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  }
  const firstChar = Array.from(parts[0])[0] ?? '';
  const lastChar = Array.from(parts[parts.length - 1])[0] ?? '';
  return `${firstChar}${lastChar}`.toUpperCase();
}

function getShortLabel(name: string): string {
  const cleaned = name
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/[^\p{L}\p{N}\s.'-]/gu, ' ')
    .trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return name.slice(0, 8);
  // Keep "C Coco" instead of truncating to just "C"
  if (parts[0].length <= 2 && parts.length > 1) {
    return `${parts[0]} ${parts[1]}`.slice(0, 9);
  }
  return parts[0].slice(0, 8);
}

function formatGapMeters(meters: number, imperial: boolean): string {
  if (imperial) {
    const ft = Math.round(meters * 3.28084);
    if (ft < 3) return '<3ft';
    if (ft >= 5280) return `${(ft / 5280).toFixed(1)}mi`;
    return `${ft}ft`;
  }
  if (meters < 1) return '<1m';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.round(meters)}m`;
}

function getGapColorClass(meters: number): string {
  if (meters > 10) return 'text-pink-400';
  if (meters >= 4) return 'text-amber-300';
  return 'text-emerald-300';
}

function getBubbleTone(wkg: number | null, isWatching?: boolean): {
  ring: string;
  bg: string;
  text: string;
} {
  if (isWatching) {
    return {
      ring: '#38bdf8',
      bg: 'rgba(2, 132, 199, 0.92)',
      text: '#ffffff',
    };
  }
  if (wkg !== null && wkg >= 4.2) {
    return { ring: '#ec4899', bg: 'rgba(131, 24, 67, 0.88)', text: '#fce7f3' };
  }
  if (wkg !== null && wkg >= 3.2) {
    return { ring: '#f59e0b', bg: 'rgba(120, 53, 15, 0.88)', text: '#fef3c7' };
  }
  if (wkg !== null && wkg >= 2.2) {
    return { ring: '#10b981', bg: 'rgba(6, 78, 59, 0.88)', text: '#d1fae5' };
  }
  return { ring: '#94a3b8', bg: 'rgba(30, 41, 59, 0.88)', text: '#f1f5f9' };
}

export const PelotonRadarWindow: React.FC<PelotonRadarWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onWatchRider,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const ctxMenu = useWindowContextMenu();
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';

  const { theme, updateTheme, resetTheme } = usePanelTheme('packradar', {
    bgColor: '#120616',
    bgOpacity: 0,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: false,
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

  // Build ordered left-to-right (behind -> watched -> ahead) strip with watched rider ALWAYS centered
  const nearby = telemetry.nearby ?? [];
  const watchingIdx = nearby.findIndex((r) => Boolean(r.isWatching));
  let behindList: SauceNearbyRider[] = [];
  let aheadList: SauceNearbyRider[] = [];
  let watchedRow: SauceNearbyRider;

  if (watchingIdx >= 0) {
    // nearby is sorted ahead-first (index 0 = furthest ahead), behind after watchingIdx
    watchedRow = nearby[watchingIdx];
    aheadList = nearby.slice(0, watchingIdx).reverse().slice(0, 4); // closest ahead first (left -> right)
    behindList = nearby.slice(watchingIdx + 1, watchingIdx + 5).reverse(); // furthest behind on far left -> closest behind next to center
  } else {
    watchedRow = {
      athleteId: telemetry.watching.id,
      fullName: telemetry.watching.fullName,
      pen: telemetry.watching.pen,
      gapSec: 0,
      gapMeters: 0,
      speedKmh: telemetry.watching.state.speed,
      powerW: telemetry.watching.state.power,
      wkg: telemetry.watching.weightKg
        ? Number((telemetry.watching.state.power / telemetry.watching.weightKg).toFixed(2))
        : null,
      heartrate: telemetry.watching.state.heartrate || null,
      distanceKm: telemetry.watching.state.distanceKm,
      isWatching: true,
    };
  }

  // Fallback to peloton radarDots if nearby temporarily lacked ahead/behind riders
  const radarDots = telemetry.peloton?.radarDots ?? [];
  if (aheadList.length === 0 && radarDots.length > 0) {
    aheadList = radarDots
      .filter((d) => !d.isWatching && d.isAhead)
      .sort((a, b) => Math.hypot(a.dxM, a.dzM) - Math.hypot(b.dxM, b.dzM))
      .slice(0, 4)
      .map((d) => ({
        athleteId: d.athleteId,
        fullName: d.name,
        pen: '',
        gapSec: d.gapSec,
        gapMeters: Number(Math.hypot(d.dxM, d.dzM).toFixed(1)),
        speedKmh: telemetry.watching.state.speed,
        powerW: d.powerW,
        wkg: d.wkg,
        heartrate: null,
        distanceKm: telemetry.watching.state.distanceKm,
        avatarUrl: d.avatarUrl ?? null,
        isWatching: false,
      }));
  }
  if (behindList.length === 0 && radarDots.length > 0) {
    behindList = radarDots
      .filter((d) => !d.isWatching && !d.isAhead)
      .sort((a, b) => Math.hypot(a.dxM, a.dzM) - Math.hypot(b.dxM, b.dzM))
      .slice(0, 4)
      .reverse()
      .map((d) => ({
        athleteId: d.athleteId,
        fullName: d.name,
        pen: '',
        gapSec: d.gapSec,
        gapMeters: -Number(Math.hypot(d.dxM, d.dzM).toFixed(1)),
        speedKmh: telemetry.watching.state.speed,
        powerW: d.powerW,
        wkg: d.wkg,
        heartrate: null,
        distanceKm: telemetry.watching.state.distanceKm,
        avatarUrl: d.avatarUrl ?? null,
        isWatching: false,
      }));
  }

  const behindCount = telemetry.peloton?.behindCount ?? behindList.length;
  const aheadCount = telemetry.peloton?.aheadCount ?? aheadList.length;
  const refSpeedMps = Math.max(5, (telemetry.watching.state.speed || 32) / 3.6);
  const needsMonitorHint =
    telemetry.source === 'zwift' &&
    !telemetry.sourceLabel.includes('Relay (') &&
    behindList.length === 0 &&
    aheadList.length === 0;

  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const hideHeader = theme.autoHideHeader && !styleOpen;

  const calcBetweenM = (a: SauceNearbyRider, b: SauceNearbyRider): number => {
    if (a.gapMeters !== undefined && b.gapMeters !== undefined) {
      return Math.abs(b.gapMeters - a.gapMeters);
    }
    return Math.abs(b.gapSec - a.gapSec) * refSpeedMps;
  };

  const renderConnector = (meters: number, key: string) => (
    <div
      key={key}
      className="flex flex-col items-center justify-center px-0.5 -mt-2.5 shrink-0 min-w-[26px]"
    >
      <span
        style={{ textShadow }}
        className={`font-mono-tabular text-[9px] font-extrabold leading-none whitespace-nowrap ${getGapColorClass(
          meters
        )}`}
      >
        {formatGapMeters(meters, isImp)}
      </span>
      <div className="mt-0.5 h-[1.5px] w-full bg-white/35 rounded-full" />
    </div>
  );

  const renderBubble = (r: SauceNearbyRider, isCenter: boolean) => {
    const tone = getBubbleTone(r.wkg, isCenter);
    const shortName = getShortLabel(r.fullName);
    const showPhoto = Boolean(r.avatarUrl && !failedAvatars[r.avatarUrl]);
    return (
      <div
        key={r.athleteId}
        onDoubleClick={() => onWatchRider?.(r.athleteId)}
        title={`${r.fullName} — ${Math.round(r.powerW)}W (${r.wkg?.toFixed(1) ?? '—'} w/kg)${
          r.gapMeters !== undefined && !isCenter
            ? ` · ${r.gapMeters > 0 ? '+' : ''}${Math.round(r.gapMeters)}m`
            : ''
        }${!isCenter ? ' (double-click to watch)' : ''}`}
        className="flex flex-col items-center gap-0.5 group/bubble shrink-0 cursor-default"
      >
        {/* Name Tag Above */}
        <span
          style={{ textShadow, color: isCenter ? theme.accentColor : theme.textColor }}
          className="max-w-[58px] truncate text-[9px] font-extrabold leading-none tracking-tight"
        >
          {shortName}
        </span>

        {/* Profile Photo or Initials Circle */}
        <div
          style={{
            backgroundColor: tone.bg,
            borderColor: isCenter ? theme.accentColor : tone.ring,
            color: tone.text,
            boxShadow: isCenter
              ? `0 0 12px ${theme.accentColor}cc`
              : '0 2px 6px rgba(0,0,0,0.65)',
          }}
          className={`relative overflow-hidden flex items-center justify-center rounded-full border-2 font-black tracking-tight transition-transform group-hover/bubble:scale-110 ${
            isCenter ? 'h-9 w-9 text-xs' : 'h-7 w-7 text-[10px]'
          }`}
        >
          {showPhoto ? (
            <img
              src={r.avatarUrl!}
              alt={shortName}
              draggable={false}
              onError={() => {
                if (r.avatarUrl) {
                  setFailedAvatars((prev) => ({ ...prev, [r.avatarUrl!]: true }));
                }
              }}
              className="h-full w-full object-cover"
            />
          ) : (
            getInitials(r.fullName)
          )}
        </div>

        {/* Power & W/kg Below */}
        <div
          style={{ textShadow, color: theme.textColor }}
          className="flex flex-col items-center font-mono-tabular leading-[1.05]"
        >
          <span className="text-[10px] font-extrabold">{Math.round(r.powerW)}w</span>
          <span className="text-[9px] font-bold text-amber-300">
            {r.wkg !== null ? `${r.wkg.toFixed(1)}` : '—'}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div
      onContextMenu={ctxMenu.onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}88` : 'transparent',
      }}
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col justify-center' : 'flex flex-col'
      }`}
    >
      {/* Floating Auto-Hide Top Bar */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(18, 7, 24, 0.78)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 10)),
          borderColor: `${theme.borderColor}40`,
        }}
        className={`absolute top-0 left-0 right-0 z-20 items-center justify-between border-b px-2.5 py-0.5 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <span
          style={{ color: theme.textColor }}
          className="text-[10px] font-extrabold tracking-wider uppercase"
        >
          Peloton Strip · {telemetry.peloton?.totalNearby ?? nearby.length} live
        </span>
        <div className="flex items-center gap-1 no-drag">
          {onWatchRider && (
            <>
              <button
                type="button"
                onClick={() => onWatchRider('auto')}
                title="Auto-follow who you watch in Zwift"
                className="rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[9px] font-bold text-amber-300 hover:border-amber-400"
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => onWatchRider('self')}
                title="Watch yourself"
                className="rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[9px] font-bold text-pink-300 hover:border-pink-400"
              >
                Me
              </button>
            </>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="rounded border border-zinc-700 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:border-emerald-400"
            >
              <RefreshCw className={`h-2.5 w-2.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            className="rounded border border-zinc-700 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:border-pink-400"
          >
            <Palette className="h-2.5 w-2.5" />
          </button>
          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              className="rounded border border-amber-400/50 bg-amber-500/10 p-0.5 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-2.5 w-2.5" /> : <PinOff className="h-2.5 w-2.5" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-pink-500/35 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:text-red-400"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      </div>

      {styleOpen && (
        <div className="mt-6 px-2 pb-1 z-20">
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Center"
          />
        </div>
      )}

      {/* 3-Column Symmetric Grid: Watched Rider / YOU is ALWAYS locked in the exact horizontal center */}
      <div
        className={`grid grid-cols-[1fr_auto_1fr] items-center w-full px-2.5 py-2 ${
          hideHeader && standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        {/* LEFT COLUMN (right-aligned toward center): +N BEHIND + Behind Riders + Connector to YOU */}
        <div className="flex items-center justify-end min-w-0">
          <div
            style={{ textShadow }}
            className="shrink-0 text-right font-mono-tabular text-[10px] font-black tracking-wider text-zinc-100 uppercase pr-2"
          >
            +{behindCount} BEHIND
          </div>
          {behindList.map((r, idx) => {
            const nextRider = behindList[idx + 1] ?? watchedRow;
            return (
              <React.Fragment key={r.athleteId}>
                {renderBubble(r, false)}
                {renderConnector(calcBetweenM(r, nextRider), `gap-b-${r.athleteId}`)}
              </React.Fragment>
            );
          })}
        </div>

        {/* DEAD CENTER COLUMN: YOU / Watched Rider — NEVER shifts left or right */}
        <div className="flex items-center justify-center shrink-0">
          {renderBubble(watchedRow, true)}
        </div>

        {/* RIGHT COLUMN (left-aligned from center): Connector from YOU + Ahead Riders + +N AHEAD */}
        <div className="flex items-center justify-start min-w-0">
          {aheadList.map((r, idx) => {
            const prevRider = idx === 0 ? watchedRow : aheadList[idx - 1];
            return (
              <React.Fragment key={r.athleteId}>
                {renderConnector(calcBetweenM(prevRider, r), `gap-a-${r.athleteId}`)}
                {renderBubble(r, false)}
              </React.Fragment>
            );
          })}
          <div
            style={{ textShadow }}
            className="shrink-0 text-left font-mono-tabular text-[10px] font-black tracking-wider text-amber-300 uppercase pl-2"
          >
            +{aheadCount} AHEAD
          </div>
        </div>
      </div>

      {needsMonitorHint && (
        <div
          style={{ textShadow }}
          className="pb-1 text-center text-[10px] font-semibold text-amber-200/90"
        >
          Add a free Monitor Zwift Account in Settings → About for live peloton riders
        </div>
      )}

      <WindowContextMenu
        menu={ctxMenu.menu}
        title="Peloton Strip"
        panelId="packradar"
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

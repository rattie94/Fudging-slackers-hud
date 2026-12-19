import React, { useMemo, useState } from 'react';
import { Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry, SauceNearbyRider } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, useRightClickBar } from './WindowContextMenu';
import { getReadableTextShadow, hexToRgba, useGlobalHudPrefs, usePanelTheme } from '../utils/panelTheme';

interface PelotonRadarWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onWatchRider?: (target: 'auto' | 'self' | number) => void;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

function stripTags(name: string): string {
  return name.replace(/\[.*?\]|\(.*?\)/g, ' ').replace(/[^\p{L}\p{N}\s.'-]/gu, ' ').trim();
}

function getInitials(name: string): string {
  const parts = stripTags(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return Array.from(parts[0]).slice(0, 2).join('').toUpperCase();
  return `${Array.from(parts[0])[0] ?? ''}${Array.from(parts[parts.length - 1])[0] ?? ''}`.toUpperCase();
}

function getShortLabel(name: string): string {
  const parts = stripTags(name).split(/\s+/).filter(Boolean);
  if (parts.length === 0) return name.slice(0, 8);
  if (parts[0].length <= 2 && parts.length > 1) return `${parts[0]} ${parts[1]}`.slice(0, 9);
  return parts[0].slice(0, 8);
}

function formatGapMeters(meters: number, imperial: boolean): string {
  if (imperial) {
    const ft = Math.round(meters * 3.28084);
    if (ft <= 2) return '<3ft';
    if (ft >= 5280) return `${(ft / 5280).toFixed(1)}mi`;
    return `${ft}ft`;
  }
  if (meters <= 0.9) return '<1m';
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.round(meters)}m`;
}

function getGapColorClass(meters: number): string {
  if (meters >= 11) return 'text-pink-400';
  if (meters >= 4) return 'text-amber-300';
  return 'text-emerald-300';
}

function getBubbleTone(wkg: number | null, isWatching?: boolean) {
  if (isWatching) return { ring: '#38bdf8', bg: 'rgba(2, 132, 199, 0.92)', text: '#ffffff' };
  if (wkg !== null && wkg >= 4.2) return { ring: '#ec4899', bg: 'rgba(131, 24, 67, 0.88)', text: '#fce7f3' };
  if (wkg !== null && wkg >= 3.2) return { ring: '#f59e0b', bg: 'rgba(120, 53, 15, 0.88)', text: '#fef3c7' };
  if (wkg !== null && wkg >= 2.2) return { ring: '#10b981', bg: 'rgba(6, 78, 59, 0.88)', text: '#d1fae5' };
  return { ring: '#94a3b8', bg: 'rgba(30, 41, 59, 0.88)', text: '#f1f5f9' };
}

export const PelotonRadarWindow: React.FC<PelotonRadarWindowProps> = ({
  telemetry, standaloneWindow = false, onWatchRider, onRefresh, onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const { barOpen, onContextMenu } = useRightClickBar();
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';
  const { theme, updateTheme, resetTheme } = usePanelTheme('packradar', {
    bgColor: '#120616', bgOpacity: 0, borderColor: '#ff1f8e',
    accentColor: '#f5b700', textColor: '#ffffff', showBorders: false, autoHideHeader: true,
  });

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try { await onRefresh(); } finally { setTimeout(() => setRefreshing(false), 350); }
  };

  const nearby = telemetry.nearby ?? [];
  const watchingIdx = nearby.findIndex((r) => Boolean(r.isWatching));
  let watchedRow: SauceNearbyRider;
  let aheadList: SauceNearbyRider[] = [];
  let behindList: SauceNearbyRider[] = [];

  if (watchingIdx >= 0) {
    watchedRow = nearby[watchingIdx];
    aheadList = nearby.slice(Math.max(0, watchingIdx - 5), watchingIdx).reverse();
    behindList = nearby.slice(watchingIdx + 1, watchingIdx + 6).reverse();
  } else {
    watchedRow = {
      athleteId: telemetry.watching.id, fullName: telemetry.watching.fullName, pen: telemetry.watching.pen,
      gapSec: 0, gapMeters: 0, speedKmh: telemetry.watching.state.speed, powerW: telemetry.watching.state.power,
      wkg: telemetry.watching.weightKg ? Number((telemetry.watching.state.power / telemetry.watching.weightKg).toFixed(2)) : null,
      heartrate: telemetry.watching.state.heartrate || null, distanceKm: telemetry.watching.state.distanceKm, isWatching: true,
    };
  }

  const behindCount = telemetry.peloton?.behindCount ?? behindList.length;
  const aheadCount = telemetry.peloton?.aheadCount ?? aheadList.length;
  const refSpeedMps = Math.max(5, (telemetry.watching.state.speed || 32) / 3.6);
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const hideHeader = theme.autoHideHeader && !styleOpen;

  const positionedRiders = useMemo(() => {
    const MIN_GAP_PX = 62, MAX_SPAN_PX = 285, PX_PER_METER = 18;
    const getSignedM = (r: SauceNearbyRider, fallbackSign: number): number => {
      if (r.gapMeters !== undefined && r.gapMeters !== 0) return r.gapMeters;
      if (r.gapSec !== 0) return -r.gapSec * refSpeedMps;
      return fallbackSign * 0.4;
    };
    const aheadClosestFirst = [...aheadList].reverse();
    const aheadPlaced: Array<{ rider: SauceNearbyRider; x: number; gapFromPrevM: number; opacity: number }> = [];
    let prevX = 0, prevM = 0;
    for (const r of aheadClosestFirst) {
      const rawM = Math.max(prevM + 0.2, Math.abs(getSignedM(r, 1)));
      const gapFromPrevM = Math.max(0, rawM - prevM);
      const x = Math.max(prevX + MIN_GAP_PX, rawM * PX_PER_METER);
      const opacity = x >= MAX_SPAN_PX ? 0 : x >= MAX_SPAN_PX - 45 ? (MAX_SPAN_PX - x) / 45 : 1;
      aheadPlaced.push({ rider: r, x, gapFromPrevM, opacity });
      prevX = x; prevM = rawM;
    }
    const behindClosestFirst = [...behindList].reverse();
    const behindPlaced: Array<{ rider: SauceNearbyRider; x: number; gapFromPrevM: number; opacity: number }> = [];
    prevX = 0; prevM = 0;
    for (const r of behindClosestFirst) {
      const rawM = Math.max(prevM + 0.2, Math.abs(getSignedM(r, -1)));
      const gapFromPrevM = Math.max(0, rawM - prevM);
      const x = Math.min(prevX - MIN_GAP_PX, -(rawM * PX_PER_METER));
      const absX = Math.abs(x);
      const opacity = absX >= MAX_SPAN_PX ? 0 : absX >= MAX_SPAN_PX - 45 ? (MAX_SPAN_PX - absX) / 45 : 1;
      behindPlaced.push({ rider: r, x, gapFromPrevM, opacity });
      prevX = x; prevM = rawM;
    }
    return [
      ...behindPlaced.map((p) => ({ ...p, isCenter: false })),
      { rider: watchedRow, x: 0, gapFromPrevM: 0, opacity: 1, isCenter: true },
      ...aheadPlaced.map((p) => ({ ...p, isCenter: false })),
    ];
  }, [aheadList, behindList, watchedRow, refSpeedMps]);

  const e = React.createElement;
  const renderBubble = (r: SauceNearbyRider, isCenter: boolean) => {
    const tone = getBubbleTone(r.wkg, isCenter);
    const shortName = getShortLabel(r.fullName);
    const showPhoto = Boolean(r.avatarUrl && !failedAvatars[r.avatarUrl]);
    return e('div', { onDoubleClick: () => onWatchRider?.(r.athleteId), className: 'flex flex-col items-center gap-0.5 group/bubble shrink-0 cursor-default' },
      e('span', { style: { textShadow, color: isCenter ? theme.accentColor : theme.textColor }, className: 'max-w-[56px] truncate text-[9px] font-extrabold leading-none tracking-tight' }, shortName),
      e('div', {
        style: { backgroundColor: tone.bg, borderColor: isCenter ? theme.accentColor : tone.ring, color: tone.text, boxShadow: isCenter ? `0 0 12px ${theme.accentColor}cc` : '0 2px 6px rgba(0,0,0,0.65)' },
        className: 'relative overflow-hidden flex items-center justify-center rounded-full border-2 font-black tracking-tight transition-transform group-hover/bubble:scale-110 ' + (isCenter ? 'h-9 w-9 text-xs' : 'h-7 w-7 text-[10px]'),
      }, showPhoto ? e('img', { src: r.avatarUrl!, alt: shortName, draggable: false, onError: () => { if (r.avatarUrl) setFailedAvatars((prev) => ({ ...prev, [r.avatarUrl!]: true })); }, className: 'h-full w-full object-cover' }) : getInitials(r.fullName)),
      e('div', { style: { textShadow, color: theme.textColor }, className: 'flex flex-col items-center font-mono-tabular leading-[1.05]' },
        e('span', { className: 'text-[10px] font-extrabold' }, `${Math.round(r.powerW)}w`),
        e('span', { className: 'text-[9px] font-bold text-amber-300' }, r.wkg !== null ? r.wkg.toFixed(1) : '-')
      )
    );
  };

  return e('div', {
    onContextMenu,
    style: { opacity: theme.windowOpacity, backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity), borderColor: theme.showBorders ? `${theme.borderColor}88` : 'transparent' },
    className: 'group relative rounded-xl border overflow-hidden select-none ' + (standaloneWindow ? 'h-screen flex flex-col justify-center' : 'flex flex-col'),
  },
    e('div', {
      style: { backgroundColor: noBg ? 'rgba(18, 7, 24, 0.78)' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 10)), borderColor: `${theme.borderColor}40` },
      className: 'absolute top-0 left-0 right-0 z-20 items-center justify-between border-b px-2.5 py-0.5 ' + (standaloneWindow && isElectron ? 'drag-region ' : '') + (barOpen || styleOpen ? 'flex' : 'hidden'),
    },
      e('span', { style: { color: theme.textColor }, className: 'text-[10px] font-extrabold tracking-wider uppercase' }, `Peloton Strip - ${telemetry.peloton?.totalNearby ?? nearby.length} live`),
      e('div', { className: 'flex items-center gap-1 no-drag' },
        onWatchRider ? e(React.Fragment, null,
          e('button', { type: 'button', onClick: () => onWatchRider('auto'), className: 'rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[9px] font-bold text-amber-300' }, 'Auto'),
e('button', { type: 'button', onClick: () => onWatchRider('self'), className: 'rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[9px] font-bold text-pink-300' }, 'Me')
) : null,
onRefresh ? e('button', { type: 'button', onClick: () => void handleRefresh(), className: 'rounded border border-zinc-700 bg-[#1b0b1e] p-0.5 text-zinc-300' }, e(RefreshCw, { className: `h-2.5 w-2.5 ${refreshing ? 'animate-spin' : ''}` })) : null,
e('button', { type: 'button', onClick: () => setStyleOpen((o) => !o), className: 'rounded border border-zinc-700 bg-[#1b0b1e] p-0.5 text-zinc-300' }, e(Palette, { className: 'h-2.5 w-2.5' })),
standaloneWindow && isElectron ? e('button', { type: 'button', onClick: async () => { const next = !alwaysOnTop; setAlwaysOnTop(next); await window.electronOverlay?.setAlwaysOnTop(next); }, className: 'rounded border border-amber-400/50 bg-amber-500/10 p-0.5 text-amber-300' }, e(alwaysOnTop ? Pin : PinOff, { className: 'h-2.5 w-2.5' })) : null,
onClose ? e('button', { type: 'button', onClick: onClose, className: 'rounded border border-pink-500/35 bg-[#1b0b1e] p-0.5 text-zinc-300' }, e(X, { className: 'h-2.5 w-2.5' })) : null
)
),
styleOpen ? e('div', { className: 'mt-6 px-2 pb-1 z-20' }, e(PanelAppearanceBar, { theme, onChange: updateTheme, onReset: resetTheme, borderLabel: 'Border', accentLabel: 'Center' })) : null,
e('div', { className: 'relative w-full h-[76px] overflow-hidden select-none ' + (hideHeader && standaloneWindow && isElectron ? 'drag-region' : '') },
e('div', { className: 'pointer-events-none absolute left-16 right-16 top-1/2 -translate-y-1/2 h-[1.5px] bg-white/25 rounded-full' }),
e('div', { style: { textShadow, background: noBg ? 'linear-gradient(90deg, rgba(18,7,24,0.82) 70%, transparent 100%)' : undefined }, className: 'pointer-events-none absolute left-0 inset-y-0 z-20 flex items-center pl-2.5 pr-4 font-mono-tabular text-[10px] font-black tracking-wider text-zinc-100 uppercase' }, `+${behindCount} BEHIND`),
e('div', { style: { textShadow, background: noBg ? 'linear-gradient(270deg, rgba(18,7,24,0.82) 70%, transparent 100%)' : undefined }, className: 'pointer-events-none absolute right-0 inset-y-0 z-20 flex items-center pr-2.5 pl-4 font-mono-tabular text-[10px] font-black tracking-wider text-amber-300 uppercase' }, `+${aheadCount} AHEAD`),
positionedRiders.map(({ rider, x, gapFromPrevM, opacity, isCenter }) =>
e('div', {
key: rider.athleteId,
style: { transform: `translate3d(calc(-50% + ${x.toFixed(1)}px), -50%, 0)`, opacity, transition: isCenter ? 'none' : 'transform 850ms linear, opacity 450ms ease-out', zIndex: isCenter ? 15 : 10 },
className: 'absolute left-1/2 top-1/2 will-change-transform flex items-center',
},
!isCenter && x >= 1 ? e('span', { style: { textShadow }, className: `-ml-5 mr-1 -mt-3 font-mono-tabular text-[9px] font-extrabold whitespace-nowrap ${getGapColorClass(gapFromPrevM)}` }, formatGapMeters(gapFromPrevM, isImp)) : null,
renderBubble(rider, isCenter),
!isCenter && x <= -1 ? e('span', { style: { textShadow }, className: 'ml-1 -mr-5 -mt-3 font-mono-tabular text-[9px] font-extrabold whitespace-nowrap text-emerald-300' }, formatGapMeters(gapFromPrevM, isImp)) : null
)
)
),
e(CornerResizeGrip, { standaloneWindow, visible: barOpen || styleOpen })
);
};
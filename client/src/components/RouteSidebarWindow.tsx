import React, { useState } from 'react';
import { Flag, Mountain, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

interface RouteSidebarWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

function formatHms(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec <= 0) return '0:00:00';
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const RouteSidebarWindow: React.FC<RouteSidebarWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';

  const { theme, updateTheme, resetTheme } = usePanelTheme('routecard', {
    bgColor: '#120616',
    bgOpacity: 55,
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

  const fmtDist = (km: number) =>
    isImp ? `${(km * 0.621371).toFixed(2)} mi` : `${km.toFixed(2)} km`;
  const fmtElev = (m: number) =>
    isImp ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`;

  const w = telemetry.watching;
  const inEvent = Boolean(
    (w.state.eventSubgroupId && w.state.eventSubgroupId > 0) ||
      telemetry.derived.racePhase !== 'MANUAL'
  );
  const rt = telemetry.route;
  const nextSeg = rt.nextSprint ?? rt.nextClimb;
  const noBg = theme.bgOpacity <= 1;
  const cardBg = noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity);
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const hideHeader = isObsBroadcastMode() || (theme.autoHideHeader && !styleOpen);

  return (
    <div
      style={{ opacity: theme.windowOpacity }}
      className={`group relative select-none space-y-2 ${
        standaloneWindow ? 'h-screen overflow-y-auto p-1.5' : ''
      }`}
    >
      {/* Floating Auto-Hide Control Strip */}
      <div
        style={{
          backgroundColor: 'rgba(18, 7, 24, 0.85)',
          borderColor: `${theme.borderColor}66`,
        }}
        className={`items-center justify-between rounded-lg border px-2 py-1 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <span className="text-[10px] font-extrabold uppercase tracking-wider text-white">
          Route Sidebar
        </span>
        <div className="flex items-center gap-1 no-drag">
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="rounded border border-zinc-700 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:border-emerald-400"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            className="rounded border border-zinc-700 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:border-pink-400"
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
              className="rounded border border-amber-400/50 bg-amber-500/10 p-0.5 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-pink-500/35 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:text-red-400"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {styleOpen && (
        <PanelAppearanceBar
          theme={theme}
          onChange={updateTheme}
          onReset={resetTheme}
          borderLabel="Border"
          accentLabel="Accent"
        />
      )}

      {/* Card 1: Watched Rider Stats (Photo 6 top-left) */}
      <div
        style={{
          backgroundColor: cardBg,
          borderColor: theme.showBorders ? `${theme.borderColor}66` : 'transparent',
          color: theme.textColor,
          textShadow,
        }}
        className={`rounded-lg border overflow-hidden ${
          hideHeader && standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        <div
          style={{ backgroundColor: noBg ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.12)' }}
          className="flex items-center justify-between px-2.5 py-1 text-xs font-extrabold"
        >
          <span className="truncate">{w.fullName}</span>
          {inEvent && w.pen && (
            <span
              style={{ backgroundColor: `${theme.accentColor}33`, color: theme.accentColor }}
              className="ml-1 shrink-0 rounded px-1.5 py-0.5 text-[9px] font-mono-tabular uppercase"
            >
              {w.pen}
            </span>
          )}
        </div>
        <div className="px-2.5 py-1.5 space-y-1 text-[11px] font-mono-tabular">
          <div className="flex justify-between">
            <span className="text-white/75">Distance</span>
            <span className="font-bold">{fmtDist(w.state.distanceKm)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/75">Climbing</span>
            <span className="font-bold">{fmtElev(rt.climbingM)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/75">Time</span>
            <span className="font-bold">{formatHms(w.state.elapsedSec)}</span>
          </div>
        </div>
      </div>

      {/* Card 2: Route Progress (Photo 6 middle-left) */}
      <div
        style={{
          backgroundColor: cardBg,
          borderColor: theme.showBorders ? `${theme.borderColor}66` : 'transparent',
          color: theme.textColor,
          textShadow,
        }}
        className="rounded-lg border overflow-hidden"
      >
        <div
          style={{ backgroundColor: noBg ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.88)' }}
          className={`px-2.5 py-1 text-center text-xs font-extrabold truncate ${
            noBg ? 'text-white' : 'text-zinc-900'
          }`}
        >
          {rt.routeName || rt.worldName || 'Watopia'}
        </div>
        <div className="px-2.5 py-1.5 space-y-1 text-[11px] font-mono-tabular">
          <div className="flex justify-between">
            <span className="text-white/75">Total distance</span>
            <span className="font-bold">{fmtDist(rt.totalKm)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/75">Elevation</span>
            <span className="font-bold">{fmtElev(rt.climbingM)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/75">Progress</span>
            <span className="font-bold" style={{ color: theme.accentColor }}>
              {Math.min(100, Math.max(0, rt.progressPct)).toFixed(1)}%
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
            <div
              style={{
                width: `${Math.min(100, Math.max(2, rt.progressPct))}%`,
                backgroundColor: theme.accentColor,
              }}
              className="h-full transition-all duration-500"
            />
          </div>
          <div className="flex justify-between">
            <span className="text-white/75">Elapsed dist</span>
            <span className="font-bold">{fmtDist(rt.riddenKm)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/75">Remaining</span>
            <span className="font-bold">{fmtDist(rt.remainingKm)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-white/75">Expected finish</span>
            <span className="font-bold text-amber-300">
              {rt.expectedFinishSec ? formatHms(rt.expectedFinishSec) : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Card 3: Next Segment (Photo 6 lower-left) */}
      <div
        style={{
          backgroundColor: cardBg,
          borderColor: theme.showBorders ? `${theme.borderColor}66` : 'transparent',
          color: theme.textColor,
          textShadow,
        }}
        className="rounded-lg border overflow-hidden"
      >
        <div
          style={{ backgroundColor: noBg ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.88)' }}
          className={`flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-extrabold ${
            noBg ? 'text-white' : 'text-zinc-900'
          }`}
        >
          {nextSeg?.type === 'climb' ? (
            <Mountain className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <Flag className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="truncate">Next segment</span>
        </div>
        <div className="px-2.5 py-1.5 space-y-1 text-[11px] font-mono-tabular">
          {nextSeg ? (
            <>
              <div className="text-center font-sans text-xs font-extrabold text-amber-300 truncate">
                {nextSeg.name}
              </div>
              <div className="flex justify-between">
                <span className="text-white/75">Length</span>
                <span className="font-bold">
                  {nextSeg.lengthM >= 1000
                    ? `${(nextSeg.lengthM / 1000).toFixed(2)} km`
                    : `${Math.round(nextSeg.lengthM)} m`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/75">
                  {nextSeg.inSegment ? 'Remaining' : 'Distance to start'}
                </span>
                <span className="font-bold text-emerald-300">
                  {nextSeg.inSegment
                    ? `${Math.round(nextSeg.distanceRemainingM ?? 0)} m`
                    : nextSeg.distanceToStartM >= 1000
                      ? `${(nextSeg.distanceToStartM / 1000).toFixed(2)} km`
                      : `${Math.round(nextSeg.distanceToStartM)} m`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-white/75">Current grade</span>
                <span className="font-bold">
                  {rt.gradePct >= 0 ? `+${rt.gradePct.toFixed(1)}%` : `${rt.gradePct.toFixed(1)}%`}
                </span>
              </div>
            </>
          ) : (
            <div className="text-center text-white/65 py-1">
              {rt.worldName} · Grade {rt.gradePct >= 0 ? `+${rt.gradePct.toFixed(1)}%` : `${rt.gradePct.toFixed(1)}%`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

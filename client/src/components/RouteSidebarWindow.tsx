import React, { useState } from 'react';
import { Flag, Mountain, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';

  const { theme, updateTheme, resetTheme } = usePanelTheme('routecard', {
    bgColor: '#120616',
    bgOpacity: 62,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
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
  const rt = telemetry.route;
  const routeTotalGainM = (() => {
    const pts = rt.elevationProfile ?? [];
    if (pts.length < 2) return 0;
    let gain = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = pts[i].alt - pts[i - 1].alt;
      if (d > 0) gain += d;
    }
    return Math.round(gain);
  })();
  const displayedClimbingM = rt.climbingM > 0 ? rt.climbingM : Math.round(rt.currentAltM ?? 0);
  const displayedRouteElevationM = routeTotalGainM > 0 ? routeTotalGainM : rt.climbingM;
  const nextSeg = rt.nextSprint?.inSegment ? rt.nextSprint : rt.nextClimb?.inSegment ? rt.nextClimb : rt.nextSprint && rt.nextClimb ? (rt.nextSprint.distanceToStartM <= rt.nextClimb.distanceToStartM ? rt.nextSprint : rt.nextClimb) : (rt.nextSprint ?? rt.nextClimb);
  const noBg = theme.bgOpacity <= 1;
  const cardBg = noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity);
  const headerBarBg = noBg
    ? 'rgba(16, 18, 25, 0.82)'
    : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 10));
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = !isObs && (barOpen || settingsOpen);

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{ opacity: theme.windowOpacity }}
      className={`group relative select-none space-y-2 ${
        standaloneWindow ? 'h-screen overflow-y-auto p-1.5' : ''
      }`}
    >
      <HudWindowToolbar
        title="Overview"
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

      {settingsOpen && !isObs && (
        <div data-hud-settings="1">
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Accent"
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

      {/* Card 1: Rider Summary (NO Pen badge — shows current route name instead!) */}
      <div
        style={{
          backgroundColor: cardBg,
          borderColor: theme.showBorders ? `${theme.borderColor}33` : 'transparent',
          color: theme.textColor,
          textShadow,
        }}
        className={`rounded-xl border overflow-hidden ${
          ''
        }`}
      >
        <div
          style={{
            backgroundColor: headerBarBg,
            borderColor: `${theme.borderColor}30`,
          }}
          className="flex items-center justify-between gap-2 border-b px-2.5 py-1.5 text-xs font-extrabold"
        >
          <span className="truncate text-white">{w.fullName}</span>
          <span
            style={{ color: theme.accentColor }}
            className="shrink-0 max-w-[115px] truncate text-[10px] font-bold"
          >
            {rt.routeName || rt.worldName}
          </span>
        </div>
        <div className="px-2.5 py-1.5 space-y-1 text-[11px] font-mono-tabular">
          <div className="flex justify-between">
            <span className="text-zinc-400">Distance</span>
            <span className="font-bold">{fmtDist(w.state.distanceKm)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-400">{rt.climbingM > 0 ? 'Climbing' : 'Altitude'}</span>
            <span className="font-bold">{fmtElev(displayedClimbingM)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-400">Time</span>
            <span className="font-bold">{formatHms(w.state.elapsedSec)}</span>
          </div>
        </div>
      </div>

      {/* Card 2: Route Progress */}
      <div
        style={{
          backgroundColor: cardBg,
          borderColor: theme.showBorders ? `${theme.borderColor}33` : 'transparent',
          color: theme.textColor,
          textShadow,
        }}
        className="rounded-xl border overflow-hidden"
      >
        <div
          style={{
            backgroundColor: headerBarBg,
            borderColor: `${theme.borderColor}30`,
            color: theme.accentColor,
          }}
          className="border-b px-2.5 py-1.5 text-center text-xs font-black tracking-wide truncate"
        >
          {rt.routeName || rt.worldName || 'Watopia'}
        </div>
        <div className="px-2.5 py-1.5 space-y-1 text-[11px] font-mono-tabular">
          <div className="flex justify-between">
            <span className="text-zinc-400">Total distance</span>
            <span className="font-bold">{fmtDist(rt.totalKm)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-400">Elevation</span>
            <span className="font-bold">{fmtElev(displayedRouteElevationM)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-400">Progress</span>
            <span className="font-bold" style={{ color: theme.accentColor }}>
              {Math.min(100, Math.max(0, rt.progressPct)).toFixed(1)}%
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
            <div
              style={{
                width: `${Math.min(100, Math.max(2, rt.progressPct))}%`,
                background: `linear-gradient(90deg, ${theme.borderColor}, ${theme.accentColor})`,
              }}
              className="h-full transition-all duration-500"
            />
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-400">Elapsed dist</span>
            <span className="font-bold">{fmtDist(rt.riddenKm)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-400">Remaining</span>
            <span className="font-bold">{fmtDist(rt.remainingKm)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-400">Expected finish</span>
            <span className="font-bold text-amber-300">
              {rt.expectedFinishSec ? formatHms(rt.expectedFinishSec) : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Card 3: Next Segment */}
      <div
        style={{
          backgroundColor: cardBg,
          borderColor: theme.showBorders ? `${theme.borderColor}33` : 'transparent',
          color: theme.textColor,
          textShadow,
        }}
        className="rounded-xl border overflow-hidden"
      >
        <div
          style={{
            backgroundColor: headerBarBg,
            borderColor: `${theme.borderColor}30`,
            color: theme.accentColor,
          }}
          className="flex items-center justify-center gap-1.5 border-b px-2.5 py-1.5 text-xs font-black tracking-wide"
        >
          {nextSeg?.type === 'climb' ? (
            <Mountain className="h-3.5 w-3.5 shrink-0 text-pink-400" />
          ) : (
            <Flag className="h-3.5 w-3.5 shrink-0 text-pink-400" />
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
                <span className="text-pink-100/75">Length</span>
                <span className="font-bold">
                  {nextSeg.lengthM >= 1000
                    ? `${(nextSeg.lengthM / 1000).toFixed(2)} km`
                    : `${Math.round(nextSeg.lengthM)} m`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-pink-100/75">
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
                <span className="text-pink-100/75">Countdown</span>
                <span className="font-bold text-amber-300">
                  {nextSeg.countdownSec !== null && nextSeg.countdownSec > 0
                    ? nextSeg.countdownSec >= 60
                      ? `${Math.floor(nextSeg.countdownSec / 60)}m ${String(nextSeg.countdownSec % 60).padStart(2, '0')}s`
                      : `${nextSeg.countdownSec}s`
                    : nextSeg.inSegment
                    ? 'NOW'
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-pink-100/75">Current grade</span>
                <span className="font-bold">
                  {rt.gradePct >= 0 ? `+${Math.round(rt.gradePct)}%` : `${Math.round(rt.gradePct)}%`}
                </span>
              </div>
            </>
          ) : (
            <div className="text-center text-white/65 py-1">
              {rt.worldName} · Grade{' '}
              {rt.gradePct >= 0 ? `+${Math.round(rt.gradePct)}%` : `${Math.round(rt.gradePct)}%`}
            </div>
          )}
        </div>
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

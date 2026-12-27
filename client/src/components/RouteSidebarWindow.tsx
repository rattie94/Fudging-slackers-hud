import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Flag, Mountain, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { formatDistanceKm, formatElevationM } from '../utils/units';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';
import {
  buildActiveGhostDisplay,
  buildCompletedSegmentViewModel,
  isPersonalTelemetryAllowed,
  selectActiveGhostEffort,
  shouldTriggerPbCelebration,
} from '../utils/ghostDisplay';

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

  const fmtDist = (km: number) => formatDistanceKm(km, isImp, 2);
  const fmtElev = (m: number) => formatElevationM(m, isImp);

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
  const allowPersonal = isPersonalTelemetryAllowed(w);
  const activeGhostEffort = useMemo(
    () => selectActiveGhostEffort(rt.activeEfforts, w?.id, nextSeg?.name ?? null, allowPersonal),
    [rt.activeEfforts, w?.id, nextSeg?.name, allowPersonal]
  );
  const activeGhostDisplay = useMemo(
    () => buildActiveGhostDisplay(activeGhostEffort),
    [activeGhostEffort]
  );
  const completedSegmentVm = useMemo(
    () => buildCompletedSegmentViewModel(rt.lastCompletedSegment, w?.id, allowPersonal),
    [rt.lastCompletedSegment, w?.id, allowPersonal]
  );
  const lastCelebratedAttemptIdRef = useRef<string | null>(null);
  const [celebratingAttemptId, setCelebratingAttemptId] = useState<string | null>(null);

  useEffect(() => {
    lastCelebratedAttemptIdRef.current = null;
    setCelebratingAttemptId(null);
  }, [w?.id]);

  useEffect(() => {
    if (!completedSegmentVm) return;
    if (shouldTriggerPbCelebration(lastCelebratedAttemptIdRef.current, completedSegmentVm)) {
      lastCelebratedAttemptIdRef.current = completedSegmentVm.attemptId;
      setCelebratingAttemptId(completedSegmentVm.attemptId);
      const timer = window.setTimeout(() => {
        setCelebratingAttemptId((curr) => (curr === completedSegmentVm.attemptId ? null : curr));
      }, 4500);
      return () => window.clearTimeout(timer);
    }
  }, [completedSegmentVm]);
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
                  {typeof nextSeg.lengthM === 'number' && Number.isFinite(nextSeg.lengthM) && nextSeg.lengthM > 0
                    ? nextSeg.lengthM >= 1000
                      ? `${(nextSeg.lengthM / 1000).toFixed(2)} km`
                      : `${Math.round(nextSeg.lengthM)} m`
                    : '—'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-pink-100/75">
                  {nextSeg.inSegment ? 'Remaining' : 'Distance to start'}
                </span>
                <span className="font-bold text-[#f97316]">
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
          {activeGhostDisplay?.kind === 'ready' && (
            <div className="mt-2 rounded border border-pink-500/40 bg-black/30 p-2 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-pink-300 truncate">
                  Live Ghost · {activeGhostDisplay.vm.segmentName}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider shrink-0 ${
                    activeGhostDisplay.vm.isLinearFallback
                      ? 'bg-orange-500/20 text-orange-300 border border-orange-400/35'
                      : 'bg-pink-500/20 text-pink-200 border border-pink-400/35'
                  }`}
                >
                  {activeGhostDisplay.vm.isLinearFallback ? '~Linear Est' : 'Curve'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`font-mono-tabular text-base font-black ${
                    activeGhostDisplay.vm.status === 'AHEAD'
                      ? 'text-[#f97316]'
                      : activeGhostDisplay.vm.status === 'BEHIND'
                        ? 'text-orange-400'
                        : 'text-pink-300'
                  }`}
                >
                  {activeGhostDisplay.vm.deltaLabel}
                </span>
                <span className="text-[10px] font-black uppercase tracking-wider text-zinc-200">
                  {activeGhostDisplay.vm.statusLabel} · {activeGhostDisplay.vm.progressPctLabel}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 text-[10px] text-pink-100/80 font-mono-tabular">
                <div>
                  <div className="text-[9px] uppercase text-pink-100/55">Elapsed</div>
                  <div className="font-bold text-white">{activeGhostDisplay.vm.elapsedLabel}</div>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-pink-100/55">PB @ Prog</div>
                  <div className="font-bold text-white">{activeGhostDisplay.vm.pbAtProgressLabel}</div>
                </div>
                <div>
                  <div className="text-[9px] uppercase text-pink-100/55">Est Finish</div>
                  <div className="font-bold text-white">{activeGhostDisplay.vm.estFinishLabel}</div>
                </div>
              </div>
            </div>
          )}
          {activeGhostDisplay?.kind === 'loading' && (
            <div className="mt-2 rounded border border-white/15 bg-black/25 px-2.5 py-1.5 flex items-center justify-between text-[11px] text-zinc-300">
              <span className="text-[10px] font-black uppercase tracking-wider text-pink-300">
                Live Ghost · {activeGhostDisplay.segmentName}
              </span>
              <span>Loading PB…</span>
            </div>
          )}
          {activeGhostDisplay?.kind === 'no_pb' && (
            <div className="mt-2 rounded border border-white/15 bg-black/25 px-2.5 py-1.5 flex items-center justify-between text-[11px] text-zinc-400">
              <span className="text-[10px] font-black uppercase tracking-wider text-pink-300/80">
                Live Ghost · {activeGhostDisplay.segmentName}
              </span>
              <span>No PB available</span>
            </div>
          )}
          {completedSegmentVm && (
            <div
              className={`mt-2 rounded border p-2 space-y-0.5 ${
                completedSegmentVm.isNewPb
                  ? 'border-pink-400/70 bg-gradient-to-r from-pink-500/20 to-orange-500/20'
                  : 'border-white/15 bg-black/25'
              } ${
                completedSegmentVm.isNewPb &&
                celebratingAttemptId === completedSegmentVm.attemptId
                  ? 'animate-pulse ring-1 ring-orange-400/70'
                  : ''
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-pink-100/80 truncate">
                  {completedSegmentVm.segmentName}
                </span>
                {completedSegmentVm.isNewPb && (
                  <span className="rounded bg-gradient-to-r from-pink-500 to-orange-500 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-white shrink-0">
                    NEW PB!
                  </span>
                )}
              </div>
              <div className="flex items-baseline justify-between gap-2 font-mono-tabular">
                <span className="text-sm font-black text-white">
                  {completedSegmentVm.elapsedLabel}
                </span>
                {completedSegmentVm.prevPbLabel && completedSegmentVm.deltaLabel && (
                  <span className="text-[10px] text-pink-100/75">
                    Prev PB {completedSegmentVm.prevPbLabel} ({completedSegmentVm.deltaLabel})
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

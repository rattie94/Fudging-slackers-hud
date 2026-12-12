import React, { useEffect, useState } from 'react';
import { Mountain, Palette, Pin, PinOff, RefreshCw, Settings, X, Zap } from 'lucide-react';
import type { ChaseTelemetry, RouteElevationPoint } from '../types';
import { formatMinSec } from '../utils/format';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { getReadableTextShadow, hexToRgba, usePanelTheme } from '../utils/panelTheme';

export interface ElevationSettings {
  showMaxElevation: boolean;
  showCurrentAltitude: boolean;
  showRouteMaxZoomed: boolean;
  showSegments: boolean;
  showSegmentFinish: boolean;
  minSegmentLength: number;
  nextSegmentData: boolean;
  includeDistanceToEnd: boolean;
  showLapMarkers: boolean;
  showXAxis: boolean;
  kmIncrements: number;
  invertXAxis: boolean;
  showLineAhead: boolean;
  lineAheadMeters: number;
  lineAheadColor: string;
  gradientScheme: 'Veloviewer' | 'FS Neon' | 'Zwift';
  gradientOpacity: number;
  fontScale: number;
  startLineType: 'Solid' | 'Dashed';
  finishLineType: 'Double Dashed' | 'Solid';
  lineSize: number;
  lineTextColor: string;
  segmentTextDirection: 'Up' | 'Horizontal';
  theme: 'Semi' | 'FS Neon' | 'Transparent';
  solidBackground: boolean;
  bgColor: string;
  dataTransparency: number;
  overrideDistanceM: number;
  overrideLaps: number;
  yAxisMin: number;
  profileZoom: boolean;
  remainingRouteOnly: boolean;
  showNextMeters: number;
  showPrevMeters: number;
  zoomToNextSegment: boolean;
  onlyWithinApproach: boolean;
  approachMeters: number;
  afterLastShowFinalKm: boolean;
  enableZoomSlider: boolean;
}

export const DEFAULT_ELEVATION_SETTINGS: ElevationSettings = {
  showMaxElevation: true,
  showCurrentAltitude: false,
  showRouteMaxZoomed: false,
  showSegments: true,
  showSegmentFinish: true,
  minSegmentLength: 200,
  nextSegmentData: true,
  includeDistanceToEnd: true,
  showLapMarkers: true,
  showXAxis: false,
  kmIncrements: 5,
  invertXAxis: false,
  showLineAhead: false,
  lineAheadMeters: 1000,
  lineAheadColor: '#ff8000',
  gradientScheme: 'Veloviewer',
  gradientOpacity: 0.75,
  fontScale: 0.9,
  startLineType: 'Solid',
  finishLineType: 'Double Dashed',
  lineSize: 1.5,
  lineTextColor: '#ffffff',
  segmentTextDirection: 'Horizontal',
  theme: 'FS Neon',
  solidBackground: false,
  bgColor: '#0b0611',
  dataTransparency: 0.85,
  overrideDistanceM: 0,
  overrideLaps: 1,
  yAxisMin: 120,
  profileZoom: false,
  remainingRouteOnly: false,
  showNextMeters: 5000,
  showPrevMeters: 500,
  zoomToNextSegment: false,
  onlyWithinApproach: false,
  approachMeters: 1000,
  afterLastShowFinalKm: false,
  enableZoomSlider: false,
};

const STORAGE_KEY = 'fs-elevation-settings-v1';

function loadElevationSettings(): ElevationSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_ELEVATION_SETTINGS;
    return { ...DEFAULT_ELEVATION_SETTINGS, ...(JSON.parse(raw) as Partial<ElevationSettings>) };
  } catch {
    return DEFAULT_ELEVATION_SETTINGS;
  }
}

interface RouteInfoWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  initialSettingsOpen?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

function gradeToColor(grade: number, scheme: ElevationSettings['gradientScheme']): string {
  if (scheme === 'FS Neon') {
    if (grade >= 7) return '#ff1f8e';
    if (grade >= 4) return '#f5b700';
    if (grade >= 1.5) return '#c084fc';
    return '#38bdf8';
  }
  if (scheme === 'Zwift') {
    if (grade >= 8) return '#ef4444';
    if (grade >= 5) return '#f97316';
    if (grade >= 2.5) return '#eab308';
    return '#22d3ee';
  }
  // Veloviewer (ish)
  if (grade >= 8) return '#ef4444';
  if (grade >= 5) return '#f59e0b';
  if (grade >= 2) return '#22c55e';
  if (grade >= -1) return '#06b6d4';
  return '#3b82f6';
}

function formatMetersOrKm(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

function interpolateAlt(pts: RouteElevationPoint[], km: number): number {
  if (pts.length === 0) return 10;
  if (km <= pts[0].km) return pts[0].alt;
  if (km >= pts[pts.length - 1].km) return pts[pts.length - 1].alt;
  for (let i = 0; i < pts.length - 1; i++) {
    if (km >= pts[i].km && km <= pts[i + 1].km) {
      const span = Math.max(0.0001, pts[i + 1].km - pts[i].km);
      const t = (km - pts[i].km) / span;
      return pts[i].alt + t * (pts[i + 1].alt - pts[i].alt);
    }
  }
  return pts[pts.length - 1].alt;
}

export const RouteInfoWindow: React.FC<RouteInfoWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  initialSettingsOpen = false,
  onRefresh,
  onClose,
}) => {
  const [settings, setSettings] = useState<ElevationSettings>(loadElevationSettings);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const { theme, updateTheme, resetTheme } = usePanelTheme('route', {
    bgColor: '#0b0611',
    bgOpacity: 0,
    borderColor: '#ec4899',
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

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    const h = settingsOpen ? 560 : styleOpen ? 248 : 122;
    void window.electronOverlay?.resizeSelf(null, h);
  }, [settingsOpen, styleOpen, standaloneWindow, isElectron]);

  const update = <K extends keyof ElevationSettings>(key: K, val: ElevationSettings[K]) => {
    setSettings((s) => ({ ...s, [key]: val }));
  };

  const { route } = telemetry;
  const rawTotalKm =
    settings.overrideDistanceM > 0
      ? settings.overrideDistanceM / 1000
      : Math.max(0.1, route.totalKm * Math.max(1, settings.overrideLaps));

  const pts =
    route.elevationProfile.length > 1
      ? route.elevationProfile
      : [
          { km: 0, alt: 10, grade: 0 },
          { km: rawTotalKm / 2, alt: 18, grade: 1.5 },
          { km: rawTotalKm, alt: 12, grade: 0 },
        ];

  const riddenKm = Math.min(rawTotalKm, Math.max(0, route.riddenKm));
  const sprint = route.nextSprint;
  const climb = route.nextClimb;
  const activeTarget = sprint || climb;

  // Determine active X-axis window [viewStartKm, viewEndKm]
  let viewStartKm = 0;
  let viewEndKm = rawTotalKm;

  if (
    settings.zoomToNextSegment &&
    activeTarget &&
    (!settings.onlyWithinApproach || activeTarget.distanceToStartM <= settings.approachMeters)
  ) {
    const startSeg = riddenKm + activeTarget.distanceToStartM / 1000;
    const endSeg = startSeg + activeTarget.lengthM / 1000;
    viewStartKm = Math.max(0, Math.min(riddenKm, startSeg) - 0.25);
    viewEndKm = Math.min(rawTotalKm, endSeg + 0.25);
  } else if (settings.profileZoom) {
    if (settings.remainingRouteOnly) {
      viewStartKm = riddenKm;
      viewEndKm = rawTotalKm;
    } else {
      viewStartKm = Math.max(0, riddenKm - settings.showPrevMeters / 1000);
      viewEndKm = Math.min(rawTotalKm, riddenKm + settings.showNextMeters / 1000);
    }
  } else if (
    settings.afterLastShowFinalKm &&
    !activeTarget &&
    rawTotalKm - riddenKm <= 2
  ) {
    viewStartKm = Math.max(0, rawTotalKm - 1);
    viewEndKm = rawTotalKm;
  }

  const viewSpanKm = Math.max(0.25, viewEndKm - viewStartKm);
  const visiblePts = pts.filter(
    (p) => p.km >= viewStartKm - 0.5 && p.km <= viewEndKm + 0.5
  );
  const renderPts = visiblePts.length > 1 ? visiblePts : pts;

  const minAlt = Math.min(...renderPts.map((p) => p.alt));
  const rawMaxAlt = Math.max(...renderPts.map((p) => p.alt));
  const maxAlt = Math.max(rawMaxAlt, minAlt + Math.max(10, settings.yAxisMin / 4));
  const currentAlt = route.currentAltM ?? interpolateAlt(pts, riddenKm);

  const W = 1000;
  const H = 68;
  const toX = (km: number) => {
    const frac = (km - viewStartKm) / viewSpanKm;
    const clamped = Math.max(0, Math.min(1, frac));
    return (settings.invertXAxis ? 1 - clamped : clamped) * W;
  };
  const toY = (alt: number) => H - 4 - ((alt - minAlt) / (maxAlt - minAlt)) * (H - 14);

  const riderX = toX(riddenKm);
  const lineAheadKm = riddenKm + settings.lineAheadMeters / 1000;

  const visibleSegments = settings.showSegments
    ? route.segments.filter((s) => s.lengthM >= settings.minSegmentLength)
    : [];

  const noBg = theme.bgOpacity <= 1;
  const bgStyle = noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity);
  const pillBg = noBg ? 'transparent' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 8));
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const txtScale = Math.max(0.65, Math.min(1.4, settings.fontScale));
  const controlsVisibility =
    settingsOpen || styleOpen || !theme.autoHideHeader
      ? 'opacity-100'
      : 'opacity-0 group-hover:opacity-100';

  return (
    <div
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'min-h-screen flex flex-col justify-between' : ''
      }`}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: bgStyle,
        borderColor: theme.showBorders ? `${theme.borderColor}75` : 'transparent',
        boxShadow: noBg ? 'none' : `0 0 20px ${theme.borderColor}35`,
      }}
    >
      {/* Top Info Overlay Strip */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 px-3 pt-1.5 pb-1 z-10 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
        style={{ fontSize: `${Math.round(11 * txtScale)}px`, textShadow }}
      >
        {/* Left: Route Finish + Next Sprint Countdown */}
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div
            style={{
              backgroundColor: pillBg,
              borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
            }}
            className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 font-mono-tabular"
          >
            <span
              style={{ color: theme.textColor }}
              className="font-bold uppercase truncate max-w-[180px]"
            >
              {route.routeName}
            </span>
            <span className="text-zinc-500">·</span>
            <span style={{ color: theme.accentColor }} className="font-semibold">
              Finish: {Math.max(0, rawTotalKm - riddenKm).toFixed(2)}km
            </span>
            {settings.showMaxElevation && (
              <>
                <span className="text-zinc-500">·</span>
                <span className="text-zinc-300">
                  Max {Math.round(settings.showRouteMaxZoomed ? rawMaxAlt : Math.max(...pts.map((p) => p.alt)))}m
                </span>
              </>
            )}
            {settings.showCurrentAltitude && (
              <>
                <span className="text-zinc-500">·</span>
                <span className="text-sky-300">Alt {Math.round(currentAlt)}m</span>
              </>
            )}
          </div>

          {settings.nextSegmentData && sprint && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 font-mono-tabular ${
                sprint.inSegment
                  ? 'border-pink-400 bg-pink-500/25 text-pink-100 shadow-[0_0_12px_rgba(255,31,142,0.5)] animate-pulse'
                  : 'border-amber-400/60 bg-[#1a1109]/90 text-amber-200'
              }`}
            >
              <Zap
                className={`h-3.5 w-3.5 ${
                  sprint.inSegment ? 'text-pink-300 fill-pink-300' : 'text-amber-400 fill-amber-400'
                }`}
              />
              <span className="font-bold uppercase">
                {sprint.inSegment ? `IN SPRINT: ${sprint.name}` : `NEXT SPRINT: ${sprint.name}`}
              </span>
              <span className="text-zinc-400">·</span>
              <span className="text-white font-semibold">{sprint.lengthM}m</span>
              <span className="text-zinc-400">·</span>
              <span className={sprint.inSegment ? 'text-pink-200 font-bold' : 'text-amber-300 font-bold'}>
                {sprint.inSegment
                  ? `${formatMetersOrKm(sprint.distanceRemainingM ?? 0)} left`
                  : settings.includeDistanceToEnd
                    ? `In ${formatMetersOrKm(sprint.distanceToStartM)} (end ${formatMetersOrKm(sprint.distanceToStartM + sprint.lengthM)})`
                    : `In ${formatMetersOrKm(sprint.distanceToStartM)}`}
              </span>
              {sprint.countdownSec !== null && (
                <>
                  <span className="text-zinc-400">·</span>
                  <span className="rounded bg-black/40 px-1.5 font-bold text-white">
                    {formatMinSec(sprint.countdownSec)}
                  </span>
                </>
              )}
            </div>
          )}

          {settings.nextSegmentData && !sprint && climb && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-pink-500/40 bg-[#190c18]/90 px-2.5 py-0.5 font-mono-tabular text-pink-200">
              <Mountain className="h-3.5 w-3.5 text-pink-400" />
              <span className="font-bold uppercase">NEXT KOM: {climb.name}</span>
              <span className="text-zinc-400">·</span>
              <span>{climb.lengthM}m</span>
              <span className="text-zinc-400">·</span>
              <span>In {formatMetersOrKm(climb.distanceToStartM)}</span>
              {climb.countdownSec !== null && (
                <span className="rounded bg-black/40 px-1.5 font-bold text-white">
                  {formatMinSec(climb.countdownSec)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Quick Zoom Slider + Grade % + Hover Controls */}
        <div className="flex items-center gap-1.5 no-drag">
          {settings.enableZoomSlider && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700/70 bg-[#140c1c]/90 px-2 py-0.5">
              <span className="text-[9px] uppercase text-zinc-400">Zoom</span>
              <input
                type="range"
                min="1000"
                max={Math.round(rawTotalKm * 1000)}
                step="500"
                value={settings.profileZoom ? settings.showNextMeters : Math.round(rawTotalKm * 1000)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (val >= rawTotalKm * 1000 - 200) {
                    update('profileZoom', false);
                  } else {
                    setSettings((s) => ({ ...s, profileZoom: true, showNextMeters: val }));
                  }
                }}
                className="w-20 accent-pink-500 cursor-pointer"
              />
            </div>
          )}

          <div
            style={{
              backgroundColor: pillBg,
              borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
              color: theme.textColor,
            }}
            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-mono-tabular font-bold"
          >
            <span>{route.gradePct.toFixed(1)}%</span>
            <Mountain style={{ color: theme.borderColor }} className="h-3 w-3" />
          </div>

          <div
            className={`flex items-center gap-1 transition-opacity ${controlsVisibility}`}
          >
            <button
              type="button"
              onClick={() => updateTheme({ bgOpacity: noBg ? 85 : 0 })}
              className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                noBg
                  ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                  : 'border-zinc-700 bg-[#180d22] text-zinc-300'
              }`}
            >
              {noBg ? 'No BG' : 'BG'}
            </button>
            {onRefresh && (
              <button
                type="button"
                onClick={() => void handleRefresh()}
                title="Refresh route & telemetry"
                className="rounded border border-zinc-700 bg-[#180d22] p-1 text-zinc-300 hover:border-emerald-400 hover:text-emerald-300"
              >
                <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setStyleOpen((o) => !o);
                if (settingsOpen) setSettingsOpen(false);
              }}
              title="Colors, Transparency & Auto-Hide"
              className={`rounded border p-1 transition ${
                styleOpen
                  ? 'border-pink-400 bg-pink-500/20 text-pink-200'
                  : 'border-pink-500/40 bg-[#180d22] text-zinc-200 hover:border-pink-400'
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
                className="rounded border border-amber-400/50 bg-[#180d22] p-1 text-amber-300"
              >
                {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setSettingsOpen((o) => !o);
                if (styleOpen) setStyleOpen(false);
              }}
              title="Elevation with Segments Settings"
              className={`rounded border p-1 transition ${
                settingsOpen
                  ? 'border-pink-400 bg-pink-500/20 text-pink-300'
                  : 'border-pink-500/40 bg-[#180d22] text-zinc-200 hover:border-pink-400'
              }`}
            >
              <Settings className="h-3 w-3" />
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded border border-pink-500/40 bg-[#180d22] p-1 text-zinc-300 hover:border-red-500 hover:text-red-400"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Full-Width Gradient Elevation + Sprint Banner Strip */}
      <div className="relative w-full h-14 px-1 pb-0.5">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="w-full h-full overflow-visible"
        >
          {/* Gradient-colored polygon slices */}
          {renderPts.slice(0, -1).map((p, idx) => {
            const next = renderPts[idx + 1];
            const x1 = toX(p.km);
            const x2 = toX(next.km);
            const y1 = toY(p.alt);
            const y2 = toY(next.alt);
            const isRidden = next.km <= riddenKm;
            const fillColor = gradeToColor(next.grade, settings.gradientScheme);
            return (
              <polygon
                key={idx}
                points={`${x1},${H} ${x1},${y1} ${x2},${y2} ${x2},${H}`}
                fill={fillColor}
                fillOpacity={
                  isRidden
                    ? Math.min(1, settings.gradientOpacity + 0.15)
                    : settings.gradientOpacity * 0.65
                }
                stroke={fillColor}
                strokeWidth="0.6"
              />
            );
          })}

          {/* Top elevation contour line */}
          <polyline
            fill="none"
            stroke="#f4f4f5"
            strokeOpacity="0.6"
            strokeWidth="1.2"
            points={renderPts.map((p) => `${toX(p.km).toFixed(1)},${toY(p.alt).toFixed(1)}`).join(' ')}
          />

          {/* X-Axis km markers */}
          {settings.showXAxis &&
            settings.kmIncrements > 0 &&
            Array.from({ length: Math.floor(rawTotalKm / settings.kmIncrements) + 1 }).map((_, idx) => {
              const km = idx * settings.kmIncrements;
              if (km < viewStartKm || km > viewEndKm) return null;
              const x = toX(km);
              return (
                <g key={km}>
                  <line x1={x} y1={H - 8} x2={x} y2={H} stroke="#71717a" strokeWidth="1" />
                  <text x={x + 2} y={H - 2} fill="#a1a1aa" fontSize="8" fontFamily="JetBrains Mono, monospace">
                    {km}km
                  </text>
                </g>
              );
            })}

          {/* Lap Marker */}
          {settings.showLapMarkers && (
            <line
              x1={toX(rawTotalKm)}
              y1={0}
              x2={toX(rawTotalKm)}
              y2={H}
              stroke="#fbbf24"
              strokeWidth="1.5"
              strokeDasharray="3 3"
            />
          )}

          {/* Segment Start/Finish Banners (Sprints & KOMs) */}
          {visibleSegments.map((seg) => {
            if (seg.toKm < viewStartKm || seg.fromKm > viewEndKm) return null;
            const xStart = toX(seg.fromKm);
            const xEnd = toX(seg.toKm);
            const color = seg.type === 'sprint' ? '#ff1f8e' : '#f5b700';
            const textColor = settings.lineTextColor || color;
            return (
              <g key={`${seg.slug}-${seg.fromKm}`}>
                <rect
                  x={Math.min(xStart, xEnd)}
                  y={0}
                  width={Math.max(3, Math.abs(xEnd - xStart))}
                  height={H}
                  fill={color}
                  fillOpacity="0.18"
                />
                <line
                  x1={xStart}
                  y1={2}
                  x2={xStart}
                  y2={H}
                  stroke={color}
                  strokeWidth={settings.lineSize}
                  strokeDasharray={settings.startLineType === 'Dashed' ? '4 2' : undefined}
                />
                {settings.showSegmentFinish && (
                  <line
                    x1={xEnd}
                    y1={2}
                    x2={xEnd}
                    y2={H}
                    stroke={color}
                    strokeWidth={settings.lineSize}
                    strokeDasharray={settings.finishLineType === 'Double Dashed' ? '2 2' : undefined}
                  />
                )}
                <text
                  x={xStart + 4}
                  y={settings.segmentTextDirection === 'Up' ? H - 6 : 11}
                  transform={
                    settings.segmentTextDirection === 'Up'
                      ? `rotate(-90 ${xStart + 4} ${H - 6})`
                      : undefined
                  }
                  fill={textColor}
                  fontSize="9"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {seg.type === 'sprint' ? `⚡ ${seg.name} (${seg.lengthM}m)` : `⛰ ${seg.name}`}
                </text>
              </g>
            );
          })}

          {/* Show a Line Ahead marker */}
          {settings.showLineAhead && lineAheadKm <= viewEndKm && (
            <line
              x1={toX(lineAheadKm)}
              y1={0}
              x2={toX(lineAheadKm)}
              y2={H}
              stroke={settings.lineAheadColor}
              strokeWidth="2"
            />
          )}

          {/* Live Rider Position Cursor */}
          <line x1={riderX} y1={0} x2={riderX} y2={H} stroke="#ffffff" strokeWidth="2.4" />
          <circle
            cx={riderX}
            cy={toY(currentAlt)}
            r="4"
            fill="#ff1f8e"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        </svg>
      </div>

      {styleOpen && (
        <div className="px-2.5 pb-2">
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Accent"
          />
        </div>
      )}

      {/* Elevation with Segments - Settings Drawer */}
      {settingsOpen && (
        <div className="border-t border-pink-500/30 bg-[#0d0713]/96 p-4 space-y-3 text-xs overflow-y-auto max-h-[420px]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold tracking-[0.16em] uppercase text-amber-400">
              Elevation with Segments - Settings
            </span>
            <button
              type="button"
              onClick={() => setSettings(DEFAULT_ELEVATION_SETTINGS)}
              className="rounded border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-300 hover:border-pink-400"
            >
              Reset Defaults
            </button>
          </div>

          {/* Toggles Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {[
              { key: 'showMaxElevation', label: 'Show max elevation' },
              { key: 'showCurrentAltitude', label: 'Current altitude' },
              { key: 'showRouteMaxZoomed', label: 'Route max (zoomed)' },
              { key: 'showSegments', label: 'Show segments' },
              { key: 'showSegmentFinish', label: 'Show segment finish' },
              { key: 'nextSegmentData', label: 'Next segment data' },
              { key: 'includeDistanceToEnd', label: 'Include dist to end' },
              { key: 'showLapMarkers', label: 'Show lap markers' },
              { key: 'showXAxis', label: 'Show X-Axis' },
              { key: 'invertXAxis', label: 'Invert X-Axis' },
              { key: 'showLineAhead', label: 'Show a line ahead' },
              { key: 'solidBackground', label: 'Solid background' },
              { key: 'profileZoom', label: 'Profile zoom' },
              { key: 'remainingRouteOnly', label: 'Remaining route only' },
              { key: 'zoomToNextSegment', label: 'Zoom to next segment' },
              { key: 'onlyWithinApproach', label: 'Within approach dist' },
              { key: 'afterLastShowFinalKm', label: 'After last show final km' },
              { key: 'enableZoomSlider', label: 'Enable Zoom slider' },
            ].map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between gap-2 rounded border border-zinc-800/80 bg-[#140b1c] px-2.5 py-1.5 cursor-pointer"
              >
                <span className="text-zinc-300 truncate">{item.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(settings[item.key as keyof ElevationSettings])}
                  onChange={(e) =>
                    update(item.key as keyof ElevationSettings, e.target.checked as never)
                  }
                  className="h-3.5 w-3.5 accent-sky-500 cursor-pointer"
                />
              </label>
            ))}
          </div>

          {/* Numeric & Style Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-zinc-800 pt-2.5">
            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Gradient color scheme:</span>
              <select
                value={settings.gradientScheme}
                onChange={(e) =>
                  update('gradientScheme', e.target.value as ElevationSettings['gradientScheme'])
                }
                className="rounded border border-zinc-700 bg-[#180e22] px-2 py-1 text-zinc-100"
              >
                <option value="Veloviewer">Veloviewer (ish)</option>
                <option value="FS Neon">FS Neon</option>
                <option value="Zwift">Zwift</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Gradient opacity:</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min="0.1"
                  max="1"
                  step="0.05"
                  value={settings.gradientOpacity}
                  onChange={(e) => update('gradientOpacity', Number(e.target.value))}
                  className="w-24 accent-sky-500"
                />
                <span className="w-8 font-mono-tabular text-amber-300">
                  {settings.gradientOpacity.toFixed(2)}
                </span>
              </div>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Min segment length (m):</span>
              <input
                type="number"
                value={settings.minSegmentLength}
                onChange={(e) => update('minSegmentLength', Math.max(0, Number(e.target.value)))}
                className="w-20 rounded border border-zinc-700 bg-[#180e22] px-2 py-1 font-mono-tabular text-zinc-100"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Y-Axis minimum (m):</span>
              <input
                type="number"
                value={settings.yAxisMin}
                onChange={(e) => update('yAxisMin', Math.max(20, Number(e.target.value)))}
                className="w-20 rounded border border-zinc-700 bg-[#180e22] px-2 py-1 font-mono-tabular text-zinc-100"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Show next (meters):</span>
              <input
                type="number"
                step="250"
                value={settings.showNextMeters}
                onChange={(e) => update('showNextMeters', Math.max(500, Number(e.target.value)))}
                className="w-20 rounded border border-zinc-700 bg-[#180e22] px-2 py-1 font-mono-tabular text-zinc-100"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Show previous (meters):</span>
              <input
                type="number"
                step="100"
                value={settings.showPrevMeters}
                onChange={(e) => update('showPrevMeters', Math.max(0, Number(e.target.value)))}
                className="w-20 rounded border border-zinc-700 bg-[#180e22] px-2 py-1 font-mono-tabular text-zinc-100"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Approach meters:</span>
              <input
                type="number"
                step="100"
                value={settings.approachMeters}
                onChange={(e) => update('approachMeters', Math.max(100, Number(e.target.value)))}
                className="w-20 rounded border border-zinc-700 bg-[#180e22] px-2 py-1 font-mono-tabular text-zinc-100"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Line ahead (meters):</span>
              <input
                type="number"
                step="100"
                value={settings.lineAheadMeters}
                onChange={(e) => update('lineAheadMeters', Math.max(100, Number(e.target.value)))}
                className="w-20 rounded border border-zinc-700 bg-[#180e22] px-2 py-1 font-mono-tabular text-zinc-100"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Theme override:</span>
              <select
                value={settings.theme}
                onChange={(e) => update('theme', e.target.value as ElevationSettings['theme'])}
                className="rounded border border-zinc-700 bg-[#180e22] px-2 py-1 text-zinc-100"
              >
                <option value="FS Neon">FS Neon</option>
                <option value="Semi">Semi</option>
                <option value="Transparent">Transparent</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Segment text direction:</span>
              <select
                value={settings.segmentTextDirection}
                onChange={(e) =>
                  update(
                    'segmentTextDirection',
                    e.target.value as ElevationSettings['segmentTextDirection']
                  )
                }
                className="rounded border border-zinc-700 bg-[#180e22] px-2 py-1 text-zinc-100"
              >
                <option value="Horizontal">Horizontal</option>
                <option value="Up">Up</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Font scaling:</span>
              <input
                type="range"
                min="0.6"
                max="1.4"
                step="0.1"
                value={settings.fontScale}
                onChange={(e) => update('fontScale', Number(e.target.value))}
                className="w-24 accent-pink-500"
              />
            </label>

            <label className="flex items-center justify-between gap-2">
              <span className="text-zinc-300">Override distance (m):</span>
              <input
                type="number"
                value={settings.overrideDistanceM}
                onChange={(e) => update('overrideDistanceM', Math.max(0, Number(e.target.value)))}
                className="w-20 rounded border border-zinc-700 bg-[#180e22] px-2 py-1 font-mono-tabular text-zinc-100"
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
};

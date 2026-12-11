import React, { useState } from 'react';
import { Mountain, Pin, PinOff, X, Zap } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { formatClockMmSs } from '../utils/format';

interface RouteInfoWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onClose?: () => void;
}

function gradeToColor(grade: number): string {
  if (grade >= 8) return '#ef4444'; // steep red
  if (grade >= 5) return '#f59e0b'; // amber climb
  if (grade >= 2) return '#22c55e'; // green false-flat
  if (grade >= -1) return '#06b6d4'; // cyan flat
  return '#3b82f6'; // blue descent
}

function formatMetersOrKm(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

export const RouteInfoWindow: React.FC<RouteInfoWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const { route } = telemetry;
  const pts =
    route.elevationProfile.length > 1
      ? route.elevationProfile
      : [
          { km: 0, alt: 10, grade: 0 },
          { km: 10, alt: 18, grade: 1.5 },
          { km: 20, alt: 12, grade: 0 },
        ];

  const minAlt = Math.min(...pts.map((p) => p.alt));
  const maxAlt = Math.max(...pts.map((p) => p.alt), minAlt + 8);
  const totalKm = Math.max(0.1, route.totalKm);

  const W = 1000;
  const H = 68;
  const toX = (km: number) => Math.max(0, Math.min(W, (km / totalKm) * W));
  const toY = (alt: number) => H - 4 - ((alt - minAlt) / (maxAlt - minAlt)) * (H - 14);

  const riderX = toX(route.riddenKm);
  const sprint = route.nextSprint;
  const climb = route.nextClimb;

  return (
    <div
      className={`group relative rounded-xl border border-pink-500/45 bg-[#0b0611]/88 shadow-[0_0_20px_rgba(236,72,153,0.22)] overflow-hidden select-none ${
        standaloneWindow ? 'min-h-screen flex flex-col justify-between' : ''
      } ${standaloneWindow && isElectron ? 'drag-region' : ''}`}
    >
      {/* Top Info Overlay Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-1.5 pb-1 z-10">
        {/* Left: Route Finish + Next Sprint Countdown */}
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700/70 bg-[#140c1c]/90 px-2.5 py-0.5 text-[11px] font-mono-tabular">
            <span className="font-bold uppercase text-zinc-100 truncate max-w-[180px]">
              {route.routeName}
            </span>
            <span className="text-zinc-500">·</span>
            <span className="text-amber-300 font-semibold">
              Finish: {route.remainingKm.toFixed(2)}km
            </span>
          </div>

          {sprint && (
            <div
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-mono-tabular ${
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
                  : `In ${formatMetersOrKm(sprint.distanceToStartM)}`}
              </span>
              {sprint.countdownSec !== null && (
                <>
                  <span className="text-zinc-400">·</span>
                  <span className="rounded bg-black/40 px-1.5 py-0.2 font-bold text-white">
                    {formatClockMmSs(sprint.countdownSec)}
                  </span>
                </>
              )}
            </div>
          )}

          {!sprint && climb && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-pink-500/40 bg-[#190c18]/90 px-2.5 py-0.5 text-[11px] font-mono-tabular text-pink-200">
              <Mountain className="h-3.5 w-3.5 text-pink-400" />
              <span className="font-bold uppercase">NEXT KOM: {climb.name}</span>
              <span className="text-zinc-400">·</span>
              <span>{climb.lengthM}m</span>
              <span className="text-zinc-400">·</span>
              <span>In {formatMetersOrKm(climb.distanceToStartM)}</span>
              {climb.countdownSec !== null && (
                <span className="rounded bg-black/40 px-1.5 font-bold text-white">
                  {formatClockMmSs(climb.countdownSec)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Live Grade % + Hover Controls */}
        <div className="flex items-center gap-1.5 no-drag">
          <div className="inline-flex items-center gap-1 rounded-md border border-zinc-700/70 bg-[#140c1c]/90 px-2 py-0.5 text-xs font-mono-tabular font-bold text-zinc-100">
            <span>{route.gradePct.toFixed(1)}%</span>
            <Mountain className="h-3 w-3 text-pink-400" />
          </div>

          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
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
          {pts.slice(0, -1).map((p, idx) => {
            const next = pts[idx + 1];
            const x1 = toX(p.km);
            const x2 = toX(next.km);
            const y1 = toY(p.alt);
            const y2 = toY(next.alt);
            const isRidden = next.km <= route.riddenKm;
            const fillColor = gradeToColor(next.grade);
            return (
              <polygon
                key={idx}
                points={`${x1},${H} ${x1},${y1} ${x2},${y2} ${x2},${H}`}
                fill={fillColor}
                fillOpacity={isRidden ? 0.85 : 0.45}
                stroke={fillColor}
                strokeWidth="0.6"
              />
            );
          })}

          {/* Top elevation contour line */}
          <polyline
            fill="none"
            stroke="#f4f4f5"
            strokeOpacity="0.55"
            strokeWidth="1.2"
            points={pts.map((p) => `${toX(p.km).toFixed(1)},${toY(p.alt).toFixed(1)}`).join(' ')}
          />

          {/* Segment Start/Finish Banners (Sprints & KOMs) */}
          {route.segments.map((seg) => {
            const xStart = toX(seg.fromKm);
            const xEnd = toX(seg.toKm);
            const color = seg.type === 'sprint' ? '#ff1f8e' : '#f5b700';
            return (
              <g key={`${seg.slug}-${seg.fromKm}`}>
                <rect
                  x={xStart}
                  y={0}
                  width={Math.max(3, xEnd - xStart)}
                  height={H}
                  fill={color}
                  fillOpacity="0.16"
                />
                <line
                  x1={xStart}
                  y1={2}
                  x2={xStart}
                  y2={H}
                  stroke={color}
                  strokeWidth="2"
                />
                <line
                  x1={xEnd}
                  y1={2}
                  x2={xEnd}
                  y2={H}
                  stroke={color}
                  strokeWidth="1.5"
                  strokeDasharray="2 2"
                />
                <text
                  x={xStart + 4}
                  y={11}
                  fill={color}
                  fontSize="9"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {seg.type === 'sprint' ? `⚡ ${seg.name} (${seg.lengthM}m)` : `⛰ ${seg.name}`}
                </text>
              </g>
            );
          })}

          {/* Live Rider Position Cursor */}
          <line
            x1={riderX}
            y1={0}
            x2={riderX}
            y2={H}
            stroke="#ffffff"
            strokeWidth="2.4"
          />
          <circle
            cx={riderX}
            cy={toY(
              pts.reduce((best, p) =>
                Math.abs(p.km - route.riddenKm) < Math.abs(best.km - route.riddenKm) ? p : best
              ).alt
            )}
            r="4"
            fill="#ff1f8e"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        </svg>
      </div>
    </div>
  );
};

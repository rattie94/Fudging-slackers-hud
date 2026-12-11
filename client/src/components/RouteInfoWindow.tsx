import React, { useState } from 'react';
import { Mountain, Pin, PinOff, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { formatClockMmSs } from '../utils/format';
import { FsLogoMark } from './FudgingSlackersDock';

interface RouteInfoWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onClose?: () => void;
}

export const RouteInfoWindow: React.FC<RouteInfoWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const { route, config } = telemetry;
  const pts = route.elevationProfile.length > 1 ? route.elevationProfile : [10, 20, 15, 30, 12];
  const minElev = Math.min(...pts);
  const maxElev = Math.max(...pts, minElev + 1);

  const svgPoints = pts
    .map((elev, i) => {
      const x = (i / (pts.length - 1)) * 240;
      const y = 42 - ((elev - minElev) / (maxElev - minElev)) * 34;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const areaPoints = `0,46 ${svgPoints} 240,46`;
  const riderX = (route.progressPct / 100) * 240;

  return (
    <div
      className={`rounded-2xl border border-pink-500/65 bg-[#120718]/94 shadow-[0_0_20px_rgba(236,72,153,0.26)] overflow-hidden ${
        standaloneWindow ? 'min-h-screen flex flex-col' : ''
      }`}
    >
      {/* Header */}
      <div
        className={`flex items-center justify-between border-b border-pink-500/25 px-3.5 py-2 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        <div className="flex items-center gap-2">
          <FsLogoMark size="sm" />
          <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold tracking-[0.14em] uppercase text-amber-300">
            ROUTE
          </span>
        </div>

        <div className="flex items-center gap-1 no-drag">
          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              className="rounded-lg border border-amber-400/50 bg-amber-500/10 p-1.5 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-pink-500/35 bg-[#1b0b1e] p-1.5 text-zinc-300 hover:border-red-500 hover:text-red-400"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* World & Route Title */}
      <div className="p-3.5 space-y-3 flex-1">
        <div>
          <div className="text-[10px] font-bold tracking-[0.16em] uppercase text-pink-400">
            {route.worldName}
          </div>
          <div className="truncate text-sm font-bold text-white mt-0.5">
            {route.routeName}
          </div>
        </div>

        {/* Key Stats */}
        <div className="grid grid-cols-2 gap-2 font-mono-tabular text-xs">
          <div className="rounded-lg border border-zinc-800/80 bg-[#190d22] px-2.5 py-1.5">
            <div className="text-[9px] uppercase tracking-wider text-zinc-500">DISTANCE</div>
            <div className="text-sm font-bold text-zinc-100">
              {route.riddenKm.toFixed(2)} <span className="text-[10px] text-zinc-500">/ {route.totalKm.toFixed(1)} km</span>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800/80 bg-[#190d22] px-2.5 py-1.5">
            <div className="text-[9px] uppercase tracking-wider text-zinc-500">CLIMBING</div>
            <div className="text-sm font-bold text-amber-300 flex items-center gap-1">
              <Mountain className="h-3.5 w-3.5" />
              {route.climbingM} <span className="text-[10px] text-zinc-500">m</span>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800/80 bg-[#190d22] px-2.5 py-1.5">
            <div className="text-[9px] uppercase tracking-wider text-zinc-500">ELAPSED</div>
            <div className="text-sm font-bold text-zinc-100">
              {formatClockMmSs(config.elapsedSec)}
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800/80 bg-[#190d22] px-2.5 py-1.5">
            <div className="text-[9px] uppercase tracking-wider text-zinc-500">ETA FINISH</div>
            <div className="text-sm font-bold text-pink-300">
              {route.expectedFinishSec !== null
                ? formatClockMmSs(route.expectedFinishSec)
                : '—'}
            </div>
          </div>
        </div>

        {/* Progress Bar */}
        <div>
          <div className="flex justify-between text-[10px] font-mono-tabular uppercase text-zinc-400 mb-1">
            <span>PROGRESS {route.progressPct}%</span>
            <span>{route.remainingKm.toFixed(2)} KM LEFT</span>
          </div>
          <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${route.progressPct}%`,
                background: 'linear-gradient(90deg, #ff1f8e 0%, #f5b700 100%)',
              }}
            />
          </div>
        </div>

        {/* Elevation Profile Strip */}
        <div className="rounded-lg border border-pink-500/25 bg-[#0e0714] p-2">
          <div className="text-[9px] font-bold tracking-[0.14em] uppercase text-zinc-500 mb-1">
            ELEVATION PROFILE
          </div>
          <svg viewBox="0 0 240 48" className="w-full h-11 overflow-visible">
            <defs>
              <linearGradient id="elevFill" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ff1f8e" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#f5b700" stopOpacity="0.45" />
              </linearGradient>
              <linearGradient id="elevLine" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#ff1f8e" />
                <stop offset="100%" stopColor="#f5b700" />
              </linearGradient>
            </defs>
            <polygon points={areaPoints} fill="url(#elevFill)" />
            <polyline
              fill="none"
              stroke="url(#elevLine)"
              strokeWidth="2"
              points={svgPoints}
            />
            <line
              x1={riderX}
              y1="2"
              x2={riderX}
              y2="46"
              stroke="#ffffff"
              strokeWidth="1.5"
              strokeDasharray="2 2"
            />
          </svg>
        </div>
      </div>
    </div>
  );
};

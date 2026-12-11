import React, { useState } from 'react';
import { Eye, Pin, PinOff, Users, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { FsLogoMark } from './FudgingSlackersDock';

interface NearbyRidersWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onWatchRider?: (target: 'auto' | 'self' | number) => void;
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
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const riders = telemetry.nearby ?? [];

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
        <div className="flex items-center gap-2 min-w-0">
          <FsLogoMark size="sm" />
          <span className="inline-flex items-center gap-1 rounded border border-pink-500/40 bg-pink-500/10 px-2 py-0.5 text-[10px] font-bold tracking-[0.12em] uppercase text-pink-300">
            <Users className="h-3 w-3" />
            {riders.length}
          </span>
        </div>

        <div className="flex items-center gap-1 no-drag">
          {onWatchRider && (
            <>
              <button
                type="button"
                onClick={() => onWatchRider('auto')}
                title="Auto-follow who you watch in Zwift"
                className="rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[10px] font-bold text-amber-300 hover:border-amber-400"
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => onWatchRider('self')}
                title="Watch yourself"
                className="rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[10px] font-bold text-pink-300 hover:border-pink-400"
              >
                Me
              </button>
            </>
          )}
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

      {/* Currently Watching Bar */}
      <div className="flex items-center justify-between bg-[#180c22] border-b border-pink-500/20 px-3 py-1 text-[10px] font-mono-tabular">
        <span className="inline-flex items-center gap-1 text-pink-300 truncate">
          <Eye className="h-3 w-3 shrink-0" />
          Watching: <strong className="text-white">{telemetry.watching.fullName}</strong>
        </span>
        <span className="text-zinc-500 shrink-0">Click rider to watch</span>
      </div>

      {/* Rider List */}
      <div className="divide-y divide-zinc-800/60 overflow-y-auto flex-1 max-h-[360px]">
        {riders.map((r, idx) => {
          const gapText =
            r.gapSec === 0 ? '0.0s' : r.gapSec > 0 ? `+${r.gapSec}s` : `${r.gapSec}s`;
          const isActive = r.isWatching || r.athleteId === telemetry.watching.id;
          return (
            <button
              key={r.athleteId}
              type="button"
              onClick={() => onWatchRider?.(r.athleteId)}
              className={`w-full text-left flex items-center justify-between px-3 py-1.5 text-xs font-mono-tabular transition ${
                isActive
                  ? 'bg-gradient-to-r from-pink-500/20 to-amber-500/15 border-l-2 border-l-pink-400'
                  : 'hover:bg-white/[0.04]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 pr-2">
                <span className="w-4 text-[10px] text-zinc-500">{idx + 1}</span>
                <div className="min-w-0">
                  <div
                    className={`truncate font-sans text-xs font-semibold ${
                      isActive ? 'text-white' : 'text-zinc-200'
                    }`}
                  >
                    {r.fullName}
                  </div>
                  <div className="text-[10px] text-zinc-500">{gapText}</div>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <span className="text-[11px] text-zinc-400">
                  {r.heartrate ? `${r.heartrate}` : '—'}
                </span>
                <span className={`w-10 text-right font-bold ${getWkgColor(r.wkg)}`}>
                  {r.wkg !== null ? r.wkg.toFixed(1) : '—'}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

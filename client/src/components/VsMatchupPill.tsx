import React, { useState } from 'react';
import { ArrowLeftRight, Pin, PinOff, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { formatMmSs } from '../utils/format';

interface VsMatchupPillProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onSwap: () => void;
  onClose?: () => void;
}

export const VsMatchupPill: React.FC<VsMatchupPillProps> = ({
  telemetry,
  standaloneWindow = false,
  onSwap,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const { config, derived, roster, matchup } = telemetry;
  const targetRider = roster.find((r) => r.id === matchup.targetRiderId);
  const chaserRider = roster.find((r) => r.id === matchup.chaserRiderId);
  const targetLabel = targetRider?.name || config.targetPen;
  const chaserLabel = chaserRider?.name || config.chaserPen;

  const isCaught = derived.gapStatus === 'CAUGHT';
  const progress = Math.max(4, Math.min(96, derived.progressPct));

  return (
    <div
      className={`group relative rounded-2xl border border-pink-500/60 bg-[#120718]/92 px-3.5 py-2.5 shadow-[0_0_18px_rgba(236,72,153,0.28)] ${
        standaloneWindow ? 'min-h-screen flex flex-col justify-center' : ''
      } ${standaloneWindow && isElectron ? 'drag-region' : ''}`}
    >
      {/* Top-right hover actions */}
      <div className="absolute right-2 top-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity no-drag z-20">
        <button
          type="button"
          onClick={onSwap}
          title="Swap Target & Chaser"
          className="rounded border border-zinc-700 bg-[#1a0d22] p-1 text-zinc-300 hover:border-amber-400 hover:text-amber-300"
        >
          <ArrowLeftRight className="h-3 w-3" />
        </button>
        {standaloneWindow && isElectron && (
          <button
            type="button"
            onClick={async () => {
              const next = !alwaysOnTop;
              setAlwaysOnTop(next);
              await window.electronOverlay?.setAlwaysOnTop(next);
            }}
            title="Pin on Top"
            className="rounded border border-zinc-700 bg-[#1a0d22] p-1 text-amber-300"
          >
            {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
          </button>
        )}
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Close VS Pill"
            className="rounded border border-zinc-700 bg-[#1a0d22] p-1 text-zinc-300 hover:border-red-500 hover:text-red-400"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between gap-3">
        {/* Left: Target */}
        <div className="min-w-0 max-w-[155px]">
          <div className="flex items-center gap-1.5">
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-pink-400 bg-pink-500/20 text-[10px] font-black text-pink-300">
              {targetRider?.pen || config.targetPen.replace(/^PEN\s+/i, '')}
            </span>
            <span className="truncate text-xs font-bold uppercase text-pink-300">
              {targetLabel}
            </span>
          </div>
          <div className="mt-0.5 text-[10px] font-mono-tabular text-zinc-400 pl-6">
            {derived.targetSpeedKmh.toFixed(1)} km/h
          </div>
        </div>

        {/* Center: VS + Gap Bar */}
        <div className="flex-1 flex flex-col items-center gap-1 min-w-[130px]">
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-zinc-700 bg-[#1b1024] px-2 py-0.5 text-[10px] font-black tracking-widest text-zinc-200">
              VS
            </span>
            <span
              className={`text-base font-mono-tabular font-extrabold ${
                isCaught ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {formatMmSs(config.gapSec, true)}
            </span>
          </div>

          <div className="relative h-2 w-full rounded-full bg-zinc-800/90 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${progress}%`,
                background: isCaught
                  ? '#34d399'
                  : 'linear-gradient(90deg, #f5b700 0%, #ec4899 100%)',
              }}
            />
          </div>

          <div className="flex w-full justify-between text-[9px] font-mono-tabular uppercase tracking-wider text-zinc-500">
            <span>{derived.gapStatus}</span>
            <span>
              {derived.timeToCatchSec !== null
                ? `ETA ${formatMmSs(derived.timeToCatchSec)}`
                : `${config.courseKm.toFixed(1)} KM LEFT`}
            </span>
          </div>
        </div>

        {/* Right: Chaser */}
        <div className="min-w-0 max-w-[155px] text-right">
          <div className="flex items-center justify-end gap-1.5">
            <span className="truncate text-xs font-bold uppercase text-amber-300">
              {chaserLabel}
            </span>
            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-amber-400 bg-amber-500/20 text-[10px] font-black text-amber-300">
              {chaserRider?.pen || config.chaserPen.replace(/^PEN\s+/i, '')}
            </span>
          </div>
          <div className="mt-0.5 text-[10px] font-mono-tabular text-zinc-400 pr-6">
            {config.speedKmh.toFixed(1)} km/h · {Math.round(config.powerW)}W
          </div>
        </div>
      </div>
    </div>
  );
};

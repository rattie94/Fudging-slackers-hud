import React, { useEffect, useState } from 'react';
import { Minus, Plus, Pause, Play, RotateCcw } from 'lucide-react';
import type { ChaseConfig } from '../types';
import { formatMinSec, parseTimeInputToSec } from '../utils/format';

interface ControlDockProps {
  config: ChaseConfig;
  onUpdateConfig: (patch: Partial<ChaseConfig>) => Promise<void>;
  onAction: (
    action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset',
    deltaSec?: number
  ) => Promise<void>;
}

interface NumericFieldProps {
  label: string;
  value: number;
  step?: string;
  onCommit: (val: number) => void;
  className?: string;
}

const NumericField: React.FC<NumericFieldProps> = ({
  label,
  value,
  step = 'any',
  onCommit,
  className = '',
}) => {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    if (!focused) {
      setDraft(String(Number(value.toFixed(2))));
    }
  }, [value, focused]);

  const commit = () => {
    const parsed = Number(draft);
    if (!Number.isNaN(parsed)) {
      onCommit(parsed);
    } else {
      setDraft(String(Number(value.toFixed(2))));
    }
  };

  return (
    <div className={className}>
      <label className="block text-[10px] font-medium tracking-[0.16em] uppercase text-zinc-500 mb-1.5">
        {label}
      </label>
      <input
        type="number"
        step={step}
        value={draft}
        onFocus={() => setFocused(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            (e.target as HTMLInputElement).blur();
          }
        }}
        className="w-full rounded-md border border-zinc-800 bg-[#121216] px-3 py-2 text-sm font-mono-tabular text-zinc-100 focus:border-zinc-600 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
      />
    </div>
  );
};

export const ControlDock: React.FC<ControlDockProps> = ({
  config,
  onUpdateConfig,
  onAction,
}) => {
  const [gapFocused, setGapFocused] = useState(false);
  const [gapDraft, setGapDraft] = useState(formatMinSec(config.gapSec));

  useEffect(() => {
    if (!gapFocused) {
      setGapDraft(formatMinSec(config.gapSec));
    }
  }, [config.gapSec, gapFocused]);

  const commitGap = () => {
    const parsed = parseTimeInputToSec(gapDraft);
    if (parsed !== null) {
      void onUpdateConfig({ gapSec: parsed });
    } else {
      setGapDraft(formatMinSec(config.gapSec));
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="rounded-lg border border-zinc-800/80 bg-[#0d0d11] p-4 shadow-lg space-y-4">
        {/* Top Row */}
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
          {/* GAP (M:S) with +/- nudge */}
          <div className="col-span-2">
            <label className="block text-[10px] font-medium tracking-[0.16em] uppercase text-zinc-500 mb-1.5">
              GAP (M:S)
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void onAction('nudge', -5)}
                title="Decrease gap by 5s (Down Arrow)"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-zinc-800 bg-[#15151a] text-zinc-300 hover:bg-zinc-800 hover:text-white transition"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <input
                type="text"
                value={gapDraft}
                onFocus={() => setGapFocused(true)}
                onChange={(e) => setGapDraft(e.target.value)}
                onBlur={() => {
                  setGapFocused(false);
                  commitGap();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitGap();
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                className="w-full h-9 rounded-md border border-zinc-800 bg-[#121216] px-3 text-sm font-mono-tabular text-zinc-100 focus:border-zinc-600 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              />
              <button
                type="button"
                onClick={() => void onAction('nudge', 5)}
                title="Increase gap by 5s (Up Arrow)"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-zinc-800 bg-[#15151a] text-zinc-300 hover:bg-zinc-800 hover:text-white transition"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <NumericField
            label="START DELAY"
            value={config.startDelayMin}
            onCommit={(val) => void onUpdateConfig({ startDelayMin: val })}
          />
          <NumericField
            label="CLOSING S/KM"
            value={config.closingSecPerKm}
            onCommit={(val) => void onUpdateConfig({ closingSecPerKm: val })}
          />
          <NumericField
            label="COURSE KM"
            value={config.courseKm}
            onCommit={(val) => void onUpdateConfig({ courseKm: val })}
          />
          <NumericField
            label="SPEED KM/H"
            value={config.speedKmh}
            onCommit={(val) => void onUpdateConfig({ speedKmh: val })}
          />
        </div>

        {/* Bottom Row */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <NumericField
              label="POWER W"
              value={config.powerW}
              className="w-32"
              onCommit={(val) => void onUpdateConfig({ powerW: val })}
            />
            <div className="w-36">
              <label className="block text-[10px] font-medium tracking-[0.16em] uppercase text-zinc-500 mb-1.5">
                {config.chaserPen} START
              </label>
              <input
                type="time"
                value={config.penStartTime}
                onChange={(e) => void onUpdateConfig({ penStartTime: e.target.value })}
                className="w-full h-9 rounded-md border border-zinc-800 bg-[#121216] px-3 text-sm font-mono-tabular text-zinc-200 focus:border-zinc-600 focus:outline-none [color-scheme:dark]"
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void onAction('togglePause')}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-zinc-700/80 bg-[#1b1b20] px-4 text-xs font-medium text-zinc-100 hover:bg-zinc-800 transition"
            >
              {config.paused ? (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Resume
                </>
              ) : (
                <>
                  <Pause className="h-3.5 w-3.5" />
                  Pause
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void onAction('reset')}
              title="Reset chase session"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-zinc-800 bg-[#121216] text-zinc-300 hover:bg-zinc-800 hover:text-white transition"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Keyboard shortcut legend */}
      <div className="mt-3 text-center text-[10px] font-medium tracking-[0.22em] uppercase text-zinc-600">
        ↑ ↓ NUDGE GAP &nbsp;·&nbsp; SPACE PAUSE &nbsp;·&nbsp; GEAR TO HIDE PANELS
      </div>
    </div>
  );
};

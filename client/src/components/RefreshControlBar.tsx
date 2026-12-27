import React, { useState } from 'react';
import { RefreshCw, SlidersHorizontal, AlertTriangle } from 'lucide-react';
import {
  formatIntervalLabel,
  formatRelativeAge,
  REFRESH_INTERVAL_OPTIONS,
  type RefreshDataType,
} from '../utils/refreshConfig';
import type { WindowRefreshController } from '../utils/refreshManager';

interface RefreshControlBarProps {
  controller: WindowRefreshController;
  dataType: RefreshDataType;
  compact?: boolean;
  label?: string;
}

const STATUS_STYLE: Record<string, { dot: string; text: string; pill: string; label: string }> = {
  live: {
    dot: 'bg-[#ff1f8e]',
    text: 'text-pink-200',
    pill: 'border-[#ff1f8e]/45 bg-[#ff1f8e]/15',
    label: 'LIVE',
  },
  delayed: {
    dot: 'bg-[#f97316]',
    text: 'text-orange-200',
    pill: 'border-[#f97316]/50 bg-[#f97316]/15',
    label: 'DELAYED',
  },
  stale: {
    dot: 'bg-[#f97316]',
    text: 'text-white',
    pill: 'border-[#f97316]/75 bg-[#f97316]/25',
    label: 'STALE',
  },
  manual: {
    dot: 'bg-zinc-400',
    text: 'text-zinc-300',
    pill: 'border-white/15 bg-white/5',
    label: 'MANUAL',
  },
  error: {
    dot: 'bg-[#ff1f8e]',
    text: 'text-white',
    pill: 'border-[#ff1f8e]/70 bg-[#ff1f8e]/25',
    label: 'STALE',
  },
};

export const RefreshControlBar: React.FC<RefreshControlBarProps> = ({
  controller,
  dataType,
  compact = false,
  label,
}) => {
  const [open, setOpen] = useState(false);
  const st = STATUS_STYLE[controller.status] ?? STATUS_STYLE.live;
  const intervalLabel = formatIntervalLabel(controller.config.interval, controller.config.autoRefresh);
  const relAge = formatRelativeAge(controller.lastUpdatedMs, controller.nowMs);
  const clockStr =
    controller.lastUpdatedMs !== null
      ? new Date(controller.lastUpdatedMs).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      : '--:--:--';

  return (
    <div className="relative inline-flex items-center gap-1 select-none" data-no-drag>
      <span
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 border text-[9px] font-bold tracking-wider ${st.pill} ${st.text}`}
        title={
          controller.lastError
            ? `Last refresh failed (${controller.lastError}). Preserving valid cached data.`
            : `Status: ${st.label} · Updated ${clockStr}`
        }
      >
        <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
        {label ? `${label} ` : ''}
        {st.label}
      </span>

      {!compact && (
        <span className="text-[9px] tabular-nums text-zinc-400" title={`Last updated at ${clockStr}`}>
          {relAge}
        </span>
      )}

      {controller.lastError && (
        <span
          className="inline-flex items-center text-amber-300"
          title={`Refresh error: ${controller.lastError} (existing data preserved)`}
        >
          <AlertTriangle className="h-3 w-3" />
        </span>
      )}

      <button
        type="button"
        onClick={() => void controller.refreshNow()}
        className="inline-flex items-center justify-center rounded border border-white/10 bg-white/[0.04] px-1 py-0.5 text-[9px] text-zinc-300 hover:bg-white/10 hover:text-white transition-colors"
        title="Refresh now"
      >
        <RefreshCw className={`h-2.5 w-2.5 ${controller.isRefreshing ? 'animate-spin text-pink-300' : ''}`} />
      </button>

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-medium transition-colors ${
          open
            ? 'border-pink-400/50 bg-pink-500/20 text-pink-200'
            : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/10 hover:text-white'
        }`}
        title={`Refresh settings (${intervalLabel}${controller.config.useGlobalDefault ? ' · Global' : ' · Custom'})`}
      >
        <SlidersHorizontal className="h-2.5 w-2.5" />
        <span>{intervalLabel}</span>
      </button>

      {open && (
        <div
          className="absolute right-0 top-full mt-1 z-50 w-56 rounded-lg border border-white/15 bg-[#121520]/95 p-2.5 text-[10px] text-zinc-200 shadow-2xl backdrop-blur-md"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-1.5 mb-2">
            <span className="font-semibold text-white">Auto-Refresh</span>
            <button
              type="button"
              onClick={() => controller.setAutoRefresh(!controller.config.autoRefresh)}
              className={`rounded px-1.5 py-0.5 text-[9px] font-bold border ${
                controller.config.autoRefresh
                  ? 'border-[#ff1f8e]/50 bg-[#ff1f8e]/20 text-pink-200'
                  : 'border-zinc-500/40 bg-zinc-700/40 text-zinc-300'
              }`}
            >
              {controller.config.autoRefresh ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="mb-2">
            <div className="text-[9px] uppercase tracking-wider text-zinc-400 mb-1">Interval</div>
            <div className="grid grid-cols-2 gap-1">
              {REFRESH_INTERVAL_OPTIONS[dataType].map((opt) => {
                const active = controller.config.interval === opt.value && (controller.config.autoRefresh || opt.value === 'manual');
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => controller.setIntervalOption(opt.value)}
                    className={`rounded px-1.5 py-1 text-left text-[9px] border transition-colors ${
                      active
                        ? 'border-pink-400/50 bg-pink-500/20 text-pink-200 font-semibold'
                        : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/10'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-white/10 pt-1.5 text-[9px]">
            <label className="inline-flex items-center gap-1.5 text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={controller.config.useGlobalDefault}
                onChange={(e) => controller.setUseGlobalDefault(e.target.checked)}
                className="accent-pink-500"
              />
              Use global default
            </label>
            <button
              type="button"
              onClick={() => controller.applyToGlobalDefault()}
              className="text-pink-300 hover:text-pink-200 underline"
              title="Save current interval as the global default for this data type"
            >
              Set global
            </button>
          </div>

          <div className="mt-1.5 flex items-center justify-between text-[9px] text-zinc-400 border-t border-white/10 pt-1">
            <span>Updated: {clockStr}</span>
            <span>{relAge}</span>
          </div>
          {controller.lastError && (
            <div className="mt-1 rounded bg-rose-500/15 px-1.5 py-1 text-[9px] text-rose-200 border border-rose-400/25">
              Failed: {controller.lastError} (data kept)
            </div>
          )}
        </div>
      )}
    </div>
  );
};

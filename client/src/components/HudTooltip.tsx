import React, { useLayoutEffect, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

export interface GuideStep {
  title: string;
  actionLabel?: string;
  detail: string;
  onAction?: () => void;
}

/**
 * Wraps any button or control with a crisp floating hover tooltip clamped inside the window bounds.
 */
export const HudTooltip: React.FC<{
  tip: string;
  children: React.ReactNode;
  position?: 'top' | 'bottom';
}> = ({ tip, children, position = 'top' }) => {
  const [open, setOpen] = useState(false);
  const [offsetX, setOffsetX] = useState(0);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    if (!open || !wrapRef.current || !tipRef.current) {
      setOffsetX(0);
      return;
    }
    const wrapRect = wrapRef.current.getBoundingClientRect();
    const tipRect = tipRef.current.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth || 400;
    const pad = 8;
    const idealLeft = wrapRect.left + wrapRect.width / 2 - tipRect.width / 2;
    const idealRight = idealLeft + tipRect.width;
    let shift = 0;
    if (idealRight > vw - pad) {
      shift = vw - pad - idealRight;
    } else if (idealLeft + shift < pad) {
      shift = pad - idealLeft;
    }
    setOffsetX(Math.round(shift));
  }, [open, tip]);

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      {children}
      {open && tip && (
        <span
          ref={tipRef}
          role="tooltip"
          style={{ transform: `translateX(calc(-50% + ${offsetX}px))` }}
          className={`pointer-events-none absolute left-1/2 z-[80] w-56 max-w-[calc(100vw-16px)] rounded-lg border border-amber-400/75 bg-[#160822]/98 px-2.5 py-1.5 text-[10.5px] font-medium leading-snug text-zinc-100 shadow-[0_6px_24px_rgba(0,0,0,0.85)] whitespace-normal break-words text-center ${
            position === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'
          }`}
        >
          {tip}
        </span>
      )}
    </span>
  );
};

/**
 * Interactive "? Guide" button that opens clickable step-by-step instructions for a window.
 */
export const HudInstructionsButton: React.FC<{
  title: string;
  summary: string;
  steps: GuideStep[];
}> = ({ title, summary, steps }) => {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number>(0);

  return (
    <>
      <HudTooltip tip={`Click for interactive step-by-step instructions for ${title}`} position="bottom">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={`cursor-pointer inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-black uppercase tracking-wider transition no-drag ${
            open
              ? 'border-amber-400 bg-amber-500/25 text-amber-200'
              : 'border-pink-500/45 bg-black/45 text-pink-200 hover:border-amber-400 hover:text-amber-200'
          }`}
        >
          <HelpCircle className="h-3 w-3" />
          <span>Guide</span>
        </button>
      </HudTooltip>

      {open && (
        <div
          data-hud-settings="1"
          className="fixed inset-x-2 top-11 z-[90] max-h-[calc(100vh-52px)] overflow-y-auto rounded-xl border border-amber-400/60 bg-[#120618]/98 p-3 text-xs text-zinc-100 shadow-2xl space-y-2.5 no-drag"
        >
          <div className="flex items-center justify-between gap-2 border-b border-pink-500/30 pb-1.5">
            <div className="min-w-0">
              <div className="text-[11px] font-black uppercase tracking-wider text-amber-300 break-words">
                {title} — Clickable How-To Guide
              </div>
              <div className="text-[10.5px] text-zinc-300 break-words">{summary}</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="cursor-pointer shrink-0 rounded border border-zinc-700 bg-black/50 p-1 text-zinc-300 hover:border-red-400 hover:text-red-300"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {steps.map((st, idx) => {
              const selected = idx === activeIdx;
              return (
                <button
                  key={st.title}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition ${
                    selected
                      ? 'border-amber-400 bg-amber-500/20 text-white'
                      : 'border-white/10 bg-black/40 text-zinc-300 hover:border-pink-400/60'
                  }`}
                >
                  <div className="text-[10.5px] font-black text-amber-300 break-words">
                    {idx + 1}. {st.title}
                  </div>
                </button>
              );
            })}
          </div>

          {steps[activeIdx] && (
            <div className="rounded-lg border border-pink-500/35 bg-black/55 p-2.5 space-y-2">
              <div className="text-[11px] leading-relaxed text-zinc-100 break-words">
                {steps[activeIdx].detail}
              </div>
              {steps[activeIdx].onAction && (
                <button
                  type="button"
                  onClick={() => {
                    steps[activeIdx].onAction?.();
                    setOpen(false);
                  }}
                  className="cursor-pointer rounded-lg bg-amber-400 px-3 py-1 text-[11px] font-black text-zinc-950 hover:bg-amber-300 transition"
                >
                  {steps[activeIdx].actionLabel || 'Try It Now'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
};
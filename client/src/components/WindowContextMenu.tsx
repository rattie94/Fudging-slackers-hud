import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pin, PinOff, RefreshCw, Settings, X } from 'lucide-react';
import type { RefreshDataType } from '../utils/refreshConfig';
import type { WindowRefreshController } from '../utils/refreshManager';
import { RefreshControlBar } from './RefreshControlBar';
import type { HudFontSize } from '../utils/panelTheme';

export function useWindowDrag(enabled = true, dragRegionOnly = false) {
  useEffect(() => {
    if (!enabled) return;
    const api = (window as unknown as {
      electronOverlay?: {
        getSelfBounds?: () => Promise<{ x: number; y: number; width: number; height: number } | null>;
        setSelfBounds?: (bounds: { x: number; y: number; width: number; height: number }, options?: { snap?: boolean }) => Promise<void>;
        getLockPositions?: () => Promise<boolean>;
      };
    }).electronOverlay;
    if (!api?.getSelfBounds || !api?.setSelfBounds) return;

    let pointerDown = false;
    let dragging = false;
    let requestId = 0;
    let startMouseX = 0;
    let startMouseY = 0;
    let startBounds: { x: number; y: number; width: number; height: number } | null = null;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          'button, input, select, textarea, label, a, option, summary, [role="button"], [role="tab"], [role="menuitem"], [role="option"], [role="slider"], [contenteditable="true"], [data-resize-grip="1"], [data-hud-settings="1"], .no-drag'
        )
      ) {
        return;
      }
      // Do not initiate window drag when clicking native scrollbars on scrollable regions
      if (
        target &&
        ((target.scrollHeight > target.clientHeight && e.offsetX > target.clientWidth) ||
          (target.scrollWidth > target.clientWidth && e.offsetY > target.clientHeight))
      ) {
        return;
      }
      if (dragRegionOnly && !target?.closest('.drag-region')) return;

      pointerDown = true;
      startMouseX = e.screenX;
      startMouseY = e.screenY;
      const currentRequestId = ++requestId;
      void (async () => {
        if (await api.getLockPositions?.()) {
          if (currentRequestId === requestId) pointerDown = false;
          return;
        }
        const bounds = await api.getSelfBounds!();
        if (!pointerDown || currentRequestId !== requestId || !bounds) return;
        startBounds = bounds;
        dragging = true;
      })();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!dragging || !startBounds) return;
      const totalDx = e.screenX - startMouseX;
      const totalDy = e.screenY - startMouseY;
      if (Math.abs(totalDx) + Math.abs(totalDy) < 4) return;
      void api.setSelfBounds!(
        {
          x: Math.round(startBounds.x + totalDx),
          y: Math.round(startBounds.y + totalDy),
          width: startBounds.width,
          height: startBounds.height,
        },
        { snap: !e.altKey && !e.shiftKey }
      );
    };

    const onMouseUp = () => {
      requestId += 1;
      pointerDown = false;
      dragging = false;
      startBounds = null;
    };

    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('mouseup', onMouseUp, true);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('mouseup', onMouseUp, true);
    };
  }, [enabled, dragRegionOnly]);
}

export function useRightClickBar(keepOpen = false) {
  const [barOpen, setBarOpen] = useState(false);
  const lastActivityRef = useRef<number>(Date.now());
  const lastRightClickRef = useRef<number>(0);

  useWindowDrag();

  const triggerRightClickToggle = useCallback(() => {
    const now = Date.now();
    if (now - lastRightClickRef.current < 350) return;
    lastRightClickRef.current = now;
    lastActivityRef.current = now;
    if (keepOpen) {
      setBarOpen(true);
      return;
    }
    setBarOpen((v) => !v);
  }, [keepOpen]);

  useEffect(() => {
    if (keepOpen) {
      setBarOpen(true);
      lastActivityRef.current = Date.now();
    }
  }, [keepOpen]);

  useEffect(() => {
    const onNativeRightClick = () => triggerRightClickToggle();
    const onRightMouseDown = (e: MouseEvent) => {
      if (e.button === 2) {
        e.preventDefault();
        triggerRightClickToggle();
      }
    };
    const onContextPrevent = (e: MouseEvent) => e.preventDefault();
    window.addEventListener('fs-toggle-topbar', onNativeRightClick);
    window.addEventListener('mousedown', onRightMouseDown, true);
    window.addEventListener('contextmenu', onContextPrevent, true);
    return () => {
      window.removeEventListener('fs-toggle-topbar', onNativeRightClick);
      window.removeEventListener('mousedown', onRightMouseDown, true);
      window.removeEventListener('contextmenu', onContextPrevent, true);
    };
  }, [triggerRightClickToggle]);

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const onWindowClick = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  return { barOpen, setBarOpen, onContextMenu, onWindowClick };
}
export const HudInfoTopBar: React.FC<{
  title: string;
  info?: string;
  visible: boolean;
  borderColor?: string;
}> = ({ title, info, visible, borderColor = '#ff1f8e' }) => {
  if (!visible) return null;
  return (
    <div
      style={{ borderColor: `${borderColor}33` }}
      className="flex shrink-0 items-center justify-between gap-2 border-b bg-black/45 px-2.5 py-1 text-[10px] select-none"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ff1f8e]" />
        <span className="truncate font-extrabold uppercase tracking-wider text-[#f97316]">
          {title}
        </span>
      </div>
      {info && (
        <span className="shrink-0 font-mono-tabular text-[9.5px] font-semibold text-zinc-300">
          {info}
        </span>
      )}
    </div>
  );
};

export interface HudWindowToolbarProps {
  title: string;
  subtitle?: string;
  visible: boolean;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
  onClose?: () => void;
  standaloneWindow?: boolean;
  floating?: boolean;
  borderColor?: string;
  accentColor?: string;
  refreshController?: WindowRefreshController;
  refreshDataType?: RefreshDataType;
}

/**
 * Clean, consistent auto-hiding Top Tool Bar across ALL HUD windows.
 * Shows ONLY: [FS Title]  ......  [Settings] [Refresh] [Close]
 * Every window option, pin toggle, and color/transparency setting opens inside [Settings].
 */
export const HudWindowToolbar: React.FC<HudWindowToolbarProps> = ({
  title,
  subtitle,
  visible,
  settingsOpen,
  onToggleSettings,
  onRefresh,
  refreshing = false,
  onClose,
  standaloneWindow = false,
  floating = false,
  borderColor = '#ff1f8e',
  accentColor = '#f97316',
  refreshController,
  refreshDataType = 'telemetry',
}) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    let active = true;
    void window.electronOverlay?.getAlwaysOnTop?.().then((val) => {
      if (active && typeof val === 'boolean') setAlwaysOnTop(val);
    });
    const offPin = window.electronOverlay?.onAlwaysOnTopChanged?.((val) => {
      setAlwaysOnTop(val);
    });
    return () => {
      active = false;
      offPin?.();
    };
  }, [standaloneWindow, isElectron]);

  const handleTogglePin = async () => {
    if (!window.electronOverlay?.setAlwaysOnTop) return;
    const next = await window.electronOverlay.setAlwaysOnTop(!alwaysOnTop);
    setAlwaysOnTop(Boolean(next));
  };

  if (!visible) return null;

  return (
    <div
      data-hud-toolbar="1"
      style={{
        backgroundColor: 'rgba(14, 16, 21, 0.95)',
        borderColor: `${borderColor}40`,
      }}
      className={`${
        floating
          ? 'absolute top-0 left-0 right-0 z-40'
          : 'relative z-30 shrink-0'
      } flex items-center justify-between gap-2 border-b px-3 py-1.5 backdrop-blur-md transition-colors`}
    >
      <div
        className={`flex items-center gap-1.5 min-w-0 flex-1 pr-2 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        <img
          src="/fs-logo.png"
          alt="FS"
          className="h-3.5 w-3.5 object-contain shrink-0 opacity-90"
          draggable={false}
        />
        <span
          style={{ color: accentColor }}
          className="text-[10px] font-bold tracking-[0.1em] uppercase truncate"
        >
          {title}
        </span>
        {subtitle && (
          <span className="text-[10px] font-mono-tabular font-medium text-zinc-400 truncate">
            · {subtitle}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1 no-drag shrink-0">
        {standaloneWindow && isElectron && (
          <button
            type="button"
            onClick={() => void handleTogglePin()}
            title={alwaysOnTop ? 'Always on Top: ON (Click to Unpin)' : 'Always on Top: OFF (Click to Pin)'}
            className={`cursor-pointer rounded-md border p-1 transition ${
              alwaysOnTop
                ? 'border-orange-500/50 bg-orange-500/15 text-orange-300 hover:bg-orange-500/25'
                : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/20 hover:text-zinc-200'
            }`}
          >
            {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
          </button>
        )}

        <button
          type="button"
          onClick={onToggleSettings}
          title="Window Settings & Appearance"
          className={`cursor-pointer inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide transition ${
            settingsOpen
              ? 'border-pink-500/55 bg-pink-500/15 text-pink-200'
              : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-pink-500/35 hover:bg-white/[0.08] hover:text-white'
          }`}
        >
          <Settings className="h-3 w-3" />
          <span>Settings</span>
        </button>

        {refreshController && (
          <RefreshControlBar controller={refreshController} dataType={refreshDataType} compact />
        )}

        {onRefresh && !refreshController && (
          <button
            type="button"
            onClick={() => void onRefresh()}
            title="Refresh Live Data"
            className="cursor-pointer rounded-md border border-white/10 bg-white/[0.04] p-1 text-emerald-300 hover:border-emerald-400/40 hover:bg-emerald-500/10 transition"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Close Window"
            className="cursor-pointer rounded-md border border-white/10 bg-white/[0.04] p-1 text-zinc-400 hover:border-red-400/40 hover:bg-red-500/10 hover:text-red-300 transition"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
};

type ResizeEdge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * Full 8-direction (all 4 edges + all 4 corners) drag-to-resize overlay handles.
 * Keeps transparent frameless windows smoothly resizable on Windows 11 WITHOUT enabling
 * native WS_THICKFRAME (which causes DWM white titlebar artifacts).
 */
export const CornerResizeGrip: React.FC<{
  standaloneWindow?: boolean;
  visible?: boolean;
  minWidth?: number;
  minHeight?: number;
}> = ({ standaloneWindow = false, visible = false, minWidth = 190, minHeight = 68 }) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  if (!standaloneWindow || !isElectron) return null;

  const startResize = (edge: ResizeEdge) => async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (await window.electronOverlay?.getLockPositions?.()) return;
    const startMouseX = e.screenX;
    const startMouseY = e.screenY;
    const init = (await window.electronOverlay?.getSelfBounds?.()) ?? {
      x: window.screenX,
      y: window.screenY,
      width: window.outerWidth,
      height: window.outerHeight,
    };

    let rafId = 0;
    let pending: { x: number; y: number; width: number; height: number } | null = null;

    const flush = () => {
      rafId = 0;
      if (!pending) return;
      const b = pending;
      pending = null;
      if (window.electronOverlay?.setSelfBounds) {
        void window.electronOverlay.setSelfBounds(b);
      } else {
        void window.electronOverlay?.resizeSelf(b.width, b.height);
      }
    };

    const onMove = (ev: MouseEvent) => {
      const dx = ev.screenX - startMouseX;
      const dy = ev.screenY - startMouseY;
      let { x, y, width, height } = init;

      if (edge.includes('e')) {
        width = Math.max(minWidth, init.width + dx);
      }
      if (edge.includes('s')) {
        height = Math.max(minHeight, init.height + dy);
      }
      if (edge.includes('w')) {
        const nextW = Math.max(minWidth, init.width - dx);
        x = init.x + (init.width - nextW);
        width = nextW;
      }
      if (edge.includes('n')) {
        const nextH = Math.max(minHeight, init.height - dy);
        y = init.y + (init.height - nextH);
        height = nextH;
      }

      pending = { x, y, width, height };
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };

    const onUp = () => {
      document.body.classList.remove('fs-resizing');
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        flush();
      }
    };

    document.body.classList.add('fs-resizing');
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  return (
    <>
      <div
        data-resize-grip="1"
        onMouseDown={startResize('n')}
        className="no-drag fixed top-0 left-2 right-2 h-[5px] z-[90] cursor-ns-resize"
      />
      <div
        data-resize-grip="1"
        onMouseDown={startResize('s')}
        className="no-drag fixed bottom-0 left-2 right-2 h-[6px] z-[90] cursor-ns-resize"
      />
      <div
        data-resize-grip="1"
        onMouseDown={startResize('w')}
        className="no-drag fixed top-2 bottom-2 left-0 w-[6px] z-[90] cursor-ew-resize"
      />
      <div
        data-resize-grip="1"
        onMouseDown={startResize('e')}
        className="no-drag fixed top-2 bottom-2 right-0 w-[6px] z-[90] cursor-ew-resize"
      />

      <div
        data-resize-grip="1"
        onMouseDown={startResize('nw')}
        className="no-drag fixed top-0 left-0 h-3 w-3 z-[95] cursor-nwse-resize"
      />
      <div
        data-resize-grip="1"
        onMouseDown={startResize('ne')}
        className="no-drag fixed top-0 right-0 h-3 w-3 z-[95] cursor-nesw-resize"
      />
      <div
        data-resize-grip="1"
        onMouseDown={startResize('sw')}
        className="no-drag fixed bottom-0 left-0 h-3 w-3 z-[95] cursor-nesw-resize"
      />
      <div
        data-resize-grip="1"
        onMouseDown={startResize('se')}
        title="Drag any edge or corner to resize window"
        className={`no-drag fixed bottom-0 right-0 h-4 w-4 z-[95] cursor-nwse-resize flex items-end justify-end p-0.5 transition-opacity ${
          visible ? 'opacity-100' : 'opacity-0 hover:opacity-100'
        }`}
      >
        <svg viewBox="0 0 12 12" className="h-3 w-3 text-pink-400 drop-shadow">
          <path
            d="M10 2 L2 10 M10 6 L6 10 M10 9.5 L9.5 10"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </div>
    </>
  );
};

export const FontSizeOverrideSelect: React.FC<{
  value: HudFontSize | 'inherit' | undefined;
  onChange: (next: HudFontSize | 'inherit') => void;
  labelClassName?: string;
}> = ({ value, onChange, labelClassName = 'uppercase tracking-wider text-zinc-300 font-bold text-[10px]' }) => (
  <label className="inline-flex items-center gap-1.5">
    <span className={labelClassName}>Font Size:</span>
    <select
      aria-label="Window Font Size"
      data-testid="panel-font-size-select"
      value={value ?? 'inherit'}
      onChange={(e) => onChange(e.target.value as HudFontSize | 'inherit')}
      className="rounded border border-white/15 bg-black/50 px-1.5 py-0.5 text-[10px] font-semibold text-white cursor-pointer"
    >
      <option value="inherit">Global Default</option>
      <option value="small">Small</option>
      <option value="normal">Normal</option>
      <option value="large">Large</option>
      <option value="xlarge">Extra Large</option>
    </select>
  </label>
);

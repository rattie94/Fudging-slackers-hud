import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Settings, X } from 'lucide-react';

/**
 * Unified auto-hiding Top Tool Bar controller for every HUD window:
 * - Auto-hidden by default for a clean overlay while riding.
 * - Click (or right-click) ANYWHERE inside the window to show the Top Tool Bar.
 * - Automatically hides after 6.5s of inactivity whenever Settings is closed,
 *   or press Esc / click empty background space to hide immediately.
 */
export function useRightClickBar(keepOpen = false) {
  const [barOpen, setBarOpen] = useState(false);
  const lastActivityRef = useRef<number>(Date.now());
  const lastRightClickRef = useRef<number>(0);

  const triggerRightClickToggle = useCallback(() => {
    const now = Date.now();
    if (now - lastRightClickRef.current < 250) return;
    lastRightClickRef.current = now;
    lastActivityRef.current = now;
    setBarOpen((o) => (keepOpen ? true : !o));
  }, [keepOpen]);

  useEffect(() => {
    if (keepOpen) {
      setBarOpen(true);
      lastActivityRef.current = Date.now();
    }
  }, [keepOpen]);

  useEffect(() => {
    if (!barOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !keepOpen) setBarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [barOpen, keepOpen]);

  useEffect(() => {
    if (!barOpen || keepOpen) return;
    const id = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= 6500) {
        setBarOpen(false);
      }
    }, 800);
    return () => window.clearInterval(id);
  }, [barOpen, keepOpen]);

  useEffect(() => {
    const onGlobalContext = (e: MouseEvent) => {
      e.preventDefault();
      lastActivityRef.current = Date.now();
      setBarOpen((o) => (keepOpen ? true : !o));
    };
    const onNativeRightClick = () => {
      lastActivityRef.current = Date.now();
      setBarOpen((o) => (keepOpen ? true : !o));
    };
    const onGlobalPointer = (e: PointerEvent) => { if (e.button === 2) triggerRightClickToggle(); };
    window.addEventListener('pointerdown', onGlobalPointer, true);
    window.addEventListener('contextmenu', onGlobalContext, true);
    window.addEventListener('fs-toggle-topbar', onNativeRightClick);
    return () => {
      window.removeEventListener('pointerdown', onGlobalPointer, true);
      window.removeEventListener('contextmenu', onGlobalContext, true);
      window.removeEventListener('fs-toggle-topbar', onNativeRightClick);
    };
  }, [keepOpen]);

  useEffect(() => {
    const onGlobalContext = (e: MouseEvent) => {
      e.preventDefault();
      triggerRightClickToggle();
    };
    const onNativeRightClick = () => {
      triggerRightClickToggle();
    };
    const onGlobalPointer = (e: PointerEvent) => { if (e.button === 2) triggerRightClickToggle(); };
    window.addEventListener('pointerdown', onGlobalPointer, true);
    window.addEventListener('contextmenu', onGlobalContext, true);
    window.addEventListener('fs-toggle-topbar', onNativeRightClick);
    return () => {
      window.removeEventListener('pointerdown', onGlobalPointer, true);
      window.removeEventListener('contextmenu', onGlobalContext, true);
      window.removeEventListener('fs-toggle-topbar', onNativeRightClick);
    };
  }, [triggerRightClickToggle]);

  useEffect(() => {
    const api = (window as unknown as {
      electronOverlay?: {
        getSelfBounds?: () => Promise<{ x: number; y: number; width: number; height: number } | null>;
        setSelfBounds?: (b: { x: number; y: number; width: number; height: number }) => Promise<void>;
      };
    }).electronOverlay;
    if (!api?.getSelfBounds || !api?.setSelfBounds) return;
    let dragging = false;
    let moved = false;
    let startMouseX = 0;
    let startMouseY = 0;
    let startBounds: { x: number; y: number; width: number; height: number } | null = null;

    const onMouseDown = async (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, select, textarea, label, a, [role="button"], [data-resize-grip="1"], [data-hud-settings="1"], .no-drag')) {
        return;
      }
      dragging = true;
      moved = false;
      startMouseX = e.screenX;
      startMouseY = e.screenY;
      startBounds = await api.getSelfBounds!();
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!dragging || !startBounds) return;
      const totalDx = e.screenX - startMouseX;
      const totalDy = e.screenY - startMouseY;
      if (!moved && Math.abs(totalDx) + Math.abs(totalDy) < 4) return;
      moved = true;
      void api.setSelfBounds!({
        x: Math.round(startBounds.x + totalDx),
        y: Math.round(startBounds.y + totalDy),
        width: startBounds.width,
        height: startBounds.height,
      });
    };

    const onMouseUp = () => {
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
  }, []);

  const onContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    triggerRightClickToggle();
  }, [triggerRightClickToggle]);

  const onWindowClick = useCallback(
    (e: React.MouseEvent) => {
      lastActivityRef.current = Date.now();
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-resize-grip="1"]')) return;
      if (!barOpen) {
        setBarOpen(true);
        return;
      }
      if (keepOpen) return;
      if (target?.closest('[data-hud-toolbar="1"]') || target?.closest('[data-hud-settings="1"]')) {
        return;
      }
      const isInteractive = Boolean(
        target?.closest('button, input, select, textarea, label, a, [role="button"]')
      );
      if (!isInteractive) {
        setBarOpen(false);
      }
    },
    [barOpen, keepOpen]
  );

  return {
    barOpen,
    setBarOpen,
    onContextMenu,
    onWindowClick,
  };
}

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
  accentColor = '#f5b700',
}) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  if (!visible) return null;

  return (
    <div
      data-hud-toolbar="1"
      style={{
        backgroundColor: 'rgba(18, 6, 26, 0.94)',
        borderColor: `${borderColor}55`,
      }}
      className={`${
        floating
          ? 'absolute top-0 left-0 right-0 z-40'
          : 'relative z-30 shrink-0'
      } flex items-center justify-between gap-2 border-b px-2.5 py-1.5 backdrop-blur-md`}
    >
      <div
        className={`flex items-center gap-1.5 min-w-0 flex-1 pr-2 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        <img
          src="/fs-logo.png"
          alt="FS"
          className="h-3.5 w-3.5 object-contain shrink-0"
          draggable={false}
        />
        <span
          style={{ color: accentColor }}
          className="text-[11px] font-black tracking-wider uppercase truncate"
        >
          {title}
        </span>
        {subtitle && (
          <span className="text-[10px] font-mono-tabular font-semibold text-pink-200/80 truncate">
            Â· {subtitle}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1 no-drag shrink-0">
        <button
          type="button"
          onClick={onToggleSettings}
          title="Window Settings & Appearance"
          className={`cursor-pointer inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide transition ${
            settingsOpen
              ? 'border-amber-400 bg-amber-500/25 text-amber-200 shadow-[0_0_10px_rgba(245,183,0,0.3)]'
              : 'border-pink-500/45 bg-[#1b0924] text-zinc-100 hover:border-amber-400 hover:text-amber-200'
          }`}
        >
          <Settings className="h-3 w-3" />
          <span>Settings</span>
        </button>

        {onRefresh && (
          <button
            type="button"
            onClick={() => void onRefresh()}
            title="Refresh Live Data"
            className="cursor-pointer rounded-md border border-pink-500/40 bg-[#1b0924] p-1 text-emerald-300 hover:border-emerald-400 transition"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            title="Close Window"
            className="cursor-pointer rounded-md border border-pink-500/40 bg-[#1b0924] p-1 text-zinc-300 hover:border-red-400 hover:text-red-400 transition"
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
}> = ({ standaloneWindow = false, visible = false }) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  if (!standaloneWindow || !isElectron) return null;

  const startResize = (edge: ResizeEdge) => async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startMouseX = e.screenX;
    const startMouseY = e.screenY;
    const init = (await window.electronOverlay?.getSelfBounds?.()) ?? {
      x: window.screenX,
      y: window.screenY,
      width: window.outerWidth,
      height: window.outerHeight,
    };

    const minW = 190;
    const minH = 68;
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
        width = Math.max(minW, init.width + dx);
      }
      if (edge.includes('s')) {
        height = Math.max(minH, init.height + dy);
      }
      if (edge.includes('w')) {
        const nextW = Math.max(minW, init.width - dx);
        x = init.x + (init.width - nextW);
        width = nextW;
      }
      if (edge.includes('n')) {
        const nextH = Math.max(minH, init.height - dy);
        y = init.y + (init.height - nextH);
        height = nextH;
      }

      pending = { x, y, width, height };
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        flush();
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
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

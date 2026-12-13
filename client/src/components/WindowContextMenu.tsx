import React, { useEffect, useState } from 'react';

/**
 * Right-click anywhere on a HUD window to toggle its own floating top bar ON/OFF
 * (no separate popup menu, no duplicated settings). Press Esc to dismiss.
 */
export function useRightClickBar() {
  const [barOpen, setBarOpen] = useState(false);

  useEffect(() => {
    if (!barOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [barOpen]);

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setBarOpen((o) => !o);
  };

  return {
    barOpen,
    setBarOpen,
    onContextMenu,
  };
}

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
      {/* 4 Edge drag strips (6px transparent hit zones along all edges) */}
      <div
        onMouseDown={startResize('n')}
        className="no-drag fixed top-0 left-2 right-2 h-[5px] z-[90] cursor-ns-resize"
      />
      <div
        onMouseDown={startResize('s')}
        className="no-drag fixed bottom-0 left-2 right-2 h-[6px] z-[90] cursor-ns-resize"
      />
      <div
        onMouseDown={startResize('w')}
        className="no-drag fixed top-2 bottom-2 left-0 w-[6px] z-[90] cursor-ew-resize"
      />
      <div
        onMouseDown={startResize('e')}
        className="no-drag fixed top-2 bottom-2 right-0 w-[6px] z-[90] cursor-ew-resize"
      />

      {/* 4 Corner drag zones */}
      <div
        onMouseDown={startResize('nw')}
        className="no-drag fixed top-0 left-0 h-3 w-3 z-[95] cursor-nwse-resize"
      />
      <div
        onMouseDown={startResize('ne')}
        className="no-drag fixed top-0 right-0 h-3 w-3 z-[95] cursor-nesw-resize"
      />
      <div
        onMouseDown={startResize('sw')}
        className="no-drag fixed bottom-0 left-0 h-3 w-3 z-[95] cursor-nesw-resize"
      />
      <div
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

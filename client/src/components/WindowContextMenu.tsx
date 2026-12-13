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

/**
 * Bottom-right resize grip shown while the window's floating top bar is open
 * (right-click any HUD window to reveal its bar + resize handle).
 */
export const CornerResizeGrip: React.FC<{
  standaloneWindow?: boolean;
  visible?: boolean;
}> = ({ standaloneWindow = false, visible = false }) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  if (!standaloneWindow || !isElectron || !visible) return null;

  const onMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.screenX;
    const startY = e.screenY;
    const startW = window.outerWidth;
    const startH = window.outerHeight;

    const onMove = (ev: MouseEvent) => {
      const nextW = Math.max(200, Math.min(1800, startW + (ev.screenX - startX)));
      const nextH = Math.max(76, Math.min(920, startH + (ev.screenY - startY)));
      void window.electronOverlay?.resizeSelf(nextW, nextH);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div
      onMouseDown={onMouseDown}
      title="Drag to resize window"
      className="no-drag pointer-events-auto fixed bottom-0.5 right-0.5 z-50 h-4 w-4 cursor-nwse-resize flex items-end justify-end p-0.5"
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
  );
};

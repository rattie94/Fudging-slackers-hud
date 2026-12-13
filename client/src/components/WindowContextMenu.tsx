import React, { useEffect, useState } from 'react';
import {
  Palette,
  Pin,
  PinOff,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Tv,
  X,
} from 'lucide-react';

export interface WindowContextMenuItem {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
}

interface WindowContextMenuProps {
  menu: { x: number; y: number } | null;
  title: string;
  panelId?: string;
  styleOpen?: boolean;
  onToggleStyle?: () => void;
  settingsOpen?: boolean;
  onToggleSettings?: () => void;
  extraItems?: WindowContextMenuItem[];
  onRefresh?: () => Promise<void> | void;
  alwaysOnTop?: boolean;
  onToggleAlwaysOnTop?: () => void;
  onCloseWindow?: () => void;
  onDismiss: () => void;
}

export function useWindowContextMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(window.innerWidth - 210, Math.max(6, e.clientX));
    const y = Math.min(window.innerHeight - 240, Math.max(6, e.clientY));
    setMenu({ x, y });
  };

  const dismiss = () => setMenu(null);
  return { menu, onContextMenu, dismiss };
}

export const WindowContextMenu: React.FC<WindowContextMenuProps> = ({
  menu,
  title,
  panelId,
  styleOpen,
  onToggleStyle,
  settingsOpen,
  onToggleSettings,
  extraItems,
  onRefresh,
  alwaysOnTop,
  onToggleAlwaysOnTop,
  onCloseWindow,
  onDismiss,
}) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  useEffect(() => {
    if (!menu) return;
    const close = () => onDismiss();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, onDismiss]);

  if (!menu) return null;

  const copyObsUrl = async () => {
    if (!panelId) return;
    const url = `${window.location.origin}/?panel=${panelId}&obs=1`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // ignore
    }
    onDismiss();
  };

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: menu.x, top: menu.y }}
      className="no-drag fixed z-[9999] w-52 rounded-xl border border-pink-500/60 bg-[#14061b]/98 p-1.5 text-xs text-zinc-100 shadow-[0_12px_36px_rgba(0,0,0,0.85),0_0_20px_rgba(255,31,142,0.35)] backdrop-blur-md"
    >
      <div className="flex items-center gap-1.5 border-b border-pink-500/25 px-2 py-1 mb-1">
        <img src="/fs-logo.png" alt="FS" className="h-3.5 w-3.5 object-contain" />
        <span className="text-[10px] font-black uppercase tracking-wider text-amber-300 truncate">
          {title}
        </span>
      </div>

      {onToggleStyle && (
        <button
          type="button"
          onClick={() => {
            onToggleStyle();
            onDismiss();
          }}
          className={`cursor-pointer flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-semibold transition ${
            styleOpen
              ? 'bg-pink-500/25 text-pink-200'
              : 'hover:bg-pink-500/20 text-zinc-100'
          }`}
        >
          <Palette className="h-3.5 w-3.5 text-pink-400 shrink-0" />
          <span>{styleOpen ? 'Hide Palette & Colors' : 'Colors & Palette Bar'}</span>
        </button>
      )}

      {onToggleSettings && (
        <button
          type="button"
          onClick={() => {
            onToggleSettings();
            onDismiss();
          }}
          className={`cursor-pointer flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-semibold transition ${
            settingsOpen
              ? 'bg-amber-500/25 text-amber-200'
              : 'hover:bg-pink-500/20 text-zinc-100'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-amber-300 shrink-0" />
          <span>{settingsOpen ? 'Hide Window Settings' : 'Window Settings'}</span>
        </button>
      )}

      {(extraItems ?? []).map((item) => (
        <button
          key={item.label}
          type="button"
          onClick={() => {
            item.onClick();
            onDismiss();
          }}
          className={`cursor-pointer flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-semibold transition ${
            item.danger
              ? 'text-red-300 hover:bg-red-500/25'
              : item.active
                ? 'bg-pink-500/25 text-amber-200'
                : 'hover:bg-pink-500/20 text-zinc-100'
          }`}
        >
          {item.icon}
          <span className="truncate">{item.label}</span>
        </button>
      ))}

      {onRefresh && (
        <button
          type="button"
          onClick={() => {
            void onRefresh();
            onDismiss();
          }}
          className="cursor-pointer flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-semibold text-zinc-100 hover:bg-pink-500/20 transition"
        >
          <RefreshCw className="h-3.5 w-3.5 text-emerald-300 shrink-0" />
          <span>Refresh Data</span>
        </button>
      )}

      {isElectron && onToggleAlwaysOnTop && (
        <button
          type="button"
          onClick={() => {
            onToggleAlwaysOnTop();
            onDismiss();
          }}
          className="cursor-pointer flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-semibold text-zinc-100 hover:bg-pink-500/20 transition"
        >
          {alwaysOnTop ? (
            <Pin className="h-3.5 w-3.5 text-amber-300 shrink-0" />
          ) : (
            <PinOff className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
          )}
          <span>{alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}</span>
        </button>
      )}

      {panelId && (
        <button
          type="button"
          onClick={() => void copyObsUrl()}
          className="cursor-pointer flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-semibold text-purple-200 hover:bg-purple-500/25 transition"
        >
          <Tv className="h-3.5 w-3.5 text-purple-300 shrink-0" />
          <span>Copy OBS Overlay URL</span>
        </button>
      )}

      {isElectron && (
        <button
          type="button"
          onClick={() => {
            void window.electronOverlay?.openPanel?.('settings', false);
            onDismiss();
          }}
          className="cursor-pointer flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-semibold text-zinc-200 hover:bg-pink-500/20 transition"
        >
          <Settings className="h-3.5 w-3.5 text-pink-300 shrink-0" />
          <span>Open Main Settings Hub</span>
        </button>
      )}

      {onCloseWindow && (
        <>
          <div className="my-1 border-t border-pink-500/25" />
          <button
            type="button"
            onClick={() => {
              onDismiss();
              onCloseWindow();
            }}
            className="cursor-pointer flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-semibold text-red-300 hover:bg-red-500/25 transition"
          >
            <X className="h-3.5 w-3.5 shrink-0" />
            <span>Close Window</span>
          </button>
        </>
      )}
    </div>
  );
};

/**
 * Sleek hover-only bottom-right resize grip so frameless transparent windows
 * can be smoothly resized even with resizable: false (eliminating Windows white titlebars!).
 */
export const CornerResizeGrip: React.FC<{ standaloneWindow?: boolean }> = ({
  standaloneWindow = false,
}) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  if (!standaloneWindow || !isElectron) return null;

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
      className="no-drag pointer-events-auto opacity-0 group-hover:opacity-100 transition-opacity fixed bottom-0.5 right-0.5 z-50 h-4 w-4 cursor-nwse-resize flex items-end justify-end p-0.5"
    >
      <svg viewBox="0 0 12 12" className="h-3 w-3 text-pink-400/90 drop-shadow">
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

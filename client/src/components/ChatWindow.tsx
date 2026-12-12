import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  getReadableTextShadow,
  hexToRgba,
  usePanelTheme,
} from '../utils/panelTheme';

interface ChatWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

export const ChatWindow: React.FC<ChatWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const { theme, updateTheme, resetTheme } = usePanelTheme('chat', {
    bgColor: '#120718',
    bgOpacity: 0,
    borderColor: '#ec4899',
    accentColor: '#fbbf24',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: true,
  });

  const messages = telemetry.chat ?? [];

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const hideHeader = theme.autoHideHeader && !styleOpen;

  return (
    <div
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}88` : 'transparent',
        boxShadow: noBg ? 'none' : `0 0 20px ${theme.borderColor}35`,
      }}
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      {/* Top Bar */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(18, 7, 24, 0.72)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 10)),
          borderColor: `${theme.borderColor}40`,
        }}
        className={`items-center justify-between border-b px-2.5 py-1 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <span
          style={{ color: theme.textColor, textShadow }}
          className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-wide uppercase"
        >
          <MessageSquare className="h-3.5 w-3.5 text-amber-400" />
          Live Chat ({messages.length})
        </span>
        <div className="flex items-center gap-1 no-drag">
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="rounded border border-zinc-700 bg-[#1b0b1e] p-1 text-zinc-300 hover:border-emerald-400"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            className="rounded border border-zinc-700 bg-[#1b0b1e] p-1 text-zinc-300 hover:border-pink-400"
          >
            <Palette className="h-3 w-3" />
          </button>
          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              className="rounded border border-amber-400/50 bg-amber-500/10 p-1 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-pink-500/35 bg-[#1b0b1e] p-1 text-zinc-300 hover:text-red-400"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {styleOpen && (
        <div className="p-2 border-b border-pink-500/20">
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Sender"
          />
        </div>
      )}

      {/* Chat Messages Stream */}
      <div
        ref={listRef}
        className={`flex-1 overflow-y-auto px-2.5 py-2 space-y-1.5 ${
          hideHeader && standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        {messages.length === 0 ? (
          <div
            style={{ textShadow }}
            className="py-6 text-center text-xs text-zinc-300/80 font-mono-tabular"
          >
            Listening for live Zwift peloton chat...
          </div>
        ) : (
          messages.map((m) => {
            const timeStr = new Date(m.ts).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            return (
              <div
                key={m.id}
                style={{ textShadow }}
                className="text-xs leading-snug break-words"
              >
                <span className="font-mono-tabular text-[10px] text-white/55 mr-1.5">
                  {timeStr}
                </span>
                <span
                  style={{ color: theme.accentColor }}
                  className="font-extrabold mr-1.5"
                >
                  {m.from}:
                </span>
                <span style={{ color: theme.textColor }} className="font-medium">
                  {m.message}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

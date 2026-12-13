import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Palette, Pin, PinOff, RefreshCw, Settings, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  CornerResizeGrip,
  useWindowContextMenu,
  WindowContextMenu,
} from './WindowContextMenu';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  usePanelTheme,
} from '../utils/panelTheme';

interface ChatSettings {
  onlyNewMessages: boolean;
  messageLifetimeSec: number; // 0 = keep forever
  maxMessages: number;
  showTimestamps: boolean;
}

const DEFAULT_CHAT_SETTINGS: ChatSettings = {
  onlyNewMessages: true,
  messageLifetimeSec: 30,
  maxMessages: 8,
  showTimestamps: true,
};

const CHAT_STORAGE_KEY = 'fs-chat-settings-v1';

function loadChatSettings(): ChatSettings {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return DEFAULT_CHAT_SETTINGS;
    return { ...DEFAULT_CHAT_SETTINGS, ...(JSON.parse(raw) as Partial<ChatSettings>) };
  } catch {
    return DEFAULT_CHAT_SETTINGS;
  }
}

interface ChatWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

const LIFETIME_PRESETS = [
  { label: '10s', sec: 10 },
  { label: '20s', sec: 20 },
  { label: '30s', sec: 30 },
  { label: '60s', sec: 60 },
  { label: '2m', sec: 120 },
  { label: 'All', sec: 0 },
] as const;

export const ChatWindow: React.FC<ChatWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatSettings, setChatSettings] = useState<ChatSettings>(loadChatSettings);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const ctxMenu = useWindowContextMenu();

  const { theme, updateTheme, resetTheme } = usePanelTheme('chat', {
    bgColor: '#120616',
    bgOpacity: 0,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(chatSettings));
    } catch {
      // ignore
    }
  }, [chatSettings]);

  // 1-second clock tick so expired messages smoothly disappear when onlyNewMessages is ON
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const allMessages = telemetry.chat ?? [];
  const visibleMessages = allMessages
    .filter((m) => {
      if (!chatSettings.onlyNewMessages || chatSettings.messageLifetimeSec <= 0) return true;
      return nowMs - m.ts <= chatSettings.messageLifetimeSec * 1000;
    })
    .slice(-chatSettings.maxMessages);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [visibleMessages.length]);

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
  const hideHeader = isObs || (theme.autoHideHeader && !styleOpen && !settingsOpen);

  return (
    <div
      onContextMenu={ctxMenu.onContextMenu}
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
      {/* FS Top Bar (always accessible + hover actions + right-click everywhere) */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(20, 6, 27, 0.82)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 14)),
          borderColor: `${theme.borderColor}55`,
        }}
        className={`items-center justify-between border-b px-2.5 py-1.5 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <MessageSquare className="h-3.5 w-3.5 text-amber-300 shrink-0" />
          <span
            style={{ color: theme.accentColor, textShadow }}
            className="text-[11px] font-black tracking-wider uppercase truncate"
          >
            Live Chat
          </span>
          {chatSettings.onlyNewMessages && chatSettings.messageLifetimeSec > 0 && (
            <span className="rounded bg-pink-500/25 border border-pink-400/40 px-1 py-0.5 text-[9px] font-mono-tabular font-bold text-pink-200 shrink-0">
              {chatSettings.messageLifetimeSec}s
            </span>
          )}
        </div>
        <div
          className={`items-center gap-1 no-drag shrink-0 ${
            isObs
              ? 'hidden'
              : styleOpen || settingsOpen
                ? 'flex'
                : 'hidden group-hover:flex'
          }`}
        >
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              title="Refresh chat"
              className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] p-1 text-zinc-200 hover:border-emerald-400"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSettingsOpen((o) => !o);
              setStyleOpen(false);
            }}
            title="Chat Options (Auto-fade & Duration)"
            className={`cursor-pointer rounded border p-1 transition ${
              settingsOpen
                ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                : 'border-pink-500/40 bg-[#1b0924] text-zinc-200 hover:border-amber-400'
            }`}
          >
            <Settings className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              setStyleOpen((o) => !o);
              setSettingsOpen(false);
            }}
            title="Colors & Palette Bar"
            className={`cursor-pointer rounded border p-1 transition ${
              styleOpen
                ? 'border-pink-400 bg-pink-500/25 text-pink-200'
                : 'border-pink-500/40 bg-[#1b0924] text-zinc-200 hover:border-pink-400'
            }`}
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
              className="cursor-pointer rounded border border-amber-400/50 bg-amber-500/10 p-1 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] p-1 text-zinc-300 hover:text-red-400"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Chat Options Drawer */}
      {settingsOpen && (
        <div className="no-drag border-b border-pink-500/35 bg-[#14061b]/96 px-3 py-2 text-[11px] text-zinc-100 space-y-2">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="font-semibold text-pink-100">Only keep new messages in view</span>
            <input
              type="checkbox"
              checked={chatSettings.onlyNewMessages}
              onChange={(e) =>
                setChatSettings((s) => ({ ...s, onlyNewMessages: e.target.checked }))
              }
              className="h-4 w-4 accent-pink-500"
            />
          </label>

          {chatSettings.onlyNewMessages && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase text-amber-300">
                <span>Stay visible for:</span>
                <span className="font-mono-tabular">
                  {chatSettings.messageLifetimeSec === 0
                    ? 'Forever'
                    : `${chatSettings.messageLifetimeSec}s`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {LIFETIME_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() =>
                      setChatSettings((s) => ({ ...s, messageLifetimeSec: p.sec }))
                    }
                    className={`cursor-pointer rounded border px-2 py-0.5 text-[10px] font-mono-tabular font-bold ${
                      chatSettings.messageLifetimeSec === p.sec
                        ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                        : 'border-pink-500/30 bg-black/40 text-zinc-300 hover:border-pink-400'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-300">Max messages ({chatSettings.maxMessages})</span>
            <input
              type="range"
              min={3}
              max={20}
              value={chatSettings.maxMessages}
              onChange={(e) =>
                setChatSettings((s) => ({ ...s, maxMessages: Number(e.target.value) }))
              }
              className="w-24 accent-pink-500"
            />
          </div>

          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span className="text-zinc-300">Show timestamps</span>
            <input
              type="checkbox"
              checked={chatSettings.showTimestamps}
              onChange={(e) =>
                setChatSettings((s) => ({ ...s, showTimestamps: e.target.checked }))
              }
              className="h-4 w-4 accent-pink-500"
            />
          </label>
        </div>
      )}

      {styleOpen && (
        <div className="p-2 border-b border-pink-500/25">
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
        {visibleMessages.length === 0 ? (
          <div
            style={{ textShadow }}
            className="py-5 text-center text-xs text-pink-200/70 font-mono-tabular"
          >
            {chatSettings.onlyNewMessages && allMessages.length > 0
              ? 'Waiting for new chat messages...'
              : 'Listening for live Zwift peloton chat...'}
          </div>
        ) : (
          visibleMessages.map((m) => {
            const timeStr = new Date(m.ts).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            });
            const ageSec = (nowMs - m.ts) / 1000;
            const fading =
              chatSettings.onlyNewMessages &&
              chatSettings.messageLifetimeSec > 5 &&
              ageSec > chatSettings.messageLifetimeSec - 4;
            return (
              <div
                key={m.id}
                style={{ textShadow }}
                className={`text-xs leading-snug break-words transition-opacity duration-500 ${
                  fading ? 'opacity-45' : 'opacity-100'
                }`}
              >
                {chatSettings.showTimestamps && (
                  <span className="font-mono-tabular text-[10px] text-white/55 mr-1.5">
                    {timeStr}
                  </span>
                )}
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

      <WindowContextMenu
        menu={ctxMenu.menu}
        title="Live Chat"
        panelId="chat"
        styleOpen={styleOpen}
        onToggleStyle={() => {
          setStyleOpen((o) => !o);
          setSettingsOpen(false);
        }}
        settingsOpen={settingsOpen}
        onToggleSettings={() => {
          setSettingsOpen((o) => !o);
          setStyleOpen(false);
        }}
        onRefresh={onRefresh}
        alwaysOnTop={alwaysOnTop}
        onToggleAlwaysOnTop={async () => {
          const next = !alwaysOnTop;
          setAlwaysOnTop(next);
          await window.electronOverlay?.setAlwaysOnTop(next);
        }}
        onCloseWindow={onClose}
        onDismiss={ctxMenu.dismiss}
      />
      <CornerResizeGrip standaloneWindow={standaloneWindow} />
    </div>
  );
};

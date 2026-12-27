import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Palette, Pin, PinOff, RefreshCw, Settings, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudInfoTopBar, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatSettings, setChatSettings] = useState<ChatSettings>(loadChatSettings);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('chat', {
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
  const showBar = !isObs && (barOpen || settingsOpen);

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
        boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)',
      }}
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      <HudInfoTopBar
        title="Live Chat"
        info={
          chatSettings.onlyNewMessages && chatSettings.messageLifetimeSec > 0
            ? `${chatSettings.messageLifetimeSec}s fade`
            : undefined
        }
        visible={!isObs && !showBar && theme.showTopBar !== false}
        borderColor={theme.borderColor}
      />
      <HudWindowToolbar
        title="Live Chat"
        subtitle={
          chatSettings.onlyNewMessages && chatSettings.messageLifetimeSec > 0
            ? `${chatSettings.messageLifetimeSec}s fade`
            : undefined
        }
        visible={showBar}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
        onRefresh={onRefresh ? handleRefresh : undefined}
        refreshing={refreshing}
        onClose={onClose}
        standaloneWindow={standaloneWindow}
        borderColor={theme.borderColor}
        accentColor={theme.accentColor}
      />

      {/* Unified Chat Options & Appearance Drawer */}
      {settingsOpen && !isObs && (
        <div
          data-hud-settings="1"
          className="no-drag border-b border-pink-500/35 bg-[#14061b]/96 p-2.5 text-[11px] text-zinc-100 space-y-2 overflow-y-auto max-h-[340px]"
        >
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

          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Sender"
            alwaysOnTop={standaloneWindow && isElectron ? alwaysOnTop : undefined}
            onTogglePin={
              standaloneWindow && isElectron
                ? async () => {
                    const next = !alwaysOnTop;
                    setAlwaysOnTop(next);
                    await window.electronOverlay?.setAlwaysOnTop(next);
                  }
                : undefined
            }
          />
        </div>
      )}

      {/* Chat Messages Stream */}
      <div
        ref={listRef}
        className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1.5"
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

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

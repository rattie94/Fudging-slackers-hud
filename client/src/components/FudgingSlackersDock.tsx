import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Camera,
  ChevronDown,
  Compass,
  Eye,
  EyeOff,
  Flag,
  Gauge,
  KeyRound,
  Layers,
  LayoutGrid,
  Lock,
  Map as MapIcon,
  MessageSquare,
  Minus,
  Palette,
  Power,
  Radar,
  RefreshCw,
  RotateCw,
  Settings,
  SlidersHorizontal,
  Star,
  Unlock,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  getReadableTextShadow,
  hexToRgba,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

export type ModPanelId =
  | 'chasecards'
  | 'chasehud'
  | 'livedata'
  | 'powerzones'
  | 'packradar'
  | 'routecard'
  | 'vs'
  | 'route'
  | 'nearby'
  | 'groups'
  | 'map'
  | 'chat'
  | 'ttt';

interface FudgingSlackersDockProps {
  statusText: string;
  openPanels: Record<ModPanelId, boolean>;
  panelsHidden: boolean;
  alwaysOnTop: boolean;
  clickThrough: boolean;
  isElectron: boolean;
  onTogglePanel: (panel: ModPanelId, openSettings?: boolean) => void;
  onTogglePanelsHidden: () => void;
  onOpenSettingsHub: () => void;
  onOpenAuthModal: () => void;
  settingsOpen?: boolean;
  onRefresh: () => Promise<void>;
  onTogglePin: () => void;
  onToggleClickThrough: () => void;
  onMinimize: () => void;
  onQuit: () => void;
  onExportRaceCard?: () => Promise<void>;
  availableUpdateVersion?: string | null;
  onPanelsMenuChange?: (open: boolean) => void;
  onStyleDrawerChange?: (open: boolean) => void;
}

export const FsLogoMark: React.FC<{ size?: 'sm' | 'md' }> = ({ size = 'md' }) => {
  const imgCls = size === 'sm' ? 'h-6 w-6' : 'h-8 w-8';
  const subCls = size === 'sm' ? 'text-[8px]' : 'text-[9.5px]';
  return (
    <div className="inline-flex items-center gap-2 select-none shrink-0">
      <img
        src="/fs-logo.png"
        alt="FS"
        className={`${imgCls} object-contain drop-shadow-[0_0_8px_rgba(255,31,142,0.55)]`}
        draggable={false}
      />
      <div className={`flex flex-col leading-[1.08] font-extrabold tracking-[0.06em] text-white uppercase ${subCls}`}>
        <span>FUDGING</span>
        <span>SLACKER HUD</span>
      </div>
    </div>
  );
};

export const FudgingSlackersDock: React.FC<FudgingSlackersDockProps> = ({
  statusText,
  openPanels,
  panelsHidden,
  alwaysOnTop,
  clickThrough,
  isElectron,
  onTogglePanel,
  onTogglePanelsHidden,
  onOpenSettingsHub,
  onOpenAuthModal,
  settingsOpen = false,
  onRefresh,
  onTogglePin,
  onToggleClickThrough,
  onMinimize,
  onQuit,
  onExportRaceCard,
  availableUpdateVersion,
  onPanelsMenuChange,
  onStyleDrawerChange,
}) => {
  const [panelsOpen, setPanelsOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [cardExported, setCardExported] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const { prefs, updatePrefs } = useGlobalHudPrefs();
  const { theme, updateTheme, resetTheme } = usePanelTheme('maindock', {
    bgColor: '#120616',
    bgOpacity: 92,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });

  const setMenuOpen = (next: boolean) => {
    setPanelsOpen(next);
    if (next && styleOpen) {
      setStyleOpen(false);
      onStyleDrawerChange?.(false);
    }
    onPanelsMenuChange?.(next);
  };

  const toggleStyleOpen = () => {
    const next = !styleOpen;
    setStyleOpen(next);
    if (next && panelsOpen) {
      setPanelsOpen(false);
      onPanelsMenuChange?.(false);
    }
    onStyleDrawerChange?.(next);
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  useEffect(() => {
    if (!panelsOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [panelsOpen]);

  const panelItems: Array<{
    id: ModPanelId;
    label: string;
    icon: React.FC<{ className?: string }>;
    color: string;
  }> = [
    { id: 'livedata', label: 'Live Data Strip', icon: Activity, color: 'text-pink-300' },
    { id: 'powerzones', label: 'Power Zone Bars (Z1–Z7)', icon: BarChart3, color: 'text-amber-300' },
    { id: 'packradar', label: 'Peloton Rider Strip', icon: Radar, color: 'text-sky-300' },
    { id: 'nearby', label: 'Zwifters Nearby', icon: Users, color: 'text-emerald-400' },
    { id: 'routecard', label: 'Overview (Route & Rider)', icon: Flag, color: 'text-amber-300' },
    { id: 'route', label: 'Elevation & Sprints Strip', icon: MapIcon, color: 'text-fuchsia-300' },
    { id: 'groups', label: 'Groups (Pack Gaps)', icon: Layers, color: 'text-cyan-300' },
    { id: 'map', label: 'Live Pack Map (2D Radar)', icon: Compass, color: 'text-teal-300' },
    { id: 'chat', label: 'Live Chat Feed', icon: MessageSquare, color: 'text-yellow-300' },
    { id: 'ttt', label: 'TTT Rotation & FS Squad', icon: RotateCw, color: 'text-pink-400' },
    { id: 'chasecards', label: 'Chase Gap & Timer', icon: Gauge, color: 'text-amber-400' },
    { id: 'chasehud', label: 'Chase Control & Roster', icon: SlidersHorizontal, color: 'text-pink-400' },
    { id: 'vs', label: 'VS Head-to-Head Pill', icon: ArrowLeftRight, color: 'text-amber-300' },
  ];

  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const autoHideActive = theme.autoHideHeader && !panelsOpen && !styleOpen;

  return (
    <div
      style={{ opacity: theme.windowOpacity }}
      className="group relative z-30 space-y-2"
    >
      <div
        style={{
          backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
          borderColor: theme.showBorders ? `${theme.borderColor}cc` : 'transparent',
          boxShadow: noBg ? 'none' : `0 0 20px ${theme.borderColor}45`,
        }}
        className={`flex flex-nowrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 transition-opacity duration-200 ${
          isElectron ? 'drag-region' : ''
        } ${autoHideActive ? 'opacity-20 hover:opacity-100 group-hover:opacity-100' : 'opacity-100'}`}
      >
      {/* Left: FS Logo + Live Status */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <FsLogoMark />
        <div
          title={statusText}
          style={{
            color: theme.accentColor,
            borderColor: `${theme.accentColor}40`,
            textShadow,
          }}
          className="min-w-0 truncate rounded bg-amber-500/10 border px-2 py-0.5 text-xs font-bold tracking-tight"
        >
          {statusText}
        </div>
      </div>

      {/* Right: Panels Menu + Compact Controls (single row) */}
      <div className="flex items-center gap-1.5 no-drag shrink-0">
        {availableUpdateVersion && (
          <button
            type="button"
            onClick={onOpenSettingsHub}
            title={`New update v${availableUpdateVersion} available — click to download & install through the HUD`}
            className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-emerald-400 bg-emerald-500/25 px-2 py-1 text-[11px] font-black text-emerald-200 hover:bg-emerald-500/40 transition animate-pulse shrink-0"
          >
            <span>⬆ v{availableUpdateVersion}</span>
          </button>
        )}
        {onExportRaceCard && (
          <button
            type="button"
            onClick={async () => {
              await onExportRaceCard();
              setCardExported(true);
              setTimeout(() => setCardExported(false), 2000);
            }}
            title="Export Fudging Slackers Discord Race Debrief PNG Card"
            className={`cursor-pointer inline-flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              cardExported
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                : 'border-pink-500/45 bg-[#1b0924] text-amber-300 hover:border-amber-400'
            }`}
          >
            <Camera className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => updatePrefs({ voiceCallouts: !prefs.voiceCallouts })}
          title={prefs.voiceCallouts ? 'Voice Tactical Callouts: ON' : 'Voice Tactical Callouts: OFF'}
          className={`cursor-pointer inline-flex h-9 w-9 items-center justify-center rounded-xl border transition ${
            prefs.voiceCallouts
              ? 'border-amber-400 bg-amber-500/20 text-amber-300'
              : 'border-pink-500/45 bg-[#1b0924] text-zinc-400 hover:border-amber-400'
          }`}
        >
          {prefs.voiceCallouts ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
        </button>
        {/* Panels Dropdown */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen(!panelsOpen)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-400/90 bg-[#191020] px-3 text-xs font-bold text-amber-400 shadow-[0_0_12px_rgba(245,183,0,0.22)] hover:bg-amber-500/10 transition"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>Panels</span>
            <ChevronDown className="h-3 w-3" />
          </button>

          {panelsOpen && (
            <div className="absolute right-0 mt-2 w-68 max-h-[380px] overflow-y-auto rounded-xl border border-pink-500/55 bg-[#130819]/98 p-1.5 shadow-2xl z-50 space-y-0.5">
              {panelItems.map((item) => {
                const Icon = item.icon;
                const isOpen = openPanels[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onTogglePanel(item.id, false);
                      setMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-pink-500/15 transition"
                  >
                    <span className="inline-flex items-center gap-2 truncate pr-2">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${item.color}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono-tabular ${
                        isOpen
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {isOpen ? 'OPEN' : 'OFF'}
                    </span>
                  </button>
                );
              })}

              <div className="my-1 border-t border-pink-500/20" />

              <button
                type="button"
                onClick={() => {
                  onOpenSettingsHub();
                  setMenuOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-bold text-amber-300 hover:bg-amber-500/15 transition"
              >
                <Settings className="h-3.5 w-3.5 text-amber-400" />
                Settings, Windows &amp; Profiles...
              </button>
            </div>
          )}
        </div>

        {/* Hide / Show Open Panels */}
        <button
          type="button"
          onClick={onTogglePanelsHidden}
          title={panelsHidden ? 'Show Open Panels' : 'Hide Open Panels'}
          className={`inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
            panelsHidden
              ? 'border-amber-400 bg-amber-500/15 text-amber-300'
              : 'border-pink-500/45 bg-[#1b0b1e] text-white hover:border-pink-400'
          }`}
        >
          {panelsHidden ? (
            <Eye className="h-3.5 w-3.5 text-amber-400" />
          ) : (
            <EyeOff className="h-3.5 w-3.5 text-amber-400" />
          )}
          <span>{panelsHidden ? 'Show' : 'Hide'}</span>
        </button>

        {/* Refresh Live Zwift Data */}
        <button
          type="button"
          onClick={() => void handleRefresh()}
          title="Refresh live Zwift telemetry & riders"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-pink-500/45 bg-[#1b0b1e] text-emerald-300 hover:border-emerald-400 transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        </button>

        {/* Dock Colors / Transparency / Auto-Hide */}
        <button
          type="button"
          onClick={toggleStyleOpen}
          title="Dock Colors, Transparency & Auto-Hide"
          className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
            styleOpen
              ? 'border-pink-400 bg-pink-500/20 text-pink-200'
              : 'border-pink-500/45 bg-[#1b0b1e] text-zinc-200 hover:border-pink-400'
          }`}
        >
          <Palette className="h-3.5 w-3.5" />
        </button>

        {/* Unified 5-Tab Settings Control Center */}
        <button
          type="button"
          onClick={onOpenSettingsHub}
          title="Open Settings, Windows & Profiles"
          className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
            settingsOpen
              ? 'border-amber-400 bg-amber-500/15 text-amber-300'
              : 'border-pink-500/45 bg-[#1b0b1e] text-zinc-200 hover:border-pink-400'
          }`}
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        {/* Zwift Auth / BLE / Log Key */}
        <button
          type="button"
          onClick={onOpenAuthModal}
          title="Zwift Account, BLE Trainer & Log.txt"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-pink-500/45 bg-[#1b0b1e] text-amber-400 hover:border-amber-400 transition"
        >
          <KeyRound className="h-3.5 w-3.5" />
        </button>

        {/* Always on Top (Star) */}
        {isElectron && (
          <button
            type="button"
            onClick={onTogglePin}
            title={alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              alwaysOnTop
                ? 'border-amber-400/70 bg-amber-500/15 text-amber-300'
                : 'border-pink-500/45 bg-[#1b0b1e] text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Star className={`h-3.5 w-3.5 ${alwaysOnTop ? 'fill-amber-300' : ''}`} />
          </button>
        )}

        {/* Click-Through Lock */}
        {isElectron && (
          <button
            type="button"
            onClick={onToggleClickThrough}
            title="Click-Through Lock (Ctrl+Shift+L)"
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              clickThrough
                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                : 'border-pink-500/45 bg-[#1b0b1e] text-amber-400 hover:border-pink-400'
            }`}
          >
            {clickThrough ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
        )}

        {/* Minimize */}
        {isElectron && (
          <button
            type="button"
            onClick={onMinimize}
            title="Minimize Window"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-pink-500/45 bg-[#1b0b1e] text-zinc-200 hover:border-pink-400 transition"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Power / Quit */}
        <button
          type="button"
          onClick={onQuit}
          title={isElectron ? 'Close Fudging Slacker Hud' : 'Connection Settings'}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-pink-500/45 bg-[#1b0b1e] text-orange-400 hover:border-red-500 hover:text-red-400 transition"
        >
          <Power className="h-3.5 w-3.5" />
        </button>
      </div>
      </div>

      {styleOpen && (
        <PanelAppearanceBar
          theme={theme}
          onChange={updateTheme}
          onReset={resetTheme}
          borderLabel="Border"
          accentLabel="Status"
        />
      )}
    </div>
  );
};

import { isModInDockPanel } from '../utils/modRegistry';
import { HudInstructionsButton, HudTooltip } from './HudTooltip';
import React, { useEffect, useRef, useState } from 'react';
import {
  Activity, Bike,
  Cog,
  Mic,
  ArrowLeftRight,
  BarChart3,
  ChevronDown,
  Compass,
  Eye,
  EyeOff,
  Flag,
  Gauge,
  Layers,
  LayoutGrid,
  Lock,
  Map as MapIcon,
  MessageSquare,
  Minus,
  Power,
  Radar,
  RefreshCw,
  RotateCw,
  Settings,
  SlidersHorizontal,
  Unlock,
  Users,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  getReadableTextShadow,
  hexToRgba,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';
import { CornerResizeGrip, useWindowDrag } from './WindowContextMenu';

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
  | 'ttt'
  | 'voice' | 'gears' | 'bikeadvisor' | 'workout' | 'zrl' | 'ladder' | 'tt';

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
        className={`${imgCls} object-contain drop-shadow-[0_0_5px_rgba(255,31,142,0.3)]`}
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
  clickThrough,
  isElectron,
  onTogglePanel,
  onTogglePanelsHidden,
  onOpenSettingsHub,
  settingsOpen = false,
  onRefresh,
  onToggleClickThrough,
  onMinimize,
  onQuit,
  availableUpdateVersion,
  onPanelsMenuChange,
}) => {
  useWindowDrag(isElectron, true);
  const [panelsOpen, setPanelsOpen] = useState(false);
  useEffect(() => { setVoiceModActive(isModInDockPanel('beacon-chat')); setGearModActive(isModInDockPanel('kickr-gear-overview'));
      setBikeModActive(isModInDockPanel('bike-wheel-advisor')); setWorkoutModActive(isModInDockPanel('workout-interval-power')); }, [panelsOpen]);
  const [voiceModActive, setVoiceModActive] = useState(() => isModInDockPanel('beacon-chat'));
  const [bikeModActive, setBikeModActive] = useState(() => isModInDockPanel('bike-wheel-advisor'));
  const [gearModActive, setGearModActive] = useState(() => isModInDockPanel('kickr-gear-overview'));
  const [workoutModActive, setWorkoutModActive] = useState(() => isModInDockPanel('workout-interval-power'));
  useEffect(() => { const sync = () => setVoiceModActive(isModInDockPanel('beacon-chat')); setGearModActive(isModInDockPanel('kickr-gear-overview'));
      setBikeModActive(isModInDockPanel('bike-wheel-advisor')); setWorkoutModActive(isModInDockPanel('workout-interval-power')); window.addEventListener('fs-mods-updated', sync); window.addEventListener('storage', sync); const off = window.electronOverlay?.onThemeUpdated?.(sync); return () => { window.removeEventListener('fs-mods-updated', sync); window.removeEventListener('storage', sync); off?.(); }; }, []);
  const [refreshing, setRefreshing] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const { prefs, updatePrefs } = useGlobalHudPrefs();
  const statusLabel = statusText.includes('start riding in Zwift to stream live data')
    ? 'WAITING FOR ZWIFT'
    : statusText;
  const { theme } = usePanelTheme('maindock', {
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
    onPanelsMenuChange?.(next);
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
    { id: 'powerzones', label: 'Power Zone Bars (5Z / 7Z)', icon: BarChart3, color: 'text-amber-300' },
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
    ...(bikeModActive ? [{ id: 'bikeadvisor' as ModPanelId, label: 'Bike & Wheel Advisor [MOD]', icon: Bike, color: 'text-cyan-300' }] : []),
    ...(gearModActive ? [{ id: 'gears' as ModPanelId, label: 'Gear Overview [MOD]', icon: Cog, color: 'text-amber-300' }] : []),
    ...(voiceModActive ? [{ id: 'voice' as ModPanelId, label: 'Beacon Chat [MOD]', icon: Mic, color: 'text-emerald-300' }] : []),
    ...(workoutModActive ? [{ id: 'workout' as ModPanelId, label: 'Workout Interval Announcer [MOD]', icon: Zap, color: 'text-violet-300' }] : []),
  ];

  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const autoHideActive = theme.autoHideHeader && !panelsOpen;

  return (
    <div
      style={{ opacity: theme.windowOpacity }}
      className="group relative z-30 space-y-2"
    >
      <div
        style={{
          backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
          borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
          boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.3)',
        }}
        className={`flex flex-nowrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 transition-opacity duration-200 ${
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
            borderColor: 'rgba(255,255,255,0.1)',
            textShadow,
          }}
          className="min-w-0 truncate rounded-md border bg-white/[0.035] px-2 py-0.5 text-[11px] font-semibold tracking-tight"
        >
          {statusLabel}
        </div>
      </div>

      {/* Right: Panels Menu + Clean Essential Dock Controls */}
      <div className="flex items-center gap-1.5 no-drag shrink-0">
        {availableUpdateVersion && (
          <button
            type="button"
            onClick={onOpenSettingsHub}
            title={`New update v${availableUpdateVersion} available ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â click to download & install through the HUD`}
            className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-500/10 px-2 py-1 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/20 transition shrink-0"
          >
            <span>Update v{availableUpdateVersion}</span>
          </button>
        )}
        {/* Panels Dropdown */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen(!panelsOpen)}
            className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
              panelsOpen
                ? 'border-pink-400/45 bg-pink-500/10 text-pink-100'
                : 'border-white/10 bg-white/[0.04] text-zinc-200 hover:border-white/20 hover:bg-white/[0.08]'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>Panels</span>
            <ChevronDown className="h-3 w-3" />
          </button>

          {panelsOpen && (
            <div className="absolute right-0 mt-2 w-68 max-h-[460px] overflow-y-auto rounded-xl border border-white/10 bg-[#11131a]/98 p-1.5 shadow-2xl z-50 space-y-0.5">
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
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] transition"
                  >
                    <span className="inline-flex items-center gap-2 truncate pr-2">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${item.color}`} />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono-tabular ${
                        isOpen
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-white/[0.06] text-zinc-500'
                      }`}
                    >
                      {isOpen ? 'OPEN' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Hide / Show Open Panels */}
        <button
          type="button"
          onClick={onTogglePanelsHidden}
          title={panelsHidden ? 'Show Open Panels' : 'Hide Open Panels'}
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
            panelsHidden
              ? 'border-amber-400/45 bg-amber-500/10 text-amber-200'
              : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/20 hover:bg-white/[0.08]'
          }`}
        >
          {panelsHidden ? (
            <Eye className="h-3.5 w-3.5 text-amber-400" />
          ) : (
            <EyeOff className="h-3.5 w-3.5 text-amber-400" />
          )}
          <span>{panelsHidden ? 'Show' : 'Hide'}</span>
        </button>

        {/* Unified Settings (Zwift Account, Dock Colours, Windows & Profiles) */}
        <button
          type="button"
          onClick={onOpenSettingsHub}
          title="Settings (Zwift Account, Dock Colours, Windows & Profiles)"
          className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
            settingsOpen
              ? 'border-amber-400/45 bg-amber-500/10 text-amber-100'
              : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/20 hover:bg-white/[0.08]'
          }`}
        >
          <Settings className="h-3.5 w-3.5" />
          <span>Settings</span>
        </button>

        {/* Mute / Unmute Tactical Voice & Audio Callouts */}
        <button
          type="button"
          onClick={() => updatePrefs({ voiceCallouts: !prefs.voiceCallouts })}
          title={
            prefs.voiceCallouts
              ? 'Voice & Audio Callouts: ON (Click to Mute)'
              : 'Voice & Audio Callouts: MUTED (Click to Unmute)'
          }
          className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
            prefs.voiceCallouts
              ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
              : 'border-white/10 bg-white/[0.04] text-zinc-500 hover:border-white/20 hover:text-zinc-200'
          }`}
        >
          {prefs.voiceCallouts ? (
            <Volume2 className="h-3.5 w-3.5" />
          ) : (
            <VolumeX className="h-3.5 w-3.5" />
          )}
        </button>

        {/* Refresh Live Zwift Data */}
        <button
          type="button"
          onClick={() => void handleRefresh()}
          title="Refresh live Zwift telemetry & riders"
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-emerald-300 hover:border-emerald-400/40 hover:bg-emerald-500/10 transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        </button>

        {/* Click-Through Lock */}
        {isElectron && (
          <button
            type="button"
            onClick={onToggleClickThrough}
            title="Click-Through Lock (Ctrl+Shift+L)"
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              clickThrough
                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/20 hover:text-amber-200'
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
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/20 hover:text-zinc-100 transition"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Power / Quit */}
        <button
          type="button"
          onClick={onQuit}
          title={isElectron ? 'Close Fudging Slacker Hud' : 'Open Settings'}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-500 hover:border-red-400/40 hover:bg-red-500/10 hover:text-red-300 transition"
        >
          <Power className="h-3.5 w-3.5" />
        </button>
      </div>
      </div>
      <CornerResizeGrip standaloneWindow={isElectron} visible minWidth={740} minHeight={68} />
    </div>
  );
};





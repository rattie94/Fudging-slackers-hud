import { isModInDockPanel } from '../utils/modRegistry';
import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Bike,
  ChevronDown,
  Cog,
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
  Mic,
  Minus,
  Power,
  Puzzle,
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
import { formatSpeedKmh } from '../utils/units';
import {
  getReadableTextShadow,
  hexToRgba,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';
import { CornerResizeGrip, useWindowDrag } from './WindowContextMenu';
import { PANEL_REGISTRY, type ModPanelId, type PanelCategory } from '../../../shared/panelRegistry';

export type { ModPanelId };

interface ProfileSummary {
  id: string;
  name: string;
  openPanels: string[];
}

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
  onProfileMenuChange?: (open: boolean) => void;
  onStyleDrawerChange?: (open: boolean) => void;
  runtimePluginPanels?: Array<{
    id: string;
    pluginId: string;
    panelSlug: string;
    title: string;
    dockLabel?: string;
    category?: string;
  }>;
  openPluginPanels?: Record<string, boolean>;
  onTogglePluginPanel?: (panelId: string) => void;
  onRefreshPluginPanels?: () => void;
}

export const FsLogoMark: React.FC<{ size?: 'sm' | 'md' }> = ({ size = 'md' }) => {
  const imgCls = size === 'sm' ? 'h-6 w-6' : 'h-7 w-7';
  const subCls = size === 'sm' ? 'text-[8px]' : 'text-[9.5px]';
  return (
    <div className="inline-flex items-center gap-2 select-none shrink-0">
      <img
        src="/fs-logo.png"
        alt="FS"
        className={`${imgCls} object-contain drop-shadow-[0_0_6px_rgba(255,31,142,0.35)]`}
        draggable={false}
      />
      <div className={`flex flex-col leading-[1.08] font-extrabold tracking-[0.06em] text-white uppercase ${subCls}`}>
        <span>FUDGING</span>
        <span className="text-orange-400">SLACKER HUD</span>
      </div>
    </div>
  );
};

const DOCK_GROUP_ORDER: Array<{ key: string; title: string; categories: PanelCategory[] }> = [
  { key: 'telemetry', title: 'Telemetry', categories: ['Core'] },
  { key: 'course', title: 'Peloton & Route', categories: ['Peloton', 'Route', 'Social'] },
  { key: 'race', title: 'Race Centre', categories: ['Chase', 'Team'] },
  { key: 'mods', title: 'Tools & Mods', categories: ['Mod'] },
];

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
  onProfileMenuChange,
  runtimePluginPanels = [],
  openPluginPanels = {},
  onTogglePluginPanel,
  onRefreshPluginPanels,
}) => {
  useWindowDrag(isElectron, true);
  const [panelsOpen, setPanelsOpen] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string>('default');

  const [voiceModActive, setVoiceModActive] = useState(() => isModInDockPanel('beacon-chat'));
  const [bikeModActive, setBikeModActive] = useState(() => isModInDockPanel('bike-wheel-advisor'));
  const [gearModActive, setGearModActive] = useState(() => isModInDockPanel('kickr-gear-overview'));
  const [workoutModActive, setWorkoutModActive] = useState(() => isModInDockPanel('workout-interval-power'));

  useEffect(() => {
    setVoiceModActive(isModInDockPanel('beacon-chat'));
    setGearModActive(isModInDockPanel('kickr-gear-overview'));
    setBikeModActive(isModInDockPanel('bike-wheel-advisor'));
    setWorkoutModActive(isModInDockPanel('workout-interval-power'));
  }, [panelsOpen]);

  useEffect(() => {
    const syncMods = () => {
      setVoiceModActive(isModInDockPanel('beacon-chat'));
      setGearModActive(isModInDockPanel('kickr-gear-overview'));
      setBikeModActive(isModInDockPanel('bike-wheel-advisor'));
      setWorkoutModActive(isModInDockPanel('workout-interval-power'));
    };
    window.addEventListener('fs-mods-updated', syncMods);
    window.addEventListener('storage', syncMods);
    const offTheme = window.electronOverlay?.onThemeUpdated?.(syncMods);
    return () => {
      window.removeEventListener('fs-mods-updated', syncMods);
      window.removeEventListener('storage', syncMods);
      offTheme?.();
    };
  }, []);

  useEffect(() => {
    if (!isElectron || !window.electronOverlay?.getProfiles) return;
    let mounted = true;
    const loadProfiles = () => {
      void window.electronOverlay?.getProfiles?.().then((snap) => {
        if (!mounted || !snap) return;
        setProfiles(snap.profiles ?? []);
        setActiveProfileId(snap.activeProfileId || 'default');
      });
    };
    loadProfiles();
    const offProfiles = window.electronOverlay.onProfilesUpdated?.(loadProfiles);
    return () => {
      mounted = false;
      offProfiles?.();
    };
  }, [isElectron]);

  const [refreshing, setRefreshing] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const profileRef = useRef<HTMLDivElement | null>(null);
  const { prefs, updatePrefs } = useGlobalHudPrefs();

  const isWaiting = statusText.includes('start riding in Zwift to stream live data');
  const isOffline = /disconnected|offline|error/i.test(statusText);
  const rawStatusLabel = isWaiting ? 'WAITING FOR ZWIFT' : statusText;
  const statusLabel =
    prefs.units === 'imperial'
      ? rawStatusLabel.replace(/(\d+(?:\.\d+)?)\s*km\/h/gi, (_m, n) =>
          formatSpeedKmh(Number(n), 'imperial', 0)
        )
      : rawStatusLabel;
  const statusDotColor = isOffline ? '#ef4444' : isWaiting ? '#f97316' : '#22c55e';

  const { theme, fontScale } = usePanelTheme('maindock', {
    bgColor: '#0e1015',
    bgOpacity: 94,
    borderColor: '#ff1f8e',
    accentColor: '#f97316',
    textColor: '#f4f4f5',
    showBorders: true,
    autoHideHeader: false,
  });

  const setMenuOpen = (next: boolean) => {
    setPanelsOpen(next);
    if (next) {
      setProfilesOpen(false);
      onProfileMenuChange?.(false);
    }
    onPanelsMenuChange?.(next);
  };

  const setProfileDropdownOpen = (next: boolean) => {
    setProfilesOpen(next);
    if (next) {
      setPanelsOpen(false);
      onPanelsMenuChange?.(false);
    }
    onProfileMenuChange?.(next);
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
    if (!panelsOpen && !profilesOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panelsOpen && menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
      if (profilesOpen && profileRef.current && !profileRef.current.contains(target)) {
        setProfileDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [panelsOpen, profilesOpen]);

  const DOCK_ICON_MAP: Partial<Record<ModPanelId, { icon: React.FC<{ className?: string }>; color: string }>> = {
    livedata: { icon: Activity, color: 'text-pink-400' },
    powerzones: { icon: BarChart3, color: 'text-orange-400' },
    ridemetrics: { icon: Gauge, color: 'text-pink-400' },
    packradar: { icon: Radar, color: 'text-pink-300' },
    nearby: { icon: Users, color: 'text-orange-300' },
    route: { icon: MapIcon, color: 'text-pink-400' },
    groups: { icon: Layers, color: 'text-orange-300' },
    map: { icon: Compass, color: 'text-pink-300' },
    chat: { icon: MessageSquare, color: 'text-orange-300' },
    ttt: { icon: RotateCw, color: 'text-pink-400' },
    chasecards: { icon: Gauge, color: 'text-orange-400' },
    chasehud: { icon: SlidersHorizontal, color: 'text-pink-400' },
    vs: { icon: ArrowLeftRight, color: 'text-orange-400' },
    bikeadvisor: { icon: Bike, color: 'text-pink-300' },
    gears: { icon: Cog, color: 'text-orange-400' },
    voice: { icon: Mic, color: 'text-pink-400' },
    workout: { icon: Zap, color: 'text-orange-300' },
  };
  const modDockActive: Record<string, boolean> = {
    'bike-wheel-advisor': bikeModActive,
    'kickr-gear-overview': gearModActive,
    'beacon-chat': voiceModActive,
    'workout-interval-power': workoutModActive,
  };
  const panelItems: Array<{
    id: string;
    label: string;
    category: PanelCategory;
    icon: React.FC<{ className?: string }>;
    color: string;
    isPlugin?: boolean;
  }> = [
    ...PANEL_REGISTRY.filter(
      (p): p is (typeof PANEL_REGISTRY)[number] & { id: ModPanelId } =>
        p.id !== 'settings' && p.includeInDockMenu && (!p.modId || Boolean(modDockActive[p.modId]))
    ).map((p) => {
      const meta = DOCK_ICON_MAP[p.id] ?? { icon: LayoutGrid, color: 'text-zinc-300' };
      return {
        id: p.id,
        label: p.dockLabel,
        category: p.category,
        icon: meta.icon,
        color: meta.color,
      };
    }),
    ...runtimePluginPanels.map((p) => {
      const cat = (p.category as PanelCategory) || 'Team';
      const validCat: PanelCategory = DOCK_GROUP_ORDER.some((g) => g.categories.includes(cat))
        ? cat
        : 'Team';
      return {
        id: p.id,
        label: p.dockLabel || p.title,
        category: validCat,
        icon: Puzzle,
        color: 'text-amber-300',
        isPlugin: true,
      };
    }),
  ];

  const activeProfile = profiles.find((p) => p.id === activeProfileId);
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const autoHideActive = theme.autoHideHeader && !panelsOpen && !profilesOpen;

  return (
    <div
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
      }}
      className="group relative z-30 space-y-2"
    >
      <div
        style={{
          backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
          borderColor: theme.showBorders ? `${theme.borderColor}66` : 'transparent',
          boxShadow: noBg ? 'none' : '0 10px 28px rgba(0, 0, 0, 0.45)',
        }}
        className={`flex flex-nowrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 transition-opacity duration-200 ${
          isElectron ? 'drag-region' : ''
        } ${autoHideActive ? 'opacity-20 hover:opacity-100 group-hover:opacity-100' : 'opacity-100'}`}
      >
        {/* Left: FS Logo + Compact Live Status Pill */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <FsLogoMark />
          <div
            title={statusText}
            style={{
              color: theme.textColor || '#f4f4f5',
              borderColor: 'rgba(255,255,255,0.09)',
              textShadow,
            }}
            className="inline-flex items-center gap-1.5 min-w-0 truncate rounded-md border bg-[#161922]/85 px-2.5 py-1 text-[11px] font-semibold tracking-tight"
          >
            <span
              style={{ backgroundColor: statusDotColor }}
              className="h-2 w-2 rounded-full shrink-0"
            />
            <span className="truncate">{statusLabel}</span>
          </div>
        </div>

        {/* Right: Grouped Panels, Profile Switch, & Essential Dock Controls */}
        <div className="flex items-center gap-1.5 no-drag shrink-0">
          {availableUpdateVersion && (
            <button
              type="button"
              onClick={onOpenSettingsHub}
              title={`New update v${availableUpdateVersion} available — click to download & install through the HUD`}
              className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-orange-400/50 bg-orange-500/15 px-2 py-1 text-[11px] font-bold text-orange-200 hover:bg-orange-500/25 transition shrink-0"
            >
              <span>Update v{availableUpdateVersion}</span>
            </button>
          )}

          {/* Grouped Panels Dropdown */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => {
                const nextOpen = !panelsOpen;
                if (nextOpen) onRefreshPluginPanels?.();
                setMenuOpen(nextOpen);
              }}
              className={`cursor-pointer inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                panelsOpen
                  ? 'border-pink-500/60 bg-pink-500/15 text-pink-100'
                  : 'border-white/10 bg-[#1e222d]/90 text-zinc-200 hover:border-pink-500/40 hover:bg-[#252a38]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 text-pink-400" />
              <span>Panels</span>
              <ChevronDown className="h-3 w-3 text-zinc-400" />
            </button>

            {panelsOpen && (
              <div className="fs-scroll absolute right-0 mt-2 w-72 max-h-[450px] overflow-y-auto rounded-xl border border-pink-500/35 bg-[#0e1015]/98 p-2 shadow-2xl z-50 space-y-2">
                {DOCK_GROUP_ORDER.map((group) => {
                  const items = panelItems.filter((item) => group.categories.includes(item.category));
                  if (items.length === 0) return null;
                  return (
                    <div key={group.key} className="space-y-0.5">
                      <div className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-orange-400/90">
                        {group.title}
                      </div>
                      {items.map((item) => {
                        const Icon = item.icon;
                        const isOpen = item.isPlugin
                          ? Boolean(openPluginPanels[item.id])
                          : Boolean(openPanels[item.id as ModPanelId]);
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => {
                              if (item.isPlugin) {
                                onTogglePluginPanel?.(item.id);
                              } else {
                                onTogglePanel(item.id as ModPanelId, false);
                              }
                              setMenuOpen(false);
                            }}
                            className="cursor-pointer flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] transition"
                          >
                            <span className="inline-flex items-center gap-2 truncate pr-2">
                              <Icon className={`h-3.5 w-3.5 shrink-0 ${item.color}`} />
                              <span className="truncate">{item.label}</span>
                            </span>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold ${
                                isOpen
                                  ? 'bg-pink-500/20 text-pink-300 border border-pink-500/35'
                                  : 'bg-white/[0.05] text-zinc-500'
                              }`}
                            >
                              {isOpen ? 'OPEN' : 'OFF'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Profile Quick-Switch Pill (Electron) */}
          {isElectron && profiles.length > 0 && (
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileDropdownOpen(!profilesOpen)}
                title="Switch HUD Layout Profile"
                className={`cursor-pointer inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition max-w-[136px] ${
                  profilesOpen
                    ? 'border-orange-400/60 bg-orange-500/15 text-orange-100'
                    : 'border-white/10 bg-[#1e222d]/90 text-zinc-200 hover:border-orange-400/40 hover:bg-[#252a38]'
                }`}
              >
                <Layers className="h-3.5 w-3.5 text-orange-400 shrink-0" />
                <span className="truncate">{activeProfile?.name || 'Profile'}</span>
                <ChevronDown className="h-3 w-3 text-zinc-400 shrink-0" />
              </button>

              {profilesOpen && (
                <div className="fs-scroll absolute right-0 mt-2 w-60 max-h-[260px] overflow-y-auto rounded-xl border border-orange-500/35 bg-[#0e1015]/98 p-1.5 shadow-2xl z-50 space-y-0.5">
                  <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-[0.1em] text-orange-400">
                    Layout Profiles
                  </div>
                  {profiles.map((p) => {
                    const isActive = p.id === activeProfileId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setProfileDropdownOpen(false);
                          void window.electronOverlay?.activateProfile?.(p.id);
                        }}
                        className={`cursor-pointer flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                          isActive
                            ? 'bg-pink-500/15 text-pink-200 border border-pink-500/35'
                            : 'text-zinc-200 hover:bg-white/[0.06]'
                        }`}
                      >
                        <span className="truncate pr-2">{p.name}</span>
                        <span className="shrink-0 text-[10px] font-mono-tabular text-zinc-400">
                          {p.openPanels.length}p
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Hide / Show Open Panels */}
          <button
            type="button"
            onClick={onTogglePanelsHidden}
            title={panelsHidden ? 'Show Open Panels' : 'Hide Open Panels'}
            className={`cursor-pointer inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
              panelsHidden
                ? 'border-orange-400/55 bg-orange-500/15 text-orange-200'
                : 'border-white/10 bg-[#1e222d]/90 text-zinc-200 hover:border-orange-400/40 hover:bg-[#252a38]'
            }`}
          >
            {panelsHidden ? (
              <Eye className="h-3.5 w-3.5 text-orange-400" />
            ) : (
              <EyeOff className="h-3.5 w-3.5 text-orange-400" />
            )}
            <span>{panelsHidden ? 'Show' : 'Hide'}</span>
          </button>

          {/* Unified Settings */}
          <button
            type="button"
            onClick={onOpenSettingsHub}
            title="Settings (Zwift Account, Appearance, Windows & Profiles)"
            className={`cursor-pointer inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
              settingsOpen
                ? 'border-pink-500/60 bg-pink-500/15 text-pink-100'
                : 'border-white/10 bg-[#1e222d]/90 text-zinc-200 hover:border-pink-500/40 hover:bg-[#252a38]'
            }`}
          >
            <Settings className="h-3.5 w-3.5 text-pink-400" />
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
            className={`cursor-pointer flex h-8 w-8 items-center justify-center rounded-lg border transition ${
              prefs.voiceCallouts
                ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                : 'border-white/10 bg-[#1e222d]/90 text-zinc-400 hover:border-white/20 hover:text-zinc-200'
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
            className="cursor-pointer flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#1e222d]/90 text-orange-300 hover:border-orange-400/45 hover:bg-orange-500/10 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          {/* Click-Through Lock */}
          {isElectron && (
            <button
              type="button"
              onClick={onToggleClickThrough}
              title="Click-Through Lock (Ctrl+Shift+L)"
              className={`cursor-pointer flex h-8 w-8 items-center justify-center rounded-lg border transition ${
                clickThrough
                  ? 'border-orange-400 bg-orange-500/20 text-orange-300'
                  : 'border-white/10 bg-[#1e222d]/90 text-zinc-400 hover:border-orange-400/40 hover:text-orange-200'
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
              className="cursor-pointer flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#1e222d]/90 text-zinc-400 hover:border-white/20 hover:text-zinc-100 transition"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
          )}

          {/* Power / Quit */}
          <button
            type="button"
            onClick={onQuit}
            title={isElectron ? 'Close Fudging Slacker Hud' : 'Open Settings'}
            className="cursor-pointer flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#1e222d]/90 text-zinc-400 hover:border-red-400/45 hover:bg-red-500/15 hover:text-red-300 transition"
          >
            <Power className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <CornerResizeGrip standaloneWindow={isElectron} visible minWidth={740} minHeight={68} />
    </div>
  );
};

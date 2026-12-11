import React, { useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  LayoutGrid,
  Lock,
  Map as MapIcon,
  Minus,
  Power,
  Settings,
  Star,
  Unlock,
  Users,
} from 'lucide-react';

export type ModPanelId = 'livedata' | 'vs' | 'route' | 'nearby';

interface FudgingSlackersDockProps {
  statusText: string;
  openPanels: Record<ModPanelId, boolean>;
  panelsHidden: boolean;
  alwaysOnTop: boolean;
  clickThrough: boolean;
  showSettings: boolean;
  isElectron: boolean;
  onTogglePanel: (panel: ModPanelId, openSettings?: boolean) => void;
  onTogglePanelsHidden: () => void;
  onToggleSettings: () => void;
  onOpenAuthModal: () => void;
  onTogglePin: () => void;
  onToggleClickThrough: () => void;
  onMinimize: () => void;
  onQuit: () => void;
}

export const FsLogoMark: React.FC<{ size?: 'sm' | 'md' }> = ({ size = 'md' }) => {
  const textCls = size === 'sm' ? 'text-lg' : 'text-2xl';
  const subCls = size === 'sm' ? 'text-[8px]' : 'text-[10px]';
  return (
    <div className="inline-flex items-center gap-2 select-none">
      <span
        className={`${textCls} font-black italic tracking-tighter leading-none text-[#ff1f8e]`}
        style={{ textShadow: '0 0 12px rgba(255,31,142,0.8), 0 0 22px rgba(255,31,142,0.45)' }}
      >
        FS
      </span>
      <div className={`flex flex-col leading-[1.05] font-extrabold tracking-[0.06em] text-white uppercase ${subCls}`}>
        <span>SLACKER</span>
        <span>HUD</span>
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
  showSettings,
  isElectron,
  onTogglePanel,
  onTogglePanelsHidden,
  onToggleSettings,
  onOpenAuthModal,
  onTogglePin,
  onToggleClickThrough,
  onMinimize,
  onQuit,
}) => {
  const [panelsOpen, setPanelsOpen] = useState(false);

  const panelItems: Array<{
    id: ModPanelId;
    label: string;
    icon: React.FC<{ className?: string }>;
    color: string;
  }> = [
    { id: 'livedata', label: 'Live Data Strip', icon: Activity, color: 'text-pink-400' },
    { id: 'vs', label: 'VS Head-to-Head Pill', icon: ArrowLeftRight, color: 'text-amber-400' },
    { id: 'route', label: 'Elevation & Sprints Strip', icon: MapIcon, color: 'text-pink-300' },
    { id: 'nearby', label: 'Nearby Riders', icon: Users, color: 'text-emerald-400' },
  ];

  return (
    <div
      className={`relative z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-pink-500/75 bg-[#120616]/95 px-3.5 py-2 shadow-[0_0_20px_rgba(236,72,153,0.28)] ${
        isElectron ? 'drag-region' : ''
      }`}
    >
      {/* Left: FS Logo + Relay Status */}
      <div className="flex items-center gap-3 min-w-0">
        <FsLogoMark />
        <div
          title={statusText}
          className="hidden sm:block max-w-[230px] truncate rounded bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 text-xs font-bold tracking-tight text-amber-400"
        >
          {statusText}
        </div>
      </div>

      {/* Right: Panels Menu + Controls */}
      <div className="flex items-center gap-1.5 no-drag flex-wrap">
        {/* Panels Dropdown */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setPanelsOpen((o) => !o)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-400/90 bg-[#191020] px-3 text-xs font-bold text-amber-400 shadow-[0_0_12px_rgba(245,183,0,0.22)] hover:bg-amber-500/10 transition"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>Panels</span>
            <ChevronDown className="h-3 w-3" />
          </button>

          {panelsOpen && (
            <div className="absolute right-0 mt-2 w-64 rounded-xl border border-pink-500/50 bg-[#130819] p-1.5 shadow-2xl z-50 space-y-0.5">
              {panelItems.map((item) => {
                const Icon = item.icon;
                const isOpen = openPanels[item.id];
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onTogglePanel(item.id, false);
                      setPanelsOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold text-zinc-100 hover:bg-pink-500/15 transition"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Icon className={`h-3.5 w-3.5 ${item.color}`} />
                      {item.label}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-mono-tabular ${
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
                  onTogglePanel('livedata', true);
                  setPanelsOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-amber-500/15 hover:text-amber-300 transition"
              >
                <Settings className="h-3.5 w-3.5 text-amber-400" />
                Live Data Settings
              </button>

              <button
                type="button"
                onClick={() => {
                  onTogglePanel('route', true);
                  setPanelsOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-pink-500/15 hover:text-pink-300 transition"
              >
                <Settings className="h-3.5 w-3.5 text-pink-400" />
                Elevation &amp; Sprints Settings
              </button>
            </div>
          )}
        </div>

        {/* Hide / Show Panels */}
        <button
          type="button"
          onClick={onTogglePanelsHidden}
          title={panelsHidden ? 'Show Panels' : 'Hide Panels'}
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

        {/* Settings */}
        <button
          type="button"
          onClick={onToggleSettings}
          title="Chase & Slider Settings"
          className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
            showSettings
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
          title={isElectron ? 'Close FS Slacker HUD' : 'Connection Settings'}
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-pink-500/45 bg-[#1b0b1e] text-orange-400 hover:border-red-500 hover:text-red-400 transition"
        >
          <Power className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};

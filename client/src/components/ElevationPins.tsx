import React from 'react';
import { X } from 'lucide-react';

export type PinStyleId =
  | 'teardrop'
  | 'round-pin'
  | 'map-ring'
  | 'lollipop'
  | 'gauge-pin'
  | 'slant-pin'
  | 'balloon'
  | 'star'
  | 'bottle'
  | 'ring-stick'
  | 'hex-pin'
  | 'heart'
  | 'bolt'
  | 'flame'
  | 'leaf'
  | 'fs-logo';

export interface PinSettings {
  pinSize: number; // 0.5..2.5 (default 1)
  colorByCategory: boolean;
  showMyPin: boolean;
  myPinColor: string;
  showTeamMembers: boolean;
  teamColor: string;
  teamTagFilter: string;
  showMarkedRiders: boolean;
  markedColor: string;
  showFollowing: boolean;
  followingColor: string;
  showRobopacers: boolean;
  robopacerShowGap: boolean;
  showLeadersSweepers: boolean;
  showAllRiders: boolean;
  emphasizeRiders: boolean;
  emphasizeFilter: string;
  emphasizeShowDistanceGap: boolean;
  emphasizeShowTimeGap: boolean;
  badgeBgOpacity: number;
  pinStyle: PinStyleId;
  useCustomPin: boolean;
  customPinValue: string;
}

export const DEFAULT_PIN_SETTINGS: PinSettings = {
  pinSize: 1,
  colorByCategory: false,
  showMyPin: true,
  myPinColor: '#ff1f8e',
  showTeamMembers: true,
  teamColor: '#f5b700',
  teamTagFilter: '(FS)',
  showMarkedRiders: true,
  markedColor: '#c084fc',
  showFollowing: false,
  followingColor: '#ff1f8e',
  showRobopacers: false,
  robopacerShowGap: false,
  showLeadersSweepers: false,
  showAllRiders: true,
  emphasizeRiders: false,
  emphasizeFilter: '',
  emphasizeShowDistanceGap: false,
  emphasizeShowTimeGap: false,
  badgeBgOpacity: 0.5,
  pinStyle: 'bolt',
  useCustomPin: false,
  customPinValue: '',
};

const PINS_STORAGE_KEY = 'fs-elevation-pins-v1';

export function loadPinSettings(): PinSettings {
  try {
    const raw = localStorage.getItem(PINS_STORAGE_KEY);
    if (!raw) return DEFAULT_PIN_SETTINGS;
    return { ...DEFAULT_PIN_SETTINGS, ...(JSON.parse(raw) as Partial<PinSettings>) };
  } catch {
    return DEFAULT_PIN_SETTINGS;
  }
}

export function savePinSettings(settings: PinSettings): void {
  try {
    localStorage.setItem(PINS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export const PIN_STYLES: Array<{ id: PinStyleId; label: string }> = [
  { id: 'teardrop', label: 'Teardrop' },
  { id: 'round-pin', label: 'Round Pin' },
  { id: 'map-ring', label: 'Map Ring' },
  { id: 'lollipop', label: 'Lollipop' },
  { id: 'gauge-pin', label: 'Compass' },
  { id: 'slant-pin', label: 'Pushpin' },
  { id: 'balloon', label: 'Balloon' },
  { id: 'star', label: 'Star' },
  { id: 'bottle', label: 'Bidon' },
  { id: 'ring-stick', label: 'Target' },
  { id: 'hex-pin', label: 'Hex' },
  { id: 'heart', label: 'Heart' },
  { id: 'bolt', label: 'Lightning' },
  { id: 'flame', label: 'Flame' },
  { id: 'leaf', label: 'Leaf' },
  { id: 'fs-logo', label: 'FS Logo' },
];

export function getCategoryColor(pen: string, wkg: number | null): string {
  const clean = (pen || '').replace(/^PEN\s+/i, '').trim().toUpperCase();
  if (clean === 'A' || clean === 'A+') return '#ef4444';
  if (clean === 'B') return '#22c55e';
  if (clean === 'C') return '#38bdf8';
  if (clean === 'D') return '#eab308';
  if (clean === 'E') return '#a855f7';
  if (wkg !== null) {
    if (wkg >= 4.0) return '#ef4444';
    if (wkg >= 3.2) return '#22c55e';
    if (wkg >= 2.5) return '#38bdf8';
    return '#eab308';
  }
  return '#d4d4d8';
}

export const PinGlyph: React.FC<{
  styleId: PinStyleId;
  color: string;
  sizePx?: number;
  strokeColor?: string;
  customValue?: string;
  useCustom?: boolean;
}> = ({
  styleId,
  color,
  sizePx = 22,
  strokeColor = '#111111',
  customValue,
  useCustom = false,
}) => {
  if (useCustom && customValue?.trim()) {
    const val = customValue.trim();
    if (/^https?:\/\//i.test(val)) {
      return (
        <img
          src={val}
          alt="pin"
          style={{ width: sizePx, height: sizePx }}
          className="object-contain drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
          draggable={false}
        />
      );
    }
    return (
      <span
        style={{
          fontSize: `${Math.round(sizePx * 0.85)}px`,
          color,
          textShadow: '0 1px 4px rgba(0,0,0,0.95)',
        }}
        className="leading-none font-black select-none"
      >
        {val.slice(0, 4)}
      </span>
    );
  }

  if (styleId === 'fs-logo') {
    const iconDim = Math.max(14, Math.round(sizePx * 0.78));
    const stemH = Math.max(5, Math.round(sizePx * 0.28));
    return (
      <div className="flex flex-col items-center leading-none">
        <div
          style={{
            width: iconDim,
            height: iconDim,
            borderColor: color,
            boxShadow: `0 0 8px ${color}aa`,
          }}
          className="rounded-full border-[1.5px] bg-[#120616]/90 p-[1.5px] flex items-center justify-center overflow-hidden"
        >
          <img
            src="/fs-logo.png"
            alt="FS"
            draggable={false}
            className="h-full w-full object-contain"
          />
        </div>
        <div
          style={{
            height: stemH,
            backgroundColor: color,
          }}
          className="w-[2px] rounded-b-full shadow-[0_1px_2px_rgba(0,0,0,0.9)]"
        />
      </div>
    );
  }

  return (
    <svg
      viewBox="0 0 24 32"
      style={{ width: Math.round(sizePx * 0.78), height: sizePx }}
      className="overflow-visible drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]"
    >
      {styleId === 'teardrop' && (
        <path
          d="M12 31 C12 31 21 19 21 12 A9 9 0 1 0 3 12 C3 19 12 31 12 31 Z"
          fill={color}
          stroke={strokeColor}
          strokeWidth="1.5"
        />
      )}
      {styleId === 'round-pin' && (
        <>
          <line x1="12" y1="15" x2="12" y2="31" stroke={strokeColor} strokeWidth="2.2" />
          <circle cx="12" cy="10" r="6.5" fill={color} stroke={strokeColor} strokeWidth="1.5" />
        </>
      )}
      {styleId === 'map-ring' && (
        <>
          <path
            d="M12 31 C12 31 20 19.5 20 12.5 A8 8 0 1 0 4 12.5 C4 19.5 12 31 12 31 Z"
            fill={color}
            stroke={strokeColor}
            strokeWidth="1.5"
          />
          <circle cx="12" cy="12" r="3.5" fill="#ffffff" stroke={strokeColor} strokeWidth="1" />
        </>
      )}
      {styleId === 'lollipop' && (
        <>
          <rect x="10.2" y="14" width="3.6" height="16" rx="1.5" fill={color} stroke={strokeColor} strokeWidth="1.3" />
          <circle cx="12" cy="10" r="6" fill={color} stroke={strokeColor} strokeWidth="1.5" />
          <circle cx="10.2" cy="8.5" r="1.8" fill="#ffffff" opacity="0.8" />
        </>
      )}
      {styleId === 'gauge-pin' && (
        <>
          <line x1="12" y1="18" x2="12" y2="31" stroke={color} strokeWidth="3" />
          <line x1="12" y1="18" x2="12" y2="31" stroke={strokeColor} strokeWidth="1" />
          <circle cx="12" cy="11" r="7.5" fill={color} stroke={strokeColor} strokeWidth="1.5" />
          <circle cx="12" cy="11" r="4.8" fill="#ffffff" stroke={strokeColor} strokeWidth="1" />
          <line x1="12" y1="11" x2="15" y2="8.5" stroke={strokeColor} strokeWidth="1.5" />
        </>
      )}
      {styleId === 'slant-pin' && (
        <>
          <line x1="12" y1="17" x2="12" y2="31" stroke={strokeColor} strokeWidth="2" />
          <circle cx="12" cy="10" r="7.5" fill={color} stroke={strokeColor} strokeWidth="1.5" />
          <circle cx="9.5" cy="7.5" r="2" fill="#ffffff" opacity="0.7" />
        </>
      )}
      {styleId === 'balloon' && (
        <>
          <line x1="12" y1="20" x2="12" y2="31" stroke={strokeColor} strokeWidth="1.6" />
          <ellipse cx="12" cy="11.5" rx="7.5" ry="8.5" fill={color} stroke={strokeColor} strokeWidth="1.5" />
        </>
      )}
      {styleId === 'star' && (
        <>
          <line x1="12" y1="19" x2="12" y2="31" stroke={color} strokeWidth="3" />
          <line x1="12" y1="19" x2="12" y2="31" stroke={strokeColor} strokeWidth="1" />
          <polygon
            points="12,2 14.9,8.5 22,9.2 16.6,13.9 18.2,21 12,17.2 5.8,21 7.4,13.9 2,9.2 9.1,8.5"
            fill={color}
            stroke={strokeColor}
            strokeWidth="1.4"
          />
        </>
      )}
      {styleId === 'bottle' && (
        <>
          <rect x="8" y="8" width="8" height="22" rx="3" fill={color} stroke={strokeColor} strokeWidth="1.5" />
          <rect x="9.5" y="4" width="5" height="4" rx="1" fill="#ffffff" stroke={strokeColor} strokeWidth="1.2" />
          <rect x="8.8" y="13" width="6.4" height="5" fill="#ffffff" opacity="0.85" />
        </>
      )}
      {styleId === 'ring-stick' && (
        <>
          <rect x="10.4" y="17" width="3.2" height="14" rx="1" fill={color} stroke={strokeColor} strokeWidth="1.2" />
          <circle cx="12" cy="11" r="7" fill={color} stroke={strokeColor} strokeWidth="1.5" />
          <circle cx="12" cy="11" r="3.4" fill="#ffffff" stroke={strokeColor} strokeWidth="1.1" />
        </>
      )}
      {styleId === 'hex-pin' && (
        <>
          <line x1="12" y1="17" x2="12" y2="31" stroke={color} strokeWidth="2.8" />
          <line x1="12" y1="17" x2="12" y2="31" stroke={strokeColor} strokeWidth="1" />
          <polygon
            points="12,3 19,7 19,15 12,19 5,15 5,7"
            fill={color}
            stroke={strokeColor}
            strokeWidth="1.4"
          />
        </>
      )}
      {styleId === 'heart' && (
        <>
          <line x1="12" y1="18" x2="12" y2="31" stroke={color} strokeWidth="2.8" />
          <line x1="12" y1="18" x2="12" y2="31" stroke={strokeColor} strokeWidth="1" />
          <path
            d="M12 18.5 C12 18.5 4 13.2 4 8.5 A4.2 4.2 0 0 1 12 6.5 A4.2 4.2 0 0 1 20 8.5 C20 13.2 12 18.5 12 18.5 Z"
            fill={color}
            stroke={strokeColor}
            strokeWidth="1.4"
          />
        </>
      )}
      {styleId === 'bolt' && (
        <>
          <line x1="12" y1="21" x2="12" y2="31" stroke={strokeColor} strokeWidth="1.8" />
          <polygon
            points="14.5,2 4.5,14.5 11.2,14.5 8.8,24 19.5,11 12.8,11"
            fill={color}
            stroke={strokeColor}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </>
      )}
      {styleId === 'flame' && (
        <>
          <line x1="12" y1="20" x2="12" y2="31" stroke={strokeColor} strokeWidth="1.8" />
          <path
            d="M12 2 C15 6.5 19 9.5 19 14.5 A7 7 0 0 1 5 14.5 C5 10.5 7.8 8.2 9.2 6 C9.4 8.5 11 9.5 11.2 9.5 C10.8 6.5 11.2 4.2 12 2 Z"
            fill={color}
            stroke={strokeColor}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </>
      )}
      {styleId === 'leaf' && (
        <>
          <line x1="12" y1="19" x2="12" y2="31" stroke={strokeColor} strokeWidth="1.8" />
          <polygon
            points="12,2 14,7 19,6 16,11 21,13 15.5,16 16.5,19 12,17.5 7.5,19 8.5,16 3,13 8,11 5,6 10,7"
            fill={color}
            stroke={strokeColor}
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
};

interface PinsSettingsPanelProps {
  pins: PinSettings;
  useGroupsView: boolean;
  onUpdatePins: <K extends keyof PinSettings>(key: K, val: PinSettings[K]) => void;
  onToggleGroupsView: (val: boolean) => void;
  onResetPins: () => void;
  onClose: () => void;
}

export const PinsSettingsPanel: React.FC<PinsSettingsPanelProps> = ({
  pins,
  useGroupsView,
  onUpdatePins,
  onToggleGroupsView,
  onResetPins,
  onClose,
}) => {
  return (
    <div className="border-t border-pink-500/35 bg-[#120616]/98 text-zinc-100 text-xs overflow-y-auto max-h-[520px]">
      {/* Header */}
      <div className="sticky top-0 z-10 flex items-center justify-between bg-gradient-to-r from-[#240a30] via-[#1b0824] to-[#240a30] px-4 py-2 border-b border-pink-500/35">
        <div className="flex items-center gap-2">
          <img src="/fs-logo.png" alt="FS" className="h-4 w-4 object-contain" />
          <span className="font-bold text-sm text-amber-300 tracking-wide">Pins - Settings</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onResetPins}
            className="rounded border border-pink-500/40 bg-pink-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-pink-200 hover:bg-pink-500/25"
          >
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-pink-300 hover:bg-pink-500/20 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-2.5 max-w-2xl">
        {/* Pin size */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="font-semibold">Pin size:</span>
          <div className="flex items-center gap-2 max-w-xs">
            <input
              type="range"
              min={0.5}
              max={2.5}
              step={0.1}
              value={pins.pinSize}
              onChange={(e) => onUpdatePins('pinSize', Number(e.target.value))}
              className="flex-1 accent-pink-500"
            />
            <input
              type="number"
              step={0.1}
              min={0.5}
              max={2.5}
              value={pins.pinSize}
              onChange={(e) => onUpdatePins('pinSize', Math.max(0.5, Number(e.target.value)))}
              className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer">
          <span className="font-semibold">Color pins by category:</span>
          <input
            type="checkbox"
            checked={pins.colorByCategory}
            onChange={(e) => onUpdatePins('colorByCategory', e.target.checked)}
            className="h-4 w-4 accent-pink-500"
          />
        </label>

        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer">
          <span className="font-semibold">Use groups view</span>
          <input
            type="checkbox"
            checked={useGroupsView}
            onChange={(e) => onToggleGroupsView(e.target.checked)}
            className="h-4 w-4 accent-pink-500"
          />
        </label>

        <hr className="border-white/15" />

        <div className="font-bold text-zinc-200">Pins to show</div>

        {/* My pin */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- My pin:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.showMyPin}
              onChange={(e) => onUpdatePins('showMyPin', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <input
              type="color"
              value={pins.myPinColor}
              onChange={(e) => onUpdatePins('myPinColor', e.target.value)}
              className="h-6 w-11 rounded border border-white/30 cursor-pointer"
            />
            <input
              type="text"
              value={pins.myPinColor}
              onChange={(e) => onUpdatePins('myPinColor', e.target.value)}
              className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        {/* Team members */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- Team members:</span>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="checkbox"
              checked={pins.showTeamMembers}
              onChange={(e) => onUpdatePins('showTeamMembers', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <input
              type="color"
              value={pins.teamColor}
              onChange={(e) => onUpdatePins('teamColor', e.target.value)}
              className="h-6 w-11 rounded border border-white/30 cursor-pointer"
            />
            <input
              type="text"
              value={pins.teamColor}
              onChange={(e) => onUpdatePins('teamColor', e.target.value)}
              className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
            <input
              type="text"
              value={pins.teamTagFilter}
              onChange={(e) => onUpdatePins('teamTagFilter', e.target.value)}
              placeholder="Team tag e.g. (FS), [FS]"
              className="flex-1 min-w-[140px] rounded bg-white px-2.5 py-0.5 text-xs text-zinc-900"
            />
          </div>
        </div>

        {/* Marked riders */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- Marked riders:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.showMarkedRiders}
              onChange={(e) => onUpdatePins('showMarkedRiders', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <input
              type="color"
              value={pins.markedColor}
              onChange={(e) => onUpdatePins('markedColor', e.target.value)}
              className="h-6 w-11 rounded border border-white/30 cursor-pointer"
            />
            <input
              type="text"
              value={pins.markedColor}
              onChange={(e) => onUpdatePins('markedColor', e.target.value)}
              className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        {/* Riders I follow */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- Riders I follow:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.showFollowing}
              onChange={(e) => onUpdatePins('showFollowing', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <input
              type="color"
              value={pins.followingColor}
              onChange={(e) => onUpdatePins('followingColor', e.target.value)}
              className="h-6 w-11 rounded border border-white/30 cursor-pointer"
            />
            <input
              type="text"
              value={pins.followingColor}
              onChange={(e) => onUpdatePins('followingColor', e.target.value)}
              className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        {/* Robopacers */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-200">- Robopacers:</span>
          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={pins.showRobopacers}
              onChange={(e) => onUpdatePins('showRobopacers', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-zinc-300">
              <span>show gap</span>
              <input
                type="checkbox"
                checked={pins.robopacerShowGap}
                onChange={(e) => onUpdatePins('robopacerShowGap', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>
          </div>
        </div>

        {/* Leaders/sweepers */}
        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer">
          <span className="text-zinc-200">- Leaders/sweepers:</span>
          <input
            type="checkbox"
            checked={pins.showLeadersSweepers}
            onChange={(e) => onUpdatePins('showLeadersSweepers', e.target.checked)}
            className="h-4 w-4 accent-pink-500"
          />
        </label>

        {/* All riders */}
        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer">
          <span className="text-zinc-200">- All riders:</span>
          <input
            type="checkbox"
            checked={pins.showAllRiders}
            onChange={(e) => onUpdatePins('showAllRiders', e.target.checked)}
            className="h-4 w-4 accent-pink-500"
          />
        </label>

        {/* Emphasize riders */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="font-semibold">Emphasize riders:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.emphasizeRiders}
              onChange={(e) => onUpdatePins('emphasizeRiders', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <input
              type="text"
              value={pins.emphasizeFilter}
              onChange={(e) => onUpdatePins('emphasizeFilter', e.target.value)}
              placeholder="Comma-separated names or tags..."
              className="flex-1 rounded bg-white px-2.5 py-0.5 text-xs text-zinc-900"
            />
          </div>
        </div>

        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-400">
          <span>- show distance gap:</span>
          <input
            type="checkbox"
            disabled={!pins.emphasizeRiders}
            checked={pins.emphasizeShowDistanceGap}
            onChange={(e) => onUpdatePins('emphasizeShowDistanceGap', e.target.checked)}
            className="h-4 w-4 accent-pink-500 disabled:opacity-40"
          />
        </label>

        <label className="grid grid-cols-[190px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-400">
          <span>- show time gap:</span>
          <input
            type="checkbox"
            disabled={!pins.emphasizeRiders}
            checked={pins.emphasizeShowTimeGap}
            onChange={(e) => onUpdatePins('emphasizeShowTimeGap', e.target.checked)}
            className="h-4 w-4 accent-pink-500 disabled:opacity-40"
          />
        </label>

        <div className="grid grid-cols-[190px_1fr] items-center gap-2">
          <span className="text-zinc-300">Background opacity:</span>
          <div className="flex items-center gap-2 max-w-xs">
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={pins.badgeBgOpacity}
              onChange={(e) => onUpdatePins('badgeBgOpacity', Number(e.target.value))}
              className="flex-1 accent-pink-500"
            />
            <input
              type="number"
              step={0.05}
              min={0}
              max={1}
              value={pins.badgeBgOpacity}
              onChange={(e) => onUpdatePins('badgeBgOpacity', Number(e.target.value))}
              className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
            />
          </div>
        </div>

        <hr className="border-white/15" />

        {/* Choose your pin style — 15 selectable pin icons (Photo 1 exact row) */}
        <div className="space-y-2">
          <div className="font-semibold text-zinc-200">Choose your pin style</div>
          <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
            {PIN_STYLES.map((st) => {
              const selected = pins.pinStyle === st.id && !pins.useCustomPin;
              return (
                <button
                  key={st.id}
                  type="button"
                  title={st.label}
                  onClick={() => {
                    onUpdatePins('useCustomPin', false);
                    onUpdatePins('pinStyle', st.id);
                  }}
                  className={`flex h-11 items-center justify-center rounded bg-white p-1 transition ${
                    selected
                      ? 'ring-2 ring-red-500 shadow-[0_0_10px_rgba(239,68,68,0.65)] scale-105'
                      : 'opacity-90 hover:opacity-100 hover:ring-1 hover:ring-sky-400'
                  }`}
                >
                  <PinGlyph styleId={st.id} color={pins.myPinColor || '#ff430e'} sizePx={28} />
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom pin */}
        <div className="grid grid-cols-[190px_1fr] items-center gap-2 pt-1">
          <span className="font-semibold">Custom pin:</span>
          <div className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pins.useCustomPin}
              onChange={(e) => onUpdatePins('useCustomPin', e.target.checked)}
              className="h-4 w-4 accent-pink-500"
            />
            <input
              type="text"
              value={pins.customPinValue}
              onChange={(e) => onUpdatePins('customPinValue', e.target.value)}
              placeholder="Emoji (e.g. ⚡🔥) or image URL..."
              className="flex-1 rounded bg-white px-2.5 py-0.5 text-xs text-zinc-900"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

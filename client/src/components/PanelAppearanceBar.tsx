import React, { useState } from 'react';
import { Pin, PinOff, RotateCcw } from 'lucide-react';
import { THEME_PRESETS, type PanelTheme } from '../utils/panelTheme';
import { FontSizeOverrideSelect } from './WindowContextMenu';

export const FS_COLOR_SWATCHES = [
  '#0e1015', // FS Charcoal
  '#120616', // FS Midnight
  '#240a30', // FS Deep Plum
  '#ff1f8e', // FS Hot Magenta
  '#ec4899', // Neon Pink
  '#d946ef', // Electric Fuchsia
  '#a855f7', // Cyber Violet
  '#f5b700', // FS Gold
  '#fbbf24', // Warm Amber
  '#f97316', // Flame Orange
  '#ef4444', // Race Red
  '#22c55e', // Sprint Green
  '#14b8a6', // Feather Teal
  '#06b6d4', // Aero Cyan
  '#38bdf8', // Sky Blue
  '#ffffff', // Crisp White
  '#000000', // Pure Black
] as const;

/**
 * Compact 1-click Palette Bar that pairs any color setting with FS color swatches + native picker.
 */
export const ColorPaletteInput: React.FC<{
  value: string;
  onChange: (hex: string) => void;
  label?: string;
  compact?: boolean;
}> = ({ value, onChange, label }) => {
  return (
    <div className="inline-flex flex-wrap items-center gap-1.5">
      {label && (
        <span className="text-[10px] font-semibold uppercase text-zinc-300">{label}</span>
      )}
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-5 w-6 rounded border border-pink-500/45 bg-transparent cursor-pointer shrink-0"
      />
      <div className="inline-flex flex-wrap items-center gap-1">
        {FS_COLOR_SWATCHES.slice(0, 10).map((hex) => (
          <button
            key={hex}
            type="button"
            onClick={() => onChange(hex)}
            title={hex}
            style={{ backgroundColor: hex }}
            className={`cursor-pointer h-3.5 w-3.5 rounded-full border transition hover:scale-115 ${
              value.toLowerCase() === hex.toLowerCase()
                ? 'border-white ring-2 ring-amber-400'
                : 'border-white/30'
            }`}
          />
        ))}
      </div>
    </div>
  );
};

interface PanelAppearanceBarProps {
  theme: PanelTheme;
  onChange: (patch: Partial<PanelTheme>) => void;
  onReset: () => void;
  borderLabel?: string;
  accentLabel?: string;
  showAutoHideToggle?: boolean;
  showBordersToggle?: boolean;
  showTopBarToggle?: boolean;
  alwaysOnTop?: boolean;
  onTogglePin?: () => void;
}

export const PanelAppearanceBar: React.FC<PanelAppearanceBarProps> = ({
  theme,
  onChange,
  onReset,
  borderLabel = 'Line',
  accentLabel = 'Accent',
  showAutoHideToggle = false,
  showBordersToggle = true,
  showTopBarToggle = true,
  alwaysOnTop,
  onTogglePin,
}) => {
  const [activeSlot, setActiveSlot] = useState<'bgColor' | 'borderColor' | 'accentColor' | 'textColor'>(
    'borderColor'
  );
  const noBg = theme.bgOpacity <= 1;

  const slotLabels: Array<{
    key: 'bgColor' | 'borderColor' | 'accentColor' | 'textColor';
    label: string;
    val: string;
  }> = [
    { key: 'bgColor', label: 'BG', val: theme.bgColor },
    { key: 'borderColor', label: borderLabel, val: theme.borderColor },
    { key: 'accentColor', label: accentLabel, val: theme.accentColor },
    { key: 'textColor', label: 'Text', val: theme.textColor },
  ];

  return (
    <div className="no-drag rounded-xl border border-white/10 bg-[#101219]/98 px-3 py-2.5 text-[11px] text-zinc-200 shadow-xl space-y-2">
      {/* Row 1: FS Theme Presets + No BG + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {THEME_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                onChange({
                  bgColor: preset.bgColor,
                  borderColor: preset.borderColor,
                  accentColor: preset.accentColor,
                  textColor: preset.textColor,
                })
              }
              title={`Apply ${preset.name} colors`}
              className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:border-amber-400/40 hover:bg-amber-500/10 transition"
            >
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{
                  background: `linear-gradient(135deg, ${preset.accentColor}, ${preset.borderColor})`,
                }}
              />
              {preset.name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {onTogglePin && (
            <button
              type="button"
              onClick={onTogglePin}
              title={alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}
              className={`cursor-pointer inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase transition ${
                alwaysOnTop
                  ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                  : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/20'
              }`}
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
              {alwaysOnTop ? 'Pinned' : 'Unpinned'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onChange({ bgOpacity: noBg ? 85 : 0 })}
            className={`cursor-pointer rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase transition ${
              noBg
                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/20'
            }`}
          >
            {noBg ? 'No BG: ON' : 'No BG'}
          </button>
          <button
            type="button"
            onClick={onReset}
            title="Reset Appearance"
            className="cursor-pointer inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-zinc-300 hover:border-white/20 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Row 2: BG Opacity + HUD Opacity sliders */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/10">
        <label className="inline-flex items-center gap-2 font-mono-tabular">
          <span className="uppercase tracking-wider text-amber-300 font-bold text-[10px]">
            BG Opacity: {theme.bgOpacity}%
          </span>
          <input
            type="range"
            min="0"
            max="100"
            step="5"
            value={theme.bgOpacity}
            onChange={(e) => onChange({ bgOpacity: Number(e.target.value) })}
            className="w-24 accent-amber-400 cursor-pointer"
          />
        </label>

        <label className="inline-flex items-center gap-2 font-mono-tabular">
          <span className="uppercase tracking-wider text-pink-300 font-bold text-[10px]">
            HUD Opacity: {Math.round(theme.windowOpacity * 100)}%
          </span>
          <input
            type="range"
            min="0.35"
            max="1"
            step="0.05"
            value={theme.windowOpacity}
            onChange={(e) => onChange({ windowOpacity: Number(e.target.value) })}
            className="w-24 accent-pink-500 cursor-pointer"
          />
        </label>

        <FontSizeOverrideSelect
          value={theme.fontSize}
          onChange={(fontSize) => onChange({ fontSize })}
        />
      </div>

      {/* Row 3: Selectable Color Target + Native Pickers + 16-Swatch Palette Bar */}
      <div className="space-y-1.5 pt-1 border-t border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {slotLabels.map((s) => (
              <div
                key={s.key}
                onClick={() => setActiveSlot(s.key)}
                className={`cursor-pointer inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 transition ${
                  activeSlot === s.key
                    ? 'border-amber-400/45 bg-amber-500/10 text-amber-100'
                    : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/20'
                }`}
              >
                <span className="uppercase text-[10px] font-bold">{s.label}</span>
                <input
                  type="color"
                  value={s.val}
                  onChange={(e) => onChange({ [s.key]: e.target.value })}
                  className="h-4 w-5 rounded border border-white/25 bg-transparent cursor-pointer"
                />
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3">
            {showTopBarToggle && (
              <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] font-semibold uppercase text-zinc-200">
                <input
                  type="checkbox"
                  checked={theme.showTopBar !== false}
                  onChange={(e) => onChange({ showTopBar: e.target.checked })}
                  className="accent-pink-500 cursor-pointer"
                />
                Show Top Bar
              </label>
            )}
            {showBordersToggle && (
              <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] font-semibold uppercase text-zinc-200">
                <input
                  type="checkbox"
                  checked={theme.showBorders}
                  onChange={(e) => onChange({ showBorders: e.target.checked })}
                  className="accent-pink-500 cursor-pointer"
                />
                Borders
              </label>
            )}
            {showAutoHideToggle && (
              <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] font-semibold uppercase text-zinc-200">
                <input
                  type="checkbox"
                  checked={theme.autoHideHeader}
                  onChange={(e) => onChange({ autoHideHeader: e.target.checked })}
                  className="accent-amber-400 cursor-pointer"
                />
                Auto-Hide Bar
              </label>
            )}
          </div>
        </div>

        {/* 1-Click Color Swatch Palette Strip for the selected slot */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-black/30 border border-white/10 px-2 py-1">
          <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-400 mr-1">
            {slotLabels.find((s) => s.key === activeSlot)?.label}:
          </span>
          {FS_COLOR_SWATCHES.map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => onChange({ [activeSlot]: hex })}
              title={`Set ${activeSlot} to ${hex}`}
              style={{ backgroundColor: hex }}
              className={`cursor-pointer h-4 w-4 rounded-full border transition hover:scale-115 ${
                theme[activeSlot].toLowerCase() === hex.toLowerCase()
                  ? 'border-white ring-2 ring-amber-400'
                  : 'border-white/30'
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
};

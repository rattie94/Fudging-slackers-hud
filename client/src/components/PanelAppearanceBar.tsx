import React from 'react';
import { RotateCcw } from 'lucide-react';
import { THEME_PRESETS, type PanelTheme } from '../utils/panelTheme';

interface PanelAppearanceBarProps {
  theme: PanelTheme;
  onChange: (patch: Partial<PanelTheme>) => void;
  onReset: () => void;
  borderLabel?: string;
  accentLabel?: string;
  showAutoHideToggle?: boolean;
  showBordersToggle?: boolean;
}

export const PanelAppearanceBar: React.FC<PanelAppearanceBarProps> = ({
  theme,
  onChange,
  onReset,
  borderLabel = 'Line',
  accentLabel = 'Accent',
  showAutoHideToggle = true,
  showBordersToggle = true,
}) => {
  const noBg = theme.bgOpacity <= 1;

  return (
    <div className="no-drag rounded-xl border border-pink-500/45 bg-[#120718]/96 px-3 py-2 text-[11px] text-zinc-200 shadow-2xl space-y-2">
      {/* Row 1: Theme Presets + No BG + Reset */}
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
              className="inline-flex items-center gap-1 rounded-md border border-zinc-700/80 bg-[#1a1024] px-2 py-0.5 text-[10px] font-semibold text-zinc-200 hover:border-white/60 transition"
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
          <button
            type="button"
            onClick={() => onChange({ bgOpacity: noBg ? 85 : 0 })}
            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase transition ${
              noBg
                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                : 'border-zinc-700 bg-[#1a1024] text-zinc-300 hover:border-amber-400'
            }`}
          >
            {noBg ? 'No BG: ON' : 'No BG'}
          </button>
          <button
            type="button"
            onClick={onReset}
            title="Reset Appearance"
            className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-[#1a1024] px-2 py-0.5 text-[10px] font-semibold text-zinc-300 hover:border-pink-400 hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Row 2: BG Opacity + HUD Opacity sliders */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-pink-500/20">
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
      </div>

      {/* Row 3: Custom Color Pickers + Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-pink-500/20">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="text-zinc-400 uppercase text-[10px] font-semibold">BG</span>
            <input
              type="color"
              value={theme.bgColor}
              onChange={(e) => onChange({ bgColor: e.target.value })}
              className="h-5 w-6 rounded border border-zinc-700 bg-transparent cursor-pointer"
            />
          </label>

          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="text-zinc-400 uppercase text-[10px] font-semibold">{borderLabel}</span>
            <input
              type="color"
              value={theme.borderColor}
              onChange={(e) => onChange({ borderColor: e.target.value })}
              className="h-5 w-6 rounded border border-zinc-700 bg-transparent cursor-pointer"
            />
          </label>

          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="text-zinc-400 uppercase text-[10px] font-semibold">{accentLabel}</span>
            <input
              type="color"
              value={theme.accentColor}
              onChange={(e) => onChange({ accentColor: e.target.value })}
              className="h-5 w-6 rounded border border-zinc-700 bg-transparent cursor-pointer"
            />
          </label>

          <label className="inline-flex items-center gap-1 cursor-pointer">
            <span className="text-zinc-400 uppercase text-[10px] font-semibold">Text</span>
            <input
              type="color"
              value={theme.textColor}
              onChange={(e) => onChange({ textColor: e.target.value })}
              className="h-5 w-6 rounded border border-zinc-700 bg-transparent cursor-pointer"
            />
          </label>
        </div>

        <div className="flex items-center gap-3">
          {showBordersToggle && (
            <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] font-semibold uppercase text-zinc-300">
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
            <label className="inline-flex items-center gap-1 cursor-pointer text-[10px] font-semibold uppercase text-zinc-300">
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
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Bell, BellOff, ChevronDown, ChevronRight, RotateCcw, Search } from 'lucide-react';
import {
  FEATURE_CATEGORIES,
  FEATURE_DEFINITIONS,
  MAX_POPUP_DURATION_SEC,
  MIN_POPUP_DURATION_SEC,
  applyDisplayPreset,
  clampPopupDurationSec,
  createDefaultDisplayConfig,
  summarizeDisplayModes,
  type DisplayMode,
  type DisplayPresetId,
  type FeatureCategoryId,
  type OverviewLayoutMode,
  type OverviewSectionId,
  type RaceOverviewDisplayConfig,
} from '../utils/raceOverviewDisplay';

interface RaceOverviewDisplaySettingsProps {
  config: RaceOverviewDisplayConfig;
  onChange: (next: RaceOverviewDisplayConfig) => void;
}

const MODE_LABELS: Record<DisplayMode, string> = {
  ALWAYS_SHOW: 'Always Show',
  POPUP: 'Popup',
  BOTH: 'Both',
  HIDDEN: 'Hidden',
};

const MODE_SHORT: Record<DisplayMode, string> = {
  ALWAYS_SHOW: 'Show',
  POPUP: 'Popup',
  BOTH: 'Both',
  HIDDEN: 'Hide',
};

function modeBadgeClass(mode: DisplayMode): string {
  switch (mode) {
    case 'ALWAYS_SHOW':
      return 'border-[#ff1f8e]/60 bg-[#ff1f8e]/20 text-pink-100';
    case 'POPUP':
      return 'border-[#f97316]/60 bg-[#f97316]/20 text-orange-100';
    case 'BOTH':
      return 'border-pink-400/70 bg-gradient-to-r from-[#ff1f8e]/25 to-[#f97316]/25 text-white';
    case 'HIDDEN':
      return 'border-white/10 bg-black/30 text-zinc-400';
  }
}

export const RaceOverviewDisplaySettings: React.FC<RaceOverviewDisplaySettingsProps> = ({
  config,
  onChange,
}) => {
  const [filterText, setFilterText] = useState('');
  const [showGlobalOverview, setShowGlobalOverview] = useState(false);
  const [openCategories, setOpenCategories] = useState<Record<FeatureCategoryId, boolean>>({
    summary: true,
    chase: false,
    catch_intel: false,
    groups: false,
    competitors: false,
    format_events: false,
  });

  const modeCounts = useMemo(() => summarizeDisplayModes(config), [config]);
  const query = filterText.trim().toLowerCase();

  const handlePreset = (preset: DisplayPresetId) => {
    onChange(applyDisplayPreset(config, preset));
  };

  const handleRestoreDefaults = () => {
    onChange(createDefaultDisplayConfig());
  };

  const updateFeature = (
    featureId: string,
    patch: Partial<RaceOverviewDisplayConfig['features'][string]>
  ) => {
    const existing = config.features[featureId];
    if (!existing) return;
    onChange({
      ...config,
      features: {
        ...config.features,
        [featureId]: {
          ...existing,
          ...patch,
        },
      },
    });
  };

  const moveSection = (sectionId: OverviewSectionId, dir: -1 | 1) => {
    const idx = config.sectionOrder.indexOf(sectionId);
    if (idx < 0) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= config.sectionOrder.length) return;
    const nextOrder = [...config.sectionOrder];
    const [item] = nextOrder.splice(idx, 1);
    nextOrder.splice(nextIdx, 0, item);
    onChange({ ...config, sectionOrder: nextOrder });
  };

  return (
    <div
      data-testid="display-alerts-settings"
      className="rounded-lg border border-white/10 bg-[#181a21] p-2.5 space-y-2.5 text-[11px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-bold uppercase tracking-wider text-white">
            Display &amp; Alerts
          </div>
          <div className="text-[10px] text-zinc-400">
            Independent visibility &amp; popup rules. Event popups activate in Phase 6N.2.
          </div>
        </div>
        <button
          type="button"
          data-testid="display-restore-defaults-btn"
          onClick={handleRestoreDefaults}
          className="cursor-pointer inline-flex items-center gap-1 rounded border border-white/15 bg-black/30 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/10"
        >
          <RotateCcw className="h-3 w-3" /> Restore Defaults
        </button>
      </div>

      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] uppercase tracking-wider text-zinc-400 mr-1">Presets:</span>
        {(
          [
            ['quiet', 'Quiet HUD'],
            ['balanced', 'Balanced'],
            ['full', 'Full Race Intelligence'],
          ] as Array<[DisplayPresetId, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-testid={`display-preset-${id}`}
            onClick={() => handlePreset(id)}
            className="cursor-pointer rounded border border-[#ff1f8e]/40 bg-[#ff1f8e]/10 px-2 py-0.5 text-[10px] font-semibold text-pink-100 hover:bg-[#ff1f8e]/25"
          >
            {label}
          </button>
        ))}
      </div>

      {/* Layout & Empty Banner Options */}
      <div className="grid grid-cols-1 gap-1.5 rounded border border-white/10 bg-black/25 p-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-zinc-300">Window Layout</span>
          <div className="flex items-center gap-1">
            {(
              [
                ['auto', 'Auto (560px+)'],
                ['compact', 'Compact'],
                ['expanded', 'Expanded'],
              ] as Array<[OverviewLayoutMode, string]>
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                data-testid={`layout-mode-${mode}`}
                onClick={() => onChange({ ...config, layoutMode: mode })}
                className={`cursor-pointer rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                  config.layoutMode === mode
                    ? 'border-[#ff1f8e] bg-[#ff1f8e]/20 text-white'
                    : 'border-white/15 bg-black/30 text-zinc-300 hover:bg-white/10'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <label className="flex items-center justify-between gap-2 text-zinc-300">
          <span>Auto-hide Event Banner when no event is active</span>
          <input
            type="checkbox"
            checked={config.autoHideEmptyEventBanner}
            onChange={(e) =>
              onChange({ ...config, autoHideEmptyEventBanner: e.target.checked })
            }
          />
        </label>
      </div>

      {/* Global Mode Overview + Section Order */}
      <div className="rounded border border-white/10 bg-black/25 p-2 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="rounded border border-[#ff1f8e]/50 bg-[#ff1f8e]/15 px-1.5 py-0.5 text-pink-100">
              Show: {modeCounts.ALWAYS_SHOW}
            </span>
            <span className="rounded border border-[#f97316]/50 bg-[#f97316]/15 px-1.5 py-0.5 text-orange-100">
              Popup: {modeCounts.POPUP}
            </span>
            <span className="rounded border border-pink-400/60 bg-pink-500/20 px-1.5 py-0.5 text-white">
              Both: {modeCounts.BOTH}
            </span>
            <span className="rounded border border-white/15 bg-black/40 px-1.5 py-0.5 text-zinc-400">
              Hidden: {modeCounts.HIDDEN}
            </span>
          </div>
          <button
            type="button"
            data-testid="toggle-global-overview-btn"
            onClick={() => setShowGlobalOverview((v) => !v)}
            className="cursor-pointer text-[10px] font-semibold text-[#f97316] hover:underline"
          >
            {showGlobalOverview ? 'Hide Overview' : 'All Modes Overview'}
          </button>
        </div>

        {showGlobalOverview && (
          <div
            data-testid="global-mode-overview"
            className="max-h-40 overflow-y-auto grid grid-cols-1 gap-0.5 border-t border-white/10 pt-1.5 text-[10px]"
          >
            {FEATURE_DEFINITIONS.map((def) => {
              const mode = config.features[def.id]?.mode ?? def.defaultMode;
              return (
                <div
                  key={def.id}
                  className="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 hover:bg-white/5"
                >
                  <span className="truncate text-zinc-200">{def.name}</span>
                  <span className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-bold ${modeBadgeClass(mode)}`}>
                    {MODE_LABELS[mode]}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Section Ordering */}
        <div className="border-t border-white/10 pt-1.5">
          <div className="mb-1 text-[10px] uppercase tracking-wider text-zinc-400">
            Section Order
          </div>
          <div className="flex flex-wrap gap-1">
            {config.sectionOrder.map((secId, idx) => {
              const cat = FEATURE_CATEGORIES.find((c) => c.id === secId);
              return (
                <div
                  key={secId}
                  className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#181a21] px-1.5 py-0.5 text-[10px] text-zinc-200"
                >
                  <span>{cat?.shortTitle ?? secId}</span>
                  <button
                    type="button"
                    aria-label={`Move ${cat?.shortTitle ?? secId} up`}
                    disabled={idx === 0}
                    onClick={() => moveSection(secId, -1)}
                    className="cursor-pointer text-zinc-400 hover:text-white disabled:opacity-30"
                  >
                    <ArrowUp className="h-2.5 w-2.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${cat?.shortTitle ?? secId} down`}
                    disabled={idx === config.sectionOrder.length - 1}
                    onClick={() => moveSection(secId, 1)}
                    className="cursor-pointer text-zinc-400 hover:text-white disabled:opacity-30"
                  >
                    <ArrowDown className="h-2.5 w-2.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Filter Input */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-zinc-400" />
        <input
          type="text"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="Filter features..."
          aria-label="Filter features..."
          className="w-full rounded border border-white/15 bg-zinc-900 py-1.5 pl-7 pr-2 text-xs text-white placeholder:text-zinc-500"
        />
      </div>

      {/* Six Collapsible Category Accordions */}
      <div className="space-y-1.5">
        {FEATURE_CATEGORIES.map((cat) => {
          const catFeatures = FEATURE_DEFINITIONS.filter((f) => {
            if (f.category !== cat.id) return false;
            if (!query) return true;
            return (
              f.name.toLowerCase().includes(query) ||
              f.description.toLowerCase().includes(query) ||
              f.id.toLowerCase().includes(query)
            );
          });
          if (query && catFeatures.length === 0) return null;
          const isOpen = query ? true : openCategories[cat.id];

          return (
            <div
              key={cat.id}
              data-testid={`display-category-${cat.id}`}
              className="rounded border border-white/10 bg-black/25 overflow-hidden"
            >
              <button
                type="button"
                onClick={() =>
                  setOpenCategories((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))
                }
                className="cursor-pointer flex w-full items-center justify-between px-2.5 py-1.5 text-left hover:bg-white/5"
              >
                <div className="min-w-0">
                  <div className="font-bold text-white truncate">{cat.title}</div>
                  <div className="text-[9.5px] text-zinc-400 truncate">{cat.description}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[10px] text-zinc-400">{catFeatures.length}</span>
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                  )}
                </div>
              </button>

              {isOpen && (
                <div className="border-t border-white/10 divide-y divide-white/5">
                  {catFeatures.map((def) => {
                    const pref = config.features[def.id] ?? {
                      mode: def.defaultMode,
                      popupDurationSec: def.defaultDurationSec,
                      notifyEnabled: def.defaultNotifyEnabled,
                    };
                    const showPopupControls =
                      def.hasPopupTrigger && (pref.mode === 'POPUP' || pref.mode === 'BOTH');

                    return (
                      <div
                        key={def.id}
                        data-testid={`feature-row-${def.id}`}
                        className="px-2.5 py-1.5 space-y-1"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-1.5">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-white">{def.name}</span>
                              <span
                                className={`rounded border px-1 py-0.5 text-[8.5px] font-bold ${modeBadgeClass(
                                  pref.mode
                                )}`}
                              >
                                {MODE_LABELS[pref.mode]}
                              </span>
                            </div>
                            <div className="text-[10px] text-zinc-400">{def.description}</div>
                            {def.note && (
                              <div className="text-[9.5px] text-zinc-500">{def.note}</div>
                            )}
                          </div>

                          {/* Four-Mode Selector */}
                          <div className="flex items-center gap-0.5 shrink-0">
                            {(['ALWAYS_SHOW', 'POPUP', 'BOTH', 'HIDDEN'] as DisplayMode[]).map(
                              (mode) => {
                                const disabled =
                                  !def.hasPopupTrigger && (mode === 'POPUP' || mode === 'BOTH');
                                const active = pref.mode === mode;
                                return (
                                  <button
                                    key={mode}
                                    type="button"
                                    disabled={disabled}
                                    data-testid={`feature-${def.id}-mode-${mode}`}
                                    title={
                                      disabled
                                        ? 'No event popup trigger for this item'
                                        : MODE_LABELS[mode]
                                    }
                                    onClick={() => updateFeature(def.id, { mode })}
                                    className={`cursor-pointer rounded border px-1.5 py-0.5 text-[9.5px] font-semibold transition ${
                                      active
                                        ? modeBadgeClass(mode)
                                        : 'border-white/10 bg-black/30 text-zinc-400 hover:text-zinc-200'
                                    } disabled:opacity-25 disabled:cursor-not-allowed`}
                                  >
                                    {MODE_SHORT[mode]}
                                  </button>
                                );
                              }
                            )}
                          </div>
                        </div>

                        {showPopupControls && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] text-zinc-300">
                            <label className="inline-flex items-center gap-1.5">
                              <span className="text-zinc-400">Popup duration (s):</span>
                              <input
                                type="number"
                                min={MIN_POPUP_DURATION_SEC}
                                max={MAX_POPUP_DURATION_SEC}
                                data-testid={`feature-${def.id}-duration`}
                                value={pref.popupDurationSec}
                                onChange={(e) =>
                                  updateFeature(def.id, {
                                    popupDurationSec: clampPopupDurationSec(
                                      e.target.value,
                                      def.defaultDurationSec
                                    ),
                                  })
                                }
                                className="w-14 rounded border border-white/15 bg-zinc-900 px-1.5 py-0.5 text-right text-[10px] text-white"
                              />
                            </label>
                            <button
                              type="button"
                              data-testid={`feature-${def.id}-notify-toggle`}
                              onClick={() =>
                                updateFeature(def.id, { notifyEnabled: !pref.notifyEnabled })
                              }
                              className={`cursor-pointer inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                pref.notifyEnabled
                                  ? 'border-[#f97316]/60 bg-[#f97316]/15 text-orange-100'
                                  : 'border-white/15 bg-black/30 text-zinc-400'
                              }`}
                            >
                              {pref.notifyEnabled ? (
                                <>
                                  <Bell className="h-2.5 w-2.5" /> Alerts On
                                </>
                              ) : (
                                <>
                                  <BellOff className="h-2.5 w-2.5" /> Muted
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

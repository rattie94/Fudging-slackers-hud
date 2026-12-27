import React, { useEffect, useRef, useState } from 'react';
import { Palette, Pin, PinOff, RefreshCw, Settings, Users, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudInfoTopBar, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { useWindowRefreshController } from '../utils/refreshManager';
import { formatMinSecSigned } from '../utils/format';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

interface GroupsSettings {
  showWkg: boolean;
  showSpeed: boolean;
  maxGroups: number;
}

const DEFAULT_GROUPS_SETTINGS: GroupsSettings = {
  showWkg: true,
  showSpeed: true,
  maxGroups: 8,
};

const GROUPS_STORAGE_KEY = 'fs-groups-settings-v1';

function loadGroupsSettings(): GroupsSettings {
  try {
    const raw = localStorage.getItem(GROUPS_STORAGE_KEY);
    if (!raw) return DEFAULT_GROUPS_SETTINGS;
    return { ...DEFAULT_GROUPS_SETTINGS, ...(JSON.parse(raw) as Partial<GroupsSettings>) };
  } catch {
    return DEFAULT_GROUPS_SETTINGS;
  }
}

interface GroupsWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

export const GroupsWindow: React.FC<GroupsWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [groupsSettings, setGroupsSettings] = useState<GroupsSettings>(loadGroupsSettings);
  const [refreshing, setRefreshing] = useState(false);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('groups', {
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
      localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(groupsSettings));
    } catch {
      // ignore
    }
  }, [groupsSettings]);

  const refreshCtrl = useWindowRefreshController({
    windowKey: 'groups',
    dataType: 'telemetry',
    externalTimestampMs: typeof telemetry.timestamp === 'number' ? telemetry.timestamp : Date.parse(String(telemetry.timestamp || '')) || Date.now(),
    wsConnected: telemetry.connected,
    onRefresh: onRefresh ?? (async () => {}),
  });

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const preSettingsHeightRef = useRef<number | null>(null);
  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    if (settingsOpen) {
      if (preSettingsHeightRef.current === null) {
        preSettingsHeightRef.current = window.innerHeight || 290;
      }
      void window.electronOverlay?.resizeSelf(null, Math.max(preSettingsHeightRef.current, 480));
    } else if (preSettingsHeightRef.current !== null) {
      const restoreH = preSettingsHeightRef.current;
      preSettingsHeightRef.current = null;
      void window.electronOverlay?.resizeSelf(null, restoreH);
    }
  }, [settingsOpen, standaloneWindow, isElectron]);

  const groups = (telemetry.peloton?.groups ?? []).slice(0, groupsSettings.maxGroups);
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
        title="Groups"
        info={`${groups.length} groups`}
        visible={!isObs && !showBar && theme.showTopBar !== false}
        borderColor={theme.borderColor}
      />
      <HudWindowToolbar
        title="Groups"
        subtitle={`${groups.length}`}
        visible={showBar}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
        onRefresh={onRefresh ? handleRefresh : undefined}
        refreshing={refreshing}
        refreshController={refreshCtrl}
        refreshDataType="telemetry"
        onClose={onClose}
        standaloneWindow={standaloneWindow}
        borderColor={theme.borderColor}
        accentColor={theme.accentColor}
      />

      {/* Unified Groups Settings & Appearance Drawer */}
      {settingsOpen && !isObs && (
        <div
          data-hud-settings="1"
          className="no-drag max-h-[340px] shrink-0 overflow-y-auto border-b border-pink-500/35 bg-[#14061b]/96 p-2.5 text-[11px] text-zinc-100 space-y-2"
        >
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center justify-between gap-2 rounded border border-pink-500/20 bg-black/35 px-2 py-1 cursor-pointer">
              <span>Group W/kg</span>
              <input
                type="checkbox"
                checked={groupsSettings.showWkg}
                onChange={(e) => setGroupsSettings((s) => ({ ...s, showWkg: e.target.checked }))}
                className="h-3.5 w-3.5 accent-pink-500"
              />
            </label>
            <label className="flex items-center justify-between gap-2 rounded border border-pink-500/20 bg-black/35 px-2 py-1 cursor-pointer">
              <span>Group Speed</span>
              <input
                type="checkbox"
                checked={groupsSettings.showSpeed}
                onChange={(e) => setGroupsSettings((s) => ({ ...s, showSpeed: e.target.checked }))}
                className="h-3.5 w-3.5 accent-pink-500"
              />
            </label>
          </div>
          <div className="flex items-center justify-between gap-2 px-1">
            <span>Max Groups ({groupsSettings.maxGroups})</span>
            <input
              type="range"
              min={2}
              max={12}
              value={groupsSettings.maxGroups}
              onChange={(e) =>
                setGroupsSettings((s) => ({ ...s, maxGroups: Number(e.target.value) }))
              }
              className="w-28 accent-pink-500"
            />
          </div>
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Your Pack"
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

      {/* Groups List */}
      <div className="flex-1 overflow-y-auto divide-y divide-pink-500/15">
        {groups.length === 0 ? (
          <div
            style={{ textShadow }}
            className="px-3 py-6 text-center text-xs text-pink-200/75 font-mono-tabular"
          >
            Detecting live peloton packs...
          </div>
        ) : (
          groups.map((g) => {
            const isYours = Boolean(g.isWatchingGroup);
            const speedVal = isImp ? g.speedKmh * 0.621371 : g.speedKmh;
            return (
              <div
                key={g.id}
                style={
                  isYours
                    ? {
                        backgroundColor: `${theme.accentColor}34`,
                        borderLeftColor: theme.accentColor,
                      }
                    : undefined
                }
                className={`grid grid-cols-[68px_1fr_auto] items-center gap-2 px-3 py-2 ${
                  isYours ? 'border-l-[3px]' : ''
                }`}
              >
                <div
                  style={{
                    color: isYours ? theme.accentColor : g.gapSec < 0 ? '#fbbf24' : '#e4e4e7',
                    textShadow,
                  }}
                  className="font-mono-tabular text-xs font-extrabold whitespace-nowrap"
                >
                  {isYours ? 'PACK' : formatMinSecSigned(g.gapSec)}
                </div>

                <div className="min-w-0">
                  <div
                    style={{ color: theme.textColor, textShadow }}
                    className="truncate text-xs font-extrabold leading-tight"
                  >
                    {g.label}
                  </div>
                  {(groupsSettings.showWkg || groupsSettings.showSpeed) && (
                    <div
                      style={{ textShadow }}
                      className="mt-0.5 flex items-center gap-2 text-[10px] font-mono-tabular text-zinc-200/90"
                    >
                      {groupsSettings.showWkg && (
                        <span className="text-pink-300 font-bold">{g.avgWkg.toFixed(1)} w/kg</span>
                      )}
                      {groupsSettings.showSpeed && (
                        <span>
                          {speedVal.toFixed(1)} {isImp ? 'mph' : 'km/h'}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    backgroundColor: isYours ? theme.accentColor : 'rgba(255,31,142,0.28)',
                    color: isYours ? '#09090b' : '#ffffff',
                  }}
                  className="rounded-full px-2 py-0.5 text-[11px] font-mono-tabular font-black"
                >
                  {g.riders}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Total Bar */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(20, 6, 27, 0.78)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 14)),
          borderColor: `${theme.borderColor}45`,
          color: theme.accentColor,
          textShadow,
        }}
        className="border-t px-3 py-1 text-center text-[10px] font-mono-tabular font-black uppercase tracking-wider"
      >
        {telemetry.peloton?.totalNearby ?? telemetry.nearby.length} riders tracked
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { Palette, Pin, PinOff, RefreshCw, Settings, Users, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  CornerResizeGrip,
  useWindowContextMenu,
  WindowContextMenu,
} from './WindowContextMenu';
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
  const [styleOpen, setStyleOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [groupsSettings, setGroupsSettings] = useState<GroupsSettings>(loadGroupsSettings);
  const [refreshing, setRefreshing] = useState(false);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const ctxMenu = useWindowContextMenu();
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';

  const { theme, updateTheme, resetTheme } = usePanelTheme('groups', {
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

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const groups = (telemetry.peloton?.groups ?? []).slice(0, groupsSettings.maxGroups);
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const hideHeader = isObs || (theme.autoHideHeader && !styleOpen && !settingsOpen);

  return (
    <div
      onContextMenu={ctxMenu.onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}88` : 'transparent',
        boxShadow: noBg ? 'none' : `0 0 20px ${theme.borderColor}35`,
      }}
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      {/* Top FS Bar (always shows Groups title + hover/right-click controls) */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(20, 6, 27, 0.82)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 14)),
          borderColor: `${theme.borderColor}55`,
        }}
        className={`items-center justify-between border-b px-2.5 py-1.5 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <span
          style={{ color: theme.accentColor, textShadow }}
          className="inline-flex items-center gap-1.5 text-[11px] font-black tracking-wider uppercase truncate"
        >
          <Users className="h-3.5 w-3.5 text-pink-400 shrink-0" />
          Groups ({groups.length})
        </span>
        <div
          className={`items-center gap-1 no-drag shrink-0 ${
            isObs
              ? 'hidden'
              : styleOpen || settingsOpen
                ? 'flex'
                : 'hidden group-hover:flex'
          }`}
        >
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              title="Refresh groups"
              className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] p-1 text-zinc-200 hover:border-emerald-400"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setSettingsOpen((o) => !o);
              setStyleOpen(false);
            }}
            title="Groups Settings"
            className={`cursor-pointer rounded border p-1 transition ${
              settingsOpen
                ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                : 'border-pink-500/40 bg-[#1b0924] text-zinc-200 hover:border-amber-400'
            }`}
          >
            <Settings className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              setStyleOpen((o) => !o);
              setSettingsOpen(false);
            }}
            title="Colors & Palette Bar"
            className={`cursor-pointer rounded border p-1 transition ${
              styleOpen
                ? 'border-pink-400 bg-pink-500/25 text-pink-200'
                : 'border-pink-500/40 bg-[#1b0924] text-zinc-200 hover:border-pink-400'
            }`}
          >
            <Palette className="h-3 w-3" />
          </button>
          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              className="cursor-pointer rounded border border-amber-400/50 bg-amber-500/10 p-1 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] p-1 text-zinc-300 hover:text-red-400"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Groups Settings Drawer */}
      {settingsOpen && (
        <div className="no-drag border-b border-pink-500/35 bg-[#14061b]/96 px-3 py-2 text-[11px] text-zinc-100 space-y-1.5">
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span>Show Group W/kg</span>
            <input
              type="checkbox"
              checked={groupsSettings.showWkg}
              onChange={(e) => setGroupsSettings((s) => ({ ...s, showWkg: e.target.checked }))}
              className="h-4 w-4 accent-pink-500"
            />
          </label>
          <label className="flex items-center justify-between gap-2 cursor-pointer">
            <span>Show Group Speed</span>
            <input
              type="checkbox"
              checked={groupsSettings.showSpeed}
              onChange={(e) => setGroupsSettings((s) => ({ ...s, showSpeed: e.target.checked }))}
              className="h-4 w-4 accent-pink-500"
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            <span>Max Groups ({groupsSettings.maxGroups})</span>
            <input
              type="range"
              min={2}
              max={12}
              value={groupsSettings.maxGroups}
              onChange={(e) =>
                setGroupsSettings((s) => ({ ...s, maxGroups: Number(e.target.value) }))
              }
              className="w-24 accent-pink-500"
            />
          </div>
        </div>
      )}

      {styleOpen && (
        <div className="p-2 border-b border-pink-500/25">
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Your Pack"
          />
        </div>
      )}

      {/* Groups List */}
      <div
        className={`flex-1 overflow-y-auto divide-y divide-pink-500/15 ${
          hideHeader && standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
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

      <WindowContextMenu
        menu={ctxMenu.menu}
        title="Groups"
        panelId="groups"
        styleOpen={styleOpen}
        onToggleStyle={() => {
          setStyleOpen((o) => !o);
          setSettingsOpen(false);
        }}
        settingsOpen={settingsOpen}
        onToggleSettings={() => {
          setSettingsOpen((o) => !o);
          setStyleOpen(false);
        }}
        onRefresh={onRefresh}
        alwaysOnTop={alwaysOnTop}
        onToggleAlwaysOnTop={async () => {
          const next = !alwaysOnTop;
          setAlwaysOnTop(next);
          await window.electronOverlay?.setAlwaysOnTop(next);
        }}
        onCloseWindow={onClose}
        onDismiss={ctxMenu.dismiss}
      />
      <CornerResizeGrip standaloneWindow={standaloneWindow} />
    </div>
  );
};

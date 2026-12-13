import React, { useState } from 'react';
import { Palette, Pin, PinOff, RefreshCw, Users, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { formatMinSecSigned } from '../utils/format';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';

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
  const [refreshing, setRefreshing] = useState(false);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';

  const { theme, updateTheme, resetTheme } = usePanelTheme('groups', {
    bgColor: '#120616',
    bgOpacity: 0,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: true,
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

  const groups = telemetry.peloton?.groups ?? [];
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const hideHeader = isObsBroadcastMode() || (theme.autoHideHeader && !styleOpen);

  return (
    <div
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
      {/* Top Bar */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(18, 7, 24, 0.72)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 10)),
          borderColor: `${theme.borderColor}40`,
        }}
        className={`items-center justify-between border-b px-2.5 py-1 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <span
          style={{ color: theme.textColor, textShadow }}
          className="inline-flex items-center gap-1.5 text-[11px] font-extrabold tracking-wide uppercase"
        >
          <Users className="h-3.5 w-3.5 text-amber-400" />
          Groups ({groups.length})
        </span>
        <div className="flex items-center gap-1 no-drag">
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="rounded border border-zinc-700 bg-[#1b0b1e] p-1 text-zinc-300 hover:border-emerald-400"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            className="rounded border border-zinc-700 bg-[#1b0b1e] p-1 text-zinc-300 hover:border-pink-400"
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
              className="rounded border border-amber-400/50 bg-amber-500/10 p-1 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-pink-500/35 bg-[#1b0b1e] p-1 text-zinc-300 hover:text-red-400"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {styleOpen && (
        <div className="p-2 border-b border-pink-500/20">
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
        className={`flex-1 overflow-y-auto divide-y divide-white/10 ${
          hideHeader && standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        {groups.length === 0 ? (
          <div
            style={{ textShadow }}
            className="px-3 py-6 text-center text-xs text-zinc-300 font-mono-tabular"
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
                        backgroundColor: `${theme.accentColor}38`,
                        borderLeftColor: theme.accentColor,
                      }
                    : undefined
                }
                className={`grid grid-cols-[68px_1fr_auto] items-center gap-2 px-3 py-2 ${
                  isYours ? 'border-l-[3px]' : ''
                }`}
              >
                {/* Gap */}
                <div
                  style={{
                    color: isYours ? theme.accentColor : g.gapSec < 0 ? '#fbbf24' : '#e4e4e7',
                    textShadow,
                  }}
                  className="font-mono-tabular text-xs font-extrabold whitespace-nowrap"
                >
                  {isYours ? 'PACK' : formatMinSecSigned(g.gapSec)}
                </div>

                {/* Label & Metrics */}
                <div className="min-w-0">
                  <div
                    style={{ color: theme.textColor, textShadow }}
                    className="truncate text-xs font-extrabold leading-tight"
                  >
                    {g.label}
                  </div>
                  <div
                    style={{ textShadow }}
                    className="mt-0.5 flex items-center gap-2 text-[10px] font-mono-tabular text-zinc-200/90"
                  >
                    <span className="text-emerald-300 font-bold">{g.avgWkg.toFixed(1)} w/kg</span>
                    <span>
                      {speedVal.toFixed(1)} {isImp ? 'mph' : 'km/h'}
                    </span>
                  </div>
                </div>

                {/* Rider Count Pill */}
                <div
                  style={{
                    backgroundColor: isYours ? theme.accentColor : 'rgba(255,255,255,0.14)',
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
          backgroundColor: noBg ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.35)',
          color: theme.textColor,
          textShadow,
        }}
        className="border-t border-white/10 px-3 py-1 text-center text-[10px] font-mono-tabular font-bold uppercase tracking-wider"
      >
        {telemetry.peloton?.totalNearby ?? telemetry.nearby.length} riders tracked
      </div>
    </div>
  );
};

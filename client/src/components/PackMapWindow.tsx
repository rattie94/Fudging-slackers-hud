import React, { useState } from 'react';
import { Compass, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  usePanelTheme,
} from '../utils/panelTheme';

interface PackMapWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

const ZOOM_RANGES_M = [60, 120, 240] as const;

function getDotColor(wkg: number): string {
  if (wkg >= 4.2) return '#f472b6';
  if (wkg >= 3.2) return '#fbbf24';
  if (wkg >= 2.2) return '#34d399';
  return '#60a5fa';
}

export const PackMapWindow: React.FC<PackMapWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [zoomIdx, setZoomIdx] = useState(1); // default 120m radius
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const { theme, updateTheme, resetTheme } = usePanelTheme('map', {
    bgColor: '#120616',
    bgOpacity: 40,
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

  const rangeM = ZOOM_RANGES_M[zoomIdx];
  const dots = telemetry.peloton?.radarDots ?? [];
  const trail = telemetry.peloton?.trail ?? [];
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = !isObsBroadcastMode() && (barOpen || settingsOpen);

  // Map meters (dxM = right, dzM = forward/up) into SVG 200x200 space centered at (100,100)
  const scale = 88 / rangeM;
  const toX = (dxM: number) => 100 + Math.max(-94, Math.min(94, dxM * scale));
  const toY = (dzM: number) => 100 - Math.max(-94, Math.min(94, dzM * scale));

  const trailPoints = trail
    .map((pt) => `${toX(pt.dxM).toFixed(1)},${toY(pt.dzM).toFixed(1)}`)
    .join(' ');

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
        boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)',
      }}
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      <HudWindowToolbar
        title="Pack Map"
        subtitle={`${rangeM}m`}
        visible={showBar}
        settingsOpen={settingsOpen}
        onToggleSettings={() => setSettingsOpen((o) => !o)}
        onRefresh={onRefresh ? handleRefresh : undefined}
        refreshing={refreshing}
        onClose={onClose}
        standaloneWindow={standaloneWindow}
        borderColor={theme.borderColor}
        accentColor={theme.accentColor}
      />

      {settingsOpen && (
        <div
          data-hud-settings="1"
          className="p-2 border-b border-pink-500/30 bg-[#120616]/95 space-y-2 no-drag"
        >
          <div className="flex items-center justify-between text-[10px]">
            <span className="font-bold uppercase text-pink-300">Radar Radius:</span>
            <div className="flex items-center gap-1">
              {ZOOM_RANGES_M.map((rVal, idx) => (
                <button
                  key={rVal}
                  type="button"
                  onClick={() => setZoomIdx(idx)}
                  className={`cursor-pointer rounded border px-2 py-0.5 font-mono-tabular font-bold ${
                    zoomIdx === idx
                      ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                      : 'border-pink-500/30 bg-black/40 text-zinc-300 hover:border-pink-400'
                  }`}
                >
                  {rVal}m
                </button>
              ))}
            </div>
          </div>
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Ring"
            accentLabel="You"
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

      {/* Live 2D SVG Radar Canvas */}
      <div className="relative flex-1 min-h-[160px] flex items-center justify-center p-1.5">
        <svg viewBox="0 0 200 200" className="h-full w-full max-h-[240px] max-w-[240px]">
          {/* Concentric Range Rings */}
          <circle
            cx="100"
            cy="100"
            r="88"
            fill="none"
            stroke={theme.borderColor}
            strokeOpacity="0.32"
            strokeWidth="1"
          />
          <circle
            cx="100"
            cy="100"
            r="44"
            fill="none"
            stroke={theme.borderColor}
            strokeOpacity="0.22"
            strokeDasharray="3 3"
            strokeWidth="1"
          />
          <line
            x1="100"
            y1="12"
            x2="100"
            y2="188"
            stroke="#ffffff"
            strokeOpacity="0.12"
            strokeWidth="1"
          />
          <line
            x1="12"
            y1="100"
            x2="188"
            y2="100"
            stroke="#ffffff"
            strokeOpacity="0.12"
            strokeWidth="1"
          />

          {/* Heading Breadcrumb Trail */}
          {trailPoints && (
            <polyline
              points={trailPoints}
              fill="none"
              stroke={theme.accentColor}
              strokeOpacity="0.55"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Peloton Rider Dots */}
          {dots
            .filter((d) => !d.isWatching)
            .map((d) => (
              <circle
                key={d.athleteId}
                cx={toX(d.dxM)}
                cy={toY(d.dzM)}
                r="3.2"
                fill={getDotColor(d.wkg)}
                stroke="#09090b"
                strokeWidth="0.8"
                opacity="0.95"
              >
                <title>{`${d.name} (${d.wkg.toFixed(1)} w/kg)`}</title>
              </circle>
            ))}

          {/* Watched Rider Center Arrow */}
          <polygon
            points="100,90 94,105 100,101 106,105"
            fill={theme.accentColor}
            stroke="#ffffff"
            strokeWidth="1.2"
          />
        </svg>

        {/* Bottom-left World / Grade Badge */}
        <div
          style={{ textShadow, color: theme.textColor }}
          className="pointer-events-none absolute bottom-1.5 left-2 text-[10px] font-mono-tabular font-bold"
        >
          {telemetry.route.worldName} · {telemetry.peloton?.totalNearby ?? dots.length} riders
        </div>
        {/* Top-right Grade */}
        <div
          style={{ textShadow, color: theme.accentColor }}
          className="pointer-events-none absolute top-1.5 right-2 text-[11px] font-mono-tabular font-black"
        >
          {telemetry.route.gradePct >= 0
            ? `+${telemetry.route.gradePct.toFixed(1)}%`
            : `${telemetry.route.gradePct.toFixed(1)}%`}
        </div>
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

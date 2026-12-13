import React, { useState } from 'react';
import { Compass, Palette, Pin, PinOff, RefreshCw, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  CornerResizeGrip,
  useWindowContextMenu,
  WindowContextMenu,
} from './WindowContextMenu';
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
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [zoomIdx, setZoomIdx] = useState(1); // default 120m radius
  const ctxMenu = useWindowContextMenu();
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
  const hideHeader = isObsBroadcastMode() || (theme.autoHideHeader && !styleOpen);

  // Map meters (dxM = right, dzM = forward/up) into SVG 200x200 space centered at (100,100)
  const scale = 88 / rangeM;
  const toX = (dxM: number) => 100 + Math.max(-94, Math.min(94, dxM * scale));
  const toY = (dzM: number) => 100 - Math.max(-94, Math.min(94, dzM * scale));

  const trailPoints = trail
    .map((pt) => `${toX(pt.dxM).toFixed(1)},${toY(pt.dzM).toFixed(1)}`)
    .join(' ');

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
      {/* Top Bar */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(11, 18, 26, 0.78)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 15)),
          borderColor: `${theme.borderColor}40`,
        }}
        className={`items-center justify-between border-b px-2.5 py-1 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
      >
        <span
          style={{ color: theme.textColor, textShadow }}
          className="inline-flex items-center gap-1 text-[10px] font-extrabold tracking-wider uppercase"
        >
          <Compass className="h-3 w-3 text-cyan-300" />
          Pack Map · {rangeM}m
        </span>
        <div className="flex items-center gap-1 no-drag">
          <button
            type="button"
            onClick={() => setZoomIdx((i) => (i + 1) % ZOOM_RANGES_M.length)}
            title="Cycle radar zoom (60m / 120m / 240m)"
            className="rounded border border-zinc-700 bg-[#1b0b1e] px-1.5 py-0.5 text-[9px] font-mono-tabular font-bold text-cyan-300 hover:border-cyan-400"
          >
            {rangeM}m
          </button>
          {onRefresh && (
            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="rounded border border-zinc-700 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:border-emerald-400"
            >
              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            className="rounded border border-zinc-700 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:border-pink-400"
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
              className="rounded border border-amber-400/50 bg-amber-500/10 p-0.5 text-amber-300"
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-pink-500/35 bg-[#1b0b1e] p-0.5 text-zinc-300 hover:text-red-400"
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
            borderLabel="Ring"
            accentLabel="You"
          />
        </div>
      )}

      {/* Live 2D SVG Radar Canvas */}
      <div
        className={`relative flex-1 min-h-[160px] flex items-center justify-center p-1.5 ${
          hideHeader && standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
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

      <WindowContextMenu
        menu={ctxMenu.menu}
        title="Live Pack Map"
        panelId="map"
        styleOpen={styleOpen}
        onToggleStyle={() => setStyleOpen((o) => !o)}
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

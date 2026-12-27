import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import type { ChaseTelemetry, PelotonRadarDot } from '../types';
import {
  DEFAULT_3D_CAMERA,
  PACK_MAP_VIEW_OPTIONS,
  clampCameraState,
  getEffectiveRadarDots,
  getFsRiderColor,
  getGradeElevationM,
  loadPackMapPreferences,
  project3DPoint,
  savePackMapPreferences,
  type PackMapCameraState,
  type PackMapViewMode,
  type ProjectedRiderHit,
} from '../utils/packMap3d';
import {
  CornerResizeGrip,
  FontSizeOverrideSelect,
  HudWindowToolbar,
  useRightClickBar,
  useWindowDrag,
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

export const PackMapWindow: React.FC<PackMapWindowProps> = ({
  telemetry,
  standaloneWindow = false,
  onRefresh,
  onClose,
}) => {
  const initialPrefs = useMemo(() => loadPackMapPreferences(), []);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [viewMode, setViewMode] = useState<PackMapViewMode>(initialPrefs.viewMode);
  const [zoomIdx, setZoomIdx] = useState<number>(initialPrefs.zoomIdx);
  const [camera, setCamera] = useState<PackMapCameraState>(DEFAULT_3D_CAMERA);
  const [selectedAthleteId, setSelectedAthleteId] = useState<number | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 280, height: 220 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hitTargetsRef = useRef<ProjectedRiderHit[]>([]);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    mode: 'orbit' | 'pan';
  } | null>(null);

  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  useWindowDrag(standaloneWindow && isElectron, false);

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('map', {
    bgColor: '#0e1015',
    bgOpacity: 86,
    borderColor: '#ff1f8e',
    accentColor: '#f97316',
    textColor: '#f4f4f5',
    showBorders: true,
    autoHideHeader: true,
  });

  useEffect(() => {
    savePackMapPreferences({ viewMode, zoomIdx });
  }, [viewMode, zoomIdx]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateSize = () => {
      const w = Math.max(180, Math.round(el.clientWidth));
      const h = Math.max(140, Math.round(el.clientHeight));
      setCanvasSize({ width: w, height: h });
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const rangeM = ZOOM_RANGES_M[zoomIdx] ?? 120;
  const dots = useMemo(() => getEffectiveRadarDots(telemetry), [telemetry]);
  const trail = telemetry.peloton?.trail ?? [];
  const groups = telemetry.peloton?.groups ?? [];
  const gradePct = telemetry.route?.gradePct ?? 0;
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = !isObsBroadcastMode() && (barOpen || settingsOpen);

  const selectedDot = useMemo(
    () => dots.find((d) => d.athleteId === selectedAthleteId) ?? null,
    [dots, selectedAthleteId]
  );

  const resetCamera = useCallback(() => {
    setCamera(DEFAULT_3D_CAMERA);
  }, []);

  const adjustZoom = useCallback((factor: number) => {
    setCamera((prev) => clampCameraState({ ...prev, zoom: prev.zoom * factor }));
  }, []);

  // Render Canvas 2D (3D perspective, 2D top-down, or Longitudinal Road Profile)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const { width, height } = canvasSize;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const hits: ProjectedRiderHit[] = [];

    if (viewMode === '3d') {
      // 1. Road grid & range rings tilted by road grade
      const halfGrid = rangeM;
      const step = rangeM / 3;
      ctx.lineWidth = 1;

      for (let g = -halfGrid; g <= halfGrid + 0.1; g += step) {
        const p1 = project3DPoint(g, getGradeElevationM(-halfGrid, gradePct), -halfGrid, width, height, rangeM, camera);
        const p2 = project3DPoint(g, getGradeElevationM(halfGrid, gradePct), halfGrid, width, height, rangeM, camera);
        if (p1.visible && p2.visible) {
          ctx.strokeStyle = Math.abs(g) < 0.5 ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.06)';
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
          ctx.stroke();
        }

        const elev = getGradeElevationM(g, gradePct);
        const q1 = project3DPoint(-halfGrid, elev, g, width, height, rangeM, camera);
        const q2 = project3DPoint(halfGrid, elev, g, width, height, rangeM, camera);
        if (q1.visible && q2.visible) {
          ctx.strokeStyle = Math.abs(g) < 0.5 ? 'rgba(255, 31, 142, 0.28)' : 'rgba(255, 255, 255, 0.06)';
          ctx.beginPath();
          ctx.moveTo(q1.x, q1.y);
          ctx.lineTo(q2.x, q2.y);
          ctx.stroke();
        }
      }

      // 2. Concentric range rings on road plane
      for (const ringFrac of [0.5, 1.0]) {
        const rM = rangeM * ringFrac;
        ctx.strokeStyle = ringFrac === 1 ? 'rgba(255, 31, 142, 0.35)' : 'rgba(249, 115, 22, 0.24)';
        ctx.setLineDash(ringFrac === 0.5 ? [4, 4] : []);
        ctx.beginPath();
        let started = false;
        for (let a = 0; a <= 48; a += 1) {
          const rad = (a / 48) * Math.PI * 2;
          const wx = Math.cos(rad) * rM;
          const wz = Math.sin(rad) * rM;
          const wy = getGradeElevationM(wz, gradePct);
          const pt = project3DPoint(wx, wy, wz, width, height, rangeM, camera);
          if (!pt.visible) {
            started = false;
            continue;
          }
          if (!started) {
            ctx.moveTo(pt.x, pt.y);
            started = true;
          } else {
            ctx.lineTo(pt.x, pt.y);
          }
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // 3. Breadcrumb trail on road plane
      if (trail.length > 1) {
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.6)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        let started = false;
        for (const t of trail) {
          const pt = project3DPoint(t.dxM, getGradeElevationM(t.dzM, gradePct), t.dzM, width, height, rangeM, camera);
          if (!pt.visible) continue;
          if (!started) {
            ctx.moveTo(pt.x, pt.y);
            started = true;
          } else {
            ctx.lineTo(pt.x, pt.y);
          }
        }
        ctx.stroke();
      }

      // 4. Depth-sorted riders (ground shadow + vertical stem + 3D sphere)
      interface RenderableRider {
        dot: PelotonRadarDot;
        ground: ReturnType<typeof project3DPoint>;
        head: ReturnType<typeof project3DPoint>;
        isWatching: boolean;
        isSelected: boolean;
      }

      const items: RenderableRider[] = [];
      const hasWatchingDot = dots.some((d) => d.isWatching);

      for (const d of dots) {
        const clampedX = Math.max(-rangeM * 1.15, Math.min(rangeM * 1.15, d.dxM));
        const clampedZ = Math.max(-rangeM * 1.15, Math.min(rangeM * 1.15, d.dzM));
        const roadY = getGradeElevationM(clampedZ, gradePct);
        const riderHeight = d.isWatching ? 7.5 : 5.2 + Math.min(4, d.wkg * 0.6);
        const ground = project3DPoint(clampedX, roadY, clampedZ, width, height, rangeM, camera);
        const head = project3DPoint(clampedX, roadY + riderHeight, clampedZ, width, height, rangeM, camera);
        if (!ground.visible || !head.visible) continue;
        items.push({
          dot: d,
          ground,
          head,
          isWatching: Boolean(d.isWatching),
          isSelected: d.athleteId === selectedAthleteId,
        });
      }

      if (!hasWatchingDot) {
        const ground = project3DPoint(0, 0, 0, width, height, rangeM, camera);
        const head = project3DPoint(0, 7.5, 0, width, height, rangeM, camera);
        if (ground.visible && head.visible) {
          items.push({
            dot: {
              athleteId: telemetry.watching.id || 0,
              name: telemetry.watching.fullName || 'YOU',
              dxM: 0,
              dzM: 0,
              wkg:
                (telemetry.watching.weightKg ?? 0) > 0
                  ? telemetry.watching.state.power / (telemetry.watching.weightKg ?? 1)
                  : 0,
              powerW: telemetry.watching.state.power,
              gapSec: 0,
              isAhead: false,
              isWatching: true,
            },
            ground,
            head,
            isWatching: true,
            isSelected: false,
          });
        }
      }

      // Painter's algorithm: farthest first
      items.sort((a, b) => b.head.depth - a.head.depth);

      for (const item of items) {
        const r = Math.max(2.6, Math.min(8.5, (item.isWatching ? 6.2 : 4.1) * item.head.scale));
        const color = item.isWatching
          ? '#ff1f8e'
          : getFsRiderColor(item.dot.wkg, item.isSelected);

        // Ground shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.beginPath();
        ctx.ellipse(item.ground.x, item.ground.y, r * 1.1, r * 0.45, 0, 0, Math.PI * 2);
        ctx.fill();

        // Stem
        ctx.strokeStyle = item.isWatching ? 'rgba(249, 115, 22, 0.85)' : 'rgba(255, 255, 255, 0.25)';
        ctx.lineWidth = item.isWatching ? 1.8 : 1;
        ctx.beginPath();
        ctx.moveTo(item.ground.x, item.ground.y);
        ctx.lineTo(item.head.x, item.head.y);
        ctx.stroke();

        // Selection or Watching halo
        if (item.isWatching || item.isSelected) {
          ctx.strokeStyle = item.isWatching ? '#f97316' : '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(item.head.x, item.head.y, r + 3.2, 0, Math.PI * 2);
          ctx.stroke();
        }

        // 3D shaded sphere
        const grad = ctx.createRadialGradient(
          item.head.x - r * 0.3,
          item.head.y - r * 0.3,
          r * 0.15,
          item.head.x,
          item.head.y,
          r
        );
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.35, color);
        grad.addColorStop(1, '#18181b');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(item.head.x, item.head.y, r, 0, Math.PI * 2);
        ctx.fill();

        if (!item.isWatching) {
          hits.push({
            athleteId: item.dot.athleteId,
            x: item.head.x,
            y: item.head.y,
            radius: Math.max(8, r + 4),
            dot: item.dot,
          });
        } else {
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 9px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('YOU', item.head.x, item.head.y - r - 5);
        }
      }

      // Subtle AHEAD label in 3D space
      const aheadPt = project3DPoint(0, getGradeElevationM(rangeM * 0.9, gradePct), rangeM * 0.9, width, height, rangeM, camera);
      if (aheadPt.visible) {
        ctx.fillStyle = 'rgba(249, 115, 22, 0.8)';
        ctx.font = 'bold 9px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('AHEAD', aheadPt.x, aheadPt.y - 4);
      }
    } else if (viewMode === '2d') {
      // 2D Top-Down Spatial View
      const radiusPx = Math.min(width, height) * 0.41 * camera.zoom;
      const cx = width * 0.5 + camera.panX;
      const cy = height * 0.52 + camera.panY;
      const scale = radiusPx / rangeM;

      // Range rings
      for (const frac of [0.5, 1.0]) {
        ctx.strokeStyle = frac === 1 ? 'rgba(255, 31, 142, 0.35)' : 'rgba(249, 115, 22, 0.25)';
        ctx.setLineDash(frac === 0.5 ? [4, 4] : []);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, radiusPx * frac, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Crosshair
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.beginPath();
      ctx.moveTo(cx - radiusPx, cy);
      ctx.lineTo(cx + radiusPx, cy);
      ctx.moveTo(cx, cy - radiusPx);
      ctx.lineTo(cx, cy + radiusPx);
      ctx.stroke();

      // Breadcrumb trail
      if (trail.length > 1) {
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.6)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        trail.forEach((pt, i) => {
          const x = cx + pt.dxM * scale;
          const y = cy - pt.dzM * scale;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }

      // Riders
      for (const d of dots) {
        if (d.isWatching) continue;
        const x = cx + Math.max(-rangeM * 1.05, Math.min(rangeM * 1.05, d.dxM)) * scale;
        const y = cy - Math.max(-rangeM * 1.05, Math.min(rangeM * 1.05, d.dzM)) * scale;
        const isSel = d.athleteId === selectedAthleteId;
        const r = isSel ? 5.2 : 3.6;
        if (isSel) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(x, y, r + 3, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = getFsRiderColor(d.wkg, isSel);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        hits.push({ athleteId: d.athleteId, x, y, radius: 9, dot: d });
      }

      // YOU arrow at center
      ctx.fillStyle = '#ff1f8e';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 8);
      ctx.lineTo(cx - 5.5, cy + 6);
      ctx.lineTo(cx, cy + 2.5);
      ctx.lineTo(cx + 5.5, cy + 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      // Longitudinal Road Profile View (behind <- YOU -> ahead along road grade)
      const padX = 24;
      const plotW = Math.max(80, width - padX * 2);
      const cx = width * 0.5 + camera.panX;
      const cy = height * 0.56 + camera.panY;
      const scaleX = (plotW * 0.48 * camera.zoom) / rangeM;
      const scaleY = (Math.min(height, 260) * 0.35 * camera.zoom) / Math.max(20, rangeM * 0.35);

      const toProfileX = (dzM: number) => cx + dzM * scaleX;
      const toProfileY = (dzM: number) => cy - getGradeElevationM(dzM, gradePct) * scaleY;

      // Road surface line & shaded terrain below
      const leftZ = -rangeM;
      const rightZ = rangeM;
      ctx.fillStyle = 'rgba(255, 31, 142, 0.12)';
      ctx.beginPath();
      ctx.moveTo(toProfileX(leftZ), toProfileY(leftZ));
      ctx.lineTo(toProfileX(rightZ), toProfileY(rightZ));
      ctx.lineTo(toProfileX(rightZ), height);
      ctx.lineTo(toProfileX(leftZ), height);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(toProfileX(leftZ), toProfileY(leftZ));
      ctx.lineTo(toProfileX(rightZ), toProfileY(rightZ));
      ctx.stroke();

      // Axis ticks placed cleanly below the road line and above bottom HUD pills
      const leftTickY = Math.min(height - 46, toProfileY(-rangeM * 0.85) + 12);
      const rightTickY = Math.min(height - 46, toProfileY(rangeM * 0.85) + 12);
      ctx.fillStyle = 'rgba(244, 244, 245, 0.72)';
      ctx.font = '9px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`-${rangeM}m`, toProfileX(-rangeM * 0.85), leftTickY);
      ctx.fillText(`+${rangeM}m`, toProfileX(rangeM * 0.85), rightTickY);

      // Riders along longitudinal axis with effort height stem
      for (const d of dots) {
        if (d.isWatching) continue;
        const clampedZ = Math.max(-rangeM, Math.min(rangeM, d.dzM));
        const x = toProfileX(clampedZ);
        const roadY = toProfileY(clampedZ);
        const stemH = 8 + Math.min(28, d.wkg * 5.2);
        const headY = roadY - stemH;
        const isSel = d.athleteId === selectedAthleteId;

        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, roadY);
        ctx.lineTo(x, headY);
        ctx.stroke();

        if (isSel) {
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(x, headY, 6.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = getFsRiderColor(d.wkg, isSel);
        ctx.beginPath();
        ctx.arc(x, headY, isSel ? 4.5 : 3.4, 0, Math.PI * 2);
        ctx.fill();
        hits.push({ athleteId: d.athleteId, x, y: headY, radius: 9, dot: d });
      }

      // YOU marker
      const yx = toProfileX(0);
      const yy = toProfileY(0) - 16;
      ctx.strokeStyle = '#ff1f8e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(yx, toProfileY(0));
      ctx.lineTo(yx, yy);
      ctx.stroke();
      ctx.fillStyle = '#ff1f8e';
      ctx.beginPath();
      ctx.arc(yx, yy, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 9px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('YOU', yx, yy - 8);
    }

    hitTargetsRef.current = hits;
  }, [camera, canvasSize, dots, gradePct, rangeM, selectedAthleteId, telemetry, trail, viewMode]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    const isPan = e.button === 1 || e.shiftKey || viewMode !== '3d';
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      mode: isPan ? 'pan' : 'orbit',
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag?.active) return;
    const dx = e.clientX - drag.lastX;
    const dy = e.clientY - drag.lastY;
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) {
      drag.moved = true;
    }
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    if (!drag.moved) return;

    if (drag.mode === 'orbit') {
      setCamera((prev) =>
        clampCameraState({
          ...prev,
          yaw: prev.yaw + dx * 0.012,
          pitch: prev.pitch + dy * 0.01,
        })
      );
    } else {
      setCamera((prev) =>
        clampCameraState({
          ...prev,
          panX: prev.panX + dx,
          panY: prev.panY + dy,
        })
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!drag || drag.moved) return;

    // Clean click -> select nearest rider without moving camera
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    let best: ProjectedRiderHit | null = null;
    let bestDist = Infinity;
    for (const hit of hitTargetsRef.current) {
      const dist = Math.hypot(hit.x - px, hit.y - py);
      if (dist <= hit.radius && dist < bestDist) {
        best = hit;
        bestDist = dist;
      }
    }
    setSelectedAthleteId((cur) =>
      best ? (cur === best.athleteId ? null : best.athleteId) : null
    );
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    adjustZoom(factor);
  };

  return (
    <div
      data-testid="pack-map-window"
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent',
        boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)',
      }}
      className={`group relative rounded-xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col min-h-[240px]'
      }`}
    >
      <HudWindowToolbar
        title="Pack Map"
        subtitle={`${viewMode.toUpperCase()} · ${rangeM}m`}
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
          className="p-2 border-b border-[#ff1f8e]/30 bg-[#0e1015]/95 space-y-2 no-drag"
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
                      ? 'border-[#f97316] bg-[#f97316]/25 text-orange-100'
                      : 'border-white/15 bg-black/40 text-zinc-300 hover:border-[#ff1f8e]'
                  }`}
                >
                  {rVal}m
                </button>
              ))}
            </div>
          </div>

          {standaloneWindow && isElectron && (
            <div className="flex items-center justify-between text-[10px]">
              <span className="font-bold uppercase text-zinc-300">Window Pin:</span>
              <button
                type="button"
                onClick={async () => {
                  const next = !alwaysOnTop;
                  setAlwaysOnTop(next);
                  await window.electronOverlay?.setAlwaysOnTop(next);
                }}
                className="cursor-pointer rounded border border-white/15 bg-black/40 px-2 py-0.5 font-semibold text-zinc-200 hover:border-[#ff1f8e]"
              >
                {alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}
              </button>
            </div>
          )}

          <div className="flex items-center justify-between text-[10px]">
            <FontSizeOverrideSelect
              value={theme.fontSize}
              onChange={(fontSize) => updateTheme({ fontSize })}
              labelClassName="font-bold uppercase text-pink-300 text-[10px]"
            />
            {theme.fontSize && theme.fontSize !== 'inherit' && (
              <button
                type="button"
                data-testid="pack-map-font-reset"
                onClick={() => updateTheme({ fontSize: 'inherit' })}
                className="cursor-pointer rounded border border-white/15 bg-black/40 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 hover:border-[#ff1f8e]"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top View Selector & Compact Telemetry Strip */}
      <div
        data-testid="pack-map-top-strip"
        style={fontScale === 1 ? undefined : { zoom: fontScale }}
        className="flex items-center justify-between gap-1.5 px-2 pt-1.5"
      >
        <div
          data-testid="pack-map-view-selector"
          className="inline-flex items-center rounded-md border border-white/10 bg-[#181a21]/90 p-0.5 no-drag"
        >
          {PACK_MAP_VIEW_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`pack-map-view-${opt.id}`}
              title={opt.description}
              onClick={() => setViewMode(opt.id)}
              className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-bold transition ${
                viewMode === opt.id
                  ? 'bg-[#ff1f8e] text-white'
                  : 'text-zinc-300 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div
          style={{ textShadow, color: '#f97316' }}
          className="text-[10.5px] font-mono-tabular font-black shrink-0"
        >
          {gradePct >= 0 ? `+${gradePct.toFixed(1)}%` : `${gradePct.toFixed(1)}%`}
        </div>
      </div>

      {/* Interactive 3D / 2D / Profile Canvas */}
      <div ref={containerRef} className="relative flex-1 min-h-[160px] w-full">
        <canvas
          ref={canvasRef}
          data-testid="pack-map-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onWheel={handleWheel}
          className="block h-full w-full cursor-grab active:cursor-grabbing no-drag"
        />

        {/* Selected Rider Readout */}
        {selectedDot && (
          <div
            data-testid="pack-map-selected-rider"
            style={fontScale === 1 ? undefined : { zoom: fontScale }}
            className="pointer-events-auto no-drag absolute top-1.5 left-2 flex items-center gap-2 rounded border border-[#ff1f8e]/60 bg-[#0e1015]/92 px-2 py-0.5 text-[10px] text-white shadow"
          >
            <span className="font-bold truncate max-w-[120px]">{selectedDot.name}</span>
            <span className="font-mono-tabular text-[#ff1f8e] font-bold">
              {selectedDot.wkg.toFixed(1)} W/kg
            </span>
            <span className="font-mono-tabular text-[#f97316]">
              {selectedDot.gapSec > 0 ? `+${selectedDot.gapSec}s` : `${selectedDot.gapSec}s`}
            </span>
            <button
              type="button"
              onClick={() => setSelectedAthleteId(null)}
              className="cursor-pointer text-zinc-400 hover:text-white"
              title="Clear selection"
            >
              ×
            </button>
          </div>
        )}

        {/* Group Summary Pill (when groups exist) */}
        {groups.length > 0 && (
          <div
            style={{ textShadow, ...(fontScale === 1 ? undefined : { zoom: fontScale }) }}
            className="pointer-events-none absolute bottom-6 left-2 flex flex-wrap gap-1 text-[9.5px] font-mono-tabular text-zinc-300"
          >
            {groups.slice(0, 3).map((g) => (
              <span
                key={g.id}
                className={`rounded border px-1 py-0.5 ${
                  g.isWatchingGroup
                    ? 'border-[#ff1f8e]/60 bg-[#ff1f8e]/20 text-white'
                    : 'border-white/10 bg-[#0e1015]/80 text-zinc-300'
                }`}
              >
                {g.label} ({g.riders})
              </span>
            ))}
          </div>
        )}

        {/* Bottom-left World & Rider Count */}
        <div
          data-testid="pack-map-world-label"
          style={{ textShadow, color: theme.textColor, ...(fontScale === 1 ? undefined : { zoom: fontScale }) }}
          className="pointer-events-none absolute bottom-1.5 left-2 text-[10px] font-mono-tabular font-bold"
        >
          {telemetry.route.worldName} · {telemetry.peloton?.totalNearby ?? dots.length} riders
        </div>

        {/* Camera Zoom & Reset Controls */}
        <div className="no-drag absolute bottom-1.5 right-6 flex items-center gap-1">
          <button
            type="button"
            data-testid="pack-map-zoom-in"
            onClick={() => adjustZoom(1.18)}
            title="Zoom in"
            className="cursor-pointer rounded border border-white/15 bg-[#181a21]/90 p-1 text-zinc-200 hover:border-[#ff1f8e] hover:text-white"
          >
            <Plus className="h-3 w-3" />
          </button>
          <button
            type="button"
            data-testid="pack-map-zoom-out"
            onClick={() => adjustZoom(0.85)}
            title="Zoom out"
            className="cursor-pointer rounded border border-white/15 bg-[#181a21]/90 p-1 text-zinc-200 hover:border-[#ff1f8e] hover:text-white"
          >
            <Minus className="h-3 w-3" />
          </button>
          <button
            type="button"
            data-testid="pack-map-reset-camera"
            onClick={resetCamera}
            title="Reset camera"
            className="cursor-pointer rounded border border-white/15 bg-[#181a21]/90 p-1 text-zinc-200 hover:border-[#f97316] hover:text-white"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        </div>
      </div>

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

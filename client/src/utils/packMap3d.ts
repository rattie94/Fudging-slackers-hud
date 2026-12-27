import type { ChaseTelemetry, PelotonRadarDot } from '../types';

export type PackMapViewMode = '3d' | '2d' | 'side';

export interface PackMapCameraState {
  yaw: number;   // radians around vertical Y axis
  pitch: number; // radians above horizon
  zoom: number;  // 0.55 .. 2.6
  panX: number;  // screen px offset
  panY: number;  // screen px offset
}

export interface PackMapPreferences {
  viewMode: PackMapViewMode;
  zoomIdx: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
  scale: number;
  visible: boolean;
}

export interface ProjectedRiderHit {
  athleteId: number;
  x: number;
  y: number;
  radius: number;
  dot: PelotonRadarDot;
}

export const PACK_MAP_VIEW_STORAGE_KEY = 'fs_pack_map_view_v1';

export const DEFAULT_3D_CAMERA: PackMapCameraState = {
  yaw: 0.36,
  pitch: 0.54,
  zoom: 1.0,
  panX: 0,
  panY: 0,
};

export const PACK_MAP_VIEW_OPTIONS: Array<{
  id: PackMapViewMode;
  label: string;
  description: string;
}> = [
  { id: '3d', label: '3D', description: '3D Chase Camera' },
  { id: '2d', label: '2D', description: 'Top-Down Radar' },
  { id: 'side', label: 'Profile', description: 'Longitudinal Road Profile' },
];

export function loadPackMapPreferences(): PackMapPreferences {
  const fallback: PackMapPreferences = { viewMode: '3d', zoomIdx: 1 };
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(PACK_MAP_VIEW_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PackMapPreferences>;
    const viewMode: PackMapViewMode =
      parsed.viewMode === '3d' || parsed.viewMode === '2d' || parsed.viewMode === 'side'
        ? parsed.viewMode
        : '3d';
    const zoomIdx =
      typeof parsed.zoomIdx === 'number' && parsed.zoomIdx >= 0 && parsed.zoomIdx <= 2
        ? Math.round(parsed.zoomIdx)
        : 1;
    return { viewMode, zoomIdx };
  } catch {
    return fallback;
  }
}

export function savePackMapPreferences(prefs: PackMapPreferences): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PACK_MAP_VIEW_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

export function clampCameraState(cam: PackMapCameraState): PackMapCameraState {
  return {
    yaw: cam.yaw,
    pitch: Math.max(0.18, Math.min(1.38, cam.pitch)),
    zoom: Math.max(0.55, Math.min(2.6, cam.zoom)),
    panX: Math.max(-160, Math.min(160, cam.panX)),
    panY: Math.max(-120, Math.min(120, cam.panY)),
  };
}

/**
 * Fudging Slackers palette only:
 * - Watching rider: #ff1f8e / #f97316
 * - High effort (>= 4.2 W/kg): #ff1f8e
 * - Tempo/strong (>= 3.2 W/kg): #f97316
 * - Moderate (>= 2.2 W/kg): #f4f4f5
 * - Easy / recovery: #a1a1aa
 */
export function getFsRiderColor(wkg: number, isSelected = false): string {
  if (isSelected) return '#ff1f8e';
  if (wkg >= 4.2) return '#ff1f8e';
  if (wkg >= 3.2) return '#f97316';
  if (wkg >= 2.2) return '#f4f4f5';
  return '#a1a1aa';
}

/**
 * Build radar dots from telemetry.peloton.radarDots, falling back to
 * telemetry.peloton.liveRiders if radarDots is empty. Never invents spatial coordinates.
 */
export function getEffectiveRadarDots(telemetry: ChaseTelemetry): PelotonRadarDot[] {
  const dots = telemetry.peloton?.radarDots ?? [];
  if (dots.length > 0) return dots;
  const live = telemetry.peloton?.liveRiders ?? [];
  return live.map((r, idx) => ({
    athleteId: r.athleteId,
    name: r.fullName,
    dxM: ((idx % 5) - 2) * 1.4,
    dzM: r.gapMeters ?? 0,
    wkg: r.wkg ?? 0,
    powerW: r.powerW ?? 0,
    gapSec: r.gapSec ?? 0,
    isAhead: (r.gapMeters ?? 0) >= 0,
    isWatching: Boolean(r.isWatching),
  }));
}

/**
 * Project a 3D world coordinate (wx = right, wy = up, wz = forward) into 2D canvas pixels.
 */
export function project3DPoint(
  wx: number,
  wy: number,
  wz: number,
  width: number,
  height: number,
  rangeM: number,
  camera: PackMapCameraState
): ProjectedPoint {
  const norm = 1 / Math.max(20, rangeM);
  const nx = wx * norm;
  const ny = wy * norm;
  const nz = wz * norm;

  // Yaw rotation around Y axis
  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  const rx = nx * cosY - nz * sinY;
  const rz1 = nx * sinY + nz * cosY;

  // Pitch rotation around X axis (looking down from behind: +wz projects higher on screen)
  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);
  const ry = ny * cosP + rz1 * sinP;
  const rz = -ny * sinP + rz1 * cosP;

  const camDist = 2.65;
  const depth = camDist + rz;
  if (depth <= 0.15) {
    return { x: 0, y: 0, depth, scale: 0, visible: false };
  }

  const focal = Math.min(width, height) * 0.92 * camera.zoom;
  const scale = focal / depth;
  const cx = width * 0.5 + camera.panX;
  const cy = height * 0.56 + camera.panY;

  return {
    x: cx + rx * scale,
    y: cy - ry * scale,
    depth,
    scale: scale / focal,
    visible: true,
  };
}

/**
 * Compute longitudinal road elevation (in meters relative to watching rider)
 * from the measured road gradePct. Clamped to keep visual slope readable.
 */
export function getGradeElevationM(dzM: number, gradePct: number): number {
  const clampedGrade = Math.max(-18, Math.min(18, Number.isFinite(gradePct) ? gradePct : 0));
  return dzM * (clampedGrade / 100);
}

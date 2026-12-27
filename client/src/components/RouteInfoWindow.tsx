import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Flag, MapPin, Navigation, Palette, Pencil, Pin, PinOff, RefreshCw, RotateCcw, Search, Settings, Trash2, Users, X } from 'lucide-react';
import type { ChaseTelemetry, RouteElevationPoint, RouteSegmentInfo } from '../types';
import { ColorPaletteInput, PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, useRightClickBar } from './WindowContextMenu';
import { hexToRgba, isObsBroadcastMode, useGlobalHudPrefs, usePanelTheme } from '../utils/panelTheme';
import { formatMeters } from '../utils/units';
import { useWindowRefreshController } from '../utils/refreshManager';
import { RefreshControlBar } from './RefreshControlBar';
import { apiFetch } from '../utils/apiClient';
import {
  buildActiveGhostDisplay,
  buildCompletedSegmentViewModel,
  selectActiveGhostEffort,
  shouldTriggerPbCelebration,
} from '../utils/ghostDisplay';
import {
  DEFAULT_SPRINT_WARNING_DISTANCE_M,
  SPRINT_WARNING_OPTIONS_M,
  shouldShowUpcomingSprint,
} from '../utils/sprintVisibility';
import { computeElevationPinLayout, type ElevationClusterMember } from '../utils/elevationPinLayout';
import { computeProportionateAltRange, smoothElevationPoints } from '../utils/elevationSmoothing';
import { ZWIFT_POWERUPS, ZwiftPowerUpBadge, type ZwiftPowerUpId } from './ZwiftPowerUps';
import {
  DEFAULT_PIN_SETTINGS,
  getCategoryColor,
  GroupPodPin,
  loadPinSettings,
  PinGlyph,
  PinsSettingsPanel,
  savePinSettings,
  type PinSettings,
  type PinStyleId,
} from './ElevationPins';

export interface ElevationSettings {
  dataFields: number;
  disableRouteOptimization: boolean;
  useGroupsView: boolean;
  showMaxElevation: boolean;
  showCurrentAltitude: boolean;
  showRouteMaxZoomed: boolean;
  showProfileOutline: boolean;
  showSegments: boolean;
  showSegmentFinish: boolean;
  showSegmentColorBar: boolean;
  sprintBarColor: string;
  climbBarColor: string;
  segmentBarOpacity: number;
  minSegmentLength: number;
  nextSegmentData: boolean;
  nextSegmentAutoHideM: number;
  sprintWarningDistanceM: number;
  showRouteBannerWhenIdle: boolean;
  includeDistanceToEnd: boolean;
  showEventPowerups: boolean;
  showStartPenBanner: boolean;
  showAllArches: boolean;
  includeLoops: boolean;
  showLapMarkers: boolean;
  showCompletedLaps: boolean;
  showXAxis: boolean;
  kmIncrements: number;
  invertXAxis: boolean;
  showLineAhead: boolean;
  lineAheadMeters: number;
  lineAheadStyle: 'Solid' | 'Dashed' | 'Dotted';
  lineAheadColor: string;
  gradientScheme: 'Veloviewer' | 'FS Neon' | 'Zwift';
  gradientOpacity: number;
  fontScale: number;
  startLineType: 'Solid' | 'Dashed' | 'Dotted' | 'None';
  finishLineType: 'Double Dashed' | 'Dashed' | 'Solid' | 'None';
  lineSize: number;
  lineTextColor: string;
  segmentTextDirection: 'Up' | 'Down' | 'Horizontal';
  theme: 'Semi' | 'FS Neon' | 'Transparent';
  solidBackground: boolean;
  bgColor: string;
  dataTransparency: number;
  overrideDistanceM: number;
  overrideLaps: number;
  yAxisMin: number;
  singleLapView: boolean;
  profileZoom: boolean;
  remainingRouteOnly: boolean;
  showNextMeters: number;
  showPrevMeters: number;
  zoomToNextSegment: boolean;
  onlyWithinApproach: boolean;
  approachMeters: number;
  afterLastShowFinalKm: boolean;
  enableZoomSlider: boolean;
  profileHeightPx: number;
  verticalExaggeration: number;
}

export const DEFAULT_ELEVATION_SETTINGS: ElevationSettings = {
  dataFields: 1,
  disableRouteOptimization: false,
  useGroupsView: false,
  showMaxElevation: true,
  showCurrentAltitude: false,
  showRouteMaxZoomed: false,
  showProfileOutline: true,
  showSegments: true,
  showSegmentFinish: true,
  showSegmentColorBar: true,
  sprintBarColor: '#22c55e',
  climbBarColor: '#f97316',
  segmentBarOpacity: 0.28,
  minSegmentLength: 50,
  nextSegmentData: true,
  nextSegmentAutoHideM: 1500,
  sprintWarningDistanceM: DEFAULT_SPRINT_WARNING_DISTANCE_M,
  showRouteBannerWhenIdle: false,
  includeDistanceToEnd: true,
  showEventPowerups: true,
  showStartPenBanner: false,
  showAllArches: true,
  includeLoops: true,
  showLapMarkers: true,
  showCompletedLaps: true,
  showXAxis: false,
  kmIncrements: 0,
  invertXAxis: false,
  showLineAhead: false,
  lineAheadMeters: 1000,
  lineAheadStyle: 'Solid',
  lineAheadColor: '#ff8000',
  gradientScheme: 'Veloviewer',
  gradientOpacity: 0.7,
  fontScale: 0.5,
  startLineType: 'Solid',
  finishLineType: 'Double Dashed',
  lineSize: 1,
  lineTextColor: '#ffffff',
  segmentTextDirection: 'Up',
  theme: 'Semi',
  solidBackground: false,
  bgColor: '#000000',
  dataTransparency: 0.5,
  overrideDistanceM: 0,
  overrideLaps: 0,
  yAxisMin: 200,
  singleLapView: false,
  profileZoom: false,
  remainingRouteOnly: false,
  showNextMeters: 5000,
  showPrevMeters: 500,
  zoomToNextSegment: false,
  onlyWithinApproach: false,
  approachMeters: 100,
  afterLastShowFinalKm: false,
  enableZoomSlider: false,
  profileHeightPx: 185,
  verticalExaggeration: 1.65,
};

const STORAGE_KEY = 'fs-elevation-settings-v2';

function loadElevationSettings(): ElevationSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_ELEVATION_SETTINGS;
    return { ...DEFAULT_ELEVATION_SETTINGS, ...(JSON.parse(raw) as Partial<ElevationSettings>) };
  } catch {
    return DEFAULT_ELEVATION_SETTINGS;
  }
}

interface ZwiftRouteOption {
  id: number;
  name: string;
  slug: string;
  world: string;
  totalKm: number;
  elevationM: number;
  lap: boolean;
  hasRealProfile: boolean;
}

interface RouteInfoWindowProps {
  telemetry: ChaseTelemetry;
  apiBase?: string;
  standaloneWindow?: boolean;
  initialSettingsOpen?: boolean;
  onWatchRider?: (target: 'auto' | 'self' | number) => void;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

function gradeToColor(grade: number, scheme: ElevationSettings['gradientScheme']): string {
  if (scheme === 'FS Neon') {
    if (grade >= 7) return '#ff1f8e';
    if (grade >= 4) return '#f5b700';
    if (grade >= 1.5) return '#c084fc';
    return '#38bdf8';
  }
  if (scheme === 'Zwift') {
    if (grade >= 8) return '#ef4444';
    if (grade >= 5) return '#f97316';
    if (grade >= 2.5) return '#eab308';
    return '#22d3ee';
  }
  // Authentic VeloViewer climb difficulty color scale:
  // downhill blue/cyan -> flat green -> gentle lime -> steady yellow -> moderate orange -> steep red -> brutal crimson/maroon
  if (grade >= 13) return '#450a0a';
  if (grade >= 10) return '#991b1b';
  if (grade >= 7.5) return '#ef4444';
  if (grade >= 5) return '#f97316';
  if (grade >= 3) return '#eab308';
  if (grade >= 1.5) return '#84cc16';
  if (grade >= -0.5) return '#22c55e';
  if (grade >= -3) return '#06b6d4';
  return '#2563eb';
}

function interpolateAlt(pts: RouteElevationPoint[], km: number): number {
  if (pts.length === 0) return 10;
  if (km <= pts[0].km) return pts[0].alt;
  if (km >= pts[pts.length - 1].km) return pts[pts.length - 1].alt;
  for (let i = 0; i < pts.length - 1; i++) {
    if (km >= pts[i].km && km <= pts[i + 1].km) {
      const span = Math.max(0.0001, pts[i + 1].km - pts[i].km);
      const t = (km - pts[i].km) / span;
      return pts[i].alt + t * (pts[i + 1].alt - pts[i].alt);
    }
  }
  return pts[pts.length - 1].alt;
}

function lineDashArray(type: string): string | undefined {
  if (type === 'Dashed') return '4 3';
  if (type === 'Double Dashed') return '3 2 1 2';
  if (type === 'Dotted') return '1.5 2.5';
  return undefined;
}

export const RouteInfoWindow: React.FC<RouteInfoWindowProps> = ({
  telemetry,
  apiBase,
  standaloneWindow = false,
  initialSettingsOpen = false,
  onWatchRider,
  onRefresh,
  onClose,
}) => {
  const [settings, setSettings] = useState<ElevationSettings>(loadElevationSettings);
  const [pins, setPins] = useState<PinSettings>(loadPinSettings);
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const [routePickerOpen, setRoutePickerOpen] = useState(false);
  const [sprintEditorOpen, setSprintEditorOpen] = useState(false);
  const [markedStartKm, setMarkedStartKm] = useState<number | null>(null);
  const [newSegName, setNewSegName] = useState('');
  const [newSegType, setNewSegType] = useState<'sprint' | 'climb'>('sprint');
  const [sprintBusy, setSprintBusy] = useState(false);
  const [routeCatalog, setRouteCatalog] = useState<ZwiftRouteOption[]>([]);
  const [routeSearch, setRouteSearch] = useState('');
  const [routeWorldFilter, setRouteWorldFilter] = useState<string>('ALL');
  const [manualRouteLocked, setManualRouteLocked] = useState(false);
  const [phaseLocked, setPhaseLocked] = useState(false);
  const [routeBusy, setRouteBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const didInitResizeRef = useRef(false);
  const stripContainerRef = useRef<HTMLDivElement>(null);
  const [measuredStripH, setMeasuredStripH] = useState<number>(() => settings.profileHeightPx || 185);
  const [measuredStripW, setMeasuredStripW] = useState<number>(() => window.innerWidth || 1200);
  const [fullPackOverride, setFullPackOverride] = useState(false);
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(
    settingsOpen || pinsOpen || styleOpen || routePickerOpen || sprintEditorOpen
  );
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const { prefs } = useGlobalHudPrefs();
  const isImp = prefs.units === 'imperial';
  const resolvedApiBase = (apiBase || window.location.origin).replace(/\/$/, '');

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('route', {
    bgColor: '#120616',
    bgOpacity: 0,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: false,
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

  const telemetryTsMs =
    typeof telemetry.timestamp === 'number'
      ? telemetry.timestamp
      : telemetry.timestamp
        ? Date.parse(String(telemetry.timestamp)) || Date.now()
        : Date.now();

  const refreshCtrl = useWindowRefreshController({
    windowKey: 'route',
    dataType: 'telemetry',
    externalTimestampMs: telemetryTsMs,
    wsConnected: telemetry.connected,
    onRefresh: onRefresh ?? (async () => {}),
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    savePinSettings(pins);
  }, [pins]);

  useEffect(() => {
    const el = stripContainerRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      const nextH = Math.round(rect.height);
      const nextW = Math.round(rect.width);
      if (nextH >= 80) setMeasuredStripH(nextH);
      if (nextW >= 240) setMeasuredStripW(nextW);
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [standaloneWindow, settingsOpen, pinsOpen, styleOpen, routePickerOpen, sprintEditorOpen, settings.profileHeightPx]);

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    const anyDrawerOpen = settingsOpen || pinsOpen || styleOpen || routePickerOpen || sprintEditorOpen;
    if (!didInitResizeRef.current) {
      didInitResizeRef.current = true;
      if (!anyDrawerOpen) return;
    }
    const baseProfileH = Math.max(100, Math.min(420, settings.profileHeightPx || 185));
    const h =
      settingsOpen || pinsOpen
        ? Math.max(640, baseProfileH + 460)
        : routePickerOpen || sprintEditorOpen
          ? Math.max(460, baseProfileH + 300)
          : styleOpen
            ? Math.max(290, baseProfileH + 140)
            : baseProfileH;
    void window.electronOverlay?.resizeSelf(null, h);
  }, [
    settingsOpen,
    pinsOpen,
    styleOpen,
    routePickerOpen,
    sprintEditorOpen,
    settings.profileHeightPx,
    standaloneWindow,
    isElectron,
  ]);

  useEffect(() => {
    if (!routePickerOpen) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch(`${resolvedApiBase}/api/routes`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          routes?: ZwiftRouteOption[];
          manualRouteLocked?: boolean;
          phaseLocked?: boolean;
        };
        if (cancelled) return;
        if (Array.isArray(data.routes)) setRouteCatalog(data.routes);
        setManualRouteLocked(Boolean(data.manualRouteLocked));
        setPhaseLocked(Boolean(data.phaseLocked));
      } catch {
        // ignore transient errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [routePickerOpen, resolvedApiBase]);

  const selectZwiftRoute = async (payload: { id?: number; name?: string; auto?: boolean }) => {
    setRouteBusy(true);
    try {
      const res = await apiFetch(`${resolvedApiBase}/api/route/select`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = (await res.json()) as { manualRouteLocked?: boolean };
        setManualRouteLocked(Boolean(data.manualRouteLocked));
        if (!payload.auto) {
          setRoutePickerOpen(false);
        }
      }
    } finally {
      setRouteBusy(false);
    }
  };

  const nudgeRoutePos = async (payload: { deltaKm?: number; resetPhase?: boolean }) => {
    setRouteBusy(true);
    try {
      const res = await apiFetch(`${resolvedApiBase}/api/route/nudge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = (await res.json()) as { phaseLocked?: boolean };
        setPhaseLocked(Boolean(data.phaseLocked));
      }
    } finally {
      setRouteBusy(false);
    }
  };

  const saveEditedSegments = async (nextSegments: RouteSegmentInfo[] | null, reset = false) => {
    setSprintBusy(true);
    try {
      await apiFetch(`${resolvedApiBase}/api/route/segments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reset ? { reset: true } : { segments: nextSegments }),
      });
    } finally {
      setSprintBusy(false);
    }
  };

  const update = <K extends keyof ElevationSettings>(key: K, val: ElevationSettings[K]) => {
    setSettings((s) => ({ ...s, [key]: val }));
  };

  const updatePins = <K extends keyof PinSettings>(key: K, val: PinSettings[K]) => {
    setPins((p) => ({ ...p, [key]: val }));
  };

  const { route } = telemetry;
  const lapMultiplier = settings.singleLapView
    ? 1
    : Math.max(1, settings.overrideLaps > 0 ? settings.overrideLaps : 1);
  const rawTotalKm =
    settings.overrideDistanceM > 0
      ? settings.overrideDistanceM / 1000
      : Math.max(0.5, route.totalKm * lapMultiplier);

  const pts =
    route.elevationProfile.length > 1
      ? route.elevationProfile
      : [
          { km: 0, alt: 10, grade: 0 },
          { km: rawTotalKm * 0.25, alt: 18, grade: 1.5 },
          { km: rawTotalKm * 0.5, alt: 14, grade: -0.6 },
          { km: rawTotalKm * 0.75, alt: 24, grade: 2.2 },
          { km: rawTotalKm, alt: 12, grade: 0 },
        ];

  const riddenKm = Math.min(rawTotalKm, Math.max(0, route.riddenKm));
  const sprint = shouldShowUpcomingSprint(route.nextSprint, settings.sprintWarningDistanceM)
    ? route.nextSprint
    : null;
  const climb = route.nextClimb;
  const activeTarget =
    sprint?.inSegment
      ? sprint
      : climb?.inSegment
      ? climb
      : sprint && climb
      ? sprint.distanceToStartM <= climb.distanceToStartM
        ? sprint
        : climb
      : sprint || climb;

  // Determine active X-axis window [viewStartKm, viewEndKm]
  let viewStartKm = 0;
  let viewEndKm = rawTotalKm;
  let autoZoomActive = false;

  const shouldSmartAutoZoom =
    !fullPackOverride &&
    prefs.autoZoomSegments &&
    !settings.profileZoom &&
    !settings.zoomToNextSegment &&
    Boolean(activeTarget) &&
    (activeTarget!.inSegment || activeTarget!.distanceToStartM <= 500);

  if (
    shouldSmartAutoZoom ||
    (!fullPackOverride &&
      settings.zoomToNextSegment &&
      activeTarget &&
      (!settings.onlyWithinApproach || activeTarget.distanceToStartM <= settings.approachMeters))
  ) {
    const segLenKm = Math.max(0.05, activeTarget!.lengthM / 1000);
    const endSeg = activeTarget!.inSegment
      ? riddenKm + Math.max(0, activeTarget!.distanceRemainingM ?? 0) / 1000
      : riddenKm + activeTarget!.distanceToStartM / 1000 + segLenKm;
    const startSeg = Math.max(0, endSeg - segLenKm);
    const padKm = Math.max(0.15, Math.min(0.35, segLenKm * 0.35));
    viewStartKm = Math.max(0, Math.min(riddenKm, startSeg) - padKm);
    viewEndKm = Math.min(rawTotalKm, endSeg + padKm);
    autoZoomActive = shouldSmartAutoZoom;
  } else if (!fullPackOverride && settings.profileZoom) {
    if (settings.remainingRouteOnly) {
      viewStartKm = riddenKm;
      viewEndKm = rawTotalKm;
    } else {
      viewStartKm = Math.max(0, riddenKm - settings.showPrevMeters / 1000);
      viewEndKm = Math.min(rawTotalKm, riddenKm + settings.showNextMeters / 1000);
    }
  } else if (
    !fullPackOverride &&
    settings.afterLastShowFinalKm &&
    !activeTarget &&
    rawTotalKm - riddenKm <= 2
  ) {
    viewStartKm = Math.max(0, rawTotalKm - 1);
    viewEndKm = rawTotalKm;
  }

  const viewSpanKm = Math.max(0.25, viewEndKm - viewStartKm);
  const smoothedPts = useMemo(() => smoothElevationPoints(pts, viewSpanKm), [pts, viewSpanKm]);
  const interiorPts = smoothedPts.filter((p) => p.km > viewStartKm && p.km < viewEndKm);
  const startAlt = interpolateAlt(smoothedPts, viewStartKm);
  const endAlt = interpolateAlt(smoothedPts, viewEndKm);
  const startGrade = interiorPts[0]?.grade ?? smoothedPts[0]?.grade ?? 0;
  const endGrade = interiorPts[interiorPts.length - 1]?.grade ?? smoothedPts[smoothedPts.length - 1]?.grade ?? 0;
  const renderPts: RouteElevationPoint[] = [
    { km: viewStartKm, alt: startAlt, grade: startGrade },
    ...interiorPts,
    { km: viewEndKm, alt: endAlt, grade: endGrade },
  ];

  const minAlt = Math.min(...renderPts.map((p) => p.alt));
  const rawMaxAlt = Math.max(...renderPts.map((p) => p.alt));
  const routeMaxAlt = Math.max(...smoothedPts.map((p) => p.alt));
  const displayedMaxAlt = settings.showRouteMaxZoomed ? rawMaxAlt : routeMaxAlt;

  const isZoomedView =
    autoZoomActive ||
    settings.profileZoom ||
    (settings.zoomToNextSegment &&
      Boolean(activeTarget) &&
      (!settings.onlyWithinApproach || activeTarget!.distanceToStartM <= settings.approachMeters));

  const rawScaleRange = computeProportionateAltRange(minAlt, rawMaxAlt, viewSpanKm, isZoomedView);
  const roadAltAtRider = interpolateAlt(smoothedPts, riddenKm);
  const currentAlt = route.currentAltM ?? roadAltAtRider;

  const W = 1200;
  const H = Math.max(92, Math.round(measuredStripH - 8));
  const baseFloorPx = isZoomedView
    ? Math.round(Math.max(30, H * 0.24))
    : Math.round(Math.max(16, H * 0.14));
  const topHeadroomPx = Math.min(46, Math.max(26, Math.round(H * 0.22)));
  const usableHeight = Math.max(36, H - baseFloorPx - topHeadroomPx);
  const toFrac = (km: number) => {
    const frac = (km - viewStartKm) / viewSpanKm;
    const clamped = Math.max(0, Math.min(1, frac));
    return settings.invertXAxis ? 1 - clamped : clamped;
  };
  const toX = (km: number) => toFrac(km) * W;
  const toY = (alt: number) => {
    const linear = rawScaleRange > 0 ? Math.max(0, Math.min(1, (alt - minAlt) / rawScaleRange)) : 0;
    return H - baseFloorPx - linear * usableHeight;
  };

  const maxLineY = toY(rawMaxAlt);
  const riderFrac = toFrac(riddenKm);
  const riderX = riderFrac * W;
  const riderY = toY(roadAltAtRider);
  const lineAheadKm = riddenKm + settings.lineAheadMeters / 1000;

  const visibleSegments = useMemo(() => {
    if (!settings.showSegments) return [];
    const seen = new Set<string>();
    return route.segments.filter((s) => {
      if (!settings.showAllArches && s.lengthM < settings.minSegmentLength) return false;
      const key = `${s.slug}:${s.fromKm.toFixed(3)}:${s.toKm.toFixed(3)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [route.segments, settings.showSegments, settings.showAllArches, settings.minSegmentLength]);

  // Build classified rider / group pins along the elevation profile
  const speedMps = Math.max(5, (telemetry.watching.state.speed || 32) / 3.6);
  const rosterIds = new Set((telemetry.roster ?? []).map((r) => r.id));
  const teamTags = pins.teamTagFilter
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  const emphasizeTerms = pins.emphasizeFilter
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  const isRobopacerName = (name: string) =>
    /^(A|B|C|D)\s+(Constance|Genie|Jacques|Yumi|Coco|Maria|Miguel|Bernie|Taylor|Anquetil|Brevet|Cadence|Diesel)/i.test(
      name.trim()
    );

  interface RenderedPin {
    id: string;
    kind?: 'rider' | 'cluster';
    km: number;
    alt: number;
    offsetPx: number;
    leftPct?: number;
    isPriority?: boolean;
    clusterCount?: number;
    clusterMembers?: ElevationClusterMember[];
    color: string;
    scale: number;
    isMe: boolean;
    isTeam?: boolean;
    isPacer?: boolean;
    label?: string;
    gapText?: string;
    avatarUrl?: string | null;
    wkg?: number | null;
    activePowerUpId?: ZwiftPowerUpId | null;
    isAttacking?: boolean;
    isStale?: boolean;
    groupPod?: {
      riders: number;
      gapLabel: string;
      avgWkg: number;
      isWatchingGroup?: boolean;
    };
    zIndex: number;
  }

  const staggeredLayout = useMemo(() => {
    if (settings.useGroupsView) {
      return { pins: [], offViewportAhead: 0, offViewportBehind: 0, totalPoolRiders: 0 };
    }
    return computeElevationPinLayout({
      telemetry,
      pts,
      riddenKm,
      rawTotalKm,
      viewStartKm,
      viewEndKm,
      speedMps,
      widthPx: Math.max(460, measuredStripW || 1200),
      heightPx: H,
      pinSize: pins.pinSize,
      colorByCategory: pins.colorByCategory,
      invertXAxis: settings.invertXAxis,
      teamTags,
      emphasizeTerms,
      rosterIds,
      pins,
      getCategoryColor,
      isRobopacerName,
    });
  }, [
    settings.useGroupsView,
    settings.invertXAxis,
    telemetry.peloton?.liveRiders,
    telemetry.peloton?.radarDots,
    telemetry.nearby,
    telemetry.roster,
    telemetry.watching.id,
    pts,
    riddenKm,
    rawTotalKm,
    viewStartKm,
    viewEndKm,
    speedMps,
    measuredStripW,
    H,
    pins,
  ]);

  const renderedPins: RenderedPin[] = [];

  if (settings.useGroupsView) {
    const pelotonGroups = telemetry.peloton?.groups ?? [];
    for (const g of pelotonGroups) {
      const kmPos = g.isWatchingGroup ? riddenKm : riddenKm - (g.gapSec * speedMps) / 1000;
      if (kmPos < viewStartKm - 0.1 || kmPos > viewEndKm + 0.1) continue;
      const clampedKm = Math.max(viewStartKm, Math.min(viewEndKm, kmPos));
      const fmtGap =
        g.gapSec === 0
          ? 'PACK'
          : `${g.gapSec < 0 ? '-' : '+'}${Math.floor(Math.abs(g.gapSec) / 60)}:${String(
              Math.abs(g.gapSec) % 60
            ).padStart(2, '0')}`;
      renderedPins.push({
        id: g.id,
        km: clampedKm,
        alt: g.isWatchingGroup ? roadAltAtRider : interpolateAlt(pts, clampedKm),
        offsetPx: 0,
        color: g.isWatchingGroup ? '#ff1f8e' : g.gapSec < 0 ? '#f5b700' : '#c084fc',
        scale: 1,
        isMe: false,
        groupPod: {
          riders: g.riders,
          gapLabel: fmtGap,
          avgWkg: g.avgWkg,
          isWatchingGroup: g.isWatchingGroup,
        },
        zIndex: g.isWatchingGroup ? 32 : 22,
      });
    }
  } else {
    renderedPins.push(...staggeredLayout.pins);
  }

  if (pins.showMyPin && !settings.useGroupsView && riddenKm >= viewStartKm && riddenKm <= viewEndKm) {
    const myNearby = (telemetry.nearby ?? []).find((r) => r.isWatching);
    const myWkg =
      myNearby?.wkg ??
      (telemetry.watching.weightKg && telemetry.watching.weightKg > 25
        ? telemetry.watching.state.power / telemetry.watching.weightKg
        : null);
    const myAttacking = Boolean(pins.attackGlow && myWkg !== null && myWkg >= 5.0);
    renderedPins.push({
      id: 'my-pin',
      km: riddenKm,
      alt: roadAltAtRider,
      offsetPx: 0,
      color: pins.colorByCategory
        ? getCategoryColor(telemetry.watching.pen, myWkg)
        : pins.myPinColor || '#ff1f8e',
      scale: 1.24,
      isMe: true,
      label: telemetry.watching.fullName,
      avatarUrl: myNearby?.avatarUrl ?? null,
      wkg: myWkg,
      activePowerUpId: myNearby?.activePowerUp?.id ?? null,
      isAttacking: myAttacking,
      gapText:
        pins.showMyWkgTag && myWkg !== null && myWkg > 0
          ? `${myWkg.toFixed(1)}w${myAttacking ? '⚡' : ''}`
          : undefined,
      zIndex: 40,
    });
  }

  const useSolidBg = settings.solidBackground || theme.bgOpacity > 1;
  const rootBg = settings.solidBackground
    ? settings.bgColor
    : theme.bgOpacity > 1
      ? hexToRgba(theme.bgColor, theme.bgOpacity)
      : 'transparent';

  const dataBoxAlpha =
    settings.theme === 'Transparent'
      ? 0
      : Math.max(0, Math.min(0.95, settings.dataTransparency));
  const dataBoxBg = `rgba(18, 6, 22, ${dataBoxAlpha})`;

  const unitDist = isImp ? 'mi' : 'km';
  const fmtKm = (km: number) =>
    isImp ? (km * 0.621371).toFixed(2) : km.toFixed(2);
  const fmtElevM = (m: number) =>
    isImp ? `${Math.round(m * 3.28084)}ft` : `${Math.round(m)}m`;

  const leadInKm = Math.max(0, route.leadInKm ?? 0);
  const hasLeadIn = settings.showStartPenBanner && leadInKm >= 0.05 && leadInKm < rawTotalKm - 0.1;

  // Top-left text: cleanly auto-hide Next Sprint banner when far away (configurable in Settings!)
  const leadInRemKm = hasLeadIn && riddenKm < leadInKm ? leadInKm - riddenKm : 0;
  const lapRemKm = Math.max(0, rawTotalKm - riddenKm);
  const lapFinishTarget =
    settings.showAllArches &&
    lapRemKm > 0.01 &&
    (!activeTarget || (!activeTarget.inSegment && lapRemKm * 1000 < activeTarget.distanceToStartM))
      ? {
          name: 'Lap Finish',
          inSegment: false,
          distanceToStartM: Math.round(lapRemKm * 1000),
          distanceRemainingM: 0,
          lengthM: 0,
          countdownSec:
            telemetry.watching.state.speed > 2
              ? Math.round((lapRemKm * 1000) / (telemetry.watching.state.speed / 3.6))
              : null,
        }
      : null;
  const displayTarget = lapFinishTarget ?? activeTarget;
  const targetAheadM =
    displayTarget && !displayTarget.inSegment ? displayTarget.distanceToStartM : Infinity;
  const withinAutoHide =
    Boolean(displayTarget) &&
    (settings.showAllArches ||
      displayTarget!.inSegment ||
      settings.nextSegmentAutoHideM <= 0 ||
      targetAheadM <= settings.nextSegmentAutoHideM);

  let leftFieldText: string | null = null;
  if (
    settings.nextSegmentData &&
    displayTarget &&
    withinAutoHide
  ) {
    const etaStr =
      displayTarget.countdownSec !== null && displayTarget.countdownSec > 0
        ? displayTarget.countdownSec >= 60
          ? ` (${Math.floor(displayTarget.countdownSec / 60)}m ${String(displayTarget.countdownSec % 60).padStart(2, '0')}s)`
          : ` (${displayTarget.countdownSec}s)`
        : '';
    if (displayTarget.inSegment) {
      const remKm = (displayTarget.distanceRemainingM ?? 0) / 1000;
      leftFieldText = `ACTIVE · ${displayTarget.name}: ${fmtKm(remKm)}${unitDist} left${etaStr} · ${Math.round(telemetry.watching.state.power || 0)}W`;
    } else if (settings.includeDistanceToEnd && displayTarget.lengthM > 0) {
      const startKm = displayTarget.distanceToStartM / 1000;
      const endKm = (displayTarget.distanceToStartM + displayTarget.lengthM) / 1000;
      leftFieldText = `${displayTarget.name}: ${fmtKm(startKm)} / ${fmtKm(endKm)}${unitDist}${etaStr}`;
    } else {
      const startKm = displayTarget.distanceToStartM / 1000;
      leftFieldText = `${displayTarget.name}: ${fmtKm(startKm)}${unitDist}${etaStr}`;
    }
  } else if (leadInRemKm > 0.01) {
    leftFieldText = `Lead-In → Start Banner: ${fmtKm(leadInRemKm)}${unitDist}`;
  } else if (settings.showRouteBannerWhenIdle) {
    if (settings.nextSegmentData && displayTarget) {
      const startKm = displayTarget.distanceToStartM / 1000;
      const etaStr =
        displayTarget.countdownSec !== null && displayTarget.countdownSec > 0
          ? displayTarget.countdownSec >= 60
            ? ` (${Math.floor(displayTarget.countdownSec / 60)}m ${String(displayTarget.countdownSec % 60).padStart(2, '0')}s)`
            : ` (${displayTarget.countdownSec}s)`
          : '';
      leftFieldText = `${displayTarget.name}: ${fmtKm(startKm)}${unitDist}${etaStr}`;
    } else {
      leftFieldText = null;
    }
  }

  const activeGhostEffort = useMemo(
    () =>
      selectActiveGhostEffort(
        telemetry.route.activeEfforts,
        telemetry.watching?.id,
        activeTarget?.name ?? null
      ),
    [telemetry.route.activeEfforts, telemetry.watching?.id, activeTarget?.name]
  );
  const activeGhostDisplay = useMemo(
    () => buildActiveGhostDisplay(activeGhostEffort),
    [activeGhostEffort]
  );
  const completedSegmentVm = useMemo(
    () =>
      buildCompletedSegmentViewModel(
        telemetry.route.lastCompletedSegment,
        telemetry.watching?.id
      ),
    [telemetry.route.lastCompletedSegment, telemetry.watching?.id]
  );
  const lastCelebratedAttemptIdRef = useRef<string | null>(null);
  const [celebratingAttemptId, setCelebratingAttemptId] = useState<string | null>(null);

  useEffect(() => {
    lastCelebratedAttemptIdRef.current = null;
    setCelebratingAttemptId(null);
  }, [telemetry.watching?.id]);

  useEffect(() => {
    if (!completedSegmentVm) return;
    if (shouldTriggerPbCelebration(lastCelebratedAttemptIdRef.current, completedSegmentVm)) {
      lastCelebratedAttemptIdRef.current = completedSegmentVm.attemptId;
      setCelebratingAttemptId(completedSegmentVm.attemptId);
      const timer = window.setTimeout(() => {
        setCelebratingAttemptId((curr) => (curr === completedSegmentVm.attemptId ? null : curr));
      }, 4500);
      return () => window.clearTimeout(timer);
    }
  }, [completedSegmentVm]);

  const labelFontPx = Math.max(8, Math.round(11 * (0.65 + settings.fontScale * 0.7)));
  const dataFontPx = Math.max(12, Math.round(14 + settings.fontScale * 6));
  const isObs = isObsBroadcastMode();
  const showBar =
    !isObs &&
    (barOpen || settingsOpen || pinsOpen || styleOpen || routePickerOpen || sprintEditorOpen);
  const controlsVisibility = showBar ? 'flex' : 'hidden';

  // Predicted Chase Race Catch-Point pin along the elevation profile
  const catchKm =
    telemetry.derived.catchPredicted &&
    telemetry.derived.distanceToCatchKm !== null &&
    telemetry.derived.distanceToCatchKm > 0.05 &&
    telemetry.config.gapSec > 0
      ? riddenKm + telemetry.derived.distanceToCatchKm
      : null;
  const showCatchPin = catchKm !== null && catchKm >= viewStartKm && catchKm <= viewEndKm;

  const activeWorldClean = (route.worldName || '').replace(/\s*\(\d+\)\s*$/, '').trim();
  const availableWorlds = useMemo(() => {
    const set = new Set<string>();
    for (const r of routeCatalog) set.add(r.world);
    return Array.from(set).sort((a, b) => {
      if (a.toLowerCase() === activeWorldClean.toLowerCase()) return -1;
      if (b.toLowerCase() === activeWorldClean.toLowerCase()) return 1;
      return a.localeCompare(b);
    });
  }, [routeCatalog, activeWorldClean]);

  const filteredRoutes = useMemo(() => {
    const q = routeSearch.trim().toLowerCase();
    return routeCatalog
      .filter((r) => {
        if (routeWorldFilter !== 'ALL' && r.world !== routeWorldFilter) return false;
        if (!q) return true;
        return r.name.toLowerCase().includes(q) || r.world.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        const aInWorld = a.world.toLowerCase() === activeWorldClean.toLowerCase() ? 0 : 1;
        const bInWorld = b.world.toLowerCase() === activeWorldClean.toLowerCase() ? 0 : 1;
        if (aInWorld !== bInWorld) return aInWorld - bInWorld;
        return a.name.localeCompare(b.name);
      });
  }, [routeCatalog, routeSearch, routeWorldFilter, activeWorldClean]);

  const availablePowerUpIds: ZwiftPowerUpId[] = ['aero', 'feather', 'draft', 'anvil', 'ghost'];
  const recommendedPowerUp: ZwiftPowerUpId | null =
    activeTarget?.type === 'climb' ? 'feather' : activeTarget?.type === 'sprint' ? 'aero' : null;
  const inActiveSegment = Boolean(activeTarget?.inSegment);
  const activeSegColor =
    activeTarget?.type === 'climb' ? settings.climbBarColor : settings.sprintBarColor;
  const activeSegRemPct =
    inActiveSegment && activeTarget
      ? Math.max(
          0,
          Math.min(
            100,
            ((displayTarget!.distanceRemainingM ?? 0) / Math.max(1, displayTarget!.lengthM)) * 100
          )
        )
      : 0;

  return (
    <div
      onClickCapture={onWindowClick}
      onContextMenu={onContextMenu}
      className={`group relative overflow-hidden select-none ${
        standaloneWindow ? 'min-h-screen flex flex-col' : 'rounded-lg'
      }`}
      style={{
        opacity: theme.windowOpacity,
        ...(fontScale === 1 ? undefined : { zoom: fontScale }),
        backgroundColor: rootBg,
        border: settings.showProfileOutline
          ? theme.showBorders
            ? `1px solid ${theme.borderColor}55`
            : '1px solid rgba(255, 31, 142, 0.25)'
          : 'none',
        outline: 'none',
        boxShadow: settings.showProfileOutline && useSolidBg ? '0 10px 30px rgba(0, 0, 0, 0.28)' : 'none',
      }}
    >
      {/* Sleek Auto-Hide Hover Titlebar (drag-region ONLY on left title so buttons ALWAYS click cleanly!) */}
      <div
        className={`absolute top-0 left-0 right-0 z-40 items-center justify-between bg-[#0e1118]/92 px-3 py-1.5 border-b border-white/10 backdrop-blur-md ${controlsVisibility}`}
      >
        <div
          className={`flex items-center gap-2 flex-1 min-w-0 pr-2 ${
            standaloneWindow && isElectron ? 'drag-region' : ''
          }`}
        >
          <img src="/fs-logo.png" alt="FS" className="h-4 w-4 object-contain shrink-0" draggable={false} />
          <span className="text-xs font-extrabold tracking-wide text-amber-300 truncate">
            FS Elevation &amp; Segments
          </span>
        </div>
        <div className="flex items-center gap-1.5 no-drag shrink-0">
          {/* Quick 1-click Profile Size presets (S / M / L / XL) */}
          <div
            className="inline-flex items-center rounded-md border border-white/10 bg-black/30 p-0.5"
            title="Profile Height Size (or drag any window edge to resize)"
          >
            {(
              [
                { label: 'S', px: 125 },
                { label: 'M', px: 185 },
                { label: 'L', px: 255 },
                { label: 'XL', px: 340 },
              ] as const
            ).map((preset) => {
              const active = Math.abs((settings.profileHeightPx || 185) - preset.px) <= 22;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => update('profileHeightPx', preset.px)}
                  className={`no-drag cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-black transition ${
                    active
                      ? 'bg-amber-400/15 text-amber-100'
                      : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => update('useGroupsView', !settings.useGroupsView)}
            title="Switch between Individual Rider pins and Peloton Groups pins"
            className={`no-drag cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold transition border ${
              settings.useGroupsView
                ? 'bg-amber-500/10 border-amber-400/35 text-amber-100'
                : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'
            }`}
          >
            <Users className="h-3 w-3 shrink-0" />
            <span>{settings.useGroupsView ? 'Groups' : 'Riders'}</span>
          </button>
          <button
            type="button"
            onClick={() => setFullPackOverride((v) => !v)}
            title="Switch between Segment Auto-Zoom and Full Route Pack View"
            className={`no-drag cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold transition border ${
              fullPackOverride
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                : isZoomedView
                  ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                  : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'
            }`}
          >
            <span>{fullPackOverride ? 'Full Pack' : isZoomedView ? 'Seg Zoom' : 'Auto Zoom'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSprintEditorOpen((o) => !o);
              setRoutePickerOpen(false);
              setSettingsOpen(false);
              setPinsOpen(false);
              setStyleOpen(false);
            }}
            title="Live Sprint & KOM Editor — 1-click Mark Start / Mark End while riding"
            className={`no-drag cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold transition border ${
              sprintEditorOpen || markedStartKm !== null
                ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200 shadow-[0_0_8px_rgba(52,211,153,0.45)]'
                : 'bg-white/[0.04] border-white/10 text-zinc-300 hover:bg-white/[0.08]'
            }`}
          >
            <Pencil className="h-3 w-3 shrink-0" />
            <span>{markedStartKm !== null ? 'Marking…' : 'Sprints'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setRoutePickerOpen((o) => !o);
              setSprintEditorOpen(false);
              setSettingsOpen(false);
              setPinsOpen(false);
              setStyleOpen(false);
            }}
            title="Select Zwift Route (353 routes) or Auto-Align Pin Position"
            className={`no-drag cursor-pointer inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold transition border ${
              routePickerOpen
                ? 'bg-emerald-500/25 border-emerald-400/70 text-emerald-200'
                : 'bg-white/10 border-white/15 text-zinc-100 hover:bg-white/20'
            }`}
          >
            <Navigation className="h-3 w-3 text-emerald-400 shrink-0" />
            <span className="max-w-[145px] truncate">{route.routeName}</span>
            <ChevronDown className="h-3 w-3 opacity-75 shrink-0" />
          </button>
          <RefreshControlBar controller={refreshCtrl} dataType="telemetry" compact />
          <button
            type="button"
            onClick={() => {
              setSettingsOpen((o) => !o);
              setPinsOpen(false);
              setStyleOpen(false);
              setRoutePickerOpen(false);
            }}
            title="Elevation with Segments - Settings"
            className={`no-drag cursor-pointer rounded p-1 transition ${
              settingsOpen ? 'bg-sky-500/25 text-sky-300' : 'text-zinc-200 hover:bg-white/15'
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setPinsOpen((o) => !o);
              setSettingsOpen(false);
              setStyleOpen(false);
              setRoutePickerOpen(false);
            }}
            title="Pins - Settings (choose pin style, colors & team tags)"
            className={`no-drag cursor-pointer rounded p-1 transition ${
              pinsOpen
                ? 'bg-pink-500/25 text-pink-300'
                : 'text-pink-400 hover:bg-white/15 hover:text-pink-300'
            }`}
          >
            <MapPin className="h-3.5 w-3.5 fill-pink-500/40" />
          </button>
          <button
            type="button"
            onClick={() => {
              setStyleOpen((o) => !o);
              setSettingsOpen(false);
              setPinsOpen(false);
              setRoutePickerOpen(false);
            }}
            title="Window Transparency & Colors"
            className={`no-drag cursor-pointer rounded p-1 transition ${
              styleOpen ? 'bg-pink-500/25 text-pink-200' : 'text-zinc-200 hover:bg-white/15'
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
          </button>
          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              title={alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}
              className="no-drag cursor-pointer rounded p-1 text-amber-300 hover:bg-white/15"
            >
              {alwaysOnTop ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close Window"
              className="no-drag cursor-pointer rounded p-1 text-zinc-300 hover:bg-white/15 hover:text-red-400"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Full-Width Profile Strip — Dynamically fills full window height or chosen Profile Height */}
      <div
        ref={stripContainerRef}
        style={
          standaloneWindow &&
          !settingsOpen &&
          !pinsOpen &&
          !styleOpen &&
          !routePickerOpen &&
          !sprintEditorOpen
            ? undefined
            : { height: `${Math.max(100, Math.min(420, settings.profileHeightPx || 185))}px` }
        }
        className={`relative w-full ${
          standaloneWindow &&
          !settingsOpen &&
          !pinsOpen &&
          !styleOpen &&
          !routePickerOpen &&
          !sprintEditorOpen
            ? 'h-screen'
            : 'shrink-0'
        } flex flex-col justify-end overflow-hidden`}
      >
        {/* Top Overlay Row: Left Next-Segment Box + Right Grade Box (NO drag-region here so hover titlebar buttons never get blocked!) */}
        <div className="pointer-events-none absolute top-0 left-0 right-0 z-20 flex items-start justify-between px-1.5 pt-1">
          {/* Top-Left Semi-Transparent Data Box + Power-Ups Available Strip */}
          {(settings.dataFields > 0 && leftFieldText) || activeGhostDisplay || completedSegmentVm ? (
            <div className="flex flex-wrap items-center gap-1.5 max-w-[75%]">
              {settings.dataFields > 0 && leftFieldText && (
              <div
                style={{
                  backgroundColor: dataBoxBg,
                  color: theme.textColor,
                  fontSize: `${dataFontPx}px`,
                  textShadow: '0 1px 4px rgba(0,0,0,0.95)',
                  borderColor: inActiveSegment
                    ? activeSegColor
                    : autoZoomActive
                      ? 'rgba(255,31,142,0.85)'
                      : 'rgba(255,31,142,0.35)',
                  boxShadow: inActiveSegment ? `0 0 14px ${activeSegColor}77` : undefined,
                }}
                className={`relative overflow-hidden rounded border px-3 py-1 font-sans font-semibold tracking-tight leading-tight inline-flex items-center gap-2 ${
                  inActiveSegment ? 'min-w-[270px] justify-between' : 'truncate'
                }`}
              >
                {inActiveSegment && (
                  <div
                    className="pointer-events-none absolute inset-y-0 left-0 z-0 transition-[width] duration-300 ease-linear"
                    style={{
                      width: `${activeSegRemPct}%`,
                      background: `linear-gradient(90deg, ${activeSegColor}f0 0%, ${activeSegColor}cc 82%, ${activeSegColor}ff 100%)`,
                      borderRight: activeSegRemPct > 1 ? '2px solid rgba(255,255,255,0.95)' : 'none',
                      boxShadow: `0 0 12px ${activeSegColor}`,
                    }}
                  />
                )}
                <span className="relative z-10 truncate">{leftFieldText}</span>
                {inActiveSegment && activeTarget ? (
                  <span className="relative z-10 shrink-0 rounded bg-black/55 border border-white/30 px-1.5 py-0.5 text-[10px] font-black font-mono-tabular uppercase tracking-wider text-white">
                    {Math.round(activeSegRemPct)}% LEFT
                  </span>
                ) : autoZoomActive && activeTarget ? (
                  <span className="relative z-10 shrink-0 rounded bg-pink-500/85 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-white animate-pulse">
                    AUTO-ZOOM
                  </span>
                ) : null}
              </div>
              )}
              {activeGhostDisplay?.kind === 'ready' && (
                <div
                  style={{ backgroundColor: dataBoxBg }}
                  className="pointer-events-auto inline-flex items-center gap-2 rounded px-2 py-0.5 text-[11px] font-bold text-zinc-100 shrink-0 border border-pink-500/45"
                  title={`${activeGhostDisplay.vm.segmentName} · PB @ ${activeGhostDisplay.vm.progressPctLabel}: ${activeGhostDisplay.vm.pbAtProgressLabel} · Est: ${activeGhostDisplay.vm.estFinishLabel}`}
                >
                  <span className="text-[9px] font-black uppercase tracking-wider text-pink-300">
                    GHOST
                  </span>
                  <span
                    className={`font-mono-tabular font-black ${
                      activeGhostDisplay.vm.status === 'AHEAD'
                        ? 'text-emerald-400'
                        : activeGhostDisplay.vm.status === 'BEHIND'
                          ? 'text-orange-400'
                          : 'text-pink-300'
                    }`}
                  >
                    {activeGhostDisplay.vm.deltaLabel}
                  </span>
                  <span className="text-[9px] font-black uppercase tracking-wider text-zinc-300">
                    {activeGhostDisplay.vm.statusLabel}
                  </span>
                  <span className="text-[10px] font-mono-tabular text-zinc-300">
                    {activeGhostDisplay.vm.elapsedLabel} / {activeGhostDisplay.vm.pbAtProgressLabel}
                  </span>
                  <span className="text-[10px] font-mono-tabular text-zinc-400 hidden sm:inline">
                    Est {activeGhostDisplay.vm.estFinishLabel} · {activeGhostDisplay.vm.progressPctLabel}
                  </span>
                  <span
                    className={`rounded px-1 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                      activeGhostDisplay.vm.isLinearFallback
                        ? 'bg-orange-500/20 text-orange-300 border border-orange-400/35'
                        : 'bg-pink-500/20 text-pink-200 border border-pink-400/35'
                    }`}
                  >
                    {activeGhostDisplay.vm.isLinearFallback ? '~Linear Est' : 'Curve'}
                  </span>
                </div>
              )}
              {activeGhostDisplay?.kind === 'loading' && (
                <div
                  style={{ backgroundColor: dataBoxBg }}
                  className="pointer-events-auto inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-semibold text-zinc-300 shrink-0 border border-white/20"
                >
                  <span className="text-[9px] font-black uppercase tracking-wider text-pink-300">
                    GHOST
                  </span>
                  <span>Loading PB…</span>
                </div>
              )}
              {activeGhostDisplay?.kind === 'no_pb' && (
                <div
                  style={{ backgroundColor: dataBoxBg }}
                  className="pointer-events-auto inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-semibold text-zinc-400 shrink-0 border border-white/15"
                >
                  <span className="text-[9px] font-black uppercase tracking-wider text-pink-300/80">
                    GHOST
                  </span>
                  <span>No PB available</span>
                </div>
              )}
              {completedSegmentVm && (
                <div
                  style={{ backgroundColor: dataBoxBg }}
                  className={`pointer-events-auto inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-bold shrink-0 border ${
                    completedSegmentVm.isNewPb
                      ? 'border-pink-400/75 text-pink-100'
                      : 'border-white/20 text-zinc-200'
                  } ${
                    completedSegmentVm.isNewPb &&
                    celebratingAttemptId === completedSegmentVm.attemptId
                      ? 'animate-pulse ring-1 ring-orange-400/70'
                      : ''
                  }`}
                >
                  {completedSegmentVm.isNewPb && (
                    <span className="rounded bg-gradient-to-r from-pink-500 to-orange-500 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider text-white">
                      NEW PB!
                    </span>
                  )}
                  <span className="truncate max-w-[120px]">{completedSegmentVm.segmentName}</span>
                  <span className="font-mono-tabular font-black text-white">
                    {completedSegmentVm.elapsedLabel}
                  </span>
                  {completedSegmentVm.prevPbLabel && completedSegmentVm.deltaLabel && (
                    <span className="text-[10px] font-mono-tabular text-zinc-300">
                      (vs {completedSegmentVm.prevPbLabel} {completedSegmentVm.deltaLabel})
                    </span>
                  )}
                </div>
              )}
              {settings.showEventPowerups && (
                <div
                  style={{ backgroundColor: dataBoxBg }}
                  className="pointer-events-auto inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold text-zinc-100 shrink-0"
                  title="Zwift Power-Ups Available"
                >
                  <span className="text-[9px] uppercase tracking-wider text-zinc-300 mr-0.5">PU</span>
                  {availablePowerUpIds.map((puId) => (
                    <ZwiftPowerUpBadge
                      key={puId}
                      id={puId}
                      size={19}
                      className={
                        recommendedPowerUp === puId
                          ? 'scale-110 ring-1 ring-white/80 rounded-full'
                          : 'opacity-95 hover:scale-110 transition-transform'
                      }
                    />
                  ))}
                </div>
              )}
              {route.segments.some((s) => s.slug.startsWith('custom-')) && (
                <button
                  type="button"
                  onClick={() => void saveEditedSegments(null, true)}
                  title="Custom sprint/KOM markers are overriding catalog segments — click to reset to official Zwift arches"
                  className="pointer-events-auto cursor-pointer rounded border border-amber-400/70 bg-amber-500/20 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-200 hover:bg-amber-500/35 shrink-0"
                >
                  Reset Custom Sprints
                </button>
              )}
            </div>
          ) : (
            <div />
          )}

          {/* Top-Right Grade Box + Optional Zoom Slider */}
          <div className="flex items-center gap-1.5 no-drag pointer-events-auto">
            {settings.enableZoomSlider && (
              <div
                style={{ backgroundColor: dataBoxBg }}
                className="inline-flex items-center gap-1.5 rounded px-2 py-1"
              >
                <span className="text-[9px] uppercase text-zinc-300 font-bold">Zoom</span>
                <input
                  type="range"
                  min="1000"
                  max={Math.max(1500, Math.round(rawTotalKm * 1000))}
                  step="500"
                  value={settings.profileZoom ? settings.showNextMeters : Math.round(rawTotalKm * 1000)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (val >= rawTotalKm * 1000 - 200) {
                      update('profileZoom', false);
                    } else {
                      setSettings((s) => ({ ...s, profileZoom: true, showNextMeters: val }));
                    }
                  }}
                  className="w-20 accent-pink-500 cursor-pointer"
                />
              </div>
            )}

            {/* Grade % Box (Photo 4 top-right: "0.0%" + slope triangle) */}
            <div
              style={{
                backgroundColor: dataBoxBg,
                color: theme.textColor,
                fontSize: `${dataFontPx}px`,
                textShadow: '0 1px 4px rgba(0,0,0,0.95)',
              }}
              className="inline-flex items-center gap-1.5 rounded px-3 py-1 font-mono-tabular font-semibold leading-tight"
            >
              {settings.showCurrentAltitude && (
                <span className="text-sky-300 text-xs mr-1">{fmtElevM(currentAlt)}</span>
              )}
              <span>{Math.round(route.gradePct)}%</span>
              <svg viewBox="0 0 18 14" className="h-3.5 w-4 fill-current opacity-90">
                <path d="M1 12 L16 3 L16 12 Z" />
              </svg>
            </div>
          </div>
        </div>

        {/* Crisp Non-Stretched Vertical Segment Labels + Power-Up Arch Badges + Rider Pins ON TOP of Road */}
        <div
          style={{ height: `${H}px` }}
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 overflow-visible"
        >
          {/* Max Elevation Label on Right — safely below top-right Grade % box so they never collide */}
          {settings.showMaxElevation && (
            <div
              style={{
                top: `${Math.max(30, Math.min(H - 22, maxLineY - 12))}px`,
                color: settings.lineTextColor,
                fontSize: `${Math.max(8, labelFontPx - 1)}px`,
                textShadow: '0 1px 3px rgba(0,0,0,0.95)',
              }}
              className="absolute right-1.5 font-mono-tabular font-bold leading-none"
            >
              {fmtElevM(displayedMaxAlt)}
            </div>
          )}

          {/* Crisp Unstretched Segment Labels with Horizontal Collision Avoidance */}
          {(() => {
            const placedPcts: number[] = []; const placedNames = new Set<string>(); const MIN_LABEL_SEP_PCT = 22;
            return visibleSegments.map((seg) => {
              if (seg.toKm < viewStartKm || seg.fromKm > viewEndKm) return null;
              const leftPct = toFrac(seg.fromKm) * 100;
              // Skip overcrowded labels within 2.2% width of an already-placed label
              if (placedNames.has(seg.name) || placedPcts.some((p) => Math.abs(p - leftPct) < 3.0)) return null; placedNames.add(seg.name);
              placedPcts.push(leftPct);
              const isVertical =
                settings.segmentTextDirection === 'Up' || settings.segmentTextDirection === 'Down';
              return (
                <div
                  key={`lbl-${seg.slug}-${seg.fromKm}`}
                  style={{
                    left: `${leftPct}%`,
                    color: settings.lineTextColor,
                    fontSize: `${labelFontPx}px`,
                    textShadow: '0 1px 4px rgba(0,0,0,0.98)',
                    ...(isVertical
                      ? {
                          top: '28px',
                          writingMode: 'vertical-rl',
                          transform:
                            settings.segmentTextDirection === 'Up'
                              ? 'translateX(-115%) rotate(180deg)'
                              : 'translateX(20%)',
                        }
                      : {
                          top: '28px',
                          transform: 'translateX(4px)',
                        }),
                  }}
                  className="absolute whitespace-nowrap font-sans font-bold tracking-tight leading-none"
                >
                  {seg.name}
                </div>
              );
            });
          })()}

          {/* Arch Power-Up Icons at Segment Finish & Lap Arches (safely offset below top banner) */}
          {settings.showEventPowerups &&
            (() => {
              const placedPuPcts: number[] = [];
              return visibleSegments.map((seg) => {
                if (seg.toKm < viewStartKm || seg.toKm > viewEndKm) return null;
                const leftPct = toFrac(seg.toKm) * 100;
                if (leftPct > 91 || placedPuPcts.some((p) => Math.abs(p - leftPct) < 4.5)) {
                  return null;
                }
                placedPuPcts.push(leftPct);
                const isClimb = seg.type === 'climb';
                return (
                  <div
                    key={`pu-${seg.slug}-${seg.toKm}`}
                    style={{ left: `${leftPct}%` }}
                    className="absolute top-7 -translate-x-1/2 flex items-center justify-center"
                  >
                    <ZwiftPowerUpBadge id={isClimb ? 'feather' : 'aero'} size={16} />
                  </div>
                );
              });
            })()}

          {/* Optional Start Pen Banner (0.00 km) & Route Start Banner (leadInKm) — non-overlapping lower lane */}
          {hasLeadIn && 0 >= viewStartKm && 0 <= viewEndKm && (
            <div
              style={{
                left: `${toFrac(0) * 100}%`,
                fontSize: `${Math.max(8, labelFontPx - 1)}px`,
                textShadow: '0 1px 4px rgba(0,0,0,0.98)',
              }}
              className="absolute bottom-1 pl-1 inline-flex items-center gap-1 font-mono-tabular font-black uppercase tracking-wider text-cyan-300"
            >
              <span>🏁 PEN</span>
            </div>
          )}
          {(route.currentLap ?? 1) <= 1 && hasLeadIn && leadInKm >= viewStartKm && leadInKm <= viewEndKm && (
            <div
              style={{
                left: `${Math.min(84, Math.max(12, toFrac(leadInKm) * 100))}%`,
                fontSize: `${Math.max(8, labelFontPx - 1)}px`,
                textShadow: '0 1px 4px rgba(0,0,0,0.98)',
              }}
              className="absolute top-8 -translate-x-1/2 rounded bg-black/75 border border-amber-400/60 px-1.5 py-0.5 font-mono-tabular font-black uppercase tracking-wider text-amber-300 whitespace-nowrap"
            >
              START · {fmtKm(leadInKm)}{unitDist}
            </div>
          )}

          {/* Lap / Finish Marker Badge — bottom-right so it never collides with Grade % or Max Elevation */}
          {settings.showLapMarkers && rawTotalKm <= viewEndKm && (
            <div
              style={{
                left: `${toFrac(rawTotalKm) * 100}%`,
                color: settings.lineTextColor,
                fontSize: `${Math.max(8, labelFontPx - 1)}px`,
                textShadow: '0 1px 3px rgba(0,0,0,0.98)',
              }}
              className="absolute bottom-1 -translate-x-full pr-1.5 inline-flex items-center gap-1 font-mono-tabular font-bold opacity-90"
            >
              {settings.showCompletedLaps
                ? (route.currentLap ?? 1) > 1
                  ? `LAP ${route.currentLap}`
                  : 'FINISH'
                : ''}
            </div>
          )}

          {/* Predicted Chase Race Catch-Point Target Pin ON TOP of the Road */}
          {showCatchPin && catchKm !== null && (
            <div
              style={{
                left: `${toFrac(catchKm) * 100}%`,
                bottom: `${Math.max(6, H - toY(interpolateAlt(pts, catchKm)))}px`,
                zIndex: 38,
              }}
              className="absolute -translate-x-1/2 flex flex-col items-center"
            >
              <span className="mb-0.5 rounded-full border border-amber-300 bg-gradient-to-r from-pink-600 to-amber-500 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-white shadow-[0_0_12px_rgba(255,31,142,0.85)] whitespace-nowrap">
                🎯 CATCH +{telemetry.derived.distanceToCatchKm?.toFixed(1)}km
              </span>
              <div className="h-3.5 w-0.5 bg-amber-300 shadow-[0_0_6px_#f5b700]" />
            </div>
          )}

          {/* Next-Gen 3D Neon Rider Pins, Attack Auras, Power-Up Halos & Broadcast Group Pods (with anti-crowd label spacing) */}
          {(() => {
            const placedTagPcts: number[] = [];
            const pinsSorted = [...renderedPins].sort((a, b) => b.zIndex - a.zIndex);
            const allowedTagIds = new Set<string>();
            for (const pin of pinsSorted) {
              if (!pin.gapText) continue;
              const pct = pin.leftPct ?? toFrac(pin.km) * 100;
              if (pin.isMe || !placedTagPcts.some((p) => Math.abs(p - pct) < 6.5)) {
                placedTagPcts.push(pct);
                allowedTagIds.add(pin.id);
              }
            }
            return renderedPins.map((p) => {
            const leftPct = p.leftPct ?? toFrac(p.km) * 100;
            const py = toY(p.alt);
            // Clamp marker height within safe map band so top telemetry/segment/grade & bottom finish labels stay unobstructed
            const rawBottomPx = Math.max(3, H - py) + (p.offsetPx || 0);
            const bottomPx = Math.max(10, Math.min(Math.max(14, H - 28), rawBottomPx));
            const sizePx = Math.round(25 * pins.pinSize * p.scale);
            const puMeta =
              pins.powerUpHalo && p.activePowerUpId ? ZWIFT_POWERUPS[p.activePowerUpId] : null;
            const resolvedStyle: PinStyleId =
              p.isMe || p.isTeam
                ? pins.pinStyle
                : pins.otherPinStyle === 'same'
                  ? pins.pinStyle
                  : pins.otherPinStyle;
            const showTag = Boolean(p.gapText && allowedTagIds.has(p.id));
            if (p.kind === 'cluster' && p.clusterCount) {
              const isSelected = selectedClusterId === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedClusterId((cur) => (cur === p.id ? null : p.id));
                  }}
                  title={`${p.clusterCount} riders in pack — click to inspect`}
                  style={{
                    left: `${leftPct}%`,
                    bottom: `${bottomPx}px`,
                    zIndex: isSelected ? 39 : p.zIndex,
                  }}
                  className={`pointer-events-auto no-drag cursor-pointer absolute -translate-x-1/2 inline-flex items-center gap-1 rounded-full border h-4 min-w-[16px] px-1 text-[9px] font-mono-tabular font-bold leading-none transition ${
                    isSelected
                      ? 'border-pink-400 bg-[#2b0c36]/95 text-white '
                      : 'border-amber-400/75 bg-[#16081f]/90 text-amber-200 hover:border-pink-400 hover:text-white'
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-pink-500" />
                  <span>{p.clusterCount}</span>
                </button>
              );
            }
            return (
              <div
                key={p.id}
                onDoubleClick={() => {
                  const numericId = Number(p.id);
                  if (!p.isMe && onWatchRider && Number.isInteger(numericId) && numericId > 0) {
                    onWatchRider(numericId);
                  }
                }}
                title={
                  p.label
                    ? `${p.label}${p.wkg !== null && p.wkg !== undefined ? ` · ${p.wkg.toFixed(1)} W/kg` : ''}${p.isStale ? ' (stale)' : ''}`
                    : undefined
                }
                style={{
                  left: `${leftPct}%`,
                  bottom: `${bottomPx}px`,
                  zIndex: p.zIndex,
                }}
                className={`absolute -translate-x-1/2 flex flex-col items-center ${!p.isMe && onWatchRider ? 'pointer-events-auto cursor-pointer' : ''}`}
              >
                {p.groupPod ? (
                  <GroupPodPin
                    riders={p.groupPod.riders}
                    gapLabel={p.groupPod.gapLabel}
                    avgWkg={p.groupPod.avgWkg}
                    color={p.color}
                    isWatchingGroup={p.groupPod.isWatchingGroup}
                  />
                ) : (
                  <>
                    {puMeta && p.activePowerUpId && (
                      <div
                        style={{
                          boxShadow: `0 0 10px ${puMeta.bgFrom}`,
                          borderColor: puMeta.border,
                        }}
                        className="mb-0.5 rounded-full border bg-black/75 p-[1px]"
                      >
                        <ZwiftPowerUpBadge id={p.activePowerUpId} size={14} />
                      </div>
                    )}
                    {showTag && p.gapText && (
                      <span
                        style={{
                          backgroundColor: p.isMe
                            ? 'rgba(20, 6, 28, 0.88)'
                            : `rgba(14, 5, 22, ${Math.max(0.55, pins.badgeBgOpacity)})`,
                          color: p.isAttacking ? '#f5b700' : p.isMe ? '#ffffff' : p.color,
                          borderColor: p.isAttacking
                            ? '#ff4d00'
                            : p.isMe
                              ? `${p.color}cc`
                              : `${p.color}55`,
                          boxShadow: p.isMe ? `0 0 8px ${p.color}77` : undefined,
                        }}
                        className="mb-0.5 rounded-full border px-1.5 py-[1px] text-[9px] font-mono-tabular font-black leading-tight whitespace-nowrap"
                      >
                        {p.gapText}
                      </span>
                    )}
                    {!p.isMe && !p.isPriority ? (
                      <span
                        style={{
                          backgroundColor: puMeta ? puMeta.bgFrom : p.color,
                        }}
                        className="block h-2 w-2 rounded-full border border-black/85 shadow-[0_0_2px_rgba(0,0,0,0.85)]"
                      />
                    ) : (
                    <PinGlyph
                      styleId={resolvedStyle}
                      color={puMeta ? puMeta.bgFrom : p.color}
                      sizePx={sizePx}
                      useCustom={p.isMe && pins.useCustomPin}
                      customValue={pins.customPinValue}
                      avatarUrl={p.avatarUrl}
                      riderName={p.label}
                      isMe={p.isMe}
                      pulse={p.isMe && pins.pulseMyPin}
                      isAttacking={Boolean(p.isAttacking)}
                      glowColor={puMeta ? puMeta.bgFrom : null}
                    />
                    )}
                  </>
                )}
              </div>
            );
          });
          })()}
          {(() => {
            const selectedCluster = selectedClusterId
              ? renderedPins.find((p) => p.id === selectedClusterId && p.kind === 'cluster')
              : null;
            if (!selectedCluster || !selectedCluster.clusterMembers) return null;
            const anchorLeft = Math.max(12, Math.min(88, selectedCluster.leftPct ?? toFrac(selectedCluster.km) * 100));
            return (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{ left: `${anchorLeft}%` }}
                className="pointer-events-auto no-drag absolute top-1.5 z-40 w-[235px] -translate-x-1/2 rounded-xl border border-pink-500/60 bg-[#14071d]/95 p-2 text-[10px] text-zinc-100 shadow-[0_8px_24px_rgba(0,0,0,0.65)]"
              >
                <div className="mb-1.5 flex items-center justify-between border-b border-white/10 pb-1">
                  <span className="font-extrabold uppercase tracking-wider text-amber-300">
                    Pack Cluster · {selectedCluster.clusterCount} riders
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedClusterId(null)}
                    className="cursor-pointer rounded p-0.5 text-zinc-400 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                <div className="max-h-[120px] space-y-1 overflow-y-auto pr-0.5">
                  {selectedCluster.clusterMembers.map((m) => (
                    <div
                      key={m.athleteId}
                      className="flex items-center justify-between gap-1.5 rounded bg-white/[0.04] px-1.5 py-1"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-white">
                          {m.fullName}
                          {m.isStale ? <span className="ml-1 text-[9px] text-amber-300">(stale)</span> : null}
                        </div>
                        <div className="font-mono-tabular text-[9px] text-zinc-400">
                          {m.offsetM >= 0 ? `+${Math.round(m.offsetM)}m` : `${Math.round(m.offsetM)}m`}
                          {m.wkg !== null ? ` · ${m.wkg.toFixed(1)} W/kg` : ''}
                          {m.powerW > 0 ? ` · ${Math.round(m.powerW)}W` : ''}
                        </div>
                      </div>
                      {onWatchRider && (
                        <button
                          type="button"
                          onClick={() => {
                            onWatchRider(m.athleteId);
                            setSelectedClusterId(null);
                          }}
                          className="cursor-pointer shrink-0 rounded border border-pink-500/50 bg-pink-500/15 px-1.5 py-0.5 text-[9px] font-bold text-pink-200 hover:bg-pink-500/30"
                        >
                          Watch
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
          {!settings.useGroupsView && isZoomedView && (staggeredLayout.offViewportBehind > 0 || staggeredLayout.offViewportAhead > 0) && (
            <>
              {staggeredLayout.offViewportBehind > 0 && (
                <button
                  type="button"
                  onClick={() => setFullPackOverride(true)}
                  title={`${staggeredLayout.offViewportBehind} live riders behind viewport — click to view full pack`}
                  className="pointer-events-auto no-drag cursor-pointer absolute bottom-1.5 left-1.5 z-30 rounded-full border border-emerald-400/50 bg-black/75 px-2 py-0.5 text-[9px] font-bold text-emerald-200 hover:bg-emerald-500/20"
                >
                  ◀ {staggeredLayout.offViewportBehind} behind
                </button>
              )}
              {staggeredLayout.offViewportAhead > 0 && (
                <button
                  type="button"
                  onClick={() => setFullPackOverride(true)}
                  title={`${staggeredLayout.offViewportAhead} live riders ahead of viewport — click to view full pack`}
                  className="pointer-events-auto no-drag cursor-pointer absolute bottom-1.5 right-1.5 z-30 rounded-full border border-amber-400/50 bg-black/75 px-2 py-0.5 text-[9px] font-bold text-amber-200 hover:bg-amber-500/20"
                >
                  {staggeredLayout.offViewportAhead} ahead ▶
                </button>
              )}
            </>
          )}
        </div>

        {/* Full-Width SVG Elevation Graph + Crisp Vertical Start/Finish Lines */}
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          style={{ height: `${H}px` }}
          className={`w-full block ${
            standaloneWindow && isElectron ? 'drag-region' : ''
          }`}
        >
          <defs>
            <linearGradient
              id="fs-elevation-fill"
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2={W}
              y2="0"
            >
              {(() => {
                const stopCount = Math.min(90, Math.max(16, renderPts.length - 1));
                const stops = Array.from({ length: stopCount + 1 }, (_, index) => {
                  const pointIndex = Math.round((index * (renderPts.length - 1)) / stopCount);
                  const point = renderPts[pointIndex];
                  return {
                    pct: toFrac(point.km) * 100,
                    color: gradeToColor(point.grade, settings.gradientScheme),
                  };
                }).sort((a, b) => a.pct - b.pct);
                return stops.map((s, index) => (
                  <stop
                    key={index}
                    offset={`${s.pct.toFixed(2)}%`}
                    stopColor={s.color}
                  />
                ));
              })()}
            </linearGradient>
            <linearGradient
              id="fs-elevation-fade"
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2="0"
              y2={H}
            >
              <stop offset="0%" stopColor="white" />
              <stop offset="100%" stopColor="white" stopOpacity="0.35" />
            </linearGradient>
            <mask id="fs-elevation-mask" maskContentUnits="userSpaceOnUse">
              <rect x="0" y="0" width={W} height={H} fill="url(#fs-elevation-fade)" />
            </mask>
          </defs>
          <path
            d={`M ${toX(renderPts[0].km)} ${H} L ${renderPts
              .map((point) => `${toX(point.km)} ${toY(point.alt)}`)
              .join(' L ')} L ${toX(renderPts[renderPts.length - 1].km)} ${H} Z`}
            fill="url(#fs-elevation-fill)"
            fillOpacity={settings.gradientOpacity}
            mask="url(#fs-elevation-mask)"
          />

          {/* Horizontal Max Elevation Reference Line (Photo 4 thin white line) */}
          {settings.showMaxElevation && (
            <line
              x1={0}
              y1={maxLineY}
              x2={W}
              y2={maxLineY}
              stroke={settings.lineTextColor}
              strokeOpacity="0.65"
              strokeWidth="0.9"
            />
          )}

          {/* Top elevation contour line */}
          <polyline
            fill="none"
            stroke={settings.lineTextColor}
            strokeOpacity="0.5"
            strokeWidth="1"
            points={renderPts
              .map((p) => `${toX(p.km).toFixed(1)},${toY(p.alt).toFixed(1)}`)
              .join(' ')}
          />

          {/* X-Axis km markers */}
          {settings.showXAxis &&
            settings.kmIncrements > 0 &&
            Array.from({ length: Math.floor(rawTotalKm / settings.kmIncrements) + 1 }).map(
              (_, idx) => {
                const km = idx * settings.kmIncrements;
                if (km < viewStartKm || km > viewEndKm) return null;
                const x = toX(km);
                return (
                  <line
                    key={km}
                    x1={x}
                    y1={H - 8}
                    x2={x}
                    y2={H}
                    stroke={settings.lineTextColor}
                    strokeOpacity="0.55"
                    strokeWidth="1"
                  />
                );
              }
            )}

          {/* Lead-In Shaded Zone (Start Pen Banner -> Lap Start Banner) */}
          {hasLeadIn && leadInKm > viewStartKm && (
            <g>
              <defs>
                <pattern
                  id="fs-leadin-hatch"
                  width="8"
                  height="8"
                  patternTransform="rotate(45 0 0)"
                  patternUnits="userSpaceOnUse"
                >
                  <line x1="0" y1="0" x2="0" y2="8" stroke="#38bdf8" strokeOpacity="0.22" strokeWidth="2" />
                </pattern>
              </defs>
              <rect
                x={Math.min(toX(Math.max(viewStartKm, 0)), toX(Math.min(viewEndKm, leadInKm)))}
                y={0}
                width={Math.abs(
                  toX(Math.min(viewEndKm, leadInKm)) - toX(Math.max(viewStartKm, 0))
                )}
                height={H}
                fill="url(#fs-leadin-hatch)"
              />
              {/* Start Pen Banner Line at 0.00 km */}
              {0 >= viewStartKm && 0 <= viewEndKm && (
                <line
                  x1={toX(0)}
                  y1={0}
                  x2={toX(0)}
                  y2={H}
                  stroke="#38bdf8"
                  strokeOpacity="0.85"
                  strokeWidth={Math.max(1.5, settings.lineSize)}
                />
              )}
              {/* Lap Start Banner Line at leadInKm */}
              {leadInKm >= viewStartKm && leadInKm <= viewEndKm && (
                <line
                  x1={toX(leadInKm)}
                  y1={0}
                  x2={toX(leadInKm)}
                  y2={H}
                  stroke="#f5b700"
                  strokeOpacity="0.92"
                  strokeWidth={Math.max(1.5, settings.lineSize + 0.5)}
                  strokeDasharray="5 3"
                />
              )}
            </g>
          )}

          {/* Lap Marker Vertical Line */}
          {settings.showLapMarkers && (
            <line
              x1={toX(rawTotalKm)}
              y1={0}
              x2={toX(rawTotalKm)}
              y2={H}
              stroke={settings.lineTextColor}
              strokeOpacity="0.75"
              strokeWidth={settings.lineSize}
              strokeDasharray="3 3"
            />
          )}

          {/* Segment Color Bars (full color at start, running down to 0% as segment ends) + Start/Finish Lines */}
          {visibleSegments.map((seg, segIdx) => {
            if (seg.toKm < viewStartKm || seg.fromKm > viewEndKm) return null;
            const xStart = toX(seg.fromKm);
            const xEnd = toX(seg.toKm);
            const barLeft = Math.min(xStart, xEnd);
            const barWidth = Math.max(4, Math.abs(xEnd - xStart));
            const segColor =
              seg.type === 'climb' ? settings.climbBarColor : settings.sprintBarColor;
            const gradId = `seg-bar-grad-${segIdx}`;
            const strokeCol = settings.lineTextColor || '#ffffff';

            const isInsideSeg = riddenKm >= seg.fromKm && riddenKm <= seg.toKm;
            const isPastSeg = riddenKm > seg.toKm;
            const xRiderClamped = toX(Math.max(seg.fromKm, Math.min(seg.toKm, riddenKm)));
            const remLeft = Math.min(xRiderClamped, xEnd);
            const remWidth = Math.max(0, Math.abs(xEnd - xRiderClamped));
            const doneLeft = Math.min(xStart, xRiderClamped);
            const doneWidth = Math.max(0, Math.abs(xRiderClamped - xStart));
            const activeOpacityTop = isInsideSeg
              ? Math.min(0.9, Math.max(0.65, settings.segmentBarOpacity + 0.38))
              : isPastSeg
                ? Math.max(0.08, settings.segmentBarOpacity * 0.3)
                : Math.min(0.75, Math.max(0.45, settings.segmentBarOpacity + 0.2));
            const activeOpacityBot = isInsideSeg
              ? activeOpacityTop * 0.52
              : activeOpacityTop * 0.35;

            return (
              <g key={`${seg.slug}-${seg.fromKm}`}>
                {settings.showSegmentColorBar && (
                  <>
                    <defs>
                      <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={segColor} stopOpacity={activeOpacityTop} />
                        <stop offset="100%" stopColor={segColor} stopOpacity={activeOpacityBot} />
                      </linearGradient>
                    </defs>
                    {isInsideSeg ? (
                      <>
                        {doneWidth > 0.5 && (
                          <rect
                            x={doneLeft}
                            y={2}
                            width={doneWidth}
                            height={H - 2}
                            fill={segColor}
                            fillOpacity={0.09}
                          />
                        )}
                        {remWidth > 0.5 && (
                          <>
                            <rect
                              x={remLeft}
                              y={2}
                              width={remWidth}
                              height={H - 2}
                              fill={`url(#${gradId})`}
                            />
                            <rect
                              x={remLeft}
                              y={0}
                              width={remWidth}
                              height={5}
                              fill={segColor}
                              fillOpacity={0.98}
                            />
                            <line
                              x1={xRiderClamped}
                              y1={0}
                              x2={xRiderClamped}
                              y2={H}
                              stroke="#ffffff"
                              strokeOpacity="0.95"
                              strokeWidth={2}
                            />
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        <rect
                          x={barLeft}
                          y={2}
                          width={barWidth}
                          height={H - 2}
                          fill={`url(#${gradId})`}
                        />
                        <rect
                          x={barLeft}
                          y={0}
                          width={barWidth}
                          height={4}
                          fill={segColor}
                          fillOpacity={isPastSeg ? 0.25 : 0.92}
                        />
                      </>
                    )}
                  </>
                )}
                {settings.startLineType !== 'None' && (
                  <line
                    x1={xStart}
                    y1={2}
                    x2={xStart}
                    y2={H}
                    stroke={settings.showSegmentColorBar ? segColor : strokeCol}
                    strokeOpacity="0.95"
                    strokeWidth={settings.lineSize}
                    strokeDasharray={lineDashArray(settings.startLineType)}
                  />
                )}
                {settings.showSegmentFinish && settings.finishLineType !== 'None' && (
                  <>
                    <line
                      x1={xEnd}
                      y1={2}
                      x2={xEnd}
                      y2={H}
                      stroke={settings.showSegmentColorBar ? segColor : strokeCol}
                      strokeOpacity="0.92"
                      strokeWidth={settings.lineSize}
                      strokeDasharray={lineDashArray(settings.finishLineType)}
                    />
                    {settings.finishLineType === 'Double Dashed' && (
                      <line
                        x1={xEnd + 2.5}
                        y1={2}
                        x2={xEnd + 2.5}
                        y2={H}
                        stroke={settings.showSegmentColorBar ? segColor : strokeCol}
                        strokeOpacity="0.58"
                        strokeWidth={Math.max(0.8, settings.lineSize * 0.8)}
                        strokeDasharray="3 2 1 2"
                      />
                    )}
                  </>
                )}
              </g>
            );
          })}

          {/* Show a Line Ahead marker */}
          {settings.showLineAhead && lineAheadKm <= viewEndKm && (
            <line
              x1={toX(lineAheadKm)}
              y1={0}
              x2={toX(lineAheadKm)}
              y2={H}
              stroke={settings.lineAheadColor}
              strokeWidth="1.8"
              strokeDasharray={lineDashArray(settings.lineAheadStyle)}
            />
          )}
        </svg>
      </div>

      {/* Appearance Bar */}
      {styleOpen && (
        <div className="bg-[#0a0710]/95 px-3 py-2 border-t border-pink-500/30">
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Accent"
            showTopBarToggle={false}
          />
        </div>
      )}

      {/* Searchable 353-Route Zwift Route Picker + Pin Position Alignment */}
      {routePickerOpen && (
        <div className="no-drag border-t border-pink-500/35 bg-[#120616]/98 text-zinc-100 text-xs flex flex-col max-h-[324px]">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-[#240a30] via-[#1b0824] to-[#240a30] px-3 py-2 border-b border-pink-500/35">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Search className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
              <input
                type="text"
                value={routeSearch}
                onChange={(e) => setRouteSearch(e.target.value)}
                placeholder={`Search ${routeCatalog.length || 353} Zwift routes...`}
                autoFocus
                className="w-full rounded bg-black/50 border border-white/15 px-2 py-1 text-xs text-white placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={routeBusy}
                onClick={() => void selectZwiftRoute({ auto: true })}
                title="Automatically detect route from Zwift Log.txt & Events"
                className={`cursor-pointer rounded px-2 py-1 text-[11px] font-semibold border transition ${
                  !manualRouteLocked
                    ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                    : 'bg-white/5 border-white/15 text-zinc-300 hover:bg-white/15'
                }`}
              >
                Auto-Detect
              </button>
              <div className="flex items-center gap-0.5 rounded bg-black/40 border border-white/10 px-1 py-0.5">
                <span className="text-[10px] text-zinc-400 px-1" title="Fine-tune pin alignment along the route">
                  Pin:
                </span>
                <button
                  type="button"
                  disabled={routeBusy}
                  onClick={() => void nudgeRoutePos({ deltaKm: -0.5 })}
                  className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200 hover:bg-white/15"
                >
                  -0.5
                </button>
                <button
                  type="button"
                  disabled={routeBusy}
                  onClick={() => void nudgeRoutePos({ deltaKm: -0.1 })}
                  className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200 hover:bg-white/15"
                >
                  -0.1
                </button>
                <button
                  type="button"
                  disabled={routeBusy}
                  onClick={() => void nudgeRoutePos({ resetPhase: true })}
                  title="Re-run automatic altitude curve alignment"
                  className={`cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                    phaseLocked
                      ? 'bg-sky-500/25 text-sky-200 hover:bg-sky-500/35'
                      : 'text-zinc-300 hover:bg-white/15'
                  }`}
                >
                  {phaseLocked ? 'Locked ↻' : 'Resync'}
                </button>
                <button
                  type="button"
                  disabled={routeBusy}
                  onClick={() => void nudgeRoutePos({ deltaKm: 0.1 })}
                  className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200 hover:bg-white/15"
                >
                  +0.1
                </button>
                <button
                  type="button"
                  disabled={routeBusy}
                  onClick={() => void nudgeRoutePos({ deltaKm: 0.5 })}
                  className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200 hover:bg-white/15"
                >
                  +0.5
                </button>
              </div>
              <button
                type="button"
                onClick={() => setRoutePickerOpen(false)}
                className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* World Filter Pills */}
          <div className="flex items-center gap-1 overflow-x-auto px-3 py-1.5 bg-[#101018] border-b border-white/10">
            <button
              type="button"
              onClick={() => setRouteWorldFilter('ALL')}
              className={`cursor-pointer shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                routeWorldFilter === 'ALL'
                  ? 'bg-sky-500 text-white'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/15'
              }`}
            >
              All Worlds ({routeCatalog.length})
            </button>
            {availableWorlds.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setRouteWorldFilter(w)}
                className={`cursor-pointer shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                  routeWorldFilter === w
                    ? 'bg-emerald-500 text-black'
                    : w.toLowerCase() === activeWorldClean.toLowerCase()
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 hover:bg-emerald-500/30'
                      : 'bg-white/5 text-zinc-300 hover:bg-white/15'
                }`}
              >
                {w}
              </button>
            ))}
          </div>

          {/* Scrollable Route List */}
          <div className="overflow-y-auto divide-y divide-white/5 px-2 py-1">
            {filteredRoutes.slice(0, 120).map((r) => {
              const isCurrent = r.name.toLowerCase() === route.routeName.toLowerCase();
              return (
                <button
                  key={`${r.world}-${r.slug}-${r.id}`}
                  type="button"
                  disabled={routeBusy}
                  onClick={() => void selectZwiftRoute({ id: r.id || undefined, name: r.name })}
                  className={`cursor-pointer w-full flex items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left transition ${
                    isCurrent
                      ? 'bg-emerald-500/20 text-emerald-200 font-semibold'
                      : 'hover:bg-white/10 text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="truncate">{r.name}</span>
                    {isCurrent && (
                      <span className="shrink-0 rounded bg-emerald-500/30 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-emerald-200">
                        Active
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono-tabular text-[11px] text-zinc-400">
                    <span className="text-zinc-500">{r.world}</span>
                    <span className="w-16 text-right text-zinc-200">{fmtKm(r.totalKm)}{unitDist}</span>
                    <span className="w-12 text-right text-amber-300">{fmtElevM(r.elevationM)}</span>
                  </div>
                </button>
              );
            })}
            {filteredRoutes.length === 0 && (
              <div className="py-6 text-center text-zinc-500">No routes matched "{routeSearch}".</div>
            )}
          </div>
        </div>
      )}

      {/* Live 1-Click Sprint & KOM Editor Drawer (Mark Start / Mark End while riding, Snap / Nudge / Reset) */}
      {sprintEditorOpen && (
        <div className="border-t border-amber-400/45 bg-[#120616]/98 text-zinc-100 text-xs flex flex-col max-h-[340px]">
          <div className="flex items-center justify-between bg-gradient-to-r from-[#240a30] via-[#1b0824] to-[#240a30] px-3 py-2 border-b border-amber-400/35 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Flag className="h-3.5 w-3.5 text-amber-300 shrink-0" />
              <span className="font-bold text-amber-300 truncate">
                Live Sprint &amp; KOM Editor — {route.routeName}
              </span>
              <span className="font-mono-tabular text-[10px] text-cyan-300 shrink-0">
                Live: {fmtKm(riddenKm)}{unitDist}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={sprintBusy}
                onClick={() => {
                  setMarkedStartKm(null);
                  void saveEditedSegments(null, true);
                }}
                title="Reset this route's segments back to built-in catalog defaults"
                className="cursor-pointer inline-flex items-center gap-1 rounded border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 hover:bg-white/20"
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
              <button
                type="button"
                onClick={() => setSprintEditorOpen(false)}
                className="cursor-pointer rounded p-1 text-zinc-300 hover:bg-white/15 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 1-Click Live Mark Start / Mark End Bar */}
          <div className="px-3 py-2 border-b border-white/10 bg-black/35 flex flex-wrap items-center gap-2 shrink-0">
            <input
              type="text"
              value={newSegName}
              onChange={(e) => setNewSegName(e.target.value)}
              placeholder={newSegType === 'climb' ? 'KOM / Climb name...' : 'Sprint name...'}
              className="w-36 rounded border border-white/20 bg-black/60 px-2 py-1 text-[11px] text-white placeholder-zinc-500 focus:border-amber-400 focus:outline-none"
            />
            <select
              value={newSegType}
              onChange={(e) => setNewSegType(e.target.value as 'sprint' | 'climb')}
              className="rounded border border-white/20 bg-black/70 px-2 py-1 text-[11px] text-white"
            >
              <option value="sprint">Sprint</option>
              <option value="climb">KOM / Climb</option>
            </select>
            <button
              type="button"
              disabled={sprintBusy}
              onClick={() => setMarkedStartKm(Number(riddenKm.toFixed(3)))}
              className={`cursor-pointer rounded px-2.5 py-1 text-[11px] font-black transition ${
                markedStartKm !== null
                  ? 'bg-emerald-500 text-zinc-950 shadow-[0_0_10px_rgba(52,211,153,0.6)]'
                  : 'bg-emerald-500/25 border border-emerald-400/70 text-emerald-200 hover:bg-emerald-500/35'
              }`}
            >
              📍 {markedStartKm !== null ? `Start: ${fmtKm(markedStartKm)}${unitDist}` : 'Mark Start Here'}
            </button>
            <button
              type="button"
              disabled={sprintBusy || markedStartKm === null}
              onClick={() => {
                if (markedStartKm === null) return;
                const endKm = Math.max(markedStartKm + 0.05, Number(riddenKm.toFixed(3)));
                const label =
                  newSegName.trim() ||
                  (newSegType === 'climb' ? `KOM #${route.segments.length + 1}` : `Sprint #${route.segments.length + 1}`);
                const nextSeg: RouteSegmentInfo = {
                  name: label,
                  slug: `custom-${Date.now()}`,
                  type: newSegType,
                  fromKm: markedStartKm,
                  toKm: endKm,
                  lengthM: Math.max(50, Math.round((endKm - markedStartKm) * 1000)),
                  avgIncline: Number(route.gradePct.toFixed(1)),
                };
                setMarkedStartKm(null);
                setNewSegName('');
                void saveEditedSegments([...route.segments, nextSeg]);
              }}
              className="cursor-pointer rounded bg-amber-400 px-2.5 py-1 text-[11px] font-black text-zinc-950 hover:bg-amber-300 disabled:opacity-40 transition"
            >
              🏁 Mark End &amp; Save
            </button>
            {markedStartKm !== null && (
              <button
                type="button"
                onClick={() => setMarkedStartKm(null)}
                className="cursor-pointer text-[10px] text-zinc-400 hover:text-white underline"
              >
                Cancel
              </button>
            )}
          </div>

          {/* Existing Route Segments — 1-Click Snap Start, Snap End, Nudge ±50m, Delete */}
          <div className="overflow-y-auto divide-y divide-white/10 px-3 py-1">
            {route.segments.length === 0 ? (
              <div className="py-4 text-center text-zinc-400 text-[11px]">
                No sprints on this route yet — ride up to the start banner and click{' '}
                <strong className="text-emerald-300">📍 Mark Start Here</strong>, then{' '}
                <strong className="text-amber-300">🏁 Mark End &amp; Save</strong> at the finish!
              </div>
            ) : (
              route.segments.map((seg, idx) => (
                <div
                  key={`${seg.slug}-${idx}`}
                  className="py-1.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[9px] font-black uppercase ${
                        seg.type === 'climb'
                          ? 'bg-orange-500/25 text-orange-300'
                          : 'bg-emerald-500/25 text-emerald-300'
                      }`}
                    >
                      {seg.type === 'climb' ? 'KOM' : 'SPR'}
                    </span>
                    <span className="font-semibold text-white truncate max-w-[140px]">
                      {seg.name}
                    </span>
                    <span className="font-mono-tabular text-[10px] text-zinc-400">
                      {fmtKm(seg.fromKm)}–{fmtKm(seg.toKm)}{unitDist} ({seg.lengthM}m)
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={sprintBusy}
                      title="Shift this segment so its START banner is at your exact current position"
                      onClick={() => {
                        const lenKm = Math.max(0.05, seg.toKm - seg.fromKm);
                        const nextFrom = Number(riddenKm.toFixed(3));
                        const nextTo = Number((nextFrom + lenKm).toFixed(3));
                        const updated = route.segments.map((s, i) =>
                          i === idx ? { ...s, fromKm: nextFrom, toKm: nextTo } : s
                        );
                        void saveEditedSegments(updated);
                      }}
                      className="cursor-pointer rounded bg-emerald-500/20 border border-emerald-400/50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/35"
                    >
                      📍 Start Here
                    </button>
                    <button
                      type="button"
                      disabled={sprintBusy}
                      title="Snap this segment's FINISH banner to your exact current position"
                      onClick={() => {
                        const nextTo = Number(riddenKm.toFixed(3));
                        const nextFrom =
                          nextTo > seg.fromKm + 0.03
                            ? seg.fromKm
                            : Number(Math.max(0, nextTo - Math.max(0.05, seg.toKm - seg.fromKm)).toFixed(3));
                        const updated = route.segments.map((s, i) =>
                          i === idx
                            ? {
                                ...s,
                                fromKm: nextFrom,
                                toKm: Math.max(nextFrom + 0.05, nextTo),
                                lengthM: Math.max(50, Math.round((Math.max(nextFrom + 0.05, nextTo) - nextFrom) * 1000)),
                              }
                            : s
                        );
                        void saveEditedSegments(updated);
                      }}
                      className="cursor-pointer rounded bg-amber-500/20 border border-amber-400/50 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-500/35"
                    >
                      🏁 End Here
                    </button>
                    <button
                      type="button"
                      disabled={sprintBusy}
                      onClick={() => {
                        const updated = route.segments.map((s, i) =>
                          i === idx
                            ? {
                                ...s,
                                fromKm: Number(Math.max(0, s.fromKm - 0.05).toFixed(3)),
                                toKm: Number(Math.max(0.05, s.toKm - 0.05).toFixed(3)),
                              }
                            : s
                        );
                        void saveEditedSegments(updated);
                      }}
                      className="cursor-pointer rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200 hover:bg-white/20"
                    >
                      -50m
                    </button>
                    <button
                      type="button"
                      disabled={sprintBusy}
                      onClick={() => {
                        const updated = route.segments.map((s, i) =>
                          i === idx
                            ? {
                                ...s,
                                fromKm: Number((s.fromKm + 0.05).toFixed(3)),
                                toKm: Number((s.toKm + 0.05).toFixed(3)),
                              }
                            : s
                        );
                        void saveEditedSegments(updated);
                      }}
                      className="cursor-pointer rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200 hover:bg-white/20"
                    >
                      +50m
                    </button>
                    <button
                      type="button"
                      disabled={sprintBusy}
                      title="Delete segment"
                      onClick={() => {
                        const updated = route.segments.filter((_, i) => i !== idx);
                        void saveEditedSegments(updated);
                      }}
                      className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-rose-500/25 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Pins - Settings Panel (Photo 1 exact layout, 15 SVG pin styles) */}
      {pinsOpen && (
        <PinsSettingsPanel
          pins={pins}
          useGroupsView={settings.useGroupsView}
          onUpdatePins={updatePins}
          onToggleGroupsView={(val) => update('useGroupsView', val)}
          onResetPins={() => setPins(DEFAULT_PIN_SETTINGS)}
          onClose={() => setPinsOpen(false)}
        />
      )}

      {/* Elevation with Segments - Full Settings Panel (FS Signature Branded) */}
      {settingsOpen && (
        <div className="border-t border-pink-500/35 bg-[#120616]/98 text-zinc-100 text-xs overflow-y-auto max-h-[500px]">
          {/* Settings Header */}
          <div className="sticky top-0 z-10 flex items-center justify-between bg-gradient-to-r from-[#240a30] via-[#1b0824] to-[#240a30] px-4 py-2 border-b border-pink-500/35">
            <div className="flex items-center gap-2">
              <img src="/fs-logo.png" alt="FS" className="h-4 w-4 object-contain" />
              <span className="font-bold text-sm text-amber-300 tracking-wide">
                FS Elevation &amp; Segments - Settings
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSettings(DEFAULT_ELEVATION_SETTINGS)}
                className="rounded border border-pink-500/40 bg-pink-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-pink-200 hover:bg-pink-500/25"
              >
                Reset Defaults
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded p-1 text-pink-300 hover:bg-pink-500/20 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="p-4 space-y-2.5 max-w-xl">
            {/* Data fields & Route optimization */}
            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Data fields:</span>
              <input
                type="number"
                min={0}
                max={3}
                value={settings.dataFields}
                onChange={(e) => update('dataFields', Math.max(0, Number(e.target.value)))}
                className="w-24 rounded bg-white px-2 py-1 text-xs font-mono-tabular text-zinc-900"
              />
            </div>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Disable route optimization</span>
              <input
                type="checkbox"
                checked={settings.disableRouteOptimization}
                onChange={(e) => update('disableRouteOptimization', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <hr className="border-white/15" />

            {/* Groups, Elevation & Segments */}
            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Use groups view</span>
              <input
                type="checkbox"
                checked={settings.useGroupsView}
                onChange={(e) => update('useGroupsView', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show max elevation:</span>
              <input
                type="checkbox"
                checked={settings.showMaxElevation}
                onChange={(e) => update('showMaxElevation', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- current altitude</span>
              <input
                type="checkbox"
                checked={settings.showCurrentAltitude}
                onChange={(e) => update('showCurrentAltitude', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- route max (zoomed)</span>
              <input
                type="checkbox"
                checked={settings.showRouteMaxZoomed}
                onChange={(e) => update('showRouteMaxZoomed', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show Profile Outline:</span>
              <input
                type="checkbox"
                checked={settings.showProfileOutline}
                onChange={(e) => update('showProfileOutline', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show segments:</span>
              <input
                type="checkbox"
                checked={settings.showSegments}
                onChange={(e) => update('showSegments', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show segment finish:</span>
              <input
                type="checkbox"
                checked={settings.showSegmentFinish}
                onChange={(e) => update('showSegmentFinish', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Segment color bar:</span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.showSegmentColorBar}
                  onChange={(e) => update('showSegmentColorBar', e.target.checked)}
                  className="h-4 w-4 accent-pink-500"
                />
                <span className="text-[11px] text-zinc-400">Sprint</span>
                <ColorPaletteInput
                  value={settings.sprintBarColor}
                  onChange={(hex) => update('sprintBarColor', hex)}
                  compact
                />
                <span className="text-[11px] text-zinc-400">KOM</span>
                <ColorPaletteInput
                  value={settings.climbBarColor}
                  onChange={(hex) => update('climbBarColor', hex)}
                  compact
                />
                <input
                  type="range"
                  min={0.1}
                  max={0.8}
                  step={0.05}
                  disabled={!settings.showSegmentColorBar}
                  value={settings.segmentBarOpacity}
                  onChange={(e) => update('segmentBarOpacity', Number(e.target.value))}
                  className="w-20 accent-pink-500 disabled:opacity-40"
                />
              </div>
            </label>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- Min segment length</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={3000}
                  step={50}
                  value={settings.minSegmentLength}
                  onChange={(e) => update('minSegmentLength', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  value={settings.minSegmentLength}
                  onChange={(e) => update('minSegmentLength', Math.max(0, Number(e.target.value)))}
                  className="w-20 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
              </div>
            </div>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Next segment data:</span>
              <input
                type="checkbox"
                checked={settings.nextSegmentData}
                onChange={(e) => update('nextSegmentData', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- Upcoming sprint warning:</span>
              <select
                value={settings.sprintWarningDistanceM}
                onChange={(e) => update('sprintWarningDistanceM', Number(e.target.value))}
                className="w-40 rounded bg-white px-2 py-0.5 text-xs font-semibold text-zinc-900"
              >
                {SPRINT_WARNING_OPTIONS_M.map((m) => (
                  <option key={m} value={m}>
                    {formatMeters(m, isImp, { kmDecimals: m % 1000 === 0 ? 0 : 1 })}
                    {m === DEFAULT_SPRINT_WARNING_DISTANCE_M ? ' (Default)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- Show sprint banner within:</span>
              <select
                value={settings.nextSegmentAutoHideM}
                onChange={(e) => update('nextSegmentAutoHideM', Number(e.target.value))}
                className="w-40 rounded bg-white px-2 py-0.5 text-xs font-semibold text-zinc-900"
              >
                <option value={500}>500 m</option>
                <option value={1000}>1.0 km</option>
                <option value={1500}>1.5 km (Auto-hide)</option>
                <option value={2500}>2.5 km</option>
                <option value={0}>Always show</option>
              </select>
            </div>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- Show route remaining when idle</span>
              <input
                type="checkbox"
                checked={settings.showRouteBannerWhenIdle}
                onChange={(e) => update('showRouteBannerWhenIdle', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- Include distance to end</span>
              <input
                type="checkbox"
                checked={settings.includeDistanceToEnd}
                onChange={(e) => update('includeDistanceToEnd', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- Show event powerups:</span>
              <input
                type="checkbox"
                checked={settings.showEventPowerups}
                onChange={(e) => update('showEventPowerups', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show route start / pen banner:</span>
              <input
                type="checkbox"
                checked={settings.showStartPenBanner}
                onChange={(e) => update('showStartPenBanner', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show all banners:</span>
              <input
                type="checkbox"
                checked={settings.showAllArches}
                onChange={(e) => update('showAllArches', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Include loops:</span>
              <input
                type="checkbox"
                checked={settings.includeLoops}
                onChange={(e) => update('includeLoops', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show lap markers:</span>
              <input
                type="checkbox"
                checked={settings.showLapMarkers}
                onChange={(e) => update('showLapMarkers', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show completed laps:</span>
              <input
                type="checkbox"
                checked={settings.showCompletedLaps}
                onChange={(e) => update('showCompletedLaps', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            {/* X-Axis & Line Ahead */}
            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show X-Axis</span>
              <input
                type="checkbox"
                checked={settings.showXAxis}
                onChange={(e) => update('showXAxis', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- Km increments</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={20}
                  step={1}
                  disabled={!settings.showXAxis}
                  value={settings.kmIncrements}
                  onChange={(e) => update('kmIncrements', Number(e.target.value))}
                  className="flex-1 accent-pink-500 disabled:opacity-40"
                />
                <input
                  type="number"
                  disabled={!settings.showXAxis}
                  value={settings.kmIncrements}
                  onChange={(e) => update('kmIncrements', Math.max(0, Number(e.target.value)))}
                  className="w-20 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900 disabled:opacity-40"
                />
              </div>
            </div>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- invert X-Axis</span>
              <input
                type="checkbox"
                checked={settings.invertXAxis}
                onChange={(e) => update('invertXAxis', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Show a line ahead:</span>
              <input
                type="checkbox"
                checked={settings.showLineAhead}
                onChange={(e) => update('showLineAhead', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- meters:</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={100}
                  max={5000}
                  step={100}
                  disabled={!settings.showLineAhead}
                  value={settings.lineAheadMeters}
                  onChange={(e) => update('lineAheadMeters', Number(e.target.value))}
                  className="flex-1 accent-pink-500 disabled:opacity-40"
                />
                <input
                  type="number"
                  disabled={!settings.showLineAhead}
                  value={settings.lineAheadMeters}
                  onChange={(e) => update('lineAheadMeters', Math.max(50, Number(e.target.value)))}
                  className="w-20 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900 disabled:opacity-40"
                />
              </div>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- line style:</span>
              <div className="flex items-center gap-2">
                <select
                  disabled={!settings.showLineAhead}
                  value={settings.lineAheadStyle}
                  onChange={(e) =>
                    update('lineAheadStyle', e.target.value as ElevationSettings['lineAheadStyle'])
                  }
                  className="rounded bg-white px-2 py-0.5 text-xs text-zinc-900 disabled:opacity-40"
                >
                  <option value="Solid">Solid</option>
                  <option value="Dashed">Dashed</option>
                  <option value="Dotted">Dotted</option>
                </select>
                <ColorPaletteInput
                  value={settings.lineAheadColor}
                  onChange={(hex) => update('lineAheadColor', hex)}
                  compact
                />
              </div>
            </div>

            <hr className="border-white/15" />

            {/* Gradient, Font, Segment Line Styling */}
            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Gradient color scheme:</span>
              <select
                value={settings.gradientScheme}
                onChange={(e) =>
                  update('gradientScheme', e.target.value as ElevationSettings['gradientScheme'])
                }
                className="w-44 rounded bg-white px-2 py-1 text-xs font-semibold text-zinc-900"
              >
                <option value="Veloviewer">Veloviewer (ish)</option>
                <option value="FS Neon">FS Neon</option>
                <option value="Zwift">Zwift</option>
              </select>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Gradient color opacity:</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={settings.gradientOpacity}
                  onChange={(e) => update('gradientOpacity', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  step={0.05}
                  min={0.1}
                  max={1}
                  value={settings.gradientOpacity}
                  onChange={(e) => update('gradientOpacity', Number(e.target.value))}
                  className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Font scaling:</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0.3}
                  max={1.5}
                  step={0.1}
                  value={settings.fontScale}
                  onChange={(e) => update('fontScale', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  step={0.1}
                  min={0.3}
                  max={1.5}
                  value={settings.fontScale}
                  onChange={(e) => update('fontScale', Number(e.target.value))}
                  className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Segment Line type:</span>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-zinc-300">Start:</span>
                <select
                  value={settings.startLineType}
                  onChange={(e) =>
                    update('startLineType', e.target.value as ElevationSettings['startLineType'])
                  }
                  className="rounded bg-white px-2 py-0.5 text-xs text-zinc-900"
                >
                  <option value="Solid">Solid</option>
                  <option value="Dashed">Dashed</option>
                  <option value="Dotted">Dotted</option>
                  <option value="None">None</option>
                </select>
                <span className="text-zinc-300">Finish:</span>
                <select
                  value={settings.finishLineType}
                  onChange={(e) =>
                    update('finishLineType', e.target.value as ElevationSettings['finishLineType'])
                  }
                  className="rounded bg-white px-2 py-0.5 text-xs text-zinc-900"
                >
                  <option value="Double Dashed">Double Dashed</option>
                  <option value="Dashed">Dashed</option>
                  <option value="Solid">Solid</option>
                  <option value="None">None</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Line size:</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0.5}
                  max={4}
                  step={0.5}
                  value={settings.lineSize}
                  onChange={(e) => update('lineSize', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  step={0.5}
                  min={0.5}
                  max={4}
                  value={settings.lineSize}
                  onChange={(e) => update('lineSize', Number(e.target.value))}
                  className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Line/text color</span>
              <ColorPaletteInput
                value={settings.lineTextColor}
                onChange={(hex) => update('lineTextColor', hex)}
                compact
              />
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Segment text direction:</span>
              <select
                value={settings.segmentTextDirection}
                onChange={(e) =>
                  update(
                    'segmentTextDirection',
                    e.target.value as ElevationSettings['segmentTextDirection']
                  )
                }
                className="w-32 rounded bg-white px-2 py-1 text-xs font-semibold text-zinc-900"
              >
                <option value="Up">Up</option>
                <option value="Down">Down</option>
                <option value="Horizontal">Horizontal</option>
              </select>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Theme override:</span>
              <select
                value={settings.theme}
                onChange={(e) => update('theme', e.target.value as ElevationSettings['theme'])}
                className="w-40 rounded bg-white px-2 py-1 text-xs font-semibold text-zinc-900"
              >
                <option value="Semi">Semi</option>
                <option value="FS Neon">FS Neon</option>
                <option value="Transparent">Transparent</option>
              </select>
            </div>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Solid background:</span>
              <input
                type="checkbox"
                checked={settings.solidBackground}
                onChange={(e) => update('solidBackground', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="text-zinc-300">Background color:</span>
              <ColorPaletteInput
                value={settings.bgColor}
                onChange={(hex) => update('bgColor', hex)}
                compact
              />
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Data transparency:</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.dataTransparency}
                  onChange={(e) => update('dataTransparency', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  step={0.05}
                  min={0}
                  max={1}
                  value={settings.dataTransparency}
                  onChange={(e) => update('dataTransparency', Number(e.target.value))}
                  className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
              </div>
            </div>

            <hr className="border-white/15" />

            {/* Overrides, Y-Axis & Profile Zoom (Photo 3) */}
            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Override distance (meters):</span>
              <input
                type="number"
                min={0}
                value={settings.overrideDistanceM}
                onChange={(e) => update('overrideDistanceM', Math.max(0, Number(e.target.value)))}
                className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
              />
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Override laps:</span>
              <input
                type="number"
                min={0}
                value={settings.overrideLaps}
                onChange={(e) => update('overrideLaps', Math.max(0, Number(e.target.value)))}
                className="w-24 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
              />
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold text-amber-300">Profile height (px):</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={100}
                  max={420}
                  step={5}
                  value={settings.profileHeightPx}
                  onChange={(e) => update('profileHeightPx', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  min={100}
                  max={420}
                  step={5}
                  value={settings.profileHeightPx}
                  onChange={(e) =>
                    update('profileHeightPx', Math.max(100, Math.min(420, Number(e.target.value))))
                  }
                  className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold text-amber-300">Hill height boost:</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0.5}
                  max={3.5}
                  step={0.1}
                  value={settings.verticalExaggeration}
                  onChange={(e) => update('verticalExaggeration', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <span className="w-16 rounded bg-white px-2 py-0.5 text-center text-xs font-mono-tabular font-bold text-zinc-900">
                  {settings.verticalExaggeration.toFixed(1)}x
                </span>
              </div>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2">
              <span className="font-semibold">Y-Axis minimum</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={20}
                  max={400}
                  step={10}
                  value={settings.yAxisMin}
                  onChange={(e) => update('yAxisMin', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  value={settings.yAxisMin}
                  onChange={(e) => update('yAxisMin', Math.max(20, Number(e.target.value)))}
                  className="w-16 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
              </div>
            </div>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Single lap view</span>
              <input
                type="checkbox"
                checked={settings.singleLapView}
                onChange={(e) => update('singleLapView', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Profile zoom</span>
              <input
                type="checkbox"
                checked={settings.profileZoom}
                onChange={(e) => update('profileZoom', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- remaining route</span>
              <input
                type="checkbox"
                disabled={!settings.profileZoom}
                checked={settings.remainingRouteOnly}
                onChange={(e) => update('remainingRouteOnly', e.target.checked)}
                className="h-4 w-4 accent-pink-500 disabled:opacity-40"
              />
            </label>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- Show the next</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={500}
                  max={25000}
                  step={500}
                  value={settings.showNextMeters}
                  onChange={(e) => update('showNextMeters', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  value={settings.showNextMeters}
                  onChange={(e) => update('showNextMeters', Math.max(500, Number(e.target.value)))}
                  className="w-20 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
                <span className="text-zinc-400">meters</span>
              </div>
            </div>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- Show the previous</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={5000}
                  step={100}
                  value={settings.showPrevMeters}
                  onChange={(e) => update('showPrevMeters', Number(e.target.value))}
                  className="flex-1 accent-pink-500"
                />
                <input
                  type="number"
                  value={settings.showPrevMeters}
                  onChange={(e) => update('showPrevMeters', Math.max(0, Number(e.target.value)))}
                  className="w-20 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900"
                />
                <span className="text-zinc-400">meters</span>
              </div>
            </div>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Zoom to next segment:</span>
              <input
                type="checkbox"
                checked={settings.zoomToNextSegment}
                onChange={(e) => update('zoomToNextSegment', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- Only when within approach distance</span>
              <input
                type="checkbox"
                disabled={!settings.zoomToNextSegment}
                checked={settings.onlyWithinApproach}
                onChange={(e) => update('onlyWithinApproach', e.target.checked)}
                className="h-4 w-4 accent-pink-500 disabled:opacity-40"
              />
            </label>

            <div className="grid grid-cols-[200px_1fr] items-center gap-2 pl-3 text-zinc-300">
              <span>- Show the approaching</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={50}
                  max={2000}
                  step={50}
                  disabled={!settings.zoomToNextSegment}
                  value={settings.approachMeters}
                  onChange={(e) => update('approachMeters', Number(e.target.value))}
                  className="flex-1 accent-pink-500 disabled:opacity-40"
                />
                <input
                  type="number"
                  disabled={!settings.zoomToNextSegment}
                  value={settings.approachMeters}
                  onChange={(e) => update('approachMeters', Math.max(50, Number(e.target.value)))}
                  className="w-20 rounded bg-white px-2 py-0.5 text-xs font-mono-tabular text-zinc-900 disabled:opacity-40"
                />
                <span className="text-zinc-400">meters</span>
              </div>
            </div>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer pl-3 text-zinc-300">
              <span>- After last segment show final km</span>
              <input
                type="checkbox"
                checked={settings.afterLastShowFinalKm}
                onChange={(e) => update('afterLastShowFinalKm', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>

            <label className="grid grid-cols-[200px_1fr] items-center gap-2 cursor-pointer">
              <span className="font-semibold">Enable Zoom slider:</span>
              <input
                type="checkbox"
                checked={settings.enableZoomSlider}
                onChange={(e) => update('enableZoomSlider', e.target.checked)}
                className="h-4 w-4 accent-pink-500"
              />
            </label>
          </div>
        </div>
      )}

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

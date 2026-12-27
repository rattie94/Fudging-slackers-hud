import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, ArrowLeftRight, ChevronDown, ChevronUp, Download, ExternalLink, Flag, History, Mountain, Pause, Pin, PinOff, Play, Plus, RotateCcw, Settings, Trash2, Users, X } from 'lucide-react';
import type { ChaseConfig, ChaseTelemetry, MatchupState, ZwiftEventInfo } from '../types';
import { apiFetch } from '../utils/apiClient';
import { computeChaseTimingView } from '../utils/chaseMetrics';
import { formatOsloTime, osloTimeInputToUtcIso } from '../utils/eventTime';
import { formatDistanceGap, formatMinSec, formatMinSecSigned } from '../utils/format';
import {
  formatClosingRateSecPerKm,
  formatDistanceKm,
  formatElevationM,
  formatMeters,
  formatSpeedKmh,
} from '../utils/units';
import {
  buildActiveGhostDisplay,
  buildCompletedSegmentViewModel,
  isPersonalTelemetryAllowed,
  selectActiveGhostEffort,
  shouldTriggerPbCelebration,
} from '../utils/ghostDisplay';
import { FormatAwareCard } from './FormatAwareCard';
import { resolveActiveFormatView } from '../utils/formatCards';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { RaceOverviewDisplaySettings } from './RaceOverviewDisplaySettings';
import { CornerResizeGrip, useWindowDrag } from './WindowContextMenu';
import {
  getReadableTextShadow,
  hexToRgba,
  resolveFontScale,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';
import {
  getFeaturePopupDurationMs,
  isFeaturePopupConfigured,
  isFeatureRendered,
  loadRaceOverviewDisplayConfig,
  saveRaceOverviewDisplayConfig,
  shouldRenderFormatEventsSection,
  type OverviewSectionId,
  type RaceOverviewDisplayConfig,
} from '../utils/raceOverviewDisplay';
import { ToolbarAutoHideController } from '../utils/raceOverviewUx';
import { deduplicatedFetch, useWindowRefreshController } from '../utils/refreshManager';
import {
  createInitialCompetitorState,
  evaluateStrongestCompetitor,
  type EvaluateCompetitorsResult,
} from '../utils/competitorIntel';
import { RefreshControlBar } from './RefreshControlBar';
import {
  RACE_MODE_OPTIONS,
  confidenceBadgeClasses,
  exportRaceSession,
  fetchLiveRaceIntel,
  fetchRaceSessions,
  formatRaceModeLabel,
  formatSessionTypeLabel,
  updateRaceIntelPreferences,
  type LiveRaceIntelSnapshot,
  type RaceMode,
  type RaceSessionSummary,
} from '../utils/raceIntelClient';

interface RaceOverviewWindowProps {
  telemetry: ChaseTelemetry;
  apiBase: string;
  isObsMode?: boolean;
  standaloneWindow?: boolean;
  onOpenChasePopout?: () => void;
  onSendAction?: (
    action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset',
    deltaSec?: number
  ) => Promise<void>;
  onUpdateConfig?: (patch: Partial<ChaseConfig>) => Promise<void>;
  onUpdateMatchup?: (
    patch: Partial<MatchupState> & { swap?: boolean; deficitDeltaSec?: number }
  ) => Promise<void>;
  onAddRosterRider?: (
    zwiftId: string,
    pen: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateRosterPen?: (id: number, pen: string) => Promise<void>;
  onRemoveRosterRider?: (id: number) => Promise<void>;
  onSetWatchTarget?: (target: 'auto' | 'self' | number) => Promise<void>;
  onClose?: () => void;
}

type OverviewTab = 'live' | 'compare' | 'history' | 'settings';

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
    : `${m}:${String(rem).padStart(2, '0')}`;
}

function classifyEventFormat(ev: ZwiftEventInfo): string {
  const extra = ev as ZwiftEventInfo & { description?: string; eventType?: string };
  const n = `${ev.name} ${extra.description ?? ''} ${extra.eventType ?? ''}`.toLowerCase();
  if (n.includes('ttt') || n.includes('team time trial')) return 'TTT';
  if (n.includes('chase')) return 'Chase';
  if (n.includes('crit')) return 'Crit';
  if (n.includes('points')) return 'Points';
  if (n.includes('elim')) return 'Elimination';
  if (n.includes('hill') || n.includes('climb') || n.includes('alpe')) return 'Hill Climb';
  if (n.includes('itt') || n.includes('time trial')) return 'ITT';
  if (n.includes('race')) return 'Scratch';
  return 'Group Ride';
}

export const RaceOverviewWindow: React.FC<RaceOverviewWindowProps> = ({
  telemetry,
  apiBase,
  isObsMode = false,
  standaloneWindow = false,
  onOpenChasePopout,
  onSendAction,
  onUpdateConfig,
  onUpdateMatchup,
  onAddRosterRider,
  onUpdateRosterPen,
  onRemoveRosterRider,
  onSetWatchTarget,
  onClose,
}) => {
  const [tab, setTab] = useState<OverviewTab>('live');
  const [snapshot, setSnapshot] = useState<LiveRaceIntelSnapshot | null>(null);
  const [sessions, setSessions] = useState<RaceSessionSummary[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [riderIdInput, setRiderIdInput] = useState('');
  const [chaseSetupOpen, setChaseSetupOpen] = useState(false);
  const [rosterIdInput, setRosterIdInput] = useState('');
  const [rosterPenInput, setRosterPenInput] = useState('C');
  const [eventIdInput, setEventIdInput] = useState('');
  const [importingEvent, setImportingEvent] = useState(false);
  const [eventsList, setEventsList] = useState<ZwiftEventInfo[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventQuery, setEventQuery] = useState('');
  const [customCourseInput, setCustomCourseInput] = useState('');
  const [customCatchInput, setCustomCatchInput] = useState('');
  const [targetTimeDraft, setTargetTimeDraft] = useState(() => formatOsloTime(telemetry.config.targetStartIso));
  const [chaserTimeDraft, setChaserTimeDraft] = useState(() => formatOsloTime(telemetry.config.chaserStartIso));
  const [selectedRiderProfile, setSelectedRiderProfile] = useState<{
    id: number;
    fullName: string;
    ftp?: number | null;
    racingScore?: number | null;
    category?: string | null;
    weightKg?: number | null;
  } | null>(null);
  const [toolbarVisible, setToolbarVisible] = useState(true);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [displayConfig, setDisplayConfig] = useState<RaceOverviewDisplayConfig>(() =>
    loadRaceOverviewDisplayConfig()
  );
  const [containerWidth, setContainerWidth] = useState(400);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const toolbarCtrlRef = useRef<ToolbarAutoHideController | null>(null);

  const updateDisplayConfig = useCallback((next: RaceOverviewDisplayConfig) => {
    setDisplayConfig(next);
    saveRaceOverviewDisplayConfig(next);
  }, []);

  const toggleSectionCollapsed = useCallback(
    (sectionId: OverviewSectionId) => {
      setDisplayConfig((prev) => {
        const next: RaceOverviewDisplayConfig = {
          ...prev,
          sectionCollapsed: {
            ...prev.sectionCollapsed,
            [sectionId]: !prev.sectionCollapsed[sectionId],
          },
        };
        saveRaceOverviewDisplayConfig(next);
        return next;
      });
    },
    []
  );

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    setContainerWidth(el.clientWidth || 400);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect?.width) {
          setContainerWidth(Math.round(entry.contentRect.width));
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const isExpandedLayout =
    displayConfig.layoutMode === 'expanded' ||
    (displayConfig.layoutMode === 'auto' && containerWidth >= 560);

  const isElectron = Boolean(window.electronOverlay?.isElectron);
  // Drag from anywhere on non-interactive surfaces (buttons, selects, inputs, tabs, resize grip remain interactive)
  useWindowDrag(standaloneWindow && isElectron, false);

  useEffect(() => {
    const ctrl = new ToolbarAutoHideController({
      onVisibilityChange: (visible) => {
        if (mountedRef.current) {
          setToolbarVisible(visible);
        }
      },
    });
    toolbarCtrlRef.current = ctrl;
    return () => {
      ctrl.destroy();
      toolbarCtrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    toolbarCtrlRef.current?.setInteracting(tab === 'settings');
  }, [tab]);

  const { theme, updateTheme, resetTheme } = usePanelTheme('raceoverview', {
    bgColor: '#0e1015',
    bgOpacity: 88,
    borderColor: '#ff1f8e',
    accentColor: '#f97316',
    textColor: '#f4f4f5',
    showBorders: true,
    autoHideHeader: false,
  });

  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshLive = useCallback(async () => {
    const res = await deduplicatedFetch(
      `race-intel:live:${apiBase}`,
      () => fetchLiveRaceIntel(apiBase),
      { minCacheMs: 2500 }
    );
    if (!mountedRef.current) return;
    if (res.ok && res.data) {
      setSnapshot(res.data);
    } else if (!res.ok) {
      throw new Error(res.errorMessage || 'Race overview refresh failed');
    }
  }, [apiBase]);

  const refreshCtrl = useWindowRefreshController({
    windowKey: 'raceoverview',
    dataType: 'race_info',
    externalTimestampMs: typeof telemetry.timestamp === 'number' ? telemetry.timestamp : Date.parse(String(telemetry.timestamp || '')) || null,
    wsConnected: telemetry.connected,
    onRefresh: refreshLive,
  });

  const refreshHistory = useCallback(async () => {
    const res = await fetchRaceSessions(apiBase, 30);
    if (!mountedRef.current) return;
    if (res.ok) {
      setSessions(res.sessions);
    }
  }, [apiBase]);

  useEffect(() => {
    void refreshLive();
  }, [refreshLive, telemetry.timestamp]);

  useEffect(() => {
    if (tab === 'history') {
      void refreshHistory();
    }
  }, [tab, refreshHistory]);

  const handleModeChange = async (raceMode: RaceMode) => {
    setStatusMsg(null);
    const res = await updateRaceIntelPreferences(apiBase, { raceMode });
    if (!mountedRef.current) return;
    if (!res.ok) {
      setStatusMsg({ ok: false, text: res.errorMessage || 'Failed to update mode' });
      return;
    }
    await refreshLive();
  };

  const handleAddWatchRider = async () => {
    const parsed = Number(riderIdInput.trim());
    if (!Number.isInteger(parsed) || parsed <= 0) {
      setStatusMsg({ ok: false, text: 'Enter a valid numeric Zwift Rider ID.' });
      return;
    }
    const existing = snapshot?.preferences.watchlistRiderIds ?? [];
    if (existing.includes(parsed)) {
      setRiderIdInput('');
      return;
    }
    const res = await updateRaceIntelPreferences(apiBase, {
      watchlistRiderIds: [...existing, parsed].slice(0, 20),
    });
    if (!mountedRef.current) return;
    if (!res.ok) {
      setStatusMsg({ ok: false, text: res.errorMessage || 'Failed to add rider' });
      return;
    }
    setRiderIdInput('');
    await refreshLive();
  };

  const handleRemoveWatchRider = async (athleteId: number) => {
    const existing = snapshot?.preferences.watchlistRiderIds ?? [];
    const res = await updateRaceIntelPreferences(apiBase, {
      watchlistRiderIds: existing.filter((id) => id !== athleteId),
    });
    if (!mountedRef.current) return;
    if (res.ok) await refreshLive();
  };

  const handleExport = async (sessionId: string, format: 'json' | 'csv') => {
    setStatusMsg(null);
    const res = await exportRaceSession(apiBase, sessionId, format);
    if (!mountedRef.current) return;
    if (!res.ok || !res.content || !res.fileName) {
      setStatusMsg({ ok: false, text: res.errorMessage || 'Export failed' });
      return;
    }
    const blob = new Blob([res.content], {
      type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = res.fileName;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMsg({ ok: true, text: `Exported ${res.fileName}` });
  };

  const watching = snapshot?.watching ?? {
    id: telemetry.watching.id,
    fullName: telemetry.watching.fullName,
    powerW: Math.round(telemetry.watching.state.power),
    wkg:
      telemetry.watching.weightKg && telemetry.watching.weightKg > 0
        ? Number((telemetry.watching.state.power / telemetry.watching.weightKg).toFixed(2))
        : null,
    heartrate: Math.round(telemetry.watching.state.heartrate),
    cadence: Math.round(telemetry.watching.state.cadence),
    speedKmh: Number(telemetry.watching.state.speed.toFixed(1)),
    distanceKm: Number(telemetry.watching.state.distanceKm.toFixed(2)),
  };

  const prefs = snapshot?.preferences;
  const formatResolution = resolveActiveFormatView(telemetry, snapshot);
  const chaseView = computeChaseTimingView(telemetry);
  const { config, derived, roster, matchup } = telemetry;

  const { prefs: globalHudPrefs } = useGlobalHudPrefs();
  const isImp = globalHudPrefs.units === 'imperial';
  const fontScale = resolveFontScale(globalHudPrefs.fontSize, theme.fontSize);
  const fmtDist = (km: number) =>
    isImp ? `${(km * 0.621371).toFixed(2)} mi` : `${km.toFixed(2)} km`;
  const fmtElev = (m: number) =>
    isImp ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`;
  const fmtHms = (sec: number | null | undefined) => {
    if (sec === null || sec === undefined || !Number.isFinite(sec) || sec <= 0) return '0:00:00';
    const total = Math.round(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const rt = telemetry.route;
  const routeTotalGainM = useMemo(() => {
    const pts = rt.elevationProfile ?? [];
    if (pts.length < 2) return 0;
    let gain = 0;
    for (let i = 1; i < pts.length; i += 1) {
      const d = pts[i].alt - pts[i - 1].alt;
      if (d > 0) gain += d;
    }
    return Math.round(gain);
  }, [rt.elevationProfile]);
  const displayedClimbingM = rt.climbingM > 0 ? rt.climbingM : Math.round(rt.currentAltM ?? 0);
  const displayedRouteElevationM = routeTotalGainM > 0 ? routeTotalGainM : rt.climbingM;

  const nearestSegment = useMemo(() => {
    if (rt.nextSprint?.inSegment) return rt.nextSprint;
    if (rt.nextClimb?.inSegment) return rt.nextClimb;
    if (rt.nextSprint && rt.nextClimb) {
      return rt.nextSprint.distanceToStartM <= rt.nextClimb.distanceToStartM
        ? rt.nextSprint
        : rt.nextClimb;
    }
    return rt.nextSprint ?? rt.nextClimb;
  }, [rt.nextSprint, rt.nextClimb]);

  const allowPersonalGhostPb = isPersonalTelemetryAllowed(telemetry.watching);
  const activeGhostEffort = useMemo(
    () =>
      selectActiveGhostEffort(
        rt.activeEfforts,
        telemetry.watching.id,
        nearestSegment?.name ?? null,
        allowPersonalGhostPb
      ),
    [rt.activeEfforts, telemetry.watching.id, nearestSegment?.name, allowPersonalGhostPb]
  );
  const activeGhostDisplay = useMemo(
    () => buildActiveGhostDisplay(activeGhostEffort),
    [activeGhostEffort]
  );
  const completedSegmentVm = useMemo(
    () =>
      buildCompletedSegmentViewModel(
        rt.lastCompletedSegment,
        telemetry.watching.id,
        allowPersonalGhostPb
      ),
    [rt.lastCompletedSegment, telemetry.watching.id, allowPersonalGhostPb]
  );
  const lastCelebratedAttemptIdRef = useRef<string | null>(null);
  const [celebratingAttemptId, setCelebratingAttemptId] = useState<string | null>(null);

  useEffect(() => {
    lastCelebratedAttemptIdRef.current = null;
    setCelebratingAttemptId(null);
  }, [telemetry.watching.id]);

  const competitorStateRef = useRef(createInitialCompetitorState());
  const [competitorIntel, setCompetitorIntel] = useState<EvaluateCompetitorsResult>(() =>
    evaluateStrongestCompetitor({
      nearby: telemetry.nearby,
      watching: {
        id: telemetry.watching.id,
        speedKmh: telemetry.watching.state.speed,
        powerW: telemetry.watching.state.power,
        wkg:
          telemetry.watching.weightKg && telemetry.watching.weightKg > 0
            ? telemetry.watching.state.power / telemetry.watching.weightKg
            : null,
        isWatchingSelf: telemetry.watching.isWatchingSelf,
        isSpectating: telemetry.watching.isSpectating,
      },
      prevState: competitorStateRef.current,
    })
  );
  const [competitorHighlightId, setCompetitorHighlightId] = useState<number | null>(null);

  useEffect(() => {
    competitorStateRef.current = createInitialCompetitorState();
    setCompetitorHighlightId(null);
  }, [telemetry.watching.id]);

  useEffect(() => {
    const watchingWkg =
      telemetry.watching.weightKg && telemetry.watching.weightKg > 0
        ? telemetry.watching.state.power / telemetry.watching.weightKg
        : null;
    const res = evaluateStrongestCompetitor({
      nearby: telemetry.nearby,
      watching: {
        id: telemetry.watching.id,
        speedKmh: telemetry.watching.state.speed,
        powerW: telemetry.watching.state.power,
        wkg: watchingWkg,
        isWatchingSelf: telemetry.watching.isWatchingSelf,
        isSpectating: telemetry.watching.isSpectating,
      },
      prevState: competitorStateRef.current,
      nowMs: Date.now(),
    });
    competitorStateRef.current = res.nextState;
    setCompetitorIntel(res);

    let highlightTimer: number | undefined;
    if (res.strongest?.changedSincePrev) {
      const changedId = res.strongest.athleteId;
      setCompetitorHighlightId(changedId);
      highlightTimer = window.setTimeout(() => {
        setCompetitorHighlightId((curr) => (curr === changedId ? null : curr));
      }, 6_000);
    }

    if (
      res.alert &&
      !isObsMode &&
      (isFeaturePopupConfigured(displayConfig, 'strongestCompetitor') ||
        isFeaturePopupConfigured(displayConfig, 'competitorThreatChanges'))
    ) {
      const featureKey =
        res.alert.kind === 'CLOSING_FAST' ? 'competitorThreatChanges' : 'strongestCompetitor';
      const durationMs = getFeaturePopupDurationMs(displayConfig, featureKey);
      const base = (apiBase || window.location.origin).replace(/\/$/, '');
      void apiFetch(`${base}/api/chase/banner-alert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: `${res.alert.dedupKey}-${Date.now()}`,
          title: res.alert.title,
          detail: res.alert.detail,
          priority: res.alert.priority,
          severity: res.alert.severity,
          category: 'competitor_intel',
          riderName: res.alert.riderName,
          durationMs,
          dedupKey: res.alert.dedupKey,
        }),
      }).catch(() => {});
    }

    return () => {
      if (highlightTimer !== undefined) window.clearTimeout(highlightTimer);
    };
  }, [
    apiBase,
    displayConfig,
    isObsMode,
    telemetry.nearby,
    telemetry.timestamp,
    telemetry.watching.id,
    telemetry.watching.isSpectating,
    telemetry.watching.isWatchingSelf,
    telemetry.watching.state.power,
    telemetry.watching.state.speed,
    telemetry.watching.weightKg,
  ]);

  useEffect(() => {
    if (!completedSegmentVm) return;
    if (!shouldTriggerPbCelebration(lastCelebratedAttemptIdRef.current, completedSegmentVm)) return;
    lastCelebratedAttemptIdRef.current = completedSegmentVm.attemptId;
    setCelebratingAttemptId(completedSegmentVm.attemptId);

    const pbDurationMs = getFeaturePopupDurationMs(displayConfig, 'segmentPbCelebration');

    if (
      !isObsMode &&
      isFeaturePopupConfigured(displayConfig, 'segmentPbCelebration')
    ) {
      const base = (apiBase || window.location.origin).replace(/\/$/, '');
      const detailParts = [completedSegmentVm.elapsedLabel];
      if (completedSegmentVm.prevPbLabel && completedSegmentVm.deltaLabel) {
        detailParts.push(`Prev ${completedSegmentVm.prevPbLabel} (${completedSegmentVm.deltaLabel})`);
      }
      void apiFetch(`${base}/api/chase/banner-alert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: `pb-${completedSegmentVm.attemptId}`,
          title: `NEW PB · ${completedSegmentVm.segmentName}`,
          detail: detailParts.join(' · '),
          priority: 'HIGH',
          severity: 'info',
          category: 'segment_pb',
          durationMs: pbDurationMs,
          dedupKey: `pb:${completedSegmentVm.attemptId}`,
        }),
      }).catch(() => {});
    }

    const timer = window.setTimeout(() => {
      setCelebratingAttemptId((curr) => (curr === completedSegmentVm.attemptId ? null : curr));
    }, pbDurationMs);
    return () => window.clearTimeout(timer);
  }, [apiBase, completedSegmentVm, displayConfig, isObsMode]);

  useEffect(() => {
    setTargetTimeDraft(formatOsloTime(config.targetStartIso));
  }, [config.targetStartIso]);

  useEffect(() => {
    setChaserTimeDraft(formatOsloTime(config.chaserStartIso));
  }, [config.chaserStartIso]);
  const targetRider = roster.find((r) => r.id === matchup.targetRiderId);
  const chaserRider = roster.find((r) => r.id === matchup.chaserRiderId);
  const targetLabel = targetRider?.name || config.targetPen;
  const chaserLabel = chaserRider?.name || config.chaserPen;
  const vsProgress = Math.max(4, Math.min(96, derived.progressPct));

  const handleAddRoster = async () => {
    if (!onAddRosterRider) return;
    const raw = rosterIdInput.trim();
    if (!raw) {
      setStatusMsg({ ok: false, text: 'Enter a Zwift ID to add to the Chase roster.' });
      return;
    }
    const res = await onAddRosterRider(raw, rosterPenInput);
    if (!mountedRef.current) return;
    if (!res.ok) {
      setStatusMsg({ ok: false, text: res.error || 'Failed to add rider to roster.' });
      return;
    }
    setRosterIdInput('');
    setStatusMsg({ ok: true, text: `Added rider ${raw} (${rosterPenInput}) to Chase roster.` });
  };

  const handleImportEvent = async () => {
    const base = (apiBase || window.location.origin).replace(/\/$/, '');
    const eid = Number(eventIdInput.trim());
    if (!Number.isInteger(eid) || eid <= 0) {
      setStatusMsg({ ok: false, text: 'Enter a valid numeric Zwift Event ID.' });
      return;
    }
    setImportingEvent(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch(`${base}/api/roster/import-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: eid }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!mountedRef.current) return;
      if (!res.ok || data.ok === false) {
        setStatusMsg({ ok: false, text: data.error || 'Failed to import event.' });
      } else {
        setStatusMsg({ ok: true, text: `Imported Zwift event #${eid}.` });
      }
    } catch {
      if (mountedRef.current) setStatusMsg({ ok: false, text: 'Network error importing event.' });
    } finally {
      if (mountedRef.current) setImportingEvent(false);
    }
  };

  const handleBrowseEvents = async () => {
    const base = (apiBase || window.location.origin).replace(/\/$/, '');
    setEventsLoading(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch(`${base}/api/zwift/events`);
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        events?: ZwiftEventInfo[];
        error?: string;
      };
      if (!mountedRef.current) return;
      if (!res.ok || data.success === false) {
        setStatusMsg({ ok: false, text: data.error || 'Unable to load Zwift events.' });
      } else {
        setEventsList(data.events ?? []);
        setStatusMsg({ ok: true, text: `Loaded ${(data.events ?? []).length} upcoming Zwift events.` });
      }
    } catch {
      if (mountedRef.current) setStatusMsg({ ok: false, text: 'Network error fetching events.' });
    } finally {
      if (mountedRef.current) setEventsLoading(false);
    }
  };

  const handleSelectAndImportEvent = async (ev: ZwiftEventInfo) => {
    const base = (apiBase || window.location.origin).replace(/\/$/, '');
    setImportingEvent(true);
    setStatusMsg(null);
    try {
      const curC = config.chaserPen.replace(/^PEN\s+/i, '').trim().toUpperCase();
      const curT = config.targetPen.replace(/^PEN\s+/i, '').trim().toUpperCase();
      await apiFetch(`${base}/api/zwift/select-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: ev.id, chaserPen: curC, targetPen: curT }),
      });
      const impRes = await apiFetch(`${base}/api/roster/import-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: ev.id }),
      });
      const impData = (await impRes.json().catch(() => ({}))) as {
        success?: boolean;
        count?: number;
        error?: string;
      };
      if (!mountedRef.current) return;
      setStatusMsg({
        ok: impRes.ok && impData.success !== false,
        text:
          impRes.ok && impData.success !== false
            ? `Selected "${ev.name}" (${classifyEventFormat(ev)}) · Imported ${impData.count ?? 0} riders.`
            : impData.error || `Selected "${ev.name}" (entrant list unavailable).`,
      });
    } catch {
      if (mountedRef.current) setStatusMsg({ ok: false, text: 'Error selecting event.' });
    } finally {
      if (mountedRef.current) setImportingEvent(false);
    }
  };

  const handleSetPenLeader = async (pen: string, riderId: number | null) => {
    const base = (apiBase || window.location.origin).replace(/\/$/, '');
    try {
      await apiFetch(`${base}/api/chase/pen-leader`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pen, riderId }),
      });
    } catch {
      // ignore transient error
    }
  };

  const handleViewRiderProfile = async (riderId: number) => {
    const base = (apiBase || window.location.origin).replace(/\/$/, '');
    try {
      const res = await apiFetch(`${base}/api/zwift/rider/${riderId}`);
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        profile?: typeof selectedRiderProfile;
      };
      if (mountedRef.current && data.success && data.profile) {
        setSelectedRiderProfile(data.profile);
      }
    } catch {
      // ignore
    }
  };

  return (
    <div
      ref={rootRef}
      data-testid="race-overview-window"
      data-layout={isExpandedLayout ? 'expanded' : 'compact'}
      onMouseDownCapture={(e) => {
        if (e.button === 2) {
          e.preventDefault();
          e.stopPropagation();
          toolbarCtrlRef.current?.handleRightClick(e);
          return;
        }
        toolbarCtrlRef.current?.notifyActivity();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        toolbarCtrlRef.current?.handleRightClick(e);
      }}
      onKeyDownCapture={() => toolbarCtrlRef.current?.notifyActivity()}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}66` : 'transparent',
        color: theme.textColor,
        textShadow,
        boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.35)',
      }}
      className={`${
        standaloneWindow ? 'h-screen w-full' : 'w-[400px] max-w-full rounded-xl shadow-2xl'
      } relative flex flex-col rounded-xl border select-none overflow-hidden`}
    >
      {/* Auto-hiding Top Toolbar (visible on open & right-click, auto-hides after 3s inactivity) */}
      {toolbarVisible && (
        <div
          data-testid="race-overview-toolbar"
          onMouseEnter={() => toolbarCtrlRef.current?.setInteracting(true)}
          onMouseLeave={() => toolbarCtrlRef.current?.setInteracting(tab === 'settings')}
          style={{
            backgroundColor: noBg
              ? 'rgba(18, 19, 24, 0.88)'
              : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 10)),
            borderColor: `${theme.borderColor}40`,
          }}
          className="border-b px-2.5 py-1.5 space-y-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              <Flag className="h-3.5 w-3.5 shrink-0" style={{ color: theme.borderColor }} />
              <span className="text-[11px] font-bold tracking-wider uppercase truncate">
                Overview &amp; Chase
              </span>
              {snapshot && isFeatureRendered(displayConfig, 'sessionTypeBadge') && (
                <span
                  data-testid="session-type-badge"
                  style={{
                    borderColor: `${theme.borderColor}66`,
                    backgroundColor: `${theme.borderColor}24`,
                  }}
                  className="rounded border px-1.5 py-0.5 text-[9.5px] font-semibold shrink-0"
                >
                  {formatSessionTypeLabel(snapshot.sessionType)}
                </span>
              )}
              <RefreshControlBar controller={refreshCtrl} dataType="race_info" />
            </div>

            <div className="flex items-center gap-1 no-drag shrink-0">
              {!isObsMode && (
                <select
                  aria-label="Race Mode"
                  value={prefs?.raceMode ?? 'auto'}
                  onChange={(e) => void handleModeChange(e.target.value as RaceMode)}
                  className="max-w-[115px] rounded border border-white/15 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-100"
                >
                  {RACE_MODE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.value === 'auto' && snapshot
                        ? `Auto (${formatRaceModeLabel(snapshot.suggestedMode)})`
                        : opt.label}
                    </option>
                  ))}
                </select>
              )}
              {standaloneWindow && isElectron && (
                <button
                  type="button"
                  onClick={async () => {
                    const next = !alwaysOnTop;
                    setAlwaysOnTop(next);
                    await window.electronOverlay?.setAlwaysOnTop(next);
                  }}
                  title={alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}
                  className="cursor-pointer rounded border border-white/15 bg-black/30 p-1 text-zinc-200 hover:bg-white/10"
                >
                  {alwaysOnTop ? (
                    <Pin className="h-3 w-3" style={{ color: theme.accentColor }} />
                  ) : (
                    <PinOff className="h-3 w-3 text-zinc-400" />
                  )}
                </button>
              )}
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
                  title="Close"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {/* Navigation Controls inside existing Auto-Hide Toolbar (single Settings button) */}
          <div
            data-testid="race-overview-nav"
            className="flex flex-wrap items-center gap-1 no-drag pt-0.5 border-t border-white/10 text-[10.5px] font-semibold"
          >
            {(
              [
                ['live', 'Overview & Chase', Activity],
                ['compare', 'Compare', Users],
                ['history', 'History', History],
                ...(!isObsMode ? [['settings', 'Settings', Settings]] : []),
              ] as Array<[OverviewTab, string, React.FC<{ className?: string }>]>
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                data-testid={
                  id === 'settings' ? 'race-overview-settings-btn' : `race-overview-nav-${id}`
                }
                onClick={() => setTab(id)}
                style={
                  tab === id
                    ? {
                        borderColor: theme.borderColor,
                        backgroundColor: `${theme.borderColor}24`,
                      }
                    : undefined
                }
                className={`cursor-pointer inline-flex items-center gap-1 rounded border px-2 py-0.5 transition-colors ${
                  tab === id
                    ? 'text-white'
                    : 'border-transparent text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
                }`}
              >
                <Icon className="h-3 w-3 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {statusMsg && (
        <div
          className={`mx-3 mt-2 rounded border px-2.5 py-1 text-[11px] ${
            statusMsg.ok
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
              : 'border-rose-400/40 bg-rose-500/15 text-rose-200'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Body (drag-from-anywhere enabled on non-interactive surfaces; controls remain interactive) */}
      <div
        data-testid="race-overview-body"
        style={{ zoom: fontScale }}
        className="flex-1 overflow-y-auto p-2 space-y-1.5 text-xs"
      >
        {tab === 'live' && (
          <div className="space-y-1.5">
            {displayConfig.sectionOrder.map((sectionId) => {
              const collapsed = Boolean(displayConfig.sectionCollapsed[sectionId]);

              if (sectionId === 'summary') {
                const showEvent =
                  isFeatureRendered(displayConfig, 'eventBanner') &&
                  (Boolean(telemetry.activeEvent) || !displayConfig.autoHideEmptyEventBanner);
                const showWatching = isFeatureRendered(displayConfig, 'watchingSummary');
                const showRoute = isFeatureRendered(displayConfig, 'routeSummary');
                if (!showEvent && !showWatching && !showRoute) return null;

                return (
                  <div
                    key="summary"
                    data-testid="overview-section-summary"
                    className="rounded-lg border border-white/10 bg-[#181a21] overflow-hidden"
                  >
                    <button
                      type="button"
                      data-testid="section-toggle-summary"
                      onClick={() => toggleSectionCollapsed('summary')}
                      className="cursor-pointer flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-zinc-200 hover:bg-white/5"
                    >
                      <span>Summary</span>
                      {collapsed ? (
                        <ChevronDown className="h-3 w-3 text-zinc-400" />
                      ) : (
                        <ChevronUp className="h-3 w-3 text-zinc-400" />
                      )}
                    </button>
                    {!collapsed && (
                      <div className="border-t border-white/10 p-2 space-y-1.5">
                        {showEvent &&
                          (telemetry.activeEvent ? (
                            <div
                              data-testid="active-event-banner"
                              className="rounded border border-[#ff1f8e]/35 bg-black/25 px-2 py-1.5 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <Flag className="h-3 w-3 shrink-0 text-[#ff1f8e]" />
                                  <span className="truncate text-[11px] font-bold text-white">
                                    {telemetry.activeEvent.name}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <span className="rounded border border-[#ff1f8e]/50 bg-[#ff1f8e]/15 px-1 py-0.5 text-[9px] font-bold uppercase text-pink-200">
                                    {formatRaceModeLabel(telemetry.activeEvent.inferredFormat)}
                                  </span>
                                  <span
                                    title={
                                      telemetry.activeEvent.uncertaintyReason ||
                                      telemetry.activeEvent.classificationEvidence
                                    }
                                    className={`rounded border px-1 py-0.5 text-[8.5px] font-bold uppercase ${
                                      telemetry.activeEvent.formatConfidence === 'HIGH'
                                        ? 'border-[#ff1f8e]/50 bg-[#ff1f8e]/15 text-pink-200'
                                        : telemetry.activeEvent.formatConfidence === 'MEDIUM'
                                          ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                                          : 'border-zinc-600 bg-zinc-800 text-zinc-300'
                                    }`}
                                  >
                                    {telemetry.activeEvent.formatConfidence}
                                  </span>
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-zinc-300 font-mono-tabular">
                                <span>
                                  {formatOsloTime(telemetry.activeEvent.scheduledStartIso)
                                    ? `${formatOsloTime(telemetry.activeEvent.scheduledStartIso)} Oslo`
                                    : 'Start —'}
                                  {' · '}
                                  {telemetry.activeEvent.selectedPen
                                    ? `Pen ${telemetry.activeEvent.selectedPen}`
                                    : 'Pen —'}
                                </span>
                                <span>
                                  {telemetry.activeEvent.routeName || 'Route —'}
                                  {telemetry.activeEvent.distanceKm !== null
                                    ? ` · ${telemetry.activeEvent.distanceKm.toFixed(1)} km`
                                    : ''}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div
                              data-testid="active-event-empty"
                              className="rounded border border-white/10 bg-black/25 px-2 py-1 flex items-center justify-between gap-2 text-[10px] text-zinc-400"
                            >
                              <span className="truncate">No Zwift event selected (Manual Chase)</span>
                              {!isObsMode && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTab('settings');
                                    setChaseSetupOpen(true);
                                  }}
                                  className="cursor-pointer shrink-0 text-[10px] font-semibold text-[#ff1f8e] hover:underline"
                                >
                                  Browse
                                </button>
                              )}
                            </div>
                          ))}

                        {(showWatching || showRoute) && (
                          <div
                            className={`grid gap-1.5 ${
                              isExpandedLayout && showWatching && showRoute
                                ? 'grid-cols-2'
                                : 'grid-cols-1'
                            }`}
                          >
                            {showWatching && (
                              <div
                                data-testid="watching-summary-card"
                                className="rounded border border-white/10 bg-black/25 p-2 space-y-1"
                              >
                                <div className="flex items-center justify-between text-[9.5px] uppercase tracking-wider text-zinc-400">
                                  <span>Watching</span>
                                  <span className="font-semibold text-[#f97316]">
                                    {snapshot?.nearbyCount ?? telemetry.nearby.length} nearby
                                  </span>
                                </div>
                                <div className="truncate text-xs font-bold text-white">
                                  {watching.fullName || 'No rider selected'}
                                </div>
                                <div className="flex flex-wrap items-baseline gap-2 text-[11px] font-mono-tabular">
                                  <span className="font-bold text-[#ff1f8e]">{watching.powerW} W</span>
                                  <span className="text-zinc-300">
                                    {watching.wkg !== null ? `${watching.wkg.toFixed(2)} W/kg` : '— W/kg'}
                                  </span>
                                  <span className="text-zinc-300">{watching.heartrate || '—'} bpm</span>
                                  <span className="text-zinc-400">{formatSpeedKmh(watching.speedKmh, isImp, 1)}</span>
                                </div>
                                <div className="grid grid-cols-3 gap-1 pt-1 border-t border-white/10 text-[10px] font-mono-tabular">
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Dist</div>
                                    <div className="font-bold text-white">{fmtDist(telemetry.watching.state.distanceKm)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">
                                      {rt.climbingM > 0 ? 'Climb' : 'Alt'}
                                    </div>
                                    <div className="font-bold text-white">{fmtElev(displayedClimbingM)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Time</div>
                                    <div className="font-bold text-white">{fmtHms(telemetry.watching.state.elapsedSec)}</div>
                                  </div>
                                </div>
                              </div>
                            )}

                            {showRoute && (
                              <div
                                data-testid="route-summary-card"
                                className="rounded border border-white/10 bg-black/25 p-2 space-y-1"
                              >
                                <div className="flex items-center justify-between text-[9.5px] uppercase tracking-wider text-zinc-400">
                                  <span>{rt.worldName || 'Watopia'}</span>
                                  <span className="font-bold text-[#f97316]">
                                    {Math.min(100, Math.max(0, rt.progressPct)).toFixed(1)}%
                                  </span>
                                </div>
                                <div className="truncate text-xs font-semibold text-white">
                                  {rt.routeName || rt.worldName || 'Free Ride'}
                                </div>
                                <div className="h-1.5 w-full rounded-full bg-white/15 overflow-hidden">
                                  <div
                                    style={{
                                      width: `${Math.min(100, Math.max(2, rt.progressPct))}%`,
                                      background: 'linear-gradient(90deg, #ff1f8e, #f97316)',
                                    }}
                                    className="h-full transition-all duration-500"
                                  />
                                </div>
                                <div className="grid grid-cols-3 gap-1 pt-0.5 text-[10px] font-mono-tabular">
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Total</div>
                                    <div className="font-bold text-white">{fmtDist(rt.totalKm)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Elev</div>
                                    <div className="font-bold text-white">{fmtElev(displayedRouteElevationM)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Finish</div>
                                    <div className="font-bold text-[#f97316]">
                                      {rt.expectedFinishSec ? fmtHms(rt.expectedFinishSec) : '—'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Ridden</div>
                                    <div className="font-bold text-white">{fmtDist(rt.riddenKm)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Left</div>
                                    <div className="font-bold text-white">{fmtDist(rt.remainingKm)}</div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Grade</div>
                                    <div className="font-bold text-white">
                                      {rt.gradePct >= 0 ? `+${Math.round(rt.gradePct)}%` : `${Math.round(rt.gradePct)}%`}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              }

              if (sectionId === 'chase') {
                if (formatResolution.viewMode !== 'chase') return null;
                const showGap = isFeatureRendered(displayConfig, 'chaseGap');
                const showTimer = isFeatureRendered(displayConfig, 'chaseTimer');
                const showDist = isFeatureRendered(displayConfig, 'distanceGap');
                const showTarget = isFeatureRendered(displayConfig, 'catchTarget');
                const showPower = isFeatureRendered(displayConfig, 'catchPowerTarget');
                const showLeaders =
                  isFeatureRendered(displayConfig, 'penLeaders') &&
                  (telemetry.penLeaders?.length ?? 0) > 0;
                const showTimingHeader = isFeatureRendered(displayConfig, 'chaseTimingSection');

                if (
                  !showGap &&
                  !showTimer &&
                  !showDist &&
                  !showTarget &&
                  !showPower &&
                  !showLeaders
                ) {
                  return null;
                }

                return (
                  <div
                    key="chase"
                    data-testid="race-overview-chase-timing"
                    className="rounded-lg border border-white/10 bg-[#181a21] overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5">
                      <button
                        type="button"
                        data-testid="section-toggle-chase"
                        onClick={() => toggleSectionCollapsed('chase')}
                        className="cursor-pointer flex items-center gap-1.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-white hover:text-pink-200"
                      >
                        {collapsed ? (
                          <ChevronDown className="h-3 w-3 text-zinc-400" />
                        ) : (
                          <ChevronUp className="h-3 w-3 text-zinc-400" />
                        )}
                        <span>Chase Timing</span>
                      </button>
                      {showTimingHeader && (
                        <div className="flex items-center gap-1">
                          {!isObsMode && onSendAction && (
                            <button
                              type="button"
                              data-testid="chase-pause-btn"
                              onClick={() => void onSendAction('togglePause')}
                              className="cursor-pointer inline-flex items-center gap-1 rounded border border-white/15 bg-black/30 px-1.5 py-0.5 text-[9.5px] font-semibold text-zinc-200 hover:bg-white/10"
                            >
                              {config.paused ? (
                                <>
                                  <Play className="h-2.5 w-2.5 text-emerald-400" /> Resume
                                </>
                              ) : (
                                <>
                                  <Pause className="h-2.5 w-2.5 text-amber-400" /> Pause
                                </>
                              )}
                            </button>
                          )}
                          {onOpenChasePopout && (
                            <button
                              type="button"
                              data-testid="open-chase-popout-btn"
                              onClick={onOpenChasePopout}
                              className="cursor-pointer inline-flex items-center gap-1 rounded border border-[#ff1f8e]/60 bg-[#ff1f8e]/20 px-1.5 py-0.5 text-[9.5px] font-bold text-pink-200 hover:bg-[#ff1f8e]/30"
                              title="Open Floating Chase Gap & Timer Pop-out"
                            >
                              <ExternalLink className="h-2.5 w-2.5" /> Pop-out
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {!collapsed && (
                      <div className="border-t border-white/10 p-2 space-y-1.5">
                        {(showGap || showTimer || showDist || showTarget || showPower) && (
                          <div
                            className={`grid gap-1.5 font-mono-tabular ${
                              isExpandedLayout ? 'grid-cols-4' : 'grid-cols-2'
                            }`}
                          >
                            {showGap && (
                              <div
                                data-testid="metric-chase-gap"
                                className="rounded border border-white/10 bg-black/25 px-2 py-1"
                              >
                                <div className="text-[9px] uppercase text-zinc-400">Chase Gap</div>
                                <div
                                  className={`text-sm font-black ${
                                    chaseView.isCaught ? 'text-emerald-400' : 'text-[#f97316]'
                                  }`}
                                >
                                  {chaseView.gapDisplay}
                                </div>
                                <div className="text-[9px] text-zinc-400">
                                  Net:{' '}
                                  <span
                                    className={
                                      chaseView.netDeltaSec < 0
                                        ? 'text-emerald-400'
                                        : chaseView.netDeltaSec > 0
                                          ? 'text-pink-400'
                                          : 'text-sky-400'
                                    }
                                  >
                                    {chaseView.netTimeDisplay}
                                  </span>
                                </div>
                              </div>
                            )}

                            {showTimer && (
                              <div
                                data-testid="metric-chase-timer"
                                className="rounded border border-white/10 bg-black/25 px-2 py-1"
                              >
                                <div className="text-[9px] uppercase text-zinc-400">
                                  {chaseView.chaseTimerTitle}
                                </div>
                                <div className="text-sm font-black text-white">
                                  {chaseView.chaseTimerDisplay}
                                </div>
                                <div className="text-[9px] text-zinc-400">
                                  Race: {chaseView.raceTimerDisplay}
                                </div>
                              </div>
                            )}

                            {showDist && (
                              <div
                                data-testid="metric-distance-gap"
                                className="rounded border border-white/10 bg-black/25 px-2 py-1"
                              >
                                <div className="text-[9px] uppercase text-zinc-400">Distance Gap</div>
                                <div className="text-sm font-black text-white">
                                  {derived.gapDistanceM !== null
                                    ? formatDistanceGap(derived.gapDistanceM, isImp)
                                    : config.courseKm > 0
                                      ? formatDistanceKm(config.courseKm, isImp, 1)
                                      : isImp ? '-- ft' : '-- m'}
                                </div>
                                <div className="text-[9px] text-zinc-400 truncate">
                                  {config.courseKmLocked ? 'LOCKED' : 'AUTO'} ·{' '}
                                  {derived.liveGapSource.toUpperCase()}
                                </div>
                              </div>
                            )}

                            {(showPower || showTarget) && (
                              <div
                                data-testid="metric-catch-power-target"
                                className="rounded border border-white/10 bg-black/25 px-2 py-1"
                              >
                                <div className="text-[9px] uppercase text-zinc-400">
                                  {showTarget ? chaseView.powerTarget.catchLabel : 'Catch Power'}
                                </div>
                                {showPower ? (
                                  <>
                                    <div className="text-sm font-black text-[#ff1f8e]">
                                      {chaseView.powerTarget.watts}W
                                      {chaseView.powerTarget.wkg ? (
                                        <span className="ml-1 text-[10px] font-semibold text-zinc-300">
                                          ({chaseView.powerTarget.wkg})
                                        </span>
                                      ) : null}
                                    </div>
                                    <div
                                      className={`text-[9px] font-bold ${
                                        chaseView.powerTarget.onPace
                                          ? 'text-emerald-400'
                                          : 'text-amber-300'
                                      }`}
                                    >
                                      {chaseView.powerTarget.adviceLabel}
                                    </div>
                                  </>
                                ) : (
                                  <div className="text-xs font-bold text-white">
                                    {(config.catchMarginKm ?? 1) <= 0
                                      ? 'Finish'
                                      : `-${config.catchMarginKm ?? 1} km`}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {showLeaders && (
                          <div
                            data-testid="race-overview-pen-leaders"
                            className={`grid gap-1.5 ${
                              isExpandedLayout ? 'grid-cols-2' : 'grid-cols-1'
                            }`}
                          >
                            {(telemetry.penLeaders ?? []).map((pl) => {
                              const penRiders = roster.filter(
                                (r) => r.pen.replace(/^PEN\s+/i, '').trim().toUpperCase() === pl.pen
                              );
                              return (
                                <div
                                  key={pl.pen}
                                  className="rounded border border-white/10 bg-black/25 p-2 space-y-1"
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="text-[9.5px] font-bold uppercase tracking-wider text-white">
                                      Pen {pl.pen} Leader
                                      {pl.role !== 'other' ? ` (${pl.role.toUpperCase()})` : ''}
                                    </span>
                                    <span
                                      className={`rounded border px-1 py-0.5 text-[8.5px] font-bold uppercase ${
                                        pl.selectionMode === 'manual'
                                          ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                                          : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                                      }`}
                                    >
                                      {pl.selectionMode}
                                    </span>
                                  </div>
                                  <div className="truncate text-xs font-bold text-[#ff1f8e]">
                                    {pl.riderName}
                                  </div>
                                  <div className="flex items-center justify-between text-[10px] font-mono-tabular text-zinc-300">
                                    <span>
                                      {pl.powerW !== null ? `${pl.powerW}W` : '— W'}
                                      {pl.wkg !== null ? ` · ${pl.wkg.toFixed(2)} W/kg` : ''}
                                    </span>
                                    <span>
                                      {pl.speedKmh !== null ? formatSpeedKmh(pl.speedKmh, isImp, 1) : isImp ? '— mph' : '— km/h'}
                                    </span>
                                  </div>
                                  {!isObsMode && penRiders.length > 0 && (
                                    <div className="flex items-center gap-1 pt-0.5">
                                      <select
                                        aria-label={`Pen ${pl.pen} Leader`}
                                        value={
                                          pl.selectionMode === 'manual' && pl.riderId
                                            ? String(pl.riderId)
                                            : 'auto'
                                        }
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          void handleSetPenLeader(
                                            pl.pen,
                                            val === 'auto' ? null : Number(val)
                                          );
                                        }}
                                        className="min-w-0 flex-1 rounded border border-white/15 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-200"
                                      >
                                        <option value="auto">Auto (Leading Rider)</option>
                                        {penRiders.map((r) => (
                                          <option key={r.id} value={String(r.id)}>
                                            {r.name}
                                          </option>
                                        ))}
                                      </select>
                                      {pl.selectionMode === 'manual' && (
                                        <button
                                          type="button"
                                          onClick={() => void handleSetPenLeader(pl.pen, null)}
                                          className="cursor-pointer rounded border border-white/15 px-1.5 py-0.5 text-[9.5px] text-zinc-300 hover:bg-white/10"
                                        >
                                          Auto
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              }

              if (sectionId === 'catch_intel') {
                if (formatResolution.viewMode !== 'chase') return null;
                const showMeasured = isFeatureRendered(displayConfig, 'measuredGap');
                const showRate = isFeatureRendered(displayConfig, 'closingRate');
                const showPred = isFeatureRendered(displayConfig, 'catchPrediction');
                const showConf = isFeatureRendered(displayConfig, 'catchConfidence');

                if (!showMeasured && !showRate && !showPred && !showConf) return null;

                return (
                  <div
                    key="catch_intel"
                    data-testid="overview-section-catch-intel"
                    className="rounded-lg border border-white/10 bg-[#181a21] overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                      <button
                        type="button"
                        data-testid="section-toggle-catch_intel"
                        onClick={() => toggleSectionCollapsed('catch_intel')}
                        className="cursor-pointer flex items-center gap-1.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-white hover:text-pink-200"
                      >
                        {collapsed ? (
                          <ChevronDown className="h-3 w-3 text-zinc-400" />
                        ) : (
                          <ChevronUp className="h-3 w-3 text-zinc-400" />
                        )}
                        <span>Catch Intelligence</span>
                      </button>
                      {showConf && snapshot && (
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold ${confidenceBadgeClasses(
                            snapshot.chase.confidence
                          )}`}
                          title={snapshot.chase.confidenceReason}
                        >
                          {snapshot.chase.confidence} CONF
                        </span>
                      )}
                    </div>

                    {!collapsed && (
                      <div
                        className={`border-t border-white/10 p-2 grid gap-1.5 ${
                          isExpandedLayout && (showMeasured || showRate) && showPred
                            ? 'grid-cols-2'
                            : 'grid-cols-1'
                        }`}
                      >
                        {(showMeasured || showRate) && (
                          <div className="rounded border border-white/10 bg-black/25 p-1.5">
                            {showMeasured && (
                              <>
                                <div className="text-[9.5px] uppercase text-zinc-400">Measured Gap</div>
                                <div className="mt-0.5 flex items-baseline gap-2">
                                  <span className="text-sm font-bold text-white font-mono-tabular">
                                    {snapshot?.chase.measuredGapSec !== null &&
                                    snapshot?.chase.measuredGapSec !== undefined
                                      ? `${snapshot.chase.measuredGapSec.toFixed(1)}s`
                                      : '—'}
                                  </span>
                                  <span className="text-[10.5px] font-semibold text-[#f97316]">
                                    {snapshot?.chase.gapStatus ?? telemetry.derived.gapStatus}
                                  </span>
                                </div>
                              </>
                            )}
                            {showRate && (
                              <div className="text-[10px] text-zinc-400">
                                Rate:{' '}
                                {snapshot?.chase.closingSecPerKm !== null &&
                                snapshot?.chase.closingSecPerKm !== undefined
                                  ? formatClosingRateSecPerKm(snapshot.chase.closingSecPerKm, isImp, 1)
                                  : '—'}
                              </div>
                            )}
                          </div>
                        )}

                        {showPred && (
                          <div className="rounded border border-white/10 bg-black/25 p-1.5">
                            <div className="text-[9.5px] uppercase text-zinc-400">
                              Catch Prediction (Calculated)
                            </div>
                            {snapshot?.chase.confidence === 'INSUFFICIENT' ||
                            !snapshot?.chase.predictionsEnabled ? (
                              <div className="mt-0.5 text-[10.5px] text-zinc-400">
                                {snapshot?.chase.confidenceReason || 'Insufficient data for prediction'}
                              </div>
                            ) : (
                              <>
                                <div className="mt-0.5 text-xs font-bold text-[#ff1f8e]">
                                  {snapshot?.chase.catchPredicted &&
                                  snapshot.chase.timeToCatchSec !== null
                                    ? `Catch ~${formatDuration(snapshot.chase.timeToCatchSec)} (${formatDistanceKm(snapshot.chase.distanceToCatchKm ?? 0, isImp, 1)})`
                                    : 'No catch before finish'}
                                </div>
                                <div className="text-[10px] text-zinc-400">
                                  Line gap:{' '}
                                  {snapshot?.chase.atTheLineGapSec !== null &&
                                  snapshot?.chase.atTheLineGapSec !== undefined
                                    ? `${snapshot.chase.atTheLineGapSec.toFixed(1)}s`
                                    : '—'}
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              }

              if (sectionId === 'groups') {
                if (formatResolution.viewMode !== 'chase') return null;
                const showAhead = isFeatureRendered(displayConfig, 'groupsAhead');
                const showBehind = isFeatureRendered(displayConfig, 'groupsBehind');
                const showYourPack = isFeatureRendered(displayConfig, 'yourPack');
                const showBridging = isFeatureRendered(displayConfig, 'bridgingRiders');
                const showDropping = isFeatureRendered(displayConfig, 'droppingRiders');
                const showLadderAny = showAhead || showBehind || showYourPack;

                if (!showLadderAny && !showBridging && !showDropping) return null;

                const ladderRows = (snapshot?.chase.groupLadder ?? []).filter((g) => {
                  if (g.isWatchingGroup) return showYourPack;
                  if (g.gapSec < 0) return showAhead;
                  return showBehind;
                });

                return (
                  <div
                    key="groups"
                    data-testid="overview-section-groups"
                    className="rounded-lg border border-white/10 bg-[#181a21] overflow-hidden"
                  >
                    <button
                      type="button"
                      data-testid="section-toggle-groups"
                      onClick={() => toggleSectionCollapsed('groups')}
                      className="cursor-pointer flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-white hover:bg-white/5"
                    >
                      <span>Group Intelligence</span>
                      {collapsed ? (
                        <ChevronDown className="h-3 w-3 text-zinc-400" />
                      ) : (
                        <ChevronUp className="h-3 w-3 text-zinc-400" />
                      )}
                    </button>

                    {!collapsed && (
                      <div className="border-t border-white/10 p-2 space-y-1.5">
                        {showLadderAny && (
                          <div>
                            <div className="mb-1 text-[9.5px] uppercase tracking-wider text-zinc-400">
                              Group Ladder
                            </div>
                            {!ladderRows.length ? (
                              <div className="text-[10.5px] text-zinc-500">
                                No active group splits detected.
                              </div>
                            ) : (
                              <div className="space-y-1">
                                {ladderRows.map((g) => (
                                  <div
                                    key={g.id}
                                    className={`flex items-center justify-between gap-2 rounded border px-2 py-1 text-[10.5px] ${
                                      g.isWatchingGroup
                                        ? 'border-[#ff1f8e]/60 bg-[#ff1f8e]/15 text-white'
                                        : 'border-white/10 bg-black/20 text-zinc-300'
                                    }`}
                                  >
                                    <span className="font-semibold truncate">
                                      {g.label} ({g.riders})
                                    </span>
                                    <div className="flex items-center gap-2 shrink-0 font-mono-tabular">
                                      <span>{formatSpeedKmh(g.speedKmh, isImp, 1)}</span>
                                      <span>
                                        {g.avgWkg !== null ? `${g.avgWkg.toFixed(2)} W/kg` : '—'}
                                      </span>
                                      <span className="text-[#f97316]">
                                        {g.gapSec > 0 ? `+${g.gapSec.toFixed(1)}s` : `${g.gapSec.toFixed(1)}s`}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {(showBridging || showDropping) &&
                          (snapshot?.chase.bridgingRiders.length ||
                            snapshot?.chase.droppedRiders.length) ? (
                            <div
                              className={`grid gap-1.5 pt-0.5 text-[10.5px] ${
                                isExpandedLayout && showBridging && showDropping
                                  ? 'grid-cols-2'
                                  : 'grid-cols-1'
                              }`}
                            >
                              {showBridging && (
                                <div>
                                  <span className="text-[9.5px] uppercase text-emerald-300">
                                    Bridging:{' '}
                                  </span>
                                  {snapshot?.chase.bridgingRiders.length
                                    ? snapshot.chase.bridgingRiders
                                        .map((r) => `${r.fullName} (${r.deltaSec}s)`)
                                        .join(', ')
                                    : 'None'}
                                </div>
                              )}
                              {showDropping && (
                                <div>
                                  <span className="text-[9.5px] uppercase text-rose-300">
                                    Dropping:{' '}
                                  </span>
                                  {snapshot?.chase.droppedRiders.length
                                    ? snapshot.chase.droppedRiders
                                        .map((r) => `${r.fullName} (${r.deltaSec > 0 ? `+${r.deltaSec}` : r.deltaSec}s)`)
                                        .join(', ')
                                    : 'None'}
                                </div>
                              )}
                            </div>
                          ) : null}
                      </div>
                    )}
                  </div>
                );
              }

              if (sectionId === 'competitors') {
                const showStrongest = isFeatureRendered(displayConfig, 'strongestCompetitor');
                if (!showStrongest) return null;

                const topRival = competitorIntel.strongest;
                const isHighlighted = Boolean(topRival && competitorHighlightId === topRival.athleteId);
                const threatBadgeCls =
                  topRival?.threatLevel === 'HIGH'
                    ? 'border-[#ff1f8e]/60 bg-[#ff1f8e]/20 text-[#ff1f8e]'
                    : topRival?.threatLevel === 'MODERATE'
                      ? 'border-[#f97316]/60 bg-[#f97316]/20 text-[#f97316]'
                      : 'border-white/15 bg-white/5 text-zinc-300';
                const confLabel =
                  competitorIntel.confidence === 'HIGH'
                    ? 'HIGH CONF'
                    : competitorIntel.confidence === 'MEDIUM'
                      ? 'MED CONF'
                      : competitorIntel.confidence === 'LOW'
                        ? 'LOW CONF'
                        : 'UNAVAILABLE';

                return (
                  <div
                    key="competitors"
                    data-testid="overview-section-competitors"
                    className={`rounded-lg border ${
                      isHighlighted ? 'border-[#ff1f8e]/70' : 'border-white/10'
                    } bg-[#181a21] overflow-hidden transition-colors`}
                  >
                    <button
                      type="button"
                      data-testid="section-toggle-competitors"
                      onClick={() => toggleSectionCollapsed('competitors')}
                      className="cursor-pointer flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-white hover:bg-white/5"
                    >
                      <span className="flex items-center gap-1.5">
                        <span>Competitors</span>
                        {topRival && (
                          <span className={`rounded border px-1.5 py-0.5 text-[8.5px] font-bold ${threatBadgeCls}`}>
                            {topRival.threatLevel}
                          </span>
                        )}
                        {isHighlighted && (
                          <span className="rounded border border-[#f97316]/60 bg-[#f97316]/20 px-1.5 py-0.5 text-[8.5px] font-bold text-[#f97316]">
                            NEW THREAT
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span className="text-[8.5px] font-semibold text-zinc-400">{confLabel}</span>
                        {collapsed ? (
                          <ChevronDown className="h-3 w-3 text-zinc-400" />
                        ) : (
                          <ChevronUp className="h-3 w-3 text-zinc-400" />
                        )}
                      </span>
                    </button>
                    {!collapsed && (
                      <div className="border-t border-white/10 p-2">
                        <div
                          className={`rounded border ${
                            isHighlighted ? 'border-[#ff1f8e]/60 bg-[#ff1f8e]/10' : 'border-white/10 bg-black/25'
                          } px-2 py-1.5 text-[10.5px]`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[9px] uppercase text-zinc-400 flex items-center gap-1.5">
                                <span>Strongest Competitor</span>
                                {topRival && (
                                  <span className="text-zinc-300 font-semibold">· {topRival.positionLabel}</span>
                                )}
                              </div>
                              <div className="truncate font-bold text-white">
                                {topRival ? topRival.fullName : competitorIntel.statusMessage}
                              </div>
                            </div>
                            {topRival && (
                              <div className="shrink-0 text-right font-mono-tabular">
                                <div className="font-bold text-[#ff1f8e]">
                                  {topRival.wkg !== null
                                    ? `${topRival.wkg.toFixed(1)} W/kg (${Math.round(topRival.powerW)}W)`
                                    : topRival.powerW > 0
                                      ? `${Math.round(topRival.powerW)}W`
                                      : '—'}
                                </div>
                                <div className="text-[9.5px] text-[#f97316]">
                                  {formatSpeedKmh(topRival.speedKmh, globalHudPrefs.units)}
                                  {Math.abs(topRival.relativeSpeedKmh) >= 0.8
                                    ? ` (${topRival.relativeSpeedKmh > 0 ? '+' : ''}${topRival.relativeSpeedKmh.toFixed(1)})`
                                    : ''}
                                </div>
                              </div>
                            )}
                          </div>
                          {topRival && (
                            <div className="mt-1 flex items-center justify-between gap-2 border-t border-white/10 pt-1 text-[9.5px] text-zinc-300">
                              <span className="truncate">{topRival.reason}</span>
                              <span className="shrink-0 text-[8.5px] text-zinc-400">
                                {telemetry.watching.isSpectating
                                  ? 'Spectating'
                                  : topRival.historicalSource === 'zwiftpower'
                                    ? `ZP${topRival.zpCategory ? ` · ${topRival.zpCategory}` : ''}`
                                    : topRival.historicalSource === 'zwift_metrics'
                                      ? `Zwift${topRival.zpCategory ? ` · ${topRival.zpCategory}` : ''}${topRival.racingScore ? ` · ZRS ${topRival.racingScore}` : ''}`
                                      : 'Live only'}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              }

              if (sectionId === 'format_events') {
                const showFormatCard =
                  formatResolution.viewMode !== 'chase' &&
                  (formatResolution.viewMode === 'ttt'
                    ? isFeatureRendered(displayConfig, 'tttTacticalInfo')
                    : isFeatureRendered(displayConfig, 'formatSpecificIntel'));
                const showSprint = isFeatureRendered(displayConfig, 'sprintInfo');
                const showKom = isFeatureRendered(displayConfig, 'komInfo');
                const showGhost = isFeatureRendered(displayConfig, 'liveGhostInfo');
                const showPb = isFeatureRendered(displayConfig, 'segmentPbCelebration');
                const showRoster = isFeatureRendered(displayConfig, 'eventRoster');

                const selectedSeg =
                  showSprint && showKom
                    ? nearestSegment
                    : showSprint
                      ? rt.nextSprint
                      : showKom
                        ? rt.nextClimb
                        : null;

                const hasFormatCard = showFormatCard;
                const hasNextSegmentCard = showSprint || showKom;
                const hasLiveGhostCard = showGhost && activeGhostDisplay !== null;
                const hasPbCard = showPb && completedSegmentVm !== null;
                const hasRosterCard = showRoster && roster.length > 0;

                if (
                  !shouldRenderFormatEventsSection({
                    hasFormatCard,
                    hasNextSegmentCard,
                    hasLiveGhostCard,
                    hasPbCard,
                    hasRosterCard,
                  })
                ) {
                  return null;
                }

                return (
                  <div
                    key="format_events"
                    data-testid="overview-section-format-events"
                    className="rounded-lg border border-white/10 bg-[#181a21] overflow-hidden"
                  >
                    <button
                      type="button"
                      data-testid="section-toggle-format_events"
                      onClick={() => toggleSectionCollapsed('format_events')}
                      className="cursor-pointer flex w-full items-center justify-between px-2.5 py-1.5 text-left text-[10.5px] font-bold uppercase tracking-wider text-white hover:bg-white/5"
                    >
                      <span>Format, Segments &amp; Roster</span>
                      {collapsed ? (
                        <ChevronDown className="h-3 w-3 text-zinc-400" />
                      ) : (
                        <ChevronUp className="h-3 w-3 text-zinc-400" />
                      )}
                    </button>
                    {!collapsed && (
                      <div className="border-t border-white/10 p-2 space-y-1.5">
                        {showFormatCard && (
                          <FormatAwareCard resolution={formatResolution} telemetry={telemetry} />
                        )}

                        {(showSprint || showKom) && (
                          <div
                            data-testid="next-segment-card"
                            className="rounded border border-white/10 bg-black/25 p-2 space-y-1 text-[10.5px] font-mono-tabular"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 font-sans text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                                {selectedSeg?.type === 'climb' ? (
                                  <Mountain className="h-3 w-3 text-[#f97316]" />
                                ) : (
                                  <Flag className="h-3 w-3 text-[#ff1f8e]" />
                                )}
                                Next {selectedSeg?.type === 'climb' ? 'Climb' : selectedSeg ? 'Sprint' : 'Segment'}
                              </span>
                              <span className="text-[10px] text-zinc-400">
                                Grade {rt.gradePct >= 0 ? `+${Math.round(rt.gradePct)}%` : `${Math.round(rt.gradePct)}%`}
                              </span>
                            </div>
                            {selectedSeg ? (
                              <>
                                <div className="font-sans text-xs font-bold text-[#f97316] truncate">
                                  {selectedSeg.name}
                                </div>
                                <div className="grid grid-cols-3 gap-1 text-[10px]">
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Length</div>
                                    <div className="font-bold text-white">
                                      {typeof selectedSeg.lengthM === 'number' && selectedSeg.lengthM > 0
                                        ? formatMeters(selectedSeg.lengthM, isImp, { kmDecimals: 2 })
                                        : '—'}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">
                                      {selectedSeg.inSegment ? 'Remaining' : 'To Start'}
                                    </div>
                                    <div className="font-bold text-[#f97316]">
                                      {selectedSeg.inSegment
                                        ? formatMeters(selectedSeg.distanceRemainingM ?? 0, isImp, { kmDecimals: 2 })
                                        : formatMeters(selectedSeg.distanceToStartM, isImp, { kmDecimals: 2 })}
                                    </div>
                                  </div>
                                  <div>
                                    <div className="text-[8.5px] uppercase text-zinc-400">Countdown</div>
                                    <div className="font-bold text-[#ff1f8e]">
                                      {selectedSeg.countdownSec !== null && selectedSeg.countdownSec > 0
                                        ? selectedSeg.countdownSec >= 60
                                          ? `${Math.floor(selectedSeg.countdownSec / 60)}m ${String(selectedSeg.countdownSec % 60).padStart(2, '0')}s`
                                          : `${selectedSeg.countdownSec}s`
                                        : selectedSeg.inSegment
                                          ? 'NOW'
                                          : '—'}
                                    </div>
                                  </div>
                                </div>
                              </>
                            ) : (
                              <div className="text-zinc-400 text-[10px]">
                                {rt.worldName || 'Watopia'} · No upcoming segment detected
                              </div>
                            )}
                          </div>
                        )}

                        {showGhost && activeGhostDisplay?.kind === 'ready' && (
                          <div
                            data-testid="live-ghost-card"
                            className="rounded border border-[#ff1f8e]/45 bg-black/30 p-2 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-black uppercase tracking-wider text-pink-200 truncate">
                                Live Ghost · {activeGhostDisplay.vm.segmentName}
                              </span>
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase shrink-0 ${
                                  activeGhostDisplay.vm.isLinearFallback
                                    ? 'border-[#f97316]/45 bg-[#f97316]/15 text-orange-200'
                                    : 'border-[#ff1f8e]/45 bg-[#ff1f8e]/15 text-pink-200'
                                }`}
                              >
                                {activeGhostDisplay.vm.isLinearFallback ? '~Linear Est' : 'Curve'}
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-mono-tabular text-sm font-black text-[#f97316]">
                                {activeGhostDisplay.vm.deltaLabel}
                              </span>
                              <span className="text-[10px] font-bold uppercase text-zinc-200">
                                {activeGhostDisplay.vm.statusLabel} · {activeGhostDisplay.vm.progressPctLabel}
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-1 text-[10px] font-mono-tabular">
                              <div>
                                <div className="text-[8.5px] uppercase text-zinc-400">Elapsed</div>
                                <div className="font-bold text-white">{activeGhostDisplay.vm.elapsedLabel}</div>
                              </div>
                              <div>
                                <div className="text-[8.5px] uppercase text-zinc-400">PB @ Prog</div>
                                <div className="font-bold text-white">{activeGhostDisplay.vm.pbAtProgressLabel}</div>
                              </div>
                              <div>
                                <div className="text-[8.5px] uppercase text-zinc-400">Est Finish</div>
                                <div className="font-bold text-white">{activeGhostDisplay.vm.estFinishLabel}</div>
                              </div>
                            </div>
                          </div>
                        )}
                        {showGhost && activeGhostDisplay?.kind === 'loading' && (
                          <div
                            data-testid="live-ghost-loading"
                            className="rounded border border-white/15 bg-black/25 px-2 py-1 flex items-center justify-between text-[10px] text-zinc-300"
                          >
                            <span className="font-bold uppercase text-pink-200 truncate">
                              Live Ghost · {activeGhostDisplay.segmentName}
                            </span>
                            <span>Loading PB…</span>
                          </div>
                        )}
                        {showGhost && activeGhostDisplay?.kind === 'no_pb' && (
                          <div
                            data-testid="live-ghost-no-pb"
                            className="rounded border border-white/15 bg-black/25 px-2 py-1 flex items-center justify-between text-[10px] text-zinc-400"
                          >
                            <span className="font-bold uppercase text-pink-200/80 truncate">
                              Live Ghost · {activeGhostDisplay.segmentName}
                            </span>
                            <span>No PB available</span>
                          </div>
                        )}

                        {showPb && completedSegmentVm && (
                          <div
                            data-testid="completed-segment-pb-card"
                            className={`rounded border p-2 space-y-0.5 ${
                              completedSegmentVm.isNewPb
                                ? 'border-[#ff1f8e]/70 bg-gradient-to-r from-[#ff1f8e]/20 to-[#f97316]/20'
                                : 'border-white/15 bg-black/25'
                            } ${
                              completedSegmentVm.isNewPb &&
                              celebratingAttemptId === completedSegmentVm.attemptId
                                ? 'animate-pulse ring-1 ring-[#f97316]/75'
                                : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-200 truncate">
                                {completedSegmentVm.segmentName}
                              </span>
                              {completedSegmentVm.isNewPb && (
                                <span className="rounded bg-gradient-to-r from-[#ff1f8e] to-[#f97316] px-1.5 py-0.5 text-[9px] font-black uppercase text-white shrink-0">
                                  NEW PB!
                                </span>
                              )}
                            </div>
                            <div className="flex items-baseline justify-between gap-2 font-mono-tabular">
                              <span className="text-xs font-black text-white">
                                {completedSegmentVm.elapsedLabel}
                              </span>
                              {completedSegmentVm.prevPbLabel && completedSegmentVm.deltaLabel && (
                                <span className="text-[10px] text-zinc-300">
                                  Prev {completedSegmentVm.prevPbLabel} ({completedSegmentVm.deltaLabel})
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                        {showRoster && (
                          <div className="rounded border border-white/10 bg-black/25 px-2 py-1 text-[10.5px] flex items-center justify-between">
                            <span className="text-zinc-400">Event Roster</span>
                            <span className="font-semibold text-white">
                              {roster.length} riders
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              }

              return null;
            })}
          </div>
        )}

        {tab === 'compare' && (
          <div className="space-y-2.5">
            {/* VS Head-to-Head Card (Consolidated from VS Matchup Pill) */}
            <div
              data-testid="race-overview-vs-card"
              className="rounded-lg border border-white/10 bg-[#181a21] p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-white">
                  Head-to-Head Matchup
                </span>
                {!isObsMode && onUpdateMatchup && (
                  <button
                    type="button"
                    data-testid="vs-swap-btn"
                    onClick={() => void onUpdateMatchup({ swap: true })}
                    className="cursor-pointer inline-flex items-center gap-1 rounded border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-500/25"
                  >
                    <ArrowLeftRight className="h-3 w-3" /> Swap
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] uppercase text-pink-300 font-bold truncate">
                    Target: {targetLabel}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-zinc-300">
                    {formatSpeedKmh(derived.targetSpeedKmh, isImp, 1)}
                  </div>
                </div>

                <div className="text-center font-mono-tabular shrink-0">
                  <div
                    className={`text-sm font-black ${
                      chaseView.isCaught ? 'text-emerald-400' : 'text-white'
                    }`}
                  >
                    {formatMinSecSigned(config.gapSec)}
                  </div>
                  <div className="text-[9px] uppercase text-zinc-400">
                    {derived.gapStatus} ·{' '}
                    {derived.timeToCatchSec !== null
                      ? `ETA ${formatMinSec(derived.timeToCatchSec)}`
                      : `${formatDistanceKm(config.courseKm, isImp, 1)} left`}
                  </div>
                </div>

                <div className="min-w-0 flex-1 text-right">
                  <div className="text-[10px] uppercase text-amber-300 font-bold truncate">
                    Chaser: {chaserLabel}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-zinc-300">
                    {formatSpeedKmh(config.speedKmh, isImp, 1)} · {Math.round(config.powerW)}W
                  </div>
                </div>
              </div>

              <div className="h-2 w-full rounded-full bg-zinc-800/80 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${vsProgress}%`,
                    background: chaseView.isCaught
                      ? '#34d399'
                      : `linear-gradient(90deg, ${theme.accentColor} 0%, ${theme.borderColor} 100%)`,
                  }}
                />
              </div>
            </div>

            {!isObsMode && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={riderIdInput}
                  onChange={(e) => setRiderIdInput(e.target.value)}
                  placeholder="Pin Zwift Rider ID (e.g. 1527819)"
                  className="flex-1 rounded border border-white/15 bg-zinc-900 px-2.5 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleAddWatchRider()}
                  className="rounded bg-[#ff1f8e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-pink-600"
                >
                  Pin Rider
                </button>
              </div>
            )}

            {!snapshot?.comparison.length ? (
              <div className="rounded border border-white/10 bg-[#181a21] p-3 text-zinc-400">
                No riders pinned. Add a Zwift Rider ID above to compare nearby telemetry.
              </div>
            ) : (
              <div className="space-y-1.5">
                {snapshot.comparison.map((r) => (
                  <div
                    key={r.athleteId}
                    className="flex items-center justify-between rounded border border-white/10 bg-[#181a21] px-2.5 py-2"
                  >
                    <div>
                      <div className="font-semibold text-white">
                        {r.inRange ? r.fullName : `Rider #${r.athleteId}`}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {r.inRange
                          ? `${r.powerW ?? '—'} W · ${r.wkg !== null ? `${r.wkg.toFixed(2)} W/kg` : '— W/kg'} · ${r.heartrate ?? '—'} bpm · ${r.speedKmh ?? '—'} km/h`
                          : 'Out of nearby telemetry range'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {r.inRange && r.gapSec !== null && (
                        <span className="font-mono text-xs text-[#f97316]">
                          {r.gapSec >= 0 ? `+${r.gapSec.toFixed(1)}s` : `${r.gapSec.toFixed(1)}s`}
                        </span>
                      )}
                      {!isObsMode && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveWatchRider(r.athleteId)}
                          className="rounded border border-white/10 px-2 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === 'history' && (
          <div className="space-y-2">
            {!sessions.length ? (
              <div className="rounded border border-white/10 bg-[#181a21] p-3 text-zinc-400">
                No recorded sessions yet. Start riding in Zwift to record session intelligence automatically.
              </div>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.id}
                  className="rounded border border-white/10 bg-[#181a21] p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <div className="font-semibold text-white">
                      {formatSessionTypeLabel(s.sessionType)} · {s.routeName || s.worldName || 'Zwift'}
                    </div>
                    <span className="text-[10px] uppercase text-zinc-400">{s.status}</span>
                  </div>
                  <div className="text-[11px] text-zinc-300">
                    {formatDuration(s.durationSec)} · {s.distanceKm.toFixed(1)} km · Avg{' '}
                    {s.avgPowerW ?? '—'} W · NP {s.normalizedPowerW ?? '—'} W · 5s{' '}
                    {s.peak5sW ?? '—'} W · 1m {s.peak1mW ?? '—'} W · Segments{' '}
                    {s.segmentCompletions.length}
                  </div>
                  {!isObsMode && (
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleExport(s.id, 'json')}
                        className="flex items-center gap-1 rounded border border-white/15 px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/10"
                      >
                        <Download className="h-3 w-3" /> JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleExport(s.id, 'csv')}
                        className="flex items-center gap-1 rounded border border-white/15 px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/10"
                      >
                        <Download className="h-3 w-3" /> CSV
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'settings' && !isObsMode && (
          <div className="space-y-3">
            <RaceOverviewDisplaySettings
              config={displayConfig}
              onChange={updateDisplayConfig}
            />
            {prefs && (
              <div className="space-y-3 rounded-lg border border-white/10 bg-[#181a21] p-3">
                <label className="flex items-center justify-between">
                  <span>Automatic Session Recording</span>
                  <input
                    type="checkbox"
                    checked={prefs.sessionRecordingEnabled}
                    onChange={(e) =>
                      void updateRaceIntelPreferences(apiBase, {
                        sessionRecordingEnabled: e.target.checked,
                      }).then(() => refreshLive())
                    }
                  />
                </label>
                <label className="flex items-center justify-between">
                  <span>Show Calculated Catch Predictions</span>
                  <input
                    type="checkbox"
                    checked={prefs.showChasePredictions}
                    onChange={(e) =>
                      void updateRaceIntelPreferences(apiBase, {
                        showChasePredictions: e.target.checked,
                      }).then(() => refreshLive())
                    }
                  />
                </label>
                <label className="flex items-center justify-between gap-4">
                  <span>Session Retention Limit (10–500)</span>
                  <input
                    type="number"
                    min={10}
                    max={500}
                    value={prefs.sessionRetentionLimit}
                    onChange={(e) =>
                      void updateRaceIntelPreferences(apiBase, {
                        sessionRetentionLimit: Number(e.target.value),
                      }).then(() => refreshLive())
                    }
                    className="w-24 rounded border border-white/15 bg-zinc-900 px-2 py-1 text-right text-xs"
                  />
                </label>
                <label className="flex items-center justify-between gap-4">
                  <span>Chase Sample Interval (2–30s)</span>
                  <input
                    type="number"
                    min={2}
                    max={30}
                    value={prefs.chaseSampleIntervalSec}
                    onChange={(e) =>
                      void updateRaceIntelPreferences(apiBase, {
                        chaseSampleIntervalSec: Number(e.target.value),
                      }).then(() => refreshLive())
                    }
                    className="w-24 rounded border border-white/15 bg-zinc-900 px-2 py-1 text-right text-xs"
                  />
                </label>
              </div>
            )}
            <PanelAppearanceBar
              theme={theme}
              onChange={updateTheme}
              onReset={resetTheme}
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

            {/* Collapsed-by-default Chase Setup (Consolidated from Chase Control & Roster) */}
            <div className="rounded-lg border border-white/10 bg-[#181a21] overflow-hidden">
              <button
                type="button"
                data-testid="chase-setup-toggle"
                onClick={() => setChaseSetupOpen((o) => !o)}
                className="cursor-pointer flex w-full items-center justify-between px-3 py-2 text-left text-xs font-bold text-white hover:bg-white/5"
              >
                <span>Chase Setup &amp; Roster Controls</span>
                {chaseSetupOpen ? (
                  <ChevronUp className="h-3.5 w-3.5 text-zinc-400" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                )}
              </button>

              {chaseSetupOpen && (
                <div
                  data-testid="chase-setup-panel"
                  className="border-t border-white/10 p-3 space-y-3 text-[11px]"
                >
                  {/* Timer Actions */}
                  {onSendAction && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onSendAction('togglePause')}
                        className="cursor-pointer inline-flex items-center gap-1 rounded border border-white/15 bg-black/30 px-2 py-1 font-semibold text-white hover:bg-white/10"
                      >
                        {config.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                        {config.paused ? 'Resume' : 'Pause'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onSendAction('reset')}
                        className="cursor-pointer inline-flex items-center gap-1 rounded border border-rose-400/40 bg-rose-500/15 px-2 py-1 font-semibold text-rose-200 hover:bg-rose-500/25"
                      >
                        <RotateCcw className="h-3 w-3" /> Reset
                      </button>
                      {[-5, -1, 1, 5].map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() => void onSendAction('nudge', delta)}
                          className="cursor-pointer rounded border border-white/15 bg-black/30 px-2 py-1 font-mono-tabular text-zinc-200 hover:bg-white/10"
                        >
                          {delta > 0 ? `+${delta}s` : `${delta}s`}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Course Distance Lock, Catch Distance, Handicap & Pens */}
                  {onUpdateConfig && (
                    <div className="space-y-2.5">
                      <div className="rounded border border-white/10 bg-black/25 p-2 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-zinc-200">
                            Course Distance:{' '}
                            <span className="text-white font-mono-tabular">
                              {config.courseTotalKm.toFixed(2)} km
                            </span>{' '}
                            <span
                              className={`ml-1 rounded px-1 py-0.5 text-[9px] font-bold uppercase ${
                                config.courseKmLocked
                                  ? 'bg-amber-500/20 text-amber-200'
                                  : 'bg-emerald-500/15 text-emerald-200'
                              }`}
                            >
                              {config.courseKmLocked ? 'LOCKED' : 'AUTO ROUTE'}
                            </span>
                          </span>
                          {config.courseKmLocked && (
                            <button
                              type="button"
                              data-testid="course-unlock-btn"
                              onClick={() => void onUpdateConfig({ courseKmLocked: false })}
                              className="cursor-pointer rounded border border-emerald-400/40 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-500/25"
                            >
                              Auto Route
                            </button>
                          )}
                        </div>
                        {config.detectedRouteKm ? (
                          <div className="text-[10px] text-zinc-400">
                            Detected Zwift route: {config.detectedRouteKm.toFixed(2)} km
                          </div>
                        ) : null}
                        <div className="flex flex-wrap items-center gap-1">
                          {[100, 50, 40, 25].map((km) => (
                            <button
                              key={km}
                              type="button"
                              data-testid={`course-preset-${km}`}
                              onClick={() =>
                                void onUpdateConfig({
                                  courseKm: km,
                                  courseTotalKm: km,
                                  courseKmLocked: true,
                                })
                              }
                              className={`cursor-pointer rounded border px-2 py-0.5 text-[10px] font-mono-tabular ${
                                config.courseKmLocked && Math.round(config.courseTotalKm) === km
                                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                                  : 'border-white/15 bg-black/30 text-zinc-300 hover:bg-white/10'
                              }`}
                            >
                              {km} km
                            </button>
                          ))}
                          <input
                            type="number"
                            step="0.5"
                            min={1}
                            placeholder="Custom km"
                            value={customCourseInput}
                            onChange={(e) => setCustomCourseInput(e.target.value)}
                            className="w-20 rounded border border-white/15 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-white"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const val = Number(customCourseInput);
                              if (Number.isFinite(val) && val >= 1) {
                                void onUpdateConfig({
                                  courseKm: val,
                                  courseTotalKm: val,
                                  courseKmLocked: true,
                                });
                              }
                            }}
                            className="cursor-pointer rounded border border-[#ff1f8e]/50 bg-[#ff1f8e]/20 px-2 py-0.5 text-[10px] font-semibold text-pink-200"
                          >
                            Lock
                          </button>
                        </div>
                      </div>

                      {/* Catch Distance */}
                      <div className="rounded border border-white/10 bg-black/25 p-2 space-y-1.5">
                        <div className="font-semibold text-zinc-200">
                          Catch Target Distance Before Finish:{' '}
                          <span className="text-[#ff1f8e] font-mono-tabular">
                            {(config.catchMarginKm ?? 1) <= 0
                              ? 'Finish (0 km)'
                              : `-${config.catchMarginKm ?? 1} km`}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {[
                            [0, 'Finish'],
                            [1, '-1 km'],
                            [2, '-2 km'],
                            [5, '-5 km'],
                          ].map(([km, label]) => (
                            <button
                              key={String(km)}
                              type="button"
                              data-testid={`catch-preset-${km}`}
                              onClick={() => void onUpdateConfig({ catchMarginKm: Number(km) })}
                              className={`cursor-pointer rounded border px-2 py-0.5 text-[10px] font-mono-tabular ${
                                (config.catchMarginKm ?? 1) === Number(km)
                                  ? 'border-[#ff1f8e] bg-[#ff1f8e]/20 text-pink-200'
                                  : 'border-white/15 bg-black/30 text-zinc-300 hover:bg-white/10'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                          <input
                            type="number"
                            step="0.5"
                            min={0}
                            placeholder="Custom"
                            value={customCatchInput}
                            onChange={(e) => setCustomCatchInput(e.target.value)}
                            className="w-16 rounded border border-white/15 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-white"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const val = Number(customCatchInput);
                              if (Number.isFinite(val) && val >= 0) {
                                void onUpdateConfig({ catchMarginKm: val });
                              }
                            }}
                            className="cursor-pointer rounded border border-white/15 bg-black/30 px-2 py-0.5 text-[10px] text-zinc-200"
                          >
                            Set
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {onUpdateMatchup && (
                          <label className="flex flex-col gap-1 text-zinc-300">
                            Handicap Deficit (sec)
                            <input
                              type="number"
                              min={0}
                              value={matchup.deficitSec}
                              onChange={(e) =>
                                void onUpdateMatchup({
                                  deficitSec: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white"
                            />
                          </label>
                        )}
                        <label className="flex items-center justify-between gap-2 text-zinc-300 pt-4">
                          <span>Auto-Start Trigger</span>
                          <input
                            type="checkbox"
                            checked={config.autoStartEnabled}
                            onChange={(e) =>
                              void onUpdateConfig({ autoStartEnabled: e.target.checked })
                            }
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-zinc-300">
                          Target Pen
                          <select
                            value={config.targetPen}
                            onChange={(e) => void onUpdateConfig({ targetPen: e.target.value })}
                            className="rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white"
                          >
                            {['PEN A', 'PEN B', 'PEN C', 'PEN D'].map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 text-zinc-300">
                          Chaser Pen
                          <select
                            value={config.chaserPen}
                            onChange={(e) => void onUpdateConfig({ chaserPen: e.target.value })}
                            className="rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white"
                          >
                            {['PEN A', 'PEN B', 'PEN C', 'PEN D'].map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex flex-col gap-1 text-zinc-300">
                          <span className="flex items-center justify-between">
                            <span>Target Start (Oslo)</span>
                            {config.manualPenTimesLocked && (
                              <button
                                type="button"
                                data-testid="unlock-pen-times-btn"
                                onClick={() => void onUpdateConfig({ manualPenTimesLocked: false })}
                                className="cursor-pointer text-[9.5px] text-amber-300 underline"
                              >
                                Manual (Unlock)
                              </button>
                            )}
                          </span>
                          <input
                            type="text"
                            data-testid="target-start-input"
                            placeholder="Unavailable"
                            value={targetTimeDraft}
                            onChange={(e) => setTargetTimeDraft(e.target.value)}
                            onBlur={() => {
                              const trimmed = targetTimeDraft.trim();
                              if (!trimmed) {
                                void onUpdateConfig({ targetStartIso: null, manualPenTimesLocked: true });
                                return;
                              }
                              const iso = osloTimeInputToUtcIso(trimmed, config.targetStartIso);
                              if (iso) {
                                void onUpdateConfig({ targetStartIso: iso, manualPenTimesLocked: true });
                              } else {
                                setTargetTimeDraft(formatOsloTime(config.targetStartIso));
                              }
                            }}
                            className="rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white font-mono-tabular"
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-zinc-300">
                          <span>Chaser Start (Oslo)</span>
                          <input
                            type="text"
                            data-testid="chaser-start-input"
                            placeholder="Unavailable"
                            value={chaserTimeDraft}
                            onChange={(e) => setChaserTimeDraft(e.target.value)}
                            onBlur={() => {
                              const trimmed = chaserTimeDraft.trim();
                              if (!trimmed) {
                                void onUpdateConfig({ chaserStartIso: null, manualPenTimesLocked: true });
                                return;
                              }
                              const iso = osloTimeInputToUtcIso(
                                trimmed,
                                config.chaserStartIso ?? config.targetStartIso,
                                config.targetStartIso
                              );
                              if (iso) {
                                void onUpdateConfig({ chaserStartIso: iso, manualPenTimesLocked: true });
                              } else {
                                setChaserTimeDraft(formatOsloTime(config.chaserStartIso));
                              }
                            }}
                            className="rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white font-mono-tabular"
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Event Search, Selection & Manual Fallback */}
                  <div className="rounded border border-white/10 bg-black/25 p-2 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-200">Zwift Event Selection</span>
                      <button
                        type="button"
                        data-testid="browse-events-btn"
                        disabled={eventsLoading}
                        onClick={() => void handleBrowseEvents()}
                        className="cursor-pointer rounded border border-[#ff1f8e]/50 bg-[#ff1f8e]/20 px-2 py-0.5 text-[10px] font-semibold text-pink-200 hover:bg-[#ff1f8e]/30 disabled:opacity-50"
                      >
                        {eventsLoading ? 'Loading...' : 'Browse Events'}
                      </button>
                    </div>

                    {eventsList.length > 0 && (
                      <div className="space-y-1.5">
                        <input
                          type="text"
                          value={eventQuery}
                          onChange={(e) => setEventQuery(e.target.value)}
                          placeholder="Search events by name, format, or ID..."
                          className="w-full rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white"
                        />
                        <div className="max-h-36 overflow-y-auto space-y-1">
                          {eventsList
                            .filter((ev) => {
                              const q = eventQuery.trim().toLowerCase();
                              if (!q) return true;
                              return (
                                ev.name.toLowerCase().includes(q) ||
                                String(ev.id).includes(q) ||
                                classifyEventFormat(ev).toLowerCase().includes(q)
                              );
                            })
                            .slice(0, 20)
                            .map((ev) => (
                              <div
                                key={ev.id}
                                className="flex items-center justify-between gap-2 rounded border border-white/10 bg-black/30 px-2 py-1"
                              >
                                <div className="min-w-0">
                                  <div className="truncate font-semibold text-white">{ev.name}</div>
                                  <div className="text-[9.5px] text-zinc-400">
                                    {classifyEventFormat(ev)} ·{' '}
                                    {formatOsloTime(ev.eventStart).slice(0, 5) || '--:--'} Oslo{' '}
                                    · {ev.subgroups?.length ?? 0} pens
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={importingEvent}
                                  onClick={() => void handleSelectAndImportEvent(ev)}
                                  className="cursor-pointer shrink-0 rounded border border-emerald-400/50 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                                >
                                  Select
                                </button>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    <div className="flex gap-2 pt-1 border-t border-white/5">
                      <input
                        type="text"
                        value={eventIdInput}
                        onChange={(e) => setEventIdInput(e.target.value)}
                        placeholder="Manual Event ID fallback"
                        className="flex-1 rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white"
                      />
                      <button
                        type="button"
                        disabled={importingEvent}
                        onClick={() => void handleImportEvent()}
                        className="cursor-pointer rounded border border-white/15 bg-black/30 px-2.5 py-1 font-semibold text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                      >
                        {importingEvent ? 'Importing...' : 'Import ID'}
                      </button>
                    </div>
                  </div>

                  {/* Watch Target & Roster CRUD */}
                  {onSetWatchTarget && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-zinc-300">Watch Target</span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onSetWatchTarget('auto')}
                          className="cursor-pointer rounded border border-white/15 bg-black/30 px-2 py-0.5 text-zinc-200 hover:bg-white/10"
                        >
                          Auto
                        </button>
                        <button
                          type="button"
                          onClick={() => void onSetWatchTarget('self')}
                          className="cursor-pointer rounded border border-white/15 bg-black/30 px-2 py-0.5 text-zinc-200 hover:bg-white/10"
                        >
                          Self
                        </button>
                      </div>
                    </div>
                  )}

                  {onAddRosterRider && (
                    <div className="space-y-1.5">
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={rosterIdInput}
                          onChange={(e) => setRosterIdInput(e.target.value)}
                          placeholder="Add Zwift Rider ID"
                          className="flex-1 rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white"
                        />
                        <select
                          value={rosterPenInput}
                          onChange={(e) => setRosterPenInput(e.target.value)}
                          className="rounded border border-white/15 bg-zinc-900 px-2 py-1 text-white"
                        >
                          {['A', 'B', 'C', 'D'].map((p) => (
                            <option key={p} value={p}>
                              Pen {p}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleAddRoster()}
                          className="cursor-pointer inline-flex items-center gap-1 rounded bg-[#ff1f8e] px-2.5 py-1 font-semibold text-white hover:bg-pink-600"
                        >
                          <Plus className="h-3 w-3" /> Add
                        </button>
                      </div>

                      {roster.length > 0 && (
                        <div className="max-h-32 overflow-y-auto space-y-1 pt-1">
                          {roster.map((r) => (
                            <div
                              key={r.id}
                              className="flex items-center justify-between rounded border border-white/10 bg-black/25 px-2 py-1"
                            >
                              <span className="truncate font-semibold text-white">
                                {r.name} (#{r.id})
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {onUpdateRosterPen && (
                                  <select
                                    value={r.pen}
                                    onChange={(e) => void onUpdateRosterPen(r.id, e.target.value)}
                                    className="rounded border border-white/15 bg-zinc-900 px-1 py-0.5 text-[10px] text-white"
                                  >
                                    {['A', 'B', 'C', 'D'].map((p) => (
                                      <option key={p} value={p}>
                                        {p}
                                      </option>
                                    ))}
                                  </select>
                                )}
                                {onSetWatchTarget && (
                                  <button
                                    type="button"
                                    onClick={() => void onSetWatchTarget(r.id)}
                                    className="cursor-pointer rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10"
                                  >
                                    Watch
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleViewRiderProfile(r.id)}
                                  className="cursor-pointer rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10"
                                >
                                  Profile
                                </button>
                                {onRemoveRosterRider && (
                                  <button
                                    type="button"
                                    onClick={() => void onRemoveRosterRider(r.id)}
                                    className="cursor-pointer rounded p-0.5 text-zinc-400 hover:text-rose-400"
                                    title="Remove rider"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {selectedRiderProfile && (
                        <div className="rounded border border-[#ff1f8e]/40 bg-black/40 p-2 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-white truncate">
                              {selectedRiderProfile.fullName} (#{selectedRiderProfile.id})
                            </div>
                            <div className="text-[10px] text-zinc-300">
                              Cat {selectedRiderProfile.category || '—'} · FTP{' '}
                              {selectedRiderProfile.ftp ?? '—'}W · Score{' '}
                              {selectedRiderProfile.racingScore ?? '—'} ·{' '}
                              {selectedRiderProfile.weightKg ?? '—'} kg
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSelectedRiderProfile(null)}
                            className="cursor-pointer rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-white/10"
                          >
                            Close
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <CornerResizeGrip
        standaloneWindow={standaloneWindow}
        visible={!isObsMode}
        minWidth={340}
        minHeight={280}
      />
    </div>
  );
};

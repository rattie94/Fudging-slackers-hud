import React, { useState } from 'react';
import { apiFetch } from '../utils/apiClient';
import {
  ArrowLeftRight,
  Bluetooth,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  Gauge,
  Palette,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Flag,
  Settings,
  Trophy,
  X,
} from 'lucide-react';
import type { ChaseConfig, ChaseTelemetry, MatchupState, RosterRider, ZwiftEventInfo } from '../types';
import { FsLogoMark } from './FudgingSlackersDock';
import { CornerResizeGrip, useRightClickBar } from './WindowContextMenu';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  formatMinSec,
  formatMinSecSigned,
  parseTimeInputToSec,
} from '../utils/format';
import { hexToRgba, usePanelTheme } from '../utils/panelTheme';

function getPenChipStyle(pen: string, active = false): string {
  const clean = pen.replace(/^PEN\s+/i, '').trim().toUpperCase();
  if (clean === 'D') {
    return active
      ? 'border-pink-400 bg-pink-500/20 text-pink-200 shadow-[0_0_10px_rgba(236,72,153,0.35)]'
      : 'border-pink-500/45 bg-[#1b0e18] text-pink-300 hover:border-pink-400';
  }
  if (clean === 'C') {
    return active
      ? 'border-amber-400 bg-amber-500/20 text-amber-200 shadow-[0_0_10px_rgba(245,183,0,0.35)]'
      : 'border-amber-500/50 bg-[#1a140a] text-amber-300 hover:border-amber-400';
  }
  if (clean === 'B') {
    return 'border-cyan-500/50 bg-[#0b1820] text-cyan-300 hover:border-cyan-400';
  }
  return 'border-red-500/50 bg-[#1d0c10] text-red-300 hover:border-red-400';
}

function getPenTextColor(pen: string): string {
  const clean = pen.replace(/^PEN\s+/i, '').trim().toUpperCase();
  if (clean === 'D') return 'text-pink-400';
  if (clean === 'C') return 'text-amber-400';
  if (clean === 'B') return 'text-[#f97316]';
  return 'text-red-400';
}

function isoToTimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds()
  ).padStart(2, '0')}`;
}

function timeInputToTodayIso(timeStr: string): string | null {
  const parts = timeStr.split(':').map(Number);
  if (parts.length < 2 || parts.some(Number.isNaN)) return null;
  const d = new Date();
  d.setHours(parts[0], parts[1], parts[2] ?? 0, 0);
  if (d.getTime() < Date.now() - 12 * 3600 * 1000) {
    d.setDate(d.getDate() + 1);
  }
  return d.toISOString();
}

interface ChaseControlWindowProps {
  telemetry: ChaseTelemetry;
  wsConnected: boolean;
  bleConnected: boolean;
  apiBase: string;
  standaloneWindow?: boolean;
  initialFormat?: 'chase' | 'zrl' | 'ladder' | 'tt';
  initialSettingsOpen?: boolean;
  onUpdateConfig: (patch: Partial<ChaseConfig>) => Promise<void>;
  onSendAction: (
    action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset',
    deltaSec?: number
  ) => Promise<void>;
  onUpdateMatchup: (
    patch: Partial<MatchupState> & { swap?: boolean; deficitDeltaSec?: number }
  ) => Promise<void>;
  onAddRosterRider: (
    zwiftId: string,
    pen: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateRosterPen: (id: number, pen: string) => Promise<void>;
  onRemoveRosterRider: (id: number) => Promise<void>;
  onSetWatchTarget: (target: 'auto' | 'self' | number) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenAuthModal?: () => void;
  onToggleChaseCards?: () => void;
  onClose?: () => void;
}

export const ChaseControlWindow: React.FC<ChaseControlWindowProps> = ({
  telemetry,
  wsConnected,
  bleConnected,
  apiBase,
  standaloneWindow = false,
  initialFormat,
  initialSettingsOpen = false,
  onUpdateConfig,
  onSendAction,
  onUpdateMatchup,
  onAddRosterRider,
  onUpdateRosterPen,
  onRemoveRosterRider,
  onSetWatchTarget,
  onRefresh,
  onOpenAuthModal,
  onToggleChaseCards,
  onClose,
}) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);

  const [showRoster, setShowRoster] = useState(true);
  const [showSettings, setShowSettings] = useState(initialSettingsOpen);
  const [styleOpen, setStyleOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [zwiftIdInput, setZwiftIdInput] = useState('');
  const [newRiderPen, setNewRiderPen] = useState('C');
  const [addingRider, setAddingRider] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [rosterSearch, setRosterSearch] = useState('');
  const [profileRiderId, setProfileRiderId] = useState<number | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileDetails, setProfileDetails] = useState<{
    id: number; fullName: string; avatarUrl?: string | null; countryAlpha3?: string;
    weightKg?: number | null; heightCm?: number | null; ftp?: number | null; zFtp?: number | null;
    racingScore?: number | null; category?: string | null; riding?: boolean; careerKm?: number | null; careerClimbM?: number | null;
    live?: { powerWatts?: number | null; wkg?: number | null; speedKmh?: number | null; heartRateBpm?: number | null };
  } | null>(null);

  React.useEffect(() => {
    if (profileRiderId === null) { setProfileDetails(null); return; }
    let dead = false;
    setProfileLoading(true);
    const loadProfile = () => {
      void apiFetch(`${apiBase}/api/zwift/rider/${profileRiderId}`)
        .then((r) => r.json())
        .then((d: { success?: boolean; profile?: typeof profileDetails }) => {
          if (!dead && d?.success && d.profile) setProfileDetails(d.profile);
        })
        .catch(() => {})
        .finally(() => { if (!dead) setProfileLoading(false); });
    };
    loadProfile();
    const iv = window.setInterval(loadProfile, 2000);
    return () => { dead = true; window.clearInterval(iv); };
  }, [apiBase, profileRiderId]);
  const [importingEvent, setImportingEvent] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme(initialFormat ?? 'chasehud', {
    bgColor: '#0d0814',
    bgOpacity: 88,
    borderColor: '#ec4899',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const handleAddRider = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = zwiftIdInput.trim();
    if (!raw) return;
    setAddingRider(true);
    setRosterError(null);
    try {
      const result = await onAddRosterRider(raw, newRiderPen);
      if (!result.ok) {
        setRosterError(result.error || 'Enter a numeric Zwift ID');
        return;
      }
      setZwiftIdInput('');
    } finally {
      setAddingRider(false);
    }
  };

  const handleImportEventRoster = async () => {
    setImportingEvent(true);
    try {
      const res = await apiFetch(`${apiBase}/api/roster/import-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        onOpenAuthModal?.();
      } else {
        await onRefresh();
      }
    } finally {
      setImportingEvent(false);
    }
  };


  const handleSelectChip = (rider: RosterRider) => {
    const clean = rider.pen.toUpperCase();
    if (clean === 'D') {
      void onUpdateMatchup({ targetRiderId: rider.id });
    } else {
      void onUpdateMatchup({ chaserRiderId: rider.id });
    }
  };

  type RaceFormatMode = 'chase' | 'zrl' | 'ladder' | 'tt';
  const isFocusedPopOut = Boolean(initialFormat);
  const [raceFormat, setRaceFormat] = useState<RaceFormatMode>(initialFormat ?? 'chase');

  const handlePopOutFormat = (fmt: RaceFormatMode) => {
    const targetPanel = fmt === 'chase' ? 'chasehud' : fmt;
    if (window.electronOverlay?.openPanel) {
      void window.electronOverlay.openPanel(targetPanel, false);
    }
  };
  const [zrlSubType, setZrlSubType] = useState<'points' | 'scratch'>('points');
  const [falPtsInput, setFalPtsInput] = useState('10,8,6,5,4,3,2,1');
  const [ftsPtsInput, setFtsPtsInput] = useState('10,8,6,5,4,3,2,1');
  const [finPtsInput, setFinPtsInput] = useState('25,20,17,15,13,11,10,9,8,7');
  const [riderPoints, setRiderPoints] = useState<Record<number, { fal: number; fts: number; fin: number }>>({});
  const [myTeamTag, setMyTeamTag] = useState<string>(() => {
    const saved = localStorage.getItem('fs_race_team_tag');
    if (saved) return saved;
    const m = telemetry.watching.fullName.match(/[\[(]([A-Za-z0-9_-]{2,8})[\])]/);
    return m ? m[1].toUpperCase() : 'FS';
  });
  const [teamSideOverride, setTeamSideOverride] = useState<Record<number, 'team' | 'opp'>>({});
  const [ladderDivision, setLadderDivision] = useState<string>(() => localStorage.getItem('fs_ladder_div') || 'Division 2');
  const [ladderRank, setLadderRank] = useState<number>(() => Number(localStorage.getItem('fs_ladder_rank')) || 4);
  const [ladderRecord, setLadderRecord] = useState<string>(() => localStorage.getItem('fs_ladder_rec') || '4W - 1L');

  const isMyTeamRider = (r: RosterRider) => {
    if (teamSideOverride[r.id]) return teamSideOverride[r.id] === 'team';
    if (r.id === telemetry.watching.id) return true;
    const tag = myTeamTag.trim().toUpperCase();
    return tag.length > 0 && r.name.toUpperCase().includes(tag);
  };

  const liveOrderedRoster = React.useMemo(() => {
    const gapById = new Map<number, number>();
    for (const n of telemetry.nearby ?? []) gapById.set(n.athleteId, n.gapSec);
    return [...telemetry.roster].sort((a, b) => {
      const ga = a.id === telemetry.watching.id ? 0 : (gapById.get(a.id) ?? 9999);
      const gb = b.id === telemetry.watching.id ? 0 : (gapById.get(b.id) ?? 9999);
      return ga !== gb ? ga - gb : (b.wkg || 0) - (a.wkg || 0);
    });
  }, [telemetry.roster, telemetry.nearby, telemetry.watching.id]);
  const [penFilter, setPenFilter] = useState<string>('ALL');
  const [eventsOpen, setEventsOpen] = useState(false);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [eventsList, setEventsList] = useState<ZwiftEventInfo[]>([]);
  const [eventSearch, setEventSearch] = useState('');
  const [selectedEventTitle, setSelectedEventTitle] = useState<string | null>(null);

  React.useEffect(() => {
    const activeSubgroup = telemetry.watching?.state?.eventSubgroupId ?? 0;
    if (!selectedEventTitle && activeSubgroup <= 0) return;
    const timer = window.setInterval(() => {
      void apiFetch(`${apiBase}/api/roster/import-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }).catch(() => {});
    }, 10000);
    return () => window.clearInterval(timer);
  }, [apiBase, selectedEventTitle, telemetry.watching?.state?.eventSubgroupId]);
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(showSettings || styleOpen);

  const handlePullEvents = async () => {
    setEventsOpen(true);
    setEventsLoading(true);
    setEventsError(null);
    try {
      const res = await apiFetch(`${apiBase}/api/zwift/events`);
      const data = (await res.json()) as { success?: boolean; events?: ZwiftEventInfo[]; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error || 'Connect Zwift in Connections first');
      setEventsList(data.events ?? []);
    } catch (err) {
      setEventsError(err instanceof Error ? err.message : 'Unable to load events');
    } finally {
      setEventsLoading(false);
    }
  };

  const handlePickEvent = async (ev: ZwiftEventInfo) => {
    setSelectedEventTitle(ev.name);
    setEventsOpen(false);
    if (/zrl|zwift\s*racing\s*league/i.test(ev.name)) {
      setRaceFormat('zrl');
      setZrlSubType(/scratch/i.test(ev.name) ? 'scratch' : 'points');
    } else if (/ladder|club\s*ladder/i.test(ev.name)) {
      setRaceFormat('ladder');
    } else if (/time[\s_-]?trial|\bitt\b|\bttt\b/i.test(ev.name)) {
      setRaceFormat('tt');
    } else if (/chase|handicap/i.test(ev.name)) {
      setRaceFormat('chase');
    }
    try {
      await apiFetch(`${apiBase}/api/zwift/select-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify((() => {
          const labels = (ev.subgroups ?? []).map((s) => s.subgroupLabel.replace(/^PEN\s+/i, '').trim().toUpperCase()).filter(Boolean);
          const curC = config.chaserPen.replace(/^PEN\s+/i, '').trim().toUpperCase();
          const curT = config.targetPen.replace(/^PEN\s+/i, '').trim().toUpperCase();
          const cPen = labels.includes(curC) ? curC : (labels[0] || curC);
          const tPen = labels.includes(curT) ? curT : (labels[labels.length - 1] || labels[0] || curT);
          return { eventId: ev.id, chaserPen: cPen, targetPen: tPen };
        })()),
      });
      await handleImportEventRoster();
    } catch {}
  };

  const detectedFormatLabel = React.useMemo(() => {
    const evName = `${selectedEventTitle || ''} ${telemetry.sourceLabel || ''} ${telemetry.route.routeName || ''}`;
    if (/zrl|zwift\s*racing\s*league/i.test(evName)) return /scratch/i.test(evName) ? 'ZRL (Scratch Race)' : 'ZRL (Points FAL+FTS)';
    if (/ladder|club\s*ladder/i.test(evName)) return 'Club Ladder';
    if (/time[\s_-]?trial|\bitt\b|\bttt\b/i.test(evName)) return 'Time Trial';
    return 'Chase / Handicap';
  }, [selectedEventTitle, telemetry.sourceLabel, telemetry.route.routeName]);

  const parsePtsTable = (raw: string) => raw.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
  const awardPoints = (riderId: number, bucket: 'fal' | 'fts' | 'fin', placeIdx: number) => {
    const table = bucket === 'fal' ? parsePtsTable(falPtsInput) : bucket === 'fts' ? parsePtsTable(ftsPtsInput) : parsePtsTable(finPtsInput);
    const pts = table[placeIdx] ?? 1;
    setRiderPoints((prev) => {
      const cur = prev[riderId] ?? { fal: 0, fts: 0, fin: 0 };
      return { ...prev, [riderId]: { ...cur, [bucket]: cur[bucket] + pts } };
    });
  };
  const { config, derived, roster, matchup } = telemetry;
  const noBg = theme.bgOpacity <= 1;
  const hideHeader = !barOpen && !styleOpen && !showSettings;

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
      className={`group rounded-xl border text-zinc-100 flex flex-col overflow-hidden ${
        standaloneWindow ? 'min-h-screen' : ''
      }`}
    >
      {/* Single Clean Window Header (auto-hide optional) */}
      <div
        style={{
          backgroundColor: noBg ? 'rgba(13, 15, 22, 0.92)' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 8)),
          borderColor: 'rgba(255,255,255,0.1)',
        }}
        className={`items-center justify-between gap-2 border-b px-3.5 py-2 ${
          ''
        } ${hideHeader ? 'hidden' : 'flex'}`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <FsLogoMark size="sm" />
          <span
            style={{ borderColor: `${theme.accentColor}66`, color: theme.accentColor }}
            className="rounded border bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold tracking-[0.12em] uppercase"
          >
            {isFocusedPopOut ? (raceFormat === 'zrl' ? 'ZRL Live Points' : raceFormat === 'ladder' ? 'Club Ladder' : raceFormat === 'tt' ? 'Time Trial' : 'Chase Control') : 'Chase Control'}
          </span>
          <span
            title={telemetry.sourceLabel}
            className="inline-flex items-center gap-1.5 rounded border border-zinc-800 bg-[#14111b] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-300"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                wsConnected && telemetry.live
                  ? 'bg-emerald-400 animate-pulse'
                  : wsConnected
                    ? 'bg-amber-400'
                    : 'bg-red-500'
              }`}
            />
            {telemetry.source === 'zwift' ? 'ZWIFT' : 'LIVE'}
            {bleConnected && <Bluetooth className="h-3 w-3 text-sky-400" />}
          </span>
        </div>

        <div className="flex items-center gap-1.5 no-drag">
          {onToggleChaseCards && (!isFocusedPopOut || raceFormat === 'chase') && (
            <button
              type="button"
              onClick={onToggleChaseCards}
              title="Open / Close Chase Gap & Timer Bar"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 text-[11px] font-semibold text-amber-300 hover:border-amber-400 transition"
            >
              <Gauge className="h-3 w-3" />
              Gap Cards
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleRefresh()}
            title="Refresh live telemetry"
            className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-700/80 bg-[#171220] text-zinc-300 hover:border-emerald-400 hover:text-emerald-300 transition"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            title="Colors, Transparency & Auto-Hide"
            className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
              styleOpen
                ? 'border-pink-400 bg-pink-500/15 text-pink-200'
                : 'border-zinc-700/80 bg-[#171220] text-zinc-300 hover:border-pink-400/70'
            }`}
          >
            <Palette className="h-3 w-3" />
          </button>

          {(!isFocusedPopOut || raceFormat === 'chase') && (<button
            type="button"
            onClick={() => setShowSettings((s) => !s)}
            title="Chase Settings (Rollout, Deficit & Manual Pace)"
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition ${
              showSettings
                ? 'border-pink-400 bg-pink-500/15 text-pink-200'
                : 'border-zinc-700/80 bg-[#171220] text-zinc-300 hover:border-pink-400/70'
            }`}
          >
            <Settings className="h-3 w-3" />
            Settings
          </button>)}

          {standaloneWindow && isElectron && (
            <button
              type="button"
              onClick={async () => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                await window.electronOverlay?.setAlwaysOnTop(next);
              }}
              title={alwaysOnTop ? 'Always on Top: ON' : 'Always on Top: OFF'}
              className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
                alwaysOnTop
                  ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                  : 'border-zinc-700/80 bg-[#171220] text-zinc-400'
              }`}
            >
              {alwaysOnTop ? <Pin className="h-3 w-3" /> : <PinOff className="h-3 w-3" />}
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close Chase Control"
              className="flex h-7 w-7 items-center justify-center rounded-md border border-zinc-700/80 bg-[#171220] text-zinc-300 hover:border-red-500/60 hover:text-red-300 transition"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="p-3 space-y-2.5 flex-1 flex flex-col min-h-0">
        {styleOpen && (
          <PanelAppearanceBar
            theme={theme}
            onChange={updateTheme}
            onReset={resetTheme}
            borderLabel="Border"
            accentLabel="Accent"
          />
        )}

        {/* Unified Race Format Selector Bar + Pull Events */}
        <div className="rounded-xl border border-white/15 bg-black/45 p-2 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5 no-drag">
            {!isFocusedPopOut && (<div className="flex flex-wrap items-center gap-1">
              {([['chase', 'Chase / Handicap'], ['zrl', 'ZRL'], ['ladder', 'Club Ladder'], ['tt', 'Time Trial']] as const).map(([id, label]) => (
                <button key={id} type="button" onClick={() => setRaceFormat(id)} style={raceFormat === id ? { backgroundColor: theme.accentColor, borderColor: theme.accentColor, color: '#09050d' } : { borderColor: `${theme.borderColor}40`, backgroundColor: noBg ? 'rgba(0,0,0,0.35)' : hexToRgba(theme.bgColor, 70) }} className={`cursor-pointer rounded-md border px-2.5 py-1 text-[10px] font-black uppercase tracking-wider transition ${raceFormat === id ? '' : 'text-zinc-200 hover:text-white'}`}>{label}</button>
              ))}
            </div>)}
            <div className="flex items-center gap-1.5 text-[10px] font-mono-tabular">
              <span className="rounded border border-[#ff1f8e]/45 bg-[#ff1f8e]/15 px-2 py-0.5 font-bold text-pink-200">{detectedFormatLabel}</span>
              {!isFocusedPopOut && (<button
                type="button"
                onClick={() => handlePopOutFormat(raceFormat)}
                title={`Pop out ${raceFormat.toUpperCase()} into its own separate window`}
                className="cursor-pointer inline-flex items-center gap-1 rounded border border-pink-400/60 bg-pink-500/20 px-2 py-0.5 font-black text-pink-200 hover:bg-pink-500/35 transition"
              >
                <ExternalLink className="h-3 w-3" />
                <span>Pop Out</span>
              </button>)}

              <button type="button" onClick={() => (eventsOpen ? setEventsOpen(false) : void handlePullEvents())} className="cursor-pointer inline-flex items-center gap-1 rounded border border-white/20 bg-black/50 px-2 py-0.5 font-bold text-zinc-200 hover:border-[#f97316] hover:text-white transition">
                <Calendar className="h-3 w-3 text-[#f97316]" /><span>{eventsOpen ? 'Hide Events' : 'Pull Events'}</span>
              </button>
              <button type="button" onClick={() => void handleImportEventRoster()} disabled={importingEvent} className="cursor-pointer inline-flex items-center gap-1 rounded border border-[#f97316]/50 bg-[#f97316]/15 px-2 py-0.5 font-bold text-orange-200 hover:bg-[#f97316]/25 transition">
                <Plus className="h-3 w-3" /><span>{importingEvent ? 'Pulling...' : `Pull Pen (${roster.length})`}</span>
              </button>
            </div>
          </div>

          {selectedEventTitle && (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-cyan-400/40 bg-cyan-950/35 px-2.5 py-1 text-[10px] text-cyan-100 no-drag">
              <span className="truncate font-bold">Event: {selectedEventTitle}</span>
              <button type="button" onClick={() => setSelectedEventTitle(null)} className="cursor-pointer text-amber-300 underline shrink-0">Clear</button>
            </div>
          )}

          {eventsOpen && (
            <div className="rounded-xl border border-cyan-400/40 bg-black/80 p-2 space-y-1.5 no-drag">
              <div className="flex items-center gap-1.5">
                <input type="text" value={eventSearch} onChange={(e) => setEventSearch(e.target.value)} placeholder="Filter events (ZRL, Ladder, Chase, TT)..." className="flex-1 rounded border border-zinc-700 bg-[#140c1c] px-2 py-1 text-[11px] text-white focus:border-cyan-400 focus:outline-none" />
                <button type="button" onClick={() => void handlePullEvents()} className="cursor-pointer rounded border border-zinc-700 p-1 text-zinc-300 hover:text-white"><RefreshCw className={`h-3.5 w-3.5 ${eventsLoading ? 'animate-spin' : ''}`} /></button>
              </div>
              {eventsError && <div className="text-[10px] text-red-300">{eventsError}</div>}
              <div className="max-h-36 overflow-y-auto space-y-1">
                {eventsList.filter((ev) => ev.name.toLowerCase().includes(eventSearch.trim().toLowerCase())).slice(0, 25).map((ev) => {
                  const t = new Date(ev.eventStart);
                  const timeLabel = Number.isNaN(t.getTime()) ? '' : t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                  return (
                    <button key={ev.id} type="button" onClick={() => void handlePickEvent(ev)} className="cursor-pointer w-full text-left rounded-lg border border-white/10 bg-white/5 hover:border-cyan-400/60 hover:bg-cyan-500/15 px-2 py-1.5 transition flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] font-bold text-white">{ev.name}</span>
                      <span className="shrink-0 text-[10px] font-mono-tabular text-amber-300">{timeLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {raceFormat === 'zrl' && (() => {
            const finTable = parsePtsTable(finPtsInput);
            const scored = liveOrderedRoster.map((r, idx) => {
              const manual = riderPoints[r.id] ?? { fal: 0, fts: 0, fin: 0 };
              const projFin = finTable[idx] ?? Math.max(1, 10 - idx);
              const total = manual.fal + manual.fts + (manual.fin > 0 ? manual.fin : projFin);
              return { rider: r, pos: idx + 1, manual, projFin, total, isTeam: isMyTeamRider(r) };
            });
            const teamPts = scored.filter((s) => s.isTeam).reduce((sum, s) => sum + s.total, 0);
            const oppByTag = new Map<string, number>();
            for (const s of scored.filter((x) => !x.isTeam)) {
              const m = s.rider.name.match(/[\[(]([A-Za-z0-9_-]{2,8})[\])]/);
              const key = m ? m[1].toUpperCase() : 'OPPOSITION';
              oppByTag.set(key, (oppByTag.get(key) ?? 0) + s.total);
            }
            const topOpp = [...oppByTag.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['OPPOSITION', 0];
            const diff = teamPts - topOpp[1];

            return (
              <div style={{ backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 6)), borderColor: theme.showBorders ? `${theme.borderColor}44` : 'transparent' }} className="rounded-lg border p-2.5 space-y-2 no-drag">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-black/60 px-2.5 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-400/20 border border-amber-400/60 px-2 py-0.5 text-[10px] font-black text-amber-200">{myTeamTag || 'TEAM'}: {teamPts} PTS</span>
                    <span className="text-[10px] font-black text-zinc-500">VS</span>
                    <span className="rounded bg-pink-500/20 border border-pink-400/60 px-2 py-0.5 text-[10px] font-black text-pink-200">{topOpp[0]}: {topOpp[1]} PTS</span>
                    <span className={`text-[10px] font-mono-tabular font-black ${diff >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>({diff >= 0 ? `+${diff}` : diff})</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <span className="text-zinc-400 font-bold">TAG:</span>
                    <input type="text" value={myTeamTag} onChange={(e) => { const v = e.target.value.toUpperCase(); setMyTeamTag(v); localStorage.setItem('fs_race_team_tag', v); }} className="w-12 rounded border border-zinc-700 bg-black/70 px-1 py-0.5 font-mono-tabular font-black text-amber-300" />
                    <button type="button" onClick={() => setZrlSubType('points')} className={`cursor-pointer rounded px-2 py-0.5 font-black uppercase border ${zrlSubType === 'points' ? 'border-amber-400 bg-amber-400 text-black' : 'border-zinc-700 text-zinc-300'}`}>Points</button>
                    <button type="button" onClick={() => setZrlSubType('scratch')} className={`cursor-pointer rounded px-2 py-0.5 font-black uppercase border ${zrlSubType === 'scratch' ? 'border-pink-400 bg-pink-600 text-white' : 'border-zinc-700 text-zinc-300'}`}>Scratch</button>
                  </div>
                </div>
                {zrlSubType === 'points' && (
                  <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                    <label className="block"><span className="text-zinc-400 font-bold">FAL PTS</span><input type="text" value={falPtsInput} onChange={(e) => setFalPtsInput(e.target.value)} className="mt-0.5 w-full rounded border border-zinc-700 bg-black/60 px-1.5 py-1 font-mono-tabular text-white" /></label>
                    <label className="block"><span className="text-zinc-400 font-bold">FTS PTS</span><input type="text" value={ftsPtsInput} onChange={(e) => setFtsPtsInput(e.target.value)} className="mt-0.5 w-full rounded border border-zinc-700 bg-black/60 px-1.5 py-1 font-mono-tabular text-white" /></label>
                    <label className="block"><span className="text-zinc-400 font-bold">FINISH PTS</span><input type="text" value={finPtsInput} onChange={(e) => setFinPtsInput(e.target.value)} className="mt-0.5 w-full rounded border border-zinc-700 bg-black/60 px-1.5 py-1 font-mono-tabular text-white" /></label>
                  </div>
                )}
                {scored.length > 0 && (
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {scored.sort((a, b) => b.total - a.total).map((s, rankIdx) => (
                      <div key={s.rider.id} className={`flex items-center justify-between gap-2 rounded border px-2 py-1 text-[11px] ${s.isTeam ? 'border-amber-400/40 bg-amber-500/10' : 'border-white/10 bg-black/55'}`}>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-5 font-mono-tabular text-[10px] font-black text-zinc-400">#{rankIdx + 1}</span>
                          <button type="button" onClick={() => setTeamSideOverride((prev) => ({ ...prev, [s.rider.id]: s.isTeam ? 'opp' : 'team' }))} className={`cursor-pointer rounded px-1 py-0.5 text-[9px] font-black uppercase ${s.isTeam ? 'bg-amber-400 text-black' : 'bg-pink-600/80 text-white'}`}>{s.isTeam ? 'TEAM' : 'OPP'}</button>
                          <span className="truncate font-bold text-white">{s.rider.name}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 font-mono-tabular">
                          {zrlSubType === 'points' && (
                            <>
                              <button type="button" onClick={() => awardPoints(s.rider.id, 'fal', rankIdx)} className="cursor-pointer rounded bg-amber-500/20 border border-amber-400/50 px-1.5 py-0.5 text-[9px] font-black text-amber-200">+FAL</button>
                              <button type="button" onClick={() => awardPoints(s.rider.id, 'fts', rankIdx)} className="cursor-pointer rounded bg-cyan-500/20 border border-cyan-400/50 px-1.5 py-0.5 text-[9px] font-black text-cyan-200">+FTS</button>
                            </>
                          )}
                          <span className="text-[9.5px] text-zinc-400">{zrlSubType === 'points' ? `(${s.manual.fal}+${s.manual.fts}+${s.projFin})` : `Fin #${s.pos}`}</span>
                          <span className="w-12 text-right font-black text-emerald-300">{s.total} pts</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {raceFormat === 'ladder' && (() => {
            const totalRiders = Math.max(1, liveOrderedRoster.length);
            const scored = liveOrderedRoster.map((r, idx) => ({ rider: r, pos: idx + 1, pts: Math.max(1, totalRiders - idx), isTeam: isMyTeamRider(r) }));
            const teamScore = scored.filter((s) => s.isTeam).reduce((sum, s) => sum + s.pts, 0);
            const oppScore = scored.filter((s) => !s.isTeam).reduce((sum, s) => sum + s.pts, 0);
            const winning = teamScore >= oppScore;
            const projectedRank = winning ? Math.max(1, ladderRank - 1) : ladderRank + 1;

            return (
              <div style={{ backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 6)), borderColor: theme.showBorders ? `${theme.borderColor}44` : 'transparent' }} className="rounded-lg border p-2.5 space-y-2 no-drag">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-pink-500/30 bg-black/60 px-2.5 py-1.5">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-400/20 border border-amber-400/60 px-2 py-0.5 text-[10px] font-black text-amber-200">{myTeamTag || 'SQUAD'}: {teamScore} PTS</span>
                    <span className="text-[10px] font-black text-zinc-500">VS</span>
                    <span className="rounded bg-pink-500/20 border border-pink-400/60 px-2 py-0.5 text-[10px] font-black text-pink-200">OPPOSITION: {oppScore} PTS</span>
                    <span className={`text-[10px] font-mono-tabular font-black ${winning ? 'text-emerald-300' : 'text-red-300'}`}>{winning ? `WINNING +${teamScore - oppScore}` : `BEHIND ${teamScore - oppScore}`}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-mono-tabular">
                    <input type="text" value={ladderDivision} onChange={(e) => { setLadderDivision(e.target.value); localStorage.setItem('fs_ladder_div', e.target.value); }} className="w-20 rounded border border-zinc-700 bg-black/70 px-1.5 py-0.5 font-bold text-zinc-200" />
                    <span className="text-zinc-400">RANK #</span>
                    <input type="number" min={1} max={99} value={ladderRank} onChange={(e) => { const v = Math.max(1, Number(e.target.value) || 1); setLadderRank(v); localStorage.setItem('fs_ladder_rank', String(v)); }} className="w-10 rounded border border-zinc-700 bg-black/70 px-1 py-0.5 text-center font-black text-amber-300" />
                    <input type="text" value={ladderRecord} onChange={(e) => { setLadderRecord(e.target.value); localStorage.setItem('fs_ladder_rec', e.target.value); }} className="w-16 rounded border border-zinc-700 bg-black/70 px-1.5 py-0.5 text-center text-zinc-300" />
                    <span className={`rounded px-1.5 py-0.5 font-black ${winning ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}`}>{winning ? `▲ #${projectedRank}` : `▼ #${projectedRank}`}</span>
                  </div>
                </div>
                {scored.length > 0 && (
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {scored.map((s) => (
                      <div key={s.rider.id} className={`flex items-center justify-between gap-2 rounded border px-2 py-1 text-[11px] ${s.isTeam ? 'border-amber-400/40 bg-amber-500/10' : 'border-pink-500/25 bg-black/55'}`}>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="w-5 font-mono-tabular text-[10px] font-black text-zinc-400">#{s.pos}</span>
                          <button type="button" onClick={() => setTeamSideOverride((prev) => ({ ...prev, [s.rider.id]: s.isTeam ? 'opp' : 'team' }))} className={`cursor-pointer rounded px-1 py-0.5 text-[9px] font-black uppercase ${s.isTeam ? 'bg-amber-400 text-black' : 'bg-pink-600/80 text-white'}`}>{s.isTeam ? 'TEAM' : 'OPP'}</button>
                          <span className="truncate font-bold text-white">{s.rider.name}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 font-mono-tabular">
                          <span className="text-[10px] text-zinc-400">{s.rider.wkg > 0 ? `${s.rider.wkg.toFixed(1)} W/kg` : s.rider.status}</span>
                          <span className={`w-12 text-right font-black ${s.isTeam ? 'text-amber-300' : 'text-pink-300'}`}>+{s.pts} pts</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          {raceFormat === 'tt' && (
            <div style={{ backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 6)), borderColor: theme.showBorders ? `${theme.borderColor}44` : 'transparent' }} className="rounded-lg border p-2 text-[10.5px] text-zinc-300">
              Time Trial Mode (iTT / TTT — Max 8 Riders Per Team): Tracking solo/TTT split intervals ({Math.min(8, roster.length)}/8 active)
            </div>
          )}
        </div>
        {(!isFocusedPopOut || raceFormat === 'chase') && (
          <>
            {/* Matchup Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <select
              value={matchup.targetRiderId !== null ? String(matchup.targetRiderId) : `PEN:${config.targetPen.replace(/^PEN\s+/i, '').trim().toUpperCase()}`}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('PEN:')) {
                  const penLabel = v.slice(4);
                  void onUpdateConfig({ targetPen: penLabel });
                  void onUpdateMatchup({ mode: 'Pen vs Pen', targetRiderId: null });
                } else {
                  void onUpdateMatchup({ targetRiderId: v ? Number(v) : null });
                }
              }}
              title="Target Pen (all riders) or specific Target Rider"
              className="h-8 rounded-md border border-pink-500/35 bg-[#150e19] px-2.5 text-xs font-semibold text-pink-200 focus:border-pink-400 focus:outline-none cursor-pointer"
            >
              {['Pen A', 'Pen B', 'Pen C', 'Pen D', 'Pen E'].map((p) => (
                <option key={p} value={`PEN:${p}`} className="bg-[#120e18] text-pink-300 font-bold">
                  {p.toUpperCase()} (ALL RIDERS — NO RIDER)
                </option>
              ))}
              {roster.map((r) => (
                <option key={r.id} value={String(r.id)} className="bg-[#120e18] text-zinc-100">
                  {r.name} ({r.pen})
                </option>
              ))}
            </select>

            <span className="text-[11px] font-semibold tracking-wider text-zinc-500 px-0.5">
              VS
            </span>

            <select
              value={matchup.chaserRiderId !== null ? String(matchup.chaserRiderId) : `PEN:${config.chaserPen.replace(/^PEN\s+/i, '').trim().toUpperCase()}`}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('PEN:')) {
                  const penLabel = v.slice(4);
                  void onUpdateConfig({ chaserPen: penLabel });
                  void onUpdateMatchup({ mode: 'Pen vs Pen', chaserRiderId: null });
                } else {
                  void onUpdateMatchup({ chaserRiderId: v ? Number(v) : null });
                }
              }}
              title="Chaser Pen (all riders) or specific Chaser Rider"
              className="h-8 rounded-md border border-amber-500/35 bg-[#17120c] px-2.5 text-xs font-semibold text-amber-200 focus:border-amber-400 focus:outline-none cursor-pointer"
            >
              {['Pen A', 'Pen B', 'Pen C', 'Pen D', 'Pen E'].map((p) => (
                <option key={p} value={`PEN:${p}`} className="bg-[#120e18] text-amber-300 font-bold">
                  {p.toUpperCase()} (ALL RIDERS — NO RIDER)
                </option>
              ))}
              {roster.map((r) => (
                <option key={r.id} value={String(r.id)} className="bg-[#120e18] text-zinc-100">
                  {r.name} ({r.pen})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void onUpdateMatchup({ swap: true })}
              title="Swap Target & Chaser"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600 hover:text-white transition"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <select
              value={matchup.mode}
              onChange={(e) => {
                const nextMode = e.target.value as 'Matchup' | 'Pen vs Pen';
                if (nextMode === 'Pen vs Pen') {
                  void onUpdateMatchup({ mode: nextMode, targetRiderId: null, chaserRiderId: null });
                } else {
                  void onUpdateMatchup({ mode: nextMode });
                }
              }}
              className="h-8 rounded-md border border-zinc-800 bg-[#14111b] px-2.5 text-xs font-medium text-zinc-200 focus:border-zinc-600 focus:outline-none cursor-pointer"
            >
              <option value="Matchup">Matchup</option>
              <option value="Pen vs Pen">Pen vs Pen</option>
            </select>

            <button
              type="button"
              onClick={() => setShowRoster((s) => !s)}
              className={`inline-flex h-8 items-center gap-1 rounded-md px-3 text-xs font-semibold transition ${
                showRoster
                  ? 'border border-amber-400 bg-amber-500/10 text-amber-300'
                  : 'border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600'
              }`}
            >
              Roster
              {showRoster ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void onSendAction('reset')}
              title="Reset Chase Timer & Gap"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-800 bg-[#14111b] text-zinc-300 hover:border-zinc-600 hover:text-white transition"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Live Auto Pen Rollout Banner */}
        {config.autoStartEnabled && derived.racePhase !== 'MANUAL' && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3.5 py-2 text-xs font-mono-tabular uppercase tracking-wider ${
              derived.racePhase === 'PRE_TARGET'
                ? 'border-pink-500/45 bg-pink-950/25 text-pink-200'
                : derived.racePhase === 'TARGET_OUT_CHASER_WAITING'
                  ? 'border-amber-400/60 bg-amber-950/30 text-amber-200'
                  : 'border-emerald-500/40 bg-emerald-950/20 text-emerald-300'
            }`}
          >
            <div className="flex items-center gap-2 font-bold">
              <Clock className="h-3.5 w-3.5" />
              {derived.racePhase === 'PRE_TARGET' && (
                <span>
                  AUTO TIMER · {config.targetPen} LEAVES IN{' '}
                  {formatMinSec(derived.targetCountdownSec ?? 0)}
                </span>
              )}
              {derived.racePhase === 'TARGET_OUT_CHASER_WAITING' && (
                <span>
                  {config.targetPen} ON ROAD · {config.chaserPen} LEAVES IN{' '}
                  {formatMinSec(derived.chaserCountdownSec ?? 0)}
                </span>
              )}
              {derived.racePhase === 'RACING' && (
                <span>AUTO TIMER LIVE · ALL PENS ROLLED OUT</span>
              )}
            </div>
            <div className="text-[11px] text-zinc-300">
              {config.targetPen}: {isoToTimeInput(config.targetStartIso) || '--:--:--'} &nbsp;·&nbsp;{' '}
              {config.chaserPen}: {isoToTimeInput(config.chaserStartIso) || '--:--:--'}
            </div>
          </div>
        )}

        {/* Single Clean Settings Drawer */}
        {showSettings && (
          <div style={{ backgroundColor: noBg ? 'rgba(12, 8, 20, 0.75)' : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 6)), borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent' }} className="space-y-1.5 rounded-lg border p-2">
            {/* AUTO PEN ROLLOUT TIMER Row */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-pink-500/30 bg-[#190c17]/90 px-3 py-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase text-pink-400">
                  <Clock className="h-3.5 w-3.5" />
                  PEN ROLLOUT:
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-mono-tabular text-zinc-300">
                  <span className="text-pink-300">{config.targetPen}</span>
                  <input
                    type="time"
                    step="1"
                    value={isoToTimeInput(config.targetStartIso)}
                    onChange={(e) => {
                      const iso = timeInputToTodayIso(e.target.value);
                      if (!iso) return;
                      const chaserIso = new Date(
                        new Date(iso).getTime() + Math.max(0, matchup.deficitSec) * 1000
                      ).toISOString();
                      void onUpdateConfig({
                        autoStartEnabled: true,
                        targetStartIso: iso,
                        chaserStartIso: chaserIso,
                      });
                    }}
                    className="rounded border border-zinc-700/80 bg-[#120d17] px-2 py-1 text-xs text-zinc-100 [color-scheme:dark] focus:border-pink-400 focus:outline-none"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-mono-tabular text-zinc-300">
                  <span className="text-amber-300">{config.chaserPen}</span>
                  <input
                    type="time"
                    step="1"
                    value={isoToTimeInput(config.chaserStartIso)}
                    onChange={(e) => {
                      const iso = timeInputToTodayIso(e.target.value);
                      if (!iso) return;
                      const targetIso =
                        config.targetStartIso ||
                        new Date(
                          new Date(iso).getTime() - Math.max(0, matchup.deficitSec) * 1000
                        ).toISOString();
                      const nextDelay = Math.max(
                        0,
                        Math.round(
                          (new Date(iso).getTime() - new Date(targetIso).getTime()) / 1000
                        )
                      );
                      void onUpdateMatchup({ deficitSec: nextDelay });
                      void onUpdateConfig({
                        autoStartEnabled: true,
                        targetStartIso: targetIso,
                        chaserStartIso: iso,
                      });
                    }}
                    className="rounded border border-zinc-700/80 bg-[#120d17] px-2 py-1 text-xs text-zinc-100 [color-scheme:dark] focus:border-amber-400 focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const now = Date.now();
                    const targetIso = new Date(now + 15 * 1000).toISOString();
                    const chaserIso = new Date(
                      now + (15 + Math.max(15, matchup.deficitSec)) * 1000
                    ).toISOString();
                    void onUpdateConfig({
                      autoStartEnabled: true,
                      targetStartIso: targetIso,
                      chaserStartIso: chaserIso,
                    });
                  }}
                  title="Schedule Target Pen rollout 15s from now to test auto timer"
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-pink-400 transition"
                >
                  +15s Test
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateConfig({ autoStartEnabled: !config.autoStartEnabled })
                  }
                  className={`rounded border px-2.5 py-1 text-[11px] font-mono-tabular font-bold transition ${
                    config.autoStartEnabled
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-700/80 bg-[#141118] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {config.autoStartEnabled ? 'AUTO ON' : 'AUTO OFF'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateConfig({
                      autoStartEnabled: false,
                      targetStartIso: null,
                      chaserStartIso: null,
                    })
                  }
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2 py-1 text-[11px] font-mono-tabular text-zinc-400 hover:text-red-300 transition"
                >
                  Clear
                </button>
              </div>
            </div>

            {/* PACED ENDURANCE CHASE (Mode B) Row */}
            <div
              data-testid="paced-chase-controls"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-pink-500/30 bg-[#140d18]/90 px-3 py-2"
            >
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold tracking-wider uppercase text-pink-300">
                  Paced Endurance:
                </span>
                <button
                  type="button"
                  data-testid="paced-chase-toggle"
                  onClick={() =>
                    void onUpdateConfig({
                      pacedChaseMode: !config.pacedChaseMode,
                      ...(config.pacedChaseMode ? { fenceDropped: false } : {}),
                    })
                  }
                  className={`cursor-pointer rounded border px-2.5 py-1 text-[11px] font-mono-tabular font-bold transition ${
                    config.pacedChaseMode
                      ? 'border-[#ff1f8e]/70 bg-[#ff1f8e]/20 text-pink-200'
                      : 'border-zinc-700/80 bg-[#141118] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {config.pacedChaseMode ? 'PACED ON' : 'PACED OFF'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1 text-[10.5px] text-zinc-300">
                  <span>Fence Drop (km)</span>
                  <input
                    type="number"
                    min={0.5}
                    max={50}
                    step={0.5}
                    data-testid="fence-drop-km-input"
                    value={config.fenceDropRemainingKm ?? 5}
                    disabled={!config.pacedChaseMode}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val) && val >= 0.5) {
                        void onUpdateConfig({ fenceDropRemainingKm: val });
                      }
                    }}
                    className="w-14 rounded border border-zinc-700/80 bg-[#141118] px-1.5 py-0.5 text-right font-mono-tabular text-[11px] text-white disabled:opacity-45"
                  />
                </label>

                <button
                  type="button"
                  data-testid="fence-dropped-btn"
                  disabled={!config.pacedChaseMode}
                  onClick={() =>
                    void onUpdateConfig({
                      fenceDropped: !config.fenceDropped,
                    })
                  }
                  className={`cursor-pointer rounded border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    config.fenceDropped
                      ? 'border-[#f97316] bg-[#f97316]/25 text-orange-200'
                      : 'border-[#ff1f8e]/70 bg-[#ff1f8e]/15 text-pink-200 hover:bg-[#ff1f8e]/25'
                  }`}
                >
                  {config.fenceDropped ? 'Racing (Fence Dropped)' : 'Fence Dropped / Go Racing'}
                </button>
              </div>
            </div>

            {/* DEFICIT Row */}
            <div className="flex items-center justify-between rounded-md border border-amber-500/30 bg-[#1b140b]/90 px-3 py-2">
              <div className="flex items-center gap-2 text-xs font-bold tracking-wider uppercase">
                <span className="text-amber-400">DEFICIT:</span>
                <span className="font-mono-tabular text-white">
                  {formatMinSecSigned(matchup.deficitSec)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void onUpdateMatchup({ deficitDeltaSec: -60 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  -1m
                </button>
                <button
                  type="button"
                  onClick={() => void onUpdateMatchup({ deficitDeltaSec: 60 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  +1m
                </button>
                <button
                  type="button"
                  onClick={() => void onUpdateMatchup({ deficitSec: 540 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  +9m
                </button>
                <button
                  type="button"
                  onClick={() => void onUpdateMatchup({ deficitSec: 0 })}
                  className="rounded border border-zinc-700/80 bg-[#141118] px-2.5 py-1 text-[11px] font-mono-tabular font-semibold text-zinc-200 hover:border-amber-400 transition"
                >
                  0
                </button>
              </div>
            </div>

            {/* Quick Manual Pace / Course Inputs */}
            <div className="grid grid-cols-5 gap-2 rounded-md border border-zinc-800/80 bg-[#110e17] px-3 py-2">
              <label className="block">
                <span className="block text-[9px] font-semibold tracking-[0.14em] uppercase text-zinc-500 mb-0.5">
                  GAP (M:S)
                </span>
                <input
                  type="text"
                  defaultValue={formatMinSec(config.gapSec)}
                  key={`gapSec-${Math.round(config.gapSec)}`}
                  onBlur={(e) => {
                    const parsed = parseTimeInputToSec(e.target.value);
                    if (parsed !== null) void onUpdateConfig({ gapSec: parsed });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const parsed = parseTimeInputToSec((e.target as HTMLInputElement).value);
                      if (parsed !== null) void onUpdateConfig({ gapSec: parsed });
                    }
                  }}
                  className="w-full rounded border border-zinc-800 bg-[#0b0910] px-2 py-1 text-xs font-mono-tabular text-zinc-100 focus:border-amber-400 focus:outline-none"
                />
              </label>
              {[
                { label: 'CLOSE S/KM', key: 'closingSecPerKm', val: config.closingSecPerKm },
                { label: 'COURSE KM', key: 'courseKm', val: Number(config.courseKm.toFixed(2)) },
                { label: 'SPEED KM/H', key: 'speedKmh', val: config.speedKmh },
                { label: 'POWER W', key: 'powerW', val: config.powerW },
              ].map((item) => (
                <label key={item.key} className="block">
                  <span className="flex items-center justify-between gap-1 text-[9px] font-semibold tracking-[0.12em] uppercase text-zinc-500 mb-0.5">
                    <span>{item.label}</span>
                    {item.key === 'closingSecPerKm' && (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.preventDefault();
                          const targetDist = Math.max(1, config.courseKm - 1);
                          const needed = Number((Math.max(0, config.gapSec) / targetDist).toFixed(2));
                          void onUpdateConfig({ closingSecPerKm: needed });
                        }}
                        title="Set closing s/km so C Pen catches D Pen with 1 km to spare"
                        className="cursor-pointer rounded border border-amber-400/60 bg-amber-500/15 px-1 text-[8px] font-black text-amber-300 hover:bg-amber-500/30"
                      >
                        @ -1KM
                      </button>
                    )}
                    {item.key === 'courseKm' && (
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.preventDefault();
                          const nextLocked = !config.courseKmLocked;
                          void onUpdateConfig(
                            nextLocked
                              ? { courseKmLocked: true, courseTotalKm: 100, courseKm: 100 }
                              : { courseKmLocked: false }
                          );
                        }}
                        title={
                          config.courseKmLocked
                            ? 'Use detected route distance instead of the locked ride distance'
                            : 'Lock chase distance to 100 km for the full ride'
                        }
                        className={`cursor-pointer rounded border px-1 text-[8px] font-black ${
                          config.courseKmLocked
                            ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300'
                            : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {config.courseKmLocked
                          ? `LOCK ${Math.round(config.courseTotalKm)}`
                          : 'ROUTE KM'}
                      </button>
                    )}
                  </span>
                  <input
                    type="number"
                    step="any"
                    defaultValue={item.val}
                    key={`${item.key}-${Math.round(item.val * 10)}`}
                    onBlur={(e) => {
                      const n = Number(e.target.value);
                      if (!Number.isNaN(n)) void onUpdateConfig(item.key === 'courseKm' ? { courseKm: n, courseTotalKm: n, courseKmLocked: true } : { [item.key]: n });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const n = Number((e.target as HTMLInputElement).value);
                        if (!Number.isNaN(n)) void onUpdateConfig(item.key === 'courseKm' ? { courseKm: n, courseTotalKm: n, courseKmLocked: true } : { [item.key]: n });
                      }
                    }}
                    className="w-full rounded border border-zinc-800 bg-[#0b0910] px-2 py-1 text-xs font-mono-tabular text-zinc-100 focus:border-amber-400 focus:outline-none"
                  />
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Roster Quick Chips (single compact row, opens Rider Profile Card on click) */}
        {roster.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 shrink-0">
            {roster
              .filter((r) => penFilter === 'ALL' || r.pen.toUpperCase() === penFilter)
              .slice(0, 24)
              .map((r) => {
                const isSelected =
                  r.id === matchup.targetRiderId || r.id === matchup.chaserRiderId || r.id === profileRiderId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setProfileRiderId((cur) => (cur === r.id ? null : r.id))}
                    className={`cursor-pointer shrink-0 rounded-md border px-2.5 py-1 text-[11px] font-bold tracking-wide uppercase transition ${getPenChipStyle(
                      r.pen,
                      isSelected
                    )}`}
                  >
                    {r.name} · {r.pen}
                  </button>
                );
              })}
          </div>
        )}
        {/* Roster Input + List */}
        {showRoster && (
          <div className="space-y-2 pt-1 flex-1 flex flex-col min-h-0">
            <form onSubmit={handleAddRider} className="flex items-center gap-2">
              <input
                type="text"
                value={zwiftIdInput}
                onChange={(e) => {
                  setZwiftIdInput(e.target.value);
                  if (rosterError) setRosterError(null);
                }}
                placeholder="Zwift ID (or comma-separated IDs)..."
                className="flex-1 h-9 rounded-md border border-zinc-800 bg-[#120f1a] px-3 text-xs font-mono-tabular text-zinc-100 placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
              />
              <select
                value={newRiderPen}
                onChange={(e) => setNewRiderPen(e.target.value)}
                className="h-9 rounded-md border border-zinc-800 bg-[#15121e] px-2 text-xs font-semibold text-zinc-200 focus:border-amber-400 focus:outline-none cursor-pointer"
              >
                {['A', 'B', 'C', 'D', 'E'].map((p) => (
                  <option key={p} value={p}>
                    Pen {p}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleImportEventRoster()}
                disabled={importingEvent}
                className="inline-flex h-9 items-center gap-1 rounded-md border border-zinc-800 bg-[#15121e] px-3 text-xs font-semibold text-zinc-200 hover:border-pink-500/50 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                Event/Live ({roster.length})
              </button>
              <button
                type="submit"
                disabled={addingRider}
                className="inline-flex h-9 items-center gap-1 rounded-md border border-zinc-700 bg-[#1b1726] px-3.5 text-xs font-semibold text-zinc-100 hover:border-amber-400 disabled:opacity-50 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                {addingRider ? 'Adding...' : 'Add'}
              </button>
            </form>
            {rosterError && (
              <div className="text-[11px] text-red-400 font-mono-tabular px-1">
                {rosterError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-white/10 bg-[#141020] px-2 py-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {(['ALL', 'A', 'B', 'C', 'D', 'E'] as const).map((p) => {
                  const count = p === 'ALL' ? roster.length : roster.filter((r) => r.pen.toUpperCase() === p).length;
                  if (p !== 'ALL' && count === 0) return null;
                  return (
                    <button key={p} type="button" onClick={() => setPenFilter(p)} className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-black uppercase ${penFilter === p ? 'bg-pink-600 text-white' : 'bg-black/45 text-zinc-300 border border-white/10'}`}>
                      {p === 'ALL' ? `All (${count})` : `Pen ${p} (${count})`}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-1.5 flex-1 min-w-[150px] justify-end">
                <input type="text" value={rosterSearch} onChange={(e) => setRosterSearch(e.target.value)} placeholder="Search name/ID..." className="h-7 flex-1 max-w-[170px] rounded border border-zinc-700 bg-black/50 px-2 text-[11px] text-zinc-100" />
                {roster.length > 0 && (
                  <button type="button" onClick={() => { setProfileRiderId(null); roster.forEach((r) => void onRemoveRosterRider(r.id)); }} className="cursor-pointer rounded border border-red-500/45 bg-red-950/40 px-2 py-1 text-[10px] font-bold text-red-300">Clear All</button>
                )}
              </div>
            </div>
            {(() => {
              const pr = profileRiderId !== null ? roster.find((r) => r.id === profileRiderId) : null;
              if (!pr) return null;
              const pd = profileDetails?.id === pr.id ? profileDetails : null;
              const wt = pd?.weightKg ?? pr.weightKg ?? null;
              const pwr = pd?.live?.powerWatts ?? (pr.wkg > 0 && wt ? Math.round(pr.wkg * wt) : null);
              const wkg = pd?.live?.wkg ?? (pr.wkg > 0 ? pr.wkg : null);
              const spd = pd?.live?.speedKmh ?? (pr.speedKmh > 0 ? pr.speedKmh : null);
              const hr = pd?.live?.heartRateBpm ?? null;
              const ftp = pd?.ftp ?? pd?.zFtp ?? null;
              const ftpWkg = ftp && wt && wt > 30 ? (ftp / wt).toFixed(2) : null;
              const isWatching = telemetry.watching.id === pr.id;
              const isChaser = matchup.chaserRiderId === pr.id;
              const isTarget = matchup.targetRiderId === pr.id;
              const ini = pr.name.replace(/[^A-Z0-9 ]/gi, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || 'ZW';
              return (
                <div onClick={() => setProfileRiderId(null)} className="fixed inset-0 z-[95] flex items-center justify-center bg-black/65 backdrop-blur-xs p-3 no-drag">
                  <div onClick={(e) => e.stopPropagation()} className="w-[92%] max-w-[540px] rounded-2xl border-2 border-pink-500/70 bg-gradient-to-b from-[#1e0d2e] to-[#11081a] p-5 text-white shadow-[0_24px_65px_rgba(0,0,0,0.95)] space-y-4">
                    <div className="flex items-start gap-3">
                      <div className="relative h-20 w-20 shrink-0 rounded-full border-2 border-amber-400 bg-[#28123d] overflow-hidden flex items-center justify-center shadow-lg">
                        {pd?.avatarUrl ? <img src={pd.avatarUrl} alt={pr.name} className="h-full w-full object-cover" /> : <span className="text-base font-black text-amber-300">{ini}</span>}
                        {pd?.riding && <span title="Riding Now" className="absolute bottom-0.5 right-0.5 h-3 w-3 rounded-full border-2 border-[#11081a] bg-emerald-400" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className={`text-lg font-black uppercase truncate ${getPenTextColor(pr.pen)}`}>{pr.name}</div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] font-mono-tabular text-zinc-300">
                              <span className="rounded border border-amber-400/55 bg-amber-500/15 px-1.5 py-0.5 font-black text-amber-300">PEN {pr.pen.toUpperCase()}</span>
                              {pd?.category && <span className="rounded border border-pink-400/50 bg-pink-500/15 px-1.5 py-0.5 font-black text-pink-200">CAT {pd.category}</span>}
                              {pd?.countryAlpha3 && <span className="rounded bg-white/10 px-1.5 py-0.5 font-bold uppercase">{pd.countryAlpha3}</span>}
                              <span className="text-zinc-400">#{pr.id}</span>
                            </div>
                          </div>
                          <button type="button" onClick={() => setProfileRiderId(null)} className="cursor-pointer rounded-lg border border-zinc-700 bg-black/50 p-1 text-zinc-300"><X className="h-3.5 w-3.5" /></button>
                        </div>
                        {profileLoading && <div className="mt-1 text-[10px] text-amber-300/80 font-mono-tabular">Loading Zwift profile...</div>}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-white/10 bg-black/45 p-3.5 text-center font-mono-tabular">
                      <div><div className="text-[9px] uppercase text-zinc-400">Weight</div><div className="text-sm font-black text-amber-300">{wt && wt > 0 ? `${wt.toFixed(1)} kg` : '--'}</div></div>
                      <div><div className="text-[9px] uppercase text-zinc-400">Height</div><div className="text-sm font-black text-zinc-100">{pd?.heightCm ? `${pd.heightCm} cm` : '--'}</div></div>
                      <div><div className="text-[9px] uppercase text-zinc-400">Racing Score</div><div className="text-sm font-black text-cyan-300">{pd?.racingScore ?? '--'}</div></div>
                      <div className="pt-1 border-t border-white/5"><div className="text-[9px] uppercase text-zinc-400">FTP / zFTP</div><div className="text-sm font-black text-pink-300">{ftp ? `${ftp}W` : '--'}{ftpWkg ? <span className="text-[9.5px] text-zinc-400"> ({ftpWkg})</span> : ''}</div></div>
                      <div className="pt-1 border-t border-white/5"><div className="text-[9px] uppercase text-zinc-400">{pwr ? 'Live Power' : 'Total Dist'}</div><div className="text-sm font-black text-emerald-300">{pwr ? `${pwr}W` : pd?.careerKm ? `${pd.careerKm.toLocaleString()} km` : 'Offline'}{wkg ? <span className="text-[9.5px] text-emerald-200"> ({wkg.toFixed(1)})</span> : ''}</div></div>
                      <div className="pt-1 border-t border-white/5"><div className="text-[9px] uppercase text-zinc-400">{spd || hr ? 'Speed / HR' : 'Total Climb'}</div><div className="text-sm font-black text-sky-300">{spd ? `${spd.toFixed(1)}k` : pd?.careerClimbM ? `${pd.careerClimbM.toLocaleString()} m` : '--'}{hr ? <span className="text-[9.5px] text-rose-300"> · {hr}♥</span> : ''}</div></div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button type="button" onClick={() => void onUpdateMatchup({ chaserRiderId: pr.id })} className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[10.5px] font-black uppercase ${isChaser ? 'bg-amber-400 text-zinc-950' : 'border border-amber-400/50 bg-amber-500/15 text-amber-200'}`}>{isChaser ? 'Chaser ✓' : 'Set Chaser'}</button>
                      <button type="button" onClick={() => void onUpdateMatchup({ targetRiderId: pr.id })} className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[10.5px] font-black uppercase ${isTarget ? 'bg-pink-500 text-white' : 'border border-pink-400/50 bg-pink-500/15 text-pink-200'}`}>{isTarget ? 'Target ✓' : 'Set Target'}</button>
                      <button type="button" onClick={() => void onSetWatchTarget(pr.id)} className={`cursor-pointer rounded-lg px-2.5 py-1.5 text-[10.5px] font-black uppercase inline-flex items-center gap-1 ${isWatching ? 'bg-emerald-500/30 border border-emerald-400 text-emerald-200' : 'border border-zinc-700 bg-black/50 text-zinc-200'}`}><Eye className="h-3 w-3" />{isWatching ? 'Watching' : 'Watch'}</button>
                      <select value={pr.pen} onChange={(e) => void onUpdateRosterPen(pr.id, e.target.value)} className="h-8 rounded-lg border border-zinc-700 bg-black/60 px-2 text-[10.5px] font-bold text-zinc-200 cursor-pointer">
                        {['A', 'B', 'C', 'D', 'E'].map((p) => <option key={p} value={p}>Pen {p}</option>)}
                      </select>
                      <button type="button" onClick={() => { void onRemoveRosterRider(pr.id); setProfileRiderId(null); }} className="cursor-pointer ml-auto rounded-lg border border-red-500/50 bg-red-950/50 px-2.5 py-1.5 text-[10.5px] font-bold text-red-300">Remove</button>
                    </div>
                  </div>
                </div>
              );
            })()}
            <div className="space-y-1.5 overflow-y-auto pr-0.5">
              {roster.filter((rider) => (penFilter === 'ALL' || rider.pen.toUpperCase() === penFilter) && (!rosterSearch.trim() || rider.name.toLowerCase().includes(rosterSearch.trim().toLowerCase()) || String(rider.id).includes(rosterSearch.trim()))).map((rider) => (
                <div
                  key={rider.id}
                  className="flex items-center justify-between rounded-md border border-zinc-800/70 bg-[#120f19]/90 px-3.5 py-2 hover:border-zinc-700 transition"
                >
                  <button
                    type="button"
                    onClick={() => setProfileRiderId((cur) => (cur === rider.id ? null : rider.id))}
                    className={`text-left text-xs font-bold tracking-wide uppercase ${getPenTextColor(
                      rider.pen
                    )}`}
                  >
                    {rider.name || (rider as { fullName?: string }).fullName || `Rider #${rider.id}`}
                  </button>

                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => void onSetWatchTarget(rider.id)}
                      title={`Watch ${rider.name} for all HUD stats`}
                      className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase transition inline-flex items-center gap-1 ${
                        telemetry.watching.id === rider.id
                          ? 'border-pink-400 bg-pink-500/20 text-pink-200'
                          : 'border-zinc-700/80 bg-[#171321] text-zinc-400 hover:border-pink-400 hover:text-pink-300'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      {telemetry.watching.id === rider.id ? 'Watching' : 'Watch'}
                    </button>

                    <select
                      value={rider.pen}
                      onChange={(e) => void onUpdateRosterPen(rider.id, e.target.value)}
                      className="h-7 rounded border border-zinc-700/80 bg-[#171321] px-2 text-xs font-semibold text-zinc-200 focus:border-amber-400 focus:outline-none cursor-pointer"
                    >
                      {['A', 'B', 'C', 'D', 'E'].map((p) => (
                        <option key={p} value={p}>
                          Pen {p}
                        </option>
                      ))}
                    </select>

                    <span className="w-16 text-right text-xs font-mono-tabular text-zinc-400">
                      {rider.wkg > 0 ? `${rider.wkg.toFixed(1)} W/kg` : rider.status}
                    </span>

                    <button
                      type="button"
                      onClick={() => void onRemoveRosterRider(rider.id)}
                      title="Remove rider"
                      className="text-zinc-500 hover:text-red-400 transition"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        </>)}
      </div>
      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={!hideHeader} />
    </div>
  );
};

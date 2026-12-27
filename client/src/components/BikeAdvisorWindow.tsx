import React, { useMemo, useState } from 'react';
import { Award, Bike, Calendar, RefreshCw, Sparkles, Trophy } from 'lucide-react';
import type { ChaseTelemetry, ZwiftEventInfo } from '../types';
import { HudInstructionsButton } from './HudTooltip';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { getReadableTextShadow, hexToRgba, isObsBroadcastMode, usePanelTheme } from '../utils/panelTheme';
import { apiFetch } from '../utils/apiClient';

interface BikeAdvisorWindowProps {
  telemetry: ChaseTelemetry;
  standaloneWindow?: boolean;
  initialSettingsOpen?: boolean;
  onClose?: () => void;
}

type CourseProfile = 'auto' | 'flat' | 'rolling' | 'climb' | 'gravel' | 'tt';
type UpgradeTier = 'upgraded' | 'stock';

interface SetupPick {
  rank: string;
  frame: string;
  wheels: string;
  level: string;
  minLevel: number;
  drops: string;
  note: string;
}

interface CourseRecommendation {
  categoryLabel: string;
  badgeColor: string;
  stock: SetupPick[];
  upgraded: SetupPick[];
}

const CATALOG: Record<Exclude<CourseProfile, 'auto'>, CourseRecommendation> = {
  flat: {
    categoryLabel: 'FLAT / SPRINT (< 10 m/km)',
    badgeColor: '#38bdf8',
    stock: [
      { rank: '#1 OVERALL', frame: 'Canyon Aeroad 2024', wheels: 'DT Swiss ARC 1100 80/85 (or Zipp 858)', level: 'Lvl 10+', minLevel: 10, drops: '1.11M + 675k', note: 'Fastest non-upgraded aero road frame + deep wheels on flat/draft routes.' },
      { rank: '#2 ALT', frame: 'Specialized Venge S-Works', wheels: 'ENVE SES 7.8', level: 'Lvl 33+', minLevel: 33, drops: '1.05M + 603k', note: 'Close #2 on pure flat finishes with high draft speed.' },
    ],
    upgraded: [
      { rank: '#1 HALO / STAGE 5', frame: 'Specialized Project 74 (or S-Works Tarmac SL8)', wheels: 'DT Swiss ARC 1100 DICUT Disc', level: 'Halo / Lvl 40+', minLevel: 40, drops: '10M / Stage 5', note: 'Stage 5 aero + weight bonuses dominate flat & sprint finishes.' },
      { rank: '#2 STAGE 5', frame: 'Pinarello Dogma F 2024 (Stage 5)', wheels: 'ENVE SES 4.5 Pro', level: 'Lvl 40+', minLevel: 40, drops: '1.15M + Upgrades', note: 'Best all-round speed if the flat course has short kickers.' },
    ],
  },
  rolling: {
    categoryLabel: 'ROLLING / PUNCHY (10-24 m/km)',
    badgeColor: '#f5b700',
    stock: [
      { rank: '#1 OVERALL', frame: 'S-Works Tarmac SL8 (or Pinarello Dogma F 2024)', wheels: 'ENVE SES 4.5 Pro', level: 'Lvl 40+', minLevel: 40, drops: '1.10M + 850k', note: 'Best balance of aero speed on flats and low mass on punchy climbs.' },
      { rank: '#2 MID-LEVEL', frame: 'Canyon Aeroad 2024', wheels: 'Zipp 454 NSW', level: 'Lvl 10+', minLevel: 10, drops: '1.11M + 585k', note: 'Strongest choice before unlocking Level 40+ frames.' },
    ],
    upgraded: [
      { rank: '#1 STAGE 5', frame: 'Pinarello Dogma F 2024 (Stage 5)', wheels: 'ENVE SES 4.5 Pro', level: 'Lvl 40+', minLevel: 40, drops: '1.15M + Stage 5', note: 'Stage 5 upgrades make Dogma F 2024 / SL8 unbeatable on mixed courses.' },
      { rank: '#2 HALO', frame: 'Pinarello Espada / Cannondale R4000 (Halo)', wheels: 'Zipp 353 NSW', level: 'Halo', minLevel: 40, drops: '10M Drops', note: 'Top-tier aero-to-weight efficiency across undulating terrain.' },
    ],
  },
  climb: {
    categoryLabel: 'MOUNTAIN / STEEP CLIMB (25+ m/km)',
    badgeColor: '#ff1f8e',
    stock: [
      { rank: '#1 CLIMBER', frame: 'Specialized S-Works Aethos', wheels: 'Lightweight Meilenstein', level: 'Lvl 25+ / Alpe', minLevel: 25, drops: '1.08M + Prize', note: 'Lightest stock climbing combo for Alpe du Zwift, Ven-Top & Epic KOM.' },
      { rank: '#2 ALL-ROUND', frame: 'S-Works Tarmac SL8', wheels: 'Roval Alpinist CLX', level: 'Lvl 40+', minLevel: 40, drops: '1.10M + 590k', note: 'Faster on flat lead-ins before the base of the climb.' },
    ],
    upgraded: [
      { rank: '#1 STAGE 5', frame: 'Specialized S-Works Aethos (Stage 5)', wheels: 'Lightweight Meilenstein', level: 'Lvl 25+', minLevel: 25, drops: '1.08M + Stage 5', note: 'Stage 5 weight reductions push Aethos + Meilenstein clear on sustained 7%+ grades.' },
      { rank: '#2 LEAD-IN + CLIMB', frame: 'S-Works Tarmac SL8 (Stage 5)', wheels: 'ENVE SES 4.5 Pro', level: 'Lvl 40+', minLevel: 40, drops: '1.10M + Stage 5', note: 'Wins routes with a long flat approach (Road to Sky / Four Horsemen).' },
    ],
  },
  gravel: {
    categoryLabel: 'GRAVEL / JUNGLE DIRT',
    badgeColor: '#22c55e',
    stock: [
      { rank: '#1 DIRT / JUNGLE', frame: 'Surly Midnight Special (or Specialized Crux)', wheels: 'Zipp 303 Firecrest (or ENVE G23)', level: 'Lvl 10+', minLevel: 10, drops: '382k + 450k', note: 'Fastest gravel frame in Zwift on dirt, Jungle & mixed gravel courses.' },
      { rank: '#2 MTB OPTION', frame: 'Scott Spark RC (or Specialized Epic)', wheels: 'MTB Stock Wheels', level: 'Lvl 6+', minLevel: 6, drops: '530k', note: 'Fastest on pure dirt loops like Jungle Circuit & Serpentine 8.' },
    ],
    upgraded: [
      { rank: '#1 STAGE 5 GRAVEL', frame: 'Surly Midnight Special (Stage 5)', wheels: 'ENVE G23', level: 'Lvl 10+', minLevel: 10, drops: '382k + Stage 5', note: 'Stage 5 Surly Midnight Special dominates dirt & gravel races over road/MTB frames.' },
      { rank: '#2 PURE DIRT', frame: 'Specialized Epic S-Works (Stage 5)', wheels: 'Roval Control SL', level: 'Lvl 15+', minLevel: 15, drops: '850k + Stage 5', note: 'Fastest possible setup when 70%+ of the route is dirt.' },
    ],
  },
  tt: {
    categoryLabel: 'TIME TRIAL (NO DRAFT)',
    badgeColor: '#a855f7',
    stock: [
      { rank: '#1 TT FRAME', frame: 'Cadex Tri (or Canyon Speedmax CF SLX Disc)', wheels: 'DT Swiss ARC 1100 DICUT Disc', level: 'Lvl 35+', minLevel: 35, drops: '1.35M + 1.05M', note: 'Fastest pure solo aero setup when drafting is disabled.' },
      { rank: '#2 CLIMBING TT', frame: 'Pinarello Bolide F TT', wheels: 'Zipp 858 / Super9 Disc', level: 'Lvl 30+', minLevel: 30, drops: '1.20M + 950k', note: 'Best TT frame when the time trial includes rolling hills.' },
    ],
    upgraded: [
      { rank: '#1 STAGE 5 TT', frame: 'Cadex Tri (Stage 5)', wheels: 'DT Swiss ARC 1100 DICUT Disc', level: 'Lvl 35+', minLevel: 35, drops: '1.35M + Stage 5', note: 'Maximum aero watts saved for flat/rolling iTT events.' },
      { rank: '#2 HILLY TT', frame: 'Specialized Shiv S-Works Disc (Stage 5)', wheels: 'ENVE SES 7.8 / Disc', level: 'Lvl 32+', minLevel: 32, drops: '1.25M + Stage 5', note: 'Lower weight penalty on punchy TT courses.' },
    ],
  },
};
export const BikeAdvisorWindow: React.FC<BikeAdvisorWindowProps> = ({
  telemetry, standaloneWindow = false, initialSettingsOpen = false, onClose,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [overrideProfile, setOverrideProfile] = useState<CourseProfile>('auto');
  const [eventsOpen, setEventsOpen] = useState(false);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [events, setEvents] = useState<ZwiftEventInfo[]>([]);
  const [eventSearch, setEventSearch] = useState('');
  const [selectedEventName, setSelectedEventName] = useState<string | null>(null);
  const [previewRoute, setPreviewRoute] = useState<ChaseTelemetry['route'] | null>(null);
  const [riderLevel, setRiderLevel] = useState<number>(() => {
    const saved = Number(localStorage.getItem('fs_advisor_level'));
    return Number.isFinite(saved) && saved >= 1 ? Math.min(999, Math.round(saved)) : 45;
  });
  const [customWeightKg, setCustomWeightKg] = useState<string>(() => localStorage.getItem('fs_advisor_weight') || '');

  const liveWeightKg = telemetry.watching?.weightKg ?? telemetry.config?.riderWeightKg ?? 0;
  const effectiveWeightKg = useMemo(() => {
    const parsed = Number(customWeightKg);
    if (Number.isFinite(parsed) && parsed >= 35 && parsed <= 160) return parsed;
    if (liveWeightKg > 30) return Math.round(liveWeightKg * 10) / 10;
    return 75;
  }, [customWeightKg, liveWeightKg]);

  const apiBase = useMemo(() => {
    const port = new URLSearchParams(window.location.search).get('port');
    return port ? `http://localhost:${port}` : 'http://localhost:1080';
  }, []);

  const handleLoadEvents = async () => {
    setEventsOpen(true);
    setEventsLoading(true);
    setEventsError(null);
    try {
      const res = await apiFetch(`${apiBase}/api/zwift/events`);
      const data = (await res.json()) as { success?: boolean; events?: ZwiftEventInfo[]; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error || 'Connect Zwift in Connections first to load events');
      setEvents(data.events ?? []);
    } catch (err) {
      setEventsError(err instanceof Error ? err.message : 'Unable to load events');
    } finally {
      setEventsLoading(false);
    }
  };

  const handleSelectEvent = async (ev: ZwiftEventInfo) => {
    setSelectedEventName(ev.name);
    setEventsOpen(false);
    if (/time[\s_-]?trial|\bitt\b|\btt\b|\bttt\b|duathlon/i.test(ev.name)) {
      setOverrideProfile('tt');
    } else {
      setOverrideProfile('auto');
    }
    setPreviewRoute(null);
    const sg = ev.subgroups?.[0];
    const candidateRouteName = (ev as unknown as { route?: string; routeName?: string }).routeName || (ev as unknown as { route?: string }).route || '';
    try {
      if (sg?.routeId || candidateRouteName) {
        const res = await apiFetch(`${apiBase}/api/routes`);
        const data = (await res.json()) as {
          routes?: Array<{ id?: number; name: string; worldName?: string; distanceKm: number; elevationM: number }>;
        };
        const match = (data.routes ?? []).find(
          (rt) =>
            (sg?.routeId && rt.id === sg.routeId) ||
            (candidateRouteName && rt.name.toLowerCase() === candidateRouteName.toLowerCase())
        );
        if (match) {
          const fakeProfile =
            match.distanceKm > 0 && match.elevationM > 0
              ? [
                  { km: 0, alt: 0, grade: 0 },
                  { km: match.distanceKm, alt: match.elevationM, grade: (match.elevationM / (match.distanceKm * 1000)) * 100 },
                ]
              : [];
          setPreviewRoute({
            ...telemetry.route,
            routeName: match.name,
            worldName: match.worldName || telemetry.route.worldName,
            totalKm: match.distanceKm,
            elevationProfile: fakeProfile,
          });
        }
      }
    } catch {
      // ignore offline errors
    }
  };

  const handleClearPreview = () => {
    setSelectedEventName(null);
    setPreviewRoute(null);
    setOverrideProfile('auto');
  };
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('bikeadvisor', {
    bgColor: '#120616', bgOpacity: 96, borderColor: '#ff1f8e', accentColor: '#f5b700', textColor: '#ffffff', showBorders: true, autoHideHeader: true,
  });

  const routeAnalysis = useMemo(() => {
    const r = previewRoute ?? telemetry.route;
    const name = previewRoute?.routeName || selectedEventName || r?.routeName || 'Free Ride / Detecting Route';
    const world = r?.worldName || 'Watopia';
    const distKm = r?.totalKm > 0 ? r.totalKm : 0;
    const pts = r?.elevationProfile || [];
    let gainM = 0;
    let maxGrade = 0;
    for (let i = 1; i < pts.length; i++) {
      const diff = pts[i].alt - pts[i - 1].alt;
      if (diff > 0) gainM += diff;
      if (pts[i].grade > maxGrade) maxGrade = pts[i].grade;
    }
    const mPerKm = distKm > 0 ? gainM / distKm : 0;
    const isGravelName = /jungle|serpentine|dust in the wind|mayan|gravel|dirt|mud|valley/i.test(`${name} ${selectedEventName || ''}`);
    let detected: Exclude<CourseProfile, 'auto'> = 'rolling';
    if (isGravelName) detected = 'gravel';
    else if (mPerKm >= (effectiveWeightKg >= 80 ? 19 : effectiveWeightKg <= 62 ? 25 : 22) || (gainM >= 500 && mPerKm >= 16)) detected = 'climb';
    else if (mPerKm > 0 && mPerKm < 10.5) detected = 'flat';
    return { name, world, distKm, gainM: Math.round(gainM), mPerKm: Math.round(mPerKm), detected };
  }, [previewRoute, selectedEventName, telemetry.route, effectiveWeightKg]);

  const activeProfile: Exclude<CourseProfile, 'auto'> = overrideProfile === 'auto' ? routeAnalysis.detected : overrideProfile;
  const rec = CATALOG[activeProfile];
  const noBg = theme.bgOpacity <= 1;
  const containerBg = noBg ? 'rgba(18, 6, 22, 0.02)' : hexToRgba(theme.bgColor, theme.bgOpacity);
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = !isObs && (barOpen || settingsOpen);

  return (
    <div onClickCapture={onWindowClick} onContextMenu={onContextMenu} style={{ opacity: theme.windowOpacity, ...(fontScale === 1 ? undefined : { zoom: fontScale }), backgroundColor: containerBg, borderColor: theme.showBorders && !noBg ? `${theme.borderColor}55` : 'transparent', boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)', color: theme.textColor }} className={`group relative rounded-2xl border overflow-hidden select-none ${standaloneWindow ? 'min-h-screen flex flex-col' : ''}`}>
      <HudWindowToolbar title="Bike & Wheel Advisor" visible={showBar} settingsOpen={settingsOpen} onToggleSettings={() => setSettingsOpen((o) => !o)} onClose={onClose} standaloneWindow={standaloneWindow} borderColor={theme.borderColor} accentColor={theme.accentColor} />
      <div className="p-3 space-y-2.5 flex-1 flex flex-col justify-start">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <Bike className="h-4 w-4 text-amber-400 shrink-0" />
              <span style={{ textShadow }} className="text-sm font-black tracking-wide text-white">{routeAnalysis.name}</span>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-zinc-300">{routeAnalysis.world}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] font-mono-tabular text-zinc-300">
              {routeAnalysis.distKm > 0 && <span>{routeAnalysis.distKm.toFixed(1)} km | +{routeAnalysis.gainM}m ({routeAnalysis.mPerKm} m/km)</span>}
              <span style={{ borderColor: rec.badgeColor, color: rec.badgeColor }} className="rounded border px-1.5 py-0.5 font-black uppercase">{rec.categoryLabel}</span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 no-drag">

            <HudInstructionsButton title="Zwift Bike & Wheel Advisor" summary="Matches the fastest frame & wheelset to your live Zwift route." steps={[{ title: 'Auto Route Detection', detail: 'Reads live route elevation, distance, and gravel segments automatically.' }, { title: 'Stock vs Full Upgrades', detail: 'Toggle between No Upgrades (base Drop Shop) and Full Upgrades (Stage 5 / Halo bikes).' }, { title: 'Pre-Race Pen Override', detail: 'Select Flat, Rolling, Climb, Gravel, or TT below to check gear before entering the pen.' }]} />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1.5 no-drag">
          <div className="flex flex-wrap gap-1">
            {([['auto', 'Auto Route'], ['flat', 'Flat / Sprint'], ['rolling', 'Rolling'], ['climb', 'Climb'], ['gravel', 'Gravel / Dirt'], ['tt', 'Time Trial']] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setOverrideProfile(id)} className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-black uppercase border transition ${overrideProfile === id ? 'border-amber-400 bg-amber-400/20 text-amber-200' : 'border-white/10 bg-black/40 text-zinc-400 hover:text-zinc-200'}`}>{label}</button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <label className="inline-flex items-center gap-1 rounded border border-white/15 bg-black/55 px-1.5 py-0.5 text-[10px] font-bold text-zinc-300" title="Your Zwift Level">
              <span className="text-amber-300">LVL</span>
              <input
                type="number"
                min={1}
                max={999}
                value={riderLevel}
                onChange={(e) => {
                  const v = Math.max(1, Math.min(999, Number(e.target.value) || 1));
                  setRiderLevel(v);
                  localStorage.setItem('fs_advisor_level', String(v));
                }}
                className="w-10 bg-transparent text-right font-mono-tabular font-black text-white focus:outline-none"
              />
            </label>
            <label className="inline-flex items-center gap-1 rounded border border-white/15 bg-black/55 px-1.5 py-0.5 text-[10px] font-bold text-zinc-300" title="Rider Weight in kg (auto-uses live Zwift weight when blank)">
              <span className="text-pink-300">KG</span>
              <input
                type="number"
                min={35}
                max={160}
                step={0.5}
                placeholder={liveWeightKg > 30 ? String(Math.round(liveWeightKg)) : '75'}
                value={customWeightKg}
                onChange={(e) => {
                  setCustomWeightKg(e.target.value);
                  localStorage.setItem('fs_advisor_weight', e.target.value);
                }}
                className="w-11 bg-transparent text-right font-mono-tabular font-black text-white placeholder:text-zinc-500 focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() => (eventsOpen ? setEventsOpen(false) : void handleLoadEvents())}
            className="cursor-pointer inline-flex items-center gap-1 rounded border border-[#f97316]/50 bg-[#f97316]/15 px-2 py-0.5 text-[10px] font-black uppercase text-orange-200 hover:bg-[#f97316]/25 transition"
          >
            <Calendar className="h-3 w-3" />
            <span>{eventsOpen ? 'Hide Events' : 'Pull Events'}</span>
            </button>
          </div>
        </div>

        {selectedEventName && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#ff1f8e]/40 bg-[#ff1f8e]/10 px-2.5 py-1 text-[10px] text-pink-100 no-drag">
            <span className="truncate font-bold">Previewing Event: {selectedEventName}</span>
            <button type="button" onClick={() => void handleClearPreview()} className="cursor-pointer text-amber-300 underline shrink-0">Clear</button>
          </div>
        )}

        {eventsOpen && (
          <div className="no-drag rounded-xl border border-[#f97316]/40 bg-black/80 p-2 space-y-1.5">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={eventSearch}
                onChange={(e) => setEventSearch(e.target.value)}
                placeholder="Filter upcoming events (e.g. ZRL, Chase, TT)..."
                className="flex-1 rounded border border-zinc-700 bg-[#140c1c] px-2 py-1 text-[11px] text-white focus:border-[#ff1f8e] focus:outline-none"
              />
              <button type="button" onClick={() => void handleLoadEvents()} className="cursor-pointer rounded border border-zinc-700 p-1 text-zinc-300 hover:text-white" title="Refresh events">
                <RefreshCw className={`h-3.5 w-3.5 ${eventsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
            {eventsError && <div className="text-[10px] text-red-300">{eventsError}</div>}
            <div className="max-h-36 overflow-y-auto space-y-1">
              {events
                .filter((ev) => ev.name.toLowerCase().includes(eventSearch.trim().toLowerCase()))
                .slice(0, 25)
                .map((ev) => {
                  const sg = ev.subgroups?.[0];
                  const distKm = sg?.distanceInMeters ? `${(sg.distanceInMeters / 1000).toFixed(1)} km` : '';
                  const t = new Date(ev.eventStart);
                  const timeLabel = Number.isNaN(t.getTime()) ? '' : t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => void handleSelectEvent(ev)}
                      className="cursor-pointer w-full text-left rounded-lg border border-white/10 bg-white/5 hover:border-[#ff1f8e]/60 hover:bg-[#ff1f8e]/15 px-2 py-1.5 transition flex items-center justify-between gap-2"
                    >
                      <span className="truncate text-[11px] font-bold text-white">{ev.name}</span>
                      <span className="shrink-0 text-[10px] font-mono-tabular text-amber-300">{[timeLabel, distKm].filter(Boolean).join(' | ')}</span>
                    </button>
                  );
                })}
              {!eventsLoading && !eventsError && events.length === 0 && (
                <div className="text-[10px] text-zinc-400 py-1">No upcoming events returned.</div>
              )}
            </div>
          </div>
        )}

        <div className="hidden">
          {([['auto', 'Auto Route'], ['flat', 'Flat / Sprint'], ['rolling', 'Rolling'], ['climb', 'Climb'], ['gravel', 'Gravel / Dirt'], ['tt', 'Time Trial']] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setOverrideProfile(id)} className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-black uppercase border transition ${overrideProfile === id ? 'border-amber-400 bg-amber-400/20 text-amber-200' : 'border-white/10 bg-black/40 text-zinc-400 hover:text-zinc-200'}`}>{label}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {/* Left Column: No Upgrades (Stock) */}
          <div className="rounded-xl border border-amber-400/35 bg-black/45 p-2 space-y-2">
            <div className="flex items-center justify-between border-b border-amber-400/25 pb-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">No Upgrades (Stock)</span>
              <span className="text-[9px] font-mono-tabular text-zinc-400">BASE DROP SHOP</span>
            </div>
            {rec.stock.map((p) => (
              <div key={p.rank} className="rounded-lg border border-white/10 bg-black/55 p-2 space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-amber-300">
                    {p.rank.includes('#1') ? <Trophy className="h-3 w-3" /> : <Award className="h-3 w-3" />}
                    <span>{p.rank}</span>
                  </span>
                  <span className={`text-[9.5px] font-mono-tabular font-bold ${riderLevel >= p.minLevel ? 'text-[#ff1f8e]' : 'text-zinc-400'}`}>{riderLevel >= p.minLevel ? '✓ UNLOCKED' : `🔒 ${p.level}`} | {p.drops}</span>
                </div>
                <div className="text-xs font-black text-white leading-snug">
                  <span>{p.frame}</span>
                  <span className="mx-1 text-amber-400">+</span>
                  <span className="text-[#f97316]">{p.wheels}</span>
                </div>
                <div className="text-[10.5px] text-zinc-300 leading-snug">{p.note}</div>
              </div>
            ))}
          </div>

          {/* Right Column: Full Upgrades (Stage 5 / Halo) */}
          <div className="rounded-xl border border-pink-500/45 bg-black/45 p-2 space-y-2">
            <div className="flex items-center justify-between border-b border-pink-500/25 pb-1">
              <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-pink-300">
                <Sparkles className="h-3 w-3 text-pink-400" />
                <span>Full Upgrades (Stage 5 / Halo)</span>
              </span>
              <span className="text-[9px] font-mono-tabular text-pink-200/80">MAX PERFORMANCE</span>
            </div>
            {rec.upgraded.map((p) => (
              <div key={p.rank} className="rounded-lg border border-pink-500/20 bg-black/55 p-2 space-y-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase text-pink-300">
                    {p.rank.includes('#1') ? <Trophy className="h-3 w-3" /> : <Award className="h-3 w-3" />}
                    <span>{p.rank}</span>
                  </span>
                  <span className={`text-[9.5px] font-mono-tabular font-bold ${riderLevel >= p.minLevel ? 'text-[#ff1f8e]' : 'text-zinc-400'}`}>{riderLevel >= p.minLevel ? '✓ UNLOCKED' : `🔒 ${p.level}`} | {p.drops}</span>
                </div>
                <div className="text-xs font-black text-white leading-snug">
                  <span>{p.frame}</span>
                  <span className="mx-1 text-pink-400">+</span>
                  <span className="text-[#f97316]">{p.wheels}</span>
                </div>
                <div className="text-[10.5px] text-zinc-300 leading-snug">{p.note}</div>
              </div>
            ))}
          </div>
        </div>
        {settingsOpen && (
          <div data-hud-settings="1" className="no-drag mt-2 rounded-xl border border-pink-500/40 bg-black/80 p-2.5">
            <PanelAppearanceBar theme={theme} onChange={updateTheme} onReset={resetTheme} borderLabel="Border" accentLabel="Accent" />
          </div>
        )}
      </div>
      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

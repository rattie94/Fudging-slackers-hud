import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../utils/apiClient';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Camera,
  Globe,
  Megaphone,
  RotateCcw,
  Volume2,
  VolumeX,
  Zap,
  Palette,
  Pin,
  PinOff,
  Play,
  Radio,
  RotateCw,
  Square,
  Users,
  X,
} from 'lucide-react';
import type { ChaseTelemetry, NetSyncRole } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import { TttTacticalPanel } from './TttTacticalPanel';
import { CornerResizeGrip, useRightClickBar } from './WindowContextMenu';
import { ZwiftPowerUpBadge, type ZwiftPowerUpId } from './ZwiftPowerUps';
import { exportDiscordRaceCard } from '../utils/discordCard';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  readGlobalHudPrefs,
  useGlobalHudPrefs,
  usePanelTheme,
} from '../utils/panelTheme';
import { formatDistanceKm, formatSpeedKmh } from '../utils/units';

interface TttSquadWindowProps {
  telemetry: ChaseTelemetry;
  apiBase: string;
  standaloneWindow?: boolean;
  onClose?: () => void;
}

const PULL_PRESETS = [30, 45, 60, 90] as const;
const QUICK_CALLOUTS = ['HOLD PACE', 'ROTATE!', 'EASE -0.2', 'ALL OUT!'] as const;
const POWERUP_CHOICES: ZwiftPowerUpId[] = ['aero', 'feather', 'draft', 'anvil', 'ghost'];
function playBeep(f = 880, ms = 95) { if (!readGlobalHudPrefs().voiceCallouts) return; try { const C = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; if (!C) return; const x = new C(); const o = x.createOscillator(); const g = x.createGain(); o.frequency.value = f; g.gain.value = 0.08; o.connect(g); g.connect(x.destination); o.start(); setTimeout(() => { o.stop(); void x.close(); }, ms); } catch {} }

export const TttSquadWindow: React.FC<TttSquadWindowProps> = ({
  telemetry,
  apiBase,
  standaloneWindow = false,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [subTab, setSubTab] = useState<'ttt' | 'squad'>('ttt');
  const { prefs, updatePrefs } = useGlobalHudPrefs();
  const audioCue = prefs.voiceCallouts;
  const [customOrder, setCustomOrder] = useState<string[]>([]);
  const [sitInRiders, setSitInRiders] = useState<Record<string, boolean>>({});
  const [riderPullSec, setRiderPullSec] = useState<Record<string, number>>({});
  const [roomInput, setRoomInput] = useState(
    telemetry.netSync?.roomCode || telemetry.squad?.roomCode || 'FS-CHASE'
  );
  const [roleInput, setRoleInput] = useState<NetSyncRole>(telemetry.netSync?.role || 'squad');
  const [selectedPu, setSelectedPu] = useState<ZwiftPowerUpId | null>(null);
  const [cardSaved, setCardSaved] = useState(false);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(styleOpen);
  const base = (apiBase || window.location.origin).replace(/\/$/, '');

  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('ttt', {
    bgColor: '#120616',
    bgOpacity: 78,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });

  const ttt = telemetry.ttt;
  const squad = telemetry.squad;
  const netSync = telemetry.netSync;
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const showBar = !isObs && (barOpen || styleOpen);

  const postTtt = async (body: Record<string, unknown>) => {
    try {
      await apiFetch(`${base}/api/ttt/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      // ignore transient network errors
    }
  };

  const postSquad = async (body: Record<string, unknown>) => {
    try {
      await apiFetch(`${base}/api/squad/room`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      // ignore
    }
  };

  const handleExportCard = async () => {
    const ok = await exportDiscordRaceCard(telemetry);
    if (ok) {
      setCardSaved(true);
      setTimeout(() => setCardSaved(false), 2400);
    }
  };

  const orderedPaceline = useMemo(() => {
    const live = ttt?.paceline ?? [];
    if (live.length === 0 || customOrder.length === 0) return live.slice(0, 8);
    const rank = new Map(customOrder.map((n, i) => [n, i]));
    return [...live].sort((a, b) => (rank.get(a.name) ?? 999) - (rank.get(b.name) ?? 999)).slice(0, 8);
  }, [ttt?.paceline, customOrder]);

  const frontName = ttt?.frontRiderName || telemetry.watching.fullName;
  const activeTargetSec = riderPullSec[frontName] ?? ttt?.pullTargetSec ?? 45;
  const elapsedSec = ttt?.pullElapsedSec ?? 0;
  const remSec = Math.max(0, activeTargetSec - elapsedSec);
  const isPreRotate = Boolean(ttt?.active && remSec > 0 && remSec <= 5);
  const isRotateDue = Boolean(ttt?.active && elapsedSec >= activeTargetSec);
  const nextUpRider = useMemo(() => {
    const c = orderedPaceline.filter((r) => r.name !== frontName && !sitInRiders[r.name]);
    return c[0] ?? orderedPaceline[1] ?? null;
  }, [orderedPaceline, frontName, sitInRiders]);

  const lastBeepRef = useRef<number | null>(null);
  useEffect(() => {
    if (!audioCue || !ttt?.active) { lastBeepRef.current = null; return; }
    if (remSec <= 3 && remSec >= 0 && lastBeepRef.current !== remSec) {
      lastBeepRef.current = remSec;
      playBeep(remSec === 0 ? 1175 : 784, remSec === 0 ? 170 : 85);
    }
  }, [audioCue, ttt?.active, remSec]);

  const pullPct = Math.min(100, Math.round((elapsedSec / Math.max(1, activeTargetSec)) * 100));
  const moveRider = (name: string, dir: -1 | 1) => {
    const list = customOrder.length > 0 ? [...customOrder] : orderedPaceline.map((r) => r.name);
    for (const r of orderedPaceline) { if (!list.includes(r.name)) list.push(r.name); }
    const i = list.indexOf(name);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setCustomOrder(list);
  };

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
      className={`group relative rounded-2xl border overflow-hidden select-none ${
        standaloneWindow ? 'h-screen flex flex-col' : 'flex flex-col'
      }`}
    >
      {/* Top FS Header Bar */}
      <div
        style={{
          backgroundColor: noBg
            ? 'rgba(24, 7, 32, 0.88)'
            : hexToRgba(theme.bgColor, Math.min(100, theme.bgOpacity + 12)),
          borderColor: `${theme.borderColor}45`,
        }}
        className={`items-center justify-between border-b px-2.5 py-1.5 ${
          ''
        } ${showBar ? 'flex' : 'hidden'}`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <img src="/fs-logo.png" alt="FS" className="h-4 w-4 object-contain shrink-0" draggable={false} />
          <span className="text-[11px] font-black tracking-wider uppercase text-amber-300 truncate">
            FS TTT &amp; Squad
          </span>
        </div>

        <div className="flex items-center gap-1 no-drag shrink-0">
          <button
            type="button"
            onClick={() => updatePrefs({ voiceCallouts: !audioCue })}
            title={audioCue ? 'Voice & Rotate Beeps: ON (Click to Mute)' : 'Voice & Rotate Beeps: MUTED (Click to Unmute)'}
            className={`cursor-pointer rounded border p-1 transition ${
              audioCue
                ? 'border-[#ff1f8e]/60 bg-[#ff1f8e]/20 text-pink-200'
                : 'border-pink-500/40 bg-[#1b0924] text-zinc-400 hover:text-white'
            }`}
          >
            {audioCue ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={() => void handleExportCard()}
            title="Export Fudging Slackers Discord Race Debrief PNG Card"
            className={`cursor-pointer inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold transition ${
              cardSaved
                ? 'border-[#f97316] bg-[#f97316]/20 text-orange-200'
                : 'border-amber-400/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
            }`}
          >
            <Camera className="h-3 w-3" />
            <span>{cardSaved ? 'Saved!' : 'Card'}</span>
          </button>
          <button
            type="button"
            onClick={() => setStyleOpen((o) => !o)}
            title="Colors & Transparency"
            className="cursor-pointer rounded border border-pink-500/40 bg-[#1b0924] p-1 text-pink-200 hover:border-pink-400"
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

      {/* Mode Switcher */}
      {!isObs && (
        <div className="flex items-center gap-1 px-2.5 pt-2 no-drag">
          <button
            type="button"
            onClick={() => setSubTab('ttt')}
            className={`cursor-pointer flex-1 rounded-lg py-1 text-[11px] font-extrabold uppercase tracking-wider border transition ${
              subTab === 'ttt'
                ? 'border-pink-400 bg-pink-500/25 text-white'
                : 'border-pink-500/20 bg-black/25 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            TTT Rotation
          </button>
          <button
            type="button"
            onClick={() => setSubTab('squad')}
            className={`cursor-pointer flex-1 rounded-lg py-1 text-[11px] font-extrabold uppercase tracking-wider border transition inline-flex items-center justify-center gap-1 ${
              subTab === 'squad'
                ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                : 'border-pink-500/20 bg-black/25 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <span>🌐 Net Sync ({netSync?.connected ? netSync.peerCount : squad?.members.length ?? 0})</span>
          </button>
        </div>
      )}

      {styleOpen && (
        <div className="px-2.5 pt-2">
          <PanelAppearanceBar theme={theme} onChange={updateTheme} onReset={resetTheme} />
        </div>
      )}

      {/* TTT Pull Rotation Cockpit */}
      <TttTacticalPanel telemetry={telemetry} apiBase={apiBase} />
      {subTab === 'ttt' && (
        <div className="fs-scroll p-2.5 space-y-2 flex-1 overflow-y-auto">
          {isRotateDue ? (
            <div className="rounded-xl border border-amber-300 bg-gradient-to-r from-pink-600 to-amber-500 px-3 py-1.5 text-center text-xs font-black uppercase tracking-widest text-white animate-pulse shadow-[0_0_16px_rgba(255,31,142,0.75)] flex items-center justify-center gap-1.5">
              <Zap className="h-3.5 w-3.5 shrink-0" />
              <span>ROTATE NOW — {nextUpRider ? `${nextUpRider.name.toUpperCase()} UP!` : 'NEXT RIDER UP!'}</span>
            </div>
          ) : isPreRotate ? (
            <div className="rounded-xl border border-amber-400/80 bg-amber-500/25 px-3 py-1 text-center text-[11px] font-black uppercase tracking-wider text-amber-200">
              READY TO ROTATE IN {remSec}s — {nextUpRider ? `${nextUpRider.name} RAMPING` : 'NEXT UP'}
            </div>
          ) : null}

          <div className="rounded-xl border border-pink-500/35 bg-black/35 p-2.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-pink-300">
              <span>#1 ON THE FRONT</span>
              <span className="text-amber-300 font-mono-tabular">
                PULL #{(ttt?.rotationCount ?? 0) + 1} · {ttt?.blobSpeedKmh?.toFixed(1) ?? '0.0'} kph
              </span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-2">
              <span style={{ textShadow }} className="text-sm font-black text-white truncate">{frontName}</span>
              <span className="font-mono-tabular text-base font-black text-amber-300 shrink-0">
                {ttt?.frontRiderWkg !== null && ttt?.frontRiderWkg !== undefined ? `${ttt.frontRiderWkg.toFixed(1)} w/kg` : '—'}
              </span>
            </div>

            <div className="mt-1.5 flex items-center justify-between rounded-lg border border-pink-500/20 bg-black/35 px-2 py-1 text-[10px] font-mono-tabular">
              <span className="text-[#f97316] font-bold truncate">#2 ON DECK: {nextUpRider ? nextUpRider.name : '—'}</span>
              <span className="text-zinc-300 shrink-0">
                Draft: <strong className="text-white">{ttt?.draftAvgWkg !== null && ttt?.draftAvgWkg !== undefined ? ttt.draftAvgWkg.toFixed(1) : '—'}</strong> w/kg
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between font-mono-tabular text-xs font-bold">
              <span className={isRotateDue || isPreRotate ? 'text-amber-300' : 'text-white'}>
                {elapsedSec}s / {activeTargetSec}s {ttt?.active ? <span className="text-[10px] text-zinc-400">({remSec}s left)</span> : null}
              </span>
              <span className="text-pink-300">Spread: {ttt?.blobSpreadM ?? 0}m</span>
            </div>
            <div className="mt-1 h-2.5 w-full rounded-full bg-black/60 overflow-hidden border border-pink-500/30">
              <div
                className={`h-full rounded-full transition-all duration-300 ${isRotateDue ? 'bg-gradient-to-r from-amber-400 to-red-500' : isPreRotate ? 'bg-amber-400' : 'bg-gradient-to-r from-pink-500 via-fuchsia-500 to-amber-400'}`}
                style={{ width: `${pullPct}%` }}
              />
            </div>

            {!isObs && (
              <div className="mt-2.5 flex items-center justify-between gap-1.5 no-drag">
                <div className="flex items-center gap-1">
                  {PULL_PRESETS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => void postTtt({ pullTargetSec: sec })}
                      className={`cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-mono-tabular font-bold border ${ttt?.pullTargetSec === sec ? 'border-amber-400 bg-amber-500/25 text-amber-200' : 'border-pink-500/25 bg-black/40 text-zinc-300 hover:border-pink-400'}`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void postTtt({ active: !ttt?.active })}
                    className={`cursor-pointer inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-black uppercase border ${ttt?.active ? 'border-red-400/70 bg-red-500/20 text-red-200' : 'border-[#f97316]/70 bg-[#f97316]/20 text-orange-200'}`}
                  >
                    {ttt?.active ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    {ttt?.active ? 'Stop' : 'Start'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void postTtt({ action: 'rotate' })}
                    className="cursor-pointer inline-flex items-center gap-1 rounded-lg border border-pink-400 bg-pink-600/80 px-2.5 py-1 text-[10px] font-black uppercase text-white hover:bg-pink-500"
                  >
                    <RotateCw className="h-3 w-3" />
                    Rotate
                  </button>
                  <button
                    type="button"
                    onClick={() => { setCustomOrder([]); void postTtt({ action: 'reset' }); }}
                    title="Reset TTT Pull Counter & Order"
                    className="cursor-pointer rounded-lg border border-pink-500/30 bg-black/40 p-1 text-zinc-300 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}

            {ttt?.lastPullName && (
              <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-tabular text-zinc-400 border-t border-pink-500/15 pt-1">
                <span className="truncate">Last Pull: {ttt.lastPullName}</span>
                <span className="text-amber-200/90 shrink-0">
                  {ttt.lastPullSec}s {ttt.lastPullAvgWkg ? `@ ${ttt.lastPullAvgWkg.toFixed(1)} w/kg` : ''}
                </span>
              </div>
            )}
          </div>

          {(ttt?.droppedRiders?.length ?? 0) > 0 || (ttt?.fourthWheelGapM ?? 0) > 12 ? (
            <div className="rounded-xl border border-red-400/70 bg-red-950/60 p-2 space-y-1">
              <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-red-300">
                <span className="inline-flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Tail / 4th Wheel Gapping — Ease 0.2 W/kg</span>
                </span>
                {ttt?.fourthWheelGapM !== null && ttt?.fourthWheelGapM !== undefined && (
                  <span className="font-mono-tabular">#4: -{ttt.fourthWheelGapM}m</span>
                )}
              </div>
              {(ttt?.droppedRiders ?? []).map((d) => (
                <div key={d.name} className="flex items-center justify-between text-xs font-bold text-white">
                  <span className="truncate">{d.name}</span>
                  <span className="font-mono-tabular text-red-300">-{d.gapM}m (+{d.gapSec}s)</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-950/30 px-2.5 py-1.5 flex items-center justify-between text-[11px] font-semibold text-emerald-300">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" />
                <span>Blob Tight &amp; Together</span>
              </span>
              <span className="font-mono-tabular">
                {ttt?.fourthWheelGapM !== null && ttt?.fourthWheelGapM !== undefined
                  ? `4th Wheel: -${ttt.fourthWheelGapM}m (${ttt.fourthWheelGapSec?.toFixed(1)}s)`
                  : 'All riders within 10m'}
              </span>
            </div>
          )}

          {orderedPaceline.length > 0 && (
            <div className="rounded-xl border border-pink-500/25 bg-black/30 p-2 space-y-1">
              <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-pink-300 px-0.5">
                <span>Paceline Order ({orderedPaceline.length}/8 MAX)</span>
                <span>Pull / Gap</span>
              </div>
              {orderedPaceline.map((r, idx) => {
                const isFront = r.name === frontName;
                const isNext = nextUpRider?.name === r.name;
                const isFourth = idx === 3;
                const isSittingIn = Boolean(sitInRiders[r.name]);
                const customSec = riderPullSec[r.name];
                return (
                  <div
                    key={`${r.id}-${r.name}`}
                    className={`flex items-center justify-between gap-1.5 rounded-lg border px-2 py-1 text-[11px] ${isFront ? 'border-amber-400/70 bg-amber-500/15' : isNext ? 'border-emerald-400/50 bg-emerald-500/10' : 'border-pink-500/15 bg-black/30'}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`w-4 text-center font-mono-tabular text-[10px] font-black shrink-0 ${isFront ? 'text-amber-300' : isNext ? 'text-emerald-300' : isFourth ? 'text-pink-300' : 'text-zinc-400'}`}>
                        #{idx + 1}
                      </span>
                      <span className="font-bold text-white truncate">{r.name}</span>
                      {isFront && <span className="rounded bg-amber-400/20 border border-amber-400/60 px-1 text-[8px] font-black uppercase text-amber-200 shrink-0">PULL</span>}
                      {isNext && !isFront && <span className="rounded bg-emerald-500/20 border border-emerald-400/60 px-1 text-[8px] font-black uppercase text-emerald-200 shrink-0">NEXT</span>}
                      {isFourth && !isFront && <span className="rounded bg-pink-500/20 border border-pink-400/50 px-1 text-[8px] font-black uppercase text-pink-200 shrink-0">4TH</span>}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 font-mono-tabular">
                      {!isObs && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const cycle = [undefined, 30, 45, 60, 90];
                              const nextVal = cycle[(cycle.indexOf(customSec) + 1) % cycle.length];
                              setRiderPullSec((prev) => { const c = { ...prev }; if (nextVal === undefined) delete c[r.name]; else c[r.name] = nextVal; return c; });
                            }}
                            title="Cycle custom pull duration"
                            className="cursor-pointer rounded border border-pink-500/25 bg-black/40 px-1 py-0 text-[9px] font-bold text-amber-200 hover:border-amber-400"
                          >
                            {customSec ? `${customSec}s` : `${ttt?.pullTargetSec ?? 45}s`}
                          </button>
                          <button
                            type="button"
                            onClick={() => setSitInRiders((prev) => ({ ...prev, [r.name]: !prev[r.name] }))}
                            title="Toggle Sit-In"
                            className={`cursor-pointer rounded border px-1 py-0 text-[8px] font-black uppercase ${isSittingIn ? 'border-sky-400 bg-sky-500/25 text-sky-200' : 'border-zinc-600/50 bg-black/30 text-zinc-400 hover:text-zinc-200'}`}
                          >
                            {isSittingIn ? 'SIT' : 'IN'}
                          </button>
                          <div className="flex flex-col">
                            <button type="button" onClick={() => moveRider(r.name, -1)} className="cursor-pointer text-zinc-400 hover:text-white leading-none"><ArrowUp className="h-2.5 w-2.5" /></button>
                            <button type="button" onClick={() => moveRider(r.name, 1)} className="cursor-pointer text-zinc-400 hover:text-white leading-none"><ArrowDown className="h-2.5 w-2.5" /></button>
                          </div>
                        </>
                      )}
                      <span className="text-[10px] font-bold text-pink-200 w-11 text-right">{r.wkg !== null ? r.wkg.toFixed(1) : '—'}</span>
                      <span className="text-[10px] text-zinc-400 w-9 text-right">{r.gapFromFrontM === 0 ? '0m' : `-${r.gapFromFrontM}m`}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
{/* Live Net-Connect & FS Squad Room Tab */}
      {subTab === 'squad' && (
        <div className="fs-scroll p-2.5 space-y-2 flex-1 overflow-y-auto no-drag">
          {/* Connection Status Bar */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-pink-500/30 bg-black/45 px-2.5 py-1 text-[10px] font-bold">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  netSync?.connected
                    ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                    : netSync?.connecting
                      ? 'bg-amber-400 animate-pulse'
                      : 'bg-zinc-500'
                }`}
              />
              <span className={netSync?.connected ? 'text-emerald-300' : 'text-zinc-300'}>
                {netSync?.connected
                  ? `ONLINE · ${netSync.peerCount} PC${netSync.peerCount === 1 ? '' : 's'}${
                      netSync.latencyMs ? ` · ${netSync.latencyMs}ms` : ''
                    }`
                  : netSync?.connecting
                    ? 'CONNECTING OVER NET...'
                    : 'OFFLINE (Enter Room Code)'}
              </span>
            </span>
            {netSync?.roomCode && (
              <span className="font-mono-tabular text-amber-300">{netSync.roomCode}</span>
            )}
          </div>

          {netSync?.chaseSyncActive && (
            <div className="rounded-lg border border-emerald-400/70 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-200 text-center shadow-[0_0_12px_rgba(52,211,153,0.35)]">
              🌐 LIVE NET CHASE SYNC ACTIVE — 1Hz TARGET ↔ CHASER TIMING
            </div>
          )}

          {netSync?.lastError && !netSync.connected && (
            <div className="rounded-lg border border-red-400/50 bg-red-950/50 px-2 py-1 text-[10px] text-red-200">
              {netSync.lastError}
            </div>
          )}

          {/* Room Code + Role + Connect Controls */}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
              placeholder="FS-CHASE"
              className="flex-1 min-w-0 rounded-lg border border-pink-500/35 bg-black/50 px-2 py-1 text-xs font-mono-tabular font-bold uppercase text-white focus:border-amber-400 focus:outline-none"
            />
            <select
              value={netSync?.connected ? netSync.role : roleInput}
              onChange={(e) => {
                const nextRole = e.target.value as NetSyncRole;
                setRoleInput(nextRole);
                if (netSync?.connected || squad?.roomCode) {
                  void postSquad({ role: nextRole });
                }
              }}
              title="Your Role in this Net-Connect Room"
              className="rounded-lg border border-pink-500/35 bg-[#1a0724] px-1.5 py-1 text-[10px] font-extrabold uppercase text-amber-200 focus:border-amber-400 focus:outline-none"
            >
              <option value="squad">Squad</option>
              <option value="chaser">Chaser</option>
              <option value="target">Target</option>
              <option value="observer">DS</option>
            </select>
            <button
              type="button"
              onClick={() =>
                void postSquad({
                  roomCode: netSync?.connected || squad?.roomCode ? null : roomInput,
                  role: roleInput,
                })
              }
              className={`cursor-pointer inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-extrabold uppercase shrink-0 ${
                netSync?.connected || squad?.roomCode
                  ? 'border-red-400/70 bg-red-500/20 text-red-200'
                  : 'border-emerald-400 bg-emerald-500/25 text-emerald-200'
              }`}
            >
              <Radio className="h-3 w-3" />
              {netSync?.connected || squad?.roomCode ? 'Leave' : 'Connect'}
            </button>
          </div>

          {/* Share My Power-Up + DS Callout */}
          <div className="flex items-center justify-between gap-1 rounded-lg border border-pink-500/25 bg-black/30 px-2 py-1.5">
            <span className="text-[10px] font-bold uppercase text-pink-300">My PU:</span>
            <div className="flex items-center gap-1">
              {POWERUP_CHOICES.map((pu) => (
                <button
                  key={pu}
                  type="button"
                  onClick={() => {
                    const next = selectedPu === pu ? null : pu;
                    setSelectedPu(next);
                    void postSquad({ powerUp: next });
                  }}
                  className={`cursor-pointer rounded-full p-0.5 transition ${
                    selectedPu === pu ? 'ring-2 ring-amber-400 scale-110' : 'opacity-70 hover:opacity-100'
                  }`}
                >
                  <ZwiftPowerUpBadge id={pu} size={18} />
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-4 gap-1">
            {QUICK_CALLOUTS.map((msg) => (
              <button
                key={msg}
                type="button"
                onClick={() => void postSquad({ callout: msg })}
                className="cursor-pointer rounded border border-pink-500/35 bg-pink-500/15 py-1 text-[9px] font-black uppercase text-pink-100 hover:bg-pink-500/30"
              >
                {msg}
              </button>
            ))}
          </div>

          {/* Synced Multi-PC Roster */}
          <div className="space-y-1">
            {(squad?.members ?? []).map((m) => {
              const roleBadge =
                m.role === 'target'
                  ? 'bg-emerald-500/25 border-emerald-400/70 text-emerald-200'
                  : m.role === 'chaser'
                    ? 'bg-pink-500/25 border-pink-400/70 text-pink-200'
                    : m.role === 'observer'
                      ? 'bg-sky-500/25 border-sky-400/70 text-sky-200'
                      : 'bg-amber-500/20 border-amber-400/50 text-amber-200';
              const gapLabel =
                m.gapSec === 0
                  ? '0:00'
                  : `${m.gapSec > 0 ? '+' : '-'}${Math.floor(Math.abs(m.gapSec) / 60)}:${String(
                      Math.abs(m.gapSec) % 60
                    ).padStart(2, '0')}`;
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-pink-500/25 bg-black/45 px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate flex items-center gap-1.5">
                      <span className="truncate">{m.name}</span>
                      {m.role && (
                        <span
                          className={`rounded border px-1 py-0 text-[8px] font-black uppercase shrink-0 ${roleBadge}`}
                        >
                          {m.role === 'observer' ? 'DS' : m.role}
                        </span>
                      )}
                      {m.powerUp && (
                        <ZwiftPowerUpBadge id={m.powerUp as ZwiftPowerUpId} size={15} />
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono-tabular text-zinc-400">
                      {m.distanceKm !== undefined && (
                        <span>{formatDistanceKm(m.distanceKm, prefs.units, 2, true)}</span>
                      )}
                      {m.speedKmh !== undefined && m.speedKmh > 0 && (
                        <span>{formatSpeedKmh(m.speedKmh, prefs.units, 1, true)}</span>
                      )}
                      {m.id.startsWith('net:') && (
                        <span className={m.gapSec > 0 ? 'text-emerald-300' : 'text-pink-300'}>
                          {gapLabel}
                        </span>
                      )}
                    </div>
                    {m.callout && (
                      <div className="text-[10px] font-extrabold text-amber-300 uppercase">
                        📣 {m.callout}
                      </div>
                    )}
                  </div>
                  <div className="text-right font-mono-tabular shrink-0">
                    <div className="font-black text-pink-300">
                      {m.wkg.toFixed(1)} <span className="text-[10px] text-zinc-400">w/kg</span>
                    </div>
                    <div className="text-[10px] text-fuchsia-300">
                      {m.powerW}W · W&apos; {Math.round(m.wPrimePct)}%
                    </div>
                  </div>
                </div>
              );
            })}
            {(squad?.members.length ?? 0) === 0 && (
              <div className="py-3 text-center text-[11px] text-zinc-400">
                Enter the same Room Code on 2+ computers to sync live 1Hz Chase Race timing (Target ↔ Chaser), W&apos;bal, Power-Ups &amp; callouts over the internet.
              </div>
            )}
          </div>
        </div>
      )}

      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

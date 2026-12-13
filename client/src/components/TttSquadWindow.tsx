import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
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
import type { ChaseTelemetry } from '../types';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  CornerResizeGrip,
  useWindowContextMenu,
  WindowContextMenu,
} from './WindowContextMenu';
import { ZwiftPowerUpBadge, type ZwiftPowerUpId } from './ZwiftPowerUps';
import { exportDiscordRaceCard } from '../utils/discordCard';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  usePanelTheme,
} from '../utils/panelTheme';

interface TttSquadWindowProps {
  telemetry: ChaseTelemetry;
  apiBase: string;
  standaloneWindow?: boolean;
  onClose?: () => void;
}

const PULL_PRESETS = [30, 45, 60, 90] as const;
const QUICK_CALLOUTS = ['HOLD PACE', 'ROTATE!', 'EASE -0.2', 'ALL OUT!'] as const;
const POWERUP_CHOICES: ZwiftPowerUpId[] = ['aero', 'feather', 'draft', 'anvil', 'ghost'];

export const TttSquadWindow: React.FC<TttSquadWindowProps> = ({
  telemetry,
  apiBase,
  standaloneWindow = false,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [styleOpen, setStyleOpen] = useState(false);
  const [subTab, setSubTab] = useState<'ttt' | 'squad'>('ttt');
  const [roomInput, setRoomInput] = useState(telemetry.squad?.roomCode || 'FS-SQUAD');
  const [selectedPu, setSelectedPu] = useState<ZwiftPowerUpId | null>(null);
  const [cardSaved, setCardSaved] = useState(false);
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const ctxMenu = useWindowContextMenu();
  const base = (apiBase || window.location.origin).replace(/\/$/, '');

  const { theme, updateTheme, resetTheme } = usePanelTheme('ttt', {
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
  const noBg = theme.bgOpacity <= 1;
  const textShadow = getReadableTextShadow(theme.bgOpacity);
  const hideHeader = isObs || (theme.autoHideHeader && !styleOpen);

  const postTtt = async (body: Record<string, unknown>) => {
    try {
      await fetch(`${base}/api/ttt/config`, {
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
      await fetch(`${base}/api/squad/room`, {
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

  const pullPct = ttt
    ? Math.min(100, Math.round((ttt.pullElapsedSec / Math.max(1, ttt.pullTargetSec)) * 100))
    : 0;

  return (
    <div
      onContextMenu={ctxMenu.onContextMenu}
      style={{
        opacity: theme.windowOpacity,
        backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity),
        borderColor: theme.showBorders ? `${theme.borderColor}99` : 'transparent',
        boxShadow: noBg ? 'none' : `0 0 24px ${theme.borderColor}35`,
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
          standaloneWindow && isElectron ? 'drag-region' : ''
        } ${hideHeader ? 'hidden group-hover:flex' : 'flex'}`}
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
            onClick={() => void handleExportCard()}
            title="Export Fudging Slackers Discord Race Debrief PNG Card"
            className={`cursor-pointer inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold transition ${
              cardSaved
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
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
            className={`cursor-pointer flex-1 rounded-lg py-1 text-[11px] font-extrabold uppercase tracking-wider border transition ${
              subTab === 'squad'
                ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                : 'border-pink-500/20 bg-black/25 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            FS Squad ({squad?.members.length ?? 0})
          </button>
        </div>
      )}

      {styleOpen && (
        <div className="px-2.5 pt-2">
          <PanelAppearanceBar theme={theme} onChange={updateTheme} onReset={resetTheme} />
        </div>
      )}

      {/* TTT Pull Rotation Body */}
      {subTab === 'ttt' && (
        <div className="p-2.5 space-y-2.5 flex-1 overflow-y-auto">
          {/* Rotate Banner */}
          {ttt?.rotateNow && (
            <div className="rounded-xl border border-amber-300 bg-gradient-to-r from-pink-600 to-amber-500 px-3 py-1.5 text-center text-xs font-black uppercase tracking-widest text-white animate-pulse shadow-[0_0_16px_rgba(255,31,142,0.75)]">
              ⚡ ROTATE NOW — NEXT RIDER UP!
            </div>
          )}

          {/* Active Puller Card */}
          <div className="rounded-xl border border-pink-500/35 bg-black/35 p-2.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-pink-300">
              <span>ON THE FRONT</span>
              <span className="text-amber-300 font-mono-tabular">
                PULL #{(ttt?.rotationCount ?? 0) + 1}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span
                style={{ textShadow }}
                className="text-sm font-black text-white truncate"
              >
                {ttt?.frontRiderName || telemetry.watching.fullName}
              </span>
              <span className="font-mono-tabular text-base font-black text-amber-300 shrink-0">
                {ttt?.frontRiderWkg !== null && ttt?.frontRiderWkg !== undefined
                  ? `${ttt.frontRiderWkg.toFixed(1)} w/kg`
                  : '—'}
              </span>
            </div>

            {/* Pull Timer Bar */}
            <div className="mt-2 flex items-center justify-between font-mono-tabular text-xs font-bold">
              <span className={ttt?.rotateNow ? 'text-amber-300' : 'text-white'}>
                {ttt?.pullElapsedSec ?? 0}s / {ttt?.pullTargetSec ?? 45}s
              </span>
              <span className="text-pink-300">
                Blob Spread: {ttt?.blobSpreadM ?? 0}m
              </span>
            </div>
            <div className="mt-1 h-2.5 w-full rounded-full bg-black/60 overflow-hidden border border-pink-500/30">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  ttt?.rotateNow
                    ? 'bg-gradient-to-r from-amber-400 to-red-500'
                    : 'bg-gradient-to-r from-pink-500 via-fuchsia-500 to-amber-400'
                }`}
                style={{ width: `${pullPct}%` }}
              />
            </div>

            {/* Pull Target Presets + Start / Rotate Controls */}
            {!isObs && (
              <div className="mt-2.5 flex items-center justify-between gap-1.5 no-drag">
                <div className="flex items-center gap-1">
                  {PULL_PRESETS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => void postTtt({ pullTargetSec: sec })}
                      className={`cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-mono-tabular font-bold border ${
                        ttt?.pullTargetSec === sec
                          ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                          : 'border-pink-500/25 bg-black/40 text-zinc-300 hover:border-pink-400'
                      }`}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void postTtt({ active: !ttt?.active })}
                    className={`cursor-pointer inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-black uppercase border ${
                      ttt?.active
                        ? 'border-red-400/70 bg-red-500/20 text-red-200'
                        : 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                    }`}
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
                </div>
              </div>
            )}
          </div>

          {/* Dropped Rider Alert Box */}
          {(ttt?.droppedRiders?.length ?? 0) > 0 ? (
            <div className="rounded-xl border border-red-400/70 bg-red-950/60 p-2 space-y-1">
              <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-red-300">
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Tail Dropping — Ease 0.2 W/kg</span>
              </div>
              {ttt!.droppedRiders.map((d) => (
                <div
                  key={d.name}
                  className="flex items-center justify-between text-xs font-bold text-white"
                >
                  <span className="truncate">{d.name}</span>
                  <span className="font-mono-tabular text-red-300">
                    -{d.gapM}m (+{d.gapSec}s)
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-950/30 px-2.5 py-1.5 flex items-center justify-between text-[11px] font-semibold text-emerald-300">
              <span className="inline-flex items-center gap-1.5">
                <Users className="h-3.5 w-3.5" />
                Blob Tight &amp; Together
              </span>
              <span className="font-mono-tabular">All riders within 10m</span>
            </div>
          )}
        </div>
      )}

      {/* FS Squad Room Tab */}
      {subTab === 'squad' && (
        <div className="p-2.5 space-y-2 flex-1 overflow-y-auto no-drag">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
              placeholder="FS-RACE1"
              className="flex-1 rounded-lg border border-pink-500/35 bg-black/50 px-2.5 py-1 text-xs font-mono-tabular font-bold uppercase text-white focus:border-amber-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void postSquad({ roomCode: squad?.roomCode ? null : roomInput })}
              className={`cursor-pointer inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-extrabold uppercase ${
                squad?.roomCode
                  ? 'border-red-400/70 bg-red-500/20 text-red-200'
                  : 'border-amber-400 bg-amber-500/25 text-amber-200'
              }`}
            >
              <Radio className="h-3 w-3" />
              {squad?.roomCode ? 'Leave' : 'Join'}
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

          {/* Synced Squad Roster */}
          <div className="space-y-1">
            {(squad?.members ?? []).map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-pink-500/25 bg-black/40 px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-white truncate flex items-center gap-1.5">
                    <span>{m.name}</span>
                    {m.powerUp && (
                      <ZwiftPowerUpBadge id={m.powerUp as ZwiftPowerUpId} size={15} />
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
                  <div className="text-[10px] text-fuchsia-300">W&apos; {Math.round(m.wPrimePct)}%</div>
                </div>
              </div>
            ))}
            {(squad?.members.length ?? 0) === 0 && (
              <div className="py-3 text-center text-[11px] text-zinc-400">
                Join a room code above to sync live W&apos;bal, Power-Ups &amp; DS callouts across your squad.
              </div>
            )}
          </div>
        </div>
      )}

      <WindowContextMenu
        menu={ctxMenu.menu}
        title="FS TTT & Squad"
        panelId="ttt"
        styleOpen={styleOpen}
        onToggleStyle={() => setStyleOpen((o) => !o)}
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

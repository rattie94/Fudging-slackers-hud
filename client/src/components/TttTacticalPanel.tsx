import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChaseTelemetry, TttPacelineRider } from '../types';
import { readGlobalHudPrefs, useGlobalHudPrefs } from '../utils/panelTheme';
import { apiFetch } from '../utils/apiClient';

const e = React.createElement;

function wheelLabel(pos: number, full = true): string {
  const m100 = pos % 100;
  const suf = m100 >= 11 && m100 <= 13 ? 'TH' : pos % 10 === 1 ? 'ST' : pos % 10 === 2 ? 'ND' : pos % 10 === 3 ? 'RD' : 'TH';
  return full ? `${pos}${suf} WHEEL` : `${pos}${suf}`;
}

function fmtMMSS(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec) || sec <= 0) return '--:--';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export const TttTacticalPanel: React.FC<{ telemetry: ChaseTelemetry; apiBase: string }> = ({ telemetry, apiBase }) => {
  const base = (apiBase || window.location.origin).replace(/\/$/, '');
  const ttt = telemetry.ttt;
  const squad = telemetry.squad;
  const netSync = telemetry.netSync;
  const myName = telemetry.watching.fullName;

  const [openCfg, setOpenCfg] = useState(false);
  const { prefs, updatePrefs } = useGlobalHudPrefs();
  const voiceOn = prefs.voiceCallouts;
  const [filterMode, setFilterMode] = useState<'tag' | 'netsync' | 'all'>('tag');
  const [clubTag, setClubTag] = useState('(FS)');
  const [excluded, setExcluded] = useState<Record<string, boolean>>({});
  const [order, setOrder] = useState<string[]>(Array.of());
  const [sitIn, setSitIn] = useState<Record<string, boolean>>({});
  const [pullSec, setPullSec] = useState<Record<string, number>>({});
  const [targetWkg, setTargetWkg] = useState(4.2);
  const [gradeScale, setGradeScale] = useState(true);
  const [scoringWheel, setScoringWheel] = useState<2 | 3 | 4 | 5>(4);
  const [targetMin, setTargetMin] = useState(35);
  const [gateTime, setGateTime] = useState('');

  const spokenRef = useRef({ txt: '', ts: 0 });
  useEffect(() => {
    if (!voiceOn) {
      try { window.speechSynthesis?.cancel(); } catch {}
    }
  }, [voiceOn]);
  const speak = useCallback((txt: string, force = false) => {
    if (!voiceOn || !readGlobalHudPrefs().voiceCallouts || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const now = Date.now();
    if (!force && spokenRef.current.txt === txt && now - spokenRef.current.ts < 6500) return;
    spokenRef.current = { txt, ts: now };
    try { window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(txt); u.rate = 1.12; window.speechSynthesis.speak(u); } catch {}
  }, [voiceOn]);

  const postTtt = useCallback(async (body: Record<string, unknown>) => {
    try { await apiFetch(`${base}/api/ttt/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch {}
  }, [base]);

  const broadcastSync = useCallback(async (nextOrder = order, nextSit = sitIn, nextPull = pullSec, nextTgt = targetWkg, nextScw = scoringWheel) => {
    if (!netSync?.connected) return;
    try { await apiFetch(`${base}/api/squad/room`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callout: `TTT_SYNC:${JSON.stringify({ order: nextOrder, sit: nextSit, pull: nextPull, tgt: nextTgt, scw: nextScw })}` }) }); } catch {}
  }, [base, netSync?.connected, order, sitIn, pullSec, targetWkg, scoringWheel]);

  useEffect(() => {
    for (const m of squad?.members ?? Array.of()) {
      if (!m.callout?.startsWith('TTT_SYNC:')) continue;
      try { const p = JSON.parse(m.callout.slice(9)); if (p.order) setOrder(p.order); if (p.sit) setSitIn(p.sit); if (p.pull) setPullSec(p.pull); if (p.tgt) setTargetWkg(p.tgt); if (p.scw) setScoringWheel(p.scw); } catch {}
    }
  }, [squad?.members]);
  const wbalMap = useMemo(() => { const m = new Map<string, number>(); m.set(myName, telemetry.tactical?.wPrimePct ?? 100); for (const sm of squad?.members ?? Array.of()) m.set(sm.name, sm.wPrimePct); return m; }, [myName, telemetry.tactical?.wPrimePct, squad?.members]);
  useEffect(() => { wbalMap.forEach((wb, name) => { if (wb < 25 && !sitIn[name]) setSitIn((prev) => ({ ...prev, [name]: true })); }); }, [wbalMap, sitIn]);

  const paceline = useMemo(() => {
    const raw = ttt?.paceline ?? Array.of();
    const tagL = clubTag.trim().toLowerCase();
    const netNames = new Set((squad?.members ?? Array.of()).map((m) => m.name.toLowerCase()));
    const filtered = raw.filter((r) => {
      if (excluded[r.name]) return false;
      if (r.name === myName || r.isWatching) return true;
      if (filterMode === 'netsync') return netNames.size === 0 || netNames.has(r.name.toLowerCase()) || Boolean(r.isSquad);
      if (filterMode === 'tag' && tagL) return r.name.toLowerCase().includes(tagL) || Boolean(r.isSquad);
      return true;
    });
    if (order.length === 0) return filtered.slice(0, 8);
    const rank = new Map(order.map((n, i) => Array.of<string | number>(n, i) as [string, number]));
    return Array.from(filtered).sort((a, b) => (rank.get(a.name) ?? 999) - (rank.get(b.name) ?? 999)).slice(0, 8);
  }, [ttt?.paceline, clubTag, squad?.members, excluded, myName, filterMode, order]);

  const activeFront = paceline.find((r) => !sitIn[r.name]) ?? paceline.at(0) ?? null;
  const frontName = activeFront?.name || ttt?.frontRiderName || myName;
  const targetSec = pullSec[frontName] ?? ttt?.pullTargetSec ?? 45;
  const elapsedSec = ttt?.pullElapsedSec ?? 0;
  const remSec = Math.max(0, targetSec - elapsedSec);
  const isPre = Boolean(ttt?.active && remSec > 0 && remSec <= 5);
  const isDue = Boolean(ttt?.active && elapsedSec >= targetSec);
  const nextIdx = paceline.findIndex((r) => r.name !== frontName && !sitIn[r.name]);
  const nextRider = nextIdx >= 0 ? paceline.at(nextIdx) ?? null : paceline.at(1) ?? null;
  const nextWheel = wheelLabel(nextIdx >= 0 ? nextIdx + 1 : 2, true);
  const myIdx = paceline.findIndex((r) => r.name === myName || r.isWatching);
  const myPos = myIdx >= 0 ? myIdx + 1 : 1;
  const isLast = myPos === paceline.length && paceline.length > 1;
  const grade = telemetry.route?.gradePct ?? telemetry.watching.state.grade ?? 0;
  const isClimb = grade >= 4.0;
  const effWkg = gradeScale ? Number((targetWkg + Math.max(-0.4, Math.min(1.2, grade * 0.12))).toFixed(2)) : targetWkg;
  const myW = telemetry.watching.state.power ?? 0;
  const myWkg = (telemetry.watching.weightKg ?? 75) > 0 ? myW / (telemetry.watching.weightKg ?? 75) : 0;
  const myDraft = telemetry.watching.state.draft ?? 0;
  const [hotSec, setHotSec] = useState(0);
  useEffect(() => { if (myPos === 1 && myWkg - effWkg > 0.35 && myW > 100) setHotSec((s) => s + 1); else setHotSec(0); }, [myPos, myWkg, effWkg, myW, elapsedSec]);
  const isHot = hotSec >= 2;
  const scIdx = Math.min(Math.max(0, paceline.length - 1), scoringWheel - 1);
  const scRider: TttPacelineRider | null = paceline.at(scIdx) ?? null;
  const scLabel = wheelLabel(scIdx + 1, true);
  const scLoss = Boolean(scRider && scoringWheel > 1 && ((scRider.gapFromFrontM ?? 0) > 10 || (scRider.isWatching && myDraft <= 0 && myW > 90)));

  const [gateSec, setGateSec] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (gateTime && /^\d{1,2}:\d{2}(:\d{2})?$/.test(gateTime.trim())) {
        const p = gateTime.trim().split(':').map(Number);
        const now = new Date();
        const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate(), p.at(0) ?? 0, p.at(1) ?? 0, p.at(2) ?? 0).getTime() - now.getTime()) / 1000);
        setGateSec(diff >= -2 && diff <= 30 ? diff : null);
      } else if (telemetry.derived.chaserCountdownSec !== null && telemetry.derived.chaserCountdownSec >= -2 && telemetry.derived.chaserCountdownSec <= 30) {
        setGateSec(Math.round(telemetry.derived.chaserCountdownSec));
      } else setGateSec(null);
    }, 500);
    return () => window.clearInterval(id);
  }, [gateTime, telemetry.derived.chaserCountdownSec]);

  useEffect(() => {
    if (gateSec !== null && gateSec >= 0 && gateSec <= 10 && (gateSec === 10 || gateSec <= 5)) speak(gateSec === 0 ? 'Launch!' : String(gateSec), true);
    else if (isHot) speak(`Too hot, ease ${(myWkg - effWkg).toFixed(1)} watts per kilo`);
    else if (scLoss) speak(`${scLabel.toLowerCase()} gapping`);
    else if (isDue) speak(nextRider ? `Rotate! ${nextRider.name.split(' ').at(0)} up` : 'Rotate now!');
    else if (isPre && remSec === 5) speak(nextRider ? `5 seconds, ${nextRider.name.split(' ').at(0)} ${nextWheel.toLowerCase()}` : '5 seconds');
  }, [gateSec, isHot, myWkg, effWkg, scLoss, scLabel, isDue, isPre, remSec, nextRider, nextWheel, speak]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'r') { void postTtt({ action: 'rotate' }); speak('Rotate now', true); }
      if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 's') { setSitIn((prev) => { const next = { ...prev, [myName]: !prev[myName] }; void broadcastSync(order, next); speak(next[myName] ? 'Sitting in' : 'Back in rotation', true); return next; }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [postTtt, speak, myName, broadcastSync, order]);

  let bannerCls = 'border-[#ff1f8e]/70 bg-[#ff1f8e]/20 text-pink-100';
  let bannerTxt = myPos === 1 ? `1ST WHEEL (FRONT) — HOLD ${effWkg.toFixed(1)} W/KG (${remSec}s)` : `${wheelLabel(myPos, true)} — IN DRAFT (${myDraft}W)`;
  if (gateSec !== null && gateSec >= -1 && gateSec <= 15) { bannerCls = gateSec <= 5 ? 'border-red-300 bg-red-600/85 text-white animate-pulse' : 'border-amber-300 bg-amber-500/30 text-amber-100'; bannerTxt = gateSec <= 0 ? 'GO! LAUNCH — SMOOTH ACCELERATION!' : `WTRL START GATE IN ${gateSec}s — GET READY!`; }
  else if (isHot) { bannerCls = 'border-red-300 bg-red-600/85 text-white animate-pulse'; bannerTxt = `TOO HOT — EASE ${(myWkg - effWkg).toFixed(1)} W/KG NOW!`; }
  else if (isClimb) { bannerCls = 'border-[#f97316] bg-[#f97316]/25 text-orange-100'; bannerTxt = `CLIMB BLOB (${grade.toFixed(1)}%) — HOLD STEADY W/KG TOGETHER`; }
  else if (myPos === 1 && (remSec <= 3 || isDue)) { bannerCls = 'border-amber-300 bg-amber-500/30 text-amber-100'; bannerTxt = `EASE -0.6 W/KG — LET ${nextWheel} THROUGH`; }
  else if ((myPos === 2 || myPos === 3) && isPre) { bannerCls = 'border-amber-300 bg-amber-500/30 text-amber-100'; bannerTxt = `${wheelLabel(myPos, true)} — SMOOTH TAKEOVER: HOLD ${effWkg.toFixed(1)} W/KG (NO SURGE!)`; }
  else if (isLast && myDraft < 18 && myW > 80) { bannerCls = 'border-red-300 bg-red-600/85 text-white animate-pulse'; bannerTxt = 'SWEEP — DRAFT DROPPING, CLOSE 2M NOW!'; }
  else if (sitIn[myName]) { bannerCls = 'border-[#f97316] bg-[#f97316]/25 text-orange-100'; bannerTxt = 'SITTING IN — RECOVER IN DRAFT (CTRL+SHIFT+S)'; }

  const avgSpd = ttt?.blobSpeedKmh || telemetry.watching.state.speed || 0;
  const remKm = telemetry.route?.remainingKm ?? telemetry.config.courseKm ?? 0;
  const etaSec = avgSpd > 5 ? (telemetry.watching.state.elapsedSec ?? 0) + (remKm / avgSpd) * 3600 : null;
  const deltaSec = etaSec !== null ? Math.round(etaSec - targetMin * 60) : null;
  const meterPct = Math.min(100, Math.max(6, Math.round((myWkg / Math.max(1, effWkg)) * 75)));
  const meterCol = isHot ? 'bg-red-500' : Math.abs(myWkg - effWkg) > 0.25 ? 'bg-[#f97316]' : 'bg-[#ff1f8e]';

  return e('div', { className: 'px-2.5 pt-2 space-y-1.5 no-drag' },
    e('div', { className: `rounded-xl border px-2.5 py-1.5 text-center text-[11px] font-black uppercase tracking-wider ${bannerCls}` }, bannerTxt),
    e('div', { className: 'rounded-xl border border-pink-500/30 bg-black/40 p-2 space-y-1.5' },
      e('div', { className: 'flex items-center justify-between text-[10px] font-mono-tabular font-bold' },
        e('span', { className: 'text-zinc-300' }, `PACE: ${myWkg.toFixed(2)} / ${effWkg.toFixed(2)} w/kg`),
        e('div', { className: 'flex items-center gap-1.5' },
          e('span', { className: 'text-pink-300' }, `${nextWheel}: ${nextRider ? nextRider.name.split(' ').at(0) : '—'}`),
          e('button', { type: 'button', onClick: () => updatePrefs({ voiceCallouts: !voiceOn }), title: voiceOn ? 'Mute Voice Callouts' : 'Enable Voice Callouts', className: `cursor-pointer rounded border px-1.5 py-0.5 text-[9px] font-black ${voiceOn ? 'border-[#ff1f8e]/80 bg-[#ff1f8e]/20 text-pink-200' : 'border-zinc-600 bg-black/50 text-zinc-400'}` }, voiceOn ? 'VOICE ON' : 'MUTED'),
          e('button', { type: 'button', onClick: () => setOpenCfg((o) => !o), className: 'cursor-pointer rounded border border-amber-400/70 bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-black text-amber-200' }, openCfg ? 'HIDE TTT' : 'TTT CFG')
        )
      ),
      e('div', { className: 'h-2 w-full rounded-full bg-black/70 overflow-hidden border border-white/10' }, e('div', { className: `h-full rounded-full transition-all duration-200 ${meterCol}`, style: { width: `${meterPct}%` } })),
      e('div', { className: 'grid grid-cols-2 gap-1.5 text-[10px] font-mono-tabular' },
        e('div', { className: `rounded-lg border px-2 py-1 ${scLoss ? 'border-red-400 bg-red-950/70 text-red-100 animate-pulse' : 'border-[#f97316]/45 bg-[#f97316]/15 text-orange-100'}` }, e('div', { className: 'text-[8.5px] font-black uppercase' }, `${scLabel} (SCORING)`), e('div', { className: 'font-bold truncate' }, scRider ? `${scRider.name.split(' ').at(0)} · -${scRider.gapFromFrontM}m` : 'Waiting')),
        e('div', { className: 'rounded-lg border border-pink-500/25 bg-black/35 px-2 py-1 text-white' }, e('div', { className: 'text-[8.5px] font-black uppercase text-pink-300' }, `ETA VS ${targetMin}M TGT`), e('div', { className: 'font-bold' }, etaSec !== null ? `${fmtMMSS(etaSec)} (${deltaSec !== null && deltaSec > 0 ? `+${deltaSec}s` : `${deltaSec}s`})` : '--:--'))
      ),
      openCfg ? e('div', { className: 'pt-1.5 border-t border-pink-500/25 grid grid-cols-2 gap-1.5 text-[10px]' },
        e('label', { className: 'flex flex-col text-zinc-300 font-bold' }, 'FILTER', e('select', { value: filterMode, onChange: (ev: React.ChangeEvent<HTMLSelectElement>) => setFilterMode(ev.target.value as 'tag' | 'netsync' | 'all'), className: 'rounded border border-pink-500/35 bg-black/60 px-1 py-0.5 text-white' }, e('option', { value: 'tag' }, `Club Tag (${clubTag})`), e('option', { value: 'netsync' }, 'Net-Sync Squad'), e('option', { value: 'all' }, 'All Nearby'))),
        e('label', { className: 'flex flex-col text-zinc-300 font-bold' }, 'CLUB TAG', e('input', { value: clubTag, onChange: (ev: React.ChangeEvent<HTMLInputElement>) => setClubTag(ev.target.value), className: 'rounded border border-pink-500/35 bg-black/60 px-1.5 py-0.5 text-white' })),
        e('label', { className: 'flex flex-col text-zinc-300 font-bold' }, 'TARGET W/KG', e('input', { type: 'number', step: '0.1', value: targetWkg, onChange: (ev: React.ChangeEvent<HTMLInputElement>) => { const v = Number(ev.target.value) || 4.0; setTargetWkg(v); void broadcastSync(order, sitIn, pullSec, v, scoringWheel); }, className: 'rounded border border-pink-500/35 bg-black/60 px-1.5 py-0.5 text-amber-300' })),
        e('label', { className: 'flex flex-col text-zinc-300 font-bold' }, 'SCORING WHEEL', e('select', { value: scoringWheel, onChange: (ev: React.ChangeEvent<HTMLSelectElement>) => { const v = Number(ev.target.value) as 2 | 3 | 4 | 5; setScoringWheel(v); void broadcastSync(order, sitIn, pullSec, targetWkg, v); }, className: 'rounded border border-pink-500/35 bg-black/60 px-1 py-0.5 text-white' }, e('option', { value: 2 }, '2nd Wheel (Pairs)'), e('option', { value: 3 }, '3rd Wheel'), e('option', { value: 4 }, '4th Wheel (WTRL)'), e('option', { value: 5 }, '5th Wheel'))),
        e('label', { className: 'flex flex-col text-zinc-300 font-bold' }, 'TARGET MIN', e('input', { type: 'number', value: targetMin, onChange: (ev: React.ChangeEvent<HTMLInputElement>) => setTargetMin(Number(ev.target.value) || 35), className: 'rounded border border-pink-500/35 bg-black/60 px-1.5 py-0.5 text-white' })),
        e('label', { className: 'flex flex-col text-zinc-300 font-bold' }, 'GATE (HH:MM:SS)', e('input', { value: gateTime, placeholder: '19:34:00', onChange: (ev: React.ChangeEvent<HTMLInputElement>) => setGateTime(ev.target.value), className: 'rounded border border-pink-500/35 bg-black/60 px-1.5 py-0.5 text-white' })),
        e('div', { className: 'col-span-2 flex gap-1.5 pt-1' },
          e('button', { type: 'button', onClick: () => setGradeScale((g) => !g), className: `flex-1 cursor-pointer rounded border py-1 font-black ${gradeScale ? 'border-[#f97316] bg-[#f97316]/20 text-orange-200' : 'border-zinc-600 text-zinc-400'}` }, `Grade Scale: ${gradeScale ? 'ON' : 'OFF'}`),
          e('button', { type: 'button', onClick: () => updatePrefs({ voiceCallouts: !voiceOn }), className: `flex-1 cursor-pointer rounded border py-1 font-black ${voiceOn ? 'border-[#ff1f8e] bg-[#ff1f8e]/20 text-pink-200' : 'border-zinc-600 text-zinc-400'}` }, `Voice: ${voiceOn ? 'ON' : 'OFF'}`)
        ),
        e('div', { className: 'col-span-2 flex flex-wrap gap-1 pt-1' }, ...paceline.map((r, i) => e('button', { key: r.name, type: 'button', onClick: () => { const next = { ...sitIn, [r.name]: !sitIn[r.name] }; setSitIn(next); void broadcastSync(order, next); }, onContextMenu: (ev: React.MouseEvent) => { ev.preventDefault(); setExcluded((p) => ({ ...p, [r.name]: true })); }, className: `cursor-pointer rounded border px-1.5 py-0.5 text-[9px] font-bold ${sitIn[r.name] ? 'border-[#f97316] bg-[#f97316]/25 text-orange-200' : 'border-pink-500/30 bg-black/50 text-white'}` }, `${i + 1}. ${r.name.split(' ').at(0)} ${sitIn[r.name] ? '(SIT)' : ''}`)))
      ) : null
    )
  );
};
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic, MicOff, Plus, Send, Settings, Trash2, Volume2, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { hexToRgba, usePanelTheme } from '../utils/panelTheme';

export interface VoiceMacroCommand {
  id: string;
  phrase: string;
  shortcut: string;
  category: 'Ride Leader' | 'Sprints' | 'Promo' | 'Custom';
  voiceEnabled: boolean;
  sentence: string;
}

const SHARED_PROMO: VoiceMacroCommand[] = [
  { id: 'club', phrase: 'Club', shortcut: 'C', category: 'Promo', voiceEnabled: true, sentence: 'Anybody interested in joining our club check us out on companion app, discord or facebook Fudging Slackers.' },
  { id: 'discord', phrase: 'Discord', shortcut: 'D', category: 'Promo', voiceEnabled: true, sentence: 'All welcome on our discord voice social channel. Come in and say hi dont be shy.' },
];

const RIDE_PROFILES: Record<'Sunride' | 'Watts Up Wednesday' | 'Break For Biscuits', VoiceMacroCommand[]> = {
  'Sunride': [
    { id: 'gm', phrase: 'Good morning', shortcut: 'G', category: 'Ride Leader', voiceEnabled: true, sentence: 'Good morning afternoon or evening. Welcome to our Sunride ride.' },
    { id: 'avg', phrase: 'Average', shortcut: 'P', category: 'Ride Leader', voiceEnabled: true, sentence: 'The average pace for the ride will be between 2.2-2.5' },
    { id: 'red', phrase: 'Red', shortcut: 'R', category: 'Ride Leader', voiceEnabled: true, sentence: 'Great job as always by our red beacon.' },
    { id: 'zappy', phrase: 'Zappy', shortcut: 'Z', category: 'Ride Leader', voiceEnabled: true, sentence: 'The fence is very zappy and bites be warned lol' },
    { id: 'warn10', phrase: '10', shortcut: 'F', category: 'Ride Leader', voiceEnabled: true, sentence: '10 second warning before the zappy fence goes back up' },
    { id: 'gogogo', phrase: 'Go Go Go', shortcut: 'O', category: 'Ride Leader', voiceEnabled: true, sentence: 'Go Go Go please fall back to the ride leader after.' },
    { id: 'sprints', phrase: 'Sprints', shortcut: 'S', category: 'Sprints', voiceEnabled: true, sentence: 'I will call sprints from 500 meters out NO power ups to be used!!' },
    { id: 'm500', phrase: '500', shortcut: '5', category: 'Sprints', voiceEnabled: true, sentence: 'Sprint incoming 500 meters no power ups to be used!!' },
    { id: 'm300', phrase: '300', shortcut: '3', category: 'Sprints', voiceEnabled: true, sentence: '300 meters' },
    { id: 'm200', phrase: '200', shortcut: '2', category: 'Sprints', voiceEnabled: true, sentence: '200 meters' },
    { id: 'm100', phrase: '100', shortcut: '1', category: 'Sprints', voiceEnabled: true, sentence: '100 meters' },
    ...SHARED_PROMO,
    { id: 'enjoy', phrase: 'Enjoy', shortcut: 'E', category: 'Promo', voiceEnabled: true, sentence: 'Enjoy your weekend folks and thanks for joining.' },
    { id: 'bye', phrase: 'Bye', shortcut: 'B', category: 'Promo', voiceEnabled: true, sentence: 'Goodbye and thanks for joining.' },
  ],
  'Watts Up Wednesday': [
    { id: 'gm-wuw', phrase: 'Good morning', shortcut: 'G', category: 'Ride Leader', voiceEnabled: true, sentence: 'Good morning afternoon or evening. Welcome to our Watts Up Wednesday ride.' },
    { id: 'avg-wuw', phrase: 'Average', shortcut: 'P', category: 'Ride Leader', voiceEnabled: true, sentence: 'The average pace to the ride will be between 2.7-3.0wkg' },
    { id: 'warn10-wuw', phrase: '10', shortcut: 'F', category: 'Ride Leader', voiceEnabled: true, sentence: '10 second warning before the zappy fence goes back up' },
    { id: 'red-wuw', phrase: 'Red', shortcut: 'R', category: 'Ride Leader', voiceEnabled: true, sentence: 'Great job as always by our red beacon.' },
    { id: 'zappy-wuw', phrase: 'Zappy', shortcut: 'Z', category: 'Ride Leader', voiceEnabled: true, sentence: 'The fence is very zappy and bites be warned lol' },
    ...SHARED_PROMO,
    { id: 'enjoy-wuw', phrase: 'Enjoy', shortcut: 'E', category: 'Promo', voiceEnabled: true, sentence: 'Enjoy the rest of your week folks and thanks for joining.' },
    { id: 'bye-wuw', phrase: 'Bye', shortcut: 'B', category: 'Promo', voiceEnabled: true, sentence: 'Goodbye and thanks for joining.' },
  ],
  'Break For Biscuits': [
    { id: 'gm-bfb', phrase: 'Good morning', shortcut: 'G', category: 'Ride Leader', voiceEnabled: true, sentence: 'Good morning afternoon or evening. Welcome to our Break for Biscuits recovery ride push as hard or as little as you like.' },
    ...SHARED_PROMO,
    { id: 'enjoy-bfb', phrase: 'Enjoy', shortcut: 'E', category: 'Promo', voiceEnabled: true, sentence: 'Enjoy the rest of your week folks and thanks for joining.' },
    { id: 'bye-bfb', phrase: 'Bye', shortcut: 'B', category: 'Promo', voiceEnabled: true, sentence: 'Goodbye and thanks for joining.' },
  ],
};

type RideProfileName = keyof typeof RIDE_PROFILES;
const STORAGE_KEY = 'fs_hud_voiceattack_profiles_v2';export const VoiceAttackWindow: React.FC<{
  telemetry: ChaseTelemetry;
  apiBase: string;
  standaloneWindow?: boolean;
  onSendAction?: (action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset', deltaSec?: number) => Promise<void>;
  onClose?: () => void;
}> = ({ telemetry, apiBase, standaloneWindow = false, onSendAction, onClose }) => {
  const { theme, resetTheme } = usePanelTheme('voice', {
    bgColor: '#120616',
    bgOpacity: 94,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeProfile, setActiveProfile] = useState<RideProfileName>('Sunride');
  const [profileMap, setProfileMap] = useState<Record<RideProfileName, VoiceMacroCommand[]>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object' && Array.isArray(p['Sunride'])) return { ...RIDE_PROFILES, ...p };
      }
    } catch {}
    return RIDE_PROFILES;
  });
  const commands = profileMap[activeProfile] ?? RIDE_PROFILES['Sunride'];
  const setCommands = useCallback((updater: (prev: VoiceMacroCommand[]) => VoiceMacroCommand[]) => {
    setProfileMap((prev) => ({ ...prev, [activeProfile]: updater(prev[activeProfile] ?? []) }));
  }, [activeProfile]);

  const [catFilter, setCatFilter] = useState<'All' | 'Ride Leader' | 'Sprints' | 'Promo' | 'Custom'>('All');
  const [listening, setListening] = useState(false);
  const [wakeWord, setWakeWord] = useState('');
  const [chatKey, setChatKey] = useState('m');
  const [speakConfirm, setSpeakConfirm] = useState(false);
  const [lastStatus, setLastStatus] = useState('Ready — Switch Ride Profile above, click any card, press hotkey, or enable Mic');
  const [lastFiredId, setLastFiredId] = useState<string | null>(null);
  const [newPhrase, setNewPhrase] = useState('');
  const [newKey, setNewKey] = useState('');
  const [newSentence, setNewSentence] = useState('');
  useEffect(() => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(profileMap)); } catch {} }, [profileMap]);

  const fireMacro = useCallback(async (cmd: VoiceMacroCommand) => {
    setLastFiredId(cmd.id);
    setTimeout(() => setLastFiredId((cur) => (cur === cmd.id ? null : cur)), 1400);
    setLastStatus(`Sent [${activeProfile} · ${cmd.phrase}]: "${cmd.sentence}"`);
    if (speakConfirm && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(cmd.phrase); u.rate = 1.15; window.speechSynthesis.speak(u); } catch {}
    }
    if (window.electronOverlay?.sendZwiftChat) {
      const res = await window.electronOverlay.sendZwiftChat(cmd.sentence, chatKey); if (!res.ok) setLastStatus('Warning: ' + (res.error || 'Zwift not focused') + ' (Copied to clipboard)');
    } else {
      try { await navigator.clipboard.writeText(cmd.sentence); } catch {}
    }
    const base = (apiBase || window.location.origin).replace(/\/$/, '');
    void fetch(`${base}/api/squad/room`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callout: cmd.sentence }) }).catch(() => {});
  }, [activeProfile, apiBase, chatKey, speakConfirm]);

  const handleHeardText = useCallback((rawTranscript: string) => {
    const clean = rawTranscript.trim().toLowerCase();
    if (!clean) return;
    const wk = wakeWord.trim().toLowerCase();
    let spoken = clean;
    if (wk) { if (!clean.includes(wk)) return; spoken = clean.slice(clean.indexOf(wk) + wk.length).trim(); }
    setLastStatus(`Heard: "${rawTranscript}"`);
    if (spoken.includes('rotate') || spoken.includes('pull done')) {
      const base = (apiBase || window.location.origin).replace(/\/$/, '');
      void fetch(`${base}/api/ttt/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rotate' }) });
      return;
    }
    if (spoken.includes('pause timer')) { void onSendAction?.('pause'); return; }
    if (spoken.includes('resume timer') || spoken.includes('start timer')) { void onSendAction?.('resume'); return; }
    const matched = commands.find((c) => c.voiceEnabled && c.phrase.trim() && (spoken === c.phrase.toLowerCase() || spoken.includes(c.phrase.toLowerCase())));
    if (matched) void fireMacro(matched);
  }, [wakeWord, apiBase, onSendAction, commands, fireMacro]);

  const heardRef = useRef(handleHeardText);
  heardRef.current = handleHeardText;

  useEffect(() => {
    if (!listening) return;
    const SR = (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition
      || (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SR) { setLastStatus('SpeechRecognition unavailable — use 1-click cards or hotkeys!'); setListening(false); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rec = new SR() as any;
    rec.continuous = true; rec.interimResults = false; rec.lang = 'en-US';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (ev: any) => { const txt = ev.results?.[ev.results.length - 1]?.[0]?.transcript; if (txt) heardRef.current(String(txt)); };
    rec.onerror = () => {};
    rec.onend = () => { if (listening) { try { rec.start(); } catch {} } };
    try { rec.start(); } catch {}
    return () => { try { rec.onend = null; rec.stop(); } catch {} };
  }, [listening]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      if (t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA' || t?.tagName === 'SELECT') return;
      if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
      const hit = commands.find((c) => c.shortcut.trim().toUpperCase() === ev.key.toUpperCase());
      if (hit) { ev.preventDefault(); void fireMacro(hit); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [commands, fireMacro]);

  const visibleCommands = useMemo(() => (catFilter === 'All' ? commands : commands.filter((c) => c.category === catFilter)), [commands, catFilter]);
  const noBg = theme.bgOpacity <= 1;  return (
    <div style={{ opacity: theme.windowOpacity, backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity), borderColor: theme.showBorders ? `${theme.borderColor}99` : 'transparent', boxShadow: noBg ? 'none' : `0 0 24px ${theme.borderColor}40` }} className={`rounded-2xl border p-3 text-white flex flex-col gap-2.5 ${standaloneWindow ? 'min-h-screen' : ''}`}>
      <div className="flex items-center justify-between gap-2 border-b border-pink-500/30 pb-2 drag-region">
        <div className="flex items-center gap-2"><img src="/fs-logo.png" alt="FS" className="h-5 w-5 object-contain" /><span className="text-xs font-black uppercase tracking-wider text-amber-300">VoiceAttack &amp; Quick Chat</span></div>
        <div className="flex items-center gap-1.5 no-drag">
          <button type="button" onClick={() => setSettingsOpen((o) => !o)} className={`cursor-pointer inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-bold uppercase ${settingsOpen ? 'border-pink-400 bg-pink-500/20 text-pink-200' : 'border-zinc-700 bg-black/40 text-zinc-300 hover:border-pink-400'}`}><Settings className="h-3 w-3" /> Edit</button>
          {onClose && <button type="button" onClick={onClose} className="cursor-pointer rounded border border-zinc-700 bg-black/40 p-1 text-zinc-300 hover:border-red-400 hover:text-red-300"><X className="h-3.5 w-3.5" /></button>}
        </div>
      </div>

      {/* 1-Click Ride Profile Switcher (Sunride | Watts Up Wednesday | Break For Biscuits) */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-400/35 bg-[#1a0a24]/90 px-2.5 py-1.5 no-drag">
        <span className="text-[10px] font-black uppercase tracking-wider text-amber-300 mr-1">Profile:</span>
        {(Object.keys(RIDE_PROFILES) as RideProfileName[]).map((pName) => (
          <button
            key={pName}
            type="button"
            onClick={() => { setActiveProfile(pName); setCatFilter('All'); setLastStatus(`Loaded Profile: ${pName} (${(profileMap[pName] ?? []).length} cards)`); }}
            className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[10.5px] font-black uppercase tracking-wide transition ${
              activeProfile === pName
                ? 'border-pink-400 bg-pink-600/80 text-white shadow-[0_0_10px_rgba(255,31,142,0.45)]'
                : 'border-white/15 bg-black/45 text-zinc-300 hover:border-amber-400 hover:text-white'
            }`}
          >
            {pName}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pink-500/35 bg-black/45 px-3 py-2 no-drag">
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setListening((l) => !l)} className={`cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-black uppercase tracking-wider transition ${listening ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200 animate-pulse' : 'border-pink-500/50 bg-pink-600/25 text-pink-200 hover:border-pink-400'}`}>{listening ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}{listening ? 'MIC LISTENING' : 'MIC OFF'}</button>
          <button type="button" onClick={() => setSpeakConfirm((s) => !s)} className={`cursor-pointer inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[10px] font-bold uppercase ${speakConfirm ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-zinc-700 bg-black/40 text-zinc-400'}`}><Volume2 className="h-3 w-3" /> TTS {speakConfirm ? 'ON' : 'OFF'}</button>
        </div>
        <div className="flex items-center gap-1 text-[10px] font-bold">
          {(['All', 'Ride Leader', 'Sprints', 'Promo', 'Custom'] as const).map((cat) => (
            <button key={cat} type="button" onClick={() => setCatFilter(cat)} className={`cursor-pointer rounded-md border px-2 py-1 uppercase transition ${catFilter === cat ? 'border-amber-400 bg-amber-500/25 text-amber-200' : 'border-white/10 bg-black/35 text-zinc-400 hover:text-white'}`}>{cat}</button>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-amber-400/30 bg-[#190c22]/85 px-2.5 py-1.5 text-[11px] font-mono-tabular text-amber-200 truncate">{lastStatus}</div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 flex-1 overflow-y-auto pr-0.5 no-drag">
        {visibleCommands.map((cmd) => {
          const isFired = lastFiredId === cmd.id;
          const badgeCol = cmd.category === 'Sprints' ? 'border-amber-400/55 bg-amber-500/15 text-amber-300' : cmd.category === 'Promo' ? 'border-sky-400/50 bg-sky-500/15 text-sky-300' : 'border-pink-500/50 bg-pink-500/15 text-pink-300';
          return (
            <button key={cmd.id} type="button" onClick={() => void fireMacro(cmd)} className={`group cursor-pointer rounded-xl border p-2.5 text-left transition flex flex-col justify-between gap-1.5 ${isFired ? 'border-emerald-400 bg-emerald-500/30 scale-[0.98]' : 'border-pink-500/35 bg-gradient-to-br from-[#1d0b28]/90 to-[#110718]/90 hover:border-amber-400'}`}>
              <div className="flex items-center justify-between gap-1"><span className="text-xs font-black uppercase tracking-wide text-white group-hover:text-amber-300 truncate">{cmd.phrase}</span><div className="flex items-center gap-1 shrink-0">{cmd.shortcut && <kbd className={`rounded border px-1.5 py-0.5 text-[9px] font-mono-tabular font-black ${badgeCol}`}>{cmd.shortcut}</kbd>}<Send className="h-3 w-3 text-pink-400 group-hover:text-amber-300" /></div></div>
              <div className="text-[10.5px] leading-snug text-zinc-300 line-clamp-2">{cmd.sentence}</div>
            </button>
          );
        })}
      </div>

      {settingsOpen && (
        <div className="rounded-xl border border-pink-500/40 bg-[#120616]/95 p-2.5 space-y-2 text-xs no-drag">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-0.5 text-[10px] font-bold uppercase text-zinc-300">Wake Word<input value={wakeWord} onChange={(e) => setWakeWord(e.target.value)} placeholder="optional" className="rounded border border-pink-500/40 bg-black/60 px-2 py-1 text-xs text-white" /></label>
            <label className="flex flex-col gap-0.5 text-[10px] font-bold uppercase text-zinc-300">Zwift Chat Key<input value={chatKey} maxLength={1} onChange={(e) => setChatKey(e.target.value || 'm')} className="rounded border border-pink-500/40 bg-black/60 px-2 py-1 text-xs font-mono-tabular text-amber-300 uppercase" /></label>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); if (!newPhrase.trim() || !newSentence.trim()) return; setCommands((prev) => [...prev, { id: `cmd-${Date.now()}`, phrase: newPhrase.trim(), shortcut: newKey.trim().toUpperCase().slice(0, 1), category: 'Custom', voiceEnabled: true, sentence: newSentence.trim() }]); setNewPhrase(''); setNewKey(''); setNewSentence(''); }} className="grid grid-cols-12 gap-1.5 pt-1 border-t border-white/10">
            <input value={newPhrase} onChange={(e) => setNewPhrase(e.target.value)} placeholder="Trigger..." className="col-span-4 rounded border border-pink-500/35 bg-black/60 px-2 py-1 text-xs text-white" />
            <input value={newKey} maxLength={1} onChange={(e) => setNewKey(e.target.value)} placeholder="Key" className="col-span-2 rounded border border-pink-500/35 bg-black/60 px-2 py-1 text-xs text-center uppercase text-amber-300" />
            <input value={newSentence} onChange={(e) => setNewSentence(e.target.value)} placeholder="Zwift chat sentence..." className="col-span-5 rounded border border-pink-500/35 bg-black/60 px-2 py-1 text-xs text-white" />
            <button type="submit" className="col-span-1 flex items-center justify-center rounded bg-amber-400 text-zinc-950 font-black hover:bg-amber-300"><Plus className="h-3.5 w-3.5" /></button>
          </form>
          <div className="max-h-24 overflow-y-auto space-y-1 pt-1">
            {commands.map((c) => (<div key={c.id} className="flex items-center justify-between gap-2 rounded bg-black/45 px-2 py-1 text-[10px]"><span className="font-bold text-amber-300 shrink-0">{c.phrase} [{c.shortcut || '-'}]</span><span className="text-zinc-400 truncate flex-1">{c.sentence}</span><button type="button" onClick={() => setCommands((prev) => prev.filter((x) => x.id !== c.id))} className="text-zinc-500 hover:text-red-400"><Trash2 className="h-3 w-3" /></button></div>))}
          </div>
          <div className="flex justify-end"><button type="button" onClick={() => { setProfileMap(RIDE_PROFILES); resetTheme(); }} className="text-[10px] text-pink-300 underline">Reset All 3 Profiles ({telemetry.watching.fullName.split(' ')[0]})</button></div>
        </div>
      )}
    </div>
  );
};
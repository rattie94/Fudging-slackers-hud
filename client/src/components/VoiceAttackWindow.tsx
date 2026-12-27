import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mic, MicOff, Plus, Settings, Trash2, Volume2, X } from 'lucide-react';
import type { ChaseTelemetry } from '../types';
import { hexToRgba, usePanelTheme } from '../utils/panelTheme';
import { apiFetch } from '../utils/apiClient';
import { HudInstructionsButton, HudTooltip } from './HudTooltip';
import { CornerResizeGrip, useRightClickBar } from './WindowContextMenu';
import { PanelAppearanceBar } from './PanelAppearanceBar';

export interface VoiceMacroCommand {
  id: string;
  phrase: string;
  shortcut: string;
  category: 'Ride Leader' | 'Sprints' | 'Promo' | 'Custom';
  voiceEnabled: boolean;
  sentence: string;
}

const DEFAULT_PROFILES: Record<string, VoiceMacroCommand[]> = {
  'Profile 1': [],
};

const STORAGE_KEY = 'fs_hud_voiceattack_profiles_v2';

export const VoiceAttackWindow: React.FC<{
  telemetry: ChaseTelemetry;
  apiBase: string;
  standaloneWindow?: boolean;
  onSendAction?: (action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset', deltaSec?: number) => Promise<void>;
  onClose?: () => void;
}> = ({ telemetry, apiBase, standaloneWindow = false, onSendAction, onClose }) => {
  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('voice', {
    bgColor: '#120616',
    bgOpacity: 94,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const showBar = barOpen || settingsOpen;
  const [profileMap, setProfileMap] = useState<Record<string, VoiceMacroCommand[]>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (p && typeof p === 'object' && Object.keys(p).length > 0) return p;
      }
    } catch {}
    return DEFAULT_PROFILES;
  });
  const profileNames = useMemo(() => {
    const keys = Object.keys(profileMap);
    return keys.length > 0 ? keys : ['Profile 1'];
  }, [profileMap]);
  const [activeProfile, setActiveProfile] = useState<string>(() => profileNames[0] || 'Profile 1');
  useEffect(() => {
    if (!profileMap[activeProfile]) setActiveProfile(profileNames[0] || 'Profile 1');
  }, [profileMap, activeProfile, profileNames]);

  const commands = profileMap[activeProfile] ?? [];
  const setCommands = useCallback((updater: (prev: VoiceMacroCommand[]) => VoiceMacroCommand[]) => {
    setProfileMap((prev) => ({ ...prev, [activeProfile]: updater(prev[activeProfile] ?? []) }));
  }, [activeProfile]);

  const [catFilter, setCatFilter] = useState<'All' | 'Ride Leader' | 'Sprints' | 'Promo' | 'Custom'>('All');
  const [listening, setListening] = useState(false);
  const [wakeWord, setWakeWord] = useState('');
  const [chatKey, setChatKey] = useState('m');
  const [speakConfirm, setSpeakConfirm] = useState(false);
  const [lastStatus, setLastStatus] = useState('Ready — Click Edit or Guide to add chat cards, hotkeys & voice triggers');
  const [lastFiredId, setLastFiredId] = useState<string | null>(null);
  const [shortcutStatusMap, setShortcutStatusMap] = useState<
    Record<string, { displayLabel: string; registered: boolean; reason?: string }>
  >({});
  const [newProfileName, setNewProfileName] = useState('');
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
      const res = await window.electronOverlay.sendZwiftChat(cmd.sentence, chatKey);
      if (!res.ok) {
        setLastStatus('Warning: ' + (res.error || 'Zwift not focused') + ' (Copied to clipboard)');
      } else if (res.copiedOnly) {
        setLastStatus(`Copied [${activeProfile} · ${cmd.phrase}] to clipboard (auto-send is Windows-only): "${cmd.sentence}"`);
      }
    } else {
      try {
        await navigator.clipboard.writeText(cmd.sentence);
        setLastStatus(`Copied [${activeProfile} · ${cmd.phrase}] to clipboard: "${cmd.sentence}"`);
      } catch {}
    }
    const base = (apiBase || window.location.origin).replace(/\/$/, '');
    void apiFetch(`${base}/api/squad/room`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callout: cmd.sentence }) }).catch(() => {});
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
      void apiFetch(`${base}/api/ttt/config`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rotate' }) });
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

  const commandsRef = useRef(commands);
  commandsRef.current = commands;
  const fireMacroRef = useRef(fireMacro);
  fireMacroRef.current = fireMacro;

  useEffect(() => {
    const registerFn = window.electronOverlay?.registerBeaconShortcuts;
    if (registerFn) {
      let active = true;
      const entries = commands
        .filter((c) => c.shortcut.trim().length > 0)
        .map((c) => ({ id: c.id, shortcut: c.shortcut.trim() }));
      void registerFn(entries)
        .then((resp) => {
          if (!active || !resp?.results) return;
          const nextMap: Record<string, { displayLabel: string; registered: boolean; reason?: string }> = {};
          const failed: string[] = [];
          for (const r of resp.results) {
            nextMap[r.id] = {
              displayLabel: r.displayLabel || r.shortcut,
              registered: r.registered,
              reason: r.reason,
            };
            if (!r.registered && r.reason) {
              failed.push(`${r.displayLabel || r.shortcut}: ${r.reason}`);
            }
          }
          setShortcutStatusMap(nextMap);
          if (failed.length > 0) {
            setLastStatus(`Shortcut warning: ${failed[0]}`);
          }
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }

    // Non-Electron browser fallback (local window focus only)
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

  useEffect(() => {
    const onTriggered = window.electronOverlay?.onBeaconShortcutTriggered;
    if (!onTriggered) return;
    const unsub = onTriggered((commandId) => {
      const hit = commandsRef.current.find((c) => c.id === commandId);
      if (hit) void fireMacroRef.current(hit);
    });
    return () => {
      unsub();
      void window.electronOverlay?.unregisterBeaconShortcuts?.();
    };
  }, []);

  const visibleCommands = useMemo(() => (catFilter === 'All' ? commands : commands.filter((c) => c.category === catFilter)), [commands, catFilter]);
  const noBg = theme.bgOpacity <= 1;

  return (
    <div onContextMenu={onContextMenu} onClick={onWindowClick} style={{ opacity: theme.windowOpacity, ...(fontScale === 1 ? undefined : { zoom: fontScale }), backgroundColor: noBg ? 'transparent' : hexToRgba(theme.bgColor, theme.bgOpacity), borderColor: theme.showBorders ? `${theme.borderColor}55` : 'transparent', boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)' }} className={`relative rounded-2xl border p-3 text-white flex flex-col gap-2.5 ${standaloneWindow ? 'h-screen overflow-hidden' : ''}`}>
      <div className="flex items-center justify-between gap-2 border-b border-pink-500/30 pb-2 drag-region">
        <div className="flex items-center gap-2"><img src="/fs-logo.png" alt="FS" className="h-5 w-5 object-contain" /><span className="text-xs font-black uppercase tracking-wider text-amber-300">Beacon Chat</span></div>
        <div className="flex items-center gap-1.5 no-drag">
          <HudInstructionsButton
            title="Beacon Chat"
            summary="Send preset Zwift group chat messages via 1-click cards, global hotkeys, or voice commands."
            steps={[
              { title: 'Create a Ride Profile', detail: 'Click Edit to create separate profiles for each of your weekly group rides, races, or recovery spins.', actionLabel: 'Open Profile & Card Editor', onAction: () => setSettingsOpen(true) },
              { title: 'Add Chat Cards & Hotkeys', detail: 'Enter a trigger phrase, a shortcut key (e.g. G -> Ctrl+Alt+G, or Ctrl+Alt+5 / F11), and the exact message to send to Zwift chat.', actionLabel: 'Add a Chat Card', onAction: () => setSettingsOpen(true) },
              { title: '1-Click or Hotkey Send to Zwift', detail: 'With Zwift running in Borderless Windowed mode, click any card (or press its registered global hotkey while Zwift is focused) to open Zwift chat (M), type the message, and press Enter.' },
              { title: 'Hands-Free Voice Recognition', detail: 'Click MIC OFF to enable live speech recognition. Say your trigger word (or say "Rotate" during a TTT) to fire commands hands-free while riding.', actionLabel: listening ? 'Turn Mic Off' : 'Enable Mic Listening', onAction: () => setListening((l) => !l) },
            ]}
          />
          <HudTooltip tip="Add or edit Beacon Chat profiles, hotkeys, voice triggers, and Zwift chat key" position="bottom">
            <button type="button" onClick={() => setSettingsOpen((o) => !o)} className={`cursor-pointer inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-bold uppercase ${settingsOpen ? 'border-pink-400 bg-pink-500/20 text-pink-200' : 'border-zinc-700 bg-black/40 text-zinc-300 hover:border-pink-400'}`}><Settings className="h-3 w-3" /> Edit</button>
          </HudTooltip>
          {onClose && <HudTooltip tip="Close Beacon Chat window" position="bottom"><button type="button" onClick={onClose} className="cursor-pointer rounded border border-zinc-700 bg-black/40 p-1 text-zinc-300 hover:border-red-400 hover:text-red-300"><X className="h-3.5 w-3.5" /></button></HudTooltip>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-amber-400/35 bg-[#1a0a24]/90 px-2.5 py-1.5 no-drag">
        <span className="text-[10px] font-black uppercase tracking-wider text-amber-300 mr-1">Profile:</span>
        {profileNames.map((pName) => (
          <HudTooltip key={pName} tip={`Switch active Beacon Chat profile to "${pName}" (${(profileMap[pName] ?? []).length} cards)`} position="bottom">
            <button type="button" onClick={() => { setActiveProfile(pName); setCatFilter('All'); setLastStatus(`Loaded Profile: ${pName} (${(profileMap[pName] ?? []).length} cards)`); }} className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[10.5px] font-black uppercase tracking-wide transition ${activeProfile === pName ? 'border-pink-400 bg-pink-600/80 text-white shadow-[0_0_10px_rgba(255,31,142,0.45)]' : 'border-white/15 bg-black/45 text-zinc-300 hover:border-amber-400 hover:text-white'}`}>{pName}</button>
          </HudTooltip>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pink-500/35 bg-black/45 px-3 py-2 no-drag">
        <div className="flex items-center gap-2">
          <HudTooltip tip="Toggle hands-free microphone voice recognition for your Beacon Chat trigger phrases" position="bottom">
            <button type="button" onClick={() => setListening((l) => !l)} className={`cursor-pointer inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-black uppercase tracking-wider transition ${listening ? 'border-[#ff1f8e] bg-[#ff1f8e]/25 text-pink-100 animate-pulse' : 'border-pink-500/50 bg-pink-600/25 text-pink-200 hover:border-pink-400'}`}>{listening ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}{listening ? 'MIC LISTENING' : 'MIC OFF'}</button>
          </HudTooltip>
          <HudTooltip tip="Speak a short audio confirmation whenever a Beacon Chat command triggers" position="bottom">
            <button type="button" onClick={() => setSpeakConfirm((s) => !s)} className={`cursor-pointer inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[10px] font-bold uppercase ${speakConfirm ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-zinc-700 bg-black/40 text-zinc-400'}`}><Volume2 className="h-3 w-3" /> TTS {speakConfirm ? 'ON' : 'OFF'}</button>
          </HudTooltip>
        </div>
        <div className="flex items-center gap-1 text-[10px] font-bold">
          {(['All', 'Ride Leader', 'Sprints', 'Promo', 'Custom'] as const).map((cat) => (
            <HudTooltip key={cat} tip={`Filter Beacon Chat cards by ${cat}`} position="bottom">
              <button type="button" onClick={() => setCatFilter(cat)} className={`cursor-pointer rounded-md border px-2 py-1 uppercase transition ${catFilter === cat ? 'border-amber-400 bg-amber-500/25 text-amber-200' : 'border-white/10 bg-black/35 text-zinc-400 hover:text-white'}`}>{cat}</button>
            </HudTooltip>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-amber-400/30 bg-[#190c22]/85 px-2.5 py-1.5 text-[11px] font-mono-tabular text-amber-200 break-words leading-snug">{lastStatus}</div>

      {visibleCommands.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center rounded-xl border border-dashed border-pink-500/35 bg-black/30 p-6 text-center gap-2 no-drag">
          <div className="text-xs font-bold text-zinc-300">No Beacon Chat cards in "{activeProfile}" yet.</div>
          <button type="button" onClick={() => setSettingsOpen(true)} className="cursor-pointer rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-black text-zinc-950 hover:bg-amber-300">+ Add Chat Card</button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 flex-1 overflow-y-auto pr-0.5 no-drag">
          {visibleCommands.map((cmd) => {
            const isFired = lastFiredId === cmd.id;
            const st = shortcutStatusMap[cmd.id];
            const shortcutLabel = st ? st.displayLabel : cmd.shortcut;
            const shortcutConflict = Boolean(cmd.shortcut && st && !st.registered);
            const badgeCol =
              cmd.category === 'Sprints'
                ? 'border-[#f97316]/60 bg-[#f97316]/15 text-orange-200'
                : cmd.category === 'Promo'
                  ? 'border-white/25 bg-white/10 text-zinc-200'
                  : 'border-[#ff1f8e]/55 bg-[#ff1f8e]/15 text-pink-200';
            return (
              <button
                key={cmd.id}
                type="button"
                onClick={() => void fireMacro(cmd)}
                className={`cursor-pointer group flex flex-col justify-between rounded-xl border p-2.5 text-left transition ${
                  isFired
                    ? 'border-[#f97316] bg-[#f97316]/25 shadow-[0_0_16px_rgba(249,115,22,0.45)]'
                    : 'border-white/15 bg-black/50 hover:border-pink-400 hover:bg-pink-500/15'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 w-full">
                  <span className={`rounded border px-1.5 py-0.5 text-[9px] font-black uppercase ${badgeCol}`}>
                    {cmd.category}
                  </span>
                  {shortcutLabel && (
                    <kbd
                      title={shortcutConflict ? st?.reason : `Global shortcut: ${shortcutLabel}`}
                      className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[9.5px] font-black ${
                        shortcutConflict
                          ? 'border-red-400/70 bg-red-950/60 text-red-200'
                          : 'border-[#f97316]/60 bg-black/70 text-orange-300'
                      }`}
                    >
                      {shortcutConflict ? `! ${shortcutLabel}` : shortcutLabel}
                    </kbd>
                  )}
                </div>
                <div className="mt-1.5 text-xs font-black text-white group-hover:text-amber-200">{cmd.phrase}</div>
                <div className="mt-0.5 text-[10.5px] text-zinc-300 line-clamp-2">{cmd.sentence}</div>
              </button>
            );
          })}
        </div>
      )}

      {settingsOpen && (
        <div className="rounded-xl border border-pink-500/40 bg-[#120616]/95 p-2.5 space-y-2 text-xs overflow-y-auto max-h-64 no-drag">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-0.5 text-[10px] font-bold uppercase text-zinc-300">Wake Word<input value={wakeWord} onChange={(e) => setWakeWord(e.target.value)} placeholder="optional" className="rounded border border-pink-500/40 bg-black/60 px-2 py-1 text-xs text-white" /></label>
            <label className="flex flex-col gap-0.5 text-[10px] font-bold uppercase text-zinc-300">Zwift Chat Key<input value={chatKey} maxLength={1} onChange={(e) => setChatKey(e.target.value || 'm')} className="rounded border border-pink-500/40 bg-black/60 px-2 py-1 text-xs font-mono-tabular text-amber-300 uppercase" /></label>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); const name = newProfileName.trim(); if (!name) return; setProfileMap((prev) => ({ ...prev, [name]: prev[name] ?? [] })); setActiveProfile(name); setNewProfileName(''); }} className="flex items-center gap-1.5 pt-1 border-t border-white/10">
            <input value={newProfileName} onChange={(e) => setNewProfileName(e.target.value)} placeholder="New profile name..." className="flex-1 rounded border border-pink-500/35 bg-black/60 px-2 py-1 text-xs text-white" />
            <button type="submit" className="rounded bg-pink-600 px-2.5 py-1 text-xs font-black text-white hover:bg-pink-500">+ Profile</button>
          </form>
          <form onSubmit={(e) => { e.preventDefault(); if (!newPhrase.trim() || !newSentence.trim()) return; setCommands((prev) => [...prev, { id: `cmd-${Date.now()}`, phrase: newPhrase.trim(), shortcut: newKey.trim().toUpperCase().slice(0, 24), category: 'Custom', voiceEnabled: true, sentence: newSentence.trim() }]); setNewPhrase(''); setNewKey(''); setNewSentence(''); }} className="grid grid-cols-12 gap-1.5 pt-1 border-t border-white/10">
            <input value={newPhrase} onChange={(e) => setNewPhrase(e.target.value)} placeholder="Trigger..." className="col-span-4 rounded border border-pink-500/35 bg-black/60 px-2 py-1 text-xs text-white" />
            <input value={newKey} maxLength={24} onChange={(e) => setNewKey(e.target.value)} placeholder="Key / Ctrl+Alt+G" className="col-span-3 rounded border border-pink-500/35 bg-black/60 px-2 py-1 text-xs text-center uppercase text-amber-300" />
            <input value={newSentence} onChange={(e) => setNewSentence(e.target.value)} placeholder="Zwift chat sentence..." className="col-span-4 rounded border border-pink-500/35 bg-black/60 px-2 py-1 text-xs text-white" />
            <button type="submit" className="col-span-1 flex items-center justify-center rounded bg-amber-400 text-zinc-950 font-black hover:bg-amber-300"><Plus className="h-3.5 w-3.5" /></button>
          </form>
          <div className="max-h-24 overflow-y-auto space-y-1 pt-1">
            {commands.map((c) => {
              const st = shortcutStatusMap[c.id];
              const lbl = st ? st.displayLabel : c.shortcut;
              return (
                <div key={c.id} className="flex items-center justify-between gap-2 rounded bg-black/45 px-2 py-1 text-[10px]">
                  <span className="font-bold text-amber-300 shrink-0">{c.phrase} [{lbl || '-'}]</span>
                  <span className="text-zinc-400 truncate flex-1">{st && !st.registered && st.reason ? st.reason : c.sentence}</span>
                  <button type="button" onClick={() => setCommands((prev) => prev.filter((x) => x.id !== c.id))} className="text-zinc-500 hover:text-red-400"><Trash2 className="h-3 w-3" /></button>
                </div>
              );
            })}
          </div>
          <PanelAppearanceBar theme={theme} onChange={updateTheme} onReset={resetTheme} />
          <div className="flex justify-end"><button type="button" onClick={() => { setProfileMap(DEFAULT_PROFILES); setActiveProfile('Profile 1'); resetTheme(); }} className="text-[10px] text-pink-300 underline">Clear All Profiles ({telemetry.watching.fullName.split(' ')[0]})</button></div>
        </div>
      )}
      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};

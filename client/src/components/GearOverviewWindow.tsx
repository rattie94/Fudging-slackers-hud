import React, { useEffect, useState } from 'react';
import { Bluetooth, BluetoothOff, Cog, TrendingUp } from 'lucide-react';
import { DEFAULT_KICKR_GEARING, loadKickrGearing, saveKickrGearing, type BleGearState } from '../hooks/useBleTrainer';
import { HudInstructionsButton, HudTooltip } from './HudTooltip';
import { ColorPaletteInput, PanelAppearanceBar } from './PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from './WindowContextMenu';
import { getReadableTextShadow, hexToRgba, isObsBroadcastMode, usePanelTheme } from '../utils/panelTheme';

interface GearOverviewWindowProps {
  bleConnected?: boolean;
  bleDeviceName?: string | null;
  bleError?: string | null;
  bleGear?: BleGearState;
  bleAutoConnect?: boolean;
  onSetBleAutoConnect?: (enabled: boolean) => void;
  onConnectBle?: () => Promise<void>;
  onDisconnectBle?: () => void;
  standaloneWindow?: boolean;
  initialSettingsOpen?: boolean;
  onClose?: () => void;
}

const LIVE_GEAR_KEY = 'fs-live-kickr-gear';
const COMPACT_MODE_KEY = 'fs-kickr-gear-compact-v1';
const SCALE_KEY = 'fs-kickr-gear-scale-v1';
const SHOW_GEAR_KEY = 'fs-kickr-show-gear-v1';
const SHOW_TEETH_KEY = 'fs-kickr-show-teeth-v1';
const SHOW_TILT_KEY = 'fs-kickr-show-tilt-v1';
const PILL_BG_KEY = 'fs-kickr-gear-pill-bg-v1';
const PILL_OPACITY_KEY = 'fs-kickr-gear-pill-op-v1';
const EMPTY_GEAR: BleGearState = { frontIndex: null, rearIndex: null, frontTotal: null, rearTotal: null, frontTeeth: null, rearTeeth: null, gearRatio: null, tiltPct: null };

function readStoredGear(): BleGearState {
  try { const raw = localStorage.getItem(LIVE_GEAR_KEY); return raw ? (JSON.parse(raw) as BleGearState) : EMPTY_GEAR; } catch { return EMPTY_GEAR; }
}

export const GearOverviewWindow: React.FC<GearOverviewWindowProps> = ({
  bleConnected = false, bleDeviceName = null, bleError = null, bleGear, bleAutoConnect = false, onSetBleAutoConnect, onConnectBle, onDisconnectBle, standaloneWindow = false, initialSettingsOpen = false, onClose,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(initialSettingsOpen);
  const [compactOnly, setCompactOnly] = useState<boolean>(() => localStorage.getItem(COMPACT_MODE_KEY) === '1');
  const [showGear, setShowGear] = useState<boolean>(() => localStorage.getItem(SHOW_GEAR_KEY) !== '0');
  const [showTeeth, setShowTeeth] = useState<boolean>(() => localStorage.getItem(SHOW_TEETH_KEY) !== '0');
  const [showTilt, setShowTilt] = useState<boolean>(() => localStorage.getItem(SHOW_TILT_KEY) !== '0');
  const [readoutScale, setReadoutScale] = useState<number>(() => {
    const v = parseFloat(localStorage.getItem(SCALE_KEY) || '1');
    return Number.isFinite(v) && v >= 0.8 && v <= 2.6 ? v : 1;
  });
  const [pillBg, setPillBg] = useState<string>(() => localStorage.getItem(PILL_BG_KEY) || '#120616');
  const [pillOpacity, setPillOpacity] = useState<number>(() => {
    const v = parseInt(localStorage.getItem(PILL_OPACITY_KEY) || '85', 10);
    return Number.isFinite(v) && v >= 0 && v <= 100 ? v : 85;
  });
  const [storedGear, setStoredGear] = useState<BleGearState>(readStoredGear);
  const [gearing, setGearing] = useState(loadKickrGearing);
  const [frontInput, setFrontInput] = useState(() => loadKickrGearing().frontChainrings.join(', '));
  const [rearInput, setRearInput] = useState(() => loadKickrGearing().rearCassette.join(', '));
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);
  const { theme, updateTheme, resetTheme, fontScale } = usePanelTheme('gears', { bgColor: '#120616', bgOpacity: 82, borderColor: '#ff1f8e', accentColor: '#f5b700', textColor: '#ffffff', showBorders: true, autoHideHeader: true });

  useEffect(() => {
    const sync = () => { setStoredGear(readStoredGear()); setGearing(loadKickrGearing()); };
    window.addEventListener('storage', sync); window.addEventListener('fs-kickr-gear-changed', sync); window.addEventListener('fs-kickr-gearing-updated', sync);
    return () => { window.removeEventListener('storage', sync); window.removeEventListener('fs-kickr-gear-changed', sync); window.removeEventListener('fs-kickr-gearing-updated', sync); };
  }, []);

  useEffect(() => {
    if (!standaloneWindow || !isElectron) return;
    const pillW = (showGear ? 122 : 0) + (showTeeth ? 105 : 0) + (showTilt ? 95 : 0) + 24;
    if (settingsOpen) {
      void window.electronOverlay?.resizeSelf(Math.round(Math.max(460, pillW * readoutScale)), Math.round(670 + 36 * readoutScale));
    } else if (compactOnly) {
      void window.electronOverlay?.resizeSelf(Math.round(Math.max(115, pillW) * readoutScale), Math.round(54 * readoutScale));
    } else {
      void window.electronOverlay?.resizeSelf(Math.round(Math.max(440, (pillW + 140) * readoutScale)), Math.round(125 + 32 * readoutScale));
    }
  }, [settingsOpen, compactOnly, showGear, showTeeth, showTilt, readoutScale, standaloneWindow, isElectron]);

  const toggleCompact = (next: boolean) => { setCompactOnly(next); try { localStorage.setItem(COMPACT_MODE_KEY, next ? '1' : '0'); } catch {} };
  const toggleShowGear = () => { const n = !showGear; if (!n && !showTeeth && !showTilt) return; setShowGear(n); try { localStorage.setItem(SHOW_GEAR_KEY, n ? '1' : '0'); } catch {} };
  const toggleShowTeeth = () => { const n = !showTeeth; if (!showGear && !n && !showTilt) return; setShowTeeth(n); try { localStorage.setItem(SHOW_TEETH_KEY, n ? '1' : '0'); } catch {} };
  const toggleShowTilt = () => { const n = !showTilt; if (!showGear && !showTeeth && !n) return; setShowTilt(n); try { localStorage.setItem(SHOW_TILT_KEY, n ? '1' : '0'); } catch {} };
  const updateScale = (next: number) => { const c = Math.max(0.8, Math.min(2.5, Number(next.toFixed(2)))); setReadoutScale(c); try { localStorage.setItem(SCALE_KEY, String(c)); } catch {} };
  const updatePillBg = (hex: string) => { setPillBg(hex); try { localStorage.setItem(PILL_BG_KEY, hex); } catch {} };
  const updatePillOpacity = (op: number) => { setPillOpacity(op); try { localStorage.setItem(PILL_OPACITY_KEY, String(op)); } catch {} };

  const activeGear = bleGear && (bleGear.frontIndex !== null || bleGear.tiltPct !== null) ? bleGear : storedGear;
  const fIdx = activeGear.frontIndex ?? 0; const rIdx = activeGear.rearIndex ?? 0;
  const fTot = activeGear.frontTotal ?? gearing.frontChainrings.length; const rTot = activeGear.rearTotal ?? gearing.rearCassette.length;
  const fTeeth = fIdx >= 1 && fIdx <= gearing.frontChainrings.length ? gearing.frontChainrings[fIdx - 1] : activeGear.frontTeeth;
  const rTeeth = rIdx >= 1 && rIdx <= gearing.rearCassette.length ? gearing.rearCassette[rIdx - 1] : activeGear.rearTeeth;
  const ratio = fTeeth && rTeeth ? (fTeeth / rTeeth).toFixed(2) : '--';
  const tiltVal = activeGear.tiltPct;
  const tiltLabel = tiltVal !== null && tiltVal !== undefined ? `${tiltVal > 0 ? '+' : ''}${tiltVal.toFixed(1)}%` : '--%';

  const handleSaveGearing = () => {
    const pf = frontInput.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
    const pr = rearInput.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
    const next = { frontChainrings: pf.length > 0 ? pf : DEFAULT_KICKR_GEARING.frontChainrings, rearCassette: pr.length > 0 ? pr : DEFAULT_KICKR_GEARING.rearCassette };
    saveKickrGearing(next); setGearing(next);
  };

  const noBg = theme.bgOpacity <= 1; const containerBg = noBg ? 'rgba(18, 6, 22, 0.02)' : hexToRgba(theme.bgColor, theme.bgOpacity);
  const pillFill = pillOpacity <= 1 ? 'transparent' : hexToRgba(pillBg, pillOpacity);
  const textShadow = getReadableTextShadow(Math.max(theme.bgOpacity, pillOpacity));
  const showBar = !isObs && (barOpen || settingsOpen);


  return (
    <div onClickCapture={onWindowClick} onContextMenu={onContextMenu} style={{ opacity: theme.windowOpacity, ...(fontScale === 1 ? undefined : { zoom: fontScale }), backgroundColor: containerBg, borderColor: theme.showBorders && !noBg ? `${theme.borderColor}55` : 'transparent', boxShadow: noBg ? 'none' : '0 10px 30px rgba(0, 0, 0, 0.28)', color: theme.textColor }} className={`group relative rounded-2xl border overflow-hidden select-none ${standaloneWindow ? 'min-h-screen flex flex-col' : ''}`}>
      <HudWindowToolbar title="Gear Overview" visible={showBar} settingsOpen={settingsOpen} onToggleSettings={() => setSettingsOpen((o) => !o)} onClose={onClose} standaloneWindow={standaloneWindow} borderColor={theme.borderColor} accentColor={theme.accentColor} />
      <div className={compactOnly && !settingsOpen ? 'px-2 py-1.5 flex-1 flex items-center justify-center' : 'px-3 py-2.5 space-y-2.5 flex-1 flex flex-col justify-center'}>
        <div className={compactOnly && !settingsOpen ? 'flex items-center justify-center w-full' : 'flex items-center justify-between gap-2 w-full'}>
          <div style={{ zoom: readoutScale }} className="flex items-center gap-2">
            {showGear && (
              <span style={{ backgroundColor: pillFill, borderColor: fIdx > 0 ? theme.accentColor : 'rgba(148,163,184,0.45)', color: fIdx > 0 ? theme.accentColor : '#cbd5e1', textShadow }} className="inline-flex items-center gap-1.5 rounded-lg border-2 px-2.5 py-1 text-xs font-black tracking-wider uppercase font-mono-tabular whitespace-nowrap">
                <Cog className="h-3.5 w-3.5 shrink-0" />
                <span>{fIdx > 0 ? `GEAR ${fIdx}-${rIdx}` : (bleError ? `ERR: ${bleError}` : 'GEAR --')}</span>
              </span>
            )}
            {showTeeth && (
              <span style={{ backgroundColor: pillFill, borderColor: theme.accentColor, color: theme.accentColor, textShadow }} className="inline-flex items-center gap-1.5 rounded-lg border-2 px-2.5 py-1 text-xs font-black font-mono-tabular whitespace-nowrap">
                {!showGear && <Cog className="h-3.5 w-3.5 shrink-0" style={{ color: theme.accentColor }} />}
                <span>{fTeeth && rTeeth ? `${fTeeth}x${rTeeth}T` : '--x--T'}</span>
              </span>
            )}
            {showTilt && (
              <span style={{ backgroundColor: pillFill, borderColor: theme.accentColor, color: theme.accentColor, textShadow }} className="inline-flex items-center gap-1 rounded-lg border-2 px-2.5 py-1 text-xs font-black font-mono-tabular whitespace-nowrap">
                <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                <span>{tiltLabel}</span>
              </span>
            )}
          </div>
          {!compactOnly && (
            <div className="flex items-center gap-1.5 no-drag">
              {onConnectBle && (
                <HudTooltip tip={bleConnected ? `Connected to ${bleDeviceName || 'KICKR Bike'}` : 'Connect KICKR Bike BLE'} position="bottom">
                  <button type="button" onClick={() => (bleConnected ? onDisconnectBle?.() : void onConnectBle())} className={`cursor-pointer inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-black uppercase transition ${bleConnected ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200' : 'border-pink-400/70 bg-pink-500/20 text-pink-200 hover:bg-pink-500/30'}`}>
                    {bleConnected ? <Bluetooth className="h-3 w-3" /> : <BluetoothOff className="h-3 w-3" />}<span>{bleConnected ? 'BLE LIVE' : 'PAIR BIKE'}</span>
                  </button>
                </HudTooltip>
              )}
              <HudInstructionsButton title="KICKR Bike Gear & Tilt" summary="Live front chainring, rear cog, tooth counts, and grade % via Wahoo BLE." steps={[{ title: 'Pair Zwift via Wi-Fi or ANT+', detail: 'Connect Zwift via Direct Connect (Wi-Fi) or ANT+ so the HUD can read BLE gears & tilt.' }, { title: 'Auto-Connect on Startup', detail: 'Enable Auto-Connect in Settings so the HUD pairs automatically whenever you wake the bike.' }, { title: 'Customize Pills & Colors', detail: 'Choose All, Gear+Teeth, Gear, Teeth, or Tilt in Settings.', actionLabel: 'Open Gear Settings', onAction: () => setSettingsOpen(true) }]} />
              <div className="flex items-baseline gap-1 font-mono-tabular pl-1"><span style={{ color: theme.accentColor, textShadow }} className="text-2xl font-black leading-none">{ratio}</span><span style={{ textShadow }} className="text-[10px] font-bold opacity-75">RATIO</span></div>
            </div>
          )}
        </div>
        {!compactOnly && (
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 shrink-0">
              {Array.from({ length: fTot }, (_, i) => { const ringNum = i + 1; const isActive = fIdx === ringNum; const teeth = gearing.frontChainrings[i]; return (<div key={ringNum} style={{ borderColor: isActive ? theme.accentColor : 'rgba(255,255,255,0.2)', backgroundColor: isActive ? hexToRgba(theme.accentColor, 35) : 'rgba(0,0,0,0.45)' }} className={`flex flex-col items-center justify-center rounded-md border px-1.5 py-1 min-w-[26px] transition-all ${isActive ? 'scale-105' : 'opacity-65'}`}><span className="text-[9px] font-black leading-none">F{ringNum}</span>{teeth && <span style={{ color: theme.accentColor }} className="text-[8px] font-mono-tabular leading-tight">{teeth}</span>}</div>); })}
            </div>
            <div className="grid gap-0.5 flex-1 items-end" style={{ gridTemplateColumns: `repeat(${rTot}, minmax(0, 1fr))` }}>
              {Array.from({ length: rTot }, (_, i) => { const cogNum = i + 1; const isActive = rIdx === cogNum; const heightPct = Math.round(100 - (i / Math.max(1, rTot - 1)) * 48); return (<div key={cogNum} className="flex flex-col items-center gap-0.5"><div className="h-8 w-full flex items-end justify-center"><div style={{ height: `${heightPct}%`, backgroundColor: isActive ? theme.borderColor : 'rgba(255,255,255,0.25)', boxShadow: isActive ? `0 0 10px ${theme.borderColor}` : 'none' }} className={`w-full rounded-t-sm transition-all ${isActive ? 'border border-white' : ''}`} /></div><span style={{ color: isActive ? theme.borderColor : undefined }} className={`font-mono-tabular text-[8px] leading-none ${isActive ? 'font-black' : 'text-zinc-400'}`}>{cogNum}</span></div>); })}
            </div>
          </div>
        )}
        {settingsOpen && (
          <div className="no-drag mt-2 rounded-xl border border-pink-500/40 bg-black/80 p-2.5 space-y-2.5 text-xs">
            {onConnectBle && (
              <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
                <span className="text-[10px] font-bold uppercase text-zinc-300">KICKR Bike BLE</span>
                <div className="flex items-center gap-1.5">
                  {onSetBleAutoConnect && (
                    <button type="button" onClick={() => onSetBleAutoConnect(!bleAutoConnect)} className={`cursor-pointer rounded border px-2 py-1 text-[10px] font-black uppercase transition ${bleAutoConnect ? 'border-amber-400 bg-amber-400/20 text-amber-200' : 'border-zinc-600 bg-zinc-800 text-zinc-300'}`}>
                      Auto-Connect: {bleAutoConnect ? 'ON' : 'OFF'}
                    </button>
                  )}
                  <button type="button" onClick={() => (bleConnected ? onDisconnectBle?.() : void onConnectBle())} className={`cursor-pointer inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-[10px] font-black uppercase transition ${bleConnected ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200' : 'border-pink-400/70 bg-pink-500/20 text-pink-200 hover:bg-pink-500/30'}`}>
                    {bleConnected ? <Bluetooth className="h-3 w-3" /> : <BluetoothOff className="h-3 w-3" />}<span>{bleConnected ? 'Connected' : 'Pair Bike'}</span>
                  </button>
                </div>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
              <span className="text-[10px] font-bold uppercase text-zinc-300">Window Mode</span>
              <div className="flex gap-1">
                <button type="button" onClick={() => toggleCompact(false)} className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-black uppercase ${!compactOnly ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-300'}`}>Full Bar</button>
                <button type="button" onClick={() => toggleCompact(true)} className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-black uppercase ${compactOnly ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-300'}`}>Pill Only</button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
              <span className="text-[10px] font-bold uppercase text-zinc-300">Show Pills</span>
              <div className="flex flex-wrap gap-1">
                <button type="button" onClick={toggleShowGear} className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-black uppercase ${showGear ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-400'}`}>Gear</button>
                <button type="button" onClick={toggleShowTeeth} className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-black uppercase ${showTeeth ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-400'}`}>Teeth</button>
                <button type="button" onClick={toggleShowTilt} className={`cursor-pointer rounded px-2 py-0.5 text-[10px] font-black uppercase ${showTilt ? 'bg-amber-400 text-black' : 'bg-zinc-800 text-zinc-400'}`}>Tilt</button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/10">
              <span className="text-[10px] font-bold uppercase text-zinc-300">Pill Size ({Math.round(readoutScale * 100)}%)</span>
              <div className="flex items-center gap-1.5">
                <input type="range" min="0.8" max="2.5" step="0.1" value={readoutScale} onChange={(e) => updateScale(parseFloat(e.target.value))} className="w-24 accent-amber-400 cursor-pointer" />
                <button type="button" onClick={() => updateScale(1.0)} className="cursor-pointer rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold text-zinc-300 hover:bg-zinc-700">100%</button>
              </div>
            </div>
            <div className="space-y-1.5 pb-1.5 border-b border-white/10">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase text-zinc-300">Pill Fill</span>
                <ColorPaletteInput value={pillBg} onChange={updatePillBg} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold uppercase text-zinc-300">Pill Opacity ({pillOpacity}%)</span>
                <input type="range" min="0" max="100" step="5" value={pillOpacity} onChange={(e) => updatePillOpacity(parseInt(e.target.value, 10))} className="w-28 accent-pink-500 cursor-pointer" />
              </div>
            </div>
            <PanelAppearanceBar theme={theme} onChange={updateTheme} onReset={resetTheme} borderLabel="Active Cog / Border" accentLabel="Gear / Pill Border" />
            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-white/10">
              <div><label className="block text-[10px] font-bold uppercase text-zinc-300 mb-0.5">Front Teeth</label><input type="text" value={frontInput} onChange={(e) => setFrontInput(e.target.value)} className="w-full rounded border border-white/20 bg-zinc-900 px-2 py-1 font-mono-tabular text-xs text-white" /></div>
              <div><label className="block text-[10px] font-bold uppercase text-zinc-300 mb-0.5">Rear Teeth (1-13)</label><input type="text" value={rearInput} onChange={(e) => setRearInput(e.target.value)} className="w-full rounded border border-white/20 bg-zinc-900 px-2 py-1 font-mono-tabular text-xs text-white" /></div>
            </div>
            <div className="flex justify-end"><button type="button" onClick={handleSaveGearing} className="cursor-pointer rounded bg-pink-600 px-3 py-1 text-[11px] font-black uppercase text-white hover:bg-pink-500">Save Gearing</button></div>
          </div>
        )}
      </div>
      <CornerResizeGrip standaloneWindow={standaloneWindow} visible={showBar} />
    </div>
  );
};
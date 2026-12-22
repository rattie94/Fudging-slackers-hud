import { HudInstructionsButton, HudTooltip } from './HudTooltip';
import { installModFromManifest, isModEnabled, loadInstalledMods, toggleInstalledMod, uninstallInstalledMod, BEACON_CHAT_MOD_PACKAGE, KICKR_GEAR_MOD_PACKAGE, BIKE_ADVISOR_MOD_PACKAGE, WORKOUT_INTERVAL_POWER_MOD_PACKAGE, type InstalledHudMod } from '../utils/modRegistry';
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bluetooth,
  Calendar,
  Camera,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Keyboard,
  Lock,
  Radio,
  RefreshCw,
  RotateCcw,
  Trash2,
  Tv,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type { ChaseConfig, ChaseTelemetry, ZwiftEventInfo } from '../types';
import { exportDiscordRaceCard } from '../utils/discordCard';
import { PanelAppearanceBar } from './PanelAppearanceBar';
import {
  applyThemeToAllPanels,
  DEFAULT_PANEL_THEME,
  resetAllPanelThemes,
  THEME_PRESETS,
  useGlobalHudPrefs,
  usePanelTheme,
  type PanelTheme,
} from '../utils/panelTheme';

export interface HudProfile {
  id: string;
  name: string;
  openPanels: string[];
  bounds: Record<string, { x?: number; y?: number; width: number; height: number }>;
  updatedAt: number;
}

export interface ProfileStoreSnapshot {
  activeProfileId: string;
  lockPositions: boolean;
  profiles: HudProfile[];
}

interface BleStatus {
  supported: boolean;
  connected: boolean;
  deviceName: string | null;
  powerW: number | null;
  speedKmh: number | null;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
}

interface ZwiftLogStatus {
  watching: boolean;
  logPath: string;
  exists: boolean;
  detectedSubgroup: string | null;
  detectedWorld: string | null;
  detectedRiderId: number | null;
}

interface ZwiftRelayStatus {
  enabled: boolean;
  state: 'idle' | 'connecting' | 'connected' | 'streaming' | 'error';
  relayId: number | null;
  tcpHost: string | null;
  udpHost: string | null;
  watchingRiderId: number | null;
  worldId: number;
  packetsTx: number;
  packetsRx: number;
  tcpRx?: number;
  udpRx?: number;
  udpPoolSize?: number;
  rawBytesRx?: number;
  decryptErrors: number;
  nearbyTracked: number;
  lastPacketTs: number | null;
  lastError: string | null;
  rxFields?: string | null;
}

export interface SettingsHubWindowProps {
  telemetry: ChaseTelemetry;
  wsConnected: boolean;
  apiBase: string;
  ble: BleStatus;
  initialTab?: 'about' | 'general' | 'appearance' | 'windows' | 'mods' | 'hotkeys';
  standaloneWindow?: boolean;
  openPanelsFallback?: Record<string, boolean>;
  onTogglePanelFallback?: (panel: string) => void;
  onUpdateConfig: (patch: Partial<ChaseConfig>) => Promise<void>;
  onRefresh: () => Promise<void>;
  onClose?: () => void;
}

const getHudWindowCatalog = (): Array<{ id: string; label: string; category: string }> => [
  { id: 'livedata', label: 'Live Data Strip', category: 'Core' },
  { id: 'powerzones', label: 'Power Zone Bars (Z1–Z7)', category: 'Core' },
  { id: 'packradar', label: 'Peloton Rider Strip (Top)', category: 'Peloton' },
  { id: 'nearby', label: 'Zwifters Nearby (Race v2)', category: 'Peloton' },
  { id: 'routecard', label: 'Overview (Route & Rider)', category: 'Route' },
  { id: 'route', label: 'Elevation Profile & Sprints', category: 'Route' },
  { id: 'groups', label: 'Groups (Pack Gaps)', category: 'Peloton' },
  { id: 'map', label: 'Live Pack Map (2D Radar)', category: 'Peloton' },
  { id: 'chat', label: 'Live Chat Feed', category: 'Social' },
  { id: 'ttt', label: 'TTT Rotation & FS Squad', category: 'Team' },
  ...(isModEnabled('beacon-chat') ? [{ id: 'voice', label: 'Beacon Chat [MOD]', category: 'Mod' }] : []),
  ...(isModEnabled('workout-interval-power') ? [{ id: 'workout', label: 'Workout Interval Announcer [MOD]', category: 'Mod' }] : []),
  { id: 'chasecards', label: 'Chase Gap & Timer Cards', category: 'Chase' },
  { id: 'chasehud', label: 'Chase Control & Roster', category: 'Chase' },
  { id: 'vs', label: 'VS Head-to-Head Pill', category: 'Chase' },
];

function formatAge(ts: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

export const SettingsHubWindow: React.FC<SettingsHubWindowProps> = ({
  telemetry,
  wsConnected,
  apiBase,
  ble,
  initialTab = 'about',
  standaloneWindow = false,
  openPanelsFallback,
  onTogglePanelFallback,
  onUpdateConfig,
  onRefresh,
  onClose,
}) => {
  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const [tab, setTab] = useState<'about' | 'general' | 'appearance' | 'windows' | 'mods' | 'hotkeys'>(
    initialTab
  );
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // About / Zwift Auth state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [monitorUsername, setMonitorUsername] = useState('');
  const [monitorPassword, setMonitorPassword] = useState('');
  const [rememberLogin, setRememberLogin] = useState(true);
  const [hasSavedLogin, setHasSavedLogin] = useState(false);
  const [mainProfile, setMainProfile] = useState<{
    id?: number;
    name: string;
    imageSrc?: string | null;
  } | null>(null);
  const [showMainEmail, setShowMainEmail] = useState(false);
  const [showMonitorEmail, setShowMonitorEmail] = useState(false);
  const [authFormOpen, setAuthFormOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{
    currentVersion: string;
    latestVersion: string;
    updateAvailable: boolean;
    downloadUrl?: string | null;
    assetName?: string | null;
    assetSizeBytes?: number;
    releaseNotes?: string;
    url: string;
  } | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<{
    status: string;
    progressPct: number;
    downloadedBytes: number;
    totalBytes: number;
  } | null>(null);
  const [wPrimeKjInput, setWPrimeKjInput] = useState('20.0');
  const [cpWattsInput, setCpWattsInput] = useState('');
  const [netRoomInput, setNetRoomInput] = useState(telemetry?.netSync?.roomCode || 'FS-CHASE');
  const [netRoleInput, setNetRoleInput] = useState<'squad' | 'chaser' | 'target' | 'observer'>(
    telemetry?.netSync?.role || 'chaser'
  );
  const [netBrokerInput, setNetBrokerInput] = useState('');
  const [netAutoConnect, setNetAutoConnect] = useState(false);
  const authFormOpenRef = useRef(false);
  useEffect(() => {
    authFormOpenRef.current = authFormOpen;
  }, [authFormOpen]);
  const [authLoading, setAuthLoading] = useState(false);
  const [relayStatus, setRelayStatus] = useState<ZwiftRelayStatus | null>(null);
  const [events, setEvents] = useState<ZwiftEventInfo[]>([]);
  const [eventFilter, setEventFilter] = useState('');

  // General / Sensors / Race Config state
  const { prefs, updatePrefs, resetPrefs } = useGlobalHudPrefs();
  const {
    theme: dockTheme,
    updateTheme: updateDockTheme,
    resetTheme: resetDockTheme,
  } = usePanelTheme('maindock', {
    bgColor: '#120616',
    bgOpacity: 92,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
    showBorders: true,
    autoHideHeader: false,
  });
  const [lanUrl, setLanUrl] = useState<string | null>(null);
  const [logStatus, setLogStatus] = useState<ZwiftLogStatus | null>(null);
  const [customLogPath, setCustomLogPath] = useState('');
  const [chaserPen, setChaserPen] = useState(telemetry.config.chaserPen);
  const [targetPen, setTargetPen] = useState(telemetry.config.targetPen);
  const [weightKg, setWeightKg] = useState(
    telemetry.config.riderWeightKg ? String(telemetry.config.riderWeightKg) : ''
  );

  // Appearance global state
  const [globalTheme, setGlobalTheme] = useState<PanelTheme>(() => ({ ...DEFAULT_PANEL_THEME }));
  const [selectedPresetId, setSelectedPresetId] = useState('fs-neon');

  // Windows & Profiles state
  const [openMap, setOpenMap] = useState<Record<string, boolean>>({});
  const [lockPositions, setLockPositions] = useState(false);
  const [addPanelChoice, setAddPanelChoice] = useState('packradar');
  const [profileStore, setProfileStore] = useState<ProfileStoreSnapshot | null>(null);
  const [newProfileName, setNewProfileName] = useState('');
  const [creatingProfile, setCreatingProfile] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Hotkey quick states
  const [clickThrough, setClickThrough] = useState(false);
  const [panelsHidden, setPanelsHidden] = useState(false);
  const [installedMods, setInstalledMods] = useState<InstalledHudMod[]>(() => loadInstalledMods());
  const [modFileDragOver, setModFileDragOver] = useState(false);
  const modFileRef = useRef<HTMLInputElement | null>(null);
  const hudWindowCatalog = getHudWindowCatalog();

  const flash = (ok: boolean, text: string) => {
    setStatusBanner({ ok, text });
  };

  const installModFile = async (file?: File) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json')) {
      flash(false, 'Choose a .fshud-mod.json file.');
      return;
    }

    try {
      const parsed = JSON.parse(await file.text());
      const result = installModFromManifest(parsed);
      if (!result.ok) {
        flash(false, result.error || 'Invalid mod package');
        return;
      }
      setInstalledMods(loadInstalledMods());
      flash(true, `Installed mod: ${result.mod?.name}`);
    } catch (error) {
      flash(false, error instanceof Error ? `Could not read mod file: ${error.message}` : 'Could not read mod file.');
    }
  };

  // Sync Electron open windows, lock positions, profiles
  const refreshElectronState = async () => {
    if (!window.electronOverlay) return;
    try {
      const [openIds, locked, store] = await Promise.all([
        window.electronOverlay.getOpenPanels?.() ?? Promise.resolve([]),
        window.electronOverlay.getLockPositions?.() ?? Promise.resolve(false),
        window.electronOverlay.getProfiles?.() ?? Promise.resolve(null),
      ]);
      const nextMap: Record<string, boolean> = {};
      for (const id of openIds) nextMap[id] = true;
      setOpenMap(nextMap);
      setLockPositions(Boolean(locked));
      if (store) setProfileStore(store);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshElectronState();
    if (!window.electronOverlay) return;
    const offOpen = window.electronOverlay.onPanelOpened?.((panel) => {
      setOpenMap((prev) => ({ ...prev, [panel]: true }));
      void window.electronOverlay?.getProfiles?.().then((s) => s && setProfileStore(s));
    });
    const offClose = window.electronOverlay.onPanelClosed((panel) => {
      setOpenMap((prev) => ({ ...prev, [panel]: false }));
      void window.electronOverlay?.getProfiles?.().then((s) => s && setProfileStore(s));
    });
    const offLock = window.electronOverlay.onLockPositionsChanged?.((locked) => {
      setLockPositions(locked);
    });
    const offClick = window.electronOverlay.onClickThroughChanged((locked) => {
      setClickThrough(locked);
    });
    return () => {
      offOpen?.();
      offClose();
      offLock?.();
      offClick();
    };
  }, []);

  const loadSettingsMeta = () => {
    void fetch(`${apiBase}/api/app/update-check`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.currentVersion === 'string') setUpdateInfo(d);
      })
      .catch(() => {});
    void fetch(`${apiBase}/api/net/status`)
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          n: {
            saved?: {
              roomCode?: string | null;
              role?: 'squad' | 'chaser' | 'target' | 'observer';
              brokerUrl?: string | null;
              autoConnect?: boolean;
            };
          } | null
        ) => {
          if (!n?.saved) return;
          if (n.saved.roomCode) setNetRoomInput(n.saved.roomCode);
          if (n.saved.role) setNetRoleInput(n.saved.role);
          if (n.saved.brokerUrl) setNetBrokerInput(n.saved.brokerUrl);
          setNetAutoConnect(Boolean(n.saved.autoConnect));
        }
      )
      .catch(() => {});
    void fetch(`${apiBase}/api/settings`)
      .then((r) => r.json())
      .then((s: {
        zwiftAuth?: {
          hasSavedLogin?: boolean;
          autoConnect?: boolean;
          username?: string;
          monitorUsername?: string;
        };
        zwiftProfile?: {
          id?: number;
          name: string;
          imageSrc?: string | null;
        } | null;
        lanUrl?: string;
        tacticalConfig?: { wPrimeKj?: number; cpWatts?: number | null };
      }) => {
        if (s.lanUrl) setLanUrl(s.lanUrl);
        if (s.tacticalConfig) {
          if (typeof s.tacticalConfig.wPrimeKj === 'number') {
            setWPrimeKjInput(String(s.tacticalConfig.wPrimeKj));
          }
          if (typeof s.tacticalConfig.cpWatts === 'number') {
            setCpWattsInput(String(s.tacticalConfig.cpWatts));
          }
        }
        if (s.zwiftAuth) {
          setHasSavedLogin(Boolean(s.zwiftAuth.hasSavedLogin));
          if (!authFormOpenRef.current) {
            setRememberLogin(Boolean(s.zwiftAuth.autoConnect ?? true));
            setUsername(s.zwiftAuth.username || '');
            setMonitorUsername(s.zwiftAuth.monitorUsername || '');
          }
        }
        setMainProfile(s.zwiftProfile ?? null);
      })
      .catch(() => {});
  };

  // Poll Zwift settings, log watcher, and relay diagnostics
  useEffect(() => {
    void fetch(`${apiBase}/api/zwift/log`)
      .then((r) => r.json())
      .then((d: ZwiftLogStatus) => {
        setLogStatus(d);
        setCustomLogPath(d.logPath || '');
      })
      .catch(() => {});

    loadSettingsMeta();

    const fetchRelay = () => {
      void fetch(`${apiBase}/api/zwift/relay`)
        .then((r) => r.json())
        .then((d: { relay?: ZwiftRelayStatus }) => {
          if (d.relay) setRelayStatus(d.relay);
        })
        .catch(() => {});
    };
    fetchRelay();
    const timer = window.setInterval(() => {
      fetchRelay();
      loadSettingsMeta();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [apiBase]);

  const effectiveOpen = (id: string): boolean => {
    if (isElectron) return Boolean(openMap[id]);
    return Boolean(openPanelsFallback?.[id]);
  };

  const handleToggleWindow = async (id: string) => {
    if (isElectron && window.electronOverlay) {
      const isOpen = await window.electronOverlay.togglePanel(id, false);
      setOpenMap((prev) => ({ ...prev, [id]: isOpen }));
      await refreshElectronState();
    } else {
      onTogglePanelFallback?.(id);
    }
  };

  const handleOpenWindow = async (id: string) => {
    if (isElectron && window.electronOverlay?.openPanel) {
      await window.electronOverlay.openPanel(id, false);
      setOpenMap((prev) => ({ ...prev, [id]: true }));
      await refreshElectronState();
    } else if (!openPanelsFallback?.[id]) {
      onTogglePanelFallback?.(id);
    }
  };

  const handleToggleLockPositions = async (checked: boolean) => {
    setLockPositions(checked);
    if (isElectron && window.electronOverlay?.setLockPositions) {
      await window.electronOverlay.setLockPositions(checked);
      flash(true, checked ? 'Window positions locked.' : 'Window positions unlocked.');
    }
  };

  const handleZwiftConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setStatusBanner(null);
    try {
      const res = await fetch(`${apiBase}/api/zwift/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          monitorUsername: monitorUsername || undefined,
          monitorPassword: monitorPassword || undefined,
          remember: rememberLogin,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        error?: string;
        profile?: { firstName?: string; lastName?: string };
        zwiftAuth?: { hasSavedLogin?: boolean };
      };
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to connect to Zwift');
      setHasSavedLogin(Boolean(data.zwiftAuth?.hasSavedLogin));
      setAuthFormOpen(false);
      const name = data.profile
        ? `${data.profile.firstName ?? ''} ${data.profile.lastName ?? ''}`.trim()
        : 'Zwift';
      setMainProfile({ name });
      loadSettingsMeta();
      flash(true, `Connected to Zwift as ${name}.`);
      await onRefresh();
    } catch (err) {
      flash(false, err instanceof Error ? err.message : 'Connection failed');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleReconnectSaved = async () => {
    setAuthLoading(true);
    setStatusBanner(null);
    try {
      const r = await fetch(`${apiBase}/api/zwift/connect-saved`, { method: 'POST' });
      const d = (await r.json()) as { success?: boolean; error?: string };
      if (!r.ok || !d.success) throw new Error(d.error || 'Auto-login failed');
      flash(true, 'Reconnected to Zwift using saved login.');
      await onRefresh();
    } catch (err) {
      flash(false, err instanceof Error ? err.message : 'Reconnect failed');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleForgetLogin = async () => {
    await fetch(`${apiBase}/api/zwift/forget`, { method: 'POST' });
    setHasSavedLogin(false);
    setMainProfile(null);
    setUsername('');
    setPassword('');
    setMonitorUsername('');
    setMonitorPassword('');
    flash(true, 'Logged out and cleared saved Zwift credentials.');
    await onRefresh();
  };

  const handleForgetMonitor = async () => {
    await fetch(`${apiBase}/api/zwift/forget-monitor`, { method: 'POST' });
    setMonitorUsername('');
    setMonitorPassword('');
    flash(true, 'Logged out Monitor Zwift account.');
    await onRefresh();
  };

  const handleLoadEvents = async () => {
    setAuthLoading(true);
    try {
      const evRes = await fetch(`${apiBase}/api/zwift/events`);
      const evJson = (await evRes.json()) as {
        success?: boolean;
        events?: ZwiftEventInfo[];
        error?: string;
      };
      if (!evRes.ok || !evJson.success) throw new Error(evJson.error || 'Failed to load events');
      setEvents(evJson.events ?? []);
      flash(true, `Loaded ${evJson.events?.length ?? 0} upcoming Zwift events.`);
    } catch (err) {
      flash(false, err instanceof Error ? err.message : 'Unable to load events');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSelectEvent = async (eventId: number) => {
    setAuthLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/zwift/select-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, chaserPen, targetPen }),
      });
      const data = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to select event');
      flash(true, 'Event pen delay & route distance synced.');
      await onRefresh();
    } catch (err) {
      flash(false, err instanceof Error ? err.message : 'Failed to sync event');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleExportProfile = (profile: HudProfile) => {
    const blob = new Blob([JSON.stringify(profile, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fshud-profile-${profile.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportProfileFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !window.electronOverlay?.importProfile) return;
    try {
      const text = await file.text();
      const res = await window.electronOverlay.importProfile(text);
      if (res?.ok && res.store) {
        setProfileStore(res.store);
        flash(true, 'Profile imported successfully.');
      } else {
        flash(false, res?.error || 'Invalid profile JSON.');
      }
    } catch {
      flash(false, 'Failed to read profile file.');
    }
  };

  const TABS: Array<{
    id: 'about' | 'general' | 'appearance' | 'windows' | 'mods' | 'hotkeys';
    label: string;
  }> = [
    { id: 'about', label: 'ABOUT' },
    { id: 'general', label: 'GENERAL' },
    { id: 'appearance', label: 'APPEARANCE' },
    { id: 'windows', label: 'WINDOWS' },
    { id: 'mods', label: 'MODS' },
    { id: 'hotkeys', label: 'HOTKEYS' },
  ];

  return (
    <div
      className={`flex flex-col text-zinc-100 select-none overflow-hidden bg-gradient-to-b from-[#2b0938] via-[#180724] to-[#0e0415] ${
        standaloneWindow ? 'h-screen w-screen' : 'rounded-xl border border-pink-500/50 max-h-[82vh]'
      }`}
    >
      {/* Top Window Chrome */}
      <div
        className={`flex items-center justify-between bg-[#14061b] px-3.5 py-2 border-b border-pink-500/35 ${
          standaloneWindow && isElectron ? 'drag-region' : ''
        }`}
      >
        <div className="flex items-center gap-2">
          <img
            src="/fs-logo.png"
            alt="FS"
            className="h-5 w-5 object-contain drop-shadow-[0_0_6px_rgba(255,31,142,0.6)]"
            draggable={false}
          />
          <span className="text-sm font-bold tracking-tight text-amber-300">Settings</span>
          <span className="ml-1 rounded bg-pink-500/20 border border-pink-400/45 px-1.5 py-0.5 text-[10px] font-mono-tabular text-pink-200 uppercase">
            Fudging Slacker Hud
          </span>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="no-drag rounded p-1 text-pink-200 hover:bg-pink-500/20 hover:text-white transition"
            title="Close Settings"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* 5-Tab Bar */}
      <div className="flex items-end bg-[#1a0724] border-b border-pink-500/35 px-2 pt-1.5 gap-0.5">
        {TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 text-[11px] font-extrabold tracking-[0.09em] transition rounded-t-md ${
                active
                  ? 'bg-gradient-to-b from-pink-600/45 to-[#2b0938] text-amber-300 border-t-2 border-x border-pink-400 -mb-px'
                  : 'text-white/70 hover:text-pink-200 hover:bg-pink-500/10'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Status Toast */}
      {statusBanner && (
        <div
          className={`mx-4 mt-3 flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
            statusBanner.ok
              ? 'border-emerald-400/40 bg-emerald-950/60 text-emerald-200'
              : 'border-red-400/40 bg-red-950/60 text-red-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {statusBanner.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            {statusBanner.text}
          </span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-white/60 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {/* ================= ABOUT TAB ================= */}
        {tab === 'about' && (
          <div className="space-y-4">
            {/* Brand Hero */}
            <div className="flex items-center justify-center gap-3.5 pt-1 pb-2">
              <img
                src="/fs-logo.png"
                alt="FS Logo"
                className="h-14 w-14 object-contain drop-shadow-[0_0_16px_rgba(255,31,142,0.65)]"
                draggable={false}
              />
              <div>
                <div className="text-2xl font-black tracking-tight text-white leading-none">
                  FUDGING SLACKER HUD
                </div>
                <div className="mt-1 text-xs font-semibold tracking-wider text-amber-300 uppercase">
                  Standalone Zwift Racing &amp; Chase Overlay
                </div>
              </div>
            </div>

            {/* Version & Zwift Account Rows */}
            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-[150px_1fr] items-start gap-2">
                <span className="text-white/80 font-medium pt-0.5">Version &amp; Updates:</span>
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-tabular text-white font-semibold">
                      v{updateInfo?.currentVersion || '1.1.6'}
                    </span>
                    <button
                      type="button"
                      disabled={checkingUpdate || updatingApp}
                      onClick={async () => {
                        setCheckingUpdate(true);
                        try {
                          const res = await fetch(`${apiBase}/api/app/update-check`);
                          if (res.ok) {
                            const d = (await res.json()) as {
                              currentVersion: string;
                              latestVersion: string;
                              updateAvailable: boolean;
                              downloadUrl?: string | null;
                              assetName?: string | null;
                              assetSizeBytes?: number;
                              releaseNotes?: string;
                              url: string;
                            };
                            setUpdateInfo(d);
                            flash(
                              true,
                              d.updateAvailable
                                ? `Update v${d.latestVersion} is ready to install right from the HUD!`
                                : `You are running the latest release (v${d.currentVersion}).`
                            );
                          }
                        } finally {
                          setCheckingUpdate(false);
                        }
                      }}
                      className="cursor-pointer rounded border border-pink-400/50 bg-pink-500/20 px-2 py-0.5 text-[11px] font-bold text-pink-200 hover:bg-pink-500/30 transition disabled:opacity-50"
                    >
                      {checkingUpdate ? 'Checking...' : 'Check Updates'}
                    </button>
                    {updateInfo?.updateAvailable && updateInfo.downloadUrl && isElectron && (
                      <button
                        type="button"
                        disabled={updatingApp}
                        onClick={async () => {
                          setUpdatingApp(true);
                          setUpdateProgress({ status: 'downloading', progressPct: 0, downloadedBytes: 0, totalBytes: updateInfo.assetSizeBytes || 0 });
                          const poller = window.setInterval(async () => {
                            try {
                              const pr = await fetch(`${apiBase}/api/app/update-progress`);
                              if (pr.ok) {
                                const ps = (await pr.json()) as {
                                  status: string;
                                  progressPct: number;
                                  downloadedBytes: number;
                                  totalBytes: number;
                                };
                                setUpdateProgress(ps);
                              }
                            } catch {
                              // ignore
                            }
                          }, 350);
                          try {
                            const dlRes = await fetch(`${apiBase}/api/app/download-update`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                downloadUrl: updateInfo.downloadUrl,
                                assetName: updateInfo.assetName,
                              }),
                            });
                            const dlData = (await dlRes.json()) as {
                              success?: boolean;
                              filePath?: string;
                              error?: string;
                            };
                            if (!dlRes.ok || !dlData.success || !dlData.filePath) {
                              throw new Error(dlData.error || 'Update download failed');
                            }
                            setUpdateProgress({ status: 'installing', progressPct: 100, downloadedBytes: 1, totalBytes: 1 });
                            flash(true, `Downloaded v${updateInfo.latestVersion}! Launching installer & closing HUD...`);
                            const inst = await window.electronOverlay?.installUpdate?.(dlData.filePath);
                            if (inst && !inst.ok) {
                              throw new Error(inst.error || 'Could not launch installer');
                            }
                          } catch (err) {
                            flash(false, err instanceof Error ? err.message : 'Update failed');
                            setUpdatingApp(false);
                          } finally {
                            window.clearInterval(poller);
                          }
                        }}
                        className="cursor-pointer rounded bg-emerald-400 px-2.5 py-0.5 text-[11px] font-black text-zinc-950 hover:bg-emerald-300 shadow-[0_0_12px_rgba(52,211,153,0.55)] transition disabled:opacity-60"
                      >
                        {updatingApp
                          ? `Updating ${updateProgress?.progressPct ?? 0}%...`
                          : `Download & Install v${updateInfo.latestVersion}`}
                      </button>
                    )}
                    {updateInfo?.url && (
                      <a
                        href={updateInfo.url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-200 hover:bg-amber-500/25"
                      >
                        {updateInfo.updateAvailable ? 'Release Page' : 'GitHub Releases'}
                      </a>
                    )}
                  </div>
                  {updatingApp && updateProgress && (
                    <div className="space-y-1">
                      <div className="h-2 w-full rounded-full bg-black/60 overflow-hidden border border-emerald-400/40">
                        <div
                          className="h-full bg-gradient-to-r from-emerald-400 to-amber-300 transition-all duration-300"
                          style={{ width: `${Math.max(4, updateProgress.progressPct)}%` }}
                        />
                      </div>
                      <div className="text-[10px] font-mono-tabular text-emerald-200">
                        {updateProgress.status === 'installing'
                          ? 'Launching installer & closing HUD...'
                          : `Downloading ${updateInfo?.assetName || 'installer'} — ${updateProgress.progressPct}%${
                              updateProgress.totalBytes > 0
                                ? ` (${(updateProgress.downloadedBytes / 1048576).toFixed(1)} / ${(updateProgress.totalBytes / 1048576).toFixed(1)} MB)`
                                : ''
                            }`}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-[150px_1fr] items-center gap-2">
                <span className="text-white/80 font-medium">Zwift Profile:</span>
                <div className="flex items-center gap-2 min-w-0">
                  {mainProfile?.imageSrc && (
                    <img
                      src={mainProfile.imageSrc}
                      alt={mainProfile.name}
                      className="h-6 w-6 rounded-full object-cover border border-white/30 shrink-0"
                    />
                  )}
                  <span className="font-bold text-amber-300 truncate">
                    {mainProfile?.name || 'Not Signed In'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-[150px_1fr] items-center gap-2">
                <span className="text-white/80 font-medium">Main Zwift Login:</span>
                <div className="flex items-center gap-2 min-w-0">
                  {username || hasSavedLogin ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowMainEmail((s) => !s)}
                        title={showMainEmail ? 'Hide login email' : 'Show login email'}
                        className="text-white/60 hover:text-white shrink-0"
                      >
                        {showMainEmail ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                      <span className="font-mono-tabular text-white/90 truncate">
                        {showMainEmail ? username : '••••••••••••••••••'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAuthFormOpen((o) => !o)}
                        className="rounded bg-white/15 border border-white/25 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-white/25 transition shrink-0"
                      >
                        {authFormOpen ? 'Hide' : 'Edit'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleForgetLogin()}
                        className="rounded bg-white px-2.5 py-0.5 text-[11px] font-bold text-zinc-900 hover:bg-zinc-200 transition shrink-0"
                      >
                        Logout
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAuthFormOpen((o) => !o)}
                      className="rounded bg-amber-400 px-3 py-1 text-[11px] font-extrabold text-zinc-950 hover:bg-amber-300 transition"
                    >
                      {authFormOpen ? 'Hide Sign In' : 'Sign In to Zwift'}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-[150px_1fr] items-center gap-2">
                <span className="text-white/80 font-medium">Monitor Zwift Login:</span>
                <div className="flex items-center gap-2 min-w-0">
                  {monitorUsername ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowMonitorEmail((s) => !s)}
                        title={showMonitorEmail ? 'Hide monitor email' : 'Show monitor email'}
                        className="text-white/60 hover:text-white shrink-0"
                      >
                        {showMonitorEmail ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                      <span className="font-mono-tabular text-white/90 truncate">
                        {showMonitorEmail ? monitorUsername : '••••••••••••••••••'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleForgetMonitor()}
                        className="rounded bg-white px-2.5 py-0.5 text-[11px] font-bold text-zinc-900 hover:bg-zinc-200 transition shrink-0"
                      >
                        Logout
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAuthFormOpen(true)}
                      className="rounded bg-white/15 border border-white/25 px-2.5 py-0.5 text-[11px] font-semibold text-white/90 hover:bg-white/25 transition"
                    >
                      Add Monitor Account
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-[150px_1fr] items-center gap-2">
                <span className="text-white/80 font-medium">Zwift Connection:</span>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-mono-tabular font-bold uppercase ${
                      relayStatus?.state === 'streaming'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                        : telemetry.connected
                          ? 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                          : 'bg-white/10 text-zinc-300 border border-white/20'
                    }`}
                  >
                    {relayStatus?.state === 'streaming'
                      ? `CONNECTED · ${relayStatus.nearbyTracked} RIDERS`
                      : telemetry.source === 'zwift'
                        ? 'CONNECTED'
                        : telemetry.source.toUpperCase()}
                  </span>
                  <button
                    type="button"
                    onClick={() => void (hasSavedLogin ? handleReconnectSaved() : onRefresh())}
                    disabled={authLoading}
                    title="Reconnect / Refresh Zwift Connection"
                    className="rounded bg-white p-1 text-zinc-900 hover:bg-zinc-200 transition"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${authLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
            </div>

            {/* Expandable Zwift Login & Monitor Account Form */}
            {authFormOpen && (
              <form
                onSubmit={handleZwiftConnect}
                className="rounded-lg border border-white/20 bg-black/35 p-3.5 space-y-3"
              >
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-white/70 mb-1">
                      Main Zwift Email
                    </label>
                    <input
                      type="email"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="rider@example.com"
                      className="w-full rounded border border-white/20 bg-black/50 px-2.5 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-white/70 mb-1">
                      Main Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded border border-white/20 bg-black/50 px-2.5 py-1.5 text-xs text-white focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-pink-200/80 mb-1">
                      Monitor Email (Free 2nd Acct)
                    </label>
                    <input
                      type="email"
                      value={monitorUsername}
                      onChange={(e) => setMonitorUsername(e.target.value)}
                      placeholder="monitor@example.com"
                      className="w-full rounded border border-white/20 bg-black/50 px-2.5 py-1.5 text-xs text-white focus:border-pink-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-wider text-pink-200/80 mb-1">
                      Monitor Password
                    </label>
                    <input
                      type="password"
                      value={monitorPassword}
                      onChange={(e) => setMonitorPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded border border-white/20 bg-black/50 px-2.5 py-1.5 text-xs text-white focus:border-pink-400 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs text-white/85 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberLogin}
                      onChange={(e) => setRememberLogin(e.target.checked)}
                      className="h-3.5 w-3.5 accent-pink-500"
                    />
                    Remember &amp; auto-connect on startup
                  </label>
                  <button
                    type="submit"
                    disabled={authLoading}
                    className="rounded bg-amber-400 px-3.5 py-1.5 text-xs font-extrabold text-zinc-950 hover:bg-amber-300 disabled:opacity-50 transition"
                  >
                    {authLoading ? 'Connecting...' : 'Connect to Zwift'}
                  </button>
                </div>
              </form>
            )}

            {/* Live Relay Diagnostics */}
            {relayStatus?.enabled && (
              <div className="rounded-lg border border-white/15 bg-black/35 p-3 space-y-1.5 font-mono-tabular text-[11px]">
                <div className="flex items-center justify-between text-pink-200 font-bold text-[10px] uppercase tracking-wider">
                  <span className="inline-flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 text-emerald-400" />
                    Direct Zwift Encrypted Game Relay
                  </span>
                  <span>
                    #{relayStatus.watchingRiderId ?? '—'} · W{relayStatus.worldId}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-white/90">
                  <div>
                    <span className="text-white/50 text-[10px] block">RELAY ID</span>
                    {relayStatus.relayId ?? '—'}
                  </div>
                  <div>
                    <span className="text-white/50 text-[10px] block">TX / RX</span>
                    <span className="text-emerald-300">
                      {relayStatus.packetsTx} / {relayStatus.packetsRx}
                    </span>
                  </div>
                  <div>
                    <span className="text-white/50 text-[10px] block">PELOTON</span>
                    <span className="text-sky-300">{relayStatus.nearbyTracked} live</span>
                  </div>
                </div>
                {(relayStatus.tcpHost || relayStatus.udpHost) && (
                  <div className="text-[10px] text-white/60 truncate">
                    TCP: {relayStatus.tcpHost ?? '—'} ({relayStatus.tcpRx ?? 0}) · UDP:{' '}
                    {relayStatus.udpHost ?? '—'} ({relayStatus.udpRx ?? 0})
                  </div>
                )}
                {relayStatus.lastError && (
                  <div className="text-[10px] text-red-300 break-words">
                    {relayStatus.lastError}
                  </div>
                )}
              </div>
            )}

            {/* Upcoming Zwift Events Quick Picker */}
            <div className="rounded-lg border border-white/15 bg-black/25 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-white/90">
                  <Calendar className="h-3.5 w-3.5 text-amber-300" />
                  Zwift Events &amp; Chase Pens
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleLoadEvents()}
                    disabled={authLoading}
                    className="rounded bg-white/15 border border-white/20 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25 transition"
                  >
                    Browse Events
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`${apiBase}/api/source/simulator`, { method: 'POST' });
                      flash(true, 'Switched to built-in race simulator.');
                      await onRefresh();
                    }}
                    className="rounded bg-white/10 border border-white/15 px-2.5 py-1 text-[11px] text-white/80 hover:bg-white/20 transition"
                  >
                    Simulator
                  </button>
                </div>
              </div>
              {events.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <input
                    type="text"
                    value={eventFilter}
                    onChange={(e) => setEventFilter(e.target.value)}
                    placeholder="Filter events (e.g. Chase, Race)..."
                    className="w-full rounded border border-white/20 bg-black/45 px-2.5 py-1 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {events
                      .filter((ev) =>
                        ev.name.toLowerCase().includes(eventFilter.trim().toLowerCase())
                      )
                      .slice(0, 20)
                      .map((ev) => (
                        <div
                          key={ev.id}
                          className="flex items-center justify-between gap-2 rounded bg-black/40 px-2.5 py-1.5 text-xs"
                        >
                          <span className="truncate font-medium text-white">{ev.name}</span>
                          <button
                            type="button"
                            onClick={() => void handleSelectEvent(ev.id)}
                            className="shrink-0 rounded bg-amber-400 px-2 py-0.5 text-[10px] font-bold text-zinc-950 hover:bg-amber-300"
                          >
                            Load Pens
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>

            <hr className="border-white/15" />

            {/* Maintenance Section (Photo 5 style) */}
            <div className="space-y-2.5">
              <div className="text-xs font-extrabold uppercase tracking-wider text-white/90">
                MAINTENANCE:
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    resetAllPanelThemes();
                    resetPrefs();
                    await window.electronOverlay?.resetAllBounds?.();
                    flash(true, 'Reset all HUD styles, preferences, and window positions to defaults.');
                  }}
                  className="rounded bg-red-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-red-500 transition shadow"
                >
                  Reset to defaults
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onRefresh();
                    flash(true, 'Refreshed live Zwift telemetry and athlete cache.');
                  }}
                  className="rounded bg-white px-3.5 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200 transition shadow"
                >
                  Refresh Live Data
                </button>
                {isElectron && (
                  <button
                    type="button"
                    onClick={() => void window.electronOverlay?.restartApp?.()}
                    className="rounded bg-white px-3.5 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200 transition shadow"
                  >
                    Restart
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setTab('appearance')}
                  className="rounded border border-pink-400/60 bg-pink-500/20 px-3 py-1.5 text-xs font-bold text-pink-200 hover:bg-pink-500/30 transition"
                >
                  Dock &amp; HUD Colours
                </button>
                <button
                  type="button"
                  onClick={() => (ble.connected ? ble.disconnect() : void ble.connect())}
                  disabled={!ble.supported && !ble.connected}
                  className="inline-flex items-center gap-1.5 rounded border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40 transition"
                >
                  <Bluetooth className="h-3.5 w-3.5" />
                  {ble.connected ? `BLE: ${ble.deviceName}` : 'Pair BLE Trainer'}
                </button>
                <button
                  type="button"
                  onClick={() => updatePrefs({ voiceCallouts: !prefs.voiceCallouts })}
                  className={`rounded border px-3 py-1.5 text-xs font-bold transition ${
                    prefs.voiceCallouts
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : 'border-white/20 bg-white/10 text-zinc-300 hover:bg-white/20'
                  }`}
                >
                  Voice: {prefs.voiceCallouts ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await exportDiscordRaceCard(telemetry);
                    flash(true, 'Exported Discord Race Card PNG.');
                  }}
                  className="inline-flex items-center gap-1.5 rounded border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/25 transition"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Race Card
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================= GENERAL TAB ================= */}
        {tab === 'general' && (
          <div className="space-y-4 text-xs">
            {/* Server & Connection Info (Photo 2 style) */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-[165px_1fr] items-center gap-2">
                <span className="text-white/85 font-medium">Web Server:</span>
                <span
                  className={`inline-flex items-center gap-1.5 font-mono-tabular font-bold ${
                    wsConnected ? 'text-emerald-300' : 'text-red-300'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full bg-current" />
                  {wsConnected ? 'Running (WS Live)' : 'Offline'}
                </span>
              </div>
              <div className="grid grid-cols-[165px_1fr] items-center gap-2">
                <span className="text-white/85 font-medium">Web Server URL (LAN):</span>
                <span className="font-mono-tabular underline text-sky-200 select-text">
                  {lanUrl || apiBase}
                </span>
              </div>
              <div className="grid grid-cols-[165px_1fr] items-center gap-2">
                <span className="text-white/85 font-medium">Direct BLE Trainer:</span>
                <div className="flex items-center gap-2">
                  {ble.connected ? (
                    <>
                      <span className="text-emerald-300 font-semibold">
                        {ble.deviceName} ({ble.powerW ?? 0}W)
                      </span>
                      <button
                        type="button"
                        onClick={ble.disconnect}
                        className="rounded bg-white/15 px-2.5 py-0.5 text-[11px] hover:bg-white/25"
                      >
                        Disconnect
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void ble.connect()}
                      disabled={!ble.supported}
                      className="inline-flex items-center gap-1.5 rounded bg-pink-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-pink-500 disabled:opacity-40"
                    >
                      <Bluetooth className="h-3 w-3" />
                      Pair BLE Trainer
                    </button>
                  )}
                </div>
              </div>
            </div>

            <hr className="border-white/15" />

            {/* Zwift Log.txt Watcher */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-white/90">
                  <FileText className="h-3.5 w-3.5 text-emerald-300" />
                  ZWIFT LOG.TXT WATCHER:
                </span>
                <span className="font-mono-tabular text-[10px] text-emerald-300 uppercase">
                  {logStatus?.exists ? 'FOUND' : 'WAITING'}
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customLogPath}
                  onChange={(e) => setCustomLogPath(e.target.value)}
                  placeholder="C:\Users\...\Documents\Zwift\Logs\Log.txt"
                  className="flex-1 rounded border border-white/20 bg-black/40 px-2.5 py-1.5 text-[11px] font-mono-tabular text-white focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await fetch(`${apiBase}/api/zwift/log/start`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ path: customLogPath }),
                    });
                    if (res.ok) {
                      const d = (await res.json()) as ZwiftLogStatus;
                      setLogStatus(d);
                      setCustomLogPath(d.logPath);
                      flash(true, 'Updated Zwift Log.txt watch path.');
                    }
                  }}
                  className="rounded bg-white px-3 py-1 text-[11px] font-bold text-zinc-900 hover:bg-zinc-200"
                >
                  Watch
                </button>
              </div>
            </div>

            <hr className="border-white/15" />

            {/* STATS & TACTICAL RACING Section */}
            <div className="space-y-2.5">
              <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                TACTICAL RACING &amp; W&apos;BAL SETTINGS:
              </div>

              <div className="grid grid-cols-[185px_1fr] items-center gap-2">
                <span className="text-white/90 font-semibold">W&apos;bal Capacity (kJ):</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={5}
                    max={50}
                    step={0.5}
                    value={wPrimeKjInput}
                    onChange={(e) => setWPrimeKjInput(e.target.value)}
                    className="w-24 rounded border border-pink-500/45 bg-black/50 px-2 py-1 text-xs font-mono-tabular text-white focus:border-amber-400 focus:outline-none"
                  />
                  <span className="text-[11px] text-pink-200/80">kJ (e.g. 15–25)</span>
                </div>
              </div>

              <div className="grid grid-cols-[185px_1fr] items-center gap-2">
                <span className="text-white/90 font-semibold">CP / FTP Override (W):</span>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={80}
                    max={600}
                    step={1}
                    value={cpWattsInput}
                    onChange={(e) => setCpWattsInput(e.target.value)}
                    placeholder="Auto (Zwift FTP)"
                    className="w-32 rounded border border-pink-500/45 bg-black/50 px-2 py-1 text-xs font-mono-tabular text-white placeholder:text-zinc-500 focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const wKj = Number(wPrimeKjInput);
                      const cpVal = cpWattsInput.trim() === '' ? null : Number(cpWattsInput);
                      const res = await fetch(`${apiBase}/api/tactical/config`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          ...(Number.isFinite(wKj) && wKj > 0 ? { wPrimeKj: wKj } : {}),
                          cpWatts: cpVal !== null && Number.isFinite(cpVal) ? cpVal : null,
                        }),
                      });
                      if (res.ok) {
                        flash(
                          true,
                          `Saved W'bal = ${wKj.toFixed(1)} kJ${cpVal ? ` & CP = ${cpVal}W` : ' (using Zwift FTP)'}.`
                        );
                      }
                    }}
                    className="cursor-pointer rounded bg-amber-400 px-3 py-1 text-[11px] font-black text-zinc-950 hover:bg-amber-300 transition"
                  >
                    Save W&apos;bal
                  </button>
                </div>
              </div>

              <label className="grid grid-cols-[185px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/90">Live Attack &amp; Split Alerts:</span>
                <input
                  type="checkbox"
                  checked={prefs.attackAlerts}
                  onChange={(e) => updatePrefs({ attackAlerts: e.target.checked })}
                  className="h-4 w-4 accent-pink-500"
                />
              </label>

              <label className="grid grid-cols-[185px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/90">Hands-Free Voice Callouts:</span>
                <input
                  type="checkbox"
                  checked={prefs.voiceCallouts}
                  onChange={(e) => updatePrefs({ voiceCallouts: e.target.checked })}
                  className="h-4 w-4 accent-pink-500"
                />
              </label>

              <label className="grid grid-cols-[185px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/90">Auto-Zoom Climbs/Sprints:</span>
                <input
                  type="checkbox"
                  checked={prefs.autoZoomSegments}
                  onChange={(e) => updatePrefs({ autoZoomSegments: e.target.checked })}
                  className="h-4 w-4 accent-pink-500"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await exportDiscordRaceCard(telemetry);
                    flash(
                      ok,
                      ok
                        ? 'Exported Fudging Slackers Discord Race Card PNG (downloaded & copied)!'
                        : 'Could not render race card.'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-gradient-to-r from-pink-600 to-amber-500 px-3 py-1.5 text-xs font-black text-white shadow hover:brightness-110 transition"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Export Discord Race Card (PNG)
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`${apiBase}/api/tactical/reset`, { method: 'POST' });
                    flash(true, "Reset W'bal tank, power peaks, and draft kJ saved.");
                  }}
                  className="rounded-lg border border-pink-500/40 bg-pink-500/15 px-3 py-1.5 text-xs font-bold text-pink-200 hover:bg-pink-500/25 transition"
                >
                  Reset W&apos;bal &amp; Peaks
                </button>
              </div>

              {/* Live Net-Connect (Multi-PC Internet Time Tracking) */}
              <div className="rounded-lg border border-emerald-400/40 bg-emerald-950/25 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-emerald-300">
                    ðŸŒ Live Net-Connect (Multi-PC Time Tracking)
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                      telemetry?.netSync?.connected
                        ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/60'
                        : telemetry?.netSync?.connecting
                          ? 'bg-amber-500/25 text-amber-200 border border-amber-400/60'
                          : 'bg-white/10 text-zinc-300'
                    }`}
                  >
                    {telemetry?.netSync?.connected
                      ? `ONLINE · ${telemetry.netSync.peerCount} PC${telemetry.netSync.peerCount === 1 ? '' : 's'}`
                      : telemetry?.netSync?.connecting
                        ? 'CONNECTING...'
                        : 'OFFLINE'}
                  </span>
                </div>
                <div className="text-[11px] text-zinc-300 leading-snug">
                  Connect 2+ computers over the internet with the same Room Code for sub-second 1Hz Chase Race gaps between Target and Chaser Pens, plus live FS Squad telemetry — no port forwarding needed.
                </div>
                <div className="grid grid-cols-[135px_1fr] items-center gap-2">
                  <span className="text-white/90 text-xs font-semibold">Room Code:</span>
                  <input
                    type="text"
                    value={netRoomInput}
                    onChange={(e) => setNetRoomInput(e.target.value.toUpperCase())}
                    placeholder="FS-CHASE"
                    className="rounded border border-emerald-400/40 bg-black/50 px-2 py-1 text-xs font-mono-tabular font-bold uppercase text-white focus:border-emerald-300 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-[135px_1fr] items-center gap-2">
                  <span className="text-white/90 text-xs font-semibold">This PC&apos;s Role:</span>
                  <select
                    value={netRoleInput}
                    onChange={(e) =>
                      setNetRoleInput(e.target.value as 'squad' | 'chaser' | 'target' | 'observer')
                    }
                    className="rounded border border-emerald-400/40 bg-[#1a0724] px-2 py-1 text-xs font-semibold text-white focus:border-emerald-300 focus:outline-none"
                  >
                    <option value="chaser">Chaser Pen (broadcasts live Chaser timing)</option>
                    <option value="target">Target Pen (broadcasts live Target timing)</option>
                    <option value="squad">Squad / TTT Rider (shares W&apos;bal, watts &amp; gaps)</option>
                    <option value="observer">DS / Observer (watch both pens live)</option>
                  </select>
                </div>
                <div className="grid grid-cols-[135px_1fr] items-center gap-2">
                  <span className="text-zinc-400 text-xs">Custom Relay (opt):</span>
                  <input
                    type="text"
                    value={netBrokerInput}
                    onChange={(e) => setNetBrokerInput(e.target.value)}
                    placeholder="Leave blank for built-in cloud WSS relay"
                    className="rounded border border-white/15 bg-black/40 px-2 py-1 text-[11px] font-mono-tabular text-zinc-200 focus:border-emerald-300 focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-zinc-200">
                    <input
                      type="checkbox"
                      checked={netAutoConnect}
                      onChange={(e) => setNetAutoConnect(e.target.checked)}
                      className="h-3.5 w-3.5 accent-emerald-400"
                    />
                    <span>Auto-connect on launch</span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    {telemetry?.netSync?.connected && (
                      <button
                        type="button"
                        onClick={async () => {
                          await fetch(`${apiBase}/api/net/disconnect`, { method: 'POST' });
                          flash(true, 'Disconnected from Live Net-Connect room.');
                          await onRefresh();
                        }}
                        className="cursor-pointer rounded border border-red-400/60 bg-red-500/20 px-2.5 py-1 text-[11px] font-bold text-red-200 hover:bg-red-500/30"
                      >
                        Disconnect
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await fetch(`${apiBase}/api/net/connect`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            roomCode: netRoomInput,
                            role: netRoleInput,
                            brokerUrl: netBrokerInput.trim() || null,
                            autoConnect: netAutoConnect,
                          }),
                        });
                        if (res.ok) {
                          flash(true, `Connected to Live Net-Connect room ${netRoomInput.toUpperCase()} (${netRoleInput.toUpperCase()}).`);
                          await onRefresh();
                        }
                      }}
                      className="cursor-pointer rounded bg-emerald-400 px-3 py-1 text-[11px] font-black text-zinc-950 hover:bg-emerald-300 transition"
                    >
                      {telemetry?.netSync?.connected ? 'Update / Sync' : 'Connect Live'}
                    </button>
                  </div>
                </div>
              </div>

              <hr className="border-pink-500/20 my-2" />

              <div className="text-xs font-extrabold uppercase tracking-wider text-white/90">
                STATS &amp; RACE:
              </div>

              <label className="grid grid-cols-[165px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/85">Auto reset for events:</span>
                <input
                  type="checkbox"
                  checked={prefs.autoResetEvents}
                  onChange={(e) => updatePrefs({ autoResetEvents: e.target.checked })}
                  className="h-4 w-4 accent-pink-500"
                />
              </label>

              <label className="grid grid-cols-[165px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/85">Auto lap (Distance):</span>
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={prefs.autoLapEnabled}
                    onChange={(e) => updatePrefs({ autoLapEnabled: e.target.checked })}
                    className="h-4 w-4 accent-pink-500"
                  />
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={prefs.autoLapIntervalKm}
                    onChange={(e) =>
                      updatePrefs({ autoLapIntervalKm: Math.max(1, Number(e.target.value) || 5) })
                    }
                    className="w-20 rounded bg-white px-2 py-1 text-xs font-mono-tabular text-zinc-900"
                  />
                  <span className="text-white/80">km</span>
                </div>
              </label>

              <div className="grid grid-cols-[165px_1fr] items-center gap-2">
                <span className="text-white/85">Power Zones:</span>
                <select
                  value={prefs.powerZones}
                  onChange={(e) =>
                    updatePrefs({ powerZones: e.target.value as 'coggan7' | 'polarized5' })
                  }
                  className="w-48 rounded bg-white px-2 py-1 text-xs font-semibold text-zinc-900"
                >
                  <option value="coggan7">Coggan (7 Zones)</option>
                  <option value="polarized5">Polarized (5 Zones)</option>
                </select>
              </div>

              <div className="grid grid-cols-[165px_1fr] items-center gap-2">
                <span className="text-white/85">Sweet Spot Zone:</span>
                <select
                  value={prefs.sweetSpot}
                  onChange={(e) =>
                    updatePrefs({ sweetSpot: e.target.value as 'disabled' | 'enabled' })
                  }
                  className="w-48 rounded bg-white px-2 py-1 text-xs font-semibold text-zinc-900"
                >
                  <option value="disabled">Disabled</option>
                  <option value="enabled">Enabled (88–94% FTP)</option>
                </select>
              </div>

              <div className="grid grid-cols-[165px_1fr] items-center gap-2 pt-1">
                <span className="text-white/85">Chase Pens &amp; Weight:</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    value={chaserPen}
                    onChange={(e) => setChaserPen(e.target.value)}
                    placeholder="PEN C"
                    className="w-20 rounded bg-white px-2 py-1 text-xs font-mono-tabular font-bold text-zinc-900"
                  />
                  <span className="text-white/60">vs</span>
                  <input
                    value={targetPen}
                    onChange={(e) => setTargetPen(e.target.value)}
                    placeholder="PEN D"
                    className="w-20 rounded bg-white px-2 py-1 text-xs font-mono-tabular font-bold text-zinc-900"
                  />
                  <input
                    type="number"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                    placeholder="75 kg"
                    className="w-20 rounded bg-white px-2 py-1 text-xs font-mono-tabular text-zinc-900"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await onUpdateConfig({
                        chaserPen: chaserPen.trim().toUpperCase() || 'PEN C',
                        targetPen: targetPen.trim().toUpperCase() || 'PEN D',
                        riderWeightKg: weightKg ? Number(weightKg) : null,
                      });
                      flash(true, 'Saved Chase pen labels & rider weight.');
                    }}
                    className="rounded bg-amber-400 px-2.5 py-1 text-xs font-extrabold text-zinc-950 hover:bg-amber-300"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= APPEARANCE TAB ================= */}
        {tab === 'appearance' && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                MAIN HUD DOCK COLOURS &amp; TRANSPARENCY:
              </div>
              <PanelAppearanceBar
                theme={dockTheme}
                onChange={(patch) => {
                  updateDockTheme(patch);
                  void window.electronOverlay?.broadcastThemeUpdated?.();
                }}
                onReset={() => {
                  resetDockTheme();
                  void window.electronOverlay?.broadcastThemeUpdated?.();
                }}
                borderLabel="Border"
                accentLabel="Status"
                showAutoHideToggle
              />
            </div>

            <hr className="border-white/15" />

            <div className="text-xs font-extrabold uppercase tracking-wider text-white/90">
              ALL WINDOWS:
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-[175px_1fr] items-center gap-2">
                <span className="text-white/85">Default Theme:</span>
                <select
                  value={selectedPresetId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedPresetId(id);
                    const preset = THEME_PRESETS.find((p) => p.id === id);
                    if (preset) {
                      setGlobalTheme((prev) => ({
                        ...prev,
                        bgColor: preset.bgColor,
                        borderColor: preset.borderColor,
                        accentColor: preset.accentColor,
                        textColor: preset.textColor,
                      }));
                    }
                  }}
                  className="w-52 rounded bg-white px-2.5 py-1 text-xs font-semibold text-zinc-900"
                >
                  {THEME_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <label className="grid grid-cols-[175px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/85">Color deficiency mode:</span>
                <input
                  type="checkbox"
                  checked={prefs.colorDeficiency}
                  onChange={(e) => updatePrefs({ colorDeficiency: e.target.checked })}
                  className="h-4 w-4 accent-pink-500"
                />
              </label>

              <label className="grid grid-cols-[175px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/85">Imperial units (mph / mi):</span>
                <input
                  type="checkbox"
                  checked={prefs.units === 'imperial'}
                  onChange={(e) =>
                    updatePrefs({ units: e.target.checked ? 'imperial' : 'metric' })
                  }
                  className="h-4 w-4 accent-pink-500"
                />
              </label>

              <label className="grid grid-cols-[175px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/85">Auto-hide window headers:</span>
                <input
                  type="checkbox"
                  checked={globalTheme.autoHideHeader}
                  onChange={(e) =>
                    setGlobalTheme((prev) => ({ ...prev, autoHideHeader: e.target.checked }))
                  }
                  className="h-4 w-4 accent-pink-500"
                />
              </label>

              <label className="grid grid-cols-[175px_1fr] items-center gap-2 cursor-pointer">
                <span className="text-white/85">Show window borders:</span>
                <input
                  type="checkbox"
                  checked={globalTheme.showBorders}
                  onChange={(e) =>
                    setGlobalTheme((prev) => ({ ...prev, showBorders: e.target.checked }))
                  }
                  className="h-4 w-4 accent-pink-500"
                />
              </label>

              <hr className="border-white/15" />

              <div className="text-xs font-extrabold uppercase tracking-wider text-white/90">
                TRANSPARENCY &amp; COLORS:
              </div>

              <div className="grid grid-cols-[175px_1fr] items-center gap-2">
                <span className="text-white/85">Background opacity:</span>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={globalTheme.bgOpacity}
                    onChange={(e) =>
                      setGlobalTheme((prev) => ({ ...prev, bgOpacity: Number(e.target.value) }))
                    }
                    className="flex-1 accent-pink-500"
                  />
                  <span className="w-10 text-right font-mono-tabular font-bold">
                    {globalTheme.bgOpacity}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setGlobalTheme((prev) => ({ ...prev, bgOpacity: 0 }))}
                    className="rounded bg-white/15 border border-white/20 px-2 py-0.5 text-[10px] font-bold hover:bg-white/25"
                  >
                    0% No BG
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-[175px_1fr] items-center gap-2">
                <span className="text-white/85">HUD text/line opacity:</span>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={35}
                    max={100}
                    value={Math.round(globalTheme.windowOpacity * 100)}
                    onChange={(e) =>
                      setGlobalTheme((prev) => ({
                        ...prev,
                        windowOpacity: Number(e.target.value) / 100,
                      }))
                    }
                    className="flex-1 accent-amber-400"
                  />
                  <span className="w-10 text-right font-mono-tabular font-bold">
                    {Math.round(globalTheme.windowOpacity * 100)}%
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2 pt-1">
                {(
                  [
                    ['BG Color', 'bgColor'],
                    ['Border', 'borderColor'],
                    ['Accent', 'accentColor'],
                    ['Text', 'textColor'],
                  ] as const
                ).map(([label, key]) => (
                  <label
                    key={key}
                    className="flex flex-col items-center gap-1 rounded bg-black/30 border border-white/15 p-2 cursor-pointer"
                  >
                    <span className="text-[10px] text-white/75 uppercase">{label}</span>
                    <input
                      type="color"
                      value={globalTheme[key]}
                      onChange={(e) =>
                        setGlobalTheme((prev) => ({ ...prev, [key]: e.target.value }))
                      }
                      className="h-6 w-12 rounded border border-white/30 bg-transparent cursor-pointer"
                    />
                  </label>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    applyThemeToAllPanels(globalTheme, false);
                    flash(true, 'Applied appearance settings to all open HUD windows.');
                  }}
                  className="rounded bg-amber-400 px-4 py-1.5 text-xs font-extrabold text-zinc-950 hover:bg-amber-300 transition shadow"
                >
                  Apply to All Windows
                </button>
                <button
                  type="button"
                  onClick={() => {
                    resetAllPanelThemes();
                    setGlobalTheme({ ...DEFAULT_PANEL_THEME });
                    setSelectedPresetId('fs-neon');
                    flash(true, 'Reset all HUD windows to default transparent FS Neon style.');
                  }}
                  className="rounded bg-white/15 border border-white/25 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 transition"
                >
                  Reset All Styles
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================= WINDOWS & PROFILES TAB (Photo 1) ================= */}
        {tab === 'windows' && (
          <div className="space-y-4">
            {/* Active Windows Header + Lock Positions */}
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-white">
                ACTIVE WINDOWS:
              </span>
              <label className="flex items-center gap-2 text-xs font-semibold text-white cursor-pointer">
                <span>Lock Positions</span>
                <input
                  type="checkbox"
                  checked={lockPositions}
                  onChange={(e) => void handleToggleLockPositions(e.target.checked)}
                  className="h-4 w-4 accent-pink-500 cursor-pointer"
                />
              </label>
            </div>

            {/* Active Windows Table + 1-Click OBS Browser Source Copy */}
            <div className="rounded-md border border-pink-500/30 bg-black/35 overflow-hidden">
              <div className="grid grid-cols-[1fr_58px_118px] items-center bg-[#180724]/95 px-3 py-1.5 text-[11px] font-bold text-amber-300 border-b border-pink-500/25">
                <span>Name</span>
                <span>Status</span>
                <span className="text-right">Actions / OBS</span>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-pink-500/15">
                {hudWindowCatalog.map((w) => {
                  const isOpen = effectiveOpen(w.id);
                  const obsUrl = `${(lanUrl || apiBase).replace(/\/$/, '')}/?panel=${w.id}&obs=1`;
                  return (
                    <div
                      key={w.id}
                      className="grid grid-cols-[1fr_58px_118px] items-center px-3 py-2 text-xs hover:bg-pink-500/10 transition"
                    >
                      <button
                        type="button"
                        onClick={() => void handleToggleWindow(w.id)}
                        className="text-left font-medium text-white truncate pr-2 hover:text-amber-300"
                      >
                        {w.label}
                      </button>
                      <span
                        className={`font-mono-tabular text-[10px] font-extrabold uppercase ${
                          isOpen ? 'text-emerald-300' : 'text-white/40'
                        }`}
                      >
                        {isOpen ? 'OPEN' : 'OFF'}
                      </span>
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(obsUrl);
                              flash(true, `Copied OBS Browser Source URL for ${w.label}!`);
                            } catch {
                              flash(true, `OBS URL: ${obsUrl}`);
                            }
                          }}
                          title={`Copy transparent OBS Browser Source URL (${obsUrl})`}
                          className="rounded border border-purple-400/50 bg-purple-500/20 px-1.5 py-0.5 text-[10px] font-bold text-purple-200 hover:bg-purple-500/35 inline-flex items-center gap-0.5"
                        >
                          <Tv className="h-2.5 w-2.5" />
                          OBS
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleWindow(w.id)}
                          title={isOpen ? 'Close Window' : 'Open Window'}
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold transition ${
                            isOpen
                              ? 'border-pink-400/45 bg-pink-500/15 text-pink-200 hover:bg-red-600/80 hover:border-red-400 hover:text-white'
                              : 'border-amber-400/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/35'
                          }`}
                        >
                          {isOpen ? 'Hide' : 'Open'}
                        </button>
                        {isElectron && (
                          <button
                            type="button"
                            onClick={async () => {
                              await window.electronOverlay?.resetPanelBounds?.(w.id);
                              flash(true, `Reset position for ${w.label}.`);
                            }}
                            title="Reset saved window position"
                            className="rounded p-1 text-white/60 hover:bg-white/10 hover:text-amber-300 transition"
                          >
                            <RotateCcw className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Add / Open Window Row */}
            <div className="space-y-1.5">
              <div className="text-xs font-extrabold uppercase tracking-wider text-white">
                ADD / OPEN WINDOW:
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={addPanelChoice}
                  onChange={(e) => setAddPanelChoice(e.target.value)}
                  className="flex-1 rounded bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-900"
                >
                  {hudWindowCatalog.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label} ({w.category})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void handleOpenWindow(addPanelChoice)}
                  className="rounded bg-white px-3.5 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200 transition"
                >
                  Add
                </button>
              </div>
            </div>

            <hr className="border-white/15" />

            {/* Profiles Manager (Photo 1 bottom section) */}
            <div className="space-y-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-white">
                PROFILES:
              </div>

              <div className="rounded-md border border-white/15 bg-black/35 overflow-hidden">
                <div className="grid grid-cols-[1fr_42px_38px_138px] items-center bg-[#090818]/90 px-3 py-1.5 text-[11px] font-bold text-white/90 border-b border-white/10">
                  <span>Name</span>
                  <span>Wins</span>
                  <span>Age</span>
                  <span className="text-right">Manage</span>
                </div>
                <div className="divide-y divide-white/10">
                  {(profileStore?.profiles ?? []).map((p) => {
                    const isCurrent = p.id === profileStore?.activeProfileId;
                    return (
                      <div
                        key={p.id}
                        className={`grid grid-cols-[1fr_42px_38px_138px] items-center px-3 py-2 text-xs transition ${
                          isCurrent
                            ? 'bg-gradient-to-r from-pink-600/80 to-fuchsia-600/70 border-l-2 border-amber-400 font-bold text-white'
                            : 'hover:bg-pink-500/10'
                        }`}
                      >
                        <span className="truncate pr-2">{p.name}</span>
                        <span className="font-mono-tabular">{p.openPanels.length}</span>
                        <span className="font-mono-tabular text-[10px] opacity-80">
                          {formatAge(p.updatedAt)}
                        </span>
                        <div className="flex items-center justify-end gap-1.5">
                          {isCurrent ? (
                            <span className="text-[11px] font-extrabold text-white pr-1">
                              Current
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={async () => {
                                if (!window.electronOverlay?.activateProfile) return;
                                const next = await window.electronOverlay.activateProfile(p.id);
                                if (next) setProfileStore(next);
                                await refreshElectronState();
                                flash(true, `Activated profile "${p.name}".`);
                              }}
                              className="underline text-[11px] font-semibold text-white hover:text-amber-300 pr-1"
                            >
                              Activate
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleExportProfile(p)}
                            title="Export profile JSON"
                            className="p-0.5 text-white/85 hover:text-amber-300"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!window.electronOverlay?.duplicateProfile) return;
                              const next = await window.electronOverlay.duplicateProfile(p.id);
                              if (next) setProfileStore(next);
                              flash(true, `Duplicated "${p.name}".`);
                            }}
                            title="Duplicate profile"
                            className="p-0.5 text-white/85 hover:text-sky-300"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={(profileStore?.profiles.length ?? 0) <= 1}
                            onClick={async () => {
                              if (!window.electronOverlay?.deleteProfile) return;
                              const next = await window.electronOverlay.deleteProfile(p.id);
                              if (next) setProfileStore(next);
                              flash(true, `Deleted profile "${p.name}".`);
                            }}
                            title="Delete profile"
                            className="p-0.5 text-red-300 hover:text-red-200 disabled:opacity-30"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {(!profileStore || profileStore.profiles.length === 0) && (
                    <div className="px-3 py-3 text-center text-[11px] text-white/60">
                      Profiles save your exact open windows &amp; positions in the Desktop App.
                    </div>
                  )}
                </div>
              </div>

              {/* Create / Import Profile Controls */}
              {creatingProfile ? (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    autoFocus
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder="e.g. TTT Race Layout"
                    className="flex-1 rounded bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.electronOverlay?.saveProfile) return;
                      const next = await window.electronOverlay.saveProfile(
                        newProfileName.trim() || 'Custom Profile'
                      );
                      if (next) setProfileStore(next);
                      setNewProfileName('');
                      setCreatingProfile(false);
                      flash(true, 'Saved new window profile.');
                    }}
                    className="rounded bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-zinc-950 hover:bg-amber-300"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatingProfile(false)}
                    className="rounded bg-white/15 px-2.5 py-1.5 text-xs text-white"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCreatingProfile(true)}
                    disabled={!isElectron}
                    className="rounded bg-white px-3 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200 disabled:opacity-50 transition"
                  >
                    Create new profile
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    disabled={!isElectron}
                    className="inline-flex items-center gap-1.5 rounded bg-white px-3 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200 disabled:opacity-50 transition"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import from file
                  </button>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleImportProfileFile}
                    className="hidden"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================= MODS TAB (SAUCE-STYLE PLUGINS) ================= */}
        {tab === 'mods' && (
          <div
            className={`space-y-4 rounded-xl text-xs transition-colors ${
              modFileDragOver ? 'bg-amber-500/10 ring-2 ring-amber-400/80' : ''
            }`}
            onDragOver={(event) => {
              if (!Array.from(event.dataTransfer.types).includes('Files')) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
              setModFileDragOver(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setModFileDragOver(false);
              }
            }}
            onDrop={(event) => {
              if (!Array.from(event.dataTransfer.types).includes('Files')) return;
              event.preventDefault();
              setModFileDragOver(false);
              void installModFile(event.dataTransfer.files[0]);
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-extrabold uppercase tracking-wider text-amber-300">
                INSTALLABLE HUD MODS (.FSHUD-MOD.JSON) — DROP A FILE HERE OR:
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={modFileRef}
                  type="file"
                  accept=".json,.fshud-mod.json"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    void installModFile(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => modFileRef.current?.click()}
                  className="cursor-pointer rounded bg-amber-400 px-3 py-1.5 text-xs font-black text-zinc-950 hover:bg-amber-300 transition"
                >
                  Install Mod File (.fshud-mod.json)
                </button>
              </div>
            </div>

            {/* Official Featured Mod Card */}
            <div className="rounded-xl border border-pink-500/45 bg-black/40 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-white">{BEACON_CHAT_MOD_PACKAGE.name}</span>
                    <span className="rounded border border-pink-400/50 bg-pink-500/20 px-1.5 py-0.5 text-[10px] font-mono-tabular text-pink-200">
                      v{BEACON_CHAT_MOD_PACKAGE.version}
                    </span>
                  </div>
                  <div className="text-[11px] text-zinc-300 mt-0.5">{BEACON_CHAT_MOD_PACKAGE.description}</div>
                </div>
                <div className="flex items-center gap-1.5">
                  {installedMods.some((m) => m.id === BEACON_CHAT_MOD_PACKAGE.id) ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          toggleInstalledMod(BEACON_CHAT_MOD_PACKAGE.id);
                          setInstalledMods(loadInstalledMods());
                        }}
                        className={`cursor-pointer rounded px-2.5 py-1.5 text-xs font-black ${
                          installedMods.find((m) => m.id === BEACON_CHAT_MOD_PACKAGE.id)?.enabled
                            ? 'bg-emerald-500/25 border border-emerald-400 text-emerald-200'
                            : 'bg-zinc-800 border border-zinc-600 text-zinc-300'
                        }`}
                      >
                        {installedMods.find((m) => m.id === BEACON_CHAT_MOD_PACKAGE.id)?.enabled ? 'ENABLED' : 'DISABLED'}
                      </button>
                      <button
                        type="button"
                        onClick={() => { if (window.electronOverlay?.openPanel) { void window.electronOverlay.openPanel('voice', false); } else { onTogglePanelFallback?.('voice'); } }}
                        className="cursor-pointer rounded bg-pink-600 px-2.5 py-1.5 text-xs font-black text-white hover:bg-pink-500"
                      >
                        Open Mod
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          uninstallInstalledMod(BEACON_CHAT_MOD_PACKAGE.id);
                          setInstalledMods(loadInstalledMods());
                          flash(true, 'Mod uninstalled.');
                        }}
                        className="cursor-pointer rounded border border-red-500/50 bg-red-950/50 px-2.5 py-1.5 text-xs font-bold text-red-300 hover:bg-red-900/60"
                      >
                        Uninstall
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        installModFromManifest(BEACON_CHAT_MOD_PACKAGE);
                        setInstalledMods(loadInstalledMods());
                        flash(true, 'Beacon Chat Mod installed! Open it from Panels -> Beacon Chat.');
                      }}
                      className="cursor-pointer rounded bg-emerald-400 px-3 py-1.5 text-xs font-black text-zinc-950 hover:bg-emerald-300 transition"
                    >
                      + Install Mod
                    </button>
                  )}
                </div>
              </div>
            </div>

               {/* Official Optional Mod Card: KICKR Bike Gear Overview */}
   <div className="rounded-xl border border-amber-400/45 bg-black/40 p-3.5 space-y-2">
     <div className="flex flex-wrap items-center justify-between gap-2">
       <div>
         <div className="flex items-center gap-2">
           <span className="text-sm font-black text-white">{KICKR_GEAR_MOD_PACKAGE.name}</span>
           <span className="rounded border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-mono-tabular text-amber-200">
             v{KICKR_GEAR_MOD_PACKAGE.version}
           </span>
         </div>
         <div className="text-[11px] text-zinc-300 mt-0.5">{KICKR_GEAR_MOD_PACKAGE.description}</div>
       </div>
       <div className="flex items-center gap-1.5">
         {installedMods.some((m) => m.id === KICKR_GEAR_MOD_PACKAGE.id) ? (
           <>
             <button
               type="button"
               onClick={() => {
                 toggleInstalledMod(KICKR_GEAR_MOD_PACKAGE.id);
                 setInstalledMods(loadInstalledMods());
               }}
               className={`cursor-pointer rounded px-2.5 py-1.5 text-xs font-black ${
                 installedMods.find((m) => m.id === KICKR_GEAR_MOD_PACKAGE.id)?.enabled
                   ? 'bg-emerald-500/25 border border-emerald-400 text-emerald-200'
                   : 'bg-zinc-800 border border-zinc-600 text-zinc-300'
               }`}
             >
               {installedMods.find((m) => m.id === KICKR_GEAR_MOD_PACKAGE.id)?.enabled ? 'ENABLED' : 'DISABLED'}
             </button>
             <button
               type="button"
               onClick={() => { if (window.electronOverlay?.openPanel) { void window.electronOverlay.openPanel('gears', false); } else { onTogglePanelFallback?.('gears'); } }}
               className="cursor-pointer rounded bg-pink-600 px-2.5 py-1.5 text-xs font-black text-white hover:bg-pink-500"
             >
               Open Mod
             </button>
             <button
               type="button"
               onClick={() => {
                 uninstallInstalledMod(KICKR_GEAR_MOD_PACKAGE.id);
                 setInstalledMods(loadInstalledMods());
                 flash(true, 'Mod uninstalled.');
               }}
               className="cursor-pointer rounded border border-red-500/50 bg-red-950/50 px-2.5 py-1.5 text-xs font-bold text-red-300 hover:bg-red-900/60"
             >
               Uninstall
             </button>
           </>
         ) : (
           <button
             type="button"
             onClick={() => {
               installModFromManifest(KICKR_GEAR_MOD_PACKAGE);
               setInstalledMods(loadInstalledMods());
               flash(true, 'KICKR Bike Gear Overview installed! Open it from Panels -> Gear Overview [MOD].');
             }}
             className="cursor-pointer rounded bg-emerald-400 px-3 py-1.5 text-xs font-black text-zinc-950 hover:bg-emerald-300 transition"
           >
             + Install Mod
           </button>
         )}
       </div>
     </div>
   </div>

   {/* Official Optional Mod Card: Zwift Bike & Wheel Advisor */}
   <div className="rounded-xl border border-cyan-400/45 bg-black/40 p-3.5 space-y-2">
     <div className="flex flex-wrap items-center justify-between gap-2">
       <div>
         <div className="flex items-center gap-2">
           <span className="text-sm font-black text-white">{BIKE_ADVISOR_MOD_PACKAGE.name}</span>
           <span className="rounded border border-cyan-400/50 bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-mono-tabular text-cyan-200">
             v{BIKE_ADVISOR_MOD_PACKAGE.version}
           </span>
         </div>
         <div className="text-[11px] text-zinc-300 mt-0.5">{BIKE_ADVISOR_MOD_PACKAGE.description}</div>
       </div>
       <div className="flex items-center gap-1.5">
         {installedMods.some((m) => m.id === BIKE_ADVISOR_MOD_PACKAGE.id) ? (
           <>
             <button
               type="button"
               onClick={() => {
                 toggleInstalledMod(BIKE_ADVISOR_MOD_PACKAGE.id);
                 setInstalledMods(loadInstalledMods());
               }}
               className={`cursor-pointer rounded px-2.5 py-1.5 text-xs font-black ${
                 installedMods.find((m) => m.id === BIKE_ADVISOR_MOD_PACKAGE.id)?.enabled
                   ? 'bg-emerald-500/25 border border-emerald-400 text-emerald-200'
                   : 'bg-zinc-800 border border-zinc-600 text-zinc-300'
               }`}
             >
               {installedMods.find((m) => m.id === BIKE_ADVISOR_MOD_PACKAGE.id)?.enabled ? 'ENABLED' : 'DISABLED'}
             </button>
             <button
               type="button"
               onClick={() => { if (window.electronOverlay?.openPanel) { void window.electronOverlay.openPanel('bikeadvisor', false); } else { onTogglePanelFallback?.('bikeadvisor'); } }}
               className="cursor-pointer rounded bg-pink-600 px-2.5 py-1.5 text-xs font-black text-white hover:bg-pink-500"
             >
               Open Mod
             </button>
             <button
               type="button"
               onClick={() => {
                 uninstallInstalledMod(BIKE_ADVISOR_MOD_PACKAGE.id);
                 setInstalledMods(loadInstalledMods());
                 flash(true, 'Mod uninstalled.');
               }}
               className="cursor-pointer rounded border border-red-500/50 bg-red-950/50 px-2.5 py-1.5 text-xs font-bold text-red-300 hover:bg-red-900/60"
             >
               Uninstall
             </button>
           </>
         ) : (
           <button
             type="button"
             onClick={() => {
               installModFromManifest(BIKE_ADVISOR_MOD_PACKAGE);
               setInstalledMods(loadInstalledMods());
               flash(true, 'Bike & Wheel Advisor installed! Open it from Panels -> Bike Advisor [MOD].');
             }}
             className="cursor-pointer rounded bg-emerald-400 px-3 py-1.5 text-xs font-black text-zinc-950 hover:bg-emerald-300 transition"
           >
             + Install Mod
           </button>
         )}
       </div>
     </div>
   </div>

   {/* Official Optional Mod Card: Workout Interval & Power Announcer */}
   <div className="rounded-xl border border-violet-400/45 bg-black/40 p-3.5 space-y-2">
     <div className="flex flex-wrap items-center justify-between gap-2">
       <div>
         <div className="flex items-center gap-2">
           <span className="text-sm font-black text-white">{WORKOUT_INTERVAL_POWER_MOD_PACKAGE.name}</span>
           <span className="rounded border border-violet-400/50 bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-mono-tabular text-violet-200">
             v{WORKOUT_INTERVAL_POWER_MOD_PACKAGE.version}
           </span>
         </div>
         <div className="text-[11px] text-zinc-300 mt-0.5">{WORKOUT_INTERVAL_POWER_MOD_PACKAGE.description}</div>
       </div>
       <div className="flex items-center gap-1.5">
         {installedMods.some((m) => m.id === WORKOUT_INTERVAL_POWER_MOD_PACKAGE.id) ? (
           <>
             <button
               type="button"
               onClick={() => {
                 toggleInstalledMod(WORKOUT_INTERVAL_POWER_MOD_PACKAGE.id);
                 setInstalledMods(loadInstalledMods());
               }}
               className={`cursor-pointer rounded px-2.5 py-1.5 text-xs font-black ${
                 installedMods.find((m) => m.id === WORKOUT_INTERVAL_POWER_MOD_PACKAGE.id)?.enabled
                   ? 'bg-emerald-500/25 border border-emerald-400 text-emerald-200'
                   : 'bg-zinc-800 border border-zinc-600 text-zinc-300'
               }`}
             >
               {installedMods.find((m) => m.id === WORKOUT_INTERVAL_POWER_MOD_PACKAGE.id)?.enabled ? 'ENABLED' : 'DISABLED'}
             </button>
             <button
               type="button"
               onClick={() => { if (window.electronOverlay?.openPanel) { void window.electronOverlay.openPanel('workout', false); } else { onTogglePanelFallback?.('workout'); } }}
               className="cursor-pointer rounded bg-pink-600 px-2.5 py-1.5 text-xs font-black text-white hover:bg-pink-500"
             >
               Open Mod
             </button>
             <button
               type="button"
               onClick={() => {
                 uninstallInstalledMod(WORKOUT_INTERVAL_POWER_MOD_PACKAGE.id);
                 setInstalledMods(loadInstalledMods());
                 flash(true, 'Mod uninstalled.');
               }}
               className="cursor-pointer rounded border border-red-500/50 bg-red-950/50 px-2.5 py-1.5 text-xs font-bold text-red-300 hover:bg-red-900/60"
             >
               Uninstall
             </button>
           </>
         ) : (
           <button
             type="button"
             onClick={() => {
               installModFromManifest(WORKOUT_INTERVAL_POWER_MOD_PACKAGE);
               setInstalledMods(loadInstalledMods());
               flash(true, 'Workout Interval & Power Announcer installed! Open it from Panels -> Workout Interval Announcer [MOD].');
             }}
             className="cursor-pointer rounded bg-emerald-400 px-3 py-1.5 text-xs font-black text-zinc-950 hover:bg-emerald-300 transition"
           >
             + Install Mod
           </button>
         )}
       </div>
     </div>
   </div>

   {installedMods.filter((m) => m.id !== BEACON_CHAT_MOD_PACKAGE.id && m.id !== KICKR_GEAR_MOD_PACKAGE.id && m.id !== BIKE_ADVISOR_MOD_PACKAGE.id && m.id !== WORKOUT_INTERVAL_POWER_MOD_PACKAGE.id).map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/15 bg-black/35 p-3">
                <div>
                  <div className="font-bold text-white">{m.name} <span className="text-zinc-400">v{m.version}</span></div>
                  <div className="text-[11px] text-zinc-400">{m.description}</div>
                </div>
                <button
                  type="button"
                  onClick={() => { uninstallInstalledMod(m.id); setInstalledMods(loadInstalledMods()); }}
                  className="rounded border border-red-500/50 px-2.5 py-1 text-xs font-bold text-red-300"
                >
                  Uninstall
                </button>
              </div>
            ))}
          </div>
        )}

        {/* ================= HOTKEYS TAB ================= */}
        {tab === 'hotkeys' && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-white">
              <Keyboard className="h-4 w-4 text-amber-300" />
              GLOBAL &amp; RACE HOTKEYS:
            </div>

            <div className="rounded-md border border-white/15 bg-black/35 divide-y divide-white/10">
              {[
                {
                  keys: 'Ctrl + Shift + L',
                  action: 'Toggle Click-Through Lock (pass clicks to Zwift)',
                },
                { keys: '↑ (Arrow Up)', action: 'Nudge Chase Gap +5 seconds' },
                { keys: '↓ (Arrow Down)', action: 'Nudge Chase Gap -5 seconds' },
                { keys: 'Space', action: 'Pause / Resume Chase Timer' },
              ].map((hk) => (
                <div
                  key={hk.keys}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <span className="text-white/90">{hk.action}</span>
                  <kbd className="shrink-0 rounded border border-white/25 bg-black/50 px-2 py-0.5 font-mono-tabular text-[11px] font-bold text-amber-300">
                    {hk.keys}
                  </kbd>
                </div>
              ))}
            </div>

            <div className="space-y-2 pt-1">
              <div className="text-xs font-extrabold uppercase tracking-wider text-white/90">
                QUICK OVERLAY ACTIONS:
              </div>
              <div className="flex flex-wrap gap-2">
                {isElectron && (
                  <>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = !clickThrough;
                        setClickThrough(next);
                        await window.electronOverlay?.setClickThrough(next);
                      }}
                      className="inline-flex items-center gap-1.5 rounded bg-white px-3 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200"
                    >
                      {clickThrough ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                      {clickThrough ? 'Unlock Click-Through' : 'Lock Click-Through'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleLockPositions(!lockPositions)}
                      className="rounded bg-white px-3 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200"
                    >
                      {lockPositions ? 'Unlock Positions' : 'Lock Positions'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = !panelsHidden;
                        setPanelsHidden(next);
                        await window.electronOverlay?.setHidePanels(next);
                      }}
                      className="rounded bg-white px-3 py-1.5 text-xs font-bold text-zinc-900 hover:bg-zinc-200"
                    >
                      {panelsHidden ? 'Show All HUD Windows' : 'Hide All HUD Windows'}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Clean Brand Footer */}
      <div className="border-t border-white/10 bg-black/35 px-4 py-2 text-center text-[10px] text-white/60 tracking-wide">
        Fudging Slacker Hud v{updateInfo?.currentVersion || '1.1.6'} &nbsp;·&nbsp; Standalone Zwift Telemetry &amp; Chase Overlay
      </div>
    </div>
  );
};


import { useEffect, useState } from 'react';
import { useChaseSocket } from './hooks/useChaseSocket';
import { useBleTrainer } from './hooks/useBleTrainer';
import { ConnectionModal } from './components/ConnectionModal';
import { FudgingSlackersDock, type ModPanelId } from './components/FudgingSlackersDock';
import { ChaseCardsWindow } from './components/ChaseCardsWindow';
import { ChaseControlWindow } from './components/ChaseControlWindow';
import { LiveDataWindow } from './components/LiveDataWindow';
import { PowerZonesWindow } from './components/PowerZonesWindow';
import { VsMatchupPill } from './components/VsMatchupPill';
import { RouteInfoWindow } from './components/RouteInfoWindow';
import { NearbyRidersWindow } from './components/NearbyRidersWindow';
import { PelotonRadarWindow } from './components/PelotonRadarWindow';
import { RouteSidebarWindow } from './components/RouteSidebarWindow';
import { GroupsWindow } from './components/GroupsWindow';
import { PackMapWindow } from './components/PackMapWindow';
import { ChatWindow } from './components/ChatWindow';
import { TttSquadWindow } from './components/TttSquadWindow';
import { VoiceAttackWindow } from './components/VoiceAttackWindow';
import { GearOverviewWindow } from './components/GearOverviewWindow';
import { BikeAdvisorWindow } from './components/BikeAdvisorWindow';
import { WorkoutIntervalPowerWindow } from './components/WorkoutIntervalPowerWindow';
import { SettingsHubWindow, type ProfileStoreSnapshot } from './components/SettingsHubWindow';
import { useGlobalHudPrefs } from './utils/panelTheme';
import { useVoiceTacticalCallouts } from './utils/voiceAlerts';
import { exportDiscordRaceCard } from './utils/discordCard';

const ALL_MOD_PANELS: ModPanelId[] = [
  'chasecards',
  'chasehud',
  'livedata',
  'powerzones',
  'packradar',
  'routecard',
  'vs',
  'route',
  'nearby',
  'groups',
  'map',
  'chat',
  'ttt',
  'voice',
  'gears',
  'workout',
];

function isModPanelId(val: string): val is ModPanelId {
  return (ALL_MOD_PANELS as string[]).includes(val);
}

interface ElectronOverlayBridge {
  isElectron: boolean;
  setAlwaysOnTop: (enabled: boolean) => Promise<boolean>;
  setOpacity: (opacity: number) => Promise<void>;
  setCompact: (compact: boolean) => Promise<void>;
  setClickThrough: (locked: boolean) => Promise<boolean>;
  togglePanel: (panel: string, openSettings?: boolean) => Promise<boolean>;
  openPanel?: (panel: string, openSettings?: boolean) => Promise<boolean>;
  closePanel?: (panel: string) => Promise<boolean>;
  getOpenPanels?: () => Promise<string[]>;
  setLockPositions?: (locked: boolean) => Promise<boolean>;
  getLockPositions?: () => Promise<boolean>;
  resetPanelBounds?: (panel: string) => Promise<boolean>;
  resetAllBounds?: () => Promise<boolean>;
  getProfiles?: () => Promise<ProfileStoreSnapshot>;
  saveProfile?: (name: string) => Promise<ProfileStoreSnapshot>;
  activateProfile?: (id: string) => Promise<ProfileStoreSnapshot>;
  duplicateProfile?: (id: string) => Promise<ProfileStoreSnapshot>;
  deleteProfile?: (id: string) => Promise<ProfileStoreSnapshot>;
  importProfile?: (
    rawJson: string
  ) => Promise<{ ok: boolean; error?: string; store?: ProfileStoreSnapshot }>;
  broadcastThemeUpdated?: () => Promise<boolean>;
  setAudioMuted?: (muted: boolean) => Promise<boolean>;
  restartApp?: () => Promise<boolean>;
  installUpdate?: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  setHidePanels: (hidden: boolean) => Promise<void>;
  resizeSelf: (width: number | null, height: number) => Promise<void>;
  getSelfBounds?: () => Promise<{ x: number; y: number; width: number; height: number } | null>;
  setSelfBounds?: (bounds: { x: number; y: number; width: number; height: number }) => Promise<void>;
  minimizeApp: () => void;
  onClickThroughChanged: (cb: (locked: boolean) => void) => () => void;
  onLockPositionsChanged?: (cb: (locked: boolean) => void) => () => void;
  onThemeUpdated?: (cb: () => void) => () => void;
  onAudioMutedChanged?: (cb: (muted: boolean) => void) => () => void;
  onPanelOpened?: (cb: (panel: string) => void) => () => void;
  onPanelClosed: (cb: (panel: string) => void) => () => void;
  sendZwiftChat?: (text: string, openChatKey?: string) => Promise<{ ok: boolean; error?: string }>;
  closeApp: () => void;
}

declare global {
  interface Window {
    electronOverlay?: ElectronOverlayBridge;
  }
}

export function App() {
  const {
    telemetry,
    wsConnected,
    error,
    apiBase,
    setCustomServerUrl,
    updateConfig,
    sendAction,
    updateMatchup,
    addRosterRider,
    updateRosterPen,
    removeRosterRider,
    setWatchTarget,
    refresh,
    forceRefresh,
  } = useChaseSocket();
  const ble = useBleTrainer(apiBase);

  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const searchParams = new URLSearchParams(window.location.search);
  const panelParam = searchParams.get('panel');
  const openSettingsParam = searchParams.get('settings') === '1';
  const { prefs, updatePrefs } = useGlobalHudPrefs();
  // Speak tactical callouts ONLY from the primary dock/controller window so multi-window Electron never double-speaks
  useVoiceTacticalCallouts(telemetry, prefs.voiceCallouts && !panelParam);

  const [panelsHidden, setPanelsHidden] = useState(false);
  const [panelsMenuOpen, setPanelsMenuOpen] = useState(false);
  const [dockStyleOpen, setDockStyleOpen] = useState(false);
  const [availableUpdateVersion, setAvailableUpdateVersion] = useState<string | null>(null);

  useEffect(() => {
    if (panelParam) return;
    const t = setTimeout(() => {
      const base = (apiBase || window.location.origin).replace(/\/$/, '');
      void fetch(`${base}/api/app/update-check`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { updateAvailable?: boolean; latestVersion?: string } | null) => {
          if (d?.updateAvailable && d.latestVersion) {
            setAvailableUpdateVersion(d.latestVersion);
          }
        })
        .catch(() => {});
    }, 4000);
    return () => clearTimeout(t);
  }, [panelParam, apiBase]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openPanels, setOpenPanels] = useState<Record<ModPanelId, boolean>>({
    chasecards: false,
    chasehud: false,
    livedata: false,
    powerzones: false,
    packradar: false,
    routecard: false,
    vs: false,
    route: false,
    nearby: false,
    groups: false,
    map: false,
    chat: false,
    ttt: false,
    voice: false,
    gears: false, bikeadvisor: false, zrl: false, ladder: false, tt: false,
    workout: false,
  });
  const [inlineSettingsPanel, setInlineSettingsPanel] = useState<ModPanelId | null>(null);
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [clickThrough, setClickThrough] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => apiBase);

  useEffect(() => {
    if (!window.electronOverlay) return;
    // Hydrate open panel state on load (important when profiles auto-open windows)
    void window.electronOverlay.getOpenPanels?.().then((ids) => {
      if (!ids) return;
      setOpenPanels((prev) => {
        const next = { ...prev };
        for (const id of ids) {
          if (isModPanelId(id)) next[id] = true;
        }
        return next;
      });
      if (ids.includes('settings')) setSettingsOpen(true);
    });

    const offClick = window.electronOverlay.onClickThroughChanged((locked) => {
      setClickThrough(locked);
    });
    const offPanelOpen = window.electronOverlay.onPanelOpened?.((panel) => {
      if (panel === 'settings') setSettingsOpen(true);
      if (isModPanelId(panel)) {
        setOpenPanels((prev) => ({ ...prev, [panel]: true }));
      }
    });
    const offPanel = window.electronOverlay.onPanelClosed((panel) => {
      if (panel === 'settings') setSettingsOpen(false);
      if (isModPanelId(panel)) {
        setOpenPanels((prev) => ({ ...prev, [panel]: false }));
      }
    });
    return () => {
      offClick();
      offPanelOpen?.();
      offPanel();
    };
  }, []);

  // Keep the main Electron dock compact, expanding transparently only
  // while the Panels dropdown, Dock style drawer, or Connection modal is open.
  useEffect(() => {
    if (!isElectron || panelParam) return;
    if (modalOpen) {
      void window.electronOverlay?.resizeSelf(840, 640);
    } else if (panelsMenuOpen) {
      void window.electronOverlay?.resizeSelf(null, 565);
    } else if (dockStyleOpen) {
      void window.electronOverlay?.resizeSelf(null, 225);
    } else if (clickThrough) {
      void window.electronOverlay?.resizeSelf(null, 106);
    } else {
      void window.electronOverlay?.resizeSelf(null, 76);
    }
  }, [isElectron, panelParam, modalOpen, panelsMenuOpen, dockStyleOpen, clickThrough]);

  // Global hotkeys: arrow keys nudge the gap, Space pauses or resumes.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'SELECT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if (isInput || modalOpen || panelParam === 'settings') return;

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        void sendAction('nudge', 5);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        void sendAction('nudge', -5);
      } else if (e.code === 'Space') {
        e.preventDefault();
        void sendAction('togglePause');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen, panelParam, sendAction]);

  const handleTogglePin = async () => {
    const next = !alwaysOnTop;
    setAlwaysOnTop(next);
    await window.electronOverlay?.setAlwaysOnTop(next);
  };

  const handleToggleClickThrough = async () => {
    const next = !clickThrough;
    setClickThrough(next);
    await window.electronOverlay?.setClickThrough(next);
  };

  if (!telemetry) {
    return (
      <div
        className={`min-h-screen text-zinc-200 flex items-center justify-center p-4 ${
          isElectron ? 'bg-transparent' : 'bg-[#0a070f]'
        }`}
      >
        <div className="w-full max-w-md rounded-2xl border border-pink-500/60 bg-[#120616]/95 p-5 space-y-3 shadow-2xl">
          <div className="flex items-center gap-2.5 text-xs font-mono-tabular tracking-widest uppercase">
            <span className="h-2.5 w-2.5 rounded-full bg-pink-500 animate-pulse shrink-0" />
            <span>Connecting to Fudging Slacker Hud...</span>
          </div>
          {error && <div className="text-xs text-red-400 font-mono-tabular">{error}</div>}
          {!isElectron && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setCustomServerUrl(serverUrlInput);
              }}
              className="pt-2 border-t border-white/10 space-y-2"
            >
              <label className="block text-[11px] text-zinc-400">
                Using Android or a tablet? Enter your PC or Mac&apos;s HUD Server URL from Settings &gt; General:
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={serverUrlInput}
                  onChange={(e) => setServerUrlInput(e.target.value)}
                  placeholder="http://192.168.1.50:1080"
                  className="flex-1 rounded-lg border border-pink-500/40 bg-black/50 px-3 py-1.5 text-xs font-mono-tabular text-white focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-amber-400 px-3.5 py-1.5 text-xs font-extrabold text-zinc-950 hover:bg-amber-300 transition"
                >
                  Connect
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  // Dedicated standalone Settings Control Center window
  if (panelParam === 'settings') {
    const tabParam = searchParams.get('tab');
    const validTab =
      tabParam === 'about' ||
      tabParam === 'general' ||
      tabParam === 'appearance' ||
      tabParam === 'windows' ||
      tabParam === 'hotkeys'
        ? tabParam
        : 'about';
    return (
      <SettingsHubWindow
        telemetry={telemetry}
        wsConnected={wsConnected}
        apiBase={apiBase || window.location.origin}
        ble={ble}
        initialTab={validTab}
        standaloneWindow
        onUpdateConfig={updateConfig}
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  // Dedicated standalone floating HUD windows
  if (panelParam === 'chasecards') {
    return (
      <ChaseCardsWindow
        telemetry={telemetry}
        standaloneWindow
        onSendAction={sendAction}
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'chasehud' || panelParam === 'zrl' || panelParam === 'ladder' || panelParam === 'tt') {
    return (
      <>
        <ChaseControlWindow
          telemetry={telemetry}
          initialFormat={panelParam === 'zrl' || panelParam === 'ladder' || panelParam === 'tt' ? panelParam : undefined}
          wsConnected={wsConnected}
          bleConnected={ble.connected}
          apiBase={apiBase || window.location.origin}
          standaloneWindow
          initialSettingsOpen={openSettingsParam}
          onUpdateConfig={updateConfig}
          onSendAction={sendAction}
          onUpdateMatchup={updateMatchup}
          onAddRosterRider={addRosterRider}
          onUpdateRosterPen={updateRosterPen}
          onRemoveRosterRider={removeRosterRider}
          onSetWatchTarget={setWatchTarget}
          onRefresh={forceRefresh}
          onOpenAuthModal={() => setModalOpen(true)}
          onToggleChaseCards={() => void window.electronOverlay?.togglePanel('chasecards', false)}
          onClose={() => window.electronOverlay?.closeApp()}
        />
        <ConnectionModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          telemetry={telemetry}
          wsConnected={wsConnected}
          apiBase={apiBase || window.location.origin}
          ble={ble}
          onUpdateConfig={updateConfig}
          onRefresh={refresh}
        />
      </>
    );
  }

  if (panelParam === 'livedata') {
    return (
      <LiveDataWindow
        telemetry={telemetry}
        standaloneWindow
        initialSettingsOpen={openSettingsParam}
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'powerzones') {
    return (
      <PowerZonesWindow
        telemetry={telemetry}
        standaloneWindow
        initialSettingsOpen={openSettingsParam}
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'packradar') {
    return (
      <PelotonRadarWindow
        telemetry={telemetry}
        standaloneWindow
        onWatchRider={(target) => void setWatchTarget(target)}
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'routecard') {
    return (
      <RouteSidebarWindow
        telemetry={telemetry}
        standaloneWindow
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'groups') {
    return (
      <GroupsWindow
        telemetry={telemetry}
        standaloneWindow
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'map') {
    return (
      <PackMapWindow
        telemetry={telemetry}
        standaloneWindow
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'chat') {
    return (
      <ChatWindow
        telemetry={telemetry}
        standaloneWindow
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'bikeadvisor') { return (<BikeAdvisorWindow telemetry={telemetry} standaloneWindow initialSettingsOpen={openSettingsParam} onClose={() => window.electronOverlay?.closeApp()} />); }
  if (panelParam === 'gears') { return (<GearOverviewWindow bleConnected={ble.connected} bleDeviceName={ble.deviceName} bleGear={ble.gear} bleAutoConnect={ble.autoConnect} onSetBleAutoConnect={ble.setAutoConnect} onConnectBle={ble.connect} onDisconnectBle={ble.disconnect} standaloneWindow initialSettingsOpen={openSettingsParam} onClose={() => window.electronOverlay?.closeApp()} />); }
  if (panelParam === 'workout') { return (<WorkoutIntervalPowerWindow telemetry={telemetry} apiBase={apiBase || window.location.origin} standaloneWindow onClose={() => window.electronOverlay?.closeApp()} />); }
  if (panelParam === 'voice') {
    return (
      <VoiceAttackWindow
        telemetry={telemetry}
        apiBase={apiBase || window.location.origin}
        standaloneWindow
        onSendAction={sendAction}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'ttt') {
    return (
      <TttSquadWindow
        telemetry={telemetry}
        apiBase={apiBase || window.location.origin}
        standaloneWindow
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'vs') {
    return (
      <VsMatchupPill
        telemetry={telemetry}
        standaloneWindow
        onSwap={() => void updateMatchup({ swap: true })}
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'route') {
    return (
      <RouteInfoWindow
        telemetry={telemetry}
        apiBase={apiBase}
        standaloneWindow
        initialSettingsOpen={openSettingsParam}
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  if (panelParam === 'nearby') {
    return (
      <NearbyRidersWindow
        telemetry={telemetry}
        standaloneWindow
        onWatchRider={(target) => void setWatchTarget(target)}
        onRefresh={forceRefresh}
        onClose={() => window.electronOverlay?.closeApp()}
      />
    );
  }

  const handleTogglePanel = async (panel: ModPanelId, openSettings = false) => {
    if (isElectron && window.electronOverlay) {
      const isOpen = await window.electronOverlay.togglePanel(panel, openSettings);
      setOpenPanels((prev) => ({ ...prev, [panel]: isOpen }));
    } else {
      if (openSettings) {
        setOpenPanels((prev) => ({ ...prev, [panel]: true }));
        setInlineSettingsPanel(panel);
      } else {
        setOpenPanels((prev) => ({ ...prev, [panel]: !prev[panel] }));
        if (inlineSettingsPanel === panel) setInlineSettingsPanel(null);
      }
    }
  };

  const handleOpenSettingsHub = async () => {
    if (isElectron && window.electronOverlay) {
      const isOpen = await window.electronOverlay.togglePanel('settings', false);
      setSettingsOpen(isOpen);
    } else {
      setSettingsOpen((o) => !o);
    }
  };

  const handleToggleHidePanels = async () => {
    const next = !panelsHidden;
    setPanelsHidden(next);
    await window.electronOverlay?.setHidePanels(next);
  };

  // Opening Main HUD = sleek compact FS Slacker HUD dock bar
  return (
    <div
      className={`text-zinc-100 flex flex-col ${
        isElectron ? 'min-h-screen bg-transparent' : 'min-h-screen bg-[#0a070f]'
      }`}
    >
      <div
        className={`mx-auto w-full ${
          isElectron ? 'px-2 py-2' : 'max-w-5xl px-3 sm:px-4 py-3'
        } space-y-2.5 flex-1 flex flex-col`}
      >
        {/* FS Slacker HUD Opening Dock Bar */}
        <FudgingSlackersDock
          statusText={telemetry.sourceLabel}
          openPanels={openPanels}
          panelsHidden={panelsHidden}
          alwaysOnTop={alwaysOnTop}
          clickThrough={clickThrough}
          isElectron={isElectron}
          settingsOpen={settingsOpen}
          onTogglePanel={(panel, openSettings) => void handleTogglePanel(panel, openSettings)}
          onTogglePanelsHidden={() => void handleToggleHidePanels()}
          onOpenSettingsHub={() => void handleOpenSettingsHub()}
          onOpenAuthModal={() => setModalOpen(true)}
          onRefresh={forceRefresh}
          onTogglePin={() => void handleTogglePin()}
          onToggleClickThrough={() => void handleToggleClickThrough()}
          onMinimize={() => window.electronOverlay?.minimizeApp()}
          onQuit={() => (isElectron ? window.electronOverlay?.closeApp() : setModalOpen(true))}
          onExportRaceCard={async () => {
            await exportDiscordRaceCard(telemetry);
          }}
          availableUpdateVersion={availableUpdateVersion}
          onPanelsMenuChange={setPanelsMenuOpen}
          onStyleDrawerChange={setDockStyleOpen}
        />

        {/* Android / Mobile Handlebar Remote Bar (large sweat/glove-friendly FS controls when on mobile/browser) */}
        {!isElectron && (
          <div className="rounded-xl border border-white/10 bg-[#0e1118]/90 p-2.5 shadow-[0_10px_30px_rgba(0,0,0,0.28)]">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-400 mb-2 px-1">
              <span>FS HANDLEBAR REMOTE</span>
              <span className="font-mono-tabular font-medium text-zinc-300">
                {Math.round(telemetry.watching.state.power)}W • W&apos; {Math.round(telemetry.tactical?.wPrimePct ?? 100)}% • Draft {(telemetry.tactical?.draftSavedKj ?? 0).toFixed(0)}kJ
              </span>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  await fetch(`${(apiBase || window.location.origin).replace(/\/$/, '')}/api/ttt/config`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'rotate' }),
                  });
                }}
                className="cursor-pointer rounded-lg border border-pink-400/30 bg-pink-500/10 py-2.5 text-xs font-semibold uppercase text-pink-100 hover:bg-pink-500/15 active:scale-[0.98] transition"
              >
                TTT Rotate
              </button>
              <button
                type="button"
                onClick={() => void sendAction('nudge', -5)}
                className="cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] py-2.5 text-xs font-semibold uppercase text-zinc-200 hover:border-amber-400/30 hover:bg-amber-500/10 active:scale-[0.98] transition"
              >
                Gap -5s
              </button>
              <button
                type="button"
                onClick={() => void sendAction('nudge', 5)}
                className="cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] py-2.5 text-xs font-semibold uppercase text-zinc-200 hover:border-amber-400/30 hover:bg-amber-500/10 active:scale-[0.98] transition"
              >
                Gap +5s
              </button>
              <button
                type="button"
                onClick={() => void setWatchTarget('self')}
                className="cursor-pointer rounded-lg border border-white/10 bg-white/[0.04] py-2.5 text-xs font-semibold uppercase text-zinc-200 hover:border-fuchsia-400/30 hover:bg-fuchsia-500/10 active:scale-[0.98] transition"
              >
                Watch Me
              </button>
              <button
                type="button"
                onClick={() => updatePrefs({ voiceCallouts: !prefs.voiceCallouts })}
                className={`cursor-pointer rounded-lg border py-2.5 text-xs font-semibold uppercase active:scale-[0.98] transition ${
                  prefs.voiceCallouts
                          ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                          : 'border-white/10 bg-white/[0.04] text-zinc-400'
                }`}
              >
                Voice {prefs.voiceCallouts ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={() => void exportDiscordRaceCard(telemetry)}
                className="cursor-pointer rounded-lg border border-pink-400/30 bg-gradient-to-r from-pink-500/15 to-amber-500/15 py-2.5 text-xs font-semibold uppercase text-zinc-100 hover:from-pink-500/20 hover:to-amber-500/20 active:scale-[0.98] transition"
              >
                Race Card
              </button>
            </div>
          </div>
        )}

        {clickThrough && (
          <div className="rounded border border-amber-500/40 bg-[#120616]/95 px-3 py-1 text-center text-[10px] font-mono-tabular uppercase tracking-widest text-amber-300">
            Click-Through Locked — Press Ctrl+Shift+L to unlock
          </div>
        )}

        {/* Inline Settings Control Center in browser mode */}
        {!isElectron && settingsOpen && (
          <SettingsHubWindow
            telemetry={telemetry}
            wsConnected={wsConnected}
            apiBase={apiBase || window.location.origin}
            ble={ble}
            initialTab="about"
            openPanelsFallback={openPanels}
            onTogglePanelFallback={(id) => {
              if (isModPanelId(id)) void handleTogglePanel(id, false);
            }}
            onUpdateConfig={updateConfig}
            onRefresh={forceRefresh}
            onClose={() => setSettingsOpen(false)}
          />
        )}

        {/* Inline Panel Previews when running in a web browser (non-Electron) */}
        {!isElectron && !panelsHidden && (
          <div className="space-y-3">
            {openPanels.packradar && (
              <PelotonRadarWindow
                telemetry={telemetry}
                onWatchRider={(target) => void setWatchTarget(target)}
                onRefresh={forceRefresh}
                onClose={() => setOpenPanels((p) => ({ ...p, packradar: false }))}
              />
            )}

            {openPanels.routecard && (
              <RouteSidebarWindow
                telemetry={telemetry}
                onRefresh={forceRefresh}
                onClose={() => setOpenPanels((p) => ({ ...p, routecard: false }))}
              />
            )}

            {openPanels.groups && (
              <GroupsWindow
                telemetry={telemetry}
                onRefresh={forceRefresh}
                onClose={() => setOpenPanels((p) => ({ ...p, groups: false }))}
              />
            )}

            {openPanels.map && (
              <PackMapWindow
                telemetry={telemetry}
                onRefresh={forceRefresh}
                onClose={() => setOpenPanels((p) => ({ ...p, map: false }))}
              />
            )}

            {openPanels.chat && (
              <ChatWindow
                telemetry={telemetry}
                onRefresh={forceRefresh}
                onClose={() => setOpenPanels((p) => ({ ...p, chat: false }))}
              />
            )}

            {openPanels.ttt && (
              <TttSquadWindow
                telemetry={telemetry}
                apiBase={apiBase || window.location.origin}
                onClose={() => setOpenPanels((p) => ({ ...p, ttt: false }))}
              />
            )}

            {openPanels.chasecards && (
              <ChaseCardsWindow
                telemetry={telemetry}
                onSendAction={sendAction}
                onRefresh={forceRefresh}
                onClose={() => setOpenPanels((p) => ({ ...p, chasecards: false }))}
              />
            )}

            {openPanels.chasehud && (
              <ChaseControlWindow
                telemetry={telemetry}
                wsConnected={wsConnected}
                bleConnected={ble.connected}
                apiBase={apiBase || window.location.origin}
                initialSettingsOpen={inlineSettingsPanel === 'chasehud'}
                onUpdateConfig={updateConfig}
                onSendAction={sendAction}
                onUpdateMatchup={updateMatchup}
                onAddRosterRider={addRosterRider}
                onUpdateRosterPen={updateRosterPen}
                onRemoveRosterRider={removeRosterRider}
                onSetWatchTarget={setWatchTarget}
                onRefresh={forceRefresh}
                onOpenAuthModal={() => setModalOpen(true)}
                onToggleChaseCards={() => void handleTogglePanel('chasecards', false)}
                onClose={() => {
                  setOpenPanels((p) => ({ ...p, chasehud: false }));
                  if (inlineSettingsPanel === 'chasehud') setInlineSettingsPanel(null);
                }}
              />
            )}

            {openPanels.livedata && (
              <LiveDataWindow
                telemetry={telemetry}
                initialSettingsOpen={inlineSettingsPanel === 'livedata'}
                onRefresh={forceRefresh}
                onClose={() => {
                  setOpenPanels((p) => ({ ...p, livedata: false }));
                  if (inlineSettingsPanel === 'livedata') setInlineSettingsPanel(null);
                }}
              />
            )}

            {openPanels.powerzones && (
              <PowerZonesWindow
                telemetry={telemetry}
                initialSettingsOpen={inlineSettingsPanel === 'powerzones'}
                onRefresh={forceRefresh}
                onClose={() => {
                  setOpenPanels((p) => ({ ...p, powerzones: false }));
                  if (inlineSettingsPanel === 'powerzones') setInlineSettingsPanel(null);
                }}
              />
            )}

            {openPanels.bikeadvisor && (<BikeAdvisorWindow telemetry={telemetry} initialSettingsOpen={inlineSettingsPanel === 'bikeadvisor'} onClose={() => { setOpenPanels((p) => ({ ...p, bikeadvisor: false })); if (inlineSettingsPanel === 'bikeadvisor') setInlineSettingsPanel(null); }} />)}
            {openPanels.gears && (<GearOverviewWindow bleConnected={ble.connected} bleDeviceName={ble.deviceName} bleGear={ble.gear} bleAutoConnect={ble.autoConnect} onSetBleAutoConnect={ble.setAutoConnect} onConnectBle={ble.connect} onDisconnectBle={ble.disconnect} initialSettingsOpen={inlineSettingsPanel === 'gears'} onClose={() => { setOpenPanels((p) => ({ ...p, gears: false })); if (inlineSettingsPanel === 'gears') setInlineSettingsPanel(null); }} />)}
            {openPanels.workout && (<WorkoutIntervalPowerWindow telemetry={telemetry} apiBase={apiBase || window.location.origin} onClose={() => { setOpenPanels((p) => ({ ...p, workout: false })); if (inlineSettingsPanel === 'workout') setInlineSettingsPanel(null); }} />)}
            {openPanels.vs && (
              <VsMatchupPill
                telemetry={telemetry}
                onSwap={() => void updateMatchup({ swap: true })}
                onRefresh={forceRefresh}
                onClose={() => setOpenPanels((p) => ({ ...p, vs: false }))}
              />
            )}

            {openPanels.route && (
              <RouteInfoWindow
                telemetry={telemetry}
                apiBase={apiBase}
                initialSettingsOpen={inlineSettingsPanel === 'route'}
                onRefresh={forceRefresh}
                onClose={() => {
                  setOpenPanels((p) => ({ ...p, route: false }));
                  if (inlineSettingsPanel === 'route') setInlineSettingsPanel(null);
                }}
              />
            )}

            {openPanels.nearby && (
              <NearbyRidersWindow
                telemetry={telemetry}
                onWatchRider={(target) => void setWatchTarget(target)}
                onRefresh={forceRefresh}
                onClose={() => setOpenPanels((p) => ({ ...p, nearby: false }))}
              />
            )}
          </div>
        )}
      </div>

      <ConnectionModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        telemetry={telemetry}
        wsConnected={wsConnected}
        apiBase={apiBase || window.location.origin}
        ble={ble}
        onUpdateConfig={updateConfig}
        onRefresh={refresh}
      />
    </div>
  );
}

export default App;


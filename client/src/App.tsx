import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useChaseSocket } from './hooks/useChaseSocket';
import { useBleTrainer } from './hooks/useBleTrainer';
import { ConnectionModal } from './components/ConnectionModal';
import { FudgingSlackersDock, type ModPanelId } from './components/FudgingSlackersDock';
import { createInitialOpenPanels, isValidPluginPanelId, MOD_PANEL_IDS } from '../../shared/panelRegistry';
import { useDeclarativeRuntimePanels } from './plugins/DeclarativePluginHost';
import { PluginPanelHost } from './plugins/PluginPanelHost';
import type { ProfileStoreSnapshot } from './components/SettingsHubWindow';
import { useGlobalHudPrefs } from './utils/panelTheme';
import { useVoiceTacticalCallouts } from './utils/voiceAlerts';
import { exportDiscordRaceCard } from './utils/discordCard';
import { apiFetch } from './utils/apiClient';

const ChaseCardsWindow = lazy(() =>
  import('./components/ChaseCardsWindow').then((module) => ({ default: module.ChaseCardsWindow }))
);
const ChaseControlWindow = lazy(() =>
  import('./components/ChaseControlWindow').then((module) => ({ default: module.ChaseControlWindow }))
);
const LiveDataWindow = lazy(() =>
  import('./components/LiveDataWindow').then((module) => ({ default: module.LiveDataWindow }))
);
const PowerZonesWindow = lazy(() =>
  import('./components/PowerZonesWindow').then((module) => ({ default: module.PowerZonesWindow }))
);
const AdvancedRideMetricsWindow = lazy(() =>
  import('./components/AdvancedRideMetricsWindow').then((module) => ({
    default: module.AdvancedRideMetricsWindow,
  }))
);
const VsMatchupPill = lazy(() =>
  import('./components/VsMatchupPill').then((module) => ({ default: module.VsMatchupPill }))
);
const RouteInfoWindow = lazy(() =>
  import('./components/RouteInfoWindow').then((module) => ({ default: module.RouteInfoWindow }))
);
const NearbyRidersWindow = lazy(() =>
  import('./components/NearbyRidersWindow').then((module) => ({ default: module.NearbyRidersWindow }))
);
const PelotonRadarWindow = lazy(() =>
  import('./components/PelotonRadarWindow').then((module) => ({ default: module.PelotonRadarWindow }))
);
// RouteSidebarWindow retired in Phase 6N.3; routecard resolves to RaceOverviewWindow
const GroupsWindow = lazy(() =>
  import('./components/GroupsWindow').then((module) => ({ default: module.GroupsWindow }))
);
const PackMapWindow = lazy(() =>
  import('./components/PackMapWindow').then((module) => ({ default: module.PackMapWindow }))
);
const ChatWindow = lazy(() =>
  import('./components/ChatWindow').then((module) => ({ default: module.ChatWindow }))
);
const TttSquadWindow = lazy(() =>
  import('./components/TttSquadWindow').then((module) => ({ default: module.TttSquadWindow }))
);
const RaceOverviewWindow = lazy(() =>
  import('./components/RaceOverviewWindow').then((module) => ({ default: module.RaceOverviewWindow }))
);
const VoiceAttackWindow = lazy(() =>
  import('./components/VoiceAttackWindow').then((module) => ({ default: module.VoiceAttackWindow }))
);
const GearOverviewWindow = lazy(() =>
  import('./components/GearOverviewWindow').then((module) => ({ default: module.GearOverviewWindow }))
);
const BikeAdvisorWindow = lazy(() =>
  import('./components/BikeAdvisorWindow').then((module) => ({ default: module.BikeAdvisorWindow }))
);
const WorkoutIntervalPowerWindow = lazy(() =>
  import('./components/WorkoutIntervalPowerWindow').then((module) => ({
    default: module.WorkoutIntervalPowerWindow,
  }))
);
const SettingsHubWindow = lazy(() =>
  import('./components/SettingsHubWindow').then((module) => ({ default: module.SettingsHubWindow }))
);

function PanelLoadBoundary({
  children,
  standalone = false,
}: {
  children: ReactNode;
  standalone?: boolean;
}) {
  return (
    <Suspense
      fallback={
        <div
          className={`flex items-center justify-center rounded-xl border border-white/10 bg-[#101219]/90 p-3 text-xs text-zinc-400 ${
            standalone ? 'min-h-screen w-full' : 'min-h-16'
          }`}
        >
          Loading HUD window...
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

const ALL_MOD_PANELS: ModPanelId[] = MOD_PANEL_IDS;

function isModPanelId(val: string): val is ModPanelId {
  return (ALL_MOD_PANELS as string[]).includes(val);
}

interface ElectronOverlayBridge {
  isElectron: boolean;
  setAlwaysOnTop: (enabled: boolean) => Promise<boolean>;
  getAlwaysOnTop?: () => Promise<boolean>;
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
  isWindowsStore?: boolean;
  setHidePanels: (hidden: boolean) => Promise<void>;
  resizeSelf: (width: number | null, height: number) => Promise<void>;
  getSelfBounds?: () => Promise<{ x: number; y: number; width: number; height: number } | null>;
  setSelfBounds?: (bounds: { x: number; y: number; width: number; height: number }, options?: { snap?: boolean }) => Promise<void>;
  minimizeApp: () => void;
  onClickThroughChanged: (cb: (locked: boolean) => void) => () => void;
  onLockPositionsChanged?: (cb: (locked: boolean) => void) => () => void;
  onThemeUpdated?: (cb: () => void) => () => void;
  onAlwaysOnTopChanged?: (cb: (enabled: boolean) => void) => () => void;
  onProfilesUpdated?: (cb: () => void) => () => void;
  onAudioMutedChanged?: (cb: (muted: boolean) => void) => () => void;
  onPanelOpened?: (cb: (panel: string) => void) => () => void;
  onPanelClosed: (cb: (panel: string) => void) => () => void;
  sendZwiftChat?: (
    text: string,
    openChatKey?: string
  ) => Promise<{ ok: boolean; copiedOnly?: boolean; error?: string }>;
  registerBeaconShortcuts?: (
    entries: Array<{ id: string; shortcut: string }>
  ) => Promise<{
    results: Array<{
      id: string;
      shortcut: string;
      accelerator: string | null;
      displayLabel: string;
      registered: boolean;
      reason?: string;
    }>;
  }>;
  unregisterBeaconShortcuts?: () => Promise<boolean>;
  onBeaconShortcutTriggered?: (cb: (commandId: string) => void) => () => void;
  getWsTicket?: () => Promise<string | null>;
  selectPluginZip?: () => Promise<{
    canceled: boolean;
    fileName?: string;
    sizeBytes?: number;
    zipBase64?: string;
    error?: string;
  }>;
  savePluginDiagnosticsJson?: (
    suggestedFileName: string,
    jsonText: string
  ) => Promise<{
    canceled: boolean;
    saved: boolean;
    fileName?: string;
    sizeBytes?: number;
    error?: string;
  }>;
  apiRequest?: (
    method: string,
    apiPath: string,
    body?: unknown
  ) => Promise<{ ok: boolean; status: number; data: unknown }>;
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
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [dockStyleOpen, setDockStyleOpen] = useState(false);
  const [availableUpdateVersion, setAvailableUpdateVersion] = useState<string | null>(null);

  useEffect(() => {
    if (panelParam) return;
    const t = setTimeout(() => {
      const base = (apiBase || window.location.origin).replace(/\/$/, '');
      void apiFetch(`${base}/api/app/update-check`)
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
  const [openPanels, setOpenPanels] = useState<Record<ModPanelId, boolean>>(createInitialOpenPanels);
  const [inlineSettingsPanel, setInlineSettingsPanel] = useState<ModPanelId | null>(null);
  const { panels: runtimePluginPanels, refreshPanels: refreshRuntimePanels } = useDeclarativeRuntimePanels(apiBase);
  const [openPluginPanels, setOpenPluginPanels] = useState<Record<string, boolean>>({});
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
      setOpenPluginPanels((prev) => {
        const next = { ...prev };
        for (const id of ids) {
          if (id.startsWith('plugin:')) next[id] = true;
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
      } else if (panel.startsWith('plugin:')) {
        setOpenPluginPanels((prev) => ({ ...prev, [panel]: true }));
      }
    });
    const offPanel = window.electronOverlay.onPanelClosed((panel) => {
      if (panel === 'settings') setSettingsOpen(false);
      if (isModPanelId(panel)) {
        setOpenPanels((prev) => ({ ...prev, [panel]: false }));
      } else if (panel.startsWith('plugin:')) {
        setOpenPluginPanels((prev) => ({ ...prev, [panel]: false }));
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
    } else if (profileMenuOpen) {
      void window.electronOverlay?.resizeSelf(null, 380);
    } else if (dockStyleOpen) {
      void window.electronOverlay?.resizeSelf(null, 225);
    } else if (clickThrough) {
      void window.electronOverlay?.resizeSelf(null, 106);
    } else {
      void window.electronOverlay?.resizeSelf(null, 76);
    }
  }, [isElectron, panelParam, modalOpen, panelsMenuOpen, profileMenuOpen, dockStyleOpen, clickThrough]);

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
      <PanelLoadBoundary standalone>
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
      </PanelLoadBoundary>
    );
  }

  // Dedicated standalone floating HUD windows
  if (panelParam === 'chasecards') {
    return (
      <PanelLoadBoundary standalone>
        <ChaseCardsWindow
          telemetry={telemetry}
          apiBase={apiBase || window.location.origin}
          standaloneWindow
          onSendAction={sendAction}
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'chasehud' || panelParam === 'zrl' || panelParam === 'ladder' || panelParam === 'tt') {
    return (
      <>
        <PanelLoadBoundary standalone>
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
        </PanelLoadBoundary>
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
      <PanelLoadBoundary standalone>
        <LiveDataWindow
          telemetry={telemetry}
          standaloneWindow
          initialSettingsOpen={openSettingsParam}
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'powerzones') {
    return (
      <PanelLoadBoundary standalone>
        <PowerZonesWindow
          telemetry={telemetry}
          standaloneWindow
          initialSettingsOpen={openSettingsParam}
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'ridemetrics') {
    return (
      <PanelLoadBoundary standalone>
        <AdvancedRideMetricsWindow
          telemetry={telemetry}
          standaloneWindow
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'packradar') {
    return (
      <PanelLoadBoundary standalone>
        <PelotonRadarWindow
          telemetry={telemetry}
          standaloneWindow
          onWatchRider={(target) => void setWatchTarget(target)}
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'groups') {
    return (
      <PanelLoadBoundary standalone>
        <GroupsWindow
          telemetry={telemetry}
          standaloneWindow
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'map') {
    return (
      <PanelLoadBoundary standalone>
        <PackMapWindow
          telemetry={telemetry}
          standaloneWindow
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'chat') {
    return (
      <PanelLoadBoundary standalone>
        <ChatWindow
          telemetry={telemetry}
          standaloneWindow
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'bikeadvisor') {
    return (
      <PanelLoadBoundary standalone>
        <BikeAdvisorWindow
          telemetry={telemetry}
          standaloneWindow
          initialSettingsOpen={openSettingsParam}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }
  if (panelParam === 'gears') {
    return (
      <PanelLoadBoundary standalone>
        <GearOverviewWindow
          bleConnected={ble.connected}
          bleDeviceName={ble.deviceName}
          bleGear={ble.gear}
          bleAutoConnect={ble.autoConnect}
          onSetBleAutoConnect={ble.setAutoConnect}
          onConnectBle={ble.connect}
          onDisconnectBle={ble.disconnect}
          standaloneWindow
          initialSettingsOpen={openSettingsParam}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }
  if (panelParam === 'workout') {
    return (
      <PanelLoadBoundary standalone>
        <WorkoutIntervalPowerWindow
          telemetry={telemetry}
          apiBase={apiBase || window.location.origin}
          standaloneWindow
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }
  if (panelParam === 'voice') {
    return (
      <PanelLoadBoundary standalone>
        <VoiceAttackWindow
          telemetry={telemetry}
          apiBase={apiBase || window.location.origin}
          standaloneWindow
          onSendAction={sendAction}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'ttt') {
    return (
      <PanelLoadBoundary standalone>
        <TttSquadWindow
          telemetry={telemetry}
          apiBase={apiBase || window.location.origin}
          standaloneWindow
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'raceoverview' || panelParam === 'routecard') {
    return (
      <PanelLoadBoundary standalone>
        <RaceOverviewWindow
          telemetry={telemetry}
          apiBase={apiBase || window.location.origin}
          isObsMode={new URLSearchParams(window.location.search).get('obs') === '1'}
          standaloneWindow
          onOpenChasePopout={() => void window.electronOverlay?.openPanel?.('chasecards', false)}
          onSendAction={sendAction}
          onUpdateConfig={updateConfig}
          onUpdateMatchup={updateMatchup}
          onAddRosterRider={addRosterRider}
          onUpdateRosterPen={updateRosterPen}
          onRemoveRosterRider={removeRosterRider}
          onSetWatchTarget={setWatchTarget}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'vs') {
    return (
      <PanelLoadBoundary standalone>
        <VsMatchupPill
          telemetry={telemetry}
          standaloneWindow
          onSwap={() => void updateMatchup({ swap: true })}
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'route') {
    return (
      <PanelLoadBoundary standalone>
        <RouteInfoWindow
          telemetry={telemetry}
          apiBase={apiBase}
          standaloneWindow
          initialSettingsOpen={openSettingsParam}
          onWatchRider={(target) => void setWatchTarget(target)}
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam === 'nearby') {
    return (
      <PanelLoadBoundary standalone>
        <NearbyRidersWindow
          telemetry={telemetry}
          standaloneWindow
          onWatchRider={(target) => void setWatchTarget(target)}
          onRefresh={forceRefresh}
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  if (panelParam && isValidPluginPanelId(panelParam)) {
    return (
      <PanelLoadBoundary standalone>
        <PluginPanelHost
          panelId={panelParam}
          apiBase={apiBase || window.location.origin}
          standaloneWindow
          onClose={() => window.electronOverlay?.closeApp()}
        />
      </PanelLoadBoundary>
    );
  }

  const handleTogglePanel = async (panel: ModPanelId, openSettings = false) => {
    if (isElectron && window.electronOverlay) {
      const isOpen = window.electronOverlay.openPanel
        ? await window.electronOverlay.openPanel(panel, openSettings)
        : await window.electronOverlay.togglePanel(panel, openSettings);
      setOpenPanels((prev) => ({ ...prev, [panel]: isOpen }));
    } else {
      if (openSettings) {
        setOpenPanels((prev) => ({ ...prev, [panel]: true }));
        setInlineSettingsPanel(panel);
      } else {
        setOpenPanels((prev) => ({ ...prev, [panel]: true }));
        if (inlineSettingsPanel === panel) setInlineSettingsPanel(null);
      }
    }
  };

  const handleTogglePluginPanel = async (panelId: string) => {
    if (isElectron && window.electronOverlay) {
      const isOpen = window.electronOverlay.openPanel
        ? await window.electronOverlay.openPanel(panelId, false)
        : await window.electronOverlay.togglePanel(panelId, false);
      setOpenPluginPanels((prev) => ({ ...prev, [panelId]: isOpen }));
    } else {
      setOpenPluginPanels((prev) => ({ ...prev, [panelId]: true }));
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
          onProfileMenuChange={setProfileMenuOpen}
          onStyleDrawerChange={setDockStyleOpen}
          runtimePluginPanels={runtimePluginPanels}
          openPluginPanels={openPluginPanels}
          onTogglePluginPanel={(panelId) => void handleTogglePluginPanel(panelId)}
          onRefreshPluginPanels={() => void refreshRuntimePanels()}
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
                  await apiFetch(`${(apiBase || window.location.origin).replace(/\/$/, '')}/api/ttt/config`, {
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
          <PanelLoadBoundary>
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
          </PanelLoadBoundary>
        )}

        {/* Inline Panel Previews when running in a web browser (non-Electron) */}
        {!isElectron && !panelsHidden && (
          <div className="space-y-3">
            {openPanels.ridemetrics && (
              <PanelLoadBoundary>
                <AdvancedRideMetricsWindow
                  telemetry={telemetry}
                  onRefresh={forceRefresh}
                  onClose={() => setOpenPanels((p) => ({ ...p, ridemetrics: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.packradar && (
              <PanelLoadBoundary>
                <PelotonRadarWindow
                  telemetry={telemetry}
                  onWatchRider={(target) => void setWatchTarget(target)}
                  onRefresh={forceRefresh}
                  onClose={() => setOpenPanels((p) => ({ ...p, packradar: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.groups && (
              <PanelLoadBoundary>
                <GroupsWindow
                  telemetry={telemetry}
                  onRefresh={forceRefresh}
                  onClose={() => setOpenPanels((p) => ({ ...p, groups: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.map && (
              <PanelLoadBoundary>
                <PackMapWindow
                  telemetry={telemetry}
                  onRefresh={forceRefresh}
                  onClose={() => setOpenPanels((p) => ({ ...p, map: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.chat && (
              <PanelLoadBoundary>
                <ChatWindow
                  telemetry={telemetry}
                  onRefresh={forceRefresh}
                  onClose={() => setOpenPanels((p) => ({ ...p, chat: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.ttt && (
              <PanelLoadBoundary>
                <TttSquadWindow
                  telemetry={telemetry}
                  apiBase={apiBase || window.location.origin}
                  onClose={() => setOpenPanels((p) => ({ ...p, ttt: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.chasecards && (
              <PanelLoadBoundary>
                <ChaseCardsWindow
                  telemetry={telemetry}
                  apiBase={apiBase}
                  onSendAction={sendAction}
                  onRefresh={forceRefresh}
                  onClose={() => setOpenPanels((p) => ({ ...p, chasecards: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.chasehud && (
              <PanelLoadBoundary>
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
              </PanelLoadBoundary>
            )}

            {openPanels.livedata && (
              <PanelLoadBoundary>
                <LiveDataWindow
                  telemetry={telemetry}
                  initialSettingsOpen={inlineSettingsPanel === 'livedata'}
                  onRefresh={forceRefresh}
                  onClose={() => {
                    setOpenPanels((p) => ({ ...p, livedata: false }));
                    if (inlineSettingsPanel === 'livedata') setInlineSettingsPanel(null);
                  }}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.powerzones && (
              <PanelLoadBoundary>
                <PowerZonesWindow
                  telemetry={telemetry}
                  initialSettingsOpen={inlineSettingsPanel === 'powerzones'}
                  onRefresh={forceRefresh}
                  onClose={() => {
                    setOpenPanels((p) => ({ ...p, powerzones: false }));
                    if (inlineSettingsPanel === 'powerzones') setInlineSettingsPanel(null);
                  }}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.bikeadvisor && (
              <PanelLoadBoundary>
                <BikeAdvisorWindow
                  telemetry={telemetry}
                  initialSettingsOpen={inlineSettingsPanel === 'bikeadvisor'}
                  onClose={() => {
                    setOpenPanels((p) => ({ ...p, bikeadvisor: false }));
                    if (inlineSettingsPanel === 'bikeadvisor') setInlineSettingsPanel(null);
                  }}
                />
              </PanelLoadBoundary>
            )}
            {openPanels.gears && (
              <PanelLoadBoundary>
                <GearOverviewWindow
                  bleConnected={ble.connected}
                  bleDeviceName={ble.deviceName}
                  bleGear={ble.gear}
                  bleAutoConnect={ble.autoConnect}
                  onSetBleAutoConnect={ble.setAutoConnect}
                  onConnectBle={ble.connect}
                  onDisconnectBle={ble.disconnect}
                  initialSettingsOpen={inlineSettingsPanel === 'gears'}
                  onClose={() => {
                    setOpenPanels((p) => ({ ...p, gears: false }));
                    if (inlineSettingsPanel === 'gears') setInlineSettingsPanel(null);
                  }}
                />
              </PanelLoadBoundary>
            )}
            {openPanels.workout && (
              <PanelLoadBoundary>
                <WorkoutIntervalPowerWindow
                  telemetry={telemetry}
                  apiBase={apiBase || window.location.origin}
                  onClose={() => {
                    setOpenPanels((p) => ({ ...p, workout: false }));
                    if (inlineSettingsPanel === 'workout') setInlineSettingsPanel(null);
                  }}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.vs && (
              <PanelLoadBoundary>
                <VsMatchupPill
                  telemetry={telemetry}
                  onSwap={() => void updateMatchup({ swap: true })}
                  onRefresh={forceRefresh}
                  onClose={() => setOpenPanels((p) => ({ ...p, vs: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.raceoverview && (
              <PanelLoadBoundary>
                <RaceOverviewWindow
                  telemetry={telemetry}
                  apiBase={apiBase}
                  isObsMode={new URLSearchParams(window.location.search).get('obs') === '1'}
                  onOpenChasePopout={() => void handleTogglePanel('chasecards', false)}
                  onSendAction={sendAction}
                  onUpdateConfig={updateConfig}
                  onUpdateMatchup={updateMatchup}
                  onAddRosterRider={addRosterRider}
                  onUpdateRosterPen={updateRosterPen}
                  onRemoveRosterRider={removeRosterRider}
                  onSetWatchTarget={setWatchTarget}
                  onClose={() => setOpenPanels((p) => ({ ...p, raceoverview: false }))}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.route && (
              <PanelLoadBoundary>
                <RouteInfoWindow
                  telemetry={telemetry}
                  apiBase={apiBase}
                  initialSettingsOpen={inlineSettingsPanel === 'route'}
                  onWatchRider={(target) => void setWatchTarget(target)}
                  onRefresh={forceRefresh}
                  onClose={() => {
                    setOpenPanels((p) => ({ ...p, route: false }));
                    if (inlineSettingsPanel === 'route') setInlineSettingsPanel(null);
                  }}
                />
              </PanelLoadBoundary>
            )}

            {openPanels.nearby && (
              <PanelLoadBoundary>
                <NearbyRidersWindow
                  telemetry={telemetry}
                  onWatchRider={(target) => void setWatchTarget(target)}
                  onRefresh={forceRefresh}
                  onClose={() => setOpenPanels((p) => ({ ...p, nearby: false }))}
                />
              </PanelLoadBoundary>
            )}

            {runtimePluginPanels.length > 0 && (
              <div className="col-span-full space-y-2 pt-2 border-t border-white/10">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-zinc-400">
                    Plugins
                  </span>
                  {runtimePluginPanels.map((pluginPanel) => {
                    const isOpen = Boolean(openPluginPanels[pluginPanel.id]);
                    return (
                      <button
                        key={pluginPanel.id}
                        type="button"
                        onClick={() => {
                          if (isElectron && window.electronOverlay) {
                            void window.electronOverlay
                              .togglePanel(pluginPanel.id, false)
                              .then((opened) =>
                                setOpenPluginPanels((prev) => ({
                                  ...prev,
                                  [pluginPanel.id]: opened,
                                }))
                              );
                          } else {
                            setOpenPluginPanels((prev) => ({
                              ...prev,
                              [pluginPanel.id]: !prev[pluginPanel.id],
                            }));
                          }
                        }}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                          isOpen
                            ? 'border-pink-400/60 bg-pink-500/20 text-white'
                            : 'border-white/15 bg-black/30 text-zinc-300 hover:border-pink-400/40 hover:text-white'
                        }`}
                      >
                        {pluginPanel.dockLabel || pluginPanel.title}
                      </button>
                    );
                  })}
                </div>
                {!isElectron && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {runtimePluginPanels
                      .filter((pluginPanel) => openPluginPanels[pluginPanel.id])
                      .map((pluginPanel) => (
                        <PanelLoadBoundary key={pluginPanel.id}>
                          <PluginPanelHost
                            panelId={pluginPanel.id}
                            apiBase={apiBase || window.location.origin}
                            initialPanel={pluginPanel}
                            onClose={() =>
                              setOpenPluginPanels((prev) => ({
                                ...prev,
                                [pluginPanel.id]: false,
                              }))
                            }
                          />
                        </PanelLoadBoundary>
                      ))}
                  </div>
                )}
              </div>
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


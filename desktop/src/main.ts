import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, screen, shell } from 'electron';
import {
  ALL_PANEL_IDS,
  HUD_PANEL_IDS,
  PANEL_DEFAULTS,
  getPanelDefinition,
  isValidPluginPanelId,
  resolveLegacyPanelId,
  type AnyPanelId,
  type PanelDefaults,
  type PanelId,
} from './panelRegistry.js';
import {
  loadOrInitProfileStore,
  migrateLegacyBoundsMap,
  migrateLegacyProfile,
  writeProfileStoreFile,
  type HudProfile,
  type ProfileStore,
  type SavedBounds,
} from './profileStore.js';
import { clampBoundsToWorkArea, snapBoundsToEdges } from './windowBounds.js';
import { activateExistingPanelWindow } from './panelLifecycle.js';
import {
  MAX_DIAGNOSTICS_JSON_BYTES,
  sanitizeDiagnosticsFileName,
  saveDiagnosticsJsonAtomically,
} from './diagnosticsSave.js';
import { BeaconShortcutManager, type BeaconShortcutEntry } from './beaconShortcuts.js';
import {
  executeInstallUpdateWithGuard,
  isMicrosoftStoreBuild,
  shouldCreateWindowsDesktopShortcut,
  shouldRunNsisCleanup,
} from './storeRuntime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-transparent-visuals');
  // Prefer X11 / XWayland by default so transparent always-on-top & click-through overlays work cleanly
  if (!process.env.ELECTRON_OZONE_PLATFORM_HINT) {
    app.commandLine.appendSwitch('ozone-platform-hint', 'x11');
  }
}





function getAppPaths() {
  if (app.isPackaged) {
    return {
      clientDist: path.join(process.resourcesPath, 'client', 'dist'),
      serverEntry: path.join(process.resourcesPath, 'server', 'dist', 'index.js'),
      iconPath: path.join(process.resourcesPath, 'icon.png'),
    };
  }
  return {
    clientDist: path.join(ROOT_DIR, 'client', 'dist'),
    serverEntry: path.join(ROOT_DIR, 'server', 'dist', 'index.js'),
    iconPath: path.join(ROOT_DIR, 'desktop', 'build', 'icon.png'),
  };
}

function getBoundsFile(): string {
  return path.join(app.getPath('userData'), 'window-bounds.json');
}

function getProfilesFile(): string {
  return path.join(app.getPath('userData'), 'profiles.json');
}

function loadAllBounds(): Record<string, SavedBounds> {
  try {
    const file = getBoundsFile();
    if (fs.existsSync(file)) {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, SavedBounds>;
      const migrated = migrateLegacyBoundsMap(parsed);
      if (migrated.changed) {
        saveAllBounds(migrated.bounds);
      }
      return migrated.bounds;
    }
    }
  } catch {
    // ignore
  }
  return {};
}

function saveAllBounds(all: Record<string, SavedBounds>) {
  try {
    const dir = path.dirname(getBoundsFile());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getBoundsFile(), JSON.stringify(all, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

const autoResizingWindows = new WeakSet<BrowserWindow>();

function saveWindowBounds(id: string, win: BrowserWindow) {
  if (autoResizingWindows.has(win)) return;
  try {
    const all = loadAllBounds();
    all[id] = win.getBounds();
    saveAllBounds(all);
    syncActiveProfileSnapshot();
  } catch {
    // ignore
  }
}

let profileStoreCache: ProfileStore | null = null;

function loadProfileStore(): ProfileStore {
  if (profileStoreCache) return profileStoreCache;
  const { store } = loadOrInitProfileStore(getProfilesFile());
  profileStoreCache = store;
  return store;
}

function saveProfileStore(store: ProfileStore) {
  profileStoreCache = store;
  try {
    writeProfileStoreFile(getProfilesFile(), store);
  } catch {
    // ignore
  }
}

function syncActiveProfileSnapshot() {
  const store = loadProfileStore();
  const active = store.profiles.find((p) => p.id === store.activeProfileId);
  if (!active) return;
  const openHud = Array.from(panelWindows.keys()).filter(
    (k): k is PanelId => k !== 'settings' && ALL_PANEL_IDS.includes(k as PanelId)
  );
  active.openPanels = openHud;
  const allBounds = loadAllBounds();
  const nextBounds: Record<string, SavedBounds> = { ...active.bounds };
  for (const id of openHud) {
    if (allBounds[id]) nextBounds[id] = allBounds[id];
  }
  active.bounds = nextBounds;
  active.updatedAt = Date.now();
  saveProfileStore(store);
}

let mainWindow: BrowserWindow | null = null;
const panelWindows = new Map<AnyPanelId, BrowserWindow>();

function isMultiInstancePelotonPanel(panelId: string): boolean {
  return /^packradar:[a-z0-9_-]{1,24}$/i.test(panelId);
}

function isMultiInstanceRideMetricsPanel(panelId: string): boolean {
  return /^ridemetrics:[a-z0-9_-]{1,24}$/i.test(panelId);
}

function isSupportedPanelId(panelId: string): panelId is AnyPanelId {
  return (
    ALL_PANEL_IDS.includes(panelId as PanelId) ||
    isMultiInstancePelotonPanel(panelId) ||
    isMultiInstanceRideMetricsPanel(panelId) ||
    isValidPluginPanelId(panelId)
  );
}

function getPanelDefaultsForId(panelId: AnyPanelId): PanelDefaults {
  if (ALL_PANEL_IDS.includes(panelId as PanelId)) {
    return PANEL_DEFAULTS[panelId as PanelId];
  }
  if (isMultiInstancePelotonPanel(String(panelId))) {
    return PANEL_DEFAULTS['packradar'];
  }
  if (isMultiInstanceRideMetricsPanel(String(panelId))) {
    return PANEL_DEFAULTS['ridemetrics'];
  }
  const registered = getPanelDefinition(panelId);
  if (registered) return registered.defaults;
  return {
    title: 'Fudging Slacker Hud - Plugin',
    width: 360,
    height: 280,
    minW: 240,
    minH: 180,
    transparent: true,
  };
}

async function resolvePanelDefaults(panelId: AnyPanelId): Promise<PanelDefaults | null> {
  if (ALL_PANEL_IDS.includes(panelId as PanelId)) {
    return PANEL_DEFAULTS[panelId as PanelId];
  }
  if (!isValidPluginPanelId(panelId)) {
    return null;
  }
  const hostToken = serverHandle?.security?.hostToken;
  if (hostToken) {
    try {
      const res = await fetch(`http://127.0.0.1:${activePort}/api/plugins/runtime/panels`, {
        headers: { 'X-FS-Host-Token': hostToken },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          panels?: Array<{ id?: string; defaults?: PanelDefaults }>;
        };
        const match = Array.isArray(data.panels)
          ? data.panels.find((p) => p.id === panelId)
          : undefined;
        if (!match) {
          return null;
        }
        if (match.defaults) {
          return match.defaults;
        }
      }
    } catch {
      // Fall back to main-process registry if local API is momentarily unreachable
    }
  }
  const registered = getPanelDefinition(panelId);
  return registered ? registered.defaults : null;
}
let activePort = 1080;
let serverHandle: {
  port: number;
  security?: { hostToken: string; issueWsTicket: (role?: 'host') => string };
  close: () => Promise<void>;
} | null = null;
let clickThroughLocked = false;
let positionsLocked = false;
let globalAudioMuted = true;

function compareSemverStrings(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function cleanupOldSetupFiles() {
  if (!shouldRunNsisCleanup(process)) {
    return;
  }
  const tempUpdateDir = path.join(os.tmpdir(), 'fudging-slacker-hud-update');
  try {
    if (fs.existsSync(tempUpdateDir)) {
      fs.rmSync(tempUpdateDir, { recursive: true, force: true });
    }
  } catch {
    // ignore locked file if still exiting
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const updaterCacheDir = path.join(localAppData, 'fudging-slacker-hud-updater');
    try {
      if (fs.existsSync(updaterCacheDir)) {
        fs.rmSync(updaterCacheDir, { recursive: true, force: true });
      }
    } catch {
      // ignore
    }

    // Remove strictly older Fudging-Slacker-Hud-Setup-<version>.exe installers from Downloads
    try {
      const currentVer = app.getVersion();
      const downloadsDir = app.getPath('downloads');
      if (downloadsDir && fs.existsSync(downloadsDir)) {
        for (const entry of fs.readdirSync(downloadsDir)) {
          const m = /^Fudging-Slacker-Hud-Setup-(\d+\.\d+\.\d+)(?:\s*\(\d+\))?\.exe$/i.exec(entry);
          if (m && compareSemverStrings(m[1], currentVer) < 0) {
            try {
              fs.unlinkSync(path.join(downloadsDir, entry));
            } catch {
              // ignore if open
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }
}

function ensureWindowsDesktopShortcut() {
  if (!shouldCreateWindowsDesktopShortcut(process, process.platform, app.isPackaged)) return;
  try {
    const desktopDir = app.getPath('desktop');
    if (!desktopDir || !fs.existsSync(desktopDir)) return;
    const shortcutPath = path.join(desktopDir, 'Fudging Slacker Hud.lnk');
    const markerFile = path.join(app.getPath('userData'), 'installed-shortcut-version.txt');
    const currentVer = app.getVersion();
    const isUpdatedLaunch = process.argv.includes('--updated');
    const lastVer = fs.existsSync(markerFile) ? fs.readFileSync(markerFile, 'utf8').trim() : '';

    if (process.execPath.toLowerCase().includes(path.sep + 'release' + path.sep + 'win-unpacked' + path.sep)) {
      return;
    }

    if (isUpdatedLaunch || lastVer !== currentVer || !fs.existsSync(shortcutPath)) {
      const icoCandidate = path.join(process.resourcesPath, 'fs-app-icon.ico');
      const icon = fs.existsSync(icoCandidate) ? icoCandidate : process.execPath;
      shell.writeShortcutLink(shortcutPath, 'create', {
        target: process.execPath,
        cwd: path.dirname(process.execPath),
        description: 'Fudging Slacker Hud - Standalone Zwift Tactical & Chase Overlay',
        icon,
        iconIndex: 0,
      });
      const dir = path.dirname(markerFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(markerFile, currentVer, 'utf8');
    }
  } catch {
    // ignore
  }
}

function broadcastAll(channel: string, ...args: unknown[]) {
  const allWindows: BrowserWindow[] = [
    ...(mainWindow ? [mainWindow] : []),
    ...Array.from(panelWindows.values()),
  ];
  for (const win of allWindows) {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, ...args);
    }
  }
}

function applyPositionsLock(locked: boolean) {
  positionsLocked = locked;
  const store = loadProfileStore();
  store.lockPositions = locked;
  saveProfileStore(store);
  for (const [id, win] of panelWindows.entries()) {
    if (id === 'settings' || win.isDestroyed()) continue;
    try {
      win.setMovable(!locked);
      // Note: Do NOT call win.setResizable(false) on Windows transparent frameless windows,
      // as toggling resizable triggers a Win32 DWM white titlebar glitch.
    } catch {
      // ignore
    }
  }
  broadcastAll('overlay:lockPositionsChanged', locked);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

async function startEmbeddedApi(): Promise<number> {
  process.env.FSHUD_WINDOWS_STORE = isMicrosoftStoreBuild(process) ? '1' : '0';
  const { clientDist, serverEntry } = getAppPaths();
  const mod = (await import(pathToFileURL(serverEntry).href)) as {
    startApiServer: (opts: { port?: number; staticClientDir?: string }) => Promise<{
      port: number;
      security?: { hostToken: string; issueWsTicket: (role?: 'host') => string };
      close: () => Promise<void>;
    }>;
  };
  try {
    serverHandle = await mod.startApiServer({
      port: 1080,
      staticClientDir: clientDist,
    });
    return serverHandle.port;
  } catch {
    serverHandle = await mod.startApiServer({
      port: 0,
      staticClientDir: clientDist,
    });
    return serverHandle.port;
  }
}

function setClickThrough(locked: boolean) {
  clickThroughLocked = locked;
  const allWindows: BrowserWindow[] = [
    ...(mainWindow ? [mainWindow] : []),
    ...Array.from(panelWindows.values()),
  ];
  for (const win of allWindows) {
    if (win.isDestroyed()) continue;
    win.setIgnoreMouseEvents(locked, { forward: true });
    win.webContents.send('overlay:clickThroughChanged', locked);
  }
}

function getBaseUrl(): string {
  return process.env.ELECTRON_DEV_URL || `http://localhost:${activePort}`;
}

async function createStandaloneVoiceModWindow(port: number) {
  activePort = port;
  const saved = loadAllBounds().voice;
  const { iconPath } = getAppPaths();
  const win = new BrowserWindow({
    title: 'Fudging Slacker Beacon Chat',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    width: saved?.width ?? 560,
    height: saved?.height ?? 500,
    ...(saved?.x !== undefined && saved?.y !== undefined ? { x: saved.x, y: saved.y } : { center: true }),
    minWidth: 360,
    minHeight: 300,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    alwaysOnTop: true,
    hasShadow: false,
    resizable: true,
    fullscreenable: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  win.removeMenu();
  let lastRcToggleMs = 0;
  win.webContents.on('context-menu', (e) => {
    e.preventDefault();
    const now = Date.now();
    if (now - lastRcToggleMs > 350) {
      lastRcToggleMs = now;
      void win.webContents.executeJavaScript("window.dispatchEvent(new Event('fs-toggle-topbar'))").catch(() => {});
    }
  });
  if (process.platform === 'win32') {
    win.hookWindowMessage(0x00A5, () => {
      const now = Date.now();
      if (now - lastRcToggleMs > 350) {
        lastRcToggleMs = now;
        void win.webContents.executeJavaScript("window.dispatchEvent(new Event('fs-toggle-topbar'))").catch(() => {});
      }
    });
  }
  win.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    const kickr = devices.find((d) => /kickr\s*bike/i.test(d.deviceName || ''));
    if (kickr) {
      callback(kickr.deviceId);
    }
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch {}
  win.on('moved', () => saveWindowBounds('voice', win));
  win.on('resized', () => saveWindowBounds('voice', win));
  win.once('ready-to-show', () => { win.show(); win.focus(); });
  await win.loadURL(`${getBaseUrl()}/?panel=voice`);
  win.on('closed', () => app.quit());
}

async function createOverlayWindow(port: number) {
  activePort = port;
  const saved = loadAllBounds().main;
  const dockWidth = Math.max(820, Math.min(1150, saved?.width ?? 880));
  const clampedMain =
    saved?.x !== undefined && saved?.y !== undefined
      ? clampBoundsToWorkArea(
          { x: saved.x, y: saved.y, width: dockWidth, height: 76 },
          screen.getDisplayMatching({ x: saved.x, y: saved.y, width: dockWidth, height: 76 }).workArea,
          740,
          68
        )
      : null;
  const { iconPath } = getAppPaths();

  mainWindow = new BrowserWindow({
    title: '',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    width: clampedMain?.width ?? dockWidth,
    height: 76,
    ...(clampedMain ? { x: clampedMain.x, y: clampedMain.y } : { center: true }),
    minWidth: 740,
    minHeight: 68,
    show: false,
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    alwaysOnTop: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.removeMenu();
  mainWindow.webContents.setAudioMuted(globalAudioMuted);
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  try {
    mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // Not supported on all Windows builds
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.on('moved', () => mainWindow && saveWindowBounds('main', mainWindow));
  mainWindow.on('resized', () => mainWindow && saveWindowBounds('main', mainWindow));

  mainWindow.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    if (devices.length > 0) {
      callback(devices[0].deviceId);
    }
  });

  await mainWindow.loadURL(getBaseUrl());
  mainWindow.show();
  mainWindow.focus();

  mainWindow.on('closed', () => {
    mainWindow = null;
    for (const win of panelWindows.values()) {
      if (!win.isDestroyed()) win.close();
    }
    panelWindows.clear();
  });
}

async function openPanelWindow(
  panelId: AnyPanelId,
  openSettings = false,
  overrideBounds?: SavedBounds
): Promise<boolean> {
  const existing = panelWindows.get(panelId);
  const def = await resolvePanelDefaults(panelId);
  if (!def) {
    if (existing && !existing.isDestroyed()) {
      existing.close();
    }
    return false;
  }
  if (existing && !existing.isDestroyed()) {
    if (overrideBounds) {
      existing.setBounds(overrideBounds);
    }
    if (openSettings && (panelId === 'livedata' || panelId === 'route' || panelId === 'chasehud')) {
      await existing.loadURL(`${getBaseUrl()}/?panel=${panelId}&settings=1`);
      if (panelId === 'chasehud') {
        const b = existing.getBounds();
        existing.setSize(Math.max(b.width, 820), Math.max(b.height, 700), false);
      } else {
        existing.setSize(panelId === 'route' ? 860 : 760, 560, false);
      }
    }
    activateExistingPanelWindow(existing);
    return true;
  }

  const saved = overrideBounds ?? loadAllBounds()[panelId];
  const { iconPath } = getAppPaths();
  const isPluginPanel = isValidPluginPanelId(panelId);
  const effectiveMinW = isPluginPanel ? Math.min(def.minW, 160) : def.minW;
  const effectiveMinH = isPluginPanel ? Math.min(def.minH, 120) : def.minH;
  const isTransparent = def.transparent !== false;
  const lockThis = panelId !== 'settings' && positionsLocked;
  const targetWidth = openSettings
    ? panelId === 'route'
      ? 860
      : panelId === 'chasehud'
        ? Math.max(saved?.width ?? def.width, 820)
        : 760
    : (saved?.width ?? def.width);
  const targetHeight = openSettings
    ? panelId === 'chasehud'
      ? Math.max(saved?.height ?? def.height, 700)
      : 560
    : (saved?.height ?? def.height);
  const clampedSaved =
    saved?.x !== undefined && saved?.y !== undefined
      ? clampBoundsToWorkArea(
          { x: saved.x, y: saved.y, width: targetWidth, height: targetHeight },
          screen.getDisplayMatching({ x: saved.x, y: saved.y, width: targetWidth, height: targetHeight }).workArea,
          effectiveMinW,
          effectiveMinH
        )
      : null;

  const win = new BrowserWindow({
    title: isTransparent ? '' : def.title,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    width: clampedSaved?.width ?? targetWidth,
    height: clampedSaved?.height ?? targetHeight,
    ...(clampedSaved
      ? { x: clampedSaved.x, y: clampedSaved.y }
      : panelId === 'settings'
        ? { center: true }
        : {}),
    minWidth: effectiveMinW,
    minHeight: effectiveMinH,
    show: false,
    frame: false,
    thickFrame: !isTransparent,
    transparent: isTransparent,
    backgroundColor: isTransparent ? '#00000000' : '#120616',
    ...(isTransparent ? { roundedCorners: false } : {}),
    alwaysOnTop: true,
    hasShadow: !isTransparent,
    resizable: !isTransparent,
    maximizable: !isTransparent,
    minimizable: !isTransparent,
    fullscreenable: false,
    autoHideMenuBar: true,
    movable: !lockThis,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.removeMenu();
  let lastRcToggleMs = 0;
  win.webContents.on('context-menu', (e) => {
    e.preventDefault();
    const now = Date.now();
    if (now - lastRcToggleMs > 350) {
      lastRcToggleMs = now;
      void win.webContents.executeJavaScript("window.dispatchEvent(new Event('fs-toggle-topbar'))").catch(() => {});
    }
  });
  if (process.platform === 'win32') {
    win.hookWindowMessage(0x00A5, () => {
      const now = Date.now();
      if (now - lastRcToggleMs > 350) {
        lastRcToggleMs = now;
        void win.webContents.executeJavaScript("window.dispatchEvent(new Event('fs-toggle-topbar'))").catch(() => {});
      }
    });
  }
  win.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    const kickr = devices.find((d) => /kickr\s*bike/i.test(d.deviceName || ''));
    if (kickr) {
      callback(kickr.deviceId);
    }
  });
  win.webContents.setAudioMuted(String(panelId).startsWith('plugin:') ? false : globalAudioMuted);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      if (isTransparent) win.showInactive();
      else win.show();
    }
  });
  try {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // ignore
  }

  panelWindows.set(panelId, win);
  broadcastAll('overlay:panelOpened', panelId);

  win.on('moved', () => saveWindowBounds(panelId, win));
  win.on('resized', () => saveWindowBounds(panelId, win));

  const query =
    panelId === 'settings'
      ? '?panel=settings&tab=about'
      : isMultiInstancePelotonPanel(String(panelId))
        ? `?panel=packradar&instance=${encodeURIComponent(String(panelId).slice('packradar:'.length))}${openSettings ? '&settings=1' : ''}`
        : isMultiInstanceRideMetricsPanel(String(panelId))
          ? `?panel=ridemetrics&instance=${encodeURIComponent(String(panelId).slice('ridemetrics:'.length))}${openSettings ? '&settings=1' : ''}`
          : openSettings
          ? `?panel=${panelId}&settings=1`
          : `?panel=${panelId}`;
  win.webContents.on('render-process-gone', () => {
    if (!String(panelId).startsWith('plugin:')) return;
    const hostToken = serverHandle?.security?.hostToken;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (hostToken) headers['X-FS-Host-Token'] = hostToken;
    void fetch(`${getBaseUrl()}/api/plugins/runtime/sandbox/${encodeURIComponent(String(panelId))}/cleanup`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ reason: 'render-process-gone' }),
    }).catch(() => {});
  });
  await win.loadURL(`${getBaseUrl()}/${query}`);
  if (!win.isDestroyed() && !win.isVisible()) {
    if (isTransparent) win.showInactive();
    else win.show();
  }
  if (clickThroughLocked && panelId !== 'settings') {
    win.setIgnoreMouseEvents(true, { forward: true });
  }

  win.on('closed', () => {
    panelWindows.delete(panelId);
    if (panelId === 'voice') {
      beaconShortcutManager.unregisterAll();
    }
    if (String(panelId).startsWith('plugin:')) {
      const hostToken = serverHandle?.security?.hostToken;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (hostToken) headers['X-FS-Host-Token'] = hostToken;
      void fetch(`${getBaseUrl()}/api/plugins/runtime/sandbox/${encodeURIComponent(String(panelId))}/cleanup`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: 'window-closed' }),
      }).catch(() => {});
    }
    broadcastAll('overlay:panelClosed', panelId);
    if (panelId !== 'settings') {
      syncActiveProfileSnapshot();
    }
  });

  if (panelId !== 'settings') {
    syncActiveProfileSnapshot();
  }
  return true;
}

async function openOrTogglePanelWindow(panelId: AnyPanelId, openSettings = false): Promise<boolean> {
  const existing = panelWindows.get(panelId);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) {
      return openPanelWindow(panelId, openSettings);
    }
    if (openSettings && (panelId === 'livedata' || panelId === 'route' || panelId === 'chasehud')) {
      return openPanelWindow(panelId, true);
    }
    existing.close();
    return false;
  }
  return openPanelWindow(panelId, openSettings);
}

ipcMain.handle('overlay:getAlwaysOnTop', (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win || win.isDestroyed()) return true;
  return win.isAlwaysOnTop();
});

ipcMain.handle('overlay:setAlwaysOnTop', (evt, enabled: boolean) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win || win.isDestroyed()) return false;
  win.setAlwaysOnTop(enabled, enabled ? 'screen-saver' : 'normal');
  const actual = win.isAlwaysOnTop();
  win.webContents.send('overlay:alwaysOnTopChanged', actual);
  return actual;
});

ipcMain.handle('overlay:setOpacity', (_evt, _opacity: number) => {
  // Opacity is handled via CSS inside transparent frameless windows on Windows,
  // because Win32 SetLayeredWindowAttributes (win.setOpacity) disables per-pixel alpha transparency.
});

ipcMain.handle('overlay:setCompact', (_evt, compact: boolean) => {
  if (!mainWindow) return;
  if (compact) {
    mainWindow.setSize(490, 360, true);
  } else {
    mainWindow.setSize(960, 850, true);
  }
});

ipcMain.handle('overlay:setHidePanels', (_evt, hidden: boolean) => {
  for (const win of panelWindows.values()) {
    if (win.isDestroyed()) continue;
    if (hidden) win.hide();
    else win.showInactive();
  }
});

ipcMain.handle('overlay:togglePanel', async (_evt, panel: string, openSettings?: boolean) => {
  const resolved = resolveLegacyPanelId(panel);
  if (isSupportedPanelId(resolved)) {
    return openOrTogglePanelWindow(resolved, Boolean(openSettings));
  }
  return false;
});

ipcMain.handle('overlay:openPanel', async (_evt, panel: string, openSettings?: boolean) => {
  const resolved = resolveLegacyPanelId(panel);
  if (isSupportedPanelId(resolved)) {
    return openPanelWindow(resolved, Boolean(openSettings));
  }
  return false;
});

ipcMain.handle('overlay:closePanel', (_evt, panel: string) => {
  const resolved = resolveLegacyPanelId(panel);
  if (!isSupportedPanelId(resolved)) return false;
  const win = panelWindows.get(resolved);
  if (win && !win.isDestroyed()) {
    win.close();
    return true;
  }
  return false;
});

ipcMain.handle('overlay:getOpenPanels', () => {
  return Array.from(panelWindows.keys()).filter((id) => {
    const w = panelWindows.get(id);
    return Boolean(w && !w.isDestroyed());
  });
});

ipcMain.handle('overlay:setLockPositions', (_evt, locked: boolean) => {
  applyPositionsLock(Boolean(locked));
  return positionsLocked;
});

ipcMain.handle('overlay:getLockPositions', () => positionsLocked);

ipcMain.handle('overlay:resetPanelBounds', (_evt, panel: string) => {
  const resolved = resolveLegacyPanelId(panel);
  if (!isSupportedPanelId(resolved)) return false;
  const all = loadAllBounds();
  delete all[resolved];
  saveAllBounds(all);
  const win = panelWindows.get(resolved);
  if (win && !win.isDestroyed()) {
    const def = getPanelDefaultsForId(resolved);
    win.setSize(def.width, def.height, false);
    win.center();
  }
  return true;
});

ipcMain.handle('overlay:resetAllBounds', () => {
  saveAllBounds({});
  for (const [id, win] of panelWindows.entries()) {
    if (win.isDestroyed()) continue;
    const def = getPanelDefaultsForId(id);
    win.setSize(def.width, def.height, false);
    win.center();
  }
  return true;
});

ipcMain.handle('overlay:getProfiles', () => {
  return loadProfileStore();
});

ipcMain.handle('overlay:saveProfile', (_evt, name: string) => {
  const store = loadProfileStore();
  const cleanName = (name || '').trim() || `Profile ${store.profiles.length + 1}`;
  const openHud = Array.from(panelWindows.keys()).filter(
    (k): k is PanelId => k !== 'settings' && ALL_PANEL_IDS.includes(k as PanelId)
  );
  const allBounds = loadAllBounds();
  const bounds: Record<string, SavedBounds> = {};
  for (const id of openHud) {
    if (allBounds[id]) bounds[id] = allBounds[id];
  }
  const newProf: HudProfile = {
    id: `prof-${Date.now()}`,
    name: cleanName,
    openPanels: openHud,
    bounds,
    updatedAt: Date.now(),
  };
  store.profiles.unshift(newProf);
  store.activeProfileId = newProf.id;
  saveProfileStore(store);
  broadcastAll('overlay:profilesUpdated');
  return store;
});

ipcMain.handle('overlay:activateProfile', async (_evt, profileId: string) => {
  const store = loadProfileStore();
  const target = store.profiles.find((p) => p.id === profileId);
  if (!target) return store;
  store.activeProfileId = target.id;
  saveProfileStore(store);

  const wanted = new Set<PanelId>(target.openPanels.filter((p) => HUD_PANEL_IDS.includes(p)));
  for (const [id, win] of Array.from(panelWindows.entries())) {
    if (id === 'settings' || id === 'voice' || id === 'gears' || id === 'workout' || id === 'bikeadvisor') continue;
    if (!ALL_PANEL_IDS.includes(id as PanelId)) continue;
    if (!wanted.has(id as PanelId) && !win.isDestroyed()) {
      win.close();
    }
  }
  for (const id of wanted) {
    await openPanelWindow(id, false, target.bounds[id]);
  }
  broadcastAll('overlay:profilesUpdated');
  return loadProfileStore();
});

ipcMain.handle('overlay:duplicateProfile', (_evt, profileId: string) => {
  const store = loadProfileStore();
  const src = store.profiles.find((p) => p.id === profileId);
  if (!src) return store;
  const copy: HudProfile = {
    id: `prof-${Date.now()}`,
    name: `${src.name} [COPY]`,
    openPanels: [...src.openPanels],
    bounds: { ...src.bounds },
    updatedAt: Date.now(),
  };
  store.profiles.unshift(copy);
  saveProfileStore(store);
  broadcastAll('overlay:profilesUpdated');
  return store;
});

ipcMain.handle('overlay:deleteProfile', (_evt, profileId: string) => {
  const store = loadProfileStore();
  if (store.profiles.length <= 1) return store;
  store.profiles = store.profiles.filter((p) => p.id !== profileId);
  if (store.activeProfileId === profileId) {
    store.activeProfileId = store.profiles[0].id;
  }
  saveProfileStore(store);
  broadcastAll('overlay:profilesUpdated');
  return store;
});

ipcMain.handle('overlay:importProfile', (_evt, rawJson: string) => {
  const store = loadProfileStore();
  const parsed = JSON.parse(rawJson) as Partial<HudProfile>;
  const openPanelsRaw = Array.isArray(parsed.openPanels)
    ? parsed.openPanels.map((p) => resolveLegacyPanelId(String(p)))
    : (['livedata', 'nearby', 'route'] as PanelId[]);
  const openPanels = Array.from(
    new Set(openPanelsRaw.filter((p): p is PanelId => HUD_PANEL_IDS.includes(p as PanelId)))
  );
  const migratedImported = migrateLegacyProfile({
    id: `prof-${Date.now()}`,
    name: `${(parsed.name || 'Imported').trim()} [IMPORTED]`,
    openPanels,
    bounds: parsed.bounds && typeof parsed.bounds === 'object' ? parsed.bounds : {},
    updatedAt: Date.now(),
  }).profile;
  const imported: HudProfile = migratedImported;
  store.profiles.unshift(imported);
  saveProfileStore(store);
  broadcastAll('overlay:profilesUpdated');
  return store;
});

ipcMain.handle('overlay:broadcastThemeUpdated', () => {
  broadcastAll('overlay:themeUpdated');
  return true;
});

ipcMain.handle('overlay:setAudioMuted', (_evt, muted: boolean) => {
  globalAudioMuted = Boolean(muted);
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.setAudioMuted(globalAudioMuted);
    } catch {
      // ignore
    }
  }
  for (const [pid, win] of panelWindows.entries()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.setAudioMuted(String(pid).startsWith('plugin:') ? false : globalAudioMuted);
      } catch {
        // ignore
      }
    }
  }
  broadcastAll('overlay:audioMutedChanged', globalAudioMuted);
  return globalAudioMuted;
});

ipcMain.handle('overlay:restartApp', () => {
  app.relaunch();
  app.exit(0);
});

ipcMain.handle('overlay:installUpdate', async (_evt, filePath: string) => {
  try {
    const allowedDir = path.resolve(os.tmpdir(), 'fudging-slacker-hud-update');
    const result = executeInstallUpdateWithGuard(filePath, {
      proc: process,
      platform: process.platform,
      allowedDir,
      spawnInstaller: (resolved, args) => {
        const child = spawn(resolved, args, {
          detached: true,
          stdio: 'ignore',
        });
        child.unref();
      },
      onWindowsSpawned: () => {
        setTimeout(() => {
          const handle = serverHandle;
          serverHandle = null;
          if (handle) {
            void handle.close().finally(() => app.exit(0));
            setTimeout(() => app.exit(0), 300);
          } else {
            app.exit(0);
          }
        }, 200);
      },
      onLinuxAppImage: (resolved) => {
        fs.chmodSync(resolved, 0o755);
        shell.showItemInFolder(resolved);
      },
    });
    if (result.blockedByStore || result.ok || result.error !== 'Automatic install not supported on this platform') {
      return { ok: result.ok, error: result.error };
    }

    await shell.openPath(path.resolve(filePath));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to launch installer' };
  }
});

ipcMain.handle('overlay:setClickThrough', (_evt, locked: boolean) => {
  setClickThrough(locked);
  return locked;
});

const preExpandY = new WeakMap<BrowserWindow, number>();

ipcMain.on('overlay:moveSelfBy', (evt, dx: number, dy: number) => {
  if (positionsLocked) return;
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win || win.isDestroyed() || win === mainWindow) return;
  const b = win.getBounds();
  win.setBounds({ x: Math.round(b.x + dx), y: Math.round(b.y + dy), width: b.width, height: b.height });
});

ipcMain.handle('overlay:resizeSelf', (evt, width: number | null, height: number) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win || win.isDestroyed()) return;
  const current = win.getBounds();
  const nextW = width ?? current.width;
  const nextH = Math.max(68, Math.min(920, Math.round(height)));
  const work = screen.getDisplayMatching(current).workArea;
  let nextY = current.y;

  if (nextH > current.height) {
    // Remember original y before shifting upward to fit an expanded settings drawer
    if (!preExpandY.has(win)) preExpandY.set(win, current.y);
    const maxBottom = work.y + work.height;
    if (nextY + nextH > maxBottom) {
      nextY = Math.max(work.y, maxBottom - nextH);
    }
  } else if (nextH < current.height && preExpandY.has(win)) {
    // Restore original bottom-docked y when collapsing settings drawer
    nextY = preExpandY.get(win)!;
    preExpandY.delete(win);
  }

  if (nextW !== current.width || nextH !== current.height || nextY !== current.y) {
    // Always pass animate=false on Windows to prevent Win32 DWM white titlebar flash
    // Do not overwrite user-resized bounds in window-bounds.json during temporary drawer auto-resize
    autoResizingWindows.add(win);
    win.setBounds({ x: current.x, y: nextY, width: nextW, height: nextH }, false);
    setTimeout(() => autoResizingWindows.delete(win), 50);
  }
});

ipcMain.handle('overlay:getSelfBounds', (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win || win.isDestroyed()) return null;
  return win.getBounds();
});

ipcMain.handle(
  'overlay:setSelfBounds',
  (evt, bounds: { x: number; y: number; width: number; height: number }, options?: { snap?: boolean }) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win || win.isDestroyed() || positionsLocked) return;
    let next = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(120, Math.min(2200, Math.round(bounds.width))),
      height: Math.max(44, Math.min(1200, Math.round(bounds.height))),
    };
    if (options?.snap) {
      const display = screen.getDisplayMatching(next);
      const siblings: Array<{ x: number; y: number; width: number; height: number }> = [];
      const candidateWindows: BrowserWindow[] = [
        ...(mainWindow ? [mainWindow] : []),
        ...Array.from(panelWindows.values()),
      ];
      for (const other of candidateWindows) {
        if (other === win || other.isDestroyed() || !other.isVisible()) continue;
        const ob = other.getBounds();
        if (screen.getDisplayMatching(ob).id === display.id) {
          siblings.push(ob);
        }
      }
      next = snapBoundsToEdges(next, display.workArea, siblings, 10);
    }
    win.setBounds(next, false);
    for (const [id, w] of panelWindows.entries()) {
      if (w === win) {
        saveWindowBounds(id, win);
        break;
      }
    }
    if (win === mainWindow) {
      saveWindowBounds('main', win);
    }
  }
);



const MAX_PLUGIN_ZIP_BYTES = 10 * 1024 * 1024;

ipcMain.handle('overlay:selectPluginZip', async (evt) => {
  const parentWin = BrowserWindow.fromWebContents(evt.sender) ?? undefined;
  const dialogOpts: Electron.OpenDialogOptions = {
    title: 'Select Plugin Package (.zip)',
    properties: ['openFile'],
    filters: [{ name: 'Plugin Packages', extensions: ['zip'] }],
  };
  const result = parentWin
    ? await dialog.showOpenDialog(parentWin, dialogOpts)
    : await dialog.showOpenDialog(dialogOpts);
  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true };
  }
  const selectedPath = result.filePaths[0];
  if (path.extname(selectedPath).toLowerCase() !== '.zip') {
    return { canceled: false, error: 'Only .zip plugin packages are supported.' };
  }
  let fd: number | null = null;
  try {
    const lstat = fs.lstatSync(selectedPath);
    if (lstat.isSymbolicLink() || !lstat.isFile()) {
      return { canceled: false, error: 'Selected item is not a regular file.' };
    }
    if (lstat.size <= 0) {
      return { canceled: false, error: 'Selected ZIP file is empty.' };
    }
    if (lstat.size > MAX_PLUGIN_ZIP_BYTES) {
      return {
        canceled: false,
        error: `Selected ZIP file exceeds the ${MAX_PLUGIN_ZIP_BYTES} byte limit.`,
      };
    }
    fd = fs.openSync(selectedPath, 'r');
    const fstat = fs.fstatSync(fd);
    if (!fstat.isFile()) {
      return { canceled: false, error: 'Selected item is not a regular file.' };
    }
    if (
      process.platform !== 'win32' &&
      lstat.ino !== 0 &&
      (fstat.ino !== lstat.ino || fstat.dev !== lstat.dev)
    ) {
      return { canceled: false, error: 'Selected file inode changed before reading.' };
    }
    if (fstat.size !== lstat.size || Math.abs(fstat.mtimeMs - lstat.mtimeMs) > 1) {
      return {
        canceled: false,
        error: `Selected file changed before reading (size ${lstat.size} -> ${fstat.size}).`,
      };
    }
    if (fstat.size <= 0) {
      return { canceled: false, error: 'Selected ZIP file is empty.' };
    }
    if (fstat.size > MAX_PLUGIN_ZIP_BYTES) {
      return {
        canceled: false,
        error: `Selected ZIP file exceeds the ${MAX_PLUGIN_ZIP_BYTES} byte limit.`,
      };
    }
    const maxRead = Math.min(fstat.size, MAX_PLUGIN_ZIP_BYTES) + 1;
    const scratch = Buffer.allocUnsafe(maxRead);
    let totalRead = 0;
    while (totalRead < maxRead) {
      const bytesRead = fs.readSync(fd, scratch, totalRead, maxRead - totalRead, totalRead);
      if (bytesRead <= 0) break;
      totalRead += bytesRead;
    }
    if (totalRead === 0) {
      return { canceled: false, error: 'Selected ZIP file is empty.' };
    }
    if (totalRead > MAX_PLUGIN_ZIP_BYTES) {
      return {
        canceled: false,
        error: `Selected ZIP file exceeds the ${MAX_PLUGIN_ZIP_BYTES} byte limit.`,
      };
    }
    const fstatAfter = fs.fstatSync(fd);
    const lstatAfter = fs.lstatSync(selectedPath);
    if (
      fstatAfter.size !== totalRead ||
      Math.abs(fstatAfter.mtimeMs - fstat.mtimeMs) > 1 ||
      lstatAfter.isSymbolicLink() ||
      !lstatAfter.isFile() ||
      lstatAfter.size !== totalRead
    ) {
      return {
        canceled: false,
        error: `Selected file was modified while reading (expected ${fstat.size} bytes, read ${totalRead} bytes).`,
      };
    }
    const buf = scratch.subarray(0, totalRead);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    return {
      canceled: false,
      fileName: path.basename(selectedPath),
      sizeBytes: buf.length,
      sha256,
      zipBase64: buf.toString('base64'),
    };
  } catch (err) {
    return {
      canceled: false,
      error: `Unable to read the selected ZIP file: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
  }
});

ipcMain.handle(
  'overlay:savePluginDiagnosticsJson',
  async (evt, suggestedFileName: string, jsonText: string) => {
    if (typeof jsonText !== 'string' || !jsonText.trim()) {
      return { canceled: false, saved: false, error: 'Diagnostics JSON payload is empty.' };
    }
    if (Buffer.byteLength(jsonText, 'utf8') > MAX_DIAGNOSTICS_JSON_BYTES) {
      return {
        canceled: false,
        saved: false,
        error: `Diagnostics report exceeds the ${MAX_DIAGNOSTICS_JSON_BYTES} byte limit.`,
      };
    }
    try {
      JSON.parse(jsonText);
    } catch {
      return { canceled: false, saved: false, error: 'Diagnostics payload is not valid JSON.' };
    }

    const safeDefaultName = sanitizeDiagnosticsFileName(suggestedFileName);
    const parentWin = BrowserWindow.fromWebContents(evt.sender);
    if (!parentWin || parentWin.isDestroyed()) {
      return { canceled: false, saved: false, error: 'Host window unavailable.' };
    }
    const dialogOpts: Electron.SaveDialogOptions = {
      title: 'Export Plugin Diagnostics (.json)',
      defaultPath: safeDefaultName,
      filters: [{ name: 'JSON Support Report', extensions: ['json'] }],
    };
    const result = await dialog.showSaveDialog(parentWin, dialogOpts);
    if (result.canceled || !result.filePath) {
      return { canceled: true, saved: false };
    }
    const saveRes = saveDiagnosticsJsonAtomically(result.filePath, jsonText, {
      confirmOverwrite: true,
    });
    return {
      canceled: false,
      ...saveRes,
    };
  }
);

ipcMain.handle('overlay:getWsTicket', () => {
  return serverHandle?.security?.issueWsTicket('host') ?? null;
});

ipcMain.handle(
  'overlay:apiRequest',
  async (_evt, method: string, apiPath: string, body?: unknown) => {
    const cleanPath = String(apiPath || '');
    if (!cleanPath.startsWith('/api/')) {
      return { ok: false, status: 400, data: { error: 'Only /api/ paths are permitted' } };
    }
    const cleanMethod = String(method || 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    if (serverHandle?.security?.hostToken) {
      headers['X-FS-Host-Token'] = serverHandle.security.hostToken;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(`http://127.0.0.1:${activePort}${cleanPath}`, {
      method: cleanMethod,
      headers,
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { ok: res.ok, status: res.status, data };
  }
);

const beaconShortcutManager = new BeaconShortcutManager({
  register: (acc, cb) => globalShortcut.register(acc, cb),
  unregister: (acc) => globalShortcut.unregister(acc),
});

ipcMain.handle('overlay:registerBeaconShortcuts', (evt, entries: BeaconShortcutEntry[]) => {
  const senderWc = evt.sender;
  const results = beaconShortcutManager.sync(Array.isArray(entries) ? entries : [], (commandId) => {
    const voiceWin = panelWindows.get('voice');
    if (voiceWin && !voiceWin.isDestroyed()) {
      voiceWin.webContents.send('overlay:beaconShortcutTriggered', commandId);
      return;
    }
    if (!senderWc.isDestroyed()) {
      senderWc.send('overlay:beaconShortcutTriggered', commandId);
    }
  });
  return { results };
});

ipcMain.handle('overlay:unregisterBeaconShortcuts', () => {
  beaconShortcutManager.unregisterAll();
  return true;
});

ipcMain.handle('overlay:sendZwiftChat', async (evt, text: string, openChatKey = 'm') => {
  const msg = String(text || '').trim();
  if (!msg) return { ok: false, error: 'Empty message' };
  const senderWin = BrowserWindow.fromWebContents(evt.sender);
  try {
    clipboard.writeText(msg);
    if (process.platform === 'win32') {
      
      const keyChar = /^[a-z0-9]$/i.test(openChatKey) ? openChatKey.toUpperCase() : 'M';
      const b64Msg = Buffer.from(msg, 'utf8').toString('base64');
      const psScriptPath = path.join(os.tmpdir(), 'fs-zwift-chat-macro.ps1');
      const srcTemplate = path.join(ROOT_DIR, 'desktop', 'scripts', 'zwift-chat.ps1');
      if (fs.existsSync(srcTemplate)) {
        fs.copyFileSync(srcTemplate, psScriptPath);
      } else {
        const inlinePs = [
          'param([string]$OpenKey = "M", [string]$B64Msg = "")',
          'Add-Type @"',
          'using System; using System.Runtime.InteropServices; using System.Threading;',
          'public class ZwiftDirectSender {',
          '  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }',
          '  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public MOUSEINPUT mi; }',
          '  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }',
          '  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }',
          '  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);',
          '  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);',
          '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
          '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);',
          '  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();',
          '  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);',
          '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
          '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
          '  public static void FocusHwnd(IntPtr hWnd) { TapKey(0x12, 20); uint pid; uint fgT = GetWindowThreadProcessId(GetForegroundWindow(), out pid); uint curT = GetCurrentThreadId(); if (fgT != 0 && fgT != curT) AttachThreadInput(curT, fgT, true); ShowWindow(hWnd, 9); SetForegroundWindow(hWnd); if (fgT != 0 && fgT != curT) AttachThreadInput(curT, fgT, false); }',
          '  public static void TapKey(ushort vk, int ms) { ushort sc = (ushort)MapVirtualKey(vk, 0); INPUT[] a = new INPUT[1]; a[0].type = 1; a[0].U.ki.wVk = vk; a[0].U.ki.wScan = sc; a[0].U.ki.dwFlags = 0; SendInput(1, a, Marshal.SizeOf(typeof(INPUT))); Thread.Sleep(ms); a[0].U.ki.dwFlags = 2; SendInput(1, a, Marshal.SizeOf(typeof(INPUT))); }',
          '  public static void QuickInput(string s) { foreach (char c in s) { INPUT[] p = new INPUT[2]; p[0].type = 1; p[0].U.ki.wScan = (ushort)c; p[0].U.ki.dwFlags = 4; p[1].type = 1; p[1].U.ki.wScan = (ushort)c; p[1].U.ki.dwFlags = 6; SendInput(2, p, Marshal.SizeOf(typeof(INPUT))); Thread.Sleep(5); } }',
          '}',
          '"@',
          '$zw = Get-Process -Name "ZwiftApp" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1',
          'if (-not $zw) { Write-Output "ERR:ZwiftApp window not found"; exit 0 }',
          '$vkOpen = [int][char]($OpenKey.ToUpper()[0])',
          '$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($B64Msg))',
          '[ZwiftDirectSender]::FocusHwnd($zw.MainWindowHandle); Start-Sleep -Milliseconds 180',
          '[ZwiftDirectSender]::TapKey($vkOpen, 110); Start-Sleep -Milliseconds 500',
          '[ZwiftDirectSender]::QuickInput($txt); Start-Sleep -Milliseconds 420',
          '[ZwiftDirectSender]::TapKey(0x0D, 140); Start-Sleep -Milliseconds 120; Write-Output "OK"'
        ].join('\r\n');
        fs.writeFileSync(psScriptPath, inlinePs, 'utf8');
      }
      const result = await new Promise<string>((resolve) => {
        let out = '';
        let errOut = '';
        const child = spawn(
          'powershell.exe',
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScriptPath, '-OpenKey', keyChar, '-B64Msg', b64Msg],
          { windowsHide: true }
        );
        child.stdout?.on('data', (d) => { out += String(d); });
        child.stderr?.on('data', (d) => { errOut += String(d); });
        child.on('close', () => resolve((out || errOut).trim()));
        child.on('error', (e) => resolve(`ERR:${e.message}`));
      });
      if (senderWin && !senderWin.isDestroyed()) { senderWin.setAlwaysOnTop(true, 'screen-saver'); senderWin.moveTop(); senderWin.showInactive(); }
      if (!result.startsWith('OK')) return { ok: false, error: result.replace(/^ERR:/, '') || 'Macro failed' };
      return { ok: true };
    }
    return { ok: true, copiedOnly: true };
  } catch (err) {
    if (senderWin && !senderWin.isDestroyed()) {
      
      senderWin.setAlwaysOnTop(true, 'screen-saver');
    }
    return { ok: false, error: err instanceof Error ? err.message : 'Send failed' };
  }
});

ipcMain.on('overlay:minimize', (evt) => {
  BrowserWindow.fromWebContents(evt.sender)?.minimize();
});

ipcMain.on('overlay:close', (evt) => {
  BrowserWindow.fromWebContents(evt.sender)?.close();
});

app
  .whenReady()
  .then(async () => {
    cleanupOldSetupFiles();
    ensureWindowsDesktopShortcut();
    if (process.platform === 'linux') {
      await new Promise((r) => setTimeout(r, 150));
    }
    const isVoiceMod = process.argv.some((a) => a === '--mod=voice' || a === '--voice-mod');
    let port = 1080;
    try { const probe = await fetch('http://127.0.0'); if (!probe.ok) port = await startEmbeddedApi(); } catch { port = await startEmbeddedApi(); } if (isVoiceMod) { await createStandaloneVoiceModWindow(port); return; }
    await createOverlayWindow(port);

    globalShortcut.register('CommandOrControl+Shift+L', () => {
      setClickThrough(!clickThroughLocked);
    });
  })
  .catch((err) => {
    console.error('[Electron] Startup error:', err);
  });

app.on('will-quit', async (event) => {
  globalShortcut.unregisterAll();
  if (serverHandle) {
    event.preventDefault();
    const handle = serverHandle;
    serverHandle = null;
    await handle.close();
    app.exit(0);
  }
});

app.on('window-all-closed', () => {
  app.quit();
});








import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, globalShortcut, ipcMain } from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

interface SavedBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

type PanelId = 'livedata' | 'vs' | 'route' | 'nearby';

const PANEL_DEFAULTS: Record<PanelId, { title: string; width: number; height: number; minW: number; minH: number }> = {
  livedata: { title: 'FS Slacker HUD - Live Data', width: 740, height: 145, minW: 260, minH: 85 },
  vs: { title: 'FS Slacker HUD - VS Matchup', width: 560, height: 112, minW: 360, minH: 90 },
  route: { title: 'FS Slacker HUD - Elevation & Sprints', width: 1120, height: 118, minW: 460, minH: 86 },
  nearby: { title: 'FS Slacker HUD - Nearby Riders', width: 310, height: 390, minW: 250, minH: 220 },
};

function getAppPaths() {
  if (app.isPackaged) {
    return {
      clientDist: path.join(process.resourcesPath, 'client', 'dist'),
      serverEntry: path.join(process.resourcesPath, 'server', 'dist', 'index.js'),
    };
  }
  return {
    clientDist: path.join(ROOT_DIR, 'client', 'dist'),
    serverEntry: path.join(ROOT_DIR, 'server', 'dist', 'index.js'),
  };
}

function getBoundsFile(): string {
  return path.join(app.getPath('userData'), 'window-bounds.json');
}

function loadAllBounds(): Record<string, SavedBounds> {
  try {
    const file = getBoundsFile();
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, SavedBounds>;
    }
  } catch {
    // ignore
  }
  return {};
}

function saveWindowBounds(id: string, win: BrowserWindow) {
  try {
    const all = loadAllBounds();
    all[id] = win.getBounds();
    const dir = path.dirname(getBoundsFile());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getBoundsFile(), JSON.stringify(all, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

let mainWindow: BrowserWindow | null = null;
const panelWindows = new Map<PanelId, BrowserWindow>();
let activePort = 1080;
let serverHandle: { port: number; close: () => Promise<void> } | null = null;
let clickThroughLocked = false;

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
  const { clientDist, serverEntry } = getAppPaths();
  const mod = (await import(pathToFileURL(serverEntry).href)) as {
    startApiServer: (opts: { port?: number; staticClientDir?: string }) => Promise<{
      port: number;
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

async function createOverlayWindow(port: number) {
  activePort = port;
  const saved = loadAllBounds().main;

  mainWindow = new BrowserWindow({
    title: 'FS Slacker HUD',
    width: saved?.width ?? 960,
    height: saved?.height ?? 850,
    ...(saved?.x !== undefined && saved?.y !== undefined ? { x: saved.x, y: saved.y } : { center: true }),
    minWidth: 520,
    minHeight: 82,
    show: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    hasShadow: true,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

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

async function openOrTogglePanelWindow(panelId: PanelId, openSettings = false): Promise<boolean> {
  const existing = panelWindows.get(panelId);
  if (existing && !existing.isDestroyed()) {
    if (openSettings && (panelId === 'livedata' || panelId === 'route')) {
      await existing.loadURL(`${getBaseUrl()}/?panel=${panelId}&settings=1`);
      existing.setSize(panelId === 'route' ? 860 : 760, 560, true);
      existing.show();
      existing.focus();
      return true;
    }
    existing.close();
    return false;
  }

  const def = PANEL_DEFAULTS[panelId];
  const saved = loadAllBounds()[panelId];

  const win = new BrowserWindow({
    title: def.title,
    width: openSettings ? (panelId === 'route' ? 860 : 760) : (saved?.width ?? def.width),
    height: openSettings ? 560 : (saved?.height ?? def.height),
    ...(saved?.x !== undefined && saved?.y !== undefined ? { x: saved.x, y: saved.y } : {}),
    minWidth: def.minW,
    minHeight: def.minH,
    show: true,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    hasShadow: true,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  try {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // ignore
  }

  panelWindows.set(panelId, win);

  win.on('moved', () => saveWindowBounds(panelId, win));
  win.on('resized', () => saveWindowBounds(panelId, win));

  const query = openSettings ? `?panel=${panelId}&settings=1` : `?panel=${panelId}`;
  await win.loadURL(`${getBaseUrl()}/${query}`);
  win.show();
  if (clickThroughLocked) {
    win.setIgnoreMouseEvents(true, { forward: true });
  }

  win.on('closed', () => {
    panelWindows.delete(panelId);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('overlay:panelClosed', panelId);
    }
  });

  return true;
}

ipcMain.handle('overlay:setAlwaysOnTop', (evt, enabled: boolean) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win) return false;
  win.setAlwaysOnTop(enabled, enabled ? 'screen-saver' : 'normal');
  return enabled;
});

ipcMain.handle('overlay:setOpacity', (evt, opacity: number) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win) return;
  win.setOpacity(Math.max(0.35, Math.min(1, opacity)));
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
  if (mainWindow && !mainWindow.isDestroyed()) {
    const saved = loadAllBounds().main;
    if (hidden) {
      mainWindow.setSize(saved?.width ?? 960, 88, true);
    } else {
      mainWindow.setSize(saved?.width ?? 960, Math.max(400, saved?.height ?? 850), true);
    }
  }
  for (const win of panelWindows.values()) {
    if (win.isDestroyed()) continue;
    if (hidden) win.hide();
    else win.showInactive();
  }
});

ipcMain.handle('overlay:togglePanel', async (_evt, panel: string, openSettings?: boolean) => {
  if (panel === 'livedata' || panel === 'vs' || panel === 'route' || panel === 'nearby') {
    return openOrTogglePanelWindow(panel, Boolean(openSettings));
  }
  return false;
});

ipcMain.handle('overlay:setClickThrough', (_evt, locked: boolean) => {
  setClickThrough(locked);
  return locked;
});

ipcMain.handle('overlay:resizeSelf', (evt, width: number | null, height: number) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win || win.isDestroyed()) return;
  const current = win.getBounds();
  const nextW = width ?? current.width;
  const nextH = Math.max(85, Math.min(900, Math.round(height)));
  win.setSize(nextW, nextH, true);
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
    const port = await startEmbeddedApi();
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

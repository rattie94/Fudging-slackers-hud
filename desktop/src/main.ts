import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, globalShortcut, ipcMain } from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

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

let mainWindow: BrowserWindow | null = null;
let liveDataWindow: BrowserWindow | null = null;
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
  for (const win of [mainWindow, liveDataWindow]) {
    if (!win || win.isDestroyed()) continue;
    win.setIgnoreMouseEvents(locked, { forward: true });
    win.webContents.send('overlay:clickThroughChanged', locked);
  }
}

function getBaseUrl(): string {
  return process.env.ELECTRON_DEV_URL || `http://localhost:${activePort}`;
}

async function createOverlayWindow(port: number) {
  activePort = port;
  mainWindow = new BrowserWindow({
    title: 'FS Slacker HUD',
    width: 960,
    height: 850,
    minWidth: 520,
    minHeight: 82,
    center: true,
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
    console.log('[Electron] Window ready-to-show');
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error('[Electron] did-fail-load:', code, desc);
  });

  mainWindow.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    if (devices.length > 0) {
      callback(devices[0].deviceId);
    }
  });

  const targetUrl = getBaseUrl();
  console.log('[Electron] Loading URL:', targetUrl);
  await mainWindow.loadURL(targetUrl);
  mainWindow.show();
  mainWindow.focus();
  console.log('[Electron] Window visible:', mainWindow.isVisible(), 'bounds:', mainWindow.getBounds());

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (liveDataWindow && !liveDataWindow.isDestroyed()) {
      liveDataWindow.close();
    }
  });
}

async function openOrToggleLiveDataWindow(openSettings = false): Promise<boolean> {
  if (liveDataWindow && !liveDataWindow.isDestroyed()) {
    if (openSettings) {
      await liveDataWindow.loadURL(`${getBaseUrl()}/?panel=livedata&settings=1`);
      liveDataWindow.setSize(760, 520, true);
      liveDataWindow.show();
      liveDataWindow.focus();
      return true;
    }
    liveDataWindow.close();
    return false;
  }

  liveDataWindow = new BrowserWindow({
    title: 'FS Slacker HUD - Live Data',
    width: 760,
    height: openSettings ? 520 : 165,
    minWidth: 260,
    minHeight: 110,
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

  liveDataWindow.setAlwaysOnTop(true, 'screen-saver');
  try {
    liveDataWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // ignore
  }

  const query = openSettings ? '?panel=livedata&settings=1' : '?panel=livedata';
  await liveDataWindow.loadURL(`${getBaseUrl()}/${query}`);
  liveDataWindow.show();

  liveDataWindow.on('closed', () => {
    liveDataWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('overlay:panelClosed', 'livedata');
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
    if (hidden) {
      mainWindow.setSize(960, 88, true);
    } else {
      mainWindow.setSize(960, 850, true);
    }
  }
  if (liveDataWindow && !liveDataWindow.isDestroyed()) {
    if (hidden) liveDataWindow.hide();
    else liveDataWindow.showInactive();
  }
});

ipcMain.handle('overlay:togglePanel', async (_evt, panel: string, openSettings?: boolean) => {
  if (panel === 'livedata') {
    return openOrToggleLiveDataWindow(Boolean(openSettings));
  }
  return false;
});

ipcMain.handle('overlay:setClickThrough', (_evt, locked: boolean) => {
  setClickThrough(locked);
  return locked;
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

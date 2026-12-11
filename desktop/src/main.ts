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
    // If port 1080 is already running externally, fall back to ephemeral port
    serverHandle = await mod.startApiServer({
      port: 0,
      staticClientDir: clientDist,
    });
    return serverHandle.port;
  }
}

function setClickThrough(locked: boolean) {
  clickThroughLocked = locked;
  if (!mainWindow) return;
  mainWindow.setIgnoreMouseEvents(locked, { forward: true });
  mainWindow.webContents.send('overlay:clickThroughChanged', locked);
}

async function createOverlayWindow(port: number) {
  mainWindow = new BrowserWindow({
    title: 'Zwift Chase HUD',
    width: 960,
    height: 820,
    minWidth: 480,
    minHeight: 340,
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

  // Enable Web Bluetooth device picker seamlessly in Electron
  mainWindow.webContents.on('select-bluetooth-device', (event, devices, callback) => {
    event.preventDefault();
    if (devices.length > 0) {
      callback(devices[0].deviceId);
    }
  });

  const devUrl = process.env.ELECTRON_DEV_URL;
  const targetUrl = devUrl || `http://localhost:${port}`;
  console.log('[Electron] Loading URL:', targetUrl);
  await mainWindow.loadURL(targetUrl);
  mainWindow.show();
  mainWindow.focus();
  console.log('[Electron] Window visible:', mainWindow.isVisible(), 'bounds:', mainWindow.getBounds());

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

ipcMain.handle('overlay:setAlwaysOnTop', (_evt, enabled: boolean) => {
  if (!mainWindow) return false;
  mainWindow.setAlwaysOnTop(enabled, enabled ? 'screen-saver' : 'normal');
  return enabled;
});

ipcMain.handle('overlay:setOpacity', (_evt, opacity: number) => {
  if (!mainWindow) return;
  mainWindow.setOpacity(Math.max(0.35, Math.min(1, opacity)));
});

ipcMain.handle('overlay:setCompact', (_evt, compact: boolean) => {
  if (!mainWindow) return;
  if (compact) {
    mainWindow.setSize(490, 360, true);
  } else {
    mainWindow.setSize(1120, 760, true);
  }
});

ipcMain.handle('overlay:setClickThrough', (_evt, locked: boolean) => {
  setClickThrough(locked);
  return locked;
});

ipcMain.on('overlay:close', () => {
  mainWindow?.close();
});

app
  .whenReady()
  .then(async () => {
    const port = await startEmbeddedApi();
    await createOverlayWindow(port);

    // Global Windows hotkey to toggle click-through lock even while Zwift has focus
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

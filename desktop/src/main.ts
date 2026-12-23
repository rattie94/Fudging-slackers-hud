import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, screen, shell } from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-transparent-visuals');
  // Prefer X11 / XWayland by default so transparent always-on-top & click-through overlays work cleanly
  if (!process.env.ELECTRON_OZONE_PLATFORM_HINT) {
    app.commandLine.appendSwitch('ozone-platform-hint', 'x11');
  }
}

interface SavedBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

type PanelId =
  | 'settings'
  | 'chasecards'
  | 'chasehud'
  | 'livedata'
  | 'powerzones'
  | 'packradar'
  | 'routecard'
  | 'vs'
  | 'route'
  | 'nearby'
  | 'groups'
  | 'map'
  | 'chat'
  | 'ttt'
  | 'voice' | 'gears' | 'bikeadvisor' | 'workout' | 'zrl' | 'ladder' | 'tt';

const ALL_PANEL_IDS: PanelId[] = [
  'settings',
  'livedata',
  'powerzones',
  'packradar',
  'nearby',
  'routecard',
  'route',
  'groups',
  'map',
  'chat',
  'ttt',
  'voice',
  'gears',
  'bikeadvisor',
  'workout',
  'zrl',
  'ladder',
  'tt',
  'chasecards',
  'chasehud',
  'vs',
];

const HUD_PANEL_IDS: PanelId[] = ALL_PANEL_IDS.filter((p) => p !== 'settings');

interface HudProfile {
  id: string;
  name: string;
  openPanels: PanelId[];
  bounds: Record<string, SavedBounds>;
  updatedAt: number;
}

interface ProfileStore {
  activeProfileId: string;
  lockPositions: boolean;
  profiles: HudProfile[];
}

const PANEL_DEFAULTS: Record<
  PanelId,
  { title: string; width: number; height: number; minW: number; minH: number; transparent?: boolean }
> = {
  settings: {
    title: 'Fudging Slacker Hud - Settings',
    width: 560,
    height: 740,
    minW: 480,
    minH: 560,
    transparent: false,
  },
  chasecards: { title: 'Fudging Slacker Hud - Chase Gap & Timer', width: 780, height: 214, minW: 480, minH: 150 },
  chasehud: { title: 'Fudging Slacker Hud - Chase Control', width: 820, height: 420, minW: 540, minH: 220 },
  livedata: { title: 'Fudging Slacker Hud - Live Data', width: 760, height: 118, minW: 260, minH: 78 },
  powerzones: { title: 'Fudging Slacker Hud - Power Zones', width: 460, height: 195, minW: 290, minH: 115 },
  packradar: { title: 'Fudging Slacker Hud - Peloton Strip', width: 790, height: 128, minW: 420, minH: 94 },
  routecard: { title: 'Fudging Slacker Hud - Overview', width: 250, height: 460, minW: 210, minH: 260 },
  vs: { title: 'Fudging Slacker Hud - VS Matchup', width: 560, height: 112, minW: 360, minH: 90 },
  route: { title: 'Fudging Slacker Hud - Elevation Profile', width: 1200, height: 185, minW: 460, minH: 100 },
  nearby: { title: 'Fudging Slacker Hud - Zwifters Nearby', width: 300, height: 450, minW: 240, minH: 220 },
  groups: { title: 'Fudging Slacker Hud - Groups', width: 330, height: 290, minW: 250, minH: 180 },
  map: { title: 'Fudging Slacker Hud - Live Pack Map', width: 280, height: 260, minW: 200, minH: 190 },
  chat: { title: 'Fudging Slacker Hud - Live Chat', width: 330, height: 240, minW: 230, minH: 150 },
  ttt: { title: 'Fudging Slacker Hud - TTT & Squad', width: 340, height: 320, minW: 280, minH: 220 },
  voice: { title: 'Fudging Slacker Beacon Chat', width: 560, height: 500, minW: 360, minH: 300 },
  bikeadvisor: { title: 'Bike & Wheel Advisor', width: 680, height: 455, minW: 420, minH: 320 },
  workout: { title: 'Workout Interval & Power Announcer', width: 420, height: 540, minW: 320, minH: 360 },
  zrl: { title: 'Fudging Slacker Hud - ZRL Live Points', width: 640, height: 380, minW: 380, minH: 240 },
  ladder: { title: 'Fudging Slacker Hud - Club Ladder', width: 640, height: 380, minW: 380, minH: 240 },
  tt: { title: 'Fudging Slacker Hud - Time Trial', width: 580, height: 220, minW: 360, minH: 150 },
  gears: { title: 'Fudging Slacker Hud - Gear Overview', width: 410, height: 155, minW: 120, minH: 44 },
};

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
      return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, SavedBounds>;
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

function saveWindowBounds(id: string, win: BrowserWindow) {
  try {
    const all = loadAllBounds();
    all[id] = win.getBounds();
    saveAllBounds(all);
    syncActiveProfileSnapshot();
  } catch {
    // ignore
  }
}

function getDefaultProfileStore(): ProfileStore {
  const now = Date.now();
  return {
    activeProfileId: 'default',
    lockPositions: false,
    profiles: [
      {
        id: 'default',
        name: 'Default FS',
        openPanels: ['livedata', 'nearby', 'route'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'crit-sprint',
        name: 'Crit / Sprint Race',
        openPanels: ['livedata', 'packradar', 'nearby', 'route', 'groups'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'chase-race',
        name: 'Chase Race',
        openPanels: ['chasecards', 'chasehud', 'livedata', 'nearby', 'route'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'ttt-captain',
        name: 'TTT Captain',
        openPanels: ['ttt', 'livedata', 'packradar', 'route', 'nearby'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'climber',
        name: 'Climber',
        openPanels: ['livedata', 'route', 'routecard', 'groups'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'minimal-streamer',
        name: 'Minimalist Streamer',
        openPanels: ['livedata', 'route'],
        bounds: {},
        updatedAt: now,
      },
    ],
  };
}

let profileStoreCache: ProfileStore | null = null;

function loadProfileStore(): ProfileStore {
  if (profileStoreCache) return profileStoreCache;
  try {
    const file = getProfilesFile();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as ProfileStore;
      if (parsed && Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        profileStoreCache = parsed;
        return parsed;
      }
    }
  } catch {
    // ignore
  }
  profileStoreCache = getDefaultProfileStore();
  saveProfileStore(profileStoreCache);
  return profileStoreCache;
}

function saveProfileStore(store: ProfileStore) {
  profileStoreCache = store;
  try {
    const dir = path.dirname(getProfilesFile());
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getProfilesFile(), JSON.stringify(store, null, 2), 'utf8');
  } catch {
    // ignore
  }
}

function syncActiveProfileSnapshot() {
  const store = loadProfileStore();
  const active = store.profiles.find((p) => p.id === store.activeProfileId);
  if (!active) return;
  const openHud = Array.from(panelWindows.keys()).filter((k) => k !== 'settings');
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
const panelWindows = new Map<PanelId, BrowserWindow>();
let activePort = 1080;
let serverHandle: { port: number; close: () => Promise<void> } | null = null;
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
  if (process.platform !== 'win32' || !app.isPackaged) return;
  try {
    const desktopDir = app.getPath('desktop');
    if (!desktopDir || !fs.existsSync(desktopDir)) return;
    const shortcutPath = path.join(desktopDir, 'Fudging Slacker Hud.lnk');
    const markerFile = path.join(app.getPath('userData'), 'installed-shortcut-version.txt');
    const currentVer = app.getVersion();
    const isUpdatedLaunch = process.argv.includes('--updated');
    const lastVer = fs.existsSync(markerFile) ? fs.readFileSync(markerFile, 'utf8').trim() : '';

    if (isUpdatedLaunch || lastVer !== currentVer || !fs.existsSync(shortcutPath)) {
      const icoCandidate = path.join(process.resourcesPath, 'fs-app-icon.ico');
      const icon = fs.existsSync(icoCandidate) ? icoCandidate : process.execPath;
      shell.writeShortcutLink(shortcutPath, 'create', {
        target: process.execPath,
        cwd: path.dirname(process.execPath),
        description: 'Fudging Slacker Hud ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â Standalone Zwift Tactical & Chase Overlay',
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
  const { iconPath } = getAppPaths();

  mainWindow = new BrowserWindow({
    title: '',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    width: dockWidth,
    height: 76,
    ...(saved?.x !== undefined && saved?.y !== undefined ? { x: saved.x, y: saved.y } : { center: true }),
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
  panelId: PanelId,
  openSettings = false,
  overrideBounds?: SavedBounds
): Promise<boolean> {
  const existing = panelWindows.get(panelId);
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
    existing.show();
    existing.focus();
    return true;
  }

  const def = PANEL_DEFAULTS[panelId];
  const saved = overrideBounds ?? loadAllBounds()[panelId];
  const { iconPath } = getAppPaths();
  const isTransparent = def.transparent !== false;
  const lockThis = panelId !== 'settings' && positionsLocked;

  const win = new BrowserWindow({
    title: isTransparent ? '' : def.title,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    width: openSettings
      ? panelId === 'route'
        ? 860
        : panelId === 'chasehud'
          ? Math.max(saved?.width ?? def.width, 820)
          : 760
      : (saved?.width ?? def.width),
    height: openSettings
      ? panelId === 'chasehud'
        ? Math.max(saved?.height ?? def.height, 700)
        : 560
      : (saved?.height ?? def.height),
    ...(saved?.x !== undefined && saved?.y !== undefined
      ? { x: saved.x, y: saved.y }
      : panelId === 'settings'
        ? { center: true }
        : {}),
    minWidth: def.minW,
    minHeight: def.minH,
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
  win.webContents.setAudioMuted(globalAudioMuted);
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
      : openSettings
        ? `?panel=${panelId}&settings=1`
        : `?panel=${panelId}`;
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

async function openOrTogglePanelWindow(panelId: PanelId, openSettings = false): Promise<boolean> {
  const existing = panelWindows.get(panelId);
  if (existing && !existing.isDestroyed()) {
    if (openSettings && (panelId === 'livedata' || panelId === 'route' || panelId === 'chasehud')) {
      return openPanelWindow(panelId, true);
    }
    existing.close();
    return false;
  }
  return openPanelWindow(panelId, openSettings);
}

ipcMain.handle('overlay:setAlwaysOnTop', (evt, enabled: boolean) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win) return false;
  win.setAlwaysOnTop(enabled, enabled ? 'screen-saver' : 'normal');
  return enabled;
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
  if (ALL_PANEL_IDS.includes(panel as PanelId)) {
    return openOrTogglePanelWindow(panel as PanelId, Boolean(openSettings));
  }
  return false;
});

ipcMain.handle('overlay:openPanel', async (_evt, panel: string, openSettings?: boolean) => {
  if (ALL_PANEL_IDS.includes(panel as PanelId)) {
    return openPanelWindow(panel as PanelId, Boolean(openSettings));
  }
  return false;
});

ipcMain.handle('overlay:closePanel', (_evt, panel: string) => {
  const win = panelWindows.get(panel as PanelId);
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
  if (!ALL_PANEL_IDS.includes(panel as PanelId)) return false;
  const all = loadAllBounds();
  delete all[panel];
  saveAllBounds(all);
  const win = panelWindows.get(panel as PanelId);
  if (win && !win.isDestroyed()) {
    const def = PANEL_DEFAULTS[panel as PanelId];
    win.setSize(def.width, def.height, false);
    win.center();
  }
  return true;
});

ipcMain.handle('overlay:resetAllBounds', () => {
  saveAllBounds({});
  for (const [id, win] of panelWindows.entries()) {
    if (win.isDestroyed()) continue;
    const def = PANEL_DEFAULTS[id];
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
  const openHud = Array.from(panelWindows.keys()).filter((k) => k !== 'settings');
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
    if (!wanted.has(id) && !win.isDestroyed()) {
      win.close();
    }
  }
  for (const id of wanted) {
    await openPanelWindow(id, false, target.bounds[id]);
  }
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
  return store;
});

ipcMain.handle('overlay:importProfile', (_evt, rawJson: string) => {
  const store = loadProfileStore();
  const parsed = JSON.parse(rawJson) as Partial<HudProfile>;
  const openPanels = Array.isArray(parsed.openPanels)
    ? parsed.openPanels.filter((p): p is PanelId => HUD_PANEL_IDS.includes(p as PanelId))
    : (['livedata', 'nearby', 'route'] as PanelId[]);
  const imported: HudProfile = {
    id: `prof-${Date.now()}`,
    name: `${(parsed.name || 'Imported').trim()} [IMPORTED]`,
    openPanels,
    bounds: parsed.bounds && typeof parsed.bounds === 'object' ? parsed.bounds : {},
    updatedAt: Date.now(),
  };
  store.profiles.unshift(imported);
  saveProfileStore(store);
  return store;
});

ipcMain.handle('overlay:broadcastThemeUpdated', () => {
  broadcastAll('overlay:themeUpdated');
  return true;
});

ipcMain.handle('overlay:setAudioMuted', (_evt, muted: boolean) => {
  globalAudioMuted = Boolean(muted);
  const allWindows: BrowserWindow[] = [
    ...(mainWindow ? [mainWindow] : []),
    ...Array.from(panelWindows.values()),
  ];
  for (const win of allWindows) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.setAudioMuted(globalAudioMuted);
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
    if (!filePath || typeof filePath !== 'string') {
      return { ok: false, error: 'Missing installer file path' };
    }
    const allowedDir = path.resolve(os.tmpdir(), 'fudging-slacker-hud-update');
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith(allowedDir + path.sep) || !fs.existsSync(resolved)) {
      return { ok: false, error: 'Installer file not found in update folder' };
    }

    if (process.platform === 'win32') {
      // Launch the 1-click NSIS installer silently to overwrite in-place & auto-relaunch,
      // closing the embedded server & exiting immediately so Windows never hits a file lock.
      const child = spawn(resolved, ['/S', '--updated', '--force-run'], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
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
      return { ok: true };
    }

    if (process.platform === 'linux' && /\.AppImage$/i.test(resolved)) {
      fs.chmodSync(resolved, 0o755);
      shell.showItemInFolder(resolved);
      return { ok: true };
    }

    await shell.openPath(resolved);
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
    win.setBounds({ x: current.x, y: nextY, width: nextW, height: nextH }, false);
  }
});

ipcMain.handle('overlay:getSelfBounds', (evt) => {
  const win = BrowserWindow.fromWebContents(evt.sender);
  if (!win || win.isDestroyed()) return null;
  return win.getBounds();
});

ipcMain.handle(
  'overlay:setSelfBounds',
  (evt, bounds: { x: number; y: number; width: number; height: number }) => {
    const win = BrowserWindow.fromWebContents(evt.sender);
    if (!win || win.isDestroyed() || positionsLocked) return;
    const next = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(180, Math.min(2200, Math.round(bounds.width))),
      height: Math.max(64, Math.min(1200, Math.round(bounds.height))),
    };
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








export interface InstalledHudMod {
  manifestVersion: number;
  id: string;
  panelId: string;
  name: string;
  version: string;
  author: string;
  description: string;
  category: string;
  enabled: boolean;
  inDockPanel?: boolean;
  installedAt: number;
  commands?: Array<{
    id: string;
    phrase: string;
    shortcut: string;
    category: 'Ride Leader' | 'Sprints' | 'Promo' | 'Custom';
    voiceEnabled: boolean;
    sentence: string;
  }>;
}

const MODS_KEY = 'fs_hud_installed_mods_v1';

export const BIKE_ADVISOR_MOD_PACKAGE: Omit<InstalledHudMod, 'enabled' | 'installedAt'> = {
  manifestVersion: 1,
  id: 'bike-wheel-advisor',
  panelId: 'bikeadvisor',
  name: 'Zwift Bike & Wheel Advisor',
  version: '1.0.0',
  author: 'Fudging Slackers',
  description: 'Auto-detects your Zwift route elevation & surface and recommends the fastest frame + wheelset with or without Stage 5 upgrades.',
  category: 'Strategy & Gear',
};

export const BEACON_CHAT_MOD_PACKAGE: Omit<InstalledHudMod, 'enabled' | 'installedAt'> = {
  manifestVersion: 1,
  id: 'beacon-chat',
  panelId: 'voice',
  name: 'Beacon Chat',
  version: '1.0.0',
  author: 'Fudging Slackers',
  description: 'Voice-activated commands + 1-click & hotkey Zwift group chat soundboard (M -> message -> Enter) with custom profiles.',
  category: 'Social & Voice',
};

export const KICKR_GEAR_MOD_PACKAGE: Omit<InstalledHudMod, 'enabled' | 'installedAt'> = {
  manifestVersion: 1,
  id: 'kickr-gear-overview',
  panelId: 'gears',
  name: 'KICKR Bike Gear Overview',
  version: '1.0.0',
  author: 'Fudging Slackers',
  description: 'Live Wahoo KICKR Bike chainring, cassette cog, tooth counts, and gear ratio overlay via BLE (pair Zwift via Wi-Fi Direct Connect or ANT+).',
  category: 'Hardware & Telemetry',
};

export const WORKOUT_INTERVAL_POWER_MOD_PACKAGE: Omit<InstalledHudMod, 'enabled' | 'installedAt'> = {
  manifestVersion: 1,
  id: 'workout-interval-power',
  panelId: 'workout',
  name: 'Workout Interval & Power Announcer',
  version: '1.0.0',
  author: 'Fudging Slackers',
  description: 'Announces workout intervals and power information via voice alerts during Zwift rides.',
  category: 'Training & Coaching',
  commands: [
    {
      id: 'workout-interval-start',
      phrase: 'Workout interval started',
      shortcut: '',
      category: 'Custom',
      voiceEnabled: true,
      sentence: 'Interval started - {duration} minutes'
    },
    {
      id: 'power-level-alert',
      phrase: 'Power level alert',
      shortcut: '',
      category: 'Custom',
      voiceEnabled: true,
      sentence: 'Current power is {power} watts'
    }
  ]
};

export function loadInstalledMods(): InstalledHudMod[] {
  try {
    const raw = localStorage.getItem(MODS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveInstalledMods(mods: InstalledHudMod[]): void {
  try {
    localStorage.setItem(MODS_KEY, JSON.stringify(mods));
    window.dispatchEvent(new Event('fs-mods-updated'));
    void window.electronOverlay?.broadcastThemeUpdated?.();
  } catch {}
}

export function isModEnabled(modId: string): boolean {
  const mods = loadInstalledMods();
  if (modId === 'beacon-chat' || modId === 'voiceattack-quickchat') {
    return mods.some((m) => (m.id === 'beacon-chat' || m.id === 'voiceattack-quickchat') && m.enabled);
  }
  return mods.some((m) => m.id === modId && m.enabled);
}

export function installModFromManifest(rawObj: unknown): { ok: boolean; error?: string; mod?: InstalledHudMod } {
  if (!rawObj || typeof rawObj !== 'object') return { ok: false, error: 'Invalid .fshud-mod.json file' };
  const p = rawObj as Partial<InstalledHudMod>;
  if (!p.id || !p.name || !p.panelId) return { ok: false, error: 'Missing required mod fields (id, name, panelId)' };
  const normalizedId = p.id === 'voiceattack-quickchat' ? 'beacon-chat' : String(p.id);
  const nextMod: InstalledHudMod = {
    manifestVersion: Number(p.manifestVersion || 1),
    id: normalizedId,
    panelId: String(p.panelId),
    name: normalizedId === 'beacon-chat' ? 'Beacon Chat' : String(p.name),
    version: String(p.version || '1.0.0'),
    author: String(p.author || 'Community'),
    description: String(p.description || ''),
    category: String(p.category || 'Mod'),
    enabled: true,
    inDockPanel: true,
    installedAt: Date.now(),
    commands: Array.isArray(p.commands) ? p.commands : undefined,
  };
  const existing = loadInstalledMods().filter((m) => m.id !== nextMod.id && m.id !== 'voiceattack-quickchat');
  saveInstalledMods([nextMod, ...existing]);
  return { ok: true, mod: nextMod };
}

export function toggleInstalledMod(modId: string): void {
  const mods = loadInstalledMods().map((m) =>
    m.id === modId || (modId === 'beacon-chat' && m.id === 'voiceattack-quickchat')
      ? { ...m, id: modId === 'beacon-chat' ? 'beacon-chat' : m.id, enabled: !m.enabled }
      : m
  );
  saveInstalledMods(mods);
}

export function uninstallInstalledMod(modId: string): void {
  const mods = loadInstalledMods().filter((m) => m.id !== modId && !(modId === 'beacon-chat' && m.id === 'voiceattack-quickchat'));
  saveInstalledMods(mods);
  if (modId === 'beacon-chat' || modId === 'voiceattack-quickchat') {
    void window.electronOverlay?.closePanel?.('voice');
  } else if (modId === 'kickr-gear-overview') {
    void window.electronOverlay?.closePanel?.('gears');
  } else if (modId === 'bike-wheel-advisor') {
    void window.electronOverlay?.closePanel?.('bikeadvisor');
  } else if (modId === 'workout-interval-power') {
    void window.electronOverlay?.closePanel?.('workout');
  }
}

export function isModInDockPanel(modId: string): boolean {
  const mods = loadInstalledMods();
  const match =
    modId === 'beacon-chat' || modId === 'voiceattack-quickchat'
      ? mods.find((m) => m.id === 'beacon-chat' || m.id === 'voiceattack-quickchat')
      : mods.find((m) => m.id === modId);
  return Boolean(match && match.enabled && match.inDockPanel !== false);
}

export function toggleModInDockPanel(modId: string): void {
  const mods = loadInstalledMods().map((m) =>
    m.id === modId || (modId === 'beacon-chat' && m.id === 'voiceattack-quickchat')
      ? { ...m, inDockPanel: m.inDockPanel === false ? true : false }
      : m
  );
  saveInstalledMods(mods);
}
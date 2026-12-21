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
const VOICE_CMD_KEY = 'fs_hud_voiceattack_v1';

export const VOICEATTACK_MOD_PACKAGE: Omit<InstalledHudMod, 'enabled' | 'installedAt'> = {
  manifestVersion: 1,
  id: 'voiceattack-quickchat',
  panelId: 'voice',
  name: 'VoiceAttack & Ride-Leader Quick Chat',
  version: '1.0.0',
  author: 'Fudging Slackers',
  description: 'Voice-activated commands + 1-click & hotkey Zwift group chat soundboard (M -> sentence -> Enter) with Sunride presets.',
  category: 'Social & Voice',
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
  return loadInstalledMods().some((m) => m.id === modId && m.enabled);
}

export function installModFromManifest(rawObj: unknown): { ok: boolean; error?: string; mod?: InstalledHudMod } {
  if (!rawObj || typeof rawObj !== 'object') return { ok: false, error: 'Invalid .fshud-mod.json file' };
  const p = rawObj as Partial<InstalledHudMod>;
  if (!p.id || !p.name || !p.panelId) return { ok: false, error: 'Missing required mod fields (id, name, panelId)' };
  const nextMod: InstalledHudMod = {
    manifestVersion: Number(p.manifestVersion || 1),
    id: String(p.id),
    panelId: String(p.panelId),
    name: String(p.name),
    version: String(p.version || '1.0.0'),
    author: String(p.author || 'Community'),
    description: String(p.description || ''),
    category: String(p.category || 'Mod'),
    enabled: true,
    installedAt: Date.now(),
    commands: Array.isArray(p.commands) ? p.commands : undefined,
  };
  if (nextMod.id === 'voiceattack-quickchat' && Array.isArray(nextMod.commands) && nextMod.commands.length > 0) {
    try { localStorage.setItem(VOICE_CMD_KEY, JSON.stringify(nextMod.commands)); } catch {}
  }
  const existing = loadInstalledMods().filter((m) => m.id !== nextMod.id);
  saveInstalledMods([nextMod, ...existing]);
  return { ok: true, mod: nextMod };
}

export function toggleInstalledMod(modId: string): void {
  const mods = loadInstalledMods().map((m) => (m.id === modId ? { ...m, enabled: !m.enabled } : m));
  saveInstalledMods(mods);
}

export function uninstallInstalledMod(modId: string): void {
  const mods = loadInstalledMods().filter((m) => m.id !== modId);
  saveInstalledMods(mods);
  if (modId === 'voiceattack-quickchat') {
    void window.electronOverlay?.closePanel?.('voice');
  }
}
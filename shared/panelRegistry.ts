export type PanelId =
  | 'settings'
  | 'chasecards'
  | 'chasehud'
  | 'livedata'
  | 'powerzones'
  | 'ridemetrics'
  | 'packradar'
  | 'vs'
  | 'route'
  | 'nearby'
  | 'groups'
  | 'map'
  | 'chat'
  | 'ttt'
  | 'voice'
  | 'gears'
  | 'bikeadvisor'
  | 'workout'
  | 'zrl'
  | 'ladder'
  | 'tt'
  | 'raceoverview';

export type ModPanelId = Exclude<PanelId, 'settings'>;

export type PanelCategory = 'System' | 'Core' | 'Peloton' | 'Route' | 'Social' | 'Team' | 'Chase' | 'Mod';

export interface PanelDefaults {
  title: string;
  width: number;
  height: number;
  minW: number;
  minH: number;
  transparent?: boolean;
}

export interface PanelDefinition {
  id: PanelId;
  label: string;
  dockLabel: string;
  category: PanelCategory;
  modId?: string;
  includeInCatalog: boolean;
  includeInDockMenu: boolean;
  defaults: PanelDefaults;
}

export const PANEL_REGISTRY: readonly PanelDefinition[] = [
  {
    id: 'settings',
    label: 'Settings Control Center',
    dockLabel: 'Settings',
    category: 'System',
    includeInCatalog: false,
    includeInDockMenu: false,
    defaults: {
      title: 'Fudging Slacker Hud - Settings',
      width: 560,
      height: 740,
      minW: 480,
      minH: 560,
      transparent: false,
    },
  },
  {
    id: 'livedata',
    label: 'Live Data Strip',
    dockLabel: 'Live Data Strip',
    category: 'Core',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Live Data', width: 760, height: 118, minW: 260, minH: 78 },
  },
  {
    id: 'powerzones',
    label: 'Power Zone Bars (Z1–Z7)',
    dockLabel: 'Power Zone Bars (5Z / 7Z)',
    category: 'Core',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Power Zones', width: 460, height: 195, minW: 290, minH: 115 },
  },
  {
    id: 'ridemetrics',
    label: 'Advanced Ride Metrics',
    dockLabel: 'Ride Metrics',
    category: 'Core',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Ride Metrics', width: 380, height: 480, minW: 260, minH: 220 },
  },
  {
    id: 'packradar',
    label: 'Peloton Rider Strip',
    dockLabel: 'Peloton Rider Strip',
    category: 'Peloton',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Peloton Strip', width: 920, height: 195, minW: 480, minH: 145, transparent: true },
  },
  {
    id: 'nearby',
    label: 'Zwifters Nearby (Race v2)',
    dockLabel: 'Zwifters Nearby',
    category: 'Peloton',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Zwifters Nearby', width: 420, height: 560, minW: 320, minH: 300 },
  },
  {
    id: 'route',
    label: 'Elevation Profile & Sprints',
    dockLabel: 'Elevation & Sprints Strip',
    category: 'Route',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Elevation Profile', width: 1200, height: 185, minW: 460, minH: 100 },
  },
  {
    id: 'groups',
    label: 'Groups (Pack Gaps)',
    dockLabel: 'Groups (Pack Gaps)',
    category: 'Peloton',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Groups', width: 330, height: 290, minW: 250, minH: 180 },
  },
  {
    id: 'map',
    label: 'Live Pack Map (2D Radar)',
    dockLabel: 'Live Pack Map (2D Radar)',
    category: 'Peloton',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Live Pack Map', width: 280, height: 260, minW: 200, minH: 190 },
  },
  {
    id: 'chat',
    label: 'Live Chat Feed',
    dockLabel: 'Live Chat Feed',
    category: 'Social',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Live Chat', width: 330, height: 240, minW: 230, minH: 150 },
  },
  {
    id: 'ttt',
    label: 'TTT Rotation & FS Squad (Legacy)',
    dockLabel: 'TTT Rotation & FS Squad (Legacy)',
    category: 'Team',
    includeInCatalog: false,
    includeInDockMenu: false,
    defaults: { title: 'Fudging Slacker Hud - TTT & Squad', width: 340, height: 320, minW: 280, minH: 220 },
  },
  {
    id: 'voice',
    label: 'Beacon Chat [MOD]',
    dockLabel: 'Beacon Chat [MOD]',
    category: 'Mod',
    modId: 'beacon-chat',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Beacon Chat', width: 560, height: 500, minW: 360, minH: 300 },
  },
  {
    id: 'gears',
    label: 'Gear Overview [MOD]',
    dockLabel: 'Gear Overview [MOD]',
    category: 'Mod',
    modId: 'kickr-gear-overview',
    includeInCatalog: false,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Gear Overview', width: 410, height: 155, minW: 120, minH: 44 },
  },
  {
    id: 'bikeadvisor',
    label: 'Bike & Wheel Advisor [MOD]',
    dockLabel: 'Bike & Wheel Advisor [MOD]',
    category: 'Mod',
    modId: 'bike-wheel-advisor',
    includeInCatalog: false,
    includeInDockMenu: true,
    defaults: { title: 'Bike & Wheel Advisor', width: 680, height: 455, minW: 420, minH: 320 },
  },
  {
    id: 'workout',
    label: 'Workout Interval Announcer [MOD]',
    dockLabel: 'Workout Interval Announcer [MOD]',
    category: 'Mod',
    modId: 'workout-interval-power',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Workout Interval & Power Announcer', width: 420, height: 540, minW: 320, minH: 360 },
  },
  {
    id: 'zrl',
    label: 'ZRL Live Points',
    dockLabel: 'ZRL Live Points',
    category: 'Chase',
    includeInCatalog: false,
    includeInDockMenu: false,
    defaults: { title: 'Fudging Slacker Hud - ZRL Live Points', width: 640, height: 380, minW: 380, minH: 240 },
  },
  {
    id: 'ladder',
    label: 'Club Ladder',
    dockLabel: 'Club Ladder',
    category: 'Chase',
    includeInCatalog: false,
    includeInDockMenu: false,
    defaults: { title: 'Fudging Slacker Hud - Club Ladder', width: 640, height: 380, minW: 380, minH: 240 },
  },
  {
    id: 'tt',
    label: 'Time Trial',
    dockLabel: 'Time Trial',
    category: 'Chase',
    includeInCatalog: false,
    includeInDockMenu: false,
    defaults: { title: 'Fudging Slacker Hud - Time Trial', width: 580, height: 220, minW: 360, minH: 150 },
  },
  {
    id: 'chasecards',
    label: 'Chase Gap & Timer Cards',
    dockLabel: 'Chase Gap & Timer',
    category: 'Chase',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Chase Gap & Timer', width: 780, height: 214, minW: 480, minH: 150 },
  },
  {
    id: 'chasehud',
    label: 'Chase Control & Roster',
    dockLabel: 'Chase Control & Roster',
    category: 'Chase',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Chase Control', width: 820, height: 420, minW: 540, minH: 220 },
  },
  {
    id: 'vs',
    label: 'VS Head-to-Head Pill',
    dockLabel: 'VS Head-to-Head Pill',
    category: 'Chase',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - VS Matchup', width: 560, height: 112, minW: 360, minH: 90 },
  },
  {
    id: 'raceoverview',
    label: 'Universal Race Overview',
    dockLabel: 'Race Overview',
    category: 'Chase',
    includeInCatalog: true,
    includeInDockMenu: true,
    defaults: { title: 'Fudging Slacker Hud - Race Overview', width: 400, height: 520, minW: 340, minH: 280 },
  },
] as const;

export const ALL_PANEL_IDS: PanelId[] = PANEL_REGISTRY.map((p) => p.id);

export const HUD_PANEL_IDS: PanelId[] = PANEL_REGISTRY.filter((p) => p.id !== 'settings').map((p) => p.id);

export const MOD_PANEL_IDS: ModPanelId[] = PANEL_REGISTRY.filter(
  (p): p is PanelDefinition & { id: ModPanelId } => p.id !== 'settings'
).map((p) => p.id);

export const ALL_THEME_PANEL_KEYS = ['maindock', ...MOD_PANEL_IDS] as const;

export const PANEL_DEFAULTS: Record<PanelId, PanelDefaults> = Object.fromEntries(
  PANEL_REGISTRY.map((p) => [p.id, p.defaults])
) as Record<PanelId, PanelDefaults>;

export function createInitialOpenPanels(): Record<ModPanelId, boolean> {
  return Object.fromEntries(MOD_PANEL_IDS.map((id) => [id, false])) as Record<ModPanelId, boolean>;
}

export type PluginPanelId = `plugin:${string}:${string}`;
export type AnyPanelId = PanelId | PluginPanelId;

export interface DynamicPluginPanelDescriptor {
  id: PluginPanelId;
  pluginId: string;
  label: string;
  dockLabel: string;
  category: PanelCategory;
  includeInCatalog: boolean;
  includeInDockMenu: boolean;
  defaults: PanelDefaults;
}

const BUILTIN_PANEL_ID_SET = new Set<string>(ALL_PANEL_IDS);
const PLUGIN_NAMESPACE_PART_RE = /^[a-z0-9][a-z0-9._-]{0,62}[a-z0-9]?$/;
const dynamicPluginPanels = new Map<PluginPanelId, DynamicPluginPanelDescriptor>();

export function buildPluginPanelId(pluginId: string, panelSlug: string): PluginPanelId {
  return `plugin:${pluginId}:${panelSlug}`;
}

export function isValidPluginPanelId(id: string): id is PluginPanelId {
  if (typeof id !== 'string') return false;
  if (BUILTIN_PANEL_ID_SET.has(id)) return false;
  const parts = id.split(':');
  if (parts.length !== 3 || parts[0] !== 'plugin') return false;
  const [, pluginId, panelSlug] = parts;
  if (!pluginId || !panelSlug) return false;
  if (pluginId.includes('..') || panelSlug.includes('..')) return false;
  if (!PLUGIN_NAMESPACE_PART_RE.test(pluginId) || !PLUGIN_NAMESPACE_PART_RE.test(panelSlug)) {
    return false;
  }
  return true;
}

export function registerPluginPanel(
  descriptor: DynamicPluginPanelDescriptor
): { ok: boolean; error?: string } {
  if (!descriptor || typeof descriptor !== 'object') {
    return { ok: false, error: 'Plugin panel descriptor must be an object' };
  }
  if (BUILTIN_PANEL_ID_SET.has(descriptor.id)) {
    return { ok: false, error: `Plugin panel ID "${descriptor.id}" collides with built-in panel ID` };
  }
  if (!isValidPluginPanelId(descriptor.id)) {
    return {
      ok: false,
      error: `Invalid plugin panel ID "${descriptor.id}" (expected plugin:<pluginId>:<panelId>)`,
    };
  }
  const expectedPrefix = `plugin:${descriptor.pluginId}:`;
  if (!descriptor.id.startsWith(expectedPrefix)) {
    return {
      ok: false,
      error: `Plugin panel ID "${descriptor.id}" does not match pluginId "${descriptor.pluginId}"`,
    };
  }
  if (dynamicPluginPanels.has(descriptor.id)) {
    return { ok: false, error: `Duplicate plugin panel ID "${descriptor.id}"` };
  }
  if (
    !descriptor.label?.trim() ||
    !descriptor.dockLabel?.trim() ||
    !descriptor.defaults ||
    !descriptor.defaults.title?.trim() ||
    descriptor.defaults.width <= 0 ||
    descriptor.defaults.height <= 0 ||
    descriptor.defaults.minW <= 0 ||
    descriptor.defaults.minH <= 0
  ) {
    return { ok: false, error: `Invalid panel defaults or labels for "${descriptor.id}"` };
  }

  dynamicPluginPanels.set(descriptor.id, {
    ...descriptor,
    defaults: { ...descriptor.defaults },
  });
  return { ok: true };
}

export function unregisterPluginPanel(panelId: string): boolean {
  if (BUILTIN_PANEL_ID_SET.has(panelId)) {
    return false;
  }
  return dynamicPluginPanels.delete(panelId as PluginPanelId);
}

export function unregisterPluginPanels(pluginId: string): number {
  let removed = 0;
  for (const [panelId, desc] of dynamicPluginPanels.entries()) {
    if (desc.pluginId === pluginId) {
      dynamicPluginPanels.delete(panelId);
      removed += 1;
    }
  }
  return removed;
}

export function clearPluginPanels(): void {
  dynamicPluginPanels.clear();
}

export function getRegisteredPluginPanels(): DynamicPluginPanelDescriptor[] {
  return Array.from(dynamicPluginPanels.values());
}

export function getAllPanels(): Array<PanelDefinition | DynamicPluginPanelDescriptor> {
  return [...PANEL_REGISTRY, ...dynamicPluginPanels.values()];
}

export function getPanelDefinition(
  id: string
): PanelDefinition | DynamicPluginPanelDescriptor | undefined {
  const builtin = PANEL_REGISTRY.find((p) => p.id === id);
  if (builtin) return builtin;
  return dynamicPluginPanels.get(id as PluginPanelId);
}

export const LEGACY_PANEL_ALIASES: Record<string, PanelId> = {
  routecard: 'raceoverview',
};

export function resolveLegacyPanelId(id: string): string {
  return LEGACY_PANEL_ALIASES[id] ?? id;
}

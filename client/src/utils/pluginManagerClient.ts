import { apiFetch } from './apiClient.ts';

export type PluginLifecycleStatus = 'installed' | 'enabled' | 'disabled' | 'blocked' | 'error';

export interface InstalledPluginPanelSummary {
  id: string;
  title: string;
  dockLabel: string;
  category?: string;
  entry: string;
  defaults: {
    title: string;
    width: number;
    height: number;
    minW: number;
    minH: number;
    transparent?: boolean;
  };
}

export interface InstalledPluginSettingSchemaItem {
  key: string;
  type: string;
  label: string;
  description?: string;
}

export interface InstalledPluginSummary {
  id: string;
  name: string;
  description?: string;
  author?: string;
  version: string;
  apiVersion: string;
  hostApiVersion?: string;
  apiCompatible?: boolean;
  tier: string;
  enabled: boolean;
  status: PluginLifecycleStatus | string;
  errorMessage: string | null;
  hasRollback: boolean;
  platforms?: string[];
  requestedPermissions: string[];
  grantedPermissions: string[];
  networkAllowlist?: string[];
  dependencies?: Record<string, string>;
  panels: InstalledPluginPanelSummary[];
  compute?: { entry: string; exportName?: string } | null;
  settingsSchema?: InstalledPluginSettingSchemaItem[];
  installedAtIso: string;
  updatedAtIso: string;
}

export type PluginManagerLoadState =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'unavailable'
  | 'error';

export interface PluginListFetchResult {
  state: PluginManagerLoadState;
  plugins: InstalledPluginSummary[];
  errorMessage: string | null;
}

export interface PluginDetailFetchResult {
  ok: boolean;
  plugin: InstalledPluginSummary | null;
  errorMessage: string | null;
}

export type FetchLike = (urlOrPath: string, init?: RequestInit) => Promise<Response>;

/**
 * Only the host Electron desktop window (outside OBS broadcast mode)
 * may render the plugin management interface.
 */
export function canAccessPluginManagerUi(opts: {
  isElectron: boolean;
  isObsMode: boolean;
}): boolean {
  return Boolean(opts.isElectron) && !Boolean(opts.isObsMode);
}

export function formatPluginTierLabel(tier: string): string {
  switch (tier) {
    case 'declarative':
      return 'Declarative';
    case 'sandboxed-ui':
      return 'Sandboxed UI';
    case 'worker':
      return 'WASM Compute';
    case 'trusted-desktop':
      return 'Trusted Desktop';
    default:
      return tier || 'Unknown';
  }
}

export interface PluginStatusBadgeInfo {
  label: string;
  tone: 'enabled' | 'disabled' | 'blocked' | 'error' | 'installed';
}

export function formatPluginStatusBadge(plugin: {
  enabled: boolean;
  status: string;
}): PluginStatusBadgeInfo {
  const normalized = (plugin.status || '').toLowerCase();
  if (normalized === 'enabled' || (plugin.enabled && normalized !== 'error' && normalized !== 'blocked')) {
    return { label: 'Enabled', tone: 'enabled' };
  }
  if (normalized === 'disabled') {
    return { label: 'Disabled', tone: 'disabled' };
  }
  if (normalized === 'blocked') {
    return { label: 'Blocked', tone: 'blocked' };
  }
  if (normalized === 'error') {
    return { label: 'Error', tone: 'error' };
  }
  return { label: 'Installed', tone: 'installed' };
}

export function formatApiCompatibilityLabel(plugin: {
  apiVersion: string;
  apiCompatible?: boolean;
  hostApiVersion?: string;
}): { label: string; compatible: boolean | null } {
  const base = plugin.apiVersion ? `API ${plugin.apiVersion}` : 'API unknown';
  if (typeof plugin.apiCompatible === 'boolean') {
    if (plugin.apiCompatible) {
      return { label: `${base} • Compatible`, compatible: true };
    }
    const hostSuffix = plugin.hostApiVersion ? ` (Host ${plugin.hostApiVersion})` : '';
    return { label: `${base} • Incompatible${hostSuffix}`, compatible: false };
  }
  return { label: base, compatible: null };
}

/**
 * Strips any unexpected fields (logs, tokens, private paths) and returns only
 * display-safe plugin manifest and lifecycle metadata.
 */
export function sanitizePluginSummary(raw: InstalledPluginSummary): InstalledPluginSummary {
  return {
    id: String(raw.id ?? ''),
    name: String(raw.name ?? raw.id ?? 'Unnamed Plugin'),
    description: typeof raw.description === 'string' ? raw.description : '',
    author: typeof raw.author === 'string' ? raw.author : '',
    version: String(raw.version ?? '0.0.0'),
    apiVersion: String(raw.apiVersion ?? '0.0.0'),
    hostApiVersion: typeof raw.hostApiVersion === 'string' ? raw.hostApiVersion : undefined,
    apiCompatible: typeof raw.apiCompatible === 'boolean' ? raw.apiCompatible : undefined,
    tier: String(raw.tier ?? ''),
    enabled: Boolean(raw.enabled),
    status: String(raw.status ?? 'installed'),
    errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : null,
    hasRollback: Boolean(raw.hasRollback),
    platforms: Array.isArray(raw.platforms) ? raw.platforms.map(String) : [],
    requestedPermissions: Array.isArray(raw.requestedPermissions)
      ? raw.requestedPermissions.map(String)
      : [],
    grantedPermissions: Array.isArray(raw.grantedPermissions)
      ? raw.grantedPermissions.map(String)
      : [],
    networkAllowlist: Array.isArray(raw.networkAllowlist)
      ? raw.networkAllowlist.map(String)
      : [],
    dependencies:
      raw.dependencies && typeof raw.dependencies === 'object' && !Array.isArray(raw.dependencies)
        ? Object.fromEntries(
            Object.entries(raw.dependencies).map(([k, v]) => [String(k), String(v)])
          )
        : {},
    panels: Array.isArray(raw.panels) ? raw.panels : [],
    compute:
      raw.compute && typeof raw.compute === 'object'
        ? {
            entry: String(raw.compute.entry ?? ''),
            ...(raw.compute.exportName ? { exportName: String(raw.compute.exportName) } : {}),
          }
        : null,
    settingsSchema: Array.isArray(raw.settingsSchema)
      ? raw.settingsSchema.map((s) => ({
          key: String(s.key ?? ''),
          type: String(s.type ?? 'string'),
          label: String(s.label ?? s.key ?? ''),
          ...(typeof s.description === 'string' ? { description: s.description } : {}),
        }))
      : [],
    installedAtIso: String(raw.installedAtIso ?? ''),
    updatedAtIso: String(raw.updatedAtIso ?? ''),
  };
}

export async function fetchInstalledPlugins(
  apiBase: string,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginListFetchResult> {
  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}/api/plugins`);
    if (res.status === 503 || res.status === 502 || res.status === 504) {
      return {
        state: 'unavailable',
        plugins: [],
        errorMessage: 'Plugin Manager API is currently unavailable.',
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        state: 'error',
        plugins: [],
        errorMessage: 'Host authentication required to view installed plugins.',
      };
    }
    if (!res.ok) {
      let msg = `Failed to load plugins (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore JSON parse failure
      }
      return {
        state: 'error',
        plugins: [],
        errorMessage: msg,
      };
    }
    const payload = (await res.json()) as { plugins?: InstalledPluginSummary[] };
    const list = Array.isArray(payload?.plugins)
      ? payload.plugins.map(sanitizePluginSummary)
      : [];
    return {
      state: list.length === 0 ? 'empty' : 'ready',
      plugins: list,
      errorMessage: null,
    };
  } catch {
    return {
      state: 'unavailable',
      plugins: [],
      errorMessage: 'Cannot reach the Plugin Manager API.',
    };
  }
}

export async function fetchPluginDetail(
  apiBase: string,
  pluginId: string,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginDetailFetchResult> {
  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}/api/plugins/${encodeURIComponent(pluginId)}`);
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        plugin: null,
        errorMessage: 'Host authentication required to view plugin details.',
      };
    }
    if (!res.ok) {
      let msg = `Failed to load plugin details (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return { ok: false, plugin: null, errorMessage: msg };
    }
    const payload = (await res.json()) as { plugin?: InstalledPluginSummary };
    if (!payload?.plugin) {
      return { ok: false, plugin: null, errorMessage: 'Plugin details missing from response.' };
    }
    return {
      ok: true,
      plugin: sanitizePluginSummary(payload.plugin),
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      plugin: null,
      errorMessage: 'Cannot reach the Plugin Manager API.',
    };
  }
}

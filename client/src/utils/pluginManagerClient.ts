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
  type: 'boolean' | 'number' | 'string' | 'select' | string;
  label: string;
  description?: string;
  default?: boolean | number | string;
  min?: number;
  max?: number;
  options?: Array<{ label: string; value: string }>;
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
  settings?: Record<string, boolean | number | string>;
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
          ...(s.default !== undefined ? { default: s.default } : {}),
          ...(typeof s.min === 'number' && Number.isFinite(s.min) ? { min: s.min } : {}),
          ...(typeof s.max === 'number' && Number.isFinite(s.max) ? { max: s.max } : {}),
          ...(Array.isArray(s.options)
            ? {
                options: s.options.map((o) => ({
                  label: String(o.label ?? o.value ?? ''),
                  value: String(o.value ?? ''),
                })),
              }
            : {}),
        }))
      : [],
    settings:
      raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)
        ? Object.fromEntries(
            Object.entries(raw.settings).filter(
              ([, v]) =>
                typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string'
            )
          )
        : {},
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

export const MAX_PLUGIN_ZIP_BYTES = 10 * 1024 * 1024;

export interface PluginZipSelectionResult {
  canceled: boolean;
  fileName?: string;
  sizeBytes?: number;
  zipBase64?: string;
  error?: string;
}

export interface PluginValidationManifest {
  id: string;
  name: string;
  version: string;
  apiVersion: string;
  hostApiVersion?: string;
  apiCompatible?: boolean;
  tier: string;
  permissions: string[];
  panels: string[];
}

export interface PluginValidationResponse {
  ok: boolean;
  valid: boolean;
  sha256?: string;
  fileCount: number;
  totalBytes: number;
  manifest: PluginValidationManifest | null;
  errors: string[];
  warnings: string[];
  errorMessage: string | null;
}

export interface PluginInstallResult {
  ok: boolean;
  plugin: InstalledPluginSummary | null;
  errorMessage: string | null;
}

export function estimateBase64Bytes(base64: string): number {
  const clean = base64.replace(/\s+/g, '');
  if (!clean) return 0;
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

export function validatePluginZipSelection(
  sel: PluginZipSelectionResult | null | undefined
): { ok: boolean; canceled: boolean; fileName: string; sizeBytes: number; zipBase64: string; error: string | null } {
  if (!sel || sel.canceled) {
    return { ok: false, canceled: true, fileName: '', sizeBytes: 0, zipBase64: '', error: null };
  }
  if (sel.error) {
    return { ok: false, canceled: false, fileName: sel.fileName || '', sizeBytes: 0, zipBase64: '', error: sel.error };
  }
  const fileName = String(sel.fileName || '').trim();
  if (!fileName.toLowerCase().endsWith('.zip')) {
    return {
      ok: false,
      canceled: false,
      fileName,
      sizeBytes: 0,
      zipBase64: '',
      error: 'Only .zip plugin packages are supported.',
    };
  }
  const zipBase64 = typeof sel.zipBase64 === 'string' ? sel.zipBase64.trim() : '';
  const sizeBytes = typeof sel.sizeBytes === 'number' ? sel.sizeBytes : estimateBase64Bytes(zipBase64);
  if (!zipBase64 || sizeBytes <= 0) {
    return {
      ok: false,
      canceled: false,
      fileName,
      sizeBytes: 0,
      zipBase64: '',
      error: 'Selected ZIP file is empty.',
    };
  }
  if (sizeBytes > MAX_PLUGIN_ZIP_BYTES || estimateBase64Bytes(zipBase64) > MAX_PLUGIN_ZIP_BYTES) {
    return {
      ok: false,
      canceled: false,
      fileName,
      sizeBytes,
      zipBase64: '',
      error: `Selected ZIP file exceeds the ${MAX_PLUGIN_ZIP_BYTES} byte limit.`,
    };
  }
  return {
    ok: true,
    canceled: false,
    fileName,
    sizeBytes,
    zipBase64,
    error: null,
  };
}

export function canInstallValidatedPackage(
  validation: PluginValidationResponse | null | undefined
): boolean {
  if (!validation || !validation.ok || !validation.valid || !validation.manifest) {
    return false;
  }
  if (validation.manifest.apiCompatible === false) {
    return false;
  }
  return true;
}

export function computeUnapprovedPermissions(
  requestedPermissions: string[],
  existingPlugin: InstalledPluginSummary | null | undefined
): string[] {
  if (!Array.isArray(requestedPermissions) || requestedPermissions.length === 0) {
    return [];
  }
  const alreadyGranted = new Set(existingPlugin?.grantedPermissions ?? []);
  return requestedPermissions.filter((perm) => !alreadyGranted.has(perm));
}

export async function validatePluginPackage(
  apiBase: string,
  zipBase64: string,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginValidationResponse> {
  const cleanB64 = typeof zipBase64 === 'string' ? zipBase64.trim() : '';
  const estimated = estimateBase64Bytes(cleanB64);
  if (!cleanB64 || estimated <= 0) {
    return {
      ok: false,
      valid: false,
      fileCount: 0,
      totalBytes: 0,
      manifest: null,
      errors: ['ZIP package data is empty.'],
      warnings: [],
      errorMessage: 'ZIP package data is empty.',
    };
  }
  if (estimated > MAX_PLUGIN_ZIP_BYTES) {
    const msg = `Package exceeds ${MAX_PLUGIN_ZIP_BYTES} byte limit.`;
    return {
      ok: false,
      valid: false,
      fileCount: 0,
      totalBytes: 0,
      manifest: null,
      errors: [msg],
      warnings: [],
      errorMessage: msg,
    };
  }

  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}/api/plugins/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zipBase64: cleanB64 }),
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        valid: false,
        fileCount: 0,
        totalBytes: 0,
        manifest: null,
        errors: ['Host authentication required to validate plugins.'],
        warnings: [],
        errorMessage: 'Host authentication required to validate plugins.',
      };
    }
    if (!res.ok) {
      let msg = `Validation failed (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return {
        ok: false,
        valid: false,
        fileCount: 0,
        totalBytes: 0,
        manifest: null,
        errors: [msg],
        warnings: [],
        errorMessage: msg,
      };
    }
    const payload = (await res.json()) as {
      valid?: boolean;
      sha256?: string;
      fileCount?: number;
      totalBytes?: number;
      manifest?: PluginValidationManifest | null;
      errors?: string[];
      warnings?: string[];
    };
    return {
      ok: true,
      valid: Boolean(payload?.valid),
      sha256: typeof payload?.sha256 === 'string' ? payload.sha256 : undefined,
      fileCount: Number(payload?.fileCount ?? 0),
      totalBytes: Number(payload?.totalBytes ?? 0),
      manifest: payload?.manifest ?? null,
      errors: Array.isArray(payload?.errors) ? payload.errors.map(String) : [],
      warnings: Array.isArray(payload?.warnings) ? payload.warnings.map(String) : [],
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      valid: false,
      fileCount: 0,
      totalBytes: 0,
      manifest: null,
      errors: ['Cannot reach the Plugin Manager API for validation.'],
      warnings: [],
      errorMessage: 'Cannot reach the Plugin Manager API for validation.',
    };
  }
}

export async function installOrUpdatePluginPackage(
  apiBase: string,
  opts: { zipBase64: string; allowUpdate: boolean },
  fetchImpl: FetchLike = apiFetch
): Promise<PluginInstallResult> {
  const cleanB64 = typeof opts.zipBase64 === 'string' ? opts.zipBase64.trim() : '';
  const estimated = estimateBase64Bytes(cleanB64);
  if (!cleanB64 || estimated <= 0 || estimated > MAX_PLUGIN_ZIP_BYTES) {
    return {
      ok: false,
      plugin: null,
      errorMessage: `Package must be 1..${MAX_PLUGIN_ZIP_BYTES} bytes.`,
    };
  }

  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}/api/plugins/install`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        zipBase64: cleanB64,
        allowUpdate: opts.allowUpdate === true,
      }),
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        plugin: null,
        errorMessage: 'Host authentication required to install or update plugins.',
      };
    }
    if (!res.ok) {
      let msg = `Plugin ${opts.allowUpdate ? 'update' : 'installation'} failed (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return { ok: false, plugin: null, errorMessage: msg };
    }
    const payload = (await res.json()) as { success?: boolean; plugin?: InstalledPluginSummary };
    if (!payload?.plugin) {
      return {
        ok: false,
        plugin: null,
        errorMessage: 'Plugin install response did not include plugin status.',
      };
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

export const PERMISSION_DESCRIPTIONS: Record<string, string> = {
  'telemetry:watching':
    'Read live telemetry for the currently watched rider (power, heart rate, cadence, speed, gradient).',
  'telemetry:nearby':
    'Read nearby Zwift riders and pack gaps around the watched rider.',
  'telemetry:route':
    'Read current route, world, lap, and route-progress telemetry.',
  'telemetry:segments':
    'Read active and completed Sprint/KOM segment efforts and ghost deltas.',
  'telemetry:event':
    'Read a sanitised, read-only summary of the currently selected Zwift event (format, schedule, route, and pen counts without personal entrant lists).',
  'telemetry:pen_entrants':
    'Read the sanitised registered entrant list for the active event pen (Zwift ID, display name, pen, and weight when available).',
  'telemetry:groups':
    'Read sanitised live peloton/group telemetry (group size, average W/kg, speed, and gaps).',
  'telemetry:race_history':
    'Read-only access to your completed personal race history summaries (duration, distance, average/normalised power, peak power, and segment completions).',
  'squad:sync':
    'Join or leave a Direct Connect team room, view connected teammates, and send bounded tactical callouts via the host NetSync relay.',
  'storage:plugin':
    "Store and read this plugin's own isolated key-value data and settings.",
  'alerts:emit':
    'Emit HUD alert notifications (subject to host rate limits).',
  'network:fetch':
    "Make HTTPS GET/HEAD requests to hostnames listed in the plugin's declared network allowlist.",
  'ws:subscribe':
    'Subscribe to approved live WebSocket telemetry events.',
  'hardware:desktop':
    'Access approved desktop hardware integrations (when running on desktop).',
  'audio:control':
    'Query Windows audio capabilities, temporarily duck or restore eligible music sessions during voice announcements, and trigger bounded media play/pause when permitted.',
};

export function getPermissionDescription(permission: string): string {
  return (
    PERMISSION_DESCRIPTIONS[permission] ||
    'Declared plugin capability permission enforced by the Host Capability Broker.'
  );
}

export interface PluginPermissionRow {
  permission: string;
  description: string;
  requested: boolean;
  granted: boolean;
  statusTag: 'granted' | 'awaiting' | 'unrequested';
  canGrant: boolean;
  canRevoke: boolean;
}

export function buildPluginPermissionRows(
  plugin: InstalledPluginSummary
): PluginPermissionRow[] {
  const requestedSet = new Set(plugin.requestedPermissions ?? []);
  const grantedSet = new Set(plugin.grantedPermissions ?? []);
  const allPerms = Array.from(new Set([...requestedSet, ...grantedSet]));

  return allPerms.map((permission) => {
    const requested = requestedSet.has(permission);
    const granted = grantedSet.has(permission);
    return {
      permission,
      description: getPermissionDescription(permission),
      requested,
      granted,
      statusTag: !requested ? 'unrequested' : granted ? 'granted' : 'awaiting',
      canGrant: requested && !granted,
      canRevoke: granted,
    };
  });
}

export interface PluginPermissionUpdateResult {
  ok: boolean;
  plugin: InstalledPluginSummary | null;
  errorMessage: string | null;
}

export async function updatePluginPermissions(
  apiBase: string,
  pluginId: string,
  opts: { grant?: string[]; revoke?: string[] },
  fetchImpl: FetchLike = apiFetch
): Promise<PluginPermissionUpdateResult> {
  const grant = Array.isArray(opts.grant) ? opts.grant : [];
  const revoke = Array.isArray(opts.revoke) ? opts.revoke : [];
  if (grant.length === 0 && revoke.length === 0) {
    return {
      ok: false,
      plugin: null,
      errorMessage: 'No permission changes specified.',
    };
  }
  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(
      `${base}/api/plugins/${encodeURIComponent(pluginId)}/permissions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant, revoke }),
      }
    );
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        plugin: null,
        errorMessage: 'Host authentication required to manage plugin permissions.',
      };
    }
    if (!res.ok) {
      let msg = `Permission update failed (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return { ok: false, plugin: null, errorMessage: msg };
    }
    const payload = (await res.json()) as { success?: boolean; plugin?: InstalledPluginSummary };
    if (!payload?.plugin) {
      return {
        ok: false,
        plugin: null,
        errorMessage: 'Permission update response did not include plugin status.',
      };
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

export type PluginSettingsValues = Record<string, boolean | number | string>;

export function buildInitialSettingsDraft(
  schema: InstalledPluginSettingSchemaItem[] | undefined,
  savedSettings: PluginSettingsValues | undefined
): PluginSettingsValues {
  const out: PluginSettingsValues = {};
  if (!Array.isArray(schema)) return out;
  for (const def of schema) {
    const saved = savedSettings?.[def.key];
    if (def.type === 'boolean') {
      out[def.key] = typeof saved === 'boolean' ? saved : Boolean(def.default);
    } else if (def.type === 'number') {
      out[def.key] =
        typeof saved === 'number' && Number.isFinite(saved)
          ? saved
          : typeof def.default === 'number' && Number.isFinite(def.default)
            ? def.default
            : 0;
    } else if (def.type === 'string' || def.type === 'select') {
      out[def.key] =
        typeof saved === 'string'
          ? saved
          : typeof def.default === 'string'
            ? def.default
            : '';
    }
  }
  return out;
}

export function validatePluginSettingsDraft(
  schema: InstalledPluginSettingSchemaItem[] | undefined,
  draft: Record<string, unknown>
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!Array.isArray(schema)) return errors;
  const defByKey = new Map(schema.map((d) => [d.key, d]));

  for (const key of Object.keys(draft)) {
    if (!defByKey.has(key)) {
      errors[key] = `Undeclared setting key: ${key}`;
    }
  }

  for (const def of schema) {
    const val = draft[def.key];
    if (def.type === 'boolean') {
      if (typeof val !== 'boolean') {
        errors[def.key] = 'Must be true or false.';
      }
    } else if (def.type === 'number') {
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        errors[def.key] = 'Must be a valid finite number.';
      } else {
        if (typeof def.min === 'number' && val < def.min) {
          errors[def.key] = `Must be at least ${def.min}.`;
        } else if (typeof def.max === 'number' && val > def.max) {
          errors[def.key] = `Must be at most ${def.max}.`;
        }
      }
    } else if (def.type === 'string') {
      if (typeof val !== 'string') {
        errors[def.key] = 'Must be text.';
      } else if (val.length > 240) {
        errors[def.key] = 'Must be 240 characters or fewer.';
      }
    } else if (def.type === 'select') {
      const allowed = new Set((def.options ?? []).map((o) => o.value));
      if (typeof val !== 'string' || !allowed.has(val)) {
        errors[def.key] = 'Must match one of the allowed options.';
      }
    } else {
      errors[def.key] = `Unsupported setting type: ${def.type}`;
    }
  }
  return errors;
}

export function arePluginSettingsDirty(
  schema: InstalledPluginSettingSchemaItem[] | undefined,
  savedSettings: PluginSettingsValues | undefined,
  draft: PluginSettingsValues
): boolean {
  if (!Array.isArray(schema) || schema.length === 0) return false;
  const baseline = buildInitialSettingsDraft(schema, savedSettings);
  for (const def of schema) {
    if (draft[def.key] !== baseline[def.key]) {
      return true;
    }
  }
  return false;
}

export interface PluginSettingsSaveResult {
  ok: boolean;
  settings: PluginSettingsValues | null;
  errorMessage: string | null;
}

export async function savePluginSettings(
  apiBase: string,
  pluginId: string,
  values: PluginSettingsValues,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginSettingsSaveResult> {
  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(
      `${base}/api/plugins/${encodeURIComponent(pluginId)}/settings`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      }
    );
    if (res.status === 401 || res.status === 403) {
      let msg = 'Host authentication or storage:plugin permission required to save settings.';
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return { ok: false, settings: null, errorMessage: msg };
    }
    if (!res.ok) {
      let msg = `Failed to save settings (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return { ok: false, settings: null, errorMessage: msg };
    }
    const payload = (await res.json()) as { success?: boolean; settings?: PluginSettingsValues };
    return {
      ok: true,
      settings: payload?.settings ?? values,
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      settings: null,
      errorMessage: 'Cannot reach the Plugin Manager API.',
    };
  }
}

export type PluginLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface PluginLogEntry {
  tsIso: string;
  level: PluginLogLevel;
  category?: string;
  message: string;
}

export interface PluginLogsFetchResult {
  ok: boolean;
  logs: PluginLogEntry[];
  truncated: boolean;
  errorMessage: string | null;
}

export const MAX_DISPLAYED_PLUGIN_LOGS = 50;

export function sanitizeClientLogEntry(raw: unknown): PluginLogEntry {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      tsIso: '',
      level: 'warn',
      category: 'system',
      message: '[malformed log entry]',
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawLevel = typeof obj.level === 'string' ? obj.level.toLowerCase() : 'info';
  const level: PluginLogLevel =
    rawLevel === 'debug' || rawLevel === 'info' || rawLevel === 'warn' || rawLevel === 'error'
      ? rawLevel
      : 'info';
  const tsIso = typeof obj.tsIso === 'string' ? obj.tsIso : '';
  const category =
    typeof obj.category === 'string' && obj.category.trim() ? obj.category.trim() : 'lifecycle';
  const msg =
    typeof obj.message === 'string' && obj.message.trim()
      ? obj.message.slice(0, 500)
      : '[empty log entry]';
  return { tsIso, level, category, message: msg };
}

export async function fetchPluginLogs(
  apiBase: string,
  pluginId: string,
  limit = MAX_DISPLAYED_PLUGIN_LOGS,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginLogsFetchResult> {
  const base = apiBase.replace(/\/+$/, '');
  const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  try {
    const res = await fetchImpl(
      `${base}/api/plugins/${encodeURIComponent(pluginId)}/logs?limit=${boundedLimit}`
    );
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        logs: [],
        truncated: false,
        errorMessage: 'Host authentication required to view plugin logs.',
      };
    }
    if (!res.ok) {
      let msg = `Failed to load plugin logs (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return {
        ok: false,
        logs: [],
        truncated: false,
        errorMessage: msg,
      };
    }
    const payload = (await res.json()) as { logs?: unknown[]; truncated?: boolean };
    const logs = Array.isArray(payload?.logs)
      ? payload.logs.slice(-boundedLimit).map(sanitizeClientLogEntry)
      : [];
    return {
      ok: true,
      logs,
      truncated: Boolean(payload?.truncated),
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      logs: [],
      truncated: false,
      errorMessage: 'Plugin logs are currently unavailable.',
    };
  }
}

export interface PluginLogsViewState {
  activePluginId: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  logs: PluginLogEntry[];
  truncated: boolean;
  errorMessage: string | null;
}

export interface PluginLogsController {
  getState: () => PluginLogsViewState;
  selectPlugin: (pluginId: string | null, autoFetch?: boolean) => Promise<void>;
  refresh: (pluginId?: string) => Promise<void>;
  dispose: () => void;
}

export function createPluginLogsController(opts: {
  apiBase: string;
  fetchImpl?: FetchLike;
  limit?: number;
  onChange?: (state: PluginLogsViewState) => void;
}): PluginLogsController {
  let disposed = false;
  let seq = 0;
  let state: PluginLogsViewState = {
    activePluginId: null,
    status: 'idle',
    logs: [],
    truncated: false,
    errorMessage: null,
  };

  const emit = (next: PluginLogsViewState) => {
    if (disposed) return;
    state = next;
    opts.onChange?.(state);
  };

  const loadFor = async (pluginId: string) => {
    if (disposed || !pluginId) return;
    const reqSeq = ++seq;
    emit({
      activePluginId: pluginId,
      status: 'loading',
      logs: [],
      truncated: false,
      errorMessage: null,
    });
    const res = await fetchPluginLogs(
      opts.apiBase,
      pluginId,
      opts.limit ?? MAX_DISPLAYED_PLUGIN_LOGS,
      opts.fetchImpl
    );
    if (disposed || seq !== reqSeq || state.activePluginId !== pluginId) {
      return;
    }
    if (!res.ok) {
      emit({
        activePluginId: pluginId,
        status: 'error',
        logs: [],
        truncated: false,
        errorMessage: res.errorMessage || 'Plugin logs unavailable.',
      });
      return;
    }
    emit({
      activePluginId: pluginId,
      status: 'ready',
      logs: res.logs,
      truncated: res.truncated,
      errorMessage: null,
    });
  };

  return {
    getState: () => state,
    selectPlugin: async (pluginId: string | null, autoFetch = true) => {
      if (disposed) return;
      seq += 1;
      if (!pluginId) {
        emit({
          activePluginId: null,
          status: 'idle',
          logs: [],
          truncated: false,
          errorMessage: null,
        });
        return;
      }
      emit({
        activePluginId: pluginId,
        status: autoFetch ? 'loading' : 'idle',
        logs: [],
        truncated: false,
        errorMessage: null,
      });
      if (autoFetch) {
        await loadFor(pluginId);
      }
    },
    refresh: async (pluginId?: string) => {
      const target = pluginId ?? state.activePluginId;
      if (!target || disposed) return;
      await loadFor(target);
    },
    dispose: () => {
      disposed = true;
      seq += 1;
    },
  };
}

export const MAX_DIAGNOSTICS_JSON_BYTES = 256 * 1024;

export interface PluginDiagnosticsReport {
  reportSchemaVersion: number;
  generatedAtIso: string;
  application: {
    name: string;
    version: string;
    pluginApiVersion: string;
  };
  plugin: {
    id: string;
    name: string;
    version: string;
    author: string;
    description: string;
    tier: string;
    apiVersion: string;
    apiCompatible: boolean;
    platforms: string[];
  };
  lifecycle: {
    enabled: boolean;
    status: string;
    hasRollback: boolean;
    installedAtIso: string;
    updatedAtIso: string;
    errorMessage: string | null;
  };
  permissions: {
    requested: string[];
    granted: string[];
    networkAllowlist: string[];
  };
  capabilities: {
    declarativePanels: unknown[] | null;
    sandboxedUiPanels: unknown[] | null;
    wasmCompute: { entry: string; exportName?: string; hasLatestOutput: boolean } | null;
  };
  dependencies: Record<string, string>;
  settingsSchema: Array<{ key: string; type: string; label: string; description?: string }>;
  recentLogs: PluginLogEntry[];
  omittedSections: Array<{ section: string; reason: string }>;
  limits: {
    maxJsonBytes: number;
    maxLogEntries: number;
    maxStringLength: number;
    maxDepth: number;
    maxArrayItems: number;
  };
}

export interface PluginDiagnosticsFetchResult {
  ok: boolean;
  report: PluginDiagnosticsReport | null;
  errorMessage: string | null;
}

export async function fetchPluginDiagnostics(
  apiBase: string,
  pluginId: string,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginDiagnosticsFetchResult> {
  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(
      `${base}/api/plugins/${encodeURIComponent(pluginId)}/diagnostics`
    );
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        report: null,
        errorMessage: 'Host authentication required to export plugin diagnostics.',
      };
    }
    if (!res.ok) {
      let msg = `Failed to generate diagnostics (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return { ok: false, report: null, errorMessage: msg };
    }
    const payload = (await res.json()) as { report?: PluginDiagnosticsReport };
    if (!payload?.report || typeof payload.report !== 'object') {
      return {
        ok: false,
        report: null,
        errorMessage: 'Diagnostics response did not include a valid report.',
      };
    }
    return {
      ok: true,
      report: payload.report,
      errorMessage: null,
    };
  } catch {
    return {
      ok: false,
      report: null,
      errorMessage: 'Plugin diagnostics service is currently unavailable.',
    };
  }
}

export interface PluginDiagnosticsExportResult {
  ok: boolean;
  canceled: boolean;
  fileName?: string;
  errorMessage: string | null;
}

export async function exportPluginDiagnosticsReport(
  apiBase: string,
  pluginId: string,
  opts: {
    fetchImpl?: FetchLike;
    saveJsonImpl?: (
      suggestedFileName: string,
      jsonText: string
    ) => Promise<{ canceled: boolean; saved: boolean; fileName?: string; error?: string }>;
    shouldProceed?: () => boolean;
  } = {}
): Promise<PluginDiagnosticsExportResult> {
  const saveFn = opts.saveJsonImpl;
  if (!saveFn) {
    return {
      ok: false,
      canceled: false,
      errorMessage: 'Native JSON save dialog is only available in the host desktop app.',
    };
  }
  const fetched = await fetchPluginDiagnostics(apiBase, pluginId, opts.fetchImpl);
  if (opts.shouldProceed && !opts.shouldProceed()) {
    return {
      ok: false,
      canceled: true,
      errorMessage: null,
    };
  }
  if (!fetched.ok || !fetched.report) {
    return {
      ok: false,
      canceled: false,
      errorMessage: fetched.errorMessage || 'Failed to generate diagnostics report.',
    };
  }
  const jsonText = JSON.stringify(fetched.report, null, 2);
  if (new TextEncoder().encode(jsonText).length > MAX_DIAGNOSTICS_JSON_BYTES) {
    return {
      ok: false,
      canceled: false,
      errorMessage: `Diagnostics report exceeds the ${MAX_DIAGNOSTICS_JSON_BYTES} byte limit.`,
    };
  }
  const safeId = pluginId.replace(/[^a-zA-Z0-9._-]/g, '-');
  const suggestedFileName = `${safeId}-diagnostics.json`;
  const saved = await saveFn(suggestedFileName, jsonText);
  if (saved.canceled) {
    return { ok: false, canceled: true, errorMessage: null };
  }
  if (!saved.saved) {
    return {
      ok: false,
      canceled: false,
      errorMessage: saved.error || 'Failed to save diagnostics report.',
    };
  }
  return {
    ok: true,
    canceled: false,
    fileName: saved.fileName || suggestedFileName,
    errorMessage: null,
  };
}

export interface PluginLifecycleActionResult {
  ok: boolean;
  plugin: InstalledPluginSummary | null;
  errorMessage: string | null;
}

export interface PluginUninstallResult {
  ok: boolean;
  errorMessage: string | null;
}

async function postPluginLifecycleAction(
  apiBase: string,
  pluginId: string,
  action: 'enable' | 'disable' | 'rollback',
  fetchImpl: FetchLike = apiFetch
): Promise<PluginLifecycleActionResult> {
  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(
      `${base}/api/plugins/${encodeURIComponent(pluginId)}/${action}`,
      { method: 'POST' }
    );
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        plugin: null,
        errorMessage: `Host authentication required to ${action} plugins.`,
      };
    }
    if (!res.ok) {
      let msg = `Plugin ${action} failed (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return { ok: false, plugin: null, errorMessage: msg };
    }
    const payload = (await res.json()) as { success?: boolean; plugin?: InstalledPluginSummary };
    if (!payload?.plugin) {
      return {
        ok: false,
        plugin: null,
        errorMessage: `Plugin ${action} response did not include plugin status.`,
      };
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

export function enablePlugin(
  apiBase: string,
  pluginId: string,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginLifecycleActionResult> {
  return postPluginLifecycleAction(apiBase, pluginId, 'enable', fetchImpl);
}

export function disablePlugin(
  apiBase: string,
  pluginId: string,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginLifecycleActionResult> {
  return postPluginLifecycleAction(apiBase, pluginId, 'disable', fetchImpl);
}

export function rollbackPlugin(
  apiBase: string,
  pluginId: string,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginLifecycleActionResult> {
  return postPluginLifecycleAction(apiBase, pluginId, 'rollback', fetchImpl);
}

export async function uninstallPlugin(
  apiBase: string,
  pluginId: string,
  fetchImpl: FetchLike = apiFetch
): Promise<PluginUninstallResult> {
  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(
      `${base}/api/plugins/${encodeURIComponent(pluginId)}`,
      { method: 'DELETE' }
    );
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        errorMessage: 'Host authentication required to uninstall plugins.',
      };
    }
    if (!res.ok) {
      let msg = `Plugin uninstall failed (HTTP ${res.status}).`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody?.error) msg = errBody.error;
      } catch {
        // ignore
      }
      return { ok: false, errorMessage: msg };
    }
    return { ok: true, errorMessage: null };
  } catch {
    return {
      ok: false,
      errorMessage: 'Cannot reach the Plugin Manager API.',
    };
  }
}


export interface ActiveRuntimePanelSummary {
  id: string;
  pluginId: string;
  panelSlug: string;
  tier: 'declarative' | 'sandboxed-ui';
  title: string;
  dockLabel: string;
  category?: string;
}

const VALID_PANEL_SEGMENT_RE = /^[a-z0-9._-]+$/i;

export function buildRuntimePluginPanelId(pluginId: string, panelSlug: string): string | null {
  const pid = typeof pluginId === 'string' ? pluginId.trim() : '';
  const slug = typeof panelSlug === 'string' ? panelSlug.trim() : '';
  if (!pid || !slug || !VALID_PANEL_SEGMENT_RE.test(pid) || !VALID_PANEL_SEGMENT_RE.test(slug)) {
    return null;
  }
  return `plugin:${pid}:${slug}`;
}

export async function fetchActiveRuntimePanels(
  apiBase: string,
  fetchImpl: FetchLike = apiFetch
): Promise<{ ok: boolean; panels: ActiveRuntimePanelSummary[]; errorMessage: string | null }> {
  const base = apiBase.replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}/api/plugins/runtime/panels`);
    if (!res.ok) {
      return {
        ok: false,
        panels: [],
        errorMessage: `Unable to load active plugin panels (HTTP ${res.status}).`,
      };
    }
    const payload = (await res.json()) as { panels?: ActiveRuntimePanelSummary[] };
    const panels = Array.isArray(payload?.panels) ? payload.panels : [];
    return { ok: true, panels, errorMessage: null };
  } catch {
    return {
      ok: false,
      panels: [],
      errorMessage: 'Cannot reach the Plugin Manager API.',
    };
  }
}

export async function openRuntimePluginPanel(opts: {
  pluginId: string;
  panelSlug: string;
  isElectron: boolean;
  electronOverlay?: { openPanel?: (panel: string, openSettings?: boolean) => Promise<boolean> };
  openBrowserWindow?: (url: string) => unknown;
}): Promise<{ ok: boolean; errorMessage: string | null }> {
  const fullPanelId = buildRuntimePluginPanelId(opts.pluginId, opts.panelSlug);
  if (!fullPanelId) {
    return { ok: false, errorMessage: 'Invalid plugin panel identifier.' };
  }
  if (opts.isElectron) {
    const openFn = opts.electronOverlay?.openPanel;
    if (!openFn) {
      return { ok: false, errorMessage: 'Desktop panel launcher is unavailable.' };
    }
    try {
      const opened = await openFn(fullPanelId, false);
      if (!opened) {
        return {
          ok: false,
          errorMessage: 'Panel could not be opened. Ensure the plugin is enabled and registered.',
        };
      }
      return { ok: true, errorMessage: null };
    } catch (err) {
      return {
        ok: false,
        errorMessage:
          err instanceof Error && err.message
            ? `Failed to open plugin panel: ${err.message}`
            : 'Failed to open plugin panel.',
      };
    }
  }
  const url = `/?panel=${encodeURIComponent(fullPanelId)}`;
  try {
    const opener = opts.openBrowserWindow ?? ((u: string) => window.open(u, '_blank', 'noopener,noreferrer'));
    opener(url);
    return { ok: true, errorMessage: null };
  } catch (err) {
    return {
      ok: false,
      errorMessage:
        err instanceof Error && err.message
          ? `Failed to open plugin panel: ${err.message}`
          : 'Failed to open plugin panel.',
    };
  }
}

export interface PluginStoreCatalogEntry {
  id: string;
  repo: string;
  repoUrl: string;
  name: string;
  description: string;
  author: string;
  latestVersion: string | null;
  releaseTag: string | null;
  releaseNotes: string;
  releaseDateIso: string | null;
  minApiVersion: string;
  apiCompatible: boolean;
  supportedPlatforms: Array<'windows' | 'macos' | 'linux'>;
  desktopOnly: true;
  supportedOnCurrentPlatform: boolean;
  downloadUrl: string | null;
  sha256Url: string | null;
  packageSizeBytes: number | null;
  installed: boolean;
  installedVersion: string | null;
  enabled: boolean;
  hasRollback: boolean;
  updateAvailable: boolean;
  fetchError: string | null;
}

export interface PluginStoreCatalogResponse {
  ok: boolean;
  catalog: PluginStoreCatalogEntry[];
  cached: boolean;
  fetchedAtIso: string | null;
  hostApiVersion: string;
  hostPlatform: string;
  rateLimited: boolean;
  offlineOrUnavailable: boolean;
  errorMessage: string | null;
}

export async function fetchPluginStoreCatalog(
  apiBase: string,
  opts: { forceRefresh?: boolean; fetchImpl?: FetchLike } = {}
): Promise<PluginStoreCatalogResponse> {
  const base = (apiBase || '').replace(/\/$/, '');
  const query = opts.forceRefresh ? '?refresh=1' : '';
  const url = `${base}/api/plugins/store/catalog${query}`;
  const fetcher: FetchLike = opts.fetchImpl ?? ((u, init) => apiFetch(u, init));
  try {
    const res = await fetcher(url);
    const data = (await res.json()) as Partial<PluginStoreCatalogResponse> & { error?: string };
    if (!res.ok) {
      return {
        ok: false,
        catalog: [],
        cached: false,
        fetchedAtIso: null,
        hostApiVersion: '2.0.0',
        hostPlatform: 'windows',
        rateLimited: res.status === 429,
        offlineOrUnavailable: true,
        errorMessage: data.error || `Catalog request failed (HTTP ${res.status})`,
      };
    }
    return {
      ok: true,
      catalog: Array.isArray(data.catalog) ? data.catalog : [],
      cached: Boolean(data.cached),
      fetchedAtIso: data.fetchedAtIso ?? null,
      hostApiVersion: data.hostApiVersion ?? '2.0.0',
      hostPlatform: data.hostPlatform ?? 'windows',
      rateLimited: Boolean(data.rateLimited),
      offlineOrUnavailable: Boolean(data.offlineOrUnavailable),
      errorMessage: (data as { error?: string | null }).error ?? null,
    };
  } catch (err) {
    return {
      ok: false,
      catalog: [],
      cached: false,
      fetchedAtIso: null,
      hostApiVersion: '2.0.0',
      hostPlatform: 'windows',
      rateLimited: false,
      offlineOrUnavailable: true,
      errorMessage: err instanceof Error ? err.message : 'GitHub plugin catalog unreachable',
    };
  }
}

export async function installOrUpdateFromStore(
  apiBase: string,
  pluginId: string,
  fetchImpl?: FetchLike
): Promise<{
  ok: boolean;
  plugin: InstalledPluginSummary | null;
  sha256: string | null;
  updated: boolean;
  errorMessage: string | null;
}> {
  const base = (apiBase || '').replace(/\/$/, '');
  const url = `${base}/api/plugins/store/install`;
  const fetcher: FetchLike = fetchImpl ?? ((u, init) => apiFetch(u, init));
  try {
    const res = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pluginId }),
    });
    const data = (await res.json()) as {
      success?: boolean;
      plugin?: InstalledPluginSummary;
      sha256?: string;
      updated?: boolean;
      error?: string;
    };
    if (!res.ok || !data.plugin) {
      return {
        ok: false,
        plugin: null,
        sha256: null,
        updated: false,
        errorMessage: data.error || `Store install failed (HTTP ${res.status})`,
      };
    }
    return {
      ok: true,
      plugin: data.plugin,
      sha256: data.sha256 ?? null,
      updated: Boolean(data.updated),
      errorMessage: null,
    };
  } catch (err) {
    return {
      ok: false,
      plugin: null,
      sha256: null,
      updated: false,
      errorMessage: err instanceof Error ? err.message : 'Store install request failed',
    };
  }
}

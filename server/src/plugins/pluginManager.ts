import fs from 'node:fs';
import path from 'node:path';
import {
  validatePluginManifestV2,
  type PluginManifestV2,
  type PluginSettingDefinition,
} from './pluginManifest.js';
import {
  validateDeclarativePanelDefinition,
  type DeclarativePanelDefinition,
} from './declarativePanel.js';
import {
  FORBIDDEN_SANDBOX_EXTENSIONS,
  MAX_SANDBOX_ASSET_BYTES,
  MAX_SANDBOX_IFRAMES_PER_PLUGIN,
  MAX_SANDBOX_TOTAL_BYTES,
  buildSandboxCspPolicy,
  validateSandboxedHtmlContent,
} from './sandboxedPanel.js';
import {
  buildPluginPanelId,
  getPanelDefinition,
  isValidPluginPanelId,
  registerPluginPanel,
  unregisterPluginPanels,
} from './panelRegistry.js';
import {
  PluginStore,
  validatePluginId,
  type PluginLifecycleStatus,
  type StoredPluginRecord,
} from './pluginStore.js';
import { extractSafeZipToDir, sha256Hex } from './safeZip.js';

export const HOST_PLUGIN_API_VERSION = '2.0.0';
export const MAX_PLUGIN_LOG_ENTRIES = 200;
export const MAX_RETURNED_LOG_ENTRIES = 100;
export const MAX_LOG_MESSAGE_CHARS = 500;
export const MAX_LOGS_RESPONSE_BYTES = 32 * 1024;

export type PluginLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface PluginLogEntry {
  tsIso: string;
  level: PluginLogLevel;
  category?: string;
  message: string;
}

const VALID_LOG_LEVELS = new Set<PluginLogLevel>(['debug', 'info', 'warn', 'error']);

export function sanitizePluginLogMessage(raw: unknown): string {
  if (typeof raw !== 'string') {
    if (raw === null || raw === undefined) return '[empty log entry]';
    try {
      raw = JSON.stringify(raw);
    } catch {
      return '[malformed log entry]';
    }
  }
  let text = String(raw)
    // Strip control characters except tab/space
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    // Strip stack trace frames
    .replace(/\s+at\s+[^\r\n]+?\([^)]*:\d+:\d+\)/g, ' [stack redacted]')
    .replace(/(^|\n)\s*at\s+[^\r\n]+/g, '$1[stack redacted]')
    // Redact Bearer / Basic Authorization headers (including URL-encoded spaces)
    .replace(
      /(authorization\s*(?:[:=]|%3[ad])\s*(?:bearer|basic)(?:\s+|%20))[^\s,;'"`&]+/gi,
      '$1[REDACTED]'
    )
    .replace(/\b(Bearer|Basic)(?:\s+|%20)[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]')
    // Redact FS custom auth headers & sensitive key/value / query-param pairs (raw or URL-encoded)
    .replace(
      /(X-FS-(?:Host|Pair|Obs)-Token\s*(?:[:=]|%3[ad])\s*)[^\s,;'"`&]+/gi,
      '$1[REDACTED]'
    )
    .replace(
      /\b(hostToken|pairToken|obsToken|access_token|refresh_token|apiKey|api_key|secret|password|passwd|sessionId|session_id|token)\s*([:=]|%3[ad])\s*("[^"]*"|'[^']*'|[^\s,;&"']+)/gi,
      '$1$2[REDACTED]'
    )
    // Redact private Net-Connect room codes
    .replace(
      /\b(roomCode|room_code|room)\s*([:=]|\s+)\s*("[^"]*"|'[^']*'|#[A-Za-z0-9_-]{3,}|[A-Z0-9]{4,16})\b/gi,
      '$1$2[REDACTED_ROOM]'
    )
    // Redact Windows & Unix filesystem paths
    .replace(/[A-Za-z]:\\(?:[^\s"'<>|*?\r\n]+\\?)+/g, '[REDACTED_PATH]')
    .replace(/\/(?:Users|home|var|tmp|etc|opt|srv|app|mnt|proc)(?:\/[^\s"'<>|\r\n]+)+/g, '[REDACTED_PATH]')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '[empty log entry]';
  const suffix = '... [truncated]';
  if (text.length > MAX_LOG_MESSAGE_CHARS) {
    text = `${text.slice(0, MAX_LOG_MESSAGE_CHARS - suffix.length)}${suffix}`;
  }
  return text;
}

export function sanitizePluginLogEntry(raw: unknown): PluginLogEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const tsIso =
    typeof obj.tsIso === 'string' && !Number.isNaN(Date.parse(obj.tsIso))
      ? obj.tsIso
      : '';
  const level: PluginLogLevel =
    typeof obj.level === 'string' && VALID_LOG_LEVELS.has(obj.level as PluginLogLevel)
      ? (obj.level as PluginLogLevel)
      : 'info';
  const category =
    typeof obj.category === 'string' && obj.category.trim()
      ? obj.category.trim().slice(0, 32)
      : 'lifecycle';
  const message = sanitizePluginLogMessage(obj.message);
  return { tsIso, level, category, message };
}

export function sanitizePluginLogs(
  entries: unknown[],
  requestedLimit?: number
): { logs: PluginLogEntry[]; truncated: boolean } {
  const maxLimit =
    typeof requestedLimit === 'number' && Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(MAX_RETURNED_LOG_ENTRIES, Math.floor(requestedLimit)))
      : MAX_RETURNED_LOG_ENTRIES;

  if (!Array.isArray(entries) || entries.length === 0) {
    return { logs: [], truncated: false };
  }

  let truncated = entries.length > maxLimit;
  const sliced = entries.slice(-maxLimit);
  const sanitized: PluginLogEntry[] = [];
  for (const item of sliced) {
    const clean = sanitizePluginLogEntry(item);
    if (clean) {
      sanitized.push(clean);
    } else {
      sanitized.push({
        tsIso: '',
        level: 'warn',
        category: 'system',
        message: '[malformed log entry]',
      });
    }
  }

  // Enforce bounded total serialized response size (including outer JSON wrapper)
  while (
    sanitized.length > 0 &&
    Buffer.byteLength(
      JSON.stringify({ pluginId: 'x'.repeat(64), logs: sanitized, truncated: true }),
      'utf8'
    ) > MAX_LOGS_RESPONSE_BYTES
  ) {
    sanitized.shift();
    truncated = true;
  }

  return { logs: sanitized, truncated };
}

export const MAX_DIAGNOSTICS_JSON_BYTES = 256 * 1024;
export const MAX_DIAGNOSTICS_LOG_ENTRIES = 50;
export const MAX_DIAGNOSTICS_STRING_CHARS = 500;
export const MAX_DIAGNOSTICS_DEPTH = 6;
export const MAX_DIAGNOSTICS_ARRAY_ITEMS = 100;

export function sanitizeDiagnosticsValue(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>()
): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    if (!value.trim()) return '';
    const cleaned = sanitizePluginLogMessage(value);
    return cleaned.length > MAX_DIAGNOSTICS_STRING_CHARS
      ? `${cleaned.slice(0, MAX_DIAGNOSTICS_STRING_CHARS - 15)}... [truncated]`
      : cleaned;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[omitted: circular reference]';
    if (depth >= MAX_DIAGNOSTICS_DEPTH) {
      return '[omitted: max depth exceeded]';
    }
    seen.add(value);
    try {
      return value
        .slice(0, MAX_DIAGNOSTICS_ARRAY_ITEMS)
        .map((item) => sanitizeDiagnosticsValue(item, depth + 1, seen));
    } finally {
      seen.delete(value);
    }
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return '[omitted: circular reference]';
    if (depth >= MAX_DIAGNOSTICS_DEPTH) {
      return '[omitted: max depth exceeded]';
    }
    seen.add(value);
    try {
      const out: Record<string, unknown> = {};
      const entries = Object.entries(value as Record<string, unknown>).slice(
        0,
        MAX_DIAGNOSTICS_ARRAY_ITEMS
      );
      for (const [k, v] of entries) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (typeof v === 'function' || typeof v === 'symbol') continue;
        const cleanKey = k.slice(0, 64);
        out[cleanKey] = sanitizeDiagnosticsValue(v, depth + 1, seen);
      }
      return out;
    } finally {
      seen.delete(value);
    }
  }
  return null;
}

export interface PluginDiagnosticsReport {
  reportSchemaVersion: 1;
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
    status: PluginLifecycleStatus;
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
    declarativePanels: Array<{
      id: string;
      title: string;
      dockLabel: string;
      category?: string;
      width: number;
      height: number;
    }> | null;
    sandboxedUiPanels: Array<{
      id: string;
      title: string;
      dockLabel: string;
      category?: string;
      width: number;
      height: number;
    }> | null;
    wasmCompute: {
      entry: string;
      exportName?: string;
      hasLatestOutput: boolean;
    } | null;
  };
  dependencies: Record<string, string>;
  settingsSchema: Array<{
    key: string;
    type: string;
    label: string;
    description?: string;
  }>;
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

export interface ManagedPluginStatus {
  id: string;
  name: string;
  description: string;
  author: string;
  version: string;
  apiVersion: string;
  hostApiVersion: string;
  apiCompatible: boolean;
  tier: string;
  enabled: boolean;
  status: PluginLifecycleStatus;
  errorMessage: string | null;
  hasRollback: boolean;
  platforms: PluginManifestV2['platforms'];
  requestedPermissions: string[];
  grantedPermissions: string[];
  networkAllowlist: string[];
  dependencies: Record<string, string>;
  panels: PluginManifestV2['panels'];
  compute: { entry: string; exportName?: string } | null;
  settingsSchema: PluginSettingDefinition[];
  settings: Record<string, boolean | number | string>;
  installedAtIso: string;
  updatedAtIso: string;
}

export interface InstallOptions {
  allowUpdate?: boolean;
  /** Internal test hook to simulate activation failure after staging validation. */
  onBeforeActivate?: (pluginId: string) => Promise<void> | void;
}

export interface PluginManagerOptions {
  renameSync?: (oldPath: string, newPath: string) => void;
}

function parseSemverTuple(ver: string): [number, number, number] | null {
  const m = ver.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function compareSemver(a: [number, number, number], b: [number, number, number]): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

export function isSemverCompatible(rangeExpr: string, actualVersion: string): boolean {
  const actual = parseSemverTuple(actualVersion);
  if (!actual) return false;
  const trimmed = rangeExpr.trim();
  if (trimmed.startsWith('^')) {
    const req = parseSemverTuple(trimmed.slice(1));
    if (!req) return false;
    if (req[0] === 0) {
      return actual[0] === 0 && actual[1] === req[1] && actual[2] >= req[2];
    }
    return actual[0] === req[0] && compareSemver(actual, req) >= 0;
  }
  if (trimmed.startsWith('~')) {
    const req = parseSemverTuple(trimmed.slice(1));
    if (!req) return false;
    return actual[0] === req[0] && actual[1] === req[1] && actual[2] >= req[2];
  }
  if (trimmed.startsWith('>=')) {
    const req = parseSemverTuple(trimmed.slice(2));
    return req ? compareSemver(actual, req) >= 0 : false;
  }
  if (trimmed.startsWith('=')) {
    const req = parseSemverTuple(trimmed.slice(1));
    return req ? compareSemver(actual, req) === 0 : false;
  }
  const req = parseSemverTuple(trimmed);
  return req ? compareSemver(actual, req) === 0 : false;
}

export class PluginManager {
  public readonly pluginsDir: string;
  private readonly stagingDir: string;
  private readonly inFlight = new Set<string>();
  private readonly logs = new Map<string, PluginLogEntry[]>();
  private readonly renameFn: (oldPath: string, newPath: string) => void;
  private onDependentBlocked?: (pluginId: string) => void;

  constructor(
    public readonly store: PluginStore,
    dataDir?: string,
    options?: PluginManagerOptions
  ) {
    const baseDir = dataDir || path.dirname(store.dbPath);
    this.pluginsDir = path.join(baseDir, 'plugins');
    this.stagingDir = path.join(this.pluginsDir, '.staging');
    this.renameFn = options?.renameSync ?? fs.renameSync;
    fs.mkdirSync(this.pluginsDir, { recursive: true });
    fs.mkdirSync(this.stagingDir, { recursive: true });
  }

  private renameWithRetrySync(oldPath: string, newPath: string, maxAttempts = 5): void {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        this.renameFn(oldPath, newPath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if ((code !== 'EPERM' && code !== 'EBUSY') || attempt === maxAttempts) {
          throw err;
        }
        // Short bounded spin/wait for transient Windows AV/indexer locks
        const until = Date.now() + attempt * 15;
        while (Date.now() < until) {
          // bounded busy wait <= 75ms total
        }
      }
    }
    throw lastErr;
  }

  private appendLog(
    pluginId: string,
    level: PluginLogEntry['level'],
    message: string,
    category = 'lifecycle'
  ): void {
    const list = this.logs.get(pluginId) ?? [];
    list.push({
      tsIso: new Date().toISOString(),
      level,
      category,
      message: sanitizePluginLogMessage(message),
    });
    if (list.length > MAX_PLUGIN_LOG_ENTRIES) {
      list.splice(0, list.length - MAX_PLUGIN_LOG_ENTRIES);
    }
    this.logs.set(pluginId, list);
  }

  public getLogs(pluginId: string): PluginLogEntry[] {
    validatePluginId(pluginId);
    const raw = this.logs.get(pluginId);
    if (!Array.isArray(raw)) return [];
    return raw
      .slice(-MAX_PLUGIN_LOG_ENTRIES)
      .map((item) => sanitizePluginLogEntry(item) ?? { tsIso: '', level: 'warn', category: 'system', message: '[malformed log entry]' });
  }

  public getBoundedLogs(
    pluginId: string,
    limit = MAX_RETURNED_LOG_ENTRIES
  ): { logs: PluginLogEntry[]; truncated: boolean } {
    validatePluginId(pluginId);
    const raw = this.logs.get(pluginId);
    if (!Array.isArray(raw)) return { logs: [], truncated: false };
    const clamped =
      typeof limit === 'number' && Number.isFinite(limit)
        ? Math.max(1, Math.min(MAX_RETURNED_LOG_ENTRIES, Math.floor(limit)))
        : MAX_RETURNED_LOG_ENTRIES;
    return sanitizePluginLogs(raw, clamped);
  }

  private getPluginRoot(pluginId: string): string {
    validatePluginId(pluginId);
    return path.join(this.pluginsDir, pluginId);
  }

  public getCurrentDir(pluginId: string): string {
    return path.join(this.getPluginRoot(pluginId), 'current');
  }

  private getPreviousDir(pluginId: string): string {
    return path.join(this.getPluginRoot(pluginId), 'previous');
  }

  private async withPluginLock<T>(pluginId: string, opName: string, fn: () => Promise<T>): Promise<T> {
    if (this.inFlight.has(pluginId)) {
      throw new Error(`Concurrent lifecycle operation rejected for ${pluginId} (${opName})`);
    }
    this.inFlight.add(pluginId);
    try {
      return await fn();
    } finally {
      this.inFlight.delete(pluginId);
    }
  }

  private cleanupStaging(): void {
    if (!fs.existsSync(this.stagingDir)) return;
    for (const entry of fs.readdirSync(this.stagingDir)) {
      fs.rmSync(path.join(this.stagingDir, entry), { recursive: true, force: true });
    }
  }

  private readManifestFromDir(dir: string): {
    ok: boolean;
    manifest?: PluginManifestV2;
    rawJson?: string;
    error?: string;
  } {
    const manifestPath = path.join(dir, 'fshud-plugin.json');
    if (!fs.existsSync(manifestPath)) {
      return { ok: false, error: 'Missing fshud-plugin.json' };
    }
    let rawJson: string;
    let parsed: unknown;
    try {
      rawJson = fs.readFileSync(manifestPath, 'utf8');
      parsed = JSON.parse(rawJson);
    } catch (err) {
      return {
        ok: false,
        error: `Malformed fshud-plugin.json: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const validation = validatePluginManifestV2(parsed);
    if (!validation.valid || !validation.manifest) {
      return { ok: false, error: validation.errors.join('; ') };
    }
    return { ok: true, manifest: validation.manifest, rawJson };
  }

  private checkDependencies(
    manifest: PluginManifestV2,
    visiting: Set<string> = new Set([manifest.id])
  ): { ok: boolean; error?: string } {
    const deps = manifest.dependencies ?? {};
    for (const [depId, depRange] of Object.entries(deps)) {
      if (visiting.has(depId)) {
        return { ok: false, error: `Circular dependency detected: ${[...visiting, depId].join(' -> ')}` };
      }
      const depRec = this.store.getPlugin(depId);
      if (!depRec || !depRec.enabled || depRec.status !== 'enabled') {
        return { ok: false, error: `Missing or disabled dependency: ${depId} (${depRange})` };
      }
      if (!isSemverCompatible(depRange, depRec.version)) {
        return {
          ok: false,
          error: `Incompatible dependency version for ${depId}: installed ${depRec.version}, requires ${depRange}`,
        };
      }
      const depManifest = this.parseStoredManifest(depRec);
      if (depManifest) {
        const nextVisiting = new Set(visiting);
        nextVisiting.add(depId);
        const transitive = this.checkDependencies(depManifest, nextVisiting);
        if (!transitive.ok) {
          return transitive;
        }
      }
    }
    return { ok: true };
  }

  public setOnDependentBlocked(cb: (pluginId: string) => void): void {
    this.onDependentBlocked = cb;
  }

  private reconcileDependents(): void {
    let changed = true;
    while (changed) {
      changed = false;
      for (const rec of this.store.listPlugins()) {
        if (!rec.enabled || rec.status !== 'enabled') continue;
        const manifest = this.parseStoredManifest(rec);
        if (!manifest) continue;
        const depCheck = this.checkDependencies(manifest);
        if (!depCheck.ok) {
          this.store.updatePluginState(rec.id, {
            enabled: false,
            status: 'blocked',
            errorMessage: depCheck.error || 'Dependency no longer satisfied',
          });
          unregisterPluginPanels(rec.id);
          this.onDependentBlocked?.(rec.id);
          this.appendLog(rec.id, 'warn', depCheck.error || 'Dependency no longer satisfied');
          changed = true;
        }
      }
    }
  }

  /**
   * Cleans interrupted staging directories, recovers interrupted swaps if `previous/`
   * exists without `current/`, and validates all installed plugins without crashing startup.
   */
  public discover(): ManagedPluginStatus[] {
    this.cleanupStaging();
    if (!fs.existsSync(this.pluginsDir)) {
      return [];
    }

    const dirEntries = fs.readdirSync(this.pluginsDir, { withFileTypes: true });
    for (const entry of dirEntries) {
      if (!entry.isDirectory() || entry.name === '.staging') continue;

      const dirName = entry.name;
      try {
        validatePluginId(dirName);
      } catch {
        // Ignore invalid directory names safely without crashing startup
        continue;
      }

      const currentDir = this.getCurrentDir(dirName);
      const previousDir = this.getPreviousDir(dirName);

      // Recover interrupted update where previous/ was preserved and current/ is missing
      if (!fs.existsSync(currentDir) && fs.existsSync(previousDir)) {
        this.renameWithRetrySync(previousDir, currentDir);
        this.appendLog(dirName, 'warn', 'Recovered interrupted installation from previous version');
      }

      if (!fs.existsSync(currentDir)) {
        continue;
      }

      const loaded = this.readManifestFromDir(currentDir);
      if (!loaded.ok || !loaded.manifest || !loaded.rawJson) {
        const existing = this.store.getPlugin(dirName);
        const errMsg = loaded.error || 'Invalid plugin manifest';
        if (existing) {
          this.store.updatePluginState(dirName, {
            enabled: false,
            status: 'error',
            errorMessage: errMsg,
          });
        } else {
          this.store.registerPlugin({
            id: dirName,
            name: dirName,
            version: '0.0.0',
            apiVersion: '0.0.0',
            tier: 'declarative',
            manifestJson: '{}',
            enabled: false,
            status: 'error',
            errorMessage: errMsg,
          });
        }
        this.appendLog(dirName, 'error', errMsg);
        continue;
      }

      const manifest = loaded.manifest;
      if (manifest.id !== dirName) {
        const errMsg = `Plugin directory "${dirName}" does not match manifest id "${manifest.id}"`;
        this.store.registerPlugin({
          id: dirName,
          name: manifest.name,
          version: manifest.version,
          apiVersion: manifest.apiVersion,
          tier: manifest.tier,
          manifestJson: loaded.rawJson,
          enabled: false,
          status: 'error',
          errorMessage: errMsg,
        });
        this.appendLog(dirName, 'error', errMsg);
        continue;
      }

      if (!isSemverCompatible(manifest.apiVersion, HOST_PLUGIN_API_VERSION)) {
        const errMsg = `Incompatible apiVersion "${manifest.apiVersion}" (host is ${HOST_PLUGIN_API_VERSION})`;
        this.store.registerPlugin({
          id: manifest.id,
          name: manifest.name,
          version: manifest.version,
          apiVersion: manifest.apiVersion,
          tier: manifest.tier,
          manifestJson: loaded.rawJson,
          enabled: false,
          status: 'blocked',
          errorMessage: errMsg,
        });
        this.appendLog(manifest.id, 'warn', errMsg);
        continue;
      }

      const prevRecord = this.store.getPlugin(manifest.id);
      const wantEnabled = prevRecord ? prevRecord.enabled : false;
      this.store.registerPlugin({
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        apiVersion: manifest.apiVersion,
        tier: manifest.tier,
        manifestJson: loaded.rawJson,
        enabled: wantEnabled,
        status: wantEnabled ? 'enabled' : 'disabled',
        errorMessage: null,
      });
    }

    // Second pass: verify dependency, permission, and declarative panel readiness for enabled plugins
    for (const rec of this.store.listPlugins()) {
      if (!rec.enabled || rec.status === 'error' || rec.status === 'blocked') {
        unregisterPluginPanels(rec.id);
        continue;
      }
      const manifest = this.parseStoredManifest(rec);
      if (!manifest) {
        unregisterPluginPanels(rec.id);
        continue;
      }

      const depCheck = this.checkDependencies(manifest);
      if (!depCheck.ok) {
        this.store.updatePluginState(rec.id, {
          enabled: false,
          status: 'blocked',
          errorMessage: depCheck.error || 'Unmet dependencies',
        });
        unregisterPluginPanels(rec.id);
        this.appendLog(rec.id, 'warn', depCheck.error || 'Unmet dependencies');
        continue;
      }

      const missingPerms = manifest.permissions.filter((p) => !this.store.hasPermission(rec.id, p));
      if (missingPerms.length > 0) {
        const errMsg = `Missing granted permissions: ${missingPerms.join(', ')}`;
        this.store.updatePluginState(rec.id, {
          enabled: false,
          status: 'blocked',
          errorMessage: errMsg,
        });
        unregisterPluginPanels(rec.id);
        this.appendLog(rec.id, 'warn', errMsg);
        continue;
      }

      if (manifest.tier === 'declarative') {
        const decl = this.loadAndRegisterDeclarativePanels(manifest);
        if (!decl.ok) {
          this.store.updatePluginState(rec.id, {
            enabled: false,
            status: 'error',
            errorMessage: decl.error || 'Invalid declarative panel definition',
          });
          unregisterPluginPanels(rec.id);
          this.appendLog(rec.id, 'error', decl.error || 'Invalid declarative panel definition');
        }
      } else if (manifest.tier === 'sandboxed-ui') {
        const sb = this.loadAndRegisterSandboxedPanels(manifest);
        if (!sb.ok) {
          this.store.updatePluginState(rec.id, {
            enabled: false,
            status: 'error',
            errorMessage: sb.error || 'Invalid sandboxed UI panel',
          });
          unregisterPluginPanels(rec.id);
          this.appendLog(rec.id, 'error', sb.error || 'Invalid sandboxed UI panel');
        }
      } else if (manifest.tier === 'worker') {
        const w = this.validateWorkerWasmPackage(manifest);
        if (!w.ok) {
          this.store.updatePluginState(rec.id, {
            enabled: false,
            status: 'error',
            errorMessage: w.error || 'Invalid WASM compute package',
          });
          unregisterPluginPanels(rec.id);
          this.appendLog(rec.id, 'error', w.error || 'Invalid WASM compute package');
        }
      }
    }

    return this.listStatuses();
  }

  public async installFromZipBuffer(
    zipBuffer: Buffer,
    options: InstallOptions = {}
  ): Promise<ManagedPluginStatus> {
    const stageSubdir = path.join(
      this.stagingDir,
      `pkg-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
    );
    let pluginIdForLock: string | null = null;

    try {
      extractSafeZipToDir(zipBuffer, stageSubdir);
      const loaded = this.readManifestFromDir(stageSubdir);
      if (!loaded.ok || !loaded.manifest || !loaded.rawJson) {
        throw new Error(loaded.error || 'Invalid plugin manifest');
      }
      const manifest = loaded.manifest;
      validatePluginId(manifest.id);
      pluginIdForLock = manifest.id;

      if (!isSemverCompatible(manifest.apiVersion, HOST_PLUGIN_API_VERSION)) {
        throw new Error(
          `Unsupported apiVersion "${manifest.apiVersion}" (host is ${HOST_PLUGIN_API_VERSION})`
        );
      }

      if (manifest.integrity?.sha256) {
        const actualHash = sha256Hex(zipBuffer);
        if (actualHash.toLowerCase() !== manifest.integrity.sha256.toLowerCase()) {
          throw new Error(
            `Package integrity mismatch: expected ${manifest.integrity.sha256}, got ${actualHash}`
          );
        }
      }

      return await this.withPluginLock(manifest.id, options.allowUpdate ? 'update' : 'install', async () => {
        const existing = this.store.getPlugin(manifest.id);
        const pluginRoot = this.getPluginRoot(manifest.id);
        const currentDir = this.getCurrentDir(manifest.id);
        const previousDir = this.getPreviousDir(manifest.id);

        if (existing && !options.allowUpdate) {
          throw new Error(`Plugin "${manifest.id}" is already installed`);
        }
        if (!existing) {
          this.logs.delete(manifest.id);
        }

        fs.mkdirSync(pluginRoot, { recursive: true });
        const hadCurrent = fs.existsSync(currentDir);
        let movedCurrentToBackup = false;
        const tempPrevDir = path.join(pluginRoot, `previous-tmp-${Date.now()}`);
        let hadOldPrev = false;

        try {
          if (hadCurrent) {
            if (fs.existsSync(previousDir)) {
              this.renameWithRetrySync(previousDir, tempPrevDir);
              hadOldPrev = true;
            }
            this.renameWithRetrySync(currentDir, previousDir);
            movedCurrentToBackup = true;
          }

          this.renameWithRetrySync(stageSubdir, currentDir);

          if (options.onBeforeActivate) {
            await options.onBeforeActivate(manifest.id);
          }

          // Prune any previously granted permissions no longer requested by the new manifest
          if (existing) {
            for (const grantedPerm of this.store.listGrantedPermissions(manifest.id)) {
              if (!manifest.permissions.includes(grantedPerm as PluginManifestV2['permissions'][number])) {
                this.store.revokePermission(manifest.id, grantedPerm);
              }
            }
          }

          const missingPerms = manifest.permissions.filter(
            (p) => !this.store.hasPermission(manifest.id, p)
          );
          const canStayEnabled = Boolean(existing?.enabled) && missingPerms.length === 0;
          const nextStatus: PluginLifecycleStatus = canStayEnabled
            ? 'enabled'
            : existing?.enabled && missingPerms.length > 0
              ? 'blocked'
              : existing
                ? 'disabled'
                : 'installed';
          const permErr =
            existing?.enabled && missingPerms.length > 0
              ? `Update requires new permission grants: ${missingPerms.join(', ')}`
              : null;

          this.store.registerPlugin({
            id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            apiVersion: manifest.apiVersion,
            tier: manifest.tier,
            manifestJson: loaded.rawJson!,
            enabled: canStayEnabled,
            status: nextStatus,
            errorMessage: permErr,
          });

          if (hadOldPrev && fs.existsSync(tempPrevDir)) {
            fs.rmSync(tempPrevDir, { recursive: true, force: true });
          }

          if (options.allowUpdate) {
            this.reconcileDependents();
          }

          this.appendLog(
            manifest.id,
            permErr ? 'warn' : 'info',
            permErr
              ? `Updated to ${manifest.version} (blocked pending permissions: ${missingPerms.join(', ')})`
              : `${options.allowUpdate ? 'Updated' : 'Installed'} version ${manifest.version}`
          );
          return this.getStatus(manifest.id)!;
        } catch (err) {
          // Rollback filesystem & keep PluginStore untouched
          try {
            if (fs.existsSync(currentDir)) {
              fs.rmSync(currentDir, { recursive: true, force: true });
            }
            if (movedCurrentToBackup && fs.existsSync(previousDir)) {
              this.renameWithRetrySync(previousDir, currentDir);
            }
            if (hadOldPrev && fs.existsSync(tempPrevDir) && !fs.existsSync(previousDir)) {
              this.renameWithRetrySync(tempPrevDir, previousDir);
            }
          } catch (rollbackErr) {
            this.appendLog(
              manifest.id,
              'error',
              `Rollback recovery failed: ${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}`
            );
          }
          const msg = err instanceof Error ? err.message : String(err);
          this.appendLog(manifest.id, 'error', `Install/update failed and rolled back: ${msg}`);
          throw err;
        }
      });
    } finally {
      if (fs.existsSync(stageSubdir)) {
        fs.rmSync(stageSubdir, { recursive: true, force: true });
      }
      if (pluginIdForLock) {
        // Lock released by withPluginLock
      }
    }
  }

  public async updateFromZipBuffer(
    zipBuffer: Buffer,
    options: Omit<InstallOptions, 'allowUpdate'> = {}
  ): Promise<ManagedPluginStatus> {
    return this.installFromZipBuffer(zipBuffer, { ...options, allowUpdate: true });
  }

  public async enable(pluginId: string): Promise<ManagedPluginStatus> {
    validatePluginId(pluginId);
    return this.withPluginLock(pluginId, 'enable', async () => {
      const rec = this.store.getPlugin(pluginId);
      if (!rec) {
        throw new Error(`Plugin not found: ${pluginId}`);
      }
      const loaded = this.readManifestFromDir(this.getCurrentDir(pluginId));
      if (!loaded.ok || !loaded.manifest) {
        const errMsg = loaded.error || 'Invalid plugin manifest';
        this.store.updatePluginState(pluginId, { enabled: false, status: 'error', errorMessage: errMsg });
        throw new Error(errMsg);
      }
      const manifest = loaded.manifest;
      if (!isSemverCompatible(manifest.apiVersion, HOST_PLUGIN_API_VERSION)) {
        const errMsg = `Incompatible apiVersion "${manifest.apiVersion}"`;
        this.store.updatePluginState(pluginId, { enabled: false, status: 'blocked', errorMessage: errMsg });
        throw new Error(errMsg);
      }
      const depCheck = this.checkDependencies(manifest);
      if (!depCheck.ok) {
        this.store.updatePluginState(pluginId, {
          enabled: false,
          status: 'blocked',
          errorMessage: depCheck.error || 'Missing dependencies',
        });
        throw new Error(depCheck.error);
      }
      const missingPerms = manifest.permissions.filter((p) => !this.store.hasPermission(pluginId, p));
      if (missingPerms.length > 0) {
        const errMsg = `Cannot enable plugin without granted permissions: ${missingPerms.join(', ')}`;
        this.store.updatePluginState(pluginId, { enabled: false, status: 'blocked', errorMessage: errMsg });
        throw new Error(errMsg);
      }

      if (manifest.tier === 'declarative') {
        const decl = this.loadAndRegisterDeclarativePanels(manifest);
        if (!decl.ok) {
          this.store.updatePluginState(pluginId, {
            enabled: false,
            status: 'error',
            errorMessage: decl.error || 'Invalid declarative panel definition',
          });
          unregisterPluginPanels(pluginId);
          throw new Error(decl.error || 'Invalid declarative panel definition');
        }
      } else if (manifest.tier === 'sandboxed-ui') {
        const sb = this.loadAndRegisterSandboxedPanels(manifest);
        if (!sb.ok) {
          this.store.updatePluginState(pluginId, {
            enabled: false,
            status: 'error',
            errorMessage: sb.error || 'Invalid sandboxed UI panel',
          });
          unregisterPluginPanels(pluginId);
          throw new Error(sb.error || 'Invalid sandboxed UI panel');
        }
      } else if (manifest.tier === 'worker') {
        const w = this.validateWorkerWasmPackage(manifest);
        if (!w.ok) {
          this.store.updatePluginState(pluginId, {
            enabled: false,
            status: 'error',
            errorMessage: w.error || 'Invalid WASM compute package',
          });
          unregisterPluginPanels(pluginId);
          throw new Error(w.error || 'Invalid WASM compute package');
        }
      }

      this.store.updatePluginState(pluginId, { enabled: true, status: 'enabled', errorMessage: null });
      this.appendLog(pluginId, 'info', 'Plugin enabled');
      return this.getStatus(pluginId)!;
    });
  }

  public async disable(pluginId: string): Promise<ManagedPluginStatus> {
    validatePluginId(pluginId);
    return this.withPluginLock(pluginId, 'disable', async () => {
      const rec = this.store.getPlugin(pluginId);
      if (!rec) {
        throw new Error(`Plugin not found: ${pluginId}`);
      }
      this.store.updatePluginState(pluginId, { enabled: false, status: 'disabled', errorMessage: null });
      unregisterPluginPanels(pluginId);
      this.reconcileDependents();
      this.appendLog(pluginId, 'info', 'Plugin disabled');
      return this.getStatus(pluginId)!;
    });
  }

  public async applyPermissionChanges(
    pluginId: string,
    opts: {
      grant?: string[];
      revoke?: string[];
      onRevoked?: (revokedPerms: string[]) => void;
    }
  ): Promise<ManagedPluginStatus> {
    validatePluginId(pluginId);
    const grantList = Array.isArray(opts.grant) ? Array.from(new Set(opts.grant)) : [];
    const revokeList = Array.isArray(opts.revoke) ? Array.from(new Set(opts.revoke)) : [];

    return this.withPluginLock(pluginId, 'permissions', async () => {
      const status = this.getStatus(pluginId);
      if (!status) {
        const err = new Error(`Plugin not found: ${pluginId}`);
        (err as Error & { statusCode?: number }).statusCode = 404;
        throw err;
      }
      for (const perm of grantList) {
        if (!status.requestedPermissions.includes(perm)) {
          throw new Error(`Permission "${perm}" is not requested by plugin "${pluginId}"`);
        }
      }
      for (const perm of grantList) {
        this.store.grantPermission(pluginId, perm);
      }
      for (const perm of revokeList) {
        this.store.revokePermission(pluginId, perm);
      }
      if (revokeList.length > 0 && opts.onRevoked) {
        opts.onRevoked(revokeList);
      }
      return this.getStatus(pluginId)!;
    });
  }

  public async rollback(pluginId: string): Promise<ManagedPluginStatus> {
    validatePluginId(pluginId);
    return this.withPluginLock(pluginId, 'rollback', async () => {
      const currentDir = this.getCurrentDir(pluginId);
      const previousDir = this.getPreviousDir(pluginId);
      if (!fs.existsSync(previousDir)) {
        throw new Error(`No previous version available to roll back for ${pluginId}`);
      }

      const loadedPrev = this.readManifestFromDir(previousDir);
      if (!loadedPrev.ok || !loadedPrev.manifest || !loadedPrev.rawJson) {
        throw new Error(`Previous version manifest invalid: ${loadedPrev.error || 'unknown'}`);
      }

      const failedCurrentDir = path.join(this.getPluginRoot(pluginId), `failed-tmp-${Date.now()}`);
      if (fs.existsSync(currentDir)) {
        this.renameWithRetrySync(currentDir, failedCurrentDir);
      }
      try {
        this.renameWithRetrySync(previousDir, currentDir);
        unregisterPluginPanels(pluginId);

        const existing = this.store.getPlugin(pluginId);
        const missingPerms = loadedPrev.manifest.permissions.filter(
          (p) => !this.store.hasPermission(pluginId, p)
        );
        const apiCompat = isSemverCompatible(
          loadedPrev.manifest.apiVersion,
          HOST_PLUGIN_API_VERSION
        );
        const depCheck = this.checkDependencies(loadedPrev.manifest);

        let nextEnabled = Boolean(existing?.enabled);
        let nextStatus: PluginLifecycleStatus = nextEnabled ? 'enabled' : 'disabled';
        let nextError: string | null = null;

        if (nextEnabled) {
          if (!apiCompat) {
            nextEnabled = false;
            nextStatus = 'blocked';
            nextError = `Incompatible apiVersion "${loadedPrev.manifest.apiVersion}" (host is ${HOST_PLUGIN_API_VERSION})`;
          } else if (!depCheck.ok) {
            nextEnabled = false;
            nextStatus = 'blocked';
            nextError = depCheck.error || 'Missing dependencies';
          } else if (missingPerms.length > 0) {
            nextEnabled = false;
            nextStatus = 'blocked';
            nextError = `Rollback requires permission grants: ${missingPerms.join(', ')}`;
          } else if (loadedPrev.manifest.tier === 'declarative') {
            const decl = this.loadAndRegisterDeclarativePanels(loadedPrev.manifest);
            if (!decl.ok) {
              nextEnabled = false;
              nextStatus = 'error';
              nextError = decl.error || 'Invalid declarative panel definition';
              unregisterPluginPanels(pluginId);
            }
          } else if (loadedPrev.manifest.tier === 'sandboxed-ui') {
            const sb = this.loadAndRegisterSandboxedPanels(loadedPrev.manifest);
            if (!sb.ok) {
              nextEnabled = false;
              nextStatus = 'error';
              nextError = sb.error || 'Invalid sandboxed UI panel';
              unregisterPluginPanels(pluginId);
            }
          } else if (loadedPrev.manifest.tier === 'worker') {
            const w = this.validateWorkerWasmPackage(loadedPrev.manifest);
            if (!w.ok) {
              nextEnabled = false;
              nextStatus = 'error';
              nextError = w.error || 'Invalid WASM compute package';
              unregisterPluginPanels(pluginId);
            }
          }
        }

        this.store.registerPlugin({
          id: loadedPrev.manifest.id,
          name: loadedPrev.manifest.name,
          version: loadedPrev.manifest.version,
          apiVersion: loadedPrev.manifest.apiVersion,
          tier: loadedPrev.manifest.tier,
          manifestJson: loadedPrev.rawJson,
          enabled: nextEnabled,
          status: nextStatus,
          errorMessage: nextError,
        });
        if (fs.existsSync(failedCurrentDir)) {
          fs.rmSync(failedCurrentDir, { recursive: true, force: true });
        }
        this.reconcileDependents();
        this.appendLog(
          pluginId,
          nextError ? 'error' : 'warn',
          nextError
            ? `Rolled back to version ${loadedPrev.manifest.version} (${nextStatus}: ${nextError})`
            : `Rolled back to version ${loadedPrev.manifest.version}`
        );
        return this.getStatus(pluginId)!;
      } catch (err) {
        if (fs.existsSync(currentDir) && !fs.existsSync(previousDir)) {
          this.renameWithRetrySync(currentDir, previousDir);
        }
        if (fs.existsSync(failedCurrentDir) && !fs.existsSync(currentDir)) {
          this.renameWithRetrySync(failedCurrentDir, currentDir);
        }
        const restoredRec = this.store.getPlugin(pluginId);
        if (restoredRec?.enabled && restoredRec.status === 'enabled') {
          const restoredManifest = this.readManifestFromDir(currentDir);
          if (restoredManifest.ok && restoredManifest.manifest) {
            if (restoredManifest.manifest.tier === 'declarative') {
              this.loadAndRegisterDeclarativePanels(restoredManifest.manifest);
            } else if (restoredManifest.manifest.tier === 'sandboxed-ui') {
              this.loadAndRegisterSandboxedPanels(restoredManifest.manifest);
            }
          }
        }
        throw err;
      }
    });
  }

  public async uninstall(pluginId: string): Promise<boolean> {
    validatePluginId(pluginId);
    return this.withPluginLock(pluginId, 'uninstall', async () => {
      const root = this.getPluginRoot(pluginId);
      if (fs.existsSync(root)) {
        fs.rmSync(root, { recursive: true, force: true });
      }
      const removed = this.store.removePlugin(pluginId);
      unregisterPluginPanels(pluginId);
      this.reconcileDependents();
      this.logs.delete(pluginId);
      return removed;
    });
  }

  private loadDeclarativePanelFile(
    pluginId: string,
    entryRelPath: string
  ): { ok: boolean; definition?: DeclarativePanelDefinition; error?: string } {
    const currentDir = path.resolve(this.getCurrentDir(pluginId));
    const fullPath = path.resolve(currentDir, entryRelPath);
    if (!fullPath.startsWith(currentDir + path.sep) || !fs.existsSync(fullPath)) {
      return { ok: false, error: `Missing or invalid declarative panel entry: ${entryRelPath}` };
    }
    try {
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      const res = validateDeclarativePanelDefinition(raw);
      if (!res.valid || !res.definition) {
        return { ok: false, error: `Invalid declarative panel ${entryRelPath}: ${res.errors.join('; ')}` };
      }
      return { ok: true, definition: res.definition };
    } catch (err) {
      return {
        ok: false,
        error: `Malformed declarative panel ${entryRelPath}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  private loadAndRegisterDeclarativePanels(manifest: PluginManifestV2): { ok: boolean; error?: string } {
    unregisterPluginPanels(manifest.id);
    for (const p of manifest.panels) {
      const loaded = this.loadDeclarativePanelFile(manifest.id, p.entry);
      if (!loaded.ok) {
        unregisterPluginPanels(manifest.id);
        return { ok: false, error: loaded.error };
      }
      const reg = registerPluginPanel({
        id: buildPluginPanelId(manifest.id, p.id),
        pluginId: manifest.id,
        label: p.title,
        dockLabel: p.dockLabel,
        category: p.category ?? 'Mod',
        includeInCatalog: true,
        includeInDockMenu: true,
        defaults: p.defaults,
      });
      if (!reg.ok) {
        unregisterPluginPanels(manifest.id);
        return { ok: false, error: reg.error };
      }
    }
    return { ok: true };
  }

  private validateWorkerWasmPackage(manifest: PluginManifestV2): { ok: boolean; error?: string } {
    if (!manifest.compute?.entry) {
      return { ok: false, error: 'Missing compute.entry for worker tier plugin' };
    }
    const currentDir = path.resolve(this.getCurrentDir(manifest.id));
    const fullPath = path.resolve(currentDir, manifest.compute.entry);
    if (!fullPath.startsWith(currentDir + path.sep) || !fs.existsSync(fullPath)) {
      return { ok: false, error: `Missing WASM binary: ${manifest.compute.entry}` };
    }
    const st = fs.lstatSync(fullPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      return { ok: false, error: `Invalid WASM binary file: ${manifest.compute.entry}` };
    }
    if (st.size <= 0 || st.size > 512 * 1024) {
      return { ok: false, error: `WASM binary exceeds 512 KB limit: ${manifest.compute.entry}` };
    }
    const bytes = new Uint8Array(fs.readFileSync(fullPath));
    if (!WebAssembly.validate(bytes)) {
      return { ok: false, error: `Invalid WASM binary (failed WebAssembly.validate): ${manifest.compute.entry}` };
    }
    return { ok: true };
  }

  private validateSandboxedPackageFiles(pluginId: string): { ok: boolean; error?: string } {
    const currentDir = path.resolve(this.getCurrentDir(pluginId));
    if (!fs.existsSync(currentDir)) {
      return { ok: false, error: 'Missing plugin package directory' };
    }
    const stack = [currentDir];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      for (const entry of fs.readdirSync(dir)) {
        const full = path.join(dir, entry);
        const st = fs.lstatSync(full);
        if (st.isSymbolicLink()) {
          return { ok: false, error: `Symlinks are prohibited in Tier 2 packages: ${entry}` };
        }
        if (st.isDirectory()) {
          stack.push(full);
        } else if (st.isFile()) {
          const ext = path.extname(entry).toLowerCase();
          if (FORBIDDEN_SANDBOX_EXTENSIONS.has(ext)) {
            return { ok: false, error: `Forbidden executable/binary file type in Tier 2 package: ${entry}` };
          }
        }
      }
    }
    return { ok: true };
  }

  private loadSandboxedPanelFile(
    pluginId: string,
    entryRelPath: string
  ): { ok: boolean; html?: string; error?: string } {
    const ext = path.extname(entryRelPath).toLowerCase();
    if (ext !== '.html' && ext !== '.htm') {
      return { ok: false, error: `Tier 2 panel entry must be an .html file: ${entryRelPath}` };
    }
    const currentDir = path.resolve(this.getCurrentDir(pluginId));
    const fullPath = path.resolve(currentDir, entryRelPath);
    if (!fullPath.startsWith(currentDir + path.sep) || !fs.existsSync(fullPath)) {
      return { ok: false, error: `Missing or invalid Tier 2 panel entry: ${entryRelPath}` };
    }
    const st = fs.lstatSync(fullPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      return { ok: false, error: `Invalid Tier 2 panel entry file: ${entryRelPath}` };
    }
    const rawHtml = fs.readFileSync(fullPath, 'utf8');
    const check = validateSandboxedHtmlContent(rawHtml);
    if (!check.valid) {
      return { ok: false, error: `Invalid Tier 2 HTML ${entryRelPath}: ${check.errors.join('; ')}` };
    }
    return { ok: true, html: rawHtml };
  }

  private loadAndRegisterSandboxedPanels(manifest: PluginManifestV2): { ok: boolean; error?: string } {
    unregisterPluginPanels(manifest.id);
    if (manifest.panels.length > MAX_SANDBOX_IFRAMES_PER_PLUGIN) {
      return {
        ok: false,
        error: `Tier 2 plugin exceeds maximum ${MAX_SANDBOX_IFRAMES_PER_PLUGIN} panels`,
      };
    }
    const pkgCheck = this.validateSandboxedPackageFiles(manifest.id);
    if (!pkgCheck.ok) {
      return pkgCheck;
    }
    for (const p of manifest.panels) {
      const loaded = this.loadSandboxedPanelFile(manifest.id, p.entry);
      if (!loaded.ok) {
        unregisterPluginPanels(manifest.id);
        return { ok: false, error: loaded.error };
      }
      const reg = registerPluginPanel({
        id: buildPluginPanelId(manifest.id, p.id),
        pluginId: manifest.id,
        label: p.title,
        dockLabel: p.dockLabel,
        category: p.category ?? 'Mod',
        includeInCatalog: true,
        includeInDockMenu: true,
        defaults: p.defaults,
      });
      if (!reg.ok) {
        unregisterPluginPanels(manifest.id);
        return { ok: false, error: reg.error };
      }
    }
    return { ok: true };
  }

  public assembleSandboxedEntryHtml(
    panelId: string,
    nonce: string
  ): { html: string; csp: string; panel: NonNullable<ReturnType<PluginManager['getActiveRegisteredPanel']>> } | null {
    const panel = this.getActiveRegisteredPanel(panelId);
    if (!panel || panel.tier !== 'sandboxed-ui' || typeof panel.html !== 'string') {
      return null;
    }

    const currentDir = path.resolve(this.getCurrentDir(panel.pluginId));
    const entryDir = path.dirname(path.resolve(currentDir, panel.entryPath));

    const readLocalAsset = (relAsset: string, allowedExts: string[]): string | null => {
      if (!relAsset || /^(https?:|\/\/|data:|blob:|javascript:)/i.test(relAsset.trim())) {
        return null;
      }
      const cleanRel = relAsset.split('?')[0].split('#')[0];
      const fullAsset = path.resolve(entryDir, cleanRel);
      if (!fullAsset.startsWith(currentDir + path.sep) || !fs.existsSync(fullAsset)) {
        return null;
      }
      const st = fs.lstatSync(fullAsset);
      if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_SANDBOX_ASSET_BYTES) {
        return null;
      }
      const ext = path.extname(fullAsset).toLowerCase();
      if (!allowedExts.includes(ext)) {
        return null;
      }
      return fs.readFileSync(fullAsset, 'utf8');
    };

    // Strip any plugin-supplied CSP meta or <base> tags so host policy cannot be overridden
    let html = panel.html
      .replace(/<meta[^>]*http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi, '')
      .replace(/<\s*base\b[^>]*>/gi, '');

    // Inline validated local <script src="..."> with fresh nonce
    html = html.replace(
      /<script\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
      (_match, _pre, srcVal) => {
        const js = readLocalAsset(srcVal, ['.js', '.mjs']);
        if (js === null) return '';
        const safeJs = js.replace(/<\/script/gi, '<\\/script');
        return `<script nonce="${nonce}">${safeJs}</script>`;
      }
    );

    // Inline validated local <link rel="stylesheet" href="..."> with fresh nonce
    html = html.replace(
      /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi,
      (fullTag, hrefVal) => {
        if (!/rel\s*=\s*["']?stylesheet["']?/i.test(fullTag)) return fullTag;
        const css = readLocalAsset(hrefVal, ['.css']);
        if (css === null) return '';
        const safeCss = css.replace(/<\/style/gi, '<\\/style');
        return `<style nonce="${nonce}">${safeCss}</style>`;
      }
    );

    const csp = buildSandboxCspPolicy(nonce);
    const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
    if (/<head\b[^>]*>/i.test(html)) {
      html = html.replace(/<head\b[^>]*>/i, (m) => `${m}\n${cspMeta}`);
    } else {
      html = `${cspMeta}\n${html}`;
    }

    const dragForwardScript = `<script nonce="${nonce}">(function(){var sid=null;var dragging=false;window.addEventListener('message',function(ev){if(ev.source===window.parent&&ev.data&&ev.data.type==='fs-host:hello'&&typeof ev.data.sessionId==='string'){sid=ev.data.sessionId;}});window.addEventListener('mousedown',function(e){if(e.button!==0||!sid)return;var t=e.target;if(t&&t.closest&&t.closest('button,input,select,textarea,label,a,option,summary,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="slider"],[contenteditable="true"],[data-no-drag="1"],.no-drag'))return;if(t&&((t.scrollHeight>t.clientHeight&&e.offsetX>t.clientWidth)||(t.scrollWidth>t.clientWidth&&e.offsetY>t.clientHeight)))return;dragging=true;window.parent.postMessage({type:'fs-plugin:drag-start',sessionId:sid,screenX:e.screenX,screenY:e.screenY},'*');},true);window.addEventListener('mousemove',function(e){if(!dragging||!sid)return;window.parent.postMessage({type:'fs-plugin:drag-move',sessionId:sid,screenX:e.screenX,screenY:e.screenY,altKey:!!e.altKey,shiftKey:!!e.shiftKey},'*');},true);var stop=function(){if(!dragging)return;dragging=false;if(sid)window.parent.postMessage({type:'fs-plugin:drag-end',sessionId:sid},'*');};window.addEventListener('mouseup',stop,true);window.addEventListener('blur',stop,true);})();</script>`;
    if (/<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `${dragForwardScript}</body>`);
    } else {
      html = `${html}\n${dragForwardScript}`;
    }

    if (Buffer.byteLength(html, 'utf8') > MAX_SANDBOX_TOTAL_BYTES) {
      return null;
    }

    return { html, csp, panel };
  }

  public validateSettingValues(
    defs: PluginSettingDefinition[],
    rawValues: Record<string, unknown> | null | undefined
  ): Record<string, boolean | number | string> {
    const out: Record<string, boolean | number | string> = {};
    const input = rawValues && typeof rawValues === 'object' ? rawValues : {};
    for (const def of defs) {
      const candidate = input[def.key];
      if (def.type === 'boolean') {
        out[def.key] = typeof candidate === 'boolean' ? candidate : Boolean(def.default);
      } else if (def.type === 'number') {
        if (
          typeof candidate === 'number' &&
          Number.isFinite(candidate) &&
          (def.min === undefined || candidate >= def.min) &&
          (def.max === undefined || candidate <= def.max)
        ) {
          out[def.key] = candidate;
        } else {
          out[def.key] = Number(def.default);
        }
      } else if (def.type === 'string') {
        out[def.key] = typeof candidate === 'string' && candidate.length <= 240 ? candidate : String(def.default);
      } else if (def.type === 'select') {
        const allowed = new Set((def.options ?? []).map((o) => o.value));
        out[def.key] =
          typeof candidate === 'string' && allowed.has(candidate) ? candidate : String(def.default);
      }
    }
    return out;
  }

  public validateStrictSettingValues(
    defs: PluginSettingDefinition[],
    rawValues: unknown
  ): Record<string, boolean | number | string> {
    if (!rawValues || typeof rawValues !== 'object' || Array.isArray(rawValues)) {
      throw new Error('Settings payload must be a JSON object');
    }
    const input = rawValues as Record<string, unknown>;
    const keys = Object.keys(input);
    if (keys.length > 100) {
      throw new Error('Settings payload exceeds maximum key limit');
    }
    const serializedBytes = Buffer.byteLength(JSON.stringify(input), 'utf8');
    if (serializedBytes > 16 * 1024) {
      throw new Error('Settings payload exceeds 16 KB limit');
    }
    const defByKey = new Map(defs.map((d) => [d.key, d]));
    for (const key of keys) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new Error(`Invalid setting key: ${key}`);
      }
      const def = defByKey.get(key);
      if (!def) {
        throw new Error(`Undeclared setting key: ${key}`);
      }
      const val = input[key];
      if (def.type === 'boolean') {
        if (typeof val !== 'boolean') {
          throw new Error(`Setting "${key}" must be a boolean`);
        }
      } else if (def.type === 'number') {
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          throw new Error(`Setting "${key}" must be a finite number`);
        }
        if (def.min !== undefined && val < def.min) {
          throw new Error(`Setting "${key}" must be >= ${def.min}`);
        }
        if (def.max !== undefined && val > def.max) {
          throw new Error(`Setting "${key}" must be <= ${def.max}`);
        }
      } else if (def.type === 'string') {
        if (typeof val !== 'string') {
          throw new Error(`Setting "${key}" must be a string`);
        }
        if (val.length > 240) {
          throw new Error(`Setting "${key}" exceeds 240 characters`);
        }
      } else if (def.type === 'select') {
        const allowed = new Set((def.options ?? []).map((o) => o.value));
        if (typeof val !== 'string' || !allowed.has(val)) {
          throw new Error(`Setting "${key}" must be one of the allowed options`);
        }
      }
    }
    return this.validateSettingValues(defs, input);
  }

  public async updatePluginSettings(
    pluginId: string,
    rawValues: unknown,
    persist: (validated: Record<string, boolean | number | string>) => void
  ): Promise<Record<string, boolean | number | string>> {
    validatePluginId(pluginId);
    return this.withPluginLock(pluginId, 'settings', async () => {
      const status = this.getStatus(pluginId);
      if (!status || !status.enabled) {
        const err = new Error(`Active plugin not found: ${pluginId}`);
        (err as Error & { statusCode?: number }).statusCode = 404;
        throw err;
      }
      const rec = this.store.getPlugin(pluginId);
      const manifest = rec ? this.parseStoredManifest(rec) : null;
      const defs = manifest ? manifest.settings : [];
      this.validateStrictSettingValues(defs, rawValues);
      const existing = this.resolvePluginSettings(pluginId);
      const merged = this.validateSettingValues(defs, {
        ...existing,
        ...(rawValues as Record<string, unknown>),
      });
      try {
        persist(merged);
      } catch (err) {
        const wrapped = new Error(
          err instanceof Error ? err.message : 'Failed to save plugin settings'
        );
        (wrapped as Error & { statusCode?: number }).statusCode = 403;
        throw wrapped;
      }
      return merged;
    });
  }

  public resolvePluginSettings(pluginId: string): Record<string, boolean | number | string> {
    const rec = this.store.getPlugin(pluginId);
    const manifest = rec ? this.parseStoredManifest(rec) : null;
    if (!manifest) return {};
    let stored: Record<string, unknown> | null = null;
    if (this.store.hasPermission(pluginId, 'storage:plugin')) {
      try {
        stored = this.store.getKv<Record<string, unknown>>(pluginId, 'settings');
      } catch {
        stored = null;
      }
    }
    return this.validateSettingValues(manifest.settings, stored);
  }

  public listActiveRuntimePanels(): Array<{
    id: string;
    pluginId: string;
    panelSlug: string;
    tier: 'declarative' | 'sandboxed-ui';
    title: string;
    dockLabel: string;
    category?: string;
    defaults: PluginManifestV2['panels'][number]['defaults'];
    definition?: DeclarativePanelDefinition;
    settingsSchema: PluginSettingDefinition[];
    settings: Record<string, boolean | number | string>;
    grantedPermissions: string[];
  }> {
    const result: Array<{
      id: string;
      pluginId: string;
      panelSlug: string;
      tier: 'declarative' | 'sandboxed-ui';
      title: string;
      dockLabel: string;
      category?: string;
      defaults: PluginManifestV2['panels'][number]['defaults'];
      definition?: DeclarativePanelDefinition;
      settingsSchema: PluginSettingDefinition[];
      settings: Record<string, boolean | number | string>;
      grantedPermissions: string[];
    }> = [];
    for (const rec of this.store.listPlugins()) {
      if (!rec.enabled || rec.status !== 'enabled') continue;
      if (rec.tier !== 'declarative' && rec.tier !== 'sandboxed-ui') continue;
      const manifest = this.parseStoredManifest(rec);
      if (!manifest) continue;
      for (const p of manifest.panels) {
        if (rec.tier === 'declarative') {
          const loaded = this.loadDeclarativePanelFile(manifest.id, p.entry);
          if (!loaded.ok || !loaded.definition) continue;
          result.push({
            id: buildPluginPanelId(manifest.id, p.id),
            pluginId: manifest.id,
            panelSlug: p.id,
            tier: 'declarative',
            title: p.title,
            dockLabel: p.dockLabel,
            category: p.category,
            defaults: p.defaults,
            definition: loaded.definition,
            settingsSchema: manifest.settings,
            settings: this.resolvePluginSettings(manifest.id),
            grantedPermissions: this.store.listGrantedPermissions(manifest.id),
          });
        } else {
          const loaded = this.loadSandboxedPanelFile(manifest.id, p.entry);
          if (!loaded.ok) continue;
          result.push({
            id: buildPluginPanelId(manifest.id, p.id),
            pluginId: manifest.id,
            panelSlug: p.id,
            tier: 'sandboxed-ui',
            title: p.title,
            dockLabel: p.dockLabel,
            category: p.category,
            defaults: p.defaults,
            settingsSchema: manifest.settings,
            settings: this.resolvePluginSettings(manifest.id),
            grantedPermissions: this.store.listGrantedPermissions(manifest.id),
          });
        }
      }
    }
    return result;
  }

  public listActiveDeclarativePanels() {
    return this.listActiveRuntimePanels().filter((p) => p.tier === 'declarative');
  }

  public getActiveDeclarativePanel(pluginId: string, panelSlug: string) {
    return (
      this.listActiveDeclarativePanels().find(
        (p) => p.pluginId === pluginId && p.panelSlug === panelSlug
      ) ?? null
    );
  }

  /**
   * Trusted server-side panel identity resolution for both Tier 1 and Tier 2 panels:
   * Resolves a registered plugin panel ID against panelRegistry AND active PluginManager state,
   * establishing pluginId strictly from the trusted registered descriptor (never from client claims).
   */
  public getActiveRegisteredPanel(panelId: string) {
    if (!isValidPluginPanelId(panelId)) return null;
    const reg = getPanelDefinition(panelId);
    if (!reg || !('pluginId' in reg) || typeof reg.pluginId !== 'string') {
      return null;
    }
    const rec = this.store.getPlugin(reg.pluginId);
    if (!rec || !rec.enabled || rec.status !== 'enabled') {
      return null;
    }
    if (rec.tier !== 'declarative' && rec.tier !== 'sandboxed-ui') {
      return null;
    }
    const manifest = this.parseStoredManifest(rec);
    if (!manifest) return null;
    const panelEntry = manifest.panels.find(
      (p) => buildPluginPanelId(manifest.id, p.id) === panelId
    );
    if (!panelEntry) return null;

    if (rec.tier === 'declarative') {
      const loaded = this.loadDeclarativePanelFile(manifest.id, panelEntry.entry);
      if (!loaded.ok || !loaded.definition) return null;
      return {
        id: panelId,
        pluginId: manifest.id,
        panelSlug: panelEntry.id,
        tier: 'declarative' as const,
        entryPath: panelEntry.entry,
        title: panelEntry.title,
        dockLabel: panelEntry.dockLabel,
        defaults: panelEntry.defaults,
        definition: loaded.definition,
        html: undefined as string | undefined,
        settingsSchema: manifest.settings,
        settings: this.resolvePluginSettings(manifest.id),
        grantedPermissions: this.store.listGrantedPermissions(manifest.id),
      };
    }

    const loaded = this.loadSandboxedPanelFile(manifest.id, panelEntry.entry);
    if (!loaded.ok || typeof loaded.html !== 'string') return null;
    return {
      id: panelId,
      pluginId: manifest.id,
      panelSlug: panelEntry.id,
      tier: 'sandboxed-ui' as const,
      entryPath: panelEntry.entry,
      title: panelEntry.title,
      dockLabel: panelEntry.dockLabel,
      defaults: panelEntry.defaults,
      definition: undefined as DeclarativePanelDefinition | undefined,
      html: loaded.html,
      settingsSchema: manifest.settings,
      settings: this.resolvePluginSettings(manifest.id),
      grantedPermissions: this.store.listGrantedPermissions(manifest.id),
    };
  }

  public getActiveRegisteredDeclarativePanel(panelId: string) {
    const panel = this.getActiveRegisteredPanel(panelId);
    if (!panel || panel.tier !== 'declarative') return null;
    return panel;
  }

  public getStatus(pluginId: string): ManagedPluginStatus | null {
    const rec = this.store.getPlugin(pluginId);
    return rec ? this.toManagedStatus(rec) : null;
  }

  public listStatuses(): ManagedPluginStatus[] {
    return this.store.listPlugins().map((rec) => this.toManagedStatus(rec));
  }

  private parseStoredManifest(rec: StoredPluginRecord): PluginManifestV2 | null {
    try {
      const parsed = JSON.parse(rec.manifestJson);
      const res = validatePluginManifestV2(parsed);
      return res.valid && res.manifest ? res.manifest : null;
    } catch {
      return null;
    }
  }

  private toManagedStatus(rec: StoredPluginRecord): ManagedPluginStatus {
    const manifest = this.parseStoredManifest(rec);
    return {
      id: rec.id,
      name: rec.name,
      description: manifest ? manifest.description : '',
      author: manifest ? manifest.author : '',
      version: rec.version,
      apiVersion: rec.apiVersion,
      hostApiVersion: HOST_PLUGIN_API_VERSION,
      apiCompatible: isSemverCompatible(rec.apiVersion, HOST_PLUGIN_API_VERSION),
      tier: rec.tier,
      enabled: rec.enabled,
      status: rec.status,
      errorMessage: rec.errorMessage,
      hasRollback: fs.existsSync(this.getPreviousDir(rec.id)),
      platforms: manifest ? [...manifest.platforms] : [],
      requestedPermissions: manifest ? [...manifest.permissions] : [],
      grantedPermissions: this.store.listGrantedPermissions(rec.id),
      networkAllowlist: manifest?.networkAllowlist ? [...manifest.networkAllowlist] : [],
      dependencies: manifest?.dependencies ? { ...manifest.dependencies } : {},
      panels: manifest ? manifest.panels : [],
      compute: manifest?.compute
        ? { entry: manifest.compute.entry, exportName: manifest.compute.exportName }
        : null,
      settingsSchema: manifest ? manifest.settings.map((s) => ({ ...s })) : [],
      settings: manifest ? this.resolvePluginSettings(rec.id) : {},
      installedAtIso: rec.installedAtIso,
      updatedAtIso: rec.updatedAtIso,
    };
  }

  public buildDiagnosticsReport(
    pluginId: string,
    opts?: { appVersion?: string; wasmHasOutput?: boolean }
  ): PluginDiagnosticsReport | null {
    validatePluginId(pluginId);
    const status = this.getStatus(pluginId);
    if (!status) return null;

    const panelSummaries = status.panels.slice(0, MAX_DIAGNOSTICS_ARRAY_ITEMS).map((p) => ({
      id: p.id,
      title: p.title,
      dockLabel: p.dockLabel,
      ...(p.category ? { category: p.category } : {}),
      width: p.defaults.width,
      height: p.defaults.height,
    }));

    const omittedSections: Array<{ section: string; reason: string }> = [
      { section: 'private_setting_values', reason: 'Excluded for privacy and security' },
      { section: 'plugin_kv_storage', reason: 'Excluded for privacy and security' },
      { section: 'credentials_and_tokens', reason: 'Never included in diagnostics' },
      { section: 'session_identifiers', reason: 'Never included in diagnostics' },
      { section: 'plugin_source_code', reason: 'Not exported in support reports' },
    ];
    if (status.tier !== 'declarative') {
      omittedSections.push({ section: 'capabilities.declarativePanels', reason: `Plugin tier is ${status.tier}` });
    }
    if (status.tier !== 'sandboxed-ui') {
      omittedSections.push({ section: 'capabilities.sandboxedUiPanels', reason: `Plugin tier is ${status.tier}` });
    }
    if (status.tier !== 'worker') {
      omittedSections.push({ section: 'capabilities.wasmCompute', reason: `Plugin tier is ${status.tier}` });
    }

    const boundedLogs = this.getBoundedLogs(pluginId, MAX_DIAGNOSTICS_LOG_ENTRIES);
    const rawReport: PluginDiagnosticsReport = {
      reportSchemaVersion: 1,
      generatedAtIso: new Date().toISOString(),
      application: {
        name: 'Fudging Slacker Hud',
        version: opts?.appVersion || '1.3.6',
        pluginApiVersion: HOST_PLUGIN_API_VERSION,
      },
      plugin: {
        id: status.id,
        name: status.name,
        version: status.version,
        author: status.author,
        description: status.description,
        tier: status.tier,
        apiVersion: status.apiVersion,
        apiCompatible: status.apiCompatible,
        platforms: status.platforms,
      },
      lifecycle: {
        enabled: status.enabled,
        status: status.status,
        hasRollback: status.hasRollback,
        installedAtIso: status.installedAtIso,
        updatedAtIso: status.updatedAtIso,
        errorMessage: status.errorMessage,
      },
      permissions: {
        requested: status.requestedPermissions,
        granted: status.grantedPermissions,
        networkAllowlist: status.networkAllowlist,
      },
      capabilities: {
        declarativePanels: status.tier === 'declarative' ? panelSummaries : null,
        sandboxedUiPanels: status.tier === 'sandboxed-ui' ? panelSummaries : null,
        wasmCompute:
          status.tier === 'worker' && status.compute
            ? {
                entry: status.compute.entry,
                ...(status.compute.exportName ? { exportName: status.compute.exportName } : {}),
                hasLatestOutput: Boolean(opts?.wasmHasOutput),
              }
            : null,
      },
      dependencies: status.dependencies,
      settingsSchema: status.settingsSchema.slice(0, MAX_DIAGNOSTICS_ARRAY_ITEMS).map((s) => ({
        key: s.key,
        type: s.type,
        label: s.label,
        ...(s.description ? { description: s.description } : {}),
      })),
      recentLogs: boundedLogs.logs,
      omittedSections,
      limits: {
        maxJsonBytes: MAX_DIAGNOSTICS_JSON_BYTES,
        maxLogEntries: MAX_DIAGNOSTICS_LOG_ENTRIES,
        maxStringLength: MAX_DIAGNOSTICS_STRING_CHARS,
        maxDepth: MAX_DIAGNOSTICS_DEPTH,
        maxArrayItems: MAX_DIAGNOSTICS_ARRAY_ITEMS,
      },
    };

    const sanitized = sanitizeDiagnosticsValue(rawReport) as PluginDiagnosticsReport;
    while (
      sanitized.recentLogs.length > 0 &&
      Buffer.byteLength(JSON.stringify({ report: sanitized }), 'utf8') > MAX_DIAGNOSTICS_JSON_BYTES
    ) {
      sanitized.recentLogs.shift();
    }
    if (
      Buffer.byteLength(JSON.stringify({ report: sanitized }), 'utf8') > MAX_DIAGNOSTICS_JSON_BYTES
    ) {
      sanitized.settingsSchema = [];
      sanitized.omittedSections.push({
        section: 'settingsSchema',
        reason: 'Omitted to stay within 256 KB diagnostic size limit',
      });
    }
    if (
      Buffer.byteLength(JSON.stringify({ report: sanitized }), 'utf8') > MAX_DIAGNOSTICS_JSON_BYTES
    ) {
      sanitized.capabilities.declarativePanels = null;
      sanitized.capabilities.sandboxedUiPanels = null;
      sanitized.omittedSections.push({
        section: 'capabilities.panels',
        reason: 'Omitted to stay within 256 KB diagnostic size limit',
      });
    }
    if (
      Buffer.byteLength(JSON.stringify({ report: sanitized }), 'utf8') > MAX_DIAGNOSTICS_JSON_BYTES
    ) {
      throw new Error('Diagnostics report exceeds maximum 256 KB size limit');
    }
    return sanitized;
  }
}

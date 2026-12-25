import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const PLUGIN_DB_SCHEMA_VERSION = 1;
export const MAX_PLUGIN_KV_QUOTA_BYTES = 1024 * 1024; // 1 MB per plugin
export const MAX_PLUGIN_KV_VALUE_BYTES = 64 * 1024; // 64 KB per value

export type PluginLifecycleStatus = 'installed' | 'enabled' | 'disabled' | 'blocked' | 'error';

export interface StoredPluginRecord {
  id: string;
  name: string;
  version: string;
  apiVersion: string;
  tier: string;
  manifestJson: string;
  enabled: boolean;
  status: PluginLifecycleStatus;
  errorMessage: string | null;
  installedAtIso: string;
  updatedAtIso: string;
}

export interface RegisterPluginInput {
  id: string;
  name: string;
  version: string;
  apiVersion: string;
  tier: string;
  manifestJson: string;
  enabled?: boolean;
  status?: PluginLifecycleStatus;
  errorMessage?: string | null;
}

export interface PluginKvUsage {
  usedBytes: number;
  quotaBytes: number;
  keyCount: number;
}

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/;
const KV_KEY_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const PERMISSION_RE = /^[a-z0-9]+:[a-z0-9_-]+$/;

function getDefaultDataDir(): string {
  if (process.env.CHASE_DATA_DIR) {
    return process.env.CHASE_DATA_DIR;
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Zwift Chase HUD');
  }
  const base = process.env.APPDATA || path.join(os.homedir(), '.config');
  return path.join(base, 'Zwift Chase HUD');
}

export function validatePluginId(pluginId: unknown): string {
  if (typeof pluginId !== 'string' || !PLUGIN_ID_RE.test(pluginId) || pluginId.includes('..')) {
    throw new Error(`Invalid plugin ID: ${String(pluginId)}`);
  }
  return pluginId;
}

export function validateKvKey(key: unknown): string {
  if (typeof key !== 'string' || !KV_KEY_RE.test(key) || key.includes('..')) {
    throw new Error(`Invalid plugin KV key: ${String(key)}`);
  }
  return key;
}

export function validatePermissionName(permission: unknown): string {
  if (typeof permission !== 'string' || !PERMISSION_RE.test(permission)) {
    throw new Error(`Invalid permission name: ${String(permission)}`);
  }
  return permission;
}

function createUniqueBackupPath(dbPath: string, tag: string): string {
  const stamp = Date.now();
  for (let i = 0; i < 1000; i++) {
    const suffix = i === 0 ? `${tag}-${stamp}` : `${tag}-${stamp}-${i}`;
    const candidate = `${dbPath}.${suffix}.bak`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`Unable to allocate unique backup path for ${dbPath}`);
}

export class PluginStore {
  public readonly dbPath: string;
  private db: DatabaseSync;

  constructor(dataDirOrDbPath?: string) {
    if (dataDirOrDbPath && dataDirOrDbPath.endsWith('.db')) {
      this.dbPath = dataDirOrDbPath;
    } else {
      const dir = dataDirOrDbPath || getDefaultDataDir();
      this.dbPath = path.join(dir, 'plugins.db');
    }

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 2000;');
    this.ensureSchema();
  }

  public getJournalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
    return String(row?.journal_mode || '').toLowerCase();
  }

  public createVerifiedBackup(tag = 'pre-migration'): string {
    const backupPath = createUniqueBackupPath(this.dbPath, tag);
    const escaped = backupPath.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}';`);
    const stat = fs.statSync(backupPath);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Backup verification failed for ${backupPath}`);
    }
    const verifyDb = new DatabaseSync(backupPath, { readOnly: true });
    try {
      const check = verifyDb.prepare('PRAGMA integrity_check;').get() as
        | { integrity_check?: string }
        | undefined;
      if (check?.integrity_check !== 'ok') {
        throw new Error(`Backup integrity_check failed: ${check?.integrity_check || 'unknown'}`);
      }
    } finally {
      verifyDb.close();
    }
    return backupPath;
  }

  private ensureSchema(): void {
    const verRow = this.db.prepare('PRAGMA user_version;').get() as { user_version?: number } | undefined;
    const currentVersion = Number(verRow?.user_version ?? 0);

    if (currentVersion > PLUGIN_DB_SCHEMA_VERSION) {
      throw new Error(
        `Unsupported plugins.db schema version ${currentVersion} (expected <= ${PLUGIN_DB_SCHEMA_VERSION})`
      );
    }

    if (currentVersion > 0 && currentVersion < PLUGIN_DB_SCHEMA_VERSION) {
      this.createVerifiedBackup(`schema-v${currentVersion}`);
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS plugins (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        api_version TEXT NOT NULL,
        tier TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'installed',
        error_message TEXT,
        installed_at_iso TEXT NOT NULL,
        updated_at_iso TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plugin_permissions (
        plugin_id TEXT NOT NULL,
        permission TEXT NOT NULL,
        granted INTEGER NOT NULL DEFAULT 0,
        granted_at_iso TEXT,
        updated_at_iso TEXT NOT NULL,
        PRIMARY KEY (plugin_id, permission),
        FOREIGN KEY (plugin_id) REFERENCES plugins(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS plugin_kv (
        plugin_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        updated_at_iso TEXT NOT NULL,
        PRIMARY KEY (plugin_id, key),
        FOREIGN KEY (plugin_id) REFERENCES plugins(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS plugin_schema_migrations (
        plugin_id TEXT NOT NULL,
        schema_version INTEGER NOT NULL,
        applied_at_iso TEXT NOT NULL,
        PRIMARY KEY (plugin_id, schema_version),
        FOREIGN KEY (plugin_id) REFERENCES plugins(id) ON DELETE CASCADE
      );

      PRAGMA user_version = ${PLUGIN_DB_SCHEMA_VERSION};
    `);
  }

  public registerPlugin(input: RegisterPluginInput): StoredPluginRecord {
    const id = validatePluginId(input.id);
    if (!input.name?.trim()) throw new Error('Plugin name is required');
    if (!input.version?.trim()) throw new Error('Plugin version is required');
    if (!input.apiVersion?.trim()) throw new Error('Plugin apiVersion is required');
    if (!input.tier?.trim()) throw new Error('Plugin tier is required');
    // Validate manifestJson is valid JSON
    JSON.parse(input.manifestJson);

    const now = new Date().toISOString();
    const enabled = input.enabled ? 1 : 0;
    const status: PluginLifecycleStatus = input.status ?? (enabled ? 'enabled' : 'installed');
    const errorMsg = input.errorMessage ?? null;

    this.db
      .prepare(
        `INSERT INTO plugins (id, name, version, api_version, tier, manifest_json, enabled, status, error_message, installed_at_iso, updated_at_iso)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           version = excluded.version,
           api_version = excluded.api_version,
           tier = excluded.tier,
           manifest_json = excluded.manifest_json,
           enabled = excluded.enabled,
           status = excluded.status,
           error_message = excluded.error_message,
           updated_at_iso = excluded.updated_at_iso`
      )
      .run(
        id,
        input.name.trim(),
        input.version.trim(),
        input.apiVersion.trim(),
        input.tier.trim(),
        input.manifestJson,
        enabled,
        status,
        errorMsg,
        now,
        now
      );

    return this.getPlugin(id)!;
  }

  public getPlugin(pluginId: string): StoredPluginRecord | null {
    const id = validatePluginId(pluginId);
    const row = this.db.prepare('SELECT * FROM plugins WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapPluginRow(row) : null;
  }

  public listPlugins(): StoredPluginRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM plugins ORDER BY installed_at_iso ASC, id ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapPluginRow(r));
  }

  public updatePluginState(
    pluginId: string,
    patch: { enabled?: boolean; status?: PluginLifecycleStatus; errorMessage?: string | null }
  ): StoredPluginRecord | null {
    const id = validatePluginId(pluginId);
    const existing = this.getPlugin(id);
    if (!existing) return null;

    const nextEnabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0;
    const nextStatus = patch.status ?? existing.status;
    const nextError = patch.errorMessage !== undefined ? patch.errorMessage : existing.errorMessage;
    const now = new Date().toISOString();

    this.db
      .prepare(
        'UPDATE plugins SET enabled = ?, status = ?, error_message = ?, updated_at_iso = ? WHERE id = ?'
      )
      .run(nextEnabled, nextStatus, nextError, now, id);

    return this.getPlugin(id);
  }

  public recordInstalledVersion(pluginId: string, version: string, manifestJson: string): StoredPluginRecord | null {
    const id = validatePluginId(pluginId);
    if (!version?.trim()) throw new Error('Version is required');
    JSON.parse(manifestJson);

    const existing = this.getPlugin(id);
    if (!existing) return null;

    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE plugins SET version = ?, manifest_json = ?, updated_at_iso = ? WHERE id = ?')
      .run(version.trim(), manifestJson, now, id);

    return this.getPlugin(id);
  }

  public removePlugin(pluginId: string): boolean {
    const id = validatePluginId(pluginId);
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db.prepare('DELETE FROM plugin_kv WHERE plugin_id = ?').run(id);
      this.db.prepare('DELETE FROM plugin_permissions WHERE plugin_id = ?').run(id);
      this.db.prepare('DELETE FROM plugin_schema_migrations WHERE plugin_id = ?').run(id);
      const res = this.db.prepare('DELETE FROM plugins WHERE id = ?').run(id);
      this.db.exec('COMMIT;');
      return Number(res.changes) > 0;
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public grantPermission(pluginId: string, permission: string): void {
    const id = validatePluginId(pluginId);
    const perm = validatePermissionName(permission);
    if (!this.getPlugin(id)) {
      throw new Error(`Plugin not found: ${id}`);
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO plugin_permissions (plugin_id, permission, granted, granted_at_iso, updated_at_iso)
         VALUES (?, ?, 1, ?, ?)
         ON CONFLICT(plugin_id, permission) DO UPDATE SET
           granted = 1,
           granted_at_iso = excluded.granted_at_iso,
           updated_at_iso = excluded.updated_at_iso`
      )
      .run(id, perm, now, now);
  }

  public revokePermission(pluginId: string, permission: string): void {
    const id = validatePluginId(pluginId);
    const perm = validatePermissionName(permission);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO plugin_permissions (plugin_id, permission, granted, granted_at_iso, updated_at_iso)
         VALUES (?, ?, 0, NULL, ?)
         ON CONFLICT(plugin_id, permission) DO UPDATE SET
           granted = 0,
           updated_at_iso = excluded.updated_at_iso`
      )
      .run(id, perm, now);
  }

  public hasPermission(pluginId: string, permission: string): boolean {
    const id = validatePluginId(pluginId);
    const perm = validatePermissionName(permission);
    const row = this.db
      .prepare('SELECT granted FROM plugin_permissions WHERE plugin_id = ? AND permission = ?')
      .get(id, perm) as { granted?: number } | undefined;
    return Number(row?.granted ?? 0) === 1;
  }

  public listGrantedPermissions(pluginId: string): string[] {
    const id = validatePluginId(pluginId);
    const rows = this.db
      .prepare(
        'SELECT permission FROM plugin_permissions WHERE plugin_id = ? AND granted = 1 ORDER BY permission ASC'
      )
      .all(id) as Array<{ permission: string }>;
    return rows.map((r) => String(r.permission));
  }

  public getKv<T = unknown>(pluginId: string, key: string): T | null {
    const id = validatePluginId(pluginId);
    const k = validateKvKey(key);
    const row = this.db
      .prepare('SELECT value_json FROM plugin_kv WHERE plugin_id = ? AND key = ?')
      .get(id, k) as { value_json?: string } | undefined;
    if (!row?.value_json) return null;
    return JSON.parse(row.value_json) as T;
  }

  public setKv(
    pluginId: string,
    key: string,
    value: unknown,
    quotaBytes = MAX_PLUGIN_KV_QUOTA_BYTES
  ): PluginKvUsage {
    const id = validatePluginId(pluginId);
    const k = validateKvKey(key);

    if (value === undefined) {
      throw new Error('KV value cannot be undefined');
    }
    const serialized = JSON.stringify(value);
    if (typeof serialized !== 'string') {
      throw new Error('KV value must be JSON-serializable');
    }
    // Verify round-trip JSON validity
    JSON.parse(serialized);

    const valueBytes = Buffer.byteLength(serialized, 'utf8');
    if (valueBytes > MAX_PLUGIN_KV_VALUE_BYTES) {
      throw new Error(
        `KV value size (${valueBytes} bytes) exceeds maximum (${MAX_PLUGIN_KV_VALUE_BYTES} bytes)`
      );
    }

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const pluginRow = this.db.prepare('SELECT id FROM plugins WHERE id = ?').get(id) as
        | { id?: string }
        | undefined;
      if (!pluginRow?.id) {
        throw new Error(`Plugin not found: ${id}`);
      }

      const usageRow = this.db
        .prepare(
          'SELECT COALESCE(SUM(bytes), 0) AS total_bytes FROM plugin_kv WHERE plugin_id = ? AND key != ?'
        )
        .get(id, k) as { total_bytes?: number } | undefined;
      const otherBytes = Number(usageRow?.total_bytes ?? 0);
      if (otherBytes + valueBytes > quotaBytes) {
        throw new Error(
          `Plugin KV quota exceeded (${otherBytes + valueBytes} > ${quotaBytes} bytes)`
        );
      }

      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO plugin_kv (plugin_id, key, value_json, bytes, updated_at_iso)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(plugin_id, key) DO UPDATE SET
             value_json = excluded.value_json,
             bytes = excluded.bytes,
             updated_at_iso = excluded.updated_at_iso`
        )
        .run(id, k, serialized, valueBytes, now);

      const summary = this.db
        .prepare(
          'SELECT COALESCE(SUM(bytes), 0) AS total_bytes, COUNT(*) AS key_count FROM plugin_kv WHERE plugin_id = ?'
        )
        .get(id) as { total_bytes?: number; key_count?: number } | undefined;
      this.db.exec('COMMIT;');

      return {
        usedBytes: Number(summary?.total_bytes ?? 0),
        quotaBytes,
        keyCount: Number(summary?.key_count ?? 0),
      };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public listKvKeys(pluginId: string): string[] {
    const id = validatePluginId(pluginId);
    const rows = this.db
      .prepare('SELECT key FROM plugin_kv WHERE plugin_id = ? ORDER BY key ASC')
      .all(id) as Array<{ key?: string }>;
    return rows.map((r) => String(r.key ?? '')).filter(Boolean);
  }

  public deleteKv(pluginId: string, key: string): boolean {
    const id = validatePluginId(pluginId);
    const k = validateKvKey(key);
    const res = this.db
      .prepare('DELETE FROM plugin_kv WHERE plugin_id = ? AND key = ?')
      .run(id, k);
    return Number(res.changes) > 0;
  }

  public getKvUsage(pluginId: string, quotaBytes = MAX_PLUGIN_KV_QUOTA_BYTES): PluginKvUsage {
    const id = validatePluginId(pluginId);
    const row = this.db
      .prepare(
        'SELECT COALESCE(SUM(bytes), 0) AS total_bytes, COUNT(*) AS key_count FROM plugin_kv WHERE plugin_id = ?'
      )
      .get(id) as { total_bytes?: number; key_count?: number } | undefined;
    return {
      usedBytes: Number(row?.total_bytes ?? 0),
      quotaBytes,
      keyCount: Number(row?.key_count ?? 0),
    };
  }

  public recordPluginSchemaMigration(pluginId: string, schemaVersion: number): void {
    const id = validatePluginId(pluginId);
    if (!Number.isInteger(schemaVersion) || schemaVersion < 1) {
      throw new Error(`Invalid plugin schemaVersion: ${schemaVersion}`);
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO plugin_schema_migrations (plugin_id, schema_version, applied_at_iso)
         VALUES (?, ?, ?)`
      )
      .run(id, schemaVersion, now);
  }

  public close(): void {
    this.db.close();
  }

  private mapPluginRow(r: Record<string, unknown>): StoredPluginRecord {
    return {
      id: String(r.id),
      name: String(r.name),
      version: String(r.version),
      apiVersion: String(r.api_version),
      tier: String(r.tier),
      manifestJson: String(r.manifest_json),
      enabled: Number(r.enabled ?? 0) === 1,
      status: String(r.status) as PluginLifecycleStatus,
      errorMessage: r.error_message !== null && r.error_message !== undefined ? String(r.error_message) : null,
      installedAtIso: String(r.installed_at_iso),
      updatedAtIso: String(r.updated_at_iso),
    };
  }
}

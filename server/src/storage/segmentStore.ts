import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GhostSplitPoint } from '../segments/liveGhost.js';
import type { CompletedSegmentResult } from '../types.js';

export const SEGMENT_DB_SCHEMA_VERSION = 2;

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

export interface StoredSegmentRecord {
  id: number;
  segmentKey: string;
  slug: string;
  name: string;
  type: 'sprint' | 'climb' | 'segment';
  worldId: number;
  routeId: number | null;
  routeName: string | null;
  direction: 'forward' | 'reverse' | null;
  lengthM: number;
  graphSegmentId: string | null;
}

export interface StoredSegmentAttempt {
  id: number;
  attemptUid: string;
  segmentId: number;
  segmentKey: string;
  segmentName: string;
  segmentType: 'sprint' | 'climb' | 'segment';
  direction: 'forward' | 'reverse' | null;
  riderId: number;
  riderName: string;
  routeId: number | null;
  routeName: string | null;
  worldId: number;
  lapNumber: number;
  startedAtIso: string;
  finishedAtIso: string;
  elapsedMs: number;
  distanceM: number;
  avgPowerW: number | null;
  maxPowerW: number | null;
  avgWkg: number | null;
  avgSpeedKmh: number | null;
  maxSpeedKmh: number | null;
  avgHr: number | null;
  maxHr: number | null;
  avgCadence: number | null;
  sampleCount: number;
  startPrecision: string;
  finishPrecision: string;
  source: string;
  isPb: boolean;
  prevPbMs: number | null;
  deltaVsPrevPbMs: number | null;
  splits: GhostSplitPoint[] | null;
}

export interface StoredSegmentPb {
  riderId: number;
  segmentId: number;
  segmentKey: string;
  segmentName: string;
  segmentType: 'sprint' | 'climb' | 'segment';
  worldId: number;
  direction: 'forward' | 'reverse' | null;
  lengthM: number;
  bestAttemptId: number;
  bestElapsedMs: number;
  bestAchievedAtIso: string;
  prevBestAttemptId: number | null;
  prevBestElapsedMs: number | null;
  attemptCount: number;
  updatedAtIso: string;
}

export interface AttemptComparison {
  attemptA: StoredSegmentAttempt;
  attemptB: StoredSegmentAttempt;
  elapsedDiffMs: number;
  avgPowerDiffW: number | null;
  avgSpeedDiffKmh: number | null;
}

export interface RecordAttemptOutcome {
  recorded: boolean;
  reason?: string;
  isPb: boolean;
  prevPbMs: number | null;
  deltaVsPrevPbMs: number | null;
  attempt: StoredSegmentAttempt | null;
}

export function inferDirection(slug: string, name: string): 'forward' | 'reverse' {
  if (slug.toLowerCase().includes('reverse') || /\breverse\b/i.test(name)) {
    return 'reverse';
  }
  return 'forward';
}

export function buildCanonicalSegmentKey(opts: {
  worldId: number;
  type: 'sprint' | 'climb' | 'segment';
  slug: string;
  direction: 'forward' | 'reverse';
  graphSegmentId?: string | null;
}): string {
  const cleanSlug = opts.slug.trim().toLowerCase() || 'unknown';
  const graphSuffix = opts.graphSegmentId ? `:g${opts.graphSegmentId}` : '';
  return `w${opts.worldId}:${opts.type}:${cleanSlug}:${opts.direction}${graphSuffix}`;
}

function nullableNum(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function parseSplitsJson(raw: string | null | undefined): GhostSplitPoint[] | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length < 2) return null;
    const valid: GhostSplitPoint[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as GhostSplitPoint).p === 'number' &&
        typeof (item as GhostSplitPoint).tMs === 'number' &&
        Number.isFinite((item as GhostSplitPoint).p) &&
        Number.isFinite((item as GhostSplitPoint).tMs)
      ) {
        valid.push({ p: (item as GhostSplitPoint).p, tMs: (item as GhostSplitPoint).tMs });
      }
    }
    return valid.length >= 2 ? valid : null;
  } catch {
    return null;
  }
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

/**
 * Dedicated SQLite persistence layer for completed Sprint/KOM attempts and PBs.
 * Uses Node's built-in `node:sqlite` (`DatabaseSync`) with WAL mode and
 * verified pre-migration backups.
 */
export class SegmentStore {
  public readonly dbPath: string;
  private db: DatabaseSync;

  constructor(customDir?: string) {
    const dataDir = customDir || getDefaultDataDir();
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.dbPath = path.join(dataDir, 'segments.db');
    this.db = this.openAndMigrate();
  }

  private openAndMigrate(): DatabaseSync {
    const dbExisted = fs.existsSync(this.dbPath);
    const db = new DatabaseSync(this.dbPath);
    try {
      const check = db.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
      if (check?.quick_check !== 'ok') {
        throw new Error(`SQLite quick_check failed: ${String(check?.quick_check ?? 'unknown')}`);
      }
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA foreign_keys = ON;');
      db.exec('PRAGMA busy_timeout = 3000;');

      const currentVersion = this.readSchemaVersion(db);
      if (currentVersion < SEGMENT_DB_SCHEMA_VERSION) {
        if (dbExisted && currentVersion > 0) {
          this.createAndVerifyBackupInternal(db, `v${currentVersion}`);
        }
        this.applyMigrations(db, currentVersion);
      }
      return db;
    } catch (err) {
      try {
        db.close();
      } catch {
        // ignore
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[SegmentStore] Failed to open/migrate segments.db: ${msg}`);
      throw err;
    }
  }

  private readSchemaVersion(db: DatabaseSync): number {
    const tbl = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='schema_migrations'")
      .get() as { name?: string } | undefined;
    if (!tbl?.name) return 0;
    const row = db
      .prepare('SELECT COALESCE(MAX(version), 0) AS ver FROM schema_migrations')
      .get() as { ver?: number } | undefined;
    return Number(row?.ver ?? 0);
  }

  /**
   * Creates a WAL-consistent SQLite backup using `VACUUM INTO` and verifies it
   * with `PRAGMA quick_check`.
   */
  public createVerifiedBackup(tag = 'manual'): string {
    return this.createAndVerifyBackupInternal(this.db, tag);
  }

  private createAndVerifyBackupInternal(db: DatabaseSync, tag: string): string {
    const backupPath = createUniqueBackupPath(this.dbPath, tag);
    const escaped = backupPath.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}';`);

    if (!fs.existsSync(backupPath) || fs.statSync(backupPath).size === 0) {
      throw new Error(`Backup file missing or empty: ${backupPath}`);
    }

    const verifyDb = new DatabaseSync(backupPath);
    try {
      const check = verifyDb.prepare('PRAGMA quick_check;').get() as { quick_check?: string } | undefined;
      if (check?.quick_check !== 'ok') {
        throw new Error(`Backup integrity check failed: ${String(check?.quick_check ?? 'unknown')}`);
      }
    } finally {
      verifyDb.close();
    }
    return backupPath;
  }

  private applyMigrations(db: DatabaseSync, fromVersion: number) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      if (fromVersion < 1) {
        db.exec(`
          CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at_iso TEXT NOT NULL,
            description TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS segments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            segment_key TEXT NOT NULL UNIQUE,
            slug TEXT NOT NULL,
            name TEXT NOT NULL,
            type TEXT NOT NULL CHECK (type IN ('sprint', 'climb', 'segment')),
            world_id INTEGER NOT NULL,
            route_id INTEGER,
            route_name TEXT,
            direction TEXT CHECK (direction IN ('forward', 'reverse') OR direction IS NULL),
            length_m REAL NOT NULL,
            graph_segment_id TEXT,
            created_at_iso TEXT NOT NULL,
            updated_at_iso TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS segment_attempts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            attempt_uid TEXT NOT NULL UNIQUE,
            segment_id INTEGER NOT NULL REFERENCES segments(id),
            rider_id INTEGER NOT NULL,
            rider_name TEXT NOT NULL,
            route_id INTEGER,
            route_name TEXT,
            world_id INTEGER NOT NULL,
            lap_number INTEGER NOT NULL,
            started_at_iso TEXT NOT NULL,
            finished_at_iso TEXT NOT NULL,
            elapsed_ms INTEGER NOT NULL,
            distance_m REAL NOT NULL,
            avg_power_w REAL,
            max_power_w REAL,
            avg_wkg REAL,
            avg_speed_kmh REAL,
            max_speed_kmh REAL,
            avg_hr INTEGER,
            max_hr INTEGER,
            avg_cadence INTEGER,
            sample_count INTEGER NOT NULL,
            start_precision TEXT NOT NULL,
            finish_precision TEXT NOT NULL,
            source TEXT NOT NULL,
            is_pb INTEGER NOT NULL DEFAULT 0,
            prev_pb_ms INTEGER,
            delta_vs_prev_pb_ms INTEGER,
            created_at_iso TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS segment_pbs (
            rider_id INTEGER NOT NULL,
            segment_id INTEGER NOT NULL REFERENCES segments(id),
            best_attempt_id INTEGER NOT NULL REFERENCES segment_attempts(id),
            best_elapsed_ms INTEGER NOT NULL,
            best_achieved_at_iso TEXT NOT NULL,
            prev_best_attempt_id INTEGER REFERENCES segment_attempts(id),
            prev_best_elapsed_ms INTEGER,
            attempt_count INTEGER NOT NULL DEFAULT 1,
            updated_at_iso TEXT NOT NULL,
            PRIMARY KEY (rider_id, segment_id)
          );

          CREATE INDEX IF NOT EXISTS idx_attempts_rider_seg_time
            ON segment_attempts(rider_id, segment_id, elapsed_ms ASC);
          CREATE INDEX IF NOT EXISTS idx_attempts_seg_date
            ON segment_attempts(segment_id, finished_at_iso DESC);
          CREATE INDEX IF NOT EXISTS idx_attempts_rider_date
            ON segment_attempts(rider_id, finished_at_iso DESC);
          CREATE INDEX IF NOT EXISTS idx_pbs_rider
            ON segment_pbs(rider_id, best_elapsed_ms ASC);
        `);
        db.prepare(
          'INSERT INTO schema_migrations (version, applied_at_iso, description) VALUES (?, ?, ?)'
        ).run(1, new Date().toISOString(), 'Initial segments, segment_attempts, and segment_pbs schema');
      }
      if (fromVersion < 2) {
        const cols = db.prepare('PRAGMA table_info(segment_attempts)').all() as Array<{ name?: string }>;
        const hasSplits = cols.some((c) => c.name === 'splits_json');
        if (!hasSplits) {
          db.exec('ALTER TABLE segment_attempts ADD COLUMN splits_json TEXT;');
        }
        db.prepare(
          'INSERT INTO schema_migrations (version, applied_at_iso, description) VALUES (?, ?, ?)'
        ).run(2, new Date().toISOString(), 'Add splits_json progress checkpoints to segment_attempts');
      }
      db.exec('COMMIT;');
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  public recordCompletedAttempt(
    result: CompletedSegmentResult,
    meta?: {
      direction?: 'forward' | 'reverse';
      graphSegmentId?: string | null;
      source?: string;
    }
  ): RecordAttemptOutcome {
    if (!result || result.status !== 'COMPLETED') {
      return { recorded: false, reason: 'NOT_COMPLETED', isPb: false, prevPbMs: null, deltaVsPrevPbMs: null, attempt: null };
    }
    if (!Number.isFinite(result.riderId) || result.riderId <= 0 || !result.riderName?.trim()) {
      return { recorded: false, reason: 'INVALID_RIDER', isPb: false, prevPbMs: null, deltaVsPrevPbMs: null, attempt: null };
    }
    if (!Number.isFinite(result.worldId) || result.worldId <= 0 || !result.name?.trim()) {
      return { recorded: false, reason: 'INVALID_SEGMENT', isPb: false, prevPbMs: null, deltaVsPrevPbMs: null, attempt: null };
    }
    if (!Number.isFinite(result.elapsedMs) || result.elapsedMs < 1000 || !Number.isFinite(result.lengthM) || result.lengthM <= 0) {
      return { recorded: false, reason: 'INVALID_TIMING', isPb: false, prevPbMs: null, deltaVsPrevPbMs: null, attempt: null };
    }
    if (!Number.isFinite(result.lapNumber) || result.lapNumber < 1) {
      return { recorded: false, reason: 'INVALID_LAP', isPb: false, prevPbMs: null, deltaVsPrevPbMs: null, attempt: null };
    }
    const startedMs = Date.parse(result.startedAtIso);
    const finishedMs = Date.parse(result.finishedAtIso);
    if (!Number.isFinite(startedMs) || !Number.isFinite(finishedMs) || finishedMs <= startedMs) {
      return { recorded: false, reason: 'INVALID_TIMESTAMPS', isPb: false, prevPbMs: null, deltaVsPrevPbMs: null, attempt: null };
    }

    const direction = meta?.direction ?? inferDirection(result.slug || '', result.name);
    const graphSegmentId = meta?.graphSegmentId ?? result.graphSegmentId ?? null;
    const canonicalKey = buildCanonicalSegmentKey({
      worldId: result.worldId,
      type: result.type,
      slug: result.slug || result.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      direction,
      graphSegmentId,
    });

    // Prefer stable timing-engine attemptId combined with exact start timestamp & canonical identity.
    const attemptUid = `${result.attemptId}:${result.riderId}:${canonicalKey}:${result.lapNumber}:${Math.round(startedMs)}`;
    const nowIso = new Date().toISOString();
    const source = meta?.source || 'zwift-road-graph';

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const existingDup = this.db
        .prepare('SELECT id FROM segment_attempts WHERE attempt_uid = ?')
        .get(attemptUid) as { id?: number } | undefined;
      if (existingDup?.id) {
        this.db.exec('ROLLBACK;');
        return { recorded: false, reason: 'DUPLICATE_ATTEMPT', isPb: false, prevPbMs: null, deltaVsPrevPbMs: null, attempt: null };
      }

      // Upsert canonical segment record.
      let segRow = this.db
        .prepare('SELECT id FROM segments WHERE segment_key = ?')
        .get(canonicalKey) as { id?: number } | undefined;
      if (!segRow?.id) {
        const segIns = this.db
          .prepare(
            `INSERT INTO segments (segment_key, slug, name, type, world_id, route_id, route_name, direction, length_m, graph_segment_id, created_at_iso, updated_at_iso)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            canonicalKey,
            result.slug,
            result.name,
            result.type,
            result.worldId,
            nullableNum(result.routeId),
            result.routeName || null,
            direction,
            result.lengthM,
            graphSegmentId,
            nowIso,
            nowIso
          );
        segRow = { id: Number(segIns.lastInsertRowid) };
      } else {
        this.db
          .prepare('UPDATE segments SET name = ?, length_m = ?, updated_at_iso = ? WHERE id = ?')
          .run(result.name, result.lengthM, nowIso, segRow.id);
      }

      const segmentId = segRow.id!;

      // Check existing PB for (rider_id, segment_id).
      const pbRow = this.db
        .prepare('SELECT best_attempt_id, best_elapsed_ms, attempt_count FROM segment_pbs WHERE rider_id = ? AND segment_id = ?')
        .get(result.riderId, segmentId) as
        | { best_attempt_id: number; best_elapsed_ms: number; attempt_count: number }
        | undefined;

      const prevPbMs = pbRow ? pbRow.best_elapsed_ms : null;
      const isPb = !pbRow || result.elapsedMs < pbRow.best_elapsed_ms;
      const deltaVsPrevPbMs = prevPbMs !== null ? result.elapsedMs - prevPbMs : null;

      const splitsJson =
        Array.isArray(result.splits) && result.splits.length >= 2 ? JSON.stringify(result.splits) : null;

      const attIns = this.db
        .prepare(
          `INSERT INTO segment_attempts (
            attempt_uid, segment_id, rider_id, rider_name, route_id, route_name, world_id, lap_number,
            started_at_iso, finished_at_iso, elapsed_ms, distance_m,
            avg_power_w, max_power_w, avg_wkg, avg_speed_kmh, max_speed_kmh, avg_hr, max_hr, avg_cadence,
            sample_count, start_precision, finish_precision, source, is_pb, prev_pb_ms, delta_vs_prev_pb_ms, splits_json, created_at_iso
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          attemptUid,
          segmentId,
          result.riderId,
          result.riderName.trim(),
          nullableNum(result.routeId),
          result.routeName || null,
          result.worldId,
          result.lapNumber,
          result.startedAtIso,
          result.finishedAtIso,
          Math.round(result.elapsedMs),
          result.lengthM,
          result.sampleCount > 0 ? nullableNum(result.avgPowerW) : null,
          result.sampleCount > 0 ? nullableNum(result.maxPowerW) : null,
          result.sampleCount > 0 ? nullableNum(result.avgWkg) : null,
          result.sampleCount > 0 ? nullableNum(result.avgSpeedKmh) : null,
          result.sampleCount > 0 ? nullableNum(result.maxSpeedKmh) : null,
          nullableNum(result.avgHr),
          nullableNum(result.maxHr),
          nullableNum(result.avgCadence),
          result.sampleCount,
          result.startPrecision,
          result.finishPrecision,
          source,
          isPb ? 1 : 0,
          prevPbMs,
          deltaVsPrevPbMs,
          splitsJson,
          nowIso
        );

      const attemptId = Number(attIns.lastInsertRowid);

      if (!pbRow) {
        this.db
          .prepare(
            `INSERT INTO segment_pbs (
              rider_id, segment_id, best_attempt_id, best_elapsed_ms, best_achieved_at_iso,
              prev_best_attempt_id, prev_best_elapsed_ms, attempt_count, updated_at_iso
            ) VALUES (?, ?, ?, ?, ?, NULL, NULL, 1, ?)`
          )
          .run(result.riderId, segmentId, attemptId, Math.round(result.elapsedMs), result.finishedAtIso, nowIso);
      } else if (isPb) {
        this.db
          .prepare(
            `UPDATE segment_pbs
             SET prev_best_attempt_id = best_attempt_id,
                 prev_best_elapsed_ms = best_elapsed_ms,
                 best_attempt_id = ?,
                 best_elapsed_ms = ?,
                 best_achieved_at_iso = ?,
                 attempt_count = attempt_count + 1,
                 updated_at_iso = ?
             WHERE rider_id = ? AND segment_id = ?`
          )
          .run(attemptId, Math.round(result.elapsedMs), result.finishedAtIso, nowIso, result.riderId, segmentId);
      } else {
        this.db
          .prepare(
            `UPDATE segment_pbs
             SET attempt_count = attempt_count + 1,
                 updated_at_iso = ?
             WHERE rider_id = ? AND segment_id = ?`
          )
          .run(nowIso, result.riderId, segmentId);
      }

      this.db.exec('COMMIT;');
      const saved = this.getAttemptById(attemptId);
      return {
        recorded: true,
        isPb,
        prevPbMs,
        deltaVsPrevPbMs,
        attempt: saved,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // ignore
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[SegmentStore] Failed to record segment attempt: ${msg}`);
      throw err;
    }
  }

  public getAttemptById(id: number): StoredSegmentAttempt | null {
    const row = this.db
      .prepare(
        `SELECT a.*, s.segment_key, s.name AS segment_name, s.type AS segment_type, s.direction
         FROM segment_attempts a
         JOIN segments s ON s.id = a.segment_id
         WHERE a.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAttemptRow(row) : null;
  }

  public getRiderPb(riderId: number, segmentKey: string): StoredSegmentPb | null {
    const row = this.db
      .prepare(
        `SELECT p.*, s.segment_key, s.name AS segment_name, s.type AS segment_type, s.world_id, s.direction, s.length_m
         FROM segment_pbs p
         JOIN segments s ON s.id = p.segment_id
         WHERE p.rider_id = ? AND s.segment_key = ?`
      )
      .get(riderId, segmentKey) as Record<string, unknown> | undefined;
    return row ? this.mapPbRow(row) : null;
  }

  public getRiderPbWithSplits(
    riderId: number,
    segmentKey: string
  ): { pb: StoredSegmentPb; splits: GhostSplitPoint[] | null } | null {
    const row = this.db
      .prepare(
        `SELECT p.*, s.segment_key, s.name AS segment_name, s.type AS segment_type, s.world_id, s.direction, s.length_m, a.splits_json
         FROM segment_pbs p
         JOIN segments s ON s.id = p.segment_id
         JOIN segment_attempts a ON a.id = p.best_attempt_id
         WHERE p.rider_id = ? AND s.segment_key = ?`
      )
      .get(riderId, segmentKey) as (Record<string, unknown> & { splits_json?: string | null }) | undefined;
    if (!row) return null;
    return {
      pb: this.mapPbRow(row),
      splits: parseSplitsJson(row.splits_json),
    };
  }

  public getAllPbs(opts?: { riderId?: number; worldId?: number }): StoredSegmentPb[] {
    const clauses: string[] = [];
    const params: Array<number | string> = [];
    if (opts?.riderId !== undefined && Number.isFinite(opts.riderId)) {
      clauses.push('p.rider_id = ?');
      params.push(opts.riderId);
    }
    if (opts?.worldId !== undefined && Number.isFinite(opts.worldId)) {
      clauses.push('s.world_id = ?');
      params.push(opts.worldId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT p.*, s.segment_key, s.name AS segment_name, s.type AS segment_type, s.world_id, s.direction, s.length_m
         FROM segment_pbs p
         JOIN segments s ON s.id = p.segment_id
         ${where}
         ORDER BY p.updated_at_iso DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPbRow(r));
  }

  public getSegmentHistory(opts?: {
    riderId?: number;
    segmentKey?: string;
    worldId?: number;
    limit?: number;
  }): StoredSegmentAttempt[] {
    const clauses: string[] = [];
    const params: Array<number | string> = [];
    if (opts?.riderId !== undefined && Number.isFinite(opts.riderId)) {
      clauses.push('a.rider_id = ?');
      params.push(opts.riderId);
    }
    if (opts?.segmentKey) {
      clauses.push('s.segment_key = ?');
      params.push(opts.segmentKey);
    }
    if (opts?.worldId !== undefined && Number.isFinite(opts.worldId)) {
      clauses.push('a.world_id = ?');
      params.push(opts.worldId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.max(1, Math.min(500, Math.round(opts?.limit ?? 50)));
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT a.*, s.segment_key, s.name AS segment_name, s.type AS segment_type, s.direction
         FROM segment_attempts a
         JOIN segments s ON s.id = a.segment_id
         ${where}
         ORDER BY a.finished_at_iso DESC, a.id DESC
         LIMIT ?`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAttemptRow(r));
  }

  public getLatestAttempt(opts?: { riderId?: number; segmentKey?: string }): StoredSegmentAttempt | null {
    const list = this.getSegmentHistory({ ...opts, limit: 1 });
    return list[0] ?? null;
  }

  public compareAttempts(attemptIdA: number, attemptIdB: number): AttemptComparison | null {
    const a = this.getAttemptById(attemptIdA);
    const b = this.getAttemptById(attemptIdB);
    if (!a || !b) return null;
    return {
      attemptA: a,
      attemptB: b,
      elapsedDiffMs: a.elapsedMs - b.elapsedMs,
      avgPowerDiffW: a.avgPowerW !== null && b.avgPowerW !== null ? Number((a.avgPowerW - b.avgPowerW).toFixed(1)) : null,
      avgSpeedDiffKmh:
        a.avgSpeedKmh !== null && b.avgSpeedKmh !== null
          ? Number((a.avgSpeedKmh - b.avgSpeedKmh).toFixed(1))
          : null,
    };
  }

  public close() {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }

  private mapAttemptRow(r: Record<string, unknown>): StoredSegmentAttempt {
    return {
      id: Number(r.id),
      attemptUid: String(r.attempt_uid),
      segmentId: Number(r.segment_id),
      segmentKey: String(r.segment_key),
      segmentName: String(r.segment_name),
      segmentType: r.segment_type as StoredSegmentAttempt['segmentType'],
      direction: (r.direction as 'forward' | 'reverse' | null) ?? null,
      riderId: Number(r.rider_id),
      riderName: String(r.rider_name),
      routeId: r.route_id !== null && r.route_id !== undefined ? Number(r.route_id) : null,
      routeName: r.route_name ? String(r.route_name) : null,
      worldId: Number(r.world_id),
      lapNumber: Number(r.lap_number),
      startedAtIso: String(r.started_at_iso),
      finishedAtIso: String(r.finished_at_iso),
      elapsedMs: Number(r.elapsed_ms),
      distanceM: Number(r.distance_m),
      avgPowerW: r.avg_power_w !== null && r.avg_power_w !== undefined ? Number(r.avg_power_w) : null,
      maxPowerW: r.max_power_w !== null && r.max_power_w !== undefined ? Number(r.max_power_w) : null,
      avgWkg: r.avg_wkg !== null && r.avg_wkg !== undefined ? Number(r.avg_wkg) : null,
      avgSpeedKmh: r.avg_speed_kmh !== null && r.avg_speed_kmh !== undefined ? Number(r.avg_speed_kmh) : null,
      maxSpeedKmh: r.max_speed_kmh !== null && r.max_speed_kmh !== undefined ? Number(r.max_speed_kmh) : null,
      avgHr: r.avg_hr !== null && r.avg_hr !== undefined ? Number(r.avg_hr) : null,
      maxHr: r.max_hr !== null && r.max_hr !== undefined ? Number(r.max_hr) : null,
      avgCadence: r.avg_cadence !== null && r.avg_cadence !== undefined ? Number(r.avg_cadence) : null,
      sampleCount: Number(r.sample_count),
      startPrecision: String(r.start_precision),
      finishPrecision: String(r.finish_precision),
      source: String(r.source),
      isPb: Boolean(r.is_pb),
      prevPbMs: r.prev_pb_ms !== null && r.prev_pb_ms !== undefined ? Number(r.prev_pb_ms) : null,
      deltaVsPrevPbMs:
        r.delta_vs_prev_pb_ms !== null && r.delta_vs_prev_pb_ms !== undefined ? Number(r.delta_vs_prev_pb_ms) : null,
      splits: parseSplitsJson(typeof r.splits_json === 'string' ? r.splits_json : null),
    };
  }

  private mapPbRow(r: Record<string, unknown>): StoredSegmentPb {
    return {
      riderId: Number(r.rider_id),
      segmentId: Number(r.segment_id),
      segmentKey: String(r.segment_key),
      segmentName: String(r.segment_name),
      segmentType: r.segment_type as StoredSegmentPb['segmentType'],
      worldId: Number(r.world_id),
      direction: (r.direction as 'forward' | 'reverse' | null) ?? null,
      lengthM: Number(r.length_m),
      bestAttemptId: Number(r.best_attempt_id),
      bestElapsedMs: Number(r.best_elapsed_ms),
      bestAchievedAtIso: String(r.best_achieved_at_iso),
      prevBestAttemptId:
        r.prev_best_attempt_id !== null && r.prev_best_attempt_id !== undefined
          ? Number(r.prev_best_attempt_id)
          : null,
      prevBestElapsedMs:
        r.prev_best_elapsed_ms !== null && r.prev_best_elapsed_ms !== undefined ? Number(r.prev_best_elapsed_ms) : null,
      attemptCount: Number(r.attempt_count),
      updatedAtIso: String(r.updated_at_iso),
    };
  }
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const RIDE_HISTORY_SCHEMA_VERSION = 2;
export const DEFAULT_RIDE_HISTORY_RETENTION: number | null = null; // Unlimited by default; never silently deletes

export interface RetentionCandidate {
  id: string;
  startedAtMs: number;
  routeName: string | null;
  activeDurationSec: number;
}

export interface RetentionStatus {
  totalRides: number;
  retentionLimit: number | null;
  exceedsLimit: boolean;
  excessCount: number;
  candidatesForRemoval: RetentionCandidate[];
}

export type RideCompletionReason = 'manual' | 'auto_session_end' | 'recovered';
export type RideHistorySortField = 'date' | 'distance' | 'duration' | 'np' | 'tss';

export interface RideSummaryZoneBucket {
  zone: number;
  label: string;
  seconds: number;
  pct: number;
}

export interface RideSummaryLap {
  lapNumber: number;
  durationSec: number;
  distanceKm: number | null;
  avgPowerW: number | null;
  normalizedPowerW: number | null;
  intensityFactor: number | null;
  kj: number;
  avgHrBpm: number | null;
  avgWkg: number | null;
}

export interface RideSummaryRecord {
  id: string;
  rideKey: string;
  riderId: number;
  riderName: string;
  routeName: string | null;
  worldName: string | null;
  startedAtMs: number;
  endedAtMs: number;
  completionReason: RideCompletionReason;
  activeDurationSec: number;
  distanceKm: number | null;
  elevationGainM: number | null;
  avgPowerW: number | null;
  normalizedPowerW: number | null;
  intensityFactor: number | null;
  tss: number | null;
  totalKj: number | null;
  avgHrBpm: number | null;
  maxHrBpm: number | null;
  avgWkg: number | null;
  peak5sW: number | null;
  peak15sW: number | null;
  peak1mW: number | null;
  peak5mW: number | null;
  peak20mW: number | null;
  efficiencyFactor: number | null;
  decouplingPct: number | null;
  firstHalfEfficiency: number | null;
  secondHalfEfficiency: number | null;
  steadyStateQuality: 'GOOD' | 'VARIABLE' | 'INSUFFICIENT';
  wPrimeMinPct: number | null;
  wPrimeMaxJ: number | null;
  draftSavedKj: number | null;
  draftAvgWatts: number | null;
  zones: RideSummaryZoneBucket[] | null;
  laps: RideSummaryLap[];
  ftpW: number | null;
  weightKg: number | null;
}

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

export function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export class RideHistoryStore {
  public readonly dbPath: string;
  private db: DatabaseSync;
  private closed = false;

  constructor(dataDir?: string) {
    const dir = dataDir || getDefaultDataDir();
    fs.mkdirSync(dir, { recursive: true });
    this.dbPath = path.join(dir, 'ride-metrics-history.db');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 3000;');
    this.migrate();
  }

  public getSchemaVersion(): number {
    const row = this.db
      .prepare('SELECT MAX(version) AS v FROM ride_history_schema_migrations')
      .get() as { v: number | null } | undefined;
    return row?.v ?? 0;
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ride_history_schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at_iso TEXT NOT NULL
      );
    `);

    const currentVersion = this.getSchemaVersion();
    if (currentVersion < 1) {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS ride_summaries (
            id TEXT PRIMARY KEY,
            ride_key TEXT NOT NULL UNIQUE,
            rider_id INTEGER NOT NULL,
            rider_name TEXT NOT NULL,
            route_name TEXT,
            world_name TEXT,
            started_at_ms INTEGER NOT NULL,
            ended_at_ms INTEGER NOT NULL,
            completion_reason TEXT NOT NULL,
            active_duration_sec REAL NOT NULL,
            distance_km REAL,
            elevation_gain_m REAL,
            avg_power_w REAL,
            normalized_power_w REAL,
            intensity_factor REAL,
            tss REAL,
            total_kj REAL,
            avg_hr_bpm REAL,
            max_hr_bpm REAL,
            avg_wkg REAL,
            peak_5s_w REAL,
            peak_15s_w REAL,
            peak_1m_w REAL,
            peak_5m_w REAL,
            peak_20m_w REAL,
            efficiency_factor REAL,
            decoupling_pct REAL,
            steady_state_quality TEXT,
            summary_json TEXT NOT NULL,
            created_at_ms INTEGER NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_ride_summaries_started
            ON ride_summaries(started_at_ms DESC);

          CREATE INDEX IF NOT EXISTS idx_ride_summaries_rider
            ON ride_summaries(rider_id, started_at_ms DESC);

          INSERT INTO ride_history_schema_migrations (version, applied_at_iso)
          VALUES (1, '${new Date().toISOString()}');
        `);
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }

    if (currentVersion < 2) {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS ride_history_settings (
            key TEXT PRIMARY KEY,
            value TEXT
          );
          INSERT OR IGNORE INTO ride_history_settings (key, value)
          VALUES ('retention_limit', NULL);
          INSERT INTO ride_history_schema_migrations (version, applied_at_iso)
          VALUES (2, '${new Date().toISOString()}');
        `);
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  public saveSummary(summary: RideSummaryRecord): {
    record: RideSummaryRecord;
    deduplicated: boolean;
    retentionStatus: RetentionStatus;
  } {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = this.db
        .prepare('SELECT id FROM ride_summaries WHERE ride_key = ?')
        .get(summary.rideKey) as { id: string } | undefined;

      const effectiveId = existing?.id ?? summary.id;
      const stored: RideSummaryRecord = { ...summary, id: effectiveId };
      const json = JSON.stringify(stored);

      this.db
        .prepare(
          `INSERT INTO ride_summaries (
            id, ride_key, rider_id, rider_name, route_name, world_name,
            started_at_ms, ended_at_ms, completion_reason, active_duration_sec,
            distance_km, elevation_gain_m, avg_power_w, normalized_power_w,
            intensity_factor, tss, total_kj, avg_hr_bpm, max_hr_bpm, avg_wkg,
            peak_5s_w, peak_15s_w, peak_1m_w, peak_5m_w, peak_20m_w,
            efficiency_factor, decoupling_pct, steady_state_quality,
            summary_json, created_at_ms
          ) VALUES (
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?
          )
          ON CONFLICT(ride_key) DO UPDATE SET
            ended_at_ms = excluded.ended_at_ms,
            completion_reason = excluded.completion_reason,
            active_duration_sec = excluded.active_duration_sec,
            distance_km = excluded.distance_km,
            elevation_gain_m = excluded.elevation_gain_m,
            avg_power_w = excluded.avg_power_w,
            normalized_power_w = excluded.normalized_power_w,
            intensity_factor = excluded.intensity_factor,
            tss = excluded.tss,
            total_kj = excluded.total_kj,
            avg_hr_bpm = excluded.avg_hr_bpm,
            max_hr_bpm = excluded.max_hr_bpm,
            avg_wkg = excluded.avg_wkg,
            peak_5s_w = excluded.peak_5s_w,
            peak_15s_w = excluded.peak_15s_w,
            peak_1m_w = excluded.peak_1m_w,
            peak_5m_w = excluded.peak_5m_w,
            peak_20m_w = excluded.peak_20m_w,
            efficiency_factor = excluded.efficiency_factor,
            decoupling_pct = excluded.decoupling_pct,
            steady_state_quality = excluded.steady_state_quality,
            summary_json = excluded.summary_json`
        )
        .run(
          stored.id,
          stored.rideKey,
          stored.riderId,
          stored.riderName,
          stored.routeName,
          stored.worldName,
          stored.startedAtMs,
          stored.endedAtMs,
          stored.completionReason,
          stored.activeDurationSec,
          stored.distanceKm,
          stored.elevationGainM,
          stored.avgPowerW,
          stored.normalizedPowerW,
          stored.intensityFactor,
          stored.tss,
          stored.totalKj,
          stored.avgHrBpm,
          stored.maxHrBpm,
          stored.avgWkg,
          stored.peak5sW,
          stored.peak15sW,
          stored.peak1mW,
          stored.peak5mW,
          stored.peak20mW,
          stored.efficiencyFactor,
          stored.decouplingPct,
          stored.steadyStateQuality,
          json,
          Date.now()
        );

      this.db.exec('COMMIT;');
      const retentionStatus = this.getRetentionStatus();
      return { record: stored, deduplicated: Boolean(existing), retentionStatus };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public getRetentionLimit(): number | null {
    const row = this.db
      .prepare(`SELECT value FROM ride_history_settings WHERE key = 'retention_limit'`)
      .get() as { value: string | null } | undefined;
    if (!row || row.value === null) return null;
    const parsed = Number(row.value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  }

  public setRetentionLimit(limit: number | null): RetentionStatus {
    if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > 10_000)) {
      throw new Error('Retention limit must be null (unlimited) or an integer between 1 and 10000');
    }
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db
        .prepare(
          `INSERT INTO ride_history_settings (key, value) VALUES ('retention_limit', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        )
        .run(limit === null ? null : String(limit));
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
    return this.getRetentionStatus();
  }

  public getRetentionStatus(): RetentionStatus {
    const countRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM ride_summaries')
      .get() as { cnt: number };
    const totalRides = Number(countRow?.cnt ?? 0);
    const retentionLimit = this.getRetentionLimit();
    const excessCount =
      retentionLimit !== null && totalRides > retentionLimit ? totalRides - retentionLimit : 0;
    const candidatesForRemoval =
      excessCount > 0
        ? (this.db
            .prepare(
              `SELECT id, started_at_ms AS startedAtMs, route_name AS routeName, active_duration_sec AS activeDurationSec
               FROM ride_summaries
               ORDER BY started_at_ms ASC
               LIMIT ?`
            )
            .all(excessCount) as unknown as RetentionCandidate[])
        : [];
    return {
      totalRides,
      retentionLimit,
      exceedsLimit: excessCount > 0,
      excessCount,
      candidatesForRemoval,
    };
  }

  public pruneExcessRides(confirm: boolean): { deletedCount: number; retentionStatus: RetentionStatus } {
    if (!confirm) {
      throw new Error('Explicit user confirmation is required before removing older rides');
    }
    const status = this.getRetentionStatus();
    if (status.excessCount <= 0) {
      return { deletedCount: 0, retentionStatus: status };
    }
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const ids = status.candidatesForRemoval.map((c) => c.id);
      const placeholders = ids.map(() => '?').join(',');
      const res = this.db
        .prepare(`DELETE FROM ride_summaries WHERE id IN (${placeholders})`)
        .run(...ids);
      this.db.exec('COMMIT;');
      return { deletedCount: Number(res.changes), retentionStatus: this.getRetentionStatus() };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public listSummaries(options?: {
    riderId?: number | null;
    sortBy?: RideHistorySortField;
    sortDir?: 'asc' | 'desc';
    limit?: number;
  }): RideSummaryRecord[] {
    const sortColMap: Record<RideHistorySortField, string> = {
      date: 'started_at_ms',
      distance: 'COALESCE(distance_km, -1)',
      duration: 'active_duration_sec',
      np: 'COALESCE(normalized_power_w, -1)',
      tss: 'COALESCE(tss, -1)',
    };
    const col = sortColMap[options?.sortBy ?? 'date'] ?? 'started_at_ms';
    const dir = options?.sortDir === 'asc' ? 'ASC' : 'DESC';
    const limit = Math.max(1, Math.min(10_000, options?.limit ?? 1000));

    const where = options?.riderId !== undefined && options?.riderId !== null ? 'WHERE rider_id = ?' : '';
    const sql = `SELECT summary_json FROM ride_summaries ${where} ORDER BY ${col} ${dir}, started_at_ms DESC LIMIT ?`;
    const rows =
      where !== ''
        ? (this.db.prepare(sql).all(options!.riderId!, limit) as Array<{ summary_json: string }>)
        : (this.db.prepare(sql).all(limit) as Array<{ summary_json: string }>);

    return rows
      .map((r) => {
        try {
          return JSON.parse(r.summary_json) as RideSummaryRecord;
        } catch {
          return null;
        }
      })
      .filter((r): r is RideSummaryRecord => r !== null);
  }

  public getSummary(id: string): RideSummaryRecord | null {
    const row = this.db
      .prepare('SELECT summary_json FROM ride_summaries WHERE id = ?')
      .get(id) as { summary_json: string } | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.summary_json) as RideSummaryRecord;
    } catch {
      return null;
    }
  }

  public deleteSummary(id: string): boolean {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const res = this.db.prepare('DELETE FROM ride_summaries WHERE id = ?').run(id);
      this.db.exec('COMMIT;');
      return Number(res.changes) > 0;
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public close(): void {
    if (!this.closed) {
      this.db.close();
      this.closed = true;
    }
  }
}

export function exportRideHistoryCsv(records: RideSummaryRecord[]): string {
  const header = [
    'Ride ID',
    'Date (UTC)',
    'Rider',
    'Route',
    'World',
    'Duration (s)',
    'Distance (km)',
    'Elevation (m)',
    'Avg Power (W)',
    'NP (W)',
    'IF',
    'TSS',
    'Work (kJ)',
    'Avg HR (bpm)',
    'Max HR (bpm)',
    'Avg W/kg',
    'Peak 5s (W)',
    'Peak 15s (W)',
    'Peak 1m (W)',
    'Peak 5m (W)',
    'Peak 20m (W)',
    'EF (W/bpm)',
    'Decoupling (%)',
    'Steady-State Quality',
  ]
    .map(csvEscape)
    .join(',');

  const lines = records.map((r) =>
    [
      r.id,
      new Date(r.startedAtMs).toISOString(),
      r.riderName,
      r.routeName,
      r.worldName,
      Math.round(r.activeDurationSec),
      r.distanceKm,
      r.elevationGainM,
      r.avgPowerW,
      r.normalizedPowerW,
      r.intensityFactor,
      r.tss,
      r.totalKj,
      r.avgHrBpm,
      r.maxHrBpm,
      r.avgWkg,
      r.peak5sW,
      r.peak15sW,
      r.peak1mW,
      r.peak5mW,
      r.peak20mW,
      r.efficiencyFactor,
      r.decouplingPct,
      r.steadyStateQuality,
    ]
      .map(csvEscape)
      .join(',')
  );

  return [header, ...lines].join('\n');
}

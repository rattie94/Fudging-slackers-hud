import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const RACE_INTEL_SCHEMA_VERSION = 1;
export const DEFAULT_SESSION_RETENTION_LIMIT = 100;
export const MAX_SESSION_RETENTION_LIMIT = 500;
export const MIN_SESSION_RETENTION_LIMIT = 10;

export type RaceSessionType =
  | 'free_ride'
  | 'group_ride'
  | 'structured_race'
  | 'chase_race'
  | 'ttt'
  | 'training';

export type RaceMode =
  | 'auto'
  | 'chase'
  | 'scratch_crit'
  | 'points_sprint'
  | 'hill_climb'
  | 'elimination'
  | 'itt'
  | 'ttt'
  | 'ladder'
  | 'group_ride';

export type PredictionConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'INSUFFICIENT';

export interface RaceSessionRecord {
  id: string;
  sessionKey: string;
  riderId: number;
  riderName: string;
  sessionType: RaceSessionType;
  raceMode: RaceMode;
  eventId: number | null;
  eventName: string | null;
  routeName: string | null;
  worldName: string | null;
  startedAtMs: number;
  endedAtMs: number | null;
  status: 'active' | 'completed' | 'interrupted';
  durationSec: number;
  distanceKm: number;
  avgPowerW: number | null;
  maxPowerW: number | null;
  normalizedPowerW: number | null;
  peak5sW: number | null;
  peak1mW: number | null;
  peak5mW: number | null;
  peak20mW: number | null;
  avgWkg: number | null;
  minWPrimePct: number | null;
  segmentCompletions: Array<{
    name: string;
    type: string;
    elapsedMs: number;
    isNewPb: boolean;
    completedAtMs: number;
  }>;
  summary: Record<string, unknown>;
}

export interface ChaseGapSampleRecord {
  id?: number;
  sessionId: string;
  tsMs: number;
  elapsedSec: number;
  gapSec: number;
  closingSecPerKm: number | null;
  gapStatus: string;
  leaderSpeedKmh: number | null;
  chaserSpeedKmh: number | null;
  leaderCount: number | null;
  chaserCount: number | null;
  confidence: PredictionConfidence;
}

export interface ChaseEventRecord {
  id?: number;
  sessionId: string;
  tsMs: number;
  elapsedSec: number;
  eventType:
    | 'breakaway'
    | 'bridge_attempt'
    | 'catch_confirmed'
    | 'momentum_lost'
    | 'rider_dropped';
  athleteId: number | null;
  athleteName: string | null;
  detail: string;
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

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export class RaceIntelStore {
  public readonly dbPath: string;
  private db: DatabaseSync;
  private closed = false;

  constructor(dataDir?: string) {
    const dir = dataDir || getDefaultDataDir();
    fs.mkdirSync(dir, { recursive: true });
    this.dbPath = path.join(dir, 'raceintel.db');
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 3000;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS race_schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at_iso TEXT NOT NULL
      );
    `);

    const row = this.db
      .prepare('SELECT MAX(version) AS v FROM race_schema_migrations')
      .get() as { v: number | null } | undefined;
    const currentVersion = row?.v ?? 0;

    if (currentVersion < 1) {
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS race_sessions (
            id TEXT PRIMARY KEY,
            session_key TEXT NOT NULL UNIQUE,
            rider_id INTEGER NOT NULL,
            rider_name TEXT NOT NULL,
            session_type TEXT NOT NULL,
            race_mode TEXT NOT NULL,
            event_id INTEGER,
            event_name TEXT,
            route_name TEXT,
            world_name TEXT,
            started_at_ms INTEGER NOT NULL,
            ended_at_ms INTEGER,
            status TEXT NOT NULL,
            duration_sec REAL NOT NULL DEFAULT 0,
            distance_km REAL NOT NULL DEFAULT 0,
            avg_power_w REAL,
            max_power_w REAL,
            normalized_power_w REAL,
            peak_5s_w REAL,
            peak_1m_w REAL,
            peak_5m_w REAL,
            peak_20m_w REAL,
            avg_wkg REAL,
            min_w_prime_pct REAL,
            segment_completions_json TEXT NOT NULL DEFAULT '[]',
            summary_json TEXT NOT NULL DEFAULT '{}'
          );

          CREATE INDEX IF NOT EXISTS idx_race_sessions_started
            ON race_sessions(started_at_ms DESC);

          CREATE TABLE IF NOT EXISTS chase_gap_samples (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL REFERENCES race_sessions(id) ON DELETE CASCADE,
            ts_ms INTEGER NOT NULL,
            elapsed_sec REAL NOT NULL,
            gap_sec REAL NOT NULL,
            closing_sec_per_km REAL,
            gap_status TEXT NOT NULL,
            leader_speed_kmh REAL,
            chaser_speed_kmh REAL,
            leader_count INTEGER,
            chaser_count INTEGER,
            confidence TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_chase_samples_session_ts
            ON chase_gap_samples(session_id, ts_ms ASC);

          CREATE TABLE IF NOT EXISTS chase_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id TEXT NOT NULL REFERENCES race_sessions(id) ON DELETE CASCADE,
            ts_ms INTEGER NOT NULL,
            elapsed_sec REAL NOT NULL,
            event_type TEXT NOT NULL,
            athlete_id INTEGER,
            athlete_name TEXT,
            detail TEXT NOT NULL
          );

          CREATE INDEX IF NOT EXISTS idx_chase_events_session_ts
            ON chase_events(session_id, ts_ms ASC);
        `);

        this.db
          .prepare('INSERT INTO race_schema_migrations (version, applied_at_iso) VALUES (?, ?)')
          .run(1, new Date().toISOString());
        this.db.exec('COMMIT;');
      } catch (err) {
        try {
          this.db.exec('ROLLBACK;');
        } catch {
          // ignore
        }
        throw err;
      }
    }
  }

  public recoverInterruptedSessions(nowMs = Date.now()): number {
    if (this.closed) return 0;
    const res = this.db
      .prepare(
        `UPDATE race_sessions
         SET status = 'interrupted',
             ended_at_ms = COALESCE(ended_at_ms, ?)
         WHERE status = 'active'`
      )
      .run(nowMs);
    return Number(res.changes ?? 0);
  }

  public upsertSession(session: RaceSessionRecord): void {
    if (this.closed) return;
    this.db
      .prepare(
        `INSERT INTO race_sessions (
          id, session_key, rider_id, rider_name, session_type, race_mode,
          event_id, event_name, route_name, world_name,
          started_at_ms, ended_at_ms, status, duration_sec, distance_km,
          avg_power_w, max_power_w, normalized_power_w,
          peak_5s_w, peak_1m_w, peak_5m_w, peak_20m_w,
          avg_wkg, min_w_prime_pct, segment_completions_json, summary_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_key) DO UPDATE SET
          rider_name = excluded.rider_name,
          session_type = excluded.session_type,
          race_mode = excluded.race_mode,
          event_id = excluded.event_id,
          event_name = excluded.event_name,
          route_name = excluded.route_name,
          world_name = excluded.world_name,
          ended_at_ms = excluded.ended_at_ms,
          status = excluded.status,
          duration_sec = excluded.duration_sec,
          distance_km = excluded.distance_km,
          avg_power_w = excluded.avg_power_w,
          max_power_w = excluded.max_power_w,
          normalized_power_w = excluded.normalized_power_w,
          peak_5s_w = excluded.peak_5s_w,
          peak_1m_w = excluded.peak_1m_w,
          peak_5m_w = excluded.peak_5m_w,
          peak_20m_w = excluded.peak_20m_w,
          avg_wkg = excluded.avg_wkg,
          min_w_prime_pct = excluded.min_w_prime_pct,
          segment_completions_json = excluded.segment_completions_json,
          summary_json = excluded.summary_json`
      )
      .run(
        session.id,
        session.sessionKey,
        session.riderId,
        session.riderName,
        session.sessionType,
        session.raceMode,
        session.eventId,
        session.eventName,
        session.routeName,
        session.worldName,
        session.startedAtMs,
        session.endedAtMs,
        session.status,
        session.durationSec,
        session.distanceKm,
        session.avgPowerW,
        session.maxPowerW,
        session.normalizedPowerW,
        session.peak5sW,
        session.peak1mW,
        session.peak5mW,
        session.peak20mW,
        session.avgWkg,
        session.minWPrimePct,
        JSON.stringify(session.segmentCompletions ?? []),
        JSON.stringify(session.summary ?? {})
      );
  }

  public addChaseSample(sample: ChaseGapSampleRecord): void {
    if (this.closed) return;
    this.db
      .prepare(
        `INSERT INTO chase_gap_samples (
          session_id, ts_ms, elapsed_sec, gap_sec, closing_sec_per_km, gap_status,
          leader_speed_kmh, chaser_speed_kmh, leader_count, chaser_count, confidence
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        sample.sessionId,
        sample.tsMs,
        sample.elapsedSec,
        sample.gapSec,
        sample.closingSecPerKm,
        sample.gapStatus,
        sample.leaderSpeedKmh,
        sample.chaserSpeedKmh,
        sample.leaderCount,
        sample.chaserCount,
        sample.confidence
      );
  }

  public addChaseEvent(event: ChaseEventRecord): void {
    if (this.closed) return;
    this.db
      .prepare(
        `INSERT INTO chase_events (
          session_id, ts_ms, elapsed_sec, event_type, athlete_id, athlete_name, detail
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        event.sessionId,
        event.tsMs,
        event.elapsedSec,
        event.eventType,
        event.athleteId,
        event.athleteName,
        event.detail
      );
  }

  private mapRow(row: Record<string, unknown>): RaceSessionRecord {
    let segmentCompletions: RaceSessionRecord['segmentCompletions'] = [];
    let summary: Record<string, unknown> = {};
    try {
      segmentCompletions = JSON.parse(String(row.segment_completions_json || '[]'));
    } catch {
      segmentCompletions = [];
    }
    try {
      summary = JSON.parse(String(row.summary_json || '{}'));
    } catch {
      summary = {};
    }
    return {
      id: String(row.id),
      sessionKey: String(row.session_key),
      riderId: Number(row.rider_id),
      riderName: String(row.rider_name),
      sessionType: String(row.session_type) as RaceSessionType,
      raceMode: String(row.race_mode) as RaceMode,
      eventId: row.event_id === null ? null : Number(row.event_id),
      eventName: row.event_name === null ? null : String(row.event_name),
      routeName: row.route_name === null ? null : String(row.route_name),
      worldName: row.world_name === null ? null : String(row.world_name),
      startedAtMs: Number(row.started_at_ms),
      endedAtMs: row.ended_at_ms === null ? null : Number(row.ended_at_ms),
      status: String(row.status) as RaceSessionRecord['status'],
      durationSec: Number(row.duration_sec),
      distanceKm: Number(row.distance_km),
      avgPowerW: row.avg_power_w === null ? null : Number(row.avg_power_w),
      maxPowerW: row.max_power_w === null ? null : Number(row.max_power_w),
      normalizedPowerW: row.normalized_power_w === null ? null : Number(row.normalized_power_w),
      peak5sW: row.peak_5s_w === null ? null : Number(row.peak_5s_w),
      peak1mW: row.peak_1m_w === null ? null : Number(row.peak_1m_w),
      peak5mW: row.peak_5m_w === null ? null : Number(row.peak_5m_w),
      peak20mW: row.peak_20m_w === null ? null : Number(row.peak_20m_w),
      avgWkg: row.avg_wkg === null ? null : Number(row.avg_wkg),
      minWPrimePct: row.min_w_prime_pct === null ? null : Number(row.min_w_prime_pct),
      segmentCompletions: Array.isArray(segmentCompletions) ? segmentCompletions : [],
      summary: summary && typeof summary === 'object' ? summary : {},
    };
  }

  public listSessions(limit = 50): RaceSessionRecord[] {
    if (this.closed) return [];
    const clamped = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db
      .prepare('SELECT * FROM race_sessions ORDER BY started_at_ms DESC LIMIT ?')
      .all(clamped) as Record<string, unknown>[];
    return rows.map((r) => this.mapRow(r));
  }

  public getSession(id: string): RaceSessionRecord | null {
    if (this.closed) return null;
    const row = this.db
      .prepare('SELECT * FROM race_sessions WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapRow(row) : null;
  }

  public getChaseSamples(sessionId: string, limit = 500): ChaseGapSampleRecord[] {
    if (this.closed) return [];
    const clamped = Math.max(1, Math.min(2000, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM chase_gap_samples
         WHERE session_id = ?
         ORDER BY ts_ms ASC
         LIMIT ?`
      )
      .all(sessionId, clamped) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      sessionId: String(r.session_id),
      tsMs: Number(r.ts_ms),
      elapsedSec: Number(r.elapsed_sec),
      gapSec: Number(r.gap_sec),
      closingSecPerKm: r.closing_sec_per_km === null ? null : Number(r.closing_sec_per_km),
      gapStatus: String(r.gap_status),
      leaderSpeedKmh: r.leader_speed_kmh === null ? null : Number(r.leader_speed_kmh),
      chaserSpeedKmh: r.chaser_speed_kmh === null ? null : Number(r.chaser_speed_kmh),
      leaderCount: r.leader_count === null ? null : Number(r.leader_count),
      chaserCount: r.chaser_count === null ? null : Number(r.chaser_count),
      confidence: String(r.confidence) as PredictionConfidence,
    }));
  }

  public getChaseEvents(sessionId: string, limit = 200): ChaseEventRecord[] {
    if (this.closed) return [];
    const clamped = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT * FROM chase_events
         WHERE session_id = ?
         ORDER BY ts_ms ASC
         LIMIT ?`
      )
      .all(sessionId, clamped) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      sessionId: String(r.session_id),
      tsMs: Number(r.ts_ms),
      elapsedSec: Number(r.elapsed_sec),
      eventType: String(r.event_type) as ChaseEventRecord['eventType'],
      athleteId: r.athlete_id === null ? null : Number(r.athlete_id),
      athleteName: r.athlete_name === null ? null : String(r.athlete_name),
      detail: String(r.detail),
    }));
  }

  public enforceRetention(maxSessions = DEFAULT_SESSION_RETENTION_LIMIT): number {
    if (this.closed) return 0;
    const limit = Math.max(
      MIN_SESSION_RETENTION_LIMIT,
      Math.min(MAX_SESSION_RETENTION_LIMIT, Math.floor(maxSessions))
    );
    const res = this.db
      .prepare(
        `DELETE FROM race_sessions
         WHERE status != 'active'
           AND id NOT IN (
             SELECT id FROM race_sessions
             ORDER BY started_at_ms DESC
             LIMIT ?
           )`
      )
      .run(limit);
    return Number(res.changes ?? 0);
  }

  public exportSessionJson(id: string): string | null {
    const session = this.getSession(id);
    if (!session) return null;
    const samples = this.getChaseSamples(id, 1000);
    const events = this.getChaseEvents(id, 500);
    return JSON.stringify(
      {
        exportSchemaVersion: 1,
        exportedAtIso: new Date().toISOString(),
        session,
        chaseSamples: samples,
        chaseEvents: events,
      },
      null,
      2
    );
  }

  public exportSessionsCsv(sessions: RaceSessionRecord[]): string {
    const header = [
      'id',
      'started_at_iso',
      'ended_at_iso',
      'status',
      'rider_id',
      'rider_name',
      'session_type',
      'race_mode',
      'event_name',
      'route_name',
      'world_name',
      'duration_sec',
      'distance_km',
      'avg_power_w',
      'max_power_w',
      'normalized_power_w',
      'peak_5s_w',
      'peak_1m_w',
      'peak_5m_w',
      'peak_20m_w',
      'avg_wkg',
      'min_w_prime_pct',
      'segment_completions',
    ].join(',');
    const lines = sessions.map((s) =>
      [
        csvCell(s.id),
        csvCell(new Date(s.startedAtMs).toISOString()),
        csvCell(s.endedAtMs ? new Date(s.endedAtMs).toISOString() : ''),
        csvCell(s.status),
        csvCell(s.riderId),
        csvCell(s.riderName),
        csvCell(s.sessionType),
        csvCell(s.raceMode),
        csvCell(s.eventName ?? ''),
        csvCell(s.routeName ?? ''),
        csvCell(s.worldName ?? ''),
        csvCell(s.durationSec.toFixed(1)),
        csvCell(s.distanceKm.toFixed(2)),
        csvCell(s.avgPowerW ?? ''),
        csvCell(s.maxPowerW ?? ''),
        csvCell(s.normalizedPowerW ?? ''),
        csvCell(s.peak5sW ?? ''),
        csvCell(s.peak1mW ?? ''),
        csvCell(s.peak5mW ?? ''),
        csvCell(s.peak20mW ?? ''),
        csvCell(s.avgWkg ?? ''),
        csvCell(s.minWPrimePct ?? ''),
        csvCell(s.segmentCompletions.length),
      ].join(',')
    );
    return [header, ...lines].join('\n');
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }
}

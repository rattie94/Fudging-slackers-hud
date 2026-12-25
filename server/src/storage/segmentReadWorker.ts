import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import type { GhostSplitPoint } from '../segments/liveGhost.js';
import { parseSplitsJson, type StoredSegmentPb } from './segmentStore.js';

export interface PbLookupResult {
  pb: StoredSegmentPb;
  splits: GhostSplitPoint[] | null;
}

type WorkerRequest =
  | { type: 'lookup'; reqId: number; riderId: number; segmentKey: string }
  | { type: 'close' };

type WorkerResponse =
  | { type: 'result'; reqId: number; ok: true; data: PbLookupResult | null }
  | { type: 'result'; reqId: number; ok: false; error: string }
  | { type: 'closed' };

function runWorkerLoop() {
  const { dbPath } = workerData as { dbPath: string };
  let db: DatabaseSync | null = null;

  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA query_only = ON;');
    db.exec('PRAGMA busy_timeout = 1000;');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[segmentReadWorker] Failed to open read-only DB: ${msg}`);
  }

  parentPort?.on('message', (msg: WorkerRequest) => {
    if (msg.type === 'close') {
      try {
        db?.close();
      } catch {
        // ignore
      }
      db = null;
      parentPort?.postMessage({ type: 'closed' } satisfies WorkerResponse);
      return;
    }

    if (msg.type === 'lookup') {
      if (!db) {
        parentPort?.postMessage({
          type: 'result',
          reqId: msg.reqId,
          ok: false,
          error: 'Read-only database not available',
        } satisfies WorkerResponse);
        return;
      }
      try {
        const row = db
          .prepare(
            `SELECT p.*, s.segment_key, s.name AS segment_name, s.type AS segment_type, s.world_id, s.direction, s.length_m, a.splits_json
             FROM segment_pbs p
             JOIN segments s ON s.id = p.segment_id
             LEFT JOIN segment_attempts a ON a.id = p.best_attempt_id
             WHERE p.rider_id = ? AND s.segment_key = ?`
          )
          .get(msg.riderId, msg.segmentKey) as (Record<string, unknown> & { splits_json?: string | null }) | undefined;

        if (!row) {
          parentPort?.postMessage({
            type: 'result',
            reqId: msg.reqId,
            ok: true,
            data: null,
          } satisfies WorkerResponse);
          return;
        }

        const data: PbLookupResult = {
          pb: {
            riderId: Number(row.rider_id),
            segmentId: Number(row.segment_id),
            segmentKey: String(row.segment_key),
            segmentName: String(row.segment_name),
            segmentType: row.segment_type as StoredSegmentPb['segmentType'],
            worldId: Number(row.world_id),
            direction: (row.direction as 'forward' | 'reverse' | null) ?? null,
            lengthM: Number(row.length_m),
            bestAttemptId: Number(row.best_attempt_id),
            bestElapsedMs: Number(row.best_elapsed_ms),
            bestAchievedAtIso: String(row.best_achieved_at_iso),
            prevBestAttemptId:
              row.prev_best_attempt_id !== null && row.prev_best_attempt_id !== undefined
                ? Number(row.prev_best_attempt_id)
                : null,
            prevBestElapsedMs:
              row.prev_best_elapsed_ms !== null && row.prev_best_elapsed_ms !== undefined
                ? Number(row.prev_best_elapsed_ms)
                : null,
            attemptCount: Number(row.attempt_count),
            updatedAtIso: String(row.updated_at_iso),
          },
          splits: parseSplitsJson(row.splits_json),
        };

        parentPort?.postMessage({
          type: 'result',
          reqId: msg.reqId,
          ok: true,
          data,
        } satisfies WorkerResponse);
      } catch (err) {
        parentPort?.postMessage({
          type: 'result',
          reqId: msg.reqId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        } satisfies WorkerResponse);
      }
    }
  });
}

if (!isMainThread) {
  runWorkerLoop();
}

/**
 * Main-thread client for the dedicated read-only SQLite PB lookup worker.
 * Never performs synchronous SQLite reads on the telemetry event loop.
 */
export class SegmentReadClient {
  private worker: Worker | null = null;
  private nextReqId = 1;
  private pending = new Map<
    number,
    { resolve: (res: PbLookupResult | null) => void; reject: (err: Error) => void }
  >();
  private closed = false;
  private closeAckResolve: (() => void) | null = null;

  constructor(private readonly dbPath: string) {
    this.spawnWorker();
  }

  private spawnWorker() {
    if (this.closed) return;
    const worker = new Worker(new URL('./segmentReadWorker.js', import.meta.url), {
      workerData: { dbPath: this.dbPath },
    });
    worker.unref?.();
    this.worker = worker;

    worker.on('message', (msg: WorkerResponse) => {
      if (msg.type === 'closed') {
        this.closeAckResolve?.();
        this.closeAckResolve = null;
        return;
      }
      if (msg.type === 'result') {
        const entry = this.pending.get(msg.reqId);
        if (!entry) return;
        this.pending.delete(msg.reqId);
        if (msg.ok) {
          entry.resolve(msg.data);
        } else {
          entry.reject(new Error(msg.error));
        }
      }
    });

    worker.on('error', (err) => {
      console.error(`[SegmentReadClient] Worker error: ${err.message}`);
      this.rejectAllPending(err);
      this.worker = null;
    });

    worker.on('exit', (code) => {
      if (!this.closed && code !== 0) {
        this.rejectAllPending(new Error(`Worker exited unexpectedly with code ${code}`));
      }
      this.closeAckResolve?.();
      this.closeAckResolve = null;
      this.worker = null;
    });
  }

  private rejectAllPending(err: Error) {
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
  }

  public lookupPb(riderId: number, segmentKey: string): Promise<PbLookupResult | null> {
    if (this.closed) {
      return Promise.reject(new Error('SegmentReadClient is closed'));
    }
    if (!this.worker) {
      return Promise.reject(new Error('SegmentReadClient worker is not running'));
    }
    const reqId = this.nextReqId++;
    return new Promise<PbLookupResult | null>((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject });
      try {
        this.worker!.postMessage({
          type: 'lookup',
          reqId,
          riderId,
          segmentKey,
        } satisfies WorkerRequest);
      } catch (err) {
        this.pending.delete(reqId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /**
   * Sends an explicit close message and waits for worker acknowledgement
   * before terminating, with a 500ms timeout fallback.
   */
  public async close(timeoutMs = 500): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.rejectAllPending(new Error('SegmentReadClient closing'));

    const worker = this.worker;
    this.worker = null;
    if (!worker) return;

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.closeAckResolve = null;
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      this.closeAckResolve = done;
      try {
        worker.postMessage({ type: 'close' } satisfies WorkerRequest);
      } catch {
        done();
      }
    });

    try {
      await worker.terminate();
    } catch {
      // ignore
    }
  }
}

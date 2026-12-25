import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_RING_ENTRIES = 500;
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const FLUSH_INTERVAL_MS = 2_000;
const SUMMARY_INTERVAL_MS = 2_000;
const SAMPLE_ABSENT_REPLACE_MS = 30_000;

export function isNearbyDiagEnabled(): boolean {
  return process.env.FS_DIAG_NEARBY === '1';
}

export function getNearbyDiagLogPath(): string {
  const baseDir =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));
  return path.join(baseDir, 'Zwift Chase HUD', 'nearby-diag.log');
}

class NearbyDiagLogger {
  private ring: string[] = [];
  private pendingLines: string[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private sampleIds: number[] = [];
  private sampleLastSeenAt = new Map<number, number>();
  private lastSummaryAt = new Map<string, number>();

  private ensureTimer() {
    if (this.flushTimer) return;
    this.flushTimer = setInterval(() => {
      this.flushToDisk();
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref?.();
  }

  public record(event: string, data: Record<string, unknown>, throttleKey?: string) {
    if (!isNearbyDiagEnabled()) return;
    try {
      const now = Date.now();
      if (throttleKey) {
        const prev = this.lastSummaryAt.get(throttleKey) ?? 0;
        if (now - prev < SUMMARY_INTERVAL_MS) return;
        this.lastSummaryAt.set(throttleKey, now);
      }
      const line = JSON.stringify({ ts: now, iso: new Date(now).toISOString(), event, ...data });
      this.ring.push(line);
      if (this.ring.length > MAX_RING_ENTRIES) {
        this.ring.shift();
      }
      this.pendingLines.push(line);
      if (this.pendingLines.length >= 50) {
        this.flushToDisk();
      } else {
        this.ensureTimer();
      }
    } catch {
      // Never allow diagnostics to throw into live Zwift processing
    }
  }

  public updateSampleRiders(candidateIds: readonly number[], watchedId: number | null, now = Date.now()): number[] {
    if (!isNearbyDiagEnabled()) return [];
    try {
      const candidateSet = new Set(candidateIds);
      for (const id of this.sampleIds) {
        if (candidateSet.has(id)) {
          this.sampleLastSeenAt.set(id, now);
        }
      }
      this.sampleIds = this.sampleIds.filter((id) => {
        if (id === watchedId) return false;
        const last = this.sampleLastSeenAt.get(id) ?? now;
        return now - last <= SAMPLE_ABSENT_REPLACE_MS;
      });
      for (const id of candidateIds) {
        if (this.sampleIds.length >= 5) break;
        if (id === watchedId || this.sampleIds.includes(id)) continue;
        this.sampleIds.push(id);
        this.sampleLastSeenAt.set(id, now);
      }
      return [...this.sampleIds];
    } catch {
      return [];
    }
  }

  public getSampleIds(): number[] {
    if (!isNearbyDiagEnabled()) return [];
    return [...this.sampleIds];
  }

  public flushToDisk() {
    if (!isNearbyDiagEnabled() || this.pendingLines.length === 0) return;
    try {
      const logPath = getNearbyDiagLogPath();
      const dir = path.dirname(logPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(logPath)) {
        const stat = fs.statSync(logPath);
        if (stat.size >= MAX_LOG_BYTES) {
          const rotated = `${logPath}.1`;
          try {
            if (fs.existsSync(rotated)) fs.unlinkSync(rotated);
            fs.renameSync(logPath, rotated);
          } catch {
            fs.truncateSync(logPath, 0);
          }
        }
      }
      const chunk = `${this.pendingLines.join('\n')}\n`;
      this.pendingLines = [];
      fs.appendFileSync(logPath, chunk, 'utf8');
    } catch {
      this.pendingLines = [];
    }
  }
}

export const nearbyDiag = new NearbyDiagLogger();

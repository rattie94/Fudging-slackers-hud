import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_LOG_BYTES = 2 * 1024 * 1024;
const FLUSH_INTERVAL_MS = 2_000;
const THROTTLE_MS = 2_000;

export function getRoadSegmentDiagLogPath(): string {
  const baseDir =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));
  return path.join(baseDir, 'Zwift Chase HUD', 'road-segment-diag.log');
}

class RoadSegmentDiagLogger {
  private pendingLines: string[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private lastStateByKey = new Map<string, { sig: string; atMs: number }>();

  private ensureTimer() {
    if (this.flushTimer) return;
    this.flushTimer = setInterval(() => {
      this.flushToDisk();
    }, FLUSH_INTERVAL_MS);
    this.flushTimer.unref?.();
  }

  public record(
    event: string,
    data: Record<string, unknown>,
    stateKey: string,
    stateSignature: string
  ) {
    try {
      const now = Date.now();
      const prev = this.lastStateByKey.get(stateKey);
      if (prev && prev.sig === stateSignature && now - prev.atMs < THROTTLE_MS) {
        return;
      }
      this.lastStateByKey.set(stateKey, { sig: stateSignature, atMs: now });
      const payload = {
        ts: new Date(now).toISOString(),
        event,
        ...data,
      };
      const line = `ROAD_SEGMENT_DIAGNOSTIC ${JSON.stringify(payload)}`;
      this.pendingLines.push(line);
      if (this.pendingLines.length > 500) {
        this.pendingLines.splice(0, this.pendingLines.length - 500);
      }
      if (!prev || prev.sig !== stateSignature) {
        console.info(line);
      }
      this.ensureTimer();
    } catch {
      // Never allow diagnostics to interrupt telemetry processing
    }
  }

  public flushToDisk() {
    if (this.pendingLines.length === 0) return;
    const lines = this.pendingLines.splice(0, this.pendingLines.length);
    try {
      const fp = getRoadSegmentDiagLogPath();
      fs.mkdirSync(path.dirname(fp), { recursive: true });
      if (fs.existsSync(fp)) {
        const st = fs.statSync(fp);
        if (st.size > MAX_LOG_BYTES) {
          const existing = fs.readFileSync(fp, 'utf8');
          const trimmed = existing.slice(Math.floor(existing.length / 2));
          fs.writeFileSync(fp, trimmed, 'utf8');
        }
      }
      fs.appendFileSync(fp, `${lines.join('\n')}\n`, 'utf8');
    } catch {
      // ignore disk errors
    }
  }
}

export const roadSegmentDiag = new RoadSegmentDiagLogger();

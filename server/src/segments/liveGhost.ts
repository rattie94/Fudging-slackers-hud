export interface GhostSplitPoint {
  /** Normalized segment progress in [0, 1]. */
  p: number;
  /** Elapsed milliseconds from segment start at progress p. */
  tMs: number;
}

export type GhostPrecision = 'curve' | 'linear_fallback';
export type GhostStatus = 'AHEAD' | 'BEHIND' | 'ON_PACE';

export interface GhostComparison {
  pbElapsedMs: number;
  pbElapsedAtProgressMs: number;
  /** Negative means ahead of PB pace; positive means behind PB pace. */
  deltaMs: number;
  status: GhostStatus;
  estimatedFinishMs: number;
  precision: GhostPrecision;
  progressPct: number;
}

export const MAX_GHOST_SPLIT_POINTS = 250;
export const GHOST_ON_PACE_DEADBAND_MS = 150;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Deterministically downsamples a monotonic split array to at most `maxPoints`,
 * always preserving the first (`p = 0`) and last (`p = 1`) boundary points.
 */
export function downsampleSplits(
  points: GhostSplitPoint[],
  maxPoints = MAX_GHOST_SPLIT_POINTS
): GhostSplitPoint[] {
  if (points.length <= maxPoints) {
    return points.map((pt) => ({ p: pt.p, tMs: pt.tMs }));
  }
  if (maxPoints < 2) {
    return points.slice(0, Math.max(0, maxPoints));
  }

  const out: GhostSplitPoint[] = [{ p: points[0].p, tMs: points[0].tMs }];
  const interiorSlots = maxPoints - 2;
  const lastIdx = points.length - 1;
  for (let i = 1; i <= interiorSlots; i++) {
    const idx = Math.round((i * lastIdx) / (interiorSlots + 1));
    const clampedIdx = Math.max(1, Math.min(lastIdx - 1, idx));
    const pt = points[clampedIdx];
    const prev = out[out.length - 1];
    if (pt.p > prev.p) {
      out.push({ p: pt.p, tMs: Math.max(prev.tMs, pt.tMs) });
    }
  }
  const last = points[lastIdx];
  const prev = out[out.length - 1];
  if (last.p >= prev.p) {
    out.push({ p: last.p, tMs: Math.max(prev.tMs, last.tMs) });
  }
  return out;
}

/**
 * Interpolates the PB's elapsed time at `progressPct` in [0, 1].
 * Falls back to linear pace (`pbTotalMs * progressPct`) when historical splits
 * are absent or insufficient, explicitly tagging `precision: 'linear_fallback'`.
 */
export function interpolatePbAtProgress(
  splits: GhostSplitPoint[] | null | undefined,
  pbTotalMs: number,
  progressPct: number
): { pbAtProgressMs: number; precision: GhostPrecision } {
  const p = clamp(progressPct, 0, 1);
  if (!splits || splits.length < 2) {
    return {
      pbAtProgressMs: Math.round(pbTotalMs * p),
      precision: 'linear_fallback',
    };
  }

  if (p <= splits[0].p) {
    return { pbAtProgressMs: Math.round(splits[0].tMs), precision: 'curve' };
  }
  const last = splits[splits.length - 1];
  if (p >= last.p) {
    return { pbAtProgressMs: Math.round(last.tMs), precision: 'curve' };
  }

  // Binary search for bracketing [lo, lo + 1]
  let lo = 0;
  let hi = splits.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (splits[mid].p < p) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const s0 = splits[lo];
  const s1 = splits[hi];
  if (p === s1.p && s1.p !== s0.p) {
    return { pbAtProgressMs: Math.round(s1.tMs), precision: 'curve' };
  }
  if (s1.p <= s0.p) {
    return { pbAtProgressMs: Math.round(s0.tMs), precision: 'curve' };
  }
  const frac = (p - s0.p) / (s1.p - s0.p);
  const pbAtProgressMs = Math.round(s0.tMs + frac * (s1.tMs - s0.tMs));
  return { pbAtProgressMs, precision: 'curve' };
}

/**
 * Evaluates live ghost comparison for an active effort against a rider's PB.
 * Uses `estimatedFinishMs = pbTotalMs + deltaMs`.
 */
export function evaluateGhostComparison(input: {
  elapsedMs: number;
  lengthM: number;
  distanceRemainingM: number | null;
  pbTotalMs: number;
  pbSplits?: GhostSplitPoint[] | null;
}): GhostComparison | null {
  if (
    !Number.isFinite(input.elapsedMs) ||
    input.elapsedMs < 0 ||
    !Number.isFinite(input.lengthM) ||
    input.lengthM <= 0 ||
    input.distanceRemainingM === null ||
    !Number.isFinite(input.distanceRemainingM) ||
    !Number.isFinite(input.pbTotalMs) ||
    input.pbTotalMs <= 0
  ) {
    return null;
  }

  const progressPct = clamp((input.lengthM - input.distanceRemainingM) / input.lengthM, 0, 1);
  const { pbAtProgressMs, precision } = interpolatePbAtProgress(
    input.pbSplits,
    input.pbTotalMs,
    progressPct
  );
  const deltaMs = Math.round(input.elapsedMs - pbAtProgressMs);
  const status: GhostStatus =
    Math.abs(deltaMs) <= GHOST_ON_PACE_DEADBAND_MS
      ? 'ON_PACE'
      : deltaMs < 0
        ? 'AHEAD'
        : 'BEHIND';

  return {
    pbElapsedMs: Math.round(input.pbTotalMs),
    pbElapsedAtProgressMs: pbAtProgressMs,
    deltaMs,
    status,
    estimatedFinishMs: Math.max(0, Math.round(input.pbTotalMs + deltaMs)),
    precision,
    progressPct: Number(progressPct.toFixed(4)),
  };
}

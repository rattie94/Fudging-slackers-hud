import type { RouteElevationPoint } from '../types.ts';

/**
 * Applies distance-based triangular smoothing to elevation samples (`alt`)
 * so high-frequency Zwift altitude jitter does not render as jagged spikes,
 * while preserving genuine climbs, descents, KOMs, and route endpoints.
 */
export function smoothElevationPoints(
  pts: readonly RouteElevationPoint[],
  viewSpanKm: number
): RouteElevationPoint[] {
  if (pts.length <= 2) return pts.map((p) => ({ ...p }));

  const sorted = [...pts].sort((a, b) => a.km - b.km);
  // Deduplicate exact same-km samples (keep latest)
  const deduped: RouteElevationPoint[] = [];
  for (const p of sorted) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(prev.km - p.km) < 0.0005) {
      deduped[deduped.length - 1] = { ...p };
    } else {
      deduped.push({ ...p });
    }
  }
  if (deduped.length <= 2) return deduped;

  // Smoothing half-window: ~60m when zoomed in, up to ~250m on full long routes
  const halfWindowKm = Math.max(0.06, Math.min(0.25, viewSpanKm * 0.01));

  return deduped.map((pt, idx) => {
    if (idx === 0 || idx === deduped.length - 1) {
      return { ...pt };
    }
    let weightSum = 0;
    let altSum = 0;
    for (let j = idx; j >= 0; j--) {
      const dist = pt.km - deduped[j].km;
      if (dist > halfWindowKm) break;
      const w = 1 - dist / (halfWindowKm + 0.0001);
      weightSum += w;
      altSum += deduped[j].alt * w;
    }
    for (let j = idx + 1; j < deduped.length; j++) {
      const dist = deduped[j].km - pt.km;
      if (dist > halfWindowKm) break;
      const w = 1 - dist / (halfWindowKm + 0.0001);
      weightSum += w;
      altSum += deduped[j].alt * w;
    }
    return {
      km: pt.km,
      alt: weightSum > 0 ? altSum / weightSum : pt.alt,
      grade: pt.grade,
    };
  });
}

/**
 * Computes a proportionate vertical elevation span so minor rolling terrain
 * is not exaggerated into a steep mountain range, while real KOMs remain full-scale.
 */
export function computeProportionateAltRange(
  minAlt: number,
  maxAlt: number,
  viewSpanKm: number,
  isZoomedView: boolean
): number {
  const altSpan = Math.max(0, maxAlt - minAlt);
  const safeSpanKm = Math.max(0.25, viewSpanKm);
  // Proportionate floor: ~12m per km of visible route (min 90m zoomed, min 180m full route)
  const proportionateFloor = Math.max(
    isZoomedView ? 90 : 180,
    Math.min(400, safeSpanKm * 12)
  );
  return Math.max(altSpan, proportionateFloor);
}

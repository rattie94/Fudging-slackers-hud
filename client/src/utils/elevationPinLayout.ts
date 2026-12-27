import type {
  ChaseTelemetry,
  RouteElevationPoint,
  ZwiftPowerUpType,
} from '../types.ts';

export const MAX_ELEVATION_RIDER_PINS = 120;
export const MAX_CLUSTER_MEMBERS = 12;
export const RIDER_LANE_MAX_TIERS = 3;
export const RIDER_LANE_SLOT_PX = 8;

export interface ElevationPinCandidateInput {
  athleteId: number;
  fullName: string;
  pen: string;
  wkg: number | null;
  powerW: number;
  gapSec: number;
  offsetM: number;
  avatarUrl?: string | null;
  activePowerUpId?: ZwiftPowerUpType | null;
  isStale?: boolean;
}

export interface ElevationClusterMember {
  athleteId: number;
  fullName: string;
  pen: string;
  wkg: number | null;
  powerW: number;
  gapSec: number;
  offsetM: number;
  isStale?: boolean;
}

export interface StaggeredElevationPin {
  id: string;
  kind: 'rider' | 'cluster';
  km: number;
  alt: number;
  pxX: number;
  displayPxX: number;
  leftPct: number;
  offsetPx: number;
  color: string;
  scale: number;
  isMe: boolean;
  isTeam?: boolean;
  isPacer?: boolean;
  isPriority?: boolean;
  label?: string;
  gapText?: string;
  avatarUrl?: string | null;
  wkg?: number | null;
  activePowerUpId?: ZwiftPowerUpType | null;
  isAttacking?: boolean;
  isStale?: boolean;
  clusterCount?: number;
  clusterMembers?: ElevationClusterMember[];
  zIndex: number;
  priority: number;
}

export interface ElevationPinLayoutOptions {
  telemetry: ChaseTelemetry;
  pts: RouteElevationPoint[];
  riddenKm: number;
  rawTotalKm: number;
  viewStartKm: number;
  viewEndKm: number;
  speedMps: number;
  widthPx: number;
  heightPx: number;
  pinSize: number;
  colorByCategory: boolean;
  invertXAxis?: boolean;
  teamTags: string[];
  emphasizeTerms: string[];
  rosterIds: Set<number>;
  pins: {
    showTeamMembers: boolean;
    teamColor: string;
    showMarkedRiders: boolean;
    markedColor: string;
    showRobopacers: boolean;
    robopacerShowGap: boolean;
    showAllRiders: boolean;
    emphasizeRiders: boolean;
    emphasizeShowDistanceGap: boolean;
    emphasizeShowTimeGap: boolean;
    attackGlow: boolean;
    powerUpHalo: boolean;
  };
  getCategoryColor: (pen: string, wkg: number | null) => string;
  isRobopacerName: (name: string) => boolean;
}

export interface ElevationPinLayoutResult {
  pins: StaggeredElevationPin[];
  offViewportAhead: number;
  offViewportBehind: number;
  totalPoolRiders: number;
}

function interpolateAltKm(pts: RouteElevationPoint[], km: number): number {
  if (pts.length === 0) return 10;
  if (km <= pts[0].km) return pts[0].alt;
  if (km >= pts[pts.length - 1].km) return pts[pts.length - 1].alt;
  for (let i = 0; i < pts.length - 1; i++) {
    if (km >= pts[i].km && km <= pts[i + 1].km) {
      const span = Math.max(0.0001, pts[i + 1].km - pts[i].km);
      const t = (km - pts[i].km) / span;
      return pts[i].alt + t * (pts[i + 1].alt - pts[i].alt);
    }
  }
  return pts[pts.length - 1].alt;
}

/**
 * Merges shared `peloton.liveRiders`, `nearby`, and `peloton.radarDots` into a deduplicated,
 * bounded list without fabricating positions or altering registered entrants.
 */
export function buildElevationRiderPool(
  telemetry: ChaseTelemetry,
  speedMps: number
): ElevationPinCandidateInput[] {
  const riderPool = new Map<number, ElevationPinCandidateInput>();
  const watchedId = telemetry.watching?.id;

  const upsertFromNearby = (r: ChaseTelemetry['nearby'][number]) => {
    if (!r || !Number.isInteger(r.athleteId) || r.athleteId <= 0) return;
    if (r.isWatching || r.athleteId === watchedId) return;
    const offsetM =
      typeof r.gapMeters === 'number' && Number.isFinite(r.gapMeters)
        ? r.gapMeters
        : Number.isFinite(r.gapSec)
          ? -r.gapSec * speedMps
          : NaN;
    if (!Number.isFinite(offsetM)) return;
    const existing = riderPool.get(r.athleteId);
    if (existing && existing.isStale === false && r.isStale) return;
    riderPool.set(r.athleteId, {
      athleteId: r.athleteId,
      fullName: r.fullName || `Rider #${r.athleteId}`,
      pen: r.pen || '',
      wkg: r.wkg ?? null,
      powerW: typeof r.powerW === 'number' && Number.isFinite(r.powerW) ? r.powerW : 0,
      gapSec: Number.isFinite(r.gapSec) ? r.gapSec : 0,
      offsetM,
      avatarUrl: r.avatarUrl ?? existing?.avatarUrl ?? null,
      activePowerUpId: r.activePowerUp?.id ?? existing?.activePowerUpId ?? null,
      isStale: Boolean(r.isStale),
    });
  };

  for (const r of telemetry.peloton?.liveRiders ?? []) upsertFromNearby(r);
  for (const r of telemetry.nearby ?? []) upsertFromNearby(r);

  for (const d of telemetry.peloton?.radarDots ?? []) {
    if (!d || !Number.isInteger(d.athleteId) || d.athleteId <= 0) continue;
    if (d.isWatching || d.athleteId === watchedId || riderPool.has(d.athleteId)) continue;
    const distM = Math.hypot(d.dxM, d.dzM);
    if (!Number.isFinite(distM)) continue;
    const offsetM = d.isAhead ? distM : -distM;
    riderPool.set(d.athleteId, {
      athleteId: d.athleteId,
      fullName: d.name || `Rider #${d.athleteId}`,
      pen: '',
      wkg: Number.isFinite(d.wkg) ? d.wkg : null,
      powerW: typeof d.powerW === 'number' && Number.isFinite(d.powerW) ? d.powerW : 0,
      gapSec: Number.isFinite(d.gapSec) ? d.gapSec : 0,
      offsetM,
      avatarUrl: d.avatarUrl ?? null,
      activePowerUpId: null,
      isStale: false,
    });
  }

  return Array.from(riderPool.values())
    .sort((a, b) => Math.abs(a.offsetM) - Math.abs(b.offsetM) || a.athleteId - b.athleteId)
    .slice(0, MAX_ELEVATION_RIDER_PINS);
}

/**
 * Individual-first race visualisation for the Elevation & Sprint Strip:
 * 1. Plots individual riders along a shallow 3-row profile lane (max 18px) with subtle
 *    horizontal displacement so dozens of riders remain individually visible.
 * 2. Preserves priority markers (team, watched/marked, emphasized, attackers, pacers).
 * 3. Only when genuine local overlap exceeds the individual lane capacity do excess riders
 *    in that local slice condense into small secondary `+N` pack indicators (capped at 12).
 * 4. Never merges riders across YOU (ahead vs behind remain strictly separated).
 */
export function computeElevationPinLayout(
  opts: ElevationPinLayoutOptions
): ElevationPinLayoutResult {
  const {
    telemetry,
    pts,
    riddenKm,
    viewStartKm,
    viewEndKm,
    speedMps,
    widthPx,
    pinSize,
    colorByCategory,
    invertXAxis,
    teamTags,
    emphasizeTerms,
    rosterIds,
    pins,
    getCategoryColor,
    isRobopacerName,
  } = opts;

  const ridersList = buildElevationRiderPool(telemetry, speedMps);
  const viewSpanKm = Math.max(0.25, viewEndKm - viewStartKm);
  const W = Math.max(200, widthPx);

  const toFrac = (km: number) => {
    const frac = Math.max(0, Math.min(1, (km - viewStartKm) / viewSpanKm));
    return invertXAxis ? 1 - frac : frac;
  };
  const toX = (km: number) => toFrac(km) * W;

  let offViewportAhead = 0;
  let offViewportBehind = 0;

  interface ClassifiedCandidate {
    raw: ElevationPinCandidateInput;
    clampedKm: number;
    alt: number;
    pxX: number;
    color: string;
    scale: number;
    zIndex: number;
    priority: number;
    isPriority: boolean;
    isTeam: boolean;
    isPacer: boolean;
    isAttacking: boolean;
    gapText?: string;
  }

  const priorityCandidates: ClassifiedCandidate[] = [];
  const ordinaryCandidates: ClassifiedCandidate[] = [];

  for (const r of ridersList) {
    const kmPos = riddenKm + r.offsetM / 1000;
    if (kmPos < viewStartKm - 0.1) {
      offViewportBehind += 1;
      continue;
    }
    if (kmPos > viewEndKm + 0.1) {
      offViewportAhead += 1;
      continue;
    }
    const clampedKm = Math.max(viewStartKm, Math.min(viewEndKm, kmPos));
    const lower = r.fullName.toLowerCase();
    const isTeam = teamTags.length > 0 && teamTags.some((t) => lower.includes(t));
    const isMarked = rosterIds.has(r.athleteId);
    const isPacer = isRobopacerName(r.fullName);
    const isAttacking = Boolean(pins.attackGlow && r.wkg !== null && r.wkg >= 5.0);
    const hasPu = Boolean(pins.powerUpHalo && r.activePowerUpId);
    const isEmphasized =
      pins.emphasizeRiders &&
      emphasizeTerms.length > 0 &&
      emphasizeTerms.some((t) => lower.includes(t));

    const shouldShow =
      (isTeam && pins.showTeamMembers) ||
      (isMarked && pins.showMarkedRiders) ||
      (isPacer && pins.showRobopacers) ||
      isEmphasized ||
      isAttacking ||
      hasPu ||
      pins.showAllRiders;
    if (!shouldShow) continue;

    let color = '#c084fc';
    let scale = 0.72;
    let zIndex = 14;
    let priority = 1;
    if (colorByCategory) {
      color = getCategoryColor(r.pen, r.wkg);
    } else if (r.wkg !== null && r.wkg >= 4.2) {
      color = '#ff2e63';
    } else if (r.wkg !== null && r.wkg >= 3.0) {
      color = '#38bdf8';
    }

    if (isTeam && pins.showTeamMembers) {
      if (!colorByCategory) color = pins.teamColor;
      scale = 0.96;
      zIndex = 26;
      priority = 5;
    } else if (isPacer) {
      if (!colorByCategory) color = '#38bdf8';
      scale = 0.94;
      zIndex = 24;
      priority = 4;
    } else if (isMarked && pins.showMarkedRiders) {
      if (!colorByCategory) color = pins.markedColor;
      scale = 0.88;
      zIndex = 20;
      priority = 3;
    }
    if (hasPu) {
      scale = Math.max(scale, 0.92);
      zIndex = Math.max(zIndex, 27);
      priority = Math.max(priority, 5);
    }
    if (isAttacking) {
      scale = Math.max(scale, 0.95);
      zIndex = Math.max(zIndex, 28);
      priority = Math.max(priority, 5);
    }
    if (isEmphasized) {
      scale = 1.02;
      zIndex = 29;
      priority = 6;
    }

    let gapText: string | undefined;
    if (
      (isEmphasized && (pins.emphasizeShowDistanceGap || pins.emphasizeShowTimeGap)) ||
      (isPacer && pins.robopacerShowGap)
    ) {
      const parts: string[] = [];
      if (pins.emphasizeShowDistanceGap || (isPacer && pins.robopacerShowGap)) {
        parts.push(`${r.offsetM >= 0 ? '+' : ''}${Math.round(r.offsetM)}m`);
      }
      if (pins.emphasizeShowTimeGap && r.gapSec !== 0) {
        parts.push(`${r.gapSec > 0 ? '+' : ''}${r.gapSec}s`);
      }
      gapText = parts.join(' ');
    }

    const isPriority = priority >= 3;
    const item: ClassifiedCandidate = {
      raw: r,
      clampedKm,
      alt: interpolateAltKm(pts, clampedKm),
      pxX: toX(clampedKm),
      color,
      scale,
      zIndex,
      priority,
      isPriority,
      isTeam: isTeam && pins.showTeamMembers,
      isPacer,
      isAttacking,
      gapText,
    };

    if (isPriority) {
      priorityCandidates.push(item);
    } else {
      ordinaryCandidates.push(item);
    }
  }

  const result: StaggeredElevationPin[] = [];
  const riderPxX = toX(Math.max(viewStartKm, Math.min(viewEndKm, riddenKm)));

  // 1. Place priority individuals first with clean horizontal separation
  priorityCandidates.sort(
    (a, b) => b.priority - a.priority || a.pxX - b.pxX || a.raw.athleteId - b.raw.athleteId
  );
  const placedPriorityX: number[] = [];
  for (const item of priorityCandidates) {
    let displayX = Math.max(10, Math.min(W - 10, item.pxX));
    let offsetPx = 0;
    const minSep = Math.max(10, Math.round(11 * pinSize));
    if (placedPriorityX.some((px) => Math.abs(px - displayX) < minSep)) {
      const nudges = [-minSep, minSep, -minSep * 2, minSep * 2];
      let found = false;
      for (const dx of nudges) {
        const candX = Math.max(10, Math.min(W - 10, displayX + dx));
        if (!placedPriorityX.some((px) => Math.abs(px - candX) < minSep)) {
          displayX = candX;
          found = true;
          break;
        }
      }
      if (!found) offsetPx = 8;
    }
    placedPriorityX.push(displayX);

    result.push({
      id: String(item.raw.athleteId),
      kind: 'rider',
      km: item.clampedKm,
      alt: item.alt,
      pxX: item.pxX,
      displayPxX: displayX,
      leftPct: (displayX / W) * 100,
      offsetPx,
      color: item.color,
      scale: item.scale,
      isMe: false,
      isTeam: item.isTeam,
      isPacer: item.isPacer,
      isPriority: true,
      label: item.raw.fullName,
      gapText: item.gapText,
      avatarUrl: item.raw.avatarUrl,
      wkg: item.raw.wkg,
      activePowerUpId: item.raw.activePowerUpId,
      isAttacking: item.isAttacking,
      isStale: item.raw.isStale,
      zIndex: item.zIndex,
      priority: item.priority,
    });
  }

  // 2. Individual-first ordinary rider lane (behind and ahead of YOU kept strictly separate)
  const slotPx = Math.max(6, Math.round(6 * pinSize));
  const minHorizSepPx = 3; // Brick-staggered across tiers: never stack dots vertically at the same X
  const tierOffsets = [0, 6]; // Shallow 2-row staggered lane along the elevation line
  const microShifts = [0, -6, 6, -12, 12, -18, 18, -24, 24, -30, 30, -36, 36, -42, 42, -48, 48];

  const placeSideIndividualFirst = (
    sideCandidates: ClassifiedCandidate[],
    side: 'behind' | 'ahead'
  ) => {
    const sorted = [...sideCandidates].sort(
      (a, b) => a.pxX - b.pxX || a.raw.athleteId - b.raw.athleteId
    );
    const occupied = new Map<number, number[]>(); // tierIdx -> placed X values
    const allPlacedXs: number[] = [];
    const overflowPool: ClassifiedCandidate[] = [];

    for (const item of sorted) {
      const minX = side === 'behind' ? 8 : Math.min(W - 8, riderPxX + 9);
      const maxX = side === 'behind' ? Math.max(8, riderPxX - 9) : W - 8;
      let placed = false;

      for (const dx of microShifts) {
        const testX = Math.max(minX, Math.min(maxX, item.pxX + dx));
        // Prevent vertical stacking across all tiers at the same X
        if (allPlacedXs.some((ax) => Math.abs(ax - testX) < minHorizSepPx)) {
          continue;
        }
        for (let tierIdx = 0; tierIdx < tierOffsets.length; tierIdx += 1) {
          const xs = occupied.get(tierIdx) ?? [];
          if (!xs.some((ox) => Math.abs(ox - testX) < slotPx)) {
            xs.push(testX);
            occupied.set(tierIdx, xs);
            allPlacedXs.push(testX);
            result.push({
              id: String(item.raw.athleteId),
              kind: 'rider',
              km: item.clampedKm,
              alt: item.alt,
              pxX: item.pxX,
              displayPxX: testX,
              leftPct: (testX / W) * 100,
              offsetPx: tierOffsets[tierIdx],
              color: item.color,
              scale: item.scale,
              isMe: false,
              isTeam: false,
              isPacer: false,
              isPriority: false,
              label: item.raw.fullName,
              gapText: item.gapText,
              avatarUrl: item.raw.avatarUrl,
              wkg: item.raw.wkg,
              activePowerUpId: item.raw.activePowerUpId,
              isAttacking: false,
              isStale: item.raw.isStale,
              zIndex: item.zIndex + (tierOffsets.length - tierIdx),
              priority: item.priority,
            });
            placed = true;
            break;
          }
        }
        if (placed) break;
      }

      if (!placed) {
        overflowPool.push(item);
      }
    }

    // 3. Only genuine local overflow forms small secondary pack indicators (capped at MAX_CLUSTER_MEMBERS)
    const buckets: ClassifiedCandidate[][] = [];
    for (const item of overflowPool) {
      const cur = buckets[buckets.length - 1];
      if (
        cur &&
        cur.length < MAX_CLUSTER_MEMBERS &&
        item.pxX - cur[0].pxX <= 12
      ) {
        cur.push(item);
      } else {
        buckets.push([item]);
      }
    }

    const placedClusters: Array<{ x: number; width: number }> = [];
    const estimateClusterPillWidthPx = (count: number): number => {
      const digits = Math.max(1, String(count).length);
      return 22 + digits * 7; // 1-digit ~29px, 2-digit ~36px, 3-digit ~43px
    };
    const orderedBuckets = side === 'behind' ? [...buckets].reverse() : buckets;
    for (const group of orderedBuckets) {
      if (group.length === 1) {
        const item = group[0];
        const minX = side === 'behind' ? 8 : Math.min(W - 8, riderPxX + 9);
        const maxX = side === 'behind' ? Math.max(8, riderPxX - 9) : W - 8;
        let placedSingleX: number | null = null;
        for (const dx of [0, -8, 8, -16, 16, -24, 24, -32, 32]) {
          const candX = Math.max(minX, Math.min(maxX, item.pxX + dx));
          if (!allPlacedXs.some((ax) => Math.abs(ax - candX) < minHorizSepPx)) {
            placedSingleX = candX;
            break;
          }
        }
        if (placedSingleX !== null) {
          allPlacedXs.push(placedSingleX);
          result.push({
            id: String(item.raw.athleteId),
            kind: 'rider',
            km: item.clampedKm,
            alt: item.alt,
            pxX: item.pxX,
            displayPxX: placedSingleX,
            leftPct: (placedSingleX / W) * 100,
            offsetPx: 0,
            color: item.color,
            scale: item.scale,
            isMe: false,
            isPriority: false,
            label: item.raw.fullName,
            wkg: item.raw.wkg,
            isStale: item.raw.isStale,
            zIndex: item.zIndex,
            priority: item.priority,
          });
        }
      } else {
        const sortedMembers = [...group].sort(
          (a, b) =>
            Math.abs(a.raw.offsetM) - Math.abs(b.raw.offsetM) ||
            a.raw.athleteId - b.raw.athleteId
        );
        const avgKm = group.reduce((s, c) => s + c.clampedKm, 0) / group.length;
        const avgX = group.reduce((s, c) => s + c.pxX, 0) / group.length;
        const pillWidth = estimateClusterPillWidthPx(group.length);
        const youClearance = Math.max(34, Math.ceil(pillWidth / 2) + 16);
        const minEdge = Math.ceil(pillWidth / 2) + 4;
        const maxEdge = W - minEdge;
        const sideMinX = side === 'behind' ? minEdge : Math.min(maxEdge, riderPxX + youClearance);
        const sideMaxX = side === 'behind' ? Math.max(minEdge, riderPxX - youClearance) : maxEdge;
        let displayX =
          side === 'behind'
            ? Math.min(sideMaxX, avgX)
            : Math.max(sideMinX, avgX);
        displayX = Math.max(sideMinX, Math.min(sideMaxX, displayX));
        const MIN_EDGE_GAP_PX = 6;
        for (let pass = 0; pass < placedClusters.length + 2; pass++) {
          let moved = false;
          for (const prev of placedClusters) {
            const reqSep = Math.max(36, Math.ceil((pillWidth + prev.width) / 2) + MIN_EDGE_GAP_PX);
            if (Math.abs(displayX - prev.x) < reqSep) {
              const preferred =
                side === 'behind' ? prev.x - reqSep : prev.x + reqSep;
              if (preferred >= sideMinX && preferred <= sideMaxX) {
                displayX = preferred;
              } else {
                const fallback =
                  side === 'behind' ? prev.x + reqSep : prev.x - reqSep;
                displayX = Math.max(sideMinX, Math.min(sideMaxX, fallback));
              }
              moved = true;
            }
          }
          if (!moved) break;
        }
        placedClusters.push({ x: displayX, width: pillWidth });
        const minId = Math.min(...group.map((g) => g.raw.athleteId));
        result.push({
          id: `cluster-${minId}-${group.length}`,
          kind: 'cluster',
          km: avgKm,
          alt: interpolateAltKm(pts, avgKm),
          pxX: avgX,
          displayPxX: displayX,
          leftPct: (displayX / W) * 100,
          offsetPx: 20, // sits cleanly just above the 3-row individual dot lane
          color: '#f5b700',
          scale: 0.85,
          isMe: false,
          isPriority: false,
          clusterCount: group.length,
          clusterMembers: sortedMembers.map((m) => ({
            athleteId: m.raw.athleteId,
            fullName: m.raw.fullName,
            pen: m.raw.pen,
            wkg: m.raw.wkg,
            powerW: m.raw.powerW,
            gapSec: m.raw.gapSec,
            offsetM: m.raw.offsetM,
            isStale: m.raw.isStale,
          })),
          zIndex: 22,
          priority: 2,
        });
      }
    }
  };

  placeSideIndividualFirst(
    ordinaryCandidates.filter((c) => c.raw.offsetM < 0),
    'behind'
  );
  placeSideIndividualFirst(
    ordinaryCandidates.filter((c) => c.raw.offsetM >= 0),
    'ahead'
  );

  return {
    pins: result,
    offViewportAhead,
    offViewportBehind,
    totalPoolRiders: ridersList.length,
  };
}

import { routes, segments } from 'zwift-data';
import type { RouteElevationPoint, RouteSegmentInfo } from '../types.js';

export interface ResolvedZwiftRoute {
  id: number;
  name: string;
  world: string;
  totalKm: number;
  leadInKm: number;
  elevationM: number;
  lap: boolean;
  segments: RouteSegmentInfo[];
  baselineProfile: RouteElevationPoint[];
}

const segmentBySlug = new Map(segments.map((s) => [s.slug, s]));

function normalizeName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const WORLD_DISPLAY: Record<string, string> = {
  watopia: 'Watopia',
  richmond: 'Richmond',
  london: 'London',
  'new-york': 'New York',
  innsbruck: 'Innsbruck',
  bologna: 'Bologna',
  yorkshire: 'Yorkshire',
  'crit-city': 'Crit City',
  'makuri-islands': 'Makuri Islands',
  france: 'France',
  paris: 'Paris',
  scotland: 'Scotland',
};

function buildBaselineProfile(
  totalKm: number,
  elevationM: number,
  routeSegs: RouteSegmentInfo[]
): RouteElevationPoint[] {
  const count = 80;
  const pts: RouteElevationPoint[] = [];
  let alt = 12;

  for (let i = 0; i <= count; i++) {
    const km = Number(((i / count) * totalKm).toFixed(2));
    const stepKm = totalKm / count;

    // Check if inside any known route segment (sprint/climb) to shape accurate grade
    const activeSeg = routeSegs.find((seg) => km >= seg.fromKm && km <= seg.toKm);
    let grade = 0.2;
    if (activeSeg) {
      grade = activeSeg.avgIncline;
    } else {
      // Gentle rolling undulation scaled by total route elevation
      const amp = Math.min(4.5, Math.max(0.4, (elevationM / Math.max(5, totalKm)) * 0.14));
      grade = Number((Math.sin((i / count) * Math.PI * 5) * amp).toFixed(1));
    }

    alt = Math.max(4, Number((alt + (grade / 100) * stepKm * 1000).toFixed(1)));
    pts.push({ km, alt, grade: Number(grade.toFixed(1)) });
  }
  return pts;
}

export function findZwiftRoute(query: { id?: number; name?: string }): ResolvedZwiftRoute | null {
  let match = query.id ? routes.find((r) => r.id === query.id) : undefined;
  if (!match && query.name) {
    const norm = normalizeName(query.name);
    match =
      routes.find((r) => normalizeName(r.name) === norm) ||
      routes.find((r) => normalizeName(r.name).includes(norm) || norm.includes(normalizeName(r.name)));
  }
  if (!match) return null;

  const routeSegs: RouteSegmentInfo[] = (match.segmentsOnRoute ?? [])
    .map((entry) => {
      const seg = segmentBySlug.get(entry.segment);
      const lengthM = Math.max(
        50,
        Math.round((entry.to - entry.from) * 1000) || Math.round((seg?.distance ?? 0.4) * 1000)
      );
      const rawType = seg?.type ?? 'segment';
      const type: RouteSegmentInfo['type'] =
        rawType === 'sprint' ? 'sprint' : rawType === 'climb' ? 'climb' : 'segment';
      return {
        name: seg?.name ?? entry.segment,
        slug: entry.segment,
        type,
        fromKm: Number(entry.from.toFixed(3)),
        toKm: Number(entry.to.toFixed(3)),
        lengthM,
        avgIncline: seg?.avgIncline ?? (type === 'climb' ? 5.2 : 0.2),
      };
    })
    .sort((a, b) => a.fromKm - b.fromKm);

  const totalKm = Math.max(1, match.distance || 20);
  const elevationM = match.elevation ?? 50;

  return {
    id: match.id ?? 0,
    name: match.name,
    world: WORLD_DISPLAY[match.world] || match.world,
    totalKm,
    leadInKm: match.leadInDistance ?? 0,
    elevationM,
    lap: Boolean(match.lap),
    segments: routeSegs,
    baselineProfile: buildBaselineProfile(totalKm, elevationM, routeSegs),
  };
}

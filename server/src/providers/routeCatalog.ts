import { routes, segments } from 'zwift-data';
import { routes as routeStreams, segments as segmentStreams } from 'zwift-data/streams';
import type { RouteElevationPoint, RouteSegmentInfo } from '../types.js';

export interface ResolvedZwiftRoute {
  id: number;
  name: string;
  world: string;
  totalKm: number;
  leadInKm: number;
  leadInFreeRideKm: number;
  elevationM: number;
  lap: boolean;
  segments: RouteSegmentInfo[];
  baselineProfile: RouteElevationPoint[];
}

const segmentBySlug = new Map(segments.map((s) => [s.slug, s]));

interface ExtraRouteDef {
  id: number;
  name: string;
  slug: string;
  world: string;
  distance: number;
  leadInDistance: number;
  leadInDistanceFreeRide: number;
  elevation: number;
  lap: boolean;
  segments: RouteSegmentInfo[];
}

// Recent 2025/2026 & event-only Zwift routes not yet present in zwift-data@2.1.2
const EXTRA_ZWIFT_ROUTES: ExtraRouteDef[] = [
  {
    id: 4123597378,
    name: 'Better Lap Than Never',
    slug: 'better-lap-than-never',
    world: 'watopia',
    // Full official event distance: 35.34 km lead-in (Downtown pens -> Itza KOM arch) + 15.07 km lap = 50.41 km (501 m climbing)
    distance: 50.41,
    leadInDistance: 0,
    leadInDistanceFreeRide: 0,
    elevation: 501,
    lap: false,
    segments: [
      {
        name: 'Jarvis Sprint Reverse',
        slug: 'jarvis-sprint-reverse',
        type: 'sprint',
        fromKm: 7.7,
        toKm: 7.9,
        lengthM: 200,
        avgIncline: 0.2,
      },
      {
        name: 'Jarvis KOM Reverse',
        slug: 'jarvis-kom-reverse',
        type: 'climb',
        fromKm: 8.6,
        toKm: 9.9,
        lengthM: 1300,
        avgIncline: 3.1,
      },
      {
        name: 'Sunset Sprint Reverse',
        slug: 'sunset-sprint-reverse',
        type: 'sprint',
        fromKm: 17.5,
        toKm: 17.75,
        lengthM: 250,
        avgIncline: -0.4,
      },
      {
        name: 'Mayan Mountainside KOM',
        slug: 'mayan-mountainside-kom',
        type: 'climb',
        fromKm: 21.4,
        toKm: 23.39,
        lengthM: 1990,
        avgIncline: 3.1,
      },
      {
        name: 'Itza KOM (Lap Start)',
        slug: 'itza-kom-leadin',
        type: 'climb',
        fromKm: 31.59,
        toKm: 35.34,
        lengthM: 3750,
        avgIncline: 2.0,
      },
      {
        name: 'Acropolis Sprint Reverse',
        slug: 'acropolis-sprint-reverse',
        type: 'sprint',
        fromKm: 41.1,
        toKm: 41.55,
        lengthM: 450,
        avgIncline: -1.1,
      },
      {
        name: 'Stoneway Sprint Reverse',
        slug: 'stoneway-sprint-reverse',
        type: 'sprint',
        fromKm: 44.5,
        toKm: 44.9,
        lengthM: 400,
        avgIncline: 0.8,
      },
      {
        name: 'Itza KOM (Finish)',
        slug: 'itza-kom-finish',
        type: 'climb',
        fromKm: 46.66,
        toKm: 50.41,
        lengthM: 3750,
        avgIncline: 2.0,
      },
    ],
  },
  // 2026 Watopia Wild Isles / Power Islands — Lightning Lap Power Segment Series
  {
    id: 900101,
    name: '1 x 3 Min Lightning Lap',
    slug: '1x3-min-lightning-lap',
    world: 'watopia',
    distance: 5.0,
    leadInDistance: 5.05,
    leadInDistanceFreeRide: 5.05,
    elevation: 11,
    lap: false,
    segments: [
      {
        name: '3 Min Lightning Power Segment',
        slug: 'lightning-lap-3min',
        type: 'sprint',
        fromKm: 5.05,
        toKm: 10.05,
        lengthM: 5000,
        avgIncline: 0.0,
      },
    ],
  },
  {
    id: 900102,
    name: '3 x 3 Min Lightning Laps',
    slug: '3x3-min-lightning-laps',
    world: 'watopia',
    distance: 15.0,
    leadInDistance: 5.05,
    leadInDistanceFreeRide: 5.05,
    elevation: 11,
    lap: false,
    segments: [
      {
        name: 'Lightning Lap 1',
        slug: 'lightning-lap-3min-1',
        type: 'sprint',
        fromKm: 5.05,
        toKm: 10.05,
        lengthM: 5000,
        avgIncline: 0.0,
      },
      {
        name: 'Lightning Lap 2',
        slug: 'lightning-lap-3min-2',
        type: 'sprint',
        fromKm: 10.05,
        toKm: 15.05,
        lengthM: 5000,
        avgIncline: 0.0,
      },
      {
        name: 'Lightning Lap 3',
        slug: 'lightning-lap-3min-3',
        type: 'sprint',
        fromKm: 15.05,
        toKm: 20.05,
        lengthM: 5000,
        avgIncline: 0.0,
      },
    ],
  },
  {
    id: 900103,
    name: '1 x 4 Min Lightning Lap',
    slug: '1x4-min-lightning-lap',
    world: 'watopia',
    distance: 5.0,
    leadInDistance: 4.9,
    leadInDistanceFreeRide: 4.9,
    elevation: 11,
    lap: false,
    segments: [
      {
        name: '4 Min Lightning Power Segment',
        slug: 'lightning-lap-4min',
        type: 'sprint',
        fromKm: 4.9,
        toKm: 9.9,
        lengthM: 5000,
        avgIncline: 0.0,
      },
    ],
  },
  {
    id: 900104,
    name: '4 x 4 Min Lightning Laps',
    slug: '4x4-min-lightning-laps',
    world: 'watopia',
    distance: 20.0,
    leadInDistance: 4.9,
    leadInDistanceFreeRide: 4.9,
    elevation: 11,
    lap: false,
    segments: [],
  },
  {
    id: 900105,
    name: '6 x 4 Min Lightning Laps',
    slug: '6x4-min-lightning-laps',
    world: 'watopia',
    distance: 30.0,
    leadInDistance: 4.9,
    leadInDistanceFreeRide: 4.9,
    elevation: 11,
    lap: false,
    segments: [],
  },
  // 2026 Watopia Wild Isles Expansion Routes
  {
    id: 900110,
    name: 'Caldera Coaster',
    slug: 'caldera-coaster',
    world: 'watopia',
    distance: 5.9,
    leadInDistance: 0.5,
    leadInDistanceFreeRide: 0.5,
    elevation: 12,
    lap: true,
    segments: [],
  },
  {
    id: 900111,
    name: 'Seafoam Circuit',
    slug: 'seafoam-circuit',
    world: 'watopia',
    distance: 5.2,
    leadInDistance: 0.5,
    leadInDistanceFreeRide: 0.5,
    elevation: 8,
    lap: true,
    segments: [],
  },
  {
    id: 900112,
    name: 'Loopipelago',
    slug: 'loopipelago',
    world: 'watopia',
    distance: 18.5,
    leadInDistance: 0.6,
    leadInDistanceFreeRide: 0.6,
    elevation: 35,
    lap: true,
    segments: [],
  },
  {
    id: 900113,
    name: "California Dreamin'",
    slug: 'california-dreamin',
    world: 'watopia',
    distance: 21.2,
    leadInDistance: 2.2,
    leadInDistanceFreeRide: 2.2,
    elevation: 106,
    lap: true,
    segments: [],
  },
  {
    id: 900114,
    name: 'Laps, Camera, Traction',
    slug: 'laps-camera-traction',
    world: 'watopia',
    distance: 26.4,
    leadInDistance: 0.6,
    leadInDistanceFreeRide: 0.6,
    elevation: 217,
    lap: true,
    segments: [],
  },
  {
    id: 900115,
    name: 'Miles of Isles',
    slug: 'miles-of-isles',
    world: 'watopia',
    distance: 27.2,
    leadInDistance: 1.8,
    leadInDistanceFreeRide: 1.8,
    elevation: 161,
    lap: true,
    segments: [],
  },
  {
    id: 900116,
    name: 'California Roll',
    slug: 'california-roll',
    world: 'watopia',
    distance: 33.9,
    leadInDistance: 0.7,
    leadInDistanceFreeRide: 0.7,
    elevation: 139,
    lap: true,
    segments: [],
  },
  {
    id: 900117,
    name: 'Pacific Pursuit',
    slug: 'pacific-pursuit',
    world: 'watopia',
    distance: 54.2,
    leadInDistance: 0.6,
    leadInDistanceFreeRide: 0.6,
    elevation: 381,
    lap: true,
    segments: [],
  },
  {
    id: 900118,
    name: 'Watt Goes Up Must Come Down',
    slug: 'watt-goes-up-must-come-down',
    world: 'watopia',
    distance: 60.5,
    leadInDistance: 2.0,
    leadInDistanceFreeRide: 2.0,
    elevation: 776,
    lap: true,
    segments: [],
  },
  {
    id: 900119,
    name: 'The Watopia 150!',
    slug: 'the-watopia-150',
    world: 'watopia',
    distance: 150.1,
    leadInDistance: 1.8,
    leadInDistanceFreeRide: 0.1,
    elevation: 25,
    lap: false,
    segments: [],
  },
  // 2025/2026 New York Expansion Route
  {
    id: 900120,
    name: 'Fuhgeddaboutit',
    slug: 'fuhgeddaboutit',
    world: 'new-york',
    distance: 79.0,
    leadInDistance: 0.8,
    leadInDistanceFreeRide: 0.8,
    elevation: 838,
    lap: true,
    segments: [],
  },
];
const routeStreamMap = routeStreams as Record<
  string,
  { distance?: number[]; altitude?: number[]; latlng?: Array<[number, number]> } | undefined
>;
const segStreamMap = segmentStreams as Record<
  string,
  { distance?: number[]; altitude?: number[]; latlng?: Array<[number, number]> } | undefined
>;

function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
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

function buildRealProfileFromStream(
  slug: string,
  totalKm: number
): RouteElevationPoint[] | null {
  const stream = routeStreamMap[slug];
  if (!stream?.distance?.length || !stream?.altitude?.length) return null;

  const dist = stream.distance;
  const alt = stream.altitude;
  const n = Math.min(dist.length, alt.length);
  if (n < 10) return null;

  const maxStreamM = dist[n - 1] || totalKm * 1000;
  const scaleToRoute = maxStreamM > 100 ? (totalKm * 1000) / maxStreamM : 1;

  // Resample smoothly to ~220 crisp points with true smoothed local climb grade
  const targetCount = 220;
  const pts: RouteElevationPoint[] = [];
  let cursor = 0;

  for (let i = 0; i <= targetCount; i++) {
    const targetM = (i / targetCount) * maxStreamM;
    while (cursor < n - 2 && dist[cursor + 1] < targetM) {
      cursor++;
    }
    const d0 = dist[cursor];
    const d1 = dist[cursor + 1] ?? d0 + 1;
    const t = d1 > d0 ? Math.max(0, Math.min(1, (targetM - d0) / (d1 - d0))) : 0;
    const a = alt[cursor] + t * ((alt[cursor + 1] ?? alt[cursor]) - alt[cursor]);
    const km = Number(((targetM * scaleToRoute) / 1000).toFixed(3));
    pts.push({ km, alt: Number(a.toFixed(1)), grade: 0 });
  }

  // Compute smoothed local grade across ±2 sample window (~150-300m depending on route)
  for (let i = 0; i < pts.length; i++) {
    const i0 = Math.max(0, i - 2);
    const i1 = Math.min(pts.length - 1, i + 2);
    const dkM = (pts[i1].km - pts[i0].km) * 1000;
    const dAlt = pts[i1].alt - pts[i0].alt;
    const rawGrade = dkM > 5 ? (dAlt / dkM) * 100 : 0;
    pts[i].grade = Number(Math.max(-20, Math.min(22, rawGrade)).toFixed(1));
  }

  return pts;
}

function detectArchSegmentsFromStream(
  slug: string,
  world: string,
  existingSlugs: Set<string>,
  totalKm: number
): RouteSegmentInfo[] {
  const rs = routeStreamMap[slug];
  if (!rs?.latlng?.length || !rs?.distance?.length) return [];

  const maxStreamM = rs.distance[rs.distance.length - 1] || totalKm * 1000;
  const scaleToRoute = maxStreamM > 100 ? (totalKm * 1000) / maxStreamM : 1;
  const found: RouteSegmentInfo[] = [];

  for (const seg of segments) {
    if (seg.world !== world || existingSlugs.has(seg.slug)) continue;
    const ss = segStreamMap[seg.slug];
    if (!ss?.latlng?.length) continue;
    const [sLat, sLng] = ss.latlng[0];
    const [eLat, eLng] = ss.latlng[ss.latlng.length - 1];

    let bestDistM = Infinity;
    let bestKm = 0;
    for (let i = 0; i < rs.latlng.length; i += 2) {
      const [la, ln] = rs.latlng[i];
      const dm = Math.hypot((la - sLat) * 111000, (ln - sLng) * 109000);
      if (dm < bestDistM) {
        bestDistM = dm;
        bestKm = (rs.distance[i] * scaleToRoute) / 1000;
      }
    }

    // Match arch checkpoints (like Hilly Loop Reverse arch at 13.84km on Big Flat 8)
    const isLoopArch = Math.hypot((eLat - sLat) * 111000, (eLng - sLng) * 109000) < 25;
    if (bestDistM <= 12 && isLoopArch && bestKm > 0.5 && bestKm < totalKm - 0.5) {
      // Avoid adding both forward and reverse loop arches at the exact same coordinate
      const alreadyNear = found.some((f) => Math.abs(f.fromKm - bestKm) < 0.25);
      if (!alreadyNear) {
        found.push({
          name: seg.name,
          slug: seg.slug,
          type: 'segment',
          fromKm: Number(bestKm.toFixed(3)),
          toKm: Number(Math.min(totalKm, bestKm + 0.05).toFixed(3)),
          lengthM: 50,
          avgIncline: seg.avgIncline ?? 0,
        });
      }
    }
  }
  return found;
}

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

    const activeSeg = routeSegs.find((seg) => km >= seg.fromKm && km <= seg.toKm);
    let grade = 0.2;
    if (activeSeg) {
      grade = activeSeg.avgIncline;
    } else {
      const amp = Math.min(4.5, Math.max(0.4, (elevationM / Math.max(5, totalKm)) * 0.14));
      grade = Number((Math.sin((i / count) * Math.PI * 5) * amp).toFixed(1));
    }

    alt = Math.max(4, Number((alt + (grade / 100) * stepKm * 1000).toFixed(1)));
    pts.push({ km, alt, grade: Number(grade.toFixed(1)) });
  }
  return pts;
}

export interface ZwiftRouteCatalogItem {
  id: number;
  name: string;
  slug: string;
  world: string;
  totalKm: number;
  elevationM: number;
  lap: boolean;
  hasRealProfile: boolean;
}

let cachedCatalog: ZwiftRouteCatalogItem[] | null = null;

export function listAllZwiftRoutes(): ZwiftRouteCatalogItem[] {
  if (cachedCatalog) return cachedCatalog;
  const existingIds = new Set(routes.map((r) => r.id));
  const baseItems: ZwiftRouteCatalogItem[] = routes
    .filter((r) => Boolean(r.name))
    .map((r) => ({
      id: r.id ?? 0,
      name: r.name,
      slug: r.slug ?? '',
      world: WORLD_DISPLAY[r.world] || r.world || 'Watopia',
      totalKm: Number((r.distance || 0).toFixed(2)),
      elevationM: Math.round(r.elevation ?? 0),
      lap: Boolean(r.lap),
      hasRealProfile: Boolean(r.slug && routeStreamMap[r.slug]?.altitude?.length),
    }));
  for (const extra of EXTRA_ZWIFT_ROUTES) {
    if (!existingIds.has(extra.id)) {
      baseItems.push({
        id: extra.id,
        name: extra.name,
        slug: extra.slug,
        world: WORLD_DISPLAY[extra.world] || extra.world || 'Watopia',
        totalKm: Number(extra.distance.toFixed(2)),
        elevationM: Math.round(extra.elevation),
        lap: extra.lap,
        hasRealProfile: false,
      });
    }
  }
  cachedCatalog = baseItems.sort(
    (a, b) => a.world.localeCompare(b.world) || a.name.localeCompare(b.name)
  );
  return cachedCatalog;
}

export function findZwiftRoute(query: { id?: number; name?: string }): ResolvedZwiftRoute | null {
  const norm = query.name ? normalizeName(query.name) : '';
  let match = query.id ? routes.find((r) => r.id === query.id) : undefined;
  // Exact name match first (across both zwift-data and EXTRA_ZWIFT_ROUTES before fuzzy matching)
  if (!match && norm) {
    match = routes.find((r) => normalizeName(r.name) === norm);
  }
  const exactExtra =
    !match
      ? (query.id ? EXTRA_ZWIFT_ROUTES.find((r) => r.id === query.id) : undefined) ||
        (norm ? EXTRA_ZWIFT_ROUTES.find((r) => normalizeName(r.name) === norm) : undefined)
      : undefined;

  if (!match && !exactExtra && norm) {
    match = routes.find(
      (r) => normalizeName(r.name).includes(norm) || norm.includes(normalizeName(r.name))
    );
  }

  // Fallback to recent/event-only EXTRA_ZWIFT_ROUTES if not yet in zwift-data
  if (!match) {
    const extraMatch =
      exactExtra ||
      (norm
        ? EXTRA_ZWIFT_ROUTES.find((r) => {
            const eNorm = normalizeName(r.name);
            return eNorm.includes(norm) || norm.includes(eNorm);
          })
        : undefined);
    if (extraMatch) {
      const profileSpanKm = extraMatch.lap
        ? extraMatch.distance
        : Number(
            (
              extraMatch.distance +
              Math.max(extraMatch.leadInDistance, extraMatch.leadInDistanceFreeRide)
            ).toFixed(2)
          );
      return {
        id: extraMatch.id,
        name: extraMatch.name,
        world: WORLD_DISPLAY[extraMatch.world] || extraMatch.world,
        totalKm: extraMatch.distance,
        leadInKm: extraMatch.leadInDistance,
        leadInFreeRideKm: extraMatch.leadInDistanceFreeRide,
        elevationM: extraMatch.elevation,
        lap: extraMatch.lap,
        segments: extraMatch.segments,
        baselineProfile: buildBaselineProfile(
          profileSpanKm,
          extraMatch.elevation,
          extraMatch.segments
        ),
      };
    }
    return null;
  }

  const totalKm = Math.max(1, match.distance || 20);
  const routeSegs: RouteSegmentInfo[] = (match.segmentsOnRoute ?? []).map((entry) => {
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
  });

  const existingSlugs = new Set(routeSegs.map((s) => s.slug));
  const extraArches = match.slug
    ? detectArchSegmentsFromStream(match.slug, match.world, existingSlugs, totalKm)
    : [];
  const allSegments = [...routeSegs, ...extraArches].sort((a, b) => a.fromKm - b.fromKm);

  const elevationM = match.elevation ?? 50;
  const realProfile = match.slug ? buildRealProfileFromStream(match.slug, totalKm) : null;

  return {
    id: match.id ?? 0,
    name: match.name,
    world: WORLD_DISPLAY[match.world] || match.world,
    totalKm,
    leadInKm: match.leadInDistance ?? 0,
    leadInFreeRideKm: match.leadInDistanceFreeRide ?? 0,
    elevationM,
    lap: Boolean(match.lap),
    segments: allSegments,
    baselineProfile: realProfile ?? buildBaselineProfile(totalKm, elevationM, allSegments),
  };
}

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
  leadInElevationM: number;
  leadInElevationFreeRideM: number;
  elevationM: number;
  lap: boolean;
  segments: RouteSegmentInfo[];
  leadInEndSegments?: RouteSegmentInfo[];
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
    lap: true,
    segments: [
      {
        name: '3 Min Power Segment',
        slug: 'lightning-lap-3min',
        type: 'sprint',
        fromKm: 1.1,
        toKm: 2.8,
        lengthM: 1700,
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
    lap: true,
    segments: [
      {
        name: '4 Min Power Segment',
        slug: 'lightning-lap-4min',
        type: 'sprint',
        fromKm: 1.1,
        toKm: 3.35,
        lengthM: 2250,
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
    segments: [
      { name: 'Lightning Lap 1', slug: 'lightning-lap-4min-1', type: 'sprint', fromKm: 6.0, toKm: 8.25, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 2', slug: 'lightning-lap-4min-2', type: 'sprint', fromKm: 11.0, toKm: 13.25, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 3', slug: 'lightning-lap-4min-3', type: 'sprint', fromKm: 16.0, toKm: 18.25, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 4', slug: 'lightning-lap-4min-4', type: 'sprint', fromKm: 21.0, toKm: 23.25, lengthM: 2250, avgIncline: 0.0 },
    ],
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
    segments: [
      { name: 'Lightning Lap 1', slug: 'lightning-lap-4min-1', type: 'sprint', fromKm: 6.0, toKm: 8.25, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 2', slug: 'lightning-lap-4min-2', type: 'sprint', fromKm: 11.0, toKm: 13.25, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 3', slug: 'lightning-lap-4min-3', type: 'sprint', fromKm: 16.0, toKm: 18.25, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 4', slug: 'lightning-lap-4min-4', type: 'sprint', fromKm: 21.0, toKm: 23.25, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 5', slug: 'lightning-lap-4min-5', type: 'sprint', fromKm: 26.0, toKm: 28.25, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 6', slug: 'lightning-lap-4min-6', type: 'sprint', fromKm: 31.0, toKm: 33.25, lengthM: 2250, avgIncline: 0.0 },
    ],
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
    segments: [
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 2.6, toKm: 2.95, lengthM: 350, avgIncline: 0.1 },
      { name: 'Caldera Sprint', slug: 'caldera-sprint', type: 'sprint', fromKm: 5.45, toKm: 5.85, lengthM: 400, avgIncline: 0.2 },
    ],
  },
  {
    id: 900111,
    name: 'Seafoam Circuit',
    slug: 'seafoam-circuit',
    world: 'watopia',
    distance: 3.5,
    leadInDistance: 0.5,
    leadInDistanceFreeRide: 0.5,
    elevation: 0,
    lap: true,
    segments: [
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 3.1, toKm: 3.45, lengthM: 350, avgIncline: 0.0 },
    ],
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
    segments: [
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 3.1, toKm: 3.45, lengthM: 350, avgIncline: 0.0 },
      { name: 'Fuego Flats', slug: 'fuego-flats', type: 'sprint', fromKm: 8.4, toKm: 8.9, lengthM: 500, avgIncline: 0.0 },
      { name: 'Caldera Sprint', slug: 'caldera-sprint', type: 'sprint', fromKm: 17.9, toKm: 18.3, lengthM: 400, avgIncline: 0.2 },
    ],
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
    segments: [
      { name: 'Fuego Flats', slug: 'fuego-flats', type: 'sprint', fromKm: 4.6, toKm: 5.1, lengthM: 500, avgIncline: 0.0 },
      { name: 'Titans Grove KOM', slug: 'titans-grove-kom', type: 'climb', fromKm: 9.2, toKm: 11.8, lengthM: 2600, avgIncline: 2.2 },
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 19.6, toKm: 19.95, lengthM: 350, avgIncline: 0.0 },
    ],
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
    segments: [
      { name: 'Caldera Sprint', slug: 'caldera-sprint', type: 'sprint', fromKm: 4.8, toKm: 5.2, lengthM: 400, avgIncline: 0.2 },
      { name: 'Titans Grove KOM Rev.', slug: 'titans-grove-kom-rev', type: 'climb', fromKm: 12.1, toKm: 13.0, lengthM: 890, avgIncline: 6.6 },
      { name: 'Fuego Flats Rev.', slug: 'fuego-flats-rev', type: 'sprint', fromKm: 15.8, toKm: 22.9, lengthM: 7100, avgIncline: 0.0 },
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 25.5, toKm: 25.85, lengthM: 350, avgIncline: 0.0 },
    ],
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
    segments: [
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 3.2, toKm: 3.55, lengthM: 350, avgIncline: 0.0 },
      { name: 'Volcano KOM', slug: 'volcano-kom', type: 'climb', fromKm: 12.4, toKm: 16.15, lengthM: 3750, avgIncline: 3.2 },
      { name: 'Watopia Sprint', slug: 'watopia-sprint', type: 'sprint', fromKm: 21.8, toKm: 22.16, lengthM: 360, avgIncline: 0.0 },
      { name: 'Caldera Sprint', slug: 'caldera-sprint', type: 'sprint', fromKm: 26.5, toKm: 26.9, lengthM: 400, avgIncline: 0.2 },
    ],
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
    segments: [
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 3.2, toKm: 3.55, lengthM: 350, avgIncline: 0.0 },
      { name: 'Fuego Flats', slug: 'fuego-flats', type: 'sprint', fromKm: 8.6, toKm: 9.1, lengthM: 500, avgIncline: 0.0 },
      { name: 'Titans Grove KOM', slug: 'titans-grove-kom', type: 'climb', fromKm: 13.4, toKm: 16.0, lengthM: 2600, avgIncline: 2.2 },
      { name: 'Titans Grove KOM Rev.', slug: 'titans-grove-kom-rev', type: 'climb', fromKm: 19.2, toKm: 20.1, lengthM: 890, avgIncline: 6.6 },
      { name: 'Fuego Flats Rev.', slug: 'fuego-flats-rev', type: 'sprint', fromKm: 22.6, toKm: 29.7, lengthM: 7100, avgIncline: 0.0 },
    ],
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
    segments: [
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 3.2, toKm: 3.55, lengthM: 350, avgIncline: 0.0 },
      { name: 'Fuego Flats', slug: 'fuego-flats', type: 'sprint', fromKm: 8.5, toKm: 9.0, lengthM: 500, avgIncline: 0.0 },
      { name: 'Epic KOM', slug: 'epic-kom', type: 'climb', fromKm: 21.4, toKm: 30.89, lengthM: 9490, avgIncline: 4.0 },
      { name: 'Zwift KOM', slug: 'zwift-kom', type: 'climb', fromKm: 42.1, toKm: 43.0, lengthM: 900, avgIncline: 5.0 },
      { name: 'Watopia Sprint', slug: 'watopia-sprint', type: 'sprint', fromKm: 47.5, toKm: 47.86, lengthM: 360, avgIncline: 0.0 },
    ],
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
    segments: [
      { name: 'Caldera Sprint', slug: 'caldera-sprint', type: 'sprint', fromKm: 4.9, toKm: 5.3, lengthM: 400, avgIncline: 0.2 },
      { name: 'Volcano KOM', slug: 'volcano-kom', type: 'climb', fromKm: 13.8, toKm: 17.55, lengthM: 3750, avgIncline: 3.2 },
      { name: 'Epic KOM Rev.', slug: 'epic-kom-rev', type: 'climb', fromKm: 29.5, toKm: 35.77, lengthM: 6270, avgIncline: 6.3 },
      { name: 'Titans Grove KOM Rev.', slug: 'titans-grove-kom-rev', type: 'climb', fromKm: 44.2, toKm: 45.1, lengthM: 890, avgIncline: 6.6 },
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 58.6, toKm: 58.95, lengthM: 350, avgIncline: 0.0 },
    ],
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
    segments: [
      { name: 'Seafoam Sprint', slug: 'seafoam-sprint', type: 'sprint', fromKm: 3.2, toKm: 3.55, lengthM: 350, avgIncline: 0.0 },
      { name: 'Fuego Flats', slug: 'fuego-flats', type: 'sprint', fromKm: 18.4, toKm: 18.9, lengthM: 500, avgIncline: 0.0 },
      { name: 'Fuego Flats Rev.', slug: 'fuego-flats-rev', type: 'sprint', fromKm: 42.0, toKm: 49.1, lengthM: 7100, avgIncline: 0.0 },
      { name: 'Watopia Sprint', slug: 'watopia-sprint', type: 'sprint', fromKm: 74.5, toKm: 74.86, lengthM: 360, avgIncline: 0.0 },
      { name: 'Watopia Sprint Rev.', slug: 'watopia-sprint-rev', type: 'sprint', fromKm: 108.2, toKm: 108.4, lengthM: 200, avgIncline: 0.0 },
      { name: 'Caldera Sprint', slug: 'caldera-sprint', type: 'sprint', fromKm: 146.5, toKm: 146.9, lengthM: 400, avgIncline: 0.2 },
    ],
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
    segments: [
      { name: 'New York Sprint', slug: 'new-york-sprint', type: 'sprint', fromKm: 4.2, toKm: 4.35, lengthM: 150, avgIncline: 0.0 },
      { name: 'New York KOM', slug: 'new-york-kom', type: 'climb', fromKm: 9.8, toKm: 11.2, lengthM: 1400, avgIncline: 6.4 },
      { name: 'Manhattan Sprint', slug: 'manhattan-sprint', type: 'sprint', fromKm: 18.5, toKm: 18.75, lengthM: 250, avgIncline: 0.1 },
      { name: 'Brooklyn Bridge KOM', slug: 'brooklyn-bridge-kom', type: 'climb', fromKm: 24.0, toKm: 26.0, lengthM: 2000, avgIncline: 3.1 },
      { name: 'The Hill KOM', slug: 'the-hill-kom', type: 'climb', fromKm: 36.4, toKm: 36.9, lengthM: 500, avgIncline: 5.5 },
      { name: 'Center Sprint', slug: 'center-sprint', type: 'sprint', fromKm: 44.1, toKm: 44.3, lengthM: 200, avgIncline: 0.0 },
      { name: 'The Peristyle Sprint', slug: 'the-peristyle-sprint', type: 'sprint', fromKm: 52.8, toKm: 53.2, lengthM: 400, avgIncline: 0.2 },
      { name: 'New York KOM Rev.', slug: 'new-york-kom-rev', type: 'climb', fromKm: 63.5, toKm: 64.6, lengthM: 1100, avgIncline: 6.8 },
      { name: 'New York Sprint Rev.', slug: 'new-york-sprint-rev', type: 'sprint', fromKm: 73.2, toKm: 73.43, lengthM: 230, avgIncline: 0.0 },
    ],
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

// Curated sprint/KOM segments for routes where zwift-data@2.1.2 left segmentsOnRoute empty
// (e.g. 2025/2026 France Normandy expansion routes like Croissant & Bon Voyage).
// Coordinates are LAP-relative (0..lapKm); buildRouteWithLeadIn automatically shifts them by +leadInKm on Lap 1!
const CURATED_MISSING_ROUTE_SEGMENTS: Record<
  string,
  { lapSegments: RouteSegmentInfo[]; finishArchInLeadIn?: RouteSegmentInfo }
> = {
  'neon-after-party': {
    lapSegments: [
      {
        name: 'Alley Sprint',
        slug: 'alley-sprint',
        type: 'sprint',
        fromKm: 1.4,
        toKm: 1.88,
        lengthM: 480,
        avgIncline: 0.0,
      },
      {
        name: 'Tower Sprint Rev.',
        slug: 'tower-sprint-rev',
        type: 'sprint',
        fromKm: 5.2,
        toKm: 5.51,
        lengthM: 310,
        avgIncline: 0.2,
      },
      {
        name: 'Castle Park Sprint Rev.',
        slug: 'castle-park-sprint-rev',
        type: 'sprint',
        fromKm: 9.8,
        toKm: 10.12,
        lengthM: 320,
        avgIncline: 0.1,
      },
    ],
  },
  croissant: {
    finishArchInLeadIn: {
      name: "Dos d'Âne Sprint Rev.",
      slug: 'dos-dane-sprint-rev-leadin',
      type: 'sprint',
      fromKm: -0.75, // relative to Lap Start Banner (ends right at leadInKm!)
      toKm: 0,
      lengthM: 750,
      avgIncline: 1.7,
    },
    lapSegments: [
      {
        name: 'Sprint du Cratère',
        slug: 'sprint-du-cratere',
        type: 'sprint',
        fromKm: 1.95,
        toKm: 2.25,
        lengthM: 300,
        avgIncline: 0.1,
      },
      {
        name: 'Sprinteur Sprint Rev.',
        slug: 'sprinteur-sprint-rev',
        type: 'sprint',
        fromKm: 3.65,
        toKm: 3.9,
        lengthM: 250,
        avgIncline: 0.0,
      },
      {
        name: "Dos d'Âne Sprint Rev.",
        slug: 'dos-dane-sprint-rev',
        type: 'sprint',
        fromKm: 8.52,
        toKm: 9.27,
        lengthM: 750,
        avgIncline: 1.7,
      },
    ],
  },
  'bon-voyage': {
    finishArchInLeadIn: {
      name: "Dos d'Âne Sprint Rev.",
      slug: 'dos-dane-sprint-rev-leadin',
      type: 'sprint',
      fromKm: -0.75,
      toKm: 0,
      lengthM: 750,
      avgIncline: 1.7,
    },
    lapSegments: [
      {
        name: 'Sprint du Cratère',
        slug: 'sprint-du-cratere',
        type: 'sprint',
        fromKm: 1.95,
        toKm: 2.25,
        lengthM: 300,
        avgIncline: 0.1,
      },
      {
        name: 'Sprinteur Sprint Rev.',
        slug: 'sprinteur-sprint-rev',
        type: 'sprint',
        fromKm: 3.65,
        toKm: 3.9,
        lengthM: 250,
        avgIncline: 0.0,
      },
      {
        name: "Dos d'Âne Sprint Rev.",
        slug: 'dos-dane-sprint-rev',
        type: 'sprint',
        fromKm: 27.46,
        toKm: 28.21,
        lengthM: 750,
        avgIncline: 1.7,
      },
    ],
  },
  'neon-shore-loop': {
    lapSegments: [
      {
        name: 'Alley Sprint',
        slug: 'alley-sprint',
        type: 'sprint',
        fromKm: 0.0,
        toKm: 0.48,
        lengthM: 480,
        avgIncline: 0.0,
      },
      {
        name: 'Boardwalk Sprint',
        slug: 'boardwalk-sprint',
        type: 'sprint',
        fromKm: 25.55,
        toKm: 25.85,
        lengthM: 300,
        avgIncline: 0.0,
      },
    ],
  },
};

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
    if (seg.world !== world) continue;
    const ss = segStreamMap[seg.slug];
    if (!ss?.latlng?.length) continue;
    const [sLat, sLng] = ss.latlng[0];
    const [eLat, eLng] = ss.latlng[ss.latlng.length - 1];
    const cosLat = Math.cos((sLat * Math.PI) / 180);

    const isLoopArch =
      Math.hypot((eLat - sLat) * 111000, (eLng - sLng) * 111000 * cosLat) < 25;

    const startCandidates: number[] = [];
    for (let i = 0; i < rs.latlng.length; i++) {
      const [la, ln] = rs.latlng[i];
      const dm = Math.hypot((la - sLat) * 111000, (ln - sLng) * 111000 * cosLat);
      if (dm <= 26) {
        if (
          startCandidates.length === 0 ||
          rs.distance[i] - rs.distance[startCandidates[startCandidates.length - 1]] > 350
        ) {
          startCandidates.push(i);
        } else {
          const prevIdx = startCandidates[startCandidates.length - 1];
          const [pla, pln] = rs.latlng[prevIdx];
          const prevDm = Math.hypot((pla - sLat) * 111000, (pln - sLng) * 111000 * cosLat);
          if (dm < prevDm) startCandidates[startCandidates.length - 1] = i;
        }
      }
    }

    if (startCandidates.length === 0) continue;

    if (isLoopArch) {
      for (const idx of startCandidates) {
        const startKm = (rs.distance[idx] * scaleToRoute) / 1000;
        if (startKm > 0.5 && startKm < totalKm - 0.5) {
          const alreadyNear = found.some((f) => Math.abs(f.fromKm - startKm) < 0.25);
          if (!alreadyNear) {
            found.push({
              name: seg.name,
              slug: seg.slug,
              type: 'segment',
              fromKm: Number(startKm.toFixed(3)),
              toKm: Number(Math.min(totalKm, startKm + 0.05).toFixed(3)),
              lengthM: 50,
              avgIncline: seg.avgIncline ?? 0,
            });
          }
        }
      }
      continue;
    }

    const expectM = Math.max(60, (seg.distance || 0.3) * 1000);
    for (const bestStartIdx of startCandidates) {
      const startKm = (rs.distance[bestStartIdx] * scaleToRoute) / 1000;
      let bestEndM = Infinity;
      let bestEndIdx = -1;
      const startDistRaw = rs.distance[bestStartIdx];
      for (let i = bestStartIdx + 1; i < rs.latlng.length; i++) {
        const spanM = rs.distance[i] - startDistRaw;
        if (spanM > expectM * 1.45 + 160) break;
        const [la, ln] = rs.latlng[i];
        const dm = Math.hypot((la - eLat) * 111000, (ln - eLng) * 111000 * cosLat);
        if (dm < bestEndM) {
          bestEndM = dm;
          bestEndIdx = i;
        }
      }

      if (bestEndIdx > bestStartIdx && bestEndM <= 26) {
        const matchedSpanM = rs.distance[bestEndIdx] - startDistRaw;
        if (Math.abs(matchedSpanM - expectM) <= Math.max(95, expectM * 0.3)) {
          const endKm = Math.min(totalKm, (rs.distance[bestEndIdx] * scaleToRoute) / 1000);
          const alreadyNear = found.some(
            (f) => Math.abs(f.fromKm - startKm) < 0.22 && Math.abs(f.toKm - endKm) < 0.22
          );
          if (!alreadyNear && endKm > startKm + 0.04) {
            const rawType = seg.type ?? 'segment';
            const type: RouteSegmentInfo['type'] =
              seg.slug === 'fuego-flats-rev' || seg.slug === 'prime' || rawType === 'sprint'
                ? 'sprint'
                : rawType === 'climb'
                ? 'climb'
                : 'segment';
            found.push({
              name: seg.name,
              slug: seg.slug,
              type,
              fromKm: Number(startKm.toFixed(3)),
              toKm: Number(endKm.toFixed(3)),
              lengthM: Math.max(50, Math.round((endKm - startKm) * 1000)),
              avgIncline: seg.avgIncline ?? (type === 'climb' ? 5.0 : 0.2),
            });
          }
        }
      }
    }
  }
  return found;
}

/**
 * Builds the exact combined Start-Pen-Banner -> Lead-In -> Lap elevation profile and
 * shifted sprint/KOM segments so the map spans 0.00 km -> (leadInKm + lapKm) with
 * every sprint banner, KOM banner, and hill positioned to the exact meter!
 */
export function buildRouteWithLeadIn(
  lapProfile: RouteElevationPoint[],
  lapSegments: RouteSegmentInfo[],
  leadInKm: number,
  leadInElevationM: number,
  leadInEndSegments?: RouteSegmentInfo[]
): { elevationProfile: RouteElevationPoint[]; segments: RouteSegmentInfo[] } {
  const cleanLeadIn = Math.max(0, Number(leadInKm.toFixed(3)));
  if (cleanLeadIn < 0.05) {
    return {
      elevationProfile: lapProfile.map((p) => ({ ...p })),
      segments: lapSegments.map((s) => ({ ...s })),
    };
  }

  const lapStartAlt = lapProfile.length > 0 ? lapProfile[0].alt : 12;
  const leadSteps = Math.max(8, Math.min(60, Math.round(cleanLeadIn * 14)));
  const leadPts: RouteElevationPoint[] = [];

  // Smoothly connect Start Pen Banner (0.00 km) across leadInElevationM into the Lap Start Banner's exact altitude
  const climbSpan = Math.max(0, Math.min(leadInElevationM || 0, cleanLeadIn * 65));
  const startAlt = Math.max(2, Number((lapStartAlt - climbSpan * 0.55).toFixed(1)));
  for (let i = 0; i < leadSteps; i++) {
    const frac = i / leadSteps;
    const km = Number((frac * cleanLeadIn).toFixed(3));
    const wave =
      climbSpan > 2
        ? Math.sin(frac * Math.PI) * (climbSpan * 0.35) +
          Math.sin(frac * Math.PI * 2.5) * Math.min(4, climbSpan * 0.12)
        : 0;
    const alt = Number((startAlt + (lapStartAlt - startAlt) * frac + wave).toFixed(1));
    leadPts.push({ km, alt, grade: 0 });
  }
  for (let i = 0; i < leadPts.length; i++) {
    const prev = leadPts[Math.max(0, i - 1)];
    const next = i + 1 < leadPts.length ? leadPts[i + 1] : { km: cleanLeadIn, alt: lapStartAlt, grade: 0 };
    const dkM = (next.km - prev.km) * 1000;
    const rawGrade = dkM > 5 ? ((next.alt - prev.alt) / dkM) * 100 : 0;
    leadPts[i].grade = Number(Math.max(-15, Math.min(18, rawGrade)).toFixed(1));
  }

  const shiftedLapPts: RouteElevationPoint[] = lapProfile.map((p) => ({
    km: Number((p.km + cleanLeadIn).toFixed(3)),
    alt: p.alt,
    grade: p.grade,
  }));

  const combinedSegments: RouteSegmentInfo[] = [];
  for (const lSeg of leadInEndSegments ?? []) {
    const fromKm = Number(Math.max(0, cleanLeadIn + lSeg.fromKm).toFixed(3));
    const toKm = Number(Math.max(fromKm + 0.05, cleanLeadIn + lSeg.toKm).toFixed(3));
    if (toKm <= cleanLeadIn + 0.05) {
      combinedSegments.push({ ...lSeg, fromKm, toKm });
    }
  }
  for (const s of lapSegments) {
    combinedSegments.push({
      ...s,
      fromKm: Number((s.fromKm + cleanLeadIn).toFixed(3)),
      toKm: Number((s.toKm + cleanLeadIn).toFixed(3)),
    });
  }
  combinedSegments.sort((a, b) => a.fromKm - b.fromKm);

  return {
    elevationProfile: [...leadPts, ...shiftedLapPts],
    segments: combinedSegments,
  };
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
      return {
        id: extraMatch.id,
        name: extraMatch.name,
        world: WORLD_DISPLAY[extraMatch.world] || extraMatch.world,
        totalKm: extraMatch.distance,
        leadInKm: extraMatch.leadInDistance,
        leadInFreeRideKm: extraMatch.leadInDistanceFreeRide,
        leadInElevationM: Math.round(extraMatch.elevation * 0.35),
        leadInElevationFreeRideM: Math.round(extraMatch.elevation * 0.35),
        elevationM: extraMatch.elevation,
        lap: extraMatch.lap,
        segments: extraMatch.segments,
        baselineProfile: buildBaselineProfile(
          extraMatch.distance,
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
      entry.segment === 'fuego-flats-rev' || entry.segment === 'prime' || rawType === 'sprint' ? 'sprint' : rawType === 'climb' ? 'climb' : 'segment';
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
  const curated = match.slug ? CURATED_MISSING_ROUTE_SEGMENTS[match.slug] : undefined;
  const curatedLap = curated
    ? curated.lapSegments.filter((c) => !existingSlugs.has(c.slug))
    : [];
  const primarySegments = [...routeSegs, ...curatedLap];
  const extraArches = match.slug
    ? detectArchSegmentsFromStream(match.slug, match.world, existingSlugs, totalKm).filter(
        (cand) =>
          !primarySegments.some(
            (p) =>
              (p.slug === cand.slug || Math.abs(p.toKm - cand.toKm) < 0.25) &&
              Math.abs(p.fromKm - cand.fromKm) < 0.35
          )
      )
    : [];
  const allSegments = [...primarySegments, ...extraArches].sort(
    (a, b) => a.fromKm - b.fromKm
  );

  const elevationM = match.elevation ?? 50;
  const realProfile = match.slug ? buildRealProfileFromStream(match.slug, totalKm) : null;

  return {
    id: match.id ?? 0,
    name: match.name,
    world: WORLD_DISPLAY[match.world] || match.world,
    totalKm,
    leadInKm: match.leadInDistance ?? 0,
    leadInFreeRideKm: match.leadInDistanceFreeRide ?? 0,
    leadInElevationM: (match as { leadInElevation?: number }).leadInElevation ?? 0,
    leadInElevationFreeRideM:
      (match as { leadInElevationFreeRide?: number }).leadInElevationFreeRide ??
      (match as { leadInElevation?: number }).leadInElevation ??
      0,
    elevationM,
    lap: Boolean(match.lap),
    segments: allSegments,
    leadInEndSegments: curated?.finishArchInLeadIn ? [curated.finishArchInLeadIn] : undefined,
    baselineProfile: realProfile ?? buildBaselineProfile(totalKm, elevationM, allSegments),
  };
}

import { zwiftRoadGraph } from './zwiftRoadGraph.js';
import { routes, segments } from 'zwift-data';
import { routes as routeStreams, segments as segmentStreams } from 'zwift-data/streams';
import type { RouteElevationPoint, RouteSegmentInfo } from '../types.js';

export interface RouteGpsPoint {
  km: number;
  eastM: number;
  northM: number;
}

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
  leadInSegments?: RouteSegmentInfo[];
  leadInProfile?: RouteElevationPoint[];
  leadInEndSegments?: RouteSegmentInfo[];
  baselineProfile: RouteElevationPoint[];
  gpsTrack?: RouteGpsPoint[];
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
        fromKm: 0,
        toKm: 5,
        lengthM: 5000,
        avgIncline: 0.0,
      },
      {
        name: 'Lightning Lap 2',
        slug: 'lightning-lap-3min-2',
        type: 'sprint',
        fromKm: 5,
        toKm: 10,
        lengthM: 5000,
        avgIncline: 0.0,
      },
      {
        name: 'Lightning Lap 3',
        slug: 'lightning-lap-3min-3',
        type: 'sprint',
        fromKm: 10,
        toKm: 15,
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
      { name: 'Lightning Lap 1', slug: 'lightning-lap-4min-1', type: 'sprint', fromKm: 1.1, toKm: 3.35, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 2', slug: 'lightning-lap-4min-2', type: 'sprint', fromKm: 6.1, toKm: 8.35, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 3', slug: 'lightning-lap-4min-3', type: 'sprint', fromKm: 11.1, toKm: 13.35, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 4', slug: 'lightning-lap-4min-4', type: 'sprint', fromKm: 16.1, toKm: 18.35, lengthM: 2250, avgIncline: 0.0 },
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
      { name: 'Lightning Lap 1', slug: 'lightning-lap-4min-1', type: 'sprint', fromKm: 1.1, toKm: 3.35, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 2', slug: 'lightning-lap-4min-2', type: 'sprint', fromKm: 6.1, toKm: 8.35, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 3', slug: 'lightning-lap-4min-3', type: 'sprint', fromKm: 11.1, toKm: 13.35, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 4', slug: 'lightning-lap-4min-4', type: 'sprint', fromKm: 16.1, toKm: 18.35, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 5', slug: 'lightning-lap-4min-5', type: 'sprint', fromKm: 21.1, toKm: 23.35, lengthM: 2250, avgIncline: 0.0 },
      { name: 'Lightning Lap 6', slug: 'lightning-lap-4min-6', type: 'sprint', fromKm: 26.1, toKm: 28.35, lengthM: 2250, avgIncline: 0.0 },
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

function resolveWorldSlugHint(worldHint?: string): string | null {
  if (!worldHint) return null;
  const n = normalizeName(worldHint.replace(/\(\d+\)/g, ''));
  if (!n) return null;
  for (const [slug, disp] of Object.entries(WORLD_DISPLAY)) {
    const ns = normalizeName(slug);
    const nd = normalizeName(disp);
    if (n === ns || n === nd || n.includes(nd) || nd.includes(n)) {
      return slug;
    }
  }
  return null;
}

function isReverseRouteName(raw: string): boolean {
  return /\b(reverse|rev\.?|ccw|counter[- ]?clockwise)\b/i.test(raw);
}

function stripWorldPrefixNormalized(name: string, worldSlug?: string): string {
  let s = name.trim();
  s = s.replace(/^the\s+/i, '');
  const prefixes = worldSlug
    ? [WORLD_DISPLAY[worldSlug] || worldSlug, ...(worldSlug === 'new-york' ? ['NYC'] : []), ...(worldSlug === 'makuri-islands' ? ['Makuri'] : [])]
    : ['Watopia', 'London', 'Richmond', 'New York', 'NYC', 'Innsbruck', 'Yorkshire', 'France', 'Makuri Islands', 'Makuri', 'Scotland', 'Paris', 'Bologna', 'Crit City'];
  for (const p of prefixes) {
    const re = new RegExp(`^(?:the\\s+)?${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+`, 'i');
    if (re.test(s)) {
      s = s.replace(re, '');
      break;
    }
  }
  s = s.replace(/^the\s+/i, '');
  return normalizeName(s);
}

const ZWIFT_ROUTE_NAME_ALIASES: Record<string, string> = {
  hillyloop: 'watopiahillyroute',
  hillyloopreverse: 'hillyroutereverse',
  hillylooprev: 'hillyroutereverse',
  thepretzel: 'watopiapretzel',
  mountainroute: 'watopiamountainroute',
  mountain8: 'watopiamountain8',
  figure8: 'watopiafigure8',
  figure8reverse: 'watopiafigure8reverse',
  flatroute: 'watopiaflatroute',
};

function isCyclingRoute(r: { sports?: readonly string[] }): boolean {
  return !Array.isArray(r.sports) || r.sports.includes('cycling');
}

function routeStreamIncludesLeadIn(slug: string, totalKm: number, leadInKm: number): boolean {
  const stream = routeStreamMap[slug];
  const streamDistanceM = stream?.distance?.[stream.distance.length - 1];
  if (!streamDistanceM || leadInKm < 0.1) return false;

  const streamDistanceKm = streamDistanceM / 1000;
  const fullCourseKm = totalKm + leadInKm;
  const toleranceKm = Math.max(0.35, fullCourseKm * 0.003);
  return (
    streamDistanceKm > totalKm + 0.05 &&
    Math.abs(streamDistanceKm - fullCourseKm) <= toleranceKm
  );
}

function buildRealProfileFromStream(
  slug: string,
  totalKm: number,
  leadInKm: number,
  includesLeadIn: boolean
): { lapProfile: RouteElevationPoint[]; leadInProfile?: RouteElevationPoint[] } | null {
  const stream = routeStreamMap[slug];
  if (!stream?.distance?.length || !stream?.altitude?.length) return null;

  const dist = stream.distance;
  const alt = stream.altitude;
  const n = Math.min(dist.length, alt.length);
  if (n < 10) return null;

  const maxStreamM = dist[n - 1] || totalKm * 1000;
  const fullCourseKm = totalKm + (includesLeadIn ? leadInKm : 0);
  const sourceLeadInM = includesLeadIn
    ? (leadInKm / fullCourseKm) * maxStreamM
    : 0;

  const resample = (
    fromM: number,
    toM: number,
    outputStartKm: number,
    outputEndKm: number
  ): RouteElevationPoint[] => {
    const targetCount = 220;
    const pts: RouteElevationPoint[] = [];
    let cursor = 0;

    for (let i = 0; i <= targetCount; i++) {
      const frac = i / targetCount;
      const targetM = fromM + (toM - fromM) * frac;
      while (cursor < n - 2 && dist[cursor + 1] < targetM) cursor++;
      const d0 = dist[cursor];
      const d1 = dist[cursor + 1] ?? d0 + 1;
      const t = d1 > d0 ? Math.max(0, Math.min(1, (targetM - d0) / (d1 - d0))) : 0;
      const a = alt[cursor] + t * ((alt[cursor + 1] ?? alt[cursor]) - alt[cursor]);
      const km = Number((outputStartKm + (outputEndKm - outputStartKm) * frac).toFixed(3));
      pts.push({ km, alt: Number(a.toFixed(1)), grade: 0 });
    }

    for (let i = 0; i < pts.length; i++) {
      const i0 = Math.max(0, i - 2);
      const i1 = Math.min(pts.length - 1, i + 2);
      const dkM = (pts[i1].km - pts[i0].km) * 1000;
      const dAlt = pts[i1].alt - pts[i0].alt;
      const rawGrade = dkM > 5 ? (dAlt / dkM) * 100 : 0;
      pts[i].grade = Number(Math.max(-20, Math.min(22, rawGrade)).toFixed(1));
    }

    return pts;
  };

  if (!includesLeadIn) {
    return { lapProfile: resample(0, maxStreamM, 0, totalKm) };
  }

  return {
    leadInProfile: resample(0, sourceLeadInM, 0, leadInKm),
    lapProfile: resample(sourceLeadInM, maxStreamM, 0, totalKm),
  };
}

function buildGpsTrackFromStream(
  slug: string,
  totalKm: number,
  leadInKm: number,
  includesLeadIn: boolean
): RouteGpsPoint[] | undefined {
  const stream = routeStreamMap[slug];
  const dist = stream?.distance;
  const latlng = stream?.latlng;
  if (!dist?.length || !latlng?.length) return undefined;

  const n = Math.min(dist.length, latlng.length);
  if (n < 10) return undefined;

  const [lat0, lng0] = latlng[0];
  const cosLat = Math.cos((lat0 * Math.PI) / 180);
  const maxStreamM = dist[n - 1] || totalKm * 1000;
  const fullCourseKm = totalKm + (includesLeadIn ? leadInKm : 0);
  const fromM = includesLeadIn ? (leadInKm / fullCourseKm) * maxStreamM : 0;
  const toM = maxStreamM;

  const targetCount = 260;
  const pts: RouteGpsPoint[] = [];
  let cursor = 0;

  for (let i = 0; i <= targetCount; i++) {
    const frac = i / targetCount;
    const targetM = fromM + (toM - fromM) * frac;
    while (cursor < n - 2 && dist[cursor + 1] < targetM) cursor++;
    const d0 = dist[cursor];
    const d1 = dist[cursor + 1] ?? d0 + 1;
    const t = d1 > d0 ? Math.max(0, Math.min(1, (targetM - d0) / (d1 - d0))) : 0;
    const [la0, ln0] = latlng[cursor];
    const [la1, ln1] = latlng[cursor + 1] ?? latlng[cursor];
    const lat = la0 + t * (la1 - la0);
    const lng = ln0 + t * (ln1 - ln0);
    const eastM = Number(((lng - lng0) * 111320 * cosLat).toFixed(2));
    const northM = Number(((lat - lat0) * 111320).toFixed(2));
    const km = Number((totalKm * frac).toFixed(4));
    pts.push({ km, eastM, northM });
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
  'power-to-the-portal': {
    lapSegments: [
      {
        name: 'Jarvis Sprint Rev.',
        slug: 'jarvis-sprint-rev',
        type: 'sprint',
        fromKm: 7.7,
        toKm: 7.9,
        lengthM: 200,
        avgIncline: 0.2,
      },
      {
        name: 'Jarvis KOM Rev.',
        slug: 'jarvis-kom-rev',
        type: 'climb',
        fromKm: 8.6,
        toKm: 9.9,
        lengthM: 1300,
        avgIncline: 3.1,
      },
    ],
  },
};

// Exact Zwift in-game GPS arch coordinates [startLat, startLng] -> [endLat, endLng]
// for segments whose individual streams were omitted from zwift-data@2.1.2/streams.
const SUPPLEMENTAL_SEGMENT_ARCHES: Record<
  string,
  { start: [number, number]; end: [number, number] }
> = {
  'champions-sprint': { start: [55.638435, -5.218676], end: [55.636632, -5.218677] },
  'the-clyde-kicker': { start: [55.64065, -5.220532], end: [55.640736, -5.215772] },
  'sasquatch-sprint-rev': { start: [-11.709237, 166.981072], end: [-11.710954, 166.979302] },
  'sasquatch-sprint': { start: [-11.710954, 166.979302], end: [-11.709237, 166.981072] },
  'stoneway-sprint': { start: [-11.706834, 166.932524], end: [-11.708575, 166.935539] },
  'stoneway-sprint-rev': { start: [-11.708575, 166.935539], end: [-11.706834, 166.932524] },
  'acropolis-sprint': { start: [-11.710571, 166.948929], end: [-11.710521, 166.950377] },
  'acropolis-sprint-rev': { start: [-11.710521, 166.950377], end: [-11.710571, 166.948929] },
  'the-grade-sprint-rev': { start: [-11.71745, 166.966803], end: [-11.7169, 166.966771] },
  'castle-park-sprint': { start: [-10.801546, 165.841616], end: [-10.80092, 165.842228] },
  'castle-park-sprint-rev': { start: [-10.80092, 165.842228], end: [-10.801546, 165.841616] },
  'country-sprint': { start: [-10.746087, 165.8452], end: [-10.746183, 165.846487] },
  'country-sprint-rev': { start: [-10.746183, 165.846487], end: [-10.746087, 165.8452] },
  'village-sprint-rev': { start: [-10.759523, 165.846809], end: [-10.759134, 165.847839] },
  'village-sprint': { start: [-10.759134, 165.847839], end: [-10.759574, 165.846713] },
  'shisa-sprint': { start: [-10.8122, 165.805117], end: [-10.810171, 165.803679] },
  'shisa-sprint-rev': { start: [-10.810171, 165.803679], end: [-10.812265, 165.805192] },
  'pave-sprint': { start: [-21.713567, 166.158514], end: [-21.714295, 166.155961] },
  'pave-sprint-rev': { start: [-21.714295, 166.155961], end: [-21.713567, 166.158514] },
  'innsbruck-sprint': { start: [47.276863, 11.396846], end: [47.278826, 11.399534] },
  'innsbruck-sprint-rev': { start: [47.278826, 11.399534], end: [47.277684, 11.397571] },
  'prime-rev': { start: [-10.383544, 165.801727], end: [-10.384806, 165.799645] },
  prime: { start: [-10.384806, 165.799645], end: [-10.38418, 165.801147] },
};

function detectArchSegmentsFromStream(
  slug: string,
  world: string,
  declaredSlugs: Set<string>,
  totalKm: number
): RouteSegmentInfo[] {
  const rs = routeStreamMap[slug];
  const latlng = rs?.latlng;
  const distArr = rs?.distance;
  if (!latlng?.length || !distArr?.length) return [];

  const maxStreamM = distArr[distArr.length - 1] || totalKm * 1000;
  const scaleToRoute = maxStreamM > 100 ? (totalKm * 1000) / maxStreamM : 1;
  const cosRoute0 = Math.cos((latlng[0][0] * Math.PI) / 180);
  const isClosedLoop =
    Math.hypot(
      (latlng[0][0] - latlng[latlng.length - 1][0]) * 111000,
      (latlng[0][1] - latlng[latlng.length - 1][1]) * 111000 * cosRoute0
    ) < 160;
  const found: RouteSegmentInfo[] = [];

  const pushDetected = (
    seg: (typeof segments)[number],
    startKmRaw: number,
    endKmRaw: number,
    forceLoopMarker = false
  ) => {
    const startKm = Math.max(0, Math.min(totalKm, startKmRaw));
    const endKm = Math.max(startKm + 0.04, Math.min(totalKm, endKmRaw));
    if (endKm <= startKm + 0.035) return;
    const rawType = seg.type ?? 'segment';
    const type: RouteSegmentInfo['type'] = forceLoopMarker
      ? 'segment'
      : seg.slug === 'fuego-flats-rev' ||
          seg.slug === 'prime' ||
          seg.slug === 'prime-rev' ||
          rawType === 'sprint'
        ? 'sprint'
        : rawType === 'climb'
          ? 'climb'
          : 'segment';
    const alreadyNear = found.some(
      (f) =>
        (f.slug === seg.slug && Math.abs(f.fromKm - startKm) < 0.35) ||
        (Math.abs(f.fromKm - startKm) < 0.18 && Math.abs(f.toKm - endKm) < 0.18 && f.type === type)
    );
    if (alreadyNear) return;
    found.push({
      name: seg.name,
      slug: seg.slug,
      type,
      fromKm: Number(startKm.toFixed(3)),
      toKm: Number(endKm.toFixed(3)),
      lengthM: forceLoopMarker ? 50 : Math.max(50, Math.round((endKm - startKm) * 1000)),
      avgIncline: seg.avgIncline ?? (type === 'climb' ? 5.0 : 0.2),
    });
  };

  for (const seg of segments) {
    if (seg.world !== world) continue;
    const isDeclared = declaredSlugs.has(seg.slug);
    const ownStream = segStreamMap[seg.slug];
    const supp = SUPPLEMENTAL_SEGMENT_ARCHES[seg.slug];
    const oppSlug = seg.slug.endsWith('-rev') ? seg.slug.slice(0, -4) : `${seg.slug}-rev`;
    const oppStream = !ownStream?.latlng?.length && !supp ? segStreamMap[oppSlug] : undefined;

    let sLat: number;
    let sLng: number;
    let eLat: number;
    let eLng: number;
    let usingOppStream = false;

    if (ownStream?.latlng?.length) {
      [sLat, sLng] = ownStream.latlng[0];
      [eLat, eLng] = ownStream.latlng[ownStream.latlng.length - 1];
    } else if (supp) {
      [sLat, sLng] = supp.start;
      [eLat, eLng] = supp.end;
    } else if (oppStream?.latlng?.length) {
      // Opposite-direction stream reversed: oppEnd -> oppStart
      [sLat, sLng] = oppStream.latlng[oppStream.latlng.length - 1];
      [eLat, eLng] = oppStream.latlng[0];
      usingOppStream = true;
    } else {
      continue;
    }

    // Only auto-inject synthetic/opposite-stream segments onto routes that officially declare them
    if (!ownStream?.latlng?.length && !supp && !isDeclared) continue;

    const cosLat = Math.cos((sLat * Math.PI) / 180);
    const tolM = isDeclared ? 28 : 25;
    const isLoopArch =
      Math.hypot((eLat - sLat) * 111000, (eLng - sLng) * 111000 * cosLat) < 25 ||
      (seg.type === 'segment' && (seg.distance ?? 0) > 1.5);

    const startCandidates: number[] = [];
    for (let i = 0; i < latlng.length; i++) {
      const [la, ln] = latlng[i];
      const dm = Math.hypot((la - sLat) * 111000, (ln - sLng) * 111000 * cosLat);
      if (dm <= tolM) {
        if (
          startCandidates.length === 0 ||
          distArr[i] - distArr[startCandidates[startCandidates.length - 1]] > 350
        ) {
          startCandidates.push(i);
        } else {
          const prevIdx = startCandidates[startCandidates.length - 1];
          const [pla, pln] = latlng[prevIdx];
          const prevDm = Math.hypot((pla - sLat) * 111000, (pln - sLng) * 111000 * cosLat);
          if (dm < prevDm) startCandidates[startCandidates.length - 1] = i;
        }
      }
    }

    if (isLoopArch) {
      for (const idx of startCandidates) {
        const startKm = (distArr[idx] * scaleToRoute) / 1000;
        if (startKm > 0.35 && startKm < totalKm - 0.35) {
          pushDetected(seg, startKm, startKm + 0.05, true);
        }
      }
      continue;
    }

    const expectM = Math.max(50, (seg.distance || 0.3) * 1000);
    const expectKm = expectM / 1000;
    let matchedForSeg = false;

    for (const bestStartIdx of startCandidates) {
      const startDistRaw = distArr[bestStartIdx];
      const startKm = (startDistRaw * scaleToRoute) / 1000;
      let bestEndM = Infinity;
      let bestEndIdx = -1;
      // Allow wider search span when using opposite-direction stream (e.g. Watopia Sprint 360m vs Rev 200m)
      const maxSearchSpanM = usingOppStream
        ? Math.max(expectM * 2.2 + 220, 650)
        : expectM * 1.48 + 180;

      for (let i = bestStartIdx + 1; i < latlng.length; i++) {
        const spanM = distArr[i] - startDistRaw;
        if (spanM > maxSearchSpanM) break;
        const [la, ln] = latlng[i];
        const dm = Math.hypot((la - eLat) * 111000, (ln - eLng) * 111000 * cosLat);
        if (dm < bestEndM) {
          bestEndM = dm;
          bestEndIdx = i;
        }
      }

      if (bestEndIdx > bestStartIdx && bestEndM <= tolM) {
        const matchedSpanM = distArr[bestEndIdx] - startDistRaw;
        const endKm = Math.min(totalKm, (distArr[bestEndIdx] * scaleToRoute) / 1000);
        const spanOk = Math.abs(matchedSpanM - expectM) <= Math.max(world === 'scotland' ? 230 : 90, expectM * 0.4);
        if (spanOk) {
          pushDetected(seg, startKm, endKm);
          matchedForSeg = true;
        } else if (usingOppStream && isDeclared && matchedSpanM > expectM * 0.5) {
          // Anchor at finish arch with official segment length (e.g. Watopia Sprint Rev 200m vs forward 360m)
          pushDetected(seg, Math.max(0, endKm - expectKm), endKm);
          matchedForSeg = true;
        }
      } else if (
        isClosedLoop &&
        maxStreamM - startDistRaw <= maxSearchSpanM &&
        maxStreamM - startDistRaw >= expectM * 0.55
      ) {
        // Check finish-banner wrap-around (sprint/KOM finishing right at the route's lap finish arch!)
        let wrapEndM = Infinity;
        const tailCheckIndices = [0, 1, 2, latlng.length - 1, latlng.length - 2].filter(
          (idx) => idx >= 0 && idx < latlng.length
        );
        for (const idx of tailCheckIndices) {
          const [la, ln] = latlng[idx];
          const dm = Math.hypot((la - eLat) * 111000, (ln - eLng) * 111000 * cosLat);
          if (dm < wrapEndM) wrapEndM = dm;
        }
        if (wrapEndM <= tolM + 8) {
          const adjStartKm = usingOppStream
            ? Math.max(0, totalKm - expectKm)
            : startKm;
          pushDetected(seg, adjStartKm, totalKm);
          matchedForSeg = true;
        }
      }
    }

    // Fallback for officially declared segments where only the central sprint banner arch touches the route
    // (e.g. Boardwalk Sprint on Makuri Madness, Marina Sprint Rev at Casse-Pattes finish, Alley Sprint at 0km)
    if (!matchedForSeg && isDeclared && seg.type !== 'climb') {
      let bestArchM = Infinity;
      let bestArchIdx = -1;
      for (let i = 0; i < latlng.length; i++) {
        const [la, ln] = latlng[i];
        const dEnd = Math.hypot((la - eLat) * 111000, (ln - eLng) * 111000 * cosLat);
        const dStart = Math.hypot((la - sLat) * 111000, (ln - sLng) * 111000 * cosLat);
        const d = Math.min(dEnd, dStart);
        if (d < bestArchM) {
          bestArchM = d;
          bestArchIdx = i;
        }
      }
      if (bestArchIdx >= 0 && bestArchM <= 45) {
        const archKm = (distArr[bestArchIdx] * scaleToRoute) / 1000;
        if (archKm < 0.09) {
          // Banner sits right at 0.0 km / lap finish banner:
          const [la0, ln0] = latlng[0];
          const dStart0 = Math.hypot((la0 - sLat) * 111000, (ln0 - sLng) * 111000 * cosLat);
          const dEnd0 = Math.hypot((la0 - eLat) * 111000, (ln0 - eLng) * 111000 * cosLat);
          if (!isClosedLoop || (dStart0 <= dEnd0 + 8 && !usingOppStream)) {
            pushDetected(seg, 0, Math.min(totalKm, expectKm));
          } else {
            pushDetected(seg, Math.max(0, totalKm - expectKm), totalKm);
          }
        } else if (archKm >= expectKm * 0.75) {
          pushDetected(seg, Math.max(0, archKm - expectKm), archKm);
        } else {
          pushDetected(seg, archKm, Math.min(totalKm, archKm + expectKm));
        }
      }
    }
  }
  return found;
}

function splitRouteSegments(
  sourceSegments: RouteSegmentInfo[],
  includesLeadIn: boolean,
  leadInKm: number,
  totalKm: number
): { lapSegments: RouteSegmentInfo[]; leadInSegments: RouteSegmentInfo[] } {
  const lapSegments: RouteSegmentInfo[] = [];
  const leadInSegments: RouteSegmentInfo[] = [];

  const addPart = (
    target: RouteSegmentInfo[],
    segment: RouteSegmentInfo,
    fromKm: number,
    toKm: number
  ) => {
    if (toKm <= fromKm) return;
    target.push({
      ...segment,
      fromKm: Number(fromKm.toFixed(3)),
      toKm: Number(toKm.toFixed(3)),
      lengthM:
        segment.type === 'segment' && segment.lengthM === 50
          ? 50
          : Math.max(50, Math.round((toKm - fromKm) * 1000)),
    });
  };

  for (const segment of sourceSegments) {
    if (!includesLeadIn) {
      addPart(
        lapSegments,
        segment,
        Math.max(0, segment.fromKm),
        Math.min(totalKm, segment.toKm)
      );
      continue;
    }

    if (segment.fromKm < leadInKm) {
      addPart(
        leadInSegments,
        segment,
        Math.max(0, segment.fromKm),
        Math.min(leadInKm, segment.toKm)
      );
    }
    if (segment.toKm > leadInKm) {
      addPart(
        lapSegments,
        segment,
        Math.max(0, segment.fromKm - leadInKm),
        Math.min(totalKm, segment.toKm - leadInKm)
      );
    }
  }

  return { lapSegments, leadInSegments };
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
  leadInEndSegments?: RouteSegmentInfo[],
  leadInSegments: RouteSegmentInfo[] = [],
  leadInProfile: RouteElevationPoint[] = [],
  sourceLeadInKm = leadInKm
): { elevationProfile: RouteElevationPoint[]; segments: RouteSegmentInfo[] } {
  const cleanLeadIn = Math.max(0, Number(leadInKm.toFixed(3)));
  if (cleanLeadIn < 0.05) {
    return {
      elevationProfile: lapProfile.map((p) => ({ ...p })),
      segments: splitRouteSegments(
        lapSegments,
        false,
        0,
        lapProfile[lapProfile.length - 1]?.km ?? 0
      ).lapSegments,
    };
  }

  const lapStartAlt = lapProfile.length > 0 ? lapProfile[0].alt : 12;
  const leadSteps = Math.max(8, Math.min(60, Math.round(cleanLeadIn * 14)));
  const leadPts: RouteElevationPoint[] = [];

  const hasRealLeadInProfile =
    sourceLeadInKm >= 0.05 && leadInProfile.length > 1;
  const climbSpan = Math.max(0, Math.min(leadInElevationM || 0, cleanLeadIn * 65));
  const startAlt = Math.max(2, Number((lapStartAlt - climbSpan * 0.55).toFixed(1)));

  const sampleLeadInAlt = (km: number): number => {
    if (!hasRealLeadInProfile) {
      const frac = km / cleanLeadIn;
      const wave =
        climbSpan > 2
          ? Math.sin(frac * Math.PI) * (climbSpan * 0.35) +
            Math.sin(frac * Math.PI * 2.5) * Math.min(4, climbSpan * 0.12)
          : 0;
      return startAlt + (lapStartAlt - startAlt) * frac + wave;
    }

    const sourceKm = (km / cleanLeadIn) * sourceLeadInKm;
    for (let i = 0; i < leadInProfile.length - 1; i++) {
      const p0 = leadInProfile[i];
      const p1 = leadInProfile[i + 1];
      if (sourceKm <= p1.km) {
        const span = Math.max(0.0001, p1.km - p0.km);
        const frac = Math.max(0, Math.min(1, (sourceKm - p0.km) / span));
        return p0.alt + frac * (p1.alt - p0.alt);
      }
    }
    return leadInProfile[leadInProfile.length - 1].alt;
  };

  for (let i = 0; i < leadSteps; i++) {
    const km = Number(((i / leadSteps) * cleanLeadIn).toFixed(3));
    const alt = Number(sampleLeadInAlt(km).toFixed(1));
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
  const leadInShiftKm =
    sourceLeadInKm > 0.05 ? cleanLeadIn - sourceLeadInKm : 0;
  for (const lSeg of leadInSegments) {
    const rawFromKm = lSeg.fromKm + leadInShiftKm;
    const rawToKm = lSeg.toKm + leadInShiftKm;
    if (rawToKm <= 0 || rawFromKm >= cleanLeadIn) continue;
    const fromKm = Number(Math.max(0, rawFromKm).toFixed(3));
    const toKm = Number(
      Math.max(fromKm + 0.02, Math.min(cleanLeadIn, rawToKm)).toFixed(3)
    );
    if (toKm > fromKm) {
      combinedSegments.push({
        ...lSeg,
        fromKm,
        toKm,
        lengthM: Math.max(20, Math.round((toKm - fromKm) * 1000)),
      });
    }
  }
  for (const lSeg of leadInEndSegments ?? []) {
    const fromKm = Number(Math.max(0, cleanLeadIn + lSeg.fromKm).toFixed(3));
    const toKm = Number(Math.max(fromKm + 0.05, cleanLeadIn + lSeg.toKm).toFixed(3));
    if (toKm <= cleanLeadIn + 0.05) {
      combinedSegments.push({ ...lSeg, fromKm, toKm });
    }
  }
  const lapDistanceKm = lapProfile[lapProfile.length - 1]?.km ?? 0;
  for (const s of lapSegments) {
    const fromKm = Math.max(0, Math.min(lapDistanceKm, s.fromKm));
    const toKm = Math.max(fromKm, Math.min(lapDistanceKm, s.toKm));
    if (toKm <= fromKm) continue;
    combinedSegments.push({
      ...s,
      fromKm: Number((fromKm + cleanLeadIn).toFixed(3)),
      toKm: Number((toKm + cleanLeadIn).toFixed(3)),
      lengthM:
        s.type === 'segment' && s.lengthM === 50
          ? 50
          : Math.max(50, Math.round((toKm - fromKm) * 1000)),
    });
  }
  combinedSegments.sort((a, b) => a.fromKm - b.fromKm);

  return {
    elevationProfile: [...leadPts, ...shiftedLapPts],
    segments: combinedSegments.sort((a, b) => a.fromKm - b.fromKm),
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
    const km = Number(((i / count) * totalKm).toFixed(3));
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

function preferRoadGraphData(route: ResolvedZwiftRoute): ResolvedZwiftRoute {
  const graphRoute = zwiftRoadGraph.resolveRoute({
    id: route.id,
    name: route.name,
    worldSlug: resolveWorldSlugHint(route.world) ?? undefined,
  });
  if (!graphRoute) return route;
  return {
    ...route,
    totalKm: graphRoute.lapKm,
    leadInKm: graphRoute.leadInKm,
    leadInFreeRideKm: graphRoute.leadInFreeRideKm,
    leadInElevationM: graphRoute.leadInElevationM,
    leadInElevationFreeRideM: graphRoute.leadInElevationFreeRideM,
    elevationM: graphRoute.elevationM,
    lap: graphRoute.lap,
    segments: graphRoute.lapSegments,
    leadInSegments: graphRoute.leadInSegments,
    leadInProfile: graphRoute.leadInProfile,
    baselineProfile: graphRoute.lapProfile,
    gpsTrack: graphRoute.gpsTrack,
  };
}

export function listAllZwiftRoutes(): ZwiftRouteCatalogItem[] {
  if (cachedCatalog) return cachedCatalog;
  const cyclingOnly = routes.filter((r) => Boolean(r.name) && isCyclingRoute(r));
  const existingIds = new Set(cyclingOnly.map((r) => r.id));
  const baseItems: ZwiftRouteCatalogItem[] = cyclingOnly.map((r) => ({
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

export function findZwiftRoute(query: {
  id?: number;
  name?: string;
  world?: string;
}): ResolvedZwiftRoute | null {
  const rawName = (query.name ?? '').trim();
  const norm = rawName ? normalizeName(rawName) : '';
  const aliasedNorm = ZWIFT_ROUTE_NAME_ALIASES[norm] ?? norm;
  const queryIsRev = rawName ? isReverseRouteName(rawName) : false;
  const worldSlug = resolveWorldSlugHint(query.world);

  // 1. Exact numeric Route ID match first
  let match = query.id ? routes.find((r) => r.id === query.id) : undefined;
  let exactExtra = !match && query.id ? EXTRA_ZWIFT_ROUTES.find((r) => r.id === query.id) : undefined;

  const searchInPool = (pool: typeof routes): (typeof routes)[number] | undefined => {
    if (!norm) return undefined;
    const worldPool = worldSlug ? pool.filter((r) => r.world === worldSlug) : pool;
    const poolsToTry = worldSlug && worldPool.length > 0 ? [worldPool, pool] : [pool];

    for (const p of poolsToTry) {

      // Exact normalized name match (respecting forward vs reverse)
      const exact = p.find(
        (r) =>
          (normalizeName(r.name) === norm || normalizeName(r.name) === aliasedNorm) &&
          isReverseRouteName(r.name) === queryIsRev
      );
      if (exact) return exact;

      // World-prefix-stripped exact match (e.g. "Hilly Route" -> "Watopia Hilly Route", "Loop" + world=London -> "London Loop")
      const strippedQuery = stripWorldPrefixNormalized(rawName, worldSlug ?? undefined);
      if (strippedQuery) {
        const strippedMatches = p.filter(
          (r) =>
            isReverseRouteName(r.name) === queryIsRev &&
            stripWorldPrefixNormalized(r.name, r.world) === strippedQuery
        );
        if (strippedMatches.length === 1) return strippedMatches[0];
        if (strippedMatches.length > 1) {
          return (
            (worldSlug ? strippedMatches.find((r) => r.world === worldSlug) : undefined) ||
            strippedMatches.find((r) => r.world === 'watopia') ||
            strippedMatches[0]
          );
        }
      }
    }

    // Substring fallback — strictly enforcing Forward vs Reverse direction & shortest name delta
    for (const p of poolsToTry) {
      const dirFiltered = p.filter((r) => isReverseRouteName(r.name) === queryIsRev);
      const subMatches = dirFiltered.filter((r) => {
        const rn = normalizeName(r.name);
        return rn.includes(aliasedNorm) || aliasedNorm.includes(rn);
      });
      if (subMatches.length > 0) {
        subMatches.sort(
          (a, b) =>
            Math.abs(normalizeName(a.name).length - aliasedNorm.length) -
            Math.abs(normalizeName(b.name).length - aliasedNorm.length)
        );
        return subMatches[0];
      }
    }
    return undefined;
  };

  if (!match && !exactExtra && norm) {
    exactExtra = EXTRA_ZWIFT_ROUTES.find(
      (r) =>
        (normalizeName(r.name) === norm || normalizeName(r.name) === aliasedNorm) &&
        isReverseRouteName(r.name) === queryIsRev
    );
  }

  // Always search cycling routes before run-only routes so "Flat Route" never picks "Flat Route Run"!
  if (!match && !exactExtra && norm) {
    const cyclingPool = routes.filter((r) => isCyclingRoute(r));
    match = searchInPool(cyclingPool);
  }

  if (!match && !exactExtra && norm) {
    const extraCandidates = EXTRA_ZWIFT_ROUTES.filter(
      (r) =>
        isReverseRouteName(r.name) === queryIsRev &&
        (normalizeName(r.name).includes(aliasedNorm) || aliasedNorm.includes(normalizeName(r.name)))
    );
    if (extraCandidates.length > 0) {
      extraCandidates.sort(
        (a, b) =>
          Math.abs(normalizeName(a.name).length - aliasedNorm.length) -
          Math.abs(normalizeName(b.name).length - aliasedNorm.length)
      );
      exactExtra = extraCandidates[0];
    }
  }

  if (!match && !exactExtra && norm) {
    match = searchInPool(routes);
  }

  // Fallback to recent/event-only EXTRA_ZWIFT_ROUTES if not yet in zwift-data
  if (!match) {
    if (exactExtra) {
      return preferRoadGraphData({
        id: exactExtra.id,
        name: exactExtra.name,
        world: WORLD_DISPLAY[exactExtra.world] || exactExtra.world,
        totalKm: exactExtra.distance,
        leadInKm: exactExtra.leadInDistance,
        leadInFreeRideKm: exactExtra.leadInDistanceFreeRide,
        leadInElevationM: Math.round(exactExtra.elevation * 0.35),
        leadInElevationFreeRideM: Math.round(exactExtra.elevation * 0.35),
        elevationM: exactExtra.elevation,
        lap: exactExtra.lap,
        segments: exactExtra.segments,
        baselineProfile: buildBaselineProfile(
          exactExtra.distance,
          exactExtra.elevation,
          exactExtra.segments
        ),
      });
    }
    return null;
  }

  const totalKm = Math.max(1, match.distance || 20);
  const leadInKm = match.leadInDistance ?? 0;
  const includesLeadIn = Boolean(
    match.slug && routeStreamIncludesLeadIn(match.slug, totalKm, leadInKm)
  );
  const courseKm = totalKm + (includesLeadIn ? leadInKm : 0);
  const routeStream = match.slug ? routeStreamMap[match.slug] : undefined;
  const routeStreamDistance = routeStream?.distance;
  const routeStreamDistanceM =
    routeStreamDistance?.[Math.max(0, routeStreamDistance.length - 1)] ?? 0;
  const courseScale =
    routeStreamDistanceM > 0 ? (courseKm * 1000) / routeStreamDistanceM : 1;
  const sourceRouteSegments: RouteSegmentInfo[] = (match.segmentsOnRoute ?? []).map((entry) => {
    const seg = segmentBySlug.get(entry.segment);
    const fromKm = entry.from * courseScale;
    const toKm = entry.to * courseScale;
    const rawSpanKm = Math.max(0, toKm - fromKm);
    const rawType = seg?.type ?? 'segment';
    const type: RouteSegmentInfo['type'] =
      entry.segment === 'fuego-flats-rev' ||
      entry.segment === 'prime' ||
      entry.segment === 'prime-rev' ||
      rawType === 'sprint'
        ? 'sprint'
        : rawType === 'climb'
          ? 'climb'
          : 'segment';
    // Full-circuit lap timing entries (e.g. hilly-loop 0->9.1km, jarvis-lap 19.3->24.1km)
    // should render as a 50m loop banner marker rather than coloring the entire multi-km lap!
    if (type === 'segment' && rawSpanKm > 1.2) {
      const bannerKm = toKm > 0.2 ? Math.min(courseKm, toKm) : courseKm;
      return {
        name: seg?.name ?? entry.segment,
        slug: entry.segment,
        type: 'segment',
        fromKm: Number(Math.max(0, bannerKm - 0.05).toFixed(3)),
        toKm: Number(bannerKm.toFixed(3)),
        lengthM: 50,
        avgIncline: seg?.avgIncline ?? 0,
      };
    }
    const lengthM = Math.max(
      50,
      Math.round(rawSpanKm * 1000) || Math.round((seg?.distance ?? 0.4) * 1000)
    );
    return {
      name: seg?.name ?? entry.segment,
      slug: entry.segment,
      type,
      fromKm: Number(fromKm.toFixed(3)),
      toKm: Number(toKm.toFixed(3)),
      lengthM,
      avgIncline: seg?.avgIncline ?? (type === 'climb' ? 5.2 : 0.2),
    };
  });

  const declaredSlugs = new Set<string>(
    Array.isArray(match.segments) ? [...match.segments] : []
  );
  const extraArches = match.slug
    ? detectArchSegmentsFromStream(match.slug, match.world, declaredSlugs, courseKm).filter(
        (cand) =>
          !sourceRouteSegments.some(
            (p) =>
              (p.slug === cand.slug && Math.abs(p.fromKm - cand.fromKm) < 0.45) ||
              (p.type === cand.type &&
                Math.abs(p.fromKm - cand.fromKm) < 0.22 &&
                Math.abs(p.toKm - cand.toKm) < 0.22)
          )
      )
    : [];
  const splitSourceSegments = splitRouteSegments(
    [...sourceRouteSegments, ...extraArches],
    includesLeadIn,
    leadInKm,
    totalKm
  );
  const existingSlugs = new Set(splitSourceSegments.lapSegments.map((s) => s.slug));
  const curated = match.slug ? CURATED_MISSING_ROUTE_SEGMENTS[match.slug] : undefined;
  const curatedLap = curated
    ? curated.lapSegments.filter((c) => !existingSlugs.has(c.slug))
    : [];
  const allSegments = [...splitSourceSegments.lapSegments, ...curatedLap].sort(
    (a, b) => a.fromKm - b.fromKm
  );

  const elevationM = match.elevation ?? 50;
  const realProfile = match.slug
    ? buildRealProfileFromStream(match.slug, totalKm, leadInKm, includesLeadIn)
    : null;
  const gpsTrack = match.slug
    ? buildGpsTrackFromStream(match.slug, totalKm, leadInKm, includesLeadIn)
    : undefined;

  return preferRoadGraphData({
    id: match.id ?? 0,
    name: match.name,
    world: WORLD_DISPLAY[match.world] || match.world,
    totalKm,
    leadInKm,
    leadInFreeRideKm: match.leadInDistanceFreeRide ?? 0,
    leadInElevationM: (match as { leadInElevation?: number }).leadInElevation ?? 0,
    leadInElevationFreeRideM:
      (match as { leadInElevationFreeRide?: number }).leadInElevationFreeRide ??
      (match as { leadInElevation?: number }).leadInElevation ??
      0,
    elevationM,
    lap: Boolean(match.lap),
    segments: allSegments,
    leadInSegments: splitSourceSegments.leadInSegments,
    leadInProfile: realProfile?.leadInProfile,
    leadInEndSegments: curated?.finishArchInLeadIn ? [curated.finishArchInLeadIn] : undefined,
    baselineProfile:
      realProfile?.lapProfile ?? buildBaselineProfile(totalKm, elevationM, allSegments),
    gpsTrack,
  });
}

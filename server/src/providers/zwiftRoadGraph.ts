import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { NextSegmentCountdown, RouteElevationPoint, RouteSegmentInfo } from '../types.js';
import { roadSegmentDiag } from '../diag/roadSegmentDiag.js';
import type { RouteGpsPoint } from './routeCatalog.js';

interface GraphManifestEntry { roadId: number; start: number; end: number; reverse?: boolean; leadin?: boolean; }
interface GraphRouteSegment { id: string; offset: number; distance: number; leadinOnly?: boolean; weldOnly?: boolean; }
interface GraphRouteDef {
  id: number; name: string; worldId: number; courseId: number; distanceInMeters: number;
  leadinDistanceInMeters?: number; freeRideLeadinDistanceInMeters?: number;
  ascentInMeters?: number; leadinAscentInMeters?: number; freeRideLeadinAscentInMeters?: number; supportedLaps?: boolean;
  manifest: GraphManifestEntry[]; segments?: GraphRouteSegment[];
}
interface GraphWorldSegment { id: string; name: string; roadId: number; roadStart: number; roadFinish: number; reverse?: boolean; distance: number; loop?: boolean; }
interface GraphRoadDef { id: number; looped?: boolean; path: Array<[number, number, number]>; }
interface BuiltRoadSection { roadId: number | null; reverse: boolean | null; start: number | null; end: number | null; leadin: boolean; weld: boolean; roadCurvePath: any; distance: number; blockOffsetDistance: number; marginStartDistance?: number; }
interface BuiltRouteMeta { sections: BuiltRoadSection[]; leadinDistance: number; lapDistance: number; }

export interface RoadGraphSegmentEvaluation {
  riderId: number;
  routeId: number;
  routeName: string;
  worldId: number;
  lapNumber: number;
  sprintSlug: string | null;
  climbSlug: string | null;
  nextSprint: NextSegmentCountdown | null;
  nextClimb: NextSegmentCountdown | null;
  isInLeadIn: boolean;
  riderOffsetFromLapStartM: number;
  isFresh: boolean;
}

export interface ResolvedGraphRouteData {
  id: number; name: string; slug: string; worldSlug: string; worldId: number;
  lapKm: number; leadInKm: number; leadInFreeRideKm: number; leadInElevationM: number; leadInElevationFreeRideM: number; elevationM: number; lap: boolean;
  lapProfile: RouteElevationPoint[]; leadInProfile: RouteElevationPoint[];
  lapSegments: RouteSegmentInfo[]; leadInSegments: RouteSegmentInfo[]; gpsTrack: RouteGpsPoint[];
}

const WORLD_ID_TO_SLUG: Record<number, string> = {
  1: 'watopia', 2: 'richmond', 3: 'london', 4: 'new-york', 5: 'innsbruck',
  6: 'bologna', 7: 'yorkshire', 8: 'crit-city', 9: 'makuri-islands',
  10: 'france', 11: 'paris', 12: 'gravel-mountain', 13: 'scotland',
};
const WORLD_SLUG_TO_ID: Record<string, number> = Object.fromEntries(Object.entries(WORLD_ID_TO_SLUG).map(([k, v]) => [v, Number(k)]));
function parseConcatJson<T>(fp: string): T {
  let raw = fs.readFileSync(fp, 'utf8').trim();
  if (raw.startsWith(']')) raw = raw.slice(1);
  if (raw.startsWith('[') && !raw.endsWith(']')) raw += ']';
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new Error(`Invalid Zwift graph data in ${fp}`, { cause: error });
  }
}
function slugifyName(n: string): string { return n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
function roadTimeToPercent(rt: number): number { return Math.max(0, Math.min(1, (rt - 5000) / 1_000_000)); }
function formatSegmentDisplayName(rawName: string): string {
  return /^sprint(\s+reverse)?$/i.test(rawName.trim()) ? 'Sprint' : rawName;
}
function classifySegmentType(displayName: string): 'sprint' | 'climb' {
  const isClimb = /kom|qom|climb|hill|alpe|ventoux|epic|mountain|volcano|box|leith|fox|innsbruck|libby|kicker|brae|summit|the grade/i.test(displayName);
  return isClimb ? 'climb' : 'sprint';
}

class ZwiftRoadGraphService {
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private curvesMod: any = null;
  private routesMod: any = null;
  private routes: GraphRouteDef[] = [];
  private worldRoadPaths = new Map<number, Map<number, any>>();
  private worldSegments = new Map<number, Map<string, GraphWorldSegment>>();
  private routeMetaCache = new Map<number, BuiltRouteMeta>();
  private resolvedCache = new Map<string, ResolvedGraphRouteData>();
  private riderSectionCursor = new Map<string, number>();
  private activeSegmentByRider = new Map<string, string>();
  private lastRoadPercentByRider = new Map<
    number,
    {
      routeId: number;
      worldId: number;
      roadId: number;
      rp: number;
      inferredReverse: boolean | null;
      atMs: number;
    }
  >();

  private getDataRoot(): string {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    for (const c of [
      path.resolve(process.cwd(), 'data', 'zwift-graph'),
      path.resolve(process.cwd(), 'server', 'data', 'zwift-graph'),
      path.resolve(moduleDir, '..', '..', 'data', 'zwift-graph'),
    ]) {
      if (fs.existsSync(path.join(c, 'routes.json'))) return c;
    }
    throw new Error('Zwift graph route data was not found');
  }

  public async ensureLoaded(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const root = this.getDataRoot();
      this.curvesMod = await import(pathToFileURL(path.join(root, 'curves.mjs')).href);
      this.routesMod = await import(pathToFileURL(path.join(root, 'routes.mjs')).href);
      this.routes = parseConcatJson<GraphRouteDef[]>(path.join(root, 'routes.json'));
      if (this.routes.length === 0) throw new Error(`Zwift graph route data is empty: ${root}`);
      for (let wId = 1; wId <= 13; wId++) {
        const wDir = path.join(root, 'worlds', String(wId));
        if (fs.existsSync(path.join(wDir, 'roads.json'))) {
          const roads = parseConcatJson<GraphRoadDef[]>(path.join(wDir, 'roads.json'));
          const map = new Map<number, any>();
          for (const r of roads) if (Array.isArray(r.path) && r.path.length >= 2) map.set(r.id, this.curvesMod.catmullRomPath(r.path, { loop: Boolean(r.looped), road: true }));
          this.worldRoadPaths.set(wId, map);
        }
        if (fs.existsSync(path.join(wDir, 'segments.json'))) {
          const segs = parseConcatJson<GraphWorldSegment[]>(path.join(wDir, 'segments.json'));
          const sMap = new Map<string, GraphWorldSegment>();
          for (const s of segs) if (!s.loop) sMap.set(String(s.id), s);
          this.worldSegments.set(wId, sMap);
        }
      }
      this.initialized = true;
    })();
    return this.initPromise;
  }
  private findRouteDef(q: { id?: number; name?: string; worldSlug?: string; worldId?: number }): GraphRouteDef | undefined {
    if (!this.routes.length) return undefined;
    if (q.id !== undefined && Number.isFinite(q.id)) {
      const byId = this.routes.find((r) => r.id === q.id);
      if (byId) return byId;
    }
    if (q.name) {
      const norm = slugifyName(q.name);
      const wId = q.worldId ?? (q.worldSlug ? WORLD_SLUG_TO_ID[q.worldSlug] : undefined);
      const m = this.routes.filter((r) => {
        if (wId !== undefined && r.worldId !== wId) return false;
        const n = slugifyName(r.name);
        return n === norm || n.endsWith(`-${norm}`) || norm.endsWith(`-${n}`);
      });
      if (m.length) return m.sort((a, b) => a.name.length - b.name.length)[0];
    }
    return undefined;
  }

  private getBuiltMeta(route: GraphRouteDef): BuiltRouteMeta | null {
    const cached = this.routeMetaCache.get(route.id);
    if (cached) return cached;
    const roadCurvePaths = this.worldRoadPaths.get(route.worldId);
    if (!roadCurvePaths || !this.routesMod) return null;
    try {
      const meta = this.routesMod.getRouteMeta(route, { roadCurvePaths }) as BuiltRouteMeta;
      this.routeMetaCache.set(route.id, meta);
      return meta;
    } catch (error) {
      console.warn(`Unable to build Zwift road graph for route ${route.name} (${route.id})`, error);
      return null;
    }
  }

  public resolveRoute(q: { id?: number; name?: string; worldSlug?: string; worldId?: number }): ResolvedGraphRouteData | null {
    const route = this.findRouteDef(q);
    if (!route) return null;
    const existing = this.resolvedCache.get(String(route.id));
    if (existing) return existing;
    const meta = this.getBuiltMeta(route);
    if (!meta?.sections?.length) return null;

    const lapKm = Number(((meta.lapDistance || route.distanceInMeters) / 1000).toFixed(3));
    const eventLeadInKm = Number(((meta.leadinDistance || route.leadinDistanceInMeters || 0) / 1000).toFixed(3));
    const freeRideLeadInKm = Number(((route.freeRideLeadinDistanceInMeters ?? meta.leadinDistance ?? 0) / 1000).toFixed(3));

    const sampleSecs = (secs: BuiltRoadSection[], totalOutKm: number, count: number) => {
      const valid = secs.filter((s) => s.roadCurvePath && s.distance > 0.5);
      if (!valid.length || totalOutKm <= 0.02) return { elev: [], gps: [] };
      const cum: Array<{ sec: BuiltRoadSection; sM: number; eM: number }> = [];
      let acc = 0;
      for (let sIdx = 0; sIdx < valid.length; sIdx++) {
        const sec = valid[sIdx];
        if (sIdx > 0) acc += Math.max(0, sec.marginStartDistance || 0);
        cum.push({ sec, sM: acc, eM: acc + sec.distance });
        acc += sec.distance;
      }
      const elev: RouteElevationPoint[] = [];
      const gps: RouteGpsPoint[] = [];
      let ox: number | null = null, oz: number | null = null, idx = 0;
      for (let i = 0; i <= count; i++) {
        const frac = i / count, tM = frac * acc;
        while (idx < cum.length - 1 && cum[idx].eM < tM) idx++;
        const it = cum[idx];
        const lf = it.eM > it.sM ? Math.max(0, Math.min(1, (tM - it.sM) / (it.eM - it.sM))) : 0;
        const of = it.sec.reverse ? 1 - lf : lf;
        const pt = it.sec.roadCurvePath.pointAtDistance(of * it.sec.roadCurvePath.distance());
        const xCm = Array.isArray(pt) ? pt[0] : 0, zCm = Array.isArray(pt) ? pt[1] : 0, yCm = Array.isArray(pt) ? pt[2] : 0;
        if (ox === null) ox = xCm; if (oz === null) oz = zCm;
        const km = Number((frac * totalOutKm).toFixed(4));
        elev.push({ km, alt: Number((yCm / 100).toFixed(1)), grade: 0 });
        gps.push({ km, eastM: Number(((xCm - ox!) / 100).toFixed(2)), northM: Number(((zCm - oz!) / 100).toFixed(2)) });
      }
      const rawAlts = elev.map((p) => p.alt);
      for (let i = 1; i < elev.length - 1; i++) {
        elev[i].alt = Number((0.25 * rawAlts[i - 1] + 0.5 * rawAlts[i] + 0.25 * rawAlts[i + 1]).toFixed(1));
      }
      for (let i = 0; i < elev.length; i++) {
        const i0 = Math.max(0, i - 2), i1 = Math.min(elev.length - 1, i + 2);
        const dkM = (elev[i1].km - elev[i0].km) * 1000;
        const g = dkM > 5 ? ((elev[i1].alt - elev[i0].alt) / dkM) * 100 : 0;
        elev[i].grade = Number(Math.max(-20, Math.min(22, g)).toFixed(1));
      }
      return { elev, gps };
    };

    const leadS = sampleSecs(meta.sections.filter((s) => s.leadin && !s.weld), eventLeadInKm, 60);
    const lapS = sampleSecs(meta.sections.filter((s) => !s.leadin && !s.weld), lapKm, 240);
    const wSegs = this.worldSegments.get(route.worldId) ?? new Map<string, GraphWorldSegment>();
    const lapSegments: RouteSegmentInfo[] = [];
    const leadInSegments: RouteSegmentInfo[] = [];

    for (const seg of route.segments ?? []) {
      if (seg.weldOnly) continue;
      const info = wSegs.get(String(seg.id));
      if (!info) continue;
      const displayName = /^sprint(\s+reverse)?$/i.test(info.name.trim()) ? 'Sprint' : info.name;
      const isClimb = /kom|qom|climb|hill|alpe|ventoux|epic|mountain|volcano|box|leith|fox|innsbruck|libby/i.test(displayName);
      const type: RouteSegmentInfo['type'] = isClimb ? 'climb' : 'sprint';
      // Route-specific distance can be clipped; the world segment carries the full banner span.
      const lenM = Math.max(40, Math.round(info.distance || seg.distance || 200));
      if (seg.leadinOnly || seg.offset < -10) {
        const f = Number(Math.max(0, eventLeadInKm + seg.offset / 1000).toFixed(3));
        const t = Number(Math.min(eventLeadInKm, f + lenM / 1000).toFixed(3));
        if (t > f + 0.02) leadInSegments.push({ name: displayName, slug: slugifyName(displayName), type, fromKm: f, toKm: t, lengthM: lenM, avgIncline: isClimb ? 5.5 : 0.1 });
      } else {
        const f = Number(Math.max(0, seg.offset / 1000).toFixed(3));
        const t = Number(Math.min(lapKm, (seg.offset + lenM) / 1000).toFixed(3));
        if (t > f + 0.02) lapSegments.push({ name: displayName, slug: slugifyName(displayName), type, fromKm: f, toKm: t, lengthM: lenM, avgIncline: isClimb ? 5.5 : 0.1 });
      }
    }
    if (route.supportedLaps && lapKm > 0.2) {
      lapSegments.push({
        name: 'Lap Finish',
        slug: 'lap-finish',
        type: 'segment',
        fromKm: Number(Math.max(0, lapKm - 0.015).toFixed(3)),
        toKm: Number(lapKm.toFixed(3)),
        lengthM: 15,
        avgIncline: 0,
      });
    }
    const res: ResolvedGraphRouteData = {
      id: route.id, name: route.name, slug: slugifyName(route.name),
      worldSlug: WORLD_ID_TO_SLUG[route.worldId] ?? 'watopia', worldId: route.worldId,
      lapKm, leadInKm: eventLeadInKm, leadInFreeRideKm: freeRideLeadInKm,
      leadInElevationM: Math.round(route.leadinAscentInMeters ?? 0),
      leadInElevationFreeRideM: Math.round(route.freeRideLeadinAscentInMeters ?? route.leadinAscentInMeters ?? 0),
      elevationM: Math.round(route.ascentInMeters ?? 0),
      lap: Boolean(route.supportedLaps), lapProfile: lapS.elev, leadInProfile: leadS.elev,
      lapSegments, leadInSegments, gpsTrack: lapS.gps,
    };
    this.resolvedCache.set(String(route.id), res);
    return res;
  }

  private locateSectionOnRouteWithReason(p: {
    routeId?: number;
    routeName?: string;
    worldId?: number;
    roadId?: number;
    roadTime?: number;
    reverse?: boolean;
    riderId?: number;
  }): {
    loc: {
      route: GraphRouteDef;
      meta: BuiltRouteMeta;
      sec: BuiltRoadSection;
      rp: number;
      rev: boolean;
      posM: number;
      leadinDistanceM: number;
      lapDistanceM: number;
      riderOffsetFromLapStartM: number;
      bestIdx: number;
    } | null;
    reason: 'GRAPH_SUCCESS' | 'GRAPH_INVALID_POSITION' | 'GRAPH_NO_ROUTE' | 'GRAPH_NO_META' | 'GRAPH_NO_SECTION';
    routeFound: boolean;
    rp: number | null;
  } {
    if (p.roadId === undefined || p.roadTime === undefined) {
      if (p.riderId !== undefined) this.lastRoadPercentByRider.delete(p.riderId);
      return { loc: null, reason: 'GRAPH_INVALID_POSITION', routeFound: false, rp: null };
    }
    const rp = roadTimeToPercent(p.roadTime);
    const route = this.findRouteDef({ id: p.routeId, name: p.routeName, worldId: p.worldId });
    if (!route) {
      if (p.riderId !== undefined) this.lastRoadPercentByRider.delete(p.riderId);
      return { loc: null, reason: 'GRAPH_NO_ROUTE', routeFound: false, rp };
    }
    const meta = this.getBuiltMeta(route);
    if (!meta?.sections.length) {
      if (p.riderId !== undefined) this.lastRoadPercentByRider.delete(p.riderId);
      return { loc: null, reason: 'GRAPH_NO_META', routeFound: true, rp };
    }
    const nowMs = Date.now();
    const riderKeyNum = p.riderId ?? 0;
    const prevRpEntry = this.lastRoadPercentByRider.get(riderKeyNum);
    let inferredReverse: boolean | null = null;
    let keepPrevTimestamp = false;
    if (
      prevRpEntry &&
      prevRpEntry.routeId === route.id &&
      prevRpEntry.worldId === route.worldId &&
      prevRpEntry.roadId === p.roadId &&
      nowMs - prevRpEntry.atMs <= 10_000 &&
      Math.abs(rp - prevRpEntry.rp) <= 0.15
    ) {
      const delta = rp - prevRpEntry.rp;
      if (delta > 0.00002) {
        inferredReverse = false;
      } else if (delta < -0.00002) {
        inferredReverse = true;
      } else {
        inferredReverse = prevRpEntry.inferredReverse;
        keepPrevTimestamp = true;
      }
    }
    this.lastRoadPercentByRider.set(riderKeyNum, {
      routeId: route.id,
      worldId: route.worldId,
      roadId: p.roadId,
      rp,
      inferredReverse,
      atMs: keepPrevTimestamp && prevRpEntry ? prevRpEntry.atMs : nowMs,
    });

    const rev = Boolean(p.reverse);
    const key = `${riderKeyNum}:${route.id}`;
    const prev = this.riderSectionCursor.get(key);
    const pickBestSection = (targetRev: boolean): number => {
      let idx = -1;
      let score = Infinity;
      for (let i = 0; i < meta.sections.length; i++) {
        const s = meta.sections[i];
        if (s.weld || s.roadId !== p.roadId || Boolean(s.reverse) !== targetRev) continue;
        const lo = Math.min(s.start ?? 0, s.end ?? 1) - 0.002;
        const hi = Math.max(s.start ?? 0, s.end ?? 1) + 0.002;
        if (rp < lo || rp > hi) continue;
        let pen = 0;
        if (prev !== undefined) {
          const d = i - prev;
          pen =
            d === 0 || d === 1
              ? 0
              : (d > 1 && d <= 3) || (route.supportedLaps && prev >= meta.sections.length - 3 && i <= 3)
                ? 0.05
                : 1 + Math.abs(d) * 0.1;
        } else if (s.leadin) {
          pen = 0.02;
        }
        if (pen < score) {
          score = pen;
          idx = i;
        }
      }
      return idx;
    };

    let bestIdx = pickBestSection(rev);
    if (bestIdx < 0 && inferredReverse !== null && inferredReverse !== rev) {
      bestIdx = pickBestSection(inferredReverse);
    }
    if (bestIdx < 0) {
      return { loc: null, reason: 'GRAPH_NO_SECTION', routeFound: true, rp };
    }
    this.riderSectionCursor.set(key, bestIdx);
    const sec = meta.sections[bestIdx];
    const s0 = sec.start ?? 0;
    const s1 = sec.end ?? 1;
    const d = sec.roadCurvePath
      ? sec.roadCurvePath.distanceAtRoadPercent(rp) / 100
      : Math.abs(s1 - s0) > 1e-6
        ? (Math.abs(rp - s0) / Math.abs(s1 - s0)) * sec.distance
        : 0;
    const arcM = sec.roadCurvePath ? (sec.reverse ? sec.distance - d : d) : d;
    const posM = sec.blockOffsetDistance + Math.max(0, Math.min(sec.distance, arcM));
    const leadinDistanceM = meta.leadinDistance || route.leadinDistanceInMeters || 0;
    const lapDistanceM = meta.lapDistance || route.distanceInMeters;
    const riderOffsetFromLapStartM = sec.leadin ? posM - leadinDistanceM : posM;
    return {
      loc: {
        route,
        meta,
        sec,
        rp,
        rev,
        posM,
        leadinDistanceM,
        lapDistanceM,
        riderOffsetFromLapStartM,
        bestIdx,
      },
      reason: 'GRAPH_SUCCESS',
      routeFound: true,
      rp,
    };
  }

  private locateSectionOnRoute(p: {
    routeId?: number;
    routeName?: string;
    worldId?: number;
    roadId?: number;
    roadTime?: number;
    reverse?: boolean;
    riderId?: number;
  }) {
    return this.locateSectionOnRouteWithReason(p).loc;
  }

  public locateRiderOnRoute(p: { routeId?: number; routeName?: string; worldId?: number; roadId?: number; roadTime?: number; reverse?: boolean; riderId?: number }) {
    const loc = this.locateSectionOnRoute(p);
    if (!loc) return null;
    return {
      isInLeadIn: Boolean(loc.sec.leadin),
      lapKmPos: Number(Math.max(0, loc.posM / 1000).toFixed(3)),
      lapKm: Number((loc.lapDistanceM / 1000).toFixed(3)),
      leadInKm: Number((loc.leadinDistanceM / 1000).toFixed(3)),
    };
  }

  public evaluateNextSegments(p: {
    routeId?: number;
    routeName?: string;
    worldId?: number;
    roadId?: number;
    roadTime?: number;
    reverse?: boolean;
    riderId?: number;
    speedKmh?: number;
    currentLap?: number;
  }): RoadGraphSegmentEvaluation | null {
    const located = this.locateSectionOnRouteWithReason(p);
    const loc = located.loc;
    if (!loc) {
      roadSegmentDiag.record(
        'evaluate_next_segments',
        {
          riderId: p.riderId ?? 0,
          routeName: p.routeName ?? null,
          routeId: p.routeId ?? null,
          worldId: p.worldId ?? null,
          roadId: p.roadId ?? null,
          roadTime: p.roadTime ?? null,
          roadPercent: located.rp,
          reverse: Boolean(p.reverse),
          lapNumber: Math.max(1, Math.round(p.currentLap ?? 1)),
          routeFound: located.routeFound,
          sectionFound: false,
          resultPresent: false,
          reason: located.reason,
        },
        `eval:${p.riderId ?? 0}`,
        `${located.reason}:${p.routeName ?? ''}:${p.routeId ?? 0}:${p.worldId ?? 0}:${p.roadId ?? ''}:${Boolean(p.reverse)}`
      );
      return null;
    }
    const { route, sec, rp, lapDistanceM, riderOffsetFromLapStartM, bestIdx } = loc;
    const rev = Boolean(sec.reverse);
    const wSegs = this.worldSegments.get(route.worldId);
    const roadPaths = this.worldRoadPaths.get(route.worldId);
    if (!wSegs) {
      roadSegmentDiag.record(
        'evaluate_next_segments',
        {
          riderId: p.riderId ?? 0,
          routeName: route.name,
          routeId: route.id,
          worldId: route.worldId,
          roadId: p.roadId ?? null,
          roadTime: p.roadTime ?? null,
          roadPercent: rp,
          reverse: rev,
          lapNumber: Math.max(1, Math.round(p.currentLap ?? 1)),
          routeFound: true,
          sectionFound: true,
          sectionIdx: bestIdx,
          resultPresent: false,
          reason: 'GRAPH_NO_WORLD_SEGMENTS',
        },
        `eval:${p.riderId ?? 0}`,
        `GRAPH_NO_WORLD_SEGMENTS:${route.id}:${route.worldId}`
      );
      return null;
    }

    const riderId = p.riderId ?? 0;
    const lapNumber = Math.max(1, Math.round(p.currentLap ?? 1));
    const speedKmh = p.speedKmh ?? 0;
    const speedMps = speedKmh > 1 ? speedKmh / 3.6 : null;
    const riderRouteKey = `${riderId}:${route.id}`;
    const isInLeadIn = Boolean(sec.leadin);

    const evaluateType = (
      type: 'sprint' | 'climb'
    ): { countdown: NextSegmentCountdown | null; slug: string | null } => {
      const candidates = (route.segments ?? [])
        .filter((seg) => !seg.weldOnly)
        .map((seg) => {
          const info = wSegs.get(String(seg.id));
          if (!info) return null;
          const displayName = formatSegmentDisplayName(info.name);
          if (classifySegmentType(displayName) !== type) return null;
          return { seg, info, displayName, slug: slugifyName(displayName) };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .sort((a, b) => a.seg.offset - b.seg.offset);

      if (candidates.length === 0) return { countdown: null, slug: null };

      const activePool = candidates.filter((c) => {
        if (!c.seg.leadinOnly) return true;
        if (lapNumber >= 2) return false;
        if (isInLeadIn) return true;
        const segEndM = c.seg.offset + c.seg.distance;
        return segEndM > 0 && riderOffsetFromLapStartM <= segEndM;
      });

      const matchingActive: typeof activePool = [];
      for (const c of activePool) {
        if (c.info.roadId !== p.roadId || Boolean(c.info.reverse) !== rev) continue;
        const segKey = `${c.seg.id}:${c.seg.offset}`;
        const wasActive = this.activeSegmentByRider.get(`${riderRouteKey}:${type}`) === segKey;
        const inBounds = !c.info.reverse
          ? (wasActive ? rp >= c.info.roadStart - 0.0002 : rp >= c.info.roadStart) &&
            rp < c.info.roadFinish
          : (wasActive ? rp <= c.info.roadStart + 0.0002 : rp <= c.info.roadStart) &&
            rp > c.info.roadFinish;
        if (inBounds) matchingActive.push(c);
      }

      if (matchingActive.length > 0) {
        // When a segment appears multiple times on a route, pick the pass closest to riderOffsetFromLapStartM
        // rather than rejecting single occurrences on long routes due to cumulative spline drift.
        const c =
          matchingActive.length === 1
            ? matchingActive[0]
            : [...matchingActive].sort(
                (a, b) =>
                  Math.abs(riderOffsetFromLapStartM - (a.seg.offset + a.seg.distance * 0.5)) -
                  Math.abs(riderOffsetFromLapStartM - (b.seg.offset + b.seg.distance * 0.5))
              )[0];
        const segKey = `${c.seg.id}:${c.seg.offset}`;
        this.activeSegmentByRider.set(`${riderRouteKey}:${type}`, segKey);
        const roadPath = roadPaths?.get(c.info.roadId);
        let rawRemM = Math.max(0, c.seg.offset + c.seg.distance - riderOffsetFromLapStartM);
        if (roadPath) {
          const lo = Math.min(rp, c.info.roadFinish);
          const hi = Math.max(rp, c.info.roadFinish);
          const d = roadPath.subpathAtRoadPercents(lo, hi).distance() / 100;
          if (Number.isFinite(d)) rawRemM = d;
        }
        const remM = Math.max(0, Math.round(rawRemM));
        const lengthM = Math.max(40, Math.round(c.info.distance || c.seg.distance || 200));
        return {
          slug: c.slug,
          countdown: {
            name: c.displayName,
            type,
            lengthM,
            distanceToStartM: 0,
            distanceRemainingM: remM,
            inSegment: true,
            countdownSec: speedMps ? Math.round(remM / speedMps) : null,
          },
        };
      }

      this.activeSegmentByRider.delete(`${riderRouteKey}:${type}`);

      let next = activePool.find((c) => c.seg.offset > riderOffsetFromLapStartM);
      let distToStartM: number | null = null;
      if (next) {
        distToStartM = Math.max(0, Math.round(next.seg.offset - riderOffsetFromLapStartM));
        if (next.info.roadId === p.roadId && Boolean(next.info.reverse) === rev) {
          const approaching = !next.info.reverse
            ? rp < next.info.roadStart
            : rp > next.info.roadStart;
          if (approaching) {
            const roadPath = roadPaths?.get(next.info.roadId);
            if (roadPath) {
              const lo = Math.min(rp, next.info.roadStart);
              const hi = Math.max(rp, next.info.roadStart);
              const splineDist = roadPath.subpathAtRoadPercents(lo, hi).distance() / 100;
              if (Number.isFinite(splineDist) && splineDist <= distToStartM + 50) {
                distToStartM = Math.max(0, Math.round(splineDist));
              }
            }
          }
        }
      } else if (route.supportedLaps) {
        const lapCandidates = candidates.filter((c) => !c.seg.leadinOnly);
        if (lapCandidates.length > 0) {
          next = lapCandidates[0];
          distToStartM = Math.max(
            0,
            Math.round(lapDistanceM - riderOffsetFromLapStartM + next.seg.offset)
          );
        }
      }

      if (!next || distToStartM === null) return { countdown: null, slug: null };
      const lengthM = Math.max(40, Math.round(next.info.distance || next.seg.distance || 200));
      return {
        slug: next.slug,
        countdown: {
          name: next.displayName,
          type,
          lengthM,
          distanceToStartM: distToStartM,
          distanceRemainingM: null,
          inSegment: false,
          countdownSec: speedMps ? Math.round(distToStartM / speedMps) : null,
        },
      };
    };

    const sprintRes = evaluateType('sprint');
    const climbRes = evaluateType('climb');

    const result: RoadGraphSegmentEvaluation = {
      riderId,
      routeId: route.id,
      routeName: route.name,
      worldId: route.worldId,
      lapNumber,
      sprintSlug: sprintRes.slug,
      climbSlug: climbRes.slug,
      nextSprint: sprintRes.countdown,
      nextClimb: climbRes.countdown,
      isInLeadIn,
      riderOffsetFromLapStartM: Number(riderOffsetFromLapStartM.toFixed(2)),
      isFresh: true,
    };
    roadSegmentDiag.record(
      'evaluate_next_segments',
      {
        riderId,
        routeName: route.name,
        routeId: route.id,
        worldId: route.worldId,
        roadId: p.roadId ?? null,
        roadTime: p.roadTime ?? null,
        roadPercent: rp,
        reverse: rev,
        lapNumber,
        routeFound: true,
        sectionFound: true,
        sectionIdx: bestIdx,
        riderOffsetFromLapStartM: result.riderOffsetFromLapStartM,
        resultPresent: true,
        reason: 'GRAPH_SUCCESS',
        nextSprint: sprintRes.countdown ? `${sprintRes.countdown.name}:${sprintRes.countdown.inSegment}` : null,
        nextClimb: climbRes.countdown ? `${climbRes.countdown.name}:${climbRes.countdown.inSegment}` : null,
      },
      `eval:${riderId}`,
      `GRAPH_SUCCESS:${route.id}:${lapNumber}:${bestIdx}:${sprintRes.countdown?.name ?? ''}:${sprintRes.countdown?.inSegment ?? false}:${climbRes.countdown?.name ?? ''}:${climbRes.countdown?.inSegment ?? false}`
    );
    return result;
  }

  public computeSameRoadGapM(p: {
    worldId?: number;
    roadId?: number;
    wRoadTime?: number;
    pRoadTime?: number;
    reverse?: boolean;
  }): { signedM: number; absM: number } | null {
    if (
      p.worldId === undefined ||
      p.roadId === undefined ||
      p.wRoadTime === undefined ||
      p.pRoadTime === undefined
    ) {
      return null;
    }
    const roadPath = this.worldRoadPaths.get(p.worldId)?.get(p.roadId);
    if (!roadPath) return null;
    try {
      const rpW = roadTimeToPercent(p.wRoadTime);
      const rpP = roadTimeToPercent(p.pRoadTime);
      const rev = Boolean(p.reverse);
      const lo = Math.min(rpW, rpP);
      const hi = Math.max(rpW, rpP);
      const distM = roadPath.subpathAtRoadPercents(lo, hi).distance() / 100;
      if (!Number.isFinite(distM) || distM > 2000) return null;
      const ahead = rev ? rpP < rpW : rpP > rpW;
      return { signedM: ahead ? distM : -distM, absM: distM };
    } catch {
      return null;
    }
  }
}

export const zwiftRoadGraph = new ZwiftRoadGraphService();
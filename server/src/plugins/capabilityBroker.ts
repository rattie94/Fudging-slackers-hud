import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { ChaseEngine } from '../chase/engine.js';
import type { RaceIntelStore } from '../storage/raceIntelStore.js';
import { generateSecureRoomCode, type NetSyncProvider } from '../providers/netSync.js';
import {
  AudioCoexistenceService,
  type AudioCapabilities,
  type AudioDuckInput,
  type AudioDuckResult,
  type AudioMediaControlResult,
  type AudioMediaPlayPauseInput,
  type AudioRestoreInput,
  type AudioRestoreResult,
} from './audioCoexistence.js';
import { UniversalRaceIntelligenceOrchestrator } from '../intelligence/universalRaceIntelligenceOrchestrator.js';
import {
  parseLadderStandingsCsv,
  parseLadderStandingsJson,
} from '../intelligence/ladderIntelligenceEngine.js';
import type {
  LadderStandingsInput,
  UniversalRaceIntelligenceOutput,
} from '../intelligence/types.js';
import type { NetSyncRole, UniversalEventContext } from '../types.js';
import { redactTelemetryForObs, type AuthRole } from '../security/apiSecurity.js';
import { VALID_PLUGIN_PERMISSIONS, type PluginManifestV2, type PluginPermission } from './pluginManifest.js';
import type { PluginManager } from './pluginManager.js';
import type { PluginStore } from './pluginStore.js';

export const MAX_PROXY_RESPONSE_BYTES = 512 * 1024; // 512 KB
export const PROXY_TIMEOUT_MS = 5000;
export const ALERT_RATE_LIMIT_MS = 3000;
export const SQUAD_ACTION_RATE_LIMIT_MS = 1000;
export const AUDIO_RATE_LIMIT_MS = 100;

export interface SanitisedSquadMember {
  id: string;
  name: string;
  role: NetSyncRole;
  powerW: number;
  wkg: number;
  wPrimePct: number;
  speedKmh: number | null;
  distanceKm: number | null;
  powerUp: string | null;
  gapSec: number;
  callout: string | null;
}

export interface SanitisedSquadSnapshot {
  connected: boolean;
  connecting: boolean;
  roomCode: string | null;
  role: NetSyncRole;
  peerCount: number;
  targetConnected: boolean;
  chaserConnected: boolean;
  chaseSyncActive: boolean;
  latencyMs: number | null;
  lastError: string | null;
  ownedByPlugin: boolean;
  members: SanitisedSquadMember[];
}

export interface SanitisedPenEntrant {
  athleteId: number;
  fullName: string;
  eventId: number | null;
  subgroupId: number | null;
  pen: string | null;
  weightKg: number | null;
}

export interface SanitisedPenEntrantsSummary {
  eventId: number | null;
  subgroupId: number | null;
  pen: string | null;
  retrievalStatus: 'ready' | 'partial' | 'no_event' | 'unavailable';
  isComplete: boolean;
  truncated: boolean;
  totalKnownEntrants: number;
  expectedEntrantCount: number | null;
  fetchedAtMs: number | null;
  entrants: SanitisedPenEntrant[];
}

export interface SanitisedGroupSummary {
  id: string;
  label: string;
  pen: string;
  gapSec: number;
  intervalSec: number;
  riders: number;
  avgWkg: number | null;
  speedKmh: number;
  isWatchingGroup: boolean;
}

export interface SanitisedGroupsSnapshot {
  timestamp: number;
  stale: boolean;
  groups: SanitisedGroupSummary[];
}

export interface SanitisedRaceHistorySession {
  id: string;
  sessionType: string;
  raceMode: string;
  eventId: number | null;
  eventName: string | null;
  routeName: string | null;
  worldName: string | null;
  startedAtMs: number;
  endedAtMs: number | null;
  status: 'active' | 'completed' | 'interrupted';
  durationSec: number;
  distanceKm: number;
  avgPowerW: number | null;
  maxPowerW: number | null;
  normalizedPowerW: number | null;
  peak5sW: number | null;
  peak1mW: number | null;
  peak5mW: number | null;
  peak20mW: number | null;
  avgWkg: number | null;
  minWPrimePct: number | null;
  ifFactor: number | null;
  tss: number | null;
  segmentCompletions: Array<{
    name: string;
    type: string;
    elapsedMs: number;
    isNewPb: boolean;
    completedAtMs: number;
  }>;
}

export interface SanitisedRaceHistorySummary {
  totalSessionsReturned: number;
  sessions: SanitisedRaceHistorySession[];
}

export interface PenEntrantsProvider {
  getCachedSubgroupEntrants(subgroupId: number): {
    fetchedAt: number;
    entrants: Array<{ id: number; fullName: string; weightKg: number | null }>;
  } | null;
}

const FORBIDDEN_PROXY_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'host',
  'x-pair-token',
  'x-obs-token',
  'x-host-token',
]);

const ALLOWED_CONTENT_TYPE_RE = /^(application\/json|application\/[a-z0-9.+-]+\+json|text\/plain)(;|$)/i;

const CONTEXT_BRAND = Symbol('fs-plugin-context');

export interface PluginExecutionContext {
  readonly [CONTEXT_BRAND]: true;
  readonly pluginId: string;
  readonly role: AuthRole;
  readonly epoch: number;
}

export interface SanitisedPluginTelemetry {
  timestamp: number;
  watching?: {
    id: number;
    fullName: string;
    weightKg: number | null;
    pen: string;
    state: {
      power: number;
      speed: number;
      heartrate: number;
      cadence: number;
      draft: number;
      distanceKm: number;
      elapsedSec: number;
      grade: number;
    };
  };
  nearby?: Array<{
    athleteId: number;
    fullName: string;
    pen: string;
    gapSec: number;
    speedKmh: number;
    powerW: number;
    wkg: number | null;
    heartrate: number | null;
    distanceKm: number;
    isWatching?: boolean;
  }>;
  route?: {
    worldName: string;
    routeName: string;
    totalKm: number;
    riddenKm: number;
    remainingKm: number;
    gradePct: number;
    nextSprint: unknown;
    nextClimb: unknown;
  };
  segments?: {
    activeEfforts: unknown[];
    lastCompletedSegment: unknown;
  };
  event?: SanitisedPluginEventSummary | null;
  groups?: SanitisedGroupSummary[];
}

export interface SanitisedPluginEventSubgroup {
  subgroupId: number;
  pen: string;
  name: string;
  startIso: string | null;
  delayFromEventSec: number | null;
  routeId: number | null;
  distanceKm: number | null;
  laps: number | null;
  entrantCount: number | null;
}

export interface SanitisedPluginEventSummary {
  eventId: number;
  name: string;
  rawEventType: string | null;
  inferredFormat: UniversalEventContext['inferredFormat'];
  formatConfidence: UniversalEventContext['formatConfidence'];
  classificationEvidence: string;
  uncertaintyReason: string | null;
  scheduledStartIso: string | null;
  selectedPen: string | null;
  routeId: number | null;
  routeName: string | null;
  distanceKm: number | null;
  laps: number | null;
  entrantsImportedCount: number;
  subgroups: SanitisedPluginEventSubgroup[];
  dataAvailability: {
    hasSubgroupStartTimes: boolean;
    hasDistance: boolean;
    hasEntrants: boolean;
    hasTeamStructure: false;
  };
}

function sanitizeEventText(raw: string | null | undefined, maxLen = 120): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, maxLen);
}

export function sanitizeEventSummary(
  ev: UniversalEventContext | null | undefined
): SanitisedPluginEventSummary | null {
  if (!ev || typeof ev !== 'object' || !Number.isInteger(ev.eventId) || ev.eventId <= 0) {
    return null;
  }
  return {
    eventId: ev.eventId,
    name: sanitizeEventText(ev.name, 140) || `Event #${ev.eventId}`,
    rawEventType: ev.rawEventType ? sanitizeEventText(ev.rawEventType, 48) : null,
    inferredFormat: ev.inferredFormat,
    formatConfidence: ev.formatConfidence,
    classificationEvidence: sanitizeEventText(ev.classificationEvidence, 160),
    uncertaintyReason: ev.uncertaintyReason ? sanitizeEventText(ev.uncertaintyReason, 160) : null,
    scheduledStartIso: ev.scheduledStartIso ?? null,
    selectedPen: ev.selectedPen ? sanitizeEventText(ev.selectedPen, 16) : null,
    routeId: typeof ev.routeId === 'number' && ev.routeId > 0 ? ev.routeId : null,
    routeName: ev.routeName ? sanitizeEventText(ev.routeName, 120) : null,
    distanceKm: typeof ev.distanceKm === 'number' && Number.isFinite(ev.distanceKm) ? ev.distanceKm : null,
    laps: typeof ev.laps === 'number' && Number.isFinite(ev.laps) ? ev.laps : null,
    entrantsImportedCount: Math.max(0, Math.floor(ev.entrantsImportedCount || 0)),
    subgroups: (ev.subgroups ?? []).map((sg) => ({
      subgroupId: sg.subgroupId,
      pen: sanitizeEventText(sg.pen, 12),
      name: sanitizeEventText(sg.name, 120),
      startIso: sg.startIso ?? null,
      delayFromEventSec: sg.delayFromEventSec ?? null,
      routeId: sg.routeId ?? null,
      distanceKm: sg.distanceKm ?? null,
      laps: sg.laps ?? null,
      entrantCount: sg.entrantCount ?? null,
    })),
    dataAvailability: {
      hasSubgroupStartTimes: Boolean(ev.dataAvailability?.hasSubgroupStartTimes),
      hasDistance: Boolean(ev.dataAvailability?.hasDistance),
      hasEntrants: Boolean(ev.dataAvailability?.hasEntrants),
      hasTeamStructure: false,
    },
  };
}

export interface PluginAlertInput {
  title: string;
  detail: string;
  severity: 'info' | 'warn' | 'danger';
  priority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  category?: string;
  riderName?: string;
  confidence?: number;
  ttlMs?: number;
  dedupKey?: string;
}

export interface PluginAlertRecord extends PluginAlertInput {
  id: string;
  pluginId: string;
  ts: number;
  expiresAt: number;
}

export interface ProxyFetchOptions {
  method?: 'GET' | 'HEAD';
  headers?: Record<string, string>;
}

export interface ProxyFetchResponse {
  status: number;
  contentType: string;
  bodyText: string;
  bytes: number;
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export interface PinnedHttpsRequestParams {
  pinnedIp: string;
  family: number;
  originalHostname: string;
  hostHeader: string;
  port: number;
  path: string;
  method: 'GET' | 'HEAD';
  headers: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
  /** Optional CA override for local TLS integration tests; defaults to system CAs. */
  ca?: string | Buffer;
}

export type PinnedHttpsRequestFn = (params: PinnedHttpsRequestParams) => Promise<ProxyFetchResponse>;

export interface CapabilityBrokerDeps {
  lookupFn?: DnsLookupFn;
  pinnedRequestFn?: PinnedHttpsRequestFn;
  nowFn?: () => number;
  audioService?: AudioCoexistenceService;
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 192 && b === 0 && parts[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && parts[2] === 2) return true; // TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && parts[2] === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && parts[2] === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast + reserved
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const v4Check = net.isIPv4(ip);
  if (v4Check) {
    return isPrivateOrReservedIpv4(ip);
  }
  if (!net.isIPv6(ip)) {
    return true;
  }
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // fc00::/7 ULA
  if (/^fe[89ab]/.test(ip)) return true; // fe80::/10 link-local
  if (ip.startsWith('ff')) return true; // ff00::/8 multicast

  // IPv4-mapped IPv6 (::ffff:a.b.c.d or ::ffff:xxxx:yyyy)
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice('::ffff:'.length);
    if (net.isIPv4(tail)) {
      return isPrivateOrReservedIpv4(tail);
    }
    const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIpv4(ipv4);
    }
    return true;
  }
  return false;
}

function sanitizeAlertText(raw: string, maxLen: number): string {
  return raw
    .replace(/[<>]/g, '')
    .replace(/[\x00-\x1f]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export class HostCapabilityBroker {
  private readonly lookupFn: DnsLookupFn;
  private readonly pinnedRequestFn: PinnedHttpsRequestFn;
  private readonly nowFn: () => number;
  private readonly lastSquadActionAt = new Map<string, number>();
  private readonly lastAudioActionAt = new Map<string, number>();
  private readonly intelligenceOrchestrators = new Map<string, UniversalRaceIntelligenceOrchestrator>();
  private netSync: NetSyncProvider | null = null;
  private raceIntelStore: RaceIntelStore | null = null;
  private penEntrantsProvider: PenEntrantsProvider | null = null;
  private audioService: AudioCoexistenceService;

  public setNetSyncProvider(netSync: NetSyncProvider | null): void {
    this.netSync = netSync;
  }

  public setRaceIntelStore(store: RaceIntelStore | null): void {
    this.raceIntelStore = store;
  }

  public setPenEntrantsProvider(provider: PenEntrantsProvider | null): void {
    this.penEntrantsProvider = provider;
  }

  public cleanupPluginSquad(pluginId: string): void {
    this.netSync?.disconnectIfOwnedByPlugin(pluginId);
  }

  public setAudioService(service: AudioCoexistenceService): void {
    this.audioService = service;
  }

  public getAudioService(): AudioCoexistenceService {
    return this.audioService;
  }

  public async cleanupPluginAudio(pluginId: string): Promise<void> {
    await this.audioService.cleanupPlugin(pluginId);
  }

  public async shutdownAudio(): Promise<void> {
    await this.audioService.shutdown();
  }
  private readonly lastAlertAt = new Map<string, number>();
  private readonly emittedAlerts: PluginAlertRecord[] = [];
  private readonly revocationListeners = new Set<(pluginId: string, permission?: string) => void>();
  private readonly activationEpochs = new Map<string, number>();

  constructor(
    private readonly pluginManager: PluginManager,
    private readonly pluginStore: PluginStore,
    private readonly engine: ChaseEngine,
    deps: CapabilityBrokerDeps = {}
  ) {
    this.lookupFn =
      deps.lookupFn ?? ((hostname) => dns.lookup(hostname, { all: true }));
    this.pinnedRequestFn = deps.pinnedRequestFn ?? executePinnedHttpsRequest;
    this.nowFn = deps.nowFn ?? (() => Date.now());
    this.audioService = deps.audioService ?? new AudioCoexistenceService();
  }

  /**
   * Issues an unforgeable server-side execution context for an enabled plugin.
   * Never exposed over HTTP/WS and never accepts client-supplied plugin identity tokens.
   */
  public getActivationEpoch(pluginId: string): number {
    return this.activationEpochs.get(pluginId) ?? 0;
  }

  public createContext(pluginId: string, role: AuthRole = 'host'): PluginExecutionContext {
    if (role !== 'host' && role !== 'pair' && role !== 'obs') {
      throw new Error(`Invalid auth role: ${String(role)}`);
    }
    const status = this.pluginManager.getStatus(pluginId);
    if (!status || !status.enabled || status.status !== 'enabled') {
      throw new Error(`Plugin "${pluginId}" is not active`);
    }
    return Object.freeze({
      [CONTEXT_BRAND]: true as const,
      pluginId,
      role,
      epoch: this.activationEpochs.get(pluginId) ?? 0,
    });
  }

  public onPermissionRevoked(cb: (pluginId: string, permission?: string) => void): () => void {
    this.revocationListeners.add(cb);
    return () => this.revocationListeners.delete(cb);
  }

  public notifyPermissionRevoked(pluginId: string, permission?: string): void {
    // When no specific permission is named (disable/uninstall/rollback), bump epoch to invalidate stale contexts
    if (!permission) {
      this.activationEpochs.set(pluginId, (this.activationEpochs.get(pluginId) ?? 0) + 1);
      this.cleanupPluginSquad(pluginId);
      void this.audioService.cleanupPlugin(pluginId);
      this.intelligenceOrchestrators.delete(pluginId);
    } else if (permission === 'squad:sync') {
      this.cleanupPluginSquad(pluginId);
    } else if (permission === 'audio:control') {
      void this.audioService.cleanupPlugin(pluginId);
    }
    for (const cb of this.revocationListeners) {
      try {
        cb(pluginId, permission);
      } catch {
        // ignore listener errors
      }
    }
  }

  private assertValidContext(ctx: PluginExecutionContext): void {
    if (!ctx || ctx[CONTEXT_BRAND] !== true || typeof ctx.pluginId !== 'string') {
      throw new Error('Invalid or forged plugin execution context');
    }
    const currentEpoch = this.activationEpochs.get(ctx.pluginId) ?? 0;
    if (ctx.epoch !== currentEpoch) {
      throw new Error(`Stale plugin execution context for "${ctx.pluginId}"`);
    }
    const rec = this.pluginStore.getPlugin(ctx.pluginId);
    if (!rec || !rec.enabled || rec.status !== 'enabled') {
      throw new Error(`Plugin "${ctx.pluginId}" is disabled or inactive`);
    }
  }

  public assertPermission(ctx: PluginExecutionContext, permission: PluginPermission): void {
    this.assertValidContext(ctx);
    if (!VALID_PLUGIN_PERMISSIONS.includes(permission)) {
      throw new Error(`Unknown plugin permission: ${String(permission)}`);
    }
    if (!this.pluginStore.hasPermission(ctx.pluginId, permission)) {
      throw new Error(`Permission denied for ${ctx.pluginId}: missing "${permission}"`);
    }
  }

  public getTelemetrySnapshot(ctx: PluginExecutionContext): SanitisedPluginTelemetry {
    this.assertValidContext(ctx);
    const hasWatching = this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:watching');
    const hasNearby = this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:nearby');
    const hasRoute = this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:route');
    const hasSegments = this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:segments');
    const hasEvent = this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:event');
    const hasGroups = this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:groups');

    if (!hasWatching && !hasNearby && !hasRoute && !hasSegments && !hasEvent && !hasGroups) {
      throw new Error(`Permission denied for ${ctx.pluginId}: no telemetry:* permission granted`);
    }

    const raw = this.engine.getTelemetry();
    const tel = ctx.role === 'obs' ? redactTelemetryForObs(raw) : raw;
    const out: SanitisedPluginTelemetry = { timestamp: tel.timestamp };

    if (hasWatching) {
      out.watching = {
        id: tel.watching.id,
        fullName: tel.watching.fullName,
        weightKg: tel.watching.weightKg,
        pen: tel.watching.pen,
        state: { ...tel.watching.state },
      };
    }

    if (hasNearby) {
      out.nearby = (tel.nearby ?? []).map((r) => ({
        athleteId: r.athleteId,
        fullName: r.fullName,
        pen: r.pen,
        gapSec: r.gapSec,
        speedKmh: r.speedKmh,
        powerW: r.powerW,
        wkg: r.wkg,
        heartrate: r.heartrate,
        distanceKm: r.distanceKm,
        isWatching: r.isWatching,
      }));
    }

    if (hasRoute) {
      out.route = {
        worldName: tel.route.worldName,
        routeName: tel.route.routeName,
        totalKm: tel.route.totalKm,
        riddenKm: tel.route.riddenKm,
        remainingKm: tel.route.remainingKm,
        gradePct: tel.route.gradePct,
        nextSprint: tel.route.nextSprint,
        nextClimb: tel.route.nextClimb,
      };
    }

    if (hasSegments) {
      out.segments = {
        activeEfforts: tel.route.activeEfforts ?? [],
        lastCompletedSegment: tel.route.lastCompletedSegment ?? null,
      };
    }

    if (hasEvent) {
      out.event = sanitizeEventSummary(tel.activeEvent);
    }

    if (hasGroups) {
      out.groups = (tel.groups ?? []).map((g) => ({
        id: sanitizeEventText(g.id, 48),
        label: sanitizeEventText(g.label, 48) || 'Group',
        pen: sanitizeEventText(g.pen, 12),
        gapSec: Number.isFinite(Number(g.gapSec)) ? Math.round(Number(g.gapSec)) : 0,
        intervalSec: Number.isFinite(Number(g.intervalSec)) ? Math.round(Number(g.intervalSec)) : 0,
        riders: Math.max(0, Math.floor(Number(g.size) || 0)),
        avgWkg: typeof g.wkg === 'number' && Number.isFinite(g.wkg) ? Number(g.wkg.toFixed(2)) : null,
        speedKmh: Number.isFinite(Number(g.speedKmh)) ? Number(Number(g.speedKmh).toFixed(1)) : 0,
        isWatchingGroup: Boolean(g.watching),
      }));
    }

    return out;
  }

  public getGroupsSnapshot(ctx: PluginExecutionContext): SanitisedGroupsSnapshot {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'telemetry:groups');
    const raw = this.engine.getTelemetry();
    const tel = ctx.role === 'obs' ? redactTelemetryForObs(raw) : raw;
    const now = this.nowFn();
    const stale = !tel.live || !Number.isFinite(tel.timestamp) || now - tel.timestamp > 5000;
    return {
      timestamp: tel.timestamp,
      stale,
      groups: (tel.groups ?? []).map((g) => ({
        id: sanitizeEventText(g.id, 48),
        label: sanitizeEventText(g.label, 48) || 'Group',
        pen: sanitizeEventText(g.pen, 12),
        gapSec: Number.isFinite(Number(g.gapSec)) ? Math.round(Number(g.gapSec)) : 0,
        intervalSec: Number.isFinite(Number(g.intervalSec)) ? Math.round(Number(g.intervalSec)) : 0,
        riders: Math.max(0, Math.floor(Number(g.size) || 0)),
        avgWkg: typeof g.wkg === 'number' && Number.isFinite(g.wkg) ? Number(g.wkg.toFixed(2)) : null,
        speedKmh: Number.isFinite(Number(g.speedKmh)) ? Number(Number(g.speedKmh).toFixed(1)) : 0,
        isWatchingGroup: Boolean(g.watching),
      })),
    };
  }

  public getPenEntrantsSummary(
    ctx: PluginExecutionContext,
    opts?: { subgroupId?: number }
  ): SanitisedPenEntrantsSummary {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'telemetry:pen_entrants');
    const tel = this.engine.getTelemetry();
    const ev = tel.activeEvent ?? null;
    if (!ev || !Number.isInteger(ev.eventId) || ev.eventId <= 0) {
      return {
        eventId: null,
        subgroupId: null,
        pen: null,
        retrievalStatus: 'no_event',
        isComplete: false,
        truncated: false,
        totalKnownEntrants: 0,
        expectedEntrantCount: null,
        fetchedAtMs: null,
        entrants: [],
      };
    }

    const subgroups = Array.isArray(ev.subgroups) ? ev.subgroups : [];
    const targetSubgroup =
      (opts?.subgroupId
        ? subgroups.find((sg) => sg.subgroupId === opts.subgroupId)
        : undefined) ??
      (ev.selectedPen
        ? subgroups.find((sg) => sg.pen.toUpperCase() === ev.selectedPen?.toUpperCase())
        : undefined) ??
      subgroups[0] ??
      null;

    const targetSubgroupId = opts?.subgroupId ?? targetSubgroup?.subgroupId ?? null;
    const targetPen = targetSubgroup?.pen ?? ev.selectedPen ?? null;
    const expectedEntrantCount =
      typeof targetSubgroup?.entrantCount === 'number' && Number.isFinite(targetSubgroup.entrantCount)
        ? Math.max(0, Math.floor(targetSubgroup.entrantCount))
        : null;

    const cached =
      targetSubgroupId && this.penEntrantsProvider
        ? this.penEntrantsProvider.getCachedSubgroupEntrants(targetSubgroupId)
        : null;

    if (cached) {
      const entrants: SanitisedPenEntrant[] = cached.entrants
        .filter((e) => Number.isInteger(e.id) && e.id > 0)
        .slice(0, 500)
        .map((e) => ({
          athleteId: e.id,
          fullName: sanitizeAlertText(e.fullName, 60) || `Rider #${e.id}`,
          eventId: ev.eventId,
          subgroupId: targetSubgroupId,
          pen: targetPen ? sanitizeEventText(targetPen, 12) : null,
          weightKg:
            typeof e.weightKg === 'number' && Number.isFinite(e.weightKg) && e.weightKg > 0
              ? Number(e.weightKg.toFixed(1))
              : null,
        }));
      const truncated =
        entrants.length >= 500 ||
        (expectedEntrantCount !== null && entrants.length < expectedEntrantCount);
      return {
        eventId: ev.eventId,
        subgroupId: targetSubgroupId,
        pen: targetPen ? sanitizeEventText(targetPen, 12) : null,
        retrievalStatus: truncated ? 'partial' : 'ready',
        isComplete: !truncated,
        truncated,
        totalKnownEntrants: entrants.length,
        expectedEntrantCount,
        fetchedAtMs: cached.fetchedAt,
        entrants,
      };
    }

    const rosterFallback = (tel.roster ?? []).filter((r) => {
      if (!Number.isInteger(r.id) || r.id <= 0) return false;
      if (targetPen) return r.pen.toUpperCase() === targetPen.toUpperCase();
      return true;
    });
    if (rosterFallback.length > 0) {
      const entrants: SanitisedPenEntrant[] = rosterFallback.slice(0, 500).map((r) => ({
        athleteId: r.id,
        fullName: sanitizeAlertText(r.name, 60) || `Rider #${r.id}`,
        eventId: ev.eventId,
        subgroupId: targetSubgroupId,
        pen: r.pen ? sanitizeEventText(r.pen, 12) : null,
        weightKg:
          typeof r.weightKg === 'number' && Number.isFinite(r.weightKg) && r.weightKg > 0
            ? Number(r.weightKg.toFixed(1))
            : null,
      }));
      const truncated =
        entrants.length >= 500 ||
        (expectedEntrantCount !== null && entrants.length < expectedEntrantCount);
      return {
        eventId: ev.eventId,
        subgroupId: targetSubgroupId,
        pen: targetPen ? sanitizeEventText(targetPen, 12) : null,
        retrievalStatus: truncated ? 'partial' : 'ready',
        isComplete: !truncated,
        truncated,
        totalKnownEntrants: entrants.length,
        expectedEntrantCount,
        fetchedAtMs: null,
        entrants,
      };
    }

    return {
      eventId: ev.eventId,
      subgroupId: targetSubgroupId,
      pen: targetPen ? sanitizeEventText(targetPen, 12) : null,
      retrievalStatus: 'unavailable',
      isComplete: false,
      truncated: false,
      totalKnownEntrants: 0,
      expectedEntrantCount,
      fetchedAtMs: null,
      entrants: [],
    };
  }

  public getRaceHistorySummary(
    ctx: PluginExecutionContext,
    opts?: { limit?: number }
  ): SanitisedRaceHistorySummary {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'telemetry:race_history');
    if (!this.raceIntelStore) {
      return { totalSessionsReturned: 0, sessions: [] };
    }
    const rawLimit = typeof opts?.limit === 'number' && Number.isFinite(opts.limit) ? opts.limit : 20;
    const limit = Math.max(1, Math.min(50, Math.floor(rawLimit)));
    const rows = this.raceIntelStore.listSessions(limit);
    const sessions: SanitisedRaceHistorySession[] = rows.map((r) => {
      const summaryObj = r.summary && typeof r.summary === 'object' ? r.summary : {};
      const rawIf = Number((summaryObj as Record<string, unknown>).intensityFactor ?? (summaryObj as Record<string, unknown>).ifFactor);
      const rawTss = Number((summaryObj as Record<string, unknown>).tss);
      return {
        id: sanitizeEventText(r.id, 64),
        sessionType: sanitizeEventText(r.sessionType, 32),
        raceMode: sanitizeEventText(r.raceMode, 32),
        eventId: typeof r.eventId === 'number' && Number.isInteger(r.eventId) ? r.eventId : null,
        eventName: r.eventName ? sanitizeEventText(r.eventName, 140) : null,
        routeName: r.routeName ? sanitizeEventText(r.routeName, 120) : null,
        worldName: r.worldName ? sanitizeEventText(r.worldName, 64) : null,
        startedAtMs: r.startedAtMs,
        endedAtMs: r.endedAtMs ?? null,
        status: r.status,
        durationSec: Math.max(0, Math.round(r.durationSec || 0)),
        distanceKm: Number.isFinite(Number(r.distanceKm)) ? Number(Number(r.distanceKm).toFixed(2)) : 0,
        avgPowerW: typeof r.avgPowerW === 'number' && Number.isFinite(r.avgPowerW) ? Math.round(r.avgPowerW) : null,
        maxPowerW: typeof r.maxPowerW === 'number' && Number.isFinite(r.maxPowerW) ? Math.round(r.maxPowerW) : null,
        normalizedPowerW:
          typeof r.normalizedPowerW === 'number' && Number.isFinite(r.normalizedPowerW)
            ? Math.round(r.normalizedPowerW)
            : null,
        peak5sW: typeof r.peak5sW === 'number' && Number.isFinite(r.peak5sW) ? Math.round(r.peak5sW) : null,
        peak1mW: typeof r.peak1mW === 'number' && Number.isFinite(r.peak1mW) ? Math.round(r.peak1mW) : null,
        peak5mW: typeof r.peak5mW === 'number' && Number.isFinite(r.peak5mW) ? Math.round(r.peak5mW) : null,
        peak20mW: typeof r.peak20mW === 'number' && Number.isFinite(r.peak20mW) ? Math.round(r.peak20mW) : null,
        avgWkg: typeof r.avgWkg === 'number' && Number.isFinite(r.avgWkg) ? Number(r.avgWkg.toFixed(2)) : null,
        minWPrimePct:
          typeof r.minWPrimePct === 'number' && Number.isFinite(r.minWPrimePct) ? Math.round(r.minWPrimePct) : null,
        ifFactor: Number.isFinite(rawIf) && rawIf > 0 ? Number(rawIf.toFixed(2)) : null,
        tss: Number.isFinite(rawTss) && rawTss >= 0 ? Math.round(rawTss) : null,
        segmentCompletions: Array.isArray(r.segmentCompletions)
          ? r.segmentCompletions.slice(0, 25).map((sc) => ({
              name: sanitizeEventText(sc.name, 80),
              type: sanitizeEventText(sc.type, 24),
              elapsedMs: Math.max(0, Math.round(sc.elapsedMs || 0)),
              isNewPb: Boolean(sc.isNewPb),
              completedAtMs: sc.completedAtMs,
            }))
          : [],
      };
    });
    return {
      totalSessionsReturned: sessions.length,
      sessions,
    };
  }

  public getEventSummary(ctx: PluginExecutionContext): SanitisedPluginEventSummary | null {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'telemetry:event');
    const tel = this.engine.getTelemetry();
    return sanitizeEventSummary(tel.activeEvent);
  }

  public subscribeEventSummary(
    ctx: PluginExecutionContext,
    onChange: (summary: SanitisedPluginEventSummary | null) => void,
    intervalMs = 1000
  ): () => void {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'telemetry:event');
    let active = true;
    let lastJson = '';

    const emitIfChanged = () => {
      if (!active) return;
      try {
        const summary = this.getEventSummary(ctx);
        const json = JSON.stringify(summary);
        if (json !== lastJson) {
          lastJson = json;
          onChange(summary);
        }
      } catch {
        // Permission revoked, plugin disabled/uninstalled, or context expired -> stop subscription
        active = false;
        clearInterval(timer);
      }
    };

    emitIfChanged();
    const timer = setInterval(emitIfChanged, Math.max(250, intervalMs));
    timer.unref?.();

    return () => {
      active = false;
      clearInterval(timer);
    };
  }

  private assertSquadRateLimit(pluginId: string): void {
    const now = this.nowFn();
    const prev = this.lastSquadActionAt.get(pluginId) ?? 0;
    if (now - prev < SQUAD_ACTION_RATE_LIMIT_MS) {
      throw new Error(`Squad action rate limit exceeded for ${pluginId}`);
    }
    this.lastSquadActionAt.set(pluginId, now);
  }

  public getSquadSnapshot(ctx: PluginExecutionContext): SanitisedSquadSnapshot {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'squad:sync');
    const tel = this.engine.getTelemetry();
    const ns = this.netSync ? this.netSync.getStatus() : tel.netSync;
    const ownerInfo = this.netSync?.getConnectionOwner();
    const members: SanitisedSquadMember[] = (tel.squad?.members ?? []).map((m) => ({
      id: sanitizeEventText(m.id, 64),
      name: sanitizeEventText(m.name, 40) || 'Rider',
      role: m.role === 'target' || m.role === 'chaser' || m.role === 'observer' ? m.role : 'squad',
      powerW: Math.max(0, Math.round(Number(m.powerW) || 0)),
      wkg: Number.isFinite(Number(m.wkg)) ? Number(m.wkg) : 0,
      wPrimePct: Number.isFinite(Number(m.wPrimePct)) ? Math.round(m.wPrimePct) : 100,
      speedKmh: typeof m.speedKmh === 'number' && Number.isFinite(m.speedKmh) ? m.speedKmh : null,
      distanceKm: typeof m.distanceKm === 'number' && Number.isFinite(m.distanceKm) ? m.distanceKm : null,
      powerUp: m.powerUp ? sanitizeEventText(m.powerUp, 24) || null : null,
      gapSec: Number.isFinite(Number(m.gapSec)) ? Math.round(m.gapSec) : 0,
      callout: m.callout ? sanitizeEventText(m.callout, 60) || null : null,
    }));

    return {
      connected: Boolean(ns?.connected),
      connecting: Boolean(ns?.connecting),
      roomCode: ns?.roomCode ?? tel.squad?.roomCode ?? null,
      role: ns?.role ?? 'squad',
      peerCount: ns?.peerCount ?? members.length,
      targetConnected: Boolean(ns?.targetConnected),
      chaserConnected: Boolean(ns?.chaserConnected),
      chaseSyncActive: Boolean(ns?.chaseSyncActive),
      latencyMs: ns?.latencyMs ?? null,
      lastError: ns?.lastError ? sanitizeEventText(ns.lastError, 120) : null,
      ownedByPlugin: Boolean(ownerInfo?.owner === 'plugin' && ownerInfo?.pluginId === ctx.pluginId),
      members,
    };
  }

  public generateSquadRoomCode(ctx: PluginExecutionContext): string {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'squad:sync');
    return generateSecureRoomCode();
  }

  public joinSquadRoom(
    ctx: PluginExecutionContext,
    input: { roomCode: string; role?: NetSyncRole }
  ): SanitisedSquadSnapshot {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'squad:sync');
    if (ctx.role !== 'host') {
      throw new Error('Only host desktop may join a Direct Connect room');
    }
    this.assertSquadRateLimit(ctx.pluginId);
    if (!this.netSync) {
      throw new Error('Direct Connect provider is unavailable');
    }
    const cleanRoom =
      typeof input?.roomCode === 'string'
        ? input.roomCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24)
        : '';
    if (!cleanRoom) {
      throw new Error('A valid roomCode is required');
    }
    const validRole: NetSyncRole =
      input?.role === 'target' || input?.role === 'chaser' || input?.role === 'observer'
        ? input.role
        : 'squad';
    this.netSync.connect({
      roomCode: cleanRoom,
      role: validRole,
      owner: 'plugin',
      pluginId: ctx.pluginId,
    });
    return this.getSquadSnapshot(ctx);
  }

  public leaveSquadRoom(ctx: PluginExecutionContext): SanitisedSquadSnapshot {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'squad:sync');
    if (ctx.role !== 'host') {
      throw new Error('Only host desktop may leave a Direct Connect room');
    }
    this.assertSquadRateLimit(ctx.pluginId);
    if (this.netSync) {
      this.netSync.disconnectIfOwnedByPlugin(ctx.pluginId);
    }
    return this.getSquadSnapshot(ctx);
  }

  public publishSquadCallout(
    ctx: PluginExecutionContext,
    callout: string
  ): { accepted: boolean } {
    this.assertValidContext(ctx);
    this.assertPermission(ctx, 'squad:sync');
    if (ctx.role !== 'host') {
      throw new Error('Only host desktop may publish squad callouts');
    }
    this.assertSquadRateLimit(ctx.pluginId);
    if (!this.netSync || !this.netSync.getStatus().connected) {
      throw new Error('Not connected to a Direct Connect room');
    }
    const clean = sanitizeEventText(callout, 60);
    if (!clean) {
      throw new Error('Callout text is required');
    }
    this.engine.setLocalSquadStatus({ callout: clean });
    this.netSync.publishNow();
    return { accepted: true };
  }

  public getStorageItem<T = unknown>(ctx: PluginExecutionContext, key: string): T | null {
    this.assertPermission(ctx, 'storage:plugin');
    return this.pluginStore.getKv<T>(ctx.pluginId, key);
  }

  public setStorageItem(ctx: PluginExecutionContext, key: string, value: unknown) {
    this.assertPermission(ctx, 'storage:plugin');
    if (ctx.role !== 'host') {
      throw new Error('Remote pair and OBS clients cannot write plugin storage');
    }
    return this.pluginStore.setKv(ctx.pluginId, key, value);
  }

  public deleteStorageItem(ctx: PluginExecutionContext, key: string): boolean {
    this.assertPermission(ctx, 'storage:plugin');
    if (ctx.role !== 'host') {
      throw new Error('Remote pair and OBS clients cannot modify plugin storage');
    }
    return this.pluginStore.deleteKv(ctx.pluginId, key);
  }

  public emitAlert(ctx: PluginExecutionContext, input: PluginAlertInput): PluginAlertRecord {
    this.assertPermission(ctx, 'alerts:emit');
    if (ctx.role === 'obs') {
      throw new Error('OBS clients cannot emit plugin alerts');
    }
    if (!input || typeof input !== 'object') {
      throw new Error('Alert payload is required');
    }
    if (input.severity !== 'info' && input.severity !== 'warn' && input.severity !== 'danger') {
      throw new Error(`Invalid alert severity: ${String(input.severity)}`);
    }

    const title = sanitizeAlertText(String(input.title || ''), 80);
    const detail = sanitizeAlertText(String(input.detail || ''), 240);
    if (!title || !detail) {
      throw new Error('Alert title and detail are required');
    }

    const now = this.nowFn();
    const prev = this.lastAlertAt.get(ctx.pluginId) ?? 0;
    if (now - prev < ALERT_RATE_LIMIT_MS) {
      throw new Error(`Alert rate limit exceeded for ${ctx.pluginId}`);
    }
    this.lastAlertAt.set(ctx.pluginId, now);

    const priority =
      input.priority === 'CRITICAL' ||
      input.priority === 'HIGH' ||
      input.priority === 'MEDIUM' ||
      input.priority === 'LOW'
        ? input.priority
        : input.severity === 'danger'
          ? 'CRITICAL'
          : input.severity === 'warn'
            ? 'HIGH'
            : 'MEDIUM';
    const category =
      typeof input.category === 'string' && input.category.trim()
        ? sanitizeAlertText(input.category, 40)
        : undefined;
    const riderName =
      typeof input.riderName === 'string' && input.riderName.trim()
        ? sanitizeAlertText(input.riderName, 60)
        : undefined;
    const confidence =
      typeof input.confidence === 'number' && Number.isFinite(input.confidence)
        ? Math.max(0, Math.min(1, Number(input.confidence.toFixed(2))))
        : undefined;
    const ttlMs =
      typeof input.ttlMs === 'number' && Number.isFinite(input.ttlMs)
        ? Math.max(2000, Math.min(30000, Math.round(input.ttlMs)))
        : 9000;
    const dedupKey =
      typeof input.dedupKey === 'string' && input.dedupKey.trim()
        ? sanitizeAlertText(input.dedupKey, 96)
        : undefined;

    const rec: PluginAlertRecord = {
      id: `plugin-alert-${ctx.pluginId}-${now}`,
      pluginId: ctx.pluginId,
      title,
      detail,
      severity: input.severity,
      priority,
      ...(category ? { category } : {}),
      ...(riderName ? { riderName } : {}),
      ...(confidence !== undefined ? { confidence } : {}),
      ttlMs,
      expiresAt: now + ttlMs,
      ...(dedupKey ? { dedupKey } : {}),
      ts: now,
    };
    this.emittedAlerts.push(rec);
    if (this.emittedAlerts.length > 100) {
      this.emittedAlerts.shift();
    }
    const eng = this.engine as unknown as {
      pushExternalAlert?: (alert: {
        id: string;
        severity: 'info' | 'warn' | 'danger';
        title: string;
        detail: string;
        ts: number;
        priority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
        category?: string;
        riderName?: string;
        confidence?: number;
        expiresAt?: number;
        sourcePluginId: string;
        dedupKey?: string;
      }) => boolean;
    };
    if (typeof eng?.pushExternalAlert === 'function') {
      eng.pushExternalAlert({
        id: rec.id,
        severity: rec.severity,
        title: rec.title,
        detail: rec.detail,
        ts: rec.ts,
        priority: rec.priority,
        category: rec.category,
        riderName: rec.riderName,
        confidence: rec.confidence,
        expiresAt: rec.expiresAt,
        sourcePluginId: ctx.pluginId,
        dedupKey: rec.dedupKey,
      });
    }
    return rec;
  }

  public getEmittedAlerts(): PluginAlertRecord[] {
    return [...this.emittedAlerts];
  }

  public async proxyFetch(
    ctx: PluginExecutionContext,
    rawUrl: string,
    opts: ProxyFetchOptions = {}
  ): Promise<ProxyFetchResponse> {
    this.assertPermission(ctx, 'network:fetch');
    if (ctx.role === 'obs') {
      throw new Error('OBS clients cannot perform network requests');
    }

    const rec = this.pluginStore.getPlugin(ctx.pluginId);
    if (!rec) throw new Error(`Plugin not found: ${ctx.pluginId}`);
    const manifest = JSON.parse(rec.manifestJson) as PluginManifestV2;
    const allowlist = manifest.networkAllowlist ?? [];
    if (allowlist.length === 0) {
      throw new Error(`Plugin ${ctx.pluginId} has no networkAllowlist configured`);
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(`Invalid URL: ${rawUrl}`);
    }

    if (parsed.protocol !== 'https:') {
      throw new Error('Only HTTPS URLs are permitted');
    }
    if (parsed.username || parsed.password) {
      throw new Error('URLs with embedded credentials are not permitted');
    }

    const allowMatched = allowlist.some((entry) => {
      try {
        const allowUrl = new URL(entry);
        if (allowUrl.origin !== parsed.origin) return false;
        if (allowUrl.pathname === '/' || allowUrl.pathname === '') return true;
        return parsed.pathname.startsWith(allowUrl.pathname);
      } catch {
        return false;
      }
    });
    if (!allowMatched) {
      throw new Error(`URL origin/path is not in plugin networkAllowlist: ${parsed.origin}`);
    }

    const method = opts.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      throw new Error(`HTTP method not permitted: ${method}`);
    }

    // DNS rebinding & private-IP SSRF guard: resolve once, validate all IPs, and pin socket to validated IP
    if (net.isIP(parsed.hostname) && isPrivateOrReservedIp(parsed.hostname)) {
      throw new Error(`Blocked private/reserved IP address: ${parsed.hostname}`);
    }
    const resolved = await this.lookupFn(parsed.hostname);
    if (!resolved || resolved.length === 0) {
      throw new Error(`DNS resolution returned no addresses for ${parsed.hostname}`);
    }
    for (const addr of resolved) {
      if (isPrivateOrReservedIp(addr.address)) {
        throw new Error(`Blocked private/reserved resolved IP (${addr.address}) for ${parsed.hostname}`);
      }
    }
    const pinned = resolved[0];

    const cleanHeaders: Record<string, string> = {};
    if (opts.headers) {
      for (const [k, v] of Object.entries(opts.headers)) {
        const lower = k.toLowerCase();
        if (FORBIDDEN_PROXY_HEADERS.has(lower)) {
          throw new Error(`Forbidden request header: ${k}`);
        }
        cleanHeaders[k] = String(v);
      }
    }

    return this.pinnedRequestFn({
      pinnedIp: pinned.address,
      family: pinned.family === 6 ? 6 : 4,
      originalHostname: parsed.hostname,
      hostHeader: parsed.host,
      port: parsed.port ? Number(parsed.port) : 443,
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers: cleanHeaders,
      timeoutMs: PROXY_TIMEOUT_MS,
      maxBytes: MAX_PROXY_RESPONSE_BYTES,
    });
  }

  private assertAudioRateLimit(pluginId: string): void {
    const now = this.nowFn();
    const last = this.lastAudioActionAt.get(pluginId) ?? 0;
    if (now - last < AUDIO_RATE_LIMIT_MS) {
      throw new Error(`Audio action rate limit exceeded for "${pluginId}" (max 1 per ${AUDIO_RATE_LIMIT_MS} ms)`);
    }
    this.lastAudioActionAt.set(pluginId, now);
  }

  public async getAudioCapabilities(ctx: PluginExecutionContext): Promise<AudioCapabilities> {
    this.assertPermission(ctx, 'audio:control');
    return this.audioService.getCapabilities();
  }

  public async duckAudio(
    ctx: PluginExecutionContext,
    input: AudioDuckInput
  ): Promise<AudioDuckResult> {
    this.assertPermission(ctx, 'audio:control');
    this.assertAudioRateLimit(ctx.pluginId);
    return this.audioService.duck(ctx.pluginId, input);
  }

  public async restoreAudio(
    ctx: PluginExecutionContext,
    input?: AudioRestoreInput
  ): Promise<AudioRestoreResult> {
    this.assertPermission(ctx, 'audio:control');
    return this.audioService.restore(ctx.pluginId, input);
  }

  public async mediaPlayPause(
    ctx: PluginExecutionContext,
    input: AudioMediaPlayPauseInput
  ): Promise<AudioMediaControlResult> {
    this.assertPermission(ctx, 'audio:control');
    this.assertAudioRateLimit(ctx.pluginId);
    return this.audioService.mediaPlayPause(input);
  }

  private getOrCreateOrchestrator(pluginId: string): UniversalRaceIntelligenceOrchestrator {
    let orch = this.intelligenceOrchestrators.get(pluginId);
    if (!orch) {
      orch = new UniversalRaceIntelligenceOrchestrator();
      this.intelligenceOrchestrators.set(pluginId, orch);
    }
    return orch;
  }

  public getRaceIntelligenceSnapshot(
    ctx: PluginExecutionContext,
    opts?: { followedRiderId?: number | null; watchlistIds?: number[] }
  ): UniversalRaceIntelligenceOutput {
    this.assertValidContext(ctx);
    const hasAnyTelemetry =
      this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:watching') ||
      this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:nearby') ||
      this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:event') ||
      this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:groups') ||
      this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:pen_entrants');
    if (!hasAnyTelemetry) {
      throw new Error(`Permission denied for ${ctx.pluginId}: no telemetry:* permission granted`);
    }

    const tel = this.getTelemetrySnapshot(ctx);
    const hasGroups = this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:groups');
    const hasPenEntrants = this.pluginStore.hasPermission(ctx.pluginId, 'telemetry:pen_entrants');
    const groups = hasGroups ? this.getGroupsSnapshot(ctx).groups : [];
    const penEntrants = hasPenEntrants ? this.getPenEntrantsSummary(ctx) : null;
    const evSummary = tel.event ?? null;
    const watching = tel.watching
      ? {
          id: tel.watching.id,
          fullName: tel.watching.fullName,
          weightKg: tel.watching.weightKg,
          pen: tel.watching.pen,
          powerW: tel.watching.state.power,
          wkg:
            tel.watching.weightKg && tel.watching.weightKg > 0
              ? Number((tel.watching.state.power / tel.watching.weightKg).toFixed(2))
              : null,
          speedKmh: tel.watching.state.speed,
          heartrate: tel.watching.state.heartrate,
          distanceKm: tel.watching.state.distanceKm,
        }
      : null;

    const mappedPenEntrants = penEntrants
      ? {
          ...penEntrants,
          entrants: penEntrants.entrants.map((e) => ({
            ...e,
            eventId: e.eventId ?? evSummary?.eventId ?? 0,
          })),
        }
      : null;

    const mappedNearby = (tel.nearby ?? []).map((r) => ({
      ...r,
      heartrate: r.heartrate ?? 0,
      isWatching: Boolean(r.isWatching),
    }));

    const orch = this.getOrCreateOrchestrator(ctx.pluginId);
    return orch.update({
      nowMs: this.nowFn(),
      telemetryTimestampMs: Number.isFinite(tel.timestamp) ? tel.timestamp : null,
      event: evSummary
        ? {
            eventId: evSummary.eventId,
            name: evSummary.name,
            rawEventType: evSummary.rawEventType ?? '',
            inferredFormat: (evSummary.inferredFormat === 'group_ride'
              ? 'group_social'
              : evSummary.inferredFormat) as UniversalRaceIntelligenceOutput['raceFormat'],
            formatConfidence: evSummary.formatConfidence,
            selectedPen: evSummary.selectedPen,
            routeName: evSummary.routeName,
            totalKm: evSummary.distanceKm,
            remainingKm: tel.route?.remainingKm ?? null,
          }
        : null,
      penEntrants: mappedPenEntrants,
      nearby: mappedNearby,
      groups,
      watching,
      followedRiderId: opts?.followedRiderId ?? null,
      watchlistIds: opts?.watchlistIds ?? [],
    });
  }

  public setRaceIntelligenceLadder(
    ctx: PluginExecutionContext,
    payload: {
      format?: 'json' | 'csv' | 'clear';
      raw?: string;
      standings?: LadderStandingsInput | null;
      meta?: {
        competitionName: string;
        division: string;
        season: string;
        round: number;
        source?: 'IMPORTED' | 'USER_PROVIDED';
        promotionCutoffRank?: number | null;
        relegationCutoffRank?: number | null;
      };
    }
  ): { ok: boolean; error?: string } {
    this.assertValidContext(ctx);
    const orch = this.getOrCreateOrchestrator(ctx.pluginId);
    if (payload.format === 'clear' || payload.standings === null) {
      orch.setLadderStandings(null);
      return { ok: true };
    }
    if (payload.format === 'json' && typeof payload.raw === 'string') {
      const parsed = parseLadderStandingsJson(payload.raw);
      if (!parsed.ok || !parsed.data) return { ok: false, error: parsed.error || 'Invalid ladder JSON' };
      orch.setLadderStandings(parsed.data);
      return { ok: true };
    }
    if (payload.format === 'csv' && typeof payload.raw === 'string' && payload.meta) {
      const parsed = parseLadderStandingsCsv(payload.raw, payload.meta);
      if (!parsed.ok || !parsed.data) return { ok: false, error: parsed.error || 'Invalid ladder CSV' };
      orch.setLadderStandings(parsed.data);
      return { ok: true };
    }
    if (payload.standings && typeof payload.standings === 'object') {
      orch.setLadderStandings(payload.standings);
      return { ok: true };
    }
    return { ok: false, error: 'Unsupported ladder payload' };
  }
}

export function executePinnedHttpsRequest(
  params: PinnedHttpsRequestParams
): Promise<ProxyFetchResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = https.request(
      {
        host: params.pinnedIp,
        port: params.port,
        path: params.path,
        method: params.method,
        servername: params.originalHostname,
        ...(params.ca ? { ca: params.ca } : {}),
        checkServerIdentity: (_host, cert) => tls.checkServerIdentity(params.originalHostname, cert),
        lookup: (_hostname, _opts, cb) => cb(null, params.pinnedIp, params.family),
        headers: {
          ...params.headers,
          Host: params.hostHeader,
        },
        timeout: params.timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.destroy();
          fail(new Error(`HTTP redirects are rejected for security (status ${status})`));
          return;
        }

        const rawCt = res.headers['content-type'];
        const contentType = Array.isArray(rawCt) ? rawCt[0] || '' : rawCt || '';
        if (params.method !== 'HEAD' && !ALLOWED_CONTENT_TYPE_RE.test(contentType)) {
          res.destroy();
          fail(new Error(`Unsupported response content-type: ${contentType || 'none'}`));
          return;
        }

        const rawLen = res.headers['content-length'];
        const cl = Array.isArray(rawLen) ? Number(rawLen[0]) : Number(rawLen);
        if (Number.isFinite(cl) && cl > params.maxBytes) {
          res.destroy();
          fail(new Error(`Response size exceeds maximum (${params.maxBytes} bytes)`));
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on('data', (chunk: Buffer) => {
          totalBytes += chunk.length;
          if (totalBytes > params.maxBytes) {
            res.destroy();
            fail(new Error(`Response size exceeds maximum (${params.maxBytes} bytes)`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          const combined = Buffer.concat(chunks);
          resolve({
            status,
            contentType,
            bodyText: combined.toString('utf8'),
            bytes: combined.byteLength,
          });
        });
        res.on('error', (err) => fail(err));
      }
    );

    req.on('timeout', () => {
      req.destroy();
      fail(new Error(`Request timed out after ${params.timeoutMs} ms`));
    });
    req.on('error', (err) => fail(err));
    req.end();
  });
}

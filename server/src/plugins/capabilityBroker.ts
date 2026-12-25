import dns from 'node:dns/promises';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import type { ChaseEngine } from '../chase/engine.js';
import { redactTelemetryForObs, type AuthRole } from '../security/apiSecurity.js';
import { VALID_PLUGIN_PERMISSIONS, type PluginManifestV2, type PluginPermission } from './pluginManifest.js';
import type { PluginManager } from './pluginManager.js';
import type { PluginStore } from './pluginStore.js';

export const MAX_PROXY_RESPONSE_BYTES = 512 * 1024; // 512 KB
export const PROXY_TIMEOUT_MS = 5000;
export const ALERT_RATE_LIMIT_MS = 3000;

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
}

export interface PluginAlertInput {
  title: string;
  detail: string;
  severity: 'info' | 'warn' | 'danger';
}

export interface PluginAlertRecord extends PluginAlertInput {
  id: string;
  pluginId: string;
  ts: number;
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

    if (!hasWatching && !hasNearby && !hasRoute && !hasSegments) {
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

    return out;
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

    const rec: PluginAlertRecord = {
      id: `plugin-alert-${ctx.pluginId}-${now}`,
      pluginId: ctx.pluginId,
      title,
      detail,
      severity: input.severity,
      ts: now,
    };
    this.emittedAlerts.push(rec);
    if (this.emittedAlerts.length > 100) {
      this.emittedAlerts.shift();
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

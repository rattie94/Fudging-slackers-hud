import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import type { ChaseTelemetry } from '../types.js';

export type AuthRole = 'host' | 'pair' | 'obs';

export function getRequestAuthRole(res: Response): AuthRole | null {
  const role = res.locals?.fsAuthRole;
  return role === 'host' || role === 'pair' || role === 'obs' ? role : null;
}

export function getRequestAuthIdentityHash(res: Response): string | null {
  const hash = res.locals?.fsAuthIdentityHash;
  return typeof hash === 'string' && hash.length === 64 ? hash : null;
}

export function redactTelemetryForObs(telemetry: ChaseTelemetry): ChaseTelemetry {
  return {
    ...telemetry,
    chat: [],
    ...(telemetry.netSync
      ? {
          netSync: {
            ...telemetry.netSync,
            roomCode: null,
          },
        }
      : {}),
    ...(telemetry.squad
      ? {
          squad: {
            ...telemetry.squad,
            roomCode: null,
            members: telemetry.squad.members.map((m) => ({
              ...m,
              roomCode: '',
            })),
          },
        }
      : {}),
  };
}

export interface PersistedApiTokens {
  pairToken: string;
  obsToken: string;
}

function getDefaultDataDir(): string {
  if (process.env.CHASE_DATA_DIR) {
    return process.env.CHASE_DATA_DIR;
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Zwift Chase HUD');
  }
  const base = process.env.APPDATA || path.join(os.homedir(), '.config');
  return path.join(base, 'Zwift Chase HUD');
}

function generateToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('hex');
}

function timingSafeMatch(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getLanOriginSet(port: number): Set<string> {
  const allowed = new Set<string>([
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'capacitor://localhost',
    'http://localhost',
    'https://localhost',
  ]);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        allowed.add(`http://${net.address}:${port}`);
      }
    }
  }
  return allowed;
}

const READ_ONLY_TELEMETRY_PATHS = new Set([
  '/status',
  '/chase',
  '/rpc/v1/getAthlete',
  '/rpc/v1/getGroups',
  '/rpc/v1/getChase',
]);

const PUBLIC_METADATA_PATHS = new Set(['/']);

export class ApiSecurityManager {
  public readonly hostToken: string;
  private tokensPath: string;
  private pairToken: string;
  private obsToken: string;
  private boundPort: number;
  private wsTickets = new Map<string, { role: AuthRole; expiresAtMs: number }>();

  constructor(options?: { dataDir?: string; port?: number; hostToken?: string }) {
    const dir = options?.dataDir || getDefaultDataDir();
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.tokensPath = path.join(dir, 'api-tokens.json');
    this.boundPort = options?.port ?? Number(process.env.PORT ?? 1080);
    this.hostToken = options?.hostToken || generateToken(32);

    const loaded = this.loadOrCreateTokens();
    this.pairToken = loaded.pairToken;
    this.obsToken = loaded.obsToken;
  }

  public setBoundPort(port: number) {
    if (Number.isFinite(port) && port > 0) {
      this.boundPort = port;
    }
  }

  public getBoundPort(): number {
    return this.boundPort;
  }

  private loadOrCreateTokens(): PersistedApiTokens {
    try {
      if (fs.existsSync(this.tokensPath)) {
        const raw = fs.readFileSync(this.tokensPath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedApiTokens>;
        if (
          typeof parsed.pairToken === 'string' &&
          parsed.pairToken.length >= 16 &&
          typeof parsed.obsToken === 'string' &&
          parsed.obsToken.length >= 16
        ) {
          return { pairToken: parsed.pairToken, obsToken: parsed.obsToken };
        }
      }
    } catch {
      // Fall through to regenerate tokens
    }
    const fresh: PersistedApiTokens = {
      pairToken: generateToken(24),
      obsToken: generateToken(24),
    };
    this.saveTokens(fresh);
    return fresh;
  }

  private saveTokens(tokens: PersistedApiTokens) {
    const tmp = `${this.tokensPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(tokens, null, 2), 'utf8');
    fs.renameSync(tmp, this.tokensPath);
  }

  public getPairToken(): string {
    return this.pairToken;
  }

  public getObsToken(): string {
    return this.obsToken;
  }

  public rotatePairToken(): string {
    this.pairToken = generateToken(24);
    for (const [k, v] of this.wsTickets.entries()) {
      if (v.role === 'pair') this.wsTickets.delete(k);
    }
    this.saveTokens({ pairToken: this.pairToken, obsToken: this.obsToken });
    return this.pairToken;
  }

  public rotateObsToken(): string {
    this.obsToken = generateToken(24);
    for (const [k, v] of this.wsTickets.entries()) {
      if (v.role === 'obs') this.wsTickets.delete(k);
    }
    this.saveTokens({ pairToken: this.pairToken, obsToken: this.obsToken });
    return this.obsToken;
  }

  /**
   * Issues a single-use, short-lived WebSocket ticket so Electron renderers
   * can connect to the local WebSocket without ever receiving the reusable hostToken.
   */
  public issueWsTicket(role: AuthRole = 'host', ttlMs = 30_000): string {
    const now = Date.now();
    for (const [k, v] of this.wsTickets.entries()) {
      if (v.expiresAtMs <= now) this.wsTickets.delete(k);
    }
    const ticket = generateToken(24);
    this.wsTickets.set(ticket, { role, expiresAtMs: now + ttlMs });
    return ticket;
  }

  public consumeWsTicket(ticket: string | null | undefined): AuthRole | null {
    if (!ticket) return null;
    const entry = this.wsTickets.get(ticket);
    if (!entry) return null;
    this.wsTickets.delete(ticket);
    if (entry.expiresAtMs <= Date.now()) return null;
    return entry.role;
  }

  public isAllowedOrigin(origin: string | undefined): boolean {
    if (!origin) return true; // Non-browser / same-origin / server-to-server
    if (origin.trim().toLowerCase() === 'null') return false; // Never trust opaque origins
    const allowed = getLanOriginSet(this.boundPort);
    return allowed.has(origin.trim());
  }

  public resolveRoleFromHeadersOrQuery(options: {
    headers: Record<string, string | string[] | undefined>;
    query?: Record<string, unknown>;
  }): AuthRole | null {
    const h = options.headers;
    const q = options.query ?? {};
    const headerVal = (name: string): string | undefined => {
      const v = h[name.toLowerCase()];
      return Array.isArray(v) ? v[0] : v;
    };

    const hostHeader = headerVal('x-fs-host-token');
    if (timingSafeMatch(hostHeader, this.hostToken)) {
      return 'host';
    }

    const authHeader = headerVal('authorization');
    const bearer =
      authHeader && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : undefined;
    const pairHeader = headerVal('x-fs-pair-token');
    const pairQuery = typeof q.token === 'string' ? q.token : undefined;

    if (
      timingSafeMatch(bearer, this.pairToken) ||
      timingSafeMatch(pairHeader, this.pairToken) ||
      timingSafeMatch(pairQuery, this.pairToken)
    ) {
      return 'pair';
    }

    const obsHeader = headerVal('x-fs-obs-token');
    const obsQuery = typeof q.obsToken === 'string' ? q.obsToken : undefined;
    if (timingSafeMatch(obsHeader, this.obsToken) || timingSafeMatch(obsQuery, this.obsToken)) {
      return 'obs';
    }

    return null;
  }

  public corsAndOriginMiddleware = (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Referrer-Policy', 'no-referrer');
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin !== undefined) {
      if (origin.trim().toLowerCase() === 'null') {
        res.status(403).json({ error: 'Opaque origin is not allowed' });
        return;
      }
      if (!this.isAllowedOrigin(origin)) {
        res.status(403).json({ error: 'Origin not allowed' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-FS-Host-Token, X-FS-Pair-Token, X-FS-Obs-Token'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };

  public apiAuthMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const subPath = req.path || '/';
    if (req.method === 'GET' && PUBLIC_METADATA_PATHS.has(subPath)) {
      next();
      return;
    }

    const role = this.resolveRoleFromHeadersOrQuery({
      headers: req.headers,
      query: req.query as Record<string, unknown>,
    });

    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    res.locals.fsAuthRole = role;
    const activeCred =
      role === 'host' ? this.hostToken : role === 'pair' ? this.pairToken : this.obsToken;
    res.locals.fsAuthIdentityHash = crypto
      .createHash('sha256')
      .update(`${role}:${activeCred}`)
      .digest('hex');

    if (role === 'obs') {
      const fullPath = (req.originalUrl || '').split('?')[0];
      const isReadOnlyPluginRuntime =
        req.method === 'GET' &&
        (fullPath === '/api/plugins/runtime/panels' ||
          /^\/api\/plugins\/runtime\/panels\/[^/]+\/data$/.test(fullPath) ||
          /^\/api\/plugins\/runtime\/sandbox\/[^/]+\/entry$/.test(fullPath));
      if (
        (req.method === 'GET' && READ_ONLY_TELEMETRY_PATHS.has(subPath)) ||
        isReadOnlyPluginRuntime ||
        (req.method === 'POST' && subPath === '/ws/ticket')
      ) {
        next();
        return;
      }
      res.status(403).json({ error: 'OBS token is read-only and cannot access this endpoint' });
      return;
    }

    next();
  };
}

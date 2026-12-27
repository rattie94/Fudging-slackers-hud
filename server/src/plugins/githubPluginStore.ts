import {
  HOST_PLUGIN_API_VERSION,
  isSemverCompatible,
  type ManagedPluginStatus,
  type PluginManager,
} from './pluginManager.js';
import { validatePluginZipBuffer } from './pluginPackager.js';
import { MAX_PLUGIN_PACKAGE_BYTES, sha256Hex } from './safeZip.js';

export interface OfficialPluginRepoDefinition {
  id: string;
  owner: string;
  repo: string;
  name: string;
  description: string;
  author: string;
  defaultApiVersion: string;
}

export const OFFICIAL_PLUGIN_REPOS: readonly OfficialPluginRepoDefinition[] = [
  {
    id: 'org.fshud.ttt-tactical-assistant',
    owner: 'rattie94',
    repo: 'fshud-plugin-ttt-tactical-assistant',
    name: 'TTT Tactical Assistant',
    description:
      'Primary universal Team Time Trial paceline, roster, gap-trend, and tactical intelligence dashboard.',
    author: 'Fudging Slackers HUD',
    defaultApiVersion: '^2.0.0',
  },
  {
    id: 'org.fshud.universal-race-assistant',
    owner: 'rattie94',
    repo: 'fshud-plugin-universal-race-assistant',
    name: 'Universal Race Assistant',
    description:
      'Universal Zwift race intelligence dashboard, pen/threat/breakaway/performance/ladder advisor, and voice & music coexistence coach.',
    author: 'Fudging Slackers HUD',
    defaultApiVersion: '^2.0.0',
  },
];

export type DesktopPluginPlatform = 'windows' | 'macos' | 'linux';

export interface GitHubPluginCatalogEntry {
  id: string;
  repo: string;
  repoUrl: string;
  name: string;
  description: string;
  author: string;
  latestVersion: string | null;
  releaseTag: string | null;
  releaseNotes: string;
  releaseDateIso: string | null;
  minApiVersion: string;
  apiCompatible: boolean;
  supportedPlatforms: DesktopPluginPlatform[];
  desktopOnly: true;
  supportedOnCurrentPlatform: boolean;
  downloadUrl: string | null;
  sha256Url: string | null;
  packageSizeBytes: number | null;
  installed: boolean;
  installedVersion: string | null;
  enabled: boolean;
  hasRollback: boolean;
  updateAvailable: boolean;
  fetchError: string | null;
}

export interface GitHubCatalogResponse {
  catalog: GitHubPluginCatalogEntry[];
  cached: boolean;
  fetchedAtIso: string;
  hostApiVersion: string;
  hostPlatform: DesktopPluginPlatform | 'other';
  rateLimited: boolean;
  offlineOrUnavailable: boolean;
  error: string | null;
}

export interface StoreInstallResult {
  plugin: ManagedPluginStatus;
  sha256: string;
  updated: boolean;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const CATALOG_CACHE_TTL_MS = 5 * 60 * 1000;
const MIN_FORCED_REFRESH_INTERVAL_MS = 10 * 1000;
const FETCH_TIMEOUT_MS = 8_000;
const DOWNLOAD_TIMEOUT_MS = 15_000;

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export function getHostPluginPlatform(
  platform: NodeJS.Platform = process.platform
): DesktopPluginPlatform | 'other' {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  if (platform === 'linux') return 'linux';
  return 'other';
}

export function normalizeDesktopPlatforms(rawPlatforms: unknown): DesktopPluginPlatform[] {
  const allowed = new Set<DesktopPluginPlatform>(['windows', 'macos', 'linux']);
  if (!Array.isArray(rawPlatforms)) return ['windows', 'macos', 'linux'];
  const filtered = rawPlatforms
    .map((p) => String(p || '').trim().toLowerCase() as DesktopPluginPlatform)
    .filter((p) => allowed.has(p));
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ['windows', 'macos', 'linux'];
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function isAllowedGitHubDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  timeoutMs: number,
  headers: Record<string, string> = {}
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      headers: {
        'User-Agent': 'Fudging-Slacker-Hud-PluginStore/1.5.11',
        ...headers,
      },
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<Buffer> {
  const lenHeader = res.headers?.get?.('content-length');
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Download exceeds maximum allowed size of ${maxBytes} bytes`);
    }
  }
  const arrBuf = await res.arrayBuffer();
  const buf = Buffer.from(arrBuf);
  if (buf.length === 0 || buf.length > maxBytes) {
    throw new Error(`Downloaded payload size (${buf.length} bytes) is outside allowed range`);
  }
  return buf;
}

export class GitHubPluginStore {
  private cachedRawEntries: Array<Omit<GitHubPluginCatalogEntry, 'installed' | 'installedVersion' | 'enabled' | 'hasRollback' | 'updateAvailable'>> | null = null;
  private cacheFetchedAtMs = 0;
  private lastForcedRefreshMs = 0;
  private lastRateLimited = false;
  private lastError: string | null = null;

  constructor(
    private readonly pluginManager: PluginManager,
    private readonly fetchImpl: FetchLike = (u, init) => fetch(u, init),
    private readonly repos: readonly OfficialPluginRepoDefinition[] = OFFICIAL_PLUGIN_REPOS
  ) {}

  public clearCache(): void {
    this.cachedRawEntries = null;
    this.cacheFetchedAtMs = 0;
    this.lastForcedRefreshMs = 0;
    this.lastRateLimited = false;
    this.lastError = null;
  }

  public async getCatalog(options: { forceRefresh?: boolean; nowMs?: number } = {}): Promise<GitHubCatalogResponse> {
    const nowMs = options.nowMs ?? Date.now();
    const hostPlatform = getHostPluginPlatform();

    const cacheValid =
      this.cachedRawEntries !== null &&
      nowMs - this.cacheFetchedAtMs < CATALOG_CACHE_TTL_MS;

    const withinRefreshCooldown =
      options.forceRefresh &&
      this.cachedRawEntries !== null &&
      nowMs - this.lastForcedRefreshMs < MIN_FORCED_REFRESH_INTERVAL_MS;

    let usedCache = false;
    if ((cacheValid && !options.forceRefresh) || withinRefreshCooldown) {
      usedCache = true;
    } else {
      if (options.forceRefresh) {
        this.lastForcedRefreshMs = nowMs;
      }
      const fresh = await this.fetchCatalogFromGitHub();
      if (fresh.entries.some((e) => e.fetchError === null)) {
        this.cachedRawEntries = fresh.entries;
        this.cacheFetchedAtMs = nowMs;
        this.lastRateLimited = fresh.rateLimited;
        this.lastError = fresh.error;
      } else if (this.cachedRawEntries !== null) {
        // Gracefully keep last good cache on transient GitHub outages / rate limits
        usedCache = true;
        this.lastRateLimited = fresh.rateLimited;
        this.lastError = fresh.error;
      } else {
        this.cachedRawEntries = fresh.entries;
        this.cacheFetchedAtMs = 0;
        this.lastRateLimited = fresh.rateLimited;
        this.lastError = fresh.error;
      }
    }

    const installedList = this.pluginManager.listStatuses();
    const installedById = new Map(installedList.map((p) => [p.id, p]));

    const catalog: GitHubPluginCatalogEntry[] = (this.cachedRawEntries ?? []).map((entry) => {
      const inst = installedById.get(entry.id);
      const installedVersion = inst?.version ?? null;
      const updateAvailable = Boolean(
        inst &&
          entry.latestVersion &&
          compareSemver(entry.latestVersion, inst.version) > 0
      );
      return {
        ...entry,
        supportedOnCurrentPlatform:
          hostPlatform !== 'other' && entry.supportedPlatforms.includes(hostPlatform),
        installed: Boolean(inst),
        installedVersion,
        enabled: Boolean(inst?.enabled),
        hasRollback: Boolean(inst?.hasRollback),
        updateAvailable,
      };
    });

    const allFailed = catalog.length > 0 && catalog.every((e) => e.fetchError !== null);
    return {
      catalog,
      cached: usedCache,
      fetchedAtIso: new Date(this.cacheFetchedAtMs || nowMs).toISOString(),
      hostApiVersion: HOST_PLUGIN_API_VERSION,
      hostPlatform,
      rateLimited: this.lastRateLimited,
      offlineOrUnavailable: allFailed,
      error: this.lastError,
    };
  }

  private async fetchCatalogFromGitHub(): Promise<{
    entries: Array<Omit<GitHubPluginCatalogEntry, 'installed' | 'installedVersion' | 'enabled' | 'hasRollback' | 'updateAvailable'>>;
    rateLimited: boolean;
    error: string | null;
  }> {
    let anyRateLimited = false;
    const errors: string[] = [];

    const entries = await Promise.all(
      this.repos.map(async (repoDef) => {
        const repoSlug = `${repoDef.owner}/${repoDef.repo}`;
        const repoUrl = `https://github.com/${repoSlug}`;
        try {
          const releaseRes = await fetchWithTimeout(
            this.fetchImpl,
            `https://api.github.com/repos/${repoSlug}/releases/latest`,
            FETCH_TIMEOUT_MS,
            { Accept: 'application/vnd.github+json' }
          );

          if (releaseRes.status === 403 || releaseRes.status === 429) {
            const rem = releaseRes.headers?.get?.('x-ratelimit-remaining');
            const isRl = releaseRes.status === 429 || rem === '0';
            if (isRl) anyRateLimited = true;
            const msg = isRl
              ? 'GitHub API rate limit exceeded; try again shortly'
              : `GitHub API returned HTTP ${releaseRes.status}`;
            errors.push(`${repoDef.name}: ${msg}`);
            return this.buildUnavailableEntry(repoDef, repoSlug, repoUrl, msg);
          }

          if (!releaseRes.ok) {
            const msg = `GitHub Releases returned HTTP ${releaseRes.status}`;
            errors.push(`${repoDef.name}: ${msg}`);
            return this.buildUnavailableEntry(repoDef, repoSlug, repoUrl, msg);
          }

          const rel = (await releaseRes.json()) as {
            tag_name?: string;
            body?: string;
            published_at?: string;
            assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
          };

          const tag = String(rel.tag_name || '').trim();
          const latestVersion = tag ? tag.replace(/^v/i, '') : null;
          const assets = Array.isArray(rel.assets) ? rel.assets : [];
          const zipAsset = assets.find((a) =>
            typeof a.name === 'string' && a.name.toLowerCase().endsWith('.fshud-plugin.zip')
          );
          const shaAsset =
            assets.find(
              (a) =>
                typeof a.name === 'string' &&
                zipAsset?.name &&
                a.name.toLowerCase() === `${zipAsset.name.toLowerCase()}.sha256`
            ) ??
            assets.find(
              (a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.sha256')
            );

          let manifestName = repoDef.name;
          let manifestDesc = repoDef.description;
          let manifestAuthor = repoDef.author;
          let minApiVersion = repoDef.defaultApiVersion;
          let supportedPlatforms: DesktopPluginPlatform[] = ['windows', 'macos', 'linux'];

          if (tag) {
            try {
              const rawRes = await fetchWithTimeout(
                this.fetchImpl,
                `https://raw.githubusercontent.com/${repoSlug}/${encodeURIComponent(tag)}/fshud-plugin.json`,
                FETCH_TIMEOUT_MS
              );
              if (rawRes.ok) {
                const mf = (await rawRes.json()) as {
                  name?: string;
                  description?: string;
                  author?: string;
                  apiVersion?: string;
                  platforms?: unknown;
                };
                if (typeof mf.name === 'string' && mf.name.trim()) manifestName = mf.name.trim();
                if (typeof mf.description === 'string' && mf.description.trim()) {
                  manifestDesc = mf.description.trim();
                }
                if (typeof mf.author === 'string' && mf.author.trim()) {
                  manifestAuthor = mf.author.trim();
                }
                if (typeof mf.apiVersion === 'string' && mf.apiVersion.trim()) {
                  minApiVersion = mf.apiVersion.trim();
                }
                supportedPlatforms = normalizeDesktopPlatforms(mf.platforms);
              }
            } catch {
              // Fall back to curated defaults if raw manifest fetch fails
            }
          }

          const hostPlatform = getHostPluginPlatform();
          return {
            id: repoDef.id,
            repo: repoSlug,
            repoUrl,
            name: manifestName,
            description: manifestDesc,
            author: manifestAuthor,
            latestVersion,
            releaseTag: tag || null,
            releaseNotes: String(rel.body || '').trim(),
            releaseDateIso: rel.published_at ?? null,
            minApiVersion,
            apiCompatible: isSemverCompatible(minApiVersion, HOST_PLUGIN_API_VERSION),
            supportedPlatforms,
            desktopOnly: true as const,
            supportedOnCurrentPlatform:
              hostPlatform !== 'other' && supportedPlatforms.includes(hostPlatform),
            downloadUrl: zipAsset?.browser_download_url ?? null,
            sha256Url: shaAsset?.browser_download_url ?? null,
            packageSizeBytes: typeof zipAsset?.size === 'number' ? zipAsset.size : null,
            fetchError: null,
          };
        } catch (err) {
          const msg =
            err instanceof Error && err.name === 'AbortError'
              ? 'GitHub request timed out'
              : err instanceof Error
                ? err.message
                : 'GitHub unreachable';
          errors.push(`${repoDef.name}: ${msg}`);
          return this.buildUnavailableEntry(repoDef, repoSlug, repoUrl, msg);
        }
      })
    );

    return {
      entries,
      rateLimited: anyRateLimited,
      error: errors.length > 0 ? errors.join(' | ') : null,
    };
  }

  private buildUnavailableEntry(
    repoDef: OfficialPluginRepoDefinition,
    repoSlug: string,
    repoUrl: string,
    fetchError: string
  ): Omit<GitHubPluginCatalogEntry, 'installed' | 'installedVersion' | 'enabled' | 'hasRollback' | 'updateAvailable'> {
    const hostPlatform = getHostPluginPlatform();
    const supportedPlatforms: DesktopPluginPlatform[] = ['windows', 'macos', 'linux'];
    return {
      id: repoDef.id,
      repo: repoSlug,
      repoUrl,
      name: repoDef.name,
      description: repoDef.description,
      author: repoDef.author,
      latestVersion: null,
      releaseTag: null,
      releaseNotes: '',
      releaseDateIso: null,
      minApiVersion: repoDef.defaultApiVersion,
      apiCompatible: isSemverCompatible(repoDef.defaultApiVersion, HOST_PLUGIN_API_VERSION),
      supportedPlatforms,
      desktopOnly: true,
      supportedOnCurrentPlatform:
        hostPlatform !== 'other' && supportedPlatforms.includes(hostPlatform),
      downloadUrl: null,
      sha256Url: null,
      packageSizeBytes: null,
      fetchError,
    };
  }

  public async installFromStore(pluginId: string): Promise<StoreInstallResult> {
    const official = this.repos.find((r) => r.id === pluginId);
    if (!official) {
      throw new Error(`Plugin "${pluginId}" is not in the official GitHub catalog`);
    }

    const catalogRes = await this.getCatalog({ forceRefresh: false });
    const entry = catalogRes.catalog.find((c) => c.id === pluginId);
    if (!entry || entry.fetchError || !entry.downloadUrl || !entry.sha256Url) {
      throw new Error(
        entry?.fetchError ||
          `Official release ZIP or SHA-256 checksum is unavailable for "${official.name}"`
      );
    }

    if (!entry.apiCompatible) {
      throw new Error(
        `Release v${entry.latestVersion} requires API ${entry.minApiVersion}, which is incompatible with host ${HOST_PLUGIN_API_VERSION}`
      );
    }

    if (!isAllowedGitHubDownloadUrl(entry.downloadUrl) || !isAllowedGitHubDownloadUrl(entry.sha256Url)) {
      throw new Error('Blocked untrusted download URL outside GitHub release hosts');
    }

    const [zipRes, shaRes] = await Promise.all([
      fetchWithTimeout(this.fetchImpl, entry.downloadUrl, DOWNLOAD_TIMEOUT_MS),
      fetchWithTimeout(this.fetchImpl, entry.sha256Url, FETCH_TIMEOUT_MS),
    ]);

    if (!zipRes.ok) {
      throw new Error(`Failed to download plugin ZIP (HTTP ${zipRes.status})`);
    }
    if (!shaRes.ok) {
      throw new Error(`Failed to download SHA-256 checksum (HTTP ${shaRes.status})`);
    }

    const zipBuffer = await readResponseWithLimit(zipRes, MAX_PLUGIN_PACKAGE_BYTES);
    const shaText = (await shaRes.text()).trim();
    const expectedShaMatch = shaText.match(/^[a-fA-F0-9]{64}/);
    if (!expectedShaMatch) {
      throw new Error('Malformed SHA-256 checksum file from release');
    }
    const expectedSha = expectedShaMatch[0].toLowerCase();
    const actualSha = sha256Hex(zipBuffer).toLowerCase();

    if (actualSha !== expectedSha) {
      throw new Error(
        `SHA-256 integrity verification failed (expected ${expectedSha}, got ${actualSha})`
      );
    }

    const validation = await validatePluginZipBuffer(zipBuffer);
    if (!validation.valid || !validation.manifest) {
      throw new Error(
        `Invalid plugin package: ${validation.errors.join('; ') || 'Manifest validation failed'}`
      );
    }
    if (validation.manifest.id !== pluginId) {
      throw new Error(
        `Package ID mismatch: expected "${pluginId}", got "${validation.manifest.id}"`
      );
    }
    if (!isSemverCompatible(validation.manifest.apiVersion, HOST_PLUGIN_API_VERSION)) {
      throw new Error(
        `Incompatible apiVersion "${validation.manifest.apiVersion}" (host is ${HOST_PLUGIN_API_VERSION})`
      );
    }

    const existing = this.pluginManager.listStatuses().find((p) => p.id === pluginId);
    const allowUpdate = Boolean(existing);
    const plugin = await this.pluginManager.installFromZipBuffer(zipBuffer, { allowUpdate });

    return {
      plugin,
      sha256: actualSha,
      updated: allowUpdate,
    };
  }
}

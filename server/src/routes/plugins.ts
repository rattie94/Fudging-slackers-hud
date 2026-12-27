import crypto from 'node:crypto';
import express from 'express';
import { getRequestAuthIdentityHash, getRequestAuthRole } from '../security/apiSecurity.js';
import type { HostCapabilityBroker } from '../plugins/capabilityBroker.js';
import { VALID_PLUGIN_PERMISSIONS, type PluginPermission } from '../plugins/pluginManifest.js';
import { HOST_PLUGIN_API_VERSION, isSemverCompatible, type PluginManager } from '../plugins/pluginManager.js';
import type { PluginStore } from '../plugins/pluginStore.js';
import type { WasmComputeManager } from '../plugins/wasmRuntime.js';
import { MAX_PLUGIN_PACKAGE_BYTES } from '../plugins/safeZip.js';
import { validatePluginZipBuffer } from '../plugins/pluginPackager.js';
import { GitHubPluginStore } from '../plugins/githubPluginStore.js';

interface SandboxSessionRecord {
  sessionId: string;
  panelId: string;
  pluginId: string;
  pluginVersion: string;
  role: 'host' | 'pair' | 'obs';
  authIdentityHash: string;
  createdAt: number;
}

const MAX_SANDBOX_SESSIONS = 64;
const SANDBOX_SESSION_TTL_MS = 60 * 60 * 1000;
const MAX_CONCURRENT_VALIDATIONS = 4;
const MAX_BASE64_CHARS = Math.ceil((MAX_PLUGIN_PACKAGE_BYTES * 4) / 3) + 4;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function decodeStrictZipBase64(
  zipBase64: unknown
): { ok: true; buffer: Buffer } | { ok: false; status: number; error: string } {
  if (typeof zipBase64 !== 'string' || !zipBase64.trim()) {
    return { ok: false, status: 400, error: 'zipBase64 is required' };
  }
  const clean = zipBase64.trim();
  if (clean.length > MAX_BASE64_CHARS) {
    return {
      ok: false,
      status: 413,
      error: `Package exceeds ${MAX_PLUGIN_PACKAGE_BYTES} bytes`,
    };
  }
  if (clean.length % 4 !== 0 || !STRICT_BASE64_RE.test(clean)) {
    return { ok: false, status: 400, error: 'Malformed zipBase64 payload' };
  }
  const buf = Buffer.from(clean, 'base64');
  if (buf.length === 0 || buf.length > MAX_PLUGIN_PACKAGE_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Package must be 1..${MAX_PLUGIN_PACKAGE_BYTES} bytes`,
    };
  }
  return { ok: true, buffer: buf };
}

export function createPluginsRouter(
  pluginManager: PluginManager,
  pluginStore: PluginStore,
  broker: HostCapabilityBroker,
  wasmRuntime?: WasmComputeManager,
  githubStore: GitHubPluginStore = new GitHubPluginStore(pluginManager)
) {
  const router = express.Router();
  const sandboxSessions = new Map<string, SandboxSessionRecord>();
  let activeValidations = 0;

  const pruneSandboxSessions = () => {
    const now = Date.now();
    for (const [k, v] of sandboxSessions.entries()) {
      if (now - v.createdAt > SANDBOX_SESSION_TTL_MS) {
        sandboxSessions.delete(k);
      }
    }
    while (sandboxSessions.size >= MAX_SANDBOX_SESSIONS) {
      const oldestKey = sandboxSessions.keys().next().value;
      if (!oldestKey) break;
      sandboxSessions.delete(oldestKey);
    }
  };

  const revokeSandboxSessionsForPlugin = (pluginId: string) => {
    broker.cleanupPluginSquad(pluginId);
    void broker.cleanupPluginAudio(pluginId);
    for (const [k, v] of sandboxSessions.entries()) {
      if (v.pluginId === pluginId) {
        sandboxSessions.delete(k);
      }
    }
  };

  router.post('/runtime/sandbox/:panelId/cleanup', async (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (role !== 'host') {
      res.status(403).json({ error: 'Host authentication required' });
      return;
    }
    const panelId = req.params.panelId;
    const panel = pluginManager.getActiveRegisteredPanel(panelId);
    let pluginId = panel?.pluginId ?? null;
    if (!pluginId && panelId.startsWith('plugin:')) {
      const parts = panelId.split(':');
      if (parts.length >= 3 && parts[1]) pluginId = parts[1];
    }
    for (const [k, v] of sandboxSessions.entries()) {
      if (v.panelId === panelId || (pluginId && v.pluginId === pluginId)) {
        sandboxSessions.delete(k);
      }
    }
    if (pluginId) {
      await broker.cleanupPluginAudio(pluginId);
    }
    res.json({ ok: true, cleanedPluginId: pluginId });
  });

  pluginManager.setOnDependentBlocked((dependentId) => {
    broker.notifyPermissionRevoked(dependentId);
    revokeSandboxSessionsForPlugin(dependentId);
    if (wasmRuntime) {
      void wasmRuntime.terminatePluginWorker(dependentId).catch((termErr) => {
        console.warn(
          `[Plugins] Failed to terminate WASM worker for blocked dependent ${dependentId}:`,
          termErr instanceof Error ? termErr.message : String(termErr)
        );
      });
    }
  });

  // Runtime read endpoints for host-rendered Tier 1 & Tier 2 plugin panels.
  // Plugin identity is established strictly from server-side PluginManager state (never client claims).
  router.get('/runtime/panels', (_req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    res.json({ panels: pluginManager.listActiveRuntimePanels() });
  });

  router.get('/runtime/panels/:panelId/data', (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    try {
      const panel = pluginManager.getActiveRegisteredPanel(req.params.panelId);
      if (!panel) {
        res.status(404).json({ error: 'Plugin panel is inactive or not registered' });
        return;
      }
      // Establish plugin execution context exclusively from the trusted registered panel descriptor.
      const ctx = broker.createContext(panel.pluginId, role);
      const hasAnyTelemetryPerm = panel.grantedPermissions.some((p) => p.startsWith('telemetry:'));
      const telemetry = hasAnyTelemetryPerm ? broker.getTelemetrySnapshot(ctx) : {};
      res.json({
        panelId: panel.id,
        telemetry,
        settings: panel.settings,
        grantedPermissions: panel.grantedPermissions,
        refreshedAt: Date.now(),
      });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Capability access denied',
      });
    }
  });

  router.get('/runtime/sandbox/:panelId/entry', (req, res) => {
    const role = getRequestAuthRole(res);
    const authIdentityHash = getRequestAuthIdentityHash(res);
    if (!role || !authIdentityHash) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const nonce = crypto.randomBytes(16).toString('base64');
    const assembled = pluginManager.assembleSandboxedEntryHtml(req.params.panelId, nonce);
    if (!assembled) {
      res.status(404).json({ error: 'Sandboxed plugin panel is inactive or not registered' });
      return;
    }
    const status = pluginManager.getStatus(assembled.panel.pluginId);
    if (!status || !status.enabled) {
      res.status(404).json({ error: 'Sandboxed plugin panel is inactive or not registered' });
      return;
    }
    pruneSandboxSessions();
    const sessionId = crypto.randomBytes(24).toString('base64url');
    sandboxSessions.set(sessionId, {
      sessionId,
      panelId: assembled.panel.id,
      pluginId: assembled.panel.pluginId,
      pluginVersion: status.version,
      role,
      authIdentityHash,
      createdAt: Date.now(),
    });
    res.setHeader('Content-Security-Policy', assembled.csp);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      panelId: assembled.panel.id,
      sessionId,
      html: assembled.html,
      csp: assembled.csp,
      settings: assembled.panel.settings,
      grantedPermissions: assembled.panel.grantedPermissions,
    });
  });

  router.post('/runtime/sandbox/:panelId/teardown', (req, res) => {
    const role = getRequestAuthRole(res);
    const authIdentityHash = getRequestAuthIdentityHash(res);
    if (!role || !authIdentityHash) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (role === 'obs') {
      res.status(403).json({ error: 'OBS role is read-only' });
      return;
    }
    const body = (req.body ?? {}) as { sessionId?: unknown };
    if (typeof body.sessionId === 'string') {
      const rec = sandboxSessions.get(body.sessionId);
      if (
        rec &&
        rec.panelId === req.params.panelId &&
        rec.authIdentityHash === authIdentityHash
      ) {
        sandboxSessions.delete(body.sessionId);
      }
    }
    res.json({ ok: true });
  });

  router.post('/runtime/sandbox/:panelId/bridge', async (req, res) => {
    const role = getRequestAuthRole(res);
    const authIdentityHash = getRequestAuthIdentityHash(res);
    if (!role || !authIdentityHash) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (role === 'obs') {
      res.status(403).json({ error: 'OBS role is read-only and cannot invoke plugin bridge mutations' });
      return;
    }
    const panel = pluginManager.getActiveRegisteredPanel(req.params.panelId);
    if (!panel || panel.tier !== 'sandboxed-ui') {
      res.status(404).json({ error: 'Sandboxed plugin panel is inactive or not registered' });
      return;
    }
    const status = pluginManager.getStatus(panel.pluginId);
    if (!status || !status.enabled) {
      res.status(404).json({ error: 'Sandboxed plugin panel is inactive or not registered' });
      return;
    }

    const body = (req.body ?? {}) as {
      sessionId?: unknown;
      capability?: string;
      payload?: Record<string, unknown>;
    };
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    const sessionRec = sessionId ? sandboxSessions.get(sessionId) : undefined;
    const isExpired = sessionRec ? Date.now() - sessionRec.createdAt > SANDBOX_SESSION_TTL_MS : false;
    if (
      !sessionRec ||
      isExpired ||
      sessionRec.panelId !== panel.id ||
      sessionRec.pluginId !== panel.pluginId ||
      sessionRec.pluginVersion !== status.version ||
      sessionRec.role !== role ||
      sessionRec.authIdentityHash !== authIdentityHash
    ) {
      if (sessionRec && isExpired) sandboxSessions.delete(sessionId);
      res.status(403).json({ error: 'Invalid or expired sandbox session' });
      return;
    }

    try {
      const ctx = broker.createContext(panel.pluginId, role);
      const capability = body.capability;
      const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};

      switch (capability) {
        case 'telemetry:get': {
          const telemetry = broker.getTelemetrySnapshot(ctx);
          res.json({ ok: true, result: telemetry });
          return;
        }
        case 'telemetry:pen_entrants': {
          const subgroupId =
            typeof payload.subgroupId === 'number' && Number.isInteger(payload.subgroupId) && payload.subgroupId > 0
              ? payload.subgroupId
              : undefined;
          const result = broker.getPenEntrantsSummary(ctx, { subgroupId });
          res.json({ ok: true, result });
          return;
        }
        case 'telemetry:groups': {
          const result = broker.getGroupsSnapshot(ctx);
          res.json({ ok: true, result });
          return;
        }
        case 'telemetry:race_history': {
          const limit =
            typeof payload.limit === 'number' && Number.isFinite(payload.limit)
              ? Math.floor(payload.limit)
              : undefined;
          const result = broker.getRaceHistorySummary(ctx, { limit });
          res.json({ ok: true, result });
          return;
        }
        case 'telemetry:intelligence': {
          const followedRiderId =
            typeof payload.followedRiderId === 'number' &&
            Number.isInteger(payload.followedRiderId) &&
            payload.followedRiderId > 0
              ? payload.followedRiderId
              : null;
          const watchlistIds = Array.isArray(payload.watchlistIds)
            ? payload.watchlistIds.filter(
                (id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0
              )
            : [];
          const result = broker.getRaceIntelligenceSnapshot(ctx, {
            followedRiderId,
            watchlistIds,
          });
          res.json({ ok: true, result });
          return;
        }
        case 'intelligence:setLadder': {
          const result = broker.setRaceIntelligenceLadder(ctx, {
            format:
              payload.format === 'json' || payload.format === 'csv' || payload.format === 'clear'
                ? payload.format
                : undefined,
            raw: typeof payload.raw === 'string' ? payload.raw : undefined,
            standings:
              payload.standings === null
                ? null
                : payload.standings && typeof payload.standings === 'object'
                  ? (payload.standings as never)
                  : undefined,
            meta:
              payload.meta && typeof payload.meta === 'object' ? (payload.meta as never) : undefined,
          });
          res.json({ ok: true, result });
          return;
        }
        case 'storage:get': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          const value = broker.getStorageItem(ctx, key);
          res.json({ ok: true, result: value });
          return;
        }
        case 'storage:set': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          broker.setStorageItem(ctx, key, payload.value);
          res.json({ ok: true, result: true });
          return;
        }
        case 'storage:delete': {
          const key = typeof payload.key === 'string' ? payload.key : '';
          const deleted = broker.deleteStorageItem(ctx, key);
          res.json({ ok: true, result: deleted });
          return;
        }
        case 'alert:emit': {
          const title = typeof payload.title === 'string' ? payload.title : panel.title;
          const detail =
            typeof payload.detail === 'string'
              ? payload.detail
              : typeof payload.message === 'string'
                ? payload.message
                : '';
          const severity =
            payload.severity === 'warn' || payload.severity === 'danger'
              ? payload.severity
              : payload.level === 'warn'
                ? 'warn'
                : payload.level === 'error'
                  ? 'danger'
                  : 'info';
          const priority =
            payload.priority === 'CRITICAL' ||
            payload.priority === 'HIGH' ||
            payload.priority === 'MEDIUM' ||
            payload.priority === 'LOW'
              ? payload.priority
              : undefined;
          const result = broker.emitAlert(ctx, {
            title,
            detail,
            severity,
            ...(priority ? { priority } : {}),
            ...(typeof payload.category === 'string' ? { category: payload.category } : {}),
            ...(typeof payload.riderName === 'string' ? { riderName: payload.riderName } : {}),
            ...(typeof payload.confidence === 'number' ? { confidence: payload.confidence } : {}),
            ...(typeof payload.ttlMs === 'number' ? { ttlMs: payload.ttlMs } : {}),
            ...(typeof payload.dedupKey === 'string' ? { dedupKey: payload.dedupKey } : {}),
          });
          res.json({ ok: true, result });
          return;
        }
        case 'squad:get': {
          const result = broker.getSquadSnapshot(ctx);
          res.json({ ok: true, result });
          return;
        }
        case 'squad:generateCode': {
          const result = broker.generateSquadRoomCode(ctx);
          res.json({ ok: true, result });
          return;
        }
        case 'squad:join': {
          const roomCode = typeof payload.roomCode === 'string' ? payload.roomCode : '';
          const role =
            payload.role === 'target' || payload.role === 'chaser' || payload.role === 'observer'
              ? payload.role
              : 'squad';
          const result = broker.joinSquadRoom(ctx, { roomCode, role });
          res.json({ ok: true, result });
          return;
        }
        case 'squad:leave': {
          const result = broker.leaveSquadRoom(ctx);
          res.json({ ok: true, result });
          return;
        }
        case 'squad:callout': {
          const callout = typeof payload.callout === 'string' ? payload.callout : '';
          const result = broker.publishSquadCallout(ctx, callout);
          res.json({ ok: true, result });
          return;
        }
        case 'network:fetch': {
          const url = typeof payload.url === 'string' ? payload.url : '';
          const method = payload.method === 'HEAD' ? 'HEAD' : 'GET';
          const result = await broker.proxyFetch(ctx, url, { method });
          res.json({ ok: true, result });
          return;
        }
        case 'audio:getCapabilities': {
          const result = await broker.getAudioCapabilities(ctx);
          res.json({ ok: true, result });
          return;
        }
        case 'audio:duck': {
          const result = await broker.duckAudio(ctx, {
            announcementId: typeof payload.announcementId === 'string' ? payload.announcementId : '',
            priority: payload.priority === 'critical' ? 'critical' : 'normal',
            mode: (typeof payload.mode === 'string' ? payload.mode : 'MUSIC_CONTINUES') as never,
            duckAmountPct: typeof payload.duckAmountPct === 'number' ? payload.duckAmountPct : 0,
            fadeDownMs: typeof payload.fadeDownMs === 'number' ? payload.fadeDownMs : undefined,
            fadeUpMs: typeof payload.fadeUpMs === 'number' ? payload.fadeUpMs : undefined,
          });
          res.json({ ok: true, result });
          return;
        }
        case 'audio:restore': {
          const result = await broker.restoreAudio(ctx, {
            announcementId: typeof payload.announcementId === 'string' ? payload.announcementId : undefined,
            fadeUpMs: typeof payload.fadeUpMs === 'number' ? payload.fadeUpMs : undefined,
            force: typeof payload.force === 'boolean' ? payload.force : undefined,
          });
          res.json({ ok: true, result });
          return;
        }
        case 'audio:mediaPlayPause': {
          const action =
            payload.action === 'pause' || payload.action === 'resume' || payload.action === 'toggle'
              ? payload.action
              : 'toggle';
          const result = await broker.mediaPlayPause(ctx, {
            action,
            explicitUserAction: payload.explicitUserAction === true,
            mode: typeof payload.mode === 'string' ? (payload.mode as never) : undefined,
          });
          res.json({ ok: true, result });
          return;
        }
        default:
          res.status(400).json({ error: `Unsupported bridge capability: ${String(capability)}` });
      }
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Capability access denied',
      });
    }
  });

  router.post('/runtime/compute/:pluginId', async (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (role === 'obs') {
      res.status(403).json({ error: 'OBS role is read-only and cannot invoke compute' });
      return;
    }
    if (!wasmRuntime) {
      res.status(503).json({ error: 'WASM compute runtime unavailable' });
      return;
    }
    try {
      const result = await wasmRuntime.invokeCompute(req.params.pluginId, req.body ?? {});
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WASM compute failed';
      const status = msg.includes('not active') || msg.includes('not a Tier 3') ? 404 : 400;
      res.status(status).json({ error: msg });
    }
  });

  router.get('/runtime/compute/:pluginId/latest', (req, res) => {
    const role = getRequestAuthRole(res);
    if (!role) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!wasmRuntime) {
      res.status(503).json({ error: 'WASM compute runtime unavailable' });
      return;
    }
    const status = pluginManager.getStatus(req.params.pluginId);
    if (!status || !status.enabled) {
      res.status(404).json({ error: 'Compute plugin is inactive or not found' });
      return;
    }
    res.json({
      pluginId: req.params.pluginId,
      latest: wasmRuntime.getLatestOutput(req.params.pluginId),
    });
  });

  // Strictly host-only for all plugin management & settings write routes
  router.use((_req, res, next) => {
    if (getRequestAuthRole(res) !== 'host') {
      res.status(403).json({ error: 'Host authentication required for plugin management' });
      return;
    }
    next();
  });

  router.get('/', (_req, res) => {
    res.json({ plugins: pluginManager.listStatuses() });
  });

  router.get('/store/catalog', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const catalog = await githubStore.getCatalog({ forceRefresh });
      res.json(catalog);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load GitHub plugin catalog',
      });
    }
  });

  router.post('/store/install', async (req, res) => {
    try {
      const pluginId = typeof (req.body ?? {}).pluginId === 'string' ? (req.body as { pluginId: string }).pluginId.trim() : '';
      if (!pluginId) {
        res.status(400).json({ error: 'pluginId is required' });
        return;
      }
      const result = await githubStore.installFromStore(pluginId);
      if (result.updated) {
        broker.notifyPermissionRevoked(result.plugin.id);
        revokeSandboxSessionsForPlugin(result.plugin.id);
        if (wasmRuntime) {
          try {
            await wasmRuntime.terminatePluginWorker(result.plugin.id);
          } catch (termErr) {
            console.warn(
              `[Plugins] Failed to terminate WASM worker after store update for ${result.plugin.id}:`,
              termErr instanceof Error ? termErr.message : String(termErr)
            );
          }
        }
      }
      res.json({
        success: true,
        plugin: result.plugin,
        sha256: result.sha256,
        updated: result.updated,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'GitHub store install failed',
      });
    }
  });

  router.get('/:id', (req, res) => {
    try {
      const status = pluginManager.getStatus(req.params.id);
      if (!status) {
        res.status(404).json({ error: `Plugin not found: ${req.params.id}` });
        return;
      }
      const logs = pluginManager.getLogs(req.params.id);
      res.json({ plugin: status, logs });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid plugin ID' });
    }
  });

  router.get('/:id/logs', (req, res) => {
    try {
      const status = pluginManager.getStatus(req.params.id);
      if (!status) {
        res.status(404).json({ error: `Plugin not found: ${req.params.id}` });
        return;
      }
      const rawLimit = req.query?.limit;
      const parsedLimit =
        typeof rawLimit === 'string' && /^\d+$/.test(rawLimit.trim())
          ? Number(rawLimit.trim())
          : undefined;
      const bounded = pluginManager.getBoundedLogs(req.params.id, parsedLimit);
      res.json({
        pluginId: status.id,
        logs: bounded.logs,
        truncated: bounded.truncated,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid plugin ID' });
    }
  });

  router.get('/:id/diagnostics', (req, res) => {
    try {
      const report = pluginManager.buildDiagnosticsReport(req.params.id, {
        wasmHasOutput: Boolean(wasmRuntime?.getLatestOutput(req.params.id)),
      });
      if (!report) {
        res.status(404).json({ error: `Plugin not found: ${req.params.id}` });
        return;
      }
      res.json({ report });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid plugin ID' });
    }
  });

  router.post('/validate', async (req, res) => {
    if (activeValidations >= MAX_CONCURRENT_VALIDATIONS) {
      res.status(429).json({ error: 'Too many concurrent validation requests' });
      return;
    }
    activeValidations += 1;
    try {
      const decoded = decodeStrictZipBase64((req.body ?? {}).zipBase64);
      if (!decoded.ok) {
        res.status(decoded.status).json({ error: decoded.error });
        return;
      }
      const buf = decoded.buffer;
      const result = await validatePluginZipBuffer(buf);
      const apiCompatible = result.manifest
        ? isSemverCompatible(result.manifest.apiVersion, HOST_PLUGIN_API_VERSION)
        : false;
      const errors = [...result.errors];
      if (result.manifest && !apiCompatible) {
        errors.push(
          `Incompatible apiVersion "${result.manifest.apiVersion}" (host is ${HOST_PLUGIN_API_VERSION})`
        );
      }
      res.json({
        valid: result.valid && apiCompatible,
        sha256: result.sha256,
        fileCount: result.fileCount,
        totalBytes: result.totalBytes,
        manifest: result.manifest
          ? {
              id: result.manifest.id,
              name: result.manifest.name,
              version: result.manifest.version,
              apiVersion: result.manifest.apiVersion,
              hostApiVersion: HOST_PLUGIN_API_VERSION,
              apiCompatible,
              tier: result.manifest.tier,
              permissions: result.manifest.permissions,
              panels: result.manifest.panels.map((p) => p.id),
            }
          : null,
        errors,
        warnings: result.warnings,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Plugin validation failed' });
    } finally {
      activeValidations = Math.max(0, activeValidations - 1);
    }
  });

  router.post('/install', async (req, res) => {
    try {
      const { zipBase64, allowUpdate } = (req.body ?? {}) as {
        zipBase64?: unknown;
        allowUpdate?: unknown;
      };
      const decoded = decodeStrictZipBase64(zipBase64);
      if (!decoded.ok) {
        res.status(decoded.status).json({ error: decoded.error });
        return;
      }
      const buf = decoded.buffer;
      const plugin = await pluginManager.installFromZipBuffer(buf, {
        allowUpdate: allowUpdate === true,
      });
      if (allowUpdate === true) {
        broker.notifyPermissionRevoked(plugin.id);
        revokeSandboxSessionsForPlugin(plugin.id);
        if (wasmRuntime) {
          try {
            await wasmRuntime.terminatePluginWorker(plugin.id);
          } catch (termErr) {
            console.warn(
              `[Plugins] Failed to terminate WASM worker after update for ${plugin.id}:`,
              termErr instanceof Error ? termErr.message : String(termErr)
            );
          }
        }
      }
      res.json({ success: true, plugin });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Plugin install failed' });
    }
  });

  router.post('/:id/enable', async (req, res) => {
    try {
      const plugin = await pluginManager.enable(req.params.id);
      res.json({ success: true, plugin });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Enable failed' });
    }
  });

  router.post('/:id/disable', async (req, res) => {
    try {
      const plugin = await pluginManager.disable(req.params.id);
      broker.notifyPermissionRevoked(req.params.id);
      revokeSandboxSessionsForPlugin(req.params.id);
      if (wasmRuntime) {
        try {
          await wasmRuntime.terminatePluginWorker(req.params.id);
        } catch (termErr) {
          console.warn(
            `[Plugins] Failed to terminate WASM worker after disable for ${req.params.id}:`,
            termErr instanceof Error ? termErr.message : String(termErr)
          );
        }
      }
      res.json({ success: true, plugin });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Disable failed' });
    }
  });

  router.post('/:id/permissions', async (req, res) => {
    try {
      const id = req.params.id;
      const { grant, revoke } = (req.body ?? {}) as {
        grant?: unknown;
        revoke?: unknown;
      };
      const grantList = Array.isArray(grant) ? grant : [];
      const revokeList = Array.isArray(revoke) ? revoke : [];

      for (const perm of [...grantList, ...revokeList]) {
        if (typeof perm !== 'string' || !VALID_PLUGIN_PERMISSIONS.includes(perm as PluginPermission)) {
          res.status(400).json({ error: `Invalid permission: ${String(perm)}` });
          return;
        }
      }

      const updated = await pluginManager.applyPermissionChanges(id, {
        grant: grantList as string[],
        revoke: revokeList as string[],
        onRevoked: (revokedPerms) => {
          broker.notifyPermissionRevoked(id);
          for (const perm of revokedPerms) {
            broker.notifyPermissionRevoked(id, perm);
          }
          revokeSandboxSessionsForPlugin(id);
        },
      });

      if (revokeList.length > 0 && wasmRuntime) {
        try {
          await wasmRuntime.terminatePluginWorker(id);
        } catch (termErr) {
          console.warn(
            `[Plugins] Failed to terminate WASM worker after permission revocation for ${id}:`,
            termErr instanceof Error ? termErr.message : String(termErr)
          );
        }
      }

      res.json({ success: true, plugin: updated });
    } catch (err) {
      const statusCode =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Permission update failed',
      });
    }
  });

  router.post('/:id/settings', async (req, res) => {
    const id = req.params.id;
    try {
      const validated = await pluginManager.updatePluginSettings(id, req.body, (merged) => {
        const ctx = broker.createContext(id, 'host');
        broker.setStorageItem(ctx, 'settings', merged);
      });
      res.json({ success: true, settings: validated });
    } catch (err) {
      const statusCode =
        typeof (err as { statusCode?: unknown })?.statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'Invalid plugin settings',
      });
    }
  });

  router.post('/:id/rollback', async (req, res) => {
    try {
      const plugin = await pluginManager.rollback(req.params.id);
      broker.notifyPermissionRevoked(req.params.id);
      revokeSandboxSessionsForPlugin(req.params.id);
      if (wasmRuntime) {
        try {
          await wasmRuntime.terminatePluginWorker(req.params.id);
        } catch (termErr) {
          console.warn(
            `[Plugins] Failed to terminate WASM worker after rollback for ${req.params.id}:`,
            termErr instanceof Error ? termErr.message : String(termErr)
          );
        }
      }
      res.json({ success: true, plugin });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed' });
    }
  });

  router.delete('/:id', async (req, res) => {
    try {
      const removed = await pluginManager.uninstall(req.params.id);
      if (!removed) {
        res.status(404).json({ error: `Plugin not found: ${req.params.id}` });
        return;
      }
      broker.notifyPermissionRevoked(req.params.id);
      revokeSandboxSessionsForPlugin(req.params.id);
      if (wasmRuntime) {
        try {
          await wasmRuntime.terminatePluginWorker(req.params.id);
        } catch (termErr) {
          console.warn(
            `[Plugins] Failed to terminate WASM worker after uninstall for ${req.params.id}:`,
            termErr instanceof Error ? termErr.message : String(termErr)
          );
        }
      }
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Uninstall failed' });
    }
  });

  return router;
}

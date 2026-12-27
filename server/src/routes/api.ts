import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import type { ChaseEngine } from '../chase/engine.js';
import type { ZwiftApiProvider } from '../providers/zwift.js';
import type { ZwiftLogWatcher } from '../providers/zwiftLog.js';
import type { FudgingSlackersBridgeProvider } from '../providers/fsBridge.js';
import type { NetSyncProvider } from '../providers/netSync.js';
import type { LocalStore } from '../storage/store.js';
import type { SegmentStore } from '../storage/segmentStore.js';
import { getRequestAuthRole, redactTelemetryForObs, type ApiSecurityManager } from '../security/apiSecurity.js';
import { listAllZwiftRoutes } from '../providers/routeCatalog.js';
import type { ChaseConfig, NetSyncRole } from '../types.js';
import {
  isMicrosoftStoreRuntime,
  STORE_MANAGED_UPDATE_MESSAGE,
} from '../utils/storeRuntime.js';

function getLanServerUrl(reqHost?: string): string {
  const port = reqHost?.includes(':') ? reqHost.split(':')[1] : String(process.env.PORT || 1080);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        return `http://${net.address}:${port}`;
      }
    }
  }
  return `http://localhost:${port}`;
}

export function createApiRouter(
  engine: ChaseEngine,
  zwift: ZwiftApiProvider,
  zwiftLog: ZwiftLogWatcher,
  fsBridge: FudgingSlackersBridgeProvider,
  netSync: NetSyncProvider,
  store: LocalStore,
  onBroadcast: () => void,
  getWsClientCount: () => number,
  security?: ApiSecurityManager,
  onDisconnectRole?: (role: 'obs' | 'pair') => void,
  segmentStore?: SegmentStore
) {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      name: 'Fudging Slacker Hud Standalone Local API',
      version: '1.1.0',
      websocket: '/api/ws/events',
      wsTopics: ['chase', 'groups', 'athlete/watching', 'status'],
      endpoints: {
        status: 'GET /api/status',
        chase: 'GET /api/chase',
        updateConfig: 'PATCH /api/chase/config',
        action: 'POST /api/chase/action',
        rpcAthlete: 'GET /api/rpc/v1/getAthlete',
        rpcGroups: 'GET /api/rpc/v1/getGroups',
        rpcChase: 'GET /api/rpc/v1/getChase',
        zwiftConnect: 'POST /api/zwift/connect',
        zwiftEvents: 'GET /api/zwift/events',
        zwiftSelectEvent: 'POST /api/zwift/select-event',
        zwiftIngest: 'POST /api/zwift/ingest',
        zwiftLogStatus: 'GET /api/zwift/log',
        zwiftLogStart: 'POST /api/zwift/log/start',
        zwiftLogStop: 'POST /api/zwift/log/stop',
      },
    });
  });

  router.get('/status', (_req, res) => {
    res.json({
      ...engine.getStatus(),
      wsClients: getWsClientCount(),
    });
  });

  router.get('/chase', (_req, res) => {
    const tel = engine.getTelemetry();
    res.json(getRequestAuthRole(res) === 'obs' ? redactTelemetryForObs(tel) : tel);
  });

  router.patch('/chase/config', (req, res) => {
    const body = (req.body ?? {}) as Partial<ChaseConfig>;
    const telemetry = engine.updateConfig(body, { manualGap: body.gapSec !== undefined });
    onBroadcast();
    res.json(telemetry);
  });

  router.post('/chase/action', (req, res) => {
    const { action, deltaSec } = (req.body ?? {}) as {
      action?: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset';
      deltaSec?: number;
    };

    let telemetry = engine.getTelemetry();
    if (action === 'nudge') {
      telemetry = engine.nudgeGap(typeof deltaSec === 'number' ? deltaSec : 5);
    } else if (action === 'pause') {
      telemetry = engine.togglePause(true);
    } else if (action === 'resume') {
      telemetry = engine.togglePause(false);
    } else if (action === 'togglePause') {
      telemetry = engine.togglePause();
    } else if (action === 'reset') {
      telemetry = engine.reset();
    } else {
      res.status(400).json({ error: `Unsupported action: ${String(action)}` });
      return;
    }
    onBroadcast();
    res.json(telemetry);
  });

  // Fudging Slackers RPC routes
  router.get('/rpc/v1/getAthlete', (_req, res) => {
    res.json({ success: true, value: engine.getTelemetry().watching });
  });

  router.get('/rpc/v1/getGroups', (_req, res) => {
    res.json({ success: true, value: engine.getTelemetry().groups });
  });

  router.get('/rpc/v1/getChase', (_req, res) => {
    const tel = engine.getTelemetry();
    res.json({ success: true, value: getRequestAuthRole(res) === 'obs' ? redactTelemetryForObs(tel) : tel });
  });

  // Source switching: Simulator
  router.post('/source/simulator', (_req, res) => {
    zwift.disconnect();
    engine.setStatus({
      source: 'simulator',
      connected: true,
      message: 'Live race simulator active',
      lastUpdateTs: Date.now(),
    });
    engine.updateConfig({
      powerW: 230,
      speedKmh: 38,
      paused: false,
    });
    onBroadcast();
    const tel = engine.getTelemetry();
    res.json(getRequestAuthRole(res) === 'obs' ? redactTelemetryForObs(tel) : tel);
  });

  router.get('/settings', (req, res) => {
    const mainProfile = zwift.getMainProfileInfo();
    const statusUser = engine.getStatus().zwiftUser;
    res.json({
      zwiftAuth: store.getPublicAuthInfo(),
      zwiftProfile: mainProfile ?? (statusUser ? { id: statusUser.id, name: statusUser.name, imageSrc: null } : null),
      lanUrl: getLanServerUrl(req.headers.host),
      customLogPath: store.getState().preferences?.customLogPath ?? null,
      tacticalConfig: engine.getTacticalConfig(),
    });
  });

  // Zwift OAuth / REST provider
  router.post('/zwift/connect', async (req, res) => {
    const {
      username,
      password,
      monitorUsername,
      monitorPassword,
      remember,
    } = (req.body ?? {}) as {
      username?: string;
      password?: string;
      monitorUsername?: string;
      monitorPassword?: string;
      remember?: boolean;
    };
    if (!username || !password) {
      res.status(400).json({ error: 'Zwift username and password are required' });
      return;
    }
    try {
      const result = await zwift.connect({
        username,
        password,
        monitorUsername,
        monitorPassword,
      });
      if (remember) {
        store.saveZwiftCredentials(
          { username, password, monitorUsername, monitorPassword },
          true
        );
      } else if (remember === false) {
        store.clearZwiftCredentials();
      }
      res.json({
        success: true,
        ...result,
        status: engine.getStatus(),
        zwiftAuth: store.getPublicAuthInfo(),
      });
    } catch (err) {
      res.status(401).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to connect to Zwift',
      });
    }
  });

  router.post('/zwift/connect-saved', async (_req, res) => {
    const saved = store.getSavedZwiftCredentials();
    if (!saved) {
      res.status(404).json({ success: false, error: 'No saved Zwift login found' });
      return;
    }
    try {
      const result = await zwift.connect(saved);
      res.json({
        success: true,
        ...result,
        status: engine.getStatus(),
        zwiftAuth: store.getPublicAuthInfo(),
      });
    } catch (err) {
      res.status(401).json({
        success: false,
        error: err instanceof Error ? err.message : 'Saved Zwift login failed',
      });
    }
  });

  router.post('/zwift/forget', (_req, res) => {
    store.clearZwiftCredentials();
    zwift.disconnect();
    res.json({ success: true, zwiftAuth: store.getPublicAuthInfo(), zwiftProfile: null });
  });

  router.post('/zwift/forget-monitor', (_req, res) => {
    store.clearMonitorCredentials();
    zwift.disconnectMonitor();
    res.json({ success: true, zwiftAuth: store.getPublicAuthInfo() });
  });

  router.post('/zwift/disconnect', (_req, res) => {
    zwift.disconnect();
    res.json({ success: true, status: engine.getStatus() });
  });

  router.get('/zwift/events', async (_req, res) => {
    try {
      const { deduplicatedServerFetch } = await import('../utils/sharedRefreshCache.js');
      const events = await deduplicatedServerFetch('zwift:events', () => zwift.listEvents(), {
        ttlMs: 10000,
      });
      res.json({ success: true, events });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Unable to fetch Zwift events',
      });
    }
  });

  router.post('/zwift/select-event', async (req, res) => {
    const { eventId, chaserPen, targetPen } = (req.body ?? {}) as {
      eventId?: number;
      chaserPen?: string;
      targetPen?: string;
    };
    if (!eventId) {
      res.status(400).json({ error: 'eventId is required' });
      return;
    }
    try {
      const event = await zwift.selectEvent(eventId, chaserPen, targetPen);
      res.json({ success: true, event, telemetry: engine.getTelemetry() });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Unable to select Zwift event',
      });
    }
  });

  // External / BLE / local telemetry ingestion endpoint
  router.post('/zwift/ingest', (req, res) => {
    zwift.ingestTelemetryFrame(req.body ?? {});
    res.json({ success: true, telemetry: engine.getTelemetry() });
  });

  // Switch rider being watched for all HUD stats ('auto' follows Zwift Fan View, 'self', or numeric Zwift ID)
  router.get('/zwift/watch', (_req, res) => {
    res.json(zwift.getWatchState());
  });

  router.post('/zwift/watch', async (req, res) => {
    const { target } = (req.body ?? {}) as { target?: 'auto' | 'self' | number | string };
    let parsed: 'auto' | 'self' | number = 'auto';
    if (target === 'self') parsed = 'self';
    else if (target !== 'auto' && target !== undefined && !Number.isNaN(Number(target))) {
      parsed = Number(target);
    }
    const state = await zwift.setWatchTarget(parsed);
    res.json({ success: true, ...state, telemetry: engine.getTelemetry() });
  });

  router.post('/zwift/refresh', async (_req, res) => {
    await zwift.forceRefresh();
    res.json({ success: true, telemetry: engine.getTelemetry() });
  });

  router.get('/zwift/relay', (_req, res) => {
    res.json({
      relay: zwift.getRelayStatus(),
      fsBridge: fsBridge.getStatus(),
    });
  });

  router.post('/fs-bridge/connect', (req, res) => {
    const { url } = (req.body ?? {}) as { url?: string };
    const targetUrl = (url || 'ws://127.0.0.1:1080/api/ws/events').trim();
    fsBridge.connect(targetUrl);
    res.json({ success: true, fsBridge: fsBridge.getStatus() });
  });

  router.post('/fs-bridge/disconnect', (_req, res) => {
    fsBridge.disconnect(true);
    res.json({ success: true, fsBridge: fsBridge.getStatus() });
  });

  // Local Zwift Log.txt Watcher (Documents/Zwift/Logs/Log.txt)
  router.get('/zwift/log', (_req, res) => {
    res.json(zwiftLog.getSnapshot());
  });

  router.post('/zwift/log/start', (req, res) => {
    const { path: customPath } = (req.body ?? {}) as { path?: string };
    zwiftLog.start(customPath);
    const snap = zwiftLog.getSnapshot();
    if (customPath) {
      store.savePreferences({ customLogPath: snap.logPath });
    }
    res.json(snap);
  });

  router.post('/zwift/log/stop', (_req, res) => {
    zwiftLog.stop();
    res.json(zwiftLog.getSnapshot());
  });

  // Full 353-route Zwift catalog + manual Route Picker & phase resync
  router.get('/routes', (_req, res) => {
    const t = engine.getTelemetry();
    const loopMeta = engine.getRouteLoopMeta();
    res.json({
      routes: listAllZwiftRoutes(),
      currentRoute: t.route.routeName,
      worldName: t.route.worldName,
      manualRouteLocked: loopMeta.manualRouteLocked,
      phaseLocked: loopMeta.lapPhaseOffsetKm !== null,
    });
  });

  router.post('/route/select', (req, res) => {
    const { id, name, auto } = (req.body ?? {}) as {
      id?: number;
      name?: string;
      auto?: boolean;
    };
    if (auto) {
      engine.setManualRouteLock(false);
      const detected = zwiftLog.getSnapshot().detectedRoute;
      if (detected) {
        engine.applyZwiftRoute({ name: detected });
      }
    } else if (id !== undefined || name) {
      engine.applyZwiftRoute({ id, name }, undefined, undefined, true);
    } else {
      res.status(400).json({ error: 'Provide route id, name, or auto: true' });
      return;
    }
    onBroadcast();
    res.json({
      success: true,
      manualRouteLocked: engine.getRouteLoopMeta().manualRouteLocked,
      telemetry: engine.getTelemetry(),
    });
  });

  router.post('/route/nudge', (req, res) => {
    const { deltaKm, resetPhase } = (req.body ?? {}) as {
      deltaKm?: number;
      resetPhase?: boolean;
    };
    engine.nudgeRoutePosition({ deltaKm, resetPhase });
    onBroadcast();
    res.json({
      success: true,
      phaseLocked: engine.getRouteLoopMeta().lapPhaseOffsetKm !== null,
      telemetry: engine.getTelemetry(),
    });
  });

  // Roster & Matchup routes
  router.get('/roster', (_req, res) => {
    res.json({ roster: engine.getRoster(), matchup: engine.getTelemetry().matchup });
  });

  router.post('/roster/add', async (req, res) => {
    const { zwiftId, name, pen } = (req.body ?? {}) as {
      zwiftId?: number | string;
      name?: string;
      pen?: string;
    };

    const rawParts = String(zwiftId ?? '')
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const ids = rawParts.map((s) => Number(s)).filter((n) => Number.isInteger(n) && n > 0);

    if (ids.length === 0) {
      res.status(400).json({ error: 'Valid numeric Zwift ID is required' });
      return;
    }

    const added = [];
    for (const idNum of ids) {
      let resolvedName = ids.length === 1 ? name?.trim() : undefined;
      let weightKg: number | null = null;
      if (!resolvedName && zwift.isAuthenticated()) {
        try {
          const prof = await zwift.lookupProfile(idNum);
          resolvedName = `${prof.firstName} ${prof.lastName}`.trim().toUpperCase();
          weightKg = prof.weightInGrams ? Number((prof.weightInGrams / 1000).toFixed(1)) : null;
        } catch {
          // Fallback to ID label if profile is private or offline
        }
      }

      added.push(
        engine.addRosterRider({
          id: idNum,
          name: resolvedName || `ZWIFT #${idNum}`,
          pen: pen || 'C',
          weightKg,
        })
      );
    }

    onBroadcast();
    res.json({ success: true, rider: added[0], added, telemetry: engine.getTelemetry() });
  });

  router.patch('/roster/:id', (req, res) => {
    const idNum = Number(req.params.id);
    const updated = engine.updateRosterRider(idNum, req.body ?? {});
    if (!updated) {
      res.status(404).json({ error: 'Rider not found' });
      return;
    }
    onBroadcast();
    res.json({ success: true, rider: updated, telemetry: engine.getTelemetry() });
  });

  router.delete('/roster/:id', (req, res) => {
    const idNum = Number(req.params.id);
    engine.removeRosterRider(idNum);
    onBroadcast();
    res.json({ success: true, telemetry: engine.getTelemetry() });
  });

  router.get('/zwift/rider/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id) || id <= 0) {
      res.status(400).json({ success: false, error: 'Invalid rider ID' });
      return;
    }
    try {
      const profile = await zwift.lookupProfile(id);
      res.json({ success: true, profile });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Unable to load Zwift rider profile',
      });
    }
  });

  router.post('/roster/import-event', async (req, res) => {
    const { eventId } = (req.body ?? {}) as { eventId?: number };
    try {
      const { deduplicatedServerFetch } = await import('../utils/sharedRefreshCache.js');
      const imported = await deduplicatedServerFetch(
        `zwift:import-event:${eventId ?? 'active'}`,
        () => zwift.importEventEntrants(eventId),
        { ttlMs: 10000 }
      );
      res.json({ success: true, count: imported.length, telemetry: engine.getTelemetry() });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Unable to import event entrants',
      });
    }
  });

  router.patch('/chase/pen-leader', (req, res) => {
    const { pen, riderId } = (req.body ?? {}) as { pen?: string; riderId?: number | null };
    if (typeof pen !== 'string' || !pen.trim()) {
      res.status(400).json({ error: 'pen is required' });
      return;
    }
    const parsedId =
      riderId === null || riderId === undefined
        ? null
        : Number.isInteger(Number(riderId)) && Number(riderId) > 0
          ? Number(riderId)
          : null;
    const telemetry = engine.setPenLeader(pen, parsedId);
    onBroadcast();
    res.json(telemetry);
  });

  router.post('/chase/banner-alert', (req, res) => {
    const body = (req.body ?? {}) as {
      id?: string;
      title?: string;
      detail?: string;
      priority?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
      severity?: 'danger' | 'warn' | 'info';
      category?: string;
      durationMs?: number;
      dedupKey?: string;
    };
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : '';
    const detail = typeof body.detail === 'string' ? body.detail.trim().slice(0, 140) : '';
    if (!title || !detail) {
      res.status(400).json({ error: 'title and detail are required' });
      return;
    }
    const now = Date.now();
    const durationMs = Math.max(2000, Math.min(30000, Number(body.durationMs) || 4500));
    const accepted = engine.pushExternalAlert({
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 64) : `ro-${now}`,
      severity: body.severity === 'danger' || body.severity === 'warn' || body.severity === 'info' ? body.severity : 'info',
      priority: body.priority === 'CRITICAL' || body.priority === 'HIGH' || body.priority === 'MEDIUM' || body.priority === 'LOW' ? body.priority : 'HIGH',
      title,
      detail,
      ts: now,
      expiresAt: now + durationMs,
      category: typeof body.category === 'string' ? body.category.slice(0, 32) : 'segment_pb',
      sourcePluginId: 'raceoverview',
      dedupKey: typeof body.dedupKey === 'string' ? body.dedupKey.slice(0, 96) : undefined,
    });
    if (accepted) onBroadcast();
    res.json({ ok: true, accepted });
  });

  router.patch('/chase/matchup', (req, res) => {
    const telemetry = engine.updateMatchup(req.body ?? {});
    onBroadcast();
    res.json(telemetry);
  });

  // TTT Pull Rotation controls
  router.post('/ttt/config', (req, res) => {
    const { active, pullTargetSec, action } = (req.body ?? {}) as {
      active?: boolean;
      pullTargetSec?: number;
      action?: 'rotate' | 'reset';
    };
    if (action === 'rotate') engine.triggerTttRotate();
    else if (action === 'reset') engine.resetTtt();
    else engine.updateTttConfig({ active, pullTargetSec });
    onBroadcast();
    res.json({ success: true, telemetry: engine.getTelemetry() });
  });

  // Tactical W'bal / CP config & session reset
  router.post('/tactical/config', (req, res) => {
    const { wPrimeKj, cpWatts } = (req.body ?? {}) as {
      wPrimeKj?: number;
      cpWatts?: number | null;
    };
    engine.updateTacticalConfig({ wPrimeKj, cpWatts });
    onBroadcast();
    res.json({
      success: true,
      tacticalConfig: engine.getTacticalConfig(),
      telemetry: engine.getTelemetry(),
    });
  });

  router.post('/tactical/reset', (_req, res) => {
    engine.resetTacticalSession();
    onBroadcast();
    res.json({ success: true, telemetry: engine.getTelemetry() });
  });

  // Live Net-Connect (Multi-Computer Internet Sync for Chase Race Time Tracking & Squad)
  router.get('/net/status', (_req, res) => {
    const prefs = store.getState().preferences ?? {};
    res.json({
      status: netSync.getStatus(),
      saved: {
        roomCode: prefs.netRoomCode ?? null,
        role: prefs.netRole ?? 'squad',
        brokerUrl: prefs.netBrokerUrl ?? null,
        autoConnect: Boolean(prefs.netAutoConnect),
      },
    });
  });

  router.post('/net/connect', (req, res) => {
    const { roomCode, role, brokerUrl, autoConnect } = (req.body ?? {}) as {
      roomCode?: string;
      role?: NetSyncRole;
      brokerUrl?: string | null;
      autoConnect?: boolean;
    };
    const validRole: NetSyncRole =
      role === 'chaser' || role === 'target' || role === 'observer' ? role : 'squad';
    if (!roomCode || !roomCode.trim()) {
      netSync.disconnect();
      store.savePreferences({ netRoomCode: null, netAutoConnect: false });
      res.json({ success: true, status: netSync.getStatus(), telemetry: engine.getTelemetry() });
      return;
    }
    const status = netSync.connect({ roomCode, role: validRole, brokerUrl });
    store.savePreferences({
      netRoomCode: status.roomCode,
      netRole: status.role,
      netBrokerUrl: brokerUrl?.trim() || null,
      ...(autoConnect !== undefined ? { netAutoConnect: Boolean(autoConnect) } : {}),
    });
    res.json({ success: true, status, telemetry: engine.getTelemetry() });
  });

  router.post('/net/disconnect', (_req, res) => {
    netSync.disconnect();
    store.savePreferences({ netAutoConnect: false });
    res.json({ success: true, status: netSync.getStatus(), telemetry: engine.getTelemetry() });
  });

  // Shared Fudging Slackers Squad Room (automatically syncs over internet via Live Net-Connect!)
  router.post('/squad/room', (req, res) => {
    const { roomCode, role, powerUp, callout } = (req.body ?? {}) as {
      roomCode?: string | null;
      role?: NetSyncRole;
      powerUp?: string | null;
      callout?: string | null;
    };
    if (roomCode !== undefined) {
      if (roomCode && roomCode.trim()) {
        const status = netSync.connect({ roomCode, role });
        store.savePreferences({ netRoomCode: status.roomCode, netRole: status.role });
      } else {
        netSync.disconnect();
        store.savePreferences({ netRoomCode: null, netAutoConnect: false });
      }
    } else if (role !== undefined) {
      const status = netSync.setRole(role);
      store.savePreferences({ netRole: status.role });
    }
    if (powerUp !== undefined || callout !== undefined) {
      engine.setLocalSquadStatus({ powerUp, callout });
      netSync.publishNow();
    }
    onBroadcast();
    res.json({ success: true, status: netSync.getStatus(), telemetry: engine.getTelemetry() });
  });

  router.post('/squad/sync', (req, res) => {
    const { id, roomCode, name, powerW, wkg, wPrimePct, powerUp, gapSec, callout } = (req.body ?? {}) as {
      id?: string;
      roomCode?: string;
      name?: string;
      powerW?: number;
      wkg?: number;
      wPrimePct?: number;
      powerUp?: string | null;
      gapSec?: number;
      callout?: string | null;
    };
    if (!roomCode || !id || !name) {
      res.status(400).json({ error: 'roomCode, id, and name are required' });
      return;
    }
    engine.upsertSquadMember({
      id: String(id),
      roomCode: String(roomCode).trim().toUpperCase(),
      name: String(name).trim(),
      powerW: Number(powerW) || 0,
      wkg: Number(wkg) || 0,
      wPrimePct: Number(wPrimePct ?? 100),
      powerUp: powerUp ?? null,
      gapSec: Number(gapSec) || 0,
      callout: callout ?? null,
    });
    onBroadcast();
    res.json({ success: true, squad: engine.getTelemetry().squad });
  });

  // Auto-Updater: check GitHub Releases + 1-click download directly through the HUD
  let updateDownloadState: {
    status: 'idle' | 'downloading' | 'ready' | 'error';
    progressPct: number;
    downloadedBytes: number;
    totalBytes: number;
    filePath: string | null;
    fileName: string | null;
    error: string | null;
  } = {
    status: 'idle',
    progressPct: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    filePath: null,
    fileName: null,
    error: null,
  };

  const getCurrentAppVersion = (): string => {
    try {
      const here = path.dirname(fileURLToPath(import.meta.url));
      const pkgCandidates = [
        path.resolve(here, '../../package.json'),
        path.resolve(here, '../../../desktop/package.json'),
      ];
      for (const p of pkgCandidates) {
        if (fs.existsSync(p)) {
          const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { version?: string };
          if (parsed.version) return parsed.version.trim();
        }
      }
    } catch {
      // ignore
    }
    return '1.0.0';
  };

  const compareSemver = (a: string, b: string): number => {
    const pa = a.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
    const pb = b.replace(/^v/i, '').split('.').map((n) => Number(n) || 0);
    for (let i = 0; i < 3; i++) {
      const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
      if (diff !== 0) return diff;
    }
    return 0;
  };

  const pickPlatformAsset = (
    assets: Array<{ name: string; browser_download_url: string; size?: number }>
  ) => {
    const plat = process.platform;
    if (plat === 'win32') {
      return assets.find((a) => /\.exe$/i.test(a.name) && !/uninstaller/i.test(a.name)) ?? null;
    }
    if (plat === 'darwin') {
      const archTag = process.arch === 'arm64' ? 'arm64' : 'x64';
      return (
        assets.find((a) => /\.dmg$/i.test(a.name) && a.name.toLowerCase().includes(archTag)) ||
        assets.find((a) => /\.dmg$/i.test(a.name)) ||
        assets.find((a) => /\.zip$/i.test(a.name)) ||
        null
      );
    }
    if (plat === 'linux') {
      return (
        assets.find((a) => /\.AppImage$/i.test(a.name)) ||
        assets.find((a) => /\.deb$/i.test(a.name)) ||
        null
      );
    }
    return null;
  };

  router.get('/app/update-check', async (_req, res) => {
    if (isMicrosoftStoreRuntime()) {
      const currentVersion = getCurrentAppVersion();
      res.json({
        currentVersion,
        latestVersion: currentVersion,
        updateAvailable: false,
        isStoreManaged: true,
        storeMessage: STORE_MANAGED_UPDATE_MESSAGE,
        skippedIntermediateReleases: true,
        platform: process.platform,
        downloadUrl: null,
        assetName: null,
        assetSizeBytes: 0,
        releaseNotes: '',
        url: null,
      });
      return;
    }
    const currentVersion = getCurrentAppVersion();
    const releasesUrl = 'https://github.com/rattie94/Fudging-slackers-hud/releases';
    const ghHeaders = { Accept: 'application/vnd.github+json', 'User-Agent': 'Fudging-Slacker-Hud' };
    type GhRelease = {
      draft?: boolean;
      prerelease?: boolean;
      tag_name?: string;
      html_url?: string;
      name?: string;
      body?: string;
      assets?: Array<{ name: string; browser_download_url: string; size?: number }>;
    };
    try {
      // Query all recent releases and pick the highest semver release with an installer for this OS,
      // so users on any older version always skip intermediate builds and jump straight to the newest release.
      let candidates: GhRelease[] = [];
      const listResp = await fetch(
        'https://api.github.com/repos/rattie94/Fudging-slackers-hud/releases?per_page=20',
        { headers: ghHeaders }
      );
      if (listResp.ok) {
        const arr = (await listResp.json()) as unknown;
        if (Array.isArray(arr)) {
          candidates = (arr as GhRelease[]).filter((r) => r && !r.draft && r.tag_name);
        }
      }
      if (candidates.length === 0) {
        const latestResp = await fetch(
          'https://api.github.com/repos/rattie94/Fudging-slackers-hud/releases/latest',
          { headers: ghHeaders }
        );
        if (latestResp.ok) {
          const single = (await latestResp.json()) as GhRelease;
          if (single && !single.draft) candidates = [single];
        }
      }
      if (candidates.length === 0) {
        res.json({
          currentVersion,
          updateAvailable: false,
          latestVersion: currentVersion,
          skippedIntermediateReleases: true,
          platform: process.platform,
          downloadUrl: null,
          assetName: null,
          assetSizeBytes: 0,
          releaseNotes: '',
          url: releasesUrl,
        });
        return;
      }

      const normVer = (tag?: string) => (tag || '').replace(/^v/i, '').trim() || '0.0.0';
      candidates.sort((a, b) => compareSemver(normVer(b.tag_name), normVer(a.tag_name)));

      const bestWithAsset = candidates.find((r) => pickPlatformAsset(r.assets ?? []) !== null);
      const chosen = bestWithAsset ?? candidates[0];
      const latest = normVer(chosen.tag_name) || currentVersion;
      const asset = pickPlatformAsset(chosen.assets ?? []);
      res.json({
        currentVersion,
        latestVersion: latest,
        updateAvailable: compareSemver(latest, currentVersion) > 0,
        skippedIntermediateReleases: true,
        releaseName: chosen.name || chosen.tag_name || latest,
        releaseNotes: (chosen.body || '').slice(0, 600),
        platform: process.platform,
        downloadUrl: asset?.browser_download_url ?? null,
        assetName: asset?.name ?? null,
        assetSizeBytes: asset?.size ?? 0,
        url: chosen.html_url || releasesUrl,
      });
    } catch {
      res.json({
        currentVersion,
        updateAvailable: false,
        latestVersion: currentVersion,
        skippedIntermediateReleases: true,
        platform: process.platform,
        downloadUrl: null,
        assetName: null,
        assetSizeBytes: 0,
        releaseNotes: '',
        url: releasesUrl,
      });
    }
  });

  router.get('/app/update-progress', (_req, res) => {
    res.json(updateDownloadState);
  });

  router.post('/app/download-update', async (req, res) => {
    if (isMicrosoftStoreRuntime()) {
      res.status(403).json({
        error: STORE_MANAGED_UPDATE_MESSAGE,
        isStoreManaged: true,
      });
      return;
    }
    const { downloadUrl, assetName } = (req.body ?? {}) as {
      downloadUrl?: string;
      assetName?: string;
    };
    if (
      !downloadUrl ||
      !/^https:\/\/(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)\//i.test(
        downloadUrl
      )
    ) {
      res.status(400).json({ error: 'Valid GitHub Release download URL is required' });
      return;
    }

    const safeName = (
      assetName ||
      path.basename(new URL(downloadUrl).pathname) ||
      'Fudging-Slacker-Hud-Update.exe'
    ).replace(/[^a-zA-Z0-9._-]/g, '_');
    const updateDir = path.join(os.tmpdir(), 'fudging-slacker-hud-update');
    if (!fs.existsSync(updateDir)) {
      fs.mkdirSync(updateDir, { recursive: true });
    } else {
      // Remove any previous downloaded setup files before downloading the latest installer
      for (const oldFile of fs.readdirSync(updateDir)) {
        try {
          fs.rmSync(path.join(updateDir, oldFile), { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    }
    const destPath = path.join(updateDir, safeName);

    updateDownloadState = {
      status: 'downloading',
      progressPct: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      filePath: destPath,
      fileName: safeName,
      error: null,
    };

    try {
      const resp = await fetch(downloadUrl, {
        headers: { 'User-Agent': 'Fudging-Slacker-Hud' },
        redirect: 'follow',
      });
      if (!resp.ok || !resp.body) {
        throw new Error(`Download failed (HTTP ${resp.status})`);
      }
      const totalBytes = Number(resp.headers.get('content-length') || 0);
      updateDownloadState.totalBytes = totalBytes;

      const fileStream = fs.createWriteStream(destPath);
      const reader = resp.body.getReader();
      let downloaded = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          fileStream.write(Buffer.from(value));
          downloaded += value.byteLength;
          updateDownloadState.downloadedBytes = downloaded;
          if (totalBytes > 0) {
            updateDownloadState.progressPct = Math.min(
              100,
              Math.round((downloaded / totalBytes) * 100)
            );
          }
        }
      }

      await new Promise<void>((resolve, reject) => {
        fileStream.on('finish', resolve);
        fileStream.on('error', reject);
        fileStream.end();
      });

      updateDownloadState.status = 'ready';
      updateDownloadState.progressPct = 100;
      res.json({ success: true, filePath: destPath, fileName: safeName, state: updateDownloadState });
    } catch (err) {
      updateDownloadState.status = 'error';
      updateDownloadState.error = err instanceof Error ? err.message : 'Download failed';
      res.status(500).json({ error: updateDownloadState.error, state: updateDownloadState });
    }
  });

  // Live Sprint / KOM Segment Editor (1-click Mark Start / Mark End / Snap / Shift / Reset)
  router.post('/route/segments', (req, res) => {
    const { segments, reset } = (req.body ?? {}) as {
      segments?: Array<{
        name: string;
        slug?: string;
        type: 'sprint' | 'climb' | 'segment';
        fromKm: number;
        toKm: number;
        lengthM?: number;
        avgIncline?: number;
      }>;
      reset?: boolean;
    };
    if (reset) {
      const restored = engine.resetCustomRouteSegments();
      onBroadcast();
      res.json({ success: true, segments: restored, telemetry: engine.getTelemetry() });
      return;
    }
    if (!Array.isArray(segments)) {
      res.status(400).json({ error: 'segments array or reset=true is required' });
      return;
    }
    const saved = engine.setCustomRouteSegments(
      segments.map((s, idx) => ({
        name: s.name,
        slug: s.slug || `custom-${idx}`,
        type: s.type,
        fromKm: Number(s.fromKm),
        toKm: Number(s.toKm),
        lengthM: s.lengthM ?? Math.max(20, Math.round((Number(s.toKm) - Number(s.fromKm)) * 1000)),
        avgIncline: s.avgIncline ?? 0,
      }))
    );
    onBroadcast();
    res.json({ success: true, segments: saved, telemetry: engine.getTelemetry() });
  });

  if (security) {
    router.post('/ws/ticket', (_req, res) => {
      const role = getRequestAuthRole(res);
      if (!role) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      const wsTicket = security.issueWsTicket(role);
      res.json({ wsTicket, role, expiresInMs: 30_000 });
    });

    router.get('/security/tokens', (req, res) => {
      if (getRequestAuthRole(res) !== 'host') {
        res.status(403).json({ error: 'Host access required' });
        return;
      }
      const pairToken = security.getPairToken();
      const obsToken = security.getObsToken();
      const host = req.headers.host || `localhost:${security.getBoundPort()}`;
      res.json({
        pairToken,
        obsToken,
        obsUrl: `http://${host}/?obs=1&obsToken=${encodeURIComponent(obsToken)}`,
      });
    });

    router.post('/security/obs-token/rotate', (_req, res) => {
      if (getRequestAuthRole(res) !== 'host') {
        res.status(403).json({ error: 'Host access required' });
        return;
      }
      const obsToken = security.rotateObsToken();
      onDisconnectRole?.('obs');
      res.json({ success: true, obsToken });
    });

    router.post('/security/pair-token/rotate', (_req, res) => {
      if (getRequestAuthRole(res) !== 'host') {
        res.status(403).json({ error: 'Host access required' });
        return;
      }
      const pairToken = security.rotatePairToken();
      onDisconnectRole?.('pair');
      res.json({ success: true, pairToken });
    });
  }

  if (segmentStore) {
    router.get('/segments/pbs', (req, res) => {
      const riderId = req.query.riderId !== undefined ? Number(req.query.riderId) : undefined;
      const worldId = req.query.worldId !== undefined ? Number(req.query.worldId) : undefined;
      const pbs = segmentStore.getAllPbs({
        ...(riderId !== undefined && Number.isFinite(riderId) ? { riderId } : {}),
        ...(worldId !== undefined && Number.isFinite(worldId) ? { worldId } : {}),
      });
      res.json({ pbs });
    });

    router.get('/segments/history', (req, res) => {
      const riderId = req.query.riderId !== undefined ? Number(req.query.riderId) : undefined;
      const worldId = req.query.worldId !== undefined ? Number(req.query.worldId) : undefined;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
      const segmentKey = typeof req.query.segmentKey === 'string' ? req.query.segmentKey : undefined;
      const attempts = segmentStore.getSegmentHistory({
        ...(riderId !== undefined && Number.isFinite(riderId) ? { riderId } : {}),
        ...(worldId !== undefined && Number.isFinite(worldId) ? { worldId } : {}),
        ...(limit !== undefined && Number.isFinite(limit) ? { limit } : {}),
        ...(segmentKey ? { segmentKey } : {}),
      });
      res.json({ attempts });
    });

    router.get('/segments/latest', (req, res) => {
      const riderId = req.query.riderId !== undefined ? Number(req.query.riderId) : undefined;
      const segmentKey = typeof req.query.segmentKey === 'string' ? req.query.segmentKey : undefined;
      const attempt = segmentStore.getLatestAttempt({
        ...(riderId !== undefined && Number.isFinite(riderId) ? { riderId } : {}),
        ...(segmentKey ? { segmentKey } : {}),
      });
      res.json({ attempt });
    });

    router.get('/segments/compare', (req, res) => {
      const attemptA = Number(req.query.attemptA);
      const attemptB = Number(req.query.attemptB);
      if (!Number.isFinite(attemptA) || !Number.isFinite(attemptB)) {
        res.status(400).json({ error: 'Valid numeric attemptA and attemptB query params are required' });
        return;
      }
      const comparison = segmentStore.compareAttempts(attemptA, attemptB);
      if (!comparison) {
        res.status(404).json({ error: 'One or both segment attempts were not found' });
        return;
      }
      res.json(comparison);
    });
  }

  return router;
}

import os from 'node:os';
import { Router } from 'express';
import type { ChaseEngine } from '../chase/engine.js';
import type { ZwiftApiProvider } from '../providers/zwift.js';
import type { ZwiftLogWatcher } from '../providers/zwiftLog.js';
import type { SauceBridgeProvider } from '../providers/sauceBridge.js';
import type { LocalStore } from '../storage/store.js';
import { listAllZwiftRoutes } from '../providers/routeCatalog.js';
import type { ChaseConfig } from '../types.js';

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
  sauceBridge: SauceBridgeProvider,
  store: LocalStore,
  onBroadcast: () => void,
  getWsClientCount: () => number
) {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      name: 'Zwift Chase Standalone Local API',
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
    res.json(engine.getTelemetry());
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

  // Sauce4Zwift-style RPC routes
  router.get('/rpc/v1/getAthlete', (_req, res) => {
    res.json({ success: true, value: engine.getTelemetry().watching });
  });

  router.get('/rpc/v1/getGroups', (_req, res) => {
    res.json({ success: true, value: engine.getTelemetry().groups });
  });

  router.get('/rpc/v1/getChase', (_req, res) => {
    res.json({ success: true, value: engine.getTelemetry() });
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
    onBroadcast();
    res.json(engine.getTelemetry());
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
      const events = await zwift.listEvents();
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
      sauceBridge: sauceBridge.getStatus(),
    });
  });

  router.post('/sauce/connect', (req, res) => {
    const { url } = (req.body ?? {}) as { url?: string };
    const targetUrl = (url || 'ws://127.0.0.1:1080/api/ws/events').trim();
    sauceBridge.connect(targetUrl);
    res.json({ success: true, sauceBridge: sauceBridge.getStatus() });
  });

  router.post('/sauce/disconnect', (_req, res) => {
    sauceBridge.disconnect(true);
    res.json({ success: true, sauceBridge: sauceBridge.getStatus() });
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

  router.post('/roster/import-event', async (req, res) => {
    const { eventId } = (req.body ?? {}) as { eventId?: number };
    try {
      const imported = await zwift.importEventEntrants(eventId);
      res.json({ success: true, count: imported.length, telemetry: engine.getTelemetry() });
    } catch (err) {
      res.status(400).json({
        success: false,
        error: err instanceof Error ? err.message : 'Unable to import event entrants',
      });
    }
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

  // Shared Fudging Slackers Squad Room (LAN / Teammate Live Sync)
  router.post('/squad/room', (req, res) => {
    const { roomCode, powerUp, callout } = (req.body ?? {}) as {
      roomCode?: string | null;
      powerUp?: string | null;
      callout?: string | null;
    };
    if (roomCode !== undefined) engine.setSquadRoom(roomCode);
    if (powerUp !== undefined || callout !== undefined) {
      engine.setLocalSquadStatus({ powerUp, callout });
    }
    onBroadcast();
    res.json({ success: true, telemetry: engine.getTelemetry() });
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

  // Auto-Updater check against public GitHub Releases
  router.get('/app/update-check', async (_req, res) => {
    const currentVersion = '1.0.0';
    try {
      const resp = await fetch(
        'https://api.github.com/repos/rattie94/Fudging-slackers-hud/releases/latest',
        { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Fudging-Slacker-Hud' } }
      );
      if (!resp.ok) {
        res.json({ currentVersion, updateAvailable: false, latestVersion: currentVersion, url: 'https://github.com/rattie94/Fudging-slackers-hud/releases' });
        return;
      }
      const data = (await resp.json()) as { tag_name?: string; html_url?: string; name?: string };
      const latest = (data.tag_name || '').replace(/^v/i, '').trim() || currentVersion;
      res.json({
        currentVersion,
        latestVersion: latest,
        updateAvailable: latest !== currentVersion,
        releaseName: data.name || data.tag_name || latest,
        url: data.html_url || 'https://github.com/rattie94/Fudging-slackers-hud/releases',
      });
    } catch {
      res.json({ currentVersion, updateAvailable: false, latestVersion: currentVersion, url: 'https://github.com/rattie94/Fudging-slackers-hud/releases' });
    }
  });

  return router;
}

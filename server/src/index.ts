import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ChaseEngine } from './chase/engine.js';
import { ZwiftApiProvider } from './providers/zwift.js';
import { ZwiftLogWatcher } from './providers/zwiftLog.js';
import { FudgingSlackersBridgeProvider } from './providers/fsBridge.js';
import { NetSyncProvider } from './providers/netSync.js';
import { LocalStore } from './storage/store.js';
import { SegmentStore } from './storage/segmentStore.js';
import { SegmentReadClient } from './storage/segmentReadWorker.js';
import { RaceIntelStore } from './storage/raceIntelStore.js';
import { RideHistoryStore } from './storage/rideHistoryStore.js';
import { RaceIntelEngine } from './chase/raceIntelEngine.js';
import { createRaceIntelRouter } from './routes/raceIntel.js';
import { createRideHistoryRouter } from './routes/rideHistory.js';
import { PluginStore } from './plugins/pluginStore.js';
import { PluginManager } from './plugins/pluginManager.js';
import { HostCapabilityBroker } from './plugins/capabilityBroker.js';
import { WasmComputeManager } from './plugins/wasmRuntime.js';
import { createPluginsRouter } from './routes/plugins.js';
import { FudgingSlackersWsHub } from './ws/hub.js';
import { createApiRouter } from './routes/api.js';
import { zwiftRoadGraph } from './providers/zwiftRoadGraph.js';
import { ApiSecurityManager } from './security/apiSecurity.js';

export interface StartedServer {
  port: number;
  security: ApiSecurityManager;
  close: () => Promise<void>;
}

export async function startApiServer(options?: {
  port?: number;
  staticClientDir?: string;
  dataDir?: string;
}): Promise<StartedServer> {
  await zwiftRoadGraph.ensureLoaded();
  const PORT = options?.port ?? Number(process.env.PORT ?? 1080);
  const security = new ApiSecurityManager({ port: PORT, dataDir: options?.dataDir });

  const app = express();
  app.use(security.corsAndOriginMiddleware);
  app.use(express.json({ limit: '15mb' }));

  const httpServer = http.createServer(app);
  const store = new LocalStore(options?.dataDir);
  const segmentStore = new SegmentStore(options?.dataDir);
  const segmentReadClient = new SegmentReadClient(segmentStore.dbPath);
  const raceStore = new RaceIntelStore(options?.dataDir);
  const rideHistoryStore = new RideHistoryStore(options?.dataDir);
  const raceIntel = new RaceIntelEngine(raceStore, store);
  const pluginStore = new PluginStore(options?.dataDir);
  const pluginManager = new PluginManager(pluginStore, options?.dataDir);
  pluginManager.discover();
  const engine = new ChaseEngine(undefined, store, segmentStore, segmentReadClient);
  const capabilityBroker = new HostCapabilityBroker(pluginManager, pluginStore, engine);
  const wasmRuntime = new WasmComputeManager(pluginManager, pluginStore, capabilityBroker);
  // Start in clean idle state (0 W / 0.0 km/h / — BPM) until Zwift streams live ride data
  // or the user explicitly launches the Demo Simulator in Settings.
  engine.setStatus({
    source: 'manual',
    connected: false,
    message: 'Waiting for Zwift — start a ride to stream live data',
    lastUpdateTs: Date.now(),
  });
  engine.setIdleState();
  engine.resetTacticalSession();
  const wsHub = new FudgingSlackersWsHub(httpServer, engine, security);

  const broadcast = () => wsHub.broadcast();
  const zwiftProvider = new ZwiftApiProvider(engine, broadcast);
  const fsBridge = new FudgingSlackersBridgeProvider(engine, broadcast);
  const netSync = new NetSyncProvider(engine, broadcast);
  capabilityBroker.setNetSyncProvider(netSync);
  capabilityBroker.setRaceIntelStore(raceStore);
  capabilityBroker.setPenEntrantsProvider(zwiftProvider);
  const savedLogPath = store.getState().preferences?.customLogPath;
  const zwiftLogWatcher = new ZwiftLogWatcher(engine, broadcast, savedLogPath);
  zwiftLogWatcher.start();

  app.use(
    '/api',
    security.apiAuthMiddleware,
    createApiRouter(
      engine,
      zwiftProvider,
      zwiftLogWatcher,
      fsBridge,
      netSync,
      store,
      broadcast,
      () => wsHub.getClientCount(),
      security,
      (role) => wsHub.disconnectRole(role),
      segmentStore
    )
  );

  app.use(
    '/api/plugins',
    security.apiAuthMiddleware,
    createPluginsRouter(pluginManager, pluginStore, capabilityBroker, wasmRuntime)
  );

  app.use(
    '/api/race-intel',
    security.apiAuthMiddleware,
    createRaceIntelRouter(engine, raceIntel, raceStore)
  );

  app.use(
    '/api/ride-history',
    security.apiAuthMiddleware,
    createRideHistoryRouter(rideHistoryStore)
  );

  app.get('/health', (_req, res) => {
    res.json({ ok: true, port: PORT, ts: Date.now() });
  });

  if (options?.staticClientDir) {
    app.use(express.static(options.staticClientDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(options.staticClientDir!, 'index.html'));
    });
  }

  const tickInterval = setInterval(() => {
    engine.tick(1);
    raceIntel.processTelemetry(engine.getTelemetry());
    wsHub.broadcast();
  }, 1000);

  return new Promise((resolve, reject) => {
    httpServer.once('error', (err) => {
      clearInterval(tickInterval);
      zwiftLogWatcher.stop();
      zwiftProvider.disconnect();
      fsBridge.disconnect(false);
      netSync.disconnect();
      wsHub.close();
      reject(err);
    });
    httpServer.listen(PORT, () => {
      const addr = httpServer.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : PORT;
      security.setBoundPort(boundPort);
      console.log(`Fudging Slacker Hud Local API listening on http://localhost:${boundPort}`);
      console.log(`Live WebSocket stream at ws://localhost:${boundPort}/api/ws/events`);

      // Auto-connect saved Zwift login if enabled
      const savedCreds = store.getSavedZwiftCredentials();
      if (savedCreds && savedCreds.autoConnect) {
        void zwiftProvider.connect(savedCreds).catch((err) => {
          console.warn(
            'Auto-login to Zwift failed:',
            err instanceof Error ? err.message : String(err)
          );
        });
      }

      // Auto-connect Live Net-Connect room if saved
      const savedPrefs = store.getState().preferences;
      if (savedPrefs?.netAutoConnect && savedPrefs.netRoomCode) {
        netSync.connect({
          roomCode: savedPrefs.netRoomCode,
          role: savedPrefs.netRole ?? 'squad',
          brokerUrl: savedPrefs.netBrokerUrl ?? null,
        });
      }

      resolve({
        port: boundPort,
        security,
        close: () =>
          new Promise<void>((res) => {
            clearInterval(tickInterval);
            zwiftLogWatcher.stop();
            zwiftProvider.disconnect();
            fsBridge.disconnect(false);
            netSync.disconnect();
            wsHub.close();
            void Promise.all([
              segmentReadClient.close(),
              wasmRuntime.terminateAll(),
              capabilityBroker.shutdownAudio(),
            ]).finally(() => {
              raceIntel.finalizeActiveSession();
              raceStore.close();
              rideHistoryStore.close();
              segmentStore.close();
              pluginStore.close();
              httpServer.close(() => res());
            });
            setTimeout(() => res(), 1000);
          }),
      });
    });
  });
}

// Run standalone when invoked directly via `node dist/index.js` or `tsx src/index.ts`
const isDirectEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  void startApiServer();
}

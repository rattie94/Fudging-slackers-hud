import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { ChaseEngine } from './chase/engine.js';
import { ZwiftApiProvider } from './providers/zwift.js';
import { ZwiftLogWatcher } from './providers/zwiftLog.js';
import { FudgingSlackersBridgeProvider } from './providers/fsBridge.js';
import { NetSyncProvider } from './providers/netSync.js';
import { LocalStore } from './storage/store.js';
import { FudgingSlackersWsHub } from './ws/hub.js';
import { createApiRouter } from './routes/api.js';
import { zwiftRoadGraph } from './providers/zwiftRoadGraph.js';

export interface StartedServer {
  port: number;
  close: () => Promise<void>;
}

export async function startApiServer(options?: {
  port?: number;
  staticClientDir?: string;
}): Promise<StartedServer> {
  await zwiftRoadGraph.ensureLoaded();
  const PORT = options?.port ?? Number(process.env.PORT ?? 1080);

  const app = express();
  app.use(cors());
  app.use(express.json());

  const httpServer = http.createServer(app);
  const store = new LocalStore();
  const engine = new ChaseEngine(undefined, store);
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
  const wsHub = new FudgingSlackersWsHub(httpServer, engine);

  const broadcast = () => wsHub.broadcast();
  const zwiftProvider = new ZwiftApiProvider(engine, broadcast);
  const fsBridge = new FudgingSlackersBridgeProvider(engine, broadcast);
  const netSync = new NetSyncProvider(engine, broadcast);
  const savedLogPath = store.getState().preferences?.customLogPath;
  const zwiftLogWatcher = new ZwiftLogWatcher(engine, broadcast, savedLogPath);
  zwiftLogWatcher.start();

  app.use(
    '/api',
    createApiRouter(engine, zwiftProvider, zwiftLogWatcher, fsBridge, netSync, store, broadcast, () =>
      wsHub.getClientCount()
    )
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
        close: () =>
          new Promise<void>((res) => {
            clearInterval(tickInterval);
            zwiftLogWatcher.stop();
            zwiftProvider.disconnect();
            fsBridge.disconnect(false);
            netSync.disconnect();
            wsHub.close();
            httpServer.close(() => res());
            setTimeout(() => res(), 800);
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

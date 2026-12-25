import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ChaseEngine } from '../chase/engine.js';
import { redactTelemetryForObs, type ApiSecurityManager, type AuthRole } from '../security/apiSecurity.js';
import { isNearbyDiagEnabled, nearbyDiag } from '../diag/nearbyDiag.js';

interface ClientState {
  ws: WebSocket;
  role: AuthRole;
  subscriptions: Set<string>;
}

interface IncomingWsMsg {
  type?: string;
  uid?: string;
  data?: Record<string, unknown> & {
    method?: string;
    arg?: {
      event?: string;
    };
  };
}

interface AuthedIncomingMessage extends IncomingMessage {
  fsWsRole?: AuthRole;
}

export class FudgingSlackersWsHub {
  private wss: WebSocketServer;
  private clients = new Set<ClientState>();

  constructor(httpServer: HttpServer, private engine: ChaseEngine, private security?: ApiSecurityManager) {
    this.wss = new WebSocketServer({
      server: httpServer,
      path: '/api/ws/events',
      verifyClient: (info, cb) => {
        if (!this.security) {
          cb(true);
          return;
        }
        const req = info.req as AuthedIncomingMessage;
        const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
        if (!this.security.isAllowedOrigin(origin)) {
          cb(false, 403, 'Origin not allowed');
          return;
        }
        const url = new URL(req.url || '/api/ws/events', 'http://localhost');
        // Never allow reusable pair/OBS tokens in WebSocket upgrade URLs.
        if (url.searchParams.has('token') || url.searchParams.has('pairToken') || url.searchParams.has('obsToken')) {
          cb(false, 401, 'Reusable tokens are not allowed in WebSocket URLs; use wsTicket');
          return;
        }
        const wsTicket = url.searchParams.get('wsTicket');
        const ticketRole = this.security.consumeWsTicket(wsTicket);
        const resolved =
          ticketRole ??
          this.security.resolveRoleFromHeadersOrQuery({
            headers: req.headers,
          });
        if (!resolved) {
          cb(false, 401, 'Unauthorized');
          return;
        }
        req.fsWsRole = resolved;
        cb(true);
      },
    });
    // Prevent uncaught error when httpServer fails to bind (e.g. EADDRINUSE)
    this.wss.on('error', () => {});

    this.wss.on('connection', (ws, req: AuthedIncomingMessage) => {
      const role: AuthRole = req.fsWsRole ?? 'host';

      const client: ClientState = {
        ws,
        role,
        // Subscribe to 'chase' by default so simple WS clients get live state immediately
        subscriptions: new Set(['chase']),
      };
      this.clients.add(client);

      // Push initial snapshot
      this.sendTopic(client, 'chase', this.engine.getTelemetry());

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as IncomingWsMsg;
          this.handleClientMessage(client, msg);
        } catch {
          ws.send(JSON.stringify({ type: 'error', error: 'Invalid JSON payload' }));
        }
      });

      ws.on('close', () => {
        this.clients.delete(client);
      });
    });
  }

  private handleClientMessage(client: ClientState, msg: IncomingWsMsg) {
    const method = msg.data?.method;
    const event = msg.data?.arg?.event;

    if (msg.type === 'diag_client') {
      if (client.role === 'obs') {
        client.ws.send(JSON.stringify({ type: 'error', error: 'OBS clients are read-only' }));
        return;
      }
      if (isNearbyDiagEnabled() && msg.data) {
        nearbyDiag.record('client_rx', msg.data);
      }
      return;
    }

    if (msg.type === 'request' && method === 'subscribe' && event) {
      client.subscriptions.add(event);
      client.ws.send(
        JSON.stringify({
          type: 'response',
          uid: msg.uid ?? null,
          success: true,
          data: { subscribed: event, ...(isNearbyDiagEnabled() ? { diagNearby: true } : {}) },
        })
      );
      this.sendSnapshotForEvent(client, event);
      return;
    }

    if (msg.type === 'request' && method === 'unsubscribe' && event) {
      client.subscriptions.delete(event);
      client.ws.send(
        JSON.stringify({
          type: 'response',
          uid: msg.uid ?? null,
          success: true,
          data: { unsubscribed: event },
        })
      );
      return;
    }

    if (msg.type === 'ping') {
      client.ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
    }
  }

  private sendSnapshotForEvent(client: ClientState, event: string) {
    const telemetry = this.engine.getTelemetry();
    if (event === 'chase') {
      this.sendTopic(client, 'chase', client.role === 'obs' ? redactTelemetryForObs(telemetry) : telemetry);
    } else if (event === 'groups') {
      this.sendTopic(client, 'groups', telemetry.groups);
    } else if (event === 'athlete/watching') {
      this.sendTopic(client, 'athlete/watching', telemetry.watching);
    } else if (event === 'status') {
      this.sendTopic(client, 'status', this.engine.getStatus());
    }
  }

  private sendTopic(client: ClientState, event: string, data: unknown) {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    client.ws.send(
      JSON.stringify({
        type: 'event',
        event,
        ts: Date.now(),
        data,
      })
    );
  }

  public broadcast() {
    const telemetry = this.engine.getTelemetry();
    const status = this.engine.getStatus();
    if (isNearbyDiagEnabled() && this.clients.size > 0) {
      const sampleSet = new Set(nearbyDiag.getSampleIds());
      const ids = telemetry.nearby.map((r) => r.athleteId);
      const sampleInWs = ids.filter((id) => sampleSet.has(id));
      nearbyDiag.record(
        'ws_tx',
        {
          clients: this.clients.size,
          nearbyCount: telemetry.nearby.length,
          pelotonTotal: telemetry.peloton?.totalNearby ?? null,
          watchingId: telemetry.watching.id,
          sampleInWs,
        },
        telemetry.nearby.length === 0 ? undefined : 'ws_tx'
      );
    }

    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.subscriptions.has('chase')) {
        this.sendTopic(client, 'chase', client.role === 'obs' ? redactTelemetryForObs(telemetry) : telemetry);
      }
      if (client.subscriptions.has('groups')) {
        this.sendTopic(client, 'groups', telemetry.groups);
      }
      if (client.subscriptions.has('athlete/watching')) {
        this.sendTopic(client, 'athlete/watching', telemetry.watching);
      }
      if (client.subscriptions.has('status')) {
        this.sendTopic(client, 'status', status);
      }
    }
  }

  public getClientCount(): number {
    return this.clients.size;
  }

  public disconnectRole(role: AuthRole) {
    for (const client of [...this.clients]) {
      if (client.role === role) {
        try {
          client.ws.close(4001, 'Token rotated');
        } catch {
          // ignore
        }
        this.clients.delete(client);
      }
    }
  }

  public close() {
    for (const client of this.clients) {
      try {
        client.ws.terminate();
      } catch {
        // ignore
      }
    }
    this.clients.clear();
    this.wss.close();
  }
}

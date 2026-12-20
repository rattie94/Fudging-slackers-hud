import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { ChaseEngine } from '../chase/engine.js';

interface ClientState {
  ws: WebSocket;
  subscriptions: Set<string>;
}

interface IncomingWsMsg {
  type?: string;
  uid?: string;
  data?: {
    method?: string;
    arg?: {
      event?: string;
    };
  };
}

export class FudgingSlackersWsHub {
  private wss: WebSocketServer;
  private clients = new Set<ClientState>();

  constructor(httpServer: HttpServer, private engine: ChaseEngine) {
    this.wss = new WebSocketServer({ server: httpServer, path: '/api/ws/events' });
    // Prevent uncaught error when httpServer fails to bind (e.g. EADDRINUSE)
    this.wss.on('error', () => {});

    this.wss.on('connection', (ws) => {
      const client: ClientState = {
        ws,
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

    if (msg.type === 'request' && method === 'subscribe' && event) {
      client.subscriptions.add(event);
      client.ws.send(
        JSON.stringify({
          type: 'response',
          uid: msg.uid ?? null,
          success: true,
          data: { subscribed: event },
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
      this.sendTopic(client, 'chase', telemetry);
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

    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.subscriptions.has('chase')) {
        this.sendTopic(client, 'chase', telemetry);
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

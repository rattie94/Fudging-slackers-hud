import WebSocket from 'ws';
import type { ChaseEngine } from '../chase/engine.js';
import { nearbyDiag } from '../diag/nearbyDiag.js';
import type { FsGroup, FsNearbyRider } from '../types.js';

/**
 * Optional Fudging Slackers Local WebSocket Bridge (e.g. ws://127.0.0.1:1080/api/ws/events).
 * Subscribes to live `nearby`, `groups`, and `athlete/watching` feeds so another local
 * Fudging Slackers HUD node can mirror the full peloton directly into Fudging Slacker Hud.
 */
export class FudgingSlackersBridgeProvider {
  private ws: WebSocket | null = null;
  private upstreamUrl: string | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private connected = false;
  private lastError: string | null = null;

  constructor(private engine: ChaseEngine, private onBroadcast: () => void) {}

  public getStatus() {
    return {
      connected: this.connected,
      upstreamUrl: this.upstreamUrl,
      lastError: this.lastError,
    };
  }

  public connect(url: string) {
    this.disconnect(false);
    this.upstreamUrl = url;
    this.lastError = null;
    this.openSocket(url);
  }

  public disconnect(resetStatus = true) {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.removeAllListeners();
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.connected = false;
    this.upstreamUrl = null;
    if (resetStatus && this.engine.getStatus().source === 'fs-bridge') {
      this.engine.setStatus({
        source: 'manual',
        connected: false,
        message: 'Waiting for Zwift — start a ride to stream live data',
        upstreamUrl: null,
      });
      this.engine.setIdleState();
      this.onBroadcast();
    }
  }

  private openSocket(url: string) {
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on('open', () => {
      this.connected = true;
      this.lastError = null;
      this.engine.setStatus({
        source: 'fs-bridge',
        connected: true,
        message: `Fudging Slackers Bridge Live (${url})`,
        upstreamUrl: url,
        lastUpdateTs: Date.now(),
      });
      for (const ev of ['nearby', 'groups', 'athlete/watching']) {
        ws.send(
          JSON.stringify({
            type: 'request',
            uid: `sub-${ev}`,
            data: { method: 'subscribe', arg: { event: ev } },
          })
        );
      }
      this.onBroadcast();
    });

    ws.on('message', (buf) => {
      try {
        const msg = JSON.parse(buf.toString()) as {
          type?: string;
          event?: string;
          data?: unknown;
        };
        if (msg.type !== 'event' || !msg.data) return;
        this.handleEvent(msg.event || '', msg.data);
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('error', (err) => {
      this.lastError = err.message;
      this.connected = false;
      this.onBroadcast();
    });

    ws.on('close', () => {
      this.connected = false;
      if (this.upstreamUrl === url) {
        this.reconnectTimer = setTimeout(() => {
          if (this.upstreamUrl === url) this.openSocket(url);
        }, 4000);
      }
      this.onBroadcast();
    });
  }

  private handleEvent(event: string, data: unknown) {
    if (event === 'nearby' && Array.isArray(data)) {
      const mapped: FsNearbyRider[] = data
        .filter((item): item is Record<string, any> => Boolean(item && typeof item === 'object'))
        .map((r) => {
          const st = r.state || {};
          const ath = r.athlete || {};
          const powerW = Math.round(st.power ?? 0);
          const weight = ath.weight ?? r.weight ?? 75;
          const wkg =
            typeof st.wkg === 'number'
              ? Number(st.wkg.toFixed(1))
              : powerW > 0 && weight > 0
                ? Number((powerW / weight).toFixed(1))
                : 0;
          const fullName =
            ath.sanitizedFullname ||
            ath.fullname ||
            `${ath.firstName ?? ''} ${ath.lastName ?? ''}`.trim() ||
            `Rider #${r.athleteId ?? st.id ?? 0}`;
          return {
            athleteId: Number(r.athleteId ?? st.id ?? 0),
            fullName,
            pen: r.eventSubgroupId ? String(r.eventSubgroupId) : '—',
            gapSec: Math.round(r.gap ?? 0),
            speedKmh: Number((st.speed ?? 0).toFixed(1)),
            powerW,
            wkg,
            heartrate: st.heartrate > 0 ? Math.round(st.heartrate) : null,
            distanceKm: Number(((st.distance ?? 0) / 1000).toFixed(1)),
            isWatching: Boolean(r.watching),
          };
        })
        .filter((r) => r.athleteId > 0)
        .sort((a, b) => a.gapSec - b.gapSec);

      if (mapped.length > 0) {
        nearbyDiag.record('fs_bridge_set_nearby', { count: mapped.length });
        this.engine.setNearby(mapped);
        this.onBroadcast();
      }
      return;
    }

    if (event === 'groups' && Array.isArray(data)) {
      const groups: FsGroup[] = data
        .filter((g): g is Record<string, any> => Boolean(g && typeof g === 'object'))
        .map((g, idx) => ({
          id: String(g.id ?? idx),
          label: g.watching ? this.engine.getConfig().chaserPen : `GROUP ${idx + 1}`,
          pen: g.watching ? this.engine.getConfig().chaserPen : `G${idx + 1}`,
          size: Array.isArray(g.athletes) ? g.athletes.length : 1,
          speedKmh: Number((g.speed ?? 0).toFixed(1)),
          powerW: Math.round(g.power ?? 0),
          wkg: typeof g.wkg === 'number' ? Number(g.wkg.toFixed(2)) : null,
          gapSec: Number(Math.abs(g.gap ?? 0).toFixed(1)),
          intervalSec: Number(Math.abs(g.gap ?? 0).toFixed(1)),
          distanceRemainingKm: this.engine.getConfig().courseKm,
          watching: Boolean(g.watching),
        }));
      if (groups.length > 0) {
        this.engine.setGroups(groups);
        this.onBroadcast();
      }
      return;
    }

    if (event === 'athlete/watching' && typeof data === 'object' && data !== null) {
      const r = data as Record<string, any>;
      const st = r.state || {};
      const ath = r.athlete || {};
      const power = Math.round(st.power ?? 0);
      const speed = Number((st.speed ?? 0).toFixed(1));
      const cur = this.engine.getTelemetry().watching;
      this.engine.setWatching({
        ...cur,
        id: Number(r.athleteId ?? st.id ?? cur.id),
        fullName:
          ath.sanitizedFullname ||
          ath.fullname ||
          `${ath.firstName ?? ''} ${ath.lastName ?? ''}`.trim() ||
          cur.fullName,
        weightKg: ath.weight ?? cur.weightKg,
        state: {
          ...cur.state,
          power,
          speed,
          heartrate: Math.round(st.heartrate ?? cur.state.heartrate),
          cadence: Math.round(st.cadence ?? cur.state.cadence),
          draft: Math.round(st.draft ?? cur.state.draft),
          distanceKm: Number(((st.distance ?? 0) / 1000).toFixed(2)),
          grade: Number(((st.grade ?? 0) * 100).toFixed(1)),
        },
      });
      this.engine.updateConfig({ powerW: power, speedKmh: speed });
      this.onBroadcast();
    }
  }
}

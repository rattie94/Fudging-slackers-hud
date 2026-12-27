import crypto from 'node:crypto';
import WebSocket from 'ws';
import type { ChaseEngine } from '../chase/engine.js';
import type { NetSyncRole, NetSyncStatus } from '../types.js';

export const DEFAULT_NET_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
] as const;

const TOPIC_PREFIX = 'fudgingslacker/v1/room';
const PEER_TTL_MS = 16_000;
export const MAX_NETSYNC_RX_BUFFER_BYTES = 64 * 1024;
export const MAX_NETSYNC_PACKET_BYTES = 8192;
export const MAX_NETSYNC_PAYLOAD_BYTES = 4096;

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates an unpredictable, human-readable Direct Connect room code (TTT-XXXX-XXXX).
 * Note: Room codes are shared-secret room identifiers, not cryptographic authentication.
 */
export function generateSecureRoomCode(): string {
  const bytes = crypto.randomBytes(8);
  let part1 = '';
  let part2 = '';
  for (let i = 0; i < 4; i += 1) {
    part1 += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    part2 += ROOM_CODE_ALPHABET[bytes[i + 4] % ROOM_CODE_ALPHABET.length];
  }
  return `TTT-${part1}-${part2}`;
}

function sanitizeNetText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

function hasForbiddenKeys(obj: object): boolean {
  return (
    Object.prototype.hasOwnProperty.call(obj, '__proto__') ||
    Object.prototype.hasOwnProperty.call(obj, 'constructor') ||
    Object.prototype.hasOwnProperty.call(obj, 'prototype')
  );
}

interface NetTelemetryPacket {
  v: 1;
  id: string;
  room: string;
  role: NetSyncRole;
  name: string;
  pen: string;
  distanceM: number;
  speedKmh: number;
  powerW: number;
  wkg: number;
  wPrimePct: number;
  heartrate: number;
  cadence: number;
  elapsedSec: number;
  powerUp: string | null;
  callout: string | null;
  ts: number;
}

interface TrackedNetPeer extends NetTelemetryPacket {
  receivedAtMs: number;
}

// ---------- Minimal Spec-Compliant MQTT 3.1.1 Wire Helpers ----------

function encodeRemainingLength(len: number): Buffer {
  const bytes: number[] = [];
  let x = len;
  do {
    let encodedByte = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) encodedByte |= 0x80;
    bytes.push(encodedByte);
  } while (x > 0);
  return Buffer.from(bytes);
}

function encodeMqttString(str: string): Buffer {
  const utf8 = Buffer.from(str, 'utf8');
  const out = Buffer.alloc(2 + utf8.length);
  out.writeUInt16BE(utf8.length, 0);
  utf8.copy(out, 2);
  return out;
}

function buildMqttConnect(clientId: string, keepAliveSec = 25): Buffer {
  const variableHeader = Buffer.concat([
    encodeMqttString('MQTT'),
    Buffer.from([0x04, 0x02]), // Protocol Level 4 (3.1.1), Clean Session = 1
    Buffer.from([(keepAliveSec >> 8) & 0xff, keepAliveSec & 0xff]),
  ]);
  const payload = encodeMqttString(clientId);
  const body = Buffer.concat([variableHeader, payload]);
  return Buffer.concat([Buffer.from([0x10]), encodeRemainingLength(body.length), body]);
}

function buildMqttSubscribe(packetId: number, topicFilter: string): Buffer {
  const variableHeader = Buffer.from([(packetId >> 8) & 0xff, packetId & 0xff]);
  const payload = Buffer.concat([encodeMqttString(topicFilter), Buffer.from([0x00])]); // QoS 0
  const body = Buffer.concat([variableHeader, payload]);
  return Buffer.concat([Buffer.from([0x82]), encodeRemainingLength(body.length), body]);
}

function buildMqttPublish(topic: string, payloadStr: string): Buffer {
  const topicBuf = encodeMqttString(topic);
  const payloadBuf = Buffer.from(payloadStr, 'utf8');
  const body = Buffer.concat([topicBuf, payloadBuf]);
  // QoS 0, DUP 0, RETAIN 0 -> 0x30
  return Buffer.concat([Buffer.from([0x30]), encodeRemainingLength(body.length), body]);
}

function buildMqttPingReq(): Buffer {
  return Buffer.from([0xc0, 0x00]);
}

function buildMqttDisconnect(): Buffer {
  return Buffer.from([0xe0, 0x00]);
}

/**
 * Live Net-Connect Provider:
 * Connects 2 or more Fudging Slacker Hud computers anywhere over the internet
 * using a shared Room Code over TLS WebSockets (MQTT 3.1.1 WSS) with zero port-forwarding
 * or server setup required. Powers:
 *  - Sub-second 1Hz Chase Race time tracking (Target Pen PC <-> Chaser Pen PC <-> DS Observer)
 *  - Live FS Squad & TTT sync (Power, W/kg, W'bal %, Speed, Distance, Gaps, Power-Ups, Callouts)
 */
export class NetSyncProvider {
  private readonly clientId: string;
  private ws: WebSocket | null = null;
  private rxBuf: Buffer = Buffer.alloc(0);

  private roomCode: string | null = null;
  private role: NetSyncRole = 'squad';
  private customBrokerUrl: string | null = null;
  private brokerIndex = 0;

  private connected = false;
  private connecting = false;
  private intentionalDisconnect = false;
  private lastError: string | null = null;
  private latencyMs: number | null = null;
  private pingSentAtMs: number | null = null;
  private nextPacketId = 1;

  private peers = new Map<string, TrackedNetPeer>();
  private publishTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectDelayMs = 2000;
  private connectionOwner: 'host' | 'plugin' | null = null;
  private owningPluginId: string | null = null;

  constructor(
    private engine: ChaseEngine,
    private onBroadcast: () => void,
    clientIdOverride?: string
  ) {
    this.clientId =
      clientIdOverride || `fshud-${crypto.randomBytes(5).toString('hex')}`;
  }

  public getClientId(): string {
    return this.clientId;
  }

  public getActiveBrokerUrl(): string {
    if (this.customBrokerUrl && this.customBrokerUrl.trim()) {
      return this.customBrokerUrl.trim();
    }
    return DEFAULT_NET_BROKERS[this.brokerIndex % DEFAULT_NET_BROKERS.length];
  }

  public getStatus(): NetSyncStatus {
    const now = Date.now();
    this.pruneStalePeers(now);

    let targetConnected = this.connected && this.role === 'target';
    let chaserConnected = this.connected && this.role === 'chaser';
    for (const p of this.peers.values()) {
      if (p.role === 'target') targetConnected = true;
      if (p.role === 'chaser') chaserConnected = true;
    }

    return {
      connected: this.connected,
      connecting: this.connecting,
      roomCode: this.roomCode,
      role: this.role,
      brokerUrl: this.getActiveBrokerUrl(),
      peerCount: this.peers.size + (this.connected ? 1 : 0),
      targetConnected,
      chaserConnected,
      chaseSyncActive: this.connected && targetConnected && chaserConnected,
      latencyMs: this.latencyMs,
      lastError: this.lastError,
    };
  }

  public getConnectionOwner(): { owner: 'host' | 'plugin' | null; pluginId: string | null } {
    return { owner: this.connectionOwner, pluginId: this.owningPluginId };
  }

  public disconnectIfOwnedByPlugin(pluginId: string): boolean {
    if (this.connectionOwner === 'plugin' && this.owningPluginId === pluginId) {
      this.disconnect();
      return true;
    }
    return false;
  }

  public connect(options: {
    roomCode: string;
    role?: NetSyncRole;
    brokerUrl?: string | null;
    owner?: 'host' | 'plugin';
    pluginId?: string | null;
  }): NetSyncStatus {
    const cleanRoom = options.roomCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, 24);
    if (!cleanRoom) {
      this.disconnect();
      return this.getStatus();
    }

    const reqOwner: 'host' | 'plugin' = options.owner === 'plugin' ? 'plugin' : 'host';
    if (
      reqOwner === 'plugin' &&
      this.connectionOwner === 'host' &&
      (this.connected || this.connecting) &&
      this.roomCode &&
      this.roomCode !== cleanRoom
    ) {
      throw new Error('Cannot override active host Settings Hub Direct Connect room');
    }

    const nextRole: NetSyncRole = options.role ?? this.role ?? 'squad';
    const nextBroker = options.brokerUrl?.trim() || null;

    const alreadySame =
      this.roomCode === cleanRoom &&
      this.customBrokerUrl === nextBroker &&
      (this.connected || this.connecting);

    this.role = nextRole;
    this.roomCode = cleanRoom;
    this.customBrokerUrl = nextBroker;
    this.connectionOwner = reqOwner;
    this.owningPluginId = reqOwner === 'plugin' ? options.pluginId ?? null : null;
    this.engine.setSquadRoom(cleanRoom);
    this.engine.setNetSyncStatus(this.getStatus());

    if (alreadySame) {
      // Immediately publish updated role & recompute chase pairing
      this.publishLocalState();
      this.reconcilePeersToEngine(Date.now());
      this.onBroadcast();
      return this.getStatus();
    }

    this.teardownSocket();
    this.peers.clear();
    this.intentionalDisconnect = false;
    this.lastError = null;
    this.reconnectDelayMs = 2000;
    this.openSocket();
    return this.getStatus();
  }

  public setRole(role: NetSyncRole): NetSyncStatus {
    this.role = role;
    this.engine.setNetSyncStatus(this.getStatus());
    if (this.connected) {
      this.publishLocalState();
      this.reconcilePeersToEngine(Date.now());
    }
    this.onBroadcast();
    return this.getStatus();
  }

  public publishNow() {
    if (this.connected) {
      this.publishLocalState();
    }
  }

  public disconnect() {
    this.intentionalDisconnect = true;
    this.roomCode = null;
    this.connectionOwner = null;
    this.owningPluginId = null;
    this.connected = false;
    this.connecting = false;
    this.latencyMs = null;
    this.lastError = null;
    this.peers.clear();
    this.teardownSocket();
    this.engine.clearNetChaseSync();
    this.engine.setSquadRoom(null);
    this.engine.setNetSyncStatus(this.getStatus());
    this.onBroadcast();
  }

  private teardownSocket() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.publishTimer) {
      clearInterval(this.publishTimer);
      this.publishTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(buildMqttDisconnect());
        }
        this.ws.removeAllListeners();
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.rxBuf = Buffer.alloc(0);
    this.connected = false;
    this.connecting = false;
  }

  private openSocket() {
    if (!this.roomCode || this.intentionalDisconnect) return;
    const url = this.getActiveBrokerUrl();
    this.connecting = true;
    this.connected = false;
    this.engine.setNetSyncStatus(this.getStatus());
    this.onBroadcast();

    let socket: WebSocket;
    try {
      socket = new WebSocket(url, ['mqtt'], { handshakeTimeout: 8000 });
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Invalid relay URL';
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.on('open', () => {
      if (this.ws !== socket) return;
      try {
        socket.send(buildMqttConnect(this.clientId, 25));
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'MQTT connect failed';
        socket.close();
      }
    });

    socket.on('message', (data: WebSocket.RawData) => {
      if (this.ws !== socket) return;
      const chunk = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data as ArrayBuffer);
      if (this.rxBuf.length + chunk.length > MAX_NETSYNC_RX_BUFFER_BYTES) {
        this.rxBuf = Buffer.alloc(0);
        this.lastError = 'Relay receive buffer limit exceeded; frame dropped';
        return;
      }
      this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
      this.drainMqttPackets();
    });

    socket.on('error', (err) => {
      if (this.ws !== socket) return;
      this.lastError = err.message || 'Relay connection error';
    });

    socket.on('close', () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.connected = false;
      this.connecting = false;
      if (this.publishTimer) {
        clearInterval(this.publishTimer);
        this.publishTimer = null;
      }
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.engine.clearNetChaseSync();
      this.engine.setNetSyncStatus(this.getStatus());
      this.onBroadcast();

      if (!this.intentionalDisconnect && this.roomCode) {
        this.scheduleReconnect();
      }
    });
  }

  private scheduleReconnect() {
    if (this.intentionalDisconnect || !this.roomCode) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (!this.customBrokerUrl) {
      this.brokerIndex = (this.brokerIndex + 1) % DEFAULT_NET_BROKERS.length;
    }
    const wait = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(20_000, Math.round(this.reconnectDelayMs * 1.5));
    this.connecting = true;
    this.engine.setNetSyncStatus(this.getStatus());
    this.onBroadcast();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, wait);
  }

  private drainMqttPackets() {
    while (this.rxBuf.length >= 2) {
      const headerByte = this.rxBuf[0];
      const packetType = headerByte >> 4;

      // Decode variable-length Remaining Length
      let multiplier = 1;
      let remainingLength = 0;
      let offset = 1;
      let encodedByte = 0;
      let completeLength = false;
      while (offset < this.rxBuf.length) {
        encodedByte = this.rxBuf[offset];
        remainingLength += (encodedByte & 0x7f) * multiplier;
        offset += 1;
        if ((encodedByte & 0x80) === 0) {
          completeLength = true;
          break;
        }
        multiplier *= 128;
        if (offset > 5) {
          // Malformed packet; reset buffer
          this.rxBuf = Buffer.alloc(0);
          return;
        }
      }
      if (!completeLength) return;
      if (remainingLength > MAX_NETSYNC_PACKET_BYTES) {
        this.rxBuf = Buffer.alloc(0);
        this.lastError = 'Oversized MQTT packet rejected';
        return;
      }
      const totalPacketLen = offset + remainingLength;
      if (this.rxBuf.length < totalPacketLen) return;

      const body = this.rxBuf.subarray(offset, totalPacketLen);
      this.rxBuf = this.rxBuf.subarray(totalPacketLen);

      this.handleMqttPacket(packetType, headerByte, body);
    }
  }

  private handleMqttPacket(packetType: number, headerByte: number, body: Buffer) {
    // CONNACK (2)
    if (packetType === 2) {
      const returnCode = body.length >= 2 ? body[1] : 1;
      if (returnCode !== 0) {
        this.lastError = `Relay refused connection (code ${returnCode})`;
        this.ws?.close();
        return;
      }
      this.connected = true;
      this.connecting = false;
      this.lastError = null;
      this.reconnectDelayMs = 2000;

      // Subscribe to room topic
      if (this.roomCode && this.ws?.readyState === WebSocket.OPEN) {
        const pid = this.nextPacketId++ & 0xffff || 1;
        this.ws.send(buildMqttSubscribe(pid, `${TOPIC_PREFIX}/${this.roomCode}/+`));
      }

      // Start 1Hz telemetry broadcast + 20s keepalive ping
      this.publishLocalState();
      if (this.publishTimer) clearInterval(this.publishTimer);
      this.publishTimer = setInterval(() => {
        this.publishLocalState();
        this.reconcilePeersToEngine(Date.now());
      }, 1000);

      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.pingSentAtMs = Date.now();
          this.ws.send(buildMqttPingReq());
        }
      }, 20_000);

      // Immediate ping to display live RTT latency right away
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.pingSentAtMs = Date.now();
        this.ws.send(buildMqttPingReq());
      }

      this.engine.setNetSyncStatus(this.getStatus());
      this.onBroadcast();
      return;
    }

    // PINGRESP (13)
    if (packetType === 13) {
      if (this.pingSentAtMs !== null) {
        this.latencyMs = Math.max(1, Date.now() - this.pingSentAtMs);
        this.pingSentAtMs = null;
        this.engine.setNetSyncStatus(this.getStatus());
        this.onBroadcast();
      }
      return;
    }

    // PUBLISH (3)
    if (packetType === 3) {
      if (body.length < 2) return;
      const topicLen = body.readUInt16BE(0);
      let pos = 2 + topicLen;
      const qos = (headerByte >> 1) & 0x03;
      if (qos > 0) pos += 2; // skip packet identifier if QoS > 0
      if (pos > body.length) return;
      const payloadBuf = body.subarray(pos);
      if (payloadBuf.length > MAX_NETSYNC_PAYLOAD_BYTES) return;
      this.handleIncomingPayload(payloadBuf.toString('utf8'));
    }
  }

  private handleIncomingPayload(payloadStr: string) {
    if (Buffer.byteLength(payloadStr, 'utf8') > MAX_NETSYNC_PAYLOAD_BYTES) return;
    try {
      const parsed = JSON.parse(payloadStr) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenKeys(parsed)) {
        return;
      }
      const pkt = parsed as Partial<NetTelemetryPacket>;
      if (pkt.v !== 1 || typeof pkt.id !== 'string' || !pkt.id.trim() || pkt.id === this.clientId) {
        return;
      }
      if (!this.roomCode || pkt.room !== this.roomCode) return;

      const peerId = sanitizeNetText(pkt.id, 48);
      if (!peerId) return;

      const peer: TrackedNetPeer = {
        v: 1,
        id: peerId,
        room: this.roomCode,
        role:
          pkt.role === 'target' || pkt.role === 'chaser' || pkt.role === 'observer'
            ? pkt.role
            : 'squad',
        name: sanitizeNetText(pkt.name, 40) || 'FS Rider',
        pen: sanitizeNetText(pkt.pen, 12),
        distanceM: Number.isFinite(Number(pkt.distanceM)) ? Math.max(0, Number(pkt.distanceM)) : 0,
        speedKmh: Number.isFinite(Number(pkt.speedKmh)) ? Math.max(0, Math.min(120, Number(pkt.speedKmh))) : 0,
        powerW: Number.isFinite(Number(pkt.powerW)) ? Math.max(0, Math.min(2500, Math.round(Number(pkt.powerW)))) : 0,
        wkg: Number.isFinite(Number(pkt.wkg)) ? Math.max(0, Math.min(15, Number(pkt.wkg))) : 0,
        wPrimePct: Number.isFinite(Number(pkt.wPrimePct)) ? Math.max(0, Math.min(100, Number(pkt.wPrimePct))) : 100,
        heartrate: Number.isFinite(Number(pkt.heartrate)) ? Math.max(0, Math.min(240, Math.round(Number(pkt.heartrate)))) : 0,
        cadence: Number.isFinite(Number(pkt.cadence)) ? Math.max(0, Math.min(220, Math.round(Number(pkt.cadence)))) : 0,
        elapsedSec: Number.isFinite(Number(pkt.elapsedSec)) ? Math.max(0, Math.round(Number(pkt.elapsedSec))) : 0,
        powerUp: pkt.powerUp ? sanitizeNetText(pkt.powerUp, 24) || null : null,
        callout: pkt.callout ? sanitizeNetText(pkt.callout, 60) || null : null,
        ts: Number.isFinite(Number(pkt.ts)) ? Number(pkt.ts) : Date.now(),
        receivedAtMs: Date.now(),
      };

      this.peers.set(peer.id, peer);
      this.reconcilePeersToEngine(peer.receivedAtMs);
      this.onBroadcast();
    } catch {
      // Ignore non-JSON or malformed messages
    }
  }

  private buildLocalPacket(): NetTelemetryPacket | null {
    if (!this.roomCode) return null;
    const tel = this.engine.getTelemetry();
    const myNearby = (tel.nearby ?? []).find((r) => r.isWatching);
    const localMember = (tel.squad?.members ?? []).find((m) => m.id === 'local');
    const weight = tel.watching.weightKg ?? tel.config.riderWeightKg ?? 75;
    const powerW = Math.round(tel.watching.state.power || tel.config.powerW || 0);
    const wkg =
      weight > 25 ? Number((powerW / weight).toFixed(2)) : 0;
    const distanceM = Math.round(
      Math.max(0, (tel.watching.state.distanceKm || tel.route.riddenKm || 0) * 1000)
    );

    return {
      v: 1,
      id: this.clientId,
      room: this.roomCode,
      role: this.role,
      name: tel.watching.fullName || 'FS Rider',
      pen: tel.watching.pen || tel.config.chaserPen || '',
      distanceM,
      speedKmh: Number((tel.watching.state.speed || tel.config.speedKmh || 0).toFixed(1)),
      powerW,
      wkg,
      wPrimePct: Math.round(tel.tactical?.wPrimePct ?? 100),
      heartrate: Math.round(tel.watching.state.heartrate || 0),
      cadence: Math.round(tel.watching.state.cadence || 0),
      elapsedSec: Math.round(tel.watching.state.elapsedSec || tel.config.elapsedSec || 0),
      powerUp: myNearby?.activePowerUp?.id ?? localMember?.powerUp ?? null,
      callout: localMember?.callout ?? null,
      ts: Date.now(),
    };
  }

  private publishLocalState() {
    if (!this.connected || !this.roomCode || this.ws?.readyState !== WebSocket.OPEN) return;
    const pkt = this.buildLocalPacket();
    if (!pkt) return;
    try {
      const topic = `${TOPIC_PREFIX}/${this.roomCode}/${this.clientId}`;
      this.ws.send(buildMqttPublish(topic, JSON.stringify(pkt)));
    } catch {
      // ignore transient write error
    }
  }

  private pruneStalePeers(nowMs: number) {
    for (const [id, peer] of this.peers.entries()) {
      if (nowMs - peer.receivedAtMs > PEER_TTL_MS) {
        this.peers.delete(id);
      }
    }
  }

  private reconcilePeersToEngine(nowMs: number) {
    this.pruneStalePeers(nowMs);
    if (!this.roomCode) return;

    const local = this.buildLocalPacket();
    const myDistM = local?.distanceM ?? 0;
    const refSpeedMps = Math.max(5, (local?.speedKmh || 34) / 3.6);

    const targetPool: NetTelemetryPacket[] = [];
    const chaserPool: NetTelemetryPacket[] = [];

    if (local && this.role === 'target') targetPool.push(local);
    if (local && this.role === 'chaser') chaserPool.push(local);

    for (const peer of this.peers.values()) {
      const deltaM = peer.distanceM - myDistM;
      const gapSec =
        this.role === 'observer'
          ? 0
          : Math.round(deltaM / Math.max(5, (peer.speedKmh || local?.speedKmh || 34) / 3.6 || refSpeedMps));

      this.engine.upsertSquadMember({
        id: `net:${peer.id}`,
        roomCode: this.roomCode,
        name: peer.name,
        role: peer.role,
        powerW: peer.powerW,
        wkg: peer.wkg,
        wPrimePct: peer.wPrimePct,
        speedKmh: peer.speedKmh,
        distanceKm: Number((peer.distanceM / 1000).toFixed(2)),
        powerUp: peer.powerUp,
        gapSec,
        callout: peer.callout,
      });

      if (peer.role === 'target') targetPool.push(peer);
      if (peer.role === 'chaser') chaserPool.push(peer);
    }

    // Sub-second internet Chase Race time tracking whenever both Target & Chaser peers are online!
    if (targetPool.length > 0 && chaserPool.length > 0) {
      // Lead rider / front pack of each pen
      const pickLead = (arr: NetTelemetryPacket[]) => {
        const sorted = [...arr].sort((a, b) => b.distanceM - a.distanceM);
        const lead = sorted[0];
        const pack = sorted.filter((p) => lead.distanceM - p.distanceM <= 150);
        const avgDist = pack.reduce((s, p) => s + p.distanceM, 0) / pack.length;
        const avgSpeed = pack.reduce((s, p) => s + p.speedKmh, 0) / pack.length;
        const avgPower = pack.reduce((s, p) => s + p.powerW, 0) / pack.length;
        return {
          name: lead.name,
          distanceM: avgDist,
          speedKmh: Number(avgSpeed.toFixed(1)),
          powerW: Math.round(avgPower),
          elapsedSec: lead.elapsedSec,
          riderCount: arr.length,
        };
      };

      const targetAgg = pickLead(targetPool);
      const chaserAgg = pickLead(chaserPool);
      this.engine.ingestNetChasePair(targetAgg, chaserAgg, nowMs);
    } else {
      this.engine.clearNetChaseSync();
    }

    this.engine.setNetSyncStatus(this.getStatus());
  }
}

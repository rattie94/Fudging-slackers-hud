import crypto from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import {
  decodeLoginResponse,
  decodeServerToClient,
  encodeClientToServer,
  encodeLoginRequest,
  encodeTcpHello,
  encodeUdpHello,
  type DecodedChatMessage,
  type DecodedPlayerState,
  type RelayServerEndpoint,
} from './zwiftProto.js';
import { UDP_RIDER_RETENTION_MS } from '../chase/nearbyFeed.js';
import { isNearbyDiagEnabled, nearbyDiag } from '../diag/nearbyDiag.js';

const ZWIFT_HOST = 'https://us-or-rly101.zwift.com';
const ZWIFT_EPOCH_MS = Date.UTC(2014, 0, 1, 0, 0, 0);

const DEVICE_RELAY = 1;

const CHAN_UDP_CLIENT = 1;
const CHAN_UDP_SERVER = 2;
const CHAN_TCP_CLIENT = 3;
const CHAN_TCP_SERVER = 4;

const FLAG_RELAY_ID = 0x04;
const FLAG_CONN_ID = 0x02;
const FLAG_SEQNO = 0x01;

export const WORLD_TO_COURSE_ID: Record<number, number> = {
  1: 6, // Watopia
  2: 2, // Richmond
  3: 7, // London
  4: 8, // New York
  5: 9, // Innsbruck
  6: 10, // Bologna
  7: 11, // Yorkshire
  8: 12, // Crit City
  9: 13, // Makuri Islands
  10: 14, // France
  11: 15, // Paris
  13: 17, // Scotland
};

export interface ZwiftRelayStatus {
  enabled: boolean;
  state: 'idle' | 'connecting' | 'connected' | 'streaming' | 'error';
  relayId: number | null;
  tcpHost: string | null;
  udpHost: string | null;
  watchingRiderId: number | null;
  worldId: number;
  packetsTx: number;
  packetsRx: number;
  tcpRx?: number;
  udpRx?: number;
  udpPoolSize?: number;
  rawBytesRx: number;
  zwifters?: number;
  decryptErrors: number;
  nearbyTracked: number;
  lastPacketTs: number | null;
  lastError: string | null;
  rxFields?: string | null;
  simultLogin?: boolean;
}

export function buildZwiftIv(
  deviceType: number,
  channelType: number,
  connId: number,
  seqno: number
): Buffer {
  const iv = Buffer.alloc(12);
  iv.writeUInt16BE(0, 0);
  iv.writeUInt16BE(deviceType & 0xffff, 2);
  iv.writeUInt16BE(channelType & 0xffff, 4);
  iv.writeUInt16BE(connId & 0xffff, 6);
  iv.writeUInt32BE(seqno >>> 0, 8);
  return iv;
}

export function encryptZwiftPacket(opts: {
  aesKey: Buffer;
  deviceType: number;
  channelType: number;
  relayId: number;
  connId: number;
  seqno: number;
  payload: Buffer;
  includeRelayId?: boolean;
  includeConnId?: boolean;
  includeSeqno?: boolean;
}): Buffer {
  const includeRelay = opts.includeRelayId ?? true;
  const includeConn = opts.includeConnId ?? true;
  const includeSeq = opts.includeSeqno ?? true;

  let flags = 0;
  let headerLen = 1;
  if (includeRelay) {
    flags |= FLAG_RELAY_ID;
    headerLen += 4;
  }
  if (includeConn) {
    flags |= FLAG_CONN_ID;
    headerLen += 2;
  }
  if (includeSeq) {
    flags |= FLAG_SEQNO;
    headerLen += 4;
  }

  const header = Buffer.alloc(headerLen);
  let off = 0;
  header.writeUInt8(flags, off++);
  if (includeRelay) {
    header.writeUInt32BE(opts.relayId >>> 0, off);
    off += 4;
  }
  if (includeConn) {
    header.writeUInt16BE(opts.connId & 0xffff, off);
    off += 2;
  }
  if (includeSeq) {
    header.writeUInt32BE(opts.seqno >>> 0, off);
  }

  const iv = buildZwiftIv(opts.deviceType, opts.channelType, opts.connId, opts.seqno);
  const cipher = crypto.createCipheriv('aes-128-gcm', opts.aesKey, iv, {
    authTagLength: 4,
  });
  cipher.setAAD(header);
  const enc = Buffer.concat([cipher.update(opts.payload), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([header, enc, tag]);
}

export function decryptZwiftPacket(opts: {
  aesKey: Buffer;
  deviceType: number;
  channelType: number;
  defaultConnId: number;
  defaultSeqno: number;
  packet: Buffer;
}): { plaintext: Buffer; connId: number; seqno: number; relayId?: number } {
  const { packet } = opts;
  if (packet.length < 6) {
    throw new Error(`Packet too short (${packet.length} bytes)`);
  }

  const flags = packet.readUInt8(0);
  let off = 1;
  let relayId: number | undefined;
  let connId = opts.defaultConnId;
  let seqno = opts.defaultSeqno;

  if (flags & FLAG_RELAY_ID) {
    if (off + 4 > packet.length - 4) throw new Error('Truncated relayId');
    relayId = packet.readUInt32BE(off);
    off += 4;
  }
  if (flags & FLAG_CONN_ID) {
    if (off + 2 > packet.length - 4) throw new Error('Truncated connId');
    connId = packet.readUInt16BE(off);
    off += 2;
  }
  if (flags & FLAG_SEQNO) {
    if (off + 4 > packet.length - 4) throw new Error('Truncated seqno');
    seqno = packet.readUInt32BE(off);
    off += 4;
  }

  const header = packet.subarray(0, off);
  const ciphertext = packet.subarray(off, packet.length - 4);
  const authTag = packet.subarray(packet.length - 4);

  const iv = buildZwiftIv(opts.deviceType, opts.channelType, connId, seqno);
  const decipher = crypto.createDecipheriv('aes-128-gcm', opts.aesKey, iv, {
    authTagLength: 4,
  });
  decipher.setAAD(header);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return { plaintext, connId, seqno, relayId };
}

/**
 * Standalone Zwift Game Relay Spectator Client (TCP 3023 + UDP 3022 + AES-128-GCM).
 * Uses the secondary Monitor Zwift account to spectate any rider and stream live
 * PlayerStates for every nearby rider in their peloton directly into Fudging Slacker Hud
 * directly into Fudging Slacker Hud.
 */
export class ZwiftGameRelay {
  private aesKey: Buffer | null = null;
  private relayId: number | null = null;
  private monitorRiderId: number | null = null;
  private watchingRiderId: number | null = null;
  private worldId = 1;
  private tcpServers: RelayServerEndpoint[] = [];
  private udpServers: RelayServerEndpoint[] = [];

  private tcpSocket: net.Socket | null = null;
  private tcpRxBuf: Buffer = Buffer.alloc(0);
  private udpSocket: dgram.Socket | null = null;
  private activeUdpServer: RelayServerEndpoint | null = null;
  private activeTcpServer: RelayServerEndpoint | null = null;

  private heartbeatTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private getMonitorToken: (() => Promise<string>) | null = null;

  private tcpConnId = 0;
  private udpConnId = 0;
  private tcpTxSeq = 0;
  private tcpRxSeq = 0;
  private udpTxSeq = 0;
  private udpRxSeq = 0;
  private protoSeq = 1;
  private lastWorldTime = 0;
  private lastWorldAttributeTs = 0;
  private lastTcpHeartbeatAt = 0;
  private worldTimeOffset: number | null = null;
  private udpSynced = false;
  private udpConnected = false;
  private udpShardOpenedAt = 0;
  private udpLastRxAt = 0;
  private sessionOpenedAt = 0;
  private lastHelloRetryAt = 0;
  private udpShardOverrideIdx = -1;
  private sessionGen = 0;
  private isConnecting = false;
  private consecutiveReconnects = 0;
  private watchingPos: { x?: number; z?: number; yRaw?: number; f19?: number } = {};

  private liveStates = new Map<number, { state: DecodedPlayerState; receivedAt: number }>();
  private status: ZwiftRelayStatus = {
    enabled: false,
    state: 'idle',
    relayId: null,
    tcpHost: null,
    udpHost: null,
    watchingRiderId: null,
    worldId: 1,
    packetsTx: 0,
    packetsRx: 0,
    tcpRx: 0,
    udpRx: 0,
    udpPoolSize: 0,
    rawBytesRx: 0,
    decryptErrors: 0,
    nearbyTracked: 0,
    lastPacketTs: null,
    lastError: null,
  };

  constructor(
    private onPlayerStates: (states: DecodedPlayerState[]) => void,
    private onChatMessages?: (messages: DecodedChatMessage[]) => void
  ) {}

  public getStatus(): ZwiftRelayStatus {
    this.pruneStaleStates();
    return {
      ...this.status,
      nearbyTracked: this.liveStates.size,
    };
  }

  public isStreaming(): boolean {
    return (
      this.status.state === 'streaming' &&
      this.status.lastPacketTs !== null &&
      Date.now() - this.status.lastPacketTs <= 10_000 &&
      this.liveStates.size > 0
    );
  }

  public getLiveStates(): Array<{ state: DecodedPlayerState; receivedAt: number }> {
    this.pruneStaleStates();
    return Array.from(this.liveStates.values());
  }

  public async start(opts: {
    monitorRiderId: number;
    watchingRiderId: number;
    worldId: number;
    getMonitorToken: () => Promise<string>;
  }) {
    this.stop();
    this.monitorRiderId = opts.monitorRiderId;
    this.watchingRiderId = opts.watchingRiderId;
    this.worldId = opts.worldId || 1;
    this.getMonitorToken = opts.getMonitorToken;
    this.status = {
      ...this.status,
      enabled: true,
      state: 'connecting',
      watchingRiderId: this.watchingRiderId,
      worldId: this.worldId,
      packetsTx: 0,
      packetsRx: 0,
      tcpRx: 0,
      udpRx: 0,
      udpPoolSize: 0,
      rawBytesRx: 0,
      decryptErrors: 0,
      lastError: null,
    };

    await this.connectSession();
  }

  public setWatchTarget(
    watchingRiderId: number,
    worldId?: number,
    pos?: { x?: number; z?: number; yRaw?: number; f19?: number }
  ) {
    const worldChanged = Boolean(worldId && worldId > 0 && worldId !== this.worldId);
    const riderChanged = watchingRiderId !== this.watchingRiderId;
    this.watchingRiderId = watchingRiderId;
    this.status.watchingRiderId = watchingRiderId;
    if (worldId && worldId > 0) {
      this.worldId = worldId;
      this.status.worldId = worldId;
    }
    if (pos && (pos.x !== undefined || pos.z !== undefined || pos.f19 !== undefined)) {
      this.watchingPos = {
        x: pos.x ?? this.watchingPos.x,
        z: pos.z ?? this.watchingPos.z,
        yRaw: pos.yRaw ?? this.watchingPos.yRaw,
        f19: pos.f19 ?? this.watchingPos.f19,
      };
    }

    if (!this.status.enabled) return;

    if (worldChanged || riderChanged) {
      nearbyDiag.record('relay_liveStates_clear', {
        reason: worldChanged ? 'worldChanged' : 'riderChanged',
        prevSize: this.liveStates.size,
        worldId: this.worldId,
        watchingRiderId,
        udpHost: this.status.udpHost,
      });
      this.liveStates.clear();
      if (worldChanged) { this.watchingPos = {}; }
      this.udpShardOverrideIdx = -1;
    }

    if (worldChanged) {
      const targetCourse = WORLD_TO_COURSE_ID[this.worldId] ?? 6;
      const hasExactWorldUdp = this.udpServers.some((s) => s.courseId === targetCourse);
      if (!hasExactWorldUdp) {
        // New world's UDP pool wasn't in our current session — do a fresh login for the new world immediately
        this.reconnectNow(`Switched to World ${this.worldId}`);
        return;
      }
    }

    // Re-evaluate spatial UDP shard whenever world or watched rider's (x, z) changes
    if (this.udpServers.length > 0 && this.udpShardOverrideIdx < 0) {
      const best = this.pickBestUdpServer(this.worldId, this.watchingPos.x, this.watchingPos.z);
      if (best) {
        const bestHost = `${best.ip}:${best.port || 3024}`;
        if (bestHost !== this.status.udpHost) {
          this.activeUdpServer = best;
          this.status.udpHost = bestHost;
          this.openUdpSocketOnly();
          return;
        }
      }
    }

    // Self-verify spatial shard: if receiving UDP packets for >8s but neither watchingRiderId nor any
    // rider within 500m of watchingPos has appeared, rotate to the next UDP shard in this world's pool!
    if (
      this.udpServers.length > 1 &&
      this.udpShardOpenedAt > 0 &&
      Date.now() - this.udpShardOpenedAt > 8_000 &&
      (this.status.udpRx ?? 0) >= 6 &&
      this.watchingPos.x !== undefined &&
      this.watchingPos.z !== undefined &&
      !(this.watchingPos.x === 0 && this.watchingPos.z === 0)
    ) {
      const wx = this.watchingPos.x;
      const wz = this.watchingPos.z;
      const hasWatchedOrClose = Array.from(this.liveStates.values()).some(({ state: s }) => {
        if (this.watchingRiderId && s.id === this.watchingRiderId) return true;
        if (s.x !== undefined && s.z !== undefined && !(s.x === 0 && s.z === 0)) {
          return Math.hypot((s.x - wx) / 100, (s.z - wz) / 100) <= 500;
        }
        return false;
      });
      if (!hasWatchedOrClose) {
        const pool = this.getUdpPoolForWorld(this.worldId);
        if (pool.length > 1) {
          const curIdx = pool.findIndex(
            (s) => `${s.ip}:${s.port || 3024}` === this.status.udpHost
          );
          const nextIdx = (curIdx + 1) % pool.length;
          this.udpShardOverrideIdx = nextIdx;
          this.activeUdpServer = pool[nextIdx];
          this.status.udpHost = `${pool[nextIdx].ip}:${pool[nextIdx].port || 3024}`;
          nearbyDiag.record('relay_liveStates_clear', {
            reason: 'shard_rotate_8s',
            prevSize: this.liveStates.size,
            worldId: this.worldId,
            watchingRiderId: this.watchingRiderId,
            prevHost: this.status.udpHost,
            nextHost: `${pool[nextIdx].ip}:${pool[nextIdx].port || 3024}`,
          });
          this.liveStates.clear();
          this.openUdpSocketOnly();
          return;
        }
      }
    }

    if (
      (riderChanged || worldChanged) &&
      (this.status.state === 'connected' || this.status.state === 'streaming')
    ) {
      this.sendHeartbeat();
    }
  }

  public reconnectNow(reason?: string) {
    if (!this.status.enabled || !this.getMonitorToken) return;
    if (reason) {
      this.status.lastError = reason;
    }
    this.consecutiveReconnects = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    void this.connectSession();
  }

  public stop() {
    this.sessionGen++;
    this.isConnecting = false;
    this.status.enabled = false;
    this.status.state = 'idle';
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.closeSockets();
    nearbyDiag.record('relay_liveStates_clear', {
      reason: 'stop',
      prevSize: this.liveStates.size,
    });
    this.liveStates.clear();
  }

  private closeSockets() {
    if (this.tcpSocket) {
      try {
        this.tcpSocket.removeAllListeners();
        this.tcpSocket.destroy();
      } catch {
        // ignore
      }
      this.tcpSocket = null;
    }
    if (this.udpSocket) {
      try {
        this.udpSocket.removeAllListeners();
        this.udpSocket.close();
      } catch {
        // ignore
      }
      this.udpSocket = null;
    }
    this.tcpRxBuf = Buffer.alloc(0);
  }

  private async connectSession() {
    if (!this.status.enabled || !this.getMonitorToken) return;
    if (this.isConnecting) return;
    this.isConnecting = true;
    const gen = ++this.sessionGen;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // Always tear down previous sockets before requesting a new relayId so we never trigger simultaneous login
    this.closeSockets();
    this.status.state = 'connecting';
    this.status.simultLogin = false;

    try {
      const token = await this.getMonitorToken();
      if (gen !== this.sessionGen || !this.status.enabled) return;

      this.aesKey = crypto.randomBytes(16);
      const body = encodeLoginRequest(this.aesKey);

      const postLogin = async (mime: string) =>
        fetch(`${ZWIFT_HOST}/api/users/login`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': mime,
            Accept: mime,
            'Zwift-Api-Version': '2.6',
            'User-Agent': 'Zwift/115 CFNetwork/758.0.2 Darwin/15.0.0',
          },
          body: new Uint8Array(body),
        });

      let res = await postLogin('application/x-protobuf-lite');
      if (res.status === 415 || res.status === 406) {
        res = await postLogin('application/x-protobuf-lite; version=2.0');
      }

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`/api/users/login failed (${res.status}): ${text.slice(0, 140)}`);
      }

      const buf = new Uint8Array(await res.arrayBuffer());
      if (gen !== this.sessionGen || !this.status.enabled) return;

      const login = decodeLoginResponse(buf);

      if (!login.relayId) {
        throw new Error(
          `LoginResponse missing relayId (bytes=${buf.length}, fields=${login.debugFields || 'none'})`
        );
      }

      if (login.tcpServers.length === 0 && login.udpServers.length === 0) {
        throw new Error(
          `LoginResponse relayId=${login.relayId} had 0 TCP/UDP servers (bytes=${buf.length}, fields=${login.debugFields || 'none'})`
        );
      }

      this.relayId = login.relayId;
      this.tcpServers = login.tcpServers;
      this.udpServers = login.udpServers;
      this.status.relayId = login.relayId;
      this.status.lastError = null;
      this.udpLastRxAt = 0;
      this.sessionOpenedAt = Date.now();
      this.lastHelloRetryAt = 0;
      this.udpShardOverrideIdx = -1;

      this.selectServersForWorld(this.worldId);
      this.openSockets();
    } catch (err) {
      if (gen !== this.sessionGen || !this.status.enabled) return;
      this.status.state = 'error';
      this.status.lastError = err instanceof Error ? err.message : String(err);
      this.consecutiveReconnects++;
      const backoffMs = Math.min(15_000, 3_000 * Math.pow(2, Math.min(3, this.consecutiveReconnects - 1)));
      this.scheduleReconnect(backoffMs);
    } finally {
      if (gen === this.sessionGen) {
        this.isConnecting = false;
      }
    }
  }

  private getUdpPoolForWorld(worldId: number): RelayServerEndpoint[] {
    if (this.udpServers.length === 0) return [];
    const courseId = WORLD_TO_COURSE_ID[worldId] ?? 6;
    let pool = this.udpServers.filter((s) => s.realm === 1 && s.courseId === courseId);
    if (pool.length === 0) {
      pool = this.udpServers.filter((s) => s.courseId === courseId);
    }
    if (pool.length === 0) {
      pool = this.udpServers.filter((s) => s.realm === 0 && s.courseId === 0);
    }
    if (pool.length === 0) {
      pool = this.udpServers;
    }
    return pool;
  }

  private pickBestUdpServer(
    worldId: number,
    xCoord?: number,
    yCoord?: number
  ): RelayServerEndpoint | null {
    const pool = this.getUdpPoolForWorld(worldId);
    if (pool.length === 0) return null;
    if (pool.length === 1) return pool[0];

    const x = xCoord ?? 0;
    const y = yCoord ?? 0;
    if (pool[0].useFirstInBounds) {
      for (const s of pool) {
        if (x <= (s.xBound ?? 0) && y <= (s.yBound ?? 0)) {
          return s;
        }
      }
      return pool[pool.length - 1];
    }

    let best = pool[0];
    let bestDist = Infinity;
    for (const s of pool) {
      const dx = (s.xBound ?? 0) - x;
      const dy = (s.yBound ?? 0) - y;
      const d2 = dx * dx + dy * dy;
      if (Number.isFinite(d2) && d2 < bestDist) {
        bestDist = d2;
        best = s;
      }
    }
    return best;
  }

  private selectServersForWorld(worldId: number) {
    const courseId = WORLD_TO_COURSE_ID[worldId] ?? 6;
    const pickTcp = (list: RelayServerEndpoint[]): RelayServerEndpoint | null => {
      if (list.length === 0) return null;
      return (
        list.find((s) => s.courseId === courseId) ||
        list.find((s) => s.courseId === 0) ||
        list[0]
      );
    };
    this.activeTcpServer = pickTcp(this.tcpServers);
    this.activeUdpServer = this.pickBestUdpServer(worldId, this.watchingPos.x, this.watchingPos.z);
    this.status.tcpHost = this.activeTcpServer
      ? `${this.activeTcpServer.ip}:${this.activeTcpServer.port || 3025}`
      : null;
    this.status.udpHost = this.activeUdpServer
      ? `${this.activeUdpServer.ip}:${this.activeUdpServer.port || 3024}`
      : null;
  }

  private openUdpSocketOnly() {
    if (this.udpSocket) {
      try {
        this.udpSocket.removeAllListeners();
        this.udpSocket.close();
      } catch {
        // ignore
      }
      this.udpSocket = null;
    }
    this.udpSynced = false;
    this.udpConnected = false;
    this.udpShardOpenedAt = Date.now();
    this.udpLastRxAt = 0;
    this.lastHelloRetryAt = 0;
    nearbyDiag.record('relay_liveStates_clear', {
      reason: 'openUdpSocketOnly',
      prevSize: this.liveStates.size,
      udpHost: this.status.udpHost,
    });
    this.liveStates.clear();
    if (!this.activeUdpServer) return;
    this.udpConnId = (this.udpConnId + 1) & 0xffff;
    this.udpTxSeq = 0;
    this.udpRxSeq = 0;
    const udp = dgram.createSocket('udp4');
    this.udpSocket = udp;
    const targetPort = this.activeUdpServer.port || 3024;
    const targetIp = this.activeUdpServer.ip;
    udp.on('message', (msg) => {
      this.status.rawBytesRx += msg.length;
      this.handleIncomingPacket(msg, CHAN_UDP_SERVER);
    });
    udp.on('error', (err) => {
      this.status.lastError = `UDP (${targetIp}:${targetPort}) error: ${err.message}`;
    });
    udp.on('connect', () => {
      this.udpConnected = true;
      if (this.status.state !== 'streaming') {
        this.status.state = 'connected';
      }
      this.sendUdpHello();
    });
    try {
      udp.connect(targetPort, targetIp);
    } catch (err) {
      this.status.lastError = `UDP connect (${targetIp}:${targetPort}): ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private openSockets() {
    this.closeSockets();
    if (!this.aesKey || !this.relayId) return;

    this.tcpConnId = (this.tcpConnId + 1) & 0xffff;
    this.tcpTxSeq = 0;
    this.tcpRxSeq = 0;

    // 1. Open UDP socket for high-frequency nearby PlayerStates
    this.openUdpSocketOnly();

    // 2. Open TCP control channel (hello -> server pushes UdpConfig with real UDP 3024 servers!)
    if (this.activeTcpServer) {
      const tcp = net.createConnection({
        host: this.activeTcpServer.ip,
        port: this.activeTcpServer.port || 3025,
      });
      this.tcpSocket = tcp;
      tcp.setNoDelay(true);
      tcp.setKeepAlive(true, 15_000);
      tcp.on('connect', () => {
        this.status.state = this.status.packetsRx > 0 ? 'streaming' : 'connected';
        this.sendTcpHello();
      });
      tcp.on('data', (chunk) => {
        this.status.rawBytesRx += chunk.length;
        this.handleTcpChunk(chunk);
      });
      tcp.on('error', (err) => {
        this.status.lastError = `TCP error: ${err.message}`;
      });
      tcp.on('close', () => {
        if (this.status.enabled && this.tcpSocket === tcp) {
          this.tcpSocket = null;
          // Only trigger a full session reconnect if UDP is also silent; otherwise keep streaming UDP!
          const udpAlive = this.udpLastRxAt > 0 && Date.now() - this.udpLastRxAt < 15_000;
          if (!udpAlive) {
            this.scheduleReconnect(3000);
          }
        }
      });
    }

    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => this.onHeartbeatTick(), 1000);
  }

  private onHeartbeatTick() {
    if (!this.status.enabled) return;
    const now = Date.now();

    // Dead-stream watchdog: gently re-sync UDP hello after 15s of UDP silence, and only perform a
    // full /api/users/login reconnect if ALL traffic (TCP + UDP) has stalled for >= 45s
    // (prevents aggressive re-logins from triggering Zwift simultaneous-login / rate-limit drops!).
    if (!this.isConnecting) {
      const udpRef = this.udpLastRxAt > 0 ? this.udpLastRxAt : this.udpShardOpenedAt || this.sessionOpenedAt;
      const anyRef = Math.max(udpRef, this.status.lastPacketTs ?? 0);
      const udpSilentMs = udpRef > 0 ? now - udpRef : 0;
      const allSilentMs = anyRef > 0 ? now - anyRef : 0;
      if (allSilentMs >= 45_000 || udpSilentMs >= 55_000) {
        this.status.state = 'connecting';
        this.status.lastError = 'Relay stream idle — auto-reconnecting...';
        this.consecutiveReconnects++;
        void this.connectSession();
        return;
      }
      if (udpSilentMs >= 15_000 && now - this.lastHelloRetryAt >= 8_000) {
        this.lastHelloRetryAt = now;
        this.udpSynced = false;
        this.sendUdpHello();
        return;
      }
    }

    this.sendHeartbeat();
  }

  private scheduleReconnect(delayMs: number) {
    if (!this.status.enabled) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (this.status.enabled) {
        void this.connectSession();
      }
    }, delayMs);
  }

  private handleTcpChunk(chunk: Buffer) {
    this.tcpRxBuf = Buffer.concat([this.tcpRxBuf, chunk]);
    while (this.tcpRxBuf.length >= 2) {
      const frameLen = this.tcpRxBuf.readUInt16BE(0);
      if (frameLen === 0 || frameLen > 65000) {
        this.tcpRxBuf = Buffer.alloc(0);
        break;
      }
      if (this.tcpRxBuf.length < 2 + frameLen) break;
      const frame = this.tcpRxBuf.subarray(2, 2 + frameLen);
      this.tcpRxBuf = this.tcpRxBuf.subarray(2 + frameLen);
      this.handleIncomingPacket(frame, CHAN_TCP_SERVER);
    }
  }

  private handleIncomingPacket(packet: Buffer, channelType: number) {
    if (!this.aesKey) return;
    const isTcp = channelType === CHAN_TCP_SERVER;
    try {
      const dec = decryptZwiftPacket({
        aesKey: this.aesKey,
        deviceType: DEVICE_RELAY,
        channelType,
        defaultConnId: isTcp ? this.tcpConnId : this.udpConnId,
        defaultSeqno: isTcp ? this.tcpRxSeq : this.udpRxSeq,
        packet,
      });

      if (isTcp) {
        this.tcpRxSeq = dec.seqno + 1;
      } else {
        this.udpRxSeq = dec.seqno + 1;
      }

      const msg = decodeServerToClient(dec.plaintext);
      const now = Date.now();
      this.status.packetsRx++;
      if (isTcp) {
        this.status.tcpRx = (this.status.tcpRx ?? 0) + 1;
      } else {
        this.status.udpRx = (this.status.udpRx ?? 0) + 1;
        this.udpLastRxAt = now;
        this.consecutiveReconnects = 0;
        this.status.simultLogin = false;
      }
      this.status.lastPacketTs = now;
      this.status.state = 'streaming';
      if (typeof msg.zwifters === 'number' && msg.zwifters > 0) {
        this.status.zwifters = msg.zwifters;
      }
      if (!isTcp && msg.debugSummary) {
        this.status.rxFields = `UDP[${msg.debugSummary}]${msg.zwifters ? ` z:${msg.zwifters}` : ''}`;
      } else if (isTcp && !this.status.rxFields && msg.debugSummary) {
        this.status.rxFields = `TCP[${msg.debugSummary}]`;
      }
      if (msg.hasSimultLogin) {
        this.status.simultLogin = true;
      }
      if (msg.expungeReason && msg.expungeReason > 0) {
        this.status.state = 'connecting';
        this.status.lastError = `Zwift relay session expired (code=${msg.expungeReason}) — auto-reconnecting...`;
        this.closeSockets();
        this.scheduleReconnect(3_000);
        return;
      } else {
        this.status.lastError = null;
      }

      if (msg.worldTime && msg.worldTime > 0) {
        this.lastWorldTime = msg.worldTime;
        this.worldTimeOffset = msg.worldTime - now;
        if (!isTcp && !this.udpSynced) {
          this.udpSynced = true;
          this.sendHeartbeat();
        }
      }
      if (msg.maxWorldAttributeTs && msg.maxWorldAttributeTs > this.lastWorldAttributeTs) {
        this.lastWorldAttributeTs = msg.maxWorldAttributeTs;
      }

      // If TCP ServerToClient pushed per-world UDP 3024 server pools, switch UDP onto the exact spatial shard!
      if (msg.udpServers && msg.udpServers.length > 0) {
        const prevHost = this.status.udpHost;
        this.udpServers = msg.udpServers;
        this.status.udpPoolSize = msg.udpServers.length;
        const nextUdp = this.pickBestUdpServer(
          this.worldId,
          this.watchingPos.x,
          this.watchingPos.z
        );
        if (nextUdp) {
          const nextHost = `${nextUdp.ip}:${nextUdp.port || 3024}`;
          if (nextHost !== prevHost) {
            this.activeUdpServer = nextUdp;
            this.status.udpHost = nextHost;
            this.openUdpSocketOnly();
          }
        }
      }

      if (msg.chatMessages && msg.chatMessages.length > 0 && this.onChatMessages) {
        this.onChatMessages(msg.chatMessages);
      }

      if (msg.playerStates.length > 0) {
        for (const ps of msg.playerStates) {
          if (ps.id && ps.id > 0) {
            this.liveStates.set(ps.id, { state: ps, receivedAt: now });
          }
        }
        this.pruneStaleStates(now);
        if (isNearbyDiagEnabled()) {
          const sampleSet = new Set(nearbyDiag.getSampleIds());
          const sampleInPkt = msg.playerStates
            .map((ps) => ps.id)
            .filter((id): id is number => Boolean(id && sampleSet.has(id)));
          nearbyDiag.record(
            'relay_udp_rx',
            {
              channel: isTcp ? 'tcp' : 'udp',
              pktRiders: msg.playerStates.length,
              liveStatesSize: this.liveStates.size,
              sampleInPkt,
            },
            'relay_udp_rx'
          );
        }
        this.onPlayerStates(msg.playerStates);
      }
    } catch (err) {
      this.status.decryptErrors++;
      if (this.status.decryptErrors <= 3) {
        this.status.lastError = `Relay decrypt: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
  }

  private buildClientToServerProto(): Buffer | null {
    if (!this.monitorRiderId || !this.watchingRiderId) return null;
    const worldTime =
      this.worldTimeOffset !== null
        ? Math.max(1, Math.round(Date.now() + this.worldTimeOffset))
        : this.lastWorldTime || Math.max(1, Date.now() - ZWIFT_EPOCH_MS);
    const courseId = WORLD_TO_COURSE_ID[this.worldId] ?? 6;
    return encodeClientToServer({
      connected: 1,
      riderId: this.monitorRiderId,
      worldTime,
      seqno: this.protoSeq++,
      watchingRiderId: this.watchingRiderId,
      courseId,
      worldId: this.worldId,
      x: this.watchingPos.x,
      yRaw: this.watchingPos.yRaw,
      z: this.watchingPos.z,
      f19: this.watchingPos.f19,
      lastUpdate: this.lastWorldAttributeTs || undefined,
    });
  }

  /**
   * Zwift TCP 3025 handshake:
   * Plaintext = [0x02 (protocol version 2), 0x00 (hello)] + minimal ClientToServer protobuf.
   * First packet header uses flags = 0x06 (relayId + connId, implicit sn = 0).
   */
  private sendTcpHello() {
    if (
      !this.aesKey ||
      !this.relayId ||
      !this.monitorRiderId ||
      !this.tcpSocket ||
      this.tcpSocket.destroyed ||
      !this.tcpSocket.writable
    ) {
      return;
    }

    try {
      const seq = this.tcpTxSeq++;
      const proto = encodeTcpHello({
        riderId: this.monitorRiderId,
        seqno: this.protoSeq++,
      });
      const payload = Buffer.concat([Buffer.from([0x02, 0x00]), proto]);
      const enc = encryptZwiftPacket({
        aesKey: this.aesKey,
        deviceType: DEVICE_RELAY,
        channelType: CHAN_TCP_CLIENT,
        relayId: this.relayId,
        connId: this.tcpConnId,
        seqno: seq,
        payload,
        includeRelayId: seq === 0,
        includeConnId: seq === 0,
        includeSeqno: false,
      });
      const framed = Buffer.alloc(2 + enc.length);
      framed.writeUInt16BE(enc.length, 0);
      enc.copy(framed, 2);
      this.tcpSocket.write(framed);
      this.status.packetsTx++;
    } catch (err) {
      this.status.lastError = `TCP send: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /**
   * Zwift UDP 3024 initial clock-sync hello:
   * Plaintext = [0x01] + minimal ClientToServer (worldTime=0).
   * Server replies with exact worldTime so we lock worldTimeOffset.
   */
  private sendUdpHello() {
    if (
      !this.aesKey ||
      !this.relayId ||
      !this.monitorRiderId ||
      !this.udpSocket ||
      !this.udpConnected ||
      !this.activeUdpServer
    ) {
      return;
    }
    try {
      const seq = this.udpTxSeq++;
      const proto = this.buildClientToServerProto() || encodeUdpHello({
        riderId: this.monitorRiderId,
        seqno: this.protoSeq++,
      });
      const payload = Buffer.concat([Buffer.from([0x01]), proto]);
      const enc = encryptZwiftPacket({
        aesKey: this.aesKey,
        deviceType: DEVICE_RELAY,
        channelType: CHAN_UDP_CLIENT,
        relayId: this.relayId,
        connId: this.udpConnId,
        seqno: seq,
        payload,
        includeRelayId: true,
        includeConnId: true,
        includeSeqno: true,
      });
      this.udpSocket.send(enc);
      this.status.packetsTx++;
    } catch (err) {
      this.status.lastError = `UDP hello: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /**
   * Zwift UDP 3024 heartbeat:
   * Before clock sync completes, repeats UDP hello; once synced, streams live PlayerState watch heartbeats.
   */
  private sendHeartbeat() {
    if (!this.aesKey || !this.relayId || !this.udpSocket || !this.udpConnected || !this.activeUdpServer) return;
    if (!this.udpSynced) {
      this.sendUdpHello();
      return;
    }
    const proto = this.buildClientToServerProto();
    if (!proto) return;

    try {
      const seq = this.udpTxSeq++;
      const payload = Buffer.concat([Buffer.from([0x01]), proto]);
      const enc = encryptZwiftPacket({
        aesKey: this.aesKey,
        deviceType: DEVICE_RELAY,
        channelType: CHAN_UDP_CLIENT,
        relayId: this.relayId,
        connId: this.udpConnId,
        seqno: seq,
        payload,
        includeRelayId: seq === 0,
        includeConnId: seq === 0,
        includeSeqno: true,
      });
      this.udpSocket.send(enc);
      this.status.packetsTx++;
    } catch (err) {
      this.status.lastError = `UDP send: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private pruneStaleStates(now = Date.now()) {
    for (const [id, entry] of this.liveStates.entries()) {
      if (now - entry.receivedAt > UDP_RIDER_RETENTION_MS) {
        this.liveStates.delete(id);
      }
    }
  }
}

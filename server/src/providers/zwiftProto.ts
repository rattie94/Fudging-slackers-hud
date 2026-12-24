export interface DecodedPlayerState {
  routeCheckpointIndex?: number;
  routeId?: number;
  id?: number;
  worldTime?: number;
  distance?: number;
  roadTime?: number;
  laps?: number;
  speedKmh?: number;
  roadPosition?: number;
  cadenceRpm?: number;
  draft?: number;
  heartrate?: number;
  power?: number;
  heading?: number;
  climbing?: number;
  timeSec?: number;
  f19?: number;
  roadId?: number;
  activePowerUp?: 'aero' | 'feather' | 'draft' | 'anvil' | 'ghost' | 'steamroller' | 'burrito' | null;
  reverse?: boolean;
  draftPct?: number;
  justWatching?: number;
  x?: number;
  z?: number;
  yRaw?: number;
  altitudeM?: number;
  watchingRiderId?: number;
  groupId?: number;
  sport?: number;
  timeGap?: number;
  eventDistanceM?: number;
  courseId?: number;
}

export interface RelayServerEndpoint {
  ip: string;
  port: number;
  realm: number;
  courseId: number;
  xBound?: number;
  yBound?: number;
  useFirstInBounds?: boolean;
}

export interface DecodedLoginResponse {
  sessionState?: string;
  relayId?: number;
  expiration?: number;
  relayUrl?: string;
  tcpServers: RelayServerEndpoint[];
  udpServers: RelayServerEndpoint[];
  debugFields?: string;
}

export interface DecodedChatMessage {
  riderId?: number;
  from: string;
  message: string;
  worldTime?: number;
}

export interface DecodedServerToClient {
  riderId?: number;
  worldTime?: number;
  seqno?: number;
  playerStates: DecodedPlayerState[];
  chatMessages?: DecodedChatMessage[];
  maxWorldAttributeTs?: number;
  udpServers?: RelayServerEndpoint[];
  numMsgs?: number;
  msgnum?: number;
  zwifters?: number;
  hasSimultLogin?: boolean;
  expungeReason?: number;
  debugSummary?: string;
}

function readVarint(buf: Uint8Array, pos: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  let idx = pos;
  while (idx < buf.length) {
    const byte = buf[idx++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
    if (shift > 70n) break;
  }
  return [result, idx];
}

function writeVarint(value: number | bigint, out: number[]) {
  let v = typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
  if (v < 0n) {
    // 64-bit two's complement for negative int64
    v = BigInt.asUintN(64, v);
  }
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
}

function writeTag(fieldNum: number, wireType: number, out: number[]) {
  writeVarint((fieldNum << 3) | wireType, out);
}

function writeVarintField(fieldNum: number, value: number | bigint, out: number[]) {
  writeTag(fieldNum, 0, out);
  writeVarint(value, out);
}

function writeBytesField(fieldNum: number, data: Uint8Array, out: number[]) {
  writeTag(fieldNum, 2, out);
  writeVarint(data.length, out);
  for (let i = 0; i < data.length; i++) {
    out.push(data[i]);
  }
}

/**
 * Encodes Zwift's `LoginRequest` (`POST /api/auth`) with a 16-byte client AES-128 key.
 */
export function encodeLoginRequest(aesKey: Uint8Array): Buffer {
  const out: number[] = [];
  // field 2: aes_key (bytes)
  writeBytesField(2, aesKey, out);
  return Buffer.from(out);
}

function decodeServerEndpoint(buf: Uint8Array): RelayServerEndpoint {
  let ip = '';
  let port = 0;
  let realm = 0;
  let courseId = 0;
  let pos = 0;
  const decoder = new TextDecoder();

  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const fieldNum = Number(tag >> 3n);
    const wireType = Number(tag & 7n);

    if (wireType === 0) {
      const [val, afterVal] = readVarint(buf, pos);
      pos = afterVal;
      const num = Number(val);
      if (fieldNum === 2) port = num;
      else if (fieldNum === 3) realm = num;
      else if (fieldNum === 4) courseId = num;
    } else if (wireType === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      const end = afterLen + Number(len);
      if (fieldNum === 1) {
        ip = decoder.decode(buf.subarray(afterLen, end));
      }
      pos = end;
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }
  return { ip, port, realm, courseId };
}

function decodeServerPool(buf: Uint8Array): RelayServerEndpoint[] {
  const servers: RelayServerEndpoint[] = [];
  let poolRealm = 0;
  let poolCourseId = 0;
  let pos = 0;

  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const fieldNum = Number(tag >> 3n);
    const wireType = Number(tag & 7n);

    if (wireType === 0) {
      const [val, afterVal] = readVarint(buf, pos);
      pos = afterVal;
      if (fieldNum === 2) poolRealm = Number(val);
      else if (fieldNum === 3) poolCourseId = Number(val);
    } else if (wireType === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      const end = afterLen + Number(len);
      if (fieldNum === 1) {
        servers.push(decodeServerEndpoint(buf.subarray(afterLen, end)));
      }
      pos = end;
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }

  return servers.map((s) => ({
    ...s,
    realm: s.realm || poolRealm,
    courseId: s.courseId || poolCourseId,
  }));
}

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const ZWIFT_HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)*\.zwift\.com$/i;
const TCP_PORTS = new Set([3023, 3025]);
const UDP_PORTS = new Set([3022, 3024]);

function isPrintableAscii(buf: Uint8Array): boolean {
  if (buf.length === 0 || buf.length > 80) return false;
  for (let i = 0; i < buf.length; i++) {
    const c = buf[i];
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

function summarizeSubmessage(buf: Uint8Array, maxItems = 14): string {
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let pos = 0;
  while (pos < buf.length && parts.length < maxItems) {
    try {
      const [tag, nextPos] = readVarint(buf, pos);
      pos = nextPos;
      const f = Number(tag >> 3n);
      const w = Number(tag & 7n);
      if (w === 0) {
        const [val, afterVal] = readVarint(buf, pos);
        pos = afterVal;
        parts.push(`f${f}:${val}`);
      } else if (w === 2) {
        const [len, afterLen] = readVarint(buf, pos);
        const end = afterLen + Number(len);
        if (end > buf.length) break;
        const sl = buf.subarray(afterLen, end);
        pos = end;
        if (isPrintableAscii(sl)) {
          parts.push(`f${f}:"${decoder.decode(sl)}"`);
        } else {
          parts.push(`f${f}:b(${sl.length})`);
        }
      } else if (w === 1) {
        pos += 8;
        parts.push(`f${f}:64`);
      } else if (w === 5) {
        pos += 4;
        parts.push(`f${f}:32`);
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return parts.join(',');
}

function scanEndpointsRecursive(
  buf: Uint8Array,
  tcpOut: RelayServerEndpoint[],
  udpOut: RelayServerEndpoint[],
  unclassifiedIps: RelayServerEndpoint[],
  inheritedCourseId = 0,
  depth = 0
) {
  if (depth > 6 || buf.length < 4) return;
  const decoder = new TextDecoder();
  let host = '';
  let port = 0;
  let realm = 0;
  let courseId = inheritedCourseId;
  const childSlices: Uint8Array[] = [];

  let pos = 0;
  let valid = true;
  while (pos < buf.length) {
    try {
      const [tag, nextPos] = readVarint(buf, pos);
      pos = nextPos;
      const fieldNum = Number(tag >> 3n);
      const wireType = Number(tag & 7n);
      if (fieldNum <= 0 || fieldNum > 1000) {
        valid = false;
        break;
      }
      if (wireType === 0) {
        const [val, afterVal] = readVarint(buf, pos);
        pos = afterVal;
        const num = Number(val);
        if (TCP_PORTS.has(num) || UDP_PORTS.has(num)) {
          port = num;
        } else if (fieldNum === 3 && num >= 1 && num <= 30 && courseId === 0) {
          courseId = num;
        } else if (fieldNum === 4 && num >= 1 && num <= 30) {
          courseId = num;
        } else if (fieldNum === 2 && num >= 1 && num <= 10 && realm === 0) {
          realm = num;
        }
      } else if (wireType === 2) {
        const [len, afterLen] = readVarint(buf, pos);
        const nLen = Number(len);
        const end = afterLen + nLen;
        if (nLen < 0 || end > buf.length) {
          valid = false;
          break;
        }
        const slice = buf.subarray(afterLen, end);
        pos = end;
        if (isPrintableAscii(slice)) {
          const str = decoder.decode(slice).trim();
          if (IPV4_RE.test(str) || ZWIFT_HOST_RE.test(str)) {
            host = str;
          }
        }
        if (nLen >= 4) {
          childSlices.push(slice);
        }
      } else if (wireType === 1) {
        pos += 8;
      } else if (wireType === 5) {
        pos += 4;
      } else {
        valid = false;
        break;
      }
    } catch {
      valid = false;
      break;
    }
  }

  if (!valid) return;

  if (host) {
    const ep: RelayServerEndpoint = { ip: host, port, realm, courseId };
    if (TCP_PORTS.has(port)) {
      if (!tcpOut.some((s) => s.ip === ep.ip && s.port === ep.port && s.courseId === ep.courseId)) {
        tcpOut.push(ep);
      }
      return;
    }
    if (UDP_PORTS.has(port)) {
      if (!udpOut.some((s) => s.ip === ep.ip && s.port === ep.port && s.courseId === ep.courseId)) {
        udpOut.push(ep);
      }
      return;
    }
    if (IPV4_RE.test(host)) {
      if (!unclassifiedIps.some((s) => s.ip === ep.ip && s.courseId === ep.courseId)) {
        unclassifiedIps.push(ep);
      }
    }
  }

  for (const child of childSlices) {
    scanEndpointsRecursive(child, tcpOut, udpOut, unclassifiedIps, courseId, depth + 1);
  }
}

/**
 * Decodes Zwift's `LoginResponse` returned by `POST /api/users/login`.
 */
export function decodeLoginResponse(buf: Uint8Array): DecodedLoginResponse {
  const out: DecodedLoginResponse = {
    tcpServers: [],
    udpServers: [],
  };
  const unclassifiedIps: RelayServerEndpoint[] = [];
  const fieldSummary: string[] = [];
  let f2Slice: Uint8Array | null = null;
  let pos = 0;
  const decoder = new TextDecoder();

  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const fieldNum = Number(tag >> 3n);
    const wireType = Number(tag & 7n);

    if (wireType === 0) {
      const [val, afterVal] = readVarint(buf, pos);
      pos = afterVal;
      const num = Number(val);
      if (fieldSummary.length < 16) fieldSummary.push(`f${fieldNum}:v(${num})`);
      if ((fieldNum === 2 || fieldNum === 3) && !out.relayId && num > 0) out.relayId = num;
      else if (fieldNum === 4) out.expiration = num;
    } else if (wireType === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      const end = afterLen + Number(len);
      if (end > buf.length) break;
      const slice = buf.subarray(afterLen, end);
      pos = end;
      if (fieldSummary.length < 16) fieldSummary.push(`f${fieldNum}:b(${slice.length})`);

      if (fieldNum === 1) {
        out.sessionState = decoder.decode(slice);
      } else if (fieldNum === 2) {
        f2Slice = slice;
        // RelaySession submessage: f1 = relay_id, f2 = expiration (or nested TCP/UDP config)
        let sp = 0;
        while (sp < slice.length) {
          const [st, sn] = readVarint(slice, sp);
          sp = sn;
          const sf = Number(st >> 3n);
          const sw = Number(st & 7n);
          if (sw === 0) {
            const [sv, sa] = readVarint(slice, sp);
            sp = sa;
            if (sf === 1 && Number(sv) > 0) out.relayId = Number(sv);
            else if (sf === 2) out.expiration = Number(sv);
          } else if (sw === 2) {
            const [sl, sa] = readVarint(slice, sp);
            const se = sa + Number(sl);
            if (se > slice.length) break;
            scanEndpointsRecursive(
              slice.subarray(sa, se),
              out.tcpServers,
              out.udpServers,
              unclassifiedIps,
              0,
              1
            );
            sp = se;
          } else if (sw === 1) {
            sp += 8;
          } else if (sw === 5) {
            sp += 4;
          } else {
            break;
          }
        }
      } else if (fieldNum === 4) {
        const maybeUrl = decoder.decode(slice);
        if (maybeUrl.startsWith('http')) out.relayUrl = maybeUrl;
      } else if (fieldNum === 5) {
        // Could be TCPConfig OR larger GameSession / EconomyConfig — scan recursively first
        scanEndpointsRecursive(slice, out.tcpServers, out.udpServers, unclassifiedIps, 0, 1);
        // Also parse direct TCPConfig f1 = repeated TCPServer
        let tp = 0;
        while (tp < slice.length) {
          const [tt, tn] = readVarint(slice, tp);
          tp = tn;
          const tf = Number(tt >> 3n);
          const tw = Number(tt & 7n);
          if (tw === 2) {
            const [tl, ta] = readVarint(slice, tp);
            const te = ta + Number(tl);
            if (tf === 1 && te <= slice.length) {
              const ep = decodeServerEndpoint(slice.subarray(ta, te));
              if (ep.ip && (IPV4_RE.test(ep.ip) || ZWIFT_HOST_RE.test(ep.ip))) {
                const port = ep.port || 3025;
                if (!out.tcpServers.some((s) => s.ip === ep.ip && s.port === port)) {
                  out.tcpServers.push({ ...ep, port });
                }
              }
            }
            tp = te;
          } else if (tw === 0) {
            const [, ta] = readVarint(slice, tp);
            tp = ta;
          } else if (tw === 1) {
            tp += 8;
          } else if (tw === 5) {
            tp += 4;
          } else {
            break;
          }
        }
      } else if (fieldNum === 6) {
        // UDPConfig: f1 = repeated UDPServer, f4 = repeated UDPServerPool
        let up = 0;
        while (up < slice.length) {
          const [ut, un] = readVarint(slice, up);
          up = un;
          const uf = Number(ut >> 3n);
          const uw = Number(ut & 7n);
          if (uw === 2) {
            const [ul, ua] = readVarint(slice, up);
            const ue = ua + Number(ul);
            if (ue <= slice.length) {
              if (uf === 1) {
                const ep = decodeServerEndpoint(slice.subarray(ua, ue));
                if (ep.ip && (IPV4_RE.test(ep.ip) || ZWIFT_HOST_RE.test(ep.ip))) {
                  out.udpServers.push({ ...ep, port: ep.port || 3024 });
                }
              } else if (uf === 4) {
                for (const ep of decodeServerPool(slice.subarray(ua, ue))) {
                  if (ep.ip && (IPV4_RE.test(ep.ip) || ZWIFT_HOST_RE.test(ep.ip))) {
                    out.udpServers.push({ ...ep, port: ep.port || 3024 });
                  }
                }
              }
            }
            up = ue;
          } else if (uw === 0) {
            const [, ua] = readVarint(slice, up);
            up = ua;
          } else if (uw === 1) {
            up += 8;
          } else if (uw === 5) {
            up += 4;
          } else {
            break;
          }
        }
      }
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }

  // Fallback recursive scan across the full response
  if (out.tcpServers.length === 0 || out.udpServers.length === 0) {
    scanEndpointsRecursive(buf, out.tcpServers, out.udpServers, unclassifiedIps, 0, 0);
  }
  if (out.tcpServers.length === 0 && unclassifiedIps.length > 0) {
    for (const ip of unclassifiedIps) {
      out.tcpServers.push({ ...ip, port: 3025 });
    }
  }
  if (out.udpServers.length === 0 && unclassifiedIps.length > 0) {
    for (const ip of unclassifiedIps) {
      out.udpServers.push({ ...ip, port: 3024 });
    }
  }

  const f2Summary = f2Slice ? ` | f2={${summarizeSubmessage(f2Slice)}}` : '';
  out.debugFields = `${fieldSummary.join(', ')}${f2Summary}`;
  return out;
}

function writeFloatField(fieldNum: number, value: number, out: number[]) {
  writeTag(fieldNum, 5, out);
  const b = Buffer.allocUnsafe(4);
  b.writeFloatLE(value, 0);
  out.push(b[0], b[1], b[2], b[3]);
}

/**
 * Encodes Zwift's minimal TCP 3025 hello `ClientToServer` protobuf.
 */
export function encodeTcpHello(opts: { riderId: number; seqno: number }): Buffer {
  const out: number[] = [];
  writeVarintField(2, opts.riderId, out); // athleteId / player_id
  writeVarintField(3, 0, out); // worldTime = 0
  writeVarintField(4, opts.seqno, out); // seqno
  writeVarintField(13, 0, out); // largestWorldAttributeTimestamp
  return Buffer.from(out);
}

/**
 * Encodes Zwift's UDP 3024 clock-sync hello `ClientToServer` protobuf.
 */
export function encodeUdpHello(opts: { riderId: number; seqno: number }): Buffer {
  const out: number[] = [];
  writeVarintField(1, 1, out); // realm = 1
  writeVarintField(2, opts.riderId, out); // athleteId
  writeVarintField(3, 0, out); // worldTime = 0
  writeVarintField(4, opts.seqno, out); // seqno
  return Buffer.from(out);
}

/**
 * Encodes Zwift's `ClientToServer` spectator heartbeat protobuf.
 */
export function encodeClientToServer(opts: {
  connected?: number;
  riderId: number;
  worldTime: number | bigint;
  seqno: number;
  watchingRiderId: number;
  courseId?: number;
  worldId?: number;
  x?: number;
  yRaw?: number;
  z?: number;
  f19?: number;
  lastUpdate?: number | bigint;
  lastPlayerUpdate?: number | bigint;
}): Buffer {
  // Nested PlayerState (field 7)
  const stateOut: number[] = [];
  writeVarintField(1, opts.riderId, stateOut);
  writeVarintField(2, opts.worldTime || 0, stateOut);
  // field 19 (f19): byte[2] = courseId (preserve watched rider's f19 if available)
  const f19Val =
    opts.f19 && opts.f19 > 0
      ? opts.f19
      : opts.courseId && opts.courseId > 0
        ? ((opts.courseId & 0xff) << 16) >>> 0
        : 0;
  if (f19Val > 0) writeVarintField(19, f19Val, stateOut);
  writeVarintField(23, 1, stateOut); // justWatching = true
  writeFloatField(25, opts.x ?? 0, stateOut); // x
  writeFloatField(26, opts.yRaw ?? 0, stateOut); // y_altitude
  writeFloatField(27, opts.z ?? 0, stateOut); // z
  writeVarintField(28, opts.watchingRiderId, stateOut); // watchingRiderId
  if (opts.courseId && opts.courseId > 0) {
    writeVarintField(35, opts.courseId, stateOut); // PlayerState.courseId = 35 (NOT worldId!)
  }

  const out: number[] = [];
  writeVarintField(1, opts.connected ?? 1, out); // server_realm = 1
  writeVarintField(2, opts.riderId, out); // player_id
  writeVarintField(3, opts.worldTime || 0, out); // world_time
  writeVarintField(4, opts.seqno, out); // seqno
  writeBytesField(7, Uint8Array.from(stateOut), out); // state
  if (opts.lastUpdate && Number(opts.lastUpdate) > 0) {
    writeVarintField(13, opts.lastUpdate, out); // largestWorldAttributeTimestamp
  }
  return Buffer.from(out);
}

function decodeRelayAddress(buf: Uint8Array, defaultSecurePort = 3024): RelayServerEndpoint | null {
  let realm = 0;
  let courseId = 0;
  let ip = '';
  let port = 0;
  let securePort = 0;
  let xBound = 0;
  let yBound = 0;
  let pos = 0;
  const decoder = new TextDecoder();

  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const f = Number(tag >> 3n);
    const w = Number(tag & 7n);
    if (w === 0) {
      const [val, afterVal] = readVarint(buf, pos);
      pos = afterVal;
      const num = Number(val);
      if (f === 1) realm = num;
      else if (f === 2) courseId = num;
      else if (f === 4) port = num;
      else if (f === 9) securePort = num;
    } else if (w === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      const end = afterLen + Number(len);
      if (end > buf.length) break;
      if (f === 3) {
        ip = decoder.decode(buf.subarray(afterLen, end)).trim();
      }
      pos = end;
    } else if (w === 1) {
      pos += 8;
    } else if (w === 5) {
      if (pos + 4 <= buf.length) {
        const dv = new DataView(buf.buffer, buf.byteOffset + pos, 4);
        const fval = dv.getFloat32(0, true);
        if (f === 5 && Number.isFinite(fval)) xBound = fval;
        else if (f === 6 && Number.isFinite(fval)) yBound = fval;
      }
      pos += 4;
    } else {
      break;
    }
  }
  if (!ip) return null;
  const finalPort =
    securePort > 0
      ? securePort
      : port > 0 && port !== 3022
        ? port
        : defaultSecurePort || 3024;
  return { ip, port: finalPort, realm, courseId, xBound, yBound };
}

function decodeUdpConfig(buf: Uint8Array): RelayServerEndpoint[] {
  const out: RelayServerEndpoint[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const f = Number(tag >> 3n);
    const w = Number(tag & 7n);
    if (w === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      const end = afterLen + Number(len);
      if (end > buf.length) break;
      if (f === 1) {
        const ra = decodeRelayAddress(buf.subarray(afterLen, end));
        if (ra) out.push(ra);
      }
      pos = end;
    } else if (w === 0) {
      const [, afterVal] = readVarint(buf, pos);
      pos = afterVal;
    } else if (w === 1) {
      pos += 8;
    } else if (w === 5) {
      pos += 4;
    } else {
      break;
    }
  }
  return out;
}

function decodeUdpConfigVod(buf: Uint8Array): RelayServerEndpoint[] {
  const out: RelayServerEndpoint[] = [];
  let defaultSecurePort = 3024;
  const poolSlices: Uint8Array[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const f = Number(tag >> 3n);
    const w = Number(tag & 7n);
    if (w === 0) {
      const [val, afterVal] = readVarint(buf, pos);
      pos = afterVal;
      if (f === 7 && Number(val) > 0) {
        defaultSecurePort = Number(val);
      }
    } else if (w === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      const end = afterLen + Number(len);
      if (end > buf.length) break;
      if (f === 1) {
        poolSlices.push(buf.subarray(afterLen, end));
      }
      pos = end;
    } else if (w === 1) {
      pos += 8;
    } else if (w === 5) {
      pos += 4;
    } else {
      break;
    }
  }

  for (const vodSlice of poolSlices) {
    // UDPServerVODPool: f1=realm, f2=courseId, f3=repeated UDPServer, f4=useFirstInBounds
    let vp = 0;
    let vodRealm = 0;
    let vodCourse = 0;
    let vodFirstInBounds = false;
    const vodAddrs: RelayServerEndpoint[] = [];
    while (vp < vodSlice.length) {
      const [vt, vn] = readVarint(vodSlice, vp);
      vp = vn;
      const vf = Number(vt >> 3n);
      const vw = Number(vt & 7n);
      if (vw === 0) {
        const [vv, va] = readVarint(vodSlice, vp);
        vp = va;
        if (vf === 1) vodRealm = Number(vv);
        else if (vf === 2) vodCourse = Number(vv);
        else if (vf === 4) vodFirstInBounds = Boolean(Number(vv));
      } else if (vw === 2) {
        const [vl, va] = readVarint(vodSlice, vp);
        const ve = va + Number(vl);
        if (ve > vodSlice.length) break;
        if (vf === 3) {
          const ra = decodeRelayAddress(vodSlice.subarray(va, ve), defaultSecurePort);
          if (ra) vodAddrs.push(ra);
        }
        vp = ve;
      } else if (vw === 1) {
        vp += 8;
      } else if (vw === 5) {
        vp += 4;
      } else {
        break;
      }
    }
    for (const ra of vodAddrs) {
      out.push({
        ...ra,
        realm: ra.realm || vodRealm,
        courseId: ra.courseId || vodCourse,
        useFirstInBounds: vodFirstInBounds,
      });
    }
  }
  return out;
}

function decodeWorldAttributeChat(buf: Uint8Array): { chat: DecodedChatMessage | null; worldTime: number } {
  let waTime = 0;
  let waType = 0;
  let payload: Uint8Array | null = null;
  let pos = 0;
  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const f = Number(tag >> 3n);
    const w = Number(tag & 7n);
    if (w === 0) {
      const [val, afterVal] = readVarint(buf, pos);
      pos = afterVal;
      if (f === 1) waTime = Number(val);
      else if (f === 3) waType = Number(val);
    } else if (w === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      const end = afterLen + Number(len);
      if (end > buf.length) break;
      if (f === 4) payload = buf.subarray(afterLen, end);
      pos = end;
    } else if (w === 1) {
      pos += 8;
    } else if (w === 5) {
      pos += 4;
    } else {
      break;
    }
  }
  // WAT_SPA = 5 (SocialPlayerAction chat), WAT_GRP_M = 103 (GroupMessage)
  if (!payload || (waType !== 5 && waType !== 103)) return { chat: null, worldTime: waTime };
  const decoder = new TextDecoder();
  let riderId: number | undefined;
  let spaType: number | undefined;
  let firstName = '';
  let lastName = '';
  let message = '';
  let p = 0;
  while (p < payload.length) {
    try {
      const [tag, nextP] = readVarint(payload, p);
      p = nextP;
      const f = Number(tag >> 3n);
      const w = Number(tag & 7n);
      if (w === 0) {
        const [val, afterVal] = readVarint(payload, p);
        p = afterVal;
        if (f === 1 && !riderId) riderId = Number(val);
        else if (f === 2 && waType === 103 && !riderId) riderId = Number(val);
        else if (f === 3 && waType === 5) spaType = Number(val);
      } else if (w === 2) {
        const [len, afterLen] = readVarint(payload, p);
        const end = afterLen + Number(len);
        if (end > payload.length) break;
        const text = decoder.decode(payload.subarray(afterLen, end)).trim();
        if (f === 4 && !firstName) firstName = text;
        else if (f === 5 && !lastName) lastName = text;
        else if (f === 6 && !message) message = text;
        else if (waType === 103 && (f === 1 || f === 2 || f === 3) && !message) message = text;
        p = end;
      } else if (w === 1) {
        p += 8;
      } else if (w === 5) {
        p += 4;
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  // Ignore non-text SocialPlayerActions (e.g. RideOn without text)
  if (!message || message.length > 240) return { chat: null, worldTime: waTime };
  if (waType === 5 && spaType !== undefined && spaType !== 1 && spaType !== 0) {
    // Only skip if explicitly a non-chat action with empty/flag-only text
  }
  const from = `${firstName} ${lastName}`.trim() || (riderId ? `Rider #${riderId}` : 'Zwifter');
  return { chat: { riderId, from, message, worldTime: waTime || undefined }, worldTime: waTime };
}

/**
 * Decodes Zwift's `ServerToClient` protobuf containing `states[]` (f8), `player_states[]` (f28),
 * `updates[]` (f9 chat), and `udp_config` / `udp_config_vod_1` / `udp_config_vod_2` (f24, f25, f27).
 */
export function decodeServerToClient(buf: Uint8Array): DecodedServerToClient {
  const out: DecodedServerToClient = {
    playerStates: [],
  };
  const legacyUdp: RelayServerEndpoint[] = [];
  const vodUdp: RelayServerEndpoint[] = [];
  const fullVodUdp: RelayServerEndpoint[] = [];
  const chats: DecodedChatMessage[] = [];
  const fieldCounts = new Map<number, number>();
  let pos = 0;

  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const fieldNum = Number(tag >> 3n);
    const wireType = Number(tag & 7n);
    fieldCounts.set(fieldNum, (fieldCounts.get(fieldNum) ?? 0) + 1);

    if (wireType === 0) {
      const [val, afterVal] = readVarint(buf, pos);
      pos = afterVal;
      const num = Number(val);
      if (fieldNum === 2) out.riderId = num;
      else if (fieldNum === 3) out.worldTime = num;
      else if (fieldNum === 4) out.seqno = num;
      else if (fieldNum === 14) out.zwifters = num;
      else if (fieldNum === 18) out.numMsgs = num;
      else if (fieldNum === 19) out.msgnum = num;
      else if (fieldNum === 20) out.hasSimultLogin = Boolean(num);
      else if (fieldNum === 26) out.expungeReason = num;
    } else if (wireType === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      const end = afterLen + Number(len);
      if (end > buf.length) break;
      const slice = buf.subarray(afterLen, end);
      if (fieldNum === 8 || fieldNum === 28) {
        const ps = decodePlayerState(slice);
        if (ps.id && ps.id > 0) {
          out.playerStates.push(ps);
        }
      } else if (fieldNum === 9) {
        const { chat, worldTime: waTime } = decodeWorldAttributeChat(slice);
        if (waTime > (out.maxWorldAttributeTs ?? 0)) {
          out.maxWorldAttributeTs = waTime;
        }
        if (chat) chats.push(chat);
      } else if (fieldNum === 24) {
        legacyUdp.push(...decodeUdpConfig(slice));
      } else if (fieldNum === 25) {
        vodUdp.push(...decodeUdpConfigVod(slice));
      } else if (fieldNum === 27) {
        fullVodUdp.push(...decodeUdpConfigVod(slice));
      }
      pos = end;
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }

  if (chats.length > 0) {
    out.chatMessages = chats;
  }

  // Prefer fullUDPConfigVOD (f27) -> udpConfigVOD (f25) -> legacy udpConfig (f24)
  if (fullVodUdp.length > 0) {
    out.udpServers = fullVodUdp;
  } else if (vodUdp.length > 0) {
    out.udpServers = vodUdp;
  } else if (legacyUdp.length > 0) {
    out.udpServers = legacyUdp;
  }
  out.debugSummary = Array.from(fieldCounts.entries())
    .map(([f, c]) => (c > 1 ? `f${f}x${c}` : `f${f}`))
    .join(',');

  return out;
}

/**
 * Decodes Zwift's `PlayerState` protobuf returned by
 * `GET /relay/worlds/{worldId}/players/{playerId}` and `ServerToClient.player_states`.
 */
export function decodePlayerState(buf: Uint8Array): DecodedPlayerState {
  const out: DecodedPlayerState = {};
  let pos = 0;

  while (pos < buf.length) {
    const [tag, nextPos] = readVarint(buf, pos);
    pos = nextPos;
    const fieldNum = Number(tag >> 3n);
    const wireType = Number(tag & 7n);

    if (wireType === 0) {
      const [val, afterVal] = readVarint(buf, pos);
      pos = afterVal;
      const num = Number(val);

      switch (fieldNum) {
        case 1:
          out.id = num;
          break;
        case 2:
          out.worldTime = num;
          break;
        case 3:
          out.distance = num;
          break;
        case 4:
          out.roadTime = num;
          break;
        case 5:
          out.laps = num;
          break;
        case 6:
          out.speedKmh = Number((num / 1_000_000).toFixed(1));
          break;
        case 8:
          out.roadPosition = num;
          break;
        case 9:
          out.cadenceRpm = Math.round((num * 60) / 1_000_000);
          break;
        case 10:
          out.draft = num;
          break;
        case 11:
          out.heartrate = num;
          break;
        case 12:
          out.power = num;
          break;
        case 13:
          out.heading = num;
          break;
        case 15:
          out.climbing = num;
          break;
        case 16:
          out.timeSec = num;
          break;
        case 19:
          out.f19 = num;
          // Zwift f19: bit 2 = RoadDirectionForward (1=forward, 0=reverse)
          out.reverse = !Boolean(num & 0x04);
          break;
        case 20: {
          // aux3: bits 8..15 = road_id, bits 0..3 = active Power-Up enum (15 = none)
          out.roadId = (num >>> 8) & 0xffff;
          const puCode = num & 0x0f;
          if (num > 0 && puCode !== 15) {
            if (puCode === 0 && num >= 256) out.activePowerUp = 'feather';
            else if (puCode === 1) out.activePowerUp = 'draft';
            else if (puCode === 4) out.activePowerUp = 'burrito';
            else if (puCode === 5) out.activePowerUp = 'aero';
            else if (puCode === 6) out.activePowerUp = 'ghost';
            else if (puCode === 7) out.activePowerUp = 'steamroller';
            else if (puCode === 8) out.activePowerUp = 'anvil';
            else out.activePowerUp = null;
          } else {
            out.activePowerUp = null;
          }
          break;
        }
        case 23:
          out.justWatching = num;
          break;
        case 28:
          out.watchingRiderId = num;
          break;
        case 29:
          out.groupId = num;
          break;
        case 31:
          out.sport = num;
          break;
        case 33:
          out.timeGap = num;
          break;
        case 35:
          out.courseId = num;
          break;
        case 36:
          out.routeCheckpointIndex = num;
          break;
        case 39:
          out.routeId = num;
          break;
      }
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      pos = afterLen + Number(len);
    } else if (wireType === 5) {
      if (pos + 4 <= buf.length) {
        const dv = new DataView(buf.buffer, buf.byteOffset + pos, 4);
        const fval = dv.getFloat32(0, true);
        if (fieldNum === 25 && Number.isFinite(fval)) {
          out.x = fval;
        } else if (fieldNum === 26 && Number.isFinite(fval) && fval > 500) {
          // Zwift PlayerState.altitude (f26) uses half-centimeters above a 9000 sea-level datum
          out.yRaw = fval;
          out.altitudeM = Number(((fval - 9000) / 200).toFixed(1));
        } else if (fieldNum === 27 && Number.isFinite(fval)) {
          out.z = fval;
        } else if (fieldNum === 34 && Number.isFinite(fval)) {
          out.eventDistanceM = Number((fval / 100).toFixed(1));
        }
      }
      pos += 4;
    } else {
      break;
    }
  }

  return out;
}

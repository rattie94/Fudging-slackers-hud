export interface DecodedPlayerState {
  id?: number;
  worldTime?: number;
  distance?: number;
  roadTime?: number;
  laps?: number;
  speedKmh?: number;
  cadenceRpm?: number;
  heartrate?: number;
  power?: number;
  climbing?: number;
  timeSec?: number;
  justWatching?: number;
  altitudeM?: number;
  watchingRiderId?: number;
  groupId?: number;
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
  }
  return [result, idx];
}

/**
 * Decodes Zwift's `PlayerState` protobuf returned by
 * `GET /relay/worlds/{worldId}/players/{playerId}`.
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
      // Varint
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
        case 9:
          out.cadenceRpm = Math.round((num * 60) / 1_000_000);
          break;
        case 11:
          out.heartrate = num;
          break;
        case 12:
          out.power = num;
          break;
        case 15:
          out.climbing = num;
          break;
        case 16:
          out.timeSec = num;
          break;
        case 23:
          out.justWatching = num;
          break;
        case 28:
          out.watchingRiderId = num;
          break;
        case 29:
          out.groupId = num;
          break;
      }
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 2) {
      const [len, afterLen] = readVarint(buf, pos);
      pos = afterLen + Number(len);
    } else if (wireType === 5) {
      if (fieldNum === 26 && pos + 4 <= buf.length) {
        const dv = new DataView(buf.buffer, buf.byteOffset + pos, 4);
        const rawAlt = dv.getFloat32(0, true);
        // Zwift PlayerState.altitude (f26) uses half-centimeters above a 9000 sea-level datum
        if (Number.isFinite(rawAlt) && rawAlt > 500) {
          out.altitudeM = Number(((rawAlt - 9000) / 200).toFixed(1));
        }
      }
      pos += 4;
    } else {
      break;
    }
  }

  return out;
}

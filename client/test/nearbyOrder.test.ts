import assert from 'node:assert/strict';
import test from 'node:test';
import type { FsNearbyRider } from '../src/types';
import {
  sliceNearbyWindow,
  splitPelotonRadarOrder,
} from '../src/utils/nearbyOrder.ts';

function makeRider(id: number, gapMeters: number, isWatching = false): FsNearbyRider {
  return {
    athleteId: id,
    fullName: `Rider ${id}`,
    pen: 'C',
    gapSec: Math.round(-gapMeters / 10),
    gapMeters,
    speedKmh: 38,
    powerW: 250,
    wkg: 3.3,
    heartrate: 145,
    distanceKm: 10,
    isWatching,
  };
}

test('both windows preserve the same incoming server order despite small gap fluctuations', () => {
  // Server stabilized order: [ahead11, ahead12, watched(1), behind21, behind22]
  // Note: gapMeters on ahead11 (8m) vs ahead12 (10m) has small 2m jitter,
  // but server order [11, 12, 1, 21, 22] MUST be treated as authoritative!
  const incoming = [
    makeRider(11, 8),
    makeRider(12, 10),
    makeRider(1, 0, true),
    makeRider(21, -11),
    makeRider(22, -9),
  ];

  const nearbyOut = sliceNearbyWindow(incoming, 1, 6, 6);
  const radarOut = splitPelotonRadarOrder(incoming, 1, 10.5);

  assert.deepEqual(nearbyOut.map((r) => r.athleteId), [11, 12, 1, 21, 22]);
  // PelotonRadar ahead is closest-first ([12, 11]) and behind is closest-first ([21, 22])
  assert.deepEqual(radarOut.ahead.map((e) => e.rider.athleteId), [12, 11]);
  assert.deepEqual(radarOut.behind.map((e) => e.rider.athleteId), [21, 22]);
});

test('a genuine server-side order change is reflected immediately by both windows', () => {
  const updated = [
    makeRider(12, 14),
    makeRider(11, 6),
    makeRider(1, 0, true),
    makeRider(22, -7),
    makeRider(21, -15),
  ];

  const nearbyOut = sliceNearbyWindow(updated, 1, 6, 6);
  const radarOut = splitPelotonRadarOrder(updated, 1, 10.5);

  assert.deepEqual(nearbyOut.map((r) => r.athleteId), [12, 11, 1, 22, 21]);
  assert.deepEqual(radarOut.ahead.map((e) => e.rider.athleteId), [11, 12]);
  assert.deepEqual(radarOut.behind.map((e) => e.rider.athleteId), [22, 21]);
});

test('ahead/behind slicing around watched rider preserves slot limits', () => {
  const ahead = Array.from({ length: 12 }, (_, i) => makeRider(100 + i, 120 - i * 10));
  const watched = makeRider(1, 0, true);
  const behind = Array.from({ length: 12 }, (_, i) => makeRider(200 + i, -(i + 1) * 10));
  const incoming = [...ahead, watched, ...behind];

  const nearbyOut = sliceNearbyWindow(incoming, 1, 6, 6);
  assert.equal(nearbyOut.length, 13);
  assert.equal(nearbyOut[6].athleteId, 1);
  assert.deepEqual(nearbyOut.slice(0, 6).map((r) => r.athleteId), [106, 107, 108, 109, 110, 111]);
  assert.deepEqual(nearbyOut.slice(7).map((r) => r.athleteId), [200, 201, 202, 203, 204, 205]);
});

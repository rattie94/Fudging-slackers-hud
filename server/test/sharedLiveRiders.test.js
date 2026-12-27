import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSharedLiveRiders, MAX_SHARED_LIVE_RIDERS } from '../dist/chase/sharedLiveRiders.js';
import { NearbyRiderTracker, toFsNearbyRider } from '../dist/chase/nearbyTracker.js';
import { ChaseEngine } from '../dist/chase/engine.js';

test('Phase 6G.1: shared live-rider collection scales beyond 25 up to 80 evaluated UDP riders with stale tracking and dedup', () => {
  const tracker = new NearbyRiderTracker();
  const baseNow = 1_000_000;
  const packets = [];

  // Watched rider + 95 nearby live riders (48 ahead, 47 behind)
  for (let i = 1; i <= 95; i += 1) {
    const ahead = i <= 48;
    const dz = ahead ? 200 * i : -200 * (i - 48); // +/- up to ~96m (x/z in cm)
    packets.push({
      id: 2000 + i,
      distance: 10_000 + (ahead ? i * 2 : -(i - 48) * 2),
      speedKmh: 40,
      power: 280 + (i % 50),
      heartrate: 155,
      x: 1000,
      z: 1000 + dz,
    });
  }

  tracker.ingestPackets(packets, baseNow);
  // Mark one rider stale by ingesting only the remaining 94 slightly later
  tracker.ingestPackets(packets.slice(0, 94), baseNow + 4_000);

  const evalRes = tracker.evaluate(
    {
      watchedId: 999,
      x: 1000,
      z: 1000,
      speedKmh: 40,
      distanceM: 10_000,
      forwardVec: { fx: 0, fz: 1 },
    },
    baseNow + 4_000
  );

  assert.ok(evalRes.riders.length > 25, 'expected > 25 evaluated riders from UDP tracker');

  const scored = evalRes.riders.map((entry) => ({
    ...toFsNearbyRider(entry, `Rider ${entry.athleteId}`, 'B', 75),
    absDistM: entry.absDistM,
    isAhead: entry.isAhead,
  }));

  // Inject duplicate of a kept close rider + invalid rider records to test dedup and malformed guard
  const keptSample = scored.find((r) => r.absDistM <= 10) || scored[0];
  scored.push({
    ...keptSample,
    isStale: true,
    absDistM: keptSample.absDistM + 5,
  });
  scored.push({
    athleteId: -1,
    fullName: 'Malformed',
    pen: 'A',
    gapSec: 0,
    speedKmh: 0,
    powerW: 0,
    wkg: 0,
    heartrate: null,
    distanceKm: 0,
    absDistM: 0,
    isAhead: true,
  });

  const watchedRow = {
    athleteId: 999,
    fullName: 'Watched Rider',
    pen: 'B',
    gapSec: 0,
    gapMeters: 0,
    speedKmh: 40,
    powerW: 300,
    wkg: 4.0,
    heartrate: 160,
    distanceKm: 10,
    isWatching: true,
  };

  const shared = buildSharedLiveRiders(scored, watchedRow, 40 / 3.6, MAX_SHARED_LIVE_RIDERS);
  // Up to 80 non-watched + 1 watched = 81 total
  assert.equal(shared.length, 81);
  assert.equal(new Set(shared.map((r) => r.athleteId)).size, 81);

  const watchedIdx = shared.findIndex((r) => r.athleteId === 999);
  assert.equal(watchedIdx, 40);
  // Ahead riders appear before watched rider; behind riders after
  for (let i = 0; i < watchedIdx; i += 1) {
    assert.ok((shared[i].gapMeters ?? 0) >= 0 || shared[i].gapSec <= 0);
  }
  for (let i = watchedIdx + 1; i < shared.length; i += 1) {
    assert.ok((shared[i].gapMeters ?? 0) <= 0 || shared[i].gapSec >= 0);
  }
  // Duplicate preferred fresh over stale
  assert.equal(shared.some((r) => r.athleteId === keptSample.athleteId && !r.isStale), true);
  // Invalid rider ID excluded
  assert.equal(shared.some((r) => r.athleteId === -1), false);
});

test('Phase 6G.1: REST fallback riders > 14 reach shared live collection while ChaseEngine keeps nearby & peloton compatible', () => {
  const restCandidates = [];
  for (let i = 1; i <= 32; i += 1) {
    const ahead = i <= 16;
    restCandidates.push({
      athleteId: 5000 + i,
      fullName: `REST Rider ${i}`,
      pen: 'C',
      gapSec: ahead ? -i : i - 16,
      gapMeters: ahead ? i * 11 : -(i - 16) * 11,
      speedKmh: 38,
      powerW: 250,
      wkg: 3.3,
      heartrate: null,
      distanceKm: 15,
      isStale: i % 5 === 0,
    });
  }
  const watchedRow = {
    athleteId: 777,
    fullName: 'Me',
    pen: 'C',
    gapSec: 0,
    gapMeters: 0,
    speedKmh: 38,
    powerW: 260,
    wkg: 3.5,
    heartrate: 150,
    distanceKm: 15,
    isWatching: true,
  };

  const sharedRest = buildSharedLiveRiders(restCandidates, watchedRow, 38 / 3.6);
  assert.equal(sharedRest.length, 33);
  assert.equal(sharedRest.filter((r) => r.isStale).length > 0, true);

  const engine = new ChaseEngine({ simulator: false });
  const now = Date.now();
  engine.setNearby(sharedRest.slice(0, 15), 'snapshot', now);
  engine.setPeloton({
    totalNearby: sharedRest.length,
    aheadCount: 16,
    behindCount: 16,
    groups: [],
    radarDots: [],
    trail: [],
    liveRiders: sharedRest,
  });

  const tel = engine.getTelemetry();
  assert.equal(tel.nearby.length, 15);
  assert.equal(tel.peloton.liveRiders.length, 33);
});

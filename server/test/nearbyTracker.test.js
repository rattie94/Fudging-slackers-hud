import assert from 'node:assert/strict';
import test from 'node:test';
import { NearbyRiderTracker } from '../dist/chase/nearbyTracker.js';

const BASE_CTX = {
  watchedId: 5147311,
  x: 10_000,
  z: 2_000,
  speedKmh: 38,
  distanceM: 12_000,
  roadId: 12,
  altitudeM: 20,
  reverse: true,
  forwardVec: { fx: 1, fz: 0 },
};

test('maintains persistent rider records keyed by athleteId and separates fresh vs stale telemetry', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 100_000;

  tracker.ingestPackets(
    [
      { id: 101, x: 10_400, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: false },
      { id: 102, x: 9_600, z: 2_000, speedKmh: 38, power: 240, roadId: 12, reverse: false },
    ],
    t0
  );

  // Move riders 101 and 102 forward so motionVec is populated
  tracker.ingestPackets(
    [
      { id: 101, x: 10_600, z: 2_000, speedKmh: 39, power: 260, roadId: 12, reverse: false },
      { id: 102, x: 9_800, z: 2_000, speedKmh: 38, power: 245, roadId: 12, reverse: false },
    ],
    t0 + 1_000
  );

  const freshEval = tracker.evaluate(BASE_CTX, t0 + 1_000);
  assert.equal(freshEval.freshCount, 2);
  assert.equal(freshEval.staleCount, 0);
  assert.equal(freshEval.draftersAhead, 1); // rider 101 is 6m ahead
  assert.equal(freshEval.tacticalRiders.length, 2);

  // At t0 + 5_000 (4s after 101's last packet, 5s after 102's): both are retained in 8s window,
  // marked stale, excluded from draftersAhead & tacticalRiders, and keep lastFreshGapMeters
  const staleEval = tracker.evaluate(
    { ...BASE_CTX, x: 10_200 },
    t0 + 5_000
  );
  assert.equal(staleEval.allActiveCount, 2);
  assert.equal(staleEval.staleCount, 2);
  assert.equal(staleEval.freshCount, 0);
  assert.equal(staleEval.draftersAhead, 0);
  assert.equal(staleEval.tacticalRiders.length, 0);
  assert.equal(staleEval.riders.find((r) => r.athleteId === 101)?.gapMeters, 6);
});

test('retains RoboPacer pack riders with mismatched reverse flags when movement vectors agree', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 200_000;

  tracker.ingestPackets(
    [{ id: 201, x: 10_300, z: 2_000, speedKmh: 38, power: 255, roadId: 12, reverse: false }],
    t0
  );
  tracker.ingestPackets(
    [{ id: 201, x: 10_500, z: 2_000, speedKmh: 38, power: 265, roadId: 12, reverse: false }],
    t0 + 1_000
  );

  const res = tracker.evaluate(BASE_CTX, t0 + 1_000);
  assert.equal(res.allActiveCount, 1);
  assert.equal(res.riders[0].athleteId, 201);
});

test('rejects genuine opposite-direction riders via velocity vector check', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 300_000;

  tracker.ingestPackets(
    [{ id: 301, x: 10_800, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: false }],
    t0
  );
  tracker.ingestPackets(
    [{ id: 301, x: 10_600, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: false }],
    t0 + 1_000
  );

  const res = tracker.evaluate(BASE_CTX, t0 + 1_000);
  assert.equal(res.allActiveCount, 0);
});

test('handles departure after 8s, reappearance within 8s, and watched target changes', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 400_000;

  tracker.ingestPackets(
    [{ id: 401, x: 10_500, z: 2_000, speedKmh: 38, power: 245, roadId: 12, reverse: true }],
    t0
  );
  assert.equal(tracker.evaluate(BASE_CTX, t0 + 4_500).staleCount, 1);

  // Reappears at +5s with fresh power
  tracker.ingestPackets(
    [{ id: 401, x: 10_700, z: 2_000, speedKmh: 40, power: 310, roadId: 12, reverse: true }],
    t0 + 5_000
  );
  const reappeared = tracker.evaluate(BASE_CTX, t0 + 5_000);
  assert.equal(reappeared.freshCount, 1);
  assert.equal(reappeared.staleCount, 0);
  assert.equal(reappeared.riders[0].powerW, 310);

  // Departs after >8s without updates
  const departed = tracker.evaluate(BASE_CTX, t0 + 13_500);
  assert.equal(departed.allActiveCount, 0);
  assert.equal(tracker.size(), 0);

  // Watched target change clears existing records
  tracker.ingestPackets(
    [{ id: 402, x: 10_500, z: 2_000, speedKmh: 38, power: 245, roadId: 12, reverse: true }],
    t0 + 14_000
  );
  assert.equal(tracker.size(), 1);
  tracker.setWatchedTarget(999999, 1);
  assert.equal(tracker.size(), 0);

  // World ID change also clears existing records even if watchedId stays the same
  tracker.ingestPackets(
    [{ id: 403, x: 10_500, z: 2_000, speedKmh: 38, power: 245, roadId: 12, reverse: true }],
    t0 + 15_000
  );
  assert.equal(tracker.size(), 1);
  tracker.setWatchedTarget(999999, 9);
  assert.equal(tracker.size(), 0);
});

test('stale side and absDistM remain frozen while stale, then resume immediately on fresh telemetry', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 500_000;

  // Rider 501 is 8m ahead of watched (10_000 -> 10_800) moving forward
  tracker.ingestPackets(
    [{ id: 501, x: 10_600, z: 2_000, speedKmh: 38, power: 260, roadId: 12, reverse: true }],
    t0
  );
  tracker.ingestPackets(
    [{ id: 501, x: 10_800, z: 2_000, speedKmh: 38, power: 260, roadId: 12, reverse: true }],
    t0 + 1_000
  );

  const freshBefore = tracker.evaluate({ ...BASE_CTX, x: 10_000 }, t0 + 1_000);
  assert.equal(freshBefore.riders[0].isAhead, true);
  assert.equal(freshBefore.riders[0].absDistM, 8);
  assert.equal(freshBefore.draftersAhead, 1);

  // 4.5s later, watched has ridden past 10_800 to 12_000 (12m past stale coords!),
  // but rider 501 is stale so side (isAhead=true), absDistM (8), and gapMeters (8) stay frozen,
  // and stale rider contributes 0 to draftersAhead and tacticalRiders.
  const staleDuring = tracker.evaluate({ ...BASE_CTX, x: 12_000 }, t0 + 5_500);
  assert.equal(staleDuring.riders.length, 1);
  assert.equal(staleDuring.riders[0].isStale, true);
  assert.equal(staleDuring.riders[0].isAhead, true);
  assert.equal(staleDuring.riders[0].absDistM, 8);
  assert.equal(staleDuring.riders[0].gapMeters, 8);
  assert.equal(staleDuring.draftersAhead, 0);
  assert.equal(staleDuring.tacticalRiders.length, 0);

  // Fresh packet arrives at t0 + 6_000 with rider 501 now 10m behind (11_000 vs 12_000)
  tracker.ingestPackets(
    [{ id: 501, x: 11_000, z: 2_000, speedKmh: 38, power: 240, roadId: 12, reverse: true }],
    t0 + 6_000
  );
  const freshAfter = tracker.evaluate({ ...BASE_CTX, x: 12_000 }, t0 + 6_000);
  assert.equal(freshAfter.riders[0].isStale, false);
  assert.equal(freshAfter.riders[0].isAhead, false);
  assert.equal(freshAfter.riders[0].absDistM, 10);
  assert.equal(freshAfter.riders[0].gapMeters, -10);
  assert.equal(freshAfter.tacticalRiders.length, 1);
});

test('partial power-up/state update preserves existing x/z/roadId without marking spatial coords fresh', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 600_000;

  tracker.ingestPackets(
    [{ id: 601, x: 10_400, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true }],
    t0
  );
  tracker.ingestPackets(
    [{ id: 601, x: 10_600, z: 2_000, speedKmh: 38, power: 255, roadId: 12, reverse: true }],
    t0 + 1_000
  );

  const initial = tracker.evaluate(BASE_CTX, t0 + 1_000);
  assert.equal(initial.riders.length, 1);
  assert.equal(initial.riders[0].absDistM, 6);

  // Partial power-up update arrives at t0 + 1_500 without x, z, or roadId
  tracker.ingestPackets(
    [{ id: 601, activePowerUp: 'aero', power: 340 }],
    t0 + 1_500
  );
  const rec = tracker.getRecord(601);
  assert.equal(rec?.state.x, 10_600);
  assert.equal(rec?.state.z, 2_000);
  assert.equal(rec?.state.roadId, 12);
  assert.equal(rec?.state.activePowerUp, 'aero');
  assert.equal(rec?.lastSpatialPacketAt, t0 + 1_000);

  const afterPartial = tracker.evaluate(BASE_CTX, t0 + 1_500);
  assert.equal(afterPartial.riders.length, 1);
  assert.equal(afterPartial.riders[0].absDistM, 6);
  assert.equal(afterPartial.riders[0].state.activePowerUp, 'aero');
  assert.equal(afterPartial.riders[0].powerW, 340);
});

test('explicit invalid or reset spatial values are not overwritten by old coordinates', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 700_000;

  tracker.ingestPackets(
    [{ id: 701, x: 10_600, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true }],
    t0
  );
  // Explicit reset (x: 0, z: 0) must NOT silently restore 10_600, 2_000
  tracker.ingestPackets(
    [{ id: 701, x: 0, z: 0, speedKmh: 0, power: 0 }],
    t0 + 500
  );

  const rec = tracker.getRecord(701);
  assert.equal(rec?.state.x, 0);
  assert.equal(rec?.state.z, 0);
  assert.equal(rec?.isStale, true);
});

test('stale rider receiving a partial update remains stale until fresh coordinates arrive', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 800_000;

  tracker.ingestPackets(
    [{ id: 801, x: 10_500, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true }],
    t0
  );
  tracker.ingestPackets(
    [{ id: 801, x: 10_700, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true }],
    t0 + 1_000
  );
  tracker.evaluate(BASE_CTX, t0 + 1_000);

  // At t0 + 5_000 (4s since last spatial packet), rider is stale; partial power-up packet arrives
  tracker.ingestPackets(
    [{ id: 801, activePowerUp: 'feather' }],
    t0 + 5_000
  );
  const whileStale = tracker.evaluate({ ...BASE_CTX, x: 11_500 }, t0 + 5_000);
  assert.equal(whileStale.riders.length, 1);
  assert.equal(whileStale.riders[0].isStale, true);
  assert.equal(whileStale.riders[0].absDistM, 7); // frozen
  assert.equal(whileStale.draftersAhead, 0);
  assert.equal(whileStale.tacticalRiders.length, 0);

  // Fresh complete coordinates arrive at t0 + 5_500 -> resumes normal calculations immediately
  tracker.ingestPackets(
    [{ id: 801, x: 11_800, z: 2_000, speedKmh: 40, power: 290, roadId: 12, reverse: true }],
    t0 + 5_500
  );
  const resumed = tracker.evaluate({ ...BASE_CTX, x: 11_500 }, t0 + 5_500);
  assert.equal(resumed.riders[0].isStale, false);
  assert.equal(resumed.riders[0].absDistM, 3);
  assert.equal(resumed.draftersAhead, 1);
  assert.equal(resumed.tacticalRiders.length, 1);
});

test('small 1m fluctuations do not repeatedly swap riders within 2.0m ORDER_DEADBAND_M', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 900_000;

  // Initial positions ahead of watched rider (x = 10_000):
  // 901 is at 10m ahead (11_000), 902 is at 12m ahead (11_200).
  // stabilizedAhead is closest-first [901, 902], so riders (farthest-ahead-first) is [902, 901].
  tracker.ingestPackets(
    [
      { id: 901, x: 11_000, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true },
      { id: 902, x: 11_200, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true },
    ],
    t0
  );
  const initial = tracker.evaluate(BASE_CTX, t0);
  assert.deepEqual(initial.riders.map((r) => r.athleteId), [902, 901]);

  // Both riders and watched rider move forward (+x).
  // At t0 + 500: watched is at 10_500, 901 is at 11_700 (12.0m ahead), 902 is at 11_600 (11.0m ahead).
  // 901 is only 1.0m ahead of 902 (< 2.0m deadband), so order must stay [902, 901] without flapping.
  tracker.ingestPackets(
    [
      { id: 901, x: 11_700, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true },
      { id: 902, x: 11_600, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true },
    ],
    t0 + 500
  );
  const jitter = tracker.evaluate({ ...BASE_CTX, x: 10_500 }, t0 + 500);
  assert.deepEqual(jitter.riders.map((r) => r.athleteId), [902, 901]);
});

test('genuine overtake exceeding 2.0m ORDER_DEADBAND_M updates ordering promptly', () => {
  const tracker = new NearbyRiderTracker();
  const t0 = 950_000;

  // Initial positions: 911 at 10m ahead (11_000), 912 at 12m ahead (11_200) -> [912, 911].
  tracker.ingestPackets(
    [
      { id: 911, x: 11_000, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true },
      { id: 912, x: 11_200, z: 2_000, speedKmh: 38, power: 250, roadId: 12, reverse: true },
    ],
    t0
  );
  const initial = tracker.evaluate(BASE_CTX, t0);
  assert.deepEqual(initial.riders.map((r) => r.athleteId), [912, 911]);

  // Both riders move forward (+x) relative to watched at 10_500:
  // 911 surges to 11_800 (13m ahead) while 912 is at 11_500 (10m ahead) -> 3m > 2.0m deadband.
  // Order must promptly update to [911, 912].
  tracker.ingestPackets(
    [
      { id: 911, x: 11_800, z: 2_000, speedKmh: 42, power: 340, roadId: 12, reverse: true },
      { id: 912, x: 11_500, z: 2_000, speedKmh: 36, power: 220, roadId: 12, reverse: true },
    ],
    t0 + 500
  );
  const overtaken = tracker.evaluate({ ...BASE_CTX, x: 10_500 }, t0 + 500);
  assert.deepEqual(overtaken.riders.map((r) => r.athleteId), [911, 912]);
});

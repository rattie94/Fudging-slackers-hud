import test from 'node:test';
import assert from 'node:assert/strict';
import { ChaseEngine } from '../dist/chase/engine.js';

function makeAthlete(id, fullName, speed = 38, power = 260, weightKg = 70) {
  return {
    id,
    fullName,
    weightKg,
    ftp: 280,
    pen: 'A',
    state: {
      power,
      speed,
      heartrate: 155,
      cadence: 90,
      draft: 12,
      distanceKm: 5.0,
      elapsedSec: 600,
      grade: 0,
    },
  };
}

function makeEval(riderId, segmentLengthM = 400, progressRatio = 0.5, nowMs = Date.now()) {
  const distRemaining = Math.round(segmentLengthM * (1 - progressRatio));
  return {
    riderId,
    worldId: 4,
    routeId: 22757204,
    lap: 1,
    isFresh: true,
    sprintSlug: 'peristyle-sprint',
    climbSlug: null,
    riderOffsetFromLapStartM: Math.round(segmentLengthM * progressRatio),
    matchedSectionIndex: 0,
    nextSprint: {
      name: 'Peristyle Sprint',
      type: 'sprint',
      distanceToStartM: 0,
      distanceRemainingM: distRemaining,
      lengthM: segmentLengthM,
      inSegment: true,
      countdownSec: null,
    },
    nextClimb: null,
    updatedAtMs: nowMs,
  };
}

test('ChaseEngine global watched-rider context: self, RoboPacer, rider switching, distinct PBs, no PB, and delayed async PB isolation', async () => {
  // Deferred resolver for Rider A's PB lookup to simulate delayed async worker response
  let resolveRiderAPb;
  const pendingByCall = [];

  const mockReadClient = {
    lookupPb: (riderId, canonicalKey) => {
      if (riderId === 1001) {
        return new Promise((resolve) => {
          pendingByCall.push({ riderId, canonicalKey, resolve });
          resolveRiderAPb = resolve;
        });
      }
      if (riderId === 5147311) {
        // Robo Pacer has a faster 22s PB
        return Promise.resolve({
          pb: { bestElapsedMs: 22_000 },
          splits: [
            { progressPct: 0, elapsedMs: 0 },
            { progressPct: 50, elapsedMs: 11_000 },
            { progressPct: 100, elapsedMs: 22_000 },
          ],
        });
      }
      // Rider 2002 has no PB
      return Promise.resolve(null);
    },
    close: async () => {},
  };

  const engine = new ChaseEngine(undefined, undefined, undefined, mockReadClient);
  try {

    // 1. Self-riding (Rider A: 1001) enters segment -> starts effort & async PB lookup
    const t0 = 1_700_000_000_000;
    engine.setWatching(makeAthlete(1001, 'Self Rider', 40, 300, 72));
    engine.setRoadSegmentEvaluation(makeEval(1001, 400, 0.25, t0), t0);
    engine.setRoadSegmentEvaluation(makeEval(1001, 400, 0.5, t0 + 5_000), t0 + 5_000);

    let snap = engine.getTelemetry();
    assert.equal(snap.watching.id, 1001);
    assert.equal(snap.watching.fullName, 'Self Rider');
    assert.equal(snap.route.activeEfforts?.length, 1);
    assert.equal(snap.route.activeEfforts?.[0].riderId, 1001);

    // 2. Switch to Robo Pacer (5147311) BEFORE Rider A's PB lookup resolves!
    engine.setWatching(makeAthlete(5147311, 'D. Miguel [RoboPacer]', 42, 240, 65));
    snap = engine.getTelemetry();
    assert.equal(snap.watching.id, 5147311);
    assert.equal(snap.watching.fullName, 'D. Miguel [RoboPacer]');
    assert.equal(snap.watching.state.speed, 42);
    // Rider A's active effort must be cleared immediately
    assert.equal(snap.route.activeEfforts?.length, 0);

    // 3. Delayed async PB response for Rider A arrives AFTER switching to Robo Pacer
    assert.ok(resolveRiderAPb);
    resolveRiderAPb({
      pb: { bestElapsedMs: 30_000 },
      splits: [
        { progressPct: 0, elapsedMs: 0 },
        { progressPct: 50, elapsedMs: 15_000 },
        { progressPct: 100, elapsedMs: 30_000 },
      ],
    });
    await new Promise((r) => setTimeout(r, 20));

    // Robo Pacer enters segment and gets Robo Pacer's own 22s PB (NOT Rider A's 30s PB)
    engine.setRoadSegmentEvaluation(makeEval(5147311, 400, 0.25, t0 + 10_000), t0 + 10_000);
    await new Promise((r) => setTimeout(r, 20));
    engine.setRoadSegmentEvaluation(makeEval(5147311, 400, 0.5, t0 + 15_000), t0 + 15_000);

    snap = engine.getTelemetry();
    assert.equal(snap.watching.id, 5147311);
    assert.equal(snap.route.activeEfforts?.length, 1);
    assert.equal(snap.route.activeEfforts?.[0].riderId, 5147311);
    assert.equal(snap.route.activeEfforts?.[0].ghostStatus, 'ready');
    assert.equal(snap.route.activeEfforts?.[0].ghost?.pbElapsedMs, 22_000);

    // 4. Switch to Rider 2002 (no PB) -> Robo Pacer's effort clears, Rider 2002 shows ghost: null & ghostStatus: 'no_pb'
    engine.setWatching(makeAthlete(2002, 'Teammate NoPB', 36, 220, 68));
    engine.setRoadSegmentEvaluation(makeEval(2002, 400, 0.25, t0 + 20_000), t0 + 20_000);
    await new Promise((r) => setTimeout(r, 20));
    engine.setRoadSegmentEvaluation(makeEval(2002, 400, 0.5, t0 + 25_000), t0 + 25_000);

    snap = engine.getTelemetry();
    assert.equal(snap.watching.id, 2002);
    assert.equal(snap.route.activeEfforts?.length, 1);
    assert.equal(snap.route.activeEfforts?.[0].riderId, 2002);
    assert.equal(snap.route.activeEfforts?.[0].ghost, null);
    assert.equal(snap.route.activeEfforts?.[0].ghostStatus, 'no_pb');
  } finally {
    // No persistent resources to tear down on in-memory ChaseEngine with mock read client
  }
});

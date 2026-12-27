import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInitialCompetitorState,
  evaluateStrongestCompetitor,
} from '../src/utils/competitorIntel.ts';
import type { FsNearbyRider } from '../src/types.ts';

function makeRider(overrides: Partial<FsNearbyRider> = {}): FsNearbyRider {
  return {
    athleteId: 2001,
    fullName: 'Rival Rider',
    pen: 'C',
    gapSec: 6,
    gapMeters: 60,
    speedKmh: 36,
    powerW: 260,
    wkg: 3.6,
    heartrate: 155,
    distanceKm: 12.5,
    isWatching: false,
    ...overrides,
  };
}

const SELF_WATCH = {
  id: 1518280,
  speedKmh: 35,
  powerW: 210,
  wkg: 3.1,
  isWatchingSelf: true,
  isSpectating: false,
};

test('6N.8: selects relevant close threat over high-power distant rider', () => {
  const distantSprinter = makeRider({
    athleteId: 101,
    fullName: 'Distant Sprinter',
    gapSec: 75,
    gapMeters: 800,
    speedKmh: 45,
    powerW: 480,
    wkg: 6.2,
  });
  const closeThreat = makeRider({
    athleteId: 102,
    fullName: 'Close Rival',
    gapSec: 5,
    gapMeters: 50,
    speedKmh: 38,
    powerW: 280,
    wkg: 4.0,
  });

  const res = evaluateStrongestCompetitor({
    nearby: [distantSprinter, closeThreat],
    watching: SELF_WATCH,
    nowMs: 10_000,
  });

  assert.equal(res.strongest?.athleteId, 102);
  assert.equal(res.strongest?.fullName, 'Close Rival');
});

test('6N.8: excludes stale telemetry and handles missing/insufficient data honestly', () => {
  const staleRider = makeRider({ athleteId: 301, fullName: 'Stale Rider', isStale: true, wkg: 5.5 });
  const expiredFreshness = makeRider({ athleteId: 302, fullName: 'Old Rider', freshnessMs: 15_000, wkg: 5.0 });

  const emptyRes = evaluateStrongestCompetitor({
    nearby: [staleRider, expiredFreshness],
    watching: SELF_WATCH,
    nowMs: 10_000,
  });
  assert.equal(emptyRes.strongest, null);
  assert.equal(emptyRes.confidence, 'UNAVAILABLE');
  assert.equal(emptyRes.alert, null);

  // Single sample without W/kg -> LOW confidence and no false alert
  const noWkgRider = makeRider({ athleteId: 303, wkg: null, powerW: 0, speedKmh: 34 });
  const lowRes = evaluateStrongestCompetitor({
    nearby: [noWkgRider],
    watching: SELF_WATCH,
    nowMs: 12_000,
  });
  assert.equal(lowRes.strongest?.athleteId, 303);
  assert.equal(lowRes.confidence, 'LOW');
  assert.equal(lowRes.alert, null);
});

test('6N.8: detects closing rate, maintains hysteresis stability, and switches on decisive threat', () => {
  let state = createInitialCompetitorState();
  const riderA = makeRider({ athleteId: 401, fullName: 'Rider A', gapSec: 8, speedKmh: 37, wkg: 3.9 });
  const riderB = makeRider({ athleteId: 402, fullName: 'Rider B', gapSec: 10, speedKmh: 36, wkg: 3.8 });

  // Sample 1 & 2 establish Rider A
  let res = evaluateStrongestCompetitor({ nearby: [riderA, riderB], watching: SELF_WATCH, prevState: state, nowMs: 10_000 });
  state = res.nextState;
  res = evaluateStrongestCompetitor({
    nearby: [makeRider({ ...riderA, gapSec: 7.5 }), makeRider({ ...riderB, gapSec: 9.8 })],
    watching: SELF_WATCH,
    prevState: state,
    nowMs: 12_000,
  });
  state = res.nextState;
  assert.equal(res.strongest?.athleteId, 401);

  // Small fluctuation in Rider B does NOT cause flicker
  res = evaluateStrongestCompetitor({
    nearby: [makeRider({ ...riderA, gapSec: 7.6, wkg: 3.8 }), makeRider({ ...riderB, gapSec: 9.4, wkg: 4.0 })],
    watching: SELF_WATCH,
    prevState: state,
    nowMs: 14_000,
  });
  state = res.nextState;
  assert.equal(res.strongest?.athleteId, 401);

  // Decisive attack & fast closing by Rider B switches strongest competitor and emits alert
  res = evaluateStrongestCompetitor({
    nearby: [
      makeRider({ ...riderA, gapSec: 15, speedKmh: 33, wkg: 2.8 }),
      makeRider({ ...riderB, gapSec: 4, speedKmh: 43, powerW: 390, wkg: 5.4 }),
    ],
    watching: SELF_WATCH,
    prevState: state,
    nowMs: 16_000,
  });
  assert.equal(res.strongest?.athleteId, 402);
  assert.equal(res.strongest?.changedSincePrev, true);
  assert.ok(res.alert !== null);
  assert.equal(res.alert?.athleteId, 402);
});

test('6N.8: enforces alert cooldowns and suppresses personal alerts in spectator mode', () => {
  let state = createInitialCompetitorState();
  const attacker = makeRider({ athleteId: 501, fullName: 'Attacker', gapSec: 12, speedKmh: 35, wkg: 3.2 });

  // Warm up 2 steady samples (no closing alert yet)
  let res = evaluateStrongestCompetitor({ nearby: [attacker], watching: SELF_WATCH, prevState: state, nowMs: 10_000 });
  state = res.nextState;
  res = evaluateStrongestCompetitor({
    nearby: [makeRider({ ...attacker, gapSec: 12, speedKmh: 35, wkg: 3.3 })],
    watching: SELF_WATCH,
    prevState: state,
    nowMs: 12_000,
  });
  state = res.nextState;
  assert.equal(res.alert, null);

  // Trigger attack alert at 14_000
  res = evaluateStrongestCompetitor({
    nearby: [makeRider({ ...attacker, gapSec: 7, speedKmh: 42, powerW: 370, wkg: 5.0 })],
    watching: SELF_WATCH,
    prevState: state,
    nowMs: 14_000,
  });
  state = res.nextState;
  assert.equal(res.alert?.kind, 'ATTACK');

  // Immediate repeat within cooldown -> suppressed
  res = evaluateStrongestCompetitor({
    nearby: [makeRider({ ...attacker, gapSec: 5, speedKmh: 43, powerW: 380, wkg: 5.1 })],
    watching: SELF_WATCH,
    prevState: state,
    nowMs: 16_000,
  });
  assert.equal(res.alert, null);

  // Spectator mode -> never emits personal threat alert
  const specRes = evaluateStrongestCompetitor({
    nearby: [makeRider({ ...attacker, gapSec: 4, speedKmh: 44, powerW: 400, wkg: 5.4 })],
    watching: { ...SELF_WATCH, isWatchingSelf: false, isSpectating: true },
    prevState: createInitialCompetitorState(),
    nowMs: 100_000,
  });
  assert.equal(specRes.alert, null);
});

test('6N.8: modular historical profile supplements score and increases confidence without excluding riders lacking history', () => {
  const rider = makeRider({ athleteId: 601, gapSec: 5, speedKmh: 38, powerW: 290, wkg: 4.1 });
  let state = createInitialCompetitorState();
  for (let i = 0; i < 3; i++) {
    const res = evaluateStrongestCompetitor({
      nearby: [rider],
      watching: SELF_WATCH,
      prevState: state,
      nowMs: 10_000 + i * 2_000,
    });
    state = res.nextState;
    if (i === 2) {
      // Without historical data, rider is still ranked using live telemetry with MEDIUM confidence
      assert.equal(res.strongest?.athleteId, 601);
      assert.equal(res.confidence, 'MEDIUM');
      assert.equal(res.strongest?.historicalSource, null);
    }
  }

  // With modular historical profile, confidence reaches HIGH
  const withHist = evaluateStrongestCompetitor({
    nearby: [rider],
    watching: SELF_WATCH,
    historyProvider: {
      id: 'zwiftpower',
      getProfile: (id) =>
        id === 601
          ? { athleteId: 601, source: 'zwiftpower', zpCategory: 'B', racingScore: 520, zpRank: 80 }
          : null,
    },
    prevState: state,
    nowMs: 16_000,
  });
  assert.equal(withHist.strongest?.athleteId, 601);
  assert.equal(withHist.confidence, 'HIGH');
  assert.equal(withHist.strongest?.historicalSource, 'zwiftpower');
  assert.equal(withHist.strongest?.zpCategory, 'B');
});

test('6N.8.1: embedded Zwift competitionMetrics enrich scoring and expire cleanly when stale', () => {
  const now = 100_000;
  const freshMetricsRider = makeRider({
    athleteId: 701,
    gapSec: 5,
    speedKmh: 38,
    powerW: 290,
    wkg: 4.1,
    racingScore: 485,
    category: 'B',
    zFtp: 295,
    profileFetchedAtMs: now - 60_000,
  });

  let state = createInitialCompetitorState();
  let res = evaluateStrongestCompetitor({ nearby: [freshMetricsRider], watching: SELF_WATCH, prevState: state, nowMs: now });
  state = res.nextState;
  res = evaluateStrongestCompetitor({ nearby: [freshMetricsRider], watching: SELF_WATCH, prevState: state, nowMs: now + 2_000 });
  state = res.nextState;
  res = evaluateStrongestCompetitor({ nearby: [freshMetricsRider], watching: SELF_WATCH, prevState: state, nowMs: now + 4_000 });

  assert.equal(res.strongest?.historicalSource, 'zwift_metrics');
  assert.equal(res.strongest?.racingScore, 485);
  assert.equal(res.strongest?.zpCategory, 'B');
  assert.equal(res.confidence, 'HIGH');

  // Expired historical profile (>30m) is ignored, rider still ranked via live telemetry with MEDIUM confidence
  const staleMetricsRider = makeRider({
    ...freshMetricsRider,
    profileFetchedAtMs: now - 35 * 60 * 1000,
  });
  const staleRes = evaluateStrongestCompetitor({
    nearby: [staleMetricsRider],
    watching: SELF_WATCH,
    prevState: res.nextState,
    nowMs: now + 6_000,
  });
  assert.equal(staleRes.strongest?.athleteId, 701);
  assert.equal(staleRes.strongest?.historicalSource, null);
  assert.equal(staleRes.confidence, 'MEDIUM');
});

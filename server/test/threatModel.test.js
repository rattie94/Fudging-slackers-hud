import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCompetitorTrackerState,
  evaluateStrongestCompetitor,
} from '../dist/chase/competitorIntel.js';

const WATCHING = {
  id: 1518280,
  speedKmh: 38,
  powerW: 240,
  wkg: 3.5,
};

// Note: In FsNearbyRider (nearbyTracker.ts), gapSec < 0 = AHEAD of user, gapSec > 0 = BEHIND user.
function makeRider(overrides = {}) {
  return {
    athleteId: 2001,
    fullName: 'Rival',
    pen: 'A',
    gapSec: -6,
    gapMeters: 60,
    speedKmh: 37,
    powerW: 230,
    wkg: 3.3,
    heartrate: 160,
    distanceKm: 15,
    isWatching: false,
    freshnessMs: 500,
    ...overrides,
  };
}

test('6N.9 Threat Model: excludes strong rider far ahead who is not closing and rider behind moving away', () => {
  const farAheadUnreachable = makeRider({
    athleteId: 101,
    fullName: 'Runaway Leader',
    gapSec: -45,
    gapMeters: 500,
    speedKmh: 44,
    powerW: 390,
    wkg: 5.5,
  });
  const behindMovingAway = makeRider({
    athleteId: 102,
    fullName: 'Dropped Strongman',
    gapSec: 12,
    gapMeters: 120,
    speedKmh: 34,
    powerW: 310,
    wkg: 4.4,
  });

  const res = evaluateStrongestCompetitor({
    nearby: [farAheadUnreachable, behindMovingAway],
    watching: WATCHING,
    nowMs: 10_000,
  });

  assert.equal(res.strongest, null);
});

test('6N.9 Threat Model: weak rider close behind and closing quickly becomes CHASING_ME threat', () => {
  const closingChaser = makeRider({
    athleteId: 201,
    fullName: 'Closing Chaser',
    gapSec: 8,
    gapMeters: 80,
    speedKmh: 43,
    powerW: 260,
    wkg: 3.6,
  });

  let state = createCompetitorTrackerState();
  let res = evaluateStrongestCompetitor({
    nearby: [closingChaser],
    watching: WATCHING,
    prevState: state,
    nowMs: 10_000,
  });
  state = res.nextState;

  res = evaluateStrongestCompetitor({
    nearby: [{ ...closingChaser, gapSec: 5.5, gapMeters: 55 }],
    watching: WATCHING,
    prevState: state,
    nowMs: 12_000,
  });

  assert.equal(res.strongest?.athleteId, 201);
  assert.equal(res.strongest?.threatDirection, 'CHASING_ME');
  assert.ok((res.strongest?.estimatedCatchSec ?? 999) < 30);
});

test('6N.9 Threat Model: rider ahead within realistic catching distance becomes CHASING_TARGET', () => {
  const vulnerableAhead = makeRider({
    athleteId: 301,
    fullName: 'Fading Rider',
    gapSec: -10,
    gapMeters: 100,
    speedKmh: 34,
    powerW: 195,
    wkg: 2.8,
  });

  const res = evaluateStrongestCompetitor({
    nearby: [vulnerableAhead],
    watching: WATCHING,
    nowMs: 10_000,
  });

  assert.equal(res.strongest?.athleteId, 301);
  assert.equal(res.strongest?.threatDirection, 'CHASING_TARGET');
});

test('6N.9 Threat Model: rider attacking from user group becomes GROUP_ATTACK threat while steady pack mate is ignored', () => {
  const steadyPackMate = makeRider({
    athleteId: 401,
    fullName: 'Pack Mate',
    gapSec: -0.4,
    gapMeters: 4,
    speedKmh: 38.2,
    powerW: 245,
    wkg: 3.5,
  });
  const attacker = makeRider({
    athleteId: 402,
    fullName: 'Group Attacker',
    gapSec: -2.5,
    gapMeters: 25,
    speedKmh: 44.5,
    powerW: 410,
    wkg: 5.8,
  });

  const res = evaluateStrongestCompetitor({
    nearby: [steadyPackMate, attacker],
    watching: WATCHING,
    nowMs: 10_000,
  });

  assert.equal(res.strongest?.athleteId, 402);
  assert.equal(res.strongest?.threatDirection, 'GROUP_ATTACK');
  assert.equal(res.strongest?.isAttacking, true);
});

test('6N.9 Threat Model: high Racing Score alone never creates a threat, and missing historical data does not exclude genuine threat', () => {
  const highScoreNonThreat = makeRider({
    athleteId: 501,
    fullName: 'High ZRS Cruise',
    gapSec: 30,
    gapMeters: 330,
    speedKmh: 35,
    powerW: 220,
    wkg: 3.1,
    racingScore: 890,
    zFtp: 390,
  });
  const noHistoryThreat = makeRider({
    athleteId: 502,
    fullName: 'No History Threat',
    gapSec: 6,
    gapMeters: 60,
    speedKmh: 43,
    powerW: 320,
    wkg: 4.6,
    racingScore: null,
    zFtp: null,
  });

  const res = evaluateStrongestCompetitor({
    nearby: [highScoreNonThreat, noHistoryThreat],
    watching: WATCHING,
    nowMs: 10_000,
  });

  assert.equal(res.strongest?.athleteId, 502);
  assert.equal(res.byDirection.chasingMe?.athleteId, 502);
});

test('6N.9 Threat Model: competing threats in different directions & GPS jitter/stale resilience', () => {
  const chasingMe = makeRider({
    athleteId: 601,
    fullName: 'Chaser Behind',
    gapSec: 7,
    gapMeters: 70,
    speedKmh: 42.5,
    powerW: 310,
    wkg: 4.4,
  });
  const chasingTarget = makeRider({
    athleteId: 602,
    fullName: 'Target Ahead',
    gapSec: -16,
    gapMeters: 160,
    speedKmh: 36,
    powerW: 215,
    wkg: 3.1,
  });
  const staleRider = makeRider({
    athleteId: 603,
    fullName: 'Stale Ghost',
    gapSec: -2,
    speedKmh: 46,
    wkg: 6.0,
    isStale: true,
    freshnessMs: 18_000,
  });

  const res = evaluateStrongestCompetitor({
    nearby: [chasingMe, chasingTarget, staleRider],
    watching: WATCHING,
    nowMs: 10_000,
  });

  assert.equal(res.byDirection.chasingMe?.athleteId, 601);
  assert.equal(res.byDirection.chasingTarget?.athleteId, 602);
  assert.ok(res.strongest && res.strongest.athleteId !== 603);
});

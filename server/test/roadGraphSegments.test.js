import assert from 'node:assert/strict';
import test from 'node:test';
import { zwiftRoadGraph } from '../dist/providers/zwiftRoadGraph.js';
import { isUdpRouteProgressFresh, resolveActiveRouteWorldId } from '../dist/providers/zwift.js';
import { ChaseEngine } from '../dist/chase/engine.js';

function rpToRoadTime(rp) {
  return Math.round(rp * 1_000_000 + 5000);
}

test('forward boundary precision: Glasgow Crit Circuit The Clyde Kicker', async () => {
  await zwiftRoadGraph.ensureLoaded();
  const riderId = 71001;
  // The Clyde Kicker: roadId 9, reverse false, roadStart 0.3661348831, roadFinish 0.4820664593
  const base = {
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    riderId,
    speedKmh: 36,
    currentLap: 1,
  };

  // Just before roadStart
  const before = zwiftRoadGraph.evaluateNextSegments({
    ...base,
    roadTime: rpToRoadTime(0.364),
  });
  assert.ok(before?.nextClimb);
  assert.equal(before.nextClimb.name, 'The Clyde Kicker');
  assert.equal(before.nextClimb.inSegment, false);
  assert.ok(before.nextClimb.distanceToStartM > 0 && before.nextClimb.distanceToStartM < 20);

  // At roadStart
  const atStart = zwiftRoadGraph.evaluateNextSegments({
    ...base,
    roadTime: rpToRoadTime(0.36614),
  });
  assert.ok(atStart?.nextClimb);
  assert.equal(atStart.nextClimb.inSegment, true);
  assert.equal(atStart.nextClimb.distanceToStartM, 0);
  assert.ok(
    Math.abs((atStart.nextClimb.distanceRemainingM ?? 0) - 301) <= 3,
    `expected ~301m remaining at start, got ${atStart.nextClimb.distanceRemainingM}`
  );

  // Mid-segment
  const mid = zwiftRoadGraph.evaluateNextSegments({
    ...base,
    roadTime: rpToRoadTime(0.4241),
  });
  assert.equal(mid?.nextClimb?.inSegment, true);
  assert.ok((mid?.nextClimb?.distanceRemainingM ?? 0) > 120 && (mid?.nextClimb?.distanceRemainingM ?? 0) < 180);

  // Immediately before roadFinish
  const beforeFinish = zwiftRoadGraph.evaluateNextSegments({
    ...base,
    roadTime: rpToRoadTime(0.4815),
  });
  assert.equal(beforeFinish?.nextClimb?.inSegment, true);
  assert.ok((beforeFinish?.nextClimb?.distanceRemainingM ?? 99) <= 5);

  // At / immediately after roadFinish
  const atFinish = zwiftRoadGraph.evaluateNextSegments({
    ...base,
    roadTime: rpToRoadTime(0.48207),
  });
  assert.equal(atFinish?.nextClimb?.inSegment, false);
  assert.ok((atFinish?.nextClimb?.distanceToStartM ?? 0) > 2500);
});

test('reverse boundary precision and direction isolation: The Clyde Kicker Reverse', async () => {
  await zwiftRoadGraph.ensureLoaded();
  const riderId = 71002;
  // Scotland After Party (worldId 13) includes The Clyde Kicker Reverse:
  // roadId 9, reverse true, roadStart 0.6986324797, roadFinish 0.4820664593, distance ~600m
  const baseRev = {
    routeName: 'Scotland After Party',
    worldId: 13,
    roadId: 9,
    reverse: true,
    riderId,
    speedKmh: 36,
    currentLap: 1,
  };

  // Before reverse start (higher rp = earlier in reverse travel)
  const beforeRev = zwiftRoadGraph.evaluateNextSegments({
    ...baseRev,
    roadTime: rpToRoadTime(0.701),
  });
  assert.equal(beforeRev?.nextClimb?.name, 'The Clyde Kicker Reverse');
  assert.equal(beforeRev?.nextClimb?.inSegment, false);

  // Inside reverse segment (rp decreasing from 0.6986 toward 0.4821)
  const insideRev = zwiftRoadGraph.evaluateNextSegments({
    ...baseRev,
    roadTime: rpToRoadTime(0.6985),
  });
  assert.equal(insideRev?.nextClimb?.inSegment, true);
  assert.ok(
    Math.abs((insideRev?.nextClimb?.distanceRemainingM ?? 0) - 600) <= 5,
    `expected ~600m remaining on reverse climb, got ${insideRev?.nextClimb?.distanceRemainingM}`
  );

  // Midway through reverse segment
  const midRev = zwiftRoadGraph.evaluateNextSegments({
    ...baseRev,
    roadTime: rpToRoadTime(0.59),
  });
  assert.equal(midRev?.nextClimb?.inSegment, true);
  assert.ok((midRev?.nextClimb?.distanceRemainingM ?? 0) > 250 && (midRev?.nextClimb?.distanceRemainingM ?? 0) < 350);

  // Past reverse finish (rp <= roadFinish)
  const afterRev = zwiftRoadGraph.evaluateNextSegments({
    ...baseRev,
    roadTime: rpToRoadTime(0.4819),
  });
  assert.equal(afterRev?.nextClimb?.inSegment, false);

  // Forward rider on roadId 9 must NEVER trigger reverse segment
  const wrongDir = zwiftRoadGraph.evaluateNextSegments({
    ...baseRev,
    reverse: false,
    riderId: 71003,
    roadTime: rpToRoadTime(0.6),
  });
  assert.equal(wrongDir, null);
});

test('repeated road sections and leadinOnly filtering across laps', async () => {
  await zwiftRoadGraph.ensureLoaded();
  const riderId = 71004;

  // Glasgow Crit Circuit starts lead-in on roadId 11 before entering roadId 9 Champion's Sprint (offset -199.72m)
  // AND crosses Champion's Sprint again at the end of the lap (offset 2812.17m).
  zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 11,
    reverse: false,
    roadTime: rpToRoadTime(0.8),
    riderId,
    speedKmh: 40,
    currentLap: 1,
  });
  const inLeadInSprint = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.98),
    riderId,
    speedKmh: 40,
    currentLap: 1,
  });
  assert.equal(inLeadInSprint?.isInLeadIn, true);
  assert.equal(inLeadInSprint?.nextSprint?.name, "Champion's Sprint");
  assert.equal(inLeadInSprint?.nextSprint?.inSegment, true);
  assert.ok((inLeadInSprint?.riderOffsetFromLapStartM ?? 0) < 0);

  // Advance cursor into lap middle (The Clyde Kicker, offset ~1081m), then to lap-end Champion's Sprint (offset ~2812m)
  zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.4),
    riderId,
    speedKmh: 40,
    currentLap: 1,
  });
  const atLapEndSprint = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.98),
    riderId,
    speedKmh: 40,
    currentLap: 1,
  });
  assert.equal(atLapEndSprint?.isInLeadIn, false);
  assert.equal(atLapEndSprint?.nextSprint?.inSegment, true);
  assert.ok((atLapEndSprint?.riderOffsetFromLapStartM ?? 0) > 2800);

  // On Lap 2+, leadinOnly segment must NOT trigger even if near negative/wrap boundary
  const lap2Approaching = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.15),
    riderId: 71005,
    speedKmh: 40,
    currentLap: 2,
  });
  assert.equal(lap2Approaching?.nextSprint?.inSegment, false);
  assert.ok((lap2Approaching?.nextSprint?.distanceToStartM ?? 0) > 2000);
});

test('lead-in and Lap Start transition anchors riderOffsetFromLapStartM continuously', async () => {
  await zwiftRoadGraph.ensureLoaded();
  const riderId = 71006;

  // Start in Glasgow Crit Circuit lead-in on roadId 11, then enter roadId 9 (rp = 0.97 -> ~185m before Lap Start banner)
  zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 11,
    reverse: false,
    roadTime: rpToRoadTime(0.8),
    riderId,
    speedKmh: 36,
    currentLap: 1,
  });
  const leadInLoc = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.97),
    riderId,
    speedKmh: 36,
    currentLap: 1,
  });
  assert.ok(leadInLoc);
  assert.equal(leadInLoc.isInLeadIn, true);
  assert.ok(leadInLoc.riderOffsetFromLapStartM < 0 && leadInLoc.riderOffsetFromLapStartM > -200);

  // Cross Lap Start banner onto Lap 1 (roadId 9, rp = 0.02 -> ~50m past Lap Start banner)
  const lap1Loc = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.02),
    riderId,
    speedKmh: 36,
    currentLap: 1,
  });
  assert.ok(lap1Loc);
  assert.equal(lap1Loc.isInLeadIn, false);
  assert.ok(lap1Loc.riderOffsetFromLapStartM >= 0 && lap1Loc.riderOffsetFromLapStartM < 150);
});

test('dropout cache distinguishes fresh vs cached and invalidates on rider/route/world/lap changes', async () => {
  await zwiftRoadGraph.ensureLoaded();
  const engine = new ChaseEngine({
    routeName: 'Glasgow Crit Circuit',
    worldName: 'Scotland',
    courseTotalKm: 3.01,
    courseKm: 3.01,
    speedKmh: 36,
  });
  engine.applyZwiftRoute({ name: 'Glasgow Crit Circuit', world: 'Scotland' }, undefined, undefined, true, false);
  engine.setWatching({
    id: 71007,
    fullName: 'Test Rider',
    pen: 'C',
    weightKg: 75,
    ftpW: 250,
    state: { power: 250, speed: 36, heartrate: 150, cadence: 90, distanceKm: 1.1, elapsedSec: 120, grade: 2 },
  });

  const evalRes = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.4),
    riderId: 71007,
    speedKmh: 36,
    currentLap: 1,
  });
  assert.ok(evalRes);

  const t0 = 1_000_000;
  engine.setRoadSegmentEvaluation(evalRes, t0);

  // Fresh immediately
  const freshState = engine.getRoadSegmentEvaluationState(t0 + 100);
  assert.ok(freshState);
  assert.equal(freshState.isFresh, true);
  assert.equal(freshState.isCached, false);

  // Cached during 400ms..2500ms dropout grace
  const cachedState = engine.getRoadSegmentEvaluationState(t0 + 1500);
  assert.ok(cachedState);
  assert.equal(cachedState.isFresh, false);
  assert.equal(cachedState.isCached, true);

  // Expired after 2500ms
  const expiredState = engine.getRoadSegmentEvaluationState(t0 + 2600);
  assert.equal(expiredState, null);

  // Context invalidation checks: lap change, route change, rider change
  engine.setRoadSegmentEvaluation(evalRes, t0);
  engine.setActiveLapMode(2, false);
  assert.equal(engine.getRoadSegmentEvaluationState(t0 + 100), null);

  engine.setActiveLapMode(1, true);
  engine.setRoadSegmentEvaluation(evalRes, t0);
  engine.applyZwiftRoute({ name: 'Tempus Fugit', world: 'Watopia' }, undefined, undefined, true, false);
  assert.equal(engine.getRoadSegmentEvaluationState(t0 + 100), null);

  engine.applyZwiftRoute({ name: 'Glasgow Crit Circuit', world: 'Scotland' }, undefined, undefined, true, false);
  engine.setRoadSegmentEvaluation(evalRes, t0);
  engine.setWatching({
    id: 71008,
    fullName: 'Other Rider',
    pen: 'C',
    weightKg: 75,
    ftpW: 250,
    state: { power: 250, speed: 36, heartrate: 150, cadence: 90, distanceKm: 1.1, elapsedSec: 120, grade: 2 },
  });
  assert.equal(engine.getRoadSegmentEvaluationState(t0 + 100), null);
});

test('Lap Finish is isolated from Sprint/KOM detection and custom segments fall back to 1D riddenKm', async () => {
  await zwiftRoadGraph.ensureLoaded();
  const glasgow = zwiftRoadGraph.resolveRoute({ name: 'Glasgow Crit Circuit', worldId: 13 });
  assert.ok(glasgow);
  const lapFinish = glasgow.lapSegments.find((s) => s.slug === 'lap-finish');
  assert.ok(lapFinish);
  assert.equal(lapFinish.type, 'segment');

  const engine = new ChaseEngine({
    routeName: 'Glasgow Crit Circuit',
    worldName: 'Scotland',
    courseTotalKm: 3.01,
    courseKm: 3.01,
    speedKmh: 36,
  });
  engine.applyZwiftRoute({ name: 'Glasgow Crit Circuit', world: 'Scotland' }, undefined, undefined, true, false);
  engine.setWatching({
    id: 71009,
    fullName: 'Custom Rider',
    pen: 'C',
    weightKg: 75,
    ftpW: 250,
    state: { power: 250, speed: 36, heartrate: 150, cadence: 90, distanceKm: 1.0, elapsedSec: 100, grade: 0 },
  });

  const evalRes = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Glasgow Crit Circuit',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.4),
    riderId: 71009,
    speedKmh: 36,
    currentLap: 1,
  });
  assert.ok(evalRes);
  engine.setRoadSegmentEvaluation(evalRes, Date.now());

  // Custom segments must bypass road-graph override and use 1D riddenKm
  engine.setCustomRouteSegments([
    { name: 'My Custom Sprint', slug: 'custom-sprint-0', type: 'sprint', fromKm: 0.8, toKm: 1.2, lengthM: 400, avgIncline: 0 },
  ]);
  engine.setRouteProgress(1.0, 3.01);
  const tel = engine.getTelemetry();
  assert.equal(tel.route.nextSprint?.name, 'My Custom Sprint');
  assert.equal(tel.route.nextSprint?.inSegment, true);
});

test('resolveActiveRouteWorldId prefers route world over stale relay worldId and falls back cleanly', () => {
  // New York resolves to worldId 4 even when relay reports 1 (Watopia)
  assert.equal(resolveActiveRouteWorldId('New York', 1), 4);
  assert.equal(resolveActiveRouteWorldId('  new york  ', 1), 4);

  // Scotland resolves to worldId 13 even when relay reports a different world
  assert.equal(resolveActiveRouteWorldId('Scotland', 4), 13);

  // Unknown route world names fall back to the relay worldId
  assert.equal(resolveActiveRouteWorldId('Unknown World', 9), 9);
  assert.equal(resolveActiveRouteWorldId('', 4), 4);
  assert.equal(resolveActiveRouteWorldId(undefined, 0), undefined);

  // Watopia continues to resolve correctly
  assert.equal(resolveActiveRouteWorldId('Watopia', 1), 1);
  assert.equal(resolveActiveRouteWorldId('Watopia', 4), 1);
});

test('Prospect Park Loop with reverse:true but increasing roadPercent infers forward travel and detects Peristyle Sprint', async () => {
  await zwiftRoadGraph.ensureLoaded();
  const riderId = 71020;

  // First packet with reverse:true on Prospect Park Loop (only reverse:false sections) must NOT guess from 1 packet
  const first = zwiftRoadGraph.evaluateNextSegments({
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    roadId: 215,
    reverse: true,
    roadTime: rpToRoadTime(0.210041),
    riderId,
    speedKmh: 38,
    currentLap: 1,
  });
  assert.equal(first, null);

  // Second packet with increasing roadPercent (0.210041 -> 0.268282) confirms forward travel
  const second = zwiftRoadGraph.evaluateNextSegments({
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    roadId: 215,
    reverse: true,
    roadTime: rpToRoadTime(0.268282),
    riderId,
    speedKmh: 38,
    currentLap: 1,
  });
  assert.ok(second);
  assert.equal(second.nextSprint?.name, 'The Peristyle Sprint');
  assert.equal(second.nextSprint?.inSegment, false);

  // Continuous forward progression through 0.40 -> 0.53 -> 0.55 into The Peristyle Sprint
  zwiftRoadGraph.evaluateNextSegments({
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    roadId: 215,
    reverse: true,
    roadTime: rpToRoadTime(0.40),
    riderId,
    speedKmh: 40,
    currentLap: 1,
  });
  zwiftRoadGraph.evaluateNextSegments({
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    roadId: 215,
    reverse: true,
    roadTime: rpToRoadTime(0.53),
    riderId,
    speedKmh: 40,
    currentLap: 1,
  });
  const insideSprint = zwiftRoadGraph.evaluateNextSegments({
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    roadId: 215,
    reverse: true,
    roadTime: rpToRoadTime(0.55),
    riderId,
    speedKmh: 40,
    currentLap: 1,
  });
  assert.ok(insideSprint);
  assert.equal(insideSprint.nextSprint?.name, 'The Peristyle Sprint');
  assert.equal(insideSprint.nextSprint?.inSegment, true);
  assert.ok((insideSprint.nextSprint?.distanceRemainingM ?? 0) > 200);
});

test('genuine reverse travel, exact reverse priority, history resets, and oncoming rider rejection', async () => {
  await zwiftRoadGraph.ensureLoaded();

  // 1. Exact reverse match takes priority immediately on first packet
  const exactRev = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Scotland After Party',
    worldId: 13,
    roadId: 9,
    reverse: true,
    roadTime: rpToRoadTime(0.65),
    riderId: 71021,
    speedKmh: 36,
    currentLap: 1,
  });
  assert.ok(exactRev);
  assert.equal(exactRev.nextClimb?.name, 'The Clyde Kicker Reverse');
  assert.equal(exactRev.nextClimb?.inSegment, true);

  // 2. Genuine reverse travel with decreasing roadPercent (even if f19 reverse:false)
  const revFallbackId = 71022;
  const revP1 = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Scotland After Party',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.66),
    riderId: revFallbackId,
    speedKmh: 36,
    currentLap: 1,
  });
  assert.equal(revP1, null);
  const revP2 = zwiftRoadGraph.evaluateNextSegments({
    routeName: 'Scotland After Party',
    worldId: 13,
    roadId: 9,
    reverse: false,
    roadTime: rpToRoadTime(0.62),
    riderId: revFallbackId,
    speedKmh: 36,
    currentLap: 1,
  });
  assert.ok(revP2);
  assert.equal(revP2.nextClimb?.name, 'The Clyde Kicker Reverse');
  assert.equal(revP2.nextClimb?.inSegment, true);

  // 3. Route/road change resets history (switching revFallbackId to Prospect Park Loop needs 2 packets again)
  const afterSwitch1 = zwiftRoadGraph.evaluateNextSegments({
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    roadId: 215,
    reverse: true,
    roadTime: rpToRoadTime(0.25),
    riderId: revFallbackId,
    speedKmh: 38,
    currentLap: 1,
  });
  assert.equal(afterSwitch1, null);

  // 4. Oncoming / genuinely opposite-direction rider (decreasing rp on forward-only Prospect Park Loop) is rejected
  const oncoming = zwiftRoadGraph.evaluateNextSegments({
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    roadId: 215,
    reverse: true,
    roadTime: rpToRoadTime(0.22),
    riderId: revFallbackId,
    speedKmh: 38,
    currentLap: 1,
  });
  assert.equal(oncoming, null);
});

test('confirmed direction survives duplicate roadPercent and locateRiderOnRoute + evaluateNextSegments on same packet', async () => {
  await zwiftRoadGraph.ensureLoaded();
  const riderId = 71030;
  const base = {
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    roadId: 215,
    reverse: true,
    riderId,
    speedKmh: 40,
    currentLap: 1,
  };

  // Packet 1 at rp = 0.529706 (cannot infer from 1 packet)
  assert.equal(
    zwiftRoadGraph.locateRiderOnRoute({ ...base, roadTime: rpToRoadTime(0.529706) }),
    null
  );

  // Packet 2 at rp = 0.532484: locateRiderOnRoute() confirms forward, then evaluateNextSegments()
  // on the EXACT SAME packet (rp = 0.532484) reuses inferredReverse = false and detects Peristyle Sprint!
  const loc = zwiftRoadGraph.locateRiderOnRoute({ ...base, roadTime: rpToRoadTime(0.532484) });
  assert.ok(loc);
  assert.ok(loc.lapKmPos > 2.2 && loc.lapKmPos < 2.3);

  const segEval = zwiftRoadGraph.evaluateNextSegments({ ...base, roadTime: rpToRoadTime(0.532484) });
  assert.ok(segEval);
  assert.equal(segEval.nextSprint?.name, 'The Peristyle Sprint');
  assert.equal(segEval.nextSprint?.inSegment, true);

  // Duplicate observation with identical roadPercent still preserves confirmed direction
  const dupEval = zwiftRoadGraph.evaluateNextSegments({ ...base, roadTime: rpToRoadTime(0.532484) });
  assert.ok(dupEval);
  assert.equal(dupEval.nextSprint?.name, 'The Peristyle Sprint');
  assert.equal(dupEval.nextSprint?.inSegment, true);
});

test('UDP freshness ownership prevents REST route-progress overwrite while allowing REST fallback when stale', () => {
  const now = 2_000_000;
  const freshUdp = { id: 5147311, distanceM: 2218, updatedAt: now - 1200 };

  // Fresh UDP for same rider owns route progress
  assert.equal(isUdpRouteProgressFresh(freshUdp, 5147311, 2200, now), true);

  // Stale UDP (>= 5000ms) yields route-progress ownership back to REST
  assert.equal(isUdpRouteProgressFresh(freshUdp, 5147311, 2200, now + 4000), false);

  // Different rider yields ownership to REST
  assert.equal(isUdpRouteProgressFresh(freshUdp, 9999999, 2200, now), false);

  // REST resolves Prospect Park Loop world to 4 even when account/relay default is 1 or stale 3
  assert.equal(resolveActiveRouteWorldId('New York', 1), 4);
  assert.equal(resolveActiveRouteWorldId('New York', 3), 4);
  assert.equal(resolveActiveRouteWorldId('Watopia', 4), 1);
  assert.equal(resolveActiveRouteWorldId('Scotland', 1), 13);
});

test('long-route cumulative spline drift does not suppress active Sprint/KOM detection', async () => {
  await zwiftRoadGraph.ensureLoaded();

  // Tides and Temples (worldId 1, id 270817258) -> Sasquatch Sprint at ~36.2km (roadId 149, rev false, 0.548..0.587)
  // Previously failed because cumulative spline drift (~234m) exceeded the ±25m offset gate.
  const tidesRoute = zwiftRoadGraph['findRouteDef']({ id: 270817258 });
  assert.ok(tidesRoute);
  const tidesMeta = zwiftRoadGraph['getBuiltMeta'](tidesRoute);
  const watopiaSegs = zwiftRoadGraph['worldSegments'].get(1);
  const sasquatchInfo = watopiaSegs.get('1058602326');
  assert.ok(sasquatchInfo);
  const sasquatchMidRp = (sasquatchInfo.roadStart + sasquatchInfo.roadFinish) / 2;
  const sasquatchSecIdx = tidesMeta.sections.findIndex(
    (s) =>
      !s.weld &&
      s.roadId === sasquatchInfo.roadId &&
      Boolean(s.reverse) === Boolean(sasquatchInfo.reverse) &&
      sasquatchMidRp >= Math.min(s.start ?? 0, s.end ?? 1) &&
      sasquatchMidRp <= Math.max(s.start ?? 0, s.end ?? 1)
  );
  assert.ok(sasquatchSecIdx >= 0);
  const rider1 = 71040;
  zwiftRoadGraph['riderSectionCursor'].set(`${rider1}:${tidesRoute.id}`, sasquatchSecIdx);
  const sasquatchEval = zwiftRoadGraph.evaluateNextSegments({
    routeId: tidesRoute.id,
    routeName: tidesRoute.name,
    worldId: 1,
    roadId: sasquatchInfo.roadId,
    reverse: Boolean(sasquatchInfo.reverse),
    roadTime: rpToRoadTime(sasquatchMidRp),
    riderId: rider1,
    speedKmh: 42,
    currentLap: 1,
  });
  assert.ok(sasquatchEval);
  assert.equal(sasquatchEval.nextSprint?.name, 'Sasquatch Sprint');
  assert.equal(sasquatchEval.nextSprint?.inSegment, true);
  assert.ok((sasquatchEval.nextSprint?.distanceRemainingM ?? 0) > 100);

  // Itza Climb Finish (worldId 1, id 2333249368) -> Stoneway Sprint Reverse at ~22.4km (roadId 149, rev true)
  const itzaRoute = zwiftRoadGraph['findRouteDef']({ id: 2333249368 });
  assert.ok(itzaRoute);
  const itzaMeta = zwiftRoadGraph['getBuiltMeta'](itzaRoute);
  const stonewayInfo = watopiaSegs.get('-9223372035813841099');
  assert.ok(stonewayInfo);
  const stonewayMidRp = (stonewayInfo.roadStart + stonewayInfo.roadFinish) / 2;
  const stonewaySecIdx = itzaMeta.sections.findIndex(
    (s) =>
      !s.weld &&
      s.roadId === stonewayInfo.roadId &&
      Boolean(s.reverse) === Boolean(stonewayInfo.reverse) &&
      stonewayMidRp >= Math.min(s.start ?? 0, s.end ?? 1) &&
      stonewayMidRp <= Math.max(s.start ?? 0, s.end ?? 1)
  );
  assert.ok(stonewaySecIdx >= 0);
  const rider2 = 71041;
  zwiftRoadGraph['riderSectionCursor'].set(`${rider2}:${itzaRoute.id}`, stonewaySecIdx);
  const stonewayEval = zwiftRoadGraph.evaluateNextSegments({
    routeId: itzaRoute.id,
    routeName: itzaRoute.name,
    worldId: 1,
    roadId: stonewayInfo.roadId,
    reverse: Boolean(stonewayInfo.reverse),
    roadTime: rpToRoadTime(stonewayMidRp),
    riderId: rider2,
    speedKmh: 40,
    currentLap: 1,
  });
  assert.ok(stonewayEval);
  assert.equal(stonewayEval.nextSprint?.name, 'Stoneway Sprint Reverse');
  assert.equal(stonewayEval.nextSprint?.inSegment, true);
});

test('cross-boundary leadinOnly segments remain active across Lap Start on Lap 1 and exclude on Lap 2', async () => {
  await zwiftRoadGraph.ensureLoaded();

  // 1. Neokyo Crit Course (worldId 9, roadId 4, reverse true): ALLEY SPRINT Reverse (-68.94m .. +345.98m)
  const nccRoute = zwiftRoadGraph['findRouteDef']({ name: 'Neokyo Crit Course', worldId: 9 });
  assert.ok(nccRoute);
  const nccMeta = zwiftRoadGraph['getBuiltMeta'](nccRoute);
  const nccLeadSec = nccMeta.sections.findIndex((s) => s.leadin && s.roadId === 4);
  const nccLap1Sec = nccMeta.sections.findIndex((s) => !s.leadin && s.roadId === 4);
  assert.ok(nccLeadSec >= 0 && nccLap1Sec >= 0);

  const riderNcc = 71050;
  // Before entering in lead-in (rp = 0.80 -> before roadStart 0.7841 in reverse)
  zwiftRoadGraph['riderSectionCursor'].set(`${riderNcc}:${nccRoute.id}`, nccLeadSec);
  const beforeNcc = zwiftRoadGraph.evaluateNextSegments({
    routeId: nccRoute.id,
    routeName: nccRoute.name,
    worldId: 9,
    roadId: 4,
    reverse: true,
    roadTime: rpToRoadTime(0.80),
    riderId: riderNcc,
    speedKmh: 40,
    currentLap: 1,
  });
  assert.equal(beforeNcc?.nextSprint?.name, 'ALLEY SPRINT Reverse');
  assert.equal(beforeNcc?.nextSprint?.inSegment, false);

  // Inside lead-in portion (rp = 0.778)
  const inLeadNcc = zwiftRoadGraph.evaluateNextSegments({
    routeId: nccRoute.id,
    routeName: nccRoute.name,
    worldId: 9,
    roadId: 4,
    reverse: true,
    roadTime: rpToRoadTime(0.778),
    riderId: riderNcc,
    speedKmh: 40,
    currentLap: 1,
  });
  assert.equal(inLeadNcc?.isInLeadIn, true);
  assert.equal(inLeadNcc?.nextSprint?.name, 'ALLEY SPRINT Reverse');
  assert.equal(inLeadNcc?.nextSprint?.inSegment, true);

  // Crossed Lap Start into Lap 1 (rp = 0.75, still inside 0.7841..0.72696)
  zwiftRoadGraph['riderSectionCursor'].set(`${riderNcc}:${nccRoute.id}`, nccLap1Sec);
  const onLap1Ncc = zwiftRoadGraph.evaluateNextSegments({
    routeId: nccRoute.id,
    routeName: nccRoute.name,
    worldId: 9,
    roadId: 4,
    reverse: true,
    roadTime: rpToRoadTime(0.75),
    riderId: riderNcc,
    speedKmh: 40,
    currentLap: 1,
  });
  assert.equal(onLap1Ncc?.isInLeadIn, false);
  assert.equal(onLap1Ncc?.nextSprint?.name, 'ALLEY SPRINT Reverse');
  assert.equal(onLap1Ncc?.nextSprint?.inSegment, true);

  // Completed segment on Lap 1 (rp = 0.72 < roadFinish 0.72696) -> moves to CASTLE PARK SPRINT Reverse
  const afterNcc = zwiftRoadGraph.evaluateNextSegments({
    routeId: nccRoute.id,
    routeName: nccRoute.name,
    worldId: 9,
    roadId: 4,
    reverse: true,
    roadTime: rpToRoadTime(0.72),
    riderId: riderNcc,
    speedKmh: 40,
    currentLap: 1,
  });
  assert.equal(afterNcc?.nextSprint?.inSegment, false);
  assert.equal(afterNcc?.nextSprint?.name, 'CASTLE PARK SPRINT Reverse');

  // Excluded on Lap 2+
  const lap2Ncc = zwiftRoadGraph.evaluateNextSegments({
    routeId: nccRoute.id,
    routeName: nccRoute.name,
    worldId: 9,
    roadId: 4,
    reverse: true,
    roadTime: rpToRoadTime(0.75),
    riderId: riderNcc,
    speedKmh: 40,
    currentLap: 2,
  });
  assert.equal(lap2Ncc?.nextSprint?.inSegment, false);
  assert.equal(lap2Ncc?.nextSprint?.name, 'CASTLE PARK SPRINT Reverse');

  // 2. Crêpe Escape (worldId 11, segId 1056322864 = Champs-Élysées loop:true):
  // Loop timing segments are excluded from Sprint/KOM detection and do not falsely trigger on Lap 1.
  const crepeRoute = zwiftRoadGraph['findRouteDef']({ name: 'Crêpe Escape', worldId: 11 });
  assert.ok(crepeRoute);
  const parisSegs = zwiftRoadGraph['worldSegments'].get(11);
  assert.equal(parisSegs.get('1056322864'), undefined);

  // 3. Normal leadinOnly segment finishing before Lap 1 (Tempus Fugit Fuego Flats -574.65.. -76.37m)
  // remains excluded on Lap 1 after Lap Start.
  const tfRoute = zwiftRoadGraph['findRouteDef']({ name: 'Tempus Fugit', worldId: 1 });
  assert.ok(tfRoute);
  const tfMeta = zwiftRoadGraph['getBuiltMeta'](tfRoute);
  const tfLap1Sec = tfMeta.sections.findIndex((s) => !s.leadin && !s.weld);
  assert.ok(tfLap1Sec >= 0);
  const riderTf = 71052;
  zwiftRoadGraph['riderSectionCursor'].set(`${riderTf}:${tfRoute.id}`, tfLap1Sec);
  const tfLap1 = zwiftRoadGraph.evaluateNextSegments({
    routeId: tfRoute.id,
    routeName: tfRoute.name,
    worldId: 1,
    roadId: tfMeta.sections[tfLap1Sec].roadId,
    reverse: Boolean(tfMeta.sections[tfLap1Sec].reverse),
    roadTime: rpToRoadTime((tfMeta.sections[tfLap1Sec].start + tfMeta.sections[tfLap1Sec].end) / 2),
    riderId: riderTf,
    speedKmh: 38,
    currentLap: 1,
  });
  assert.equal(tfLap1?.isInLeadIn, false);
  assert.equal(tfLap1?.nextSprint?.inSegment, false);
});

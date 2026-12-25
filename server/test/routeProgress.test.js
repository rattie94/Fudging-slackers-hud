import assert from 'node:assert/strict';
import test from 'node:test';
import { computeRiderRouteProgress } from '../dist/providers/routeProgress.js';
import { buildRouteWithLeadIn } from '../dist/providers/routeCatalog.js';
import { zwiftRoadGraph } from '../dist/providers/zwiftRoadGraph.js';
import { ChaseEngine } from '../dist/chase/engine.js';

const BASE_LOOP_META = {
  lap: true,
  lapKm: 10,
  firstLapKm: 12,
  activeLeadInKm: 2,
  leadInFreeRideKm: 2,
  manualRouteLocked: false,
  checkpointOdometerOffsetKm: null,
  lapPhaseOffsetKm: null,
};

test('GPS match on Lap 1 preserves preferGraphLocOnLap1 differences cleanly', () => {
  const relayResult = computeRiderRouteProgress({
    rawKm: 5.0,
    courseTotalKm: 12,
    loopMeta: BASE_LOOP_META,
    gpsMatch: { lapKmPos: 4.0 }, // + 2.0 activeLeadIn = 6.0km (> 0.45km diff from 5.0)
    hasGraphLoc: true,
    preferGraphLocOnLap1: false,
    laps: 0,
    isWatchingOther: false,
    inEventNow: false,
  });
  assert.equal(relayResult.routeProgressKm, 5.0);
  assert.equal(relayResult.routeProgressTotalKm, 12);
  assert.equal(relayResult.lapNumber, 1);
  assert.equal(relayResult.isInLeadIn, true);

  const pollResult = computeRiderRouteProgress({
    rawKm: 5.0,
    courseTotalKm: 12,
    loopMeta: BASE_LOOP_META,
    gpsMatch: { lapKmPos: 4.0 },
    hasGraphLoc: true,
    preferGraphLocOnLap1: true,
    laps: 0,
    isWatchingOther: false,
    inEventNow: false,
  });
  assert.equal(pollResult.routeProgressKm, 6.0);
  assert.equal(pollResult.routeProgressTotalKm, 12);
});

test('GPS match on Lap 2+ switches to lapKm and lapNumber >= 2', () => {
  const res = computeRiderRouteProgress({
    rawKm: 15.2,
    courseTotalKm: 12,
    loopMeta: BASE_LOOP_META,
    gpsMatch: { lapKmPos: 3.25 },
    hasGraphLoc: true,
    preferGraphLocOnLap1: true,
    laps: 1,
    isWatchingOther: false,
    inEventNow: false,
  });
  assert.equal(res.lapNumber, 2);
  assert.equal(res.isInLeadIn, false);
  assert.equal(res.routeProgressKm, 3.25);
  assert.equal(res.routeProgressTotalKm, 10);
});

test('checkpoint odometer offset wraps cleanly into Lap 2 without GPS', () => {
  const res = computeRiderRouteProgress({
    rawKm: 17.5,
    courseTotalKm: 12,
    loopMeta: {
      ...BASE_LOOP_META,
      checkpointOdometerOffsetKm: 2.0,
    },
    gpsMatch: null,
    hasGraphLoc: false,
    preferGraphLocOnLap1: false,
    laps: undefined,
    isWatchingOther: false,
    inEventNow: false,
  });
  // shifted = 15.5 > firstLapKm (12), lapNum = 2 + floor((15.5 - 12)/10) = 2
  // effective = (15.5 - 2) % 10 = 3.5
  assert.equal(res.lapNumber, 2);
  assert.equal(res.isInLeadIn, false);
  assert.equal(res.routeProgressKm, 3.5);
  assert.equal(res.routeProgressTotalKm, 10);
});

test('event mode overrides lap progress cleanly when inEventNow is true', () => {
  const res = computeRiderRouteProgress({
    rawKm: 14.4,
    courseTotalKm: 12,
    loopMeta: BASE_LOOP_META,
    gpsMatch: null,
    hasGraphLoc: false,
    preferGraphLocOnLap1: false,
    laps: 1,
    isWatchingOther: false,
    inEventNow: true,
  });
  assert.equal(res.lapNumber, 2);
  assert.equal(res.isInLeadIn, false);
  assert.equal(res.routeProgressKm, 2.4);
  assert.equal(res.routeProgressTotalKm, 10);
});

test('GPS match inside lead-in does not double-add activeLeadIn and transitions cleanly to Lap 1', () => {
  // While inside lead-in (lapKmPos = 1.2km of 2.0km lead-in), activeLeadIn must NOT be added again
  const inLeadIn = computeRiderRouteProgress({
    rawKm: 1.2,
    courseTotalKm: 12,
    loopMeta: BASE_LOOP_META,
    gpsMatch: { lapKmPos: 1.2, isInLeadIn: true },
    hasGraphLoc: true,
    preferGraphLocOnLap1: true,
    laps: 0,
    isWatchingOther: false,
    inEventNow: false,
  });
  assert.equal(inLeadIn.routeProgressKm, 1.2);
  assert.equal(inLeadIn.lapNumber, 1);
  assert.equal(inLeadIn.isInLeadIn, true);

  // Immediately after crossing Lap Start banner onto Lap 1 (isInLeadIn = false, lapKmPos = 0.5km),
  // activeLeadIn (2.0km) IS added so position continues seamlessly at 2.5km of 12km
  const onLap1 = computeRiderRouteProgress({
    rawKm: 2.5,
    courseTotalKm: 12,
    loopMeta: BASE_LOOP_META,
    gpsMatch: { lapKmPos: 0.5, isInLeadIn: false },
    hasGraphLoc: true,
    preferGraphLocOnLap1: true,
    laps: 0,
    isWatchingOther: false,
    inEventNow: false,
  });
  assert.equal(onLap1.routeProgressKm, 2.5);
  assert.equal(onLap1.routeProgressTotalKm, 12);
  assert.equal(onLap1.lapNumber, 1);
  assert.equal(onLap1.isInLeadIn, true);
});

test('Lap 1 mode remains consistent without ping-ponging lead-in segments or profile', () => {
  const engine = new ChaseEngine({
    routeName: 'Test Loop',
    worldName: 'Watopia',
    courseTotalKm: 12,
    courseKm: 12,
    speedKmh: 36,
  });
  const lapProfile = [
    { km: 0, alt: 10, grade: 0 },
    { km: 5, alt: 30, grade: 0.4 },
    { km: 10, alt: 10, grade: -0.4 },
  ];
  const lapSegs = [
    { name: 'Mid Sprint', slug: 'mid-sprint', type: 'sprint', fromKm: 4.0, toKm: 4.3, lengthM: 300, avgIncline: 0 },
  ];
  const built = buildRouteWithLeadIn(lapProfile, lapSegs, 2.0, 10);
  engine.setRouteMeta({
    lap: true,
    lapKm: 10,
    leadInKm: 2.0,
    leadInFreeRideKm: 2.0,
    activeLeadInKm: 2.0,
    lapProfile,
    lapSegments: lapSegs,
    elevationProfile: built.elevationProfile,
    segments: built.segments,
  });

  engine.setActiveLapMode(1, true);
  const segsBefore = engine.getTelemetry().route.segments;
  const profBefore = engine.getTelemetry().route.elevationProfile;

  // Repeated Lap 1 calls must be idempotent and keep lead-in + shifted segment at 6.0-6.3km
  engine.setActiveLapMode(1, true);
  const segsAfter = engine.getTelemetry().route.segments;
  const profAfter = engine.getTelemetry().route.elevationProfile;
  assert.equal(segsBefore[0].fromKm, 6.0);
  assert.deepEqual(segsAfter, segsBefore);
  assert.deepEqual(profAfter, profBefore);
});

test('free-ride lead-in segments anchor relative to Lap Start banner instead of scaling', () => {
  const lapProfile = [
    { km: 0, alt: 10, grade: 0 },
    { km: 10, alt: 10, grade: 0 },
  ];
  const lapSegs = [
    { name: 'Lap Sprint', slug: 'lap-sprint', type: 'sprint', fromKm: 2.0, toKm: 2.2, lengthM: 200, avgIncline: 0 },
  ];
  // Event lead-in = 5.0km, lead-in segment is 1.0km before Lap Start (4.0..4.4km).
  // Free-ride lead-in = 2.0km -> anchored 1.0km before Lap Start at 1.0..1.4km (length 400m preserved!).
  const leadInSegs = [
    { name: 'Lead-In Sprint', slug: 'leadin-sprint', type: 'sprint', fromKm: 4.0, toKm: 4.4, lengthM: 400, avgIncline: 0 },
  ];
  const built = buildRouteWithLeadIn(lapProfile, lapSegs, 2.0, 10, [], leadInSegs, [], 5.0);
  const leadInSeg = built.segments.find((s) => s.slug === 'leadin-sprint');
  assert.ok(leadInSeg);
  assert.equal(leadInSeg.fromKm, 1.0);
  assert.equal(leadInSeg.toKm, 1.4);
  assert.equal(leadInSeg.lengthM, 400);
});

test('zwiftRoadGraph aligns profile endpoints with lapKm and disambiguates routes by worldId', async () => {
  await zwiftRoadGraph.ensureLoaded();

  // Scotland (worldId 13) Glasgow Crit Circuit: profile km endpoint must match lapKm
  const glasgow = zwiftRoadGraph.resolveRoute({ name: 'Glasgow Crit Circuit', worldId: 13 });
  assert.ok(glasgow);
  assert.ok(glasgow.lapProfile.length > 10);
  const lastProfileKm = glasgow.lapProfile[glasgow.lapProfile.length - 1].km;
  assert.ok(Math.abs(lastProfileKm - glasgow.lapKm) < 0.002);

  // World disambiguation: Flat Route exists in Watopia (worldId 1) and Richmond (worldId 2)
  const watopiaFlat = zwiftRoadGraph.resolveRoute({ name: 'Flat Route', worldId: 1 });
  const richmondFlat = zwiftRoadGraph.resolveRoute({ name: 'Flat Route', worldId: 2 });
  assert.ok(watopiaFlat);
  assert.equal(watopiaFlat.worldId, 1);
  if (richmondFlat) {
    assert.equal(richmondFlat.worldId, 2);
    assert.notEqual(watopiaFlat.id, richmondFlat.id);
  }
});

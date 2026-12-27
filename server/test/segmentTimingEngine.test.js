import test from 'node:test';
import assert from 'node:assert/strict';
import { SegmentTimingEngine } from '../dist/segments/segmentTimingEngine.js';
import { ChaseEngine } from '../dist/chase/engine.js';

function makeEval(overrides = {}) {
  return {
    riderId: 5147311,
    routeId: 22757204,
    routeName: 'Prospect Park Loop',
    worldId: 4,
    lapNumber: 1,
    sprintSlug: 'the-peristyle-sprint',
    climbSlug: null,
    nextSprint: {
      name: 'The Peristyle Sprint',
      type: 'sprint',
      lengthM: 400,
      distanceToStartM: 50,
      distanceRemainingM: null,
      inSegment: false,
      countdownSec: 4,
    },
    nextClimb: null,
    isInLeadIn: false,
    riderOffsetFromLapStartM: 2162,
    isFresh: true,
    ...overrides,
  };
}

function makeSample(overrides = {}) {
  return {
    riderId: 5147311,
    riderName: 'A. Rider',
    weightKg: 75,
    powerW: 450,
    speedKmh: 54, // 15 m/s
    heartrate: 168,
    cadence: 95,
    wallClockMs: 1_700_000_000_000,
    monotonicMs: 10_000,
    ...overrides,
  };
}

test('1 & 3 & 4 & 5. Normal sprint start/finish with boundary interpolation, elapsed accuracy, and power stats', () => {
  const engine = new SegmentTimingEngine();

  // Approaching: 15m before start at t=10_000ms (15 m/s)
  let res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2197,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 15,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 1,
      },
    }),
    makeSample({ wallClockMs: 1_700_000_000_000, monotonicMs: 10_000, powerW: 300 })
  );
  assert.equal(res.activeEfforts.length, 0);
  assert.equal(res.newlyFinished.length, 0);

  // Entered at t=12_000ms: 15m before + 15m inside => boundary crossed at alpha = 0.5 => t=11_000ms
  res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2227,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 385,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ wallClockMs: 1_700_000_002_000, monotonicMs: 12_000, powerW: 500, speedKmh: 54 })
  );
  assert.equal(res.activeEfforts.length, 1);
  assert.equal(res.activeEfforts[0].state, 'IN_SEGMENT');
  assert.equal(res.activeEfforts[0].startPrecision, 'interpolated');
  assert.equal(res.activeEfforts[0].elapsedMs, 1000);
  assert.equal(res.activeEfforts[0].startedAtIso, new Date(1_700_000_001_000).toISOString());

  // Mid-sprint samples (every 4s so dt <= 8s maxDropoutMs)
  for (let t = 16_000; t <= 20_000; t += 4_000) {
    engine.processEvaluation(
      makeEval({
        riderOffsetFromLapStartM: 2227 + ((t - 12_000) / 1000) * 15,
        nextSprint: {
          name: 'The Peristyle Sprint',
          type: 'sprint',
          lengthM: 400,
          distanceToStartM: 0,
          distanceRemainingM: 385 - ((t - 12_000) / 1000) * 15,
          inSegment: true,
          countdownSec: 15,
        },
      }),
      makeSample({ wallClockMs: 1_700_000_002_000 + (t - 12_000), monotonicMs: t, powerW: 600, speedKmh: 54 })
    );
  }

  res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2412,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 200,
        inSegment: true,
        countdownSec: 13,
      },
    }),
    makeSample({ wallClockMs: 1_700_000_014_000, monotonicMs: 24_000, powerW: 700, speedKmh: 57.6 })
  );
  assert.equal(res.activeEfforts[0].avgPowerW, 600);
  assert.equal(res.activeEfforts[0].maxPowerW, 700);
  assert.equal(res.activeEfforts[0].maxSpeedKmh, 57.6);

  // Advance to 32s before near-finish sample at 36s
  for (let t = 28_000; t <= 32_000; t += 4_000) {
    engine.processEvaluation(
      makeEval({
        riderOffsetFromLapStartM: 2412 + ((t - 24_000) / 1000) * 15,
        nextSprint: {
          name: 'The Peristyle Sprint',
          type: 'sprint',
          lengthM: 400,
          distanceToStartM: 0,
          distanceRemainingM: 200 - ((t - 24_000) / 1000) * 15,
          inSegment: true,
          countdownSec: 5,
        },
      }),
      makeSample({ wallClockMs: 1_700_000_014_000 + (t - 24_000), monotonicMs: t, powerW: 600, speedKmh: 54 })
    );
  }

  // Near finish: 15m remaining at t=36_000ms
  res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2597,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 15,
        inSegment: true,
        countdownSec: 1,
      },
    }),
    makeSample({ wallClockMs: 1_700_000_026_000, monotonicMs: 36_000, powerW: 600, speedKmh: 54 })
  );

  // Exited at t=38_000ms: travelled 30m (2597 -> 2627), prevRem=15m => alpha=0.5 => finish at t=37_000ms
  // Elapsed = 37_000 - 11_000 = 26_000ms
  res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2627,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 5000,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 333,
      },
    }),
    makeSample({ wallClockMs: 1_700_000_028_000, monotonicMs: 38_000, powerW: 150, speedKmh: 54 })
  );

  assert.equal(res.activeEfforts.length, 0);
  assert.equal(res.newlyFinished.length, 1);
  const done = res.newlyFinished[0];
  assert.equal(done.status, 'COMPLETED');
  assert.equal(done.type, 'sprint');
  assert.equal(done.startPrecision, 'interpolated');
  assert.equal(done.finishPrecision, 'interpolated');
  assert.equal(done.elapsedMs, 26_000);
  assert.equal(done.avgPowerW, 600); // average of in-segment samples; post-exit 150W excluded
  assert.equal(done.maxPowerW, 700);
  assert.equal(done.avgWkg, 8);
  assert.equal(done.sampleCount, 7);
});

test('2. Normal KOM start and finish', () => {
  const engine = new SegmentTimingEngine();

  engine.processEvaluation(
    makeEval({
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'the-hill-kom',
      riderOffsetFromLapStartM: 4110,
      nextClimb: {
        name: 'The Hill KOM',
        type: 'climb',
        lengthM: 522,
        distanceToStartM: 17,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 2,
      },
    }),
    makeSample({ monotonicMs: 1_000, wallClockMs: 1_700_000_000_000, speedKmh: 36 })
  );

  engine.processEvaluation(
    makeEval({
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'the-hill-kom',
      riderOffsetFromLapStartM: 4140,
      nextClimb: {
        name: 'The Hill KOM',
        type: 'climb',
        lengthM: 522,
        distanceToStartM: 0,
        distanceRemainingM: 509,
        inSegment: true,
        countdownSec: 51,
      },
    }),
    makeSample({ monotonicMs: 4_000, wallClockMs: 1_700_000_003_000, powerW: 380, speedKmh: 28 })
  );

  for (let t = 9_000; t < 64_000; t += 5_000) {
    const frac = (t - 4_000) / 60_000;
    engine.processEvaluation(
      makeEval({
        sprintSlug: null,
        nextSprint: null,
        climbSlug: 'the-hill-kom',
        riderOffsetFromLapStartM: 4140 + frac * 500,
        nextClimb: {
          name: 'The Hill KOM',
          type: 'climb',
          lengthM: 522,
          distanceToStartM: 0,
          distanceRemainingM: 509 - frac * 500,
          inSegment: true,
          countdownSec: 25,
        },
      }),
      makeSample({ monotonicMs: t, wallClockMs: 1_700_000_003_000 + (t - 4_000), powerW: 400, speedKmh: 28 })
    );
  }

  engine.processEvaluation(
    makeEval({
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'the-hill-kom',
      riderOffsetFromLapStartM: 4640,
      nextClimb: {
        name: 'The Hill KOM',
        type: 'climb',
        lengthM: 522,
        distanceToStartM: 0,
        distanceRemainingM: 9,
        inSegment: true,
        countdownSec: 1,
      },
    }),
    makeSample({ monotonicMs: 64_000, wallClockMs: 1_700_000_063_000, powerW: 420, speedKmh: 28 })
  );

  const res = engine.processEvaluation(
    makeEval({
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'the-hill-kom',
      riderOffsetFromLapStartM: 4660,
      nextClimb: {
        name: 'The Hill KOM',
        type: 'climb',
        lengthM: 522,
        distanceToStartM: 4500,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 450,
      },
    }),
    makeSample({ monotonicMs: 66_000, wallClockMs: 1_700_000_065_000, powerW: 250, speedKmh: 36 })
  );

  assert.equal(res.newlyFinished.length, 1);
  assert.equal(res.newlyFinished[0].status, 'COMPLETED');
  assert.equal(res.newlyFinished[0].type, 'climb');
  assert.equal(res.newlyFinished[0].name, 'The Hill KOM');
  assert.equal(res.newlyFinished[0].avgPowerW, 400);
});

test('6. Missing heart rate and cadence do not invalidate an effort', () => {
  const engine = new SegmentTimingEngine();

  engine.processEvaluation(
    makeEval({ riderOffsetFromLapStartM: 2200 }),
    makeSample({ monotonicMs: 1_000, heartrate: null, cadence: null })
  );
  engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 3_000, heartrate: null, cadence: 0, powerW: 410 })
  );
  for (let t = 8_000; t < 28_000; t += 5_000) {
    const frac = (t - 3_000) / 25_000;
    engine.processEvaluation(
      makeEval({
        riderOffsetFromLapStartM: 2220 + frac * 380,
        nextSprint: {
          name: 'The Peristyle Sprint',
          type: 'sprint',
          lengthM: 400,
          distanceToStartM: 0,
          distanceRemainingM: 390 - frac * 380,
          inSegment: true,
          countdownSec: 12,
        },
      }),
      makeSample({ monotonicMs: t, heartrate: null, cadence: null, powerW: 420 })
    );
  }

  engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2600,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 10,
        inSegment: true,
        countdownSec: 1,
      },
    }),
    makeSample({ monotonicMs: 28_000, heartrate: 0, cadence: null, powerW: 430 })
  );
  const res = engine.processEvaluation(
    makeEval({ riderOffsetFromLapStartM: 2620 }),
    makeSample({ monotonicMs: 30_000, heartrate: null, cadence: null })
  );

  assert.equal(res.newlyFinished.length, 1);
  assert.equal(res.newlyFinished[0].status, 'COMPLETED');
  assert.equal(res.newlyFinished[0].avgHr, null);
  assert.equal(res.newlyFinished[0].maxHr, null);
  assert.equal(res.newlyFinished[0].avgCadence, null);
  assert.equal(res.newlyFinished[0].avgPowerW, 420);
});

test('7 & 8. Duplicate packet protection and stale evaluation rejection', () => {
  const engine = new SegmentTimingEngine();

  // Stale evaluation cannot start an effort
  const staleRes = engine.processEvaluation(
    makeEval({
      isFresh: false,
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 1_000 })
  );
  assert.equal(staleRes.activeEfforts.length, 0);

  // Fresh start at t=2_000ms
  engine.processEvaluation(
    makeEval({
      isFresh: true,
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 2_000, powerW: 500 })
  );

  // Duplicate monotonicMs=2_000 is ignored (does not increment sampleCount)
  const dup = engine.processEvaluation(
    makeEval({
      isFresh: true,
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 2_000, powerW: 999 })
  );
  assert.equal(dup.activeEfforts[0].sampleCount, 1);
  assert.equal(dup.activeEfforts[0].avgPowerW, 500);

  // Stale exit frame cannot finish the effort
  const staleExit = engine.processEvaluation(
    makeEval({ isFresh: false, riderOffsetFromLapStartM: 2620 }),
    makeSample({ monotonicMs: 30_000 })
  );
  assert.equal(staleExit.activeEfforts.length, 1);
  assert.equal(staleExit.newlyFinished.length, 0);
});

test('9. Excessive telemetry dropout (> maxRecoveryDropoutMs) aborts active effort', () => {
  const engine = new SegmentTimingEngine();

  engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 1_000 })
  );

  const res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2350,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 260,
        inSegment: true,
        countdownSec: 17,
      },
    }),
    makeSample({ monotonicMs: 122_000 }) // 121s gap > 120s maxRecoveryDropoutMs
  );

  assert.equal(res.newlyFinished.length, 1);
  assert.equal(res.newlyFinished[0].status, 'ABORTED');
  assert.equal(res.newlyFinished[0].abortReason, 'TELEMETRY_DROPOUT');
  assert.equal(res.activeEfforts.length, 0);
});

test('10 & 11. Rider switching and route/world switching abort active effort', () => {
  const engine = new SegmentTimingEngine();

  engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 1_000 })
  );

  // Switch rider
  let res = engine.processEvaluation(
    makeEval({ riderId: 9999999 }),
    makeSample({ riderId: 9999999, monotonicMs: 2_000 })
  );
  assert.equal(res.newlyFinished[0].status, 'ABORTED');
  assert.equal(res.newlyFinished[0].abortReason, 'RIDER_CHANGED');

  // Start new effort and switch world
  engine.processEvaluation(
    makeEval({
      riderId: 9999999,
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ riderId: 9999999, monotonicMs: 3_000 })
  );

  res = engine.processEvaluation(
    makeEval({ riderId: 9999999, worldId: 1, routeId: 1064303857, routeName: "Watopia's Waistband" }),
    makeSample({ riderId: 9999999, monotonicMs: 4_000 })
  );
  assert.equal(res.newlyFinished[0].status, 'ABORTED');
  assert.equal(res.newlyFinished[0].abortReason, 'ROUTE_OR_WORLD_CHANGED');
});

test('12. Lap transitions: cross-lap +1 allowed, invalid lap jump aborted', () => {
  const engine = new SegmentTimingEngine();

  // Enter near end of Lap 1
  engine.processEvaluation(
    makeEval({
      lapNumber: 1,
      riderOffsetFromLapStartM: 5200,
      nextSprint: {
        name: 'Lap Banner Sprint',
        type: 'sprint',
        lengthM: 200,
        distanceToStartM: 0,
        distanceRemainingM: 190,
        inSegment: true,
        countdownSec: 12,
      },
    }),
    makeSample({ monotonicMs: 1_000 })
  );

  // Cross into Lap 2 cleanly while still in segment (step 5s ticks so no dropout)
  for (let t = 6_000; t < 12_000; t += 5_000) {
    engine.processEvaluation(
      makeEval({
        lapNumber: 1,
        riderOffsetFromLapStartM: 5250,
        nextSprint: {
          name: 'Lap Banner Sprint',
          type: 'sprint',
          lengthM: 200,
          distanceToStartM: 0,
          distanceRemainingM: 110,
          inSegment: true,
          countdownSec: 7,
        },
      }),
      makeSample({ monotonicMs: t })
    );
  }
  let res = engine.processEvaluation(
    makeEval({
      lapNumber: 2,
      riderOffsetFromLapStartM: 100,
      nextSprint: {
        name: 'Lap Banner Sprint',
        type: 'sprint',
        lengthM: 200,
        distanceToStartM: 0,
        distanceRemainingM: 20,
        inSegment: true,
        countdownSec: 1,
      },
    }),
    makeSample({ monotonicMs: 12_000 })
  );
  assert.equal(res.activeEfforts.length, 1);

  // Invalid lap jump (2 -> 5) aborts
  res = engine.processEvaluation(
    makeEval({
      lapNumber: 5,
      riderOffsetFromLapStartM: 150,
    }),
    makeSample({ monotonicMs: 13_000 })
  );
  assert.equal(res.newlyFinished[0].status, 'ABORTED');
  assert.equal(res.newlyFinished[0].abortReason, 'LAP_CHANGED');
});

test('13 & 14. Reverse direction and teleport detection abort active effort', () => {
  const engine = new SegmentTimingEngine();

  engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 1_000 })
  );

  // Reverse direction (remaining jumps up by +40m)
  let res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2180,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 430,
        inSegment: true,
        countdownSec: 28,
      },
    }),
    makeSample({ monotonicMs: 2_000 })
  );
  assert.equal(res.newlyFinished[0].status, 'ABORTED');
  assert.equal(res.newlyFinished[0].abortReason, 'REVERSED_DIRECTION');

  // Start again and teleport +400m in 1s
  engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 3_000 })
  );
  res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2620,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 10,
        inSegment: true,
        countdownSec: 1,
      },
    }),
    makeSample({ monotonicMs: 4_000 })
  );
  assert.equal(res.newlyFinished[0].status, 'ABORTED');
  assert.equal(res.newlyFinished[0].abortReason, 'TELEMETRY_JUMP');
});

test('15. Overlapping segments are tracked independently', () => {
  const engine = new SegmentTimingEngine();

  // Approaching both Ventoux Half KOM and Ventoux KOM
  engine.processEvaluation(
    makeEval({
      worldId: 10,
      routeId: 123,
      routeName: 'Ven-Top',
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'ventoux-kom',
      riderOffsetFromLapStartM: 4990,
      nextClimb: {
        name: 'Ventoux KOM',
        type: 'climb',
        lengthM: 19000,
        distanceToStartM: 10,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 2,
      },
      overlappingSegments: [
        {
          slug: 'ventoux-half-kom',
          countdown: {
            name: 'Ventoux Half KOM',
            type: 'climb',
            lengthM: 9500,
            distanceToStartM: 10,
            distanceRemainingM: null,
            inSegment: false,
            countdownSec: 2,
          },
        },
      ],
    }),
    makeSample({ monotonicMs: 1_000, speedKmh: 18 })
  );

  // Enter both climbs simultaneously
  let res = engine.processEvaluation(
    makeEval({
      worldId: 10,
      routeId: 123,
      routeName: 'Ven-Top',
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'ventoux-kom',
      riderOffsetFromLapStartM: 5010,
      nextClimb: {
        name: 'Ventoux KOM',
        type: 'climb',
        lengthM: 19000,
        distanceToStartM: 0,
        distanceRemainingM: 18990,
        inSegment: true,
        countdownSec: 3800,
      },
      overlappingSegments: [
        {
          slug: 'ventoux-half-kom',
          countdown: {
            name: 'Ventoux Half KOM',
            type: 'climb',
            lengthM: 9500,
            distanceToStartM: 0,
            distanceRemainingM: 9490,
            inSegment: true,
            countdownSec: 1900,
          },
        },
      ],
    }),
    makeSample({ monotonicMs: 5_000, powerW: 300, speedKmh: 18 })
  );
  assert.equal(res.activeEfforts.length, 2);

  // Reach near end of Half KOM while still mid-way up full Ventoux KOM (maxDropoutMs overridden for long climb test)
  const longEngine = new SegmentTimingEngine({ maxDropoutMs: 2_000_000, maxJumpM: 20_000 });
  longEngine.processEvaluation(
    makeEval({
      worldId: 10,
      routeId: 123,
      routeName: 'Ven-Top',
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'ventoux-kom',
      riderOffsetFromLapStartM: 4990,
      nextClimb: { name: 'Ventoux KOM', type: 'climb', lengthM: 19000, distanceToStartM: 10, distanceRemainingM: null, inSegment: false, countdownSec: 2 },
      overlappingSegments: [{ slug: 'ventoux-half-kom', countdown: { name: 'Ventoux Half KOM', type: 'climb', lengthM: 9500, distanceToStartM: 10, distanceRemainingM: null, inSegment: false, countdownSec: 2 } }],
    }),
    makeSample({ monotonicMs: 1_000, speedKmh: 18 })
  );
  res = longEngine.processEvaluation(
    makeEval({
      worldId: 10,
      routeId: 123,
      routeName: 'Ven-Top',
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'ventoux-kom',
      riderOffsetFromLapStartM: 5010,
      nextClimb: { name: 'Ventoux KOM', type: 'climb', lengthM: 19000, distanceToStartM: 0, distanceRemainingM: 18990, inSegment: true, countdownSec: 3800 },
      overlappingSegments: [{ slug: 'ventoux-half-kom', countdown: { name: 'Ventoux Half KOM', type: 'climb', lengthM: 9500, distanceToStartM: 0, distanceRemainingM: 9490, inSegment: true, countdownSec: 1900 } }],
    }),
    makeSample({ monotonicMs: 5_000, powerW: 300, speedKmh: 18 })
  );
  assert.equal(res.activeEfforts.length, 2);

  longEngine.processEvaluation(
    makeEval({
      worldId: 10,
      routeId: 123,
      routeName: 'Ven-Top',
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'ventoux-kom',
      riderOffsetFromLapStartM: 14490,
      nextClimb: {
        name: 'Ventoux KOM',
        type: 'climb',
        lengthM: 19000,
        distanceToStartM: 0,
        distanceRemainingM: 9510,
        inSegment: true,
        countdownSec: 1900,
      },
      overlappingSegments: [
        {
          slug: 'ventoux-half-kom',
          countdown: {
            name: 'Ventoux Half KOM',
            type: 'climb',
            lengthM: 9500,
            distanceToStartM: 0,
            distanceRemainingM: 10,
            inSegment: true,
            countdownSec: 2,
          },
        },
      ],
    }),
    makeSample({ monotonicMs: 1_900_000, powerW: 320, speedKmh: 18 })
  );

  // Complete Half KOM while Ventoux KOM stays active
  res = longEngine.processEvaluation(
    makeEval({
      worldId: 10,
      routeId: 123,
      routeName: 'Ven-Top',
      sprintSlug: null,
      nextSprint: null,
      climbSlug: 'ventoux-kom',
      riderOffsetFromLapStartM: 14510,
      nextClimb: {
        name: 'Ventoux KOM',
        type: 'climb',
        lengthM: 19000,
        distanceToStartM: 0,
        distanceRemainingM: 9490,
        inSegment: true,
        countdownSec: 1898,
      },
    }),
    makeSample({ monotonicMs: 1_904_000, powerW: 310, speedKmh: 18 })
  );
  assert.equal(res.newlyFinished.length, 1);
  assert.equal(res.newlyFinished[0].name, 'Ventoux Half KOM');
  assert.equal(res.newlyFinished[0].status, 'COMPLETED');
  assert.equal(res.activeEfforts.length, 1);
  assert.equal(res.activeEfforts[0].name, 'Ventoux KOM');
});

test('16. Incomplete effort rejection (joining mid-segment or leaving early)', () => {
  const engine = new SegmentTimingEngine();

  // Case A: Join halfway through a 400m sprint (200m remaining, no approaching sample)
  engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2412,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 200,
        inSegment: true,
        countdownSec: 13,
      },
    }),
    makeSample({ monotonicMs: 1_000 })
  );
  for (let t = 6_000; t <= 11_000; t += 5_000) {
    engine.processEvaluation(
      makeEval({
        riderOffsetFromLapStartM: 2500,
        nextSprint: { name: 'The Peristyle Sprint', type: 'sprint', lengthM: 400, distanceToStartM: 0, distanceRemainingM: 100, inSegment: true, countdownSec: 7 },
      }),
      makeSample({ monotonicMs: t })
    );
  }
  let res = engine.processEvaluation(
    makeEval({ riderOffsetFromLapStartM: 2620 }),
    makeSample({ monotonicMs: 15_000 })
  );
  assert.equal(res.newlyFinished[0].status, 'ABORTED');
  assert.equal(res.newlyFinished[0].abortReason, 'INCOMPLETE_COVERAGE');

  // Case B: Enter normally at start, then leave early with 200m still remaining
  engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2220,
      nextSprint: {
        name: 'The Peristyle Sprint',
        type: 'sprint',
        lengthM: 400,
        distanceToStartM: 0,
        distanceRemainingM: 390,
        inSegment: true,
        countdownSec: 26,
      },
    }),
    makeSample({ monotonicMs: 20_000 })
  );
  res = engine.processEvaluation(
    makeEval({
      riderOffsetFromLapStartM: 2412,
      nextSprint: {
        name: 'Other Sprint',
        type: 'sprint',
        lengthM: 200,
        distanceToStartM: 500,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 33,
      },
    }),
    makeSample({ monotonicMs: 25_000 })
  );
  assert.equal(res.newlyFinished[0].status, 'ABORTED');
  assert.equal(res.newlyFinished[0].abortReason, 'LEFT_SEGMENT_EARLY');
});

test('17. Multiple consecutive efforts across laps and ChaseEngine integration', () => {
  const engine = new SegmentTimingEngine();

  // Lap 1 sprint
  engine.processEvaluation(makeEval({ lapNumber: 1, riderOffsetFromLapStartM: 2200 }), makeSample({ monotonicMs: 1_000 }));
  engine.processEvaluation(
    makeEval({
      lapNumber: 1,
      riderOffsetFromLapStartM: 2220,
      nextSprint: { name: 'The Peristyle Sprint', type: 'sprint', lengthM: 400, distanceToStartM: 0, distanceRemainingM: 390, inSegment: true, countdownSec: 26 },
    }),
    makeSample({ monotonicMs: 3_000, powerW: 500 })
  );
  for (let t = 8_000; t < 28_000; t += 5_000) {
    const frac = (t - 3_000) / 25_000;
    engine.processEvaluation(
      makeEval({
        lapNumber: 1,
        riderOffsetFromLapStartM: 2220 + frac * 380,
        nextSprint: { name: 'The Peristyle Sprint', type: 'sprint', lengthM: 400, distanceToStartM: 0, distanceRemainingM: 390 - frac * 380, inSegment: true, countdownSec: 12 },
      }),
      makeSample({ monotonicMs: t, powerW: 510 })
    );
  }
  engine.processEvaluation(
    makeEval({
      lapNumber: 1,
      riderOffsetFromLapStartM: 2600,
      nextSprint: { name: 'The Peristyle Sprint', type: 'sprint', lengthM: 400, distanceToStartM: 0, distanceRemainingM: 10, inSegment: true, countdownSec: 1 },
    }),
    makeSample({ monotonicMs: 28_000, powerW: 520 })
  );
  engine.processEvaluation(makeEval({ lapNumber: 1, riderOffsetFromLapStartM: 2620 }), makeSample({ monotonicMs: 30_000 }));

  // Lap 2 sprint
  engine.processEvaluation(makeEval({ lapNumber: 2, riderOffsetFromLapStartM: 2200 }), makeSample({ monotonicMs: 100_000 }));
  engine.processEvaluation(
    makeEval({
      lapNumber: 2,
      riderOffsetFromLapStartM: 2220,
      nextSprint: { name: 'The Peristyle Sprint', type: 'sprint', lengthM: 400, distanceToStartM: 0, distanceRemainingM: 390, inSegment: true, countdownSec: 26 },
    }),
    makeSample({ monotonicMs: 102_000, powerW: 600 })
  );
  for (let t = 107_000; t < 126_000; t += 5_000) {
    const frac = (t - 102_000) / 24_000;
    engine.processEvaluation(
      makeEval({
        lapNumber: 2,
        riderOffsetFromLapStartM: 2220 + frac * 380,
        nextSprint: { name: 'The Peristyle Sprint', type: 'sprint', lengthM: 400, distanceToStartM: 0, distanceRemainingM: 390 - frac * 380, inSegment: true, countdownSec: 12 },
      }),
      makeSample({ monotonicMs: t, powerW: 610 })
    );
  }
  engine.processEvaluation(
    makeEval({
      lapNumber: 2,
      riderOffsetFromLapStartM: 2600,
      nextSprint: { name: 'The Peristyle Sprint', type: 'sprint', lengthM: 400, distanceToStartM: 0, distanceRemainingM: 10, inSegment: true, countdownSec: 1 },
    }),
    makeSample({ monotonicMs: 126_000, powerW: 620 })
  );
  engine.processEvaluation(makeEval({ lapNumber: 2, riderOffsetFromLapStartM: 2620 }), makeSample({ monotonicMs: 128_000 }));

  const completed = engine.getCompletedResults();
  assert.equal(completed.length, 2);
  assert.equal(completed[0].lapNumber, 1);
  assert.equal(completed[1].lapNumber, 2);
  assert.equal(completed[0].avgPowerW, 510);
  assert.equal(completed[1].avgPowerW, 610);

  // ChaseEngine integration smoke check
  const chase = new ChaseEngine();
  chase.setRouteMeta({ routeName: 'Prospect Park Loop', routeId: 22757204, worldId: 4 });
  chase.setRoadSegmentEvaluation(
    makeEval({
      riderId: chase.getTelemetry().watching.id,
      riderOffsetFromLapStartM: 2220,
      nextSprint: { name: 'The Peristyle Sprint', type: 'sprint', lengthM: 400, distanceToStartM: 0, distanceRemainingM: 390, inSegment: true, countdownSec: 26 },
    }),
    Date.now()
  );
  const tel = chase.getTelemetry();
  assert.equal(tel.route.activeEfforts?.length, 1);
  assert.equal(tel.route.activeEfforts?.[0].name, 'The Peristyle Sprint');
});

test('18. Phase 6N.6: temporary position stall resuming inside segment recovers and completes', () => {
  const engine = new SegmentTimingEngine();

  // Approaching Fuego Flats (496m)
  engine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 16398,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 6, distanceRemainingM: null, inSegment: false, countdownSec: 1 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 1_000, speedKmh: 30, powerW: 250 })
  );

  // Entered segment
  engine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 16446,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 0, distanceRemainingM: 454, inSegment: true, countdownSec: 50 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 5_000, speedKmh: 32, powerW: 320 })
  );

  // 35s position stall, then fresh position resumes inside segment (54m remaining)
  const midRes = engine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 16846,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 0, distanceRemainingM: 54, inSegment: true, countdownSec: 5 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 40_000, speedKmh: 36, powerW: 360 })
  );
  assert.equal(midRes.activeEfforts.length, 1);
  assert.equal(midRes.newlyFinished.length, 0);

  // Duplicate/out-of-order sample ignored
  const dupRes = engine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 16800,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 0, distanceRemainingM: 100, inSegment: true, countdownSec: 10 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 39_000, speedKmh: 36, powerW: 360 })
  );
  assert.equal(dupRes.newlyFinished.length, 0);

  // Exit after finish
  const doneRes = engine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 16920,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 16200, distanceRemainingM: null, inSegment: false, countdownSec: 1500 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 47_000, speedKmh: 36, powerW: 340 })
  );
  assert.equal(doneRes.newlyFinished.length, 1);
  assert.equal(doneRes.newlyFinished[0].status, 'COMPLETED');
  assert.equal(doneRes.newlyFinished[0].finishPrecision, 'interpolated');
});

test('19. Phase 6N.6: temporary position stall resuming beyond finish completes when plausible, aborts when implausible/unverified', () => {
  // Part A: Plausible recovery beyond finish (55.7s gap, 454m remaining + 174m past = 628m -> ~40.5 km/h)
  const engine = new SegmentTimingEngine();
  engine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 16398,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 6, distanceRemainingM: null, inSegment: false, countdownSec: 1 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 1_000, speedKmh: 28, powerW: 200 })
  );
  engine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 16446,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 0, distanceRemainingM: 454, inSegment: true, countdownSec: 45 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 5_000, speedKmh: 32, powerW: 300 })
  );
  const recovered = engine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 17074, // +628m (454m to finish + 174m past)
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 16230, distanceRemainingM: null, inSegment: false, countdownSec: 1500 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 60_770, speedKmh: 34, powerW: 250 })
  );
  assert.equal(recovered.newlyFinished.length, 1);
  assert.equal(recovered.newlyFinished[0].status, 'COMPLETED');
  assert.equal(recovered.newlyFinished[0].finishPrecision, 'interpolated');
  assert.ok(recovered.newlyFinished[0].elapsedMs > 40_000 && recovered.newlyFinished[0].elapsedMs < 50_000);

  // Part B: Implausible teleport jump (3000m > maxRecoveryJumpM) must NOT record completion/PB
  const teleportEngine = new SegmentTimingEngine();
  teleportEngine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 16446,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 0, distanceRemainingM: 454, inSegment: true, countdownSec: 45 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 5_000, speedKmh: 32 })
  );
  const teleportRes = teleportEngine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      riderOffsetFromLapStartM: 19446, // +3000m jump
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 13000, distanceRemainingM: null, inSegment: false, countdownSec: 1200 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 60_000, speedKmh: 32 })
  );
  assert.equal(teleportRes.newlyFinished.length, 1);
  assert.equal(teleportRes.newlyFinished[0].status, 'ABORTED');
  assert.equal(teleportRes.newlyFinished[0].abortReason, 'TELEMETRY_JUMP');
  assert.equal(teleportEngine.getCompletedResults().length, 0);

  // Part C: Unverified timing gap (lap wrapped without reliable post-gap offset distance) must NOT invent PB
  const unverifiedEngine = new SegmentTimingEngine();
  unverifiedEngine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      lapNumber: 1,
      riderOffsetFromLapStartM: 16446,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 0, distanceRemainingM: 454, inSegment: true, countdownSec: 45 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 5_000, speedKmh: 32 })
  );
  const unverifiedRes = unverifiedEngine.processEvaluation(
    makeEval({
      routeId: 3366225080,
      routeName: 'Tick Tock',
      worldId: 1,
      riderId: 1518280,
      lapNumber: 2,
      riderOffsetFromLapStartM: 174,
      nextSprint: { name: 'Fuego Flats', type: 'sprint', lengthM: 496, distanceToStartM: 16230, distanceRemainingM: null, inSegment: false, countdownSec: 1500 },
    }),
    makeSample({ riderId: 1518280, monotonicMs: 60_000, speedKmh: 32 })
  );
  assert.equal(unverifiedRes.newlyFinished.length, 1);
  assert.equal(unverifiedRes.newlyFinished[0].status, 'ABORTED');
  assert.equal(unverifiedRes.newlyFinished[0].abortReason, 'UNVERIFIED_TIMING_GAP');
  assert.equal(unverifiedEngine.getCompletedResults().length, 0);
});

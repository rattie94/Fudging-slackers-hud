import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActiveGhostDisplay,
  buildActiveGhostViewModel,
  buildCompletedSegmentViewModel,
  formatGhostDeltaMs,
  formatGhostDurationMs,
  isPersonalTelemetryAllowed,
  selectActiveGhostEffort,
  shouldTriggerPbCelebration,
} from '../src/utils/ghostDisplay.ts';
import type { ActiveSegmentEffort, CompletedSegmentResult } from '../src/types.ts';

function makeEffort(overrides: Partial<ActiveSegmentEffort> = {}): ActiveSegmentEffort {
  return {
    attemptId: 'att-1',
    riderId: 101,
    riderName: 'Test Rider',
    worldId: 4,
    routeId: 22757204,
    lapNumber: 1,
    name: 'Peristyle Sprint',
    slug: 'peristyle-sprint',
    type: 'sprint',
    direction: 'fwd',
    canonicalKey: '4:sprint:peristyle-sprint:fwd',
    state: 'IN_SEGMENT',
    startedAtMs: 1_700_000_000_000,
    elapsedMs: 14_250,
    segmentLengthM: 400,
    distanceCoveredM: 200,
    distanceRemainingM: 200,
    progressRatio: 0.5,
    avgPowerW: 320,
    maxPowerW: 450,
    avgSpeedKmh: 42,
    avgHeartrate: 165,
    avgCadence: 95,
    sampleCount: 10,
    ghost: {
      pbElapsedMs: 28_000,
      pbElapsedAtProgressMs: 15_000,
      deltaMs: -750,
      estimatedFinishMs: 26_600,
      progressPct: 0.5,
      status: 'AHEAD',
      precision: 'curve',
    },
    ...overrides,
  };
}

function makeCompleted(overrides: Partial<CompletedSegmentResult> = {}): CompletedSegmentResult {
  return {
    attemptId: 'att-done-1',
    riderId: 101,
    riderName: 'Test Rider',
    worldId: 4,
    routeId: 22757204,
    lapNumber: 1,
    name: 'Peristyle Sprint',
    slug: 'peristyle-sprint',
    type: 'sprint',
    direction: 'fwd',
    canonicalKey: '4:sprint:peristyle-sprint:fwd',
    status: 'COMPLETED',
    abortReason: null,
    startedAtMs: 1_700_000_000_000,
    finishedAtMs: 1_700_000_026_450,
    elapsedMs: 26_450,
    segmentLengthM: 400,
    avgPowerW: 340,
    maxPowerW: 510,
    avgWkg: 4.8,
    avgSpeedKmh: 44,
    avgHeartrate: 170,
    avgCadence: 98,
    isPb: true,
    prevPbMs: 28_000,
    deltaVsPrevPbMs: -1_550,
    ...overrides,
  };
}

test('formatGhostDurationMs and formatGhostDeltaMs format sub-minute and minute+ durations accurately', () => {
  assert.equal(formatGhostDurationMs(14_250), '14.3s');
  assert.equal(formatGhostDurationMs(75_400), '1:15.4');
  assert.equal(formatGhostDeltaMs(-750), '-0.7s');
  assert.equal(formatGhostDeltaMs(1_250), '+1.3s');
  assert.equal(formatGhostDeltaMs(80), '+0.1s');
});

test('buildActiveGhostViewModel renders ahead, behind, on_pace, curve, and linear_fallback states', () => {
  const aheadVm = buildActiveGhostViewModel(makeEffort());
  assert.ok(aheadVm);
  assert.equal(aheadVm.status, 'AHEAD');
  assert.equal(aheadVm.statusLabel, 'AHEAD');
  assert.equal(aheadVm.deltaLabel, '-0.7s');
  assert.equal(aheadVm.precision, 'curve');
  assert.equal(aheadVm.isLinearFallback, false);
  assert.equal(aheadVm.elapsedLabel, '14.3s');
  assert.equal(aheadVm.pbAtProgressLabel, '15.0s');
  assert.equal(aheadVm.estFinishLabel, '26.6s');
  assert.equal(aheadVm.progressPctLabel, '50%');

  const behindVm = buildActiveGhostViewModel(
    makeEffort({
      ghost: {
        pbElapsedMs: 28_000,
        pbElapsedAtProgressMs: 13_000,
        deltaMs: 1_250,
        estimatedFinishMs: 30_690,
        progressPct: 0.5,
        status: 'BEHIND',
        precision: 'linear_fallback',
      },
    })
  );
  assert.ok(behindVm);
  assert.equal(behindVm.status, 'BEHIND');
  assert.equal(behindVm.statusLabel, 'BEHIND');
  assert.equal(behindVm.deltaLabel, '+1.3s');
  assert.equal(behindVm.precision, 'linear_fallback');
  assert.equal(behindVm.isLinearFallback, true);

  const onPaceVm = buildActiveGhostViewModel(
    makeEffort({
      ghost: {
        pbElapsedMs: 28_000,
        pbElapsedAtProgressMs: 14_200,
        deltaMs: 50,
        estimatedFinishMs: 28_100,
        progressPct: 0.5,
        status: 'ON_PACE',
        precision: 'curve',
      },
    })
  );
  assert.ok(onPaceVm);
  assert.equal(onPaceVm.status, 'ON_PACE');
  assert.equal(onPaceVm.statusLabel, 'ON PACE');
});

test('buildActiveGhostViewModel returns null when ghost is null (no PB)', () => {
  const noPb = makeEffort({ ghost: null });
  assert.equal(buildActiveGhostViewModel(noPb), null);
  assert.equal(buildActiveGhostViewModel(null), null);
});

test('buildActiveGhostDisplay distinguishes ready, loading, and no_pb states', () => {
  const ready = buildActiveGhostDisplay(makeEffort({ ghostStatus: 'ready' }));
  assert.equal(ready?.kind, 'ready');

  const loading = buildActiveGhostDisplay(makeEffort({ ghost: null, ghostStatus: 'loading' }));
  assert.deepEqual(loading, { kind: 'loading', segmentName: 'Peristyle Sprint' });

  const noPb = buildActiveGhostDisplay(makeEffort({ ghost: null, ghostStatus: 'no_pb' }));
  assert.deepEqual(noPb, { kind: 'no_pb', segmentName: 'Peristyle Sprint' });
});

test('selectActiveGhostEffort filters strictly by watched rider ID and prevents stale cross-rider display', () => {
  const riderAEffort = makeEffort({ riderId: 101, name: 'Peristyle Sprint' });
  const riderBEffort = makeEffort({
    attemptId: 'att-b',
    riderId: 202,
    name: 'Hill KOM',
    ghost: {
      pbElapsedMs: 90_000,
      pbElapsedAtProgressMs: 45_000,
      deltaMs: -2_000,
      estimatedFinishMs: 86_000,
      progressPct: 0.5,
      status: 'AHEAD',
      precision: 'curve',
    },
  });

  const pickedA = selectActiveGhostEffort([riderAEffort], 101, 'Peristyle Sprint');
  assert.equal(pickedA?.riderId, 101);

  const staleCheck = selectActiveGhostEffort([riderAEffort], 202, 'Peristyle Sprint');
  assert.equal(staleCheck, null);

  const pickedB = selectActiveGhostEffort([riderAEffort, riderBEffort], 202, 'Hill KOM');
  assert.equal(pickedB?.riderId, 202);
  assert.equal(pickedB?.name, 'Hill KOM');

  assert.equal(selectActiveGhostEffort(undefined, 202), null);
  assert.equal(selectActiveGhostEffort([], 202), null);
});

test('buildCompletedSegmentViewModel handles NEW PB, ordinary completion, and rider switching', () => {
  const newPbVm = buildCompletedSegmentViewModel(makeCompleted(), 101);
  assert.ok(newPbVm);
  assert.equal(newPbVm.isNewPb, true);
  assert.equal(newPbVm.elapsedLabel, '26.4s');
  assert.equal(newPbVm.prevPbLabel, '28.0s');
  assert.equal(newPbVm.deltaLabel, '-1.5s');

  const ordinaryVm = buildCompletedSegmentViewModel(
    makeCompleted({
      attemptId: 'att-done-2',
      elapsedMs: 29_100,
      isPb: false,
      prevPbMs: 28_000,
      deltaVsPrevPbMs: 1_100,
    }),
    101
  );
  assert.ok(ordinaryVm);
  assert.equal(ordinaryVm.isNewPb, false);
  assert.equal(ordinaryVm.elapsedLabel, '29.1s');
  assert.equal(ordinaryVm.prevPbLabel, '28.0s');
  assert.equal(ordinaryVm.deltaLabel, '+1.1s');

  assert.equal(buildCompletedSegmentViewModel(makeCompleted({ riderId: 101 }), 202), null);
});

test('shouldTriggerPbCelebration fires once per new PB attemptId and does not replay on subsequent updates', () => {
  const pb1 = buildCompletedSegmentViewModel(makeCompleted({ attemptId: 'att-pb-1', isPb: true }), 101);
  const pb2 = buildCompletedSegmentViewModel(makeCompleted({ attemptId: 'att-pb-2', isPb: true }), 101);
  const nonPb = buildCompletedSegmentViewModel(makeCompleted({ attemptId: 'att-ord-1', isPb: false }), 101);

  assert.equal(shouldTriggerPbCelebration(null, pb1), true);
  assert.equal(shouldTriggerPbCelebration('att-pb-1', pb1), false);
  assert.equal(shouldTriggerPbCelebration('att-pb-1', pb2), true);
  assert.equal(shouldTriggerPbCelebration('att-pb-2', nonPb), false);
  assert.equal(shouldTriggerPbCelebration(null, null), false);
});

test('Phase 6N.2.3: spectator, Pace Partner, and unresolved identity suppress personal Ghost and PB', () => {
  assert.equal(isPersonalTelemetryAllowed({ isWatchingSelf: true }), true);
  assert.equal(isPersonalTelemetryAllowed({ isWatchingSelf: false }), false);
  assert.equal(isPersonalTelemetryAllowed({ isWatchingSelf: null }), false);
  assert.equal(isPersonalTelemetryAllowed(undefined), false);

  const cocoEffort = makeEffort({ riderId: 5147285, state: 'IN_SEGMENT' });
  const cocoCompleted = makeCompleted({ riderId: 5147285, isPb: true });

  // Suppressed when spectating (isWatchingSelf = false) or unresolved (null)
  assert.equal(selectActiveGhostEffort([cocoEffort], 5147285, null, false), null);
  assert.equal(selectActiveGhostEffort([cocoEffort], 5147285, null, null), null);
  assert.equal(buildCompletedSegmentViewModel(cocoCompleted, 5147285, false), null);
  assert.equal(buildCompletedSegmentViewModel(cocoCompleted, 5147285, null), null);

  // Allowed when watching own rider (isWatchingSelf = true)
  assert.ok(selectActiveGhostEffort([cocoEffort], 5147285, null, true));
  assert.ok(buildCompletedSegmentViewModel(cocoCompleted, 5147285, true));
});

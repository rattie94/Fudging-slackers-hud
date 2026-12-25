import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SPRINT_WARNING_DISTANCE_M,
  SPRINT_WARNING_OPTIONS_M,
  shouldShowUpcomingSprint,
} from '../src/utils/sprintVisibility.ts';
import type { NextSegmentCountdown } from '../src/types.ts';

function makeSprint(overrides: Partial<NextSegmentCountdown> = {}): NextSegmentCountdown {
  return {
    name: 'Fuego Flats',
    type: 'sprint',
    lengthM: 496,
    distanceToStartM: 500,
    distanceRemainingM: null,
    inSegment: false,
    countdownSec: 45,
    ...overrides,
  };
}

test('shouldShowUpcomingSprint hides sprints beyond 500m default and shows at <= 500m', () => {
  assert.equal(DEFAULT_SPRINT_WARNING_DISTANCE_M, 500);

  // 2 km away -> hidden
  assert.equal(shouldShowUpcomingSprint(makeSprint({ distanceToStartM: 2000 }), 500), false);
  // 1 km away -> hidden
  assert.equal(shouldShowUpcomingSprint(makeSprint({ distanceToStartM: 1000 }), 500), false);
  // 500 m away -> appears
  assert.equal(shouldShowUpcomingSprint(makeSprint({ distanceToStartM: 500 }), 500), true);
  // 250 m away -> remains visible
  assert.equal(shouldShowUpcomingSprint(makeSprint({ distanceToStartM: 250 }), 500), true);
});

test('shouldShowUpcomingSprint never hides an active sprint or unavailable distance', () => {
  // Active sprint takes over even if distanceToStartM were large or warning is 250m
  assert.equal(
    shouldShowUpcomingSprint(
      makeSprint({ inSegment: true, distanceToStartM: 0, distanceRemainingM: 350 }),
      250
    ),
    true
  );

  // Temporarily unavailable distance does not hide
  assert.equal(
    shouldShowUpcomingSprint(
      makeSprint({ inSegment: true, distanceToStartM: Number.NaN }),
      250
    ),
    true
  );

  assert.equal(shouldShowUpcomingSprint(null, 500), false);
});

test('shouldShowUpcomingSprint supports all configurable warning distances and reverse routes', () => {
  assert.deepEqual([...SPRINT_WARNING_OPTIONS_M], [250, 500, 750, 1000, 1500, 2000]);

  const reverseSprint = makeSprint({ name: 'Fuego Flats Reverse', distanceToStartM: 1200 });
  assert.equal(shouldShowUpcomingSprint(reverseSprint, 1000), false);
  assert.equal(shouldShowUpcomingSprint(reverseSprint, 1500), true);
  assert.equal(shouldShowUpcomingSprint(reverseSprint, 2000), true);
});

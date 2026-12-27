import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatClosingRateSecPerKm,
  formatDistanceKm,
  formatElevationM,
  formatMeters,
  formatSpeedKmh,
} from '../src/utils/units.ts';
import { formatDistanceGap } from '../src/utils/format.ts';

test('units helpers convert and format metric and imperial consistently', () => {
  assert.equal(formatDistanceKm(14.85, 'metric', 2), '14.85 km');
  assert.equal(formatDistanceKm(14.85, 'imperial', 2), '9.23 mi');
  assert.equal(formatDistanceKm(14.85, true, 1, true), '9.2mi');

  assert.equal(formatSpeedKmh(43.2, 'metric', 1), '43.2 km/h');
  assert.equal(formatSpeedKmh(43.2, 'imperial', 1), '26.8 mph');
  assert.equal(formatSpeedKmh(43.2, true, 0, true), '27mph');

  assert.equal(formatElevationM(184, 'metric'), '184 m');
  assert.equal(formatElevationM(184, 'imperial'), '604 ft');

  assert.equal(formatMeters(400, 'metric'), '400 m');
  assert.equal(formatMeters(400, 'imperial'), '1312 ft');
  assert.equal(formatMeters(2000, 'metric', { kmDecimals: 2 }), '2.00 km');
  assert.equal(formatMeters(2000, 'imperial', { kmDecimals: 2 }), '1.24 mi');
  assert.equal(formatMeters(0.5, 'metric', { compact: true, subUnitThreshold: true }), '<1m');
  assert.equal(formatMeters(0.5, 'imperial', { compact: true, subUnitThreshold: true }), '<3ft');

  assert.equal(formatClosingRateSecPerKm(-1.2, 'metric', 1), '-1.2 s/km');
  assert.equal(formatClosingRateSecPerKm(-1.2, 'imperial', 1), '-1.9 s/mi');

  assert.equal(formatDistanceGap(195, 'metric'), '195 m');
  assert.equal(formatDistanceGap(195, 'imperial'), '640 ft');
});

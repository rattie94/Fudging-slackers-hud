import test from 'node:test';
import assert from 'node:assert/strict';
import { formatOsloTime, osloTimeInputToUtcIso } from '../src/utils/eventTime.ts';

test('osloTimeInputToUtcIso round-trips CET, CEST DST, and midnight crossings without duplicate conversion', () => {
  // Winter CET (UTC+1): 19:30:00 Oslo -> 18:30:00Z -> 19:30:00 Oslo
  const winterUtc = osloTimeInputToUtcIso('19:30:00', '2026-12-26T12:00:00.000Z');
  assert.equal(winterUtc, '2026-12-26T18:30:00.000Z');
  assert.equal(formatOsloTime(winterUtc), '19:30:00');

  // Summer CEST (UTC+2): 19:30:00 Oslo -> 17:30:00Z -> 19:30:00 Oslo
  const summerUtc = osloTimeInputToUtcIso('19:30:00', '2026-07-15T12:00:00.000Z');
  assert.equal(summerUtc, '2026-07-15T17:30:00.000Z');
  assert.equal(formatOsloTime(summerUtc), '19:30:00');

  // Midnight crossing: Target 23:55:00 Oslo, Chaser 00:05:00 Oslo -> Chaser is +10m on next day
  const targetUtc = osloTimeInputToUtcIso('23:55:00', '2026-12-26T20:00:00.000Z');
  const chaserUtc = osloTimeInputToUtcIso('00:05:00', targetUtc, targetUtc);
  assert.equal(targetUtc, '2026-12-26T22:55:00.000Z');
  assert.equal(chaserUtc, '2026-12-26T23:05:00.000Z');
  assert.equal((Date.parse(chaserUtc) - Date.parse(targetUtc)) / 1000, 600);
});

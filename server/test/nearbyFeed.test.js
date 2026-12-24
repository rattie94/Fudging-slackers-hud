import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REST_NEARBY_POLL_INTERVAL_MS,
  selectRestNearbyFallback,
  shouldPollRestNearby,
} from '../dist/chase/nearbyFeed.js';

test('polls REST nearby when a streaming relay has no nearby riders', () => {
  assert.equal(
    shouldPollRestNearby(true, 0, 10_000, 10_000 + REST_NEARBY_POLL_INTERVAL_MS),
    true
  );
  assert.equal(shouldPollRestNearby(true, 0, 10_000, 14_999), false);
});

test('does not poll REST nearby when the relay has nearby riders', () => {
  assert.equal(
    shouldPollRestNearby(true, 1, 0, REST_NEARBY_POLL_INTERVAL_MS * 2),
    false
  );
});

test('uses a recent REST snapshot only while relay nearby is empty', () => {
  const cached = [{ athleteId: 12 }];

  assert.deepEqual(selectRestNearbyFallback([], cached, 10_000, 19_000), cached);
  assert.equal(selectRestNearbyFallback([], cached, 10_000, 20_001), null);
  assert.equal(selectRestNearbyFallback([{ athleteId: 13 }], cached, 10_000, 11_000), null);
});

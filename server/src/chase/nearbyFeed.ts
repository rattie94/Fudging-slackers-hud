export type NearbyFeedKind = 'live' | 'snapshot';

export const LIVE_NEARBY_FEED_MAX_AGE_MS = 3_000;
export const SNAPSHOT_NEARBY_FEED_MAX_AGE_MS = 10_000;
export const REST_NEARBY_POLL_INTERVAL_MS = 5_000;

export function isNearbyFeedFresh(
  kind: NearbyFeedKind,
  updatedAt: number,
  now: number
): boolean {
  const maxAge =
    kind === 'live'
      ? LIVE_NEARBY_FEED_MAX_AGE_MS
      : SNAPSHOT_NEARBY_FEED_MAX_AGE_MS;
  const age = now - updatedAt;
  return age >= 0 && age <= maxAge;
}

export function shouldPollRestNearby(
  relayStreaming: boolean,
  relayNearbyCount: number,
  lastPollAt: number,
  now: number
): boolean {
  return (
    (!relayStreaming || relayNearbyCount === 0) &&
    now - lastPollAt >= REST_NEARBY_POLL_INTERVAL_MS
  );
}

export function selectRestNearbyFallback<T>(
  relayRiders: readonly T[],
  cachedRiders: readonly T[],
  cachedAt: number,
  now: number
): T[] | null {
  if (
    relayRiders.length > 0 ||
    cachedRiders.length === 0 ||
    !isNearbyFeedFresh('snapshot', cachedAt, now)
  ) {
    return null;
  }
  return [...cachedRiders];
}

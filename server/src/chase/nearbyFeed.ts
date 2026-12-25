export type NearbyFeedKind = 'live' | 'snapshot';

export const LIVE_NEARBY_FEED_MAX_AGE_MS = 3_000;
export const UDP_RIDER_RETENTION_MS = 8_000;
export const SNAPSHOT_NEARBY_FEED_MAX_AGE_MS = 10_000;
export const REST_NEARBY_POLL_INTERVAL_MS = 5_000;
export const FREE_RIDE_LATERAL_TOLERANCE_M = 38;
export const FREE_RIDE_FAR_LATERAL_CUTOFF_M = 22;
export const FREE_RIDE_FAR_SEP_M = 180;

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

export interface TimedRiderEntry<T> {
  state: T;
  receivedAt: number;
}

export interface RetainedRiderEntry<T> extends TimedRiderEntry<T> {
  isStaleGrace: boolean;
}

export function filterFreshAndHeldUdpRiders<T>(
  entries: readonly TimedRiderEntry<T>[],
  now: number,
  retentionMs = UDP_RIDER_RETENTION_MS,
  freshMs = LIVE_NEARBY_FEED_MAX_AGE_MS
): RetainedRiderEntry<T>[] {
  const kept: RetainedRiderEntry<T>[] = [];
  for (const entry of entries) {
    const age = now - entry.receivedAt;
    if (age >= 0 && age <= retentionMs) {
      kept.push({
        state: entry.state,
        receivedAt: entry.receivedAt,
        isStaleGrace: age > freshMs,
      });
    }
  }
  return kept;
}

export function isRiderWithinFreeRideLateralBounds(
  sepM: number,
  alongM: number,
  lateralM: number,
  sameEvent: boolean
): boolean {
  if (sameEvent) {
    return !(lateralM > 45 && Math.abs(alongM) < 25);
  }
  if (lateralM > FREE_RIDE_LATERAL_TOLERANCE_M) {
    return false;
  }
  if (sepM > FREE_RIDE_FAR_SEP_M && lateralM > FREE_RIDE_FAR_LATERAL_CUTOFF_M) {
    return false;
  }
  return true;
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

export function shouldApplyRestNearbySnapshot(
  lastUdpAt: number,
  now: number,
  graceMs = UDP_RIDER_RETENTION_MS
): boolean {
  if (lastUdpAt > 0 && now - lastUdpAt >= 0 && now - lastUdpAt <= graceMs) {
    return false;
  }
  return true;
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

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFreshnessStatus,
  createDefaultGlobalRefreshSettings,
  getIntervalMs,
  resolveWindowRefreshConfig,
  updateGlobalRefreshDefault,
  updateWindowRefreshConfig,
} from '../src/utils/refreshConfig.ts';
import { clearRefreshRequestCache, deduplicatedFetch } from '../src/utils/refreshManager.ts';
import { clearServerRefreshCache, deduplicatedServerFetch } from '../../server/src/utils/sharedRefreshCache.ts';

test('Universal refresh: global defaults and per-window overrides resolve and change intervals', () => {
  let settings = createDefaultGlobalRefreshSettings();

  // Default telemetry is event-driven, race_info is 30s, entrants is 60s
  const telDefault = resolveWindowRefreshConfig(settings, 'packradar:default', 'telemetry');
  assert.equal(telDefault.useGlobalDefault, true);
  assert.equal(telDefault.interval, 'event');
  assert.equal(getIntervalMs(telDefault), null);

  const raceDefault = resolveWindowRefreshConfig(settings, 'raceoverview', 'race_info');
  assert.equal(raceDefault.interval, 30);
  assert.equal(getIntervalMs(raceDefault), 30000);

  // Override raceoverview (race_info) to 15s polling without affecting other windows
  settings = updateWindowRefreshConfig(settings, 'raceoverview', 'race_info', {
    useGlobalDefault: false,
    autoRefresh: true,
    interval: 15,
  });
  const ovCfg = resolveWindowRefreshConfig(settings, 'raceoverview', 'race_info');
  assert.equal(ovCfg.useGlobalDefault, false);
  assert.equal(ovCfg.interval, 15);
  assert.equal(getIntervalMs(ovCfg), 15000);
  // Telemetry cannot be throttled to 15s; it stays event-driven
  settings = updateWindowRefreshConfig(settings, 'packradar:w2', 'telemetry', {
    useGlobalDefault: false,
    autoRefresh: true,
    interval: 15,
  });
  assert.equal(resolveWindowRefreshConfig(settings, 'packradar:w2', 'telemetry').interval, 'event');
  assert.equal(resolveWindowRefreshConfig(settings, 'packradar:default', 'telemetry').interval, 'event');

  // Changing global default updates windows that useGlobalDefault (and leaves overridden windows untouched)
  settings = updateGlobalRefreshDefault(settings, 'race_info', { interval: 60, autoRefresh: true });
  assert.equal(resolveWindowRefreshConfig(settings, 'events-modal', 'race_info').interval, 60);
  assert.equal(getIntervalMs(resolveWindowRefreshConfig(settings, 'events-modal', 'race_info')), 60000);
  assert.equal(resolveWindowRefreshConfig(settings, 'raceoverview', 'race_info').interval, 15);

  // Manual-only disables interval
  settings = updateWindowRefreshConfig(settings, 'raceoverview', 'race_info', {
    useGlobalDefault: false,
    interval: 'manual',
    autoRefresh: false,
  });
  assert.equal(getIntervalMs(resolveWindowRefreshConfig(settings, 'raceoverview', 'race_info')), null);
});

test('Universal refresh: client and server requests are deduplicated and failed refresh preserves prior data', async () => {
  clearRefreshRequestCache();
  clearServerRefreshCache();

  let clientCalls = 0;
  const fetcher = async () => {
    clientCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return { events: [1, 2, 3] };
  };

  // Concurrent calls share one in-flight request
  const [a, b, c] = await Promise.all([
    deduplicatedFetch('events:all', fetcher, { minCacheMs: 5000 }),
    deduplicatedFetch('events:all', fetcher, { minCacheMs: 5000 }),
    deduplicatedFetch('events:all', fetcher, { minCacheMs: 5000 }),
  ]);
  assert.equal(clientCalls, 1);
  assert.deepEqual(a, b);
  assert.deepEqual(b, c);

  // Server deduplication also collapses concurrent requests
  let serverCalls = 0;
  const serverFetcher = async () => {
    serverCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return [{ id: 42 }];
  };
  const [sa, sb] = await Promise.all([
    deduplicatedServerFetch('zwift:events', serverFetcher, { ttlMs: 10000 }),
    deduplicatedServerFetch('zwift:events', serverFetcher, { ttlMs: 10000 }),
  ]);
  assert.equal(serverCalls, 1);
  assert.deepEqual(sa, sb);

  // Failed forced refresh rejects without crashing or corrupting cache
  await assert.rejects(
    () =>
      deduplicatedFetch(
        'events:all',
        async () => {
          throw new Error('Zwift 503');
        },
        { force: true }
      ),
    /Zwift 503/
  );
  const preserved = await deduplicatedFetch('events:all', fetcher, { minCacheMs: 5000 });
  assert.deepEqual(preserved, { events: [1, 2, 3] });
});

test('Universal refresh: freshness status accurately detects LIVE, DELAYED, STALE, and MANUAL', () => {
  const now = 1_700_000_000_000;

  assert.equal(
    computeFreshnessStatus({
      lastUpdatedMs: now - 1000,
      nowMs: now,
      dataType: 'telemetry',
      autoRefresh: true,
      interval: 'event',
      wsConnected: true,
    }),
    'live'
  );

  assert.equal(
    computeFreshnessStatus({
      lastUpdatedMs: now - 7000,
      nowMs: now,
      dataType: 'telemetry',
      autoRefresh: true,
      interval: 'event',
      wsConnected: true,
    }),
    'delayed'
  );

  assert.equal(
    computeFreshnessStatus({
      lastUpdatedMs: now - 18000,
      nowMs: now,
      dataType: 'telemetry',
      autoRefresh: true,
      interval: 'event',
      wsConnected: false,
    }),
    'stale'
  );

  assert.equal(
    computeFreshnessStatus({
      lastUpdatedMs: now - 20000,
      nowMs: now,
      dataType: 'race_info',
      autoRefresh: false,
      interval: 'manual',
    }),
    'manual'
  );

  assert.equal(
    computeFreshnessStatus({
      lastUpdatedMs: now - 90000,
      nowMs: now,
      dataType: 'race_info',
      autoRefresh: true,
      interval: 30,
      lastError: 'Network timeout',
    }),
    'stale'
  );
});

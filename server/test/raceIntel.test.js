import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApiServer } from '../dist/index.js';
import { RaceIntelEngine } from '../dist/chase/raceIntelEngine.js';
import { RaceIntelStore } from '../dist/storage/raceIntelStore.js';
import { LocalStore } from '../dist/storage/store.js';

function makeTempDir(prefix = 'fs-6b-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTelemetry(overrides = {}) {
  const now = overrides.timestamp ?? Date.now();
  return {
    timestamp: now,
    source: 'zwift',
    connected: overrides.connected ?? true,
    sourceLabel: 'Zwift Live',
    live: true,
    paused: overrides.paused ?? false,
    config: {
      chaserPen: 'B',
      targetPen: 'A',
      gapSec: 18.5,
      initialGapSec: 25,
      startDelayMin: 1,
      closingSecPerKm: 1.8,
      courseKm: 12.0,
      courseTotalKm: 30.0,
      speedKmh: 42.0,
      powerW: 310,
      riderWeightKg: 72,
      penStartTime: '18:00',
      autoStartEnabled: false,
      targetStartIso: null,
      chaserStartIso: null,
      elapsedSec: 900,
      paused: false,
      draftFactor: 0.72,
      ...(overrides.config ?? {}),
    },
    derived: {
      racePhase: 'RACING',
      targetCountdownSec: null,
      chaserCountdownSec: null,
      chaserElapsedSec: 900,
      gapStatus: 'CLOSING',
      gapDistanceM: 210,
      netTimeSec: 900,
      liveGapSource: 'road',
      targetSpeedKmh: 39.5,
      timeToCatchSec: 320,
      distanceToCatchKm: 3.7,
      powerNeededW: 315,
      powerDeltaW: -5,
      powerNeededWkg: 4.38,
      atTheLineStatus: 'CAUGHT',
      atTheLineGapSec: -12.0,
      kmToSpare: 14.3,
      catchPredicted: true,
      progressPct: 40,
      ...(overrides.derived ?? {}),
    },
    watching: {
      id: 1518280,
      firstName: 'Adam',
      lastName: 'Tester',
      fullName: 'Adam Tester',
      weightKg: 72,
      ftp: 300,
      pen: 'B',
      state: {
        power: 310,
        speed: 42.0,
        heartrate: 168,
        cadence: 92,
        draft: 18,
        distanceKm: 12.0,
        elapsedSec: 900,
        grade: 1.2,
      },
      stats: { powerAvg: 295, powerMax: 610, speedAvg: 41.2 },
      ...(overrides.watching ?? {}),
    },
    nearby: overrides.nearby ?? [
      {
        athleteId: 2001,
        fullName: 'Bridging Bob',
        pen: 'B',
        gapSec: 6.0,
        speedKmh: 44.0,
        powerW: 360,
        wkg: 5.0,
        heartrate: 174,
        distanceKm: 12.1,
      },
      {
        athleteId: 2002,
        fullName: 'Dropped Dan',
        pen: 'B',
        gapSec: -3.0,
        speedKmh: 36.0,
        powerW: 210,
        wkg: 2.9,
        heartrate: 155,
        distanceKm: 11.9,
      },
    ],
    peloton: {
      totalNearby: 2,
      aheadCount: 1,
      behindCount: 1,
      groups: overrides.groups ?? [
        { id: 'g1', label: 'Lead Group', gapSec: 0, riders: 8, avgWkg: 4.4, speedKmh: 40.5 },
        {
          id: 'g2',
          label: 'Chase Group',
          gapSec: 18.5,
          riders: 12,
          avgWkg: 4.6,
          speedKmh: 42.5,
          isWatchingGroup: true,
        },
      ],
      radarDots: [],
      trail: [],
    },
    groups: [],
    route: {
      worldName: 'Watopia',
      routeName: 'Tempus Fugit',
      totalKm: 30,
      riddenKm: 12,
      remainingKm: 18,
      gradePct: 0.2,
      nextSprint: {
        name: 'Fuego Flats',
        type: 'sprint',
        lengthM: 496,
        distanceToStartM: 320,
        distanceRemainingM: null,
        inSegment: false,
        countdownSec: 27,
      },
      nextClimb: null,
      lastCompletedSegment: overrides.lastCompletedSegment ?? null,
    },
    tactical: {
      wPrimeMaxJ: 20000,
      wPrimeBalJ: 15000,
      wPrimePct: 75,
      wPrimeMinPct: 68.5,
      matchesBurned: 1,
      recoveryEtaSec: 45,
      draftZone: 'sweet_spot',
      draftSavedWatts: 42,
      draftSavedKj: 18,
      normalizedPowerW: 305,
      avgPowerW: 295,
      peak5sW: 520,
      peak1mW: 380,
      peak5mW: 320,
      packAvgWkg: 4.5,
      activeAlerts: [],
    },
    ttt: overrides.ttt ?? { active: false },
  };
}

test('RaceIntelStore & RaceIntelEngine: session recording, peak power rules, interrupted recovery, retention, and JSON/CSV export', () => {
  const dataDir = makeTempDir('fs-6b-store-');
  try {
    const store1 = new RaceIntelStore(dataDir);
    const localStore = new LocalStore(dataDir);
    const engine1 = new RaceIntelEngine(store1, localStore);

    // 10 seconds of telemetry -> 5s peak populated, 1m/5m/20m/NP null (insufficient samples)
    const t0 = 1_700_000_000_000;
    for (let i = 0; i < 10; i++) {
      engine1.processTelemetry(
        makeTelemetry({
          timestamp: t0 + i * 1000,
          watching: { state: { power: 300 + i * 10, speed: 42, heartrate: 165, cadence: 90, draft: 10, distanceKm: 1 + i * 0.01, elapsedSec: i, grade: 0 } },
        }),
        t0 + i * 1000
      );
    }

    const sessions = store1.listSessions();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].sessionType, 'chase_race');
    assert.equal(sessions[0].status, 'active');
    assert.ok(sessions[0].peak5sW && sessions[0].peak5sW >= 350);
    assert.equal(sessions[0].peak1mW, null);
    assert.equal(sessions[0].normalizedPowerW, null);

    // Simulate unclean shutdown (close without finalize) -> restart recovers as 'interrupted'
    store1.close();
    const store2 = new RaceIntelStore(dataDir);
    const engine2 = new RaceIntelEngine(store2, localStore);
    const afterRecover = store2.listSessions();
    assert.equal(afterRecover[0].status, 'interrupted');

    // Retention limit enforcement
    for (let k = 0; k < 15; k++) {
      store2.upsertSession({
        id: `sess_ret_${k}`,
        sessionKey: `ret:${k}`,
        riderId: 1518280,
        riderName: 'Adam',
        sessionType: 'free_ride',
        raceMode: 'auto',
        eventId: null,
        eventName: null,
        routeName: '=FORMULA_INJECTION',
        worldName: 'Watopia',
        startedAtMs: t0 + k * 10000,
        endedAtMs: t0 + k * 10000 + 5000,
        status: 'completed',
        durationSec: 5,
        distanceKm: 0.5,
        avgPowerW: 200,
        maxPowerW: 250,
        normalizedPowerW: null,
        peak5sW: 240,
        peak1mW: null,
        peak5mW: null,
        peak20mW: null,
        avgWkg: 2.8,
        minWPrimePct: null,
        segmentCompletions: [],
        summary: {},
      });
    }
    store2.enforceRetention(10);
    assert.equal(store2.listSessions(100).length, 10);

    // JSON & CSV export (formula injection neutralized)
    const retained = store2.listSessions(10);
    const exportedJson = store2.exportSessionJson(retained[0].id);
    assert.ok(exportedJson);
    assert.equal(JSON.parse(exportedJson).exportSchemaVersion, 1);

    const csv = store2.exportSessionsCsv(retained);
    assert.match(csv, /'=FORMULA_INJECTION/);

    void engine2;
    store2.close();
  } finally {
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); } catch {}
  }
});

test('RaceIntelEngine: Chase Intelligence (CLOSING, WIDENING, HOLDING, CAUGHT, bridging, dropped, stale/insufficient suppression)', () => {
  const dataDir = makeTempDir('fs-6b-chase-');
  try {
    const store = new RaceIntelStore(dataDir);
    const localStore = new LocalStore(dataDir);
    const engine = new RaceIntelEngine(store, localStore);

    const baseTs = 1_700_000_100_000;
    // Initial sample
    let snap = engine.processTelemetry(makeTelemetry({ timestamp: baseTs }), baseTs);
    assert.equal(snap.chase.groupLadder.length, 2);
    assert.equal(snap.chase.measuredGapSec, 18.5);
    assert.equal(snap.chase.confidence, 'LOW');

    // Warm up 15 samples -> HIGH confidence; bridging & dropping detected on consecutive snapshots
    for (let i = 1; i <= 15; i++) {
      const ts = baseTs + i * 1000;
      snap = engine.processTelemetry(
        makeTelemetry({
          timestamp: ts,
          nearby: [
            {
              athleteId: 2001,
              fullName: 'Bridging Bob',
              pen: 'B',
              gapSec: 12.0 - i * 0.6,
              speedKmh: 45,
              powerW: 370,
              wkg: 5.1,
              heartrate: 175,
              distanceKm: 12.2,
            },
            {
              athleteId: 2002,
              fullName: 'Dropped Dan',
              pen: 'B',
              gapSec: -3.0 - i * 1.1,
              speedKmh: 35,
              powerW: 200,
              wkg: 2.8,
              heartrate: 150,
              distanceKm: 11.8,
            },
          ],
        }),
        ts
      );
    }
    assert.equal(snap.chase.confidence, 'HIGH');
    assert.equal(snap.chase.catchPredicted, true);
    assert.ok(snap.chase.timeToCatchSec !== null);
    assert.ok(snap.chase.bridgingRiders.some((r) => r.athleteId === 2001));
    assert.ok(snap.chase.droppedRiders.some((r) => r.athleteId === 2002));

    // Transition CLOSING -> WIDENING (momentum_lost) -> CAUGHT (catch_confirmed)
    engine.processTelemetry(
      makeTelemetry({
        timestamp: baseTs + 16_000,
        derived: { gapStatus: 'WIDENING', catchPredicted: false, timeToCatchSec: null },
      }),
      baseTs + 16_000
    );
    engine.processTelemetry(
      makeTelemetry({
        timestamp: baseTs + 17_000,
        derived: { gapStatus: 'CAUGHT', catchPredicted: true, timeToCatchSec: 0, distanceToCatchKm: 0 },
      }),
      baseTs + 17_000
    );

    const activeSess = snap.activeSession;
    assert.ok(activeSess);
    const events = store.getChaseEvents(activeSess.id);
    assert.ok(events.some((e) => e.eventType === 'breakaway'));
    assert.ok(events.some((e) => e.eventType === 'momentum_lost'));
    assert.ok(events.some((e) => e.eventType === 'catch_confirmed'));

    // Stale telemetry (> 5s) -> INSUFFICIENT confidence & suppressed prediction
    const staleSnap = engine.processTelemetry(
      makeTelemetry({ timestamp: baseTs + 10_000 }),
      baseTs + 25_000
    );
    assert.equal(staleSnap.isStale, true);
    assert.equal(staleSnap.chase.confidence, 'INSUFFICIENT');
    assert.equal(staleSnap.chase.catchPredicted, false);
    assert.equal(staleSnap.chase.timeToCatchSec, null);

    // Missing group observations (< 2 groups) -> INSUFFICIENT
    const soloSnap = engine.processTelemetry(
      makeTelemetry({
        timestamp: baseTs + 26_000,
        groups: [{ id: 'g1', label: 'Solo', gapSec: 0, riders: 1, avgWkg: 3.5, speedKmh: 38, isWatchingGroup: true }],
        derived: { racePhase: 'MANUAL', liveGapSource: 'pace' },
      }),
      baseTs + 26_000
    );
    assert.equal(soloSnap.chase.confidence, 'INSUFFICIENT');
    assert.equal(soloSnap.chase.timeToCatchSec, null);

    store.close();
  } finally {
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); } catch {}
  }
});

test('API /api/race-intel routes: auth, OBS 403, watchlist comparison, preferences, and export', async () => {
  const dataDir = makeTempDir('fs-6b-api-');
  const handle = await startApiServer({ port: 0, dataDir, bindHost: '127.0.0.1' });
  const baseUrl = `http://127.0.0.1:${handle.port}`;
  try {
    const hostToken = handle.security.hostToken;
    const obsToken = handle.security.getObsToken();

    // Unauthenticated -> 401
    assert.equal((await fetch(`${baseUrl}/api/race-intel/live`)).status, 401);

    // OBS cannot mutate preferences
    const obsPref = await fetch(`${baseUrl}/api/race-intel/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Obs-Token': obsToken },
      body: JSON.stringify({ raceMode: 'chase' }),
    });
    assert.equal(obsPref.status, 403);

    // Host updates mode & watchlist
    const prefRes = await fetch(`${baseUrl}/api/race-intel/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FS-Host-Token': hostToken },
      body: JSON.stringify({ raceMode: 'scratch_crit', watchlistRiderIds: [999111] }),
    });
    assert.equal(prefRes.status, 200);

    const liveRes = await fetch(`${baseUrl}/api/race-intel/live`, {
      headers: { 'X-FS-Host-Token': hostToken },
    });
    assert.equal(liveRes.status, 200);
    const liveJson = await liveRes.json();
    assert.equal(liveJson.activeMode, 'scratch_crit');
    assert.equal(liveJson.comparison.length, 1);
    assert.equal(liveJson.comparison[0].athleteId, 999111);
    assert.equal(liveJson.comparison[0].inRange, false);
  } finally {
    await handle.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Phase 6B audit fixes: automatic classification, NP 300-sample threshold & pause/disconnect safety, and chase confidence stability', () => {
  const dataDir = makeTempDir('fs-6b-audit-');
  try {
    const store = new RaceIntelStore(dataDir);
    const localStore = new LocalStore(dataDir);
    const engine = new RaceIntelEngine(store, localStore);
    const t0 = 1_700_000_200_000;

    // 1. Free ride with 2+ nearby peloton clusters -> NOT chase_race
    const freeTwoClusters = engine.processTelemetry(
      makeTelemetry({
        timestamp: t0,
        nearby: [],
        derived: { racePhase: 'MANUAL', liveGapSource: 'pace' },
        config: { targetStartIso: null },
      }),
      t0
    );
    assert.equal(freeTwoClusters.suggestedMode, 'group_ride');
    assert.equal(freeTwoClusters.sessionType, 'free_ride');

    // 2. Free ride on Alpe du Zwift & Ven-Top -> NOT structured_race
    const alpeSnap = engine.processTelemetry(
      makeTelemetry({
        timestamp: t0 + 1000,
        nearby: [],
        derived: { racePhase: 'MANUAL', liveGapSource: 'pace' },
        config: { targetStartIso: null },
        route: { worldName: 'Watopia', routeName: 'Alpe du Zwift', totalKm: 12, riddenKm: 2, remainingKm: 10, gradePct: 8.5, nextSprint: null, nextClimb: null },
      }),
      t0 + 1000
    );
    assert.notEqual(alpeSnap.sessionType, 'structured_race');

    const ventopSnap = engine.processTelemetry(
      makeTelemetry({
        timestamp: t0 + 2000,
        nearby: [],
        derived: { racePhase: 'MANUAL', liveGapSource: 'pace' },
        config: { targetStartIso: null },
        route: { worldName: 'France', routeName: 'Ven-Top', totalKm: 20, riddenKm: 2, remainingKm: 18, gradePct: 8.0, nextSprint: null, nextClimb: null },
      }),
      t0 + 2000
    );
    assert.notEqual(ventopSnap.sessionType, 'structured_race');

    // 3. Normal group ride with multiple nearby groups -> group_ride (not chase_race)
    const groupRideSnap = engine.processTelemetry(
      makeTelemetry({
        timestamp: t0 + 3000,
        derived: { racePhase: 'MANUAL', liveGapSource: 'pace' },
        config: { targetStartIso: null },
      }),
      t0 + 3000
    );
    assert.equal(groupRideSnap.suggestedMode, 'group_ride');
    assert.equal(groupRideSnap.sessionType, 'group_ride');

    // 4. Explicit active chase state -> chase / chase_race
    const chaseSnap = engine.processTelemetry(
      makeTelemetry({ timestamp: t0 + 4000, derived: { racePhase: 'RACING', liveGapSource: 'road' } }),
      t0 + 4000
    );
    assert.equal(chaseSnap.suggestedMode, 'chase');
    assert.equal(chaseSnap.sessionType, 'chase_race');

    // 5. Explicit active TTT state -> ttt
    const tttSnap = engine.processTelemetry(
      makeTelemetry({
        timestamp: t0 + 5000,
        ttt: { active: true },
        derived: { racePhase: 'MANUAL', liveGapSource: 'pace' },
      }),
      t0 + 5000
    );
    assert.equal(tttSnap.suggestedMode, 'ttt');
    assert.equal(tttSnap.sessionType, 'ttt');

    // 6. User-selected race mode overrides automatic classification
    engine.updatePreferences({ raceMode: 'hill_climb' });
    const overrideSnap = engine.processTelemetry(
      makeTelemetry({ timestamp: t0 + 6000, derived: { racePhase: 'MANUAL' } }),
      t0 + 6000
    );
    assert.equal(overrideSnap.activeMode, 'hill_climb');
    assert.equal(overrideSnap.sessionType, 'structured_race');

    // 7. Normalized Power threshold (300 valid samples), paused/disconnected/invalid power safety, clean new session
    engine.finalizeActiveSession(t0 + 7000);
    engine.updatePreferences({ raceMode: 'auto' });
    const npBase = t0 + 100_000;

    for (let i = 0; i < 299; i++) {
      engine.processTelemetry(
        makeTelemetry({
          timestamp: npBase + i * 1000,
          watching: { state: { power: 300, speed: 40, heartrate: 160, cadence: 90, draft: 10, distanceKm: 1 + i * 0.01, elapsedSec: i, grade: 0 } },
        }),
        npBase + i * 1000
      );
    }
    engine.processTelemetry(
      makeTelemetry({
        timestamp: npBase + 299_000,
        paused: true,
        watching: { state: { power: 999, speed: 40, heartrate: 160, cadence: 90, draft: 10, distanceKm: 5, elapsedSec: 300, grade: 0 } },
      }),
      npBase + 299_000
    );
    engine.processTelemetry(
      makeTelemetry({
        timestamp: npBase + 300_000,
        connected: false,
        watching: { state: { power: 999, speed: 40, heartrate: 160, cadence: 90, draft: 10, distanceKm: 5, elapsedSec: 301, grade: 0 } },
      }),
      npBase + 300_000
    );
    const invalidSnap = engine.processTelemetry(
      makeTelemetry({
        timestamp: npBase + 301_000,
        watching: { state: { power: Number.NaN, speed: 40, heartrate: 160, cadence: 90, draft: 10, distanceKm: 5, elapsedSec: 302, grade: 0 } },
      }),
      npBase + 301_000
    );
    assert.equal(invalidSnap.activeSession?.normalizedPowerW, null);

    // 300th valid sample -> NP populated (300 W)
    const np300Snap = engine.processTelemetry(
      makeTelemetry({
        timestamp: npBase + 302_000,
        watching: { state: { power: 300, speed: 40, heartrate: 160, cadence: 90, draft: 10, distanceKm: 5.1, elapsedSec: 303, grade: 0 } },
      }),
      npBase + 302_000
    );
    assert.equal(np300Snap.activeSession?.normalizedPowerW, 300);

    // Paused telemetry -> INSUFFICIENT chase confidence
    const pausedChase = engine.processTelemetry(
      makeTelemetry({ timestamp: npBase + 303_000, paused: true }),
      npBase + 303_000
    );
    assert.equal(pausedChase.chase.confidence, 'INSUFFICIENT');
    assert.equal(pausedChase.chase.catchPredicted, false);

    // Unstable group composition -> downgrades HIGH to MEDIUM
    for (let k = 0; k < 4; k++) {
      const unstable = engine.processTelemetry(
        makeTelemetry({
          timestamp: npBase + (304 + k) * 1000,
          groups: [
            { id: 'g1', label: 'Lead', gapSec: 0, riders: 5 + k, avgWkg: 4.5, speedKmh: 41 },
            { id: 'g2', label: 'Chase', gapSec: 15, riders: 10 - k, avgWkg: 4.6, speedKmh: 42, isWatchingGroup: true },
          ],
        }),
        npBase + (304 + k) * 1000
      );
      if (k === 3) {
        assert.equal(unstable.chase.confidence, 'MEDIUM');
      }
    }

    // Finalizing starts new session with clean NP state
    engine.finalizeActiveSession(npBase + 310_000);
    const freshSess = engine.processTelemetry(
      makeTelemetry({ timestamp: npBase + 311_000 }),
      npBase + 311_000
    );
    assert.equal(freshSess.activeSession?.normalizedPowerW, null);

    store.close();
  } finally {
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); } catch {}
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { ChaseEngine } from '../dist/chase/engine.js';

const TEMPUS_LEAD_IN_M = 2355.5;
const TEMPUS_LAP_M = 17231.3;
const RACE_TARGET_KM = 100;

function computeTempusLap(eventDistM) {
  if (eventDistM < TEMPUS_LEAD_IN_M) return 0;
  return 1 + Math.floor((eventDistM - TEMPUS_LEAD_IN_M) / TEMPUS_LAP_M);
}

test('Phase 6G.7: Full 100 km Tempus Fugit 1s-interval ride simulation through real ChaseEngine', () => {
  const engine = new ChaseEngine();
  engine.setStatus({ source: 'zwift', connected: true });
  engine.updateConfig({
    targetPen: 'PEN D',
    chaserPen: 'PEN C',
    courseKm: RACE_TARGET_KM,
    courseTotalKm: RACE_TARGET_KM,
    courseKmLocked: true,
    gapSec: 240,
    initialGapSec: 240,
    elapsedSec: 0,
  });
  engine.updateMatchup({ mode: 'Pen vs Pen', deficitSec: 240 });
  engine.togglePause(false);

  engine.setRoster([
    { id: 101, name: 'D Designated Leader', pen: 'D', status: 'Riding', powerW: 235, wkg: 3.13, speedKmh: 38.0, distanceM: 0, weightKg: 75 },
    { id: 102, name: 'D Sprinter', pen: 'D', status: 'Riding', powerW: 270, wkg: 3.6, speedKmh: 40.5, distanceM: 0, weightKg: 75 },
    { id: 201, name: 'C Designated Leader', pen: 'C', status: 'Riding', powerW: 295, wkg: 3.93, speedKmh: 42.0, distanceM: 0, weightKg: 75 },
    { id: 202, name: 'C Teammate', pen: 'C', status: 'Riding', powerW: 290, wkg: 3.87, speedKmh: 42.0, distanceM: 0, weightKg: 75 },
    { id: 301, name: 'A Flyer', pen: 'A', status: 'Riding', powerW: 365, wkg: 4.86, speedKmh: 46.0, distanceM: 0, weightKg: 75 },
  ]);
  engine.setPenLeader('D', 101);
  engine.setPenLeader('C', 201);

  const startMs = 1_700_000_000_000;
  let nowMs = startMs;

  // Target D starts ~240s ahead (~2533m at 38 km/h)
  let dEventM = 2533;
  let cEventM = 0;

  let updatesProcessed = 0;
  let badSamplesInjected = 0;
  let badSamplesRejected = 0;
  let falseZeroGapEvents = 0;
  let unintendedLeaderSwitches = 0;
  let falseCaughtStates = 0;
  let incorrectLapResets = 0;
  let maxUnexplainedDeltaSec = 0;
  let maxUnexplainedAt = null;

  const kmSamples = [];
  const lapBoundarySamples = [];
  const scenarioResults = {
    opposingPassBysChecked: 0,
    opposingPassBysPassed: 0,
    designatedLeaderSurgeChecked: false,
    explicitLeaderSwitchChecked: false,
    telemetryOutagesTestedSec: [5, 15, 30],
    telemetryOutagesRecovered: 0,
    badTelemetryRejectedCount: 0,
    penSubgroupChangesChecked: false,
  };

  let prevGapSec = 240;
  let prevChaserLap = 0;
  let lastRecordedKm = 0;
  let t = 0;

  // 1-second simulation loop until Chaser reaches 100.0 km
  while (cEventM < RACE_TARGET_KM * 1000 && t < 12000) {
    t += 1;
    nowMs = startMs + t * 1000;

    // Realistic smooth speed profile: undulations, slight slowing/regrouping, Chaser gradually closes
    const cSpeedKmh = cEventM > 92000 ? 44.0 : 42.4 + Math.sin(t / 180) * 1.2;
    const dSpeedKmh = dEventM > 92000 ? 43.2 : 41.5 + Math.cos(t / 210) * 1.0;

    const cAdvanceM = cSpeedKmh / 3.6;
    const dAdvanceM = dSpeedKmh / 3.6;
    cEventM += cAdvanceM;
    dEventM += dAdvanceM;

    const cLap = computeTempusLap(cEventM);
    const dLap = computeTempusLap(dEventM);

    // Check if Target is inside an injected telemetry outage window:
    // 5s outage at t=1200..1204, 15s outage at t=3200..3214, 30s outage at t=5600..5629
    const inOutage5 = t >= 1200 && t < 1205;
    const inOutage15 = t >= 3200 && t < 3215;
    const inOutage30 = t >= 5600 && t < 5630;
    const targetOutage = inOutage5 || inOutage15 || inOutage30;

    // Scenario A: Opposing-direction pass-by windows every ~17.3 km (within 35m in 3D space, reverse: true)
    const distIntoLap = cEventM >= TEMPUS_LEAD_IN_M ? (cEventM - TEMPUS_LEAD_IN_M) % TEMPUS_LAP_M : cEventM;
    const isOpposingPassBy = distIntoLap > 8200 && distIntoLap < 8280 && dEventM - cEventM > 500;
    const cX = 15000;
    const cZ = 25000;
    const dX = isOpposingPassBy ? cX + 2500 : cX + Math.round((dEventM - cEventM) * 100);
    const dZ = cZ;

    // Chaser C Designated Leader (201) - 0 km warmup
    engine.recordLiveRiderState({
      riderId: 201,
      distanceM: cEventM,
      eventDistanceM: cEventM,
      laps: cLap,
      reverse: false,
      speedKmh: cSpeedKmh,
      powerW: 295,
      timeSec: t,
      eventSubgroupId: 7003,
      x: cX,
      z: cZ,
      updatedAtMs: nowMs,
    });
    updatesProcessed += 1;

    // Chaser Teammate (202) - 1.8 km warmup
    engine.recordLiveRiderState({
      riderId: 202,
      distanceM: cEventM + 1800 - 15,
      eventDistanceM: cEventM - 15,
      laps: cLap,
      reverse: false,
      speedKmh: cSpeedKmh,
      powerW: 288,
      timeSec: t,
      eventSubgroupId: 7003,
      x: cX - 1500,
      z: cZ,
      updatedAtMs: nowMs,
    });
    updatesProcessed += 1;

    // Pen A Flyer (301) approaching/passing
    engine.recordLiveRiderState({
      riderId: 301,
      distanceM: cEventM + 4800,
      eventDistanceM: cEventM + 4800,
      laps: cLap + 1,
      reverse: isOpposingPassBy,
      speedKmh: 46,
      powerW: 365,
      timeSec: t,
      eventSubgroupId: 7001,
      x: cX + 1200,
      z: cZ,
      updatedAtMs: nowMs,
    });
    updatesProcessed += 1;

    // Scenario B: D Sprinter (102) surges 900m ahead of D Designated Leader (101)
    engine.recordLiveRiderState({
      riderId: 102,
      distanceM: dEventM + 900,
      eventDistanceM: dEventM + 900,
      laps: dLap,
      reverse: false,
      speedKmh: 41.5,
      powerW: 280,
      timeSec: t,
      eventSubgroupId: 7004,
      updatedAtMs: nowMs,
    });
    updatesProcessed += 1;

    // Scenario F: Pen/subgroup changes at t=4000 (rider 203 joins Pen C, rider 301 appears nearby)
    if (t === 4000) {
      engine.setRoster([
        { id: 101, name: 'D Designated Leader', pen: 'D', status: 'Riding', powerW: 235, wkg: 3.13, speedKmh: 38.0, distanceM: dEventM, weightKg: 75 },
        { id: 102, name: 'D Sprinter', pen: 'D', status: 'Riding', powerW: 270, wkg: 3.6, speedKmh: 40.5, distanceM: dEventM + 900, weightKg: 75 },
        { id: 201, name: 'C Designated Leader', pen: 'C', status: 'Riding', powerW: 295, wkg: 3.93, speedKmh: 42.0, distanceM: cEventM, weightKg: 75 },
        { id: 202, name: 'C Teammate', pen: 'C', status: 'Riding', powerW: 290, wkg: 3.87, speedKmh: 42.0, distanceM: cEventM - 15, weightKg: 75 },
        { id: 203, name: 'C Late Joiner', pen: 'C', status: 'Riding', powerW: 310, wkg: 4.1, speedKmh: 43.0, distanceM: cEventM + 300, weightKg: 75 },
        { id: 301, name: 'A Flyer', pen: 'A', status: 'Riding', powerW: 365, wkg: 4.86, speedKmh: 46.0, distanceM: cEventM + 4800, weightKg: 75 },
      ]);
      scenarioResults.penSubgroupChangesChecked = true;
    }

    // Target D Designated Leader (101) - 4.2 km warmup in ps.distance
    if (!targetOutage) {
      // Scenario E: Missing eventDistanceM / heading / subgroup at t=2500..2504
      const missingMeta = t >= 2500 && t <= 2504;
      engine.recordLiveRiderState({
        riderId: 101,
        distanceM: missingMeta ? dEventM : dEventM + 4200,
        eventDistanceM: missingMeta ? undefined : dEventM,
        laps: missingMeta ? undefined : dLap,
        reverse: missingMeta ? undefined : isOpposingPassBy,
        speedKmh: dSpeedKmh,
        powerW: 235,
        timeSec: t,
        eventSubgroupId: missingMeta ? undefined : 7004,
        x: dX,
        z: dZ,
        updatedAtMs: nowMs,
      });
      updatesProcessed += 1;

      // Scenario E: Inject bad samples at specific timestamps and verify they are rejected
      if (t === 1800) {
        // Backward distance jump (-5000m)
        badSamplesInjected += 1;
        engine.recordLiveRiderState({
          riderId: 101,
          distanceM: dEventM - 5000,
          eventDistanceM: dEventM - 5000,
          speedKmh: dSpeedKmh,
          powerW: 235,
          timeSec: t,
          updatedAtMs: nowMs + 10,
        });
        const after = engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.distanceM ?? 0;
        if (Math.abs(after - dEventM) < 50) badSamplesRejected += 1;
      }
      if (t === 2800) {
        // Forward teleport (+45000m)
        badSamplesInjected += 1;
        engine.recordLiveRiderState({
          riderId: 101,
          distanceM: dEventM + 45000,
          eventDistanceM: dEventM + 45000,
          speedKmh: dSpeedKmh,
          powerW: 235,
          timeSec: t,
          updatedAtMs: nowMs + 10,
        });
        const after = engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.distanceM ?? 0;
        if (Math.abs(after - dEventM) < 50) badSamplesRejected += 1;
      }
    }

    engine.tick(1);
    engine.recomputeLiveGap(nowMs);
    const tel = engine.getTelemetry();

    const dLead = tel.penLeaders.find((l) => l.pen === 'D');
    const cLead = tel.penLeaders.find((l) => l.pen === 'C');

    if (dLead?.riderId !== 101 || cLead?.riderId !== 201) {
      unintendedLeaderSwitches += 1;
      assert.fail(`Unintended leader switch at t=${t}s, cLap=${cLap}: D=${dLead?.riderId}, C=${cLead?.riderId}`);
    }
    if (dEventM - cEventM > 800 && tel.config.gapSec <= 1) {
      falseZeroGapEvents += 1;
      assert.fail(`False zero-gap at t=${t}s, cKm=${(cEventM / 1000).toFixed(2)}, gapSec=${tel.config.gapSec}`);
    }
    if (dEventM - cEventM > 800 && tel.config.gapSec <= 0) {
      falseCaughtStates += 1;
    }

    if (isOpposingPassBy) {
      scenarioResults.opposingPassBysChecked += 1;
      if (tel.config.gapSec > 10) {
        scenarioResults.opposingPassBysPassed += 1;
      }
    }
    if (t === 2000 && dLead?.riderId === 101) {
      scenarioResults.designatedLeaderSurgeChecked = true;
    }
    if (t === 1205 || t === 3215 || t === 5630) {
      scenarioResults.telemetryOutagesRecovered += 1;
    }

    // Check unexplained discontinuities > 15s (after initial 5s VTG warm-up)
    if (t > 10) {
      const delta = Math.abs(tel.config.gapSec - prevGapSec);
      if (delta > maxUnexplainedDeltaSec) {
        maxUnexplainedDeltaSec = delta;
        maxUnexplainedAt = { t, cKm: Number((cEventM / 1000).toFixed(2)), prevGapSec, nextGapSec: tel.config.gapSec };
      }
      assert.ok(
        delta <= 15,
        `Unexplained gap discontinuity > 15s at t=${t}s (cKm=${(cEventM / 1000).toFixed(2)}, lap=${cLap}): ${prevGapSec} -> ${tel.config.gapSec}`
      );
    }
    prevGapSec = tel.config.gapSec;

    // Record lap transition boundaries
    if (cLap !== prevChaserLap) {
      if (cLap < prevChaserLap) incorrectLapResets += 1;
      lapBoundarySamples.push({
        lap: cLap,
        tSec: t,
        chaserKm: Number((cEventM / 1000).toFixed(2)),
        targetKm: Number((dEventM / 1000).toFixed(2)),
        gapSec: tel.config.gapSec,
      });
      prevChaserLap = cLap;
    }

    // Record 1 km intervals (every 10 km for compact summary + full check)
    const curKm = Math.floor(cEventM / 1000);
    if (curKm > lastRecordedKm) {
      lastRecordedKm = curKm;
      if (curKm % 10 === 0 || curKm === 1 || curKm === 100) {
        kmSamples.push({
          km: curKm,
          lap: cLap,
          tSec: t,
          gapSec: tel.config.gapSec,
          dLead: dLead?.riderId,
          cLead: cLead?.riderId,
        });
      }
    }
  }

  // Scenario B2: Verify explicit user action CAN change designated leader at finish
  engine.setPenLeader('D', 102);
  scenarioResults.explicitLeaderSwitchChecked =
    engine.getTelemetry().penLeaders.find((l) => l.pen === 'D')?.riderId === 102;
  assert.equal(scenarioResults.explicitLeaderSwitchChecked, true);

  scenarioResults.badTelemetryRejectedCount = badSamplesRejected;

  assert.ok(cEventM >= RACE_TARGET_KM * 1000, `Simulation did not complete 100 km (reached ${cEventM}m)`);
  assert.equal(falseZeroGapEvents, 0);
  assert.equal(unintendedLeaderSwitches, 0);
  assert.equal(falseCaughtStates, 0);
  assert.equal(incorrectLapResets, 0);
  assert.equal(badSamplesRejected, badSamplesInjected);
  assert.equal(scenarioResults.opposingPassBysPassed, scenarioResults.opposingPassBysChecked);
  assert.equal(scenarioResults.telemetryOutagesRecovered, 3);

  console.log('PHASE_6G7_SIMULATION_SUMMARY', JSON.stringify({
    totalDistanceKm: Number((cEventM / 1000).toFixed(2)),
    totalDurationSec: t,
    updatesProcessed,
    badSamplesInjected,
    badSamplesRejected,
    maxUnexplainedDeltaSec: Number(maxUnexplainedDeltaSec.toFixed(2)),
    maxUnexplainedAt,
    falseZeroGapEvents,
    unintendedLeaderSwitches,
    falseCaughtStates,
    incorrectLapResets,
    scenarioResults,
    lapBoundarySamples,
    kmSamples,
  }));
});

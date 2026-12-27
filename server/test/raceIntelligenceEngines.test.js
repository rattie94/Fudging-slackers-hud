import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PenIntelligenceEngine } from '../dist/intelligence/penIntelligenceEngine.js';
import { ThreatEngine } from '../dist/intelligence/threatEngine.js';
import { BreakawayEngine } from '../dist/intelligence/breakawayEngine.js';
import { PerformanceFadingEngine } from '../dist/intelligence/performanceFadingEngine.js';
import {
  LadderIntelligenceEngine,
  parseLadderStandingsCsv,
  parseLadderStandingsJson,
} from '../dist/intelligence/ladderIntelligenceEngine.js';
import { TacticalRecommendationEngine } from '../dist/intelligence/tacticalRecommendationEngine.js';
import { UniversalRaceIntelligenceOrchestrator } from '../dist/intelligence/universalRaceIntelligenceOrchestrator.js';
import { ChaseEngine } from '../dist/chase/engine.js';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { HostCapabilityBroker } from '../dist/plugins/capabilityBroker.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// ---------------------------------------------------------------------------
// 1. Pen Intelligence Engine
// ---------------------------------------------------------------------------

test('PenIntelligenceEngine tracks REGISTERED, VISIBLE, TRACKED, UNAVAILABLE, incomplete lists, duplicates, and event/pen changes', () => {
  const engine = new PenIntelligenceEngine({ trackedMinSamples: 3, staleThresholdMs: 10_000 });
  const entrants = {
    eventId: 1001,
    subgroupId: 10,
    pen: 'B',
    retrievalStatus: 'partial',
    isComplete: false,
    truncated: true,
    totalKnownEntrants: 3,
    expectedEntrantCount: 25,
    fetchedAtMs: 1000,
    entrants: [
      { athleteId: 1, fullName: 'Rider One', eventId: 1001, subgroupId: 10, pen: 'B', weightKg: 70 },
      { athleteId: 2, fullName: 'Rider Two', eventId: 1001, subgroupId: 10, pen: 'B', weightKg: null },
      { athleteId: 3, fullName: 'Rider Three', eventId: 1001, subgroupId: 10, pen: 'B', weightKg: 75 },
      { athleteId: 2, fullName: 'Rider Two Dup', eventId: 1001, subgroupId: 10, pen: 'B', weightKg: null },
    ],
  };

  // Before live telemetry: all 3 unique entrants are REGISTERED, duplicate dropped
  const pre = engine.update({
    nowMs: 2000,
    telemetryTimestampMs: null,
    penEntrants: entrants,
    nearby: [],
    groups: [],
  });
  assert.equal(pre.duplicateEntrantsDropped, 1);
  assert.equal(pre.truncated, true);
  assert.equal(pre.isComplete, false);
  assert.equal(pre.countsByStatus.REGISTERED, 3);
  assert.ok(pre.warnings.some((w) => w.includes('truncated')));

  // Tick 1..3 with Rider 1 & 2 live, Rider 3 outside bubble (UNAVAILABLE)
  for (let i = 0; i < 3; i += 1) {
    const ts = 3000 + i * 1000;
    const snap = engine.update({
      nowMs: ts,
      telemetryTimestampMs: ts,
      penEntrants: entrants,
      nearby: [
        { athleteId: 1, fullName: 'Rider One', pen: 'B', gapSec: 0, speedKmh: 42, powerW: 280, wkg: 4.0, heartrate: 165, distanceKm: 5, isWatching: true },
        { athleteId: 2, fullName: 'Rider Two', pen: 'B', gapSec: -3, speedKmh: 43, powerW: 310, wkg: null, heartrate: 170, distanceKm: 5.03, isWatching: false },
      ],
      groups: [],
    });
    if (i === 0) {
      assert.equal(snap.countsByStatus.VISIBLE, 2);
      assert.equal(snap.countsByStatus.UNAVAILABLE, 1);
    }
    if (i === 2) {
      assert.equal(snap.countsByStatus.TRACKED, 2);
      assert.equal(snap.countsByStatus.UNAVAILABLE, 1);
      const r3 = snap.riders.find((r) => r.athleteId === 3);
      assert.equal(r3?.availabilityStatus, 'UNAVAILABLE');
      assert.equal(r3?.observedPowerW, null);
      const r2 = snap.riders.find((r) => r.athleteId === 2);
      assert.equal(r2?.weightKg, null);
      assert.equal(r2?.observedWkg, null);
    }
  }

  // Stale telemetry (>10s old) marks previously live riders UNAVAILABLE (and never-seen entrant remains REGISTERED)
  const staleSnap = engine.update({
    nowMs: 25_000,
    telemetryTimestampMs: 5000,
    penEntrants: entrants,
    nearby: [],
    groups: [],
  });
  assert.equal(staleSnap.countsByStatus.UNAVAILABLE, 2);
  assert.equal(staleSnap.countsByStatus.REGISTERED, 1);
  assert.ok(staleSnap.warnings.some((w) => w.includes('stale')));

  // Event change resets prior riders cleanly
  const nextEventSnap = engine.update({
    nowMs: 26_000,
    telemetryTimestampMs: 26_000,
    penEntrants: { ...entrants, eventId: 2002, entrants: [{ athleteId: 99, fullName: 'New Event Rider', eventId: 2002, subgroupId: 20, pen: 'A', weightKg: 68 }] },
    nearby: [],
    groups: [],
  });
  assert.equal(nextEventSnap.riders.length, 1);
  assert.equal(nextEventSnap.riders[0].athleteId, 99);
});

// ---------------------------------------------------------------------------
// 2. Threat Engine
// ---------------------------------------------------------------------------

test('ThreatEngine scores bands, withholds UNAVAILABLE riders, tracks surges/baselines, and deduplicates band alerts', () => {
  const penEngine = new PenIntelligenceEngine({ trackedMinSamples: 2 });
  const threatEngine = new ThreatEngine({ alertCooldownMs: 30_000 });
  const event = {
    eventId: 10,
    name: 'Crit',
    rawEventType: 'RACE',
    inferredFormat: 'scratch_crit',
    formatConfidence: 'HIGH',
    selectedPen: 'B',
    routeName: 'Crit City',
    totalKm: 15,
    remainingKm: 1.2,
  };
  const entrants = {
    eventId: 10,
    subgroupId: 1,
    pen: 'B',
    retrievalStatus: 'ready',
    isComplete: true,
    truncated: false,
    totalKnownEntrants: 3,
    expectedEntrantCount: 3,
    fetchedAtMs: 1000,
    entrants: [
      { athleteId: 1, fullName: 'Me', eventId: 10, subgroupId: 1, pen: 'B', weightKg: 70 },
      { athleteId: 2, fullName: 'Sprinter', eventId: 10, subgroupId: 1, pen: 'B', weightKg: 70 },
      { athleteId: 3, fullName: 'Missing Rider', eventId: 10, subgroupId: 1, pen: 'B', weightKg: 70 },
    ],
  };

  // Build baseline for Rider 2 at 240W, then surge repeatedly to 580W
  for (let i = 0; i < 4; i += 1) {
    const ts = 2000 + i * 2000;
    penEngine.update({
      nowMs: ts,
      telemetryTimestampMs: ts,
      penEntrants: entrants,
      nearby: [
        { athleteId: 1, fullName: 'Me', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 240, wkg: 3.4, heartrate: 160, distanceKm: 13.8, isWatching: true },
        { athleteId: 2, fullName: 'Sprinter', pen: 'B', gapSec: -3, speedKmh: 40, powerW: 240, wkg: 3.4, heartrate: 160, distanceKm: 13.83, isWatching: false },
      ],
      groups: [],
    });
  }

  // Surge 1 at t=12000
  const p1 = penEngine.update({
    nowMs: 12_000,
    telemetryTimestampMs: 12_000,
    penEntrants: entrants,
    nearby: [
      { athleteId: 1, fullName: 'Me', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 240, wkg: 3.4, heartrate: 160, distanceKm: 13.9, isWatching: true },
      { athleteId: 2, fullName: 'Sprinter', pen: 'B', gapSec: -4, speedKmh: 46, powerW: 560, wkg: 8.0, heartrate: 175, distanceKm: 13.95, isWatching: false },
    ],
    groups: [],
  });
  const t1 = threatEngine.evaluate({
    nowMs: 12_000,
    penSnapshot: p1,
    getSamples: (id) => penEngine.getRiderSamples(id),
    event,
  });

  const r2 = t1.assessments.find((a) => a.athleteId === 2);
  const r3 = t1.assessments.find((a) => a.athleteId === 3);
  assert.ok(r2 && r2.score !== null && r2.score >= 60);
  assert.ok(r2.band === 'HIGH' || r2.band === 'CRITICAL');
  assert.equal(r2.bandChanged, true);
  assert.ok(r2.supportingEvidence.length > 0);
  assert.equal(r3?.score, null);
  assert.equal(r3?.confidence, 'UNAVAILABLE');

  // Immediate re-evaluation within cooldown should not emit duplicate bandTransition
  const t2 = threatEngine.evaluate({
    nowMs: 13_000,
    penSnapshot: p1,
    getSamples: (id) => penEngine.getRiderSamples(id),
    event,
  });
  assert.equal(t2.bandTransitions.length, 0);
});

// ---------------------------------------------------------------------------
// 3. Breakaway Engine
// ---------------------------------------------------------------------------

test('BreakawayEngine distinguishes isolated spikes, forming/established breakaways, chase forming, caught, and stale UNKNOWN', () => {
  const penEngine = new PenIntelligenceEngine({ trackedMinSamples: 1 });
  const breakEngine = new BreakawayEngine({
    spikeWindowMs: 8000,
    formingDurationMs: 10_000,
    establishedDurationMs: 25_000,
    minBreakGapSec: 5,
  });

  const makePen = (ts, attackerPower, attackerWkg, attackerGap) =>
    penEngine.update({
      nowMs: ts,
      telemetryTimestampMs: ts,
      penEntrants: null,
      nearby: [
        { athleteId: 1, fullName: 'Me', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 250, wkg: 3.5, heartrate: 160, distanceKm: 5, isWatching: true },
        { athleteId: 2, fullName: 'Attacker', pen: 'B', gapSec: attackerGap, speedKmh: 45, powerW: attackerPower, wkg: attackerWkg, heartrate: 175, distanceKm: 5.05, isWatching: false },
      ],
      groups: [
        { id: 'g1', label: 'Break', pen: 'B', gapSec: attackerGap, intervalSec: Math.abs(attackerGap), riders: 1, avgWkg: attackerWkg, speedKmh: 45, isWatchingGroup: false },
        { id: 'g2', label: 'Pack', pen: 'B', gapSec: 0, intervalSec: Math.abs(attackerGap), riders: 20, avgWkg: 3.5, speedKmh: 40, isWatchingGroup: true },
      ],
    });

  // Isolated spike (<8s, no gap): NO_ATTACK
  const s1 = breakEngine.update({ nowMs: 1000, telemetryTimestampMs: 1000, penSnapshot: makePen(1000, 500, 6.8, -1), groups: [], event: null });
  assert.equal(s1.state, 'NO_ATTACK');

  // Gap opens to 6s at t=5000 -> ATTACK_DETECTED
  const s2 = breakEngine.update({
    nowMs: 5000,
    telemetryTimestampMs: 5000,
    penSnapshot: makePen(5000, 420, 5.8, -6),
    groups: [
      { id: 'g1', label: 'Break', pen: 'B', gapSec: -6, intervalSec: 6, riders: 1, avgWkg: 5.8, speedKmh: 45, isWatchingGroup: false },
      { id: 'g2', label: 'Pack', pen: 'B', gapSec: 0, intervalSec: 6, riders: 20, avgWkg: 3.5, speedKmh: 40, isWatchingGroup: true },
    ],
    event: null,
  });
  assert.equal(s2.state, 'ATTACK_DETECTED');
  assert.equal(s2.estimatedCatchSec, null);

  // Forming at t=15000 with 12s gap
  const s3 = breakEngine.update({
    nowMs: 15_000,
    telemetryTimestampMs: 15_000,
    penSnapshot: makePen(15_000, 380, 5.2, -12),
    groups: [
      { id: 'g1', label: 'Break', pen: 'B', gapSec: -12, intervalSec: 12, riders: 1, avgWkg: 5.2, speedKmh: 44, isWatchingGroup: false },
      { id: 'g2', label: 'Pack', pen: 'B', gapSec: 0, intervalSec: 12, riders: 20, avgWkg: 3.5, speedKmh: 41, isWatchingGroup: true },
    ],
    event: null,
  });
  assert.equal(s3.state, 'BREAKAWAY_FORMING');

  // Established at t=30000 with 15s gap
  const s4 = breakEngine.update({
    nowMs: 30_000,
    telemetryTimestampMs: 30_000,
    penSnapshot: makePen(30_000, 360, 4.9, -15),
    groups: [
      { id: 'g1', label: 'Break', pen: 'B', gapSec: -15, intervalSec: 15, riders: 1, avgWkg: 4.9, speedKmh: 43, isWatchingGroup: false },
      { id: 'g2', label: 'Pack', pen: 'B', gapSec: 0, intervalSec: 15, riders: 20, avgWkg: 3.8, speedKmh: 42, isWatchingGroup: true },
    ],
    event: null,
  });
  assert.equal(s4.state, 'BREAKAWAY_ESTABLISHED');

  // Chase closing fast at t=60000 (gap drops to 6s) -> CHASE_FORMING with catch estimate
  const s5 = breakEngine.update({
    nowMs: 60_000,
    telemetryTimestampMs: 60_000,
    penSnapshot: makePen(60_000, 310, 4.2, -6),
    groups: [
      { id: 'g1', label: 'Break', pen: 'B', gapSec: -6, intervalSec: 6, riders: 1, avgWkg: 4.2, speedKmh: 41, isWatchingGroup: false },
      { id: 'g2', label: 'Pack', pen: 'B', gapSec: 0, intervalSec: 6, riders: 20, avgWkg: 4.5, speedKmh: 45, isWatchingGroup: true },
    ],
    event: null,
  });
  assert.equal(s5.state, 'CHASE_FORMING');
  assert.ok(s5.estimatedCatchSec !== null && s5.estimatedCatchSec > 0);

  // Caught at t=75000 (gap 0)
  const s6 = breakEngine.update({
    nowMs: 75_000,
    telemetryTimestampMs: 75_000,
    penSnapshot: makePen(75_000, 260, 3.6, 0),
    groups: [{ id: 'g2', label: 'Pack', pen: 'B', gapSec: 0, intervalSec: 0, riders: 21, avgWkg: 3.6, speedKmh: 41, isWatchingGroup: true }],
    event: null,
  });
  assert.equal(s6.state, 'CHASE_CAUGHT');

  // Stale telemetry returns UNKNOWN
  const sStale = breakEngine.update({
    nowMs: 120_000,
    telemetryTimestampMs: 75_000,
    penSnapshot: s6 ? makePen(75_000, 260, 3.6, 0) : makePen(75_000, 260, 3.6, 0),
    groups: [],
    event: null,
  });
  assert.equal(sStale.state, 'UNKNOWN');
  assert.equal(sStale.estimatedCatchSec, null);
});

// ---------------------------------------------------------------------------
// 4. Performance Fading Engine
// ---------------------------------------------------------------------------

test('PerformanceFadingEngine enforces 180s minimum window, detects stable vs fading output, and avoids medical claims', () => {
  const penEngine = new PenIntelligenceEngine({ trackedMinSamples: 2, maxHistoryPerRider: 240 });
  const fadingEngine = new PerformanceFadingEngine({ minObservationWindowSec: 180 });

  // < 180s -> INSUFFICIENT_DATA
  for (let t = 0; t <= 90; t += 15) {
    const ts = 10_000 + t * 1000;
    penEngine.update({
      nowMs: ts,
      telemetryTimestampMs: ts,
      penEntrants: null,
      nearby: [{ athleteId: 5, fullName: 'Steady', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 300, wkg: 4.2, heartrate: 165, distanceKm: t * 0.01, isWatching: false }],
      groups: [],
    });
  }
  const shortSnap = penEngine.update({
    nowMs: 100_000,
    telemetryTimestampMs: 100_000,
    penEntrants: null,
    nearby: [{ athleteId: 5, fullName: 'Steady', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 300, wkg: 4.2, heartrate: 165, distanceKm: 1.0, isWatching: false }],
    groups: [],
  });
  const shortRes = fadingEngine.evaluate({ nowMs: 100_000, penSnapshot: shortSnap, getSamples: (id) => penEngine.getRiderSamples(id) });
  assert.equal(shortRes.assessments[0].label, 'INSUFFICIENT_DATA');

  // Extend Steady to 210s at 295-305W -> NO_CLEAR_DECLINE
  // And add Fading Rider: 320W + surges for 140s, then drops to 230W & +8s gap for 70s
  for (let t = 0; t <= 210; t += 15) {
    const ts = 200_000 + t * 1000;
    const isLate = t >= 140;
    const fadePower = isLate ? 230 : t === 45 || t === 90 ? 440 : 320;
    const fadeWkg = Number((fadePower / 75).toFixed(2));
    const fadeGap = isLate ? 8 : 0;
    penEngine.update({
      nowMs: ts,
      telemetryTimestampMs: ts,
      penEntrants: null,
      nearby: [
        { athleteId: 5, fullName: 'Steady', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 300, wkg: 4.2, heartrate: 165, distanceKm: 2, isWatching: false },
        { athleteId: 6, fullName: 'Fading', pen: 'B', gapSec: fadeGap, speedKmh: isLate ? 36 : 41, powerW: fadePower, wkg: fadeWkg, heartrate: 178, distanceKm: 2, isWatching: false },
      ],
      groups: [],
    });
  }

  const longSnap = penEngine.update({
    nowMs: 410_000,
    telemetryTimestampMs: 410_000,
    penEntrants: null,
    nearby: [
      { athleteId: 5, fullName: 'Steady', pen: 'B', gapSec: 0, speedKmh: 40, powerW: 300, wkg: 4.2, heartrate: 165, distanceKm: 3, isWatching: false },
      { athleteId: 6, fullName: 'Fading', pen: 'B', gapSec: 9, speedKmh: 36, powerW: 225, wkg: 3.0, heartrate: 178, distanceKm: 2.9, isWatching: false },
    ],
    groups: [],
  });
  const longRes = fadingEngine.evaluate({ nowMs: 410_000, penSnapshot: longSnap, getSamples: (id) => penEngine.getRiderSamples(id) });
  const steady = longRes.assessments.find((a) => a.athleteId === 5);
  const fading = longRes.assessments.find((a) => a.athleteId === 6);
  assert.equal(steady?.label, 'NO_CLEAR_DECLINE');
  assert.equal(fading?.label, 'PERFORMANCE_FADING');
  assert.ok(fading?.limitations.some((l) => l.includes('does not diagnose')));
});

// ---------------------------------------------------------------------------
// 5. Ladder Intelligence Engine
// ---------------------------------------------------------------------------

test('LadderIntelligenceEngine validates JSON/CSV imports, handles unavailable standings, and separates calculated projections', () => {
  const penEngine = new PenIntelligenceEngine({ trackedMinSamples: 1 });
  const ladderEngine = new LadderIntelligenceEngine();

  const penSnap = penEngine.update({
    nowMs: 5000,
    telemetryTimestampMs: 5000,
    penEntrants: null,
    nearby: [
      { athleteId: 1, fullName: 'My Team', pen: 'B', gapSec: 0, speedKmh: 42, powerW: 300, wkg: 4.1, heartrate: 165, distanceKm: 4, isWatching: true },
      { athleteId: 22, fullName: 'Rival Rider', pen: 'B', gapSec: -6, speedKmh: 43, powerW: 320, wkg: 4.4, heartrate: 172, distanceKm: 4.05, isWatching: false },
    ],
    groups: [],
  });

  // Unavailable standings
  const emptyCtx = ladderEngine.evaluate({ nowMs: 5000, penSnapshot: penSnap });
  assert.equal(emptyCtx.available, false);
  assert.equal(emptyCtx.standingsSource, 'UNAVAILABLE');
  assert.ok(emptyCtx.warnings.some((w) => w.includes('do not represent ladder rankings')));

  // Invalid JSON & CSV
  assert.equal(parseLadderStandingsJson('{bad').ok, false);
  assert.equal(parseLadderStandingsCsv('rank,points\n1,10', { competitionName: 'C', division: 'D', season: 'S1', round: 1 }).ok, false);

  // Valid CSV import
  const csvParsed = parseLadderStandingsCsv(
    [
      'rank,competitorId,competitorName,athleteId,points,wins,losses,isUserOrTeam,isDirectRival',
      '1,t1,Top Squad,11,30,5,0,false,false',
      '2,t2,Rival Squad,22,27,4,1,false,true',
      '3,t3,My Squad,1,24,4,1,true,false',
      '4,t4,Bottom Squad,44,12,1,4,false,false',
    ].join('\n'),
    {
      competitionName: 'Club Ladder',
      division: 'Div 2',
      season: 'Winter',
      round: 6,
      source: 'IMPORTED',
      promotionCutoffRank: 2,
      relegationCutoffRank: 4,
    }
  );
  assert.equal(csvParsed.ok, true);
  ladderEngine.setStandings(csvParsed.data);

  const ctx = ladderEngine.evaluate({ nowMs: 5000, penSnapshot: penSnap });
  assert.equal(ctx.available, true);
  assert.equal(ctx.standingsSource, 'IMPORTED');
  assert.equal(ctx.projectionSource, 'CALCULATED');
  assert.equal(ctx.currentRank, 3);
  assert.equal(ctx.pointsToPromotion, 3);
  assert.equal(ctx.pointsAboveRelegation, 12);
  assert.equal(ctx.directRivals.length, 1);
  assert.equal(ctx.directRivals[0].liveGapSec, -6);
  assert.ok(ctx.tacticalContexts.some((c) => c.context === 'FOLLOW_RIVAL'));
});

// ---------------------------------------------------------------------------
// 6. Tactical Recommendation Engine
// ---------------------------------------------------------------------------

test('TacticalRecommendationEngine produces format-specific, priority-ordered, conflict-aware, deduplicated recommendations', () => {
  const tactical = new TacticalRecommendationEngine({ dedupCooldownMs: 20_000, defaultExpiryMs: 30_000 });
  const basePen = {
    timestampMs: 1000,
    eventId: 1,
    subgroupId: 1,
    pen: 'B',
    retrievalStatus: 'ready',
    isComplete: true,
    truncated: false,
    totalKnownEntrants: 1,
    expectedEntrantCount: 1,
    countsByStatus: { REGISTERED: 0, VISIBLE: 0, TRACKED: 1, UNAVAILABLE: 0 },
    duplicateEntrantsDropped: 0,
    riders: [
      {
        athleteId: 1,
        displayName: 'Me',
        eventId: 1,
        subgroupId: 1,
        pen: 'B',
        registered: true,
        availabilityStatus: 'TRACKED',
        telemetryTimestampMs: 1000,
        freshnessMs: 0,
        isStale: false,
        weightKg: 70,
        observedPowerW: 200,
        observedWkg: 2.86,
        observedSpeedKmh: 38,
        gapSec: 0,
        groupId: 'g1',
        groupLabel: 'Pack',
        observedBaselinePowerW: 280,
        observedBaselineWkg: 4.0,
        observedPeak5sPowerW: 220,
        observedSustainedPowerW: 210,
        sampleCount: 30,
        observationSpanSec: 200,
        isWatching: true,
      },
    ],
    warnings: [],
  };

  // Both SAVE_ENERGY (from fading) and FOLLOW_ATTACK (from breakaway) active -> conflict flagged!
  const snap = tactical.evaluate({
    nowMs: 1000,
    event: {
      eventId: 1,
      name: 'Crit',
      rawEventType: 'RACE',
      inferredFormat: 'scratch_crit',
      formatConfidence: 'HIGH',
      selectedPen: 'B',
      routeName: 'Crit City',
      totalKm: 20,
      remainingKm: 1.0,
    },
    pen: basePen,
    threat: { timestampMs: 1000, thresholds: { moderateMin: 35, highMin: 60, criticalMin: 80 }, assessedCount: 0, unavailableCount: 0, assessments: [], bandTransitions: [] },
    breakaway: {
      timestampMs: 1000,
      state: 'ATTACK_DETECTED',
      detectedAttackers: [{ athleteId: 9, displayName: 'Attacker', gapSec: -6, powerW: 450, wkg: 6.2, speedKmh: 46 }],
      breakawayRiders: [],
      chaseGroup: null,
      gapSec: 6,
      gapTrendSecPerMin: 5,
      durationSec: 10,
      confidence: 'HIGH',
      supportingObservations: ['Attack opening a 6s gap.'],
      lastUpdateMs: 1000,
      estimatedCatchSec: null,
      catchEstimateReason: null,
    },
    fading: {
      timestampMs: 1000,
      minObservationWindowSec: 180,
      assessments: [
        {
          athleteId: 1,
          displayName: 'Me',
          label: 'PERFORMANCE_FADING',
          confidence: 'HIGH',
          observationWindowSec: 200,
          requiredMinWindowSec: 180,
          observedEvidence: ['Power declined 28%.'],
          limitations: [],
          baselinePowerW: 280,
          recentPowerW: 200,
          powerDeltaPct: -28.6,
          baselineWkg: 4.0,
          recentWkg: 2.86,
          gapChangeSec: 2,
          calculatedAtMs: 1000,
        },
      ],
    },
    ladder: {
      timestampMs: 1000,
      available: false,
      standingsSource: 'UNAVAILABLE',
      projectionSource: 'UNAVAILABLE',
      competitionName: null,
      division: null,
      season: null,
      round: null,
      currentRank: null,
      currentPoints: null,
      wins: null,
      losses: null,
      promotionCutoffRank: null,
      relegationCutoffRank: null,
      pointsToPromotion: null,
      pointsAboveRelegation: null,
      previousResults: [],
      directRivals: [],
      adjacentCompetitors: [],
      projectedRankDelta: null,
      projectedPointsDelta: null,
      projectionBasis: null,
      tacticalContexts: [],
      warnings: [],
    },
  });

  assert.ok(snap.recommendations.length >= 2);
  assert.equal(snap.recommendations[0].priority, 'CRITICAL');
  assert.equal(snap.activeConflictCount, 1);
  assert.ok(snap.recommendations.some((r) => r.conflictNotice !== null));

  // Re-evaluating at t=2000 suppresses duplicates
  const snap2 = tactical.evaluate({
    nowMs: 2000,
    event: {
      eventId: 1,
      name: 'Crit',
      rawEventType: 'RACE',
      inferredFormat: 'scratch_crit',
      formatConfidence: 'HIGH',
      selectedPen: 'B',
      routeName: 'Crit City',
      totalKm: 20,
      remainingKm: 1.0,
    },
    pen: basePen,
    threat: { timestampMs: 2000, thresholds: { moderateMin: 35, highMin: 60, criticalMin: 80 }, assessedCount: 0, unavailableCount: 0, assessments: [], bandTransitions: [] },
    breakaway: {
      timestampMs: 2000,
      state: 'ATTACK_DETECTED',
      detectedAttackers: [{ athleteId: 9, displayName: 'Attacker', gapSec: -6, powerW: 450, wkg: 6.2, speedKmh: 46 }],
      breakawayRiders: [],
      chaseGroup: null,
      gapSec: 6,
      gapTrendSecPerMin: 5,
      durationSec: 11,
      confidence: 'HIGH',
      supportingObservations: ['Attack opening a 6s gap.'],
      lastUpdateMs: 2000,
      estimatedCatchSec: null,
      catchEstimateReason: null,
    },
    fading: { timestampMs: 2000, minObservationWindowSec: 180, assessments: [] },
    ladder: {
      timestampMs: 2000,
      available: false,
      standingsSource: 'UNAVAILABLE',
      projectionSource: 'UNAVAILABLE',
      competitionName: null,
      division: null,
      season: null,
      round: null,
      currentRank: null,
      currentPoints: null,
      wins: null,
      losses: null,
      promotionCutoffRank: null,
      relegationCutoffRank: null,
      pointsToPromotion: null,
      pointsAboveRelegation: null,
      previousResults: [],
      directRivals: [],
      adjacentCompetitors: [],
      projectedRankDelta: null,
      projectedPointsDelta: null,
      projectionBasis: null,
      tacticalContexts: [],
      warnings: [],
    },
  });
  assert.ok(snap2.suppressedDuplicateCount > 0);
});

// ---------------------------------------------------------------------------
// 7. Integration with Phase 6F.1 HostCapabilityBroker
// ---------------------------------------------------------------------------

test('UniversalRaceIntelligenceOrchestrator consumes Phase 6F.1 HostCapabilityBroker snapshots cleanly', async () => {
  const tmpDir = makeTempDir('fshud-6f3-int-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins'));
  const engine = new ChaseEngine();
  const broker = new HostCapabilityBroker(manager, store, engine);

  try {
    const srcDir = path.join(tmpDir, 'src-plugin');
    fs.mkdirSync(path.join(srcDir, 'ui'), { recursive: true });
    fs.writeFileSync(
      path.join(srcDir, 'fshud-plugin.json'),
      JSON.stringify({
        manifestVersion: 2,
        id: 'org.fshud.test-intel',
        name: 'Test Intel',
        description: 'Test',
        version: '1.0.0',
        apiVersion: '^2.0.0',
        author: 'Test',
        tier: 'sandboxed-ui',
        platforms: ['windows'],
        permissions: ['telemetry:watching', 'telemetry:nearby', 'telemetry:route', 'telemetry:event', 'telemetry:groups', 'telemetry:pen_entrants'],
        panels: [{ id: 'main', title: 'Main', dockLabel: 'Main', entry: 'ui/index.html', defaults: { title: 'Main', width: 400, height: 500, minW: 200, minH: 200, transparent: true } }],
        settings: [],
      }),
      'utf8'
    );
    fs.writeFileSync(path.join(srcDir, 'ui', 'index.html'), '<!doctype html><html><body>OK</body></html>', 'utf8');
    const packed = await packPluginDirectory(srcDir);
    assert.equal(packed.ok, true);
    const rec = await manager.installFromZipBuffer(packed.zipBuffer);
    for (const p of ['telemetry:watching', 'telemetry:nearby', 'telemetry:route', 'telemetry:event', 'telemetry:groups', 'telemetry:pen_entrants']) {
      store.grantPermission(rec.id, p);
    }
    await manager.enable(rec.id);

    engine.setActiveEventContext({
      eventId: 7788,
      name: 'WTRL TTT Test',
      rawEventType: 'TEAM_TIME_TRIAL',
      inferredFormat: 'ttt',
      formatConfidence: 'HIGH',
      classificationEvidence: 'eventType=TEAM_TIME_TRIAL',
      uncertaintyReason: null,
      scheduledStartIso: '2026-12-26T18:00:00.000Z',
      selectedPen: 'B',
      routeId: 101,
      routeName: 'Tempus Fugit',
      worldName: 'Watopia',
      distanceKm: 34.6,
      laps: 2,
      subgroups: [{ subgroupId: 778802, pen: 'B', startIso: '2026-12-26T18:00:00.000Z', delaySeconds: 0, entrantCount: 10 }],
      dataAvailability: { hasSubgroupStartTimes: true, hasDistance: true, hasEntrants: true },
    });

    const ctx = broker.createContext(rec.id, 'host');
    const telSnap = broker.getTelemetrySnapshot(ctx);
    const grpSnap = broker.getGroupsSnapshot(ctx);
    const penEntrants = broker.getPenEntrantsSummary(ctx);
    const evSummary = broker.getEventSummary(ctx);

    const orchestrator = new UniversalRaceIntelligenceOrchestrator();
    const out = orchestrator.update({
      nowMs: Date.now(),
      telemetryTimestampMs: telSnap.timestamp,
      event: evSummary
        ? {
            eventId: evSummary.eventId,
            name: evSummary.name,
            rawEventType: evSummary.rawEventType,
            inferredFormat: evSummary.inferredFormat,
            formatConfidence: evSummary.formatConfidence,
            selectedPen: evSummary.selectedPen,
            routeName: evSummary.routeName,
            totalKm: evSummary.distanceKm,
            remainingKm: telSnap.route?.remainingKm ?? null,
          }
        : null,
      penEntrants,
      nearby: telSnap.nearby ?? [],
      groups: grpSnap.groups,
    });

    assert.equal(out.eventId, 7788);
    assert.equal(out.raceFormat, 'ttt');
    assert.ok(out.tacticalRecommendations.recommendations.some((r) => r.category === 'SUPPORT_TEAMMATE'));
    // Ensure output is cleanly JSON-serialisable with no host secrets/handles
    const jsonStr = JSON.stringify(out);
    assert.equal(jsonStr.includes('hostToken'), false);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

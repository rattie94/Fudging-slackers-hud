import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildElevationRiderPool,
  computeElevationPinLayout,
  MAX_CLUSTER_MEMBERS,
} from '../src/utils/elevationPinLayout.ts';
import type { ChaseTelemetry } from '../src/types.ts';

function makeBaseTelemetry(
  liveRiders: ChaseTelemetry['nearby'],
  radarDots: NonNullable<ChaseTelemetry['peloton']>['radarDots'] = [],
  roster: ChaseTelemetry['roster'] = [],
  totalKm = 50,
  riddenKm = 25
): ChaseTelemetry {
  return {
    timestamp: Date.now(),
    source: 'simulator',
    connected: true,
    sourceLabel: 'Test',
    live: true,
    paused: false,
    config: {
      eventName: 'Test Race',
      totalKm,
      targetStartOffsetSec: 0,
      chaserStartOffsetSec: 0,
      chaseStartIso: null,
      paused: false,
      elapsedSec: 600,
      catDLead: 'D',
      catCLead: 'C',
      gapSec: 0,
      catchMarginKm: 0,
      powerW: 250,
      weightKg: 75,
      raceMode: 'scratch',
      manualPenLeaders: {},
    },
    derived: {
      racePhase: 'RACING',
      targetCountdownSec: null,
      chaserCountdownSec: null,
      chaserElapsedSec: 600,
      gapStatus: 'HOLDING',
      gapDistanceM: null,
      netTimeSec: 0,
      liveGapSource: 'net',
      targetSpeedKmh: 40,
      timeToCatchSec: null,
      distanceToCatchKm: null,
      powerNeededW: null,
      powerDeltaW: null,
      powerNeededWkg: null,
      atTheLineStatus: 'HOLDING',
      atTheLineGapSec: 0,
      kmToSpare: null,
      catchPredicted: false,
      progressPct: 50,
    },
    timingRows: [],
    watching: {
      id: 999,
      fullName: 'Me',
      weightKg: 75,
      pen: 'B',
      state: {
        power: 260,
        speed: 40,
        heartrate: 155,
        cadence: 90,
        draft: 15,
        distanceKm: riddenKm,
        elapsedSec: 600,
        grade: 0,
      },
    },
    nearby: liveRiders.slice(0, 15),
    peloton: {
      totalNearby: liveRiders.length,
      aheadCount: 40,
      behindCount: 45,
      groups: [],
      radarDots,
      trail: [],
      liveRiders,
    },
    route: {
      worldName: 'Watopia',
      routeName: 'Tempus Fugit',
      totalKm,
      riddenKm,
      climbingM: 200,
      currentAltM: 25,
      grade: 0,
      remainingKm: totalKm - riddenKm,
      progressPct: 50,
      elevationProfile: [
        { km: 0, alt: 10, grade: 0 },
        { km: riddenKm, alt: 25, grade: 0.5 },
        { km: totalKm, alt: 15, grade: -0.2 },
      ],
      segments: [],
      nextSprint: null,
      nextClimb: null,
    },
    roster,
    matchup: {
      riderAId: null,
      riderBId: null,
      riderAName: null,
      riderBName: null,
      gapSec: null,
      gapDistanceM: null,
    },
  } as unknown as ChaseTelemetry;
}

const defaultPins = {
  showTeamMembers: true,
  teamColor: '#f5b700',
  showMarkedRiders: true,
  markedColor: '#c084fc',
  showRobopacers: false,
  robopacerShowGap: false,
  showAllRiders: true,
  emphasizeRiders: false,
  emphasizeShowDistanceGap: false,
  emphasizeShowTimeGap: false,
  attackGlow: true,
  powerUpHalo: true,
};

test('Phase 6G.3A: realistic 87-rider Zwift pack (4 priority + 83 ordinary) produces multiple local clusters, never 1 giant [83] pill', () => {
  // Realistic Zwift UDP/peloton projection:
  // 80 liveRiders + 7 additional radarDots spread within -600m..+600m on a 50km route
  const liveRiders: ChaseTelemetry['nearby'] = [];
  const radarDots: NonNullable<ChaseTelemetry['peloton']>['radarDots'] = [];

  for (let i = 1; i <= 80; i += 1) {
    const gapMeters = i <= 40 ? -i * 12 : (i - 40) * 12; // -480m behind to +480m ahead
    const isTeam = i === 10;
    const isAttacker = i === 55;
    liveRiders.push({
      athleteId: 1000 + i,
      fullName: isTeam ? 'Club Mate (FS)' : `Zwifter ${i}`,
      pen: 'B',
      gapSec: Math.round(-gapMeters / 11),
      gapMeters,
      speedKmh: 40,
      powerW: isAttacker ? 440 : 270,
      wkg: isAttacker ? 5.9 : 3.6,
      heartrate: 152,
      distanceKm: 25 + gapMeters / 1000,
    });
  }
  for (let j = 1; j <= 7; j += 1) {
    const distM = 500 + j * 40;
    radarDots.push({
      athleteId: 2000 + j,
      name: `Outer Rider ${j}`,
      dxM: 1,
      dzM: distM,
      wkg: 3.5,
      powerW: 260,
      gapSec: -Math.round(distM / 11),
      isAhead: j % 2 === 0,
    });
  }

  // 4 priority riders total: 1 team (1010), 1 attacker (1055), 2 marked roster riders (1025, 1070)
  const roster = [
    { id: 1025, name: 'Marked Chaser', pen: 'B' },
    { id: 1070, name: 'Marked Leader', pen: 'B' },
  ];
  const telemetry = makeBaseTelemetry(liveRiders, radarDots, roster, 50, 25);
  assert.equal(buildElevationRiderPool(telemetry, 11).length, 87);

  const res = computeElevationPinLayout({
    telemetry,
    pts: telemetry.route.elevationProfile,
    riddenKm: 25,
    rawTotalKm: 50,
    viewStartKm: 0,
    viewEndKm: 50,
    speedMps: 11,
    widthPx: 1200,
    heightPx: 185,
    pinSize: 1.0,
    colorByCategory: false,
    teamTags: ['(fs)'],
    emphasizeTerms: [],
    rosterIds: new Set<number>([1025, 1070]),
    pins: defaultPins,
    getCategoryColor: () => '#38bdf8',
    isRobopacerName: () => false,
  });

  const priorityPins = res.pins.filter((p) => p.kind === 'rider' && p.isPriority);
  const clusters = res.pins.filter((p) => p.kind === 'cluster');
  const ordinarySingles = res.pins.filter((p) => p.kind === 'rider' && !p.isPriority);

  // 1. 4 priority riders stay individual
  assert.equal(priorityPins.length, 4);

  // 2. Individual-first lane plots many ordinary individual riders directly (never collapsing all 83 into 4 pills!)
  assert.ok(
    ordinarySingles.length >= 25,
    `expected >= 25 individual ordinary rider markers, got ${ordinarySingles.length}`
  );
  for (const c of clusters) {
    assert.ok((c.clusterCount ?? 0) <= MAX_CLUSTER_MEMBERS);
    assert.equal(c.clusterCount, c.clusterMembers?.length);
  }

  // 3. Every rider accounted for exactly once (87 total = 4 priority + 83 ordinary)
  const seenIds = new Set<number>();
  for (const p of [...priorityPins, ...ordinarySingles]) seenIds.add(Number(p.id));
  for (const c of clusters) {
    for (const m of c.clusterMembers ?? []) seenIds.add(m.athleteId);
  }
  assert.equal(seenIds.size, 87);

  console.log(
    '87-rider layout summary:',
    JSON.stringify({
      priorityIndividuals: priorityPins.length,
      ordinarySingles: ordinarySingles.length,
      clusters: clusters.map((c) => ({ count: c.clusterCount, leftPct: Number(c.leftPct.toFixed(1)) })),
    })
  );
});

test('Phase 6G.3A: riders at opposite ends never merge, zooming splits clusters, widening increases separation, and layout is deterministic', () => {
  const riders: ChaseTelemetry['nearby'] = [];
  for (let i = 1; i <= 10; i += 1) {
    riders.push({
      athleteId: 3000 + i,
      fullName: `Behind ${i}`,
      pen: 'B',
      gapSec: 1200,
      gapMeters: -12000 + i * 25,
      speedKmh: 39,
      powerW: 250,
      wkg: 3.3,
      heartrate: 148,
      distanceKm: 13,
    });
    riders.push({
      athleteId: 3100 + i,
      fullName: `Ahead ${i}`,
      pen: 'B',
      gapSec: -1200,
      gapMeters: 12000 + i * 25,
      speedKmh: 41,
      powerW: 280,
      wkg: 3.7,
      heartrate: 156,
      distanceKm: 37,
    });
  }
  const telemetry = makeBaseTelemetry(riders, [], [], 50, 25);

  const narrow = computeElevationPinLayout({
    telemetry,
    pts: telemetry.route.elevationProfile,
    riddenKm: 25,
    rawTotalKm: 50,
    viewStartKm: 0,
    viewEndKm: 50,
    speedMps: 11,
    widthPx: 600,
    heightPx: 185,
    pinSize: 1.0,
    colorByCategory: false,
    teamTags: [],
    emphasizeTerms: [],
    rosterIds: new Set<number>(),
    pins: defaultPins,
    getCategoryColor: () => '#38bdf8',
    isRobopacerName: () => false,
  });

  const clusters = narrow.pins.filter((p) => p.kind === 'cluster');
  assert.ok(clusters.length <= 2, `expected at most 2 opposite-end clusters, got ${clusters.length}`);
  const behindPins = narrow.pins.filter((p) => p.leftPct < 45);
  const aheadPins = narrow.pins.filter((p) => p.leftPct > 55);
  assert.ok(behindPins.length >= 1 && aheadPins.length >= 1, 'opposite-end riders must stay separated');
  assert.ok(Math.abs(behindPins[0].leftPct - aheadPins[0].leftPct) > 40);

  // Widening window on local 1km segment splits into individual riders
  const wideSegment = computeElevationPinLayout({
    telemetry,
    pts: telemetry.route.elevationProfile,
    riddenKm: 25,
    rawTotalKm: 50,
    viewStartKm: 36.5,
    viewEndKm: 37.5,
    speedMps: 11,
    widthPx: 1600,
    heightPx: 185,
    pinSize: 1.0,
    colorByCategory: false,
    teamTags: [],
    emphasizeTerms: [],
    rosterIds: new Set<number>(),
    pins: defaultPins,
    getCategoryColor: () => '#38bdf8',
    isRobopacerName: () => false,
  });
  const wideSegmentRepeat = computeElevationPinLayout({
    telemetry,
    pts: telemetry.route.elevationProfile,
    riddenKm: 25,
    rawTotalKm: 50,
    viewStartKm: 36.5,
    viewEndKm: 37.5,
    speedMps: 11,
    widthPx: 1600,
    heightPx: 185,
    pinSize: 1.0,
    colorByCategory: false,
    teamTags: [],
    emphasizeTerms: [],
    rosterIds: new Set<number>(),
    pins: defaultPins,
    getCategoryColor: () => '#38bdf8',
    isRobopacerName: () => false,
  });

  assert.equal(wideSegment.pins.filter((p) => p.kind === 'rider').length, 10);
  assert.equal(wideSegment.pins.filter((p) => p.kind === 'cluster').length, 0);
  assert.deepEqual(wideSegment.pins, wideSegmentRepeat.pins);
});

test('Phase 6G.3A: RouteInfoWindow renders clusters 1-to-1 without merging at render stage', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src', 'components', 'RouteInfoWindow.tsx'),
    'utf8'
  );
  assert.equal(src.includes("p.kind === 'cluster'"), true);
  assert.equal(src.includes('Pack Cluster'), true);
  assert.equal(src.includes("id: 'my-pin'"), true);
});

test('Phase 6M.2: adjacent two-digit cluster pills maintain >= 6px edge clearance and >= 34px YOU clearance', () => {
  const liveRiders: ChaseTelemetry['nearby'] = [];
  // Dense 90-rider pack: 45 behind (-450m..0m) and 45 ahead (0m..+450m)
  for (let i = 1; i <= 45; i += 1) {
    liveRiders.push({
      athleteId: 5000 + i,
      fullName: `Behind Rider ${i}`,
      pen: 'B',
      gapSec: Math.round(i * 0.8),
      gapMeters: -i * 10,
      speedKmh: 40,
      powerW: 260,
      wkg: 3.5,
      heartrate: 150,
      distanceKm: 10 - (i * 10) / 1000,
    });
    liveRiders.push({
      athleteId: 6000 + i,
      fullName: `Ahead Rider ${i}`,
      pen: 'B',
      gapSec: -Math.round(i * 0.8),
      gapMeters: i * 10,
      speedKmh: 40,
      powerW: 270,
      wkg: 3.6,
      heartrate: 152,
      distanceKm: 10 + (i * 10) / 1000,
    });
  }

  const telemetry = makeBaseTelemetry(liveRiders, [], 10, 20);
  const layout = computeElevationPinLayout({
    telemetry,
    pts: telemetry.route.elevationProfile,
    riddenKm: 10,
    rawTotalKm: 20,
    viewStartKm: 0,
    viewEndKm: 20,
    speedMps: 11,
    widthPx: 1107,
    heightPx: 185,
    pinSize: 1.0,
    colorByCategory: false,
    teamTags: [],
    emphasizeTerms: [],
    rosterIds: new Set<number>(),
    pins: defaultPins,
    getCategoryColor: () => '#38bdf8',
    isRobopacerName: () => false,
  });

  const riderPxX = 1107 * ((10 - 0) / (20 - 0));
  const clusters = layout.pins
    .filter((p) => p.kind === 'cluster')
    .sort((a, b) => a.displayPxX - b.displayPxX);
  assert.ok(clusters.length >= 4, `expected >= 4 clusters across both sides, got ${clusters.length}`);

  const twoDigitClusters = clusters.filter((c) => (c.clusterCount ?? 0) >= 10);
  assert.ok(twoDigitClusters.length >= 2, 'expected two-digit clusters');

  const pillWidth = (count: number) => 22 + Math.max(1, String(count).length) * 7;
  for (let i = 0; i < clusters.length; i += 1) {
    assert.ok(
      Math.abs(clusters[i].displayPxX - riderPxX) >= 34,
      `cluster ${clusters[i].id} too close to YOU (${Math.abs(clusters[i].displayPxX - riderPxX).toFixed(1)}px)`
    );
    if (i > 0) {
      const prev = clusters[i - 1];
      const cur = clusters[i];
      const centerSep = cur.displayPxX - prev.displayPxX;
      const minCenterSep = Math.max(
        36,
        Math.ceil((pillWidth(prev.clusterCount ?? 0) + pillWidth(cur.clusterCount ?? 0)) / 2) + 6
      );
      assert.ok(
        centerSep >= minCenterSep,
        `clusters ${prev.clusterCount} and ${cur.clusterCount} too close: ${centerSep.toFixed(1)}px < ${minCenterSep}px`
      );
    }
  }
});

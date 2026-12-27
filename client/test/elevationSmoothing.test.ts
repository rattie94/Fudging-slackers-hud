import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeProportionateAltRange,
  smoothElevationPoints,
} from '../src/utils/elevationSmoothing.ts';
import type { RouteElevationPoint } from '../src/types.ts';

test('smoothElevationPoints reduces high-frequency altitude jitter while preserving climbs and endpoints', () => {
  const pts: RouteElevationPoint[] = [];
  for (let i = 0; i <= 40; i++) {
    const km = i * 0.05; // 2 km total
    const baseAlt = i < 20 ? 10 : 10 + (i - 20) * 4; // flat then steady 8% climb to 90m
    const jitter = i === 0 || i === 40 ? 0 : i % 2 === 0 ? 4 : -4;
    pts.push({ km, alt: baseAlt + jitter, grade: i < 20 ? 0 : 8 });
  }

  const smoothed = smoothElevationPoints(pts, 2.0);
  assert.equal(smoothed.length, pts.length);
  assert.equal(smoothed[0].alt, pts[0].alt);
  assert.equal(smoothed[smoothed.length - 1].alt, pts[pts.length - 1].alt);

  // Flat section variance should be noticeably reduced
  const rawFlatDiff = Math.max(...pts.slice(2, 16).map((p) => Math.abs(p.alt - 10)));
  const smoothFlatDiff = Math.max(...smoothed.slice(2, 16).map((p) => Math.abs(p.alt - 10)));
  assert.ok(smoothFlatDiff < rawFlatDiff, `expected ${smoothFlatDiff} < ${rawFlatDiff}`);

  // Summit climb is preserved
  assert.ok(smoothed[smoothed.length - 1].alt >= 85);
});

test('smoothElevationPoints deduplicates identical km samples', () => {
  const pts: RouteElevationPoint[] = [
    { km: 0, alt: 10, grade: 0 },
    { km: 1, alt: 20, grade: 1 },
    { km: 1, alt: 22, grade: 1 },
    { km: 2, alt: 30, grade: 1 },
  ];
  const smoothed = smoothElevationPoints(pts, 2.0);
  assert.equal(smoothed.length, 3);
});

test('computeProportionateAltRange prevents vertical exaggeration on flat/rolling routes while keeping real climbs full-scale', () => {
  const rollingFull = computeProportionateAltRange(10, 35, 30, false);
  assert.ok(rollingFull >= 360, `30km route should use >= 360m proportionate range, got ${rollingFull}`);

  const alpe = computeProportionateAltRange(50, 1085, 12, false);
  assert.equal(alpe, 1035);
});

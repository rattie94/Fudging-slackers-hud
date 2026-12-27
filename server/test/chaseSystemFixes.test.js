import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChaseEngine } from '../dist/chase/engine.js';
import { LocalStore } from '../dist/storage/store.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Timer: starts paused at 0s, never auto-starts on tick/config/penLeader, and reset stays paused', () => {
  const engine = new ChaseEngine();
  const initial = engine.getTelemetry();
  assert.equal(initial.paused, true);
  assert.equal(initial.config.elapsedSec, 0);

  // Ticking while paused must not advance elapsedSec or courseKm
  const beforeCourse = initial.config.courseKm;
  engine.tick(5);
  assert.equal(engine.getTelemetry().paused, true);
  assert.equal(engine.getTelemetry().config.elapsedSec, 0);
  assert.equal(engine.getTelemetry().config.courseKm, beforeCourse);

  // Config / matchup / pen-leader changes must not start timer
  engine.updateConfig({ courseKm: 100, courseTotalKm: 100, courseKmLocked: true });
  engine.updateMatchup({ deficitSec: 120 });
  engine.setPenLeader('D', 101);
  assert.equal(engine.getTelemetry().paused, true);
  assert.equal(engine.getTelemetry().config.elapsedSec, 0);

  // Explicit resume -> tick advances -> explicit pause stays paused -> reset returns paused at 0
  engine.togglePause(false);
  engine.tick(3);
  assert.equal(engine.getTelemetry().paused, false);
  assert.ok(engine.getTelemetry().config.elapsedSec >= 3);

  engine.togglePause(true);
  const pausedElapsed = engine.getTelemetry().config.elapsedSec;
  engine.tick(4);
  assert.equal(engine.getTelemetry().paused, true);
  assert.equal(engine.getTelemetry().config.elapsedSec, pausedElapsed);

  engine.reset();
  assert.equal(engine.getTelemetry().paused, true);
  assert.equal(engine.getTelemetry().config.elapsedSec, 0);
});

test('Timer: auto-start trigger fires once and respects subsequent user pause across ticks', () => {
  const now = Date.now();
  const engine = new ChaseEngine({
    autoStartEnabled: true,
    targetStartIso: new Date(now - 10_000).toISOString(),
    chaserStartIso: new Date(now - 5_000).toISOString(),
  });

  // First tick triggers auto-start once
  engine.tick(1);
  assert.equal(engine.getTelemetry().paused, false);

  // User pauses explicitly -> subsequent ticks must NOT unpause or overwrite elapsedSec
  engine.togglePause(true);
  const frozenElapsed = engine.getTelemetry().config.elapsedSec;
  engine.tick(2);
  assert.equal(engine.getTelemetry().paused, true);
  assert.equal(engine.getTelemetry().config.elapsedSec, frozenElapsed);
});

test('Course distance: manual 100 km lock persists across Zwift route detection and restarts', () => {
  const dir = makeTempDir('chase-course-lock-');
  const prevEnv = process.env.CHASE_DATA_DIR;
  process.env.CHASE_DATA_DIR = dir;
  try {
    const store1 = new LocalStore();
    const engine1 = new ChaseEngine(undefined, store1);
    engine1.updateConfig({ courseKm: 100, courseTotalKm: 100, courseKmLocked: true });

    // Simulated Zwift route detection (e.g. 27.91 km) must NOT overwrite locked 100 km
    engine1.applyZwiftRoute({ name: "Tempus Fugit" });
    const t1 = engine1.getTelemetry();
    assert.equal(t1.config.courseKmLocked, true);
    assert.equal(t1.config.courseTotalKm, 100);
    assert.equal(t1.config.courseKm, 100);
    assert.ok(t1.config.detectedRouteKm && t1.config.detectedRouteKm > 0);

    // Restart with fresh LocalStore -> 100 km lock persists
    const store2 = new LocalStore();
    const engine2 = new ChaseEngine(undefined, store2);
    assert.equal(engine2.getTelemetry().config.courseKmLocked, true);
    assert.equal(engine2.getTelemetry().config.courseTotalKm, 100);

    // Unlocking returns to detectedRouteKm
    engine2.applyZwiftRoute({ name: "Tempus Fugit" });
    engine2.updateConfig({ courseKmLocked: false });
    assert.equal(engine2.getTelemetry().config.courseKmLocked, false);
    assert.notEqual(engine2.getTelemetry().config.courseTotalKm, 100);
  } finally {
    if (prevEnv === undefined) delete process.env.CHASE_DATA_DIR;
    else process.env.CHASE_DATA_DIR = prevEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Catch distance: Finish (0 km), 1 km, 2 km, 5 km persist and recalculate powerNeededW', () => {
  const dir = makeTempDir('chase-catch-dist-');
  const prevEnv = process.env.CHASE_DATA_DIR;
  process.env.CHASE_DATA_DIR = dir;
  try {
    const store = new LocalStore();
    const engine = new ChaseEngine({ courseKm: 15, courseTotalKm: 15, gapSec: 60, powerW: 250, speedKmh: 38 }, store);

    engine.updateConfig({ catchMarginKm: 0 });
    const pFinish = engine.getTelemetry().derived.powerNeededW;

    engine.updateConfig({ catchMarginKm: 5 });
    const p5km = engine.getTelemetry().derived.powerNeededW;

    assert.ok(pFinish !== null && p5km !== null);
    assert.ok(p5km >= pFinish, 'Catching 5 km earlier requires at least as much power as catching at finish');

    const store2 = new LocalStore();
    const engine2 = new ChaseEngine(undefined, store2);
    assert.equal(engine2.getTelemetry().config.catchMarginKm, 5);
  } finally {
    if (prevEnv === undefined) delete process.env.CHASE_DATA_DIR;
    else process.env.CHASE_DATA_DIR = prevEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Pen leaders: auto-detects leading rider, supports manual override and reset to auto', () => {
  const engine = new ChaseEngine();
  engine.addRosterRider({ id: 9001, name: 'Pen D Rider 1', pen: 'D', status: 'Riding', distanceM: 5000, powerW: 210, wkg: 3.0, speedKmh: 36 });
  engine.addRosterRider({ id: 9002, name: 'Pen D Rider 2', pen: 'D', status: 'Riding', distanceM: 5400, powerW: 230, wkg: 3.2, speedKmh: 37 });
  engine.addRosterRider({ id: 9003, name: 'Pen B Rider 1', pen: 'B', status: 'Riding', distanceM: 4800, powerW: 290, wkg: 4.1, speedKmh: 41 });

  let leaders = engine.getTelemetry().penLeaders;
  const penD = leaders.find((l) => l.pen === 'D');
  assert.equal(penD.selectionMode, 'auto');
  assert.equal(penD.riderId, 9002);
  assert.ok(leaders.some((l) => l.pen === 'B'), 'Supports multiple pens beyond Target/Chaser');

  // Manual override
  engine.setPenLeader('D', 9001);
  leaders = engine.getTelemetry().penLeaders;
  const penDManual = leaders.find((l) => l.pen === 'D');
  assert.equal(penDManual.selectionMode, 'manual');
  assert.equal(penDManual.riderId, 9001);

  // Reset to auto
  engine.setPenLeader('D', null);
  leaders = engine.getTelemetry().penLeaders;
  const penDReset = leaders.find((l) => l.pen === 'D');
  assert.equal(penDReset.selectionMode, 'auto');
  assert.equal(penDReset.riderId, 9002);

  // Manual selection whose rider becomes unavailable must retain manual state & show Unavailable
  engine.setPenLeader('C', 777777);
  const penCUnavail = engine.getTelemetry().penLeaders.find((l) => l.pen === 'C');
  assert.equal(penCUnavail.selectionMode, 'manual');
  assert.equal(penCUnavail.riderId, 777777);
  assert.equal(penCUnavail.status, 'Unavailable');

  // Auto mode with only Ready (non-riding, 0m) riders must not assume first rider is leader
  engine.addRosterRider({ id: 9010, name: 'Idle Rider', pen: 'A', status: 'Ready', distanceM: 0, powerW: 0, wkg: 0, speedKmh: 0 });
  const penA = engine.getTelemetry().penLeaders.find((l) => l.pen === 'A');
  assert.equal(penA.selectionMode, 'auto');
  assert.equal(penA.riderId, null);
});

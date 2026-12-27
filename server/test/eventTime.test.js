import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseZwiftUtcIso, formatOsloTime, computePenSchedule } from '../dist/providers/eventTime.js';
import { ChaseEngine } from '../dist/chase/engine.js';
import { LocalStore } from '../dist/storage/store.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('parseZwiftUtcIso normalizes UTC, +0000, and timezone-less Zwift timestamps without server-local shift', () => {
  assert.equal(parseZwiftUtcIso('2026-12-26T18:30:00.000+0000'), '2026-12-26T18:30:00.000Z');
  assert.equal(parseZwiftUtcIso('2026-12-26T18:30:00'), '2026-12-26T18:30:00.000Z');
  assert.equal(parseZwiftUtcIso('2026-07-15T17:00:00Z'), '2026-07-15T17:00:00.000Z');
  assert.equal(parseZwiftUtcIso('not-a-date'), null);
  assert.equal(parseZwiftUtcIso(''), null);
});

test('formatOsloTime converts UTC once to Europe/Oslo including CET (+1) and CEST (+2) DST', () => {
  // Winter (CET = UTC+1)
  assert.equal(formatOsloTime('2026-12-26T18:30:00Z'), '19:30:00');
  // Summer (CEST = UTC+2)
  assert.equal(formatOsloTime('2026-07-15T17:30:00Z'), '19:30:00');
  // Midnight UTC -> 01:00 CET
  assert.equal(formatOsloTime('2026-01-10T00:05:00Z'), '01:05:00');
});

test('computePenSchedule handles multiple pens, missing times, and midnight crossing without fabrication', () => {
  const multiPenEvent = {
    id: 42001,
    name: 'Midnight Chase',
    eventStart: '2026-12-26T22:50:00Z',
    subgroups: [
      { id: 1, subgroupLabel: 'D', name: 'Pen D', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '2026-12-26T22:55:00.000+0000', delaySeconds: 300 },
      { id: 2, subgroupLabel: 'C', name: 'Pen C', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '2026-12-26T23:05:00.000+0000', delaySeconds: 900 },
      { id: 3, subgroupLabel: 'B', name: 'Pen B', routeId: 1, distanceInMeters: 30000, laps: 1, eventSubgroupStart: '', delaySeconds: 0 },
    ],
  };

  // D (23:55 Oslo) -> C (00:05 Oslo next day) = 600s
  const dc = computePenSchedule(multiPenEvent, 'D', 'C');
  assert.equal(dc.targetTimeAvailable, true);
  assert.equal(dc.chaserTimeAvailable, true);
  assert.equal(dc.delaySec, 600);
  assert.equal(formatOsloTime(dc.targetStartIso), '23:55:00');
  assert.equal(formatOsloTime(dc.chaserStartIso), '00:05:00');

  // Missing subgroup time (Pen B) must NOT fabricate 540s
  const db = computePenSchedule(multiPenEvent, 'D', 'B');
  assert.equal(db.chaserTimeAvailable, false);
  assert.equal(db.chaserStartIso, null);
  assert.equal(db.delaySec, null);
  assert.ok(db.warnings.length > 0);
});

test('Manual pen time overrides persist across LocalStore restarts and survive updates when locked', () => {
  const dir = makeTempDir('chase-pentimes-');
  const prevEnv = process.env.CHASE_DATA_DIR;
  process.env.CHASE_DATA_DIR = dir;
  try {
    const store1 = new LocalStore();
    const engine1 = new ChaseEngine(undefined, store1);
    engine1.updateConfig({
      targetStartIso: '2026-12-26T18:30:00.000Z',
      chaserStartIso: '2026-12-26T18:39:00.000Z',
      manualPenTimesLocked: true,
    });

    const store2 = new LocalStore();
    const engine2 = new ChaseEngine(undefined, store2);
    const cfg = engine2.getConfig();
    assert.equal(cfg.targetStartIso, '2026-12-26T18:30:00.000Z');
    assert.equal(cfg.chaserStartIso, '2026-12-26T18:39:00.000Z');
    assert.equal(cfg.manualPenTimesLocked, true);
  } finally {
    if (prevEnv === undefined) delete process.env.CHASE_DATA_DIR;
    else process.env.CHASE_DATA_DIR = prevEnv;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

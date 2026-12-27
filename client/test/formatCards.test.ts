import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveActiveFormatView } from '../src/utils/formatCards.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FORMAT_CARD_SRC = fs.readFileSync(
  path.resolve(__dirname, '../src/components/FormatAwareCard.tsx'),
  'utf8'
);

function makeTel(activeEvent = null) {
  return {
    activeEvent,
    derived: { racePhase: 'MANUAL' },
  } as any;
}

test('resolveActiveFormatView handles all formats, HIGH/MEDIUM/LOW confidence, and no active event', () => {
  // No active event -> chase default
  const def = resolveActiveFormatView(makeTel(null), null);
  assert.equal(def.viewMode, 'chase');
  assert.equal(def.source, 'default');

  // HIGH / MEDIUM event formats
  for (const fmt of ['ttt', 'itt', 'chase', 'scratch_crit', 'points_sprint', 'elimination', 'hill_climb', 'group_ride'] as const) {
    const high = resolveActiveFormatView(
      makeTel({ inferredFormat: fmt, formatConfidence: 'HIGH', uncertaintyReason: null }),
      null
    );
    assert.equal(high.viewMode, fmt);
    assert.equal(high.source, 'event');

    const med = resolveActiveFormatView(
      makeTel({ inferredFormat: fmt, formatConfidence: 'MEDIUM', uncertaintyReason: 'Single signal' }),
      null
    );
    assert.equal(med.viewMode, fmt);
  }

  // LOW confidence -> uncertain view (never activates format-specific card)
  const low = resolveActiveFormatView(
    makeTel({ inferredFormat: 'scratch_crit', formatConfidence: 'LOW', uncertaintyReason: 'Missing metadata' }),
    null
  );
  assert.equal(low.viewMode, 'uncertain');
  assert.equal(low.confidence, 'LOW');
});

test('resolveActiveFormatView respects manual raceMode overrides over activeEvent', () => {
  const res = resolveActiveFormatView(
    makeTel({ inferredFormat: 'group_ride', formatConfidence: 'HIGH', uncertaintyReason: null }),
    { preferences: { raceMode: 'hill_climb' } } as any
  );
  assert.equal(res.viewMode, 'hill_climb');
  assert.equal(res.source, 'manual');
});

test('FormatAwareCard avoids false official standings/elimination claims and has no FS hardcoding', () => {
  assert.match(FORMAT_CARD_SRC, /official race standings are unavailable/i);
  assert.match(FORMAT_CARD_SRC, /Official FTS\/FAL points and standings are unavailable/i);
  assert.match(FORMAT_CARD_SRC, /riders leaving nearby range are not marked eliminated/i);
  assert.equal(/fudging\s*slackers/i.test(FORMAT_CARD_SRC), false);
});

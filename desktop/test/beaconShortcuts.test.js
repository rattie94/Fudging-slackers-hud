import assert from 'node:assert/strict';
import test from 'node:test';
import { BeaconShortcutManager, normalizeBeaconAccelerator } from '../dist/beaconShortcuts.js';

test('normalizeBeaconAccelerator promotes single keys to Ctrl+Alt and rejects Zwift/FSHUD conflicts', () => {
  const single = normalizeBeaconAccelerator('g');
  assert.equal(single.ok, true);
  if (single.ok) {
    assert.equal(single.accelerator, 'CommandOrControl+Alt+G');
    assert.equal(single.displayLabel, 'Ctrl+Alt+G');
  }

  const combo = normalizeBeaconAccelerator('Ctrl+Shift+5');
  assert.equal(combo.ok, true);
  if (combo.ok) {
    assert.equal(combo.accelerator, 'CommandOrControl+Shift+5');
    assert.equal(combo.displayLabel, 'Ctrl+Shift+5');
  }

  const f11 = normalizeBeaconAccelerator('f11');
  assert.equal(f11.ok, true);

  const zwiftF2 = normalizeBeaconAccelerator('F2');
  assert.equal(zwiftF2.ok, false);

  const zwiftSpace = normalizeBeaconAccelerator('Space');
  assert.equal(zwiftSpace.ok, false);

  const fshudLock = normalizeBeaconAccelerator('Ctrl+Shift+L');
  assert.equal(fshudLock.ok, false);
});

test('BeaconShortcutManager registers, deduplicates, handles OS conflicts, and unregisters cleanly', () => {
  const active = new Map();
  const osOwned = new Set(['CommandOrControl+Alt+9']);
  const manager = new BeaconShortcutManager({
    register: (acc, cb) => {
      if (osOwned.has(acc) || active.has(acc)) return false;
      active.set(acc, cb);
      return true;
    },
    unregister: (acc) => {
      active.delete(acc);
    },
  });

  const fired = [];
  const res = manager.sync(
    [
      { id: 'c1', shortcut: 'G' },
      { id: 'c2', shortcut: 'g' }, // duplicate
      { id: 'c3', shortcut: '9' }, // OS conflict
      { id: 'c4', shortcut: 'F3' }, // Zwift reserved
      { id: 'c5', shortcut: 'F11' },
    ],
    (id) => fired.push(id)
  );

  assert.equal(res[0].registered, true);
  assert.equal(res[0].displayLabel, 'Ctrl+Alt+G');
  assert.equal(res[1].registered, false);
  assert.match(res[1].reason || '', /Duplicate/);
  assert.equal(res[2].registered, false);
  assert.match(res[2].reason || '', /already in use/);
  assert.equal(res[3].registered, false);
  assert.match(res[3].reason || '', /Zwift/);
  assert.equal(res[4].registered, true);

  assert.deepEqual(manager.getRegisteredAccelerators(), ['CommandOrControl+Alt+G', 'F11']);
  active.get('CommandOrControl+Alt+G')();
  active.get('F11')();
  assert.deepEqual(fired, ['c1', 'c5']);

  manager.unregisterAll();
  assert.deepEqual(manager.getRegisteredAccelerators(), []);
  assert.equal(active.size, 0);
});

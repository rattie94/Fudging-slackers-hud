import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getStoreManagedUpdateMessage,
  isStoreManagedUpdate,
  STORE_MANAGED_UPDATE_MESSAGE,
} from '../src/utils/appUpdateDisplay.ts';

test('Phase 7.8B: Store Settings message is shown when Store-managed via preload or update-check', () => {
  assert.equal(isStoreManagedUpdate(null, { isWindowsStore: true }), true);
  assert.equal(isStoreManagedUpdate({ isStoreManaged: true }, { isWindowsStore: false }), true);
  assert.equal(
    getStoreManagedUpdateMessage(null),
    'Updates for the Microsoft Store version are managed by Microsoft Store.'
  );
  assert.equal(
    getStoreManagedUpdateMessage({ storeMessage: STORE_MANAGED_UPDATE_MESSAGE }),
    STORE_MANAGED_UPDATE_MESSAGE
  );
});

test('Phase 7.8B: Standalone GitHub installation retains normal updater UI state', () => {
  assert.equal(isStoreManagedUpdate(null, { isWindowsStore: false }), false);
  assert.equal(isStoreManagedUpdate({ isStoreManaged: false, updateAvailable: true }, {}), false);
  assert.equal(isStoreManagedUpdate(undefined, undefined), false);
});

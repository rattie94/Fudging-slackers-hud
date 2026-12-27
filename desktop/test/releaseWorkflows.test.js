import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');

function readWorkflow(name) {
  return fs.readFileSync(path.join(ROOT_DIR, '.github', 'workflows', name), 'utf8');
}

test('Phase 7.8H: build.yml gates publish-release on all 5 required platform jobs and fails on missing artifacts', () => {
  const yml = readWorkflow('build.yml');

  // No automatic Store submission in build.yml
  assert.equal(yml.includes('msstore publish'), false);
  assert.equal(yml.includes('microsoft-store-apppublisher'), false);

  // publish-release depends on all 5 platform jobs
  assert.match(
    yml,
    /needs:\s*\[build-windows,\s*build-linux,\s*build-android,\s*build-mac-intel,\s*build-mac-arm64\]/
  );
  for (const job of ['build-windows', 'build-linux', 'build-android', 'build-mac-intel', 'build-mac-arm64']) {
    assert.ok(yml.includes(`needs.${job}.result == 'success'`), `Missing success guard for ${job}`);
  }

  // Only creates release on version tags and fails on unmatched files
  assert.ok(yml.includes("startsWith(github.ref, 'refs/tags/v')"));
  assert.ok(yml.includes('fail_on_unmatched_files: true'));

  // Android APK explicitly labelled as Debug Preview APK
  assert.ok(yml.includes('Debug Preview APK'));

  // No legacy attach-macos-release split job
  assert.equal(yml.includes('attach-macos-release:'), false);

  // Manual dispatch targets preserved
  for (const target of ['- all', '- mac', '- windows']) {
    assert.ok(yml.includes(target), `Missing workflow_dispatch target ${target}`);
  }
});

test('Phase 7.8H: publish-microsoft-store.yml enforces manual dispatch, environment approval, and exact MSIX SHA-256 validation', () => {
  const yml = readWorkflow('publish-microsoft-store.yml');

  assert.ok(yml.includes('workflow_dispatch:'));
  assert.ok(yml.includes('environment: microsoft-store-production'));
  assert.ok(yml.includes('tag:'));
  assert.ok(yml.includes('expected_commit:'));
  assert.ok(yml.includes('expected_msix_sha256:'));
  assert.ok(yml.includes('Fudging-Slacker-Hud-Windows-MSIX'));
  assert.ok(yml.includes('FudgingSlacker\\.FudgingSlackersHudForZwift'));
  assert.ok(yml.includes('CN=292AB006-03B9-4CF0-AA57-14F09B4CBCBD'));
  assert.ok(yml.includes('secrets.STORE_ID'));
  assert.ok(yml.includes('msstore publish'));

  // Never rebuilds MSIX during submission
  assert.equal(yml.includes('makeappx'), false);
  assert.equal(yml.includes('electron-builder'), false);
});

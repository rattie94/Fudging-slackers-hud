import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PluginStore } from '../dist/plugins/pluginStore.js';
import { PluginManager } from '../dist/plugins/pluginManager.js';
import { packPluginDirectory } from '../dist/plugins/pluginPackager.js';
import {
  GitHubPluginStore,
  OFFICIAL_PLUGIN_REPOS,
  compareSemver,
  normalizeDesktopPlatforms,
} from '../dist/plugins/githubPluginStore.js';

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function buildFixtureZip({ id, name, version, apiVersion = '^2.0.0', permissions = ['telemetry:watching'], panelId = 'main' }) {
  const dir = makeTempDir('fshud-fixture-pkg-');
  try {
    fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'fshud-plugin.json'),
      JSON.stringify({
        manifestVersion: 2,
        id,
        name,
        description: `${name} fixture`,
        version,
        apiVersion,
        author: 'Fudging Slackers HUD',
        tier: 'sandboxed-ui',
        platforms: ['windows', 'macos', 'linux'],
        permissions,
        panels: [
          {
            id: panelId,
            title: name,
            dockLabel: name,
            category: 'Team',
            entry: 'ui/index.html',
            defaults: { title: name, width: 420, height: 500, minW: 320, minH: 260, transparent: true },
          },
        ],
        settings: [
          { key: 'defaultTeamName', type: 'string', label: 'Default Team Name', default: 'TTT Squad' },
        ],
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dir, 'ui', 'index.html'),
      '<!doctype html><html><body><div>Fixture Plugin UI</div></body></html>',
      'utf8'
    );
    const packed = await packPluginDirectory(dir);
    assert.equal(packed.ok, true, packed.errors?.join('; '));
    return packed.zipBuffer;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const ZIP_130 = await buildFixtureZip({
  id: 'org.fshud.ttt-tactical-assistant',
  name: 'TTT Tactical Assistant',
  version: '1.3.0',
  permissions: ['telemetry:watching', 'telemetry:nearby', 'telemetry:event', 'storage:plugin', 'alerts:emit'],
  panelId: 'ttt-tactical-assistant',
});
const ZIP_140 = await buildFixtureZip({
  id: 'org.fshud.ttt-tactical-assistant',
  name: 'TTT Tactical Assistant',
  version: '1.4.0',
  permissions: ['telemetry:watching', 'telemetry:nearby', 'telemetry:event', 'storage:plugin', 'alerts:emit', 'squad:sync'],
  panelId: 'ttt-tactical-assistant',
});
const ZIP_URA = await buildFixtureZip({
  id: 'org.fshud.universal-race-assistant',
  name: 'Universal Race Assistant',
  version: '1.0.3',
  permissions: ['telemetry:watching', 'telemetry:nearby', 'storage:plugin'],
  panelId: 'universal-race-assistant',
});

function jsonResponse(obj, status = 200, headers = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

test('Phase 7.3C: catalog retrieval, desktop-only platform normalization, offline/rate-limit/timeout handling', async () => {
  const tmpDir = makeTempDir('fshud-gh-store-cat-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins-data'));

  try {
    assert.deepEqual(normalizeDesktopPlatforms(['windows', 'macos', 'linux', 'android', 'web']), [
      'windows',
      'macos',
      'linux',
    ]);
    assert.equal(compareSemver('1.4.0', '1.3.0'), 1);
    assert.equal(compareSemver('1.4.0', '1.4.0'), 0);

    const mockFetch = async (url) => {
      if (url.includes('fshud-plugin-ttt-tactical-assistant/releases/latest')) {
        return jsonResponse({
          tag_name: 'v1.4.0',
          body: 'TTT v1.4.0 release notes',
          published_at: '2026-12-27T10:00:00Z',
          assets: [
            {
              name: 'ttt-tactical-assistant-1.4.0.fshud-plugin.zip',
              size: ZIP_140.length,
              browser_download_url:
                'https://github.com/rattie94/fshud-plugin-ttt-tactical-assistant/releases/download/v1.4.0/ttt-tactical-assistant-1.4.0.fshud-plugin.zip',
            },
            {
              name: 'ttt-tactical-assistant-1.4.0.fshud-plugin.zip.sha256',
              size: 112,
              browser_download_url:
                'https://github.com/rattie94/fshud-plugin-ttt-tactical-assistant/releases/download/v1.4.0/ttt-tactical-assistant-1.4.0.fshud-plugin.zip.sha256',
            },
          ],
        });
      }
      if (url.includes('fshud-plugin-universal-race-assistant/releases/latest')) {
        return jsonResponse({
          tag_name: 'v1.0.3',
          body: 'URA v1.0.3 release notes',
          published_at: '2026-12-27T10:00:00Z',
          assets: [
            {
              name: 'universal-race-assistant-1.0.3.fshud-plugin.zip',
              size: ZIP_URA.length,
              browser_download_url:
                'https://github.com/rattie94/fshud-plugin-universal-race-assistant/releases/download/v1.0.3/universal-race-assistant-1.0.3.fshud-plugin.zip',
            },
            {
              name: 'universal-race-assistant-1.0.3.fshud-plugin.zip.sha256',
              size: 114,
              browser_download_url:
                'https://github.com/rattie94/fshud-plugin-universal-race-assistant/releases/download/v1.0.3/universal-race-assistant-1.0.3.fshud-plugin.zip.sha256',
            },
          ],
        });
      }
      if (url.includes('raw.githubusercontent.com')) {
        return jsonResponse({
          apiVersion: '^2.0.0',
          platforms: ['windows', 'macos', 'linux', 'android'],
        });
      }
      return new Response('Not found', { status: 404 });
    };

    const ghStore = new GitHubPluginStore(manager, mockFetch, OFFICIAL_PLUGIN_REPOS);
    const res = await ghStore.getCatalog({ forceRefresh: true, nowMs: 10_000 });
    assert.equal(res.catalog.length, 2);
    assert.equal(res.offlineOrUnavailable, false);
    assert.equal(res.rateLimited, false);
    const ttt = res.catalog.find((c) => c.id === 'org.fshud.ttt-tactical-assistant');
    assert.equal(ttt.latestVersion, '1.4.0');
    assert.equal(ttt.desktopOnly, true);
    assert.deepEqual(ttt.supportedPlatforms, ['windows', 'macos', 'linux']);
    assert.ok(ttt.downloadUrl.endsWith('.fshud-plugin.zip'));
    assert.ok(ttt.sha256Url.endsWith('.sha256'));

    // Rate-limited refresh falls back to cached catalog cleanly
    const rlStore = new GitHubPluginStore(
      manager,
      async () => new Response('Rate limited', { status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
      OFFICIAL_PLUGIN_REPOS
    );
    const rlRes = await rlStore.getCatalog({ forceRefresh: true, nowMs: 20_000 });
    assert.equal(rlRes.rateLimited, true);
    assert.equal(rlRes.offlineOrUnavailable, true);

    // Timeout / offline handling
    const timeoutStore = new GitHubPluginStore(
      manager,
      async () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        throw e;
      },
      OFFICIAL_PLUGIN_REPOS
    );
    const offRes = await timeoutStore.getCatalog({ forceRefresh: true, nowMs: 30_000 });
    assert.equal(offRes.offlineOrUnavailable, true);
    assert.match(offRes.error || '', /timed out/i);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 7.3C: install, SHA-256 verification, failed update preservation, settings preservation, incompatible API rejection, and uninstall', async () => {
  const tmpDir = makeTempDir('fshud-gh-store-inst-');
  const store = new PluginStore(path.join(tmpDir, 'plugins.db'));
  const manager = new PluginManager(store, path.join(tmpDir, 'plugins-data'));

  try {
    let activeZip = ZIP_130;
    let activeTag = 'v1.3.0';
    let activeShaOverride = null;
    let activeApiVersion = '^2.0.0';

    const mockFetch = async (url) => {
      if (url.includes('releases/latest')) {
        return jsonResponse({
          tag_name: activeTag,
          body: `Release ${activeTag}`,
          published_at: '2026-12-27T10:00:00Z',
          assets: [
            {
              name: `ttt-tactical-assistant-${activeTag.slice(1)}.fshud-plugin.zip`,
              size: activeZip.length,
              browser_download_url:
                `https://github.com/rattie94/fshud-plugin-ttt-tactical-assistant/releases/download/${activeTag}/ttt.fshud-plugin.zip`,
            },
            {
              name: `ttt-tactical-assistant-${activeTag.slice(1)}.fshud-plugin.zip.sha256`,
              size: 112,
              browser_download_url:
                `https://github.com/rattie94/fshud-plugin-ttt-tactical-assistant/releases/download/${activeTag}/ttt.fshud-plugin.zip.sha256`,
            },
          ],
        });
      }
      if (url.includes('raw.githubusercontent.com')) {
        return jsonResponse({ apiVersion: activeApiVersion, platforms: ['windows', 'macos', 'linux'] });
      }
      if (url.endsWith('.sha256')) {
        const digest = activeShaOverride ?? sha256(activeZip);
        return new Response(`${digest}  ttt.fshud-plugin.zip\n`, { status: 200 });
      }
      if (url.endsWith('.fshud-plugin.zip')) {
        return new Response(activeZip, { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    };

    const ghStore = new GitHubPluginStore(
      manager,
      mockFetch,
      [OFFICIAL_PLUGIN_REPOS[0]]
    );

    // 1. Install v1.3.0
    const inst = await ghStore.installFromStore('org.fshud.ttt-tactical-assistant');
    assert.equal(inst.updated, false);
    assert.equal(inst.plugin.version, '1.3.0');
    assert.equal(inst.sha256, sha256(ZIP_130));

    // Grant permissions, enable plugin, and customize a setting
    for (const perm of inst.plugin.requestedPermissions) {
      store.grantPermission(inst.plugin.id, perm);
    }
    await manager.enable(inst.plugin.id);
    await manager.updatePluginSettings(
      inst.plugin.id,
      { defaultTeamName: 'Fudging Flyers' },
      (validated) => store.setKv(inst.plugin.id, 'settings', validated)
    );

    // 2. Bad SHA-256 on v1.4.0 update -> rejected, v1.3.0 & settings preserved
    activeZip = ZIP_140;
    activeTag = 'v1.4.0';
    activeShaOverride = '0'.repeat(64);
    ghStore.clearCache();
    await assert.rejects(
      () => ghStore.installFromStore('org.fshud.ttt-tactical-assistant'),
      /SHA-256 integrity verification failed/i
    );
    let current = manager.getStatus(inst.plugin.id);
    assert.equal(current?.version, '1.3.0');
    assert.equal(current?.enabled, true);
    assert.equal(store.getKv(inst.plugin.id, 'settings')?.defaultTeamName, 'Fudging Flyers');

    // 3. Invalid ZIP rejected before install
    activeShaOverride = null;
    activeZip = Buffer.from('not-a-valid-zip');
    ghStore.clearCache();
    await assert.rejects(
      () => ghStore.installFromStore('org.fshud.ttt-tactical-assistant'),
      /Invalid plugin package/i
    );
    assert.equal(manager.getStatus(inst.plugin.id)?.version, '1.3.0');

    // 4. Incompatible API version rejected
    activeZip = ZIP_140;
    activeApiVersion = '^9.0.0';
    ghStore.clearCache();
    await assert.rejects(
      () => ghStore.installFromStore('org.fshud.ttt-tactical-assistant'),
      /incompatible/i
    );
    assert.equal(manager.getStatus(inst.plugin.id)?.version, '1.3.0');

    // 5. Valid v1.4.0 update -> detects updateAvailable, updates, preserves settings & enabled state
    activeApiVersion = '^2.0.0';
    ghStore.clearCache();
    const preUpdateCat = await ghStore.getCatalog({ forceRefresh: true });
    assert.equal(preUpdateCat.catalog[0].updateAvailable, true);
    assert.equal(preUpdateCat.catalog[0].installedVersion, '1.3.0');

    const upd = await ghStore.installFromStore('org.fshud.ttt-tactical-assistant');
    assert.equal(upd.updated, true);
    assert.equal(upd.plugin.version, '1.4.0');
    // v1.4.0 introduces new permission `squad:sync`, so security policy blocks auto-enable until granted
    assert.equal(upd.plugin.status, 'blocked');
    assert.equal(store.getKv(inst.plugin.id, 'settings')?.defaultTeamName, 'Fudging Flyers');
    assert.equal(upd.plugin.hasRollback, true);

    // Grant newly requested permission, enable, and confirm enabled state persists across same-perm update
    store.grantPermission(inst.plugin.id, 'squad:sync');
    await manager.enable(inst.plugin.id);
    const updSamePerms = await ghStore.installFromStore('org.fshud.ttt-tactical-assistant');
    assert.equal(updSamePerms.plugin.enabled, true);
    assert.equal(updSamePerms.plugin.status, 'enabled');

    // 6. Uninstall cleanly removes plugin
    const removed = await manager.uninstall(inst.plugin.id);
    assert.equal(removed, true);
    assert.equal(manager.getStatus(inst.plugin.id), null);
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

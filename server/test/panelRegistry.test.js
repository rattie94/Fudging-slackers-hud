import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const sharedRegistryPath = path.join(REPO_ROOT, 'shared', 'panelRegistry.ts');
const desktopRegistryPath = path.join(REPO_ROOT, 'desktop', 'src', 'panelRegistry.ts');
const desktopMainPath = path.join(REPO_ROOT, 'desktop', 'src', 'main.ts');
const clientAppPath = path.join(REPO_ROOT, 'client', 'src', 'App.tsx');
const panelThemePath = path.join(REPO_ROOT, 'client', 'src', 'utils', 'panelTheme.ts');

test('desktop/src/panelRegistry.ts is synced byte-for-byte with shared/panelRegistry.ts', () => {
  const shared = fs.readFileSync(sharedRegistryPath, 'utf8').replace(/\r\n/g, '\n');
  const desktop = fs.readFileSync(desktopRegistryPath, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(desktop, shared);
});

test('PANEL_REGISTRY has unique IDs, valid defaults, and covers all expected panels', () => {
  const src = fs.readFileSync(sharedRegistryPath, 'utf8');
  const ids = [...src.matchAll(/^\s*id:\s*'([a-z]+)'/gm)].map((m) => m[1]);
  assert.ok(ids.length >= 21, `Expected at least 21 panels, found ${ids.length}`);
  assert.equal(new Set(ids).size, ids.length, 'Duplicate panel IDs found in PANEL_REGISTRY');
  assert.ok(ids.includes('settings'));
  assert.ok(ids.includes('powerzones'));
  assert.ok(ids.includes('bikeadvisor'));
  assert.ok(ids.includes('gears'));
  assert.ok(ids.includes('workout'));
  assert.ok(ids.includes('voice'));
  assert.ok(ids.includes('zrl'));
  assert.ok(ids.includes('ladder'));
  assert.ok(ids.includes('tt'));

  const defaultsMatches = [
    ...src.matchAll(/defaults:\s*\{\s*title:\s*'([^']+)'\s*,\s*width:\s*(\d+)\s*,\s*height:\s*(\d+)\s*,\s*minW:\s*(\d+)\s*,\s*minH:\s*(\d+)/g),
  ];
  assert.equal(defaultsMatches.length, ids.length, 'Every panel must define valid defaults');
  for (const [, title, w, h, minW, minH] of defaultsMatches) {
    assert.ok(title.trim().length > 0);
    assert.ok(Number(w) >= Number(minW), `${title}: width ${w} < minW ${minW}`);
    assert.ok(Number(h) >= Number(minH), `${title}: height ${h} < minH ${minH}`);
  }
});

test('desktop main.ts, client App.tsx, and panelTheme.ts consume the shared registry', () => {
  const sharedSrc = fs.readFileSync(sharedRegistryPath, 'utf8');
  const ids = [...sharedSrc.matchAll(/^\s*id:\s*'([a-z]+)'/gm)].map((m) => m[1]);

  const mainSrc = fs.readFileSync(desktopMainPath, 'utf8');
  assert.match(mainSrc, /from '\.\/panelRegistry\.js'/);
  assert.doesNotMatch(mainSrc, /const PANEL_DEFAULTS\s*:/);

  const themeSrc = fs.readFileSync(panelThemePath, 'utf8');
  assert.match(themeSrc, /ALL_THEME_PANEL_KEYS.*shared\/panelRegistry/);
  assert.match(themeSrc, /id:\s*'fs-charcoal'/);

  const appSrc = fs.readFileSync(clientAppPath, 'utf8');
  assert.match(appSrc, /MOD_PANEL_IDS/);
  for (const id of ids) {
    assert.ok(
      appSrc.includes(`'${id}'`),
      `client/src/App.tsx is missing standalone route handler for panel '${id}'`
    );
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_DIAGNOSTICS_JSON_BYTES,
  sanitizeDiagnosticsFileName,
  saveDiagnosticsJsonAtomically,
} from '../dist/diagnosticsSave.js';

test('sanitizeDiagnosticsFileName strips paths, neutralizes Windows reserved names, and enforces .json extension', () => {
  assert.equal(sanitizeDiagnosticsFileName('../../evil/report'), 'report.json');
  assert.equal(sanitizeDiagnosticsFileName('com.fs.demo-diagnostics.json'), 'com.fs.demo-diagnostics.json');
  assert.equal(sanitizeDiagnosticsFileName(''), 'plugin-diagnostics.json');
  assert.equal(sanitizeDiagnosticsFileName('CON'), 'plugin-diagnostics.json');
  assert.equal(sanitizeDiagnosticsFileName('NUL.json'), 'plugin-diagnostics.json');
  assert.equal(sanitizeDiagnosticsFileName('COM1.json'), 'plugin-diagnostics.json');
});

test('saveDiagnosticsJsonAtomically enforces .json, valid JSON, size cap, overwrite guard, reserved names, and atomic cleanup', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-diag-save-'));
  try {
    const validJson = JSON.stringify({ reportSchemaVersion: 1, ok: true }, null, 2);

    // Rejects Windows reserved filenames
    const reservedRes = saveDiagnosticsJsonAtomically(path.join(dir, 'CON.json'), validJson);
    assert.equal(reservedRes.saved, false);
    assert.match(reservedRes.error || '', /Reserved device filename/);

    // Rejects non-.json extension
    const nonJson = saveDiagnosticsJsonAtomically(path.join(dir, 'report.txt'), validJson);
    assert.equal(nonJson.saved, false);
    assert.match(nonJson.error || '', /\.json/);

    // Rejects invalid JSON
    const badJson = saveDiagnosticsJsonAtomically(path.join(dir, 'bad.json'), '{not-json');
    assert.equal(badJson.saved, false);
    assert.match(badJson.error || '', /valid JSON/);

    // Rejects oversized JSON (> 256 KB)
    const oversized = JSON.stringify({ data: 'x'.repeat(MAX_DIAGNOSTICS_JSON_BYTES + 100) });
    const tooBig = saveDiagnosticsJsonAtomically(path.join(dir, 'big.json'), oversized);
    assert.equal(tooBig.saved, false);
    assert.match(tooBig.error || '', /limit/);

    // Valid write succeeds
    const outPath = path.join(dir, 'out.json');
    const ok = saveDiagnosticsJsonAtomically(outPath, validJson);
    assert.equal(ok.saved, true);
    assert.equal(ok.fileName, 'out.json');
    assert.equal(fs.readFileSync(outPath, 'utf8'), validJson);

    // confirmOverwrite: false refuses to overwrite existing file
    const noOverwrite = saveDiagnosticsJsonAtomically(outPath, '{"updated":true}', {
      confirmOverwrite: false,
    });
    assert.equal(noOverwrite.saved, false);
    assert.equal(fs.readFileSync(outPath, 'utf8'), validJson);

    // Directory destination rejected
    const subDir = path.join(dir, 'subdir.json');
    fs.mkdirSync(subDir);
    const dirRes = saveDiagnosticsJsonAtomically(subDir, validJson);
    assert.equal(dirRes.saved, false);

    // Failed write to non-existent directory leaves no partial/tmp files
    const missingDirPath = path.join(dir, 'missing-dir', 'fail.json');
    const failRes = saveDiagnosticsJsonAtomically(missingDirPath, validJson);
    assert.equal(failRes.saved, false);
    assert.equal(fs.existsSync(missingDirPath), false);
    assert.deepEqual(
      fs.readdirSync(dir).filter((f) => f.includes('.tmp-')),
      []
    );

    // Rename failure preserves original file byte-for-byte and cleans up temp file
    const originalBytes = fs.readFileSync(outPath);
    const renameFail = saveDiagnosticsJsonAtomically(outPath, '{"replaced":true}', {
      confirmOverwrite: true,
      renameFn: () => {
        throw new Error('EACCES: simulated Windows file lock');
      },
    });
    assert.equal(renameFail.saved, false);
    assert.deepEqual(fs.readFileSync(outPath), originalBytes);
    assert.deepEqual(
      fs.readdirSync(dir).filter((f) => f.includes('.tmp-')),
      []
    );

    // Confirmed overwrite atomically replaces existing file
    const confirmedReplace = saveDiagnosticsJsonAtomically(outPath, '{"replaced":true}', {
      confirmOverwrite: true,
    });
    assert.equal(confirmedReplace.saved, true);
    assert.equal(fs.readFileSync(outPath, 'utf8'), '{"replaced":true}');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Phase 4B.4.3.2 concurrent saves and symlink/isolation checks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-diag-conc-'));
  try {
    const p1 = path.join(dir, 'a.json');
    const p2 = path.join(dir, 'b.json');
    const pFail = path.join(dir, 'missing', 'c.json');
    const [r1, r2, rFail] = await Promise.all([
      Promise.resolve().then(() => saveDiagnosticsJsonAtomically(p1, '{"plugin":"a"}')),
      Promise.resolve().then(() => saveDiagnosticsJsonAtomically(p2, '{"plugin":"b"}')),
      Promise.resolve().then(() => saveDiagnosticsJsonAtomically(pFail, '{"plugin":"c"}')),
    ]);
    assert.equal(r1.saved, true);
    assert.equal(r2.saved, true);
    assert.equal(rFail.saved, false);
    assert.equal(fs.readFileSync(p1, 'utf8'), '{"plugin":"a"}');
    assert.equal(fs.readFileSync(p2, 'utf8'), '{"plugin":"b"}');
    assert.deepEqual(
      fs.readdirSync(dir).filter((f) => f.includes('.tmp-')),
      []
    );

    // Symlink rejection test (if Windows environment permits symlink creation)
    const targetFile = path.join(dir, 'real.json');
    const linkFile = path.join(dir, 'link.json');
    fs.writeFileSync(targetFile, '{"real":true}', 'utf8');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(targetFile, linkFile, 'file');
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      const linkRes = saveDiagnosticsJsonAtomically(linkFile, '{"overwrite":true}', {
        confirmOverwrite: true,
      });
      assert.equal(linkRes.saved, false);
      assert.equal(fs.readFileSync(targetFile, 'utf8'), '{"real":true}');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

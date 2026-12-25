import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_DIAGNOSTICS_JSON_BYTES = 256 * 1024;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export function sanitizeDiagnosticsFileName(raw: unknown): string {
  const base = path.basename(String(raw ?? '').trim());
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^\.+/, '');
  if (!cleaned || WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    return 'plugin-diagnostics.json';
  }
  return cleaned.toLowerCase().endsWith('.json') ? cleaned : `${cleaned}.json`;
}

export interface AtomicJsonSaveResult {
  saved: boolean;
  fileName?: string;
  sizeBytes?: number;
  error?: string;
}

/**
 * Validates destination path (.json only, no symlinks/directories) and writes
 * bounded valid JSON atomically via a temporary sibling file so failed writes
 * never leave partial files behind.
 */
export function saveDiagnosticsJsonAtomically(
  selectedPath: string,
  jsonText: string,
  options: {
    confirmOverwrite?: boolean;
    renameFn?: (oldPath: string, newPath: string) => void;
  } = {}
): AtomicJsonSaveResult {
  if (typeof jsonText !== 'string' || !jsonText.trim()) {
    return { saved: false, error: 'Diagnostics JSON payload is empty.' };
  }
  const sizeBytes = Buffer.byteLength(jsonText, 'utf8');
  if (sizeBytes > MAX_DIAGNOSTICS_JSON_BYTES) {
    return {
      saved: false,
      error: `Diagnostics report exceeds the ${MAX_DIAGNOSTICS_JSON_BYTES} byte limit.`,
    };
  }
  try {
    JSON.parse(jsonText);
  } catch {
    return { saved: false, error: 'Diagnostics payload is not valid JSON.' };
  }

  if (path.extname(selectedPath).toLowerCase() !== '.json') {
    return { saved: false, error: 'Only .json diagnostics exports are permitted.' };
  }
  if (WINDOWS_RESERVED_NAME_RE.test(path.basename(selectedPath))) {
    return { saved: false, error: 'Reserved device filename is not permitted.' };
  }

  try {
    if (fs.existsSync(selectedPath)) {
      const lstat = fs.lstatSync(selectedPath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        return { saved: false, error: 'Selected destination is not a regular file.' };
      }
      if (options.confirmOverwrite === false) {
        return { saved: false, error: 'Destination file already exists.' };
      }
    }
  } catch {
    return { saved: false, error: 'Unable to inspect selected destination path.' };
  }

  const dir = path.dirname(selectedPath);
  const tmpPath = path.join(
    dir,
    `.${path.basename(selectedPath)}.tmp-${process.pid}-${crypto.randomUUID()}`
  );
  const renameImpl = options.renameFn ?? fs.renameSync;
  try {
    fs.writeFileSync(tmpPath, jsonText, { encoding: 'utf8', flag: 'wx' });
    renameImpl(tmpPath, selectedPath);
    return {
      saved: true,
      fileName: path.basename(selectedPath),
      sizeBytes,
    };
  } catch {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // ignore cleanup failure
    }
    return { saved: false, error: 'Failed to write diagnostics JSON file.' };
  }
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { validateDeclarativePanelDefinition } from './declarativePanel.js';
import { validatePluginManifestV2, type PluginManifestV2 } from './pluginManifest.js';
import {
  extractSafeZipToDir,
  isSafeZipEntryPath,
  MAX_PLUGIN_EXTRACTED_FILES,
  MAX_PLUGIN_PACKAGE_BYTES,
  MAX_PLUGIN_UNCOMPRESSED_BYTES,
  sha256Hex,
} from './safeZip.js';
import {
  FORBIDDEN_SANDBOX_EXTENSIONS,
  MAX_SANDBOX_ASSET_BYTES,
  MAX_SANDBOX_IFRAMES_PER_PLUGIN,
  validateSandboxedHtmlContent,
} from './sandboxedPanel.js';
import {
  MAX_WASM_BINARY_BYTES,
  MAX_WASM_MEMORY_PAGES,
  WASM_ABI_NAMESPACE,
} from './wasmPlugin.js';

export const MAX_PACKAGER_SINGLE_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_PACKAGER_PATH_LENGTH = 200;
export const MAX_PACKAGER_PATH_DEPTH = 12;

const DISALLOWED_DEV_DIRS = new Set(['node_modules', '.git', 'dist', 'release', 'build']);
const DISALLOWED_DEV_FILES = new Set(['.ds_store', 'thumbs.db']);
const DISALLOWED_DEV_EXTS = new Set(['.log', '.tmp', '.tsbuildinfo']);
const ALLOWED_WASM_IMPORTS = new Set([
  'telemetry_read',
  'storage_get',
  'storage_set',
  'storage_delete',
  'alert_emit',
]);

export interface PluginDirectoryValidationResult {
  valid: boolean;
  manifest?: PluginManifestV2;
  fileCount: number;
  totalBytes: number;
  errors: string[];
  warnings: string[];
}

export interface DeterministicPackResult {
  ok: boolean;
  zipBuffer?: Buffer;
  sha256?: string;
  fileCount: number;
  totalBytes: number;
  manifest?: PluginManifestV2;
  errors: string[];
  warnings: string[];
}

interface CollectedFile {
  relPath: string;
  data: Buffer;
  size: number;
}

function collectSafeFiles(
  rootDir: string
): { ok: boolean; files: CollectedFile[]; totalBytes: number; errors: string[] } {
  const errors: string[] = [];
  const files: CollectedFile[] = [];
  let totalBytes = 0;

  if (!fs.existsSync(rootDir)) {
    return { ok: false, files: [], totalBytes: 0, errors: ['Plugin directory does not exist'] };
  }
  const rootStat = fs.lstatSync(rootDir);
  if (rootStat.isSymbolicLink()) {
    return { ok: false, files: [], totalBytes: 0, errors: ['Plugin root directory cannot be a symlink'] };
  }
  if (!rootStat.isDirectory()) {
    return { ok: false, files: [], totalBytes: 0, errors: ['Plugin path is not a directory'] };
  }

  const resolvedRoot = path.resolve(rootDir);
  const stack: Array<{ absDir: string; relPrefix: string }> = [{ absDir: resolvedRoot, relPrefix: '' }];

  while (stack.length > 0) {
    const { absDir, relPrefix } = stack.pop()!;
    const entries = fs.readdirSync(absDir).sort();
    for (const name of entries) {
      const fullPath = path.join(absDir, name);
      const st = fs.lstatSync(fullPath);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      if (st.isSymbolicLink()) {
        errors.push(`Symlinks are prohibited: ${relPath}`);
        continue;
      }
      if (!isSafeZipEntryPath(relPath)) {
        errors.push(`Unsafe archive path or reserved name: ${relPath}`);
        continue;
      }
      if (relPath.length > MAX_PACKAGER_PATH_LENGTH || relPath.split('/').length > MAX_PACKAGER_PATH_DEPTH) {
        errors.push(`Path exceeds length or nesting depth limit: ${relPath}`);
        continue;
      }

      if (st.isDirectory()) {
        if (DISALLOWED_DEV_DIRS.has(name.toLowerCase())) {
          errors.push(`Disallowed directory in plugin package: ${relPath}`);
          continue;
        }
        stack.push({ absDir: fullPath, relPrefix: relPath });
        continue;
      }

      if (!st.isFile()) {
        errors.push(`Unsupported special file in plugin package: ${relPath}`);
        continue;
      }

      const lowerName = name.toLowerCase();
      const ext = path.extname(lowerName);
      if (DISALLOWED_DEV_FILES.has(lowerName) || DISALLOWED_DEV_EXTS.has(ext)) {
        errors.push(`Disallowed build/temporary file in plugin package: ${relPath}`);
        continue;
      }
      if (st.size > MAX_PACKAGER_SINGLE_FILE_BYTES) {
        errors.push(`File exceeds ${MAX_PACKAGER_SINGLE_FILE_BYTES} byte limit: ${relPath}`);
        continue;
      }

      totalBytes += st.size;
      if (files.length >= MAX_PLUGIN_EXTRACTED_FILES) {
        errors.push(`Package exceeds ${MAX_PLUGIN_EXTRACTED_FILES} file limit`);
        break;
      }
      if (totalBytes > MAX_PLUGIN_UNCOMPRESSED_BYTES) {
        errors.push(`Package exceeds ${MAX_PLUGIN_UNCOMPRESSED_BYTES} byte total size limit`);
        break;
      }

      files.push({ relPath, data: fs.readFileSync(fullPath), size: st.size });
    }
  }

  files.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
  return { ok: errors.length === 0, files, totalBytes, errors };
}

function validateCollectedFiles(
  collected: { ok: boolean; files: CollectedFile[]; totalBytes: number; errors: string[] }
): PluginDirectoryValidationResult {
  const errors = [...collected.errors];
  const warnings: string[] = [];

  const manifestFile = collected.files.find((f) => f.relPath === 'fshud-plugin.json');
  if (!manifestFile) {
    errors.push('Missing required fshud-plugin.json at package root');
    return {
      valid: false,
      fileCount: collected.files.length,
      totalBytes: collected.totalBytes,
      errors,
      warnings,
    };
  }

  let manifest: PluginManifestV2 | undefined;
  try {
    const rawManifest = JSON.parse(manifestFile.data.toString('utf8'));
    const res = validatePluginManifestV2(rawManifest);
    if (!res.valid || !res.manifest) {
      errors.push(...res.errors);
    } else {
      manifest = res.manifest;
    }
  } catch (err) {
    errors.push(`Malformed fshud-plugin.json: ${err instanceof Error ? err.message : 'invalid JSON'}`);
  }

  if (!manifest) {
    return {
      valid: false,
      fileCount: collected.files.length,
      totalBytes: collected.totalBytes,
      errors,
      warnings,
    };
  }

  const fileMap = new Map(collected.files.map((f) => [f.relPath, f]));

  // Reject forbidden executable extensions across package (allow .wasm only for worker compute.entry)
  for (const f of collected.files) {
    const ext = path.extname(f.relPath).toLowerCase();
    if (FORBIDDEN_SANDBOX_EXTENSIONS.has(ext)) {
      if (manifest.tier === 'worker' && ext === '.wasm' && manifest.compute?.entry === f.relPath) {
        continue;
      }
      errors.push(`Forbidden executable or binary file type: ${f.relPath}`);
    }
  }

  if (manifest.permissions.length > 0) {
    warnings.push(
      `Plugin requests permissions (${manifest.permissions.join(', ')}); users must explicitly grant them before enabling.`
    );
  }

  if (manifest.tier === 'declarative') {
    for (const p of manifest.panels) {
      const entry = fileMap.get(p.entry);
      if (!entry) {
        errors.push(`Missing declarative panel entry: ${p.entry}`);
        continue;
      }
      try {
        const rawPanel = JSON.parse(entry.data.toString('utf8'));
        const res = validateDeclarativePanelDefinition(rawPanel);
        if (!res.valid) {
          errors.push(`Invalid declarative panel ${p.entry}: ${res.errors.join('; ')}`);
        }
      } catch (err) {
        errors.push(`Malformed declarative panel ${p.entry}: ${err instanceof Error ? err.message : 'invalid JSON'}`);
      }
    }
  } else if (manifest.tier === 'sandboxed-ui') {
    if (manifest.panels.length > MAX_SANDBOX_IFRAMES_PER_PLUGIN) {
      errors.push(`Sandboxed UI plugin exceeds maximum ${MAX_SANDBOX_IFRAMES_PER_PLUGIN} panels`);
    }
    for (const p of manifest.panels) {
      const ext = path.extname(p.entry).toLowerCase();
      if (ext !== '.html' && ext !== '.htm') {
        errors.push(`Sandboxed panel entry must be .html/.htm: ${p.entry}`);
        continue;
      }
      const entry = fileMap.get(p.entry);
      if (!entry) {
        errors.push(`Missing sandboxed panel entry: ${p.entry}`);
        continue;
      }
      const html = entry.data.toString('utf8');
      const htmlCheck = validateSandboxedHtmlContent(html);
      if (!htmlCheck.valid) {
        errors.push(`Invalid sandboxed HTML ${p.entry}: ${htmlCheck.errors.join('; ')}`);
      }
      // Verify local script/stylesheet references resolve cleanly inside package
      const entryDir = path.posix.dirname(p.entry);
      for (const m of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
        const ref = m[1].trim();
        if (!ref || /^(https?:|\/\/|data:|blob:|javascript:)/i.test(ref)) continue;
        const cleanRef = ref.split('?')[0].split('#')[0];
        const joined = entryDir === '.' ? cleanRef : path.posix.normalize(`${entryDir}/${cleanRef}`);
        const assetFile = fileMap.get(joined);
        if (!assetFile) {
          errors.push(`Missing local asset referenced by ${p.entry}: ${cleanRef}`);
        } else if (assetFile.size > MAX_SANDBOX_ASSET_BYTES) {
          errors.push(`Local asset exceeds ${MAX_SANDBOX_ASSET_BYTES} byte limit: ${joined}`);
        }
      }
    }
  } else if (manifest.tier === 'worker') {
    const computeEntry = manifest.compute?.entry;
    const wasmFile = computeEntry ? fileMap.get(computeEntry) : undefined;
    if (!wasmFile) {
      errors.push(`Missing WASM compute entry: ${String(computeEntry)}`);
    } else if (wasmFile.size <= 0 || wasmFile.size > MAX_WASM_BINARY_BYTES) {
      errors.push(`WASM binary exceeds ${MAX_WASM_BINARY_BYTES} byte limit: ${wasmFile.relPath}`);
    } else {
      const wasmBytes = new Uint8Array(wasmFile.data);
      if (!WebAssembly.validate(wasmBytes)) {
        errors.push(`Invalid WASM binary (failed WebAssembly.validate): ${wasmFile.relPath}`);
      } else {
        try {
          const mod = new WebAssembly.Module(wasmBytes);
          for (const imp of WebAssembly.Module.imports(mod)) {
            if (imp.module === 'env' && imp.name === 'memory' && imp.kind === 'memory') continue;
            if (imp.module === WASM_ABI_NAMESPACE && ALLOWED_WASM_IMPORTS.has(imp.name) && imp.kind === 'function') {
              continue;
            }
            errors.push(`Disallowed WASM import in ${wasmFile.relPath}: ${imp.module}.${imp.name} (${imp.kind})`);
          }
          const exports = WebAssembly.Module.exports(mod);
          const exportName = manifest.compute?.exportName || 'fs_compute';
          if (!exports.some((e) => e.name === exportName && e.kind === 'function')) {
            errors.push(`Missing exported WASM function "${exportName}" in ${wasmFile.relPath}`);
          }
        } catch (err) {
          errors.push(`Failed to inspect WASM module ${wasmFile.relPath}: ${err instanceof Error ? err.message : 'invalid module'}`);
        }
      }
      if (MAX_WASM_MEMORY_PAGES !== 16) {
        warnings.push('Non-standard WASM memory page configuration detected.');
      }
    }
  }

  return {
    valid: errors.length === 0,
    manifest,
    fileCount: collected.files.length,
    totalBytes: collected.totalBytes,
    errors,
    warnings,
  };
}

export function buildDeterministicZip(entries: Array<{ path: string; data: Buffer }>): Buffer {
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  // Fixed DOS date/time (1980-01-01 00:00:00) for byte-identical deterministic output
  const fixedDosTime = 0x0000;
  const fixedDosDate = 0x0021;

  for (const entry of sorted) {
    const nameBuf = Buffer.from(entry.path, 'utf8');
    const raw = entry.data;
    const crc = zlib.crc32(raw) >>> 0;
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const compBuf = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(fixedDosTime, 10);
    lfh.writeUInt16LE(fixedDosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(compBuf.length, 18);
    lfh.writeUInt32LE(raw.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf, compBuf);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(0x031e, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(fixedDosTime, 12);
    cdh.writeUInt16LE(fixedDosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cdh.writeUInt32LE(offset, 42);
    cdParts.push(cdh, nameBuf);

    offset += 30 + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

export function validatePluginDirectory(pluginDir: string): PluginDirectoryValidationResult {
  const collected = collectSafeFiles(pluginDir);
  return validateCollectedFiles(collected);
}

export function packPluginDirectory(pluginDir: string): DeterministicPackResult {
  const collected = collectSafeFiles(pluginDir);
  const validation = validateCollectedFiles(collected);
  if (!validation.valid || !validation.manifest) {
    return {
      ok: false,
      fileCount: validation.fileCount,
      totalBytes: validation.totalBytes,
      manifest: validation.manifest,
      errors: validation.errors,
      warnings: validation.warnings,
    };
  }

  const entries = collected.files.map((f) => ({
    path: f.relPath,
    data: f.data,
  }));
  const zipBuffer = buildDeterministicZip(entries);
  if (zipBuffer.length > MAX_PLUGIN_PACKAGE_BYTES) {
    return {
      ok: false,
      fileCount: collected.files.length,
      totalBytes: collected.totalBytes,
      manifest: validation.manifest,
      errors: [`Packed ZIP exceeds ${MAX_PLUGIN_PACKAGE_BYTES} byte limit`],
      warnings: validation.warnings,
    };
  }

  return {
    ok: true,
    zipBuffer,
    sha256: sha256Hex(zipBuffer),
    fileCount: collected.files.length,
    totalBytes: collected.totalBytes,
    manifest: validation.manifest,
    errors: [],
    warnings: validation.warnings,
  };
}

export async function validatePluginZipBuffer(
  zipBuffer: Buffer
): Promise<PluginDirectoryValidationResult & { sha256: string }> {
  const sha256 = sha256Hex(zipBuffer);
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-plugin-validate-'));
  try {
    extractSafeZipToDir(zipBuffer, stagingDir);
    const res = validatePluginDirectory(stagingDir);
    return { ...res, sha256 };
  } catch (err) {
    return {
      valid: false,
      fileCount: 0,
      totalBytes: 0,
      errors: [err instanceof Error ? err.message : 'ZIP validation failed'],
      warnings: [],
      sha256,
    };
  } finally {
    fs.rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const MAX_PLUGIN_PACKAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_PLUGIN_EXTRACTED_FILES = 200;
export const MAX_PLUGIN_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB zip-bomb guard

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const UNIX_REGULAR_FILE = 0o100000;
const UNIX_DIRECTORY = 0o040000;
const UNIX_TYPE_MASK = 0o170000;
const WIN_ATTR_REPARSE_POINT = 0x0400;
const WIN_RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

export interface SafeZipEntry {
  path: string;
  data: Buffer;
}

export function isSafeZipEntryPath(rawPath: string): boolean {
  if (!rawPath || typeof rawPath !== 'string') return false;
  if (/[\x00-\x1f]/.test(rawPath)) return false;
  if (rawPath.includes('\\') || rawPath.includes(':')) return false;
  if (rawPath.startsWith('/') || rawPath.startsWith('~')) return false;
  const trimmed = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  if (!trimmed) return false;
  const segments = trimmed.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') return false;
    if (/[. ]$/.test(seg)) return false;
    if (WIN_RESERVED_NAME_RE.test(seg)) return false;
  }
  return true;
}

export function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 22 - 65535);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Parses and validates a ZIP buffer using Node built-in zlib, enforcing
 * EOCD boundary checks, LFH<->CDH consistency, CRC32, duplicate/case/Unicode
 * collision checks, special-file/reparse-point rejection, non-overlapping regions,
 * compression/size/file-count caps, and Windows/POSIX path safety.
 */
export function parseSafeZipBuffer(buf: Buffer): SafeZipEntry[] {
  if (!Buffer.isBuffer(buf) || buf.length < 22) {
    throw new Error('Invalid ZIP package: buffer too small');
  }
  if (buf.length > MAX_PLUGIN_PACKAGE_BYTES) {
    throw new Error(
      `Plugin package (${buf.length} bytes) exceeds maximum (${MAX_PLUGIN_PACKAGE_BYTES} bytes)`
    );
  }

  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP package: valid End of Central Directory at archive boundary not found');
  }

  const diskNo = buf.readUInt16LE(eocdOffset + 4);
  const cdDiskNo = buf.readUInt16LE(eocdOffset + 6);
  if (diskNo !== 0 || cdDiskNo !== 0) {
    throw new Error('Multi-disk ZIP archives are not supported');
  }

  const totalEntriesDisk = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntriesDisk !== totalEntries) {
    throw new Error('Invalid ZIP package: mismatched Central Directory entry counts');
  }
  if (totalEntries > MAX_PLUGIN_EXTRACTED_FILES) {
    throw new Error(
      `Plugin package contains ${totalEntries} entries (max ${MAX_PLUGIN_EXTRACTED_FILES})`
    );
  }
  if (cdOffset + cdSize !== eocdOffset) {
    throw new Error('Invalid ZIP package: Central Directory must end exactly at EOCD');
  }

  const entries: SafeZipEntry[] = [];
  const seenNormalizedPaths = new Set<string>();
  const occupiedRanges: Array<{ start: number; end: number }> = [];
  let totalUncompressed = 0;
  let cursor = cdOffset;

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > cdOffset + cdSize || buf.readUInt32LE(cursor) !== CD_SIG) {
      throw new Error('Invalid ZIP package: malformed Central Directory header');
    }

    const flags = buf.readUInt16LE(cursor + 8);
    const method = buf.readUInt16LE(cursor + 10);
    const cdCrc32 = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const externalAttrs = buf.readUInt32LE(cursor + 38);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd + extraLen + commentLen > cdOffset + cdSize) {
      throw new Error('Invalid ZIP package: Central Directory entry out of bounds');
    }

    const entryName = buf.toString('utf8', nameStart, nameEnd);
    cursor = nameEnd + extraLen + commentLen;

    // Reject symlinks, FIFOs, sockets, char/block devices, and Windows reparse points
    const unixMode = (externalAttrs >>> 16) & UNIX_TYPE_MASK;
    if (unixMode !== 0 && unixMode !== UNIX_REGULAR_FILE && unixMode !== UNIX_DIRECTORY) {
      throw new Error(`Unsafe ZIP entry rejected (special file/symlink): ${entryName}`);
    }
    if ((externalAttrs & WIN_ATTR_REPARSE_POINT) !== 0) {
      throw new Error(`Unsafe ZIP entry rejected (Windows reparse point): ${entryName}`);
    }

    if ((flags & 0x01) !== 0) {
      throw new Error(`Encrypted ZIP entries are not supported: ${entryName}`);
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Unsupported ZIP compression method ${method} for ${entryName}`);
    }

    if (!isSafeZipEntryPath(entryName)) {
      throw new Error(`Unsafe ZIP entry path rejected: ${entryName}`);
    }

    const normalizedKey = entryName.replace(/\/$/, '').normalize('NFC').toLowerCase();
    if (seenNormalizedPaths.has(normalizedKey)) {
      throw new Error(`Duplicate or colliding ZIP entry path rejected: ${entryName}`);
    }
    seenNormalizedPaths.add(normalizedKey);

    if (entryName.endsWith('/')) {
      continue;
    }

    if (entries.length >= MAX_PLUGIN_EXTRACTED_FILES) {
      throw new Error(`Extracted file count exceeds maximum (${MAX_PLUGIN_EXTRACTED_FILES})`);
    }

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff
    ) {
      throw new Error('ZIP64 archives are not supported');
    }

    const remainingBudget = MAX_PLUGIN_UNCOMPRESSED_BYTES - totalUncompressed;
    if (uncompressedSize > remainingBudget) {
      throw new Error(
        `Extracted size exceeds maximum (${MAX_PLUGIN_UNCOMPRESSED_BYTES} bytes)`
      );
    }

    if (localHeaderOffset + 30 > cdOffset || buf.readUInt32LE(localHeaderOffset) !== LFH_SIG) {
      throw new Error(`Invalid local file header for ${entryName}`);
    }

    const lfhFlags = buf.readUInt16LE(localHeaderOffset + 6);
    const lfhMethod = buf.readUInt16LE(localHeaderOffset + 8);
    const lfhCrc32 = buf.readUInt32LE(localHeaderOffset + 14);
    const lfhCompressedSize = buf.readUInt32LE(localHeaderOffset + 18);
    const lfhUncompressedSize = buf.readUInt32LE(localHeaderOffset + 22);
    const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);

    if (localHeaderOffset + 30 + lfhNameLen + lfhExtraLen > cdOffset) {
      throw new Error(`Local file header out of bounds for ${entryName}`);
    }

    const lfhName = buf.toString(
      'utf8',
      localHeaderOffset + 30,
      localHeaderOffset + 30 + lfhNameLen
    );
    if (lfhName !== entryName) {
      throw new Error(`Local/Central header filename mismatch for ${entryName}`);
    }
    if (lfhFlags !== flags || lfhMethod !== method) {
      throw new Error(`Local/Central header flags or method mismatch for ${entryName}`);
    }

    const usesDataDescriptor = (flags & 0x08) !== 0;
    if (!usesDataDescriptor) {
      if (
        lfhCrc32 !== cdCrc32 ||
        lfhCompressedSize !== compressedSize ||
        lfhUncompressedSize !== uncompressedSize
      ) {
        throw new Error(`Local/Central header size or CRC mismatch for ${entryName}`);
      }
    } else {
      const zeroOrMatches =
        (lfhCrc32 === 0 && lfhCompressedSize === 0 && lfhUncompressedSize === 0) ||
        (lfhCrc32 === cdCrc32 &&
          lfhCompressedSize === compressedSize &&
          lfhUncompressedSize === uncompressedSize);
      if (!zeroOrMatches) {
        throw new Error(`Inconsistent data-descriptor Local File Header for ${entryName}`);
      }
    }

    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      throw new Error(`Compressed payload overlaps Central Directory for ${entryName}`);
    }

    for (const r of occupiedRanges) {
      if (localHeaderOffset < r.end && dataEnd > r.start) {
        throw new Error(`Overlapping ZIP data region detected for ${entryName}`);
      }
    }
    occupiedRanges.push({ start: localHeaderOffset, end: dataEnd });

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressedSlice);
    } else {
      const entryMaxOutput = Math.min(uncompressedSize, remainingBudget);
      data = zlib.inflateRawSync(compressedSlice, {
        maxOutputLength: entryMaxOutput,
      });
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`Uncompressed size mismatch for ${entryName}`);
    }

    const actualCrc32 = zlib.crc32(data) >>> 0;
    if (actualCrc32 !== cdCrc32) {
      throw new Error(
        `CRC32 mismatch for ${entryName}: expected ${cdCrc32.toString(16)}, got ${actualCrc32.toString(16)}`
      );
    }

    totalUncompressed += data.length;
    entries.push({ path: entryName, data });
  }

  if (cursor !== cdOffset + cdSize) {
    throw new Error('Invalid ZIP package: trailing bytes in Central Directory');
  }

  return entries;
}

export function extractSafeZipToDir(buf: Buffer, targetDir: string): string[] {
  const entries = parseSafeZipBuffer(buf);
  const resolvedRoot = path.resolve(targetDir);
  fs.mkdirSync(resolvedRoot, { recursive: true });

  const written: string[] = [];
  for (const entry of entries) {
    const dest = path.resolve(resolvedRoot, entry.path);
    if (!dest.startsWith(resolvedRoot + path.sep)) {
      throw new Error(`Path traversal detected during extraction: ${entry.path}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, entry.data);
    written.push(entry.path);
  }
  return written;
}

import fs from 'node:fs';
import path from 'node:path';
import type { PanelId } from './panelRegistry.js';

export interface SavedBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
}

export interface HudProfile {
  id: string;
  name: string;
  openPanels: PanelId[];
  bounds: Record<string, SavedBounds>;
  updatedAt: number;
}

export interface ProfileStore {
  activeProfileId: string;
  lockPositions: boolean;
  profiles: HudProfile[];
}

export function getDefaultProfileStore(): ProfileStore {
  const now = Date.now();
  return {
    activeProfileId: 'default',
    lockPositions: false,
    profiles: [
      {
        id: 'default',
        name: 'Default FS',
        openPanels: ['livedata', 'nearby', 'route'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'racing-minimal',
        name: 'Racing Minimal',
        openPanels: ['livedata', 'packradar', 'route', 'chasecards'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'crit-sprint',
        name: 'Crit / Sprint Race',
        openPanels: ['livedata', 'packradar', 'nearby', 'route', 'groups'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'chase-race',
        name: 'Chase Race',
        openPanels: ['chasecards', 'chasehud', 'livedata', 'nearby', 'route'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'ttt-captain',
        name: 'TTT Captain',
        openPanels: ['ttt', 'livedata', 'packradar', 'route', 'nearby'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'climber',
        name: 'Climber',
        openPanels: ['livedata', 'route', 'routecard', 'groups'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'broadcast-tv',
        name: 'Broadcast / 2nd Monitor',
        openPanels: ['livedata', 'powerzones', 'packradar', 'nearby', 'groups', 'map', 'route', 'chasecards'],
        bounds: {},
        updatedAt: now,
      },
      {
        id: 'minimal-streamer',
        name: 'Minimalist Streamer',
        openPanels: ['livedata', 'route'],
        bounds: {},
        updatedAt: now,
      },
    ],
  };
}

function createUniqueBackupPath(filePath: string): string {
  const firstCandidate = `${filePath}.bak`;
  if (!fs.existsSync(firstCandidate)) {
    return firstCandidate;
  }
  const stamp = Date.now();
  for (let i = 0; i < 1000; i++) {
    const suffix = i === 0 ? `${stamp}` : `${stamp}-${i}`;
    const candidate = `${filePath}.${suffix}.bak`;
    if (!fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Unable to allocate a unique backup path for ${filePath}`);
}

export function loadOrInitProfileStore(
  filePath: string
): { store: ProfileStore; initialized: boolean; backupPath?: string } {
  if (!fs.existsSync(filePath)) {
    const fresh = getDefaultProfileStore();
    writeProfileStoreFile(filePath, fresh);
    return { store: fresh, initialized: true };
  }

  const originalBytes = fs.readFileSync(filePath);
  let parsed: ProfileStore | null = null;
  try {
    parsed = JSON.parse(originalBytes.toString('utf8')) as ProfileStore;
  } catch {
    parsed = null;
  }

  if (parsed && Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
    return { store: parsed, initialized: false };
  }

  // Existing file is empty, invalid JSON, or has an empty profiles array.
  // Create and verify a byte-for-byte backup before re-initializing.
  const backupPath = createUniqueBackupPath(filePath);
  try {
    fs.writeFileSync(backupPath, originalBytes);
    const verifiedBytes = fs.readFileSync(backupPath);
    if (Buffer.compare(originalBytes, verifiedBytes) !== 0) {
      throw new Error('Backup byte-for-byte verification failed');
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Refusing to overwrite ${filePath}: failed to create verified backup at ${backupPath} (${detail})`
    );
  }

  const fresh = getDefaultProfileStore();
  writeProfileStoreFile(filePath, fresh);
  return { store: fresh, initialized: true, backupPath };
}

export function writeProfileStoreFile(filePath: string, store: ProfileStore): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(store, null, 2), 'utf8');
}

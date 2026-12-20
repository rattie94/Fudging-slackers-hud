import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { ChaseEngine } from '../chase/engine.js';

export interface ZwiftLogSnapshot {
  watching: boolean;
  logPath: string;
  exists: boolean;
  detectedSubgroup: string | null;
  detectedWorld: string | null;
  detectedRoute: string | null;
  detectedCheckpoint: { current: number; total: number } | null;
  detectedRiderId: number | null;
  lastLineTs: number | null;
}

const WORLD_NAMES: Record<number, string> = {
  1: 'Watopia (1)',
  2: 'Richmond (2)',
  3: 'London (3)',
  4: 'New York (4)',
  5: 'Innsbruck (5)',
  6: 'Bologna (6)',
  7: 'Yorkshire (7)',
  8: 'Crit City (8)',
  9: 'Makuri Islands (9)',
  10: 'France (10)',
  11: 'Paris (11)',
  13: 'Scotland (13)',
  14: 'World 14',
};

function collectLinuxZwiftLogCandidates(): string[] {
  const home = os.homedir();
  const user = path.basename(home);
  const candidates: string[] = [
    path.join(home, 'Documents', 'Zwift', 'Logs', 'Log.txt'),
  ];

  // Common Wine & Lutris prefixes
  const winePrefixes = [
    path.join(home, '.wine'),
    path.join(home, 'Games', 'zwift'),
    path.join(home, 'Games', 'Zwift'),
    path.join(home, '.local', 'share', 'wineprefixes', 'zwift'),
  ];

  // Scan Steam Proton compatdata prefixes (e.g. ~/.steam/steam/steamapps/compatdata/*/pfx)
  const compatRoots = [
    path.join(home, '.steam', 'steam', 'steamapps', 'compatdata'),
    path.join(home, '.local', 'share', 'Steam', 'steamapps', 'compatdata'),
    path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam', 'steamapps', 'compatdata'),
  ];
  for (const root of compatRoots) {
    try {
      if (fs.existsSync(root)) {
        for (const entry of fs.readdirSync(root)) {
          winePrefixes.push(path.join(root, entry, 'pfx'));
        }
      }
    } catch {
      // ignore unreadable dirs
    }
  }

  // Scan Bottles prefixes
  const bottlesRoots = [
    path.join(home, '.local', 'share', 'bottles', 'bottles'),
    path.join(home, '.var', 'app', 'com.usebottles.bottles', 'data', 'bottles', 'bottles'),
  ];
  for (const root of bottlesRoots) {
    try {
      if (fs.existsSync(root)) {
        for (const entry of fs.readdirSync(root)) {
          winePrefixes.push(path.join(root, entry));
        }
      }
    } catch {
      // ignore
    }
  }

  const winUsers = Array.from(new Set([user, 'steamuser', 'Public', 'user']));
  for (const prefix of winePrefixes) {
    for (const u of winUsers) {
      candidates.push(
        path.join(prefix, 'drive_c', 'users', u, 'AppData', 'Local', 'Zwift', 'logs', 'Log.txt'),
        path.join(prefix, 'drive_c', 'users', u, 'Documents', 'Zwift', 'Logs', 'Log.txt'),
        path.join(prefix, 'drive_c', 'users', u, 'My Documents', 'Zwift', 'Logs', 'Log.txt')
      );
    }
  }

  return candidates;
}

function resolveDefaultLogPath(): string {
  if (process.platform === 'darwin') {
    const macCandidates = [
      path.join(os.homedir(), 'Library', 'Application Support', 'Zwift', 'Logs', 'Log.txt'),
      path.join(os.homedir(), 'Documents', 'Zwift', 'Logs', 'Log.txt'),
    ];
    for (const c of macCandidates) {
      if (fs.existsSync(c)) return c;
    }
    return macCandidates[0];
  }

  if (process.platform === 'linux') {
    const existing = collectLinuxZwiftLogCandidates()
      .filter((c) => fs.existsSync(c))
      .map((c) => {
        try {
          return { path: c, mtimeMs: fs.statSync(c).mtimeMs };
        } catch {
          return { path: c, mtimeMs: 0 };
        }
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (existing.length > 0) return existing[0].path;
    return path.join(os.homedir(), '.wine', 'drive_c', 'users', path.basename(os.homedir()), 'Documents', 'Zwift', 'Logs', 'Log.txt');
  }

  const localAppData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    path.join(localAppData, 'Zwift', 'logs', 'Log.txt'),
    path.join(os.homedir(), 'Documents', 'Zwift', 'Logs', 'Log.txt'),
    path.join(os.homedir(), 'OneDrive', 'Documents', 'Zwift', 'Logs', 'Log.txt'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

/**
 * Tails Zwift's local Windows/macOS Log.txt (`%LOCALAPPDATA%/Zwift/logs/Log.txt`
 * or `Documents/Zwift/Logs/Log.txt`) independently without requiring any third-party tool.
 */
export class ZwiftLogWatcher {
  private logPath: string;
  private timer: NodeJS.Timeout | null = null;
  private offset = 0;
  private snapshot: ZwiftLogSnapshot;

  constructor(
    private engine: ChaseEngine,
    private onBroadcast: () => void,
    customPath?: string
  ) {
    this.logPath = customPath || resolveDefaultLogPath();
    this.snapshot = {
      watching: false,
      logPath: this.logPath,
      exists: fs.existsSync(this.logPath),
      detectedSubgroup: null,
      detectedWorld: null,
      detectedRoute: null,
      detectedCheckpoint: null,
      detectedRiderId: null,
      lastLineTs: null,
    };
  }

  public getSnapshot(): ZwiftLogSnapshot {
    this.snapshot.exists = fs.existsSync(this.logPath);
    return { ...this.snapshot };
  }

  public setPath(newPath: string) {
    const trimmed = newPath.trim();
    // If user passes a folder path (e.g. C:\Users\<user>\AppData\Local\Zwift\logs), append Log.txt
    const resolved =
      fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory()
        ? path.join(trimmed, 'Log.txt')
        : trimmed;
    this.logPath = resolved;
    this.offset = 0;
    this.snapshot.logPath = resolved;
    this.snapshot.exists = fs.existsSync(resolved);
  }

  public start(customPath?: string) {
    if (customPath) {
      this.setPath(customPath);
    }
    this.stop();

    if (fs.existsSync(this.logPath)) {
      const stat = fs.statSync(this.logPath);
      // Read up to last 4MB on attach so earlier GAME_LoadLevel / Group Events lines are caught
      this.offset = Math.max(0, stat.size - 4 * 1024 * 1024);
      this.readNewLines();
    }

    this.snapshot.watching = true;
    this.timer = setInterval(() => this.readNewLines(), 1500);
  }

  public stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.snapshot.watching = false;
  }

  private readNewLines() {
    if (!fs.existsSync(this.logPath)) {
      this.snapshot.exists = false;
      return;
    }
    this.snapshot.exists = true;

    try {
      const stat = fs.statSync(this.logPath);
      if (stat.size < this.offset) {
        this.offset = 0;
      }
      if (stat.size === this.offset) return;

      const bytesToRead = stat.size - this.offset;
      const buf = Buffer.alloc(bytesToRead);
      const fd = fs.openSync(this.logPath, 'r');
      try {
        fs.readSync(fd, buf, 0, bytesToRead, this.offset);
      } finally {
        fs.closeSync(fd);
      }
      this.offset = stat.size;

      const lines = buf.toString('utf8').split(/\r?\n/);
      let changed = false;

      for (const line of lines) {
        if (!line) continue;
        if (this.parseLine(line)) {
          changed = true;
        }
      }

      if (changed) {
        this.snapshot.lastLineTs = Date.now();
        this.onBroadcast();
      }
    } catch {
      // File may be briefly locked by Zwift; ignore and retry next tick
    }
  }

  private parseLine(line: string): boolean {
    let updated = false;

    // Group Events subgroup line:
    // INFO LEVEL: [Group Events] External signup for group "...", subgroup "... (E)", ...
    const groupSgMatch =
      line.match(/\[Group Events\].*subgroup\s+"[^"]*\(([A-E])\)"/i) ||
      line.match(/subgroup\s*(?:label|category)?[:=\s]+([A-E])\b/i);
    if (groupSgMatch && !line.includes('Un-signup')) {
      const pen = `PEN ${groupSgMatch[1].toUpperCase()}`;
      this.snapshot.detectedSubgroup = pen;
      this.engine.updateConfig({ chaserPen: pen });
      updated = true;
    }

    // World load line: GAME_LoadLevel()  worldID = 1
    const loadLevelMatch = line.match(/GAME_LoadLevel\(\)\s+worldID\s*=\s*(\d+)/i);
    if (loadLevelMatch) {
      const id = Number(loadLevelMatch[1]);
      if (id > 0) {
        const worldName = WORLD_NAMES[id] || `World ${id}`;
        this.snapshot.detectedWorld = worldName;
        this.engine.setRouteMeta({ worldName });
        updated = true;
      }
    }

    // Fallback live world hint from HUD_Notify lines
    const hudWorldMatch = line.match(/HUD_Notify:.*\bis now riding in\s+([A-Za-z0-9 ]+)/i);
    if (hudWorldMatch && !this.snapshot.detectedWorld) {
      const worldName = hudWorldMatch[1].trim();
      this.snapshot.detectedWorld = worldName;
      this.engine.setRouteMeta({ worldName });
      updated = true;
    }

    // Route + checkpoint lines from Zwift Log.txt:
    // [Route] Hit checkpoint 7 out of 233 on route: "  Watopia's Waistband"
    const cpMatch = line.match(
      /\[Route\]\s+Hit checkpoint\s+(\d+)\s+out of\s+(\d+)\s+on route:\s*"([^"]+)"/i
    );
    if (cpMatch) {
      const current = Number(cpMatch[1]);
      const total = Number(cpMatch[2]);
      const routeName = cpMatch[3].trim();
      this.snapshot.detectedRoute = routeName;
      this.snapshot.detectedCheckpoint = { current, total };
      this.engine.applyZwiftRoute(
        { name: routeName, world: this.snapshot.detectedWorld ?? undefined },
        current,
        total
      );
      updated = true;
    } else {
      const routeIdMatch =
        line.match(/\broute_?id\s*[:=]\s*(\d{6,12})\b/i) ||
        line.match(/\bRoute\s+ID\s*[:=]\s*(\d{6,12})\b/i);
      const routeStartMatch =
        line.match(/Found Start Position on Route:\s*([^,\r\n]+)/i) ||
        line.match(/user_route_name:\s*"([^"]+)"/i) ||
        line.match(/(?:Selected|Active)\s+Route:\s*"?([^",\r\n]+)"?/i) ||
        line.match(/\broute_name[:=\s]+"([^"]+)"/i) ||
        line.match(/StartRoute\([^)]*"([^"]+)"/i);
      if (routeStartMatch) {
        const routeName = routeStartMatch[1].trim();
        if (routeName) {
          this.snapshot.detectedRoute = routeName;
          this.engine.applyZwiftRoute({
            id: routeIdMatch ? Number(routeIdMatch[1]) : undefined,
            name: routeName,
            world: this.snapshot.detectedWorld ?? undefined,
          });
          updated = true;
        }
      } else if (routeIdMatch) {
        const routeId = Number(routeIdMatch[1]);
        if (routeId > 0) {
          this.engine.applyZwiftRoute({
            id: routeId,
            world: this.snapshot.detectedWorld ?? undefined,
          });
          updated = true;
        }
      }
    }

    // Player ID detection
    const playerMatch = line.match(/(?:playerId|athleteId|ProfileId)[:=\s]+(\d{4,10})/i);
    if (playerMatch) {
      this.snapshot.detectedRiderId = Number(playerMatch[1]);
      updated = true;
    }

    return updated;
  }
}

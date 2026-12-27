import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MatchupState, RosterRider, RouteSegmentInfo } from '../types.js';

export interface SavedZwiftCredentials {
  username: string;
  password: string;
  monitorUsername?: string;
  monitorPassword?: string;
}

interface EncryptedAuthRecord {
  username: string;
  monitorUsername?: string;
  encryptedPassword: string;
  encryptedMonitorPassword?: string;
  autoConnect: boolean;
}

export interface PersistedState {
  roster?: RosterRider[];
  matchup?: Partial<MatchupState>;
  preferences?: {
    chaserPen?: string;
    targetPen?: string;
    riderWeightKg?: number | null;
    customLogPath?: string;
    autoStartEnabled?: boolean;
    targetStartIso?: string | null;
    chaserStartIso?: string | null;
    manualPenTimesLocked?: boolean;
    courseTotalKm?: number;
    courseKm?: number;
    courseKmLocked?: boolean;
    catchMarginKm?: number;
    manualPenLeaders?: Record<string, number | null>;
    pacedChaseMode?: boolean;
    fenceDropRemainingKm?: number | null;
    chasePaused?: boolean;
    chaseElapsedSec?: number;
    wPrimeKj?: number;
    cpWatts?: number | null;
    netRoomCode?: string | null;
    netRole?: 'squad' | 'chaser' | 'target' | 'observer';
    netBrokerUrl?: string | null;
    netAutoConnect?: boolean;
    raceMode?: string;
    sessionRecordingEnabled?: boolean;
    sessionRetentionLimit?: number;
    watchlistRiderIds?: number[];
    showChasePredictions?: boolean;
    chaseSampleIntervalSec?: number;
  };
  zwiftAuth?: EncryptedAuthRecord | null;
  customRouteSegments?: Record<string, RouteSegmentInfo[]>;
}

function getDataDir(): string {
  if (process.env.CHASE_DATA_DIR) {
    return process.env.CHASE_DATA_DIR;
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Zwift Chase HUD');
  }
  const base = process.env.APPDATA || path.join(os.homedir(), '.config');
  return path.join(base, 'Zwift Chase HUD');
}

export class LocalStore {
  private dataDir: string;
  private statePath: string;
  private keyPath: string;
  private state: PersistedState = {};

  constructor(customDir?: string) {
    this.dataDir = customDir || getDataDir();
    this.statePath = path.join(this.dataDir, 'state.json');
    this.keyPath = path.join(this.dataDir, 'secret.key');
    this.ensureDir();
    this.load();
  }

  private ensureDir() {
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
  }

  private getOrCreateKey(): Buffer {
    this.ensureDir();
    if (fs.existsSync(this.keyPath)) {
      const buf = fs.readFileSync(this.keyPath);
      if (buf.length === 32) return buf;
    }
    const key = crypto.randomBytes(32);
    fs.writeFileSync(this.keyPath, key);
    return key;
  }

  private encrypt(plaintext: string): string {
    const key = this.getOrCreateKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  private decrypt(payload: string): string | null {
    try {
      const [ivHex, tagHex, dataHex] = payload.split(':');
      if (!ivHex || !tagHex || !dataHex) return null;
      const key = this.getOrCreateKey();
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(ivHex, 'hex')
      );
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]);
      return decrypted.toString('utf8');
    } catch {
      return null;
    }
  }

  private load() {
    try {
      if (fs.existsSync(this.statePath)) {
        const raw = fs.readFileSync(this.statePath, 'utf8');
        this.state = JSON.parse(raw) as PersistedState;
      }
    } catch {
      this.state = {};
    }
  }

  private save() {
    try {
      this.ensureDir();
      fs.writeFileSync(this.statePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // ignore disk write issues
    }
  }

  public getState(): PersistedState {
    return this.state;
  }

  public saveRoster(roster: RosterRider[]) {
    this.state.roster = roster;
    this.save();
  }

  public saveMatchup(matchup: MatchupState) {
    this.state.matchup = matchup;
    this.save();
  }

  public savePreferences(patch: NonNullable<PersistedState['preferences']>) {
    this.state.preferences = { ...this.state.preferences, ...patch };
    this.save();
  }

  private normalizeRouteKey(routeName: string): string {
    return routeName.trim().toLowerCase().replace(/\s+/g, ' ');
  }

  public getCustomRouteSegments(routeName: string): RouteSegmentInfo[] | null {
    const key = this.normalizeRouteKey(routeName);
    if (!key) return null;
    const found = this.state.customRouteSegments?.[key];
    return Array.isArray(found) ? found.map((s) => ({ ...s })) : null;
  }

  public saveCustomRouteSegments(routeName: string, segments: RouteSegmentInfo[]) {
    const key = this.normalizeRouteKey(routeName);
    if (!key) return;
    if (!this.state.customRouteSegments) {
      this.state.customRouteSegments = {};
    }
    this.state.customRouteSegments[key] = segments.map((s) => ({ ...s }));
    this.save();
  }

  public clearCustomRouteSegments(routeName: string) {
    const key = this.normalizeRouteKey(routeName);
    if (!key || !this.state.customRouteSegments) return;
    delete this.state.customRouteSegments[key];
    this.save();
  }

  public saveZwiftCredentials(creds: SavedZwiftCredentials, autoConnect = true) {
    this.state.zwiftAuth = {
      username: creds.username,
      monitorUsername: creds.monitorUsername,
      encryptedPassword: this.encrypt(creds.password),
      encryptedMonitorPassword: creds.monitorPassword
        ? this.encrypt(creds.monitorPassword)
        : undefined,
      autoConnect,
    };
    this.save();
  }

  public clearZwiftCredentials() {
    this.state.zwiftAuth = null;
    this.save();
  }

  public clearMonitorCredentials() {
    if (this.state.zwiftAuth) {
      this.state.zwiftAuth = {
        ...this.state.zwiftAuth,
        monitorUsername: undefined,
        encryptedMonitorPassword: undefined,
      };
      this.save();
    }
  }

  public getSavedZwiftCredentials(): (SavedZwiftCredentials & { autoConnect: boolean }) | null {
    const rec = this.state.zwiftAuth;
    if (!rec) return null;
    const password = this.decrypt(rec.encryptedPassword);
    if (!password) return null;
    const monitorPassword = rec.encryptedMonitorPassword
      ? this.decrypt(rec.encryptedMonitorPassword) ?? undefined
      : undefined;
    return {
      username: rec.username,
      password,
      monitorUsername: rec.monitorUsername,
      monitorPassword,
      autoConnect: rec.autoConnect,
    };
  }

  public getPublicAuthInfo() {
    const rec = this.state.zwiftAuth;
    return {
      hasSavedLogin: Boolean(rec),
      autoConnect: Boolean(rec?.autoConnect),
      username: rec?.username ?? '',
      monitorUsername: rec?.monitorUsername ?? '',
    };
  }
}

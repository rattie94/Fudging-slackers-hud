import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type AudioMode =
  | 'MUSIC_CONTINUES'
  | 'AUTOMATIC_DUCKING'
  | 'PAUSE_MUSIC'
  | 'MIX_WITHOUT_DUCKING';

export const VALID_AUDIO_MODES: readonly AudioMode[] = [
  'MUSIC_CONTINUES',
  'AUTOMATIC_DUCKING',
  'PAUSE_MUSIC',
  'MIX_WITHOUT_DUCKING',
];

export const EXCLUDED_AUDIO_PROCESSES = new Set([
  'fudging slacker hud',
  'electron',
  'zwiftapp',
  'zwiftlauncher',
  'zwift',
  'system',
  'idle',
  'audiodg',
]);

export const MAX_DUCK_PCT = 95;
export const MAX_FADE_DOWN_MS = 1500;
export const MAX_FADE_UP_MS = 2000;
export const MAX_ACTIVE_ANNOUNCEMENTS_PER_PLUGIN = 16;
export const DEFAULT_MAX_DUCK_LEASE_MS = 45_000;

export interface AudioCoexistenceOptions {
  maxDuckLeaseMs?: number;
  nowFn?: () => number;
}

export interface AudioSessionInfo {
  pid: number;
  processName: string;
  volume: number; // 0..1
  muted: boolean;
  active: boolean;
}

export interface AudioCapabilities {
  platform: string;
  wasapiSupported: boolean;
  gsmtcSupported: boolean;
  mediaKeySupported: boolean;
  voiceOutputDeviceSelectable: false;
  eligibleMusicSessions: Array<{
    pid: number;
    processName: string;
    volume: number;
    muted: boolean;
  }>;
  sharedBrowserWarning: string | null;
  reason: string | null;
}

export interface AudioDuckInput {
  announcementId: string;
  priority: 'normal' | 'critical';
  mode: AudioMode;
  duckAmountPct: number;
  fadeDownMs?: number;
  fadeUpMs?: number;
}

export interface AudioRestoreInput {
  announcementId?: string;
  fadeUpMs?: number;
  force?: boolean;
}

export interface AudioMediaPlayPauseInput {
  action: 'pause' | 'resume' | 'toggle';
  explicitUserAction: boolean;
  mode?: AudioMode;
}

export interface AudioDuckResult {
  ok: boolean;
  applied: boolean;
  mode: AudioMode;
  activeCount: number;
  duckedPids: number[];
  pausedMedia: boolean;
  reason: string | null;
}

export interface AudioRestoreResult {
  ok: boolean;
  restored: boolean;
  activeCount: number;
  restoredPids: number[];
  resumedMedia: boolean;
  reason: string | null;
}

export interface AudioMediaControlResult {
  ok: boolean;
  applied: boolean;
  ambiguous: boolean;
  targetProcess: string | null;
  reason: string | null;
}

export interface AudioBackend {
  getCapabilities(): Promise<AudioCapabilities>;
  listActiveSessions(): Promise<AudioSessionInfo[]>;
  setSessionVolume(pid: number, volume: number): Promise<boolean>;
  sendMediaPlayPause(): Promise<boolean>;
}

export const WASAPI_CS_PREAMBLE = String.raw`
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

[Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"), ComImport]
public class FsMMDeviceEnumerator {}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface FsIMMDeviceEnumerator {
  int NotImpl0();
  [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out FsIMMDevice ppDevice);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface FsIMMDevice {
  [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}

[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface FsIAudioSessionManager2 {
  int NotImpl0(); int NotImpl1();
  [PreserveSig] int GetSessionEnumerator(out FsIAudioSessionEnumerator SessionEnum);
}

[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface FsIAudioSessionEnumerator {
  [PreserveSig] int GetCount(out int SessionCount);
  [PreserveSig] int GetSession(int SessionCount, out FsIAudioSessionControl Session);
}

[Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface FsIAudioSessionControl {
  [PreserveSig] int GetState(out int pRetVal);
  int NotImpl1(); int NotImpl2(); int NotImpl3(); int NotImpl4(); int NotImpl5(); int NotImpl6(); int NotImpl7(); int NotImpl8();
}

[Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface FsIAudioSessionControl2 : FsIAudioSessionControl {
  [PreserveSig] new int GetState(out int pRetVal);
  new int NotImpl1(); new int NotImpl2(); new int NotImpl3(); new int NotImpl4(); new int NotImpl5(); new int NotImpl6(); new int NotImpl7(); new int NotImpl8();
  int NotImpl9(); int NotImpl10();
  [PreserveSig] int GetProcessId(out uint pRetVal);
  [PreserveSig] int IsSystemSoundsSession();
}

[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface FsISimpleAudioVolume {
  [PreserveSig] int SetMasterVolume(float fLevel, ref Guid EventContext);
  [PreserveSig] int GetMasterVolume(out float pfLevel);
  [PreserveSig] int SetMute(bool bMute, ref Guid EventContext);
  [PreserveSig] int GetMute(out bool pbMute);
}

public class FsWasapiBridge {
  [DllImport("user32.dll")]
  private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static void SendPlayPause() {
    keybd_event(0xB3, 0, 0, UIntPtr.Zero);
    keybd_event(0xB3, 0, 2, UIntPtr.Zero);
  }

  private static FsIAudioSessionEnumerator GetEnumForRole(int role) {
    var en = (FsIMMDeviceEnumerator)(new FsMMDeviceEnumerator());
    FsIMMDevice dev;
    if (en.GetDefaultAudioEndpoint(0, role, out dev) != 0 || dev == null) return null;
    var iid = new Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");
    object mgrObj;
    if (dev.Activate(ref iid, 23, IntPtr.Zero, out mgrObj) != 0 || mgrObj == null) return null;
    var mgr = (FsIAudioSessionManager2)mgrObj;
    FsIAudioSessionEnumerator sesEnum;
    if (mgr.GetSessionEnumerator(out sesEnum) != 0) return null;
    return sesEnum;
  }

  private static FsIAudioSessionEnumerator GetEnum() {
    return GetEnumForRole(1) ?? GetEnumForRole(0);
  }

  private static void CollectFromEnum(FsIAudioSessionEnumerator sesEnum, List<string> rows, HashSet<uint> seenPids) {
    if (sesEnum == null) return;
    int count = 0;
    if (sesEnum.GetCount(out count) != 0 || count <= 0) return;
    for (int i = 0; i < count; i++) {
      FsIAudioSessionControl ctrl;
      if (sesEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
      var ctrl2 = ctrl as FsIAudioSessionControl2;
      if (ctrl2 == null) continue;
      int state = 0;
      ctrl2.GetState(out state);
      uint pid = 0;
      ctrl2.GetProcessId(out pid);
      if (pid == 0 || seenPids.Contains(pid)) continue;
      var vol = ctrl as FsISimpleAudioVolume;
      if (vol == null) continue;
      float level = 1.0f;
      bool muted = false;
      vol.GetMasterVolume(out level);
      vol.GetMute(out muted);
      string procName = "";
      try { procName = Process.GetProcessById((int)pid).ProcessName; } catch { procName = ""; }
      seenPids.Add(pid);
      string esc = (procName ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
      rows.Add("{\"pid\":" + pid + ",\"processName\":\"" + esc + "\",\"volume\":" + level.ToString(System.Globalization.CultureInfo.InvariantCulture) + ",\"muted\":" + (muted ? "true" : "false") + ",\"active\":" + (state == 1 ? "true" : "false") + "}");
    }
  }

  public static string ListSessionsJson() {
    var rows = new List<string>();
    var seenPids = new HashSet<uint>();
    var multimedia = GetEnumForRole(1);
    CollectFromEnum(multimedia, rows, seenPids);
    if (rows.Count == 0) {
      var console = GetEnumForRole(0);
      CollectFromEnum(console, rows, seenPids);
    }
    return "[" + string.Join(",", rows.ToArray()) + "]";
  }

  public static bool SetPidVolume(uint targetPid, float nextVol) {
    bool updated = false;
    float clamped = Math.Max(0.0f, Math.Min(1.0f, nextVol));
    var ctx = Guid.Empty;
    int[] roles = new int[] { 1, 0 };
    foreach (int role in roles) {
      var sesEnum = GetEnumForRole(role);
      if (sesEnum == null) continue;
      int count = 0;
      sesEnum.GetCount(out count);
      for (int i = 0; i < count; i++) {
        FsIAudioSessionControl ctrl;
        if (sesEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
        var ctrl2 = ctrl as FsIAudioSessionControl2;
        if (ctrl2 == null) continue;
        uint pid = 0;
        ctrl2.GetProcessId(out pid);
        if (pid != targetPid) continue;
        var vol = ctrl as FsISimpleAudioVolume;
        if (vol == null) continue;
        if (vol.SetMasterVolume(clamped, ref ctx) == 0) updated = true;
      }
      if (updated) break;
    }
    return updated;
  }
}
`;

export class WindowsAudioBackend implements AudioBackend {
  private readonly timeoutMs: number;

  constructor(timeoutMs = 4500) {
    this.timeoutMs = timeoutMs;
  }

  private async runEncodedPs(body: string): Promise<string> {
    const full = `Add-Type -TypeDefinition @'\n${WASAPI_CS_PREAMBLE}\n'@\n${body}`;
    const encoded = Buffer.from(full, 'utf16le').toString('base64');
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: this.timeoutMs, windowsHide: true }
    );
    return String(stdout || '').trim();
  }

  public async listActiveSessionsDetailed(): Promise<{
    ok: boolean;
    sessions: AudioSessionInfo[];
    error: string | null;
  }> {
    if (process.platform !== 'win32') {
      return { ok: false, sessions: [], error: 'Not running on win32' };
    }
    try {
      const out = await this.runEncodedPs('Write-Output ([FsWasapiBridge]::ListSessionsJson())');
      const parsed = JSON.parse(out || '[]');
      if (!Array.isArray(parsed)) {
        return { ok: false, sessions: [], error: 'Unexpected WASAPI output format' };
      }
      const sessions = parsed
        .filter((r) => r && typeof r === 'object' && Number.isInteger(r.pid) && r.pid > 0)
        .map((r) => ({
          pid: Number(r.pid),
          processName: String(r.processName || ''),
          volume: Number.isFinite(Number(r.volume)) ? Math.max(0, Math.min(1, Number(r.volume))) : 1,
          muted: Boolean(r.muted),
          active: Boolean(r.active),
        }));
      return { ok: true, sessions, error: null };
    } catch (err) {
      const errObj = err as { stderr?: string; message?: string };
      const stderrText = typeof errObj?.stderr === 'string'
        ? errObj.stderr.replace(/<[^>]+>/g, ' ').replace(/_x000[DA]_/g, ' ')
        : '';
      const raw = stderrText.trim() || (err instanceof Error ? err.message : 'WASAPI session enumeration failed');
      const safeMsg = raw
        .replace(/[A-Za-z]:\\[^\s"']+/g, '<path>')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);
      return { ok: false, sessions: [], error: `WASAPI enumeration failed: ${safeMsg}` };
    }
  }

  public async listActiveSessions(): Promise<AudioSessionInfo[]> {
    const res = await this.listActiveSessionsDetailed();
    return res.sessions;
  }

  public async setSessionVolume(pid: number, volume: number): Promise<boolean> {
    if (process.platform !== 'win32') return false;
    if (!Number.isInteger(pid) || pid <= 0) return false;
    const clamped = Math.max(0, Math.min(1, Number(volume)));
    if (!Number.isFinite(clamped)) return false;
    try {
      const out = await this.runEncodedPs(
        `Write-Output ([FsWasapiBridge]::SetPidVolume(${pid}, ${clamped.toFixed(4)}))`
      );
      return /^True$/i.test(out);
    } catch {
      return false;
    }
  }

  public async sendMediaPlayPause(): Promise<boolean> {
    if (process.platform !== 'win32') return false;
    try {
      await this.runEncodedPs('[FsWasapiBridge]::SendPlayPause(); Write-Output "OK"');
      return true;
    } catch {
      return false;
    }
  }

  public async getCapabilities(): Promise<AudioCapabilities> {
    if (process.platform !== 'win32') {
      return {
        platform: process.platform,
        wasapiSupported: false,
        gsmtcSupported: false,
        mediaKeySupported: false,
        voiceOutputDeviceSelectable: false,
        eligibleMusicSessions: [],
        sharedBrowserWarning: null,
        reason: 'Windows CoreAudio WASAPI is only available on win32.',
      };
    }
    const detailed = await this.listActiveSessionsDetailed();
    if (!detailed.ok) {
      return {
        platform: 'win32',
        wasapiSupported: false,
        gsmtcSupported: false,
        mediaKeySupported: true,
        voiceOutputDeviceSelectable: false,
        eligibleMusicSessions: [],
        sharedBrowserWarning: null,
        reason: detailed.error,
      };
    }
    const eligible = filterEligibleMusicSessions(detailed.sessions);
    const hasBrowser = eligible.some((s) => /^(chrome|msedge|firefox|brave|opera)$/i.test(s.processName));
    return {
      platform: 'win32',
      wasapiSupported: true,
      gsmtcSupported: false,
      mediaKeySupported: true,
      voiceOutputDeviceSelectable: false,
      eligibleMusicSessions: eligible.map((s) => ({
        pid: s.pid,
        processName: s.processName,
        volume: Number(s.volume.toFixed(2)),
        muted: s.muted,
      })),
      sharedBrowserWarning: hasBrowser
        ? 'Browser audio sessions (e.g. YouTube Music in Chrome/Edge) share one OS volume per browser process.'
        : null,
      reason: null,
    };
  }
}

export class UnsupportedAudioBackend implements AudioBackend {
  public async getCapabilities(): Promise<AudioCapabilities> {
    return {
      platform: process.platform,
      wasapiSupported: false,
      gsmtcSupported: false,
      mediaKeySupported: false,
      voiceOutputDeviceSelectable: false,
      eligibleMusicSessions: [],
      sharedBrowserWarning: null,
      reason: `Audio session control is not supported on ${process.platform}.`,
    };
  }
  public async listActiveSessions(): Promise<AudioSessionInfo[]> {
    return [];
  }
  public async setSessionVolume(): Promise<boolean> {
    return false;
  }
  public async sendMediaPlayPause(): Promise<boolean> {
    return false;
  }
}

export function filterEligibleMusicSessions(sessions: AudioSessionInfo[]): AudioSessionInfo[] {
  return sessions.filter((s) => {
    if (!s.active || !Number.isInteger(s.pid) || s.pid <= 0) return false;
    const proc = s.processName.trim().toLowerCase();
    if (!proc) return false;
    if (EXCLUDED_AUDIO_PROCESSES.has(proc)) return false;
    if (proc.includes('zwift') || proc.includes('fudging')) return false;
    return true;
  });
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function sanitizeAnnouncementId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 || !/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return '';
  }
  return trimmed;
}

interface ActiveAnnouncement {
  announcementId: string;
  pluginId: string;
  priority: 'normal' | 'critical';
  mode: AudioMode;
  duckAmountPct: number;
  fadeUpMs: number;
  startedAtMs: number;
}

export class AudioCoexistenceService {
  private readonly backend: AudioBackend;
  private readonly maxDuckLeaseMs: number;
  private readonly nowFn: () => number;
  private readonly activeAnnouncements = new Map<string, ActiveAnnouncement>();
  private readonly savedVolumes = new Map<number, number>();
  private currentDuckPct = 0;
  private pausedByService = false;
  private leaseTimer: ReturnType<typeof setInterval> | null = null;
  private cleanupChain: Promise<void> = Promise.resolve();

  constructor(backend?: AudioBackend, options: AudioCoexistenceOptions = {}) {
    this.backend =
      backend ?? (process.platform === 'win32' ? new WindowsAudioBackend() : new UnsupportedAudioBackend());
    this.maxDuckLeaseMs = options.maxDuckLeaseMs ?? DEFAULT_MAX_DUCK_LEASE_MS;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  private ensureLeaseTimer(): void {
    if (this.leaseTimer || this.activeAnnouncements.size === 0) return;
    this.leaseTimer = setInterval(() => {
      void this.reapExpiredLeases();
    }, 5_000);
    if (typeof this.leaseTimer.unref === 'function') {
      this.leaseTimer.unref();
    }
  }

  private stopLeaseTimerIfIdle(): void {
    if (this.leaseTimer && this.activeAnnouncements.size === 0) {
      clearInterval(this.leaseTimer);
      this.leaseTimer = null;
    }
  }

  private enqueueCleanup(fn: () => Promise<void>): Promise<void> {
    const next = this.cleanupChain.then(fn, fn);
    this.cleanupChain = next.catch(() => {});
    return next;
  }

  public async getCapabilities(): Promise<AudioCapabilities> {
    return this.backend.getCapabilities();
  }

  public getActiveAnnouncementCount(): number {
    return this.activeAnnouncements.size;
  }

  public getSavedVolumesSnapshot(): Array<{ pid: number; volume: number }> {
    return Array.from(this.savedVolumes.entries()).map(([pid, volume]) => ({ pid, volume }));
  }

  private async applyVolumeRatio(ratio: number, fadeMs: number): Promise<number[]> {
    const pids = Array.from(this.savedVolumes.keys());
    if (pids.length === 0) return [];
    const steps = fadeMs >= 120 ? 3 : 1;
    const stepDelay = steps > 1 ? Math.floor(fadeMs / steps) : 0;
    const updated = new Set<number>();

    for (let step = 1; step <= steps; step += 1) {
      const frac = step / steps;
      for (const pid of pids) {
        const orig = this.savedVolumes.get(pid);
        if (orig === undefined) continue;
        const target = orig * (1 - (1 - ratio) * frac);
        const ok = await this.backend.setSessionVolume(pid, target);
        if (ok) updated.add(pid);
      }
      if (step < steps && stepDelay > 0) {
        await new Promise((r) => setTimeout(r, stepDelay));
      }
    }
    return Array.from(updated);
  }

  public async duck(pluginId: string, input: AudioDuckInput): Promise<AudioDuckResult> {
    const announcementId = sanitizeAnnouncementId(input?.announcementId);
    if (!announcementId) {
      throw new Error('A valid announcementId (1-64 alphanumeric/._- chars) is required');
    }
    if (!VALID_AUDIO_MODES.includes(input?.mode)) {
      throw new Error(`Unsupported audio mode: ${String(input?.mode)}`);
    }
    const priority = input.priority === 'critical' ? 'critical' : 'normal';
    const duckAmountPct = Number.isFinite(Number(input.duckAmountPct))
      ? clamp(Number(input.duckAmountPct), 0, MAX_DUCK_PCT)
      : 40;
    const fadeDownMs = Number.isFinite(Number(input.fadeDownMs))
      ? clamp(Math.round(Number(input.fadeDownMs)), 0, MAX_FADE_DOWN_MS)
      : 0;
    const fadeUpMs = Number.isFinite(Number(input.fadeUpMs))
      ? clamp(Math.round(Number(input.fadeUpMs)), 0, MAX_FADE_UP_MS)
      : 0;

    let pluginCount = 0;
    for (const a of this.activeAnnouncements.values()) {
      if (a.pluginId === pluginId) pluginCount += 1;
    }
    if (!this.activeAnnouncements.has(announcementId) && pluginCount >= MAX_ACTIVE_ANNOUNCEMENTS_PER_PLUGIN) {
      throw new Error('Too many concurrent active audio announcements');
    }

    const key = `${pluginId}::${announcementId}`;
    const wasEmpty = this.activeAnnouncements.size === 0;
    this.activeAnnouncements.set(key, {
      announcementId,
      pluginId,
      priority,
      mode: input.mode,
      duckAmountPct,
      fadeUpMs,
      startedAtMs: this.nowFn(),
    });
    this.ensureLeaseTimer();

    if ((input.mode === 'MUSIC_CONTINUES' || input.mode === 'MIX_WITHOUT_DUCKING') && priority !== 'critical') {
      return {
        ok: true,
        applied: false,
        mode: input.mode,
        activeCount: this.activeAnnouncements.size,
        duckedPids: [],
        pausedMedia: false,
        reason: null,
      };
    }

    if (input.mode === 'PAUSE_MUSIC') {
      if (!wasEmpty && this.pausedByService) {
        return {
          ok: true,
          applied: false,
          mode: input.mode,
          activeCount: this.activeAnnouncements.size,
          duckedPids: [],
          pausedMedia: true,
          reason: null,
        };
      }
      const sessions = filterEligibleMusicSessions(await this.backend.listActiveSessions());
      if (sessions.length !== 1) {
        return {
          ok: true,
          applied: false,
          mode: input.mode,
          activeCount: this.activeAnnouncements.size,
          duckedPids: [],
          pausedMedia: false,
          reason:
            sessions.length === 0
              ? 'No eligible active music session found to pause.'
              : 'Multiple active audio sessions found; refusing to pause ambiguous media.',
        };
      }
      const sent = await this.backend.sendMediaPlayPause();
      this.pausedByService = sent;
      return {
        ok: true,
        applied: sent,
        mode: input.mode,
        activeCount: this.activeAnnouncements.size,
        duckedPids: [],
        pausedMedia: sent,
        reason: sent ? null : 'Media play/pause control is unavailable on this platform.',
      };
    }

    // AUTOMATIC_DUCKING
    if (this.savedVolumes.size === 0) {
      const eligible = filterEligibleMusicSessions(await this.backend.listActiveSessions());
      if (eligible.length === 0) {
        return {
          ok: true,
          applied: false,
          mode: input.mode,
          activeCount: this.activeAnnouncements.size,
          duckedPids: [],
          pausedMedia: false,
          reason: 'No eligible active music sessions found for ducking.',
        };
      }
      for (const s of eligible) {
        this.savedVolumes.set(s.pid, s.volume);
      }
    }

    // Deepen duck if critical or greater duckAmountPct than current level, never overwrite savedVolumes
    const targetPct = Math.max(this.currentDuckPct, duckAmountPct);
    this.currentDuckPct = targetPct;
    const ratio = clamp(1 - targetPct / 100, 0.05, 1);
    const duckedPids = await this.applyVolumeRatio(ratio, wasEmpty ? fadeDownMs : 0);

    return {
      ok: true,
      applied: duckedPids.length > 0,
      mode: input.mode,
      activeCount: this.activeAnnouncements.size,
      duckedPids,
      pausedMedia: false,
      reason: duckedPids.length > 0 ? null : 'Unable to adjust audio session volumes.',
    };
  }

  public async restore(pluginId: string, input: AudioRestoreInput = {}): Promise<AudioRestoreResult> {
    if (input.force) {
      for (const [k, a] of this.activeAnnouncements.entries()) {
        if (a.pluginId === pluginId) this.activeAnnouncements.delete(k);
      }
    } else if (input.announcementId) {
      const id = sanitizeAnnouncementId(input.announcementId);
      if (!id) throw new Error('Invalid announcementId');
      this.activeAnnouncements.delete(`${pluginId}::${id}`);
    } else {
      for (const [k, a] of this.activeAnnouncements.entries()) {
        if (a.pluginId === pluginId) this.activeAnnouncements.delete(k);
      }
    }

    if (this.activeAnnouncements.size > 0) {
      return {
        ok: true,
        restored: false,
        activeCount: this.activeAnnouncements.size,
        restoredPids: [],
        resumedMedia: false,
        reason: 'Another announcement is still active; deferring restoration.',
      };
    }

    this.stopLeaseTimerIfIdle();
    return this.restoreAllNow(input.fadeUpMs ?? 0);
  }

  private async restoreAllNow(fadeUpMsRaw: number): Promise<AudioRestoreResult> {
    const fadeUpMs = clamp(Math.round(Number(fadeUpMsRaw) || 0), 0, MAX_FADE_UP_MS);
    const restoredPids: number[] = [];

    if (this.savedVolumes.size > 0) {
      const steps = fadeUpMs >= 120 ? 3 : 1;
      const stepDelay = steps > 1 ? Math.floor(fadeUpMs / steps) : 0;
      const targetRatio = 1 - this.currentDuckPct / 100;
      const pids = Array.from(this.savedVolumes.keys());

      for (let step = 1; step <= steps; step += 1) {
        const frac = step / steps;
        for (const pid of pids) {
          const orig = this.savedVolumes.get(pid);
          if (orig === undefined) continue;
          const level = orig * (targetRatio + (1 - targetRatio) * frac);
          const ok = await this.backend.setSessionVolume(pid, level);
          if (ok && step === steps) restoredPids.push(pid);
        }
        if (step < steps && stepDelay > 0) {
          await new Promise((r) => setTimeout(r, stepDelay));
        }
      }
      this.savedVolumes.clear();
    }
    this.currentDuckPct = 0;

    let resumedMedia = false;
    if (this.pausedByService) {
      resumedMedia = await this.backend.sendMediaPlayPause();
      this.pausedByService = false;
    }

    return {
      ok: true,
      restored: restoredPids.length > 0 || resumedMedia,
      activeCount: 0,
      restoredPids,
      resumedMedia,
      reason: null,
    };
  }

  public async mediaPlayPause(input: AudioMediaPlayPauseInput): Promise<AudioMediaControlResult> {
    if (!input?.explicitUserAction) {
      throw new Error('Media play/pause requires explicitUserAction=true');
    }
    const sessions = filterEligibleMusicSessions(await this.backend.listActiveSessions());
    if (sessions.length === 0) {
      return {
        ok: true,
        applied: false,
        ambiguous: false,
        targetProcess: null,
        reason: 'No eligible active music session detected.',
      };
    }
    if (sessions.length > 1) {
      return {
        ok: true,
        applied: false,
        ambiguous: true,
        targetProcess: null,
        reason: `Multiple active sessions detected (${sessions.map((s) => s.processName).join(', ')}); refusing ambiguous media toggle.`,
      };
    }
    const sent = await this.backend.sendMediaPlayPause();
    return {
      ok: true,
      applied: sent,
      ambiguous: false,
      targetProcess: sessions[0].processName,
      reason: sent ? null : 'Media play/pause failed or is unsupported on this platform.',
    };
  }

  public async reapExpiredLeases(nowMs: number = this.nowFn()): Promise<number> {
    let reaped = 0;
    await this.enqueueCleanup(async () => {
      for (const [k, a] of this.activeAnnouncements.entries()) {
        if (nowMs - a.startedAtMs >= this.maxDuckLeaseMs) {
          this.activeAnnouncements.delete(k);
          reaped += 1;
        }
      }
      this.stopLeaseTimerIfIdle();
      if (this.activeAnnouncements.size === 0 && (this.savedVolumes.size > 0 || this.pausedByService)) {
        await this.restoreAllNow(0);
      }
    });
    return reaped;
  }

  public async cleanupPlugin(pluginId: string): Promise<void> {
    await this.enqueueCleanup(async () => {
      for (const [k, a] of this.activeAnnouncements.entries()) {
        if (a.pluginId === pluginId) this.activeAnnouncements.delete(k);
      }
      this.stopLeaseTimerIfIdle();
      if (this.activeAnnouncements.size === 0 && (this.savedVolumes.size > 0 || this.pausedByService)) {
        await this.restoreAllNow(0);
      }
    });
  }

  public async shutdown(): Promise<void> {
    await this.enqueueCleanup(async () => {
      this.activeAnnouncements.clear();
      this.stopLeaseTimerIfIdle();
      if (this.savedVolumes.size > 0 || this.pausedByService) {
        await this.restoreAllNow(0);
      }
    });
  }
}

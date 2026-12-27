import fs from 'node:fs';
import path from 'node:path';

export interface StoreProcessLike {
  windowsStore?: unknown;
}

export const STORE_MANAGED_UPDATE_MESSAGE =
  'Updates for the Microsoft Store version are managed by Microsoft Store.';

/**
 * Returns true only when Electron explicitly marks the running process as a
 * Microsoft Store (MSIX/APPX) package via `process.windowsStore === true`.
 */
export function isMicrosoftStoreBuild(proc: StoreProcessLike | undefined = process): boolean {
  return proc?.windowsStore === true;
}

export function shouldRunNsisCleanup(proc: StoreProcessLike | undefined = process): boolean {
  return !isMicrosoftStoreBuild(proc);
}

export function shouldCreateWindowsDesktopShortcut(
  proc: StoreProcessLike | undefined = process,
  platform: string = process.platform,
  isPackaged: boolean = false
): boolean {
  if (isMicrosoftStoreBuild(proc)) return false;
  return platform === 'win32' && isPackaged;
}

export interface InstallUpdateGuardDeps {
  proc?: StoreProcessLike;
  platform?: string;
  allowedDir: string;
  existsSync?: (p: string) => boolean;
  spawnInstaller?: (filePath: string, args: string[]) => void;
  onWindowsSpawned?: () => void;
  onLinuxAppImage?: (filePath: string) => void;
}

export function executeInstallUpdateWithGuard(
  filePath: unknown,
  deps: InstallUpdateGuardDeps
): { ok: boolean; error?: string; blockedByStore?: boolean } {
  if (isMicrosoftStoreBuild(deps.proc)) {
    return {
      ok: false,
      error: STORE_MANAGED_UPDATE_MESSAGE,
      blockedByStore: true,
    };
  }

  if (!filePath || typeof filePath !== 'string') {
    return { ok: false, error: 'Missing installer file path' };
  }

  const existsSync = deps.existsSync ?? fs.existsSync;
  const resolved = path.resolve(filePath);
  const allowedRoot = path.resolve(deps.allowedDir);
  if (!resolved.startsWith(allowedRoot + path.sep) || !existsSync(resolved)) {
    return { ok: false, error: 'Installer file not found in update folder' };
  }

  const platform = deps.platform ?? process.platform;
  if (platform === 'win32') {
    if (!deps.spawnInstaller) {
      return { ok: false, error: 'Installer launcher unavailable' };
    }
    deps.spawnInstaller(resolved, ['/S', '--updated', '--force-run']);
    deps.onWindowsSpawned?.();
    return { ok: true };
  }

  if (platform === 'linux' && /\.AppImage$/i.test(resolved)) {
    deps.onLinuxAppImage?.(resolved);
    return { ok: true };
  }

  return { ok: false, error: 'Automatic install not supported on this platform' };
}

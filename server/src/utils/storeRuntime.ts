export interface ServerStoreProcessLike {
  windowsStore?: unknown;
  env?: Record<string, string | undefined>;
}

export const STORE_MANAGED_UPDATE_MESSAGE =
  'Updates for the Microsoft Store version are managed by Microsoft Store.';

/**
 * Returns true when running inside a Microsoft Store (MSIX/APPX) package.
 * Checks Electron's `process.windowsStore === true` and the explicit
 * `FSHUD_WINDOWS_STORE=1` runtime flag propagated by the desktop host.
 */
export function isMicrosoftStoreRuntime(
  proc: ServerStoreProcessLike | undefined = process
): boolean {
  if (proc?.windowsStore === true) return true;
  return proc?.env?.FSHUD_WINDOWS_STORE === '1';
}

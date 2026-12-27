export const STORE_MANAGED_UPDATE_MESSAGE =
  'Updates for the Microsoft Store version are managed by Microsoft Store.';

export interface AppUpdateInfoLike {
  currentVersion?: string;
  latestVersion?: string;
  updateAvailable?: boolean;
  isStoreManaged?: boolean;
  storeMessage?: string;
  downloadUrl?: string | null;
  assetName?: string | null;
  assetSizeBytes?: number;
  url?: string | null;
}

export interface ElectronOverlayUpdateLike {
  isWindowsStore?: boolean;
}

export function isStoreManagedUpdate(
  updateInfo: AppUpdateInfoLike | null | undefined,
  electronOverlay: ElectronOverlayUpdateLike | null | undefined
): boolean {
  return Boolean(updateInfo?.isStoreManaged || electronOverlay?.isWindowsStore === true);
}

export function getStoreManagedUpdateMessage(
  updateInfo: AppUpdateInfoLike | null | undefined
): string {
  return updateInfo?.storeMessage || STORE_MANAGED_UPDATE_MESSAGE;
}

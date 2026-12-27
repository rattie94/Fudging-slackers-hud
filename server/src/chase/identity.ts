export type WatchedIdentityResolution =
  | 'self'
  | 'spectating_rider'
  | 'pace_partner'
  | 'unresolved';

export interface WatchedIdentityResult {
  isWatchingSelf: boolean | null;
  isSpectating: boolean | null;
  isPacePartner: boolean;
  identityResolution: WatchedIdentityResolution;
}

const ROBOPACER_NAME_RE =
  /^(?:[A-E]\s+(?:Anquetil|Bernie|Coco|Constance|Genie|Jacques|Maria|Miguel|Taylor|Yumi)|(?:Pace\s*Partner|RoboPacer)\b)/i;

export function isPacePartnerName(fullName: string | null | undefined): boolean {
  if (!fullName) return false;
  return ROBOPACER_NAME_RE.test(fullName.trim());
}

/**
 * Resolves whether the currently watched rider is the user's own rider,
 * a spectated human rider, a Pace Partner, or unresolved.
 * Never assumes watching.id is the user's own rider when selfId is unavailable.
 */
export function resolveWatchedIdentity(input: {
  watchedId: number | null | undefined;
  selfId: number | null | undefined;
  fullName?: string | null;
  isPacePartnerHint?: boolean | null;
}): WatchedIdentityResult {
  const pacePartner = Boolean(input.isPacePartnerHint || isPacePartnerName(input.fullName));
  const hasWatchedId = typeof input.watchedId === 'number' && Number.isFinite(input.watchedId) && input.watchedId > 0;
  const hasSelfId = typeof input.selfId === 'number' && Number.isFinite(input.selfId) && input.selfId > 0;

  if (!hasWatchedId || !hasSelfId) {
    return {
      isWatchingSelf: null,
      isSpectating: null,
      isPacePartner: pacePartner,
      identityResolution: 'unresolved',
    };
  }

  if (input.watchedId === input.selfId) {
    return {
      isWatchingSelf: true,
      isSpectating: false,
      isPacePartner: false,
      identityResolution: 'self',
    };
  }

  return {
    isWatchingSelf: false,
    isSpectating: true,
    isPacePartner: pacePartner,
    identityResolution: pacePartner ? 'pace_partner' : 'spectating_rider',
  };
}

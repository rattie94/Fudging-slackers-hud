const SELF_CONFIRMATIONS_REQUIRED = 3;

export interface AutoWatchTargetState {
  targetRiderId: number;
  lastAutoWatchId: number | null;
  selfConfirmCount: number;
}

export function resolveAutoWatchTarget(
  selfId: number,
  reportedWatchingId: number | null | undefined,
  lastAutoWatchId: number | null,
  selfConfirmCount: number
): AutoWatchTargetState {
  if (
    reportedWatchingId !== undefined &&
    reportedWatchingId !== null &&
    reportedWatchingId > 0 &&
    reportedWatchingId !== selfId
  ) {
    return {
      targetRiderId: reportedWatchingId,
      lastAutoWatchId: reportedWatchingId,
      selfConfirmCount: 0,
    };
  }

  if (lastAutoWatchId === null) {
    return { targetRiderId: selfId, lastAutoWatchId: null, selfConfirmCount: 0 };
  }

  if (reportedWatchingId !== selfId) {
    return { targetRiderId: lastAutoWatchId, lastAutoWatchId, selfConfirmCount: 0 };
  }

  const nextSelfConfirmCount = selfConfirmCount + 1;
  if (nextSelfConfirmCount >= SELF_CONFIRMATIONS_REQUIRED) {
    return { targetRiderId: selfId, lastAutoWatchId: null, selfConfirmCount: 0 };
  }

  return {
    targetRiderId: lastAutoWatchId,
    lastAutoWatchId,
    selfConfirmCount: nextSelfConfirmCount,
  };
}

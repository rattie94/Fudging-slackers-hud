export interface RouteProgressLoopMeta {
  lap: boolean;
  lapKm: number;
  firstLapKm: number;
  activeLeadInKm: number;
  leadInFreeRideKm: number;
  manualRouteLocked: boolean;
  checkpointOdometerOffsetKm: number | null;
  lapPhaseOffsetKm: number | null;
}

export interface ComputeRiderRouteProgressInput {
  rawKm: number;
  courseTotalKm: number;
  loopMeta: RouteProgressLoopMeta;
  gpsMatch: { lapKmPos: number; isInLeadIn?: boolean } | null;
  hasGraphLoc: boolean;
  preferGraphLocOnLap1: boolean;
  laps?: number;
  isWatchingOther: boolean;
  inEventNow: boolean;
}

export interface ComputedRiderRouteProgress {
  routeProgressKm: number;
  routeProgressTotalKm: number;
  totalKm: number;
  effectiveRiddenKm: number;
  nextTotalKm?: number;
  lapNumber: number;
  isInLeadIn: boolean;
}

export function computeRiderRouteProgress(
  input: ComputeRiderRouteProgressInput
): ComputedRiderRouteProgress {
  const {
    rawKm,
    courseTotalKm,
    loopMeta,
    gpsMatch,
    hasGraphLoc,
    preferGraphLocOnLap1,
    laps,
    isWatchingOther,
    inEventNow,
  } = input;

  const hasCheckpointOffset =
    !isWatchingOther &&
    !loopMeta.manualRouteLocked &&
    !inEventNow &&
    loopMeta.checkpointOdometerOffsetKm !== null;

  let totalKm = courseTotalKm;
  let effectiveRiddenKm = rawKm;
  let nextTotalKm: number | undefined;
  let lapNumber = 1;
  let isInLeadIn = true;

  if (gpsMatch !== null) {
    const lapKm = loopMeta.lapKm || totalKm;
    const activeLeadIn = loopMeta.activeLeadInKm || loopMeta.leadInFreeRideKm || 0;
    const onLap2Plus =
      loopMeta.lap &&
      ((laps !== undefined && laps >= 1) ||
        (isWatchingOther && rawKm > lapKm) ||
        rawKm > loopMeta.firstLapKm);

    if (onLap2Plus) {
      lapNumber = Math.max(2, (laps ?? 1) + 1);
      isInLeadIn = false;
      const expectedLap2 = Number((((rawKm - activeLeadIn) % lapKm + lapKm) % lapKm).toFixed(3));
      const gpsLap2 = Number(gpsMatch.lapKmPos.toFixed(3));
      effectiveRiddenKm = hasGraphLoc
        ? gpsLap2
        : Math.abs(gpsLap2 - expectedLap2) <= 0.35
          ? gpsLap2
          : expectedLap2;
      totalKm = lapKm;
      nextTotalKm = lapKm;
    } else {
      lapNumber = 1;
      isInLeadIn = true;
      const gpsLap1Km = gpsMatch.isInLeadIn
        ? Number(gpsMatch.lapKmPos.toFixed(3))
        : Number((gpsMatch.lapKmPos + activeLeadIn).toFixed(3));
      effectiveRiddenKm =
        preferGraphLocOnLap1 && hasGraphLoc
          ? gpsLap1Km
          : Math.abs(gpsLap1Km - rawKm) <= 0.45
            ? gpsLap1Km
            : rawKm;
      totalKm = loopMeta.firstLapKm || lapKm + activeLeadIn;
      nextTotalKm = totalKm;
    }
  } else if (hasCheckpointOffset) {
    const shifted = rawKm - loopMeta.checkpointOdometerOffsetKm!;
    if (loopMeta.lap && loopMeta.lapKm > 0 && shifted > loopMeta.firstLapKm) {
      const lapKm = loopMeta.lapKm;
      const activeLeadIn = loopMeta.activeLeadInKm || loopMeta.leadInFreeRideKm || 0;
      lapNumber = 2 + Math.floor((shifted - loopMeta.firstLapKm) / lapKm);
      isInLeadIn = false;
      effectiveRiddenKm = Number((((shifted - activeLeadIn) % lapKm + lapKm) % lapKm).toFixed(3));
      totalKm = lapKm;
      nextTotalKm = lapKm;
    } else {
      lapNumber = 1;
      isInLeadIn = true;
      effectiveRiddenKm = Number(Math.max(0, Math.min(totalKm, shifted)).toFixed(3));
    }
  } else if (loopMeta.lap && loopMeta.lapKm > 0 && !inEventNow) {
    const lapKm = loopMeta.lapKm;
    const activeLeadIn = loopMeta.activeLeadInKm || loopMeta.leadInFreeRideKm || 0;
    const pastFirstLap =
      rawKm > loopMeta.firstLapKm && (laps === undefined || laps >= 1);
    if (pastFirstLap) {
      lapNumber = Math.max(2, (laps ?? 1) + 1);
      isInLeadIn = false;
      if (loopMeta.lapPhaseOffsetKm !== null) {
        effectiveRiddenKm = Number(
          ((((rawKm + loopMeta.lapPhaseOffsetKm) % lapKm) + lapKm) % lapKm).toFixed(3)
        );
      } else {
        effectiveRiddenKm = Number((((rawKm - activeLeadIn) % lapKm + lapKm) % lapKm).toFixed(3));
      }
      totalKm = lapKm;
      nextTotalKm = lapKm;
    } else {
      lapNumber = 1;
      isInLeadIn = true;
      totalKm = loopMeta.firstLapKm;
      nextTotalKm = loopMeta.firstLapKm;
      if (loopMeta.lapPhaseOffsetKm !== null) {
        effectiveRiddenKm = Number(
          Math.max(0, Math.min(totalKm, rawKm + loopMeta.lapPhaseOffsetKm)).toFixed(3)
        );
      }
    }
  } else {
    lapNumber = 1;
    isInLeadIn = true;
    if (loopMeta.lapPhaseOffsetKm !== null && !inEventNow) {
      effectiveRiddenKm = Number(
        Math.max(0, Math.min(totalKm, rawKm + loopMeta.lapPhaseOffsetKm)).toFixed(3)
      );
    }
  }

  let routeProgressKm = effectiveRiddenKm;
  let routeProgressTotalKm = totalKm;
  if (inEventNow && loopMeta.lap && loopMeta.lapKm > 0) {
    const firstLapKm = loopMeta.firstLapKm;
    if (rawKm > firstLapKm) {
      lapNumber = 2 + Math.floor((rawKm - firstLapKm) / loopMeta.lapKm);
      isInLeadIn = false;
      const lapProgressKm =
        ((rawKm - firstLapKm) % loopMeta.lapKm + loopMeta.lapKm) % loopMeta.lapKm;
      routeProgressKm = Number(lapProgressKm.toFixed(3));
      routeProgressTotalKm = loopMeta.lapKm;
    } else {
      lapNumber = 1;
      isInLeadIn = true;
      routeProgressKm = Number(Math.max(0, Math.min(firstLapKm, rawKm)).toFixed(3));
      routeProgressTotalKm = firstLapKm;
    }
  }

  return {
    routeProgressKm,
    routeProgressTotalKm,
    totalKm,
    effectiveRiddenKm,
    nextTotalKm,
    lapNumber,
    isInLeadIn,
  };
}

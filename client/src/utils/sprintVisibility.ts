import type { NextSegmentCountdown } from '../types';

export const DEFAULT_SPRINT_WARNING_DISTANCE_M = 500;
export const SPRINT_WARNING_OPTIONS_M = [250, 500, 750, 1000, 1500, 2000] as const;

/**
 * Determines whether an upcoming sprint should be displayed on the elevation
 * and sprint strip based on the user's configured warning distance.
 *
 * - Never hides an active sprint (`inSegment === true`).
 * - Never hides a sprint when `distanceToStartM` is temporarily unavailable.
 * - Uses the watched rider's `distanceToStartM` provided by `telemetry.route.nextSprint`.
 */
export function shouldShowUpcomingSprint(
  sprint: NextSegmentCountdown | null | undefined,
  warningDistanceM: number = DEFAULT_SPRINT_WARNING_DISTANCE_M
): boolean {
  if (!sprint) return false;
  if (sprint.inSegment) return true;
  if (sprint.distanceToStartM === null || sprint.distanceToStartM === undefined || !Number.isFinite(sprint.distanceToStartM)) {
    return true;
  }
  const threshold = Number.isFinite(warningDistanceM) && warningDistanceM > 0
    ? warningDistanceM
    : DEFAULT_SPRINT_WARNING_DISTANCE_M;
  return sprint.distanceToStartM <= threshold;
}

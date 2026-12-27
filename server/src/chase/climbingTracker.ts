/**
 * Cumulative elevation-gain tracker with noise deadband, duplicate/out-of-order
 * protection, jump rejection, and rider/route reset handling.
 */
export class CumulativeClimbingTracker {
  private totalClimbingM = 0;
  private anchorAltM: number | null = null;
  private lastDistanceKm: number | null = null;
  private riderId: number | null = null;
  private routeKey = '';
  private seededFromFeed = false;

  private readonly noiseDeadbandM = 1.0;
  private readonly maxSingleStepJumpM = 35;

  public reset(): void {
    this.totalClimbingM = 0;
    this.anchorAltM = null;
    this.lastDistanceKm = null;
    this.seededFromFeed = false;
  }

  /**
   * Seeds initial cumulative climbing once per rider/route if the Zwift feed
   * provides a valid positive climbing total before altitude deltas accumulate.
   */
  public seedFromFeed(feedClimbingM: number | undefined, riderId?: number, routeKey = ''): void {
    if (typeof feedClimbingM !== 'number' || !Number.isFinite(feedClimbingM) || feedClimbingM <= 0) {
      return;
    }
    this.handleContext(riderId, routeKey);
    if (!this.seededFromFeed && this.totalClimbingM === 0) {
      this.totalClimbingM = feedClimbingM;
      this.seededFromFeed = true;
    }
  }

  public recordSample(
    distanceKm: number,
    altitudeM: number,
    riderId?: number,
    routeKey = ''
  ): number {
    if (!Number.isFinite(distanceKm) || !Number.isFinite(altitudeM)) {
      return this.getClimbingM();
    }

    this.handleContext(riderId, routeKey);

    if (this.lastDistanceKm !== null) {
      // Significant backward jump (> 0.5 km) indicates a new ride/session reset
      if (distanceKm < this.lastDistanceKm - 0.5) {
        this.reset();
        this.anchorAltM = altitudeM;
        this.lastDistanceKm = distanceKm;
        return this.getClimbingM();
      }
      // Duplicate or slightly out-of-order sample: ignore without inflating
      if (distanceKm <= this.lastDistanceKm) {
        return this.getClimbingM();
      }
    }

    this.lastDistanceKm = distanceKm;

    if (this.anchorAltM === null) {
      this.anchorAltM = altitudeM;
      return this.getClimbingM();
    }

    const deltaAlt = altitudeM - this.anchorAltM;

    // Reject implausible telemetry/GPS altitude jumps; re-anchor safely
    if (Math.abs(deltaAlt) > this.maxSingleStepJumpM) {
      this.anchorAltM = altitudeM;
      return this.getClimbingM();
    }

    // Positive climb exceeding noise deadband accumulates
    if (deltaAlt >= this.noiseDeadbandM) {
      this.totalClimbingM += deltaAlt;
      this.anchorAltM = altitudeM;
    } else if (deltaAlt <= -this.noiseDeadbandM) {
      // Descending: move anchor down without adding to cumulative climbing
      this.anchorAltM = altitudeM;
    }

    return this.getClimbingM();
  }

  public getClimbingM(): number {
    return Math.round(this.totalClimbingM);
  }

  private handleContext(riderId?: number, routeKey = ''): void {
    const nextRider = typeof riderId === 'number' && Number.isFinite(riderId) ? riderId : this.riderId;
    const riderChanged = nextRider !== null && this.riderId !== null && nextRider !== this.riderId;
    const routeChanged = Boolean(routeKey && this.routeKey && routeKey !== this.routeKey);
    if (riderChanged || routeChanged) {
      this.reset();
    }
    if (nextRider !== null) this.riderId = nextRider;
    if (routeKey) this.routeKey = routeKey;
  }
}

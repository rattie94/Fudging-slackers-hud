export type HudUnits = 'metric' | 'imperial';

export const KM_TO_MI = 0.621371;
export const M_TO_FT = 3.28084;

export function isImperialUnits(units: HudUnits | boolean | undefined): boolean {
  return units === true || units === 'imperial';
}

export function convertDistanceKm(km: number, units: HudUnits | boolean): number {
  return isImperialUnits(units) ? km * KM_TO_MI : km;
}

export function convertSpeedKmh(kmh: number, units: HudUnits | boolean): number {
  return isImperialUnits(units) ? kmh * KM_TO_MI : kmh;
}

export function convertElevationM(meters: number, units: HudUnits | boolean): number {
  return isImperialUnits(units) ? meters * M_TO_FT : meters;
}

export function distanceUnitLabel(units: HudUnits | boolean): string {
  return isImperialUnits(units) ? 'mi' : 'km';
}

export function speedUnitLabel(units: HudUnits | boolean): string {
  return isImperialUnits(units) ? 'mph' : 'km/h';
}

export function elevationUnitLabel(units: HudUnits | boolean): string {
  return isImperialUnits(units) ? 'ft' : 'm';
}

/** Format a distance in km as km or mi (e.g. "14.85 km" / "9.23 mi"). */
export function formatDistanceKm(
  km: number,
  units: HudUnits | boolean,
  decimals = 2,
  compact = false
): string {
  const imp = isImperialUnits(units);
  const val = imp ? km * KM_TO_MI : km;
  const unit = imp ? 'mi' : 'km';
  return `${val.toFixed(decimals)}${compact ? '' : ' '}${unit}`;
}

/** Format a speed in km/h as km/h or mph (e.g. "43.2 km/h" / "26.8 mph"). */
export function formatSpeedKmh(
  kmh: number,
  units: HudUnits | boolean,
  decimals = 1,
  compact = false
): string {
  const imp = isImperialUnits(units);
  const val = imp ? kmh * KM_TO_MI : kmh;
  const unit = imp ? 'mph' : 'km/h';
  return `${val.toFixed(decimals)}${compact ? '' : ' '}${unit}`;
}

/** Format elevation or climbing in meters as m or ft (e.g. "184 m" / "604 ft"). */
export function formatElevationM(
  meters: number,
  units: HudUnits | boolean,
  compact = false
): string {
  const imp = isImperialUnits(units);
  const val = imp ? Math.round(meters * M_TO_FT) : Math.round(meters);
  const unit = imp ? 'ft' : 'm';
  return `${val}${compact ? '' : ' '}${unit}`;
}

/** Format short distances, rider gaps, or segment lengths in meters (m/km or ft/mi). */
export function formatMeters(
  meters: number,
  units: HudUnits | boolean,
  options?: { compact?: boolean; subUnitThreshold?: boolean; kmDecimals?: number }
): string {
  const imp = isImperialUnits(units);
  const compact = options?.compact ?? false;
  const kmDecimals = options?.kmDecimals ?? 2;
  const sep = compact ? '' : ' ';
  const sign = meters < 0 ? '-' : '';
  const absM = Math.abs(meters);

  if (imp) {
    const absFt = Math.round(absM * M_TO_FT);
    if (options?.subUnitThreshold && absFt <= 2) return `<3${sep}ft`;
    if (absFt >= 5280) {
      return `${sign}${((absM / 1000) * KM_TO_MI).toFixed(kmDecimals)}${sep}mi`;
    }
    return `${sign}${absFt}${sep}ft`;
  }

  if (options?.subUnitThreshold && absM < 1) return `<1${sep}m`;
  if (absM >= 1000) {
    return `${sign}${(absM / 1000).toFixed(kmDecimals)}${sep}km`;
  }
  return `${sign}${Math.round(absM)}${sep}m`;
}

/** Format closing/opening rate in s/km as s/km or s/mi. */
export function formatClosingRateSecPerKm(
  secPerKm: number,
  units: HudUnits | boolean,
  decimals = 1
): string {
  const imp = isImperialUnits(units);
  const val = imp ? secPerKm / KM_TO_MI : secPerKm;
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)} ${imp ? 's/mi' : 's/km'}`;
}

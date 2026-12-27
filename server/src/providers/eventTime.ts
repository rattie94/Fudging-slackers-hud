import type { ZwiftEventInfo } from '../types.js';

/**
 * Parses a Zwift timestamp into canonical UTC ISO-8601 (`...Z`).
 * Zwift timestamps without a timezone suffix are treated as UTC (never server-local).
 */
export function parseZwiftUtcIso(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Normalize "+0000" / "-0500" offset to "+00:00" / "-05:00"
  let normalized = trimmed.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  // If ISO-like without timezone suffix (no Z and no +/-HH:MM at end), treat as UTC
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(normalized)) {
    normalized = normalized.replace(' ', 'T') + 'Z';
  }
  const ms = Date.parse(normalized);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * Formats a UTC ISO string into Norwegian local time (Europe/Oslo) HH:MM:SS.
 * Timezone conversion happens once here; DST (CET +01:00 / CEST +02:00) is handled by Intl.
 */
export function formatOsloTime(utcIso: string | null | undefined): string {
  const canonical = parseZwiftUtcIso(utcIso);
  if (!canonical) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Oslo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(canonical));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const hh = get('hour') === '24' ? '00' : get('hour');
  return `${hh}:${get('minute')}:${get('second')}`;
}

export interface PenScheduleResult {
  targetStartIso: string | null;
  chaserStartIso: string | null;
  delaySec: number | null;
  targetTimeAvailable: boolean;
  chaserTimeAvailable: boolean;
  warnings: string[];
}

export function computePenSchedule(
  event: ZwiftEventInfo,
  targetPenLabel: string,
  chaserPenLabel: string
): PenScheduleResult {
  const clean = (s: string) => s.replace(/^PEN\s+/i, '').trim().toUpperCase();
  const targetClean = clean(targetPenLabel);
  const chaserClean = clean(chaserPenLabel);

  const targetSg = event.subgroups.find((s) => clean(s.subgroupLabel) === targetClean);
  const chaserSg = event.subgroups.find((s) => clean(s.subgroupLabel) === chaserClean);

  const targetStartIso = parseZwiftUtcIso(targetSg?.eventSubgroupStart);
  const chaserStartIso = parseZwiftUtcIso(chaserSg?.eventSubgroupStart);

  const warnings: string[] = [];
  if (!targetSg) warnings.push(`Target pen ${targetClean} not found in event subgroups`);
  else if (!targetStartIso) warnings.push(`Target pen ${targetClean} start time unavailable`);
  if (!chaserSg) warnings.push(`Chaser pen ${chaserClean} not found in event subgroups`);
  else if (!chaserStartIso) warnings.push(`Chaser pen ${chaserClean} start time unavailable`);

  let delaySec: number | null = null;
  if (targetStartIso && chaserStartIso) {
    delaySec = Math.max(
      0,
      Math.round((Date.parse(chaserStartIso) - Date.parse(targetStartIso)) / 1000)
    );
  }

  return {
    targetStartIso,
    chaserStartIso,
    delaySec,
    targetTimeAvailable: Boolean(targetStartIso),
    chaserTimeAvailable: Boolean(chaserStartIso),
    warnings,
  };
}

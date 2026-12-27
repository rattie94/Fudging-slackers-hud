/**
 * Canonical UTC <-> Europe/Oslo (Norwegian local time) conversion helpers.
 * Timezone conversion happens once at the UI boundary; internal state remains UTC ISO.
 */

export function parseUtcIso(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let normalized = trimmed.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(normalized)) {
    normalized = normalized.replace(' ', 'T') + 'Z';
  }
  const ms = Date.parse(normalized);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

export function formatOsloTime(utcIso: string | null | undefined): string {
  const canonical = parseUtcIso(utcIso);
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

function getOsloDateParts(ms: number): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Oslo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(ms));
  const num = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const hour = num('hour') === 24 ? 0 : num('hour');
  return {
    year: num('year'),
    month: num('month'),
    day: num('day'),
    hour,
    minute: num('minute'),
    second: num('second'),
  };
}

/**
 * Converts a Norwegian local time string (HH:MM or HH:MM:SS in Europe/Oslo)
 * to a canonical UTC ISO string, handling CET/CEST DST and midnight crossings.
 */
export function osloTimeInputToUtcIso(
  timeStr: string,
  referenceUtcIso?: string | null,
  minAfterUtcIso?: string | null
): string | null {
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  const ss = Number(match[3] ?? '0');
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return null;

  const refMs = parseUtcIso(referenceUtcIso) ? Date.parse(parseUtcIso(referenceUtcIso)!) : Date.now();
  const baseDate = getOsloDateParts(refMs);

  const resolveOsloWallTime = (y: number, m: number, d: number): number => {
    // Initial guess assuming UTC+1, then refine using actual Europe/Oslo offset at that instant
    let guess = Date.UTC(y, m - 1, d, hh - 1, mm, ss);
    for (let i = 0; i < 2; i += 1) {
      const actual = getOsloDateParts(guess);
      const actualWallMs = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
      const wantedWallMs = Date.UTC(y, m - 1, d, hh, mm, ss);
      guess += wantedWallMs - actualWallMs;
    }
    return guess;
  };

  let utcMs = resolveOsloWallTime(baseDate.year, baseDate.month, baseDate.day);

  // Handle midnight crossing relative to minAfterUtcIso (e.g. Target 23:55, Chaser 00:05)
  const minIso = parseUtcIso(minAfterUtcIso);
  if (minIso) {
    const minMs = Date.parse(minIso);
    if (utcMs < minMs) {
      const nextDay = new Date(Date.UTC(baseDate.year, baseDate.month - 1, baseDate.day + 1));
      utcMs = resolveOsloWallTime(nextDay.getUTCFullYear(), nextDay.getUTCMonth() + 1, nextDay.getUTCDate());
    }
  }

  return new Date(utcMs).toISOString();
}

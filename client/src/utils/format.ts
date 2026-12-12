export function formatMmSs(totalSeconds: number, showSign = false): string {
  const rounded = Math.round(totalSeconds);
  const abs = Math.abs(rounded);
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  const formatted = `${mins}:${String(secs).padStart(2, '0')}`;
  if (!showSign) return formatted;
  if (rounded > 0) return `+${formatted}`;
  if (rounded < 0) return `-${formatted}`;
  return `0:00`;
}

export function formatClockMmSs(totalSeconds: number): string {
  const abs = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatMinSec(totalSeconds: number): string {
  const abs = Math.abs(Math.round(totalSeconds));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatMinSecSigned(totalSeconds: number): string {
  const rounded = Math.round(totalSeconds);
  if (rounded === 0) return '0m 00s';
  const formatted = formatMinSec(rounded);
  return rounded > 0 ? `+${formatted}` : `-${formatted}`;
}

export function parseTimeInputToSec(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const colonMatch = s.match(/^([+-])?(\d+):(\d{1,2})(?:\.(\d+))?$/);
  if (colonMatch) {
    const sign = colonMatch[1] === '-' ? -1 : 1;
    const mins = Number(colonMatch[2]);
    const secs = Number(colonMatch[3]) + (colonMatch[4] ? Number(`0.${colonMatch[4]}`) : 0);
    return sign * (mins * 60 + secs);
  }
  const msMatch = s.match(/^([+-])?(?:(\d+(?:\.\d+)?)\s*m)?\s*(?:(\d+(?:\.\d+)?)\s*s)?$/);
  if (msMatch && (msMatch[2] !== undefined || msMatch[3] !== undefined)) {
    const sign = msMatch[1] === '-' ? -1 : 1;
    const mins = msMatch[2] ? Number(msMatch[2]) : 0;
    const secs = msMatch[3] ? Number(msMatch[3]) : 0;
    return sign * (mins * 60 + secs);
  }
  const num = Number(s);
  return Number.isFinite(num) ? num : null;
}

export function formatDistanceGap(meters: number): string {
  const abs = Math.abs(Math.round(meters));
  const sign = meters < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${sign}${(abs / 1000).toFixed(2)} km`;
  }
  return `${sign}${abs} m`;
}

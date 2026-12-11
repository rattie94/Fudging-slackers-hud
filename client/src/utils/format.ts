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

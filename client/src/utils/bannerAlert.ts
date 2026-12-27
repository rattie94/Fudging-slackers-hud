import type { TacticalAlert } from '../types.ts';

export function selectBannerAlert(
  alerts: TacticalAlert[] | undefined | null,
  attackAlertsEnabled: boolean,
  now = Date.now()
): TacticalAlert | null {
  if (!attackAlertsEnabled || !Array.isArray(alerts) || alerts.length === 0) return null;
  const valid = alerts.filter((a) => (typeof a.expiresAt === 'number' ? now <= a.expiresAt : true));
  if (valid.length === 0) return null;
  const rank = (a: TacticalAlert) =>
    a.priority === 'CRITICAL' || a.severity === 'danger'
      ? 3
      : a.priority === 'HIGH' || a.severity === 'warn'
        ? 2
        : a.priority === 'MEDIUM' || a.severity === 'info'
          ? 1
          : 0;
  return [...valid].sort((a, b) => {
    const diff = rank(b) - rank(a);
    return diff !== 0 ? diff : b.ts - a.ts;
  })[0];
}

import type {
  DeclarativeBindingValue,
  DeclarativeTextOrBinding,
} from '../../../shared/declarativePanel';

const PLUGIN_PANEL_ID_RE = /^plugin:([a-z0-9][a-z0-9._-]{1,62}[a-z0-9]):([a-z0-9][a-z0-9_-]{0,62})$/;

export interface DeclarativeDataContext {
  watching?: Record<string, unknown> | null;
  nearby?: unknown[] | null;
  route?: Record<string, unknown> | null;
  segments?: Record<string, unknown> | null;
  settings?: Record<string, unknown> | null;
}

const SAFE_ROOT_KEYS = new Set(['watching', 'nearby', 'route', 'segments', 'settings']);
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

export function parsePluginPanelId(panelId: string): { pluginId: string; panelSlug: string } | null {
  const match = PLUGIN_PANEL_ID_RE.exec(panelId);
  if (!match) return null;
  return { pluginId: match[1], panelSlug: match[2] };
}

export function resolveBindingPath(path: string, context: DeclarativeDataContext): unknown {
  if (typeof path !== 'string' || !path.trim()) return undefined;
  const parts = path.trim().split('.');
  const root = parts[0];
  if (!SAFE_ROOT_KEYS.has(root)) return undefined;

  let current: unknown = (context as Record<string, unknown>)[root];
  for (let i = 1; i < parts.length; i += 1) {
    const seg = parts[i];
    if (!seg || FORBIDDEN_PATH_SEGMENTS.has(seg)) return undefined;
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      if (seg === 'length') {
        current = current.length;
        continue;
      }
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
      continue;
    }
    if (typeof current === 'object') {
      const obj = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(obj, seg)) return undefined;
      current = obj[seg];
      continue;
    }
    return undefined;
  }
  return current;
}

export function isDeclarativeBindingObject(val: unknown): val is DeclarativeBindingValue {
  return Boolean(val && typeof val === 'object' && typeof (val as DeclarativeBindingValue).bind === 'string');
}

function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatBoundValue(
  val: unknown,
  fallback = '—',
  format?: DeclarativeBindingValue['format']
): string {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return fallback;
    switch (format) {
      case 'integer':
        return Math.round(val).toString();
      case 'decimal1':
        return val.toFixed(1);
      case 'decimal2':
        return val.toFixed(2);
      case 'percent':
        return `${val.toFixed(0)}%`;
      case 'duration_ms':
        return formatDurationMs(val);
      default:
        return Number.isInteger(val) ? String(val) : val.toFixed(1);
    }
  }
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return `${val.length}`;
  return fallback;
}

export function resolveTextOrBinding(
  value: DeclarativeTextOrBinding | undefined,
  context: DeclarativeDataContext,
  fallback = '—'
): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string') return value;
  if (isDeclarativeBindingObject(value)) {
    const resolved = resolveBindingPath(value.bind, context);
    const fb = value.fallback !== undefined ? String(value.fallback) : fallback;
    const formatted = formatBoundValue(resolved, fb, value.format);
    if (value.unit && resolved !== undefined && resolved !== null) {
      return `${formatted} ${value.unit}`;
    }
    return formatted;
  }
  return fallback;
}

export function resolveNumericValue(
  value: number | DeclarativeBindingValue | undefined,
  context: DeclarativeDataContext,
  fallback = 0
): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (isDeclarativeBindingObject(value)) {
    const resolved = resolveBindingPath(value.bind, context);
    if (typeof resolved === 'number' && Number.isFinite(resolved)) return resolved;
  }
  return fallback;
}

export function resolveArrayItems(
  itemsBind: string | undefined,
  context: DeclarativeDataContext,
  maxItems: number
): unknown[] {
  if (!itemsBind) return [];
  const resolved = resolveBindingPath(itemsBind, context);
  if (!Array.isArray(resolved)) return [];
  return resolved.slice(0, maxItems);
}

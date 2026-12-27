import type { FsNearbyRider } from '../types.ts';
import { splitPelotonRadarOrder } from './nearbyOrder.ts';

export type PelotonColumnKey =
  | 'avatar'
  | 'flag'
  | 'cat'
  | 'name'
  | 'gap'
  | 'distance'
  | 'power'
  | 'wkg'
  | 'speed'
  | 'hr'
  | 'cadence';

export const ALL_PELOTON_COLUMNS: readonly PelotonColumnKey[] = [
  'avatar',
  'flag',
  'cat',
  'name',
  'gap',
  'distance',
  'power',
  'wkg',
  'speed',
  'hr',
  'cadence',
];

export const PELOTON_COLUMN_LABELS: Record<PelotonColumnKey, string> = {
  avatar: 'Avatar',
  flag: 'Flag',
  cat: 'Category',
  name: 'Name',
  gap: 'Gap (m & s)',
  distance: 'Distance',
  power: 'Power (W)',
  wkg: 'W/kg',
  speed: 'Speed',
  hr: 'Heart Rate',
  cadence: 'Cadence',
};

export type PelotonOrientation = 'vertical' | 'horizontal';
export type PelotonDensity = 'compact' | 'expanded';
export type PelotonSortBy = 'position' | 'gap_abs' | 'power' | 'wkg' | 'speed' | 'name';
export type PelotonPresetId = 'compact' | 'race' | 'full_telemetry';

export interface PelotonWindowSettings {
  orientation: PelotonOrientation;
  columnCount: 'auto' | 1 | 2 | 3 | 4;
  rowHeightPx: number;
  rowGapPx: number;
  fontScale: number;
  avatarSizePx: number;
  density: PelotonDensity;
  visibleColumns: Record<PelotonColumnKey, boolean>;
  columnOrder: PelotonColumnKey[];
  sortBy: PelotonSortBy;
  maxRiders: number;
  limitMode: 'auto' | 'manual';
  ridersPerSide: number;
  ridersBehind: number;
  ridersAhead: number;
  showHeader: boolean;
  highlightYou: boolean;
  highlightTeam: boolean;
  highlightWatched: boolean;
  showTeamIndicator: boolean;
  showWatchedIndicator: boolean;
  showAttackIndicator: boolean;
}

export const DEFAULT_VISIBLE_COLUMNS: Record<PelotonColumnKey, boolean> = {
  avatar: true,
  flag: false,
  cat: true,
  name: true,
  gap: false,
  distance: false,
  power: true,
  wkg: true,
  speed: false,
  hr: false,
  cadence: false,
};

export const DEFAULT_PELOTON_WINDOW_SETTINGS: PelotonWindowSettings = {
  orientation: 'horizontal',
  columnCount: 'auto',
  rowHeightPx: 22,
  rowGapPx: 0,
  fontScale: 1.0,
  avatarSizePx: 34,
  density: 'compact',
  visibleColumns: { ...DEFAULT_VISIBLE_COLUMNS },
  columnOrder: [...ALL_PELOTON_COLUMNS],
  sortBy: 'position',
  maxRiders: 10,
  limitMode: 'manual',
  ridersPerSide: 5,
  ridersBehind: 5,
  ridersAhead: 5,
  showHeader: false,
  highlightYou: true,
  highlightTeam: true,
  highlightWatched: true,
  showTeamIndicator: true,
  showWatchedIndicator: true,
  showAttackIndicator: true,
};

export const PELOTON_PRESETS: Record<
  PelotonPresetId,
  {
    label: string;
    patch: Partial<PelotonWindowSettings> & { visibleColumns: Record<PelotonColumnKey, boolean> };
  }
> = {
  compact: {
    label: 'Compact',
    patch: {
      density: 'compact',
      rowHeightPx: 20,
      rowGapPx: 0,
      fontScale: 0.9,
      avatarSizePx: 12,
      visibleColumns: {
        avatar: true,
        flag: false,
        cat: false,
        name: true,
        gap: true,
        distance: false,
        power: false,
        wkg: true,
        speed: false,
        hr: false,
        cadence: false,
      },
    },
  },
  race: {
    label: 'Race',
    patch: {
      density: 'compact',
      rowHeightPx: 22,
      rowGapPx: 0,
      fontScale: 1.0,
      avatarSizePx: 14,
      visibleColumns: {
        avatar: true,
        flag: false,
        cat: true,
        name: true,
        gap: true,
        distance: false,
        power: true,
        wkg: true,
        speed: true,
        hr: false,
        cadence: false,
      },
    },
  },
  full_telemetry: {
    label: 'Full Telemetry',
    patch: {
      density: 'expanded',
      rowHeightPx: 28,
      rowGapPx: 2,
      fontScale: 1.05,
      avatarSizePx: 16,
      visibleColumns: {
        avatar: true,
        flag: true,
        cat: true,
        name: true,
        gap: true,
        distance: true,
        power: true,
        wkg: true,
        speed: true,
        hr: true,
        cadence: true,
      },
    },
  },
};

export function getPelotonSettingsStorageKey(instanceId = 'default'): string {
  const clean = instanceId.trim() || 'default';
  return clean === 'default'
    ? 'fs-peloton-strip-settings-v2'
    : `fs-peloton-strip-settings-v2:${clean}`;
}

export function sanitizePelotonWindowSettings(
  raw: Partial<PelotonWindowSettings> | null | undefined
): PelotonWindowSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PELOTON_WINDOW_SETTINGS };
  const visibleColumns: Record<PelotonColumnKey, boolean> = { ...DEFAULT_VISIBLE_COLUMNS };
  if (raw.visibleColumns && typeof raw.visibleColumns === 'object') {
    for (const k of ALL_PELOTON_COLUMNS) {
      if (typeof raw.visibleColumns[k] === 'boolean') {
        visibleColumns[k] = raw.visibleColumns[k];
      }
    }
  }
  const seenOrder = new Set<PelotonColumnKey>();
  const columnOrder: PelotonColumnKey[] = [];
  if (Array.isArray(raw.columnOrder)) {
    for (const col of raw.columnOrder) {
      if (ALL_PELOTON_COLUMNS.includes(col) && !seenOrder.has(col)) {
        seenOrder.add(col);
        columnOrder.push(col);
      }
    }
  }
  for (const col of ALL_PELOTON_COLUMNS) {
    if (!seenOrder.has(col)) columnOrder.push(col);
  }

  return {
    orientation: raw.orientation === 'horizontal' ? 'horizontal' : 'vertical',
    columnCount:
      raw.columnCount === 1 || raw.columnCount === 2 || raw.columnCount === 3 || raw.columnCount === 4
        ? raw.columnCount
        : 'auto',
    rowHeightPx:
      typeof raw.rowHeightPx === 'number' && Number.isFinite(raw.rowHeightPx)
        ? Math.max(18, Math.min(38, Math.round(raw.rowHeightPx)))
        : DEFAULT_PELOTON_WINDOW_SETTINGS.rowHeightPx,
    rowGapPx:
      typeof raw.rowGapPx === 'number' && Number.isFinite(raw.rowGapPx)
        ? Math.max(0, Math.min(8, Math.round(raw.rowGapPx)))
        : DEFAULT_PELOTON_WINDOW_SETTINGS.rowGapPx,
    fontScale:
      typeof raw.fontScale === 'number' && Number.isFinite(raw.fontScale)
        ? Math.max(0.8, Math.min(1.35, Number(raw.fontScale.toFixed(2))))
        : DEFAULT_PELOTON_WINDOW_SETTINGS.fontScale,
    avatarSizePx:
      typeof raw.avatarSizePx === 'number' && Number.isFinite(raw.avatarSizePx)
        ? Math.max(10, Math.min(48, Math.round(raw.avatarSizePx)))
        : DEFAULT_PELOTON_WINDOW_SETTINGS.avatarSizePx,
    density: raw.density === 'expanded' ? 'expanded' : 'compact',
    visibleColumns,
    columnOrder,
    sortBy:
      raw.sortBy === 'gap_abs' ||
      raw.sortBy === 'power' ||
      raw.sortBy === 'wkg' ||
      raw.sortBy === 'speed' ||
      raw.sortBy === 'name'
        ? raw.sortBy
        : 'position',
    maxRiders:
      typeof raw.maxRiders === 'number' && Number.isFinite(raw.maxRiders)
        ? Math.max(4, Math.min(80, Math.round(raw.maxRiders)))
        : DEFAULT_PELOTON_WINDOW_SETTINGS.maxRiders,
    limitMode: raw.limitMode === 'auto' ? 'auto' : 'manual',
    ridersPerSide:
      typeof raw.ridersPerSide === 'number' && Number.isFinite(raw.ridersPerSide)
        ? Math.max(1, Math.min(40, Math.round(raw.ridersPerSide)))
        : DEFAULT_PELOTON_WINDOW_SETTINGS.ridersPerSide,
    ridersBehind:
      typeof raw.ridersBehind === 'number' && Number.isFinite(raw.ridersBehind)
        ? Math.max(1, Math.min(20, Math.round(raw.ridersBehind)))
        : typeof raw.ridersPerSide === 'number' && Number.isFinite(raw.ridersPerSide)
          ? Math.max(1, Math.min(20, Math.round(raw.ridersPerSide)))
          : DEFAULT_PELOTON_WINDOW_SETTINGS.ridersBehind,
    ridersAhead:
      typeof raw.ridersAhead === 'number' && Number.isFinite(raw.ridersAhead)
        ? Math.max(1, Math.min(20, Math.round(raw.ridersAhead)))
        : typeof raw.ridersPerSide === 'number' && Number.isFinite(raw.ridersPerSide)
          ? Math.max(1, Math.min(20, Math.round(raw.ridersPerSide)))
          : DEFAULT_PELOTON_WINDOW_SETTINGS.ridersAhead,
    showHeader: typeof raw.showHeader === 'boolean' ? raw.showHeader : true,
    highlightYou: typeof raw.highlightYou === 'boolean' ? raw.highlightYou : true,
    highlightTeam: typeof raw.highlightTeam === 'boolean' ? raw.highlightTeam : true,
    highlightWatched: typeof raw.highlightWatched === 'boolean' ? raw.highlightWatched : true,
    showTeamIndicator: typeof raw.showTeamIndicator === 'boolean' ? raw.showTeamIndicator : true,
    showWatchedIndicator:
      typeof raw.showWatchedIndicator === 'boolean' ? raw.showWatchedIndicator : true,
    showAttackIndicator:
      typeof raw.showAttackIndicator === 'boolean' ? raw.showAttackIndicator : true,
  };
}

export function applyPelotonPreset(
  current: PelotonWindowSettings,
  presetId: PelotonPresetId
): PelotonWindowSettings {
  const preset = PELOTON_PRESETS[presetId];
  return sanitizePelotonWindowSettings({
    ...current,
    ...preset.patch,
    // Preserve orientation, columnOrder, sortBy, maxRiders, showHeader
    orientation: current.orientation,
    columnOrder: current.columnOrder,
    sortBy: current.sortBy,
    maxRiders: current.maxRiders,
    showHeader: current.showHeader,
  });
}

export function movePelotonColumn(
  order: readonly PelotonColumnKey[],
  key: PelotonColumnKey,
  dir: -1 | 1
): PelotonColumnKey[] {
  const idx = order.indexOf(key);
  if (idx === -1) return [...order];
  const nextIdx = idx + dir;
  if (nextIdx < 0 || nextIdx >= order.length) return [...order];
  const copy = [...order];
  const [item] = copy.splice(idx, 1);
  copy.splice(nextIdx, 0, item);
  return copy;
}

export function resolveActiveColumns(settings: PelotonWindowSettings): PelotonColumnKey[] {
  return settings.columnOrder.filter((k) => settings.visibleColumns[k]);
}

export interface OrderedPelotonEntry {
  rider: FsNearbyRider;
  gapM: number;
  direction: 'ahead' | 'behind' | 'you';
  position: number;
}

export function buildOrderedPelotonRows(params: {
  riders: readonly FsNearbyRider[];
  watchedRow: FsNearbyRider;
  watchedId: number;
  refSpeedMps: number;
  settings: PelotonWindowSettings;
}): {
  ahead: OrderedPelotonEntry[];
  behind: OrderedPelotonEntry[];
  unified: OrderedPelotonEntry[];
} {
  const split = splitPelotonRadarOrder(params.riders, params.watchedId, params.refSpeedMps);
  const limitBehind =
    params.settings.limitMode === 'manual'
      ? (params.settings.ridersBehind ?? params.settings.ridersPerSide)
      : Math.max(2, Math.ceil(params.settings.maxRiders / 2));
  const limitAhead =
    params.settings.limitMode === 'manual'
      ? (params.settings.ridersAhead ?? params.settings.ridersPerSide)
      : Math.max(2, Math.ceil(params.settings.maxRiders / 2));

  const activeIdx = params.riders.findIndex(
    (r) => Boolean(r.isWatching) || r.athleteId === params.watchedId
  );
  const youPos = activeIdx >= 0 ? activeIdx + 1 : split.ahead.length + 1;

  const aheadLimited = split.ahead.slice(0, limitAhead).map((e, idx) => ({
    rider: e.rider,
    gapM: e.gapM,
    direction: 'ahead' as const,
    position: Math.max(1, youPos - (idx + 1)),
  }));
  const behindLimited = split.behind.slice(0, limitBehind).map((e, idx) => ({
    rider: e.rider,
    gapM: e.gapM,
    direction: 'behind' as const,
    position: youPos + idx + 1,
  }));

  if (params.settings.sortBy === 'position') {
    const unified: OrderedPelotonEntry[] = [
      ...[...aheadLimited].reverse(),
      { rider: params.watchedRow, gapM: 0, direction: 'you' as const, position: youPos },
      ...behindLimited,
    ].slice(0, Math.max(params.settings.maxRiders + 1, limitBehind + limitAhead + 1));
    return { ahead: aheadLimited, behind: behindLimited, unified };
  }

  const allNonYou: OrderedPelotonEntry[] = [...aheadLimited, ...behindLimited];
  allNonYou.sort((a, b) => {
    switch (params.settings.sortBy) {
      case 'gap_abs':
        return Math.abs(a.gapM) - Math.abs(b.gapM) || a.rider.athleteId - b.rider.athleteId;
      case 'power':
        return b.rider.powerW - a.rider.powerW || a.rider.athleteId - b.rider.athleteId;
      case 'wkg':
        return (b.rider.wkg ?? -1) - (a.rider.wkg ?? -1) || a.rider.athleteId - b.rider.athleteId;
      case 'speed':
        return b.rider.speedKmh - a.rider.speedKmh || a.rider.athleteId - b.rider.athleteId;
      case 'name':
        return a.rider.fullName.localeCompare(b.rider.fullName);
      default:
        return 0;
    }
  });

  const sliced = allNonYou.slice(0, params.settings.maxRiders);
  return {
    ahead: aheadLimited,
    behind: behindLimited,
    unified: [
      { rider: params.watchedRow, gapM: 0, direction: 'you' as const, position: youPos },
      ...sliced,
    ].map((entry, idx) => ({ ...entry, position: idx + 1 })),
  };
}

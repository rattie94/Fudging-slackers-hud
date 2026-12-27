export type RefreshDataType = 'telemetry' | 'race_info' | 'entrants';
export type RefreshIntervalOption = 'event' | 'manual' | 15 | 30 | 60 | 300;
export type RefreshFreshnessStatus = 'live' | 'delayed' | 'stale' | 'manual' | 'error';

export interface RefreshDataProfile {
  autoRefresh: boolean;
  interval: RefreshIntervalOption;
}

export interface WindowRefreshConfig extends RefreshDataProfile {
  useGlobalDefault: boolean;
}

export interface GlobalRefreshSettings {
  version: 1;
  globalDefaults: Record<RefreshDataType, RefreshDataProfile>;
  windows: Record<string, WindowRefreshConfig>;
}

export const REFRESH_STORAGE_KEY = 'fshud-universal-refresh-v1';

export const REFRESH_INTERVAL_OPTIONS: Record<RefreshDataType, Array<{ value: RefreshIntervalOption; label: string }>> = {
  telemetry: [
    { value: 'event', label: 'Event-driven (WS)' },
    { value: 'manual', label: 'Manual snapshot' },
  ],
  race_info: [
    { value: 15, label: '15s' },
    { value: 30, label: '30s' },
    { value: 60, label: '60s' },
    { value: 'manual', label: 'Manual only' },
  ],
  entrants: [
    { value: 30, label: '30s' },
    { value: 60, label: '60s' },
    { value: 300, label: '5 min' },
    { value: 'manual', label: 'Manual only' },
  ],
};

export function createDefaultGlobalRefreshSettings(): GlobalRefreshSettings {
  return {
    version: 1,
    globalDefaults: {
      telemetry: { autoRefresh: true, interval: 'event' },
      race_info: { autoRefresh: true, interval: 30 },
      entrants: { autoRefresh: true, interval: 60 },
    },
    windows: {},
  };
}

export function sanitizeIntervalForType(
  dataType: RefreshDataType,
  value: unknown
): RefreshIntervalOption {
  const allowed = REFRESH_INTERVAL_OPTIONS[dataType].map((o) => o.value);
  if (allowed.includes(value as RefreshIntervalOption)) {
    return value as RefreshIntervalOption;
  }
  return createDefaultGlobalRefreshSettings().globalDefaults[dataType].interval;
}

export function loadRefreshSettings(): GlobalRefreshSettings {
  const defaults = createDefaultGlobalRefreshSettings();
  try {
    const raw = localStorage.getItem(REFRESH_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GlobalRefreshSettings>;
    const globalDefaults = { ...defaults.globalDefaults };
    (['telemetry', 'race_info', 'entrants'] as RefreshDataType[]).forEach((dt) => {
      const src = parsed.globalDefaults?.[dt];
      if (src) {
        globalDefaults[dt] = {
          autoRefresh: typeof src.autoRefresh === 'boolean' ? src.autoRefresh : defaults.globalDefaults[dt].autoRefresh,
          interval: sanitizeIntervalForType(dt, src.interval),
        };
      }
    });
    const windows: Record<string, WindowRefreshConfig> = {};
    if (parsed.windows && typeof parsed.windows === 'object') {
      for (const [k, v] of Object.entries(parsed.windows)) {
        if (!v || typeof v !== 'object') continue;
        windows[k] = {
          useGlobalDefault: typeof v.useGlobalDefault === 'boolean' ? v.useGlobalDefault : true,
          autoRefresh: typeof v.autoRefresh === 'boolean' ? v.autoRefresh : true,
          interval:
            v.interval === 'event' || v.interval === 'manual' || v.interval === 15 || v.interval === 30 || v.interval === 60 || v.interval === 300
              ? v.interval
              : 'event',
        };
      }
    }
    return { version: 1, globalDefaults, windows };
  } catch {
    return defaults;
  }
}

export function saveRefreshSettings(settings: GlobalRefreshSettings): void {
  try {
    localStorage.setItem(REFRESH_STORAGE_KEY, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent('fshud:refresh-settings-changed', { detail: settings }));
  } catch {
    // ignore storage errors
  }
}

export function resolveWindowRefreshConfig(
  settings: GlobalRefreshSettings,
  windowKey: string,
  dataType: RefreshDataType
): WindowRefreshConfig {
  const globalProfile = settings.globalDefaults[dataType];
  const winCfg = settings.windows[windowKey];
  if (!winCfg || winCfg.useGlobalDefault) {
    return {
      useGlobalDefault: true,
      autoRefresh: globalProfile.autoRefresh,
      interval: globalProfile.interval,
    };
  }
  return {
    useGlobalDefault: false,
    autoRefresh: winCfg.autoRefresh,
    interval: sanitizeIntervalForType(dataType, winCfg.interval),
  };
}

export function updateWindowRefreshConfig(
  settings: GlobalRefreshSettings,
  windowKey: string,
  dataType: RefreshDataType,
  patch: Partial<WindowRefreshConfig>
): GlobalRefreshSettings {
  const current = resolveWindowRefreshConfig(settings, windowKey, dataType);
  const next: WindowRefreshConfig = {
    useGlobalDefault: patch.useGlobalDefault ?? current.useGlobalDefault,
    autoRefresh: patch.autoRefresh ?? current.autoRefresh,
    interval: sanitizeIntervalForType(dataType, patch.interval ?? current.interval),
  };
  return {
    ...settings,
    windows: {
      ...settings.windows,
      [windowKey]: next,
    },
  };
}

export function updateGlobalRefreshDefault(
  settings: GlobalRefreshSettings,
  dataType: RefreshDataType,
  patch: Partial<RefreshDataProfile>
): GlobalRefreshSettings {
  const cur = settings.globalDefaults[dataType];
  return {
    ...settings,
    globalDefaults: {
      ...settings.globalDefaults,
      [dataType]: {
        autoRefresh: patch.autoRefresh ?? cur.autoRefresh,
        interval: sanitizeIntervalForType(dataType, patch.interval ?? cur.interval),
      },
    },
  };
}

export function getIntervalMs(config: RefreshDataProfile): number | null {
  if (!config.autoRefresh || config.interval === 'manual' || config.interval === 'event') {
    return null;
  }
  return config.interval * 1000;
}

export function formatIntervalLabel(interval: RefreshIntervalOption, autoRefresh = true): string {
  if (!autoRefresh || interval === 'manual') return 'Manual';
  if (interval === 'event') return 'Live';
  if (interval === 300) return '5m';
  return `${interval}s`;
}

export function computeFreshnessStatus(params: {
  lastUpdatedMs: number | null;
  nowMs: number;
  dataType: RefreshDataType;
  autoRefresh: boolean;
  interval: RefreshIntervalOption;
  wsConnected?: boolean;
  lastError?: string | null;
}): RefreshFreshnessStatus {
  const { lastUpdatedMs, nowMs, dataType, autoRefresh, interval, wsConnected = true, lastError } = params;

  if (lastUpdatedMs === null) {
    return lastError ? 'error' : !autoRefresh || interval === 'manual' ? 'manual' : 'stale';
  }

  const ageMs = Math.max(0, nowMs - lastUpdatedMs);

  if (dataType === 'telemetry' && interval === 'event') {
    if (!wsConnected && ageMs > 12000) return 'stale';
    if (ageMs <= 4500 && wsConnected) return 'live';
    if (ageMs <= 12000) return 'delayed';
    return 'stale';
  }

  if (!autoRefresh || interval === 'manual') {
    return ageMs > 300000 ? 'stale' : 'manual';
  }

  const expectedMs = typeof interval === 'number' ? interval * 1000 : 30000;
  if (lastError && ageMs > expectedMs * 1.5) return 'stale';
  if (ageMs <= expectedMs * 1.5) return 'live';
  if (ageMs <= expectedMs * 2.5) return 'delayed';
  return 'stale';
}

export function formatRelativeAge(lastUpdatedMs: number | null, nowMs: number): string {
  if (lastUpdatedMs === null) return 'Never';
  const sec = Math.max(0, Math.floor((nowMs - lastUpdatedMs) / 1000));
  if (sec < 2) return 'Just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ago`;
}

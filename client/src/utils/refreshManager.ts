import { useCallback, useEffect, useRef, useState } from 'react';
import {
  computeFreshnessStatus,
  getIntervalMs,
  loadRefreshSettings,
  resolveWindowRefreshConfig,
  saveRefreshSettings,
  updateGlobalRefreshDefault,
  updateWindowRefreshConfig,
  type GlobalRefreshSettings,
  type RefreshDataType,
  type RefreshFreshnessStatus,
  type RefreshIntervalOption,
  type WindowRefreshConfig,
} from './refreshConfig.ts';

interface CacheEntry<T> {
  value: T;
  fetchedAtMs: number;
}

const inFlightRequests = new Map<string, Promise<unknown>>();
const responseCache = new Map<string, CacheEntry<unknown>>();

export function clearRefreshRequestCache(): void {
  inFlightRequests.clear();
  responseCache.clear();
}

/**
 * Shared client-side request deduplication + short TTL cache.
 * Multiple race windows requesting the same resource simultaneously share one
 * in-flight promise. Failed requests never overwrite valid cached data.
 */
export async function deduplicatedFetch<T>(
  resourceKey: string,
  fetcher: () => Promise<T>,
  options: { minCacheMs?: number; force?: boolean; nowMs?: number } = {}
): Promise<T> {
  const now = options.nowMs ?? Date.now();
  const minCacheMs = options.minCacheMs ?? 2500;

  if (!options.force) {
    const cached = responseCache.get(resourceKey) as CacheEntry<T> | undefined;
    if (cached && now - cached.fetchedAtMs < minCacheMs) {
      return cached.value;
    }
  }

  const existing = inFlightRequests.get(resourceKey) as Promise<T> | undefined;
  if (existing) {
    return existing;
  }

  const pending = (async () => {
    try {
      const value = await fetcher();
      responseCache.set(resourceKey, { value, fetchedAtMs: Date.now() });
      return value;
    } finally {
      inFlightRequests.delete(resourceKey);
    }
  })();

  inFlightRequests.set(resourceKey, pending);
  return pending;
}

export interface WindowRefreshController {
  config: WindowRefreshConfig;
  status: RefreshFreshnessStatus;
  lastUpdatedMs: number | null;
  isRefreshing: boolean;
  lastError: string | null;
  nowMs: number;
  isHidden: boolean;
  refreshNow: () => Promise<void>;
  setAutoRefresh: (enabled: boolean) => void;
  setIntervalOption: (interval: RefreshIntervalOption) => void;
  setUseGlobalDefault: (useGlobal: boolean) => void;
  applyToGlobalDefault: () => void;
}

export function useWindowRefreshController(params: {
  windowKey: string;
  dataType: RefreshDataType;
  externalTimestampMs?: number | null;
  wsConnected?: boolean;
  onRefresh?: () => Promise<void> | void;
}): WindowRefreshController {
  const { windowKey, dataType, externalTimestampMs = null, wsConnected = true, onRefresh } = params;
  const [settings, setSettings] = useState<GlobalRefreshSettings>(() => loadRefreshSettings());
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(externalTimestampMs);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [isHidden, setIsHidden] = useState(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );

  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    if (externalTimestampMs !== null && (lastUpdatedMs === null || externalTimestampMs > lastUpdatedMs)) {
      setLastUpdatedMs(externalTimestampMs);
      setLastError(null);
    }
  }, [externalTimestampMs, lastUpdatedMs]);

  useEffect(() => {
    const onSettingsChanged = (evt: Event) => {
      const detail = (evt as CustomEvent<GlobalRefreshSettings>).detail;
      if (detail) setSettings(detail);
      else setSettings(loadRefreshSettings());
    };
    const onStorage = (evt: StorageEvent) => {
      if (!evt.key || evt.key === 'fshud-universal-refresh-v1') {
        setSettings(loadRefreshSettings());
      }
    };
    window.addEventListener('fshud:refresh-settings-changed', onSettingsChanged);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('fshud:refresh-settings-changed', onSettingsChanged);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);

  const config = resolveWindowRefreshConfig(settings, windowKey, dataType);

  const refreshNow = useCallback(async () => {
    if (!onRefreshRef.current) return;
    setIsRefreshing(true);
    try {
      await onRefreshRef.current();
      setLastUpdatedMs(Date.now());
      setLastError(null);
    } catch (err) {
      // Never erase existing valid data on failed refresh
      setLastError(err instanceof Error ? err.message : 'Refresh failed');
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      const hidden = document.visibilityState === 'hidden';
      setIsHidden(hidden);
      if (!hidden && config.autoRefresh && config.interval !== 'manual' && onRefreshRef.current) {
        const intervalMs = getIntervalMs(config) ?? 15000;
        if (lastUpdatedMs === null || Date.now() - lastUpdatedMs >= intervalMs) {
          void refreshNow();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [config.autoRefresh, config.interval, lastUpdatedMs, refreshNow]);

  useEffect(() => {
    const intervalMs = getIntervalMs(config);
    if (!intervalMs || !onRefreshRef.current) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void refreshNow();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [config.autoRefresh, config.interval, refreshNow]);

  const status = computeFreshnessStatus({
    lastUpdatedMs,
    nowMs,
    dataType,
    autoRefresh: config.autoRefresh,
    interval: config.interval,
    wsConnected,
    lastError,
  });

  const setAutoRefresh = useCallback(
    (enabled: boolean) => {
      const next = updateWindowRefreshConfig(settings, windowKey, dataType, {
        useGlobalDefault: false,
        autoRefresh: enabled,
      });
      setSettings(next);
      saveRefreshSettings(next);
    },
    [settings, windowKey, dataType]
  );

  const setIntervalOption = useCallback(
    (interval: RefreshIntervalOption) => {
      const next = updateWindowRefreshConfig(settings, windowKey, dataType, {
        useGlobalDefault: false,
        interval,
        autoRefresh: interval !== 'manual',
      });
      setSettings(next);
      saveRefreshSettings(next);
    },
    [settings, windowKey, dataType]
  );

  const setUseGlobalDefault = useCallback(
    (useGlobal: boolean) => {
      const next = updateWindowRefreshConfig(settings, windowKey, dataType, {
        useGlobalDefault: useGlobal,
      });
      setSettings(next);
      saveRefreshSettings(next);
    },
    [settings, windowKey, dataType]
  );

  const applyToGlobalDefault = useCallback(() => {
    let next = updateGlobalRefreshDefault(settings, dataType, {
      autoRefresh: config.autoRefresh,
      interval: config.interval,
    });
    next = updateWindowRefreshConfig(next, windowKey, dataType, {
      useGlobalDefault: true,
    });
    setSettings(next);
    saveRefreshSettings(next);
  }, [settings, dataType, config.autoRefresh, config.interval, windowKey]);

  return {
    config,
    status,
    lastUpdatedMs,
    isRefreshing,
    lastError,
    nowMs,
    isHidden,
    refreshNow,
    setAutoRefresh,
    setIntervalOption,
    setUseGlobalDefault,
    applyToGlobalDefault,
  };
}

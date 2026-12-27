import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MAX_REFRESH_MS,
  MIN_REFRESH_MS,
  type DeclarativePanelDefinition,
} from '../../../shared/declarativePanel';
import { isValidPluginPanelId, type PluginPanelId } from '../../../shared/panelRegistry';
import { apiFetch } from '../utils/apiClient';
import {
  DeclarativePanelRenderer,
  type DeclarativeDataContext,
} from './DeclarativePanelRenderer';
import { parsePluginPanelId } from './declarativeBindings';

export { parsePluginPanelId };

export interface RuntimePanelDescriptor {
  id: PluginPanelId;
  pluginId: string;
  panelSlug: string;
  tier?: 'declarative' | 'sandboxed-ui';
  title: string;
  dockLabel: string;
  category?: string;
  defaults: {
    title: string;
    width: number;
    height: number;
    minW: number;
    minH: number;
    transparent?: boolean;
  };
  definition?: DeclarativePanelDefinition;
  settingsSchema?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  grantedPermissions: string[];
}

export function useDeclarativeRuntimePanels(apiBase: string) {
  const [panels, setPanels] = useState<RuntimePanelDescriptor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const base = useMemo(
    () => (apiBase || window.location.origin).replace(/\/$/, ''),
    [apiBase]
  );

  const refreshPanels = useCallback(async () => {
    try {
      const res = await apiFetch(`${base}/api/plugins/runtime/panels`);
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setError('Authentication required to load plugin panels.');
        } else {
          setError(`Failed to load plugin panels (${res.status}).`);
        }
        return;
      }
      const payload = (await res.json()) as { panels?: RuntimePanelDescriptor[] };
      setPanels(Array.isArray(payload.panels) ? payload.panels : []);
      setError(null);
    } catch {
      setError('Unable to reach server for plugin panels.');
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    void refreshPanels();
    const onRefreshEvent = () => {
      void refreshPanels();
    };
    window.addEventListener('fs-plugins-changed', onRefreshEvent);
    const timer = window.setInterval(() => {
      void refreshPanels();
    }, 10000);
    return () => {
      window.removeEventListener('fs-plugins-changed', onRefreshEvent);
      window.clearInterval(timer);
    };
  }, [refreshPanels]);

  return { panels, loading, error, refreshPanels };
}

interface DeclarativePluginHostProps {
  panelId: string;
  apiBase: string;
  standaloneWindow?: boolean;
  initialPanel?: RuntimePanelDescriptor | null;
  onClose?: () => void;
}

export const DeclarativePluginHost: React.FC<DeclarativePluginHostProps> = ({
  panelId,
  apiBase,
  standaloneWindow = false,
  initialPanel = null,
  onClose,
}) => {
  const parsed = useMemo(() => parsePluginPanelId(panelId), [panelId]);
  const base = useMemo(
    () => (apiBase || window.location.origin).replace(/\/$/, ''),
    [apiBase]
  );

  const [panelMeta, setPanelMeta] = useState<RuntimePanelDescriptor | null>(initialPanel);
  const [dataContext, setDataContext] = useState<DeclarativeDataContext>({});
  const [loading, setLoading] = useState<boolean>(!initialPanel);
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState<boolean>(false);

  useEffect(() => {
    if (initialPanel) {
      setPanelMeta(initialPanel);
      setLoading(false);
    }
  }, [initialPanel]);

  const fetchMetadata = useCallback(async () => {
    if (!parsed) {
      setError('Invalid plugin panel ID.');
      setLoading(false);
      return null;
    }
    try {
      const res = await apiFetch(`${base}/api/plugins/runtime/panels`);
      if (!res.ok) {
        setError(`Failed to load plugin metadata (${res.status}).`);
        return null;
      }
      const payload = (await res.json()) as { panels?: RuntimePanelDescriptor[] };
      const match = (payload.panels || []).find((p) => p.id === panelId) ?? null;
      setPanelMeta(match);
      if (!match) {
        setError(null);
      }
      return match;
    } catch {
      setError('Unable to reach plugin runtime.');
      return null;
    } finally {
      setLoading(false);
    }
  }, [base, panelId, parsed]);

  const fetchPanelData = useCallback(async () => {
    if (!parsed) return;
    try {
      const url = `${base}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`;
      const res = await apiFetch(url);
      if (res.status === 403) {
        setPermissionDenied(true);
        setError(null);
        return;
      }
      if (res.status === 404) {
        setPanelMeta(null);
        setPermissionDenied(false);
        setError(null);
        return;
      }
      if (!res.ok) {
        setError(`Plugin data error (${res.status}).`);
        return;
      }
      const payload = (await res.json()) as {
        telemetry?: {
          watching?: Record<string, unknown> | null;
          nearby?: unknown[] | null;
          route?: Record<string, unknown> | null;
          segments?: Record<string, unknown> | null;
        };
        settings?: Record<string, unknown> | null;
      };
      setPermissionDenied(false);
      setError(null);
      setDataContext({
        watching: payload.telemetry?.watching ?? null,
        nearby: payload.telemetry?.nearby ?? null,
        route: payload.telemetry?.route ?? null,
        segments: payload.telemetry?.segments ?? null,
        settings: payload.settings ?? panelMeta?.settings ?? null,
      });
    } catch {
      setError('Unable to fetch plugin data.');
    }
  }, [base, parsed, panelMeta?.settings]);

  useEffect(() => {
    if (!initialPanel) {
      void fetchMetadata();
    }
  }, [initialPanel, fetchMetadata]);

  useEffect(() => {
    if (!parsed || !panelMeta) return;
    void fetchPanelData();
    const rawRefresh = panelMeta.definition?.refreshMs ?? 1000;
    const intervalMs = Math.max(MIN_REFRESH_MS, Math.min(MAX_REFRESH_MS, rawRefresh));
    const timer = window.setInterval(() => {
      void fetchPanelData();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [parsed, panelMeta, fetchPanelData]);

  const handleRefresh = useCallback(async () => {
    await fetchMetadata();
    await fetchPanelData();
  }, [fetchMetadata, fetchPanelData]);

  return (
    <DeclarativePanelRenderer
      panelId={panelId}
      title={panelMeta?.title || parsed?.panelSlug || 'Plugin Panel'}
      definition={panelMeta?.definition ?? null}
      dataContext={dataContext}
      loading={loading}
      error={error}
      permissionDenied={permissionDenied}
      standaloneWindow={standaloneWindow}
      onRefresh={handleRefresh}
      onClose={onClose}
    />
  );
};

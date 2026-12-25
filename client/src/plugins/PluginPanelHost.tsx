import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../utils/apiClient';
import {
  DeclarativePluginHost,
  type RuntimePanelDescriptor,
} from './DeclarativePluginHost';
import { SandboxedPluginHost } from './SandboxedPluginHost';

interface PluginPanelHostProps {
  panelId: string;
  apiBase: string;
  standaloneWindow?: boolean;
  initialPanel?: RuntimePanelDescriptor | null;
  onClose?: () => void;
}

export const PluginPanelHost: React.FC<PluginPanelHostProps> = ({
  panelId,
  apiBase,
  standaloneWindow = false,
  initialPanel = null,
  onClose,
}) => {
  const [resolvedPanel, setResolvedPanel] = useState<RuntimePanelDescriptor | null>(initialPanel);
  const [loading, setLoading] = useState(!initialPanel);

  const base = useMemo(
    () => (apiBase || window.location.origin).replace(/\/$/, ''),
    [apiBase]
  );

  useEffect(() => {
    if (initialPanel) {
      setResolvedPanel(initialPanel);
      setLoading(false);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const res = await apiFetch(`${base}/api/plugins/runtime/panels`);
        if (!res.ok) return;
        const payload = (await res.json()) as { panels?: RuntimePanelDescriptor[] };
        const match = (payload.panels || []).find((p) => p.id === panelId) ?? null;
        if (active) setResolvedPanel(match);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [base, initialPanel, panelId]);

  if (resolvedPanel?.tier === 'sandboxed-ui') {
    return (
      <SandboxedPluginHost
        panelId={panelId}
        apiBase={apiBase}
        standaloneWindow={standaloneWindow}
        initialPanel={resolvedPanel}
        onClose={onClose}
      />
    );
  }

  if (loading && !resolvedPanel) {
    return (
      <div className="rounded-2xl border border-pink-500/30 bg-[#120616]/80 p-3 text-xs text-zinc-400">
        Loading plugin panel...
      </div>
    );
  }

  return (
    <DeclarativePluginHost
      panelId={panelId}
      apiBase={apiBase}
      standaloneWindow={standaloneWindow}
      initialPanel={resolvedPanel}
      onClose={onClose}
    />
  );
};

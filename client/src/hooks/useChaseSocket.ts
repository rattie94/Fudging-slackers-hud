import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChaseConfig, ChaseTelemetry } from '../types';

const SERVER_URL_STORAGE_KEY = 'fshud-server-url-v1';

function normalizeServerBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

function readInitialServerBase(): string {
  if (import.meta.env.VITE_API_BASE) return normalizeServerBase(import.meta.env.VITE_API_BASE);
  try {
    const q = new URLSearchParams(window.location.search).get('server');
    if (q) {
      const normalized = normalizeServerBase(q);
      localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
      return normalized;
    }
    const saved = localStorage.getItem(SERVER_URL_STORAGE_KEY);
    if (saved) return normalizeServerBase(saved);
  } catch {
    // ignore
  }
  return '';
}

function buildWsUrl(apiBase: string): string {
  if (import.meta.env.VITE_WS_URL) return import.meta.env.VITE_WS_URL;
  if (apiBase) {
    const wsBase = apiBase.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
    return `${wsBase}/api/ws/events`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/ws/events`;
}

export function useChaseSocket() {
  const [serverBase, setServerBase] = useState<string>(() => readInitialServerBase());
  const [telemetry, setTelemetry] = useState<ChaseTelemetry | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<number | null>(null);

  const setCustomServerUrl = useCallback((rawUrl: string) => {
    const normalized = normalizeServerBase(rawUrl);
    try {
      if (normalized) {
        localStorage.setItem(SERVER_URL_STORAGE_KEY, normalized);
      } else {
        localStorage.removeItem(SERVER_URL_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
    setTelemetry(null);
    setError(null);
    setServerBase(normalized);
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch(`${serverBase}/api/chase`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ChaseTelemetry;
      setTelemetry(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'API unreachable');
    }
  }, [serverBase]);

  useEffect(() => {
    let active = true;
    void fetchSnapshot();

    const connect = () => {
      if (!active) return;
      const ws = new WebSocket(buildWsUrl(serverBase));
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        setWsConnected(true);
        setError(null);
        ws.send(
          JSON.stringify({
            type: 'request',
            uid: 'sub-chase',
            data: { method: 'subscribe', arg: { event: 'chase' } },
          })
        );
      };

      ws.onmessage = (evt) => {
        if (!active) return;
        try {
          const msg = JSON.parse(evt.data as string) as {
            type?: string;
            event?: string;
            data?: ChaseTelemetry;
          };
          if (msg.type === 'event' && msg.event === 'chase' && msg.data) {
            setTelemetry(msg.data);
          }
        } catch {
          // ignore invalid frame
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        reconnectRef.current = window.setTimeout(connect, 2000);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectRef.current) window.clearTimeout(reconnectRef.current);
      wsRef.current?.close();
    };
  }, [fetchSnapshot, serverBase]);

  const updateConfig = useCallback(
    async (patch: Partial<ChaseConfig>) => {
      const res = await fetch(`${serverBase}/api/chase/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = (await res.json()) as ChaseTelemetry;
        setTelemetry(data);
      }
    },
    [serverBase]
  );

  const sendAction = useCallback(
    async (action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset', deltaSec?: number) => {
      const res = await fetch(`${serverBase}/api/chase/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, deltaSec }),
      });
      if (res.ok) {
        const data = (await res.json()) as ChaseTelemetry;
        setTelemetry(data);
      }
    },
    [serverBase]
  );

  const updateMatchup = useCallback(
    async (patch: {
      targetRiderId?: number | null;
      chaserRiderId?: number | null;
      mode?: 'Matchup' | 'Pen vs Pen';
      swap?: boolean;
      deficitDeltaSec?: number;
      deficitSec?: number;
    }) => {
      const res = await fetch(`${serverBase}/api/chase/matchup`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = (await res.json()) as ChaseTelemetry;
        setTelemetry(data);
      }
    },
    [serverBase]
  );

  const addRosterRider = useCallback(
    async (zwiftId: number | string, pen = 'C', name?: string) => {
      const res = await fetch(`${serverBase}/api/roster/add`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zwiftId, pen, name }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        telemetry?: ChaseTelemetry;
      };
      if (!res.ok) {
        return { ok: false, error: json.error || 'Failed to add rider' };
      }
      if (json.telemetry) setTelemetry(json.telemetry);
      return { ok: true };
    },
    [serverBase]
  );

  const updateRosterPen = useCallback(
    async (id: number, pen: string) => {
      const res = await fetch(`${serverBase}/api/roster/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pen }),
      });
      if (res.ok) {
        const json = (await res.json()) as { telemetry?: ChaseTelemetry };
        if (json.telemetry) setTelemetry(json.telemetry);
      }
    },
    [serverBase]
  );

  const removeRosterRider = useCallback(
    async (id: number) => {
      const res = await fetch(`${serverBase}/api/roster/${id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const json = (await res.json()) as { telemetry?: ChaseTelemetry };
        if (json.telemetry) setTelemetry(json.telemetry);
      }
    },
    [serverBase]
  );

  const setWatchTarget = useCallback(
    async (target: 'auto' | 'self' | number) => {
      const res = await fetch(`${serverBase}/api/zwift/watch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      });
      if (res.ok) {
        const json = (await res.json()) as { telemetry?: ChaseTelemetry };
        if (json.telemetry) setTelemetry(json.telemetry);
      }
    },
    [serverBase]
  );

  const forceRefresh = useCallback(async () => {
    try {
      const res = await fetch(`${serverBase}/api/zwift/refresh`, { method: 'POST' });
      if (res.ok) {
        const json = (await res.json()) as { telemetry?: ChaseTelemetry };
        if (json.telemetry) {
          setTelemetry(json.telemetry);
          setError(null);
          return;
        }
      }
    } catch {
      // fall back to snapshot
    }
    await fetchSnapshot();
  }, [fetchSnapshot, serverBase]);

  return {
    telemetry,
    wsConnected,
    error,
    apiBase: serverBase || window.location.origin,
    setCustomServerUrl,
    updateConfig,
    sendAction,
    updateMatchup,
    addRosterRider,
    updateRosterPen,
    removeRosterRider,
    setWatchTarget,
    refresh: fetchSnapshot,
    forceRefresh,
  };
}

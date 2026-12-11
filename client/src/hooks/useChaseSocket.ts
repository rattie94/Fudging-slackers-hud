import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChaseConfig, ChaseTelemetry } from '../types';

const API_BASE = import.meta.env.VITE_API_BASE || '';

function getWsUrl(): string {
  if (import.meta.env.VITE_WS_URL) return import.meta.env.VITE_WS_URL;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/ws/events`;
}

export function useChaseSocket() {
  const [telemetry, setTelemetry] = useState<ChaseTelemetry | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<number | null>(null);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/chase`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ChaseTelemetry;
      setTelemetry(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'API unreachable');
    }
  }, []);

  useEffect(() => {
    let active = true;
    void fetchSnapshot();

    const connect = () => {
      if (!active) return;
      const ws = new WebSocket(getWsUrl());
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
  }, [fetchSnapshot]);

  const updateConfig = useCallback(async (patch: Partial<ChaseConfig>) => {
    const res = await fetch(`${API_BASE}/api/chase/config`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      const data = (await res.json()) as ChaseTelemetry;
      setTelemetry(data);
    }
  }, []);

  const sendAction = useCallback(
    async (action: 'nudge' | 'pause' | 'resume' | 'togglePause' | 'reset', deltaSec?: number) => {
      const res = await fetch(`${API_BASE}/api/chase/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, deltaSec }),
      });
      if (res.ok) {
        const data = (await res.json()) as ChaseTelemetry;
        setTelemetry(data);
      }
    },
    []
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
      const res = await fetch(`${API_BASE}/api/chase/matchup`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = (await res.json()) as ChaseTelemetry;
        setTelemetry(data);
      }
    },
    []
  );

  const addRosterRider = useCallback(
    async (zwiftId: number | string, pen = 'C', name?: string) => {
      const res = await fetch(`${API_BASE}/api/roster/add`, {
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
    []
  );

  const updateRosterPen = useCallback(async (id: number, pen: string) => {
    const res = await fetch(`${API_BASE}/api/roster/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pen }),
    });
    if (res.ok) {
      const json = (await res.json()) as { telemetry?: ChaseTelemetry };
      if (json.telemetry) setTelemetry(json.telemetry);
    }
  }, []);

  const removeRosterRider = useCallback(async (id: number) => {
    const res = await fetch(`${API_BASE}/api/roster/${id}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const json = (await res.json()) as { telemetry?: ChaseTelemetry };
      if (json.telemetry) setTelemetry(json.telemetry);
    }
  }, []);

  const setWatchTarget = useCallback(async (target: 'auto' | 'self' | number) => {
    const res = await fetch(`${API_BASE}/api/zwift/watch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target }),
    });
    if (res.ok) {
      const json = (await res.json()) as { telemetry?: ChaseTelemetry };
      if (json.telemetry) setTelemetry(json.telemetry);
    }
  }, []);

  return {
    telemetry,
    wsConnected,
    error,
    apiBase: API_BASE || window.location.origin,
    updateConfig,
    sendAction,
    updateMatchup,
    addRosterRider,
    updateRosterPen,
    removeRosterRider,
    setWatchTarget,
    refresh: fetchSnapshot,
  };
}

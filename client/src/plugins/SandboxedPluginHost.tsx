import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Lock, Palette, Pin, PinOff, Puzzle, RefreshCw, X } from 'lucide-react';
import {
  SANDBOX_REQUEST_TIMEOUT_MS,
  SANDBOX_STARTUP_TIMEOUT_MS,
} from '../../../shared/sandboxedPanel';
import { PanelAppearanceBar } from '../components/PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from '../components/WindowContextMenu';
import { apiFetch } from '../utils/apiClient';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  usePanelTheme,
} from '../utils/panelTheme';
import type { RuntimePanelDescriptor } from './DeclarativePluginHost';
import { SandboxBridgeGuard } from './sandboxBridge';

interface SandboxedPluginHostProps {
  panelId: string;
  apiBase: string;
  standaloneWindow?: boolean;
  initialPanel?: RuntimePanelDescriptor | null;
  onClose?: () => void;
}

export const SandboxedPluginHost: React.FC<SandboxedPluginHostProps> = ({
  panelId,
  apiBase,
  standaloneWindow = false,
  initialPanel = null,
  onClose,
}) => {
  const base = useMemo(
    () => (apiBase || window.location.origin).replace(/\/$/, ''),
    [apiBase]
  );

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const bridgeGuardRef = useRef<SandboxBridgeGuard | null>(null);
  const iframeDragRef = useRef<{
    requestId: number;
    pointerDown: boolean;
    dragging: boolean;
    startMouseX: number;
    startMouseY: number;
    startBounds: { x: number; y: number; width: number; height: number } | null;
  }>({
    requestId: 0,
    pointerDown: false,
    dragging: false,
    startMouseX: 0,
    startMouseY: 0,
    startBounds: null,
  });
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [htmlDoc, setHtmlDoc] = useState<string | null>(null);
  const [settings, setSettings] = useState<Record<string, unknown>>(initialPanel?.settings ?? {});
  const [grantedPermissions, setGrantedPermissions] = useState<string[]>(
    initialPanel?.grantedPermissions ?? []
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [pluginReady, setPluginReady] = useState(false);

  const isElectron = Boolean(window.electronOverlay?.isElectron);
  const isObs = isObsBroadcastMode();
  const { barOpen, onContextMenu, onWindowClick } = useRightClickBar(settingsOpen);

  const { theme, updateTheme, resetTheme } = usePanelTheme(panelId, {
    bgColor: '#120616',
    bgOpacity: 72,
    borderColor: '#ff1f8e',
    accentColor: '#f5b700',
    textColor: '#ffffff',
  });

  const postToSandbox = useCallback((payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    const sid = sessionIdRef.current;
    if (!win || !sid) return;
    // Opaque-origin sandboxed iframes (without allow-same-origin) require '*' targetOrigin;
    // inbound messages are strictly bound via event.source + event.origin === 'null' + server-issued sessionId.
    win.postMessage({ ...payload, sessionId: sid }, '*');
  }, []);

  const teardownBridge = useCallback(() => {
    const sid = sessionIdRef.current;
    postToSandbox({ type: 'fs-host:teardown' });
    if (sid && !isObs) {
      void apiFetch(
        `${base}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/teardown`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid }),
        }
      ).catch(() => {});
    }
    bridgeGuardRef.current?.destroy();
    bridgeGuardRef.current = null;
    sessionIdRef.current = null;
    iframeDragRef.current.requestId += 1;
    iframeDragRef.current.pointerDown = false;
    iframeDragRef.current.dragging = false;
    iframeDragRef.current.startBounds = null;
    setHtmlDoc(null);
    setPluginReady(false);
  }, [base, isObs, panelId, postToSandbox]);

  const loadEntry = useCallback(async () => {
    setLoading(true);
    setPluginReady(false);
    const prevSid = sessionIdRef.current;
    if (prevSid) {
      teardownBridge();
    }
    try {
      const res = await apiFetch(
        `${base}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/entry`
      );
      if (res.status === 403) {
        setPermissionDenied(true);
        teardownBridge();
        return;
      }
      if (res.status === 404) {
        setError(null);
        teardownBridge();
        return;
      }
      if (!res.ok) {
        setError(`Failed to load sandboxed plugin (${res.status}).`);
        teardownBridge();
        return;
      }
      const data = (await res.json()) as {
        sessionId?: string;
        html?: string;
        settings?: Record<string, unknown>;
        grantedPermissions?: string[];
      };
      const nextSid = typeof data.sessionId === 'string' ? data.sessionId : null;
      sessionIdRef.current = nextSid;
      bridgeGuardRef.current = nextSid ? new SandboxBridgeGuard(nextSid) : null;
      setPermissionDenied(false);
      setError(null);
      setSettings(data.settings ?? {});
      setGrantedPermissions(Array.isArray(data.grantedPermissions) ? data.grantedPermissions : []);
      setHtmlDoc(typeof data.html === 'string' ? data.html : null);
    } catch {
      setError('Unable to reach sandboxed plugin runtime.');
    } finally {
      setLoading(false);
    }
  }, [base, panelId, teardownBridge]);

  useEffect(() => {
    void loadEntry();
    return () => {
      bridgeGuardRef.current?.destroy();
      bridgeGuardRef.current = null;
    };
  }, [loadEntry]);

  // Startup timeout guard
  useEffect(() => {
    if (!htmlDoc || pluginReady) return;
    const timer = window.setTimeout(() => {
      if (!pluginReady) {
        setError('Sandboxed plugin timed out during startup.');
      }
    }, SANDBOX_STARTUP_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [htmlDoc, pluginReady]);

  // Push theme updates to active sandbox
  useEffect(() => {
    if (!pluginReady) return;
    postToSandbox({
      type: 'fs-host:theme',
      theme: {
        bgColor: theme.bgColor,
        borderColor: theme.borderColor,
        accentColor: theme.accentColor,
        textColor: theme.textColor,
      },
    });
  }, [pluginReady, theme.bgColor, theme.borderColor, theme.accentColor, theme.textColor, postToSandbox]);

  // Host <-> Sandbox postMessage bridge
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      const guard = bridgeGuardRef.current;
      const sid = sessionIdRef.current;
      if (!guard || !sid) return;

      // Safe UI-only drag forwarding from the sandboxed iframe's non-interactive background.
      // Strictly bound to event.source, opaque origin 'null', and server-issued sessionId;
      // does not grant the iframe any host/capability privileges or bypass SandboxBridgeGuard.
      const rawMsg = event.data as Record<string, unknown> | null;
      if (
        event.source === iframeRef.current?.contentWindow &&
        event.origin === 'null' &&
        rawMsg &&
        typeof rawMsg === 'object' &&
        rawMsg.sessionId === sid &&
        (rawMsg.type === 'fs-plugin:drag-start' ||
          rawMsg.type === 'fs-plugin:drag-move' ||
          rawMsg.type === 'fs-plugin:drag-end')
      ) {
        const drag = iframeDragRef.current;
        if (!standaloneWindow || !window.electronOverlay?.getSelfBounds || !window.electronOverlay?.setSelfBounds) {
          return;
        }
        if (rawMsg.type === 'fs-plugin:drag-end') {
          drag.requestId += 1;
          drag.pointerDown = false;
          drag.dragging = false;
          drag.startBounds = null;
          return;
        }
        const sx = rawMsg.screenX;
        const sy = rawMsg.screenY;
        if (typeof sx !== 'number' || !Number.isFinite(sx) || typeof sy !== 'number' || !Number.isFinite(sy)) {
          return;
        }
        if (rawMsg.type === 'fs-plugin:drag-start') {
          drag.pointerDown = true;
          drag.dragging = false;
          drag.startMouseX = sx;
          drag.startMouseY = sy;
          drag.startBounds = null;
          const reqId = ++drag.requestId;
          const locked = await window.electronOverlay.getLockPositions?.();
          if (locked) {
            if (reqId === drag.requestId) drag.pointerDown = false;
            return;
          }
          const bounds = await window.electronOverlay.getSelfBounds();
          if (!drag.pointerDown || reqId !== drag.requestId || !bounds) return;
          drag.startBounds = bounds;
          drag.dragging = true;
          return;
        }
        if (rawMsg.type === 'fs-plugin:drag-move' && drag.dragging && drag.startBounds) {
          const totalDx = sx - drag.startMouseX;
          const totalDy = sy - drag.startMouseY;
          if (Math.abs(totalDx) + Math.abs(totalDy) < 4) return;
          void window.electronOverlay.setSelfBounds(
            {
              x: Math.round(drag.startBounds.x + totalDx),
              y: Math.round(drag.startBounds.y + totalDy),
              width: drag.startBounds.width,
              height: drag.startBounds.height,
            },
            { snap: !rawMsg.altKey && !rawMsg.shiftKey }
          );
          return;
        }
        return;
      }

      const check = guard.validateEvent(
        event.source,
        iframeRef.current?.contentWindow ?? null,
        event.origin,
        event.data
      );
      if (!check.ok || !check.message) {
        const raw = event.data as Record<string, unknown> | null;
        if (
          event.source === iframeRef.current?.contentWindow &&
          event.origin === 'null' &&
          raw &&
          typeof raw === 'object' &&
          raw.type === 'fs-plugin:request' &&
          raw.sessionId === sid &&
          typeof raw.requestId === 'string' &&
          raw.requestId.length > 0 &&
          raw.requestId.length <= 128
        ) {
          postToSandbox({
            type: 'fs-host:response',
            requestId: raw.requestId,
            ok: false,
            error: check.error || 'Rejected bridge request',
          });
        }
        return;
      }

      const msg = check.message;
      if (msg.type === 'fs-plugin:ready') {
        setPluginReady(true);
        setError(null);
        postToSandbox({
          type: 'fs-host:init',
          panelId,
          settings,
          grantedPermissions,
          theme: {
            bgColor: theme.bgColor,
            borderColor: theme.borderColor,
            accentColor: theme.accentColor,
            textColor: theme.textColor,
          },
        });
        return;
      }

      if (msg.type === 'fs-plugin:ping') {
        postToSandbox({ type: 'fs-host:pong', ts: Date.now() });
        return;
      }

      if (msg.type === 'fs-plugin:request' && msg.requestId && msg.capability) {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), SANDBOX_REQUEST_TIMEOUT_MS);
        try {
          const res = await apiFetch(
            `${base}/api/plugins/runtime/sandbox/${encodeURIComponent(panelId)}/bridge`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sessionId: sid,
                capability: msg.capability,
                payload: msg.payload ?? {},
              }),
              signal: controller.signal,
            }
          );
          if (res.status === 404) {
            teardownBridge();
            return;
          }
          const json = (await res.json()) as { ok?: boolean; result?: unknown; error?: string };
          if (!res.ok) {
            postToSandbox({
              type: 'fs-host:response',
              requestId: msg.requestId,
              ok: false,
              error: json.error || `Request failed (${res.status})`,
            });
            return;
          }
          postToSandbox({
            type: 'fs-host:response',
            requestId: msg.requestId,
            ok: true,
            result: json.result,
          });
        } catch (err) {
          postToSandbox({
            type: 'fs-host:response',
            requestId: msg.requestId,
            ok: false,
            error: err instanceof Error ? err.message : 'Bridge request failed',
          });
        } finally {
          window.clearTimeout(timeoutId);
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [
    base,
    grantedPermissions,
    panelId,
    postToSandbox,
    settings,
    standaloneWindow,
    teardownBridge,
    theme.accentColor,
    theme.bgColor,
    theme.borderColor,
    theme.textColor,
  ]);

  // Periodic telemetry push & active-status check (tears down on 404/403)
  useEffect(() => {
    if (!htmlDoc) return;
    const poll = async () => {
      try {
        const res = await apiFetch(
          `${base}/api/plugins/runtime/panels/${encodeURIComponent(panelId)}/data`
        );
        if (res.status === 404) {
          teardownBridge();
          return;
        }
        if (res.status === 403) {
          setPermissionDenied(true);
          teardownBridge();
          return;
        }
        if (!res.ok) return;
        const payload = (await res.json()) as {
          telemetry?: unknown;
          settings?: Record<string, unknown>;
          grantedPermissions?: string[];
        };
        if (payload.settings) setSettings(payload.settings);
        if (Array.isArray(payload.grantedPermissions)) {
          setGrantedPermissions(payload.grantedPermissions);
        }
        if (pluginReady) {
          postToSandbox({
            type: 'fs-host:telemetry',
            telemetry: payload.telemetry ?? {},
            settings: payload.settings ?? settings,
          });
        }
      } catch {
        // Transient poll error; keep panel mounted unless explicitly disabled/revoked
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [base, htmlDoc, panelId, pluginReady, postToSandbox, settings, teardownBridge]);

  const handleToggleTop = async () => {
    if (!window.electronOverlay?.setAlwaysOnTop) return;
    const next = await window.electronOverlay.setAlwaysOnTop(!alwaysOnTop);
    setAlwaysOnTop(next);
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadEntry();
    } finally {
      setRefreshing(false);
    }
  };

  const title = initialPanel?.title || 'Sandboxed Plugin';

  return (
    <div
      onContextMenu={onContextMenu}
      onClick={onWindowClick}
      className={`relative flex flex-col rounded-2xl border backdrop-blur-md text-white select-none overflow-hidden ${
        standaloneWindow ? 'h-screen w-full' : 'w-full min-h-[220px]'
      }`}
      style={{
        backgroundColor: hexToRgba(theme.bgColor, theme.bgOpacity / 100),
        borderColor: hexToRgba(theme.borderColor, 0.55),
        color: theme.textColor,
        boxShadow: `0 10px 30px rgba(0,0,0,0.45), inset 0 1px 0 ${hexToRgba(theme.borderColor, 0.25)}`,
        textShadow: getReadableTextShadow(theme.bgOpacity),
      }}
    >
      <div
        className={`flex items-center justify-between gap-2 border-b px-3 py-2 ${
          standaloneWindow ? 'drag-region' : ''
        }`}
        style={{
          borderColor: hexToRgba(theme.borderColor, 0.3),
          background: `linear-gradient(90deg, ${hexToRgba(theme.borderColor, 0.22)}, rgba(0,0,0,0.25))`,
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Puzzle className="h-3.5 w-3.5 shrink-0" style={{ color: theme.accentColor }} />
          <span className="truncate text-xs font-black uppercase tracking-wider">{title}</span>
          <span className="rounded bg-pink-500/20 border border-pink-400/40 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-pink-200">
            Sandboxed
          </span>
        </div>

        {!isObs && (
          <div className="no-drag flex items-center gap-1">
            {isElectron && standaloneWindow && (
              <button
                type="button"
                onClick={handleToggleTop}
                className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white transition"
                title={alwaysOnTop ? 'Unpin' : 'Pin on top'}
              >
                {alwaysOnTop ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
              </button>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white transition"
              title="Reload sandboxed plugin"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen((v) => !v)}
              className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white transition"
              title="Appearance"
            >
              <Palette className="h-3.5 w-3.5" />
            </button>
            {onClose && (
              <button
                type="button"
                onClick={() => {
                  teardownBridge();
                  onClose();
                }}
                className="rounded p-1 text-zinc-300 hover:bg-rose-500/30 hover:text-white transition"
                title="Close"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {barOpen && !isObs && (
        <HudWindowToolbar
          visible={barOpen}
          title={title}
          settingsOpen={settingsOpen}
          onToggleSettings={() => setSettingsOpen((v) => !v)}
          onRefresh={handleRefresh}
          refreshing={refreshing}
          standaloneWindow={standaloneWindow}
          onClose={() => {
            teardownBridge();
            onClose?.();
          }}
          borderColor={theme.borderColor}
          accentColor={theme.accentColor}
        />
      )}

      {settingsOpen && !isObs && (
        <PanelAppearanceBar
          theme={theme}
          onChange={updateTheme}
          onReset={resetTheme}
          alwaysOnTop={alwaysOnTop}
          onTogglePin={standaloneWindow ? handleToggleTop : undefined}
        />
      )}

      <div className="flex-1 relative min-h-0">
        {permissionDenied ? (
          <div className="m-3 flex items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 p-3 text-xs text-amber-200">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Permission denied or revoked for this sandboxed plugin.</span>
          </div>
        ) : error ? (
          <div className="m-3 flex items-center gap-2 rounded-lg border border-rose-400/40 bg-rose-500/15 p-3 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : loading && !htmlDoc ? (
          <div className="p-3 text-xs text-zinc-400">Loading sandboxed plugin...</div>
        ) : !htmlDoc ? (
          <div className="p-3 text-xs text-zinc-400">Sandboxed plugin panel is unavailable or disabled.</div>
        ) : (
          <iframe
            ref={iframeRef}
            title={title}
            sandbox="allow-scripts"
            srcDoc={htmlDoc}
            onLoad={() => {
              postToSandbox({
                type: 'fs-host:hello',
                panelId,
                settings,
                grantedPermissions,
                theme: {
                  bgColor: theme.bgColor,
                  borderColor: theme.borderColor,
                  accentColor: theme.accentColor,
                  textColor: theme.textColor,
                },
              });
            }}
            className="h-full w-full border-0 bg-transparent"
          />
        )}
      </div>

      {standaloneWindow && !isObs && (
        <CornerResizeGrip standaloneWindow={standaloneWindow} minWidth={160} minHeight={120} />
      )}
    </div>
  );
};

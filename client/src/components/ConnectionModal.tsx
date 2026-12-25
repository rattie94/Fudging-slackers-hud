import React, { useEffect, useState } from 'react';
import { apiFetch, getSavedPairToken, setSavedPairToken } from '../utils/apiClient';
import {
  X,
  Wifi,
  Bluetooth,
  Server,
  CheckCircle2,
  AlertCircle,
  Calendar,
  FileText,
  Radio,
} from 'lucide-react';
import type { ChaseConfig, ChaseTelemetry, ZwiftEventInfo } from '../types';

interface BleStatus {
  supported: boolean;
  connected: boolean;
  deviceName: string | null;
  powerW: number | null;
  speedKmh: number | null;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
}

interface ZwiftLogStatus {
  watching: boolean;
  logPath: string;
  exists: boolean;
  detectedSubgroup: string | null;
  detectedWorld: string | null;
  detectedRiderId: number | null;
}

interface ZwiftRelayStatus {
  enabled: boolean;
  state: 'idle' | 'connecting' | 'connected' | 'streaming' | 'error';
  relayId: number | null;
  tcpHost: string | null;
  udpHost: string | null;
  watchingRiderId: number | null;
  worldId: number;
  packetsTx: number;
  packetsRx: number;
  tcpRx?: number;
  udpRx?: number;
  udpPoolSize?: number;
  rawBytesRx?: number;
  decryptErrors: number;
  nearbyTracked: number;
  lastPacketTs: number | null;
  lastError: string | null;
  rxFields?: string | null;
  simultLogin?: boolean;
}

interface ConnectionModalProps {
  open: boolean;
  onClose: () => void;
  telemetry: ChaseTelemetry;
  wsConnected: boolean;
  apiBase: string;
  ble: BleStatus;
  onUpdateConfig: (patch: Partial<ChaseConfig>) => Promise<void>;
  onRefresh: () => Promise<void>;
}

export const ConnectionModal: React.FC<ConnectionModalProps> = ({
  open,
  onClose,
  telemetry,
  wsConnected,
  apiBase,
  ble,
  onUpdateConfig,
  onRefresh,
}) => {
  const [tab, setTab] = useState<'zwift' | 'sensors' | 'api'>('zwift');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [monitorUsername, setMonitorUsername] = useState('');
  const [monitorPassword, setMonitorPassword] = useState('');
  const [rememberLogin, setRememberLogin] = useState(true);
  const [hasSavedLogin, setHasSavedLogin] = useState(false);
  const [events, setEvents] = useState<ZwiftEventInfo[]>([]);
  const [eventFilter, setEventFilter] = useState('');
  const [logStatus, setLogStatus] = useState<ZwiftLogStatus | null>(null);
  const [customLogPath, setCustomLogPath] = useState('');
  const [pairTokenInput, setPairTokenInput] = useState(() => getSavedPairToken());
  const [pairTokenStatus, setPairTokenStatus] = useState<string | null>(null);
  const [relayStatus, setRelayStatus] = useState<ZwiftRelayStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [chaserPen, setChaserPen] = useState(telemetry.config.chaserPen);
  const [targetPen, setTargetPen] = useState(telemetry.config.targetPen);
  const [weightKg, setWeightKg] = useState(
    telemetry.config.riderWeightKg ? String(telemetry.config.riderWeightKg) : ''
  );

  useEffect(() => {
    if (!open) return;
    void apiFetch(`${apiBase}/api/zwift/log`)
      .then((r) => r.json())
      .then((d: ZwiftLogStatus) => {
        setLogStatus(d);
        setCustomLogPath(d.logPath || '');
      })
      .catch(() => {});

    void apiFetch(`${apiBase}/api/settings`)
      .then((r) => r.json())
      .then((s: {
        zwiftAuth?: {
          hasSavedLogin?: boolean;
          autoConnect?: boolean;
          username?: string;
          monitorUsername?: string;
        };
      }) => {
        if (s.zwiftAuth) {
          setHasSavedLogin(Boolean(s.zwiftAuth.hasSavedLogin));
          if (s.zwiftAuth.hasSavedLogin) {
            setRememberLogin(Boolean(s.zwiftAuth.autoConnect));
            if (s.zwiftAuth.username) setUsername((u) => u || s.zwiftAuth!.username!);
            if (s.zwiftAuth.monitorUsername) {
              setMonitorUsername((m) => m || s.zwiftAuth!.monitorUsername!);
            }
          }
        }
      })
      .catch(() => {});

    const fetchRelay = () => {
      void apiFetch(`${apiBase}/api/zwift/relay`)
        .then((r) => r.json())
        .then((d: { relay?: ZwiftRelayStatus }) => {
          if (d.relay) setRelayStatus(d.relay);
        })
        .catch(() => {});
    };

    fetchRelay();
    const timer = window.setInterval(fetchRelay, 2000);
    return () => window.clearInterval(timer);
  }, [open, apiBase]);

  if (!open) return null;

  const loadEvents = async (prefixMsg?: string) => {
    const evRes = await apiFetch(`${apiBase}/api/zwift/events`);
    const evJson = (await evRes.json()) as {
      success?: boolean;
      events?: ZwiftEventInfo[];
      error?: string;
    };
    if (!evRes.ok || !evJson.success) {
      throw new Error(evJson.error || 'Failed to load Zwift events');
    }
    const list = evJson.events ?? [];
    setEvents(list);
    setStatusMsg({
      ok: true,
      text: `${prefixMsg ? `${prefixMsg} ` : ''}Loaded ${list.length} upcoming Zwift events.`,
    });
  };

  const handleZwiftConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch(`${apiBase}/api/zwift/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          monitorUsername: monitorUsername || undefined,
          monitorPassword: monitorPassword || undefined,
          remember: rememberLogin,
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        error?: string;
        profile?: { firstName?: string; lastName?: string };
        zwiftAuth?: { hasSavedLogin?: boolean };
      };
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to connect to Zwift');
      }
      setHasSavedLogin(Boolean(data.zwiftAuth?.hasSavedLogin));
      const name = data.profile
        ? `${data.profile.firstName ?? ''} ${data.profile.lastName ?? ''}`.trim()
        : 'Zwift';
      await loadEvents(`Connected as ${name}!`);
      await onRefresh();
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Connection failed',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSelectEvent = async (eventId: number) => {
    setLoading(true);
    try {
      const res = await apiFetch(`${apiBase}/api/zwift/select-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, chaserPen, targetPen }),
      });
      const data = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to select event');
      setStatusMsg({ ok: true, text: 'Event pen delay & route distance synced to chase HUD.' });
      await onRefresh();
    } catch (err) {
      setStatusMsg({ ok: false, text: err instanceof Error ? err.message : 'Error' });
    } finally {
      setLoading(false);
    }
  };

  const handleSimulatorMode = async () => {
    setLoading(true);
    try {
      await apiFetch(`${apiBase}/api/source/simulator`, { method: 'POST' });
      setStatusMsg({ ok: true, text: 'Switched to built-in live race simulator.' });
      await onRefresh();
    } finally {
      setLoading(false);
    }
  };

  const handleSaveRaceProfile = async () => {
    await onUpdateConfig({
      chaserPen: chaserPen.trim().toUpperCase() || 'PEN C',
      targetPen: targetPen.trim().toUpperCase() || 'PEN D',
      riderWeightKg: weightKg ? Number(weightKg) : null,
    });
    setStatusMsg({ ok: true, text: 'Updated pen labels & rider weight.' });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-lg border border-zinc-800 bg-[#101014] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <Server className="h-4 w-4 text-red-500" />
            <span className="text-xs font-semibold tracking-[0.18em] uppercase text-zinc-200">
              Standalone Zwift API &amp; Sensors
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[10px] font-mono-tabular uppercase ${
                wsConnected
                  ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
                  : 'bg-red-500/10 text-red-400 border border-red-500/30'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current" />
              WS {wsConnected ? 'LIVE' : 'OFFLINE'}
            </span>
          </div>
          <button
            onClick={onClose}
            className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-zinc-800/80 bg-[#0b0b0e] px-5">
          {[
            { id: 'zwift', label: 'Zwift Account & Relay', icon: Wifi },
            { id: 'sensors', label: 'BLE Trainer & Log.txt', icon: Bluetooth },
            { id: 'api', label: 'Local API Spec', icon: Server },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id as 'zwift' | 'sensors' | 'api')}
              className={`flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium tracking-wider uppercase transition ${
                tab === id
                  ? 'border-red-500 text-zinc-100'
                  : 'border-transparent text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Pen & Rider Quick Setup */}
          <div className="grid grid-cols-3 gap-3 rounded border border-zinc-800/80 bg-[#0b0b0e] p-3">
            <div>
              <label className="block text-[10px] tracking-[0.15em] uppercase text-zinc-500 mb-1">
                Chaser Pen
              </label>
              <input
                value={chaserPen}
                onChange={(e) => setChaserPen(e.target.value)}
                className="w-full rounded border border-zinc-800 bg-[#141418] px-2.5 py-1.5 text-xs font-mono-tabular text-zinc-100 focus:border-red-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] tracking-[0.15em] uppercase text-zinc-500 mb-1">
                Target Pen
              </label>
              <input
                value={targetPen}
                onChange={(e) => setTargetPen(e.target.value)}
                className="w-full rounded border border-zinc-800 bg-[#141418] px-2.5 py-1.5 text-xs font-mono-tabular text-zinc-100 focus:border-red-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] tracking-[0.15em] uppercase text-zinc-500 mb-1">
                Rider Weight (kg)
              </label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  placeholder="e.g. 75"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  className="w-full rounded border border-zinc-800 bg-[#141418] px-2.5 py-1.5 text-xs font-mono-tabular text-zinc-100 focus:border-red-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSaveRaceProfile}
                  className="rounded border border-zinc-700 bg-zinc-800 px-2.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>

          {statusMsg && (
            <div
              className={`flex items-center gap-2 rounded border px-3 py-2 text-xs ${
                statusMsg.ok
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300'
              }`}
            >
              {statusMsg.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {tab === 'zwift' && (
            <div className="space-y-4">
              <p className="text-xs text-zinc-400 leading-relaxed">
                Connects directly to Zwift&apos;s OAuth &amp; Event API with zero third-party dependencies. Syncs your rider weight, active ride telemetry, event pen start delays, and route distance.
              </p>

              <form onSubmit={handleZwiftConnect} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] tracking-[0.15em] uppercase text-zinc-500 mb-1">
                      Zwift Email
                    </label>
                    <input
                      type="email"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="rider@example.com"
                      className="w-full rounded border border-zinc-800 bg-[#141418] px-3 py-2 text-xs text-zinc-100 focus:border-red-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] tracking-[0.15em] uppercase text-zinc-500 mb-1">
                      Zwift Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded border border-zinc-800 bg-[#141418] px-3 py-2 text-xs text-zinc-100 focus:border-red-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="rounded border border-pink-500/25 bg-[#120a16] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-pink-300">
                      <Radio className="h-3.5 w-3.5 text-pink-400" />
                      Monitor Account — Standalone Live Peloton Relay
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[10px] font-mono-tabular uppercase border ${
                        relayStatus?.state === 'streaming'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : relayStatus?.state === 'connected' || relayStatus?.state === 'connecting'
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                            : relayStatus?.state === 'error'
                              ? 'border-red-500/40 bg-red-500/15 text-red-300'
                              : 'border-zinc-700 bg-zinc-900/60 text-zinc-400'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full bg-current ${
                          relayStatus?.state === 'streaming' ? 'animate-pulse' : ''
                        }`}
                      />
                      {relayStatus?.state === 'streaming'
                        ? `RELAY LIVE · ${relayStatus.nearbyTracked} RIDERS`
                        : relayStatus?.state === 'connected'
                          ? 'HANDSHAKE OK'
                          : relayStatus?.state === 'connecting'
                            ? 'CONNECTING...'
                            : relayStatus?.state === 'error'
                              ? 'RELAY ERROR'
                              : 'STANDBY'}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Add a free secondary Zwift account (no subscription required) to connect directly to Zwift&apos;s encrypted TCP/UDP game servers and stream the full live peloton, signed time gaps, and real draft % around any rider you watch.
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] tracking-[0.15em] uppercase text-zinc-400 mb-1">
                        Monitor Zwift Email
                      </label>
                      <input
                        type="email"
                        value={monitorUsername}
                        onChange={(e) => setMonitorUsername(e.target.value)}
                        placeholder="free-monitor@example.com"
                        className="w-full rounded border border-zinc-800 bg-[#141418] px-3 py-2 text-xs text-zinc-100 focus:border-pink-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] tracking-[0.15em] uppercase text-zinc-400 mb-1">
                        Monitor Password
                      </label>
                      <input
                        type="password"
                        value={monitorPassword}
                        onChange={(e) => setMonitorPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full rounded border border-zinc-800 bg-[#141418] px-3 py-2 text-xs text-zinc-100 focus:border-pink-500 focus:outline-none"
                      />
                    </div>
                  </div>
                  {relayStatus?.enabled && (
                    <div className="rounded border border-zinc-800/80 bg-[#0b0b0e] px-3 py-2 font-mono-tabular text-[10px] text-zinc-300 space-y-1">
                      <div className="grid grid-cols-4 gap-2">
                        <div>
                          <span className="text-zinc-500 block">RELAY ID</span>
                          <span className="text-zinc-100">{relayStatus.relayId ?? '—'}</span>
                        </div>
                        <div>
                          <span className="text-zinc-500 block">TX / RX PKTS</span>
                          <span className="text-emerald-300">
                            {relayStatus.packetsTx} / {relayStatus.packetsRx}
                          </span>
                        </div>
                        <div>
                          <span className="text-zinc-500 block">PELOTON</span>
                          <span className="text-sky-300">{relayStatus.nearbyTracked} nearby</span>
                        </div>
                        <div>
                          <span className="text-zinc-500 block">TARGET</span>
                          <span className="text-amber-300">
                            #{relayStatus.watchingRiderId ?? '—'} · W{relayStatus.worldId}
                          </span>
                        </div>
                      </div>
                      {(relayStatus.tcpHost || relayStatus.udpHost) && (
                        <div className="text-zinc-500 truncate">
                          TCP: <span className="text-zinc-300">{relayStatus.tcpHost ?? '—'}</span> ({relayStatus.tcpRx ?? 0}) · UDP:{' '}
                          <span className="text-zinc-300">{relayStatus.udpHost ?? '—'}</span> ({relayStatus.udpRx ?? 0}
                          {relayStatus.udpPoolSize ? `/${relayStatus.udpPoolSize}p` : ''})
                          {(relayStatus.rawBytesRx ?? 0) > 0 && (
                            <span className="ml-2 text-zinc-400">
                              {relayStatus.rawBytesRx}B
                            </span>
                          )}
                          {relayStatus.decryptErrors > 0 && (
                            <span className="ml-2 text-amber-400">
                              (err: {relayStatus.decryptErrors})
                            </span>
                          )}
                        </div>
                      )}
                      {relayStatus.rxFields && (
                        <div className="text-zinc-500 truncate">
                          UDP fields: <span className="text-zinc-300">{relayStatus.rxFields}</span>
                        </div>
                      )}
                      {relayStatus.lastError && (
                        <div className="text-red-400 break-words">
                          Relay: {relayStatus.lastError}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800/80 bg-[#0b0b0e] px-3 py-2">
                  <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberLogin}
                      onChange={(e) => setRememberLogin(e.target.checked)}
                      className="h-3.5 w-3.5 accent-red-500 rounded cursor-pointer"
                    />
                    Remember Zwift login &amp; auto-connect on startup
                  </label>
                  {hasSavedLogin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={loading}
                        onClick={async () => {
                          setLoading(true);
                          setStatusMsg(null);
                          try {
                            const r = await apiFetch(`${apiBase}/api/zwift/connect-saved`, {
                              method: 'POST',
                            });
                            const d = (await r.json()) as { success?: boolean; error?: string };
                            if (!r.ok || !d.success) throw new Error(d.error || 'Auto-login failed');
                            await loadEvents('Reconnected using saved login!');
                            await onRefresh();
                          } catch (err) {
                            setStatusMsg({
                              ok: false,
                              text: err instanceof Error ? err.message : 'Reconnect failed',
                            });
                          } finally {
                            setLoading(false);
                          }
                        }}
                        className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20"
                      >
                        Reconnect Saved
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`${apiBase}/api/zwift/forget`, { method: 'POST' });
                          setHasSavedLogin(false);
                          setPassword('');
                          setMonitorPassword('');
                          setStatusMsg({ ok: true, text: 'Cleared saved Zwift login.' });
                        }}
                        className="rounded border border-zinc-700 px-2.5 py-1 text-[11px] text-zinc-400 hover:text-red-300 hover:border-red-500/40"
                      >
                        Forget
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSimulatorMode}
                      className="rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition"
                    >
                      Use Built-in Simulator
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={async () => {
                        setLoading(true);
                        setStatusMsg(null);
                        try {
                          await loadEvents();
                        } catch (err) {
                          setStatusMsg({
                            ok: false,
                            text: err instanceof Error ? err.message : 'Unable to load events',
                          });
                        } finally {
                          setLoading(false);
                        }
                      }}
                      className="rounded border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition"
                    >
                      Browse Upcoming Events
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="rounded bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 transition"
                  >
                    {loading ? 'Connecting...' : 'Connect Directly to Zwift'}
                  </button>
                </div>
              </form>

              {events.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      <Calendar className="h-3.5 w-3.5" />
                      Select Zwift Event ({events.length})
                    </div>
                    <input
                      type="text"
                      value={eventFilter}
                      onChange={(e) => setEventFilter(e.target.value)}
                      placeholder="Filter events (e.g. Chase, Race)..."
                      className="w-56 rounded border border-zinc-800 bg-[#141418] px-2.5 py-1 text-xs text-zinc-100 focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1.5">
                    {events
                      .filter((ev) =>
                        ev.name.toLowerCase().includes(eventFilter.trim().toLowerCase())
                      )
                      .map((ev) => {
                        const start = new Date(ev.eventStart);
                        const timeStr = Number.isNaN(start.getTime())
                          ? ''
                          : start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                        return (
                          <div
                            key={ev.id}
                            className="flex items-center justify-between rounded border border-zinc-800 bg-[#141418] px-3 py-2"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="truncate text-xs font-medium text-zinc-100">
                                {timeStr ? `${timeStr} · ` : ''}
                                {ev.name}
                              </div>
                              <div className="text-[11px] text-zinc-500 font-mono-tabular">
                                Pens: {ev.subgroups.map((s) => s.subgroupLabel).join(', ') || 'N/A'}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSelectEvent(ev.id)}
                              className="shrink-0 rounded border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-zinc-700"
                            >
                              Load Pens
                            </button>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'sensors' && (
            <div className="space-y-4">
              {/* Direct BLE Smart Trainer */}
              <div className="rounded border border-zinc-800 bg-[#0b0b0e] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-200">
                    <Bluetooth className="h-4 w-4 text-sky-400" />
                    Direct Smart Trainer / Power Meter (BLE)
                  </div>
                  {ble.connected ? (
                    <button
                      type="button"
                      onClick={ble.disconnect}
                      className="rounded border border-zinc-700 px-3 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                    >
                      Disconnect ({ble.deviceName})
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void ble.connect()}
                      disabled={!ble.supported}
                      className="rounded bg-sky-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      Pair BLE Trainer
                    </button>
                  )}
                </div>
                <p className="text-xs text-zinc-400">
                  Streams live wattage &amp; speed directly from FTMS or Cycling Power BLE sensors straight into your local Fudging Slacker Hud telemetry server.
                </p>
                {ble.error && <div className="text-xs text-red-400">{ble.error}</div>}
                {ble.connected && (
                  <div className="flex gap-4 text-xs font-mono-tabular text-emerald-400">
                    <span>Power: {ble.powerW ?? '—'} W</span>
                    <span>Speed: {ble.speedKmh ?? '—'} km/h</span>
                  </div>
                )}
              </div>

              {/* Zwift Local Log.txt Watcher */}
              <div className="rounded border border-zinc-800 bg-[#0b0b0e] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-200">
                    <FileText className="h-4 w-4 text-emerald-400" />
                    Zwift Desktop Log.txt Auto-Watcher
                  </div>
                  <span
                    className={`text-[10px] font-mono-tabular uppercase px-2 py-0.5 rounded border ${
                      logStatus?.exists
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                        : 'border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {logStatus?.exists ? 'LOG FOUND' : 'WAITING FOR ZWIFT'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={customLogPath}
                    onChange={(e) => setCustomLogPath(e.target.value)}
                    placeholder="C:\Users\...\AppData\Local\Zwift\logs\Log.txt"
                    className="flex-1 rounded border border-zinc-800 bg-[#141418] px-2.5 py-1.5 text-[11px] font-mono-tabular text-zinc-200 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await apiFetch(`${apiBase}/api/zwift/log/start`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ path: customLogPath }),
                      });
                      if (res.ok) {
                        const d = (await res.json()) as ZwiftLogStatus;
                        setLogStatus(d);
                        setCustomLogPath(d.logPath);
                      }
                    }}
                    className="rounded border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
                  >
                    Watch Path
                  </button>
                </div>
                <div className="text-xs text-zinc-400 flex flex-wrap gap-4 pt-1">
                  <span>Subgroup: <strong className="text-zinc-200">{logStatus?.detectedSubgroup ?? '—'}</strong></span>
                  <span>World: <strong className="text-zinc-200">{logStatus?.detectedWorld ?? '—'}</strong></span>
                  <span>Rider ID: <strong className="text-zinc-200">{logStatus?.detectedRiderId ?? '—'}</strong></span>
                </div>
              </div>
            </div>
          )}

          {tab === 'api' && (
            <div className="space-y-4 text-xs">
              <p className="text-zinc-400">
                Your standalone local telemetry server runs on <code className="text-zinc-200">http://localhost:1080</code>.
              </p>
              <div className="rounded border border-zinc-800 bg-[#0b0b0e] p-3 font-mono-tabular text-[11px] space-y-1.5 text-zinc-300">
                <div><span className="text-emerald-400">WS</span> &nbsp; ws://localhost:1080/api/ws/events &nbsp;<span className="text-zinc-500">(topics: chase, groups, athlete/watching, nearby)</span></div>
                <div><span className="text-sky-400">GET</span> &nbsp;http://localhost:1080/api/chase</div>
                <div><span className="text-sky-400">GET</span> &nbsp;http://localhost:1080/api/zwift/relay &nbsp;<span className="text-zinc-500">(live TCP/UDP relay status)</span></div>
                <div><span className="text-sky-400">GET</span> &nbsp;http://localhost:1080/api/zwift/log</div>
                <div><span className="text-amber-400">PATCH</span> http://localhost:1080/api/chase/config</div>
                <div><span className="text-amber-400">POST</span> http://localhost:1080/api/zwift/ingest &nbsp;<span className="text-zinc-500">(push BLE / UDP telemetry)</span></div>
              </div>
              <div className="rounded border border-zinc-800 bg-[#141418] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
                    Remote / Mobile LAN Pair Token
                  </span>
                  {pairTokenStatus && (
                    <span className="text-[11px] text-emerald-400">{pairTokenStatus}</span>
                  )}
                </div>
                <p className="text-[11px] text-zinc-400">
                  Required when connecting from a remote browser or Android device over LAN.
                </p>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={pairTokenInput}
                    onChange={(e) => setPairTokenInput(e.target.value)}
                    placeholder="Paste LAN Pair Token from desktop Settings"
                    className="flex-1 rounded border border-zinc-800 bg-[#0b0b0e] px-2.5 py-1.5 text-[11px] font-mono-tabular text-zinc-200 focus:border-pink-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSavedPairToken(pairTokenInput);
                      setPairTokenStatus(pairTokenInput.trim() ? 'Saved' : 'Cleared');
                    }}
                    className="rounded bg-pink-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-pink-500"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPairTokenInput('');
                      setSavedPairToken('');
                      setPairTokenStatus('Cleared');
                    }}
                    className="rounded border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="text-[11px] text-zinc-500">
                Active Source: <span className="text-zinc-200 font-medium">{telemetry.source}</span> — {telemetry.sourceLabel}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Lock,
  Puzzle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  canAccessPluginManagerUi,
  fetchInstalledPlugins,
  fetchPluginDetail,
  formatApiCompatibilityLabel,
  formatPluginStatusBadge,
  formatPluginTierLabel,
  type FetchLike,
  type InstalledPluginSummary,
  type PluginManagerLoadState,
} from '../utils/pluginManagerClient.ts';

export interface PluginsManagerSectionProps {
  apiBase: string;
  isElectron: boolean;
  isObsMode: boolean;
  fetchImpl?: FetchLike;
  initialSnapshot?: {
    state: PluginManagerLoadState;
    plugins: InstalledPluginSummary[];
    errorMessage?: string | null;
    selectedId?: string | null;
  };
}

function statusBadgeClasses(tone: 'enabled' | 'disabled' | 'blocked' | 'error' | 'installed'): string {
  switch (tone) {
    case 'enabled':
      return 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200';
    case 'disabled':
      return 'border-zinc-400/40 bg-zinc-700/40 text-zinc-300';
    case 'blocked':
      return 'border-amber-400/55 bg-amber-500/20 text-amber-200';
    case 'error':
      return 'border-rose-400/55 bg-rose-500/20 text-rose-200';
    default:
      return 'border-sky-400/45 bg-sky-500/20 text-sky-200';
  }
}

function tierBadgeClasses(tier: string): string {
  switch (tier) {
    case 'declarative':
      return 'border-pink-400/45 bg-pink-500/20 text-pink-200';
    case 'sandboxed-ui':
      return 'border-amber-400/45 bg-amber-500/20 text-amber-200';
    case 'worker':
      return 'border-purple-400/45 bg-purple-500/20 text-purple-200';
    default:
      return 'border-white/20 bg-white/10 text-zinc-200';
  }
}

export const PluginsManagerSection: React.FC<PluginsManagerSectionProps> = ({
  apiBase,
  isElectron,
  isObsMode,
  fetchImpl,
  initialSnapshot,
}) => {
  const isHostAllowed = canAccessPluginManagerUi({ isElectron, isObsMode });

  const [loadState, setLoadState] = useState<PluginManagerLoadState>(
    initialSnapshot?.state ?? (isHostAllowed ? 'loading' : 'idle')
  );
  const [plugins, setPlugins] = useState<InstalledPluginSummary[]>(
    initialSnapshot?.plugins ?? []
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialSnapshot?.errorMessage ?? null
  );
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSnapshot?.selectedId ?? initialSnapshot?.plugins?.[0]?.id ?? null
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<InstalledPluginSummary | null>(() => {
    if (!initialSnapshot?.plugins?.length) return null;
    const targetId = initialSnapshot.selectedId ?? initialSnapshot.plugins[0].id;
    return initialSnapshot.plugins.find((p) => p.id === targetId) ?? initialSnapshot.plugins[0];
  });

  const loadList = useCallback(async () => {
    if (!isHostAllowed) return;
    setLoadState('loading');
    setErrorMessage(null);
    const res = await fetchInstalledPlugins(apiBase, fetchImpl);
    setLoadState(res.state);
    setPlugins(res.plugins);
    setErrorMessage(res.errorMessage);
    if (res.plugins.length === 0) {
      setSelectedId(null);
      setSelectedDetail(null);
      return;
    }
    setSelectedId((prev) => {
      const stillExists = prev && res.plugins.some((p) => p.id === prev);
      const nextId = stillExists ? prev : res.plugins[0].id;
      const summary = res.plugins.find((p) => p.id === nextId) ?? null;
      setSelectedDetail(summary);
      return nextId;
    });
  }, [apiBase, fetchImpl, isHostAllowed]);

  useEffect(() => {
    if (initialSnapshot) return;
    if (!isHostAllowed) return;
    void loadList();
  }, [initialSnapshot, isHostAllowed, loadList]);

  const handleSelectPlugin = async (plugin: InstalledPluginSummary) => {
    setSelectedId(plugin.id);
    setSelectedDetail(plugin);
    setDetailError(null);
    setDetailLoading(true);
    const res = await fetchPluginDetail(apiBase, plugin.id, fetchImpl);
    setDetailLoading(false);
    if (res.ok && res.plugin) {
      setSelectedDetail(res.plugin);
    } else if (!res.ok && res.errorMessage) {
      setDetailError(res.errorMessage);
    }
  };

  if (!isHostAllowed) {
    return (
      <div
        data-testid="plugins-role-restricted"
        className="rounded-xl border border-amber-400/40 bg-black/45 p-5 text-xs text-zinc-200 space-y-2"
      >
        <div className="flex items-center gap-2 font-extrabold uppercase tracking-wider text-amber-300">
          <Lock className="h-4 w-4" />
          Host-Only Plugin Manager
        </div>
        <p className="text-zinc-300">
          Installed v2 plugin management is restricted to the host desktop application. Pair and OBS clients cannot access plugin management.
        </p>
      </div>
    );
  }

  const activeDetail =
    selectedDetail && selectedId === selectedDetail.id
      ? selectedDetail
      : plugins.find((p) => p.id === selectedId) ?? null;

  return (
    <div className="space-y-4 text-xs" data-testid="plugins-manager-section">
      {/* Header & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Puzzle className="h-4 w-4 text-pink-400" />
          <span className="font-extrabold uppercase tracking-wider text-amber-300">
            Installed v2 Plugins
          </span>
          <span className="rounded border border-pink-400/40 bg-pink-500/20 px-1.5 py-0.5 text-[10px] font-mono-tabular text-pink-200">
            {plugins.length}
          </span>
          <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] text-zinc-300">
            Read-Only
          </span>
        </div>
        <button
          type="button"
          onClick={() => void loadList()}
          disabled={loadState === 'loading'}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-pink-400/45 bg-pink-500/20 px-2.5 py-1 text-[11px] font-bold text-pink-200 hover:bg-pink-500/35 disabled:opacity-50 transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadState === 'loading' ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Loading State */}
      {loadState === 'loading' && plugins.length === 0 && (
        <div
          data-testid="plugins-loading-state"
          className="rounded-xl border border-pink-500/35 bg-black/40 p-6 text-center text-zinc-300"
        >
          Loading installed v2 plugins from host...
        </div>
      )}

      {/* API Unavailable State */}
      {loadState === 'unavailable' && (
        <div
          data-testid="plugins-unavailable-state"
          className="rounded-xl border border-amber-400/45 bg-amber-500/10 p-4 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <WifiOff className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-amber-200">Plugin Manager API Unavailable</div>
              <div className="text-zinc-300 mt-0.5">
                {errorMessage || 'Unable to reach the host plugin service.'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadList()}
            className="cursor-pointer rounded bg-amber-400 px-2.5 py-1 text-[11px] font-black text-zinc-950 hover:bg-amber-300 transition shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Error State */}
      {loadState === 'error' && (
        <div
          data-testid="plugins-error-state"
          className="rounded-xl border border-rose-400/50 bg-rose-500/15 p-4 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-rose-300 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-rose-200">Unable to Load Plugins</div>
              <div className="text-rose-100/90 mt-0.5">
                {errorMessage || 'Unexpected error while loading plugins.'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadList()}
            className="cursor-pointer rounded border border-rose-300/50 bg-rose-500/25 px-2.5 py-1 text-[11px] font-bold text-rose-100 hover:bg-rose-500/40 transition shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Empty State */}
      {loadState === 'empty' && (
        <div
          data-testid="plugins-empty-state"
          className="rounded-xl border border-white/15 bg-black/35 p-6 text-center text-zinc-400"
        >
          No v2 plugins are installed on this host yet.
        </div>
      )}

      {/* Ready: List + Detail Split */}
      {plugins.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-[1.05fr_1.25fr] gap-3 items-start">
          {/* Plugin List */}
          <div className="space-y-2" data-testid="plugins-list">
            {plugins.map((plugin) => {
              const statusBadge = formatPluginStatusBadge(plugin);
              const apiCompat = formatApiCompatibilityLabel(plugin);
              const isSelected = plugin.id === selectedId;
              return (
                <button
                  key={plugin.id}
                  type="button"
                  onClick={() => void handleSelectPlugin(plugin)}
                  data-plugin-id={plugin.id}
                  className={`w-full text-left cursor-pointer rounded-xl border p-3 transition space-y-1.5 ${
                    isSelected
                      ? 'border-amber-400/80 bg-[#230b30] shadow-[0_0_12px_rgba(251,191,36,0.16)]'
                      : 'border-pink-500/35 bg-black/40 hover:border-pink-400/65 hover:bg-black/55'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="text-sm font-black text-white truncate">
                        {plugin.name}
                      </span>
                      <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-300">
                        v{plugin.version}
                      </span>
                    </div>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${statusBadgeClasses(
                        statusBadge.tone
                      )}`}
                    >
                      {statusBadge.label}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="font-mono-tabular text-zinc-400">{plugin.id}</span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-semibold ${tierBadgeClasses(
                        plugin.tier
                      )}`}
                    >
                      {formatPluginTierLabel(plugin.tier)}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono-tabular ${
                        apiCompat.compatible === false
                          ? 'border-rose-400/45 bg-rose-500/15 text-rose-200'
                          : 'border-white/15 bg-white/5 text-zinc-300'
                      }`}
                    >
                      {apiCompat.label}
                    </span>
                  </div>

                  {plugin.description && (
                    <p className="text-[11px] text-zinc-300 line-clamp-2">{plugin.description}</p>
                  )}

                  {plugin.errorMessage && (
                    <div className="rounded border border-rose-400/35 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-200">
                      {plugin.errorMessage}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Read-Only Detail View */}
          {activeDetail && (
            <div
              data-testid="plugins-detail-view"
              className="rounded-xl border border-pink-500/40 bg-[#14061b]/90 p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-pink-500/25 pb-2.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-black text-amber-300">{activeDetail.name}</h3>
                    <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200">
                      v{activeDetail.version}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${statusBadgeClasses(
                        formatPluginStatusBadge(activeDetail).tone
                      )}`}
                    >
                      {formatPluginStatusBadge(activeDetail).label}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono-tabular text-zinc-400 mt-0.5">
                    {activeDetail.id}
                    {activeDetail.author ? ` • by ${activeDetail.author}` : ''}
                  </div>
                </div>
                {detailLoading && (
                  <span className="text-[10px] text-pink-300 font-semibold">Refreshing…</span>
                )}
              </div>

              {detailError && (
                <div className="rounded border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  {detailError}
                </div>
              )}

              {activeDetail.description && (
                <p className="text-xs text-zinc-200 leading-relaxed">{activeDetail.description}</p>
              )}

              {activeDetail.errorMessage && (
                <div className="rounded-lg border border-rose-400/45 bg-rose-500/15 p-2.5 text-[11px] text-rose-200">
                  <span className="font-bold uppercase text-[10px] mr-1.5">Status Note:</span>
                  {activeDetail.errorMessage}
                </div>
              )}

              {/* Version & Compatibility */}
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-black/35 p-2.5 text-[11px]">
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400">Tier</div>
                  <div className="font-semibold text-white mt-0.5">
                    {formatPluginTierLabel(activeDetail.tier)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400">
                    API Compatibility
                  </div>
                  <div className="font-mono-tabular text-white mt-0.5">
                    {formatApiCompatibilityLabel(activeDetail).label}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400">
                    Platforms
                  </div>
                  <div className="text-zinc-200 mt-0.5">
                    {activeDetail.platforms && activeDetail.platforms.length > 0
                      ? activeDetail.platforms.join(', ')
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase tracking-wider text-zinc-400">
                    Rollback Snapshot
                  </div>
                  <div className="text-zinc-200 mt-0.5">
                    {activeDetail.hasRollback ? 'Available' : 'None'}
                  </div>
                </div>
              </div>

              {/* Permissions */}
              <div className="space-y-2 rounded-lg border border-white/10 bg-black/35 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                    Permissions
                  </span>
                  <span className="text-[10px] text-zinc-400">
                    {activeDetail.grantedPermissions.length} granted /{' '}
                    {activeDetail.requestedPermissions.length} declared
                  </span>
                </div>

                {activeDetail.requestedPermissions.length === 0 &&
                activeDetail.grantedPermissions.length === 0 ? (
                  <div className="text-[11px] text-zinc-400">
                    No permissions declared or granted.
                  </div>
                ) : (
                  <div className="space-y-1">
                    {Array.from(
                      new Set([
                        ...activeDetail.requestedPermissions,
                        ...activeDetail.grantedPermissions,
                      ])
                    ).map((perm) => {
                      const granted = activeDetail.grantedPermissions.includes(perm);
                      const declared = activeDetail.requestedPermissions.includes(perm);
                      return (
                        <div
                          key={perm}
                          className="flex items-center justify-between rounded border border-white/10 bg-black/30 px-2 py-1 text-[11px]"
                        >
                          <span className="font-mono-tabular text-zinc-200">{perm}</span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold">
                            {granted ? (
                              <span className="inline-flex items-center gap-1 text-emerald-300">
                                <ShieldCheck className="h-3 w-3" />
                                Granted
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-300">
                                <ShieldAlert className="h-3 w-3" />
                                {declared ? 'Declared (Not Granted)' : 'Not Granted'}
                              </span>
                            )}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Network Allowlist / Dependencies / Panels / Compute */}
              {activeDetail.networkAllowlist && activeDetail.networkAllowlist.length > 0 && (
                <div className="space-y-1 rounded-lg border border-white/10 bg-black/35 p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Network Allowlist
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {activeDetail.networkAllowlist.map((host) => (
                      <span
                        key={host}
                        className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200"
                      >
                        {host}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {activeDetail.panels.length > 0 && (
                <div className="space-y-1 rounded-lg border border-white/10 bg-black/35 p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Declared Panels ({activeDetail.panels.length})
                  </div>
                  <div className="space-y-1">
                    {activeDetail.panels.map((panel) => (
                      <div
                        key={panel.id}
                        className="flex items-center justify-between text-[11px] text-zinc-200"
                      >
                        <span>
                          {panel.title}{' '}
                          <span className="text-zinc-400 font-mono-tabular">({panel.id})</span>
                        </span>
                        <span className="text-[10px] font-mono-tabular text-zinc-400">
                          {panel.defaults.width}×{panel.defaults.height}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeDetail.compute && (
                <div className="rounded-lg border border-white/10 bg-black/35 p-2.5 text-[11px]">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    WASM Compute Entry
                  </div>
                  <div className="font-mono-tabular text-zinc-200 mt-0.5">
                    {activeDetail.compute.entry}
                    {activeDetail.compute.exportName
                      ? ` (${activeDetail.compute.exportName})`
                      : ''}
                  </div>
                </div>
              )}

              {activeDetail.dependencies &&
                Object.keys(activeDetail.dependencies).length > 0 && (
                  <div className="rounded-lg border border-white/10 bg-black/35 p-2.5 text-[11px]">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      Dependencies
                    </div>
                    <div className="mt-1 space-y-0.5 font-mono-tabular text-zinc-200">
                      {Object.entries(activeDetail.dependencies).map(([depId, range]) => (
                        <div key={depId}>
                          {depId}: {range}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {activeDetail.settingsSchema && activeDetail.settingsSchema.length > 0 && (
                <div className="rounded-lg border border-white/10 bg-black/35 p-2.5 text-[11px]">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                    Declared Settings ({activeDetail.settingsSchema.length})
                  </div>
                  <div className="mt-1 space-y-0.5 text-zinc-300">
                    {activeDetail.settingsSchema.map((s) => (
                      <div key={s.key} className="flex items-center justify-between">
                        <span>{s.label}</span>
                        <span className="font-mono-tabular text-[10px] text-zinc-400">
                          {s.key} ({s.type})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-zinc-400 font-mono-tabular">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3 text-pink-400" />
                  Installed: {activeDetail.installedAtIso || '—'}
                </span>
                <span>Updated: {activeDetail.updatedAtIso || '—'}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

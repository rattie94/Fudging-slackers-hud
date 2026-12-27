import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileArchive,
  Lock,
  Power,
  PowerOff,
  Puzzle,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import {
  arePluginSettingsDirty,
  buildInitialSettingsDraft,
  buildPluginPermissionRows,
  buildRuntimePluginPanelId,
  canAccessPluginManagerUi,
  canInstallValidatedPackage,
  computeUnapprovedPermissions,
  createPluginLogsController,
  disablePlugin,
  enablePlugin,
  exportPluginDiagnosticsReport,
  fetchActiveRuntimePanels,
  fetchInstalledPlugins,
  fetchPluginDetail,
  fetchPluginStoreCatalog,
  formatApiCompatibilityLabel,
  formatPluginStatusBadge,
  formatPluginTierLabel,
  getPermissionDescription,
  installOrUpdateFromStore,
  installOrUpdatePluginPackage,
  MAX_DISPLAYED_PLUGIN_LOGS,
  openRuntimePluginPanel,
  rollbackPlugin,
  savePluginSettings,
  uninstallPlugin,
  updatePluginPermissions,
  validatePluginPackage,
  validatePluginSettingsDraft,
  validatePluginZipSelection,
  type FetchLike,
  type InstalledPluginSummary,
  type PluginLogEntry,
  type PluginLogsController,
  type PluginManagerLoadState,
  type PluginSettingsValues,
  type PluginStoreCatalogEntry,
  type PluginValidationResponse,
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

  // Phase 4B.2 host-only ZIP selection, validation, and install/update workflow
  const [pendingZip, setPendingZip] = useState<{
    fileName: string;
    sizeBytes: number;
    zipBase64: string;
  } | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [validatingZip, setValidatingZip] = useState(false);
  const [validationResult, setValidationResult] = useState<PluginValidationResponse | null>(null);
  const [installingZip, setInstallingZip] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );
  // Phase 4B.3 permission grant/revoke confirmation & lock
  const [pendingPermissionAction, setPendingPermissionAction] = useState<{
    pluginId: string;
    permission: string;
    action: 'grant' | 'revoke';
  } | null>(null);
  const [updatingPermission, setUpdatingPermission] = useState(false);
  // Phase 4B.4.1 host-only settings editor state
  const [settingsDraft, setSettingsDraft] = useState<PluginSettingsValues>(() => {
    const initial =
      initialSnapshot?.plugins?.find((p) => p.id === (initialSnapshot?.selectedId ?? initialSnapshot?.plugins?.[0]?.id)) ??
      initialSnapshot?.plugins?.[0];
    return initial ? buildInitialSettingsDraft(initial.settingsSchema, initial.settings) : {};
  });
  const [savingSettings, setSavingSettings] = useState(false);
  // Phase 4B.4.2 read-only log viewer state (manual refresh + on selection, no polling)
  const [logsState, setLogsState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [pluginLogs, setPluginLogs] = useState<PluginLogEntry[]>([]);
  const [logsTruncated, setLogsTruncated] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  // Phase 4B.4.3 diagnostics export state
  const [exportingDiagnostics, setExportingDiagnostics] = useState(false);
  // Phase 4B.5.1 lifecycle actions state
  const [pendingLifecycleAction, setPendingLifecycleAction] = useState<{
    pluginId: string;
    action: 'disable' | 'rollback' | 'uninstall';
  } | null>(null);
  const [runningLifecycleAction, setRunningLifecycleAction] = useState<
    'enable' | 'disable' | 'rollback' | 'uninstall' | null
  >(null);
  const [activeRuntimePanelIds, setActiveRuntimePanelIds] = useState<Set<string>>(() => new Set());
  const [openingPanelId, setOpeningPanelId] = useState<string | null>(null);
  // Phase 7.3C GitHub Plugin Store state
  const [storeCatalog, setStoreCatalog] = useState<PluginStoreCatalogEntry[]>([]);
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [storeOffline, setStoreOffline] = useState(false);
  const [storeRateLimited, setStoreRateLimited] = useState(false);
  const [storeInstallingId, setStoreInstallingId] = useState<string | null>(null);
  const [expandedNotesId, setExpandedNotesId] = useState<string | null>(null);
  const operationLockRef = useRef(false);
  const mountedRef = useRef(true);
  const lifecycleSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const activeDetailIdRef = useRef<string | null>(null);
  const logsControllerRef = useRef<PluginLogsController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStoreCatalog = useCallback(async (forceRefresh = false) => {
    if (!isHostAllowed) return;
    setStoreLoading(true);
    const res = await fetchPluginStoreCatalog(apiBase, { forceRefresh, fetchImpl });
    if (!mountedRef.current) return;
    setStoreLoading(false);
    setStoreCatalog(res.catalog);
    setStoreOffline(res.offlineOrUnavailable);
    setStoreRateLimited(res.rateLimited);
    setStoreError(res.errorMessage);
  }, [apiBase, fetchImpl, isHostAllowed]);

  useEffect(() => {
    if (!initialSnapshot && isHostAllowed) {
      void loadStoreCatalog(false);
    }
  }, [initialSnapshot, isHostAllowed, loadStoreCatalog]);

  const loadList = useCallback(async () => {
    if (!isHostAllowed) return;
    setLoadState('loading');
    setErrorMessage(null);
    const res = await fetchInstalledPlugins(apiBase, fetchImpl);
    if (!mountedRef.current) return;
    setLoadState(res.state);
    setPlugins(res.plugins);
    setErrorMessage(res.errorMessage);
    const runtimeRes = await fetchActiveRuntimePanels(apiBase, fetchImpl);
    if (!mountedRef.current) return;
    if (runtimeRes.ok) {
      setActiveRuntimePanelIds(new Set(runtimeRes.panels.map((p) => p.id)));
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fs-plugins-changed'));
    }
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

  const handleStoreInstallOrUpdate = useCallback(async (entry: PluginStoreCatalogEntry) => {
    if (operationLockRef.current) return;
    operationLockRef.current = true;
    setStoreInstallingId(entry.id);
    setActionFeedback(null);
    try {
      const res = await installOrUpdateFromStore(apiBase, entry.id, fetchImpl);
      if (!mountedRef.current) return;
      if (!res.ok || !res.plugin) {
        setActionFeedback({
          ok: false,
          message: res.errorMessage || `Failed to install ${entry.name}`,
        });
        return;
      }
      setActionFeedback({
        ok: true,
        message: `${res.updated ? 'Updated' : 'Installed'} ${res.plugin.name} v${res.plugin.version} (SHA-256 verified).`,
      });
      await loadList();
      await loadStoreCatalog(false);
      setSelectedId(res.plugin.id);
    } finally {
      operationLockRef.current = false;
      if (mountedRef.current) {
        setStoreInstallingId(null);
      }
    }
  }, [apiBase, fetchImpl, loadList, loadStoreCatalog]);

  const handleSelectPlugin = async (plugin: InstalledPluginSummary) => {
    if (runningLifecycleAction) return;
    const reqSeq = ++detailSeqRef.current;
    activeDetailIdRef.current = plugin.id;
    setSelectedId(plugin.id);
    setSelectedDetail(plugin);
    setDetailError(null);
    setPendingPermissionAction(null);
    setPendingLifecycleAction(null);
    setDetailLoading(true);
    const res = await fetchPluginDetail(apiBase, plugin.id, fetchImpl);
    if (
      !mountedRef.current ||
      detailSeqRef.current !== reqSeq ||
      activeDetailIdRef.current !== plugin.id
    ) {
      return;
    }
    setDetailLoading(false);
    if (res.ok && res.plugin) {
      setSelectedDetail(res.plugin);
    } else if (!res.ok && res.errorMessage) {
      setDetailError(res.errorMessage);
    }
  };

  const executeLifecycleAction = async (
    pluginId: string,
    action: 'enable' | 'disable' | 'rollback' | 'uninstall'
  ) => {
    if (
      !isHostAllowed ||
      operationLockRef.current ||
      runningLifecycleAction ||
      savingSettings ||
      updatingPermission ||
      validatingZip ||
      installingZip ||
      exportingDiagnostics
    ) {
      return;
    }
    const reqSeq = ++lifecycleSeqRef.current;
    operationLockRef.current = true;
    setRunningLifecycleAction(action);
    setActionFeedback(null);
    try {
      if (action === 'uninstall') {
        const res = await uninstallPlugin(apiBase, pluginId, fetchImpl);
        if (!mountedRef.current || lifecycleSeqRef.current !== reqSeq) return;
        if (!res.ok) {
          setActionFeedback({
            ok: false,
            message: res.errorMessage || 'Failed to uninstall plugin.',
          });
          return;
        }
        setPendingLifecycleAction(null);
        setPendingPermissionAction(null);
        setSettingsDraft({});
        setSelectedId(null);
        setSelectedDetail(null);
        void logsControllerRef.current?.selectPlugin(null, false);
        await loadList();
        if (!mountedRef.current) return;
        setActionFeedback({
          ok: true,
          message: `Uninstalled ${pluginId} and removed its files, settings, and stored data.`,
        });
        return;
      }

      const fn =
        action === 'enable'
          ? enablePlugin
          : action === 'disable'
            ? disablePlugin
            : rollbackPlugin;
      const res = await fn(apiBase, pluginId, fetchImpl);
      if (!mountedRef.current || lifecycleSeqRef.current !== reqSeq) return;
      if (!res.ok || !res.plugin) {
        setActionFeedback({
          ok: false,
          message: res.errorMessage || `Failed to ${action} plugin.`,
        });
        return;
      }
      setPendingLifecycleAction(null);
      await loadList();
      if (!mountedRef.current) return;
      if (activeDetailIdRef.current === pluginId) {
        const detailRes = await fetchPluginDetail(apiBase, pluginId, fetchImpl);
        if (!mountedRef.current) return;
        if (detailRes.ok && detailRes.plugin) {
          setSelectedDetail(detailRes.plugin);
        } else {
          setSelectedDetail(res.plugin);
        }
      }
      const verb =
        action === 'enable' ? 'Enabled' : action === 'disable' ? 'Disabled' : 'Rolled back';
      setActionFeedback({
        ok: true,
        message: `${verb} ${res.plugin.name} (v${res.plugin.version}, status: ${res.plugin.status}).`,
      });
    } finally {
      if (mountedRef.current) {
        setRunningLifecycleAction(null);
      }
      operationLockRef.current = false;
    }
  };

  const handleConfirmPermissionChange = async () => {
    if (
      !isHostAllowed ||
      !pendingPermissionAction ||
      operationLockRef.current ||
      updatingPermission ||
      validatingZip ||
      installingZip
    ) {
      return;
    }
    const { pluginId, permission, action } = pendingPermissionAction;
    operationLockRef.current = true;
    setUpdatingPermission(true);
    setActionFeedback(null);
    try {
      const res = await updatePluginPermissions(
        apiBase,
        pluginId,
        action === 'grant' ? { grant: [permission] } : { revoke: [permission] },
        fetchImpl
      );
      if (!res.ok || !res.plugin) {
        setActionFeedback({
          ok: false,
          message: res.errorMessage || `Failed to ${action} permission "${permission}".`,
        });
        return;
      }
      setPendingPermissionAction(null);
      await loadList();
      const detailRes = await fetchPluginDetail(apiBase, pluginId, fetchImpl);
      if (detailRes.ok && detailRes.plugin) {
        setSelectedDetail(detailRes.plugin);
      } else {
        setSelectedDetail(res.plugin);
      }
      setActionFeedback({
        ok: true,
        message:
          action === 'grant'
            ? `Granted "${permission}" for ${res.plugin.name}.`
            : `Revoked "${permission}" for ${res.plugin.name}. Active contexts and sessions were invalidated.`,
      });
    } finally {
      setUpdatingPermission(false);
      operationLockRef.current = false;
    }
  };

  const clearPendingPackage = () => {
    if (validatingZip || installingZip || operationLockRef.current) return;
    setPendingZip(null);
    setSelectionError(null);
    setValidationResult(null);
  };

  const handleSelectZip = async () => {
    if (!isHostAllowed || operationLockRef.current || validatingZip || installingZip) return;
    const selectFn = window.electronOverlay?.selectPluginZip;
    if (!selectFn) {
      setSelectionError('Native ZIP file dialog is only available in the host desktop app.');
      return;
    }
    operationLockRef.current = true;
    setSelectionError(null);
    setActionFeedback(null);
    try {
      const rawSelection = await selectFn();
      const checked = validatePluginZipSelection(rawSelection);
      if (checked.canceled) {
        return;
      }
      if (!checked.ok) {
        setPendingZip(null);
        setValidationResult(null);
        setSelectionError(checked.error || 'Invalid plugin ZIP selection.');
        return;
      }
      setPendingZip({
        fileName: checked.fileName,
        sizeBytes: checked.sizeBytes,
        zipBase64: checked.zipBase64,
      });
      setValidationResult(null);
      setValidatingZip(true);
      const valRes = await validatePluginPackage(apiBase, checked.zipBase64, fetchImpl);
      setValidationResult(valRes);
    } catch (err) {
      setPendingZip(null);
      setValidationResult(null);
      setSelectionError(
        err instanceof Error && err.message
          ? `Unable to select plugin ZIP: ${err.message}`
          : 'Unable to select plugin ZIP.'
      );
    } finally {
      setValidatingZip(false);
      operationLockRef.current = false;
    }
  };

  const handleConfirmInstallOrUpdate = async () => {
    if (
      !isHostAllowed ||
      !pendingZip ||
      !canInstallValidatedPackage(validationResult) ||
      operationLockRef.current ||
      validatingZip ||
      installingZip
    ) {
      return;
    }
    const manifestId = validationResult?.manifest?.id || '';
    const existingPlugin = plugins.find((p) => p.id === manifestId) ?? null;
    const allowUpdate = Boolean(existingPlugin);
    const unapprovedPerms = computeUnapprovedPermissions(
      validationResult?.manifest?.permissions ?? [],
      existingPlugin
    );

    operationLockRef.current = true;
    setInstallingZip(true);
    setActionFeedback(null);
    try {
      const installRes = await installOrUpdatePluginPackage(
        apiBase,
        { zipBase64: pendingZip.zipBase64, allowUpdate },
        fetchImpl
      );
      if (!installRes.ok || !installRes.plugin) {
        setActionFeedback({
          ok: false,
          message: installRes.errorMessage || 'Plugin installation failed.',
        });
        return;
      }

      await loadList();
      setSelectedId(installRes.plugin.id);
      setSelectedDetail(installRes.plugin);
      setPendingZip(null);
      setValidationResult(null);
      setSelectionError(null);

      const actionWord = allowUpdate ? 'Updated' : 'Installed';
      const permNote =
        unapprovedPerms.length > 0
          ? ` Unapproved permissions (${unapprovedPerms.join(', ')}) were not granted automatically; plugin remains ${installRes.plugin.status} until permissions are reviewed.`
          : '';
      setActionFeedback({
        ok: true,
        message: `${actionWord} ${installRes.plugin.name} v${installRes.plugin.version}.${permNote}`,
      });
    } finally {
      setInstallingZip(false);
      operationLockRef.current = false;
    }
  };

  const activeDetail =
    selectedDetail && selectedId === selectedDetail.id
      ? selectedDetail
      : plugins.find((p) => p.id === selectedId) ?? null;

  useEffect(() => {
    const controller = createPluginLogsController({
      apiBase,
      fetchImpl,
      limit: MAX_DISPLAYED_PLUGIN_LOGS,
      onChange: (next) => {
        setLogsState(next.status);
        setPluginLogs(next.logs);
        setLogsTruncated(next.truncated);
        setLogsError(next.errorMessage);
      },
    });
    logsControllerRef.current = controller;
    return () => {
      controller.dispose();
      if (logsControllerRef.current === controller) {
        logsControllerRef.current = null;
      }
    };
  }, [apiBase, fetchImpl]);

  const loadPluginLogs = useCallback(async (pluginId: string) => {
    if (!isHostAllowed || !pluginId) return;
    await logsControllerRef.current?.refresh(pluginId);
  }, [isHostAllowed]);

  useEffect(() => {
    if (!activeDetail) {
      activeDetailIdRef.current = null;
      setSettingsDraft({});
      void logsControllerRef.current?.selectPlugin(null, false);
      return;
    }
    activeDetailIdRef.current = activeDetail.id;
    setSettingsDraft(buildInitialSettingsDraft(activeDetail.settingsSchema, activeDetail.settings));
    void logsControllerRef.current?.selectPlugin(activeDetail.id, !initialSnapshot);
  }, [activeDetail?.id, initialSnapshot]);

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

  const handleCancelSettingsEdit = () => {
    if (!activeDetail || savingSettings) return;
    setSettingsDraft(buildInitialSettingsDraft(activeDetail.settingsSchema, activeDetail.settings));
  };

  const handleSaveSettings = async () => {
    if (
      !isHostAllowed ||
      !activeDetail ||
      !activeDetail.enabled ||
      !activeDetail.grantedPermissions.includes('storage:plugin') ||
      operationLockRef.current ||
      savingSettings ||
      updatingPermission ||
      validatingZip ||
      installingZip ||
      exportingDiagnostics
    ) {
      return;
    }
    const clientErrors = validatePluginSettingsDraft(activeDetail.settingsSchema, settingsDraft);
    if (Object.keys(clientErrors).length > 0) {
      setActionFeedback({
        ok: false,
        message: 'Fix settings validation errors before saving.',
      });
      return;
    }
    operationLockRef.current = true;
    setSavingSettings(true);
    setActionFeedback(null);
    try {
      const saveRes = await savePluginSettings(
        apiBase,
        activeDetail.id,
        settingsDraft,
        fetchImpl
      );
      if (!saveRes.ok) {
        setActionFeedback({
          ok: false,
          message: saveRes.errorMessage || 'Failed to save plugin settings.',
        });
        return;
      }
      await loadList();
      const detailRes = await fetchPluginDetail(apiBase, activeDetail.id, fetchImpl);
      if (detailRes.ok && detailRes.plugin) {
        setSelectedDetail(detailRes.plugin);
        setSettingsDraft(
          buildInitialSettingsDraft(detailRes.plugin.settingsSchema, detailRes.plugin.settings)
        );
      }
      setActionFeedback({
        ok: true,
        message: `Saved settings for ${activeDetail.name}.`,
      });
    } finally {
      setSavingSettings(false);
      operationLockRef.current = false;
    }
  };

  const handleExportDiagnostics = async () => {
    if (
      !isHostAllowed ||
      !activeDetail ||
      operationLockRef.current ||
      exportingDiagnostics ||
      savingSettings ||
      updatingPermission ||
      validatingZip ||
      installingZip
    ) {
      return;
    }
    const targetPluginId = activeDetail.id;
    operationLockRef.current = true;
    setExportingDiagnostics(true);
    setActionFeedback(null);
    try {
      const res = await exportPluginDiagnosticsReport(apiBase, targetPluginId, {
        fetchImpl,
        saveJsonImpl: window.electronOverlay?.savePluginDiagnosticsJson,
        shouldProceed: () => activeDetailIdRef.current === targetPluginId,
      });
      if (res.canceled) {
        setActionFeedback({
          ok: true,
          message: 'Diagnostics export canceled.',
        });
        return;
      }
      if (!res.ok) {
        setActionFeedback({
          ok: false,
          message: res.errorMessage || 'Failed to export plugin diagnostics.',
        });
        return;
      }
      setActionFeedback({
        ok: true,
        message: `Exported sanitized diagnostics report to ${res.fileName}.`,
      });
    } finally {
      setExportingDiagnostics(false);
      operationLockRef.current = false;
    }
  };

  const validatedManifest = validationResult?.manifest ?? null;
  const existingTargetPlugin = validatedManifest
    ? plugins.find((p) => p.id === validatedManifest.id) ?? null
    : null;
  const unapprovedPermissionsOnInstall = validatedManifest
    ? computeUnapprovedPermissions(validatedManifest.permissions, existingTargetPlugin)
    : [];
  const installAllowed = canInstallValidatedPackage(validationResult);

  return (
    <div className="space-y-4 text-xs" data-testid="plugins-manager-section">
      {/* Header, Select ZIP & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Puzzle className="h-4 w-4 text-pink-400" />
          <span className="font-extrabold uppercase tracking-wider text-amber-300">
            Installed v2 Plugins
          </span>
          <span className="rounded border border-pink-400/40 bg-pink-500/20 px-1.5 py-0.5 text-[10px] font-mono-tabular text-pink-200">
            {plugins.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="plugins-select-zip-btn"
            onClick={() => void handleSelectZip()}
            disabled={validatingZip || installingZip}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded bg-amber-400 px-2.5 py-1 text-[11px] font-black text-zinc-950 hover:bg-amber-300 disabled:opacity-50 transition"
          >
            <Upload className="h-3.5 w-3.5" />
            Select ZIP
          </button>
          <button
            type="button"
            onClick={() => void loadList()}
            disabled={loadState === 'loading' || validatingZip || installingZip}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-pink-400/45 bg-pink-500/20 px-2.5 py-1 text-[11px] font-bold text-pink-200 hover:bg-pink-500/35 disabled:opacity-50 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadState === 'loading' ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Action Feedback Banner */}
      {actionFeedback && (
        <div
          data-testid="plugins-action-feedback"
          className={`rounded-xl border px-3.5 py-2.5 flex items-start justify-between gap-2 text-[11px] ${
            actionFeedback.ok
              ? 'border-emerald-400/45 bg-emerald-500/15 text-emerald-100'
              : 'border-rose-400/50 bg-rose-500/15 text-rose-100'
          }`}
        >
          <span>{actionFeedback.message}</span>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="cursor-pointer rounded p-0.5 hover:bg-white/10"
            title="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Official GitHub Plugin Store (Phase 7.3C) */}
      <div
        data-testid="github-plugin-store"
        className="rounded-xl border border-[#ff1f8e]/40 bg-[#14121d] p-3.5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-white">
              Official GitHub Plugin Store
            </div>
            <div className="text-[10.5px] text-zinc-400">
              Desktop plugins verified via SHA-256 checksum &amp; Plugin API v2.0.0 compatibility
            </div>
          </div>
          <button
            type="button"
            data-testid="store-refresh-btn"
            disabled={storeLoading}
            onClick={() => void loadStoreCatalog(true)}
            className="cursor-pointer inline-flex items-center gap-1.5 rounded border border-[#ff1f8e]/55 bg-[#ff1f8e]/15 px-2.5 py-1 text-[10.5px] font-bold text-pink-200 hover:bg-[#ff1f8e]/25 disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${storeLoading ? 'animate-spin' : ''}`} />
            {storeLoading ? 'Checking...' : 'Refresh Catalog'}
          </button>
        </div>

        {(storeOffline || storeRateLimited || storeError) && (
          <div
            data-testid="store-status-banner"
            className="rounded-lg border border-[#f97316]/50 bg-[#f97316]/15 px-3 py-2 text-[10.5px] text-orange-200 flex items-center gap-2"
          >
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#f97316]" />
            <span>
              {storeRateLimited
                ? 'GitHub API rate limit reached. Installed plugins remain active.'
                : storeError || 'GitHub catalog unavailable. Installed plugins remain active.'}
            </span>
          </div>
        )}

        {storeCatalog.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {storeCatalog.map((entry) => {
              const isBusy = storeInstallingId === entry.id;
              const notesExpanded = expandedNotesId === entry.id;
              return (
                <div
                  key={entry.id}
                  data-testid={`store-card-${entry.id}`}
                  className="rounded-lg border border-white/10 bg-[#181a21] p-3 flex flex-col justify-between gap-2.5"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="font-bold text-white text-[12px]">{entry.name}</div>
                      <div className="flex flex-wrap items-center gap-1">
                        {entry.latestVersion && (
                          <span className="rounded border border-white/15 bg-black/40 px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-200">
                            Latest v{entry.latestVersion}
                          </span>
                        )}
                        {entry.installed && entry.installedVersion && (
                          <span className="rounded border border-[#ff1f8e]/50 bg-[#ff1f8e]/15 px-1.5 py-0.5 text-[10px] font-mono-tabular text-pink-200">
                            Installed v{entry.installedVersion}
                          </span>
                        )}
                        {entry.updateAvailable && (
                          <span className="rounded border border-[#f97316]/60 bg-[#f97316]/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-orange-200">
                            Update Available
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-[11px] text-zinc-300 leading-snug">{entry.description}</p>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-zinc-400">
                      <span>By {entry.author}</span>
                      <span>•</span>
                      <span>API {entry.minApiVersion}</span>
                      <span>•</span>
                      <span className="text-zinc-300">
                        Desktop only ({entry.supportedPlatforms.join(', ')})
                      </span>
                      {entry.releaseDateIso && (
                        <>
                          <span>•</span>
                          <span>{entry.releaseDateIso.slice(0, 10)}</span>
                        </>
                      )}
                    </div>

                    {entry.releaseNotes && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setExpandedNotesId(notesExpanded ? null : entry.id)}
                          className="cursor-pointer text-[10px] font-semibold text-pink-300 hover:underline"
                        >
                          {notesExpanded ? 'Hide release notes' : 'Show release notes'}
                        </button>
                        {notesExpanded && (
                          <pre className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap rounded border border-white/10 bg-black/40 p-2 text-[10px] text-zinc-300">
                            {entry.releaseNotes}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10">
                    {!entry.installed && (
                      <button
                        type="button"
                        data-testid={`store-install-${entry.id}`}
                        disabled={isBusy || !entry.downloadUrl || !entry.sha256Url || !entry.apiCompatible || !entry.supportedOnCurrentPlatform}
                        onClick={() => void handleStoreInstallOrUpdate(entry)}
                        className="cursor-pointer inline-flex items-center gap-1 rounded border border-[#ff1f8e] bg-[#ff1f8e]/25 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-[#ff1f8e]/35 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Download className="h-3 w-3" />
                        {isBusy ? 'Installing...' : 'Install'}
                      </button>
                    )}

                    {entry.installed && entry.updateAvailable && (
                      <button
                        type="button"
                        data-testid={`store-update-${entry.id}`}
                        disabled={isBusy || !entry.downloadUrl || !entry.sha256Url || !entry.apiCompatible}
                        onClick={() => void handleStoreInstallOrUpdate(entry)}
                        className="cursor-pointer inline-flex items-center gap-1 rounded border border-[#f97316] bg-[#f97316]/25 px-2.5 py-1 text-[10.5px] font-bold text-orange-100 hover:bg-[#f97316]/35 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <Download className="h-3 w-3" />
                        {isBusy ? 'Updating...' : `Update to v${entry.latestVersion}`}
                      </button>
                    )}

                    {entry.installed && !entry.updateAvailable && (
                      <span className="inline-flex items-center gap-1 rounded border border-white/15 bg-black/30 px-2 py-0.5 text-[10px] font-semibold text-zinc-300">
                        <CheckCircle2 className="h-3 w-3 text-[#ff1f8e]" />
                        Up to date
                      </span>
                    )}

                    {entry.installed && (
                      <button
                        type="button"
                        onClick={() => setSelectedId(entry.id)}
                        className="cursor-pointer rounded border border-white/15 bg-white/5 px-2 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/15"
                      >
                        Manage / Permissions
                      </button>
                    )}

                    <a
                      href={entry.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="ml-auto inline-flex items-center gap-1 text-[10px] text-zinc-400 hover:text-white"
                    >
                      GitHub <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Selection Error Banner */}
      {selectionError && (
        <div
          data-testid="plugins-selection-error"
          className="rounded-xl border border-rose-400/50 bg-rose-500/15 px-3.5 py-2.5 flex items-start justify-between gap-2 text-[11px] text-rose-100"
        >
          <span>{selectionError}</span>
          <button
            type="button"
            onClick={clearPendingPackage}
            className="cursor-pointer rounded p-0.5 hover:bg-white/10"
            title="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Validation & Install/Update Review Card */}
      {pendingZip && (
        <div
          data-testid="plugins-validation-review"
          className="rounded-xl border border-amber-400/55 bg-[#1b0825] p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileArchive className="h-4 w-4 text-amber-300 shrink-0" />
              <span className="font-bold text-white truncate">{pendingZip.fileName}</span>
              <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10px] font-mono-tabular text-zinc-300">
                {(pendingZip.sizeBytes / 1024).toFixed(1)} KB
              </span>
            </div>
            <button
              type="button"
              onClick={clearPendingPackage}
              disabled={validatingZip || installingZip}
              className="cursor-pointer rounded border border-white/20 bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 hover:bg-white/15 disabled:opacity-50"
            >
              Cancel
            </button>
          </div>

          {validatingZip && (
            <div data-testid="plugins-validating-state" className="text-amber-200 font-semibold">
              Validating plugin package...
            </div>
          )}

          {!validatingZip && validationResult && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                    installAllowed
                      ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                      : 'border-rose-400/50 bg-rose-500/20 text-rose-200'
                  }`}
                >
                  {installAllowed ? 'Validation Passed' : 'Validation Failed'}
                </span>
                {validatedManifest && (
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      existingTargetPlugin
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                        : 'border-pink-400/45 bg-pink-500/20 text-pink-200'
                    }`}
                  >
                    {existingTargetPlugin
                      ? `Update Existing (v${existingTargetPlugin.version} → v${validatedManifest.version})`
                      : 'New Installation'}
                  </span>
                )}
              </div>

              {validatedManifest && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-lg border border-white/10 bg-black/35 p-2.5 text-[11px]">
                  <div>
                    <div className="text-[10px] uppercase text-zinc-400">Plugin</div>
                    <div className="font-bold text-white">{validatedManifest.name}</div>
                    <div className="font-mono-tabular text-[10px] text-zinc-400">
                      {validatedManifest.id}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-zinc-400">Version</div>
                    <div className="font-mono-tabular text-white">v{validatedManifest.version}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-zinc-400">Tier</div>
                    <div className="text-white">{formatPluginTierLabel(validatedManifest.tier)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-zinc-400">Compatibility</div>
                    <div className="font-mono-tabular text-white">
                      {formatApiCompatibilityLabel(validatedManifest).label}
                    </div>
                  </div>
                </div>
              )}

              {validatedManifest && unapprovedPermissionsOnInstall.length > 0 && (
                <div
                  data-testid="plugins-new-permissions-notice"
                  className="rounded-lg border border-amber-400/45 bg-amber-500/10 p-2.5 text-[11px] text-amber-100 space-y-1"
                >
                  <div className="font-bold text-amber-300">
                    Permission Review Required ({unapprovedPermissionsOnInstall.length})
                  </div>
                  <p>
                    Newly requested permissions ({unapprovedPermissionsOnInstall.join(', ')}) are{' '}
                    <strong>not granted automatically</strong>. The plugin may remain disabled or
                    blocked until permissions are reviewed.
                  </p>
                </div>
              )}

              {validationResult.errors.length > 0 && (
                <div
                  data-testid="plugins-validation-errors"
                  className="rounded-lg border border-rose-400/50 bg-rose-500/15 p-2.5 text-[11px] text-rose-100 space-y-1"
                >
                  <div className="font-bold uppercase text-[10px] text-rose-300">Errors</div>
                  {validationResult.errors.map((err, idx) => (
                    <div key={idx}>• {err}</div>
                  ))}
                </div>
              )}

              {validationResult.warnings.length > 0 && (
                <div
                  data-testid="plugins-validation-warnings"
                  className="rounded-lg border border-amber-400/45 bg-amber-500/10 p-2.5 text-[11px] text-amber-100 space-y-1"
                >
                  <div className="font-bold uppercase text-[10px] text-amber-300">Warnings</div>
                  {validationResult.warnings.map((w, idx) => (
                    <div key={idx}>• {w}</div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                {installAllowed && (
                  <button
                    type="button"
                    data-testid="plugins-confirm-install-btn"
                    onClick={() => void handleConfirmInstallOrUpdate()}
                    disabled={installingZip || validatingZip}
                    className="cursor-pointer rounded bg-pink-500 px-3 py-1.5 text-[11px] font-black text-white hover:bg-pink-400 disabled:opacity-50 transition"
                  >
                    {installingZip
                      ? existingTargetPlugin
                        ? 'Updating...'
                        : 'Installing...'
                      : existingTargetPlugin
                        ? 'Update Plugin'
                        : 'Install Plugin'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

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

              {/* Lifecycle Actions */}
              {(() => {
                const lifecycleBusy =
                  Boolean(runningLifecycleAction) ||
                  savingSettings ||
                  updatingPermission ||
                  validatingZip ||
                  installingZip ||
                  exportingDiagnostics;

                return (
                  <div
                    data-testid="plugins-lifecycle-section"
                    className="rounded-lg border border-white/10 bg-black/35 p-2.5 space-y-2 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                        Lifecycle Actions
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!activeDetail.enabled ? (
                          <button
                            type="button"
                            data-testid="plugins-enable-btn"
                            disabled={lifecycleBusy}
                            onClick={() => void executeLifecycleAction(activeDetail.id, 'enable')}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-emerald-400/50 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/35 disabled:opacity-50 transition"
                          >
                            <Power className="h-3 w-3" />
                            {runningLifecycleAction === 'enable' ? 'Enabling...' : 'Enable'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            data-testid="plugins-disable-btn"
                            disabled={lifecycleBusy}
                            onClick={() =>
                              setPendingLifecycleAction({
                                pluginId: activeDetail.id,
                                action: 'disable',
                              })
                            }
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-zinc-400/50 bg-zinc-700/35 px-2.5 py-1 text-[10px] font-bold text-zinc-200 hover:bg-zinc-600/45 disabled:opacity-50 transition"
                          >
                            <PowerOff className="h-3 w-3" />
                            {runningLifecycleAction === 'disable' ? 'Disabling...' : 'Disable'}
                          </button>
                        )}

                        {activeDetail.hasRollback && (
                          <button
                            type="button"
                            data-testid="plugins-rollback-btn"
                            disabled={lifecycleBusy}
                            onClick={() =>
                              setPendingLifecycleAction({
                                pluginId: activeDetail.id,
                                action: 'rollback',
                              })
                            }
                            className="inline-flex cursor-pointer items-center gap-1 rounded border border-amber-400/50 bg-amber-500/20 px-2.5 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/35 disabled:opacity-50 transition"
                          >
                            <RotateCcw className="h-3 w-3" />
                            {runningLifecycleAction === 'rollback' ? 'Rolling back...' : 'Rollback'}
                          </button>
                        )}

                        <button
                          type="button"
                          data-testid="plugins-uninstall-btn"
                          disabled={lifecycleBusy}
                          onClick={() =>
                            setPendingLifecycleAction({
                              pluginId: activeDetail.id,
                              action: 'uninstall',
                            })
                          }
                          className="inline-flex cursor-pointer items-center gap-1 rounded border border-rose-400/50 bg-rose-500/20 px-2.5 py-1 text-[10px] font-bold text-rose-200 hover:bg-rose-500/35 disabled:opacity-50 transition"
                        >
                          <Trash2 className="h-3 w-3" />
                          {runningLifecycleAction === 'uninstall' ? 'Uninstalling...' : 'Uninstall'}
                        </button>
                      </div>
                    </div>

                    {pendingLifecycleAction &&
                      pendingLifecycleAction.pluginId === activeDetail.id && (
                        <div
                          data-testid="plugins-lifecycle-confirm"
                          className={`rounded-lg border p-2.5 space-y-2 text-[11px] ${
                            pendingLifecycleAction.action === 'uninstall'
                              ? 'border-rose-400/55 bg-rose-500/15 text-rose-100'
                              : 'border-amber-400/55 bg-amber-500/15 text-amber-100'
                          }`}
                        >
                          <div className="font-bold">
                            {pendingLifecycleAction.action === 'disable' &&
                              `Confirm Disable: ${activeDetail.name}`}
                            {pendingLifecycleAction.action === 'rollback' &&
                              `Confirm Rollback: ${activeDetail.name}`}
                            {pendingLifecycleAction.action === 'uninstall' &&
                              `Confirm Uninstall: ${activeDetail.name}`}
                          </div>
                          <p className="text-zinc-200">
                            {pendingLifecycleAction.action === 'disable' &&
                              'Disabling this plugin will stop its panels, terminate active execution, and revoke active sandbox sessions.'}
                            {pendingLifecycleAction.action === 'rollback' &&
                              'Rolling back will restore the previous installed version of this plugin and restart its lifecycle state.'}
                            {pendingLifecycleAction.action === 'uninstall' &&
                              'Uninstalling will permanently remove all plugin files, settings, and stored plugin data. This action cannot be undone.'}
                          </p>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              disabled={lifecycleBusy}
                              onClick={() => setPendingLifecycleAction(null)}
                              className="cursor-pointer rounded border border-white/20 bg-white/5 px-2.5 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/15 disabled:opacity-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              data-testid="plugins-lifecycle-confirm-btn"
                              disabled={lifecycleBusy}
                              onClick={() =>
                                void executeLifecycleAction(
                                  pendingLifecycleAction.pluginId,
                                  pendingLifecycleAction.action
                                )
                              }
                              className={`cursor-pointer rounded px-2.5 py-1 text-[10px] font-black disabled:opacity-50 transition ${
                                pendingLifecycleAction.action === 'uninstall'
                                  ? 'bg-rose-500 text-white hover:bg-rose-400'
                                  : 'bg-amber-400 text-zinc-950 hover:bg-amber-300'
                              }`}
                            >
                              {runningLifecycleAction
                                ? 'Processing...'
                                : pendingLifecycleAction.action === 'disable'
                                  ? 'Confirm Disable'
                                  : pendingLifecycleAction.action === 'rollback'
                                    ? 'Confirm Rollback'
                                    : 'Confirm Uninstall'}
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                );
              })()}

              {/* Permissions Review & Individual Grant/Revoke */}
              <div
                data-testid="plugins-permissions-section"
                className="space-y-2 rounded-lg border border-white/10 bg-black/35 p-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                    Permissions Review
                  </span>
                  <span className="text-[10px] text-zinc-400">
                    {activeDetail.grantedPermissions.length} granted /{' '}
                    {activeDetail.requestedPermissions.length} requested
                  </span>
                </div>

                {activeDetail.requestedPermissions.length === 0 &&
                activeDetail.grantedPermissions.length === 0 ? (
                  <div className="text-[11px] text-zinc-400">
                    No permissions requested or granted.
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {buildPluginPermissionRows(activeDetail).map((row) => (
                      <div
                        key={row.permission}
                        data-testid={`plugin-perm-row-${row.permission}`}
                        className="rounded border border-white/10 bg-black/30 px-2.5 py-2 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono-tabular font-bold text-zinc-100">
                              {row.permission}
                            </span>
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                                row.requested
                                  ? 'border-pink-400/40 bg-pink-500/15 text-pink-200'
                                  : 'border-zinc-500/40 bg-zinc-700/30 text-zinc-300'
                              }`}
                            >
                              {row.requested ? 'Requested' : 'Not Requested'}
                            </span>
                            {row.granted ? (
                              <span className="inline-flex items-center gap-1 rounded border border-emerald-400/45 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-200">
                                <ShieldCheck className="h-3 w-3" />
                                Granted • Retained
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded border border-amber-400/45 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-200">
                                <ShieldAlert className="h-3 w-3" />
                                Not Granted • Awaiting Review
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            {row.canGrant && (
                              <button
                                type="button"
                                data-testid={`perm-grant-btn-${row.permission}`}
                                disabled={updatingPermission || validatingZip || installingZip}
                                onClick={() =>
                                  setPendingPermissionAction({
                                    pluginId: activeDetail.id,
                                    permission: row.permission,
                                    action: 'grant',
                                  })
                                }
                                className="cursor-pointer rounded border border-emerald-400/50 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/35 disabled:opacity-50 transition"
                              >
                                Grant
                              </button>
                            )}
                            {row.canRevoke && (
                              <button
                                type="button"
                                data-testid={`perm-revoke-btn-${row.permission}`}
                                disabled={updatingPermission || validatingZip || installingZip}
                                onClick={() =>
                                  setPendingPermissionAction({
                                    pluginId: activeDetail.id,
                                    permission: row.permission,
                                    action: 'revoke',
                                  })
                                }
                                className="cursor-pointer rounded border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-200 hover:bg-rose-500/35 disabled:opacity-50 transition"
                              >
                                Revoke
                              </button>
                            )}
                          </div>
                        </div>

                        <p className="text-[11px] text-zinc-300 leading-snug">{row.description}</p>

                        {row.permission === 'network:fetch' &&
                          activeDetail.networkAllowlist &&
                          activeDetail.networkAllowlist.length > 0 && (
                            <div className="text-[10px] text-zinc-300 font-mono-tabular">
                              Allowed hosts: {activeDetail.networkAllowlist.join(', ')}
                            </div>
                          )}
                      </div>
                    ))}
                  </div>
                )}

                {pendingPermissionAction &&
                  pendingPermissionAction.pluginId === activeDetail.id && (
                    <div
                      data-testid="plugins-permission-confirm"
                      className={`rounded-lg border p-2.5 space-y-2 text-[11px] ${
                        pendingPermissionAction.action === 'revoke'
                          ? 'border-rose-400/55 bg-rose-500/15 text-rose-100'
                          : 'border-amber-400/55 bg-amber-500/15 text-amber-100'
                      }`}
                    >
                      <div className="font-bold">
                        {pendingPermissionAction.action === 'grant'
                          ? `Confirm Grant: ${pendingPermissionAction.permission}`
                          : `Confirm Revoke: ${pendingPermissionAction.permission}`}
                      </div>
                      <p className="text-zinc-200">
                        {getPermissionDescription(pendingPermissionAction.permission)}
                      </p>
                      {pendingPermissionAction.action === 'revoke' ? (
                        <p className="text-rose-200">
                          Revoking this permission immediately blocks capability access, invalidates
                          active execution contexts and sandbox sessions, and terminates any running
                          WASM worker for this plugin.
                        </p>
                      ) : (
                        <p className="text-amber-200">
                          Only this single permission will be granted. Granting permissions does not
                          automatically enable a disabled or blocked plugin.
                        </p>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={updatingPermission}
                          onClick={() => setPendingPermissionAction(null)}
                          className="cursor-pointer rounded border border-white/20 bg-white/5 px-2.5 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/15 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          data-testid="plugins-permission-confirm-btn"
                          disabled={updatingPermission}
                          onClick={() => void handleConfirmPermissionChange()}
                          className={`cursor-pointer rounded px-2.5 py-1 text-[10px] font-black disabled:opacity-50 transition ${
                            pendingPermissionAction.action === 'revoke'
                              ? 'bg-rose-500 text-white hover:bg-rose-400'
                              : 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                          }`}
                        >
                          {updatingPermission
                            ? 'Applying...'
                            : pendingPermissionAction.action === 'revoke'
                              ? 'Confirm Revoke'
                              : 'Confirm Grant'}
                        </button>
                      </div>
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
                    {activeDetail.panels.map((panel) => {
                      const fullPanelId = buildRuntimePluginPanelId(activeDetail.id, panel.id);
                      const isPanelEnabled =
                        activeDetail.enabled &&
                        activeDetail.status === 'enabled' &&
                        Boolean(fullPanelId && activeRuntimePanelIds.has(fullPanelId));
                      const isOpeningThis = Boolean(fullPanelId && openingPanelId === fullPanelId);
                      return (
                        <div
                          key={panel.id}
                          className="flex items-center justify-between gap-2 text-[11px] text-zinc-200"
                        >
                          <span className="truncate">
                            {panel.title}{' '}
                            <span className="text-zinc-400 font-mono-tabular">({panel.id})</span>
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] font-mono-tabular text-zinc-400">
                              {panel.defaults.width}×{panel.defaults.height}
                            </span>
                            <button
                              type="button"
                              data-testid={`plugin-open-panel-btn-${panel.id}`}
                              disabled={!isPanelEnabled || isOpeningThis}
                              onClick={async () => {
                                if (!fullPanelId) return;
                                setOpeningPanelId(fullPanelId);
                                setActionFeedback(null);
                                try {
                                  const openRes = await openRuntimePluginPanel({
                                    pluginId: activeDetail.id,
                                    panelSlug: panel.id,
                                    isElectron,
                                    electronOverlay: window.electronOverlay,
                                  });
                                  if (!mountedRef.current) return;
                                  if (!openRes.ok) {
                                    setActionFeedback({
                                      ok: false,
                                      message: openRes.errorMessage || 'Unable to open plugin panel.',
                                    });
                                  }
                                } finally {
                                  if (mountedRef.current) setOpeningPanelId(null);
                                }
                              }}
                              title={
                                isPanelEnabled
                                  ? `Open ${panel.title}`
                                  : 'Enable the plugin to open this panel'
                              }
                              className="inline-flex cursor-pointer items-center gap-1 rounded border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-500/35 disabled:cursor-not-allowed disabled:opacity-40 transition"
                            >
                              <ExternalLink className="h-3 w-3" />
                              {isOpeningThis ? 'Opening...' : 'Open'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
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

              {activeDetail.settingsSchema && activeDetail.settingsSchema.length > 0 && (() => {
                const canEditSettings =
                  activeDetail.enabled &&
                  activeDetail.grantedPermissions.includes('storage:plugin');
                const settingsErrors = validatePluginSettingsDraft(
                  activeDetail.settingsSchema,
                  settingsDraft
                );
                const hasSettingsErrors = Object.keys(settingsErrors).length > 0;
                const isSettingsDirty = arePluginSettingsDirty(
                  activeDetail.settingsSchema,
                  activeDetail.settings,
                  settingsDraft
                );
                const busy =
                  savingSettings || updatingPermission || validatingZip || installingZip;

                return (
                  <div
                    data-testid="plugins-settings-section"
                    className="rounded-lg border border-white/10 bg-black/35 p-2.5 space-y-2.5 text-[11px]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                          Plugin Settings ({activeDetail.settingsSchema.length})
                        </span>
                        {isSettingsDirty && (
                          <span
                            data-testid="plugins-settings-unsaved-badge"
                            className="rounded border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-200"
                          >
                            Unsaved Changes
                          </span>
                        )}
                      </div>
                    </div>

                    {!activeDetail.enabled ? (
                      <div
                        data-testid="plugins-settings-disabled-notice"
                        className="rounded border border-zinc-500/40 bg-zinc-800/40 px-2.5 py-1.5 text-[11px] text-zinc-300"
                      >
                        Plugin must be enabled before editing settings.
                      </div>
                    ) : !activeDetail.grantedPermissions.includes('storage:plugin') ? (
                      <div
                        data-testid="plugins-settings-permission-notice"
                        className="rounded border border-amber-400/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200"
                      >
                        Grant <span className="font-mono-tabular">storage:plugin</span> permission to save settings for this plugin.
                      </div>
                    ) : null}

                    <div className="space-y-2">
                      {activeDetail.settingsSchema.map((def) => {
                        const fieldErr = settingsErrors[def.key];
                        const val = settingsDraft[def.key];
                        const savedVal =
                          activeDetail.settings?.[def.key] !== undefined
                            ? activeDetail.settings[def.key]
                            : def.default;
                        const fieldDirty = val !== savedVal;

                        return (
                          <div
                            key={def.key}
                            data-testid={`plugin-setting-field-${def.key}`}
                            className={`rounded border p-2 space-y-1 ${
                              fieldDirty
                                ? 'border-amber-400/50 bg-[#220a2c]'
                                : 'border-white/10 bg-black/30'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="font-semibold text-zinc-100">
                                {def.label}
                                <span className="ml-1.5 font-mono-tabular text-[10px] text-zinc-400">
                                  ({def.key})
                                </span>
                              </label>
                              {def.type === 'boolean' && (
                                <input
                                  type="checkbox"
                                  data-testid={`plugin-setting-input-${def.key}`}
                                  checked={Boolean(val)}
                                  disabled={!canEditSettings || busy}
                                  onChange={(e) =>
                                    setSettingsDraft((prev) => ({
                                      ...prev,
                                      [def.key]: e.target.checked,
                                    }))
                                  }
                                  className="h-4 w-4 accent-pink-500 cursor-pointer disabled:opacity-50"
                                />
                              )}
                            </div>

                            {def.description && (
                              <p className="text-[10px] text-zinc-400">{def.description}</p>
                            )}

                            {def.type === 'number' && (
                              <div className="flex items-center gap-2">
                                <input
                                  type="number"
                                  data-testid={`plugin-setting-input-${def.key}`}
                                  value={typeof val === 'number' && Number.isFinite(val) ? val : ''}
                                  min={def.min}
                                  max={def.max}
                                  disabled={!canEditSettings || busy}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    const parsed = raw === '' ? Number.NaN : Number(raw);
                                    setSettingsDraft((prev) => ({
                                      ...prev,
                                      [def.key]: parsed,
                                    }));
                                  }}
                                  className="w-36 rounded border border-white/20 bg-black/50 px-2 py-1 font-mono-tabular text-xs text-white focus:border-pink-400 focus:outline-none disabled:opacity-50"
                                />
                                {(def.min !== undefined || def.max !== undefined) && (
                                  <span className="text-[10px] text-zinc-400 font-mono-tabular">
                                    {def.min !== undefined ? `min ${def.min}` : ''}
                                    {def.min !== undefined && def.max !== undefined ? ' • ' : ''}
                                    {def.max !== undefined ? `max ${def.max}` : ''}
                                  </span>
                                )}
                              </div>
                            )}

                            {def.type === 'string' && (
                              <input
                                type="text"
                                data-testid={`plugin-setting-input-${def.key}`}
                                value={typeof val === 'string' ? val : ''}
                                maxLength={240}
                                disabled={!canEditSettings || busy}
                                onChange={(e) =>
                                  setSettingsDraft((prev) => ({
                                    ...prev,
                                    [def.key]: e.target.value,
                                  }))
                                }
                                className="w-full rounded border border-white/20 bg-black/50 px-2 py-1 text-xs text-white focus:border-pink-400 focus:outline-none disabled:opacity-50"
                              />
                            )}

                            {def.type === 'select' && (
                              <select
                                data-testid={`plugin-setting-input-${def.key}`}
                                value={typeof val === 'string' ? val : ''}
                                disabled={!canEditSettings || busy}
                                onChange={(e) =>
                                  setSettingsDraft((prev) => ({
                                    ...prev,
                                    [def.key]: e.target.value,
                                  }))
                                }
                                className="w-full rounded border border-white/20 bg-[#14061b] px-2 py-1 text-xs text-white focus:border-pink-400 focus:outline-none disabled:opacity-50"
                              >
                                {(def.options ?? []).map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            )}

                            {def.type !== 'boolean' &&
                              def.type !== 'number' &&
                              def.type !== 'string' &&
                              def.type !== 'select' && (
                                <div className="text-[10px] text-amber-300">
                                  Unsupported setting type: {def.type}
                                </div>
                              )}

                            {fieldErr && (
                              <div
                                data-testid={`plugin-setting-error-${def.key}`}
                                className="text-[10px] text-rose-300"
                              >
                                {fieldErr}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        data-testid="plugins-settings-cancel-btn"
                        disabled={!isSettingsDirty || busy}
                        onClick={handleCancelSettingsEdit}
                        className="cursor-pointer rounded border border-white/20 bg-white/5 px-2.5 py-1 text-[10px] font-semibold text-zinc-200 hover:bg-white/15 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        data-testid="plugins-settings-save-btn"
                        disabled={!canEditSettings || !isSettingsDirty || hasSettingsErrors || busy}
                        onClick={() => void handleSaveSettings()}
                        className="cursor-pointer rounded bg-pink-500 px-3 py-1 text-[10px] font-black text-white hover:bg-pink-400 disabled:opacity-50 transition"
                      >
                        {savingSettings ? 'Saving...' : 'Save Settings'}
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Read-Only Plugin Logs */}
              <div
                data-testid="plugins-logs-section"
                className="rounded-lg border border-white/10 bg-black/35 p-2.5 space-y-2 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                      Plugin Logs
                    </span>
                    <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[9px] font-mono-tabular text-zinc-300">
                      {pluginLogs.length} / max {MAX_DISPLAYED_PLUGIN_LOGS}
                    </span>
                    {logsTruncated && (
                      <span className="text-[9px] text-amber-300">Showing latest entries</span>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="plugins-logs-refresh-btn"
                    disabled={logsState === 'loading'}
                    onClick={() => void loadPluginLogs(activeDetail.id)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded border border-pink-400/40 bg-pink-500/15 px-2 py-0.5 text-[10px] font-semibold text-pink-200 hover:bg-pink-500/30 disabled:opacity-50 transition"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${logsState === 'loading' ? 'animate-spin' : ''}`}
                    />
                    Refresh Logs
                  </button>
                </div>

                {logsState === 'loading' && (
                  <div data-testid="plugins-logs-loading" className="text-zinc-300 py-2">
                    Loading plugin logs...
                  </div>
                )}

                {logsState === 'error' && (
                  <div
                    data-testid="plugins-logs-error"
                    className="rounded border border-rose-400/45 bg-rose-500/15 px-2.5 py-1.5 text-rose-200"
                  >
                    {logsError || 'Plugin logs are unavailable.'}
                  </div>
                )}

                {logsState !== 'loading' && logsState !== 'error' && pluginLogs.length === 0 && (
                  <div data-testid="plugins-logs-empty" className="text-zinc-400 py-1">
                    No log entries recorded for this plugin.
                  </div>
                )}

                {logsState === 'ready' && pluginLogs.length > 0 && (
                  <div
                    data-testid="plugins-logs-list"
                    className="max-h-48 overflow-y-auto space-y-1 pr-1"
                  >
                    {pluginLogs.map((entry, idx) => {
                      const levelCls =
                        entry.level === 'error'
                          ? 'border-rose-400/45 bg-rose-500/20 text-rose-200'
                          : entry.level === 'warn'
                            ? 'border-amber-400/45 bg-amber-500/20 text-amber-200'
                            : entry.level === 'debug'
                              ? 'border-purple-400/45 bg-purple-500/20 text-purple-200'
                              : 'border-sky-400/40 bg-sky-500/15 text-sky-200';
                      return (
                        <div
                          key={`${entry.tsIso}-${idx}`}
                          className="rounded border border-white/10 bg-black/40 px-2 py-1 space-y-0.5"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-[9px]">
                            <span
                              className={`rounded border px-1 py-0.2 font-bold uppercase ${levelCls}`}
                            >
                              {entry.level}
                            </span>
                            {entry.category && (
                              <span className="rounded border border-white/15 bg-white/5 px-1 py-0.2 font-mono-tabular text-zinc-300">
                                {entry.category}
                              </span>
                            )}
                            <span className="font-mono-tabular text-zinc-400">
                              {entry.tsIso || '—'}
                            </span>
                          </div>
                          <div className="font-mono-tabular text-[11px] text-zinc-200 break-words">
                            {entry.message}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Host-Only Diagnostics & Support Export */}
              <div
                data-testid="plugins-diagnostics-section"
                className="rounded-lg border border-white/10 bg-black/35 p-2.5 space-y-2 text-[11px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                    Support Diagnostics
                  </span>
                  <button
                    type="button"
                    data-testid="plugins-export-diagnostics-btn"
                    disabled={
                      exportingDiagnostics ||
                      savingSettings ||
                      updatingPermission ||
                      validatingZip ||
                      installingZip
                    }
                    onClick={() => void handleExportDiagnostics()}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-amber-400/50 bg-amber-500/20 px-2.5 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/35 disabled:opacity-50 transition"
                  >
                    <Download className="h-3 w-3" />
                    {exportingDiagnostics ? 'Exporting...' : 'Export Diagnostics (.json)'}
                  </button>
                </div>
                <p className="text-[10px] text-zinc-300 leading-snug">
                  Generates a read-only JSON support report containing plugin metadata, lifecycle
                  status, permissions, panel/compute metadata, settings schema, and up to 50 recent
                  sanitized logs. Sensitive values (tokens, credentials, session IDs, private setting
                  values, plugin storage, and source code) are excluded.
                </p>
              </div>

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

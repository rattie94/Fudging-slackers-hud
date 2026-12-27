import React, { useMemo, useState } from 'react';
import { AlertTriangle, Lock, Palette, Pin, PinOff, Puzzle, RefreshCw, X } from 'lucide-react';
import {
  ALLOWED_DECLARATIVE_COMPONENTS,
  MAX_LIST_TABLE_ITEMS,
  type DeclarativeNode,
  type DeclarativePanelDefinition,
} from '../../../shared/declarativePanel';
import { PanelAppearanceBar } from '../components/PanelAppearanceBar';
import { CornerResizeGrip, HudWindowToolbar, useRightClickBar } from '../components/WindowContextMenu';
import {
  getReadableTextShadow,
  hexToRgba,
  isObsBroadcastMode,
  usePanelTheme,
} from '../utils/panelTheme';
import {
  formatBoundValue,
  resolveArrayItems,
  resolveNumericValue,
  resolveTextOrBinding,
  type DeclarativeDataContext,
} from './declarativeBindings';

export type { DeclarativeDataContext } from './declarativeBindings';

function toneClasses(tone?: string): string {
  switch (tone) {
    case 'pink':
      return 'border-pink-400/50 bg-pink-500/20 text-pink-200';
    case 'orange':
      return 'border-amber-400/50 bg-amber-400/20 text-amber-200';
    case 'success':
      return 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200';
    case 'warn':
      return 'border-amber-400/50 bg-amber-500/20 text-amber-200';
    case 'danger':
      return 'border-rose-400/50 bg-rose-500/20 text-rose-200';
    default:
      return 'border-white/20 bg-white/10 text-zinc-200';
  }
}

function statusDotClass(tone?: string, value?: string): string {
  const key = (tone || value || '').toLowerCase();
  switch (key) {
    case 'success':
    case 'ok':
    case 'active':
    case 'online':
    case 'ahead':
      return 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]';
    case 'warn':
    case 'warning':
    case 'orange':
    case 'stale':
      return 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]';
    case 'danger':
    case 'error':
    case 'blocked':
    case 'behind':
      return 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]';
    case 'pink':
      return 'bg-pink-400 shadow-[0_0_8px_rgba(244,114,182,0.8)]';
    default:
      return 'bg-zinc-400';
  }
}

const ALLOWED_SET = new Set<string>(ALLOWED_DECLARATIVE_COMPONENTS);

function renderDeclarativeNode(
  node: DeclarativeNode,
  context: DeclarativeDataContext,
  accentColor: string,
  borderColor: string,
  key: string
): React.ReactNode {
  if (!node || !ALLOWED_SET.has(node.type)) {
    return null;
  }

  switch (node.type) {
    case 'heading': {
      const text = resolveTextOrBinding(node.text, context, '');
      const cls =
        node.level === 1
          ? 'text-base font-black tracking-tight text-white'
          : node.level === 3
            ? 'text-[11px] font-extrabold uppercase tracking-wider text-zinc-300'
            : 'text-sm font-extrabold tracking-tight text-white';
      return (
        <div key={key} className={cls}>
          {text}
        </div>
      );
    }

    case 'text': {
      const text = resolveTextOrBinding(node.text, context, '');
      const toneStyle =
        node.tone === 'pink' || node.tone === 'orange' ? { color: accentColor } : undefined;
      return (
        <div key={key} className="text-xs text-zinc-100" style={toneStyle}>
          {text}
        </div>
      );
    }

    case 'metric': {
      const label = resolveTextOrBinding(node.label, context, '');
      const value = resolveTextOrBinding(node.value, context, '—');
      const unit = node.unit || '';
      const useAccent = node.tone === 'pink' || node.tone === 'orange';
      return (
        <div
          key={key}
          className="rounded-lg border px-2.5 py-2 bg-black/30"
          style={{ borderColor: hexToRgba(borderColor, 0.25) }}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-300/80 truncate">
            {label}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1">
            <span
              className="text-lg font-black font-mono-tabular leading-none"
              style={useAccent ? { color: accentColor } : { color: '#ffffff' }}
            >
              {value}
            </span>
            {unit && <span className="text-[11px] font-semibold text-zinc-300/80">{unit}</span>}
          </div>
        </div>
      );
    }

    case 'metric-group': {
      const children = Array.isArray(node.children) ? node.children : [];
      const cols = children.length === 1 ? 'grid-cols-1' : children.length >= 3 ? 'grid-cols-3' : 'grid-cols-2';
      return (
        <div key={key} className={`grid ${cols} gap-2`}>
          {children.map((child, idx) =>
            renderDeclarativeNode(child, context, accentColor, borderColor, `${key}-${idx}`)
          )}
        </div>
      );
    }

    case 'badge': {
      const text = resolveTextOrBinding(node.text, context, '');
      return (
        <span
          key={key}
          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${toneClasses(
            node.tone
          )}`}
        >
          {text}
        </span>
      );
    }

    case 'progress-bar': {
      const label = node.label ? resolveTextOrBinding(node.label, context, '') : '';
      const rawVal = resolveNumericValue(node.progress, context, 0);
      const max = typeof node.max === 'number' && node.max > 0 ? node.max : 100;
      const pct = Math.max(0, Math.min(100, (rawVal / max) * 100));
      return (
        <div key={key} className="space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-200">
            <span className="truncate">{label}</span>
            <span className="font-mono-tabular text-zinc-300">{pct.toFixed(0)}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-black/50 border border-white/10">
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{ width: `${pct}%`, backgroundColor: accentColor }}
            />
          </div>
        </div>
      );
    }

    case 'card': {
      const title = node.title ? resolveTextOrBinding(node.title, context, '') : '';
      const children = Array.isArray(node.children) ? node.children : [];
      return (
        <div
          key={key}
          className="rounded-xl border p-2.5 bg-black/25 space-y-2"
          style={{ borderColor: hexToRgba(borderColor, 0.3) }}
        >
          {title && (
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-200">
              {title}
            </div>
          )}
          <div className="space-y-2">
            {children.map((child, idx) =>
              renderDeclarativeNode(child, context, accentColor, borderColor, `${key}-${idx}`)
            )}
          </div>
        </div>
      );
    }

    case 'list': {
      const cap = Math.min(MAX_LIST_TABLE_ITEMS, Math.max(1, node.maxItems ?? MAX_LIST_TABLE_ITEMS));
      const items = resolveArrayItems(node.itemsBind, context, cap);
      const labelKey = node.itemLabelKey || 'name';
      const valueKey = node.itemValueKey || 'value';
      if (items.length === 0) {
        return (
          <div key={key} className="text-[11px] text-zinc-400 italic">
            No items
          </div>
        );
      }
      return (
        <div key={key} className="divide-y divide-white/10 rounded-lg border border-white/10 bg-black/25">
          {items.map((item, idx) => {
            if (item && typeof item === 'object' && !Array.isArray(item)) {
              const rec = item as Record<string, unknown>;
              const left = formatBoundValue(rec[labelKey], `#${idx + 1}`);
              const right = rec[valueKey] !== undefined ? formatBoundValue(rec[valueKey], '') : '';
              return (
                <div key={`${key}-row-${idx}`} className="flex items-center justify-between px-2.5 py-1.5 text-xs">
                  <span className="truncate text-zinc-100 font-medium">{left}</span>
                  {right && <span className="font-mono-tabular text-zinc-300 ml-2 shrink-0">{right}</span>}
                </div>
              );
            }
            return (
              <div key={`${key}-row-${idx}`} className="px-2.5 py-1.5 text-xs text-zinc-100 truncate">
                {formatBoundValue(item, '')}
              </div>
            );
          })}
        </div>
      );
    }

    case 'divider':
      return <hr key={key} className="border-t border-white/15 my-1" />;

    case 'table': {
      const columns = Array.isArray(node.columns) ? node.columns.slice(0, 6) : [];
      const cap = Math.min(MAX_LIST_TABLE_ITEMS, Math.max(1, node.maxItems ?? MAX_LIST_TABLE_ITEMS));
      const rows = resolveArrayItems(node.itemsBind, context, cap);
      if (rows.length === 0) {
        return (
          <div key={key} className="text-[11px] text-zinc-400 italic">
            No rows
          </div>
        );
      }
      return (
        <div key={key} className="overflow-hidden rounded-lg border border-white/10 bg-black/25">
          <table className="w-full text-left border-collapse">
            {columns.length > 0 && (
              <thead>
                <tr className="border-b border-white/10 bg-white/5 text-[10px] uppercase tracking-wider text-zinc-300">
                  {columns.map((col, idx) => (
                    <th key={`${key}-th-${idx}`} className="px-2 py-1 font-bold">
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody className="divide-y divide-white/10 text-xs">
              {rows.map((row, rIdx) => {
                const rec = row && typeof row === 'object' ? (row as Record<string, unknown>) : {};
                return (
                  <tr key={`${key}-tr-${rIdx}`}>
                    {columns.map((col, cIdx) => (
                      <td key={`${key}-td-${rIdx}-${cIdx}`} className="px-2 py-1 font-mono-tabular text-zinc-100 truncate">
                        {formatBoundValue(rec[col.key], '—')}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    case 'status': {
      const label = resolveTextOrBinding(node.label, context, '');
      const value = resolveTextOrBinding(node.value, context, 'idle');
      return (
        <div key={key} className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass(node.tone, value)}`} />
            <span className="truncate font-semibold text-zinc-100">{label}</span>
          </div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-300 shrink-0">
            {value}
          </span>
        </div>
      );
    }

    case 'chart': {
      const cap = Math.min(MAX_LIST_TABLE_ITEMS, Math.max(1, node.maxItems ?? MAX_LIST_TABLE_ITEMS));
      const rawItems = resolveArrayItems(node.seriesBind, context, cap);
      const valKey = node.valueKey || 'value';
      const nums = rawItems
        .map((v) => {
          if (typeof v === 'number' && Number.isFinite(v)) return v;
          if (v && typeof v === 'object' && typeof (v as Record<string, unknown>)[valKey] === 'number') {
            return (v as Record<string, unknown>)[valKey] as number;
          }
          return null;
        })
        .filter((v): v is number => v !== null && Number.isFinite(v));

      const chartTitle = node.title ? resolveTextOrBinding(node.title, context, '') : '';
      if (nums.length === 0) {
        return (
          <div key={key} className="text-[11px] text-zinc-400 italic">
            No chart data
          </div>
        );
      }

      const maxVal = Math.max(...nums, 1);
      if (node.chartType === 'sparkline') {
        const w = 220;
        const h = 44;
        const minVal = Math.min(...nums);
        const span = Math.max(maxVal - minVal, 1);
        const points = nums
          .map((n, i) => {
            const x = nums.length === 1 ? w / 2 : (i / (nums.length - 1)) * w;
            const y = h - 4 - ((n - minVal) / span) * (h - 8);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ');
        return (
          <div key={key} className="rounded-lg border border-white/10 bg-black/30 p-2">
            {chartTitle && (
              <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-300">
                {chartTitle}
              </div>
            )}
            <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-11 overflow-visible">
              <polyline
                fill="none"
                stroke={accentColor}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={points}
              />
            </svg>
          </div>
        );
      }

      return (
        <div key={key} className="rounded-lg border border-white/10 bg-black/30 p-2 space-y-1.5">
          {chartTitle && (
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-300">
              {chartTitle}
            </div>
          )}
          <div className="flex items-end gap-1 h-12">
            {nums.map((n, idx) => {
              const pct = Math.max(8, Math.round((n / maxVal) * 100));
              return (
                <div
                  key={`${key}-bar-${idx}`}
                  className="flex-1 rounded-t"
                  style={{ height: `${pct}%`, backgroundColor: accentColor, opacity: 0.85 }}
                  title={String(n)}
                />
              );
            })}
          </div>
        </div>
      );
    }

    default:
      return null;
  }
}

export interface DeclarativePanelRendererProps {
  panelId: string;
  title: string;
  definition: DeclarativePanelDefinition | null;
  dataContext: DeclarativeDataContext;
  loading?: boolean;
  error?: string | null;
  permissionDenied?: boolean;
  standaloneWindow?: boolean;
  onRefresh?: () => Promise<void>;
  onClose?: () => void;
}

export const DeclarativePanelRenderer: React.FC<DeclarativePanelRendererProps> = ({
  panelId,
  title,
  definition,
  dataContext,
  loading = false,
  error = null,
  permissionDenied = false,
  standaloneWindow = false,
  onRefresh,
  onClose,
}) => {
  const [alwaysOnTop, setAlwaysOnTop] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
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

  const renderedBody = useMemo(() => {
    if (!definition?.root) return null;
    return renderDeclarativeNode(
      definition.root,
      dataContext,
      theme.accentColor,
      theme.borderColor,
      `${panelId}-root`
    );
  }, [definition, dataContext, theme.accentColor, theme.borderColor, panelId]);

  const handleToggleTop = async () => {
    if (!window.electronOverlay?.setAlwaysOnTop) return;
    const next = await window.electronOverlay.setAlwaysOnTop(!alwaysOnTop);
    setAlwaysOnTop(next);
  };

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div
      onContextMenu={onContextMenu}
      onClick={onWindowClick}
      className={`relative flex flex-col rounded-2xl border backdrop-blur-md text-white select-none overflow-hidden ${
        standaloneWindow ? 'h-screen w-full' : 'w-full'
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
          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-zinc-300">
            Plugin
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
            {onRefresh && (
              <button
                type="button"
                onClick={handleRefresh}
                className="rounded p-1 text-zinc-300 hover:bg-white/10 hover:text-white transition"
                title="Refresh plugin panel"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            )}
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
                onClick={onClose}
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
          onRefresh={onRefresh ? handleRefresh : undefined}
          refreshing={refreshing}
          standaloneWindow={standaloneWindow}
          onClose={onClose}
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

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {permissionDenied ? (
          <div className="flex items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-500/15 p-3 text-xs text-amber-200">
            <Lock className="h-4 w-4 shrink-0" />
            <span>Permission denied or revoked for this plugin panel.</span>
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 rounded-lg border border-rose-400/40 bg-rose-500/15 p-3 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{definition?.errorText || error}</span>
          </div>
        ) : loading && !definition ? (
          <div className="text-xs text-zinc-400">Loading plugin panel...</div>
        ) : !definition ? (
          <div className="text-xs text-zinc-400">Plugin panel is unavailable or disabled.</div>
        ) : renderedBody ? (
          renderedBody
        ) : (
          <div className="text-xs text-zinc-400">{definition.emptyText || 'No declarative components configured.'}</div>
        )}
      </div>

      {standaloneWindow && !isObs && (
        <CornerResizeGrip standaloneWindow={standaloneWindow} minWidth={160} minHeight={120} />
      )}
    </div>
  );
};

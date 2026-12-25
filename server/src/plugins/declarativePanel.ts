export const DECLARATIVE_SCHEMA_VERSION = 1;
export const MAX_NESTING_DEPTH = 6;
export const MAX_COMPONENT_COUNT = 64;
export const MAX_TEXT_LENGTH = 240;
export const MAX_LIST_TABLE_ITEMS = 25;
export const MAX_DATA_BINDINGS = 32;
export const MIN_REFRESH_MS = 250; // max 4 Hz
export const MAX_REFRESH_MS = 60_000;

export const ALLOWED_DECLARATIVE_COMPONENTS = [
  'text',
  'heading',
  'metric',
  'metric-group',
  'badge',
  'progress-bar',
  'card',
  'list',
  'divider',
  'table',
  'status',
  'chart',
] as const;

export type DeclarativeComponentType = (typeof ALLOWED_DECLARATIVE_COMPONENTS)[number];

export type DeclarativeChartType = 'bar' | 'sparkline';

export const ALLOWED_BINDING_PREFIXES = [
  'watching.',
  'nearby',
  'route.',
  'segments.',
  'settings.',
] as const;

const BINDING_PATH_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+){0,4}$/;
const UNSAFE_HTML_RE = /<\s*\/?\s*(script|iframe|object|embed|svg|style|link|meta|img|on\w+\s*=)/i;

export interface DeclarativeBindingValue {
  bind: string;
  fallback?: string | number | boolean;
  unit?: string;
  format?: 'number' | 'integer' | 'decimal1' | 'decimal2' | 'duration_ms' | 'percent';
}

export type DeclarativeTextOrBinding = string | DeclarativeBindingValue;

export interface DeclarativeTableColumn {
  key: string;
  label: string;
}

export interface DeclarativeNode {
  type: DeclarativeComponentType;
  id?: string;
  title?: DeclarativeTextOrBinding;
  text?: DeclarativeTextOrBinding;
  label?: DeclarativeTextOrBinding;
  value?: DeclarativeTextOrBinding;
  unit?: string;
  tone?: 'neutral' | 'pink' | 'orange' | 'success' | 'warn' | 'danger';
  level?: 1 | 2 | 3;
  progress?: number | DeclarativeBindingValue;
  max?: number;
  itemsBind?: string;
  itemLabelKey?: string;
  itemValueKey?: string;
  maxItems?: number;
  columns?: DeclarativeTableColumn[];
  chartType?: DeclarativeChartType;
  seriesBind?: string;
  valueKey?: string;
  children?: DeclarativeNode[];
}

export interface DeclarativePanelDefinition {
  schemaVersion: 1;
  id: string;
  title: string;
  description?: string;
  refreshMs?: number;
  emptyText?: string;
  loadingText?: string;
  errorText?: string;
  root: DeclarativeNode;
}

export interface DeclarativeValidationResult {
  valid: boolean;
  errors: string[];
  definition?: DeclarativePanelDefinition;
}

const ALLOWED_PROPS_BY_TYPE: Record<DeclarativeComponentType, ReadonlySet<string>> = {
  text: new Set(['type', 'id', 'text', 'tone']),
  heading: new Set(['type', 'id', 'text', 'level', 'tone']),
  metric: new Set(['type', 'id', 'label', 'value', 'unit', 'tone']),
  'metric-group': new Set(['type', 'id', 'children']),
  badge: new Set(['type', 'id', 'text', 'tone']),
  'progress-bar': new Set(['type', 'id', 'label', 'progress', 'max', 'tone']),
  card: new Set(['type', 'id', 'title', 'children']),
  list: new Set(['type', 'id', 'itemsBind', 'itemLabelKey', 'itemValueKey', 'maxItems']),
  divider: new Set(['type', 'id']),
  table: new Set(['type', 'id', 'itemsBind', 'columns', 'maxItems']),
  status: new Set(['type', 'id', 'label', 'value', 'tone']),
  chart: new Set(['type', 'id', 'title', 'chartType', 'seriesBind', 'valueKey', 'maxItems', 'tone']),
};

const VALID_TONES = new Set(['neutral', 'pink', 'orange', 'success', 'warn', 'danger']);
const VALID_FORMATS = new Set(['number', 'integer', 'decimal1', 'decimal2', 'duration_ms', 'percent']);

export function isValidDataBindingPath(pathStr: unknown): pathStr is string {
  if (typeof pathStr !== 'string') return false;
  if (!BINDING_PATH_RE.test(pathStr)) return false;
  return ALLOWED_BINDING_PREFIXES.some((prefix) =>
    prefix.endsWith('.') ? pathStr.startsWith(prefix) : pathStr === prefix || pathStr.startsWith(`${prefix}.`)
  );
}

function isSafeString(val: unknown, maxLen = MAX_TEXT_LENGTH): val is string {
  if (typeof val !== 'string') return false;
  if (val.length > maxLen) return false;
  if (UNSAFE_HTML_RE.test(val)) return false;
  return true;
}

function validateTextOrBinding(
  val: unknown,
  pathLabel: string,
  errors: string[],
  bindingCounter: { count: number }
): void {
  if (typeof val === 'string') {
    if (!isSafeString(val)) {
      errors.push(`${pathLabel} exceeds ${MAX_TEXT_LENGTH} chars or contains unsafe markup`);
    }
    return;
  }
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    errors.push(`${pathLabel} must be a string or binding object`);
    return;
  }
  const b = val as Record<string, unknown>;
  const allowedBindingKeys = new Set(['bind', 'fallback', 'unit', 'format']);
  for (const k of Object.keys(b)) {
    if (!allowedBindingKeys.has(k)) {
      errors.push(`${pathLabel} contains unknown binding property "${k}"`);
    }
  }
  if (!isValidDataBindingPath(b.bind)) {
    errors.push(`${pathLabel}.bind "${String(b.bind)}" is not an approved data binding path`);
  } else {
    bindingCounter.count += 1;
  }
  if (b.fallback !== undefined) {
    if (
      typeof b.fallback !== 'string' &&
      typeof b.fallback !== 'number' &&
      typeof b.fallback !== 'boolean'
    ) {
      errors.push(`${pathLabel}.fallback must be string, number, or boolean`);
    } else if (typeof b.fallback === 'string' && !isSafeString(b.fallback)) {
      errors.push(`${pathLabel}.fallback is too long or unsafe`);
    }
  }
  if (b.unit !== undefined && !isSafeString(b.unit, 24)) {
    errors.push(`${pathLabel}.unit must be a short safe string`);
  }
  if (b.format !== undefined && (typeof b.format !== 'string' || !VALID_FORMATS.has(b.format))) {
    errors.push(`${pathLabel}.format is invalid`);
  }
}

export function validateDeclarativePanelDefinition(raw: unknown): DeclarativeValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Declarative panel definition must be a JSON object'] };
  }

  const def = raw as Record<string, unknown>;
  const allowedTop = new Set([
    'schemaVersion',
    'id',
    'title',
    'description',
    'refreshMs',
    'emptyText',
    'loadingText',
    'errorText',
    'root',
  ]);
  for (const k of Object.keys(def)) {
    if (!allowedTop.has(k)) {
      errors.push(`Unknown top-level property "${k}"`);
    }
  }

  if (def.schemaVersion !== DECLARATIVE_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${DECLARATIVE_SCHEMA_VERSION}`);
  }
  if (typeof def.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(def.id)) {
    errors.push('id must be a valid lowercase panel slug');
  }
  if (!isSafeString(def.title, 80) || !def.title.trim()) {
    errors.push('title is required and must be <= 80 safe chars');
  }
  if (def.description !== undefined && !isSafeString(def.description, MAX_TEXT_LENGTH)) {
    errors.push(`description must be <= ${MAX_TEXT_LENGTH} safe chars`);
  }
  if (def.refreshMs !== undefined) {
    if (
      typeof def.refreshMs !== 'number' ||
      !Number.isFinite(def.refreshMs) ||
      def.refreshMs < MIN_REFRESH_MS ||
      def.refreshMs > MAX_REFRESH_MS
    ) {
      errors.push(`refreshMs must be between ${MIN_REFRESH_MS} and ${MAX_REFRESH_MS}`);
    }
  }
  for (const stateKey of ['emptyText', 'loadingText', 'errorText'] as const) {
    if (def[stateKey] !== undefined && !isSafeString(def[stateKey], MAX_TEXT_LENGTH)) {
      errors.push(`${stateKey} must be <= ${MAX_TEXT_LENGTH} safe chars`);
    }
  }

  const componentCounter = { count: 0 };
  const bindingCounter = { count: 0 };

  const visit = (nodeRaw: unknown, depth: number, pathLabel: string) => {
    if (depth > MAX_NESTING_DEPTH) {
      errors.push(`${pathLabel} exceeds maximum nesting depth (${MAX_NESTING_DEPTH})`);
      return;
    }
    componentCounter.count += 1;
    if (componentCounter.count > MAX_COMPONENT_COUNT) {
      errors.push(`Component tree exceeds maximum count (${MAX_COMPONENT_COUNT})`);
      return;
    }
    if (!nodeRaw || typeof nodeRaw !== 'object' || Array.isArray(nodeRaw)) {
      errors.push(`${pathLabel} must be an object`);
      return;
    }

    const n = nodeRaw as Record<string, unknown>;
    if (
      typeof n.type !== 'string' ||
      !ALLOWED_DECLARATIVE_COMPONENTS.includes(n.type as DeclarativeComponentType)
    ) {
      errors.push(`${pathLabel}.type "${String(n.type)}" is not an approved component type`);
      return;
    }

    const compType = n.type as DeclarativeComponentType;
    const allowedProps = ALLOWED_PROPS_BY_TYPE[compType];
    for (const k of Object.keys(n)) {
      if (!allowedProps.has(k)) {
        errors.push(`${pathLabel} (${compType}) contains unsupported property "${k}"`);
      }
    }

    if (n.id !== undefined && (typeof n.id !== 'string' || !/^[a-zA-Z0-9_-]{1,48}$/.test(n.id))) {
      errors.push(`${pathLabel}.id is invalid`);
    }
    if (n.tone !== undefined && (typeof n.tone !== 'string' || !VALID_TONES.has(n.tone))) {
      errors.push(`${pathLabel}.tone is invalid`);
    }
    if (n.unit !== undefined && !isSafeString(n.unit, 24)) {
      errors.push(`${pathLabel}.unit is invalid`);
    }

    if (compType === 'text' || compType === 'badge') {
      validateTextOrBinding(n.text, `${pathLabel}.text`, errors, bindingCounter);
    } else if (compType === 'heading') {
      validateTextOrBinding(n.text, `${pathLabel}.text`, errors, bindingCounter);
      if (n.level !== undefined && n.level !== 1 && n.level !== 2 && n.level !== 3) {
        errors.push(`${pathLabel}.level must be 1, 2, or 3`);
      }
    } else if (compType === 'metric' || compType === 'status') {
      validateTextOrBinding(n.label, `${pathLabel}.label`, errors, bindingCounter);
      validateTextOrBinding(n.value, `${pathLabel}.value`, errors, bindingCounter);
    } else if (compType === 'progress-bar') {
      if (n.label !== undefined) {
        validateTextOrBinding(n.label, `${pathLabel}.label`, errors, bindingCounter);
      }
      if (typeof n.progress === 'number') {
        if (!Number.isFinite(n.progress) || n.progress < 0) {
          errors.push(`${pathLabel}.progress must be >= 0`);
        }
      } else {
        validateTextOrBinding(n.progress, `${pathLabel}.progress`, errors, bindingCounter);
      }
      if (n.max !== undefined && (typeof n.max !== 'number' || !Number.isFinite(n.max) || n.max <= 0)) {
        errors.push(`${pathLabel}.max must be > 0`);
      }
    } else if (compType === 'card') {
      if (n.title !== undefined) {
        validateTextOrBinding(n.title, `${pathLabel}.title`, errors, bindingCounter);
      }
    } else if (compType === 'list') {
      if (!isValidDataBindingPath(n.itemsBind)) {
        errors.push(`${pathLabel}.itemsBind is not an approved binding path`);
      } else {
        bindingCounter.count += 1;
      }
      if (n.itemLabelKey !== undefined && !isSafeString(n.itemLabelKey, 48)) {
        errors.push(`${pathLabel}.itemLabelKey is invalid`);
      }
      if (n.itemValueKey !== undefined && !isSafeString(n.itemValueKey, 48)) {
        errors.push(`${pathLabel}.itemValueKey is invalid`);
      }
      if (
        n.maxItems !== undefined &&
        (typeof n.maxItems !== 'number' || n.maxItems < 1 || n.maxItems > MAX_LIST_TABLE_ITEMS)
      ) {
        errors.push(`${pathLabel}.maxItems must be between 1 and ${MAX_LIST_TABLE_ITEMS}`);
      }
    } else if (compType === 'table') {
      if (!isValidDataBindingPath(n.itemsBind)) {
        errors.push(`${pathLabel}.itemsBind is not an approved binding path`);
      } else {
        bindingCounter.count += 1;
      }
      if (!Array.isArray(n.columns) || n.columns.length === 0 || n.columns.length > 8) {
        errors.push(`${pathLabel}.columns must have 1-8 columns`);
      } else {
        for (let ci = 0; ci < n.columns.length; ci++) {
          const col = n.columns[ci] as Record<string, unknown>;
          if (
            !col ||
            typeof col !== 'object' ||
            typeof col.key !== 'string' ||
            !/^[a-zA-Z0-9_]{1,40}$/.test(col.key) ||
            !isSafeString(col.label, 40)
          ) {
            errors.push(`${pathLabel}.columns[${ci}] is invalid`);
          }
        }
      }
      if (
        n.maxItems !== undefined &&
        (typeof n.maxItems !== 'number' || n.maxItems < 1 || n.maxItems > MAX_LIST_TABLE_ITEMS)
      ) {
        errors.push(`${pathLabel}.maxItems must be between 1 and ${MAX_LIST_TABLE_ITEMS}`);
      }
    } else if (compType === 'chart') {
      if (n.title !== undefined) {
        validateTextOrBinding(n.title, `${pathLabel}.title`, errors, bindingCounter);
      }
      if (n.chartType !== 'bar' && n.chartType !== 'sparkline') {
        errors.push(`${pathLabel}.chartType must be "bar" or "sparkline"`);
      }
      if (!isValidDataBindingPath(n.seriesBind)) {
        errors.push(`${pathLabel}.seriesBind is not an approved binding path`);
      } else {
        bindingCounter.count += 1;
      }
      if (n.valueKey !== undefined && (typeof n.valueKey !== 'string' || !/^[a-zA-Z0-9_]{1,40}$/.test(n.valueKey))) {
        errors.push(`${pathLabel}.valueKey is invalid`);
      }
      if (
        n.maxItems !== undefined &&
        (typeof n.maxItems !== 'number' || n.maxItems < 1 || n.maxItems > MAX_LIST_TABLE_ITEMS)
      ) {
        errors.push(`${pathLabel}.maxItems must be between 1 and ${MAX_LIST_TABLE_ITEMS}`);
      }
    }

    if (n.children !== undefined) {
      if (!Array.isArray(n.children)) {
        errors.push(`${pathLabel}.children must be an array`);
      } else {
        n.children.forEach((child, idx) => visit(child, depth + 1, `${pathLabel}.children[${idx}]`));
      }
    }
  };

  if (!def.root) {
    errors.push('root component is required');
  } else {
    visit(def.root, 1, 'root');
  }

  if (bindingCounter.count > MAX_DATA_BINDINGS) {
    errors.push(`Total data bindings (${bindingCounter.count}) exceed maximum (${MAX_DATA_BINDINGS})`);
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }
  return {
    valid: true,
    errors: [],
    definition: raw as DeclarativePanelDefinition,
  };
}

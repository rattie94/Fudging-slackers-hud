export type PluginTier = 'declarative' | 'sandboxed-ui' | 'worker' | 'trusted-desktop';

export type PluginPlatform = 'windows' | 'macos' | 'linux' | 'android' | 'web';

export type PluginPermission =
  | 'telemetry:watching'
  | 'telemetry:nearby'
  | 'telemetry:route'
  | 'telemetry:segments'
  | 'telemetry:event'
  | 'telemetry:pen_entrants'
  | 'telemetry:groups'
  | 'telemetry:race_history'
  | 'squad:sync'
  | 'storage:plugin'
  | 'alerts:emit'
  | 'network:fetch'
  | 'ws:subscribe'
  | 'hardware:desktop'
  | 'audio:control';

export interface PluginPanelDefaults {
  title: string;
  width: number;
  height: number;
  minW: number;
  minH: number;
  transparent?: boolean;
}

export interface PluginPanelDefinition {
  id: string;
  title: string;
  dockLabel: string;
  category?: 'Mod' | 'Peloton' | 'Route' | 'Social' | 'Team' | 'Chase' | 'Core';
  entry: string;
  defaults: PluginPanelDefaults;
}

export interface PluginSettingOption {
  label: string;
  value: string;
}

export interface PluginSettingDefinition {
  key: string;
  type: 'boolean' | 'number' | 'string' | 'select';
  label: string;
  description?: string;
  default: boolean | number | string;
  min?: number;
  max?: number;
  options?: PluginSettingOption[];
}

export interface PluginComputeDefinition {
  entry: string;
  exportName?: string;
}

export interface PluginIntegrity {
  sha256?: string | null;
  signature?: string | null;
}

export interface PluginManifestV2 {
  manifestVersion: 2;
  id: string;
  name: string;
  description: string;
  version: string;
  apiVersion: string;
  author: string;
  tier: PluginTier;
  platforms: PluginPlatform[];
  /**
   * Permissions are declarations/requests only.
   * They are NEVER granted automatically by manifest validation.
   */
  permissions: PluginPermission[];
  networkAllowlist?: string[];
  dependencies?: Record<string, string>;
  panels: PluginPanelDefinition[];
  compute?: PluginComputeDefinition;
  settings: PluginSettingDefinition[];
  integrity?: PluginIntegrity;
}

export interface PluginValidationResult {
  valid: boolean;
  errors: string[];
  manifest?: PluginManifestV2;
}

export const SUPPORTED_PLUGIN_TIERS: readonly PluginTier[] = [
  'declarative',
  'sandboxed-ui',
  'worker',
  'trusted-desktop',
];

export const SUPPORTED_PLUGIN_PLATFORMS: readonly PluginPlatform[] = [
  'windows',
  'macos',
  'linux',
  'android',
  'web',
];

export const VALID_PLUGIN_PERMISSIONS: readonly PluginPermission[] = [
  'telemetry:watching',
  'telemetry:nearby',
  'telemetry:route',
  'telemetry:segments',
  'telemetry:event',
  'telemetry:pen_entrants',
  'telemetry:groups',
  'telemetry:race_history',
  'squad:sync',
  'storage:plugin',
  'alerts:emit',
  'network:fetch',
  'ws:subscribe',
  'hardware:desktop',
  'audio:control',
];

const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/;
const PANEL_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const SEMVER_RANGE_RE =
  /^(\^|~|>=|<=|>|<|=)?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const SETTING_KEY_RE = /^[a-zA-Z_][a-zA-Z0-9_-]{0,47}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;

export function isValidPluginId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  if (!PLUGIN_ID_RE.test(id)) return false;
  if (id.includes('..')) return false;
  return true;
}

export function isSafeRelativeEntryPath(entry: unknown): entry is string {
  if (typeof entry !== 'string') return false;
  const trimmed = entry.trim();
  if (!trimmed || trimmed !== entry) return false;
  if (trimmed.includes('\0') || trimmed.includes('\\')) return false;
  if (trimmed.startsWith('/') || trimmed.startsWith('~')) return false;
  if (/^[a-zA-Z]:/.test(trimmed) || trimmed.includes('://')) return false;
  const segments = trimmed.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return false;
  return true;
}

function isPositiveFinite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

export function validatePluginManifestV2(raw: unknown): PluginValidationResult {
  const errors: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['Manifest must be a JSON object'] };
  }

  const m = raw as Record<string, unknown>;

  if (m.manifestVersion !== 2) {
    errors.push('manifestVersion must be 2');
  }
  if (!isValidPluginId(m.id)) {
    errors.push('id must be a valid lowercase plugin identifier (3-64 chars, no "..")');
  }
  if (typeof m.name !== 'string' || !m.name.trim()) {
    errors.push('name is required');
  }
  if (typeof m.description !== 'string' || !m.description.trim()) {
    errors.push('description is required');
  }
  if (typeof m.author !== 'string' || !m.author.trim()) {
    errors.push('author is required');
  }
  if (typeof m.version !== 'string' || !SEMVER_RE.test(m.version)) {
    errors.push('version must be a valid semantic version (e.g. 1.0.0)');
  }
  if (typeof m.apiVersion !== 'string' || !SEMVER_RANGE_RE.test(m.apiVersion)) {
    errors.push('apiVersion must be a valid semantic version or range (e.g. ^2.0.0)');
  }
  if (typeof m.tier !== 'string' || !SUPPORTED_PLUGIN_TIERS.includes(m.tier as PluginTier)) {
    errors.push(`tier must be one of: ${SUPPORTED_PLUGIN_TIERS.join(', ')}`);
  }

  if (!Array.isArray(m.platforms) || m.platforms.length === 0) {
    errors.push('platforms must be a non-empty array');
  } else {
    for (const p of m.platforms) {
      if (typeof p !== 'string' || !SUPPORTED_PLUGIN_PLATFORMS.includes(p as PluginPlatform)) {
        errors.push(`unsupported platform: ${String(p)}`);
      }
    }
  }

  if (!Array.isArray(m.permissions)) {
    errors.push('permissions must be an array');
  } else {
    for (const perm of m.permissions) {
      if (typeof perm !== 'string' || !VALID_PLUGIN_PERMISSIONS.includes(perm as PluginPermission)) {
        errors.push(`invalid permission: ${String(perm)}`);
      }
    }
  }

  if (m.networkAllowlist !== undefined) {
    if (!Array.isArray(m.networkAllowlist)) {
      errors.push('networkAllowlist must be an array when provided');
    } else {
      for (const entry of m.networkAllowlist) {
        if (typeof entry !== 'string') {
          errors.push('networkAllowlist entries must be strings');
          continue;
        }
        try {
          const parsed = new URL(entry);
          if (parsed.protocol !== 'https:') {
            errors.push(`networkAllowlist entry must use https:// (${entry})`);
          }
        } catch {
          errors.push(`invalid networkAllowlist URL: ${entry}`);
        }
      }
    }
  }

  if (m.dependencies !== undefined) {
    if (!m.dependencies || typeof m.dependencies !== 'object' || Array.isArray(m.dependencies)) {
      errors.push('dependencies must be an object map when provided');
    } else {
      for (const [depId, depVer] of Object.entries(m.dependencies as Record<string, unknown>)) {
        if (!isValidPluginId(depId)) {
          errors.push(`invalid dependency plugin id: ${depId}`);
        }
        if (typeof depVer !== 'string' || !SEMVER_RANGE_RE.test(depVer)) {
          errors.push(`invalid dependency version range for ${depId}: ${String(depVer)}`);
        }
      }
    }
  }

  if (!Array.isArray(m.panels)) {
    errors.push('panels must be an array');
  } else {
    const seenPanelIds = new Set<string>();
    m.panels.forEach((rawPanel, idx) => {
      if (!rawPanel || typeof rawPanel !== 'object' || Array.isArray(rawPanel)) {
        errors.push(`panels[${idx}] must be an object`);
        return;
      }
      const p = rawPanel as Record<string, unknown>;
      if (typeof p.id !== 'string' || !PANEL_SLUG_RE.test(p.id)) {
        errors.push(`panels[${idx}].id must be a valid lowercase panel slug`);
      } else if (seenPanelIds.has(p.id)) {
        errors.push(`duplicate panel id in manifest: ${p.id}`);
      } else {
        seenPanelIds.add(p.id);
      }

      if (typeof p.title !== 'string' || !p.title.trim()) {
        errors.push(`panels[${idx}].title is required`);
      }
      if (typeof p.dockLabel !== 'string' || !p.dockLabel.trim()) {
        errors.push(`panels[${idx}].dockLabel is required`);
      }
      if (!isSafeRelativeEntryPath(p.entry)) {
        errors.push(`panels[${idx}].entry must be a safe relative path`);
      }

      if (!p.defaults || typeof p.defaults !== 'object' || Array.isArray(p.defaults)) {
        errors.push(`panels[${idx}].defaults is required`);
      } else {
        const d = p.defaults as Record<string, unknown>;
        if (typeof d.title !== 'string' || !d.title.trim()) {
          errors.push(`panels[${idx}].defaults.title is required`);
        }
        if (
          !isPositiveFinite(d.width) ||
          !isPositiveFinite(d.height) ||
          !isPositiveFinite(d.minW) ||
          !isPositiveFinite(d.minH)
        ) {
          errors.push(`panels[${idx}].defaults dimensions (width, height, minW, minH) must be positive numbers`);
        } else if (d.minW > d.width || d.minH > d.height) {
          errors.push(`panels[${idx}].defaults minW/minH cannot exceed width/height`);
        }
      }
    });
  }

  if (!Array.isArray(m.settings)) {
    errors.push('settings must be an array');
  } else {
    const seenKeys = new Set<string>();
    m.settings.forEach((rawSetting, idx) => {
      if (!rawSetting || typeof rawSetting !== 'object' || Array.isArray(rawSetting)) {
        errors.push(`settings[${idx}] must be an object`);
        return;
      }
      const s = rawSetting as Record<string, unknown>;
      if (typeof s.key !== 'string' || !SETTING_KEY_RE.test(s.key)) {
        errors.push(`settings[${idx}].key is invalid`);
      } else if (seenKeys.has(s.key)) {
        errors.push(`duplicate setting key: ${s.key}`);
      } else {
        seenKeys.add(s.key);
      }
      if (typeof s.label !== 'string' || !s.label.trim()) {
        errors.push(`settings[${idx}].label is required`);
      }

      if (s.type === 'boolean') {
        if (typeof s.default !== 'boolean') {
          errors.push(`settings[${idx}].default must be boolean`);
        }
      } else if (s.type === 'number') {
        if (typeof s.default !== 'number' || !Number.isFinite(s.default)) {
          errors.push(`settings[${idx}].default must be a finite number`);
        } else {
          if (typeof s.min === 'number' && s.default < s.min) {
            errors.push(`settings[${idx}].default is below min`);
          }
          if (typeof s.max === 'number' && s.default > s.max) {
            errors.push(`settings[${idx}].default exceeds max`);
          }
        }
      } else if (s.type === 'string') {
        if (typeof s.default !== 'string') {
          errors.push(`settings[${idx}].default must be a string`);
        }
      } else if (s.type === 'select') {
        if (!Array.isArray(s.options) || s.options.length === 0) {
          errors.push(`settings[${idx}].options must be a non-empty array for select type`);
        } else {
          const validValues = new Set<string>();
          for (const opt of s.options) {
            if (
              !opt ||
              typeof opt !== 'object' ||
              typeof (opt as PluginSettingOption).label !== 'string' ||
              typeof (opt as PluginSettingOption).value !== 'string'
            ) {
              errors.push(`settings[${idx}].options entries must have string label and value`);
            } else {
              validValues.add((opt as PluginSettingOption).value);
            }
          }
          if (typeof s.default !== 'string' || !validValues.has(s.default)) {
            errors.push(`settings[${idx}].default must match one of options[].value`);
          }
        }
      } else {
        errors.push(`settings[${idx}].type must be boolean, number, string, or select`);
      }
    });
  }

  if (m.tier === 'worker') {
    if (!m.compute || typeof m.compute !== 'object' || Array.isArray(m.compute)) {
      errors.push('compute.entry is required for worker tier plugins');
    } else {
      const c = m.compute as Record<string, unknown>;
      if (!isSafeRelativeEntryPath(c.entry) || !String(c.entry).toLowerCase().endsWith('.wasm')) {
        errors.push('compute.entry must be a safe relative .wasm path');
      }
      if (
        c.exportName !== undefined &&
        (typeof c.exportName !== 'string' || !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(c.exportName))
      ) {
        errors.push('compute.exportName must be a valid identifier');
      }
    }
  }

  if (m.integrity !== undefined) {
    if (!m.integrity || typeof m.integrity !== 'object' || Array.isArray(m.integrity)) {
      errors.push('integrity must be an object when provided');
    } else {
      const integ = m.integrity as Record<string, unknown>;
      if (integ.sha256 !== undefined && integ.sha256 !== null) {
        if (typeof integ.sha256 !== 'string' || !SHA256_HEX_RE.test(integ.sha256)) {
          errors.push('integrity.sha256 must be a 64-char hex digest');
        }
      }
      if (integ.signature !== undefined && integ.signature !== null && typeof integ.signature !== 'string') {
        errors.push('integrity.signature must be a string or null');
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    manifest: raw as PluginManifestV2,
  };
}

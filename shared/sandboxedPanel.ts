export const MAX_SANDBOX_HTML_BYTES = 512 * 1024; // 512 KB
export const MAX_SANDBOX_ASSET_BYTES = 256 * 1024; // 256 KB per local asset
export const MAX_SANDBOX_TOTAL_BYTES = 1024 * 1024; // 1 MB assembled document
export const MAX_BRIDGE_MESSAGE_BYTES = 64 * 1024; // 64 KB
export const MAX_BRIDGE_MESSAGES_PER_SEC = 20;
export const MAX_SANDBOX_IFRAMES_PER_PLUGIN = 2;
export const MAX_TOTAL_SANDBOX_PANELS = 6;
export const SANDBOX_STARTUP_TIMEOUT_MS = 5_000;
export const SANDBOX_REQUEST_TIMEOUT_MS = 5_000;

export const FORBIDDEN_SANDBOX_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.ps1',
  '.sh',
  '.vbs',
  '.msi',
  '.node',
  '.so',
  '.dylib',
  '.jar',
  '.py',
  '.rb',
  '.php',
  '.wasm',
]);

export const SANDBOX_BRIDGE_CAPABILITIES = [
  'telemetry:get',
  'telemetry:pen_entrants',
  'telemetry:groups',
  'telemetry:race_history',
  'telemetry:intelligence',
  'intelligence:setLadder',
  'storage:get',
  'storage:set',
  'storage:delete',
  'alert:emit',
  'squad:get',
  'squad:generateCode',
  'squad:join',
  'squad:leave',
  'squad:callout',
  'audio:getCapabilities',
  'audio:duck',
  'audio:restore',
  'audio:mediaPlayPause',
  'network:fetch',
] as const;

export type SandboxBridgeCapability = (typeof SANDBOX_BRIDGE_CAPABILITIES)[number];

export type SandboxInboundMessageType =
  | 'fs-plugin:ready'
  | 'fs-plugin:ping'
  | 'fs-plugin:request';

export interface SandboxBridgeInboundMessage {
  type: SandboxInboundMessageType;
  sessionId: string;
  requestId?: string;
  capability?: SandboxBridgeCapability;
  payload?: Record<string, unknown>;
}

const VALID_INBOUND_TYPES = new Set<string>([
  'fs-plugin:ready',
  'fs-plugin:ping',
  'fs-plugin:request',
]);
const VALID_CAPABILITIES = new Set<string>(SANDBOX_BRIDGE_CAPABILITIES);
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function buildSandboxCspPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}' 'unsafe-inline'`,
    'img-src data: blob:',
    'font-src data:',
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

export function validateSandboxedHtmlContent(rawHtml: string): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (typeof rawHtml !== 'string' || rawHtml.trim().length === 0) {
    return { valid: false, errors: ['Sandboxed entry HTML must be a non-empty string'] };
  }
  if (new TextEncoder().encode(rawHtml).length > MAX_SANDBOX_HTML_BYTES) {
    errors.push(`Entry HTML exceeds ${MAX_SANDBOX_HTML_BYTES} byte limit`);
  }
  if (/\beval\s*\(/i.test(rawHtml) || /\bnew\s+Function\s*\(/i.test(rawHtml)) {
    errors.push('eval() and new Function() are prohibited in Tier 2 plugins');
  }
  if (/<\s*base\b/i.test(rawHtml)) {
    errors.push('<base> tags are prohibited in Tier 2 plugins');
  }
  if (/javascript\s*:/i.test(rawHtml)) {
    errors.push('javascript: URIs are prohibited in Tier 2 plugins');
  }
  if (/<\s*(script|link|iframe|object|embed)\b[^>]*(src|href|data)\s*=\s*["']\s*(https?:|\/\/)/i.test(rawHtml)) {
    errors.push('Remote script, stylesheet, or embed URLs are prohibited in Tier 2 plugins');
  }
  if (/allow-same-origin/i.test(rawHtml)) {
    errors.push('allow-same-origin is prohibited in Tier 2 plugins');
  }
  return { valid: errors.length === 0, errors };
}

function hasForbiddenKeys(obj: unknown, depth = 0): boolean {
  if (depth > 8 || !obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) {
    return obj.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) return true;
    if (hasForbiddenKeys((obj as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

export function validateSandboxInboundMessage(
  raw: unknown,
  expectedSessionId: string
): { ok: true; message: SandboxBridgeInboundMessage } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Bridge message must be an object' };
  }

  let serializedBytes = 0;
  try {
    serializedBytes = JSON.stringify(raw).length;
  } catch {
    return { ok: false, error: 'Bridge message is not serializable' };
  }
  if (serializedBytes > MAX_BRIDGE_MESSAGE_BYTES) {
    return { ok: false, error: 'Bridge message exceeds 64 KB limit' };
  }

  if (hasForbiddenKeys(raw)) {
    return { ok: false, error: 'Bridge message contains forbidden prototype keys' };
  }

  const msg = raw as Record<string, unknown>;
  if (typeof msg.type !== 'string' || !VALID_INBOUND_TYPES.has(msg.type)) {
    return { ok: false, error: `Unsupported bridge message type: ${String(msg.type)}` };
  }
  if (typeof msg.sessionId !== 'string' || msg.sessionId !== expectedSessionId) {
    return { ok: false, error: 'Invalid or stale bridge sessionId' };
  }

  if (msg.type === 'fs-plugin:request') {
    if (typeof msg.requestId !== 'string' || msg.requestId.length < 1 || msg.requestId.length > 128) {
      return { ok: false, error: 'Bridge request requires a valid requestId' };
    }
    if (typeof msg.capability !== 'string' || !VALID_CAPABILITIES.has(msg.capability)) {
      return { ok: false, error: `Unsupported bridge capability: ${String(msg.capability)}` };
    }
    if (msg.payload !== undefined && (typeof msg.payload !== 'object' || msg.payload === null || Array.isArray(msg.payload))) {
      return { ok: false, error: 'Bridge request payload must be a plain object' };
    }
  }

  return {
    ok: true,
    message: {
      type: msg.type as SandboxInboundMessageType,
      sessionId: msg.sessionId,
      requestId: typeof msg.requestId === 'string' ? msg.requestId : undefined,
      capability: typeof msg.capability === 'string' ? (msg.capability as SandboxBridgeCapability) : undefined,
      payload: (msg.payload as Record<string, unknown> | undefined) ?? undefined,
    },
  };
}

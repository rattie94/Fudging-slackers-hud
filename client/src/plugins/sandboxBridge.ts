export const MAX_BRIDGE_MESSAGE_BYTES = 64 * 1024;
export const MAX_BRIDGE_MESSAGES_PER_SEC = 20;

export type SandboxBridgeCapability =
  | 'telemetry:get'
  | 'storage:get'
  | 'storage:set'
  | 'storage:delete'
  | 'alert:emit'
  | 'network:fetch';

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

export interface SandboxBridgeValidationResult {
  ok: boolean;
  message?: SandboxBridgeInboundMessage;
  error?: string;
}

const VALID_INBOUND_TYPES = new Set<string>([
  'fs-plugin:ready',
  'fs-plugin:ping',
  'fs-plugin:request',
]);
const VALID_CAPABILITIES = new Set<string>([
  'telemetry:get',
  'storage:get',
  'storage:set',
  'storage:delete',
  'alert:emit',
  'network:fetch',
]);
const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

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

function validateInbound(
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
    if (
      msg.payload !== undefined &&
      (typeof msg.payload !== 'object' || msg.payload === null || Array.isArray(msg.payload))
    ) {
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

/**
 * Pure host-side postMessage validator & rate-limiter for one Tier 2 sandboxed iframe instance.
 */
export class SandboxBridgeGuard {
  public readonly sessionId: string;
  private destroyed = false;
  private recentTimestamps: number[] = [];

  constructor(sessionId: string) {
    this.sessionId = sessionId;
  }

  public isDestroyed(): boolean {
    return this.destroyed;
  }

  public destroy(): void {
    this.destroyed = true;
    this.recentTimestamps = [];
  }

  public validateEvent(
    eventSource: unknown,
    expectedSource: unknown,
    eventOrigin: string,
    rawData: unknown,
    nowMs = Date.now()
  ): SandboxBridgeValidationResult {
    if (this.destroyed) {
      return { ok: false, error: 'Bridge session has been torn down' };
    }
    if (!expectedSource || eventSource !== expectedSource) {
      return { ok: false, error: 'Untrusted event.source' };
    }
    if (eventOrigin !== 'null') {
      return { ok: false, error: `Unexpected iframe origin: ${eventOrigin}` };
    }

    const cutoff = nowMs - 1000;
    this.recentTimestamps = this.recentTimestamps.filter((ts) => ts > cutoff);
    if (this.recentTimestamps.length >= MAX_BRIDGE_MESSAGES_PER_SEC) {
      return { ok: false, error: 'Bridge message rate limit exceeded' };
    }
    this.recentTimestamps.push(nowMs);

    const parsed = validateInbound(rawData, this.sessionId);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    return { ok: true, message: parsed.message };
  }
}

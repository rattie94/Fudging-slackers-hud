export const MAX_WASM_BINARY_BYTES = 512 * 1024; // 512 KB
export const MAX_WASM_MEMORY_PAGES = 16; // 16 * 64 KB = 1 MB
export const MAX_WASM_IO_BYTES = 64 * 1024; // 64 KB
export const WASM_EXECUTION_TIMEOUT_MS = 250; // 250 ms watchdog
export const MAX_WORKERS_PER_PLUGIN = 1;
export const MAX_TOTAL_WASM_WORKERS = 4;

export const WORKER_RESOURCE_LIMITS = {
  maxOldGenerationSizeMb: 32,
  maxYoungGenerationSizeMb: 16,
  stackSizeMb: 2,
} as const;

export const WASM_ABI_NAMESPACE = 'fs_host_v1';

export interface WasmStorageIntent {
  op: 'set' | 'delete';
  key: string;
  value?: unknown;
}

export interface WasmAlertIntent {
  title: string;
  detail: string;
  severity: 'info' | 'warn' | 'danger';
}

export interface WasmComputeResult {
  ok: boolean;
  pluginId: string;
  output?: unknown;
  error?: string;
  durationMs: number;
}

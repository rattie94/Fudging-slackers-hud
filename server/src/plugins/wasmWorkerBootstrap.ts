import { parentPort, workerData } from 'node:worker_threads';
import {
  MAX_WASM_BINARY_BYTES,
  MAX_WASM_IO_BYTES,
  MAX_WASM_MEMORY_PAGES,
  WASM_ABI_NAMESPACE,
  type WasmAlertIntent,
  type WasmStorageIntent,
} from './wasmPlugin.js';

interface WorkerInitData {
  wasmBytes: Uint8Array;
  exportName?: string;
}

interface ComputeRequestMessage {
  type: 'compute';
  requestId: string;
  inputJson: string;
  telemetryJson: string | null;
  storageSnapshot: Record<string, unknown> | null;
}

const ALLOWED_HOST_IMPORTS = new Set([
  'telemetry_read',
  'storage_get',
  'storage_set',
  'storage_delete',
  'alert_emit',
]);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

let activeMemory: WebAssembly.Memory | null = null;
let currentTelemetryBytes: Uint8Array | null = null;
let currentStorageMap: Record<string, unknown> | null = null;
let pendingStorageOps: WasmStorageIntent[] = [];
let pendingAlerts: WasmAlertIntent[] = [];

function getMemoryView(): Uint8Array {
  if (!activeMemory) {
    throw new Error('WASM memory not initialized');
  }
  if (activeMemory.buffer.byteLength > MAX_WASM_MEMORY_PAGES * 65536) {
    throw new Error('WASM linear memory exceeded 16-page limit');
  }
  return new Uint8Array(activeMemory.buffer);
}

function readGuestBytes(ptr: number, len: number): Uint8Array {
  if (!Number.isInteger(ptr) || !Number.isInteger(len) || ptr < 0 || len < 0 || len > MAX_WASM_IO_BYTES) {
    throw new Error('Invalid guest memory slice');
  }
  const view = getMemoryView();
  if (ptr + len > view.byteLength) {
    throw new Error('Guest memory slice out of bounds');
  }
  return view.slice(ptr, ptr + len);
}

function writeGuestBytes(ptr: number, maxLen: number, data: Uint8Array): number {
  if (!Number.isInteger(ptr) || !Number.isInteger(maxLen) || ptr < 0 || maxLen < 0) {
    return -1;
  }
  if (data.byteLength > MAX_WASM_IO_BYTES || data.byteLength > maxLen) {
    return -2;
  }
  const view = getMemoryView();
  if (ptr + data.byteLength > view.byteLength) {
    return -3;
  }
  view.set(data, ptr);
  return data.byteLength;
}

const hostImports: WebAssembly.Imports = {
  env: {
    memory: new WebAssembly.Memory({ initial: 1, maximum: MAX_WASM_MEMORY_PAGES }),
  },
  [WASM_ABI_NAMESPACE]: {
    telemetry_read(outPtr: number, outMaxLen: number): number {
      if (!currentTelemetryBytes) return -10;
      return writeGuestBytes(outPtr, outMaxLen, currentTelemetryBytes);
    },
    storage_get(keyPtr: number, keyLen: number, outPtr: number, outMaxLen: number): number {
      if (!currentStorageMap) return -10;
      try {
        const key = textDecoder.decode(readGuestBytes(keyPtr, keyLen));
        if (!Object.prototype.hasOwnProperty.call(currentStorageMap, key)) {
          return -4;
        }
        const serialized = textEncoder.encode(JSON.stringify(currentStorageMap[key]));
        return writeGuestBytes(outPtr, outMaxLen, serialized);
      } catch {
        return -1;
      }
    },
    storage_set(keyPtr: number, keyLen: number, valPtr: number, valLen: number): number {
      if (!currentStorageMap) return -10;
      if (pendingStorageOps.length >= 32) return -5;
      try {
        const key = textDecoder.decode(readGuestBytes(keyPtr, keyLen));
        const rawVal = textDecoder.decode(readGuestBytes(valPtr, valLen));
        const parsed = JSON.parse(rawVal);
        pendingStorageOps.push({ op: 'set', key, value: parsed });
        currentStorageMap[key] = parsed;
        return 0;
      } catch {
        return -1;
      }
    },
    storage_delete(keyPtr: number, keyLen: number): number {
      if (!currentStorageMap) return -10;
      if (pendingStorageOps.length >= 32) return -5;
      try {
        const key = textDecoder.decode(readGuestBytes(keyPtr, keyLen));
        pendingStorageOps.push({ op: 'delete', key });
        delete currentStorageMap[key];
        return 0;
      } catch {
        return -1;
      }
    },
    alert_emit(
      titlePtr: number,
      titleLen: number,
      detailPtr: number,
      detailLen: number,
      severityCode: number
    ): number {
      if (pendingAlerts.length >= 8) return -5;
      try {
        const title = textDecoder.decode(readGuestBytes(titlePtr, titleLen));
        const detail = textDecoder.decode(readGuestBytes(detailPtr, detailLen));
        const severity = severityCode === 2 ? 'danger' : severityCode === 1 ? 'warn' : 'info';
        pendingAlerts.push({ title, detail, severity });
        return 0;
      } catch {
        return -1;
      }
    },
  },
};

async function initWorker() {
  if (!parentPort) {
    throw new Error('wasmWorkerBootstrap must run inside worker_threads');
  }
  const init = workerData as WorkerInitData;
  const rawBytes = init?.wasmBytes;
  if (!(rawBytes instanceof Uint8Array) || rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_WASM_BINARY_BYTES) {
    throw new Error('Invalid or oversized WASM binary');
  }
  const wasmBytes = new Uint8Array(rawBytes);
  if (!WebAssembly.validate(wasmBytes)) {
    throw new Error('WASM binary failed WebAssembly.validate()');
  }

  const mod = await WebAssembly.compile(wasmBytes);
  for (const imp of WebAssembly.Module.imports(mod)) {
    if (imp.module === 'env' && imp.name === 'memory' && imp.kind === 'memory') {
      continue;
    }
    if (imp.module === WASM_ABI_NAMESPACE && ALLOWED_HOST_IMPORTS.has(imp.name) && imp.kind === 'function') {
      continue;
    }
    throw new Error(`Disallowed WASM import: ${imp.module}.${imp.name} (${imp.kind})`);
  }

  const instance = await WebAssembly.instantiate(mod, hostImports);
  const exports = instance.exports as Record<string, unknown>;
  const exportedMem = exports.memory;
  if (exportedMem instanceof WebAssembly.Memory) {
    if (exportedMem.buffer.byteLength > MAX_WASM_MEMORY_PAGES * 65536) {
      throw new Error('Exported WASM memory exceeds 16-page limit');
    }
    activeMemory = exportedMem;
  } else {
    activeMemory = (hostImports.env as { memory: WebAssembly.Memory }).memory;
  }

  const exportName = init.exportName || 'fs_compute';
  const computeFn = exports[exportName];
  if (typeof computeFn !== 'function') {
    throw new Error(`Missing exported compute function: ${exportName}`);
  }
  const allocFn = typeof exports.fs_alloc === 'function' ? (exports.fs_alloc as (sz: number) => number) : null;
  const deallocFn =
    typeof exports.fs_dealloc === 'function'
      ? (exports.fs_dealloc as (ptr: number, sz: number) => void)
      : null;

  parentPort.postMessage({ type: 'ready' });

  parentPort.on('message', (msg: ComputeRequestMessage) => {
    if (!msg || msg.type !== 'compute' || typeof msg.requestId !== 'string') return;
    const { requestId } = msg;
    try {
      const inputBytes = textEncoder.encode(msg.inputJson || '{}');
      if (inputBytes.byteLength > MAX_WASM_IO_BYTES) {
        throw new Error('Compute input exceeds 64 KB limit');
      }
      currentTelemetryBytes = msg.telemetryJson ? textEncoder.encode(msg.telemetryJson) : null;
      if (currentTelemetryBytes && currentTelemetryBytes.byteLength > MAX_WASM_IO_BYTES) {
        currentTelemetryBytes = currentTelemetryBytes.slice(0, MAX_WASM_IO_BYTES);
      }
      currentStorageMap = msg.storageSnapshot ? { ...msg.storageSnapshot } : null;
      pendingStorageOps = [];
      pendingAlerts = [];

      let inPtr = 0;
      if (inputBytes.byteLength > 0) {
        inPtr = allocFn ? allocFn(inputBytes.byteLength) : 0;
        const written = writeGuestBytes(inPtr, inputBytes.byteLength, inputBytes);
        if (written < 0) {
          throw new Error('Failed to write compute input into WASM memory');
        }
      }

      const rawRet = (computeFn as (ptr: number, len: number) => number | bigint)(
        inPtr,
        inputBytes.byteLength
      );

      if (deallocFn && inputBytes.byteLength > 0) {
        try {
          deallocFn(inPtr, inputBytes.byteLength);
        } catch {
          // Ignore guest dealloc errors
        }
      }

      let outputJson = 'null';
      if (typeof rawRet === 'bigint') {
        const outPtr = Number((rawRet >> 32n) & 0xffffffffn);
        const outLen = Number(rawRet & 0xffffffffn);
        const outBytes = readGuestBytes(outPtr, outLen);
        outputJson = textDecoder.decode(outBytes);
        if (deallocFn && outLen > 0) {
          try {
            deallocFn(outPtr, outLen);
          } catch {
            // Ignore guest dealloc errors
          }
        }
      } else if (typeof rawRet === 'number') {
        if (!Number.isFinite(rawRet)) {
          throw new Error('Non-finite numeric compute return');
        }
        outputJson = JSON.stringify({ value: rawRet });
      }

      if (Buffer.byteLength(outputJson, 'utf8') > MAX_WASM_IO_BYTES) {
        throw new Error('Compute output exceeds 64 KB limit');
      }

      parentPort!.postMessage({
        type: 'result',
        requestId,
        outputJson,
        storageOps: pendingStorageOps,
        alerts: pendingAlerts,
      });
    } catch (err) {
      parentPort!.postMessage({
        type: 'error',
        requestId,
        error: err instanceof Error ? err.message : 'WASM execution failed',
      });
    } finally {
      currentTelemetryBytes = null;
      currentStorageMap = null;
      pendingStorageOps = [];
      pendingAlerts = [];
    }
  });
}

initWorker().catch((err) => {
  parentPort?.postMessage({
    type: 'fatal',
    error: err instanceof Error ? err.message : 'WASM worker initialization failed',
  });
});

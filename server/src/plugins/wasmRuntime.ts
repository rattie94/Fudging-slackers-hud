import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { HostCapabilityBroker } from './capabilityBroker.js';
import type { PluginManager } from './pluginManager.js';
import type { PluginStore } from './pluginStore.js';
import {
  MAX_TOTAL_WASM_WORKERS,
  MAX_WASM_BINARY_BYTES,
  MAX_WASM_IO_BYTES,
  MAX_WORKERS_PER_PLUGIN,
  WASM_EXECUTION_TIMEOUT_MS,
  WORKER_RESOURCE_LIMITS,
  type WasmAlertIntent,
  type WasmComputeResult,
  type WasmStorageIntent,
} from './wasmPlugin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_BOOTSTRAP_PATH = path.join(__dirname, 'wasmWorkerBootstrap.js');

interface ManagedWasmWorker {
  pluginId: string;
  version: string;
  epoch: number;
  worker: Worker;
  ready: boolean;
  busy: boolean;
  terminated: boolean;
}

export class WasmComputeManager {
  private readonly workers = new Map<string, ManagedWasmWorker>();
  private readonly latestOutputs = new Map<string, { output: unknown; updatedAt: number }>();

  constructor(
    private readonly pluginManager: PluginManager,
    private readonly pluginStore: PluginStore,
    private readonly broker: HostCapabilityBroker
  ) {}

  public getLatestOutput(pluginId: string): { output: unknown; updatedAt: number } | null {
    return this.latestOutputs.get(pluginId) ?? null;
  }

  public getActiveWorkerCount(): number {
    return this.workers.size;
  }

  public async terminatePluginWorker(pluginId: string): Promise<void> {
    const entry = this.workers.get(pluginId);
    if (!entry) return;
    entry.terminated = true;
    this.workers.delete(pluginId);
    this.latestOutputs.delete(pluginId);
    try {
      await entry.worker.terminate();
    } catch {
      // Ignore already-exited worker
    }
  }

  public async terminateAll(): Promise<void> {
    const ids = Array.from(this.workers.keys());
    await Promise.all(ids.map((id) => this.terminatePluginWorker(id)));
  }

  private loadValidatedWasmBytes(pluginId: string): {
    wasmBytes: Uint8Array;
    exportName?: string;
    version: string;
  } {
    const status = this.pluginManager.getStatus(pluginId);
    if (!status || !status.enabled || status.status !== 'enabled') {
      throw new Error(`Plugin "${pluginId}" is not active`);
    }
    const rec = this.pluginStore.getPlugin(pluginId);
    if (!rec || rec.tier !== 'worker') {
      throw new Error(`Plugin "${pluginId}" is not a Tier 3 worker plugin`);
    }
    const manifest = JSON.parse(rec.manifestJson) as {
      compute?: { entry: string; exportName?: string };
    };
    const relEntry = manifest.compute?.entry;
    if (!relEntry) {
      throw new Error(`Missing compute.entry for ${pluginId}`);
    }
    const currentDir = path.resolve(this.pluginManager.getCurrentDir(pluginId));
    const fullPath = path.resolve(currentDir, relEntry);
    if (!fullPath.startsWith(currentDir + path.sep) || !fs.existsSync(fullPath)) {
      throw new Error(`Missing WASM binary: ${relEntry}`);
    }
    const st = fs.lstatSync(fullPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Invalid WASM binary file: ${relEntry}`);
    }
    if (st.size <= 0 || st.size > MAX_WASM_BINARY_BYTES) {
      throw new Error(`WASM binary exceeds ${MAX_WASM_BINARY_BYTES} byte limit`);
    }
    const wasmBytes = new Uint8Array(fs.readFileSync(fullPath));
    if (!WebAssembly.validate(wasmBytes)) {
      throw new Error('WASM binary failed WebAssembly.validate()');
    }
    return { wasmBytes, exportName: manifest.compute?.exportName, version: status.version };
  }

  private async getOrSpawnWorker(pluginId: string): Promise<ManagedWasmWorker> {
    const existing = this.workers.get(pluginId);
    const epoch = this.broker.getActivationEpoch(pluginId);
    const { wasmBytes, exportName, version } = this.loadValidatedWasmBytes(pluginId);

    if (existing && !existing.terminated && existing.epoch === epoch && existing.version === version) {
      if (existing.busy) {
        throw new Error(`Plugin "${pluginId}" exceeds max ${MAX_WORKERS_PER_PLUGIN} concurrent worker invocation`);
      }
      return existing;
    }

    if (existing) {
      await this.terminatePluginWorker(pluginId);
    }

    if (this.workers.size >= MAX_TOTAL_WASM_WORKERS) {
      throw new Error(`Host WASM worker limit (${MAX_TOTAL_WASM_WORKERS}) reached`);
    }

    const worker = new Worker(WORKER_BOOTSTRAP_PATH, {
      workerData: { wasmBytes, exportName },
      resourceLimits: {
        maxOldGenerationSizeMb: WORKER_RESOURCE_LIMITS.maxOldGenerationSizeMb,
        maxYoungGenerationSizeMb: WORKER_RESOURCE_LIMITS.maxYoungGenerationSizeMb,
        stackSizeMb: WORKER_RESOURCE_LIMITS.stackSizeMb,
      },
    });

    const managed: ManagedWasmWorker = {
      pluginId,
      version,
      epoch,
      worker,
      ready: false,
      busy: false,
      terminated: false,
    };
    this.workers.set(pluginId, managed);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        void this.terminatePluginWorker(pluginId);
        reject(new Error('WASM worker startup timed out'));
      }, WASM_EXECUTION_TIMEOUT_MS * 4);

      const onMsg = (msg: { type?: string; error?: string }) => {
        if (msg?.type === 'ready') {
          clearTimeout(timer);
          worker.off('message', onMsg);
          worker.off('error', onErr);
          worker.off('exit', onExit);
          managed.ready = true;
          resolve();
        } else if (msg?.type === 'fatal') {
          clearTimeout(timer);
          worker.off('message', onMsg);
          worker.off('error', onErr);
          worker.off('exit', onExit);
          void this.terminatePluginWorker(pluginId);
          reject(new Error(msg.error || 'WASM worker failed to initialize'));
        }
      };
      const onErr = (err: Error) => {
        clearTimeout(timer);
        void this.terminatePluginWorker(pluginId);
        reject(err);
      };
      const onExit = (code: number) => {
        clearTimeout(timer);
        if (!managed.ready) {
          void this.terminatePluginWorker(pluginId);
          reject(new Error(`WASM worker exited during startup (${code})`));
        }
      };
      worker.on('message', onMsg);
      worker.on('error', onErr);
      worker.on('exit', onExit);
    });

    return managed;
  }

  public async invokeCompute(pluginId: string, input: unknown = {}): Promise<WasmComputeResult> {
    const startMs = Date.now();
    const inputJson = JSON.stringify(input ?? {});
    if (Buffer.byteLength(inputJson, 'utf8') > MAX_WASM_IO_BYTES) {
      throw new Error(`Compute input exceeds ${MAX_WASM_IO_BYTES} byte limit`);
    }

    const ctx = this.broker.createContext(pluginId, 'host');
    const managed = await this.getOrSpawnWorker(pluginId);
    managed.busy = true;

    // Prepare permitted telemetry and storage inputs on the main thread (never pass tokens/broker to worker)
    let telemetryJson: string | null = null;
    const hasAnyTel = this.pluginStore
      .listGrantedPermissions(pluginId)
      .some((p) => p.startsWith('telemetry:'));
    if (hasAnyTel) {
      telemetryJson = JSON.stringify(this.broker.getTelemetrySnapshot(ctx));
    }

    let storageSnapshot: Record<string, unknown> | null = null;
    if (this.pluginStore.hasPermission(pluginId, 'storage:plugin')) {
      storageSnapshot = {};
      for (const key of this.pluginStore.listKvKeys(pluginId)) {
        storageSnapshot[key] = this.broker.getStorageItem(ctx, key);
      }
    }

    const requestId = crypto.randomBytes(12).toString('hex');

    try {
      const workerReply = await new Promise<{
        outputJson: string;
        storageOps: WasmStorageIntent[];
        alerts: WasmAlertIntent[];
      }>((resolve, reject) => {
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(watchdog);
          managed.worker.off('message', onMsg);
          managed.worker.off('error', onErr);
          managed.worker.off('exit', onExit);
          fn();
        };

        const watchdog = setTimeout(() => {
          finish(() => {
            void this.terminatePluginWorker(pluginId);
            reject(new Error(`WASM execution exceeded ${WASM_EXECUTION_TIMEOUT_MS}ms watchdog limit`));
          });
        }, WASM_EXECUTION_TIMEOUT_MS);

        const onMsg = (msg: {
          type?: string;
          requestId?: string;
          outputJson?: string;
          storageOps?: WasmStorageIntent[];
          alerts?: WasmAlertIntent[];
          error?: string;
        }) => {
          if (!msg || msg.requestId !== requestId) return;
          if (managed.terminated || this.workers.get(pluginId) !== managed) {
            finish(() => reject(new Error('Discarded stale result from terminated WASM worker')));
            return;
          }
          if (msg.type === 'result') {
            finish(() =>
              resolve({
                outputJson: msg.outputJson ?? 'null',
                storageOps: Array.isArray(msg.storageOps) ? msg.storageOps : [],
                alerts: Array.isArray(msg.alerts) ? msg.alerts : [],
              })
            );
          } else if (msg.type === 'error') {
            finish(() => reject(new Error(msg.error || 'WASM trap')));
          }
        };

        const onErr = (err: Error) => {
          finish(() => {
            void this.terminatePluginWorker(pluginId);
            reject(err);
          });
        };

        const onExit = (code: number) => {
          finish(() => {
            this.workers.delete(pluginId);
            reject(new Error(`WASM worker crashed or exited (${code})`));
          });
        };

        managed.worker.on('message', onMsg);
        managed.worker.on('error', onErr);
        managed.worker.on('exit', onExit);

        managed.worker.postMessage({
          type: 'compute',
          requestId,
          inputJson,
          telemetryJson,
          storageSnapshot,
        });
      });

      // Verify context/epoch/permissions are STILL valid before committing any side effects
      if (
        managed.terminated ||
        this.workers.get(pluginId) !== managed ||
        this.broker.getActivationEpoch(pluginId) !== managed.epoch
      ) {
        throw new Error('WASM worker result discarded because plugin lifecycle state changed');
      }

      const freshCtx = this.broker.createContext(pluginId, 'host');
      if (Buffer.byteLength(workerReply.outputJson, 'utf8') > MAX_WASM_IO_BYTES) {
        throw new Error(`Compute output exceeds ${MAX_WASM_IO_BYTES} byte limit`);
      }
      const parsedOutput = JSON.parse(workerReply.outputJson);

      for (const op of workerReply.storageOps) {
        if (!op || typeof op.key !== 'string') continue;
        if (op.op === 'set') {
          this.broker.setStorageItem(freshCtx, op.key, op.value);
        } else if (op.op === 'delete') {
          this.broker.deleteStorageItem(freshCtx, op.key);
        }
      }

      for (const al of workerReply.alerts) {
        if (!al || typeof al.title !== 'string' || typeof al.detail !== 'string') continue;
        this.broker.emitAlert(freshCtx, {
          title: al.title,
          detail: al.detail,
          severity: al.severity === 'danger' || al.severity === 'warn' ? al.severity : 'info',
        });
      }

      this.latestOutputs.set(pluginId, { output: parsedOutput, updatedAt: Date.now() });
      return {
        ok: true,
        pluginId,
        output: parsedOutput,
        durationMs: Date.now() - startMs,
      };
    } finally {
      managed.busy = false;
    }
  }
}

# Fudging Slackers HUD — Plugin Architecture Baseline (Phases 1–3C)

**Checkpoint Date:** 2026-12-25
**Git Commit:** `b393119220c26e017623511e71ff08835147b95f` (`main`)
**Backup Archive:** `C:\Users\adamj\.gemini\antigravity\scratch\zwift-chase-api-backup-20261225-225200.zip`

---

## 1. Completed Phases & Key Deliverables

- **Phase 1 — Dynamic Registry, Manifest v2 & v1 Compatibility**
  - `shared/pluginManifest.ts`: `PluginManifestV2` schema and runtime validator (`validatePluginManifestV2()`).
  - `shared/panelRegistry.ts`: dynamic `plugin:<pluginId>:<panelSlug>` panel registration with built-in panel collision protection.
  - `client/src/utils/modRegistry.ts`: backward-compatible `manifestVersion: 1` adapter for existing `mods/*.fshud-mod.json`.

- **Phase 2A — PluginStore (`server/src/plugins/pluginStore.ts`)**
  - Isolated SQLite database (`plugins.db`) via `node:sqlite` `DatabaseSync` (WAL mode, foreign keys, busy timeout).
  - Stores plugin metadata, granted permissions, migrations, and plugin-scoped KV storage (1 MB / plugin, 64 KB / value).

- **Phase 2B — PluginManager & Safe Package Lifecycle (`server/src/plugins/pluginManager.ts`, `safeZip.ts`)**
  - Pure-Node ZIP parser (`safeZip.ts`) with CRC32, LFH/CDH consistency, ZIP Slip, symlink, compression-bomb, and Windows reserved-name protections.
  - Atomic staging, install, enable, disable, update, rollback, dependency/permission enforcement, and bounded 200-entry logs.

- **Phase 2C — Host Capability Broker & Authenticated Plugin API (`server/src/plugins/capabilityBroker.ts`, `server/src/routes/plugins.ts`)**
  - Branded, frozen `PluginExecutionContext` with activation-epoch invalidation.
  - Permission-checked `telemetry:*`, `storage:plugin`, `alerts:emit`, and SSRF/DNS-rebinding-hardened `network:fetch` (`executePinnedHttpsRequest`).
  - Host-only management REST routes (`pair` and `obs` receive `403`).

- **Phase 3A — Tier 1 Declarative Plugin Runtime**
  - `shared/declarativePanel.ts`: 12 whitelisted host-rendered components, strict depth/count/text/binding limits.
  - `client/src/plugins/DeclarativePanelRenderer.tsx` & `DeclarativePluginHost.tsx`: pure React rendering without `eval`, `Function`, or `dangerouslySetInnerHTML`.
  - Trusted server-side panel resolution (`getActiveRegisteredPanel(panelId)`) via `/api/plugins/runtime/panels/:panelId/data`.

- **Phase 3B & 3B.1 — Tier 2 Sandboxed UI Plugin Runtime**
  - `shared/sandboxedPanel.ts`, `client/src/plugins/SandboxedPluginHost.tsx`, `client/src/plugins/sandboxBridge.ts`, `client/src/plugins/PluginPanelHost.tsx`.
  - `<iframe sandbox="allow-scripts">` with unique opaque origin (`null`), host-injected nonce CSP (`default-src 'none'; script-src 'nonce-...'; connect-src 'none'`), and zero tokens in iframe HTML/JS/URLs/storage.
  - Server-issued per-instance `sessionId` bound to `(sessionId, panelId, pluginId, pluginVersion, role, authIdentityHash)` with `/teardown` and automatic expiration.

- **Phase 3C — Restricted WASM Compute Runtime**
  - `shared/wasmPlugin.ts`, `server/src/plugins/wasmWorkerBootstrap.ts`, `server/src/plugins/wasmRuntime.ts`.
  - Standard V8 `WebAssembly` (`WebAssembly.validate()` + `WebAssembly.compile()`) inside dedicated, terminable `node:worker_threads` `Worker`s.
  - Limits: `512 KB` binary, `16` memory pages (`1 MB`), `32 MB`/`16 MB`/`2 MB` worker `resourceLimits`, `250 ms` main-thread `worker.terminate()` watchdog, `64 KB` I/O cap, `1` worker per plugin, `4` workers max host-wide.
  - Narrow `fs_host_v1` ABI (`telemetry_read`, `storage_get`, `storage_set`, `storage_delete`, `alert_emit`; `network:fetch` excluded); all side effects re-checked and executed on the main thread via `HostCapabilityBroker`.

---

## 2. Automated Test & Build Results (Latest Verified Baseline)

- **Server (`npm --prefix server test`, includes `tsc -p tsconfig.json`)**: **110/110 passed**, 0 failed (exit code `0`)
- **Client (`npm --prefix client test`)**: **28/28 passed**, 0 failed (exit code `0`)
- **Client production build (`npm --prefix client run build`)**: succeeded (exit code `0`)
- **Desktop (`npm --prefix desktop test`, includes `sync-registry.cjs && tsc -p tsconfig.json`)**: **9/9 passed**, 0 failed (exit code `0`)
- **Desktop build (`npm --prefix desktop run build`)**: succeeded (exit code `0`)
- **`git diff --check`**: passed (exit code `0`)

---

## 3. Live Platform Validation vs Outstanding Validation

- **Electron on Windows (v35 + `preload.cjs` + `client/dist` + `server/dist`)**: **PASS** (live probe verified opaque `null` origin, parent DOM/Electron/Node/storage/eval/fetch/WS blocking, `telemetry:get`, `storage:set`/`get`, `alert:emit`, SSRF blocking, concurrent session isolation, and immediate disable teardown).
- **Browser / Remote Dashboard (Chromium without `preload.cjs`, Pair token)**: **PASS** (live probe verified opaque `null` origin, CSP enforcement, and disable teardown).
- **OBS Browser Source**: **PARTIAL** (`obs=1&obsToken=...` verified in Electron Chromium + server integration tests; live `obs64.exe` CEF Browser Source GUI **NOT TESTED**).
- **Android Capacitor WebView**: **NOT TESTED** (physical Android device and `adb` unavailable in environment).

---

## 4. Known Limitations

- **Worker Threads vs OS Sandbox**: `node:worker_threads` isolates V8 heaps/isolates and supports forced `worker.terminate()` of runaway WASM loops, but is **not** an OS-level kernel/container sandbox (it runs within the host OS process; filesystem/network/credential isolation relies on the trusted worker bootstrap exposing zero OS/Node/broker APIs to WASM).
- **WASM `network:fetch`**: Excluded from the initial `fs_host_v1` ABI.
- **Tier 2 `ws:subscribe`**: Deferred for Tier 2 sandboxed iframes.

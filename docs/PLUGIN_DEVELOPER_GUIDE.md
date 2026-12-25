# Fudging Slackers HUD — Plugin Developer Guide

**Host Plugin API Version:** `2.0.0` (`HOST_PLUGIN_API_VERSION`)
**Manifest Version:** `2`

This guide documents the implemented plugin system in Fudging Slackers HUD, covering all three execution tiers, Manifest v2 validation, permissions, lifecycle, security boundaries, CLI tooling, and HUD management workflows.

---

## 1. Introduction and Plugin Architecture

Fudging Slackers HUD uses a **three-tier untrusted plugin architecture** backed by a central server-side `PluginManager`, an isolated SQLite store (`plugins.db`), a `HostCapabilityBroker`, and host-only management routes (`/api/plugins/*`).

Key architectural guarantees:
- **Zero-trust packaging:** Plugins are distributed as `.zip` archives and validated with a pure-Node ZIP parser (`safeZip.ts`) before installation.
- **Explicit permission model:** Manifest permissions are declarations only; users must explicitly grant each permission in the HUD before a plugin can be enabled or use protected capabilities.
- **Server-side identity & capability mediation:** Plugins never receive Host, Pair, or OBS tokens, Zwift OAuth credentials, or direct filesystem/Node/Electron access. Every privileged operation passes through `HostCapabilityBroker` using an epoch-bound `PluginExecutionContext`.
- **Legacy v1 compatibility:** Existing `mods/*.fshud-mod.json` (`manifestVersion: 1`) files remain supported through a read-only compatibility adapter (`client/src/utils/modRegistry.ts`) and are not replaced by v2 plugins.

---

## 2. Choosing Between Tier 1, Tier 2, and Tier 3

| Tier | Manifest `tier` | Execution Environment | Best For |
|---|---|---|---|
| **Tier 1 — Declarative UI** | `"declarative"` | Host-rendered React components from validated JSON (`panels/*.json`) | Stat cards, metrics, progress bars, lists, tables, simple charts. **Default choice** when custom JS/DOM is not needed. |
| **Tier 2 — Sandboxed UI** | `"sandboxed-ui"` | Isolated `<iframe sandbox="allow-scripts">` with opaque `null` origin, nonce CSP, and `postMessage` bridge | Rich custom HTML/CSS/JS widgets, interactive layouts, custom visualizations, or `network:fetch` via the bridge. |
| **Tier 3 — WASM Compute** | `"worker"` | Headless V8 `WebAssembly` inside a terminable `node:worker_threads` worker using the `fs_host_v1` ABI | CPU-bound calculations, pacing/analytics transforms, background compute without UI or with separate polling. |

---

## 3. Trusted Desktop Tier Limitations

`shared/pluginManifest.ts` includes `'trusted-desktop'` in `SUPPORTED_PLUGIN_TIERS` as a reserved tier identifier, **not** an untrusted community plugin runtime:
- Community `.zip` packages cannot execute arbitrary Node.js, Electron, or native binary code.
- `safeZip.ts` and `pluginPackager.ts` reject executables/native libraries (`.exe`, `.dll`, `.node`, `.so`, `.dylib`, `.ps1`, `.bat`, `.sh`, etc.) and symlinks.
- Use `declarative`, `sandboxed-ui`, or `worker` for all installable community plugins.

---

## 4. Complete Manifest v2 Reference

Every plugin package must contain `fshud-plugin.json` at the archive root.

### Required & Optional Fields

- `manifestVersion` *(required)*: Must be `2`.
- `id` *(required)*: Lowercase reverse-DNS identifier matching `/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/` (3–64 chars, no `".."`). Must match the plugin directory name when installed.
- `name` *(required)*: Non-empty display name.
- `description` *(required)*: Non-empty summary.
- `version` *(required)*: Semantic version (`MAJOR.MINOR.PATCH`, optional prerelease/build).
- `apiVersion` *(required)*: Semver or range (`^`, `~`, `>=`, `<=`, `>`, `<`, `=`) checked against `HOST_PLUGIN_API_VERSION` (`2.0.0`).
- `author` *(required)*: Non-empty author string.
- `tier` *(required)*: `"declarative" | "sandboxed-ui" | "worker" | "trusted-desktop"`.
- `platforms` *(required)*: Non-empty array from `["windows", "macos", "linux", "android", "web"]`.
- `permissions` *(required)*: Array of valid `PluginPermission` strings (may be `[]`).
- `networkAllowlist` *(optional)*: Array of `https://` URLs/origins allowed for `network:fetch`. Non-HTTPS URLs are rejected.
- `dependencies` *(optional)*: Object mapping dependency `pluginId` → semver range.
- `panels` *(required)*: Array of panel definitions (may be `[]` for `worker` tier). Each panel requires:
  - `id`: Lowercase slug `/^[a-z0-9][a-z0-9_-]{0,47}$/` (unique within manifest). Registered globally as `plugin:<pluginId>:<panelSlug>`.
  - `title`, `dockLabel`: Non-empty strings.
  - `category` *(optional)*: `'Mod' | 'Peloton' | 'Route' | 'Social' | 'Team' | 'Chase' | 'Core'`.
  - `entry`: Safe relative path (no leading `/`, `~`, `\`, `..`, drive letters, or `://`).
  - `defaults`: `{ title, width, height, minW, minH, transparent? }` where `width`, `height`, `minW`, `minH` are positive finite numbers and `minW <= width`, `minH <= height`.
- `compute` *(required when `tier === "worker"`)*: `{ entry: "<relative>.wasm", exportName?: "<identifier>" }` (`exportName` defaults to `"fs_compute"`).
- `settings` *(required)*: Array of setting definitions (may be `[]`). Each setting requires `key` (`/^[a-zA-Z_][a-zA-Z0-9_-]{0,47}$/`), `type` (`"boolean" | "number" | "string" | "select"`), `label`, and a type-matching `default` (plus `min`/`max` for `number`, non-empty `options: [{ label, value }]` for `select`).
- `integrity` *(optional)*: `{ sha256?: string | null, signature?: string | null }` (`sha256` must be 64 hex chars if provided).

### Example `fshud-plugin.json` (Tier 1)

```json
{
  "manifestVersion": 2,
  "id": "com.example.tier1-power-glance",
  "name": "Tier 1 Power Glance",
  "description": "Starter declarative HUD panel showing live watched-rider power and route progress.",
  "version": "1.0.0",
  "apiVersion": "^2.0.0",
  "author": "Fudging Slackers Community",
  "tier": "declarative",
  "platforms": ["windows", "macos", "linux", "android", "web"],
  "permissions": ["telemetry:watching", "telemetry:route"],
  "panels": [
    {
      "id": "glance",
      "title": "Power Glance",
      "dockLabel": "Glance",
      "category": "Mod",
      "entry": "panels/main.json",
      "defaults": {
        "title": "Power Glance",
        "width": 340,
        "height": 240,
        "minW": 220,
        "minH": 140,
        "transparent": true
      }
    }
  ],
  "settings": [
    {
      "key": "headerLabel",
      "type": "string",
      "label": "Header Label",
      "default": "Live Effort"
    }
  ]
}
```

---

## 5. All Nine Permissions and Capabilities

`VALID_PLUGIN_PERMISSIONS` in `shared/pluginManifest.ts`:

| Permission | Capability Granted |
|---|---|
| `telemetry:watching` | Read sanitised currently watched rider telemetry (`watching.*`). |
| `telemetry:nearby` | Read sanitised nearby riders list (`nearby`). |
| `telemetry:route` | Read route name, world, distance, grade, and upcoming sprint/climb (`route.*`). |
| `telemetry:segments` | Read active segment efforts and last completed segment (`segments.*`). |
| `storage:plugin` | Read/write/delete plugin-scoped KV data in `plugins.db` and save plugin settings. |
| `alerts:emit` | Emit rate-limited HUD alerts (`ALERT_RATE_LIMIT_MS = 3000` ms). |
| `network:fetch` | Perform server-proxied HTTPS `GET`/`HEAD` requests to `networkAllowlist` URLs. |
| `ws:subscribe` | Subscribe to live telemetry events (deferred for Tier 2 sandboxed iframes). |
| `hardware:desktop` | Reserved for desktop hardware integrations (not available to untrusted community tiers). |

---

## 6. Permission Granting and Revocation Rules

1. **Zero-permission default:** Newly installed plugins start with `enabled: false`, `status: "installed"`, and zero granted permissions.
2. **Manifest-bounded grants:** Only permissions declared in the installed plugin's `fshud-plugin.json` can be granted (`POST /api/plugins/:id/permissions`).
3. **Enable gate:** `PluginManager.enable()` checks that **all** permissions declared in `manifest.permissions` are granted; otherwise the plugin transitions to `blocked`.
4. **Immediate revocation:** Revoking a permission immediately:
   - Updates `plugins.db` and marks the plugin `blocked` if it was `enabled` and still requires that permission.
   - Advances the plugin's activation epoch via `broker.notifyPermissionRevoked(id)` so any in-flight `PluginExecutionContext` throws `Stale plugin execution context`.
   - Unregisters panels, revokes all active Tier 2 sandbox sessions for that plugin, and terminates any running Tier 3 WASM worker.

---

## 7. Plugin Lifecycle, Statuses, Dependencies, and Rollback

- **Statuses (`PluginLifecycleStatus`):**
  - `installed`: Validated and stored on disk (`<dataDir>/plugins/<id>/current/`), not yet enabled.
  - `enabled`: API-compatible, dependencies satisfied, all declared permissions granted, panels/WASM validated and active.
  - `disabled`: Explicitly disabled by the host user; panels unregistered and runtime contexts/sessions/workers terminated.
  - `blocked`: Incompatible `apiVersion`, missing dependency, or missing required permission grant.
  - `error`: Corrupt/missing manifest, invalid declarative/sandboxed panel, or invalid WASM package.
- **Dependencies:** Checked via `dependencies` semver ranges against currently `enabled` plugins. If a dependency is disabled, uninstalled, updated incompatibly, or rolled back incompatibly, `reconcileDependents()` marks dependent plugins `blocked`, unregisters their panels, and invalidates their runtime contexts, sandbox sessions, and WASM workers.
- **Updates & Rollback:**
  - Updating (`allowUpdate: true`) moves `current/` to `previous/`, stages and validates the new package, and swaps atomically.
  - `POST /api/plugins/:id/rollback` swaps `previous/` back to `current/`, invalidates contexts/sessions/workers, unregisters old panels, re-validates the restored version, and re-registers panels if still eligible and enabled. If rollback fails mid-swap, `current/` and its panels are restored.

---

## 8. Plugin Settings and Storage API (Including Quotas)

- **Plugin KV Store (`plugins.db`, `plugin_kv` table):**
  - **Total quota per plugin:** `1 MB` (`MAX_PLUGIN_KV_QUOTA_BYTES = 1024 * 1024`).
  - **Max single value size:** `64 KB` (`MAX_PLUGIN_KV_VALUE_BYTES = 64 * 1024`).
  - **Key pattern:** `/^[a-zA-Z0-9._:-]{1,128}$/` (`__proto__`, `constructor`, `prototype` blocked).
- **Settings (`POST /api/plugins/:id/settings`):**
  - Host-only endpoint validating partial updates against `manifest.settings` (undeclared keys, invalid types, out-of-range numbers, and invalid `select` values are rejected).
  - Requires `storage:plugin` permission; validated settings are persisted under key `"settings"` in the plugin's KV namespace via `HostCapabilityBroker.setStorageItem`.

---

## 9. Tier 1 Declarative Panel Schema and Component Reference

Validated by `shared/declarativePanel.ts` (`DECLARATIVE_SCHEMA_VERSION = 1`):

- **Limits:**
  - `MAX_NESTING_DEPTH = 6`
  - `MAX_COMPONENT_COUNT = 64`
  - `MAX_TEXT_LENGTH = 240`
  - `MAX_LIST_TABLE_ITEMS = 25`
  - `MAX_DATA_BINDINGS = 32`
  - `refreshMs`: `250`–`60000` ms (`MIN_REFRESH_MS` to `MAX_REFRESH_MS`, max 4 Hz)
- **12 Whitelisted Component Types (`ALLOWED_DECLARATIVE_COMPONENTS`):**
  1. `text` (`text`, `tone`)
  2. `heading` (`text`, `level`: `1 | 2 | 3`, `tone`)
  3. `metric` (`label`, `value`, `unit`, `tone`)
  4. `metric-group` (`children`)
  5. `badge` (`text` or `label`, `tone`)
  6. `progress-bar` (`label`, `progress`, `max`, `tone`)
  7. `card` (`title`, `children`, `tone`)
  8. `list` (`itemsBind`, `itemLabelKey`, `itemValueKey`, `maxItems`)
  9. `divider`
  10. `table` (`itemsBind`, `columns: [{ key, label }]`, `maxItems`)
  11. `status` (`label`, `text` or `value`, `tone`)
  12. `chart` (`chartType`: `'bar' | 'sparkline'`, `seriesBind`, `valueKey`, `maxItems`, `tone`)
- **Approved Binding Prefixes:** `watching.`, `nearby`, `route.`, `segments.`, `settings.`.
- **Binding Formats:** `'number' | 'integer' | 'decimal1' | 'decimal2' | 'duration_ms' | 'percent'`.

### Example `panels/main.json`

```json
{
  "schemaVersion": 1,
  "id": "glance",
  "title": "Power Glance",
  "refreshMs": 500,
  "root": {
    "type": "card",
    "title": { "bind": "settings.headerLabel", "fallback": "Live Effort" },
    "children": [
      {
        "type": "heading",
        "level": 2,
        "text": { "bind": "watching.name", "fallback": "Waiting for rider..." }
      },
      {
        "type": "metric-group",
        "children": [
          {
            "type": "metric",
            "label": "Power",
            "value": { "bind": "watching.power", "format": "integer" },
            "unit": "W",
            "tone": "pink"
          },
          {
            "type": "metric",
            "label": "Heart Rate",
            "value": { "bind": "watching.heartrate", "format": "integer" },
            "unit": "bpm"
          }
        ]
      }
    ]
  }
}
```

---

## 10. Tier 2 Sandbox Architecture, CSP, and Bridge Protocol

Tier 2 panels run inside `<iframe sandbox="allow-scripts">` with an opaque `null` origin and a per-session host-injected Content Security Policy:

```text
default-src 'none'; script-src 'nonce-<nonce>'; style-src 'nonce-<nonce>' 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'
```

- **Size & Rate Limits (`shared/sandboxedPanel.ts`):**
  - Max HTML entry: `512 KB`; max per local asset: `256 KB`; max assembled document: `1 MB`.
  - Max bridge message: `64 KB` (`MAX_BRIDGE_MESSAGE_BYTES`); max rate: `20` messages/sec (`MAX_BRIDGE_MESSAGES_PER_SEC`).
  - Max iframes per plugin: `2`; max total active sandbox panels: `6`.
  - Handshake/request timeouts: `5,000 ms`.
- **Bridge Handshake & Capabilities:**
  - Host → Iframe: `fs-host:hello` (`{ sessionId }`), `fs-host:init` (`{ sessionId, settings, pluginId, panelId }`), `fs-host:telemetry` (`{ sessionId, telemetry }`), `fs-host:response` (`{ sessionId, requestId, ok, result?, error? }`), `fs-host:teardown` (`{ sessionId }`).
  - Iframe → Host: `fs-plugin:ready`, `fs-plugin:ping`, `fs-plugin:request` (`{ type, sessionId, requestId, capability, payload }`).
  - Allowed `capability` values: `'telemetry:get'`, `'storage:get'`, `'storage:set'`, `'storage:delete'`, `'alert:emit'`, `'network:fetch'`.

### Example Tier 2 Message Exchange

```js
let sessionId = null;

window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'fs-host:hello') {
    sessionId = msg.sessionId;
    window.parent.postMessage({ type: 'fs-plugin:ready', sessionId }, '*');
  } else if (msg.type === 'fs-host:init') {
    window.parent.postMessage(
      {
        type: 'fs-plugin:request',
        sessionId,
        requestId: 'req-1',
        capability: 'telemetry:get',
        payload: {},
      },
      '*'
    );
  }
});
```

---

## 11. Tier 3 WASM Architecture, ABI, Imports, and Limits

Tier 3 plugins execute inside a dedicated `node:worker_threads` worker (`server/src/plugins/wasmWorkerBootstrap.ts`) using V8 `WebAssembly.validate()` + `WebAssembly.compile()`.

- **Execution & Resource Limits (`shared/wasmPlugin.ts`):**
  - Max `.wasm` binary: `512 KB` (`MAX_WASM_BINARY_BYTES`).
  - Max linear memory: `16` pages = `1 MB` (`MAX_WASM_MEMORY_PAGES = 16`).
  - Max I/O payload/output: `64 KB` (`MAX_WASM_IO_BYTES`).
  - Watchdog timeout: `250 ms` (`WASM_EXECUTION_TIMEOUT_MS`) enforced by `worker.terminate()`.
  - Worker V8 limits: `32 MB` old gen, `16 MB` young gen, `2 MB` stack (`WORKER_RESOURCE_LIMITS`).
  - Concurrency: `1` worker per plugin, `4` total host-wide.
- **Allowed Imports (`env` + `fs_host_v1`):**
  - `env.memory`: `WebAssembly.Memory` (initial 1, max 16 pages).
  - `fs_host_v1.telemetry_read(outPtr: i32, outMaxLen: i32) -> i32`
  - `fs_host_v1.storage_get(keyPtr: i32, keyLen: i32, outPtr: i32, outMaxLen: i32) -> i32`
  - `fs_host_v1.storage_set(keyPtr: i32, keyLen: i32, valPtr: i32, valLen: i32) -> i32` (max 32 ops/run)
  - `fs_host_v1.storage_delete(keyPtr: i32, keyLen: i32) -> i32`
  - `fs_host_v1.alert_emit(titlePtr: i32, titleLen: i32, detailPtr: i32, detailLen: i32, severityCode: i32) -> i32` (max 8 alerts/run; `0=info`, `1=warn`, `2=danger`)
  - *Note:* `network:fetch` is excluded from `fs_host_v1`. Side effects (`storage_set`, `storage_delete`, `alert_emit`) are staged in the worker and re-validated + executed on the main thread via `HostCapabilityBroker`.
- **Guest Exports:**
  - `fs_compute(inPtr: i32, inLen: i32) -> i32 | i64` (configurable via `compute.exportName`). Returning `i32` yields `{ value: n }`; returning `i64` encodes `(outPtr << 32) | outLen` for UTF-8 JSON output.
  - Optional `fs_alloc(size: i32) -> i32` and `fs_dealloc(ptr: i32, size: i32)`.

### Example WAT (`templates/plugins/tier3-wasm-compute/compute.wat`)

```wat
(module
  (import "env" "memory" (memory 1))
  (import "fs_host_v1" "telemetry_read" (func $telemetry_read (param i32 i32) (result i32)))

  (func (export "fs_compute") (param $in_ptr i32) (param $in_len i32) (result i32)
    (call $telemetry_read (i32.const 0) (i32.const 4096))
  )
)
```

---

## 12. Security Model and Common Development Mistakes

- **No direct network from Tier 2:** `connect-src 'none'` blocks `fetch()`, `XHR`, and `WebSocket` inside the iframe. Always use the `network:fetch` bridge capability with an explicit `https://` `networkAllowlist`.
- **No inline event handlers or external CDNs in Tier 2:** Use relative local `./app.js` / `./style.css` files referenced in `ui/index.html`; the host rewrites and nonces local scripts/styles safely.
- **No `eval` / `Function` / HTML injection:** Declarative panels reject `<script>`, `<iframe>`, `on*=` attributes; Tier 2 CSP omits `unsafe-eval`.
- **Do not embed tokens or expect credentials:** Plugins never receive `hostToken`, `pairToken`, or `obsToken`.
- **Archive hygiene:** `safeZip.ts` rejects symlinks, `..` traversal, duplicate/case-colliding paths, ZIP64, encrypted entries, and Windows reserved filenames (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`).
- **Host-only management:** Pair and OBS clients receive `403 Forbidden` on all `/api/plugins/*` management endpoints (`install`, `validate`, `permissions`, `settings`, `logs`, `diagnostics`, `enable`, `disable`, `rollback`, `DELETE`).

---

## 13. API Compatibility and Supported Platforms

- `apiVersion` in `fshud-plugin.json` is checked against `HOST_PLUGIN_API_VERSION` (`2.0.0`) using `isSemverCompatible()`.
- Incompatible plugins can be inspected/validated, but **cannot** be enabled (they enter `blocked` status). `POST /api/plugins/validate` reports `apiCompatible: false` before installation.
- `platforms` declares intended support across `windows`, `macos`, `linux`, `android`, and `web`. Tier 1 and Tier 2 panels render in Electron and browser dashboards; Tier 3 WASM workers run on the Node/Electron server host.

---

## 14. CLI Installation and Usage

Build the server once before using the CLI (`server/dist/plugins/pluginPackager.js` is required):

```bash
npm --prefix server run build
```

Commands from [package.json](file:///C:/Users/adamj/.gemini/antigravity/scratch/zwift-chase-api/package.json):

```bash
# Scaffold a new plugin (declarative | sandboxed-ui | worker)
npm run plugin:create -- my-power-card --tier declarative

# Validate a plugin directory locally
npm run plugin:validate -- com.community.my-power-card

# Create a deterministic .fshud-plugin.zip archive
npm run plugin:pack -- com.community.my-power-card --out my-power-card.fshud-plugin.zip
```

---

## 15. Installing and Managing Plugins Through the HUD

In the Electron desktop app (host role, outside OBS mode):
1. Open **Settings → PLUGINS** (`PluginsManagerSection`).
2. Click **Select Plugin ZIP** (native `.zip` picker via Electron preload `selectPluginZip`), review the `POST /api/plugins/validate` summary, and click **Install** (or **Update** if already installed).
3. Select the plugin in the list, review each requested permission individually, and **Grant** the required permissions.
4. Click **Enable** in **Lifecycle Actions** to activate panels/compute.
5. Configure declared settings in the **Settings** section and click **Save Settings**.
6. Use **Disable**, **Roll Back**, or **Uninstall** (with inline confirmation) as needed.

---

## 16. Debugging Using Logs and Diagnostics

- **In-HUD Logs:** Select a plugin and open its **Logs** section (`GET /api/plugins/:id/logs`), which shows bounded, redacted lifecycle and runtime entries (up to 200 stored / 100 returned).
- **Support Diagnostics Export:** Click **Export Diagnostics** (`GET /api/plugins/:id/diagnostics`) to save a sanitized `<pluginId>-diagnostics.json` report via Electron's atomic save dialog. Secrets, tokens, filesystem paths, and private setting/KV values are automatically stripped.
- **Tier 3 Runtime API:** Trigger a compute pass with `POST /api/plugins/runtime/compute/:pluginId` and inspect the latest output with `GET /api/plugins/runtime/compute/:pluginId/latest`.

---

## 17. Troubleshooting and Common Errors

| Symptom / Error | Likely Cause & Resolution |
|---|---|
| `Server build not found` when running CLI | Run `npm --prefix server run build` first. |
| Plugin stays `blocked` after install | Grant all permissions listed in `fshud-plugin.json`, verify `apiVersion` matches `2.0.0`, and ensure all `dependencies` are installed and enabled. |
| `403 Forbidden` on `/api/plugins/*` | Management routes are host-only; use the Electron desktop host rather than a paired browser or OBS source. |
| Tier 2 `fetch()` blocked in iframe | Direct network calls are blocked by `connect-src 'none'`. Use `fs-plugin:request` with `capability: "network:fetch"` and an `https://` `networkAllowlist`. |
| Tier 3 `Disallowed WASM import` | Only `env.memory` and the five `fs_host_v1` functions are permitted. |
| Tier 3 timeout (`250 ms`) | Reduce per-call work inside `fs_compute`; infinite loops are terminated by the watchdog. |

---

## 18. Complete End-to-End Example Workflow

```bash
# 1. Ensure server build is current
npm --prefix server run build

# 2. Scaffold a Tier 1 plugin
npm run plugin:create -- cadence-glance --tier declarative

# 3. Validate and pack
npm run plugin:validate -- com.community.cadence-glance
npm run plugin:pack -- com.community.cadence-glance
```

Then in the Electron HUD:
1. Open **Settings → PLUGINS** → select `com.community.cadence-glance-1.0.0.fshud-plugin.zip` → **Install**.
2. Grant `telemetry:watching` and `telemetry:route` → click **Enable**.
3. Open the registered panel from the HUD dock, adjust **Header Label** in **Settings**, and verify live telemetry updates.
4. Inspect **Logs** or **Export Diagnostics** if troubleshooting.
5. Click **Disable**, **Roll Back** (after an update), or **Uninstall** to cleanly remove files, panels, and KV storage.

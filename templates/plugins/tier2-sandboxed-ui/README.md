# Tier 2 Sandboxed UI Plugin Template

This starter plugin (`com.example.tier2-sandboxed-widget`) demonstrates a custom HTML/CSS/JS panel running inside an isolated `<iframe sandbox="allow-scripts">` with an opaque `null` origin and strict host-enforced Content Security Policy.

## 1. Sandbox Architecture & CSP Restrictions

- **Opaque origin:** The iframe runs with `sandbox="allow-scripts"` (no `allow-same-origin`), giving it an opaque `null` origin isolated from the HUD DOM, storage, and tokens.
- **Host-injected CSP:**
  `default-src 'none'; script-src 'nonce-<nonce>'; style-src 'nonce-<nonce>' 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`
- **Prohibited inside the iframe:** Direct `fetch()`, `XMLHttpRequest`, `WebSocket` (`connect-src 'none'`), external `<script>`/`<link>` CDNs, inline `<script>` without host nonces, `eval`/`Function`, and `localStorage`/cookie access to host credentials.
- **Bridge limits:** `64 KB` max message (`MAX_BRIDGE_MESSAGE_BYTES`), `20 msg/s` rate limit (`MAX_BRIDGE_MESSAGES_PER_SEC`), `5,000 ms` handshake/request timeout.

## 2. Handshake & Bridge Protocol

1. **Host → Plugin (`fs-host:hello`):** `{ type: "fs-host:hello", sessionId }`
2. **Plugin → Host (`fs-plugin:ready`):** `{ type: "fs-plugin:ready", sessionId }`
3. **Host → Plugin (`fs-host:init`):** `{ type: "fs-host:init", sessionId, settings, pluginId, panelId }`
4. **Host → Plugin (`fs-host:telemetry`):** `{ type: "fs-host:telemetry", sessionId, telemetry }`
5. **Plugin → Host (`fs-plugin:request`):**
   - `telemetry:get`: `{ type: "fs-plugin:request", sessionId, requestId, capability: "telemetry:get", payload: {} }`
   - `storage:get`: `{ ..., capability: "storage:get", payload: { key: "visitCount" } }`
   - `storage:set`: `{ ..., capability: "storage:set", payload: { key: "visitCount", value: 1 } }`
   - `storage:delete`: `{ ..., capability: "storage:delete", payload: { key: "visitCount" } }`
   - `alert:emit`: `{ ..., capability: "alert:emit", payload: { title, detail, severity } }`
   - `network:fetch`: `{ ..., capability: "network:fetch", payload: { url: "https://...", method: "GET" } }` (requires `network:fetch` permission and an `https://` `networkAllowlist` entry)
6. **Host → Plugin (`fs-host:response`):** `{ type: "fs-host:response", sessionId, requestId, ok, result, error }`
7. **Host → Plugin (`fs-host:teardown`):** `{ type: "fs-host:teardown", sessionId }`

In `ui/app.js`, this template demonstrates `telemetry:get`, live `fs-host:telemetry` updates, and `storage:get` / `storage:set` (`visitCount`) using the declared `storage:plugin` permission.

## 3. Create, Validate & Package

```bash
npm --prefix server run build
npm run plugin:create -- my-widget --tier sandboxed-ui
npm run plugin:validate -- templates/plugins/tier2-sandboxed-ui
npm run plugin:pack -- templates/plugins/tier2-sandboxed-ui
```

## 4. Install, Grant Permissions & Debug

1. Open **Settings → PLUGINS** in the Electron HUD, select the `.zip`, and click **Install**.
2. Grant `telemetry:watching` and `storage:plugin`, then click **Enable**.
3. Open **Sandboxed Widget** from the HUD dock and verify the power/HR readout and session counter increment across reloads.
4. Check **Logs** or **Export Diagnostics** if a bridge request fails (e.g. missing permission or rate limit exceeded).

See [Plugin Developer Guide](../../../docs/PLUGIN_DEVELOPER_GUIDE.md) for the complete bridge and security reference.

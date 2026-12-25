# Tier 1 Declarative UI Plugin Template

This starter plugin (`com.example.tier1-power-glance`) renders a host-controlled HUD panel using validated JSON (`panels/main.json`) and approved telemetry/settings bindings (`watching.*`, `route.*`, `settings.*`), with zero plugin JavaScript execution.

## 1. What This Example Does

- Displays a `card` whose title binds to `settings.headerLabel` (default `"Live Effort"`).
- Shows the currently watched rider's `watching.name`, `watching.power` (`W`), and `watching.heartrate` (`bpm`) inside a `metric-group`.
- Shows active route progress via a `progress-bar` bound to `route.routeName` and `route.progressPct`.
- Requests `telemetry:watching` and `telemetry:route` in `fshud-plugin.json`.

## 2. Create Your Own Plugin from This Template

Ensure the server build exists first, then scaffold with `plugin:create`:

```bash
npm --prefix server run build
npm run plugin:create -- my-power-glance --tier declarative
```

This creates `com.community.my-power-glance/` with `fshud-plugin.json` and `panels/main.json`.

## 3. Manifest & Declarative Panel Structure

- `fshud-plugin.json`: Declares `tier: "declarative"`, `apiVersion: "^2.0.0"`, `permissions: ["telemetry:watching", "telemetry:route"]`, `panels[0].entry: "panels/main.json"`, and `settings` (`headerLabel`).
- `panels/main.json`: Uses `schemaVersion: 1`, `refreshMs: 500` (allowed range: `250`–`60000` ms), and whitelisted components (`card`, `heading`, `metric-group`, `metric`, `progress-bar`).
- Supported component types (12 total): `text`, `heading`, `metric`, `metric-group`, `badge`, `progress-bar`, `card`, `list`, `divider`, `table`, `status`, `chart`.
- Allowed binding prefixes: `watching.`, `nearby`, `route.`, `segments.`, `settings.`.
- `settings.headerLabel` binds to the root card title via:

```json
"title": { "bind": "settings.headerLabel", "fallback": "Live Effort" }
```

## 4. Validate & Package

```bash
npm run plugin:validate -- templates/plugins/tier1-declarative
npm run plugin:pack -- templates/plugins/tier1-declarative
```

`plugin:pack` produces a deterministic `.fshud-plugin.zip` archive (for example `com.example.tier1-power-glance-1.0.0.fshud-plugin.zip`).

## 5. Install, Grant Permissions & Enable in the HUD

1. Open the Electron desktop HUD (host mode) and go to **Settings → PLUGINS**.
2. Click **Select Plugin ZIP**, choose the generated `.zip`, review the validation summary, and click **Install**.
3. Select **Tier 1 Power Glance** in the plugin list.
4. Individually **Grant** `telemetry:watching` and `telemetry:route` (permissions are never auto-granted).
5. Click **Enable** under **Lifecycle Actions**.

## 6. Inspect & Debug

- Open the **Power Glance** panel (`plugin:com.example.tier1-power-glance:glance`) from the HUD dock.
- Update **Header Label** in the plugin's **Settings** section (note: saving settings requires `storage:plugin` if your plugin declares settings persistence).
- Check the **Logs** section or click **Export Diagnostics** in **Settings → PLUGINS** if validation, permissions, or rendering fail.

For full schema limits and troubleshooting, see [Plugin Developer Guide](../../../docs/PLUGIN_DEVELOPER_GUIDE.md).

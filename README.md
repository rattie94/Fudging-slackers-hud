# Fudging Slacker Hud — Standalone Zwift Tactical & Chase Overlay

A 100% independent local Zwift telemetry API (`http://localhost:1080` + `ws://localhost:1080/api/ws/events`) and floating always-on-top F1-style chase timing HUD.

## Live Data Sources (Standalone)

1. **Direct Zwift Account & Event Sync** (`POST /api/zwift/connect`, `GET /api/zwift/events`, `POST /api/zwift/select-event`)
   - Authenticates directly with Zwift OAuth to load your rider weight, upcoming/active events, pen start delays, and route distance.
2. **Zwift Desktop `Log.txt` Auto-Watcher** (`GET /api/zwift/log`)
   - Automatically tails `%USERPROFILE%\Documents\Zwift\Logs\Log.txt` on Windows to detect active world, event subgroup/pen, and rider ID.
3. **Direct Smart Trainer / Power Meter (BLE)**
   - Built-in Web Bluetooth support (`FTMS` & `Cycling Power`) streams live watts and speed straight into `POST /api/zwift/ingest`.
4. **Built-in Live Race Simulator**
   - Active by default so you can test and rehearse chase pacing anytime.

## Running as a Floating Always-on-Top Window

```powershell
cd C:\Users\adamj\.gemini\antigravity\scratch\zwift-chase-api
npm run desktop
```

- Automatically starts the embedded local API server + dashboard in a **frameless, always-on-top** window (`screen-saver` level, floats over Zwift in Borderless Windowed mode).
- **Controls in Top Bar:**
  - Drag anywhere on the empty header bar to reposition
  - **Opacity slider** (`45%`–`100%`)
  - **Pin toggle** (Always-on-Top on/off)
  - **Click-Through Lock** (or press **`Ctrl+Shift+L`** globally while riding so mouse clicks pass through to Zwift)
  - **Compact HUD toggle** (shrinks to a sleek mini floating chase widget)

## Running in Browser Only

```powershell
npm run dev
```

- Local API + WebSocket: `http://localhost:1080`
- Dashboard UI: `http://localhost:5173`

## Plugin Development

- [Plugin Developer Guide](docs/PLUGIN_DEVELOPER_GUIDE.md) — Manifest v2 reference, Tier 1/2/3 runtimes, permissions, security model, CLI (`plugin:create`, `plugin:validate`, `plugin:pack`), and HUD management workflow.
- Starter templates: `templates/plugins/tier1-declarative/`, `templates/plugins/tier2-sandboxed-ui/`, and `templates/plugins/tier3-wasm-compute/`.

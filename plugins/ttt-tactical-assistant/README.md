# TTT Tactical Assistant (v2 Sandboxed UI Plugin)

Universal Team Time Trial paceline, roster, gap-trend, and tactical intelligence dashboard for Fudging Slackers HUD.

## Permissions

- `telemetry:watching`: Watched rider power, speed, draft, and gradient.
- `telemetry:nearby`: Nearby riders for pack, roster, and gap-trend tracking.
- `telemetry:event`: Read-only Universal Event Summary (event name, format, confidence, pen schedules, and entrant counts without personal rider lists).
- `storage:plugin`: Persist team rosters, pull durations, selected pen, and alert thresholds.
- `alerts:emit`: Optional throttled tactical alerts (dropped riders, rotation due, excess pace).
- `squad:sync`: Host-mediated Direct Connect / NetSync room participation, peer telemetry snapshot, and team callouts (respects host-owned Settings Hub rooms).

## Coexistence & Future Migration Path

- **Legacy built-in TTT panel (`id: "ttt"`)** remains untouched in `shared/panelRegistry.ts` (`TttSquadWindow.tsx` + `TttTacticalPanel.tsx`) along with its `NetSync` (`/api/squad/room`), `/api/ttt/config`, speech synthesis, and Discord debrief export.
- **This v2 plugin (`id: "org.fshud.ttt-tactical-assistant"`, panel `id: "ttt-tactical-assistant"`)** uses a distinct panel ID and isolated `plugin_kv` storage, so both can be enabled side by side with zero collisions.
- **Future migration (not auto-executed):** Once users validate the v2 plugin, a future opt-in import button could read legacy preferences (team tag, target W/kg, pull target) without deleting or altering legacy `state.json` data.

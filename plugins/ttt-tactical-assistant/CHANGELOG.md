# Changelog — TTT Tactical Assistant

## 1.4.0
- Integrated **Direct Connect / NetSync** via the Host Capability Broker (`squad:sync` permission and `squad:get`, `squad:generateCode`, `squad:join`, `squad:leave`, `squad:callout` capabilities).
- Added compact Direct Connect UI with room code input, secure code generator, copy button, local role selector (`Target` / `Chaser`), connect/leave controls, connected peer list (role, power, W/kg, W' balance, peer-reported gap, live/stale state), and team callout / `TTT_SYNC:` feed.
- Preserves host-owned Settings Hub rooms in read-only mode, cleans up plugin-owned rooms on leave/disable/uninstall/revocation/teardown, and never overwrites local paceline, roster, or pull-timer configuration.

## 1.3.0
- Added configurable **Voice & Speech Callouts** (`ui/voice.js`) using the sandboxed browser Web Speech API (`speechSynthesis`) with zero additional permissions.
- Supports announcement categories (`pull`, `rotation`, `gap`, `dropped`, `tactical`, `event`), OS voice selection, speech rate, volume, per-category cooldowns, duplicate suppression, priority queue interruption for critical alerts, and immediate **Silence** control.

## 1.2.0
- Integrated read-only Universal Event Summary (`telemetry:event` permission) via the Host Capability Broker.
- Added compact Event Context card showing active event name, TTT/format confidence, pen selector, Norwegian local start time (`Europe/Oslo`), and event entrant count (distinct from configured team roster).
- Preserves manual pen selections, manual rosters, and rider tags across event changes; displays clear warnings for `LOW` confidence, non-TTT events, missing data, or ungranted/revoked `telemetry:event` permission.

## 1.1.0
- Promoted **TTT Tactical Assistant** (`org.fshud.ttt-tactical-assistant`) as the primary TTT dashboard in Fudging Slackers HUD.
- Legacy built-in `ttt` panel hidden from dock and panel catalog to prevent duplicate TTT entries.
- Added `v1.1.0` status indicator and verified seamless in-place upgrade & rollback preserving `plugin_kv` roster/settings.

## 1.0.0
- Initial Tier 2 (`sandboxed-ui`) release with dark charcoal + pink/orange race-engineering UI.
- Universal Roster, Tag, and Auto-Pack modes with Zwift ID matching and persistent `storage:plugin` configuration.
- Gap-trend tracking (`CLOSING` / `STABLE` / `OPENING`), scoring-wheel tracking, tactical recommendations with confidence, and throttled `alerts:emit` notifications.

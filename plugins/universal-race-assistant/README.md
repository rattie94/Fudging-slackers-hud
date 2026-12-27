# Universal Race Assistant (`org.fshud.universal-race-assistant`)

Version `1.0.0` — Tier 2 Sandboxed UI Plugin for Fudging Slacker HUD.

## Features
- **8-Tab Race Dashboard**: LIVE RACE, PEN RIDERS, THREATS, BREAKAWAYS, PERFORMANCE, LADDER, VOICE & MUSIC, and SETTINGS.
- **Host-Driven Intelligence**: Consumes Phase 6F.3 `UniversalRaceIntelligenceOrchestrator` snapshots via the Capability Broker (`telemetry:intelligence`).
- **Voice Coach**: Web Speech API (`speechSynthesis`) with priority queue, critical interruption, 18 announcement categories, per-category cooldowns, duplicate suppression, stale-telemetry suppression, and on-demand briefings.
- **Windows Music Coexistence**: Uses Phase 6F.2 host WASAPI / media-key service (`audio:getCapabilities`, `audio:duck`, `audio:restore`, `audio:mediaPlayPause`) with `MUSIC_CONTINUES`, `AUTOMATIC_DUCKING`, `PAUSE_MUSIC`, and `MIX_WITHOUT_DUCKING`.

## Required Permissions
- `telemetry:watching`, `telemetry:nearby`, `telemetry:route`, `telemetry:event`, `telemetry:groups`, `telemetry:pen_entrants`, `telemetry:race_history`
- `storage:plugin`, `alerts:emit`, `audio:control`

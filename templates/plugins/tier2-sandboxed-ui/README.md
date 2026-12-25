# Tier 2 Sandboxed UI Plugin Template

This starter plugin runs inside an isolated `<iframe sandbox="allow-scripts">` with an opaque `null` origin and strict host-enforced CSP.

## Handshake & Bridge Protocol

1. Host sends `fs-host:hello` with `{ sessionId }`.
2. Plugin replies `fs-plugin:ready` with `{ sessionId }`.
3. Host sends `fs-host:init` and periodic `fs-host:telemetry` updates.
4. Plugin can request capabilities via `fs-plugin:request` (`telemetry:get`, `storage:get`, `storage:set`, `storage:delete`, `alert:emit`, `network:fetch`).

## Validate & Package

```bash
npm run plugin:validate -- templates/plugins/tier2-sandboxed-ui
npm run plugin:pack -- templates/plugins/tier2-sandboxed-ui
```

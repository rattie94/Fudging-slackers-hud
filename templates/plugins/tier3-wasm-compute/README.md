# Tier 3 Restricted WASM Compute Template

This starter plugin executes headless WebAssembly inside an isolated `node:worker_threads` worker using the `fs_host_v1` ABI (`telemetry_read`, `storage_get`, `storage_set`, `storage_delete`, `alert_emit`).

## Reproducible Build

To rebuild `compute.wasm` from `compute.wat` using `wat2wasm` (WABT):

```bash
wat2wasm compute.wat -o compute.wasm
```

## Validate & Package

```bash
npm run plugin:validate -- templates/plugins/tier3-wasm-compute
npm run plugin:pack -- templates/plugins/tier3-wasm-compute
```

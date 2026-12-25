# Tier 3 Restricted WASM Compute Template

This starter plugin (`com.example.tier3-wasm-compute`) executes headless WebAssembly inside a dedicated, terminable `node:worker_threads` worker using the `fs_host_v1` ABI.

## 1. What This Example Computes

`compute.wat` exports `fs_compute(in_ptr: i32, in_len: i32) -> i32`, which calls `fs_host_v1.telemetry_read(0, 4096)` to copy sanitised watched-rider telemetry JSON into linear memory `[0..4096)` and returns the byte count (or a negative error code) as `{ value: <bytes> }`.

## 2. `fs_host_v1` ABI & Execution Limits

- **Allowed imports:**
  - `env.memory`: `WebAssembly.Memory` (1–16 pages, max `1 MB`)
  - `fs_host_v1.telemetry_read(outPtr: i32, outMaxLen: i32) -> i32`
  - `fs_host_v1.storage_get(keyPtr: i32, keyLen: i32, outPtr: i32, outMaxLen: i32) -> i32`
  - `fs_host_v1.storage_set(keyPtr: i32, keyLen: i32, valPtr: i32, valLen: i32) -> i32`
  - `fs_host_v1.storage_delete(keyPtr: i32, keyLen: i32) -> i32`
  - `fs_host_v1.alert_emit(titlePtr: i32, titleLen: i32, detailPtr: i32, detailLen: i32, severityCode: i32) -> i32`
- **Output format:** Returning `i32` produces `{ value: n }`. Returning `i64` packs `(outPtr << 32) | outLen` to return UTF-8 JSON from linear memory (use optional `fs_alloc` / `fs_dealloc` exports when accepting/returning dynamic buffers).
- **Limits:** `512 KB` max `.wasm` binary, `16` memory pages (`1 MB`), `64 KB` max I/O, `250 ms` watchdog timeout, `1` worker per plugin (`4` total host-wide), `network:fetch` excluded.

## 3. WAT Source & Reproducible Build (WABT)

The prebuilt `compute.wasm` is compiled from `compute.wat`. If you only want to test or package this template as-is, you can use the supplied `compute.wasm` directly without installing WABT.

To modify and rebuild `compute.wasm` from `compute.wat`, install WABT (`wat2wasm`):
- **Windows:** `winget install WebAssembly.WABT` (or `scoop install wabt` / download WABT release binaries)
- **macOS:** `brew install wabt`
- **Linux (Debian/Ubuntu):** `sudo apt-get install wabt`

Then compile:

```bash
wat2wasm compute.wat -o compute.wasm
```

## 4. Validate, Package & Install

```bash
npm --prefix server run build
npm run plugin:create -- my-compute --tier worker
npm run plugin:validate -- templates/plugins/tier3-wasm-compute
npm run plugin:pack -- templates/plugins/tier3-wasm-compute
```

Install the `.zip` in **Settings → PLUGINS**, grant `telemetry:watching`, and click **Enable**.

## 5. Runtime Invocation & Debugging

Trigger a compute pass (host/pair authenticated, OBS `403`) and inspect the latest output:

```bash
curl -X POST http://localhost:1080/api/plugins/runtime/compute/com.example.tier3-wasm-compute \
  -H "X-FS-Host-Token: <HOST_TOKEN>" \
  -H "Content-Type: application/json" \
  -d "{}"

curl http://localhost:1080/api/plugins/runtime/compute/com.example.tier3-wasm-compute/latest \
  -H "X-FS-Host-Token: <HOST_TOKEN>"
```

Check **Logs** or **Export Diagnostics** in **Settings → PLUGINS** for disallowed import errors, memory bounds errors, or `250 ms` watchdog timeouts.

See [Plugin Developer Guide](../../../docs/PLUGIN_DEVELOPER_GUIDE.md) for full details.

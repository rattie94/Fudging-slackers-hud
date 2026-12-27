# Fudging Slacker HUD 1.5.11 — Cross-Platform Release Qualification

**Branch:** `ci/phase-7.4a-linux-macos-artifacts`  
**HEAD Commit:** `eafa9d91f263b84455c5239d5f502f12b3d0c721`  
**Main Branch:** `83de6abb93e0f1bc966c53a8d3b30ecd0579f18f` (untouched)  
**Recommendation:** **READY WITH DOCUMENTED LIMITATIONS**

## 1. Artifact Inventory

| Platform | Arch | Filename | Size (bytes) | SHA-256 | Source Run |
|---|---|---|---:|---|---|
| Windows | `x64` | `Fudging-Slacker-Hud-Setup-1.5.11.exe` | 255,496,095 | `fa4d312f78244e868a2d13b2c574263503a2e87346c78666e2ef71bb5b568d43` | `52092226938` |
| Linux | `amd64` | `Fudging-Slacker-Hud-1.5.11-amd64.deb` | 84,881,506 | `5344bf014d927dab6775da6cf7fff113655ceacb91970f1592f09984657ef1a6` | `52092226938` |
| Linux | `x86_64` | `Fudging-Slacker-Hud-1.5.11-x86_64.AppImage` | 122,875,116 | `bb093182d5eb23728a767c7d4386767daa0a4509432efdd5a857e283c6341d0e` | `52092226938` |
| macOS Intel | `x64` | `Fudging-Slacker-Hud-1.5.11-x64.dmg` | 132,267,353 | `6b6c02717260d7392dc074a2a76c188f531995a503256791fba63e8b2ed25352` | `52100172881` |
| macOS Intel | `x64` | `Fudging-Slacker-Hud-1.5.11-x64.zip` | 130,846,114 | `003dd2aaa956299035db633c8e19de612cb116e40db46782e906ca6b5c0ac25d` | `52100172881` |
| macOS Apple Silicon | `arm64` | `Fudging-Slacker-Hud-1.5.11-arm64.dmg` | 127,639,860 | `95918d19cdf810abd6cd6223c45ca7e898cf66b6cac9730775f110c19ccfb640` | `52102244876` |
| macOS Apple Silicon | `arm64` | `Fudging-Slacker-Hud-1.5.11-arm64.zip` | 125,648,168 | `a9b32b3e67259b5822217d98b0e57ccd5ad0283e9cb3bf424eba801be4277c41` | `52102244876` |

## 2. User-Data & Upgrade Safety
- **Electron `userData` (`desktop/src/main.ts`):** `window-bounds.json`, `profiles.json`, `installed-shortcut-version.txt`, and Chromium `localStorage` live in `%APPDATA%\fudging-slacker-hud` (Windows), `~/Library/Application Support/fudging-slacker-hud` (macOS), and `~/.config/fudging-slacker-hud` (Linux).
- **Server & Plugin Data (`server/src/storage/store.ts`, `server/src/plugins/pluginStore.ts`, `server/src/plugins/pluginManager.ts`):** `state.json`, `secret.key`, `plugins.db`, and `plugins/` live in `%APPDATA%\Zwift Chase HUD` (Windows), `~/Library/Application Support/Zwift Chase HUD` (macOS), and `~/.config/Zwift Chase HUD` (Linux), overridable via `CHASE_DATA_DIR`.
- **Upgrade / Uninstall (Code & Configuration Inspection):** Based on source and packaging configuration inspection (not live install/uninstall runtime proof), Windows NSIS sets `"deleteAppDataOnUninstall": false` and `desktop/build/installer.nsh` only cleans updater/setup caches and shortcuts; macOS `.app` replacement and Linux `.deb` (`/opt/Fudging Slacker Hud`) / `.AppImage` never touch user-data directories.

## 3. Verification Scope & Limitations
- **Runtime testing:** No live macOS or Linux desktop runtime execution was performed; Windows NSIS internal archive contents were not extracted locally (`7z.exe` not installed on host).
- **Plugin Store:** Verified by automated unit tests (`server/test/githubPluginStore.test.js`, `pluginManager.test.js`, `pluginStore.test.js`, `pluginPackager.test.js` — 23/23 passing).

## 4. macOS Signing & Notarisation Requirements
- Current macOS builds are **unsigned and not notarised** (`CSC_IDENTITY_AUTO_DISCOVERY=false`).
- End users will encounter a Gatekeeper "unidentified developer" prompt on first launch unless bypassed via Right-Click → Open or Privacy & Security settings.
- To enable signed and notarised releases later, configure GitHub Secrets:
  - `MAC_CSC_LINK` (base64 `.p12` Developer ID Application certificate)
  - `MAC_CSC_KEY_PASSWORD`
  - `APPLE_ID`
  - `APPLE_APP_SPECIFIC_PASSWORD`
  - `APPLE_TEAM_ID`
- `desktop/package.json` (`hardenedRuntime: true`, `entitlements: "build/entitlements.mac.plist"`) and `.github/workflows/build.yml` (`-c.mac.notarize=true`) are already wired for those secrets.

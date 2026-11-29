# Nori 3.1, the Tauri version

This is the same Nori as `nori-desktop`: the same cat, animations, glasses, celebration, menu and reminders. It is built on **Tauri** instead of Electron. The cat page (`src/overlay.js`) is the Electron one unchanged. Only the line that talks to the app was swapped.

## Why it's smaller

Electron ships a whole Chromium browser inside every copy of the app. Tauri uses the browser engine the system already has: WebKit on macOS, WebView2 on Windows 10/11. The app part is a small Rust program.

| | Electron 2.0 | Tauri 3.1 |
|---|---|---|
| Mac download (.dmg, Apple silicon) | 119.6 MB | **1.7 MB** |
| Mac download (.dmg, Intel) | 126.8 MB | **1.8 MB** |
| Mac installed (Nori.app, Apple silicon) | 268.9 MB | **2.9 MB** |
| Mac installed (Nori.app, Intel) | – | **3.6 MB** |
| Windows installer (Setup .exe, x64) | 121.6 MB | **1.3 MB** |

3.1 builds the Rust part optimised for size (`opt-level = "z"`), which took about another 25% off the app.

## What's where

| Path | What it is |
|---|---|
| `src/index.html`, `src/overlay.js` | Nori herself: drawing, behaviour and reminders. |
| `src-tauri/src/lib.rs` | The window, tray menu, cursor/click/idle feed, and the window and icon sensor. |
| `src-tauri/resources/` | The same sensor helpers as before: `sensor.js` for Mac, `sensor-win.ps1` for Windows. |
| `src-tauri/tauri.conf.json` | App name, version, icons and installers. |
| `.github/workflows/tauri.yml` | Builds the Mac (Apple silicon and Intel) and Windows installers on GitHub. |

## Building

**On GitHub (easiest).** Push to the `tauri` branch of github.com/Chan-C-H/nori, or run the "Build Nori (Tauri)" action. The installers appear under the run's Artifacts.

**On your own computer.** This needs Rust (https://rustup.rs) and Node.js.

```
npm install
npx tauri build
```

The output lands in `src-tauri/target/release/bundle/`.

## Known differences from the Electron version

- Locking the screen no longer sends a separate "away" signal. The idle timer already covers it: after 5 minutes away, Nori welcomes you back.
- The Tauri version has its own app identity (`com.nori.desktopcat.tauri`), so its settings and macOS permissions are separate from the Electron Nori's.
- Desktop icons on a Mac: the first time Nori can't read them, macOS shows its "would like to control this computer using accessibility features" prompt and adds Nori to System Settings → Privacy & Security → Accessibility. Turn her on there. She notices within a few seconds and starts visiting your icons, with no relaunch needed. Each new unsigned build needs this permission again.

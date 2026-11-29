# Nori 3.0, the Tauri version

This is the same Nori as `nori-desktop`: the same cat, animations, glasses, celebration, menu and reminders. It is built on **Tauri** instead of Electron. The cat page (`src/overlay.js`) is the Electron one unchanged. Only the line that talks to the app was swapped.

## Why it's smaller

Electron ships a whole Chromium browser inside every copy of the app. Tauri uses the browser engine the system already has: WebKit on macOS, WebView2 on Windows 10/11. The app part is a small Rust program.

| | Electron 2.0 | Tauri 3.0 |
|---|---|---|
| Mac download (.dmg, Apple silicon) | 119.6 MB | **1.9 MB** |
| Mac download (.dmg, Intel) | 126.8 MB | **2.0 MB** |
| Mac installed (Nori.app, Apple silicon) | 268.9 MB | **3.8 MB** |
| Mac installed (Nori.app, Intel) | – | **4.2 MB** |
| Windows installer (Setup .exe, x64) | 121.6 MB | **1.4 MB** |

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
- On a Mac the first launch opens the Accessibility settings page if desktop icons can't be read. You turn Nori on there yourself, the same as before. Because this is a new app, macOS asks again even if the Electron Nori already had access.

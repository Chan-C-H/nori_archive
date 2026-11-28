<p align="center"><img src="assets/readme-icon.png" width="128" alt="Nori app icon"></p>

<h1 align="center">Nori</h1>

<p align="center">A little pixel-grid black cat who lives on your desktop wallpaper.<br>
She hops on your folders, follows your cursor, and reminds you to stretch and drink water.<br>
For <b>macOS</b> and <b>Windows</b>.</p>

<p align="center"><img src="docs/poses.png" width="720" alt="Nori walking, sitting, sleeping, crouching and swimming"></p>

## What Nori does

- **Lives on your wallpaper.** Every app window covers her, so she never gets in the way of your work. She only appears where you can see the bare desktop.
- **Hops on your desktop icons.** She jumps between folders and files, naps on top of them, and hides behind them with only her ears and swishing tail showing.
- **Follows your cursor.** Move the mouse over the desktop and she runs after it. When it stops, she leaps right onto that spot.
- **Runs to your clicks.** Click the wallpaper and she dashes over and pounces.
- **Stretch breaks.** Every 30–180 minutes (you choose) she walks over with a card and offers a 5-minute guided stretch break. Being away from the computer counts as a break.
- **Water glasses.** Ten little glasses sit in a clear box in the bottom-left corner. Click a glass each time you drink. Nori likes to sit on the box.
- **A celebration at 10 glasses.** Nori swims happily in a big glass of water, then the glasses empty for the next round.

<p align="center"><img src="docs/nori-on-glasses.png" width="420" alt="Nori sitting on the box of water glasses"> <img src="docs/celebration.png" width="190" alt="Nori swimming in the big glass"></p>

---

## Install Nori

Go to the **[Releases page](https://github.com/Chan-C-H/nori/releases/latest)** and download the file for your computer:

| Your computer | Download |
|---|---|
| Mac with Apple chip (M1, M2, M3, M4…) | `Nori-x.y.z-mac-arm64.dmg` |
| Mac with Intel chip | `Nori-x.y.z-mac-x64.dmg` |
| Windows PC (most PCs) | `Nori-Setup-x.y.z-x64.exe` |
| Windows on ARM (e.g. Surface Pro X) | `Nori-Setup-x.y.z-arm64.exe` |

Not sure which Mac you have? Apple menu  → **About This Mac** → look at **Chip** (or **Processor**).

### macOS

1. Open the downloaded `.dmg` and drag **Nori** into **Applications**.
2. Open **Nori** from Applications. Nori isn't from the App Store, so macOS will say it can't check her. That's expected:
   - Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** next to the message about Nori. Confirm with your password.
   - If macOS instead says *"Nori is damaged and can't be opened"*, open **Terminal**, paste `xattr -cr /Applications/Nori.app`, press Return, and open Nori again.
3. Nori drops onto your desktop. Her home is the **little cat icon in the menu bar** at the top of the screen.
4. **So she can play with your desktop icons**, macOS will ask:
   - *"Nori would like to control this computer using accessibility features"* → click **Open System Settings** and turn on **Nori**.
   - *"Nori wants to control System Events"* → click **Allow**.

   She notices within a minute, no restart needed. Without these she still lives on your wallpaper; she just won't visit your icons.
5. Optional: she starts automatically when you log in. You can turn that off in her menu.

### Windows

1. Run the downloaded **`Nori-Setup-….exe`**.
2. Windows SmartScreen may say *"Windows protected your PC"*, because Nori is a small app that isn't code-signed. Click **More info → Run anyway**.
3. Nori installs and starts by herself. Her home is the **little Nori icon in the taskbar tray** at the bottom-right of the screen. If you don't see it, click the **^** arrow next to the clock; you can drag her out onto the taskbar.
4. No extra permissions are needed on Windows.

---

## Using Nori

| Do this | What happens |
|---|---|
| Click Nori, or stroke her with the cursor | She purrs and little hearts appear. Wakes her if she's asleep. |
| Drag Nori | She dangles, then lands on whatever is below. |
| Move the mouse over the desktop | She follows. When the cursor stops, she leaps onto that spot. |
| Click the wallpaper | She runs there and pounces. |
| Click a glass in the bottom-left box | The next glass fills with water. |
| Right-click Nori, click her menu bar / tray icon, or press **Ctrl+Option+N** (Mac) / **Ctrl+Alt+N** (Windows) | Opens her menu. |

**Her menu:**
- **Stretch break every…** 30, 60, 90, 120, 150 or 180 minutes.
- **Size:** Small, Medium or Large.
- **Run to my clicks** / **Follow my cursor:** turn either off if you'd like a calmer cat.
- **Meows and purrs:** her sounds.
- **Only on the desktop (behind my windows):** on by default. Turn it off to let her roam on top of everything and walk along the tops of your windows.
- **Visit desktop icons:** let her hop on your folders and files.
- **Start Nori when I log in.**
- **Hide Nori for 1 hour:** for meetings and screen sharing. Break reminders still arrive as notifications.
- **Quit Nori.**

Nori never reads the contents or titles of your windows, files or screen. She only looks at *where* windows and desktop icons are, so she knows where she can walk. Nothing leaves your computer.

### Uninstall

- **macOS:** quit Nori from her menu, then drag **Nori** from Applications to the Bin. Optionally delete `~/Library/Application Support/Nori`.
- **Windows:** quit Nori from her menu, then **Settings → Apps → Installed apps → Nori → Uninstall**.

---

## For developers

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/Chan-C-H/nori.git
cd nori
npm install
npm start            # run Nori from source
npm run dist:mac     # build Mac installers into dist/  (on a Mac)
npm run dist:win     # build Windows installers into dist/ (on Windows)
```

**Making a new release:** bump `"version"` in `package.json`, commit, then tag and push:

```bash
git tag v2.0.1 && git push origin v2.0.1   # or: GitHub → Actions → Build Nori → Run workflow
```

GitHub Actions (`.github/workflows/release.yml`) then builds the Mac and Windows installers and attaches them to a new release on the Releases page automatically.

**How it's put together:**

| File | What it does |
|---|---|
| `main.js` | The app: a transparent, click-through window over the desktop, the menu, break notifications, idle detection. |
| `overlay.js` / `overlay.html` | Nori herself: pixel-grid drawing, behaviour, the water glasses, the celebration, sounds. |
| `sensor.js` | macOS helper (JavaScript for Automation): window positions, desktop icon positions, mouse clicks. |
| `sensor-win.ps1` | Windows helper (PowerShell + a little C#): the same, for Windows. |
| `preload.js` | The safe bridge between the app and Nori's window. |
| `install.sh` | Mac-only: builds and installs a personal copy of Nori.app from this folder (`npm run app`). |

## License

[MIT](LICENSE)

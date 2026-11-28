// Nori — a pixel-grid black cat that lives on your Mac's screen.
// One transparent, click-through window covers the screen (below the menu bar, above the Dock).
// Clicks pass through to your apps everywhere except on Nori herself and her reminder cards.
// Live updates: the installed Nori.app runs the files in your project folder (remembered at build
// time in project-path.txt), so changes there apply the next time Nori starts. No rebuild needed.
if (!global.__noriLive) {
  global.__noriLive = true;
  try {
    const fs0 = require('fs'), path0 = require('path');
    const live = fs0.readFileSync(path0.join(__dirname, 'project-path.txt'), 'utf8').trim();
    if (live && path0.resolve(live) !== path0.resolve(__dirname) && fs0.existsSync(path0.join(live, 'main.js'))) {
      require(path0.join(live, 'main.js'));
      return;
    }
  } catch (e) { /* no project folder: run the copy inside the app */ }
}

const { app, BrowserWindow, screen, ipcMain, Tray, Menu, nativeImage, Notification,
  globalShortcut, powerMonitor, shell, clipboard, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const VERSION = (() => { try { return require('./package.json').version; } catch { return app.getVersion(); } })();

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!app.requestSingleInstanceLock()) { app.quit(); }

const DEF = { name: 'Nori', scale: 4, brk: 60, snd: true, behind: true, windows: true, icons: true, chase: true, clicks: true };
const BREAKS = [30, 60, 90, 120, 150, 180];
let settings = { ...DEF };
const timers = [];
let win = null, tray = null, sensor = null, quitting = false, ready = false;
let status = { text: 'waking up', brk: '', water: '' };
let axAsked = false;
let lastSensorAt = 0, winSrc = '', lastWins = [], lastIcons = [];
let iconErr = '', iconErrText = '', iconInfo = '', iconCount = -1, winCount = -1, winErr = '', lastWorld = '', hideTimer = null, interactive = false;

const sFile = () => path.join(app.getPath('userData'), 'settings.json');
function loadSettings() {
  try { settings = { ...DEF, ...JSON.parse(fs.readFileSync(sFile(), 'utf8')) }; } catch { settings = { ...DEF }; }
  if (!BREAKS.includes(settings.brk)) settings.brk = 60;
}
function setSetting(k, v) {
  settings[k] = v;
  try { fs.writeFileSync(sFile(), JSON.stringify(settings, null, 2)); } catch {}
  send('settings', settings);
  if (k === 'icons' || k === 'windows') restartSensor();
  if (k === 'behind') applyLayer();
}
const alive = () => win && !win.isDestroyed();
function send(ch, ...a) { if (alive() && ready) win.webContents.send(ch, ...a); }

function displayInfo() {
  const d = screen.getPrimaryDisplay();
  return { bounds: d.bounds, work: d.workArea };
}

function createWindow() {
  const { work } = displayInfo();
  win = new BrowserWindow({
    x: work.x, y: work.y, width: work.width, height: work.height,
    transparent: true, frame: false, hasShadow: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
    focusable: false, acceptFirstMouse: true, alwaysOnTop: !settings.behind, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false,
      contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  applyLayer();
  win.setIgnoreMouseEvents(true, { forward: true });
  win.loadFile(path.join(__dirname, 'overlay.html'));   // from this folder (live updates), not from inside the app
  win.once('ready-to-show', () => win.showInactive());
  // Stay put. macOS's "Click wallpaper to reveal desktop" (and Mission Control) slide windows
  // off to the screen edges; Nori's window must always cover the whole screen, so put it back.
  try { if (win.setHiddenInMissionControl) win.setHiddenInMissionControl(true); } catch {}
  let lastFix = 0;
  const keepInPlace = () => {
    if (!alive() || quitting) return;
    const w = displayInfo().work, b = win.getBounds();
    const off = Math.abs(b.x - w.x) > 2 || Math.abs(b.y - w.y) > 2 || Math.abs(b.width - w.width) > 2 || Math.abs(b.height - w.height) > 2;
    if (off && Date.now() - lastFix > 120) { lastFix = Date.now(); win.setBounds(w); }
  };
  ['move', 'moved', 'resize', 'resized'].forEach((ev) => win.on(ev, () => setTimeout(keepInPlace, 30)));
  timers.push(setInterval(keepInPlace, 400));
}

function fitToDisplay() {
  if (!alive()) return;
  const info = displayInfo();
  win.setBounds(info.work);
  send('display', info);
}

// "Only on the desktop": Nori's window is an ordinary window that every app you use goes in front of
// (macOS layers it like any other window, so this works even without the window sensor).
// Otherwise she floats above everything.
function applyLayer() {
  if (!alive()) return;
  if (settings.behind) {
    // An ordinary window that lives only on your desktop Space: app windows cover her, and
    // full-screen apps (which get their own Space) never show her at all.
    win.setAlwaysOnTop(false);
    win.setVisibleOnAllWorkspaces(false);
  } else {
    win.setAlwaysOnTop(true, 'floating');
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
}

/* ---------- the sensor: window and desktop-icon positions ---------- */
const IS_MAC = process.platform === 'darwin', IS_WIN = process.platform === 'win32';
function startSensor() {
  if ((!IS_MAC && !IS_WIN) || quitting) return;
  const wantIcons = settings.icons ? '1' : '0';
  const name = IS_MAC ? 'sensor.js' : 'sensor-win.ps1';
  let script = path.join(__dirname, name);
  try { // the system's script runners can't read files packed inside the app's archive, so use a plain copy
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    const copy = path.join(app.getPath('userData'), name);
    fs.writeFileSync(copy, fs.readFileSync(script));
    script = copy;
  } catch (e) { console.warn('[sensor] copy failed', e); }
  sensor = IS_MAC
    ? spawn('/usr/bin/osascript', ['-l', 'JavaScript', script, String(process.pid), wantIcons])
    : spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
        '-SelfPid', String(process.pid), '-WantIcons', wantIcons], { windowsHide: true });
  let buf = '';
  sensor.stdout.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); onSensor(line); }
  });
  sensor.stderr.on('data', (c) => { const s = String(c).trim(); if (s) { console.warn('[sensor]', s); iconInfo = ('stderr: ' + s).slice(0, 400); } });
  const me = sensor;
  sensor.on('exit', () => { if (sensor === me) { sensor = null; if (!quitting) setTimeout(startSensor, 3000); } });
  // restart every 15 minutes so the long-running script never accumulates memory
  setTimeout(() => { if (sensor === me) restartSensor(); }, 15 * 60 * 1000);
}
function restartSensor() { const s = sensor; sensor = null; if (s) s.kill(); startSensor(); }
function onSensor(line) {
  let o; try { o = JSON.parse(line); } catch { return; }
  lastSensorAt = Date.now();
  if (o.wsrc) winSrc = o.wsrc;
  if (o.w) lastWins = o.w;
  if (o.i) lastIcons = o.i;
  if (o.c) {
    if (alive() && ready && win.isVisible()) {
      const p = screen.getCursorScreenPoint(), b = win.getBounds();
      send('click', { x: p.x - b.x, y: p.y - b.y });
    }
    return;
  }
  if (o.idiag) iconInfo = String(o.idiag).slice(0, 600);
  if (o.axerr && /assistive|1719|not allowed/i.test(o.axerr)) {
    iconErr = 'access';
    if (!axAsked) { // ask macOS once per launch: adds Nori to the Accessibility list with an "Open System Settings" prompt
      axAsked = true;
      try { if (IS_MAC) systemPreferences.isTrustedAccessibilityClient(true); } catch {}
    }
  }
  if (o.w) { winCount = o.w.length; winErr = ''; }
  if (o.werr) winErr = String(o.werr).slice(0, 300);
  if (o.ierr) {
    iconErrText = String(o.ierr).slice(0, 400);
    iconErr = /1743|not authori[sz]ed/i.test(o.ierr) ? 'automation' : /assistive|1719|not allowed/i.test(o.ierr) ? 'access' : 'other';
  } else if (o.i) { if (!o.axerr) iconErr = ''; iconCount = o.i.length; }
  if (IS_WIN) {   // Windows reports physical pixels; Nori works in display points
    const dip = (r) => { try { const d = screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.w, height: r.h }); return { ...r, x: d.x, y: d.y, w: d.width, h: d.height }; } catch { return r; } };
    if (o.w) o.w = o.w.map(dip);
    if (o.i) o.i = o.i.map(dip);
  }
  const world = {};
  if (o.w) world.w = o.w;   // always: Nori needs them to hide behind them
  if (o.i) world.i = settings.icons ? o.i : [];
  if (!world.w && !world.i) return;
  const key = JSON.stringify(world);
  if (key === lastWorld) return;
  lastWorld = key;
  send('world', world);
}

/* ---------- diagnostics: a small status file in the project folder (helps fix problems) ---------- */
function diagText() {
  const fmt = (a) => a.slice(0, 6).map((w) => `${w.app || w.n} @${Math.round(w.x)},${Math.round(w.y)} ${Math.round(w.w)}x${Math.round(w.h)}`).join('; ');
  return [
    `time: ${new Date().toISOString()}`,
    `version: ${VERSION}  packaged: ${app.isPackaged}  running from: ${__dirname}`,
    `macOS: ${process.getSystemVersion()}  screen work area: ${JSON.stringify(displayInfo().work)}`,
    `layer: ${settings.behind ? 'behind windows' : 'on top'}  alwaysOnTop now: ${alive() ? win.isAlwaysOnTop() : '-'}`,
    `sensor running: ${!!sensor}  last message: ${lastSensorAt ? Math.round((Date.now() - lastSensorAt) / 1000) + 's ago' : 'never'}`,
    `windows seen: ${winCount} via ${winSrc || '-'}  error: ${winErr || 'none'}`,
    `  ${fmt(lastWins)}`,
    `icons found: ${iconCount}  error: ${iconErrText || 'none'}`,
    `  ${fmt(lastIcons)}`,
    `icon info: ${iconInfo || 'none'}`,
    `nori status: ${status.text}`,
    `nori view: ${status.dbg || '-'}`,
    `accessibility trusted (Nori): ${(() => { try { return IS_MAC ? systemPreferences.isTrustedAccessibilityClient(false) : 'n/a'; } catch { return '?'; } })()}`,
  ].join('\n');
}
function writeDiag() {
  try { fs.writeFileSync(path.join(__dirname, 'nori-diagnostics.txt'), diagText() + '\n'); }
  catch { try { fs.writeFileSync(path.join(app.getPath('userData'), 'nori-diagnostics.txt'), diagText() + '\n'); } catch {} }
}

/* ---------- tray menu ---------- */
function radio(label, key, values, fmt) {
  return { label, submenu: values.map((v) => ({ label: fmt(v), type: 'radio', checked: settings[key] === v,
    click: () => setSetting(key, v) })) };
}
function buildMenu() {
  const hidden = alive() && !win.isVisible();
  const items = [
    { label: `${settings.name} is ${status.text}`, enabled: false },
    { label: [status.brk, status.water].filter(Boolean).join('  ·  ') || ' ', enabled: false },
    { type: 'separator' },
    { type: 'separator' },
    radio('Stretch break every', 'brk', BREAKS, (v) => `${v} minutes`),
    { type: 'separator' },
    { label: winErr ? 'Windows: could not read them' : winCount < 0 ? 'Windows: looking…' : `Windows seen: ${winCount}`, enabled: false },
    radio('Size', 'scale', [3, 4, 5], (v) => ({ 3: 'Small', 4: 'Medium', 5: 'Large' }[v])),
    { label: 'Run to my clicks', type: 'checkbox', checked: settings.clicks, click: (m) => setSetting('clicks', m.checked) },
    { label: 'Follow my cursor', type: 'checkbox', checked: settings.chase, click: (m) => setSetting('chase', m.checked) },
    { label: 'Meows and purrs', type: 'checkbox', checked: settings.snd, click: (m) => setSetting('snd', m.checked) },
    { label: 'Only on the desktop (behind my windows)', type: 'checkbox', checked: settings.behind, click: (m) => setSetting('behind', m.checked) },
    { label: 'Walk on app windows', type: 'checkbox', enabled: !settings.behind, checked: settings.windows && !settings.behind, click: (m) => setSetting('windows', m.checked) },
    { label: 'Visit desktop icons', type: 'checkbox', checked: settings.icons, click: (m) => setSetting('icons', m.checked) },
  ];
  if (settings.icons) {
    if (iconErr === 'access') items.push({ label: 'Desktop icons need Accessibility access…', click: () =>
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility') });
    else if (iconErr === 'automation') items.push({ label: 'Desktop icons need Automation access…', click: () =>
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Automation') });
    else items.push({ label: iconErr ? 'Desktop icons: could not read them' : iconCount < 0 ? 'Desktop icons: looking…' : `Desktop icons found: ${iconCount}`, enabled: false });
    items.push({ label: 'Copy diagnostics', click: () => clipboard.writeText(diagText()) });
  }
  items.push(
    { type: 'separator' },
    { label: 'Start Nori when I log in', type: 'checkbox', enabled: app.isPackaged,
      checked: app.isPackaged && app.getLoginItemSettings().openAtLogin,
      click: (m) => app.setLoginItemSettings({ openAtLogin: m.checked }) },
    hidden ? { label: `Show ${settings.name}`, click: showCat }
      : { label: `Hide ${settings.name} for 1 hour`, click: () => hideCat(60) },
    { label: `Quit ${settings.name}`, accelerator: 'CmdOrCtrl+Q', click: () => app.quit() },
    { label: `Version ${VERSION}`, enabled: false },
  );
  return Menu.buildFromTemplate(items);
}
function hideCat(min) {
  if (!alive()) return; win.hide(); clearTimeout(hideTimer);
  hideTimer = setTimeout(showCat, min * 60 * 1000);
}
function showCat() { clearTimeout(hideTimer); if (alive()) win.showInactive(); }

/* ---------- boot ---------- */
app.whenReady().then(() => {
  loadSettings();
  if (app.dock) app.dock.hide();
  if (IS_WIN) app.setAppUserModelId('com.nori.desktopcat');   // so Windows shows Nori's notifications
  // first launch of the installed app: start Nori at login (can be turned off in the menu)
  if (app.isPackaged && !settings.loginAsked) {
    try { app.setLoginItemSettings({ openAtLogin: true }); } catch {}
    setSetting('loginAsked', true);
  }
  createWindow();

  // macOS: a black template icon that follows the menu bar's colours; Windows: little Nori herself
  const img = nativeImage.createFromPath(path.join(__dirname, 'assets', IS_MAC ? 'trayTemplate.png' : 'tray-win.png'));
  if (IS_MAC) img.setTemplateImage(true);
  tray = new Tray(img);
  if (img.isEmpty()) tray.setTitle('Nori');
  tray.setToolTip('Nori');
  const pop = () => tray.popUpContextMenu(buildMenu());
  tray.on('click', pop);
  tray.on('right-click', pop);

  // Nori's menu without the menu bar: right-click her, press Ctrl+Option+N, or open Nori.app again
  const popMenu = () => { try { if (alive()) buildMenu().popup({ window: win }); else buildMenu().popup(); } catch { try { buildMenu().popup(); } catch {} } };
  try { globalShortcut.register('Control+Alt+N', popMenu); } catch {}
  app.on('second-instance', () => { showCat(); popMenu(); });
  ipcMain.on('menu', popMenu);
  // the 10-glass celebration shows in front of everything for a moment
  ipcMain.on('raise', (_e, on) => {
    if (!alive()) return;
    if (on) { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); win.setAlwaysOnTop(true, 'floating'); win.showInactive(); }
    else applyLayer();
  });

  ipcMain.on('ready', () => {
    ready = true;
    send('settings', settings);
    send('display', displayInfo());
    if (lastWorld) send('world', JSON.parse(lastWorld));
  });
  ipcMain.on('interactive', (_e, b) => {
    if (!alive() || b === interactive) return;
    interactive = b;
    win.setIgnoreMouseEvents(!b, { forward: true });
  });
  ipcMain.on('notify', (_e, title, body) => {
    if (Notification.isSupported()) new Notification({ title, body }).show();
  });
  ipcMain.on('status', (_e, s) => {
    status = { ...status, ...s };
    if (tray) tray.setToolTip(`${settings.name} is ${status.text}\n${status.brk}  ·  ${status.water}`);
  });

  // cursor position, about 60 times a second, in overlay coordinates
  let lastC = '';
  timers.push(setInterval(() => {
    if (quitting || !alive() || !ready) return;
    let p, b;
    try { p = screen.getCursorScreenPoint(); b = win.getBounds(); } catch { return; }
    const k = `${p.x - b.x},${p.y - b.y}`;
    if (k !== lastC) { lastC = k; send('cursor', { x: p.x - b.x, y: p.y - b.y }); }
  }, 16));
  // system idle time (counts keyboard too) so reminders pause while you're away
  timers.push(setInterval(() => { if (!quitting) send('idle', powerMonitor.getSystemIdleTime()); }, 2000));
  timers.push(setInterval(writeDiag, 5000));
  ['lock-screen', 'suspend'].forEach((ev) => powerMonitor.on(ev, () => send('away', true)));
  ['unlock-screen', 'resume'].forEach((ev) => powerMonitor.on(ev, () => send('away', false)));

  ['display-metrics-changed', 'display-added', 'display-removed'].forEach((ev) => screen.on(ev, fitToDisplay));
  startSensor();
});

app.on('before-quit', () => { quitting = true; timers.forEach(clearInterval); clearTimeout(hideTimer); if (sensor) sensor.kill(); globalShortcut.unregisterAll(); });
app.on('window-all-closed', () => {});

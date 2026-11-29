// Nori: a pixel-grid black cat who lives on your desktop wallpaper. Tauri version.
// One transparent, click-through window covers the screen's work area. The cat herself is
// drawn by the web page (src/overlay.js); this file is the "body": it places the window,
// keeps the tray menu, feeds the page the cursor, clicks, idle time and the positions of your
// windows and desktop icons (from the small helper scripts in resources/).

use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_notification::NotificationExt;

const VERSION: &str = env!("CARGO_PKG_VERSION");
const BREAKS: [i64; 6] = [30, 60, 90, 120, 150, 180];
const IS_MAC: bool = cfg!(target_os = "macos");
const IS_WIN: bool = cfg!(target_os = "windows");

fn defaults() -> Value {
    json!({ "name": "Nori", "scale": 4, "brk": 60, "snd": true, "behind": true,
            "windows": true, "icons": true, "chase": true, "clicks": true })
}

struct Items {
    menu: Menu<Wry>,
    status: MenuItem<Wry>,
    line: MenuItem<Wry>,
    wins: MenuItem<Wry>,
    icons: Option<MenuItem<Wry>>,
}

#[derive(Default)]
struct Inner {
    settings: Value,
    ready: bool,
    interactive: bool,
    quitting: bool,
    hidden: bool,
    hide_gen: u64,
    st_text: String,
    st_brk: String,
    st_water: String,
    st_dbg: String,
    last_world: String,
    last_wins: Vec<Value>,
    last_icons: Vec<Value>,
    last_sensor: Option<Instant>,
    win_src: String,
    win_count: i64,
    win_err: String,
    icon_count: i64,
    icon_err: String,
    icon_err_text: String,
    icon_info: String,
    ax_asked: bool,
    child: Option<Child>,
    items: Option<Items>,
}

#[derive(Clone)]
struct Nori(Arc<Mutex<Inner>>);

impl Nori {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn st(app: &AppHandle) -> Nori {
    app.state::<Nori>().inner().clone()
}
fn overlay(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("overlay")
}
fn sbool(s: &Value, k: &str) -> bool {
    s.get(k).and_then(|v| v.as_bool()).unwrap_or(false)
}
fn sint(s: &Value, k: &str) -> i64 {
    s.get(k).and_then(|v| v.as_i64()).unwrap_or(0)
}
fn sname(s: &Value) -> String {
    s.get("name").and_then(|v| v.as_str()).unwrap_or("Nori").to_string()
}

/* ---------- settings ---------- */
fn settings_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}
fn load_settings(app: &AppHandle) -> Value {
    let mut s = defaults();
    if let Some(f) = settings_file(app) {
        if let Ok(txt) = std::fs::read_to_string(f) {
            if let Ok(Value::Object(m)) = serde_json::from_str::<Value>(&txt) {
                for (k, v) in m {
                    s[k] = v;
                }
            }
        }
    }
    if !BREAKS.contains(&sint(&s, "brk")) {
        s["brk"] = json!(60);
    }
    s
}
fn save_settings(app: &AppHandle, s: &Value) {
    if let Some(f) = settings_file(app) {
        if let Some(d) = f.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(f, serde_json::to_string_pretty(s).unwrap_or_default());
    }
}
fn set_setting(app: &AppHandle, k: &str, v: Value) {
    let nori = st(app);
    let s = {
        let mut g = nori.lock();
        g.settings[k] = v;
        g.settings.clone()
    };
    save_settings(app, &s);
    send(app, "settings", s);
    if k == "icons" || k == "windows" {
        restart_sensor(app);
    }
    if k == "behind" {
        apply_layer(app);
    }
    rebuild_menu(app);
}

fn send(app: &AppHandle, ch: &str, payload: Value) {
    let ready = st(app).lock().ready;
    if ready {
        if let Some(w) = overlay(app) {
            let _ = w.emit(ch, payload);
        }
    }
}

/* ---------- the window ---------- */
// The work area (screen minus menu bar / Dock / taskbar) of the main display, in physical pixels.
fn work_area(app: &AppHandle) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>, f64)> {
    let m = app.primary_monitor().ok().flatten()?;
    let wa = m.work_area();
    Some((wa.position, wa.size, m.scale_factor()))
}
fn display_info(app: &AppHandle) -> Value {
    match work_area(app) {
        Some((p, s, sc)) => {
            let r = json!({ "x": p.x as f64 / sc, "y": p.y as f64 / sc,
                            "width": s.width as f64 / sc, "height": s.height as f64 / sc });
            json!({ "bounds": r, "work": r })
        }
        None => json!({ "bounds": {"x":0,"y":0,"width":1440,"height":900}, "work": {"x":0,"y":0,"width":1440,"height":900} }),
    }
}
fn fit_to_display(app: &AppHandle) {
    if let (Some(w), Some((p, s, _))) = (overlay(app), work_area(app)) {
        let _ = w.set_position(p);
        let _ = w.set_size(s);
    }
    send(app, "display", display_info(app));
}

// "Only on the desktop": an ordinary window that every app you use goes in front of, which
// stays on your desktop Space only (full-screen apps never show her). Otherwise she floats on top.
fn apply_layer(app: &AppHandle) {
    let behind = sbool(&st(app).lock().settings, "behind");
    if let Some(w) = overlay(app) {
        let _ = w.set_always_on_top(!behind);
        let _ = w.set_visible_on_all_workspaces(!behind);
    }
}

fn create_window(app: &AppHandle) -> tauri::Result<()> {
    let behind = sbool(&st(app).lock().settings, "behind");
    let w = WebviewWindowBuilder::new(app, "overlay", WebviewUrl::App("index.html".into()))
        .title("Nori")
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .accept_first_mouse(true)
        .always_on_top(!behind)
        .visible_on_all_workspaces(!behind)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .visible(false)
        .build()?;
    if let Some((p, s, _)) = work_area(app) {
        let _ = w.set_position(p);
        let _ = w.set_size(s);
    }
    let _ = w.set_ignore_cursor_events(true);
    let _ = w.show();
    Ok(())
}

fn hide_cat(app: &AppHandle, minutes: u64) {
    let gen = {
        let nori = st(app);
        let mut g = nori.lock();
        g.hidden = true;
        g.hide_gen += 1;
        g.hide_gen
    };
    if let Some(w) = overlay(app) {
        let _ = w.hide();
    }
    rebuild_menu(app);
    let app2 = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(minutes * 60));
        if st(&app2).lock().hide_gen == gen {
            show_cat(&app2);
        }
    });
}
fn show_cat(app: &AppHandle) {
    {
        let nori = st(app);
        let mut g = nori.lock();
        g.hidden = false;
        g.hide_gen += 1;
    }
    if let Some(w) = overlay(app) {
        let _ = w.show();
    }
    rebuild_menu(app);
}

/* ---------- the sensor: window and desktop-icon positions ---------- */
fn script_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    let name = if IS_MAC { "resources/sensor.js" } else { "resources/sensor-win.ps1" };
    app.path().resolve(name, tauri::path::BaseDirectory::Resource).ok()
}

fn spawn_sensor(app: &AppHandle) -> Option<Child> {
    let script = script_path(app)?;
    let want = if sbool(&st(app).lock().settings, "icons") { "1" } else { "0" };
    let pid = std::process::id().to_string();
    let mut cmd;
    if IS_MAC {
        cmd = Command::new("/usr/bin/osascript");
        cmd.arg("-l").arg("JavaScript").arg(&script).arg(&pid).arg(want);
    } else {
        cmd = Command::new("powershell.exe");
        cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&script)
            .args(["-SelfPid", &pid, "-WantIcons", want]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashes
        }
    }
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    cmd.spawn().ok()
}

fn start_sensor_loop(app: &AppHandle) {
    if !IS_MAC && !IS_WIN {
        return;
    }
    let app = app.clone();
    let app2 = app.clone();
    thread::spawn(move || loop {
        if st(&app).lock().quitting {
            return;
        }
        let Some(mut child) = spawn_sensor(&app) else {
            thread::sleep(Duration::from_secs(5));
            continue;
        };
        let out = child.stdout.take();
        let err = child.stderr.take();
        st(&app).lock().child = Some(child);
        if let Some(err) = err {
            let app3 = app.clone();
            thread::spawn(move || {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    let s = line.trim().to_string();
                    if !s.is_empty() {
                        st(&app3).lock().icon_info = format!("stderr: {}", s).chars().take(400).collect();
                    }
                }
            });
        }
        if let Some(out) = out {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                on_sensor(&app, &line);
            }
        }
        // the helper ended (or was restarted): tidy up, then start it again
        if let Some(mut c) = st(&app).lock().child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
        if st(&app).lock().quitting {
            return;
        }
        thread::sleep(Duration::from_millis(700));
    });
    // restart every 15 minutes so the long-running script never accumulates memory
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(15 * 60));
        restart_sensor(&app2);
    });
}
fn restart_sensor(app: &AppHandle) {
    // killing the helper ends its output; the sensor loop then starts a fresh one with the new settings
    if let Some(c) = st(app).lock().child.as_mut() {
        let _ = c.kill();
    }
}

fn cursor_local(app: &AppHandle) -> Option<(f64, f64)> {
    let w = overlay(app)?;
    let c = w.cursor_position().ok()?;
    let o = w.outer_position().ok()?;
    let sc = w.scale_factor().ok()?;
    Some(((c.x - o.x as f64) / sc, (c.y - o.y as f64) / sc))
}

fn on_sensor(app: &AppHandle, line: &str) {
    let Ok(o) = serde_json::from_str::<Value>(line) else { return };
    let nori = st(app);
    if o.get("c").is_some() {
        let (ready, hidden) = {
            let g = nori.lock();
            (g.ready, g.hidden)
        };
        if ready && !hidden {
            if let Some((x, y)) = cursor_local(app) {
                send(app, "click", json!({ "x": x, "y": y }));
            }
        }
        nori.lock().last_sensor = Some(Instant::now());
        return;
    }
    // Windows reports physical pixels; Nori works in display points
    let sc = if IS_WIN { work_area(app).map(|(_, _, s)| s).unwrap_or(1.0) } else { 1.0 };
    let conv = |arr: &Value| -> Vec<Value> {
        arr.as_array().cloned().unwrap_or_default().into_iter().map(|mut r| {
            if sc != 1.0 {
                for k in ["x", "y", "w", "h"] {
                    if let Some(v) = r.get(k).and_then(|v| v.as_f64()) {
                        r[k] = json!(v / sc);
                    }
                }
            }
            r
        }).collect()
    };
    let mut ask_ax = false;
    let world = {
        let mut g = nori.lock();
        g.last_sensor = Some(Instant::now());
        if let Some(s) = o.get("wsrc").and_then(|v| v.as_str()) {
            g.win_src = s.to_string();
        }
        if let Some(s) = o.get("idiag").and_then(|v| v.as_str()) {
            g.icon_info = s.chars().take(600).collect();
        }
        if let Some(s) = o.get("axerr").and_then(|v| v.as_str()) {
            let l = s.to_lowercase();
            if l.contains("assistive") || l.contains("1719") || l.contains("not allowed") {
                g.icon_err = "access".into();
                if !g.ax_asked {
                    g.ax_asked = true;
                    ask_ax = true;
                }
            }
        }
        if let Some(s) = o.get("werr").and_then(|v| v.as_str()) {
            g.win_err = s.chars().take(300).collect();
        }
        let wv = o.get("w").map(&conv);
        let iv = o.get("i").map(&conv);
        if let Some(w) = &wv {
            g.win_count = w.len() as i64;
            g.win_err.clear();
            g.last_wins = w.clone();
        }
        if let Some(s) = o.get("ierr").and_then(|v| v.as_str()) {
            g.icon_err_text = s.chars().take(400).collect();
            let l = s.to_lowercase();
            g.icon_err = if l.contains("1743") || l.contains("not authorized") || l.contains("not authorised") {
                "automation".into()
            } else if l.contains("assistive") || l.contains("1719") || l.contains("not allowed") {
                "access".into()
            } else {
                "other".into()
            };
        } else if let Some(i) = &iv {
            if o.get("axerr").is_none() {
                g.icon_err.clear();
            }
            g.icon_count = i.len() as i64;
            g.last_icons = i.clone();
        }
        let mut world = serde_json::Map::new();
        if let Some(w) = wv {
            world.insert("w".into(), Value::Array(w));
        }
        if let Some(i) = iv {
            let keep = sbool(&g.settings, "icons");
            world.insert("i".into(), if keep { Value::Array(i) } else { json!([]) });
        }
        if world.is_empty() {
            None
        } else {
            let key = serde_json::to_string(&world).unwrap_or_default();
            if key == g.last_world {
                None
            } else {
                g.last_world = key;
                Some(Value::Object(world))
            }
        }
    };
    if ask_ax && IS_MAC {
        sys::ax_prompt();
    }
    if let Some(w) = world {
        send(app, "world", w);
    }
}

/* ---------- small system helpers (no extra libraries) ---------- */
#[cfg(target_os = "macos")]
mod sys {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event_type: u32) -> f64;
    }
    use std::ffi::c_void;
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> u8;
        fn AXIsProcessTrustedWithOptions(options: *const c_void) -> u8;
        static kAXTrustedCheckOptionPrompt: *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFBooleanTrue: *const c_void;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;
        fn CFDictionaryCreate(alloc: *const c_void, keys: *const *const c_void, values: *const *const c_void,
            n: isize, kcb: *const c_void, vcb: *const c_void) -> *const c_void;
        fn CFRelease(p: *const c_void);
    }
    pub fn idle_seconds() -> f64 {
        unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) }
    }
    pub fn trusted() -> Option<bool> {
        Some(unsafe { AXIsProcessTrusted() } != 0)
    }
    pub fn ax_trusted() -> String {
        trusted().map(|b| b.to_string()).unwrap_or("n/a".into())
    }
    // Asks macOS for Accessibility access the proper way: this adds Nori to the list in
    // System Settings and shows the "Open System Settings" prompt.
    pub fn ax_prompt() {
        unsafe {
            let keys = [kAXTrustedCheckOptionPrompt];
            let vals = [kCFBooleanTrue];
            let d = CFDictionaryCreate(std::ptr::null(), keys.as_ptr(), vals.as_ptr(), 1,
                &kCFTypeDictionaryKeyCallBacks as *const c_void, &kCFTypeDictionaryValueCallBacks as *const c_void);
            if !d.is_null() {
                AXIsProcessTrustedWithOptions(d);
                CFRelease(d);
            }
        }
    }
}
#[cfg(target_os = "windows")]
mod sys {
    #[repr(C)]
    struct LastInputInfo {
        cb_size: u32,
        dw_time: u32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetLastInputInfo(p: *mut LastInputInfo) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    pub fn idle_seconds() -> f64 {
        let mut li = LastInputInfo { cb_size: std::mem::size_of::<LastInputInfo>() as u32, dw_time: 0 };
        unsafe {
            if GetLastInputInfo(&mut li) == 0 {
                return 0.0;
            }
            GetTickCount().wrapping_sub(li.dw_time) as f64 / 1000.0
        }
    }
    pub fn trusted() -> Option<bool> {
        None
    }
    pub fn ax_trusted() -> String {
        "n/a".into()
    }
    pub fn ax_prompt() {}
}
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod sys {
    pub fn idle_seconds() -> f64 {
        0.0
    }
    pub fn trusted() -> Option<bool> {
        None
    }
    pub fn ax_trusted() -> String {
        "n/a".into()
    }
    pub fn ax_prompt() {}
}

fn open_url(url: &str) {
    if IS_MAC {
        let _ = Command::new("/usr/bin/open").arg(url).spawn();
    } else if IS_WIN {
        let mut c = Command::new("cmd");
        c.args(["/C", "start", "", url]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        let _ = c.spawn();
    }
}
fn copy_text(text: &str) {
    use std::io::Write;
    let mut c = if IS_MAC { Command::new("/usr/bin/pbcopy") } else { Command::new("clip") };
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    if let Ok(mut ch) = c.stdin(Stdio::piped()).spawn() {
        if let Some(mut i) = ch.stdin.take() {
            let _ = i.write_all(text.as_bytes());
        }
        let _ = ch.wait();
    }
}

/* ---------- diagnostics: a small status file (helps fix problems) ---------- */
fn diag_text(app: &AppHandle) -> String {
    // ask the window first: never wait on the window while holding Nori's state lock
    let on_top = overlay(app).and_then(|w| w.is_always_on_top().ok()).map(|b| b.to_string()).unwrap_or("-".into());
    let work = display_info(app)["work"].to_string();
    let g = st(app);
    let g = g.lock();
    let fmt = |a: &Vec<Value>| -> String {
        a.iter().take(6).map(|w| {
            let n = w.get("app").or_else(|| w.get("n")).and_then(|v| v.as_str()).unwrap_or("?");
            let f = |k: &str| w.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0).round();
            format!("{} @{},{} {}x{}", n, f("x"), f("y"), f("w"), f("h"))
        }).collect::<Vec<_>>().join("; ")
    };
    [
        format!("time (unix): {}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)),
        format!("version: {} (tauri)  os: {}", VERSION, std::env::consts::OS),
        format!("screen work area: {}", work),
        format!("layer: {}  alwaysOnTop now: {}", if sbool(&g.settings, "behind") { "behind windows" } else { "on top" }, on_top),
        format!("sensor running: {}  last message: {}", g.child.is_some(),
            g.last_sensor.map(|t| format!("{}s ago", t.elapsed().as_secs())).unwrap_or("never".into())),
        format!("windows seen: {} via {}  error: {}", g.win_count, if g.win_src.is_empty() { "-" } else { &g.win_src },
            if g.win_err.is_empty() { "none" } else { &g.win_err }),
        format!("  {}", fmt(&g.last_wins)),
        format!("icons found: {}  error: {}", g.icon_count, if g.icon_err_text.is_empty() { "none" } else { &g.icon_err_text }),
        format!("  {}", fmt(&g.last_icons)),
        format!("icon info: {}", if g.icon_info.is_empty() { "none" } else { &g.icon_info }),
        format!("nori status: {}", g.st_text),
        format!("nori view: {}", if g.st_dbg.is_empty() { "-" } else { &g.st_dbg }),
        format!("accessibility trusted (Nori): {}", sys::ax_trusted()),
    ].join("\n")
}
fn write_diag(app: &AppHandle) {
    if let Ok(d) = app.path().app_data_dir() {
        let _ = std::fs::create_dir_all(&d);
        let _ = std::fs::write(d.join("nori-diagnostics.txt"), diag_text(app) + "\n");
    }
}

/* ---------- the menu (tray icon, right-click on Nori, Ctrl+Alt+N) ---------- */
fn icon_line(g: &Inner) -> (String, bool) {
    match g.icon_err.as_str() {
        "access" => ("Desktop icons need Accessibility access…".into(), true),
        "automation" => ("Desktop icons need Automation access…".into(), true),
        "" if g.icon_count < 0 => ("Desktop icons: looking…".into(), false),
        "" => (format!("Desktop icons found: {}", g.icon_count), false),
        _ => ("Desktop icons: could not read them".into(), false),
    }
}
fn wins_line(g: &Inner) -> String {
    if !g.win_err.is_empty() {
        "Windows: could not read them".into()
    } else if g.win_count < 0 {
        "Windows: looking…".into()
    } else {
        format!("Windows seen: {}", g.win_count)
    }
}
fn status_lines(g: &Inner) -> (String, String) {
    let a = format!("{} is {}", sname(&g.settings), g.st_text);
    let parts: Vec<&str> = [g.st_brk.as_str(), g.st_water.as_str()].into_iter().filter(|s| !s.is_empty()).collect();
    let b = if parts.is_empty() { " ".to_string() } else { parts.join("  ·  ") };
    (a, b)
}

fn build_menu(app: &AppHandle) -> tauri::Result<Items> {
    let nori = st(app);
    let (s, hidden, sa, sb, wl, il) = {
        let g = nori.lock();
        let (a, b) = status_lines(&g);
        (g.settings.clone(), g.hidden, a, b, wins_line(&g), icon_line(&g))
    };
    let name = sname(&s);
    let sep = || PredefinedMenuItem::separator(app);
    let status = MenuItem::with_id(app, "status", &sa, false, None::<&str>)?;
    let line = MenuItem::with_id(app, "line", &sb, false, None::<&str>)?;
    let wins = MenuItem::with_id(app, "wins", &wl, false, None::<&str>)?;

    let brk_items = BREAKS.iter().map(|v| CheckMenuItem::with_id(app, format!("brk:{v}"), format!("{v} minutes"), true, sint(&s, "brk") == *v, None::<&str>))
        .collect::<tauri::Result<Vec<_>>>()?;
    let brk_refs: Vec<&dyn IsMenuItem<Wry>> = brk_items.iter().map(|i| i as &dyn IsMenuItem<Wry>).collect();
    let brk = Submenu::with_items(app, "Stretch break every", true, &brk_refs)?;

    let sizes = [(3, "Small"), (4, "Medium"), (5, "Large")];
    let size_items = sizes.iter().map(|(v, l)| CheckMenuItem::with_id(app, format!("scale:{v}"), *l, true, sint(&s, "scale") == *v, None::<&str>))
        .collect::<tauri::Result<Vec<_>>>()?;
    let size_refs: Vec<&dyn IsMenuItem<Wry>> = size_items.iter().map(|i| i as &dyn IsMenuItem<Wry>).collect();
    let size = Submenu::with_items(app, "Size", true, &size_refs)?;

    let behind = sbool(&s, "behind");
    let chk = |id: &str, label: &str, enabled: bool, on: bool| CheckMenuItem::with_id(app, id, label, enabled, on, None::<&str>);
    let clicks = chk("t:clicks", "Run to my clicks", true, sbool(&s, "clicks"))?;
    let chase = chk("t:chase", "Follow my cursor", true, sbool(&s, "chase"))?;
    let snd = chk("t:snd", "Meows and purrs", true, sbool(&s, "snd"))?;
    let beh = chk("t:behind", "Only on the desktop (behind my windows)", true, behind)?;
    let onwin = chk("t:windows", "Walk on app windows", !behind, sbool(&s, "windows") && !behind)?;
    let icons_t = chk("t:icons", "Visit desktop icons", true, sbool(&s, "icons"))?;

    let packaged = !cfg!(debug_assertions);
    let login_on = packaged && app.autolaunch().is_enabled().unwrap_or(false);
    let login = chk("login", &format!("Start {name} when I log in"), packaged, login_on)?;
    let hide = if hidden {
        MenuItem::with_id(app, "show", format!("Show {name}"), true, None::<&str>)?
    } else {
        MenuItem::with_id(app, "hide", format!("Hide {name} for 1 hour"), true, None::<&str>)?
    };
    let quit = MenuItem::with_id(app, "quit", format!("Quit {name}"), true, Some("CmdOrCtrl+Q"))?;
    let ver = MenuItem::with_id(app, "ver", format!("Version {VERSION}"), false, None::<&str>)?;

    let (s1, s2, s3) = (sep()?, sep()?, sep()?);
    let mut list: Vec<&dyn IsMenuItem<Wry>> = vec![&status, &line, &s1, &brk, &s2, &wins, &size, &clicks, &chase, &snd, &beh, &onwin, &icons_t];
    let icon_item;
    let diag;
    let mut icons_handle = None;
    if sbool(&s, "icons") {
        icon_item = MenuItem::with_id(app, "iconsinfo", &il.0, il.1, None::<&str>)?;
        diag = MenuItem::with_id(app, "diag", "Copy diagnostics", true, None::<&str>)?;
        list.push(&icon_item);
        list.push(&diag);
        icons_handle = Some(icon_item.clone());
    }
    list.extend([&s3 as &dyn IsMenuItem<Wry>, &login, &hide, &quit, &ver]);
    let menu = Menu::with_items(app, &list)?;
    Ok(Items { menu, status, line, wins, icons: icons_handle })
}

fn rebuild_menu(app: &AppHandle) {
    let Ok(items) = build_menu(app) else { return };
    if let Some(t) = app.tray_by_id("main") {
        let _ = t.set_menu(Some(items.menu.clone()));
    }
    st(app).lock().items = Some(items);
}

// keep the live lines (status, window and icon counts) current without rebuilding the menu
fn refresh_menu_text(app: &AppHandle) {
    // copy what's needed, then let go of the lock before touching the menu (that runs on the main thread)
    let (items, a, b, w, il) = {
        let nori = st(app);
        let g = nori.lock();
        let Some(it) = &g.items else { return };
        let (a, b) = status_lines(&g);
        ((it.status.clone(), it.line.clone(), it.wins.clone(), it.icons.clone()), a, b, wins_line(&g), icon_line(&g))
    };
    let _ = items.0.set_text(a);
    let _ = items.1.set_text(b);
    let _ = items.2.set_text(w);
    if let Some(i) = items.3 {
        let _ = i.set_text(il.0);
        let _ = i.set_enabled(il.1);
    }
}

fn pop_menu(app: &AppHandle) {
    let menu = st(app).lock().items.as_ref().map(|i| i.menu.clone());
    if let (Some(w), Some(m)) = (overlay(app), menu) {
        let _ = w.popup_menu(&m);
    }
}

fn on_menu(app: &AppHandle, ev: MenuEvent) {
    let id = ev.id().as_ref().to_string();
    let s = st(app).lock().settings.clone();
    if let Some(v) = id.strip_prefix("brk:").and_then(|v| v.parse::<i64>().ok()) {
        set_setting(app, "brk", json!(v));
    } else if let Some(v) = id.strip_prefix("scale:").and_then(|v| v.parse::<i64>().ok()) {
        set_setting(app, "scale", json!(v));
    } else if let Some(k) = id.strip_prefix("t:") {
        set_setting(app, k, json!(!sbool(&s, k)));
    } else {
        match id.as_str() {
            "iconsinfo" => {
                let e = st(app).lock().icon_err.clone();
                if e == "access" {
                    sys::ax_prompt();
                    open_url("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
                } else if e == "automation" {
                    open_url("x-apple.systempreferences:com.apple.preference.security?Privacy_Automation");
                }
            }
            "diag" => copy_text(&diag_text(app)),
            "login" => {
                let al = app.autolaunch();
                if al.is_enabled().unwrap_or(false) {
                    let _ = al.disable();
                } else {
                    let _ = al.enable();
                }
                rebuild_menu(app);
            }
            "hide" => hide_cat(app, 60),
            "show" => show_cat(app),
            "quit" => app.exit(0),
            _ => {}
        }
    }
}

/* ---------- messages from the page ---------- */
#[tauri::command]
fn ready(app: AppHandle) {
    let (s, world) = {
        let nori = st(&app);
        let mut g = nori.lock();
        g.ready = true;
        (g.settings.clone(), g.last_world.clone())
    };
    send(&app, "settings", s);
    send(&app, "display", display_info(&app));
    if let Ok(w) = serde_json::from_str::<Value>(&world) {
        send(&app, "world", w);
    }
}
#[tauri::command]
fn set_interactive(app: AppHandle, on: bool) {
    {
        let nori = st(&app);
        let mut g = nori.lock();
        if g.interactive == on {
            return;
        }
        g.interactive = on;
    }
    if let Some(w) = overlay(&app) {
        let _ = w.set_ignore_cursor_events(!on);
    }
}
#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) {
    let _ = app.notification().builder().title(title).body(body).show();
}
#[tauri::command]
fn status(app: AppHandle, s: Value) {
    let tip = {
        let nori = st(&app);
        let mut g = nori.lock();
        let get = |k: &str| s.get(k).and_then(|v| v.as_str()).map(|v| v.to_string());
        if let Some(v) = get("text") { g.st_text = v; }
        if let Some(v) = get("brk") { g.st_brk = v; }
        if let Some(v) = get("water") { g.st_water = v; }
        if let Some(v) = get("dbg") { g.st_dbg = v; }
        format!("{} is {}\n{}  ·  {}", sname(&g.settings), g.st_text, g.st_brk, g.st_water)
    };
    if let Some(t) = app.tray_by_id("main") {
        let _ = t.set_tooltip(Some(tip));
    }
    refresh_menu_text(&app);
}
#[tauri::command]
fn menu(app: AppHandle) {
    pop_menu(&app);
}
// the 10-glass celebration shows in front of everything for a moment
#[tauri::command]
fn raise(app: AppHandle, on: bool) {
    if let Some(w) = overlay(&app) {
        if on {
            let _ = w.set_visible_on_all_workspaces(true);
            let _ = w.set_always_on_top(true);
            if !st(&app).lock().hidden {
                let _ = w.show();
            }
        } else {
            apply_layer(&app);
        }
    }
}

/* ---------- boot ---------- */
pub fn run() {
    tauri::Builder::default()
        // opening Nori again just shows her menu
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_cat(app);
            pop_menu(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .manage(Nori(Arc::new(Mutex::new(Inner { win_count: -1, icon_count: -1, ..Default::default() }))))
        .invoke_handler(tauri::generate_handler![ready, set_interactive, notify, status, menu, raise])
        .on_menu_event(|app, ev| on_menu(app, ev))
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            let h = app.handle().clone();
            let s = load_settings(&h);
            st(&h).lock().settings = s.clone();

            // first launch of the installed app: start Nori at login (can be turned off in the menu)
            if !cfg!(debug_assertions) && !sbool(&s, "loginAsked") {
                let _ = h.autolaunch().enable();
                let mut s2 = s.clone();
                s2["loginAsked"] = json!(true);
                st(&h).lock().settings = s2.clone();
                save_settings(&h, &s2);
            }

            create_window(&h)?;

            // tray: a black template icon that follows the menu bar's colours (Mac); little Nori (Windows)
            let items = build_menu(&h)?;
            let icon = if IS_MAC {
                tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template.png"))?
            } else {
                tauri::image::Image::from_bytes(include_bytes!("../icons/tray-win.png"))?
            };
            TrayIconBuilder::with_id("main")
                .icon(icon)
                .icon_as_template(IS_MAC)
                .tooltip("Nori")
                .menu(&items.menu)
                .build(&h)?;
            st(&h).lock().items = Some(items);

            // Ctrl+Alt+N (Ctrl+Option+N on a Mac) opens the menu from anywhere
            {
                use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
                let combo = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN);
                h.plugin(
                    tauri_plugin_global_shortcut::Builder::new()
                        .with_handler(move |app, sc, ev| {
                            if sc == &combo && ev.state() == ShortcutState::Pressed {
                                pop_menu(app);
                            }
                        })
                        .build(),
                )?;
                let _ = h.global_shortcut().register(combo);
            }

            // cursor position, about 60 times a second, in window coordinates
            let a = h.clone();
            thread::spawn(move || {
                let mut last = (f64::NAN, f64::NAN);
                loop {
                    thread::sleep(Duration::from_millis(16));
                    let (ready, hidden, quitting) = { let g = st(&a); let g = g.lock(); (g.ready, g.hidden, g.quitting) };
                    if quitting { return; }
                    if !ready || hidden { continue; }
                    if let Some(p) = cursor_local(&a) {
                        if p != last {
                            last = p;
                            send(&a, "cursor", json!({ "x": p.0, "y": p.1 }));
                        }
                    }
                }
            });
            // system idle time (counts keyboard too) so reminders pause while you're away
            let a = h.clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_secs(2));
                if st(&a).lock().quitting { return; }
                send(&a, "idle", json!(sys::idle_seconds().floor() as i64));
            });
            // stay put: macOS "click wallpaper to reveal desktop", display changes, Dock resizing
            let a = h.clone();
            thread::spawn(move || {
                let mut last_disp = String::new();
                let mut tick = 0u32;
                let mut was_trusted = sys::trusted();
                loop {
                    thread::sleep(Duration::from_millis(400));
                    tick += 1;
                    if st(&a).lock().quitting { return; }
                    let (Some(w), Some((p, s, _))) = (overlay(&a), work_area(&a)) else { continue };
                    if let (Ok(op), Ok(os)) = (w.outer_position(), w.outer_size()) {
                        let off = (op.x - p.x).abs() > 2 || (op.y - p.y).abs() > 2
                            || (os.width as i64 - s.width as i64).abs() > 2 || (os.height as i64 - s.height as i64).abs() > 2;
                        if off {
                            let _ = w.set_position(p);
                            let _ = w.set_size(s);
                        }
                    }
                    let d = display_info(&a).to_string();
                    if d != last_disp {
                        if !last_disp.is_empty() { fit_to_display(&a); }
                        last_disp = d;
                    }
                    if tick % 5 == 0 { refresh_menu_text(&a); }
                    if tick % 13 == 0 { write_diag(&a); }
                    if tick % 5 == 0 {
                        let now = sys::trusted();
                        if now == Some(true) && was_trusted == Some(false) {
                            { let g = st(&a); let mut g = g.lock(); g.icon_err.clear(); g.icon_count = -1; g.ax_asked = false; }
                            restart_sensor(&a);
                        }
                        was_trusted = now;
                    }
                }
            });
            start_sensor_loop(&h);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while starting Nori")
        .run(|app, ev| match ev {
            tauri::RunEvent::ExitRequested { code, api, .. } => {
                // closing the window must not quit; only "Quit Nori" does
                if code.is_none() { api.prevent_exit(); }
            }
            tauri::RunEvent::Exit => {
                let nori = st(app);
                let mut g = nori.lock();
                g.quitting = true;
                if let Some(mut c) = g.child.take() { let _ = c.kill(); }
            }
            _ => {}
        });
}

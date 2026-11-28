// Nori's eyes: a small JavaScript-for-Automation script run by /usr/bin/osascript.
// It prints one JSON line about every 0.3 s with the on-screen app windows (front to back),
// every ~3 s the positions of your desktop icons, and {c:1} whenever you click.
//   Window positions come from CGWindowListCopyWindowInfo and need no permission
//   (Nori never reads window titles or contents).
//   Desktop icons are read through System Events, which needs Accessibility permission.
ObjC.import('CoreGraphics');
ObjC.import('Foundation');
ObjC.import('AppKit');

function out(o) {
  const s = $(JSON.stringify(o) + '\n');
  $.NSFileHandle.fileHandleWithStandardOutput.writeData(s.dataUsingEncoding($.NSUTF8StringEncoding));
}

const SKIP = { 'Dock': 1, 'Window Server': 1, 'Control Center': 1, 'Notification Center': 1,
  'Spotlight': 1, 'SystemUIServer': 1, 'Screenshot': 1, 'TextInputMenuAgent': 1, 'Nori': 1 };

function windows(selfPid) {
  // 1 = kCGWindowListOptionOnScreenOnly, 16 = kCGWindowListExcludeDesktopElements, 0 = kCGNullWindowID
  const raw = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(17, 0))) || [];
  const res = [];
  for (const w of raw) {
    if (w.kCGWindowLayer !== 0) continue;
    if (w.kCGWindowAlpha !== undefined && w.kCGWindowAlpha < 0.1) continue;
    if (w.kCGWindowOwnerPID === selfPid || SKIP[w.kCGWindowOwnerName]) continue;
    const b = w.kCGWindowBounds;
    if (!b || b.Width < 160 || b.Height < 60) continue;
    res.push({ id: w.kCGWindowNumber, app: w.kCGWindowOwnerName, x: b.X, y: b.Y, w: b.Width, h: b.Height });
  }
  return res;
}

const se = Application('System Events');
// Backup way to find windows, used if the CoreGraphics call above fails on this Mac.
function windowsSE(selfPid) {
  const procs = se.processes.whose({ visible: true });
  const names = procs.name(), pids = procs.unixId(), front = procs.frontmost();
  const pos = procs.windows.position(), size = procs.windows.size();
  const res = [];
  const order = names.map((_, i) => i).sort((a, b) => (front[b] ? 1 : 0) - (front[a] ? 1 : 0));
  for (const i of order) {
    if (Number(pids[i]) === selfPid || SKIP[names[i]]) continue;
    const P = pos[i] || [], Z = size[i] || [];
    for (let k = 0; k < P.length; k++) {
      if (!P[k] || !Z[k] || Z[k][0] < 160 || Z[k][1] < 60) continue;
      res.push({ id: 'se' + i + '_' + k + '_' + names[i], app: names[i], x: P[k][0], y: P[k][1], w: Z[k][0], h: Z[k][1] });
    }
  }
  return res;
}
let lastDiag = '';
// Desktop icons are accessibility elements of Finder's desktop (a scroll area that belongs to
// the Finder process itself, not to a Finder window). Different macOS versions nest them
// differently, so look in a few places and keep anything icon-sized.
function icons() {
  const finder = se.processes.byName('Finder');
  const areas = finder.scrollAreas;
  const nAreas = areas.length;
  const found = [], diag = ['areas=' + nAreas];
  function take(coll, label) {
    let names, pos, size, roles;
    try { names = coll.name(); pos = coll.position(); size = coll.size(); } catch (e) { diag.push(label + ':err'); return 0; }
    try { roles = coll.role(); } catch (e) { roles = []; }
    let k = 0;
    for (let i = 0; i < names.length; i++) {
      const p = pos[i], z = size[i];
      if (!p || !z || z[0] < 24 || z[1] < 24 || z[0] > 320 || z[1] > 320) continue;
      found.push({ n: String(names[i] || 'item ' + i), x: p[0], y: p[1], w: z[0], h: z[1] });
      k++;
    }
    diag.push(label + ':' + names.length + '/' + k + (roles[0] ? '(' + roles[0] + ')' : ''));
    return k;
  }
  for (let a = 0; a < nAreas; a++) {
    const area = areas[a];
    let nGroups = 0; try { nGroups = area.groups.length; } catch (e) {}
    let k = 0;
    for (let gi = 0; gi < nGroups; gi++) k += take(area.groups[gi].uiElements, 'a' + a + 'g' + gi);
    if (!k) take(area.uiElements, 'a' + a);
  }
  // de-duplicate (the same icon can be reachable two ways)
  const seen = {}, res = [];
  for (const f of found) { const key = Math.round(f.x) + ',' + Math.round(f.y); if (!seen[key]) { seen[key] = 1; res.push(f); } }
  lastDiag = diag.join(' ');
  return res;
}

function iconsFinder() {
  const F = Application('Finder');
  const names = F.desktop.items.name(), dp = F.desktop.items.desktopPosition();
  let size = 64; try { size = F.desktop.containerWindow.iconViewOptions.iconSize(); } catch (e) {}
  let res = [];
  for (let i = 0; i < names.length; i++) {
    const p = dp[i]; if (!p || p[0] < 0) continue;
    res.push({ n: String(names[i]), x: p[0] - size / 2, y: p[1] - size / 2, w: size, h: size, f: 1 });
  }
  // Finder often reports the same made-up spot for many items (e.g. with Stacks on): don't trust that
  const counts = {}; res.forEach((r) => { const k = Math.round(r.x) + ',' + Math.round(r.y); counts[k] = (counts[k] || 0) + 1; });
  const bogus = Object.keys(counts).filter((k) => counts[k] > 1 || k === '0,0' || k === '-32,-32');
  if (bogus.length) res = res.filter((r) => !bogus.includes(Math.round(r.x) + ',' + Math.round(r.y)));
  lastDiag += ' finder:' + names.length + '/' + res.length + ' size' + size;
  return res;
}

// Is the left mouse button down right now? (no permission needed)
function leftDown() {
  try {
    const m = $.NSEvent.pressedMouseButtons;
    const v = typeof m === 'function' ? m() : m;
    if (typeof v === 'number') return (v & 1) === 1;
  } catch (e) {}
  try { return !!$.CGEventSourceButtonState(0, 0); } catch (e) {}
  return false;
}

function run(argv) {
  const selfPid = Number(argv[0]) || -1;
  let wantIcons = argv[1] === '1';
  let fails = 0, n = 0, wasDown = false, useSE = false;
  out({ hello: 1 });
  while (true) {
    // mouse clicks: checked ~30 times a second
    const down = leftDown();
    if (down && !wasDown) out({ c: 1 });
    wasDown = down;
    if (n++ % 10 !== 0) { delay(0.03); continue; }
    // windows ~3 times a second, desktop icons every ~3 s
    const o = {};
    if (!useSE) {
      try { o.w = windows(selfPid); o.wsrc = 'cg'; } catch (e) { o.werr = 'cg: ' + String(e); useSE = true; }
    }
    if (useSE && n % 30 === 1) {
      try { o.w = windowsSE(selfPid); o.wsrc = 'se'; } catch (e) { o.werr = (o.werr ? o.werr + ' | ' : '') + 'se: ' + String(e); }
    }
    // every ~3 s; after repeated failures (no permission yet) only once a minute
    if (wantIcons && n % (fails >= 3 ? 2000 : 100) === 1) {
      let axErr = '';
      try { o.i = icons(); } catch (e) { axErr = String(e); lastDiag = 'ax:err ' + axErr.slice(0, 160); o.axerr = axErr.slice(0, 300); }
      if (!o.i || !o.i.length) { try { o.i = iconsFinder(); } catch (e) { lastDiag += ' finder:err ' + String(e).slice(0, 120); if (axErr) o.ierr = axErr + ' | finder: ' + String(e); } }
      o.idiag = lastDiag;
      if (o.i) fails = 0;
      else {
        fails++;
        if (!o.ierr) o.ierr = axErr || 'no icons';
      }
    }
    out(o);
    delay(0.03);
  }
}

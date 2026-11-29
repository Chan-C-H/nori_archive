'use strict';
// Nori's brain and body. Runs inside the transparent overlay window.
{
// Talks to Nori's Rust side (Tauri). Same little interface the Electron version had.
const api = (() => {
  const T = window.__TAURI__;
  if (!T || !T.core || !T.event) return null;
  const pend = [];
  const call = (cmd, args) => T.core.invoke(cmd, args || {}).catch((e) => console.warn('[nori]', cmd, e));
  return {
    on: (ch, fn) => { pend.push(T.event.listen(ch, (e) => fn(e.payload))); },
    interactive: (b) => call('set_interactive', { on: !!b }),
    notify: (title, body) => call('notify', { title: String(title), body: String(body) }),
    status: (s) => call('status', { s }),
    ready: () => Promise.all(pend).then(() => call('ready')),   // only once every listener is in place
    menu: () => call('menu'),
    raise: (b) => call('raise', { on: !!b }),
  };
})();
const $ = (s) => document.querySelector(s), rnd = (a, b) => a + Math.random() * (b - a), pick = (a) => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const store = { get(k, d) { try { const v = localStorage.getItem('nori.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem('nori.' + k, JSON.stringify(v)); } catch (e) {} } };

const GOAL = 10, BREAK_MIN = 5;
let S = { name: 'Nori', scale: 4, brk: 60, snd: true, behind: true, look: 'c', windows: true, icons: true, chase: true, clicks: true };
const day = () => new Date().toDateString();
let water = store.get('water', { d: day(), n: 0 }); if (water.d !== day()) water = { d: day(), n: 0 };
const T = { brk: Date.now() };
let W = innerWidth, H = innerHeight;
const floorY = () => H - 1;
// the row of water glasses is a little shelf: over it, the "floor" is the top of the glasses
let shelf = null;
// The water glasses sit in a solid pixel-grid crate at the bottom-left. Nori can't walk through it:
// she jumps up onto it, walks or sits on top, and jumps back down.
const GL = { w: 9, h: 12, gap: 2, pad: 1, top: 3 };          // one glass: 9x12 cells (36x48 px at medium size)
const CRATE = { left: 14, cols: 2 + 2 * GL.pad + 10 * GL.w + 9 * GL.gap, rows: GL.top + GL.h + 1 };   // in grid cells
function crate() { const c = S.scale, w = CRATE.cols * c, h = CRATE.rows * c; return { x: CRATE.left, y: H - h, w, h, c, x1: CRATE.left + w }; }
const inCrate = (x, pad = 0) => { const b = crate(); return x >= b.x - pad && x <= b.x1 + pad; };
const floorAt = (x) => (inCrate(x, 2) ? crate().y : floorY());   // the highest thing to stand on at x
// lowest point her feet may be so her whole body stays on screen
const topMin = () => GH * S.scale * 0.95;

/* ---------- the world: app windows and desktop icons (overlay coordinates) ---------- */
let ORG = { x: 0, y: 0 };
let wins = [];                 // front to back
const winMap = new Map();
let icons = []; const iconMap = new Map();

/* ---------- cat sprite (procedural pixel art) ---------- */
const GW = 44, GH = 32, OX = 8, OY = 4, lc = document.createElement('canvas'); lc.width = GW; lc.height = GH;
const g = lc.getContext('2d', { willReadFrequently: true });
const PAL = [[21, 19, 26], [244, 211, 94], [242, 155, 176], [150, 140, 166], [255, 255, 255], [255, 110, 150], [222, 216, 236], [150, 230, 110]], HEX = PAL.map((c) => `rgb(${c})`);
const grid = new Int8Array(GW * GH);
const ell = (x, y, rx, ry, r = 0) => { g.beginPath(); g.ellipse(x, y, rx, ry, r, 0, 7); g.fill(); };
const px = (x, y, w = 1, h = 1) => g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
// long, swinging tail: starts at (x, y), points along `ang` (radians, 0 = right, -PI/2 = up), curls by `curl`
function wtail(x, y, ang, len, amp, speed, t, curl = 0, w = 2.5) {
  const n = 12, step = len / n;
  g.beginPath(); g.moveTo(x, y);
  for (let i = 1; i <= n; i++) {
    const f = i / n;
    ang += (curl / n) + amp * f * Math.sin(t * speed - i * 0.55) / n * 3;
    x += Math.cos(ang) * step; y += Math.sin(ang) * step; g.lineTo(x, y);
  }
  g.lineWidth = w; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = HEX[0]; g.stroke(); g.fillStyle = HEX[0];
}
function tail(a, w = 2.6) { g.beginPath(); g.moveTo(a[0], a[1]); g.quadraticCurveTo(a[2], a[3], a[4], a[5]); g.lineWidth = w; g.lineCap = 'round'; g.strokeStyle = HEX[0]; g.stroke(); g.fillStyle = HEX[0]; }
// Nori's face: pink ears and nose, and the same green Γ-shaped eyes in every pose
function head(cx, cy, eyes, look, face = 1) {
  const X = Math.round(cx), Y = Math.round(cy), c = X + 0.5, big = 0.6;
  g.fillStyle = HEX[0];
  ell(c, Y + 1.5, 6 + big, 4.6 + big); ell(c, Y, 5.2 + big, 5 + big);
  g.beginPath(); g.moveTo(c - 5.8 - big, Y - 1.5); g.lineTo(c - 4.8 - big, Y - 8.4); g.lineTo(c - 0.6, Y - 4); g.fill();
  g.beginPath(); g.moveTo(c + 5.8 + big, Y - 1.5); g.lineTo(c + 4.8 + big, Y - 8.4); g.lineTo(c + 0.6, Y - 4); g.fill();
  g.fillStyle = HEX[2]; px(X - 4, Y - 6, 1, 3); px(X + 4, Y - 6, 1, 3);          // pink inside the ears
  px(X, Y + 2);                                                                    // nose
  g.fillStyle = HEX[7];
  for (const e of [X - 3, X + 3]) {
    // Γ: a top bar and a stem on the left. When she faces left the whole picture is mirrored,
    // so draw it mirrored here and it comes out as Γ on screen either way.
    const stem = face < 0 ? e : e - 1;
    px(e - 1, Y - 1, 2, 1); px(stem, Y, 1, 2);
  }
}
function drawCat(P) {
  g.clearRect(0, 0, GW, GH); g.save(); g.translate(OX, OY); g.fillStyle = HEX[0];
  if (P.rot) { g.translate(18, 18); g.rotate(P.rot); g.translate(-18, -18); }
  const k = P.kind, t = P.t;
  if (k === 'walk' || k === 'stand' || k === 'jump' || k === 'crouch') {
    const low = k === 'crouch' ? 4 : 0, mv = k === 'walk', ph = P.phase;
    if (k === 'crouch') wtail(9, 20 + low, Math.PI - 0.2, 14, 0.6, 14, t, -0.3); else wtail(9, 17, -1.95, 20, mv ? 0.9 : 0.7, mv ? 6 : 3, t, -0.5);
    for (const [lx, o] of [[9, 0], [12, 3.1], [20, 3.1], [23, 0]]) {
      let lift = 0, sx = 0;
      if (mv) { const s = Math.sin(ph + o); lift = Math.max(0, s) * 2; sx = Math.cos(ph + o) * 1.4; }
      if (k === 'jump') { sx = lx < 16 ? -3 : 3; lift = 1; }
      px(lx + sx, 19 + low, 2, Math.max(2, 8 - low - lift));
    }
    const by = 18.5 + low - (mv ? Math.abs(Math.sin(ph)) * 0.6 : 0), wig = k === 'crouch' ? Math.sin(t * 22) * 0.9 : 0;
    ell(16 + wig * 0.4, by, 9.5, 4.6); ell(10.5 + wig, by - 0.5, 4.6, 4.8);
    head(26, k === 'crouch' ? 16 : 11.5, P.eyes, P.look, P.face);
  } else if (k === 'sit' || k === 'groom' || k === 'peek' || k === 'swat' || k === 'shake') {
    if (k === 'peek') wtail(12, 24, -1.75, 25, 0.8, 3, t, -0.3); else wtail(12, 25, Math.PI, 19, 0.6, 2.2, t, 1.9);
    ell(16, 21.5, 6.2, 6); ell(13, 24, 6, 3.6); px(16, 22, 2, 6); px(19, 22, 2, 6);
    if (k === 'groom') px(21, 13 + Math.sin(t * 7), 2, 8);
    if (k === 'swat') px(22 + Math.abs(Math.sin(t * 12)) * 2, 11 - Math.abs(Math.sin(t * 12)) * 2, 2, 7);
    head(19 + (k === 'shake' ? Math.sin(t * 26) * 1.4 : 0), 10.5, P.eyes, P.look, P.face);
  } else if (k === 'loaf' || k === 'sleep') {
    const br = Math.sin(t * 1.8) * 0.5; wtail(8, 24, Math.PI - 0.1, 17, 0.25, 1.2, t, 1.6, 2.4);
    ell(16, 22.5 - br * 0.5, 10.5, 5 + br); head(25, k === 'sleep' ? 19 : 16.5, P.eyes, P.look, P.face);
  } else if (k === 'stretch') {
    wtail(8, 15, -2.0, 20, 0.6, 2.5, t, -0.4); px(8, 17, 2, 10); px(11, 17, 2, 10);
    ell(17, 19.5, 9.5, 4.2, 0.35); px(23, 25, 9, 2); head(29, 19.5, P.eyes, P.look, P.face);
  } else if (k === 'swim') {                     // doggy-paddling, head up, tail swishing
    const pd = Math.sin(t * 9);
    wtail(8, 18, Math.PI - 0.35, 19, 0.9, 5, t, -0.8);
    px(11 + pd * 2, 21, 2, 4); px(14 - pd * 2, 21, 2, 4); px(20 + pd * 2, 21, 2, 4); px(23 - pd * 2, 21, 2, 4);
    ell(16, 19, 9.5, 4.3); ell(10.5, 18.5, 4.6, 4.6);
    head(26, 12, P.eyes, P.look, P.face);
  } else if (k === 'dangle') {
    const sw = Math.sin(t * 5); wtail(15, 21, Math.PI * 0.72, 13, 1.0, 5, t, 0.4);
    px(14, 19 + (sw > 0 ? 1 : 0), 2, 7); px(20, 19 + (sw > 0 ? 0 : 1), 2, 7); ell(18, 16.5, 5, 7); head(18, 8, P.eyes, P.look, P.face);
  }
  g.restore();
  const d = g.getImageData(0, 0, GW, GH).data;
  for (let i = 0; i < GW * GH; i++) {
    if (d[i * 4 + 3] < 120) { grid[i] = -1; continue; }
    let b = 0, bd = 1e9;
    for (let p = 0; p < PAL.length; p++) { const c = PAL[p], q = (d[i * 4] - c[0]) ** 2 + (d[i * 4 + 1] - c[1]) ** 2 + (d[i * 4 + 2] - c[2]) ** 2; if (q < bd) { bd = q; b = p; } }
    grid[i] = b;
  }
}
// "Only on the desktop": every app window is in front of Nori. Uses the latest real window rects.
function wr(w) { return { x: w.tx ?? w.x, y: w.ty ?? w.y, w: w.tw ?? w.w, h: w.th ?? w.h }; }
function underWindow(x, y, list) {
  if (!S.behind) return false;
  for (const w of (list || wins)) { const r = wr(w); if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return true; }
  return false;
}
function windowsNear(x0, y0, x1, y1) { if (!S.behind) return []; return wins.filter((w) => { const r = wr(w); return r.x < x1 && r.x + r.w > x0 && r.y < y1 && r.y + r.h > y0; }); }
const canPerchWins = () => !S.behind && S.windows;
// clip: {r, c0, c1} in drawn-grid coordinates — cells at row >= r between columns c0..c1 are "behind" something
function shown(X, y, clip, box) {
  if (clip && y >= clip.r && X >= clip.c0 && X <= clip.c1) return false;
  if (box && box.occ.length && underWindow(box.L + (X + 0.5) * box.s, box.T + (y + 0.5) * box.s, box.occ)) return false;
  return true;
}
function paint(ctx, sc, gap, flip, ol, clip, box) {
  ctx.clearRect(0, 0, GW * sc, GH * sc);
  const at = (x, y) => x >= 0 && y >= 0 && x < GW && y < GH && grid[y * GW + x] >= 0;
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const v = grid[y * GW + x], X = flip ? GW - 1 - x : x;
    if (!shown(X, y, clip, box)) continue;
    if (v < 0) {
      if (ol && (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1))) { ctx.fillStyle = ol; ctx.fillRect(X * sc, y * sc, sc - gap, sc - gap); }
      continue;
    }
    ctx.fillStyle = HEX[v]; ctx.fillRect(X * sc, y * sc, sc - gap, sc - gap);
  }
}
const catEl = $('#cat'), cctx = catEl.getContext('2d'), shadowEl = $('#shadow');
const dpr = () => window.devicePixelRatio || 1;
function sizeCat() {
  const s = S.scale, d = dpr();
  catEl.width = GW * s * d; catEl.height = GH * s * d;
  catEl.style.width = GW * s + 'px'; catEl.style.height = GH * s + 'px';
  cctx.setTransform(d, 0, 0, d, 0, 0);
}

/* ---------- perches: where Nori can be ---------- */
const FLOOR = { type: 'floor' };
const CRATEP = { type: 'crate', id: 'crate' };
const sc = () => S.scale;
function tgt(p) { if (p.type === 'crate') { const b = crate(); return { x: b.x, y: b.y, w: b.w, h: b.h }; } return p.type === 'floor' ? FLOOR : (p.type === 'win' || p.type === 'pwin') ? winMap.get(p.id) : iconMap.get(p.id); }
function pX(p, lx) { if (p.type === 'floor') return lx; const o = tgt(p); return o ? o.x + lx : null; }
function pY(p, x) {
  if (p.type === 'floor') return floorY();
  if (p.type === 'crate') return crate().y;
  const o = tgt(p); if (!o) return null;
  return p.type === 'win' ? o.y : p.type === 'pwin' ? o.y + 19 * sc() : p.type === 'icon' ? o.y + 6 : o.y + Math.min(o.h, 68);
}
function pR(p) {
  if (p.type === 'floor') return [crate().x1 + 26, W - 30];   // the floor starts right of the crate
  if (p.type === 'crate') { const b = crate(); return [16, b.w - 16]; }
  const o = tgt(p); if (!o) return [0, 0];
  return p.type === 'win' ? [24, o.w - 24] : p.type === 'pwin' ? [44, o.w - 44] : p.type === 'icon' ? [o.w / 2 - 6, o.w / 2 + 6] : [o.w / 2, o.w / 2];
}
const loc = (p, x) => p.type === 'floor' ? x : x - tgt(p).x;
function clipRect(p) {
  if (!p) return null; const o = tgt(p); if (!o) return null;
  if (p.type === 'pwin') return { x0: o.x, x1: o.x + o.w, y: o.y };
  if (p.type === 'picon') return { x0: o.x - 6, x1: o.x + o.w + 6, y: o.y + 10 };
  return null;
}
function covered(x, y, upto) {
  const now = performance.now();
  for (let j = 0; j < upto; j++) { const w = wins[j]; if (now - w.born < 600) continue; if (x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h) return true; }
  return false;
}
function visible(p, x) {
  if (p.type === 'floor') return true;
  if (p.type === 'crate') { const b = crate(); return !underWindow(b.x + b.w / 2, b.y + b.h / 2); }
  const o = tgt(p); if (!o) return false;
  if (p.type === 'win' || p.type === 'pwin') { if (!canPerchWins()) return false; const i = wins.indexOf(o); return o.y > (p.type === 'win' ? topMin() : 44) && !covered(x, o.y - 6, i); }
  if (p.type === 'icon' && o.y + 6 < topMin() * 0.8) return false;   // top-row icon: no room above it
  return !covered(o.x + o.w / 2, o.y + o.h / 2, wins.length);
}

/* ---------- cat state ---------- */
const cat = { perch: null, lx: 0, x: W * 0.5, y: -140, vx: 0, vy: 0, face: 1, act: null, q: [], t: 0, phase: 0, kind: 'dangle', eyes: 'open', look: { x: 0, y: 0 }, rot: 0, lift: 0, blink: 4, held: false, clipP: null };
function route(to, lx) {
  const cur = cat.perch; if (!cur) return [{ t: 'jump', to, lx }];
  if (cur.type !== 'floor' && cur.type === to.type && cur.id === to.id) return [{ t: 'walk', x: lx }];
  const tx = pX(to, lx), ty = pY(to, tx); if (tx == null) return [];
  if (cur.type !== 'floor') {
    if (to.type !== 'floor' && Math.abs(tx - cat.x) < 360 && Math.abs(ty - cat.y) < 320) return [{ t: 'jump', to, lx }];
    const cx = clamp(cat.x + (tx > cat.x ? 70 : -70), 30, W - 30);
    if (to.type === 'floor') return [{ t: 'jump', to: FLOOR, lx: cx }, { t: 'walk', x: lx }];
    return [{ t: 'jump', to: FLOOR, lx: cx }, { t: 'walk', x: clamp(tx + (cx < tx ? -90 : 90), 30, W - 30) }, { t: 'jump', to, lx }];
  }
  if (to.type === 'floor') return [{ t: 'walk', x: lx }];
  return [{ t: 'walk', x: clamp(tx + (cat.x < tx ? -90 : 90), 30, W - 30) }, { t: 'jump', to, lx }];
}
function next() {
  if (R.open && !cat.q.some((a) => a.t === 'remind')) cat.q = [];
  else if (teaser.on && !R.open && !cat.q.some((a) => a.t === 'hunt')) cat.q = [];
  cat.act = cat.q.shift() || null; if (!cat.act) { plan(); cat.act = cat.q.shift() || { t: 'pose', k: 'sit', d: 1 }; } cat.act.e = 0; }
function go(list) { if (cat.held || !cat.perch) return false; cat.q = list; next(); return true; }
function spots() {
  const c = [];
  if (canPerchWins()) wins.forEach((w) => {
    if (w.y < topMin() || w.w < 200) return;
    const lx = rnd(40, w.w - 40), p = { type: 'win', id: w.id };
    if (visible(p, w.x + lx)) c.push({ p, lx, w });
  });
  icons.forEach((o) => { const p = { type: 'icon', id: o.id }; if (visible(p)) c.push({ p, lx: o.w / 2, o }); });
  if (visible(CRATEP) && Math.random() < 0.5) { const b = crate(); c.push({ p: CRATEP, lx: rnd(20, b.w - 20) }); }
  return c;
}
// somewhere along the bottom that isn't covered by a window (if there is such a place)
function openFloorX() {
  for (let i = 0; i < 12; i++) { const x = rnd(60, W - 60); if (!underWindow(x, floorY() - 40)) return x; }
  return rnd(60, W - 60);
}
function plan() {
  if (R.open) { cat.q = [...route(FLOOR, R.cx), { t: 'remind' }]; return; }
  if (teaser.on) { cat.q = [{ t: 'hunt', mode: 'stalk' }]; return; }
  if (chasing()) { cat.q = [{ t: 'hunt', mode: 'stalk', mouse: true }]; return; }
  const sp = spots(), s = sp.length ? pick(sp) : null, r = Math.random();
  if (idleSec > 90) {
    const ic = sp.filter((x) => x.o); const z = ic.length ? pick(ic) : s;
    cat.q = z ? [...route(z.p, z.lx), { t: 'pose', k: 'loaf', d: 3 }, { t: 'pose', k: 'sleep', d: rnd(60, 150) }] : [{ t: 'pose', k: 'loaf', d: 2 }, { t: 'pose', k: 'sleep', d: 90 }];
    return;
  }
  const iconSpots = sp.filter((x) => x.o);
  if (iconSpots.length && r < 0.4) {           // hop around the desktop icons, up and down
    const tour = []; let lastFloor = false;
    const hops = Math.min(iconSpots.length + 1, 2 + Math.floor(Math.random() * 3));
    const order = iconSpots.map((z) => [Math.random(), z]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    for (let i = 0; i < hops; i++) {
      const z = order[i % order.length];
      if (i > 0 && !lastFloor && Math.random() < 0.3) { tour.push({ t: 'jump', to: FLOOR, lx: clamp(z.o.x + z.o.w / 2 + rnd(-60, 60), 30, W - 30) }, { t: 'pose', k: 'sit', d: rnd(0.5, 1.5) }); lastFloor = true; }
      else lastFloor = false;
      tour.push(i === 0 ? null : { t: 'jump', to: z.p, lx: z.lx }, { t: 'pose', k: pick(['sit', 'sit', 'stand', 'groom']), d: rnd(0.8, 2.5) });
      if (i === 0) tour.splice(tour.indexOf(null), 1, ...route(z.p, z.lx));
    }
    tour.push({ t: 'pose', k: pick(['loaf', 'sit', 'sleep']), d: rnd(4, 12) });
    cat.q = tour.filter(Boolean);
  }
  else if (iconSpots.length && r < 0.78) {     // rest, nap or hide on / behind an icon
    const z = pick(iconSpots), mode = pick(['rest', 'rest', 'nap', 'nap', 'hide', 'hide']);
    if (mode === 'hide') cat.q = [...route({ type: 'picon', id: z.p.id }, z.o.w / 2), { t: 'pose', k: 'peek', d: rnd(10, 25) }];
    else if (mode === 'nap') cat.q = [...route(z.p, z.lx), { t: 'pose', k: 'loaf', d: rnd(3, 6) }, { t: 'pose', k: 'sleep', d: rnd(25, 70) }];
    else cat.q = [...route(z.p, z.lx), { t: 'pose', k: 'sit', d: rnd(3, 8) }, { t: 'pose', k: pick(['groom', 'loaf', 'sit']), d: rnd(5, 15) }];
  }
  else if (Math.random() < 0.25) {             // playful leaps around the open wallpaper
    cat.leaps = 1 + Math.floor(Math.random() * 3);
    cat.q = [{ t: 'pose', k: 'stand', d: rnd(0.4, 1) }, { t: 'leap' }];
  }
  else if (r < 0.2) cat.q = cat.perch.type === 'floor' ? [{ t: 'walk', x: openFloorX() }, { t: 'pose', k: pick(['sit', 'stand', 'sit']), d: rnd(2, 6) }] : [{ t: 'pose', k: 'sit', d: 2 }, ...route(FLOOR, rnd(60, W - 60))];
  else if (r < 0.46 && s) cat.q = [...route(s.p, s.lx), { t: 'pose', k: 'sit', d: rnd(3, 7) }, { t: 'pose', k: pick(['loaf', 'groom', 'sleep', 'sit', 'walkabout']), d: rnd(6, 20) }];
  else if (r < 0.62 && s) {
    const p = s.w ? { type: 'pwin', id: s.p.id } : { type: 'picon', id: s.p.id };
    const lx = s.w ? clamp(s.lx, 44, s.w.w - 44) : s.o.w / 2;
    cat.q = [...route(p, lx), { t: 'pose', k: 'peek', d: rnd(9, 18) }];
  }
  else if (r < 0.72) cat.q = [{ t: 'pose', k: 'groom', d: rnd(2, 4) }, { t: 'pose', k: 'sit', d: 2 }];
  else if (r < 0.85 && mouse.seen) { const x = clamp(mouse.x + (mouse.x > cat.x ? -70 : 70), 40, W - 40); cat.q = [...route(FLOOR, x), { t: 'pose', k: 'sit', d: 5, hi: true }]; }
  else cat.q = [{ t: 'pose', k: 'loaf', d: rnd(4, 8) }, { t: 'pose', k: 'sleep', d: rnd(15, 35) }];
  // a stroll along a window's top edge
  cat.q = cat.q.flatMap((a) => a.k === 'walkabout' ? [{ t: 'walkon' }, { t: 'pose', k: 'sit', d: 3 }] : [a]);
}
function land(p, x) { cat.perch = p; const [lo, hi] = pR(p); cat.lx = clamp(loc(p, x), lo, hi); cat.vx = cat.vy = 0; cat.rot = 0; cat.clipP = null; cat.y = pY(p, pX(p, cat.lx)); dust(cat.x, cat.y); }
function fallOff(msg) { cat.perch = null; cat.vx = 0; cat.vy = 0; cat.act = null; cat.q = []; cat.lift = 0; if (msg) say(msg, 1.2); }
let dropped = false, firstRun = !store.get('met', 0);
function afterLand() {
  cat.act = null; cat.q = [{ t: 'pose', k: 'sit', d: 0.5 }];
  if (pendingClick) { cat.q = [pendingClick]; pendingClick = null; cat.leaps = 0; }
  else if (cat.leaps > 0 && !teaser.on && !chasing() && !R.open) cat.q = [{ t: 'pose', k: 'crouch', d: rnd(0.2, 0.6) }, { t: 'leap' }];
  else cat.leaps = 0;
  if (dropped) { dropped = false; cat.q.push({ t: 'pose', k: 'groom', d: 2 }); if (Math.random() < 0.6) say(pick(['hmph.', 'I meant to do that.', '*smooths fur*'])); }
  if (firstRun) { firstRun = false; store.set('met', 1); setTimeout(() => say(`Hi! I'm ${S.name}.`, 3), 400); setTimeout(() => say('Pet me, or right-click me for my menu.', 4), 3800); }
}
function step(dt) {
  cat.t += dt;
  if (cat.held) { cat.kind = 'dangle'; cat.eyes = 'wide'; const tx = mouse.x, ty = Math.max(mouse.y + 21 * sc(), topMin()); cat.vx = (tx - cat.x) / Math.max(dt, 0.001); cat.vy = (ty - cat.y) / Math.max(dt, 0.001); cat.x = tx; cat.y = ty; return; }
  // is the thing we're standing on still there and visible?
  if (cat.perch && cat.perch.type === 'floor' && cat.lx < pR(FLOOR)[0]) {   // somehow inside the crate: hop up onto it
    if (inCrate(cat.lx, 4)) { const b = crate(); cat.perch = CRATEP; cat.lx = clamp(cat.lx - b.x, 16, b.w - 16); } else cat.lx = pR(FLOOR)[0];
  }
  if (cat.perch && cat.perch.type !== 'floor') {
    const o = tgt(cat.perch);
    if (!o) fallOff(pick(['eep!', 'whoa!']));
    else if (!visible(cat.perch, cat.x)) {
      cat.hidT = (cat.hidT || 0) + dt;          // only react if it stays covered (window reorders flicker)
      if (cat.hidT > 0.6) {
        cat.hidT = 0;
        if (cat.perch.type === 'pwin' || cat.perch.type === 'picon') { cat.perch = null; cat.y -= 19 * sc(); fallOff(); }
        else fallOff(pick(['eep!', 'hey!']));
      }
    } else { cat.hidT = 0; const [lo, hi] = pR(cat.perch); cat.lx = clamp(cat.lx, lo, hi); if (o.moved > 900 && Math.random() < 0.05) say(pick(['whoa!', 'wheee!']), 1); }
  }
  const a = cat.act;
  if (!cat.perch && !(a && a.t === 'jump' && a.air)) { // falling
    cat.vy += 1700 * dt; let nx = cat.x + cat.vx * dt; const ny = cat.y + cat.vy * dt; cat.vx *= 0.995;
    if (nx < 30 || nx > W - 30) { cat.vx *= -0.4; nx = clamp(nx, 30, W - 30); }
    cat.kind = cat.vy > 0 ? 'jump' : 'dangle'; cat.rot = clamp(cat.vy / 1600, -0.5, 0.5);
    if (cat.vy > 0) {
      if (canPerchWins()) for (let i = 0; i < wins.length; i++) { const w = wins[i]; if (cat.y <= w.y && ny >= w.y && w.y > topMin() && nx > w.x + 14 && nx < w.x + w.w - 14 && !covered(nx, w.y - 6, i)) { cat.x = nx; land({ type: 'win', id: w.id }, nx); afterLand(); return; } }
      for (const o of icons) { const ty = o.y + 6; if (cat.y <= ty && ny >= ty && nx > o.x + 4 && nx < o.x + o.w - 4 && visible({ type: 'icon', id: o.id })) { cat.x = nx; land({ type: 'icon', id: o.id }, nx); afterLand(); return; } }
    }
    if (cat.vy > 0 && inCrate(nx, 4) && cat.y <= crate().y + 2 && ny >= crate().y) { cat.x = nx; land(CRATEP, nx); afterLand(); return; }
    if (cat.vy > 0 && ny >= floorY()) { cat.x = nx; land(inCrate(nx, 4) ? CRATEP : FLOOR, nx); afterLand(); return; }
    cat.x = nx; cat.y = ny; return;
  }
  if (!cat.act) next();
  const A = cat.act; A.e += dt;
  switch (A.t) {
    case 'walk': {
      { const [lo, hi] = pR(cat.perch); A.x = clamp(A.x, lo, hi); }   // never walk into the crate
      const d = A.x - cat.lx; if (Math.abs(d) < 2) { next(); break; }
      cat.face = Math.sign(d); cat.lx += Math.sign(d) * Math.min(Math.abs(d), 78 * dt); cat.phase += dt * 9; cat.kind = 'walk'; cat.eyes = 'open'; break;
    }
    case 'walkon': { const [lo, hi] = pR(cat.perch); cat.q.unshift({ t: 'walk', x: rnd(lo, hi) }); next(); break; }
    case 'jump': {
      if (!A.air) {
        if (A.to && pX(A.to, A.lx) == null) { next(); break; }
        if (A.to) { const [lo, hi] = pR(A.to); if (A.to.type === 'floor' || A.to.type === 'crate') A.lx = clamp(A.lx, lo, hi); }
        cat.kind = 'crouch'; cat.eyes = A.pounce ? 'wide' : 'open'; if (A.e < (A.pounce ? 0.05 : 0.3)) break;
        A.air = true; A.e2 = 0; A.sx = cat.x; A.sy = cat.y;
        if (A.to) { A.ex = pX(A.to, A.lx); A.ey = pY(A.to, A.ex); } else { A.ex = clamp(A.px, 30, W - 30); A.ey = clamp(A.py, topMin(), floorAt(A.ex)); }   // never land inside the glasses: on top of them
        const dist = Math.hypot(A.ex - A.sx, A.ey - A.sy); A.dur = clamp(dist / 520, 0.4, 1.05);
        A.h = A.to ? Math.max(36, (A.sy - A.ey) * 0.35 + 40) : 24;
        cat.face = A.ex >= A.sx ? 1 : -1; cat.perch = null; cat.lift = 0; sfx.hop();
      }
      A.e2 += dt; const s = Math.min(1, A.e2 / A.dur);
      if (A.to) { const x = pX(A.to, A.lx); if (x == null) { cat.act = null; cat.q = []; cat.clipP = null; break; } A.ex = x; A.ey = pY(A.to, x); }
      const nx = A.sx + (A.ex - A.sx) * s, ny = A.sy + (A.ey - A.sy) * s - A.h * 4 * s * (1 - s);
      const vx = (nx - cat.x) / dt, vy = (ny - cat.y) / dt; cat.x = nx; cat.y = ny; cat.kind = 'jump';
      cat.rot = clamp(Math.atan2(vy, Math.abs(vx) + 1) * 0.6, -0.6, 0.6);
      cat.clipP = A.to && (A.to.type === 'pwin' || A.to.type === 'picon') && s > 0.5 ? A.to : null;
      if (A.pounce && !A.caught) { const fp = A.mouse ? mouse : feather.tip; if (Math.hypot(fp.x - cat.x, fp.y - (cat.y - 10 * sc())) < 16 * sc()) { A.caught = true; caught(A.mouse); } }
      if (s >= 1) { if (A.click) { burst(A.ex, A.ey - 6 * sc(), 'spark', 6); if (Math.random() < 0.3) say(pick(['got it!', 'gotcha!', 'mine!']), 1); } if (A.to) { land(A.to, A.ex); cat.kind = 'sit'; next(); } else { cat.vx = vx * 0.2; cat.vy = 0; cat.act = null; cat.q = []; } }
      break;
    }
    case 'pose': {
      cat.kind = A.k; cat.eyes = A.eyes || (A.k === 'sleep' || A.k === 'groom' ? 'closed' : 'open');
      if (A.k === 'sleep' && (A.z = (A.z || 0) - dt) <= 0) { A.z = 1.4; zzz(); }
      if (A.k === 'peek') { const near = Math.hypot(mouse.x - cat.x, mouse.y - cat.y) < 190; cat.lift += ((near || A.e % 8 > 5 ? 1 : 0) - cat.lift) * Math.min(1, dt * 6); }
      if ((A.k === 'sit' || A.k === 'stand') && Math.abs(mouse.x - cat.x) > 90 && Math.random() < dt * 0.5) cat.face = Math.sign(mouse.x - cat.x);
      if (A.hi && A.e < dt * 2 && Math.random() < 0.6) say(pick(['mrrp?', 'hi!', '*blinks slowly*']));
      if (A.e >= A.d) next();
      break;
    }
    case 'remind': {
      cat.lift = 0; cat.kind = R.open === 'breaking' ? (Math.floor(A.e / 5) % 2 ? 'loaf' : 'stretch') : 'sit'; cat.eyes = R.open === 'breaking' ? 'closed' : 'open';
      if (R.open && R.open !== 'breaking' && !R.shown) showCard(R.open);
      if (!R.open) next();
      break;
    }
    case 'hunt': hunt(A, dt); break;
    case 'reach': reach(A, dt); break;
    case 'leap': {                                 // jump up to a random open spot, then drop back down
      let x = cat.x, y = cat.y;
      for (let i = 0; i < 12; i++) {
        x = clamp(cat.x + rnd(-320, 320), 40, W - 40); y = rnd(Math.max(topMin(), H * 0.4), floorY() - 70);
        if (!underWindow(x, y) && !underWindow(x, floorY() - 30)) break;
      }
      cat.leaps = Math.max(0, (cat.leaps || 1) - 1);
      cat.q = [{ t: 'jump', px: x, py: y, pounce: true }]; next(); break;
    }
  }
  if (cat.act && !(cat.act.t === 'pose' && cat.act.k === 'peek')) cat.lift = Math.max(0, cat.lift - dt * 4);
}
// the surface right below a point that Nori could stand on: a visible window top, or the bottom of the screen
function surfaceUnder(pt) {
  let best = FLOOR, by = floorY();
  if (inCrate(pt.x) && pt.y <= crate().y + 12) { best = CRATEP; by = crate().y; }
  if (canPerchWins()) for (const w of wins) {
    if (pt.x < w.x + 30 || pt.x > w.x + w.w - 30 || w.y < pt.y - 10 || w.y >= by) continue;
    const p = { type: 'win', id: w.id };
    if (visible(p, pt.x)) { best = p; by = w.y; }
  }
  return best;
}
const samePerch = (a, b) => a && b && a.type === b.type && (a.type === 'floor' || a.id === b.id);
function hunt(A, dt) {
  if (A.mouse) {
    if (!chasing() || !S.chase || teaser.on || R.open) { endChase(); next(); return; }
    if (underWindow(mouse.x, mouse.y)) { A.lost = (A.lost || 0) + dt; if (A.lost > 0.8) { endChase(); next(); return; } } else A.lost = 0;
    if (mouse.speed > 300) chase.until = Math.min(Math.max(chase.until, Date.now() + 3000), (chase.start || Date.now()) + 25000);
  } else if (!teaser.on) { next(); return; }
  const fp = A.mouse ? mouse : feather.tip, dx = fp.x - cat.x, above = cat.y - fp.y;
  A.bored = mouse.speed > 60 ? 0 : (A.bored || 0) + dt;
  if (A.mouse) {
    A.still = mouse.speed < 40 ? (A.still || 0) + dt : 0;
    const sameSpot = chase.lx != null && Math.hypot(mouse.x - chase.lx, mouse.y - chase.ly) < 25;
    if (A.still > 0.6 && !sameSpot) {               // the cursor stopped: go and jump right onto it
      chase.lx = mouse.x; chase.ly = mouse.y;
      cat.q = [{ t: 'reach', x: mouse.x, y: mouse.y, why: 'cursor' }, { t: 'pose', k: pick(['sit', 'swat', 'sit']), d: rnd(1, 2) }, { t: 'hunt', mode: 'stalk', mouse: true, leapt: true }];
      next(); return;
    }
    if (A.still > 5) { endChase(); cat.q = [{ t: 'pose', k: pick(['sit', 'groom', 'loaf']), d: rnd(2, 4) }]; next(); return; }
    if (A.still > 0.6) { cat.kind = 'sit'; cat.face = Math.sign(mouse.x - cat.x) || cat.face; return; }   // waiting next to it
  }
  if (A.bored > 7) { cat.kind = A.bored > 14 ? 'loaf' : 'sit'; cat.eyes = A.bored > 14 ? 'closed' : 'open'; return; }
  cat.eyes = 'wide';
  const again = { t: 'hunt', mode: 'stalk', mouse: A.mouse };
  if (cat.perch.type === 'pwin' || cat.perch.type === 'picon') { cat.q = [{ t: 'jump', to: FLOOR, lx: clamp(cat.x + 60, 30, W - 30) }, again]; next(); return; }
  if (A.mode === 'stalk') {
    // in reach: crouch, wiggle, pounce
    if (Math.abs(dx) < 140 && above < 330 && above > -260) { A.mode = 'crouch'; A.c = A.mouse ? rnd(0.2, 0.55) : rnd(0.4, 1.1); return; }
    // get onto the surface right under the target (climb a window, or drop down)
    const dest = surfaceUnder(fp);
    if (!samePerch(dest, cat.perch) && A.e > 0.35) {
      const [lo, hi] = pR(dest), lx = clamp(loc(dest, fp.x - Math.sign(dx || 1) * 60), lo, hi);
      const tx = pX(dest, lx), ty = pY(dest);
      if (Math.abs(tx - cat.x) < 420 && Math.abs(ty - cat.y) < 460) { cat.q = [{ t: 'jump', to: dest, lx }, again]; next(); return; }
      if (cat.perch.type !== 'floor') { cat.q = [{ t: 'jump', to: FLOOR, lx: clamp(cat.x + Math.sign(dx || 1) * 80, 30, W - 30) }, again]; next(); return; }
    }
    // run along what she's on, to just below the target
    const [lo, hi] = pR(cat.perch), want = loc(cat.perch, fp.x - Math.sign(dx) * 70);
    if (cat.perch.type !== 'floor' && (want < lo - 4 || want > hi + 4)) { cat.q = [{ t: 'jump', to: FLOOR, lx: clamp(fp.x - Math.sign(dx) * 80, 40, W - 40) }, again]; next(); return; }
    const tl = clamp(want, lo, hi), d = tl - cat.lx;
    if (Math.abs(d) < 3) { // below it but it's too high: sit up and stare, chattering
      cat.kind = 'sit'; cat.face = Math.sign(dx) || cat.face;
      if (Math.random() < dt * 0.35) say(pick(['ek ek ek', '*chatters*', 'mrrrp!']), 1.4);
      return;
    }
    const sp = A.mouse ? 290 : 220; cat.face = Math.sign(d); cat.lx += Math.sign(d) * Math.min(Math.abs(d), sp * dt); cat.phase += dt * (A.mouse ? 22 : 17); cat.kind = 'walk';
  } else {
    cat.kind = 'crouch'; cat.face = Math.sign(dx) || cat.face; A.c -= dt;
    if (Math.abs(dx) > 230 || above > 360) { A.mode = 'stalk'; return; }
    if (A.c <= 0) { cat.q = [{ t: 'jump', px: fp.x, py: fp.y, pounce: true, mouse: A.mouse }]; next(); }
  }
}

/* ---------- chasing your cursor, like a real cat ---------- */
const CHASE_CHANCE = 0.35;               // chance per quick mouse movement
const chase = { until: 0, cool: 0 };
const chasing = () => Date.now() < chase.until;
function maybeChase() {                          // start following the cursor (only on the bare desktop)
  const n = Date.now();
  if (!S.chase || R.open || cat.held || drag || chasing() || n < chase.cool || party.on) return;
  if (underWindow(mouse.x, mouse.y)) return;                      // you're working in a window: leave you be
  const a = cat.act, sleeping = a && a.t === 'pose' && a.k === 'sleep';
  if (sleeping && Math.random() < 0.6) { chase.cool = n + 6000; return; }   // a deep sleeper sometimes ignores you
  chase.start = n; chase.until = n + 15000;
  if (!cat.perch || go([{ t: 'hunt', mode: 'stalk', mouse: true }])) say(pick(sleeping ? ['!?', 'huh?!'] : ['!!', '*wiggle wiggle*', 'mrrp!']), 1.1);
}
function endChase() { chase.until = 0; chase.cool = Date.now() + 2500; }

/* ---------- going to a point: your clicks, and "Call Nori over" ---------- */
let pendingClick = null, callArmed = 0;
function reachTo(x, y, why) {
  chase.until = 0;
  const A = { t: 'reach', x: clamp(x, 20, W - 20), y: clamp(y, topMin(), floorAt(clamp(x, 20, W - 20))), why };
  if (!cat.perch) { pendingClick = A; cat.q = [A]; return; }  // mid-air: go as soon as she lands
  pendingClick = null; cat.q = [A]; next();
}
function onClick(x, y) {
  const called = Date.now() < callArmed;
  if ((!S.clicks && !called) || teaser.on || R.open || cat.held || drag || y < 0) return;
  if (underWindow(x, y)) return;                                 // a click in one of your windows, not for Nori
  if (hit(x, y) || overGlasses(x, y)) return;               // a pet or a glass, not a target
  if (card.classList.contains('on')) { const r = card.getBoundingClientRect(); if (x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 6 && y <= r.bottom + 6) return; }
  callArmed = 0;
  reachTo(x, y, called ? 'call' : 'click');
  if (called) say('coming!', 1.2);
}
// Run, climb onto the window (or icon) under the point, then leap the rest of the way.
function reach(A, dt) {
  const p = cat.perch; if (!p) { next(); return; }
  const dx = A.x - cat.x, above = cat.y - A.y;
  cat.eyes = 'wide';
  if (A.crouch != null) {
    cat.kind = 'crouch'; cat.face = Math.sign(dx) || cat.face; A.crouch -= dt;
    if (A.crouch <= 0) { cat.q = [{ t: 'jump', px: A.x, py: A.y, pounce: true, click: true }]; next(); }
    return;
  }
  const run = (to) => { const d = to - cat.lx; cat.face = Math.sign(d) || cat.face; cat.lx += Math.sign(d) * Math.min(Math.abs(d), 330 * dt); cat.phase += dt * 24; cat.kind = 'walk'; return Math.abs(d) < 3; };
  // a point at the bottom of the screen: just run there and swat it
  if (p.type === 'floor' && !inCrate(A.x, 20) && A.y >= floorY() - 30) {
    if (run(clamp(A.x - Math.sign(dx) * 30, 30, W - 30))) { burst(A.x, A.y - 10, 'spark', 5); cat.q = [{ t: 'pose', k: 'swat', d: 0.8 }, { t: 'pose', k: 'sit', d: 2.5, eyes: 'happy' }]; next(); }
    return;
  }
  // within leaping distance: crouch and pounce
  if (Math.abs(dx) < 140 && above < 330 && above > -260) { A.crouch = 0.25; return; }
  // climb up to (or drop down to) the surface right under the point
  const dest = surfaceUnder(A);
  if (!samePerch(dest, p) && A.e > 0.3) {
    const [lo, hi] = pR(dest), lx = clamp(loc(dest, A.x - Math.sign(dx || 1) * 50), lo, hi), tx = pX(dest, lx), ty = pY(dest);
    if (Math.abs(tx - cat.x) < 420 && Math.abs(ty - cat.y) < 460) { cat.q = [{ t: 'jump', to: dest, lx }, A]; next(); return; }
    if (p.type !== 'floor') { cat.q = [{ t: 'jump', to: FLOOR, lx: clamp(cat.x + Math.sign(dx || 1) * 80, 30, W - 30) }, A]; next(); return; }
  }
  // run along what she's on; when she can't get closer, leap all the way up
  const [lo, hi] = pR(p), want = loc(p, A.x - Math.sign(dx) * 50);
  if (run(clamp(want, lo, hi))) A.crouch = 0.3;
}

/* ---------- feather teaser (hangs from your real cursor) ---------- */
const teaser = { on: false }, feather = { pts: [], tip: { x: -999, y: -999 } };
function resetFeather() { feather.pts = Array.from({ length: 8 }, (_, i) => ({ x: mouse.x, y: mouse.y + i * 11, ox: mouse.x, oy: mouse.y + i * 11 })); }
function featherStep(dt) {
  if (!teaser.on) return; const P = feather.pts; P[0].x = mouse.x + 2; P[0].y = mouse.y + 2;
  for (let i = 1; i < P.length; i++) { const p = P[i], vx = (p.x - p.ox) * 0.97, vy = (p.y - p.oy) * 0.97; p.ox = p.x; p.oy = p.y; p.x += vx; p.y += vy + 1100 * dt * dt; }
  for (let k = 0; k < 5; k++) for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = (d - 11) / d;
    if (i === 1) { b.x -= dx * f; b.y -= dy * f; } else { a.x += dx * f * 0.5; a.y += dy * f * 0.5; b.x -= dx * f * 0.5; b.y -= dy * f * 0.5; }
  }
  for (const p of P) p.y = Math.min(p.y, floorY());
  feather.tip = P[P.length - 1];
}
function setTeaser(on) {
  teaser.on = on;
  if (on) { resetFeather(); if (cat.perch && !R.open) go([{ t: 'hunt', mode: 'stalk' }]); say(pick(['!!', 'a bird?!', 'mine!']), 1.2); }
  else if (cat.act && cat.act.t === 'hunt') next();
}
function caught(isMouse) {
  if (isMouse) { burst(mouse.x, mouse.y, 'spark', 8); say(pick(['got it!', 'gotcha!', 'caught the arrow!']), 1.2); if (Math.random() < 0.4) sfx.meow(); return; }
  burst(feather.tip.x, feather.tip.y, 'spark', 8); const t = feather.tip; t.ox = t.x - rnd(-14, 14); t.oy = t.y + 12; say(pick(['got it!', 'gotcha!', 'mine!']), 1.2); if (Math.random() < 0.4) sfx.meow(); }

/* ---------- particles ---------- */
const fx = $('#fx'), fc = fx.getContext('2d'); let parts = [], fxDirty = true;
const SPR = { heart: ['.x.x.', 'xxxxx', 'xxxxx', '.xxx.', '..x..'], spark: ['..x..', '.x.x.', 'x...x', '.x.x.', '..x..'], drop: ['..x..', '.xxx.', 'xxxxx', 'xxxxx', '.xxx.'], dust: ['xx', 'xx'] };
const SCOL = { heart: '#ff7a8a', spark: '#f4d35e', drop: '#58b6ef', dust: 'rgba(122,100,112,.55)' };
function burst(x, y, kind, n) { for (let i = 0; i < n; i++) parts.push({ x: x + rnd(-12, 12), y: y + rnd(-8, 4), vx: rnd(-40, 40), vy: kind === 'dust' ? rnd(-30, -5) : rnd(-110, -50), life: kind === 'dust' ? 0.5 : 1.3, max: kind === 'dust' ? 0.5 : 1.3, kind }); }
const dust = (x, y) => burst(x, y, 'dust', 5);
function hearts(n = 3) { burst(cat.x + cat.face * 6 * sc(), cat.y - 20 * sc(), 'heart', n); }
function zzz() { parts.push({ x: cat.x + cat.face * 8 * sc(), y: cat.y - 16 * sc() - cat.lift * 7 * sc(), vx: cat.face * 14, vy: -26, life: 2.4, max: 2.4, kind: 'z' }); }
function drawFx(dt) {
  const busy = parts.length || teaser.on || S.behind || party.on;
  if (!busy && !fxDirty) return;
  fxDirty = !!busy;
  const d = dpr(); fc.setTransform(d, 0, 0, d, 0, 0); fc.clearRect(0, 0, W, H);
  parts = parts.filter((p) => (p.life -= dt) > 0);
  for (const p of parts) {
    p.x += p.vx * dt; p.y += p.vy * dt; if (p.kind !== 'z') p.vy += p.kind === 'dust' ? 0 : 40 * dt;
    if (!party.on && underWindow(p.x, p.y)) continue;
    fc.globalAlpha = Math.min(1, (p.life / p.max) * 2);
    if (p.kind === 'z') { fc.fillStyle = '#2a1f2b'; fc.strokeStyle = '#fffaf6'; fc.lineWidth = 3; fc.font = `700 ${Math.round(14 + (1 - p.life / p.max) * 10)}px ui-monospace,Menlo,monospace`; const zx = p.x + Math.sin(p.life * 3) * 5; fc.strokeText('z', zx, p.y); fc.fillText('z', zx, p.y); continue; }
    const s = SPR[p.kind], c = 3; fc.fillStyle = SCOL[p.kind];
    s.forEach((r, y) => [...r].forEach((v, x) => { if (v === 'x') fc.fillRect(Math.round(p.x) + x * c, Math.round(p.y) + y * c, c, c); }));
  }
  fc.globalAlpha = 1;
  if (teaser.on) {
    const P = feather.pts, m = P[0];
    fc.strokeStyle = '#3a3340'; fc.lineWidth = 1.5; fc.beginPath(); fc.moveTo(m.x, m.y); P.forEach((p) => fc.lineTo(p.x, p.y)); fc.stroke();
    const t = P[P.length - 1], b = P[P.length - 2], ang = Math.atan2(t.y - b.y, t.x - b.x) - Math.PI / 2;
    fc.save(); fc.translate(t.x, t.y); fc.rotate(ang);
    const F = ['..q..', '..q..', '.ppp.', 'ptptp', 'ppppp', 'ptptp', '.ppp.', '..p..'], FC = { p: '#ff7a8a', t: '#49c6b8', q: '#8b5a3c' };
    F.forEach((r, y) => [...r].forEach((v, x) => { if (v !== '.') { fc.fillStyle = FC[v]; fc.fillRect((x - 2.5) * 3, y * 3, 3, 3); } }));
    fc.restore();
  }
}

/* ---------- sound (synthesised, no files) ---------- */
let AC = null;
const ac = () => { if (!S.snd) return null; try { if (!AC) AC = new AudioContext(); if (AC.state === 'suspended') AC.resume(); } catch (e) { AC = null; } return AC; };
function tone(type, f0, f1, dur, vol, f2) {
  const a = ac(); if (!a) return; const t = a.currentTime, o = a.createOscillator(), v = a.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t);
  if (f2) { o.frequency.linearRampToValueAtTime(f1, t + dur * 0.3); o.frequency.linearRampToValueAtTime(f2, t + dur); } else o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(vol, t + 0.03); v.gain.linearRampToValueAtTime(0, t + dur); let n = o;
  if (type === 'sawtooth') { const f = a.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2.5; f.frequency.setValueAtTime(900, t); f.frequency.linearRampToValueAtTime(1900, t + dur * 0.3); f.frequency.linearRampToValueAtTime(700, t + dur); o.connect(f); n = f; }
  n.connect(v).connect(a.destination); o.start(t); o.stop(t + dur + 0.05);
}
const sfx = {
  meow() { const b = rnd(430, 560); tone('sawtooth', b, b * 1.55, 0.5, 0.13, b * 1.05); },
  hop() { tone('sine', 300, 520, 0.09, 0.03); },
  chirp() { tone('sine', 880, 1320, 0.12, 0.05); setTimeout(() => tone('sine', 1100, 1650, 0.12, 0.05), 140); },
  purr() {
    const a = ac(); if (!a) return; const t = a.currentTime, len = 1.4, buf = a.createBuffer(1, a.sampleRate * len, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const s = a.createBufferSource(), f = a.createBiquadFilter(), am = a.createGain(), lfo = a.createOscillator(), lg = a.createGain(), v = a.createGain();
    s.buffer = buf; f.type = 'lowpass'; f.frequency.value = 220; lfo.frequency.value = 24; lg.gain.value = 0.5; am.gain.value = 0.5; lfo.connect(lg).connect(am.gain);
    v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(0.35, t + 0.2); v.gain.linearRampToValueAtTime(0, t + len);
    s.connect(f).connect(am).connect(v).connect(a.destination); s.start(t); lfo.start(t); s.stop(t + len); lfo.stop(t + len);
  },
};

/* ---------- 10 glasses of water, bottom-left of the screen ---------- */
const crateEl = $('#glassbox'), crctx = crateEl.getContext('2d');
const glassesEl = crateEl;                         // (kept name for older code paths)
let crateDirty = true, popGlass = -1, popT = 0;
// a clear glass box with light, see-through edges (no black lines)
const CC = { edge: 'rgba(255,255,255,.55)', lid: 'rgba(255,255,255,.38)', box: 'rgba(225,245,255,.16)',
  glassEdge: '#2a1f2b', glass: 'rgba(235,248,255,.32)', water: '#58b6ef', waterTop: '#8fd0f7', shine: 'rgba(255,255,255,.9)' };
function crateCell(c, r) {                         // colour of one grid cell of the box
  const { cols, rows } = CRATE;
  if (r === 0 || r === rows - 1 || c === 0 || c === cols - 1) return CC.edge;
  if (r === 1) return CC.lid;
  const x = c - 1 - GL.pad;
  if (x < 0 || x >= 10 * GL.w + 9 * GL.gap) return CC.box;
  const gi = Math.floor(x / (GL.w + GL.gap)), gc = x % (GL.w + GL.gap), gr = r - GL.top;
  if (gi >= GOAL || gc >= GL.w || gr < 0 || gr >= GL.h) return CC.box;
  if (gc === 0 || gc === GL.w - 1 || gr === GL.h - 1) return CC.glassEdge;          // the glass itself
  const full = gi < water.n, bob = gi === popGlass && popT > 0 ? 1 : 0;
  if (gc === 2 && gr >= 3 && gr <= 7) return CC.shine;
  if (full && gr >= 3 - bob) return gr <= 3 - bob ? CC.waterTop : CC.water;
  return CC.glass;
}
function drawCrate(dt) {
  const b = crate(), d = dpr();
  if (crateEl.width !== b.w * d || crateEl.height !== b.h * d) { crateEl.width = b.w * d; crateEl.height = b.h * d; crateEl.style.width = b.w + 'px'; crateEl.style.height = b.h + 'px'; crateDirty = true; }
  crateEl.style.transform = `translate3d(${b.x}px,${b.y}px,0)`;
  if (popT > 0) { popT -= dt; crateDirty = true; }
  const occ = windowsNear(b.x, b.y, b.x1, b.y + b.h);
  if (!crateDirty && !occ.length && !crateEl.__occ) return;
  crateEl.__occ = occ.length > 0; crateDirty = false;
  crctx.setTransform(d, 0, 0, d, 0, 0); crctx.clearRect(0, 0, b.w, b.h);
  const c = b.c, gap = c >= 3 ? 1 : 0;
  for (let r = 0; r < CRATE.rows; r++) for (let k = 0; k < CRATE.cols; k++) {
    const col = crateCell(k, r); if (!col) continue;
    if (occ.length && underWindow(b.x + (k + 0.5) * c, b.y + (r + 0.5) * c, occ)) continue;   // behind your windows
    crctx.fillStyle = col; crctx.fillRect(k * c, r * c, c - gap, c - gap);
  }
}
function renderGlasses(animateLast) { crateDirty = true; if (animateLast) { popGlass = water.n - 1; popT = 0.35; } }
function glassRect(i) { const b = crate(), c = b.c; return { x: b.x + (1 + GL.pad + i * (GL.w + GL.gap)) * c, y: b.y + GL.top * c, w: GL.w * c, h: GL.h * c }; }
function updateShelf() {}
function overGlasses(x, y) { const b = crate(); return !underWindow(x, y) && x >= b.x - 2 && x <= b.x1 + 2 && y >= b.y - 2 && y <= b.y + b.h + 2; }
crateEl.addEventListener('click', () => drink());       // click any glass: the next one fills up

/* ---------- 10 glasses: Nori swims in a big glass in the middle of the screen ---------- */
const party = { on: false, t: 0, bubbles: [] };
const partyEl = $('#party'), pctx = partyEl.getContext('2d'), partyMsg = $('#partymsg');
const swimCan = document.createElement('canvas'), swimCtx = swimCan.getContext('2d');
function celebrate() {
  if (party.on) return;
  party.on = true; party.t = 0; party.bubbles = [];
  if (api && api.raise) api.raise(true);             // show it even in front of your windows
  partyEl.classList.add('on'); partyMsg.classList.add('on'); catEl.style.opacity = 0; shadowEl.style.opacity = 0;
  sfx.meow(); setTimeout(() => sfx.purr(), 600);
}
function endParty() {
  party.on = false; partyEl.classList.remove('on'); partyMsg.classList.remove('on'); catEl.style.opacity = '';
  if (api && api.raise) api.raise(false);
  water = { d: day(), n: 0 }; store.set('water', water); renderGlasses(); // empty the glasses and count again
  say('glasses empty, counting again!', 2.5);
}
function drawParty(dt) {                         // the big glass, drawn in the same pixel grid as Nori
  if (!party.on) return;
  party.t += dt;
  const t = party.t, d = dpr(), c = 5, gap = 1, COLS = 62, ROWS = 80;     // grid cells of 5 px
  const PW = COLS * c, PH = ROWS * c;
  if (partyEl.width !== PW * d || partyEl.height !== PH * d) { partyEl.width = PW * d; partyEl.height = PH * d; partyEl.style.width = PW + 'px'; partyEl.style.height = PH + 'px'; }
  pctx.setTransform(d, 0, 0, d, 0, 0); pctx.clearRect(0, 0, PW, PH);
  const L = 1, R = COLS - 2, TOP = 4, BOT = ROWS - 2;                    // glass walls (2 cells thick) and bottom
  const level = 20 + Math.round(Math.sin(t * 1.3));                     // water surface row
  const surf = (k, ph = 0) => level + Math.round(Math.sin(k / 3 + t * 4 + ph));
  const cell = (k, r, col) => { pctx.fillStyle = col; pctx.fillRect(k * c, r * c, c - gap, c - gap); };
  // glass and water behind Nori
  for (let r = TOP; r <= BOT; r++) for (let k = L; k <= R; k++) {
    const wall = k <= L + 1 || k >= R - 1 || r >= BOT - 1;
    if (wall) { cell(k, r, '#2a1f2b'); continue; }
    const sr = surf(k);
    cell(k, r, r > sr ? '#58b6ef' : r === sr ? '#8fd0f7' : 'rgba(235,248,255,.22)');
  }
  // Nori, on the same grid
  const cw = GW * c, ch = GH * c;
  if (swimCan.width !== cw || swimCan.height !== ch) { swimCan.width = cw; swimCan.height = ch; }
  const face = Math.cos(t * 0.9) >= 0 ? 1 : -1;
  const ck = Math.round(COLS / 2 + Math.sin(t * 0.9) * 8 - GW / 2), cr = level - 18 - OY + Math.round(Math.sin(t * 5));
  drawCat({ kind: 'swim', t: cat.t + t, phase: 0, eyes: 'open', look: { x: 0, y: 0 }, rot: 0, face });
  paint(swimCtx, c, gap, face < 0, 'rgba(255,250,246,.6)', null, null);
  pctx.save(); pctx.beginPath(); pctx.rect((L + 2) * c, 0, (R - L - 3) * c, (BOT - 1) * c); pctx.clip();
  pctx.drawImage(swimCan, ck * c, cr * c);
  pctx.restore();
  // water in front of her lower half, bubbles and the shine (grid cells too)
  for (let k = L + 2; k <= R - 2; k++) for (let r = surf(k, 1) + 3; r < BOT - 1; r++) cell(k, r, 'rgba(88,182,239,.55)');
  if (Math.random() < dt * 6) party.bubbles.push({ k: Math.round(rnd(L + 4, R - 4)), r: BOT - 3, v: rnd(5, 9) });
  party.bubbles = party.bubbles.filter((b) => (b.r -= b.v * dt) > level + 2);
  for (const b of party.bubbles) cell(b.k + Math.round(Math.sin(b.r / 2)), Math.round(b.r), 'rgba(255,255,255,.9)');
  for (let r = TOP + 4; r <= BOT - 8; r++) { cell(L + 3, r, 'rgba(255,255,255,.55)'); cell(L + 4, r, 'rgba(255,255,255,.55)'); }
  if (Math.random() < dt * 3) burst(W / 2 + rnd(-160, 160), H / 2 - 200 + rnd(-20, 20), pick(['heart', 'spark', 'drop']), 2);
  if (t > 5) endParty();                            // 5 seconds of swimming, then empty the glasses
}

/* ---------- speech bubble ---------- */
const bub = $('#bubble'); let bubT = 0;
function say(text, dur = 2.4) { bub.textContent = text; bub.classList.add('on'); bubT = dur; }

/* ---------- reminders ---------- */
const R = { open: null, shown: false, cx: 0, end: 0, tip: 0, at: 0, notified: false };
const TIPS = ['Stand up and reach for the ceiling, like a cat stretching.', 'Roll your shoulders back five slow times.', 'Look out a window at the farthest thing you can see.', 'Unclench your jaw. Let your shoulders drop.', 'Walk to the kitchen and refill your water.', 'Tilt your head ear to shoulder, slowly, each side.', 'Shake out your hands and circle your wrists.', 'Take three slow breaths, longer out than in.'];
const card = $('#card');
function trigger(kind) {
  if (R.open) return; R.open = kind; R.shown = false; R.at = Date.now(); R.notified = false; R.cx = clamp(W / 2 + rnd(-160, 160), 120, W - 120); sfx.chirp();
  if (cat.perch && !cat.held) { cat.q = []; cat.act = null; cat.lift = 0; }
  setTimeout(() => { if (R.open === kind && !R.shown) showCard(kind); }, 9000);
}
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const NOTE = { break: ['Stretch break?', 'Time to stand up and stretch for a few minutes.'] };
function showCard(kind) {
  R.shown = true; const n = esc(S.name); let h = '';
  if (kind === 'break') h = `<h3>Stretch break?</h3><p>You've been at it for ${S.brk} minutes. ${n} will keep your seat warm.</p><div class="row"><button class="btn pri" data-a="start">Start ${BREAK_MIN}-min break</button><button class="btn" data-a="snooze">In 10 min</button><button class="btn ghost" data-a="skip">Skip</button></div>`;
  else if (kind === 'breaking') h = `<h3>Break time</h3><div class="big" id="cd">${mmss(R.end - Date.now())}</div><p class="tip" id="tip">${TIPS[R.tip % TIPS.length]}</p><div class="row"><button class="btn" data-a="early">I'm back early</button></div>`;
  else if (kind === 'done') h = `<h3>Welcome back!</h3><p>Break done. ${n} is proud of you.</p><div class="row"><button class="btn pri" data-a="close">Back to it</button></div>`;
  card.innerHTML = h; card.classList.add('on');
}
function closeCard() { card.classList.remove('on'); R.open = null; R.shown = false; if (cat.act && cat.act.t === 'remind') next(); }
card.addEventListener('click', (e) => {
  const b = e.target.closest('[data-a]'); if (!b) return; const n = Date.now(), a = b.dataset.a;
  if (a === 'start') { R.open = 'breaking'; R.end = n + BREAK_MIN * 60000; R.tip = Math.floor(Math.random() * TIPS.length); showCard('breaking'); say('stretch with me', 2.5); }
  else if (a === 'snooze') { T.brk = n - (S.brk - 10) * 60000; closeCard(); say('ok, 10 more minutes'); }
  else if (a === 'skip') { T.brk = n; closeCard(); }
  else if (a === 'early' || a === 'close') { T.brk = n; closeCard(); hearts(4); sfx.purr(); }

});
function drink() {
  if (water.d !== day()) water = { d: day(), n: 0 };
  if (party.on) return;
  if (water.n >= GOAL) { celebrate(); return; }
  water.n++; store.set('water', water); renderGlasses(true);
  const g = glassRect(water.n - 1); if (g) burst(g.x + g.w / 2, g.y, 'drop', 6);
  hearts(2);
  if (water.n >= GOAL) { say('10 glasses!!', 1.5); setTimeout(celebrate, 1300); } else say('good human', 2);
}

/* ---------- input ---------- */
const mouse = { x: -999, y: -999, speed: 0, seen: false, burst: false, fastAt: 0, rollAt: -1e9 };
let idleSec = 0, away = false, drag = null, stroke = 0;
function cursorAt(x, y) {
  const dx = x - mouse.x, dy = y - mouse.y; mouse.x = x; mouse.y = y;
  if (mouse.seen) mouse.speed = mouse.speed * 0.8 + Math.hypot(dx, dy) * 60 * 0.2; mouse.seen = true;
  const now = performance.now();
  if (mouse.speed > 150) { if (!mouse.burst || now - mouse.rollAt > 1000) { mouse.burst = true; mouse.rollAt = now; maybeChase(); } mouse.fastAt = now; }
  else if (mouse.burst && now - mouse.fastAt > 1200) mouse.burst = false;
  if (drag) {
    if (!drag.m && Math.hypot(x - drag.x, y - drag.y) > 6) { drag.m = true; cat.held = true; cat.perch = null; cat.act = null; cat.q = []; cat.lift = 0; cat.clipP = null; say(pick(['mew?!', 'put me down!', 'wheee']), 1.4); }
    return;
  }
  if (!chasing() && hit(x, y)) { stroke += Math.hypot(dx, dy); if (stroke > 320) { stroke = 0; pet(); } } else stroke = Math.max(0, stroke - 2);
}
function catBox() { const s = sc(); return { L: cat.x - (GW * s) / 2, T: cat.y - GH * s - cat.lift * 7 * s }; }
function occBox() { const s = sc(), b = catBox(); return { L: b.L, T: b.T, s, occ: windowsNear(b.L, b.T, b.L + GW * s, b.T + GH * s) }; }
function gridClip() {
  const p = cat.clipP || (cat.perch && (cat.perch.type === 'pwin' || cat.perch.type === 'picon') ? cat.perch : null);
  const c = clipRect(p); if (!c) return null; const s = sc(), { L, T: Tp } = catBox();
  return { r: Math.ceil((c.y - Tp) / s), c0: Math.floor((c.x0 - L) / s), c1: Math.ceil((c.x1 - L) / s) };
}
function hit(x, y) {
  const s = sc(), { L, T: Tp } = catBox(), gx = Math.floor((x - L) / s), gy = Math.floor((y - Tp) / s), clip = gridClip(), box = occBox();
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
    const X = gx + ox, Y = gy + oy; if (X < 0 || Y < 0 || X >= GW || Y >= GH || !shown(X, Y, clip, box)) continue;
    const gxSrc = cat.face < 0 ? GW - 1 - X : X; if (grid[Y * GW + gxSrc] >= 0) return true;
  }
  return false;
}
function pet() {
  const a = cat.act; sfx.purr();
  if (a && a.t === 'pose' && a.k === 'sleep') { say(pick(['mrr..?', 'five more minutes...'])); go([{ t: 'pose', k: 'stretch', d: 1.4 }, { t: 'pose', k: 'sit', d: 2.5, eyes: 'happy' }]); return; }
  hearts(3); if (Math.random() < 0.3) sfx.meow(); say(pick(['prrrr', 'mrrp!', 'purr purr', 'more pets pls', '♥']), 1.6);
  if (cat.perch && (cat.perch.type === 'pwin' || cat.perch.type === 'picon')) { go([{ t: 'jump', to: FLOOR, lx: clamp(cat.x + 70, 30, W - 30) }, { t: 'pose', k: 'sit', d: 2.5, eyes: 'happy' }]); return; }
  if (a && a.t !== 'hunt' && a.t !== 'remind') go([{ t: 'pose', k: a.k === 'loaf' ? 'loaf' : 'sit', d: 2.5, eyes: 'happy' }]);
}
addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('.card')) return;
  if (hit(e.clientX, e.clientY)) { e.preventDefault(); drag = { x: e.clientX, y: e.clientY, m: false }; }
});
addEventListener('pointerup', () => {
  if (!drag) return;
  if (!drag.m) pet(); else { cat.held = false; dropped = true; cat.vx = clamp(cat.vx * 0.4, -600, 600); cat.vy = clamp(cat.vy * 0.4, -700, 500); }
  drag = null;
});
addEventListener('pointermove', (e) => { if (!api) cursorAt(e.clientX, e.clientY); });
// right-click Nori for her menu
addEventListener('contextmenu', (e) => { if (hit(e.clientX, e.clientY)) { e.preventDefault(); if (api && api.menu) api.menu(); } });

/* ---------- link to the app (main process) ---------- */
function applySettings(s) {
  const old = S.scale; S = { ...S, ...s };
  if (S.scale !== old) { sizeCat(); crateDirty = true; }
  if (!S.icons) { icons = []; iconMap.clear(); }
}
function applyWorld(d) {
  if (d.w) {
    const seen = new Set(), arr = [];
    for (const r of d.w) {
      const id = 'w' + r.id; seen.add(id);
      const x = r.x - ORG.x, y = r.y - ORG.y; let o = winMap.get(id);
      if (!o) { o = { id, app: r.app, x, y, w: r.w, h: r.h, moved: 0, born: performance.now() }; winMap.set(id, o); }
      o.tx = x; o.ty = y; o.tw = r.w; o.th = r.h; arr.push(o);
    }
    for (const id of [...winMap.keys()]) if (!seen.has(id)) winMap.delete(id);
    wins = arr;
  }
  if (Array.isArray(d.i)) {
    iconMap.clear();
    icons = d.i.map((r, k) => ({ id: 'i' + k + ':' + r.n, n: r.n, x: r.x - ORG.x, y: r.y - ORG.y, w: r.w, h: Math.min(r.h, 96) }));
    icons.forEach((o) => iconMap.set(o.id, o));
  }
}
function smoothWorld(dt) {
  const k = Math.min(1, dt * 14);
  for (const o of wins) {
    if (o.tx == null) continue;
    const far = Math.abs(o.tx - o.x) > 500 || Math.abs(o.ty - o.y) > 500;
    const ox = o.x, oy = o.y;
    if (far) { o.x = o.tx; o.y = o.ty; o.w = o.tw; o.h = o.th; }
    else { o.x += (o.tx - o.x) * k; o.y += (o.ty - o.y) * k; o.w += (o.tw - o.w) * k; o.h += (o.th - o.h) * k; }
    o.moved = Math.hypot(o.x - ox, o.y - oy) / Math.max(dt, 0.001);
  }
}
if (api) {
  api.on('settings', applySettings);
  api.on('display', (d) => { ORG = { x: d.work.x, y: d.work.y }; SCREEN = { w: d.work.width, h: d.work.height }; resize(); });
  api.on('world', applyWorld);
  api.on('cursor', (p) => cursorAt(p.x, p.y));
  api.on('click', (p) => onClick(p.x, p.y));
  api.on('idle', (sec) => {
    const was = idleSec; idleSec = sec;
    if (was >= 300 && sec < 5) welcomeBack();
  });
  api.on('away', (isAway) => { if (isAway) { away = true; idleSec = 999; } else { away = false; welcomeBack(); } });
  api.on('cmd', (c) => {
    if (c === 'teaser') setTeaser(!teaser.on);
    else if (c === 'call') { callArmed = Date.now() + 15000; teaser.on && setTeaser(false); say('click where I should go!', 3); }
    else if (c === 'drink') drink();
  });
}
function welcomeBack() {
  const n = Date.now(); T.brk = n; idleSec = 0;
  if (!R.open) setTimeout(() => say('welcome back!'), 300);
  if (cat.act && cat.act.k === 'sleep') go([{ t: 'pose', k: 'stretch', d: 1.4 }, { t: 'pose', k: 'sit', d: 2, eyes: 'happy' }]);
}
let interactive = false;
function setInteractive(b) { if (b === interactive) return; interactive = b; if (api) api.interactive(b); }

/* ---------- once a second ---------- */
function statusText() {
  const a = cat.act, p = cat.perch;
  const where = p && p.type !== 'floor' ? (tgt(p) && (tgt(p).app || tgt(p).n)) : '';
  if (cat.held) return 'being carried';
  if (!p) return 'mid-air';
  if (!a) return 'keeping you company';
  if (cat.perch && S.behind && underWindow(cat.x, cat.y - 30)) return 'behind your windows';
  if (cat.perch && cat.perch.type === 'crate' && a.t === 'pose') return a.k === 'sleep' ? 'napping on the water glasses' : 'sitting on the water glasses';
  if (a.t === 'leap' || (a.t === 'jump' && cat.leaps)) return 'jumping around';
  if (a.t === 'reach') return a.why === 'cursor' ? 'jumping to your cursor' : a.why === 'call' ? 'coming over' : 'running to your click';
  if (a.t === 'hunt') return a.mouse ? 'following your cursor' : 'hunting the feather';
  if (a.t === 'remind') return R.open === 'breaking' ? 'stretching with you' : 'waiting for you';
  if (a.t === 'walk') return 'wandering';
  if (a.t === 'jump') return 'jumping';
  if (a.k === 'sleep') return where ? `napping on ${where}` : 'napping';
  if (a.k === 'peek') return where ? `peeking over ${where}` : 'hiding';
  if (a.k === 'groom') return 'grooming';
  if (a.k === 'loaf') return 'loafing';
  return where ? `sitting on ${where}` : 'keeping you company';
}
function tick() {
  const n = Date.now();
  if (water.d !== day()) { water = { d: day(), n: 0 }; renderGlasses(); }
  const left = S.brk * 60000 - (n - T.brk);
  const brk = R.open === 'breaking' ? 'On a break' : left <= 0 ? 'Break time' : `Break in ${Math.ceil(left / 60000)} min`;
  if (api && n % 2000 < 1000) { const b = crate(); api.status({ text: statusText(), brk, water: `Water ${water.n} of ${GOAL}`, dbg: `H=${H} innerH=${innerHeight} dpr=${dpr()} crate=${b.x}-${b.x1}@${b.y} cat=${Math.round(cat.x)},${Math.round(cat.y)} perch=${cat.perch ? cat.perch.type : 'air'} floorAt=${floorAt(cat.x)} act=${cat.act ? cat.act.t + ':' + (cat.act.k || '') : '-'}` }); }
  if (R.open === 'breaking') {
    const cd = $('#cd'); if (cd) cd.textContent = mmss(R.end - n);
    const slot = Math.floor((R.end - n) / 30000); if (slot !== R.lastT) { R.lastT = slot; R.tip++; const tp = $('#tip'); if (tp) tp.textContent = TIPS[R.tip % TIPS.length]; }
    if (n >= R.end) { R.open = 'done'; T.brk = n; sfx.chirp(); showCard('done'); hearts(5); if (api) api.notify(`${S.name}: break done`, 'Welcome back!'); }
    return;
  }
  if (R.open === 'break' && n - R.at > 600000) { T.brk = n; closeCard(); return; }
  if (R.open) { if (!R.notified && n - R.at > 45000 && NOTE[R.open] && api) { R.notified = true; api.notify(`${S.name}: ${NOTE[R.open][0]}`, NOTE[R.open][1]); } return; }
  if (idleSec >= 300 || away) return; // you're away: that's a break already
  if (n - T.brk > S.brk * 60000) trigger('break');
  const h = new Date().getHours(); if (h >= 23 && cat.perch && Math.random() < 1 / 900) say("it's late... bed soon?", 3);
}

/* ---------- render ---------- */
function view(dt) {
  if (cat.perch) {
    const x = pX(cat.perch, cat.lx);
    // on the floor, look a little ahead so she hops onto the glasses before she reaches them, and stays up until she's past them
    const y = cat.perch.type === 'floor' ? Math.min(pY(cat.perch, x), pY(cat.perch, x + cat.face * 30), pY(cat.perch, x - cat.face * 30)) : pY(cat.perch, x);
    if (x != null) {
      cat.x = x;
      if (cat.perch.type === 'floor' && y > cat.y && y - cat.y < 80) cat.y += Math.min(y - cat.y, 420 * dt);   // hop down off the glasses
      else if (cat.perch.type === 'floor' && y < cat.y && cat.y - y < 80) cat.y = y;                            // hop up onto them at once // hop up onto / down off the glasses
      else cat.y = y;
    }
  }
  const s = sc(), hx = cat.x + cat.face * 7 * s, hy = cat.y - 16 * s, tg = teaser.on ? feather.tip : mouse;
  cat.look = { x: clamp((tg.x - hx) / 160, -1, 1) * cat.face, y: clamp((tg.y - hy) / 160, -1, 1) };
  cat.blink -= dt; let eyes = cat.eyes;

  drawCat({ kind: cat.kind, t: cat.t, phase: cat.phase, eyes, look: cat.look, rot: cat.rot, face: cat.face });
  const clip = gridClip();
  paint(cctx, s, 1, cat.face < 0, 'rgba(255,250,246,.55)', clip, occBox());
  const { L, T: Tp } = catBox();
  catEl.style.transform = `translate3d(${Math.round(L)}px,${Math.round(Tp)}px,0)`;
  // shadow on whatever surface is below
  let gy = floorY();
  if (cat.perch) gy = pY(cat.perch, cat.x);
  else {
    gy = floorAt(cat.x); for (const w of wins) if (cat.y <= w.y + 2 && w.y < gy && cat.x > w.x && cat.x < w.x + w.w) gy = w.y; }
  const ht = Math.max(0, gy - cat.y), sw = (cat.kind === 'sit' || cat.kind === 'peek' || cat.kind === 'groom' ? 16 : 24) * s * Math.max(0.3, 1 - ht / 300);
  shadowEl.style.width = sw + 'px';
  shadowEl.style.transform = `translate3d(${Math.round(cat.x - sw / 2 - cat.face * 2 * s)}px,${Math.round(gy - 4)}px,0)`;
  shadowEl.style.opacity = clip || cat.held || underWindow(cat.x, gy - 2) ? 0 : 1;
  // bubble
  if (bubT > 0) { bubT -= dt; if (bubT <= 0) bub.classList.remove('on'); }
  const bw = bub.offsetWidth, bx = clamp(hx - bw / 2, 8, W - bw - 8);
  bub.style.left = bx + 'px';
  bub.style.top = Math.max(6, Tp - bub.offsetHeight - 2 + (cat.kind === 'sleep' || cat.kind === 'loaf' ? 10 * s : 4 * s)) + 'px';
  bub.style.setProperty('--tx', clamp(hx - bx, 12, bw - 12) + 'px');
  bub.style.visibility = underWindow(bx + bw / 2, parseFloat(bub.style.top) + bub.offsetHeight / 2) ? 'hidden' : '';
  // reminder card follows Nori
  let overCard = false;
  if (card.classList.contains('on')) {
    const cw = card.offsetWidth, ch = card.offsetHeight; let cy = Tp - ch - 12; if (cy < 8) cy = Math.min(H - ch - 8, cat.y + 10);
    const cx = clamp(cat.x - cw / 2, 8, W - cw - 8); card.style.left = cx + 'px'; card.style.top = Math.max(8, cy) + 'px';
    if (bub.classList.contains('on')) bub.style.top = Math.max(6, cy - bub.offsetHeight - 6) + 'px';
    const cardHidden = underWindow(cx + cw / 2, Math.max(8, cy) + ch / 2);
    card.style.visibility = cardHidden ? 'hidden' : '';
    if (cardHidden && R.open && !R.notified && NOTE[R.open] && api) { R.notified = true; api.notify(`${S.name}: ${NOTE[R.open][0]}`, NOTE[R.open][1]); }
    overCard = !cardHidden && mouse.x >= cx - 6 && mouse.x <= cx + cw + 6 && mouse.y >= cy - 6 && mouse.y <= cy + ch + 6;
  }
  setInteractive(cat.held || !!drag || overCard || overGlasses(mouse.x, mouse.y) || (!chasing() && hit(mouse.x, mouse.y)));
}
let last = performance.now();
function frame(t) { const dt = Math.min(0.05, (t - last) / 1000); last = t; smoothWorld(dt); step(dt); featherStep(dt); view(dt); drawCrate(dt); drawParty(dt); drawFx(dt); requestAnimationFrame(frame); }
// size of the screen Nori lives on; if macOS briefly squeezes her window, she keeps using the real screen size
let SCREEN = null;
function resize() { W = SCREEN ? SCREEN.w : innerWidth; H = SCREEN ? SCREEN.h : innerHeight; document.documentElement.style.setProperty('--h', H + 'px'); crateDirty = true; const d = dpr(); fx.width = W * d; fx.height = H * d; fxDirty = true; }

/* ---------- boot ---------- */
addEventListener('resize', resize);
resize(); sizeCat(); renderGlasses();
cat.x = clamp(W * 0.5, 60, W - 60); cat.y = -GH * sc();
setInterval(tick, 1000);
requestAnimationFrame(frame);
if (api) api.ready();
window.__nori = { drawCat, paint, S: () => S, setLook: (l) => { S.look = l; }, floorAt, next: () => next(), underWindow, surfaceUnder, maybeChase, onClick, chase, mouse, cat, applyWorld, applySettings, cursorAt, trigger, setTeaser, wins: () => wins, icons: () => icons, route, go };
}

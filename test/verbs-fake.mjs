// test/verbs-fake.mjs — a small STATEFUL fake desktop (an application with a text field, a button, a check box, a secure field and a status text, plus a second
// window), shared by the verb tests. It implements the backend interface of src/backend.ts in memory: no screen, no process, nothing outside this file is touched.
// Geometry is in "screen units"; with scale 2 the screen is 2560x1600 and the screenshot 1280x800 (a Retina Mac), so every conversion is exercised.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** A fresh temp root for one test run; every stop file, audit log and scan memo lives under it. Returns { root, mk(name), inside(p) }. */
export function tempRoot(label) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${label}-`)));
  return { root, mk: (n) => { const d = path.join(root, n); fs.mkdirSync(d, { recursive: true }); return d; }, inside: (p) => { const r = path.resolve(p); return r === root || r.startsWith(root + path.sep); } };
}

/** `stack: true` gives the fake a window STACK (backend.windowStack, front first, screen units): Notes (800x500 at 200,100 px) under Finder (300x200 at 40,40 px).
 *  `ids: false` = the state() read reports no front-window id (a backend with ids only in its stack, or none), `st.frontUnreadable = 'message'` makes every front-window read fail.
 *  `layers: true` gives every window of the stack a layer (0 unless it has one), as the macOS read does: the size rules of the real-window pick (chooseRealWindow) only apply to a stack with layers; `st.over` windows may carry their own title / layer.
 *  `name` picks the id KIND the layer attaches (src/preflight.ts idKindFor): 'macos ...' = cg (window stack) / ax (state), 'x11 ...' = x11, 'windows ...' = hwnd. `st.notesId` is the id of the Notes window in both reads
 *  (change it to bring "another window of the same application" forward).
 *  Tests move the Notes window through `win`, add a covering window with `st.over.push({ id, app, ... })` (screen units, FRONT of the stack), make the read fail with `st.stackFail = 'message'`. */
export function makeFake({ name = 'macos fake', scale = 2, apps = ['Notes', 'Finder'], stack = false, ids = true, layers = false } = {}) {
  const s = scale; const screen = { w: 1280 * s, h: 800 * s };
  const win = { x: 200 * s, y: 100 * s, w: 800 * s, h: 500 * s };
  const st = { notesId: 'w-notes', over: [], gone: [], stackFail: '', stackCtx: null, frontUnreadable: '', raiseOnClick: '', stackCalls: 0, cursor: { x: 600 * s, y: 600 * s }, front: 'Notes', focus: null, name: '', status: 'idle', saved: 0, checked: false, selAll: false, typed: [], keys: [], clicks: [], launched: [], scrolls: [], hovers: 0, calls: 0, dialogs: [] };
  const box = (dx, dy, w, h) => ({ x: win.x + dx * s, y: win.y + dy * s, w: w * s, h: h * s });
  const R = { name: box(40, 60, 300, 30), save: box(40, 120, 120, 32), check: box(200, 120, 160, 24), pw: box(40, 180, 300, 30), status: box(40, 240, 300, 24) };
  const inside = (p, r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  const els = () => [
    { p: [0], r: 'AXTextField', sr: '', t: 'Name', d: '', v: st.name, ...R.name, e: true, f: st.focus === 'name', n: 0 },
    { p: [1], r: 'AXButton', sr: '', t: 'Save', d: '', v: '', ...R.save, e: true, f: false, n: 0 },
    { p: [2], r: 'AXCheckBox', sr: '', t: 'Remember me', d: '', v: st.checked ? '1' : '0', ...R.check, e: true, f: false, n: 0 },
    { p: [3], r: 'AXSecureTextField', sr: '', t: 'Password', d: '', v: 'hunter2-secret', ...R.pw, e: true, f: st.focus === 'pw', n: 0 },
    { p: [4], r: 'AXStaticText', sr: '', t: '', d: 'Status', v: st.status, ...R.status, e: true, f: false, n: 0 },
    { p: [5], r: 'AXButton', sr: '', t: 'Cancel', d: '', v: '', x: win.x + 400 * s, y: win.y + 120 * s, w: 0, h: 0, e: false, f: false, n: 0 },
  ];
  const title = () => `Notes — ${st.status}`;
  const backend = {
    name,
    async size() { return { w: screen.w, h: screen.h }; },
    async capture(w, h, region) { return Buffer.from(`\x89PNG-fake ${w}x${h}${region ? ` region ${region.join(',')}` : ''}`); },
    async move(p) { st.cursor = { x: p.x, y: p.y }; st.hovers++; },
    async click(p, button, count) {
      st.cursor = { x: p.x, y: p.y }; st.clicks.push({ ...p, button, count }); if (st.raiseOnClick) st.front = st.raiseOnClick;   // a click that raises another window
      if (inside(p, R.name)) st.focus = 'name'; else if (inside(p, R.pw)) st.focus = 'pw'; else st.focus = null;
      if (inside(p, R.save) && button === 'left') { st.saved++; st.status = `saved ${st.name || '(empty)'}`; }
      if (inside(p, R.check)) st.checked = !st.checked;
    },
    async drag() {}, async scroll(p, dir, n) { st.cursor = { x: p.x, y: p.y }; st.scrolls.push({ ...p, dir, n }); },
    async type(text, o) { st.typed.push({ text, via: o?.via }); if (st.focus === 'name') { st.name = st.selAll ? text : st.name + text; st.selAll = false; } },
    async key(combo) { st.keys.push(combo); if (/^(cmd|ctrl)\+a$/i.test(combo)) st.selAll = true; if (/^Return$/i.test(combo) && st.focus === 'name') st.status = 'entered'; },
    async cursor() { return { ...st.cursor }; },
    async launch(app) { if (!apps.includes(app)) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(', ')})`); st.launched.push(app); st.front = app; },
    async windows() { return `Notes\t${title()}\nFinder\tDocs`; },
    async focus(target, o) { const w = o?.title || target; if (!/notes|finder|docs|saved|idle/i.test(w) && !/^(Notes|Finder)$/.test(target)) throw new Error(`no window matches "${w}"`); st.front = /finder|docs/i.test(`${target} ${w}`) ? 'Finder' : 'Notes'; },
    async frontApp() { if (st.frontUnreadable) throw new Error(st.frontUnreadable); return st.front; },
    async state() {
      if (st.frontUnreadable) throw new Error(st.frontUnreadable);
      const windows = [{ app: 'Notes', title: title(), sr: 'AXStandardWindow', x: win.x, y: win.y, w: win.w, h: win.h }, { app: 'Finder', title: 'Docs', sr: 'AXStandardWindow', x: 40 * s, y: 40 * s, w: 300 * s, h: 200 * s }];
      const fw = windows.find(w => w.app === st.front);
      return { app: st.front, window: fw?.title ?? '', ...(ids && !st.frontUnreadable ? { frontId: st.front === 'Notes' ? st.notesId : 'w-finder' } : {}), windows, apps: ['Notes', 'Finder'], focus: null };
    },
    async frontFrame() { const f = st.front === 'Notes' ? win : { x: 40 * s, y: 40 * s, w: 300 * s, h: 200 * s }; return [f.x, f.y, f.x + f.w, f.y + f.h]; },
    async systemDialogs() { return st.dialogs.slice(); },
    ...(stack ? { async windowStack() {
      st.stackCalls++; if (st.stackFail) throw new Error(st.stackFail);
      const all = [...st.over, { id: st.notesId, app: 'Notes', pid: 101, title: title(), x: win.x, y: win.y, w: win.w, h: win.h }, { id: 'w-finder', app: 'Finder', pid: 102, title: 'Docs', x: 40 * s, y: 40 * s, w: 300 * s, h: 200 * s }];
      const out = all.filter(w => !st.gone.includes(w.id)).map(w => ({ ...w, ...(layers && w.layer === undefined ? { layer: 0 } : {}) })); if (st.stackCtx) out.ctx = st.stackCtx;   // a macOS-like read also reports the displays and the front application
      return out;
    } } : {}),
    async axScan(o) { st.calls++; return { app: 'Notes', window: title(), els: els().slice(0, o.max ?? 250) }; },
    async axAct(o) { const e = els().find(x => JSON.stringify(x.p) === JSON.stringify(o.path)); if (!e) throw new Error('gone'); return { ...e, ok: true }; },
  };
  return { backend, st, R, win, scale: s };
}

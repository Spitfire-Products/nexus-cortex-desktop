// test/front-guard.mjs — rc2 FRONT-WINDOW GUARD: type / unmodified keys / fill / set_value (and the same steps inside `run`) must have a target they can verify BEFORE input is sent, in a
// brand-new process (no earlier screenshot) exactly as in a warm one. Part A: a fake backend with a readable front window. Part B: the same on the real X11 fixture (Chromium on a private
// Xvfb), cold process, mismatching target: it must refuse and NOTHING may reach the application.   Run: node test/front-guard.mjs   (after npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDesktop } from '../dist/desktop.js';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'fg-'));
const T = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');

function fake(front = { app: 'Terminal', window: 'prompt' }) {
  const st = { front: { ...front }, typed: [], keys: [], clicks: [], focused: [] }; let cur = { x: 500, y: 500 };
  const b = { name: 'fake', size: async () => ({ w: 1280, h: 800 }), capture: async (w, h) => Buffer.from(`p${w}x${h}`),
    move: async p => { cur = p; }, click: async p => { cur = p; st.clicks.push(p); }, drag: async () => {}, scroll: async () => {}, type: async t => { st.typed.push(t); }, key: async k => { st.keys.push(k); },
    cursor: async () => cur, launch: async () => {}, windows: async () => 'w', focus: async w => { st.focused.push(w); st.front = { app: w, window: 'win' }; },
    state: async () => ({ app: st.front.app, window: st.front.window, windows: [], apps: [st.front.app], focus: null }),
    axScan: async () => ({ app: 'Terminal', window: 'prompt', els: [{ p: [0], r: 'AXTextField', t: 'f', d: '', v: '', x: 0, y: 0, w: 10, h: 10, e: true }] }),
    axAct: async o => ({ p: o.path, r: 'AXTextField', t: 'f', d: '', v: o.value ?? '', x: 0, y: 0, w: 10, h: 10, e: true, ok: true, note: 'AXPress' }) };
  const d = createDesktop({ mode: 'real', home: tmp(), backend: b, maxWidth: 1280 });
  return { d, st };
}
const H = (d, a) => d.handle({ screenshot: false, ...a });

// ── Part A: fake backend ──
{ const { d, st } = fake(); let r = await H(d, { action: 'type', text: 'rm -rf x' });
  ok(r.isError && /type refused/.test(T(r)) && /Terminal — prompt/.test(T(r)) && st.typed.length === 0, 'COLD: type with no screenshot and no target is refused, names the front window, nothing typed');
  r = await H(d, { action: 'type', text: 'x', allow_front_change: true }); ok(!r.isError && st.typed.length === 1, 'COLD: allow_front_change is the explicit override');
  r = await H(d, { action: 'type', text: 'y', expect_front: 'terminal' }); ok(!r.isError && st.typed.length === 2, 'COLD: expect_front that matches types');
  r = await H(d, { action: 'type', text: 'z', expect_front: 'TextEdit' }); ok(r.isError && /does not match expect_front/.test(T(r)) && /Terminal — prompt/.test(T(r)) && st.typed.length === 2, 'COLD: expect_front that does not match refuses, naming the front window');
  r = await H(d, { action: 'type', text: 'z', app: 'TextEdit' }); ok(r.isError && /"TextEdit" is not the front window/.test(T(r)) && st.typed.length === 2, 'COLD: app= that is not in front refuses');
  r = await H(d, { action: 'type', text: 'z', window: 'prompt' }); ok(!r.isError && st.typed.length === 3, 'COLD: window= that is in front types');
  r = await H(d, { action: 'type', text: 'q', app: 'Notes', focus_first: true }); ok(!r.isError && st.focused.at(-1) === 'Notes' && st.typed.length === 4, 'COLD: app= + focus_first focuses it, verifies, then types');
  ok(JSON.parse(fs.readFileSync(d.logFile, 'utf8').trim().split('\n').find(l => /front_guard/.test(l))).err_class === 'front_guard', 'refusals are audited as err_class front_guard'); }
{ const { d, st } = fake();
  let r = await H(d, { action: 'key', text: 'Return' }); ok(r.isError && /key refused/.test(T(r)) && st.keys.length === 0, 'COLD: an unmodified key (Return) is refused');
  r = await H(d, { action: 'key', text: 'cmd+s' }); ok(!r.isError && st.keys.length === 1, 'COLD: a cmd combo is exempt (it reaches apps on purpose)');
  r = await H(d, { action: 'key', text: 'cmd+Tab' }); ok(!r.isError, 'COLD: the app switcher is exempt');
  r = await H(d, { action: 'key', text: 'ctrl+a Delete' }); ok(r.isError, 'COLD: a sequence with one unmodified key is guarded');
  r = await H(d, { action: 'fill_field', coordinate: [10, 10], text: 'v' }); ok(r.isError && /fill refused/.test(T(r)) && st.typed.length === 0 && st.clicks.length === 0, 'COLD: fill is refused BEFORE the click');
  await d.handle({ action: 'scan', screenshot: false }); r = await H(d, { action: 'set_value', ref: 'e1', text: 'v' }); ok(!r.isError, 'set_value: the scanned app is the front app: allowed');
  st.front = { app: 'Mail', window: 'inbox' }; r = await H(d, { action: 'set_value', ref: 'e1', text: 'v' }); ok(r.isError && /scan of Terminal/.test(T(r)) && /Mail — inbox/.test(T(r)), 'set_value: the scanned app is not in front: refused, front named'); }
{ const { d, st } = fake(); await d.handle({ action: 'screenshot' });   // warm: the screenshot records the front window
  let r = await H(d, { action: 'type', text: 'a' }); ok(!r.isError, 'WARM: type after a screenshot is allowed');
  st.front = { app: 'Browser', window: 'bank' }; r = await H(d, { action: 'type', text: 'b' }); ok(r.isError && /changed since your last screenshot/.test(T(r)) && /Browser — bank/.test(T(r)) && st.typed.length === 1, 'WARM: a changed front window refuses (same text as cold: names the front window)');
  r = await H(d, { action: 'key', text: 'Return' }); ok(r.isError, 'WARM: key Return refused too'); }
{ const { d, st } = fake(); await d.handle({ action: 'focus_window', window: 'Terminal', screenshot: false });
  const r = await H(d, { action: 'type', text: 'a' }); ok(!r.isError && st.typed.length === 1, 'focus_window with screenshot:false records the front window: the next type is allowed'); }
{ const { d, st } = fake(); const old = process.env.NEXUS_BROWSER_DESKTOP_TYPE_GUARD; process.env.NEXUS_BROWSER_DESKTOP_TYPE_GUARD = '0';
  const { d: d2, st: st2 } = fake(); delete process.env.NEXUS_BROWSER_DESKTOP_TYPE_GUARD; if (old !== undefined) process.env.NEXUS_BROWSER_DESKTOP_TYPE_GUARD = old;
  const r = await H(d2, { action: 'type', text: 'a' }); ok(!r.isError && st2.typed.length === 1, 'NEXUS_BROWSER_DESKTOP_TYPE_GUARD=0 turns the guard off'); void d; void st; }
// inside run
{ const { d, st } = fake(); let r = await d.handle({ action: 'run', script: 'type -- hello\nreturn none' });
  ok(r.isError && /script STOPPED at line 1/.test(T(r)) && /type refused/.test(T(r)) && /Terminal — prompt/.test(T(r)) && st.typed.length === 0, 'RUN COLD: a script that starts with `type` is refused at that line, front named, nothing typed');
  r = await d.handle({ action: 'run', script: 'click 5,5\ntype -- hello\nreturn none' }); ok(!r.isError && st.typed.length === 1, 'RUN: after the script\'s own click the type step is trusted');
  r = await d.handle({ action: 'run', script: 'key cmd+n\ntype -- more\nreturn none' }); ok(!r.isError && st.typed.length === 2, 'RUN: after a cmd combo the type step is trusted');
  r = await d.handle({ action: 'run', expect_front: 'TextEdit', script: 'click 5,5\ntype -- no\nreturn none' }); ok(r.isError && /does not match expect_front/.test(T(r)) && st.typed.length === 2, 'RUN: expect_front is checked at EVERY typing step, even after a click');
  r = await d.handle({ action: 'run', expect_front: 'terminal', script: 'click 5,5\ntype -- yes\nreturn none' }); ok(!r.isError && st.typed.length === 3, 'RUN: expect_front that matches lets the script type');
  r = await d.handle({ action: 'run', script: 'key Return\nreturn none' }); ok(r.isError && /key refused/.test(T(r)), 'RUN COLD: a leading unmodified key is refused');
  await d.handle({ action: 'screenshot' }); r = await d.handle({ action: 'run', script: 'type -- warm\nreturn none' }); ok(!r.isError && st.typed.length === 4, 'RUN WARM: after a screenshot the same script types'); }

// ── Part B: the real X11 fixture, cold process ──
const onPath = b => (process.env.PATH ?? '').split(':').some(d => { try { fs.accessSync(path.join(d, b), fs.constants.X_OK); return true; } catch { return false; } });
if (['Xvfb', 'xdotool', 'import'].every(onPath)) {
  const { startFixture, GEOM, findChromium } = await import('./speed/fixture.mjs');
  if (!findChromium()) console.log('SKIP front guard on the X11 fixture (no Chromium)');
  else {
    const fx = await startFixture({ display: ':128' });
    try {
      await fx.reset();
      const mk = () => createDesktop({ ...fx.desktopOptions, home: tmp() });   // a brand-new process worth of state: no screenshot has been taken
      let d = mk(); let r = await d.handle({ action: 'type', text: 'LEAKED', window: 'No Such Application', screenshot: false });
      await new Promise(x => setTimeout(x, 400)); const none = () => fx.of('typed').length === 0 && fx.of('contact').length === 0;
      ok(r.isError && /is not the front window/.test(T(r)) && /Fixture App/.test(T(r)) && none(), `X11 COLD: type with a mismatching window= is refused and names the front window (${T(r).slice(0, 150)})`);
      r = await d.handle({ action: 'type', text: 'LEAKED', screenshot: false }); ok(r.isError && /no front-window reference/.test(T(r)) && /Fixture App/.test(T(r)), 'X11 COLD: type with no target and no screenshot is refused, front named');
      r = await d.handle({ action: 'key', text: 'Return', screenshot: false }); ok(r.isError, 'X11 COLD: an unmodified key is refused');
      r = await d.handle({ action: 'run', script: 'type -- LEAKED\nreturn none' }); ok(r.isError && /script STOPPED at line 1/.test(T(r)), 'X11 COLD: run that starts with type is refused');
      r = await d.handle({ action: 'type', text: 'LEAKED', expect_front: 'nothing-like-this', screenshot: false }); ok(r.isError && /does not match expect_front/.test(T(r)), 'X11 COLD: expect_front mismatch refused');
      await new Promise(x => setTimeout(x, 400)); ok(none(), 'X11: after all those refusals NOTHING reached the application');
      // positive controls: the same calls with a verifiable target type
      r = await d.handle({ action: 'left_click', coordinate: GEOM.textarea, screenshot: false });
      r = await d.handle({ action: 'type', text: 'ok-1', app: 'chrom', screenshot: false }); ok(!r.isError, `X11 COLD: app= that matches the front window types (${T(r).slice(0, 120)})`);
      d = mk(); r = await d.handle({ action: 'type', text: 'ok-2', expect_front: 'Fixture App', screenshot: false }); ok(!r.isError, 'X11 COLD: expect_front that matches types');
      d = mk(); await d.handle({ action: 'screenshot' }); r = await d.handle({ action: 'type', text: 'ok-3', screenshot: false }); ok(!r.isError, 'X11 WARM: after a screenshot a type with no target is allowed');
      await new Promise(x => setTimeout(x, 500)); ok(fx.of('typed').at(-1)?.text === 'ok-1ok-2ok-3', `X11: only the three verified calls typed (${JSON.stringify(fx.of('typed').at(-1)?.text)})`);
    } finally { await fx.stop(); }
  }
} else console.log('SKIP front guard on the X11 fixture (Xvfb / xdotool / import not on PATH)');

console.log(fail ? `\n${fail} FAILED` : '\nall passed'); process.exit(fail ? 1 : 0);

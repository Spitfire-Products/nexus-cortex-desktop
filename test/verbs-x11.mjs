// test/verbs-x11.mjs — the NexusSense verbs on a REAL X11 display: a private Xvfb (never any other display), one Chromium --app window loaded from a temp FILE (no
// server, no network port; Xvfb runs with -nolisten tcp), driven through the real x11 backend (xdotool + ImageMagick). Proves, on Linux X11 only:
//   workspace lists the fixture window · scan -> click by the returned address -> grab shows the change · type into the page, read it back · keypress · scroll ·
//   hover · wait_for · screenshot (the only image) · paste / get_content / windowAction move answer "not available on Linux X11 yet" · the allow-list refuses ·
//   a stopped agent is refused on EVERY verb and nothing reaches the screen · per-verb latency (median of 20 where the runaway guard allows).
//   STATE-BOUND ACTIONS: state_id, and the live preflight (window gone / moved / covered) read back from the page's own click counter; cost per action.
// On X11 there is no element tree yet (AT-SPI is not wired): a scan row is a native WINDOW. macOS and Windows are NOT exercised here.
// Run: node test/verbs-x11.mjs   (after npm run build; Xvfb, xdotool, ImageMagick and a Chromium on PATH, else it SKIPs)
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDesktop } from '../dist/desktop.js';
import { VERBS, createVerbs } from '../dist/verbs.js';
import { findChromium } from './speed/fixture.mjs';
import { tempRoot } from './verbs-fake.mjs';

const onPath = b => (process.env.PATH ?? '').split(':').some(d => { try { fs.accessSync(path.join(d, b), fs.constants.X_OK); return true; } catch { return false; } });
if (!['Xvfb', 'xdotool', 'import'].every(onPath) || !findChromium()) { console.log('SKIP verbs-x11: Xvfb / xdotool / ImageMagick import / Chromium not on PATH'); process.exit(0); }
const T = tempRoot('verbs-x11');
process.env.NEXUS_DESKTOP_STOP_FILE = 'home'; process.env.NEXUS_BROWSER_GUEST_DIR = T.mk('guest');
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const text = r => r.content.filter(p => p.type === 'text').map(p => p.text).join('\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DISPLAY = ':213'; const env = { ...process.env, DISPLAY };
const xdo = (...a) => execFileSync('xdotool', a, { env, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();

// the page: the top 100 px is a text field (focused, never loses focus), the rest is a big target; the window title mirrors every effect, so a verb's effect is READ BACK from the OS, not assumed
const page = path.join(T.mk('app'), 'page.html');
fs.writeFileSync(page, `<!doctype html><meta charset=utf-8><title>n=0 v= e=0 y=0 h=0</title><body style="margin:0;background:#cde">
<input id=f autofocus style="position:absolute;left:0;top:0;width:1280px;height:100px;font-size:40px">
<div id=b style="position:absolute;left:0;top:100px;width:1280px;height:700px;background:#9cf"></div><div style="position:absolute;top:1000px;height:3000px;width:10px"></div>
<script>let n=0,e=0,h=0;const f=document.getElementById('f'),b=document.getElementById('b');
const upd=()=>{document.title='n='+n+' v='+f.value+' e='+e+' y='+Math.round(scrollY)+' h='+h;};
b.addEventListener('mousedown',ev=>ev.preventDefault());b.addEventListener('click',()=>{n++;upd();});b.addEventListener('mousemove',()=>{if(!h){h=1;upd();}});
f.addEventListener('input',upd);f.addEventListener('keydown',ev=>{if(ev.key==='Enter'){e++;upd();}});addEventListener('scroll',upd);document.addEventListener('mousedown',()=>f.focus(),true);upd();</script>`);

const xvfb = spawn('Xvfb', [DISPLAY, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
let chrome = null; const spawned = [];
const stop = () => { for (const p of [chrome, xvfb, ...spawned]) { try { p?.kill(); } catch { /* gone */ } } };
process.on('exit', stop);
try {
  for (let i = 0; i < 60; i++) { try { xdo('getdisplaygeometry'); break; } catch { await sleep(150); } }
  ok(xdo('getdisplaygeometry') === '1280 800', `a private Xvfb ${DISPLAY} 1280x800 (the only display this test touches)`);
  chrome = spawn(findChromium(), ['--no-sandbox', '--test-type', '--no-first-run', '--disable-gpu', '--disable-extensions', `--user-data-dir=${path.join(T.root, 'prof')}`, '--window-position=0,0', '--window-size=1280,800', '--force-device-scale-factor=1', `--app=file://${page}`], { env, stdio: 'ignore' });
  const title = () => { try { return xdo('search', '--onlyvisible', '--name', 'n=', 'getwindowname', '%@').split('\n').filter(Boolean).pop() ?? ''; } catch { return ''; } };
  for (let i = 0; i < 150 && !/^n=0/.test(title()); i++) await sleep(200);
  ok(/^n=0 v= e=0/.test(title()), `the fixture window is up, titled ${JSON.stringify(title())}`);

  const home = T.mk('home'); const d = createDesktop({ mode: 'virtual', home, display: DISPLAY, maxWidth: 1280, apps: ['true'] }); const V = createVerbs(d, { home });
  const call = async (v, a = {}) => { const r = await V.call(v, a); return { r, t: text(r) }; };

  // ── workspace lists the native window ──
  let x = await call('workspace');
  const wins = JSON.parse(/windows \(\d+\): (\[.*\])/.exec(x.t)?.[1] ?? '[]'); const fw = wins.find(w => /^n=\d/.test(w.title));
  ok(!x.r.isError && fw && /^\d+$/.test(fw.id) && Math.abs(fw.size[0] - 1280) <= 2 && Math.abs(fw.size[1] - 800) <= 2 && JSON.stringify(fw.at) === '[0,0]' && fw.app && !x.r.content.some(p => p.type === 'image'), `workspace: the fixture window with id ${fw?.id}, app ${fw?.app}, at [0,0] size ~1280x800, text only`);
  ok(/screen 1280x800/.test(x.t) && /minimised windows are not listed on Linux X11/.test(x.t), 'workspace: the screen size and the honest X11 note about minimised windows');

  // ── scan -> click by address -> grab shows the change ──
  x = await call('scan', { filter: { hasText: 'n=' } }); const row = /^(e\d+) window "(n=0[^"]*)"/m.exec(x.t);
  ok(!x.r.isError && row && /native windows \(no element tree on Linux X11 yet/.test(x.t), `scan: rows are windows, said so — ${x.t.split('\n').slice(0, 2).join(' | ').slice(0, 170)}`);
  const addr = row?.[1] ?? 'e1';
  x = await call('grab', { selector: addr }); ok(!x.r.isError && /"role":"window"/.test(x.t) && /n=0/.test(x.t) && x.t.length < 260, `grab before: ${x.t}`);
  x = await call('click', { selector: addr }); ok(!x.r.isError && /clicked e\d+ window/.test(x.t), `click by the returned address (no coordinates): ${x.t}`); await sleep(200);
  x = await call('grab', { selector: addr }); ok(/n=1/.test(x.t), `grab AFTER the click shows the page's own state: ${JSON.parse(x.t).name}`);
  ok(/^n=1/.test(title()), 'the click is confirmed by the OS window title, read independently of the verbs');

  // ── type into the field, read it back ──
  x = await call('type', { selector: addr, text: 'hello' }); await sleep(250); ok(!x.r.isError && /typed 5 chars/.test(x.t), `type {selector, text}: ${x.t}`);
  x = await call('grab', { selector: addr }); ok(/v=hello/.test(x.t), `grab reads what was typed back from the window: ${JSON.parse(x.t).name}`);
  ok(/v=hello/.test(title()), 'confirmed independently by xdotool getwindowname');
  x = await call('keypress', { key: 'Enter' }); await sleep(250); ok(!x.r.isError && /e=1/.test(title()), `keypress Enter reached the page (title ${JSON.stringify(title())})`);
  x = await call('keypress', { key: 'a', modifiers: ['ctrl'] }); ok(!x.r.isError && /pressed ctrl\+a/.test(x.t), 'keypress with a modifier');
  x = await call('type', { text: 'XY', clear: true }); await sleep(250); ok(!x.r.isError && /v=XY /.test(title()), `type {clear}: select all then type replaced the value (title ${JSON.stringify(title())})`);
  x = await call('hover', { x: 640, y: 500 }); await sleep(250); ok(!x.r.isError && /h=1/.test(title()), 'hover reached the page');
  x = await call('scroll', { direction: 'down', amount: 400 }); await sleep(400); ok(!x.r.isError && !/ y=0 /.test(title()), `scroll turned the wheel over the window (title ${JSON.stringify(title())})`);
  x = await call('wait_for', { text: 'v=XY', timeout: 3000 }); ok(!x.r.isError && /found after/.test(x.t), `wait_for finds a text in a window title: ${x.t}`);
  x = await call('wait_for', { text: 'does-not-exist', timeout: 400 }); ok(x.r.isError && /timed out/.test(x.t), 'wait_for times out with an error');
  x = await call('screenshot'); ok(!x.r.isError && x.r.content.filter(p => p.type === 'image').length === 1, 'screenshot returns exactly one image');
  const png = Buffer.from(x.r.content.find(p => p.type === 'image').data, 'base64'); ok(png.subarray(1, 4).toString() === 'PNG' && png.readUInt32BE(16) === 1280, 'screenshot is a 1280-wide PNG');
  x = await call('screenshot', { selector: addr, width: 320 }); ok(!x.r.isError && Buffer.from(x.r.content.find(p => p.type === 'image').data, 'base64').readUInt32BE(16) === 320, 'screenshot of one window rectangle, scaled to width 320');
  // every other verb: text only
  const noImg = []; for (const [v, a] of [['workspace', {}], ['scan', {}], ['grab', { selector: addr }], ['get_content', {}], ['list_shortcuts', {}], ['searchTools', {}]]) { const y = await call(v, a); if (y.r.content.some(p => p.type === 'image')) noImg.push(v); }
  ok(noImg.length === 0, 'no verb other than screenshot returns an image');

  // ── "not available on Linux X11 yet", with the reason, never a silent no-op ──
  for (const [v, a, re] of [['paste', { text: 'p' }, /not available on Linux X11 yet.*use type/], ['get_content', {}, /not available on Linux X11 yet/], ['windowAction', { action: 'move', windowId: fw.id, x: 1, y: 1 }, /not available on Linux X11 yet/],
    ['windowAction', { action: 'tile' }, /not available on Linux X11 yet/], ['select', { selector: addr, value: 'a' }, /not available on the desktop yet/]]) { const y = await call(v, a); ok(y.r.isError && re.test(y.t) && !/\n/.test(y.t), `${v}${a.action ? ' ' + a.action : ''} -> ${y.t}`); }
  x = await call('windowAction', { action: 'focus', windowId: fw.id }); ok(!x.r.isError, `windowAction focus by id: ${x.t.slice(0, 60)}`);
  x = await call('execute', { command: 'rm' }); ok(x.r.isError && /not in the launch allow-list/.test(x.t), `allow-list on the real x11 backend: ${x.t.slice(0, 90)}`);
  x = await call('execute', { command: 'true' }); ok(!x.r.isError && /launched true/.test(x.t), `execute launches an allow-listed program: ${x.t.slice(0, 60)}`);
  x = await call('list_shortcuts', { query: 'select' }); ok(/"id":"select_all","key":"ctrl\+a"/.test(x.t), 'list_shortcuts on X11 lists the ctrl-based keys');

  // ── latency: median of 20 per verb (distinct arguments where the address is not the argument; an address click and a focus are the same call every time, so N=10: the runaway guard refuses the 16th identical call in a minute and is not raised here) ──
  console.log('── per-verb latency on this X11 fixture (ms; median of N; includes the safety gate, the audit row and the OS call) ──');
  const med = a => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const lat = {}; const measure = async (name, n, mk) => { const ts = []; let bad = 0, why = ''; for (let i = 0; i < n; i++) { const [v, a] = mk(i); const t0 = performance.now(); const r = await V.call(v, a); ts.push(performance.now() - t0); if (r.isError) { bad++; why ||= text(r).slice(0, 140); } } lat[name] = { n, ms: Math.round(med(ts)), bad, why }; };
  await call('scan'); await call('click', { x: 640, y: 500 });
  await measure('workspace', 20, () => ['workspace', {}]); await measure('scan', 20, () => ['scan', {}]); await measure('grab', 20, () => ['grab', { selector: addr }]);
  await call('scan'); await measure('click (address)', 10, i => ['click', [{ selector: addr }, { ref: addr }, { selector: addr, button: 'left' }, { selector: addr, clickCount: 1 }][i % 4]]);
  await call('scan'); await measure('click (x,y)', 20, i => ['click', { x: 600 + i, y: 500 }]); await measure('type', 20, i => ['type', { text: String.fromCharCode(97 + (i % 26)) + i }]);
  await measure('keypress', 20, i => ['keypress', { key: String.fromCharCode(97 + (i % 20)) }]); await measure('scroll', 20, i => ['scroll', { direction: i % 2 ? 'up' : 'down', amount: 100 * (i + 1) }]);
  await measure('hover', 20, i => ['hover', { x: 300 + i * 3, y: 500 }]); await measure('screenshot', 20, () => ['screenshot', {}]); await measure('wait_for (text present)', 20, () => ['wait_for', { text: 'n=', timeout: 2000 }]);
  await measure('list_shortcuts', 20, () => ['list_shortcuts', {}]); await measure('run_shortcut', 20, i => ['run_shortcut', { shortcut: `shift+F${1 + (i % 12)}` }]);
  await measure('windowAction focus', 10, () => ['windowAction', { action: 'focus', windowId: fw.id }]);
  await measure('searchTools', 20, () => ['searchTools', {}]); await measure('get_content (refusal)', 20, () => ['get_content', {}]);
  // the same things through the `desktop` tool itself, for the overhead of the verb layer
  const raw = {}; const mraw = async (name, n, mk) => { const ts = []; for (let i = 0; i < n; i++) { const t0 = performance.now(); await d.handle(mk(i)); ts.push(performance.now() - t0); } raw[name] = Math.round(med(ts)); };
  await mraw('desktop windows', 20, () => ({ action: 'windows' })); await mraw('desktop left_click (no screenshot)', 20, i => ({ action: 'left_click', coordinate: [500 + i, 500], screenshot: false }));
  await mraw('desktop type (no screenshot)', 20, i => ({ action: 'type', text: String.fromCharCode(97 + (i % 26)) + i, screenshot: false, allow_front_change: true })); await mraw('desktop screenshot', 20, () => ({ action: 'screenshot' }));
  const total = Object.values(lat).reduce((s, v) => s + v.bad, 0);
  for (const [k, v] of Object.entries(lat)) console.log(`LATENCY ${k.padEnd(26)} median ${String(v.ms).padStart(5)} ms  (n=${v.n}${v.bad ? `, ${v.bad} refused: ${v.why}` : ''})`);
  for (const [k, v] of Object.entries(raw)) console.log(`LATENCY ${k.padEnd(26)} median ${String(v).padStart(5)} ms  (the existing desktop tool, same machine, for comparison)`);
  console.log(`MACHINE ${os.cpus().length} vCPU ${os.cpus()[0]?.model?.replace(/\s+/g, ' ')} · ${Math.round(os.totalmem() / 2 ** 30)} GiB · node ${process.version} · ${new Date().toISOString().slice(0, 10)}`);
  const unexpected = Object.entries(lat).filter(([k, v]) => v.bad && k !== 'get_content (refusal)'); ok(unexpected.length === 0 && lat['get_content (refusal)'].bad === 20, `every measured call succeeded; the only refusals are the get_content probe's (unexpected: ${unexpected.map(([k, v]) => `${k} ${v.bad}`).join(', ') || 'none'})`);

  // ── state-bound actions (state_id + the live preflight) on the real display ──
  //    The page counts clicks in its title (n=...), so "no input was sent" is READ BACK from the application, not assumed. Other windows are ImageMagick `display` windows on THIS private display only.
  console.log('── state-bound actions on the real X11 display ──');
  {
    const nOf = () => Number(/^n=(\d+)/.exec(title())?.[1] ?? NaN);
    const preOf = t => { const l = t.split('\n').find(l => /^preflight: /.test(l)); return l ? JSON.parse(l.slice('preflight: '.length)) : null; };
    const haveDisplay = onPath('display');
    const dispWin = async (name, x0, y0, w = 200, h = 200) => {
      const p = spawn('display', ['-size', `${w}x${h}`, '-geometry', `+${x0}+${y0}`, '-title', name, 'xc:orange'], { env, stdio: 'ignore' }); spawned.push(p);
      for (let i = 0; i < 60; i++) { try { const id = xdo('search', '--onlyvisible', '--name', `^${name}$`).split('\n')[0]; if (id) return { p, id }; } catch { /* not yet */ } await sleep(100); }
      throw new Error(`the ${name} window did not appear`);
    };
    // a second controller on the same display (own home, raised window budget: this section opens a few windows on purpose)
    const home2 = T.mk('home-pf'); process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S = '100'; process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION = '200';
    const d2 = createDesktop({ mode: 'virtual', home: home2, display: DISPLAY, maxWidth: 1280, apps: ['true'] }); delete process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S; delete process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION;
    const V2 = createVerbs(d2, { home: home2 }); const c2 = async (v, a = {}) => { const r = await V2.call(v, a); return { r, t: text(r) }; };
    const auditRows = () => fs.readFileSync(path.join(home2, 'desktop-actions.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    const scanChrome = async () => { const s = await c2('scan', { filter: { hasText: 'n=' } }); return { ref: /^(e\d+) window "n=/m.exec(s.t)?.[1], sid: /— state (s\d+-[0-9a-f]{8})/.exec(s.t)?.[1], t: s.t }; };
    let A = await scanChrome(); ok(A.ref && A.sid, `scan: the Chromium window is ${A.ref}, state ${A.sid}`);
    const memo = JSON.parse(fs.readFileSync(path.join(home2, 'last-verb-scan.json'), 'utf8')); const row = memo.rows.find(r => r.ref === A.ref);
    ok(row.win?.id === fw.id && /^\d+$/.test(String(row.win.pid)) && /^[0-9a-f]{8}$/.test(row.win.th) && row.win.w >= 1278 && memo.state_id === A.sid && memo.acts === 0, `memo: the row's owner window ${row.win?.id} pid ${row.win?.pid} frame ${row.win?.x},${row.win?.y} ${row.win?.w}x${row.win?.h}, title hash ${row.win?.th}, acts 0`);

    // unchanged: acts and reports three ok; batching: several verbs after one scan
    let n0 = nOf(); x = await c2('click', { selector: A.ref, state_id: A.sid }); await sleep(250); let p = preOf(x.t);
    ok(!x.r.isError && p && p.identity === 'ok' && p.bounds === 'ok' && p.topmost === 'ok' && nOf() === n0 + 1, `unchanged window: the click reached the page (n ${n0} -> ${nOf()}) and the preflight reports ${JSON.stringify(p)}`);
    x = await c2('hover', { ref: A.ref, state_id: A.sid }); ok(!x.r.isError && preOf(x.t)?.topmost === 'ok', 'a second verb after the same scan passes (batching)');
    x = await c2('keypress', { key: 'b', selector: A.ref }); await sleep(250); ok(!x.r.isError && preOf(x.t)?.identity === 'ok' && nOf() === n0 + 2, `a third (keypress with an address: click + key): the page counted it (n ${nOf()})`);
    x = await c2('type', { selector: A.ref, text: 'q' }); await sleep(250); ok(!x.r.isError && preOf(x.t)?.bounds === 'ok' && nOf() === n0 + 3, 'a fourth (type with an address) passes');
    ok(JSON.parse(fs.readFileSync(path.join(home2, 'last-verb-scan.json'), 'utf8')).acts === 4, 'four mutating verbs ran after the scan: the counter says 4 and nothing was refused for it');

    // the window moved after the scan
    n0 = nOf(); const v0 = /v=(\S*)/.exec(title())?.[1]; xdo('windowmove', fw.id, '7', '5'); await sleep(250);
    x = await c2('click', { selector: A.ref }); await sleep(250);
    ok(x.r.isError && x.t === `click: stale: the window of ${A.ref} moved or was resized since the scan; scan again` && nOf() === n0, `moved: refused with the stale line, and the page did NOT receive the click (n stays ${n0}): ${x.t}`);
    x = await c2('keypress', { key: 'z', selector: A.ref }); await sleep(250); ok(x.r.isError && /moved or was resized/.test(x.t) && nOf() === n0 && !/zz|z$/.test(/v=(\S*)/.exec(title())?.[1] ?? '') && /v=(\S*)/.exec(title())?.[1] === v0, 'moved: keypress with an address refused too; the key did not reach the page');
    x = await c2('type', { selector: A.ref, text: 'ZZ' }); await sleep(250); ok(x.r.isError && /moved or was resized/.test(x.t) && /v=(\S*)/.exec(title())?.[1] === v0, 'moved: type with an address refused; nothing typed');
    const mvAudit = auditRows().filter(r => r.ref === A.ref && r.err_class === 'stale').at(-1);
    ok(mvAudit && mvAudit.state_id === A.sid && mvAudit.ok === false && /moved or was resized/.test(mvAudit.preflight) && mvAudit.preflight_checks.bounds.startsWith('failed'), `audit: the refusal row holds state_id, ref and the line (${mvAudit?.preflight})`);
    process.env.NEXUS_DESKTOP_PREFLIGHT = 'off'; x = await c2('click', { selector: A.ref }); await sleep(250); delete process.env.NEXUS_DESKTOP_PREFLIGHT;
    ok(!x.r.isError && nOf() === n0 + 1 && /^not_checked: the preflight is off/.test(preOf(x.t).identity), `NEXUS_DESKTOP_PREFLIGHT=off: the same stale click acts as before (n ${n0} -> ${nOf()}), so it was the preflight that stopped it`);
    xdo('windowmove', fw.id, '0', '0'); await sleep(250); n0 = nOf(); x = await c2('click', { selector: A.ref }); await sleep(250); ok(!x.r.isError && nOf() === n0 + 1, 'moved back: the same address acts again (nothing is latched)');

    // another window placed over the target point
    if (haveDisplay) {
      A = await scanChrome(); n0 = nOf(); const v1 = /v=(\S*)/.exec(title())?.[1]; const cov = await dispWin('pf-cover', 540, 300);
      x = await c2('click', { selector: A.ref }); await sleep(250);
      ok(x.r.isError && /^click: covered: "[^"]+" is on top of e\d+ at 640,400; scan again or bring the window forward$/.test(x.t) && nOf() === n0, `covered: refused, names what is on top, the page did NOT receive the click (n stays ${n0}): ${x.t}`);
      x = await c2('type', { selector: A.ref, text: 'ZZ' }); await sleep(250); ok(x.r.isError && /^type: covered/.test(x.t) && /v=(\S*)/.exec(title())?.[1] === v1, 'covered: type with an address refused; nothing typed');
      x = await c2('grab', { selector: A.ref }); ok(!x.r.isError && preOf(x.t) === null, 'covered: a reading verb (grab) is not gated');
      cov.p.kill(); await sleep(500); n0 = nOf(); x = await c2('click', { selector: A.ref }); await sleep(250); ok(!x.r.isError && nOf() === n0 + 1 && preOf(x.t).topmost === 'ok', 'cover removed: the same address acts again');
      // the window of the address closes
      const gone = await dispWin('pf-gone', 100, 100, 200, 120); const G = await c2('scan', { filter: { hasText: 'pf-gone' } }); const gref = /^(e\d+) window "pf-gone"/m.exec(G.t)?.[1];
      n0 = nOf(); gone.p.kill(); await sleep(600); x = await c2('click', { selector: gref }); await sleep(250);
      ok(!!gref && x.r.isError && x.t === `click: stale: the window of ${gref} is gone; scan again` && nOf() === n0, `closed: refused as gone, and the page underneath did NOT receive the click (n stays ${n0}): ${x.t}`);
    } else console.log('SKIP covered / closed subtests: ImageMagick display is not on PATH (they are NOT passed)');

    // state_id
    A = await scanChrome(); const old = A.sid; A = await scanChrome(); n0 = nOf();
    x = await c2('click', { selector: A.ref, state_id: old }); await sleep(250); ok(x.r.isError && x.t === `click: stale: ${A.ref} was given with state ${old}, the current scan is ${A.sid}; scan again` && nOf() === n0, `state_id mismatch: refused, nothing sent (n stays ${n0}): ${x.t}`);
    const sa = auditRows().filter(r => r.err_class === 'stale' && r.state_id_given === old).at(-1); ok(sa && sa.ref === A.ref && sa.state_id === A.sid && /^stale: /.test(sa.preflight), 'state_id mismatch: audited with BOTH ids: state_id_given = the one the caller passed, state_id = the current scan');
    x = await c2('click', { selector: A.ref, state_id: A.sid }); await sleep(250); ok(!x.r.isError && nOf() === n0 + 1, 'the current state_id is accepted');
    const ar = auditRows().filter(r => r.action === 'left_click' && r.ref === A.ref).at(-1); ok(ar && ar.ok === true && ar.state_id === A.sid && ar.state_id_given === A.sid, 'the acted click is audited with state_id and state_id_given');

    // cost: the preflight's own read, and the whole call with it on and off (scroll at an address: its repeat limit is 60, one notch)
    A = await scanChrome(); const reads = [], on = [], off = [];
    for (let i = 0; i < 64; i++) {
      const wantOff = i % 2 === 1; if (wantOff) process.env.NEXUS_DESKTOP_PREFLIGHT = 'off'; else delete process.env.NEXUS_DESKTOP_PREFLIGHT;
      const t0 = performance.now(); const y = await c2('scroll', { selector: A.ref, direction: (i >> 1) % 2 ? 'up' : 'down', amount: 100 });
      (wantOff ? off : on).push(performance.now() - t0); if (!wantOff) { const q = preOf(y.t); if (q && y.r.isError !== true) reads.push(q.ms); else console.log(`cost run: ${y.t.slice(0, 120)}`); }
    }
    delete process.env.NEXUS_DESKTOP_PREFLIGHT;
    const mdn = a => { const s = [...a].sort((q, r) => q - r); return s[Math.floor(s.length / 2)]; };
    console.log(`LATENCY preflight (the checks only, from the result)  median ${mdn(reads)} ms  max ${Math.max(...reads)} ms  (n=${reads.length})`);
    console.log(`LATENCY scroll at an address, preflight ON  median ${Math.round(mdn(on))} ms (n=${on.length}); OFF median ${Math.round(mdn(off))} ms (n=${off.length}); added ${Math.round(mdn(on) - mdn(off))} ms`);
    ok(reads.length >= 20 && mdn(reads) < 150, `cost: the preflight read takes a median of ${mdn(reads)} ms over ${reads.length} actions (target: under 150 ms on X11)`);
    const all = auditRows(); ok(all.filter(r => r.ref && r.preflight === 'ok').length >= 24 && all.every(r => !r.ref || typeof r.preflight === 'string'), 'audit: every addressed action row carries state_id / ref / preflight');
    ok(all.every(r => !JSON.stringify(r).includes('ZZ')) && all.filter(r => r.action === 'type').every(r => typeof r.chars === 'number'), 'audit: typed text is logged by length only, in the refused rows too');
    ok(T.inside(home2) && T.inside(path.join(home2, 'desktop-actions.log')), 'this section wrote only under the temp root');
    await sleep(1200);   // the page's own scroll events retitle the window for a moment after the last wheel notch: let it settle before the next section reads the title
  }

  // ── the stop file: a stopped agent is refused on EVERY verb, and nothing reaches the screen ──
  const before = title(); fs.writeFileSync(path.join(home, 'DESKTOP_STOP'), 'stopped by the user\n');
  const VALID = { execute: { command: 'true' }, workspace: {}, windowAction: { action: 'focus', windowId: fw.id }, scan: {}, snapshot: {}, get_content: {}, wait_for: { text: 'n=', timeout: 500 }, grab: { selector: addr }, click: { x: 640, y: 500 }, type: { text: 'zzz' }, paste: { text: 'p' },
    scroll: { direction: 'down' }, screenshot: {}, keypress: { key: 'q' }, list_shortcuts: {}, run_shortcut: { id: 'save' }, hover: { x: 10, y: 500 }, select: { selector: addr, value: 'v' }, searchTools: {}, dispatch: { tool: 'workspace' } };
  const stopped = []; for (const v of VERBS) { const r = await V.call(v.name, VALID[v.name]); if (r.isError && /STOPPED by the user/.test(text(r))) stopped.push(v.name); }
  await sleep(300); ok(stopped.length === 20, `stop file: all 20 verbs refused on the real display (${stopped.length}/20)`);
  ok(title() === before, `stop file: the window did not change (${JSON.stringify(title())})`);
  const log = fs.readFileSync(path.join(home, 'desktop-actions.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  ok(log.filter(r => r.err_class === 'stopped').length >= 20 && log.every(r => r.verb || !r.action.startsWith('verb_')), `the audit log holds the refusals (${log.filter(r => r.err_class === 'stopped').length}) and every verb row names its verb`);
  ok(!fs.readFileSync(path.join(home, 'desktop-actions.log'), 'utf8').includes('zzz'), 'typed text is not in the audit log');
  ok(T.inside(home) && T.inside(path.join(home, 'DESKTOP_STOP')), 'the stop file and the log are inside the temp root');

  // ── keys and text never go to "whatever is in front" (0.15.0): two real windows under a real window manager, the keys are READ BACK from what each page received ──
  //    A second private display (:214) with fluxbox (its own throw-away HOME), because the first display has no window manager and so no notion of a window being brought forward by a click.
  console.log('── keys and text with two windows on a display with a window manager ──');
  if (!onPath('fluxbox')) console.log('SKIP keys-and-text subtests: fluxbox is not on PATH (they are NOT passed)');
  else {
    const D2 = ':214'; const env2 = { ...process.env, DISPLAY: D2 }; const xdo2 = (...a) => execFileSync('xdotool', a, { env: env2, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const xvfb2 = spawn('Xvfb', [D2, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' }); spawned.push(xvfb2);
    for (let i = 0; i < 60; i++) { try { xdo2('getdisplaygeometry'); break; } catch { await sleep(150); } }
    const fhome = T.mk('fluxhome'); spawned.push(spawn('fluxbox', [], { env: { ...env2, HOME: fhome }, stdio: 'ignore' })); await sleep(2500);
    const pg = (pre, w) => `<!doctype html><meta charset=utf-8><title>${pre}=0 v= e=0</title><body style="margin:0;background:#cde"><input id=f autofocus style="position:absolute;left:0;top:0;width:${w}px;height:100px;font-size:30px">
<div id=b style="position:absolute;left:0;top:100px;width:${w}px;height:400px;background:#9cf"></div><script>let e=0;const f=document.getElementById('f');const upd=()=>{document.title='${pre}=0 v='+f.value+' e='+e;};
f.addEventListener('input',upd);f.addEventListener('keydown',ev=>{if(ev.key==='Enter'){e++;upd();}if(ev.key==='!'){window.open('about:blank','helper','popup=yes,width=80,height=40,left=1100,top=700');}});document.getElementById('b').addEventListener('mousedown',ev=>ev.preventDefault());document.addEventListener('mousedown',()=>f.focus(),true);upd();</script>`;
    const dir2 = T.mk('wm-pages'); fs.writeFileSync(path.join(dir2, 'a.html'), pg('n', 900)); fs.writeFileSync(path.join(dir2, 'b.html'), pg('m', 450));
    const launch = (name, pre) => spawn(findChromium(), ['--no-sandbox', '--test-type', '--no-first-run', '--disable-gpu', '--disable-extensions', `--user-data-dir=${path.join(T.root, `prof-${name}`)}`, '--window-size=900,600', `--app=file://${path.join(dir2, `${name}.html`)}`], { env: env2, stdio: 'ignore' });
    const idOf = pre => { try { return xdo2('search', '--onlyvisible', '--name', `^${pre}=`).split('\n').filter(Boolean).pop() ?? ''; } catch { return ''; } };
    const tOf = pre => { const id = idOf(pre); try { return id ? xdo2('getwindowname', id) : ''; } catch { return ''; } };
    spawned.push(launch('a')); for (let i = 0; i < 100 && !idOf('n'); i++) await sleep(200);
    spawned.push(launch('b')); for (let i = 0; i < 100 && !idOf('m'); i++) await sleep(200);
    const idA = idOf('n'), idB = idOf('m'); ok(!!idA && !!idB && idA !== idB, `two windows are up: A ${idA} ${JSON.stringify(tOf('n'))}, B ${idB} ${JSON.stringify(tOf('m'))}`);
    xdo2('windowmove', idA, '0', '30'); xdo2('windowsize', idA, '900', '600'); xdo2('windowmove', idB, '760', '420'); xdo2('windowsize', idB, '450', '300'); await sleep(500);
    const val = t => /v=(\S*)/.exec(t)?.[1] ?? '?'; const ecount = t => Number(/ e=(\d+)/.exec(t)?.[1] ?? NaN);
    const home3 = T.mk('home-keys'); process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S = '100'; process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION = '200';
    const d3 = createDesktop({ mode: 'virtual', home: home3, display: D2, maxWidth: 1280, apps: ['true'] }); delete process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S; delete process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION;
    const V3 = createVerbs(d3, { home: home3 }); const c3 = async (v, a = {}) => { const r = await V3.call(v, a); return { r, t: text(r) }; };
    const front = () => { try { return xdo2('getwindowname', xdo2('getactivewindow')); } catch { return '?'; } };
    const bring = async id => { xdo2('windowactivate', '--sync', id); await sleep(400); };
    await bring(idA); ok(/^n=/.test(front()), `window A is in front (${JSON.stringify(front())})`);
    const sc = await c3('scan', { filter: { hasText: 'n=' } }); const aRef = /^(e\d+) window "n=/m.exec(sc.t)?.[1]; ok(!!aRef, `scan: window A is ${aRef}`);
    const a0 = tOf('n'), b0 = tOf('m');
    // another window in front: nothing is typed, neither page receives a character or a key
    await bring(idB); ok(/^m=/.test(front()), 'bring B forward: B is the front window');
    let x = await c3('type', { text: 'QQQ' }); await sleep(300);
    ok(x.r.isError && /^type: no_target: the front window of "[^"]+" is not the window you scanned/.test(x.t) && val(tOf('n')) === val(a0) && val(tOf('m')) === val(b0), `no address, B in front: type refused, neither page received anything (A ${JSON.stringify(tOf('n'))}, B ${JSON.stringify(tOf('m'))}) — ${x.t.slice(0, 90)}`);
    x = await c3('keypress', { key: 'Enter' }); await sleep(300); ok(x.r.isError && /^keypress: no_target/.test(x.t) && ecount(tOf('m')) === 0 && ecount(tOf('n')) === 0, 'no address, B in front: keypress Enter refused; neither page counted an Enter');
    x = await c3('run_shortcut', { shortcut: 'ctrl+a' }); ok(x.r.isError && /^run_shortcut: no_target/.test(x.t), 'run_shortcut refused');
    x = await c3('scroll', { direction: 'down' }); ok(x.r.isError && /^scroll: no_target/.test(x.t), 'scroll with no address refused');
    // with the address of A: the click brings A forward, the text goes to A, B is untouched
    x = await c3('type', { selector: aRef, text: 'AAA' }); await sleep(400);
    ok(!x.r.isError && /v=\S*AAA/.test(tOf('n')) && val(tOf('m')) === val(b0) && /^n=/.test(front()), `with the address of A: the click brought A forward and the text reached A, not B (A ${JSON.stringify(tOf('n'))}, B ${JSON.stringify(tOf('m'))}) — ${x.t.slice(0, 160).replace(/\n/g, ' | ')}`);
    await bring(idB); const eA = ecount(tOf('n'));
    x = await c3('keypress', { key: 'Enter', selector: aRef }); await sleep(400); ok(!x.r.isError && ecount(tOf('n')) === eA + 1 && ecount(tOf('m')) === 0, `keypress with the address of A: the Enter reached A (e ${eA} -> ${ecount(tOf('n'))}), B counted none — ${x.t.slice(0, 160).replace(/\n/g, ' | ')}`);
    // B in front again: refused with no address; app names the application on purpose
    await bring(idB); const wsp = await c3('workspace'); const fapp = /front: (\S+)/.exec(wsp.t)?.[1];
    x = await c3('type', { text: 'BB' }); await sleep(300); ok(x.r.isError && val(tOf('m')) === '', 'B in front again, no address: refused, B is empty');
    x = await c3('type', { text: 'BB', app: fapp }); await sleep(400); ok(!x.r.isError && val(tOf('m')) === 'BB' && !/BB/.test(val(tOf('n'))), `app: ${JSON.stringify(fapp)} (the front application, on purpose): typed into the front window B (${JSON.stringify(tOf('m'))}), A unchanged`);
    x = await c3('type', { text: 'no', app: 'definitely-not-this' }); await sleep(300); ok(x.r.isError && /not "definitely-not-this"/.test(x.t) && val(tOf('m')) === 'BB', 'app that is not the front application: refused, nothing typed');
    // the scanned window in front again: typed with no address (the rule allows what the agent looked at)
    await bring(idA); x = await c3('type', { text: 'ok2' }); await sleep(400); ok(!x.r.isError && /ok2/.test(val(tOf('n'))), `the scanned window A in front, no address: typed into A (${JSON.stringify(tOf('n'))}) — ${x.t.slice(0, 160).replace(/\n/g, ' | ')}`);
    // rc4: the field sequence of the macOS check on a real display — scan A, keypress with no address, type with app, keypress with no address again: all pass while A stays in front; B of the SAME application in front: refused
    await bring(idA); const sc2 = await c3('scan', { filter: { hasText: 'n=' } }); ok(/^e\d+ window "n=/m.test(sc2.t), 'rc4: a new scan of window A');
    const look2 = JSON.parse(fs.readFileSync(path.join(home3, 'last-verb-scan.json'), 'utf8')).look; ok(/^x11:\d+$/.test(look2.id ?? ''), `rc4: the look id carries its kind: ${look2.id}`);
    const vA0 = val(tOf('n')), vB0 = val(tOf('m'));
    x = await c3('keypress', { key: 'End' }); ok(!x.r.isError, `rc4: keypress with no address, A in front: ${x.t.slice(0, 60)}`);
    x = await c3('type', { text: 'f', app: fapp }); await sleep(300); ok(!x.r.isError && val(tOf('n')) === `${vA0}f`, `rc4: type with app: typed into A (${JSON.stringify(val(tOf('n')))})`);
    x = await c3('keypress', { key: 'BackSpace' }); await sleep(300); ok(!x.r.isError && val(tOf('n')) === vA0, `rc4: keypress BackSpace with no address AFTER type app: sent, the character is gone again (${JSON.stringify(val(tOf('n')))})`);
    await bring(idB); x = await c3('keypress', { key: 'BackSpace' }); await sleep(300);
    ok(x.r.isError && /^keypress: no_target: the front window of "[^"]+" is not the window you scanned/.test(x.t) && val(tOf('m')) === vB0 && val(tOf('n')) === vA0, `rc4: window B of the same application in front: refused, neither page changed — ${x.t.slice(0, 120)}`);
    await bring(idA); x = await c3('keypress', { key: 'End' }); ok(!x.r.isError, 'rc4: A in front again: allowed');
    // rc5: a small helper window of the SAME application (a page typed '!' opens an 80x40 popup of the same browser process). On X11 the front window is the window that has the keyboard focus (the active window), so a helper that took
    //      the focus IS where the keys would go: the rule refuses (the id differs from the scan's), the keys do not reach the page; once the helper is closed the page is front again and the same call passes. The size rules of the real-window
    //      pick (chooseRealWindow) belong to a platform with layers (macOS); on X11 nothing changed, and this is the proof on a real display. The macOS text-input bubbles (never the key window) are covered by the pure tests and the fake.
    {
      await bring(idA); await c3('scan', { filter: { hasText: 'n=' } }); const winsBefore = new Set(xdo2('search', '--onlyvisible', '--name', '.').split('\n').filter(Boolean));
      x = await c3('type', { text: '!' }); await sleep(1500);
      const newIds = xdo2('search', '--onlyvisible', '--name', '.').split('\n').filter(Boolean).filter(i => !winsBefore.has(i));
      if (!newIds.length) { ok(false, 'rc5: the helper popup did not appear (the page opens it when "!" is typed)'); }
      else {
        const hid = newIds[0]; xdo2('windowsize', hid, '80', '40'); xdo2('windowmove', hid, '1100', '700'); await sleep(500);   // the browser ignores the popup's size in an app window: make it the helper's size
        const geo = xdo2('getwindowgeometry', '--shell', hid); const hw = Number(/WIDTH=(\d+)/.exec(geo)?.[1]), hh = Number(/HEIGHT=(\d+)/.exec(geo)?.[1]);
        ok(hw < 300 && hh < 300, `rc5: a small helper window of the same application is up (${hw}x${hh}), id ${hid}`);
        await bring(hid); ok(front() !== '' && xdo2('getactivewindow') === hid, 'rc5: the helper has the focus (it is the active window)');
        const v0 = val(tOf('n')); x = await c3('keypress', { key: 'BackSpace' }); await sleep(300);
        ok(x.r.isError && /^keypress: no_target: the front window of "[^"]+" is not the window you scanned/.test(x.t) && val(tOf('n')) === v0, `rc5: X11, helper in front: the key is refused (it would go to the helper), the page received nothing — ${x.t.slice(0, 100)}`);
        const rep = JSON.parse((await d3.handle({ action: 'verb_front_report', screenshot: false })).content[0].text);
        ok(rep.resolved?.id === `x11:${hid}` && rep.stack_source?.pick_why !== undefined, `rc5: doctor --front data names the helper as the front window (${rep.resolved?.id}) and carries the pick reason (${rep.stack_source?.pick_why})`);
        xdo2('windowquit', hid); await sleep(1200); await bring(idA);
        x = await c3('keypress', { key: 'BackSpace' }); await sleep(300); ok(!x.r.isError, `rc5: the helper closed, the page in front again: the same key passes — ${x.t.slice(0, 60)}`);
      }
    }
    const lg = fs.readFileSync(path.join(home3, 'desktop-actions.log'), 'utf8'); ok(!/QQQ|BB/.test(lg) && lg.includes('"err_class":"no_target"') && lg.includes('"err_class":"no_target"'), 'audit: the refusals are in the log by length only (no typed text), err_class no_target');
    ok(T.inside(home3) && T.inside(fhome), 'this section wrote only under the temp root (the window manager had its own HOME)');
  }
} finally { stop(); }
ok(T.inside(T.root), `everything this test wrote is under ${T.root}`);
console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);

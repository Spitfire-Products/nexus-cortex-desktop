// test/guards.mjs — rc2 RUNAWAY PROTECTION (field 12-17: an agent looped `key cmd+n` and opened 30+ windows on a person's Mac; the loop survived a kill and a server restart).
// Part A: fake backend + fake clock (window budget, create-repeat, repeat guard, ack, persistence, run-script window limit, shared stop file, panic, ledger + cleanup).
// Part B: the real X11 fixture (Chromium popups opened with ctrl+n): the loop is refused at the budget, cleanup closes only its own windows, and two real server processes from two
// install prefixes both stop on one stop file / `panic`, and a server started afterwards refuses.   Run: node test/guards.mjs   (after npm run build)
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDesktop } from '../dist/desktop.js';
import { GUARD_DEFAULTS, guardLimits, createsWindow, parseWindowRows, newWindows, runPanic, stopFileActive, readLedger, registerServer, isSmallRepeat } from '../dist/guards.js';

let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const tmp = (n = 'g') => fs.mkdtempSync(path.join(os.tmpdir(), `${n}-`));
const T = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
const here = path.dirname(fileURLToPath(import.meta.url));

// ── pure ──
ok(JSON.stringify(guardLimits({})) === JSON.stringify(GUARD_DEFAULTS) && GUARD_DEFAULTS.newPer60 === 5 && GUARD_DEFAULTS.newPerSession === 12 && GUARD_DEFAULTS.createRepeat === 3 && GUARD_DEFAULTS.repeat === 15 && GUARD_DEFAULTS.repeatSmall === 60, 'defaults: 5 new windows / 60 s, 12 / session, create-repeat 3 / 60 s, repeat 15 / 60 s (60 for single characters + arrows)');
ok(guardLimits({ NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S: '9', NEXUS_DESKTOP_MAX_REPEAT: '40', NEXUS_DESKTOP_MAX_CREATE_REPEAT: 'x' }).newPer60 === 9 && guardLimits({ NEXUS_DESKTOP_MAX_REPEAT: '40' }).repeat === 40 && guardLimits({ NEXUS_DESKTOP_MAX_CREATE_REPEAT: 'x' }).createRepeat === 3 && guardLimits({ NEXUS_DESKTOP_MAX_REPEAT: '0' }).repeat === 15, 'levers raise the limits; garbage or 0 keeps the default (there is no silent off)');
ok(JSON.stringify(createsWindow({ action: 'key', text: 'cmd+n' })) === '["key:cmd+n"]' && createsWindow({ action: 'key', text: 'cmd+shift+N ctrl+t' }).length === 2 && createsWindow({ action: 'key', text: 'ctrl+n' }).length === 1 && createsWindow({ action: 'key', text: 'cmd+s' }).length === 0
  && createsWindow({ action: 'launch', app: 'TextEdit' })[0] === 'launch:TextEdit' && createsWindow({ action: 'menu', path: ['File', 'New'] })[0] === 'menu:File>New' && createsWindow({ action: 'menu', path: 'File > New Window' }).length === 1 && createsWindow({ action: 'menu', path: 'File > Save' }).length === 0
  && createsWindow({ action: 'hotkey', name: 'new_tab' }).length === 1 && createsWindow({ action: 'hotkey', name: 'save' }).length === 0, 'window-creating inputs: cmd+n, cmd+t, cmd+shift+n, ctrl+n, launch, File > New, hotkey new / new_tab');
ok(isSmallRepeat({ action: 'type', text: 'a' }) && !isSmallRepeat({ action: 'type', text: 'ab' }) && isSmallRepeat({ action: 'key', text: 'Right' }) && !isSmallRepeat({ action: 'left_click', coordinate: [1, 1] }), 'single characters and arrow keys get the higher repeat limit');
{ const a = parseWindowRows('123456\tFixture App\t0,0 1280x800\n0x1f2\tNotepad\t1,1 2x2\tnotepad\nTextEdit\tUntitled\t1,1 2x2'); ok(a.length === 3 && a[0].id === '123456' && a[1].app === 'notepad' && a[2].id === undefined && a[2].app === 'TextEdit', 'window listings parse (X11 id, Windows id + process, macOS app)');
  ok(newWindows(a, [...a, ...parseWindowRows('TextEdit\tUntitled\t1,1 2x2')]).length === 1 && newWindows(a, a).length === 0 && newWindows(a, a.slice(1)).length === 0, 'new windows = the multiset difference (a second "Untitled" of the same app counts)'); }

// ── fake backend with a window list ──
function fake(env = {}, opts = {}) {
  const st = { rows: [{ id: '1000', title: 'Notes', app: 'App' }], keys: [], clicks: [], closed: [], next: 2000, clock: 1_000_000, cur: { x: 500, y: 500 } };
  for (const k of Object.keys(process.env)) if (/^NEXUS_DESKTOP_MAX_/.test(k)) delete process.env[k];
  Object.assign(process.env, env);
  const b = { name: 'fake', size: async () => ({ w: 1280, h: 800 }), capture: async (w, h) => Buffer.from(`p${w}x${h}`), move: async p => { st.cur = p; }, click: async p => { st.cur = p; st.clicks.push(p); }, drag: async () => {}, scroll: async () => {}, type: async () => {},
    key: async k => { st.keys.push(k); if (/^(cmd|ctrl)\+(shift\+)?[nt]$/i.test(k)) st.rows.push({ id: String(st.next++), title: `New ${st.next}`, app: 'App' }); }, cursor: async () => st.cur,
    launch: async a => { st.rows.push({ id: String(st.next++), title: `Launched ${a}`, app: a }); }, windows: async () => st.rows.map(r => `${r.id}\t${r.title}\t0,0 1x1`).join('\n'), focus: async () => {},
    closeWindow: async w => { st.closed.push(w.id); st.rows = st.rows.filter(r => r.id !== w.id); }, ...opts.backend };
  const shared = opts.shared ?? path.join(tmp('gs'), 'DESKTOP_STOP');
  const d = createDesktop({ mode: 'real', home: opts.home ?? tmp('gh'), backend: b, maxWidth: 1280, sharedStopFile: shared, now: () => st.clock, apps: ['TextEdit', 'Notes'] });
  for (const k of Object.keys(env)) delete process.env[k];
  return { d, st, shared };
}
const H = (d, a) => d.handle({ screenshot: false, allow_front_change: true, ...a });

// repeat guard
{ const { d, st } = fake(); let r; for (let i = 0; i < 15; i++) r = await H(d, { action: 'left_click', coordinate: [10, 10] });
  ok(!r.isError && st.clicks.length === 15, 'repeat guard: 15 identical clicks in 60 s are allowed');
  r = await H(d, { action: 'left_click', coordinate: [10, 10] }); ok(r.isError && /identical action left_click was already sent 15 times/.test(T(r)) && /NEXUS_DESKTOP_MAX_REPEAT/.test(T(r)) && /ONE run script/.test(T(r)) && st.clicks.length === 15, 'repeat guard: the 16th is refused, nothing sent, the message names the lever and says "ONE run script"');
  r = await H(d, { action: 'left_click', coordinate: [11, 10] }); ok(!r.isError, 'repeat guard: a different argument is a different action');
  st.clock += 61_000; r = await H(d, { action: 'left_click', coordinate: [10, 10] }); ok(!r.isError, 'repeat guard: allowed again after 60 s');
  ok(JSON.parse(fs.readFileSync(d.logFile, 'utf8').trim().split('\n').find(l => /"err_class":"runaway"/.test(l))).err_class === 'runaway', 'repeat guard: refusals are audited as err_class runaway'); }
{ const { d, st } = fake(); let n = 0; for (let i = 0; i < 60; i++) if (!(await H(d, { action: 'key', text: 'Right' })).isError) n++; const r = await H(d, { action: 'key', text: 'Right' });
  ok(n === 60 && r.isError && /MAX_REPEAT_SMALL/.test(T(r)), 'repeat guard: arrow keys have the higher limit (60), then the same refusal'); void st; }
{ const { d } = fake({ NEXUS_DESKTOP_MAX_REPEAT: '40' }); let n = 0; for (let i = 0; i < 40; i++) if (!(await H(d, { action: 'left_click', coordinate: [5, 5] })).isError) n++; ok(n === 40 && (await H(d, { action: 'left_click', coordinate: [5, 5] })).isError, 'lever: NEXUS_DESKTOP_MAX_REPEAT=40 raises the repeat limit'); }
// create repeat
{ const { d, st } = fake(); const rs = []; for (let i = 0; i < 4; i++) rs.push(await H(d, { action: 'key', text: 'cmd+n' }));
  ok(rs.slice(0, 3).every(r => !r.isError) && rs[3].isError && /"key:cmd\+n" was already used 3 times/.test(T(rs[3])) && /NEXUS_DESKTOP_MAX_CREATE_REPEAT/.test(T(rs[3])) && st.keys.length === 3, 'create repeat: the SAME window-creating input a 4th time within 60 s is refused outright, nothing sent, lever named');
  const { d: dl } = fake({ NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S: '20' }); const ls = []; for (let i = 0; i < 4; i++) ls.push(await H(dl, { action: 'launch', app: 'TextEdit' }));
  ok(ls.slice(0, 3).every(r => !r.isError) && ls[3].isError && /launch:TextEdit/.test(T(ls[3])), 'create repeat: launch APP counts too (a 4th launch of the same app in 60 s is refused)');
  const m = []; for (let i = 0; i < 4; i++) m.push(await H(d, { action: 'menu', path: 'File > New' })); void m; }
// window budget: 6 distinct creators > 5 new windows in 60 s
{ const { d, st } = fake(); const combos = ['cmd+n', 'cmd+t', 'cmd+shift+n', 'ctrl+n', 'ctrl+t', 'ctrl+shift+n']; let last;
  for (const c of combos.slice(0, 5)) { last = await H(d, { action: 'key', text: c }); }
  ok(!last.isError && !/runaway guard/.test(T(last)) && st.rows.length === 6, 'window budget: 5 new windows in 60 s are within the budget');
  last = await H(d, { action: 'key', text: combos[5] }); ok(!last.isError && /runaway guard: 6 new windows appeared in the last 60 s \(limit 5/.test(T(last)), 'window budget: the 6th observed window trips the guard and the result says so');
  const r = await H(d, { action: 'left_click', coordinate: [1, 1] }); ok(r.isError && /^desktop left_click failed: runaway guard/.test(T(r)) && /ack_runaway/.test(T(r)) && /cleanup --dry-run/.test(T(r)) && /NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S/.test(T(r)) && st.clicks.length === 0, 'tripped: EVERY further action (a plain click) is refused, nothing sent, the message names ack_runaway, cleanup and the levers');
  ok(!(await d.handle({ action: 'screenshot' })).isError && !(await d.handle({ action: 'info' })).isError, 'tripped: read-only actions (screenshot, info) still work');
  const info = JSON.parse((await d.handle({ action: 'info' })).content[0].text); ok(info.runaway_guard.tripped && info.runaway_guard.limits.newPer60 === 5, 'info reports the guard state and its limits');
  let a = await d.handle({ action: 'ack_runaway' }); ok(a.isError && /needs a reason/.test(T(a)), 'ack_runaway: refused without a reason');
  a = await d.handle({ action: 'ack_runaway', reason: 'ok' }); ok(a.isError, 'ack_runaway: refused with a one-word reason');
  a = await d.handle({ action: 'ack_runaway', reason: 'I closed the extra windows with cleanup; one more is needed' }); ok(!a.isError && /acknowledged/.test(T(a)), 'ack_runaway: a stated reason clears the trip');
  ok(!(await H(d, { action: 'left_click', coordinate: [1, 1] })).isError, 'after the acknowledgement actions run again');
  ok(/ack_runaway/.test(fs.readFileSync(d.logFile, 'utf8')) && /I closed the extra windows/.test(fs.readFileSync(d.logFile, 'utf8')), 'the acknowledgement and its reason are in the audit log'); }
// ack rate limit + persistence + session budget
{ const { d, st, shared } = fake({ NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S: '1' }); await H(d, { action: 'key', text: 'cmd+n' }); const t1 = await H(d, { action: 'key', text: 'cmd+t' }); ok(/runaway guard/.test(T(t1)), 'lever: NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S=1 trips on the second window');
  const homeB = tmp('gh'); const dB = createDesktop({ mode: 'real', home: homeB, backend: { name: 'fake', size: async () => ({ w: 1280, h: 800 }), capture: async () => Buffer.from('p'), move: async () => {}, click: async () => {}, drag: async () => {}, scroll: async () => {}, type: async () => {}, key: async () => {}, cursor: async () => ({ x: 5, y: 5 }), launch: async () => {}, windows: async () => '', focus: async () => {} }, maxWidth: 1280, sharedStopFile: shared });
  const rr = await dB.handle({ action: 'left_click', coordinate: [1, 1], screenshot: false }); ok(rr.isError && /runaway guard/.test(T(rr)), 'persistence: a NEW server (another home) started after the trip is tripped too: a restart does not bypass the guard');
  let a = await d.handle({ action: 'ack_runaway', reason: 'first acknowledgement, windows closed' }); ok(!a.isError, 'ack #1 works');
  st.clock += 1000; await H(d, { action: 'key', text: 'ctrl+n' }); const t2 = await H(d, { action: 'key', text: 'ctrl+t' }); ok(/runaway guard/.test(T(t2)), 'tripped again');
  a = await d.handle({ action: 'ack_runaway', reason: 'second acknowledgement right away' }); ok(a.isError && /once per 5 minutes/.test(T(a)), 'ack_runaway is rate-limited: a second one within 5 minutes is refused');
  st.clock += 301_000; a = await d.handle({ action: 'ack_runaway', reason: 'second acknowledgement after 5 minutes' }); ok(!a.isError, 'ack_runaway works again after 5 minutes'); }
{ const { d, st } = fake(); const combos = ['cmd+n', 'cmd+t', 'cmd+shift+n', 'ctrl+n', 'ctrl+t', 'ctrl+shift+n']; let tripped = null;
  for (let i = 0; i < 14 && !tripped; i++) { st.clock += 61_000; const r = await H(d, { action: 'key', text: combos[i % 6] }); if (/runaway guard/.test(T(r))) tripped = { i, text: T(r) }; }
  ok(tripped && tripped.i === 12 && /13 new windows appeared in this session \(limit 12/.test(tripped.text), `session budget: slow creation (61 s apart, never 5 per minute) still trips on the 13th window of the session (${tripped?.i})`); }
// run scripts
{ const { d, st } = fake(); let r = await d.handle({ action: 'run', screenshot: false, script: 'key cmd+n\nkey cmd+t\nkey ctrl+n\nkey ctrl+t' });
  ok(r.isError && /would create 4 windows \(more than 3\)/.test(T(r)) && /NOTHING was run/.test(T(r)) && st.keys.length === 0 && /NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS/.test(T(r)), 'run: a script that would create more than 3 windows is rejected at compile time, nothing runs, the lever is named');
  r = await d.handle({ action: 'run', screenshot: false, script: 'key cmd+n\nkey cmd+t\nkey ctrl+n' }); ok(!r.isError && st.keys.length === 3, 'run: a script with 3 window-creating steps runs');
  const { d: d2, st: st2 } = fake({ NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS: '5' }); r = await d2.handle({ action: 'run', screenshot: false, script: 'key cmd+n\nkey cmd+t\nkey ctrl+n\nkey ctrl+t' }); ok(!r.isError && st2.keys.length === 4, 'lever: NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS=5');
  const { d: d3, st: st3 } = fake(); const script = Array.from({ length: 30 }, () => 'click 10,10').join('\n'); r = await d3.handle({ action: 'run', screenshot: false, script }); ok(!r.isError && st3.clicks.length === 30, 'run: 30 identical clicks inside ONE script are fine (the loop belongs in a script)');
  const rs = []; for (let i = 0; i < 16; i++) rs.push(await d3.handle({ action: 'run', screenshot: false, script: 'click 99,99' })); ok(rs[15].isError && /runaway guard/.test(T(rs[15])), 'run: the same script called 16 times in 60 s is a repeated identical action'); }
// shared stop file
{ const shared = path.join(tmp('gs'), 'DESKTOP_STOP'); const a = fake({}, { shared, home: tmp('prefixA') }), b = fake({}, { shared, home: tmp('prefixB') });
  ok(!(await H(a.d, { action: 'left_click', coordinate: [1, 1] })).isError && !(await H(b.d, { action: 'left_click', coordinate: [1, 1] })).isError, 'stop file: two servers with different homes both run while there is no stop file');
  fs.writeFileSync(shared, 'panic test\n');
  const ra = await H(a.d, { action: 'left_click', coordinate: [2, 2] }), rb = await H(b.d, { action: 'left_click', coordinate: [2, 2] }); ok(ra.isError && rb.isError && /STOPPED/.test(T(ra)) && /STOPPED/.test(T(rb)) && a.st.clicks.length === 1 && b.st.clicks.length === 1, 'stop file: ONE per-user file stops BOTH servers (different homes), nothing sent');
  const c = fake({}, { shared, home: tmp('prefixC') }); const rc = await H(c.d, { action: 'left_click', coordinate: [3, 3] }); ok(rc.isError && /STOPPED/.test(T(rc)) && c.st.clicks.length === 0, 'stop file: a server STARTED while the file exists refuses to act (a restart does not bypass it)');
  const info = JSON.parse((await c.d.handle({ action: 'info' })).content[0].text); ok(info.stopped === true && info.shared_stop_file === shared && info.stop_file.includes('prefixC'), 'info: stopped, the shared stop file path and the per-home one are reported');
  fs.rmSync(shared); const c2 = fake({}, { shared, home: tmp('prefixD') }); ok(!(await H(c2.d, { action: 'left_click', coordinate: [3, 3] })).isError, 'stop file: a person deleting it lets a new server run again');
  fs.writeFileSync(shared, `panic\nexpires=${new Date(Date.now() - 1000).toISOString()}\n`); ok(!stopFileActive(shared) && !fs.existsSync(shared), 'stop file: a time-boxed file (panic --for N) lapses and is removed'); }
{ const shared = path.join(tmp('gs'), 'DESKTOP_STOP'); const a = fake({}, { shared, home: tmp('pa'), backend: { cursor: async () => ({ x: 0, y: 0 }) } });
  const r = await H(a.d, { action: 'left_click', coordinate: [2, 2] }); ok(r.isError && /FAILSAFE/.test(T(r)) && fs.existsSync(shared) && fs.existsSync(a.d.stopFile), 'a failsafe trip writes the SHARED stop file and the per-home one'); }
// panic
{ const shared = path.join(tmp('gs'), 'DESKTOP_STOP'); const dir = path.join(path.dirname(shared), 'desktop-servers'); fs.mkdirSync(dir, { recursive: true });
  const entries = { 111: { startId: 'ticks:5' }, 222: { startId: 'ticks:7' }, 333: { startId: 'ticks:9' } };
  for (const [pid, e] of Object.entries(entries)) fs.writeFileSync(path.join(dir, `${pid}.json`), JSON.stringify({ pid: Number(pid), startId: e.startId, version: '0.14.0', home: `/h/${pid}`, script: '/x/server.js', started: 'now' }));
  const alive = new Set([111, 222, 333, 444, 555]); const killed = []; const sig0 = [];
  const out = []; const code = await runPanic(['--for', '30'], { sharedStop: shared, extraStopFiles: [path.join(tmp('hh'), 'DESKTOP_STOP')], selfPid: 333, out: s => out.push(s), sleep: async () => {},
    kill: (pid, sig) => { if (sig === 0) { sig0.push(pid); if (!alive.has(pid)) throw new Error('ESRCH'); return; } killed.push([pid, sig]); alive.delete(pid); },
    startId: pid => ({ 111: 'ticks:5', 222: 'ticks:REUSED' }[pid] ?? null), psList: () => [{ pid: 444, command: 'node /opt/old/node_modules/@nexus-cortex/desktop/dist/server.js' }, { pid: 555, command: 'node /somewhere/else/my-app.js nexus-desktop' }, { pid: 333, command: 'node /x/@nexus-cortex/desktop/dist/server.js' }] });
  const txt = out.join('\n'); ok(code === 0 && killed.length === 1 && killed[0][0] === 111 && /stopped desktop server pid 111/.test(txt), 'panic: stops the registered server whose pid AND start time match');
  ok(/pid 222: NOT stopped - a different process now has this pid/.test(txt) && !killed.some(k => k[0] === 222), 'panic: a reused pid (different start time) is NOT killed');
  ok(!killed.some(k => k[0] === 333), 'panic: never kills itself');
  ok(/unregistered desktop server \(older version\) pid 444/.test(txt) && !/pid 555/.test(txt) && !killed.some(k => k[0] === 444), 'panic: an unregistered older server is LISTED by its exact script path, not killed without --kill-legacy; a process that merely mentions the name is not even listed');
  ok(fs.existsSync(shared) && /expires=/.test(fs.readFileSync(shared, 'utf8')) && /time-boxed/.test(txt), 'panic --for 30: the stop file is written with an expiry');
  out.length = 0; const k2 = []; await runPanic(['--kill-legacy'], { sharedStop: shared, selfPid: 1, out: s => out.push(s), sleep: async () => {}, kill: (pid, sig) => { if (sig !== 0) k2.push(pid); else if (pid === 444 && false) throw new Error('x'); }, startId: () => null, psList: () => [{ pid: 444, command: 'node /opt/old/node_modules/@nexus-cortex/desktop/dist/server.js' }] });
  ok(k2.includes(444), 'panic --kill-legacy stops the unregistered older server'); void sig0;
  const sh2 = path.join(tmp('gs'), 'DESKTOP_STOP'); const off = registerServer(sh2, { version: '0.14.0', home: '/h', script: '/s' }); const reg = JSON.parse(fs.readFileSync(path.join(path.dirname(sh2), 'desktop-servers', `${process.pid}.json`), 'utf8')); ok(reg.pid === process.pid && !!reg.startId, 'a server registers pid + start identity'); off(); ok(!fs.existsSync(path.join(path.dirname(sh2), 'desktop-servers', `${process.pid}.json`)), '... and unregisters'); }
// ledger + cleanup (fake)
{ const { d, st } = fake(); await H(d, { action: 'key', text: 'cmd+n' }); await H(d, { action: 'key', text: 'cmd+t' }); st.rows.push({ id: '9000', title: 'Somebody else', app: 'Other' });   // a window the user opened
  const led = readLedger(d.logFile.replace(/desktop-actions\.log$/, '')); ok(led.length === 2 && led.every(r => r.action === 'key'), `ledger: every window this server caused is recorded (${led.length})`);
  const rows = fs.readFileSync(d.logFile, 'utf8'); ok((rows.match(/"action":"window_created"/g) ?? []).length === 2, 'ledger: the audit has a window_created row for each');
  let r = await d.handle({ action: 'cleanup', op: 'list' }); ok(!r.isError && /2 window\(s\) this server opened/.test(T(r)) && !/Somebody else/.test(T(r)) && st.closed.length === 0, 'cleanup list: exactly the windows this server opened, never others, closes nothing');
  r = await d.handle({ action: 'cleanup', op: 'close' }); ok(!r.isError && st.closed.length === 2 && !st.closed.includes('9000') && st.rows.some(x => x.id === '9000') && st.rows.some(x => x.id === '1000'), 'cleanup close: closes exactly those two; the user\'s window and the pre-existing one are untouched');
  r = await d.handle({ action: 'cleanup', op: 'close' }); ok(/closed 0 of 0/.test(T(r)) && st.closed.length === 2, 'cleanup close again: nothing left to close');
  r = await d.handle({ action: 'cleanup', op: 'register', app: 'App', title: 'Notes' }); ok(!r.isError, 'cleanup register: a caller that opened a window itself can put it in the ledger'); }
{ const { d, st } = fake(); const old = st.rows.length; for (let i = 0; i < 9; i++) { await H(d, { action: 'left_click', coordinate: [60 + i * 10, 80] }); if (i === 4) st.rows.push({ id: '7777', title: 'appeared on its own', app: 'X' }); }
  ok(readLedger(d.logFile.replace(/desktop-actions\.log$/, '')).length === 0 && /window_appeared/.test(fs.readFileSync(d.logFile, 'utf8')), 'a window that appeared on its own (noticed at the periodic check) is audited but NOT in the cleanup ledger'); void old; }

// ── Part B: the real X11 fixture ──
const onPath = b => (process.env.PATH ?? '').split(':').some(d => { try { fs.accessSync(path.join(d, b), fs.constants.X_OK); return true; } catch { return false; } });
const { startFixture, findChromium, GEOM } = await import('./speed/fixture.mjs');
if (['Xvfb', 'xdotool', 'import'].every(onPath) && findChromium()) {
  const fx = await startFixture({ display: ':130' });
  const wins = () => execFileSync('xdotool', ['search', '--onlyvisible', '--name', '.'], { env: { ...process.env, DISPLAY: ':130' } }).toString().trim().split('\n').filter(Boolean).map(id => ({ id, name: execFileSync('xdotool', ['getwindowname', id], { env: { ...process.env, DISPLAY: ':130' } }).toString().trim() }));
  let base = new Set(); const kids = () => wins().filter(w => !base.has(w.id));
  try {
    await fx.reset(); base = new Set(wins().map(w => w.id)); const shared = path.join(tmp('gs'), 'DESKTOP_STOP');
    for (const k of Object.keys(process.env)) if (/^NEXUS_DESKTOP_MAX_/.test(k)) delete process.env[k];
    let d = createDesktop({ ...fx.desktopOptions, home: tmp('x'), sharedStopFile: shared, apps: [] });
    await d.handle({ action: 'left_click', coordinate: GEOM.textarea, screenshot: false });
    const rs = []; for (let i = 0; i < 4; i++) { rs.push(await d.handle({ action: 'key', text: 'ctrl+n', screenshot: false, app: 'chrom' })); await new Promise(r => setTimeout(r, 700)); }
    ok(rs.slice(0, 3).every(r => !r.isError) && rs[3].isError && /runaway guard/.test(T(rs[3])) && kids().length === 3, `X11: a loop of ctrl+n is refused on the 4th (${kids().length} new windows on the display, ${fx.of('child').length} popups the page opened)`);
    ok(kids().length === 3, `X11: exactly three new windows exist (${kids().map(k => k.name).join(', ')})`);
    let r = await d.handle({ action: 'cleanup', op: 'list' }); ok(!r.isError && /3 window\(s\) this server opened/.test(T(r)) && !/Fixture App/.test(T(r)), `X11 cleanup list: exactly the 3 popups, not the application windows (${T(r).split('\n')[0]})`);
    const mainBefore = [...base].sort().join();
    r = await d.handle({ action: 'cleanup', op: 'close' }); await new Promise(r2 => setTimeout(r2, 600));
    ok(!r.isError && kids().length === 0 && [...base].every(id => wins().some(w => w.id === id)), `X11 cleanup close: the popups are gone, every other window is untouched (${T(r).split('\n')[0]})`);
    await d.close();
    // window budget through observation, with a lowered lever
    await fx.reset(); base = new Set(wins().map(w => w.id)); process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S = '1'; process.env.NEXUS_DESKTOP_MAX_CREATE_REPEAT = '9';
    d = createDesktop({ ...fx.desktopOptions, home: tmp('x'), sharedStopFile: path.join(tmp('gs'), 'DESKTOP_STOP'), apps: [] }); delete process.env.NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S; delete process.env.NEXUS_DESKTOP_MAX_CREATE_REPEAT;
    await d.handle({ action: 'left_click', coordinate: GEOM.textarea, screenshot: false }); let trip = '';
    for (const k of ['ctrl+n', 'ctrl+t', 'ctrl+shift+n']) { const rr = await d.handle({ action: 'key', text: k, screenshot: false, app: 'chrom' }); trip = T(rr); await new Promise(x => setTimeout(x, 700)); if (/runaway guard/.test(trip)) break; }
    for (let i = 0; i < 8 && !/runaway guard/.test(trip); i++) { await new Promise(x => setTimeout(x, 400)); trip = T(await d.handle({ action: 'mouse_move', coordinate: [300 + i * 7, 300], screenshot: false })); }   // a slow window (a private-browsing window) is caught by the next action's observation
    ok(/runaway guard: [2-4] new windows appeared in the last 60 s \(limit 1/.test(trip), `X11: the window budget is enforced from what is OBSERVED on the display (${trip.includes('runaway') ? trip.slice(trip.indexOf('runaway'), trip.indexOf('runaway') + 80) : 'no trip; last result: ' + trip.slice(0, 160)})`);
    r = await d.handle({ action: 'left_click', coordinate: GEOM.button(0), screenshot: false }); ok(r.isError && /runaway guard/.test(T(r)), 'X11: after the trip a plain click is refused');
    await d.handle({ action: 'cleanup', op: 'close' }); await d.close();

    // two REAL server processes from two install prefixes, one stop file, then a third started afterwards
    const nm = path.dirname(path.dirname(createRequire(import.meta.url).resolve('zod/package.json')));
    const mkPrefix = n => { const p = tmp(`prefix${n}`); fs.cpSync(path.join(here, '../dist'), path.join(p, 'dist'), { recursive: true }); fs.copyFileSync(path.join(here, '../package.json'), path.join(p, 'package.json')); fs.symlinkSync(nm, path.join(p, 'node_modules')); return p; };
    const stopDir = tmp('stop'); const stop = path.join(stopDir, 'DESKTOP_STOP'); const procs = [];
    const env = (home) => ({ ...process.env, HOME: tmp('fakehome'), NEXUS_DESKTOP: 'virtual', NEXUS_BROWSER_DESKTOP_DISPLAY: ':130', NEXUS_BROWSER_HOME: home, NEXUS_DESKTOP_STOP_FILE: stop, NEXUS_DESKTOP_UNATTENDED: '1' });
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'); const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    const start = async (n) => { const p = mkPrefix(n); const c = new Client({ name: 't', version: '1' }); const tr = new StdioClientTransport({ command: process.execPath, args: [path.join(p, 'dist/server.js')], env: env(tmp(`home${n}`)), stderr: 'ignore' }); await c.connect(tr); const pid = tr.pid; procs.push({ c, pid, tr }); return { c, pid }; };
    const call = async (c, a) => { const r = await c.callTool({ name: 'desktop', arguments: { screenshot: false, allow_front_change: true, ...a } }); return r; };
    const A = await start('A'), B = await start('B');
    const okA = await call(A.c, { action: 'mouse_move', coordinate: [300, 300] }), okB = await call(B.c, { action: 'mouse_move', coordinate: [310, 300] });
    ok(!okA.isError && !okB.isError, 'two real servers from two install prefixes (own copies of dist, own homes) both act while no stop file exists');
    await new Promise(r2 => setTimeout(r2, 500)); const regs = fs.existsSync(path.join(stopDir, 'desktop-servers')) ? fs.readdirSync(path.join(stopDir, 'desktop-servers')) : [];
    ok(regs.includes(`${A.pid}.json`) && regs.includes(`${B.pid}.json`), `both servers registered themselves (${regs.join(', ')})`);
    fs.writeFileSync(stop, 'stop test\n'); const sA = await call(A.c, { action: 'mouse_move', coordinate: [320, 300] }), sB = await call(B.c, { action: 'mouse_move', coordinate: [330, 300] });
    ok(sA.isError && sB.isError && /STOPPED/.test(JSON.stringify(sA.content)) && /STOPPED/.test(JSON.stringify(sB.content)), 'ONE stop file stops both real servers (different prefixes, different homes)');
    const C = await start('C'); const sC = await call(C.c, { action: 'mouse_move', coordinate: [340, 300] }); ok(sC.isError && /STOPPED/.test(JSON.stringify(sC.content)), 'a server STARTED after the stop file was written refuses too');
    fs.rmSync(stop); fs.rmSync(path.join(stopDir, 'desktop-servers'), { recursive: true, force: true });
    for (const p of procs) { try { await p.c.close(); } catch { /* gone */ } }
    // panic kills real processes by identity
    const D = await start('D'), E = await start('E'); await new Promise(r2 => setTimeout(r2, 500)); const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const pr = spawn(process.execPath, [path.join(mkPrefix('P'), 'dist/server.js'), 'panic', '--for', '5'], { env: env(tmp('homeP')), stdio: ['ignore', 'pipe', 'pipe'] }); let pout = ''; pr.stdout.on('data', x => { pout += x; }); await new Promise(r2 => pr.on('exit', r2));
    await new Promise(r2 => setTimeout(r2, 700));
    ok(!alive(D.pid) && !alive(E.pid) && /stopped desktop server pid/.test(pout) && fs.existsSync(stop), `nexus-desktop panic stops both real servers by identity and writes the stop file (${pout.split('\n').filter(l => /stopped|stop file/.test(l)).slice(0, 3).join(' | ')})`);
    for (const p of procs) { try { p.tr.close?.(); } catch { /* gone */ } }
  } finally { await fx.stop(); }
} else console.log('SKIP guards on the X11 fixture (needs Xvfb, xdotool, ImageMagick, Chromium)');

console.log(fail ? `\n${fail} FAILED` : '\nall passed'); process.exit(fail ? 1 : 0);

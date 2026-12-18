// test/program.mjs — the pure 0.14 modules: the script verbs (wait_change / wait_until / if / scan / press / set_value / shot / return), the compiler, the step interpreter
// (fake IO, fake clock), the adaptive settle, the typed act / observe shapes, the xwd hash and the X11 typing delay. No screen, no process, no network.
// Run: node test/program.mjs   (after npm run build)
import { parseLine, parseCond, tokens, validateScript } from '../dist/desktop-script.js';
import { compileProgram, runProgram, windowMatch } from '../dist/program.js';
import { adaptiveSettle, settleConfig, waitForChange, SETTLE_DEFAULTS } from '../dist/settle.js';
import { toRequest, fromRequest } from '../dist/act.js';
import { stateDelta, toDesktopState, regionId } from '../dist/observe.js';
import { xwdHash, x11TypeDelay, createDesktop } from '../dist/desktop.js';
import { WINDOWS_NOT_PERMITTED as DIST_NOT_PERMITTED, SETUP_COMMAND, writeRecord } from '../dist/permissions.js';
import { parseHidIdle, makeActivityGuard, median as med2, table as tbl, classifyWindows, countTitled, defaultHomeDir, seedPermissionRecord, NOT_STARTED_MESSAGE, WINDOWS_NOT_PERMITTED as LIB_NOT_PERMITTED } from './field-mac-lib.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(String(e.message)); } };

// ── script verbs ──
ok(parseLine('wait 250ms', 1).action.duration === 0.25 && parseLine('wait 2', 1).action.duration === 2, 'wait 250ms is sub-second; a bare number stays seconds');
{ const s = parseLine('wait_change region=10,20,300,400 timeout=1500', 2); ok(s.kind === 'wait_change' && JSON.stringify(s.region) === '[10,20,300,400]' && s.timeoutMs === 1500, 'wait_change region + timeout');
  ok(parseLine('wait_change', 3).timeoutMs === 5000 && parseLine('wait_change', 3).region === undefined, 'wait_change defaults: whole screen, 5000 ms');
  ok(throws(() => parseLine('wait_change region=10,20,5,5', 4), /X2 > X1/), 'wait_change rejects an inverted region');
  const w = parseLine('wait_until window Save As timeout=3000', 5); ok(w.kind === 'wait_until' && w.cond.kind === 'window' && w.cond.pattern === 'Save As' && w.timeoutMs === 3000, 'wait_until window REGEX timeout=');
  ok(parseLine('wait_until no_window ^Save', 6).timeoutMs === 10000, 'wait_until default timeout 10000 ms'); }
ok(parseCond('element Button "Save"', 1).role === 'Button' && parseCond('element Button "Save"', 1).label === 'Save' && parseCond('enabled "OK"', 1).role === undefined && parseCond('enabled "OK"', 1).label === 'OK', 'conditions: element ROLE "LABEL" / enabled "LABEL"');
ok(parseCond('changed region=0,0,10,10', 1).region.length === 4 && parseCond('front Notepad', 1).kind === 'front' && parseCond('title ^Untitled', 1).pattern === '^Untitled', 'conditions: changed / front / title');
ok(throws(() => parseCond('sparkly x', 1), /unknown condition/), 'unknown condition names the choices');
ok(parseLine('if title Save', 1).kind === 'if' && parseLine('else', 1).kind === 'else' && parseLine('end', 1).kind === 'end', 'if / else / end');
ok(parseLine('return region 1,2,30,40', 1).region[3] === 40 && parseLine('return none', 1).mode === 'none' && throws(() => parseLine('return sideways', 1), /return none/), 'return none | full | text | region');
{ const sc = parseLine('scan app=Notepad window="Untitled - Notepad" text=Save interactive limit=40', 1).action; ok(sc.action === 'scan' && sc.app === 'Notepad' && sc.window === 'Untitled - Notepad' && sc.filter.hasText === 'Save' && sc.filter.interactive === true && sc.limit === 40, 'scan options (quoted values)');
  ok(parseLine('press e12', 1).action.ref === 'e12' && parseLine('press Button "Save as"', 1).action.role === 'Button' && parseLine('press Button "Save as"', 1).action.label === 'Save as' && parseLine('press "OK"', 1).action.label === 'OK', 'press REF | ROLE "LABEL" | "LABEL"');
  const sv = parseLine('set_value Edit "File name" -- out.csv', 1).action; ok(sv.action === 'set_value' && sv.role === 'Edit' && sv.label === 'File name' && sv.text === 'out.csv' && parseLine('set_value g3 -- x', 1).action.ref === 'g3', 'set_value target -- TEXT');
  const sh = parseLine('shot region=0,0,100,50 scale=0.5', 1).action; ok(sh.action === 'shot' && sh.scale === 0.5 && sh.region[2] === 100 && throws(() => parseLine('shot scale=9', 1), /scale/), 'shot region + scale'); }
ok(JSON.stringify(tokens('a "b c" d="e f" "" g')) === JSON.stringify(['a', 'b c', 'd=e f', '', 'g']), 'quote-aware tokens');

// ── validate (up front) ──
{ const v = validateScript('if window Save\nclick 1,1\nelse\nclick 2,2\nend\nreturn none', { platform: 'win', macos: false, screen: { width: 1280, height: 800 } });
  ok(v.ok && v.steps >= 5, 'validate: a one-level if/else/end is fine');
  const bad = validateScript('if window a\nif window b\nend\nend\nelse\nreturn text\nif title x\nclick 1,1', { platform: 'win', macos: false });
  const msgs = bad.issues.map(i => i.msg).join(' | '); ok(!bad.ok && /one level only/.test(msgs) && /else without/.test(msgs) && /without a matching end/.test(msgs), `validate: nesting / stray else / unclosed if (${msgs.slice(0, 120)})`);
  ok(validateScript('wait_until window (', { platform: 'win', macos: false }).issues.some(i => /valid regex/.test(i.msg)), 'validate: a bad regex in a condition');
  ok(validateScript('scan\npress "OK"\nwait_until element "OK"', { platform: 'win', macos: false, elements: false }).issues.filter(i => /accessibility/.test(i.msg)).length === 3, 'validate: element verbs refused where the backend has no accessibility (X11)');
  ok(validateScript('wait_change region=0,0,5000,5000', { platform: 'win', macos: false, screen: { width: 1280, height: 800 } }).issues.some(i => i.level === 'warn'), 'validate: a region outside the screenshot is a warning');
  ok(validateScript('if front x\nreturn none\nend', { platform: 'win', macos: false }).issues.some(i => /top level/.test(i.msg)), 'validate: return inside if'); }

// ── compile ──
{ const macros = { m1: { script: 'click 5,5\nif window X\nkey a\nend' }, m2: { script: 'key z' } };
  const rm = n => macros[n] ?? null;
  const p = compileProgram('set who Ada\ntype -- ${who}\nif window Dlg\n  click 1,2\nelse\n  key Escape\nend\nmacro m2\nwait_window Done 2\nreturn region 0,0,10,10', { readMacro: rm });
  ok(p.errors.length === 0 && p.steps.length === 4 && p.ret.mode === 'region', `compile: set + ${'${var}'} + if/else + macro + wait_window → ${p.steps.map(s => s.kind).join(',')}`);
  const t = p.steps[0]; ok(t.kind === 'act' && t.req.kind === 'type' && t.req.text === 'Ada' && t.display === 'type (3 chars)', 'compile: typed text is substituted and never shown in the display');
  ok(p.steps[1].kind === 'if' && p.steps[1].then.length === 1 && p.steps[1].else.length === 1 && p.steps[3].kind === 'wait_until' && p.steps[3].cond.kind === 'window' && p.steps[3].timeoutMs === 2000, 'compile: branches + wait_window becomes wait_until window');
  const e = compileProgram('click 1,1\nfrobnicate\nif window a\nif window b\nend\nwait_until nonsense x\nmacro nope', { readMacro: rm });
  ok(e.errors.length >= 4 && e.errors.every(x => x.label && x.message), `compile: EVERY error is collected, none thrown (${e.errors.map(x => x.label).join(' ')})`);
  const n = compileProgram('if window a\nmacro m1\nend', { readMacro: rm }); ok(n.errors.some(x => /one level/.test(x.message)), 'compile: a macro with its own if inside an if is the second level'); }

// ── the interpreter, fake IO + fake clock ──
function fakeIO(o = {}) {
  let t = 0; const log = [], hashes = o.hashes ?? (() => 'h'); const io = {
    log, get t() { return t; },
    async act(step) { log.push(`act:${step.action}:${step.label}`); if (o.failOn === step.label) throw new Error('boom'); t += o.actMs ?? 10; return { text: step.action === 'scan' ? 'scan text' : undefined, frames: o.frames?.(step) ?? [] }; },
    async front() { return o.front ?? { app: 'App', window: 'Win' }; },
    async windows() { return o.windows ? o.windows(t) : ''; },
    async element(c) { return o.element === undefined ? null : o.element(c, t); },
    async hash(r) { log.push(`hash:${r ? r.join(',') : 'full'}`); return hashes(t, r); },
    async observe(mode, region) { log.push(`observe:${mode}`); return { text: `obs ${mode}`, ...(mode === 'full' || mode === 'region' ? { frame: { png: Buffer.from('x'), width: 1, height: 1 } } : {}) }; },
    async sleep(ms) { t += ms; }, now: () => t,
  }; return io; }
{ const io = fakeIO({ windows: t => (t >= 200 ? 'Save As dialog' : '') });
  const r = await runProgram(compileProgram('click 1,1\nwait_until window Save timeout=1000\nkey Return\nreturn text'), io);
  ok(r.ok && r.steps.length === 3 && r.steps[1].kind === 'wait_until' && r.steps[1].ms >= 150 && r.steps[1].ms < 400 && r.final.mode === 'text', `run: wait_until polls until the window exists (${r.steps[1].ms} ms), per-step status + duration, final = text`);
  ok(!io.log.some(l => l.startsWith('hash')), 'run: no pixel hash is taken when the script never asks about pixels'); }
{ const io = fakeIO({ windows: () => '' });
  const r = await runProgram(compileProgram('click 1,1\nwait_until window Never timeout=500\nkey Return'), io);
  ok(!r.ok && r.failure.step.label === 'L2' && r.failure.step.status === 'timeout' && /did not hold within 500 ms/.test(r.failure.message) && r.failure.front.app === 'App' && !io.log.includes('act:key:L3'), 'run: a timed-out wait stops the run at THAT step, reports the front window, and the next step never runs'); }
{ const io = fakeIO({ failOn: 'L2' }); const r = await runProgram(compileProgram('click 5,6\nclick 1,1\nkey a'), io);
  ok(!r.ok && r.failure.step.label === 'L2' && r.failure.at && r.failure.at[0] === 1 && r.steps.length === 2 && r.steps[0].status === 'ok' && r.steps[1].status === 'failed', 'run: a failing action reports step + the point for the failure crop'); }
{ const io = fakeIO(); const r = await runProgram(compileProgram('click 1,1\nbogus'), io); ok(!r.ok && r.compileErrors?.length === 1 && io.log.length === 0, 'run: a script with a bad line runs NOTHING'); }
{ // wait_change: the baseline is taken BEFORE the preceding act, so a change that lands during the act is seen
  const io = fakeIO({ hashes: t => (t >= 5 ? 'new' : 'old'), actMs: 10 });
  const r = await runProgram(compileProgram('click 1,1\nwait_change timeout=500\nreturn none'), io);
  ok(r.ok && io.log[0] === 'hash:full' && io.log[1].startsWith('act:'), `run: wait_change takes its baseline hash before the acting step (${io.log.slice(0, 3).join(' ')})`);
  const io2 = fakeIO({ hashes: () => 'same' }); const r2 = await runProgram(compileProgram('click 1,1\nwait_change region=0,0,50,50 timeout=300'), io2);
  ok(!r2.ok && r2.failure.step.status === 'timeout' && /region did not change within 300 ms/.test(r2.failure.message) && io2.log[0] === 'hash:0,0,50,50', 'run: wait_change times out with a clear message and hashes ONLY the region'); }
{ const io = fakeIO({ windows: () => 'Dialog', front: { app: 'X', window: 'Dialog' } });
  const r = await runProgram(compileProgram('if window Dialog\nkey Return\nelse\nkey Escape\nend\nif title nothing\nkey a\nelse\nkey b\nend'), io);
  ok(r.ok && io.log.filter(l => l.startsWith('act:')).join() === 'act:key:L2,act:key:L9' && r.steps.some(s => s.kind === 'if' && /^true/.test(s.note)) && r.steps.some(s => s.kind === 'if' && /^false/.test(s.note)), 'run: if/else runs exactly one branch; the condition result is in the step note'); }
{ const io = fakeIO({ element: (c) => ({ found: c.label === 'Save', enabled: false }) });
  const r = await runProgram(compileProgram('if enabled Button "Save"\nkey a\nelse\nkey b\nend\nif element "Save"\nkey c\nend'), io);
  ok(r.ok && io.log.filter(l => l.startsWith('act:')).join() === 'act:key:L4,act:key:L7', 'run: enabled / element conditions read accessibility through io.element');
  const r2 = await runProgram(compileProgram('if element "x"\nkey a\nend'), fakeIO()); ok(!r2.ok && /cannot read accessibility/.test(r2.failure.message), 'run: element conditions fail clearly where the backend cannot read elements'); }
{ const io = fakeIO({ frames: s => (s.action === 'zoom' ? [{ png: Buffer.from('p'), width: 2, height: 2 }] : []) }); const r = await runProgram(compileProgram(Array.from({ length: 9 }, () => 'zoom 0,0,5,5').join('\n')), io);
  ok(r.ok && r.frames.length === 6, 'run: explicit frames are capped at 6'); }

ok(windowMatch('0x1\tSave As\t0,0 5x5\n0x2\tOther\t1,1 2x2', /^Save As$/i) && !windowMatch('0x1\tSave As now\t0,0', /^Save As$/i) && windowMatch('0x1\tSave As\t0,0', /\tSave As\t/) && !windowMatch('', /x/), 'window conditions: a pattern matches a whole row or any column (anchors work on a title)');

// ── adaptive settle (fake clock) ──
function clock(hashAt) { let t = 0; return { io: { hash: async () => hashAt(t), sleep: async ms => { t += ms; }, now: () => t }, get t() { return t; } }; }
{ const c = clock(() => 'a'); const r = await adaptiveSettle(c.io, { baseline: 'a' }); ok(r.outcome === 'quiet' && !r.changed && r.ms >= SETTLE_DEFAULTS.quietMs && r.ms < SETTLE_DEFAULTS.quietMs + 80, `settle: a static screen returns at the quiet window (${r.ms} ms, not the old 600)`); }
{ const c = clock(t => (t < 70 ? 'a' : t < 120 ? 'b' : 'c')); const r = await adaptiveSettle(c.io, { baseline: 'a' }); ok(r.outcome === 'stable' && r.changed && r.ms >= 240 && r.ms < 330, `settle: a screen that changes twice then holds returns three quiet polls after it holds (${r.ms} ms)`); }
{ const c = clock(t => String(Math.floor(t / 30))); const r = await adaptiveSettle(c.io, { baseline: '0' }); ok(r.outcome === 'cap' && r.ms >= 600 && r.ms < 700, `settle: a screen that never holds is cut at the 600 ms cap (${r.ms} ms)`); }
{ const c = clock(t => (t < 560 ? 'a' : 'b')); const r = await adaptiveSettle(c.io, { baseline: 'a', quietMs: 600 }); ok(r.changed, 'settle: quietMs=600 sees a silent repaint at 560 ms (the old fixed wait would too; it ends at the 600 ms cap, mid-change, and the verify hash after the capture decides)');
  const c2 = clock(t => (t < 560 ? 'a' : 'b')); const r2 = await adaptiveSettle(c2.io, { baseline: 'a' }); ok(r2.outcome === 'quiet' && !r2.changed, 'settle: the default quiet window (475 ms) MISSES a silent repaint at 560 ms — the documented limit (the screenshot capture that follows catches up to ~700 ms)'); }
{ const c = clock(t => (t < 60 ? 'a' : 'b')); const r = await adaptiveSettle(c.io, { baseline: 'a', minMs: 250 }); ok(r.outcome === 'stable' && r.ms >= 250, 'settle: minMs holds a stable result back (here 250 > the default 200)'); }
{ const c = clock(t => (t < 70 ? 'a' : 'c' + (Math.floor(t / 250) % 2))); const r = await adaptiveSettle(c.io, { baseline: 'a' }); ok(r.outcome === 'stable' && r.ms < 360, `rc2 settle: a blinking caret (two recurring states) does not keep resetting the stable count (${r.ms} ms)`); }
{ const c = clock(t => (t < 500 ? 'a' : 'b')); const r = await waitForChange(c.io, 'a', 2000); ok(r.changed && r.ms >= 500 && r.ms < 640, `waitForChange returns when the hash differs (${r.ms} ms)`);
  const c2 = clock(() => 'a'); const r2 = await waitForChange(c2.io, 'a', 300); ok(!r2.changed && r2.ms >= 300 && r2.ms < 400, 'waitForChange times out'); }
ok(settleConfig({}, 'darwin').mode === 'fixed' && settleConfig({}, 'win32').mode === 'fixed' && settleConfig({}, 'linux').mode === 'adaptive' && settleConfig({ NEXUS_DESKTOP_SETTLE: 'adaptive' }, 'darwin').mode === 'adaptive' && settleConfig({ NEXUS_DESKTOP_SETTLE: 'fixed' }, 'linux').mode === 'fixed', 'rc2: the settle default is per platform (fixed on macOS and Windows, adaptive on Linux); NEXUS_DESKTOP_SETTLE overrides everywhere');
ok(settleConfig({ NEXUS_DESKTOP_SETTLE: 'fixed' }).mode === 'fixed' && settleConfig({}).mode === 'adaptive' && settleConfig({ NEXUS_DESKTOP_SETTLE_QUIET_MS: '500' }).opts.quietMs === 500 && settleConfig({}).opts.quietMs === 475 && settleConfig({}).opts.stablePolls === 3 && settleConfig({}).opts.minMs === 200 && settleConfig({ NEXUS_DESKTOP_SETTLE_CAP_MS: 'abc' }).opts.capMs === 600, 'settle levers: NEXUS_DESKTOP_SETTLE, _QUIET_MS, bad numbers fall back');

// ── the settle inside the tool: verify after the capture (a fake backend whose screen repaints while the screenshot is being taken) ──
{ const { createDesktop } = await import('../dist/desktop.js'); const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  let ver = 0, cur = { x: 640, y: 400 }; const timers = []; const calls = { capture: 0, hash: 0 };
  const be = { name: 'fake', size: async () => ({ w: 1280, h: 800 }), hash: async () => { calls.hash++; return `v${ver}`; },
    capture: async (w, h) => { calls.capture++; const v = ver; await new Promise(r => setTimeout(r, 200)); return Buffer.from(`v${v}:${w}x${h}`); },
    move: async p => { cur = p; }, click: async p => { cur = p; timers.push(setTimeout(() => { ver = 1; }, 60), setTimeout(() => { ver = 2; }, 380)); }, drag: async () => {}, scroll: async () => {}, type: async () => {}, key: async () => {},
    cursor: async () => cur, launch: async () => {}, windows: async () => 'w', focus: async () => {} };
  const d = createDesktop({ mode: 'virtual', home: fs.mkdtempSync(path.join(os.tmpdir(), 'settle-')), backend: be, maxWidth: 1280 });
  const t0 = Date.now(); const r = await d.handle({ action: 'left_click', coordinate: [100, 100] }); const ms = Date.now() - t0;
  const img = Buffer.from(r.content.find(c => c.type === 'image').data, 'base64').toString(); const txt = r.content[0].text;
  ok(img.startsWith('v2:') && /re-captured/.test(txt) && calls.capture === 2, `settle in the tool: a repaint that lands while the screenshot is being taken is caught by the verify hash and recaptured (${ms} ms, ${calls.capture} captures; ${txt.slice(txt.indexOf('settle'), txt.indexOf('settle') + 60)})`);
  ver = 0; calls.capture = 0; const r2 = await d.handle({ action: 'key', text: 'a', settle_ms: 50 }); ok(calls.capture === 1 && !/settle:/.test(r2.content[0].text), 'settle in the tool: an explicit settle_ms waits exactly that long and never settles or verifies');
  for (const t of timers) clearTimeout(t);
  // rc2: the region of interest + no verify after a cap
  { const regions = []; let n = 0, caps = 0; const be2 = { ...be, frontFrame: async () => [100, 100, 500, 400], hash: async (r) => { regions.push(JSON.stringify(r)); return 'h'; }, capture: async (w, h) => { caps++; return Buffer.from('p'); } };
    const dd = createDesktop({ mode: 'virtual', home: fs.mkdtempSync(path.join(os.tmpdir(), 'roi-')), backend: be2, maxWidth: 1280 });
    const r = await dd.handle({ action: 'left_click', coordinate: [300, 300] }); const t = r.content[0].text;
    ok(regions.length >= 3 && regions.every(x => x === '[100,100,500,500]') && /region 400x400/.test(t), `rc2: every hash of an adaptive settle covers the front window frame united with the click box, never the whole screen (${[...new Set(regions)].join(' ')}; ${t.slice(t.indexOf('settle'), t.indexOf('settle') + 70)})`);
    const regions3 = []; const dd3 = createDesktop({ mode: 'virtual', home: fs.mkdtempSync(path.join(os.tmpdir(), 'roi-')), backend: { ...be2, hash: async (r) => { regions3.push(r); return 'h'; } }, maxWidth: 1280 });
    process.env.NEXUS_DESKTOP_SETTLE_ROI = '0'; const dd4 = createDesktop({ mode: 'virtual', home: fs.mkdtempSync(path.join(os.tmpdir(), 'roi-')), backend: { ...be2, hash: async (r) => { regions3.push(['off', r]); return 'h'; } }, maxWidth: 1280 }); delete process.env.NEXUS_DESKTOP_SETTLE_ROI;
    await dd4.handle({ action: 'left_click', coordinate: [300, 300] }); ok(regions3.length >= 3 && regions3.every(x => x[0] === 'off' && (x[1] === undefined || x[1] === null || (Array.isArray(x[1]) && x[1][0] === 0 && x[1][1] === 0 && x[1][2] === 1280))), 'rc2: NEXUS_DESKTOP_SETTLE_ROI=0 restores the whole-screen hash'); void dd3; }
  { let k = 0, caps = 0; const be5 = { ...be, frontFrame: async () => [0, 0, 400, 300], hash: async () => `h${k++}`, capture: async (w, h) => { caps++; return Buffer.from('p'); } };
    const dd = createDesktop({ mode: 'virtual', home: fs.mkdtempSync(path.join(os.tmpdir(), 'roi-')), backend: be5, maxWidth: 1280 });
    const t0 = Date.now(); const r = await dd.handle({ action: 'key', text: 'cmd+x' }); const t = r.content[0].text;
    ok(/settle: cap/.test(t) && /never held still/.test(t) && !/re-captured/.test(t) && caps === 1 && Date.now() - t0 < 1500, `rc2: a region that never holds still ends on the cap, is returned as is and is NOT re-captured (${t.slice(t.indexOf('settle'), t.indexOf('settle') + 90)}; ${caps} capture)`); }
  process.env.NEXUS_DESKTOP_SETTLE = 'fixed'; const d2 = createDesktop({ mode: 'virtual', home: fs.mkdtempSync(path.join(os.tmpdir(), 'settle-')), backend: be, maxWidth: 1280 }); delete process.env.NEXUS_DESKTOP_SETTLE;
  ver = 0; const t1 = Date.now(); const r3 = await d2.handle({ action: 'key', text: 'a' }); ok(Date.now() - t1 >= 600 && !/settle:/.test(r3.content[0].text), `NEXUS_DESKTOP_SETTLE=fixed restores the fixed 600 ms wait (${Date.now() - t1} ms)`); }

// ── rc2: the Mac field check's pure parts ──
ok(parseHidIdle('  |   "HIDIdleTime" = 1234500000000\n') === 1234.5 && parseHidIdle('nothing') === null, 'field-mac: HID idle time parsed from ioreg');
{ let now = 1_000_000, idle = 700; const g = makeActivityGuard({ readIdle: async () => idle, now: () => now });
  ok((await g.start(false)).ok, 'field-mac: starts when the person has been idle >= 10 minutes');
  now += 5000; idle = 705; g.mark(); now += 2000; idle = 2.1; ok(!(await g.check()).active, 'field-mac: idle that tracks our own last event is not activity');
  now += 3000; idle = 0.4; ok((await g.check()).active, 'field-mac: an idle reading far below the time since our last event IS activity -> abort');
  const g2 = makeActivityGuard({ readIdle: async () => 120, now: () => now }); ok(!(await g2.start(false)).ok && (await g2.start(true)).ok, 'field-mac: refuses to start when active in the last 10 minutes unless --force');
  const g3 = makeActivityGuard({ readIdle: async () => null, now: () => now }); ok(!(await g3.start(false)).ok, 'field-mac: refuses when the idle time cannot be read'); void med2; void tbl; }

// ── 0.14.0: the Mac field check's window-list preflight (first Mac field run: a refused list was read as "0 windows titled ...") ──
{ const res = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });
  const refusedText = `${DIST_NOT_PERMITTED} listing the windows needs Accessibility (no Automation permission is needed), and that is not granted. Run \`${SETUP_COMMAND}\` once at the keyboard.`;
  ok(LIB_NOT_PERMITTED === DIST_NOT_PERMITTED, 'field-mac: the helper\'s marker is the same text as the tool\'s (src/permissions.ts WINDOWS_NOT_PERMITTED)');
  ok(classifyWindows(res(refusedText, true)).kind === 'refused', 'field-mac: classifyWindows says "refused" (not permitted) for the marker result');
  ok(classifyWindows(res('desktop windows failed: osascript timed out', true)).kind === 'error', 'field-mac: another failed call is "error", not "refused" and not "no windows"');
  ok(classifyWindows(res('(no windows — the Accessibility API answered for all 5 apps)')).kind === 'empty' && classifyWindows(res('(no windows — is Accessibility granted to the host app?)')).kind === 'empty', 'field-mac: the tool\'s empty-list text is "empty", not "rows"');
  ok(classifyWindows(res('TextEdit\tnx-field-check-5588.txt\t10,10 600x400\nFinder\tDownloads\t0,0 500x300')).kind === 'rows', 'field-mac: a listing is "rows"');
  ok(classifyWindows(res(`Safari\t${DIST_NOT_PERMITTED} a page title\t0,0 1x1`)).kind === 'rows', 'field-mac: a window TITLE that contains the marker is not a refusal (only an error result counts)');
  ok(classifyWindows(undefined).kind === 'rows' && classifyWindows({ content: [] }).kind === 'rows', 'field-mac: classifyWindows survives an empty result');
  ok(countTitled('TextEdit\tnx-field-check-5588.txt\t1,1 2x2\nFinder\tx\t0,0 1x1', 'nx-field-check-5588.txt') === 1 && countTitled('', 'x') === 0 && countTitled(refusedText, 'nx-field-check-5588.txt') === 0, 'field-mac: countTitled counts the windows of that title; a refusal text has none (which is why it must never be fed to it)');
  ok(NOT_STARTED_MESSAGE === 'field-mac: NOT STARTED: window listing is not permitted (Accessibility is not granted to the app running this check): run `nexus-desktop setup-permissions` once at the keyboard, then run this again. Nothing was done.' && NOT_STARTED_MESSAGE.includes(SETUP_COMMAND), 'field-mac: the NOT STARTED text is exactly the agreed one (rc4: Accessibility) and names the setup command');
  ok(defaultHomeDir({ NEXUS_BROWSER_HOME: '/x/y' }, '/h') === '/x/y' && defaultHomeDir({}, '/h') === path.join('/h', '.nexus-cortex', 'browser'), 'field-mac: the home whose permission record is borrowed follows the server\'s own rule');
  // the permission record: copied (never written back), only when it exists
  { const real = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-real-')), scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-scratch-'));
    ok(seedPermissionRecord(real, scratch) === false && !fs.existsSync(path.join(scratch, 'permissions.json')), 'field-mac: no record in the real home -> nothing copied');
    writeRecord(real, { version: 1, host: 'com.googlecode.iterm2', recorded: { accessibility: { at: '2026-01-01T00:00:00.000Z', via: 'doctor' }, 'automation:System Events': { at: '2026-01-01T00:00:00.000Z', via: 'doctor' } } });
    const before = fs.readFileSync(path.join(real, 'permissions.json'), 'utf8');
    ok(seedPermissionRecord(real, scratch) === true && fs.readFileSync(path.join(scratch, 'permissions.json'), 'utf8') === before && fs.readFileSync(path.join(real, 'permissions.json'), 'utf8') === before, 'field-mac: the record is copied into the scratch home and the real one is left as it was');
    // the field run end to end, on a fake backend: unattended, System Events "cannot tell" (not running), the person's record lives in THEIR home (rc4: it is Accessibility that "cannot be told" here)
    const host = { name: 'iTerm2', bundle_id: 'com.googlecode.iterm2', source: 'test' };
    const mk = (home) => { let calls = 0; const back = { name: 'macos (fake)', size: async () => ({ w: 1280, h: 800 }), capture: async () => Buffer.from('p'), move: async () => {}, click: async () => {}, drag: async () => {}, scroll: async () => {}, type: async () => {}, key: async () => {}, cursor: async () => ({ x: 5, y: 5 }), launch: async () => {}, focus: async () => {}, windows: async () => { calls++; return 'TextEdit\tnx-field-check-5588.txt\t1,1 2x2'; } };
      return { calls: () => calls, d: createDesktop({ mode: 'virtual', home, backend: back, maxWidth: 1280, unattended: true, hostApp: host, permissionProbe: async () => ({ accessibility: 'unknown', screen_recording: 'granted', automation: { 'System Events': 'granted' }, at: Date.now() }) }) }; };   // rc4: the list needs Accessibility; "cannot tell" counts as granted only through the record
    const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-empty-')); let m = mk(emptyHome); let c = classifyWindows(await m.d.handle({ action: 'windows' }));
    ok(c.kind === 'refused' && c.text.startsWith(LIB_NOT_PERMITTED) && m.calls() === 0 && countTitled(c.text, 'nx-field-check-5588.txt') === 0, 'field-mac: a scratch home WITHOUT the record is refused where the real tool is not (Accessibility "cannot tell"), and the check sees "refused" (it used to count 0 windows titled)');
    m = mk(scratch); c = classifyWindows(await m.d.handle({ action: 'windows' }));
    ok(c.kind === 'rows' && m.calls() === 1 && countTitled(c.text, 'nx-field-check-5588.txt') === 1, 'field-mac: with the person\'s record copied in, the same unattended check reads the window list');
    for (const dir of [real, scratch, emptyHome]) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* none */ } } }
  // the script itself: loads on this machine (not a Mac: it must say so and exit 2 before touching anything), and its preflight sits before the first `open`
  { const r = spawnSync(process.execPath, [new URL('./field-mac.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 20000 });
    ok(process.platform === 'darwin' || (r.status === 2 && /runs on macOS only/.test(r.stdout)), `field-mac: on a non-Mac the script prints its notice and exits 2 (status ${r.status})`);
    const src = fs.readFileSync(new URL('./field-mac.mjs', import.meta.url), 'utf8'); const pre = src.indexOf("classifyWindows(await d.handle({ action: 'windows' }))"), open = src.indexOf("execFileSync('open'"), exit4 = src.indexOf('process.exit(4)');
    ok(pre > 0 && open > pre && exit4 > 0 && /class NotStarted/.test(src) && /NOT_STARTED_MESSAGE/.test(src) && /seedPermissionRecord\(defaultHomeDir\(\), home\)/.test(src), 'field-mac: the window-list preflight comes before the first `open -a`, stops with exit 4 and the agreed text, and borrows the permission record');
    ok(/seedPermissionRecord\(defaultHomeDir\(\), coldHome\)/.test(src) && (src.match(/mkdtempSync\(path\.join\(os\.tmpdir\(\), 'nx-(field-home|cold)-'\)\)/g) ?? []).length === (src.match(/seedPermissionRecord\(defaultHomeDir\(\)/g) ?? []).length, 'field-mac: every scratch home the check creates (its own and the fresh-process one) gets the borrowed permission record'); }
}

// ── typed act / observe ──
{ const cases = [{ action: 'left_click', coordinate: [10, 20] }, { action: 'double_click', ref: 'e3' }, { action: 'right_click' }, { action: 'key', text: 'ctrl+s' }, { action: 'type', text: 'hi', type_via: 'paste', char_delay_ms: 5, press_enter: true },
    { action: 'set_value', ref: 'e1', text: 'v' }, { action: 'press', role: 'Button', label: 'OK' }, { action: 'scroll', coordinate: [1, 2], scroll_direction: 'up', scroll_amount: 4 }, { action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4] }, { action: 'focus_window', window: 'Notepad', title: 'x' }];
  let all = true; for (const c of cases) { const r = toRequest('i', c); const back = fromRequest(r); const norm = JSON.stringify(Object.keys(c).sort().map(k => [k, c[k]])); const got = JSON.stringify(Object.keys(back).filter(k => back[k] !== undefined).sort().map(k => [k, back[k]])); if (r.kind === 'app' || norm !== got) { all = false; console.log('  mismatch', norm, got); } }
  ok(all, 'act: InputRequest round-trips click / key / type / set_value / press / scroll / drag / focus');
  const m = toRequest('x', { action: 'menu', path: ['File', 'Open'] }); ok(m.kind === 'app' && fromRequest(m).action === 'menu', 'act: verbs without a typed form travel as an AppRequest'); }
{ const base = { desktop_id: 'd', seq: 1, ts_ms: 1, platform: 'x11', screen: { width: 1280, height: 800, scale: 1 }, cursor: { x: 1, y: 1 }, state: { app: 'a', window: 'w', windows: [{ id: '1', app: 'a', title: 'w' }], apps: ['a'], focus: null }, dialogs: [], hashes: { full: 'h1' } };
  const a = toDesktopState(base), b = toDesktopState({ ...base, seq: 2, cursor: { x: 5, y: 5 }, hashes: { full: 'h2', [regionId([1, 2, 3, 4])]: 'q' }, state: { ...base.state, window: 'w2', windows: [{ id: '1', app: 'a', title: 'w2' }, { id: '2', app: 'a', title: 'dlg' }] }, dialogs: [{ app: 'a', title: 'dlg', kind: 'dialog' }] });
  const dl = stateDelta(a, b); ok(!dl.empty && dl.front_changed.to.window === 'w2' && dl.windows_opened.length === 1 && dl.windows_retitled.length === 1 && dl.dialogs_opened.length === 1 && dl.cursor_moved && dl.regions_changed.includes('full') && dl.regions_changed.includes('r:1,2,3,4'), 'observe: stateDelta lists front / windows / retitles / dialogs / cursor / region hashes');
  ok(stateDelta(a, a).empty, 'observe: identical snapshots give an empty delta'); }

// ── xwd hash + X11 typing delay ──
{ const w = 8, h = 4, bpl = w * 4, hdr = Buffer.alloc(100 + 8); const wr = (i, v) => hdr.writeUInt32BE(v, i * 4); wr(0, 108); wr(1, 7); wr(4, w); wr(5, h); wr(11, 32); wr(12, bpl); wr(19, 0);
  const px = Buffer.alloc(bpl * h, 1); const full = Buffer.concat([hdr, px]); const px2 = Buffer.from(px); px2[2 * bpl + 5 * 4] = 9;   // pixel (5,2) changes
  const full2 = Buffer.concat([hdr, px2]);
  ok(xwdHash(full) === xwdHash(Buffer.concat([hdr, Buffer.from(px)])) && xwdHash(full) !== xwdHash(full2), 'xwd: equal frames hash equal, one changed pixel changes the hash');
  ok(xwdHash(full, [0, 0, 4, 4]) === xwdHash(full2, [0, 0, 4, 4]) && xwdHash(full, [4, 0, 8, 4]) !== xwdHash(full2, [4, 0, 8, 4]), 'xwd: a region hash ignores changes outside the region');
  ok(throws(() => xwdHash(Buffer.alloc(50)), /too short/) && throws(() => xwdHash(Buffer.concat([Buffer.alloc(400)])), /unexpected header/), 'xwd: garbage is refused, not hashed'); }
ok(x11TypeDelay({}, null) === 2 && x11TypeDelay({}, 'Chromium') === 2 && x11TypeDelay({}, 'wine') === 12 && x11TypeDelay({}, 'VirtualBox') === 12 && x11TypeDelay({}, 'xterm', 40) === 40 && x11TypeDelay({}, 'wine', 1) === 1, 'x11 typing delay: 2 ms default, 12 ms for VM / Wine classes, a per-call value wins');
ok(x11TypeDelay({ NEXUS_DESKTOP_X11_TYPE_DELAY_MS: '12' }, 'Chromium') === 12 && x11TypeDelay({ NEXUS_DESKTOP_TYPE_DELAY_APPS: 'xterm=6,gedit=4' }, 'XTerm') === 6 && x11TypeDelay({ NEXUS_DESKTOP_X11_TYPE_DELAY_MS: '12', NEXUS_DESKTOP_TYPE_DELAY_APPS: 'chrom=2' }, 'Chromium') === 2, 'x11 typing delay levers: the old 12 ms restored, per-app override');

console.log(fail ? `\n${fail} FAILED` : '\nall passed'); process.exit(fail ? 1 : 0);

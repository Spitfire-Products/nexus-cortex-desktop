// test/verbs-gates.mjs — the SAFETY GATES of the verb layer, proven by running, one test per gate, on the stateful fake desktop (test/verbs-fake.mjs).
// Every verb goes through the same wrapper as the `desktop` tool (createDesktop().handle): stop file + latch, fail-safe spot, launch allow-list, audit log,
// runaway repeat guard, front-window (type) guard, dialog watchdog. A stopped agent is refused on EVERY verb, reads included, and the backend is not touched.
// Run: node test/verbs-gates.mjs   (after npm run build)
import fs from 'node:fs';
import path from 'node:path';
import { createDesktop, macBackend } from '../dist/desktop.js';
import { VERBS, createVerbs } from '../dist/verbs.js';
import { MAC_WINDOW_STACK_JXA } from '../dist/desktop.js';
import { MIN_DOCUMENT_H, MIN_DOCUMENT_W, MIN_ORDINARY_PX, chooseRealWindow, compareWindows, evaluatePreflight, explainFront, idKindFor, idKindOf, isSystemOverlay, parseMacWindowStack, pickFront, pickOwner, preflightEnabled, sameWindow, tagId, stackCtxToPx, stackToPx, summarizePreflight, titleHash } from '../dist/preflight.js';
import { windowsBackend } from '../dist/windows.js';
import { frontReportLines } from '../dist/guards-cli.js';
import vm from 'node:vm';
import { makeFake, tempRoot } from './verbs-fake.mjs';

const T = tempRoot('verbs-gates');
process.env.NEXUS_DESKTOP_STOP_FILE = 'home';                          // the stop file is <home>/DESKTOP_STOP inside the temp root, never the per-user one
process.env.NEXUS_BROWSER_GUEST_DIR = T.mk('guest');
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const text = r => r.content.filter(p => p.type === 'text').map(p => p.text).join('\n');
const rows = home => { try { return fs.readFileSync(path.join(home, 'desktop-actions.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
// a valid call for every verb (so a refusal is about the gate, not the arguments)
const VALID = { execute: { command: 'Finder' }, workspace: {}, windowAction: { action: 'focus', windowId: 'Finder::Docs' }, scan: {}, snapshot: {}, get_content: {}, wait_for: { text: 'Save', timeout: 500 }, grab: { selector: 'e1' },
  click: { x: 100, y: 100 }, type: { text: 'secret-typed-text-123' }, paste: { text: 'p' }, scroll: { direction: 'down' }, screenshot: {}, keypress: { key: 'Enter' }, list_shortcuts: {}, run_shortcut: { id: 'save' }, hover: { x: 50, y: 50 },
  select: { selector: 'e1', value: 'v' }, searchTools: {}, dispatch: { tool: 'workspace' } };
ok(VERBS.every(v => VALID[v.name]), 'a valid call exists for all 20 verbs');
const setup = (o = {}) => { const f = makeFake(o.fake); const home = T.mk(`h-${Math.random().toString(36).slice(2, 7)}`);
  const calls = []; const spy = new Proxy(f.backend, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { calls.push(String(k)); return t[k](...a); } : t[k]) });
  const d = createDesktop({ mode: o.mode ?? 'real', home, backend: o.rawBackend ? f.backend : spy, maxWidth: 1280, failsafe: o.failsafe ?? 'off', ...(o.dopts ?? {}) }); return { f, home, d, V: createVerbs(d, { home }), calls }; };

// ── gate 1: the stop file (and its latch) ────────────────────────────────────────────────────────────────────────────────────
{
  const { f, home, d, V, calls } = setup(); ok(T.inside(home), 'the home of this test is inside the temp root');
  fs.writeFileSync(path.join(home, 'DESKTOP_STOP'), 'stopped by the user\n');
  const refused = []; for (const v of VERBS) { const r = await V.call(v.name, VALID[v.name]); if (r.isError && /STOPPED by the user/.test(text(r)) && /^[^\n]+$/.test(text(r))) refused.push(v.name); }
  ok(refused.length === 20, `stop file present: ALL 20 verbs refuse with the STOPPED message (${refused.length}/20), reads and unsupported ones included`);
  ok(calls.length === 0, `stop file present: the backend was not touched by any verb (${calls.length} backend calls)`);
  ok(f.st.clicks.length + f.st.typed.length + f.st.keys.length + f.st.scrolls.length + f.st.launched.length === 0, 'stop file present: no input reached the desktop');
  const bad = await V.call('click', { selector: '#css' }); ok(/STOPPED/.test(text(bad)), 'a stopped agent is refused first, even with a bad argument');
  const log = rows(home).filter(r => r.ok === false && r.err_class === 'stopped'); ok(log.length >= 20 && VERBS.every(v => log.some(r => r.verb === v.name)), `every refusal is in the audit log with the verb name (${log.length} rows, err_class stopped)`);
  ok(!/refus|resume|delete/i.test(text(await V.call('workspace', {})).replace(/STOPPED by the user.*Only the user can resume \(they delete the stop file and restart the agent\)\./, '')), 'the refusal never tells the agent how to resume');
  fs.unlinkSync(path.join(home, 'DESKTOP_STOP'));
  const after = await V.call('workspace', {}); ok(after.isError && /STOPPED/.test(text(after)), 'the stop is LATCHED: deleting the file does not let a running agent continue');
  ok(rows(home).some(r => r.action === 'stop_file_removed_while_latched'), 'a stop file that vanished while latched is audited');
  // a fresh process with the file gone resumes (the user restarted the agent)
  const fresh = setup(); const r2 = await fresh.V.call('workspace', {}); ok(!r2.isError, 'a new server (the user restarted the agent) works again');
}
// ── gate 2: the fail-safe spot ───────────────────────────────────────────────────────────────────────────────────────────────
{
  const { f, home, V } = setup({ failsafe: 'tl' }); f.st.cursor = { x: 0, y: 0 };
  const a = await V.call('scan', {}); ok(a.isError && /FAILSAFE/.test(text(a)), `fail-safe: the cursor parked at the spot refuses even a read verb — ${text(a).slice(0, 90)}`);
  ok(fs.existsSync(path.join(home, 'DESKTOP_STOP')), 'fail-safe: the stop file was written');
  f.st.cursor = { x: 900, y: 900 }; const b = await V.call('click', { x: 100, y: 100 }); ok(b.isError && /STOPPED/.test(text(b)) && f.st.clicks.length === 0, 'fail-safe: and it stays latched after the cursor moves away');
  ok(rows(home).some(r => r.err_class === 'failsafe'), 'fail-safe: audited as failsafe');
  const s2 = setup({ failsafe: 'tl' }); s2.f.st.cursor = { x: 0, y: 0 }; const c = await s2.V.call('hover', { x: 10, y: 10 }); ok(c.isError && /FAILSAFE/.test(text(c)) && s2.f.st.hovers === 0, 'fail-safe: a pointer verb is refused before it moves the pointer');
}
// ── gate 3: the application allow-list (the package's own macOS backend refuses before it runs anything) ─────────────────────────
{
  const f = makeFake(); const mac = macBackend(['Notes'], false, undefined, async () => { throw new Error('no osascript here'); });
  const home = T.mk('h-allow'); const d = createDesktop({ mode: 'real', home, backend: { ...f.backend, launch: mac.launch }, maxWidth: 1280, failsafe: 'off' }); const V = createVerbs(d, { home });
  const r = await V.call('execute', { command: 'Calculator' }); ok(r.isError && /not in the launch allow-list/.test(text(r)), `allow-list: execute refuses a program that is not listed — ${text(r).slice(0, 100)}`);
  const r2 = await V.call('dispatch', { tool: 'execute', args: { command: 'rm' } }); ok(r2.isError && /allow-list/.test(text(r2)), 'allow-list: the same through dispatch');
  const r3 = await V.call('execute', { command: 'Calculator | Notes' }); ok(r3.isError && /allow-list/.test(text(r3)), 'allow-list: a chain stops at the first refusal');
  ok(rows(home).some(r => r.verb === 'execute' && r.ok === false && r.action === 'launch'), 'allow-list: the refusal is in the audit log');
  ok(!V.call.toString().includes('child_process'), 'the verb layer never starts a program itself (it has no process API)');
}
// ── gate 4: the audit log ────────────────────────────────────────────────────────────────────────────────────────────────────
{
  const { home, V } = setup(); await V.call('workspace', {}); await V.call('scan', {}); await V.call('click', { selector: 'e1' }); await V.call('type', { text: 'secret-typed-text-123' }); await V.call('keypress', { key: 'Enter' });
  await V.call('paste', { text: 'secret-pasted-text-456' }); await V.call('grab', { selector: 'e1' }); await V.call('screenshot', {});
  const log = rows(home); const raw = fs.readFileSync(path.join(home, 'desktop-actions.log'), 'utf8');
  ok(['verb_workspace', 'verb_scan', 'left_click', 'type', 'key', 'verb_grab', 'shot'].every(a => log.some(r => r.action === a && r.ok === true)), `audit: every verb's actions are logged with ok (${[...new Set(log.map(r => r.action))].join(', ')})`);
  ok(log.filter(r => r.verb).length === log.length, 'audit: every row carries the verb that caused it');
  ok(!raw.includes('secret-typed-text-123') && !raw.includes('secret-pasted-text-456') && log.some(r => r.action === 'type' && r.chars === 21), 'audit: typed text is logged by LENGTH only, never the text');
  ok(log.every(r => typeof r.ms === 'number' || r.action === 'stop_file_removed_while_latched'), 'audit: every row has its duration');
  ok(T.inside(path.join(home, 'desktop-actions.log')), 'audit: the log is under the temp root');
}
// ── gate 5: the runaway repeat guard ──────────────────────────────────────────────────────────────────────────────────────────
{
  const { f, home, V } = setup(); let refused = null; let n = 0;
  for (let i = 0; i < 20; i++) { const r = await V.call('click', { x: 321, y: 123 }); if (r.isError) { refused = text(r); break; } n++; }
  ok(n === 15 && /runaway guard/.test(refused ?? '') && /ONE run script|one `run` script|run script/.test(refused ?? ''), `runaway: the same click 16 times in a minute is refused after ${n} (${(refused ?? '').slice(0, 80)})`);
  ok(f.st.clicks.length === 15, 'runaway: the refused click was not delivered');
}
// ── gate 6: keys and text never go into "whatever has the focus" (0.15.0) ────────────────────────────────────────────────────────
//    The branches, on the fake desktop: Notes (scanned) and Finder (the other application). What the application RECEIVED is read from the fake's counters, not from the tool's message.
{
  const sent = f => f.st.typed.length + f.st.keys.length;
  const mkS = (o = {}) => setup({ ...o, fake: { stack: true, ...(o.fake ?? {}) } });
  const NO_SCAN = 'no_target: type needs an address from scan, or app: "<the application you expect in front>"';
  const OTHER = 'no_target: the front application is "Finder", not the window you scanned ("Notes"); pass an address (it clicks the element first), bring that window forward, or pass app: "<name>" to type into the front application on purpose';
  // no scan, no app: refused; a workspace look is not a scan
  { const { f, home, V } = mkS(); let r = await V.call('type', { text: 'abc' }); ok(r.isError && text(r) === `type: ${NO_SCAN}` && sent(f) === 0, `no scan, no app: refused, one line, nothing sent — ${text(r)}`);
    await V.call('workspace', {}); r = await V.call('type', { text: 'abc' }); ok(r.isError && text(r) === `type: ${NO_SCAN}` && sent(f) === 0, 'a workspace look is not a scan: still refused');
    const lr = rows(home).filter(x => x.action === 'verb_refuse').at(-1); ok(lr && lr.ok === false && lr.err_class === 'no_target' && lr.verb === 'type' && lr.chars === 3 && !JSON.stringify(lr).includes('abc'), `audit: the refusal row has err_class no_target, the verb and the LENGTH of the text, never the text (${JSON.stringify(lr).slice(0, 120)})`); }
  // no address, the scanned window is in front: typed (stack ids)
  { const { f, V } = mkS(); await V.call('scan', {}); await V.call('click', { selector: 'e1' }); const n = f.st.typed.length; const r = await V.call('type', { text: 'Ada' });
    ok(!r.isError && f.st.typed.length === n + 1 && f.st.name === 'Ada', `no address, the scanned window is in front: typed (the field holds ${JSON.stringify(f.st.name)})`);
    const k = await V.call('keypress', { key: 'Enter' }); ok(!k.isError && f.st.keys.at(-1) === 'Return', 'keypress with no address: sent');
    const s = await V.call('run_shortcut', { shortcut: 'Ctrl+K' }); ok(!s.isError && f.st.keys.at(-1) === 'ctrl+K', 'run_shortcut (combo) with no address: sent');
    const s2 = await V.call('run_shortcut', { id: 'select_all' }); ok(!s2.isError && f.st.keys.at(-1) === 'cmd+a', 'run_shortcut (id) with no address: sent');
    const p = await V.call('paste', { text: 'pp' }); ok(!p.isError && f.st.typed.at(-1).via === 'paste', 'paste with no address: sent');
    const sc = await V.call('scroll', { direction: 'down' }); ok(!sc.isError && f.st.scrolls.length === 1, 'scroll with no address: the wheel turned'); }
  // no address, another application in front: refused, nothing sent, for every verb that sends keys
  { const { f, home, V } = mkS(); await V.call('scan', {}); f.st.front = 'Finder'; const n0 = sent(f) + f.st.scrolls.length;
    let r = await V.call('type', { text: 'zzSECRETzz' }); ok(r.isError && text(r) === `type: ${OTHER}`, `no address, other application in front: ${text(r)}`);
    for (const [v, a] of [['paste', { text: 'p' }], ['keypress', { key: 'Enter' }], ['keypress', { key: 'a', modifiers: ['ctrl'] }], ['run_shortcut', { id: 'save' }], ['run_shortcut', { shortcut: 'Ctrl+K' }], ['scroll', { direction: 'down' }]]) {
      r = await V.call(v, a); ok(r.isError && /^[a-z_]+: no_target: the front application is "Finder", not the window you scanned \("Notes"\)/.test(text(r)), `${v}${a.key ? ' ' + a.key : ''}: refused with no_target`); }
    ok(sent(f) + f.st.scrolls.length === n0, 'none of them sent a key, a character or a wheel notch (0 keys received)');
    ok(!JSON.stringify(rows(home)).includes('zzSECRETzz'), 'audit: the typed text is not in the log');
    // same application, another window (ids differ): refused with the window wording
    const g = mkS(); await g.V.call('scan', {});
    g.f.st.notesId = 'w-notes2';   // the second window of Notes: its id in the window stack (the macOS source) differs from the scanned one
    r = await g.V.call('type', { text: 'q' }); ok(r.isError && /^type: no_target: the front window of "Notes" is not the window you scanned/.test(text(r)) && g.f.st.typed.length === 0, `same application, another window in front (ids differ): refused — ${text(r).slice(0, 110)}`); }
  // app: matches / does not match
  { const { f, V } = mkS(); await V.call('scan', {}); f.st.front = 'Finder';
    let r = await V.call('type', { text: 'hi', app: 'finder' }); ok(!r.isError && f.st.typed.length === 1, 'app matches the front application (case-insensitive): typed');
    r = await V.call('keypress', { key: 'Enter', app: 'FINDER' }); ok(!r.isError && f.st.keys.at(-1) === 'Return', 'app matches: keypress sent');
    r = await V.call('type', { text: 'no', app: 'Notes' }); ok(r.isError && text(r) === 'type: no_target: the front application is "Finder", not "Notes" (the application you named with app); bring "Notes" forward or pass an address (it clicks the element first)' && f.st.typed.length === 1, `app does not match: refused, nothing typed — ${text(r)}`);
    r = await V.call('type', { text: 'no', app: 'Fin' }); ok(r.isError && f.st.typed.length === 1, 'app is an EXACT name, not a prefix');
    f.st.front = 'Notes'; r = await V.call('type', { text: 'no', app: 'Finder' }); ok(r.isError && f.st.typed.length === 1, 'app that does not match is refused even when the scanned window is in front (an explicit expectation is always checked)');
    r = await V.call('type', { text: 'x', app: '' }); ok(r.isError && /type\.app must be/.test(text(r)), 'an empty app is an argument error'); }
  // no scan but app: allowed when it matches
  { const { f, V } = mkS(); const r = await V.call('type', { text: 'hi', app: 'Notes' }); ok(!r.isError && f.st.typed.length === 1, 'no scan, app matches: typed'); }
  // an address: the click that focuses the element may raise another window
  { const { f, home, V } = mkS(); await V.call('scan', {}); f.st.raiseOnClick = 'Finder';
    let r = await V.call('type', { selector: 'e1', text: 'hello' }); ok(r.isError && text(r) === 'type: not_front: after the click the front window is "Finder", not the window of e1; nothing was typed' && f.st.typed.length === 0 && f.st.clicks.length === 1, `address, the click raised another window: refused, the click happened, nothing was typed — ${text(r)}`);
    for (const [v, a] of [['paste', { selector: 'e1', text: 'p' }], ['keypress', { selector: 'e1', key: 'Enter' }], ['run_shortcut', { selector: 'e1', shortcut: 'Ctrl+K' }]]) { r = await V.call(v, a); ok(r.isError && /^[a-z_]+: not_front: after the click the front window is "Finder"/.test(text(r)), `${v} with an address: refused with not_front`); }
    ok(f.st.typed.length === 0 && f.st.keys.length === 0, 'none of the four sent a key or a character');
    const lr = rows(home).filter(x => x.action === 'verb_refuse').at(-1); ok(lr && lr.err_class === 'not_front', 'audit: err_class not_front');
    f.st.raiseOnClick = ''; f.st.front = 'Notes'; r = await V.call('type', { selector: 'e1', text: 'fine' }); ok(!r.isError && f.st.typed.length === 1, 'address, the click leaves the window in front: typed');
    // app is checked with an address too
    r = await V.call('type', { selector: 'e1', text: 'x', app: 'Finder' }); ok(r.isError && /^type: not_front: the front application is "Notes", not "Finder"/.test(text(r)) && f.st.typed.length === 1, 'address + app that does not match: refused'); }
  // the front window cannot be read: fail CLOSED (also with an address)
  { const { f, V } = mkS(); await V.call('scan', {}); f.st.frontUnreadable = 'the window server did not answer';
    let r = await V.call('type', { text: 'abc' }); ok(r.isError && text(r) === 'type: no_target: the front window could not be read (the window server did not answer); pass an address' && f.st.typed.length === 0, `front unreadable: refused — ${text(r)}`);
    r = await V.call('type', { text: 'abc', app: 'Notes' }); ok(r.isError && /could not be read/.test(text(r)) && f.st.typed.length === 0, 'front unreadable: app cannot rescue it');
    r = await V.call('keypress', { key: 'Enter', selector: 'e1' }); ok(r.isError && /^keypress: not_front: after the click the front window could not be read/.test(text(r)) && f.st.keys.length === 0, 'front unreadable after the click of an address: refused');
    const b = { f: makeFake({ stack: true }) }; const nostate = { ...b.f.backend }; delete nostate.state; delete nostate.frontApp;
    const hh = T.mk('h-nostate'); const V2 = createVerbs(createDesktop({ mode: 'real', home: hh, backend: nostate, maxWidth: 1280, failsafe: 'off' }), { home: hh }); await V2.call('scan', {});
    r = await V2.call('type', { text: 'abc' }); ok(r.isError && /^type: no_target: the front window could not be read \(this backend cannot read the front window/.test(text(r)) && b.f.st.typed.length === 0, 'a backend that cannot read the front window: refused'); }
  // NEXUS_DESKTOP_PREFLIGHT=off does not switch the rule off
  { process.env.NEXUS_DESKTOP_PREFLIGHT = 'off';
    try { const { f, V } = mkS(); await V.call('scan', {}); let r = await V.call('type', { text: 'ok' }); ok(!r.isError && f.st.typed.length === 1, 'preflight off: the scanned window in front: typed (the rule does not need the preflight)');
      f.st.front = 'Finder'; r = await V.call('type', { text: 'no' }); ok(r.isError && /^type: no_target: the front application is "Finder"/.test(text(r)) && f.st.typed.length === 1, 'preflight off: another application in front: still refused');
      f.st.front = 'Notes'; f.st.raiseOnClick = 'Finder'; r = await V.call('type', { selector: 'e1', text: 'no' }); ok(r.isError && /^type: not_front/.test(text(r)) && f.st.typed.length === 1, 'preflight off: an address whose click raised another window: still refused'); }
    finally { delete process.env.NEXUS_DESKTOP_PREFLIGHT; } }
  // a backend with no window ids at all: application + title
  { const { f, V } = setup({ fake: { ids: false } }); await V.call('scan', {}); let r = await V.call('type', { text: 'a' }); ok(!r.isError && f.st.typed.length === 1, 'no ids: same application and title: typed');
    await V.call('click', { selector: 'e2' }); r = await V.call('type', { text: 'b' }); ok(r.isError && /^type: no_target: the front window of "Notes" is not the window you scanned/.test(text(r)) && f.st.typed.length === 1, 'no ids: the title changed since the scan (the Save click): refused, as the brief says (application AND title)');
    r = await V.call('type', { text: 'b', app: 'Notes' }); ok(!r.isError && f.st.typed.length === 2, '...and app: "Notes" is the way through'); }
  // scroll with an address is not gated by this rule (no key is sent; the pointer preflight covers it)
  { const { f, V } = mkS(); await V.call('scan', {}); f.st.front = 'Finder'; const r = await V.call('scroll', { selector: 'e1', direction: 'down' }); ok(!r.isError && f.st.scrolls.length === 1, 'scroll with an address is not a no-address call: unchanged'); }
}
// ── gate 6b: WINDOW IDENTITY (rc4). One id source and one id KIND per backend; the look survives our own send; the field sequence of the macOS check ───────────
//    scan -> keypress End (no address) -> type with app -> grab -> keypress BackSpace (no address): the second no-address key was refused on a Mac although the same window was in front.
{
  const sent = f => f.st.typed.length + f.st.keys.length;
  const mkI = (o = {}) => setup({ ...o, fake: { stack: true, ...(o.fake ?? {}) } });
  const field = async (V, f) => {   // the exact field sequence; returns the five results
    const r = [];
    r.push(await V.call('scan', {}));
    r.push(await V.call('keypress', { key: 'End' }));
    r.push(await V.call('type', { text: 'x', app: 'Notes' }));
    r.push(await V.call('grab', { selector: 'e1' }));
    r.push(await V.call('keypress', { key: 'BackSpace' }));
    return r;
  };
  const lookOf = home => JSON.parse(fs.readFileSync(path.join(home, 'last-verb-scan.json'), 'utf8')).look;
  // (a) both ids of the same kind, on each backend kind
  for (const [name, kind] of [['macos fake', 'cg'], ['x11 fake', 'x11'], ['windows fake', 'hwnd']]) {
    const { f, home, V } = mkI({ fake: { name } }); const r = await field(V, f);
    ok(r.every(x => !x.isError) && f.st.keys.at(-1) === 'BackSpace' && f.st.keys[0] === 'End' && f.st.typed.length === 1, `(a) ${name}: the field sequence passes, all five calls (${r.map(x => x.isError ? 'REFUSED ' + text(x).slice(0, 90) : 'ok').join(' | ')})`);
    ok(lookOf(home).id === `${kind}:w-notes`, `(a) ${name}: the look id carries its kind: ${lookOf(home).id}`);
  }
  // (a2) an id of an older memo (bare, no kind) is never compared: it is left out, the title decides
  { const { f, home, d, V } = mkI(); await V.call('scan', {}); const mf = path.join(home, 'last-verb-scan.json'); const m = JSON.parse(fs.readFileSync(mf, 'utf8')); m.look.id = 'w-notes-OLD'; fs.writeFileSync(mf, JSON.stringify(m));
    const V2 = createVerbs(d, { home }); const r = await V2.call('keypress', { key: 'End' }); ok(!r.isError && f.st.keys.length === 1, '(a2) a bare id in an older memo is ignored: sent on application + title'); }
  // (b) the scan gave one kind (the stack could not be read: the id came from state, kind ax) and the front read gives another (cg): application + title decide, and the look takes the new kind
  { const { f, home, V } = mkI(); f.st.stackFail = 'the window server did not answer'; await V.call('scan', {}); ok(lookOf(home).id === 'ax:w-notes', `(b) the stack was unreadable at scan time: the look id came from state() and says so: ${lookOf(home).id}`);
    f.st.stackFail = ''; let r = await V.call('keypress', { key: 'End' }); ok(!r.isError && f.st.keys.at(-1) === 'End', `(b) the front read gives cg: ids of different kinds are not compared, same application and title: sent — ${text(r).slice(0, 100)}`);
    ok(lookOf(home).id === 'cg:w-notes', `(b) the look now holds the front's kind: ${lookOf(home).id}`);
    f.st.notesId = 'w-notes2'; r = await V.call('keypress', { key: 'BackSpace' }); ok(r.isError && /^keypress: no_target: the front window of "Notes" is not the window you scanned/.test(text(r)) && f.st.keys.length === 1, '(b) and from then on the id protects: another window of Notes (another cg id) is refused'); }
  // (c) the first call has no id (nothing could say one), the second has one
  { const { f, home, V } = mkI({ fake: { ids: false } }); await V.call('scan', {}); ok(lookOf(home).id === 'cg:w-notes', '(c) scan: look id cg:w-notes');
    f.st.stackFail = 'busy'; let r = await V.call('keypress', { key: 'End' }); ok(!r.isError && f.st.keys.length === 1, '(c) first call: the front read gave no id: same application and title, sent');
    ok(lookOf(home).id === 'cg:w-notes', '(c) the look keeps the id it had when the front had none');
    f.st.stackFail = ''; r = await V.call('keypress', { key: 'BackSpace' }); ok(!r.isError && f.st.keys.length === 2, '(c) second call: the front read gives the SAME id: sent');
    f.st.stackFail = 'busy'; await V.call('keypress', { key: 'Home' }); f.st.stackFail = ''; f.st.notesId = 'w-notes2'; r = await V.call('keypress', { key: 'Tab' });
    ok(r.isError && f.st.keys.length === 3 && /no_target/.test(text(r)), '(c) with the id back and DIFFERENT from the look: refused'); }
  // (d) the title changes after our own send, the id stays
  { const { f, home, V } = mkI({ fake: { ids: false } }); await V.call('scan', {}); await V.call('click', { selector: 'e1' }); const t0 = lookOf(home).window;
    let r = await V.call('keypress', { key: 'Enter' }); ok(!r.isError && f.st.status === 'entered', `(d) Enter sent; the document retitled itself ("${t0}" -> "Notes — ${f.st.status}")`);
    ok(lookOf(home).window === 'Notes — entered', `(d) the look was refreshed after our own send: ${JSON.stringify(lookOf(home).window)}`);
    r = await V.call('keypress', { key: 'End' }); ok(!r.isError && f.st.keys.length === 2, '(d) the next no-address key passes');
    // the refresh matters when ids are missing later: the new title is the look's title
    f.st.stackFail = 'busy'; f.st.status = 'entered'; r = await V.call('keypress', { key: 'Home' });
    ok(!r.isError && f.st.keys.length === 3, '(d) a later read with no stack id: the refreshed title is what it is compared with: sent');
    f.st.stackFail = ''; f.st.status = 'someone else typed'; r = await V.call('keypress', { key: 'Home' }); ok(!r.isError, '(d) the id path ignores a title that changed by itself (same window id)'); }
  // (d2) no refresh when the id changed during the send (another window of the application came forward while we sent): the look stays
  { const { f, home, V } = mkI(); await V.call('scan', {});
    const origKey = f.backend.key; f.backend.key = async c => { await origKey(c); f.st.notesId = 'w-notes2'; };   // the key lands, then the other window comes forward
    let r = await V.call('keypress', { key: 'End' }); ok(!r.isError, '(d2) the key was verified against the window it went to');
    ok(lookOf(home).id === 'cg:w-notes', `(d2) the look was NOT refreshed to the window that came forward: ${lookOf(home).id}`);
    f.backend.key = origKey; r = await V.call('keypress', { key: 'Home' }); ok(r.isError && /no_target/.test(text(r)) && f.st.keys.length === 1, '(d2) the next no-address key is refused'); }
  // (e) another window of the same application comes forward
  { const { f, V } = mkI(); await V.call('scan', {}); await V.call('keypress', { key: 'End' }); await V.call('type', { text: 'x', app: 'Notes' }); f.st.notesId = 'w-notes2'; const n = sent(f);
    for (const [v, a] of [['keypress', { key: 'BackSpace' }], ['type', { text: 'y' }], ['paste', { text: 'p' }], ['run_shortcut', { shortcut: 'Ctrl+K' }], ['scroll', { direction: 'down' }]]) {
      const r = await V.call(v, a); ok(r.isError && /^[a-z_]+: no_target: the front window of "Notes" is not the window you scanned/.test(text(r)), `(e) ${v}: another window of Notes in front: refused`); }
    ok(sent(f) === n && f.st.scrolls.length === 0, '(e) nothing was sent');
    const r2 = await V.call('type', { text: 'z', app: 'Notes' }); ok(!r2.isError, '(e) app: "Notes" is the way through, on purpose'); }
  // app: after a successful `type app:` a following no-address key is allowed while that window stays in front (also with no scan at all), and not once another window is in front
  { const { f, V } = mkI(); let r = await V.call('type', { text: 'a', app: 'Notes' }); ok(!r.isError, 'app: with no scan at all: typed');
    r = await V.call('keypress', { key: 'End' }); ok(!r.isError && f.st.keys.at(-1) === 'End', 'app: the window just typed into stays the look: the next no-address key is allowed');
    f.st.notesId = 'w-notes2'; r = await V.call('keypress', { key: 'Home' }); ok(r.isError && /no_target/.test(text(r)), 'app: another window of Notes in front: refused');
    f.st.notesId = 'w-notes'; f.st.front = 'Finder'; r = await V.call('keypress', { key: 'Home' }); ok(r.isError && /^keypress: no_target: the front application is "Finder"/.test(text(r)), 'app: another application in front: refused'); }
  { const { f, V } = mkI(); await V.call('scan', {}); f.st.front = 'Finder'; let r = await V.call('type', { text: 'a', app: 'Finder' }); ok(!r.isError, 'scan of Notes, then type app: "Finder": typed on purpose');
    r = await V.call('keypress', { key: 'End' }); ok(!r.isError, 'the Finder window just typed into is a look too: a no-address key is allowed while it stays in front');
    f.st.front = 'Notes'; r = await V.call('keypress', { key: 'Home' }); ok(!r.isError, '...and the window of the scan is still a look: allowed with Notes in front');
    f.st.notesId = 'w-notes2'; r = await V.call('keypress', { key: 'Tab' }); ok(r.isError && /no_target: the front window of "Notes"/.test(text(r)), '...but another window of Notes is neither');
    await V.call('scan', {}); f.st.front = 'Finder'; r = await V.call('keypress', { key: 'Home' }); ok(r.isError && /no_target: the front application is "Finder"/.test(text(r)), 'a new scan is a new look: the Finder window typed into earlier is no longer one'); }
  // fail-closed stays: an unreadable front window refuses, and the preflight switch does not turn the rule off
  { const { f, V } = mkI(); await V.call('scan', {}); await V.call('keypress', { key: 'End' }); f.st.frontUnreadable = 'osascript timed out'; const r = await V.call('keypress', { key: 'Home' }); ok(r.isError && /could not be read/.test(text(r)) && f.st.keys.length === 1, 'an unreadable front window still refuses after a successful send'); }
  { process.env.NEXUS_DESKTOP_PREFLIGHT = 'off'; try { const { f, V } = mkI(); await V.call('scan', {}); await V.call('keypress', { key: 'End' }); f.st.notesId = 'w-notes2'; const r = await V.call('keypress', { key: 'Home' }); ok(r.isError && f.st.keys.length === 1, 'NEXUS_DESKTOP_PREFLIGHT=off: the keys rule is still on after a successful send'); } finally { delete process.env.NEXUS_DESKTOP_PREFLIGHT; } }
  // pure parts
  { const t = (id, w = 100, h = 100, layer = 0) => ({ id, app: 'TextEdit', pid: 7, x: 0, y: 0, w, h, layer });
    ok(pickFront([t('1', 12, 12), t('2')], { pid: 7 })?.id === '2', 'pickFront: a tiny helper window in front of the document is not the front window (JXA_FRONT_FRAME bound)');
    ok(pickFront([t('1', 12, 12)], { pid: 7 }) === null && pickFront([t('1', 600, 20)], { pid: 7 })?.id === '1', 'pickFront (rc5, rule c): a window under 40 px both ways is never the window (a speck, no answer); a thin strip alone still is (no empty answer from a filter)');
    ok(pickOwner([t('1', 12, 12), t('2')], 'TextEdit', 'x')?.id === '2' && pickFront([t('9', 400, 300, 24), t('2')], { pid: 7 })?.id === '2', 'pickOwner and pickFront take the same ordinary window; a window above layer 0 is not a front window');
    ok(idKindFor('macos', 'stack') === 'cg' && idKindFor('macos', 'state') === 'ax' && idKindFor('x11', 'state') === 'x11' && idKindFor('x11', 'stack') === 'x11' && idKindFor('windows', 'state') === 'hwnd' && idKindFor('windows', 'stack') === 'hwnd', 'idKindFor: the kind per backend and source');
    ok(tagId('cg', '12') === 'cg:12' && tagId('cg', '') === undefined && idKindOf('cg:12') === 'cg' && idKindOf('12') === undefined && idKindOf('name:App::Title') === 'name', 'tagId / idKindOf');
    ok(sameWindow({ id: 'cg:5', app: 'A', title: 'T' }, { id: 'x11:5', app: 'A', title: 'T' }) && !sameWindow({ id: 'cg:5', app: 'A', title: 'T' }, { id: 'x11:5', app: 'A', title: 'U' }) && !sameWindow({ id: 'cg:5', app: 'A' }, { id: 'cg:6', app: 'A' }), 'sameWindow: ids of different kinds are not compared (title decides); ids of one kind decide');
    ok(sameWindow({ id: '5', app: 'A', title: 'T' }, { id: '6', app: 'A', title: 'T' }) && !sameWindow({ id: '5', app: 'A', title: 'T' }, { id: '5', app: 'B', title: 'T' }), 'sameWindow: a bare id (no kind) is never compared');
    ok(compareWindows({ id: 'cg:5', app: 'A' }, { id: 'cg:5', app: 'A' }).by === 'ids' && compareWindows({ id: 'cg:5', app: 'A', title: 'T' }, { id: 'ax:5', app: 'A', title: 'T' }).by === 'title' && compareWindows({ app: 'A' }, { app: 'A', title: 'T' }).by === 'app', 'compareWindows says by which path'); }
  // the report behind `doctor --front`: ids with their kind, the windows of the front application, NO titles
  { const { f, home, d, V } = mkI(); await V.call('scan', {});
    const r = await d.handle({ action: 'verb_front_report', screenshot: false }); const rep = JSON.parse(r.content[0].text); const raw = r.content[0].text;
    ok(rep.backend === 'macos fake' && rep.front.app === 'Notes' && rep.state_source.id === 'ax:w-notes' && rep.stack_source.picked_id === 'cg:w-notes' && rep.resolved.id === 'cg:w-notes', `report: the id from each source, with its kind (state ${rep.state_source.id}, stack ${rep.stack_source.picked_id}, rule ${rep.resolved.id})`);
    const w = rep.stack_source.windows_of_front_application; ok(w.length === 1 && w[0].id === 'cg:w-notes' && w[0].picked === true && w[0].size[0] === 1600 && w[0].layer === null && typeof w[0].title_len === 'number' && /^[0-9a-f]{8}$/.test(w[0].title_hash), 'report: the windows of the front application with id, layer, size and a title length + hash');
    ok(!raw.includes('Notes —') && !raw.includes('idle') && /"title_len":\d+/.test(raw), 'report: no window title anywhere in it');
    const lines = frontReportLines(rep, JSON.parse(fs.readFileSync(path.join(home, 'last-verb-scan.json'), 'utf8')));
    ok(lines.some(l => /sameWindow\(front, look\): true +by ids \(cg = cg: cg:w-notes == cg:w-notes\)/.test(l)) && !lines.join('\n').includes('Notes —'), `report lines: sameWindow by ids — ${lines.find(l => /^sameWindow/.test(l))}`);
    f.st.notesId = 'w-notes2'; const rep2 = JSON.parse((await d.handle({ action: 'verb_front_report', screenshot: false })).content[0].text);
    ok(frontReportLines(rep2, JSON.parse(fs.readFileSync(path.join(home, 'last-verb-scan.json'), 'utf8'))).some(l => /sameWindow\(front, look\): false +by ids/.test(l)), 'report: another window in front -> false, by ids');
    ok(!rows(home).some(x => x.ok && /^(left_click|type|key|mouse_move|scroll)/.test(x.action)) && f.st.clicks.length === 0 && sent(f) === 0, 'the report sent nothing to the desktop'); }
}
// ── gate 6c: WHICH WINDOW IS "THE WINDOW" (rc5): the text-input bubbles of the field, the rule's clauses, and `app` on every key verb ────────────────────────────────
//    Field: TextEdit, one typed character: three layer-0 windows, front first: bubble 60x45 (untitled), bubble 44x22 (untitled), the document 646x418 (titled). The front read took the first one.
{
  const A = 'TextEdit'; const W = (id, w, h, title, o = {}) => ({ id, app: A, pid: 7, x: 10, y: 10, w, h, layer: 0, ...(title ? { title } : {}), ...o });
  const ids = r => r.ordered.map(w => w.id).join();
  const FIELD = [W('b60', 60, 45), W('b44', 44, 22), W('doc', 646, 418, 'Untitled')];
  // (1) the exact field fixture, pure
  { const ex = explainFront(FIELD, { pid: 7 }); ok(ex.pick?.id === 'doc' && ex.why === 'titled' && ex.skipped.map(k => `${k.win.id}:${k.why}`).sort().join() === 'b44:tiny,b60:bubble-sized', `field fixture (bubble 60x45, bubble 44x22, document 646x418 titled): the document is the front window (why ${ex.why}; skipped ${ex.skipped.map(k => `${k.win.id}:${k.why}`)})`);
    ok(pickFront(FIELD, { pid: 7 })?.id === 'doc' && pickOwner(FIELD, A, 'Untitled')?.id === 'doc' && pickOwner(FIELD, A, '')?.id === 'doc', 'the scan owner pick and the front read take the same window (the document) for the field fixture');
    // the same screen at Retina scale: the controller measures in screenshot pixels for both
    ok(pickFront(stackToPx(FIELD.map(w => ({ ...w, x: w.x * 2, y: w.y * 2, w: w.w * 2, h: w.h * 2 })), 2), { pid: 7 })?.id === 'doc', 'the same window set in screen units at scale 2 (converted to pixels first): the document'); }
  // (2) clause (b): nothing has a title (Screen Recording withheld)
  ok(pickFront([W('b60', 60, 45), W('b44', 44, 22), W('doc', 646, 418)], { pid: 7 })?.id === 'doc', 'no title anywhere: the document-sized window, not the newest bubble');
  { const r = chooseRealWindow([W('a', 150, 100), W('b', 190, 110), W('c', 90, 60)]); ok(r.why === 'largest' && ids(r) === 'b,a,c', `only untitled windows, none document-sized (all under ${MIN_DOCUMENT_W}x${MIN_DOCUMENT_H}): the LARGEST by area is the window (${ids(r)})`); }
  { const r = chooseRealWindow([W('front', 300, 200), W('back', 900, 700)]); ok(r.why === 'document-sized' && ids(r) === 'front,back', 'two untitled document-sized windows: the FRONT-most (the largest would hide a switch between two documents)'); }
  // (3) clause (a) edges: a real untitled document in front of a titled one; a titled palette; the minimum sizes
  ok(pickFront([W('new', 500, 400), W('doc', 646, 418, 'Untitled')], { pid: 7 })?.id === 'new', 'a real untitled 500x400 window with an empty title in front of a titled one is still the front window');
  ok(pickFront([W('pal', 100, 80, 'Colors'), W('doc', 646, 418, 'Report')], { pid: 7 })?.id === 'pal', 'a small TITLED palette in front of a large document counts as a window (titled and at least the tiny minimum)');
  ok(pickFront([W('edge', MIN_DOCUMENT_W, MIN_DOCUMENT_H), W('doc', 646, 418, 'D')], { pid: 7 })?.id === 'edge' && pickFront([W('edge', MIN_DOCUMENT_W - 1, MIN_DOCUMENT_H), W('doc', 646, 418, 'D')], { pid: 7 })?.id === 'doc' && pickFront([W('edge', MIN_DOCUMENT_W, MIN_DOCUMENT_H - 1), W('doc', 646, 418, 'D')], { pid: 7 })?.id === 'doc', `document size is ${MIN_DOCUMENT_W}x${MIN_DOCUMENT_H} (at least in both directions); one pixel under either is a bubble`);
  ok(pickFront([W('s', MIN_ORDINARY_PX, MIN_ORDINARY_PX, 'T'), W('doc', 646, 418, 'D')], { pid: 7 })?.id === 's' && pickFront([W('s', MIN_ORDINARY_PX - 1, MIN_ORDINARY_PX, 'T'), W('doc', 646, 418, 'D')], { pid: 7 })?.id === 'doc', `the tiny minimum is ${MIN_ORDINARY_PX} px: a titled window of exactly that is a window, one pixel less in a direction is skipped`);
  // (4) the application's main window (macOS: its title from state()): exactly one candidate with that title wins; two with the same title: the rule
  { const two = [W('p', 400, 300, 'Palette'), W('doc', 646, 418, 'Report')]; const ex = explainFront(two, { pid: 7, title: 'Report' });
    ok(ex.pick?.id === 'doc' && ex.why === 'main-window' && explainFront(two, { pid: 7 }).pick?.id === 'p' && explainFront([W('x', 400, 300, 'Same'), W('y', 646, 418, 'Same')], { pid: 7, title: 'Same' }).pick?.id === 'x', 'the main window (its title read from the system) is preferred when exactly one window has it; with no title or two of them, the rule decides'); }
  // (5) X11 and Windows: a stack with no layers is exempt from every size rule: unchanged (the front-most window, whatever its size)
  { const N = (id, w, h, title) => ({ id, app: A, pid: 7, x: 0, y: 0, w, h, ...(title ? { title } : {}) });
    ok(pickFront([N('b', 60, 45), N('t', 12, 12), N('doc', 646, 418, 'D')], { pid: 7 })?.id === 'b' && pickFront([N('t', 12, 12)], { pid: 7 })?.id === 't' && explainFront([N('b', 60, 45), N('doc', 646, 418, 'D')], { pid: 7 }).why === 'unfiltered', 'a stack with no layers (X11, Windows): no size rule, the front-most window as before');
    ok(chooseRealWindow([N('a', 5, 5), N('b', 9, 9)]).ordered.map(w => w.id).join() === 'a,b', 'no layers: the order is the stack order'); }
  // (6) above layer 0 is never a window; another application's windows are never candidates
  ok(pickFront([W('menu', 500, 300, 'M', { layer: 24 }), ...FIELD, { id: 'z', app: 'Other', pid: 9, x: 0, y: 0, w: 900, h: 700, layer: 0, title: 'O' }], { pid: 7 })?.id === 'doc', 'a window above layer 0 and another application\'s window are not candidates');

  // (7) on the fake macOS desktop: the field sequence, with the two bubbles in the stack in front of the document
  const mkL = (o = {}) => setup({ ...o, fake: { stack: true, layers: true, ...(o.fake ?? {}) } });
  const bubbles = (f, big = false) => { const s = f.scale; f.st.over.unshift({ id: 'bub-b', app: 'Notes', pid: 101, x: 300 * s, y: 300 * s, w: 44 * s, h: 22 * s }); f.st.over.unshift({ id: 'bub-a', app: 'Notes', pid: 101, x: 320 * s, y: 320 * s, w: (big ? 300 : 60) * s, h: (big ? 200 : 45) * s, ...(big ? { title: 'Notes — idle' } : {}) }); };
  { const { f, V } = mkL(); await V.call('scan', {}); await V.call('keypress', { key: 'End' }); await V.call('type', { text: 'x', app: 'Notes' }); bubbles(f);   // one typed character: the bubbles appear
    const n = f.st.keys.length; const r = await V.call('keypress', { key: 'BackSpace' }); ok(!r.isError && f.st.keys.length === n + 1 && f.st.keys.at(-1) === 'BackSpace', `the field sequence with the bubbles up: the no-address BackSpace after the typed character is sent — ${text(r).slice(0, 100)}`);
    const t = await V.call('type', { text: 'y' }); ok(!t.isError, 'and a no-address type too'); }
  { const { f, V } = mkL(); await V.call('scan', {}); bubbles(f, true);   // control: a 300x200 window of the application is a real other window (titled like the document, so no main-window preference applies): refused
    const r = await V.call('keypress', { key: 'BackSpace' }); ok(r.isError && /^keypress: no_target: the front window of "Notes" is not the window you scanned/.test(text(r)) && f.st.keys.length === 0, 'control: a real 300x200 window of the application in front is another window: refused, nothing sent'); }
  { const { f, V } = mkL(); bubbles(f); await V.call('scan', {}); const r = await V.call('keypress', { key: 'End' }); ok(!r.isError, 'a scan taken while the bubbles are up names the document too: the next key is sent'); }
  // (8) the report behind doctor --front says which window the rule took and why, and lists the bubbles as skipped
  { const { f, home, d, V } = mkL(); await V.call('scan', {}); bubbles(f); const rep = JSON.parse((await d.handle({ action: 'verb_front_report', screenshot: false })).content[0].text);
    const lines = frontReportLines(rep, JSON.parse(fs.readFileSync(path.join(home, 'last-verb-scan.json'), 'utf8'))); const all = lines.join('\n');
    ok(rep.stack_source.picked_id === 'cg:w-notes' && rep.stack_source.pick_why === 'main-window' && rep.resolved.id === 'cg:w-notes', `report: the rule picked the document (${rep.stack_source.picked_id}), why ${rep.stack_source.pick_why}`);
    ok(/why the rule picked it: the application's main window/.test(all) && (all.match(/skipped \(bubble-sized\)/g) ?? []).length === 1 && (all.match(/skipped \(tiny\)/g) ?? []).length === 1 && /sameWindow\(front, look\): true/.test(all) && !all.includes('Notes —'), `report lines: why + the skipped bubbles + sameWindow true, no title:\n    ${lines.filter(l => /why the rule|skipped|^  [* ]/.test(l)).join('\n    ')}`); }

  // ── DEFECT 3: `app` on every key verb, matching (allowed, the look is refreshed) and not matching (refused), with the bubbles up (the id of the front window is never compared on the app path) ──
  const KEYV = [['type', { text: 'k' }, f => f.st.typed.length], ['paste', { text: 'p' }, f => f.st.typed.length], ['keypress', { key: 'BackSpace' }, f => f.st.keys.length], ['run_shortcut', { shortcut: 'Ctrl+K' }, f => f.st.keys.length], ['scroll', { direction: 'down' }, f => f.st.scrolls.length]];
  for (const [verb, args, count] of KEYV) {
    // matching, no address, and the front window is not the one scanned (another window of Notes in front): allowed because the caller named the application
    { const { f, home, V } = mkL(); await V.call('scan', {}); f.st.notesId = 'w-notes2'; const n = count(f); const r = await V.call(verb, { ...args, app: 'Notes' });
      ok(!r.isError && count(f) === n + 1, `${verb} app "Notes" matching, no address, another window of Notes in front: allowed — ${text(r).split('\n')[0].slice(0, 80)}`);
      const lk = JSON.parse(fs.readFileSync(path.join(home, 'last-verb-scan.json'), 'utf8')).look; ok(lk.id === 'cg:w-notes', `${verb}: a window named on purpose does not replace the scan's look (${lk.id}); it is remembered as the typed-into look`);
      if (verb !== 'type') { const r2 = await V.call(verb, args); ok(!r2.isError, `${verb}: the next no-address call is allowed while that window stays in front`); }
      f.st.notesId = 'w-notes'; const r3 = await V.call(verb, args); ok(!r3.isError, `${verb}: ...and again once the scanned window is back in front (the look)`); }
    // matching with the bubbles in front
    { const { f, V } = mkL(); await V.call('scan', {}); bubbles(f); const n = count(f); const r = await V.call(verb, { ...args, app: 'Notes' }); ok(!r.isError && count(f) === n + 1, `${verb} app "Notes" with the text-input bubbles up: allowed`); }
    // not matching: refused, nothing sent, the refusal names the application
    { const { f, V } = mkL(); await V.call('scan', {}); const n = count(f); const r = await V.call(verb, { ...args, app: 'Finder' });
      ok(r.isError && new RegExp(`^${verb}: no_target: the front application is "Notes", not "Finder" \\(the application you named with app\\)`).test(text(r)) && count(f) === n, `${verb} app "Finder" not matching (Notes in front): refused, nothing sent — ${text(r).slice(0, 100)}`); }
  }
}

// ── gate 7: the dialog watchdog (a permission dialog is reported, never clicked past) ───────────────────────────────────────────
{
  const { f, V } = setup({ dopts: {} }); f.st.dialogs = [{ proc: 'UserNotificationCenter', title: 'Allow?', text: '"Terminal" would like to control this computer' }];
  const c = await V.call('click', { x: 100, y: 100 }); ok(c.isError && /not performed/.test(text(c)) && f.st.clicks.length === 0, `dialog watchdog: a mutating verb is not performed while a system dialog is open — ${text(c).slice(0, 100)}`);
  const s = await V.call('scan', {}); ok(!s.isError && /NOTE:/.test(text(s)), 'dialog watchdog: a read verb runs and carries a note');
}
// ── gate 8: STATE-BOUND ACTIONS (0.15): state_id, and the live preflight before an addressed pointer action ────────────────────────────────────────
//    Fake desktops only (macOS-like at scale 2, Windows-like at scale 1): the X11 run is in verbs-x11.mjs. A refusal must send NOTHING (the fake counts every input it receives).
{
  const pre = r => { const m = text(r).split('\n').find(l => /^preflight: /.test(l)); return m ? JSON.parse(m.slice('preflight: '.length)) : null; };
  const inputs = f => f.st.clicks.length + f.st.typed.length + f.st.keys.length + f.st.scrolls.length + f.st.hovers;
  const mk = (o = {}) => setup({ ...o, fake: { stack: true, ...(o.fake ?? {}) } });
  const lastRow = home => rows(home).filter(r => r.ref).at(-1);
  const memoOf = home => JSON.parse(fs.readFileSync(path.join(home, 'last-verb-scan.json'), 'utf8'));

  // state id + memo
  { const { f, home, V } = mk(); let x = await V.call('scan', {});
    const sid = /— state (s\d+-[0-9a-f]{8})$/m.exec(text(x))?.[1]; ok(!!sid, `scan: the header carries a state id (${sid})`);
    const memo = memoOf(home);
    ok(memo.state_id === sid && memo.seq === 1 && memo.acts === 0 && memo.owner?.id === 'w-notes' && memo.owner.pid === 101 && memo.owner.app === 'Notes' && /^[0-9a-f]{8}$/.test(memo.owner.th) && memo.owner.x === 200 && memo.owner.w === 800, `memo: state id, counter, owner window id/pid/app/title hash/frame in screenshot pixels — ${JSON.stringify(memo.owner)}`);
    ok(!JSON.stringify(memo.owner).includes('Notes —'), 'memo: the owner holds a title HASH, not the title');
    x = await V.call('scan', {}); const sid2 = /— state (s\d+-[0-9a-f]{8})$/m.exec(text(x))?.[1]; ok(/^s2-/.test(sid2) && sid2 !== sid, `a second scan has a new state id (${sid2}); the counter continues`);
    const V2 = createVerbs(createDesktop({ mode: 'real', home, backend: f.backend, maxWidth: 1280, failsafe: 'off' }), { home }); x = await V2.call('scan', {}); ok(/— state s3-/.test(text(x)), 'the counter continues across a new process (kept in the memo file)');
    x = await V2.call('scan', { snapshot: { countOnly: true } }); ok(/"state_id":"s4-/.test(text(x)), 'scan countOnly returns the state id too'); }

  // unchanged window: all three ok, then batching, audit
  { const { f, home, V } = mk(); await V.call('scan', {}); const sid = memoOf(home).state_id;
    let r = await V.call('click', { selector: 'e1', state_id: sid }); let p = pre(r);
    ok(!r.isError && p && p.identity === 'ok' && p.bounds === 'ok' && p.topmost === 'ok' && typeof p.ms === 'number', `unchanged window: the click acts and reports ok / ok / ok — ${JSON.stringify(p)}`);
    ok(f.st.clicks.length === 1 && !/preflight/.test(text(r).split('\n')[0]), 'the action line is unchanged; the preflight is its own trailing part');
    r = await V.call('hover', { ref: 'e2', state_id: sid }); p = pre(r); ok(!r.isError && p?.topmost === 'ok', 'a second verb after the same scan passes its own preflight (batching)');
    r = await V.call('click', { selector: 'e2' }); ok(!r.isError && pre(r)?.identity === 'ok' && f.st.clicks.length === 2, 'a third: acting does not make the scan stale');
    const lr = rows(home).filter(x => x.ref && x.action === 'left_click');
    ok(lr.length === 2 && lr[0].state_id === sid && lr[0].ref === 'e1' && lr[0].preflight === 'ok' && lr[0].acts === 0 && lr[1].acts === 2 && lr[1].preflight_checks?.topmost === 'ok', `audit: state_id, ref, preflight outcome and the mutating-action counter (${lr.map(x => `${x.ref}:acts ${x.acts}`)})`);
    ok(memoOf(home).acts === 3, 'the counter of mutating actions since the scan is kept in the memo (3) and never refused on');
    r = await V.call('click', { x: 300, y: 236 }); ok(!r.isError && pre(r) === null, 'a click at x,y with no address is not bound and carries no preflight'); }

  // moved / resized
  { const { f, home, V } = mk(); await V.call('scan', {}); const n0 = inputs(f);
    f.win.x += 40;   // 20 screenshot pixels at scale 2
    const r = await V.call('click', { selector: 'e1' }); const t = text(r);
    ok(r.isError && t === 'click: stale: the window of e1 moved or was resized since the scan; scan again' && inputs(f) === n0, `moved: refused, one line, no input sent — ${t}`);
    const lr = lastRow(home); ok(lr && lr.ok === false && lr.err_class === 'stale' && lr.preflight === 'stale: the window of e1 moved or was resized since the scan; scan again' && lr.preflight_checks.bounds.startsWith('failed') && lr.ref === 'e1' && lr.state_id, 'moved: the refusal is audited with state_id, ref and the line');
    f.win.x -= 40; f.win.x += 2;   // 1 screenshot pixel: inside the 2 px tolerance
    const ok1 = await V.call('click', { selector: 'e1' }); ok(!ok1.isError, 'a frame that differs by 1 px is inside the tolerance'); f.win.x -= 2; f.win.w += 10;   // 5 px wider
    const r2 = await V.call('hover', { selector: 'e1' }); ok(r2.isError && /moved or was resized/.test(text(r2)) && f.st.hovers === 0, 'resized by 5 px: refused (hover)'); }
  // gone
  { const { f, home, V } = mk(); await V.call('scan', {}); const n0 = inputs(f); f.st.gone.push('w-notes');
    const r = await V.call('click', { selector: 'e1' }); ok(r.isError && text(r) === 'click: stale: the window of e1 is gone; scan again' && inputs(f) === n0, `gone: refused, no input — ${text(r)}`);
    const lr = lastRow(home); ok(lr.preflight_checks.identity.startsWith('failed') && /not_checked/.test(lr.preflight_checks.bounds), 'gone: identity failed, the others say not_checked'); }
  // covered
  { const { f, V } = mk(); await V.call('scan', {}); const n0 = inputs(f);
    f.st.over.push({ id: 'w-mail', app: 'Mail', pid: 303, x: 300 * 2, y: 150 * 2, w: 400 * 2, h: 300 * 2 });   // screenshot [300,150]-[700,450] holds the click point of e1 (390,175)
    let r = await V.call('click', { selector: 'e1' }); ok(r.isError && text(r) === 'click: covered: "Mail" is on top of e1 at 390,175; scan again or bring the window forward' && inputs(f) === n0, `covered: refused, names the application on top, no input — ${text(r)}`);
    f.st.over[0].min = true; r = await V.call('click', { selector: 'e1' }); ok(!r.isError, 'a minimised window over the point does not cover it');
    f.st.over[0].min = false; f.st.over[0].x = 900 * 2; r = await V.call('click', { selector: 'e1' }); ok(!r.isError, 'a window that does not hold the point does not cover it');
    f.st.over[0].x = 300 * 2; const n1 = inputs(f);
    r = await V.call('scroll', { selector: 'e1', direction: 'down' }); ok(r.isError && /^scroll: covered/.test(text(r)) && f.st.scrolls.length === 0, 'scroll is gated the same way');
    r = await V.call('type', { selector: 'e1', text: 'zz' }); ok(r.isError && /^type: covered/.test(text(r)) && f.st.typed.length === 0, 'type with an address: the click that focuses it is refused, nothing is typed');
    r = await V.call('keypress', { key: 'a', selector: 'e1' }); ok(r.isError && /^keypress: covered/.test(text(r)) && f.st.keys.length === 0, 'keypress with an address is gated');
    r = await V.call('run_shortcut', { shortcut: 'Ctrl+K', selector: 'e1' }); ok(r.isError && /^run_shortcut: covered/.test(text(r)) && f.st.keys.length === 0, 'run_shortcut with an address is gated');
    r = await V.call('paste', { text: 'p', selector: 'e1' }); ok(r.isError && /^paste: covered/.test(text(r)) && f.st.typed.length === 0, 'paste with an address is gated');
    ok(inputs(f) === n1, 'none of the six refused verbs sent any input');
    for (const [v, a] of [['grab', { selector: 'e1' }], ['get_content', { selector: 'e1' }], ['screenshot', { selector: 'e1' }]]) { const y = await V.call(v, a); ok(!y.isError && pre(y) === null, `${v} is a reading verb: not gated, no preflight`); } }
  // a full-screen system overlay above layer 0 (macOS): looked through, named in the notes and in the audit row; a real cover still refuses
  { const { f, home, V } = mk(); await V.call('scan', {}); const n0 = inputs(f);
    f.st.over.push({ id: 'w-ov', app: 'Screenshot', pid: 300, layer: 24, x: 0, y: 0, w: 1280 * 2, h: 800 * 2 }); f.st.stackCtx = { displays: [{ x: 0, y: 0, w: 1280 * 2, h: 800 * 2 }], frontPid: 102, frontApp: 'Finder' };
    let r = await V.call('click', { selector: 'e1' }); let p = pre(r);
    ok(!r.isError && f.st.clicks.length === 1 && p.topmost === 'ok' && p.notes?.[0] === 'ignored a full-screen overlay of "Screenshot" at layer 24', `controller path: a full-screen overlay is looked through and named — ${JSON.stringify(p.notes)}`);
    const lr = lastRow(home); ok(lr.preflight === 'ok' && lr.preflight_checks.notes?.[0] === 'ignored a full-screen overlay of "Screenshot" at layer 24', 'audit: the ignored overlay is in the row (preflight_checks.notes)');
    f.st.over.unshift({ id: 'w-mail', app: 'Mail', pid: 303, layer: 8, x: 300 * 2, y: 150 * 2, w: 400 * 2, h: 300 * 2 });
    r = await V.call('click', { selector: 'e1' }); ok(r.isError && /^click: covered: "Mail"/.test(text(r)) && f.st.clicks.length === 1, 'controller path: a real panel above it still covers (refused, nothing sent)');
    f.st.over.shift(); f.st.stackCtx = null; r = await V.call('click', { selector: 'e1' }); ok(!r.isError && inputs(f) > n0, 'no display context from the backend: the bounding box of the ordinary windows is used, still allowed'); }
  // state_id mismatch
  { const { f, home, V, calls } = mk(); await V.call('scan', {}); const old = memoOf(home).state_id; await V.call('scan', {}); const cur = memoOf(home).state_id;
    const c0 = calls.length; const n0 = inputs(f); const stack0 = f.st.stackCalls;
    const r = await V.call('click', { selector: 'e1', state_id: old }); ok(r.isError && text(r) === `click: stale: e1 was given with state ${old}, the current scan is ${cur}; scan again`, `state_id mismatch: ${text(r)}`);
    ok(inputs(f) === n0 && f.st.stackCalls === stack0 && !calls.slice(c0).some(k => !['systemDialogs', 'size'].includes(k)), `state_id mismatch: refused before any native call (backend calls after: ${calls.slice(c0).join(',') || 'none'})`);
    const lr = lastRow(home); ok(lr && lr.err_class === 'stale' && lr.ok === false && lr.state_id === cur && lr.state_id_given === old && lr.ref === 'e1' && /^stale: e1 was given/.test(lr.preflight), 'state_id mismatch: audited with BOTH ids (state_id = the current scan, state_id_given = what the caller passed), ref, the line');
    for (const [v, a] of [['grab', { selector: 'e1' }], ['type', { selector: 'e1', text: 'x' }], ['screenshot', { selector: 'e1' }], ['hover', { ref: 'e1' }]]) { const y = await V.call(v, { ...a, state_id: old }); ok(y.isError && /^[a-z]+: stale: e1 was given with state/.test(text(y)), `${v}: a stale state_id is refused too`); }
    const good = await V.call('click', { selector: 'e1', state_id: cur }); ok(!good.isError, 'the current state_id is accepted');
    const gr = rows(home).filter(r => r.action === 'left_click').at(-1); ok(gr && gr.ok === true && gr.state_id === cur && gr.state_id_given === cur, 'the acted click is audited with state_id and state_id_given (both the current id)');
    await V.call('click', { selector: 'e1' }); const nr = rows(home).filter(r => r.action === 'left_click').at(-1); ok(nr && nr.state_id === cur && !('state_id_given' in nr), 'a click with no state_id: state_id is the current scan, state_id_given is absent');
    const bad = await V.call('click', { selector: 'e1', state_id: '' }); ok(!bad.isError || /state_id must be/.test(text(bad)), 'an empty state_id is ignored or an argument error, never a crash');
    const nm = await V.call('workspace', { state_id: 'x' }); ok(!nm.isError && /not a workspace argument/.test(text(nm)), 'a verb with no address ignores state_id with a note (like any unknown argument)'); }
  // the switch
  { const { f, home, V } = mk(); await V.call('scan', {}); const cur = memoOf(home).state_id; f.win.x += 400;
    process.env.NEXUS_DESKTOP_PREFLIGHT = 'off';
    try { const r = await V.call('click', { selector: 'e1', state_id: cur }); const p = pre(r);
      ok(!r.isError && f.st.clicks.length === 1 && p && /^not_checked: the preflight is off/.test(p.identity) && /^not_checked/.test(p.bounds) && /^not_checked/.test(p.topmost), `NEXUS_DESKTOP_PREFLIGHT=off: acts as before, says not_checked (${p?.identity})`);
      const y = await V.call('click', { selector: 'e1', state_id: 's99-deadbeef' }); ok(y.isError && /^click: stale: e1 was given with state/.test(text(y)), 'with the preflight off the state_id comparison stays');
      const stacks = f.st.stackCalls; await V.call('scan', {}); ok(f.st.stackCalls - stacks === 1 && memoOf(home).owner === null && /off/.test(memoOf(home).ownerNote) && /^cg:/.test(memoOf(home).look.id ?? ''), 'with the preflight off the scan records no owner window; its one stack read is the keys rule\'s look id (the same source and kind as the front read), nothing more'); }
    finally { delete process.env.NEXUS_DESKTOP_PREFLIGHT; }
    ok(preflightEnabled({}) && preflightEnabled({ NEXUS_DESKTOP_PREFLIGHT: 'on' }) && !preflightEnabled({ NEXUS_DESKTOP_PREFLIGHT: 'off' }) && !preflightEnabled({ NEXUS_DESKTOP_PREFLIGHT: '0' }) && !preflightEnabled({ NEXUS_DESKTOP_PREFLIGHT: 'false' }) && !preflightEnabled({}, false) && preflightEnabled({ NEXUS_DESKTOP_PREFLIGHT: 'off' }, true), 'the switch: on by default, off|0|false|no turn it off, the option wins');
    const o = setup({ fake: { stack: true }, dopts: { preflight: false } }); await o.V.call('scan', {}); o.f.win.x += 400; const r2 = await o.V.call('click', { selector: 'e1' }); ok(!r2.isError && /preflight is off/.test(pre(r2).identity), 'createDesktop({ preflight: false }) turns it off too');
    const o3 = setup({ fake: { stack: true }, dopts: { preflight: true } }); await o3.V.call('scan', {}); o3.f.win.x += 400; process.env.NEXUS_DESKTOP_PREFLIGHT = 'off';
    try { const r3 = await o3.V.call('click', { selector: 'e1' }); ok(r3.isError && /moved or was resized/.test(text(r3)), 'the option (true) wins over the variable'); } finally { delete process.env.NEXUS_DESKTOP_PREFLIGHT; } }
  // honest not_checked
  { const { f, V } = mk({ fake: { stack: false } }); await V.call('scan', {}); const r = await V.call('click', { selector: 'e1' }); const p = pre(r);
    ok(!r.isError && f.st.clicks.length === 1 && [p.identity, p.bounds, p.topmost].every(v => /^not_checked: this backend cannot read the window stack/.test(v)), `a backend with no window stack: acts, all three say not_checked with the reason — ${p?.identity}`); }
  { const { f, home, V } = mk(); f.st.stackFail = 'the window server did not answer'; await V.call('scan', {}); const mm = memoOf(home);
    ok(mm.owner === null && /could not be read at scan time: the window server did not answer/.test(mm.ownerNote), 'the stack unreadable at scan time: no owner, and the memo says why');
    let r = await V.call('click', { selector: 'e1' }); let p = pre(r); ok(!r.isError && f.st.clicks.length === 1 && [p.identity, p.bounds, p.topmost].every(v => /^not_checked: the window stack could not be read at scan time/.test(v)), `...so the click acts and says not_checked with that reason — ${p?.identity.slice(0, 90)}`);
    f.st.stackFail = ''; await V.call('scan', {}); f.st.stackFail = 'timed out'; r = await V.call('click', { selector: 'e1' }); p = pre(r);
    ok(!r.isError && [p.identity, p.bounds, p.topmost].every(v => /^not_checked: the window stack could not be read: timed out/.test(v)), `the stack unreadable at action time: acts, not_checked with the reason — ${p?.identity}`); }
  { const { f, V } = mk(); f.st.gone.push('w-notes'); await V.call('scan', {}); const r = await V.call('click', { selector: 'e1' }); const p = pre(r);
    ok(!r.isError && [p.identity, p.bounds, p.topmost].every(v => /^not_checked: no window of "Notes" was in the window stack at scan time/.test(v)), 'no owner found at scan time: not_checked, never ok'); }
  // order: the gates that were there before still come first
  { const { f, home, V } = mk(); await V.call('scan', {}); let last = '';
    for (let i = 0; i < 20; i++) { const r = await V.call('click', { selector: 'e1' }); if (r.isError) { last = text(r); break; } }
    ok(/runaway guard/.test(last) && f.st.clicks.length === 15, `the runaway guard still counts addressed clicks (16th refused after ${f.st.clicks.length}): the counter and the state do not change the repeat key`);
    f.win.x += 400; const r = await V.call('click', { selector: 'e1' }); ok(r.isError && /runaway guard/.test(text(r)) && !/stale/.test(text(r)), 'the runaway guard answers before the preflight (the preflight is the last gate)');
    fs.writeFileSync(path.join(home, 'DESKTOP_STOP'), 'stopped by the user\n'); const s = await V.call('click', { selector: 'e1' }); ok(s.isError && /STOPPED/.test(text(s)), 'the stop file answers before the preflight'); }
  // Windows-like fake at scale 1: the same checks, and the honest note
  { const { f, V } = mk({ fake: { name: 'windows (fake)', scale: 1 } }); await V.call('scan', {}); let r = await V.call('click', { selector: 'e1' }); const p = pre(r);
    ok(!r.isError && p.identity === 'ok' && p.bounds === 'ok' && p.topmost === 'ok' && p.notes?.[0] === 'only windows with a title are in the stack', `Windows-like backend: ok / ok / ok and the note that only titled windows are in the stack — ${JSON.stringify(p.notes)}`);
    f.win.y += 30; r = await V.call('click', { selector: 'e1' }); ok(r.isError && /moved or was resized/.test(text(r)) && f.st.clicks.length === 1, 'Windows-like backend: moved -> refused'); }
}
// pure pieces: the three checks, the mac window list, the scripts, the Windows backend's stack ─────────────────────────────────────────────────────────────────────────────
{
  const o = { id: 'a', pid: 5, app: 'Notes', th: titleHash('t'), x: 100, y: 100, w: 400, h: 300 }; const b = { ref: 'e7', win: o, x: 300, y: 250 };
  const sp = (extra = []) => [...extra, { id: 'a', pid: 5, app: 'Notes', x: 100, y: 100, w: 400, h: 300 }, { id: 'z', app: 'Finder', x: 0, y: 0, w: 1280, h: 800 }];
  ok(evaluatePreflight(b, sp(), 3).out.topmost === 'ok' && !evaluatePreflight(b, sp(), 3).refusal, 'evaluatePreflight: unchanged -> ok');
  ok(evaluatePreflight(b, sp().map(w => w.id === 'a' ? { ...w, pid: 6 } : w), 3).refusal === 'stale: the window of e7 is gone; scan again', 'evaluatePreflight: the same window id with another process id is a different window (gone)');
  ok(evaluatePreflight(b, sp().map(w => w.id === 'a' ? { ...w, x: 102 } : w), 3).refusal === undefined && !!evaluatePreflight(b, sp().map(w => w.id === 'a' ? { ...w, x: 103 } : w), 3).refusal, 'evaluatePreflight: the tolerance is 2 px');
  ok(evaluatePreflight(b, sp([{ id: 'c', app: '', x: 250, y: 200, w: 100, h: 100 }]), 3).refusal === 'covered: another window is on top of e7 at 300,250; scan again or bring the window forward', 'evaluatePreflight: a covering window the stack could not name is "another window"');
  ok(evaluatePreflight(b, sp([{ id: 'c', app: '', x: 250, y: 200, w: 100, h: 100 }]), 3, id => (id === 'c' ? 'Helper' : '')).refusal.startsWith('covered: "Helper"'), 'evaluatePreflight: a name found later is used');
  ok(evaluatePreflight({ ...b, x: 5000, y: 5000 }, sp(), 3).out.topmost.startsWith('not_checked: the point is outside every window'), 'evaluatePreflight: a point outside every window is not_checked, not ok');
  ok(summarizePreflight({ out: { identity: 'ok', bounds: 'ok', topmost: 'ok', ms: 1 } }) === 'ok' && /^partial: topmost not_checked: x/.test(summarizePreflight({ out: { identity: 'ok', bounds: 'ok', topmost: 'not_checked: x', ms: 1 } })) && summarizePreflight(null) === 'not_run', 'summarizePreflight: ok / partial / not_run');
  ok(JSON.stringify(stackToPx([{ id: 'q', app: '', x: 200, y: 100, w: 800, h: 500 }], 2)) === JSON.stringify([{ id: 'q', app: '', x: 100, y: 50, w: 400, h: 250 }]), 'stackToPx halves screen units on a Retina display');
  ok(pickOwner([{ id: '1', app: 'Notes', title: 'A', x: 0, y: 0, w: 9, h: 9 }, { id: '2', app: 'Notes', title: 'B', x: 0, y: 0, w: 9, h: 9 }], 'notes', 'B').id === '2' && pickOwner([{ id: '1', app: 'Notes', x: 0, y: 0, w: 9, h: 9 }], 'Notes.app', 'zzz').id === '1' && pickOwner([], 'x', 'y') === null, 'pickOwner: the scanned title, else the frontmost window of the application');
  // the mac window list
  const raw = JSON.stringify([{ id: '9', pid: 1, app: 'Window Server', layer: 24, alpha: 1, x: 0, y: 0, w: 1440, h: 24 }, { id: '8', pid: 2, app: 'Mail', layer: 0, alpha: 1, title: 'Inbox', x: 10, y: 40, w: 600, h: 400 }, { id: '7', pid: 3, app: 'Ghost', layer: 0, alpha: 0, x: 0, y: 0, w: 99, h: 99 }, { id: '6', pid: 4, app: 'Saver', layer: 1000, alpha: 1, x: 0, y: 0, w: 99, h: 99 }, { id: '5', pid: 5, app: 'Empty', layer: 0, alpha: 1, x: 0, y: 0, w: 0, h: 0 }]);
  const st = parseMacWindowStack(raw); ok(st.length === 1 && st[0].id === '8' && st[0].app === 'Mail' && st[0].pid === 2 && st[0].title === 'Inbox', `parseMacWindowStack keeps real windows only (${st.map(w => w.app)}); the window server's own windows, transparent, screen-saver-level and empty ones are dropped`);
  let threw = false; try { parseMacWindowStack('nope'); } catch { threw = true; } ok(threw, 'parseMacWindowStack: an unreadable answer is an error (the check then says not_checked)');
  let parsed = true; try { new vm.Script(MAC_WINDOW_STACK_JXA); } catch { parsed = false; } ok(parsed && /CGWindowListCopyWindowInfo\(1 \| 16, 0\)/.test(MAC_WINDOW_STACK_JXA) && !/Private|SLS|CGS[A-Z]/.test(MAC_WINDOW_STACK_JXA), 'the mac window-stack script parses as JavaScript and uses only the public window list call (it can only RUN on a Mac)');
  // ── system overlays above layer 0 (field: an invisible full-screen "Screenshot" window at layer 24 refused every addressed click as covered) ──
  {
    const D1 = { x: 0, y: 0, w: 1470, h: 956 };
    const W = (id, pid, app, layer, x, y, w, h) => ({ id, pid, app, layer, alpha: 1, title: '', x, y, w, h });
    const raw = (wins, displays = [D1], frontPid = 10) => JSON.stringify({ windows: wins, displays, ...(frontPid === undefined ? {} : { front_pid: frontPid, front_app: 'Browser' }) });
    // the field stack, front first: eleven status items (layer 25), the menu bar strip (layer 24, the window server), the full-screen overlay (layer 24), then the ordinary windows
    const names = ['Control Center', 'Control Center', 'Control Center', 'Control Center', 'Control Center', 'Control Center', 'Control Center', 'Sync App', 'Model App', 'Spotlight', 'SystemUIServer'];
    const status = names.map((a, i) => W(`s${i}`, 200 + i, a, 25, Math.round(957 + i * 35.3), 0, i === 10 ? 160 : 31, 36));
    const overlay = W('ov', 300, 'Screenshot', 24, 0, 0, 1470, 956);
    const base = [...status, W('ws', 1, 'Window Server', 24, 0, 0, 1470, 36), overlay, W('b1', 10, 'Browser', 0, 0, 36, 700, 900), W('t1', 20, 'TextEdit', 0, 750, 100, 600, 600)];
    const ev = (json, pt, f = 1, ownerApp = 'TextEdit') => { const st = parseMacWindowStack(json); const px = stackToPx(st, f); const own = pickOwner(px, ownerApp, ''); return { own, st, r: evaluatePreflight({ ref: 'e2', win: own, x: pt[0], y: pt[1] }, px, 1, undefined, [], stackCtxToPx(st.ctx, f)) }; };
    const F = 1470 / 1280;   // the tool's screenshot space is 1280x832 for this display
    const pxPt = (x, y) => [Math.round(x / F), Math.round(y / F)];

    // the exact field case
    const stripped = JSON.stringify(base.map(({ layer, ...w }) => w));   // what the old code saw: no layer notion
    const old = ev(stripped, pxPt(1000, 300), F); ok(old.r.refusal === 'covered: "Screenshot" is on top of e2 at 871,261; scan again or bring the window forward', `field case, no layer notion (what every addressed click was): ${old.r.refusal}`);
    const now = ev(raw(base), pxPt(1000, 300), F);
    ok(!now.r.refusal && now.r.out.topmost === 'ok' && now.r.out.notes?.length === 1 && now.r.out.notes[0] === 'ignored a full-screen overlay of "Screenshot" at layer 24', `field case, with layers: allowed, and the overlay is named in the notes — ${JSON.stringify(now.r.out.notes)}`);
    ok(now.st.ctx.displays.length === 1 && stackCtxToPx(now.st.ctx, F).displays[0].w === 1280 && stackCtxToPx(now.st.ctx, F).displays[0].h === 832 && stackToPx(now.st, F).find(w => w.id === 'ov').w === 1280 && stackToPx(now.st, F).find(w => w.id === 'ov').h === 832, 'the display and the overlay are compared in ONE space: both 1280x832 screenshot pixels');
    ok(now.st.find(w => w.id === 'ov').layer === 24 && now.st.find(w => w.id === 'ov').pid === 300 && now.st.every(w => w.app !== 'Window Server'), 'the layer and the owner pid survive parsing; the window server is still dropped');
    // status items still cover; the strip does not; every point of a layer-0 window below the menu bar is reachable
    const st1 = ev(raw(base), pxPt(1000, 10), F); ok(st1.r.refusal === 'covered: "Control Center" is on top of e2 at 871,9; scan again or bring the window forward', `a point inside a status item is still covered: ${st1.r.refusal}`);
    const strip = ev(raw(base), pxPt(100, 10), F); ok(!strip.r.refusal && strip.r.out.topmost.startsWith('not_checked: the point is outside every window'), 'a point in the menu bar strip outside the status items: not covered (the strip is the window server)');
    let reach = 0, bad = 0; for (let x = 760; x < 1340; x += 40) for (let y = 110; y < 690; y += 40) { const e = ev(raw(base), pxPt(x, y), F); if (e.r.refusal) bad++; else reach++; }
    ok(bad === 0 && reach > 200, `every point of the target window below y=36 is reachable (${reach} points, ${bad} refused)`);
    // without displays (the older script): the bounding box of the windows at layer 0 and below is the measure
    const arr = JSON.stringify(base.map(w => ({ ...w }))); const nd = ev(arr, [900, 300]);
    ok(nd.st.ctx === undefined && !nd.r.refusal && nd.r.out.notes?.[0] === 'ignored a full-screen overlay of "Screenshot" at layer 24', 'display size unknown: the overlay is still recognised against the bounding box of the layer-0 windows');

    // what still covers (screen units = pixels here); the target window is 750,300 600x640
    const T0 = W('t1', 20, 'TextEdit', 0, 750, 300, 600, 640); const B0 = W('b1', 10, 'Browser', 0, 0, 36, 700, 900); const P = [900, 500];
    const cov = (extra, pt = P, displays = [D1], frontPid = 10) => ev(raw([...extra, B0, T0], displays, frontPid), pt);
    let c = cov([W('fs', 10, 'Browser', 8, 0, 0, 1470, 956)]); ok(c.r.refusal?.startsWith('covered: "Browser"'), 'a full-screen window of the FRONT application still covers');
    c = cov([W('fs', 20, 'TextEdit', 8, 0, 0, 1470, 956)]); ok(c.r.refusal?.startsWith('covered: "TextEdit"'), 'a full-screen window of the target\'s OWN application still covers');
    c = cov([W('fs', 30, 'Mail', 3, 0, 0, 1470, 956)]); ok(!c.r.refusal && c.r.out.notes?.length === 1, 'the same from another application is a system overlay: ignored, named');
    c = cov([W('dock', 400, 'Dock', 20, 0, 900, 1470, 56)], [900, 920]); ok(c.r.refusal?.startsWith('covered: "Dock"'), 'a Dock strip (layer 20) covers a point inside it');
    c = cov([W('pm', 40, 'Safari', 101, 850, 450, 200, 300)]); ok(c.r.refusal?.startsWith('covered: "Safari"'), 'a popup menu (layer 101, small) covers');
    c = cov([W('fp', 50, 'Mail', 3, 100, 100, 1300, 800)]); ok(c.r.refusal?.startsWith('covered: "Mail"'), 'a large floating panel (layer 3, not the whole screen) covers');
    c = cov([W('m94', 30, 'Mail', 8, 0, 0, 1470, 898)]); ok(c.r.refusal?.startsWith('covered: "Mail"') && 898 / 956 < 0.95, 'a window above layer 0 covering 94 % of the display (another application) covers');
    c = cov([W('m96', 30, 'Mail', 8, 0, 0, 1470, 918)]); ok(!c.r.refusal && 918 / 956 >= 0.95, '...and one covering 96 % counts as a whole-screen overlay');
    c = cov([W('ov', 300, 'Screenshot', 24, 0, 0, 1470, 956)], P, [D1], undefined); ok(!c.r.refusal && c.r.out.notes?.length === 1, 'front application not reported: taken from the front-most layer-0 window, the overlay is still recognised');
    // a second display
    const D2 = { x: 1470, y: 0, w: 1920, h: 1080 };
    c = cov([W('ov2', 300, 'Screenshot', 24, 1470, 0, 1920, 1080), W('pnl', 60, 'Mail', 8, 800, 400, 400, 300)], P, [D1, D2]);
    ok(c.r.refusal?.startsWith('covered: "Mail"') && !(c.r.out.notes ?? []).length, 'an overlay on a second display does not hide a real cover on the first (and is not reported: it never held the point)');
    c = cov([W('ov2', 300, 'Screenshot', 24, 1470, 0, 1920, 1080), W('ov1', 300, 'Screenshot', 24, 0, 0, 1470, 956)], P, [D1, D2]); ok(!c.r.refusal && c.r.out.notes?.length === 1, 'an overlay on each display: the one over the point is named, the other is not');
    // the pure function
    ok(!isSystemOverlay({ id: 'x', app: 'Screenshot', x: 0, y: 0, w: 99999, h: 99999 }, { id: 'o', app: 'TextEdit', th: 'x', x: 0, y: 0, w: 1, h: 1 }, [], undefined) && !isSystemOverlay({ id: 'x', app: 'Screenshot', layer: 0, x: 0, y: 0, w: 99999, h: 99999 }, { id: 'o', app: 'TextEdit', th: 'x', x: 0, y: 0, w: 1, h: 1 }, [], { displays: [D1], frontApp: 'Browser' }), 'isSystemOverlay: a window with no layer, or at layer 0, is never an overlay');
    // X11 / Windows stacks (no layers) keep today's behaviour: any visible window on top covers, whatever its size
    const noLayer = [{ id: 'big', app: '', x: 0, y: 0, w: 1280, h: 800 }, { id: 'a', app: '', x: 100, y: 100, w: 400, h: 300 }]; const bnd = { ref: 'e1', win: { id: 'a', app: '', th: 'x', x: 100, y: 100, w: 400, h: 300 }, x: 200, y: 200 };
    ok(evaluatePreflight(bnd, noLayer, 1, undefined, [], { displays: [{ x: 0, y: 0, w: 1280, h: 800 }], frontApp: 'x' }).refusal?.startsWith('covered:'), 'a stack with no layers (X11, Windows): a whole-screen window on top still covers, with or without a display context');
    ok(evaluatePreflight(bnd, noLayer, 1).refusal?.startsWith('covered:'), '...and with no context at all (the call every other backend makes)');
    // sameWindow
    ok(sameWindow({ id: 'cg:1', app: 'A' }, { id: 'cg:1', app: 'B' }) && !sameWindow({ id: 'cg:1', app: 'A' }, { id: 'cg:2', app: 'A' }) && sameWindow({ app: 'Notes', title: 'T' }, { app: 'notes', th: titleHash('T') }) && !sameWindow({ app: 'Notes', title: 'T' }, { app: 'Notes', title: 'U' }) && !sameWindow({ app: 'Notes', title: 'T' }, { app: 'Finder', title: 'T' }) && sameWindow({ app: 'Notes' }, { app: 'Notes', title: 'T' }), 'sameWindow: ids when both have one; else the application and (where both know a title) the title');
    // the script reports the displays and the front application, and uses only public calls
    ok(/NSScreen\.screens/.test(MAC_WINDOW_STACK_JXA) && /front_pid/.test(MAC_WINDOW_STACK_JXA) && /displays/.test(MAC_WINDOW_STACK_JXA), 'the mac script reports the displays and the front application');
  }
  // the Windows backend's stack through the protocol fake (z-order: the dialog first)
  const helper = path.join(path.dirname(new URL(import.meta.url).pathname), 'fake-win-helper.mjs');
  const wb = windowsBackend(['notepad.exe'], { spawnHelper: () => ({ cmd: process.execPath, args: [helper] }) });
  try { const w0 = await wb.windowStack(); ok(w0.length === 1 && w0[0].id === '0x100' && w0[0].app === 'notepad' && w0[0].pid === 4242 && w0[0].w === 800, `Windows backend: windowStack from the helper's windows op — ${JSON.stringify(w0[0])}`);
    await wb.key('ctrl+s'); const w1 = await wb.windowStack(); ok(w1.length === 2 && w1[0].id === '0x200' && w1[1].id === '0x100', 'Windows backend: the helper lists the topmost window first (a dialog that opens is first), and the stack keeps that order'); }
  finally { await wb.close(); }
}
// ── the verbs have no way round the wrapper ────────────────────────────────────────────────────────────────────────────────────
{
  const src = fs.readFileSync(new URL('../src/verbs.ts', import.meta.url), 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n');   // code only, not the header comment
  ok(!/\.backend\.(click|type|key|move|scroll|launch|focus|capture)\b|from 'node:child_process'|spawn\(|execFile/.test(src), 'source guard: verbs.ts never calls the backend or starts a process (only host.handle)');
  ok((src.match(/host\.handle\(/g) ?? []).length === 1, 'source guard: exactly one call site into the wrapper (the h() helper), which always passes strictRead');
  ok(/strictRead: true/.test(src), 'source guard: that call site is strict (reads are gated too)');
}
ok(T.inside(T.root), `every stop file, audit log and scan memo lived under ${T.root}`);
console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);

// test/axwindows.mjs — rc4: the macOS window list through the Accessibility API, and "never blind" everywhere that used to read an empty list as "nothing is open".
// Everything runs on Linux. The macOS side is exercised with a FAKE JXA world (a JavaScript model of the ObjC bridge that behaves like macOS 15.3.1: activationPolicy is a STRING, an attribute name that is
// a plain JS string is AX error -25201, a Ref value must be cast with ObjC.castRefToObject), a fake osascript on PATH, and injected backends. What only a Mac can prove is listed in the README.
// Run: node test/axwindows.mjs   (after npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  JXA_WINDOWS_AX, JXA_WINDOWS_SYSTEM_EVENTS, WINDOW_LIST_INCOMPLETE, AxWindowsError, listWindowsAx, readAxListing, listFromSystemEvents, windowListProblems, isWindowNoteLine, cleanCell, parseAxPoint, parseAxSize, axErrorText, parseAxListing,
} from '../dist/axwindows.js';
import { BACKEND_CALL_REQS, ACTION_NEEDS, requirementsForAction, permKey, AX, SR, autoReq, WINDOWS_NOT_PERMITTED, windowsRefusalText, SETUP_COMMAND, writeRecord } from '../dist/permissions.js';
import { createDesktop, macBackend, macAxWindowRead } from '../dist/desktop.js';
import { parseWindowRows, readLedger } from '../dist/guards.js';
import { compileProgram, runProgram, windowMatch } from '../dist/program.js';
import * as lib from './field-mac-lib.mjs';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const T = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const SE = 'System Events';
const POINT = (x, y) => `{value = x:${x}.000000 y:${y}.000000 type = kAXValueCGPointType}`;
const SIZE = (w, h) => `{value = w:${w}.000000 h:${h}.000000 type = kAXValueCGSizeType}`;

// ── a fake JXA world ─────────────────────────────────────────────────────────────────────────────────────────────────────
// world = { trusted, apps: [{ name, pid, policy?, err?, exc?, wins: [{ title, te?, pos?, size? }] }] }
function jxaWorld(world) {
  const NS = (v) => ({ __ns: v });                       // an NSString / NSObject proxy: what $('...') makes and ObjC.unwrap opens
  const $ = (v) => NS(v);
  const procs = world.apps.map((a) => ({ activationPolicy: String(a.policy ?? 0), localizedName: NS(a.name), processIdentifier: a.pid, __a: a }));   // activationPolicy is a STRING (macOS 15.3.1)
  const ObjC = { import() {}, unwrap: (x) => (x && typeof x === 'object' && '__ns' in x ? x.__ns : x), castRefToObject: (r) => { if (!r || typeof r !== 'object' || !('__raw' in r)) throw new Error('castRefToObject: not a Ref value'); return r.__raw; } };
  $.AXIsProcessTrusted = () => world.trusted !== false;
  $.NSWorkspace = { sharedWorkspace: { runningApplications: { count: procs.length, objectAtIndex: (i) => procs[i] } } };
  $.AXUIElementCreateApplication = (pid) => ({ app: procs.find((p) => p.processIdentifier === pid).__a });
  $.AXUIElementCopyAttributeValue = (el, name, ref) => {
    if (!name || typeof name !== 'object' || !('__ns' in name)) return -25201;   // a plain JS string as the attribute name: illegal argument (what the old helpers got on macOS 15.3.1)
    const attr = name.__ns;
    if (el.app) {
      if (attr !== 'AXWindows') return -25205;
      if (el.app.exc) throw new Error(el.app.exc);
      if (el.app.err) return el.app.err;
      const wins = el.app.wins.map((w) => ({ win: w })); ref[0] = { __raw: { count: wins.length, objectAtIndex: (i) => wins[i] } }; return 0;
    }
    const w = el.win;
    if (attr === 'AXTitle') { if (w.te) return w.te; ref[0] = { __raw: NS(w.title) }; return 0; }
    if (attr === 'AXPosition') { if (w.pos === undefined) return -25205; ref[0] = { __raw: { description: NS(w.pos) } }; return 0; }
    if (attr === 'AXSize') { if (w.size === undefined) return -25205; ref[0] = { __raw: { description: NS(w.size) } }; return 0; }
    return -25205;
  };
  return { ObjC, $, Ref: () => [] };
}
const runWorld = (world) => async (script) => { const { ObjC, $, Ref } = jxaWorld(world); return String(new Function('ObjC', '$', 'Ref', `${script}\nreturn run();`)(ObjC, $, Ref)); };
const throwsAsync = async (f) => { try { await f(); } catch (e) { return e; } return null; };

// ── the script itself ──
{ let e = ''; try { new Function(JXA_WINDOWS_AX); new Function(JXA_WINDOWS_SYSTEM_EVENTS); } catch (x) { e = x.message; }
  ok(!e, `both listing scripts are well-formed JavaScript${e ? ' — ' + e : ''}`);
  ok(/\$\('AXWindows'\)/.test(JXA_WINDOWS_AX) && /\$\('AXTitle'\)/.test(JXA_WINDOWS_AX) && /Number\(a\.activationPolicy\) !== 0/.test(JXA_WINDOWS_AX) && /ObjC\.castRefToObject\(ref\[0\]\)/.test(JXA_WINDOWS_AX),
     'the Accessibility script keeps the forms verified on macOS 15.3.1: $(...) attribute names, Number(activationPolicy), castRefToObject');
  ok(!/System Events|[^\w.]Application\(/.test(JXA_WINDOWS_AX) && !/\\/.test(JXA_WINDOWS_AX), 'the Accessibility script never talks to System Events (no Apple Event, so no Automation dialog)'); }

// ── the model: Accessibility only ──
ok(JSON.stringify(BACKEND_CALL_REQS.windows([]).map(permKey)) === '["accessibility"]' && JSON.stringify(ACTION_NEEDS.find((r) => r.actions.includes('windows')).needs.map(permKey)) === '["accessibility"]' && requirementsForAction('windows').map(permKey).join() === 'accessibility',
   'windows needs Accessibility ONLY (the action table, the backend call table and requirementsForAction agree)');
ok(windowsRefusalText().startsWith(WINDOWS_NOT_PERMITTED) && /needs Accessibility \(no Automation permission is needed\)/.test(windowsRefusalText()) && !/System Events/.test(windowsRefusalText()) && /NOT an empty list/.test(windowsRefusalText()),
   'the refusal text names Accessibility only, keeps the marker, and says it is not an empty list');

// ── parsing the AX list: titles, titleless windows, odd characters, apps with 0 windows ──
const WORLD = () => ({ trusted: true, apps: [
  { name: 'TextEdit', pid: 101, wins: [{ title: 'nx-field-check-1.txt', pos: POINT(10, 20), size: SIZE(600, 400) }, { title: '', te: -25212 }, { title: 'a\tb\nc\u0007d' }] },
  { name: 'Finder', pid: 102, wins: [] },
  { name: 'MenuHelper', pid: 103, policy: 1, wins: [{ title: 'must not be listed' }] },
  { name: 'Safari', pid: 104, wins: [{ title: 'Example', pos: POINT(-5, 30), size: SIZE(1280, 800) }] },
] });
{ const l = await listWindowsAx(runWorld(WORLD()));
  const want = ['TextEdit\tnx-field-check-1.txt\t10,20 600x400', 'TextEdit\t\t?,? ?x?', 'TextEdit\ta b c d\t?,? ?x?', 'Safari\tExample\t-5,30 1280x800'];
  ok(l.text === want.join('\n'), `AX list -> exactly the expected lines (titleless window kept with an empty title, tab / newline / control character in a title become a space, no row for an app with 0 windows or for a non-regular app)\n${l.text.replace(/\t/g, '<TAB>')}`);
  ok(l.appsAsked === 3 && l.appsOk === 3 && l.problems.length === 0 && l.rows.length === 4, 'counts: 3 regular apps asked and answered, 4 windows, no problem (policy 1 skipped via Number(activationPolicy))');
  const rows = parseWindowRows(l.text); ok(rows.length === 4 && rows[0].app === 'TextEdit' && rows[0].title === 'nx-field-check-1.txt' && rows[1].title === '' && rows[3].app === 'Safari', 'the guards parser (parseWindowRows) reads the same rows: app, title; the titleless one has an empty title');
  ok(lib.countTitled(l.text, 'nx-field-check-1.txt') === 1 && windowMatch(l.text, /^nx-field-check-1\.txt$/i) && !windowMatch(l.text, /Finder/), 'the field script\'s count and the script condition matcher see the same listing'); }
ok(parseAxPoint(POINT(12, 34)).x === 12 && parseAxSize(SIZE(600, 400)).h === 400 && parseAxPoint('nothing') === null && parseAxSize(undefined) === null && cleanCell('a\tb\nc') === 'a b c', 'AXValue descriptions decode to numbers; anything else is null (the column then reads ?,? ?x?)');

// ── a window with an unreadable title: listed, flagged ──
{ const w = WORLD(); w.apps[3].wins.push({ title: 'x', te: -25204 });
  const l = await listWindowsAx(runWorld(w));
  ok(l.problems.length === 1 && l.problems[0].app === 'Safari' && l.problems[0].code === -25204 && l.text.includes('Safari\t\t?,? ?x?') && /WINDOW LIST INCOMPLETE: app "Safari": AX error -25204 \(cannot complete[^)]*\) reading the title of one of its windows/.test(l.text),
     'a title that gave an AX error other than -25212 is flagged (the row stays, with an empty title)'); }

// ── an AX error for one app is REPORTED, not swallowed ──
{ const w = WORLD(); w.apps.push({ name: 'Foo', pid: 105, err: -25204, wins: [] });
  const l = await listWindowsAx(runWorld(w)); const lines = l.text.split('\n');
  ok(lines.length === 5 && lines[4] === `${WINDOW_LIST_INCOMPLETE}: app "Foo": AX error -25204 (cannot complete: the app did not answer) reading its windows`, `one failing app: its rows are still returned, then ONE incomplete line naming the code and the app\n${lines[4]}`);
  const probs = windowListProblems(l.text); ok(probs.length === 1 && probs[0].app === 'Foo' && /-25204/.test(probs[0].message), 'windowListProblems reads that line back: app + message');
  ok(parseWindowRows(l.text).length === 4 && isWindowNoteLine(lines[4]) && !windowMatch(l.text, /Foo/) && !windowMatch(l.text, /INCOMPLETE/), 'the incomplete line is not a window: the row parser skips it and a window condition never matches it');
  ok(lib.classifyWindows({ content: [{ type: 'text', text: l.text }] }).problems.length === 1 && lib.problemsFor(lib.classifyWindows({ content: [{ type: 'text', text: l.text }] }), 'Foo').length === 1 && lib.problemsFor(lib.classifyWindows({ content: [{ type: 'text', text: l.text }] }), 'TextEdit').length === 0,
     'the field script\'s parser agrees (problems per app; none for TextEdit)'); }
{ const w = WORLD(); w.apps.push({ name: 'Odd "Name"\tx', pid: 106, exc: 'boom', wins: [] });
  const l = await listWindowsAx(runWorld(w)); const p = windowListProblems(l.text);
  ok(p.length === 1 && p[0].app === 'Odd "Name" x' && /script error "boom"/.test(p[0].message), 'a script exception for one app is reported by name too (an app name with quotes and a tab stays one parseable line)'); }

// ── a blind list is an ERROR, never "(no windows)" ──
{ const blind = { trusted: false, apps: ['TextEdit', 'Finder', 'Safari'].map((n, i) => ({ name: n, pid: 200 + i, err: -25211, wins: [] })) };
  const e = await throwsAsync(() => listWindowsAx(runWorld(blind)));
  ok(e instanceof AxWindowsError && /could not be read/.test(e.message) && /-25211/.test(e.message) && /TextEdit/.test(e.message) && /NOT "no windows"/.test(e.message) && !/^\(no windows/.test(e.message) && /AXIsProcessTrusted is false/.test(e.message),
     `all apps refused + not trusted: AxWindowsError naming the code and the apps (${e?.message.slice(0, 200)})`);
  const e2 = await throwsAsync(() => listWindowsAx(runWorld({ trusted: true, apps: blind.apps })));
  ok(e2 instanceof AxWindowsError && /refused every app/.test(e2.message) && /AX error -25211/.test(e2.message), 'every app refused (trust unknown): an error as well');
  const e3 = await throwsAsync(() => listWindowsAx(runWorld({ trusted: true, apps: [{ name: 'Finder', pid: 1, wins: [] }, { name: 'Foo', pid: 2, err: -25204, wins: [] }] })));
  ok(e3 instanceof AxWindowsError && /could not be read completely/.test(e3.message) && /-25204/.test(e3.message) && /"Foo"/.test(e3.message) && /NOT "no windows"/.test(e3.message), 'no row at all and an app that did not answer: an error (an empty answer cannot be trusted)');
  const e4 = await throwsAsync(() => listWindowsAx(runWorld({ trusted: true, apps: [] })));
  ok(e4 instanceof AxWindowsError && /no running regular app/.test(e4.message), 'no app enumerated at all: an error');
  const e5 = await throwsAsync(() => listWindowsAx(async () => { throw new Error('osascript timed out after 20 s'); }));
  ok(e5 instanceof AxWindowsError && /failed to run/.test(e5.message) && /timed out after 20 s/.test(e5.message), 'the script could not run (timeout): an error carrying the cause');
  const e6 = await throwsAsync(() => listWindowsAx(async () => 'garbage'));
  ok(e6 instanceof AxWindowsError && /printed nothing readable/.test(e6.message), 'unreadable script output: an error');
  const r = await readAxListing(runWorld(blind)); ok(r.blind && r.raw.apps.length === 3 && r.list.problems.length === 3, 'readAxListing hands the probe the raw data AND the reason, without throwing for an unusable answer'); }

// ── a genuinely empty desktop may say so, and only then ──
{ const l = await listWindowsAx(runWorld({ trusted: true, apps: [{ name: 'Finder', pid: 1, wins: [] }, { name: 'Terminal', pid: 2, wins: [] }] }));
  ok(l.text === '(no windows — the Accessibility API answered for all 2 apps)' && l.rows.length === 0 && l.problems.length === 0, 'every app answered and none has a window: "(no windows — …answered for all 2 apps)"');
  ok(lib.classifyWindows({ content: [{ type: 'text', text: l.text }] }).kind === 'empty' && isWindowNoteLine(l.text) && !windowMatch(l.text, /windows/), 'that line classifies as "empty" for the field script and never matches a window condition'); }

// ── the System Events fallback keeps the same rules ──
{ const se = (o) => JSON.stringify(o);
  ok(listFromSystemEvents(se({ n: 2, rows: [{ a: 'TextEdit', t: 'x', g: '1,2 3x4' }], errs: [] })).text === 'TextEdit\tx\t1,2 3x4', 'System Events fallback: rows as before');
  ok(listFromSystemEvents(se({ n: 2, rows: [], errs: [] })).text === '(no windows — System Events answered for all 2 apps)', 'System Events fallback: empty only when every process answered');
  const partial = listFromSystemEvents(se({ n: 3, rows: [{ a: 'A', t: 't', g: '' }], errs: [{ a: 'B', m: "Can't convert types (-1700)" }] }));
  ok(/WINDOW LIST INCOMPLETE: app "B": System Events error "Can't convert types \(-1700\)"/.test(partial.text), 'System Events fallback: a per-process failure is named, not swallowed');
  const all = await throwsAsync(async () => listFromSystemEvents(se({ n: 2, rows: [], errs: [{ a: 'A', m: 'x (-1700)' }, { a: 'B', m: 'y (-1700)' }] })));
  ok(all instanceof AxWindowsError && /refused every visible app/.test(all.message), 'System Events fallback: every process failing is an error (this is exactly the macOS 15.3.1 failure the old code hid)'); }

// ── macBackend.windows(): unattended and interactive paths ──
{ const world = WORLD(); world.apps.push({ name: 'Foo', pid: 105, err: -25204, wins: [] });
  const mk = (hooks, jxa) => { const calls = []; const runner = async (script, args, ms) => { calls.push(script === JXA_WINDOWS_AX ? 'ax' : script === JXA_WINDOWS_SYSTEM_EVENTS ? 'se' : 'other'); return jxa(script, args, ms); }; return { calls, b: macBackend([], false, hooks, runner) }; };
  const unattendedKnown = { mayPrompt: () => false, known: async (r) => { void r; return true; } };
  { const m = mk(unattendedKnown, runWorld(world)); const t = await m.b.windows(); ok(t.includes('TextEdit\tnx-field-check-1.txt\t10,20 600x400') && /WINDOW LIST INCOMPLETE: app "Foo"/.test(t) && m.calls.join() === 'ax', 'macBackend.windows(), unattended + Accessibility known: the AX listing, one script, System Events never touched'); }
  { const m = mk({ mayPrompt: () => false, known: async () => false }, runWorld(world)); const e = await throwsAsync(() => m.b.windows()); ok(e && e.message.startsWith(WINDOWS_NOT_PERMITTED) && m.calls.length === 0, 'macBackend.windows(), unattended + Accessibility NOT known: refused with the marker, no script run'); }
  { const m = mk(unattendedKnown, runWorld({ trusted: false, apps: [{ name: 'A', pid: 1, err: -25211, wins: [] }] })); const e = await throwsAsync(() => m.b.windows()); ok(e instanceof AxWindowsError && /-25211/.test(e.message) && m.calls.join() === 'ax', 'macBackend.windows(), unattended + the AX list is blind: an error and NO System Events fallback (never unattended)'); }
  const seOk = JSON.stringify({ n: 1, rows: [{ a: 'TextEdit', t: 'from-se', g: '1,1 2x2' }], errs: [] });
  const blindOrSe = (script) => (script === JXA_WINDOWS_AX ? runWorld({ trusted: false, apps: [{ name: 'A', pid: 1, err: -25211, wins: [] }] })(script) : seOk);
  { const m = mk({ mayPrompt: () => true, known: async () => false }, blindOrSe); const t = await m.b.windows(); ok(t === 'TextEdit\tfrom-se\t1,1 2x2' && m.calls.join() === 'ax,se', 'macBackend.windows(), INTERACTIVE + the AX list is blind: the System Events fallback is used'); }
  { const m = mk(undefined, blindOrSe); const t = await m.b.windows(); ok(t.includes('from-se') && m.calls.join() === 'ax,se', 'macBackend.windows() with no hooks (the pre-0.13 behaviour) may fall back too'); }
  { const m = mk({ mayPrompt: () => true, known: async () => false }, async (script) => { if (script === JXA_WINDOWS_AX) return runWorld({ trusted: false, apps: [{ name: 'A', pid: 1, err: -25211, wins: [] }] })(script); throw new Error('execution error: not authorized (-1743)'); });
    const e = await throwsAsync(() => m.b.windows()); ok(e && /-25211/.test(e.message) && /fallback \(interactive mode only\) failed too/.test(e.message) && /-1743/.test(e.message), 'both paths failing: ONE error naming both causes'); }
  { const l = await macAxWindowRead(runWorld(world)); ok(!l.blind && l.list.rows.length === 4 && l.raw.apps.length === 4, 'macAxWindowRead (what the probe prints) uses the same script and parser'); } }

// ── a fake osascript on PATH: the DEFAULT runner and state() ──
{ const bin = tmp('fake-osa-'); fs.writeFileSync(path.join(bin, 'osascript'), '#!/bin/sh\ncat "$FAKE_OSA_OUT"\nexit ${FAKE_OSA_EXIT:-0}\n', { mode: 0o755 });
  const oldPath = process.env.PATH; process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  try {
    const out = path.join(bin, 'out.txt'); process.env.FAKE_OSA_OUT = out;
    fs.writeFileSync(out, await runWorld(WORLD())(JXA_WINDOWS_AX) + '\n');
    const b = macBackend([], false, { mayPrompt: () => false, known: async () => true });
    ok((await b.windows()).split('\n').length === 4, 'the default runner (osascript on PATH, here a fake) returns the AX listing');
    fs.writeFileSync(out, JSON.stringify({ app: 'TextEdit', window: 'x', windows: [{ app: 'Finder', title: 'Downloads', sr: '', x: 0, y: 0, w: 1, h: 1 }], apps: ['TextEdit', 'Finder'], focus: null, partial: false, werr: [{ a: 'TextEdit', m: "Can't convert types (-1700)" }, { a: 'Safari', m: 'x' }, { a: 'Mail', m: 'y' }] }) + '\n');
    const st = await b.state({ full: true });
    ok(/System Events could not list the windows of 3 app\(s\)/.test(st.windows_error) && /TextEdit/.test(st.windows_error) && !('werr' in st), 'state(): the apps whose windows System Events could not list are named in windows_error (they used to be skipped silently)');
    fs.writeFileSync(out, JSON.stringify({ app: 'TextEdit', window: 'x', windows: [], apps: ['TextEdit'], focus: null, partial: false, werr: [] }) + '\n');
    ok((await b.state({ full: true })).windows_error === undefined, 'state(): no failing app, no windows_error');
    process.env.FAKE_OSA_EXIT = '1'; fs.writeFileSync(out, '');
    const e = await throwsAsync(() => b.windows()); ok(e && /could not be read/.test(e.message) && /NOT "no windows"/.test(e.message), 'osascript exiting 1: the window list is an error, not an empty list');
  } finally { process.env.PATH = oldPath; delete process.env.FAKE_OSA_OUT; delete process.env.FAKE_OSA_EXIT; } }

// ── the unattended gate: Accessibility only ──
const mkProbe = (st) => async (targets) => ({ accessibility: st.ax ?? 'granted', screen_recording: st.sr ?? 'granted', automation: Object.fromEntries(targets.map((t) => [t, st.auto?.[t] ?? 'not_asked'])), at: Date.now() });
const hostApp = { name: 'iTerm2', bundle_id: 'com.googlecode.iterm2', source: 'test' };
const fakeBase = (windows) => { const ev = []; const b = { name: 'macos (fake)', size: async () => ({ w: 1280, h: 800 }), capture: async (w, h) => Buffer.from(`png${w}x${h}`), move: async () => {}, click: async () => { ev.push('click'); }, drag: async () => {}, scroll: async () => {},
  type: async () => {}, key: async (k) => { ev.push(`key:${k}`); }, cursor: async () => ({ x: 100, y: 100 }), launch: async () => {}, windows, focus: async () => {}, frontApp: async () => 'iTerm2' }; return { b, ev }; };
const mkD = (b, probe, extra = {}) => createDesktop({ mode: 'virtual', home: tmp('axw-d-'), backend: b, maxWidth: 1280, unattended: true, permissionProbe: mkProbe(probe), hostApp, ...extra });
{ let n = 0; const { b } = fakeBase(async () => { n++; return 'TextEdit\tx\t1,1 2x2'; });
  let d = mkD(b, { ax: 'granted', auto: { [SE]: 'not_asked' } }); let r = await d.handle({ action: 'windows' });
  ok(!r.isError && T(r) === 'TextEdit\tx\t1,1 2x2' && n === 1, 'unattended + Accessibility granted + Automation for System Events NOT asked: the list is read (it used to be refused)');
  d = mkD(b, { ax: 'not_granted', auto: { [SE]: 'granted' } }); r = await d.handle({ action: 'windows' });
  ok(r.isError && T(r).startsWith(WINDOWS_NOT_PERMITTED) && /Accessibility \(not granted/.test(T(r)) && !/Automation for System Events/.test(T(r)) && n === 1, `unattended + Accessibility not granted: refused, naming Accessibility only (${T(r).slice(0, 140)})`);
  d = mkD(b, { ax: 'granted', auto: { [SE]: 'denied' } }); r = await d.handle({ action: 'windows' }); ok(!r.isError && n === 2, 'System Events DENIED does not matter for the list any more');
  for (const [label, script] of [['wait_until window', 'wait_until window x timeout=500'], ['if no_window', 'if no_window Save\nwait 0.01\nend']]) {
    const m = fakeBase(async () => 'TextEdit\tx\t1,1 2x2'); const dn = mkD(m.b, { ax: 'not_granted', auto: { [SE]: 'granted' } }); const rn = await dn.handle({ action: 'run', script, screenshot: false });
    ok(rn.isError && /needs Accessibility permission/.test(T(rn)) && !/System Events/.test(T(rn)), `a script with \`${label}\` is checked as a whole: with Accessibility missing it is refused before any step (naming Accessibility, not System Events)`);
    const dy = mkD(fakeBase(async () => 'TextEdit\tx\t1,1 2x2').b, { ax: 'granted', auto: { [SE]: 'not_asked' } }); const ry = await dy.handle({ action: 'run', script, screenshot: false });
    ok(!/needs (Accessibility|Automation) permission/.test(T(ry)), `the same script with Accessibility granted and System Events not asked is not refused for permissions (${T(ry).slice(0, 80).replace(/\n/g, ' | ')})`); } }

// ── blind everywhere: budget, info, cleanup ──
{ const text = { v: 'TextEdit\tscratch.txt\t1,1 2x2\nFinder\tDownloads\t1,1 2x2' }; const err = { v: null }; const closed = []; const readsFor = { n: 0 };
  const { b } = fakeBase(async () => { readsFor.n++; if (err.v) throw new AxWindowsError(err.v); return text.v; });
  b.closeWindow = async (w) => { closed.push(`${w.app}|${w.title}`); text.v = text.v.split('\n').filter((l) => !l.startsWith(`${w.app}\t${w.title}\t`)).join('\n'); if (afterBlind.v) err.v = 'the window list could not be read — the Accessibility script failed to run: boom. This is NOT "no windows".'; };
  const afterBlind = { v: false };
  const home = tmp('axw-c-'); const d = createDesktop({ mode: 'virtual', home, backend: b, maxWidth: 1280, unattended: false });
  await d.handle({ action: 'cleanup', op: 'register', app: 'TextEdit', title: 'scratch.txt' });
  let r = await d.handle({ action: 'cleanup', op: 'list' }); ok(!r.isError && /1 window\(s\) this server opened/.test(T(r)), 'cleanup list: a readable list shows the ledger window');
  // blind
  err.v = 'the window list could not be read — the Accessibility API refused every app: AX error -25211 (API disabled) for "TextEdit". This is NOT "no windows".';
  r = await d.handle({ action: 'cleanup', op: 'list' }); ok(r.isError && /cannot verify which windows are open/.test(T(r)) && /-25211/.test(T(r)) && /NOT "nothing is open"/.test(T(r)) && !/no window this server opened is still open/.test(T(r)), `cleanup list on a blind list: an ERROR, never "nothing is open" (${T(r).slice(0, 120)})`);
  r = await d.handle({ action: 'cleanup', op: 'close' }); ok(r.isError && /NOTHING was closed/.test(T(r)) && closed.length === 0 && readLedger(home).every((x) => !x.closed), 'cleanup close on a blind list: an error, nothing closed, the ledger untouched');
  const inf = JSON.parse(T(await d.handle({ action: 'info' })).split('\n')[0]); ok(/^UNAVAILABLE \(/.test(inf.runaway_guard.window_observation) && /-25211|could not be read/.test(inf.runaway_guard.window_observation), `info: the window-creation budget says it is UNAVAILABLE (${inf.runaway_guard.window_observation.slice(0, 90)})`);
  // incomplete for the app in the ledger -> cannot verify; for another app -> fine
  err.v = null; text.v = `TextEdit\tscratch.txt\t1,1 2x2\n${WINDOW_LIST_INCOMPLETE}: app "TextEdit": AX error -25204 (cannot complete: the app did not answer) reading its windows`;
  r = await d.handle({ action: 'cleanup', op: 'list' }); ok(r.isError && /could not be read/.test(T(r)) && /TextEdit/.test(T(r)), 'cleanup: an app of the ledger that could not be read is "cannot verify", even if a row of it is listed');
  text.v = `TextEdit\tscratch.txt\t1,1 2x2\n${WINDOW_LIST_INCOMPLETE}: app "Foo": AX error -25204 (cannot complete: the app did not answer) reading its windows`;
  r = await d.handle({ action: 'cleanup', op: 'list' }); ok(!r.isError && /1 window\(s\) this server opened/.test(T(r)), 'cleanup: a problem with an UNRELATED app does not stop the clean-up of the ledger\'s windows');
  // the list goes blind AFTER the close: "closed" is not claimed
  text.v = 'TextEdit\tscratch.txt\t1,1 2x2'; afterBlind.v = true;
  r = await d.handle({ action: 'cleanup', op: 'close' });
  ok(r.isError && /NOT VERIFIED/.test(T(r)) && closed.length === 1 && readLedger(home).every((x) => !x.closed), `cleanup close, list blind afterwards: "NOT VERIFIED", the ledger is NOT marked closed (${T(r).slice(0, 110)})`);
  afterBlind.v = false; err.v = null; text.v = 'Finder\tDownloads\t1,1 2x2';
  r = await d.handle({ action: 'cleanup', op: 'close' }); ok(!r.isError && /closed 0 of 0/.test(T(r)) || /closed 1 of 1/.test(T(r)), 'cleanup close, readable list: closes and verifies as before'); }
{ // the window-creation budget leaves an unreadable app out of BOTH sides of the comparison: an app that is unreadable in the baseline and readable later does not read as "new windows"
  const flap = { bad: true }; const { b } = fakeBase(async () => (flap.bad ? `Finder\tDownloads\t1,1 2x2\n${WINDOW_LIST_INCOMPLETE}: app "Flaky": AX error -25204 (cannot complete) reading its windows` : 'Finder\tDownloads\t1,1 2x2\nFlaky\tw1\t1,1 2x2\nFlaky\tw2\t1,1 2x2'));
  const d = createDesktop({ mode: 'virtual', home: tmp('axw-b-'), backend: b, maxWidth: 1280, unattended: false });
  await d.handle({ action: 'left_click', coordinate: [5, 5], screenshot: false });   // the baseline is taken while Flaky cannot be read
  let inf = JSON.parse(T(await d.handle({ action: 'info' })).split('\n')[0]); ok(/^ok, except Flaky/.test(inf.runaway_guard.window_observation), `info names the app whose windows are not observed (${inf.runaway_guard.window_observation.slice(0, 80)})`);
  flap.bad = false; for (let i = 0; i < 7; i++) await d.handle({ action: 'left_click', coordinate: [6 + i, 5], screenshot: false });   // the 8th action observes the list again
  inf = JSON.parse(T(await d.handle({ action: 'info' })).split('\n')[0]); ok(inf.runaway_guard.new_windows_session === 0 && !inf.runaway_guard.tripped, `an app that starts answering after the baseline does not read as new windows (new_windows_session ${inf.runaway_guard.new_windows_session})`); }

// ── the step interpreter: an incomplete list cannot prove a window is absent ──
{ const mkIO = (windowsText) => { let t = 0; return { async act() { t += 5; return {}; }, async front() { return { app: 'A', window: 'w' }; }, async windows() { return windowsText; }, async element() { return null; }, async hash() { return 'h'; }, async observe() { return { text: 'o' }; }, async sleep(ms) { t += ms; }, now: () => t }; };
  const inc = `Finder\tDownloads\t1,1 2x2\n${WINDOW_LIST_INCOMPLETE}: app "Foo": AX error -25204 (cannot complete) reading its windows`;
  let r = await runProgram(compileProgram('wait_until no_window Save timeout=300'), mkIO(inc));
  ok(!r.ok && r.failure.step.status === 'failed' && /cannot confirm that no window matches \/Save\//.test(r.failure.message) && /"Foo"/.test(r.failure.message), 'wait_until no_window on an INCOMPLETE list fails the step, naming the app (it cannot be shown that the window is gone)');
  r = await runProgram(compileProgram('wait_until no_window Save timeout=300'), mkIO('Finder\tDownloads\t1,1 2x2'));
  ok(r.ok, 'wait_until no_window on a complete list still works');
  r = await runProgram(compileProgram('wait_until window Save timeout=300'), mkIO(inc));
  ok(!r.ok && r.failure.step.status === 'timeout' && /in the part of the list that could be read/.test(r.failure.message), 'wait_until window on an incomplete list keeps waiting, then says what it could not see');
  r = await runProgram(compileProgram('wait_until window Save timeout=300'), mkIO('Finder\tSave As\t1,1 2x2\n' + inc.split('\n')[1])); ok(r.ok, 'a window found in an incomplete list is still found');
  r = await runProgram(compileProgram('wait_until no_window windows timeout=300'), mkIO('(no windows — the Accessibility API answered for all 2 apps)')); ok(r.ok, 'the "(no windows …)" note line is not a window (a pattern like "windows" does not match it)'); }

// ── the Mac field script's pure parts ──
{ ok(lib.WINDOW_LIST_INCOMPLETE === WINDOW_LIST_INCOMPLETE && lib.WINDOWS_NOT_PERMITTED === WINDOWS_NOT_PERMITTED, 'field-mac: its markers equal the tool\'s');
  const res = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });
  ok(lib.classifyWindows(res('desktop windows failed: the window list could not be read — x. This is NOT "no windows".', true)).kind === 'error', 'field-mac: a blind list (the tool answers with an error) is "error", never "empty" or "rows"');
  ok(lib.classifyWindows(res('(no windows — the Accessibility API answered for all 5 apps)')).kind === 'empty', 'field-mac: a verified empty desktop is "empty"');
  const v = (read) => lib.leftBehindVerdict({ read, scratchName: 'nx-field-check-1.txt', textEditWasRunning: false });
  const clean = v({ ok: true, ours: 0 });
  ok(clean.kind === 'clean' && clean.exit === 0 && /^Left behind: nothing/.test(clean.line) && /\[checked: the final window list was read/.test(clean.line) && /TextEdit was quit because the check started it/.test(clean.line), `final line, readable list, none left: "Left behind: nothing ... [checked]" (${clean.line.slice(0, 80)})`);
  const blind = v({ ok: false, why: 'the window list could not be read — the Accessibility API refused every app: AX error -25211' });
  ok(blind.kind === 'unverified' && blind.exit === 5 && blind.line.startsWith('COULD NOT VERIFY that no window of ours is left: check TextEdit for windows titled nx-field-check-*.txt') && !/Left behind: nothing/.test(blind.line) && /-25211/.test(blind.line), `final line, BLIND list: COULD NOT VERIFY, exit 5, never "nothing" (${blind.line.slice(0, 120)})`);
  ok(v(undefined).kind === 'unverified' && v({ ok: false }).kind === 'unverified' && !/Left behind: nothing/.test(v(undefined).line), 'no reading at all counts as unreadable');
  const left = v({ ok: true, ours: 2 }); ok(left.kind === 'left' && left.exit === 1 && /^LEFT BEHIND: 2 window\(s\)/.test(left.line), 'final line, windows of ours still open: LEFT BEHIND, exit 1');
  const src = fs.readFileSync(new URL('./field-mac.mjs', import.meta.url), 'utf8');
  ok(!/Left behind: nothing/.test(src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')) && /leftBehindVerdict\(\{ read: finalRead/.test(src) && src.indexOf('const finalRead = await readFinal()') < src.indexOf('await teardown();', src.indexOf('const finalRead')) && /verdict\.exit/.test(src), 'field-mac.mjs: the "nothing left" text exists only in the verdict helper, and the final list is read BEFORE the tool and the scratch home are torn down');
  ok(/unreadableFor\(w, 'TextEdit'\)/.test(src) && /window_observation/.test(src) && /problemsFor/.test(src), 'field-mac.mjs: a list that could not be read for TextEdit, and a blind window-creation budget, are failures');
  ok(lib.NOT_STARTED_MESSAGE.includes(SETUP_COMMAND) && /Accessibility is not granted/.test(lib.NOT_STARTED_MESSAGE) && !/System Events/.test(lib.NOT_STARTED_MESSAGE), 'field-mac: the NOT STARTED text names Accessibility (not System Events)');
  ok(lib.redactTitle('/Users/someone/doc.txt') === '/Us…' && lib.redactTitle('me@example.org') === 'me@…' && lib.redactTitle('nx-field-check-30311.txt') === 'nx-field-check-30311.txt' && [...lib.redactTitle('x'.repeat(100))].length === 58, 'probe: a path or an email in a title is cut to 3 characters + …; ordinary titles are kept; long ones are cut');
  const probe = fs.readFileSync(new URL('./probe-ax-windows.mjs', import.meta.url), 'utf8');
  ok(/macOS only/.test(probe) && /no window, opens no app, sends no key or click, and raises no dialog/.test(probe) && /macAxWindowRead/.test(probe) && /mayPrompt: \(\) => false/.test(probe) && !/handle\(|execFileSync\('open'|osascript/.test(probe), 'probe: macOS only, says it is read-only and raises no dialog, uses the tool\'s own listing code, switches the interactive fallback off, never acts');
  const { spawnSync } = await import('node:child_process'); const pr = spawnSync(process.execPath, [new URL('./probe-ax-windows.mjs', import.meta.url).pathname], { encoding: 'utf8', timeout: 20000 });
  ok(process.platform === 'darwin' || (pr.status === 2 && /macOS only/.test(pr.stdout)), `probe: on a non-Mac it prints one JSON line saying so and exits 2 (status ${pr.status})`);
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')); ok(pkg.files.includes('test/probe-ax-windows.mjs') && /test\/axwindows\.mjs/.test(pkg.scripts.test), 'package.json ships the probe and runs this test'); }

// ── the old rule is gone from the docs ──
{ const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  ok(!/the window list \(`windows`[^\n]*needs Accessibility and Automation for System Events/.test(readme) && /window list[^\n]*Accessibility only/i.test(readme) && /probe-ax-windows/.test(readme), 'README: the window list needs Accessibility only, and the probe is documented'); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);

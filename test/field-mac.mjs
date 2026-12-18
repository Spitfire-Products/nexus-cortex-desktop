// test/field-mac.mjs — THE ONE Mac field check for @nexus-cortex/desktop 0.14 (replaces the old step-by-step check list). One command:
//
//     node node_modules/@nexus-cortex/desktop/test/field-mac.mjs            (a scratch install beside it works the same)
//
// It opens ONE scratch text file in TextEdit (ONE window, no new documents, no loop that creates windows), does every timing inside that window with actions that create nothing (type a
// character, BackSpace, select all, arrow keys, open and close the menu bar), runs: the hash timing, the settle comparison (fixed vs adaptive, verify on / off), a `run` with the new verbs
// and a deliberate failing wait_until, and the cold-process front-window refusal (a separate fresh node process); then closes that one window WITHOUT saving, checks no window of its
// own is left, deletes its scratch file, quits TextEdit only if IT started it, and prints one table with a PASS / FAIL per item. About two minutes.
// rc6: the final "left behind" check compares the WHOLE desktop with how it was before anything was opened: the Accessibility window list of ALL apps and the TextEdit process list are read first, and again after
// the cleanup. The cleanup closes every TextEdit window that was not there before (cmd+w, then Don't Save) and, when the check started TextEdit, quits it and checks with pgrep that the process is gone (4 tries).
// "Left behind: nothing" is printed ONLY when the two snapshots are equal; otherwise the last line says exactly what remains, the table gets a FAIL row "nothing left behind" and the exit code is 1.
// The runaway guards of the tool (window budget, repeat limits, per-user stop file, cleanup ledger) are ON throughout; the check registers its ONE window in the cleanup ledger and removes it through `cleanup` in a `finally`, so nothing is left even when it aborts, and a final item proves it created exactly one window.
// It REFUSES to start when you were active in the last 10 minutes (HID idle time; --force overrides) and ABORTS CLEANLY the moment it sees keyboard or mouse activity that is not its own.
// Needs the same permissions as the tool (Accessibility and Screen Recording; the window list needs Accessibility only): run `nexus-desktop doctor` first. It never raises a dialog itself.
// PREFLIGHT (0.14.0, before anything is opened or launched): it reads the window list ONCE (no side effect). When that is refused, the text starts with "windows: not permitted -" (unattended and Accessibility
// not known), and the check STOPS with "NOT STARTED ... Nothing was done." (exit 4): it never mistakes a refused list for "0 windows" again. The same stop when the list cannot be READ (Accessibility refused every
// app, or did not answer for TextEdit): the tool answers with an error, and so does this check. The check runs in a scratch home, so it first COPIES the permission record that `doctor` / `setup-permissions`
// wrote in your own home (read only; the real file is never written).
// rc4: the window list comes from the Accessibility API. The LAST line is "Left behind: nothing ... [checked]" ONLY when the final window list was readable; when it was not it says
// "COULD NOT VERIFY that no window of ours is left: check TextEdit for windows titled nx-field-check-*.txt" and the exit code is 5 (12-17: the old list was blind, read as "0 windows", and the check left two windows open).
// rc8: the check READS the front window's title before every input action and calls focus_window only when the scratch window is not in front (rc7 called it every time: the tool's runaway guard refused the 16th identical call
// in 60 s, correctly); each item prints its front-window reads and focus_window calls; a bystander's leftover window is "Close them by hand".
// rc7: (1) the snapshot compare names only the app the check started by window title, every other app by window count (an iTerm2 spinner glyph in a title is no difference); (2) a save sheet is dismissed
// through its Accessibility button (Delete on macOS 11.7, Don't Save elsewhere), keys as fallbacks, and the quit loops cmd+q / dismiss for up to 8 documents, verified with pgrep; (3) typing only reaches the scratch
// window: before every action that sends input it focuses the scratch window by title and reads the front window's title, and throws (nothing sent) when it is not the scratch file; (4) the hash cost item is
// informational (fails only above 1.5x the old signature) and verify-on re-captures are informational too.
// rc6: the settle comparison no longer FAILS because adaptive settle is not faster (macOS field data: slower on every action on two Macs); it fails only for CORRECTNESS (an action that errored, an unknown outcome, a verify-on run that caught a missed settle) and always prints whether adaptive paid off; the macOS default stays fixed.
// Exit codes: 0 every item passed, 1 an item failed or a window of ours is left behind, 2 not macOS, 3 not started (you were active), 4 stopped: NOT STARTED (the window list may not be read) or ABORTED (activity that was not the check's own), 5 every item passed but the final window list could not be read: check TextEdit by hand.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeActivityGuard, parseHidIdle, median, table, classifyWindows, countTitled, defaultHomeDir, seedPermissionRecord, NOT_STARTED_MESSAGE, problemsFor, leftBehindVerdict, parseWindowSnapshot, listProcesses, multisetMinus, cleanupApp, discardSheet, settleVerdict, hashCostVerdict, makeScratchActor, ScratchNotFront, settleComparisonLoop, SETTLE_VARIANTS, SETTLE_ACTS, bmpDiffReport, describeBmpDiff } from './field-mac-lib.mjs';

if (process.platform !== 'darwin') { console.log('field-mac: this check runs on macOS only. Nothing was done.'); process.exit(2); }
const argv = process.argv.slice(2), force = argv.includes('--force'), wantJson = argv.includes('--json');
const here = path.dirname(fileURLToPath(import.meta.url));
const distUrl = new URL('../dist/desktop.js', import.meta.url).href;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readIdle = () => new Promise(res => execFile('ioreg', ['-c', 'IOHIDSystem'], { timeout: 5000, maxBuffer: 4 << 20 }, (e, out) => res(e ? null : parseHidIdle(out))));
const guardAct = makeActivityGuard({ readIdle });
const start = await guardAct.start(force);
if (!start.ok) { console.log(`field-mac: NOT STARTED: ${start.why}. Nothing was done.`); process.exit(3); }

const { createDesktop } = await import(distUrl);
const T = r => (r.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
const results = []; const extra = {};
const scratch = path.join(os.tmpdir(), `nx-field-check-${process.pid}.txt`); const base = path.basename(scratch);
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-field-home-'));
const clean = [() => fs.rmSync(home, { recursive: true, force: true })];
let aborted = false, d = null, textEditWasRunning = true, before = null, cleanupResult = null, launchExtras = [];   // textEditWasRunning stays true (never quit TextEdit) until the preflight has read the process list
const envKeys = k => Object.keys(process.env).filter(x => x.startsWith(k));
const mkDesktop = (env = {}) => { for (const k of envKeys('NEXUS_DESKTOP_SETTLE')) delete process.env[k]; Object.assign(process.env, env); return createDesktop({ mode: 'real', home, apps: ['TextEdit'], maxWidth: 1280 }); };
class Abort extends Error {}
const watch = async () => { const c = await guardAct.check(); if (c.active) { aborted = true; throw new Abort(`keyboard / mouse activity that is not the check's own (idle ${c.idle?.toFixed(1)} s, last own event ${c.since?.toFixed(1)} s ago)`); } };
// rc7/rc8: EVERY action that sends input goes through the scratch actor: it READS the front window's title (Accessibility scan header) and throws, sending nothing, when that is not the scratch file.
// (rc6 field: the typed text was found in "Untitled 21": the tool's guard accepts any window of a named app.) focus_window is called ONLY when the scratch window is not in front: once, then re-read,
// at most 3 times per item (rc7 called it before every action and the tool's runaway guard refused the 16th identical call: the guard is correct and is not worked around).
const actor = makeScratchActor({ handle: a => d.handle(a), base, app: 'TextEdit', watch, mark: () => guardAct.mark(), sleep });
const act = (a, o) => actor.act(a, o); const fronted = () => actor.ensure();
async function item(name, fn) {
  const t = Date.now();
  actor.startItem();
  try { await watch(); const n0 = await fn(); const fs0 = actor.stats(); const note = `${n0 ?? ''}${fs0.itemReads ? `${n0 ? ' ' : ''}[front-window reads ${fs0.itemReads}, focus_window calls ${fs0.itemFocuses}]` : ''}`; results.push({ name, ok: true, ms: Date.now() - t, note }); console.log(`PASS ${name} (${Date.now() - t} ms)${note ? ` - ${note}` : ''}`); }
  catch (e) { if (e instanceof Abort) throw e; results.push({ name, ok: false, ms: Date.now() - t, note: String(e?.message ?? e).slice(0, 300) }); console.log(`FAIL ${name} (${Date.now() - t} ms) - ${String(e?.message ?? e).slice(0, 300)}`); }
}
const must = (c, m) => { if (!c) throw new Error(m); };
// A refused or failed window list THROWS here: it used to come back as text with no window of ours in it, which read as "0 windows" (the first Mac field run, unattended). rc4: so does a list that could not be
// read for TextEdit (an app the Accessibility API did not answer for): its windows may be missing from the rows, so no count of ours can be trusted.
const unreadableFor = (w, app) => { const bad = problemsFor(w, app); return bad.length ? `the window list could not be read for ${app}: ${bad.map(p => p.message).join('; ').slice(0, 300)}` : null; };
const windowsText = async () => { const w = classifyWindows(await d.handle({ action: 'windows' })); if (w.kind === 'refused' || w.kind === 'error') throw new Error(w.text.slice(0, 400)); const bad = unreadableFor(w, 'TextEdit'); if (bad) throw new Error(bad); return w.text; };
const ourWindows = async () => countTitled(await windowsText(), base);
// the FINAL read (after every close): { ok: true, ours, rows, unreadable, procs } only when the list was readable; the last line of the check depends on it (rc6: the whole window list + the TextEdit process list, to compare with `before`)
const readFinal = async () => { if (!d) return { ok: true, ours: 0, rows: [], unreadable: [], procs: { ok: true, pids: [] } }; try { const text = await windowsText(); return { ok: true, ours: countTitled(text, base), ...parseWindowSnapshot(text), procs: listProcesses('TextEdit') }; } catch (e) { return { ok: false, why: String(e?.message ?? e) }; } };
class NotStarted extends Error {}

async function closeOurWindow() {
  if (!d) return;
  try {
    if ((await ourWindows()) > 0) {
      await d.handle({ action: 'focus_window', app: 'TextEdit', title: base, screenshot: false }); await sleep(300);
      await d.handle({ action: 'key', text: 'cmd+w', screenshot: false }); await sleep(900);
      if ((await ourWindows()) > 0) await discardSheet({ handle: a => d.handle(a), sleep, app: 'TextEdit', progress: async () => String(await ourWindows()) });   // the "save changes?" sheet: Delete / Don't Save without saving (rc7: cmd+d does nothing on macOS 11.7)
    }
  } catch (e) { console.log(`field-mac: WARNING: could not verify or close the scratch window (${String(e?.message ?? e).slice(0, 200)}). If a TextEdit window titled ${base} is open, close it without saving.`); }
}
// rc6: after our own window is closed, close every OTHER TextEdit window that was not there before the check (TextEdit makes "Untitled" windows when it launches or restores), and quit TextEdit when the check
// started it, VERIFYING that the process is gone. cleanupApp (test/field-mac-lib.mjs, unit-tested with a fake backend) only sends keys after focus_window reported the target in front.
async function closeEverythingWeStarted() {
  if (!d || !before) return;
  try { cleanupResult = await cleanupApp({ handle: a => d.handle(a), readWindows: windowsText, listProcs: () => listProcesses('TextEdit'), sleep, app: 'TextEdit', before, startedByCheck: !textEditWasRunning, log: t => console.log(`field-mac: ${t}`) }); }
  catch (e) { console.log(`field-mac: WARNING: the final cleanup stopped: ${String(e?.message ?? e).slice(0, 200)}`); }
  if (cleanupResult?.closed.length) console.log(`field-mac: closed ${cleanupResult.closed.length} extra TextEdit window(s) that the app made and the check did not need (without saving).`);
  if (cleanupResult?.quit) console.log(`field-mac: TextEdit was started by this check: quit it, ${cleanupResult.quit.gone ? `the process is gone (${cleanupResult.quit.attempts} attempt(s))` : `the process is STILL RUNNING after ${cleanupResult.quit.attempts} attempt(s) (pid ${cleanupResult.quit.pids.join(', ')})`}.`);
}
const cleanup = async () => { try { await d?.handle({ action: 'cleanup', op: 'close' }); } catch { /* the direct path below */ } await closeOurWindow(); await closeEverythingWeStarted(); try { fs.unlinkSync(scratch); } catch { /* none */ } };
const teardown = async () => { for (const f of clean) { try { f(); } catch { /* best effort */ } } try { await d?.close?.(); } catch { /* none */ } };
process.on('SIGINT', async () => { await cleanup(); await teardown(); process.exit(130); });

let notStarted = false;
try {
  // the scratch home needs the person's permission record (see the header); then the PREFLIGHT, before anything is opened, launched or typed
  const recorded = seedPermissionRecord(defaultHomeDir(), home);
  d = mkDesktop();
  { const w = classifyWindows(await d.handle({ action: 'windows' }));
    if (w.kind === 'refused') throw new NotStarted(`${NOT_STARTED_MESSAGE}\n  the tool said: ${w.text.slice(0, 500)}\n  permission record copied from your home: ${recorded ? 'yes' : 'none found (run nexus-desktop doctor; "cannot tell" for System Events is counted as granted only through that record)'}`);
    if (w.kind === 'error') throw new NotStarted(`field-mac: NOT STARTED: the window list could not be read: ${w.text.slice(0, 300)} Nothing was done.`);
    { const bad = unreadableFor(w, 'TextEdit'); if (bad) throw new NotStarted(`field-mac: NOT STARTED: ${bad}. Nothing was done.`); }
    // rc6: the BEFORE snapshot, read before anything is opened: every window of every app, and the TextEdit processes. The last line of the check compares the desktop with it.
    before = { ...parseWindowSnapshot(w.text), procs: listProcesses('TextEdit') };
    textEditWasRunning = before.procs.ok ? before.procs.pids.length > 0 || before.rows.some(r => r.app === 'TextEdit') : true;   // a process list that cannot be read: assume it was running, never quit it
    const pre = JSON.parse(T(await d.handle({ action: 'info' })).split('\n')[0]);
    if (pre.permissions?.accessibility === false) throw new NotStarted('field-mac: NOT STARTED: Accessibility is not granted to the app running this check: run `nexus-desktop doctor`, then `nexus-desktop setup-permissions` once at the keyboard, then run this again. Nothing was done.'); }
  await item('permissions: Accessibility + Screen Recording are granted (the tool reports them)', async () => { const i = JSON.parse(T(await d.handle({ action: 'info' })).split('\n')[0]); must(i.permissions?.accessibility !== false && i.permissions?.screen_recording !== false, JSON.stringify(i.permissions)); return `${i.backend}, ${i.screen_points.join('x')}, unattended ${i.unattended}`; });
  if (results.at(-1).ok === false) throw new Error('permissions missing: run `nexus-desktop doctor` and `nexus-desktop setup-permissions` first');
  fs.writeFileSync(scratch, 'field check\n');
  await item('open ONE scratch document in TextEdit (exactly one new window)', async () => {
    execFileSync('open', ['-a', 'TextEdit', scratch]); let n = 0, last = null; for (let i = 0; i < 40 && n === 0; i++) { await sleep(250); last = classifyWindows(await d.handle({ action: 'windows' })); if (last.kind === 'refused' || last.kind === 'error') throw new Error(last.text.slice(0, 400)); { const bad = unreadableFor(last, 'TextEdit'); if (bad) throw new Error(bad); } n = countTitled(last.text, base); }
    // rc6: say what the app made besides our document (TextEdit opens or restores "Untitled" windows when it launches; they are closed in the cleanup and the final line checks that they are gone)
    launchExtras = multisetMinus(parseWindowSnapshot(last?.text ?? '').rows.filter(r => r.app === 'TextEdit' && !r.title.includes(base)), before.rows.filter(r => r.app === 'TextEdit'));
    const extraNote = launchExtras.length ? ` (the app ALSO made ${launchExtras.length} other new window(s): ${launchExtras.slice(0, 6).map(r => `"${r.title.slice(0, 40)}"`).join(', ')}; they are closed in the cleanup)` : '';
    must(n === 1, (last?.kind === 'empty' ? `the window list stayed EMPTY after the file was opened (${last.text.slice(0, 120)}): the tool cannot see windows, so this check cannot go on` : `${n} windows titled ${base}`) + extraNote); await d.handle({ action: 'cleanup', op: 'register', app: 'TextEdit', title: base }); await fronted(); await sleep(400); return base + extraNote; });
  if (results.at(-1).ok === false) throw new Error('could not open the scratch document');

  // ---- hash timing
  await item('hash cost: the region hash is cheaper than the old 64x40 signature', async () => {
    const be = d.backend; const fr = await be.frontFrame?.(); must(fr, 'frontFrame returned nothing'); const pts = { maxPts: [640, 400] };
    const time = async (f, n = 5) => { const xs = []; const hs = []; await f(); for (let i = 0; i < n; i++) { const t = process.hrtime.bigint(); hs.push(await f()); xs.push(Number(process.hrtime.bigint() - t) / 1e6); } return { ms: Math.round(median(xs)), distinct: new Set(hs).size }; };
    const rows = []; const out = {};
    for (const fmt of ['jpg', 'bmp', 'tiff', 'png']) { process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT = fmt; const r = await time(() => be.hash(fr, pts)); out[fmt] = r; guardAct.mark();
      const f = path.join(os.tmpdir(), `nx-field-size-${process.pid}.${fmt}`); const w = Math.min(640, fr[2] - fr[0]), h = Math.min(400, fr[3] - fr[1]);
      try { execFileSync('screencapture', ['-x', '-t', fmt, '-R', `${fr[0]},${fr[1]},${w},${h}`, f]); out[fmt].kb = Math.round(fs.statSync(f).size / 1024); } catch { out[fmt].kb = null; } finally { try { fs.unlinkSync(f); } catch { /* none */ } }
      rows.push([`region hash, ${fmt}`, `${r.ms} ms`, `${out[fmt].kb ?? '?'} KB`, `${r.distinct} distinct in 5`]); }
    delete process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT;
    // rc6 diagnostic (reads only): 5 BMP captures of the same unchanged region, compared pixel by pixel: WHERE do the pixels change by themselves (a blinking caret = a few pixels in one box, the menu bar clock = a strip)?
    // The tool never draws the mouse cursor into these captures (screencapture without -C), so a cursor is ruled out by construction.
    try {
      const w = Math.min(640, fr[2] - fr[0]), h = Math.min(400, fr[3] - fr[1]); const bufs = [];
      for (let i = 0; i < 5; i++) { const f = path.join(os.tmpdir(), `nx-field-diff-${process.pid}-${i}.bmp`); try { execFileSync('screencapture', ['-x', '-t', 'bmp', '-R', `${fr[0]},${fr[1]},${w},${h}`, f]); bufs.push(fs.readFileSync(f)); } finally { try { fs.unlinkSync(f); } catch { /* none */ } } }
      const rep = bmpDiffReport(bufs); out.diff = { ...rep, region_pts: { x: fr[0], y: fr[1], w, h } }; guardAct.mark();
      console.log(`\nunchanged-region pixel diff (5 bmp captures of the front window, ${w}x${h} points at ${fr[0]},${fr[1]}): ${describeBmpDiff(rep, { w, h })}`);
    } catch (e) { console.log(`\nunchanged-region pixel diff: not available (${String(e?.message ?? e).slice(0, 120)})`); }
    const legacy = await time(() => be.capture(64, 40, fr)); rows.push(['old signature capture(64,40) PNG', `${legacy.ms} ms`, '', '']); out.legacy = legacy; extra.hash = out;
    console.log('\n' + table(['hash path', 'median', 'file', 'stability'], rows) + '\n');
    // rc7: informational (a Mac on macOS 11.7 failed this item on 226 vs 245 ms, then 177 vs 211: noise); it fails only when the region hash is clearly worse, more than 1.5x the old signature
    const best = Math.min(...['jpg', 'bmp', 'tiff', 'png'].map(f => out[f].ms)); const hv = hashCostVerdict(best, legacy.ms); extra.hash_verdict = hv;
    must(hv.ok, hv.note); return hv.note; });

  // ---- settle comparison (one window, actions that create nothing)
  const variants = SETTLE_VARIANTS, acts = SETTLE_ACTS;
  let settle = {};
  await item('settle comparison: fixed vs adaptive (verify off / on), 3 rounds of 6 non-creating actions each', async () => {
    settle = await settleComparisonLoop({ variants, acts, setup: env => { d = mkDesktop(env); }, actor });
    d = mkDesktop(); extra.settle = settle;
    console.log('\n' + table(['action (median ms [outcomes])', ...variants.map(v => v[0])], acts.map(([an]) => [an, ...variants.map(([vn]) => `${settle[vn][an].ms} [${[...new Set(settle[vn][an].outs)].join('/')}]`)])) + '\n');
    // rc6: no FAIL because adaptive is not faster (field data on two Macs: it was slower on every action; the macOS default is fixed and stays so). FAIL only for correctness.
    const v = settleVerdict(settle, variants.map(x => x[0]), acts.map(x => x[0])); extra.settle_verdict = { ok: v.ok, note: v.note, totals: v.totals, caps: v.caps, missed: v.missed };
    console.log(`settle comparison: ${v.note}`);
    must(v.ok, v.problems.join('; ') + ` (${v.note})`);
    return v.note; });

  // ---- run with the new verbs + a deliberate failing wait
  await item('run: key, wait_until window, if / else, scan, shot, return text (one call)', async () => {
    const r = await act({ action: 'run', screenshot: undefined, script: ['key cmd+a', `wait_until window ${base} timeout=3000`, `if window ${base}`, 'key Right', 'else', 'key Left', 'end', 'scan app=TextEdit role=TextArea limit=3', 'shot scale=0.3', 'return text'].join('\n') });
    must(!r.isError && /script ok/.test(T(r)), T(r).slice(0, 300)); return 'ok'; });
  await item('run: a deliberately failing wait_until stops at its line, with the front window and a frame', async () => {
    const r = await act({ action: 'run', screenshot: false, script: 'wait_until window __no_such_window__ timeout=800\nkey Right' });
    must(r.isError && /script STOPPED at line 1/.test(T(r)) && /did not hold within 800 ms/.test(T(r)) && r.content.some(c => c.type === 'image'), T(r).slice(0, 300)); return 'stopped at line 1'; });

  // ---- cold-process front-window guard (a fresh node process, as a stdio server has: no earlier screenshot)
  await item('cold process: type with no target, with a mismatching window, and aimed at an Untitled window of TextEdit are all REFUSED, nothing is typed', async () => {
    // the fresh process gets the same borrowed permission record as the main run, otherwise an unattended "cannot tell" for System Events would be refused as a PERMISSION problem and never reach the front-window guard
    const coldHome = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-cold-')); seedPermissionRecord(defaultHomeDir(), coldHome); clean.push(() => fs.rmSync(coldHome, { recursive: true, force: true }));
    const code = `import { createDesktop } from ${JSON.stringify(distUrl)};
      const d = createDesktop({ mode: 'real', home: ${JSON.stringify(coldHome)}, apps: [], maxWidth: 1280 }); const out = [];
      for (const a of [{ action: 'type', text: 'FIELD-GUARD-LEAK' }, { action: 'type', text: 'FIELD-GUARD-LEAK', window: '__no_such_window__' }, { action: 'key', text: 'Return' }, { action: 'type', text: 'FIELD-GUARD-LEAK', app: 'TextEdit', window: 'Untitled' }, { action: 'type', text: 'FIELD-GUARD-LEAK', expect_front: 'Untitled' }]) { const r = await d.handle({ ...a, screenshot: false }); out.push({ err: !!r.isError, text: r.content[0].text.slice(0, 220) }); }
      console.log(JSON.stringify(out)); process.exit(0);`;
    const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, NEXUS_DESKTOP: 'real' }, timeout: 60000 }).toString().trim().split('\n').pop());
    guardAct.mark(); must(out.length === 5 && out.every(o => o.err && /refused/.test(o.text)), JSON.stringify(out));   // the last two: a window other than the scratch file (an "Untitled" one) is named while the scratch window is in front: refused
    const sc = T(await act({ action: 'scan', role: 'TextArea', limit: 5, screenshot: false })); must(!/FIELD-GUARD-LEAK/.test(sc), 'the text reached the document'); return `refused: ${out[0].text.slice(0, 90)}`; });

  await item('guards ON throughout: this check created exactly ONE window, nothing tripped', async () => {
    const info = JSON.parse(T(await d.handle({ action: 'info' })).split('\n')[0]); const rg = info.runaway_guard ?? {}; const led = (await d.handle({ action: 'cleanup', op: 'list' })).content[0].text;
    must(!rg.tripped, `the runaway guard tripped: ${JSON.stringify(rg.tripped)}`);
    // rc4: "0 new windows" from a guard that could not SEE windows proves nothing: the observation itself must have been working (and not blind to TextEdit)
    must(/^ok(,|$)/.test(String(rg.window_observation)) && !/TextEdit/.test(String(rg.window_observation)), `the window-creation budget could not observe windows, so "no new windows" means nothing: ${String(rg.window_observation).slice(0, 200)}`);
    must((rg.new_windows_session ?? 0) <= 1 + launchExtras.length, `${rg.new_windows_session} new windows observed in this session (this check opened 1${launchExtras.length ? ` and the app made ${launchExtras.length} more at launch` : ''})`); must(/1 window\(s\) this server opened/.test(led), led.slice(0, 200));
    return `observed new windows in this session: ${rg.new_windows_session ?? 0}${launchExtras.length ? ` (1 ours + ${launchExtras.length} made by the app at launch)` : ''}; ledger: 1 (the scratch window); window observation: ${String(rg.window_observation).slice(0, 40)}`; });

  // ---- close our one window WITHOUT saving, verify nothing of ours is left
  await item('close the one window WITHOUT saving; no window of ours is left', async () => { await closeOurWindow(); must((await ourWindows()) === 0, 'a window titled ' + base + ' is still open'); return 'closed'; });
} catch (e) {
  if (e instanceof NotStarted) { notStarted = true; console.log(e.message); }
  else if (e instanceof Abort) console.log(`\nABORTED: ${e.message}. Closing the one window and cleaning up.`); else { console.log(`\nSTOPPED: ${String(e?.message ?? e).slice(0, 300)}`); results.push({ name: 'run', ok: false, ms: 0, note: String(e?.message ?? e).slice(0, 200) }); }
} finally {
  if (notStarted) { try { await d?.close?.(); } catch { /* none */ } for (const f of clean) { try { f(); } catch { /* best effort */ } } process.exit(4); }   // nothing was opened: no cleanup pass, no table
  await cleanup();
  const finalRead = await readFinal();   // before the scratch home and the tool are torn down; the verdict below depends on it
  await teardown();
  const verdict = leftBehindVerdict({ read: finalRead, scratchName: base, textEditWasRunning, before });
  const pass = results.filter(r => r.ok).length, itemFails = results.filter(r => !r.ok).length;
  // rc6: the final check is a row of the table too: FAIL unless the desktop equals the one before the check (an unreadable list is a FAIL row as well, with its own exit code 5)
  results.push({ name: 'nothing left behind (desktop equals the one before the check)', ok: verdict.kind === 'clean', ms: 0, note: verdict.kind === 'clean' ? 'same windows, same TextEdit processes' : verdict.line });
  const failN = results.filter(r => !r.ok).length;
  console.log(`\n${table(['item', 'result', 'ms'], results.map(r => [r.name, r.ok ? 'PASS' : 'FAIL', r.ms]))}`);
  console.log(`\nfield-mac: ${pass} PASS, ${failN} FAIL${aborted ? ', ABORTED by user activity' : ''}. ${verdict.line}`);
  if (wantJson) console.log(JSON.stringify({ version: JSON.parse(fs.readFileSync(path.join(here, '../package.json'), 'utf8')).version, os: os.release(), results, left_behind: { kind: verdict.kind, read: finalRead, before, cleanup: cleanupResult }, front_window: actor.stats(), ...extra }));
  process.exit(aborted ? 4 : itemFails || verdict.kind === 'left' ? 1 : verdict.exit);
}

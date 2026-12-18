// test/field-mac-lib.mjs — the pure parts of the Mac field check (unit-tested on Linux in test/program.mjs): HID idle parsing, the "has the person touched the machine" detector, table text,
// and (0.14.0) the window-list preflight helpers: how to read the result of the `windows` action, the NOT STARTED text, and the permission record the check borrows from the person's home.
// rc4: the window list is read through the Accessibility API (src/axwindows.ts). A list that could not be read, or not for an app the check cares about, is never "0 windows": see classifyWindows,
// problemsFor and leftBehindVerdict (the last line of the check says "nothing left" only when the final list was actually readable).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

/** The first words of a refused `windows` result (src/permissions.ts WINDOWS_NOT_PERMITTED; test/program.mjs keeps the two equal). */
export const WINDOWS_NOT_PERMITTED = 'windows: not permitted \u2014';
/** The marker of an incomplete list (src/axwindows.ts WINDOW_LIST_INCOMPLETE; test/axwindows.mjs keeps the two equal): one line per app Accessibility could not read. */
export const WINDOW_LIST_INCOMPLETE = 'WINDOW LIST INCOMPLETE';
/** The apps a listing text says it could not read: [{app, message}] (the same parse as src/axwindows.ts windowListProblems). */
export function windowProblems(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (!line.startsWith(`${WINDOW_LIST_INCOMPLETE}: app `)) continue;
    const m = /^WINDOW LIST INCOMPLETE: app ("(?:[^"\\]|\\.)*"): (.*)$/.exec(line); if (!m) { out.push({ app: '', message: line }); continue; }
    let app = m[1]; try { app = JSON.parse(m[1]); } catch { /* keep the quoted text */ }
    out.push({ app, message: m[2] });
  }
  return out;
}
/** What a `windows` tool result says. 'refused' = the list may not be read (unattended, Accessibility not known): NOT "no windows". 'error' = the call failed for another reason, INCLUDING a list the
 *  Accessibility API could not read (refused for every app, or no row and an app that did not answer): NOT "no windows" either.
 *  'empty' = Accessibility answered for every app and no window is open. 'rows' = a listing; `problems` names the apps it could not read (their windows may be missing: ask problemsFor before trusting a count). */
export function classifyWindows(res) {
  const text = (res?.content ?? []).filter(c => c?.type === 'text').map(c => String(c.text ?? '')).join('\n');
  if (res?.isError) return { kind: text.includes(WINDOWS_NOT_PERMITTED) ? 'refused' : 'error', text, problems: [] };
  if (/^\(no windows/.test(text.trim())) return { kind: 'empty', text, problems: [] };
  return { kind: 'rows', text, problems: windowProblems(text) };
}
/** The problems of a classified listing that concern `app` (a problem with no app name concerns everyone). */
export const problemsFor = (w, app) => (w?.problems ?? []).filter(p => !p.app || p.app === app);
/** A window title for a probe that leaves the machine: anything that looks like a path or an email address is cut to its first 3 characters + an ellipsis; a long title is cut at 60. Nothing else is changed. */
export function redactTitle(title) {
  const t = String(title ?? ''); const chars = [...t];
  if (/[\/\\]/.test(t) || /^~/.test(t) || /[^\s@]+@[^\s@]+\.[^\s@]+/.test(t)) return `${chars.slice(0, 3).join('')}\u2026`;
  return chars.length > 60 ? `${chars.slice(0, 57).join('')}\u2026` : t;
}
/** How many listed windows carry `title` (one row per window: app, title, geometry). */
export const countTitled = (text, title) => String(text).split('\n').filter(l => l.includes(title)).length;
/** The text of the stop before anything was opened (exit code 4). */
export const NOT_STARTED_MESSAGE = 'field-mac: NOT STARTED: window listing is not permitted (Accessibility is not granted to the app running this check): run `nexus-desktop setup-permissions` once at the keyboard, then run this again. Nothing was done.';
/** The words the check ends with when it could not read the final window list (it must never say "nothing left" then). */
export const COULD_NOT_VERIFY = 'COULD NOT VERIFY that no window of ours is left: check TextEdit for windows titled nx-field-check-*.txt';

// ── rc6: the final "left behind" check compares the WHOLE desktop with how it was before the check opened anything ──
// (a Mac on macOS 11.7, rc5: the old check looked only for a window titled with its own scratch file, said "nothing", and two more TextEdit windows and a TextEdit process were still there.)
/** The windows of a `windows` listing as rows { app, title } (a row = app TAB title TAB geometry), plus the apps whose list could not be read (their windows may be missing). */
export function parseWindowSnapshot(text) {
  const rows = [];
  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith(WINDOW_LIST_INCOMPLETE) || line.startsWith('(no windows')) continue;
    const c = line.split('\t'); if (c.length < 2 || !c[0]) continue;
    rows.push({ app: c[0], title: c[1] });
  }
  const unreadable = windowProblems(text).map(p => p.app || '*');
  return { rows, unreadable };
}
const rowKey = r => `${r.app}\u0000${r.title}`;
/** The items of `a` that `b` does not account for, counting duplicates (two "Untitled" windows are two). */
export function multisetMinus(a, b, key = rowKey) {
  const have = new Map(); for (const x of b) have.set(key(x), (have.get(key(x)) ?? 0) + 1);
  const out = []; for (const x of a) { const n = have.get(key(x)) ?? 0; if (n > 0) have.set(key(x), n - 1); else out.push(x); }
  return out;
}
/** The pids of the processes named exactly `app` ("pgrep -x"): { ok: true, pids } (empty = not running) or { ok: false, why }. `exec` is injectable for tests. */
export function listProcesses(app, exec = execFileSync) {
  try { const out = String(exec('pgrep', ['-x', app], { encoding: 'utf8', timeout: 5000 })); return { ok: true, pids: out.split(/\s+/).filter(Boolean).sort((x, y) => Number(x) - Number(y)) }; }
  catch (e) { if (e && e.status === 1) return { ok: true, pids: [] }; return { ok: false, why: String(e?.message ?? e).slice(0, 160) }; }
}
const fmtRow = r => `${r.app}: "${redactTitle(r.title)}"`;
const fmtRows = rs => rs.slice(0, 12).map(fmtRow).join(', ') + (rs.length > 12 ? `, and ${rs.length - 12} more` : '');
/** What differs between two snapshots { rows, unreadable } (apps whose list could not be read on either side are left out of the comparison and returned in `notCompared`).
 *  rc7: only the app the check started / touched (`app`) is compared window by window (by title). Every OTHER app is compared by its window COUNT only: a bystander's titles change by themselves
 *  (an iTerm2 title with a spinner glyph, a browser tab title, a clock) and reported "1 window gone, 1 new" for a window that was only retitled (field, rc6). */
export function diffSnapshots(before, after, app = 'TextEdit') {
  const skip = new Set([...(before.unreadable ?? []), ...(after.unreadable ?? [])]); const all = skip.has('*');
  const keep = r => !all && !skip.has(r.app);
  const b = before.rows.filter(keep), a = after.rows.filter(keep);
  const mineB = b.filter(r => r.app === app), mineA = a.filter(r => r.app === app);
  const count = rows => { const m = new Map(); for (const r of rows) if (r.app !== app) m.set(r.app, (m.get(r.app) ?? 0) + 1); return m; };
  const cb = count(b), ca = count(a), countChanges = [];
  for (const name of new Set([...cb.keys(), ...ca.keys()])) { const x = cb.get(name) ?? 0, y = ca.get(name) ?? 0; if (x !== y) countChanges.push({ app: name, before: x, after: y }); }
  return { added: multisetMinus(mineA, mineB), removed: multisetMinus(mineB, mineA), countChanges, notCompared: [...skip].sort(), compared: a.length };
}
/** The last line of the check. `read` = the FINAL state as the check read it: { ok: true, ours: <windows titled like ours>, rows, unreadable, procs: { ok, pids } } or { ok: false, why }.
 *  `before` (rc6) = the same read BEFORE anything was opened: { rows, unreadable, procs }. With it the line compares the whole desktop: every window of every app and the process list of `app`.
 *  clean -> "Left behind: nothing ... [checked]" (exit 0 unless an item failed); left -> LEFT BEHIND / DIFFERENT FROM BEFORE (exit 1); unreadable -> COULD NOT VERIFY (exit 5). Without `before` only the
 *  windows titled like the scratch file are checked (the rc4 behaviour). */
export function leftBehindVerdict({ read, scratchName, textEditWasRunning, before, app = 'TextEdit' }) {
  if (!read || read.ok !== true) return { kind: 'unverified', exit: 5, line: `${COULD_NOT_VERIFY}${read?.why ? ` (the final window list could not be read: ${String(read.why).slice(0, 240)})` : ''}` };
  const problems = [], changed = [], byApps = [];
  if (read.ours > 0) problems.push(`${read.ours} window(s) titled ${scratchName} are still open in ${app}`);
  let diff = null;
  if (before) {
    if (before.procs?.ok === false || read.procs?.ok === false) return { kind: 'unverified', exit: 5, line: `${COULD_NOT_VERIFY} (the ${app} process list could not be read: ${String(before.procs?.why ?? read.procs?.why).slice(0, 200)})` };
    diff = diffSnapshots(before, read, app);
    const addedElse = diff.added.filter(r => !(read.ours > 0 && r.app === app && r.title.includes(scratchName)));
    if (addedElse.length) problems.push(`${addedElse.length} window(s) that were not open before the check: ${fmtRows(addedElse)}`);
    for (const c of diff.countChanges.filter(c => c.after > c.before)) byApps.push(c.app);
    for (const c of diff.countChanges.filter(c => c.after > c.before)) problems.push(`${c.app} has ${c.after - c.before} window(s) more than before the check (was ${c.before}, now ${c.after})`);
    const pa = read.procs?.pids ?? [], pb = before.procs?.pids ?? [];
    if (!textEditWasRunning) { if (pa.length) problems.push(`the ${app} process is still running (pid ${pa.join(', ')}) although the check started it`); }
    else { const gone = multisetMinus(pb, pa, String), fresh = multisetMinus(pa, pb, String); if (fresh.length) problems.push(`a ${app} process that was not there before (pid ${fresh.join(', ')})`); if (gone.length) changed.push(`${app} was running before the check (pid ${gone.join(', ')}) and is not now`); }
    if (diff.removed.length) changed.push(`${diff.removed.length} ${app} window(s) that were open before are gone: ${fmtRows(diff.removed)}`);
    for (const c of diff.countChanges.filter(c => c.after < c.before)) changed.push(`${c.app} has ${c.before - c.after} window(s) fewer than before the check (was ${c.before}, now ${c.after})`);
  }
  if (problems.length || changed.length) {
    const head = problems.length ? 'LEFT BEHIND' : 'DIFFERENT FROM BEFORE';
    // rc8: only windows of the app the check started are "closed without saving"; a bystander's extra window is closed by hand, nothing is discarded in an app the check did not start
    const appWin = problems.some(p => / (are still open in|that were not open before the check)/.test(p)), proc = problems.some(p => /process is still running/.test(p)), by = byApps.length > 0;
    const first = [appWin ? 'Close those windows without saving' : '', proc ? `${appWin ? 'quit' : 'Quit'} ${app}` : ''].filter(Boolean).join(' and ');
    const tail = !problems.length ? '' : [first ? ` ${first} by hand.` : '', by ? (first ? ` Close the extra window(s) of ${byApps.join(', ')} by hand too (the check did not start ${byApps.length > 1 ? 'those apps' : 'that app'}).` : ' Close them by hand.') : ''].join('');
    return { kind: 'left', exit: 1, line: `${head}: ${[...problems, ...changed].join('; ')}.${tail}`, problems: [...problems, ...changed] };
  }
  if (!before) return { kind: 'clean', exit: 0, line: `Left behind: nothing (the scratch window is closed without saving, ${scratchName} is deleted${textEditWasRunning ? '' : ', TextEdit was quit because the check started it'}) [checked: the final window list was read through the Accessibility API and no window titled ${scratchName} remains].` };
  const apps = new Set(read.rows.map(r => r.app)).size; const pids = read.procs?.pids ?? [];
  const skipped = diff.notCompared.length ? `; NOT compared (their window list could not be read): ${diff.notCompared.join(', ')}` : '';
  return { kind: 'clean', exit: 0, line: `Left behind: nothing (the window count of all ${apps} app(s) with a window (${diff.compared} window(s) in all; the ${app} windows are compared by title, the windows of every other app by count only, because a title such as a terminal's spinner changes by itself) and the ${app} process list are the same as before the check opened anything: ${app} ${pids.length ? `running, pid ${pids.join(', ')}` : 'not running'}; the scratch window is closed without saving, ${scratchName} is deleted${textEditWasRunning ? '' : `, ${app} was quit because the check started it`}${skipped}) [checked: the final window list was read through the Accessibility API and equals the one read before anything was opened, no window titled ${scratchName} remains, and the ${app} process list was read with pgrep].` };
}

/** rc7: dismiss the "save changes?" sheet of the front window WITHOUT saving, in a way that works on macOS 11.7 and 15.3 (field, rc6: on 11.7 a quit showed one sheet per document, and cmd+d did nothing;
 *  the button is named "Delete" there and "Don't Save" on other versions). The ladder, each step checked by `progress()` (a signature that changes when the window closes or the process goes):
 *  press the Accessibility button "Delete", press "Don't Save" (curly and straight apostrophe), then keys: cmd+Delete, Delete (only when a sheet was SEEN: a plain Delete would otherwise
 *  edit the document), cmd+d. Keys are sent only when a sheet is present (or its presence cannot be told). Returns { ok, step } (step = what worked, or null). Never types text. */
export async function discardSheet(ctx) {
  const { handle, sleep, app, progress, sheetPresent = async () => null, pauseMs = 600, log = () => {} } = ctx;
  const T = r => (r?.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  const seen = await sheetPresent();
  if (seen === false) return { ok: false, step: null, why: 'no sheet is showing' };
  const before = await progress();
  const press = label => () => handle({ action: 'press', app, role: 'Button', label, screenshot: false });
  const key = (k, extra = {}) => () => handle({ action: 'key', text: k, screenshot: false, ...extra });
  const steps = [['the "Delete" button', press('Delete')], ['the "Don\u2019t Save" button', press('Don\u2019t Save')], ['the "Don\'t Save" button', press("Don't Save")], ['cmd+Delete', key('cmd+Delete')]];
  if (seen === true) steps.push(['the Delete key', key('Delete', { expect_front: app })]);
  steps.push(['cmd+d', key('cmd+d')]);
  for (const [name, run] of steps) {
    let r; try { r = await run(); } catch (e) { r = { isError: true, content: [{ type: 'text', text: String(e?.message ?? e) }] }; }
    if (r?.isError) { log(`discard: ${name} did not work (${T(r).slice(0, 80)})`); continue; }
    await sleep(pauseMs); const now = await progress();
    if (before === null || now === null || now !== before) return { ok: true, step: name };
    log(`discard: ${name} was sent but nothing changed`);
  }
  return { ok: false, step: null, why: 'no step dismissed the sheet' };
}

/** rc6/rc7: close what the check (or the app, when it started) left open, and quit the app when the check started it, VERIFYING each step. Pure orchestration: every effect goes through `ctx`.
 *  ctx: { handle(action) (the tool), readWindows() -> listing text (throws when unreadable), listProcs() -> { ok, pids }, sleep(ms), app, before: { rows }, startedByCheck, log(text), quitTries (rounds, default 8:
 *  one per document with a sheet, plus slack), pauseMs }.
 *  Never types text; the keys it sends are cmd+w (close), cmd+q (quit, only for an app the check started) and, only when a save sheet is showing, the discard ladder of discardSheet, each only after
 *  `focus_window` reported that the target really is in front. Each round of the quit is: cmd+q, check the process, and when it is still there dismiss the sheet without saving and go on
 *  (rc7: on macOS 11.7 TextEdit showed one sheet per document, 2 documents = 2 rounds). Returns { closed: [titles], stuck: [titles], quit: null | { gone, attempts, pids }, discards: [step names], notes: [] }. */
export async function cleanupApp(ctx) {
  const { handle, readWindows, listProcs, sleep, app, before, startedByCheck, log = () => {}, quitTries = 8, pauseMs = 700 } = ctx;
  const out = { closed: [], stuck: [], quit: null, discards: [], notes: [] };
  const T = r => (r?.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  const mine = rows => rows.filter(r => r.app === app);
  const extras = async () => multisetMinus(mine(parseWindowSnapshot(await readWindows()).rows), mine(before.rows));
  const progress = async () => { try { const n = mine(parseWindowSnapshot(await readWindows()).rows).length; const p = listProcs(); return `${n}|${p.ok ? p.pids.join(',') : '?'}`; } catch { return null; } };
  const sheetPresent = async () => { try { const r = await handle({ action: 'scan', app, filter: { role: 'Sheet' }, limit: 3, screenshot: false }); if (r?.isError) return null; return /sheet/i.test(T(r).split('\n').slice(1).join('\n')); } catch { return null; } };
  const discard = async () => { const r = await discardSheet({ handle, sleep, app, progress, sheetPresent, log }); if (r.ok) out.discards.push(r.step); else out.notes.push(`could not dismiss a save sheet: ${r.why}`); return r.ok; };
  try {
    for (let round = 0; round < 12; round++) {
      const ex = (await extras()).filter(r => !out.stuck.includes(r.title)); if (!ex.length) break;
      const target = ex[0], n0 = ex.length;
      const f = await handle({ action: 'focus_window', app, title: target.title, screenshot: false });
      if (f?.isError) { out.stuck.push(target.title); out.notes.push(`could not bring "${redactTitle(target.title)}" to the front: ${T(f).slice(0, 120)}`); continue; }
      await sleep(300); await handle({ action: 'key', text: 'cmd+w', screenshot: false }); await sleep(900);
      let now = await extras();
      if (now.length >= n0) { await discard(); await sleep(300); now = await extras(); }   // the "save changes?" sheet
      if (now.length >= n0) { out.stuck.push(target.title); out.notes.push(`"${redactTitle(target.title)}" did not close`); } else { out.closed.push(target.title); log(`closed an extra ${app} window: ${redactTitle(target.title)}`); }
    }
  } catch (e) { out.notes.push(`window cleanup stopped: ${String(e?.message ?? e).slice(0, 200)}`); }
  if (startedByCheck) {
    let pr = listProcs(); let attempts = 0;
    for (; attempts < quitTries && pr.ok && pr.pids.length; attempts++) {
      const f = await handle({ action: 'focus_window', app, screenshot: false }).catch(e => ({ isError: true, content: [{ type: 'text', text: String(e?.message ?? e) }] }));
      if (f?.isError) { out.notes.push(`could not bring ${app} to the front to quit it: ${T(f).slice(0, 120)}`); await sleep(pauseMs); pr = listProcs(); continue; }   // never cmd+q without it: the keys would go to another app
      await sleep(300); await handle({ action: 'key', text: 'cmd+q', screenshot: false }); await sleep(pauseMs); pr = listProcs();
      if (pr.ok && pr.pids.length) { await discard(); await sleep(300); pr = listProcs(); }   // a save sheet blocked the quit (one per document): dismiss it without saving, quit again in the next round
    }
    out.quit = { gone: pr.ok && pr.pids.length === 0, attempts, pids: pr.ok ? pr.pids : [], ...(pr.ok ? {} : { why: pr.why }) };
  }
  return out;
}

/** rc6/rc7: the settle comparison's verdict. The tool is NOT failed because adaptive is not faster (field data, rc5: on two Macs it was slower on every action); it fails only on CORRECTNESS: an action that
 *  errored (the caller's `must`) or an outcome word that is none of stable / quiet / cap (fixed). rc7: "verify-on caught N missed settles" is INFORMATIONAL: in the rc6 field run the changing pixels were
 *  a text caret (x 4-6, y 29-41 points, at most 100 pixels, on both Macs), which can make the verify step see a state the settle did not, a false positive. The note always says whether adaptive paid off here;
 *  the macOS default stays `fixed` either way. settle[variant][action] = { ms, outs }. */
export function settleVerdict(settle, variants, acts) {
  const tot = vn => acts.reduce((s, an) => s + (settle[vn]?.[an]?.ms ?? 0), 0);
  const outsOf = vn => acts.flatMap(an => settle[vn]?.[an]?.outs ?? []);
  const caps = vn => outsOf(vn).filter(o => o.startsWith('cap')).length;
  const total = outsOf('adaptive, verify on').length;
  const missed = outsOf('adaptive, verify on').filter(o => o.includes('+recapture')).length;
  const odd = variants.flatMap(vn => outsOf(vn).filter(o => !/^(fixed|stable|quiet|cap)(\+recapture)?$/.test(o)));
  const problems = [];
  if (odd.length) problems.push(`unknown settle outcome(s): ${[...new Set(odd)].join(', ')}`);
  const f = tot('fixed'), a0 = tot('adaptive, verify off'), a1 = tot('adaptive, verify on');
  const faster = a1 < f && caps('adaptive, verify on') <= 2;
  const note = `totals over ${acts.length} actions x 3: fixed ${f} ms, adaptive/verify off ${a0} ms, adaptive/verify on ${a1} ms; adaptive ended on its cap ${caps('adaptive, verify on')} of ${total}; ` +
    (faster ? 'adaptive was faster in this run, but the macOS default stays fixed (adaptive is opt-in: NEXUS_DESKTOP_SETTLE=adaptive)' : 'adaptive settle: opt-in, not faster on macOS in field data; the macOS default stays fixed (NEXUS_DESKTOP_SETTLE=adaptive to opt in)') +
    `; verify-on re-captures (missed settles): ${missed} of ${total} (informational, not a failure: a caret in the hashed region can cause false positives)`;
  return { ok: problems.length === 0, problems, note, faster, totals: { fixed: f, off: a0, on: a1 }, caps: caps('adaptive, verify on'), missed };
}

/** rc6: where do the pixels of an UNCHANGED region differ? Reads uncompressed BMP captures (screencapture -t bmp) of the same region and returns the bounding box (in the capture's pixels, top-left origin)
 *  of every pixel that differs from the first capture, how many captures were different, and how many pixels differed at most: a blinking caret is a few pixels in one spot, a clock a strip, a changing
 *  shadow an edge. Null fields = the captures could not be read as BMP. */
export function parseBmp(buf) {
  if (!buf || buf.length < 54 || buf[0] !== 0x42 || buf[1] !== 0x4d) return null;
  const off = buf.readUInt32LE(10), w = buf.readInt32LE(18), hRaw = buf.readInt32LE(22), bpp = buf.readUInt16LE(28);
  if (!(w > 0 && hRaw !== 0 && bpp >= 8 && bpp % 8 === 0)) return null;
  const h = Math.abs(hRaw), stride = Math.floor((bpp * w + 31) / 32) * 4;
  if (off + stride * h > buf.length) return null;
  return { w, h, bpp, off, stride, topDown: hRaw < 0 };
}
export function bmpDiffReport(bufs) {
  const ps = bufs.map(parseBmp); if (!bufs.length || ps.some(p => !p)) return { parsed: false, why: 'not an uncompressed BMP' };
  const p0 = ps[0]; if (ps.some(p => p.w !== p0.w || p.h !== p0.h || p.bpp !== p0.bpp)) return { parsed: false, why: 'the captures differ in size' };
  const distinct = new Set(bufs.map(b => createHash('md5').update(b).digest('hex'))).size, bp = p0.bpp / 8;
  let x1 = Infinity, y1 = Infinity, x2 = -1, y2 = -1, maxPix = 0, differing = 0;
  for (let k = 1; k < bufs.length; k++) {
    let pix = 0;
    for (let row = 0; row < p0.h; row++) {
      const o = p0.off + row * p0.stride, a = bufs[0].subarray(o, o + p0.w * bp), b = bufs[k].subarray(o, o + p0.w * bp);
      if (a.equals(b)) continue;
      const y = p0.topDown ? row : p0.h - 1 - row;
      for (let x = 0; x < p0.w; x++) { let d = false; for (let c = 0; c < bp; c++) if (a[x * bp + c] !== b[x * bp + c]) { d = true; break; } if (d) { pix++; if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y; } }
    }
    if (pix) differing++; if (pix > maxPix) maxPix = pix;
  }
  return { parsed: true, captures: bufs.length, width: p0.w, height: p0.h, distinct, differing, maxPixels: maxPix, box: x2 >= 0 ? { x1, y1, x2, y2 } : null };
}
/** One sentence for the field table: where the unchanged region changed by itself. */
export function describeBmpDiff(r, regionPts) {
  if (!r?.parsed) return `could not be analysed (${r?.why ?? 'no capture'})`;
  if (!r.box) return `${r.captures} captures of the unchanged region were pixel-identical (${r.distinct} distinct file bytes)`;
  const sx = regionPts?.w ? r.width / regionPts.w : 1, b = r.box, pts = v => Math.round(v / sx);
  return `${r.differing} of ${r.captures - 1} later captures differ from the first (${r.distinct} distinct in ${r.captures}); changed pixels lie in x ${pts(b.x1)}-${pts(b.x2)}, y ${pts(b.y1)}-${pts(b.y2)} points of a ${regionPts ? `${regionPts.w}x${regionPts.h}` : `${r.width}x${r.height}`} point region, ${r.maxPixels} pixel(s) at most (a few pixels in one small box = a blinking caret; a wide strip = a clock or an animation)`;
}
/** rc7: the "hash cost" item is INFORMATIONAL. Field (rc6, a Mac on macOS 11.7): best region hash 226 ms vs the old signature 245 ms, another run 177 vs 211: a 19 ms difference between two noisy
 *  numbers failed the item. It fails only when the region hash is clearly worse: more than 1.5 x the old signature. Otherwise PASS with the numbers and what to do about them. */
export function hashCostVerdict(best, legacy) {
  const clearlyWorse = legacy > 0 && best > legacy * 1.5, cheaper = best <= legacy * 0.85 || best <= 90;
  const note = `best region hash ${best} ms vs old signature ${legacy} ms: ${clearlyWorse ? 'CLEARLY WORSE (more than 1.5x): set NEXUS_DESKTOP_HASH=legacy' : cheaper ? 'cheaper' : 'about the same (within noise; informational, not a failure): if you want the old signature anyway, set NEXUS_DESKTOP_HASH=legacy'}`;
  return { ok: !clearlyWorse, note, clearlyWorse };
}

// ── rc7: typing only ever goes to the scratch window ──
// (field, rc6: the text 'abcabc...' typed by the settle comparison was found in "Untitled 21", a window the check did not create.) How that can happen: every action of the check names `app: 'TextEdit'`,
// and the tool's front-window guard accepts ANY window of a named app (test/front-guard.mjs: "app= that is in front types"; it never compares the title against the last screenshot when a target
// is named). TextEdit makes an Untitled window when it launches or restores and that window can become the front window after the check focused its own. So the check focuses the scratch window
// by title before every action that sends input, READS the front window's title through the Accessibility scan and refuses (throws, nothing sent) when it is not the scratch file.
/** The window title in the header of a `scan` result ("accessibility scan — TextEdit / "title" — N elements ...") or null. */
export function parseScanWindowTitle(text) {
  const m = /^accessibility scan \u2014 .*? \/ ("(?:[^"\\]|\\.)*") \u2014 /.exec(String(text ?? '').split('\n')[0]); if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
export class ScratchNotFront extends Error {}
// Actions that send no input: no front-window check (and none of them reaches the tool's runaway guard either: src/desktop.ts answers them before it).
const NO_INPUT_ACTIONS = /^(screenshot|info|windows|cleanup|scan|grab|stats|context|zoom|shot|cursor_position|focus_window|lease|wait|app|watch)$/;
/** An actor for the check: act(a) makes sure the scratch window is the front window, then sends `a` (with `app`), or throws ScratchNotFront without sending anything.
 *  rc8: the front window is READ first (the header of a depth-1 Accessibility scan: cheap, and not subject to the tool's runaway guard). `focus_window` is called ONLY when the scratch window is not in front,
 *  once, followed by a pause and a second read; if it is still not in front the actor refuses. The normal run makes ZERO focus_window calls. rc7 called it before every action and the tool's own runaway guard
 *  refused the 16th identical call within 60 s ("the identical action focus_window was already sent 15 times"): the guard is right and is never worked around. `maxFocus` caps the refocuses per item
 *  (startItem() resets the item counter); stats() reports reads and refocuses so the check can print them.
 *  `opts.fronted` on act() skips the check (the caller did it just before a timed action). */
export function makeScratchActor({ handle, base, app = 'TextEdit', watch, mark, sleep = ms => new Promise(r => setTimeout(r, ms)), maxFocus = 3, pauseMs = 300 }) {
  const T = r => (r?.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  const st = { reads: 0, focuses: 0, item: 0, itemReads: 0, events: [] };
  async function frontTitle() {
    st.reads++; st.itemReads++;
    const s = await handle({ action: 'scan', app, depth: 1, max: 8, limit: 1, screenshot: false });
    if (s?.isError) throw new ScratchNotFront(`could not read which ${app} window is in front: ${T(s).slice(0, 160)}. Nothing was typed.`);
    return parseScanWindowTitle(T(s));
  }
  const isScratch = t => t !== null && String(t).includes(base);
  async function ensure() {
    let t = await frontTitle(); if (isScratch(t)) return { refocused: false };
    if (st.item >= maxFocus) throw new ScratchNotFront(`the front ${app} window is ${t === null ? 'unknown' : JSON.stringify(t)}, not the scratch window ${base}, and the ${st.item} refocus attempt(s) allowed in this item were already used. Nothing was typed.`);
    st.item++; st.focuses++; st.events.push(`front was ${t === null ? 'unknown' : JSON.stringify(t)}`);
    const f = await handle({ action: 'focus_window', app, title: base, screenshot: false });
    if (f?.isError) throw new ScratchNotFront(`the front ${app} window is ${t === null ? 'unknown' : JSON.stringify(t)}, not the scratch window ${base}, and focusing it failed: ${T(f).slice(0, 160)}. Nothing was typed.`);
    await sleep(pauseMs); t = await frontTitle();
    if (!isScratch(t)) throw new ScratchNotFront(`the front ${app} window is ${t === null ? 'unknown' : JSON.stringify(t)}, not the scratch window ${base}, even after one focus_window. Nothing was typed.`);
    return { refocused: true };
  }
  async function act(a, opts = {}) {
    if (watch) await watch();
    if (!opts.fronted && !NO_INPUT_ACTIONS.test(a.action)) await ensure();
    const r = await handle({ app, ...a }); if (mark) mark(); return r;
  }
  return { ensure, act, startItem() { st.item = 0; st.itemReads = 0; }, stats: () => ({ reads: st.reads, focuses: st.focuses, itemFocuses: st.item, itemReads: st.itemReads, events: [...st.events] }) };
}

// ── rc8: the settle comparison, shared by the script and its test ──
export const SETTLE_VARIANTS = [['fixed', { NEXUS_DESKTOP_SETTLE: 'fixed' }], ['adaptive, verify off', { NEXUS_DESKTOP_SETTLE: 'adaptive', NEXUS_DESKTOP_SETTLE_VERIFY: '0' }], ['adaptive, verify on', { NEXUS_DESKTOP_SETTLE: 'adaptive' }]];
export const SETTLE_ACTS = [['type a', { action: 'type', text: 'a' }], ['key BackSpace', { action: 'key', text: 'BackSpace' }], ['key cmd+a', { action: 'key', text: 'cmd+a' }], ['key Right', { action: 'key', text: 'Right' }], ['menu bar on (ctrl+F2)', { action: 'key', text: 'ctrl+F2' }], ['menu bar off (Escape)', { action: 'key', text: 'Escape' }]];
/** 3 modes x 6 actions x `rounds`: for each mode `setup(env)` makes a fresh tool, one screenshot records the front window, then every action is preceded by the actor's front-window READ (ensure) and timed
 *  without it. Returns settle[mode][action] = { ms (median), outs }. Throws when an action errored (the message names it). */
export async function settleComparisonLoop({ variants = SETTLE_VARIANTS, acts = SETTLE_ACTS, setup, actor, now = Date.now, rounds = 3 }) {
  const T = r => (r?.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n'); const settle = {};
  for (const [vn, env] of variants) {
    await setup(env); await actor.act({ action: 'screenshot' }); settle[vn] = {};
    for (const [an, a] of acts) {
      const ms = [], outs = [];
      for (let i = 0; i < rounds; i++) {
        await actor.ensure(); const t = now(); const r = await actor.act({ ...a }, { fronted: true }); ms.push(now() - t);
        if (r?.isError) throw new Error(`${an}: ${T(r).slice(0, 160)}`);
        const m = /settle: (\w+)/.exec(T(r)); outs.push((m ? m[1] : 'fixed') + (/re-captured/.test(T(r)) ? '+recapture' : ''));
      }
      settle[vn][an] = { ms: median(ms), outs };
    }
  }
  return settle;
}

/** The home the tool uses when nothing sets one (the same rule as the server): where `doctor` / `setup-permissions` record what was granted. */
export const defaultHomeDir = (env = process.env, homedir = os.homedir()) => env.NEXUS_BROWSER_HOME ?? path.join(homedir, '.nexus-cortex', 'browser');
/** The check runs in a scratch home (its own audit log, cleanup ledger and stop file), but an Automation answer of "cannot tell" (System Events is not running) counts as granted ONLY through the record
 *  the person made with doctor / setup-permissions, which lives in their home. Without the copy the check would be refused where the real tool is not. Copies the record, never writes to the real home. */
export function seedPermissionRecord(fromHome, toHome, fsx = fs) {
  try { const src = path.join(fromHome, 'permissions.json'); if (!fsx.existsSync(src)) return false; fsx.mkdirSync(toHome, { recursive: true }); fsx.copyFileSync(src, path.join(toHome, 'permissions.json')); return true; } catch { return false; }
}

/** `ioreg -c IOHIDSystem` prints `"HIDIdleTime" = 123456789` (nanoseconds since the last keyboard / mouse event). Returns seconds, or null when the line is absent. */
export function parseHidIdle(text) {
  const m = /"HIDIdleTime"\s*=\s*(\d+)/.exec(String(text)); return m ? Number(m[1]) / 1e9 : null;
}
/** Activity detector. The check starts only after the person has been idle for `minIdle` seconds; from then on the idle clock should read AT LEAST the time since OUR OWN last synthetic
 *  event (whether or not synthetic events reset it): a smaller reading means a person touched the keyboard or mouse. */
export function makeActivityGuard({ readIdle, now = Date.now, minIdleS = 600, toleranceS = 1.0 }) {
  let lastOwn = null;
  return {
    async start(force = false) { const idle = await readIdle(); if (idle === null) return { ok: !!force, idle, why: 'the HID idle time could not be read' }; if (idle < minIdleS && !force) return { ok: false, idle, why: `you were active ${Math.round(idle)} s ago (needs ${minIdleS} s idle; --force overrides)` }; lastOwn = now() - idle * 1000; return { ok: true, idle }; },
    mark() { lastOwn = now(); },
    async check() { const idle = await readIdle(); if (idle === null || lastOwn === null) return { active: false, idle }; const since = (now() - lastOwn) / 1000; return idle + toleranceS < since ? { active: true, idle, since } : { active: false, idle, since }; },
  };
}
export const median = (xs) => { if (!xs.length) return null; const v = [...xs].sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
/** rows: array of arrays of strings -> an aligned plain-text table */
export function table(head, rows) {
  const all = [head, ...rows]; const w = head.map((_, i) => Math.max(...all.map(r => String(r[i] ?? '').length)));
  const line = r => r.map((c, i) => String(c ?? '').padEnd(w[i])).join('  ');
  return [line(head), w.map(n => '-'.repeat(n)).join('  '), ...rows.map(line)].join('\n');
}

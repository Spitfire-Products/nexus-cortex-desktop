// test/fieldmac-cleanup.mjs — rc6: the Mac field check's final "left behind" verification, its cleanup, its settle verdict and its pixel-diff diagnostic, all on Linux with a FAKE desktop.
// Field data (a Mac on macOS 11.7, rc5): the check printed "Left behind: nothing ... TextEdit was quit because the check started it" and right afterwards the window list showed two more TextEdit
// windows ("Untitled 21", "Untitled 11") and a TextEdit process was still running: the old check only looked for a window titled with its own scratch file name.
// The fake world below has windows (app, title), a TextEdit process list, a front window, "Don't Save" sheets and an app that refuses to quit; it answers the same `handle` actions the tool does.
// Run: node test/fieldmac-cleanup.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as lib from './field-mac-lib.mjs';

let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const sleep = async () => {};
const BASE = 'nx-field-check-4242.txt';

/** A fake Mac: windows [{app,title,dirty?}], procs (TextEdit pids), front {app,title}. */
function world(init) {
  const w = { windows: init.windows.map(x => ({ ...x })), pids: [...(init.pids ?? [])], front: null, sheet: null, log: [], refuseQuit: !!init.refuseQuit, focusFails: !!init.focusFails, listFails: !!init.listFails, pgrepFails: !!init.pgrepFails,
    style: init.style ?? 'ax-delete' };   // how the save sheet can be dismissed: ax-delete | ax-dontsave | cmd-delete | delete-key | cmd-d
  const te = () => w.windows.filter(x => x.app === 'TextEdit');
  const text = (t) => ({ content: [{ type: 'text', text: t }] });
  const err = (t) => ({ isError: true, content: [{ type: 'text', text: t }] });
  const dismiss = () => { const i = w.windows.findIndex(x => x.app === 'TextEdit' && x.title === w.sheet.title); if (i >= 0) w.windows.splice(i, 1); w.sheet = null; };   // a real quit needs cmd+q again after a sheet (field, macOS 11.7)
  w.handle = async (a) => {
    w.log.push(a);
    if (a.action === 'focus_window') {
      if (w.focusFails) return err('focus_window: TextEdit did not come to the front');
      if (a.title) { const t = w.windows.find(x => x.app === a.app && x.title === a.title); if (!t) return err(`no window "${a.title}"`); w.front = { app: a.app, title: t.title }; }
      else w.front = { app: a.app, title: w.sheet?.title ?? te()[0]?.title ?? null };
      return text('ok');
    }
    if (a.action === 'scan') { if (a.filter?.role === 'Sheet') return text(`accessibility scan \u2014 TextEdit / ${JSON.stringify(w.sheet?.title ?? '')} \u2014 3 elements in 5 ms\n${w.sheet ? 'e2 Sheet "" 300x200' : ''}`); return text(`accessibility scan \u2014 ${w.front?.app} / ${JSON.stringify(w.front?.title ?? '')} \u2014 1 elements in 5 ms\ne1 Window`); }
    if (a.action === 'press') {
      const want = { 'ax-delete': 'Delete', 'ax-dontsave': 'Don\u2019t Save' }[w.style];
      if (w.sheet && a.role === 'Button' && a.label === want) { dismiss(); return text('pressed e3'); }
      return err(`no element Button ${JSON.stringify(a.label)} in the front window`);
    }
    if (a.action === 'key') {
      const k = a.text, fa = w.front?.app;
      if (fa !== 'TextEdit') return text('key sent to ' + fa);
      if (k === 'cmd+w') { const i = w.windows.findIndex(x => x.app === 'TextEdit' && x.title === w.front.title); if (i >= 0 && w.windows[i].dirty) w.sheet = { title: w.windows[i].title }; else if (i >= 0) w.windows.splice(i, 1); }
      else if (w.sheet && ((k === 'cmd+Delete' && w.style === 'cmd-delete') || (k === 'Delete' && w.style === 'delete-key') || (k === 'cmd+d' && w.style === 'cmd-d'))) dismiss();
      else if (k === 'cmd+q') { if (w.refuseQuit || w.sheet) return text('ok'); const dirty = te().find(x => x.dirty); if (dirty) { w.sheet = { title: dirty.title }; w.front = { app: 'TextEdit', title: dirty.title }; } else { w.windows = w.windows.filter(x => x.app !== 'TextEdit'); w.pids = []; } }
      return text('ok');
    }
    if (a.action === 'windows') return w.snapshotText();
    throw new Error('unexpected action ' + a.action);
  };
  w.snapshotText = () => w.windows.length ? w.windows.map(x => `${x.app}\t${x.title}\t10,10 600x400`).join('\n') : '(no windows \u2014 the Accessibility API answered for all 5 apps)';
  w.readWindows = async () => { if (w.listFails) throw new Error('the window list could not be read \u2014 AX refused'); return w.snapshotText(); };
  w.listProcs = () => (w.pgrepFails ? { ok: false, why: 'pgrep: not found' } : { ok: true, pids: [...w.pids] });
  w.snapshot = () => ({ ...lib.parseWindowSnapshot(w.snapshotText()), procs: w.listProcs() });
  w.final = () => ({ ok: true, ours: lib.countTitled(w.snapshotText(), BASE), ...lib.parseWindowSnapshot(w.snapshotText()), procs: w.listProcs() });
  return w;
}
const desktopBase = [{ app: 'Finder', title: 'Downloads' }, { app: 'Terminal', title: 'bash — 80x24' }, { app: 'Safari', title: 'Start Page' }];
const run = (w, before, startedByCheck, extra = {}) => lib.cleanupApp({ handle: w.handle, readWindows: w.readWindows, listProcs: w.listProcs, sleep, app: 'TextEdit', before, startedByCheck, ...extra });
const typed = w => w.log.filter(a => a.action === 'type' || a.action === 'fill_field' || a.action === 'paste').length;
const keys = w => w.log.filter(a => a.action === 'key').map(a => a.text);

// ── pure parts ──
{ const s = lib.parseWindowSnapshot(`Finder\tDownloads\t1,1 2x2\nTextEdit\tUntitled 21\t3,3 4x4\n${lib.WINDOW_LIST_INCOMPLETE}: app "Foo": AX error -25204 (cannot complete) reading its windows`);
  ok(s.rows.length === 2 && s.rows[1].title === 'Untitled 21' && s.unreadable.length === 1 && s.unreadable[0] === 'Foo', 'parseWindowSnapshot: rows as {app,title}; an app the list could not read is named, the note line is not a window');
  ok(lib.parseWindowSnapshot('(no windows — the Accessibility API answered for all 5 apps)').rows.length === 0, 'parseWindowSnapshot: the "(no windows ...)" note is no window');
  const a = [{ app: 'T', title: 'Untitled' }, { app: 'T', title: 'Untitled' }, { app: 'T', title: 'x' }], b = [{ app: 'T', title: 'Untitled' }];
  ok(lib.multisetMinus(a, b).length === 2 && lib.multisetMinus(b, a).length === 0, 'multisetMinus counts duplicates: two "Untitled" windows are two');
  ok(JSON.stringify(lib.listProcesses('TextEdit', () => '412\n99\n')) === '{"ok":true,"pids":["99","412"]}', 'listProcesses: pgrep output as sorted pids');
  ok(lib.listProcesses('TextEdit', () => { const e = new Error('x'); e.status = 1; throw e; }).pids.length === 0, 'listProcesses: pgrep exit 1 = not running (ok, no pids)');
  ok(lib.listProcesses('TextEdit', () => { throw new Error('ENOENT'); }).ok === false, 'listProcesses: any other failure = unreadable, never "not running"'); }

// ── 1. the clean case: TextEdit not running before; the app made two extra Untitled windows; the check quits it ──
{ const w = world({ windows: desktopBase, pids: [] }); const before = w.snapshot();
  w.windows.push({ app: 'TextEdit', title: BASE }, { app: 'TextEdit', title: 'Untitled 21' }, { app: 'TextEdit', title: 'Untitled 11' }); w.pids = [4711];
  const r = await run(w, before, true);
  ok(r.closed.length === 3 && r.stuck.length === 0 && r.quit?.gone === true, `clean case: all 3 new TextEdit windows closed (the scratch one and 2 Untitled), TextEdit quit and gone (${JSON.stringify(r.quit)})`);
  const v = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before });
  ok(v.kind === 'clean' && v.exit === 0 && /^Left behind: nothing \(/.test(v.line) && /are the same as before the check opened anything/.test(v.line) && /TextEdit not running/.test(v.line) && /TextEdit was quit because the check started it/.test(v.line) && /\[checked: the final window list was read through the Accessibility API and equals the one read before anything was opened/.test(v.line), `clean case, final line: ${v.line}`);
  ok(typed(w) === 0 && keys(w).every(k => ['cmd+w', 'cmd+d', 'cmd+q'].includes(k)), `the cleanup typed no text and sent only cmd+w / cmd+d / cmd+q (${keys(w).join(' ')})`);
  ok(w.windows.length === 3 && w.windows.every(x => x.app !== 'TextEdit'), 'the other apps\' windows were not touched'); }

// ── 2. the field failure: no cleanup of the extras and a surviving process are DETECTED and reported ──
{ const w = world({ windows: desktopBase, pids: [] }); const before = w.snapshot();
  w.windows.push({ app: 'TextEdit', title: 'Untitled 21' }, { app: 'TextEdit', title: 'Untitled 11' }); w.pids = [4711];   // the scratch window itself was closed, as rc5 did; the rest was not seen
  const v = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before });
  ok(v.kind === 'left' && v.exit === 1 && !/Left behind: nothing/.test(v.line), 'field failure: two extra Untitled windows + a surviving process are NOT "nothing left", exit 1');
  ok(/^LEFT BEHIND: 2 window\(s\) that were not open before the check: TextEdit: "Untitled 21", TextEdit: "Untitled 11"; the TextEdit process is still running \(pid 4711\) although the check started it\. Close those windows without saving and quit TextEdit by hand\.$/.test(v.line), `exact dirty line: ${v.line}`);
  const old = lib.leftBehindVerdict({ read: { ok: true, ours: 0 }, scratchName: BASE, textEditWasRunning: false });
  ok(old.kind === 'clean', 'the rc4 line (no before snapshot) could not see it: that is the defect this release fixes'); }

// ── 3. the app refuses to quit: the cleanup retries, then says so; the verdict names the pid ──
{ const w = world({ windows: desktopBase, pids: [] }); const before = w.snapshot();
  w.windows.push({ app: 'TextEdit', title: BASE }); w.pids = [4711]; w.refuseQuit = true;
  const r = await run(w, before, true, { quitTries: 3 });
  ok(r.quit.gone === false && r.quit.attempts === 3 && Number(r.quit.pids[0]) === 4711, `a TextEdit that will not quit: 3 attempts, then gone:false with its pid (${JSON.stringify(r.quit)})`);
  ok(keys(w).filter(k => k === 'cmd+q').length >= 3, 'cmd+q was retried');
  const v = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before });
  ok(v.kind === 'left' && /process is still running \(pid 4711\)/.test(v.line) && v.exit === 1, `a surviving process is reported (${v.line.slice(0, 110)})`); }

// ── 4. TextEdit was already running (with the person's own window): only the NEW windows are closed, it is never quit ──
{ const w = world({ windows: [...desktopBase, { app: 'TextEdit', title: 'Notes.txt' }], pids: [900] }); const before = w.snapshot();
  w.windows.push({ app: 'TextEdit', title: BASE }, { app: 'TextEdit', title: 'Untitled 3' });
  const r = await run(w, before, false);
  ok(r.closed.length === 2 && r.quit === null && !keys(w).includes('cmd+q'), 'TextEdit already running: the 2 new windows are closed, cmd+q is never sent');
  ok(w.windows.some(x => x.title === 'Notes.txt') && w.pids.length === 1, 'the person\'s own TextEdit window and process are untouched');
  const v = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: true, before });
  ok(v.kind === 'clean' && /TextEdit running, pid 900/.test(v.line) && !/was quit because/.test(v.line), `...and the line says TextEdit is still running as before (${v.line.slice(0, 120)})`);
  const w2 = world({ windows: [...desktopBase, { app: 'TextEdit', title: 'Notes.txt' }], pids: [900] }); const b2 = w2.snapshot(); w2.windows.push({ app: 'TextEdit', title: 'Untitled 3' });
  const v2 = lib.leftBehindVerdict({ read: w2.final(), scratchName: BASE, textEditWasRunning: true, before: b2 });
  ok(v2.kind === 'left' && /1 window\(s\) that were not open before the check: TextEdit: "Untitled 3"/.test(v2.line) && !/process is still running/.test(v2.line), 'TextEdit already running + a new Untitled window left = reported, and no complaint about the process'); }

// ── 5. a window with unsaved text: the Don't Save choice (cmd+d) closes it, never a typed answer ──
{ const w = world({ windows: desktopBase, pids: [] }); const before = w.snapshot();
  w.windows.push({ app: 'TextEdit', title: BASE, dirty: true }, { app: 'TextEdit', title: 'Untitled 7', dirty: true }); w.pids = [51];
  const r = await run(w, before, true);
  ok(r.closed.length === 2 && r.quit.gone && r.discards.length === 2 && w.log.filter(a => a.action === 'press' && a.label === 'Delete').length === 2 && typed(w) === 0, `windows with unsaved text are closed with cmd+w, the sheet's Delete button is PRESSED through Accessibility (not cmd+d), TextEdit quit (${keys(w).join(' ')})`); }

// ── 6. focus cannot be moved to the app: no key is sent at all (the keys would go to another app) ──
{ const w = world({ windows: desktopBase, pids: [] }); const before = w.snapshot();
  w.windows.push({ app: 'TextEdit', title: 'Untitled 2' }); w.pids = [7]; w.focusFails = true; w.front = { app: 'Terminal', title: 'bash' };
  const r = await run(w, before, true, { quitTries: 2 });
  ok(keys(w).length === 0 && typed(w) === 0, 'focus_window refused: not one key is sent (never cmd+w or cmd+q into another app)');
  ok(r.stuck.length === 1 && r.quit.gone === false && r.notes.length >= 2, 'the window is reported stuck and the process as still running');
  const v = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before });
  ok(v.kind === 'left' && /Untitled 2/.test(v.line) && /process is still running/.test(v.line), 'and the verdict says so'); }

// ── 7. other differences: a window that was open before is gone; an app whose list could not be read is not compared; an unreadable final list or process list never says "nothing" ──
{ const w = world({ windows: desktopBase, pids: [] }); const before = w.snapshot(); w.windows = w.windows.filter(x => x.app !== 'Safari');
  const v = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before });
  ok(v.kind === 'left' && v.exit === 1 && /^DIFFERENT FROM BEFORE: Safari has 1 window\(s\) fewer than before the check \(was 1, now 0\)\.$/.test(v.line), `a bystander's window that vanished is still a difference, by count (${v.line.slice(0, 100)})`);
  const w2 = world({ windows: desktopBase, pids: [] }); const b2 = { ...w2.snapshot(), unreadable: ['Safari'] }; w2.windows = w2.windows.filter(x => x.app !== 'Safari');
  const v2 = lib.leftBehindVerdict({ read: w2.final(), scratchName: BASE, textEditWasRunning: false, before: b2 });
  ok(v2.kind === 'clean' && /NOT compared \(their window list could not be read\): Safari/.test(v2.line), 'an app whose list could not be read is left out of the comparison, and the clean line says it was not compared');
  const v3 = lib.leftBehindVerdict({ read: { ok: false, why: 'AX refused' }, scratchName: BASE, textEditWasRunning: false, before });
  ok(v3.kind === 'unverified' && v3.exit === 5 && !/Left behind: nothing/.test(v3.line), 'final list unreadable: COULD NOT VERIFY, exit 5');
  const w4 = world({ windows: desktopBase, pids: [], pgrepFails: true }); const v4 = lib.leftBehindVerdict({ read: w4.final(), scratchName: BASE, textEditWasRunning: false, before: w4.snapshot() });
  ok(v4.kind === 'unverified' && /process list could not be read/.test(v4.line), 'process list unreadable: COULD NOT VERIFY, never "nothing"'); }

// ── 7b. rc7 (1): a bystander's retitle is no difference; a real extra window in a bystander is ──
{ const base0 = [{ app: 'iTerm2', title: '\u2733 Claude Code' }, { app: 'Finder', title: 'Downloads' }];
  const w = world({ windows: base0, pids: [] }); const before = w.snapshot();
  w.windows[0].title = '\u2802 Claude Code';   // the spinner glyph changed by itself
  const v = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before });
  ok(v.kind === 'clean' && /^Left behind: nothing/.test(v.line) && /by count only/.test(v.line), `a spinner glyph change in a bystander's title (iTerm2) is NO difference (${v.line.slice(0, 70)})`);
  w.windows[0].title = 'something else entirely'; ok(lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before }).kind === 'clean', 'any retitle of a bystander window is no difference (compared by count)');
  w.windows.push({ app: 'iTerm2', title: '\u2802 Claude Code' });
  const v2 = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before });
  ok(v2.kind === 'left' && /^LEFT BEHIND: iTerm2 has 1 window\(s\) more than before the check \(was 1, now 2\)\./.test(v2.line), `a REAL extra window in a bystander is reported (${v2.line.slice(0, 100)})`);
  const w3 = world({ windows: [...base0, { app: 'TextEdit', title: 'Notes.txt' }], pids: [900] }); const b3 = w3.snapshot(); w3.windows.find(x => x.app === 'TextEdit').title = 'Notes copy.txt'; w3.windows.find(x => x.app === 'iTerm2').title = 'x';
  const v3 = lib.leftBehindVerdict({ read: w3.final(), scratchName: BASE, textEditWasRunning: true, before: b3 });
  ok(v3.kind === 'left' && /TextEdit: "Notes copy\.txt"/.test(v3.line) && !/iTerm2/.test(v3.line), 'the app the check started keeps title-level detail: its retitled window is reported, the bystander retitle is not'); }

// ── 7b2. rc8: the closing advice names only what the check started ──
{ const w = world({ windows: [{ app: 'iTerm2', title: 'a' }], pids: [] }); const before = w.snapshot(); w.windows.push({ app: 'iTerm2', title: 'b' });
  const v = lib.leftBehindVerdict({ read: w.final(), scratchName: BASE, textEditWasRunning: false, before });
  ok(v.line === 'LEFT BEHIND: iTerm2 has 1 window(s) more than before the check (was 1, now 2). Close them by hand.' && !/without saving/.test(v.line), `a leftover window of a bystander app: "Close them by hand." and nothing about saving (${v.line})`);
  const w2 = world({ windows: [{ app: 'iTerm2', title: 'a' }], pids: [] }); const b2 = w2.snapshot(); w2.windows.push({ app: 'iTerm2', title: 'b' }, { app: 'TextEdit', title: 'Untitled 3' }); w2.pids = [12];
  const v2 = lib.leftBehindVerdict({ read: w2.final(), scratchName: BASE, textEditWasRunning: false, before: b2 });
  ok(/Close those windows without saving and quit TextEdit by hand\. Close the extra window\(s\) of iTerm2 by hand too \(the check did not start that app\)\.$/.test(v2.line), `mixed: the TextEdit part says "without saving", the bystander part does not (${v2.line.slice(-150)})`);
  const w3 = world({ windows: desktopBase, pids: [] }); const b3 = w3.snapshot(); w3.pids = [5];
  const v3 = lib.leftBehindVerdict({ read: w3.final(), scratchName: BASE, textEditWasRunning: false, before: b3 });
  ok(/Quit TextEdit by hand\.$/.test(v3.line) && !/without saving/.test(v3.line), 'a surviving process alone: "Quit TextEdit by hand."'); }

// ── 7c. rc7 (2): a quit that needs TWO save sheets (macOS 11.7: one per document), dismissed with the right button ──
{ const docs = [{ app: 'TextEdit', title: 'Untitled 21', dirty: true }, { app: 'TextEdit', title: 'Untitled 11', dirty: true }];
  const w = world({ windows: [...desktopBase, ...docs], pids: [4711] }); const before = { rows: [...lib.parseWindowSnapshot(w.snapshotText()).rows], unreadable: [], procs: { ok: true, pids: [] } };   // the check did not manage to close them in the window stage
  const r = await run(w, before, true);
  ok(r.quit.gone === true && r.quit.attempts === 3 && r.discards.length === 2 && keys(w).filter(k => k === 'cmd+q').length === 3, `two documents = two sheets: cmd+q, discard, cmd+q, discard, cmd+q, gone after 3 rounds (${JSON.stringify(r.quit)}; ${keys(w).join(' ')})`);
  ok(w.log.filter(a => a.action === 'press').every(a => a.role === 'Button' && a.label === 'Delete') && !keys(w).some(k => ['cmd+d', 'Delete', 'cmd+Delete'].includes(k)) && typed(w) === 0, 'the sheet\'s "Delete" button was pressed through Accessibility; no discard key and no text was sent');
  for (const [style, step, wantKeys] of [['ax-dontsave', /Don\u2019t Save/, []], ['cmd-delete', /cmd\+Delete/, ['cmd+Delete']], ['delete-key', /Delete key/, ['cmd+Delete', 'Delete']], ['cmd-d', /cmd\+d/, ['cmd+Delete', 'Delete', 'cmd+d']]]) {
    const w2 = world({ windows: [...desktopBase, ...docs.map(x => ({ ...x }))], pids: [9], style }); const b2 = { rows: lib.parseWindowSnapshot(w2.snapshotText()).rows, unreadable: [], procs: { ok: true, pids: [] } };
    const r2 = await run(w2, b2, true);
    ok(r2.quit.gone === true && r2.discards.length === 2 && r2.discards.every(d => step.test(d)) && wantKeys.every(k => keys(w2).includes(k)), `sheet style "${style}": falls down the ladder to ${r2.discards[0]} and the process is gone (${r2.quit.attempts} rounds)`); }
  const w3 = world({ windows: [...desktopBase, ...docs.map(x => ({ ...x }))], pids: [9], style: 'none' }); const b3 = { rows: lib.parseWindowSnapshot(w3.snapshotText()).rows, unreadable: [], procs: { ok: true, pids: [] } };
  const r3 = await run(w3, b3, true, { quitTries: 3 });
  ok(r3.quit.gone === false && r3.quit.attempts === 3 && r3.notes.some(n => /could not dismiss a save sheet/.test(n)), 'a sheet nothing can dismiss: the process is reported still running after the tries, never "gone"');
  const w4 = world({ windows: desktopBase, pids: [5], refuseQuit: true }); const b4 = w4.snapshot(); w4.windows.push({ app: 'TextEdit', title: 'Untitled 2' }); w4.pids = [5];
  await run(w4, b4, true, { quitTries: 2 });
  ok(!keys(w4).some(k => ['cmd+Delete', 'Delete', 'cmd+d'].includes(k)) && !w4.log.some(a => a.action === 'press'), 'no sheet showing (a hung app): no discard key or button is sent at all (a plain Delete would edit a document)'); }

// ── 7d. rc7 (3): typing only goes to the scratch window ──
{ ok(lib.parseScanWindowTitle('accessibility scan \u2014 TextEdit / "nx-field-check-1.txt" \u2014 5 elements in 9 ms\ne1 Window') === 'nx-field-check-1.txt' && lib.parseScanWindowTitle('accessibility scan \u2014 TextEdit / "Untitled 21" \u2014 5 elements') === 'Untitled 21' && lib.parseScanWindowTitle('nonsense') === null, 'parseScanWindowTitle reads the front window title from a scan header');
  const mk = (front0, { focusFails = false, focusHelps = true } = {}) => { const sent = []; let front = front0; const handle = async a => { sent.push(a); const ok = t => ({ content: [{ type: 'text', text: t }] });
      if (a.action === 'focus_window') { if (focusFails) return { isError: true, content: [{ type: 'text', text: 'did not come to the front' }] }; if (focusHelps) front = BASE; return ok('ok'); }
      if (a.action === 'scan') return ok(`accessibility scan \u2014 TextEdit / ${JSON.stringify(front)} \u2014 3 elements in 4 ms`);
      return ok('done'); }; return { sent, actor: lib.makeScratchActor({ handle, base: BASE, sleep }) }; };
  let m = mk(BASE); let r = await m.actor.act({ action: 'type', text: 'a' });
  ok(!r.isError && m.sent.map(a => a.action).join() === 'scan,type' && m.sent.at(-1).app === 'TextEdit', 'scratch window already in front (the normal case): READ the front title, then type; NO focus_window call');
  m = mk('Untitled 21'); r = await m.actor.act({ action: 'type', text: 'a' });
  ok(!r.isError && m.sent.map(a => a.action).join() === 'scan,focus_window,scan,type' && m.sent[1].title === BASE, 'another window in front: ONE focus_window by title, a second read, THEN type');
  m = mk('Untitled 21', { focusHelps: false }); let err = null; try { await m.actor.act({ action: 'type', text: 'abc' }); } catch (e) { err = e; }
  ok(err instanceof lib.ScratchNotFront && /even after one focus_window/.test(err.message) && !m.sent.some(a => a.action === 'type') && m.sent.filter(a => a.action === 'focus_window').length === 1, 'an Untitled window stays in front after the one focus_window (the field case): REFUSED, nothing typed');
  m = mk('Untitled 21', { focusFails: true }); err = null; try { await m.actor.act({ action: 'key', text: 'BackSpace' }); } catch (e) { err = e; }
  ok(err instanceof lib.ScratchNotFront && /focusing it failed/.test(err.message) && !m.sent.some(a => a.action === 'key'), 'the scratch window cannot be focused: refused, no key sent');
  m = mk(BASE); await m.actor.act({ action: 'screenshot' }); await m.actor.act({ action: 'type', text: 'x' }, { fronted: true });
  ok(m.sent.map(a => a.action).join() === 'screenshot,type', 'a screenshot is not input (no read), and { fronted: true } skips the check the caller did just before a timed action');
  const hole = (await import('../dist/desktop.js'));
  const fake = (front) => { const st = { typed: [] }; const b = { name: 'fake', size: async () => ({ w: 1280, h: 800 }), capture: async (w, h) => Buffer.from(`p${w}x${h}`), move: async () => {}, click: async () => {}, drag: async () => {}, scroll: async () => {}, type: async t => { st.typed.push(t); }, key: async () => {}, cursor: async () => ({ x: 5, y: 5 }), launch: async () => {}, windows: async () => 'w', focus: async () => {}, state: async () => ({ app: 'TextEdit', window: front, windows: [], apps: ['TextEdit'], focus: null }) };
    return { st, d: hole.createDesktop({ mode: 'real', home: fs.mkdtempSync(path.join(os.tmpdir(), 'ftg-')), backend: b, maxWidth: 1280 }) }; };
  process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';
  { const { st, d } = fake('Untitled 21'); const r1 = await d.handle({ action: 'type', text: 'a', app: 'TextEdit', screenshot: false });
    ok(!r1.isError && st.typed.length === 1, 'THE CAUSE (documented): the tool accepts app: "TextEdit" for ANY TextEdit window, so the check\'s own `app: TextEdit` let the text into "Untitled 21"');
    const r2 = await d.handle({ action: 'type', text: 'b', app: 'TextEdit', expect_front: 'nx-field-check-1\\.txt', screenshot: false }); ok(r2.isError && /does not match expect_front/.test(r2.content[0].text) && st.typed.length === 1, 'with expect_front on the scratch title the tool refuses (what the check now relies on too)');
    const r3 = await d.handle({ action: 'type', text: 'c', app: 'TextEdit', window: 'nx-field-check-1.txt', screenshot: false }); ok(r3.isError && /is not the front window/.test(r3.content[0].text) && st.typed.length === 1, 'and so does app + window naming the scratch file; the cold-process item also tries app + window "Untitled" and expect_front "Untitled" while the scratch window is in front'); } }

// ── 7e. rc7 (4): the hash cost item is informational ──
{ let h = lib.hashCostVerdict(226, 245); ok(h.ok && /about the same/.test(h.note) && /NEXUS_DESKTOP_HASH=legacy/.test(h.note) && /226 ms vs old signature 245 ms/.test(h.note), `the field case (226 vs 245 ms) PASSES with the numbers and the legacy hint (${h.note.slice(0, 90)})`);
  h = lib.hashCostVerdict(177, 211); ok(h.ok, '177 vs 211 ms passes');
  h = lib.hashCostVerdict(98, 117); ok(h.ok && /cheaper/.test(h.note), 'a cheaper hash says cheaper');
  h = lib.hashCostVerdict(400, 250); ok(!h.ok && h.clearlyWorse && /CLEARLY WORSE/.test(h.note), '1.6x the old signature FAILS (clearly worse)');
  ok(lib.hashCostVerdict(375, 250).ok && !lib.hashCostVerdict(376, 250).ok, 'the line is exactly 1.5x'); }

// ── 8. the script itself: wired to all of it ──
{ const src = fs.readFileSync(new URL('./field-mac.mjs', import.meta.url), 'utf8'); const code = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  ok(!/Left behind: nothing/.test(code) && /leftBehindVerdict\(\{ read: finalRead, scratchName: base, textEditWasRunning, before \}\)/.test(code), 'field-mac.mjs: the verdict gets the BEFORE snapshot; the "nothing" text exists only in the helper');
  ok(code.indexOf('before = { ...parseWindowSnapshot(w.text)') > 0 && code.indexOf('before = { ...parseWindowSnapshot(w.text)') < code.indexOf("execFileSync('open'"), 'field-mac.mjs: the BEFORE snapshot is read before anything is opened');
  ok(/cleanupApp\(\{/.test(code) && /nothing left behind \(desktop equals the one before the check\)/.test(code) && /itemFails \|\| verdict\.kind === 'left' \? 1 : verdict\.exit/.test(code), 'field-mac.mjs: runs cleanupApp, adds the FAIL row "nothing left behind", exits 1 on a difference and 5 on an unreadable list');
  ok(!/focus_window', app: 'TextEdit', screenshot: false \}\)\.catch\(\(\) => \{\}\); await d\.handle\(\{ action: 'key', text: 'cmd\+q'/.test(code), 'field-mac.mjs: no more cmd+q after an unchecked focus_window');
  ok(/makeScratchActor\(\{/.test(code) && /settleComparisonLoop\(\{ variants, acts, setup:[^}]*\}, actor \}\)/.test(code) && !/d\.handle\(\{ app: 'TextEdit', \.\.\.a \}\)/.test(code), 'field-mac.mjs: every action that sends input goes through the scratch actor; the settle comparison is the shared loop, which reads the front window just BEFORE the clock starts');
  ok(/window: 'Untitled' \}, \{ action: 'type', text: 'FIELD-GUARD-LEAK', expect_front: 'Untitled' \}/.test(code) && /out\.length === 5/.test(code), 'field-mac.mjs: the cold-process item also refuses typing aimed at an Untitled TextEdit window');
  ok(/hashCostVerdict\(best, legacy\.ms\)/.test(code) && !/is not cheaper than the old signature/.test(code), 'field-mac.mjs: the hash cost item is informational (hashCostVerdict)');
  ok(/exactly one new window/.test(code) && /the app ALSO made \$\{launchExtras\.length\} other new window/.test(code), 'the one-window item reports the extra windows the app made at launch'); }

// ── 9. the settle verdict: a correct tool is not failed for being slower ──
{ const V = ['fixed', 'adaptive, verify off', 'adaptive, verify on'], A = ['type a', 'key BackSpace'];
  const mk = (f, off, on, outsOn = ['stable', 'cap', 'quiet'], outsOff = ['stable']) => ({ fixed: Object.fromEntries(A.map(a => [a, { ms: f, outs: ['fixed', 'fixed', 'fixed'] }])), 'adaptive, verify off': Object.fromEntries(A.map(a => [a, { ms: off, outs: outsOff }])), 'adaptive, verify on': Object.fromEntries(A.map(a => [a, { ms: on, outs: outsOn }])) });
  let r = lib.settleVerdict(mk(1500, 1700, 2100), V, A);   // the field numbers: adaptive slower, caps on the way
  ok(r.ok && !r.faster && /opt-in, not faster on macOS in field data/.test(r.note) && /macOS default stays fixed/.test(r.note) && /fixed 3000 ms, adaptive\/verify off 3400 ms, adaptive\/verify on 4200 ms/.test(r.note), `slower adaptive with caps PASSES and says so (${r.note.slice(0, 120)})`);
  r = lib.settleVerdict(mk(1500, 1200, 1100, ['stable', 'quiet', 'quiet']), V, A); ok(r.ok && r.faster && /stays fixed/.test(r.note), 'a faster adaptive also passes, and the default still stays fixed');
  r = lib.settleVerdict(mk(1500, 1700, 2100, ['stable+recapture', 'stable', 'stable']), V, A); ok(r.ok && r.missed === 2 && /verify-on re-captures \(missed settles\): 2 of 6 \(informational, not a failure: a caret in the hashed region can cause false positives\)/.test(r.note), 'rc7: a verify-on run that caught missed settles PASSES, with the count and the caret note (informational)');
  r = lib.settleVerdict(mk(1500, 1700, 2100, ['stable', 'bogus', 'stable']), V, A); ok(!r.ok && /unknown settle outcome/.test(r.problems[0]), 'an unknown outcome word FAILS (correctness)');
  const src = fs.readFileSync(new URL('./field-mac.mjs', import.meta.url), 'utf8'); ok(!/adaptive ended on the cap \$\{caps/.test(src) && !/keep the macOS default \(fixed\)/.test(src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')), 'field-mac.mjs: the old "FAIL when adaptive is slower or hits the cap" rules are gone'); }

// ── 10. the pixel-diff diagnostic: where does an unchanged region change by itself? ──
{ const bmp = (w, h, paint) => { const stride = Math.floor((32 * w + 31) / 32) * 4, b = Buffer.alloc(54 + stride * h); b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(32, 28);
    for (const [x, y] of paint) { const row = h - 1 - y; b.writeUInt32LE(0xffffffff, 54 + row * stride + x * 4); } return b; };   // bottom-up rows, as screencapture writes them
  const same = lib.bmpDiffReport([bmp(8, 6, []), bmp(8, 6, []), bmp(8, 6, [])]);
  ok(same.parsed && same.distinct === 1 && same.box === null && /pixel-identical/.test(lib.describeBmpDiff(same, { w: 8, h: 6 })), 'identical captures: one distinct, no box');
  const caret = lib.bmpDiffReport([bmp(8, 6, []), bmp(8, 6, [[3, 2], [3, 3]]), bmp(8, 6, []), bmp(8, 6, [[3, 2], [3, 3]])]);
  ok(caret.distinct === 2 && caret.box.x1 === 3 && caret.box.x2 === 3 && caret.box.y1 === 2 && caret.box.y2 === 3 && caret.maxPixels === 2, `a 2-pixel blink in one spot: 2 distinct, box x 3, y 2-3 (${JSON.stringify(caret.box)})`);
  ok(/changed pixels lie in x 3-3, y 2-3 points of a 8x6 point region, 2 pixel\(s\) at most/.test(lib.describeBmpDiff(caret, { w: 8, h: 6 })) && /x 1-1, y 1-1 points/.test(lib.describeBmpDiff(lib.bmpDiffReport([bmp(16, 12, []), bmp(16, 12, [[2, 2]])]), { w: 8, h: 6 })), 'the description converts pixels to points (a 2x capture)');
  ok(lib.bmpDiffReport([Buffer.from('not a bmp'), Buffer.from('xx')]).parsed === false && lib.bmpDiffReport([bmp(4, 4, []), bmp(5, 4, [])]).parsed === false, 'files that are not BMPs, or differ in size, are reported as not analysable'); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);

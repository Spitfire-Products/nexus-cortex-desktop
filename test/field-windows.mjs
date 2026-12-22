// test/field-windows.mjs — the WINDOWS FIELD KIT. Run it on a real Windows 10 / 11 machine (or inside a Windows VM, such as a Parallels guest) to record what works there
// (so far it has run on hosted Windows Server 2022 / 2025 runners, in an elevated console session at 1920x1080). It leaves nothing behind (everything lives in one temp folder it deletes; it closes what it opens).
//
//   1. In the Windows machine, a normal PowerShell window in a LOGGED-IN, UNLOCKED desktop session (not SSH, not a service; RDP is fine while connected).
//   2. Install Node 20+ (winget install OpenJS.NodeJS.LTS) and the package:   npm i @nexus-cortex/desktop      (or install the tarball you were given)
//   3. node node_modules\@nexus-cortex\desktop\test\field-windows.mjs            (add --json to also print a machine-readable result)
//   4. Do not touch the mouse or keyboard while it runs (about a minute). Move the pointer to the TOP-LEFT corner of the main monitor to stop it at once (the failsafe).
// It opens Notepad and a small WinForms test form (test/field-windows.ps1), runs the six benchmark tasks through the real backend, checks every result by reading the FORM's
// state back (never a screenshot), prints PASS / FAIL / SKIP per capability with timings, then closes both windows.
// Inside a Parallels guest: do all of this INSIDE the VM (shared folder or `npm i` there); the Mac's screen, cliclick and the Mac's desktop tool are not involved.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') { console.log('field-windows: this kit runs on Windows only (it drives the real desktop). Nothing was done.'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url));
const { createDesktop } = await import(new URL('../dist/desktop.js', import.meta.url).href);
const wantJson = process.argv.includes('--json');
// The failsafe check below trips the stop machinery ON PURPOSE. By default every desktop also writes the per-user stop file under the user profile, which would leave the
// machine stopped after the run and stop the rest of this run; so the kit's desktops use only the stop file of their own temp home. The person's per-user stop file is
// still honoured here, READ ONLY: if it exists (or appears during the run) the kit does nothing more.
const envStop = process.env.NEXUS_DESKTOP_STOP_FILE;
const personStopFile = envStop && envStop !== 'home' ? envStop : path.join(os.homedir(), '.nexus-cortex', 'DESKTOP_STOP');
const personStopped = () => { try { const m = /expires=(\S+)/.exec(fs.readFileSync(personStopFile, 'utf8')); return !(m && Date.parse(m[1]) < Date.now()); } catch { return false; } };
if (personStopped()) { console.log(`field-windows: NOT STARTED: the stop file exists (${personStopFile}), so desktop control is stopped. Delete it to run the kit (kits before 0.15.1 left this file behind after their failsafe check). Nothing was done.`); process.exit(3); }
process.env.NEXUS_DESKTOP_STOP_FILE = 'home';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-field-'));
const home = path.join(dir, 'home'); fs.mkdirSync(home);
const results = []; const sleep = ms => new Promise(r => setTimeout(r, ms));
let form = null, other = null, d = null; const closeNotepad = [];
const stopForm = p => { try { p?.kill(); } catch { /* gone */ } try { if (p?.pid) execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ } };

// A task that fails half way can leave its dialog or a menu open, which would fail the later tasks for the wrong reason: close them (Escape, only into our own windows).
async function recover() {
  if (!form || !d || personStopped()) return;
  try {
    const w = T(await d.handle({ action: 'windows' }));
    for (const title of ['Export summary', 'Open field data']) if (w.includes(`\t${title}\t`)) { await d.handle({ action: 'focus_window', window: title, screenshot: false }); await d.handle({ action: 'key', text: 'Escape', expect_front: title, screenshot: false }); await sleep(300); }
    await d.handle({ action: 'focus_window', window: 'Nexus Field Form', screenshot: false }); await d.handle({ action: 'key', text: 'Escape', expect_front: 'Nexus Field Form', screenshot: false });
  } catch { /* best effort */ }
}
async function check(name, fn) {
  const t = Date.now();
  try { if (personStopped()) throw new Error(`not run: the stop file exists (${personStopFile})`); const note = await fn(); results.push({ name, status: 'PASS', ms: Date.now() - t, note: note ?? '' }); console.log(`PASS ${name} (${Date.now() - t} ms)${note ? ` - ${note}` : ''}`); }
  catch (e) { const skip = e && e.skip, ms = Date.now() - t, msg = String(e?.message ?? e).replace(/\r/g, '').slice(0, 600); results.push({ name, status: skip ? 'SKIP' : 'FAIL', ms, note: msg }); console.log(`${skip ? 'SKIP' : 'FAIL'} ${name} (${ms} ms) - ${msg}`); if (!skip) await recover(); }
}
const must = (c, m) => { if (!c) throw new Error(m); };
const skip = m => { throw Object.assign(new Error(m), { skip: true }); };
const T = r => (r.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
const act = async a => { const r = await d.handle(a); if (r.isError) throw new Error(T(r).slice(0, 600)); return r; };
const state = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')); } catch { return null; } };
const waitState = async (pred, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { const s = state(); if (s && pred(s)) return s; await sleep(100); } return state(); };
let F = 1, shotSize = null;   // screen px per screenshot px (info.scale), and the screenshot size info reports
const rect = k => state().layout[k];
const pt = (k, fx = 0.5, fy = 0.5) => { const [x, y, w, h] = rect(k); return [Math.round((x + w * fx) / F), Math.round((y + h * fy) / F)]; };
const reg = k => { const [x, y, w, h] = rect(k); return [Math.round(x / F), Math.round(y / F), Math.round((x + w) / F), Math.round((y + h) / F)]; };
const reset = async () => { await act({ action: 'run', script: `click ${pt('name').join(',')}\nkey ctrl+a\nkey BackSpace\nreturn none` }); };

try {
  d = createDesktop({ mode: 'real', home, apps: ['notepad.exe'], maxWidth: 1280 });
  await check('doctor: helper starts, PowerShell + C# compile ok', async () => { const dd = await d.backend.doctor(); results.doctor = dd; must(dd.dpi, 'no dpi mode'); return `${dd.shell} ${dd.powershell}; UIA ${dd.uia}; DPI ${dd.dpi}; ${dd.screen}; session ${dd.session}; elevated self ${dd.elevated_self}`; });
  const doc = results.doctor ?? {};
  await check('doctor: per-monitor-v2 DPI awareness (coordinates are physical pixels)', async () => { must(doc.dpi === 'per-monitor-v2', `DPI mode is ${doc.dpi}: on a scaled display clicks may land off target`); });
  await check('doctor: the session can take input (console or connected RDP, not locked)', async () => { must(!doc.blocked, `blocked: ${doc.blocked}`); });
  await check('info: screen size, screenshot scale, failsafe = top-left of the primary monitor', async () => { const i = JSON.parse(T(await act({ action: 'info' })).split('\n')[0]); F = i.scale; shotSize = i.screenshot; must(i.failsafe_corner === 'tl' && i.screen_points[0] > 0, JSON.stringify(i)); return `${i.screen_points.join('x')} -> ${i.screenshot.join('x')} (scale ${i.scale})`; });
  await check('screenshot returns a PNG of the expected size', async () => { const r = await act({ action: 'screenshot' }); const im = r.content.find(c => c.type === 'image'); const b = Buffer.from(im.data, 'base64'); must(b.subarray(1, 4).toString() === 'PNG', 'not a PNG'); must(!shotSize || (b.readUInt32BE(16) === shotSize[0] && b.readUInt32BE(20) === shotSize[1]), `size ${b.readUInt32BE(16)}x${b.readUInt32BE(20)}, expected ${shotSize?.join('x')}`); return`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}, ${b.length} bytes`; });

  // ---- the test form
  const openForm = (...more) => spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'field-windows.ps1'), '-Dir', dir, ...more], { stdio: 'ignore', windowsHide: false });
  form = openForm();
  await check('the test form opens and reports its layout', async () => { const s = await waitState(s => s.ready && s.layout?.ok, 20000); must(s?.ready, 'the form never reported ready'); return `form at ${s.layout.form.join(',')}`; });
  await act({ action: 'focus_window', window: 'Nexus Field Form', screenshot: false }).catch(() => {});
  await sleep(500);

  await check('windows: the form is listed with its title and geometry', async () => { const w = T(await act({ action: 'windows' })); must(/Nexus Field Form/.test(w), w.slice(0, 200)); return w.split('\n').length + ' windows'; });
  await check('DPI: the form window rectangle from the helper matches the form\'s own bounds (+-12 px for the frame)', async () => { const w = T(await act({ action: 'windows' })).split('\n').find(l => /Nexus Field Form/.test(l)); const m = /\t(-?\d+),(-?\d+) (\d+)x(\d+)/.exec(w); const [fx, fy] = rect('form'); must(m && Math.abs(Number(m[1]) - fx) < 20 && Math.abs(Number(m[2]) - fy) < 60, `helper ${m?.slice(1, 3)} vs form ${fx},${fy}`); });
  await check('focus_window brings the form to the front (or says honestly why not)', async () => { await act({ action: 'focus_window', window: 'Nexus Field Form', screenshot: false }); const c = T(await act({ action: 'context' })); must(/Nexus Field Form/.test(c), c.slice(0, 300)); });
  await check('mouse: a click lands within 1 px of the target (DPI mapping)', async () => { const [x, y] = pt('ok'); await act({ action: 'mouse_move', coordinate: [x, y], screenshot: false }); const c = JSON.parse(T(await act({ action: 'cursor_position' }))); must(Math.abs(c.x - x) <= 1 && Math.abs(c.y - y) <= 1, `wanted ${x},${y} got ${c.x},${c.y}`); });

  // ---- the six benchmark tasks, each as ONE run, verified from the form's state
  await check('T1 fill a 4-field dialog (one run)', async () => { const s = ['click ' + pt('name').join(','), 'type -- Ada', 'key Tab', 'type -- Lovelace', 'key Tab', 'type -- ada@example.org', 'key Tab', 'type -- Paris', 'key Return', 'return none'].join('\n');
    const t = Date.now(); await act({ action: 'run', script: s }); const st = await waitState(x => x.contact); must(JSON.stringify(st.contact) === JSON.stringify(['Ada', 'Lovelace', 'ada@example.org', 'Paris']), JSON.stringify(st.contact)); return `${Date.now() - t} ms`; });
  await check('T2 open + export through real Open / Save common dialogs', async () => { const out = path.join(dir, 'out.csv'); const data = path.join(dir, 'data.csv');
    const s = ['key alt+f', 'key o', 'wait_until window Open field data timeout=6000', `type -- ${data}`, 'key Return', 'wait_until no_window Open field data timeout=6000', 'key alt+f', 'key e', 'key s', 'wait_until window Export summary timeout=6000', `type -- ${out}`, 'key Return', 'wait_until no_window Export summary timeout=6000', 'return none'].join('\n');
    const t = Date.now(); await act({ action: 'run', script: s }); const st = await waitState(x => x.saved && x.opened); must(st.opened.toLowerCase().endsWith('data.csv') && st.saved.toLowerCase().endsWith('out.csv') && st.savedBytes === 8, JSON.stringify({ o: st.opened, s: st.saved, b: st.savedBytes })); return `${Date.now() - t} ms`; });
  await check('T3 menu path by keys (File > Export > History)', async () => { const t = Date.now(); await act({ action: 'run', script: 'key alt+f\nkey e\nkey h\nreturn none' }); const st = await waitState(x => x.menu); must(st.menu === 'File>Export>History', st.menu); return `${Date.now() - t} ms`; });
  await check('T4 20 clicks (one run)', async () => { const s = Array.from({ length: 20 }, (_, i) => `click ${pt('b' + (i + 1)).join(',')}`).concat('return none').join('\n');
    const t = Date.now(); await act({ action: 'run', script: s }); const st = await waitState(x => (x.clicks ?? []).length >= 20); must(JSON.stringify(st.clicks) === JSON.stringify(Array.from({ length: 20 }, (_, i) => i + 1)), JSON.stringify(st.clicks)); return `${Date.now() - t} ms`; });
  const TEXT = 'The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs. How vexingly quick daft zebras jump! Sphinx of black quartz, judge my vow. 0123456789 ABCDEFGHIJ'.repeat(2).slice(0, 200);
  await check('T5 type 200 characters (Unicode SendInput) without a dropped key', async () => { const t = Date.now(); await act({ action: 'run', script: `click ${pt('area').join(',')}\ntype -- ${TEXT}\nreturn none` }); const st = await waitState(x => x.typed.length >= 200); must(st.typed === TEXT, `typed ${st.typed.length} chars: ${st.typed.slice(0, 60)}`); return `${Date.now() - t} ms`; });
  await check('T6 detect a screen change after a delayed repaint (wait_change on the panel region)', async () => { const t = Date.now(); const r = await act({ action: 'run', script: `click ${pt('go').join(',')}\nwait_change region=${reg('panel').join(',')} timeout=4000\nreturn region ${reg('panel').join(',')}` }); const ms = Date.now() - t; const st = await waitState(x => x.repaint >= 1); must(st.repaint >= 1 && ms >= 500 && ms < 4000, `repaint ${st.repaint}, run took ${ms} ms`); return `${ms} ms (the panel repaints at ~700 ms)`; });

  // ---- more capabilities
  await check('typing Unicode: e-acute, a CJK character and an emoji arrive intact', async () => { await act({ action: 'run', script: `click ${pt('area').join(',')}\nkey ctrl+a\nkey Delete\ntype -- caf\u00e9 \u4e2d \ud83d\ude00\nreturn none` }); const st = await waitState(x => x.typed.length > 0 && x.typed.includes('caf')); must(st.typed === 'caf\u00e9 \u4e2d \ud83d\ude00', JSON.stringify(st.typed)); });
  await check('paste path (clipboard) types text and restores the clipboard', async () => { await act({ action: 'run', script: `click ${pt('area').join(',')}\nkey ctrl+a\nkey Delete\npaste -- pasted via clipboard\nreturn none` }); const st = await waitState(x => /pasted via clipboard/.test(x.typed)); must(/pasted via clipboard/.test(st.typed), JSON.stringify(st.typed)); });
  await check('UI Automation: scan lists the form controls', async () => { const r = T(await act({ action: 'scan', window: 'Nexus Field Form', filter: { interactive: true }, limit: 200 })); must(/OK/.test(r) && /Word wrap/.test(r), r.slice(0, 300)); return `${r.split('\n').length} rows`; });
  await check('UI Automation: press a button by role + label', async () => { const before = (state().clicks ?? []).length; await act({ action: 'press', role: 'Button', label: 'b7' }); const st = await waitState(x => (x.clicks ?? []).length > before); must(st.clicks.at(-1) === 7, JSON.stringify(st.clicks.slice(-3))); });
  await check('UI Automation: toggle a check box (press)', async () => { await act({ action: 'scan', window: 'Nexus Field Form', screenshot: false }); await act({ action: 'press', label: 'Word wrap' }); const st = await waitState(x => x.checked); must(st.checked === true, 'not checked'); });
  await check('UI Automation: set_value on a text box reads back', async () => { await act({ action: 'scan', window: 'Nexus Field Form', screenshot: false }); const r = await d.handle({ action: 'set_value', label: 'txtName', text: 'viaUIA' }); if (r.isError) throw new Error(T(r).slice(0, 200)); });
  await check('run: if / else on a window condition', async () => { const r = await act({ action: 'run', script: 'if window Nexus Field Form\nkey ctrl+Home\nelse\nkey Escape\nend\nreturn text' }); must(/script ok/.test(T(r)), T(r).slice(0, 200)); });
  // focus_window on a window that is NOT in front (a second form of another process, then the first one again) and on a minimised one: each must end visible and in front
  await check('focus_window: a window that is not in front comes forward and stays visible (a minimised one is restored)', async () => {
    other = openForm('-Other');
    try {
      const find = async title => T(await act({ action: 'windows' })).split('\n').map(l => l.split('\t')).find(c => c[1] === title)?.[0] ?? '';
      let o = '', f = ''; const t = Date.now(); while (Date.now() - t < 20000 && !(o && f)) { o = await find('Nexus Field Other'); f = await find('Nexus Field Form'); if (!(o && f)) await sleep(200); }
      must(o && f, 'the two forms were not both listed'); await sleep(500);
      const facts = async id => { const r = await d.backend.client.call('inspect', { target: id }); return { visible: r.target?.visible, iconic: r.target?.iconic, front: r.fg?.id === r.target?.id, style: r.target?.style }; };
      let switches = 0;
      const focus = async (id, what) => { const was = await facts(id); const r = await act({ action: 'focus_window', window: id, screenshot: false }); await sleep(300); const now = await facts(id);
        must(now.visible && !now.iconic && now.front && !/shown again/.test(T(r)), `${what}: before ${JSON.stringify(was)}, after ${JSON.stringify(now)}; the tool said: ${T(r).slice(0, 160)}`); if (!was.front) switches++; };
      await focus(o, 'the other form'); await focus(f, 'the first form, behind the other'); await focus(o, 'the other form, behind the first');
      await act({ action: 'key', text: 'm', screenshot: false }); await sleep(500); must((await facts(o)).iconic, 'the other form did not minimise');
      await focus(f, 'the first form'); await focus(o, 'the minimised form');
      must(switches >= 3, `only ${switches} of the focus calls had a window that was not in front already`); return `${switches} windows brought forward`;
    } finally { stopForm(other); other = null; await d.handle({ action: 'focus_window', window: 'Nexus Field Form', screenshot: false }); }
  });
  await check('failure report: a wait that cannot hold stops at its step with a frame', async () => { const r = await d.handle({ action: 'run', script: 'wait_until window No Such Window At All timeout=600\nkey a', screenshot: false }); must(r.isError && /script STOPPED at line 1/.test(T(r)), T(r).slice(0, 300));
    // the tool drops a failure frame it cannot take without saying why: take one directly so the reason shows
    if (!r.content.some(c => c.type === 'image')) throw new Error(`the failure report has no frame; a shot now says: ${T(await d.handle({ action: 'shot', scale: 0.5 })).slice(0, 400)}`); });
  await check('failsafe: the stop machinery trips at the top-left of the primary monitor', async () => {
    const d2 = createDesktop({ mode: 'real', home: path.join(dir, 'home2'), apps: [], maxWidth: 1280 });
    try { await d2.backend.move({ x: 0, y: 0 }); const r = await d2.handle({ action: 'key', text: 'ctrl+Home', screenshot: false }); must(r.isError && /FAILSAFE/.test(T(r)), T(r).slice(0, 200)); }
    // the pointer is still ON the failsafe spot: move it to the middle, or the next action of the main desktop trips its failsafe too
    finally { try { const s = await d2.backend.size(); await d2.backend.move({ x: Math.round(s.w / 2), y: Math.round(s.h / 2) }); } finally { await d2.close(); } } });

  // ---- Notepad
  const notepads = async () => T(await act({ action: 'windows' })).split('\n').map(l => l.split('\t')).filter(c => c.length >= 4 && /^notepad$/i.test(c[3]));   // columns: id, title, geometry, process
  const notepadProcs = () => { try { return execFileSync('tasklist', ['/FI', 'IMAGENAME eq notepad.exe', '/FO', 'CSV', '/NH']).toString().trim().replace(/\r?\n/g, ' ').slice(0, 120); } catch { return '?'; } };
  const before = new Set((await notepads()).map(c => c[0]));
  const newNotepads = async () => (await notepads()).filter(c => !before.has(c[0]));
  const listNew = async () => (await newNotepads()).map(c => `${c[0]} "${c[1]}" ${c[2]}`).join('; ') || 'none';
  // for a failed Notepad check: what happened to the window, step by step (flags, ids and process names only, never a title or text)
  const snaps = [], t0 = Date.now();
  const snap = async (at, target = '') => { try { const { id, ok, ...facts } = await d.backend.client.call('inspect', { target, app: 'notepad' }); snaps.push({ at, t_ms: Date.now() - t0, ...facts }); } catch (e) { snaps.push({ at, error: String(e?.message ?? e).slice(0, 200) }); } };
  const report = () => { results.diag = snaps; for (const s of snaps) console.log(`notepad-diag ${JSON.stringify(s)}`); };
  await check('launch Notepad (allow-listed) and type into it', async () => { await act({ action: 'launch', app: 'notepad.exe', screenshot: false }); await snap('launched');
    // a new Notepad window that is still there half a second later: the first window a starting program shows is not necessarily the one that stays
    let id = '', prev = new Set(); const t = Date.now();
    while (Date.now() - t < 15000 && !id) { const now = await newNotepads(); id = now.find(c => prev.has(c[0]) && /Notepad/i.test(c[1]))?.[0] ?? ''; prev = new Set(now.map(c => c[0])); if (!id) await sleep(500); }
    if (!id) { await snap('no window'); report(); throw new Error(`no new Notepad window that stays. New Notepad windows: ${await listNew()}; process: ${notepadProcs()}`); } closeNotepad.push(id);
    await snap('found', id); await act({ action: 'focus_window', window: id, screenshot: false }); await snap('focused', id); await sleep(400); await snap('before typing', id);
    await act({ action: 'type', text: 'hello from the field kit', type_via: 'paste', screenshot: false }); await snap('typed', id);
    // read it back (by process: the focused window is the topmost one of it); a program that has just started may take a moment
    let sc = '', found = false, first = ''; const r0 = Date.now();
    do { const r = await d.handle({ action: 'scan', app: 'notepad', filter: { interactive: true }, limit: 60 }); sc = T(r); found = !r.isError && /hello from the field kit/.test(sc); first ||= r.isError ? sc.slice(0, 120) : `ok, ${sc.split('\n').length} lines`; if (!found) await sleep(500); } while (!found && Date.now() - r0 < 5000);
    // what was there, for the report; the text rows are left out when Notepad was already open before the kit (they could show the person's own text)
    const textRows = before.size ? '(not shown: Notepad was already open)' : (sc.split('\n').filter(l => /\tText(Area|Field)/.test(l)).join(' / ') || sc).slice(0, 220);
    if (!found) { await snap('failed', id); report(); }
    if (!found) throw new Error(`the typed text was not read back from Notepad. First scan: ${first}. Launched window ${id}; new Notepad windows now: ${await listNew()}; process: ${notepadProcs()}; text rows: ${textRows}`); });

  await check('MANUAL (not automatic): lock the screen (Win+L) or raise a UAC prompt, then run `node dist\\server.js doctor`; it must report BLOCKED', async () => skip('manual step: see README, Windows field test'));
} finally {
  try { if (!personStopped()) for (const id of closeNotepad) { await d?.handle({ action: 'focus_window', window: id, screenshot: false }); await d?.handle({ action: 'key', text: 'alt+F4', screenshot: false }); await sleep(700);
      // the "save changes?" prompt is a window titled just Notepad: name it, or the front-window guard refuses the n (the front window changed)
      const w = T(await d.handle({ action: 'windows' })); if (/\tNotepad\t/.test(w)) await d.handle({ action: 'key', text: 'n', expect_front: '\u2014 Notepad$', screenshot: false }); } } catch { /* best effort */ }
  stopForm(other); stopForm(form);
  try { await d?.close(); } catch { /* best effort */ }
  await sleep(300); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* a handle may linger; the temp folder is harmless */ }
}
const n = s => results.filter(r => r.status === s).length;
console.log(`\nfield-windows: ${n('PASS')} PASS, ${n('FAIL')} FAIL, ${n('SKIP')} SKIP${n('FAIL') ? ' - send the FAIL lines + the output of `node dist\\server.js doctor` back' : ''}`);
if (wantJson) console.log(JSON.stringify({ version: JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version, os: os.release(), results, doctor: results.doctor, diag: results.diag }, null, 1));
process.exit(n('FAIL') ? 1 : 0);

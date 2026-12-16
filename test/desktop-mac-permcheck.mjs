// desktop-mac-permcheck.mjs — run ON A MAC to verify the 0.13 permission work against the real macOS APIs (they cannot be tested on Linux).
// Usage: node desktop-mac-permcheck.mjs [path-to-installed-package-dist]      (default: global npm root/@nexus-cortex/desktop/dist)
// Run it from the terminal app that will host the agent, with Accessibility + Screen Recording + Automation (System Events) already granted
// (`nexus-desktop setup-permissions`). It raises NO macOS dialog (it only uses the silent checks) and touches only a new TextEdit document.
// Prints one JSON report on stdout and one PASS / FAIL line per step on stderr. Expected on a fully set-up Mac: every step PASS.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// NOT screen-free: it opens TextEdit, types into a new document, uses the clipboard (the previous clipboard text is lost) and saves screenshots.
// Run it only when nobody is using the Mac.
const here = path.dirname(new URL(import.meta.url).pathname);
const beside = path.join(here, 'node_modules', '@nexus-cortex', 'desktop', 'dist');   // a scratch install next to this file wins over the global one
const dist = process.argv[2] ?? (fs.existsSync(path.join(beside, 'permissions.js')) ? beside : path.join(execSync('npm root -g').toString().trim(), '@nexus-cortex', 'desktop', 'dist'));
const { createDesktop, macBackend } = await import(path.join(dist, 'desktop.js'));
const perms = await import(path.join(dist, 'permissions.js'));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-permcheck-'));
const report = { version: JSON.parse(fs.readFileSync(path.join(dist, '..', 'package.json'), 'utf8')).version, host: perms.detectHostApp(), steps: [] };
async function step(name, fn) {
  const t0 = Date.now(); let ok = false, note = '';
  try { [ok, note] = await fn(); } catch (e) { note = String(e?.message ?? e).slice(0, 240); }
  report.steps.push({ name, ok, ms: Date.now() - t0, note }); console.error(`${ok ? 'PASS' : 'FAIL'} ${name} — ${note.slice(0, 140)}`);
}
const text = (r) => (r.content ?? []).map((c) => c.text ?? '').join('\n');

// 1. the silent probe: no dialog, a state for every permission, Automation answered through AEDeterminePermissionToAutomateTarget
let probe = null;
await step('silent probe: Accessibility / Screen Recording / Automation(System Events, Finder)', async () => {
  probe = await perms.macProbe()(['System Events', 'Finder']);
  return [!probe.error && probe.accessibility !== 'unknown' && probe.screen_recording !== 'unknown' && probe.automation['System Events'] !== 'unknown',
    `AX ${probe.accessibility}, SR ${probe.screen_recording}, SystemEvents ${probe.automation['System Events']}, Finder ${probe.automation.Finder}${probe.error ? `, error ${probe.error}` : ''}${probe.detail ? ` (${JSON.stringify(probe.detail)})` : ''}`];
});
await step('probe is silent: a second call, still no dialog, same answer', async () => { const p2 = await perms.macProbe()(['System Events']); return [p2.accessibility === probe?.accessibility && p2.automation['System Events'] === probe?.automation['System Events'], 'stable']; });
await step('dialog watchdog sees nothing now', async () => { const rows = await perms.macDialogCheck()(); return [rows.length === 0, `${rows.length} dialog(s)`]; });

// 2. unattended desktop on the real backend: AX-first paths must work with NO Apple Event to any app but System Events
const d = createDesktop({ mode: 'real', home, apps: ['TextEdit'], unattended: true });
await step('info: unattended + policy on + host app', async () => { const i = JSON.parse((await d.handle({ action: 'info' })).content[0].text); return [i.unattended === true && i.permission_policy === 'on' && !!i.host_app, `host ${i.host_app}, perms ${JSON.stringify(i.permissions)}`]; });
await step('frontApp via NSWorkspace (no Apple Event)', async () => { const n = await d.backend.frontApp(); return [typeof n === 'string' && n.length > 0, `front app name has ${n.length} chars`]; });
await step('size without asking Finder', async () => { const s = await d.backend.size(); return [s.w > 300 && s.h > 300, `${s.w}x${s.h} points`]; });
await step('launch TextEdit and verify it is in front', async () => { const r = await d.handle({ action: 'launch', app: 'TextEdit', settle_ms: 2000, screenshot: false }); return [!r.isError, text(r).slice(0, 120)]; });
await step('key cmd+n (new document)', async () => { const r = await d.handle({ action: 'key', text: 'cmd+n', screenshot: false, settle_ms: 1200 }); return [!r.isError, text(r).slice(0, 100)]; });
await step('key cmd+n again (second document: two windows in one app)', async () => { const r = await d.handle({ action: 'key', text: 'cmd+n', screenshot: false, settle_ms: 1200 }); return [!r.isError, text(r).slice(0, 100)]; });
await step('focus_window {app, title}: raise the OTHER TextEdit window by its title (field #89)', async () => {
  const w = (await d.handle({ action: 'windows' })).content[0].text.split('\n').filter((l) => /^TextEdit\t/.test(l)).map((l) => l.split('\t')[1]);
  if (w.length < 2) return [false, `needs two TextEdit windows, saw ${w.length}`];
  const a = await d.handle({ action: 'focus_window', app: 'TextEdit', title: w[0], screenshot: false }); const b = await d.handle({ action: 'focus_window', app: 'TextEdit', title: w[1], screenshot: false });
  return [!a.isError && !b.isError && /matches the title/.test(text(a)) && /matches the title/.test(text(b)), `${text(a).slice(0, 80)} | ${text(b).slice(0, 80)}`];
});
await step('menu File > New by name through AX (no System Events)', async () => { const r = await d.handle({ action: 'menu', path: 'File > New', app: 'TextEdit', screenshot: false, settle_ms: 800 }); return [!r.isError && /clicked File > New/.test(text(r)), text(r).slice(0, 100)]; });
await step('type + press_enter: text, then Return as its own key event (field #90)', async () => {
  const r = await d.handle({ action: 'type', text: 'line one', press_enter: true, screenshot: false, settle_ms: 600 }); await d.handle({ action: 'type', text: 'line two', screenshot: false });
  await d.handle({ action: 'key', text: 'cmd+a cmd+c', screenshot: false }); let clip = ''; try { clip = execSync('pbpaste').toString(); } catch { /* none */ }
  return [!r.isError && /Return sent as its own key event/.test(text(r)) && /line one\r?\nline two/.test(clip), `result says Return sent: ${/Return sent/.test(text(r))}; document has the two lines: ${/line one\r?\nline two/.test(clip)} (clipboard content not shown)`];
});
await step('screenshot save (row 98): writes a PNG under <home>/screenshots', async () => { const r = await d.handle({ action: 'screenshot', save: 'permcheck.png', return_image: false }); const f = path.join(home, 'screenshots', 'permcheck.png');
  return [!r.isError && fs.existsSync(f) && fs.readFileSync(f).subarray(1, 4).toString() === 'PNG', text(r).replace(home, '<home>').slice(0, 120)]; });
await step('screenshot settle: says whether it waited', async () => { const r = await d.handle({ action: 'screenshot', settle_until_change: true, settle_ms: 800, return_image: false, save: 'permcheck2.png' }); return [/settled: (stable|timeout)/.test(text(r)), text(r).slice(0, 140)]; });
await step('unattended osa to an app with no Automation record is refused, nothing raised (use an app you have NOT allowed, e.g. Notes)', async () => {
  const st = (await perms.macProbe()(['Notes'])).automation.Notes; const r = await d.handle({ action: 'osa', source: 'tell application "Notes" to get name' });
  if (st === 'granted') return [true, 'Notes is already allowed on this Mac: skipped (nothing to refuse)'];
  return [r.isError && /needs Automation permission for Notes/.test(text(r)), `Notes state ${st}; ${text(r).slice(0, 140)}`];
});

report.passed = report.steps.filter((s) => s.ok).length; report.total = report.steps.length;
console.log(JSON.stringify(report, null, 1));
console.error(`\n${report.passed}/${report.total} passed. Close the TextEdit documents without saving.`);
process.exit(report.passed === report.total ? 0 : 1);

// test/permissions.mjs — 0.13: the macOS permission model, the unattended refusal, the dialog watchdog, the guided setup, and the three field
// defects (#89 focus_window title, #90 type + Return, row 98 screenshot save). Everything here runs on Linux with injected probes / backends:
// the macOS calls themselves are NOT exercised (README: "needs a Mac check").  Run: node test/permissions.mjs   (after npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BACKEND_CALL_REQS, ACTION_NEEDS, requirementsForAction, requirementsForScript, automationTargetsFromSource, canonicalAppName, detectHostApp, isUnattended, mapAutomationStatus, parseProbeOutput,
  createPermissionPolicy, PermissionRefused, parseDialogRows, describeDialogs, dialogMessage, SYSTEM_DIALOG_PROCS, resolveSavePath, saveDirs, formatStatus, collectStatus, refusalMessage,
  PROBE_JXA, TRIGGER_AX_JXA, TRIGGER_SR_JXA, DIALOGS_JXA, readRecord, writeRecord, simulatedDialogRows, permKey, AX, SR, autoReq, WINDOWS_NOT_PERMITTED, windowsRefusalText, SETUP_COMMAND,
} from '../dist/permissions.js';
import { runGuardsCli } from '../dist/guards-cli.js';
import { runDoctor, runSetupPermissions, runPermissionsCli, appsNamedInHome, SETUP_CONFIRM_PHRASE } from '../dist/index.js';
import { parseLine } from '../dist/desktop-script.js';
import { createDesktop, macBackend, normalizeArgs, DESKTOP_PARAMS, registerDesktopTool } from '../dist/desktop.js';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const SE = 'System Events';

// ── the model ──
{ const names = Object.keys(macBackend([], false)).filter((k) => k !== 'name');
  const missing = names.filter((k) => !(k in BACKEND_CALL_REQS));
  ok(missing.length === 0, `every macOS backend method has an entry in the permission model (${names.length} methods${missing.length ? '; missing: ' + missing.join(',') : ''})`);
  ok(JSON.stringify(BACKEND_CALL_REQS.type([])) === JSON.stringify([AX, autoReq(SE)]) && BACKEND_CALL_REQS.capture([]).length === 1 && BACKEND_CALL_REQS.capture([])[0].kind === 'screen_recording', 'type needs Accessibility + Automation(System Events); capture needs Screen Recording');
  ok(BACKEND_CALL_REQS.focus([]).length === 1 && BACKEND_CALL_REQS.focus([])[0].kind === 'accessibility' && BACKEND_CALL_REQS.frontApp([]).length === 0 && BACKEND_CALL_REQS.size([]).length === 0 && BACKEND_CALL_REQS.activateApp([]).length === 0,
     'AX-first calls (focus, menuInvoke, frontApp, activateApp, size) need no Automation'); }
{ const k = (r) => r.map(permKey).sort().join(',');
  ok(k(requirementsForAction('screenshot')) === 'screen_recording', 'action screenshot -> Screen Recording');
  ok(k(requirementsForAction('left_click')) === 'accessibility,screen_recording' && requirementsForAction('left_click').find((r) => r.kind === 'screen_recording').soft === true, 'action click -> Accessibility + (soft) Screen Recording for the after-screenshot');
  ok(k(requirementsForAction('left_click', { screenshot: false })) === 'accessibility', 'screenshot:false drops the soft Screen Recording');
  ok(k(requirementsForAction('type', { screenshot: false })) === `accessibility,automation:${SE}`, 'action type -> Accessibility + Automation(System Events)');
  ok(k(requirementsForAction('menu', { path: 'File > Save', screenshot: false })) === 'accessibility' && /automation:System Events/.test(k(requirementsForAction('menu', { list: true }))), 'menu by name = Accessibility only; menu list adds System Events');
  ok(requirementsForAction('info').length === 0 && requirementsForAction('stats').length === 0 && requirementsForAction('macro').length === 0, 'info / stats / macro need nothing');
  ok(k(requirementsForAction('osa', { source: 'tell application "iTerm" to select window 1' , screenshot: false })).includes('automation:iTerm2'), 'osa: the target app in the source becomes an Automation requirement (iTerm -> iTerm2)');
  ok(JSON.stringify(automationTargetsFromSource('tell application "System Events" to keystroke "a"')) === JSON.stringify([SE]) && JSON.stringify(automationTargetsFromSource("Application('Finder').name()")) === JSON.stringify(['Finder']) && automationTargetsFromSource('display dialog "x"').length === 0, 'automationTargetsFromSource: AppleScript, JXA, and none');
  ok(canonicalAppName('iTerm.app') === 'iTerm2' && canonicalAppName('system events') === SE && canonicalAppName('Safari') === 'Safari', 'canonicalAppName');
  const rs = requirementsForScript([{ action: 'hotkey', args: {} }, { action: 'left_click', args: {} }, { action: 'menu', args: { path: ['File', 'Save'] } }]);
  ok(k(rs) === `accessibility,automation:${SE}`, 'requirementsForScript = union of its steps (no soft SR inside scripts)');
  ok(ACTION_NEEDS.every((r) => r.why && r.actions.length), 'every action row says why'); }

// ── host app + unattended ──
{ ok(detectHostApp({ __CFBundleIdentifier: 'com.googlecode.iterm2' }).name === 'iTerm2' && detectHostApp({ __CFBundleIdentifier: 'com.apple.Terminal' }).name === 'Terminal', 'host app from __CFBundleIdentifier (iTerm2, Terminal)');
  ok(detectHostApp({ TERM_PROGRAM: 'iTerm.app' }).bundle_id === 'com.googlecode.iterm2' && detectHostApp({ TERM_PROGRAM: 'Apple_Terminal' }).name === 'Terminal', 'host app from TERM_PROGRAM');
  ok(/tmux/.test(detectHostApp({ TERM_PROGRAM: 'tmux' }).name) && /SSH/.test(detectHostApp({ SSH_CONNECTION: '1 2 3 4' }).name) && /launchd/.test(detectHostApp({ XPC_SERVICE_NAME: 'com.example.job' }).name) && /unknown/.test(detectHostApp({}).name), 'tmux / ssh / launchd / unknown hosts say so');
  ok(isUnattended({ NEXUS_DESKTOP_UNATTENDED: '1' }, { stdin: true, stdout: true }) === true, 'lever =1 forces unattended even on a terminal');
  ok(isUnattended({ NEXUS_DESKTOP_UNATTENDED: '0' }, {}) === false, 'lever =0 forces interactive');
  ok(isUnattended({}, { stdin: false, stdout: false, stderr: false }) === true && isUnattended({}, { stdin: false, stdout: true }) === false, 'no lever: unattended exactly when no terminal is attached'); }

// ── probe parsing ──
{ ok(mapAutomationStatus(0).state === 'granted' && mapAutomationStatus(-1743).state === 'denied' && mapAutomationStatus(-1744).state === 'not_asked' && mapAutomationStatus(-600).state === 'unknown' && mapAutomationStatus('bridge:x').state === 'unknown', 'AEDeterminePermissionToAutomateTarget statuses: 0 granted, -1743 denied, -1744 not asked, -600 / errors cannot tell');
  const p = parseProbeOutput('noise\n{"ax":1,"sr":0,"automation":{"System Events":0,"Finder":-1744,"iTerm2":-1743,"Safari":-600}}', [SE, 'Finder', 'iTerm2', 'Safari']);
  ok(p.accessibility === 'granted' && p.screen_recording === 'not_granted' && p.automation[SE] === 'granted' && p.automation.Finder === 'not_asked' && p.automation.iTerm2 === 'denied' && p.automation.Safari === 'unknown' && /not running/.test(p.detail.Safari), 'parseProbeOutput maps every state');
  const bad = parseProbeOutput('garbage', [SE]); ok(bad.accessibility === 'unknown' && bad.automation[SE] === 'unknown' && !!bad.error, 'unreadable probe output -> cannot tell, with an error'); }
// the macOS scripts must at least parse as JavaScript (osascript is not here)
for (const [n, src] of [['PROBE_JXA', PROBE_JXA], ['TRIGGER_AX_JXA', TRIGGER_AX_JXA], ['TRIGGER_SR_JXA', TRIGGER_SR_JXA], ['DIALOGS_JXA', DIALOGS_JXA]]) { let e = ''; try { new Function(src); } catch (x) { e = x.message; } ok(!e, `${n} parses as JavaScript${e ? ' — ' + e : ''}`); }
ok(/AEDeterminePermissionToAutomateTarget/.test(PROBE_JXA) && /, false\)/.test(PROBE_JXA) && /AXIsProcessTrusted\(\)/.test(PROBE_JXA) && /CGPreflightScreenCaptureAccess/.test(PROBE_JXA) && !/WithOptions|CGRequestScreenCaptureAccess/.test(PROBE_JXA), 'the silent probe calls the three preflight APIs with askUserIfNeeded=false and never a prompting variant');
{ const src = fs.readFileSync(new URL('../src/desktop.ts', import.meta.url), 'utf8');
  const blocks = [...src.matchAll(/^const (JXA_(?:AX_COMMON|FRONT|FOCUS|ACTIVATE|MENU_AX)) = `([\s\S]*?)`;\n/gm)];
  let e = '', got = {}; try { const code = blocks.map((m) => `const ${m[1]} = \`${m[2]}\`;`).join('\n') + '\nreturn { JXA_FRONT, JXA_FOCUS, JXA_ACTIVATE, JXA_MENU_AX };'; got = new Function(code)(); for (const v of Object.values(got)) new Function(v); } catch (x) { e = x.message; }
  ok(blocks.length === 5 && !e, `the AX-first JXA scripts (front app, focus, activate, menu) are well-formed JavaScript${e ? ' — ' + e : ''}`);
  ok(!/System Events|[^\w.]Application\(/.test(got.JXA_FOCUS + got.JXA_FRONT + got.JXA_ACTIVATE + got.JXA_MENU_AX), 'the AX-first scripts never talk to System Events or any Application() (no Apple Event, so no Automation dialog)');
  const dialogNames = /var NAMES = (\/.*?\/);/.exec(DIALOGS_JXA)[1]; ok(dialogNames === SYSTEM_DIALOG_PROCS.toString(), 'the dialog process list in the JXA equals SYSTEM_DIALOG_PROCS'); }

// ── the policy ──
const mkProbe = (st) => { const n = { calls: 0 }; const f = async (targets) => { n.calls++; return { accessibility: st.ax ?? 'granted', screen_recording: st.sr ?? 'granted', automation: Object.fromEntries(targets.map((t) => [t, st.auto?.[t] ?? 'not_asked'])), at: Date.now() }; }; f.n = n; return f; };
{ const home = tmp('perm-'); const host = { name: 'iTerm2', bundle_id: 'com.googlecode.iterm2', source: 'test' };
  const refused = []; const pr = createPermissionPolicy({ active: true, unattended: true, home, probe: mkProbe({ auto: { [SE]: 'not_asked' } }), host, onRefuse: (i) => refused.push(i) });
  let err = null; try { await pr.enforce([AX, autoReq(SE)], 'type'); } catch (e) { err = e; }
  ok(err instanceof PermissionRefused && /needs Automation permission for System Events/.test(err.message) && /setup-permissions/.test(err.message) && /once at the keyboard/.test(err.message) && /never shows the macOS dialog/.test(err.message) && /iTerm2/.test(err.message), `unattended + not asked -> refused with the fix (${err?.message.slice(0, 140)})`);
  ok(refused.length === 1 && refused[0].needs[0] === `automation:${SE}` && refused[0].states[`automation:${SE}`] === 'not_asked', 'the refusal reaches the audit hook with the missing permission and its state');
  const pOk = createPermissionPolicy({ active: true, unattended: true, home, probe: mkProbe({ auto: { [SE]: 'granted' } }), host });
  await pOk.enforce([AX, autoReq(SE)], 'type'); ok(true, 'all granted -> enforce passes');
  const pi = createPermissionPolicy({ active: true, unattended: false, home, probe: mkProbe({}), host }); await pi.enforce([autoReq(SE)], 'type'); ok(true, 'interactive mode never refuses (a person can answer the dialog)');
  const pOff = createPermissionPolicy({ active: false, unattended: true, home, host }); await pOff.enforce([AX, SR, autoReq(SE)], 'x'); ok(await pOff.known([AX]), 'inactive policy (Linux, Windows) never refuses');
  // cannot tell + record
  const unk = createPermissionPolicy({ active: true, unattended: true, home, probe: async () => ({ accessibility: 'unknown', screen_recording: 'unknown', automation: { [SE]: 'unknown' }, at: Date.now() }), host });
  err = null; try { await unk.enforce([autoReq(SE)], 'type'); } catch (e) { err = e; } ok(err && /cannot tell/.test(err.message), '"cannot tell" without a record is refused (not known-granted)');
  writeRecord(home, { version: 1, host: 'com.googlecode.iterm2', recorded: { [`automation:${SE}`]: { at: '2026-01-01T00:00:00.000Z', via: 'setup-permissions' } } });
  const unk2 = createPermissionPolicy({ active: true, unattended: true, home, probe: async () => ({ accessibility: 'unknown', screen_recording: 'unknown', automation: { [SE]: 'unknown' }, at: Date.now() }), host });
  await unk2.enforce([autoReq(SE)], 'type'); ok(true, '"cannot tell" + a setup record for this host -> known-granted');
  const den = createPermissionPolicy({ active: true, unattended: true, home, probe: mkProbe({ auto: { [SE]: 'denied' } }), host });
  err = null; try { await den.enforce([autoReq(SE)], 'type'); } catch (e) { err = e; } ok(err && /denied/.test(err.message), 'a definite "denied" is never overridden by a stored record');
  // caching
  let t = 1000; const pc = mkProbe({ ax: 'granted', auto: { [SE]: 'granted' } }); const cp = createPermissionPolicy({ active: true, unattended: true, home: tmp('perm-'), probe: pc, host, now: () => t });
  await cp.enforce([AX, autoReq(SE)], 'a'); await cp.enforce([AX, autoReq(SE)], 'b'); ok(pc.n.calls === 1, 'a granted state is cached (one probe for two checks)');
  t += 31_000; await cp.enforce([AX], 'c'); ok(pc.n.calls === 2, 'the cache expires after 30 s');
  // wrap
  const calls = []; const back = { name: 'macos (fake)', type: async (x) => { calls.push(['type', x]); }, capture: async () => { calls.push(['capture']); return Buffer.from('p'); }, cursor: async () => { calls.push(['cursor']); return { x: 1, y: 1 }; } };
  const wp = createPermissionPolicy({ active: true, unattended: true, home: tmp('perm-'), probe: mkProbe({ ax: 'granted', sr: 'not_granted', auto: { [SE]: 'not_asked' } }), host }).wrap(back);
  err = null; try { await wp.type('x'); } catch (e) { err = e; }
  ok(err instanceof PermissionRefused && !calls.some((c) => c[0] === 'type'), 'wrapped backend: the refused call NEVER reaches the backend (no dialog can be raised)');
  err = null; try { await wp.capture(); } catch (e) { err = e; } ok(err && /Screen Recording/.test(err.message) && !calls.some((c) => c[0] === 'capture'), 'capture is refused without Screen Recording');
  await wp.cursor(); ok(calls.some((c) => c[0] === 'cursor'), 'a call that needs nothing is not blocked (cursor)'); }

// ── the status table ──
{ const host = { name: 'iTerm2', bundle_id: 'com.googlecode.iterm2', source: '__CFBundleIdentifier' };
  const s = await collectStatus({ probe: mkProbe({ ax: 'granted', sr: 'not_granted', auto: { [SE]: 'denied', Finder: 'not_asked' } }), host, unattended: true, platform: 'darwin', targets: ['Finder'] });
  const txt = formatStatus(s);
  ok(/held responsible: iTerm2 \(com\.googlecode\.iterm2\)/.test(txt) && /granted +Accessibility/.test(txt) && /NOT GRANTED +Screen Recording/.test(txt) && /DENIED +Automation: System Events/.test(txt) && /not asked yet +Automation: Finder/.test(txt) && /Input Monitoring/.test(txt) && /UNATTENDED/.test(txt) && /run `nexus-desktop setup-permissions`/.test(txt), `status: one line per permission, host named, unattended stated\n${txt}`);
  ok(formatStatus({ platform: 'linux', host, unattended: false, rows: [] }).includes('nothing to grant on linux'), 'status on Linux says nothing to grant');
  ok(/not granted \(denied or never asked\)/.test(refusalMessage([{ req: SR, state: 'not_granted' }], host)), 'AX / Screen Recording say "denied or never asked" (macOS does not say which)'); }

// ── createDesktop: unattended refusal, soft screenshot, run preflight, dialog watchdog, defects ──
const fakeBase = () => { const ev = []; let cur = { x: 100, y: 100 };
  const b = { name: 'macos (fake)', size: async () => ({ w: 1280, h: 800 }), capture: async (w, h) => Buffer.from(`png${w}x${h}`), move: async (p) => { cur = p; ev.push(['move', p]); }, click: async (p) => { cur = p; ev.push(['click', p]); },
    drag: async () => {}, scroll: async () => {}, type: async (t, o) => { ev.push(['type', t, o?.via]); }, key: async (k) => { ev.push(['key', k]); }, cursor: async () => cur, launch: async () => {}, windows: async () => 'w',
    focus: async (w, o) => { ev.push(['focus', w, o?.title]); }, frontApp: async () => 'iTerm2' };
  return { b, ev }; };
const audit = (d) => fs.readFileSync(d.logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const hostApp = { name: 'iTerm2', bundle_id: 'com.googlecode.iterm2', source: 'test' };
const mkD = (backend, probeState, extra = {}) => createDesktop({ mode: 'virtual', home: tmp('perm-d-'), backend, maxWidth: 1280, unattended: true, permissionProbe: mkProbe(probeState), hostApp, ...extra });
{ const { b, ev } = fakeBase(); const d = mkD(b, { ax: 'granted', sr: 'granted', auto: { [SE]: 'not_asked' } });
  let r = await d.handle({ action: 'type', text: 'echo hi', screenshot: false });
  const tx = r.content[0].text;
  ok(r.isError && /needs Automation permission for System Events/.test(tx) && /setup-permissions/.test(tx) && !ev.some((e) => e[0] === 'type'), `unattended type without System Events: refused before any call (${tx.slice(0, 120)})`);
  const row = audit(d).at(-1); ok(row.ok === false && row.err_class === 'permission_refused' && JSON.stringify(row.needs) === JSON.stringify([`automation:${SE}`]), 'the refusal is audited (err_class permission_refused, needs)');
  r = await d.handle({ action: 'left_click', coordinate: [10, 10], screenshot: false }); ok(!r.isError && ev.some((e) => e[0] === 'click'), 'a click (Accessibility only) still works');
  r = await d.handle({ action: 'info' }); const inf = JSON.parse(r.content[0].text); ok(inf.unattended === true && inf.permission_policy === 'on' && inf.host_app === 'iTerm2', 'info reports unattended, the policy and the host app'); }
{ const { b, ev } = fakeBase(); const d = mkD(b, { ax: 'granted', sr: 'not_granted', auto: { [SE]: 'granted' } });
  const r = await d.handle({ action: 'left_click', coordinate: [20, 20] });
  ok(!r.isError && ev.some((e) => e[0] === 'click') && !r.content.some((c) => c.type === 'image') && /no screenshot: Screen Recording is not granted/.test(r.content[0].text), 'unattended click without Screen Recording: the click runs, the screenshot is dropped with a note');
  const s = await d.handle({ action: 'screenshot' }); ok(s.isError && /Screen Recording/.test(s.content[0].text), 'unattended screenshot without Screen Recording is refused (not a wallpaper)'); }
{ const { b, ev } = fakeBase(); const d = mkD(b, { ax: 'granted', sr: 'granted', auto: { [SE]: 'not_asked' } });
  const r = await d.handle({ action: 'run', script: 'click 10,10\ntype hello', screenshot: false });
  ok(r.isError && /needs Automation permission for System Events/.test(r.content[0].text) && ev.length === 0, 'a script is checked as a whole first: no step ran (the click before the failing type did not happen)');
  const v = await d.handle({ action: 'macro', op: 'save', name: 'm1', script: 'type hi' }); ok(!v.isError, 'macro save is not blocked (no macOS permission)');
  const r2 = await d.handle({ action: 'run', macro: 'm1', screenshot: false }); ok(r2.isError && /System Events/.test(r2.content[0].text), 'a macro is expanded and checked the same way'); }
{ const { b, ev } = fakeBase(); const d = mkD(b, { ax: 'granted', sr: 'not_granted', auto: { [SE]: 'granted' } });
  let r = await d.handle({ action: 'run', script: 'click 10,10' });
  ok(!r.isError && ev.some((e) => e[0] === 'click') && !r.content.some((c) => c.type === 'image') && /no screenshot: Screen Recording is not granted/.test(r.content[0].text), 'unattended run without Screen Recording: the steps run, the final screenshot is dropped with a note');
  r = await d.handle({ action: 'wait', duration: 0 }); ok(!r.isError && /no screenshot: Screen Recording/.test(r.content[0].text), 'unattended wait without Screen Recording: no screenshot, no error'); }
{ const { b, ev } = fakeBase(); const d = createDesktop({ mode: 'virtual', home: tmp('perm-d-'), backend: b, maxWidth: 1280, unattended: false, permissionProbe: mkProbe({ ax: 'granted', auto: { [SE]: 'not_asked' } }), hostApp });
  const r = await d.handle({ action: 'type', allow_front_change: true, text: 'x', screenshot: false }); ok(!r.isError && ev.some((e) => e[0] === 'type'), 'interactive mode: the same call goes through (macOS may show its dialog once)'); }

// ── the dialog watchdog ──
{ ok(describeDialogs(parseDialogRows(JSON.stringify([{ proc: 'UserNotificationCenter', pid: 99, title: '', text: '"iTerm" wants access to control "System Events".  Allowing control will provide access…' }, { proc: 'Finder', title: 'x' }, { proc: 'UserNotificationCenter', pid: 99, title: '', text: '"iTerm" wants access to control "System Events".  Allowing control will provide access…' }]))).startsWith('UserNotificationCenter'), 'parseDialogRows keeps system dialog processes, drops others and duplicates');
  ok(parseDialogRows('not json').length === 0 && parseDialogRows('[]').length === 0 && parseDialogRows(JSON.stringify([{ proc: 'universalAccessAuthWarn', title: 'Accessibility' }]))[0].proc === 'universalAccessAuthWarn', 'parseDialogRows is safe on garbage and knows the Accessibility prompt process');
  ok(/^a macOS permission dialog is open: /.test(dialogMessage([{ proc: 'UserNotificationCenter', title: 'T', text: 'body' }], true)) && /never clicks Allow/.test(dialogMessage([], false)), 'dialog message wording');
  ok(simulatedDialogRows([{ app: 'x', title: 'Fixture Permission Prompt' }, { app: 'x', title: 'Other' }], { NEXUS_DESKTOP_SIMULATE_SYSTEM_DIALOG: 'permission prompt' }).length === 1 && simulatedDialogRows([{ app: 'x', title: 'a' }], {}).length === 0, 'X11 fixture simulation (regex lever)');
  const { b, ev } = fakeBase(); let open = [{ proc: 'UserNotificationCenter', title: '', text: '"iTerm" wants access to control "Finder".' }];
  b.systemDialogs = async () => open;
  const d = mkD(b, { ax: 'granted', sr: 'granted', auto: { [SE]: 'granted' } });
  let r = await d.handle({ action: 'left_click', coordinate: [30, 30], screenshot: false });
  ok(r.isError && /a macOS permission dialog is open: UserNotificationCenter/.test(r.content[0].text) && /never clicks Allow/.test(r.content[0].text) && !ev.some((e) => e[0] === 'click'), 'a mutating action is NOT performed while a permission dialog is open');
  ok(audit(d).at(-1).err_class === 'dialog_open', 'audited as dialog_open');
  r = await d.handle({ action: 'screenshot' }); ok(!r.isError && r.content.some((c) => /NOTE: a macOS permission dialog is open/.test(c.text ?? '')) && r.content.some((c) => c.type === 'image'), 'a read-only action runs and carries the dialog note');
  r = await d.handle({ action: 'app', op: 'run', name: 'none', id: 'x' }); ok(r.isError && /permission dialog is open/.test(r.content[0].text), '`app run` is also held while a dialog is open (it would press keys)');
  r = await d.handle({ action: 'app', op: 'list' }); ok(!/permission dialog is open/.test(r.content[0].text), '`app list` (no screen action) is not held');
  open = []; await new Promise((res) => setTimeout(res, 1300)); r = await d.handle({ action: 'left_click', coordinate: [30, 30], screenshot: false }); ok(!r.isError && ev.some((e) => e[0] === 'click'), 'once the dialog is gone the action runs');
  // the osascript "exit 1" while a dialog is up
  const { b: b2 } = fakeBase(); let shown = false; b2.systemDialogs = async () => (shown ? [{ proc: 'UserNotificationCenter', title: '', text: 'prompt' }] : []);
  b2.type = async () => { shown = true; throw new Error('osascript -e tell application "System Events" to keystroke…: exit 1'); };
  const d2 = mkD(b2, { ax: 'granted', sr: 'granted', auto: { [SE]: 'granted' } });
  r = await d2.handle({ action: 'type', allow_front_change: true, text: 'x', screenshot: false }); ok(r.isError && /a macOS permission dialog is open/.test(r.content[0].text) && /the call failed/.test(r.content[0].text), 'an osascript failure while a dialog is up is reported as the dialog, not "exit 1"');
}

// ── #90 type + Return, unknown arguments ──
{ const { b, ev } = fakeBase(); const d = mkD(b, {}, { unattended: false, permissionProbe: undefined });
  let r = await d.handle({ action: 'type', allow_front_change: true, text: 'ls -la', press_enter: true, screenshot: false });
  const names = ev.map((e) => e[0] === 'key' ? `key:${e[1]}` : e[0]); ok(JSON.stringify(names) === JSON.stringify(['type', 'key:Return']) && /Return sent as its own key event/.test(r.content[0].text), `#90 type + press_enter: type, then a separate Return key event, and the result says so (${r.content[0].text.slice(0, 110)})`);
  ev.length = 0; r = await d.handle({ action: 'type', allow_front_change: true, text: 'ls', pressEnter: true, screenshot: false });
  ok(ev.some((e) => e[0] === 'key' && e[1] === 'Return') && r.content.some((c) => /"pressEnter" accepted as "press_enter"/.test(c.text ?? '')), '#90: pressEnter (what the field agent sent) is accepted as press_enter and the result says so');
  ev.length = 0; r = await d.handle({ action: 'type', allow_front_change: true, text: 'ls', frobnicate: 1, screenshot: false });
  ok(!r.isError && r.content.some((c) => /unknown argument "frobnicate" was IGNORED/.test(c.text ?? '')) && !ev.some((e) => e[0] === 'key'), 'an unknown argument is REPORTED in the result, not silently dropped');
  ev.length = 0; r = await d.handle({ action: 'type', allow_front_change: true, text: 'pwd\n', screenshot: false });
  ok(JSON.stringify(ev.map((e) => e[0] === 'type' ? `type:${e[1]}` : `key:${e[1]}`)) === JSON.stringify(['type:pwd', 'key:Return']) && /trailing newline/.test(r.content[0].text), 'macOS: a trailing newline becomes a separate Return key event');
  ev.length = 0; r = await d.handle({ action: 'type', allow_front_change: true, text: 'a\nb', screenshot: false }); ok(ev.length === 1 && ev[0][1] === 'a\nb', 'embedded newlines stay in the typed text');
  const bk = { ...b, key: async () => { throw new Error('boom'); } }; const d3 = mkD(bk, {}, { unattended: false, permissionProbe: undefined });
  r = await d3.handle({ action: 'type', allow_front_change: true, text: 'x', press_enter: true, screenshot: false }); ok(r.isError && /Return key was NOT sent/.test(r.content[0].text), 'if the Return fails the result says it was NOT sent');
  const notes = []; const n = normalizeArgs({ action: 'focus_window', windowTitle: 'x', title: 'real', zzz: 1 }, notes); ok(n.title === 'real' && !('zzz' in n) && notes.length === 2, 'normalizeArgs: an alias never overrides the real argument; unknown ones are dropped with a note');
  ok(['title', 'press_enter', 'save', 'overwrite', 'return_image', 'path', 'app', 'window'].every((k) => DESKTOP_PARAMS.includes(k)), 'the tool schema carries title, press_enter, save, overwrite, return_image'); }

// ── #89 focus_window title ──
{ const { b, ev } = fakeBase(); let front = 'iTerm2', win = 'build — zsh';
  b.state = async () => ({ app: front, window: win, windows: [], apps: [front] });
  b.focus = async (w, o) => { ev.push(['focus', w, o?.title]); win = o?.title ? `${o.title} — zsh` : win; };
  const d = createDesktop({ mode: 'virtual', home: tmp('foc-'), backend: b, maxWidth: 1280 });
  let r = await d.handle({ action: 'focus_window', app: 'iTerm2', title: 'deploy', screenshot: false });
  ok(!r.isError && ev[0][1] === 'iTerm2' && ev[0][2] === 'deploy' && /matches the title/.test(r.content[0].text), `#89: focus_window {app, title} passes the title to the backend and verifies the front window (${r.content[0].text.slice(0, 140)})`);
  ev.length = 0; r = await d.handle({ action: 'focus_window', app: 'iTerm2', window: 'logs', screenshot: false }); ok(ev[0][1] === 'iTerm2' && ev[0][2] === 'logs', '#89: app + window = the window titled "logs" inside the app');
  ev.length = 0; r = await d.handle({ action: 'focus_window', window: 'iTerm2', screenshot: false }); ok(ev[0][1] === 'iTerm2' && ev[0][2] === undefined, 'focus_window with only an app / window name behaves as before');
  b.focus = async (w, o) => { ev.push(['focus', w, o?.title]); /* the wrong window stays in front */ };
  r = await d.handle({ action: 'focus_window', app: 'iTerm2', title: 'nonexistent', screenshot: false }); ok(r.isError && /is in front but its front window is/.test(r.content[0].text), '#89: the app in front is not enough: a wrong front window is an error that names it');
  b.focus = async () => { throw new Error('no window of iTerm2 has a title containing "zz" (its windows: ["a","b"])'); };
  r = await d.handle({ action: 'focus_window', app: 'iTerm2', title: 'zz', screenshot: false }); ok(r.isError && /its windows: \["a","b"\]/.test(r.content[0].text), '#89: no such title -> the error lists the windows that exist'); }
{ const { b } = fakeBase(); const d = createDesktop({ mode: 'virtual', home: tmp('set-'), backend: b, maxWidth: 1280, unattended: false });   // #89 settle: a screenshot says whether it waited
  let r = await d.handle({ action: 'screenshot', settle_ms: 250 }); ok(/waited 250 ms before capturing/.test(r.content[0].text), '#89: screenshot with settle_ms says it waited');
  r = await d.handle({ action: 'screenshot', settle_until_change: true, settle_ms: 600 }); ok(/settled: (stable|timeout) \(\d+ ms\)/.test(r.content[0].text), '#89: screenshot with settle_until_change says whether the screen settled'); }

// ── row 98 screenshot save ──
{ const home = tmp('save-'); ok(saveDirs(home, {})[0] === path.join(home, 'screenshots') && saveDirs(home, { NEXUS_DESKTOP_SAVE_DIRS: `/data/a${path.delimiter}/data/b` }).length === 3, 'save allow-list: <home>/screenshots + NEXUS_DESKTOP_SAVE_DIRS');
  ok(resolveSavePath(true, home, {}, Date.UTC(2026, 11, 16, 10, 0, 0)).endsWith('desktop-2026-12-16T10-00-00-000Z.png') && resolveSavePath('a/b.png', home, {}).startsWith(path.join(home, 'screenshots', 'a')), 'resolveSavePath: auto name and relative names live under screenshots');
  for (const [bad, why] of [['../x.png', 'parent escape'], ['/etc/x.png', 'absolute outside'], ['x.txt', 'not png'], ['', 'empty']]) { let e = ''; try { resolveSavePath(bad, home, {}); } catch (x) { e = x.message; } ok(!!e, `resolveSavePath refuses ${why}`); }
  ok(resolveSavePath('/data/a/x.png', home, { NEXUS_DESKTOP_SAVE_DIRS: '/data/a' }) === '/data/a/x.png', 'a folder added by NEXUS_DESKTOP_SAVE_DIRS is allowed');
  const { b } = fakeBase(); const d = createDesktop({ mode: 'virtual', home, backend: b, maxWidth: 1280, unattended: false });
  let r = await d.handle({ action: 'screenshot', save: 'shot1.png' }); const t = r.content[0].text; const m = /saved (\S+) \((\d+) bytes\)/.exec(t);
  ok(!r.isError && m && m[1] === path.join(home, 'screenshots', 'shot1.png') && fs.readFileSync(m[1]).toString().startsWith('png1280x800') && r.content.some((c) => c.type === 'image'), `row 98: screenshot save:"shot1.png" writes the PNG and returns the file name (${t.slice(0, 120)})`);
  r = await d.handle({ action: 'screenshot', save: 'shot1.png' }); ok(r.isError && /already exists/.test(r.content[0].text), 'row 98: an existing file is not replaced');
  r = await d.handle({ action: 'screenshot', save: 'shot1.png', overwrite: true, return_image: false }); ok(!r.isError && !r.content.some((c) => c.type === 'image') && /saved /.test(r.content[0].text), 'row 98: overwrite:true replaces; return_image:false returns only the file name');
  r = await d.handle({ action: 'screenshot', save: true }); ok(!r.isError && /desktop-.*\.png/.test(r.content[0].text), 'row 98: save:true picks a name');
  r = await d.handle({ action: 'screenshot', path: 'viapath.png' }); ok(!r.isError && fs.existsSync(path.join(home, 'screenshots', 'viapath.png')), 'row 98: path is accepted as the target for screenshot');
  r = await d.handle({ action: 'screenshot', save: '/tmp/outside.png' }); ok(r.isError && /outside the allowed folders/.test(r.content[0].text) && !fs.existsSync('/tmp/outside.png'), 'row 98: a path outside the allow-list is refused and nothing is written');
  r = await d.handle({ action: 'zoom', region: [0, 0, 100, 100], save: 'zoomed.png' }); ok(!r.isError && fs.existsSync(path.join(home, 'screenshots', 'zoomed.png')), 'row 98: zoom can be saved too');
  const rows = audit(d).filter((x) => x.action === 'save_screenshot'); ok(rows.length >= 4 && rows.every((x) => x.ok && x.file && !x.file.includes('/')), 'row 98: every save is audited by file name and size (no path in the log)');
  // a symlink inside the allowed folder must not lead out of it
  fs.mkdirSync(path.join(home, 'screenshots'), { recursive: true }); const outside = tmp('outside-'); fs.symlinkSync(outside, path.join(home, 'screenshots', 'link'));
  r = await d.handle({ action: 'screenshot', save: 'link/x.png' }); ok(r.isError && /resolves outside/.test(r.content[0].text) && !fs.existsSync(path.join(outside, 'x.png')), 'row 98: a symlink out of the allowed folder is refused'); }

// ── setup-permissions + doctor (scripted person) ──
{ const home = tmp('setup-'); fs.mkdirSync(path.join(home, 'macros'), { recursive: true }); fs.mkdirSync(path.join(home, 'apps'), { recursive: true });
  fs.writeFileSync(path.join(home, 'macros', 'a.json'), JSON.stringify({ name: 'a', script: 'launch TextEdit\nmenu File > Save @Safari\nshortcut Notes | Item | cmd+e\nfocus iTerm2 | build\nclick 1,2' }));
  fs.writeFileSync(path.join(home, 'apps', 'p.json'), JSON.stringify({ id: 'p', name: 'P', match: { host_apps: ['Numbers'] } }));
  const named = appsNamedInHome(home); ok(['TextEdit', 'Safari', 'Notes', 'iTerm2', 'Numbers'].every((x) => named.includes(x)), `apps named in saved macros and profiles are found (${named.join(', ')})`);
  const out = []; const answers = []; const execs = [];
  const state = { ax: 'not_granted', sr: 'not_granted', se: 'not_asked' };
  const probe = async (targets) => ({ accessibility: state.ax, screen_recording: state.sr, automation: Object.fromEntries(targets.map((t) => [t, t === SE ? state.se : 'not_asked'])), at: Date.now() });
  const exec = async (cmd, args) => { execs.push([cmd, args.join(' ')]);
    if (/AXIsProcessTrustedWithOptions/.test(args.join(' '))) state.ax = 'granted';
    if (/CGRequestScreenCaptureAccess/.test(args.join(' '))) state.sr = 'granted';
    if (/tell application "System Events"/.test(args.join(' '))) state.se = 'granted';
    return { code: 0, stdout: '1', stderr: '' }; };
  const deps = (over = {}) => ({ out: (s) => out.push(s), ask: async (q) => { out.push(`? ${q}`); return answers.length ? answers.shift() : ''; }, interactive: true, exec, probe, dialogs: async () => [], platform: 'darwin', home, env: {}, host: hostApp, ...over });
  ok(await runSetupPermissions(deps({ interactive: false })) === 1 && /needs a person at the keyboard/.test(out.join('\n')) && execs.length === 0, 'setup-permissions refuses without a terminal and raises nothing');
  ok(await runSetupPermissions(deps(), { yes: true }) === 1 && execs.length === 0, 'setup-permissions refuses --yes');
  answers.push('nope'); ok(await runSetupPermissions(deps()) === 1 && execs.length === 0 && /Not started/.test(out.join('\n')), 'a wrong confirmation phrase starts nothing');
  out.length = 0; answers.push(SETUP_CONFIRM_PHRASE, '', '', '', '', '');   // phrase, Finder? (Enter=no) ... optional targets ask, then steps
  const code = await runSetupPermissions(deps(), { targets: [], skipOptional: true });
  const txt = out.join('\n');
  ok(code === 0, 'setup-permissions ends 0 when every needed permission ends up granted');
  ok(execs.map((e) => e[1]).findIndex((x) => /AXIsProcessTrustedWithOptions/.test(x)) < execs.map((e) => e[1]).findIndex((x) => /CGRequestScreenCaptureAccess/.test(x)) && execs.findIndex((e) => /tell application "System Events"/.test(e[1])) > execs.findIndex((e) => /CGRequestScreenCaptureAccess/.test(e[1])), 'prompts are triggered one at a time in order: Accessibility, Screen Recording, Automation');
  ok(/macOS will show: "iTerm2 would like to control this computer using accessibility features"/.test(txt) && /macOS will show: "iTerm2 wants access to control System Events/.test(txt) && /Press Enter to show it/.test(txt), 'each step says what will appear and why before it is triggered');
  ok(/granted +Accessibility/.test(txt) && /granted +Automation: System Events/.test(txt) && /Done\. Scheduled/.test(txt), 'it ends with the status table');
  ok(readRecord(home).host === 'com.googlecode.iterm2' && readRecord(home).recorded[`automation:${SE}`]?.via === 'setup-permissions', 'the grants are recorded for this host (setup-permissions)');
  // doctor
  out.length = 0; state.sr = 'not_granted'; const dc = await runDoctor(deps(), {}); ok(dc === 1 && /NOT GRANTED +Screen Recording/.test(out.join('\n')), 'doctor exits 1 and names what is missing'); out.length = 0; state.sr = 'granted';
  ok(await runDoctor(deps(), {}) === 0, 'doctor exits 0 when everything needed is granted');
  // rc2 (field 12-17): System Events is not a normal running app: while it is quit the silent check says "cannot tell" (-600)
  state.se = 'unknown'; out.length = 0; ok(await runDoctor(deps(), {}) === 0 && /recorded as granted/.test(out.join('\n')), 'rc2: doctor exits 0 when the only non-granted required row is "cannot tell" and it is RECORDED as granted');
  state.se = 'denied'; ok(await runDoctor(deps(), {}) === 1, 'rc2: a DENIED row is never overridden by the record (rc 1)');
  state.se = 'unknown'; { const rr = readRecord(home); rr.recorded = {}; writeRecord(home, rr); }
  ok(await runDoctor(deps(), {}) === 1, 'rc2: "cannot tell" with NO record is still rc 1'); state.se = 'granted'; await runDoctor(deps(), {});
  out.length = 0; await runDoctor(deps(), { json: true }); ok(JSON.parse(out.join('\n')).rows.length >= 4, 'doctor --json');
  out.length = 0; const dd = await runDoctor(deps({ dialogs: async () => [{ proc: 'UserNotificationCenter', title: 'T', text: 'x' }] }), { dialogs: true }); ok(dd === 0 && /system dialogs on screen: UserNotificationCenter/.test(out.join('\n')), 'doctor --dialogs lists the permission dialogs on screen');
  out.length = 0; ok(await runDoctor(deps({ platform: 'linux' }), {}) === 0 && /nothing to grant on linux/.test(out.join('\n')), 'doctor on Linux is a no-op');
  ok(await runPermissionsCli(['hello']) === null, 'runPermissionsCli ignores other argv (the MCP server starts as before)'); }

// ── script language: type enter, focus APP | TITLE ──
{ const t = parseLine('type enter -- ls -la', 1).action; ok(t.action === 'type' && t.press_enter === true && t.text === 'ls -la', 'script: type enter -- TEXT sets press_enter');
  const f = parseLine('focus iTerm2 | build', 2).action; ok(f.action === 'focus_window' && f.app === 'iTerm2' && f.title === 'build', 'script: focus APP | TITLE');
  ok(parseLine('focus Finder', 3).action.window === 'Finder', 'script: focus WINDOW unchanged'); }

// ── MCP layer: unknown arguments survive the schema (the SDK strips them by default) ──
{ const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js'); const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'); const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  process.env.NEXUS_DESKTOP = 'virtual'; const home = tmp('mcp-'); const srv = new McpServer({ name: 't', version: '0' }); const dsk = registerDesktopTool(srv, home);
  const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: 'c', version: '0' }); await srv.connect(a); await c.connect(b);
  const r = await c.callTool({ name: 'desktop', arguments: { action: 'stats', pressEnter: true, bogus_arg: 1 } });
  const txt = r.content.map((x) => x.text ?? '').join('\n');
  ok(/"pressEnter" accepted as "press_enter"/.test(txt) && /unknown argument "bogus_arg" was IGNORED/.test(txt), `MCP: arguments outside the schema reach the tool and are reported (${txt.split('\n').slice(-1)[0].slice(0, 120)})`);
  const tl = await c.listTools(); const t = tl.tools.find((x) => x.name === 'desktop'); ok(!!t.inputSchema.properties.title && !!t.inputSchema.properties.press_enter && !!t.inputSchema.properties.save, 'MCP lists title, press_enter and save');
  dsk.stopWatch?.(); await c.close(); delete process.env.NEXUS_DESKTOP; }

// ── 0.14.0: the window list under the permission policy (first Mac field run: a refused list was read as "0 windows") ──
// rc4: the list is read through the Accessibility API, so what it needs is Accessibility ONLY (BACKEND_CALL_REQS.windows / the `windows` row of ACTION_NEEDS); Automation for System Events is not asked for any more
// (test/axwindows.mjs covers the listing itself). Unattended and Accessibility not known-granted: refused BEFORE the backend is touched, with a result that is an error AND starts with WINDOWS_NOT_PERMITTED.
{ const rows = 'TextEdit\tnx-field-check-1.txt\t10,10 600x400';
  const mkW = () => { const { b } = fakeBase(); const n = { windows: 0 }; b.windows = async () => { n.windows++; return rows; }; return { b, n }; };
  const probeUnk = async () => ({ accessibility: 'granted', screen_recording: 'granted', automation: { [SE]: 'unknown' }, at: Date.now() });   // "cannot tell": System Events is not running
  ok(WINDOWS_NOT_PERMITTED === 'windows: not permitted \u2014' && windowsRefusalText().startsWith(WINDOWS_NOT_PERMITTED) && windowsRefusalText().includes(`\`${SETUP_COMMAND}\``) && /once at the keyboard/.test(windowsRefusalText()) && /NOT an empty list/.test(windowsRefusalText()),
     'the refusal text starts with the marker and names the setup command once at the keyboard');
  ok(ACTION_NEEDS.find((r) => r.actions.includes('windows')).needs.map(permKey).sort().join() === 'accessibility' && BACKEND_CALL_REQS.windows([]).map(permKey).sort().join() === 'accessibility', 'windows needs Accessibility ONLY (no Automation for System Events), in the action table and in the backend call table');
  // unattended, Accessibility not granted: refused, backend never called, audited (rc4: System Events is irrelevant to the list now)
  { const { b, n } = mkW(); const d = mkD(b, { ax: 'not_granted', sr: 'granted', auto: { [SE]: 'not_asked' } });
    const r = await d.handle({ action: 'windows' }); const tx = r.content[0].text;
    ok(r.isError && tx.startsWith(WINDOWS_NOT_PERMITTED) && tx.includes(`\`${SETUP_COMMAND}\``) && /Accessibility \(not granted/.test(tx) && !/Automation for System Events/.test(tx) && /iTerm2/.test(tx) && n.windows === 0, `unattended + Accessibility not granted: the list is refused with the marker, the backend's windows() is NEVER called (${tx.slice(0, 150)})`);
    ok(!/^desktop windows failed/.test(tx) && r.content.length === 1, 'the refusal is the whole result (no "desktop windows failed" prefix, no empty listing)');
    const row = audit(d).at(-1); ok(row.action === 'windows' && row.ok === false && row.err_class === 'permission_refused' && JSON.stringify(row.needs) === JSON.stringify(['accessibility']), 'the refused list is audited: permission_refused, needs accessibility');
    const again = await d.handle({ action: 'windows' }); ok(again.isError && n.windows === 0, 'asking again is refused again, still no call to the backend'); }
  // unattended, Accessibility granted, System Events NOT asked: the list is read (it used to be refused: the list does not use System Events any more)
  { const { b, n } = mkW(); const d = mkD(b, { ax: 'granted', sr: 'granted', auto: { [SE]: 'not_asked' } });
    const r = await d.handle({ action: 'windows' }); ok(!r.isError && r.content[0].text === rows && n.windows === 1, 'unattended + Accessibility granted + System Events not asked: the list is read'); }
  // unattended, Accessibility "cannot tell" and NO record: refused (this is what the field check's scratch home produced)
  const probeAxUnk = async () => ({ accessibility: 'unknown', screen_recording: 'granted', automation: { [SE]: 'granted' }, at: Date.now() });
  { const { b, n } = mkW(); const d = createDesktop({ mode: 'virtual', home: tmp('perm-w-'), backend: b, maxWidth: 1280, unattended: true, permissionProbe: probeAxUnk, hostApp });
    const r = await d.handle({ action: 'windows' }); ok(r.isError && r.content[0].text.startsWith(WINDOWS_NOT_PERMITTED) && /\(cannot tell\)/.test(r.content[0].text) && n.windows === 0, 'unattended + "cannot tell" for Accessibility and no record in the home: refused, and the text says "cannot tell"'); }
  // unattended, "cannot tell" + the record doctor / setup-permissions made for this host: the list works
  { const { b, n } = mkW(); const home = tmp('perm-w-'); writeRecord(home, { version: 1, host: hostApp.bundle_id, recorded: { [`automation:${SE}`]: { at: '2026-01-01T00:00:00.000Z', via: 'doctor' }, accessibility: { at: '2026-01-01T00:00:00.000Z', via: 'doctor' } } });
    const d = createDesktop({ mode: 'virtual', home, backend: b, maxWidth: 1280, unattended: true, permissionProbe: probeAxUnk, hostApp });
    const r = await d.handle({ action: 'windows' }); ok(!r.isError && r.content[0].text === rows && n.windows === 1, 'unattended + "cannot tell" for Accessibility + a recorded grant for this host: the list is read'); }
  // unattended, everything known-granted: the list works; the result is the backend's text unchanged
  { const { b, n } = mkW(); const d = mkD(b, { ax: 'granted', sr: 'granted', auto: { [SE]: 'granted' } });
    const r = await d.handle({ action: 'windows' }); ok(!r.isError && r.content[0].text === rows && !r.content[0].text.startsWith(WINDOWS_NOT_PERMITTED) && n.windows === 1, 'unattended + Accessibility and System Events granted: the list is returned unchanged'); }
  // unattended, Accessibility not granted although System Events is: refused (the list needs Accessibility)
  { const { b, n } = mkW(); const d = mkD(b, { ax: 'not_granted', sr: 'granted', auto: { [SE]: 'granted' } });
    const r = await d.handle({ action: 'windows' }); ok(r.isError && r.content[0].text.startsWith(WINDOWS_NOT_PERMITTED) && /Accessibility \(not granted/.test(r.content[0].text) && n.windows === 0, 'unattended + Accessibility not granted: the list is refused, naming Accessibility'); }
  // interactive (a person at a terminal): unchanged, macOS may ask once
  { const { b, n } = mkW(); const d = createDesktop({ mode: 'virtual', home: tmp('perm-w-'), backend: b, maxWidth: 1280, unattended: false, permissionProbe: mkProbe({ ax: 'granted', auto: { [SE]: 'not_asked' } }), hostApp });
    const r = await d.handle({ action: 'windows' }); ok(!r.isError && r.content[0].text === rows && n.windows === 1, 'interactive mode: the list works as before (the person can answer the macOS dialog)'); }
  // a real window-less answer is NOT mistaken for a refusal
  { const { b } = fakeBase(); b.windows = async () => '(no windows — the Accessibility API answered for all 4 apps)'; const d = mkD(b, { ax: 'granted', sr: 'granted', auto: { [SE]: 'granted' } });
    const r = await d.handle({ action: 'windows' }); ok(!r.isError && !r.content[0].text.startsWith(WINDOWS_NOT_PERMITTED), 'granted + an empty list is an ordinary (non-error) answer, distinct from the refusal'); }
  // the runaway guard's own window read (before the first mutating action) is allowed with Accessibility alone: no System Events grant is needed for the baseline any more
  { const { b, n } = mkW(); const d = mkD(b, { ax: 'granted', sr: 'granted', auto: { [SE]: 'not_asked' } });
    const r = await d.handle({ action: 'left_click', coordinate: [10, 10], screenshot: false }); const inf = JSON.parse((await d.handle({ action: 'info' })).content[0].text);
    ok(!r.isError && n.windows >= 1 && inf.runaway_guard.window_observation === 'ok', `the guard's window baseline is read with Accessibility alone (backend windows() calls: ${n.windows}; info: ${inf.runaway_guard.window_observation.slice(0, 70)})`); }
  // scripts: a window condition counts in the whole-script check (the step needs Accessibility, like every other step; a script made only of window waits is the case where it is the ONLY requirement)
  { for (const [label, script] of [['wait_until window', 'wait_until window Save timeout=500'], ['wait_until no_window', 'wait_until no_window Save timeout=500'], ['if window', 'if window Save\nwait 0.01\nend'], ['if no_window', 'if no_window Save\nwait 0.01\nend'], ['wait_window (legacy)', 'wait_window Save 1']]) {
      const { b, ev } = fakeBase(); const d = mkD(b, { ax: 'not_granted', sr: 'granted', auto: { [SE]: 'granted' } });
      const r = await d.handle({ action: 'run', script, screenshot: false });
      ok(r.isError && /needs Accessibility permission/.test(r.content[0].text) && !/System Events/.test(r.content[0].text) && !ev.some((e) => e[0] === 'click'), `unattended script with \`${label}\` and no Accessibility grant: refused as a whole, naming Accessibility`); }
    const { b, ev } = fakeBase(); const d = mkD(b, { ax: 'granted', sr: 'granted', auto: { [SE]: 'not_asked' } });
    const r = await d.handle({ action: 'run', script: 'click 10,10\nwait_until window w timeout=500', screenshot: false }); ok(!r.isError && ev.some((e) => e[0] === 'click'), 'the same script with Accessibility granted and System Events not asked runs (the fake window list is "w")'); }
  // the backend's own gate (macBackend used with hooks and no policy wrapper): unattended + not known = the same marker text, osascript is never reached (there is none on this machine)
  { const refused = macBackend([], false, { mayPrompt: () => false, known: async () => false }); let err = null; try { await refused.windows(); } catch (e) { err = e; }
    ok(err && String(err.message).startsWith(WINDOWS_NOT_PERMITTED), 'macBackend.windows() with hooks, unattended, not known: throws the marker text before any osascript');
    const askable = macBackend([], false, { mayPrompt: () => true, known: async () => false }); err = null; try { await askable.windows(); } catch (e) { err = e; }
    ok(err && !String(err.message).startsWith(WINDOWS_NOT_PERMITTED), 'macBackend.windows() with hooks, interactive: not gated (it tries osascript; it fails here only because this is not a Mac)');
    const known = macBackend([], false, { mayPrompt: () => false, known: async () => true }); err = null; try { await known.windows(); } catch (e) { err = e; }
    ok(err && !String(err.message).startsWith(WINDOWS_NOT_PERMITTED), 'macBackend.windows() with hooks, unattended but known-granted: not gated'); }
  // the CLI verb: `nexus-desktop windows` prints the list or the refusal (it used to be no verb: the word started the stdio server, a banner and nothing else)
  { const run = async (argv, mk) => { const out = []; const w = process.stdout.write; process.stdout.write = (c) => { out.push(String(c)); return true; }; let code; try { code = await runGuardsCli(argv, { create: mk }); } finally { process.stdout.write = w; } return { code, out: out.join('') }; };
    const mkCreate = (probeState, unattended) => { const { b, n } = mkW(); return { n, create: (o) => createDesktop({ ...o, mode: 'virtual', home: tmp('perm-cli-'), backend: b, maxWidth: 1280, unattended, permissionProbe: mkProbe(probeState), hostApp }) }; };
    let m = mkCreate({ ax: 'not_granted', auto: { [SE]: 'granted' } }, true); let r = await run(['windows'], m.create);
    ok(r.code === 1 && r.out.startsWith(WINDOWS_NOT_PERMITTED) && r.out.includes(`\`${SETUP_COMMAND}\``) && m.n.windows === 0, `nexus-desktop windows, unattended, Accessibility not granted: prints the refusal (not only a banner), exit 1 (${r.out.slice(0, 80)})`);
    m = mkCreate({ ax: 'granted', auto: { [SE]: 'not_asked' } }, true); r = await run(['windows'], m.create); ok(r.code === 0 && r.out.trim() === rows && m.n.windows === 1, 'nexus-desktop windows, unattended, Accessibility granted (System Events not asked): prints the list, exit 0');
    m = mkCreate({ ax: 'granted', auto: { [SE]: 'not_asked' } }, false); r = await run(['windows'], m.create); ok(r.code === 0 && r.out.trim() === rows, 'nexus-desktop windows, interactive: prints the list, exit 0');
    r = await run(['windows', '--help'], m.create); ok(r.code === 0 && /windows: not permitted/.test(r.out) && /setup-permissions/.test(r.out), 'nexus-desktop windows --help says what the refusal looks like');
    r = await run(['doctor'], m.create); ok(r.code === null || r.code === undefined || r.out === '', 'a verb that is not the guards CLI\'s still falls through (doctor is handled elsewhere)'); }
}

// ── docs ──
{ const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8'); const desc = /const DESCRIPTION = `([\s\S]*?)`;\n/.exec(fs.readFileSync(new URL('../src/desktop.ts', import.meta.url), 'utf8'))[1];
  ok(['## macOS permissions', 'Accessibility', 'Screen Recording', 'Automation', 'Input Monitoring', 'setup-permissions', 'nexus-desktop doctor', 'NEXUS_DESKTOP_UNATTENDED', 'Dialog watchdog', 'AXIsProcessTrusted', 'CGPreflightScreenCaptureAccess', 'AEDeterminePermissionToAutomateTarget'].every((k) => readme.includes(k)), 'README: permissions section lists each permission, the silent checks, setup, unattended mode and the watchdog');
  ok(/## Windows/.test(readme) && /UAC/.test(readme) && /UIAccess/.test(readme) && /Saving a screenshot/.test(readme), 'README: Windows section (UAC / UIAccess) and screenshot saving');
  ok(/PERMISSIONS \(0\.13, macOS\)/.test(desc) && /press_enter/.test(desc) && /save:true/.test(desc), 'tool description carries the permission, press_enter, title and save guidance'); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);

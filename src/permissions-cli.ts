// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
/**
 * `nexus-desktop doctor` and `nexus-desktop setup-permissions` (0.13) — the same functions a harness CLI can call (`cortex desktop status` /
 * `cortex desktop setup-permissions`): runDoctor() and runSetupPermissions().
 *   doctor             one line per macOS permission, read WITHOUT raising a dialog (see permissions.ts), for the app held responsible.
 *   setup-permissions  a person at the keyboard, typed confirmation; each missing permission is asked for ONCE, one at a time, with a line
 *                      saying what will appear and why; the silent check runs after each step; ends with the status table.
 * All input / output / process calls go through `CliDeps`, so test/permissions.mjs drives both with scripted answers on Linux.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import {
  PERM_ALLOWS, SETTINGS_URL, SYSTEM_EVENTS, TRIGGER_AX_JXA, TRIGGER_SR_JXA, canonicalAppName, collectStatus, describeDialogs, detectHostApp, formatStatus, isUnattended, macDialogCheck, macProbe,
  readRecord, recordFile, triggerAutomationScript, writeRecord, type ExecFn, type HostApp, type PermProbe, type PermStatus, type StatusRow, type SysDialog,
} from './permissions.js';

export interface CliDeps {
  out(s: string): void;
  /** read one line; undefined = no terminal */
  ask(question: string): Promise<string>;
  interactive: boolean;
  exec: ExecFn;
  probe: PermProbe;
  dialogs: () => Promise<SysDialog[]>;
  platform: string;
  home: string;
  env: Record<string, string | undefined>;
  host: HostApp;
  now?: () => Date;
}

export const defaultHome = (env: Record<string, string | undefined> = process.env) => env.NEXUS_BROWSER_HOME ?? path.join(os.homedir(), '.nexus-cortex', 'browser');

const realExec: ExecFn = (cmd, args, o) => new Promise((resolve) => {
  const c = execFile(cmd, args, { timeout: o?.timeoutMs ?? 30_000, maxBuffer: 4 << 20, encoding: 'utf8' }, (err: any, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
  c.stdin?.end();
});

export async function realDeps(): Promise<CliDeps> {
  const readline = await import('node:readline');
  let rl: import('node:readline').Interface | null = null;
  const tty = !!process.stdin.isTTY && !!process.stdout.isTTY;
  return {
    out: (s) => { process.stdout.write(`${s}\n`); },
    ask: (q) => new Promise((resolve) => { rl ??= readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, (a) => resolve(a)); }),
    interactive: tty, exec: realExec, probe: macProbe(realExec), dialogs: macDialogCheck(realExec), platform: process.platform, home: defaultHome(), env: process.env, host: detectHostApp(),
  };
}

/** Apps named in the person's saved macros and app profiles — candidates for an Automation grant (only needed when an AppleScript path talks to them). */
export function appsNamedInHome(home: string): string[] {
  const out = new Set<string>();
  const addScript = (src: string) => {
    for (const line of src.split('\n')) {
      let m: RegExpExecArray | null;
      if ((m = /^\s*launch\s+(.+?)\s*$/i.exec(line))) out.add(m[1]);
      if ((m = /^\s*menu\s+.*@(.+?)\s*$/i.exec(line))) out.add(m[1]);
      if ((m = /^\s*shortcut\s+([^|]+?)\s*\|/i.exec(line))) out.add(m[1]);
      if ((m = /^\s*focus\s+([^|]+?)\s*\|/i.exec(line))) out.add(m[1]);
    }
  };
  const readDir = (d: string, f: (j: any) => void) => { try { for (const n of fs.readdirSync(d)) if (n.endsWith('.json')) { try { f(JSON.parse(fs.readFileSync(path.join(d, n), 'utf8'))); } catch { /* skip a broken file */ } } } catch { /* none */ } };
  readDir(path.join(home, 'macros'), (j) => { if (typeof j?.script === 'string') addScript(j.script); });
  readDir(path.join(home, 'apps'), (j) => { for (const a of j?.match?.host_apps ?? []) if (typeof a === 'string') out.add(a); for (const m of j?.macros ?? []) if (typeof m?.script === 'string') addScript(m.script); });
  return [...out].map(canonicalAppName).filter((n) => n && n !== SYSTEM_EVENTS);
}

/** <home>/automation-targets.json — the editable list: { "targets": ["Finder", "iTerm2"] }. */
export function readTargetList(home: string): string[] {
  try { const j = JSON.parse(fs.readFileSync(path.join(home, 'automation-targets.json'), 'utf8')); return Array.isArray(j?.targets) ? j.targets.map(String).map(canonicalAppName) : []; } catch { return []; }
}
export const DEFAULT_OPTIONAL_TARGETS = ['Finder'];

function targetsFor(d: CliDeps, extra: string[]): { required: string[]; optional: string[] } {
  const optional = [...new Set([...DEFAULT_OPTIONAL_TARGETS, ...readTargetList(d.home), ...appsNamedInHome(d.home), ...extra.map(canonicalAppName)])].filter((n) => n && n !== SYSTEM_EVENTS);
  return { required: [SYSTEM_EVENTS], optional };
}

const isNeeded = (r: StatusRow) => r.kind === 'accessibility' || r.kind === 'screen_recording' || r.id === `automation:${SYSTEM_EVENTS}`;

function saveGranted(d: CliDeps, s: PermStatus, via: string) {
  const rec = readRecord(d.home); const at = (d.now ?? (() => new Date()))().toISOString();
  rec.host = d.host.bundle_id ?? rec.host;
  for (const r of s.rows) { if (r.kind === 'input_monitoring') continue; if (r.state === 'granted') rec.recorded[r.id] = { at, via }; else if (r.state === 'denied' || r.state === 'not_granted' || r.state === 'not_asked') delete rec.recorded[r.id]; }
  writeRecord(d.home, rec);
}

export async function permissionStatus(d: Pick<CliDeps, 'probe' | 'host' | 'home' | 'env' | 'platform'>, extraTargets: string[] = []): Promise<PermStatus> {
  return collectStatus({ probe: d.probe, host: d.host, unattended: isUnattended(d.env), platform: d.platform, targets: [...readTargetList(d.home), ...extraTargets], home: d.home });
}

/** `doctor`: print the status table; exit 0 when everything the tool needs is granted. */
export async function runDoctor(d: CliDeps, opts: { json?: boolean; dialogs?: boolean; targets?: string[] } = {}): Promise<number> {
  if (opts.dialogs) {
    const rows = d.platform === 'darwin' ? await d.dialogs() : [];
    d.out(rows.length ? `system dialogs on screen: ${describeDialogs(rows)}` : 'no macOS permission / authentication dialog is on screen');
    return 0;
  }
  const s = await collectStatus({ probe: d.probe, host: d.host, unattended: isUnattended(d.env), platform: d.platform, targets: [...readTargetList(d.home), ...(opts.targets ?? [])], home: d.home });
  if (opts.json) d.out(JSON.stringify(s, null, 1)); else d.out(formatStatus(s));
  if (s.platform === 'darwin') saveGranted(d, s, 'doctor');
  // rc2 (field 12-17: rc 1 for "Automation: System Events = cannot tell (target app not running)" although it had been recorded as granted): System Events is not a normal running app, so
  // macOS answers "cannot tell" (-600) whenever it happens to be quit. A REQUIRED row passes when it is granted, or when the silent check cannot tell AND setup / an earlier doctor recorded it
  // as granted for this host (a definite denied / not granted is never overridden). The recorded rows are marked in the table; rc 1 stays for anything else.
  const rec = readRecord(d.home); const sameHost = !rec.host || !d.host.bundle_id || rec.host === d.host.bundle_id;
  const passes = (r: StatusRow) => r.state === 'granted' || (r.state === 'unknown' && sameHost && !!rec.recorded[r.id]);
  return s.platform !== 'darwin' || s.rows.filter(isNeeded).every(passes) ? 0 : 1;
}

/** the phrase the person types, like `enable --real` */
export const SETUP_CONFIRM_PHRASE = 'set up desktop permissions';

/** `setup-permissions`: interactive, one prompt at a time. Returns 0 when everything needed ends up granted. */
export async function runSetupPermissions(d: CliDeps, opts: { yes?: boolean; targets?: string[]; skipOptional?: boolean } = {}): Promise<number> {
  if (d.platform !== 'darwin') { d.out(`setup-permissions: nothing to do on ${d.platform} (these are macOS permissions).`); return 0; }
  if (!d.interactive || opts.yes) { d.out('Refused: setup-permissions raises macOS permission dialogs, so it needs a person at the keyboard of this Mac in a terminal (no --yes, no script, no scheduled run). Run it yourself once; after that, scheduled work never shows a dialog.'); return 1; }
  d.out(`This will walk the macOS permissions the desktop tool needs, ONE dialog at a time, for the app macOS holds responsible: ${d.host.name}${d.host.bundle_id ? ` (${d.host.bundle_id})` : ''}.`);
  if (d.host.note) d.out(`  note: ${d.host.note}`);
  d.out('Nothing is clicked for you: every macOS dialog is answered by you.');
  const typed = (await d.ask(`Type "${SETUP_CONFIRM_PHRASE}" to continue: `)).trim().toLowerCase();
  if (typed !== SETUP_CONFIRM_PHRASE) { d.out('Not started.'); return 1; }

  const tg = targetsFor(d, opts.targets ?? []);
  const wantedAuto: string[] = [...tg.required];
  if (!opts.skipOptional) {
    for (const t of tg.optional) {
      const a = (await d.ask(`Also allow Automation for ${t}? (needed only if an AppleScript path talks to ${t}) [y/N] `)).trim().toLowerCase();
      if (a === 'y' || a === 'yes') wantedAuto.push(t);
    }
    for (;;) { const more = (await d.ask('Another app to allow Automation for (name, or Enter to finish): ')).trim(); if (!more) break; wantedAuto.push(canonicalAppName(more)); }
  }
  const recheck = async (): Promise<PermStatus> => collectStatus({ probe: d.probe, host: d.host, unattended: false, platform: d.platform, targets: wantedAuto, home: d.home });
  let status = await recheck();
  const stateOf = (id: string) => status.rows.find((r) => r.id === id)?.state;

  // 1. Accessibility
  if (stateOf('accessibility') !== 'granted') {
    d.out('\n[1/' + (2 + wantedAuto.length) + '] Accessibility — lets the tool move the mouse, click and press keys for you.');
    d.out(`  macOS will show: "${d.host.name} would like to control this computer using accessibility features", with a button that opens System Settings. Turn ${d.host.name} ON in the list.`);
    await d.ask('  Press Enter to show it (or type s to skip): ').then(async (a) => { if (a.trim().toLowerCase() === 's') return; await d.exec('osascript', ['-l', 'JavaScript', '-e', TRIGGER_AX_JXA], { timeoutMs: 20_000 }); });
    await waitForGrant(d, 'accessibility', recheck, (s) => { status = s; });
  } else d.out('\n[1] Accessibility — already granted.');

  // 2. Screen Recording
  if (stateOf('screen_recording') !== 'granted') {
    d.out('\n[2/' + (2 + wantedAuto.length) + '] Screen Recording — lets screenshots show the other apps\' windows (without it a screenshot is only the wallpaper).');
    d.out(`  macOS will show: "${d.host.name} would like to record this computer's screen", with a button that opens System Settings. Turn ${d.host.name} ON, then quit and reopen ${d.host.name} if macOS asks.`);
    await d.ask('  Press Enter to show it (or type s to skip): ').then(async (a) => { if (a.trim().toLowerCase() === 's') return; await d.exec('osascript', ['-l', 'JavaScript', '-e', TRIGGER_SR_JXA], { timeoutMs: 20_000 }); });
    await waitForGrant(d, 'screen_recording', recheck, (s) => { status = s; });
  } else d.out('\n[2] Screen Recording — already granted.');

  // 3.. Automation, one target at a time
  let n = 3;
  for (const t of wantedAuto) {
    const id = `automation:${t}`;
    if (stateOf(id) === 'granted') { d.out(`\n[${n}] Automation: ${t} — already granted.`); n++; continue; }
    d.out(`\n[${n}/${2 + wantedAuto.length}] Automation: ${t} — lets the tool send commands to ${t}${t === SYSTEM_EVENTS ? ' (typing text, listing windows, the accessibility tree)' : ''}.`);
    d.out(`  macOS will show: "${d.host.name} wants access to control ${t}. Allowing control will provide access to documents and data in ${t}…" — click OK.${t === SYSTEM_EVENTS ? '' : ` This opens ${t} if it is not running.`}`);
    const a = (await d.ask('  Press Enter to show it (or type s to skip): ')).trim().toLowerCase();
    if (a !== 's') {
      d.out('  waiting for your answer…');
      const r = await d.exec('osascript', ['-e', triggerAutomationScript(t)], { timeoutMs: 130_000 });
      d.out(r.code === 0 ? '  answered: allowed.' : /-1743/.test(r.stderr) ? '  answered: NOT allowed (denied). Change it in System Settings > Privacy & Security > Automation.' : `  no answer recorded (${(r.stderr.trim().split('\n').pop() ?? `exit ${r.code}`).slice(0, 120)}).`);
    }
    status = await recheck(); n++;
  }

  status = await recheck();
  d.out('\n' + formatStatus({ ...status, unattended: isUnattended(d.env) }));
  saveGranted(d, status, 'setup-permissions');
  const ok = status.rows.filter(isNeeded).every((r) => r.state === 'granted');
  d.out(ok ? `\nDone. Scheduled / unattended work will not raise a macOS dialog for ${d.host.name}. (The record is in ${recordFile(d.home).replace(os.homedir(), '~')}.)` : `\nSome permissions are still missing (listed above). Run setup-permissions again, or grant them in System Settings > Privacy & Security, then run \`nexus-desktop doctor\`.`);
  return ok ? 0 : 1;
}

/** AX / Screen Recording: macOS only shows a dialog that points at System Settings; the person grants there, then we re-check silently (up to 3 tries). */
async function waitForGrant(d: CliDeps, kind: 'accessibility' | 'screen_recording', recheck: () => Promise<PermStatus>, set: (s: PermStatus) => void): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const s = await recheck(); set(s);
    if (s.rows.find((r) => r.id === kind)?.state === 'granted') { d.out('  granted.'); return; }
    if (i === 0) { d.out(`  Not granted yet. Opening System Settings (${PERM_ALLOWS[kind].split(',')[0]}): turn ${d.host.name} ON.`); await d.exec('open', [SETTINGS_URL[kind]], { timeoutMs: 10_000 }); }
    const a = (await d.ask('  Press Enter when done to check again (or type s to skip): ')).trim().toLowerCase();
    if (a === 's') return;
  }
  const s = await recheck(); set(s);
  if (s.rows.find((r) => r.id === kind)?.state !== 'granted') d.out(`  Still not granted. If you turned it on, quit and reopen ${d.host.name} and run setup-permissions again.`);
}

/** Entry for `nexus-desktop <doctor|status|setup-permissions> [flags]`. Returns the exit code, or null when argv is not one of these. */
export async function runPermissionsCli(argv: string[], deps?: CliDeps): Promise<number | null> {
  const cmd = argv[0];
  if (cmd !== 'doctor' && cmd !== 'status' && cmd !== 'setup-permissions') return null;
  // 0.14: on Windows `doctor` checks the PowerShell helper (shell, UI Automation, DPI, elevation, session); there are no macOS-style permissions to grant
  if (!deps && process.platform === 'win32') {
    if (cmd === 'setup-permissions') { console.log('setup-permissions is a macOS step: Windows has no permission dialogs. Run "nexus-desktop doctor" to check the PowerShell helper.'); return 0; }
    return (await import('./backends/windows.js')).runWindowsDoctor(argv.slice(1));
  }
  const flags = new Set(argv.slice(1));
  if (flags.has('--help') || flags.has('-h')) {
    console.log(['nexus-desktop doctor [--json] [--dialogs] [--targets App1,App2]   show which macOS permissions are granted (never raises a dialog)',
      'nexus-desktop doctor --front   read-only report of the front window as the keys-and-text rule reads it (ids with their kind, the windows of the front application, the remembered scan; no window titles; nothing typed or clicked)',
      'nexus-desktop setup-permissions [--yes] [--required-only] [--targets App1,App2]   ask macOS for each missing permission, one dialog at a time (run at the keyboard)'].join('\n'));
    return 0;
  }
  const tIdx = argv.indexOf('--targets'); const targets = tIdx >= 0 && argv[tIdx + 1] ? argv[tIdx + 1].split(',').map((x) => x.trim()).filter(Boolean) : [];
  const d = deps ?? await realDeps();
  const code = cmd === 'setup-permissions'
    ? await runSetupPermissions(d, { yes: flags.has('--yes') || flags.has('-y'), targets, skipOptional: flags.has('--required-only') })
    : await runDoctor(d, { json: flags.has('--json'), dialogs: flags.has('--dialogs'), targets });
  return code;
}


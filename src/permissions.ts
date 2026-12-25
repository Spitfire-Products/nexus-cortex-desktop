// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
/**
 * permissions.ts — which macOS permission each desktop operation needs, how to ask macOS WITHOUT raising a dialog, and the unattended policy
 * that refuses an operation before it could raise one. Requirement (2026-12-15): scheduled work on a Mac must not need a person in front of
 * the screen to answer permission dialogs.
 *
 * macOS keeps three different kinds of permission; each belongs to the app that is RESPONSIBLE for the process (the terminal app that hosts
 * the agent: iTerm2, Terminal, an IDE ...; for a scheduled job, whatever launched it):
 *   - Accessibility (AX): post mouse/keyboard events, read other apps' windows.  Silent check: AXIsProcessTrusted().
 *   - Screen Recording:   read the pixels of other apps' windows.                Silent check: CGPreflightScreenCaptureAccess().
 *   - Automation:         send Apple Events (AppleScript / System Events) to ONE target app; granted per (host app, target app).
 *                         Silent check: AEDeterminePermissionToAutomateTarget(target, typeWildCard, typeWildCard, askUserIfNeeded=false).
 *   - Input Monitoring:   listen to keystrokes. Nothing in this package does (it only posts events), so it is listed as "not used".
 * The first two answer only yes/no: macOS does not say "denied" or "never asked" without reading TCC.db, which needs Full Disk Access
 * (a known limit), so those rows say "not granted (denied or never asked)". Automation answers all four states through the OSStatus.
 *
 * Everything here is pure or takes an injected exec, so the model is unit-tested on Linux. The macOS calls themselves (the JXA below) can
 * only be verified on a Mac; test/permissions.mjs checks they parse, and README.md lists the commands a Mac check should run.
 */
import { own } from './own.js';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export type PermKind = 'accessibility' | 'screen_recording' | 'automation' | 'input_monitoring';
/** granted | denied (Automation only) | not_asked (Automation only) | not_granted (AX / Screen Recording: denied OR never asked) | unknown (cannot tell) */
export type PermState = 'granted' | 'denied' | 'not_asked' | 'not_granted' | 'unknown';
export interface PermReq { kind: PermKind; target?: string; soft?: boolean }
export const permKey = (r: PermReq): string => (r.kind === 'automation' ? `automation:${r.target ?? '?'}` : r.kind);
export const AX: PermReq = { kind: 'accessibility' };
export const SR: PermReq = { kind: 'screen_recording' };
export const SYSTEM_EVENTS = 'System Events';
export const autoReq = (target: string): PermReq => ({ kind: 'automation', target });

export const PERM_LABEL: Record<PermKind, string> = { accessibility: 'Accessibility', screen_recording: 'Screen Recording', automation: 'Automation', input_monitoring: 'Input Monitoring' };
export const reqLabel = (r: PermReq): string => (r.kind === 'automation' ? `Automation for ${r.target}` : PERM_LABEL[r.kind]);

/** What each permission allows, in plain words (README and `doctor` print this). */
export const PERM_ALLOWS: Record<PermKind, string> = {
  accessibility: 'move the mouse, click and press keys on your behalf, and read the windows and menus of other apps',
  screen_recording: 'take screenshots that show the other apps\' windows (without it a screenshot is only the wallpaper and menu bar)',
  automation: 'send AppleScript / System Events commands to ONE named app (typing text, the System Events accessibility tree and window snapshot)',
  input_monitoring: 'listen to keystrokes in other apps (this tool does not use it)',
};

// ── the model: which backend call (macOS) needs what ─────────────────────────────────────────────────────────────────────
// Keyed by the DesktopBackend method name. A function of the call's arguments because the need can depend on them (the optional
// "soft" Screen Recording of a capture is decided by the caller, not here).
export const BACKEND_CALL_REQS: Record<string, (args: any[]) => PermReq[]> = {
  size: () => [],                                  // NSScreen via JXA, then system_profiler; Finder (Automation) only when already granted
  capture: () => [SR],                             // screencapture
  hash: () => [SR],                                // 0.14: screencapture of the region to a raw file (no sips, no PNG)
  frontSig: () => [], frontFrame: () => [], closeWindow: () => [AX], blocked: () => [], close: () => [],
  windowStack: () => [],                           // 0.15: the public window-server list (CGWindowListCopyWindowInfo): frames and owners need no grant, so no dialog can come from it
  move: () => [AX], click: () => [AX], drag: () => [AX], scroll: () => [AX],   // cliclick / CGEventPost
  type: () => [AX, autoReq(SYSTEM_EVENTS)],        // System Events `keystroke` (paste: pbcopy + System Events key)
  key: () => [AX, autoReq(SYSTEM_EVENTS)],         // System Events `key code` / `keystroke`
  cursor: () => [],                                // cliclick p / CGEventGetLocation
  launch: () => [],                                // `open -a`
  windows: () => [AX],                             // 0.14.0 rc4: the Accessibility API (AXWindows / AXTitle); System Events is only an interactive fallback
  focus: () => [AX],                               // AX first (AXFrontmost + AXRaise); the System Events form is only a fallback
  activateApp: () => [],                           // NSRunningApplication.activate; `tell application … to activate` is only a fallback
  frontApp: () => [],                              // NSWorkspace.frontmostApplication
  state: () => [AX, autoReq(SYSTEM_EVENTS)],       // System Events window snapshot (watch / context / type guard)
  menuList: () => [AX, autoReq(SYSTEM_EVENTS)],
  menuInvoke: () => [AX],                          // AX first (AXPress on the menu item); System Events only as a fallback
  axScan: () => [AX, autoReq(SYSTEM_EVENTS)], axAct: () => [AX, autoReq(SYSTEM_EVENTS)],
  shortcutSet: () => [], shortcutList: () => [], shortcutRemove: () => [],   // `defaults` + `id of app` (resolved by Launch Services; assumption, see README)
  permissions: () => [], hotCorners: () => [], systemDialogs: () => [],
};

export interface ActionNeed { actions: string[]; needs: PermReq[]; why: string }
/** The action-level view of the same model: what `desktop {action}` needs on macOS (README prints this table). `screenshot:false` drops the soft SR. */
export const ACTION_NEEDS: ActionNeed[] = [
  { actions: ['screenshot', 'zoom', 'shot'], needs: [SR], why: 'screencapture' },
  { actions: ['left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'mouse_move', 'left_click_drag', 'scroll'], needs: [AX, { ...SR, soft: true }], why: 'cliclick / CGEventPost; the after-action screenshot needs Screen Recording (dropped, with a note, when it is missing in unattended mode)' },
  { actions: ['type', 'key', 'hotkey'], needs: [AX, autoReq(SYSTEM_EVENTS), { ...SR, soft: true }], why: 'System Events keystroke / key code' },
  { actions: ['fill_field'], needs: [AX, autoReq(SYSTEM_EVENTS), SR], why: 'click + System Events keys + the zoom that verifies the field' },
  { actions: ['windows'], needs: [AX], why: 'Accessibility window list (AXWindows / AXTitle); no Automation. System Events is only an interactive fallback' },
  { actions: ['focus_window', 'launch'], needs: [AX, { ...SR, soft: true }], why: 'AX first; launch uses `open -a`' },
  { actions: ['menu'], needs: [AX], why: 'AX press on the menu item (menu {list:true} also needs System Events)' },
  { actions: ['scan', 'grab', 'press', 'set_value', 'context', 'watch'], needs: [AX, autoReq(SYSTEM_EVENTS)], why: 'System Events accessibility tree / window snapshot' },
  { actions: ['info', 'cursor_position', 'stats', 'lease', 'macro', 'app', 'bus', 'shortcut', 'guest_ping', 'guest_windows', 'guest_scan', 'guest_grab', 'guest_press', 'guest_set_value', 'guest_focus'], needs: [], why: 'no macOS permission' },
  { actions: ['wait', 'run'], needs: [{ ...SR, soft: true }], why: 'only the screenshot returned at the end; `run` additionally needs whatever its steps need (checked as a whole first)' },
  { actions: ['osa'], needs: [AX], why: 'plus Automation for every app the script talks to (read from the source)' },
  { actions: ['macshortcut'], needs: [], why: 'the Shortcuts CLI; a shortcut\'s own actions can raise their own prompts, so `run` is refused unattended unless NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN=1' },
];

/** Automation targets named in an AppleScript / JXA source: `tell application "X"`, `application id "…"`, `Application('X')`. System Events is added for `tell process`. */
export function automationTargetsFromSource(src: string): string[] {
  const out = new Set<string>();
  for (const m of src.matchAll(/\btell\s+(?:application|app)\s+"([^"]+)"/gi)) out.add(m[1]);
  for (const m of src.matchAll(/\btell\s+(?:application|app)\s+id\s+"([^"]+)"/gi)) out.add(m[1]);
  for (const m of src.matchAll(/\bapplication\s+"([^"]+)"/gi)) out.add(m[1]);
  for (const m of src.matchAll(/\bApplication\(\s*(['"])([^'"]+)\1\s*\)/g)) out.add(m[2]);
  if (/\btell\s+(?:application|app)\s+"System Events"/i.test(src) || /\bsystem events\b/i.test(src)) out.add(SYSTEM_EVENTS);
  return [...out].map(canonicalAppName);
}
const APP_ALIASES: Record<string, string> = { 'system events': SYSTEM_EVENTS, 'systemevents': SYSTEM_EVENTS, finder: 'Finder', iterm: 'iTerm2', iterm2: 'iTerm2', 'iterm.app': 'iTerm2', terminal: 'Terminal', 'terminal.app': 'Terminal' };
export function canonicalAppName(n: string): string { const t = n.trim().replace(/\.app$/i, ''); return own(APP_ALIASES, t.toLowerCase()) ?? own(APP_ALIASES, `${t.toLowerCase()}.app`) ?? t; }

/** Bundle ids of apps the model names often; anything else is resolved on the Mac by the probe (NSWorkspace, no Apple Event). */
export const KNOWN_BUNDLE_IDS: Record<string, string> = { 'System Events': 'com.apple.systemevents', Finder: 'com.apple.finder', iTerm2: 'com.googlecode.iterm2', Terminal: 'com.apple.Terminal',
  Safari: 'com.apple.Safari', 'System Settings': 'com.apple.systempreferences', 'System Preferences': 'com.apple.systempreferences', TextEdit: 'com.apple.TextEdit', 'Google Chrome': 'com.google.Chrome' };

/** Requirements for a tool action (macOS). `args` is the tool call. Pure. */
export function requirementsForAction(action: string, args: Record<string, any> = {}): PermReq[] {
  const row = ACTION_NEEDS.find((r) => r.actions.includes(action));
  let reqs: PermReq[] = row ? row.needs.map((r) => ({ ...r })) : [];
  if (action === 'menu') { if (args.list || !args.path) reqs.push(autoReq(SYSTEM_EVENTS)); }
  if (action === 'shortcut') reqs = [];
  if (action === 'watch' && args.op && args.op !== 'start' && args.op !== 'events') reqs = [];
  if (action === 'app' || action === 'macro') reqs = [];
  if (action === 'osa') for (const t of automationTargetsFromSource(String(args.source ?? ''))) reqs.push(autoReq(t));
  if (args.screenshot === false) reqs = reqs.filter((r) => !(r.kind === 'screen_recording' && r.soft));
  return dedupe(reqs);
}
const dedupe = (rs: PermReq[]): PermReq[] => { const m = new Map<string, PermReq>(); for (const r of rs) { const k = permKey(r); const p = m.get(k); if (!p || (p.soft && !r.soft)) m.set(k, r); } return [...m.values()]; };

/** Union of what a desktop script (or macro text) needs, line by line; a line that does not parse contributes nothing (validation reports it). */
export function requirementsForScript(lines: Array<{ action?: string; args?: Record<string, any> }>): PermReq[] {
  const all: PermReq[] = [];
  for (const l of lines) if (l.action) all.push(...requirementsForAction(l.action, { ...(l.args ?? {}), screenshot: false }));
  return dedupe(all);
}

// ── the host app (who macOS holds responsible) ───────────────────────────────────────────────────────────────────────────
export interface HostApp { name: string; bundle_id?: string; source: string; note?: string }
const HOST_BY_BUNDLE: Record<string, string> = { 'com.googlecode.iterm2': 'iTerm2', 'com.apple.Terminal': 'Terminal', 'com.microsoft.VSCode': 'Visual Studio Code', 'com.mitchellh.ghostty': 'Ghostty',
  'dev.warp.Warp-Stable': 'Warp', 'net.kovidgoyal.kitty': 'kitty', 'org.alacritty': 'Alacritty', 'com.github.wez.wezterm': 'WezTerm', 'co.zeit.hyper': 'Hyper', 'com.todesktop.230313mzl4w4u92': 'Cursor' };
const HOST_BY_TERM_PROGRAM: Record<string, [string, string?]> = { 'iTerm.app': ['iTerm2', 'com.googlecode.iterm2'], Apple_Terminal: ['Terminal', 'com.apple.Terminal'], vscode: ['Visual Studio Code', 'com.microsoft.VSCode'],
  ghostty: ['Ghostty', 'com.mitchellh.ghostty'], WarpTerminal: ['Warp', 'dev.warp.Warp-Stable'], WezTerm: ['WezTerm', 'com.github.wez.wezterm'], Hyper: ['Hyper', 'co.zeit.hyper'] };
/** The app macOS holds responsible for this process, from the environment (no process-tree walk). Pure. */
export function detectHostApp(env: Record<string, string | undefined> = process.env): HostApp {
  const bid = (env.__CFBundleIdentifier ?? '').trim();
  if (bid) return { name: HOST_BY_BUNDLE[bid] ?? bid, bundle_id: bid, source: '__CFBundleIdentifier' };
  const tp = (env.TERM_PROGRAM ?? '').trim();
  if (tp === 'tmux') return { name: 'tmux (the app that started the tmux server)', source: 'TERM_PROGRAM=tmux', note: 'macOS holds the app that started the tmux server responsible; run doctor from a window of that app' };
  if (tp && HOST_BY_TERM_PROGRAM[tp]) return { name: HOST_BY_TERM_PROGRAM[tp][0], ...(HOST_BY_TERM_PROGRAM[tp][1] ? { bundle_id: HOST_BY_TERM_PROGRAM[tp][1] } : {}), source: `TERM_PROGRAM=${tp}` };
  if (env.SSH_CONNECTION || env.SSH_TTY) return { name: 'an SSH session', source: 'SSH_CONNECTION', note: 'a remote login has no screen to show a dialog on: grant the permissions to the terminal app on the Mac itself and run the agent from there' };
  if (env.XPC_SERVICE_NAME && env.XPC_SERVICE_NAME !== '0') return { name: `a launchd job (${env.XPC_SERVICE_NAME})`, source: 'XPC_SERVICE_NAME', note: 'permissions are held by whatever launched the job; a scheduler should start the agent from the terminal app that has them' };
  return { name: 'unknown (not started from a known terminal app)', source: 'none', note: 'cron / launchd / an unknown host: macOS may hold a different app responsible than the one you granted' };
}

/** Unattended = nobody is there to answer a dialog. NEXUS_DESKTOP_UNATTENDED=1 forces it, =0 forces interactive; unset = no terminal on stdin/stdout/stderr. */
export function isUnattended(env: Record<string, string | undefined> = process.env, tty: { stdin?: boolean; stdout?: boolean; stderr?: boolean } = { stdin: !!process.stdin.isTTY, stdout: !!process.stdout.isTTY, stderr: !!process.stderr.isTTY }): boolean {
  const v = (env.NEXUS_DESKTOP_UNATTENDED ?? '').trim().toLowerCase();
  if (/^(1|true|on|yes)$/.test(v)) return true;
  if (/^(0|false|off|no)$/.test(v)) return false;
  return !(tty.stdin || tty.stdout || tty.stderr);
}

// ── the silent probe ────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface ProbeResult { accessibility: PermState; screen_recording: PermState; automation: Record<string, PermState>; detail?: Record<string, string>; error?: string; at: number }
export type PermProbe = (targets: string[]) => Promise<ProbeResult>;
export type ExecFn = (cmd: string, args: string[], opts?: { timeoutMs?: number }) => Promise<{ code: number; stdout: string; stderr: string }>;

/** OSStatus from AEDeterminePermissionToAutomateTarget → state. 0 granted; -1743 errAEEventNotPermitted (denied); -1744 errAEEventWouldRequireUserConsent (never asked); -600 procNotFound (target not running: cannot tell). */
export function mapAutomationStatus(code: unknown): { state: PermState; detail?: string } {
  if (code === 0) return { state: 'granted' };
  if (code === -1743) return { state: 'denied' };
  if (code === -1744) return { state: 'not_asked' };
  if (code === -600) return { state: 'unknown', detail: 'the target app is not running, so macOS cannot say (start it, then check again)' };
  if (code === 'no-bundle') return { state: 'unknown', detail: 'that app was not found on this Mac' };
  return { state: 'unknown', detail: `the check returned ${String(code)}` };
}
const mapBool = (v: unknown): PermState => (v === 1 ? 'granted' : v === 0 ? 'not_granted' : 'unknown');

/** Turn the probe's JSON output into states. Pure; `names` are the Automation target names asked for, in order. */
export function parseProbeOutput(stdout: string, names: string[]): ProbeResult {
  const at = Date.now();
  let j: any; try { j = JSON.parse(stdout.trim().split('\n').pop() ?? ''); } catch { return { accessibility: 'unknown', screen_recording: 'unknown', automation: Object.fromEntries(names.map((n) => [n, 'unknown' as PermState])), error: 'the macOS check printed nothing readable', at }; }
  const automation: Record<string, PermState> = {}; const detail: Record<string, string> = {};
  for (const n of names) { const m = mapAutomationStatus(own<any>(j?.automation ?? {}, n)); automation[n] = m.state; if (m.detail) detail[n] = m.detail; }
  return { accessibility: mapBool(j?.ax), screen_recording: mapBool(j?.sr), automation, ...(Object.keys(detail).length ? { detail } : {}), at };
}

/** One osascript call, no dialog: AXIsProcessTrusted + CGPreflightScreenCaptureAccess + one AEDeterminePermissionToAutomateTarget(askUserIfNeeded=false) per target.
 *  argv[0] = JSON [{name, bundle?}]. Needs a Mac check: the AE call goes through ObjC.bindFunction with plain pointers (the bridge cannot marshal AEDesc structs). */
export const PROBE_JXA = `ObjC.import('ApplicationServices'); ObjC.import('CoreServices'); ObjC.import('AppKit');
function ax() { try { return $.AXIsProcessTrusted() ? 1 : 0; } catch (e) { return -1; } }
function sr() { try { ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]); return $.CGPreflightScreenCaptureAccess() ? 1 : 0; } catch (e) { return -1; } }
function bundleOf(t) { if (t.bundle) return t.bundle; try { var p = $.NSWorkspace.sharedWorkspace.fullPathForApplication(t.name); if (p) { var b = $.NSBundle.bundleWithPath(p); if (b) return ObjC.unwrap(b.bundleIdentifier); } } catch (e) {} return ''; }
function auto(bid) { try {
    ObjC.bindFunction('AECreateDesc', ['int', ['unsigned int', 'void *', 'long', 'void *']]);
    ObjC.bindFunction('AEDeterminePermissionToAutomateTarget', ['int', ['void *', 'unsigned int', 'unsigned int', 'bool']]);
    ObjC.bindFunction('AEDisposeDesc', ['int', ['void *']]);
    var data = $(bid).dataUsingEncoding(4), desc = $.NSMutableData.dataWithLength(16);
    var st = $.AECreateDesc(0x62756e64, data.bytes, data.length, desc.mutableBytes);
    if (st !== 0) return 'create:' + st;
    var r = $.AEDeterminePermissionToAutomateTarget(desc.mutableBytes, 0x2a2a2a2a, 0x2a2a2a2a, false);
    $.AEDisposeDesc(desc.mutableBytes); return r;
  } catch (e) { return 'bridge:' + e; } }
function run(argv) { var ts = JSON.parse(argv[0] || '[]'), out = { ax: ax(), sr: sr(), automation: {} };
  for (var i = 0; i < ts.length; i++) { var b = bundleOf(ts[i]); out.automation[ts[i].name] = b ? auto(b) : 'no-bundle'; }
  return JSON.stringify(out); }`;

const defaultExec: ExecFn = (cmd, args, o) => new Promise((resolve) => {
  const c = execFile(cmd, args, { timeout: o?.timeoutMs ?? 10_000, maxBuffer: 4 << 20, encoding: 'utf8' }, (err: any, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
  c.stdin?.end();
});

/** The real probe (macOS). Never throws: a failure is `unknown` everywhere with `error` set. */
export function macProbe(exec: ExecFn = defaultExec): PermProbe {
  return async (names) => {
    const ts = names.map((n) => ({ name: n, ...(own(KNOWN_BUNDLE_IDS, n) ? { bundle: own(KNOWN_BUNDLE_IDS, n) } : {}) }));
    const r = await exec('osascript', ['-l', 'JavaScript', '-e', PROBE_JXA, JSON.stringify(ts)], { timeoutMs: 10_000 });
    if (r.code !== 0) return { accessibility: 'unknown', screen_recording: 'unknown', automation: Object.fromEntries(names.map((n) => [n, 'unknown' as PermState])), error: (r.stderr.trim().split('\n').pop() ?? `osascript exit ${r.code}`).slice(0, 200), at: Date.now() };
    return parseProbeOutput(r.stdout, names);
  };
}

// ── what macOS asks for, to TRIGGER a prompt once (setup-permissions only; never called by the tool itself) ──────────────────
export const TRIGGER_AX_JXA = `ObjC.import('ApplicationServices');
function run() { var o = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithBool(true), 'AXTrustedCheckOptionPrompt'); return $.AXIsProcessTrustedWithOptions(o) ? '1' : '0'; }`;
export const TRIGGER_SR_JXA = `ObjC.import('ApplicationServices');
function run() { ObjC.bindFunction('CGRequestScreenCaptureAccess', ['bool', []]); return $.CGRequestScreenCaptureAccess() ? '1' : '0'; }`;
/** The harmless Apple Event that makes macOS ask once for Automation of `target` (launches it if it is not running). */
export const triggerAutomationScript = (target: string): string => `tell application "${target.replace(/"/g, '')}" to get name`;
export const SETTINGS_URL: Record<'accessibility' | 'screen_recording' | 'automation', string> = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screen_recording: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
};

// ── the stored record (what setup / doctor saw granted) ───────────────────────────────────────────────────────────────────
export interface PermRecord { version: 1; host?: string; recorded: Record<string, { at: string; via: string }> }
export const recordFile = (home: string) => path.join(home, 'permissions.json');
export function readRecord(home: string): PermRecord { try { const j = JSON.parse(fs.readFileSync(recordFile(home), 'utf8')); if (j && j.version === 1 && j.recorded) return j; } catch { /* none */ } return { version: 1, recorded: {} }; }
export function writeRecord(home: string, rec: PermRecord): void { try { fs.mkdirSync(home, { recursive: true }); const f = recordFile(home); fs.writeFileSync(`${f}.tmp`, JSON.stringify(rec, null, 1)); fs.renameSync(`${f}.tmp`, f); } catch { /* best effort */ } }

// ── the decision ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Missing { req: PermReq; state: PermState }
const STATE_WORDS: Record<PermState, string> = { granted: 'granted', denied: 'denied', not_asked: 'not asked yet', not_granted: 'not granted (denied or never asked)', unknown: 'cannot tell' };
export const stateWord = (s: PermState) => STATE_WORDS[s];
export const SETUP_COMMAND = 'nexus-desktop setup-permissions';
export const SETUP_COMMAND_ALT = 'cortex desktop setup-permissions';

/** The tool-result text for a refused operation. */
export function refusalMessage(missing: Missing[], host: HostApp, op?: string): string {
  const what = missing.map((m) => `${reqLabel(m.req)} (${stateWord(m.state)})`).join(', ');
  const first = missing[0].req;
  const lead = first.kind === 'automation' ? `needs Automation permission for ${first.target}${missing.length > 1 ? ` (and ${missing.length - 1} more)` : ''}` : `needs ${reqLabel(first)} permission${missing.length > 1 ? ` (and ${missing.length - 1} more)` : ''}`;
  return `${lead}: run \`${SETUP_COMMAND}\` (or \`${SETUP_COMMAND_ALT}\`) once at the keyboard. Unattended mode never shows the macOS dialog, so ${op ? `\`${op}\`` : 'this operation'} was not attempted. Missing for ${host.name}: ${what}.`;
}

/** 0.14.0 (Mac field run, unattended): a refused window listing was read as "no windows". Every refused `windows` result now STARTS with this text (and carries isError), so a script
 *  tells "the list could not be read" from "there are no windows" without parsing the rest. (rc4: the list needs Accessibility only; it is read through the Accessibility API.) */
export const WINDOWS_NOT_PERMITTED = 'windows: not permitted —';
/** The text of a refused window listing. `missing` = what the policy found not granted (empty = the caller only knows the policy said no). */
export function windowsRefusalText(missing: Missing[] = [], host?: HostApp): string {
  const what = missing.length ? ` Missing${host ? ` for ${host.name}` : ''}: ${missing.map((m) => `${reqLabel(m.req)} (${stateWord(m.state)})`).join(', ')}.` : '';
  return `${WINDOWS_NOT_PERMITTED} listing the windows needs Accessibility (no Automation permission is needed), and that is not granted.${what} Run \`${SETUP_COMMAND}\` (or \`${SETUP_COMMAND_ALT}\`) once at the keyboard. Unattended mode never shows the macOS dialog, so the window list was not read; this is NOT an empty list.`;
}

export interface PolicyOptions {
  active: boolean; unattended: boolean; home: string; probe?: PermProbe; host?: HostApp; now?: () => number;
  /** audit hook: called with every refusal */
  onRefuse?: (info: { op: string; needs: string[]; states: Record<string, PermState> }) => void;
}
export interface PermissionPolicy {
  readonly active: boolean; readonly unattended: boolean; readonly host: HostApp;
  /** state of each requirement now (probe, cached) */
  states(reqs: PermReq[]): Promise<Missing[]>;
  /** true when every hard requirement is known-granted (never throws; interactive mode with nothing to fear = true only if granted too) */
  known(reqs: PermReq[]): Promise<boolean>;
  /** unattended: throw before a call that could raise a dialog; interactive: no-op */
  enforce(reqs: PermReq[], op: string): Promise<void>;
  /** wrap a DesktopBackend so every call is checked first (only when active + unattended) */
  wrap<B extends object>(b: B): B;
  forget(): void;
}
export class PermissionRefused extends Error { code = 'PERMISSION_REFUSED'; needs: string[]; missing: Missing[]; constructor(msg: string, needs: string[], missing: Missing[] = []) { super(msg); this.needs = needs; this.missing = missing; } }

export function createPermissionPolicy(o: PolicyOptions): PermissionPolicy {
  const host = o.host ?? detectHostApp();
  const now = o.now ?? Date.now;
  const cache = new Map<string, { state: PermState; at: number }>();
  const TTL_OK = 30_000, TTL_BAD = 3_000;
  const fresh = (k: string) => { const c = cache.get(k); return c && now() - c.at < (c.state === 'granted' ? TTL_OK : TTL_BAD) ? c : null; };
  async function states(reqs: PermReq[]): Promise<Missing[]> {
    const hard = reqs.filter((r) => !r.soft);
    if (!o.active || !o.probe || !hard.length) return hard.map((req) => ({ req, state: o.active && !o.probe ? 'unknown' as PermState : 'granted' as PermState }));
    const stale = hard.filter((r) => !fresh(permKey(r)));
    if (stale.length) {
      const targets = [...new Set(stale.filter((r) => r.kind === 'automation').map((r) => r.target!))];
      const res = await o.probe(targets).catch((e: any) => ({ accessibility: 'unknown' as PermState, screen_recording: 'unknown' as PermState, automation: {}, error: String(e?.message ?? e), at: now() } as ProbeResult));
      const rec = readRecord(o.home); const sameHost = !rec.host || !host.bundle_id || rec.host === host.bundle_id;
      for (const r of stale) {
        const raw: PermState = r.kind === 'accessibility' ? res.accessibility : r.kind === 'screen_recording' ? res.screen_recording : r.kind === 'automation' ? (own(res.automation, r.target!) ?? 'unknown') : 'granted';
        // "cannot tell" falls back to what setup / doctor recorded for this host; a definite no is never overridden by a record
        const state: PermState = raw === 'unknown' && sameHost && rec.recorded[permKey(r)] ? 'granted' : raw;
        cache.set(permKey(r), { state, at: now() });
      }
    }
    return hard.map((req) => ({ req, state: cache.get(permKey(req))?.state ?? 'unknown' }));
  }
  const missingOf = (ms: Missing[]) => ms.filter((m) => m.state !== 'granted');
  return {
    active: o.active, unattended: o.unattended, host,
    states,
    async known(reqs) { if (!o.active) return true; return missingOf(await states(reqs)).length === 0; },
    async enforce(reqs, op) {
      if (!o.active || !o.unattended) return;
      const miss = missingOf(await states(reqs));
      if (!miss.length) return;
      const needs = miss.map((m) => permKey(m.req));
      o.onRefuse?.({ op, needs, states: Object.fromEntries(miss.map((m) => [permKey(m.req), m.state])) });
      throw new PermissionRefused(refusalMessage(miss, host, op), needs, miss);
    },
    wrap(b) {
      if (!o.active || !o.unattended) return b;
      const self = this; const raw = b as any; const out: any = { ...raw };
      for (const k of Object.keys(raw)) {
        const f = raw[k]; const reqs = own(BACKEND_CALL_REQS, k);
        if (typeof f !== 'function' || !reqs) continue;
        out[k] = async (...args: any[]) => { const r = reqs(args); if (r.length) await self.enforce(r, k); return f.apply(raw, args); };
      }
      return out;
    },
    forget() { cache.clear(); },
  };
}

// ── status table (doctor / setup) ──────────────────────────────────────────────────────────────────────────────────────────
export interface StatusRow { id: string; kind: PermKind; target?: string; state: PermState; label: string; allows: string; needed_for: string[]; note?: string }
export interface PermStatus { platform: string; host: HostApp; unattended: boolean; rows: StatusRow[]; probe_error?: string; recorded_host?: string }

const NEEDED_FOR: Record<string, string[]> = {
  accessibility: ['clicks, mouse moves, drags, scroll', 'type / key / hotkey', 'windows (the window list), focus_window, menu by name', 'scan / grab / press / set_value', 'watch / context'],
  screen_recording: ['screenshot, zoom, fill_field', 'the screenshot returned after every action'],
  [`automation:${SYSTEM_EVENTS}`]: ['type / key / hotkey', 'context, watch', 'scan / grab / press / set_value', 'menu {list:true}'],
};

/** Automation targets the doctor lists: System Events always, plus whatever the person added / macros and profiles name. */
export function automationTargets(extra: string[] = []): string[] { return [...new Set([SYSTEM_EVENTS, ...extra.map(canonicalAppName).filter(Boolean)])]; }

export async function collectStatus(o: { probe: PermProbe; host?: HostApp; unattended?: boolean; platform?: string; targets?: string[]; home?: string }): Promise<PermStatus> {
  const host = o.host ?? detectHostApp(); const platform = o.platform ?? process.platform;
  const unattended = o.unattended ?? isUnattended();
  if (platform !== 'darwin') return { platform, host, unattended, rows: [] };
  const targets = automationTargets(o.targets);
  const res = await o.probe(targets);
  const rec = o.home ? readRecord(o.home) : null;
  const rows: StatusRow[] = [
    { id: 'accessibility', kind: 'accessibility', state: res.accessibility, label: 'Accessibility', allows: PERM_ALLOWS.accessibility, needed_for: NEEDED_FOR.accessibility },
    { id: 'screen_recording', kind: 'screen_recording', state: res.screen_recording, label: 'Screen Recording', allows: PERM_ALLOWS.screen_recording, needed_for: NEEDED_FOR.screen_recording },
    ...targets.map((t): StatusRow => ({ id: `automation:${t}`, kind: 'automation', target: t, state: own(res.automation, t) ?? 'unknown', label: `Automation: ${t}`, allows: PERM_ALLOWS.automation,
      needed_for: own(NEEDED_FOR, `automation:${t}`) ?? ['osa scripts / AppleScript fallbacks that talk to this app'], ...(own(res.detail ?? {}, t) ? { note: own(res.detail ?? {}, t) } : {}) })),
    { id: 'input_monitoring', kind: 'input_monitoring', state: 'granted', label: 'Input Monitoring', allows: PERM_ALLOWS.input_monitoring, needed_for: [], note: 'not used: this tool posts events, it never listens to the keyboard' },
  ];
  for (const r of rows) if (r.state === 'unknown' && rec?.recorded[r.id] && r.kind !== 'input_monitoring') r.note = `${r.note ? r.note + '; ' : ''}recorded as granted by ${rec.recorded[r.id].via} on ${rec.recorded[r.id].at.slice(0, 10)} (the silent check cannot tell)`;
  return { platform, host, unattended, rows, ...(res.error ? { probe_error: res.error } : {}), ...(rec?.host ? { recorded_host: rec.host } : {}) };
}

/** One line per permission, for the terminal. */
export function formatStatus(s: PermStatus): string {
  if (s.platform !== 'darwin') return `permissions: nothing to grant on ${s.platform} (macOS permissions apply only to a Mac; on Windows see the Windows section of the README)`;
  const L: string[] = [];
  L.push(`macOS permissions for the app held responsible: ${s.host.name}${s.host.bundle_id ? ` (${s.host.bundle_id})` : ''} [from ${s.host.source}]`);
  if (s.host.note) L.push(`  note: ${s.host.note}`);
  L.push(`mode: ${s.unattended ? 'UNATTENDED (an operation without a known grant is refused; no dialog is ever raised)' : 'interactive (a missing grant may raise the macOS dialog once)'}`);
  const mark: Record<PermState, string> = { granted: 'granted      ', denied: 'DENIED       ', not_asked: 'not asked yet', not_granted: 'NOT GRANTED  ', unknown: 'cannot tell  ' };
  for (const r of s.rows) L.push(`  ${mark[r.state]}  ${r.label}${r.note ? `  — ${r.note}` : r.state === 'not_granted' ? '  — denied or never asked (macOS does not say which without Full Disk Access)' : ''}`);
  if (s.probe_error) L.push(`  (the silent check failed: ${s.probe_error})`);
  const bad = s.rows.filter((r) => r.state !== 'granted' && r.state !== 'unknown');
  const unsure = s.rows.filter((r) => r.state === 'unknown');
  if (bad.length) L.push(`${bad.length} not granted: run \`${SETUP_COMMAND}\` once at the keyboard.`);
  if (unsure.length) L.push(`${unsure.length} cannot be told right now (see the note on the row; for Automation start the target app and check again).`);
  if (!bad.length && !unsure.length) L.push('everything the tool needs is granted: no dialog will appear.');
  return L.join('\n');
}

// ── the dialog watchdog ────────────────────────────────────────────────────────────────────────────────────────────────────
/** On-screen windows owned by these processes are system permission / authentication dialogs (verify names with `nexus-desktop doctor --dialogs` on each macOS version). */
export const SYSTEM_DIALOG_PROCS = /^(UserNotificationCenter|universalAccessAuthWarn|SecurityAgent|CoreServicesUIAgent|ScreenCaptureApprovals)$/;
export interface SysDialog { proc: string; pid?: number; title: string; text: string }
/** Parse the watchdog JXA output ([{proc,pid,title,text}]) and keep system dialogs only. Pure. */
export function parseDialogRows(stdout: string): SysDialog[] {
  let rows: any; try { rows = JSON.parse(stdout.trim().split('\n').pop() ?? '[]'); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>(); const out: SysDialog[] = [];
  for (const r of rows) {
    const proc = String(r?.proc ?? ''); if (!SYSTEM_DIALOG_PROCS.test(proc)) continue;
    const d: SysDialog = { proc, ...(Number.isFinite(r?.pid) ? { pid: Number(r.pid) } : {}), title: String(r?.title ?? '').slice(0, 120), text: String(r?.text ?? '').replace(/\s+/g, ' ').slice(0, 240) };
    const k = `${d.proc}|${d.title}|${d.text}`; if (seen.has(k)) continue; seen.add(k); out.push(d);
  }
  return out;
}
export function describeDialogs(ds: SysDialog[]): string {
  return ds.map((d) => `${d.proc}${d.title ? ` — "${d.title}"` : ''}${d.text ? ` — ${d.text}` : ' — (text not readable)'}`).join('; ');
}
/** The result text when a permission dialog is open. The tool never answers it. */
export function dialogMessage(ds: SysDialog[], acted: boolean): string {
  return `a macOS permission dialog is open: ${describeDialogs(ds)}. The tool never clicks Allow or Deny. ${acted ? 'Nothing was done' : 'Ask the person at the Mac to answer it'}; once it is closed, retry. To grant permissions on purpose, run \`${SETUP_COMMAND}\` at the keyboard.`;
}
/** Lists on-screen windows owned by the system dialog processes (no Apple Event; AX is used only to READ the text when Accessibility is granted). Needs a Mac check. */
export const DIALOGS_JXA = `ObjC.import('CoreGraphics'); ObjC.import('ApplicationServices'); ObjC.import('Foundation');
var NAMES = /^(UserNotificationCenter|universalAccessAuthWarn|SecurityAgent|CoreServicesUIAgent|ScreenCaptureApprovals)$/;
function axv(el, a) { try { var r = Ref(); var e = $.AXUIElementCopyAttributeValue(el, a, r); return e === 0 ? r[0] : null; } catch (x) { return null; } }
function sv(v) { try { return v === null || v === undefined ? '' : String(ObjC.unwrap(v)); } catch (x) { return ''; } }
function texts(el, d, acc) { if (d > 5 || acc.length >= 3) return; var ch = axv(el, 'AXChildren'); if (!ch) return; var n = ch.count;
  for (var i = 0; i < n && acc.length < 3; i++) { var c = ch.objectAtIndex(i); if (sv(axv(c, 'AXRole')) === 'AXStaticText') { var v = sv(axv(c, 'AXValue')); if (v) acc.push(v); } else texts(c, d + 1, acc); } }
function run(argv) { var all = argv[0] === 'all', list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) || [], out = [], done = {};
  for (var i = 0; i < list.length; i++) { var w = list[i], n = w.kCGWindowOwnerName || ''; if (!all && !NAMES.test(n)) continue;
    var row = { proc: n, pid: w.kCGWindowOwnerPID, title: w.kCGWindowName || '', text: '', layer: w.kCGWindowLayer };
    if (NAMES.test(n) && !done[w.kCGWindowOwnerPID]) { done[w.kCGWindowOwnerPID] = 1; try { var app = $.AXUIElementCreateApplication(w.kCGWindowOwnerPID), wins = axv(app, 'AXWindows');
      if (wins && wins.count) { var win = wins.objectAtIndex(0); if (!row.title) row.title = sv(axv(win, 'AXTitle')); var acc = []; texts(win, 0, acc); row.text = acc.join(' '); } } catch (e) {} }
    out.push(row); }
  return JSON.stringify(out); }`;

/** The real dialog check (macOS). Never throws: [] when it cannot look. */
export function macDialogCheck(exec: ExecFn = defaultExec): () => Promise<SysDialog[]> {
  return async () => { try { const r = await exec('osascript', ['-l', 'JavaScript', '-e', DIALOGS_JXA, 'system'], { timeoutMs: 6000 }); return r.code === 0 ? parseDialogRows(r.stdout) : []; } catch { return []; } };
}
/** Test / fixture simulation on X11: windows whose title matches NEXUS_DESKTOP_SIMULATE_SYSTEM_DIALOG (a regex) count as a system dialog. */
export function simulatedDialogRows(windows: Array<{ app: string; title: string }>, env: Record<string, string | undefined> = process.env): SysDialog[] {
  const re = env.NEXUS_DESKTOP_SIMULATE_SYSTEM_DIALOG; if (!re) return [];
  let rx: RegExp; try { rx = new RegExp(re, 'i'); } catch { return []; }
  return windows.filter((w) => rx.test(w.title)).map((w) => ({ proc: 'UserNotificationCenter', title: w.title, text: '(simulated system dialog)' }));
}

// ── screenshot save: the allow-list ─────────────────────────────────────────────────────────────────────────────────────────
/** Directories a screenshot may be written to: <home>/screenshots always, plus NEXUS_DESKTOP_SAVE_DIRS (':'-separated). */
export function saveDirs(home: string, env: Record<string, string | undefined> = process.env): string[] {
  return [path.join(home, 'screenshots'), ...String(env.NEXUS_DESKTOP_SAVE_DIRS ?? '').split(path.delimiter).filter(Boolean).map((d) => path.resolve(d))];
}
/** Resolve a `save` / `path` request to a file under an allowed directory, or throw with the reason. Pure apart from reading the clock. */
export function resolveSavePath(req: string | true, home: string, env: Record<string, string | undefined> = process.env, nowMs: number = Date.now(), seq = 0): string {
  const dirs = saveDirs(home, env);
  const auto = `desktop-${new Date(nowMs).toISOString().replace(/[:.]/g, '-')}${seq ? `-${seq}` : ''}.png`;
  const want = req === true ? auto : String(req).trim();
  if (!want) throw new Error('save: empty path');
  if (/\0/.test(want)) throw new Error('save: invalid path');
  const full = path.isAbsolute(want) ? path.resolve(want) : path.resolve(dirs[0], want);
  if (!/\.png$/i.test(full)) throw new Error('save: the file name must end in .png');
  const ok = dirs.some((d) => full === d || full.startsWith(d + path.sep));
  if (!ok) throw new Error(`save: "${path.basename(full)}" is outside the allowed folders (${dirs.map((d) => path.basename(d) === 'screenshots' ? `<home>/screenshots` : d).join(', ')}); NEXUS_DESKTOP_SAVE_DIRS adds more`);
  return full;
}

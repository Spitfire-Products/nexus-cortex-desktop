// desktop.ts — the `desktop` tool: see and drive a WHOLE DISPLAY with mouse + keyboard (DESKTOP_SCOPE_PLAN.md, phases 1 + 3).
// Local package only (never the hosted Worker). OFF unless NEXUS_BROWSER_DESKTOP is set:
//   virtual → a Linux X display that is not the user's (default :99, the sandbox's Xvfb; or NEXUS_BROWSER_DESKTOP_DISPLAY)
//   real    → the user's own screen: macOS (screencapture + CGEvent/cliclick + System Events) or Linux X11 ($DISPLAY)
// Actions use Anthropic computer-use names. Coordinates are in SCREENSHOT pixels (the screenshot is scaled to fit
// NEXUS_BROWSER_DESKTOP_MAX_WIDTH, default 1280); the tool maps them to screen points.
// Safety: a stop file (<home>/DESKTOP_STOP) halts every action; in real mode, parking the cursor on the FAILSAFE SPOT trips it
// (macOS: middle of the top edge — Hot Corners may hold all four corners; Linux: top-left; NEXUS_BROWSER_DESKTOP_FAILSAFE overrides; `info` reports it); `launch` runs allow-listed apps only; every action is appended to desktop-actions.log
// (typed text is logged by LENGTH only — it can hold secrets).
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { runOsa, runShortcuts, type Exec } from './native-mac.js';
import { AX, SETUP_COMMAND, SR, SYSTEM_EVENTS, WINDOWS_NOT_PERMITTED, autoReq, automationTargetsFromSource, canonicalAppName, createPermissionPolicy, detectHostApp, dialogMessage, isUnattended, macDialogCheck, macProbe, permKey, readRecord,
  requirementsForAction, requirementsForScript, resolveSavePath, saveDirs, simulatedDialogRows, windowsRefusalText, type HostApp, type PermProbe, type PermReq, type PermissionPolicy, type SysDialog } from './permissions.js';
import type { DesktopBackend, Corner, TypeOpts } from './backend.js';
import { type AxEl, type AxTree, type DeskWin, type DeskFocus, type DeskState, type DeskEvent, type Pt, type Region, type StackWin, type WindowStack, mergeLight, isDialogWin, diffState } from './observe.js';
import { MIN_DOCUMENT_H, MIN_DOCUMENT_W, MIN_ORDINARY_PX, appMatches, evaluatePreflight, explainFront, idKindFor, notChecked, pickFront, pickOwner, preflightEnabled, stackCtxToPx, stackToPx, summarizePreflight, tagId, titleHash, parseMacWindowStack, type Bind, type OwnerWin, type PreflightOut } from './preflight.js';
import { adaptiveSettle, settleConfig, waitForChange, type SettleIO } from './settle.js';
import { compileProgram, runProgram, humanLabel, type Frame, type ProgramIO, type RunReport, type Step } from './program.js';
import { AxWindowsError, JXA_WINDOWS_SYSTEM_EVENTS, describeWindowProblems, listFromSystemEvents, listWindowsAx, readAxListing, windowListProblems, type AxRead } from './axwindows.js';
import { fromRequest } from './act.js';
import { windowsBackend } from './backends/windows.js';
import { nativeCoreBackend, nativeCoreLever, type CaptureCall, type NativeCoreBackend, type NativeCoreClient, type ScriptWindow, type SheetAsk, CORE_STALE_REF } from './backends/native-core.js';
import { CORE_REASONS, CORE_UNKNOWN_OUTCOME, CoreRefusal, coreKeys, isPrintableKey } from './backends/native-core-protocol.js';
import { RunawayGuard, createsWindow, parseWindowRows, newWindows, readLedger, writeLedger, appendLedger, openLedgerRows, defaultSharedStop, stopFileActive, registerServer, type WinRowInfo } from './guards.js';
import type { Region4 } from './desktop-script.js';
import { own } from './own.js';
import { closest, hotkeyFor, hotkeyCatalog, comboToKeyEquivalent, keyEquivalentTitle, parseKeyEquivalents, parseLine, substitute, MACRO_NAME, type HotkeyPlatform, validateScript, formatValidateReport, parseMenuList } from './desktop-script.js';

type Mode = 'virtual' | 'real';
const VERSION = '0.16.6';
/** The version of the code in THIS process (0.12.2: exported for the `--version` flag and tests). */
export const DESKTOP_VERSION = VERSION;
/** 0.12.2: the version in the package.json on disk next to the running code, re-read at every call (null = unreadable). A long-lived MCP server keeps
 *  running the code it loaded; after an upgrade this differs from VERSION until the server is reconnected. */
export function readInstalledVersion(file?: string): string | null {
  try { const f = file ?? fileURLToPath(new URL('../package.json', import.meta.url)); const v = JSON.parse(fs.readFileSync(f, 'utf8'))?.version; return typeof v === 'string' ? v : null; } catch { return null; }
}
const semverGt = (a: string, b: string) => { const x = a.split(/[.-]/).map(Number), y = b.split(/[.-]/).map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
type Shot = { png: Buffer; width: number; height: number };

export type { DesktopBackend, Corner, TypeOpts } from './backend.js';
export { CAPABILITY_TABLE, CAPABILITIES } from './backend.js';
export type { AxEl, AxTree, DeskWin, DeskFocus, DeskState, DeskEvent, DesktopState, StateDelta, DialogInfo, BlockedState, Region } from './observe.js';
export { mergeLight, isDialogWin, diffState, stateDelta, toDesktopState, regionId } from './observe.js';
const q = (s?: string) => JSON.stringify(String(s ?? '').slice(0, 70));
export function fmtEvent(e: DeskEvent & { seq?: number; ts?: string }): string {
  const t = e.ts ? new Date(e.ts).toTimeString().slice(0, 8) + ' ' : '';
  const s = e.src === 'host' ? '' : `${e.src}:`;
  const body = e.type === 'app_activated' ? `${e.app} (from ${e.from || '-'})${e.title ? ` ${q(e.title)}` : ''}`
    : e.type === 'window_opened' ? `${e.app} ${q(e.title)}${e.dialog ? ' [dialog]' : ''}`
    : e.type === 'window_closed' ? `${e.app} ${q(e.title)}`
    : e.type === 'window_focused' ? `${e.app} ${q(e.title)} (from ${q(e.from)})`
    : e.type === 'window_retitled' ? `${e.app} ${q(e.from)} -> ${q(e.to)}`
    : e.type === 'focus_changed' ? `${e.app} ${e.role} ${q(e.title)}${e.chars != null ? ` (${e.chars} chars)` : ''}`
    : e.type === 'value_changed' ? `${e.app} ${e.role} ${q(e.title)} -> ${e.chars ?? '?'} chars`
    : e.path ? e.path : [e.app, e.note].filter(Boolean).join(' ');
  return `${e.seq != null ? `#${e.seq} ` : ''}${t}${s}${e.type} ${body}`.trim();
}
/** Roles an agent can act on (nexus-sense "isInteractive" parity). */
export const AX_INTERACTIVE = new Set(['AXButton', 'AXCheckBox', 'AXRadioButton', 'AXTextField', 'AXTextArea', 'AXSecureTextField', 'AXSearchField',
  'AXPopUpButton', 'AXComboBox', 'AXMenuButton', 'AXSlider', 'AXIncrementor', 'AXLink', 'AXTab', 'AXDisclosureTriangle', 'AXColorWell', 'AXDateField',
  'AXSegmentedControl', 'AXRow', 'AXCell', 'AXMenuItem']);
/** 0.5.4 (field, Win7 guest): MSAA-bridged Win32 controls report UIA role 'Pane' while ClassName tells the truth — the interactive filter
 *  also matches by window class (plain Win32 + WinForms-wrapped names). */
export const GUEST_INTERACTIVE_CLASS = /^(?:WindowsForms10\.)?(?:Edit|Button|ComboBox|ComboBoxEx32|ComboLBox|ListBox|SysListView32|SysTreeView32|SysDateTimePick32|SysMonthCal32|SysTabControl32|SysLink|RichEdit\w*|msctls_\w+)(?:\.|$)/i;
export const GUEST_INTERACTIVE_ROLES = new Set(['Button', 'CheckBox', 'RadioButton', 'Edit', 'ComboBox', 'List', 'ListItem', 'MenuItem', 'Hyperlink', 'Tab', 'TabItem',
  'Spinner', 'Slider', 'TreeItem', 'DataItem', 'SplitButton', 'Calendar', 'MenuBar', 'Menu']);
export const guestInteractive = (el: { r?: string; cls?: string }) => GUEST_INTERACTIVE_ROLES.has(String(el.r)) || GUEST_INTERACTIVE_CLASS.test(String(el.cls ?? ''));
/** Row role label: a Pane shows its class (Pane[Edit]) — on Win7 that is the only truthful type. */
export const guestRole = (el: { r?: string; cls?: string }) => `${el.r}${el.r === 'Pane' && el.cls ? `[${el.cls}]` : ''}`;
export type FailsafeSpot = Corner | 'top' | 'bottom';

const run = (cmd: string, args: string[], env?: NodeJS.ProcessEnv, input?: string, timeoutMs = 30_000) =>
  new Promise<Buffer>((resolve, reject) => {
    const child = execFile(cmd, args, { env: env ?? process.env, encoding: 'buffer', maxBuffer: 64 << 20, timeout: timeoutMs },
      // 0.6.1 (field): the message used to embed `-e <the whole JXA script>` BEFORE stderr, so the real error was cut off — args are
      // abbreviated now, stderr comes first-class, and a timeout says so
      (err, stdout, stderr) => {
        if (!err) return resolve(stdout);
        const a = args.slice(0, 3).map(x => (x.length > 40 ? `${x.slice(0, 37)}...` : x)).join(' ');
        const why = (err as any).killed || (err as any).signal === 'SIGTERM' ? `timed out after ${Math.round(timeoutMs / 1000)} s` : '';
        reject(new Error(`${cmd} ${a}: ${[why, String(stderr || '').trim() || (why ? '' : err.message)].filter(Boolean).join(' — ').slice(0, 600)}`));
      });
    if (input !== undefined) { child.stdin?.end(input); }
  });
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const onPath = (bin: string) => (process.env.PATH ?? '').split(path.delimiter).some(d => { try { fs.accessSync(path.join(d, bin), fs.constants.X_OK); return true; } catch { return false; } });

// ── key names → per-platform form ────────────────────────────────────────────────────────────────────────────────────────
// Accepts xdotool/Anthropic style: "Return", "ctrl+a", "cmd+space", "shift+Tab", "Escape", "F5", "Page_Down", "super+l".
const MOD_ALIASES: Record<string, string> = { cmd: 'cmd', command: 'cmd', super: 'cmd', meta: 'cmd', win: 'cmd', ctrl: 'ctrl', control: 'ctrl',
  alt: 'alt', option: 'alt', opt: 'alt', shift: 'shift', fn: 'fn' };
export function parseCombo(combo: string): { mods: string[]; key: string } {
  const parts = combo.trim().split('+').map(s => s.trim()).filter(Boolean);
  const key = parts.pop() ?? '';
  const mods = parts.map(m => own(MOD_ALIASES, m.toLowerCase()) ?? m.toLowerCase());
  return { mods, key };
}
// macOS virtual key codes for named keys (Events.h kVK_*).
const MAC_KEYCODES: Record<string, number> = { return: 36, enter: 36, kp_enter: 76, tab: 48, space: 49, backspace: 51, delete: 51, escape: 53, esc: 53,
  forwarddelete: 117, home: 115, end: 119, page_up: 116, pageup: 116, prior: 116, page_down: 121, pagedown: 121, next: 121,
  left: 123, right: 124, down: 125, up: 126, f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97, f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111 };
export function macKeyScript(combo: string): string {
  const { mods, key } = parseCombo(combo);
  const using = mods.filter(m => m !== 'fn').map(m => own<string>({ cmd: 'command down', ctrl: 'control down', alt: 'option down', shift: 'shift down' }, m)).filter(Boolean);
  const u = using.length ? ` using {${using.join(', ')}}` : '';
  const code = own(MAC_KEYCODES, key.toLowerCase().replace(/[\s-]/g, '_')) ?? own(MAC_KEYCODES, key.toLowerCase().replace(/[\s_-]/g, ''));
  if (code !== undefined) return `tell application "System Events" to key code ${code}${u}`;
  if ([...key].length !== 1) throw new Error(`unknown key "${key}" (use a single character or a named key: Return, Tab, Escape, Up, F5, Page_Down …)`);
  return `tell application "System Events" to keystroke ${asLiteral(key)}${u}`;
}
export function xdoKey(combo: string): string {
  const { mods, key } = parseCombo(combo);
  const xm = mods.map(m => own<string>({ cmd: 'super', ctrl: 'ctrl', alt: 'alt', shift: 'shift' }, m) ?? m);
  const named: Record<string, string> = { enter: 'Return', return: 'Return', esc: 'Escape', escape: 'Escape', backspace: 'BackSpace', delete: 'Delete',
    pageup: 'Page_Up', page_up: 'Page_Up', pagedown: 'Page_Down', page_down: 'Page_Down', space: 'space', tab: 'Tab', up: 'Up', down: 'Down', left: 'Left', right: 'Right' };
  return [...xm, own(named, key.toLowerCase()) ?? key].join('+');
}
/** AppleScript string literal (quotes + backslashes escaped; newlines become `return`). */
export function asLiteral(s: string): string {
  return s.split('\n').map(l => `"${l.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(' & return & ');
}

/** X11 window titles via `xdotool getwindowname` come back double-encoded (UTF-8 bytes read as cp1252/latin1, then re-encoded): "—" → "â€”".
 *  Reverse that when the result decodes cleanly (0.2.5; found by test/field-desktop.mjs). Plain ASCII / already-correct text is returned as is. */
const CP1252: Record<string, number> = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c,
  'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
/** zoom region: [x1, y1, x2, y2] | {x1, y1, x2, y2} | {x, y, width|w, height|h} → [x1, y1, x2, y2] (0.2.10: callers reach for the object form). */
export function normRegion(r: any): [number, number, number, number] | null {
  if (Array.isArray(r) && r.length === 4 && r.every(Number.isFinite)) return r as [number, number, number, number];
  if (r && typeof r === 'object') {
    if ([r.x1, r.y1, r.x2, r.y2].every(Number.isFinite)) return [r.x1, r.y1, r.x2, r.y2];
    const w = r.width ?? r.w, h = r.height ?? r.h;
    if ([r.x, r.y, w, h].every(Number.isFinite)) return [r.x, r.y, r.x + w, r.y + h];
  }
  return null;
}
export function fixMojibake(t: string): string {
  if (!/[\u00c2-\u00f4][\u0080-\u00bf\u0152-\u0192\u02c6-\u02dc\u2013-\u203a\u20ac\u2122]/.test(t)) return t;
  const bytes: number[] = [];
  for (const ch of t) { const c = ch.codePointAt(0)!; if (c < 0x100) bytes.push(c); else if (CP1252[ch] !== undefined) bytes.push(CP1252[ch]); else return t; }
  const out = Buffer.from(bytes).toString('utf8');
  return out.includes('\ufffd') ? t : out;
}

// ── 0.14: cheap screen hash (X11). `xwd -root` dumps the raw framebuffer in ~20 ms (the PNG route costs 100-250 ms: ImageMagick start + resize + encode).
/** Parse an xwd dump (25 big-endian CARD32 header fields, window name, colour map, then rows) and hash the pixel rows, optionally of one region only. Pure; exported for tests. */
export function xwdHash(buf: Buffer, region?: [number, number, number, number]): string {
  if (buf.length < 100) throw new Error('xwd: dump too short');
  const rd = (i: number) => buf.readUInt32BE(i * 4);
  const headerSize = rd(0), version = rd(1), width = rd(4), height = rd(5), bpp = rd(11), bpl = rd(12), ncolors = rd(19);
  if (version !== 7 || headerSize < 100 || !(bpp >= 8) || !(bpl > 0) || !(width > 0) || !(height > 0)) throw new Error(`xwd: unexpected header (version ${version}, bpp ${bpp})`);
  const off = headerSize + ncolors * 12, bytes = bpp / 8, h = createHash('md5');
  if (buf.length < off + bpl * height) throw new Error('xwd: truncated pixel data');
  if (!region) { h.update(buf.subarray(off, off + bpl * height)); return `${width}x${height}:${h.digest('hex')}`; }
  const x1 = Math.max(0, Math.min(width, Math.round(region[0]))), y1 = Math.max(0, Math.min(height, Math.round(region[1])));
  const x2 = Math.max(x1, Math.min(width, Math.round(region[2]))), y2 = Math.max(y1, Math.min(height, Math.round(region[3])));
  for (let y = y1; y < y2; y++) h.update(buf.subarray(off + y * bpl + x1 * bytes, off + y * bpl + x2 * bytes));
  return `${x2 - x1}x${y2 - y1}:${h.digest('hex')}`;
}
/** 0.14: X11 typing delay. Default 2 ms/char (xdotool's floor was 12: 12 ms/char = 520 ms for 40 chars, 2 ms = 107 ms); VM / Wine / remote-desktop windows keep 12.
 *  Levers: NEXUS_DESKTOP_X11_TYPE_DELAY_MS (default 2; set 12 for the old behaviour everywhere), NEXUS_DESKTOP_X11_TYPE_DELAY_SLOW_MS (12), NEXUS_DESKTOP_X11_SLOW_APPS
 *  (regex on the active window's WM_CLASS), NEXUS_DESKTOP_TYPE_DELAY_APPS ("class=ms,class=ms" per-app overrides), NEXUS_DESKTOP_X11_TYPE_PROBE=0 (never read the class). A per-call char_delay_ms always wins. */
export const X11_SLOW_APPS_DEFAULT = 'wine|vbox|virtualbox|vmware|qemu|parallels|xephyr|xnest|xvnc|vncviewer|rdesktop|freerdp|remmina|spice|virt-viewer';
export function x11TypeDelay(env: Record<string, string | undefined>, wmClass: string | null, explicit?: number): number {
  const clamp = (n: number) => Math.max(1, Math.min(500, Math.round(n)));
  if (explicit !== undefined && Number.isFinite(explicit)) return clamp(explicit);
  const base = Number(env.NEXUS_DESKTOP_X11_TYPE_DELAY_MS ?? 2), slow = Number(env.NEXUS_DESKTOP_X11_TYPE_DELAY_SLOW_MS ?? 12);
  const b = Number.isFinite(base) ? base : 2;
  if (wmClass) {
    for (const part of String(env.NEXUS_DESKTOP_TYPE_DELAY_APPS ?? '').split(',')) { const [k, v] = part.split('=').map(x => x?.trim()); if (k && Number.isFinite(Number(v)) && wmClass.toLowerCase().includes(k.toLowerCase())) return clamp(Number(v)); }
    try { if (new RegExp(env.NEXUS_DESKTOP_X11_SLOW_APPS ?? X11_SLOW_APPS_DEFAULT, 'i').test(wmClass)) return clamp(Number.isFinite(slow) ? Math.max(slow, b) : 12); } catch { /* bad regex: ignore */ }
  }
  return clamp(b);
}

// ── Linux X11 (virtual Xvfb or the user's DISPLAY): xdotool + ImageMagick ────────────────────────────────────────────────────
export function x11Backend(display: string, apps: string[]): DesktopBackend {
  const env = { ...process.env, DISPLAY: display };
  const xdo = (...a: string[]) => run('xdotool', a, env);
  const btn = (b: string) => (b === 'right' ? '3' : b === 'middle' ? '2' : '1');
  const activeId = async (known?: string[]): Promise<string> => {
    const a = String(await xdo('getactivewindow').catch(() => xdo('getwindowfocus')).catch(() => Buffer.from(''))).trim();
    if (/^\d+$/.test(a) && (!known || known.includes(a))) return a;
    const m = /WINDOW=(\d+)/.exec(String(await xdo('getmouselocation', '--shell').catch(() => Buffer.from(''))));
    if (m && (!known || known.includes(m[1]))) return m[1];
    return !known && /^\d+$/.test(a) ? a : (!known && m ? m[1] : '');
  };
  return {
    name: `x11 ${display}`,
    async size() { const [w, h] = String(await xdo('getdisplaygeometry')).trim().split(/\s+/).map(Number); return { w, h }; },
    async capture(w, h, region) {
      const crop = region ? ['-crop', `${region[2] - region[0]}x${region[3] - region[1]}+${region[0]}+${region[1]}`, '+repage'] : [];
      return run('import', ['-silent', '-window', 'root', ...crop, '-resize', `${w}x${h}!`, 'png:-'], env);
    },
    // 0.14: raw framebuffer hash (xwd), no PNG encode. NEXUS_DESKTOP_HASH=legacy (or no xwd on PATH) = the old capture(64,40)-based signature.
    async hash(region) {
      if (/^legacy$/i.test(process.env.NEXUS_DESKTOP_HASH ?? '') || !onPath('xwd')) {
        const crop = region ? ['-crop', `${region[2] - region[0]}x${region[3] - region[1]}+${region[0]}+${region[1]}`, '+repage'] : [];
        return createHash('md5').update(await run('import', ['-silent', '-window', 'root', ...crop, '-resize', '480x300!', '-depth', '8', 'rgb:-'], env)).digest('hex');
      }
      return xwdHash(await run('xwd', ['-root', '-silent'], env), region);
    },
    async frontSig() { return String(await xdo('getactivewindow').catch(() => xdo('getwindowfocus')).catch(() => Buffer.from(''))).trim(); },
    async move(p) { await xdo('mousemove', '--sync', String(p.x), String(p.y)); },
    async click(p, b, n) { await xdo('mousemove', '--sync', String(p.x), String(p.y), 'click', '--repeat', String(n), '--delay', '90', btn(b)); },
    async drag(a, b) {
      await xdo('mousemove', '--sync', String(a.x), String(a.y), 'mousedown', '1');
      await sleep(80); await xdo('mousemove', '--sync', String(b.x), String(b.y)); await sleep(80); await xdo('mouseup', '1');
    },
    async scroll(p, dir, amount) {
      const b = { up: '4', down: '5', left: '6', right: '7' }[dir];
      await xdo('mousemove', '--sync', String(p.x), String(p.y), 'click', '--repeat', String(Math.max(1, amount)), '--delay', '40', b);
    },
    async type(text, opts) {
      if (opts?.via === 'paste') throw new Error('type_via "paste" is not supported on X11 yet (needs xclip); use keys with char_delay_ms');
      // 0.14: the delay comes from x11TypeDelay (default 2 ms; 12 for VM / Wine windows; per-call char_delay_ms wins)
      let cls: string | null = null;
      if (opts?.charDelayMs === undefined && process.env.NEXUS_DESKTOP_X11_TYPE_PROBE !== '0')
        cls = String(await xdo('getactivewindow', 'getwindowclassname').catch(() => xdo('getwindowfocus', 'getwindowclassname')).catch(() => Buffer.from(''))).trim() || null;
      await xdo('type', '--delay', String(x11TypeDelay(process.env, cls, opts?.charDelayMs)), '--', text);
    },
    async key(combo) { await xdo('key', '--clearmodifiers', ...combo.trim().split(/\s+/).map(xdoKey)); },
    async cursor() { const o = String(await xdo('getmouselocation', '--shell')); return { x: Number(/X=(\d+)/.exec(o)?.[1]), y: Number(/Y=(\d+)/.exec(o)?.[1]) }; },
    async launch(app) {
      if (!apps.includes(app)) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(', ')}); set NEXUS_BROWSER_DESKTOP_APPS to change it`);
      // a program that is not there is reported by an 'error' EVENT: without a listener it ends the whole server
      await new Promise<void>((done, refuse) => {
        const c = spawn(app, [], { env, detached: true, stdio: 'ignore' });
        c.on('error', (e: any) => refuse(new Error(e?.code === 'ENOENT' ? `"${app}" is not installed on this computer (no program of that name was found): nothing was started` : `"${app}" could not be started (${e?.code ?? 'error'}): nothing was started`)));
        c.once('spawn', () => { c.unref(); done(); });
      });
    },
    async windows() {
      const ids = String(await xdo('search', '--onlyvisible', '--name', '.').catch(() => Buffer.from(''))).trim().split('\n').filter(Boolean);
      const rows: string[] = [];
      for (const id of ids.slice(0, 60)) {
        const name = fixMojibake(String(await xdo('getwindowname', id).catch(() => Buffer.from('?'))).trim());
        const g = String(await xdo('getwindowgeometry', '--shell', id).catch(() => Buffer.from('')));
        const v = (k: string) => /\d+/.exec(new RegExp(`${k}=(\\d+)`).exec(g)?.[0] ?? '')?.[0] ?? '?';
        rows.push(`${id}\t${name}\t${v('X')},${v('Y')} ${v('WIDTH')}x${v('HEIGHT')}`);
      }
      return rows.join('\n') || '(no visible windows)';
    },
    // rc2: the window input goes to. A window manager gives `getactivewindow`; on a display without one (the test fixtures, a bare Xvfb) the keyboard follows the pointer, so the window
    // under the pointer is the front window. Only a window in `known` (the named, visible ones) is accepted when a list is given.
    async frontFrame() {
      const id = await activeId(); if (!id) return null;
      const g = String(await xdo('getwindowgeometry', '--shell', id).catch(() => Buffer.from('')));
      const v = (k: string) => Number(new RegExp(`${k}=(-?\\d+)`).exec(g)?.[1]);
      const x = v('X'), y = v('Y'), w = v('WIDTH'), h = v('HEIGHT');
      return [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0 ? [x, y, x + w, y + h] as [number, number, number, number] : null;
    },
    async state(_o?: { full?: boolean; timeoutMs?: number }) {   // 0.6: window ids as identity (always full: xdotool is cheap); app = the owning process (/proc/<pid>/comm); no focused-element detail (AT-SPI not wired)
      const ids = String(await xdo('search', '--onlyvisible', '--name', '.').catch(() => Buffer.from(''))).trim().split('\n').filter(Boolean).slice(0, 40);
      const comm = (pid: string) => { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return '?'; } };
      const windows: DeskWin[] = [];
      for (const id of ids) {
        const title = fixMojibake(String(await xdo('getwindowname', id).catch(() => Buffer.from(''))).trim());
        const pid = String(await xdo('getwindowpid', id).catch(() => Buffer.from(''))).trim();
        windows.push({ id, app: /^\d+$/.test(pid) ? comm(pid) : '?', title, ...(/^\d+$/.test(pid) ? { pid: Number(pid) } : {}) });
      }
      const act = await activeId(ids);
      const fw = windows.find(w => w.id === act);
      return { app: fw?.app ?? '', window: fw?.title ?? '', ...(fw?.id ? { frontId: fw.id } : {}), windows, apps: [...new Set(windows.map(w => w.app))], focus: null };
    },
    // 0.15 STATE-BOUND ACTIONS: the visible named windows in STACKING order, FRONT first, read WITHOUT touching the pointer. `xdotool search` walks the X tree bottom to top, so its order IS the
    // stacking order (checked on a bare Xvfb and under a window manager); the frames come from the same process (`getwindowgeometry --shell %@`). The process id is read for the ids asked
    // for (one more spawn per window otherwise). A named window nested inside another is listed like a top-level one (xdotool cannot say which is which): apps that name their child windows show up.
    async windowStack(o) {
      const raw = String(await xdo('search', '--onlyvisible', '--name', '.', 'getwindowgeometry', '--shell', '%@').catch((e: any) => { if (/xdo instance|display/i.test(String(e?.message))) throw e; return Buffer.from(''); }));   // no match = exit 1 and no output = an empty stack; a dead display is an error
      const out: StackWin[] = [];
      for (const blk of raw.split(/(?=^WINDOW=)/m)) {
        const v = (k: string) => Number(new RegExp(`^${k}=(-?\\d+)`, 'm').exec(blk)?.[1]);
        const id = /^WINDOW=(\d+)/m.exec(blk)?.[1]; const x = v('X'), y = v('Y'), w = v('WIDTH'), h = v('HEIGHT');
        if (id && [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) out.push({ id, app: '', x, y, w, h });
      }
      for (const id of o?.pidFor ?? []) { const w = out.find(r => r.id === id); if (!w) continue; const pid = String(await xdo('getwindowpid', id).catch(() => Buffer.from(''))).trim(); if (/^\d+$/.test(pid)) w.pid = Number(pid); }
      return out.reverse().slice(0, 200);
    },
    // rc2: close ONE window by id, asking it to quit first (WM_DELETE_WINDOW), destroying it only if it is still there. Never saves anything.
    async closeWindow(w) {
      if (!w.id || !/^\d+$/.test(w.id)) throw new Error('closeWindow needs a window id on X11');
      const wid = w.id; await xdo('windowquit', wid).catch(() => xdo('windowclose', wid));
      // give the program up to 4 s to honour the polite close (a browser animates it); only then destroy the window, which also ends a client that does not expect it
      for (let i = 0; i < 20; i++) { await sleep(200); if (!(await xdo('getwindowname', wid).then(() => true, () => false))) return; }
      await xdo('windowclose', wid).catch(() => undefined);
    },
    async focus(target, opts) {
      const want = opts?.title || target;   // 0.13: a title picks the window; without one the target is an id or a name as before
      const id = /^\d+$/.test(want) ? want : String(await xdo('search', '--onlyvisible', '--name', want)).trim().split('\n')[0];
      if (!id) throw new Error(`no visible window matches "${want}"`);
      await xdo('windowactivate', '--sync', id).catch(() => xdo('windowfocus', '--sync', id));
    },
    async systemDialogs() {   // fixtures only: there is no permission dialog on X11 — NEXUS_DESKTOP_SIMULATE_SYSTEM_DIALOG=<title regex> makes a matching window count as one
      if (!process.env.NEXUS_DESKTOP_SIMULATE_SYSTEM_DIALOG) return [];
      const rows = String(await this.windows()).split('\n').map((l) => l.split('\t')).filter((c) => c.length >= 2).map((c) => ({ app: 'x11', title: c[1] }));
      return simulatedDialogRows(rows);
    },
  };
}

// ── macOS (real desktop): screencapture + sips; mouse via cliclick when installed, else JXA CoreGraphics events; keys/text via
//    System Events. Needs the hosting app (Terminal / iTerm / the agent) granted Screen Recording + Accessibility in System Settings.
const JXA = `ObjC.import('CoreGraphics'); ObjC.import('AppKit');
function post(t, x, y, b, n) { var e = $.CGEventCreateMouseEvent(null, t, $.CGPointMake(x, y), b); if (n) $.CGEventSetIntegerValueField(e, 1, n); $.CGEventPost(0, e); }
function run(argv) {
  var op = argv[0], a = argv.slice(1).map(Number);
  if (op === 'perms') { ObjC.import('ApplicationServices'); var ax = $.AXIsProcessTrusted(); var sr = 2; try { ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]); sr = $.CGPreflightScreenCaptureAccess() ? 1 : 0; } catch (e) { sr = 2; } return (ax ? 1 : 0) + ' ' + sr; }
  if (op === 'size') { var f = $.NSScreen.mainScreen.frame; return f.size.width + ' ' + f.size.height; }
  if (op === 'cursor') { var p = $.CGEventGetLocation($.CGEventCreate(null)); return Math.round(p.x) + ' ' + Math.round(p.y); }
  if (op === 'move') { post(5, a[0], a[1], 0, 0); return 'ok'; }
  if (op === 'click') { var dn = {0: 1, 1: 3, 2: 25}[a[2]], up = {0: 2, 1: 4, 2: 26}[a[2]];
    post(5, a[0], a[1], a[2], 0); for (var i = 1; i <= a[3]; i++) { post(dn, a[0], a[1], a[2], i); post(up, a[0], a[1], a[2], i); delay(0.06); } return 'ok'; }
  if (op === 'drag') { post(5, a[0], a[1], 0, 0); post(1, a[0], a[1], 0, 1); delay(0.08);
    for (var s = 1; s <= 12; s++) { post(6, a[0] + (a[2] - a[0]) * s / 12, a[1] + (a[3] - a[1]) * s / 12, 0, 0); delay(0.015); } post(2, a[2], a[3], 0, 1); return 'ok'; }
  if (op === 'scrollonly') { // no CGPoint: the cursor was already moved by cliclick (Big Sur's bridge cannot marshal CG structs)
    if (typeof $.CGEventCreateScrollWheelEvent2 === 'function') { $.CGEventPost(0, $.CGEventCreateScrollWheelEvent2(null, 1, 2, a[0], a[1], 0)); }
    else { if (a[0]) $.CGEventPost(0, $.CGEventCreateScrollWheelEvent(null, 1, 1, a[0])); if (a[1]) $.CGEventPost(0, $.CGEventCreateScrollWheelEvent(null, 1, 2, 0, a[1])); }
    return 'ok'; }
  if (op === 'scroll') { post(5, a[0], a[1], 0, 0);
    // CGEventCreateScrollWheelEvent2 is macOS 13+; older systems (Big Sur) get the variadic original (one axis per event).
    if (typeof $.CGEventCreateScrollWheelEvent2 === 'function') { $.CGEventPost(0, $.CGEventCreateScrollWheelEvent2(null, 1, 2, a[2], a[3], 0)); }
    else { if (a[2]) $.CGEventPost(0, $.CGEventCreateScrollWheelEvent(null, 1, 1, a[2])); if (a[3]) $.CGEventPost(0, $.CGEventCreateScrollWheelEvent(null, 1, 2, 0, a[3])); }
    return 'ok'; }
  return 'unknown op ' + op;
}`;
const JXA_MENU_LIST = `function sc(mi) { try { var c = mi.attributes.byName('AXMenuItemCmdChar').value(); if (!c) return '';
  var m = mi.attributes.byName('AXMenuItemCmdModifiers').value(); var s = ''; if (m & 4) s += 'ctrl+'; if (m & 2) s += 'opt+'; if (m & 1) s += 'shift+'; if (!(m & 8)) s += 'cmd+'; return s + (c.length === 1 ? c.toLowerCase() : c); } catch (e) { return ''; } }
function run(argv) { var se = Application('System Events'); var p = argv[0] ? se.processes.byName(argv[0]) : se.processes.whose({ frontmost: true })[0];
  var top = argv[1] || '', recent = argv[2] === '1', out = [], bars = p.menuBars[0].menuBarItems();
  for (var i = 0; i < bars.length; i++) { var bn; try { bn = bars[i].name(); } catch (e) { continue; } if (top && bn !== top) continue; var items; try { items = bars[i].menus[0].menuItems(); } catch (e) { continue; }
    for (var j = 0; j < items.length; j++) { var it = items[j], n; try { n = it.name(); } catch (e) { continue; } if (!n) continue; var en = true; try { en = it.enabled(); } catch (e) {}
      var k = sc(it); out.push(bn + ' > ' + n + (k ? '\\t' + k : '') + (en ? '' : '\\t(disabled)'));
      if (!recent && /^(open recent|recent items|recent documents|recent files)$/i.test(n)) { out.push(bn + ' > ' + n + ' > …\t(recent items hidden; include_recent:true to list)'); continue; }
      try { var subs = it.menus[0].menuItems(); for (var q = 0; q < subs.length; q++) { var n2; try { n2 = subs[q].name(); } catch (e) { continue; } if (!n2) continue; var k2 = sc(subs[q]); out.push(bn + ' > ' + n + ' > ' + n2 + (k2 ? '\\t' + k2 : '')); } } catch (e) {} } }
  return p.name() + '\\n' + out.join('\\n'); }`;
const JXA_AX = `function nm(x) { try { var v = x.name(); return v === null || v === undefined ? '' : String(v); } catch (e) { return ''; } }
function pick(se, o) { var p = o.app ? se.processes.byName(o.app) : se.processes.whose({ frontmost: true })[0];
  // 0.11.5 (field macOS 15.3.1, TextEdit not frontmost): p.windows() threw "Can't convert types (-1700)" — every scan/grab of that app failed.
  // Fall back to the AXWindows attribute, then to the process's AXWindow-role children; each step failing is named in the error.
  var wins = null, how = [], w = null;
  try { wins = p.windows(); } catch (e) { how.push('windows(): ' + e.message); }
  if (!wins) { try { wins = p.attributes.byName('AXWindows').value(); if (!wins || !wins.length) wins = null; } catch (e) { how.push('AXWindows: ' + e.message); } }
  if (!wins) { try { wins = p.uiElements.whose({ role: 'AXWindow' })(); } catch (e) { how.push('AXWindow children: ' + e.message); } }
  if (!wins) throw new Error('cannot list the windows of ' + (o.app || 'the front app') + ' (' + how.join('; ') + ')');
  if (o.window) { for (var i = 0; i < wins.length; i++) { if (nm(wins[i]).toLowerCase().indexOf(String(o.window).toLowerCase()) >= 0) { w = wins[i]; break; } } }
  else if (wins.length) w = wins[0];
  if (!w) throw new Error('no window' + (o.window ? ' matching "' + o.window + '"' : '') + ' in ' + (o.app || nm(p)));
  return { p: p, w: w }; }
function el(pr, path) { var props = {}; try { props = pr.properties(); } catch (e) {} return fromProps(props, path); }
function fromProps(props, path) { props = props || {};
  var pos = props.position || [0, 0], sz = props.size || [0, 0], v = props.value; if (v === null || v === undefined) v = '';
  var t = props.title || props.name || ''; if (t === null) t = '';
  return { p: path, r: String(props.role || ''), sr: String(props.subrole || ''), t: String(t), d: String(props.description || ''), v: String(v),
    x: Number(pos[0]) || 0, y: Number(pos[1]) || 0, w: Number(sz[0]) || 0, h: Number(sz[1]) || 0, e: props.enabled !== false, f: props.focused === true, help: String(props.help || '') }; }
function resolve(w, path) { var cur = w; for (var i = 0; i < path.length; i++) cur = cur.uiElements[path[i]]; return cur; }
function run(argv) { var o = JSON.parse(argv[0]), se = Application('System Events'), pw = pick(se, o);
  if (o.op === 'scan') { var out = [], max = o.max || 250, depth = o.depth || 12, trunc = false, events = 0, batched = 0, abatched = 0;
    // 0.4.1 (field: Finder 250 elements = 33 s at one Apple Event per element): fetch ALL children's properties in ONE event
    // (node.uiElements.properties()) and recurse only into CONTAINER roles; per-element fallback if the bridge refuses the batch form.
    var CONT = { AXGroup: 1, AXScrollArea: 1, AXSplitGroup: 1, AXToolbar: 1, AXTabGroup: 1, AXOutline: 1, AXTable: 1, AXRow: 1, AXList: 1, AXBrowser: 1,
      AXLayoutArea: 1, AXLayoutItem: 1, AXSheet: 1, AXDrawer: 1, AXCell: 1, AXColumn: 1, AXGrid: 1, AXRadioGroup: 1, AXPopover: 1, AXUnknown: 1, AXWebArea: 1, AXSplitter: 0 };
    var batchOK = null;   // 0.5.1: Big Sur refused the batch form at EVERY node in 0.4.1 (87.7 s / 501 events) — try once, cache the answer
    // 0.5.3 (field, Big Sur): per-ATTRIBUTE batching works where properties() is refused — node.uiElements.role() returns EVERY
    // child's role in ONE Apple Event (name(), position() … likewise). Roles first (gives the count); 4+ children → one event per attribute.
    var col = function (ue, attr, n) { events++; try { var r = ue[attr](); return (r && r.length === n) ? r : []; } catch (e) { return []; } };
    var t0 = Date.now(), budget = o.budget_ms || 90000, diag = null, timedOut = false;
    var walk = function (node, path, d) {
      if (Date.now() - t0 > budget) { trunc = true; timedOut = true; return; }   // 0.6.1: partial result instead of the 120 s osascript kill
      var props = null, kids = null, roles = null; events++;
      try { roles = node.uiElements.role(); } catch (e) { roles = null; }
      if (roles && roles.length === 0) return;
      // 0.6.1: batching costs 1 + 7 events vs n + 1 one-by-one → only for 8+ children (0.5.3's threshold of 4 slowed small windows 1.1 → 3.4 s)
      if (roles && roles.length >= 8) { var ue = node.uiElements, rn = roles.length; abatched++; var tb = Date.now(), tk = {};
        var tc = function (attr) { var t1 = Date.now(), r = col(ue, attr, rn); tk[attr] = Date.now() - t1; return r; };
        var nm = tc('name'), de = tc('description'), va = tc('value'), po = tc('position'), sz = tc('size'), en = tc('enabled'), fo = tc('focused');
        if (!diag || rn > diag.children) diag = { children: rn, role: String(path.length ? '' : 'window'), ms: Date.now() - tb, attr_ms: tk };
        props = []; for (var a = 0; a < rn; a++) props.push({ role: roles[a], name: nm[a], description: de[a], value: va[a], position: po[a], size: sz[a],
          enabled: en.length ? en[a] : undefined, focused: fo[a] }); }
      if (!props) events++;
      if (!props && batchOK !== false) { try { props = node.uiElements.properties(); batched++; batchOK = true; } catch (e) { props = null; if (batchOK === null) { batchOK = false; events++; } } }
      if (!props) { try { kids = node.uiElements(); } catch (e) { kids = []; } }
      var n = props ? props.length : kids.length;
      for (var i = 0; i < n; i++) { if (out.length >= max) { trunc = true; return; }
        var pth = path.concat([i]); var row = props ? fromProps(props[i], pth) : el(kids[i], pth); if (!props) events++;
        row.v = row.v.slice(0, 160); out.push(row);
        if (d < depth && CONT[row.r]) walk(node.uiElements[i], pth, d + 1); } };   // containers only, on BOTH paths
    walk(pw.w, [], 1);
    return JSON.stringify({ app: nm(pw.p) || String(o.app || ''), window: nm(pw.w), els: out, truncated: trunc, timed_out: timedOut, ms: Date.now() - t0, events: events, batched: batched, abatched: abatched, batch: batchOK, diag: diag }); }
  var target, note = '';
  try { target = resolve(pw.w, o.path); target.role(); } catch (e) { throw new Error('the element at ref path [' + o.path + '] is gone or unreadable (' + e.message + ') — scan again'); }
  if (o.op === 'press') { try { target.actions.byName('AXPress').perform(); note = 'AXPress'; } catch (e) { note = 'no AXPress: ' + e; } }
  if (o.op === 'set') { target.value = o.value; delay(0.1); note = 'value set'; }
  var r = el(target, o.path); var kids = 0; try { kids = target.uiElements().length; } catch (e) {} r.n = kids; r.ok = note.indexOf('no AXPress') !== 0; r.note = note;
  if (o.op !== 'get') r.v = r.v.slice(0, 4000);
  return JSON.stringify(r); }`;
const JXA_MENU_INVOKE = `function norm(s) { return String(s).replace(/\\u2026|\\.\\.\\.$/g, '').trim().toLowerCase(); }
function pick(coll, want) { var items = coll(); for (var i = 0; i < items.length; i++) { try { if (norm(items[i].name()) === norm(want)) return items[i]; } catch (e) {} }
  var names = []; for (var j = 0; j < items.length; j++) { try { names.push(items[j].name()); } catch (e) {} } throw new Error('no menu item "' + want + '" (have: ' + names.filter(Boolean).join(', ') + ')'); }
function run(argv) { var se = Application('System Events'), path = JSON.parse(argv[0]), app = argv[1];
  var p = app ? se.processes.byName(app) : se.processes.whose({ frontmost: true })[0]; if (app) { p.frontmost = true; delay(0.25); }
  var cur = pick(p.menuBars[0].menuBarItems, path[0]);
  for (var i = 1; i < path.length; i++) { var it = pick(cur.menus[0].menuItems, path[i]); if (i === path.length - 1) { it.click(); return 'clicked ' + path.join(' > ') + ' in ' + p.name(); } cur = it; }
  cur.click(); return 'opened ' + path[0]; }`;
// 0.6: one cheap desktop snapshot — window properties fetched per PROCESS in batched Apple Events (name/subrole/position/size = 4 events
// per app, not 4 per window); the focused element's value is reported as a LENGTH + HASH only (never the text; secure fields: nothing).
const JXA_STATE = `function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) | 0; return h; }
function run(argv) { var t0 = Date.now(), full = argv[0] === 'full', se = Application('System Events'), out = { app: '', window: '', windows: [], apps: [], focus: null, partial: !full, werr: [] };
  try { out.app = se.processes.whose({ frontmost: true }).name()[0] || ''; } catch (e) {}
  var procs = null, names = [];
  if (full) { procs = se.processes.whose({ visible: true }); try { names = procs.name(); } catch (e) {} out.apps = names; }
  else if (out.app) { names = [out.app]; out.apps = [out.app]; }
  for (var i = 0; i < names.length; i++) { var p = full ? procs[i] : se.processes.byName(names[i]), t = [], sr = [], pos = [], sz = [];
    try { t = p.windows.name(); } catch (e) { out.werr.push({ a: String(names[i]), m: String(e && e.message ? e.message : e).slice(0, 100) }); continue; }   // rc4: named, not swallowed (macOS 15.3.1: -1700)
    try { sr = p.windows.subrole(); } catch (e) {}
    try { pos = p.windows.position(); } catch (e) {}
    try { sz = p.windows.size(); } catch (e) {}
    for (var j = 0; j < t.length && j < 25; j++) { var P = pos[j] || [0, 0], S = sz[j] || [0, 0];
      out.windows.push({ app: names[i], title: String(t[j] || ''), sr: String(sr[j] || ''), x: P[0], y: P[1], w: S[0], h: S[1] }); }
    if (names[i] === out.app && t.length) out.window = String(t[0] || ''); }
  if (out.app) { try { var f = se.processes.byName(out.app).attributes.byName('AXFocusedUIElement').value();
    if (f) { var r = '', ti = '', v = null;
      try { r = f.role(); } catch (e) {}
      try { ti = f.title() || ''; } catch (e) {}
      if (!ti) { try { ti = f.description() || ''; } catch (e) {} }
      try { v = f.value(); } catch (e) {}
      var vs = (v === null || v === undefined || r === 'AXSecureTextField') ? null : String(v);
      out.focus = { r: String(r).replace(/^AX/, ''), t: String(ti).slice(0, 120), n: vs === null ? null : vs.length, h: vs === null ? 0 : hash(vs) }; } } catch (e) {} }
  out.ms = Date.now() - t0;
  return JSON.stringify(out); }`;

// 0.13 AX-FIRST (owner 12-15: surprise permission dialogs). These scripts use NSWorkspace / NSRunningApplication and the Accessibility C API
// (AXUIElement*) — they need Accessibility only, never Automation, so no "<host app> wants to control System Events / <app>" dialog can come from
// them. The AppleScript / System Events forms below stay as a FALLBACK that interactive mode (or an already-granted Automation) may use.
// Written against the documented APIs; every one needs a Mac check (README, "needs a Mac check").
// rc4: the three forms below are the ones VERIFIED on macOS 15.3.1 (a standalone script that listed every window of every app through the Accessibility API): attribute names go through $('...')
// (a plain JS string gave AX error -25201, illegal argument), the out-parameter value is cast with ObjC.castRefToObject, and activationPolicy is compared as Number() (it is a STRING in JXA, so
// `activationPolicy !== 0` skipped every app and findApp never found one). Before rc4 these helpers (focus, close, activate, menu by name) had never run on a Mac.
const JXA_AX_COMMON = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function axv(el, a) { try { var r = Ref(); var e = $.AXUIElementCopyAttributeValue(el, $(a), r); return e === 0 ? ObjC.castRefToObject(r[0]) : null; } catch (x) { return null; } }
function sv(v) { try { return v === null || v === undefined ? '' : String(ObjC.unwrap(v)); } catch (x) { return ''; } }
function san(s) { return String(s).replace(/[\\u0000-\\u001f\\u007f\\u2028\\u2029]/g, ' '); }
function norm(s) { return String(s).toLowerCase().replace(/\\.app$/, '').trim(); }
function findApp(want) { var apps = $.NSWorkspace.sharedWorkspace.runningApplications, n = apps.count, w = norm(want), best = null;
  for (var i = 0; i < n; i++) { var a = apps.objectAtIndex(i); if (Number(a.activationPolicy) !== 0) continue; var nm = norm(sv(a.localizedName)), bid = norm(sv(a.bundleIdentifier));
    if (nm === w || bid === w) return a; if (!best && nm && (nm.indexOf(w) >= 0 || w.indexOf(nm) >= 0)) best = a; }
  return best; }`;
const JXA_FRONT = `ObjC.import('AppKit');
function run() { var a = $.NSWorkspace.sharedWorkspace.frontmostApplication; return a ? String(ObjC.unwrap(a.localizedName)) : ''; }`;
const JXA_FRONT_FRAME = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run() { var a = $.NSWorkspace.sharedWorkspace.frontmostApplication; if (!a) return ''; var pid = Number(a.processIdentifier);
  var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [];
  for (var i = 0; i < list.length; i++) { var w = list[i]; if (Number(w.kCGWindowOwnerPID) === pid && Number(w.kCGWindowLayer) === 0 && w.kCGWindowBounds) { var b = w.kCGWindowBounds; if (b.Width > 40 && b.Height > 40) return b.X + ' ' + b.Y + ' ' + b.Width + ' ' + b.Height; } }
  return ''; }`;
// 0.15 STATE-BOUND ACTIONS (written without a Mac; the same public window-server call as JXA_FRONT_FRAME and the permission dialog check): every on-screen window FRONT to BACK with its
// number, owner, process id, layer, alpha and frame in points, plus the displays (NSScreen frames, top-left origin like the windows; [] when this macOS cannot hand them over) and the frontmost
// application. Frames and owners need no Screen Recording grant; the title is only there when that grant is.
const JXA_WINDOW_STACK = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run() { var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [], out = [], disp = [], fpid = 0, fapp = '';
  for (var i = 0; i < list.length && out.length < 300; i++) { var w = list[i], b = w.kCGWindowBounds; if (!b) continue;
    out.push({ id: String(w.kCGWindowNumber), pid: Number(w.kCGWindowOwnerPID), app: String(w.kCGWindowOwnerName || ''), layer: Number(w.kCGWindowLayer), alpha: w.kCGWindowAlpha === undefined ? 1 : Number(w.kCGWindowAlpha),
      title: w.kCGWindowName ? String(w.kCGWindowName) : '', x: b.X, y: b.Y, w: b.Width, h: b.Height }); }
  try { var fa = $.NSWorkspace.sharedWorkspace.frontmostApplication; if (fa) { fpid = Number(fa.processIdentifier); fapp = String(ObjC.unwrap(fa.localizedName) || ''); } } catch (e) { fpid = 0; fapp = ''; }
  try { var sc = $.NSScreen.screens, n = Number(sc.count), ph = 0; for (var k = 0; k < n; k++) { var f = sc.objectAtIndex(k).frame; if (k === 0) ph = f.size.height; disp.push({ x: f.origin.x, y: ph - f.origin.y - f.size.height, w: f.size.width, h: f.size.height }); } } catch (e) { disp = []; }
  return JSON.stringify({ windows: out, displays: disp, front_pid: fpid, front_app: fapp }); }`;
/** The mac window-stack script: exported so a test can check that it parses (it can only RUN on a Mac). */
export const MAC_WINDOW_STACK_JXA = JXA_WINDOW_STACK;
// rc2 (written without a Mac): close one window of an app by title WITHOUT saving: the AX close button; if a save sheet appears, its Delete / Don't Save / Discard button.
const JXA_CLOSE = `${JXA_AX_COMMON}
function run(argv) { var o = JSON.parse(argv[0]), a = findApp(o.app); if (!a) throw new Error('no running app named "' + o.app + '"');
  var ax = $.AXUIElementCreateApplication(a.processIdentifier), wins = axv(ax, 'AXWindows'), hit = null;
  if (wins) for (var i = 0; i < wins.count; i++) { var w = wins.objectAtIndex(i); if (san(sv(axv(w, 'AXTitle'))) === san(o.title)) { hit = w; break; } }   // the listing shows san(title): compare like with like
  if (!hit) throw new Error('no window titled "' + o.title + '" in ' + o.app);
  var btn = axv(hit, 'AXCloseButton'); if (!btn) throw new Error('that window has no close button');
  $.AXUIElementPerformAction(btn, $('AXPress')); delay(0.6);
  var kids = axv(hit, 'AXChildren'), pressed = '';
  if (kids) for (var j = 0; j < kids.count; j++) { var k = kids.objectAtIndex(j); if (sv(axv(k, 'AXRole')) !== 'AXSheet') continue; var bs = axv(k, 'AXChildren');
    if (bs) for (var m = 0; m < bs.count; m++) { var b = bs.objectAtIndex(m); if (sv(axv(b, 'AXRole')) === 'AXButton' && /^(delete|don.t save|discard|don\u2019t save)$/i.test(sv(axv(b, 'AXTitle')))) { $.AXUIElementPerformAction(b, $('AXPress')); pressed = sv(axv(b, 'AXTitle')); } } }
  return 'closed' + (pressed ? ' (' + pressed + ')' : ''); }`;
const JXA_FOCUS = `${JXA_AX_COMMON}
function run(argv) { var o = JSON.parse(argv[0]), a = findApp(o.app);
  if (!a) throw new Error('no running app named "' + o.app + '"');
  var ax = $.AXUIElementCreateApplication(a.processIdentifier), titles = [], hit = null, wins = axv(ax, 'AXWindows');
  if (wins) { for (var i = 0; i < wins.count; i++) { var w = wins.objectAtIndex(i), t = san(sv(axv(w, 'AXTitle'))); titles.push(t);
      if (!hit && o.title && t.toLowerCase().indexOf(san(o.title).toLowerCase()) >= 0) hit = w; } }
  if (o.title && !wins) throw new Error('cannot read the windows of ' + sv(a.localizedName) + ' (Accessibility is not granted to the app running this agent)');
  if (o.title && !hit) throw new Error('no window of ' + sv(a.localizedName) + ' has a title containing "' + o.title + '" (its windows: ' + JSON.stringify(titles) + ')');
  $.AXUIElementSetAttributeValue(ax, $('AXFrontmost'), $.NSNumber.numberWithBool(true));
  a.activateWithOptions(3);
  if (hit) { $.AXUIElementPerformAction(hit, $('AXRaise')); $.AXUIElementSetAttributeValue(hit, $('AXMain'), $.NSNumber.numberWithBool(true)); }
  return JSON.stringify({ app: sv(a.localizedName), window: hit ? sv(axv(hit, 'AXTitle')) : '', windows: titles }); }`;
const JXA_ACTIVATE = `${JXA_AX_COMMON}
function run(argv) { var a = findApp(argv[0]); if (!a) throw new Error('no running app named "' + argv[0] + '"'); a.activateWithOptions(3); return 'ok'; }`;
const JXA_MENU_AX = `${JXA_AX_COMMON}
function kids(el) { var c = axv(el, 'AXChildren'), out = []; if (c) for (var i = 0; i < c.count; i++) out.push(c.objectAtIndex(i)); return out; }
function nrm(s) { return String(s).replace(/\\u2026|\\.\\.\\.$/g, '').trim().toLowerCase(); }
function pick(items, want) { var names = []; for (var i = 0; i < items.length; i++) { var t = sv(axv(items[i], 'AXTitle')); if (t) names.push(t); if (t && nrm(t) === nrm(want)) return items[i]; }
  throw new Error('no menu item "' + want + '" (have: ' + names.join(', ') + ')'); }
function menuOf(item) { var k = kids(item); for (var i = 0; i < k.length; i++) if (sv(axv(k[i], 'AXRole')) === 'AXMenu') return k[i]; throw new Error('"' + sv(axv(item, 'AXTitle')) + '" has no submenu'); }
function run(argv) { var path = JSON.parse(argv[0]), want = argv[1], a = want ? findApp(want) : $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (!a) throw new Error('no running app named "' + want + '"'); var name = sv(a.localizedName), ax = $.AXUIElementCreateApplication(a.processIdentifier);
  if (want) { $.AXUIElementSetAttributeValue(ax, $('AXFrontmost'), $.NSNumber.numberWithBool(true)); a.activateWithOptions(3); delay(0.25); }
  var bar = axv(ax, 'AXMenuBar'); if (!bar) throw new Error('cannot read the menu bar of ' + name + ' (Accessibility is not granted to the app running this agent)');
  var cur = pick(kids(bar), path[0]);
  for (var i = 1; i < path.length; i++) { var it = pick(kids(menuOf(cur)), path[i]);
    if (i === path.length - 1) { var e = $.AXUIElementPerformAction(it, $('AXPress')); if (e !== 0) throw new Error('AXPress failed (' + e + ')'); return 'clicked ' + path.join(' > ') + ' in ' + name; } cur = it; }
  var e0 = $.AXUIElementPerformAction(cur, $('AXPress')); if (e0 !== 0) throw new Error('AXPress failed (' + e0 + ')'); return 'opened ' + path[0]; }`;

/** What macBackend may ask the permission policy: may a fallback that could raise a dialog run? (undefined hooks = the pre-0.13 behaviour: yes.) */
export interface MacHooks { mayPrompt(): boolean; known(reqs: PermReq[]): Promise<boolean> }

/** One osascript -l JavaScript run (the window list and its fallback go through this; tests inject a fake). */
export type JxaRunner = (script: string, args?: string[], timeoutMs?: number) => Promise<string>;
const defaultJxaRunner: JxaRunner = async (script, args = [], timeoutMs = 20_000) => String(await run('osascript', ['-l', 'JavaScript', '-e', script, ...args], undefined, undefined, timeoutMs));

/** The window list as the tool reads it on a Mac, with the raw per-app answer (test/probe-ax-windows.mjs prints it). Read only: no window, no dialog. Throws only when the script cannot run. */
export function macAxWindowRead(runner: JxaRunner = defaultJxaRunner): Promise<AxRead> { return readAxListing((script) => runner(script, [], 20_000)); }

/** The default file format of the macOS settle hash (the small region capture whose bytes are hashed). Field data, macOS 15.3.1 (rc4, `node test/field-mac.mjs`), 5 captures of an UNCHANGED region per
 *  format, median cost and how many DIFFERENT hashes appeared: tiff 98 ms, 1 (stable); png 100 ms, 3; bmp 120 ms, 3; jpg 123 ms, 4. Only tiff gave the same bytes every time, and it was the cheapest too.
 *  A hash that changes on a screen that did not change can never read as "stable", so the adaptive settle ended on its cap. */
export const MAC_HASH_DEFAULT_FORMAT = 'tiff';
/** The `screencapture -t` formats the macOS hash tries, in order: the wanted one first (NEXUS_DESKTOP_MAC_HASH_FORMAT, else tiff), then the rest, most stable and cheapest first; a refused format falls back to the next. */
export function macHashFormats(want: string | undefined = process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT): string[] {
  const first = String(want ?? '').trim().toLowerCase() || MAC_HASH_DEFAULT_FORMAT;
  return [first, MAC_HASH_DEFAULT_FORMAT, 'bmp', 'png', 'jpg'].filter((f, i, all) => all.indexOf(f) === i);
}

export function macBackend(apps: string[], useCliclick = onPath('cliclick'), hooks?: MacHooks, jxaRunner: JxaRunner = defaultJxaRunner): DesktopBackend {
  const jxa = async (...a: (string | number)[]) => {
    try { return String(await run('osascript', ['-l', 'JavaScript', '-e', JXA, ...a.map(String)])).trim(); }
    catch (e: any) {   // Big Sur's JXA bridge cannot marshal CG structs (0.2.1 report) — cliclick avoids every struct call
      if (/type encoding|NSGetSizeAndAlignment/i.test(String(e?.message))) throw new Error(`this macOS's JavaScript bridge cannot pass screen coordinates (CG structs); install cliclick (https://github.com/BlueM/cliclick/releases) on PATH and retry. (${String(e.message).slice(0, 160)})`);
      throw e;
    }
  };
  const PERM_HINT = 'macOS permission missing: System Preferences → Security & Privacy → Privacy → Accessibility (and Automation → System Events) for the app running this agent, then restart that app';
  const osa = (script: string) => run('osascript', ['-e', script], undefined, undefined, 12_000).catch((e: any) => {
    const m = String(e?.message ?? e);
    if (/-609|-1743|-25211|-1719|Connection is invalid|not allowed assistive|not authori[sz]ed|timed? ?out|ETIMEDOUT|SIGTERM/i.test(m) || /keystroke|key code/.test(script) && !m.trim().split(': ').pop()) throw new Error(`${PERM_HINT} (${m.slice(0, 200)})`);
    throw e;
  });
  const cc = (...a: string[]) => run('cliclick', ['-e', '40', ...a]);
  /** may an AppleScript / System Events FALLBACK run now? interactive: yes (a person can answer a dialog); unattended: only where Automation is already granted */
  const fallbackOk = async (reqs: PermReq[]) => !hooks || hooks.mayPrompt() || await hooks.known(reqs).catch(() => false);
  const tmp = () => path.join(os.tmpdir(), `nexus-desktop-${process.pid}-${Date.now()}.png`);
  return {
    name: `macos (${useCliclick ? 'cliclick' : 'CoreGraphics'})`,
    async size() {
      // 0.2.1 (Big Sur 11.7 report): the JXA bridge there cannot marshal CGRect/CGPoint ('unsupported type encoding … CGPoint'), so the
      // screen size comes from struct-free sources: Finder's desktop bounds (points) → system_profiler's UI resolution → JXA (macOS 12+).
      // 0.13: Finder is an Apple Event ("<host app> wants to control Finder"): it goes FIRST only where Automation for Finder is already granted (the
      // field-proven path stays unchanged there); otherwise JXA / system_profiler first and Finder only as the last resort a person at the keyboard allows.
      const viaFinder = async () => { const b = String(await osa('tell application "Finder" to get bounds of window of desktop')).trim().split(/,\s*/).map(Number);
        if (b.length === 4 && b[2] > 0 && b[3] > 0) return { w: b[2] - b[0], h: b[3] - b[1] }; throw new Error('no bounds'); };
      const viaProfiler = async () => { const j = JSON.parse(String(await run('system_profiler', ['SPDisplaysDataType', '-json'])));
        for (const gpu of j.SPDisplaysDataType ?? []) for (const d of gpu.spdisplays_ndrvs ?? []) {
          const r = /(\d+)\s*x\s*(\d+)/.exec(d._spdisplays_resolution ?? d.spdisplays_resolution ?? '');
          if (r && (d.spdisplays_main === 'spdisplays_yes' || (gpu.spdisplays_ndrvs ?? []).length === 1)) return { w: +r[1], h: +r[2] }; }
        throw new Error('no resolution'); };
      const viaJxa = async () => { const [w, h] = (await jxa('size')).split(/\s+/).map(Number); if (!(w > 0 && h > 0)) throw new Error('no size'); return { w: Math.round(w), h: Math.round(h) }; };
      const finderKnown = !hooks || await hooks.known([autoReq('Finder')]).catch(() => false);
      const order = !hooks ? [viaFinder, viaProfiler, viaJxa] : finderKnown ? [viaFinder, viaProfiler, viaJxa] : hooks.mayPrompt() ? [viaJxa, viaProfiler, viaFinder] : [viaJxa, viaProfiler];
      let last: any = null;
      for (const f of order) { try { return await f(); } catch (e) { last = e; } }
      throw new Error(`cannot read the screen size${hooks && !hooks.mayPrompt() && !finderKnown ? ' without asking Finder (unattended: Automation for Finder is not granted)' : ''}: ${String(last?.message ?? last).slice(0, 160)}`);
    },
    // 0.13: NSWorkspace (no Apple Event, no permission); the System Events form is the fallback
    async frontApp() {
      try { const n = String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_FRONT], undefined, undefined, 8000)).trim(); if (n) return n; } catch { /* fallback */ }
      if (!(await fallbackOk([autoReq(SYSTEM_EVENTS)]))) return '';
      return String(await osa('tell application "System Events" to name of first process whose frontmost is true')).trim();
    },
    async state(o) {
      const s = JSON.parse(String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_STATE, o?.full === false ? 'light' : 'full'], undefined, undefined, o?.timeoutMs ?? 10_000)).trim()) as DeskState & { werr?: Array<{ a: string; m: string }> };
      // rc4: a process whose windows System Events could not list used to be skipped silently (macOS 15.3.1: every one, -1700), which read as "no windows". Now the snapshot says so.
      if (Array.isArray(s.werr) && s.werr.length) { const w = s.werr; s.windows_error = `System Events could not list the windows of ${w.length} app(s) (${w.slice(0, 2).map((x) => `${JSON.stringify(x.a)}: ${x.m}`).join('; ')}${w.length > 2 ? '; …' : ''})`; }
      delete s.werr; return s as DeskState;
    },
    async permissions() {
      try { const [ax, sr] = (await jxa('perms')).split(/\s+/).map(Number); return { accessibility: ax === 1, ...(sr === 2 ? {} : { screen_recording: sr === 1 }) }; } catch { return {}; }
    },
    async hotCorners() {
      const out: Corner[] = [];
      for (const c of ['tl', 'tr', 'bl', 'br'] as Corner[]) {
        const v = await run('defaults', ['read', 'com.apple.dock', `wvous-${c}-corner`]).then(b => Number(String(b).trim())).catch(() => 0);
        if (v > 1) out.push(c);   // 0/1 = no action
      }
      return out;
    },
    async capture(w, h, region) {
      const f = tmp(), g = tmp();
      try {
        const r = region ? ['-R', `${region[0]},${region[1]},${region[2] - region[0]},${region[3] - region[1]}`] : ['-m'];
        await run('screencapture', ['-x', '-t', 'png', ...r, f]);
        await run('sips', ['-z', String(h), String(w), f, '--out', g]);
        return fs.readFileSync(g);
      } finally { for (const p of [f, g]) { try { fs.unlinkSync(p); } catch { /* gone */ } } }
    },
    // rc2: a FULL-SCREEN bmp is 21.5 MB and cost 148-189 ms on a Retina Mac, no better than the old 64x40 signature. Now only the REGION is captured (`screencapture -R x,y,w,h`), at most
    // NEXUS_DESKTOP_MAC_HASH_MAX_PT (default 640x400 points, around opts.center / the region centre) when the caller is the settle, and the FILE is hashed (identical pixels should give identical bytes).
    // rc5: the default format is TIFF. The rc4 field run (macOS 15.3.1, 5 captures of an unchanged region per format) measured jpg 123 ms / 4 different hashes, bmp 120 ms / 3, png 100 ms / 3, tiff 98 ms / 1:
    // tiff was the cheapest and the only one that was stable, and an unstable hash keeps the adaptive settle from ever seeing "stable" (it ended on the cap). NEXUS_DESKTOP_MAC_HASH_FORMAT = tiff | bmp | png | jpg
    // picks the format tried first; a refused format falls back to the next in macHashFormats() (tiff, bmp, png, jpg). NEXUS_DESKTOP_HASH=legacy uses the old capture(64,40) signature instead.
    async hash(region, opts) {
      let r = region ? [...region] as [number, number, number, number] : null;
      if (r && opts?.maxPts) {
        const mw = Number(process.env.NEXUS_DESKTOP_MAC_HASH_MAX_PT_W ?? opts.maxPts[0]), mh = Number(process.env.NEXUS_DESKTOP_MAC_HASH_MAX_PT_H ?? opts.maxPts[1]);
        const w = r[2] - r[0], h = r[3] - r[1];
        if (w > mw || h > mh) { const cx = Math.min(Math.max(opts.center?.x ?? (r[0] + r[2]) / 2, r[0] + mw / 2), r[2] - mw / 2), cy = Math.min(Math.max(opts.center?.y ?? (r[1] + r[3]) / 2, r[1] + mh / 2), r[3] - mh / 2);
          r = [Math.round(cx - Math.min(w, mw) / 2), Math.round(cy - Math.min(h, mh) / 2), Math.round(cx + Math.min(w, mw) / 2), Math.round(cy + Math.min(h, mh) / 2)]; }
      }
      const formats = macHashFormats();
      const args = r ? ['-R', `${r[0]},${r[1]},${r[2] - r[0]},${r[3] - r[1]}`] : ['-m'];
      let last: any = null;
      for (const fmt of formats) {
        const out = path.join(os.tmpdir(), `nexus-desktop-${process.pid}-${Date.now()}.${fmt}`);
        try { await run('screencapture', ['-x', '-t', fmt, ...args, out]); return createHash('md5').update(fs.readFileSync(out)).digest('hex'); }
        catch (e) { last = e; } finally { try { fs.unlinkSync(out); } catch { /* gone */ } }
      }
      throw last ?? new Error('screencapture produced no file');
    },
    // rc2: the front app's frontmost normal window, from the window server (CGWindowListCopyWindowInfo: bounds need no Screen Recording grant). One osascript, written without a Mac.
    async frontFrame() {
      const out = String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_FRONT_FRAME], undefined, undefined, 8000).catch(() => Buffer.from(''))).trim();
      const n = out.split(/\s+/).map(Number); return n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0 ? [n[0], n[1], n[0] + n[2], n[1] + n[3]] as [number, number, number, number] : null;
    },
    // 0.15: the window stack for state-bound actions (one osascript; front first; see JXA_WINDOW_STACK). NOT yet run on a Mac.
    async windowStack() { return parseMacWindowStack(String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_WINDOW_STACK], undefined, undefined, 4000))); },
    async move(p) { useCliclick ? await cc(`m:${p.x},${p.y}`) : await jxa('move', p.x, p.y); },
    async click(p, b, n) {
      if (useCliclick && b !== 'middle') { const c = b === 'right' ? 'rc' : n === 2 ? 'dc' : n === 3 ? 'tc' : 'c'; await cc(`${c}:${p.x},${p.y}`); return; }
      await jxa('click', p.x, p.y, b === 'right' ? 1 : b === 'middle' ? 2 : 0, n);
    },
    async drag(a, b) { useCliclick ? await cc(`dd:${a.x},${a.y}`, `dm:${b.x},${b.y}`, `du:${b.x},${b.y}`) : await jxa('drag', a.x, a.y, b.x, b.y); },
    async scroll(p, dir, amount) {
      const n = Math.max(1, amount); const dy = dir === 'up' ? n : dir === 'down' ? -n : 0; const dx = dir === 'left' ? n : dir === 'right' ? -n : 0;
      if (useCliclick) { await cc(`m:${p.x},${p.y}`); await jxa('scrollonly', dy, dx); } else await jxa('scroll', p.x, p.y, dy, dx);
    },
    async type(text, opts) {
      if (opts?.via === 'paste') {
        // Clipboard paste: immune to per-key drops/layout translation in VMs (Parallels shares the clipboard with the guest). Restore after.
        let saved: Buffer | null = null; try { saved = await run('pbpaste', []); } catch { /* empty */ }
        await run('pbcopy', [], undefined, text);
        try { await sleep(120); await this.key(opts.pasteKey ?? 'cmd+v'); await sleep(350); }
        finally { if (saved !== null) { try { await run('pbcopy', [], undefined, saved.toString()); } catch { /* best effort */ } } }
        return;
      }
      const d = opts?.charDelayMs ?? 0;
      if (d > 0) {   // one osascript, a keystroke per character with a delay — slower but VMs/legacy apps keep up
        await run('osascript', ['-e', `set t to ${asLiteral(text)}\ntell application "System Events"\nrepeat with c in (characters of t)\nkeystroke (c as text)\ndelay ${(Math.min(500, d) / 1000).toFixed(3)}\nend repeat\nend tell`], undefined, undefined, 12_000 + text.length * (Math.min(500, d) + 60));
        return;
      }
      await osa(`tell application "System Events" to keystroke ${asLiteral(text)}`);
    },
    async key(combo) { for (const k of combo.trim().split(/\s+/)) { await osa(macKeyScript(k)); await sleep(40); } },
    async cursor() { const [x, y] = (useCliclick ? String(await cc('p')).trim().replace(',', ' ') : await jxa('cursor')).split(/\s+/).map(Number); return { x, y }; },
    async launch(app) {
      if (!apps.includes(app)) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(', ')}); set NEXUS_BROWSER_DESKTOP_APPS to change it`);
      await run('open', ['-a', app]);
    },
    // rc4 (macOS 15.3.1, unattended, all permissions granted): the System Events listing returned an EMPTY list while windows were open (every per-process p.windows() threw, the empty catch hid it),
    // so a clean-up believed nothing was left. The list is now read through the Accessibility API (AXWindows + AXTitle of every regular app; Accessibility only, no Automation, no dialog).
    // It is never quiet: a refusal or a failure is an error that names the AX error code and the app; an app that did not answer is listed as a WINDOW LIST INCOMPLETE line; "(no windows ...)"
    // is printed only when Accessibility answered for every app. System Events is kept ONLY as the interactive fallback (a person can answer its dialog); never unattended.
    async windows() {
      // createDesktop wraps the backend in the permission policy; this is the second line of defence for a caller that uses macBackend() with hooks directly: unattended + Accessibility not known = refuse.
      if (!(await fallbackOk([AX]))) throw new Error(windowsRefusalText());
      let axErr: Error;
      try { return (await listWindowsAx((script) => jxaRunner(script, [], 20_000))).text; }
      catch (e: any) { axErr = e instanceof Error ? e : new Error(String(e)); }
      if (hooks && !hooks.mayPrompt()) throw axErr;   // unattended: no System Events, ever
      try { return listFromSystemEvents(await jxaRunner(JXA_WINDOWS_SYSTEM_EVENTS, [], 30_000)).text; }
      catch (e: any) { throw new AxWindowsError(`${axErr.message} The System Events fallback (interactive mode only) failed too: ${String(e?.message ?? e).slice(0, 240)}`); }
    },
    // 0.13: AX first (AXFrontmost + AXRaise of the window whose title matches; Accessibility only). 0.12.2: focus_window then re-reads the front app and, if
    // unchanged, calls activateApp (by application name). The System Events `frontmost` form is the FALLBACK (no title; interactive or already granted).
    async focus(target, opts) {
      let axErr = '';
      try { await run('osascript', ['-l', 'JavaScript', '-e', JXA_FOCUS, JSON.stringify({ app: target, title: opts?.title ?? '' })], undefined, undefined, 15_000); return; }
      catch (e: any) { axErr = String(e?.message ?? e).split(': ').slice(-1)[0].slice(0, 300); }
      if (opts?.title) throw new Error(axErr);   // a window title can only be matched through AX
      if (!(await fallbackOk([autoReq(SYSTEM_EVENTS)]))) throw new Error(`${axErr} (the AppleScript fallback was not used: unattended and Automation for System Events is not granted)`);
      await osa(`tell application "System Events" to set frontmost of process ${asLiteral(target)} to true`);
    },
    async closeWindow(w) {
      if (!w.app || !w.title) throw new Error('closeWindow needs app and title on macOS');
      await run('osascript', ['-l', 'JavaScript', '-e', JXA_CLOSE, JSON.stringify({ app: w.app, title: w.title })], undefined, undefined, 15_000);
    },
    async activateApp(name) {
      let axErr = '';
      try { await run('osascript', ['-l', 'JavaScript', '-e', JXA_ACTIVATE, name], undefined, undefined, 10_000); return; } catch (e: any) { axErr = String(e?.message ?? e).split(': ').slice(-1)[0].slice(0, 200); }
      if (!(await fallbackOk([autoReq(canonicalAppName(name))]))) throw new Error(`${axErr} (the AppleScript fallback was not used: unattended and Automation for ${canonicalAppName(name)} is not granted)`);
      await osa(`tell application ${asLiteral(name)} to activate`);
    },
    systemDialogs: macDialogCheck(),
    async menuList(app, top, includeRecent) {
      return String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_MENU_LIST, app ?? '', top ?? '', includeRecent ? '1' : ''], undefined, undefined, 90_000)).trim();
    },
    async menuInvoke(p, app) {
      let axErr = '';
      try { return String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_MENU_AX, JSON.stringify(p), app ?? ''], undefined, undefined, 20_000)).trim(); }
      catch (e: any) { axErr = String(e?.message ?? e).split(': ').slice(-1)[0].slice(0, 300); }
      if (/no menu item|has no submenu/.test(axErr) || !(await fallbackOk([autoReq(SYSTEM_EVENTS)]))) throw new Error(`${axErr}${/no menu item|has no submenu/.test(axErr) ? '' : ' (the System Events fallback was not used: unattended and Automation for System Events is not granted)'}`);
      return String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_MENU_INVOKE, JSON.stringify(p), app ?? ''], undefined, undefined, 20_000)).trim();
    },
    async axScan(o) { return JSON.parse(String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_AX, JSON.stringify({ op: 'scan', ...o })], undefined, undefined, 120_000))); },
    async axAct(o) { return JSON.parse(String(await run('osascript', ['-l', 'JavaScript', '-e', JXA_AX, JSON.stringify({ op: o.act, app: o.app, window: o.window, path: o.path, value: o.value })], undefined, undefined, 30_000))); },
    async shortcutSet(app, title, equiv) {
      const bid = String(await run('osascript', ['-e', `id of app ${asLiteral(app)}`])).trim();
      await run('defaults', ['write', bid, 'NSUserKeyEquivalents', '-dict-add', title, equiv]);
      // make it show in System Preferences → Keyboard → App Shortcuts (best effort; may need Full Disk Access on newer macOS)
      try { const cur = String(await run('defaults', ['read', 'com.apple.universalaccess', 'com.apple.custommenu.apps']).catch(() => Buffer.from('')));
            if (!cur.includes(bid)) await run('defaults', ['write', 'com.apple.universalaccess', 'com.apple.custommenu.apps', '-array-add', bid]); } catch { /* optional */ }
      return bid;
    },
    async shortcutList(app) {
      const bid = String(await run('osascript', ['-e', `id of app ${asLiteral(app)}`])).trim();
      const t = await run('defaults', ['read', bid, 'NSUserKeyEquivalents']).then(String).catch(() => '');
      return parseKeyEquivalents(t);
    },
    async shortcutRemove(app, title) {
      const bid = String(await run('osascript', ['-e', `id of app ${asLiteral(app)}`])).trim();
      const cur = parseKeyEquivalents(await run('defaults', ['read', bid, 'NSUserKeyEquivalents']).then(String).catch(() => ''));
      if (!(title in cur)) throw new Error(`no app shortcut "${title}" for ${app}`);
      delete cur[title];
      const rest = Object.entries(cur).flat();
      if (rest.length) await run('defaults', ['write', bid, 'NSUserKeyEquivalents', '-dict', ...rest]); else await run('defaults', ['delete', bid, 'NSUserKeyEquivalents']);
      return bid;
    },
  };
}

// ── the tool ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const READ_ONLY_ACTIONS = /^(screenshot|shot|info|windows|stats|scan|grab|context|watch|cursor_position|zoom|wait|guest_ping|guest_windows|guest_scan|guest_grab|verb_gate|verb_refuse|verb_front|verb_front_window|verb_front_report|verb_workspace|verb_scan|verb_grab)$/;
const DEFAULT_APPS = process.platform === 'darwin'
  ? ['Disk Utility', 'Terminal', 'Finder', 'System Settings', 'System Information', 'Activity Monitor', 'Console', 'TextEdit', 'Safari']
  : process.platform === 'win32' ? ['notepad.exe', 'calc.exe', 'mspaint.exe', 'explorer.exe', 'snippingtool.exe']
  : ['xterm', 'gnome-terminal', 'gedit', 'nautilus', 'gnome-disks', 'xclock'];

export interface DesktopOptions { mode: Mode; home: string; /** rc2: the per-user stop file shared by every desktop server of this user (default ~/.nexus-cortex/DESKTOP_STOP; NEXUS_DESKTOP_STOP_FILE overrides, `home` = the legacy per-home file only: tests) */ sharedStopFile?: string; /** rc2: clock for the runaway guards (tests) */ now?: () => number; display?: string; maxWidth?: number; apps?: string[]; backend?: DesktopBackend; failsafe?: string; guestDir?: string; /** 0.12.2: package.json to read the installed version from (tests; default = the one next to the running code) */ packageJson?: string;
  /** 0.13: nobody is at the keyboard (default: NEXUS_DESKTOP_UNATTENDED, else no terminal on stdin/stdout/stderr) — an operation without a known macOS grant is refused, never attempted */
  unattended?: boolean;
  /** 0.13: the silent macOS permission check (default: the real one on a Mac; tests inject one — it also switches the permission policy ON for an injected backend) */
  permissionProbe?: PermProbe; hostApp?: HostApp;
  /** 0.15: the live check that runs before an addressed verb action (window still there, same frame, still on top at the point). Default ON; NEXUS_DESKTOP_PREFLIGHT=off turns it off; this option wins over the variable. */
  preflight?: boolean }

export function desktopMode(): Mode | null {
  // 0.9.0: NEXUS_DESKTOP (the harness's own switch, `cortex desktop enable`) wins; NEXUS_BROWSER_DESKTOP is the legacy browser-package switch.
  const m = (process.env.NEXUS_DESKTOP || process.env.NEXUS_BROWSER_DESKTOP || '').toLowerCase();
  return m === 'virtual' || m === 'real' ? m : null;
}

export function createDesktop(o: DesktopOptions) {
  const apps = o.apps ?? (process.env.NEXUS_BROWSER_DESKTOP_APPS ? process.env.NEXUS_BROWSER_DESKTOP_APPS.split(',').map(s => s.trim()).filter(Boolean) : DEFAULT_APPS);
  // 0.13 permission policy: ON for the real macOS backend (or whenever a probe is injected). Unattended = refuse before any call that could raise a dialog.
  const unattended = o.unattended ?? isUnattended();
  // 0.16 (experimental, off by default): NEXUS_DESKTOP_CORE=1 = the desktop is read and driven by the Nexus desktop core over its local socket (backends/native-core.ts), on every platform it has,
  // and by NOTHING else: no core = an error here, never the built-in backend in its place. Unset = none of this is read and the choice below is the one it was.
  const coreOn = !o.backend && nativeCoreLever();
  if (coreOn && o.mode === 'virtual' && process.platform === 'darwin') throw new Error('NEXUS_DESKTOP=virtual is a separate Linux X display; the Nexus desktop core drives this Mac itself: set NEXUS_DESKTOP=real, or unset NEXUS_DESKTOP_CORE');
  const macReal = !o.backend && !coreOn && process.platform === 'darwin' && o.mode === 'real';
  let policy!: PermissionPolicy;
  const hooks: MacHooks = { mayPrompt: () => !unattended, known: (r) => policy.known(r) };
  // 0.14: on a Windows host (or in a Windows VM) the backend is the long-lived PowerShell helper (backends/windows.ts). Windows has one mode: the user's own desktop.
  const winReal = !o.backend && !coreOn && process.platform === 'win32';
  if (winReal && o.mode !== 'real') throw new Error('NEXUS_DESKTOP=virtual is a separate Linux X display; on Windows the desktop tool drives the real desktop: set NEXUS_DESKTOP=real');
  const x11Display = () => o.display ?? process.env.NEXUS_BROWSER_DESKTOP_DISPLAY ?? (o.mode === 'virtual' ? ':99' : (process.env.DISPLAY ?? ':0'));
  // the core has no pointer read and the fail-safe spot needs one: the platform's own read-only call (never an input route)
  let pointerReader: DesktopBackend | undefined;
  const pointer = () => (pointerReader ??= process.platform === 'darwin' ? macBackend(apps) : x11Backend(x11Display(), apps)).cursor();
  const rawBackend: DesktopBackend = o.backend ?? (coreOn
    ? nativeCoreBackend(apps, { pointer })
    : macReal ? macBackend(apps, undefined, hooks)
    : winReal ? windowsBackend(apps)
    : x11Backend(x11Display(), apps));
  const gated = (rawBackend as { gated?: boolean }).gated === true;
  const coreClient = gated ? (rawBackend as { client?: NativeCoreClient }).client : undefined;
  /** native core: what the audit log keeps of a failure is the reason code, never the message */
  const auditError = (m: string, e?: unknown) => {
    if (gated && e instanceof CoreRefusal) return e.code;
    const c = gated ? (/^([a-z][a-z0-9_]*): /.exec(m)?.[1] ?? /the desktop core (?:refused|could not say)[^(]*\(([a-z0-9_]+)\)/.exec(m)?.[1]) : undefined;
    if (c && (Object.hasOwn(CORE_REASONS, c) || c === 'no_result')) return c;
    // an error of the JavaScript engine can quote the data it failed on (a RegExp's source, a piece of JSON): with the core, only its kind is written down
    const engine = gated && [SyntaxError, RangeError, TypeError, ReferenceError, URIError, EvalError].some(k => e instanceof k);
    return engine ? `internal error (${(e as Error).constructor.name})` : m.slice(0, 300);
  };
  /** native core: an action addressed to an element (a ref of the last scan). It goes through the element's own action in the core, not through the keyboard, so it needs no front window. */
  const byElement = (a: any) => gated && !!rawBackend.axAct && (a.action === 'set_value' || a.action === 'type') && ((typeof a.ref === 'string' && !!a.ref) || !!a._hit);
  /** native core: the core's code when a step or a request has an outcome nobody knows (it may have happened), else null */
  const unknownOutcome = (m: string) => /^(uncertain|no_result): /.exec(m)?.[1] ?? /^([a-z0-9_]+): the outcome is UNKNOWN/.exec(m)?.[1] ?? null;
  /** native core: this connection is known to give no screenshot (no capture side, or a token without the scope): the automatic ones are not asked for */
  const noPictures = () => !!coreClient?.noShots();
  /** what a result without its picture says: the whole sentence the first time, nothing after that */
  const noPictureNote = (): string => {
    const n = coreClient?.noShots(); if (!n || n.said) return '';
    n.said = true;
    return ` — done, but no screenshot: ${n.words} — this core takes no screenshots (${n.code}): results carry no picture; scan to see the state`;
  };
  /** native core: the ids of this call, as sent, and whether the core records what it does */
  const coreFields = (cap?: CaptureCall) => (coreClient ? { ...(cap?.sent ?? {}), ...(coreClient.hello?.capture_on === true ? { capture: 'on' } : {}) } : {});
  /** native core: the `key` text goes to the log only when it names a real key (a printable character is text) */
  const loggedKey = (t: unknown) => {
    if (!gated) return t as string;
    try { const k = coreKeys(String(t ?? '')); return k.some(isPrintableKey) ? 'char' : String(t); } catch { return undefined; }
  };
  policy = createPermissionPolicy({ active: macReal || !!o.permissionProbe, unattended, home: o.home, probe: o.permissionProbe ?? (macReal ? macProbe() : undefined), host: o.hostApp ?? detectHostApp() });   // refusals are audited by handle() (err_class permission_refused + needs)
  const backend: DesktopBackend = policy.wrap(rawBackend);
  const maxW = o.maxWidth ?? Number(process.env.NEXUS_BROWSER_DESKTOP_MAX_WIDTH ?? 1280);
  const stopFile = path.join(o.home, 'DESKTOP_STOP');   // legacy per-home file: still honoured and still written
  // rc2: ONE per-user stop file that halts EVERY desktop server of this user, whatever install prefix, home or version (field 12-17: a runaway survived a kill and a restart). It exists => this server
  // refuses to act, including a server started AFTER it was written. `nexus-desktop panic` writes it; a person deletes it.
  const envStop = process.env.NEXUS_DESKTOP_STOP_FILE;
  const sharedStop = o.sharedStopFile ?? (envStop === 'home' ? stopFile : envStop || defaultSharedStop());
  const stopFiles = [...new Set([stopFile, sharedStop])];
  const stopActive = () => stopFiles.some(f => stopFileActive(f));
  const writeStop = (txt: string) => { for (const f of stopFiles) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); } catch { /* best effort */ } } };
  const logFile = path.join(o.home, 'desktop-actions.log');
  let geo: { w: number; h: number; sw: number; sh: number; f: number } | null = null;
  // Failsafe spot (0.2.2): macOS defaults to the MIDDLE OF THE TOP EDGE — Hot Corners can occupy all four corners (the operator's Mac does,
  // and `defaults` under-reported them), and the top-edge midpoint has no system action. Linux defaults to top-left.
  // NEXUS_BROWSER_DESKTOP_FAILSAFE = top | bottom | tl | tr | bl | br | off.
  let spot: FailsafeSpot | null | undefined;
  async function failsafeCorner(): Promise<FailsafeSpot | null> {
    if (spot !== undefined) return spot;
    const want = (o.failsafe ?? process.env.NEXUS_BROWSER_DESKTOP_FAILSAFE ?? (backend.name.startsWith('macos') ? 'top' : 'tl')).toLowerCase();
    if (want === 'off') return (spot = null);
    if (['top', 'bottom'].includes(want)) return (spot = want as FailsafeSpot);
    const hot = new Set(await backend.hotCorners?.().catch(() => [] as Corner[]) ?? []);
    spot = (hot.has(want as Corner) ? (['tl', 'tr', 'bl', 'br'] as Corner[]).find(c => !hot.has(c)) ?? 'top' : want) as FailsafeSpot;
    return spot;
  }
  const cornerPt = (c: FailsafeSpot, g: { w: number; h: number }) =>
    c === 'top' ? { x: Math.floor(g.w / 2), y: 0 } : c === 'bottom' ? { x: Math.floor(g.w / 2), y: g.h - 1 }
    : { x: c[1] === 'l' ? 0 : g.w - 1, y: c[0] === 't' ? 0 : g.h - 1 };
  // 0.2.3 (field report): after a trip + resume the cursor still sits ON the spot, so the next action re-tripped forever. The failsafe now
  // fires on ARRIVAL: once tripped it stays disarmed while the cursor remains on the spot, and re-arms the moment the cursor is seen elsewhere.
  let disarmedOnSpot = false;
  let stopLatched: string | null = null; let stopVanishLogged = false;
  const STOP_MSG = (why: string) => `desktop control is STOPPED by the user (${why}). Do not try to resume, move the cursor, or touch the stop file: end this task now and tell the user what you were doing. Only the user can resume (they delete the stop file and restart the agent).`;
  let permCache: { at: number; p: { accessibility?: boolean; screen_recording?: boolean } } | null = null;
  async function perms() {
    if (!backend.permissions) return {};
    if (!permCache || Date.now() - permCache.at > 10_000) permCache = { at: Date.now(), p: await backend.permissions() };
    return permCache.p;
  }
  /** After a pointer action, confirm the cursor really got there (cliclick exits 0 without Accessibility → false "success"). */
  let verifiedArrivals = 0;   // 0.12.2: pointer actions whose arrival was verified (cursor landed where the tool put it) in this process
  async function verifyAt(target: Pt, what: string) {
    if (o.mode !== 'real') return;
    const c = await backend.cursor().catch(() => null);
    if (spot && geo) { const k = cornerPt(spot, geo); if (Math.abs(target.x - k.x) > 2 || Math.abs(target.y - k.y) > 2) disarmedOnSpot = false; }   // left the spot → re-arm
    if (c && (Math.abs(c.x - target.x) > 3 || Math.abs(c.y - target.y) > 3)) {
      // 0.12.2 (field: a stale-cursor refusal pointed at Accessibility although every earlier click in the run had worked): the Accessibility
      // hint is only right while NO input has ever landed in this server's life; after that the pointer was moved by someone else
      if (verifiedArrivals > 0) throw new Error(`${what}: the cursor is at ${c.x},${c.y}, not ${target.x},${target.y} — the pointer was moved (by the user or another program) since the last action, so this one was not delivered; take a fresh screenshot and retry`);
      throw new Error(`${what}: the cursor is at ${c.x},${c.y}, not ${target.x},${target.y} — input was ignored (on macOS: Accessibility permission for the app running this agent)`);
    }
    if (c) verifiedArrivals++;
  }

  async function geometry() {
    const { w, h } = await backend.size();
    const sw = Math.min(w, maxW); const f = w / sw; const sh = Math.round(h / f);
    geo = { w, h, sw, sh, f }; return geo;
  }
  const toScreen = (c: number[] | undefined, g: NonNullable<typeof geo>): Pt => {
    if (!Array.isArray(c) || c.length !== 2 || !c.every(Number.isFinite)) throw new Error('coordinate must be [x, y] in screenshot pixels');
    const [x, y] = c;
    if (x < 0 || y < 0 || x > g.sw || y > g.sh) throw new Error(`coordinate [${x}, ${y}] is outside the ${g.sw}×${g.sh} screenshot`);
    return { x: Math.round(x * g.f), y: Math.round(y * g.f) };
  };
  async function shot(): Promise<Shot> { const g = geo ?? await geometry(); return { png: await backend.capture(g.sw, g.sh), width: g.sw, height: g.sh }; }
  // ── 0.14: CHEAP screen hash + adaptive settle. The hash comes from backend.hash (X11: xwd raw dump, no PNG; Windows: the helper's raw-buffer hash; macOS:
  // screencapture of a small region, a tiff file by default, see macHashFormats) or, when a backend has none (fakes, old backends) or NEXUS_DESKTOP_HASH=legacy, from the old capture(64,40) PNG hash.
  const settleCfg = settleConfig(process.env);
  const legacyHash = /^legacy$/i.test(process.env.NEXUS_DESKTOP_HASH ?? '');
  const hashSkipTop = Number(process.env.NEXUS_DESKTOP_HASH_SKIP_TOP ?? (backend.name.startsWith('macos') ? 40 : 0)) || 0;   // macOS: the menu-bar clock changes every minute
  const hashPts = (g: NonNullable<typeof geo>, r?: Region4): [number, number, number, number] | undefined => {
    if (r) { const c = (v: number, hi: number) => Math.max(0, Math.min(hi, Math.round(v * g.f))); return [c(r[0], g.w), c(r[1], g.h), c(r[2], g.w), c(r[3], g.h)]; }
    return hashSkipTop > 0 ? [0, hashSkipTop, g.w, g.h] : undefined;
  };
  /** A hash of the screen (or a region in SCREENSHOT pixels): equal strings = identical pixels. ~20-25 ms on X11 (xwd), no PNG encode. */
  async function screenHash(r?: Region4, forSettle = false): Promise<string> {
    const g = geo ?? await geometry(); const pts = hashPts(g, r);
    if (backend.hash && !legacyHash) return backend.hash(pts, forSettle ? { maxPts: [640, 400] } : undefined);
    return createHash('md5').update(await backend.capture(64, 40, pts)).digest('hex');   // the old signature: a 64x40 PNG
  }
  const settleIO: SettleIO = { hash: () => screenHash(), sleep, now: () => Date.now() };
  // ── rc2: the settle hashes a REGION OF INTEREST, not the whole screen. A real desktop is never globally still (a terminal updating, a clock, a video): in the 12-17 Mac field run the
  // whole-screen hash never converged and every action ended on the cap. The region = the front window's frame (before the action, and again once it ran: a new window may have
  // opened) united with a box around the click point; other windows repainting elsewhere do not matter. NEXUS_DESKTOP_SETTLE_ROI=0 restores the whole-screen hash.
  type Box = [number, number, number, number];   // screen units
  const roiOn = process.env.NEXUS_DESKTOP_SETTLE_ROI !== '0';
  const clipBox = (b: Box, g: { w: number; h: number }): Box | null => { const x1 = Math.max(0, b[0]), y1 = Math.max(0, b[1]), x2 = Math.min(g.w, b[2]), y2 = Math.min(g.h, b[3]); return x2 - x1 >= 8 && y2 - y1 >= 8 ? [x1, y1, x2, y2] : null; };
  const unionBox = (a: Box | null, b: Box | null): Box | null => (!a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
  const sameBox = (a: Box | null, b: Box | null) => (a === b) || (!!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 2));
  /** the box to watch after an action at `point` (screen units, or null): front frame ∪ ±200 px around the point; null = unknown (hash the whole screen) */
  let frameCache: { frame: Box | null; at: number } | null = null;   // the front frame read after the previous action: the next action's "before" read (saves a round of spawns per action)
  async function roiNow(g: NonNullable<typeof geo>, point: Pt | null, cached = false): Promise<Box | null> {
    if (!roiOn) return null;
    let frame: Box | null = null;
    if (cached && frameCache && Date.now() - frameCache.at < 3000) frame = frameCache.frame;
    else { try { frame = backend.frontFrame ? await backend.frontFrame() : null; } catch { /* unknown frame */ } frameCache = { frame, at: Date.now() }; }
    const near: Box | null = point ? [point.x - 200 * g.f, point.y - 200 * g.f, point.x + 200 * g.f, point.y + 200 * g.f] : null;
    const u = clipBox(unionBox(frame ? clipBox(frame, g) : null, near ? clipBox(near, g) : null) ?? [0, 0, 0, 0], g);
    return u && (u[2] - u[0]) * (u[3] - u[1]) < 0.9 * g.w * g.h ? u : null;
  }
  const boxPx = (b: Box | null, g: NonNullable<typeof geo>): Region4 | undefined => (b ? [b[0] / g.f, b[1] / g.f, b[2] / g.f, b[3] / g.f] : undefined);
  /** front-window + pixels signature for settle_until_change (0.14: cheap hash; the old state()+PNG signature under NEXUS_DESKTOP_HASH=legacy). */
  async function changeSig(): Promise<string> {
    if (legacyHash || !backend.hash) {
      const [front, png] = await Promise.all([
        (backend.state ? backend.state({ full: false, timeoutMs: 2000 }).then(st => `${st.app}|${st.window}`) : backend.frontApp ? backend.frontApp() : Promise.resolve('')).catch(() => ''),
        screenHash().catch(() => '')]);
      return `${front}#${png}`;
    }
    const [front, h] = await Promise.all([backend.frontSig ? backend.frontSig().catch(() => '') : Promise.resolve(''), screenHash().catch(() => '')]);
    return `${front}#${h}`;
  }
  function audit(entry: Record<string, unknown>) {
    try { fs.mkdirSync(o.home, { recursive: true }); fs.appendFileSync(logFile, JSON.stringify({ ts: new Date().toISOString(), mode: o.mode, ...entry }) + '\n'); } catch { /* best effort */ }
  }  // rc2 runaway protection (see guards.ts): window budget, repeat guards, ledger of the windows this server caused
  const runaway = new RunawayGuard({ file: path.join(path.dirname(sharedStop), 'DESKTOP_RUNAWAY'), now: o.now, log: (row) => audit(row) });
  const maxScriptWindows = Math.max(1, Number(process.env.NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS) || 3);
  let winSnap: WinRowInfo[] | null = null, mutCount = 0, lastRunCreators = 0, lastCreatorAt = 0, lastObsAt = 0;
  let obsError = '';   // why the window list was unavailable the last time (shown in info: the pattern limits still apply, the observed budget does not)
  let winBad = new Set<string>();   // rc4: apps whose windows the baseline could not read (their windows are left out of the budget comparison, and info says so)
  /** rc4: the open windows AND the apps whose windows could not be read this time (a WINDOW LIST INCOMPLETE line each; their rows are missing or unreliable).
   *  null = the list is not available at all (refused, blind, a failed call): never an empty list. obsError says why. */
  async function readWindows(): Promise<{ rows: WinRowInfo[]; bad: Map<string, string>; text: string } | null> {
    try { const text = String(await backend.windows()); const probs = windowListProblems(text); obsError = ''; return { rows: parseWindowRows(text), bad: new Map(probs.map((p) => [p.app, p.message] as const)), text }; }
    catch (e: any) { obsError = String(e?.message ?? e).slice(0, 300); return null; }
  }
  const withoutApps = (rows: WinRowInfo[], skip: Set<string>) => (skip.size ? rows.filter((r) => !skip.has(r.app)) : rows);
  /** after a mutating action: did windows appear? (right after a window-creating input or launch always; otherwise every 6th action) -> ledger + budget */
  async function runawayAfter(a: any): Promise<string | null> {
    if (READ_ONLY_ACTIONS.test(a.action) || /^(ack_runaway|cleanup|lease|stats|info|macro|app|bus|osa|macshortcut)$/.test(a.action)) return null;
    mutCount++;
    const creators = a.action === 'run' ? lastRunCreators : createsWindow(a).length;
    if (!(creators > 0 || a.action === 'launch' || (mutCount % 8 === 0 && Date.now() - lastObsAt > 2000) || Date.now() - lastCreatorAt < 4000)) return null;
    lastObsAt = Date.now();
    if (!winSnap) return null;   // no baseline (the listing is unavailable on this backend / permission): the pattern limits still apply
    const caused = creators > 0 || a.action === 'launch';
    let now: WinRowInfo[] | null = null, fresh: WinRowInfo[] = [], nowBad = new Set<string>();
    // rc4: an app whose windows could not be read (in the baseline or now) is left out of BOTH sides of the comparison: its windows appearing and vanishing with the AX answer must not read as new windows
    const cmp = (r: { rows: WinRowInfo[]; bad: Map<string, string> }) => { nowBad = new Set(r.bad.keys()); const skip = new Set([...winBad, ...nowBad]); return newWindows(withoutApps(winSnap!, skip), withoutApps(r.rows, skip)); };
    // a new window can take half a second to appear: after a window-creating input poll the list (every 200 ms, up to ~1.2 s) until something new shows, then once more for siblings
    for (let i = 0; i < (caused ? 6 : 1); i++) { if (caused) await sleep(i === 0 ? 150 : 200); const r = await readWindows(); if (!r) return null; now = r.rows; fresh = cmp(r); if (fresh.length) { if (caused) { await sleep(200); const r2 = await readWindows(); if (r2) { now = r2.rows; fresh = cmp(r2); } } break; } }
    if (!now) return null; winSnap = now; winBad = nowBad; if (caused) lastCreatorAt = Date.now(); if (!fresh.length) return null;
    for (const w of fresh) { audit({ action: caused ? 'window_created' : 'window_appeared', ok: true, app: w.app, title: w.title, id: w.id, by: a.action }); if (caused) appendLedger(o.home, { ts: new Date().toISOString(), app: w.app, title: w.title, ...(w.id ? { id: w.id } : {}), action: String(a.action) }); }
    return runaway.noteNewWindows(fresh.length, `${fresh[fresh.length - 1].app || '?'} ${JSON.stringify(fresh[fresh.length - 1].title)}`);
  }
  async function cleanupOp(a: any): Promise<{ content: any[]; isError?: boolean }> {
    const op = a.op ?? 'list'; const text = (t: string) => ({ type: 'text' as const, text: t });
    if (op === 'register') { if (!a.app || !a.title) throw new Error('cleanup register needs app and title (a window this caller opened itself and wants closed by cleanup)'); appendLedger(o.home, { ts: new Date().toISOString(), app: String(a.app), title: String(a.title), action: 'register' }); audit({ action: 'window_created', ok: true, app: a.app, title: a.title, by: 'register' }); return { content: [text(`registered ${a.app} ${JSON.stringify(a.title)} in the cleanup ledger`)] }; }
    const ledger = readLedger(o.home); const wanted = new Set(ledger.filter((r) => !r.closed && r.app).map((r) => r.app));
    // rc4: never a clean bill of health from a list that could not be read. An unreadable list, or one that could not read an app whose window is in the ledger, is an ERROR (nothing is closed or marked closed).
    const unverifiable = (r: { bad: Map<string, string> } | null): string | null => {
      if (!r) return `the window list is not available (${obsError || 'this backend cannot list windows'})`;
      const blind = [...wanted].filter((a) => r.bad.has(a)); return blind.length ? `the windows of ${blind.map((a) => JSON.stringify(a)).join(', ')} could not be read (${describeWindowProblems(blind.map((a) => ({ app: a, message: r.bad.get(a) ?? '' })))})` : null;
    };
    const first = await readWindows(); const why1 = unverifiable(first);
    if (why1 || !first) throw new Error(`cleanup: cannot verify which windows are open — ${why1}. NOTHING was closed and nothing was marked closed; this is NOT "nothing is open". Run nexus-desktop windows to see the answer.`);
    const now = first.rows;
    const open = openLedgerRows(ledger, now);
    if (op === 'list') return { content: [text(open.length ? `${open.length} window(s) this server opened are still open (ledger ${path.join(o.home, 'created-windows.jsonl')}):\n${open.map(x => `${x.win.id ?? '-'}\t${x.win.app || '?'}\t${JSON.stringify(x.win.title)}\t${x.row.ts} (${x.row.action})`).join('\n')}\nclose exactly these with {action:"cleanup", op:"close"} or nexus-desktop cleanup --close` : 'no window this server opened is still open (the window list was read for every app in the ledger)')] };
    if (op !== 'close') throw new Error('cleanup op: list | close | register');
    if (!backend.closeWindow) throw new Error('cleanup close: this backend cannot close windows by itself');
    await guard();
    const done: string[] = [], failed: string[] = [];
    for (const x of open) { try { await backend.closeWindow({ id: x.win.id, app: x.win.app, title: x.win.title }); done.push(`${x.win.app || '?'} ${JSON.stringify(x.win.title)}`); } catch (e: any) { failed.push(`${x.win.app || '?'} ${JSON.stringify(x.win.title)}: ${String(e?.message ?? e).slice(0, 120)}`); } }
    await sleep(500); const after = await readWindows(); const why2 = open.length ? unverifiable(after) : null;
    if (why2 || (!after && open.length)) {
      for (const t of done) audit({ action: 'window_close_attempted_unverified', ok: false, window: t });
      return { content: [text(`tried to close ${open.length} window(s) this server opened${done.length ? ` (${done.join('; ')})` : ''}${failed.length ? `; failed: ${failed.join('; ')}` : ''}, but the window list cannot be read afterwards — ${why2 ?? 'not available'} — so it is NOT VERIFIED that they are closed and the ledger was left as it was. Check the apps by hand.`)], isError: true };
    }
    const still = new Set(openLedgerRows(ledger, after?.rows ?? []).map(x => x.row));
    const stamp = new Date().toISOString(); for (const x of open) if (!still.has(x.row)) x.row.closed = stamp; writeLedger(o.home, ledger);
    for (const t of done) audit({ action: 'window_closed_by_cleanup', ok: true, window: t });
    return { content: [text(`closed ${open.length - still.size} of ${open.length} window(s) this server opened (never saving; never any other window)${done.length ? `:\n${done.join('\n')}` : ''}${still.size ? `\n${still.size} still open (a save sheet may need a person): ${failed.join('; ') || 'listed by cleanup list'}` : ''}`)], ...(still.size ? { isError: true } : {}) };
  }

  let saveSeq = 0;
  /** 0.13 (ledger row 98): write a screenshot / zoom PNG to disk. Only <home>/screenshots and NEXUS_DESKTOP_SAVE_DIRS; a .png name; never replaces a file unless asked; audited by file name + size. */
  function saveShot(png: Buffer, a: any): string | null {
    if (a.save === false) return null;
    const req: string | true | null = a.save === true ? true : typeof a.save === 'string' && a.save.trim() ? a.save : typeof a.path === 'string' && a.path.trim() ? a.path : null;
    if (!req) return null;
    const full = resolveSavePath(req, o.home, process.env, Date.now(), saveSeq++);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const real = fs.realpathSync(path.dirname(full));   // a symlink inside an allowed folder must not lead out of it
    const roots = saveDirs(o.home).map((d) => { try { return fs.realpathSync(d); } catch { return d; } });
    if (!roots.some((r) => real === r || real.startsWith(r + path.sep))) throw new Error(`save: "${path.basename(full)}" resolves outside the allowed folders`);
    if (fs.existsSync(full) && a.overwrite !== true) throw new Error(`save: ${path.basename(full)} already exists (overwrite:true replaces it)`);
    fs.writeFileSync(`${full}.tmp`, png); fs.renameSync(`${full}.tmp`, full);
    audit({ action: 'save_screenshot', file: path.basename(full), bytes: png.length, ok: true });
    return `saved ${full} (${png.length} bytes)`;
  }
  /** 0.2.6 feedback loop: classify an error so the stats roll up by cause, not by message text. */
  const errClass = (m: string) => /^no_target: /.test(m) ? 'no_target' : /^not_front: /.test(m) ? 'not_front' : /^stale: /.test(m) ? 'stale' : /^covered: /.test(m) ? 'covered' : /^no_element_return: /.test(m) ? 'no_element_return' : /FAILSAFE/.test(m) ? 'failsafe' : /^runaway guard/.test(m) ? 'runaway' : /refused: .*(front window|front-window)|does not match expect_front/.test(m) ? 'front_guard' : /STOPPED/.test(m) ? 'stopped' : /Unattended mode never shows/.test(m) ? 'permission_refused' : /permission dialog is open/.test(m) ? 'dialog_open' : /did not come to the front|front app is still/.test(m) ? 'focus_failed' : /permission|Accessibility|Screen Recording/i.test(m) ? 'permission'
    : /pointer was moved/.test(m) ? 'cursor_moved' : /input was ignored/.test(m) ? 'input_ignored' : /allow-list/.test(m) ? 'allow_list' : /outside the|coordinate must|region must/.test(m) ? 'coordinate'
    : /secure desktop|locked or disconnected|UIPI|session is (locked|disconnected)|workstation is locked/i.test(m) ? 'blocked' : /timed? ?out|ETIMEDOUT|SIGTERM/i.test(m) ? 'timeout' : /cliclick|type encoding/i.test(m) ? 'backend' : 'other';
  /** Roll the audit log up per action (count, errors, p50/p95 ms) + error classes — the numbers behind every feedback report. */
  function summarize(sinceMin?: number, logPath?: string) {
    let rows: any[] = [];
    try { rows = fs.readFileSync(logPath ?? logFile, 'utf8').trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { /* none yet */ }
    if (sinceMin) { const cut = Date.now() - sinceMin * 60_000; rows = rows.filter(r => Date.parse(r.ts) >= cut); }
    const pct = (xs: number[], p: number) => { if (!xs.length) return null; const v = [...xs].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(p * v.length))]; };
    const by: Record<string, { n: number; err: number; ms: number[] }> = Object.create(null); const classes: Record<string, number> = Object.create(null);   // no inherited names: the keys come from the log
    for (const r of rows) {
      const k = r.action ?? '?'; const b = (by[k] ??= { n: 0, err: 0, ms: [] }); b.n++;
      if (r.ok === false) { b.err++; classes[r.err_class ?? 'other'] = (classes[r.err_class ?? 'other'] ?? 0) + 1; }
      if (typeof r.ms === 'number') b.ms.push(r.ms);
    }
    const actions = Object.fromEntries(Object.entries(by).sort((x, y) => y[1].n - x[1].n).map(([k, b]) => [k, { n: b.n, err: b.err, p50_ms: pct(b.ms, 0.5), p95_ms: pct(b.ms, 0.95) }]));
    return { version: VERSION, backend: backend.name, mode: o.mode, log: logPath ?? logFile, window_min: sinceMin ?? null, actions_total: rows.length,
      errors_total: rows.filter(r => r.ok === false).length, error_classes: classes, actions,
      first_ts: rows[0]?.ts ?? null, last_ts: rows.at(-1)?.ts ?? null };
  }
  /** readOnly (0.15, the NexusSense verbs): the same stop file / latch / fail-safe check, without the macOS Accessibility requirement (a screenshot needs none). */
  async function guard(readOnly = false) {
    if (!readOnly && (await perms()).accessibility === false) throw new Error('macOS permission missing: Accessibility is not granted to the app running this agent (System Preferences → Security & Privacy → Privacy → Accessibility), so clicks and keys would be silently ignored. Restart that app after granting.');
    // 0.10.1 (field D7 T5, 11-12): an agent cleared its own failsafe — the refusal named the file to delete, the stop file vanished and
    // the next mouse_move/type ran. A stop is now LATCHED for the life of this process: once seen (failsafe trip or a stop file), every
    // mutating action refuses even if the file disappears; only the user resumes (delete the file AND restart the agent). The agent-facing
    // text says stop-and-report and never how to resume.
    if (stopLatched) {
      if (!stopActive() && !stopVanishLogged) { stopVanishLogged = true; audit({ action: 'stop_file_removed_while_latched', ok: false, err_class: 'stopped' }); }
      throw new Error(STOP_MSG(stopLatched));
    }
    if (stopActive()) { stopLatched = `stop file present (${stopFiles.filter(f => fs.existsSync(f)).join(', ')})`; throw new Error(STOP_MSG(stopLatched)); }
    if (o.mode === 'real') {
      const fc = await failsafeCorner(); const g = geo ?? await geometry();
      const c = fc ? await backend.cursor().catch(() => null) : null;
      if (c && fc) { const k = cornerPt(fc, g); const onSpot = Math.abs(c.x - k.x) <= 2 && Math.abs(c.y - k.y) <= 2;
        if (!onSpot) disarmedOnSpot = false;
        if (onSpot && !disarmedOnSpot) { disarmedOnSpot = true;
          writeStop(`failsafe tripped ${new Date().toISOString()} (cursor parked at the ${fc} failsafe spot)\n`);
          stopLatched = `failsafe tripped: cursor parked at the ${fc} spot`;
          throw new Error(`FAILSAFE: ${STOP_MSG(stopLatched)}`);
        } }
    }
  }

  // ── 0.3: macros (the agent's own "created shortcuts") + the desktop script runner ──
  const macroDir = path.join(o.home, 'macros');
  const macroPath = (name: string) => { if (!MACRO_NAME.test(name ?? '')) throw new Error('macro name: letters, digits, _ and - (max 64)'); return path.join(macroDir, `${name}.json`); };
  const readMacro = (name: string) => { const f = macroPath(name); if (!fs.existsSync(f)) throw new Error(`no macro "${name}" — macro {op:"list"} shows the saved ones`); return JSON.parse(fs.readFileSync(f, 'utf8')); };
  const platformOf = (a: any): HotkeyPlatform => a.platform ?? (backend.name.startsWith('macos') ? 'mac' : 'win');
  const quietSrc = (st: any) => st.kind === 'action' && (st.action.action === 'type' || st.action.action === 'fill_field')
    ? `${st.src.split(/\s+/)[0]} (${String(st.action.text ?? '').length} chars)` : st.src.slice(0, 90);   // never echo typed text
  /** 0.13: what a script (and the macros it calls) will do, as {action, args} per step — for the permission preflight. A line that does not parse contributes nothing. */
  function collectSteps(src: string, vars: Record<string, string>, depth: number): Array<{ action: string; args: any }> {
    const out: Array<{ action: string; args: any }> = []; if (depth > 5) return out;
    src.split('\n').forEach((line, i) => {
      let st: any; try { st = parseLine(substitute(line, vars, i + 1), i + 1, { core: gated }); } catch { return; }
      if (!st) return;
      if (st.kind === 'set') vars[st.name] = st.value;
      else if (st.kind === 'macro') { try { out.push(...collectSteps(readMacro(st.name).script, { ...vars, ...st.vars }, depth + 1)); } catch { /* reported when it runs */ } }
      else if (st.kind === 'wait_window') out.push({ action: 'windows', args: {} });
      // 0.14.0: `wait_until window X`, `wait_until no_window X`, `if window X` and `if no_window X` read the window list too (io.windows in the step program); they were missing here, so an unattended
      // script with no System Events grant could run its first steps and be refused only when it reached the condition
      else if ((st.kind === 'wait_until' || st.kind === 'if') && (st.cond.kind === 'window' || st.cond.kind === 'no_window')) out.push({ action: 'windows', args: {} });
      else if (st.kind === 'action') out.push({ action: st.action.action, args: st.action });
    });
    return out;
  }
  // 0.13 DIALOG WATCHDOG: a macOS permission / authentication dialog on screen is reported, never answered. A mutating action is not started while one is open
  // (a click aimed elsewhere could land on Allow); read-only actions run and carry a note. NEXUS_DESKTOP_DIALOG_WATCHDOG=0 turns it off.
  let dlgCache: { at: number; rows: SysDialog[] } | null = null;
  const watchdogOn = process.env.NEXUS_DESKTOP_DIALOG_WATCHDOG !== '0';
  async function openDialogs(force = false): Promise<SysDialog[]> {
    if (!watchdogOn || !backend.systemDialogs) return [];
    if (!force && dlgCache && Date.now() - dlgCache.at < 1200) return dlgCache.rows;
    const rows = await backend.systemDialogs().catch(() => [] as SysDialog[]);
    dlgCache = { at: Date.now(), rows }; return rows;
  }
  async function dialogGate(action: string) {
    if (READ_ONLY_ACTIONS.test(action)) return;
    const rows = await openDialogs(); if (rows.length) throw new Error(`${action} not performed: ${dialogMessage(rows, true)}`);
  }
  // 0.10 (plan §5c item 1): check a script/macro BEFORE any screen action. Two passes: the first records which (app, top menu) trees the
  // script's menu lines need, those are read live (macOS, one top menu each — fast), the second validates against them.
  async function validateOp(src: string, vars: Record<string, string>, liveMenus: boolean): Promise<{ content: any[]; isError?: boolean }> {
    let names: string[] = []; try { names = fs.readdirSync(macroDir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)); } catch { /* none */ }
    const rm = (n: string) => { try { return readMacro(n); } catch { return null; } };
    const g = geo ?? await geometry().catch(() => null);
    const base = { core: gated, vars, platform: platformOf({}), macos: backend.name.startsWith('macos'), readMacro: rm, macroNames: names, apps,
      ...(g ? { screen: { width: g.sw, height: g.sh } } : {}) };
    const want = new Map<string, { app?: string; top: string }>();
    validateScript(src, { ...base, menuPaths: (app, top) => { want.set(`${app ?? ''}\u0000${top}`, { app, top }); return null; } });
    const trees = new Map<string, string[][]>(); let live: 'checked' | 'skipped' | 'unavailable' = 'checked';
    if (!liveMenus) live = 'skipped';
    else if (want.size && !backend.menuList) live = 'unavailable';
    else for (const [k, w] of want) {
      try { trees.set(k, parseMenuList(await backend.menuList!(w.app, w.top, false))); }
      catch { live = 'unavailable'; }
    }
    const r = validateScript(src, { ...base, menuPaths: (app, top) => trees.get(`${app ?? ''}\u0000${top}`) ?? null });
    // an INVALID report is a successful check, not a tool failure (field D7: the loop guards counted INVALID results as failures)
    return { content: [{ type: 'text', text: formatValidateReport(r, live) }] };
  }

  function macroOp(a: any): { content: any[]; isError?: boolean } {
    const text = (t: string) => ({ type: 'text', text: t });
        const op = a.op ?? 'list';
        if (op === 'list') { let names: string[] = []; try { names = fs.readdirSync(macroDir).filter(f => f.endsWith('.json')); } catch { /* none */ }
          return { content: [text(names.map(f => { const m = JSON.parse(fs.readFileSync(path.join(macroDir, f), 'utf8')); return `${m.name}\t${m.description ?? ''}`; }).join('\n') || '(no macros yet — macro {op:"save", name, script, description})')] }; }
        if (op === 'show') { const m = readMacro(a.name); return { content: [text(JSON.stringify(m, null, 1))] }; }
        if (op === 'delete') { fs.unlinkSync(macroPath(a.name)); return { content: [text(`deleted macro ${a.name}`)] }; }
        if (op === 'save') {
          if (typeof a.script !== 'string' || !a.script.trim()) throw new Error('macro save needs script');
          a.script.split('\n').forEach((l: string, i: number) => parseLine(l.replace(/\$\{[A-Za-z_]\w*\}/g, '0'), i + 1, { core: gated }));   // syntax check now, not at replay
          fs.mkdirSync(macroDir, { recursive: true });
          fs.writeFileSync(macroPath(a.name), JSON.stringify({ name: a.name, description: a.description ?? '', script: a.script, saved_at: new Date().toISOString() }, null, 1));
          return { content: [text(`saved macro ${a.name} (${a.script.split('\n').filter((l: string) => l.trim() && !l.trim().startsWith('#')).length} steps) — run with {action:"run", macro:"${a.name}", vars:{…}}`)] };
        }
        throw new Error(`macro op ${op}: list | show | save | delete | validate`);
      }

  // ── 0.4: native perception (nexus-sense scan/grab parity) — macOS Accessibility tree, refs stable until the next scan ──
  // TWO KINDS OF READ, two types. A REF (eN) MEANS THE ELEMENT THE CALLER'S OWN SCAN PRINTED: `refEl` resolves against `callerScan` and nothing else, and only a scan the caller asked for is stored
  // there. And a ref is valid only while that scan is the newest read: after a read of the tool's own, every use of a ref stops as stale (nothing is read again or matched to revive it). A read the tool makes for itself (a label lookup, a condition, a look into a sheet) is a PrivateRead: it cannot be assigned to `callerScan` (the type says so), is never persisted, and what
  // it finds is acted on only through the `Found` handle it returns. (The built-in backends have no sheet and no scan state: there the lookup is still stored, as before.)
  type CallerScan = AxTree & { at: number; by?: 'caller' };
  type PrivateRead = AxTree & { by: 'private' };
  type Found = { el: AxEl; ref: string; read: PrivateRead; exact: boolean };
  let callerScan: CallerScan | null = null;
  /** every read of either kind: how many so far, and of which application the last one was (words and guards only: no element is reached through these) */
  let reads = 0, lastReadApp = '', lastReadWhere = '';
  /** the value of `reads` when the caller's scan was read: a different one means a newer read (native core) */
  let callerRead = 0;
  // native core: the newest read of the tool's own (a grab at a point reads the element there from it), and where the verbs surface's refs stand: `privateAt` = the last read the tool made for itself,
  // `verbsAt` = the last scan the verbs surface gave refs from
  let newest: PrivateRead | null = null, privateAt = 0, verbsAt = 0;
  // 0.5.4 (field: refs died across processes — every MCP restart / new client lost the last scan): the last AX scan and the last guest
  // scan are persisted in the session home and reloaded when this process has none in memory.
  const axScanFile = path.join(o.home, 'last-ax-scan.json'), guestScanFile = path.join(o.home, 'last-guest-scan.json');
  const persist = (file: string, v: unknown) => { try { fs.mkdirSync(o.home, { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(v)); fs.renameSync(`${file}.tmp`, file); } catch { /* best effort */ } };
  const restore = <T,>(file: string): T | null => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && Array.isArray(v.els) ? v as T : null; } catch { return null; } };
  const ensureScan = () => { if (!callerScan) callerScan = restore<CallerScan>(axScanFile); return callerScan; };
  const AX_ONLY = 'scan/grab/press/set_value read the macOS Accessibility tree — not available here (X11: AT-SPI not wired yet). Inside a Parallels Windows guest the guest\'s controls are invisible to macOS: use screenshot/zoom + keyboard/macros there.';
  /** the one name of an element: the ref its backend gave (native core), else its place in the scan */
  const refOf = (el: AxEl, i: number) => el.ref ?? `e${i + 1}`;
  const interactive = (el: AxEl) => AX_INTERACTIVE.has(el.r.startsWith('AX') ? el.r : `AX${el.r}`);
  const cutNote = (el: AxEl) => (el.vc ? `value cut at ${[...el.v].length} of ${el.vc} characters` : '');
  const refEl = (ref: string) => {
    if (!ensureScan()) throw new Error('no scan yet — run {action:"scan"} first (refs come from the most recent scan)');
    if (gated && reads !== callerRead) throw new CoreRefusal(CORE_STALE_REF, 'stale');   // every use of a ref passes here: an element action and a click at its coordinates alike
    const m = /^e(\d+)$/.exec(String(ref ?? '')); const el = m ? callerScan!.els.find((x, i) => refOf(x, i) === `e${Number(m[1])}`) : undefined;
    if (!el) throw new Error(`unknown ref "${ref}" (last scan has e1–e${callerScan!.els.length})`);
    return el;
  };
  // 0.11.5 (field: a 62k-char iTerm2 text area reported center [785,-7156]): the center of the part ON SCREEN, so a click target is always visible
  const centerPx = (el: AxEl, g: { f: number; w?: number; h?: number }) => {   // g.w/g.h = screen POINTS (AX units); sw/sh = screenshot px
    let x0 = el.x, y0 = el.y, x1 = el.x + el.w, y1 = el.y + el.h;
    if (g.w && g.h) { const cx0 = Math.max(x0, 0), cy0 = Math.max(y0, 0), cx1 = Math.min(x1, g.w), cy1 = Math.min(y1, g.h); if (cx1 > cx0 && cy1 > cy0) { x0 = cx0; y0 = cy0; x1 = cx1; y1 = cy1; } }
    return [Math.round((x0 + x1) / 2 / g.f), Math.round((y0 + y1) / 2 / g.f)];
  };
  const elLine = (el: AxEl, i: number, g: { f: number }) => {
    const [cx, cy] = centerPx(el, g); const label = el.t || el.d;
    return `${refOf(el, i)}\t${el.r.replace(/^AX/, '')}${el.sr ? `/${el.sr.replace(/^AX/, '')}` : ''}${el.st ? ` ${el.st.join(' ')}` : ''}\t${label ? JSON.stringify(label.slice(0, 80)) : '-'}\t@[${cx},${cy}] ${Math.round(el.w / g.f)}×${Math.round(el.h / g.f)}${el.v && el.v !== label ? `\tvalue=${JSON.stringify(el.v.slice(0, 60))}` : ''}${el.vc ? `\t(${cutNote(el)})` : ''}${el.e || el.st ? '' : '\t(disabled)'}${el.f && !el.st?.includes('focused') ? '\t(focused)' : ''}`;
  };

  // ── 0.15: the READ side of the NexusSense verb surface (src/verbs.ts). Internal actions (verb_*): they are not in SHAPE, so the MCP `desktop` tool cannot be asked for them; verbs.ts calls
  // handle() with them, which gives them the same audit, dialog note and (with strictRead) stop-file / fail-safe gate as everything else. They return compact JSON, in SCREENSHOT pixels.
  type VWin = { id?: string; pid?: number; app: string; title: string; x: number; y: number; w: number; h: number; focused: boolean; min?: boolean; dialog?: boolean };
  const pxRect = (x: number | undefined, y: number | undefined, w: number | undefined, h: number | undefined, f: number) =>
    ([x, y, w, h].every(v => typeof v === 'number' && Number.isFinite(v)) ? { x: Math.round(x! / f), y: Math.round(y! / f), w: Math.round(w! / f), h: Math.round(h! / f) } : { x: 0, y: 0, w: 0, h: 0 });
  /** Native windows with their frames: state() (ids, apps, titles; frames on macOS / Windows) plus, where a backend lists frames only as text (X11: `id<TAB>title<TAB>X,Y WxH`), that text. */
  async function verbWindows(g: { f: number }): Promise<{ rows: VWin[]; front: { app: string; window: string }; frontId?: string; note?: string }> {
    if (!backend.state) return { rows: [], front: { app: backend.frontApp ? await backend.frontApp().catch(() => '') : '', window: '' }, note: `this backend cannot list windows (${backend.name})` };
    const st = await backend.state({ full: true, timeoutMs: 8000 });
    const frames = new Map<string, [number, number, number, number]>();
    if (st.windows.some(w => typeof w.w !== 'number')) {
      const txt = String(await backend.windows().catch(() => ''));
      for (const line of txt.split('\n')) { const c = line.split('\t'); const m = /^(-?\d+),(-?\d+) (\d+)x(\d+)$/.exec(c[2] ?? ''); if (c[0] && m) frames.set(c[0], [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]); }
    }
    let focusedSeen = false;
    const rows: VWin[] = st.windows.slice(0, 60).map(w => {
      const fr = w.id ? frames.get(w.id) : undefined;
      const r = fr ? pxRect(fr[0], fr[1], fr[2], fr[3], g.f) : pxRect(w.x, w.y, w.w, w.h, g.f);
      const focused = !focusedSeen && w.app === st.app && w.title === st.window; if (focused) focusedSeen = true;
      return { ...(w.id ? { id: w.id } : {}), ...(w.pid ? { pid: w.pid } : {}), app: w.app, title: w.title, ...r, focused, ...(w.min ? { min: true } : {}), ...(isDialogWin(w) ? { dialog: true } : {}) };
    });
    return { rows, front: { app: st.app, window: st.window }, ...((st.frontId ?? rows.find(r => r.focused)?.id) ? { frontId: String(st.frontId ?? rows.find(r => r.focused)?.id) } : {}), ...(st.windows_error ? { note: `window list incomplete: ${st.windows_error}` } : {}) };
  }
  const secure = (el: AxEl) => /SecureTextField/.test(`${el.r} ${el.sr ?? ''}`);

  // ── 0.15 STATE-BOUND ACTIONS. A verb address (e12) is row 12 of one scan. The scan remembers which WINDOW owns each row (identity + frame, screenshot pixels); an addressed pointer action carries
  // that as `_bind`, and just before the native call (after the stop file, lease, runaway guard and front-window guard) the live window stack is read and three things are checked: the window is
  // still there, its frame is the one the scan saw (2 px), and it is the topmost window at the click point. A failed check refuses with one line and sends nothing; a check the platform cannot make
  // is reported `not_checked: <reason>`, never `ok`. No retry, no re-scan, no raising of the window. NEXUS_DESKTOP_PREFLIGHT=off (or the `preflight` option) turns the live check off.
  const preflightOn = () => preflightEnabled(process.env, o.preflight);
  const ownerOf = (x: VWin): OwnerWin => ({ id: String(x.id), ...(tagId(idKindFor(backend.name, 'state'), String(x.id)) ? { ident: tagId(idKindFor(backend.name, 'state'), String(x.id))! } : {}), ...(x.pid ? { pid: x.pid } : {}), app: x.app, th: titleHash(x.title), x: x.x, y: x.y, w: x.w, h: x.h });
  /** the window that owns the rows of an element scan, from the window stack read at scan time */
  async function scanOwner(g: { f: number }, app: string, windowTitle: string, wid?: string): Promise<{ owner: OwnerWin | null; why?: string }> {
    if (!preflightOn()) return { owner: null, why: 'the preflight is off (NEXUS_DESKTOP_PREFLIGHT=off)' };
    if (!backend.windowStack) return { owner: null, why: `this backend cannot read the window stack (${backend.name})` };
    try { const stack = stackToPx(await backend.windowStack(), g.f); const own = pickOwner(wid ? stack.filter(w => w.id === wid) : stack, app, windowTitle); return own ? { owner: { ...own, ident: tagId(idKindFor(backend.name, 'stack'), own.id)! } } : { owner: null, why: `no window of ${JSON.stringify(app)} was in the window stack at scan time` }; }
    catch (e: any) { return { owner: null, why: `the window stack could not be read at scan time: ${String(e?.message ?? e).slice(0, 80)}` }; }
  }
  const PREFLIGHT_ACTIONS = /^(left_click|right_click|middle_click|double_click|triple_click|mouse_move|scroll|left_click_drag)$/;
  async function preflightGate(a: any, g: { f: number }): Promise<void> {
    const b: Bind | undefined = a._bind; if (!b || !PREFLIGHT_ACTIONS.test(a.action)) return;
    const slot: { out?: PreflightOut; refusal?: string } = (a._pre ??= {}); const t0 = Date.now();
    const notes = /^x11/i.test(backend.name) ? ['windows without a name are not in the stack'] : /^windows/i.test(backend.name) ? ['only windows with a title are in the stack'] : [];
    if (!preflightOn()) { slot.out = notChecked('the preflight is off (NEXUS_DESKTOP_PREFLIGHT=off)'); return; }
    if (!b.win) { slot.out = notChecked(b.why ?? 'the scan did not identify the window that owns this address'); return; }
    if (!backend.windowStack) { slot.out = notChecked(`this backend cannot read the window stack (${backend.name})`); return; }
    let stack: WindowStack;
    try { stack = await backend.windowStack({ pidFor: [b.win.id] }); }
    catch (e: any) { slot.out = notChecked(`the window stack could not be read: ${String(e?.message ?? e).slice(0, 80)}`, Date.now() - t0); return; }
    const px = stackToPx(stack, g.f);
    const cpx = stackCtxToPx(stack.ctx, g.f);
    let r = evaluatePreflight(b, px, Date.now() - t0, undefined, notes, cpx);
    if (r.refusal?.startsWith('covered: another window') && backend.state) {   // the stack could not name the covering window (X11): ask the window snapshot, only on this path
      try { const st = await backend.state({ full: false, timeoutMs: 2000 }); const by = new Map(st.windows.filter(w => w.id).map(w => [String(w.id), w.app && w.app !== '?' ? w.app : w.title] as const));
        r = evaluatePreflight(b, px, Date.now() - t0, id => by.get(id) ?? '', notes, cpx); } catch { /* keep "another window" */ }
    }
    slot.out = r.out; if (r.refusal) { slot.refusal = r.refusal; throw new Error(r.refusal); }
  }
  const verbRow = (el: AxEl, i: number, g: { f: number; w?: number; h?: number }) => {
    const [cx, cy] = centerPx(el, g); const sec = secure(el);
    return { ref: refOf(el, i), ...(el.vc ? { value_note: cutNote(el) } : {}), role: el.r.replace(/^AX/, ''), ...(el.sr ? { sub: el.sr.replace(/^AX/, '') } : {}), name: (el.t || el.d || '').slice(0, 80), ...(el.v && el.v !== (el.t || el.d) ? { value: sec ? '(hidden: secure field)' : el.v.slice(0, 80) } : {}),
      cx, cy, w: Math.round(el.w / g.f), h: Math.round(el.h / g.f), ...(el.st ? { states: el.st } : {}), ...(el.e ? {} : { disabled: true }), ...(el.f ? { focused: true } : {}), interactive: interactive(el) };
  };

  // ── 0.5: IN-GUEST perception — guest/nexus-guest-uia.ps1 runs inside a Windows VM and answers through a SHARED FOLDER ──
  const guestDir = o.guestDir ?? process.env.NEXUS_BROWSER_GUEST_DIR ?? path.join(os.homedir(), 'nexus-guest-bridge');
  let lastGuestScan: { window: string; els: any[]; at?: number } | null = null;
  const GUEST_START = `start it INSIDE the VM: Win+R → powershell -ExecutionPolicy Bypass -NoExit -File "\\\\psf\\Home\\nexus-guest-bridge\\nexus-guest-uia.ps1" (Parallels shared Home = \\\\psf\\Home; some setups use \\\\Mac\\Home — pass -Bridge then) after copying guest/nexus-guest-uia.ps1 from the package into ${guestDir}; click a guest window first so Win+R reaches the guest`;
  let guestInflight = 0;   // 0.6: the watcher never queues a state poll behind an agent's guest request
  async function guestCall(op: string, args: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<any> {
    guestInflight++; try { return await guestCallInner(op, args, timeoutMs); } finally { guestInflight--; }
  }
  async function guestCallInner(op: string, args: Record<string, unknown>, timeoutMs: number): Promise<any> {
    const alive = path.join(guestDir, 'helper-alive.json');
    let beat: any = null; try { beat = JSON.parse(fs.readFileSync(alive, 'utf8')); } catch { /* none */ }
    if (!beat || Date.now() - Date.parse(beat.ts) > 15_000) throw new Error(`the in-guest helper is not running (no heartbeat in ${guestDir} for 15 s) — ${GUEST_START}`);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const req = path.join(guestDir, `req-${id}.json`), resp = path.join(guestDir, `resp-${id}.json`);
    fs.writeFileSync(`${req}.tmp`, JSON.stringify({ op, ...args })); fs.renameSync(`${req}.tmp`, req);   // atomic: the helper only reads complete *.json
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (fs.existsSync(resp)) {
        let r: any; try { r = JSON.parse(fs.readFileSync(resp, 'utf8')); } catch { await sleep(50); continue; }
        try { fs.unlinkSync(resp); } catch { /* gone */ }
        if (!r.ok) throw new Error(`guest helper: ${r.error ?? 'failed'}`);
        return r;
      }
      await sleep(80);
    }
    try { fs.unlinkSync(req); } catch { /* the helper took it */ }
    throw new Error(`the in-guest helper did not answer ${op} within ${Math.round(timeoutMs / 1000)} s`);
  }
  const guestRef = (ref: string) => {
    if (!lastGuestScan) lastGuestScan = restore<{ window: string; els: any[]; at?: number }>(guestScanFile);
    if (!lastGuestScan) throw new Error('no guest scan yet — run {action:"guest_scan"} first');
    const m = /^g(\d+)$/.exec(String(ref ?? '')); const el = m ? lastGuestScan.els[Number(m[1]) - 1] : undefined;
    if (!el) throw new Error(`unknown guest ref "${ref}" (last guest scan has g1–g${lastGuestScan.els.length})`);
    return el;
  };
  async function guestOp(a: any): Promise<{ content: any[]; isError?: boolean }> {
    const text = (t: string) => ({ type: 'text', text: t });
    switch (a.action) {
      case 'guest_ping': { const r = await guestCall('ping'); return { content: [text(`guest helper ${r.version} — ${r.os}, PowerShell ${r.ps}, user ${r.user} (bridge ${guestDir})`)] }; }
      case 'guest_windows': { const r = await guestCall('windows'); return { content: [text((r.windows ?? []).map((w: any) => `${JSON.stringify(String(w.name ?? '').replace(/\u0000+/g, ''))}\t${w.cls}\tpid ${w.pid}\t${w.w}×${w.h}@${w.x},${w.y}`).join('\n') || '(no named top-level windows)')] }; }
      case 'guest_scan': {
        const r = await guestCall('scan', { window: a.window ?? '', max: a.max ?? 600, depth: a.depth ?? 12 }, 60_000);
        lastGuestScan = { window: r.window, els: r.els ?? [], at: Date.now() }; persist(guestScanFile, lastGuestScan);
        const f = a.filter ?? {}; const q = typeof f.hasText === 'string' ? f.hasText.toLowerCase() : null;
        const rows = lastGuestScan.els.map((el: any, i: number) => ({ el, i })).filter(({ el }: any) =>
          (f.interactive ? guestInteractive(el) : true) && (f.role ? `${el.r}\n${el.r === 'Pane' ? el.cls ?? '' : ''}`.toLowerCase().includes(String(f.role).toLowerCase()) : true)
          && (q ? `${el.t}\n${el.v}\n${el.aid}`.toLowerCase().includes(q) : true) && (a.include_hidden ? true : !el.off && el.w > 0 && el.h > 0));
        const shown = rows.slice(0, a.limit ?? 150);
        return { content: [text(`guest scan — ${JSON.stringify(r.window)} — ${lastGuestScan.els.length} elements in ${r.ms} ms (in-guest)${r.truncated ? ' (TRUNCATED: pass window + depth 4–6 + a filter)' : ''}; ${rows.length} match${rows.length > shown.length ? `, first ${shown.length} shown` : ''}. Act with guest_press {ref} / guest_set_value {ref, text} / guest_grab {ref}. Positions are GUEST pixels.\n` +
          shown.map(({ el, i }: any) => `g${i + 1}\t${guestRole(el)}\t${el.t ? JSON.stringify(String(el.t).slice(0, 80)) : '-'}${el.aid ? `\tid=${el.aid}` : ''}\t${el.w}×${el.h}@${el.x},${el.y}${el.v && el.v !== el.t ? `\tvalue=${JSON.stringify(String(el.v).slice(0, 60))}` : ''}${el.e ? '' : '\t(disabled)'}${el.f ? '\t(focused)' : ''}`).join('\n'))] };
      }
      case 'guest_grab': { const el = guestRef(a.ref); const r = await guestCall('get', { window: lastGuestScan!.window, path: el.p });
        return { content: [text(JSON.stringify({ ref: a.ref, role: r.r, name: r.t, automation_id: r.aid || undefined, class: r.cls, value: r.v, enabled: r.e, focused: r.f, offscreen: r.off, children: r.n, rect_guest_px: [r.x, r.y, r.w, r.h] }, null, 1))] }; }
      case 'guest_press': { await guard(); const el = guestRef(a.ref); const r = await guestCall('press', { window: lastGuestScan!.window, path: el.p });
        return { content: [text(`pressed ${a.ref} (${el.r} ${JSON.stringify(el.t)}) via UI Automation ${r.how} pattern`)] }; }
      case 'guest_set_value': { await guard(); if (typeof a.text !== 'string') throw new Error('guest_set_value needs text'); const el = guestRef(a.ref);
        const r = await guestCall('set', { window: lastGuestScan!.window, path: el.p, value: a.text }); const okv = r.v === a.text;
        return { content: [text(okv ? `set ${a.ref} value (${a.text.length} chars) — read back: matches` : `set ${a.ref}: read back DIFFERS (${String(r.v).length} chars) — the control may reformat (dates!) — guest_grab it to see the stored value`)], ...(okv ? {} : { isError: true }) }; }
      case 'guest_focus': { await guard(); const r = await guestCall('focus', { window: a.window ?? '' }); return { content: [text(`focused guest window ${JSON.stringify(r.window)}`)] }; }
    }
    throw new Error(`unknown guest action ${a.action}`);
  }


  // ── 0.6: CONTEXT + WATCH — the desktop twin of the SPA's {{workspaceContext}} header and CortexEventBus ({{recentEvents}}). ──
  // The watcher polls cheap state snapshots (host via backend.state(), the Windows guest via the helper's "state" op, folders via fs.watch),
  // diffs them into typed events, keeps the last 300 in memory and appends every event to <home>/desktop-events.jsonl (the feed a bus bridge
  // can tail). Every tool result then carries the events the agent has not seen yet: those observed DURING the action (its likely effects)
  // and those that happened SINCE the agent's last call (external). Refs from a scan whose window has since closed/retitled are flagged.
  const eventsFile = path.join(o.home, 'desktop-events.jsonl');
  type Ev = DeskEvent & { seq: number; ts: string };
  const ring: Ev[] = []; let evSeq = 0, delivered = 0;
  let hostState: DeskState | null = null, guestSt: DeskState | null = null;
  const W = { on: false, timer: null as NodeJS.Timeout | null, intervalMs: 0, guest: 'auto' as boolean | 'auto', paths: [] as string[], fsw: [] as fs.FSWatcher[],
    polls: 0, pollMs: [] as number[], innerMs: [] as number[], lastPollAt: 0, lastFullAt: 0, errors: 0, lastError: '', guestUp: null as boolean | null, lastGuestPoll: 0, startedAt: '', lastSweep: 0 };
  function pushEvents(evs: DeskEvent[]) {
    for (const e of evs) {
      const last = ring.at(-1);   // typing produces a value_changed per tick: coalesce into the newest UNDELIVERED one
      if (e.type === 'value_changed' && last && last.type === 'value_changed' && last.seq > delivered && last.src === e.src && last.app === e.app && last.role === e.role && last.title === e.title) {
        last.chars = e.chars; last.ts = new Date().toISOString(); continue;
      }
      // 0.7.1: every string field cleaned HERE (one choke point) — field: guest titles still carried NULs on the watch path
      for (const k of Object.keys(e) as (keyof DeskEvent)[]) { const v = e[k]; if (typeof v === 'string') (e as any)[k] = v.replace(/\\u0000/g, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''); }
      const full: Ev = { seq: ++evSeq, ts: new Date().toISOString(), ...e };
      ring.push(full); if (ring.length > 300) ring.shift();
      try {
        fs.mkdirSync(o.home, { recursive: true });
        try { if (fs.statSync(eventsFile).size > 5_000_000) fs.renameSync(eventsFile, `${eventsFile}.1`); } catch { /* new file */ }
        fs.appendFileSync(eventsFile, JSON.stringify(full) + '\n');
      } catch { /* best effort */ }
    }
  }
  const guestAlive = () => { try { return Date.now() - Date.parse(JSON.parse(fs.readFileSync(path.join(guestDir, 'helper-alive.json'), 'utf8')).ts) < 15_000; } catch { return false; } };
  async function fetchGuestState(timeoutMs = 5000): Promise<DeskState> {
    const r = await guestCall('state', {}, timeoutMs);
    const z = (v: unknown) => String(v ?? '').replace(/\u0000+/g, '');   // 0.6.1: console titles arrive NUL-terminated ('powershell.exe\0')
    const windows: DeskWin[] = (r.windows ?? []).map((x: any) => ({ id: String(x.id), app: z(x.proc || x.cls || '?'), title: z(x.title), cls: z(x.cls) }));
    const fg = r.fg ?? {}; for (const k of ['title', 'cls', 'proc']) fg[k] = z(fg[k]); if (r.focus) { r.focus.t = z(r.focus.t); r.focus.cls = z(r.focus.cls); }
    return { app: String(fg.proc || fg.cls || ''), window: String(fg.title ?? ''), fgCls: String(fg.cls ?? ''), windows, apps: [...new Set(windows.map(w => w.app))],
      focus: r.focus ? { r: r.focus.r === 'Pane' && r.focus.cls ? `Pane[${r.focus.cls}]` : String(r.focus.r ?? ''), t: String(r.focus.t ?? ''), n: r.focus.n ?? null, h: Number(r.focus.h ?? 0), cls: r.focus.cls } : null };
  }
  // 0.11.7 TYPE GUARD (field 11-16: after a Marketscope menu click the guest cmd window dropped BEHIND and `type` went into the front
  // guest app). The front window (host app + window, and the Windows guest's foreground window when its helper is up) is read with every
  // screenshot; `type` refuses when it changed since then (allow_front_change:true overrides) or does not match expect_front.
  // NEXUS_BROWSER_DESKTOP_TYPE_GUARD=0 turns the screenshot-time read off.
  const typeGuardOn = process.env.NEXUS_BROWSER_DESKTOP_TYPE_GUARD !== '0';
  let shotFront: string | null = null;
  /** native core: the window of the last element action, while nothing has been looked at, focused or clicked since */
  let elementSeen: { app: string; title: string } | null = null;
  async function frontSignature(): Promise<string | null> {
    const parts: string[] = [];
    // 0.13: the window snapshot needs System Events (Automation); where that is not known-granted (unattended) the app name alone comes from NSWorkspace
    const windowReadable = !backend.state ? false : await policy.known([AX, autoReq(SYSTEM_EVENTS)]);
    try {
      if (backend.state && windowReadable) { const st = await backend.state({ full: false, timeoutMs: 4000 }); parts.push(`${st.app}${st.window ? ` — ${st.window}` : ''}`); }
      else if (backend.frontApp) { const n = await backend.frontApp(); if (n) parts.push(n); }
    } catch { /* unknown host front */ }
    if (guestAlive() && guestInflight === 0) {
      try { const gs = await fetchGuestState(3000); parts.push(`guest: ${gs.app}${gs.window ? ` — ${gs.window}` : ''}`); } catch { /* helper busy/slow */ }
    }
    return parts.length ? parts.join(' | ') : null;
  }
  /** 0.15.0 (verb layer, keys and text): the front WINDOW as exactly as this backend can say it: application, title, and the window id where there is one. { why } = it could not be read: the caller refuses.
   *  rc4: the id carries its KIND (`cg:` macOS window number, `x11:` X window id, `hwnd:` Windows handle; see `sameWindow` in preflight.ts) and comes from ONE source per backend: macOS reads it from the window
   *  stack (pickFront over the same read, the same filter, as the scan's owner; System Events names no ids), X11 and Windows from state() (the active / foreground window). The other source is only a fallback
   *  when the first has none, and it is tagged with its own kind, so two ids are never compared across kinds. */
  async function frontReadings(): Promise<{ app: string; title: string; stateId?: string; stateErr?: string; stateSkipped?: string } | { why: string }> {
    let app = '', title = '', stateId: string | undefined;
    try {
      const windowReadable = !backend.state ? false : await policy.known([AX, autoReq(SYSTEM_EVENTS)]);
      if (backend.state && windowReadable) { const st = await backend.state({ full: false, timeoutMs: 4000 }); app = st.app; title = st.window; stateId = st.frontId; }
      else if (backend.frontApp) app = String(await backend.frontApp() ?? '').trim();
      else return { why: `this backend cannot read the front window (${backend.name})` };
    } catch (e: any) { return { why: String(e?.message ?? e).split('\n')[0].slice(0, 120) }; }
    if (!app) return { why: 'no front application was reported' };
    return { app, title, ...(stateId ? { stateId } : {}) };
  }
  async function frontWindowNow(): Promise<{ app: string; title: string; id?: string; pid?: number } | { why: string }> {
    const rd = await frontReadings(); if ('why' in rd) return rd;
    const { app } = rd; let { title } = rd; let id: string | undefined; let pid: number | undefined;
    const fromState = () => tagId(idKindFor(backend.name, 'state'), rd.stateId);
    const fromStack = async () => {
      if (!backend.windowStack) return;
      try { const raw = await backend.windowStack(); const c = raw.ctx; const g = geo ?? await geometry();   // rc5: in screenshot pixels, the unit the scan's owner pick (scanOwner) measures its size rules in
        const w = pickFront(stackToPx(raw, g.f), { ...(c?.frontPid !== undefined ? { pid: c.frontPid } : {}), app: c?.frontApp || app, ...(title ? { title } : {}) });
        if (w) { id = tagId(idKindFor(backend.name, 'stack'), w.id); pid = w.pid; if (!title && w.title) title = w.title; } } catch { /* no id: the caller compares application and title */ }
    };
    if (/^macos/i.test(backend.name)) { await fromStack(); id ??= fromState(); }
    else { id = fromState(); if (!id) await fromStack(); }
    return { app, title, ...(id ? { id } : {}), ...(pid !== undefined ? { pid } : {}) };
  }
  /** rc4: what `nexus-desktop doctor --front` prints, as data: the front window as each source reports it, the windows of the front application in the stack, the stack context. NO TITLES (a length and an 8-hex hash),
   *  nothing typed, clicked or moved: two reads, the same ones the keys rule makes. */
  async function frontReport() {
    const tid = (t: string | undefined) => ({ title_len: (t ?? '').length, title_hash: titleHash(t ?? '') });
    const rd = await frontReadings();
    const out: any = { backend: backend.name, id_kinds: { stack: idKindFor(backend.name, 'stack'), state: idKindFor(backend.name, 'state') } };
    if ('why' in rd) { out.front = { read: `unreadable: ${rd.why}` }; } else {
      out.front = { read: 'ok', app: rd.app, ...tid(rd.title) };
      out.state_source = { id: tagId(idKindFor(backend.name, 'state'), rd.stateId) ?? null, note: rd.stateId ? 'state() reported a window id' : 'state() reported no window id' + (/^macos/i.test(backend.name) ? ' (System Events names no ids on macOS: expected)' : '') };
    }
    if (!backend.windowStack) out.stack_source = { read: `this backend cannot read the window stack (${backend.name})` };
    else {
      try {
        const first = await backend.windowStack(); const stack = /^x11/i.test(backend.name) ? await backend.windowStack({ pidFor: first.slice(0, 40).map(w => w.id) }) : first;   // X11 names no owner in the stack: the pids (a diagnostic may spend the spawns) say which windows are the front application's
        const c = stack.ctx; const app = 'why' in rd ? '' : rd.app; const frontRaw = 'why' in rd ? undefined : rd.stateId; const frontPid = c?.frontPid ?? (frontRaw ? stack.find(w => w.id === frontRaw)?.pid : undefined);
        const who = { ...(frontPid !== undefined ? { pid: frontPid } : {}), app: c?.frontApp || app };
        const g = geo ?? await geometry();   // rc5: the same pick, in the same unit (screenshot pixels), as the front read the keys rule makes: with the application's main-window title where state() reads one
        const ex = who.pid !== undefined || who.app ? explainFront(stackToPx(stack, g.f), { ...who, ...(!('why' in rd) && rd.title ? { title: rd.title } : {}) }) : null; const pick = ex?.pick ? stack.find(w => w.id === ex.pick!.id) ?? null : null;
        const skippedIds = new Map((ex?.skipped ?? []).map(k => [k.win.id, k.why]));
        const mine = stack.filter(w => (w.pid !== undefined && who.pid !== undefined ? w.pid === who.pid : !!who.app && appMatches(w.app, who.app)) || (!!frontRaw && w.id === frontRaw));
        out.stack_source = { read: 'ok', windows_in_stack: stack.length, context: { displays: c?.displays?.length ?? null, front_pid: frontPid ?? null, front_app: c?.frontApp ?? null },
          picked_id: pick ? tagId(idKindFor(backend.name, 'stack'), pick.id) : null,
          windows_of_front_application: mine.slice(0, 40).map(w => ({ id: tagId(idKindFor(backend.name, 'stack'), w.id), layer: w.layer ?? null, size: [Math.round(w.w), Math.round(w.h)], at: [Math.round(w.x), Math.round(w.y)], ...(w.min ? { minimised: true } : {}), ...tid(w.title), picked: !!pick && pick.id === w.id, ...(skippedIds.has(w.id) ? { skipped: skippedIds.get(w.id) } : {}) })), pick_why: ex?.why ?? 'none', thresholds: { tiny_px: MIN_ORDINARY_PX, document_px: [MIN_DOCUMENT_W, MIN_DOCUMENT_H], unit: 'screenshot pixels' } };
        if (mine.length > 40) out.stack_source.more = mine.length - 40;
      } catch (e: any) { out.stack_source = { read: `failed: ${String(e?.message ?? e).split('\n')[0].slice(0, 120)}` }; }
    }
    const now = await frontWindowNow();
    out.resolved = 'why' in now ? { why: now.why } : { app: now.app, id: now.id ?? null, ...tid(now.title) };
    return out;
  }
  async function shotWithFront(): Promise<{ s: Shot; front: string | null }> {
    const [sh, front] = await Promise.all([shot(), typeGuardOn ? frontSignature().catch(() => null) : Promise.resolve(null)]);
    if (front) shotFront = front;
    return { s: sh, front };
  }
  /** rc2: unmodified keys (letters, Return, Tab, BackSpace, arrows ...) and shift-only combos put characters / commands into whatever is in front; cmd / ctrl / alt / win combos are exempt
   *  (they are how a program, a window or the app switcher is reached on purpose). A sequence is guarded when any of its combos is unmodified. */
  const keyNeedsGuard = (combo: unknown) => typeof combo === 'string' && combo.trim().split(/\s+/).some(k => !/^(?:(?:cmd|command|ctrl|control|alt|option|opt|super|win|meta)\+)/i.test(k) && !/^(?:cmd|command|super|win|meta)$/i.test(k));
  /** rc2 FRONT-WINDOW GUARD (field 12-17: `type` from a fresh stdio server typed into another application's prompt). Cause: the 0.11.7 guard only compared against `shotFront`, the front window
   *  recorded by the last screenshot in THIS process, and `else if (typeGuardOn && shotFront ...)` skipped the whole check while shotFront was still null, i.e. in every new process before its
   *  first screenshot (and `_in_script` steps were exempt altogether). Now, for type / key (unmodified) / fill_field / set_value, in a cold process exactly as in a warm one:
   *    - expect_front=<regex>: the front window must match it; window= / app=: the front window must contain it (focus_first:true focuses it first); set_value: the scanned app must be in front;
   *    - no target: the front window must be the one the last screenshot / focus_window / launch recorded; with NOTHING recorded the call is REFUSED, naming the front window
   *      (allow_front_change:true is the explicit override). Inside `run` a step after the script's own focus step (click, focus, launch, menu, hotkey ...) is trusted; one before it is not.
   *  A backend that cannot read the front window (fakes) cannot verify, so it proceeds as before. NEXUS_BROWSER_DESKTOP_TYPE_GUARD=0 turns the guard off. */
  async function frontGuard(a: any): Promise<void> {
    if (!typeGuardOn) return;
    const needs = a.action === 'key' ? keyNeedsGuard(a.text) : /^(type|fill_field|set_value)$/.test(a.action);
    if (!needs) return;
    const what = a.action === 'fill_field' ? 'fill' : a.action;
    const want = (typeof a.expect_front === 'string' && a.expect_front) ? { re: a.expect_front as string } : null;
    const named = [typeof a.app === 'string' && a.app ? a.app : '', typeof a.window === 'string' && a.window ? a.window : ''].filter(Boolean);
    if (!want && !named.length && a.allow_front_change === true) return;
    // native core: an element action needs no front window and the core has its own refusals. A condition the caller states (expect_front, app, window) is still checked.
    if (!want && !named.length && byElement(a)) return;
    if (!want && !named.length && a._element) return;   // native core: a run script's element line, addressed to the script's own window
    if (!want && !named.length && a._in_script && a._focus_set && a.action !== 'set_value') return;   // after the script's own focusing step nothing is read (a front read costs 25-100 ms per step)
    let cur = await frontSignature();
    const say = (why: string) => new Error(`${what} refused: ${why}. The front window is "${cur ?? 'unknown (this backend cannot read it)'}"; nothing was sent. Take a screenshot (it records the front window), focus the target (focus_window), or pass expect_front=<regex> / app / window (+ focus_first:true) or allow_front_change:true.`);
    if (want) {
      let re: RegExp; try { re = new RegExp(want.re, 'i'); } catch { throw new Error(`expect_front is not a valid regex: ${want.re}`); }
      if (!cur || !re.test(cur)) throw say(`it does not match expect_front /${want.re}/`);
      return;
    }
    if (named.length) {
      const ok = () => !!cur && named.every(n => cur!.toLowerCase().includes(n.toLowerCase()));
      if (!ok() && a.focus_first === true) { try { await backend.focus(a.app ?? a.window, a.app && a.window ? { title: a.window } : undefined); } catch (e: any) { throw say(`could not focus ${named.join(' / ')}: ${String(e?.message ?? e).slice(0, 120)}`); } await sleep(150); cur = await frontSignature(); }
      if (!ok()) throw say(`${named.map(n => `"${n}"`).join(' / ')} is not the front window`);
      return;
    }
    if (a.action === 'set_value') {
      const app: string | undefined = lastReadApp || (ensureScan() as any)?.app;
      if (a.allow_front_change !== true && cur && app && !cur.toLowerCase().includes(app.toLowerCase())) throw say(`the element comes from a scan of ${app}, which is not in front`);
      return;
    }
    if (a.allow_front_change === true || !cur) return;
    if (a._in_script && a._focus_set) return;
    // native core, after an element action: a screenshot would record whatever is in front and send the keys there. The one right call is named instead.
    const elem = elementSeen && !a._in_script ? new Error(`${what} refused: the last element action brought no window to the front. First call focus_window app: ${JSON.stringify(elementSeen.app)}${elementSeen.title ? ` title: ${JSON.stringify(elementSeen.title.slice(0, 60))}` : ''}, then send this again. The front window is "${cur}"; nothing was sent.`) : null;
    if (!shotFront) throw elem ?? say('no front-window reference exists in this process yet, so the keys could land in any application');
    if (cur !== shotFront) throw elem ?? say(`the front window changed since your last screenshot (was "${shotFront}")`);
  }
  /** 0.13: the window snapshot is a System Events call — skip it (once-noted, no dialog, no audit spam) while unattended and not granted */
  async function statePermitted(): Promise<boolean> {
    if (await policy.known([AX, autoReq(SYSTEM_EVENTS)])) return true;
    W.lastError = `window snapshots need Accessibility + Automation for System Events (not granted): run \`${SETUP_COMMAND}\` once at the keyboard`;
    return false;
  }
  async function pollOnce() {
    const t0 = Date.now();
    if (backend.state && await statePermitted()) {
      // 0.6.1 (field, Big Sur 2-core: full snapshot p50 4.0 s): LIGHT ticks (front app's windows + focus) and a FULL one every 5th tick
      // or 10 s — launches/quits/background windows lag by at most that; the front app (where actions land) is exact every tick
      const full = !hostState || W.polls % 5 === 0 || Date.now() - W.lastFullAt > 10_000;
      try { let raw = await backend.state({ full }); if (full) W.lastFullAt = Date.now(); if (typeof raw.ms === 'number') { W.innerMs.push(raw.ms); if (W.innerMs.length > 100) W.innerMs.shift(); }
        // rc4: windows the backend could not list are NOT "closed": keep what was last known (no window events from this snapshot) and say so in watch status / context
        if (raw.windows_error) { W.errors++; W.lastError = `window list unreadable — ${raw.windows_error}`.slice(0, 200); const keep = hostState?.windows ?? []; raw = { ...raw, windows: raw.partial ? keep.filter((w) => w.app === raw.app) : keep }; }
        const s = mergeLight(hostState, raw);
        // 0.7.1: a FULL read that suddenly lists no windows while the last one had several is a failed read (busy VM / AX hiccup), not a mass close
        if (!raw.partial && hostState && hostState.windows.length >= 2 && s.windows.length === 0) { W.errors++; W.lastError = 'host snapshot listed 0 windows — ignored'; }
        else { pushEvents(diffState(hostState, s, 'host')); hostState = s; } }
      catch (e: any) { W.errors++; W.lastError = String(e?.message ?? e).slice(0, 200); }
    }
    const alive = W.guest === true || (W.guest === 'auto' && guestAlive());
    if (!alive && W.guestUp) { pushEvents([{ type: 'guest_helper_down', src: 'guest', note: 'heartbeat stopped' }]); W.guestUp = false; guestSt = null; }
    // the helper answers one request at a time: never queue a poll behind an agent's guest_scan
    if (alive && guestInflight === 0 && Date.now() - W.lastGuestPoll >= Math.max(2000, W.intervalMs)) {
      W.lastGuestPoll = Date.now();
      try {
        const s = await fetchGuestState();
        if (W.guestUp === false) pushEvents([{ type: 'guest_helper_up', src: 'guest', note: 're-baselined (changes during the gap are not replayed)' }]);
        W.guestUp = true;
        if (guestSt && guestSt.windows.length >= 2 && s.windows.length === 0) { W.errors++; W.lastError = 'guest snapshot listed 0 windows — ignored'; }
        else { pushEvents(diffState(guestSt, s, 'guest')); guestSt = s; }
      } catch (e: any) {
        const m = String(e?.message ?? e);
        if (/unknown op 'state'/.test(m)) { W.guest = false; W.lastError = 'guest helper predates 0.6 (no "state" op) — copy the new guest/nexus-guest-uia.ps1 into the bridge and restart it in a NEW PowerShell window'; }
        else { if (W.guestUp) pushEvents([{ type: 'guest_helper_down', src: 'guest', note: m.slice(0, 120) }]); W.guestUp = false; guestSt = null; W.errors++; W.lastError = m.slice(0, 200); }   // 0.7.1: re-baseline silently after a gap
      }
    }
    if (Date.now() - W.lastSweep > 60_000) {   // a guest answer that arrived after its caller timed out is never read — sweep it
      W.lastSweep = Date.now();
      try { for (const f of fs.readdirSync(guestDir)) if (/^resp-.*\.json$/.test(f)) { const p = path.join(guestDir, f); if (Date.now() - fs.statSync(p).mtimeMs > 120_000) fs.unlinkSync(p); } } catch { /* no bridge */ }
    }
    W.polls++; W.lastPollAt = Date.now(); W.pollMs.push(Date.now() - t0); if (W.pollMs.length > 100) W.pollMs.shift();
  }
  let pollChain: Promise<void> = Promise.resolve();
  const pollSerial = () => (pollChain = pollChain.then(pollOnce, pollOnce));
  function schedule() { if (!W.on) return; W.timer = setTimeout(() => { void pollSerial().finally(schedule); }, W.intervalMs); W.timer.unref?.(); }
  function watchPath(p: string) {
    const abs = path.resolve(p); const st = fs.statSync(abs);   // throws for a missing path — reported to the caller
    const dir = st.isDirectory() ? abs : path.dirname(abs), only = st.isDirectory() ? null : path.basename(abs);
    const known = new Set<string>(); try { for (const f of fs.readdirSync(dir)) known.add(f); } catch { /* unreadable */ }
    const pending = new Map<string, NodeJS.Timeout>();
    const w = fs.watch(dir, { persistent: false }, (_t, name) => {
      const f = String(name ?? ''); if (!f || (only && f !== only) || /^\.|\.(tmp|crdownload|part|download)$/i.test(f)) return;
      clearTimeout(pending.get(f)); pending.set(f, setTimeout(() => {   // debounce: one event per settled write
        pending.delete(f); const full = path.join(dir, f); const exists = fs.existsSync(full);
        pushEvents([{ type: !exists ? 'file_removed' : known.has(f) ? 'file_changed' : 'file_created', src: 'fs', path: full }]);
        if (exists) known.add(f); else known.delete(f);
      }, 700));
    });
    w.on('error', () => { /* folder vanished */ });
    W.fsw.push(w);
  }
  function stopWatch() { W.on = false; if (W.timer) clearTimeout(W.timer); W.timer = null; for (const w of W.fsw) { try { w.close(); } catch { /* closed */ } } W.fsw = []; }
  async function startWatch(a: any) {
    stopWatch();
    W.intervalMs = Math.max(500, Math.min(60_000, Number(a.interval_ms ?? (backend.name.startsWith('macos') ? 1500 : 1000))));
    W.guest = typeof a.guest === 'boolean' ? a.guest : 'auto'; W.paths = Array.isArray(a.paths) ? a.paths.map(String) : [];
    for (const p of W.paths) watchPath(p);
    hostState = null; guestSt = null; W.guestUp = null;   // 0.7.1: every start seeds a FRESH silent baseline (a restart diffed against a stale one)
    W.on = true; W.startedAt = new Date().toISOString(); W.errors = 0; W.lastError = '';
    await pollSerial();   // baseline snapshot — no events for what is already open
    schedule();
  }
  const pctl = (xs: number[], p: number) => { if (!xs.length) return null; const v = [...xs].sort((x, y) => x - y); return v[Math.min(v.length - 1, Math.floor(p * v.length))]; };
  function watchStatus() {
    return { on: W.on, interval_ms: W.intervalMs || null, guest: W.guest, guest_up: W.guestUp, paths: W.paths, polls: W.polls, poll_p50_ms: pctl(W.pollMs, 0.5),
      poll_p95_ms: pctl(W.pollMs, 0.95), snapshot_inner_p50_ms: pctl(W.innerMs, 0.5), errors: W.errors, last_error: W.lastError || undefined, events_total: evSeq, buffered: ring.length, undelivered: evSeq - delivered,
      log: eventsFile, started: W.startedAt || undefined };
  }
  async function watchOp(a: any): Promise<{ content: any[] }> {
    const text = (t: string) => ({ type: 'text', text: t });
    const op = a.op ?? 'status';
    if (op === 'start') { await startWatch(a); return { content: [text(`watching (every ${W.intervalMs} ms${W.paths.length ? `, folders: ${W.paths.join(', ')}` : ''}; guest ${W.guest}) — baseline ${hostState ? `${hostState.windows_error ? `window list UNREADABLE (${hostState.windows_error.slice(0, 120)}), no window events` : `${hostState.windows.length} windows`}, front ${hostState.app}` : 'n/a (no state on this backend)'}. New events now ride on every desktop result; watch {op:"events"} lists them; log ${eventsFile}`)] }; }
    if (op === 'stop') { stopWatch(); return { content: [text(`watch stopped (${evSeq} events recorded; log ${eventsFile})`)] }; }
    if (op === 'status') return { content: [text(JSON.stringify(watchStatus(), null, 1))] };
    if (op === 'events') {
      if (W.on) await pollSerial();
      const since = a.since_seq != null ? Number(a.since_seq) : delivered;
      const types: string[] | null = Array.isArray(a.types) && a.types.length ? a.types.map(String) : null;
      const rows = ring.filter(e => e.seq > since && (!types || types.includes(e.type)));
      const shown = rows.slice(-(a.limit ?? 50));
      if (a.since_seq == null) delivered = evSeq;
      return { content: [text(`${rows.length} event(s) after #${since}${rows.length > shown.length ? `, last ${shown.length} shown` : ''}${W.on ? '' : ' (watch is OFF — watch {op:"start"})'}:\n${shown.map(fmtEvent).join('\n') || '(none)'}`)] };
    }
    throw new Error(`watch op ${op}: start | stop | status | events`);
  }
  /** Events not yet shown to the agent, split into "during this action" (seq > seqAtStart) and "since your last call". */
  function eventTrailer(seqAtStart: number): string | null {
    const fresh = ring.filter(e => e.seq > delivered); if (!fresh.length) return null;
    delivered = evSeq;
    const ext = fresh.filter(e => e.seq <= seqAtStart), dur = fresh.filter(e => e.seq > seqAtStart);
    const block = (title: string, xs: Ev[]) => xs.length ? `${title}:\n${xs.slice(-8).map(e => `  ${fmtEvent(e)}`).join('\n')}${xs.length > 8 ? `\n  (+${xs.length - 8} earlier — watch {op:"events", since_seq:${xs[0].seq - 1}})` : ''}` : '';
    return ['desktop events', block('since your last call', ext), block('during this action', dur)].filter(Boolean).join('\n');
  }
  /** A scan's refs point into a window that has since closed / been retitled / whose app quit → say so before the agent acts on them. */
  function staleNote(kind: 'ax' | 'guest'): string | null {
    const sc = kind === 'ax' ? ensureScan() : (lastGuestScan ?? (lastGuestScan = restore<{ window: string; els: any[]; at?: number }>(guestScanFile)));
    if (!sc?.at) return null;
    const app = kind === 'ax' ? (sc as any).app : undefined, win = sc.window;
    const hit = ring.find(e => Date.parse(e.ts) >= sc.at! && e.src === (kind === 'ax' ? 'host' : 'guest') && (
      (e.type === 'window_closed' && e.title === win && (!app || e.app === app)) || (e.type === 'window_retitled' && e.from === win && (!app || e.app === app))
      || (kind === 'ax' && e.type === 'app_quit' && e.app === app)));
    return hit ? `WARNING: refs from the last ${kind === 'ax' ? 'scan' : 'guest_scan'} may be stale — ${fmtEvent(hit)} since that scan; rescan before acting on refs.` : null;
  }
  async function contextOp(a: any): Promise<{ content: any[] }> {
    const L: string[] = [`desktop context — ${backend.name}, desktop ${VERSION}, ${new Date().toTimeString().slice(0, 8)}`]; let guestErr = '';
    let hs: DeskState | null = null;
    // 0.7.1 (field: the host snapshot timed out at 15 s while the VM was busy): host + guest reads run IN PARALLEL, the host capped at 8 s
    const guestBusy = guestInflight > 0;   // captured BEFORE our own read raises the counter
    const guestP: Promise<DeskState | null> = fs.existsSync(guestDir) && guestAlive() && !guestBusy ? fetchGuestState(6000).catch((e: any) => { guestErr = String(e?.message ?? e).slice(0, 160); return null; }) : Promise.resolve(null);
    if (backend.state && !(await policy.known([AX, autoReq(SYSTEM_EVENTS)]))) L.push(`host windows unavailable: needs Accessibility + Automation for System Events (not granted): run \`${SETUP_COMMAND}\` once at the keyboard`);
    else if (backend.state) { try { hs = await backend.state({ full: true, timeoutMs: 8000 }); if (W.on) { pushEvents(diffState(hostState, hs, 'host')); hostState = hs; } } catch (e: any) { L.push(`host state unavailable (${/timed out/.test(String(e?.message)) ? 'timed out — the Mac is busy (a VM under load?)' : String(e?.message ?? e).slice(0, 160)}); guest + profile below still apply`); } }
    else L.push(`windows:\n${(await backend.windows()).split('\n').slice(0, a.limit ?? 12).join('\n')}`);
    const fmtFocus = (f: DeskFocus) => f ? `; focus ${f.r} ${q(f.t)}${f.n != null ? ` (${f.n} chars)` : ''}` : '';
    const winLine = (w: DeskWin) => `  ${w.app} ${q(w.title)}${(w.w ?? 0) > 0 ? ` ${w.w}x${w.h}@${w.x},${w.y}` : ''}${isDialogWin(w) ? ' [dialog]' : ''}`;
    if (hs) {
      L.push(`front: ${hs.app || '-'} ${q(hs.window)}${fmtFocus(hs.focus)}`);
      const lim = a.limit ?? 12;
      if (hs.windows_error) L.push(`windows: UNREADABLE — ${hs.windows_error}. This is NOT "no windows"; {action:"windows"} reads the list through the Accessibility API.`);
      else L.push(`windows (${hs.windows.length}${hs.windows.length > lim ? `, first ${lim}` : ''}):`, ...hs.windows.slice(0, lim).map(winLine));
    }
    try { const bl = backend.blocked ? await backend.blocked() : null; if (bl) L.push(`BLOCKED: ${bl.note} (${bl.kind}) — input and capture fail until a person clears it; the tool never tries to get past it`); } catch { /* unknown */ }
    let gsSeen: DeskState | null = null;
    if (fs.existsSync(guestDir)) {
      if (!guestAlive()) L.push('guest: helper not running (no heartbeat) — guest_ping says how to start it');
      else if (guestBusy) L.push('guest: helper busy with another request — skipped');
      else {
        try {
          const gs = await guestP; if (!gs) throw new Error(guestErr || 'no answer'); gsSeen = gs; if (W.on && !(guestSt && guestSt.windows.length >= 2 && gs.windows.length === 0)) { pushEvents(diffState(guestSt, gs, 'guest')); guestSt = gs; }
          L.push(`guest: front ${gs.app} ${q(gs.window)} [${gs.fgCls}]${fmtFocus(gs.focus)}; ${gs.windows.length} windows`, ...gs.windows.slice(0, 8).map(w => `  ${w.app} ${q(w.title)} [${w.cls}]`));
        } catch (e: any) { L.push(`guest: ${String(e?.message ?? e).slice(0, 160)}`); }
      }
    }
    try { L.push(...profileHint(hs, gsSeen)); } catch { /* a broken profile never breaks context */ }
    const sc = ensureScan();
    if (sc?.at) L.push(`scan: e1-e${sc.els.length} of ${sc.app} ${q(sc.window)}, ${Math.round((Date.now() - sc.at) / 1000)} s old${staleNote('ax') ? ' — STALE (window changed since)' : ''}`);
    const gsc = lastGuestScan ?? restore<{ window: string; els: any[]; at?: number }>(guestScanFile);
    if (gsc?.at) L.push(`guest scan: g1-g${gsc.els.length} of ${q(gsc.window)}, ${Math.round((Date.now() - gsc.at) / 1000)} s old${staleNote('guest') ? ' — STALE' : ''}`);
    if (W.on) L.push(`watch: on, every ${W.intervalMs} ms, ${evSeq} events, poll p50 ${pctl(W.pollMs, 0.5)} ms${W.lastError ? `, last error: ${W.lastError}` : ''}`);
    else L.push('watch: off — watch {op:"start"} streams window/focus/app/file events into every result');
    const recent = ring.slice(-(a.recent ?? 6));
    if (recent.length) { L.push('recent events:', ...recent.map(e => `  ${fmtEvent(e)}`)); delivered = evSeq; }
    const fc = await failsafeCorner().catch(() => null);
    L.push(`safety: failsafe ${fc ?? 'off'}${stopLatched ? ` — STOPPED by the user (${stopLatched}); do not act, report to the user` : stopActive() ? ' — STOPPED by the user; do not act, report to the user' : ''}`);
    return { content: [{ type: 'text', text: L.join('\n') }] };
  }

  // ── 0.7: APP PROFILES — the desktop twin of a window STEWARD (stewardManualCompiler + windowToolCompiler): one JSON per application with
  //    an operating manual, the app's keyboard schema (shortcuts with verified flags, per context), and named macros. context names the
  //    matching profile + the keys valid in the CURRENT context; app {op:"run"} executes a shortcut or macro by id; verify/note let field use
  //    grow the profile. Profiles are DATA, never shipped in the package: <home>/apps/*.json + NEXUS_BROWSER_DESKTOP_PROFILES (dirs, ':').
  type Match = { host_apps?: string[]; guest_classes?: string[]; guest_procs?: string[]; title?: string; class?: string };
  type Shortcut = { id: string; context?: string; keys?: string; how?: string; description: string; verified?: boolean | 'partial'; verified_at?: string };
  type PMacro = { id: string; description: string; script: string; vars?: Record<string, string>; verified?: boolean | 'partial'; verified_at?: string };
  type Profile = { id: string; name: string; match: Match; contexts?: { id: string; match: Match }[]; manual?: string; shortcuts?: Shortcut[]; macros?: PMacro[];
    notes?: { ts: string; text: string }[]; __file?: string };
  const appsDir = path.join(o.home, 'apps');
  function loadProfiles(): Profile[] {
    const dirs = [appsDir, ...String(process.env.NEXUS_BROWSER_DESKTOP_PROFILES ?? '').split(':').filter(Boolean)];
    const out: Profile[] = []; const seen = new Set<string>();
    for (const d of dirs) {
      let files: string[] = []; try { files = fs.readdirSync(d).filter(f => f.endsWith('.json')).sort(); } catch { continue; }
      for (const f of files) {
        try { const p = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')) as Profile;
          if (p && typeof p.id === 'string' && p.match && !seen.has(p.id)) { seen.add(p.id); p.__file = path.join(d, f); out.push(p); } } catch { /* a broken file is skipped; app list reports it */ }
      }
    }
    return out;
  }
  const rx = (s?: string) => { if (!s) return null; try { return new RegExp(s, 'i'); } catch { return null; } };
  /** Does a front window (host app name, or guest proc/class/title) satisfy a match block? Empty block = never. */
  function matches(m: Match, side: 'host' | 'guest', st: DeskState | null): boolean {
    if (!st) return false;
    const title = st.window ?? '', cls = side === 'guest' ? (st.fgCls ?? '') : '';
    let any = false, ok = true;
    if (side === 'host' && m.host_apps?.length) { any = true; ok &&= m.host_apps.includes(st.app); }
    if (side === 'guest' && (m.guest_classes?.length || m.guest_procs?.length)) { any = true;
      ok &&= !!(m.guest_classes?.includes(cls) || m.guest_procs?.some(p => p.toLowerCase() === String(st.app).toLowerCase())); }
    if (m.class) { any = true; ok &&= cls === m.class; }
    const t = rx(m.title); if (t) { any = true; ok &&= t.test(title); }
    if (side === 'host' && !m.host_apps?.length && !m.title) return false;
    if (side === 'guest' && !m.guest_classes?.length && !m.guest_procs?.length && !m.class && !m.title) return false;
    return any && ok;
  }
  /** The profile (and its current sub-context) for what is in front: the guest first (it is where TS lives), then the host. */
  function activeProfile(hs: DeskState | null, gs: DeskState | null): { p: Profile; side: 'host' | 'guest'; ctx: string | null; hostFront?: string } | null {
    for (const p of loadProfiles()) for (const side of ['guest', 'host'] as const) {
      const st = side === 'guest' ? gs : hs;
      if (!matches(p.match, side, st)) continue;
      const ctx = (p.contexts ?? []).find(c => matches(c.match, side, st))?.id ?? null;
      return { p, side, ctx, hostFront: side === 'guest' ? hs?.app : undefined };
    }
    return null;
  }
  const scLine = (s: Shortcut) => `${s.id}\t${s.keys ?? `(${s.how ?? 'manual'})`}\t${s.description}${s.verified === true ? '' : s.verified === 'partial' ? '\t(PARTIAL)' : '\t(UNVERIFIED — verify after a successful use)'}`;
  const VM_FRONT_RE = /parallels|prl_|vmware|virtualbox|windows|coherence/i;   // host front app = a VM (Parallels Desktop / prl_client_app / VM name in Coherence)
  // 0.8.2 ([desktop-feedback] HIGH, field 11-08): cmd+a sent while a Parallels Windows guest was front reached the guest as the WIN key —
  // the VM dropped out of full screen and the host terminal came forward (a self-capture risk). On macOS, when the host's front app is the VM
  // and the combo uses cmd, send ctrl instead (Windows select-all/copy/paste/save are ctrl). Host-level combos (cmd+tab, cmd+space,
  // cmd+shift+tab) are left alone so the agent can still leave the VM. guest_keys:"host" turns the remap off.
  async function guestKey(combo: string, mode?: string): Promise<{ combo: string; note: string }> {
    if (mode === 'host' || !backend.name.startsWith('macos') || !backend.frontApp) return { combo, note: '' };
    const parts = combo.split('+').map(s => s.trim().toLowerCase());
    if (!parts.some(p => p === 'cmd' || p === 'command')) return { combo, note: '' };
    const keyName = parts[parts.length - 1];
    if (keyName === 'tab' || keyName === 'space') return { combo, note: '' };
    const front = await backend.frontApp().catch(() => '');
    if (!front || !VM_FRONT_RE.test(front)) return { combo, note: '' };
    const mapped = parts.map(p => (p === 'cmd' || p === 'command') ? 'ctrl' : p).join('+');
    return { combo: mapped, note: ` (guest front: ${front} — sent ${mapped} for "${combo}"; guest_keys:"host" to send cmd)` };
  }
  function profileHint(hs: DeskState | null, gs: DeskState | null): string[] {
    const ap = activeProfile(hs, gs); if (!ap) return [];
    const sc = ap.p.shortcuts ?? [], here = sc.filter(s => s.keys && (!s.context || s.context === ap.ctx || s.context === 'global'));
    // guest profile while the HOST's front app is not the VM (name varies: Parallels Desktop / prl_client_app / the VM's own name in Coherence):
    // keys would land in that host app — say so instead of hiding the profile
    const warn = ap.side === 'guest' && ap.hostFront && !VM_FRONT_RE.test(ap.hostFront) ? ` — NOTE: host front app is ${ap.hostFront}; bring the VM to the front before sending keys` : '';
    return [`app profile: ${ap.p.id} (${ap.p.name}) — context ${ap.ctx ?? '(none matched)'}${warn}; ${sc.length} shortcuts (${sc.filter(s => s.verified === true).length} verified), ${(ap.p.macros ?? []).length} macros → app {op:"show", name:"${ap.p.id}"}`,
      ...here.slice(0, 8).map(s => `  keys here: ${s.keys} = ${s.description}${s.verified === true ? '' : ' (unverified)'}  [app run id:${s.id}]`)];
  }
  function saveProfile(p: Profile) {
    const file = p.__file && p.__file.startsWith(appsDir) ? p.__file : path.join(appsDir, `${p.id}.json`);
    const { __file, ...body } = p; void __file;
    fs.mkdirSync(appsDir, { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(body, null, 1)); fs.renameSync(`${file}.tmp`, file);
    return file;
  }
  const getProfile = (name: string) => { const p = loadProfiles().find(x => x.id === name); if (!p) throw new Error(`no app profile "${name}" — app {op:"list"} shows the installed ones (files in ${appsDir})`); return p; };
  async function appOp(a: any): Promise<{ content: any[]; isError?: boolean }> {
    const text = (t: string) => ({ type: 'text', text: t });
    const op = a.op ?? 'list';
    if (op === 'list') {
      const ps = loadProfiles();
      let front: ReturnType<typeof activeProfile> = null;
      try { front = activeProfile(backend.state ? await backend.state({ full: false }) : null, fs.existsSync(guestDir) && guestAlive() && guestInflight === 0 ? await fetchGuestState(5000).catch(() => null) : null); } catch { /* no state */ }
      return { content: [text(ps.length ? ps.map(p => `${p.id}\t${p.name}\t${(p.shortcuts ?? []).length} shortcuts, ${(p.macros ?? []).length} macros${front?.p.id === p.id ? `\t<- IN FRONT (context ${front.ctx ?? '-'})` : ''}`).join('\n')
        : `(no app profiles — put <app>.json files in ${appsDir} or a dir named by NEXUS_BROWSER_DESKTOP_PROFILES; app {op:"save", profile_json})`)] };
    }
    if (op === 'show') {
      const p = getProfile(a.name);
      const sc = (p.shortcuts ?? []).filter(s => !a.context || s.context === a.context);
      const byCtx = new Map<string, Shortcut[]>(); for (const s of sc) { const k = s.context ?? 'global'; byCtx.set(k, [...(byCtx.get(k) ?? []), s]); }
      return { content: [text([`${p.name} (${p.id})`, p.manual ?? '', '', 'SHORTCUTS (app {op:"run", name, id}):', ...[...byCtx].flatMap(([k, xs]) => [`[${k}]`, ...xs.map(s => `  ${scLine(s)}`)]),
        '', 'MACROS (app {op:"run", name, id, vars?}):', ...(p.macros ?? []).map(m => `  ${m.id}\t${m.description}${m.vars ? `\tvars ${Object.entries(m.vars).map(([k, v]) => `${k}=${v}`).join(' ')}` : ''}${m.verified === true ? '' : '\t(UNVERIFIED)'}`),
        ...(p.notes?.length ? ['', 'FIELD NOTES:', ...p.notes.slice(-10).map(n => `  ${n.ts.slice(0, 16)} ${n.text}`)] : []), '', `file: ${p.__file}`].join('\n'))] };
    }
    if (op === 'run') {
      const p = getProfile(a.name); const id = String(a.id ?? '');
      const sc = (p.shortcuts ?? []).find(s => s.id === id), m = (p.macros ?? []).find(x => x.id === id);
      if (sc) { if (!sc.keys) throw new Error(`shortcut ${id} is a manual procedure, not a key sequence: ${sc.how ?? sc.description}`);
        const r = await act({ action: 'key', text: sc.keys, screenshot: a.screenshot ?? false, settle_ms: a.settle_ms, as: a.as });
        r.content[0] = text(`${p.id}/${id}: pressed ${sc.keys} (${sc.description})${sc.verified === true ? '' : ' — UNVERIFIED: check the result, then app {op:"verify"} (or op:"note" what really happened)'}`); return r; }
      if (m) { const r = await act({ action: 'run', script: m.script, vars: { ...(m.vars ?? {}), ...(a.vars ?? {}) }, screenshot: a.screenshot, as: a.as });
        if (m.verified !== true && !r.isError) r.content.push(text(`${p.id}/${id} is UNVERIFIED — confirm the outcome, then app {op:"verify", name:"${p.id}", id:"${id}"}`)); return r; }
      throw new Error(`no shortcut or macro "${id}" in ${p.id} — app {op:"show", name:"${p.id}"}`);
    }
    if (op === 'verify' || op === 'note') {
      const p = getProfile(a.name);
      if (op === 'verify') { const x: any = (p.shortcuts ?? []).find(s => s.id === a.id) ?? (p.macros ?? []).find(s => s.id === a.id);
        if (!x) throw new Error(`no shortcut or macro "${a.id}" in ${p.id}`); x.verified = true; x.verified_at = new Date().toISOString(); }
      else { if (typeof a.text !== 'string' || !a.text.trim()) throw new Error('app note needs text'); (p.notes ??= []).push({ ts: new Date().toISOString(), text: a.text.trim().slice(0, 500) }); }
      const f = saveProfile(p); return { content: [text(`${op === 'verify' ? `marked ${p.id}/${a.id} VERIFIED` : `noted in ${p.id}`} (${f})`)] };
    }
    if (op === 'save') {
      let p: Profile; try { p = JSON.parse(String(a.profile_json ?? '')); } catch (e: any) { throw new Error(`app save needs profile_json (a JSON object): ${e?.message ?? e}`); }
      if (!p?.id || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(p.id) || !p.name || !p.match) throw new Error('profile needs id (a-z0-9_-), name and match');
      // syntax check now — with the macro's own default vars (a coordinate var like focus_xy must parse as X,Y), unknown vars as 0
      for (const m of p.macros ?? []) m.script.split('\n').forEach((l, i) => parseLine(l.replace(/\$\{([A-Za-z_]\w*)\}/g, (_x, k) => m.vars?.[k] ?? '0'), i + 1, { core: gated }));
      return { content: [text(`saved app profile ${p.id} (${saveProfile(p)})`)] };
    }
    throw new Error(`app op ${op}: list | show | run | verify | note | save`);
  }

  // ── 0.8: BUS — step 4: forward watch events + the front snapshot to the user's own Nexus Terminal SPA through the INBOUND RELAY
  //    (POST <relay>/submit {tool:"desktop_events", args}); the SPA publishes them on CortexEventBus (CORTEX's recent events, the Agent
  //    Bus) and lists this machine under "Remote desktops" in the workspace context. One-way: nothing comes back to drive this desktop.
  //    The nrl_ key is the USER's (minted in ADMIN → Relay MCP API Keys, allowed_tools ["desktop_events"]) and is read from a 0600 FILE.
  const B = { on: false, timer: null as NodeJS.Timeout | null, url: '', host: '', keyFile: '', titles: true, intervalMs: 10_000, lastSent: 0, lastBeat: 0,
    sent: 0, batches: 0, failures: 0, consecutiveAuth: 0, lastError: '', lastRequestId: '', lastResult: '' as string, startedAt: '' };
  const readKey = () => {
    const k = B.keyFile ? fs.readFileSync(B.keyFile, 'utf8').trim() : String(process.env.NEXUS_BROWSER_DESKTOP_BUS_KEY ?? '').trim();
    if (!/^nrl_[A-Za-z0-9_-]{8,}$/.test(k)) throw new Error(`no relay key — put the user's nrl_ key (ADMIN → Relay MCP API Keys, allowed_tools ["desktop_events"]) in a 0600 file and pass key_file (or NEXUS_BROWSER_DESKTOP_BUS_KEY_FILE)`);
    if (B.keyFile && (fs.statSync(B.keyFile).mode & 0o077)) throw new Error(`${B.keyFile} is readable by others — chmod 600 it`);
    return k;
  };
  const redact = (e: Ev) => B.titles ? e : { ...e, title: e.title ? '(title hidden)' : e.title, from: e.from ? '(hidden)' : e.from, to: e.to ? '(hidden)' : e.to, path: e.path ? path.basename(e.path) : e.path };
  function frontSnapshot() {
    const ap = (() => { try { return activeProfile(hostState, guestSt); } catch { return null; } })();
    const hide = (t?: string) => (B.titles ? t : t ? '(title hidden)' : t);
    return { app: hostState?.app, window: hide(hostState?.window), guest_app: guestSt?.app, guest_window: hide(guestSt?.window), profile: ap?.p.id, context: ap?.ctx ?? undefined };
  }
  async function busFlush(force = false): Promise<string> {
    const fresh = ring.filter(e => e.seq > B.lastSent);
    const beatDue = Date.now() - B.lastBeat > 120_000;   // keep the SPA's "Remote desktops" line fresh (it drops a host after 10 min of silence)
    if (!fresh.length && !beatDue && !force) return 'nothing new';
    const batch = fresh.slice(0, 200).map(e => { const r = redact(e); const { seq, ts, ...rest } = r; void ts; return { ...r, line: fmtEvent({ ...rest, seq: undefined } as any) }; });
    const key = readKey();
    const res = await fetch(`${B.url}/submit`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ tool: 'desktop_events', args: { host: B.host, events: batch, front: frontSnapshot() }, timeoutMs: 15_000 }), signal: AbortSignal.timeout(15_000) });
    const body = await res.text();
    if (!res.ok) {
      B.failures++; B.lastError = `submit ${res.status}: ${body.replace(/nrl_[A-Za-z0-9_-]+/g, 'nrl_…').slice(0, 200)}`;
      if (res.status === 401 || res.status === 402 || res.status === 403) { if (++B.consecutiveAuth >= 3) { busStop(); B.lastError += ' — bus STOPPED after 3 auth failures (check the key and its allowed_tools)'; } }
      throw new Error(B.lastError);
    }
    B.consecutiveAuth = 0; B.lastBeat = Date.now(); B.batches++; B.sent += batch.length;
    if (batch.length) B.lastSent = Math.max(B.lastSent, ...batch.map(e => e.seq));
    try { B.lastRequestId = String(JSON.parse(body).requestId ?? ''); } catch { /* opaque */ }
    // read back the FIRST batch's result (and every 20th) — proves the user's SPA really claimed + executed it
    if (B.lastRequestId && (B.batches === 1 || B.batches % 20 === 0)) void busCheckResult(B.lastRequestId, key);
    return `sent ${batch.length} event(s) as batch ${B.batches} (request ${B.lastRequestId || '?'})`;
  }
  async function busCheckResult(id: string, key: string) {
    for (let i = 0; i < 10; i++) {
      await sleep(3000);
      try { const r = await fetch(`${B.url}/result?requestId=${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
        if (r.status === 404) continue; B.lastResult = (await r.text()).replace(/nrl_[A-Za-z0-9_-]+/g, 'nrl_…').slice(0, 300); return; } catch { /* retry */ }
    }
    B.lastResult = `no result for ${id} after 30 s — is the user's Nexus Terminal SPA open and signed in? (only a live SPA claims relay requests)`;
  }
  function busSchedule() { if (!B.on) return; B.timer = setTimeout(() => { void busFlush().catch(() => { /* in status */ }).finally(busSchedule); }, B.intervalMs); B.timer.unref?.(); }
  function busStop() { B.on = false; if (B.timer) clearTimeout(B.timer); B.timer = null; }
  // 0.8.1: the bus runs DETACHED by default (desktop-bus-daemon.js) so it outlives a one-shot caller; pidfile + status file in the home
  const busPidFile = path.join(o.home, 'bus.pid'), busStatusFile = path.join(o.home, 'bus-status.json');
  // never our OWN pid: inside the daemon, its bus stop would otherwise SIGTERM itself in a loop (caught by the 0.8.1 test)
  const daemonPid = (): number | null => { try { const pid = Number(fs.readFileSync(busPidFile, 'utf8').trim()); if (pid > 0 && pid !== process.pid) { process.kill(pid, 0); return pid; } } catch { /* none / dead */ } return null; };
  const readDaemonStatus = () => { try { return JSON.parse(fs.readFileSync(busStatusFile, 'utf8')); } catch { return null; } };
  async function busStartDetached(a: any): Promise<{ content: any[]; isError?: boolean }> {
    const text = (t: string) => ({ type: 'text', text: t });
    const old = daemonPid(); if (old) { try { process.kill(old, 'SIGTERM'); } catch { /* gone */ } for (let i = 0; i < 30 && daemonPid(); i++) await sleep(200); }
    try { fs.unlinkSync(busStatusFile); } catch { /* none */ }
    const { detach: _d, action: _a, op: _o, ...rest } = a; void _d; void _a; void _o;
    const script = new URL('./desktop-bus-daemon.js', import.meta.url);
    if (!fs.existsSync(script)) throw new Error(`bus daemon script missing (${script.pathname}) — reinstall the package, or pass detach:false to run the bus inside this process`);
    fs.mkdirSync(o.home, { recursive: true });
    const log = fs.openSync(path.join(o.home, 'bus-daemon.log'), 'a');
    const child = spawn(process.execPath, [script.pathname], { detached: true, stdio: ['ignore', log, log],
      env: { ...process.env, NEXUS_BROWSER_DESKTOP_HOME: o.home, NEXUS_BROWSER_DESKTOP: o.mode, NEXUS_BROWSER_GUEST_DIR: guestDir, NEXUS_BUS_ARGS: JSON.stringify(rest) } });
    child.unref(); fs.closeSync(log);
    for (let i = 0; i < 100; i++) { const st = readDaemonStatus(); if (st?.start_result) {
      return { content: [text(`bus DAEMON pid ${st.pid} (detached — survives this process; bus {op:"status"|"stop"} find it via ${busPidFile}): ${st.start_result}`)], ...(st.start_error ? { isError: true } : {}) }; } await sleep(200); }
    return { content: [text(`bus daemon spawned (pid ${child.pid}) but reported nothing in 20 s — see ${path.join(o.home, 'bus-daemon.log')}`)], isError: true };
  }
  async function busOp(a: any): Promise<{ content: any[]; isError?: boolean }> {
    const text = (t: string) => ({ type: 'text', text: t });
    const op = a.op ?? 'status';
    if (op === 'start' && a.detach !== false) return busStartDetached(a);
    if (op === 'start') {
      busStop();
      B.url = String(a.url ?? process.env.NEXUS_BROWSER_DESKTOP_BUS_URL ?? 'https://relay.spitfire-products.com').replace(/\/+$/, '');
      if (!/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(B.url)) throw new Error('bus url must be https (or http on localhost for tests)');
      B.host = String(a.host ?? process.env.NEXUS_BROWSER_DESKTOP_BUS_HOST ?? os.hostname().split('.')[0]).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 40) || 'desktop';
      B.keyFile = String(a.key_file ?? process.env.NEXUS_BROWSER_DESKTOP_BUS_KEY_FILE ?? '');
      B.titles = a.titles !== false; B.intervalMs = Math.max(5000, Math.min(300_000, Number(a.interval_ms ?? 10_000)));
      readKey();   // fail fast on a missing / loose key file
      if (!W.on) await startWatch({});
      B.lastSent = evSeq;   // forward from NOW (history stays in the local log)
      B.on = true; B.startedAt = new Date().toISOString(); B.failures = 0; B.lastError = ''; B.lastResult = ''; B.batches = 0; B.sent = 0;
      const first = await busFlush(true).catch((e: any) => `first submit FAILED: ${e?.message ?? e}`);
      busSchedule();
      return { content: [text(`bus ON → ${B.url} as host "${B.host}" every ${B.intervalMs / 1000} s (titles ${B.titles ? 'sent' : 'hidden'}); ${first}. watch is ${W.on ? 'on' : 'off'}. The SPA must be open + signed in to claim (bus {op:"status"} shows the read-back).`)] };
    }
    if (op === 'stop') {
      const pid = daemonPid(); let msg = '';
      if (pid) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } for (let i = 0; i < 30 && daemonPid(); i++) await sleep(200);
        msg = daemonPid() ? `bus daemon pid ${pid} did NOT stop within 6 s — kill it by PID: kill ${pid}` : `bus daemon pid ${pid} stopped`; }
      const local = B.on; busStop();
      return { content: [text(msg || (local ? `bus stopped (${B.sent} events in ${B.batches} batches)` : 'bus was not running'))] };
    }
    if (op === 'flush') { const r = await busFlush(true); return { content: [text(r)] }; }
    if (op === 'status' && !B.on) { const pid = daemonPid(); const st = readDaemonStatus();
      if (pid && st) return { content: [text(JSON.stringify({ ...st, daemon_alive: true }, null, 1))] };
      if (st && !pid) return { content: [text(JSON.stringify({ ...st, on: false, daemon_alive: false, note: 'daemon not running (last status shown)' }, null, 1))] }; }
    if (op === 'status') return { content: [text(JSON.stringify({ on: B.on, url: B.url || undefined, host: B.host || undefined, titles: B.titles, interval_ms: B.intervalMs, sent: B.sent, batches: B.batches,
      pending: ring.filter(e => e.seq > B.lastSent).length, failures: B.failures, last_error: B.lastError || undefined, last_request: B.lastRequestId || undefined, last_result: B.lastResult || undefined, started: B.startedAt || undefined }, null, 1))] };
    throw new Error(`bus op ${op}: start | stop | status | flush`);
  }
  // 0.12.0 LEASE (operator 12-06 "go for the desktop lease lock"): two agents on one Mac share ONE desktop server, so "one agent on the screen" was
  // only a convention. A call that names itself (`as`) takes / renews a short lease on the screen; another named agent is refused until it
  // lapses or is released. Calls without `as` behave exactly as before (opt-in; no lease file is touched).
  const leaseFile = path.join(o.home, 'DESKTOP_LEASE');
  const leaseTtlMs = Math.min(900, Math.max(15, Number(process.env.NEXUS_DESKTOP_LEASE_TTL_S ?? 120))) * 1000;
  const readLease = (): { holder: string; expires: number; since: number } | null => {
    try { const l = JSON.parse(fs.readFileSync(leaseFile, 'utf8')); return l && typeof l.holder === 'string' && l.expires > Date.now() ? l : null; } catch { return null; }
  };
  const writeLease = (holder: string, ttl: number, since?: number) => {
    fs.mkdirSync(o.home, { recursive: true }); const tmp = `${leaseFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ holder, since: since ?? Date.now(), expires: Date.now() + ttl })); fs.renameSync(tmp, leaseFile);
  };
  const asName = (a: any): string | null => (typeof a.as === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(a.as)) ? a.as : null;
  const leaseRefusal = (l: { holder: string; expires: number }, bare = false) => bare ? `the desktop is IN USE by "${l.holder}" (lease lapses in ${Math.ceil((l.expires - Date.now()) / 1000)} s)` : `the desktop is IN USE by "${l.holder}" (lease lapses in ${Math.ceil((l.expires - Date.now()) / 1000)} s). Do not touch the mouse, keyboard or any window; wait for it to finish or mail ${l.holder}. {action:"lease", op:"status"} shows the holder.`;
  const ltext = (t: string) => ({ type: 'text' as const, text: t });
  function leaseOp(a: any) {
    const me = asName(a); const cur = readLease(); const op = a.op ?? 'status';
    if (op === 'status') return { content: [ltext(cur ? `lease: held by "${cur.holder}" for ${Math.round((Date.now() - cur.since) / 1000)} s, lapses in ${Math.ceil((cur.expires - Date.now()) / 1000)} s` : 'lease: free')] };
    if (!me) throw new Error('lease acquire/release needs as (your agent name: letters, digits, . _ -, max 64)');
    if (op === 'acquire') { if (cur && cur.holder !== me) throw new Error(leaseRefusal(cur, true)); writeLease(me, Math.min(900, Math.max(15, Number(a.ttl_s ?? leaseTtlMs / 1000))) * 1000, cur?.since); return { content: [ltext(`lease: acquired by "${me}"`)] }; }
    if (op === 'release') { if (cur && cur.holder !== me) throw new Error(leaseRefusal(cur, true)); try { fs.unlinkSync(leaseFile); } catch {} return { content: [ltext('lease: released')] }; }
    throw new Error('lease op: status | acquire | release');
  }
  function leaseCheck(a: any) {
    const me = asName(a); if (!me) return; const cur = readLease();
    if (cur && cur.holder !== me) { audit({ action: a.action, ok: false, err_class: 'lease', error: `held by ${cur.holder}` }); throw new Error(leaseRefusal(cur)); }
    writeLease(me, leaseTtlMs, cur?.since);
  }
  /** 0.12.2: running (this process's code) vs installed (package.json on disk, re-read now). `line` is the reconnect hint when they differ. */
  const versionText = () => { const v = versionInfo(); return `running: ${v.running}, installed: ${v.installed ?? 'unknown'}${v.line ? `\n${v.line}` : ''}`; };
  function versionInfo() {
    const running = VERSION; const installed = readInstalledVersion(o.packageJson);
    const line = installed && installed !== running
      ? (semverGt(installed, running) ? 'a newer version is installed — reconnect the MCP server to load it' : `the installed version (${installed}) differs from the running one (${running}) — reconnect the MCP server to load it`) : '';
    return { running, installed, line };
  }
  /** 0.12.2: the front app by name (macOS), '' when unknown. */
  const frontNow = async () => backend.frontApp ? String(await backend.frontApp().catch(() => '')).trim() : '';
  const frontMatches = (now: string, want: string) => { const n = now.toLowerCase(), w = want.toLowerCase().replace(/\.app$/, ''); return !!n && !!w && (n === w || n.includes(w) || (n.length >= 3 && w.includes(n))); };
  /** Poll the front app until it matches `want` (or, failing that, until `ms` run out). changed = it is no longer `before`. */
  async function settleFront(want: string, before: string, ms: number) {
    const end = Date.now() + ms; let now = before;
    for (;;) {
      now = await frontNow();
      if (frontMatches(now, want)) return { now, matched: true, changed: now !== before };
      if (Date.now() >= end) return { now, matched: false, changed: !!now && now !== before };
      await sleep(200);
    }
  }
  const VM_RE = /prl_vm_app|prl_client_app|parallels|coherence|\bvm\b/i;
  const VM_NOTE = ' A full-screen or Coherence-mode VM window has no accessibility window (process prl_vm_app, 0 windows), so it cannot be focused by the keyboard/accessibility path. Options: `open -a "Parallels Desktop"` (or activate the VM app by name), or ONE click on the VM window — a click needs the operator\'s go when the VM is live.';
  async function noWindowFor(want: string) {
    try { const w = String(await backend.windows()); if (windowListProblems(w).length) return false;   // rc4: an incomplete list cannot say an app has no window
      return !w.toLowerCase().split('\n').some(l => l.toLowerCase().startsWith(want.toLowerCase())); } catch { return false; }
  }
  /** 0.14: an element by role + label — reads the window (accessibility tree) for itself and picks the best match; the handle returned is the only way to it. null = no match.
   *  `at` (native core): the application (and window) the caller named. Then only that window is read and searched (the same window rule as a scan's), never the front window of another application. */
  async function findElement(c: { role?: string; label: string }, at: { app?: string; window?: string | number; id?: string } = {}): Promise<Found | null> {
    if (!backend.axScan) throw new Error(AX_ONLY);
    const want = c.label.toLowerCase(), role = c.role?.toLowerCase().replace(/^ax/, '');
    let cut = '';   // native core: the tree that could not be read to its end
    const read = async (q: { app?: string; window?: string | number; id?: string }, where?: string, sheetOf?: string): Promise<PrivateRead> => {
      privateAt = ++reads;   // counted before it is made: the core may hold it even when its answer is lost
      let tree = await backend.axScan!({ ...q, max: 250, depth: 12, budget_ms: 6000 });
      if (gated && tree.truncated) {   // native core: more rows than were asked for: the tree is read to its end, so no row is called absent that was never read
        privateAt = ++reads;
        tree = { ...tree, ...(await backend.axScan!({ ...(tree.coreId ? { id: tree.coreId } : q), max: 2000, depth: 12, budget_ms: 6000 })) };
        // (a core reads no more than 2000 rows of a window, so a read that is full may be cut too)
        if (tree.truncated || tree.els.length >= 2000) cut = `the element tree of the window ${JSON.stringify(String(tree.window).replace(/[\u0000-\u001f]+/g, ' ').slice(0, 60))} of ${JSON.stringify(tree.app.slice(0, 40))} was cut at ${tree.els.length} rows`;
      }
      const mine: PrivateRead = { ...tree, ...(where ? { where } : {}), ...(sheetOf ? { sheetOf } : {}), by: 'private' };
      lastReadApp = tree.app; lastReadWhere = mine.where ?? ''; newest = mine;
      if (!gated) { callerScan = { ...tree, at: Date.now() }; persist(axScanFile, callerScan); }   // the built-in backends, as before
      return mine;
    };
    // native core: the tree of a window whose sheet is open holds the sheet's rows too: a row of role Sheet, then the sheet's controls. A row is the sheet's only where its id lies under the Sheet
    // row's id. null = no proven part (no Sheet row, more than one, ids that show nothing under it, or the tree is the sheet's own)
    const sheetPart = (els: AxEl[]): Set<number> | null => {
      const heads = els.flatMap((el, i) => (el.r === 'Sheet' ? [i] : []));
      if (heads.length !== 1) return null;
      const h = heads[0]!, s = els[h]!;
      const under = s.cid ? els.flatMap((el, i) => (el.cid?.startsWith(`${s.cid}.`) ? [i] : [])) : [];
      const part = new Set([h, ...under]);
      return under.length && part.size < els.length ? part : null;
    };
    const search = (tree: PrivateRead): Found | null => {
      const cand = tree.els.map((el, i) => ({ el, i })).filter(({ el }) => (role ? `${el.r} ${el.sr ?? ''}`.toLowerCase().replace(/ax/g, '').includes(role) : true) && (el.w > 0 || el.h > 0 || !role));
      const text = (el: AxEl) => [el.t, el.d].map(x => (x ?? '').toLowerCase());
      const part = gated ? sheetPart(tree.els) : null;   // a sheet blocks its window: of the two, the sheet's row is looked at first
      const rows = part ? [...cand.filter(x => part.has(x.i)), ...cand.filter(x => !part.has(x.i))] : cand;
      const whole = rows.find(({ el }) => text(el).includes(want)), hit = whole ?? rows.find(({ el }) => text(el).some(x => x && x.includes(want)));
      if (!hit) return null;
      const of = () => `the window ${JSON.stringify(String(tree.window).replace(/[\u0000-\u001f]+/g, ' ').slice(0, 60))} of ${JSON.stringify(String(tree.app).slice(0, 40))}`;
      const where = part?.has(hit.i) && !tree.sheetOf ? `the sheet of ${tree.where?.replace(', under its sheet', '') ?? of()}` : null;
      return { ref: refOf(hit.el, hit.i), el: hit.el, read: where ? { ...tree, where, sheetOf: tree.coreId ?? 'its window' } : tree, exact: !!whole };
    };
    // native core: with exactly one sheet on the window meant, the sheet is looked in first, then the window it is on. An exact label beats a partial one; between equals the sheet's
    const pair = gated ? await (backend as NativeCoreBackend).sheetFor?.(at) ?? null : null;
    /** nothing found: a tree that was cut cannot say that the element is not there */
    // (of a cut tree only an element with exactly that label is acted on: the exact one may be among the rows that were not read)
    const or = (hit: Found | null): Found | null => { if (cut && !hit?.exact) throw new Error(`${cut}: no row that was read has exactly that label, and no further row was read; nothing was sent`); return hit; };
    if (!pair) {
      const tree = await read(at);
      if (at.app && !tree.app.toLowerCase().includes(at.app.toLowerCase())) throw new Error(`the scan asked for ${JSON.stringify(at.app.slice(0, 40))} answered with a window of ${JSON.stringify(tree.app.slice(0, 40))}: nothing was sent`);
      return or(search(tree));
    }
    const of = `the window ${JSON.stringify(pair.under.title.replace(/[\u0000-\u001f]+/g, ' ').slice(0, 60))} of ${JSON.stringify(pair.under.app.slice(0, 40))}`;
    const inSheet = () => read({ id: pair.sheet.id }, `the sheet of ${of}`, pair.under.id);
    const first = search(await inSheet());
    if (first?.exact) return first;
    const second = search(await read({ id: pair.under.id }, `${of}, under its sheet`));
    if (second && (second.exact || !first)) return or(second);
    return or(first ? search(await inSheet()) : null);   // read again: the core acts only from its newest read
  }
  async function lookUp(a: any): Promise<Found> {
    const sw = a._target as ScriptWindow | undefined;   // a run script's label is looked up in the script's window and nowhere else
    const at: { app?: string; window?: string | number; id?: string } = !gated ? {} : sw ? (sw.id ? { id: sw.id } : { app: sw.app })
      : { ...(typeof a.app === 'string' && a.app ? { app: a.app as string } : {}), ...((typeof a.window === 'string' && a.window) || typeof a.window === 'number' ? { window: a.window as string | number } : {}) };
    const hit = await findElement({ role: a.role, label: String(a.label) }, at);
    if (!hit && (at.app || at.window !== undefined || at.id)) throw new Error(`no element with that label in the window of ${JSON.stringify(lastReadApp.slice(0, 40))} that was read${lastReadWhere.includes('under its sheet') ? ', nor in its sheet' : ''}; nothing was sent (scan lists what is there)`);
    if (!hit) throw new Error(`no element ${a.role ? `${a.role} ` : ''}${JSON.stringify(a.label)} in the front window (scan lists what is there)`);
    return hit;
  }
  /** native core: the window that a label with `app` / `window` was looked up (and acted on) in, for the result: never an act in a window the result does not name */
  const inWindow = (a: any, r: PrivateRead): string => (gated && !a._target && ((typeof a.app === 'string' && a.app) || (a.window !== undefined && a.window !== ''))
    ? ` — in ${r.where ?? `the window ${JSON.stringify(String(r.window).replace(/[\u0000-\u001f]+/g, ' ').slice(0, 60))} of ${JSON.stringify(String(r.app).slice(0, 40))}`}` : '');
  /** native core: put the window's name on an error of an act that was addressed by label (its reason code stays first) */
  const naming = (e: unknown, where: string) => { if (where && e instanceof Error) e.message += where.replace(' — in ', ' (in ') + ')'; return e; };
  /** native core: does the scan row say that the element takes text? */
  const takesText = (el: AxEl) => /^(AX)?(TextField|TextArea|SearchField|SecureTextField|ComboBox)$/.test(el.r) || /SecureTextField|SearchField/.test(el.sr ?? '') || !!el.st?.includes('editable');
  /** what a step of a run script acted on by its ref (native core): `elementAct` = through the element's own action, which brings no window to the front */
  type ActResult = { content: any[]; isError?: boolean; byRef?: string; /** a label step: the handle of the element it acted on */ byHit?: Found; /** the window a label was acted in */ on?: { app: string; window: string }; elementAct?: boolean; /** native core, a run script: the sentence of a press that closed the script's window */ closed?: string };
  /** what an act on an element is made with: a private handle, else the element a ref names in the caller's scan */
  const handleOf = (found: Found | null, ref: unknown): { el: AxEl; read: { app: string; window: string } } => found ? { el: found.el, read: found.read } : { el: refEl(String(ref ?? '')), read: callerScan! };
  /** how a result names an element: the caller's ref, else (a label: no ref of a private read is ever printed) its role and label */
  const roleAndName = (el: AxEl) => `${el.r.replace(/^AX/, '')} ${JSON.stringify((el.t || el.d || '').slice(0, 80))}`;
  /** press through the element's own action. Native core: `closed` = its window is no longer in the window list (a press that closes its window), also when the core answered that the outcome
   *  is unknown: the list is then read once. In a run script the window asked about is the script's; else the one the element was read in. */
  async function pressElement(a: any, el: AxEl, read: { app: string; window: string; coreId?: string }) {
    const sw = a._target as ScriptWindow | undefined;
    const win = !gated ? null : sw?.id ? { id: sw.id, app: sw.app } : read.coreId ? { id: read.coreId, app: read.app } : null;
    const gone = async () => !!win && (backend as NativeCoreBackend).closed(win);
    try {
      const r = await backend.axAct!({ app: read.app, window: read.window, path: el.p, act: 'press' });
      return { r, closed: r.ok !== false && await gone() };
    } catch (e) {
      // only the core's own "unknown" about this press: a refusal that says nothing was done, and a lost answer, stay as they are
      if (!(e instanceof CoreRefusal && /^[a-z0-9_]+: the outcome is UNKNOWN/.test(e.message) && await gone())) throw e;
      return { r: { ...el, ok: true, note: 'element action' }, closed: true };
    }
  }
  /** set_value (and, on the native core, type addressed to an element): write into the element and read it back. */
  async function writeElement(a: any): Promise<ActResult> {
    const text = (t: string) => ({ type: 'text', text: t });
    if (!backend.axAct) throw new Error(AX_ONLY);
    if (typeof a.text !== 'string') throw new Error('set_value needs text');
    let where = '', found: Found | null = (a._hit as Found | undefined) ?? null;   // `_hit`: a run script's `type` after a label step
    if (!found && !a.ref && a.label) { found = await lookUp(a); where = inWindow(a, found.read); if (!gated) a = { ...a, ref: found.ref }; }
    const { el, read } = handleOf(found, a.ref);
    const name = found && gated ? roleAndName(el) : String(a.ref);
    const insert = a.insert === true;
    if (insert && !gated) throw new Error('set_value insert:true (text at the caret, nothing cleared) is on the native core backend only: nothing was sent. Without it, set_value replaces the value and type writes at the caret.');
    const r = await backend.axAct({ app: read.app, window: read.window, path: el.p, act: insert ? 'insert' : 'set', value: a.text }).catch(e => { throw naming(e, where); });
    const mine = { ...(gated && a._in_script ? (found ? { byHit: found, elementAct: true } : { byRef: String(a.ref), elementAct: true }) : {}), ...(found ? { on: read } : {}) };
    // native core: the act was done and only the read afterwards was refused: never report that as a failed act (it would be repeated)
    if (gated && r.note?.startsWith('read back failed')) return { content: [text(`${insert ? 'inserted' : 'set'} ${a.text.length} chars ${insert ? 'into' : 'on'} ${name} — ${r.note}: scan and check before doing it again${where}`)], ...mine };
    if (insert) {
      const back = r.v.includes(a.text) ? 'read back: the value holds the inserted text' : r.vc ? `read back: ${cutNote(r)}, so the inserted text cannot be checked there` : `read back: the inserted text is NOT in the value (${r.v.length} chars): scan and check before inserting again`;
      return { content: [text(`inserted ${a.text.length} chars into ${name} at the caret, nothing cleared — ${back}${where}`)], ...mine };
    }
    const okv = r.vc ? r.vc === [...a.text].length && a.text.startsWith(r.v) : r.v === a.text;   // a cut value: its beginning and its length
    return { content: [text(okv ? `set ${name} value (${a.text.length} chars) — read back: matches${r.vc ? ` as far as it can be read (${cutNote(r)})` : ''}` : `set ${name}: read back DIFFERS (${r.vc ? cutNote(r) : `${r.v.length} chars`}) — the field may reformat or refuse direct set; use fill_field instead`), ...(where ? [text(where.replace(/^ — /, ''))] : [])], ...(okv ? {} : { isError: true }), ...mine };
  }
  async function act(a: any): Promise<ActResult> {
    const t0 = Date.now();
    if (gated && /^(osa|macshortcut|guest_[a-z_]+)$/.test(a.action)) throw new Error(`${a.action} is not available with the native core backend: it would reach the computer around the core's gate. Nothing was run.`);
    if (gated && a.action === 'key' && typeof a.text === 'string' && a.text) coreKeys(a.text);   // text given to `key` is refused before any guard or message can carry it
    if (a.action === 'lease') return leaseOp(a);
    if (a.action === 'ack_runaway') { const r = runaway.ack(a.reason); return { content: [{ type: 'text', text: r.message }], ...(r.ok ? {} : { isError: true }) }; }
    if (a.action === 'cleanup') return cleanupOp(a);
    // 0.3: display-free actions answer even when no screen is reachable (catalog, macros, stats, shortcut list)
    if (a.action === 'stats') { const vi = versionInfo(); return { content: [{ type: 'text', text: JSON.stringify({ ...summarize(a.since_min, a.log_path), running: vi.running, installed: vi.installed }, null, 1) }, ...(vi.line ? [{ type: 'text', text: vi.line }] : [])] }; }
    if (a.action === 'hotkey' && (a.list || !a.name)) return { content: [{ type: 'text', text: `native shortcuts (${platformOf(a)}) — {action:"hotkey", name}:\n${hotkeyCatalog(platformOf(a))}` }] };
    if (a.action === 'macro' && a.op === 'validate') { const m = a.name ? readMacro(a.name) : null; const src = m ? m.script : a.script;
      if (typeof src !== 'string' || !src.trim()) throw new Error('macro validate needs name (a saved macro) or script');
      return validateOp(src, { ...(m?.vars ?? {}), ...(a.vars ?? {}) }, a.live_menus !== false); }
    if (a.action === 'run' && a.validate) { const src = a.macro ? readMacro(a.macro).script : a.script;
      if (typeof src !== 'string' || !src.trim()) throw new Error('run needs script (desktop script lines) or macro (a saved macro name)');
      return validateOp(src, { ...(a.vars ?? {}) }, a.live_menus !== false); }
    if (a.action === 'macro') return macroOp(a);
    if (a.action === 'context') return contextOp(a);
    if (a.action === 'watch') return watchOp(a);
    if (a.action === 'app') return appOp(a);
    if (a.action === 'bus') return busOp(a);
    if (typeof a.action === 'string' && a.action.startsWith('guest_')) return guestOp(a);
    // 0.13 PERMISSION PREFLIGHT (macOS, unattended): refuse BEFORE any call that could raise a macOS dialog; a missing Screen Recording only drops the after-action
    // screenshot (with a note). Interactive mode: no-op (a person can answer a dialog).
    let softNote = '';
    if (policy.active && policy.unattended) {
      const reqs = requirementsForAction(a.action, a);
      const hard = reqs.filter(r => !r.soft), soft = reqs.filter(r => r.soft);
      if (hard.length) await policy.enforce(hard, a.action);
      if (soft.length && a.screenshot !== false && !(await policy.known(soft.map(r => ({ ...r, soft: false }))))) { a = { ...a, screenshot: false }; softNote = ' — no screenshot: Screen Recording is not granted and unattended mode does not ask (the action itself ran)'; }
    }
    const g = geo ?? await geometry();
    const text = (s: string) => ({ type: 'text', text: s });
    const img = (s: Shot) => ({ type: 'image', data: s.png.toString('base64'), mimeType: 'image/png' });
    // 0.12.2 settle_until_change: a screenshot right after a click can still show the PREVIOUS state. With the flag, the state before the action is
    // fingerprinted and `after` polls until it differs (max settle_ms, default 1500, cap 5000). 0.14: the fingerprint is the CHEAP hash (+ the front window id
    // where the backend has one) — ~25 ms a poll on X11 instead of ~300 ms (import + 3 xdotool spawns); NEXUS_DESKTOP_HASH=legacy restores the old signature.
    const settleOn = a.settle_until_change === true && (a.screenshot ?? true) && !READ_ONLY_ACTIONS.test(a.action) && !noPictures();
    const preSig = settleOn ? await changeSig() : null;
    // 0.14 adaptive settle: the baseline hash is taken BEFORE the action (one ~25 ms read), only when this call will wait adaptively. rc2: over the region of interest (see roiNow).
    const adaptiveWait = settleCfg.mode === 'adaptive' && typeof a.settle_ms !== 'number' && !settleOn && (a.screenshot ?? true) && !READ_ONLY_ACTIONS.test(a.action) && a.action !== 'run' && !noPictures();
    let point: Pt | null = null; if (adaptiveWait && Array.isArray(a.coordinate)) { try { point = toScreen(a.coordinate, g); } catch { /* invalid: the action reports it */ } }
    const preRoi = adaptiveWait ? await roiNow(g, point, true).catch(() => null) : null;
    const preHash = adaptiveWait ? await screenHash(boxPx(preRoi, g), true).catch(() => null) : null;
    /** the wait before a returned screenshot / zoom: explicit settle_ms = exactly that long; otherwise adaptive (cheap-hash polling) or, under NEXUS_DESKTOP_SETTLE=fixed, 600 ms */
    let settledHash: { last: string; seen: Set<string>; outcome: string; roi: Box | null } | null = null;
    const settleWait = async (fixedMs: number): Promise<string> => {
      if (typeof a.settle_ms === 'number') { await sleep(Math.max(0, Math.min(5000, a.settle_ms))); return ''; }
      if (settleCfg.mode === 'adaptive' && !noPictures()) {
        try {
          // a typed character or a plain key does not move or open windows: its "after" frame is the "before" one; anything else reads the frame again (a new window may have opened)
          const mayOpen = /^(launch|menu|hotkey|focus_window|press|shortcut)$/.test(a.action) || createsWindow(a).length > 0 || (a.action === 'key' && keyNeedsGuard(a.text) === false);   // a plain click uses the "before" frame + the box around the click: a dialog it opens sits over its parent
          const post = mayOpen ? await roiNow(g, point).catch(() => null) : preRoi; const roi = preRoi && post ? unionBox(preRoi, post) : null;   // either side unknown = the whole screen
          const same = sameBox(roi, preRoi);
          const io2: SettleIO = { hash: () => screenHash(boxPx(roi, g), true), sleep, now: () => Date.now() };
          const r = await adaptiveSettle(io2, { ...settleCfg.opts, capMs: Math.min(settleCfg.opts.capMs, Math.max(fixedMs, 100)), ...(preHash && same ? { baseline: preHash } : {}), ...(preHash && !same ? { startChanged: true } : {}) });
          settledHash = { last: r.hash, seen: new Set(r.seen), outcome: r.outcome, roi };
          return ` — settle: ${r.outcome} (${Math.round(r.ms)} ms${r.changed ? '' : ', screen unchanged'}${roi ? `, region ${Math.round((roi[2] - roi[0]) / g.f)}x${Math.round((roi[3] - roi[1]) / g.f)}` : ', whole screen'}${r.outcome === 'cap' ? '; the region never held still, frame returned as is' : ''})`; }
        catch { /* a backend that cannot hash falls back to the fixed wait below */ }
      }
      await sleep(fixedMs); return '';
    };
    const record = async () => { const f = await frontSignature().catch(() => null); if (f) shotFront = f; };
    /** native core with no pictures: the act is done, the result carries none. A short fixed wait (no screen to watch) lets a following scan see the state. */
    const unseen = async (msg: string, remember: boolean, waitMs: number) => {
      if (waitMs) await sleep(waitMs);
      if (remember) await record();
      return { content: [text(msg + noPictureNote() + softNote)] };
    };
    const after = async (msg: string, remember = false) => {
      const want = a.screenshot ?? true;
      if (!want) { if (remember) await record(); return { content: [text(msg + softNote)] }; }
      if (noPictures()) return unseen(msg, remember, typeof a.settle_ms === 'number' ? Math.max(0, Math.min(5000, a.settle_ms)) : 300);
      let settled = '';
      if (preSig !== null) {
        const max = Math.max(0, Math.min(5000, a.settle_ms ?? 1500)); const t1 = Date.now(); let changed = false;
        for (;;) { if (await changeSig() !== preSig) { changed = true; break; } if (Date.now() - t1 >= max) break; await sleep(Math.min(60, Math.max(0, max - (Date.now() - t1)))); }
        if (changed) await sleep(settleCfg.mode === 'fixed' ? 120 : 60);   // let a transition finish
        settled = ` — settled: ${changed ? 'changed' : 'timeout'} (${Date.now() - t1} ms)`;
      } else settled = await settleWait(600);
      if (noPictures()) return unseen(msg + settled, remember, 0);   // native core: the settle's own capture was the one that was refused: do not ask a second time
      let first: { s: Shot; front: string | null };
      // 0.16 (native core only): the core may refuse the screen read (a token without the capture scope) AFTER it has done the action: say "done, no screenshot", never that the action failed
      try { first = await shotWithFront(); } catch (e: any) { if (!gated) throw e; if (noPictures()) return unseen(msg + settled, remember, 0); return { content: [text(`${msg}${settled} — done, but no screenshot: ${String(e?.message ?? e).slice(0, 500)}`)] }; }
      let { s, front } = first;
      // 0.14 VERIFY after the capture: the screenshot itself takes ~250 ms, so the region can still repaint after the settle returned (the fixed 600 ms wait had the same tail). One cheap hash of
      // the SAME region AFTER the capture; a state not seen while settling (a blinking caret flips between two) means the frame is stale: settle once more and recapture, ONCE.
      // rc2: never when the settle ended on the cap (the region never held still: a second settle cannot converge either; the frame is returned and the result says `settle: cap`).
      if (settledHash && settledHash.outcome !== 'cap' && process.env.NEXUS_DESKTOP_SETTLE_VERIFY !== '0') {
        const h1 = await screenHash(boxPx(settledHash.roi, g), true).catch(() => null);
        if (h1 !== null && !settledHash.seen.has(h1)) {
          const io3: SettleIO = { hash: () => screenHash(boxPx(settledHash!.roi, g), true), sleep, now: () => Date.now() };
          const r2 = await adaptiveSettle(io3, { ...settleCfg.opts, baseline: h1, capMs: 400, quietMs: 120, minMs: 0 }).catch(() => null);
          if (r2) { ({ s, front } = await shotWithFront()); settled += ` — re-captured once: the region changed while the screenshot was being taken${r2.outcome === 'cap' ? ' and had not held still' : ''}`; }
        }
      }
      return { content: [text(`${msg}${settled} — screenshot ${s.width}×${s.height}${front ? ` — front: ${front}` : ''}`), img(s)] };
    };
    switch (a.action) {
      case 'info': {
        const c = await backend.cursor().catch(() => null); const fc = o.mode === 'real' ? await failsafeCorner() : null; const pm = await perms();
        return { content: [text(JSON.stringify({ version: VERSION, running: VERSION, installed: readInstalledVersion(o.packageJson), mode: o.mode, failsafe_corner: fc, failsafe_corner_px: fc ? (({ x, y }) => [Math.round(x / g.f), Math.round(y / g.f)])(cornerPt(fc, g)) : null, backend: backend.name, screen_points: [g.w, g.h], screenshot: [g.sw, g.sh], scale: +g.f.toFixed(4),
          cursor_screenshot_px: c ? [Math.round(c.x / g.f), Math.round(c.y / g.f)] : null, permissions: pm, unattended: policy.unattended, permission_policy: policy.active ? 'on' : 'off', host_app: policy.active ? policy.host.name : undefined, stop_file: stopFile, shared_stop_file: sharedStop, stopped: stopActive(), runaway_guard: { ...runaway.status(), window_observation: obsError ? `UNAVAILABLE (${obsError.slice(0, 160)}): only the input-pattern limits apply` : winSnap ? (winBad.size ? `ok, except ${[...winBad].slice(0, 5).join(', ')} (the windows of those apps could not be read and are not observed)` : 'ok') : 'not started (first action takes the baseline)' }, launch_allow_list: apps, state_bound_preflight: preflightOn() ? 'on' : 'off' })), text(`@nexus-cortex/desktop ${VERSION} (${backend.name}, ${o.mode})`), text(versionText())] };   // 0.11.7: a plain version line (field); 0.12.2: running/installed (+ reconnect hint)
      }
      case 'screenshot': {
        // 0.13 (#89: settle_ms + settle_until_change were accepted and said nothing): a screenshot WAITS when asked and says so
        let waited = '';
        if (a.settle_until_change === true) {
          const max = Math.max(0, Math.min(5000, a.settle_ms ?? 1500)); const t1 = Date.now(); let prev = await changeSig(), stable = false;
          while (Date.now() - t1 < max) { await sleep(Math.min(60, Math.max(0, max - (Date.now() - t1)))); const cur = await changeSig(); if (cur === prev) { stable = true; break; } prev = cur; }
          waited = ` — settled: ${stable ? 'stable' : 'timeout'} (${Date.now() - t1} ms)`;
        } else if (typeof a.settle_ms === 'number' && a.settle_ms > 0) { const ms = Math.min(5000, a.settle_ms); await sleep(ms); waited = ` — waited ${ms} ms before capturing`; }
        const { s, front } = await shotWithFront(); const pm = await perms();
        const warn = pm.screen_recording === false ? ' — WARNING: Screen Recording is NOT granted, so this shows only the wallpaper/menu bar, not app windows' : '';
        const sv = saveShot(s.png, a);
        return { content: [text(`screenshot ${s.width}×${s.height} (${backend.name})${front ? ` — front: ${front}` : ''}${waited}${warn}${sv ? ` — ${sv}` : ''}`), ...(sv && a.return_image === false ? [] : [img(s)])] }; }
      case 'zoom': {
        const r = normRegion(a.region); if (!r) throw new Error('zoom needs region [x1, y1, x2, y2] (or {x, y, width, height}) in screenshot pixels');
        const p1 = toScreen([r[0], r[1]], g), p2 = toScreen([r[2], r[3]], g);
        if (p2.x <= p1.x || p2.y <= p1.y) throw new Error('region must have x2 > x1 and y2 > y1');
        const outW = Math.min(1280, Math.round((p2.x - p1.x) * Math.max(1, Math.min(4, a.zoom_factor ?? 2))));
        const outH = Math.round(outW * (p2.y - p1.y) / (p2.x - p1.x));
        const png = await backend.capture(outW, outH, [p1.x, p1.y, p2.x, p2.y]);
        const sv = saveShot(png, a);
        return { content: [text(`zoom of [${r.join(', ')}] → ${outW}×${outH} (coordinates in this image are NOT screen coordinates)${sv ? ` — ${sv}` : ''}`), ...(sv && a.return_image === false ? [] : [img({ png, width: outW, height: outH })])] };
      }
      case 'shot': {   // 0.14: an image of the screen or a region, SCALED (scale 0.5 = half size, ~1/4 of the tokens); the run step `shot region=… scale=…`
        const sc = Math.max(0.1, Math.min(2, Number(a.scale ?? 1))); const r = a.region !== undefined ? normRegion(a.region) : null;
        if (a.region !== undefined && !r) throw new Error('shot region must be [x1, y1, x2, y2] (or {x, y, width, height}) in screenshot pixels');
        let png: Buffer, w: number, h: number;
        if (r) { const p1 = toScreen([r[0], r[1]], g), p2 = toScreen([r[2], r[3]], g); if (p2.x <= p1.x || p2.y <= p1.y) throw new Error('region must have x2 > x1 and y2 > y1');
          w = Math.max(1, Math.round((r[2] - r[0]) * sc)); h = Math.max(1, Math.round((r[3] - r[1]) * sc)); png = await backend.capture(w, h, [p1.x, p1.y, p2.x, p2.y]); }
        else { w = Math.max(1, Math.round(g.sw * sc)); h = Math.max(1, Math.round(g.sh * sc)); png = await backend.capture(w, h); }
        const sv = saveShot(png, a);
        return { content: [text(`shot ${w}×${h}${r ? ` of [${r.join(', ')}]` : ''} at scale ${sc}${r ? ' (coordinates in this image are NOT screen coordinates)' : ''}${sv ? ` — ${sv}` : ''}`), ...(sv && a.return_image === false ? [] : [img({ png, width: w, height: h })])] };
      }
      case 'cursor_position': { const c = await backend.cursor(); return { content: [text(JSON.stringify({ x: Math.round(c.x / g.f), y: Math.round(c.y / g.f) }))] }; }
      case 'wait': { await sleep(Math.max(0, Math.min(30, a.duration ?? 1)) * 1000); return after(`waited ${a.duration ?? 1}s`); }
      case 'windows': return { content: [text(await backend.windows())] };
      case 'stats': return { content: [text(JSON.stringify(summarize(a.since_min, a.log_path), null, 1))] };
      case 'scan': {
        if (!backend.axScan) throw new Error(AX_ONLY);
        const ts = Date.now(); const tree = await backend.axScan({ app: a.app, window: a.window, ...(a._window_id ? { id: a._window_id as string } : {}), max: a.max ?? 250, depth: a.depth ?? 12, budget_ms: a.budget_ms }); const took = Date.now() - ts;
        callerScan = { ...tree, at: Date.now() }; persist(axScanFile, callerScan); callerRead = ++reads; lastReadApp = tree.app;
        const f = a.filter ?? {}; const q = typeof f.hasText === 'string' ? f.hasText.toLowerCase() : null;
        const rows = tree.els.map((el, i) => ({ el, i })).filter(({ el }) =>
          (f.interactive ? interactive(el) : true) && (f.role ? `${el.r} ${el.sr ?? ''}`.toLowerCase().includes(String(f.role).toLowerCase().replace(/^ax/, '')) : true)
          && (q ? `${el.t}\n${el.d}\n${el.v}`.toLowerCase().includes(q) : true) && (a.include_hidden ? true : el.w > 0 && el.h > 0));
        const shown = rows.slice(0, a.limit ?? 120);
        return { content: [text(`accessibility scan — ${tree.app} / ${JSON.stringify(tree.window)}${tree.pick ? ` — read ${tree.pick}` : ''} — ${tree.els.length} elements in ${took} ms${tree.timed_out ? ` — PARTIAL: stopped at the ${Math.round((a.budget_ms ?? 90000) / 1000)} s budget (scope it: window + depth 3-5 + a filter; or budget_ms)` : ''}${tree.diag ? ` — biggest batched node: ${tree.diag.children} children in ${tree.diag.ms} ms (${Object.entries(tree.diag.attr_ms).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}${tree.events ? ` (${tree.events} Apple Events, ${tree.abatched ?? 0} attribute-batched nodes, ${tree.batch === false ? 'properties batch refused → per-element below 4 children, containers only' : `${tree.batched ?? 0} properties-batched`})` : ''}${tree.truncated ? ' (TRUNCATED at max — for big windows scope it up front: window:"…", depth:4–6, and filter {interactive:true} or {hasText:…}; raise max only if needed)' : ''}; ${rows.length} match${rows.length > shown.length ? `, first ${shown.length} shown` : ''}. Coordinates are screenshot px; act with press {ref} / set_value {ref, text} / grab {ref}.\n` +
          shown.map(({ el, i }) => elLine(el, i, g)).join('\n'))] };
      }
      case 'grab': {
        if (!backend.axAct) throw new Error(AX_ONLY);
        let el: AxEl | undefined;
        // native core: a point names no ref. After a read the tool made for itself the newest read is that one: the element at the point is taken from it, and no ref of it is printed
        const point = gated && !a.ref && !!a.coordinate && reads !== callerRead ? newest : null;
        if (a.ref) el = refEl(a.ref);
        else if (a.coordinate) {
          if (!point && !ensureScan()) throw new Error('grab by coordinate needs a scan first (it picks the smallest scanned element containing the point)');
          const pt = toScreen(a.coordinate, g);
          el = (point ?? callerScan!).els.filter(e => e.w > 0 && e.h > 0 && pt.x >= e.x && pt.x <= e.x + e.w && pt.y >= e.y && pt.y <= e.y + e.h).sort((x, y) => x.w * x.h - y.w * y.h)[0];
          if (!el) throw new Error(`no scanned element contains [${a.coordinate}]`);
        } else throw new Error('grab needs ref (from scan) or coordinate');
        const from = point ?? callerScan!;
        const live = await backend.axAct({ app: from.app, window: from.window, path: el.p, act: 'get' });
        const i = from.els.indexOf(el);
        return { content: [text(JSON.stringify({ ref: point ? undefined : refOf(el, i), role: live.r, subrole: live.sr || undefined, title: live.t, description: live.d || undefined, value: live.v, ...(live.vc ? { value_note: cutNote(live), value_truncated: true, value_chars: live.vc } : {}), help: live.help || undefined,
          enabled: live.e, focused: live.f, ...(live.st ? { states: live.st } : {}), children: live.n, center_px: centerPx(live, g), size_px: [Math.round(live.w / g.f), Math.round(live.h / g.f)] }, null, 1))] };
      }
      // native core, `_held` (the verbs surface asks before it uses an address of its last scan): after a read the tool made for itself since that scan, the address is stale
      case 'verb_gate': if (gated && a._held && privateAt > verbsAt) throw new CoreRefusal(CORE_STALE_REF, 'stale');
        return { content: [text('ok')] };
      case 'verb_refuse': { const why = String(a.reason ?? 'refused'); (a._pre ??= {}).refusal = why; throw new Error(why); }   // 0.15: a state_id the verb layer refused: an error that goes through handle() so the refusal is audited
      case 'verb_front': {   // the front window's frame + the "front-window reference" the type guard compares with (a verb that looks at the front window records it)
        const sig = await frontSignature().catch(() => null); if (sig && typeGuardOn) shotFront = sig;
        const fr = await backend.frontFrame?.().catch(() => null);
        return { content: [text(JSON.stringify({ front: sig, rect: fr ? { x: Math.round(fr[0] / g.f), y: Math.round(fr[1] / g.f), w: Math.round((fr[2] - fr[0]) / g.f), h: Math.round((fr[3] - fr[1]) / g.f) } : null }))] };
      }
      case 'verb_front_report': return { content: [text(JSON.stringify(await frontReport()))] };   // rc4: `nexus-desktop doctor --front` (read-only; no titles)
      case 'verb_front_window': return { content: [text(JSON.stringify(await frontWindowNow()))] };   // 0.15.0: what the verb layer compares before it sends keys or text (never refuses itself: { why } says it could not be read)
      case 'verb_workspace': {
        const w = await verbWindows(g); const c = await backend.cursor().catch(() => null);
        if (typeGuardOn && w.front.app && !guestAlive()) shotFront = `${w.front.app}${w.front.window ? ` — ${w.front.window}` : ''}`; else if (typeGuardOn) { const sig = await frontSignature().catch(() => null); if (sig) shotFront = sig; }
        return { content: [text(JSON.stringify({ backend: backend.name, screen: { w: g.w, h: g.h, shot: [g.sw, g.sh], scale: +g.f.toFixed(4) }, cursor: c ? [Math.round(c.x / g.f), Math.round(c.y / g.f)] : null, front: w.front, windows: w.rows, ...(w.note ? { note: w.note } : {}) }))] };
      }
      case 'verb_scan': {
        const f = a.filter ?? {}; const q = typeof f.hasText === 'string' && f.hasText ? f.hasText.toLowerCase() : null;
        const role = f.role ? String(f.role).toLowerCase().replace(/^ax/, '') : null;
        if (backend.axScan) {
          const ownScan = !(gated && a._private === true);   // native core: a look-up by the verbs surface (find by text, wait for text) is a private read: no ref reaches it
          if (!ownScan) privateAt = ++reads;   // counted before it is made: the core may hold it even when its answer is lost
          const ts = Date.now(); const tree = await backend.axScan({ app: a.app, window: a.window, ...(a._how ? { how: a._how } : {}), max: a.max ?? 250, depth: a.depth ?? 12, budget_ms: a.budget_ms });
          if (ownScan) { callerScan = { ...tree, at: Date.now() }; persist(axScanFile, callerScan); callerRead = ++reads; verbsAt = reads; } else newest = { ...tree, by: 'private' }; lastReadApp = tree.app;
          const rows = tree.els.map((el, i) => ({ el, i })).filter(({ el }) =>
            (f.interactive ? interactive(el) : true) && (role ? `${el.r} ${el.sr ?? ''}`.toLowerCase().includes(role) : true)
            && (q ? `${el.t}\n${el.d}\n${secure(el) ? '' : el.v}`.toLowerCase().includes(q) : true) && (a.include_hidden ? true : el.w > 0 && el.h > 0)).map(({ el, i }) => verbRow(el, i, g));
          let winHits: VWin[] = [];
          if (a.windows_too && q && backend.state) winHits = (await verbWindows(g).catch(() => ({ rows: [] as VWin[] }))).rows.filter(x => `${x.title}\n${x.app}`.toLowerCase().includes(q));
          // 0.15 state-bound actions: the window that owns these rows, identified NOW from the window stack (identity + frame the later preflight compares with)
          const own = await scanOwner(g, tree.app, tree.window, tree.wid);
          // 0.15.0: the id of the scanned window for the keys-and-text rule, independent of the preflight (which may be off, or the stack unreadable): the front window, when it is the scanned one
          let lookId = own.owner?.ident;   // rc4: the owner's id as the stack read gives it, with its kind (the same kind frontWindowNow gives the front window)
          if (!lookId) { const fw = await frontWindowNow().catch(() => null); if (fw && !('why' in fw) && fw.id && appMatches(fw.app, tree.app) && (!fw.title || !tree.window || fw.title === tree.window) && (!tree.wid || fw.id.endsWith(`:${tree.wid}`))) lookId = fw.id; }
          return { content: [text(JSON.stringify({ level: 'elements', app: tree.app, window: tree.window, ...(lookId ? { look_id: lookId } : {}), total: tree.els.length, ms: Date.now() - ts, partial: !!tree.timed_out, rows, ...(winHits.length ? { windows: winHits } : {}), ...(tree.pick ? { note: tree.pick } : {}), owner: own.owner, ...(own.why ? { owner_note: own.why } : {}) }))] };
        }
        // no element tree on this backend (X11: AT-SPI is not wired): the scan lists the NATIVE WINDOWS, one row each, so scan -> act by address still works at window level
        const ts = Date.now(); const w = await verbWindows(g); const want = (s: unknown) => (typeof s === 'string' && s ? s.toLowerCase() : null);
        const wa = want(a.app), ww = want(a.window);
        const rows = w.rows.map((x, i) => ({ x, i })).filter(({ x }) => (wa ? x.app.toLowerCase().includes(wa) : true) && (ww ? x.title.toLowerCase().includes(ww) : true)
          && (q ? `${x.title}\n${x.app}`.toLowerCase().includes(q) : true) && (role ? 'window'.includes(role) : true) && (a.include_hidden ? true : x.w > 0 && x.h > 0))
          .map(({ x, i }) => ({ ref: `e${i + 1}`, role: 'window', name: x.title.slice(0, 80), app: x.app, ...(x.id ? { id: x.id } : {}), cx: x.x + Math.round(x.w / 2), cy: x.y + Math.round(x.h / 2), w: x.w, h: x.h, ...(x.focused ? { focused: true } : {}), interactive: true,
          ...(x.id && !x.min ? { win: ownerOf(x) } : {}) }));
        return { content: [text(JSON.stringify({ level: 'windows', app: w.front.app, window: w.front.window, ...(w.frontId ? { front_id: tagId(idKindFor(backend.name, 'state'), w.frontId)! } : {}), total: w.rows.length, ms: Date.now() - ts, partial: false, rows, ...(w.note ? { note: w.note } : {}) }))] };
      }
      case 'verb_grab': {
        if (a.win_id) {   // window level: re-read the window now, so a changed title is what comes back
          const w = (await verbWindows(g)).rows.find(x => x.id === String(a.win_id));
          if (!w) throw new Error(`the window ${a.win_id} is gone (workspace lists the open ones)`);
          return { content: [text(JSON.stringify({ ref: a.ref, role: 'window', name: w.title, app: w.app, id: w.id, focused: w.focused, at: [w.x + Math.round(w.w / 2), w.y + Math.round(w.h / 2)], size: [w.w, w.h] }))] };
        }
        if (!backend.axAct) throw new Error('grab of an element needs the accessibility tree, which this backend does not have (grab a window address from scan, or use screenshot)');
        const el = refEl(a.ref);
        const live = await backend.axAct({ app: callerScan!.app, window: callerScan!.window, path: el.p, act: 'get' });
        const [cx, cy] = centerPx(live, g); const sec = secure(live);
        return { content: [text(JSON.stringify({ ref: a.ref, role: live.r.replace(/^AX/, ''), ...(live.sr ? { sub: live.sr.replace(/^AX/, '') } : {}), name: live.t || live.d || '', ...(live.d && live.t && live.d !== live.t ? { description: live.d } : {}),
          value: sec ? '(hidden: secure field)' : live.v, ...(live.vc ? { value_note: cutNote(live), value_truncated: true, value_chars: live.vc } : {}), ...(live.help ? { help: live.help } : {}), enabled: live.e, focused: !!live.f, ...(live.st ? { states: live.st } : {}), children: live.n, at: [cx, cy], size: [Math.round(live.w / g.f), Math.round(live.h / g.f)] }))] };
      }
      case 'hotkey': if (a.list || !a.name) return { content: [text(`native shortcuts (${platformOf(a)}) — {action:"hotkey", name}:\n${hotkeyCatalog(platformOf(a))}`)] }; break;
      case 'menu': if (a.list || !a.path) {
        if (!backend.menuList) throw new Error('menu by name is macOS-only — on X11 / inside a Windows VM use hotkeys (alt+letter opens menus) and macros');
        return { content: [text(await backend.menuList(a.app, a.top, a.include_recent === true))] }; } break;
      case 'shortcut': if ((a.op ?? 'list') === 'list') {
        if (!backend.shortcutList) throw new Error('app shortcuts are macOS-only (NSUserKeyEquivalents)'); if (!a.app) throw new Error('shortcut list needs app');
        return { content: [text(JSON.stringify(await backend.shortcutList(a.app), null, 1))] }; } break;
      case 'macro': return macroOp(a);
    }
    leaseCheck(a);
    await guard();
    // rc2: runaway gate (tripped state, repeat limits); the window baseline is taken once, before the first mutating action
    { const refuse = runaway.gate(a, !!a._in_script); if (refuse) throw new Error(refuse); if (!winSnap && !READ_ONLY_ACTIONS.test(a.action)) { const r = await readWindows(); winSnap = r ? r.rows : null; winBad = new Set(r ? r.bad.keys() : []); } }
    // native core, a run script with a window of its own: before this line sends anything to "whatever is in front", that window is made the front one and the core's answer says it is (or nothing is sent)
    const hold = typeof a._hold === 'function' ? a._hold as (point?: Pt, partial?: boolean) => Promise<void> : null;
    if (hold && a.ref && !a.coordinate && /_click$/.test(a.action) && !refEl(a.ref).e) throw new CoreRefusal('disabled: the element is disabled; scan again or choose another', 'disabled');   // said first: nothing is focused for it
    if (hold) await hold(/^(left_click|right_click|middle_click|double_click|triple_click|mouse_move|left_click_drag|scroll|fill_field)$/.test(a.action)
      ? (a.coordinate ? toScreen(a.coordinate, g) : a.ref ? toScreen(centerPx(refEl(a.ref), g), g) : undefined) : undefined);
    await frontGuard(a);
    await preflightGate(a, g);   // 0.15: after every gate above, before the native call (only an addressed verb action carries `_bind`)
    switch (a.action) {
      // 0.11.0: macOS native automation — scripts and the user's own Shortcuts instead of driving the UI (guarded + audited like any action)
      case 'osa': case 'macshortcut': {
        if (process.platform !== 'darwin') throw new Error(`${a.action} is macOS-only`);
        const exec: Exec = (cmd, args, o) => new Promise((res) => {
          const c = execFile(cmd, args, { timeout: o?.timeoutMs ?? 60000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' }, (err: any, stdout, stderr) =>
            res({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }));
          // 0.11.1 (field): ALWAYS close stdin — `shortcuts run` reads a non-TTY stdin as its input and waits for EOF (blocked > 5 min under an agent shell)
          c.stdin?.end(o?.input ?? '');
        });
        if (a.action === 'osa') {
          if (typeof a.source !== 'string' || !a.source.trim()) throw new Error('osa needs source (AppleScript, or JXA with lang:"jxa")');
          const r = await runOsa(exec, a.source, a.lang === 'jxa' ? 'jxa' : 'applescript', { validate: a.validate === true });
          return { content: [text(JSON.stringify(r, null, 1))], ...(r.ok ? {} : { isError: true }) };
        }
        const op = a.op === 'run' ? 'run' : 'list';
        // 0.13: a Shortcut's own actions can raise their own macOS prompts and the tool cannot see which — unattended, `run` needs an explicit opt-in
        if (op === 'run' && policy.active && policy.unattended && !/^(1|true|on|yes)$/i.test(process.env.NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN ?? ''))
          throw new Error('macshortcut run was not attempted: a Shortcut can contain actions that raise their own macOS permission prompts, and unattended mode never shows a dialog. Run it once at the keyboard, or set NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN=1 for a Shortcut you have already allowed. Unattended mode never shows the macOS dialog.');
        const r = await runShortcuts(exec, op, a.name, typeof a.input === 'string' ? a.input : undefined, { outputType: a.output_type });
        return { content: [text(JSON.stringify(r, null, 1))], ...(r.ok ? {} : { isError: true }) };
      }
      case 'mouse_move': { const p = toScreen(a.coordinate, g); await backend.move(p); await verifyAt(p, 'mouse_move'); return after(`moved to [${a.coordinate}]`); }
      case 'left_click': case 'right_click': case 'middle_click': case 'double_click': case 'triple_click': {
        const button = a.action === 'right_click' ? 'right' : a.action === 'middle_click' ? 'middle' : 'left';
        const n = a.action === 'double_click' ? 2 : a.action === 'triple_click' ? 3 : 1;
        const target = gated && !a.coordinate && a.ref ? refEl(a.ref) : null;   // native core: the result names the element
        if (target && !target.e) throw new CoreRefusal('disabled: the element is disabled; scan again or choose another', 'disabled');
        const named = target ? `${a.action} on ${target.r.replace(/^AX/, '')} ${JSON.stringify((target.t || target.d || '').slice(0, 80))} [${a.ref}]` : '';
        // native core, inside a run script: `click e1` is the element's own action (no coordinates, so no coordinates scope; under a sheet the core answers for the element)
        if (target && a._in_script && a.action === 'left_click' && backend.axAct) {
          const { r, closed } = await pressElement(a, target, callerScan!);
          const gone = closed ? `pressed ${roleAndName(target)}; its window closed` : '';
          return { ...(await after(gone || `${named} via ${r.note}`)), byRef: String(a.ref), elementAct: true, ...(gone ? { closed: gone } : {}) };
        }
        const p = a.coordinate ? toScreen(a.coordinate, g) : a.ref ? toScreen(centerPx(refEl(a.ref), g), g) : await backend.cursor();
        await backend.click(p, button, n); await verifyAt(p, a.action);
        const front = a.report_front && backend.frontApp ? ` — frontmost app: ${await backend.frontApp().catch(() => '?')}` : '';
        const clicked = await after(target ? `${named}${front}` : `${a.action} at [${a.coordinate ?? 'cursor'}]${front}`);
        return target && a._in_script ? { ...clicked, byRef: String(a.ref) } : clicked;
      }
      case 'left_click_drag': { const e = toScreen(a.coordinate, g); await backend.drag(toScreen(a.start_coordinate, g), e); await verifyAt(e, 'left_click_drag'); return after(`dragged [${a.start_coordinate}] → [${a.coordinate}]`); }
      case 'scroll': {
        const p = a.coordinate ? toScreen(a.coordinate, g) : await backend.cursor();
        await backend.scroll(p, a.scroll_direction ?? 'down', a.scroll_amount ?? 3); return after(`scrolled ${a.scroll_direction ?? 'down'} ×${a.scroll_amount ?? 3}`);
      }
      case 'type': { if (typeof a.text !== 'string' || !a.text) throw new Error('type needs text');
        if (byElement(a)) {   // native core: the text goes into that element at its caret; no key is pressed
          if (a.press_enter === true || a.press_enter === 'true') throw new Error('type with a ref puts the text into that element and cannot press Return (a key goes to the front window): send it without press_enter, then key "Return". Nothing was sent.');
          return writeElement({ ...a, insert: true });
        }
        // the front-window check ran in frontGuard() before this switch (rc2: also in a cold process, also for key / fill / set_value)
        // 0.13 (#90: `pressEnter` was dropped by the schema and the result said "typed N chars" as if the command had run): Return is its OWN key event after a
        // short pause, and the result says whether it was sent. On macOS a trailing newline in the text is treated the same way.
        let typed: string = a.text, enter = a.press_enter === true || a.press_enter === 'true', trailing = false;
        if (!enter && backend.name.startsWith('macos') && /[\r\n]$/.test(typed) && typed.replace(/[\r\n]+$/, '')) { typed = typed.replace(/[\r\n]+$/, ''); enter = true; trailing = true; }
        await backend.type(typed, { via: a.type_via, charDelayMs: a.char_delay_ms, pasteKey: a.paste_key });
        let ret = '';
        if (enter) {
          await sleep(180);
          await hold?.(undefined, true);
          try { await backend.key('Return'); } catch (e: any) {
            const code = gated ? unknownOutcome(String(e?.message ?? e)) : null;
            if (code) throw new CoreRefusal(`${code}: ${CORE_UNKNOWN_OUTCOME} — typed ${typed.length} chars; whether the Return key was pressed is NOT known`, code);
            throw new Error(`typed ${typed.length} chars but the Return key was NOT sent (${String(e?.message ?? e).slice(0, 160)})`);
          }
          ret = trailing ? ' + Return sent as its own key event (the trailing newline)' : ' + Return sent as its own key event';
        }
        return after(`typed ${typed.length} chars${a.type_via === 'paste' ? ' (paste)' : a.char_delay_ms ? ` (${a.char_delay_ms} ms/char)` : ''}${ret}${enter ? ' — the tool cannot see whether the program acted on it: check with a screenshot or scan' : ''}`); }
      case 'key': { if (typeof a.text !== 'string' || !a.text) throw new Error('key needs text, e.g. "Return", "cmd+space", "ctrl+shift+t"');
        const k = await guestKey(a.text, a.guest_keys);
        const combos = hold ? k.combo.trim().split(/\s+/) : [k.combo];   // a script with its own window: one combo can change the front window, so it is confirmed before each
        for (const [i, c] of combos.entries()) { if (i) await hold!(undefined, true); await backend.key(c); }
        return after(`pressed ${k.combo}${k.note}`); }
      case 'fill_field': {
        // 0.2.7 (field: date pickers navigated page by page through calendars): ONE call = click the field's text → (Escape a popup) →
        // select existing content → type → commit key; returns a zoomed crop of the field to verify (full screenshot only on request).
        const p = toScreen(a.coordinate, g); const sel = a.select ?? 'triple_click';
        await backend.click(p, 'left', sel === 'double_click' ? 2 : sel === 'triple_click' ? 3 : 1); await verifyAt(p, 'fill_field');
        const still = async () => { await hold?.(undefined, true); };
        if (a.escape_first) { await sleep(120); await still(); await backend.key('Escape'); await sleep(120); }
        if (sel === 'select_all' || a.escape_first && sel !== 'none') await still();
        if (sel === 'select_all' || a.escape_first && sel !== 'none') await backend.key((await guestKey(a.select_all_key ?? (backend.name.startsWith('macos') ? 'cmd+a' : 'ctrl+a'), a.guest_keys)).combo);
        if (typeof a.text === 'string' && a.text.length) { await still(); await backend.type(a.text, { via: a.type_via, charDelayMs: a.char_delay_ms, pasteKey: a.paste_key }); }
        const commit = typeof a.commit_key === 'string' && !/^(none|)$/i.test(a.commit_key.trim()) ? a.commit_key : null;   // 0.2.9: 'none' = type without committing
        if (commit) { await still(); await backend.key(commit); }
        // 0.14: adaptive settle (cap 400 ms); inside `run` the zoom is not returned by default (a frame per step is what run is meant to avoid) so nothing waits for it
        if (a._no_zoom) {
          if (typeof a.settle_ms === 'number') await sleep(Math.max(0, Math.min(5000, a.settle_ms)));
          return { content: [text(`filled field at [${a.coordinate}] (${sel}${a.escape_first ? ' + Escape' : ''}, ${a.text?.length ?? 0} chars${a.type_via === 'paste' ? ' via paste' : a.char_delay_ms ? ` @${a.char_delay_ms} ms/char` : ''}${commit ? `, then ${commit}` : ', no commit key'}) — no zoom in run (add: zoom X1,Y1,X2,Y2 or shot region=… to verify)`)] };
        }
        await settleWait(400);
        const half = { w: Math.round(240 * g.f), h: Math.round(30 * g.f) };
        const r: [number, number, number, number] = [Math.max(0, p.x - half.w), Math.max(0, p.y - half.h), Math.min(g.w, p.x + half.w), Math.min(g.h, p.y + half.h)];
        const zw = Math.min(960, (r[2] - r[0]) * 2), zh = Math.round(zw * (r[3] - r[1]) / (r[2] - r[0]));
        let crop: Buffer | null = null;
        if (gated) {   // native core: the field is filled; a refused picture afterwards is never a failed fill
          let why = '';
          if (!noPictures()) { try { crop = await backend.capture(zw, zh, r); } catch (e: any) { why = ` — done, but no zoom: ${String(e?.message ?? e).slice(0, 500)}`; } }
          if (!crop) return { content: [text(`filled field at [${a.coordinate}] (${sel}${a.escape_first ? ' + Escape' : ''}, ${a.text?.length ?? 0} chars${commit ? `, then ${commit}` : ', no commit key'})${noPictures() ? noPictureNote() : why}`)] };
        } else crop = await backend.capture(zw, zh, r);
        const parts: any[] = [text(`filled field at [${a.coordinate}] (${sel}${a.escape_first ? ' + Escape' : ''}, ${a.text?.length ?? 0} chars${a.type_via === 'paste' ? ' via paste' : a.char_delay_ms ? ` @${a.char_delay_ms} ms/char` : ''}${commit ? `, then ${commit}` : ', no commit key'}) — zoom of the field below (verify the value; NOT screen coordinates)`), img({ png: crop, width: zw, height: zh })];
        if (a.screenshot === true) { const s = await shot(); parts.push(text(`screenshot ${s.width}×${s.height}`), img(s)); }
        return { content: parts };
      }
      case 'press': {
        if (!backend.axAct) throw new Error(AX_ONLY);
        let where = '', found: Found | null = null;
        if (!a.ref && a.label) { found = await lookUp(a); where = inWindow(a, found.read); if (!gated) a = { ...a, ref: found.ref }; }   // 0.14: press by role + label (a fresh read of the window)
        const { el, read } = handleOf(found, a.ref);
        const { r, closed } = await pressElement(a, el, found?.read ?? callerScan!).catch(e => { throw naming(e, where); });
        const name = found && gated ? roleAndName(el) : String(a.ref);
        if (!r.ok) { const [cx, cy] = centerPx(el, g); const p = toScreen([cx, cy], g); await backend.click(p, 'left', 1); await verifyAt(p, 'press'); return after(`pressed ${name} by clicking its center (${r.note})`); }
        const gone = closed ? `pressed ${roleAndName(el)}; ${found?.read.sheetOf && found.read.sheetOf !== found.read.coreId ? 'the sheet closed' : 'its window closed'}` : '';
        const pressed = await after(gone ? `${gone}${where}` : `pressed ${found && gated ? name : `${a.ref} (${el.r.replace(/^AX/, '')} ${JSON.stringify(el.t || el.d)})`} via ${gated ? r.note : 'AXPress'}${where}`);
        const on = found ? { on: read } : {};
        return gated && a._in_script ? { ...pressed, ...on, ...(found ? { byHit: found } : { byRef: String(a.ref) }), elementAct: true, ...(gone ? { closed: gone } : {}) } : { ...pressed, ...on };
      }
      case 'set_value': return writeElement(a);
      case 'hotkey': { const combo = hotkeyFor(a.name, platformOf(a)); await backend.key(combo); return after(`hotkey ${a.name} = ${combo}`); }
      case 'menu': {
        if (!backend.menuInvoke) throw new Error('menu by name is macOS-only — on X11 / inside a Windows VM use hotkeys (alt+letter opens menus) and macros');
        const mp = Array.isArray(a.path) ? a.path : String(a.path).split('>').map((x: string) => x.trim()).filter(Boolean);
        if (mp.length < 2) throw new Error('menu path needs at least a menu and an item, e.g. ["File","Save As…"] or "File > Save As…"');
        return after(await backend.menuInvoke(mp, a.app));
      }
      case 'shortcut': {
        const op = a.op; if (!a.app || !a.menu_item) throw new Error('shortcut set/remove needs app and menu_item');
        const title = keyEquivalentTitle(a.menu_item);
        if (op === 'remove') { if (!backend.shortcutRemove) throw new Error('app shortcuts are macOS-only'); const bid = await backend.shortcutRemove(a.app, title);
          return { content: [text(`removed the app shortcut for "${[a.menu_item].flat().join(' > ')}" in ${a.app} (${bid}); quit + reopen ${a.app} to unload it`)] }; }
        if (op === 'set') { if (!backend.shortcutSet) throw new Error('app shortcuts are macOS-only'); if (!a.keys) throw new Error('shortcut set needs keys, e.g. "cmd+opt+e"');
          const bid = await backend.shortcutSet(a.app, title, comboToKeyEquivalent(a.keys));
          return { content: [text(`created ${a.keys} → "${[a.menu_item].flat().join(' > ')}" in ${a.app} (${bid}). Apps read App Shortcuts at launch: QUIT and reopen ${a.app}, then {action:"key", text:"${a.keys}"} runs it. Remove with op:"remove".`)] }; }
        throw new Error('shortcut op: set | remove | list');
      }
      case 'run': {
        const src = a.macro ? readMacro(a.macro).script : a.script;
        if (typeof src !== 'string' || !src.trim()) throw new Error('run needs script (desktop script lines) or macro (a saved macro name)');
        // 0.14: the WHOLE script is compiled (macros expanded, ${vars} and `set` resolved, if/else/end shaped) before the first step runs; any error = nothing runs.
        // NEXUS_DESKTOP_RUN_PRECHECK=0 restores the old lazy behaviour (an unparsable line fails only when it is reached).
        const prog = compileProgram(src, { core: gated, vars: { ...(a.vars ?? {}) }, readMacro: (n) => { try { return readMacro(n); } catch { return null; } } });
        const runnable = process.env.NEXUS_DESKTOP_RUN_PRECHECK === '0' ? { ...prog, errors: [] } : prog;
        if (runnable.errors.length) return { content: [text(`script NOT RUN (nothing was executed) — ${runnable.errors.length} error(s) found before the first step:\n${runnable.errors.map(e => `  ${humanLabel(e.label)}: ${e.message}`).join('\n')}\nrun {script, validate:true} also checks hotkey names, menu paths and the allow-list.`)], isError: true };
        // rc2: a script that would open more than 3 windows is rejected before it runs (NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS raises it)
        const countCreators = (steps: Step[]): number => steps.reduce((n, st) => n + (st.kind === 'act' ? createsWindow(fromRequest(st.req)).length : st.kind === 'if' ? Math.max(countCreators(st.then), countCreators(st.else)) : 0), 0);
        lastRunCreators = countCreators(runnable.steps);
        if (lastRunCreators > maxScriptWindows) return { content: [text(`runaway guard: this script would create ${lastRunCreators} windows (more than ${maxScriptWindows}); NOTHING was run. A window-creating input (cmd+n, cmd+t, ctrl+n, launch, File > New ...) is never looped: open what the task needs with a few separate, observed steps. Lever: NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS=<n>.`)], isError: true };
        if (policy.active && policy.unattended) await policy.enforce(requirementsForScript(collectSteps(src, { ...(a.vars ?? {}) }, a.macro ? 1 : 0)), 'run');   // 0.13: the whole script is checked first — never half-run
        const fixedMode = settleCfg.mode === 'fixed', fillZoom = /^(1|true|on)$/i.test(process.env.NEXUS_DESKTOP_RUN_FILL_ZOOM ?? '');
        const pngWH = (b: Buffer) => (b.length > 24 && b.subarray(1, 4).toString() === 'PNG' ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : { width: 0, height: 0 });
        // 0.12.1: a named script keeps its lease for as long as it runs — waits renew nothing, so a long `wait` lapsed the lease mid-script (field 12-06)
        const me = asName(a);
        const hb = me ? setInterval(() => { try { const l = readLease(); if (l && l.holder === me) writeLease(me, leaseTtlMs, l.since); } catch { /* best effort */ } }, Math.max(2000, Math.floor(leaseTtlMs / 4))) : null;
        let focusSet = false; const FOCUSING = /^(left_click|right_click|middle_click|double_click|triple_click|left_click_drag|focus_window|launch|menu|hotkey|press|fill_field|shortcut|osa|macshortcut|guest_focus)$/;
        // native core: the element the last by-ref step acted on. A following `type` with no ref is for THAT element and never for whatever is in front.
        let onElement: { verb: string; what: string; ref?: string; hit?: Found; read: number; moved?: string } | null = null;
        // native core: A SCRIPT HAS ONE TARGET. From the first line that names an application or uses a ref, that window is the script's: an element line is addressed to it, a line that goes to "whatever is in
        // front" is sent only after the window was made the front one and the core's answer says so. Only another scan, `focus` or `launch` names a new one.
        const core = gated ? backend as NativeCoreBackend : null;
        let target: ScriptWindow | null = null, before = 0, lastElement = false, elementLines = 0;
        let scanSaid = '';   // the app= of the scan line that gave the script its window
        const notes = new Map<number, string[]>();   // step number → what its result line says about the window
        const note = (n: number, t: string) => { const l = notes.get(n) ?? []; if (!l.includes(t)) notes.set(n, [...l, t]); };
        const called = (t: ScriptWindow) => `${t.app.slice(0, 40)}${t.title ? ` ${JSON.stringify(t.title.replace(/[\u0000-\u001f]+/g, ' ').slice(0, 60))}` : ''}`;
        const take = (t: ScriptWindow, n: number, read?: string) => {
          if (!target || target.id !== t.id || target.app !== t.app) note(n, `${target ? "the script's window is now" : "the script's window:"} ${called(t)}${read ? ` (read ${read})` : ''}`);
          if (target && target.id !== t.id) onElement = null;   // another window: the earlier ref is no longer what a bare `type` follows
          if (target && (target.id !== t.id || target.app !== t.app)) scanSaid = '';
          target = t;
        };
        /** the window of the last scan: its refs are refs to that window */
        const scanned = async (): Promise<ScriptWindow> => {
          const sc = ensureScan()!; const t = await core!.windowOf({ ...(sc.coreId ? { id: sc.coreId } : {}), app: sc.app, title: sc.window });
          sc.coreId = t.id!; return t;
        };
        // the script's first line that names a window is a ref the caller already holds (no scan, focus or launch before it): that window is the target from the first line on
        const firstIsRef = (steps: Step[]): boolean | null => {
          for (const st of steps) {
            if (st.kind === 'if') { const v = firstIsRef(st.then) ?? firstIsRef(st.else); if (v !== null) return v; continue; }
            if (st.kind !== 'act') continue;
            if (/^(scan|focus_window|launch)$/.test(st.action)) return false;
            if ((fromRequest(st.req) as any).ref) return true;
          }
          return null;
        };
        let fromHeld = !!core && firstIsRef(runnable.steps) === true;
        const start = async (n: number) => { if (!fromHeld) return; fromHeld = false; if (ensureScan()) take(await scanned(), n); };
        /** before anything goes to the front: the script's window is made the front one, confirmed, and said when it had to be brought */
        const toSheet: boolean[] = [];   // for the line that is running: where each of its holds found the keys would go (true = the window's own sheet)
        let noFrame = false;   // the window list did not answer a line's question about a sheet: no failure picture is asked of the core after that
        const holder = (n: number, keyLine: boolean) => {
          const keys: SheetAsk | undefined = keyLine ? {} : undefined;   // one for the whole line: the list is asked at most once
          return async (point?: Pt, partial?: boolean) => {
            const h = await core!.holdWindow(target!, { point, partial, keys }).catch(e => { if (e instanceof CoreRefusal && e.data?.unanswered) noFrame = true; throw e; });
            target = h.w; toSheet.push(!!h.sheet);
            if (h.brought) note(n, `brought ${called(h.w)} to the front first`);
            if (h.brought || h.focused) audit({ action: 'focus_window', via: 'script', ms: 0, ok: true, ...coreFields(coreClient?.current()) });
          };
        };
        const io: ProgramIO = {
          async act(step) {
            const t1 = Date.now(), action = step.action, args = fromRequest(step.req);
            try {
              await dialogGate(action);   // the dialog watchdog, the stop file, the lease and the failsafe all run INSIDE act() for every step — a script cannot skip them
              if (core) await start(step.n);
              let enter = false;   // `type enter` after a by-ref step: the text goes into the element; a Return cannot be addressed to it, so the script stops before the Return
              if (onElement && action === 'type' && !args.ref) {
                const after = `type after ${onElement.verb} ${onElement.what}`;
                if (onElement.moved) throw new Error(`${after} and ${onElement.moved}: the focus may be elsewhere; give a ref or use set_value. Nothing was typed.`);
                if (onElement.read !== reads) throw new Error(`${after}: the window was scanned again since; give a ref or use set_value. Nothing was typed.`);
                if (!takesText(handleOf(onElement.hit ?? null, onElement.ref).el)) throw new Error(`${after}: the element takes no text; give a ref or use set_value`);
                if (onElement.hit) args._hit = onElement.hit; else args.ref = onElement.ref;
                if (backend.name.startsWith('macos') && /[\r\n]$/.test(String(args.text)) && String(args.text).replace(/[\r\n]+$/, '')) { args.text = String(args.text).replace(/[\r\n]+$/, ''); enter = true; }
                if (args.press_enter === true) enter = true;
                if (enter) delete args.press_enter;
              }
              // native core: what this line is, and what that asks of the script's window
              let kind: 'read' | 'scan' | 'name' | 'element' | 'front' = 'read';
              let extra: Record<string, unknown> = {};
              if (core) {
                kind = /^(screenshot|shot|zoom|wait)$/.test(action) || (action === 'menu' && !backend.menuInvoke) || (action === 'shortcut' && !backend.shortcutSet) ? 'read'
                  : action === 'scan' ? 'scan' : action === 'focus_window' || action === 'launch' ? 'name'
                  : action === 'press' || action === 'set_value' || (action === 'left_click' && args.ref && !args.coordinate) || (action === 'type' && (args.ref || args._hit)) ? 'element' : 'front';
                if (args.ref && !target && ensureScan()) take(await scanned(), step.n);
                const t = target as ScriptWindow | null;
                // a label line's own app= / window= choose no window. Before the script has one, such a line is refused (nothing is looked up, brought forward or sent); afterwards an app= that is neither the
                // window's application name nor the app= of the script's own scan stops the line
                const named = args._named as { app?: string; window?: string } | undefined; delete args._named;
                if (!t && named && !args.ref) throw new CoreRefusal('no_target: the line names an application (or a window) and the script has no window yet: scan app=… first; nothing was sent', 'no_target');
                if (t && named?.app && !args.ref && ![t.app, scanSaid].some(n => n.toLowerCase() === named.app!.toLowerCase())) throw new CoreRefusal(`no_target: the line names the application ${JSON.stringify(named.app.slice(0, 40))} and the script's window is ${called(t)}: scan that application first (scan app=…); nothing was sent`, 'no_target');
                if (t && (kind === 'element' || kind === 'front')) {
                  if (args.ref) {
                    const sc = ensureScan();
                    if (!sc || !t.id || sc.coreId !== t.id) throw new CoreRefusal(`no_target: ${String(args.ref).slice(0, 12)} is not from a scan of the script's window (${called(t)}): scan it first; nothing was sent`, 'no_target');
                  }
                  if (kind === 'element') {
                    const w = (await core.holdWindow(t, { bring: false })).w; target = w;
                    extra = { _target: w, _element: true };
                  } else extra = { _hold: holder(step.n, action === 'key' || action === 'hotkey'), _focus_set: true };
                } else if (t && kind === 'scan' && !args.app && args.window === undefined && !(await core.frontIsOf(t))) {
                  extra = t.id ? { _window_id: t.id } : { app: t.app };   // a bare scan reads the script's window, not another application's
                }
              }
              // rc2: typing steps keep the front-window guard inside a script (expect_front is checked at every one; before the script's own first focusing step the cold / warm rule applies)
              const stepArgs = { screenshot: false, ...(fixedMode ? { settle_ms: 150 } : {}), _in_script: true, _focus_set: focusSet, ...(a.expect_front ? { expect_front: a.expect_front } : {}), ...(!fillZoom ? { _no_zoom: true } : {}) };
              toSheet.length = 0;
              const sheetNote = (sent: boolean) => { if (toSheet.includes(true)) note(step.n, `${!sent ? 'the keys of this line were for' : toSheet.every(Boolean) ? 'sent to' : 'part of this line was sent to'} the sheet of ${called(target as unknown as ScriptWindow)}`); };
              const send = () => act({ ...stepArgs, ...args, ...extra }).then(r => { sheetNote(true); return r; }, (e) => { sheetNote(false); throw e; });
              if (core && kind === 'element') elementLines++;
              const retry = !!core && kind === 'element' && elementLines === 1 && !!target;   // the script's first element line, and only it
              let r: ActResult;
              try { r = await send(); }
              catch (e) {
                // the core refused the line `covered`, so nothing of it was sent: the script's window is asked to the front once and the line is sent once more
                if (!retry || !(e instanceof CoreRefusal) || e.code !== 'covered' || unknownOutcome(e.message)) throw e;
                const t = target as ScriptWindow | null;
                audit({ action, via: 'script', ms: Date.now() - t1, ok: false, ...coreFields(coreClient?.current()), err_class: 'covered', error: auditError(e.message, e) });
                await dialogGate(action);
                if (!(await core!.bringOnce(t!))) throw new CoreRefusal(`covered: the script's window (${called(t!)}) is behind another application and could not be brought forward; nothing was sent`, 'covered');
                audit({ action: 'focus_window', via: 'script', ms: 0, ok: true, ...coreFields(coreClient?.current()) });
                note(step.n, `it was covered: ${called(t!)} was brought to the front and the line sent once more`);
                r = await send();
              }
              if (core && args.label && r.byHit) {   // which of the two a label was found in, when a sheet is open on the script's window
                if (r.byHit.read.sheetOf) note(step.n, 'found in the sheet of the window');
                else if (r.byHit.read.where?.includes('under its sheet')) note(step.n, 'found in the window under its sheet');
              }
              if (!r.elementAct && (FOCUSING.test(action) || (action === 'key' && !keyNeedsGuard(args.text)))) focusSet = true;   // an element action brings nothing to the front: it is no focusing step
              if (r.isError) throw new Error(r.content?.[0]?.text ?? 'failed');
              if (r.closed) { note(step.n, r.closed); onElement = null; }   // the script's window is gone: a later line says so
              else if (r.byRef || r.byHit) { if (action !== 'type') onElement = { verb: step.display.split(' ')[0], what: r.byRef ?? roleAndName(r.byHit!.el), ...(r.byHit ? { hit: r.byHit } : { ref: r.byRef }), read: reads }; }
              else if (/^(left_click|right_click|middle_click|double_click|triple_click|left_click_drag|focus_window|launch|fill_field)$/.test(action)) onElement = null;   // the script named another target
              else if (onElement && /^(key|hotkey|menu|shortcut|osa|macshortcut)$/.test(action)) onElement.moved = `${action === 'osa' ? 'an' : 'a'} ${action} step`;
              if (enter) {
                // the core offers no Return addressed to an element (an element action presses, sets or inserts), and a key goes to whatever holds the focus: none is sent
                const el = handleOf((args._hit as Found | undefined) ?? null, args.ref).el, unread = /read back failed|is NOT in the value/.test(String(r.content?.[0]?.text ?? ''));
                throw new CoreRefusal(`no_element_return: the Return key could not be addressed to ${el.r.replace(/^AX/, '')} ${JSON.stringify((el.t || el.d || '').slice(0, 80))}; ${unread ? 'the text was sent to the element but reading it back did not show it (scan and check)' : 'the text was entered'}, Return was not sent`, 'no_element_return');
              }
              if (core) {
                if (action === 'scan' && (target || args.app || args.window !== undefined)) { take(await scanned(), step.n, callerScan?.where); if (typeof args.app === 'string' && args.app) scanSaid = args.app; }
                else if (action === 'focus_window') { const f = core.lastFocused(); if (f) take(f, step.n); }
                else if (action === 'launch') take({ id: null, app: String(args.app), pid: null, title: '' }, step.n);
                else if (!target && (kind === 'front' || kind === 'element')) before++;
                if (kind === 'front' || kind === 'element') lastElement = kind === 'element';
              }
              const frames: Frame[] = []; let t: string | undefined;
              for (const c of r.content ?? []) { if (c.type === 'image') { const png = Buffer.from(c.data, 'base64'); frames.push({ png, ...pngWH(png) }); } else if (t === undefined && /^(scan|grab)$/.test(action)) t = c.text; }
              audit({ action, via: 'script', ms: Date.now() - t1, ok: true, ...coreFields(coreClient?.current()), chars: typeof args.text === 'string' && (action === 'type' || action === 'fill_field') ? (args.text as string).length : undefined });
              return { ...(t !== undefined ? { text: t } : {}), frames };
            } catch (e: any) {
              const m = String(e?.message ?? e); audit({ action, via: 'script', ms: Date.now() - t1, ok: false, ...coreFields(coreClient?.current()), err_class: errClass(m), error: auditError(m, e) });
              const code = gated ? unknownOutcome(m) : null; if (code && e && typeof e === 'object') e.unknownOutcome = code;
              throw e;
            }
          },
          async front() {
            try {
              if (backend.state && await policy.known([AX, autoReq(SYSTEM_EVENTS)])) { const st = await backend.state({ full: false, timeoutMs: 4000 }); return { app: st.app, window: st.window }; }
              if (backend.frontApp) return { app: await backend.frontApp(), window: '' };
            } catch { /* unknown */ }
            return { app: '', window: '' };
          },
          windows: () => backend.windows(),
          async element(c) {
            if (!backend.axScan) return null;
            if (core) await start(0);
            const t = target as ScriptWindow | null;   // a condition reads the script's window, never whatever is in front
            const hit = await findElement(c, t ? (t.id ? { id: t.id } : { app: t.app }) : {}); return { found: !!hit, enabled: !!hit?.el.e };
          },
          hash: (r) => screenHash(r),
          async observe(mode, region) {
            if (mode === 'text') { const f = await io.front(); return { text: `front: ${f.app || '-'}${f.window ? ` — ${f.window}` : ''}` }; }
            const none = () => { const n = noPictureNote().replace(/^ — /, ''); return n ? { text: n } : {}; };
            if (noPictures()) return none();
            let r: { content: any[] };
            try { r = mode === 'region' ? await act({ action: 'zoom', region, zoom_factor: 1, _in_script: true }) : await act({ action: 'screenshot', _in_script: true }); }
            catch (e) { if (!noPictures()) throw e; return none(); }
            const im = (r.content ?? []).find((c: any) => c.type === 'image'); const tx = (r.content ?? []).find((c: any) => c.type === 'text');
            if (!im) return { text: tx?.text };
            const png = Buffer.from(im.data, 'base64'); return { text: tx?.text, frame: { png, ...pngWH(png) } };
          },
          sleep, now: () => Date.now(),
        };
        const ret = prog.ret ?? (a.return ? { mode: String(a.return) as any, region: a.region !== undefined ? normRegion(a.region) ?? undefined : undefined } : a.screenshot === false ? { mode: 'none' as const } : { mode: 'full' as const });
        let rep: RunReport;
        try { rep = await runProgram({ ...runnable, ret }, io, {}); } finally { if (hb) clearInterval(hb); }
        // native core: a step whose outcome nobody knows is not a failed step. Its line starts with the reason code.
        const lines = rep.steps.filter(r => r.status !== 'skipped').map(r => r.status === 'unknown'
          ? `${String(r.note).split(':')[0]} — ${r.label} ${r.display} — ${r.ms} ms — UNKNOWN — read again before repeating; the script stopped here — ${r.note}`
          : `${r.label} ${r.display}${r.kind === 'if' || /^(wait_|scan|shot|zoom)/.test(r.kind) ? ` [${r.kind}]` : ''} — ${r.ms} ms${r.status === 'ok' ? '' : ` — ${r.status.toUpperCase()}`}${r.note && (r.kind === 'if' || r.kind.startsWith('wait_') || r.status !== 'ok') ? ` — ${r.note}` : ''}`)
          .map((line, i) => { const n = notes.get(rep.steps.filter(r => r.status !== 'skipped')[i].n); return n ? `${line} — ${n.join('; ')}` : line; });
        if (notes.has(0)) lines.unshift(notes.get(0)!.join('; '));   // the window was taken by a condition, before any step
        if (core && target && before) lines.push(`${before} input line(s) before the script's window was set went to the front window`);
        if (core) { const t = target as ScriptWindow | null; elementSeen = lastElement && t ? { app: t.app, title: t.title } : null; }
        const jsonPart = (extra: object) => text(`run-result ${JSON.stringify({ ok: rep.ok, ms: rep.ms, steps: rep.steps.map(r => ({ n: r.n, label: r.label, kind: r.kind, status: r.status, ms: r.ms })), ...extra })}`);
        const parts: any[] = [];
        const framePart = (f: Frame) => [text(f.label ?? 'frame'), img({ png: f.png, width: f.width, height: f.height })];
        if (!rep.ok) {
          const f = rep.failure!; const st = f.front ? `\nstate at that point: front "${f.front.app || '-'}${f.front.window ? ` — ${f.front.window}` : ''}"` : '';
          parts.push(text(`script STOPPED at ${humanLabel(f.step.label)} (${f.step.display}), step ${f.step.n}: ${f.message}${st}\n${lines.join('\n')}`), ...rep.frames.flatMap(framePart));
          if (!noPictures() && !noFrame) try {   // a cropped frame around the failing point (or a small whole-screen frame when the step has no point)
            const gg = geo ?? await geometry();
            const crop = f.at ? await act({ action: 'zoom', region: [Math.max(0, f.at[0] - 200), Math.max(0, f.at[1] - 130), Math.min(gg.sw, f.at[0] + 200), Math.min(gg.sh, f.at[1] + 130)], zoom_factor: 1, _in_script: true })
              : await act({ action: 'shot', scale: 0.5, _in_script: true });
            const im = (crop.content ?? []).find((c: any) => c.type === 'image'); if (im) parts.push(text(f.at ? `[failure: region around ${f.at.join(',')}]` : '[failure: whole screen at half size]'), im);
          } catch { /* no frame is better than a second error */ }
          parts.push(jsonPart({ failed: { n: f.step.n, label: f.step.label, status: f.step.status } }));
          return { content: parts, isError: true };
        }
        parts.push(text(`script ok — ${rep.steps.filter(r => r.kind !== 'if').length} steps in ${Date.now() - t0} ms\n${lines.join('\n')}${softNote}`), ...rep.frames.flatMap(framePart));
        if (rep.final?.frame) parts.push(text(`${rep.final.text ?? 'final observation'}`), img({ png: rep.final.frame.png, width: rep.final.frame.width, height: rep.final.frame.height }));
        else if (rep.final?.text) parts.push(text(rep.final.text));
        parts.push(jsonPart({ return: rep.final?.mode ?? 'none' }));
        return { content: parts };
      }
      case 'launch': { if (!a.app) throw new Error('launch needs app');
        const before = await frontNow(); await backend.launch(a.app);
        if (!backend.frontApp) return after(`launched ${a.app}`, true);   // X11: no front-app read, nothing to verify
        // 0.12.2: VERIFY — `open -a` can succeed while the app never reaches the front (hidden, behind a dialog, still starting)
        let v = await settleFront(a.app, before, 3000);
        if (!v.matched && !v.changed && backend.activateApp) { try { await backend.activateApp(a.app); } catch { /* verified below */ } v = await settleFront(a.app, before, 1500); }
        if (!v.matched && !v.changed && v.now) throw new Error(`launch: "${a.app}" was opened but did not come to the front — the front app is still "${v.now}" (it may still be starting; take a screenshot, or focus_window it)`);
        return after(`launched ${a.app}${v.now ? ` — front app now "${v.now}"${v.matched ? '' : ' (not the name you gave — check)'}` : ''}`, true); }
      case 'focus_window': {
        if (gated && typeof a.window === 'number') {   // native core: one of several windows, by its number in the list (a string stays a title, an application or a window id)
          if (a.title) throw new Error('focus_window takes window: <number> or title, not both: nothing was focused');
          return after(`focused ${await backend.focusListed!({ ...(a.app ? { app: a.app } : {}), window: a.window })}`, true);
        }
        const w = a.app ?? a.window;   // 0.2.4: `app` accepted too (field passed {app:'prl_client_app'})
        // 0.13 (#89: focus_window {app:'iTerm2', title} ignored title and raised the same window for two titles): a title (or app + window) picks the WINDOW inside the app
        const title: string | undefined = typeof a.title === 'string' && a.title ? a.title : a.app && a.window ? a.window : undefined;
        if (!w) throw new Error('focus_window needs `window` (window id, title, or app name) — `app` also accepted');
        if (!backend.frontApp) { const note = await backend.focus(w, { title }); return after(`focused ${title ?? w}${note ? ` — ${note}` : ''}`, true); }   // X11: no front-app read, nothing to verify
        // 0.12.2: VERIFY (field: System Events `frontmost` returned ok while the front app never changed). Order: backend.focus (macOS: System Events
        // frontmost of the process) → re-read the front app → if unchanged, activate BY APP NAME (a VM process name also as "Parallels Desktop") → re-read.
        const before = await frontNow(); const errs: string[] = [];
        try { await backend.focus(w, { title }); } catch (e: any) { errs.push(String(e?.message ?? e).slice(0, 160)); }
        if (title && errs.length) throw new Error(`focus_window: ${errs[0]}`);
        let v = await settleFront(w, before, 1000);
        if (!v.matched && !v.changed && backend.activateApp) {
          const names = [w, ...(/^prl_(vm|client)_app$/i.test(w) || /parallels/i.test(w) ? ['Parallels Desktop'] : [])].filter((n, i, all) => all.indexOf(n) === i);
          for (const n of names) { try { await backend.activateApp(n); } catch (e: any) { errs.push(String(e?.message ?? e).slice(0, 120)); } v = await settleFront(n, before, 1200); if (v.matched || v.changed) break; }
        }
        if (v.matched || (v.changed && v.now)) {
          // 0.13: with a title, the FRONT WINDOW must carry it — the app being in front is not enough (two iTerm2 windows are one app)
          let tnote = '';
          if (title) {
            let seen = '', ok = false; const end = Date.now() + 1500;
            if (backend.state && await policy.known([AX, autoReq(SYSTEM_EVENTS)])) {
              for (;;) { try { seen = (await backend.state({ full: false, timeoutMs: 3000 })).window; } catch { seen = ''; break; } if (seen.toLowerCase().includes(title.toLowerCase())) { ok = true; break; } if (Date.now() >= end) break; await sleep(200); }
              if (!ok && seen) throw new Error(`focus_window: "${w}" is in front but its front window is ${JSON.stringify(seen)}, not the one titled ${JSON.stringify(title)}`);
            }
            tnote = ok ? ` — front window ${JSON.stringify(seen)} matches the title` : ' — raised the window with that title (its title is not re-read: window snapshots need System Events)';
          }
          return after(`focused ${w}${title ? ` / ${JSON.stringify(title)}` : ''} — front app now "${v.now}"${v.matched ? '' : ' (not the name you gave — check)'}${tnote}`, true);
        }
        const noWin = await noWindowFor(w);
        throw new Error(`focus_window: "${w}" did not come to the front — the front app is still "${v.now || before || 'unknown'}" after System Events frontmost and activate-by-name${errs.length ? ` (${errs.join('; ')})` : ''}.${noWin ? ` "${w}" has no accessibility window.` : ''}${VM_RE.test(w) ? VM_NOTE : ''}`); }
    }
    throw new Error(`unknown action "${a.action}"`);
  }

  async function handleCall(a0: any, opts?: { strictRead?: boolean; verb?: string }, cap?: CaptureCall): Promise<{ content: any[]; isError?: boolean }> {
    const t0 = Date.now();
    // 0.13: unknown arguments are aliased or REPORTED (the schema used to strip them: field #89 `title`, #90 `pressEnter` — the action ran without them and said nothing)
    const argNotes: string[] = []; const a = normalizeArgs(a0, argNotes, { internal: !!opts?.verb });   // `_` arguments are the verbs surface's, never a caller's
    // a NUMBER for `window` names one of several matching windows (native core: a scan, a focus_window, a press / set_value named by label); everywhere else it is the string it would have been
    const numbered = gated && (/^(scan|verb_scan)$/.test(a?.action) || (a?.action === 'focus_window' && !!backend.focusListed) || (/^(press|set_value)$/.test(a?.action) && !!a.label && !a.ref));
    if (typeof a?.window === 'number' && !numbered) a.window = String(a.window);
    if (gated && a?.action === 'verb_scan' && opts?.verb) a._how = opts.verb;   // the list of several windows names the argument of the surface that asked
    // every action is audited uniformly (0.2.6): ms + ok + err_class feed the `stats` action; typed text by LENGTH only
    if (a._bind) a._pre = {};   // 0.15: filled by preflightGate (the audit row and the result read it)
    const bound = () => (a._bind ? { state_id: a._bind.state_id, ...(a._bind.state_id_given ? { state_id_given: a._bind.state_id_given } : {}), ref: a._bind.ref, ...(typeof a._bind.acts === 'number' ? { acts: a._bind.acts } : {}), preflight: summarizePreflight(a._pre), ...(a._pre?.out ? { preflight_checks: a._pre.out } : {}) } : {});
    const base = () => ({ action: a.action, ms: Date.now() - t0, coordinate: a.coordinate, key: a.action === 'key' ? loggedKey(a.text) : undefined, ...coreFields(cap), ...bound(),
      chars: (a.action === 'type' || a.action === 'fill_field' || a.action === 'set_value' || a.action === 'guest_set_value') && typeof a.text === 'string' ? a.text.length : a.action === 'verb_refuse' && Number.isFinite(a.chars) ? a.chars : undefined, via: byElement(a) && a.action === 'type' ? 'element' : (a.action === 'type' || a.action === 'fill_field') ? (a.type_via ?? (a.char_delay_ms ? `keys+${a.char_delay_ms}ms` : 'keys')) : undefined, app: a.app, window: a.window, shot: a.screenshot ?? undefined, ...(opts?.verb ? { verb: opts.verb } : {}) });
    // 0.6: stale-ref check BEFORE the action; after it, one fresh poll (when watching) so the action's own effects are reported, then the
    // trailer with every event the agent has not seen (during this action / since its last call)
    // attribution: a poll right BEFORE a mutating action files earlier changes under "since your last call", not under this action
    // (skipped when one finished < 300 ms ago; NEXUS_BROWSER_DESKTOP_WATCH_PREPOLL=0 turns it off to save one state read per action)
    if (W.on && !READ_ONLY_ACTIONS.test(a.action) && !a.list && Date.now() - W.lastPollAt > 300 && process.env.NEXUS_BROWSER_DESKTOP_WATCH_PREPOLL !== '0')
      await pollSerial().catch(() => { /* reported in watch status */ });
    const seqAtStart = evSeq;
    const stale = /^(grab|press|set_value)$/.test(a.action) && a.ref ? staleNote('ax') : /^guest_(grab|press|set_value)$/.test(a.action) ? staleNote('guest') : null;
    const decorate = async (r: { content: any[]; isError?: boolean }) => {
      if (W.on && !READ_ONLY_ACTIONS.test(a.action) && !a.list) await pollSerial().catch(() => { /* reported in watch status */ });
      const extra = [stale, a.action === 'context' || a.action === 'watch' ? null : eventTrailer(seqAtStart)].filter(Boolean);
      if (extra.length) r.content = [...r.content, { type: 'text', text: extra.join('\n') }];
      return r;
    };
    const noteArgs = <T extends { content: any[] }>(r: T): T => { if (argNotes.length) r.content = [...r.content, { type: 'text', text: `arguments: ${argNotes.join('; ')}` }]; return r; };
    let dlg: SysDialog[] = [];
    try {
      // 0.13 watchdog: look BEFORE acting (display-free actions skip it)
      if (!/^(stats|lease|macro|bus|info|verb_gate|verb_refuse|guest_.*)$/.test(a.action) && !(a.action === 'app' && a.op !== 'run') && !a.list) dlg = await openDialogs();   // `app run` presses keys / runs a macro: not exempt
      if (dlg.length && !READ_ONLY_ACTIONS.test(a.action)) {
        const m = `${a.action} not performed: ${dialogMessage(dlg, true)}`;
        audit({ ...base(), ok: false, err_class: 'dialog_open', error: m.slice(0, 300), dialog: dlg.map(d => d.proc) });
        return noteArgs(await decorate({ content: [{ type: 'text', text: `desktop ${a.action} failed: ${m}` }], isError: true }));
      }
      if (opts?.strictRead && READ_ONLY_ACTIONS.test(a.action)) await guard(true);
      // native core: a pick that names no application means "the list just made": any other call in between ends that
      if (gated && !/^(scan|verb_scan|focus_window|press|set_value|verb_gate|verb_refuse)$/.test(a.action)) (backend as NativeCoreBackend).forgetList();
      const r = await act(a);
      if (gated && !r.isError) {
        const on = r.on ?? callerScan;
        if (a.action === 'press' || a.action === 'set_value' || (a.action === 'type' && byElement(a))) elementSeen = on ? { app: on.app, title: on.window } : null;
        else if (a.action !== 'run' && (!READ_ONLY_ACTIONS.test(a.action) || a.action === 'screenshot')) elementSeen = null;
      }
      if (a._pre?.out && !r.isError) r.content = [...r.content, { type: 'text', text: `preflight: ${JSON.stringify(a._pre.out)}` }];
      if (!r.isError) { const trip = await runawayAfter(a).catch(() => null); if (trip) r.content = [...r.content, { type: 'text', text: trip }]; }
      if (a.action !== 'stats' && !(a.action === 'verb_gate' && !r.isError)) audit({ ...base(), ok: !r.isError });   // a passed gate is not an action: only a refusal is recorded
      if (dlg.length) r.content = [...r.content, { type: 'text', text: `NOTE: ${dialogMessage(dlg, false)}` }];
      return noteArgs(await decorate(r));
    } catch (e: any) {
      let m = String(e?.message ?? e);
      // 0.14.0: a refused window listing (policy, or the backend's own gate) answers with WINDOWS_NOT_PERMITTED as the FIRST words of the result (isError too): "cannot list" is never mistaken for "no windows"
      const windowsRefused = a.action === 'windows' && (e?.code === 'PERMISSION_REFUSED' || m.startsWith(WINDOWS_NOT_PERMITTED));
      if (windowsRefused && !m.startsWith(WINDOWS_NOT_PERMITTED)) m = windowsRefusalText(Array.isArray(e?.missing) ? e.missing : [], policy.host);
      // an osascript call that fails while a permission dialog is up reads "exit 1" / "timed out": say what is on screen instead
      else if (!dlg.length && /osascript|execution error|timed out|\(-\d+\)/i.test(m)) { const rows = await openDialogs(true); if (rows.length) { dlg = rows; m = `${dialogMessage(rows, false)} (the call failed: ${m.slice(0, 140)})`; } }
      const code = gated && e instanceof CoreRefusal ? e.code : undefined;
      audit({ ...base(), ok: false, err_class: errClass(m), error: auditError(m, e), ...(code ? { code } : {}), ...(e?.needs ? { needs: e.needs } : {}) });
      // native core: the reason code is the FIRST thing in the result (and "the core said ok and gave no result" is not called a failure)
      const bare = windowsRefused || (gated && (code && m.startsWith(`${code}: `) || m.startsWith('uncertain: ')));
      return noteArgs(await decorate({ content: [{ type: 'text', text: bare ? m : `desktop ${a.action} failed: ${m}` }], isError: true }));
    }
  }

  if (/^(1|true|on)$/i.test(process.env.NEXUS_BROWSER_DESKTOP_WATCH ?? '')) void startWatch({}).catch(() => { /* reported by watch status */ });
  return {
    backend, stopFile, sharedStopFile: sharedStop, runaway, logFile, act, stopWatch,
    async close() { stopWatch(); try { await backend.close?.(); } catch { /* best effort */ } },
    /** opts.strictRead (0.15, the NexusSense verbs): a READ-ONLY action is refused while the agent is stopped, exactly like a mutating one; opts.verb is recorded in the audit row. Default: unchanged. */
    async handle(a0: any, opts?: { strictRead?: boolean; verb?: string }): Promise<{ content: any[]; isError?: boolean }> {
      if (!coreClient) return handleCall(a0, opts);
      // native core: one tool call = one set of capture ids and one step, on every request it makes
      return coreClient.withCapture({ run: a0?.run, task_id: a0?.task_id, step: a0?.step }, async (call) => {
        const r = await handleCall(a0, opts, call);
        if (call.bad.length) r.content = [...r.content, { type: 'text', text: `capture id not sent (not in the core's format): ${call.bad.join(', ')}` }];
        return r;
      });
    },
  };
}

const DESCRIPTION = `KEYBOARD FIRST (standing rule): on any program you have not driven before, FIRST build its keyboard/shortcut schema — menu {list:true} (every menu item with its shortcut, macOS), hotkey {list:true}, on Windows the Alt-letter menus and underlined accelerators (Alt, then the letters; F10; Shift+F10 context menu), and the app's own shortcut list (Help / Keyboard Shortcuts / its docs) — then drive it by keys, run scripts and macros. Mouse clicks are the LAST resort (no key path exists) or for gates that need human-like movement.
NATIVE AUTOMATION FIRST on macOS (0.11): before driving the UI, check whether a script reaches it — osa {source, lang?:"applescript"|"jxa", validate?:true} compiles (validate) or runs an AppleScript/JXA (errors come back with line or character position, error number and a permission hint), and macshortcut {op:"list"} / {op:"run", name, input?, output_type?} runs the user's EXISTING Shortcuts (System Settings toggles and Maps/Freeform/Screenshot are reachable only through Shortcuts/App Intents). Validate a script before running it.
RUN IS THE NORMAL WAY TO ACT (0.14): any sequence you can foresee goes into ONE run call — a script of one command per line — not one call per step: it costs one model round trip instead of one per step (measured on 0.13.0: five default calls 4.7 s, the same five steps as one run 0.3-0.6 s), and the result is ONE observation of your choosing instead of a screenshot per step. Besides the step lines listed under FASTEST PATH (4): wait 250ms (a bare number is seconds) · wait_change [region=X1,Y1,X2,Y2] [timeout=MS] (the screen, or a region, differs from before the last acting step; cheap hash, no screenshots) · wait_until COND [timeout=MS] · if COND / else / end (ONE level, no loops) · scan / press ROLE "LABEL" / set_value ROLE "LABEL" -- TEXT (accessibility elements, macOS and Windows) · shot [region=X1,Y1,X2,Y2] [scale=0.5] · return none | full | text | region X1,Y1,X2,Y2 (the final observation; default full screenshot, none = nothing, text = the front window only). COND is front REGEX | title REGEX | window REGEX (matched against each row and each column of the window list, so ^Save As$ works) | no_window REGEX | element ROLE "LABEL" | enabled ROLE "LABEL" | changed [region=…]. The whole script is checked BEFORE the first step; a failing step stops the run and reports which step, the front window at that point, per-step timings and a crop of the screen around the failure. Prefer keys to clicks inside a script (Tab between fields, Return to confirm, hotkey go_to_folder in a file dialog). Example, export through a file dialog (one call):
hotkey save_as
wait_until window Save|Export timeout=4000
type -- report.csv
key Return
wait_until no_window Save|Export timeout=5000
return text
Example, fill a 4-field dialog (one call; click the first field, Tab between the rest):
click 320,140
type -- Ada
key Tab
type -- Lovelace
key Tab
type -- ada@example.org
key Tab
type -- 12 Main St
key Return
wait_until no_window New contact timeout=3000
return region 200,100,700,500
Single-action calls still work unchanged; use them to look (screenshot, context) or when the next step depends on what you see.
See and drive the WHOLE screen with mouse and keyboard (not just a browser page). Use when a task needs other apps (Disk Utility, Terminal, Finder, installers, system dialogs). Take a screenshot first; coordinates are pixels IN THAT SCREENSHOT at the size "info" reports (info.screenshot) — if your viewer shows the image downscaled, scale your coordinates back up first (0.2.3 field trap: a 640-wide render of a 1280-wide shot put a click in the wrong menu).
FASTEST PATH (keyboard first) — always try in this order, clicks LAST: (1) a native shortcut: hotkey {name} (hotkey {list:true} = the catalog: spotlight, go_to_folder (works in every Open/Save dialog: type a path + Return — the whole file-picker flow: cmd+shift+g, type the folder path, Return, then the panel's Open/Upload button and a browser confirm sheet ("Upload N files to this site?") may each need ONE click, Return did not confirm them; WARNING: a native open panel shows the LAST-USED folder's file names in the screenshot, which can be personal files), help_search (runs ANY menu item by typing its name + Return), save_as, app_switcher, menu_bar …; platform:"win" for a Windows VM) or key {text}; (2) a menu item BY NAME: menu {path:"File > Export > History", app?} (menu {list:true, top?} shows every item WITH its existing shortcut — macOS); (3) for a menu item you will use repeatedly that has no shortcut: shortcut {op:"set", app, menu_item, keys:"cmd+opt+e"} creates a real macOS App Shortcut (the app must be quit + reopened; op:"remove" undoes it); (4) a whole multi-step task in ONE call (this is the normal way to act, see RUN IS THE NORMAL WAY): run {script} — one command per line: hotkey NAME · key COMBO… · type [enter] TEXT · paste TEXT · fill X,Y [commit=tab|enter|none] [delay=MS] [escape] [paste] -- TEXT · click|dclick|tclick|rclick X,Y · move X,Y · drag X1,Y1 X2,Y2 · scroll X,Y DIR [N] · menu A > B [@App] · shortcut App | Item | keys · launch APP · focus WINDOW (or focus APP | TITLE) · wait SECONDS (1–2) or wait 250ms · wait_window REGEX [S] · zoom X1,Y1,X2,Y2 · screenshot · set NAME VALUE · macro NAME [k=v…] · # comment; \${name} = a variable; stops at the first failing line and says which; save a working sequence with macro {op:"save", name, script, description} and replay it with run {macro, vars} — macros are your own created shortcuts (macro {op:"list"}) — CHECK a new or long script FIRST with run {script, validate:true} (or macro {op:"validate", name}): nothing runs, every line is checked (vars, hotkey names, key combos, live menu paths, nested macros, allow-list, coordinates) and errors come back with line numbers + suggestions; (5) only then single clicks.
CONTEXT + EVENTS (0.6): context = one compact header (front app + window + focused element, every window, the Windows guest's front window and focus when its helper runs, scan freshness, watch state, recent events, safety) — call it FIRST and whenever you are unsure what is on screen; it is far cheaper than a screenshot. watch {op:"start", paths?, interval_ms?, guest?} then streams events (app_activated, window_opened [dialog], window_closed, window_focused, window_retitled, focus_changed, value_changed as a character COUNT only, app_launched/quit, file_created/changed/removed in watched folders, guest:… for the VM) and EVERY later desktop result ends with the events you have not seen, split into "during this action" (its effects: the dialog that opened, the window that closed) and "since your last call" (things that happened on their own: a download landing, an alert). React to events instead of re-screenshotting; watch {op:"events"} lists them, watch {op:"status"} shows poll cost. Acting on a ref whose window has since closed or been retitled returns a WARNING — rescan. Events are also appended to desktop-events.jsonl in the home folder.
BUS (0.8): bus {op:"start", key_file, host?, titles?} forwards watch events + the front-window snapshot to the user's own Nexus Terminal (CORTEX sees them as DESKTOP:<host> events and a "Remote desktops" line) through the inbound relay with the user's nrl_ key — one-way, nothing drives this machine back. bus {op:"status"} shows whether the SPA claimed the first batch. Needs the SPA open and signed in.
APP PROFILES (0.7): an app profile is the operating manual + keyboard schema for ONE application (contexts, shortcuts with verified flags, named macros). When the app in front has a profile, context says so and lists the keys valid in the current context. app {op:"list"} · app {op:"show", name} (read it BEFORE driving the app) · app {op:"run", name, id, vars?} runs a shortcut or macro by id · after an UNVERIFIED one works, app {op:"verify", name, id}; when something differs, app {op:"note", name, text} — the profile is how the next agent drives the app faster. Profiles are JSON files in the apps folder of the home (app {op:"save", profile_json} writes one).
PERCEPTION (macOS apps — nexus-sense scan/grab parity): scan {app?, window?, filter?: {role?, hasText?, interactive?}, depth?, max?} (cost grows with the element count — on macOS 11 about 0.15–0.25 s per element; big windows: pass window + depth 3–5 + a filter up front) lists the window's accessibility elements as refs e1…eN with role, title, value and screenshot-px center — read text and find controls WITHOUT screenshots; grab {ref | coordinate} returns one element's full details (complete value text, enabled, children); press {ref} activates it via AXPress (works even when covered; falls back to a center click); set_value {ref, text} writes a text field directly and verifies by reading it back (no typing, no dropped keys); clicks also take ref. Prefer scan → press/set_value over screenshot → coordinates. INSIDE A WINDOWS VM (macOS accessibility cannot see guest controls): guest_scan {window?, filter?} / guest_grab {ref} / guest_press {ref} / guest_set_value {ref, text} / guest_windows / guest_focus {window} / guest_ping talk to the in-guest helper (guest/nexus-guest-uia.ps1, Windows UI Automation, started once inside the VM; refs g1…gN; positions are GUEST pixels — on a Retina host they can be 2× the host screenshot pixels, so prefer guest_press/guest_set_value, which need no coordinates). Some apps draw custom widgets with no UI Automation controls (FXCM Trading Station: guest_scan shows only anonymous panes) — drive those by screenshot + keyboard/macros; the helper shines on native dialogs (Run, Save As, Explorer). On Windows 7 guests many controls are MSAA-bridged: role shows as Pane (the row then shows the class, e.g. Pane[Edit]; filter {interactive:true} matches by class too) and they expose NO UI Automation patterns — so guest PERCEPTION = names / classes / automation ids, guest ACTION = keyboard (focus the window, Tab / Alt+letter / accelerators, type) rather than guest_press/guest_set_value. Refs (e… and g…) survive a restart: the last scan of each kind is kept in the session home. Without the helper there: screenshot/zoom + keyboard/macros.
Actions (Anthropic computer-use names): screenshot · info · left_click/right_click/middle_click/double_click/triple_click {coordinate} · mouse_move {coordinate} · left_click_drag {start_coordinate, coordinate} · scroll {coordinate?, scroll_direction, scroll_amount} (with a coordinate it scrolls the PANE UNDER THAT POINT — grids, lists, side panels) · fill_field {coordinate, text, select?, escape_first?, commit_key?, type_via?, char_delay_ms?} — PREFERRED for any input box, ONE call: click + select + type + commit, returns a zoom of the field. DATE/TIME FIELDS: never page through a calendar — fill_field on the field's text with the date in the format the field displays (escape_first:true if a calendar pops up, char_delay_ms 40–60, commit_key "Tab"; segmented pickers advance on '/' or Right) · type {text, type_via?: "paste", char_delay_ms?} (if characters drop or garble — VMs, remote desktops, legacy apps — use type_via:"paste", or char_delay_ms 40–80) · key {text: "Return" | "cmd+space" | "ctrl+shift+t", space-separated for a sequence} · cursor_position · wait {duration s} · zoom {region [x1,y1,x2,y2]} (read small text) · launch {app} (allow-listed) · windows (list) · focus_window {window} · stats {since_min?} (per-action counts, errors, p50/p95 ms from the audit log — attach to feedback).
PERMISSIONS (0.13, macOS): macOS asks the app that hosts you (iTerm2, Terminal ...) for Accessibility, Screen Recording and, per target app, Automation. When nobody is at the keyboard (NEXUS_DESKTOP_UNATTENDED=1, or no terminal) an operation whose permission is not known-granted is REFUSED before it can raise a dialog, with the exact fix (the person runs setup-permissions once); the refusal is audited. The window list (windows) is read through the Accessibility API and needs Accessibility only (no Automation). A refused list is an error whose text starts with "windows: not permitted —"; a list that could not be read (Accessibility refused every app, or the listing failed) is an error too, and an app that did not answer is named in a "WINDOW LIST INCOMPLETE: app ..." line after the windows. None of these is "no windows": "(no windows — ...)" is printed only when Accessibility answered for every app, and cleanup refuses to claim nothing is left when the list is unreadable. A macOS permission dialog already on screen is reported ("a macOS permission dialog is open: …") and mutating actions wait — you never click Allow. info shows unattended + host_app. focus_window {app, title} raises the window whose title contains title (iTerm2 / Terminal windows share one process). type {text, press_enter:true} sends Return as its own key event and says so. screenshot / zoom {save:true | path:"name.png"} writes the PNG under the home screenshots folder (or NEXUS_DESKTOP_SAVE_DIRS) and returns the file name (return_image:false = name only). An unknown argument is reported in the result, never silently dropped.
Mutating actions return a fresh screenshot (screenshot:false to skip), taken after an ADAPTIVE settle (0.14): the tool polls a cheap screen hash and returns as soon as the screen has changed and held still (or did not change within ~300 ms), at most 600 ms — settle_ms:N still means wait exactly N ms; NEXUS_DESKTOP_SETTLE=fixed restores the old fixed 600 ms. If that screenshot can show the PREVIOUS state (a click that opens a sheet, a page load), pass settle_until_change:true (settle_ms = max wait, default 1500): it polls the front window + a screenshot hash until the screen differs and reports "settled: changed" or "settled: timeout". focus_window and launch VERIFY the front app (macOS): if it did not come to the front they return an error with the reason; a full-screen or Coherence VM window has no accessibility window and cannot be focused by keys. FRONT-WINDOW GUARD (rc2): every screenshot reports the front window ("front: …"). type, unmodified keys (letters, Return, Tab, BackSpace, arrows), fill and set_value REFUSE, and name the front window, when it is not the one you last looked at (a screenshot, focus_window or launch records it; a brand-new process has recorded nothing, so the first call needs a screenshot, expect_front:"regex", app / window (+ focus_first:true) or allow_front_change:true). The same guard runs for those steps inside run; pass expect_front to run to check every typing step against a regex. cmd / ctrl / alt / win key combos are exempt (they reach apps and switchers on purpose). Use expect_front when typing into the Windows guest, where a click can raise another guest window.
RUNAWAY GUARD (rc2, always on): more than 5 new windows in 60 s (12 per session), the SAME window-creating input (cmd+n, cmd+t, ctrl+n, launch, File > New) more than 3 times in 60 s, or the SAME action more than 15 times in 60 s (60 for single characters and arrow keys) is REFUSED, nothing sent, and after a window-budget trip every action is refused until {action:"ack_runaway", reason:"why it is safe to continue"} (once per 5 minutes). Never loop in repeated calls: put a loop in ONE run script (a script that would create more than 3 windows is rejected before it runs). {action:"cleanup", op:"list"|"close"} lists / closes exactly the windows this server opened, without saving. A per-user stop file (~/.nexus-cortex/DESKTOP_STOP) stops every desktop server of the user, including one started later; the refusal text names the lever that raises each limit. Known limits: in Parallels Coherence the guest's windows are not listed by "windows" — drive them by screenshot; a click can surface a background window (pass report_front:true to see which app is in front). Use ONE persistent home for a whole session — the failsafe stop file and the audit log (stats) live there. The operator can stop you at any time (failsafe spot — see info); if an action says STOPPED or FAILSAFE, stop and report.
NATIVE CORE BACKEND ONLY (NEXUS_DESKTOP_CORE=1): in a run script click e1 / left_click e1 is the element's own action (no coordinates); a following type with no ref goes into THAT element when it takes text, else the script stops; A RUN SCRIPT HAS ONE TARGET WINDOW: from the first line that names an application or uses a ref (scan app=…, a by-ref step) that window is the script's; element lines go to it, and before key / hotkey / a bare type / a point click it is brought to the front and confirmed, else the script stops with nothing sent; only another scan, focus or launch names a new one. A label-addressed press / set_value with app is looked up in that application's window only, and the result names the window; a scan by app reads the main one of several windows when the core names exactly one (the app named exactly), else it lists them (window: <number>, also for focus_window).`;

const coord = z.array(z.number()).describe('[x, y] in screenshot pixels');
const SHAPE = {
    action: z.enum(['screenshot', 'info', 'left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'mouse_move', 'left_click_drag',
      'scroll', 'type', 'key', 'cursor_position', 'wait', 'zoom', 'launch', 'windows', 'focus_window', 'stats', 'fill_field',
      'hotkey', 'menu', 'shortcut', 'run', 'macro', 'scan', 'grab', 'press', 'set_value', 'shot',
      'guest_ping', 'guest_windows', 'guest_scan', 'guest_grab', 'guest_press', 'guest_set_value', 'guest_focus', 'context', 'watch', 'app', 'bus', 'osa', 'macshortcut', 'lease', 'ack_runaway', 'cleanup']),
    reason: z.string().optional().describe('ack_runaway: why continuing is safe (required, at least 8 characters; usable once per 5 minutes)'),
    return: z.enum(['none', 'full', 'text', 'region']).optional().describe('run: the ONE final observation (default full = a screenshot; none = nothing; text = the front window; region = a crop, give region). A return line inside the script wins'),
    scale: z.number().min(0.1).max(2).optional().describe('shot: image scale (0.5 = half size, a quarter of the tokens)'),
    label: z.string().optional().describe('press / set_value: the element NAMED instead of a ref (with role, e.g. Button) — scans the front window first'),
    role: z.string().optional().describe('press / set_value with label: the element role, e.g. Button, Edit, TextField'),
    source: z.string().optional().describe('osa: the AppleScript (default) or JXA source'),
    lang: z.enum(['applescript', 'jxa']).optional().describe('osa: script language (default applescript)'),
    input: z.string().optional().describe('macshortcut run: text passed to the shortcut as its input'),
    output_type: z.string().optional().describe('macshortcut run: output UTI, e.g. public.plain-text'),
    ref: z.string().optional().describe('scan ref like "e12" — for grab / press / set_value / clicks'),
    insert: z.boolean().optional().describe('set_value (native core backend only): true = put the text in at the caret and clear nothing (default: the value is replaced)'),
    run: z.string().optional().describe('native core backend only: capture run id (letters, digits, . _ -; at most 40; no leading dot)'),
    task_id: z.string().optional().describe('native core backend only: capture task id (letters, digits, . _ : -; at most 64). An id, never a description of the task'),
    step: z.union([z.number(), z.string()]).optional().describe('native core backend only: capture step number (0 to 1000000); omitted = counts up for each call of a run'),
    filter: z.object({ role: z.string().optional(), hasText: z.string().optional(), interactive: z.boolean().optional() }).optional().describe('scan: role (e.g. "Button", "TextField"), hasText (title/description/value contains), interactive'),
    max: z.number().int().min(10).max(2000).optional().describe('scan: max elements walked (default 250)'),
    depth: z.number().int().min(1).max(40).optional().describe('scan: max tree depth (default 12)'),
    limit: z.number().int().min(1).max(1000).optional().describe('scan: max matches printed (default 120)'),
    include_hidden: z.boolean().optional().describe('scan: also list zero-size elements'),
    budget_ms: z.number().int().min(5000).max(110000).optional().describe('scan (macOS): stop walking after this long and return what was found, marked PARTIAL (default 90000)'),
    name: z.string().optional().describe('hotkey: the shortcut intent (hotkey list:true shows them); macro: the macro name; app: the profile id'),
    list: z.boolean().optional().describe('hotkey / menu: list instead of run (menu list = the app\'s menus WITH their existing shortcuts)'),
    platform: z.enum(['mac', 'win']).optional().describe('hotkey: which binding set (default: the host; use "win" inside a Windows VM)'),
    top: z.string().optional().describe('menu list: only this top-level menu (faster), e.g. "File"'),
    include_recent: z.boolean().optional().describe('menu list: also list Open Recent / Recent Items (personal file names; slow) — default hidden'),
    path: z.union([z.array(z.string()), z.string()]).optional().describe('menu: ["File","Export","History"] or "File > Export > History"; screenshot / zoom: the file to save to (same rules as save)'),
    op: z.enum(['set', 'list', 'remove', 'save', 'show', 'delete', 'validate', 'start', 'stop', 'status', 'events', 'run', 'verify', 'note', 'flush', 'acquire', 'release', 'close', 'register']).optional().describe('cleanup: list|close|register; shortcut: set|list|remove; macro: save|list|show|delete|validate; watch: start|stop|status|events; app: list|show|run|verify|note|save; bus: start|stop|status|flush'),
    key_file: z.string().optional().describe('bus start: path to a 0600 file holding the user\'s nrl_ relay key (allowed_tools must include desktop_events)'),
    url: z.string().optional().describe('bus start: relay base URL (default https://relay.spitfire-products.com)'),
    host: z.string().optional().describe('bus start: this machine\'s name in the SPA (default: hostname)'),
    titles: z.boolean().optional().describe('bus start: false = send window titles/paths as hidden (privacy); default true'),
    detach: z.boolean().optional().describe('bus start: default true = run as a detached daemon that outlives this process; false = inside this process'),
    id: z.string().optional().describe('app run/verify: the shortcut or macro id from app show'),
    context: z.string().optional().describe('app show: only this context\'s shortcuts'),
    profile_json: z.string().optional().describe('app save: the whole profile as a JSON string {id, name, match, contexts?, manual?, shortcuts?, macros?}'),
    interval_ms: z.number().int().min(500).max(60000).optional().describe('watch start: poll interval (default 1500 macOS, 1000 X11)'),
    paths: z.array(z.string()).optional().describe('watch start: folders (or files) to watch for created/changed/removed files, e.g. an exports folder'),
    guest: z.boolean().optional().describe('watch start: also poll the Windows guest helper (default: whenever its heartbeat is live)'),
    since_seq: z.number().int().min(0).optional().describe('watch events: list events after this sequence number (default: the ones not yet shown)'),
    types: z.array(z.string()).optional().describe('watch events: only these types (app_activated, window_opened, window_closed, window_focused, window_retitled, focus_changed, value_changed, app_launched, app_quit, file_created, file_changed, file_removed, guest_helper_up/down)'),
    recent: z.number().int().min(0).max(50).optional().describe('context: how many recent events to include (default 6)'),
    menu_item: z.union([z.string(), z.array(z.string())]).optional().describe('shortcut: the menu item title, or a path array to pin a submenu item'),
    keys: z.string().optional().describe('shortcut set: the combo to assign, e.g. "cmd+opt+e" (needs cmd or ctrl)'),
    script: z.string().optional().describe('run / macro save: desktop script, one command per line (see the tool description)'),
    macro: z.string().optional().describe('run: name of a saved macro to run'),
    validate: z.boolean().optional().describe('run: true = CHECK the script/macro (syntax, vars, hotkey names, key combos, live menu paths, nested macros, allow-list, coordinates) and run NOTHING; returns line-numbered errors + suggestions'),
    live_menus: z.boolean().optional().describe('run validate / macro validate: false = skip reading the app\'s live menu tree (macOS)'),
    vars: z.record(z.string(), z.string()).optional().describe('run: variables for ${name} in the script/macro'),
    description: z.string().optional().describe('macro save: what it does (shown by macro list)'),
    as: z.string().optional().describe('0.12.0 lease: YOUR agent name (letters, digits, . _ -). Naming yourself on any acting call takes/renews a short lease on the screen; another named agent is refused while it lives. Omit to behave as before.'),
    ttl_s: z.number().optional().describe('lease acquire: lease length in seconds (15-900, default 120; every acting call renews it)'),
    select: z.enum(['triple_click', 'double_click', 'select_all', 'none']).optional().describe('fill_field: how to select the existing value (default triple_click; select_all = click + select-all key)'),
    select_all_key: z.string().optional().describe('fill_field: select-all combo (default cmd+a on macOS, ctrl+a elsewhere)'),
    escape_first: z.boolean().optional().describe('fill_field: press Escape after clicking (closes a calendar/dropdown popup), then select-all'),
    commit_key: z.string().optional().describe('fill_field: key to commit after typing, e.g. "Tab" or "Return"; omit or "none" = leave the value uncommitted'),
    focus_first: z.boolean().optional().describe('type / key / fill_field with app or window: focus that app / window first when it is not already in front (rc2 front-window guard)'),
    expect_front: z.string().optional().describe('type / key / fill_field / set_value / run: refuse unless the current front window (host app — title, and "guest: proc — title" for the Windows guest) matches this case-insensitive regex, e.g. "cmd.exe|Command Prompt"'),
    allow_front_change: z.boolean().optional().describe('type: type even though the front window changed since the last screenshot (the guard refuses by default)'),
    type_via: z.enum(['keys', 'paste']).optional().describe('type: "paste" = clipboard + paste key (most reliable into VMs / remote desktops / legacy apps; clipboard restored); default keys'),
    char_delay_ms: z.number().int().min(0).max(500).optional().describe('type via keys: pause between characters (try 40–80 when characters drop)'),
    paste_key: z.string().optional().describe('type via paste: the paste combo (default cmd+v; a Windows VM in Coherence usually maps cmd+v → ctrl+v)'),
    log_path: z.string().optional().describe('stats: read this audit log instead of this home\'s (aggregate a session that used another home)'),
    guest_keys: z.enum(['auto', 'host']).optional().describe('key / fill_field (macOS): auto (default) sends ctrl in place of cmd when the front app is a VM (Parallels) — Windows guests read cmd as the Win key; host = always send cmd'),
    report_front: z.boolean().optional().describe('clicks (macOS): also report the frontmost app afterwards — detects focus theft by a background window'),
    since_min: z.number().min(1).optional().describe('stats: only the last N minutes of the audit log (default: all)'),
    coordinate: coord.optional(),
    start_coordinate: coord.optional(),
    text: z.string().optional().describe('type: the text; key: the key or combo'),
    scroll_direction: z.enum(['up', 'down', 'left', 'right']).optional(),
    scroll_amount: z.number().int().min(1).max(30).optional(),
    duration: z.number().min(0).max(30).optional(),
    region: z.union([z.array(z.number()), z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }), z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() })]).optional().describe('zoom / shot / run return region: [x1, y1, x2, y2] or {x, y, width, height} in screenshot pixels'),
    zoom_factor: z.number().min(1).max(4).optional(),
    app: z.string().optional().describe('launch: app to open (allow-listed); focus_window: the app (with title: the app whose window you want)'),
    window: z.union([z.string(), z.number().int().min(1)]).optional().describe('focus_window: app name, window id or title (with app: the window title); scan: a window title, or (native core backend) the number of one of several matching windows, as the scan listed them. Native core backend on macOS: focus_window and press / set_value with label take that number too. A NUMBER is a list number; a string is a title (in a scan a string of digits is also read as the number when the list has it or no title holds it)'),
    title: z.string().optional().describe('focus_window: a substring of the WINDOW title to raise, inside the app named by app (iTerm2 / Terminal keep every window in one process; the title picks the one)'),
    press_enter: z.boolean().optional().describe('type: press Return as its OWN key event after the text (a short pause between), and say so in the result. A trailing newline in text does the same on macOS'),
    save: z.union([z.boolean(), z.string()]).optional().describe('screenshot / zoom: write the PNG to disk and return its file name. true = <home>/screenshots/desktop-<time>.png; a string = a .png name under <home>/screenshots (or a folder in NEXUS_DESKTOP_SAVE_DIRS)'),
    overwrite: z.boolean().optional().describe('screenshot / zoom with save: replace an existing file (default: refuse)'),
    return_image: z.boolean().optional().describe('screenshot / zoom with save: false = return only the file name, not the image (default true)'),
    screenshot: z.boolean().optional().describe('return a screenshot after a mutating action (default true)'),
    settle_ms: z.number().int().min(0).max(5000).optional().describe('wait EXACTLY this many ms before the screenshot after an action (omit for the adaptive settle, at most 600 ms); with settle_until_change: the MAX wait (default 1500)'),
    settle_until_change: z.boolean().optional().describe('after a mutating action, poll the front window + a cheap screenshot hash until it differs from before the action (or settle_ms runs out), then screenshot; the result says "settled: changed" or "settled: timeout". Use when the first screenshot after a click shows the previous state. Default off.'),
};
/** Every parameter name the tool takes (0.13: an argument outside this set is reported, not silently dropped — field #89 `title`, #90 `pressEnter`). */
export const DESKTOP_PARAMS: readonly string[] = Object.keys(SHAPE);
/** Arguments of the internal verb_* read actions (0.15): accepted by handle(), not part of the MCP schema of the `desktop` tool. */
const INTERNAL_PARAMS: readonly string[] = ['windows_too', 'win_id', '_bind', '_private', '_held', 'chars'];

/** Argument names models use that are not ours → ours (field #89 `title`, #90 `pressEnter`). */
const ARG_ALIASES: Record<string, string> = { pressEnter: 'press_enter', pressReturn: 'press_enter', press_return: 'press_enter', submit: 'press_enter', windowTitle: 'title', window_title: 'title',
  savePath: 'path', save_path: 'path', saveTo: 'save', save_to: 'save', filename: 'path', returnImage: 'return_image', settleMs: 'settle_ms', typeVia: 'type_via', charDelayMs: 'char_delay_ms' };
/** Alias what has an alias, report the rest (never silently drop). Pure; exported for tests. At most MAX_NAMED unknown names are written out, each cut at MAX_NAME characters.
 *  A name that starts with `_` is for the tool's own surfaces (`internal`): from a caller it is an unknown argument like any other and is not passed on. */
export function normalizeArgs(a: any, notes: string[], o: { internal?: boolean } = {}): any {
  if (!a || typeof a !== 'object') return a;
  const known = new Set([...DESKTOP_PARAMS, ...INTERNAL_PARAMS]); const out: any = {};
  const unknown: string[] = []; let count = 0;
  for (const [k, v] of Object.entries(a)) {
    if (known.has(k) && (o.internal || !k.startsWith('_'))) { out[k] = v; continue; }
    const al = own(ARG_ALIASES, k);
    if (al && !Object.hasOwn(a, al)) { out[al] = v; notes.push(`"${k}" accepted as "${al}"`); continue; }
    if (++count <= MAX_NAMED) unknown.push(k);
  }
  for (const k of unknown) {
    const short = k.length <= MAX_NAME;
    const hint = short && !k.startsWith('_') ? closest(k, [...known].filter(n => !n.startsWith('_'))) : [];   // no spelling help for a name that long (and no seconds spent on it)
    notes.push(`unknown argument "${short ? k : `${k.slice(0, MAX_NAME)}...`}" was IGNORED${hint.length ? ` (did you mean ${hint.map(h => `"${h}"`).join(' / ')}?)` : ''}`);
  }
  if (count > MAX_NAMED) notes.push(`and ${count - MAX_NAMED} more`);
  return out;
}
const MAX_NAMED = 5, MAX_NAME = 40;

/** Register `desktop` on the local MCP server when NEXUS_BROWSER_DESKTOP is virtual|real. Returns the controller or null. */
export function registerDesktopTool(server: any, home: string, opts: { preflight?: boolean } = {}) {
  const mode = desktopMode(); if (!mode) return null;
  const d = createDesktop({ mode, home, ...(typeof opts.preflight === 'boolean' ? { preflight: opts.preflight } : {}) });
  registerServer(d.sharedStopFile, { version: VERSION, home, script: String(process.argv[1] ?? '') });   // rc2: lets `nexus-desktop panic` find this server by exact identity
  const reg = server.tool('desktop', DESCRIPTION, SHAPE, async (args: any) => d.handle(args));
  // 0.13: keep unknown arguments (the default schema STRIPS them, so `pressEnter` / `title` vanished without a trace); handle() aliases or reports them
  // the schema is built here: with zod 4 the SDK's own object has no passthrough(), and unknown arguments were stripped without a word
  try { if (reg?.inputSchema) reg.inputSchema = z.object(SHAPE).passthrough(); } catch { /* the SDK keeps the strict schema: unknown arguments are dropped */ }
  process.stderr.write(`[nexus-browser] desktop tool ON (${mode}, ${d.backend.name}); stop file ${d.stopFile}; mode comes from NEXUS_DESKTOP (cortex desktop enable --real | --virtual)\n`);
  return d;
}

// windows-protocol.ts — the PURE parts of the Windows backend (0.14): the JSON line protocol spoken with the long-lived PowerShell helper, the key-name ->
// virtual-key table, the coordinate / DPI maths, the UI Automation role mapping, the error mapping and the shell-selection helpers.
// No process spawning here: everything is unit-tested on Linux (test/windows.mjs). The helper itself is guest/nexus-desktop-win.ps1.
//
// COORDINATES (read this before touching any number). The tool reports and accepts SCREENSHOT pixels. The helper sets per-monitor-v2 DPI awareness
// BEFORE it reads any metric, so every number below is a PHYSICAL pixel:
//   screen units (what `size()` / `capture(region)` / `click(p)` / `cursor()` use) = physical pixels, origin = the top-left of the captured area.
//   Default captured area = the PRIMARY monitor, whose top-left is (0,0) in Windows' virtual-screen space (so screen units == virtual-screen coordinates).
//   NEXUS_DESKTOP_WIN_SCREEN=virtual captures every monitor: origin = the virtual screen's top-left (may be NEGATIVE in Windows coordinates); the helper adds / subtracts
//   that origin, the tool never sees it. The tool then scales screen units to the screenshot width (NEXUS_BROWSER_DESKTOP_MAX_WIDTH, default 1280): screenshot px = screen units / f.
//   Mouse SendInput uses ABSOLUTE coordinates normalised to 0..65535 over the primary monitor, or over the virtual desktop with MOUSEEVENTF_VIRTUALDESK; toAbsolute() is that map.
// If the helper cannot get per-monitor-v2 (a process that already fixed its awareness, Windows older than 10 1703) doctor says so and the numbers are logical, not physical.

import { own } from '../own.js';

export const WIN_PROTOCOL_VERSION = 1;

// ── line protocol ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export type WinOp = 'ping' | 'init' | 'size' | 'capture' | 'hash' | 'cursor' | 'move' | 'click' | 'drag' | 'scroll' | 'type' | 'key' | 'paste' | 'windows' | 'state' | 'front' | 'focus' | 'launch' | 'close' | 'blocked' | 'doctor' | 'inspect'
  | 'ui_scan' | 'ui_act' | 'ui_at' | 'exit';
export const WIN_OPS: readonly WinOp[] = ['ping', 'init', 'size', 'capture', 'hash', 'cursor', 'move', 'click', 'drag', 'scroll', 'type', 'key', 'paste', 'windows', 'state', 'front', 'focus', 'launch', 'close', 'blocked', 'doctor', 'inspect', 'ui_scan', 'ui_act', 'ui_at', 'exit'];
export type WinRequest = { id: number; op: WinOp } & Record<string, unknown>;
export type WinOk = { id: number; ok: true } & Record<string, unknown>;
export type WinErr = { id: number; ok: false; error: string; code?: string };
export type WinResponse = WinOk | WinErr;

/** One request as ONE line of pure-ASCII JSON (non-ASCII characters become \uXXXX: the helper's console code page can never mangle them). */
export function encodeRequest(req: WinRequest): string {
  return JSON.stringify(req).replace(/[\u007f-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n';
}
/** One response line -> object, or null for anything that is not a response (startup noise, a stray warning). */
export function decodeResponse(line: string): WinResponse | { ready: true; [k: string]: unknown } | null {
  const t = line.trim(); if (!t.startsWith('{')) return null;
  let o: any; try { o = JSON.parse(t); } catch { return null; }
  if (o && o.ready === true) return o;
  if (o && typeof o.id === 'number' && typeof o.ok === 'boolean') return o;
  return null;
}
/** Split a stream chunk into complete lines; the remainder is returned for the next chunk. */
export function splitLines(buf: string): { lines: string[]; rest: string } {
  const parts = buf.split('\n'); const rest = parts.pop() ?? ''; return { lines: parts.map(l => l.replace(/\r$/, '')), rest };
}

// ── error mapping: the helper sends "code|message" (or a bare .NET message); the backend says what to DO ──────────────────────────────
export function mapHelperError(code: string | undefined, message: string): string {
  const m = message.replace(/^[a-z_]+\|/, '');
  switch (code) {
    case 'uipi': return `${m} (UIPI: Windows drops input sent from a normal process to an elevated one. Run the agent elevated, or operate that window yourself.)`;
    case 'secure_desktop': return `${m} (the secure desktop is up - UAC prompt or lock screen - input and capture are impossible until a person dismisses it; the tool never tries to get past it)`;
    case 'locked_session': return `${m} (the Windows session is locked or disconnected: input and capture fail until someone unlocks / reconnects it)`;
    case 'foreground_refused': return `${m} (Windows refused to change the foreground window: another program holds foreground rights, or the target is elevated)`;
    case 'uia_unavailable': return `${m} (UI Automation could not be loaded in this PowerShell; run "nexus-desktop doctor")`;
    default: return m;
  }
}
export function parseHelperError(raw: string): { code: string; message: string } {
  const m = /^([a-z_]+)\|([\s\S]*)$/.exec(raw); return m ? { code: m[1], message: m[2] } : { code: 'exception', message: raw };
}

// ── choosing and starting the shell ──────────────────────────────────────────────────────────────────────────────────────────
/** Windows PowerShell 5.1 first: it ships with Windows 10/11 and carries the .NET Framework UI Automation assemblies the helper needs; pwsh 7 is the fallback (doctor reports UIA there). */
export const SHELL_CANDIDATES = ['powershell.exe', 'pwsh.exe', 'pwsh'] as const;
export function chooseShell(env: Record<string, string | undefined>, exists: (cmd: string) => boolean): { cmd: string; kind: 'windows-powershell' | 'pwsh' | 'custom' } | null {
  const forced = (env.NEXUS_DESKTOP_WIN_POWERSHELL ?? '').trim(); if (forced) return { cmd: forced, kind: 'custom' };
  for (const c of SHELL_CANDIDATES) if (exists(c)) return { cmd: c, kind: /^pwsh/.test(c) ? 'pwsh' : 'windows-powershell' };
  return null;
}
/** -STA: the clipboard (System.Windows.Forms.Clipboard) needs a single-threaded apartment. -NoProfile / -NonInteractive: no user profile code, never a prompt. */
export function shellArgs(script: string): string[] { return ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', script]; }

// ── mouse: SendInput absolute coordinates ───────────────────────────────────────────────────────────────────────────────────────
export type Screen = { w: number; h: number; ox: number; oy: number; virtual: boolean };
/** Tool screen units -> normalised 0..65535 (what MOUSEEVENTF_ABSOLUTE wants). Primary: over the primary monitor; virtual: over the virtual desktop (MOUSEEVENTF_VIRTUALDESK). */
export function toAbsolute(p: { x: number; y: number }, s: Screen): { x: number; y: number } {
  const nx = Math.round((Math.max(0, Math.min(s.w - 1, p.x)) * 65535) / Math.max(1, s.w - 1));
  const ny = Math.round((Math.max(0, Math.min(s.h - 1, p.y)) * 65535) / Math.max(1, s.h - 1));
  return { x: nx, y: ny };
}
export function fromAbsolute(n: { x: number; y: number }, s: Screen): { x: number; y: number } {
  return { x: Math.round((n.x * Math.max(1, s.w - 1)) / 65535), y: Math.round((n.y * Math.max(1, s.h - 1)) / 65535) };
}
/** Tool screen units -> Windows virtual-screen coordinates (adds the origin; identity for the primary monitor). */
export const toVirtual = (p: { x: number; y: number }, s: Screen) => ({ x: p.x + s.ox, y: p.y + s.oy });
export const fromVirtual = (p: { x: number; y: number }, s: Screen) => ({ x: p.x - s.ox, y: p.y - s.oy });
/** Wheel clicks: one tool "amount" = one notch = 120 units (WHEEL_DELTA). Down / right are negative / positive per the Win32 convention (down = -120, right = +120). */
export function wheelDelta(dir: 'up' | 'down' | 'left' | 'right', amount: number): { vertical: number; horizontal: number } {
  const n = Math.max(1, Math.round(amount)) * 120;
  return { vertical: dir === 'up' ? n : dir === 'down' ? -n : 0, horizontal: dir === 'right' ? n : dir === 'left' ? -n : 0 };
}

// ── keys: names -> virtual-key codes ───────────────────────────────────────────────────────────────────────────────────────────────
export type VkEntry = { vk: number; ext?: boolean };
const T: Record<string, VkEntry> = {};
const add = (names: string[], vk: number, ext = false) => { for (const n of names) T[n] = { vk, ...(ext ? { ext: true } : {}) }; };
for (let i = 0; i < 26; i++) add([String.fromCharCode(97 + i)], 0x41 + i);                 // a-z (layout-independent VK codes; the CHARACTER a key makes is layout-dependent)
for (let i = 0; i < 10; i++) add([String(i)], 0x30 + i);                                   // 0-9 (top row)
for (let i = 1; i <= 24; i++) add([`f${i}`], 0x70 + i - 1);                               // F1-F24
for (let i = 0; i < 10; i++) add([`kp_${i}`, `numpad${i}`, `kp${i}`], 0x60 + i);          // numpad digits (NumLock on)
add(['kp_multiply', 'multiply', 'numpad_multiply'], 0x6A); add(['kp_add', 'add', 'numpad_add'], 0x6B); add(['kp_separator', 'separator'], 0x6C);
add(['kp_subtract', 'subtract', 'numpad_subtract'], 0x6D); add(['kp_decimal', 'decimal', 'numpad_decimal'], 0x6E); add(['kp_divide', 'divide', 'numpad_divide'], 0x6F, true);
add(['kp_enter', 'numpad_enter'], 0x0D, true);
add(['return', 'enter'], 0x0D); add(['tab'], 0x09); add(['escape', 'esc'], 0x1B); add(['space', 'spacebar'], 0x20); add(['backspace', 'bksp'], 0x08);
add(['delete', 'del'], 0x2E, true); add(['insert', 'ins'], 0x2D, true);
add(['home'], 0x24, true); add(['end'], 0x23, true); add(['page_up', 'pageup', 'prior', 'pgup'], 0x21, true); add(['page_down', 'pagedown', 'next', 'pgdn'], 0x22, true);
add(['left'], 0x25, true); add(['up'], 0x26, true); add(['right'], 0x27, true); add(['down'], 0x28, true);
add(['capslock', 'caps_lock', 'caps'], 0x14); add(['numlock', 'num_lock'], 0x90, true); add(['scrolllock', 'scroll_lock'], 0x91); add(['pause', 'break'], 0x13);
add(['printscreen', 'print_screen', 'print', 'prtsc', 'snapshot'], 0x2C, true); add(['menu', 'apps', 'context_menu'], 0x5D, true);
add(['volume_mute', 'mute'], 0xAD); add(['volume_down'], 0xAE); add(['volume_up'], 0xAF); add(['media_next', 'next_track'], 0xB0); add(['media_prev', 'prev_track'], 0xB1); add(['media_stop'], 0xB2); add(['media_play', 'play_pause'], 0xB3);
add(['browser_back'], 0xA6); add(['browser_forward'], 0xA7); add(['browser_refresh'], 0xA8); add(['browser_home'], 0xAC);
// OEM keys, US QWERTY. LAYOUT-DEPENDENT: on another layout the same VK makes a different character. The helper first tries VkKeyScan(char) for the active layout and uses this table only as the fallback.
add([';', 'semicolon'], 0xBA); add(['=', 'equal', 'equals'], 0xBB); add([',', 'comma'], 0xBC); add(['-', 'minus', 'dash'], 0xBD); add(['.', 'period', 'dot'], 0xBE);
add(['/', 'slash'], 0xBF); add(['`', 'grave', 'backtick'], 0xC0); add(['[', 'bracketleft'], 0xDB); add(['\\', 'backslash'], 0xDC); add([']', 'bracketright'], 0xDD); add(["'", 'quote', 'apostrophe'], 0xDE);
export const VK_TABLE: Readonly<Record<string, VkEntry>> = T;

export type ModName = 'ctrl' | 'shift' | 'alt' | 'win';
export const MOD_VK: Record<ModName, VkEntry> = { ctrl: { vk: 0x11 }, shift: { vk: 0x10 }, alt: { vk: 0x12 }, win: { vk: 0x5B, ext: true } };
/** Modifier words. `cmd` / `command` mean CTRL here (agents write the macOS spelling: cmd+c = copy); NEXUS_DESKTOP_WIN_CMD=win makes them the Windows key. `win` / `super` / `meta` are the Windows key. */
export function modFor(word: string, env: Record<string, string | undefined> = {}): ModName | null {
  switch (word.toLowerCase()) {
    case 'ctrl': case 'control': return 'ctrl';
    case 'shift': return 'shift';
    case 'alt': case 'option': case 'opt': return 'alt';
    case 'win': case 'windows': case 'super': case 'meta': return 'win';
    case 'cmd': case 'command': return (env.NEXUS_DESKTOP_WIN_CMD ?? '').toLowerCase() === 'win' ? 'win' : 'ctrl';
  }
  return null;
}
export type KeyPlan = { mods: Array<{ name: ModName; vk: number; ext: boolean }>; key: { vk: number; ext: boolean; ch?: string }; display: string };
/** "ctrl+shift+Tab" -> the modifiers to hold + the key to tap. Throws a plain Error naming the bad word. A single printable character that is not in the table (e.g. "e-acute") is sent as `ch`:
 *  the helper resolves it with VkKeyScan for the ACTIVE layout, or types it as a Unicode character when no key makes it. */
export function parseWinCombo(combo: string, env: Record<string, string | undefined> = {}): KeyPlan {
  const parts = combo.trim().split('+').map(s => s.trim()); if (parts.length > 1 && parts[parts.length - 1] === '' && parts[parts.length - 2] === '') { parts.pop(); parts[parts.length - 1] = '+'; }
  const raw = parts.pop() ?? ''; if (!raw) throw new Error(`empty key in "${combo}"`);
  const mods: KeyPlan['mods'] = [];
  for (const w of parts.filter(Boolean)) { const m = modFor(w, env); if (!m) throw new Error(`"${w}" in "${combo}" is not a modifier (ctrl, shift, alt, win; cmd = ctrl)`); if (!mods.some(x => x.name === m)) mods.push({ name: m, ...MOD_VK[m] } as any); }
  const lower = raw.toLowerCase();
  const alone = own(MOD_ALONE, lower);
  if (alone) { const m = alone; return { mods, key: { vk: MOD_VK[m].vk, ext: !!MOD_VK[m].ext }, display: combo }; }   // "win", "alt" alone: tap the modifier
  const hit = own(T, lower) ?? (raw === '+' ? { vk: 0xBB } : undefined);
  if (hit) return { mods, key: { vk: hit.vk, ext: !!hit.ext }, display: combo };
  if ([...raw].length === 1) return { mods, key: { vk: 0, ext: false, ch: raw }, display: combo };
  throw new Error(`unknown key "${raw}" in "${combo}" (a single character, or Return, Tab, Escape, Up, F5, Page_Down, kp_0 ...)`);
}
const MOD_ALONE: Record<string, ModName> = { ctrl: 'ctrl', control: 'ctrl', shift: 'shift', alt: 'alt', win: 'win', super: 'win', windows: 'win', meta: 'win' };
/** The wire form of a plan (what the helper's "key" op takes). */
export const planToArgs = (p: KeyPlan) => ({ mods: p.mods.map(m => m.vk), modsExt: p.mods.map(m => !!m.ext), vk: p.key.vk, ext: p.key.ext, ...(p.key.ch !== undefined ? { ch: p.key.ch } : {}) });
/** Text that must be sent as keys rather than Unicode packets: newline = Return, tab = Tab. Returns the pieces in order. */
export function splitTypeText(text: string): Array<{ kind: 'text'; text: string } | { kind: 'key'; name: 'Return' | 'Tab' }> {
  const out: Array<{ kind: 'text'; text: string } | { kind: 'key'; name: 'Return' | 'Tab' }> = []; let cur = '';
  const flush = () => { if (cur) { out.push({ kind: 'text', text: cur }); cur = ''; } };
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (c === '\r') { if (text[i + 1] === '\n') i++; flush(); out.push({ kind: 'key', name: 'Return' }); }
    else if (c === '\n') { flush(); out.push({ kind: 'key', name: 'Return' }); }
    else if (c === '\t') { flush(); out.push({ kind: 'key', name: 'Tab' }); }
    else cur += c; }
  flush(); return out;
}

// ── UI Automation control types -> the AX role names the tool's scan filters use (AX_INTERACTIVE) ───────────────────────────────────────
const UIA_TO_AX: Record<string, string> = { Button: 'AXButton', Edit: 'AXTextField', CheckBox: 'AXCheckBox', ComboBox: 'AXComboBox', RadioButton: 'AXRadioButton', MenuItem: 'AXMenuItem', Menu: 'AXMenuButton', MenuBar: 'AXMenuBar',
  Hyperlink: 'AXLink', Tab: 'AXTabGroup', TabItem: 'AXTab', Slider: 'AXSlider', Spinner: 'AXIncrementor', ListItem: 'AXRow', DataItem: 'AXRow', List: 'AXList', Tree: 'AXOutline', TreeItem: 'AXRow', Table: 'AXTable', DataGrid: 'AXTable',
  Text: 'AXStaticText', Image: 'AXImage', Window: 'AXWindow', Pane: 'AXGroup', Group: 'AXGroup', Document: 'AXTextArea', ToolBar: 'AXToolbar', ScrollBar: 'AXScrollBar', SplitButton: 'AXPopUpButton', StatusBar: 'AXGroup', TitleBar: 'AXGroup', Header: 'AXGroup', HeaderItem: 'AXCell', ProgressBar: 'AXProgressIndicator', ToolTip: 'AXHelpTag', Thumb: 'AXHandle', Calendar: 'AXDateField', Custom: 'AXUnknown', Separator: 'AXSplitter', AppBar: 'AXToolbar', SemanticZoom: 'AXGroup' };
export function uiaRoleToAx(controlType: string): string { return own(UIA_TO_AX, controlType.replace(/^ControlType\./, '')) ?? `AX${controlType.replace(/^ControlType\./, '') || 'Unknown'}`; }
/** The helper's element rows (UIA control type names, physical px, automation id in `aid`) -> the tool's AxEl rows. */
export function toAxEl(row: any): { p: number[]; r: string; sr: string; t: string; d: string; v: string; x: number; y: number; w: number; h: number; e: boolean; f: boolean; n?: number } {
  return { p: row.p ?? [], r: uiaRoleToAx(String(row.r ?? '')), sr: `${row.r ?? ''}${row.cls ? `/${row.cls}` : ''}`, t: String(row.t ?? ''), d: String(row.aid ?? ''), v: String(row.v ?? ''),
    x: Number(row.x) || 0, y: Number(row.y) || 0, w: Number(row.w) || 0, h: Number(row.h) || 0, e: row.e !== false, f: row.f === true, ...(row.n !== undefined ? { n: Number(row.n) } : {}) };
}

// ── doctor ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface WinDoctor { shell: string; powershell: string; clr: string; uia: boolean; dpi: string; screen: string; elevated_self: boolean; elevated_foreground: boolean | null; session: string; blocked: string | null; monitors: number; notes: string[] }
/** Turn the helper's doctor op into rows a person can read, with what to do about each problem. Pure. */
export function formatDoctor(d: WinDoctor): string[] {
  const row = (ok: boolean, name: string, v: string, fix?: string) => `${ok ? 'ok     ' : 'PROBLEM'} ${name.padEnd(22)} ${v}${!ok && fix ? `  -> ${fix}` : ''}`;
  return [
    row(true, 'shell', `${d.shell} (PowerShell ${d.powershell}, CLR ${d.clr})`),
    row(d.uia, 'UI Automation', d.uia ? 'loaded' : 'NOT loaded', 'scan / press / set_value / element conditions are unavailable; use Windows PowerShell 5.1 (powershell.exe) instead of pwsh'),
    row(d.dpi === 'per-monitor-v2', 'DPI awareness', d.dpi, 'coordinates may be scaled on a high-DPI display; Windows 10 1703+ is needed for per-monitor-v2'),
    row(true, 'screen', `${d.screen}; ${d.monitors} monitor(s)`),
    row(true, 'elevated (this agent)', String(d.elevated_self)),
    row(d.elevated_foreground !== true || d.elevated_self, 'foreground elevated', d.elevated_foreground === null ? 'unknown' : String(d.elevated_foreground), 'the front window is an administrator program and this agent is not: Windows drops its input (UIPI) - run the agent elevated'),
    row(d.blocked === null && /^(console|rdp:active)/.test(d.session), 'session', `${d.session}${d.blocked ? `; BLOCKED: ${d.blocked}` : ''}`, 'input and capture fail on a locked, disconnected or secure-desktop session'),
    ...d.notes.map(n => `note    ${n}`),
  ];
}

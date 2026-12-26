// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
// verbs.ts (0.15) — the NexusSense VERB LAYER: a second tool surface on the desktop server whose tool NAMES and ARGUMENT SHAPES are the ones an agent already
// uses to drive a web workspace (workspace, scan, grab, click, type, paste, keypress, scroll, hover, screenshot, wait_for, windowAction, execute, ...), each
// translated to the EXISTING desktop actions. Nothing here touches the operating system: every call goes through `host.handle(...)`, the same safety wrapper
// the `desktop` tool uses (stop file, latch, fail-safe, launch allow-list, lease, runaway guard, front-window guard, dialog watchdog, audit). The read verbs
// call it with `strictRead`, so a stopped agent is refused on EVERY verb, reads included.
//
// THE ADDRESS. A web verb takes a CSS selector (or a snapshot ref). A desktop has no CSS. The ONE address form here is the ref `scan` returns: `e<N>`, row N of
// the most recent scan (the same form the web snapshot refs have). It is accepted as `ref` or as `selector`, wherever a web verb takes either. On macOS and
// Windows a row is an accessibility element (role + name); on Linux X11, where no element tree exists yet, a row is a native window. An address is valid
// until the next scan; it is kept on disk, so it survives a new server process. A CSS selector is refused with a one-line reason, never guessed.
//
// STATE-BOUND ACTIONS (0.15). Every remembered scan has a `state_id` (s<counter>-<8 hex>) and each row remembers the window that owns it (identity and frame, as far as the platform says). An
// addressed verb may pass `state_id`: if it is not the memo's, the call is refused before anything is sent. An addressed pointer action also carries the owner window to the controller,
// which re-reads the window stack right before the native call and refuses (`stale: ...` / `covered: ...`) when the window is gone, moved, or no longer on top at the point (src/preflight.ts).
//
// KEYS AND TEXT (0.15). `type`, `paste`, `keypress`, `run_shortcut` (and `scroll` with no address) never send into "whatever has the focus". With an address the element is clicked first and, before any key
// goes out, the front window is read again: it must be the window that owns the address (`not_front: ...` otherwise). With no address the front window must be the window of the most recent `scan`, or the
// call must name the application it expects in front (`app`); otherwise `no_target: ...`. A front window that cannot be read refuses. Neither rule is switched off by NEXUS_DESKTOP_PREFLIGHT.
//
// RESULTS are text sized for a model; only `screenshot` returns an image. Coordinates (x, y, regions) are SCREENSHOT pixels, as everywhere else in this package.
import { own } from './own.js';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { HOTKEYS, type HotkeyPlatform } from './desktop-script.js';
import { CAPABILITY_TABLE } from './backend.js';
import { appMatches, idKindOf, sameAppName, sameWindow, type Bind, type Ident, type OwnerWin, type PreflightOut } from './preflight.js';

export type ArgClass = 'used' | 'differs' | 'ignored' | 'refused';
type ArgType = 'string' | 'number' | 'boolean' | 'object' | 'array' | 'any';
export interface ArgSpec { t: ArgType; cls: ArgClass; note?: string; enum?: string[]; required?: boolean }
/** semantics: same = the verb does what the web verb does; differs = it does the nearest desktop thing (see `difference`); unsupported = it answers with `reason` */
export interface VerbSpec { name: string; summary: string; semantics: 'same' | 'differs' | 'unsupported'; difference?: string; reason?: string; args: Record<string, ArgSpec> }
export type VerbStatus = 'supported' | 'supported with difference' | 'not supported';
type Part = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type VerbResult = { content: Part[]; isError?: boolean };
/** What verbs.ts needs from the desktop controller (createDesktop's return value): the guarded entry point and the backend's name. */
export interface VerbHost { handle(a: any, o?: { strictRead?: boolean; verb?: string }): Promise<{ content: any[]; isError?: boolean }>; backend: { name: string }; }
export interface VerbsOptions { /** where the last scan is kept (default: none, in memory only) */ home?: string }

const ADDR = /^e\d+$/;
const ADDR_NOTE = 'an address: the ref scan returns (e12). A CSS selector has no meaning on a desktop';
const sel = (extra = ''): ArgSpec => ({ t: 'string', cls: 'differs', note: `${ADDR_NOTE}${extra}` });
const ref: ArgSpec = { t: 'string', cls: 'used', note: 'the ref scan returns (e12), same as a web snapshot ref' };
const px = (what: string): ArgSpec => ({ t: 'number', cls: 'used', note: `${what} in SCREENSHOT pixels of the whole screen (not a page)` });
const waitFor: ArgSpec = { t: 'object', cls: 'differs', note: 'only { textAppear, timeout } is available; selectorAppear / selectorDisappear are CSS and are refused (use wait_for)' };
const targetArg: ArgSpec = { t: 'string', cls: 'ignored', enum: ['auto', 'internal', 'external'], note: 'there is one target, this desktop' };
const flag = (note: string): ArgSpec => ({ t: 'boolean', cls: 'ignored', note });

export const VERBS: VerbSpec[] = [
  { name: 'execute', semantics: 'differs', summary: 'Open or focus an application by name (the web verb opens a command window).',
    difference: 'command is an application name, not a Nexus command. Several names can be chained with | (at most 5, stops at the first failure). An application not in the launch allow-list is refused.',
    args: { command: { t: 'string', cls: 'differs', required: true, note: 'application name (chain with |); focuses a window of it when one is open, else launches it (allow-list applies)' } } },
  { name: 'workspace', semantics: 'differs', summary: 'The screen and the native windows: application, title, position, size, focused, minimised where the OS says.',
    difference: 'the windows are the OS windows of every application, not canvas windows; there are no pages',
    args: { pageId: { t: 'number', cls: 'ignored', note: 'a desktop has one page' }, _forceRefresh: flag('the windows are always read fresh') } },
  { name: 'windowAction', semantics: 'differs', summary: 'Window manipulation. Today: focus. Everything else answers "not available on <os> yet".',
    difference: 'only focus exists; move, resize, minimize, maximize, restore, close, closeAll, tile are not available yet; page and canvas actions do not apply',
    args: { action: { t: 'string', cls: 'used', required: true, enum: ['tile', 'fitAll', 'resetView', 'close', 'closeAll', 'move', 'resize', 'focus', 'minimize', 'maximize', 'restore', 'createPage', 'switchPage', 'deletePage', 'renamePage'], note: 'focus works; the rest answer with the reason' },
      windowId: { t: 'string', cls: 'differs', note: 'the id workspace shows (a number on Linux and Windows, App::Title on macOS), or an application name' },
      x: { t: 'number', cls: 'used', note: 'for move (not available yet)' }, y: { t: 'number', cls: 'used', note: 'for move (not available yet)' }, width: { t: 'number', cls: 'used', note: 'for resize (not available yet)' }, height: { t: 'number', cls: 'used', note: 'for resize (not available yet)' },
      pageId: { t: 'number', cls: 'ignored', note: 'no pages' }, pageName: { t: 'string', cls: 'ignored', note: 'no pages' } } },
  { name: 'scan', semantics: 'differs', summary: 'List the elements of the front window (or a named one) with an address each; on Linux X11, where no element tree exists yet, the native windows.',
    difference: 'rows are accessibility elements (macOS, Windows) or native windows (Linux X11); filter.tagName is the role (Button, TextField ...); the web-only attribute filters are refused; container names a window, not a CSS selector',
    args: { region: { t: 'object', cls: 'used', note: '{ x, y, width, height } in screenshot pixels: only elements whose centre is inside' },
      container: { t: 'string', cls: 'differs', note: 'a window: "App" or "App/window title" (default: the front window), not a CSS selector' },
      includeOffscreen: { t: 'boolean', cls: 'differs', note: 'also list zero-size elements' },
      filter: { t: 'object', cls: 'differs', note: '{ hasText, tagName (= role), isInteractive }; the other web filters (componentName, id, className, placeholder, name, hasAttribute) are refused' },
      limit: { t: 'number', cls: 'used', note: 'rows shown (default 20); "N more" says how many were left out' },
      detail: { t: 'string', cls: 'used', enum: ['quick', 'standard', 'full'], note: 'quick = address + role + name; standard adds position and value; full adds the state' },
      snapshot: { t: 'object', cls: 'differs', note: '{ countOnly: true } returns counts; accessibility, errors, forms are ignored' }, _trackContent: flag('no cache to track: every scan reads fresh') } },
  { name: 'snapshot', semantics: 'differs', summary: 'The same rows as scan in the shortest form (address, role, name), up to maxNodes.',
    difference: 'an alias of scan with detail quick; root names a window (not a CSS selector)',
    args: { root: { t: 'string', cls: 'differs', note: 'a window: "App" or "App/window title" (default: the front window)' }, maxNodes: { t: 'number', cls: 'used', note: 'row cap (default 400)' }, includeText: flag('rows already carry their names'), target: targetArg } },
  { name: 'get_content', semantics: 'differs', summary: 'The text of the front window (names and values of its elements), or of one element by address.',
    difference: 'plain text only (no markdown structure, no html); needs the element tree, so on Linux X11 it answers "not available yet"',
    args: { format: { t: 'string', cls: 'differs', enum: ['markdown', 'html'], note: 'markdown = plain text lines; html is refused' }, selector: sel(' (the text of that element)'), maxLength: { t: 'number', cls: 'used', note: 'cap in characters (default 50000)' }, target: targetArg } },
  { name: 'wait_for', semantics: 'differs', summary: 'Wait until a text appears in the front window or in a window title (polls), or a plain delay.',
    difference: 'a selector (CSS) cannot be waited for and is refused; text is looked for in element names and values and in window titles',
    args: { selector: { t: 'string', cls: 'refused', note: 'wait_for selector is CSS: wait for a text instead' }, text: { t: 'string', cls: 'used', note: 'text to wait for (case-insensitive)' }, timeout: { t: 'number', cls: 'used', note: 'ms, default 10000, max 60000' }, target: targetArg } },
  { name: 'grab', semantics: 'differs', summary: 'One element: role, name, value, state, position, size (about 40 tokens). By address or by point.',
    difference: 'the element comes from the last scan; a point picks the smallest scanned element that contains it. On Linux X11 the element is a window (its current title)',
    args: { x: px('x'), y: px('y'), selector: sel(), detail: { t: 'string', cls: 'used', enum: ['quick', 'standard', 'full'], note: 'quick = name and value only' } } },
  { name: 'click', semantics: 'differs', summary: 'Click an element by address, by its text, or at a point. Never takes a CSS selector.',
    difference: 'the address is the ref from scan; text is looked up in a fresh scan of the front window (exact name first, then the shortest containing one)',
    args: { selector: sel(), ref, text: { t: 'string', cls: 'used', note: 'the element name (exact first, then shortest containing; interactive ones preferred)' }, x: px('x'), y: px('y'),
      button: { t: 'string', cls: 'used', enum: ['left', 'right', 'middle'] }, clickCount: { t: 'number', cls: 'used', note: '1 to 3 (left button only for 2 and 3)' }, waitFor } },
  { name: 'type', semantics: 'differs', summary: 'Type text into an element (clicked first) or into the window you scanned.',
    difference: 'typing never goes into whatever has the focus: pass an address (it clicks the element first and the front window must then be that element\'s window), or have the window of your last scan in front, or pass app (the application you expect in front); otherwise it is refused',
    args: { selector: sel(), ref, x: px('x'), y: px('y'), text: { t: 'string', cls: 'used', required: true }, clear: { t: 'boolean', cls: 'used', note: 'select all, then type over it' }, pressEnter: { t: 'boolean', cls: 'used' }, waitFor } },
  { name: 'paste', semantics: 'differs', summary: 'Put text in through the clipboard (one shot; restores the clipboard).',
    difference: 'macOS and Windows only; Linux X11 has no clipboard path yet and answers with the reason (use type)',
    args: { selector: sel(), x: px('x'), y: px('y'), text: { t: 'string', cls: 'used', required: true }, pressEnter: { t: 'boolean', cls: 'used' } } },
  { name: 'scroll', semantics: 'differs', summary: 'Scroll the front window (or the element at an address) with the mouse wheel.',
    difference: 'amount is pixels, turned into wheel notches at 100 pixels each (1 to 30); with no target the wheel turns at the centre of the front window',
    args: { selector: sel(), ref, direction: { t: 'string', cls: 'used', required: true, enum: ['up', 'down', 'left', 'right'] }, amount: { t: 'number', cls: 'differs', note: 'pixels (default 300), 100 per wheel notch' }, waitFor } },
  { name: 'screenshot', semantics: 'differs', summary: 'An image of the screen or of one element (the only verb that returns an image).',
    difference: 'selector is an address (the element or window rectangle); width / height scale the image',
    args: { selector: sel(' (captures that element\'s rectangle)'), width: { t: 'number', cls: 'used', note: 'output width in pixels (scales the capture down)' }, height: { t: 'number', cls: 'used', note: 'output height in pixels' } } },
  { name: 'keypress', semantics: 'differs', summary: 'Press a key with optional modifiers, optionally after clicking an element.',
    difference: 'key names are the web ones (Enter, Tab, Escape, ArrowDown, a-z); meta is the Command key on macOS and the Windows key elsewhere; for a named shortcut use run_shortcut',
    args: { key: { t: 'string', cls: 'used', required: true }, selector: sel(' (clicked first to focus it)'), ref, modifiers: { t: 'any', cls: 'used', note: '["ctrl","shift","alt","meta"] or { ctrl: true }' }, waitFor } },
  { name: 'list_shortcuts', semantics: 'differs', summary: 'The keyboard shortcut catalogue of this package (named, for this platform), filtered by a substring.',
    difference: 'the catalogue is the desktop hotkey table (spotlight, save, find ...), not a live registry of one application',
    args: { category: { t: 'string', cls: 'ignored', note: 'the catalogue is flat' }, module: { t: 'string', cls: 'ignored', note: 'no modules' }, query: { t: 'string', cls: 'used', note: 'substring of the id, key or note' }, liveOnly: flag('every entry is a standard binding, none is a live registry') } },
  { name: 'run_shortcut', semantics: 'differs', summary: 'Press a catalogue shortcut by id (from list_shortcuts) or a key combo.',
    difference: 'ids are the desktop hotkey names; shortcut is a combo such as "Ctrl+Shift+M"; selector clicks that element first',
    args: { id: { t: 'string', cls: 'used', note: 'a hotkey name from list_shortcuts' }, shortcut: { t: 'string', cls: 'used', note: 'a combo, e.g. "Ctrl+Shift+M"' }, selector: sel(' (clicked first)'), repeat: { t: 'number', cls: 'used', note: 'times to press (1 to 10)' } } },
  { name: 'hover', semantics: 'differs', summary: 'Move the pointer over an element or a point.',
    difference: 'the address is the ref from scan', args: { selector: sel(), ref, x: px('x'), y: px('y'), waitFor } },
  { name: 'select', semantics: 'unsupported', summary: 'Not available on the desktop yet.',
    reason: 'select is not available on the desktop yet: click the control, then click the option in the list (scan shows it) or type its text and press Enter',
    args: { selector: sel(), ref, value: { t: 'string', cls: 'used', required: true }, waitFor } },
  { name: 'searchTools', semantics: 'differs', summary: 'List these desktop verbs (all of them are already offered directly).',
    difference: 'one category (desktop); there is nothing to discover that is not already a tool',
    args: { category: { t: 'string', cls: 'differs', note: 'only "desktop"' }, query: { t: 'string', cls: 'used', note: 'substring of a name or summary' }, detail: { t: 'string', cls: 'used', enum: ['names', 'descriptions', 'schema'] } } },
  { name: 'dispatch', semantics: 'differs', summary: 'Call one of these verbs by name (the same gates apply).',
    difference: 'only the verbs of this surface can be called', args: { tool: { t: 'string', cls: 'used', required: true }, args: { t: 'object', cls: 'used' } } },
];
export const VERB_BY_NAME: Record<string, VerbSpec> = Object.fromEntries(VERBS.map(v => [v.name, v]));

export function verbStatus(v: VerbSpec): VerbStatus {
  if (v.semantics === 'unsupported') return 'not supported';
  if (v.semantics === 'differs') return 'supported with difference';
  return Object.values(v.args).some(a => a.cls === 'differs' || a.cls === 'refused') ? 'supported with difference' : 'supported';
}
/** Per argument of every verb: how the desktop treats it. Used by the parity test and the README. */
export function parityTable(): Array<{ verb: string; status: VerbStatus; args: Record<string, ArgClass> }> {
  return VERBS.map(v => ({ verb: v.name, status: verbStatus(v), args: Object.fromEntries(Object.entries(v.args).map(([k, a]) => [k, a.cls])) }));
}

// ── pure helpers (exported for tests) ──────────────────────────────────────────────────────────────────────────────────────
const KEYS: Record<string, string> = { enter: 'Return', return: 'Return', escape: 'Escape', esc: 'Escape', tab: 'Tab', backspace: 'BackSpace', delete: 'Delete', arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right',
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', pageup: 'Page_Up', pagedown: 'Page_Down', home: 'Home', end: 'End', space: 'space', ' ': 'space', insert: 'Insert' };
/** A web key + modifiers -> the combo string the desktop `key` action takes ("ctrl+shift+Tab"). */
export function webKeyToCombo(key: string, modifiers: unknown, mac = false): string {
  const mods: string[] = [];
  const add = (m: string) => { const n = own<string>({ ctrl: 'ctrl', control: 'ctrl', shift: 'shift', alt: 'alt', option: 'alt', meta: 'cmd', cmd: 'cmd', command: 'cmd', super: 'cmd', win: 'cmd' }, m.toLowerCase()); if (!n) throw new Error(`unknown modifier "${m}" (ctrl, shift, alt, meta)`); if (!mods.includes(n)) mods.push(n); };
  if (Array.isArray(modifiers)) for (const m of modifiers) add(String(m));
  else if (modifiers && typeof modifiers === 'object') for (const [m, on] of Object.entries(modifiers as Record<string, unknown>)) { if (on) add(m); }
  const k0 = String(key ?? ''); if (!k0) throw new Error('key is required');
  let k = own(KEYS, k0.toLowerCase()) ?? (/^f\d{1,2}$/i.test(k0) ? k0.toUpperCase() : k0);
  if (mac && k === 'Delete') k = 'forwarddelete';
  return [...mods, k].join('+');
}
/** "Ctrl+Shift+M" -> "ctrl+shift+M" */
export function comboFromShortcut(s: string, mac = false): string {
  const parts = String(s).split('+').map(x => x.trim()).filter(Boolean); const key = parts.pop() ?? '';
  if (!key) throw new Error('shortcut is empty');
  return webKeyToCombo(key, parts, mac);
}
export const wheelNotches = (px: unknown) => Math.max(1, Math.min(30, Math.round((Number.isFinite(Number(px)) && Number(px) > 0 ? Number(px) : 300) / 100)));
const osName = (b: string) => (/^macos/i.test(b) ? 'macOS' : /^x11/i.test(b) ? 'Linux X11' : /^windows/i.test(b) ? 'Windows' : b);
const isMac = (b: string) => /^macos/i.test(b);

export type Row = { ref: string; role: string; sub?: string; name: string; value?: string; value_note?: string; app?: string; id?: string; cx: number; cy: number; w: number; h: number; disabled?: boolean; /** native core: the states the core sent */ states?: string[]; focused?: boolean; interactive?: boolean; /** 0.15: the window that owns this row (window-level scans) */ win?: OwnerWin };
type ScanMemo = { level: 'elements' | 'windows'; app: string; window: string; rows: Row[]; at: number;
  /** 0.15: `s<counter>-<8 hex>`; the counter continues across processes (it is kept in the memo file) */ state_id?: string; seq?: number; /** mutating verbs since this scan: audit only, never a reason to refuse */ acts?: number;
  /** 0.15: the window that owns the rows of an element scan; null + ownerNote = it could not be identified */ owner?: OwnerWin | null; ownerNote?: string;
  /** 0.15.0: the window the agent looked at (what a no-address key verb compares the front window with): the scanned window (its id where known), or on a platform with no element tree the front window at scan time */ look?: { id?: string; app: string; window: string } };

/** The window the agent looked at, from a remembered scan: application, title and the id WHEN IT CARRIES ITS KIND (`cg:`, `x11:`, `hwnd:`; a bare id of an older memo is not comparable, so it is left out). Pure; `nexus-desktop doctor --front` uses it too. */
export function lookOfMemo(m: { app?: string; window?: string; look?: { id?: string; app: string; window: string } } | null | undefined): Ident | null {
  if (!m) return null; const l = m.look ?? { app: m.app ?? '', window: m.window ?? '' };
  return l.app ? { app: l.app, ...(l.window ? { title: l.window } : {}), ...(l.id && idKindOf(l.id) ? { id: l.id } : {}) } : null;
}

/** Verbs that take an address (selector / ref): they accept the optional `state_id` of the scan the address came from. An extension of the web argument set, so it is not in `VerbSpec.args`. */
export const ADDRESSED_VERBS: ReadonlySet<string> = new Set(['get_content', 'grab', 'click', 'type', 'paste', 'scroll', 'screenshot', 'keypress', 'run_shortcut', 'hover', 'select']);
/** Verbs that send keys or text (or, scroll, turn the wheel at the front window) when they have no address: they accept the optional `app`, the application the caller expects in front. A desktop extension, like state_id. */
export const KEY_VERBS: ReadonlySet<string> = new Set(['type', 'paste', 'keypress', 'run_shortcut', 'scroll']);
const APP_DESCRIPTION = ' DESKTOP EXTENSION: with no address it is refused (no_target) unless the front window is the window of your last scan or you pass app (the application you expect in front, exact name), and with an address it clicks the element first and is refused (not_front) if that leaves another window in front; a front window that cannot be read refuses.';
export const STATE_ID_ARG: ArgSpec = { t: 'string', cls: 'used', note: 'EXTENSION: the state_id the scan returned; refused with "stale: ..." (nothing is sent) when it is not the current scan\'s (an id that never existed is not the current one)' };
const STATE_ID_DESCRIPTION = ' DESKTOP EXTENSION: pass state_id (the id scan printed) to refuse the call, before anything is sent, when a newer scan has replaced the one this address came from.';
export const APP_ARG: ArgSpec = { t: 'string', cls: 'used', note: 'EXTENSION: the application you expect in front (exact name); with no address the keys / text go into the front window of THAT application on purpose, and the call is refused (no_target) when another application is in front' };
export const REF_ALIAS_ARG: ArgSpec = { t: 'string', cls: 'used', note: 'EXTENSION: the same address as selector (the ref scan returns); accepted wherever selector is' };
/** THE EXTENSION ARGUMENTS (rc5): what this layer accepts beyond the web argument set, per verb. They are DECLARED in the tool's input schema (an input schema that does not list a key loses it on its way to the handler in the
 *  current MCP SDK / zod: rc4 shipped with the extensions only in the description and a fresh install dropped them: the stale-state check and `app` never ran), and they are NOT in `VerbSpec.args`, which stays the web set (the parity test
 *  checks both). state_id on every addressed verb, app on every key / text verb, ref wherever the web verb takes `selector` but not `ref` (the address form is one: "accepted as ref or as selector"). */
export const EXTENSION_ARGS: Readonly<Record<string, Readonly<Record<string, ArgSpec>>>> = Object.fromEntries(VERBS.map(v => [v.name, {
  ...(ADDRESSED_VERBS.has(v.name) ? { state_id: STATE_ID_ARG } : {}), ...(KEY_VERBS.has(v.name) ? { app: APP_ARG } : {}), ...('selector' in v.args && !('ref' in v.args) ? { ref: REF_ALIAS_ARG } : {}) }]));
/** every argument a verb declares in its schema: the web set plus its extensions */
export const declaredArgs = (verb: string): Record<string, ArgSpec> => ({ ...(own(VERB_BY_NAME, verb)?.args ?? {}), ...(own(EXTENSION_ARGS, verb) ?? {}) });
/** The address / point keys the shared target resolver may read (only the ones the verb declares) */
export const TARGET_KEYS = ['ref', 'selector', 'x', 'y'] as const;
/** THE KEYS EACH VERB'S HANDLER READS, kept next to the declarations above and checked against them (test/verbs-parity.mjs): every key must be declared (web set or extension), so a handler can never depend on an argument the
 *  tool's input schema would drop; and the list is checked against the handler SOURCE, so it cannot go stale. Includes what the shared helpers read for the verb: target() (the address / point keys the verb declares, `text` for click, state_id),
 *  keysGate() (app), call() (state_id). */
export const VERB_READS: Readonly<Record<string, readonly string[]>> = {
  execute: ['command'], workspace: [], windowAction: ['action', 'windowId'], scan: ['container', 'filter', 'includeOffscreen', 'region', 'snapshot', 'limit', 'detail'], snapshot: ['root', 'maxNodes'],
  get_content: ['maxLength', 'selector', 'ref', 'state_id'], wait_for: ['text', 'timeout'], grab: ['x', 'y', 'selector', 'ref', 'detail', 'state_id'],
  click: ['selector', 'ref', 'x', 'y', 'text', 'button', 'clickCount', 'waitFor', 'state_id'], type: ['selector', 'ref', 'x', 'y', 'text', 'clear', 'pressEnter', 'waitFor', 'app', 'state_id'],
  paste: ['selector', 'ref', 'x', 'y', 'text', 'pressEnter', 'app', 'state_id'], scroll: ['selector', 'ref', 'direction', 'amount', 'waitFor', 'app', 'state_id'], screenshot: ['selector', 'ref', 'width', 'height', 'state_id'],
  keypress: ['key', 'modifiers', 'selector', 'ref', 'waitFor', 'app', 'state_id'], list_shortcuts: ['query'], run_shortcut: ['id', 'shortcut', 'repeat', 'selector', 'ref', 'app', 'state_id'],
  hover: ['selector', 'ref', 'x', 'y', 'waitFor', 'state_id'], select: ['state_id'], searchTools: ['category', 'query', 'detail'], dispatch: ['tool', 'args'],
};
/** Verbs that change something on the screen (the audit row of an addressed verb carries how many ran since the scan). */
const MUTATING_VERBS = new Set(['click', 'type', 'paste', 'scroll', 'keypress', 'hover', 'run_shortcut', 'execute', 'windowAction']);

export function fmtRow(r: Row, detail: 'quick' | 'standard' | 'full' = 'standard'): string {
  const name = r.name ? ` ${JSON.stringify(r.name)}` : ' -';
  const states = r.states ? ` ${r.states.join(' ')}` : '';
  if (detail === 'quick') return `${r.ref} ${r.role}${states}${name}`;
  const base = `${r.ref} ${r.role}${r.sub && detail === 'full' ? `/${r.sub}` : ''}${states}${name}${r.app ? ` ${r.app}` : ''} @${r.cx},${r.cy} ${r.w}x${r.h}`;
  const extra = [r.value !== undefined ? `value=${JSON.stringify(r.value)}` : '', r.value_note ? `(${r.value_note})` : '', r.id && detail === 'full' ? `id=${r.id}` : '', r.disabled && !r.states ? '(disabled)' : '', r.focused && !r.states?.includes('focused') ? '(focused)' : ''].filter(Boolean).join(' ');
  return extra ? `${base} ${extra}` : base;
}
/** Best row for a text: exact (case-insensitive) name first, then the shortest name that contains it; interactive rows win ties. */
export function pickByText(rows: Row[], text: string): Row | null {
  const t = text.toLowerCase(); const hay = (r: Row) => `${r.name}`.toLowerCase();
  const inter = (a: Row, b: Row) => Number(!!b.interactive) - Number(!!a.interactive);
  const exact = rows.filter(r => hay(r) === t).sort(inter); if (exact.length) return exact[0];
  const part = rows.filter(r => hay(r).includes(t) || String(r.value ?? '').toLowerCase().includes(t)).sort((a, b) => inter(a, b) || a.name.length - b.name.length);
  return part[0] ?? null;
}

class VerbError extends Error {}
/** The wrapper's refusals talk about screenshots; a verb user has a verb for that. */
const refusal = (m: string) => m.replace(/Take a screenshot \(it records the front window\), focus the target \(focus_window\), or pass expect_front=<regex> \/ app \/ window \(\+ focus_first:true\) or allow_front_change:true\.?/,
  'Call workspace (it records the front window), or click the target first, then type again.').replace(/the front window changed since your last screenshot/, 'the front window changed since your last workspace / scan / click');
const fail = (m: string): VerbResult => ({ content: [{ type: 'text', text: m }], isError: true });
const ok = (m: string, extra: Part[] = []): VerbResult => ({ content: [{ type: 'text', text: m }, ...extra] });

export interface VerbCheck { ok: boolean; reason?: string; notes: string[] }
/** The argument gate, pure: would this call be accepted? `reason` is one line. Used by every verb before it acts, and by the parity test. */
export function checkVerb(name: string, args: Record<string, any> = {}): VerbCheck {
  const v = own(VERB_BY_NAME, name); const notes: string[] = []; let unknown = 0;
  if (!v) return { ok: false, reason: `unknown verb "${String(name).slice(0, 40)}" (verbs: ${VERBS.map(x => x.name).join(', ')})`, notes };
  if (v.semantics === 'unsupported') return { ok: false, reason: v.reason, notes };
  const a = args && typeof args === 'object' ? args : {};
  for (const [k, val] of Object.entries(a)) {
    if (val === undefined || val === null) continue;
    if (k === 'state_id' && ADDRESSED_VERBS.has(name)) { if (typeof val !== 'string' || !val) return { ok: false, reason: `${name}.state_id must be the state_id a scan returned (a string)`, notes }; continue; }
    if (k === 'app' && KEY_VERBS.has(name)) { if (typeof val !== 'string' || !val.trim()) return { ok: false, reason: `${name}.app must be the name of the application you expect in front (a string)`, notes }; continue; }
    const s = own(v.args, k) ?? own(EXTENSION_ARGS[name] ?? {}, k);
    if (!s) { if (++unknown <= 5) notes.push(`argument "${k.length > 40 ? `${k.slice(0, 40)}...` : k}" is not a ${name} argument on the desktop and was ignored`); continue; }
    if (s.cls === 'refused') return { ok: false, reason: `${name}.${k}: ${s.note}`, notes };
    const bad = (want: string) => ({ ok: false, reason: `${name}.${k} must be ${want}`, notes });
    if (s.t === 'string' && typeof val !== 'string') return bad('a string');
    if (s.t === 'number' && (typeof val !== 'number' || !Number.isFinite(val))) return bad('a number');
    if (s.t === 'boolean' && typeof val !== 'boolean') return bad('true or false');
    if (s.t === 'object' && (typeof val !== 'object' || Array.isArray(val))) return bad('an object');
    if (s.t === 'array' && !Array.isArray(val)) return bad('an array');
    if (s.enum && !s.enum.includes(val)) return bad(`one of ${s.enum.join(' | ')}`);
    if (s.cls === 'ignored') notes.push(`${k} ignored: ${s.note}`);
  }
  if (unknown > 5) notes.push(`and ${unknown - 5} more`);
  for (const [k, s] of Object.entries(v.args)) if (s.required && (a[k] === undefined || a[k] === null || a[k] === '')) return { ok: false, reason: `${name} needs ${k}`, notes };
  // selectors: only the address form exists
  for (const k of ['selector', 'root'] as const) {
    if (typeof a[k] === 'string' && a[k] && v.args[k] && v.args[k].cls === 'differs' && v.args[k].note?.startsWith('an address') && !ADDR.test(a[k].trim()))
      return { ok: false, reason: `${name}.${k} "${String(a[k]).slice(0, 40)}" is not an address: a CSS selector has no meaning on a desktop; pass the ref scan returns (e12), or x and y`, notes };
  }
  if ('ref' in declaredArgs(name) && typeof a.ref === 'string' && a.ref && !ADDR.test(a.ref.trim())) return { ok: false, reason: `${name}.ref "${a.ref.slice(0, 40)}" is not an address (e12 from scan)`, notes };
  if ((a.x !== undefined) !== (a.y !== undefined) && 'x' in v.args) return { ok: false, reason: `${name}: x and y go together`, notes };
  if (a.waitFor && typeof a.waitFor === 'object') {
    const bad = Object.keys(a.waitFor).filter(k => k === 'selectorAppear' || k === 'selectorDisappear');
    if (bad.length) return { ok: false, reason: `${name}.waitFor.${bad[0]} is CSS and has no meaning on a desktop: use waitFor { textAppear } or the wait_for verb`, notes };
  }
  if (name === 'scan') {
    const f = a.filter && typeof a.filter === 'object' ? a.filter : {}; const web = Object.keys(f).filter(k => !['tagName', 'hasText', 'isInteractive'].includes(k));
    if (web.length) return { ok: false, reason: `scan.filter.${web[0]} is a web-page attribute with no desktop equivalent: use hasText, tagName (the role) or isInteractive`, notes };
    const sn = a.snapshot && typeof a.snapshot === 'object' ? a.snapshot : {}; for (const k of Object.keys(sn)) if (k !== 'countOnly') notes.push(`snapshot.${k} ignored: the scan is already the accessibility view`);
    if (a.region && !['x', 'y', 'width', 'height'].every(k => Number.isFinite(a.region[k]))) return { ok: false, reason: 'scan.region must be { x, y, width, height } in screenshot pixels', notes };
  }
  if (name === 'click' && !(a.ref || a.selector || a.text || a.x !== undefined)) return { ok: false, reason: 'click needs a target: ref / selector (the address from scan), text, or x and y', notes };
  if (name === 'click' && a.clickCount !== undefined && !(a.clickCount >= 1 && a.clickCount <= 3)) return { ok: false, reason: 'click.clickCount must be 1, 2 or 3', notes };
  if (name === 'click' && a.clickCount > 1 && a.button && a.button !== 'left') return { ok: false, reason: 'a double or triple click is the left button only', notes };
  if (name === 'hover' && !(a.ref || a.selector || a.x !== undefined)) return { ok: false, reason: 'hover needs a target: ref / selector (the address from scan), or x and y', notes };
  if (name === 'get_content' && a.format === 'html') return { ok: false, reason: 'get_content format html is not available: the desktop has no markup (use markdown, plain text)', notes };
  if (name === 'run_shortcut' && !a.id && !a.shortcut) return { ok: false, reason: 'run_shortcut needs id (from list_shortcuts) or shortcut (a combo)', notes };
  if (name === 'windowAction' && a.action === 'focus' && !a.windowId) return { ok: false, reason: 'windowAction focus needs windowId (workspace lists them)', notes };
  if (name === 'scroll' && a.amount !== undefined && !(a.amount > 0)) return { ok: false, reason: 'scroll.amount must be a positive number of pixels', notes };
  if (name === 'dispatch') { if (a.tool === 'dispatch') return { ok: false, reason: 'dispatch cannot call itself', notes }; if (!own(VERB_BY_NAME, String(a.tool))) return { ok: false, reason: `dispatch.tool "${String(a.tool).slice(0, 40)}" is not a desktop verb (verbs: ${VERBS.map(x => x.name).join(', ')})`, notes }; }
  return { ok: true, notes };
}

// ── the verb layer ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export function createVerbs(host: VerbHost, opts: VerbsOptions = {}) {
  const home = opts.home; const memoFile = home ? path.join(home, 'last-verb-scan.json') : null;
  let memo: ScanMemo | null = null; let screen: { w: number; h: number } | null = null; let lastScanMs = 0; let lastPre: PreflightOut | null = null;
  const bname = () => host.backend.name;
  const loadMemo = (): ScanMemo | null => {
    if (memo) return memo;
    if (memoFile) { try { const v = JSON.parse(fs.readFileSync(memoFile, 'utf8')); if (v && Array.isArray(v.rows)) memo = v; } catch { /* none */ } }
    return memo;
  };
  const saveMemo = (m: ScanMemo) => { memo = m; if (memoFile) { try { fs.mkdirSync(path.dirname(memoFile), { recursive: true }); fs.writeFileSync(`${memoFile}.tmp`, JSON.stringify(m)); fs.renameSync(`${memoFile}.tmp`, memoFile); } catch { /* best effort */ } } };

  /** One guarded call. Read actions are strict (refused while stopped). Throws VerbError with the first line of the refusal; returns the parts after the first as `extra` (events, notes). */
  let extras: string[] = [];   // what the wrapper added after the first line (a dialog note, events since your last call): shown once, at the end of the call
  async function h(verb: string, a: Record<string, any>, quiet = false): Promise<{ text: string; parts: Part[]; extra: string[] }> {
    const r = await host.handle({ screenshot: false, ...a }, { strictRead: true, verb });
    const texts = (r.content ?? []).filter((p: any) => p?.type === 'text').map((p: any) => String(p.text));
    if (r.isError) throw new VerbError(refusal((texts[0] ?? 'failed').replace(/^desktop \S+ failed: /, '').split('\n')[0]));
    const pf = texts.slice(1).find(t => /^preflight: /.test(t)); if (pf) { try { lastPre = JSON.parse(pf.slice('preflight: '.length)); } catch { /* unreadable: not reported */ } }
    const extra = texts.slice(1).filter(t => !/^arguments: /.test(t) && !/^preflight: /.test(t)); if (!quiet) extras.push(...extra);
    return { text: texts[0] ?? '', parts: (r.content ?? []) as Part[], extra };
  }
  const json = <T,>(t: string): T => { try { return JSON.parse(t) as T; } catch { throw new VerbError(`unreadable answer from the desktop: ${t.slice(0, 80)}`); } };
  async function screenSize(verb: string) { if (!screen) { const i = json<{ screenshot: [number, number] }>((await h(verb, { action: 'info' }, true)).text); screen = { w: i.screenshot[0], h: i.screenshot[1] }; } return screen; }

  async function doScan(verb: string, o: { app?: string; window?: string; role?: string; hasText?: string; interactive?: boolean; hidden?: boolean; windowsToo?: boolean; max?: number }, remember = true) {
    const t0 = Date.now();
    const r = json<{ level: 'elements' | 'windows'; app: string; window: string; total: number; ms: number; partial: boolean; rows: Row[]; windows?: any[]; note?: string; owner?: OwnerWin | null; owner_note?: string; state_id?: string; front_id?: string; look_id?: string }>(
      (await h(verb, { action: 'verb_scan', ...(o.app ? { app: o.app } : {}), ...(o.window ? { window: o.window } : {}), filter: { ...(o.role ? { role: o.role } : {}), ...(o.hasText ? { hasText: o.hasText } : {}), ...(o.interactive ? { interactive: true } : {}) },
        ...(o.hidden ? { include_hidden: true } : {}), ...(o.windowsToo ? { windows_too: true } : {}), ...(o.max ? { max: o.max } : {}), ...(remember ? {} : { _private: true }) })).text);   // `_private`: a look-up is not the caller's scan
    lastScanMs = Date.now() - t0;
    if (remember) {
      const seq = ((memo ?? loadMemo())?.seq ?? 0) + 1;
      const wins = r.level === 'windows' ? r.rows.map(x => x.win).filter((w): w is OwnerWin => !!w) : r.owner ? [r.owner] : [];
      const hash = createHash('sha1').update(JSON.stringify([r.level, r.rows.length, wins.map(w => [w.id, w.pid, w.app, w.th, w.x, w.y, w.w, w.h])])).digest('hex').slice(0, 8);
      r.state_id = `s${seq}-${hash}`;
      const lookId = r.level === 'elements' ? (r.owner?.ident ?? r.look_id) : r.front_id;   // ids that carry their kind (cg: / x11: / hwnd:); a bare id is never recorded as the look
      typedLook = null;   // a scan is a new look
      saveMemo({ level: r.level, app: r.app, window: r.window, rows: r.rows, at: Date.now(), state_id: r.state_id, seq, acts: 0, owner: r.owner ?? null, ...(r.owner_note ? { ownerNote: r.owner_note } : {}), look: { ...(lookId ? { id: lookId } : {}), app: r.app, window: r.window } });
    }
    return r;
  }
  /** native core: a scan by application that read the main one of several windows says so in the first line */
  const mainNote = (note: string | undefined) => (note?.startsWith('the main window ') ? ` — read ${note}` : '');
  /** "App" or "App/window title" -> { app, window } for a scan */
  const containerOf = (c: unknown): { app?: string; window?: string } => { if (typeof c !== 'string' || !c.trim()) return {}; const i = c.indexOf('/'); return i < 0 ? { app: c.trim() } : { app: c.slice(0, i).trim() || undefined, window: c.slice(i + 1).trim() || undefined }; };

  type Target = { x: number; y: number; label: string; row?: Row; bind?: Bind } | null;
  /** what an addressed pointer action carries to the controller: the row, the scan it came from, the window that owns it, the point */
  const bindOf = (row: Row, m: { owner?: OwnerWin | null; ownerNote?: string; acts?: number } | null, stateId?: string, given?: unknown): Bind => {
    const win = row.win ?? m?.owner ?? null;
    return { ref: row.ref, ...(stateId ? { state_id: stateId } : {}), ...(typeof given === 'string' && given ? { state_id_given: given.slice(0, 40) } : {}), win, x: row.cx, y: row.cy, acts: m?.acts ?? 0, ...(win ? {} : { why: m?.ownerNote ?? 'the scan did not identify the window that owns this address' }) };
  };
  /** x,y | address | (text, for click) -> a point. null = no target given. */
  async function target(verb: string, a: Record<string, any>, allowText = false): Promise<Target> {
    const has = (k: string) => k in declaredArgs(verb);   // a key the verb does not declare is never read (the note "is not a <verb> argument and was ignored" is then true)
    const addr = has('ref') && typeof a.ref === 'string' && a.ref ? a.ref.trim() : has('selector') && typeof a.selector === 'string' && a.selector ? a.selector.trim() : '';
    if (addr) {
      // native core: after a read the tool made for itself (a wait, a text or label look-up) the addresses of the last scan are stale, as on the desktop tool
      if (/native core/.test(bname())) await h(verb, { action: 'verb_gate', _held: addr });
      const m = loadMemo();
      if (!m) throw new VerbError(`no scan yet, so ${addr} is not known: run scan first (addresses come from the most recent scan)`);
      const row = m.rows.find(r => r.ref === addr);
      if (!row) throw new VerbError(`unknown address ${addr}: the last scan listed ${m.rows.length ? `${m.rows[0].ref} to ${m.rows[m.rows.length - 1].ref}` : 'nothing'} (addresses are valid until the next scan; scan again)`);
      return { x: row.cx, y: row.cy, label: `${addr} ${row.role}${row.name ? ` ${JSON.stringify(row.name)}` : ''}`, row, bind: bindOf(row, m, m.state_id, a.state_id) };
    }
    if (has('x') && has('y') && typeof a.x === 'number' && typeof a.y === 'number') return { x: Math.round(a.x), y: Math.round(a.y), label: `[${Math.round(a.x)},${Math.round(a.y)}]` };
    if (allowText && has('text') && typeof a.text === 'string' && a.text) {
      const s = await doScan(verb, { hasText: a.text }, false);   // a look-up, not a scan the agent asked for: the addresses it holds stay
      const row = pickByText(s.rows, a.text);
      if (!row) throw new VerbError(`no element with the text ${JSON.stringify(a.text)} in ${s.level === 'windows' ? 'the window titles' : 'the front window'} (scan lists what is there)`);
      return { x: row.cx, y: row.cy, label: `${row.ref} ${row.role} ${JSON.stringify(row.name)}`, row, bind: bindOf(row, { owner: s.owner, ownerNote: s.owner_note, acts: loadMemo()?.acts ?? 0 }, undefined, a.state_id) };   // a look-up scan is bound to ITS OWN windows (no state_id)
    }
    return null;
  }
  async function afterWait(verb: string, w: any): Promise<string> {
    if (!w || typeof w !== 'object' || !w.textAppear) return '';
    const r = await waitText(verb, String(w.textAppear), Number(w.timeout) || 10_000);
    return ` — ${r}`;
  }
  async function waitText(verb: string, text: string, timeout: number): Promise<string> {
    const end = Date.now() + Math.max(100, Math.min(60_000, timeout)); const t0 = Date.now();
    for (;;) {
      const s = await doScan(verb, { hasText: text, windowsToo: true }, false);
      const hit: any = s.rows[0] ?? s.windows?.[0];
      if (hit) return `text ${JSON.stringify(text)} found after ${((Date.now() - t0) / 1000).toFixed(1)}s${hit.ref ? ` at ${hit.ref}` : ` in window ${JSON.stringify(hit.title)}`}`;
      if (Date.now() >= end) throw new VerbError(`timed out after ${Math.round((Date.now() - t0) / 1000)}s waiting for the text ${JSON.stringify(text)}`);
      await new Promise(r => setTimeout(r, Math.max(150, Math.min(1500, lastScanMs))));
    }
  }
  // The front-window guard compares the front window's "app — title" with the one recorded at the last look (workspace, or the click that aimed at it). Our own typing can
  // retitle a document ("Untitled" -> "Untitled — Edited") and a click can retitle a page, so after an acting verb a CHANGED TITLE inside the SAME application is accepted
  // (the guard is then asked for the application only: expect_front); a different application in front is still refused, and so is any change when nothing was done since the look.
  let acted = false;
  const appOf = (sig: string) => sig.split(/ — | \| /)[0];
  const escRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  async function markFront() { await new Promise(r => setTimeout(r, 60)); await h('front', { action: 'verb_front' }, true).catch(() => undefined); }
  async function guarded(verb: string, a: Record<string, any>) {
    try { const r = await h(verb, a); acted = true; return r; }
    catch (e: any) {
      const m = e instanceof VerbError && acted ? /\(was "([^"]*)"\)\. The front window is "([^"]*)"/.exec(e.message) : null;
      if (!m || !appOf(m[1]) || appOf(m[1]) !== appOf(m[2])) throw e;
      const r = await h(verb, { ...a, expect_front: `^${escRe(appOf(m[2]))}(?: — | \\| |$)` }); acted = true; return r;
    }
  }
  const platformKeys = () => ({ mac: isMac(bname()), selectAll: isMac(bname()) ? 'cmd+a' : 'ctrl+a' });
  async function clickTarget(verb: string, t: NonNullable<Target>) {
    await h(verb, { action: 'left_click', coordinate: [t.x, t.y], ...(t.bind ? { _bind: t.bind } : {}) }); acted = true;
    await markFront();   // the click is a look at that window: the type guard's reference
  }

  // ── keys and text: the front window is read, and compared, before anything is sent ─────────────────────────────────────────────
  type Front = { app: string; title?: string; id?: string };
  const oneLine = (m: string) => m.replace(/\s+/g, ' ').trim();
  /** an audited refusal (the typed text never goes with it, only its length) */
  async function refuseKeys(verb: string, why: string, chars?: number): Promise<never> {
    const m = oneLine(why);
    try { await h(verb, { action: 'verb_refuse', reason: m, ...(chars !== undefined ? { chars } : {}) }, true); } catch (e: any) { if (e instanceof VerbError) throw e; throw new VerbError(m); }
    throw new VerbError(m);
  }
  // THE LOOK: the windows the agent has looked at, which a no-address key must still find in front. Two, both deliberate: (1) the window of the last scan (its id as the scan's stack read gave it; kept in the memo on disk) and
  // (2) the window the last `app:`-verified call typed into (`typedLook`, this process only: `type app: "TextEdit"` was a decision to type THERE, so a following no-address key may go there while that same window stays in front).
  // A scan replaces both. Our own successful send refreshes the one that matched (its title; see afterSend).
  let typedLook: Ident | null = null;
  const lookOf = (): Ident | null => lookOfMemo(loadMemo());
  const identOf = (f: Front): Ident => ({ app: f.app, ...(f.title ? { title: f.title } : {}), ...(f.id && idKindOf(f.id) ? { id: f.id } : {}) });
  /** The window of the scan is the front window: the look becomes this window as it is NOW (its title, its id). A front read with no id keeps the id the look had. */
  const refreshLook = (f: Front) => {
    const m = loadMemo(); if (!m) return; const prev = lookOfMemo(m); const next = identOf(f); if (!next.id && prev?.id && sameWindow({ ...prev, id: undefined }, next)) next.id = prev.id;
    m.look = { ...(next.id ? { id: next.id } : {}), app: next.app, window: next.title ?? m.look?.window ?? m.window }; if (memoFile) saveMemo(m);
  };
  const refreshTyped = (f: Front) => { const prev = typedLook; const next = identOf(f); if (!next.id && prev?.id && sameWindow({ ...prev, id: undefined }, next)) next.id = prev.id; typedLook = next; };
  type Gate = { front: Front; scan: boolean; typed: boolean };
  /** After OUR OWN successful send into a verified window: a document that retitles itself after an edit ("Untitled" -> "Untitled — Edited") must not make the next key fail. A fresh front read: when it is the same
   *  application and the SAME window id (both of one kind) as the window the send was verified against, the look(s) that window matched take the new title. Another window of the application in front (a different id), no id,
   *  or an unreadable front: the looks stay as they were. */
  async function afterSend(verb: string, g: Gate) {
    if ((!g.scan && !g.typed) || !g.front.id) return;
    try {
      const r = json<Front & { why?: string }>((await h(verb, { action: 'verb_front_window' }, true)).text);
      if (typeof r.why === 'string') return;
      if (sameAppName(r.app, g.front.app) && r.id && idKindOf(r.id) === idKindOf(g.front.id) && r.id === g.front.id) { if (g.scan) refreshLook(r); if (g.typed) refreshTyped(r); }
    } catch { /* the looks stay as they were: the next key is compared with them */ }
  }
  /** t = the target that was clicked first (null: no address). Refuses, before any key or text goes out, unless the front window is the right one. Returns the front window it verified and which look it matched (so that
   *  afterSend may refresh it after the send). With `app` the call names the application on purpose: the front window becomes the typed-into look, and a following no-address key is allowed while that window stays in front. */
  async function keysGate(verb: string, a: Record<string, any>, t: Target, chars?: number): Promise<Gate> {
    const did = verb === 'type' || verb === 'paste' ? 'typed' : verb === 'scroll' ? 'scrolled' : 'pressed';
    const want = typeof a.app === 'string' ? a.app.trim() : '';
    const r = json<Front & { why?: string }>((await h(verb, { action: 'verb_front_window' }, true)).text);
    if (typeof r.why === 'string') return refuseKeys(verb, t?.row ? `not_front: after the click the front window could not be read (${r.why}); nothing was ${did}` : `no_target: the front window could not be read (${r.why}); pass an address`, chars);
    const front: Front = r;
    if (t?.row) {   // an address: the click that focused the element may have raised another window
      const own: Ident | null = t.bind?.win ? { id: t.bind.win.ident, app: t.bind.win.app, th: t.bind.win.th } : lookOf();
      if (!own || !sameWindow(front, own)) return refuseKeys(verb, `not_front: after the click the front window is ${JSON.stringify(front.app)}, not the window of ${t.row.ref}; nothing was ${did}`, chars);
      if (want && !sameAppName(front.app, want)) return refuseKeys(verb, `not_front: the front application is ${JSON.stringify(front.app)}, not ${JSON.stringify(want)} (the application you named with app); nothing was ${did}`, chars);
      const lk = lookOf(); return { front, scan: !!lk && sameWindow(front, lk), typed: !!typedLook && sameWindow(front, typedLook) };
    }
    if (want) {   // no address: the application the caller says it expects in front (an explicit expectation is always checked)
      if (!sameAppName(front.app, want)) return refuseKeys(verb, `no_target: the front application is ${JSON.stringify(front.app)}, not ${JSON.stringify(want)} (the application you named with app); bring ${JSON.stringify(want)} forward or pass an address (it clicks the element first)`, chars);
      const lk = lookOf(); const scan = !!lk && sameWindow(front, lk); if (scan) refreshLook(front);
      refreshTyped(front); await markFront(); return { front, scan, typed: true };
    }
    const look = lookOf();
    if (!look && !typedLook) return refuseKeys(verb, `no_target: ${verb} needs an address from scan, or app: "<the application you expect in front>"`, chars);
    if (look && sameWindow(front, look)) { refreshLook(front); await markFront(); return { front, scan: true, typed: !!typedLook && sameWindow(front, typedLook) }; }   // the window you scanned is still in front: the look the type guard wants
    if (typedLook && sameWindow(front, typedLook)) { refreshTyped(front); await markFront(); return { front, scan: false, typed: true }; }   // the window the last app: call typed into is still in front
    const what = verb === 'scroll' ? 'scroll' : 'type'; const ref = look ?? typedLook!;
    return refuseKeys(verb, appMatches(front.app, ref.app)
      ? `no_target: the front window of ${JSON.stringify(front.app)} is not the window you scanned${ref.title ? ` (${JSON.stringify(ref.title)})` : ''}; pass an address (it clicks the element first), bring that window forward, or pass app: "<name>" to ${what} into the front application on purpose`
      : `no_target: the front application is ${JSON.stringify(front.app)}, not the window you scanned (${JSON.stringify(ref.app)}); pass an address (it clicks the element first), bring that window forward, or pass app: "<name>" to ${what} into the front application on purpose`, chars);
  }

  // ── the verbs ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const handlers: Record<string, (a: Record<string, any>) => Promise<VerbResult>> = {
    async workspace() {
      const w = json<any>((await h('workspace', { action: 'verb_workspace' })).text); acted = false;   // a fresh look: the front window is recorded exactly
      const cap = 40; const wins = (w.windows as any[]).slice(0, cap).map(x => ({ id: x.id ?? `${x.app}::${x.title}`, app: x.app, title: x.title, at: [x.x, x.y], size: [x.w, x.h], ...(x.focused ? { focused: true } : {}), ...(x.min ? { minimised: true } : {}), ...(x.dialog ? { dialog: true } : {}) }));
      const head = `workspace ${w.backend} — screen ${w.screen.shot[0]}x${w.screen.shot[1]} (every coordinate is in these pixels) — front: ${w.front.app || '?'}${w.front.window ? ` — ${JSON.stringify(w.front.window)}` : ''}${w.cursor ? ` — pointer ${w.cursor.join(',')}` : ''}`;
      const more = w.windows.length > cap ? ` (+${w.windows.length - cap} more)` : '';
      return ok(`${head}\nwindows (${w.windows.length})${more}: ${JSON.stringify(wins)}${w.note ? `\nnote: ${w.note}` : ''}${/^x11/i.test(w.backend) ? '\nnote: minimised windows are not listed on Linux X11 (only visible ones are)' : ''}`);
    },
    async windowAction(a) {
      const act = String(a.action);
      if (act === 'focus') {
        const id = String(a.windowId); const m = id.indexOf('::');
        const args = /^(0x[0-9a-f]+|\d+)$/i.test(id) ? { action: 'focus_window', window: id } : m > 0 ? { action: 'focus_window', app: id.slice(0, m), title: id.slice(m + 2) } : { action: 'focus_window', window: id };
        const r = await h('windowAction', args);
        return ok(`${r.text}`);
      }
      if (['createPage', 'switchPage', 'deletePage', 'renamePage', 'fitAll', 'resetView'].includes(act)) return fail(`windowAction ${act}: not applicable on a desktop (there is no canvas and no page); supported: focus`);
      return fail(`windowAction ${act}: not available on ${osName(bname())} yet; supported: focus`);
    },
    async scan(a) {
      const f = a.filter ?? {}; const c = containerOf(a.container);
      const s = await doScan('scan', { ...c, role: f.tagName, hasText: f.hasText, interactive: f.isInteractive === true, hidden: a.includeOffscreen === true });
      let rows = s.rows;
      if (a.region) { const r = a.region; rows = rows.filter(x => x.cx >= r.x && x.cx <= r.x + r.width && x.cy >= r.y && x.cy <= r.y + r.height); }
      if (a.snapshot?.countOnly === true) {
        const n = (re: RegExp) => rows.filter(x => re.test(x.role)).length;
        return ok(JSON.stringify({ level: s.level, window: s.window, state_id: s.state_id, total: s.total, matching: rows.length, interactive: rows.filter(x => x.interactive).length, buttons: n(/button/i), inputs: n(/text|field|combo|edit|search/i) }));
      }
      const limit = Math.max(1, Math.min(500, Number.isFinite(a.limit) ? Math.floor(a.limit) : 20)); const detail = (a.detail ?? 'standard') as 'quick' | 'standard' | 'full';
      const shown = rows.slice(0, limit);
      const head = `scan ${s.app || '?'} — ${JSON.stringify(s.window)} — ${s.level === 'windows' ? `${s.total} native windows (no element tree on ${osName(bname())} yet: rows are windows)` : `${s.total} elements`}, ${rows.length} match${s.partial ? ' (PARTIAL: the scan hit its time budget; scope it with container / filter)' : ''} — ${s.ms} ms — state ${s.state_id}${mainNote(s.note)}`;
      return ok([head, ...shown.map(r => fmtRow(r, detail)), ...(rows.length > shown.length ? [`+${rows.length - shown.length} more (raise limit, or filter)`] : [])].join('\n') + (s.note && !mainNote(s.note) ? `\nnote: ${s.note}` : ''));
    },
    async snapshot(a) {
      const c = containerOf(a.root); const s = await doScan('snapshot', c); const cap = Math.max(1, Math.min(2000, Number.isFinite(a.maxNodes) ? Math.floor(a.maxNodes) : 400));
      const shown = s.rows.slice(0, cap);
      return ok([`snapshot ${s.app || '?'} — ${JSON.stringify(s.window)} — ${s.rows.length} rows${s.level === 'windows' ? ' (windows: no element tree yet)' : ''} — state ${s.state_id}${mainNote(s.note)}`, ...shown.map(r => fmtRow(r, 'quick')), ...(s.rows.length > cap ? [`+${s.rows.length - cap} more (raise maxNodes)`] : []), ...(s.note && !mainNote(s.note) ? [`note: ${s.note}`] : [])].join('\n'));
    },
    async get_content(a) {
      const max = Math.max(100, Math.min(200_000, Number.isFinite(a.maxLength) ? Math.floor(a.maxLength) : 50_000));
      const t = await target('get_content', a);
      if (t?.row) {
        const g = await grabRow('get_content', t.row);
        return ok((String(g.value ?? g.name ?? '').slice(0, max) || '(no text)') + (g.value_note ? `\n[${g.value_note}]` : ''));
      }
      const s = await doScan('get_content', { max: 600 });
      if (s.level === 'windows') return fail(`get_content: not available on ${osName(bname())} yet — there is no element tree to read (windows only); grab a window address for its title, or screenshot`);
      const seen = new Set<string>(); const lines: string[] = [];
      for (const r of s.rows) for (const t2 of [r.name, r.value]) { const v = (t2 ?? '').trim(); if (v && !seen.has(v)) { seen.add(v); lines.push(t2 === r.value && r.value_note ? `${v} [${r.value_note}]` : v); } }
      const txt = lines.join('\n'); return ok(`${s.app} — ${s.window}\n${txt.length > max ? `${txt.slice(0, max)}\n[cut at ${max} characters]` : txt || '(no text)'}`);
    },
    async wait_for(a) {
      if (!a.text) { const d = Math.max(0, Math.min(5000, Number(a.timeout) || 1000)); await new Promise(r => setTimeout(r, d)); return ok(`waited ${d} ms`); }
      return ok(await waitText('wait_for', String(a.text), Number(a.timeout) || 10_000));
    },
    async grab(a) {
      const detail = a.detail ?? 'standard';
      let row: Row | undefined; const addr = (typeof a.ref === 'string' && a.ref) || (typeof a.selector === 'string' && a.selector) || '';
      if (addr || (typeof a.x === 'number' && typeof a.y === 'number')) {
        if (addr) row = (await target('grab', a))!.row;
        else {
          let m = loadMemo(); if (!m || (Date.now() - m.at > 60_000 && m.level === 'windows')) { await doScan('grab', {}); m = loadMemo(); }
          if (!m) throw new VerbError('grab by point needs a scan first (scan, then grab)');
          const cands = m.rows.filter(r => r.w > 0 && r.h > 0 && Math.abs(a.x - r.cx) <= r.w / 2 && Math.abs(a.y - r.cy) <= r.h / 2).sort((p, q) => p.w * p.h - q.w * q.h);
          row = cands[0]; if (!row) throw new VerbError(`no scanned element contains [${a.x},${a.y}] (scan the window first)`);
        }
      } else throw new VerbError('grab needs selector / ref (the address from scan) or x and y');
      const g = await grabRow('grab', row!);
      if (detail === 'quick') return ok(JSON.stringify({ ref: g.ref, name: g.name, value: g.value, ...(g.value_note ? { value_note: g.value_note } : {}) }));
      const o: Record<string, unknown> = { ref: g.ref, role: g.role, name: g.name, ...(g.value !== undefined ? { value: g.value } : {}), ...(g.value_note ? { value_note: g.value_note } : {}), ...(g.app ? { app: g.app } : {}), ...(g.enabled === false ? { enabled: false } : {}), ...(g.focused ? { focused: true } : {}), at: g.at, size: g.size };
      if (detail === 'full') Object.assign(o, { description: g.description, help: g.help, children: g.children, id: g.id, sub: g.sub });
      return ok(JSON.stringify(o));
    },
    async click(a) {
      const t = await target('click', a, true);
      if (!t) throw new VerbError('click needs a target');
      const n = Math.max(1, Math.min(3, Math.floor(a.clickCount ?? 1))); const b = (a.button ?? 'left') as 'left' | 'right' | 'middle';
      const action = n === 2 ? 'double_click' : n === 3 ? 'triple_click' : b === 'right' ? 'right_click' : b === 'middle' ? 'middle_click' : 'left_click';
      const r = await h('click', { action, coordinate: [t.x, t.y], ...(t.bind ? { _bind: t.bind } : {}) }); acted = true;
      await markFront();
      return ok(`${n > 1 ? `${n}x ` : ''}${b === 'left' ? '' : `${b} `}clicked ${t.label} at [${t.x},${t.y}]${await afterWait('click', a.waitFor)}`);
    },
    async type(a) {
      const t = await target('type', a);
      if (t) await clickTarget('type', t);
      const gate = await keysGate('type', a, t, String(a.text).length);
      if (a.clear === true) await guarded('type', { action: 'key', text: platformKeys().selectAll });
      const r = await guarded('type', { action: 'type', text: String(a.text), ...(a.pressEnter ? { press_enter: true } : {}) });
      await afterSend('type', gate);
      return ok(`${r.text.replace(/ — the tool cannot see.*$/, '')}${t ? ` into ${t.label}` : ''}${await afterWait('type', a.waitFor)}`);
    },
    async paste(a) {
      if (/^x11/i.test(bname()) && CAPABILITY_TABLE.x11.paste === 'no') return fail('paste: not available on Linux X11 yet (the backend has no clipboard path); use type');   // follows the capability table: it starts working when that row says so
      const t = await target('paste', a);
      if (t) await clickTarget('paste', t);
      const gate = await keysGate('paste', a, t, String(a.text).length);
      const r = await guarded('paste', { action: 'type', text: String(a.text), type_via: 'paste', ...(a.pressEnter ? { press_enter: true } : {}) });
      await afterSend('paste', gate);
      return ok(`${r.text.replace(/ — the tool cannot see.*$/, '')}${t ? ` into ${t.label}` : ''}`);
    },
    async keypress(a) {
      const combo = webKeyToCombo(String(a.key), a.modifiers, platformKeys().mac);
      const t = await target('keypress', a);
      if (t) await clickTarget('keypress', t);
      const gate = await keysGate('keypress', a, t);
      const r = await guarded('keypress', { action: 'key', text: combo });
      await afterSend('keypress', gate);
      return ok(`${r.text}${await afterWait('keypress', a.waitFor)}`);
    },
    async scroll(a) {
      let t = await target('scroll', a); let at: [number, number] | null = t ? [t.x, t.y] : null;
      if (!t) await keysGate('scroll', a, null);   // no address: the wheel turns at the centre of the front window, so the front window must be the one you scanned (or named with app)
      if (!at) { const f = json<{ rect: { x: number; y: number; w: number; h: number } | null }>((await h('scroll', { action: 'verb_front' })).text); if (f.rect) at = [f.rect.x + Math.round(f.rect.w / 2), f.rect.y + Math.round(f.rect.h / 2)]; }
      const n = wheelNotches(a.amount);
      const r = await h('scroll', { action: 'scroll', ...(at ? { coordinate: at } : {}), scroll_direction: a.direction, scroll_amount: n, ...(t?.bind ? { _bind: t.bind } : {}) });
      return ok(`scrolled ${a.direction} ${n} notch${n > 1 ? 'es' : ''} (~${n * 100} px)${at ? ` at [${at[0]},${at[1]}]` : ' at the pointer'}${t ? ` (${t.label})` : ''}${await afterWait('scroll', a.waitFor)}`);
    },
    async hover(a) {
      const t = await target('hover', a); if (!t) throw new VerbError('hover needs a target');
      const r = await h('hover', { action: 'mouse_move', coordinate: [t.x, t.y], ...(t.bind ? { _bind: t.bind } : {}) });
      return ok(`hovering ${t.label} at [${t.x},${t.y}]${await afterWait('hover', a.waitFor)}`);
    },
    async screenshot(a) {
      const t = await target('screenshot', a); const sz = await screenSize('screenshot');
      let region: number[] | undefined; let basis = sz.w;
      if (t?.row) { const r = t.row; const x1 = Math.max(0, Math.round(r.cx - r.w / 2)), y1 = Math.max(0, Math.round(r.cy - r.h / 2)), x2 = Math.min(sz.w, Math.round(r.cx + r.w / 2)), y2 = Math.min(sz.h, Math.round(r.cy + r.h / 2));
        if (x2 - x1 < 4 || y2 - y1 < 4) throw new VerbError(`${t.label} has no visible rectangle to capture`); region = [x1, y1, x2, y2]; basis = x2 - x1; }
      const full = region ? { w: region[2] - region[0], h: region[3] - region[1] } : sz;
      const want = typeof a.width === 'number' && a.width > 0 ? a.width / full.w : typeof a.height === 'number' && a.height > 0 ? a.height / full.h : 1; void basis;
      const r = await h('screenshot', { action: 'shot', scale: Math.max(0.1, Math.min(2, want)), ...(region ? { region } : {}) });
      return { content: r.parts as Part[] };
    },
    async list_shortcuts(a) {
      const plat: HotkeyPlatform = isMac(bname()) ? 'mac' : 'win'; const q = typeof a.query === 'string' ? a.query.toLowerCase() : '';
      const rows = Object.entries(HOTKEYS).filter(([, v]) => v[plat]).map(([id, v]) => ({ id, key: v[plat] as string, ...(v.note ? { note: v.note.slice(0, 90) } : {}) }))
        .filter(r => !q || `${r.id} ${r.key} ${r.note ?? ''}`.toLowerCase().includes(q));
      return ok(`shortcuts (${plat === 'mac' ? 'macOS' : 'ctrl-based'} keys, ${rows.length}): ${JSON.stringify(rows.slice(0, 60))}${rows.length > 60 ? ` (+${rows.length - 60} more: add query)` : ''}`);
    },
    async run_shortcut(a) {
      const t = await target('run_shortcut', a); if (t) await clickTarget('run_shortcut', t);
      const gate = await keysGate('run_shortcut', a, t);
      const n = Math.max(1, Math.min(10, Math.floor(a.repeat ?? 1))); let last = ''; const ex: string[] = [];
      for (let i = 0; i < n; i++) {
        const r = a.id ? await h('run_shortcut', { action: 'hotkey', name: String(a.id), platform: isMac(bname()) ? 'mac' : 'win' }) : await guarded('run_shortcut', { action: 'key', text: comboFromShortcut(String(a.shortcut), isMac(bname())) });
        last = r.text; ex.push(...r.extra);
      }
      await afterSend('run_shortcut', gate);
      return ok(`${last}${n > 1 ? ` x${n}` : ''}`);
    },
    async execute(a) {
      const names = String(a.command).split('|').map(s => s.trim()).filter(Boolean).slice(0, 5); if (!names.length) throw new VerbError('execute needs an application name');
      const out: string[] = [];
      for (const name of names) {
        const w = json<any>((await h('execute', { action: 'verb_workspace' })).text); const n = name.toLowerCase();
        const hit = (w.windows as any[]).find(x => String(x.app).toLowerCase() === n) ?? (w.windows as any[]).find(x => String(x.title).toLowerCase().includes(n));
        if (hit) { const id = hit.id ? String(hit.id) : null; const r = await h('execute', id ? { action: 'focus_window', window: id } : { action: 'focus_window', app: hit.app, title: hit.title }); out.push(`${name}: ${r.text}`); }
        else { const r = await h('execute', { action: 'launch', app: name }); out.push(`${name}: ${r.text} (its window shows in workspace once it opens)`); }
      }
      return ok(out.join('\n'));
    },
    async select() { return fail(VERB_BY_NAME.select.reason!); },
    async searchTools(a) {
      if (a.category && a.category !== 'desktop') return fail(`searchTools: one category exists, "desktop" (${VERBS.length} verbs)`);
      const q = typeof a.query === 'string' ? a.query.toLowerCase() : ''; const list = VERBS.filter(v => !q || `${v.name} ${v.summary}`.toLowerCase().includes(q));
      const detail = a.detail ?? 'descriptions';
      if (detail === 'names') return ok(list.map(v => v.name).join(', '));
      if (detail === 'schema') return ok(list.map(v => `${v.name}(${[...Object.entries(v.args).map(([k, s]) => `${k}${s.required ? '*' : ''}${s.cls === 'used' ? '' : `[${s.cls}]`}`), ...Object.keys(EXTENSION_ARGS[v.name] ?? {}).map(k => `${k}[extension]`)].join(', ')})`).join('\n'));
      return ok(list.map(v => `${v.name} — ${v.semantics === 'unsupported' ? 'NOT AVAILABLE: ' : ''}${v.summary}`).join('\n'));
    },
    async dispatch(a) { return call(String(a.tool), (a.args && typeof a.args === 'object' ? a.args : {}) as Record<string, any>); },
  };

  async function grabRow(verb: string, row: Row): Promise<any> {
    const m = loadMemo();
    const live = m?.level === 'windows' && row.id ? json<any>((await h(verb, { action: 'verb_grab', win_id: row.id, ref: row.ref })).text) : json<any>((await h(verb, { action: 'verb_grab', ref: row.ref })).text);
    return live;
  }

  /** Call a verb by name. Never throws: a refusal is an `isError` result with one line. The gate runs FIRST: a stopped agent is refused whatever it asked for (even a bad argument, even an unsupported verb). */
  async function call(name: string, args: Record<string, any> = {}): Promise<VerbResult> {
    extras = []; lastPre = null;
    try { await h(name, { action: 'verb_gate' }); } catch (e: any) { return fail(`${name}: ${e.message}`); }
    const chk = checkVerb(name, args);
    if (!chk.ok) return fail(`${name}: ${chk.reason}`);
    // state-bound: a caller that names the scan it addressed must still be on it. Refused before any native call; the refusal is audited (verb_refuse is a read action that always answers with the error).
    if (typeof args?.state_id === 'string' && args.state_id && ADDRESSED_VERBS.has(name)) {
      const cur = loadMemo()?.state_id ?? 'none';
      if (args.state_id !== cur) {
        const ref = typeof args.ref === 'string' && args.ref ? args.ref : typeof args.selector === 'string' && args.selector ? args.selector : 'this call';
        const why = `stale: ${ref} was given with state ${String(args.state_id).slice(0, 40)}, the current scan is ${cur}; scan again`;
        try { await h(name, { action: 'verb_refuse', reason: why, _bind: { ref, state_id: cur, state_id_given: String(args.state_id).slice(0, 40), win: null, x: 0, y: 0, acts: loadMemo()?.acts ?? 0 } }); } catch (e: any) { return fail(`${name}: ${e.message}`); }
        return fail(`${name}: ${why}`);
      }
    }
    let r: VerbResult;
    try { r = await handlers[name](args ?? {}); } catch (e: any) { r = fail(`${name}: ${String(e?.message ?? e).split('\n')[0]}`); }
    if (!r.isError && MUTATING_VERBS.has(name) && memo) { memo.acts = (memo.acts ?? 0) + 1; if (memoFile) saveMemo(memo); }
    if (lastPre && !r.isError) r.content = [...r.content, { type: 'text' as const, text: `preflight: ${JSON.stringify(lastPre)}` }];
    const own = r.content.filter(p => p.type === 'text').map(p => (p as { text: string }).text).join('\n');
    const more = [...new Set(extras)].filter(t => !own.includes(t));
    const add = [...(chk.notes.length && !r.isError ? [`note: ${chk.notes.join('; ')}`] : []), ...(more.length ? [more.join('\n').slice(0, 600)] : [])];
    if (add.length) r.content = [...r.content, ...add.map(t => ({ type: 'text' as const, text: t }))];
    return r;
  }
  return { call, check: checkVerb, specs: VERBS, table: parityTable };
}
export type Verbs = ReturnType<typeof createVerbs>;

// ── MCP registration ───────────────────────────────────────────────────────────────────────────────────────────────────────
const zodOf = (a: ArgSpec) => {
  let t: z.ZodTypeAny = a.t === 'string' ? (a.enum ? z.enum(a.enum as [string, ...string[]]) : z.string()) : a.t === 'number' ? z.number() : a.t === 'boolean' ? z.boolean()
    : a.t === 'array' ? z.array(z.any()) : a.t === 'object' ? z.record(z.string(), z.any()) : z.any();
  t = t.describe(`${a.cls === 'used' ? '' : `${a.cls.toUpperCase()}: `}${a.note ?? ''}`.trim());
  return a.required ? t : t.optional();
};
export const verbDescription = (v: VerbSpec) => `${v.summary}${v.difference ? ` DESKTOP DIFFERENCE: ${v.difference}.` : ''}${v.reason ? ` ${v.reason}.` : ''}`;
/** The env switch: NEXUS_DESKTOP_VERBS = 1 | true | on | yes. */
export const verbsEnabled = (env: Record<string, string | undefined> = process.env) => /^(1|true|on|yes)$/i.test((env.NEXUS_DESKTOP_VERBS ?? '').trim());
/** Register every verb as an MCP tool on `server`. Returns the Verbs object. */
export function registerVerbTools(server: any, host: VerbHost, home: string): Verbs {
  const verbs = createVerbs(host, { home });
  for (const v of VERBS) {
    // rc5: the schema lists the web arguments AND the extensions (state_id, app, ref): a key the schema does not declare is dropped before the handler runs by the current SDK / zod (a fresh install; rc4 passed with the older tree here)
    const shape = Object.fromEntries(Object.entries(declaredArgs(v.name)).map(([k, a]) => [k, zodOf(a)]));
    const reg = server.tool(v.name, `${verbDescription(v)}${ADDRESSED_VERBS.has(v.name) ? STATE_ID_DESCRIPTION : ''}${KEY_VERBS.has(v.name) ? APP_DESCRIPTION : ''}`, shape, async (args: any) => verbs.call(v.name, args ?? {}));
    // Undeclared keys (not read by any handler) are kept only where the SDK's object is a zod 3 one: SDK 1.32 builds the schema with zod v4-mini, an object with no passthrough(), so there they are dropped. Nothing depends on it:
    // every key a handler reads is declared above (VERB_READS, checked by test/verbs-parity.mjs); this was the rc4 trap (the extensions were NOT declared and this line was the only reason they arrived, on the older SDK only).
    try { if (reg?.inputSchema?.passthrough) reg.inputSchema = reg.inputSchema.passthrough(); } catch { /* strict schema: unknown arguments are dropped */ }
  }
  return verbs;
}

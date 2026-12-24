// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
// native-core-protocol.ts — the PURE parts of the native core backend (0.16, experimental, off by default): the line protocol of the Nexus desktop core's local socket, where its socket is,
// how its rows become the tool's types, the key names, the screen capture conversion and the capability table. No socket and no file access here (backends/native-core.ts has those).
//
// THE PROTOCOL. One JSON object per line in both directions.
//   request   {"v":1,"id":<n>,"op":"<op>","token":"<caller token>","args":{...}}          `hello` needs no token
//   response  {"v":1,"id":<n>,"ok":true,"result":{...}}  or  {"v":1,"id":<n>,"ok":false,"error":{"code":"...","message":"...","data":{...}}}
// Ops used here: hello, roster (read the windows), tree (read one window's elements), act (args = {verb, args}: every other verb). A desktop verb answers {intent, result, preflight}.
// A request the core refuses, or has not done yet (`needs_approval`), is ok:false with a code: it is never a success.
import { deflateSync } from 'node:zlib';
import type { Cap, Capability, PixelRegion } from '../backend.js';
import type { AxEl, DeskWin, StackWin } from '../observe.js';

export const NATIVE_CORE_PROTOCOL_VERSION = 1;
/** The longest request line the core reads (bytes, without the newline). */
export const CORE_MAX_REQUEST = 64 * 1024;
/** The longest reply line this client keeps (a whole-screen capture travels in one line). */
export const CORE_MAX_REPLY = 128 * 1024 * 1024;
export const CORE_DEFAULT_TIMEOUT_MS = 5000;
/** The longest unix socket path the core binds. */
export const CORE_MAX_SOCKET_PATH = 103;

export type CoreOp = 'hello' | 'roster' | 'tree' | 'act';
export type CoreRequest = { v: number; id: number; op: CoreOp; token?: string; args: Record<string, unknown> };
export type CoreError = { code: string; message: string; data?: Record<string, unknown> };
export type CoreReply = { v: number; id: number | string | null; ok: true; result: any } | { v: number; id: number | string | null; ok: false; error: CoreError };

export const START_HINT = 'Start the core with "nexus-core-gate serve --data <dir>" (it prints "socket <path>"), make a caller token for that data folder while it is stopped ("nexus-core-gate token create --data <dir> --label <name> --scope observe --scope capture ..."), '
  + 'write the token into a file only you can read (mode 0600), then set NEXUS_DESKTOP_CORE_SOCKET=<path> (or NEXUS_DESKTOP_CORE_DATA=<dir>) and NEXUS_DESKTOP_CORE_TOKEN_FILE=<file>. '
  + 'Unset NEXUS_DESKTOP_CORE to use the built-in backend instead; it is never used in the core\'s place on its own.';

export function encodeCoreRequest(req: CoreRequest): string {
  const line = JSON.stringify(req);
  const bytes = Buffer.byteLength(line, 'utf8');
  if (bytes > CORE_MAX_REQUEST) throw new Error(`the request is ${bytes} bytes; the desktop core reads at most ${CORE_MAX_REQUEST}. Nothing was sent. Send less text in one call.`);
  return line + '\n';
}

/** A reply line -> object, or null when it is not a reply of this protocol's shape. */
export function parseCoreReply(line: string): CoreReply | null {
  let o: any; try { o = JSON.parse(line); } catch { return null; }
  if (!o || typeof o !== 'object' || typeof o.ok !== 'boolean') return null;
  if (o.ok === false && (!o.error || typeof o.error.code !== 'string')) return null;
  return o as CoreReply;
}

/** Splits a byte stream into lines: a line may arrive in pieces, several lines may arrive in one read. Only new bytes are searched (a capture reply is many megabytes). */
export class LineSplitter {
  private parts: Buffer[] = []; private size = 0;
  constructor(private max = CORE_MAX_REPLY) {}
  push(chunk: Buffer): string[] {
    const lines: string[] = [];
    let from = 0;
    for (let nl = chunk.indexOf(10, from); nl !== -1; nl = chunk.indexOf(10, from)) {
      this.parts.push(chunk.subarray(from, nl));
      const line = Buffer.concat(this.parts).toString('utf8');
      this.parts = []; this.size = 0; from = nl + 1;
      if (line.trim()) lines.push(line);
    }
    if (from < chunk.length) { this.parts.push(chunk.subarray(from)); this.size += chunk.length - from; }
    if (this.size > this.max) { this.parts = []; this.size = 0; throw new Error(`a reply of the desktop core is longer than ${this.max} bytes`); }
    return lines;
  }
}

/** The core refused (or did not do) a request. `code` is the core's reason code; the message carries the core's words. */
export class CoreRefusal extends Error {
  constructor(message: string, readonly code: string, readonly data?: Record<string, unknown>) { super(message); this.name = 'CoreRefusal'; }
}
export function refusalOf(what: string, e: CoreError): CoreRefusal {
  let tail = '';
  if (e.code === 'needs_approval') tail = ` (approval ${String(e.data?.approval ?? '?')}: a person with the core's owner token decides; this backend cannot approve, and the call was not done. A caller token with a standing grant for this verb runs it without asking.)`;
  else if (e.code === 'scope') tail = ' (the scopes of a token are chosen when it is made)';
  const msg = String(e.message ?? '').trim();
  return new CoreRefusal(`the desktop core refused ${what} (${e.code}): ${msg}${tail}`, e.code, e.data);
}

// ── where the socket is ────────────────────────────────────────────────────────────────────────────────────────────────────
/** FNV-1a, 64 bit, 16 hex digits: how the core names the short runtime folder of a data folder. */
export function fnv1a64(bytes: Uint8Array): string {
  let h = 0xcbf29ce484222325n;
  for (const b of bytes) { h ^= BigInt(b); h = BigInt.asUintN(64, h * 0x100000001b3n); }
  return h.toString(16).padStart(16, '0');
}
/** The core's socket for a data folder (give the CANONICAL path): `<data>/run/core.sock`, or `/tmp/nxc-<uid>/<hash>/core.sock` when that path is too long for a unix socket. */
export function coreSocketForData(canonicalData: string, uid: number): string {
  const preferred = `${canonicalData.replace(/\/+$/, '')}/run/core.sock`;
  if (Buffer.byteLength(preferred, 'utf8') <= CORE_MAX_SOCKET_PATH) return preferred;
  return `/tmp/nxc-${uid}/${fnv1a64(Buffer.from(canonicalData, 'utf8'))}/core.sock`;
}

// ── ids and rows ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A core window id is `<kind>:<number>` (`x11:62914561`, `cg:1234`). The tool tags ids itself, so it gets the number, at least four digits (the window list reads shorter strings as application names). */
export function localWindowId(coreId: string): string { const m = /^[a-z][a-z0-9]*:(\d+)$/.exec(coreId); return m ? m[1].padStart(4, '0') : coreId; }

export type CoreWindow = { id: string; app: string; title: string | null; pid: number | null; at: [number, number]; size: [number, number]; layer: number; focused: boolean; minimized: boolean; own: boolean; ambiguous: boolean };
export type CoreRoster = { displays: Array<{ x: number; y: number; w: number; h: number }>; front: string | null; count: number; windows: CoreWindow[] };
const clean = (s: unknown) => String(s ?? '').replace(/[\t\r\n]+/g, ' ');

export const toDeskWin = (w: CoreWindow): DeskWin => ({ id: localWindowId(w.id), app: w.app, title: w.title ?? '', ...(w.pid ? { pid: w.pid } : {}), x: w.at[0], y: w.at[1], w: w.size[0], h: w.size[1], ...(w.minimized ? { min: true } : {}) });
/** `layers` = the platform has window levels (macOS); elsewhere the field is left out, as the built-in backends do. */
export const toStackWin = (w: CoreWindow, layers: boolean): StackWin => ({ id: localWindowId(w.id), app: w.app, ...(w.pid ? { pid: w.pid } : {}), title: w.title ?? '', x: w.at[0], y: w.at[1], w: w.size[0], h: w.size[1], ...(w.minimized ? { min: true } : {}), ...(layers ? { layer: w.layer } : {}) });
/** The `windows` text: id, title, frame, application; tab separated, one window a line. */
export const windowsText = (r: CoreRoster): string => r.windows.map(w => `${localWindowId(w.id)}\t${clean(w.title)}\t${w.at[0]},${w.at[1]} ${w.size[0]}x${w.size[1]}\t${clean(w.app)}`).join('\n') || '(no visible windows)';

export type CoreElement = { ref: string; id: string; role: string; name: string | null; value?: string | null; hidden?: string; at?: [number, number]; size?: [number, number]; focused?: boolean };
/** A core element row -> the tool's row. A secure field has no value here (the core never sends it) and is marked as one. */
export function coreAxEl(row: CoreElement, path: number[]): AxEl {
  const secure = typeof row.hidden === 'string';
  const [cx, cy] = row.at ?? [0, 0], [w, h] = row.size ?? [0, 0];
  const role = String(row.role ?? 'Unknown');
  return { p: path, r: role.startsWith('AX') ? role : `AX${role}`, ...(secure ? { sr: 'AXSecureTextField' } : {}), t: String(row.name ?? ''), d: '', v: secure ? '' : String(row.value ?? ''),
    x: cx - Math.floor(w / 2), y: cy - Math.floor(h / 2), w, h, e: true, ...(row.focused ? { f: true } : {}) };
}

// ── keys ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const MODS: Record<string, string> = { ctrl: 'ctrl', control: 'ctrl', shift: 'shift', alt: 'alt', option: 'alt', opt: 'alt', cmd: 'meta', command: 'meta', meta: 'meta', super: 'meta', win: 'meta', windows: 'meta' };
const NAMED: Record<string, string> = { return: 'Enter', enter: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape', backspace: 'Backspace', delete: 'Delete', del: 'Delete', up: 'ArrowUp', arrowup: 'ArrowUp', down: 'ArrowDown', arrowdown: 'ArrowDown',
  left: 'ArrowLeft', arrowleft: 'ArrowLeft', right: 'ArrowRight', arrowright: 'ArrowRight', home: 'Home', end: 'End', page_up: 'PageUp', pageup: 'PageUp', prior: 'PageUp', page_down: 'PageDown', pagedown: 'PageDown', next: 'PageDown', insert: 'Insert',
  space: ' ' };   // a space is sent as the CHARACTER, so the core's rule for secure fields applies to it as to any character
for (let i = 1; i <= 12; i++) NAMED[`f${i}`] = `F${i}`;
/** "ctrl+shift+Tab" -> {key, modifiers}. Only single characters and the names above are sent: a name the core cannot classify is not passed on. */
export function coreKey(combo: string): { key: string; modifiers: string[] } {
  const parts = combo.trim().split('+').map(s => s.trim());
  if (parts.length > 1 && parts[parts.length - 1] === '' && parts[parts.length - 2] === '') { parts.pop(); parts[parts.length - 1] = '+'; }
  const raw = parts.pop() ?? '';
  const modifiers: string[] = [];
  for (const w of parts) { const m = MODS[w.toLowerCase()]; if (!m) throw new Error(`"${w}" in "${combo}" is not a modifier (ctrl, shift, alt, cmd)`); if (!modifiers.includes(m)) modifiers.push(m); }
  const key = [...raw].length === 1 ? raw : NAMED[raw.toLowerCase()];
  if (!key) throw new Error(`the key "${raw}" is not available on the native core backend (a single character, Return, Tab, Escape, arrows, Page_Up, Page_Down, Home, End, F1 to F12, space, BackSpace, Delete)`);
  return { key, modifiers };
}

// ── screen capture: raw pixels -> PNG ──────────────────────────────────────────────────────────────────────────────────────
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Buffer): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out;
}
/** 32 bits a pixel, blue first (`raw_bgrx`), `sw`×`sh` -> an RGB PNG of `w`×`h`, of the whole image or of `region` [x1, y1, x2, y2] (source pixels). Shrinking averages, enlarging repeats. */
export function pngFromBgrx(src: Buffer, sw: number, sh: number, w: number, h: number, region?: PixelRegion): Buffer {
  if (src.length !== sw * sh * 4) throw new Error(`the capture of the desktop core is ${src.length} bytes, not ${sw}x${sh} at 4 bytes a pixel`);
  const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, Math.round(v)));
  const [x1, y1, x2, y2] = region ? [clamp(region[0], sw), clamp(region[1], sh), clamp(region[2], sw), clamp(region[3], sh)] : [0, 0, sw, sh];
  const cw = x2 - x1, ch = y2 - y1;
  if (cw < 1 || ch < 1 || !(w >= 1 && h >= 1)) throw new Error('the capture region is empty');
  const W = Math.round(w), H = Math.round(h);
  const spans = (n: number, from: number, len: number) => Array.from({ length: n }, (_, i) => { const a = from + Math.floor((i * len) / n); return [a, Math.max(a + 1, from + Math.floor(((i + 1) * len) / n))] as const; });
  const xs = spans(W, x1, cw), ys = spans(H, y1, ch);
  const raw = Buffer.alloc(H * (1 + W * 3));
  let o = 0;
  for (let j = 0; j < H; j++) {
    raw[o++] = 0;   // filter: none
    const [ya, yb] = ys[j];
    for (let i = 0; i < W; i++) {
      const [xa, xb] = xs[i];
      let r = 0, g = 0, b = 0;
      for (let y = ya; y < yb; y++) for (let p = (y * sw + xa) * 4, end = (y * sw + xb) * 4; p < end; p += 4) { b += src[p]; g += src[p + 1]; r += src[p + 2]; }
      const n = (xb - xa) * (yb - ya);
      raw[o++] = Math.round(r / n); raw[o++] = Math.round(g / n); raw[o++] = Math.round(b / n);
    }
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}

// ── capability table of THIS backend (by the platform the core runs on). 'yes' = run against the real core; 'untested' = implemented, never run against it on that system; 'no' = the core does not offer it. ──
export const NATIVE_CORE_CAPABILITIES: Record<'macos' | 'x11', Record<Capability, Cap>> = {
  // Linux: the core reads the X display only. It has no act side there and reads no element tree.
  x11:   { capture: 'yes', cheap_hash: 'no', front_sig: 'yes', input_mouse: 'no', input_keys: 'no', type_unicode: 'no', paste: 'no', scroll: 'no', drag: 'no', windows_list: 'yes', window_focus: 'no', state_snapshot: 'yes', element_scan: 'no', element_press: 'no', element_set_value: 'no', menu_by_name: 'no', region_capture: 'yes', system_dialog_detect: 'no', dpi_aware: 'no', window_stack: 'yes' },
  // macOS: a default build of the core reads windows and elements only: no capture, no input.
  macos: { capture: 'no', cheap_hash: 'no', front_sig: 'untested', input_mouse: 'no', input_keys: 'no', type_unicode: 'no', paste: 'no', scroll: 'no', drag: 'no', windows_list: 'untested', window_focus: 'no', state_snapshot: 'untested', element_scan: 'untested', element_press: 'no', element_set_value: 'no', menu_by_name: 'no', region_capture: 'no', system_dialog_detect: 'no', dpi_aware: 'untested', window_stack: 'untested' },
};

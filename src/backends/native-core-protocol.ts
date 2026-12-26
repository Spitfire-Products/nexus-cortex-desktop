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
import { own } from '../own.js';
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
/** One sentence a model can act on, per reason code of the core. */
export const CORE_REASONS: Record<string, string> = {
  stopped: "the core's stop switch is on: stop this task and tell the user, only they can lift it",
  bad_token: 'the core does not accept the token: do not retry, tell the user a new caller token is needed',
  revoked: 'the token was revoked: stop and tell the user',
  expired: 'the token has expired: do not retry, tell the user',
  wrong_class: 'this is an owner token and a caller token is needed: tell the user',
  not_owner: 'only the owner of the core may do this',
  unknown_verb: 'the core does not know this request: the core or this package needs an update',
  unsupported: 'the core cannot do this: find another way',
  scope: 'the token has no permission for this kind of call: do not retry, tell the user',
  no_platform: 'the core cannot reach the desktop: tell the user',
  no_act_side: 'this core only reads on this system: nothing can be clicked or typed through it',
  bad_args: 'the request was not accepted as written: correct the arguments, nothing was done',
  runaway: 'the same call was repeated too often: stop repeating it and scan the window to see what it already did',
  no_scan: 'scan the window first, then use a ref from that scan',
  stale: 'the window or element changed since the scan: scan again',
  no_target: 'there is no target: scan the window you mean and act on a ref from it',
  app_scope: 'this token may not use that application: do not retry',
  window_scope: 'this token may not use that window: do not retry',
  launch_not_allowed: "that application is not on the core's launch list: do not retry",
  act_not_allowed: 'that application is not on the act list, so nothing may be done in it: do not retry',
  act_never_listed: 'this application may not be driven: stop, do not retry (three such refusals in a minute revoke the token)',
  secure_field: 'that is a password or other secure field and an agent never types there: ask the user to do it',
  focus_unknown: 'the keyboard focus cannot be read: scan the window and address the field by its ref',
  focus_changed: 'the focus moved while typing, so part of the text may be in the field: read it before doing anything else',
  not_front: "the target's window is not in front: focus it, scan it, then try again",
  covered: 'a sheet, dialog or other window is on top: scan that window (the windows action lists it), deal with it, then scan this one again',
  uncertain: 'an earlier call of this kind has an unknown outcome: read again (scan) before repeating, do not retry blindly',
  needs_approval: 'the owner of the core must approve this call: it was not done',
  approval_pending: 'the owner has not decided yet: it was not done, wait',
  approval_denied: 'the owner said no: do not retry',
  approval_expired: 'the approval expired: it was not done, asking again starts a new one',
  approval_used: 'the approval was already used (one approval, one call): it was not done',
  approval_mismatch: 'the call or the screen differs from what was approved: it was not done',
  approval_unknown: 'there is no such approval: it was not done',
  too_many_pending: 'too many approvals are waiting for the owner: wait',
  log_failed: 'the core could not write its log, so nothing was done: tell the user',
  platform_error: 'the system refused or failed the call: scan again before repeating',
  internal: 'the core failed internally: scan again before repeating',
  bad_request: 'the core did not understand the request: the core or this package needs an update',
  too_large: 'the request is too long: send less text in one call',
  busy: 'the core has too many connections: try again shortly',
};
export const CORE_UNKNOWN_OUTCOME = 'the outcome is UNKNOWN: read again before repeating, do not retry blindly';
export const CORE_WORDS_DROPPED = "(the core's own words were dropped: they could not be made safe)";
const NOT_RETRYABLE = 'the core refused and nothing says it may be retried';
/** The sentence for a reason code. The code is the core's word: only a code of the table itself has one (`constructor` and the like are names every object inherits). */
export const coreReason = (code: string): string | undefined => own(CORE_REASONS, code);
/** `what` = the verb or read that was refused. The reason code comes FIRST, then one sentence, then the core's own words. A screen capture refusal is passed on as the core words it.
 *  `clean` is applied to the CORE's words only (they may repeat the request), never to the code or the sentence.
 *  If anything here fails, the refusal is the code and its sentence alone: the failure's own message can quote the request, so it is neither kept nor passed on. */
export function refusalOf(what: string, e: CoreError, clean: (words: string) => string = (s) => s): CoreRefusal {
  const code = codeOf(e, clean);
  try { return wordedRefusal(what, code, e, clean); } catch { return wordlessRefusal(what, code, e); }
}
/** The reason code as it may be shown and logged. One that is not made of the code characters is not repeated at all (it could be a token or the request); one this client does not know is
 *  cleaned like the core's words, and dropped when that changes it. */
function codeOf(e: CoreError, clean: (words: string) => string): string {
  try {
    const code = String(e.code);
    if (!/^[a-z0-9_]{1,40}$/i.test(code)) return 'unknown';
    return Object.hasOwn(CORE_REASONS, code) || code === 'no_result' || clean(code) === code ? code : 'unknown';
  } catch { return 'unknown'; }
}
/** The longest message of the core this client reads. The rest is cut off BEFORE the words are cleaned: a message of megabytes must not cost seconds. */
export const CORE_MAX_WORDS = 4000;
/** `clean` over at most `max` characters of a text of the core. A cut can go through a repeated token or text, and a part of one is not found by `clean`: a token is at most 256 characters,
 *  so that many are dropped from the end of what was cleaned (unless it ends in a replacement, after which nothing of the cut can be left). */
export function boundedClean(raw: string, max: number, clean: (words: string) => string): string {
  if (raw.length <= max) return clean(raw);
  if (clean('') === '<text>') return '<text>';   // the request's text is too long to be searched for: whatever the core says is replaced whole
  let out = clean(raw.slice(0, max + 256));
  if (!/<(text|token)>$/.test(out)) out = out.slice(0, -256);
  return `${out.slice(0, max)}... (cut at ${max.toLocaleString('en-US')} of ${raw.length.toLocaleString('en-US')} characters)`;
}
function wordlessRefusal(what: string, code: string, e: CoreError): CoreRefusal {
  let kind = '', raw = '';
  try { kind = String(e.data?.kind ?? '').toLowerCase(); } catch { /* not readable */ }
  try { raw = String(e.message ?? ''); } catch { /* not readable */ }
  const unknown = code !== 'uncertain' && (kind === 'uncertain' || kind === 'timeout' || /outcome is unknown/i.test(raw));
  const head = unknown ? `the desktop core could not say whether ${what} was done (${code})` : `the desktop core refused ${what} (${code})`;
  return new CoreRefusal(`${code}: ${unknown ? CORE_UNKNOWN_OUTCOME : coreReason(code) ?? NOT_RETRYABLE} — ${head} ${CORE_WORDS_DROPPED}`, code);
}
function wordedRefusal(what: string, code: string, e: CoreError, clean: (words: string) => string): CoreRefusal {
  const raw = String(e.message ?? '').trim();
  const msg = boundedClean(raw, CORE_MAX_WORDS, clean);
  const kind = String(e.data?.kind ?? '').toLowerCase();
  const unknown = code !== 'uncertain' && (kind === 'uncertain' || kind === 'timeout' || /outcome is unknown/i.test(raw));
  const head = unknown ? `the desktop core could not say whether ${what} was done (${code})` : `the desktop core refused ${what} (${code})`;
  let tail = '';
  if (code === 'needs_approval') tail = ` (approval ${boundedClean(String(e.data?.approval ?? '?'), 200, clean)}: a person with the core's owner token decides; this backend cannot approve, and the call was not done. A caller token with a standing grant for this verb runs it without asking.)`;
  else if (code === 'scope') tail = ' (the scopes of a token are chosen when it is made)';
  if (what === 'screenshot') return new CoreRefusal(`${head}: ${msg}${tail}`, code, e.data);
  const say = unknown ? CORE_UNKNOWN_OUTCOME : coreReason(code) ?? NOT_RETRYABLE;
  return new CoreRefusal(`${code}: ${say} — ${head}: ${msg}${tail}`, code, e.data);
}
/** `ok: true` with nothing in it (a core that does not keep the protocol): neither done nor failed. */
export function noResult(what: string, act?: boolean): CoreRefusal {
  return new CoreRefusal(`no_result: the core said ok and gave no result: the outcome is unknown; read again before repeating, do not retry blindly (${what})${act ? '. The act may or may not have happened: scan before repeating.' : ''}`, 'no_result');
}

/** A request text longer than this is not searched for piece by piece: the core's words are replaced whole. */
export const SCRUB_MAX_TEXT = 100_000;
const WORD_CHAR = /[\p{L}\p{N}_]/u;
/** Lower case, one code point at a time and only where that keeps the length, so that a place in the folded string is the same place in the original. */
function fold(s: string): string {
  if (!/[^\x00-\x7f]/.test(s)) return s.toLowerCase();
  let out = '';
  for (const c of s) { const both = c.toUpperCase().toLowerCase(), low = c.toLowerCase(); out += both.length === c.length ? both : low.length === c.length ? low : c; }
  return out;
}
/** Is a letter, digit or _ the whole code point that ends at `end` / starts at `start`? */
const wordEndsAt = (s: string, end: number) => end > 0 && WORD_CHAR.test(String.fromCodePoint(s.codePointAt(end > 1 && s.codePointAt(end - 2)! > 0xffff ? end - 2 : end - 1)!));
const wordStartsAt = (s: string, start: number) => start < s.length && WORD_CHAR.test(String.fromCodePoint(s.codePointAt(start)!));
/** Every occurrence of `needle` (already folded) in `s`, whatever its case. Plain string work: no length of `needle` can make it throw. `alone` = only where no letter or digit touches it. */
function replaceFolded(s: string, needle: string, alone: boolean): string {
  const hay = fold(s);
  let res = '', done = 0, at = 0;
  for (let i = hay.indexOf(needle, at); i !== -1; i = hay.indexOf(needle, at)) {
    const end = i + needle.length;
    if (alone && (wordEndsAt(s, i) || wordStartsAt(s, end))) { at = i + 1; continue; }
    res += s.slice(done, i) + '<text>'; done = at = end;
  }
  return res + s.slice(done);
}
/** A cut echo (a piece of the text, not the whole) is replaced from this many characters when it is the START or the END of the text: a core that cuts a message shows a prefix or a suffix. */
export const SCRUB_MIN_END_PIECE = 6;
/** A cut echo is replaced from this many characters wherever in the text it comes from. */
export const SCRUB_MIN_PIECE = 12;
/** Replaces the text a request carried wherever a message of the core repeats it, in any case: whole (raw or as JSON writes it), pieces of 12 characters or more from anywhere in it, and pieces of
 *  6 to 11 characters that are its beginning or its end. Shorter pieces and short pieces from the middle stay: replacing them would take the core's own words apart.
 *  No regular expression is built from the text (a long one makes the constructor throw, with the text in the error). */
export function scrubText(message: string, texts: readonly string[]): string {
  let out = message;
  for (const t of texts) {
    if (!t) continue;
    if (t.length > SCRUB_MAX_TEXT) return '<text>';
    const forms = [...new Set([t, JSON.stringify(t).slice(1, -1), t.trim()])].filter(Boolean).sort((a, b) => b.length - a.length);
    // an echo in another case can have another length (U+0130, ß): those spellings are looked for too
    const spellings = (f: string) => [...new Set([fold(f), fold(f.toLowerCase()), fold(f.toUpperCase())])];
    const needles = [...new Set(forms.flatMap(spellings))].sort((a, b) => b.length - a.length);
    // a very short text is replaced where it stands alone only, so that it does not take the core's words apart
    for (const n of needles) out = replaceFolded(out, n, n.length < 6);
    const N = SCRUB_MIN_PIECE;
    for (const f of forms) {
      if (f.length <= N) continue;
      const grams = new Set<string>(); for (const s of spellings(f)) for (let i = 0; i + N <= s.length; i++) grams.add(s.slice(i, i + N));
      const hay = fold(out);   // the same places as in `out`
      let res = '', i = 0;
      while (i < out.length) {
        if (!grams.has(hay.slice(i, i + N))) { res += out[i++]; continue; }
        let j = i + N; while (j < out.length && grams.has(hay.slice(j - N + 1, j + 1))) j++;
        res += '<text>'; i = j;
      }
      out = res;
    }
    // the beginning and the end of the text, longest first, so that a cut echo is replaced in one piece
    for (let len = N - 1; len >= SCRUB_MIN_END_PIECE; len--) {
      const ends = new Set(forms.filter(f => f.length > len).flatMap(f => [f.slice(0, len), f.slice(-len)]).filter(p => p.trim()).flatMap(spellings));
      for (const n of ends) out = replaceFolded(out, n, false);
    }
  }
  return out;
}

// ── capture ids ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The ids a core that records its work may be given with a `tree` or `act` call. Never a task sentence: there is no argument for one here. */
export type CaptureIds = { run?: unknown; task_id?: unknown; step?: unknown };
export const captureRunOk = (v: unknown): v is string => typeof v === 'string' && /^(?!\.)[A-Za-z0-9._-]{1,40}$/.test(v);
export const captureTaskOk = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(v);
export const captureStepOk = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1_000_000;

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

export type CoreElement = { ref: string; id: string; role: string; name: string | null; value?: string | null; value_truncated?: boolean; value_chars?: number; hidden?: string; at?: [number, number]; size?: [number, number]; focused?: boolean; states?: unknown };
/** The core sends `states` as {enabled, checked, selected, expanded}, each true, false or null (a list of words is read too). -> bare lower-case words: what differs from an ordinary element.
 *  Anything that is not a word is left out. A core that sends none gives no words, and every element counts as enabled. */
function stateWords(raw: unknown): string[] {
  let words: unknown[] = [];
  if (Array.isArray(raw)) words = raw;
  else if (raw && typeof raw === 'object') {
    words = Object.entries(raw).map(([name, v]) => {
      const k = name.toLowerCase();
      if (k === 'enabled') return v === false ? 'disabled' : null;
      if (v === true) return k;
      return v === false && k === 'checked' ? 'unchecked' : v === false && k === 'expanded' ? 'collapsed' : null;
    });
  }
  return words.filter((w): w is string => typeof w === 'string').map(w => w.toLowerCase()).filter(w => /^[a-z][a-z_-]{0,23}$/.test(w)).slice(0, 8);
}
/** A core element row -> the tool's row. A secure field has no value here (the core never sends it) and is marked as one. */
export function coreAxEl(row: CoreElement, path: number[]): AxEl {
  const secure = typeof row.hidden === 'string';
  const [cx, cy] = row.at ?? [0, 0], [w, h] = row.size ?? [0, 0];
  const role = String(row.role ?? 'Unknown').replace(/^AX/, '');   // the model reads roles without the macOS prefix
  const cut = !secure && row.value_truncated === true && typeof row.value_chars === 'number' ? row.value_chars : 0;
  const st = stateWords(row.states);
  return { p: path, ...(row.ref ? { ref: String(row.ref) } : {}), ...(row.id ? { cid: String(row.id) } : {}), r: role, ...(secure ? { sr: 'SecureTextField' } : {}), t: String(row.name ?? ''), d: '', v: secure ? '' : String(row.value ?? ''), ...(cut ? { vc: cut } : {}),
    x: cx - Math.floor(w / 2), y: cy - Math.floor(h / 2), w, h, e: !st.includes('disabled'), ...(row.focused || st.includes('focused') ? { f: true } : {}), ...(st.length ? { st } : {}) };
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
  for (const w of parts) { const m = own(MODS, w.toLowerCase()); if (!m) throw new Error(`"${w}" in "${combo}" is not a modifier (ctrl, shift, alt, cmd)`); if (!modifiers.includes(m)) modifiers.push(m); }
  const key = [...raw].length === 1 ? raw : own(NAMED, raw.toLowerCase());
  // the word is not repeated unless it is a function key: a caller may have put text here
  if (!key) throw new Error(`${/^f\d{1,3}$/i.test(raw) ? `the key "${raw}"` : `that is not a key name (${[...raw].length} characters); it`} is not available on the native core backend (a single character, Return, Tab, Escape, arrows, Page_Up, Page_Down, Home, End, F1 to F12, space, BackSpace, Delete). Text is sent with {action:"type", text} (or paste), not with key. Nothing was sent.`);
  return { key, modifiers };
}
/** A character that would be written into a field: a single character with no ctrl, alt or cmd. */
export const isPrintableKey = (k: { key: string; modifiers: string[] }) => [...k.key].length === 1 && !k.modifiers.some(m => m !== 'shift');
/** The `key` text of one call -> the keys to press. Two or more printable characters are text, and text is not sent as key presses. */
export function coreKeys(combo: string): Array<{ key: string; modifiers: string[] }> {
  const all = combo.trim().split(/\s+/).filter(Boolean).map(coreKey);
  const n = all.filter(isPrintableKey).length;
  if (n > 1) throw new Error(`key is for real keys (Return, Tab, arrows, ctrl+s); ${n} printable characters would each be a separate key press: send text with {action:"type", text} (or paste). Nothing was sent.`);
  return all;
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

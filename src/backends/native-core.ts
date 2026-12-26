// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Spitfire-Commercial
// Copyright (c) 2025-2026 Spitfire Products. See LICENSE and LICENSE-COMMERCIAL.md.
// native-core.ts — the native core backend of the `desktop` tool (0.16, experimental, OFF unless NEXUS_DESKTOP_CORE=1): the desktop is read and driven by the Nexus desktop core, a separate
// program with its own gate (scoped tokens, secure fields, allow-lists, an intent log), over its local unix socket. Never TCP, never a host name.
//   * No fallback. What the core refuses stays refused, what it does not offer is "not available": no other route (synthetic input, AppleScript, xdotool) is ever taken instead.
//     The one local read that does not go through the core is the pointer POSITION (the core has none, and the fail-safe spot needs it); it is given to the backend as `pointer`.
//   * The guards of desktop.ts (stop file, fail-safe, lease, runaway, front window, launch allow-list, audit) wrap this backend as they wrap the others.
//   * Nothing here logs, and no error names a token, a typed text or an element's value (a core message that repeats the request has them replaced).
//   * Capture ids (0.16.1): `_run`, `_step`, `_task_id` go with every `tree` and `act` call when they are set and well formed. No task sentence is ever sent.
import fs from 'node:fs';
import net from 'node:net';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import type { DesktopBackend, TypeOpts } from '../backend.js';
import type { AxEl, AxTree, DeskState, Pt, WindowStack } from '../observe.js';
import { CORE_DEFAULT_TIMEOUT_MS, CORE_UNKNOWN_OUTCOME, NATIVE_CORE_PROTOCOL_VERSION, START_HINT, CoreRefusal, LineSplitter, captureRunOk, captureStepOk, captureTaskOk, coreAxEl, coreKeys, coreSocketForData, encodeCoreRequest, localWindowId, noResult, parseCoreReply, scrubText, boundedClean, CORE_MAX_WORDS,
  pngFromBgrx, refusalOf, toDeskWin, toStackWin, windowsText, type CaptureIds, type CoreElement, type CoreOp, type CoreReply, type CoreRoster, type CoreWindow } from './native-core-protocol.js';

export * from './native-core-protocol.js';

type Env = Record<string, string | undefined>;

/** The lever. Unset (or 0 / false / off / no) = the built-in backends. 1 / true / on / yes = the core. Anything else is an error: a mistyped value must not quietly give ungated input. */
export function nativeCoreLever(env: Env = process.env): boolean {
  const v = (env.NEXUS_DESKTOP_CORE ?? '').trim().toLowerCase();
  if (['', '0', 'false', 'off', 'no'].includes(v)) return false;
  if (['1', 'true', 'on', 'yes'].includes(v)) return true;
  throw new Error(`NEXUS_DESKTOP_CORE="${v.slice(0, 20)}" is not understood: set it to 1 to use the Nexus desktop core, or unset it. Nothing was started.`);
}

export type NativeCoreConfig = { socketPath: string; tokenFile: string; timeoutMs: number };
const uidNow = () => (typeof process.getuid === 'function' ? process.getuid() : -1);

export function resolveNativeCoreConfig(env: Env = process.env, o: Partial<NativeCoreConfig> = {}): NativeCoreConfig {
  let socketPath = o.socketPath ?? env.NEXUS_DESKTOP_CORE_SOCKET ?? '';
  const data = env.NEXUS_DESKTOP_CORE_DATA ?? '';
  if (!socketPath && data) {
    let canon: string;
    try { canon = fs.realpathSync(data); } catch { throw new Error(`the desktop core's data folder ${data} (NEXUS_DESKTOP_CORE_DATA) does not exist. ${START_HINT}`); }
    socketPath = coreSocketForData(canon, uidNow());
  }
  if (!socketPath) throw new Error(`NEXUS_DESKTOP_CORE is set but the core's socket is not: set NEXUS_DESKTOP_CORE_SOCKET or NEXUS_DESKTOP_CORE_DATA. ${START_HINT}`);
  if (!path.isAbsolute(socketPath)) throw new Error(`the desktop core's socket must be an absolute path of a unix socket, not ${JSON.stringify(socketPath)} (there is no network address here). ${START_HINT}`);
  const tokenFile = o.tokenFile ?? env.NEXUS_DESKTOP_CORE_TOKEN_FILE ?? '';
  if (!tokenFile) throw new Error(`NEXUS_DESKTOP_CORE is set but there is no token: set NEXUS_DESKTOP_CORE_TOKEN_FILE to a file holding a caller token. ${START_HINT}`);
  const t = Number(o.timeoutMs ?? env.NEXUS_DESKTOP_CORE_TIMEOUT_MS ?? CORE_DEFAULT_TIMEOUT_MS);
  return { socketPath, tokenFile, timeoutMs: Number.isFinite(t) && t > 0 ? Math.max(50, Math.min(600_000, t)) : CORE_DEFAULT_TIMEOUT_MS };
}

const octal = (mode: number) => (mode & 0o777).toString(8).padStart(4, '0');
/** The socket must be a socket of this user that nobody else can open. */
export function checkCoreSocket(socketPath: string): void {
  let st: fs.Stats;
  try { st = fs.lstatSync(socketPath); }
  catch (e: any) { throw new Error(e?.code === 'ENOENT' ? `no desktop core is running: there is no socket at ${socketPath}. ${START_HINT}` : `the desktop core's socket ${socketPath} cannot be read (${e?.code ?? 'error'}). ${START_HINT}`); }
  if (!st.isSocket()) throw new Error(`${socketPath} is not a unix socket: refused, nothing was sent. ${START_HINT}`);
  if (uidNow() >= 0 && st.uid !== uidNow()) throw new Error(`the socket ${socketPath} belongs to another user: refused, nothing was sent.`);
  if (st.mode & 0o077) throw new Error(`the socket ${socketPath} is open to other users (mode ${octal(st.mode)}): it must be for its owner only. Refused, nothing was sent.`);
}
/** The token file must be a plain file of this user that nobody else can read or write. The token is returned and never printed. */
export function readCoreToken(file: string): string {
  let fd: number;
  try { fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0)); }
  catch (e: any) { throw new Error(e?.code === 'ENOENT' ? `the token file ${file} does not exist. ${START_HINT}` : e?.code === 'ELOOP' ? `the token file ${file} is a symbolic link: refused, nothing was sent.` : `the token file ${file} cannot be opened (${e?.code ?? 'error'}). Nothing was sent.`); }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`the token file ${file} is not a plain file: refused, nothing was sent.`);
    if (uidNow() >= 0 && st.uid !== uidNow()) throw new Error(`the token file ${file} belongs to another user: refused, nothing was sent.`);
    if (st.mode & 0o077) throw new Error(`the token file ${file} can be read or written by other users (mode ${octal(st.mode)}): it must be for its owner only (chmod 600). Refused, nothing was sent.`);
    const buf = Buffer.alloc(1024);
    const token = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString('utf8').trim();
    if (!token || token.length > 256 || /\s/.test(token)) throw new Error(`the token file ${file} does not hold exactly one token. Nothing was sent.`);
    return token;
  } finally { fs.closeSync(fd); }
}

/** marks an error that came from reading a reply (after the request had gone out) */
const unreadableReply = <E extends Error>(e: E): E => Object.assign(e, { unreadableReply: true });
class Closed extends Error { constructor() { super('the desktop core closed the connection'); this.name = 'Closed'; } }
/** The capture ids of one tool call. `step` is chosen at its first call to the core; `sent` = what went out; `bad` = the names of ids that were not sent because they are not well formed. */
export type CaptureCall = { args: CaptureIds; wire?: Record<string, unknown>; sent: { run?: string; task_id?: string; step?: number }; bad: string[] };
type Pending = { id: number; resolve: (r: CoreReply) => void; reject: (e: Error) => void };

/** The core answered with data this client cannot read (a row that is not an object, a list that is no list). Said in words, never as an error of the JavaScript engine. */
export const unreadableAnswer = (what: string) => new CoreRefusal(`no_result: the core's answer could not be read (${what}): the outcome is unknown; read again before repeating, do not retry blindly`, 'no_result');
const isRecord = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isPair = (v: unknown) => Array.isArray(v) && v.length >= 2 && v.every(n => typeof n === 'number');
/** none of these fields is an object or a list (where a text or a number is expected, turning one into it throws or prints nonsense) */
const scalars = (o: Record<string, any>, fields: string[]) => fields.every(f => o[f] === null || typeof o[f] !== 'object');
function checkRoster(r: any): CoreRoster {
  const good = Array.isArray(r?.windows) && Array.isArray(r?.displays) && scalars(r, ['front', 'count'])
    && r.displays.every((d: unknown) => isRecord(d) && typeof d.w === 'number' && typeof d.h === 'number' && scalars(d, ['x', 'y']))
    && r.windows.every((w: unknown) => isRecord(w) && typeof w.id === 'string' && typeof w.app === 'string' && (w.title === null || w.title === undefined || typeof w.title === 'string') && isPair(w.at) && isPair(w.size) && scalars(w, ['pid', 'layer']));
  if (!good) throw unreadableAnswer('the window list');
  return r as CoreRoster;
}
function readElement(row: unknown, path: number[], what: string): AxEl {
  if (!isRecord(row) || (row.at != null && !isPair(row.at)) || (row.size != null && !isPair(row.size)) || !scalars(row, ['ref', 'id', 'role', 'name', 'value', 'hidden', 'value_truncated', 'value_chars', 'focused'])) throw unreadableAnswer(what);
  try { return coreAxEl(row as CoreElement, path); } catch { throw unreadableAnswer(what); }
}
/** The core's reason codes that say a screen capture will not work on this connection: there is no capture side, or the token may not use it. */
const NO_PICTURE = new Set(['no_platform', 'scope']);
export type NoShots = { connects: number; code: string; words: string; /** a result has said so (once per connection) */ said: boolean };

/** One connection to the core, one request at a time, a timeout per request, one reconnect when the connection was closed (a core ends an idle connection). An act is never sent twice. */
export class NativeCoreClient {
  private sock: net.Socket | null = null;
  private pending: Pending | null = null;
  private nextId = 1;
  private chain: Promise<unknown> = Promise.resolve();
  /** the answer of `hello` on the current or last connection */
  hello: Record<string, any> | null = null;
  /** connections opened so far */
  connects = 0;
  constructor(readonly cfg: NativeCoreConfig, private env: Env = process.env) {}

  private blind: NoShots | null = null;
  /** the refusal, while the connection on which the core refused a screen capture is the current one: the automatic captures are then not asked for */
  noShots(): NoShots | null { return this.blind && this.blind.connects === this.connects ? this.blind : null; }
  noteCapture(refusal?: unknown): void {
    if (refusal === undefined) { this.blind = null; return; }
    if (refusal instanceof CoreRefusal && NO_PICTURE.has(refusal.code)) this.blind = { connects: this.connects, code: refusal.code, words: refusal.message.slice(0, 500), said: !!this.noShots()?.said };
  }

  private calls = new AsyncLocalStorage<CaptureCall>();
  private steps = new Map<string, number>();   // the last step of each run
  /** A tool call: every request made inside `fn` carries the same ids and the same step. */
  withCapture<T>(args: CaptureIds, fn: (call: CaptureCall) => Promise<T>): Promise<T> {
    const call: CaptureCall = { args, sent: {}, bad: [] };
    return this.calls.run(call, () => fn(call));
  }
  /** the ids of the tool call that is running, when there is one */
  current(): CaptureCall | undefined { return this.calls.getStore(); }
  private captureWire(): Record<string, unknown> {
    const call = this.calls.getStore() ?? { args: {}, sent: {}, bad: [] } as CaptureCall;   // the backend used without the tool: one step per request
    if (call.wire) return call.wire;
    const wire: Record<string, unknown> = {};
    const take = (name: 'run' | 'task_id', given: unknown, fromEnv: string | undefined, good: (v: unknown) => v is string) => {
      const v = given ?? (fromEnv || undefined);
      if (v === undefined || v === '') return;
      if (good(v)) { wire[`_${name}`] = v; call.sent[name] = v; } else call.bad.push(name);
    };
    take('run', call.args.run, this.env.NEXUS_DESKTOP_CORE_RUN, captureRunOk);
    take('task_id', call.args.task_id, this.env.NEXUS_DESKTOP_CORE_TASK_ID, captureTaskOk);
    const run = call.sent.run;
    let step: unknown = call.args.step;
    if (step === undefined && run !== undefined) step = (this.steps.get(run) ?? 0) + 1;
    if (step !== undefined) {
      if (captureStepOk(step)) { wire._step = step; call.sent.step = step; if (run !== undefined) this.steps.set(run, step); } else call.bad.push('step');
    }
    return (call.wire = wire);
  }

  private drop(err?: Error) {
    const s = this.sock; this.sock = null; const p = this.pending; this.pending = null;
    s?.destroy(); if (p) p.reject(err ?? new Closed());
  }
  close() { this.drop(); }

  private open(ms: number): Promise<void> {
    checkCoreSocket(this.cfg.socketPath);
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ path: this.cfg.socketPath });
      const lines = new LineSplitter();
      const timer = setTimeout(() => { sock.destroy(); reject(new Error(`the desktop core did not accept a connection within ${ms} ms`)); }, ms);
      sock.once('connect', () => { clearTimeout(timer); this.sock = sock; this.connects++; sock.unref(); resolve(); });
      sock.on('error', (e: any) => {
        clearTimeout(timer);
        if (this.sock === sock) this.drop();
        reject(new Error(e?.code === 'ECONNREFUSED' ? `no desktop core answers on ${this.cfg.socketPath} (a socket left over from an earlier run). ${START_HINT}` : `cannot connect to the desktop core at ${this.cfg.socketPath} (${e?.code ?? 'error'}). ${START_HINT}`));
      });
      sock.on('end', () => { if (this.sock === sock) this.drop(); });
      sock.on('close', () => { if (this.sock === sock) this.drop(); });
      sock.on('data', (d: Buffer) => {
        if (this.sock !== sock) return;
        let got: string[];
        try { got = lines.push(d); } catch (e: any) { return this.drop(unreadableReply(e)); }
        for (const line of got) {
          const r = parseCoreReply(line);
          if (!r) return this.drop(unreadableReply(new Error('the desktop core sent a line that is not a reply of its protocol; the connection was closed')));
          if (r.v !== NATIVE_CORE_PROTOCOL_VERSION) return this.drop(unreadableReply(versionRefusal(r.v)));
          const p = this.pending;
          if (p && (r.id === p.id || (r.id === null && !r.ok))) { this.pending = null; p.resolve(r); }   // id null + an error: about the connection (busy, too large)
        }
      });
    });
  }

  private exchange(op: CoreOp, args: Record<string, unknown>, token: string | undefined, ms: number): Promise<CoreReply> {
    const sock = this.sock;
    if (!sock || sock.destroyed || sock.readableEnded) { this.drop(); return Promise.reject(new Closed()); }
    const id = this.nextId++;
    const line = encodeCoreRequest({ v: NATIVE_CORE_PROTOCOL_VERSION, id, op, ...(token ? { token } : {}), args });
    return new Promise<CoreReply>((resolve, reject) => {
      const timer = setTimeout(() => { if (this.pending?.id === id) this.drop(Object.assign(new Error(`the desktop core did not answer within ${ms} ms`), { name: 'Timeout' })); }, ms);
      this.pending = { id, resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } };
      sock.write(line, (err) => { if (err && this.pending?.id === id) this.drop(); });
    });
  }

  private async connect(ms: number, token: string): Promise<void> {
    await this.open(ms);
    const r = await this.exchange('hello', {}, undefined, ms);
    if (!r.ok) {
      const e = r.error; this.drop();
      const clean = (w: string) => w.split(token).join('<token>');
      let words = ''; try { words = String(e.message); } catch { /* not readable: refusalOf says so */ }
      if (/protocol version/i.test(words)) throw new CoreRefusal(`the desktop core refused the handshake: ${boundedClean(words, CORE_MAX_WORDS, clean)}. This package speaks protocol version ${NATIVE_CORE_PROTOCOL_VERSION}: update one of them.`, 'version');
      throw refusalOf('the connection', e, clean);
    }
    if (!r.result) { this.drop(); throw new CoreRefusal('no_result: the core said ok to the handshake and gave no result; nothing else was sent', 'no_result'); }
    if (r.result.protocol !== NATIVE_CORE_PROTOCOL_VERSION) { this.drop(); throw versionRefusal(r.result?.protocol); }
    this.hello = r.result;
  }

  /** `act` = the request changes the desktop: it is sent once, and a lost answer is reported as unknown, never retried. */
  call(op: CoreOp, args: Record<string, unknown>, o: { what: string; act?: boolean; timeoutMs?: number }): Promise<any> {
    // the ids are read here, in the caller's context (the request itself waits its turn in the chain)
    if (op === 'tree') args = { ...args, ...this.captureWire() };
    else if (op === 'act') args = { ...args, args: { ...(args.args as object), ...this.captureWire() } };
    const typed = (args.args as { text?: unknown } | undefined)?.text;
    const texts = typeof typed === 'string' ? [typed] : [];
    const run = async () => {
      const token = readCoreToken(this.cfg.tokenFile);
      const ms = o.timeoutMs ?? this.cfg.timeoutMs;
      const unknown = o.act ? ` Whether ${o.what} was done is NOT known: read the screen again before repeating.` : '';
      const lost = (m: string) => new Error(o.act ? `uncertain: ${CORE_UNKNOWN_OUTCOME} — ${m}${unknown}` : m);
      try {
        if (!this.sock) await this.connect(ms, token);
        else if (o.act) {   // before an act on a connection that has been open for a while: is it still there? (an act is not repeated, so find out first)
          try { const p = await this.exchange('hello', {}, undefined, ms); if (!p.ok) throw new Closed(); }
          catch (e) { if (!(e instanceof Closed)) throw e; this.drop(); await this.connect(ms, token); }
        }
      } catch (e: any) {
        if (e instanceof Closed) throw new Error(`the desktop core closed the connection; ${o.what} was not sent. ${START_HINT}`);
        if (e?.name === 'Timeout') throw new Error(`${e.message}; ${o.what} was not sent`);
        throw e;
      }
      let reply: CoreReply;
      try {
        try { reply = await this.exchange(op, args, token, ms); }
        catch (e) {
          if (!(e instanceof Closed) || o.act) throw e;
          await this.connect(ms, token); reply = await this.exchange(op, args, token, ms);   // a read, once more on a new connection
        }
      } catch (e: any) {
        if (e instanceof Closed) throw lost(`the desktop core closed the connection before it answered ${o.what}.`);
        if (e?.name === 'Timeout') throw lost(`${e.message} (${o.what}).`);
        if (o.act && e?.unreadableReply) throw new Error(`uncertain: ${CORE_UNKNOWN_OUTCOME} — the answer to ${o.what} could not be read: ${e.message}. The act may or may not have happened: scan before repeating.`);   // it was sent: it may have been done
        throw e;
      }
      if (!reply.ok) {
        // the core may repeat the request: the token and the typed text are replaced in its words; its `data` is not passed on
        const e = refusalOf(o.what, reply.error, (words) => scrubText(words.split(token).join('<token>'), texts));
        throw new CoreRefusal(e.message, e.code);
      }
      const r = reply.result;
      if (!r || typeof r !== 'object' || !r.result || typeof r.result !== 'object') throw noResult(o.what, o.act);
      return r;
    };
    const p = this.chain.then(run, run); this.chain = p.catch(() => undefined); return p;
  }
}
const versionRefusal = (v: unknown) => new CoreRefusal(`the desktop core speaks protocol version ${/^\d{1,6}$/.test(String(v)) || v === undefined ? String(v) : 'unknown'}; this package speaks version ${NATIVE_CORE_PROTOCOL_VERSION}. Nothing else was sent: update the core or the package.`, 'version');

export interface NativeCoreOptions extends Partial<NativeCoreConfig> {
  env?: Env;
  /** the platform the core runs on: this machine's (tests pass one) */
  platform?: NodeJS.Platform;
  /** reads the pointer position (a local read-only call of the platform). The core has none; without it `cursor()` is not available and the fail-safe spot cannot see the pointer. */
  pointer?: () => Promise<Pt>;
}
/** what one key line knows of its window's own sheet: the list's marks are asked for at most ONCE per line (`asked`). `id` = the sheet they proved; `unanswered` = the list did not answer in time */
export type SheetAsk = { asked?: boolean; id?: string; unanswered?: boolean };
/** how long that one question may take: a list that has not answered by then knows no sheet */
export const SHEET_ASK_MS = 300;
/** the window a run script is bound to (`id` null = an application the script launched and has not reached yet) */
export type ScriptWindow = { id: string | null; app: string; pid: number | null; title: string };
export type NativeCoreBackend = DesktopBackend & { client: NativeCoreClient; /** marks a backend whose caller asked for a gate: desktop.ts refuses the routes that would go around it */ gated: true;
  /** the present window of a scan (by its id, else by application and title when exactly one has both) */
  windowOf(q: { id?: string; app: string; title: string }): Promise<ScriptWindow>;
  /** Refuses unless the window is still there. `bring`: make it the front window with the core's focus verb and CONFIRM it by the core's window list; `point` (screen): that point must be in it and not under
   *  another application's window. `partial`: something of the same script line was already sent. `keys` (a key line, one object for the line): when the window does not come forward and the
   *  front window is one of its application's, the window list is asked whether that is its OWN sheet (`sheet_of`). That only chooses the sentence: the line stops and nothing is sent to the sheet */
  holdWindow(t: ScriptWindow, o?: { bring?: boolean; point?: Pt; partial?: boolean; keys?: SheetAsk }): Promise<{ w: ScriptWindow; brought: boolean }>;
  /** is that window no longer in the core's window list? Read once; a list that cannot be read says nothing (false) */
  closed(t: { id: string; app: string }): Promise<boolean>;
  /** is the present front window one of the target's application (same name and process)? */
  frontIsOf(t: ScriptWindow): Promise<boolean>;
  /** after the core refused an element line of a script `covered`: ask its focus verb for the window, ONCE. true = the core said done. Refuses when the window is gone */
  bringOnce(t: ScriptWindow): Promise<boolean>;
  /** a lookup by label: the one sheet of the window the request means, and that window under it. null = the core marks no such sheet: the lookup is made as without sheets */
  sheetFor?(q: { id?: string; app?: string; window?: string | number }): Promise<SheetPair | null>;
  /** the window the last focus picked */
  lastFocused(): ScriptWindow | null;
  /** drop "the list just made": something else came between, so a pick must name the application */
  forgetList(): void;
};

/** a sheet and the window it belongs to, as the core's window list marks them (`sheet_of`) */
export type SheetPair = { sheet: { id: string }; under: { id: string; app: string; title: string } };

/** an element that is not from the core's newest read is not acted on: the sentence, also the tool's own for a ref after a read of its own */
export const CORE_STALE_REF = 'stale: that element is not from the current scan of the desktop core; scan again. Nothing was sent.';

export function nativeCoreBackend(apps: string[], o: NativeCoreOptions = {}): NativeCoreBackend {
  const env = o.env ?? process.env;
  const platform = o.platform ?? process.platform;
  if (platform === 'win32') throw new Error('the native core backend has no Windows side yet: unset NEXUS_DESKTOP_CORE to use the Windows backend. Nothing was started.');
  const cfg = resolveNativeCoreConfig(env, o);
  checkCoreSocket(cfg.socketPath); readCoreToken(cfg.tokenFile);   // a missing core or an unsafe file is said at start, not at the first click
  const client = new NativeCoreClient(cfg, env);
  const mac = platform === 'darwin';
  const name = `${mac ? 'macos' : 'x11'} native core`;
  const notAvailable = (what: string) => new Error(`${what} is not available on this backend (${name}): the desktop core does not offer it. Nothing was sent.`);

  const roster = async (): Promise<CoreRoster> => checkRoster((await client.call('roster', {}, { what: 'the window list' })).result);
  const verb = async (v: string, args: Record<string, unknown>, o2: { act?: boolean; timeoutMs?: number } = {}): Promise<any> =>
    (await client.call('act', { verb: v, args }, { what: v, ...o2 })).result;
  /** the list of one application that was made last, while nothing has been read or done since: a pick that names no application means that one (when the list is unchanged) */
  type Fresh = { key: string; app: string } | null;
  let fresh: Fresh = null;
  const act = (v: string, args: Record<string, unknown>, timeoutMs?: number) => { fresh = null; return verb(v, args, { act: true, ...(timeoutMs ? { timeoutMs } : {}) }); };
  const front = (r: CoreRoster): CoreWindow | undefined => r.windows.find(w => w.id === r.front);
  const int = (n: number) => Math.round(n);
  const asTarget = (w: CoreWindow): ScriptWindow => ({ id: w.id, app: w.app, pid: w.pid ?? null, title: w.title ?? '' });
  let lastFocus: ScriptWindow | null = null;
  const appName = (s: string) => s.toLowerCase().replace(/\.app$/, '');
  /** the script's window in a list: the same id, of the same application and process */
  const isTarget = (w: CoreWindow, t: ScriptWindow) => !w.own && w.id === t.id && w.app === t.app && (w.pid ?? null) === t.pid;
  const whichOf = (t: ScriptWindow) => `${t.app.slice(0, 40)}${t.title ? ` ${JSON.stringify(t.title.replace(/[\u0000-\u001f]+/g, ' ').slice(0, 60))}` : ''}`;
  const gone = (t: ScriptWindow, tail: string) => new CoreRefusal(`no_target: the script's window (${whichOf(t)}) is gone; ${tail}`, 'no_target');
  const TOKEN_ENDED = ['stopped', 'revoked', 'expired', 'bad_token'];
  /** the core's focus verb for one window a caller asked for. A core that confirms a focus answers `not_front` when its window list does not show the window in front: that is said as what it is */
  const focusAsked = async (w: CoreWindow) => {
    try { await act('windowAction', { action: 'focus', windowId: w.id }); }
    catch (e) {
      if (e instanceof CoreRefusal && e.code === 'not_front' && !e.message.startsWith(`not_front: ${CORE_UNKNOWN_OUTCOME}`)) throw new CoreRefusal(`not_front: the window (${whichOf(asTarget(w))}) was not brought to the front; nothing was sent`, 'not_front');
      throw e;
    }
  };

  /** the window list with the application's main window marked (`main: true`). null = this core gives none (an older one refuses the argument): then there is no main window to read. */
  const mainRoster = async (): Promise<CoreRoster | null> => {
    try { return checkRoster((await client.call('roster', { main: true }, { what: 'the window list' })).result); }
    catch (e) { if (e instanceof CoreRefusal && ['stopped', 'revoked', 'expired', 'bad_token'].includes(e.code)) throw e; return null; }
  };
  /** is the front window a sheet of the script's window (same application and process), by the list's own marks? Asked once, within SHEET_ASK_MS: a list that fails or is late knows no sheet */
  const askForSheet = async (t: ScriptWindow, found: string, ask: SheetAsk): Promise<void> => {
    ask.asked = true;
    const ms = Math.min(cfg.timeoutMs, SHEET_ASK_MS), t0 = Date.now();
    let m: CoreRoster;
    try { m = checkRoster((await client.call('roster', { main: true }, { what: 'the window list', timeoutMs: ms })).result); }
    catch (e) { if (e instanceof CoreRefusal && TOKEN_ENDED.includes(e.code)) throw e; ask.unanswered = Date.now() - t0 >= ms - 20; return; }
    const f = front(m);
    if (f && !f.own && f.id !== found && (f as { sheet_of?: unknown }).sheet_of === found && f.app === t.app && (f.pid ?? null) === t.pid && m.windows.some(w => w.id === found && !w.own)) ask.id = f.id;
  };

  /** a window id (the core's or the local one), an application name, or a part of a title */
  const findWindow = (r: CoreRoster, target: string, title?: string): CoreWindow | undefined => {
    const t = target.toLowerCase(), has = (w: CoreWindow) => !title || (w.title ?? '').toLowerCase().includes(title.toLowerCase());
    const rows = r.windows.filter(w => !w.own);
    return rows.find(w => (w.id === target || localWindowId(w.id) === target || (/^\d+$/.test(target) && Number(localWindowId(w.id)) === Number(target))) && has(w))
      ?? rows.find(w => w.app.toLowerCase() === t && has(w))
      ?? (title ? undefined : rows.find(w => !!t && (w.title ?? '').toLowerCase().includes(t)));
  };

  /** the number a window has in the list of its application that the caller holds (set where those lists are made); 0 = no held list shows it */
  let listedNumber = (_w: CoreWindow): number => 0;

  const b: NativeCoreBackend = {
    name, gated: true, client,
    async size() { const d = (await roster()).displays; const m = d.find(x => x.x === 0 && x.y === 0) ?? d[0]; if (!m) throw new Error('the desktop core reports no display'); return { w: m.w, h: m.h }; },
    async capture(w, h, region) {
      let c: any;
      try { c = await verb('screenshot', {}, { timeoutMs: Math.max(cfg.timeoutMs, 15_000) }); }
      catch (e) { client.noteCapture(e); throw e; }   // asked every time it is asked for here; desktop.ts looks at the note before an automatic picture
      client.noteCapture();
      if (!scalars(c, ['data_b64url', 'format', 'width', 'height'])) throw unreadableAnswer('the screen capture');
      const bytes = Buffer.from(String(c.data_b64url ?? ''), 'base64url');
      if (c.format === 'raw_bgrx') return pngFromBgrx(bytes, Number(c.width), Number(c.height), w, h, region);
      if (c.format === 'png' && !region && c.width === w && c.height === h) return bytes;
      throw new Error(`screen capture in the format ${JSON.stringify(String(c.format).slice(0, 20))} is not available on this backend (${name})`);
    },
    async frontSig() { return localWindowId((await roster()).front ?? ''); },
    async frontFrame() { const f = front(await roster()); return f ? [f.at[0], f.at[1], f.at[0] + f.size[0], f.at[1] + f.size[1]] : null; },
    async move(p) { await act('hover', { x: int(p.x), y: int(p.y) }); },
    async click(p, button, count) { await act('click', { x: int(p.x), y: int(p.y), button, clickCount: count }); },
    async drag() { throw notAvailable('drag'); },
    async scroll(p, dir, amount) { await act('scroll', { x: int(p.x), y: int(p.y), direction: dir, amount: Math.max(1, Math.min(3000, int(amount) * 100)) }); },   // one notch = 100 of the core's units
    async type(text: string, opts?: TypeOpts) {
      if (opts?.charDelayMs) throw notAvailable('typing with a delay between characters');
      const ms = cfg.timeoutMs + text.length * 20;   // the core types one character at a time and looks at the focus before each
      if (opts?.via === 'paste') { if (opts.pasteKey) throw notAvailable('a chosen paste key'); await act('paste', { text }, ms); return; }
      await act('type', { text }, ms);
    },
    async key(combo) { for (const k of coreKeys(combo)) await act('keypress', { key: k.key, modifiers: k.modifiers }); },   // all are checked before the first is sent
    async cursor() { if (!o.pointer) throw notAvailable('the pointer position'); return o.pointer(); },
    async launch(app) {
      if (!apps.includes(app) || app.includes('|')) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(', ')}); set NEXUS_BROWSER_DESKTOP_APPS to change it`);
      await act('execute', { command: app });
    },
    async windows() { return windowsText(await roster()); },
    async windowStack(): Promise<WindowStack> {
      const r = await roster();
      const rows: WindowStack = r.windows.filter(w => !w.own).map(w => toStackWin(w, mac));   // the core lists front first; its own shell's windows are never "on top"
      if (mac) { const f = front(r); rows.ctx = { displays: r.displays, ...(f?.pid ? { frontPid: f.pid } : {}), ...(f ? { frontApp: f.app } : {}) }; }
      return rows;
    },
    async state(): Promise<DeskState> {
      const r = await roster(); const f = front(r); const windows = r.windows.map(toDeskWin);
      return { app: f?.app ?? '', window: f?.title ?? '', ...(f ? { frontId: localWindowId(f.id) } : {}), windows, apps: [...new Set(windows.map(w => w.app))], focus: null };
    },
    async focus(target, opts) {
      const w = findWindow(await roster(), target, opts?.title);
      if (!w) throw new Error(`no window matches ${JSON.stringify(target)}${opts?.title ? ` with the title ${JSON.stringify(opts.title)}` : ''} (the desktop core's window list)`);
      lastFocus = null;
      await focusAsked(w);
      lastFocus = asTarget(w);
    },
    lastFocused: () => lastFocus,
    forgetList() { fresh = null; },
    async windowOf(q) {
      const rows = (await roster()).windows.filter(w => !w.own);
      let hits = q.id ? rows.filter(w => w.id === q.id) : rows.filter(w => w.app === q.app && (w.title ?? '') === q.title);
      if (hits.length !== 1) throw new CoreRefusal("no_target: the script's window could not be told (the window of that scan is gone, or two look alike): scan again; nothing was sent", 'no_target');
      return asTarget(hits[0]);
    },
    async frontIsOf(t) { const f = front(await roster()); return !!f && !f.own && appName(f.app) === appName(t.app) && (t.pid === null || (f.pid ?? null) === t.pid); },
    async bringOnce(t) {
      /** the window can close at any moment of this: then it is said to be gone, not covered */
      const stillThere = async () => { if (!(await roster()).windows.some(w => isTarget(w, t))) throw gone(t, 'nothing was sent'); };
      await stillThere();
      try { await act('windowAction', { action: 'focus', windowId: t.id! }); }
      catch (e) {
        // a stopped token, and a focus that waits for (or was refused) the owner's approval, keep the core's code and sentence
        if (e instanceof CoreRefusal && (TOKEN_ENDED.includes(e.code) || /^(needs_approval$|approval_)/.test(e.code))) throw e;
        await stillThere(); return false;
      }
      await stillThere(); return true;
    },
    async holdWindow(t, h = {}) {
      const tail = h.partial ? 'the rest of this line was not sent' : 'nothing was sent';
      const which = whichOf(t);
      const no = (code: string) => new CoreRefusal(`${code}: the script's window (${which}) is not in front and could not be brought there; ${tail}`, code, h.keys?.unanswered ? { unanswered: true } : undefined);
      const same = (w: CoreWindow) => isTarget(w, t);
      let r = await roster(); let w: CoreWindow | undefined;
      if (t.id !== null) w = r.windows.find(same);
      else {   // a launched application: its front window, else its one window
        for (let i = 0; ; i++) {
          const f = front(r), mine = r.windows.filter(x => !x.own && !x.minimized && appName(x.app) === appName(t.app));
          w = f && mine.includes(f) ? f : mine.length === 1 ? mine[0] : undefined;
          if (w || i >= 8) break;
          await new Promise(res => setTimeout(res, 250)); r = await roster();
        }
      }
      // a window that was read and is no longer listed has closed, on every kind of line; an application that was launched and never showed a window keeps the other sentence
      if (!w) throw t.id !== null || h.bring === false ? gone(t, tail) : no('no_target');
      const found = w.id, now = t.id !== null ? t : asTarget(w);
      if (h.bring === false) return { w: now, brought: false };
      let brought = false;
      const ask = h.keys;
      if (r.front !== found) {
        let code = 'not_front';
        try { await act('windowAction', { action: 'focus', windowId: found }); brought = true; }
        catch (e) {
          if (e instanceof CoreRefusal) { if (['stopped', 'revoked', 'expired', 'bad_token'].includes(e.code)) throw e; code = e.code; }
          else if (!/^uncertain: /.test(String((e as Error)?.message))) throw e;   // an unknown outcome: the window list decides
        }
        for (let i = 0; ; i++) {
          r = await roster();
          if (r.front === found || i >= 3 || code !== 'not_front') break;
          await new Promise(res => setTimeout(res, 150));
        }
        // a sheet of the script's window is a window of its application: the list's marks are asked for only when the plain check has said that such a window is in front, and once per line
        const f = front(r);
        if (r.front !== found && ask && !ask.asked && t.id !== null && f && !f.own && appName(f.app) === appName(t.app) && (f.pid ?? null) === t.pid && r.windows.some(x => x.id === found && !x.own)) {
          await askForSheet(now, found, ask);
        }
        // the window's own sheet in front: nothing is sent to it on the tool's own decision. A caller sends a key there by scanning the sheet's own window
        if (ask?.id && r.front === ask.id) {
          const n = listedNumber(front(r)!);
          throw new CoreRefusal(`no_target: the script's window has its own sheet in front: scan the sheet (scan app=… ${n ? `window=${n}` : 'to see its number'}) and send the key there; ${tail}`, 'no_target');
        }
        if (r.front !== found) throw r.windows.some(x => x.id === found && !x.own) ? no(code) : gone(now, tail);   // it may have closed while it was being brought
      }
      const at = r.windows.findIndex(x => x.id === found && !x.own);
      if (at < 0) throw gone(now, tail);
      w = r.windows[at];
      if (h.point) {
        const p = h.point, holds = (x: CoreWindow) => p.x >= x.at[0] && p.x < x.at[0] + x.size[0] && p.y >= x.at[1] && p.y < x.at[1] + x.size[1];
        const why = !holds(w) ? 'outside' : r.windows.some((x, i) => !x.own && !x.minimized && (i < at || x.layer > w!.layer) && (x.app !== w!.app || x.pid !== w!.pid) && holds(x)) ? 'covered' : '';
        if (why) throw new CoreRefusal(`${why === 'covered' ? 'covered' : 'no_target'}: that point is ${why === 'covered' ? "under another application's window, not in" : 'outside'} the script's window (${which}); ${tail}`, why === 'covered' ? 'covered' : 'no_target');
      }
      return { w: now, brought };
    },
    async closed(t) { try { return !(await roster()).windows.some(w => !w.own && w.id === t.id && w.app === t.app); } catch { return false; } },
    async close() { client.close(); },
  };

  // The element tree: the core reads one on macOS only (on Linux it has none, so the tool lists windows, as with the X11 backend).
  if (mac) {
    let scan: { n: number; stateId: string; refs: string[]; els: AxEl[] } | null = null; let scans = 0;
    // TWO WINDOWS THAT BOTH MATCH (same application, same title; a sheet, which is its own window): none is chosen silently. They are listed with a number, and `window: <number>` reads one.
    // A NUMBER NEVER MEANS A PLACE IN THE PRESENT ORDER. It picks only from a list that was returned to the caller for the same application (the applications the request's name matches, not its
    // spelling), by the id that list gave the number. The lists live as long as this client: a reconnect keeps them (a core closes an idle connection after a while, a caller often takes longer),
    // a restart does not. What makes a pick safe is the window itself: its id is in the roster, of the same application (name and process) and with the same title as listed. Otherwise, or with no
    // list: nothing is scanned and a fresh list is returned.
    type Listed = { id: string; app: string; pid: number | null; title: string; name: string };
    const held = new Map<string, { title: string; entries: Listed[] }>();   // one list per application ('' = a list asked by title alone)
    const matching = (r: CoreRoster, a: string, t: string): CoreWindow[] => {
      const rows = r.windows.filter(w => !w.own && (!t || (w.title ?? '').toLowerCase().includes(t)));
      if (!a) return rows;
      const exact = rows.filter(w => w.app.toLowerCase() === a);
      return exact.length ? exact : rows.filter(w => w.app.toLowerCase().includes(a));
    };
    listedNumber = (w) => (held.get(w.app.toLowerCase())?.entries.findIndex(e => e.id === w.id && e.pid === (w.pid ?? null) && e.title === (w.title ?? '')) ?? -1) + 1;
    const appKey = (r: CoreRoster, a: string) => (a ? [...new Set(matching(r, a, '').map(w => w.app.toLowerCase()))].sort().join('\n') : '');
    const frame = (w: CoreWindow) => `${int(w.size[0])}x${int(w.size[1])} at ${int(w.at[0])},${int(w.at[1])}`;
    const named = (w: CoreWindow) => `${w.title ? JSON.stringify(w.title.replace(/[\u0000-\u001f]+/g, ' ').slice(0, 60)) : '(untitled)'} ${frame(w)}`;
    type Query = { app?: string; window?: string | number; /** the verb of the verbs surface that asks (scan / snapshot): its argument is another */ how?: string; /** a focus, not a scan */ focus?: boolean };
    /** the argument of the surface that asked, for one of several windows */
    const another = (q: Query, n: string) => (q.how ? `${q.how === 'snapshot' ? 'root' : 'container'}: "${(q.app ?? '<app>').slice(0, 40)}/${n}"` : `window: ${n}`);
    /** what a number picks from afterwards: the windows as they are listed to the caller */
    const remember = (key: string, title: string, ws: CoreWindow[]) => {
      held.set(key, { title, entries: ws.map(w => ({ id: w.id, app: w.app, pid: w.pid ?? null, title: w.title ?? '', name: named(w) })) });
      fresh = key && new Set(ws.map(w => w.app)).size === 1 ? { key, app: ws[0].app.toLowerCase() } : null;
    };
    const titled = (w: CoreWindow) => (w.title ? JSON.stringify(w.title.replace(/[\u0000-\u001f]+/g, ' ').slice(0, 60)) : '(untitled)');
    /** the refusal that lists windows: at most LIST_ROWS of them are written out (and no more than fit), every one can be picked */
    const LIST_ROWS = 20, LIST_CHARS = 1400;
    const listing = (q: Query, lead: string, key: string, title: string, ws: CoreWindow[]) => {
      remember(key, title, ws);
      const several = new Set(ws.map(x => x.app)).size > 1;
      const rows: string[] = []; let length = 0;
      for (const [i, w] of ws.entries()) {
        const row = `#${i + 1} ${named(w)}${w.minimized ? ' (minimised)' : ''}${several ? ` [${w.app.slice(0, 40)}]` : ''}`;
        if (rows.length >= LIST_ROWS || (rows.length && length + row.length > LIST_CHARS)) break;
        rows.push(row); length += row.length + 2;
      }
      const rest = ws.length - rows.length;
      const range = ws.length === 1 ? '1' : ws.length === 2 ? '1 or 2' : `1 to ${ws.length}`;
      const pass = q.how ? `pass ${another(q, 'N')}, N = ${range}` : `pass window: ${range}`;
      const tail = q.how ? `Nothing was scanned: pass ${another(q, '<number>')}` : `Nothing was ${q.focus ? 'focused' : 'scanned'}: keep the same app and pass window: <number>`;
      return new CoreRefusal(`${lead}${ws.length} window${ws.length === 1 ? ' matches' : 's match'}: ${rows.join(', ')}${rest ? `, and ${rest} more: name a title` : ''} (${pass}). ${tail}`, 'ambiguous_window');
    };
    /** the window a request names; null = it names none (the core reads the front window). `prior` = the list made directly before this request */
    const pickWindow = async (q: Query, prior: Fresh): Promise<{ w: CoreWindow; pick?: string; where?: string } | null> => {
      const given = q.window ?? '';
      if (!q.app && given === '') return null;
      const r = await roster(), t = String(given).toLowerCase();
      let a = (q.app ?? '').toLowerCase();
      const none = () => new Error(`no window matches ${JSON.stringify((q.app ?? '').slice(0, 60))} ${JSON.stringify(String(given).slice(0, 60))} (the desktop core's window list)`);
      // a number with no application directly after the list of one application: that list, when it still is the same windows in the same order
      if (!a && typeof given === 'number' && prior) {
        const l = held.get(prior.key), now = l ? matching(r, prior.app, l.title) : [];
        if (l && appKey(r, prior.app) === prior.key && now.length === l.entries.length && now.every((w, i) => w.id === l.entries[i].id)) a = prior.app;
      }
      if (a && !matching(r, a, '').length) throw none();
      const key = appKey(r, a), list = held.get(key);
      // a number is a pick; so is a string of digits that the held list has a number for, or that no window title holds
      const byNumber = typeof given === 'number' || (/^\d{1,3}$/.test(given) && (!!list && Number(given) >= 1 && Number(given) <= list.entries.length || !matching(r, a, t).length));
      if (!byNumber) {
        let hits = matching(r, a, t);
        if (!hits.length) throw none();
        if (hits.length === 1) return { w: hits[0] };
        // several windows of ONE application, named exactly as the window list names it, and no title: the main one, when the core names exactly one
        const exact = (w: CoreWindow) => w.app.toLowerCase() === a;
        const marked = a && !t && hits.every(exact) ? await mainRoster() : null;
        if (marked) {
          hits = matching(marked, a, '').filter(exact);
          if (!hits.length) throw none();
          if (hits.length === 1) return { w: hits[0] };
          const mains = hits.filter(w => (w as { main?: unknown }).main === true);
          if (mains.length === 1) {
            remember(appKey(marked, a), '', hits);
            const where = `the main window (#${hits.indexOf(mains[0]) + 1} of ${hits.length}: ${titled(mains[0])})`;
            const rows: string[] = []; let length = 0, others = 0;   // the other numbers, so that window: <number> is no blind pick
            for (const [i, w] of hits.entries()) {
              if (w === mains[0]) continue;
              others++;
              const row = `#${i + 1} ${titled(w)}`;
              if (rows.length + 1 >= LIST_ROWS || (rows.length && length + row.length > LIST_CHARS)) continue;
              rows.push(row); length += row.length + 2;
            }
            const rest = others - rows.length;
            return { w: mains[0], where, pick: `${where}; pass ${another(q, '<number>')} for another (the others: ${rows.join(', ')}${rest ? `, and ${rest} more: name a title` : ''})` };
          }
          throw listing(q, '', appKey(marked, a), '', hits);
        }
        throw listing(q, '', key, t, hits);
      }
      const n = Number(given), title = list?.title ?? '';
      /** nothing is read: the windows as they are now, listed again */
      const again = (lead: string) => { const now = matching(r, a, title); const ws = now.length ? now : matching(r, a, ''); return ws.length ? listing(q, lead, key, now.length ? title : '', ws) : none(); };
      if (!list) {
        if (!a) throw new Error(`no window list is held for this request (window: <number> picks from the list a scan returned): scan with app (or a window title) first. Nothing was ${q.focus ? 'focused' : 'scanned'}.`);
        const only = matching(r, a, '');   // one window matches: 1 means it, whatever order a list would have
        if (n === 1 && only.length === 1) return { w: only[0] };
        throw again(`no window list is held for ${JSON.stringify((q.app ?? a).slice(0, 40))}: here it is. `);
      }
      const entry = list.entries[n - 1];
      if (!entry) throw again(`there is no window ${n} in that list; the windows now: `);
      const w = r.windows.find(x => !x.own && x.id === entry.id);
      const changed = !w ? 'it is gone' : w.app !== entry.app || (w.pid ?? null) !== entry.pid ? 'it belongs to another application now' : (w.title ?? '') !== entry.title ? 'it has another title now' : '';
      if (!w || changed) throw again(`the listed window #${n} has changed: ${changed} (it was ${entry.name}); the windows now: `);
      const where = `window #${n} of ${list.entries.length} listed: ${named(w)}`;
      return { w, pick: where, where };
    };
    // focus_window with a NUMBER: the same list and the same checks as a scan's pick, then the core's own focus of that window id
    b.focusListed = async (q) => {
      const prior = fresh; fresh = null;
      const hit = await pickWindow({ ...q, focus: true }, prior);
      lastFocus = null;
      await focusAsked(hit!.w);
      lastFocus = asTarget(hit!.w);
      return hit!.pick ?? named(hit!.w);
    };
    // A LABEL AND A SHEET: a sheet is listed as a window of its own, and a core that marks it says which window it belongs to (`sheet_of`, only when the list is asked with `main: true`).
    // With exactly one sheet on the window the request means, the label is looked up in the sheet and then in that window. A sheet counts only as a window of the SAME application and process.
    b.sheetFor = async (q) => {
      if (!q.id && !q.app) return null;
      const a = (q.app ?? '').toLowerCase();
      const plain = await roster();
      const row = q.id ? plain.windows.find(w => !w.own && w.id === q.id) : undefined;
      if (q.id && !row) return null;   // the read by id says that it is gone
      const ofIt = (r: CoreRoster) => (row ? r.windows.filter(w => !w.own && w.app === row.app && (w.pid ?? null) === (row.pid ?? null)) : matching(r, a, ''));
      const rows = ofIt(plain);
      // one window has no sheet; a partial application name keeps its list: the marks are not asked for
      if (rows.length < 2 || (!row && !rows.every(w => w.app.toLowerCase() === a))) return null;
      const marked = await mainRoster();
      if (!marked) return null;
      const now = ofIt(marked);
      const under = (w: CoreWindow) => now.find(x => x !== w && x.id === (w as { sheet_of?: unknown }).sheet_of && x.app === w.app && (x.pid ?? null) === (w.pid ?? null));
      if (!now.some(w => under(w))) return null;
      let target: CoreWindow | undefined;
      if (row) target = now.find(w => w.id === row.id);
      else if (q.window !== undefined && q.window !== '') target = (await pickWindow({ app: q.app, window: q.window }, null))?.w;
      else {   // no window named: the one the main mark means (of a sheet: the window it is on), else the only window that is no sheet
        const root = (w: CoreWindow) => { let x = w; for (let i = 0; i < 4 && under(x); i++) x = under(x)!; return x; };
        const mains = now.filter(w => (w as { main?: unknown }).main === true), roots = now.filter(w => !under(w));
        target = mains.length === 1 ? root(mains[0]) : roots.length === 1 ? roots[0] : undefined;
      }
      if (!target) return null;
      const sheets = now.filter(w => under(w)?.id === target!.id);
      if (!sheets.length) return null;
      if (sheets.length > 1) {   // two sheets: none is chosen. A caller that named the application gets the list; a script's own window is read as without sheets
        if (row) return null;
        throw listing({ app: q.app }, '', appKey(marked, a), '', now);
      }
      return { sheet: { id: sheets[0].id }, under: { id: target.id, app: target.app, title: target.title ?? '' } };
    };
    b.axScan = async (q): Promise<AxTree> => {
      const t0 = Date.now();
      const prior = fresh; fresh = null;
      let hit: Awaited<ReturnType<typeof pickWindow>>;
      if (q.id) {   // a run script reads its own window, by id
        const w = (await roster()).windows.find(x => !x.own && x.id === q.id);
        if (!w) throw new CoreRefusal("no_target: the script's window is gone; nothing was sent", 'no_target');
        hit = { w };
      } else hit = await pickWindow(q, prior);
      const limit = Math.max(1, Math.min(2000, int(q.max ?? 250)));
      const s = (await client.call('tree', { limit, ...(hit ? { container: hit.w.id } : {}) }, { what: 'the element scan', timeoutMs: Math.max(cfg.timeoutMs, q.budget_ms ?? 0) })).result;
      const n = ++scans; const rows = s.rows === undefined ? [] : s.rows;
      if (!Array.isArray(rows) || !scalars(s, ['state_id', 'app', 'title', 'more'])) throw unreadableAnswer('the element scan');
      const els = rows.map((row, i) => readElement(row, [n, i], 'the element scan'));
      const stateId = String(s.state_id), app = String(s.app ?? ''), title = String(s.title ?? '');
      scan = { n, stateId, refs: rows.map((x: CoreElement) => x.ref), els };
      const coreId = hit?.w.id ?? (typeof s.window === 'string' && /^[a-z][a-z0-9]*:\d+$/.test(s.window) ? s.window : undefined);   // the window the core says it read, when it says it as an id
      return { app, window: title, els, ...(hit?.pick ? { pick: hit.pick, wid: localWindowId(hit.w.id) } : {}), ...(hit?.where ? { where: hit.where } : {}), ...(coreId ? { coreId } : {}), truncated: Number(s.more) > 0, ms: Date.now() - t0 };
    };
    b.axAct = async (q) => {
      const s = scan, [n, i] = q.path ?? [];
      if (!s || n !== s.n || !s.refs[i]) throw new CoreRefusal(CORE_STALE_REF, 'stale');
      if (q.act !== 'get' && !s.els[i].e) throw new CoreRefusal('disabled: the element is disabled; scan again or choose another', 'disabled');
      const at = { ref: s.refs[i], state_id: s.stateId };
      const read = async () => {
        const row = await verb('grab', at), el = readElement(row, q.path, 'the element');
        // a core that gives states on scan rows only: the read keeps the scan's
        return (row as CoreElement).states === undefined && s.els[i].st ? { ...el, st: s.els[i].st, e: s.els[i].e } : el;
      };
      if (q.act === 'get') return { ...(await read()), ok: true };
      if (q.act === 'press') { const r = await act('click', at); return { ...s.els[i], ok: true, note: r?.via === 'element' ? 'element action' : 'synthetic click' }; }
      // `set` empties the element first; `insert` does not: the text goes in at the caret (the core uses the element's own insert action where it has one)
      await act('type', { ...at, text: String(q.value ?? ''), clear: q.act !== 'insert' }, cfg.timeoutMs + String(q.value ?? '').length * 20);
      try { return { ...(await read()), ok: true }; }
      catch (e: any) { return { ...s.els[i], v: '', ok: true, note: `read back failed (${e instanceof CoreRefusal ? e.code : 'no answer'})` }; }   // the act was done: the read is what failed
    };
  }
  return b;
}

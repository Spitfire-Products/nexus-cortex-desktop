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
import { CORE_DEFAULT_TIMEOUT_MS, CORE_UNKNOWN_OUTCOME, NATIVE_CORE_PROTOCOL_VERSION, START_HINT, CoreRefusal, LineSplitter, captureRunOk, captureStepOk, captureTaskOk, coreAxEl, coreKeys, coreSocketForData, encodeCoreRequest, localWindowId, noResult, parseCoreReply, scrubText,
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

class Closed extends Error { constructor() { super('the desktop core closed the connection'); this.name = 'Closed'; } }
/** The capture ids of one tool call. `step` is chosen at its first call to the core; `sent` = what went out; `bad` = the names of ids that were not sent because they are not well formed. */
export type CaptureCall = { args: CaptureIds; wire?: Record<string, unknown>; sent: { run?: string; task_id?: string; step?: number }; bad: string[] };
type Pending = { id: number; resolve: (r: CoreReply) => void; reject: (e: Error) => void };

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
        try { got = lines.push(d); } catch (e: any) { return this.drop(e); }
        for (const line of got) {
          const r = parseCoreReply(line);
          if (!r) return this.drop(new Error('the desktop core sent a line that is not a reply of its protocol; the connection was closed'));
          if (r.v !== NATIVE_CORE_PROTOCOL_VERSION) return this.drop(versionRefusal(r.v));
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

  private async connect(ms: number): Promise<void> {
    await this.open(ms);
    const r = await this.exchange('hello', {}, undefined, ms);
    if (!r.ok) {
      const e = r.error; this.drop();
      let words = ''; try { words = String(e.message); } catch { /* not readable: refusalOf says so */ }
      if (/protocol version/i.test(words)) throw new CoreRefusal(`the desktop core refused the handshake: ${words}. This package speaks protocol version ${NATIVE_CORE_PROTOCOL_VERSION}: update one of them.`, 'version');
      throw refusalOf('the connection', e);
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
        if (!this.sock) await this.connect(ms);
        else if (o.act) {   // before an act on a connection that has been open for a while: is it still there? (an act is not repeated, so find out first)
          try { const p = await this.exchange('hello', {}, undefined, ms); if (!p.ok) throw new Closed(); }
          catch (e) { if (!(e instanceof Closed)) throw e; this.drop(); await this.connect(ms); }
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
          await this.connect(ms); reply = await this.exchange(op, args, token, ms);   // a read, once more on a new connection
        }
      } catch (e: any) {
        if (e instanceof Closed) throw lost(`the desktop core closed the connection before it answered ${o.what}.`);
        if (e?.name === 'Timeout') throw lost(`${e.message} (${o.what}).`);
        throw e;
      }
      if (!reply.ok) {
        // the core may repeat the request: the token and the typed text are replaced in its words; its `data` is not passed on
        const e = refusalOf(o.what, reply.error, (words) => scrubText(words.split(token).join('<token>'), texts));
        throw new CoreRefusal(e.message, e.code);
      }
      const r = reply.result;
      if (!r || typeof r !== 'object' || !r.result || typeof r.result !== 'object') throw noResult(o.what);
      return r;
    };
    const p = this.chain.then(run, run); this.chain = p.catch(() => undefined); return p;
  }
}
const versionRefusal = (v: unknown) => new CoreRefusal(`the desktop core speaks protocol version ${String(v).slice(0, 12)}; this package speaks version ${NATIVE_CORE_PROTOCOL_VERSION}. Nothing else was sent: update the core or the package.`, 'version');

export interface NativeCoreOptions extends Partial<NativeCoreConfig> {
  env?: Env;
  /** the platform the core runs on: this machine's (tests pass one) */
  platform?: NodeJS.Platform;
  /** reads the pointer position (a local read-only call of the platform). The core has none; without it `cursor()` is not available and the fail-safe spot cannot see the pointer. */
  pointer?: () => Promise<Pt>;
}
export type NativeCoreBackend = DesktopBackend & { client: NativeCoreClient; /** marks a backend whose caller asked for a gate: desktop.ts refuses the routes that would go around it */ gated: true };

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

  const roster = async (): Promise<CoreRoster> => (await client.call('roster', {}, { what: 'the window list' })).result as CoreRoster;
  const verb = async (v: string, args: Record<string, unknown>, o2: { act?: boolean; timeoutMs?: number } = {}): Promise<any> =>
    (await client.call('act', { verb: v, args }, { what: v, ...o2 })).result;
  const act = (v: string, args: Record<string, unknown>, timeoutMs?: number) => verb(v, args, { act: true, ...(timeoutMs ? { timeoutMs } : {}) });
  const front = (r: CoreRoster): CoreWindow | undefined => r.windows.find(w => w.id === r.front);
  const int = (n: number) => Math.round(n);

  /** a window id (the core's or the local one), an application name, or a part of a title */
  const findWindow = (r: CoreRoster, target: string, title?: string): CoreWindow | undefined => {
    const t = target.toLowerCase(), has = (w: CoreWindow) => !title || (w.title ?? '').toLowerCase().includes(title.toLowerCase());
    const rows = r.windows.filter(w => !w.own);
    return rows.find(w => (w.id === target || localWindowId(w.id) === target || (/^\d+$/.test(target) && Number(localWindowId(w.id)) === Number(target))) && has(w))
      ?? rows.find(w => w.app.toLowerCase() === t && has(w))
      ?? (title ? undefined : rows.find(w => !!t && (w.title ?? '').toLowerCase().includes(t)));
  };

  const b: NativeCoreBackend = {
    name, gated: true, client,
    async size() { const d = (await roster()).displays; const m = d.find(x => x.x === 0 && x.y === 0) ?? d[0]; if (!m) throw new Error('the desktop core reports no display'); return { w: m.w, h: m.h }; },
    async capture(w, h, region) {
      const c = await verb('screenshot', {}, { timeoutMs: Math.max(cfg.timeoutMs, 15_000) });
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
      await act('windowAction', { action: 'focus', windowId: w.id });
    },
    async close() { client.close(); },
  };

  // The element tree: the core reads one on macOS only (on Linux it has none, so the tool lists windows, as with the X11 backend).
  if (mac) {
    let scan: { n: number; stateId: string; refs: string[]; els: AxEl[] } | null = null; let scans = 0;
    b.axScan = async (q): Promise<AxTree> => {
      const t0 = Date.now();
      let container: string | undefined;
      if (q.app || q.window) {
        const r = await roster(), a = (q.app ?? '').toLowerCase(), t = (q.window ?? '').toLowerCase();
        const fits = (w: CoreWindow) => !w.own && (!t || (w.title ?? '').toLowerCase().includes(t));
        const hit = r.windows.find(w => fits(w) && (!a || w.app.toLowerCase() === a)) ?? r.windows.find(w => fits(w) && !!a && w.app.toLowerCase().includes(a));
        if (!hit) throw new Error(`no window matches ${JSON.stringify(q.app ?? '')} ${JSON.stringify(q.window ?? '')} (the desktop core's window list)`);
        container = hit.id;
      }
      const limit = Math.max(1, Math.min(2000, int(q.max ?? 250)));
      const s = (await client.call('tree', { limit, ...(container ? { container } : {}) }, { what: 'the element scan', timeoutMs: Math.max(cfg.timeoutMs, q.budget_ms ?? 0) })).result;
      const n = ++scans; const rows = (s.rows ?? []) as CoreElement[];
      const els = rows.map((row, i) => coreAxEl(row, [n, i]));
      scan = { n, stateId: String(s.state_id), refs: rows.map(x => x.ref), els };
      return { app: String(s.app ?? ''), window: String(s.title ?? ''), els, truncated: Number(s.more) > 0, ms: Date.now() - t0 };
    };
    b.axAct = async (q) => {
      const s = scan, [n, i] = q.path ?? [];
      if (!s || n !== s.n || !s.refs[i]) throw new CoreRefusal('stale: that element is not from the current scan of the desktop core; scan again. Nothing was sent.', 'stale');
      const at = { ref: s.refs[i], state_id: s.stateId };
      const read = async () => coreAxEl(await verb('grab', at) as CoreElement, q.path);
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

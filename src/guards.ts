// guards.ts — rc2 RUNAWAY PROTECTION. Field 12-17: an agent looping `key cmd+n` opened 30+ TextEdit windows on a person's Mac and the loop survived a first kill and a server restart.
// The tool must make that impossible whatever an agent does. Everything here is ON by default; every limit has a lever that RAISES it (a number, visible in `info`; there is no silent off).
//   runaway guard   windows that appear (observed) > 5 per 60 s or > 12 per session  -> every further action is refused until `ack_runaway` (reason required, once per 5 minutes)
//   create repeat   the SAME window-creating input (cmd+n, cmd+t, ctrl+n, launch APP, File > New ...) more than 3 times in 60 s -> refused outright
//   repeat guard    the SAME action with the SAME arguments more than 15 times in 60 s (single characters / arrow keys: 60) -> refused; loops belong in ONE `run` script
//   stop file       one per-user file (~/.nexus-cortex/DESKTOP_STOP) plus the legacy <home>/DESKTOP_STOP: any server of this user, any install prefix or version, stops while it exists
//   panic           `nexus-desktop panic`: write the stop file, stop every registered server of this user by exact process identity (pid + start time), list anything unregistered
//   ledger          every window the server caused is recorded; `nexus-desktop cleanup --dry-run | --close` lists / closes exactly those
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface GuardLimits { newPer60: number; newPerSession: number; createRepeat: number; repeat: number; repeatSmall: number; windowMs: number; ackEveryMs: number }
export const GUARD_DEFAULTS: GuardLimits = { newPer60: 5, newPerSession: 12, createRepeat: 3, repeat: 15, repeatSmall: 60, windowMs: 60_000, ackEveryMs: 300_000 };
export function guardLimits(env: Record<string, string | undefined> = process.env): GuardLimits {
  const n = (k: string, d: number) => { const v = Number(env[k]); return Number.isFinite(v) && env[k] !== undefined && env[k] !== '' && v >= 1 ? Math.floor(v) : d; };
  return { newPer60: n('NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S', GUARD_DEFAULTS.newPer60), newPerSession: n('NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION', GUARD_DEFAULTS.newPerSession),
    createRepeat: n('NEXUS_DESKTOP_MAX_CREATE_REPEAT', GUARD_DEFAULTS.createRepeat), repeat: n('NEXUS_DESKTOP_MAX_REPEAT', GUARD_DEFAULTS.repeat), repeatSmall: n('NEXUS_DESKTOP_MAX_REPEAT_SMALL', GUARD_DEFAULTS.repeatSmall),
    windowMs: GUARD_DEFAULTS.windowMs, ackEveryMs: GUARD_DEFAULTS.ackEveryMs };
}

/** Window-creating inputs of one action (legacy action arguments): canonical ids like `key:cmd+n`, `launch:TextEdit`, `menu:File>New`, `hotkey:new_tab`. Empty = creates nothing known. */
export function createsWindow(a: any): string[] {
  if (!a || typeof a !== 'object') return [];
  const out: string[] = [];
  if (a.action === 'launch' && a.app) out.push(`launch:${a.app}`);
  if (a.action === 'key' && typeof a.text === 'string') for (const k of a.text.trim().split(/\s+/)) { const c = k.toLowerCase(); if (/^(cmd|command|ctrl|control|super)\+(shift\+)?[nt]$/.test(c) || /^(cmd|command|ctrl|control)\+(alt|opt|option)\+n$/.test(c)) out.push(`key:${c}`); }
  if (a.action === 'hotkey' && ['new', 'new_tab', 'reopen_tab'].includes(String(a.name))) out.push(`hotkey:${a.name}`);
  if (a.action === 'menu' && (Array.isArray(a.path) || typeof a.path === 'string')) { const p = (Array.isArray(a.path) ? a.path : String(a.path).split('>')).map((x: string) => String(x).trim()).filter(Boolean); if (p.length && /^new\b/i.test(p[p.length - 1])) out.push(`menu:${p.join('>')}`); }
  return out;
}
/** Single characters and navigation keys are legitimately repeated (typing, arrow keys): they get the higher limit. */
export const isSmallRepeat = (a: any) => (a?.action === 'type' && typeof a.text === 'string' && [...a.text].length === 1) || (a?.action === 'key' && typeof a.text === 'string' && /^(Left|Right|Up|Down|BackSpace|Delete|Tab|Page_Up|Page_Down|Home|End|space|[A-Za-z0-9])(\s+(Left|Right|Up|Down|BackSpace|Delete|Tab|Page_Up|Page_Down|Home|End|space|[A-Za-z0-9]))*$/i.test(a.text.trim())) || (a?.action === 'scroll');
const VOLATILE = new Set(['screenshot', 'settle_ms', 'settle_until_change', 'as', 'report_front', 'return_image', 'save', 'overwrite', 'expect_front', 'allow_front_change', 'focus_first', 'ack_reason']);
export function repeatKey(a: any): string {
  const o: Record<string, unknown> = {}; for (const k of Object.keys(a ?? {}).sort()) if (!VOLATILE.has(k) && !k.startsWith('_')) o[k] = a[k];
  return JSON.stringify(o);
}

export interface RunawayState { tripped: { at: number; kind: string; reason: string } | null; lastAck: number | null }
export class RunawayGuard {
  limits: GuardLimits; private stamps: number[] = []; sessionNew = 0; private creates = new Map<string, number[]>(); private repeats = new Map<string, number[]>();
  tripped: RunawayState['tripped'] = null; lastAck: number | null = null;
  constructor(private o: { limits?: GuardLimits; now?: () => number; file: string; log?: (row: Record<string, unknown>) => void }) {
    this.limits = o.limits ?? guardLimits();
    try { const j = JSON.parse(fs.readFileSync(o.file, 'utf8')) as RunawayState; this.tripped = j.tripped ?? null; this.lastAck = j.lastAck ?? null; } catch { /* none */ }
  }
  private now() { return (this.o.now ?? Date.now)(); }
  private save() { try { fs.mkdirSync(path.dirname(this.o.file), { recursive: true }); fs.writeFileSync(this.o.file, JSON.stringify({ tripped: this.tripped, lastAck: this.lastAck } satisfies RunawayState)); } catch { /* best effort */ } }
  private prune(m: number[]) { const cut = this.now() - this.limits.windowMs; while (m.length && m[0] < cut) m.shift(); return m; }
  describeLimits() { const l = this.limits; return `${l.newPer60} new windows per 60 s (NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S), ${l.newPerSession} per session (NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION), the same window-creating input ${l.createRepeat}x per 60 s (NEXUS_DESKTOP_MAX_CREATE_REPEAT), the same action ${l.repeat}x per 60 s / ${l.repeatSmall}x for single characters and arrow keys (NEXUS_DESKTOP_MAX_REPEAT, NEXUS_DESKTOP_MAX_REPEAT_SMALL)`; }
  private trippedMessage() {
    const t = this.tripped!; return `runaway guard: ${t.reason}. Every action is refused and NOTHING was sent until it is acknowledged: {action:"ack_runaway", reason:"<why continuing is safe>"} (a reason is required; once per ${Math.round(this.limits.ackEveryMs / 60000)} minutes), or a person raises a limit. To see and close the windows this server opened: nexus-desktop cleanup --dry-run, then --close (or {action:"cleanup", op:"list"|"close"}). Limits: ${this.describeLimits()}.`;
  }
  /** Gate one action. Returns a refusal message, or null (and records the attempt). `inScript` steps skip the repeat limits (a script is validated up front) but never the tripped state. */
  gate(a: any, inScript: boolean): string | null {
    if (this.tripped) return this.trippedMessage();
    if (inScript) return null;
    const t = this.now();
    for (const id of createsWindow(a)) {
      const m = this.prune(this.creates.get(id) ?? []); if (m.length >= this.limits.createRepeat) return `runaway guard: the window-creating input "${id}" was already used ${m.length} times in the last 60 s (limit ${this.limits.createRepeat}); a ${m.length + 1}th is refused. Never loop window-creating inputs: express the task as ONE run script (checked up front, at most 3 windows). Nothing was sent. Lever: NEXUS_DESKTOP_MAX_CREATE_REPEAT=<n>.`;
      m.push(t); this.creates.set(id, m);
    }
    const k = repeatKey(a); const lim = isSmallRepeat(a) ? this.limits.repeatSmall : this.limits.repeat; const m = this.prune(this.repeats.get(k) ?? []);
    if (m.length >= lim) return `runaway guard: the identical action ${String(a.action)} was already sent ${m.length} times in the last 60 s (limit ${lim}); another is refused. A loop belongs in ONE run script (checked as a whole before the first step), not in repeated calls. Nothing was sent. Lever: NEXUS_DESKTOP_MAX_REPEAT${isSmallRepeat(a) ? '_SMALL' : ''}=<n>.`;
    m.push(t); this.repeats.set(k, m); if (this.repeats.size > 400) { for (const [kk, v] of this.repeats) if (!this.prune(v).length) this.repeats.delete(kk); }
    return null;
  }
  /** `n` windows were observed to appear (caused or not). Trips the guard when a budget is exceeded. Returns the trip message or null. */
  noteNewWindows(n: number, what: string): string | null {
    if (n <= 0) return null; const t = this.now(); for (let i = 0; i < n; i++) this.stamps.push(t); this.prune(this.stamps); this.sessionNew += n;
    let why = '';
    if (this.stamps.length > this.limits.newPer60) why = `${this.stamps.length} new windows appeared in the last 60 s (limit ${this.limits.newPer60}; latest: ${what})`;
    else if (this.sessionNew > this.limits.newPerSession) why = `${this.sessionNew} new windows appeared in this session (limit ${this.limits.newPerSession}; latest: ${what})`;
    if (!why) return null;
    this.tripped = { at: t, kind: 'windows', reason: why }; this.save(); this.o.log?.({ action: 'runaway_tripped', ok: false, err_class: 'runaway', error: why }); return this.trippedMessage();
  }
  trip(kind: string, reason: string) { this.tripped = { at: this.now(), kind, reason }; this.save(); this.o.log?.({ action: 'runaway_tripped', ok: false, err_class: 'runaway', error: reason }); }
  ack(reason: unknown): { ok: boolean; message: string } {
    const r = typeof reason === 'string' ? reason.trim() : '';
    if (r.length < 8) return { ok: false, message: 'ack_runaway needs a reason (at least 8 characters) saying why continuing is safe, e.g. {action:"ack_runaway", reason:"the extra windows were closed with cleanup; the task needs one more"}' };
    const t = this.now();
    if (this.lastAck !== null && t - this.lastAck < this.limits.ackEveryMs) return { ok: false, message: `ack_runaway was already used ${Math.round((t - this.lastAck) / 1000)} s ago; it can be used once per ${Math.round(this.limits.ackEveryMs / 60000)} minutes. A person can raise the limits (${this.describeLimits()}) or delete ${this.o.file}.` };
    this.tripped = null; this.lastAck = t; this.stamps.length = 0; this.sessionNew = 0; this.creates.clear(); this.repeats.clear(); this.save();
    this.o.log?.({ action: 'ack_runaway', ok: true, reason: r.slice(0, 200) });
    return { ok: true, message: `runaway guard acknowledged (${r.slice(0, 120)}): counters reset, actions are allowed again. The next acknowledgement is possible in ${Math.round(this.limits.ackEveryMs / 60000)} minutes.` };
  }
  status() { return { tripped: this.tripped, new_windows_60s: this.prune(this.stamps).length, new_windows_session: this.sessionNew, limits: this.limits, last_ack: this.lastAck }; }
}

// ── windows: parse a backend.windows() listing, count what is new ─────────────────────────────────────────────────────────────
export interface WinRowInfo { key: string; app: string; title: string; id?: string }
/** X11 / Windows rows start with a window id (`123456` or `0x1f2`), macOS rows with the app name; the title is the second column. */
export function parseWindowRows(text: string): WinRowInfo[] {
  const out: WinRowInfo[] = [];
  for (const line of String(text).split('\n')) { const c = line.split('\t'); if (c.length < 2) continue; const idLike = /^(0x[0-9a-f]+|\d{4,})$/i.test(c[0]); const id = idLike ? c[0] : undefined;
    const app = idLike ? (c[3] ?? '') : c[0]; const title = c[1]; out.push({ key: id ?? `${app}\u0000${title}`, app, title, ...(id ? { id } : {}) }); }
  return out;
}
export function newWindows(prev: WinRowInfo[], next: WinRowInfo[]): WinRowInfo[] {
  const have = new Map<string, number>(); for (const r of prev) have.set(r.key, (have.get(r.key) ?? 0) + 1);
  const out: WinRowInfo[] = []; for (const r of next) { const n = have.get(r.key) ?? 0; if (n > 0) have.set(r.key, n - 1); else out.push(r); }
  return out;
}

// ── the cleanup ledger ───────────────────────────────────────────────────────────────────────────────────────────────────────
export interface LedgerRow { ts: string; app: string; title: string; id?: string; action: string; closed?: string }
export const ledgerFile = (home: string) => path.join(home, 'created-windows.jsonl');
export function readLedger(home: string): LedgerRow[] { try { return fs.readFileSync(ledgerFile(home), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } }
export function writeLedger(home: string, rows: LedgerRow[]) { fs.mkdirSync(home, { recursive: true }); fs.writeFileSync(ledgerFile(home), rows.map(r => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '')); }
export function appendLedger(home: string, row: LedgerRow) { fs.mkdirSync(home, { recursive: true }); fs.appendFileSync(ledgerFile(home), JSON.stringify(row) + '\n'); }
/** Ledger rows (not yet closed) that match a window that is still open. id-based rows match by id; others by app + title, at most as many as are open. */
export function openLedgerRows(ledger: LedgerRow[], now: WinRowInfo[]): Array<{ row: LedgerRow; win: WinRowInfo }> {
  const used = new Set<WinRowInfo>(); const out: Array<{ row: LedgerRow; win: WinRowInfo }> = [];
  for (const row of ledger) { if (row.closed) continue;
    const w = now.find(x => !used.has(x) && (row.id ? x.id === row.id : x.app === row.app && x.title === row.title)); if (w) { used.add(w); out.push({ row, win: w }); } }
  return out;
}

// ── shared stop file, server registry, panic ─────────────────────────────────────────────────────────────────────────────────
export const defaultSharedStop = () => path.join(os.homedir(), '.nexus-cortex', 'DESKTOP_STOP');
/** A stop file may carry `expires=<ISO time>` (panic --for N): once past, it is removed and ignored. Anything else is sticky. */
export function stopFileActive(file: string, now = Date.now()): boolean {
  let txt = ''; try { txt = fs.readFileSync(file, 'utf8'); } catch { return false; }
  const m = /expires=(\S+)/.exec(txt); if (m && Date.parse(m[1]) < now) { try { fs.unlinkSync(file); } catch { /* gone */ } return false; }
  return true;
}
export function processStartId(pid: number): string | null {
  try { const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); const rest = st.slice(st.lastIndexOf(')') + 2).split(' '); return `ticks:${rest[19]}`; } catch { /* not linux */ }
  try { return `lstart:${execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 4000 }).trim()}`; } catch { return null; }
}
export interface ServerEntry { pid: number; startId: string | null; version: string; home: string; script: string; started: string }
export const registryDir = (sharedStop: string) => path.join(path.dirname(sharedStop), 'desktop-servers');
export function registerServer(sharedStop: string, e: Omit<ServerEntry, 'startId' | 'pid' | 'started'>): () => void {
  const dir = registryDir(sharedStop); const pid = process.pid; const file = path.join(dir, `${pid}.json`);
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ pid, startId: processStartId(pid), started: new Date().toISOString(), ...e } satisfies ServerEntry)); } catch { return () => {}; }
  const off = () => { try { fs.unlinkSync(file); } catch { /* gone */ } };
  process.once('exit', off); return off;
}
export interface PanicDeps { sharedStop: string; extraStopFiles?: string[]; selfPid?: number; kill?: (pid: number, sig: NodeJS.Signals | 0) => void; startId?: (pid: number) => string | null; psList?: () => Array<{ pid: number; command: string }>; sleep?: (ms: number) => Promise<void>; now?: () => Date; out?: (s: string) => void }
/** `nexus-desktop panic [--for MINUTES] [--kill-legacy]` */
export async function runPanic(argv: string[], d: PanicDeps): Promise<number> {
  const out = d.out ?? ((s: string) => { process.stdout.write(`${s}\n`); }); const kill = d.kill ?? ((p: number, s: NodeJS.Signals | 0) => process.kill(p, s)); const sid = d.startId ?? processStartId; const self = d.selfPid ?? process.pid;
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms))); const forIdx = argv.indexOf('--for'); const mins = forIdx >= 0 ? Number(argv[forIdx + 1]) : NaN;
  const body = `panic ${(d.now ?? (() => new Date()))().toISOString()}${Number.isFinite(mins) && mins > 0 ? `\nexpires=${new Date((d.now ?? (() => new Date()))().getTime() + mins * 60_000).toISOString()}` : ''}\n`;
  for (const f of [d.sharedStop, ...(d.extraStopFiles ?? [])]) { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); out(`stop file written: ${f}`); } catch (e: any) { out(`could not write ${f}: ${e?.message ?? e}`); } }
  out(Number.isFinite(mins) && mins > 0 ? `the stop is time-boxed: it lapses in ${mins} min (delete the file to lift it sooner)` : 'the stop is sticky: every desktop server of this user refuses to act while the file exists, and a newly started one does too; delete the file to lift it');
  let stopped = 0; const dir = registryDir(d.sharedStop); let files: string[] = []; try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch { /* none */ }
  const known = new Set<number>();
  for (const f of files) {
    let e: ServerEntry; try { e = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }
    known.add(e.pid); if (e.pid === self) continue;
    let alive = true; try { kill(e.pid, 0); } catch { alive = false; }
    if (!alive) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* gone */ } continue; }
    const now = sid(e.pid); if (e.startId && now !== e.startId) { out(`pid ${e.pid}: NOT stopped - a different process now has this pid (start ${now} != recorded ${e.startId}); registry entry removed`); try { fs.unlinkSync(path.join(dir, f)); } catch { /* gone */ } continue; }
    try { kill(e.pid, 'SIGTERM'); } catch { /* gone */ } await sleep(300);
    let still = true; try { kill(e.pid, 0); } catch { still = false; }
    if (still && (!e.startId || sid(e.pid) === e.startId)) { try { kill(e.pid, 'SIGKILL'); } catch { /* gone */ } }
    out(`stopped desktop server pid ${e.pid} (version ${e.version}, home ${e.home}, started ${e.started})`); stopped++; try { fs.unlinkSync(path.join(dir, f)); } catch { /* gone */ }
  }
  // servers that predate the registry (rc1 and earlier): identified by their EXACT script path, listed, killed only with --kill-legacy
  const legacy = (d.psList ?? defaultPsList)().filter(p => p.pid !== self && !known.has(p.pid) && /(^|\s)\S*(@nexus-cortex\/desktop\/dist\/server\.js|packages\/desktop\/dist\/server\.js|\/bin\/nexus-desktop)(\s|$)/.test(p.command));
  for (const p of legacy) {
    if (argv.includes('--kill-legacy')) { try { kill(p.pid, 'SIGTERM'); out(`stopped unregistered desktop server pid ${p.pid}: ${p.command.slice(0, 140)}`); stopped++; } catch (e: any) { out(`could not stop pid ${p.pid}: ${e?.message ?? e}`); } }
    else out(`unregistered desktop server (older version) pid ${p.pid}: ${p.command.slice(0, 140)}  -> it honours the stop file only if it uses the same home; stop it with: nexus-desktop panic --kill-legacy`);
  }
  out(`panic done: ${stopped} server process(es) stopped.`); return 0;
}
function defaultPsList(): Array<{ pid: number; command: string }> {
  try { return execFileSync('ps', ['-u', String(os.userInfo().uid), '-o', 'pid=,command='], { encoding: 'utf8', timeout: 5000 }).split('\n').map(l => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map(m => ({ pid: Number(m![1]), command: m![2] })); } catch { return []; }
}

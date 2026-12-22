// windows.ts — the Windows backend of the `desktop` tool (0.14). STATUS: tested on hosted Windows Server 2022 / 2025 runners (elevated console session, 1920x1080) with the field kit
// (test/field-windows.mjs); also unit-tested against a protocol fake (test/windows.mjs + test/fake-win-helper.mjs). NOT covered yet: a normal (non-elevated) user session,
// Windows 10 / 11, several monitors, display scaling above 100 %, an elevated front window (UIPI), the UAC / secure desktop, a locked session. CAPABILITY_TABLE.windows says 'yes' only for what a field run has passed.
//
// One long-lived PowerShell process (guest/nexus-desktop-win.ps1) is started on first use and kept for the life of the server. It compiles a small C# class with
// Add-Type (no native build toolchain, no npm dependency) and answers line-delimited JSON on stdin / stdout: SendInput (mouse, keys, Unicode typing), GDI screen capture
// and a raw-buffer hash, EnumWindows / foreground / focus (AttachThreadInput workaround, honest failure), UI Automation (System.Windows.Automation), clipboard paste,
// and detection of the secure desktop / locked or disconnected session / UIPI (an elevated target a normal process cannot drive).
// Everything the other backends get from desktop.ts — lease, failsafe, stop file, allow-list, audit, the dialog watchdog, the step interpreter — wraps this backend
// unchanged: the backend itself never decides whether an action is allowed.
import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DesktopBackend, TypeOpts } from '../backend.js';
import type { AxEl, AxTree, DeskState, DeskWin, StackWin } from '../observe.js';
import { WIN_PROTOCOL_VERSION, chooseShell, decodeResponse, encodeRequest, formatDoctor, mapHelperError, modFor, parseHelperError, parseWinCombo, planToArgs, shellArgs, splitLines,
  splitTypeText, toAxEl, wheelDelta, type WinDoctor, type WinOk, type WinRequest } from './windows-protocol.js';

export interface HelperSpawn { cmd: string; args: string[]; env?: NodeJS.ProcessEnv }
export interface WindowsBackendOptions {
  /** how to start the helper process (tests substitute a node script that speaks the same protocol) */
  spawnHelper?: () => HelperSpawn;
  /** per-request timeout (ms); a request that exceeds it kills the helper (restarted on the next call) */
  timeoutMs?: number;
  /** ms to wait for the helper's ready line (PowerShell start + Add-Type compile) */
  startTimeoutMs?: number;
  env?: Record<string, string | undefined>;
}
type Pending = { resolve: (r: WinOk) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; op: string };

/** The helper process: spawn on demand, one request at a time, timeouts, restart after a crash (at most 3 restarts in 60 s). */
export class WinHelperClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private starting: Promise<Record<string, unknown>> | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1; private buf = ''; private stderrTail = '';
  private chain: Promise<unknown> = Promise.resolve();
  private starts: number[] = [];
  ready: Record<string, unknown> | null = null;
  constructor(private o: WindowsBackendOptions & { spawn: () => HelperSpawn }) {}
  get alive() { return !!this.child && this.child.exitCode === null && !this.child.killed; }
  get pid() { return this.child?.pid ?? null; }
  get restarts() { return Math.max(0, this.starts.length - 1); }

  private start(): Promise<Record<string, unknown>> {
    if (this.starting) return this.starting;
    const now = Date.now(); this.starts = this.starts.filter(t => now - t < 60_000);
    if (this.starts.length >= 4) return Promise.reject(new Error(`the Windows helper keeps crashing (${this.starts.length} starts in 60 s). Last stderr: ${this.stderrTail.trim().slice(-300) || '(none)'}. Run "nexus-desktop doctor".`));
    this.starts.push(now);
    const sp = this.o.spawn(); this.buf = ''; this.stderrTail = '';
    this.starting = new Promise<Record<string, unknown>>((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams;
      try { child = spawn(sp.cmd, sp.args, { env: sp.env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }) as ChildProcessWithoutNullStreams; }
      catch (e: any) { this.starting = null; return reject(new Error(`cannot start the Windows helper (${sp.cmd}): ${e?.message ?? e}`)); }
      this.child = child; let settled = false;
      const fail = (m: string) => { if (settled) return; settled = true; clearTimeout(t); this.starting = null; try { child.kill(); } catch { /* gone */ } reject(new Error(m)); };
      const t = setTimeout(() => fail(`the Windows helper did not become ready within ${Math.round((this.o.startTimeoutMs ?? 45_000) / 1000)} s (PowerShell start + C# compile). stderr: ${this.stderrTail.trim().slice(-400) || '(none)'}`), this.o.startTimeoutMs ?? 45_000);
      child.on('error', (e: any) => fail(`cannot start the Windows helper (${sp.cmd}): ${e?.code === 'ENOENT' ? 'not found on PATH' : e?.message ?? e}`));
      child.stderr.on('data', (d: Buffer) => { this.stderrTail = (this.stderrTail + d.toString('utf8')).slice(-4000); });
      child.stdout.on('data', (d: Buffer) => {
        const { lines, rest } = splitLines(this.buf + d.toString('utf8')); this.buf = rest;
        for (const l of lines) {
          const m = decodeResponse(l); if (!m) continue;
          if ('ready' in m) { if (!settled) { settled = true; clearTimeout(t); this.ready = m as Record<string, unknown>; resolve(m as Record<string, unknown>); } continue; }
          const p = this.pending.get(m.id); if (!p) continue;
          this.pending.delete(m.id); clearTimeout(p.timer);
          if (m.ok) p.resolve(m); else { const e = parseHelperError(String((m as any).error ?? 'failed')); const code = (m as any).code ?? e.code; p.reject(Object.assign(new Error(mapHelperError(code, e.message)), { code })); }
        }
      });
      child.on('exit', (code, sig) => {
        if (this.child === child) { this.child = null; this.starting = null; }
        const why = `the Windows helper exited (${sig ?? `code ${code}`}); stderr: ${this.stderrTail.trim().slice(-300) || '(none)'}`;
        fail(why);
        for (const [id, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error(`${why} — during "${p.op}"`)); this.pending.delete(id); }
      });
    });
    return this.starting;
  }
  /** One request. Requests are serialised (the helper answers one at a time). A timeout kills the helper; the next call starts a fresh one. */
  call(op: WinRequest['op'], args: Record<string, unknown> = {}, timeoutMs?: number): Promise<WinOk> {
    const run = async (): Promise<WinOk> => {
      if (!this.alive || !this.ready) { this.ready = null; await this.start(); }
      const id = this.nextId++; const ms = timeoutMs ?? this.o.timeoutMs ?? 15_000;
      return new Promise<WinOk>((resolve, reject) => {
        const timer = setTimeout(() => { this.pending.delete(id); this.kill(); reject(new Error(`the Windows helper did not answer "${op}" within ${Math.round(ms / 1000)} s and was stopped (it restarts on the next call)`)); }, ms);
        this.pending.set(id, { resolve, reject, timer, op });
        try { this.child!.stdin.write(encodeRequest({ id, op, ...args } as WinRequest)); }
        catch (e: any) { this.pending.delete(id); clearTimeout(timer); reject(new Error(`cannot write to the Windows helper: ${e?.message ?? e}`)); }
      });
    };
    const p = this.chain.then(run, run); this.chain = p.catch(() => undefined); return p;
  }
  kill() { const c = this.child; this.child = null; this.starting = null; this.ready = null; if (c) { try { c.stdin.end(); } catch { /* closed */ } try { c.kill(); } catch { /* gone */ } } }
  async close() {
    if (this.alive) { try { await Promise.race([this.call('exit', {}, 2000), new Promise(r => setTimeout(r, 2500))]); } catch { /* killed below */ } }
    this.kill();
  }
}

/** Where the helper script lives: next to dist/ in the installed package (guest/nexus-desktop-win.ps1). */
export function helperScriptPath(): string { return fileURLToPath(new URL('../guest/nexus-desktop-win.ps1', import.meta.url)); }
const onPathWin = (cmd: string) => { try { execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' }); return true; } catch { return false; } };

/** The default helper start: Windows PowerShell 5.1 first, pwsh as the fallback, NEXUS_DESKTOP_WIN_POWERSHELL overrides. */
export function defaultHelperSpawn(env: Record<string, string | undefined> = process.env): HelperSpawn {
  const sh = chooseShell(env, onPathWin);
  if (!sh) throw new Error('no PowerShell found (powershell.exe / pwsh): the Windows backend needs Windows PowerShell 5.1 (part of Windows 10 / 11) or PowerShell 7');
  return { cmd: sh.cmd, args: shellArgs(helperScriptPath()), env: { ...process.env, ...(env === process.env ? {} : env as NodeJS.ProcessEnv) } };
}

const NOT_WINDOWS = 'the Windows backend runs on Windows only (NEXUS_DESKTOP=real on a Windows host or in a Windows VM)';
export function windowsBackend(apps: string[], o: WindowsBackendOptions = {}): DesktopBackend & { client: WinHelperClient; doctor(): Promise<WinDoctor> } {
  const env = o.env ?? process.env;
  if (!o.spawnHelper && process.platform !== 'win32') throw new Error(NOT_WINDOWS);
  const client = new WinHelperClient({ ...o, spawn: o.spawnHelper ?? (() => defaultHelperSpawn(env)) });
  const call = (op: WinRequest['op'], a: Record<string, unknown> = {}, ms?: number) => client.call(op, a, ms);
  const num = (v: unknown) => Number(v) || 0;
  const allowed = (app: string) => apps.some(a => a === app || a.toLowerCase() === app.toLowerCase() || path.win32.basename(a).toLowerCase().replace(/\.exe$/, '') === path.win32.basename(app).toLowerCase().replace(/\.exe$/, ''));
  const rowOf = (w: any): DeskWin => ({ id: String(w.id), app: String(w.proc ?? '?'), title: String(w.title ?? ''), cls: String(w.cls ?? ''), ...(num(w.pid) > 0 ? { pid: num(w.pid) } : {}), x: num(w.x), y: num(w.y), w: num(w.w), h: num(w.h), ...(w.min ? { min: true } : {}) });
  const b: DesktopBackend & { client: WinHelperClient; doctor(): Promise<WinDoctor> } = {
    name: `windows (powershell helper)`,
    client,
    async size() { const r = await call('size'); return { w: num(r.w), h: num(r.h) }; },
    async capture(w, h, region) {
      const r = await call('capture', { w, h, ...(region ? { region } : {}) }, 25_000);
      return Buffer.from(String(r.png), 'base64');
    },
    async hash(region) { const r = await call('hash', region ? { region } : {}); return String(r.hash); },
    async frontSig() { const r = await call('front'); return String((r.fg as any)?.id ?? ''); },
    async frontFrame() { const r = await call('front'); const f: any = r.fg; return f && num(f.w) > 0 ? [num(f.x), num(f.y), num(f.x) + num(f.w), num(f.y) + num(f.h)] as [number, number, number, number] : null; },
    async closeWindow(w) { if (!w.id) throw new Error('closeWindow needs a window id on Windows'); await call('close', { target: w.id }); },
    async move(p) { await call('move', { x: p.x, y: p.y }); },
    async click(p, button, count) { await call('click', { x: p.x, y: p.y, button, count }); },
    async drag(a, c) { await call('drag', { x1: a.x, y1: a.y, x2: c.x, y2: c.y }, 20_000); },
    async scroll(p, dir, amount) { const d = wheelDelta(dir, amount); await call('scroll', { x: p.x, y: p.y, vertical: d.vertical, horizontal: d.horizontal }); },
    async type(text: string, opts?: TypeOpts) {
      if (opts?.via === 'paste') {
        const plan = parseWinCombo(opts.pasteKey ?? 'ctrl+v', env);
        await call('paste', { text, ...planToArgs(plan) }, 20_000); return;
      }
      const delay = Math.max(0, Math.min(500, opts?.charDelayMs ?? 0));
      for (const piece of splitTypeText(text)) {
        if (piece.kind === 'text') await call('type', { text: piece.text, delay }, 15_000 + piece.text.length * (delay + 4));
        else await call('key', planToArgs(parseWinCombo(piece.name, env)));
      }
    },
    async key(combo) { for (const k of combo.trim().split(/\s+/).filter(Boolean)) await call('key', planToArgs(parseWinCombo(k, env))); },
    async cursor() { const r = await call('cursor'); return { x: num(r.x), y: num(r.y) }; },
    async launch(app) {
      if (!allowed(app)) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(', ')}); set NEXUS_BROWSER_DESKTOP_APPS to change it`);
      await call('launch', { app });
    },
    async windows() {
      const r = await call('windows'); const rows = (r.windows as any[]) ?? [];
      return rows.map(w => `${w.id}\t${w.title}\t${num(w.x)},${num(w.y)} ${num(w.w)}x${num(w.h)}\t${w.proc}`).join('\n') || '(no visible windows)';
    },
    // 0.15 state-bound actions: the `windows` op is EnumWindows, which lists top-level windows from the topmost down (z-order); minimised ones carry `min`. Only visible, non-cloaked windows WITH A TITLE are listed.
    async windowStack(): Promise<StackWin[]> {
      const r = await call('windows');
      return ((r.windows as any[]) ?? []).map(w => ({ id: String(w.id), app: String(w.proc ?? ''), ...(num(w.pid) > 0 ? { pid: num(w.pid) } : {}), title: String(w.title ?? ''), x: num(w.x), y: num(w.y), w: num(w.w), h: num(w.h), ...(w.min ? { min: true } : {}) }));
    },
    async focus(target, opts) {
      const r = await call('focus', { target, ...(opts?.title ? { title: opts.title } : {}) }, 10_000);
      if (r.reshown) return 'the window was hidden after the focus and was shown again';
    },
    async permissions() { return {}; },   // no macOS-style permissions on Windows (UIPI is checked per input, see mapHelperError)
    async state(): Promise<DeskState> {
      const r = await call('state'); const fg: any = r.fg ?? null;
      const windows = ((r.windows as any[]) ?? []).map(rowOf);
      return { app: String(fg?.proc ?? ''), window: String(fg?.title ?? ''), fgCls: String(fg?.cls ?? ''), ...(fg?.id !== undefined && fg?.id !== null && String(fg.id) ? { frontId: String(fg.id) } : {}), windows, apps: [...new Set(windows.map(w => w.app))], focus: null };
    },
    async blocked() { const r = await call('blocked'); return (r.blocked as any) ?? null; },
    // No systemDialogs(): its wording is macOS-specific. A blocked desktop (secure desktop / locked or disconnected session) is reported by the helper on every input and capture
    // call (mapHelperError), by blocked(), by `context` and by doctor.
    async axScan(q): Promise<AxTree> {
      const r = await call('ui_scan', { window: q.window ?? '', app: q.app ?? '', max: q.max ?? 250, depth: q.depth ?? 12, budget_ms: q.budget_ms ?? 6000 }, (q.budget_ms ?? 6000) + 15_000);
      return { app: String(r.app ?? ''), window: String(r.window ?? ''), els: ((r.els as any[]) ?? []).map(toAxEl), truncated: !!r.truncated, timed_out: !!r.timed_out, ms: num(r.ms) };
    },
    async axAct(q): Promise<AxEl & { ok: boolean; note?: string }> {
      const r = await call('ui_act', { window: q.window, app: q.app, path: q.path, act: q.act, ...(q.value !== undefined ? { value: q.value } : {}) }, 20_000);
      const el = toAxEl({ ...(r.el as any), n: r.n });
      return { ...el, ok: true, note: String(r.how ?? '') };
    },
    async doctor(): Promise<WinDoctor> {
      const r: any = await call('doctor'); const ping: any = client.ready ?? {};
      const notes: string[] = [];
      if (!r.uia) notes.push(`UI Automation is unavailable${r.uia_error ? `: ${String(r.uia_error).slice(0, 200)}` : ''}; screenshots, keys, mouse, windows still work`);
      if (r.dpi !== 'per-monitor-v2') notes.push('DPI awareness is not per-monitor-v2: on a scaled display (125% / 150%) coordinates are logical, not physical pixels');
      if (ping.protocol !== undefined && ping.protocol !== WIN_PROTOCOL_VERSION) notes.push(`helper protocol ${ping.protocol} differs from the backend's ${WIN_PROTOCOL_VERSION}: reinstall the package`);
      return { shell: String(r.shell), powershell: String(r.powershell), clr: String(r.clr), uia: !!r.uia, dpi: String(r.dpi), screen: String(r.screen), elevated_self: !!r.elevated_self,
        elevated_foreground: r.elevated_foreground === null || r.elevated_foreground === undefined ? null : !!r.elevated_foreground, session: String(r.session), blocked: r.blocked ? `${r.blocked.kind}: ${r.blocked.note}` : null, monitors: num(r.monitors), notes };
    },
    async close() { await client.close(); },
  };
  return b;
}

/** `nexus-desktop doctor` on Windows: start the helper, print the rows (or JSON). Returns the process exit code. */
export async function runWindowsDoctor(argv: string[], log: (s: string) => void = console.log): Promise<number> {
  const json = argv.includes('--json');
  let b: ReturnType<typeof windowsBackend> | null = null;
  try {
    b = windowsBackend([]); const d = await b.doctor();
    log(json ? JSON.stringify(d, null, 1) : ['nexus-desktop doctor (Windows backend: tested on hosted Windows Server 2022 / 2025 runners, elevated console session, 1920x1080; not yet covered: a normal non-elevated user session, Windows 10 / 11, several monitors, display scaling above 100 %, an elevated front window, the UAC / secure desktop, a locked session)', ...formatDoctor(d)].join('\n'));
    return d.uia && d.dpi && !d.blocked ? 0 : 1;
  } catch (e: any) { log(`doctor: ${String(e?.message ?? e)}`); return 2; }
  finally { try { await b?.close?.(); } catch { /* best effort */ } }
}
export { modFor };

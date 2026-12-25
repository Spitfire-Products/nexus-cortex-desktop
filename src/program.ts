// program.ts — the STEP PROGRAM concern of the desktop tool (0.14): compile a script into a typed Program, and interpret it through an interface.
// The interpreter is PURE: it never touches a screen, a process or a clock. Everything it needs comes through `ProgramIO` (act one step, read the
// front window / window list / an accessibility element / a region hash, take a frame, sleep, now). The same interpreter therefore runs
//   - in the MCP server (desktop.ts builds a ProgramIO over the guarded `act`), and later
//   - inside a database module's scheduled reducer / beside it (docs/desktop-world.md), with ProgramIO backed by tables (state reads) and
//     an `input_request` queue (act calls).
// A program is validated up front (compile errors are collected for the WHOLE script before the first step runs).
import { parseLine, substitute, type Cond, type Region4, type ReturnMode, type ScriptStep, MACRO_NAME } from './desktop-script.js';
import { toRequest, type AppRequest, type InputRequest } from './act.js';
import { describeWindowProblems, isWindowNoteLine, windowListProblems } from './axwindows.js';

export type StepBase = { n: number; line: number; label: string; display: string };   // n = 1-based position in the flat program; label = "L3" or "macro:L2"
export type Step =
  | (StepBase & { kind: 'act'; action: string; req: InputRequest | AppRequest })
  | (StepBase & { kind: 'wait_change'; region?: Region4; timeoutMs: number })
  | (StepBase & { kind: 'wait_until'; cond: Cond; timeoutMs: number })
  | (StepBase & { kind: 'if'; cond: Cond; then: Step[]; else: Step[] })
  | (StepBase & { kind: 'error'; message: string });
/** 'L5' -> 'line 5'; 'm:L2' (a line inside macro m) -> 'macro m line 2' */
export const humanLabel = (l: string) => { const m = /^(?:(.+):)?L(\d+)$/.exec(l); return m ? `${m[1] ? `macro ${m[1]} ` : ''}line ${m[2]}` : l; };
export type CompileError = { line: number; label: string; message: string };
export interface Program { steps: Step[]; ret: { mode: ReturnMode; region?: Region4 } | null; errors: CompileError[]; stepCount: number }
export interface CompileOpts { core?: boolean; vars?: Record<string, string>; readMacro?: (name: string) => { script: string; vars?: Record<string, string> } | null }

const quiet = (st: ScriptStep & { kind: 'action' }): string => {
  const a = st.action as any; const verb = st.src.split(/\s+/)[0];
  return a.action === 'type' || a.action === 'fill_field' || a.action === 'set_value' ? `${verb} (${String(a.text ?? '').length} chars)` : st.src.slice(0, 90);   // never echo typed text
};

/** Compile a script (with macros expanded inline, `set` lines and ${vars} resolved) into a Program. Collects EVERY error; never throws. */
export function compileProgram(src: string, o: CompileOpts = {}): Program {
  const errors: CompileError[] = []; let n = 0; let ret: Program['ret'] = null;
  const mk = (line: number, label: string, display: string): StepBase => ({ n: ++n, line, label, display });
  const expand = (text: string, vars: Record<string, string>, depth: number, macro: string | null, into: Step[], inIf: boolean): void => {
    let target: Step[] = into, cur: (Step & { kind: 'if' }) | null = null, sawElse = false;
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const ln = i + 1, label = macro ? `${macro}:L${ln}` : `L${ln}`;
      const fail = (message: string) => { errors.push({ line: ln, label, message }); target.push({ ...mk(ln, label, lines[i].trim().slice(0, 60)), kind: 'error', message }); };
      let st: ScriptStep | null;
      try { st = parseLine(substitute(lines[i], vars, ln), ln, { core: o.core }); } catch (e: any) { fail(String(e?.message ?? e).replace(/^line \d+: /, '')); continue; }
      if (!st) continue;
      switch (st.kind) {
        case 'set': vars[st.name] = st.value; continue;
        case 'macro': {
          if (depth >= 5) { fail('macro nesting deeper than 5 (a macro calling itself?)'); continue; }
          if (!MACRO_NAME.test(st.name)) { fail(`bad macro name "${st.name}"`); continue; }
          const m = o.readMacro?.(st.name) ?? null; if (!m) { fail(`no saved macro "${st.name}" — macro {op:"list"} shows the saved ones`); continue; }
          expand(m.script, { ...(m.vars ?? {}), ...vars, ...st.vars }, depth + 1, st.name, target, inIf || !!cur); continue;
        }
        case 'if':
          if (cur || inIf) { fail('if inside if: one level only (no nesting, no loops)'); continue; }
          cur = { ...mk(ln, label, st.src.slice(0, 60)), kind: 'if', cond: st.cond, then: [], else: [] }; sawElse = false; into.push(cur); target = cur.then; continue;
        case 'else':
          if (!cur) { fail('else without a matching if'); continue; } if (sawElse) { fail('a second else for the same if'); continue; }
          sawElse = true; target = cur.else; continue;
        case 'end': if (!cur) { fail('end without a matching if'); continue; } cur = null; target = into; continue;
        case 'return': if (cur || inIf) { fail('return inside an if block: put it at the top level'); continue; } ret = { mode: st.mode, ...(st.region ? { region: st.region } : {}) }; continue;
        case 'wait_window': target.push({ ...mk(ln, label, st.src.slice(0, 60)), kind: 'wait_until', cond: { kind: 'window', pattern: st.pattern }, timeoutMs: st.timeoutS * 1000 }); continue;
        case 'wait_until': target.push({ ...mk(ln, label, st.src.slice(0, 60)), kind: 'wait_until', cond: st.cond, timeoutMs: st.timeoutMs }); continue;
        case 'wait_change': target.push({ ...mk(ln, label, st.src.slice(0, 60)), kind: 'wait_change', ...(st.region ? { region: st.region } : {}), timeoutMs: st.timeoutMs }); continue;
        case 'action': target.push({ ...mk(ln, label, quiet(st)), kind: 'act', action: String((st.action as any).action), req: toRequest(`s${n + 1}`, st.action as any) }); continue;
      }
    }
    if (cur) { const l = (cur as any).line; errors.push({ line: l, label: (cur as any).label, message: 'if without a matching end' }); }
  };
  const steps: Step[] = [];
  expand(src, { ...(o.vars ?? {}) }, 0, null, steps, false);
  return { steps, ret, errors, stepCount: n };
}

// ── the interpreter ───────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface Frame { png: Buffer; width: number; height: number; label?: string }
export interface ActOutcome { text?: string; frames?: Frame[] }
export interface FrontInfo { app: string; window: string }
export interface ProgramIO {
  /** Perform ONE acting / reading step through the host's guarded executor. Throws an Error to fail the step. */
  act(step: Step & { kind: 'act' }): Promise<ActOutcome>;
  front(): Promise<FrontInfo>;
  windows(): Promise<string>;
  /** An accessibility element by role + label (null = this backend cannot read elements). */
  element(c: { role?: string; label: string }): Promise<{ found: boolean; enabled: boolean } | null>;
  /** A CHEAP hash of the screen or a region (screenshot pixels): no PNG encode. */
  hash(region?: Region4): Promise<string>;
  /** The run's ONE final observation. */
  observe(mode: ReturnMode, region?: Region4): Promise<{ text?: string; frame?: Frame }>;
  sleep(ms: number): Promise<void>;
  now(): number;
}
export type StepStatus = 'ok' | 'failed' | 'skipped' | 'timeout' | 'unknown';   // unknown: the host marked the error `unknownOutcome` (it may have happened)
export interface StepResult { n: number; line: number; label: string; display: string; kind: string; status: StepStatus; ms: number; note?: string }
export interface RunReport {
  ok: boolean; steps: StepResult[]; frames: Frame[]; texts: string[]; ms: number;
  final?: { mode: ReturnMode; text?: string; frame?: Frame };
  failure?: { step: StepResult; message: string; front?: FrontInfo; at?: [number, number] };
  compileErrors?: CompileError[];
}
export interface RunOpts { maxMs?: number; maxFrames?: number }

/** A window pattern matches when it matches a whole row of the window list OR any tab-separated column of it (so `^Save As$` matches a title, and `\\tSave\\t` still matches across columns). */
export const windowMatch = (text: string, rx: RegExp): boolean => text.split('\n').some(l => !isWindowNoteLine(l) && (rx.test(l) || l.split('\t').some(c => rx.test(c))));   // rc4: the "(no windows ...)" and WINDOW LIST INCOMPLETE lines are notes, not windows
const rkey = (r?: Region4) => (r ? r.join(',') : 'full');
/** Region keys whose "changed since before the last act" the steps after index i (up to the next act) will ask for. */
function baselinesNeeded(block: Step[], i: number): Set<string> {
  const need = new Set<string>(); const condKey = (c: Cond) => { if (c.kind === 'changed') need.add(rkey(c.region)); };
  for (let j = i + 1; j < block.length; j++) {
    const s = block[j];
    if (s.kind === 'act') break;
    if (s.kind === 'wait_change') need.add(rkey(s.region));
    else if (s.kind === 'wait_until') condKey(s.cond);
    else if (s.kind === 'if') { condKey(s.cond); for (const t of [...s.then, ...s.else]) { if (t.kind === 'wait_change') need.add(rkey(t.region)); else if (t.kind === 'wait_until') condKey(t.cond); } }
  }
  return need;
}
const pointOf = (s: Step): [number, number] | undefined => {
  if (s.kind !== 'act') return undefined; const r: any = s.req;
  const t = r.kind === 'click' ? r.target : r.kind === 'scroll' ? r.target : r.kind === 'drag' ? r.from : r.kind === 'app' ? (r.args.coordinate ? { x: r.args.coordinate[0], y: r.args.coordinate[1] } : undefined) : undefined;
  return t && typeof t.x === 'number' && t.x >= 0 ? [t.x, t.y] : undefined;
};
class StepFailure extends Error { constructor(public status: StepStatus, msg: string) { super(msg); } }

export async function runProgram(p: Program, io: ProgramIO, opts: RunOpts = {}): Promise<RunReport> {
  const t0 = io.now(); const maxMs = opts.maxMs ?? 300_000, maxFrames = opts.maxFrames ?? 6;
  const rep: RunReport = { ok: false, steps: [], frames: [], texts: [], ms: 0 };
  if (p.errors.length) { rep.compileErrors = p.errors; rep.ms = io.now() - t0; return rep; }   // validated up front: nothing runs when anything is wrong
  const baselines = new Map<string, string>(); let lastAct: StepResult | null = null;

  const evalCond = async (c: Cond): Promise<{ v: boolean; why: string }> => {
    switch (c.kind) {
      case 'front': { const f = await io.front(); return { v: new RegExp(c.pattern, 'i').test(`${f.app} ${f.window}`), why: `front is "${f.app}${f.window ? ` — ${f.window}` : ''}"` }; }
      case 'title': { const f = await io.front(); return { v: new RegExp(c.pattern, 'i').test(f.window), why: `front window is "${f.window}"` }; }
      case 'window': case 'no_window': {
        const w = await io.windows(); const hit = windowMatch(w, new RegExp(c.pattern, 'i')); const probs = windowListProblems(w);
        // rc4: a list that could not be read for some app cannot prove a window is ABSENT: "no_window" fails the step (named), "window" keeps waiting and says what it could not see
        if (!hit && probs.length) {
          if (c.kind === 'no_window') throw new StepFailure('failed', `cannot confirm that no window matches /${c.pattern}/: the window list is incomplete (${describeWindowProblems(probs)})`);
          return { v: false, why: `no window matches /${c.pattern}/ in the part of the list that could be read (incomplete: ${describeWindowProblems(probs)})` };
        }
        return { v: c.kind === 'window' ? hit : !hit, why: `${hit ? 'a' : 'no'} window matches /${c.pattern}/` }; }
      case 'element': case 'enabled': {
        const e = await io.element({ role: c.role, label: c.label });
        if (e === null) throw new StepFailure('failed', 'this backend cannot read accessibility elements');
        return { v: c.kind === 'element' ? e.found : e.found && e.enabled, why: e.found ? `element found${e.enabled ? ', enabled' : ', DISABLED'}` : 'element not found' };
      }
      case 'changed': {
        const k = rkey(c.region); const base = baselines.get(k); const h = await io.hash(c.region);
        if (base === undefined) { baselines.set(k, h); return { v: false, why: 'no earlier acting step to compare with (baseline taken now)' }; }
        return { v: h !== base, why: h !== base ? 'region differs' : 'region unchanged' };
      }
    }
  };
  const poll = async (s: Step & { kind: 'wait_until' | 'wait_change' }) => {
    const cheap = s.kind === 'wait_change' || (s.kind === 'wait_until' && (s.cond.kind === 'changed'));
    const gap = cheap ? 50 : s.kind === 'wait_until' && (s.cond.kind === 'element' || s.cond.kind === 'enabled') ? 400 : 120; const end = io.now() + s.timeoutMs; let why = '';
    if (s.kind === 'wait_change') {
      const k = rkey(s.region); let base = baselines.get(k); if (base === undefined) { base = await io.hash(s.region); baselines.set(k, base); }
      for (;;) { const h = await io.hash(s.region); if (h !== base) { baselines.set(k, h); return `changed after ${s.timeoutMs - Math.max(0, end - io.now())} ms`; }
        if (io.now() >= end) throw new StepFailure('timeout', `the ${s.region ? 'region' : 'screen'} did not change within ${s.timeoutMs} ms`);
        await io.sleep(Math.min(gap, Math.max(0, end - io.now()))); }
    }
    for (;;) {
      const r = await evalCond(s.cond); why = r.why; if (r.v) return why;
      if (io.now() >= end) throw new StepFailure('timeout', `condition ${s.cond.kind}${'pattern' in s.cond ? ` /${s.cond.pattern}/` : 'label' in s.cond ? ` "${s.cond.label}"` : ''} did not hold within ${s.timeoutMs} ms (last: ${why})`);
      await io.sleep(Math.min(gap, Math.max(0, end - io.now())));
    }
  };

  const runBlock = async (block: Step[]): Promise<void> => {
    for (let i = 0; i < block.length; i++) {
      const s = block[i]; const ts = io.now();
      if (ts - t0 > maxMs) throw Object.assign(new StepFailure('timeout', `the run exceeded its ${maxMs} ms limit`), { step: s });
      const res: StepResult = { n: s.n, line: s.line, label: s.label, display: s.display, kind: s.kind === 'act' ? s.action : s.kind, status: 'ok', ms: 0 };
      rep.steps.push(res);
      try {
        if (s.kind === 'error') throw new StepFailure('failed', s.message);
        if (s.kind === 'act') {
          for (const k of baselinesNeeded(block, i)) baselines.set(k, await io.hash(k === 'full' ? undefined : (k.split(',').map(Number) as Region4)));
          const out = await io.act(s); lastAct = res;
          // explicit images (zoom / screenshot / shot lines) have their own cap (6); automatic ones (a fill_field zoom, only with NEXUS_DESKTOP_RUN_FILL_ZOOM=1) keep the old cap of 3
          const explicit = /^(zoom|screenshot|shot)$/.test(s.action);
          for (const f of out.frames ?? []) { const have = rep.frames.filter(x => (x as any).__explicit === explicit).length;
            if (have < (explicit ? maxFrames : 3)) rep.frames.push(Object.assign({ ...f, label: f.label ?? `[${humanLabel(s.label)}: ${s.action}]` }, { __explicit: explicit })); }
          if (out.text) { rep.texts.push(out.text); res.note = out.text.split('\n')[0].slice(0, 100); }
        } else if (s.kind === 'wait_change' || s.kind === 'wait_until') res.note = await poll(s);
        else if (s.kind === 'if') {
          const r = await evalCond(s.cond); res.note = `${r.v ? 'true' : 'false'} (${r.why})`;
          res.ms = io.now() - ts; await runBlock(r.v ? s.then : s.else); continue;
        }
        res.ms = io.now() - ts;
      } catch (e: any) {
        res.ms = io.now() - ts; res.status = e instanceof StepFailure ? e.status : e?.unknownOutcome ? 'unknown' : 'failed'; res.note = String(e?.message ?? e).slice(0, 300);
        (res as any).__s = s; throw e;
      }
    }
  };
  try { await runBlock(p.steps); rep.ok = true; }
  catch (e: any) {
    const failed = [...rep.steps].reverse().find(r => r.status === 'failed' || r.status === 'timeout' || r.status === 'unknown');
    if (failed) { const s = (failed as any).__s as Step | undefined; delete (failed as any).__s;
      let front: FrontInfo | undefined; try { front = await io.front(); } catch { /* unknown */ }
      rep.failure = { step: failed, message: String(e?.message ?? e), ...(front ? { front } : {}), ...(s && pointOf(s) ? { at: pointOf(s)! } : {}) }; }
    else rep.failure = { step: { n: 0, line: 0, label: '?', display: '', kind: 'run', status: 'failed', ms: 0 }, message: String(e?.message ?? e) };
  }
  for (const r of rep.steps) delete (r as any).__s;
  if (rep.ok) {
    const mode = p.ret?.mode; if (mode && mode !== 'none') { try { rep.final = { mode, ...(await io.observe(mode, p.ret?.region)) }; } catch (e: any) { rep.final = { mode, text: `(final observation failed: ${String(e?.message ?? e).slice(0, 160)})` }; } }
    else if (mode === 'none') rep.final = { mode: 'none' };
  }
  rep.ms = io.now() - t0; return rep;
}

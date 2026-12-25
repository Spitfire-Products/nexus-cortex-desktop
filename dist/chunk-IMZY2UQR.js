import {
  toRequest
} from "./chunk-TK6Q77J4.js";
import {
  MACRO_NAME,
  parseLine,
  substitute
} from "./chunk-X4BAL5BW.js";
import {
  describeWindowProblems,
  isWindowNoteLine,
  windowListProblems
} from "./chunk-QX2ZTZWU.js";

// src/program.ts
var humanLabel = (l) => {
  const m = /^(?:(.+):)?L(\d+)$/.exec(l);
  return m ? `${m[1] ? `macro ${m[1]} ` : ""}line ${m[2]}` : l;
};
var quiet = (st) => {
  const a = st.action;
  const verb = st.src.split(/\s+/)[0];
  return a.action === "type" || a.action === "fill_field" || a.action === "set_value" ? `${verb} (${String(a.text ?? "").length} chars)` : st.src.slice(0, 90);
};
function compileProgram(src, o = {}) {
  const errors = [];
  let n = 0;
  let ret = null;
  const mk = (line, label, display) => ({ n: ++n, line, label, display });
  const expand = (text, vars, depth, macro, into, inIf) => {
    let target = into, cur = null, sawElse = false;
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const ln = i + 1, label = macro ? `${macro}:L${ln}` : `L${ln}`;
      const fail = (message) => {
        errors.push({ line: ln, label, message });
        target.push({ ...mk(ln, label, lines[i].trim().slice(0, 60)), kind: "error", message });
      };
      let st;
      try {
        st = parseLine(substitute(lines[i], vars, ln), ln, { core: o.core });
      } catch (e) {
        fail(String(e?.message ?? e).replace(/^line \d+: /, ""));
        continue;
      }
      if (!st) continue;
      switch (st.kind) {
        case "set":
          vars[st.name] = st.value;
          continue;
        case "macro": {
          if (depth >= 5) {
            fail("macro nesting deeper than 5 (a macro calling itself?)");
            continue;
          }
          if (!MACRO_NAME.test(st.name)) {
            fail(`bad macro name "${st.name}"`);
            continue;
          }
          const m = o.readMacro?.(st.name) ?? null;
          if (!m) {
            fail(`no saved macro "${st.name}" \u2014 macro {op:"list"} shows the saved ones`);
            continue;
          }
          expand(m.script, { ...m.vars ?? {}, ...vars, ...st.vars }, depth + 1, st.name, target, inIf || !!cur);
          continue;
        }
        case "if":
          if (cur || inIf) {
            fail("if inside if: one level only (no nesting, no loops)");
            continue;
          }
          cur = { ...mk(ln, label, st.src.slice(0, 60)), kind: "if", cond: st.cond, then: [], else: [] };
          sawElse = false;
          into.push(cur);
          target = cur.then;
          continue;
        case "else":
          if (!cur) {
            fail("else without a matching if");
            continue;
          }
          if (sawElse) {
            fail("a second else for the same if");
            continue;
          }
          sawElse = true;
          target = cur.else;
          continue;
        case "end":
          if (!cur) {
            fail("end without a matching if");
            continue;
          }
          cur = null;
          target = into;
          continue;
        case "return":
          if (cur || inIf) {
            fail("return inside an if block: put it at the top level");
            continue;
          }
          ret = { mode: st.mode, ...st.region ? { region: st.region } : {} };
          continue;
        case "wait_window":
          target.push({ ...mk(ln, label, st.src.slice(0, 60)), kind: "wait_until", cond: { kind: "window", pattern: st.pattern }, timeoutMs: st.timeoutS * 1e3 });
          continue;
        case "wait_until":
          target.push({ ...mk(ln, label, st.src.slice(0, 60)), kind: "wait_until", cond: st.cond, timeoutMs: st.timeoutMs });
          continue;
        case "wait_change":
          target.push({ ...mk(ln, label, st.src.slice(0, 60)), kind: "wait_change", ...st.region ? { region: st.region } : {}, timeoutMs: st.timeoutMs });
          continue;
        case "action":
          target.push({ ...mk(ln, label, quiet(st)), kind: "act", action: String(st.action.action), req: toRequest(`s${n + 1}`, st.action) });
          continue;
      }
    }
    if (cur) {
      const l = cur.line;
      errors.push({ line: l, label: cur.label, message: "if without a matching end" });
    }
  };
  const steps = [];
  expand(src, { ...o.vars ?? {} }, 0, null, steps, false);
  return { steps, ret, errors, stepCount: n };
}
var windowMatch = (text, rx) => text.split("\n").some((l) => !isWindowNoteLine(l) && (rx.test(l) || l.split("	").some((c) => rx.test(c))));
var rkey = (r) => r ? r.join(",") : "full";
function baselinesNeeded(block, i) {
  const need = /* @__PURE__ */ new Set();
  const condKey = (c) => {
    if (c.kind === "changed") need.add(rkey(c.region));
  };
  for (let j = i + 1; j < block.length; j++) {
    const s = block[j];
    if (s.kind === "act") break;
    if (s.kind === "wait_change") need.add(rkey(s.region));
    else if (s.kind === "wait_until") condKey(s.cond);
    else if (s.kind === "if") {
      condKey(s.cond);
      for (const t of [...s.then, ...s.else]) {
        if (t.kind === "wait_change") need.add(rkey(t.region));
        else if (t.kind === "wait_until") condKey(t.cond);
      }
    }
  }
  return need;
}
var pointOf = (s) => {
  if (s.kind !== "act") return void 0;
  const r = s.req;
  const t = r.kind === "click" ? r.target : r.kind === "scroll" ? r.target : r.kind === "drag" ? r.from : r.kind === "app" ? r.args.coordinate ? { x: r.args.coordinate[0], y: r.args.coordinate[1] } : void 0 : void 0;
  return t && typeof t.x === "number" && t.x >= 0 ? [t.x, t.y] : void 0;
};
var StepFailure = class extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
};
async function runProgram(p, io, opts = {}) {
  const t0 = io.now();
  const maxMs = opts.maxMs ?? 3e5, maxFrames = opts.maxFrames ?? 6;
  const rep = { ok: false, steps: [], frames: [], texts: [], ms: 0 };
  if (p.errors.length) {
    rep.compileErrors = p.errors;
    rep.ms = io.now() - t0;
    return rep;
  }
  const baselines = /* @__PURE__ */ new Map();
  let lastAct = null;
  const evalCond = async (c) => {
    switch (c.kind) {
      case "front": {
        const f = await io.front();
        return { v: new RegExp(c.pattern, "i").test(`${f.app} ${f.window}`), why: `front is "${f.app}${f.window ? ` \u2014 ${f.window}` : ""}"` };
      }
      case "title": {
        const f = await io.front();
        return { v: new RegExp(c.pattern, "i").test(f.window), why: `front window is "${f.window}"` };
      }
      case "window":
      case "no_window": {
        const w = await io.windows();
        const hit = windowMatch(w, new RegExp(c.pattern, "i"));
        const probs = windowListProblems(w);
        if (!hit && probs.length) {
          if (c.kind === "no_window") throw new StepFailure("failed", `cannot confirm that no window matches /${c.pattern}/: the window list is incomplete (${describeWindowProblems(probs)})`);
          return { v: false, why: `no window matches /${c.pattern}/ in the part of the list that could be read (incomplete: ${describeWindowProblems(probs)})` };
        }
        return { v: c.kind === "window" ? hit : !hit, why: `${hit ? "a" : "no"} window matches /${c.pattern}/` };
      }
      case "element":
      case "enabled": {
        const e = await io.element({ role: c.role, label: c.label });
        if (e === null) throw new StepFailure("failed", "this backend cannot read accessibility elements");
        return { v: c.kind === "element" ? e.found : e.found && e.enabled, why: e.found ? `element found${e.enabled ? ", enabled" : ", DISABLED"}` : "element not found" };
      }
      case "changed": {
        const k = rkey(c.region);
        const base = baselines.get(k);
        const h = await io.hash(c.region);
        if (base === void 0) {
          baselines.set(k, h);
          return { v: false, why: "no earlier acting step to compare with (baseline taken now)" };
        }
        return { v: h !== base, why: h !== base ? "region differs" : "region unchanged" };
      }
    }
  };
  const poll = async (s) => {
    const cheap = s.kind === "wait_change" || s.kind === "wait_until" && s.cond.kind === "changed";
    const gap = cheap ? 50 : s.kind === "wait_until" && (s.cond.kind === "element" || s.cond.kind === "enabled") ? 400 : 120;
    const end = io.now() + s.timeoutMs;
    let why = "";
    if (s.kind === "wait_change") {
      const k = rkey(s.region);
      let base = baselines.get(k);
      if (base === void 0) {
        base = await io.hash(s.region);
        baselines.set(k, base);
      }
      for (; ; ) {
        const h = await io.hash(s.region);
        if (h !== base) {
          baselines.set(k, h);
          return `changed after ${s.timeoutMs - Math.max(0, end - io.now())} ms`;
        }
        if (io.now() >= end) throw new StepFailure("timeout", `the ${s.region ? "region" : "screen"} did not change within ${s.timeoutMs} ms`);
        await io.sleep(Math.min(gap, Math.max(0, end - io.now())));
      }
    }
    for (; ; ) {
      const r = await evalCond(s.cond);
      why = r.why;
      if (r.v) return why;
      if (io.now() >= end) throw new StepFailure("timeout", `condition ${s.cond.kind}${"pattern" in s.cond ? ` /${s.cond.pattern}/` : "label" in s.cond ? ` "${s.cond.label}"` : ""} did not hold within ${s.timeoutMs} ms (last: ${why})`);
      await io.sleep(Math.min(gap, Math.max(0, end - io.now())));
    }
  };
  const runBlock = async (block) => {
    for (let i = 0; i < block.length; i++) {
      const s = block[i];
      const ts = io.now();
      if (ts - t0 > maxMs) throw Object.assign(new StepFailure("timeout", `the run exceeded its ${maxMs} ms limit`), { step: s });
      const res = { n: s.n, line: s.line, label: s.label, display: s.display, kind: s.kind === "act" ? s.action : s.kind, status: "ok", ms: 0 };
      rep.steps.push(res);
      try {
        if (s.kind === "error") throw new StepFailure("failed", s.message);
        if (s.kind === "act") {
          for (const k of baselinesNeeded(block, i)) baselines.set(k, await io.hash(k === "full" ? void 0 : k.split(",").map(Number)));
          const out = await io.act(s);
          lastAct = res;
          const explicit = /^(zoom|screenshot|shot)$/.test(s.action);
          for (const f of out.frames ?? []) {
            const have = rep.frames.filter((x) => x.__explicit === explicit).length;
            if (have < (explicit ? maxFrames : 3)) rep.frames.push(Object.assign({ ...f, label: f.label ?? `[${humanLabel(s.label)}: ${s.action}]` }, { __explicit: explicit }));
          }
          if (out.text) {
            rep.texts.push(out.text);
            res.note = out.text.split("\n")[0].slice(0, 100);
          }
        } else if (s.kind === "wait_change" || s.kind === "wait_until") res.note = await poll(s);
        else if (s.kind === "if") {
          const r = await evalCond(s.cond);
          res.note = `${r.v ? "true" : "false"} (${r.why})`;
          res.ms = io.now() - ts;
          await runBlock(r.v ? s.then : s.else);
          continue;
        }
        res.ms = io.now() - ts;
      } catch (e) {
        res.ms = io.now() - ts;
        res.status = e instanceof StepFailure ? e.status : e?.unknownOutcome ? "unknown" : "failed";
        res.note = String(e?.message ?? e).slice(0, 300);
        res.__s = s;
        throw e;
      }
    }
  };
  try {
    await runBlock(p.steps);
    rep.ok = true;
  } catch (e) {
    const failed = [...rep.steps].reverse().find((r) => r.status === "failed" || r.status === "timeout" || r.status === "unknown");
    if (failed) {
      const s = failed.__s;
      delete failed.__s;
      let front;
      try {
        front = await io.front();
      } catch {
      }
      rep.failure = { step: failed, message: String(e?.message ?? e), ...front ? { front } : {}, ...s && pointOf(s) ? { at: pointOf(s) } : {} };
    } else rep.failure = { step: { n: 0, line: 0, label: "?", display: "", kind: "run", status: "failed", ms: 0 }, message: String(e?.message ?? e) };
  }
  for (const r of rep.steps) delete r.__s;
  if (rep.ok) {
    const mode = p.ret?.mode;
    if (mode && mode !== "none") {
      try {
        rep.final = { mode, ...await io.observe(mode, p.ret?.region) };
      } catch (e) {
        rep.final = { mode, text: `(final observation failed: ${String(e?.message ?? e).slice(0, 160)})` };
      }
    } else if (mode === "none") rep.final = { mode: "none" };
  }
  rep.ms = io.now() - t0;
  return rep;
}

export {
  humanLabel,
  compileProgram,
  windowMatch,
  runProgram
};
//# sourceMappingURL=chunk-IMZY2UQR.js.map

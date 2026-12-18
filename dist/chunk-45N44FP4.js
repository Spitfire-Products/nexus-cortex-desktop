// src/guards.ts
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var GUARD_DEFAULTS = { newPer60: 5, newPerSession: 12, createRepeat: 3, repeat: 15, repeatSmall: 60, windowMs: 6e4, ackEveryMs: 3e5 };
function guardLimits(env = process.env) {
  const n = (k, d) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && env[k] !== void 0 && env[k] !== "" && v >= 1 ? Math.floor(v) : d;
  };
  return {
    newPer60: n("NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S", GUARD_DEFAULTS.newPer60),
    newPerSession: n("NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION", GUARD_DEFAULTS.newPerSession),
    createRepeat: n("NEXUS_DESKTOP_MAX_CREATE_REPEAT", GUARD_DEFAULTS.createRepeat),
    repeat: n("NEXUS_DESKTOP_MAX_REPEAT", GUARD_DEFAULTS.repeat),
    repeatSmall: n("NEXUS_DESKTOP_MAX_REPEAT_SMALL", GUARD_DEFAULTS.repeatSmall),
    windowMs: GUARD_DEFAULTS.windowMs,
    ackEveryMs: GUARD_DEFAULTS.ackEveryMs
  };
}
function createsWindow(a) {
  if (!a || typeof a !== "object") return [];
  const out = [];
  if (a.action === "launch" && a.app) out.push(`launch:${a.app}`);
  if (a.action === "key" && typeof a.text === "string") for (const k of a.text.trim().split(/\s+/)) {
    const c = k.toLowerCase();
    if (/^(cmd|command|ctrl|control|super)\+(shift\+)?[nt]$/.test(c) || /^(cmd|command|ctrl|control)\+(alt|opt|option)\+n$/.test(c)) out.push(`key:${c}`);
  }
  if (a.action === "hotkey" && ["new", "new_tab", "reopen_tab"].includes(String(a.name))) out.push(`hotkey:${a.name}`);
  if (a.action === "menu" && (Array.isArray(a.path) || typeof a.path === "string")) {
    const p = (Array.isArray(a.path) ? a.path : String(a.path).split(">")).map((x) => String(x).trim()).filter(Boolean);
    if (p.length && /^new\b/i.test(p[p.length - 1])) out.push(`menu:${p.join(">")}`);
  }
  return out;
}
var isSmallRepeat = (a) => a?.action === "type" && typeof a.text === "string" && [...a.text].length === 1 || a?.action === "key" && typeof a.text === "string" && /^(Left|Right|Up|Down|BackSpace|Delete|Tab|Page_Up|Page_Down|Home|End|space|[A-Za-z0-9])(\s+(Left|Right|Up|Down|BackSpace|Delete|Tab|Page_Up|Page_Down|Home|End|space|[A-Za-z0-9]))*$/i.test(a.text.trim()) || a?.action === "scroll";
var VOLATILE = /* @__PURE__ */ new Set(["screenshot", "settle_ms", "settle_until_change", "as", "report_front", "return_image", "save", "overwrite", "expect_front", "allow_front_change", "focus_first", "ack_reason"]);
function repeatKey(a) {
  const o = {};
  for (const k of Object.keys(a ?? {}).sort()) if (!VOLATILE.has(k) && !k.startsWith("_")) o[k] = a[k];
  return JSON.stringify(o);
}
var RunawayGuard = class {
  constructor(o) {
    this.o = o;
    this.limits = o.limits ?? guardLimits();
    try {
      const j = JSON.parse(fs.readFileSync(o.file, "utf8"));
      this.tripped = j.tripped ?? null;
      this.lastAck = j.lastAck ?? null;
    } catch {
    }
  }
  limits;
  stamps = [];
  sessionNew = 0;
  creates = /* @__PURE__ */ new Map();
  repeats = /* @__PURE__ */ new Map();
  tripped = null;
  lastAck = null;
  now() {
    return (this.o.now ?? Date.now)();
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.o.file), { recursive: true });
      fs.writeFileSync(this.o.file, JSON.stringify({ tripped: this.tripped, lastAck: this.lastAck }));
    } catch {
    }
  }
  prune(m) {
    const cut = this.now() - this.limits.windowMs;
    while (m.length && m[0] < cut) m.shift();
    return m;
  }
  describeLimits() {
    const l = this.limits;
    return `${l.newPer60} new windows per 60 s (NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S), ${l.newPerSession} per session (NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION), the same window-creating input ${l.createRepeat}x per 60 s (NEXUS_DESKTOP_MAX_CREATE_REPEAT), the same action ${l.repeat}x per 60 s / ${l.repeatSmall}x for single characters and arrow keys (NEXUS_DESKTOP_MAX_REPEAT, NEXUS_DESKTOP_MAX_REPEAT_SMALL)`;
  }
  trippedMessage() {
    const t = this.tripped;
    return `runaway guard: ${t.reason}. Every action is refused and NOTHING was sent until it is acknowledged: {action:"ack_runaway", reason:"<why continuing is safe>"} (a reason is required; once per ${Math.round(this.limits.ackEveryMs / 6e4)} minutes), or a person raises a limit. To see and close the windows this server opened: nexus-desktop cleanup --dry-run, then --close (or {action:"cleanup", op:"list"|"close"}). Limits: ${this.describeLimits()}.`;
  }
  /** Gate one action. Returns a refusal message, or null (and records the attempt). `inScript` steps skip the repeat limits (a script is validated up front) but never the tripped state. */
  gate(a, inScript) {
    if (this.tripped) return this.trippedMessage();
    if (inScript) return null;
    const t = this.now();
    for (const id of createsWindow(a)) {
      const m2 = this.prune(this.creates.get(id) ?? []);
      if (m2.length >= this.limits.createRepeat) return `runaway guard: the window-creating input "${id}" was already used ${m2.length} times in the last 60 s (limit ${this.limits.createRepeat}); a ${m2.length + 1}th is refused. Never loop window-creating inputs: express the task as ONE run script (checked up front, at most 3 windows). Nothing was sent. Lever: NEXUS_DESKTOP_MAX_CREATE_REPEAT=<n>.`;
      m2.push(t);
      this.creates.set(id, m2);
    }
    const k = repeatKey(a);
    const lim = isSmallRepeat(a) ? this.limits.repeatSmall : this.limits.repeat;
    const m = this.prune(this.repeats.get(k) ?? []);
    if (m.length >= lim) return `runaway guard: the identical action ${String(a.action)} was already sent ${m.length} times in the last 60 s (limit ${lim}); another is refused. A loop belongs in ONE run script (checked as a whole before the first step), not in repeated calls. Nothing was sent. Lever: NEXUS_DESKTOP_MAX_REPEAT${isSmallRepeat(a) ? "_SMALL" : ""}=<n>.`;
    m.push(t);
    this.repeats.set(k, m);
    if (this.repeats.size > 400) {
      for (const [kk, v] of this.repeats) if (!this.prune(v).length) this.repeats.delete(kk);
    }
    return null;
  }
  /** `n` windows were observed to appear (caused or not). Trips the guard when a budget is exceeded. Returns the trip message or null. */
  noteNewWindows(n, what) {
    if (n <= 0) return null;
    const t = this.now();
    for (let i = 0; i < n; i++) this.stamps.push(t);
    this.prune(this.stamps);
    this.sessionNew += n;
    let why = "";
    if (this.stamps.length > this.limits.newPer60) why = `${this.stamps.length} new windows appeared in the last 60 s (limit ${this.limits.newPer60}; latest: ${what})`;
    else if (this.sessionNew > this.limits.newPerSession) why = `${this.sessionNew} new windows appeared in this session (limit ${this.limits.newPerSession}; latest: ${what})`;
    if (!why) return null;
    this.tripped = { at: t, kind: "windows", reason: why };
    this.save();
    this.o.log?.({ action: "runaway_tripped", ok: false, err_class: "runaway", error: why });
    return this.trippedMessage();
  }
  trip(kind, reason) {
    this.tripped = { at: this.now(), kind, reason };
    this.save();
    this.o.log?.({ action: "runaway_tripped", ok: false, err_class: "runaway", error: reason });
  }
  ack(reason) {
    const r = typeof reason === "string" ? reason.trim() : "";
    if (r.length < 8) return { ok: false, message: 'ack_runaway needs a reason (at least 8 characters) saying why continuing is safe, e.g. {action:"ack_runaway", reason:"the extra windows were closed with cleanup; the task needs one more"}' };
    const t = this.now();
    if (this.lastAck !== null && t - this.lastAck < this.limits.ackEveryMs) return { ok: false, message: `ack_runaway was already used ${Math.round((t - this.lastAck) / 1e3)} s ago; it can be used once per ${Math.round(this.limits.ackEveryMs / 6e4)} minutes. A person can raise the limits (${this.describeLimits()}) or delete ${this.o.file}.` };
    this.tripped = null;
    this.lastAck = t;
    this.stamps.length = 0;
    this.sessionNew = 0;
    this.creates.clear();
    this.repeats.clear();
    this.save();
    this.o.log?.({ action: "ack_runaway", ok: true, reason: r.slice(0, 200) });
    return { ok: true, message: `runaway guard acknowledged (${r.slice(0, 120)}): counters reset, actions are allowed again. The next acknowledgement is possible in ${Math.round(this.limits.ackEveryMs / 6e4)} minutes.` };
  }
  status() {
    return { tripped: this.tripped, new_windows_60s: this.prune(this.stamps).length, new_windows_session: this.sessionNew, limits: this.limits, last_ack: this.lastAck };
  }
};
function parseWindowRows(text) {
  const out = [];
  for (const line of String(text).split("\n")) {
    const c = line.split("	");
    if (c.length < 2) continue;
    const idLike = /^(0x[0-9a-f]+|\d{4,})$/i.test(c[0]);
    const id = idLike ? c[0] : void 0;
    const app = idLike ? c[3] ?? "" : c[0];
    const title = c[1];
    out.push({ key: id ?? `${app}\0${title}`, app, title, ...id ? { id } : {} });
  }
  return out;
}
function newWindows(prev, next) {
  const have = /* @__PURE__ */ new Map();
  for (const r of prev) have.set(r.key, (have.get(r.key) ?? 0) + 1);
  const out = [];
  for (const r of next) {
    const n = have.get(r.key) ?? 0;
    if (n > 0) have.set(r.key, n - 1);
    else out.push(r);
  }
  return out;
}
var ledgerFile = (home) => path.join(home, "created-windows.jsonl");
function readLedger(home) {
  try {
    return fs.readFileSync(ledgerFile(home), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}
function writeLedger(home, rows) {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(ledgerFile(home), rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}
function appendLedger(home, row) {
  fs.mkdirSync(home, { recursive: true });
  fs.appendFileSync(ledgerFile(home), JSON.stringify(row) + "\n");
}
function openLedgerRows(ledger, now) {
  const used = /* @__PURE__ */ new Set();
  const out = [];
  for (const row of ledger) {
    if (row.closed) continue;
    const w = now.find((x) => !used.has(x) && (row.id ? x.id === row.id : x.app === row.app && x.title === row.title));
    if (w) {
      used.add(w);
      out.push({ row, win: w });
    }
  }
  return out;
}
var defaultSharedStop = () => path.join(os.homedir(), ".nexus-cortex", "DESKTOP_STOP");
function stopFileActive(file, now = Date.now()) {
  let txt = "";
  try {
    txt = fs.readFileSync(file, "utf8");
  } catch {
    return false;
  }
  const m = /expires=(\S+)/.exec(txt);
  if (m && Date.parse(m[1]) < now) {
    try {
      fs.unlinkSync(file);
    } catch {
    }
    return false;
  }
  return true;
}
function processStartId(pid) {
  try {
    const st = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const rest = st.slice(st.lastIndexOf(")") + 2).split(" ");
    return `ticks:${rest[19]}`;
  } catch {
  }
  try {
    return `lstart:${execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 4e3 }).trim()}`;
  } catch {
    return null;
  }
}
var registryDir = (sharedStop) => path.join(path.dirname(sharedStop), "desktop-servers");
function registerServer(sharedStop, e) {
  const dir = registryDir(sharedStop);
  const pid = process.pid;
  const file = path.join(dir, `${pid}.json`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ pid, startId: processStartId(pid), started: (/* @__PURE__ */ new Date()).toISOString(), ...e }));
  } catch {
    return () => {
    };
  }
  const off = () => {
    try {
      fs.unlinkSync(file);
    } catch {
    }
  };
  process.once("exit", off);
  return off;
}
async function runPanic(argv, d) {
  const out = d.out ?? ((s) => {
    process.stdout.write(`${s}
`);
  });
  const kill = d.kill ?? ((p, s) => process.kill(p, s));
  const sid = d.startId ?? processStartId;
  const self = d.selfPid ?? process.pid;
  const sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const forIdx = argv.indexOf("--for");
  const mins = forIdx >= 0 ? Number(argv[forIdx + 1]) : NaN;
  const body = `panic ${(d.now ?? (() => /* @__PURE__ */ new Date()))().toISOString()}${Number.isFinite(mins) && mins > 0 ? `
expires=${new Date((d.now ?? (() => /* @__PURE__ */ new Date()))().getTime() + mins * 6e4).toISOString()}` : ""}
`;
  for (const f of [d.sharedStop, ...d.extraStopFiles ?? []]) {
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, body);
      out(`stop file written: ${f}`);
    } catch (e) {
      out(`could not write ${f}: ${e?.message ?? e}`);
    }
  }
  out(Number.isFinite(mins) && mins > 0 ? `the stop is time-boxed: it lapses in ${mins} min (delete the file to lift it sooner)` : "the stop is sticky: every desktop server of this user refuses to act while the file exists, and a newly started one does too; delete the file to lift it");
  let stopped = 0;
  const dir = registryDir(d.sharedStop);
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
  }
  const known = /* @__PURE__ */ new Set();
  for (const f of files) {
    let e;
    try {
      e = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    } catch {
      continue;
    }
    known.add(e.pid);
    if (e.pid === self) continue;
    let alive = true;
    try {
      kill(e.pid, 0);
    } catch {
      alive = false;
    }
    if (!alive) {
      try {
        fs.unlinkSync(path.join(dir, f));
      } catch {
      }
      continue;
    }
    const now = sid(e.pid);
    if (e.startId && now !== e.startId) {
      out(`pid ${e.pid}: NOT stopped - a different process now has this pid (start ${now} != recorded ${e.startId}); registry entry removed`);
      try {
        fs.unlinkSync(path.join(dir, f));
      } catch {
      }
      continue;
    }
    try {
      kill(e.pid, "SIGTERM");
    } catch {
    }
    await sleep(300);
    let still = true;
    try {
      kill(e.pid, 0);
    } catch {
      still = false;
    }
    if (still && (!e.startId || sid(e.pid) === e.startId)) {
      try {
        kill(e.pid, "SIGKILL");
      } catch {
      }
    }
    out(`stopped desktop server pid ${e.pid} (version ${e.version}, home ${e.home}, started ${e.started})`);
    stopped++;
    try {
      fs.unlinkSync(path.join(dir, f));
    } catch {
    }
  }
  const legacy = (d.psList ?? defaultPsList)().filter((p) => p.pid !== self && !known.has(p.pid) && /(^|\s)\S*(@nexus-cortex\/desktop\/dist\/server\.js|packages\/desktop\/dist\/server\.js|\/bin\/nexus-desktop)(\s|$)/.test(p.command));
  for (const p of legacy) {
    if (argv.includes("--kill-legacy")) {
      try {
        kill(p.pid, "SIGTERM");
        out(`stopped unregistered desktop server pid ${p.pid}: ${p.command.slice(0, 140)}`);
        stopped++;
      } catch (e) {
        out(`could not stop pid ${p.pid}: ${e?.message ?? e}`);
      }
    } else out(`unregistered desktop server (older version) pid ${p.pid}: ${p.command.slice(0, 140)}  -> it honours the stop file only if it uses the same home; stop it with: nexus-desktop panic --kill-legacy`);
  }
  out(`panic done: ${stopped} server process(es) stopped.`);
  return 0;
}
function defaultPsList() {
  try {
    return execFileSync("ps", ["-u", String(os.userInfo().uid), "-o", "pid=,command="], { encoding: "utf8", timeout: 5e3 }).split("\n").map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), command: m[2] }));
  } catch {
    return [];
  }
}

export {
  GUARD_DEFAULTS,
  guardLimits,
  createsWindow,
  isSmallRepeat,
  repeatKey,
  RunawayGuard,
  parseWindowRows,
  newWindows,
  ledgerFile,
  readLedger,
  writeLedger,
  appendLedger,
  openLedgerRows,
  defaultSharedStop,
  stopFileActive,
  processStartId,
  registryDir,
  registerServer,
  runPanic
};
//# sourceMappingURL=chunk-45N44FP4.js.map

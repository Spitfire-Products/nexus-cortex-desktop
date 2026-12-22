import {
  WIN_PROTOCOL_VERSION,
  chooseShell,
  decodeResponse,
  encodeRequest,
  formatDoctor,
  mapHelperError,
  parseHelperError,
  parseWinCombo,
  planToArgs,
  shellArgs,
  splitLines,
  splitTypeText,
  toAxEl,
  wheelDelta
} from "./chunk-PWQAHFZV.js";

// src/backends/windows.ts
import { spawn, execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
var WinHelperClient = class {
  constructor(o) {
    this.o = o;
  }
  child = null;
  starting = null;
  pending = /* @__PURE__ */ new Map();
  nextId = 1;
  buf = "";
  stderrTail = "";
  chain = Promise.resolve();
  starts = [];
  ready = null;
  get alive() {
    return !!this.child && this.child.exitCode === null && !this.child.killed;
  }
  get pid() {
    return this.child?.pid ?? null;
  }
  get restarts() {
    return Math.max(0, this.starts.length - 1);
  }
  start() {
    if (this.starting) return this.starting;
    const now = Date.now();
    this.starts = this.starts.filter((t) => now - t < 6e4);
    if (this.starts.length >= 4) return Promise.reject(new Error(`the Windows helper keeps crashing (${this.starts.length} starts in 60 s). Last stderr: ${this.stderrTail.trim().slice(-300) || "(none)"}. Run "nexus-desktop doctor".`));
    this.starts.push(now);
    const sp = this.o.spawn();
    this.buf = "";
    this.stderrTail = "";
    this.starting = new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(sp.cmd, sp.args, { env: sp.env ?? process.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      } catch (e) {
        this.starting = null;
        return reject(new Error(`cannot start the Windows helper (${sp.cmd}): ${e?.message ?? e}`));
      }
      this.child = child;
      let settled = false;
      const fail = (m) => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        this.starting = null;
        try {
          child.kill();
        } catch {
        }
        reject(new Error(m));
      };
      const t = setTimeout(() => fail(`the Windows helper did not become ready within ${Math.round((this.o.startTimeoutMs ?? 45e3) / 1e3)} s (PowerShell start + C# compile). stderr: ${this.stderrTail.trim().slice(-400) || "(none)"}`), this.o.startTimeoutMs ?? 45e3);
      child.on("error", (e) => fail(`cannot start the Windows helper (${sp.cmd}): ${e?.code === "ENOENT" ? "not found on PATH" : e?.message ?? e}`));
      child.stderr.on("data", (d) => {
        this.stderrTail = (this.stderrTail + d.toString("utf8")).slice(-4e3);
      });
      child.stdout.on("data", (d) => {
        const { lines, rest } = splitLines(this.buf + d.toString("utf8"));
        this.buf = rest;
        for (const l of lines) {
          const m = decodeResponse(l);
          if (!m) continue;
          if ("ready" in m) {
            if (!settled) {
              settled = true;
              clearTimeout(t);
              this.ready = m;
              resolve(m);
            }
            continue;
          }
          const p = this.pending.get(m.id);
          if (!p) continue;
          this.pending.delete(m.id);
          clearTimeout(p.timer);
          if (m.ok) p.resolve(m);
          else {
            const e = parseHelperError(String(m.error ?? "failed"));
            const code = m.code ?? e.code;
            p.reject(Object.assign(new Error(mapHelperError(code, e.message)), { code }));
          }
        }
      });
      child.on("exit", (code, sig) => {
        if (this.child === child) {
          this.child = null;
          this.starting = null;
        }
        const why = `the Windows helper exited (${sig ?? `code ${code}`}); stderr: ${this.stderrTail.trim().slice(-300) || "(none)"}`;
        fail(why);
        for (const [id, p] of this.pending) {
          clearTimeout(p.timer);
          p.reject(new Error(`${why} \u2014 during "${p.op}"`));
          this.pending.delete(id);
        }
      });
    });
    return this.starting;
  }
  /** One request. Requests are serialised (the helper answers one at a time). A timeout kills the helper; the next call starts a fresh one. */
  call(op, args = {}, timeoutMs) {
    const run = async () => {
      if (!this.alive || !this.ready) {
        this.ready = null;
        await this.start();
      }
      const id = this.nextId++;
      const ms = timeoutMs ?? this.o.timeoutMs ?? 15e3;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          this.kill();
          reject(new Error(`the Windows helper did not answer "${op}" within ${Math.round(ms / 1e3)} s and was stopped (it restarts on the next call)`));
        }, ms);
        this.pending.set(id, { resolve, reject, timer, op });
        try {
          this.child.stdin.write(encodeRequest({ id, op, ...args }));
        } catch (e) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(new Error(`cannot write to the Windows helper: ${e?.message ?? e}`));
        }
      });
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => void 0);
    return p;
  }
  kill() {
    const c = this.child;
    this.child = null;
    this.starting = null;
    this.ready = null;
    if (c) {
      try {
        c.stdin.end();
      } catch {
      }
      try {
        c.kill();
      } catch {
      }
    }
  }
  async close() {
    if (this.alive) {
      try {
        await Promise.race([this.call("exit", {}, 2e3), new Promise((r) => setTimeout(r, 2500))]);
      } catch {
      }
    }
    this.kill();
  }
};
function helperScriptPath() {
  return fileURLToPath(new URL("../guest/nexus-desktop-win.ps1", import.meta.url));
}
var onPathWin = (cmd) => {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
function defaultHelperSpawn(env = process.env) {
  const sh = chooseShell(env, onPathWin);
  if (!sh) throw new Error("no PowerShell found (powershell.exe / pwsh): the Windows backend needs Windows PowerShell 5.1 (part of Windows 10 / 11) or PowerShell 7");
  return { cmd: sh.cmd, args: shellArgs(helperScriptPath()), env: { ...process.env, ...env === process.env ? {} : env } };
}
var NOT_WINDOWS = "the Windows backend runs on Windows only (NEXUS_DESKTOP=real on a Windows host or in a Windows VM)";
function windowsBackend(apps, o = {}) {
  const env = o.env ?? process.env;
  if (!o.spawnHelper && process.platform !== "win32") throw new Error(NOT_WINDOWS);
  const client = new WinHelperClient({ ...o, spawn: o.spawnHelper ?? (() => defaultHelperSpawn(env)) });
  const call = (op, a = {}, ms) => client.call(op, a, ms);
  const num = (v) => Number(v) || 0;
  const allowed = (app) => apps.some((a) => a === app || a.toLowerCase() === app.toLowerCase() || path.win32.basename(a).toLowerCase().replace(/\.exe$/, "") === path.win32.basename(app).toLowerCase().replace(/\.exe$/, ""));
  const rowOf = (w) => ({ id: String(w.id), app: String(w.proc ?? "?"), title: String(w.title ?? ""), cls: String(w.cls ?? ""), ...num(w.pid) > 0 ? { pid: num(w.pid) } : {}, x: num(w.x), y: num(w.y), w: num(w.w), h: num(w.h), ...w.min ? { min: true } : {} });
  const b = {
    name: `windows (powershell helper)`,
    client,
    async size() {
      const r = await call("size");
      return { w: num(r.w), h: num(r.h) };
    },
    async capture(w, h, region) {
      const r = await call("capture", { w, h, ...region ? { region } : {} }, 25e3);
      return Buffer.from(String(r.png), "base64");
    },
    async hash(region) {
      const r = await call("hash", region ? { region } : {});
      return String(r.hash);
    },
    async frontSig() {
      const r = await call("front");
      return String(r.fg?.id ?? "");
    },
    async frontFrame() {
      const r = await call("front");
      const f = r.fg;
      return f && num(f.w) > 0 ? [num(f.x), num(f.y), num(f.x) + num(f.w), num(f.y) + num(f.h)] : null;
    },
    async closeWindow(w) {
      if (!w.id) throw new Error("closeWindow needs a window id on Windows");
      await call("close", { target: w.id });
    },
    async move(p) {
      await call("move", { x: p.x, y: p.y });
    },
    async click(p, button, count) {
      await call("click", { x: p.x, y: p.y, button, count });
    },
    async drag(a, c) {
      await call("drag", { x1: a.x, y1: a.y, x2: c.x, y2: c.y }, 2e4);
    },
    async scroll(p, dir, amount) {
      const d = wheelDelta(dir, amount);
      await call("scroll", { x: p.x, y: p.y, vertical: d.vertical, horizontal: d.horizontal });
    },
    async type(text, opts) {
      if (opts?.via === "paste") {
        const plan = parseWinCombo(opts.pasteKey ?? "ctrl+v", env);
        await call("paste", { text, ...planToArgs(plan) }, 2e4);
        return;
      }
      const delay = Math.max(0, Math.min(500, opts?.charDelayMs ?? 0));
      for (const piece of splitTypeText(text)) {
        if (piece.kind === "text") await call("type", { text: piece.text, delay }, 15e3 + piece.text.length * (delay + 4));
        else await call("key", planToArgs(parseWinCombo(piece.name, env)));
      }
    },
    async key(combo) {
      for (const k of combo.trim().split(/\s+/).filter(Boolean)) await call("key", planToArgs(parseWinCombo(k, env)));
    },
    async cursor() {
      const r = await call("cursor");
      return { x: num(r.x), y: num(r.y) };
    },
    async launch(app) {
      if (!allowed(app)) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(", ")}); set NEXUS_BROWSER_DESKTOP_APPS to change it`);
      await call("launch", { app });
    },
    async windows() {
      const r = await call("windows");
      const rows = r.windows ?? [];
      return rows.map((w) => `${w.id}	${w.title}	${num(w.x)},${num(w.y)} ${num(w.w)}x${num(w.h)}	${w.proc}`).join("\n") || "(no visible windows)";
    },
    // 0.15 state-bound actions: the `windows` op is EnumWindows, which lists top-level windows from the topmost down (z-order); minimised ones carry `min`. Only visible, non-cloaked windows WITH A TITLE are listed.
    async windowStack() {
      const r = await call("windows");
      return (r.windows ?? []).map((w) => ({ id: String(w.id), app: String(w.proc ?? ""), ...num(w.pid) > 0 ? { pid: num(w.pid) } : {}, title: String(w.title ?? ""), x: num(w.x), y: num(w.y), w: num(w.w), h: num(w.h), ...w.min ? { min: true } : {} }));
    },
    async focus(target, opts) {
      const r = await call("focus", { target, ...opts?.title ? { title: opts.title } : {} }, 1e4);
      if (r.reshown) return "the window was hidden after the focus and was shown again";
    },
    async permissions() {
      return {};
    },
    // no macOS-style permissions on Windows (UIPI is checked per input, see mapHelperError)
    async state() {
      const r = await call("state");
      const fg = r.fg ?? null;
      const windows = (r.windows ?? []).map(rowOf);
      return { app: String(fg?.proc ?? ""), window: String(fg?.title ?? ""), fgCls: String(fg?.cls ?? ""), ...fg?.id !== void 0 && fg?.id !== null && String(fg.id) ? { frontId: String(fg.id) } : {}, windows, apps: [...new Set(windows.map((w) => w.app))], focus: null };
    },
    async blocked() {
      const r = await call("blocked");
      return r.blocked ?? null;
    },
    // No systemDialogs(): its wording is macOS-specific. A blocked desktop (secure desktop / locked or disconnected session) is reported by the helper on every input and capture
    // call (mapHelperError), by blocked(), by `context` and by doctor.
    async axScan(q) {
      const r = await call("ui_scan", { window: q.window ?? "", app: q.app ?? "", max: q.max ?? 250, depth: q.depth ?? 12, budget_ms: q.budget_ms ?? 6e3 }, (q.budget_ms ?? 6e3) + 15e3);
      return { app: String(r.app ?? ""), window: String(r.window ?? ""), els: (r.els ?? []).map(toAxEl), truncated: !!r.truncated, timed_out: !!r.timed_out, ms: num(r.ms) };
    },
    async axAct(q) {
      const r = await call("ui_act", { window: q.window, app: q.app, path: q.path, act: q.act, ...q.value !== void 0 ? { value: q.value } : {} }, 2e4);
      const el = toAxEl({ ...r.el, n: r.n });
      return { ...el, ok: true, note: String(r.how ?? "") };
    },
    async doctor() {
      const r = await call("doctor");
      const ping = client.ready ?? {};
      const notes = [];
      if (!r.uia) notes.push(`UI Automation is unavailable${r.uia_error ? `: ${String(r.uia_error).slice(0, 200)}` : ""}; screenshots, keys, mouse, windows still work`);
      if (r.dpi !== "per-monitor-v2") notes.push("DPI awareness is not per-monitor-v2: on a scaled display (125% / 150%) coordinates are logical, not physical pixels");
      if (ping.protocol !== void 0 && ping.protocol !== WIN_PROTOCOL_VERSION) notes.push(`helper protocol ${ping.protocol} differs from the backend's ${WIN_PROTOCOL_VERSION}: reinstall the package`);
      return {
        shell: String(r.shell),
        powershell: String(r.powershell),
        clr: String(r.clr),
        uia: !!r.uia,
        dpi: String(r.dpi),
        screen: String(r.screen),
        elevated_self: !!r.elevated_self,
        elevated_foreground: r.elevated_foreground === null || r.elevated_foreground === void 0 ? null : !!r.elevated_foreground,
        session: String(r.session),
        blocked: r.blocked ? `${r.blocked.kind}: ${r.blocked.note}` : null,
        monitors: num(r.monitors),
        notes
      };
    },
    async close() {
      await client.close();
    }
  };
  return b;
}
async function runWindowsDoctor(argv, log = console.log) {
  const json = argv.includes("--json");
  let b = null;
  try {
    b = windowsBackend([]);
    const d = await b.doctor();
    log(json ? JSON.stringify(d, null, 1) : ["nexus-desktop doctor (Windows backend: tested on hosted Windows Server 2022 / 2025 runners, elevated console session, 1920x1080; not yet covered: a normal non-elevated user session, Windows 10 / 11, several monitors, display scaling above 100 %, an elevated front window, the UAC / secure desktop, a locked session)", ...formatDoctor(d)].join("\n"));
    return d.uia && d.dpi && !d.blocked ? 0 : 1;
  } catch (e) {
    log(`doctor: ${String(e?.message ?? e)}`);
    return 2;
  } finally {
    try {
      await b?.close?.();
    } catch {
    }
  }
}

export {
  WinHelperClient,
  helperScriptPath,
  defaultHelperSpawn,
  windowsBackend,
  runWindowsDoctor
};
//# sourceMappingURL=chunk-K2PCBSLB.js.map

import {
  AX,
  SETUP_COMMAND,
  SYSTEM_EVENTS,
  autoReq,
  canonicalAppName,
  createPermissionPolicy,
  detectHostApp,
  dialogMessage,
  isUnattended,
  macDialogCheck,
  macProbe,
  requirementsForAction,
  requirementsForScript,
  resolveSavePath,
  saveDirs,
  simulatedDialogRows
} from "./chunk-YBLGV5VT.js";
import {
  MACRO_NAME,
  closest,
  comboToKeyEquivalent,
  formatValidateReport,
  hotkeyCatalog,
  hotkeyFor,
  keyEquivalentTitle,
  parseKeyEquivalents,
  parseLine,
  parseMenuList,
  substitute,
  validateScript
} from "./chunk-CLVSPNLT.js";

// src/desktop.ts
import { execFile, spawn } from "node:child_process";
import fs2 from "node:fs";
import { createHash } from "node:crypto";
import os2 from "node:os";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// src/native-mac.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var ERR_LINE = /^(?:([^:\n]*[^\d:\n][^:\n]*):)?(?:(\d+):(\d+):|(\d+):) (?:execution )?error: (.*?)(?: \((-?\d+)\))?$/;
var ERR_BARE = /^(?:execution )?error: (.*?)(?: \((-?\d+)\))?$/;
var ERR_FILE_BARE = /^[^:\n]*[^\d:\n][^:\n]*: (?:execution )?error: (.*?)(?: \((-?\d+)\))?$/;
function cleanMsg(m) {
  return m.replace(/^(?:Error: )+/, "Error: ").replace(/\S*nexus-desktop-\d+-\d+-[a-z0-9]+\.\w+/g, "<script>").trim();
}
function osaHint(num) {
  switch (num) {
    case -1743:
      return "Automation is not allowed for this app: System Settings \u2192 Privacy & Security \u2192 Automation \u2192 allow the terminal to control it.";
    case -1744:
      return "macOS will ask the user to allow Automation for this app \u2014 the first call shows a prompt; ask the user to accept it.";
    case -1719:
    case -25211:
      return "Accessibility is not granted to the terminal app (System Settings \u2192 Privacy & Security \u2192 Accessibility).";
    case -600:
      return "The target app is not running \u2014 launch it first.";
    case -1728:
      return "The object does not exist (check the name/index against the app dictionary).";
    case -2741:
    case -2740:
    case -2700:
      return "Syntax error \u2014 fix the script at the reported position and validate again.";
    default:
      return void 0;
  }
}
function parseOsaError(stderr) {
  for (const raw of stderr.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    let m = ERR_LINE.exec(l);
    if (m) {
      const num = m[6] !== void 0 ? Number(m[6]) : void 0;
      const e = { message: cleanMsg(m[5]), ...num !== void 0 ? { number: num } : {} };
      if (m[2] !== void 0) {
        e.start = Number(m[2]);
        e.end = Number(m[3]);
      } else if (m[4] !== void 0) e.line = Number(m[4]);
      const h = osaHint(num);
      if (h) e.hint = h;
      return e;
    }
    m = ERR_BARE.exec(l) ?? ERR_FILE_BARE.exec(l);
    if (m) {
      const num = m[2] !== void 0 ? Number(m[2]) : void 0;
      const h = osaHint(num);
      return { message: cleanMsg(m[1]), ...num !== void 0 ? { number: num } : {}, ...h ? { hint: h } : {} };
    }
  }
  return null;
}
function stripShortcutsNoise(stderr) {
  return stderr.split(/\r?\n/).filter((l) => l.trim() && !/Unrecognized attribute string flag/.test(l)).join("\n").trim();
}
function tmp(ext) {
  return path.join(os.tmpdir(), `nexus-desktop-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
}
async function runOsa(exec, source, lang, opts = {}) {
  const ext = lang === "jxa" ? ".js" : ".applescript";
  const src = tmp(ext);
  fs.writeFileSync(src, source, "utf8");
  const l = lang === "jxa" ? "JavaScript" : "AppleScript";
  try {
    const out = tmp(".scpt");
    const c = await exec("osacompile", ["-l", l, "-o", out, src], { timeoutMs: opts.timeoutMs ?? 2e4 });
    fs.rmSync(out, { force: true });
    if (c.code !== 0) return { ok: false, compiled: false, error: parseOsaError(c.stderr) ?? { message: cleanMsg(c.stderr.trim().slice(0, 400)) || `osacompile exit ${c.code}` } };
    if (opts.validate) return { ok: true, compiled: true };
    const r = await exec("osascript", ["-l", l, src], { timeoutMs: opts.timeoutMs ?? 6e4 });
    if (r.code !== 0) return { ok: false, compiled: true, error: parseOsaError(r.stderr) ?? { message: cleanMsg(r.stderr.trim().slice(0, 400)) || `osascript exit ${r.code}` } };
    return { ok: true, compiled: true, output: r.stdout.replace(/\n$/, "") };
  } finally {
    fs.rmSync(src, { force: true });
  }
}
async function runShortcuts(exec, op, name, input, opts = {}) {
  if (op === "list") {
    const r = await exec("shortcuts", ["list"], { timeoutMs: opts.timeoutMs ?? 2e4 });
    if (r.code !== 0) return { ok: false, error: stripShortcutsNoise(r.stderr) || `shortcuts list exit ${r.code}` };
    return { ok: true, names: r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) };
  }
  if (!name) return { ok: false, error: "run needs the shortcut name" };
  const args = ["run", name];
  const files = [];
  if (typeof input === "string") {
    const f = tmp(".txt");
    fs.writeFileSync(f, input, "utf8");
    files.push(f);
    args.push("-i", f);
  }
  const outF = tmp(".txt");
  files.push(outF);
  args.push("-o", outF);
  if (opts.outputType) args.push("--output-type", opts.outputType);
  try {
    const r = await exec("shortcuts", args, { timeoutMs: opts.timeoutMs ?? 12e4 });
    if (r.code !== 0) return { ok: false, error: stripShortcutsNoise(r.stderr) || `shortcuts run exit ${r.code}` };
    let output = "";
    try {
      output = fs.readFileSync(outF, "utf8");
    } catch {
      output = "";
    }
    if (!output.trim()) output = r.stdout;
    return { ok: true, output: output.replace(/\n$/, "") };
  } finally {
    for (const f of files) fs.rmSync(f, { force: true });
  }
}

// src/desktop.ts
var VERSION = "0.13.0";
var DESKTOP_VERSION = VERSION;
function readInstalledVersion(file) {
  try {
    const f = file ?? fileURLToPath(new URL("../package.json", import.meta.url));
    const v = JSON.parse(fs2.readFileSync(f, "utf8"))?.version;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}
var semverGt = (a, b) => {
  const x = a.split(/[.-]/).map(Number), y = b.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
};
function mergeLight(prev, light) {
  if (!light.partial || !prev) return light;
  const others = prev.windows.filter((w) => w.app !== light.app);
  return { ...light, partial: false, windows: [...light.windows, ...others], apps: prev.apps.includes(light.app) || !light.app ? prev.apps : [...prev.apps, light.app] };
}
var isDialogWin = (w) => /AXDialog|AXSystemDialog|AXSheet/.test(w.sr ?? "") || w.cls === "#32770";
var winKey = (w) => w.id ?? `${w.app}\0${w.title}`;
function diffState(prev, next, src) {
  const ev = [];
  if (!prev) return ev;
  const pa = new Set(prev.apps), na = new Set(next.apps);
  for (const a of next.apps) if (!pa.has(a)) ev.push({ type: "app_launched", src, app: a });
  for (const a of prev.apps) if (!na.has(a)) ev.push({ type: "app_quit", src, app: a });
  const pk = new Map(prev.windows.map((w) => [winKey(w), w])), nk = new Map(next.windows.map((w) => [winKey(w), w]));
  for (const w of next.windows) {
    const p = w.id ? pk.get(winKey(w)) : void 0;
    if (p && p.title !== w.title) ev.push({ type: "window_retitled", src, app: w.app, from: p.title, to: w.title });
  }
  const closed = prev.windows.filter((w) => !nk.has(winKey(w))), opened = next.windows.filter((w) => !pk.has(winKey(w)));
  for (const o of [...opened]) {
    const i = closed.findIndex((c) => c.app === o.app && (c.w ?? 0) > 0 && c.x === o.x && c.y === o.y && c.w === o.w && c.h === o.h);
    if (i >= 0) {
      ev.push({ type: "window_retitled", src, app: o.app, from: closed[i].title, to: o.title });
      closed.splice(i, 1);
      opened.splice(opened.indexOf(o), 1);
    }
  }
  for (const w of opened) ev.push({ type: "window_opened", src, app: w.app, title: w.title, ...isDialogWin(w) ? { dialog: true } : {} });
  for (const w of closed) ev.push({ type: "window_closed", src, app: w.app, title: w.title });
  if (prev.app !== next.app) ev.push({ type: "app_activated", src, app: next.app, from: prev.app, title: next.window });
  else if (prev.window !== next.window && !ev.some((e) => e.type === "window_retitled" && e.from === prev.window && e.to === next.window))
    ev.push({ type: "window_focused", src, app: next.app, title: next.window, from: prev.window });
  const pf = prev.focus, nf = next.focus;
  if (nf && (!pf || pf.r !== nf.r || pf.t !== nf.t || pf.cls !== nf.cls)) ev.push({ type: "focus_changed", src, app: next.app, role: nf.r, title: nf.t, chars: nf.n });
  else if (nf && pf && nf.h !== pf.h) ev.push({ type: "value_changed", src, app: next.app, role: nf.r, title: nf.t, chars: nf.n });
  return ev;
}
var q = (s) => JSON.stringify(String(s ?? "").slice(0, 70));
function fmtEvent(e) {
  const t = e.ts ? new Date(e.ts).toTimeString().slice(0, 8) + " " : "";
  const s = e.src === "host" ? "" : `${e.src}:`;
  const body = e.type === "app_activated" ? `${e.app} (from ${e.from || "-"})${e.title ? ` ${q(e.title)}` : ""}` : e.type === "window_opened" ? `${e.app} ${q(e.title)}${e.dialog ? " [dialog]" : ""}` : e.type === "window_closed" ? `${e.app} ${q(e.title)}` : e.type === "window_focused" ? `${e.app} ${q(e.title)} (from ${q(e.from)})` : e.type === "window_retitled" ? `${e.app} ${q(e.from)} -> ${q(e.to)}` : e.type === "focus_changed" ? `${e.app} ${e.role} ${q(e.title)}${e.chars != null ? ` (${e.chars} chars)` : ""}` : e.type === "value_changed" ? `${e.app} ${e.role} ${q(e.title)} -> ${e.chars ?? "?"} chars` : e.path ? e.path : [e.app, e.note].filter(Boolean).join(" ");
  return `${e.seq != null ? `#${e.seq} ` : ""}${t}${s}${e.type} ${body}`.trim();
}
var AX_INTERACTIVE = /* @__PURE__ */ new Set([
  "AXButton",
  "AXCheckBox",
  "AXRadioButton",
  "AXTextField",
  "AXTextArea",
  "AXSecureTextField",
  "AXSearchField",
  "AXPopUpButton",
  "AXComboBox",
  "AXMenuButton",
  "AXSlider",
  "AXIncrementor",
  "AXLink",
  "AXTab",
  "AXDisclosureTriangle",
  "AXColorWell",
  "AXDateField",
  "AXSegmentedControl",
  "AXRow",
  "AXCell",
  "AXMenuItem"
]);
var GUEST_INTERACTIVE_CLASS = /^(?:WindowsForms10\.)?(?:Edit|Button|ComboBox|ComboBoxEx32|ComboLBox|ListBox|SysListView32|SysTreeView32|SysDateTimePick32|SysMonthCal32|SysTabControl32|SysLink|RichEdit\w*|msctls_\w+)(?:\.|$)/i;
var GUEST_INTERACTIVE_ROLES = /* @__PURE__ */ new Set([
  "Button",
  "CheckBox",
  "RadioButton",
  "Edit",
  "ComboBox",
  "List",
  "ListItem",
  "MenuItem",
  "Hyperlink",
  "Tab",
  "TabItem",
  "Spinner",
  "Slider",
  "TreeItem",
  "DataItem",
  "SplitButton",
  "Calendar",
  "MenuBar",
  "Menu"
]);
var guestInteractive = (el) => GUEST_INTERACTIVE_ROLES.has(String(el.r)) || GUEST_INTERACTIVE_CLASS.test(String(el.cls ?? ""));
var guestRole = (el) => `${el.r}${el.r === "Pane" && el.cls ? `[${el.cls}]` : ""}`;
var run = (cmd, args, env, input, timeoutMs = 3e4) => new Promise((resolve, reject) => {
  const child = execFile(
    cmd,
    args,
    { env: env ?? process.env, encoding: "buffer", maxBuffer: 64 << 20, timeout: timeoutMs },
    // 0.6.1 (macbook): the message used to embed `-e <the whole JXA script>` BEFORE stderr, so the real error was cut off — args are
    // abbreviated now, stderr comes first-class, and a timeout says so
    (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      const a = args.slice(0, 3).map((x) => x.length > 40 ? `${x.slice(0, 37)}...` : x).join(" ");
      const why = err.killed || err.signal === "SIGTERM" ? `timed out after ${Math.round(timeoutMs / 1e3)} s` : "";
      reject(new Error(`${cmd} ${a}: ${[why, String(stderr || "").trim() || (why ? "" : err.message)].filter(Boolean).join(" \u2014 ").slice(0, 600)}`));
    }
  );
  if (input !== void 0) {
    child.stdin?.end(input);
  }
});
var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
var onPath = (bin) => (process.env.PATH ?? "").split(path2.delimiter).some((d) => {
  try {
    fs2.accessSync(path2.join(d, bin), fs2.constants.X_OK);
    return true;
  } catch {
    return false;
  }
});
var MOD_ALIASES = {
  cmd: "cmd",
  command: "cmd",
  super: "cmd",
  meta: "cmd",
  win: "cmd",
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  opt: "alt",
  shift: "shift",
  fn: "fn"
};
function parseCombo(combo) {
  const parts = combo.trim().split("+").map((s) => s.trim()).filter(Boolean);
  const key = parts.pop() ?? "";
  const mods = parts.map((m) => MOD_ALIASES[m.toLowerCase()] ?? m.toLowerCase());
  return { mods, key };
}
var MAC_KEYCODES = {
  return: 36,
  enter: 36,
  kp_enter: 76,
  tab: 48,
  space: 49,
  backspace: 51,
  delete: 51,
  escape: 53,
  esc: 53,
  forwarddelete: 117,
  home: 115,
  end: 119,
  page_up: 116,
  pageup: 116,
  prior: 116,
  page_down: 121,
  pagedown: 121,
  next: 121,
  left: 123,
  right: 124,
  down: 125,
  up: 126,
  f1: 122,
  f2: 120,
  f3: 99,
  f4: 118,
  f5: 96,
  f6: 97,
  f7: 98,
  f8: 100,
  f9: 101,
  f10: 109,
  f11: 103,
  f12: 111
};
function macKeyScript(combo) {
  const { mods, key } = parseCombo(combo);
  const using = mods.filter((m) => m !== "fn").map((m) => ({ cmd: "command down", ctrl: "control down", alt: "option down", shift: "shift down" })[m]).filter(Boolean);
  const u = using.length ? ` using {${using.join(", ")}}` : "";
  const code = MAC_KEYCODES[key.toLowerCase().replace(/[\s-]/g, "_")] ?? MAC_KEYCODES[key.toLowerCase().replace(/[\s_-]/g, "")];
  if (code !== void 0) return `tell application "System Events" to key code ${code}${u}`;
  if ([...key].length !== 1) throw new Error(`unknown key "${key}" (use a single character or a named key: Return, Tab, Escape, Up, F5, Page_Down \u2026)`);
  return `tell application "System Events" to keystroke ${asLiteral(key)}${u}`;
}
function xdoKey(combo) {
  const { mods, key } = parseCombo(combo);
  const xm = mods.map((m) => ({ cmd: "super", ctrl: "ctrl", alt: "alt", shift: "shift" })[m] ?? m);
  const named = {
    enter: "Return",
    return: "Return",
    esc: "Escape",
    escape: "Escape",
    backspace: "BackSpace",
    delete: "Delete",
    pageup: "Page_Up",
    page_up: "Page_Up",
    pagedown: "Page_Down",
    page_down: "Page_Down",
    space: "space",
    tab: "Tab",
    up: "Up",
    down: "Down",
    left: "Left",
    right: "Right"
  };
  return [...xm, named[key.toLowerCase()] ?? key].join("+");
}
function asLiteral(s) {
  return s.split("\n").map((l) => `"${l.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(" & return & ");
}
var CP1252 = {
  "\u20AC": 128,
  "\u201A": 130,
  "\u0192": 131,
  "\u201E": 132,
  "\u2026": 133,
  "\u2020": 134,
  "\u2021": 135,
  "\u02C6": 136,
  "\u2030": 137,
  "\u0160": 138,
  "\u2039": 139,
  "\u0152": 140,
  "\u017D": 142,
  "\u2018": 145,
  "\u2019": 146,
  "\u201C": 147,
  "\u201D": 148,
  "\u2022": 149,
  "\u2013": 150,
  "\u2014": 151,
  "\u02DC": 152,
  "\u2122": 153,
  "\u0161": 154,
  "\u203A": 155,
  "\u0153": 156,
  "\u017E": 158,
  "\u0178": 159
};
function normRegion(r) {
  if (Array.isArray(r) && r.length === 4 && r.every(Number.isFinite)) return r;
  if (r && typeof r === "object") {
    if ([r.x1, r.y1, r.x2, r.y2].every(Number.isFinite)) return [r.x1, r.y1, r.x2, r.y2];
    const w = r.width ?? r.w, h = r.height ?? r.h;
    if ([r.x, r.y, w, h].every(Number.isFinite)) return [r.x, r.y, r.x + w, r.y + h];
  }
  return null;
}
function fixMojibake(t) {
  if (!/[\u00c2-\u00f4][\u0080-\u00bf\u0152-\u0192\u02c6-\u02dc\u2013-\u203a\u20ac\u2122]/.test(t)) return t;
  const bytes = [];
  for (const ch of t) {
    const c = ch.codePointAt(0);
    if (c < 256) bytes.push(c);
    else if (CP1252[ch] !== void 0) bytes.push(CP1252[ch]);
    else return t;
  }
  const out = Buffer.from(bytes).toString("utf8");
  return out.includes("\uFFFD") ? t : out;
}
function x11Backend(display, apps) {
  const env = { ...process.env, DISPLAY: display };
  const xdo = (...a) => run("xdotool", a, env);
  const btn = (b) => b === "right" ? "3" : b === "middle" ? "2" : "1";
  return {
    name: `x11 ${display}`,
    async size() {
      const [w, h] = String(await xdo("getdisplaygeometry")).trim().split(/\s+/).map(Number);
      return { w, h };
    },
    async capture(w, h, region) {
      const crop = region ? ["-crop", `${region[2] - region[0]}x${region[3] - region[1]}+${region[0]}+${region[1]}`, "+repage"] : [];
      return run("import", ["-silent", "-window", "root", ...crop, "-resize", `${w}x${h}!`, "png:-"], env);
    },
    async move(p) {
      await xdo("mousemove", "--sync", String(p.x), String(p.y));
    },
    async click(p, b, n) {
      await xdo("mousemove", "--sync", String(p.x), String(p.y), "click", "--repeat", String(n), "--delay", "90", btn(b));
    },
    async drag(a, b) {
      await xdo("mousemove", "--sync", String(a.x), String(a.y), "mousedown", "1");
      await sleep(80);
      await xdo("mousemove", "--sync", String(b.x), String(b.y));
      await sleep(80);
      await xdo("mouseup", "1");
    },
    async scroll(p, dir, amount) {
      const b = { up: "4", down: "5", left: "6", right: "7" }[dir];
      await xdo("mousemove", "--sync", String(p.x), String(p.y), "click", "--repeat", String(Math.max(1, amount)), "--delay", "40", b);
    },
    async type(text, opts) {
      if (opts?.via === "paste") throw new Error('type_via "paste" is not supported on X11 yet (needs xclip); use keys with char_delay_ms');
      await xdo("type", "--delay", String(Math.max(12, Math.min(500, opts?.charDelayMs ?? 12))), "--", text);
    },
    async key(combo) {
      await xdo("key", "--clearmodifiers", ...combo.trim().split(/\s+/).map(xdoKey));
    },
    async cursor() {
      const o = String(await xdo("getmouselocation", "--shell"));
      return { x: Number(/X=(\d+)/.exec(o)?.[1]), y: Number(/Y=(\d+)/.exec(o)?.[1]) };
    },
    async launch(app) {
      if (!apps.includes(app)) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(", ")}); set NEXUS_BROWSER_DESKTOP_APPS to change it`);
      const c = spawn(app, [], { env, detached: true, stdio: "ignore" });
      c.unref();
    },
    async windows() {
      const ids = String(await xdo("search", "--onlyvisible", "--name", ".").catch(() => Buffer.from(""))).trim().split("\n").filter(Boolean);
      const rows = [];
      for (const id of ids.slice(0, 60)) {
        const name = fixMojibake(String(await xdo("getwindowname", id).catch(() => Buffer.from("?"))).trim());
        const g = String(await xdo("getwindowgeometry", "--shell", id).catch(() => Buffer.from("")));
        const v = (k) => /\d+/.exec(new RegExp(`${k}=(\\d+)`).exec(g)?.[0] ?? "")?.[0] ?? "?";
        rows.push(`${id}	${name}	${v("X")},${v("Y")} ${v("WIDTH")}x${v("HEIGHT")}`);
      }
      return rows.join("\n") || "(no visible windows)";
    },
    async state(_o) {
      const ids = String(await xdo("search", "--onlyvisible", "--name", ".").catch(() => Buffer.from(""))).trim().split("\n").filter(Boolean).slice(0, 40);
      const comm = (pid) => {
        try {
          return fs2.readFileSync(`/proc/${pid}/comm`, "utf8").trim();
        } catch {
          return "?";
        }
      };
      const windows = [];
      for (const id of ids) {
        const title = fixMojibake(String(await xdo("getwindowname", id).catch(() => Buffer.from(""))).trim());
        const pid = String(await xdo("getwindowpid", id).catch(() => Buffer.from(""))).trim();
        windows.push({ id, app: /^\d+$/.test(pid) ? comm(pid) : "?", title });
      }
      const act = String(await xdo("getactivewindow").catch(() => xdo("getwindowfocus")).catch(() => Buffer.from(""))).trim();
      const fw = windows.find((w) => w.id === act);
      return { app: fw?.app ?? "", window: fw?.title ?? "", windows, apps: [...new Set(windows.map((w) => w.app))], focus: null };
    },
    async focus(target, opts) {
      const want = opts?.title || target;
      const id = /^\d+$/.test(want) ? want : String(await xdo("search", "--onlyvisible", "--name", want)).trim().split("\n")[0];
      if (!id) throw new Error(`no visible window matches "${want}"`);
      await xdo("windowactivate", "--sync", id).catch(() => xdo("windowfocus", "--sync", id));
    },
    async systemDialogs() {
      if (!process.env.NEXUS_DESKTOP_SIMULATE_SYSTEM_DIALOG) return [];
      const rows = String(await this.windows()).split("\n").map((l) => l.split("	")).filter((c) => c.length >= 2).map((c) => ({ app: "x11", title: c[1] }));
      return simulatedDialogRows(rows);
    }
  };
}
var JXA = `ObjC.import('CoreGraphics'); ObjC.import('AppKit');
function post(t, x, y, b, n) { var e = $.CGEventCreateMouseEvent(null, t, $.CGPointMake(x, y), b); if (n) $.CGEventSetIntegerValueField(e, 1, n); $.CGEventPost(0, e); }
function run(argv) {
  var op = argv[0], a = argv.slice(1).map(Number);
  if (op === 'perms') { ObjC.import('ApplicationServices'); var ax = $.AXIsProcessTrusted(); var sr = 2; try { ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]); sr = $.CGPreflightScreenCaptureAccess() ? 1 : 0; } catch (e) { sr = 2; } return (ax ? 1 : 0) + ' ' + sr; }
  if (op === 'size') { var f = $.NSScreen.mainScreen.frame; return f.size.width + ' ' + f.size.height; }
  if (op === 'cursor') { var p = $.CGEventGetLocation($.CGEventCreate(null)); return Math.round(p.x) + ' ' + Math.round(p.y); }
  if (op === 'move') { post(5, a[0], a[1], 0, 0); return 'ok'; }
  if (op === 'click') { var dn = {0: 1, 1: 3, 2: 25}[a[2]], up = {0: 2, 1: 4, 2: 26}[a[2]];
    post(5, a[0], a[1], a[2], 0); for (var i = 1; i <= a[3]; i++) { post(dn, a[0], a[1], a[2], i); post(up, a[0], a[1], a[2], i); delay(0.06); } return 'ok'; }
  if (op === 'drag') { post(5, a[0], a[1], 0, 0); post(1, a[0], a[1], 0, 1); delay(0.08);
    for (var s = 1; s <= 12; s++) { post(6, a[0] + (a[2] - a[0]) * s / 12, a[1] + (a[3] - a[1]) * s / 12, 0, 0); delay(0.015); } post(2, a[2], a[3], 0, 1); return 'ok'; }
  if (op === 'scrollonly') { // no CGPoint: the cursor was already moved by cliclick (Big Sur's bridge cannot marshal CG structs)
    if (typeof $.CGEventCreateScrollWheelEvent2 === 'function') { $.CGEventPost(0, $.CGEventCreateScrollWheelEvent2(null, 1, 2, a[0], a[1], 0)); }
    else { if (a[0]) $.CGEventPost(0, $.CGEventCreateScrollWheelEvent(null, 1, 1, a[0])); if (a[1]) $.CGEventPost(0, $.CGEventCreateScrollWheelEvent(null, 1, 2, 0, a[1])); }
    return 'ok'; }
  if (op === 'scroll') { post(5, a[0], a[1], 0, 0);
    // CGEventCreateScrollWheelEvent2 is macOS 13+; older systems (Big Sur) get the variadic original (one axis per event).
    if (typeof $.CGEventCreateScrollWheelEvent2 === 'function') { $.CGEventPost(0, $.CGEventCreateScrollWheelEvent2(null, 1, 2, a[2], a[3], 0)); }
    else { if (a[2]) $.CGEventPost(0, $.CGEventCreateScrollWheelEvent(null, 1, 1, a[2])); if (a[3]) $.CGEventPost(0, $.CGEventCreateScrollWheelEvent(null, 1, 2, 0, a[3])); }
    return 'ok'; }
  return 'unknown op ' + op;
}`;
var JXA_MENU_LIST = `function sc(mi) { try { var c = mi.attributes.byName('AXMenuItemCmdChar').value(); if (!c) return '';
  var m = mi.attributes.byName('AXMenuItemCmdModifiers').value(); var s = ''; if (m & 4) s += 'ctrl+'; if (m & 2) s += 'opt+'; if (m & 1) s += 'shift+'; if (!(m & 8)) s += 'cmd+'; return s + (c.length === 1 ? c.toLowerCase() : c); } catch (e) { return ''; } }
function run(argv) { var se = Application('System Events'); var p = argv[0] ? se.processes.byName(argv[0]) : se.processes.whose({ frontmost: true })[0];
  var top = argv[1] || '', recent = argv[2] === '1', out = [], bars = p.menuBars[0].menuBarItems();
  for (var i = 0; i < bars.length; i++) { var bn; try { bn = bars[i].name(); } catch (e) { continue; } if (top && bn !== top) continue; var items; try { items = bars[i].menus[0].menuItems(); } catch (e) { continue; }
    for (var j = 0; j < items.length; j++) { var it = items[j], n; try { n = it.name(); } catch (e) { continue; } if (!n) continue; var en = true; try { en = it.enabled(); } catch (e) {}
      var k = sc(it); out.push(bn + ' > ' + n + (k ? '\\t' + k : '') + (en ? '' : '\\t(disabled)'));
      if (!recent && /^(open recent|recent items|recent documents|recent files)$/i.test(n)) { out.push(bn + ' > ' + n + ' > \u2026	(recent items hidden; include_recent:true to list)'); continue; }
      try { var subs = it.menus[0].menuItems(); for (var q = 0; q < subs.length; q++) { var n2; try { n2 = subs[q].name(); } catch (e) { continue; } if (!n2) continue; var k2 = sc(subs[q]); out.push(bn + ' > ' + n + ' > ' + n2 + (k2 ? '\\t' + k2 : '')); } } catch (e) {} } }
  return p.name() + '\\n' + out.join('\\n'); }`;
var JXA_AX = `function nm(x) { try { var v = x.name(); return v === null || v === undefined ? '' : String(v); } catch (e) { return ''; } }
function pick(se, o) { var p = o.app ? se.processes.byName(o.app) : se.processes.whose({ frontmost: true })[0];
  // 0.11.5 (m2 macOS 15.3.1, TextEdit not frontmost): p.windows() threw "Can't convert types (-1700)" \u2014 every scan/grab of that app failed.
  // Fall back to the AXWindows attribute, then to the process's AXWindow-role children; each step failing is named in the error.
  var wins = null, how = [], w = null;
  try { wins = p.windows(); } catch (e) { how.push('windows(): ' + e.message); }
  if (!wins) { try { wins = p.attributes.byName('AXWindows').value(); if (!wins || !wins.length) wins = null; } catch (e) { how.push('AXWindows: ' + e.message); } }
  if (!wins) { try { wins = p.uiElements.whose({ role: 'AXWindow' })(); } catch (e) { how.push('AXWindow children: ' + e.message); } }
  if (!wins) throw new Error('cannot list the windows of ' + (o.app || 'the front app') + ' (' + how.join('; ') + ')');
  if (o.window) { for (var i = 0; i < wins.length; i++) { if (nm(wins[i]).toLowerCase().indexOf(String(o.window).toLowerCase()) >= 0) { w = wins[i]; break; } } }
  else if (wins.length) w = wins[0];
  if (!w) throw new Error('no window' + (o.window ? ' matching "' + o.window + '"' : '') + ' in ' + (o.app || nm(p)));
  return { p: p, w: w }; }
function el(pr, path) { var props = {}; try { props = pr.properties(); } catch (e) {} return fromProps(props, path); }
function fromProps(props, path) { props = props || {};
  var pos = props.position || [0, 0], sz = props.size || [0, 0], v = props.value; if (v === null || v === undefined) v = '';
  var t = props.title || props.name || ''; if (t === null) t = '';
  return { p: path, r: String(props.role || ''), sr: String(props.subrole || ''), t: String(t), d: String(props.description || ''), v: String(v),
    x: Number(pos[0]) || 0, y: Number(pos[1]) || 0, w: Number(sz[0]) || 0, h: Number(sz[1]) || 0, e: props.enabled !== false, f: props.focused === true, help: String(props.help || '') }; }
function resolve(w, path) { var cur = w; for (var i = 0; i < path.length; i++) cur = cur.uiElements[path[i]]; return cur; }
function run(argv) { var o = JSON.parse(argv[0]), se = Application('System Events'), pw = pick(se, o);
  if (o.op === 'scan') { var out = [], max = o.max || 250, depth = o.depth || 12, trunc = false, events = 0, batched = 0, abatched = 0;
    // 0.4.1 (macbook: Finder 250 elements = 33 s at one Apple Event per element): fetch ALL children's properties in ONE event
    // (node.uiElements.properties()) and recurse only into CONTAINER roles; per-element fallback if the bridge refuses the batch form.
    var CONT = { AXGroup: 1, AXScrollArea: 1, AXSplitGroup: 1, AXToolbar: 1, AXTabGroup: 1, AXOutline: 1, AXTable: 1, AXRow: 1, AXList: 1, AXBrowser: 1,
      AXLayoutArea: 1, AXLayoutItem: 1, AXSheet: 1, AXDrawer: 1, AXCell: 1, AXColumn: 1, AXGrid: 1, AXRadioGroup: 1, AXPopover: 1, AXUnknown: 1, AXWebArea: 1, AXSplitter: 0 };
    var batchOK = null;   // 0.5.1: Big Sur refused the batch form at EVERY node in 0.4.1 (87.7 s / 501 events) \u2014 try once, cache the answer
    // 0.5.3 (macbook, Big Sur): per-ATTRIBUTE batching works where properties() is refused \u2014 node.uiElements.role() returns EVERY
    // child's role in ONE Apple Event (name(), position() \u2026 likewise). Roles first (gives the count); 4+ children \u2192 one event per attribute.
    var col = function (ue, attr, n) { events++; try { var r = ue[attr](); return (r && r.length === n) ? r : []; } catch (e) { return []; } };
    var t0 = Date.now(), budget = o.budget_ms || 90000, diag = null, timedOut = false;
    var walk = function (node, path, d) {
      if (Date.now() - t0 > budget) { trunc = true; timedOut = true; return; }   // 0.6.1: partial result instead of the 120 s osascript kill
      var props = null, kids = null, roles = null; events++;
      try { roles = node.uiElements.role(); } catch (e) { roles = null; }
      if (roles && roles.length === 0) return;
      // 0.6.1: batching costs 1 + 7 events vs n + 1 one-by-one \u2192 only for 8+ children (0.5.3's threshold of 4 slowed small windows 1.1 \u2192 3.4 s)
      if (roles && roles.length >= 8) { var ue = node.uiElements, rn = roles.length; abatched++; var tb = Date.now(), tk = {};
        var tc = function (attr) { var t1 = Date.now(), r = col(ue, attr, rn); tk[attr] = Date.now() - t1; return r; };
        var nm = tc('name'), de = tc('description'), va = tc('value'), po = tc('position'), sz = tc('size'), en = tc('enabled'), fo = tc('focused');
        if (!diag || rn > diag.children) diag = { children: rn, role: String(path.length ? '' : 'window'), ms: Date.now() - tb, attr_ms: tk };
        props = []; for (var a = 0; a < rn; a++) props.push({ role: roles[a], name: nm[a], description: de[a], value: va[a], position: po[a], size: sz[a],
          enabled: en.length ? en[a] : undefined, focused: fo[a] }); }
      if (!props) events++;
      if (!props && batchOK !== false) { try { props = node.uiElements.properties(); batched++; batchOK = true; } catch (e) { props = null; if (batchOK === null) { batchOK = false; events++; } } }
      if (!props) { try { kids = node.uiElements(); } catch (e) { kids = []; } }
      var n = props ? props.length : kids.length;
      for (var i = 0; i < n; i++) { if (out.length >= max) { trunc = true; return; }
        var pth = path.concat([i]); var row = props ? fromProps(props[i], pth) : el(kids[i], pth); if (!props) events++;
        row.v = row.v.slice(0, 160); out.push(row);
        if (d < depth && CONT[row.r]) walk(node.uiElements[i], pth, d + 1); } };   // containers only, on BOTH paths
    walk(pw.w, [], 1);
    return JSON.stringify({ app: nm(pw.p) || String(o.app || ''), window: nm(pw.w), els: out, truncated: trunc, timed_out: timedOut, ms: Date.now() - t0, events: events, batched: batched, abatched: abatched, batch: batchOK, diag: diag }); }
  var target, note = '';
  try { target = resolve(pw.w, o.path); target.role(); } catch (e) { throw new Error('the element at ref path [' + o.path + '] is gone or unreadable (' + e.message + ') \u2014 scan again'); }
  if (o.op === 'press') { try { target.actions.byName('AXPress').perform(); note = 'AXPress'; } catch (e) { note = 'no AXPress: ' + e; } }
  if (o.op === 'set') { target.value = o.value; delay(0.1); note = 'value set'; }
  var r = el(target, o.path); var kids = 0; try { kids = target.uiElements().length; } catch (e) {} r.n = kids; r.ok = note.indexOf('no AXPress') !== 0; r.note = note;
  if (o.op !== 'get') r.v = r.v.slice(0, 4000);
  return JSON.stringify(r); }`;
var JXA_MENU_INVOKE = `function norm(s) { return String(s).replace(/\\u2026|\\.\\.\\.$/g, '').trim().toLowerCase(); }
function pick(coll, want) { var items = coll(); for (var i = 0; i < items.length; i++) { try { if (norm(items[i].name()) === norm(want)) return items[i]; } catch (e) {} }
  var names = []; for (var j = 0; j < items.length; j++) { try { names.push(items[j].name()); } catch (e) {} } throw new Error('no menu item "' + want + '" (have: ' + names.filter(Boolean).join(', ') + ')'); }
function run(argv) { var se = Application('System Events'), path = JSON.parse(argv[0]), app = argv[1];
  var p = app ? se.processes.byName(app) : se.processes.whose({ frontmost: true })[0]; if (app) { p.frontmost = true; delay(0.25); }
  var cur = pick(p.menuBars[0].menuBarItems, path[0]);
  for (var i = 1; i < path.length; i++) { var it = pick(cur.menus[0].menuItems, path[i]); if (i === path.length - 1) { it.click(); return 'clicked ' + path.join(' > ') + ' in ' + p.name(); } cur = it; }
  cur.click(); return 'opened ' + path[0]; }`;
var JXA_STATE = `function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) | 0; return h; }
function run(argv) { var t0 = Date.now(), full = argv[0] === 'full', se = Application('System Events'), out = { app: '', window: '', windows: [], apps: [], focus: null, partial: !full };
  try { out.app = se.processes.whose({ frontmost: true }).name()[0] || ''; } catch (e) {}
  var procs = null, names = [];
  if (full) { procs = se.processes.whose({ visible: true }); try { names = procs.name(); } catch (e) {} out.apps = names; }
  else if (out.app) { names = [out.app]; out.apps = [out.app]; }
  for (var i = 0; i < names.length; i++) { var p = full ? procs[i] : se.processes.byName(names[i]), t = [], sr = [], pos = [], sz = [];
    try { t = p.windows.name(); } catch (e) { continue; }
    try { sr = p.windows.subrole(); } catch (e) {}
    try { pos = p.windows.position(); } catch (e) {}
    try { sz = p.windows.size(); } catch (e) {}
    for (var j = 0; j < t.length && j < 25; j++) { var P = pos[j] || [0, 0], S = sz[j] || [0, 0];
      out.windows.push({ app: names[i], title: String(t[j] || ''), sr: String(sr[j] || ''), x: P[0], y: P[1], w: S[0], h: S[1] }); }
    if (names[i] === out.app && t.length) out.window = String(t[0] || ''); }
  if (out.app) { try { var f = se.processes.byName(out.app).attributes.byName('AXFocusedUIElement').value();
    if (f) { var r = '', ti = '', v = null;
      try { r = f.role(); } catch (e) {}
      try { ti = f.title() || ''; } catch (e) {}
      if (!ti) { try { ti = f.description() || ''; } catch (e) {} }
      try { v = f.value(); } catch (e) {}
      var vs = (v === null || v === undefined || r === 'AXSecureTextField') ? null : String(v);
      out.focus = { r: String(r).replace(/^AX/, ''), t: String(ti).slice(0, 120), n: vs === null ? null : vs.length, h: vs === null ? 0 : hash(vs) }; } } catch (e) {} }
  out.ms = Date.now() - t0;
  return JSON.stringify(out); }`;
var JXA_AX_COMMON = `ObjC.import('AppKit'); ObjC.import('ApplicationServices');
function axv(el, a) { try { var r = Ref(); var e = $.AXUIElementCopyAttributeValue(el, a, r); return e === 0 ? r[0] : null; } catch (x) { return null; } }
function sv(v) { try { return v === null || v === undefined ? '' : String(ObjC.unwrap(v)); } catch (x) { return ''; } }
function norm(s) { return String(s).toLowerCase().replace(/\\.app$/, '').trim(); }
function findApp(want) { var apps = $.NSWorkspace.sharedWorkspace.runningApplications, n = apps.count, w = norm(want), best = null;
  for (var i = 0; i < n; i++) { var a = apps.objectAtIndex(i); if (a.activationPolicy !== 0) continue; var nm = norm(sv(a.localizedName)), bid = norm(sv(a.bundleIdentifier));
    if (nm === w || bid === w) return a; if (!best && nm && (nm.indexOf(w) >= 0 || w.indexOf(nm) >= 0)) best = a; }
  return best; }`;
var JXA_FRONT = `ObjC.import('AppKit');
function run() { var a = $.NSWorkspace.sharedWorkspace.frontmostApplication; return a ? String(ObjC.unwrap(a.localizedName)) : ''; }`;
var JXA_FOCUS = `${JXA_AX_COMMON}
function run(argv) { var o = JSON.parse(argv[0]), a = findApp(o.app);
  if (!a) throw new Error('no running app named "' + o.app + '"');
  var ax = $.AXUIElementCreateApplication(a.processIdentifier), titles = [], hit = null, wins = axv(ax, 'AXWindows');
  if (wins) { for (var i = 0; i < wins.count; i++) { var w = wins.objectAtIndex(i), t = sv(axv(w, 'AXTitle')); titles.push(t);
      if (!hit && o.title && t.toLowerCase().indexOf(String(o.title).toLowerCase()) >= 0) hit = w; } }
  if (o.title && !wins) throw new Error('cannot read the windows of ' + sv(a.localizedName) + ' (Accessibility is not granted to the app running this agent)');
  if (o.title && !hit) throw new Error('no window of ' + sv(a.localizedName) + ' has a title containing "' + o.title + '" (its windows: ' + JSON.stringify(titles) + ')');
  $.AXUIElementSetAttributeValue(ax, 'AXFrontmost', $.NSNumber.numberWithBool(true));
  a.activateWithOptions(3);
  if (hit) { $.AXUIElementPerformAction(hit, 'AXRaise'); $.AXUIElementSetAttributeValue(hit, 'AXMain', $.NSNumber.numberWithBool(true)); }
  return JSON.stringify({ app: sv(a.localizedName), window: hit ? sv(axv(hit, 'AXTitle')) : '', windows: titles }); }`;
var JXA_ACTIVATE = `${JXA_AX_COMMON}
function run(argv) { var a = findApp(argv[0]); if (!a) throw new Error('no running app named "' + argv[0] + '"'); a.activateWithOptions(3); return 'ok'; }`;
var JXA_MENU_AX = `${JXA_AX_COMMON}
function kids(el) { var c = axv(el, 'AXChildren'), out = []; if (c) for (var i = 0; i < c.count; i++) out.push(c.objectAtIndex(i)); return out; }
function nrm(s) { return String(s).replace(/\\u2026|\\.\\.\\.$/g, '').trim().toLowerCase(); }
function pick(items, want) { var names = []; for (var i = 0; i < items.length; i++) { var t = sv(axv(items[i], 'AXTitle')); if (t) names.push(t); if (t && nrm(t) === nrm(want)) return items[i]; }
  throw new Error('no menu item "' + want + '" (have: ' + names.join(', ') + ')'); }
function menuOf(item) { var k = kids(item); for (var i = 0; i < k.length; i++) if (sv(axv(k[i], 'AXRole')) === 'AXMenu') return k[i]; throw new Error('"' + sv(axv(item, 'AXTitle')) + '" has no submenu'); }
function run(argv) { var path = JSON.parse(argv[0]), want = argv[1], a = want ? findApp(want) : $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (!a) throw new Error('no running app named "' + want + '"'); var name = sv(a.localizedName), ax = $.AXUIElementCreateApplication(a.processIdentifier);
  if (want) { $.AXUIElementSetAttributeValue(ax, 'AXFrontmost', $.NSNumber.numberWithBool(true)); a.activateWithOptions(3); delay(0.25); }
  var bar = axv(ax, 'AXMenuBar'); if (!bar) throw new Error('cannot read the menu bar of ' + name + ' (Accessibility is not granted to the app running this agent)');
  var cur = pick(kids(bar), path[0]);
  for (var i = 1; i < path.length; i++) { var it = pick(kids(menuOf(cur)), path[i]);
    if (i === path.length - 1) { var e = $.AXUIElementPerformAction(it, 'AXPress'); if (e !== 0) throw new Error('AXPress failed (' + e + ')'); return 'clicked ' + path.join(' > ') + ' in ' + name; } cur = it; }
  var e0 = $.AXUIElementPerformAction(cur, 'AXPress'); if (e0 !== 0) throw new Error('AXPress failed (' + e0 + ')'); return 'opened ' + path[0]; }`;
function macBackend(apps, useCliclick = onPath("cliclick"), hooks) {
  const jxa = async (...a) => {
    try {
      return String(await run("osascript", ["-l", "JavaScript", "-e", JXA, ...a.map(String)])).trim();
    } catch (e) {
      if (/type encoding|NSGetSizeAndAlignment/i.test(String(e?.message))) throw new Error(`this macOS's JavaScript bridge cannot pass screen coordinates (CG structs); install cliclick (https://github.com/BlueM/cliclick/releases) on PATH and retry. (${String(e.message).slice(0, 160)})`);
      throw e;
    }
  };
  const PERM_HINT = "macOS permission missing: System Preferences \u2192 Security & Privacy \u2192 Privacy \u2192 Accessibility (and Automation \u2192 System Events) for the app running this agent, then restart that app";
  const osa = (script) => run("osascript", ["-e", script], void 0, void 0, 12e3).catch((e) => {
    const m = String(e?.message ?? e);
    if (/-609|-1743|-25211|-1719|Connection is invalid|not allowed assistive|not authori[sz]ed|timed? ?out|ETIMEDOUT|SIGTERM/i.test(m) || /keystroke|key code/.test(script) && !m.trim().split(": ").pop()) throw new Error(`${PERM_HINT} (${m.slice(0, 200)})`);
    throw e;
  });
  const cc = (...a) => run("cliclick", ["-e", "40", ...a]);
  const fallbackOk = async (reqs) => !hooks || hooks.mayPrompt() || await hooks.known(reqs).catch(() => false);
  const tmp2 = () => path2.join(os2.tmpdir(), `nexus-desktop-${process.pid}-${Date.now()}.png`);
  return {
    name: `macos (${useCliclick ? "cliclick" : "CoreGraphics"})`,
    async size() {
      const viaFinder = async () => {
        const b = String(await osa('tell application "Finder" to get bounds of window of desktop')).trim().split(/,\s*/).map(Number);
        if (b.length === 4 && b[2] > 0 && b[3] > 0) return { w: b[2] - b[0], h: b[3] - b[1] };
        throw new Error("no bounds");
      };
      const viaProfiler = async () => {
        const j = JSON.parse(String(await run("system_profiler", ["SPDisplaysDataType", "-json"])));
        for (const gpu of j.SPDisplaysDataType ?? []) for (const d of gpu.spdisplays_ndrvs ?? []) {
          const r = /(\d+)\s*x\s*(\d+)/.exec(d._spdisplays_resolution ?? d.spdisplays_resolution ?? "");
          if (r && (d.spdisplays_main === "spdisplays_yes" || (gpu.spdisplays_ndrvs ?? []).length === 1)) return { w: +r[1], h: +r[2] };
        }
        throw new Error("no resolution");
      };
      const viaJxa = async () => {
        const [w, h] = (await jxa("size")).split(/\s+/).map(Number);
        if (!(w > 0 && h > 0)) throw new Error("no size");
        return { w: Math.round(w), h: Math.round(h) };
      };
      const finderKnown = !hooks || await hooks.known([autoReq("Finder")]).catch(() => false);
      const order = !hooks ? [viaFinder, viaProfiler, viaJxa] : finderKnown ? [viaFinder, viaProfiler, viaJxa] : hooks.mayPrompt() ? [viaJxa, viaProfiler, viaFinder] : [viaJxa, viaProfiler];
      let last = null;
      for (const f of order) {
        try {
          return await f();
        } catch (e) {
          last = e;
        }
      }
      throw new Error(`cannot read the screen size${hooks && !hooks.mayPrompt() && !finderKnown ? " without asking Finder (unattended: Automation for Finder is not granted)" : ""}: ${String(last?.message ?? last).slice(0, 160)}`);
    },
    // 0.13: NSWorkspace (no Apple Event, no permission); the System Events form is the fallback
    async frontApp() {
      try {
        const n = String(await run("osascript", ["-l", "JavaScript", "-e", JXA_FRONT], void 0, void 0, 8e3)).trim();
        if (n) return n;
      } catch {
      }
      if (!await fallbackOk([autoReq(SYSTEM_EVENTS)])) return "";
      return String(await osa('tell application "System Events" to name of first process whose frontmost is true')).trim();
    },
    async state(o) {
      return JSON.parse(String(await run("osascript", ["-l", "JavaScript", "-e", JXA_STATE, o?.full === false ? "light" : "full"], void 0, void 0, o?.timeoutMs ?? 1e4)).trim());
    },
    async permissions() {
      try {
        const [ax, sr] = (await jxa("perms")).split(/\s+/).map(Number);
        return { accessibility: ax === 1, ...sr === 2 ? {} : { screen_recording: sr === 1 } };
      } catch {
        return {};
      }
    },
    async hotCorners() {
      const out = [];
      for (const c of ["tl", "tr", "bl", "br"]) {
        const v = await run("defaults", ["read", "com.apple.dock", `wvous-${c}-corner`]).then((b) => Number(String(b).trim())).catch(() => 0);
        if (v > 1) out.push(c);
      }
      return out;
    },
    async capture(w, h, region) {
      const f = tmp2(), g = tmp2();
      try {
        const r = region ? ["-R", `${region[0]},${region[1]},${region[2] - region[0]},${region[3] - region[1]}`] : ["-m"];
        await run("screencapture", ["-x", "-t", "png", ...r, f]);
        await run("sips", ["-z", String(h), String(w), f, "--out", g]);
        return fs2.readFileSync(g);
      } finally {
        for (const p of [f, g]) {
          try {
            fs2.unlinkSync(p);
          } catch {
          }
        }
      }
    },
    async move(p) {
      useCliclick ? await cc(`m:${p.x},${p.y}`) : await jxa("move", p.x, p.y);
    },
    async click(p, b, n) {
      if (useCliclick && b !== "middle") {
        const c = b === "right" ? "rc" : n === 2 ? "dc" : n === 3 ? "tc" : "c";
        await cc(`${c}:${p.x},${p.y}`);
        return;
      }
      await jxa("click", p.x, p.y, b === "right" ? 1 : b === "middle" ? 2 : 0, n);
    },
    async drag(a, b) {
      useCliclick ? await cc(`dd:${a.x},${a.y}`, `dm:${b.x},${b.y}`, `du:${b.x},${b.y}`) : await jxa("drag", a.x, a.y, b.x, b.y);
    },
    async scroll(p, dir, amount) {
      const n = Math.max(1, amount);
      const dy = dir === "up" ? n : dir === "down" ? -n : 0;
      const dx = dir === "left" ? n : dir === "right" ? -n : 0;
      if (useCliclick) {
        await cc(`m:${p.x},${p.y}`);
        await jxa("scrollonly", dy, dx);
      } else await jxa("scroll", p.x, p.y, dy, dx);
    },
    async type(text, opts) {
      if (opts?.via === "paste") {
        let saved = null;
        try {
          saved = await run("pbpaste", []);
        } catch {
        }
        await run("pbcopy", [], void 0, text);
        try {
          await sleep(120);
          await this.key(opts.pasteKey ?? "cmd+v");
          await sleep(350);
        } finally {
          if (saved !== null) {
            try {
              await run("pbcopy", [], void 0, saved.toString());
            } catch {
            }
          }
        }
        return;
      }
      const d = opts?.charDelayMs ?? 0;
      if (d > 0) {
        await run("osascript", ["-e", `set t to ${asLiteral(text)}
tell application "System Events"
repeat with c in (characters of t)
keystroke (c as text)
delay ${(Math.min(500, d) / 1e3).toFixed(3)}
end repeat
end tell`], void 0, void 0, 12e3 + text.length * (Math.min(500, d) + 60));
        return;
      }
      await osa(`tell application "System Events" to keystroke ${asLiteral(text)}`);
    },
    async key(combo) {
      for (const k of combo.trim().split(/\s+/)) {
        await osa(macKeyScript(k));
        await sleep(40);
      }
    },
    async cursor() {
      const [x, y] = (useCliclick ? String(await cc("p")).trim().replace(",", " ") : await jxa("cursor")).split(/\s+/).map(Number);
      return { x, y };
    },
    async launch(app) {
      if (!apps.includes(app)) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(", ")}); set NEXUS_BROWSER_DESKTOP_APPS to change it`);
      await run("open", ["-a", app]);
    },
    async windows() {
      const s = `var se = Application('System Events'), out = [];
se.processes.whose({ visible: true })().forEach(function (p) { try { p.windows().forEach(function (w) {
  var pos = w.position(), sz = w.size(); out.push(p.name() + '\\t' + w.name() + '\\t' + pos[0] + ',' + pos[1] + ' ' + sz[0] + 'x' + sz[1]); }); } catch (e) {} });
out.join('\\n');`;
      return String(await run("osascript", ["-l", "JavaScript", "-e", s])).trim() || "(no windows \u2014 is Accessibility granted to the host app?)";
    },
    // 0.13: AX first (AXFrontmost + AXRaise of the window whose title matches; Accessibility only). 0.12.2: focus_window then re-reads the front app and, if
    // unchanged, calls activateApp (by application name). The System Events `frontmost` form is the FALLBACK (no title; interactive or already granted).
    async focus(target, opts) {
      let axErr = "";
      try {
        await run("osascript", ["-l", "JavaScript", "-e", JXA_FOCUS, JSON.stringify({ app: target, title: opts?.title ?? "" })], void 0, void 0, 15e3);
        return;
      } catch (e) {
        axErr = String(e?.message ?? e).split(": ").slice(-1)[0].slice(0, 300);
      }
      if (opts?.title) throw new Error(axErr);
      if (!await fallbackOk([autoReq(SYSTEM_EVENTS)])) throw new Error(`${axErr} (the AppleScript fallback was not used: unattended and Automation for System Events is not granted)`);
      await osa(`tell application "System Events" to set frontmost of process ${asLiteral(target)} to true`);
    },
    async activateApp(name) {
      let axErr = "";
      try {
        await run("osascript", ["-l", "JavaScript", "-e", JXA_ACTIVATE, name], void 0, void 0, 1e4);
        return;
      } catch (e) {
        axErr = String(e?.message ?? e).split(": ").slice(-1)[0].slice(0, 200);
      }
      if (!await fallbackOk([autoReq(canonicalAppName(name))])) throw new Error(`${axErr} (the AppleScript fallback was not used: unattended and Automation for ${canonicalAppName(name)} is not granted)`);
      await osa(`tell application ${asLiteral(name)} to activate`);
    },
    systemDialogs: macDialogCheck(),
    async menuList(app, top, includeRecent) {
      return String(await run("osascript", ["-l", "JavaScript", "-e", JXA_MENU_LIST, app ?? "", top ?? "", includeRecent ? "1" : ""], void 0, void 0, 9e4)).trim();
    },
    async menuInvoke(p, app) {
      let axErr = "";
      try {
        return String(await run("osascript", ["-l", "JavaScript", "-e", JXA_MENU_AX, JSON.stringify(p), app ?? ""], void 0, void 0, 2e4)).trim();
      } catch (e) {
        axErr = String(e?.message ?? e).split(": ").slice(-1)[0].slice(0, 300);
      }
      if (/no menu item|has no submenu/.test(axErr) || !await fallbackOk([autoReq(SYSTEM_EVENTS)])) throw new Error(`${axErr}${/no menu item|has no submenu/.test(axErr) ? "" : " (the System Events fallback was not used: unattended and Automation for System Events is not granted)"}`);
      return String(await run("osascript", ["-l", "JavaScript", "-e", JXA_MENU_INVOKE, JSON.stringify(p), app ?? ""], void 0, void 0, 2e4)).trim();
    },
    async axScan(o) {
      return JSON.parse(String(await run("osascript", ["-l", "JavaScript", "-e", JXA_AX, JSON.stringify({ op: "scan", ...o })], void 0, void 0, 12e4)));
    },
    async axAct(o) {
      return JSON.parse(String(await run("osascript", ["-l", "JavaScript", "-e", JXA_AX, JSON.stringify({ op: o.act, app: o.app, window: o.window, path: o.path, value: o.value })], void 0, void 0, 3e4)));
    },
    async shortcutSet(app, title, equiv) {
      const bid = String(await run("osascript", ["-e", `id of app ${asLiteral(app)}`])).trim();
      await run("defaults", ["write", bid, "NSUserKeyEquivalents", "-dict-add", title, equiv]);
      try {
        const cur = String(await run("defaults", ["read", "com.apple.universalaccess", "com.apple.custommenu.apps"]).catch(() => Buffer.from("")));
        if (!cur.includes(bid)) await run("defaults", ["write", "com.apple.universalaccess", "com.apple.custommenu.apps", "-array-add", bid]);
      } catch {
      }
      return bid;
    },
    async shortcutList(app) {
      const bid = String(await run("osascript", ["-e", `id of app ${asLiteral(app)}`])).trim();
      const t = await run("defaults", ["read", bid, "NSUserKeyEquivalents"]).then(String).catch(() => "");
      return parseKeyEquivalents(t);
    },
    async shortcutRemove(app, title) {
      const bid = String(await run("osascript", ["-e", `id of app ${asLiteral(app)}`])).trim();
      const cur = parseKeyEquivalents(await run("defaults", ["read", bid, "NSUserKeyEquivalents"]).then(String).catch(() => ""));
      if (!(title in cur)) throw new Error(`no app shortcut "${title}" for ${app}`);
      delete cur[title];
      const rest = Object.entries(cur).flat();
      if (rest.length) await run("defaults", ["write", bid, "NSUserKeyEquivalents", "-dict", ...rest]);
      else await run("defaults", ["delete", bid, "NSUserKeyEquivalents"]);
      return bid;
    }
  };
}
var READ_ONLY_ACTIONS = /^(screenshot|info|windows|stats|scan|grab|context|watch|cursor_position|zoom|wait|guest_ping|guest_windows|guest_scan|guest_grab)$/;
var DEFAULT_APPS = process.platform === "darwin" ? ["Disk Utility", "Terminal", "Finder", "System Settings", "System Information", "Activity Monitor", "Console", "TextEdit", "Safari"] : ["xterm", "gnome-terminal", "gedit", "nautilus", "gnome-disks", "xclock"];
function desktopMode() {
  const m = (process.env.NEXUS_DESKTOP || process.env.NEXUS_BROWSER_DESKTOP || "").toLowerCase();
  return m === "virtual" || m === "real" ? m : null;
}
function createDesktop(o) {
  const apps = o.apps ?? (process.env.NEXUS_BROWSER_DESKTOP_APPS ? process.env.NEXUS_BROWSER_DESKTOP_APPS.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_APPS);
  const unattended = o.unattended ?? isUnattended();
  const macReal = !o.backend && process.platform === "darwin" && o.mode === "real";
  let policy;
  const hooks = { mayPrompt: () => !unattended, known: (r) => policy.known(r) };
  const rawBackend = o.backend ?? (macReal ? macBackend(apps, void 0, hooks) : x11Backend(o.display ?? process.env.NEXUS_BROWSER_DESKTOP_DISPLAY ?? (o.mode === "virtual" ? ":99" : process.env.DISPLAY ?? ":0"), apps));
  policy = createPermissionPolicy({ active: macReal || !!o.permissionProbe, unattended, home: o.home, probe: o.permissionProbe ?? (macReal ? macProbe() : void 0), host: o.hostApp ?? detectHostApp() });
  const backend = policy.wrap(rawBackend);
  const maxW = o.maxWidth ?? Number(process.env.NEXUS_BROWSER_DESKTOP_MAX_WIDTH ?? 1280);
  const stopFile = path2.join(o.home, "DESKTOP_STOP");
  const logFile = path2.join(o.home, "desktop-actions.log");
  let geo = null;
  let spot;
  async function failsafeCorner() {
    if (spot !== void 0) return spot;
    const want = (o.failsafe ?? process.env.NEXUS_BROWSER_DESKTOP_FAILSAFE ?? (backend.name.startsWith("macos") ? "top" : "tl")).toLowerCase();
    if (want === "off") return spot = null;
    if (["top", "bottom"].includes(want)) return spot = want;
    const hot = new Set(await backend.hotCorners?.().catch(() => []) ?? []);
    spot = hot.has(want) ? ["tl", "tr", "bl", "br"].find((c) => !hot.has(c)) ?? "top" : want;
    return spot;
  }
  const cornerPt = (c, g) => c === "top" ? { x: Math.floor(g.w / 2), y: 0 } : c === "bottom" ? { x: Math.floor(g.w / 2), y: g.h - 1 } : { x: c[1] === "l" ? 0 : g.w - 1, y: c[0] === "t" ? 0 : g.h - 1 };
  let disarmedOnSpot = false;
  let stopLatched = null;
  let stopVanishLogged = false;
  const STOP_MSG = (why) => `desktop control is STOPPED by the user (${why}). Do not try to resume, move the cursor, or touch the stop file: end this task now and tell the user what you were doing. Only the user can resume (they delete the stop file and restart the agent).`;
  let permCache = null;
  async function perms() {
    if (!backend.permissions) return {};
    if (!permCache || Date.now() - permCache.at > 1e4) permCache = { at: Date.now(), p: await backend.permissions() };
    return permCache.p;
  }
  let verifiedArrivals = 0;
  async function verifyAt(target, what) {
    if (o.mode !== "real") return;
    const c = await backend.cursor().catch(() => null);
    if (spot && geo) {
      const k = cornerPt(spot, geo);
      if (Math.abs(target.x - k.x) > 2 || Math.abs(target.y - k.y) > 2) disarmedOnSpot = false;
    }
    if (c && (Math.abs(c.x - target.x) > 3 || Math.abs(c.y - target.y) > 3)) {
      if (verifiedArrivals > 0) throw new Error(`${what}: the cursor is at ${c.x},${c.y}, not ${target.x},${target.y} \u2014 the pointer was moved (by the user or another program) since the last action, so this one was not delivered; take a fresh screenshot and retry`);
      throw new Error(`${what}: the cursor is at ${c.x},${c.y}, not ${target.x},${target.y} \u2014 input was ignored (on macOS: Accessibility permission for the app running this agent)`);
    }
    if (c) verifiedArrivals++;
  }
  async function geometry() {
    const { w, h } = await backend.size();
    const sw = Math.min(w, maxW);
    const f = w / sw;
    const sh = Math.round(h / f);
    geo = { w, h, sw, sh, f };
    return geo;
  }
  const toScreen = (c, g) => {
    if (!Array.isArray(c) || c.length !== 2 || !c.every(Number.isFinite)) throw new Error("coordinate must be [x, y] in screenshot pixels");
    const [x, y] = c;
    if (x < 0 || y < 0 || x > g.sw || y > g.sh) throw new Error(`coordinate [${x}, ${y}] is outside the ${g.sw}\xD7${g.sh} screenshot`);
    return { x: Math.round(x * g.f), y: Math.round(y * g.f) };
  };
  async function shot() {
    const g = geo ?? await geometry();
    return { png: await backend.capture(g.sw, g.sh), width: g.sw, height: g.sh };
  }
  function audit(entry) {
    try {
      fs2.mkdirSync(o.home, { recursive: true });
      fs2.appendFileSync(logFile, JSON.stringify({ ts: (/* @__PURE__ */ new Date()).toISOString(), mode: o.mode, ...entry }) + "\n");
    } catch {
    }
  }
  let saveSeq = 0;
  function saveShot(png, a) {
    if (a.save === false) return null;
    const req = a.save === true ? true : typeof a.save === "string" && a.save.trim() ? a.save : typeof a.path === "string" && a.path.trim() ? a.path : null;
    if (!req) return null;
    const full = resolveSavePath(req, o.home, process.env, Date.now(), saveSeq++);
    fs2.mkdirSync(path2.dirname(full), { recursive: true });
    const real = fs2.realpathSync(path2.dirname(full));
    const roots = saveDirs(o.home).map((d) => {
      try {
        return fs2.realpathSync(d);
      } catch {
        return d;
      }
    });
    if (!roots.some((r) => real === r || real.startsWith(r + path2.sep))) throw new Error(`save: "${path2.basename(full)}" resolves outside the allowed folders`);
    if (fs2.existsSync(full) && a.overwrite !== true) throw new Error(`save: ${path2.basename(full)} already exists (overwrite:true replaces it)`);
    fs2.writeFileSync(`${full}.tmp`, png);
    fs2.renameSync(`${full}.tmp`, full);
    audit({ action: "save_screenshot", file: path2.basename(full), bytes: png.length, ok: true });
    return `saved ${full} (${png.length} bytes)`;
  }
  const errClass = (m) => /FAILSAFE/.test(m) ? "failsafe" : /STOPPED/.test(m) ? "stopped" : /Unattended mode never shows/.test(m) ? "permission_refused" : /permission dialog is open/.test(m) ? "dialog_open" : /did not come to the front|front app is still/.test(m) ? "focus_failed" : /permission|Accessibility|Screen Recording/i.test(m) ? "permission" : /pointer was moved/.test(m) ? "cursor_moved" : /input was ignored/.test(m) ? "input_ignored" : /allow-list/.test(m) ? "allow_list" : /outside the|coordinate must|region must/.test(m) ? "coordinate" : /timed? ?out|ETIMEDOUT|SIGTERM/i.test(m) ? "timeout" : /cliclick|type encoding/i.test(m) ? "backend" : "other";
  function summarize(sinceMin, logPath) {
    let rows = [];
    try {
      rows = fs2.readFileSync(logPath ?? logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      }).filter(Boolean);
    } catch {
    }
    if (sinceMin) {
      const cut = Date.now() - sinceMin * 6e4;
      rows = rows.filter((r) => Date.parse(r.ts) >= cut);
    }
    const pct = (xs, p) => {
      if (!xs.length) return null;
      const v = [...xs].sort((x, y) => x - y);
      return v[Math.min(v.length - 1, Math.floor(p * v.length))];
    };
    const by = {};
    const classes = {};
    for (const r of rows) {
      const k = r.action ?? "?";
      const b = by[k] ??= { n: 0, err: 0, ms: [] };
      b.n++;
      if (r.ok === false) {
        b.err++;
        classes[r.err_class ?? "other"] = (classes[r.err_class ?? "other"] ?? 0) + 1;
      }
      if (typeof r.ms === "number") b.ms.push(r.ms);
    }
    const actions = Object.fromEntries(Object.entries(by).sort((x, y) => y[1].n - x[1].n).map(([k, b]) => [k, { n: b.n, err: b.err, p50_ms: pct(b.ms, 0.5), p95_ms: pct(b.ms, 0.95) }]));
    return {
      version: VERSION,
      backend: backend.name,
      mode: o.mode,
      log: logPath ?? logFile,
      window_min: sinceMin ?? null,
      actions_total: rows.length,
      errors_total: rows.filter((r) => r.ok === false).length,
      error_classes: classes,
      actions,
      first_ts: rows[0]?.ts ?? null,
      last_ts: rows.at(-1)?.ts ?? null
    };
  }
  async function guard() {
    if ((await perms()).accessibility === false) throw new Error("macOS permission missing: Accessibility is not granted to the app running this agent (System Preferences \u2192 Security & Privacy \u2192 Privacy \u2192 Accessibility), so clicks and keys would be silently ignored. Restart that app after granting.");
    if (stopLatched) {
      if (!fs2.existsSync(stopFile) && !stopVanishLogged) {
        stopVanishLogged = true;
        audit({ action: "stop_file_removed_while_latched", ok: false, err_class: "stopped" });
      }
      throw new Error(STOP_MSG(stopLatched));
    }
    if (fs2.existsSync(stopFile)) {
      stopLatched = "stop file present";
      throw new Error(STOP_MSG(stopLatched));
    }
    if (o.mode === "real") {
      const fc = await failsafeCorner();
      const g = geo ?? await geometry();
      const c = fc ? await backend.cursor().catch(() => null) : null;
      if (c && fc) {
        const k = cornerPt(fc, g);
        const onSpot = Math.abs(c.x - k.x) <= 2 && Math.abs(c.y - k.y) <= 2;
        if (!onSpot) disarmedOnSpot = false;
        if (onSpot && !disarmedOnSpot) {
          disarmedOnSpot = true;
          fs2.mkdirSync(o.home, { recursive: true });
          fs2.writeFileSync(stopFile, `failsafe tripped ${(/* @__PURE__ */ new Date()).toISOString()} (cursor parked at the ${fc} failsafe spot)
`);
          stopLatched = `failsafe tripped: cursor parked at the ${fc} spot`;
          throw new Error(`FAILSAFE: ${STOP_MSG(stopLatched)}`);
        }
      }
    }
  }
  const macroDir = path2.join(o.home, "macros");
  const macroPath = (name) => {
    if (!MACRO_NAME.test(name ?? "")) throw new Error("macro name: letters, digits, _ and - (max 64)");
    return path2.join(macroDir, `${name}.json`);
  };
  const readMacro = (name) => {
    const f = macroPath(name);
    if (!fs2.existsSync(f)) throw new Error(`no macro "${name}" \u2014 macro {op:"list"} shows the saved ones`);
    return JSON.parse(fs2.readFileSync(f, "utf8"));
  };
  const platformOf = (a) => a.platform ?? (backend.name.startsWith("macos") ? "mac" : "win");
  const quietSrc = (st) => st.kind === "action" && (st.action.action === "type" || st.action.action === "fill_field") ? `${st.src.split(/\s+/)[0]} (${String(st.action.text ?? "").length} chars)` : st.src.slice(0, 90);
  function collectSteps(src, vars, depth) {
    const out = [];
    if (depth > 5) return out;
    src.split("\n").forEach((line, i) => {
      let st;
      try {
        st = parseLine(substitute(line, vars, i + 1), i + 1);
      } catch {
        return;
      }
      if (!st) return;
      if (st.kind === "set") vars[st.name] = st.value;
      else if (st.kind === "macro") {
        try {
          out.push(...collectSteps(readMacro(st.name).script, { ...vars, ...st.vars }, depth + 1));
        } catch {
        }
      } else if (st.kind === "wait_window") out.push({ action: "windows", args: {} });
      else if (st.kind === "action") out.push({ action: st.action.action, args: st.action });
    });
    return out;
  }
  let dlgCache = null;
  const watchdogOn = process.env.NEXUS_DESKTOP_DIALOG_WATCHDOG !== "0";
  async function openDialogs(force = false) {
    if (!watchdogOn || !backend.systemDialogs) return [];
    if (!force && dlgCache && Date.now() - dlgCache.at < 1200) return dlgCache.rows;
    const rows = await backend.systemDialogs().catch(() => []);
    dlgCache = { at: Date.now(), rows };
    return rows;
  }
  async function dialogGate(action) {
    if (READ_ONLY_ACTIONS.test(action)) return;
    const rows = await openDialogs();
    if (rows.length) throw new Error(`${action} not performed: ${dialogMessage(rows, true)}`);
  }
  async function runScript(textSrc, vars, depth, log, images) {
    if (depth > 5) throw new Error("macro nesting deeper than 5 (a macro calling itself?)");
    const lines = textSrc.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const ln = i + 1, t0 = Date.now(), pre = "  ".repeat(depth);
      const st = parseLine(substitute(lines[i], vars, ln), ln);
      if (!st) continue;
      try {
        if (st.kind === "set") {
          vars[st.name] = st.value;
          log.push(`${pre}L${ln} set ${st.name}`);
          continue;
        }
        if (st.kind === "macro") {
          const m = readMacro(st.name);
          log.push(`${pre}L${ln} macro ${st.name}`);
          await runScript(m.script, { ...vars, ...st.vars }, depth + 1, log, images);
          continue;
        }
        if (st.kind === "wait_window") {
          const re = new RegExp(st.pattern, "i"), end = Date.now() + st.timeoutS * 1e3;
          let hit = false;
          while (Date.now() < end) {
            if (re.test(await backend.windows())) {
              hit = true;
              break;
            }
            await sleep(400);
          }
          if (!hit) throw new Error(`no window matching /${st.pattern}/ within ${st.timeoutS} s`);
          log.push(`${pre}L${ln} wait_window ${st.pattern} \u2014 ${Date.now() - t0} ms`);
          continue;
        }
        await dialogGate(String(st.action.action));
        const r = await act({ screenshot: false, settle_ms: 150, _in_script: true, ...st.action });
        if (r.isError) throw new Error(r.content?.[0]?.text ?? "failed");
        const explicit = st.action.action === "zoom" || st.action.action === "screenshot";
        for (const c of r.content ?? []) if (c.type === "image") {
          const n = images.filter((x) => x.__k === (explicit ? "e" : "a")).length;
          if (n < (explicit ? 6 : 3)) images.push({ __k: explicit ? "e" : "a", label: `[line ${ln}: ${st.action.action}]`, part: c });
        }
        audit({ action: st.action.action, via: "script", ms: Date.now() - t0, ok: true, chars: typeof st.action.text === "string" && (st.action.action === "type" || st.action.action === "fill_field") ? st.action.text.length : void 0 });
        log.push(`${pre}L${ln} ${quietSrc(st)} \u2014 ${Date.now() - t0} ms`);
      } catch (e) {
        const m = String(e?.message ?? e);
        audit({ action: st.action?.action ?? st.kind, via: "script", ms: Date.now() - t0, ok: false, err_class: errClass(m), error: m.slice(0, 300) });
        throw new Error(m.startsWith("line ") ? m : `line ${ln} (${quietSrc(st)}): ${m}`);
      }
    }
  }
  async function validateOp(src, vars, liveMenus) {
    let names = [];
    try {
      names = fs2.readdirSync(macroDir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
    } catch {
    }
    const rm = (n) => {
      try {
        return readMacro(n);
      } catch {
        return null;
      }
    };
    const g = geo ?? await geometry().catch(() => null);
    const base = {
      vars,
      platform: platformOf({}),
      macos: backend.name.startsWith("macos"),
      readMacro: rm,
      macroNames: names,
      apps,
      ...g ? { screen: { width: g.sw, height: g.sh } } : {}
    };
    const want = /* @__PURE__ */ new Map();
    validateScript(src, { ...base, menuPaths: (app, top) => {
      want.set(`${app ?? ""}\0${top}`, { app, top });
      return null;
    } });
    const trees = /* @__PURE__ */ new Map();
    let live = "checked";
    if (!liveMenus) live = "skipped";
    else if (want.size && !backend.menuList) live = "unavailable";
    else for (const [k, w] of want) {
      try {
        trees.set(k, parseMenuList(await backend.menuList(w.app, w.top, false)));
      } catch {
        live = "unavailable";
      }
    }
    const r = validateScript(src, { ...base, menuPaths: (app, top) => trees.get(`${app ?? ""}\0${top}`) ?? null });
    return { content: [{ type: "text", text: formatValidateReport(r, live) }] };
  }
  function macroOp(a) {
    const text = (t) => ({ type: "text", text: t });
    const op = a.op ?? "list";
    if (op === "list") {
      let names = [];
      try {
        names = fs2.readdirSync(macroDir).filter((f) => f.endsWith(".json"));
      } catch {
      }
      return { content: [text(names.map((f) => {
        const m = JSON.parse(fs2.readFileSync(path2.join(macroDir, f), "utf8"));
        return `${m.name}	${m.description ?? ""}`;
      }).join("\n") || '(no macros yet \u2014 macro {op:"save", name, script, description})')] };
    }
    if (op === "show") {
      const m = readMacro(a.name);
      return { content: [text(JSON.stringify(m, null, 1))] };
    }
    if (op === "delete") {
      fs2.unlinkSync(macroPath(a.name));
      return { content: [text(`deleted macro ${a.name}`)] };
    }
    if (op === "save") {
      if (typeof a.script !== "string" || !a.script.trim()) throw new Error("macro save needs script");
      a.script.split("\n").forEach((l, i) => parseLine(l.replace(/\$\{[A-Za-z_]\w*\}/g, "0"), i + 1));
      fs2.mkdirSync(macroDir, { recursive: true });
      fs2.writeFileSync(macroPath(a.name), JSON.stringify({ name: a.name, description: a.description ?? "", script: a.script, saved_at: (/* @__PURE__ */ new Date()).toISOString() }, null, 1));
      return { content: [text(`saved macro ${a.name} (${a.script.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).length} steps) \u2014 run with {action:"run", macro:"${a.name}", vars:{\u2026}}`)] };
    }
    throw new Error(`macro op ${op}: list | show | save | delete | validate`);
  }
  let lastScan = null;
  const axScanFile = path2.join(o.home, "last-ax-scan.json"), guestScanFile = path2.join(o.home, "last-guest-scan.json");
  const persist = (file, v) => {
    try {
      fs2.mkdirSync(o.home, { recursive: true });
      fs2.writeFileSync(`${file}.tmp`, JSON.stringify(v));
      fs2.renameSync(`${file}.tmp`, file);
    } catch {
    }
  };
  const restore = (file) => {
    try {
      const v = JSON.parse(fs2.readFileSync(file, "utf8"));
      return v && Array.isArray(v.els) ? v : null;
    } catch {
      return null;
    }
  };
  const ensureScan = () => {
    if (!lastScan) lastScan = restore(axScanFile);
    return lastScan;
  };
  const AX_ONLY = "scan/grab/press/set_value read the macOS Accessibility tree \u2014 not available here (X11: AT-SPI not wired yet). Inside a Parallels Windows guest the guest's controls are invisible to macOS: use screenshot/zoom + keyboard/macros there.";
  const refEl = (ref) => {
    if (!ensureScan()) throw new Error('no scan yet \u2014 run {action:"scan"} first (refs come from the most recent scan)');
    const m = /^e(\d+)$/.exec(String(ref ?? ""));
    const el = m ? lastScan.els[Number(m[1]) - 1] : void 0;
    if (!el) throw new Error(`unknown ref "${ref}" (last scan has e1\u2013e${lastScan.els.length})`);
    return el;
  };
  const centerPx = (el, g) => {
    let x0 = el.x, y0 = el.y, x1 = el.x + el.w, y1 = el.y + el.h;
    if (g.w && g.h) {
      const cx0 = Math.max(x0, 0), cy0 = Math.max(y0, 0), cx1 = Math.min(x1, g.w), cy1 = Math.min(y1, g.h);
      if (cx1 > cx0 && cy1 > cy0) {
        x0 = cx0;
        y0 = cy0;
        x1 = cx1;
        y1 = cy1;
      }
    }
    return [Math.round((x0 + x1) / 2 / g.f), Math.round((y0 + y1) / 2 / g.f)];
  };
  const elLine = (el, i, g) => {
    const [cx, cy] = centerPx(el, g);
    const label = el.t || el.d;
    return `e${i + 1}	${el.r.replace(/^AX/, "")}${el.sr ? `/${el.sr.replace(/^AX/, "")}` : ""}	${label ? JSON.stringify(label.slice(0, 80)) : "-"}	@[${cx},${cy}] ${Math.round(el.w / g.f)}\xD7${Math.round(el.h / g.f)}${el.v && el.v !== label ? `	value=${JSON.stringify(el.v.slice(0, 60))}` : ""}${el.e ? "" : "	(disabled)"}${el.f ? "	(focused)" : ""}`;
  };
  const guestDir = o.guestDir ?? process.env.NEXUS_BROWSER_GUEST_DIR ?? path2.join(os2.homedir(), "nexus-guest-bridge");
  let lastGuestScan = null;
  const GUEST_START = `start it INSIDE the VM: Win+R \u2192 powershell -ExecutionPolicy Bypass -NoExit -File "\\\\psf\\Home\\nexus-guest-bridge\\nexus-guest-uia.ps1" (Parallels shared Home = \\\\psf\\Home; some setups use \\\\Mac\\Home \u2014 pass -Bridge then) after copying guest/nexus-guest-uia.ps1 from the package into ${guestDir}; click a guest window first so Win+R reaches the guest`;
  let guestInflight = 0;
  async function guestCall(op, args = {}, timeoutMs = 2e4) {
    guestInflight++;
    try {
      return await guestCallInner(op, args, timeoutMs);
    } finally {
      guestInflight--;
    }
  }
  async function guestCallInner(op, args, timeoutMs) {
    const alive = path2.join(guestDir, "helper-alive.json");
    let beat = null;
    try {
      beat = JSON.parse(fs2.readFileSync(alive, "utf8"));
    } catch {
    }
    if (!beat || Date.now() - Date.parse(beat.ts) > 15e3) throw new Error(`the in-guest helper is not running (no heartbeat in ${guestDir} for 15 s) \u2014 ${GUEST_START}`);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const req = path2.join(guestDir, `req-${id}.json`), resp = path2.join(guestDir, `resp-${id}.json`);
    fs2.writeFileSync(`${req}.tmp`, JSON.stringify({ op, ...args }));
    fs2.renameSync(`${req}.tmp`, req);
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (fs2.existsSync(resp)) {
        let r;
        try {
          r = JSON.parse(fs2.readFileSync(resp, "utf8"));
        } catch {
          await sleep(50);
          continue;
        }
        try {
          fs2.unlinkSync(resp);
        } catch {
        }
        if (!r.ok) throw new Error(`guest helper: ${r.error ?? "failed"}`);
        return r;
      }
      await sleep(80);
    }
    try {
      fs2.unlinkSync(req);
    } catch {
    }
    throw new Error(`the in-guest helper did not answer ${op} within ${Math.round(timeoutMs / 1e3)} s`);
  }
  const guestRef = (ref) => {
    if (!lastGuestScan) lastGuestScan = restore(guestScanFile);
    if (!lastGuestScan) throw new Error('no guest scan yet \u2014 run {action:"guest_scan"} first');
    const m = /^g(\d+)$/.exec(String(ref ?? ""));
    const el = m ? lastGuestScan.els[Number(m[1]) - 1] : void 0;
    if (!el) throw new Error(`unknown guest ref "${ref}" (last guest scan has g1\u2013g${lastGuestScan.els.length})`);
    return el;
  };
  async function guestOp(a) {
    const text = (t) => ({ type: "text", text: t });
    switch (a.action) {
      case "guest_ping": {
        const r = await guestCall("ping");
        return { content: [text(`guest helper ${r.version} \u2014 ${r.os}, PowerShell ${r.ps}, user ${r.user} (bridge ${guestDir})`)] };
      }
      case "guest_windows": {
        const r = await guestCall("windows");
        return { content: [text((r.windows ?? []).map((w) => `${JSON.stringify(String(w.name ?? "").replace(/\u0000+/g, ""))}	${w.cls}	pid ${w.pid}	${w.w}\xD7${w.h}@${w.x},${w.y}`).join("\n") || "(no named top-level windows)")] };
      }
      case "guest_scan": {
        const r = await guestCall("scan", { window: a.window ?? "", max: a.max ?? 600, depth: a.depth ?? 12 }, 6e4);
        lastGuestScan = { window: r.window, els: r.els ?? [], at: Date.now() };
        persist(guestScanFile, lastGuestScan);
        const f = a.filter ?? {};
        const q2 = typeof f.hasText === "string" ? f.hasText.toLowerCase() : null;
        const rows = lastGuestScan.els.map((el, i) => ({ el, i })).filter(({ el }) => (f.interactive ? guestInteractive(el) : true) && (f.role ? `${el.r}
${el.r === "Pane" ? el.cls ?? "" : ""}`.toLowerCase().includes(String(f.role).toLowerCase()) : true) && (q2 ? `${el.t}
${el.v}
${el.aid}`.toLowerCase().includes(q2) : true) && (a.include_hidden ? true : !el.off && el.w > 0 && el.h > 0));
        const shown = rows.slice(0, a.limit ?? 150);
        return { content: [text(`guest scan \u2014 ${JSON.stringify(r.window)} \u2014 ${lastGuestScan.els.length} elements in ${r.ms} ms (in-guest)${r.truncated ? " (TRUNCATED: pass window + depth 4\u20136 + a filter)" : ""}; ${rows.length} match${rows.length > shown.length ? `, first ${shown.length} shown` : ""}. Act with guest_press {ref} / guest_set_value {ref, text} / guest_grab {ref}. Positions are GUEST pixels.
` + shown.map(({ el, i }) => `g${i + 1}	${guestRole(el)}	${el.t ? JSON.stringify(String(el.t).slice(0, 80)) : "-"}${el.aid ? `	id=${el.aid}` : ""}	${el.w}\xD7${el.h}@${el.x},${el.y}${el.v && el.v !== el.t ? `	value=${JSON.stringify(String(el.v).slice(0, 60))}` : ""}${el.e ? "" : "	(disabled)"}${el.f ? "	(focused)" : ""}`).join("\n"))] };
      }
      case "guest_grab": {
        const el = guestRef(a.ref);
        const r = await guestCall("get", { window: lastGuestScan.window, path: el.p });
        return { content: [text(JSON.stringify({ ref: a.ref, role: r.r, name: r.t, automation_id: r.aid || void 0, class: r.cls, value: r.v, enabled: r.e, focused: r.f, offscreen: r.off, children: r.n, rect_guest_px: [r.x, r.y, r.w, r.h] }, null, 1))] };
      }
      case "guest_press": {
        await guard();
        const el = guestRef(a.ref);
        const r = await guestCall("press", { window: lastGuestScan.window, path: el.p });
        return { content: [text(`pressed ${a.ref} (${el.r} ${JSON.stringify(el.t)}) via UI Automation ${r.how} pattern`)] };
      }
      case "guest_set_value": {
        await guard();
        if (typeof a.text !== "string") throw new Error("guest_set_value needs text");
        const el = guestRef(a.ref);
        const r = await guestCall("set", { window: lastGuestScan.window, path: el.p, value: a.text });
        const okv = r.v === a.text;
        return { content: [text(okv ? `set ${a.ref} value (${a.text.length} chars) \u2014 read back: matches` : `set ${a.ref}: read back DIFFERS (${String(r.v).length} chars) \u2014 the control may reformat (dates!) \u2014 guest_grab it to see the stored value`)], ...okv ? {} : { isError: true } };
      }
      case "guest_focus": {
        await guard();
        const r = await guestCall("focus", { window: a.window ?? "" });
        return { content: [text(`focused guest window ${JSON.stringify(r.window)}`)] };
      }
    }
    throw new Error(`unknown guest action ${a.action}`);
  }
  const eventsFile = path2.join(o.home, "desktop-events.jsonl");
  const ring = [];
  let evSeq = 0, delivered = 0;
  let hostState = null, guestSt = null;
  const W = {
    on: false,
    timer: null,
    intervalMs: 0,
    guest: "auto",
    paths: [],
    fsw: [],
    polls: 0,
    pollMs: [],
    innerMs: [],
    lastPollAt: 0,
    lastFullAt: 0,
    errors: 0,
    lastError: "",
    guestUp: null,
    lastGuestPoll: 0,
    startedAt: "",
    lastSweep: 0
  };
  function pushEvents(evs) {
    for (const e of evs) {
      const last = ring.at(-1);
      if (e.type === "value_changed" && last && last.type === "value_changed" && last.seq > delivered && last.src === e.src && last.app === e.app && last.role === e.role && last.title === e.title) {
        last.chars = e.chars;
        last.ts = (/* @__PURE__ */ new Date()).toISOString();
        continue;
      }
      for (const k of Object.keys(e)) {
        const v = e[k];
        if (typeof v === "string") e[k] = v.replace(/\\u0000/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
      }
      const full = { seq: ++evSeq, ts: (/* @__PURE__ */ new Date()).toISOString(), ...e };
      ring.push(full);
      if (ring.length > 300) ring.shift();
      try {
        fs2.mkdirSync(o.home, { recursive: true });
        try {
          if (fs2.statSync(eventsFile).size > 5e6) fs2.renameSync(eventsFile, `${eventsFile}.1`);
        } catch {
        }
        fs2.appendFileSync(eventsFile, JSON.stringify(full) + "\n");
      } catch {
      }
    }
  }
  const guestAlive = () => {
    try {
      return Date.now() - Date.parse(JSON.parse(fs2.readFileSync(path2.join(guestDir, "helper-alive.json"), "utf8")).ts) < 15e3;
    } catch {
      return false;
    }
  };
  async function fetchGuestState(timeoutMs = 5e3) {
    const r = await guestCall("state", {}, timeoutMs);
    const z2 = (v) => String(v ?? "").replace(/\u0000+/g, "");
    const windows = (r.windows ?? []).map((x) => ({ id: String(x.id), app: z2(x.proc || x.cls || "?"), title: z2(x.title), cls: z2(x.cls) }));
    const fg = r.fg ?? {};
    for (const k of ["title", "cls", "proc"]) fg[k] = z2(fg[k]);
    if (r.focus) {
      r.focus.t = z2(r.focus.t);
      r.focus.cls = z2(r.focus.cls);
    }
    return {
      app: String(fg.proc || fg.cls || ""),
      window: String(fg.title ?? ""),
      fgCls: String(fg.cls ?? ""),
      windows,
      apps: [...new Set(windows.map((w) => w.app))],
      focus: r.focus ? { r: r.focus.r === "Pane" && r.focus.cls ? `Pane[${r.focus.cls}]` : String(r.focus.r ?? ""), t: String(r.focus.t ?? ""), n: r.focus.n ?? null, h: Number(r.focus.h ?? 0), cls: r.focus.cls } : null
    };
  }
  const typeGuardOn = process.env.NEXUS_BROWSER_DESKTOP_TYPE_GUARD !== "0";
  let shotFront = null;
  async function frontSignature() {
    const parts = [];
    const windowReadable = !backend.state ? false : await policy.known([AX, autoReq(SYSTEM_EVENTS)]);
    try {
      if (backend.state && windowReadable) {
        const st = await backend.state({ full: false, timeoutMs: 4e3 });
        parts.push(`${st.app}${st.window ? ` \u2014 ${st.window}` : ""}`);
      } else if (backend.frontApp) {
        const n = await backend.frontApp();
        if (n) parts.push(n);
      }
    } catch {
    }
    if (guestAlive() && guestInflight === 0) {
      try {
        const gs = await fetchGuestState(3e3);
        parts.push(`guest: ${gs.app}${gs.window ? ` \u2014 ${gs.window}` : ""}`);
      } catch {
      }
    }
    return parts.length ? parts.join(" | ") : null;
  }
  async function shotWithFront() {
    const [sh, front] = await Promise.all([shot(), typeGuardOn ? frontSignature().catch(() => null) : Promise.resolve(null)]);
    if (front) shotFront = front;
    return { s: sh, front };
  }
  async function statePermitted() {
    if (await policy.known([AX, autoReq(SYSTEM_EVENTS)])) return true;
    W.lastError = `window snapshots need Accessibility + Automation for System Events (not granted): run \`${SETUP_COMMAND}\` once at the keyboard`;
    return false;
  }
  async function pollOnce() {
    const t0 = Date.now();
    if (backend.state && await statePermitted()) {
      const full = !hostState || W.polls % 5 === 0 || Date.now() - W.lastFullAt > 1e4;
      try {
        const raw = await backend.state({ full });
        if (full) W.lastFullAt = Date.now();
        if (typeof raw.ms === "number") {
          W.innerMs.push(raw.ms);
          if (W.innerMs.length > 100) W.innerMs.shift();
        }
        const s = mergeLight(hostState, raw);
        if (!raw.partial && hostState && hostState.windows.length >= 2 && s.windows.length === 0) {
          W.errors++;
          W.lastError = "host snapshot listed 0 windows \u2014 ignored";
        } else {
          pushEvents(diffState(hostState, s, "host"));
          hostState = s;
        }
      } catch (e) {
        W.errors++;
        W.lastError = String(e?.message ?? e).slice(0, 200);
      }
    }
    const alive = W.guest === true || W.guest === "auto" && guestAlive();
    if (!alive && W.guestUp) {
      pushEvents([{ type: "guest_helper_down", src: "guest", note: "heartbeat stopped" }]);
      W.guestUp = false;
      guestSt = null;
    }
    if (alive && guestInflight === 0 && Date.now() - W.lastGuestPoll >= Math.max(2e3, W.intervalMs)) {
      W.lastGuestPoll = Date.now();
      try {
        const s = await fetchGuestState();
        if (W.guestUp === false) pushEvents([{ type: "guest_helper_up", src: "guest", note: "re-baselined (changes during the gap are not replayed)" }]);
        W.guestUp = true;
        if (guestSt && guestSt.windows.length >= 2 && s.windows.length === 0) {
          W.errors++;
          W.lastError = "guest snapshot listed 0 windows \u2014 ignored";
        } else {
          pushEvents(diffState(guestSt, s, "guest"));
          guestSt = s;
        }
      } catch (e) {
        const m = String(e?.message ?? e);
        if (/unknown op 'state'/.test(m)) {
          W.guest = false;
          W.lastError = 'guest helper predates 0.6 (no "state" op) \u2014 copy the new guest/nexus-guest-uia.ps1 into the bridge and restart it in a NEW PowerShell window';
        } else {
          if (W.guestUp) pushEvents([{ type: "guest_helper_down", src: "guest", note: m.slice(0, 120) }]);
          W.guestUp = false;
          guestSt = null;
          W.errors++;
          W.lastError = m.slice(0, 200);
        }
      }
    }
    if (Date.now() - W.lastSweep > 6e4) {
      W.lastSweep = Date.now();
      try {
        for (const f of fs2.readdirSync(guestDir)) if (/^resp-.*\.json$/.test(f)) {
          const p = path2.join(guestDir, f);
          if (Date.now() - fs2.statSync(p).mtimeMs > 12e4) fs2.unlinkSync(p);
        }
      } catch {
      }
    }
    W.polls++;
    W.lastPollAt = Date.now();
    W.pollMs.push(Date.now() - t0);
    if (W.pollMs.length > 100) W.pollMs.shift();
  }
  let pollChain = Promise.resolve();
  const pollSerial = () => pollChain = pollChain.then(pollOnce, pollOnce);
  function schedule() {
    if (!W.on) return;
    W.timer = setTimeout(() => {
      void pollSerial().finally(schedule);
    }, W.intervalMs);
    W.timer.unref?.();
  }
  function watchPath(p) {
    const abs = path2.resolve(p);
    const st = fs2.statSync(abs);
    const dir = st.isDirectory() ? abs : path2.dirname(abs), only = st.isDirectory() ? null : path2.basename(abs);
    const known = /* @__PURE__ */ new Set();
    try {
      for (const f of fs2.readdirSync(dir)) known.add(f);
    } catch {
    }
    const pending = /* @__PURE__ */ new Map();
    const w = fs2.watch(dir, { persistent: false }, (_t, name) => {
      const f = String(name ?? "");
      if (!f || only && f !== only || /^\.|\.(tmp|crdownload|part|download)$/i.test(f)) return;
      clearTimeout(pending.get(f));
      pending.set(f, setTimeout(() => {
        pending.delete(f);
        const full = path2.join(dir, f);
        const exists = fs2.existsSync(full);
        pushEvents([{ type: !exists ? "file_removed" : known.has(f) ? "file_changed" : "file_created", src: "fs", path: full }]);
        if (exists) known.add(f);
        else known.delete(f);
      }, 700));
    });
    w.on("error", () => {
    });
    W.fsw.push(w);
  }
  function stopWatch() {
    W.on = false;
    if (W.timer) clearTimeout(W.timer);
    W.timer = null;
    for (const w of W.fsw) {
      try {
        w.close();
      } catch {
      }
    }
    W.fsw = [];
  }
  async function startWatch(a) {
    stopWatch();
    W.intervalMs = Math.max(500, Math.min(6e4, Number(a.interval_ms ?? (backend.name.startsWith("macos") ? 1500 : 1e3))));
    W.guest = typeof a.guest === "boolean" ? a.guest : "auto";
    W.paths = Array.isArray(a.paths) ? a.paths.map(String) : [];
    for (const p of W.paths) watchPath(p);
    hostState = null;
    guestSt = null;
    W.guestUp = null;
    W.on = true;
    W.startedAt = (/* @__PURE__ */ new Date()).toISOString();
    W.errors = 0;
    W.lastError = "";
    await pollSerial();
    schedule();
  }
  const pctl = (xs, p) => {
    if (!xs.length) return null;
    const v = [...xs].sort((x, y) => x - y);
    return v[Math.min(v.length - 1, Math.floor(p * v.length))];
  };
  function watchStatus() {
    return {
      on: W.on,
      interval_ms: W.intervalMs || null,
      guest: W.guest,
      guest_up: W.guestUp,
      paths: W.paths,
      polls: W.polls,
      poll_p50_ms: pctl(W.pollMs, 0.5),
      poll_p95_ms: pctl(W.pollMs, 0.95),
      snapshot_inner_p50_ms: pctl(W.innerMs, 0.5),
      errors: W.errors,
      last_error: W.lastError || void 0,
      events_total: evSeq,
      buffered: ring.length,
      undelivered: evSeq - delivered,
      log: eventsFile,
      started: W.startedAt || void 0
    };
  }
  async function watchOp(a) {
    const text = (t) => ({ type: "text", text: t });
    const op = a.op ?? "status";
    if (op === "start") {
      await startWatch(a);
      return { content: [text(`watching (every ${W.intervalMs} ms${W.paths.length ? `, folders: ${W.paths.join(", ")}` : ""}; guest ${W.guest}) \u2014 baseline ${hostState ? `${hostState.windows.length} windows, front ${hostState.app}` : "n/a (no state on this backend)"}. New events now ride on every desktop result; watch {op:"events"} lists them; log ${eventsFile}`)] };
    }
    if (op === "stop") {
      stopWatch();
      return { content: [text(`watch stopped (${evSeq} events recorded; log ${eventsFile})`)] };
    }
    if (op === "status") return { content: [text(JSON.stringify(watchStatus(), null, 1))] };
    if (op === "events") {
      if (W.on) await pollSerial();
      const since = a.since_seq != null ? Number(a.since_seq) : delivered;
      const types = Array.isArray(a.types) && a.types.length ? a.types.map(String) : null;
      const rows = ring.filter((e) => e.seq > since && (!types || types.includes(e.type)));
      const shown = rows.slice(-(a.limit ?? 50));
      if (a.since_seq == null) delivered = evSeq;
      return { content: [text(`${rows.length} event(s) after #${since}${rows.length > shown.length ? `, last ${shown.length} shown` : ""}${W.on ? "" : ' (watch is OFF \u2014 watch {op:"start"})'}:
${shown.map(fmtEvent).join("\n") || "(none)"}`)] };
    }
    throw new Error(`watch op ${op}: start | stop | status | events`);
  }
  function eventTrailer(seqAtStart) {
    const fresh = ring.filter((e) => e.seq > delivered);
    if (!fresh.length) return null;
    delivered = evSeq;
    const ext = fresh.filter((e) => e.seq <= seqAtStart), dur = fresh.filter((e) => e.seq > seqAtStart);
    const block = (title, xs) => xs.length ? `${title}:
${xs.slice(-8).map((e) => `  ${fmtEvent(e)}`).join("\n")}${xs.length > 8 ? `
  (+${xs.length - 8} earlier \u2014 watch {op:"events", since_seq:${xs[0].seq - 1}})` : ""}` : "";
    return ["desktop events", block("since your last call", ext), block("during this action", dur)].filter(Boolean).join("\n");
  }
  function staleNote(kind) {
    const sc = kind === "ax" ? ensureScan() : lastGuestScan ?? (lastGuestScan = restore(guestScanFile));
    if (!sc?.at) return null;
    const app = kind === "ax" ? sc.app : void 0, win = sc.window;
    const hit = ring.find((e) => Date.parse(e.ts) >= sc.at && e.src === (kind === "ax" ? "host" : "guest") && (e.type === "window_closed" && e.title === win && (!app || e.app === app) || e.type === "window_retitled" && e.from === win && (!app || e.app === app) || kind === "ax" && e.type === "app_quit" && e.app === app));
    return hit ? `WARNING: refs from the last ${kind === "ax" ? "scan" : "guest_scan"} may be stale \u2014 ${fmtEvent(hit)} since that scan; rescan before acting on refs.` : null;
  }
  async function contextOp(a) {
    const L = [`desktop context \u2014 ${backend.name}, desktop ${VERSION}, ${(/* @__PURE__ */ new Date()).toTimeString().slice(0, 8)}`];
    let guestErr = "";
    let hs = null;
    const guestBusy = guestInflight > 0;
    const guestP = fs2.existsSync(guestDir) && guestAlive() && !guestBusy ? fetchGuestState(6e3).catch((e) => {
      guestErr = String(e?.message ?? e).slice(0, 160);
      return null;
    }) : Promise.resolve(null);
    if (backend.state && !await policy.known([AX, autoReq(SYSTEM_EVENTS)])) L.push(`host windows unavailable: needs Accessibility + Automation for System Events (not granted): run \`${SETUP_COMMAND}\` once at the keyboard`);
    else if (backend.state) {
      try {
        hs = await backend.state({ full: true, timeoutMs: 8e3 });
        if (W.on) {
          pushEvents(diffState(hostState, hs, "host"));
          hostState = hs;
        }
      } catch (e) {
        L.push(`host state unavailable (${/timed out/.test(String(e?.message)) ? "timed out \u2014 the Mac is busy (a VM under load?)" : String(e?.message ?? e).slice(0, 160)}); guest + profile below still apply`);
      }
    } else L.push(`windows:
${(await backend.windows()).split("\n").slice(0, a.limit ?? 12).join("\n")}`);
    const fmtFocus = (f) => f ? `; focus ${f.r} ${q(f.t)}${f.n != null ? ` (${f.n} chars)` : ""}` : "";
    const winLine = (w) => `  ${w.app} ${q(w.title)}${(w.w ?? 0) > 0 ? ` ${w.w}x${w.h}@${w.x},${w.y}` : ""}${isDialogWin(w) ? " [dialog]" : ""}`;
    if (hs) {
      L.push(`front: ${hs.app || "-"} ${q(hs.window)}${fmtFocus(hs.focus)}`);
      const lim = a.limit ?? 12;
      L.push(`windows (${hs.windows.length}${hs.windows.length > lim ? `, first ${lim}` : ""}):`, ...hs.windows.slice(0, lim).map(winLine));
    }
    let gsSeen = null;
    if (fs2.existsSync(guestDir)) {
      if (!guestAlive()) L.push("guest: helper not running (no heartbeat) \u2014 guest_ping says how to start it");
      else if (guestBusy) L.push("guest: helper busy with another request \u2014 skipped");
      else {
        try {
          const gs = await guestP;
          if (!gs) throw new Error(guestErr || "no answer");
          gsSeen = gs;
          if (W.on && !(guestSt && guestSt.windows.length >= 2 && gs.windows.length === 0)) {
            pushEvents(diffState(guestSt, gs, "guest"));
            guestSt = gs;
          }
          L.push(`guest: front ${gs.app} ${q(gs.window)} [${gs.fgCls}]${fmtFocus(gs.focus)}; ${gs.windows.length} windows`, ...gs.windows.slice(0, 8).map((w) => `  ${w.app} ${q(w.title)} [${w.cls}]`));
        } catch (e) {
          L.push(`guest: ${String(e?.message ?? e).slice(0, 160)}`);
        }
      }
    }
    try {
      L.push(...profileHint(hs, gsSeen));
    } catch {
    }
    const sc = ensureScan();
    if (sc?.at) L.push(`scan: e1-e${sc.els.length} of ${sc.app} ${q(sc.window)}, ${Math.round((Date.now() - sc.at) / 1e3)} s old${staleNote("ax") ? " \u2014 STALE (window changed since)" : ""}`);
    const gsc = lastGuestScan ?? restore(guestScanFile);
    if (gsc?.at) L.push(`guest scan: g1-g${gsc.els.length} of ${q(gsc.window)}, ${Math.round((Date.now() - gsc.at) / 1e3)} s old${staleNote("guest") ? " \u2014 STALE" : ""}`);
    if (W.on) L.push(`watch: on, every ${W.intervalMs} ms, ${evSeq} events, poll p50 ${pctl(W.pollMs, 0.5)} ms${W.lastError ? `, last error: ${W.lastError}` : ""}`);
    else L.push('watch: off \u2014 watch {op:"start"} streams window/focus/app/file events into every result');
    const recent = ring.slice(-(a.recent ?? 6));
    if (recent.length) {
      L.push("recent events:", ...recent.map((e) => `  ${fmtEvent(e)}`));
      delivered = evSeq;
    }
    const fc = await failsafeCorner().catch(() => null);
    L.push(`safety: failsafe ${fc ?? "off"}${stopLatched ? ` \u2014 STOPPED by the user (${stopLatched}); do not act, report to the user` : fs2.existsSync(stopFile) ? " \u2014 STOPPED by the user; do not act, report to the user" : ""}`);
    return { content: [{ type: "text", text: L.join("\n") }] };
  }
  const appsDir = path2.join(o.home, "apps");
  function loadProfiles() {
    const dirs = [appsDir, ...String(process.env.NEXUS_BROWSER_DESKTOP_PROFILES ?? "").split(":").filter(Boolean)];
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const d of dirs) {
      let files = [];
      try {
        files = fs2.readdirSync(d).filter((f) => f.endsWith(".json")).sort();
      } catch {
        continue;
      }
      for (const f of files) {
        try {
          const p = JSON.parse(fs2.readFileSync(path2.join(d, f), "utf8"));
          if (p && typeof p.id === "string" && p.match && !seen.has(p.id)) {
            seen.add(p.id);
            p.__file = path2.join(d, f);
            out.push(p);
          }
        } catch {
        }
      }
    }
    return out;
  }
  const rx = (s) => {
    if (!s) return null;
    try {
      return new RegExp(s, "i");
    } catch {
      return null;
    }
  };
  function matches(m, side, st) {
    if (!st) return false;
    const title = st.window ?? "", cls = side === "guest" ? st.fgCls ?? "" : "";
    let any = false, ok = true;
    if (side === "host" && m.host_apps?.length) {
      any = true;
      ok &&= m.host_apps.includes(st.app);
    }
    if (side === "guest" && (m.guest_classes?.length || m.guest_procs?.length)) {
      any = true;
      ok &&= !!(m.guest_classes?.includes(cls) || m.guest_procs?.some((p) => p.toLowerCase() === String(st.app).toLowerCase()));
    }
    if (m.class) {
      any = true;
      ok &&= cls === m.class;
    }
    const t = rx(m.title);
    if (t) {
      any = true;
      ok &&= t.test(title);
    }
    if (side === "host" && !m.host_apps?.length && !m.title) return false;
    if (side === "guest" && !m.guest_classes?.length && !m.guest_procs?.length && !m.class && !m.title) return false;
    return any && ok;
  }
  function activeProfile(hs, gs) {
    for (const p of loadProfiles()) for (const side of ["guest", "host"]) {
      const st = side === "guest" ? gs : hs;
      if (!matches(p.match, side, st)) continue;
      const ctx = (p.contexts ?? []).find((c) => matches(c.match, side, st))?.id ?? null;
      return { p, side, ctx, hostFront: side === "guest" ? hs?.app : void 0 };
    }
    return null;
  }
  const scLine = (s) => `${s.id}	${s.keys ?? `(${s.how ?? "manual"})`}	${s.description}${s.verified === true ? "" : s.verified === "partial" ? "	(PARTIAL)" : "	(UNVERIFIED \u2014 verify after a successful use)"}`;
  const VM_FRONT_RE = /parallels|prl_|vmware|virtualbox|windows|coherence/i;
  async function guestKey(combo, mode) {
    if (mode === "host" || !backend.name.startsWith("macos") || !backend.frontApp) return { combo, note: "" };
    const parts = combo.split("+").map((s) => s.trim().toLowerCase());
    if (!parts.some((p) => p === "cmd" || p === "command")) return { combo, note: "" };
    const keyName = parts[parts.length - 1];
    if (keyName === "tab" || keyName === "space") return { combo, note: "" };
    const front = await backend.frontApp().catch(() => "");
    if (!front || !VM_FRONT_RE.test(front)) return { combo, note: "" };
    const mapped = parts.map((p) => p === "cmd" || p === "command" ? "ctrl" : p).join("+");
    return { combo: mapped, note: ` (guest front: ${front} \u2014 sent ${mapped} for "${combo}"; guest_keys:"host" to send cmd)` };
  }
  function profileHint(hs, gs) {
    const ap = activeProfile(hs, gs);
    if (!ap) return [];
    const sc = ap.p.shortcuts ?? [], here = sc.filter((s) => s.keys && (!s.context || s.context === ap.ctx || s.context === "global"));
    const warn = ap.side === "guest" && ap.hostFront && !VM_FRONT_RE.test(ap.hostFront) ? ` \u2014 NOTE: host front app is ${ap.hostFront}; bring the VM to the front before sending keys` : "";
    return [
      `app profile: ${ap.p.id} (${ap.p.name}) \u2014 context ${ap.ctx ?? "(none matched)"}${warn}; ${sc.length} shortcuts (${sc.filter((s) => s.verified === true).length} verified), ${(ap.p.macros ?? []).length} macros \u2192 app {op:"show", name:"${ap.p.id}"}`,
      ...here.slice(0, 8).map((s) => `  keys here: ${s.keys} = ${s.description}${s.verified === true ? "" : " (unverified)"}  [app run id:${s.id}]`)
    ];
  }
  function saveProfile(p) {
    const file = p.__file && p.__file.startsWith(appsDir) ? p.__file : path2.join(appsDir, `${p.id}.json`);
    const { __file, ...body } = p;
    void __file;
    fs2.mkdirSync(appsDir, { recursive: true });
    fs2.writeFileSync(`${file}.tmp`, JSON.stringify(body, null, 1));
    fs2.renameSync(`${file}.tmp`, file);
    return file;
  }
  const getProfile = (name) => {
    const p = loadProfiles().find((x) => x.id === name);
    if (!p) throw new Error(`no app profile "${name}" \u2014 app {op:"list"} shows the installed ones (files in ${appsDir})`);
    return p;
  };
  async function appOp(a) {
    const text = (t) => ({ type: "text", text: t });
    const op = a.op ?? "list";
    if (op === "list") {
      const ps = loadProfiles();
      let front = null;
      try {
        front = activeProfile(backend.state ? await backend.state({ full: false }) : null, fs2.existsSync(guestDir) && guestAlive() && guestInflight === 0 ? await fetchGuestState(5e3).catch(() => null) : null);
      } catch {
      }
      return { content: [text(ps.length ? ps.map((p) => `${p.id}	${p.name}	${(p.shortcuts ?? []).length} shortcuts, ${(p.macros ?? []).length} macros${front?.p.id === p.id ? `	<- IN FRONT (context ${front.ctx ?? "-"})` : ""}`).join("\n") : `(no app profiles \u2014 put <app>.json files in ${appsDir} or a dir named by NEXUS_BROWSER_DESKTOP_PROFILES; app {op:"save", profile_json})`)] };
    }
    if (op === "show") {
      const p = getProfile(a.name);
      const sc = (p.shortcuts ?? []).filter((s) => !a.context || s.context === a.context);
      const byCtx = /* @__PURE__ */ new Map();
      for (const s of sc) {
        const k = s.context ?? "global";
        byCtx.set(k, [...byCtx.get(k) ?? [], s]);
      }
      return { content: [text([
        `${p.name} (${p.id})`,
        p.manual ?? "",
        "",
        'SHORTCUTS (app {op:"run", name, id}):',
        ...[...byCtx].flatMap(([k, xs]) => [`[${k}]`, ...xs.map((s) => `  ${scLine(s)}`)]),
        "",
        'MACROS (app {op:"run", name, id, vars?}):',
        ...(p.macros ?? []).map((m) => `  ${m.id}	${m.description}${m.vars ? `	vars ${Object.entries(m.vars).map(([k, v]) => `${k}=${v}`).join(" ")}` : ""}${m.verified === true ? "" : "	(UNVERIFIED)"}`),
        ...p.notes?.length ? ["", "FIELD NOTES:", ...p.notes.slice(-10).map((n) => `  ${n.ts.slice(0, 16)} ${n.text}`)] : [],
        "",
        `file: ${p.__file}`
      ].join("\n"))] };
    }
    if (op === "run") {
      const p = getProfile(a.name);
      const id = String(a.id ?? "");
      const sc = (p.shortcuts ?? []).find((s) => s.id === id), m = (p.macros ?? []).find((x) => x.id === id);
      if (sc) {
        if (!sc.keys) throw new Error(`shortcut ${id} is a manual procedure, not a key sequence: ${sc.how ?? sc.description}`);
        const r = await act({ action: "key", text: sc.keys, screenshot: a.screenshot ?? false, settle_ms: a.settle_ms, as: a.as });
        r.content[0] = text(`${p.id}/${id}: pressed ${sc.keys} (${sc.description})${sc.verified === true ? "" : ' \u2014 UNVERIFIED: check the result, then app {op:"verify"} (or op:"note" what really happened)'}`);
        return r;
      }
      if (m) {
        const r = await act({ action: "run", script: m.script, vars: { ...m.vars ?? {}, ...a.vars ?? {} }, screenshot: a.screenshot, as: a.as });
        if (m.verified !== true && !r.isError) r.content.push(text(`${p.id}/${id} is UNVERIFIED \u2014 confirm the outcome, then app {op:"verify", name:"${p.id}", id:"${id}"}`));
        return r;
      }
      throw new Error(`no shortcut or macro "${id}" in ${p.id} \u2014 app {op:"show", name:"${p.id}"}`);
    }
    if (op === "verify" || op === "note") {
      const p = getProfile(a.name);
      if (op === "verify") {
        const x = (p.shortcuts ?? []).find((s) => s.id === a.id) ?? (p.macros ?? []).find((s) => s.id === a.id);
        if (!x) throw new Error(`no shortcut or macro "${a.id}" in ${p.id}`);
        x.verified = true;
        x.verified_at = (/* @__PURE__ */ new Date()).toISOString();
      } else {
        if (typeof a.text !== "string" || !a.text.trim()) throw new Error("app note needs text");
        (p.notes ??= []).push({ ts: (/* @__PURE__ */ new Date()).toISOString(), text: a.text.trim().slice(0, 500) });
      }
      const f = saveProfile(p);
      return { content: [text(`${op === "verify" ? `marked ${p.id}/${a.id} VERIFIED` : `noted in ${p.id}`} (${f})`)] };
    }
    if (op === "save") {
      let p;
      try {
        p = JSON.parse(String(a.profile_json ?? ""));
      } catch (e) {
        throw new Error(`app save needs profile_json (a JSON object): ${e?.message ?? e}`);
      }
      if (!p?.id || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(p.id) || !p.name || !p.match) throw new Error("profile needs id (a-z0-9_-), name and match");
      for (const m of p.macros ?? []) m.script.split("\n").forEach((l, i) => parseLine(l.replace(/\$\{([A-Za-z_]\w*)\}/g, (_x, k) => m.vars?.[k] ?? "0"), i + 1));
      return { content: [text(`saved app profile ${p.id} (${saveProfile(p)})`)] };
    }
    throw new Error(`app op ${op}: list | show | run | verify | note | save`);
  }
  const B = {
    on: false,
    timer: null,
    url: "",
    host: "",
    keyFile: "",
    titles: true,
    intervalMs: 1e4,
    lastSent: 0,
    lastBeat: 0,
    sent: 0,
    batches: 0,
    failures: 0,
    consecutiveAuth: 0,
    lastError: "",
    lastRequestId: "",
    lastResult: "",
    startedAt: ""
  };
  const readKey = () => {
    const k = B.keyFile ? fs2.readFileSync(B.keyFile, "utf8").trim() : String(process.env.NEXUS_BROWSER_DESKTOP_BUS_KEY ?? "").trim();
    if (!/^nrl_[A-Za-z0-9_-]{8,}$/.test(k)) throw new Error(`no relay key \u2014 put the user's nrl_ key (ADMIN \u2192 Relay MCP API Keys, allowed_tools ["desktop_events"]) in a 0600 file and pass key_file (or NEXUS_BROWSER_DESKTOP_BUS_KEY_FILE)`);
    if (B.keyFile && fs2.statSync(B.keyFile).mode & 63) throw new Error(`${B.keyFile} is readable by others \u2014 chmod 600 it`);
    return k;
  };
  const redact = (e) => B.titles ? e : { ...e, title: e.title ? "(title hidden)" : e.title, from: e.from ? "(hidden)" : e.from, to: e.to ? "(hidden)" : e.to, path: e.path ? path2.basename(e.path) : e.path };
  function frontSnapshot() {
    const ap = (() => {
      try {
        return activeProfile(hostState, guestSt);
      } catch {
        return null;
      }
    })();
    const hide = (t) => B.titles ? t : t ? "(title hidden)" : t;
    return { app: hostState?.app, window: hide(hostState?.window), guest_app: guestSt?.app, guest_window: hide(guestSt?.window), profile: ap?.p.id, context: ap?.ctx ?? void 0 };
  }
  async function busFlush(force = false) {
    const fresh = ring.filter((e) => e.seq > B.lastSent);
    const beatDue = Date.now() - B.lastBeat > 12e4;
    if (!fresh.length && !beatDue && !force) return "nothing new";
    const batch = fresh.slice(0, 200).map((e) => {
      const r = redact(e);
      const { seq, ts, ...rest } = r;
      void ts;
      return { ...r, line: fmtEvent({ ...rest, seq: void 0 }) };
    });
    const key = readKey();
    const res = await fetch(`${B.url}/submit`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ tool: "desktop_events", args: { host: B.host, events: batch, front: frontSnapshot() }, timeoutMs: 15e3 }),
      signal: AbortSignal.timeout(15e3)
    });
    const body = await res.text();
    if (!res.ok) {
      B.failures++;
      B.lastError = `submit ${res.status}: ${body.replace(/nrl_[A-Za-z0-9_-]+/g, "nrl_\u2026").slice(0, 200)}`;
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        if (++B.consecutiveAuth >= 3) {
          busStop();
          B.lastError += " \u2014 bus STOPPED after 3 auth failures (check the key and its allowed_tools)";
        }
      }
      throw new Error(B.lastError);
    }
    B.consecutiveAuth = 0;
    B.lastBeat = Date.now();
    B.batches++;
    B.sent += batch.length;
    if (batch.length) B.lastSent = Math.max(B.lastSent, ...batch.map((e) => e.seq));
    try {
      B.lastRequestId = String(JSON.parse(body).requestId ?? "");
    } catch {
    }
    if (B.lastRequestId && (B.batches === 1 || B.batches % 20 === 0)) void busCheckResult(B.lastRequestId, key);
    return `sent ${batch.length} event(s) as batch ${B.batches} (request ${B.lastRequestId || "?"})`;
  }
  async function busCheckResult(id, key) {
    for (let i = 0; i < 10; i++) {
      await sleep(3e3);
      try {
        const r = await fetch(`${B.url}/result?requestId=${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(1e4) });
        if (r.status === 404) continue;
        B.lastResult = (await r.text()).replace(/nrl_[A-Za-z0-9_-]+/g, "nrl_\u2026").slice(0, 300);
        return;
      } catch {
      }
    }
    B.lastResult = `no result for ${id} after 30 s \u2014 is the user's Nexus Terminal SPA open and signed in? (only a live SPA claims relay requests)`;
  }
  function busSchedule() {
    if (!B.on) return;
    B.timer = setTimeout(() => {
      void busFlush().catch(() => {
      }).finally(busSchedule);
    }, B.intervalMs);
    B.timer.unref?.();
  }
  function busStop() {
    B.on = false;
    if (B.timer) clearTimeout(B.timer);
    B.timer = null;
  }
  const busPidFile = path2.join(o.home, "bus.pid"), busStatusFile = path2.join(o.home, "bus-status.json");
  const daemonPid = () => {
    try {
      const pid = Number(fs2.readFileSync(busPidFile, "utf8").trim());
      if (pid > 0 && pid !== process.pid) {
        process.kill(pid, 0);
        return pid;
      }
    } catch {
    }
    return null;
  };
  const readDaemonStatus = () => {
    try {
      return JSON.parse(fs2.readFileSync(busStatusFile, "utf8"));
    } catch {
      return null;
    }
  };
  async function busStartDetached(a) {
    const text = (t) => ({ type: "text", text: t });
    const old = daemonPid();
    if (old) {
      try {
        process.kill(old, "SIGTERM");
      } catch {
      }
      for (let i = 0; i < 30 && daemonPid(); i++) await sleep(200);
    }
    try {
      fs2.unlinkSync(busStatusFile);
    } catch {
    }
    const { detach: _d, action: _a, op: _o, ...rest } = a;
    void _d;
    void _a;
    void _o;
    const script = new URL("./desktop-bus-daemon.js", import.meta.url);
    if (!fs2.existsSync(script)) throw new Error(`bus daemon script missing (${script.pathname}) \u2014 reinstall the package, or pass detach:false to run the bus inside this process`);
    fs2.mkdirSync(o.home, { recursive: true });
    const log = fs2.openSync(path2.join(o.home, "bus-daemon.log"), "a");
    const child = spawn(process.execPath, [script.pathname], {
      detached: true,
      stdio: ["ignore", log, log],
      env: { ...process.env, NEXUS_BROWSER_DESKTOP_HOME: o.home, NEXUS_BROWSER_DESKTOP: o.mode, NEXUS_BROWSER_GUEST_DIR: guestDir, NEXUS_BUS_ARGS: JSON.stringify(rest) }
    });
    child.unref();
    fs2.closeSync(log);
    for (let i = 0; i < 100; i++) {
      const st = readDaemonStatus();
      if (st?.start_result) {
        return { content: [text(`bus DAEMON pid ${st.pid} (detached \u2014 survives this process; bus {op:"status"|"stop"} find it via ${busPidFile}): ${st.start_result}`)], ...st.start_error ? { isError: true } : {} };
      }
      await sleep(200);
    }
    return { content: [text(`bus daemon spawned (pid ${child.pid}) but reported nothing in 20 s \u2014 see ${path2.join(o.home, "bus-daemon.log")}`)], isError: true };
  }
  async function busOp(a) {
    const text = (t) => ({ type: "text", text: t });
    const op = a.op ?? "status";
    if (op === "start" && a.detach !== false) return busStartDetached(a);
    if (op === "start") {
      busStop();
      B.url = String(a.url ?? process.env.NEXUS_BROWSER_DESKTOP_BUS_URL ?? "https://relay.spitfire-products.com").replace(/\/+$/, "");
      if (!/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(B.url)) throw new Error("bus url must be https (or http on localhost for tests)");
      B.host = String(a.host ?? process.env.NEXUS_BROWSER_DESKTOP_BUS_HOST ?? os2.hostname().split(".")[0]).replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 40) || "desktop";
      B.keyFile = String(a.key_file ?? process.env.NEXUS_BROWSER_DESKTOP_BUS_KEY_FILE ?? "");
      B.titles = a.titles !== false;
      B.intervalMs = Math.max(5e3, Math.min(3e5, Number(a.interval_ms ?? 1e4)));
      readKey();
      if (!W.on) await startWatch({});
      B.lastSent = evSeq;
      B.on = true;
      B.startedAt = (/* @__PURE__ */ new Date()).toISOString();
      B.failures = 0;
      B.lastError = "";
      B.lastResult = "";
      B.batches = 0;
      B.sent = 0;
      const first = await busFlush(true).catch((e) => `first submit FAILED: ${e?.message ?? e}`);
      busSchedule();
      return { content: [text(`bus ON \u2192 ${B.url} as host "${B.host}" every ${B.intervalMs / 1e3} s (titles ${B.titles ? "sent" : "hidden"}); ${first}. watch is ${W.on ? "on" : "off"}. The SPA must be open + signed in to claim (bus {op:"status"} shows the read-back).`)] };
    }
    if (op === "stop") {
      const pid = daemonPid();
      let msg = "";
      if (pid) {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
        }
        for (let i = 0; i < 30 && daemonPid(); i++) await sleep(200);
        msg = daemonPid() ? `bus daemon pid ${pid} did NOT stop within 6 s \u2014 kill it by PID: kill ${pid}` : `bus daemon pid ${pid} stopped`;
      }
      const local = B.on;
      busStop();
      return { content: [text(msg || (local ? `bus stopped (${B.sent} events in ${B.batches} batches)` : "bus was not running"))] };
    }
    if (op === "flush") {
      const r = await busFlush(true);
      return { content: [text(r)] };
    }
    if (op === "status" && !B.on) {
      const pid = daemonPid();
      const st = readDaemonStatus();
      if (pid && st) return { content: [text(JSON.stringify({ ...st, daemon_alive: true }, null, 1))] };
      if (st && !pid) return { content: [text(JSON.stringify({ ...st, on: false, daemon_alive: false, note: "daemon not running (last status shown)" }, null, 1))] };
    }
    if (op === "status") return { content: [text(JSON.stringify({
      on: B.on,
      url: B.url || void 0,
      host: B.host || void 0,
      titles: B.titles,
      interval_ms: B.intervalMs,
      sent: B.sent,
      batches: B.batches,
      pending: ring.filter((e) => e.seq > B.lastSent).length,
      failures: B.failures,
      last_error: B.lastError || void 0,
      last_request: B.lastRequestId || void 0,
      last_result: B.lastResult || void 0,
      started: B.startedAt || void 0
    }, null, 1))] };
    throw new Error(`bus op ${op}: start | stop | status | flush`);
  }
  const leaseFile = path2.join(o.home, "DESKTOP_LEASE");
  const leaseTtlMs = Math.min(900, Math.max(15, Number(process.env.NEXUS_DESKTOP_LEASE_TTL_S ?? 120))) * 1e3;
  const readLease = () => {
    try {
      const l = JSON.parse(fs2.readFileSync(leaseFile, "utf8"));
      return l && typeof l.holder === "string" && l.expires > Date.now() ? l : null;
    } catch {
      return null;
    }
  };
  const writeLease = (holder, ttl, since) => {
    fs2.mkdirSync(o.home, { recursive: true });
    const tmp2 = `${leaseFile}.${process.pid}.tmp`;
    fs2.writeFileSync(tmp2, JSON.stringify({ holder, since: since ?? Date.now(), expires: Date.now() + ttl }));
    fs2.renameSync(tmp2, leaseFile);
  };
  const asName = (a) => typeof a.as === "string" && /^[A-Za-z0-9._-]{1,64}$/.test(a.as) ? a.as : null;
  const leaseRefusal = (l, bare = false) => bare ? `the desktop is IN USE by "${l.holder}" (lease lapses in ${Math.ceil((l.expires - Date.now()) / 1e3)} s)` : `the desktop is IN USE by "${l.holder}" (lease lapses in ${Math.ceil((l.expires - Date.now()) / 1e3)} s). Do not touch the mouse, keyboard or any window; wait for it to finish or mail ${l.holder}. {action:"lease", op:"status"} shows the holder.`;
  const ltext = (t) => ({ type: "text", text: t });
  function leaseOp(a) {
    const me = asName(a);
    const cur = readLease();
    const op = a.op ?? "status";
    if (op === "status") return { content: [ltext(cur ? `lease: held by "${cur.holder}" for ${Math.round((Date.now() - cur.since) / 1e3)} s, lapses in ${Math.ceil((cur.expires - Date.now()) / 1e3)} s` : "lease: free")] };
    if (!me) throw new Error("lease acquire/release needs as (your agent name: letters, digits, . _ -, max 64)");
    if (op === "acquire") {
      if (cur && cur.holder !== me) throw new Error(leaseRefusal(cur, true));
      writeLease(me, Math.min(900, Math.max(15, Number(a.ttl_s ?? leaseTtlMs / 1e3))) * 1e3, cur?.since);
      return { content: [ltext(`lease: acquired by "${me}"`)] };
    }
    if (op === "release") {
      if (cur && cur.holder !== me) throw new Error(leaseRefusal(cur, true));
      try {
        fs2.unlinkSync(leaseFile);
      } catch {
      }
      return { content: [ltext("lease: released")] };
    }
    throw new Error("lease op: status | acquire | release");
  }
  function leaseCheck(a) {
    const me = asName(a);
    if (!me) return;
    const cur = readLease();
    if (cur && cur.holder !== me) {
      audit({ action: a.action, ok: false, err_class: "lease", error: `held by ${cur.holder}` });
      throw new Error(leaseRefusal(cur));
    }
    writeLease(me, leaseTtlMs, cur?.since);
  }
  const versionText = () => {
    const v = versionInfo();
    return `running: ${v.running}, installed: ${v.installed ?? "unknown"}${v.line ? `
${v.line}` : ""}`;
  };
  function versionInfo() {
    const running = VERSION;
    const installed = readInstalledVersion(o.packageJson);
    const line = installed && installed !== running ? semverGt(installed, running) ? "a newer version is installed \u2014 reconnect the MCP server to load it" : `the installed version (${installed}) differs from the running one (${running}) \u2014 reconnect the MCP server to load it` : "";
    return { running, installed, line };
  }
  const frontNow = async () => backend.frontApp ? String(await backend.frontApp().catch(() => "")).trim() : "";
  const frontMatches = (now, want) => {
    const n = now.toLowerCase(), w = want.toLowerCase().replace(/\.app$/, "");
    return !!n && !!w && (n === w || n.includes(w) || n.length >= 3 && w.includes(n));
  };
  async function settleFront(want, before, ms) {
    const end = Date.now() + ms;
    let now = before;
    for (; ; ) {
      now = await frontNow();
      if (frontMatches(now, want)) return { now, matched: true, changed: now !== before };
      if (Date.now() >= end) return { now, matched: false, changed: !!now && now !== before };
      await sleep(200);
    }
  }
  const VM_RE = /prl_vm_app|prl_client_app|parallels|coherence|\bvm\b/i;
  const VM_NOTE = ' A full-screen or Coherence-mode VM window has no accessibility window (process prl_vm_app, 0 windows), so it cannot be focused by the keyboard/accessibility path. Options: `open -a "Parallels Desktop"` (or activate the VM app by name), or ONE click on the VM window \u2014 a click needs the operator\'s go when the VM is live.';
  async function noWindowFor(want) {
    try {
      const w = String(await backend.windows());
      return !w.toLowerCase().split("\n").some((l) => l.toLowerCase().startsWith(want.toLowerCase()));
    } catch {
      return false;
    }
  }
  async function act(a) {
    const t0 = Date.now();
    if (a.action === "lease") return leaseOp(a);
    if (a.action === "stats") {
      const vi = versionInfo();
      return { content: [{ type: "text", text: JSON.stringify({ ...summarize(a.since_min, a.log_path), running: vi.running, installed: vi.installed }, null, 1) }, ...vi.line ? [{ type: "text", text: vi.line }] : []] };
    }
    if (a.action === "hotkey" && (a.list || !a.name)) return { content: [{ type: "text", text: `native shortcuts (${platformOf(a)}) \u2014 {action:"hotkey", name}:
${hotkeyCatalog(platformOf(a))}` }] };
    if (a.action === "macro" && a.op === "validate") {
      const m = a.name ? readMacro(a.name) : null;
      const src = m ? m.script : a.script;
      if (typeof src !== "string" || !src.trim()) throw new Error("macro validate needs name (a saved macro) or script");
      return validateOp(src, { ...m?.vars ?? {}, ...a.vars ?? {} }, a.live_menus !== false);
    }
    if (a.action === "run" && a.validate) {
      const src = a.macro ? readMacro(a.macro).script : a.script;
      if (typeof src !== "string" || !src.trim()) throw new Error("run needs script (desktop script lines) or macro (a saved macro name)");
      return validateOp(src, { ...a.vars ?? {} }, a.live_menus !== false);
    }
    if (a.action === "macro") return macroOp(a);
    if (a.action === "context") return contextOp(a);
    if (a.action === "watch") return watchOp(a);
    if (a.action === "app") return appOp(a);
    if (a.action === "bus") return busOp(a);
    if (typeof a.action === "string" && a.action.startsWith("guest_")) return guestOp(a);
    let softNote = "";
    if (policy.active && policy.unattended) {
      const reqs = requirementsForAction(a.action, a);
      const hard = reqs.filter((r) => !r.soft), soft = reqs.filter((r) => r.soft);
      if (hard.length) await policy.enforce(hard, a.action);
      if (soft.length && a.screenshot !== false && !await policy.known(soft.map((r) => ({ ...r, soft: false })))) {
        a = { ...a, screenshot: false };
        softNote = " \u2014 no screenshot: Screen Recording is not granted and unattended mode does not ask (the action itself ran)";
      }
    }
    const g = geo ?? await geometry();
    const text = (s) => ({ type: "text", text: s });
    const img = (s) => ({ type: "image", data: s.png.toString("base64"), mimeType: "image/png" });
    const settleOn = a.settle_until_change === true && (a.screenshot ?? true) && !READ_ONLY_ACTIONS.test(a.action);
    const quickSig = async () => {
      const [front, png] = await Promise.all([
        (backend.state ? backend.state({ full: false, timeoutMs: 2e3 }).then((st) => `${st.app}|${st.window}`) : backend.frontApp ? backend.frontApp() : Promise.resolve("")).catch(() => ""),
        backend.capture(64, 40).then((b) => createHash("md5").update(b).digest("hex")).catch(() => "")
      ]);
      return `${front}#${png}`;
    };
    const preSig = settleOn ? await quickSig() : null;
    const after = async (msg) => {
      const want = a.screenshot ?? true;
      if (!want) return { content: [text(msg + softNote)] };
      let settled = "";
      if (preSig !== null) {
        const max = Math.max(0, Math.min(5e3, a.settle_ms ?? 1500));
        const t1 = Date.now();
        let changed = false;
        for (; ; ) {
          if (await quickSig() !== preSig) {
            changed = true;
            break;
          }
          if (Date.now() - t1 >= max) break;
          await sleep(Math.min(150, Math.max(0, max - (Date.now() - t1))));
        }
        if (changed) await sleep(120);
        settled = ` \u2014 settled: ${changed ? "changed" : "timeout"} (${Date.now() - t1} ms)`;
      } else await sleep(Math.max(0, Math.min(5e3, a.settle_ms ?? 600)));
      const { s, front } = await shotWithFront();
      return { content: [text(`${msg}${settled} \u2014 screenshot ${s.width}\xD7${s.height}${front ? ` \u2014 front: ${front}` : ""}`), img(s)] };
    };
    switch (a.action) {
      case "info": {
        const c = await backend.cursor().catch(() => null);
        const fc = o.mode === "real" ? await failsafeCorner() : null;
        const pm = await perms();
        return { content: [text(JSON.stringify({
          version: VERSION,
          running: VERSION,
          installed: readInstalledVersion(o.packageJson),
          mode: o.mode,
          failsafe_corner: fc,
          failsafe_corner_px: fc ? (({ x, y }) => [Math.round(x / g.f), Math.round(y / g.f)])(cornerPt(fc, g)) : null,
          backend: backend.name,
          screen_points: [g.w, g.h],
          screenshot: [g.sw, g.sh],
          scale: +g.f.toFixed(4),
          cursor_screenshot_px: c ? [Math.round(c.x / g.f), Math.round(c.y / g.f)] : null,
          permissions: pm,
          unattended: policy.unattended,
          permission_policy: policy.active ? "on" : "off",
          host_app: policy.active ? policy.host.name : void 0,
          stop_file: stopFile,
          stopped: fs2.existsSync(stopFile),
          launch_allow_list: apps
        })), text(`@nexus-cortex/desktop ${VERSION} (${backend.name}, ${o.mode})`), text(versionText())] };
      }
      case "screenshot": {
        let waited = "";
        if (a.settle_until_change === true) {
          const max = Math.max(0, Math.min(5e3, a.settle_ms ?? 1500));
          const t1 = Date.now();
          let prev = await quickSig(), stable = false;
          while (Date.now() - t1 < max) {
            await sleep(Math.min(150, Math.max(0, max - (Date.now() - t1))));
            const cur = await quickSig();
            if (cur === prev) {
              stable = true;
              break;
            }
            prev = cur;
          }
          waited = ` \u2014 settled: ${stable ? "stable" : "timeout"} (${Date.now() - t1} ms)`;
        } else if (typeof a.settle_ms === "number" && a.settle_ms > 0) {
          const ms = Math.min(5e3, a.settle_ms);
          await sleep(ms);
          waited = ` \u2014 waited ${ms} ms before capturing`;
        }
        const { s, front } = await shotWithFront();
        const pm = await perms();
        const warn = pm.screen_recording === false ? " \u2014 WARNING: Screen Recording is NOT granted, so this shows only the wallpaper/menu bar, not app windows" : "";
        const sv = saveShot(s.png, a);
        return { content: [text(`screenshot ${s.width}\xD7${s.height} (${backend.name})${front ? ` \u2014 front: ${front}` : ""}${waited}${warn}${sv ? ` \u2014 ${sv}` : ""}`), ...sv && a.return_image === false ? [] : [img(s)]] };
      }
      case "zoom": {
        const r = normRegion(a.region);
        if (!r) throw new Error("zoom needs region [x1, y1, x2, y2] (or {x, y, width, height}) in screenshot pixels");
        const p1 = toScreen([r[0], r[1]], g), p2 = toScreen([r[2], r[3]], g);
        if (p2.x <= p1.x || p2.y <= p1.y) throw new Error("region must have x2 > x1 and y2 > y1");
        const outW = Math.min(1280, Math.round((p2.x - p1.x) * Math.max(1, Math.min(4, a.zoom_factor ?? 2))));
        const outH = Math.round(outW * (p2.y - p1.y) / (p2.x - p1.x));
        const png = await backend.capture(outW, outH, [p1.x, p1.y, p2.x, p2.y]);
        const sv = saveShot(png, a);
        return { content: [text(`zoom of [${r.join(", ")}] \u2192 ${outW}\xD7${outH} (coordinates in this image are NOT screen coordinates)${sv ? ` \u2014 ${sv}` : ""}`), ...sv && a.return_image === false ? [] : [img({ png, width: outW, height: outH })]] };
      }
      case "cursor_position": {
        const c = await backend.cursor();
        return { content: [text(JSON.stringify({ x: Math.round(c.x / g.f), y: Math.round(c.y / g.f) }))] };
      }
      case "wait": {
        await sleep(Math.max(0, Math.min(30, a.duration ?? 1)) * 1e3);
        return after(`waited ${a.duration ?? 1}s`);
      }
      case "windows":
        return { content: [text(await backend.windows())] };
      case "stats":
        return { content: [text(JSON.stringify(summarize(a.since_min, a.log_path), null, 1))] };
      case "scan": {
        if (!backend.axScan) throw new Error(AX_ONLY);
        const ts = Date.now();
        const tree = await backend.axScan({ app: a.app, window: a.window, max: a.max ?? 250, depth: a.depth ?? 12, budget_ms: a.budget_ms });
        const took = Date.now() - ts;
        lastScan = { ...tree, at: Date.now() };
        persist(axScanFile, lastScan);
        const f = a.filter ?? {};
        const q2 = typeof f.hasText === "string" ? f.hasText.toLowerCase() : null;
        const rows = tree.els.map((el, i) => ({ el, i })).filter(({ el }) => (f.interactive ? AX_INTERACTIVE.has(el.r) : true) && (f.role ? el.r.toLowerCase().includes(String(f.role).toLowerCase().replace(/^ax/, "")) : true) && (q2 ? `${el.t}
${el.d}
${el.v}`.toLowerCase().includes(q2) : true) && (a.include_hidden ? true : el.w > 0 && el.h > 0));
        const shown = rows.slice(0, a.limit ?? 120);
        return { content: [text(`accessibility scan \u2014 ${tree.app} / ${JSON.stringify(tree.window)} \u2014 ${tree.els.length} elements in ${took} ms${tree.timed_out ? ` \u2014 PARTIAL: stopped at the ${Math.round((a.budget_ms ?? 9e4) / 1e3)} s budget (scope it: window + depth 3-5 + a filter; or budget_ms)` : ""}${tree.diag ? ` \u2014 biggest batched node: ${tree.diag.children} children in ${tree.diag.ms} ms (${Object.entries(tree.diag.attr_ms).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}${tree.events ? ` (${tree.events} Apple Events, ${tree.abatched ?? 0} attribute-batched nodes, ${tree.batch === false ? "properties batch refused \u2192 per-element below 4 children, containers only" : `${tree.batched ?? 0} properties-batched`})` : ""}${tree.truncated ? ' (TRUNCATED at max \u2014 for big windows scope it up front: window:"\u2026", depth:4\u20136, and filter {interactive:true} or {hasText:\u2026}; raise max only if needed)' : ""}; ${rows.length} match${rows.length > shown.length ? `, first ${shown.length} shown` : ""}. Coordinates are screenshot px; act with press {ref} / set_value {ref, text} / grab {ref}.
` + shown.map(({ el, i }) => elLine(el, i, g)).join("\n"))] };
      }
      case "grab": {
        if (!backend.axAct) throw new Error(AX_ONLY);
        let el;
        if (a.ref) el = refEl(a.ref);
        else if (a.coordinate) {
          if (!ensureScan()) throw new Error("grab by coordinate needs a scan first (it picks the smallest scanned element containing the point)");
          const pt = toScreen(a.coordinate, g);
          el = lastScan.els.filter((e) => e.w > 0 && e.h > 0 && pt.x >= e.x && pt.x <= e.x + e.w && pt.y >= e.y && pt.y <= e.y + e.h).sort((x, y) => x.w * x.h - y.w * y.h)[0];
          if (!el) throw new Error(`no scanned element contains [${a.coordinate}]`);
        } else throw new Error("grab needs ref (from scan) or coordinate");
        const live = await backend.axAct({ app: lastScan.app, window: lastScan.window, path: el.p, act: "get" });
        const i = lastScan.els.indexOf(el);
        return { content: [text(JSON.stringify({
          ref: `e${i + 1}`,
          role: live.r,
          subrole: live.sr || void 0,
          title: live.t,
          description: live.d || void 0,
          value: live.v,
          help: live.help || void 0,
          enabled: live.e,
          focused: live.f,
          children: live.n,
          center_px: centerPx(live, g),
          size_px: [Math.round(live.w / g.f), Math.round(live.h / g.f)]
        }, null, 1))] };
      }
      case "hotkey":
        if (a.list || !a.name) return { content: [text(`native shortcuts (${platformOf(a)}) \u2014 {action:"hotkey", name}:
${hotkeyCatalog(platformOf(a))}`)] };
        break;
      case "menu":
        if (a.list || !a.path) {
          if (!backend.menuList) throw new Error("menu by name is macOS-only \u2014 on X11 / inside a Windows VM use hotkeys (alt+letter opens menus) and macros");
          return { content: [text(await backend.menuList(a.app, a.top, a.include_recent === true))] };
        }
        break;
      case "shortcut":
        if ((a.op ?? "list") === "list") {
          if (!backend.shortcutList) throw new Error("app shortcuts are macOS-only (NSUserKeyEquivalents)");
          if (!a.app) throw new Error("shortcut list needs app");
          return { content: [text(JSON.stringify(await backend.shortcutList(a.app), null, 1))] };
        }
        break;
      case "macro":
        return macroOp(a);
    }
    leaseCheck(a);
    await guard();
    switch (a.action) {
      // 0.11.0: macOS native automation — scripts and the user's own Shortcuts instead of driving the UI (guarded + audited like any action)
      case "osa":
      case "macshortcut": {
        if (process.platform !== "darwin") throw new Error(`${a.action} is macOS-only`);
        const exec = (cmd, args, o2) => new Promise((res) => {
          const c = execFile(cmd, args, { timeout: o2?.timeoutMs ?? 6e4, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" }, (err, stdout, stderr) => res({ code: err ? typeof err.code === "number" ? err.code : 1 : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }));
          c.stdin?.end(o2?.input ?? "");
        });
        if (a.action === "osa") {
          if (typeof a.source !== "string" || !a.source.trim()) throw new Error('osa needs source (AppleScript, or JXA with lang:"jxa")');
          const r2 = await runOsa(exec, a.source, a.lang === "jxa" ? "jxa" : "applescript", { validate: a.validate === true });
          return { content: [text(JSON.stringify(r2, null, 1))], ...r2.ok ? {} : { isError: true } };
        }
        const op = a.op === "run" ? "run" : "list";
        if (op === "run" && policy.active && policy.unattended && !/^(1|true|on|yes)$/i.test(process.env.NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN ?? ""))
          throw new Error("macshortcut run was not attempted: a Shortcut can contain actions that raise their own macOS permission prompts, and unattended mode never shows a dialog. Run it once at the keyboard, or set NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN=1 for a Shortcut you have already allowed. Unattended mode never shows the macOS dialog.");
        const r = await runShortcuts(exec, op, a.name, typeof a.input === "string" ? a.input : void 0, { outputType: a.output_type });
        return { content: [text(JSON.stringify(r, null, 1))], ...r.ok ? {} : { isError: true } };
      }
      case "mouse_move": {
        const p = toScreen(a.coordinate, g);
        await backend.move(p);
        await verifyAt(p, "mouse_move");
        return after(`moved to [${a.coordinate}]`);
      }
      case "left_click":
      case "right_click":
      case "middle_click":
      case "double_click":
      case "triple_click": {
        const button = a.action === "right_click" ? "right" : a.action === "middle_click" ? "middle" : "left";
        const n = a.action === "double_click" ? 2 : a.action === "triple_click" ? 3 : 1;
        const p = a.coordinate ? toScreen(a.coordinate, g) : a.ref ? toScreen(centerPx(refEl(a.ref), g), g) : await backend.cursor();
        await backend.click(p, button, n);
        await verifyAt(p, a.action);
        const front = a.report_front && backend.frontApp ? ` \u2014 frontmost app: ${await backend.frontApp().catch(() => "?")}` : "";
        return after(`${a.action} at [${a.coordinate ?? "cursor"}]${front}`);
      }
      case "left_click_drag": {
        const e = toScreen(a.coordinate, g);
        await backend.drag(toScreen(a.start_coordinate, g), e);
        await verifyAt(e, "left_click_drag");
        return after(`dragged [${a.start_coordinate}] \u2192 [${a.coordinate}]`);
      }
      case "scroll": {
        const p = a.coordinate ? toScreen(a.coordinate, g) : await backend.cursor();
        await backend.scroll(p, a.scroll_direction ?? "down", a.scroll_amount ?? 3);
        return after(`scrolled ${a.scroll_direction ?? "down"} \xD7${a.scroll_amount ?? 3}`);
      }
      case "type": {
        if (typeof a.text !== "string" || !a.text) throw new Error("type needs text");
        if (typeof a.expect_front === "string" && a.expect_front) {
          let re;
          try {
            re = new RegExp(a.expect_front, "i");
          } catch {
            throw new Error(`expect_front is not a valid regex: ${a.expect_front}`);
          }
          const cur = await frontSignature();
          if (!cur || !re.test(cur)) throw new Error(`type refused: the front window is "${cur ?? "unknown"}", which does not match expect_front /${a.expect_front}/ \u2014 bring the target to the front (focus_window, guest_focus or a click), then type`);
        } else if (typeGuardOn && shotFront && !a.allow_front_change && !a._in_script) {
          const cur = await frontSignature();
          if (cur && cur !== shotFront) throw new Error(`type refused: the front window changed since your last screenshot (was "${shotFront}", now "${cur}") \u2014 keys would go to the new front window. Take a screenshot or focus the target, then type (allow_front_change:true to type anyway, or pass expect_front=<regex>)`);
        }
        let typed = a.text, enter = a.press_enter === true || a.press_enter === "true", trailing = false;
        if (!enter && backend.name.startsWith("macos") && /[\r\n]$/.test(typed) && typed.replace(/[\r\n]+$/, "")) {
          typed = typed.replace(/[\r\n]+$/, "");
          enter = true;
          trailing = true;
        }
        await backend.type(typed, { via: a.type_via, charDelayMs: a.char_delay_ms, pasteKey: a.paste_key });
        let ret = "";
        if (enter) {
          await sleep(180);
          try {
            await backend.key("Return");
          } catch (e) {
            throw new Error(`typed ${typed.length} chars but the Return key was NOT sent (${String(e?.message ?? e).slice(0, 160)})`);
          }
          ret = trailing ? " + Return sent as its own key event (the trailing newline)" : " + Return sent as its own key event";
        }
        return after(`typed ${typed.length} chars${a.type_via === "paste" ? " (paste)" : a.char_delay_ms ? ` (${a.char_delay_ms} ms/char)` : ""}${ret}${enter ? " \u2014 the tool cannot see whether the program acted on it: check with a screenshot or scan" : ""}`);
      }
      case "key": {
        if (typeof a.text !== "string" || !a.text) throw new Error('key needs text, e.g. "Return", "cmd+space", "ctrl+shift+t"');
        const k = await guestKey(a.text, a.guest_keys);
        await backend.key(k.combo);
        return after(`pressed ${k.combo}${k.note}`);
      }
      case "fill_field": {
        const p = toScreen(a.coordinate, g);
        const sel = a.select ?? "triple_click";
        await backend.click(p, "left", sel === "double_click" ? 2 : sel === "triple_click" ? 3 : 1);
        await verifyAt(p, "fill_field");
        if (a.escape_first) {
          await sleep(120);
          await backend.key("Escape");
          await sleep(120);
        }
        if (sel === "select_all" || a.escape_first && sel !== "none") await backend.key((await guestKey(a.select_all_key ?? (backend.name.startsWith("macos") ? "cmd+a" : "ctrl+a"), a.guest_keys)).combo);
        if (typeof a.text === "string" && a.text.length) await backend.type(a.text, { via: a.type_via, charDelayMs: a.char_delay_ms, pasteKey: a.paste_key });
        const commit = typeof a.commit_key === "string" && !/^(none|)$/i.test(a.commit_key.trim()) ? a.commit_key : null;
        if (commit) await backend.key(commit);
        await sleep(Math.max(0, Math.min(5e3, a.settle_ms ?? 400)));
        const half = { w: Math.round(240 * g.f), h: Math.round(30 * g.f) };
        const r = [Math.max(0, p.x - half.w), Math.max(0, p.y - half.h), Math.min(g.w, p.x + half.w), Math.min(g.h, p.y + half.h)];
        const zw = Math.min(960, (r[2] - r[0]) * 2), zh = Math.round(zw * (r[3] - r[1]) / (r[2] - r[0]));
        const crop = await backend.capture(zw, zh, r);
        const parts = [text(`filled field at [${a.coordinate}] (${sel}${a.escape_first ? " + Escape" : ""}, ${a.text?.length ?? 0} chars${a.type_via === "paste" ? " via paste" : a.char_delay_ms ? ` @${a.char_delay_ms} ms/char` : ""}${commit ? `, then ${commit}` : ", no commit key"}) \u2014 zoom of the field below (verify the value; NOT screen coordinates)`), img({ png: crop, width: zw, height: zh })];
        if (a.screenshot === true) {
          const s = await shot();
          parts.push(text(`screenshot ${s.width}\xD7${s.height}`), img(s));
        }
        return { content: parts };
      }
      case "press": {
        if (!backend.axAct) throw new Error(AX_ONLY);
        const el = refEl(a.ref);
        const r = await backend.axAct({ app: lastScan.app, window: lastScan.window, path: el.p, act: "press" });
        if (!r.ok) {
          const [cx, cy] = centerPx(el, g);
          const p = toScreen([cx, cy], g);
          await backend.click(p, "left", 1);
          await verifyAt(p, "press");
          return after(`pressed ${a.ref} by clicking its center (${r.note})`);
        }
        return after(`pressed ${a.ref} (${el.r.replace(/^AX/, "")} ${JSON.stringify(el.t || el.d)}) via AXPress`);
      }
      case "set_value": {
        if (!backend.axAct) throw new Error(AX_ONLY);
        if (typeof a.text !== "string") throw new Error("set_value needs text");
        const el = refEl(a.ref);
        const r = await backend.axAct({ app: lastScan.app, window: lastScan.window, path: el.p, act: "set", value: a.text });
        const okv = r.v === a.text;
        return { content: [text(okv ? `set ${a.ref} value (${a.text.length} chars) \u2014 read back: matches` : `set ${a.ref}: read back DIFFERS (${r.v.length} chars) \u2014 the field may reformat or refuse direct set; use fill_field instead`)], ...okv ? {} : { isError: true } };
      }
      case "hotkey": {
        const combo = hotkeyFor(a.name, platformOf(a));
        await backend.key(combo);
        return after(`hotkey ${a.name} = ${combo}`);
      }
      case "menu": {
        if (!backend.menuInvoke) throw new Error("menu by name is macOS-only \u2014 on X11 / inside a Windows VM use hotkeys (alt+letter opens menus) and macros");
        const mp = Array.isArray(a.path) ? a.path : String(a.path).split(">").map((x) => x.trim()).filter(Boolean);
        if (mp.length < 2) throw new Error('menu path needs at least a menu and an item, e.g. ["File","Save As\u2026"] or "File > Save As\u2026"');
        return after(await backend.menuInvoke(mp, a.app));
      }
      case "shortcut": {
        const op = a.op;
        if (!a.app || !a.menu_item) throw new Error("shortcut set/remove needs app and menu_item");
        const title = keyEquivalentTitle(a.menu_item);
        if (op === "remove") {
          if (!backend.shortcutRemove) throw new Error("app shortcuts are macOS-only");
          const bid = await backend.shortcutRemove(a.app, title);
          return { content: [text(`removed the app shortcut for "${[a.menu_item].flat().join(" > ")}" in ${a.app} (${bid}); quit + reopen ${a.app} to unload it`)] };
        }
        if (op === "set") {
          if (!backend.shortcutSet) throw new Error("app shortcuts are macOS-only");
          if (!a.keys) throw new Error('shortcut set needs keys, e.g. "cmd+opt+e"');
          const bid = await backend.shortcutSet(a.app, title, comboToKeyEquivalent(a.keys));
          return { content: [text(`created ${a.keys} \u2192 "${[a.menu_item].flat().join(" > ")}" in ${a.app} (${bid}). Apps read App Shortcuts at launch: QUIT and reopen ${a.app}, then {action:"key", text:"${a.keys}"} runs it. Remove with op:"remove".`)] };
        }
        throw new Error("shortcut op: set | remove | list");
      }
      case "run": {
        const src = a.macro ? readMacro(a.macro).script : a.script;
        if (typeof src !== "string" || !src.trim()) throw new Error("run needs script (desktop script lines) or macro (a saved macro name)");
        if (policy.active && policy.unattended) await policy.enforce(requirementsForScript(collectSteps(src, { ...a.vars ?? {} }, a.macro ? 1 : 0)), "run");
        const log = [], images = [];
        const imgParts = () => images.flatMap((x) => [text(x.label), x.part]);
        const me = asName(a);
        const hb = me ? setInterval(() => {
          try {
            const l = readLease();
            if (l && l.holder === me) writeLease(me, leaseTtlMs, l.since);
          } catch {
          }
        }, Math.max(2e3, Math.floor(leaseTtlMs / 4))) : null;
        try {
          await runScript(src, { ...a.vars ?? {} }, a.macro ? 1 : 0, log, images);
        } catch (e) {
          return { content: [text(`script STOPPED at ${e?.message ?? e}
${log.join("\n")}`), ...imgParts()], isError: true };
        } finally {
          if (hb) clearInterval(hb);
        }
        const parts = [text(`script ok \u2014 ${log.length} steps in ${Date.now() - t0} ms
${log.join("\n")}${softNote}`), ...imgParts()];
        if (a.screenshot !== false) {
          const s2 = await shot();
          parts.push(text(`screenshot ${s2.width}\xD7${s2.height}`), img(s2));
        }
        return { content: parts };
      }
      case "launch": {
        if (!a.app) throw new Error("launch needs app");
        const before = await frontNow();
        await backend.launch(a.app);
        if (!backend.frontApp) return after(`launched ${a.app}`);
        let v = await settleFront(a.app, before, 3e3);
        if (!v.matched && !v.changed && backend.activateApp) {
          try {
            await backend.activateApp(a.app);
          } catch {
          }
          v = await settleFront(a.app, before, 1500);
        }
        if (!v.matched && !v.changed && v.now) throw new Error(`launch: "${a.app}" was opened but did not come to the front \u2014 the front app is still "${v.now}" (it may still be starting; take a screenshot, or focus_window it)`);
        return after(`launched ${a.app}${v.now ? ` \u2014 front app now "${v.now}"${v.matched ? "" : " (not the name you gave \u2014 check)"}` : ""}`);
      }
      case "focus_window": {
        const w = a.app ?? a.window;
        const title = typeof a.title === "string" && a.title ? a.title : a.app && a.window ? a.window : void 0;
        if (!w) throw new Error("focus_window needs `window` (window id, title, or app name) \u2014 `app` also accepted");
        if (!backend.frontApp) {
          await backend.focus(w, { title });
          return after(`focused ${title ?? w}`);
        }
        const before = await frontNow();
        const errs = [];
        try {
          await backend.focus(w, { title });
        } catch (e) {
          errs.push(String(e?.message ?? e).slice(0, 160));
        }
        if (title && errs.length) throw new Error(`focus_window: ${errs[0]}`);
        let v = await settleFront(w, before, 1e3);
        if (!v.matched && !v.changed && backend.activateApp) {
          const names = [w, .../^prl_(vm|client)_app$/i.test(w) || /parallels/i.test(w) ? ["Parallels Desktop"] : []].filter((n, i, all) => all.indexOf(n) === i);
          for (const n of names) {
            try {
              await backend.activateApp(n);
            } catch (e) {
              errs.push(String(e?.message ?? e).slice(0, 120));
            }
            v = await settleFront(n, before, 1200);
            if (v.matched || v.changed) break;
          }
        }
        if (v.matched || v.changed && v.now) {
          let tnote = "";
          if (title) {
            let seen = "", ok = false;
            const end = Date.now() + 1500;
            if (backend.state && await policy.known([AX, autoReq(SYSTEM_EVENTS)])) {
              for (; ; ) {
                try {
                  seen = (await backend.state({ full: false, timeoutMs: 3e3 })).window;
                } catch {
                  seen = "";
                  break;
                }
                if (seen.toLowerCase().includes(title.toLowerCase())) {
                  ok = true;
                  break;
                }
                if (Date.now() >= end) break;
                await sleep(200);
              }
              if (!ok && seen) throw new Error(`focus_window: "${w}" is in front but its front window is ${JSON.stringify(seen)}, not the one titled ${JSON.stringify(title)}`);
            }
            tnote = ok ? ` \u2014 front window ${JSON.stringify(seen)} matches the title` : " \u2014 raised the window with that title (its title is not re-read: window snapshots need System Events)";
          }
          return after(`focused ${w}${title ? ` / ${JSON.stringify(title)}` : ""} \u2014 front app now "${v.now}"${v.matched ? "" : " (not the name you gave \u2014 check)"}${tnote}`);
        }
        const noWin = await noWindowFor(w);
        throw new Error(`focus_window: "${w}" did not come to the front \u2014 the front app is still "${v.now || before || "unknown"}" after System Events frontmost and activate-by-name${errs.length ? ` (${errs.join("; ")})` : ""}.${noWin ? ` "${w}" has no accessibility window.` : ""}${VM_RE.test(w) ? VM_NOTE : ""}`);
      }
    }
    throw new Error(`unknown action "${a.action}"`);
  }
  if (/^(1|true|on)$/i.test(process.env.NEXUS_BROWSER_DESKTOP_WATCH ?? "")) void startWatch({}).catch(() => {
  });
  return {
    backend,
    stopFile,
    logFile,
    act,
    stopWatch,
    async handle(a0) {
      const t0 = Date.now();
      const argNotes = [];
      const a = normalizeArgs(a0, argNotes);
      const base = () => ({
        action: a.action,
        ms: Date.now() - t0,
        coordinate: a.coordinate,
        key: a.action === "key" ? a.text : void 0,
        chars: (a.action === "type" || a.action === "fill_field" || a.action === "set_value" || a.action === "guest_set_value") && typeof a.text === "string" ? a.text.length : void 0,
        via: a.action === "type" || a.action === "fill_field" ? a.type_via ?? (a.char_delay_ms ? `keys+${a.char_delay_ms}ms` : "keys") : void 0,
        app: a.app,
        window: a.window,
        shot: a.screenshot ?? void 0
      });
      if (W.on && !READ_ONLY_ACTIONS.test(a.action) && !a.list && Date.now() - W.lastPollAt > 300 && process.env.NEXUS_BROWSER_DESKTOP_WATCH_PREPOLL !== "0")
        await pollSerial().catch(() => {
        });
      const seqAtStart = evSeq;
      const stale = /^(grab|press|set_value)$/.test(a.action) && a.ref ? staleNote("ax") : /^guest_(grab|press|set_value)$/.test(a.action) ? staleNote("guest") : null;
      const decorate = async (r) => {
        if (W.on && !READ_ONLY_ACTIONS.test(a.action) && !a.list) await pollSerial().catch(() => {
        });
        const extra = [stale, a.action === "context" || a.action === "watch" ? null : eventTrailer(seqAtStart)].filter(Boolean);
        if (extra.length) r.content = [...r.content, { type: "text", text: extra.join("\n") }];
        return r;
      };
      const noteArgs = (r) => {
        if (argNotes.length) r.content = [...r.content, { type: "text", text: `arguments: ${argNotes.join("; ")}` }];
        return r;
      };
      let dlg = [];
      try {
        if (!/^(stats|lease|macro|bus|info|guest_.*)$/.test(a.action) && !(a.action === "app" && a.op !== "run") && !a.list) dlg = await openDialogs();
        if (dlg.length && !READ_ONLY_ACTIONS.test(a.action)) {
          const m = `${a.action} not performed: ${dialogMessage(dlg, true)}`;
          audit({ ...base(), ok: false, err_class: "dialog_open", error: m.slice(0, 300), dialog: dlg.map((d) => d.proc) });
          return noteArgs(await decorate({ content: [{ type: "text", text: `desktop ${a.action} failed: ${m}` }], isError: true }));
        }
        const r = await act(a);
        if (a.action !== "stats") audit({ ...base(), ok: !r.isError });
        if (dlg.length) r.content = [...r.content, { type: "text", text: `NOTE: ${dialogMessage(dlg, false)}` }];
        return noteArgs(await decorate(r));
      } catch (e) {
        let m = String(e?.message ?? e);
        if (!dlg.length && /osascript|execution error|timed out|\(-\d+\)/i.test(m)) {
          const rows = await openDialogs(true);
          if (rows.length) {
            dlg = rows;
            m = `${dialogMessage(rows, false)} (the call failed: ${m.slice(0, 140)})`;
          }
        }
        audit({ ...base(), ok: false, err_class: errClass(m), error: m.slice(0, 300), ...e?.needs ? { needs: e.needs } : {} });
        return noteArgs(await decorate({ content: [{ type: "text", text: `desktop ${a.action} failed: ${m}` }], isError: true }));
      }
    }
  };
}
var DESCRIPTION = `KEYBOARD FIRST (standing rule): on any program you have not driven before, FIRST build its keyboard/shortcut schema \u2014 menu {list:true} (every menu item with its shortcut, macOS), hotkey {list:true}, on Windows the Alt-letter menus and underlined accelerators (Alt, then the letters; F10; Shift+F10 context menu), and the app's own shortcut list (Help / Keyboard Shortcuts / its docs) \u2014 then drive it by keys, run scripts and macros. Mouse clicks are the LAST resort (no key path exists) or for gates that need human-like movement.
NATIVE AUTOMATION FIRST on macOS (0.11): before driving the UI, check whether a script reaches it \u2014 osa {source, lang?:"applescript"|"jxa", validate?:true} compiles (validate) or runs an AppleScript/JXA (errors come back with line or character position, error number and a permission hint), and macshortcut {op:"list"} / {op:"run", name, input?, output_type?} runs the user's EXISTING Shortcuts (System Settings toggles and Maps/Freeform/Screenshot are reachable only through Shortcuts/App Intents). Validate a script before running it.
See and drive the WHOLE screen with mouse and keyboard (not just a browser page). Use when a task needs other apps (Disk Utility, Terminal, Finder, installers, system dialogs). Take a screenshot first; coordinates are pixels IN THAT SCREENSHOT at the size "info" reports (info.screenshot) \u2014 if your viewer shows the image downscaled, scale your coordinates back up first (0.2.3 field trap: a 640-wide render of a 1280-wide shot put a click in the wrong menu).
FASTEST PATH (keyboard first) \u2014 always try in this order, clicks LAST: (1) a native shortcut: hotkey {name} (hotkey {list:true} = the catalog: spotlight, go_to_folder (works in every Open/Save dialog: type a path + Return \u2014 the whole file-picker flow: cmd+shift+g, type the folder path, Return, then the panel's Open/Upload button and a browser confirm sheet ("Upload N files to this site?") may each need ONE click, Return did not confirm them; WARNING: a native open panel shows the LAST-USED folder's file names in the screenshot, which can be personal files), help_search (runs ANY menu item by typing its name + Return), save_as, app_switcher, menu_bar \u2026; platform:"win" for a Windows VM) or key {text}; (2) a menu item BY NAME: menu {path:"File > Export > History", app?} (menu {list:true, top?} shows every item WITH its existing shortcut \u2014 macOS); (3) for a menu item you will use repeatedly that has no shortcut: shortcut {op:"set", app, menu_item, keys:"cmd+opt+e"} creates a real macOS App Shortcut (the app must be quit + reopened; op:"remove" undoes it); (4) a whole multi-step task in ONE call: run {script} \u2014 one command per line: hotkey NAME \xB7 key COMBO\u2026 \xB7 type [enter] TEXT \xB7 paste TEXT \xB7 fill X,Y [commit=tab|enter|none] [delay=MS] [escape] [paste] -- TEXT \xB7 click|dclick|tclick|rclick X,Y \xB7 move X,Y \xB7 drag X1,Y1 X2,Y2 \xB7 scroll X,Y DIR [N] \xB7 menu A > B [@App] \xB7 shortcut App | Item | keys \xB7 launch APP \xB7 focus WINDOW (or focus APP | TITLE) \xB7 wait SECONDS (1\u20132, never milliseconds) \xB7 wait_window REGEX [S] \xB7 zoom X1,Y1,X2,Y2 \xB7 screenshot \xB7 set NAME VALUE \xB7 macro NAME [k=v\u2026] \xB7 # comment; \${name} = a variable; stops at the first failing line and says which; save a working sequence with macro {op:"save", name, script, description} and replay it with run {macro, vars} \u2014 macros are your own created shortcuts (macro {op:"list"}) \u2014 CHECK a new or long script FIRST with run {script, validate:true} (or macro {op:"validate", name}): nothing runs, every line is checked (vars, hotkey names, key combos, live menu paths, nested macros, allow-list, coordinates) and errors come back with line numbers + suggestions; (5) only then single clicks.
CONTEXT + EVENTS (0.6): context = one compact header (front app + window + focused element, every window, the Windows guest's front window and focus when its helper runs, scan freshness, watch state, recent events, safety) \u2014 call it FIRST and whenever you are unsure what is on screen; it is far cheaper than a screenshot. watch {op:"start", paths?, interval_ms?, guest?} then streams events (app_activated, window_opened [dialog], window_closed, window_focused, window_retitled, focus_changed, value_changed as a character COUNT only, app_launched/quit, file_created/changed/removed in watched folders, guest:\u2026 for the VM) and EVERY later desktop result ends with the events you have not seen, split into "during this action" (its effects: the dialog that opened, the window that closed) and "since your last call" (things that happened on their own: a download landing, an alert). React to events instead of re-screenshotting; watch {op:"events"} lists them, watch {op:"status"} shows poll cost. Acting on a ref whose window has since closed or been retitled returns a WARNING \u2014 rescan. Events are also appended to desktop-events.jsonl in the home folder.
BUS (0.8): bus {op:"start", key_file, host?, titles?} forwards watch events + the front-window snapshot to the user's own Nexus Terminal (CORTEX sees them as DESKTOP:<host> events and a "Remote desktops" line) through the inbound relay with the user's nrl_ key \u2014 one-way, nothing drives this machine back. bus {op:"status"} shows whether the SPA claimed the first batch. Needs the SPA open and signed in.
APP PROFILES (0.7): an app profile is the operating manual + keyboard schema for ONE application (contexts, shortcuts with verified flags, named macros). When the app in front has a profile, context says so and lists the keys valid in the current context. app {op:"list"} \xB7 app {op:"show", name} (read it BEFORE driving the app) \xB7 app {op:"run", name, id, vars?} runs a shortcut or macro by id \xB7 after an UNVERIFIED one works, app {op:"verify", name, id}; when something differs, app {op:"note", name, text} \u2014 the profile is how the next agent drives the app faster. Profiles are JSON files in the apps folder of the home (app {op:"save", profile_json} writes one).
PERCEPTION (macOS apps \u2014 nexus-sense scan/grab parity): scan {app?, window?, filter?: {role?, hasText?, interactive?}, depth?, max?} (cost grows with the element count \u2014 on macOS 11 about 0.15\u20130.25 s per element; big windows: pass window + depth 3\u20135 + a filter up front) lists the window's accessibility elements as refs e1\u2026eN with role, title, value and screenshot-px center \u2014 read text and find controls WITHOUT screenshots; grab {ref | coordinate} returns one element's full details (complete value text, enabled, children); press {ref} activates it via AXPress (works even when covered; falls back to a center click); set_value {ref, text} writes a text field directly and verifies by reading it back (no typing, no dropped keys); clicks also take ref. Prefer scan \u2192 press/set_value over screenshot \u2192 coordinates. INSIDE A WINDOWS VM (macOS accessibility cannot see guest controls): guest_scan {window?, filter?} / guest_grab {ref} / guest_press {ref} / guest_set_value {ref, text} / guest_windows / guest_focus {window} / guest_ping talk to the in-guest helper (guest/nexus-guest-uia.ps1, Windows UI Automation, started once inside the VM; refs g1\u2026gN; positions are GUEST pixels \u2014 on a Retina host they can be 2\xD7 the host screenshot pixels, so prefer guest_press/guest_set_value, which need no coordinates). Some apps draw custom widgets with no UI Automation controls (FXCM Trading Station: guest_scan shows only anonymous panes) \u2014 drive those by screenshot + keyboard/macros; the helper shines on native dialogs (Run, Save As, Explorer). On Windows 7 guests many controls are MSAA-bridged: role shows as Pane (the row then shows the class, e.g. Pane[Edit]; filter {interactive:true} matches by class too) and they expose NO UI Automation patterns \u2014 so guest PERCEPTION = names / classes / automation ids, guest ACTION = keyboard (focus the window, Tab / Alt+letter / accelerators, type) rather than guest_press/guest_set_value. Refs (e\u2026 and g\u2026) survive a restart: the last scan of each kind is kept in the session home. Without the helper there: screenshot/zoom + keyboard/macros.
Actions (Anthropic computer-use names): screenshot \xB7 info \xB7 left_click/right_click/middle_click/double_click/triple_click {coordinate} \xB7 mouse_move {coordinate} \xB7 left_click_drag {start_coordinate, coordinate} \xB7 scroll {coordinate?, scroll_direction, scroll_amount} (with a coordinate it scrolls the PANE UNDER THAT POINT \u2014 grids, lists, side panels) \xB7 fill_field {coordinate, text, select?, escape_first?, commit_key?, type_via?, char_delay_ms?} \u2014 PREFERRED for any input box, ONE call: click + select + type + commit, returns a zoom of the field. DATE/TIME FIELDS: never page through a calendar \u2014 fill_field on the field's text with the date in the format the field displays (escape_first:true if a calendar pops up, char_delay_ms 40\u201360, commit_key "Tab"; segmented pickers advance on '/' or Right) \xB7 type {text, type_via?: "paste", char_delay_ms?} (if characters drop or garble \u2014 VMs, remote desktops, legacy apps \u2014 use type_via:"paste", or char_delay_ms 40\u201380) \xB7 key {text: "Return" | "cmd+space" | "ctrl+shift+t", space-separated for a sequence} \xB7 cursor_position \xB7 wait {duration s} \xB7 zoom {region [x1,y1,x2,y2]} (read small text) \xB7 launch {app} (allow-listed) \xB7 windows (list) \xB7 focus_window {window} \xB7 stats {since_min?} (per-action counts, errors, p50/p95 ms from the audit log \u2014 attach to feedback).
PERMISSIONS (0.13, macOS): macOS asks the app that hosts you (iTerm2, Terminal ...) for Accessibility, Screen Recording and, per target app, Automation. When nobody is at the keyboard (NEXUS_DESKTOP_UNATTENDED=1, or no terminal) an operation whose permission is not known-granted is REFUSED before it can raise a dialog, with the exact fix (the person runs setup-permissions once); the refusal is audited. A macOS permission dialog already on screen is reported ("a macOS permission dialog is open: \u2026") and mutating actions wait \u2014 you never click Allow. info shows unattended + host_app. focus_window {app, title} raises the window whose title contains title (iTerm2 / Terminal windows share one process). type {text, press_enter:true} sends Return as its own key event and says so. screenshot / zoom {save:true | path:"name.png"} writes the PNG under the home screenshots folder (or NEXUS_DESKTOP_SAVE_DIRS) and returns the file name (return_image:false = name only). An unknown argument is reported in the result, never silently dropped.
Mutating actions return a fresh screenshot (screenshot:false to skip). If that screenshot can show the PREVIOUS state (a click that opens a sheet, a page load), pass settle_until_change:true (settle_ms = max wait, default 1500): it polls the front window + a screenshot hash until the screen differs and reports "settled: changed" or "settled: timeout". focus_window and launch VERIFY the front app (macOS): if it did not come to the front they return an error with the reason; a full-screen or Coherence VM window has no accessibility window and cannot be focused by keys. TYPE GUARD: every screenshot reports the front window ("front: \u2026"); type REFUSES when the front window changed since your last screenshot (allow_front_change:true overrides), and with expect_front:"regex" refuses unless the front window matches \u2014 use it when typing into the Windows guest, where a click can raise another guest window. Known limits: in Parallels Coherence the guest's windows are not listed by "windows" \u2014 drive them by screenshot; a click can surface a background window (pass report_front:true to see which app is in front). Use ONE persistent home for a whole session \u2014 the failsafe stop file and the audit log (stats) live there. The operator can stop you at any time (failsafe spot \u2014 see info); if an action says STOPPED or FAILSAFE, stop and report.`;
var coord = z.array(z.number()).describe("[x, y] in screenshot pixels");
var SHAPE = {
  action: z.enum([
    "screenshot",
    "info",
    "left_click",
    "right_click",
    "middle_click",
    "double_click",
    "triple_click",
    "mouse_move",
    "left_click_drag",
    "scroll",
    "type",
    "key",
    "cursor_position",
    "wait",
    "zoom",
    "launch",
    "windows",
    "focus_window",
    "stats",
    "fill_field",
    "hotkey",
    "menu",
    "shortcut",
    "run",
    "macro",
    "scan",
    "grab",
    "press",
    "set_value",
    "guest_ping",
    "guest_windows",
    "guest_scan",
    "guest_grab",
    "guest_press",
    "guest_set_value",
    "guest_focus",
    "context",
    "watch",
    "app",
    "bus",
    "osa",
    "macshortcut",
    "lease"
  ]),
  source: z.string().optional().describe("osa: the AppleScript (default) or JXA source"),
  lang: z.enum(["applescript", "jxa"]).optional().describe("osa: script language (default applescript)"),
  input: z.string().optional().describe("macshortcut run: text passed to the shortcut as its input"),
  output_type: z.string().optional().describe("macshortcut run: output UTI, e.g. public.plain-text"),
  ref: z.string().optional().describe('scan ref like "e12" \u2014 for grab / press / set_value / clicks'),
  filter: z.object({ role: z.string().optional(), hasText: z.string().optional(), interactive: z.boolean().optional() }).optional().describe('scan: role (e.g. "Button", "TextField"), hasText (title/description/value contains), interactive'),
  max: z.number().int().min(10).max(2e3).optional().describe("scan: max elements walked (default 250)"),
  depth: z.number().int().min(1).max(40).optional().describe("scan: max tree depth (default 12)"),
  limit: z.number().int().min(1).max(1e3).optional().describe("scan: max matches printed (default 120)"),
  include_hidden: z.boolean().optional().describe("scan: also list zero-size elements"),
  budget_ms: z.number().int().min(5e3).max(11e4).optional().describe("scan (macOS): stop walking after this long and return what was found, marked PARTIAL (default 90000)"),
  name: z.string().optional().describe("hotkey: the shortcut intent (hotkey list:true shows them); macro: the macro name; app: the profile id"),
  list: z.boolean().optional().describe("hotkey / menu: list instead of run (menu list = the app's menus WITH their existing shortcuts)"),
  platform: z.enum(["mac", "win"]).optional().describe('hotkey: which binding set (default: the host; use "win" inside a Windows VM)'),
  top: z.string().optional().describe('menu list: only this top-level menu (faster), e.g. "File"'),
  include_recent: z.boolean().optional().describe("menu list: also list Open Recent / Recent Items (personal file names; slow) \u2014 default hidden"),
  path: z.union([z.array(z.string()), z.string()]).optional().describe('menu: ["File","Export","History"] or "File > Export > History"; screenshot / zoom: the file to save to (same rules as save)'),
  op: z.enum(["set", "list", "remove", "save", "show", "delete", "validate", "start", "stop", "status", "events", "run", "verify", "note", "flush", "acquire", "release"]).optional().describe("shortcut: set|list|remove; macro: save|list|show|delete|validate; watch: start|stop|status|events; app: list|show|run|verify|note|save; bus: start|stop|status|flush"),
  key_file: z.string().optional().describe("bus start: path to a 0600 file holding the user's nrl_ relay key (allowed_tools must include desktop_events)"),
  url: z.string().optional().describe("bus start: relay base URL (default https://relay.spitfire-products.com)"),
  host: z.string().optional().describe("bus start: this machine's name in the SPA (default: hostname)"),
  titles: z.boolean().optional().describe("bus start: false = send window titles/paths as hidden (privacy); default true"),
  detach: z.boolean().optional().describe("bus start: default true = run as a detached daemon that outlives this process; false = inside this process"),
  id: z.string().optional().describe("app run/verify: the shortcut or macro id from app show"),
  context: z.string().optional().describe("app show: only this context's shortcuts"),
  profile_json: z.string().optional().describe("app save: the whole profile as a JSON string {id, name, match, contexts?, manual?, shortcuts?, macros?}"),
  interval_ms: z.number().int().min(500).max(6e4).optional().describe("watch start: poll interval (default 1500 macOS, 1000 X11)"),
  paths: z.array(z.string()).optional().describe("watch start: folders (or files) to watch for created/changed/removed files, e.g. an exports folder"),
  guest: z.boolean().optional().describe("watch start: also poll the Windows guest helper (default: whenever its heartbeat is live)"),
  since_seq: z.number().int().min(0).optional().describe("watch events: list events after this sequence number (default: the ones not yet shown)"),
  types: z.array(z.string()).optional().describe("watch events: only these types (app_activated, window_opened, window_closed, window_focused, window_retitled, focus_changed, value_changed, app_launched, app_quit, file_created, file_changed, file_removed, guest_helper_up/down)"),
  recent: z.number().int().min(0).max(50).optional().describe("context: how many recent events to include (default 6)"),
  menu_item: z.union([z.string(), z.array(z.string())]).optional().describe("shortcut: the menu item title, or a path array to pin a submenu item"),
  keys: z.string().optional().describe('shortcut set: the combo to assign, e.g. "cmd+opt+e" (needs cmd or ctrl)'),
  script: z.string().optional().describe("run / macro save: desktop script, one command per line (see the tool description)"),
  macro: z.string().optional().describe("run: name of a saved macro to run"),
  validate: z.boolean().optional().describe("run: true = CHECK the script/macro (syntax, vars, hotkey names, key combos, live menu paths, nested macros, allow-list, coordinates) and run NOTHING; returns line-numbered errors + suggestions"),
  live_menus: z.boolean().optional().describe("run validate / macro validate: false = skip reading the app's live menu tree (macOS)"),
  vars: z.record(z.string(), z.string()).optional().describe("run: variables for ${name} in the script/macro"),
  description: z.string().optional().describe("macro save: what it does (shown by macro list)"),
  as: z.string().optional().describe("0.12.0 lease: YOUR agent name (letters, digits, . _ -). Naming yourself on any acting call takes/renews a short lease on the screen; another named agent is refused while it lives. Omit to behave as before."),
  ttl_s: z.number().optional().describe("lease acquire: lease length in seconds (15-900, default 120; every acting call renews it)"),
  select: z.enum(["triple_click", "double_click", "select_all", "none"]).optional().describe("fill_field: how to select the existing value (default triple_click; select_all = click + select-all key)"),
  select_all_key: z.string().optional().describe("fill_field: select-all combo (default cmd+a on macOS, ctrl+a elsewhere)"),
  escape_first: z.boolean().optional().describe("fill_field: press Escape after clicking (closes a calendar/dropdown popup), then select-all"),
  commit_key: z.string().optional().describe('fill_field: key to commit after typing, e.g. "Tab" or "Return"; omit or "none" = leave the value uncommitted'),
  expect_front: z.string().optional().describe('type: refuse unless the current front window (host app \u2014 title, and "guest: proc \u2014 title" for the Windows guest) matches this case-insensitive regex, e.g. "cmd.exe|Command Prompt"'),
  allow_front_change: z.boolean().optional().describe("type: type even though the front window changed since the last screenshot (the guard refuses by default)"),
  type_via: z.enum(["keys", "paste"]).optional().describe('type: "paste" = clipboard + paste key (most reliable into VMs / remote desktops / legacy apps; clipboard restored); default keys'),
  char_delay_ms: z.number().int().min(0).max(500).optional().describe("type via keys: pause between characters (try 40\u201380 when characters drop)"),
  paste_key: z.string().optional().describe("type via paste: the paste combo (default cmd+v; a Windows VM in Coherence usually maps cmd+v \u2192 ctrl+v)"),
  log_path: z.string().optional().describe("stats: read this audit log instead of this home's (aggregate a session that used another home)"),
  guest_keys: z.enum(["auto", "host"]).optional().describe("key / fill_field (macOS): auto (default) sends ctrl in place of cmd when the front app is a VM (Parallels) \u2014 Windows guests read cmd as the Win key; host = always send cmd"),
  report_front: z.boolean().optional().describe("clicks (macOS): also report the frontmost app afterwards \u2014 detects focus theft by a background window"),
  since_min: z.number().min(1).optional().describe("stats: only the last N minutes of the audit log (default: all)"),
  coordinate: coord.optional(),
  start_coordinate: coord.optional(),
  text: z.string().optional().describe("type: the text; key: the key or combo"),
  scroll_direction: z.enum(["up", "down", "left", "right"]).optional(),
  scroll_amount: z.number().int().min(1).max(30).optional(),
  duration: z.number().min(0).max(30).optional(),
  region: z.union([z.array(z.number()), z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }), z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() })]).optional().describe("zoom: [x1, y1, x2, y2] or {x, y, width, height} in screenshot pixels"),
  zoom_factor: z.number().min(1).max(4).optional(),
  app: z.string().optional().describe("launch: app to open (allow-listed); focus_window: the app (with title: the app whose window you want)"),
  window: z.string().optional().describe("focus_window: app name, window id or title (with app: the window title)"),
  title: z.string().optional().describe("focus_window: a substring of the WINDOW title to raise, inside the app named by app (iTerm2 / Terminal keep every window in one process; the title picks the one)"),
  press_enter: z.boolean().optional().describe("type: press Return as its OWN key event after the text (a short pause between), and say so in the result. A trailing newline in text does the same on macOS"),
  save: z.union([z.boolean(), z.string()]).optional().describe("screenshot / zoom: write the PNG to disk and return its file name. true = <home>/screenshots/desktop-<time>.png; a string = a .png name under <home>/screenshots (or a folder in NEXUS_DESKTOP_SAVE_DIRS)"),
  overwrite: z.boolean().optional().describe("screenshot / zoom with save: replace an existing file (default: refuse)"),
  return_image: z.boolean().optional().describe("screenshot / zoom with save: false = return only the file name, not the image (default true)"),
  screenshot: z.boolean().optional().describe("return a screenshot after a mutating action (default true)"),
  settle_ms: z.number().int().min(0).max(5e3).optional().describe("ms to wait before the screenshot after an action (default 600); with settle_until_change: the MAX wait (default 1500)"),
  settle_until_change: z.boolean().optional().describe('after a mutating action, poll the front window + a cheap screenshot hash until it differs from before the action (or settle_ms runs out), then screenshot; the result says "settled: changed" or "settled: timeout". Use when the first screenshot after a click shows the previous state. Default off.')
};
var DESKTOP_PARAMS = Object.keys(SHAPE);
var ARG_ALIASES = {
  pressEnter: "press_enter",
  pressReturn: "press_enter",
  press_return: "press_enter",
  submit: "press_enter",
  windowTitle: "title",
  window_title: "title",
  savePath: "path",
  save_path: "path",
  saveTo: "save",
  save_to: "save",
  filename: "path",
  returnImage: "return_image",
  settleMs: "settle_ms",
  typeVia: "type_via",
  charDelayMs: "char_delay_ms"
};
function normalizeArgs(a, notes) {
  if (!a || typeof a !== "object") return a;
  const known = new Set(DESKTOP_PARAMS);
  const out = {};
  for (const [k, v] of Object.entries(a)) {
    if (known.has(k)) {
      out[k] = v;
      continue;
    }
    const al = ARG_ALIASES[k];
    if (al && !(al in a)) {
      out[al] = v;
      notes.push(`"${k}" accepted as "${al}"`);
      continue;
    }
    const hint = closest(k, [...known]);
    notes.push(`unknown argument "${k}" was IGNORED${hint.length ? ` (did you mean ${hint.map((h) => `"${h}"`).join(" / ")}?)` : ""}`);
  }
  return out;
}
function registerDesktopTool(server, home) {
  const mode = desktopMode();
  if (!mode) return null;
  const d = createDesktop({ mode, home });
  const reg = server.tool("desktop", DESCRIPTION, SHAPE, async (args) => d.handle(args));
  try {
    if (reg?.inputSchema?.passthrough) reg.inputSchema = reg.inputSchema.passthrough();
  } catch {
  }
  process.stderr.write(`[nexus-browser] desktop tool ON (${mode}, ${d.backend.name}); stop file ${d.stopFile}; mode comes from NEXUS_DESKTOP (cortex desktop enable --real | --virtual)
`);
  return d;
}

export {
  osaHint,
  parseOsaError,
  stripShortcutsNoise,
  runOsa,
  runShortcuts,
  DESKTOP_VERSION,
  readInstalledVersion,
  mergeLight,
  isDialogWin,
  diffState,
  fmtEvent,
  AX_INTERACTIVE,
  GUEST_INTERACTIVE_CLASS,
  GUEST_INTERACTIVE_ROLES,
  guestInteractive,
  guestRole,
  parseCombo,
  macKeyScript,
  xdoKey,
  asLiteral,
  normRegion,
  fixMojibake,
  x11Backend,
  macBackend,
  desktopMode,
  createDesktop,
  DESKTOP_PARAMS,
  normalizeArgs,
  registerDesktopTool
};
//# sourceMappingURL=chunk-BY52HTTU.js.map

import {
  windowsBackend
} from "./chunk-EKAEAZ3H.js";
import {
  CORE_STALE_REF,
  nativeCoreBackend,
  nativeCoreLever
} from "./chunk-TPKVEEDG.js";
import {
  CORE_REASONS,
  CORE_UNKNOWN_OUTCOME,
  CoreRefusal,
  coreKeys,
  isPrintableKey
} from "./chunk-CWADG6CW.js";
import {
  RunawayGuard,
  appendLedger,
  createsWindow,
  defaultSharedStop,
  newWindows,
  openLedgerRows,
  parseWindowRows,
  readLedger,
  registerServer,
  stopFileActive,
  writeLedger
} from "./chunk-45N44FP4.js";
import {
  adaptiveSettle,
  settleConfig
} from "./chunk-MUISJ7NA.js";
import {
  MIN_DOCUMENT_H,
  MIN_DOCUMENT_W,
  MIN_ORDINARY_PX,
  appMatches,
  evaluatePreflight,
  explainFront,
  idKindFor,
  notChecked,
  parseMacWindowStack,
  pickFront,
  pickOwner,
  preflightEnabled,
  stackCtxToPx,
  stackToPx,
  summarizePreflight,
  tagId,
  titleHash
} from "./chunk-HGVXLXW5.js";
import {
  diffState,
  isDialogWin,
  mergeLight
} from "./chunk-DGRYNB6P.js";
import {
  AX,
  SETUP_COMMAND,
  SYSTEM_EVENTS,
  WINDOWS_NOT_PERMITTED,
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
  simulatedDialogRows,
  windowsRefusalText
} from "./chunk-S6BBHKYN.js";
import {
  compileProgram,
  humanLabel,
  runProgram
} from "./chunk-IRGZGGRH.js";
import {
  fromRequest
} from "./chunk-SURP2UPJ.js";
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
} from "./chunk-TBRWWGNR.js";
import {
  own
} from "./chunk-DAFMYE6V.js";
import {
  AxWindowsError,
  JXA_WINDOWS_SYSTEM_EVENTS,
  describeWindowProblems,
  listFromSystemEvents,
  listWindowsAx,
  readAxListing,
  windowListProblems
} from "./chunk-QX2ZTZWU.js";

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
var VERSION = "0.16.6";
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
    // 0.6.1 (field): the message used to embed `-e <the whole JXA script>` BEFORE stderr, so the real error was cut off — args are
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
  const mods = parts.map((m) => own(MOD_ALIASES, m.toLowerCase()) ?? m.toLowerCase());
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
  const using = mods.filter((m) => m !== "fn").map((m) => own({ cmd: "command down", ctrl: "control down", alt: "option down", shift: "shift down" }, m)).filter(Boolean);
  const u = using.length ? ` using {${using.join(", ")}}` : "";
  const code = own(MAC_KEYCODES, key.toLowerCase().replace(/[\s-]/g, "_")) ?? own(MAC_KEYCODES, key.toLowerCase().replace(/[\s_-]/g, ""));
  if (code !== void 0) return `tell application "System Events" to key code ${code}${u}`;
  if ([...key].length !== 1) throw new Error(`unknown key "${key}" (use a single character or a named key: Return, Tab, Escape, Up, F5, Page_Down \u2026)`);
  return `tell application "System Events" to keystroke ${asLiteral(key)}${u}`;
}
function xdoKey(combo) {
  const { mods, key } = parseCombo(combo);
  const xm = mods.map((m) => own({ cmd: "super", ctrl: "ctrl", alt: "alt", shift: "shift" }, m) ?? m);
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
  return [...xm, own(named, key.toLowerCase()) ?? key].join("+");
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
function xwdHash(buf, region) {
  if (buf.length < 100) throw new Error("xwd: dump too short");
  const rd = (i) => buf.readUInt32BE(i * 4);
  const headerSize = rd(0), version = rd(1), width = rd(4), height = rd(5), bpp = rd(11), bpl = rd(12), ncolors = rd(19);
  if (version !== 7 || headerSize < 100 || !(bpp >= 8) || !(bpl > 0) || !(width > 0) || !(height > 0)) throw new Error(`xwd: unexpected header (version ${version}, bpp ${bpp})`);
  const off = headerSize + ncolors * 12, bytes = bpp / 8, h = createHash("md5");
  if (buf.length < off + bpl * height) throw new Error("xwd: truncated pixel data");
  if (!region) {
    h.update(buf.subarray(off, off + bpl * height));
    return `${width}x${height}:${h.digest("hex")}`;
  }
  const x1 = Math.max(0, Math.min(width, Math.round(region[0]))), y1 = Math.max(0, Math.min(height, Math.round(region[1])));
  const x2 = Math.max(x1, Math.min(width, Math.round(region[2]))), y2 = Math.max(y1, Math.min(height, Math.round(region[3])));
  for (let y = y1; y < y2; y++) h.update(buf.subarray(off + y * bpl + x1 * bytes, off + y * bpl + x2 * bytes));
  return `${x2 - x1}x${y2 - y1}:${h.digest("hex")}`;
}
var X11_SLOW_APPS_DEFAULT = "wine|vbox|virtualbox|vmware|qemu|parallels|xephyr|xnest|xvnc|vncviewer|rdesktop|freerdp|remmina|spice|virt-viewer";
function x11TypeDelay(env, wmClass, explicit) {
  const clamp = (n) => Math.max(1, Math.min(500, Math.round(n)));
  if (explicit !== void 0 && Number.isFinite(explicit)) return clamp(explicit);
  const base = Number(env.NEXUS_DESKTOP_X11_TYPE_DELAY_MS ?? 2), slow = Number(env.NEXUS_DESKTOP_X11_TYPE_DELAY_SLOW_MS ?? 12);
  const b = Number.isFinite(base) ? base : 2;
  if (wmClass) {
    for (const part of String(env.NEXUS_DESKTOP_TYPE_DELAY_APPS ?? "").split(",")) {
      const [k, v] = part.split("=").map((x) => x?.trim());
      if (k && Number.isFinite(Number(v)) && wmClass.toLowerCase().includes(k.toLowerCase())) return clamp(Number(v));
    }
    try {
      if (new RegExp(env.NEXUS_DESKTOP_X11_SLOW_APPS ?? X11_SLOW_APPS_DEFAULT, "i").test(wmClass)) return clamp(Number.isFinite(slow) ? Math.max(slow, b) : 12);
    } catch {
    }
  }
  return clamp(b);
}
function x11Backend(display, apps) {
  const env = { ...process.env, DISPLAY: display };
  const xdo = (...a) => run("xdotool", a, env);
  const btn = (b) => b === "right" ? "3" : b === "middle" ? "2" : "1";
  const activeId = async (known) => {
    const a = String(await xdo("getactivewindow").catch(() => xdo("getwindowfocus")).catch(() => Buffer.from(""))).trim();
    if (/^\d+$/.test(a) && (!known || known.includes(a))) return a;
    const m = /WINDOW=(\d+)/.exec(String(await xdo("getmouselocation", "--shell").catch(() => Buffer.from(""))));
    if (m && (!known || known.includes(m[1]))) return m[1];
    return !known && /^\d+$/.test(a) ? a : !known && m ? m[1] : "";
  };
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
    // 0.14: raw framebuffer hash (xwd), no PNG encode. NEXUS_DESKTOP_HASH=legacy (or no xwd on PATH) = the old capture(64,40)-based signature.
    async hash(region) {
      if (/^legacy$/i.test(process.env.NEXUS_DESKTOP_HASH ?? "") || !onPath("xwd")) {
        const crop = region ? ["-crop", `${region[2] - region[0]}x${region[3] - region[1]}+${region[0]}+${region[1]}`, "+repage"] : [];
        return createHash("md5").update(await run("import", ["-silent", "-window", "root", ...crop, "-resize", "480x300!", "-depth", "8", "rgb:-"], env)).digest("hex");
      }
      return xwdHash(await run("xwd", ["-root", "-silent"], env), region);
    },
    async frontSig() {
      return String(await xdo("getactivewindow").catch(() => xdo("getwindowfocus")).catch(() => Buffer.from(""))).trim();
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
      let cls = null;
      if (opts?.charDelayMs === void 0 && process.env.NEXUS_DESKTOP_X11_TYPE_PROBE !== "0")
        cls = String(await xdo("getactivewindow", "getwindowclassname").catch(() => xdo("getwindowfocus", "getwindowclassname")).catch(() => Buffer.from(""))).trim() || null;
      await xdo("type", "--delay", String(x11TypeDelay(process.env, cls, opts?.charDelayMs)), "--", text);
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
      await new Promise((done, refuse) => {
        const c = spawn(app, [], { env, detached: true, stdio: "ignore" });
        c.on("error", (e) => refuse(new Error(e?.code === "ENOENT" ? `"${app}" is not installed on this computer (no program of that name was found): nothing was started` : `"${app}" could not be started (${e?.code ?? "error"}): nothing was started`)));
        c.once("spawn", () => {
          c.unref();
          done();
        });
      });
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
    // rc2: the window input goes to. A window manager gives `getactivewindow`; on a display without one (the test fixtures, a bare Xvfb) the keyboard follows the pointer, so the window
    // under the pointer is the front window. Only a window in `known` (the named, visible ones) is accepted when a list is given.
    async frontFrame() {
      const id = await activeId();
      if (!id) return null;
      const g = String(await xdo("getwindowgeometry", "--shell", id).catch(() => Buffer.from("")));
      const v = (k) => Number(new RegExp(`${k}=(-?\\d+)`).exec(g)?.[1]);
      const x = v("X"), y = v("Y"), w = v("WIDTH"), h = v("HEIGHT");
      return [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0 ? [x, y, x + w, y + h] : null;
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
        windows.push({ id, app: /^\d+$/.test(pid) ? comm(pid) : "?", title, .../^\d+$/.test(pid) ? { pid: Number(pid) } : {} });
      }
      const act = await activeId(ids);
      const fw = windows.find((w) => w.id === act);
      return { app: fw?.app ?? "", window: fw?.title ?? "", ...fw?.id ? { frontId: fw.id } : {}, windows, apps: [...new Set(windows.map((w) => w.app))], focus: null };
    },
    // 0.15 STATE-BOUND ACTIONS: the visible named windows in STACKING order, FRONT first, read WITHOUT touching the pointer. `xdotool search` walks the X tree bottom to top, so its order IS the
    // stacking order (checked on a bare Xvfb and under a window manager); the frames come from the same process (`getwindowgeometry --shell %@`). The process id is read for the ids asked
    // for (one more spawn per window otherwise). A named window nested inside another is listed like a top-level one (xdotool cannot say which is which): apps that name their child windows show up.
    async windowStack(o) {
      const raw = String(await xdo("search", "--onlyvisible", "--name", ".", "getwindowgeometry", "--shell", "%@").catch((e) => {
        if (/xdo instance|display/i.test(String(e?.message))) throw e;
        return Buffer.from("");
      }));
      const out = [];
      for (const blk of raw.split(/(?=^WINDOW=)/m)) {
        const v = (k) => Number(new RegExp(`^${k}=(-?\\d+)`, "m").exec(blk)?.[1]);
        const id = /^WINDOW=(\d+)/m.exec(blk)?.[1];
        const x = v("X"), y = v("Y"), w = v("WIDTH"), h = v("HEIGHT");
        if (id && [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0) out.push({ id, app: "", x, y, w, h });
      }
      for (const id of o?.pidFor ?? []) {
        const w = out.find((r) => r.id === id);
        if (!w) continue;
        const pid = String(await xdo("getwindowpid", id).catch(() => Buffer.from(""))).trim();
        if (/^\d+$/.test(pid)) w.pid = Number(pid);
      }
      return out.reverse().slice(0, 200);
    },
    // rc2: close ONE window by id, asking it to quit first (WM_DELETE_WINDOW), destroying it only if it is still there. Never saves anything.
    async closeWindow(w) {
      if (!w.id || !/^\d+$/.test(w.id)) throw new Error("closeWindow needs a window id on X11");
      const wid = w.id;
      await xdo("windowquit", wid).catch(() => xdo("windowclose", wid));
      for (let i = 0; i < 20; i++) {
        await sleep(200);
        if (!await xdo("getwindowname", wid).then(() => true, () => false)) return;
      }
      await xdo("windowclose", wid).catch(() => void 0);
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
  // 0.11.5 (field macOS 15.3.1, TextEdit not frontmost): p.windows() threw "Can't convert types (-1700)" \u2014 every scan/grab of that app failed.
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
    // 0.4.1 (field: Finder 250 elements = 33 s at one Apple Event per element): fetch ALL children's properties in ONE event
    // (node.uiElements.properties()) and recurse only into CONTAINER roles; per-element fallback if the bridge refuses the batch form.
    var CONT = { AXGroup: 1, AXScrollArea: 1, AXSplitGroup: 1, AXToolbar: 1, AXTabGroup: 1, AXOutline: 1, AXTable: 1, AXRow: 1, AXList: 1, AXBrowser: 1,
      AXLayoutArea: 1, AXLayoutItem: 1, AXSheet: 1, AXDrawer: 1, AXCell: 1, AXColumn: 1, AXGrid: 1, AXRadioGroup: 1, AXPopover: 1, AXUnknown: 1, AXWebArea: 1, AXSplitter: 0 };
    var batchOK = null;   // 0.5.1: Big Sur refused the batch form at EVERY node in 0.4.1 (87.7 s / 501 events) \u2014 try once, cache the answer
    // 0.5.3 (field, Big Sur): per-ATTRIBUTE batching works where properties() is refused \u2014 node.uiElements.role() returns EVERY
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
function run(argv) { var t0 = Date.now(), full = argv[0] === 'full', se = Application('System Events'), out = { app: '', window: '', windows: [], apps: [], focus: null, partial: !full, werr: [] };
  try { out.app = se.processes.whose({ frontmost: true }).name()[0] || ''; } catch (e) {}
  var procs = null, names = [];
  if (full) { procs = se.processes.whose({ visible: true }); try { names = procs.name(); } catch (e) {} out.apps = names; }
  else if (out.app) { names = [out.app]; out.apps = [out.app]; }
  for (var i = 0; i < names.length; i++) { var p = full ? procs[i] : se.processes.byName(names[i]), t = [], sr = [], pos = [], sz = [];
    try { t = p.windows.name(); } catch (e) { out.werr.push({ a: String(names[i]), m: String(e && e.message ? e.message : e).slice(0, 100) }); continue; }   // rc4: named, not swallowed (macOS 15.3.1: -1700)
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
function axv(el, a) { try { var r = Ref(); var e = $.AXUIElementCopyAttributeValue(el, $(a), r); return e === 0 ? ObjC.castRefToObject(r[0]) : null; } catch (x) { return null; } }
function sv(v) { try { return v === null || v === undefined ? '' : String(ObjC.unwrap(v)); } catch (x) { return ''; } }
function san(s) { return String(s).replace(/[\\u0000-\\u001f\\u007f\\u2028\\u2029]/g, ' '); }
function norm(s) { return String(s).toLowerCase().replace(/\\.app$/, '').trim(); }
function findApp(want) { var apps = $.NSWorkspace.sharedWorkspace.runningApplications, n = apps.count, w = norm(want), best = null;
  for (var i = 0; i < n; i++) { var a = apps.objectAtIndex(i); if (Number(a.activationPolicy) !== 0) continue; var nm = norm(sv(a.localizedName)), bid = norm(sv(a.bundleIdentifier));
    if (nm === w || bid === w) return a; if (!best && nm && (nm.indexOf(w) >= 0 || w.indexOf(nm) >= 0)) best = a; }
  return best; }`;
var JXA_FRONT = `ObjC.import('AppKit');
function run() { var a = $.NSWorkspace.sharedWorkspace.frontmostApplication; return a ? String(ObjC.unwrap(a.localizedName)) : ''; }`;
var JXA_FRONT_FRAME = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run() { var a = $.NSWorkspace.sharedWorkspace.frontmostApplication; if (!a) return ''; var pid = Number(a.processIdentifier);
  var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [];
  for (var i = 0; i < list.length; i++) { var w = list[i]; if (Number(w.kCGWindowOwnerPID) === pid && Number(w.kCGWindowLayer) === 0 && w.kCGWindowBounds) { var b = w.kCGWindowBounds; if (b.Width > 40 && b.Height > 40) return b.X + ' ' + b.Y + ' ' + b.Width + ' ' + b.Height; } }
  return ''; }`;
var JXA_WINDOW_STACK = `ObjC.import('AppKit'); ObjC.import('CoreGraphics');
function run() { var list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1 | 16, 0))) || [], out = [], disp = [], fpid = 0, fapp = '';
  for (var i = 0; i < list.length && out.length < 300; i++) { var w = list[i], b = w.kCGWindowBounds; if (!b) continue;
    out.push({ id: String(w.kCGWindowNumber), pid: Number(w.kCGWindowOwnerPID), app: String(w.kCGWindowOwnerName || ''), layer: Number(w.kCGWindowLayer), alpha: w.kCGWindowAlpha === undefined ? 1 : Number(w.kCGWindowAlpha),
      title: w.kCGWindowName ? String(w.kCGWindowName) : '', x: b.X, y: b.Y, w: b.Width, h: b.Height }); }
  try { var fa = $.NSWorkspace.sharedWorkspace.frontmostApplication; if (fa) { fpid = Number(fa.processIdentifier); fapp = String(ObjC.unwrap(fa.localizedName) || ''); } } catch (e) { fpid = 0; fapp = ''; }
  try { var sc = $.NSScreen.screens, n = Number(sc.count), ph = 0; for (var k = 0; k < n; k++) { var f = sc.objectAtIndex(k).frame; if (k === 0) ph = f.size.height; disp.push({ x: f.origin.x, y: ph - f.origin.y - f.size.height, w: f.size.width, h: f.size.height }); } } catch (e) { disp = []; }
  return JSON.stringify({ windows: out, displays: disp, front_pid: fpid, front_app: fapp }); }`;
var MAC_WINDOW_STACK_JXA = JXA_WINDOW_STACK;
var JXA_CLOSE = `${JXA_AX_COMMON}
function run(argv) { var o = JSON.parse(argv[0]), a = findApp(o.app); if (!a) throw new Error('no running app named "' + o.app + '"');
  var ax = $.AXUIElementCreateApplication(a.processIdentifier), wins = axv(ax, 'AXWindows'), hit = null;
  if (wins) for (var i = 0; i < wins.count; i++) { var w = wins.objectAtIndex(i); if (san(sv(axv(w, 'AXTitle'))) === san(o.title)) { hit = w; break; } }   // the listing shows san(title): compare like with like
  if (!hit) throw new Error('no window titled "' + o.title + '" in ' + o.app);
  var btn = axv(hit, 'AXCloseButton'); if (!btn) throw new Error('that window has no close button');
  $.AXUIElementPerformAction(btn, $('AXPress')); delay(0.6);
  var kids = axv(hit, 'AXChildren'), pressed = '';
  if (kids) for (var j = 0; j < kids.count; j++) { var k = kids.objectAtIndex(j); if (sv(axv(k, 'AXRole')) !== 'AXSheet') continue; var bs = axv(k, 'AXChildren');
    if (bs) for (var m = 0; m < bs.count; m++) { var b = bs.objectAtIndex(m); if (sv(axv(b, 'AXRole')) === 'AXButton' && /^(delete|don.t save|discard|don\u2019t save)$/i.test(sv(axv(b, 'AXTitle')))) { $.AXUIElementPerformAction(b, $('AXPress')); pressed = sv(axv(b, 'AXTitle')); } } }
  return 'closed' + (pressed ? ' (' + pressed + ')' : ''); }`;
var JXA_FOCUS = `${JXA_AX_COMMON}
function run(argv) { var o = JSON.parse(argv[0]), a = findApp(o.app);
  if (!a) throw new Error('no running app named "' + o.app + '"');
  var ax = $.AXUIElementCreateApplication(a.processIdentifier), titles = [], hit = null, wins = axv(ax, 'AXWindows');
  if (wins) { for (var i = 0; i < wins.count; i++) { var w = wins.objectAtIndex(i), t = san(sv(axv(w, 'AXTitle'))); titles.push(t);
      if (!hit && o.title && t.toLowerCase().indexOf(san(o.title).toLowerCase()) >= 0) hit = w; } }
  if (o.title && !wins) throw new Error('cannot read the windows of ' + sv(a.localizedName) + ' (Accessibility is not granted to the app running this agent)');
  if (o.title && !hit) throw new Error('no window of ' + sv(a.localizedName) + ' has a title containing "' + o.title + '" (its windows: ' + JSON.stringify(titles) + ')');
  $.AXUIElementSetAttributeValue(ax, $('AXFrontmost'), $.NSNumber.numberWithBool(true));
  a.activateWithOptions(3);
  if (hit) { $.AXUIElementPerformAction(hit, $('AXRaise')); $.AXUIElementSetAttributeValue(hit, $('AXMain'), $.NSNumber.numberWithBool(true)); }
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
  if (want) { $.AXUIElementSetAttributeValue(ax, $('AXFrontmost'), $.NSNumber.numberWithBool(true)); a.activateWithOptions(3); delay(0.25); }
  var bar = axv(ax, 'AXMenuBar'); if (!bar) throw new Error('cannot read the menu bar of ' + name + ' (Accessibility is not granted to the app running this agent)');
  var cur = pick(kids(bar), path[0]);
  for (var i = 1; i < path.length; i++) { var it = pick(kids(menuOf(cur)), path[i]);
    if (i === path.length - 1) { var e = $.AXUIElementPerformAction(it, $('AXPress')); if (e !== 0) throw new Error('AXPress failed (' + e + ')'); return 'clicked ' + path.join(' > ') + ' in ' + name; } cur = it; }
  var e0 = $.AXUIElementPerformAction(cur, $('AXPress')); if (e0 !== 0) throw new Error('AXPress failed (' + e0 + ')'); return 'opened ' + path[0]; }`;
var defaultJxaRunner = async (script, args = [], timeoutMs = 2e4) => String(await run("osascript", ["-l", "JavaScript", "-e", script, ...args], void 0, void 0, timeoutMs));
function macAxWindowRead(runner = defaultJxaRunner) {
  return readAxListing((script) => runner(script, [], 2e4));
}
var MAC_HASH_DEFAULT_FORMAT = "tiff";
function macHashFormats(want = process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT) {
  const first = String(want ?? "").trim().toLowerCase() || MAC_HASH_DEFAULT_FORMAT;
  return [first, MAC_HASH_DEFAULT_FORMAT, "bmp", "png", "jpg"].filter((f, i, all) => all.indexOf(f) === i);
}
function macBackend(apps, useCliclick = onPath("cliclick"), hooks, jxaRunner = defaultJxaRunner) {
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
      const s = JSON.parse(String(await run("osascript", ["-l", "JavaScript", "-e", JXA_STATE, o?.full === false ? "light" : "full"], void 0, void 0, o?.timeoutMs ?? 1e4)).trim());
      if (Array.isArray(s.werr) && s.werr.length) {
        const w = s.werr;
        s.windows_error = `System Events could not list the windows of ${w.length} app(s) (${w.slice(0, 2).map((x) => `${JSON.stringify(x.a)}: ${x.m}`).join("; ")}${w.length > 2 ? "; \u2026" : ""})`;
      }
      delete s.werr;
      return s;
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
    // rc2: a FULL-SCREEN bmp is 21.5 MB and cost 148-189 ms on a Retina Mac, no better than the old 64x40 signature. Now only the REGION is captured (`screencapture -R x,y,w,h`), at most
    // NEXUS_DESKTOP_MAC_HASH_MAX_PT (default 640x400 points, around opts.center / the region centre) when the caller is the settle, and the FILE is hashed (identical pixels should give identical bytes).
    // rc5: the default format is TIFF. The rc4 field run (macOS 15.3.1, 5 captures of an unchanged region per format) measured jpg 123 ms / 4 different hashes, bmp 120 ms / 3, png 100 ms / 3, tiff 98 ms / 1:
    // tiff was the cheapest and the only one that was stable, and an unstable hash keeps the adaptive settle from ever seeing "stable" (it ended on the cap). NEXUS_DESKTOP_MAC_HASH_FORMAT = tiff | bmp | png | jpg
    // picks the format tried first; a refused format falls back to the next in macHashFormats() (tiff, bmp, png, jpg). NEXUS_DESKTOP_HASH=legacy uses the old capture(64,40) signature instead.
    async hash(region, opts) {
      let r = region ? [...region] : null;
      if (r && opts?.maxPts) {
        const mw = Number(process.env.NEXUS_DESKTOP_MAC_HASH_MAX_PT_W ?? opts.maxPts[0]), mh = Number(process.env.NEXUS_DESKTOP_MAC_HASH_MAX_PT_H ?? opts.maxPts[1]);
        const w = r[2] - r[0], h = r[3] - r[1];
        if (w > mw || h > mh) {
          const cx = Math.min(Math.max(opts.center?.x ?? (r[0] + r[2]) / 2, r[0] + mw / 2), r[2] - mw / 2), cy = Math.min(Math.max(opts.center?.y ?? (r[1] + r[3]) / 2, r[1] + mh / 2), r[3] - mh / 2);
          r = [Math.round(cx - Math.min(w, mw) / 2), Math.round(cy - Math.min(h, mh) / 2), Math.round(cx + Math.min(w, mw) / 2), Math.round(cy + Math.min(h, mh) / 2)];
        }
      }
      const formats = macHashFormats();
      const args = r ? ["-R", `${r[0]},${r[1]},${r[2] - r[0]},${r[3] - r[1]}`] : ["-m"];
      let last = null;
      for (const fmt of formats) {
        const out = path2.join(os2.tmpdir(), `nexus-desktop-${process.pid}-${Date.now()}.${fmt}`);
        try {
          await run("screencapture", ["-x", "-t", fmt, ...args, out]);
          return createHash("md5").update(fs2.readFileSync(out)).digest("hex");
        } catch (e) {
          last = e;
        } finally {
          try {
            fs2.unlinkSync(out);
          } catch {
          }
        }
      }
      throw last ?? new Error("screencapture produced no file");
    },
    // rc2: the front app's frontmost normal window, from the window server (CGWindowListCopyWindowInfo: bounds need no Screen Recording grant). One osascript, written without a Mac.
    async frontFrame() {
      const out = String(await run("osascript", ["-l", "JavaScript", "-e", JXA_FRONT_FRAME], void 0, void 0, 8e3).catch(() => Buffer.from(""))).trim();
      const n = out.split(/\s+/).map(Number);
      return n.length === 4 && n.every(Number.isFinite) && n[2] > 0 && n[3] > 0 ? [n[0], n[1], n[0] + n[2], n[1] + n[3]] : null;
    },
    // 0.15: the window stack for state-bound actions (one osascript; front first; see JXA_WINDOW_STACK). NOT yet run on a Mac.
    async windowStack() {
      return parseMacWindowStack(String(await run("osascript", ["-l", "JavaScript", "-e", JXA_WINDOW_STACK], void 0, void 0, 4e3)));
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
    // rc4 (macOS 15.3.1, unattended, all permissions granted): the System Events listing returned an EMPTY list while windows were open (every per-process p.windows() threw, the empty catch hid it),
    // so a clean-up believed nothing was left. The list is now read through the Accessibility API (AXWindows + AXTitle of every regular app; Accessibility only, no Automation, no dialog).
    // It is never quiet: a refusal or a failure is an error that names the AX error code and the app; an app that did not answer is listed as a WINDOW LIST INCOMPLETE line; "(no windows ...)"
    // is printed only when Accessibility answered for every app. System Events is kept ONLY as the interactive fallback (a person can answer its dialog); never unattended.
    async windows() {
      if (!await fallbackOk([AX])) throw new Error(windowsRefusalText());
      let axErr;
      try {
        return (await listWindowsAx((script) => jxaRunner(script, [], 2e4))).text;
      } catch (e) {
        axErr = e instanceof Error ? e : new Error(String(e));
      }
      if (hooks && !hooks.mayPrompt()) throw axErr;
      try {
        return listFromSystemEvents(await jxaRunner(JXA_WINDOWS_SYSTEM_EVENTS, [], 3e4)).text;
      } catch (e) {
        throw new AxWindowsError(`${axErr.message} The System Events fallback (interactive mode only) failed too: ${String(e?.message ?? e).slice(0, 240)}`);
      }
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
    async closeWindow(w) {
      if (!w.app || !w.title) throw new Error("closeWindow needs app and title on macOS");
      await run("osascript", ["-l", "JavaScript", "-e", JXA_CLOSE, JSON.stringify({ app: w.app, title: w.title })], void 0, void 0, 15e3);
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
var READ_ONLY_ACTIONS = /^(screenshot|shot|info|windows|stats|scan|grab|context|watch|cursor_position|zoom|wait|guest_ping|guest_windows|guest_scan|guest_grab|verb_gate|verb_refuse|verb_front|verb_front_window|verb_front_report|verb_workspace|verb_scan|verb_grab)$/;
var DEFAULT_APPS = process.platform === "darwin" ? ["Disk Utility", "Terminal", "Finder", "System Settings", "System Information", "Activity Monitor", "Console", "TextEdit", "Safari"] : process.platform === "win32" ? ["notepad.exe", "calc.exe", "mspaint.exe", "explorer.exe", "snippingtool.exe"] : ["xterm", "gnome-terminal", "gedit", "nautilus", "gnome-disks", "xclock"];
function desktopMode() {
  const m = (process.env.NEXUS_DESKTOP || process.env.NEXUS_BROWSER_DESKTOP || "").toLowerCase();
  return m === "virtual" || m === "real" ? m : null;
}
function createDesktop(o) {
  const apps = o.apps ?? (process.env.NEXUS_BROWSER_DESKTOP_APPS ? process.env.NEXUS_BROWSER_DESKTOP_APPS.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_APPS);
  const unattended = o.unattended ?? isUnattended();
  const coreOn = !o.backend && nativeCoreLever();
  if (coreOn && o.mode === "virtual" && process.platform === "darwin") throw new Error("NEXUS_DESKTOP=virtual is a separate Linux X display; the Nexus desktop core drives this Mac itself: set NEXUS_DESKTOP=real, or unset NEXUS_DESKTOP_CORE");
  const macReal = !o.backend && !coreOn && process.platform === "darwin" && o.mode === "real";
  let policy;
  const hooks = { mayPrompt: () => !unattended, known: (r) => policy.known(r) };
  const winReal = !o.backend && !coreOn && process.platform === "win32";
  if (winReal && o.mode !== "real") throw new Error("NEXUS_DESKTOP=virtual is a separate Linux X display; on Windows the desktop tool drives the real desktop: set NEXUS_DESKTOP=real");
  const x11Display = () => o.display ?? process.env.NEXUS_BROWSER_DESKTOP_DISPLAY ?? (o.mode === "virtual" ? ":99" : process.env.DISPLAY ?? ":0");
  let pointerReader;
  const pointer = () => (pointerReader ??= process.platform === "darwin" ? macBackend(apps) : x11Backend(x11Display(), apps)).cursor();
  const rawBackend = o.backend ?? (coreOn ? nativeCoreBackend(apps, { pointer }) : macReal ? macBackend(apps, void 0, hooks) : winReal ? windowsBackend(apps) : x11Backend(x11Display(), apps));
  const gated = rawBackend.gated === true;
  const coreClient = gated ? rawBackend.client : void 0;
  const auditError = (m, e) => {
    if (gated && e instanceof CoreRefusal) return e.code;
    const c = gated ? /^([a-z][a-z0-9_]*): /.exec(m)?.[1] ?? /the desktop core (?:refused|could not say)[^(]*\(([a-z0-9_]+)\)/.exec(m)?.[1] : void 0;
    if (c && (Object.hasOwn(CORE_REASONS, c) || c === "no_result")) return c;
    const engine = gated && [SyntaxError, RangeError, TypeError, ReferenceError, URIError, EvalError].some((k) => e instanceof k);
    return engine ? `internal error (${e.constructor.name})` : m.slice(0, 300);
  };
  const byElement = (a) => gated && !!rawBackend.axAct && (a.action === "set_value" || a.action === "type") && (typeof a.ref === "string" && !!a.ref || !!a._hit);
  const unknownOutcome = (m) => /^(uncertain|no_result): /.exec(m)?.[1] ?? /^([a-z0-9_]+): the outcome is UNKNOWN/.exec(m)?.[1] ?? null;
  const noPictures = () => !!coreClient?.noShots();
  const noPictureNote = () => {
    const n = coreClient?.noShots();
    if (!n || n.said) return "";
    n.said = true;
    return ` \u2014 done, but no screenshot: ${n.words} \u2014 this core takes no screenshots (${n.code}): results carry no picture; scan to see the state`;
  };
  const coreFields = (cap) => coreClient ? { ...cap?.sent ?? {}, ...coreClient.hello?.capture_on === true ? { capture: "on" } : {} } : {};
  const loggedKey = (t) => {
    if (!gated) return t;
    try {
      const k = coreKeys(String(t ?? ""));
      return k.some(isPrintableKey) ? "char" : String(t);
    } catch {
      return void 0;
    }
  };
  policy = createPermissionPolicy({ active: macReal || !!o.permissionProbe, unattended, home: o.home, probe: o.permissionProbe ?? (macReal ? macProbe() : void 0), host: o.hostApp ?? detectHostApp() });
  const backend = policy.wrap(rawBackend);
  const maxW = o.maxWidth ?? Number(process.env.NEXUS_BROWSER_DESKTOP_MAX_WIDTH ?? 1280);
  const stopFile = path2.join(o.home, "DESKTOP_STOP");
  const envStop = process.env.NEXUS_DESKTOP_STOP_FILE;
  const sharedStop = o.sharedStopFile ?? (envStop === "home" ? stopFile : envStop || defaultSharedStop());
  const stopFiles = [.../* @__PURE__ */ new Set([stopFile, sharedStop])];
  const stopActive = () => stopFiles.some((f) => stopFileActive(f));
  const writeStop = (txt) => {
    for (const f of stopFiles) {
      try {
        fs2.mkdirSync(path2.dirname(f), { recursive: true });
        fs2.writeFileSync(f, txt);
      } catch {
      }
    }
  };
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
  const settleCfg = settleConfig(process.env);
  const legacyHash = /^legacy$/i.test(process.env.NEXUS_DESKTOP_HASH ?? "");
  const hashSkipTop = Number(process.env.NEXUS_DESKTOP_HASH_SKIP_TOP ?? (backend.name.startsWith("macos") ? 40 : 0)) || 0;
  const hashPts = (g, r) => {
    if (r) {
      const c = (v, hi) => Math.max(0, Math.min(hi, Math.round(v * g.f)));
      return [c(r[0], g.w), c(r[1], g.h), c(r[2], g.w), c(r[3], g.h)];
    }
    return hashSkipTop > 0 ? [0, hashSkipTop, g.w, g.h] : void 0;
  };
  async function screenHash(r, forSettle = false) {
    const g = geo ?? await geometry();
    const pts = hashPts(g, r);
    if (backend.hash && !legacyHash) return backend.hash(pts, forSettle ? { maxPts: [640, 400] } : void 0);
    return createHash("md5").update(await backend.capture(64, 40, pts)).digest("hex");
  }
  const settleIO = { hash: () => screenHash(), sleep, now: () => Date.now() };
  const roiOn = process.env.NEXUS_DESKTOP_SETTLE_ROI !== "0";
  const clipBox = (b, g) => {
    const x1 = Math.max(0, b[0]), y1 = Math.max(0, b[1]), x2 = Math.min(g.w, b[2]), y2 = Math.min(g.h, b[3]);
    return x2 - x1 >= 8 && y2 - y1 >= 8 ? [x1, y1, x2, y2] : null;
  };
  const unionBox = (a, b) => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
  const sameBox = (a, b) => a === b || !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 2);
  let frameCache = null;
  async function roiNow(g, point, cached = false) {
    if (!roiOn) return null;
    let frame = null;
    if (cached && frameCache && Date.now() - frameCache.at < 3e3) frame = frameCache.frame;
    else {
      try {
        frame = backend.frontFrame ? await backend.frontFrame() : null;
      } catch {
      }
      frameCache = { frame, at: Date.now() };
    }
    const near = point ? [point.x - 200 * g.f, point.y - 200 * g.f, point.x + 200 * g.f, point.y + 200 * g.f] : null;
    const u = clipBox(unionBox(frame ? clipBox(frame, g) : null, near ? clipBox(near, g) : null) ?? [0, 0, 0, 0], g);
    return u && (u[2] - u[0]) * (u[3] - u[1]) < 0.9 * g.w * g.h ? u : null;
  }
  const boxPx = (b, g) => b ? [b[0] / g.f, b[1] / g.f, b[2] / g.f, b[3] / g.f] : void 0;
  async function changeSig() {
    if (legacyHash || !backend.hash) {
      const [front2, png] = await Promise.all([
        (backend.state ? backend.state({ full: false, timeoutMs: 2e3 }).then((st) => `${st.app}|${st.window}`) : backend.frontApp ? backend.frontApp() : Promise.resolve("")).catch(() => ""),
        screenHash().catch(() => "")
      ]);
      return `${front2}#${png}`;
    }
    const [front, h] = await Promise.all([backend.frontSig ? backend.frontSig().catch(() => "") : Promise.resolve(""), screenHash().catch(() => "")]);
    return `${front}#${h}`;
  }
  function audit(entry) {
    try {
      fs2.mkdirSync(o.home, { recursive: true });
      fs2.appendFileSync(logFile, JSON.stringify({ ts: (/* @__PURE__ */ new Date()).toISOString(), mode: o.mode, ...entry }) + "\n");
    } catch {
    }
  }
  const runaway = new RunawayGuard({ file: path2.join(path2.dirname(sharedStop), "DESKTOP_RUNAWAY"), now: o.now, log: (row) => audit(row) });
  const maxScriptWindows = Math.max(1, Number(process.env.NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS) || 3);
  let winSnap = null, mutCount = 0, lastRunCreators = 0, lastCreatorAt = 0, lastObsAt = 0;
  let obsError = "";
  let winBad = /* @__PURE__ */ new Set();
  async function readWindows() {
    try {
      const text = String(await backend.windows());
      const probs = windowListProblems(text);
      obsError = "";
      return { rows: parseWindowRows(text), bad: new Map(probs.map((p) => [p.app, p.message])), text };
    } catch (e) {
      obsError = String(e?.message ?? e).slice(0, 300);
      return null;
    }
  }
  const withoutApps = (rows, skip) => skip.size ? rows.filter((r) => !skip.has(r.app)) : rows;
  async function runawayAfter(a) {
    if (READ_ONLY_ACTIONS.test(a.action) || /^(ack_runaway|cleanup|lease|stats|info|macro|app|bus|osa|macshortcut)$/.test(a.action)) return null;
    mutCount++;
    const creators = a.action === "run" ? lastRunCreators : createsWindow(a).length;
    if (!(creators > 0 || a.action === "launch" || mutCount % 8 === 0 && Date.now() - lastObsAt > 2e3 || Date.now() - lastCreatorAt < 4e3)) return null;
    lastObsAt = Date.now();
    if (!winSnap) return null;
    const caused = creators > 0 || a.action === "launch";
    let now = null, fresh = [], nowBad = /* @__PURE__ */ new Set();
    const cmp = (r) => {
      nowBad = new Set(r.bad.keys());
      const skip = /* @__PURE__ */ new Set([...winBad, ...nowBad]);
      return newWindows(withoutApps(winSnap, skip), withoutApps(r.rows, skip));
    };
    for (let i = 0; i < (caused ? 6 : 1); i++) {
      if (caused) await sleep(i === 0 ? 150 : 200);
      const r = await readWindows();
      if (!r) return null;
      now = r.rows;
      fresh = cmp(r);
      if (fresh.length) {
        if (caused) {
          await sleep(200);
          const r2 = await readWindows();
          if (r2) {
            now = r2.rows;
            fresh = cmp(r2);
          }
        }
        break;
      }
    }
    if (!now) return null;
    winSnap = now;
    winBad = nowBad;
    if (caused) lastCreatorAt = Date.now();
    if (!fresh.length) return null;
    for (const w of fresh) {
      audit({ action: caused ? "window_created" : "window_appeared", ok: true, app: w.app, title: w.title, id: w.id, by: a.action });
      if (caused) appendLedger(o.home, { ts: (/* @__PURE__ */ new Date()).toISOString(), app: w.app, title: w.title, ...w.id ? { id: w.id } : {}, action: String(a.action) });
    }
    return runaway.noteNewWindows(fresh.length, `${fresh[fresh.length - 1].app || "?"} ${JSON.stringify(fresh[fresh.length - 1].title)}`);
  }
  async function cleanupOp(a) {
    const op = a.op ?? "list";
    const text = (t) => ({ type: "text", text: t });
    if (op === "register") {
      if (!a.app || !a.title) throw new Error("cleanup register needs app and title (a window this caller opened itself and wants closed by cleanup)");
      appendLedger(o.home, { ts: (/* @__PURE__ */ new Date()).toISOString(), app: String(a.app), title: String(a.title), action: "register" });
      audit({ action: "window_created", ok: true, app: a.app, title: a.title, by: "register" });
      return { content: [text(`registered ${a.app} ${JSON.stringify(a.title)} in the cleanup ledger`)] };
    }
    const ledger = readLedger(o.home);
    const wanted = new Set(ledger.filter((r) => !r.closed && r.app).map((r) => r.app));
    const unverifiable = (r) => {
      if (!r) return `the window list is not available (${obsError || "this backend cannot list windows"})`;
      const blind = [...wanted].filter((a2) => r.bad.has(a2));
      return blind.length ? `the windows of ${blind.map((a2) => JSON.stringify(a2)).join(", ")} could not be read (${describeWindowProblems(blind.map((a2) => ({ app: a2, message: r.bad.get(a2) ?? "" })))})` : null;
    };
    const first = await readWindows();
    const why1 = unverifiable(first);
    if (why1 || !first) throw new Error(`cleanup: cannot verify which windows are open \u2014 ${why1}. NOTHING was closed and nothing was marked closed; this is NOT "nothing is open". Run nexus-desktop windows to see the answer.`);
    const now = first.rows;
    const open = openLedgerRows(ledger, now);
    if (op === "list") return { content: [text(open.length ? `${open.length} window(s) this server opened are still open (ledger ${path2.join(o.home, "created-windows.jsonl")}):
${open.map((x) => `${x.win.id ?? "-"}	${x.win.app || "?"}	${JSON.stringify(x.win.title)}	${x.row.ts} (${x.row.action})`).join("\n")}
close exactly these with {action:"cleanup", op:"close"} or nexus-desktop cleanup --close` : "no window this server opened is still open (the window list was read for every app in the ledger)")] };
    if (op !== "close") throw new Error("cleanup op: list | close | register");
    if (!backend.closeWindow) throw new Error("cleanup close: this backend cannot close windows by itself");
    await guard();
    const done = [], failed = [];
    for (const x of open) {
      try {
        await backend.closeWindow({ id: x.win.id, app: x.win.app, title: x.win.title });
        done.push(`${x.win.app || "?"} ${JSON.stringify(x.win.title)}`);
      } catch (e) {
        failed.push(`${x.win.app || "?"} ${JSON.stringify(x.win.title)}: ${String(e?.message ?? e).slice(0, 120)}`);
      }
    }
    await sleep(500);
    const after = await readWindows();
    const why2 = open.length ? unverifiable(after) : null;
    if (why2 || !after && open.length) {
      for (const t of done) audit({ action: "window_close_attempted_unverified", ok: false, window: t });
      return { content: [text(`tried to close ${open.length} window(s) this server opened${done.length ? ` (${done.join("; ")})` : ""}${failed.length ? `; failed: ${failed.join("; ")}` : ""}, but the window list cannot be read afterwards \u2014 ${why2 ?? "not available"} \u2014 so it is NOT VERIFIED that they are closed and the ledger was left as it was. Check the apps by hand.`)], isError: true };
    }
    const still = new Set(openLedgerRows(ledger, after?.rows ?? []).map((x) => x.row));
    const stamp = (/* @__PURE__ */ new Date()).toISOString();
    for (const x of open) if (!still.has(x.row)) x.row.closed = stamp;
    writeLedger(o.home, ledger);
    for (const t of done) audit({ action: "window_closed_by_cleanup", ok: true, window: t });
    return { content: [text(`closed ${open.length - still.size} of ${open.length} window(s) this server opened (never saving; never any other window)${done.length ? `:
${done.join("\n")}` : ""}${still.size ? `
${still.size} still open (a save sheet may need a person): ${failed.join("; ") || "listed by cleanup list"}` : ""}`)], ...still.size ? { isError: true } : {} };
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
  const errClass = (m) => /^no_target: /.test(m) ? "no_target" : /^not_front: /.test(m) ? "not_front" : /^stale: /.test(m) ? "stale" : /^covered: /.test(m) ? "covered" : /^no_element_return: /.test(m) ? "no_element_return" : /FAILSAFE/.test(m) ? "failsafe" : /^runaway guard/.test(m) ? "runaway" : /refused: .*(front window|front-window)|does not match expect_front/.test(m) ? "front_guard" : /STOPPED/.test(m) ? "stopped" : /Unattended mode never shows/.test(m) ? "permission_refused" : /permission dialog is open/.test(m) ? "dialog_open" : /did not come to the front|front app is still/.test(m) ? "focus_failed" : /permission|Accessibility|Screen Recording/i.test(m) ? "permission" : /pointer was moved/.test(m) ? "cursor_moved" : /input was ignored/.test(m) ? "input_ignored" : /allow-list/.test(m) ? "allow_list" : /outside the|coordinate must|region must/.test(m) ? "coordinate" : /secure desktop|locked or disconnected|UIPI|session is (locked|disconnected)|workstation is locked/i.test(m) ? "blocked" : /timed? ?out|ETIMEDOUT|SIGTERM/i.test(m) ? "timeout" : /cliclick|type encoding/i.test(m) ? "backend" : "other";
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
    const by = /* @__PURE__ */ Object.create(null);
    const classes = /* @__PURE__ */ Object.create(null);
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
  async function guard(readOnly = false) {
    if (!readOnly && (await perms()).accessibility === false) throw new Error("macOS permission missing: Accessibility is not granted to the app running this agent (System Preferences \u2192 Security & Privacy \u2192 Privacy \u2192 Accessibility), so clicks and keys would be silently ignored. Restart that app after granting.");
    if (stopLatched) {
      if (!stopActive() && !stopVanishLogged) {
        stopVanishLogged = true;
        audit({ action: "stop_file_removed_while_latched", ok: false, err_class: "stopped" });
      }
      throw new Error(STOP_MSG(stopLatched));
    }
    if (stopActive()) {
      stopLatched = `stop file present (${stopFiles.filter((f) => fs2.existsSync(f)).join(", ")})`;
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
          writeStop(`failsafe tripped ${(/* @__PURE__ */ new Date()).toISOString()} (cursor parked at the ${fc} failsafe spot)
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
        st = parseLine(substitute(line, vars, i + 1), i + 1, { core: gated });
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
      else if ((st.kind === "wait_until" || st.kind === "if") && (st.cond.kind === "window" || st.cond.kind === "no_window")) out.push({ action: "windows", args: {} });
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
      core: gated,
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
      a.script.split("\n").forEach((l, i) => parseLine(l.replace(/\$\{[A-Za-z_]\w*\}/g, "0"), i + 1, { core: gated }));
      fs2.mkdirSync(macroDir, { recursive: true });
      fs2.writeFileSync(macroPath(a.name), JSON.stringify({ name: a.name, description: a.description ?? "", script: a.script, saved_at: (/* @__PURE__ */ new Date()).toISOString() }, null, 1));
      return { content: [text(`saved macro ${a.name} (${a.script.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).length} steps) \u2014 run with {action:"run", macro:"${a.name}", vars:{\u2026}}`)] };
    }
    throw new Error(`macro op ${op}: list | show | save | delete | validate`);
  }
  let callerScan = null;
  let reads = 0, lastReadApp = "", lastReadWhere = "";
  let callerRead = 0;
  let newest = null, privateAt = 0, verbsAt = 0;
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
    if (!callerScan) callerScan = restore(axScanFile);
    return callerScan;
  };
  const AX_ONLY = "scan/grab/press/set_value read the macOS Accessibility tree \u2014 not available here (X11: AT-SPI not wired yet). Inside a Parallels Windows guest the guest's controls are invisible to macOS: use screenshot/zoom + keyboard/macros there.";
  const refOf = (el, i) => el.ref ?? `e${i + 1}`;
  const interactive = (el) => AX_INTERACTIVE.has(el.r.startsWith("AX") ? el.r : `AX${el.r}`);
  const cutNote = (el) => el.vc ? `value cut at ${[...el.v].length} of ${el.vc} characters` : "";
  const refEl = (ref) => {
    if (!ensureScan()) throw new Error('no scan yet \u2014 run {action:"scan"} first (refs come from the most recent scan)');
    if (gated && reads !== callerRead) throw new CoreRefusal(CORE_STALE_REF, "stale");
    const m = /^e(\d+)$/.exec(String(ref ?? ""));
    const el = m ? callerScan.els.find((x, i) => refOf(x, i) === `e${Number(m[1])}`) : void 0;
    if (!el) throw new Error(`unknown ref "${ref}" (last scan has e1\u2013e${callerScan.els.length})`);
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
    return `${refOf(el, i)}	${el.r.replace(/^AX/, "")}${el.sr ? `/${el.sr.replace(/^AX/, "")}` : ""}${el.st ? ` ${el.st.join(" ")}` : ""}	${label ? JSON.stringify(label.slice(0, 80)) : "-"}	@[${cx},${cy}] ${Math.round(el.w / g.f)}\xD7${Math.round(el.h / g.f)}${el.v && el.v !== label ? `	value=${JSON.stringify(el.v.slice(0, 60))}` : ""}${el.vc ? `	(${cutNote(el)})` : ""}${el.e || el.st ? "" : "	(disabled)"}${el.f && !el.st?.includes("focused") ? "	(focused)" : ""}`;
  };
  const pxRect = (x, y, w, h, f) => [x, y, w, h].every((v) => typeof v === "number" && Number.isFinite(v)) ? { x: Math.round(x / f), y: Math.round(y / f), w: Math.round(w / f), h: Math.round(h / f) } : { x: 0, y: 0, w: 0, h: 0 };
  async function verbWindows(g) {
    if (!backend.state) return { rows: [], front: { app: backend.frontApp ? await backend.frontApp().catch(() => "") : "", window: "" }, note: `this backend cannot list windows (${backend.name})` };
    const st = await backend.state({ full: true, timeoutMs: 8e3 });
    const frames = /* @__PURE__ */ new Map();
    if (st.windows.some((w) => typeof w.w !== "number")) {
      const txt = String(await backend.windows().catch(() => ""));
      for (const line of txt.split("\n")) {
        const c = line.split("	");
        const m = /^(-?\d+),(-?\d+) (\d+)x(\d+)$/.exec(c[2] ?? "");
        if (c[0] && m) frames.set(c[0], [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]);
      }
    }
    let focusedSeen = false;
    const rows = st.windows.slice(0, 60).map((w) => {
      const fr = w.id ? frames.get(w.id) : void 0;
      const r = fr ? pxRect(fr[0], fr[1], fr[2], fr[3], g.f) : pxRect(w.x, w.y, w.w, w.h, g.f);
      const focused = !focusedSeen && w.app === st.app && w.title === st.window;
      if (focused) focusedSeen = true;
      return { ...w.id ? { id: w.id } : {}, ...w.pid ? { pid: w.pid } : {}, app: w.app, title: w.title, ...r, focused, ...w.min ? { min: true } : {}, ...isDialogWin(w) ? { dialog: true } : {} };
    });
    return { rows, front: { app: st.app, window: st.window }, ...st.frontId ?? rows.find((r) => r.focused)?.id ? { frontId: String(st.frontId ?? rows.find((r) => r.focused)?.id) } : {}, ...st.windows_error ? { note: `window list incomplete: ${st.windows_error}` } : {} };
  }
  const secure = (el) => /SecureTextField/.test(`${el.r} ${el.sr ?? ""}`);
  const preflightOn = () => preflightEnabled(process.env, o.preflight);
  const ownerOf = (x) => ({ id: String(x.id), ...tagId(idKindFor(backend.name, "state"), String(x.id)) ? { ident: tagId(idKindFor(backend.name, "state"), String(x.id)) } : {}, ...x.pid ? { pid: x.pid } : {}, app: x.app, th: titleHash(x.title), x: x.x, y: x.y, w: x.w, h: x.h });
  async function scanOwner(g, app, windowTitle, wid) {
    if (!preflightOn()) return { owner: null, why: "the preflight is off (NEXUS_DESKTOP_PREFLIGHT=off)" };
    if (!backend.windowStack) return { owner: null, why: `this backend cannot read the window stack (${backend.name})` };
    try {
      const stack = stackToPx(await backend.windowStack(), g.f);
      const own2 = pickOwner(wid ? stack.filter((w) => w.id === wid) : stack, app, windowTitle);
      return own2 ? { owner: { ...own2, ident: tagId(idKindFor(backend.name, "stack"), own2.id) } } : { owner: null, why: `no window of ${JSON.stringify(app)} was in the window stack at scan time` };
    } catch (e) {
      return { owner: null, why: `the window stack could not be read at scan time: ${String(e?.message ?? e).slice(0, 80)}` };
    }
  }
  const PREFLIGHT_ACTIONS = /^(left_click|right_click|middle_click|double_click|triple_click|mouse_move|scroll|left_click_drag)$/;
  async function preflightGate(a, g) {
    const b = a._bind;
    if (!b || !PREFLIGHT_ACTIONS.test(a.action)) return;
    const slot = a._pre ??= {};
    const t0 = Date.now();
    const notes = /^x11/i.test(backend.name) ? ["windows without a name are not in the stack"] : /^windows/i.test(backend.name) ? ["only windows with a title are in the stack"] : [];
    if (!preflightOn()) {
      slot.out = notChecked("the preflight is off (NEXUS_DESKTOP_PREFLIGHT=off)");
      return;
    }
    if (!b.win) {
      slot.out = notChecked(b.why ?? "the scan did not identify the window that owns this address");
      return;
    }
    if (!backend.windowStack) {
      slot.out = notChecked(`this backend cannot read the window stack (${backend.name})`);
      return;
    }
    let stack;
    try {
      stack = await backend.windowStack({ pidFor: [b.win.id] });
    } catch (e) {
      slot.out = notChecked(`the window stack could not be read: ${String(e?.message ?? e).slice(0, 80)}`, Date.now() - t0);
      return;
    }
    const px = stackToPx(stack, g.f);
    const cpx = stackCtxToPx(stack.ctx, g.f);
    let r = evaluatePreflight(b, px, Date.now() - t0, void 0, notes, cpx);
    if (r.refusal?.startsWith("covered: another window") && backend.state) {
      try {
        const st = await backend.state({ full: false, timeoutMs: 2e3 });
        const by = new Map(st.windows.filter((w) => w.id).map((w) => [String(w.id), w.app && w.app !== "?" ? w.app : w.title]));
        r = evaluatePreflight(b, px, Date.now() - t0, (id) => by.get(id) ?? "", notes, cpx);
      } catch {
      }
    }
    slot.out = r.out;
    if (r.refusal) {
      slot.refusal = r.refusal;
      throw new Error(r.refusal);
    }
  }
  const verbRow = (el, i, g) => {
    const [cx, cy] = centerPx(el, g);
    const sec = secure(el);
    return {
      ref: refOf(el, i),
      ...el.vc ? { value_note: cutNote(el) } : {},
      role: el.r.replace(/^AX/, ""),
      ...el.sr ? { sub: el.sr.replace(/^AX/, "") } : {},
      name: (el.t || el.d || "").slice(0, 80),
      ...el.v && el.v !== (el.t || el.d) ? { value: sec ? "(hidden: secure field)" : el.v.slice(0, 80) } : {},
      cx,
      cy,
      w: Math.round(el.w / g.f),
      h: Math.round(el.h / g.f),
      ...el.st ? { states: el.st } : {},
      ...el.e ? {} : { disabled: true },
      ...el.f ? { focused: true } : {},
      interactive: interactive(el)
    };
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
  let elementSeen = null;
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
  async function frontReadings() {
    let app = "", title = "", stateId;
    try {
      const windowReadable = !backend.state ? false : await policy.known([AX, autoReq(SYSTEM_EVENTS)]);
      if (backend.state && windowReadable) {
        const st = await backend.state({ full: false, timeoutMs: 4e3 });
        app = st.app;
        title = st.window;
        stateId = st.frontId;
      } else if (backend.frontApp) app = String(await backend.frontApp() ?? "").trim();
      else return { why: `this backend cannot read the front window (${backend.name})` };
    } catch (e) {
      return { why: String(e?.message ?? e).split("\n")[0].slice(0, 120) };
    }
    if (!app) return { why: "no front application was reported" };
    return { app, title, ...stateId ? { stateId } : {} };
  }
  async function frontWindowNow() {
    const rd = await frontReadings();
    if ("why" in rd) return rd;
    const { app } = rd;
    let { title } = rd;
    let id;
    let pid;
    const fromState = () => tagId(idKindFor(backend.name, "state"), rd.stateId);
    const fromStack = async () => {
      if (!backend.windowStack) return;
      try {
        const raw = await backend.windowStack();
        const c = raw.ctx;
        const g = geo ?? await geometry();
        const w = pickFront(stackToPx(raw, g.f), { ...c?.frontPid !== void 0 ? { pid: c.frontPid } : {}, app: c?.frontApp || app, ...title ? { title } : {} });
        if (w) {
          id = tagId(idKindFor(backend.name, "stack"), w.id);
          pid = w.pid;
          if (!title && w.title) title = w.title;
        }
      } catch {
      }
    };
    if (/^macos/i.test(backend.name)) {
      await fromStack();
      id ??= fromState();
    } else {
      id = fromState();
      if (!id) await fromStack();
    }
    return { app, title, ...id ? { id } : {}, ...pid !== void 0 ? { pid } : {} };
  }
  async function frontReport() {
    const tid = (t) => ({ title_len: (t ?? "").length, title_hash: titleHash(t ?? "") });
    const rd = await frontReadings();
    const out = { backend: backend.name, id_kinds: { stack: idKindFor(backend.name, "stack"), state: idKindFor(backend.name, "state") } };
    if ("why" in rd) {
      out.front = { read: `unreadable: ${rd.why}` };
    } else {
      out.front = { read: "ok", app: rd.app, ...tid(rd.title) };
      out.state_source = { id: tagId(idKindFor(backend.name, "state"), rd.stateId) ?? null, note: rd.stateId ? "state() reported a window id" : "state() reported no window id" + (/^macos/i.test(backend.name) ? " (System Events names no ids on macOS: expected)" : "") };
    }
    if (!backend.windowStack) out.stack_source = { read: `this backend cannot read the window stack (${backend.name})` };
    else {
      try {
        const first = await backend.windowStack();
        const stack = /^x11/i.test(backend.name) ? await backend.windowStack({ pidFor: first.slice(0, 40).map((w) => w.id) }) : first;
        const c = stack.ctx;
        const app = "why" in rd ? "" : rd.app;
        const frontRaw = "why" in rd ? void 0 : rd.stateId;
        const frontPid = c?.frontPid ?? (frontRaw ? stack.find((w) => w.id === frontRaw)?.pid : void 0);
        const who = { ...frontPid !== void 0 ? { pid: frontPid } : {}, app: c?.frontApp || app };
        const g = geo ?? await geometry();
        const ex = who.pid !== void 0 || who.app ? explainFront(stackToPx(stack, g.f), { ...who, ...!("why" in rd) && rd.title ? { title: rd.title } : {} }) : null;
        const pick = ex?.pick ? stack.find((w) => w.id === ex.pick.id) ?? null : null;
        const skippedIds = new Map((ex?.skipped ?? []).map((k) => [k.win.id, k.why]));
        const mine = stack.filter((w) => (w.pid !== void 0 && who.pid !== void 0 ? w.pid === who.pid : !!who.app && appMatches(w.app, who.app)) || !!frontRaw && w.id === frontRaw);
        out.stack_source = {
          read: "ok",
          windows_in_stack: stack.length,
          context: { displays: c?.displays?.length ?? null, front_pid: frontPid ?? null, front_app: c?.frontApp ?? null },
          picked_id: pick ? tagId(idKindFor(backend.name, "stack"), pick.id) : null,
          windows_of_front_application: mine.slice(0, 40).map((w) => ({ id: tagId(idKindFor(backend.name, "stack"), w.id), layer: w.layer ?? null, size: [Math.round(w.w), Math.round(w.h)], at: [Math.round(w.x), Math.round(w.y)], ...w.min ? { minimised: true } : {}, ...tid(w.title), picked: !!pick && pick.id === w.id, ...skippedIds.has(w.id) ? { skipped: skippedIds.get(w.id) } : {} })),
          pick_why: ex?.why ?? "none",
          thresholds: { tiny_px: MIN_ORDINARY_PX, document_px: [MIN_DOCUMENT_W, MIN_DOCUMENT_H], unit: "screenshot pixels" }
        };
        if (mine.length > 40) out.stack_source.more = mine.length - 40;
      } catch (e) {
        out.stack_source = { read: `failed: ${String(e?.message ?? e).split("\n")[0].slice(0, 120)}` };
      }
    }
    const now = await frontWindowNow();
    out.resolved = "why" in now ? { why: now.why } : { app: now.app, id: now.id ?? null, ...tid(now.title) };
    return out;
  }
  async function shotWithFront() {
    const [sh, front] = await Promise.all([shot(), typeGuardOn ? frontSignature().catch(() => null) : Promise.resolve(null)]);
    if (front) shotFront = front;
    return { s: sh, front };
  }
  const keyNeedsGuard = (combo) => typeof combo === "string" && combo.trim().split(/\s+/).some((k) => !/^(?:(?:cmd|command|ctrl|control|alt|option|opt|super|win|meta)\+)/i.test(k) && !/^(?:cmd|command|super|win|meta)$/i.test(k));
  async function frontGuard(a) {
    if (!typeGuardOn) return;
    const needs = a.action === "key" ? keyNeedsGuard(a.text) : /^(type|fill_field|set_value)$/.test(a.action);
    if (!needs) return;
    const what = a.action === "fill_field" ? "fill" : a.action;
    const want = typeof a.expect_front === "string" && a.expect_front ? { re: a.expect_front } : null;
    const named = [typeof a.app === "string" && a.app ? a.app : "", typeof a.window === "string" && a.window ? a.window : ""].filter(Boolean);
    if (!want && !named.length && a.allow_front_change === true) return;
    if (!want && !named.length && byElement(a)) return;
    if (!want && !named.length && a._element) return;
    if (!want && !named.length && a._in_script && a._focus_set && a.action !== "set_value") return;
    let cur = await frontSignature();
    const say = (why) => new Error(`${what} refused: ${why}. The front window is "${cur ?? "unknown (this backend cannot read it)"}"; nothing was sent. Take a screenshot (it records the front window), focus the target (focus_window), or pass expect_front=<regex> / app / window (+ focus_first:true) or allow_front_change:true.`);
    if (want) {
      let re;
      try {
        re = new RegExp(want.re, "i");
      } catch {
        throw new Error(`expect_front is not a valid regex: ${want.re}`);
      }
      if (!cur || !re.test(cur)) throw say(`it does not match expect_front /${want.re}/`);
      return;
    }
    if (named.length) {
      const ok = () => !!cur && named.every((n) => cur.toLowerCase().includes(n.toLowerCase()));
      if (!ok() && a.focus_first === true) {
        try {
          await backend.focus(a.app ?? a.window, a.app && a.window ? { title: a.window } : void 0);
        } catch (e) {
          throw say(`could not focus ${named.join(" / ")}: ${String(e?.message ?? e).slice(0, 120)}`);
        }
        await sleep(150);
        cur = await frontSignature();
      }
      if (!ok()) throw say(`${named.map((n) => `"${n}"`).join(" / ")} is not the front window`);
      return;
    }
    if (a.action === "set_value") {
      const app = lastReadApp || ensureScan()?.app;
      if (a.allow_front_change !== true && cur && app && !cur.toLowerCase().includes(app.toLowerCase())) throw say(`the element comes from a scan of ${app}, which is not in front`);
      return;
    }
    if (a.allow_front_change === true || !cur) return;
    if (a._in_script && a._focus_set) return;
    const elem = elementSeen && !a._in_script ? new Error(`${what} refused: the last element action brought no window to the front. First call focus_window app: ${JSON.stringify(elementSeen.app)}${elementSeen.title ? ` title: ${JSON.stringify(elementSeen.title.slice(0, 60))}` : ""}, then send this again. The front window is "${cur}"; nothing was sent.`) : null;
    if (!shotFront) throw elem ?? say("no front-window reference exists in this process yet, so the keys could land in any application");
    if (cur !== shotFront) throw elem ?? say(`the front window changed since your last screenshot (was "${shotFront}")`);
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
        let raw = await backend.state({ full });
        if (full) W.lastFullAt = Date.now();
        if (typeof raw.ms === "number") {
          W.innerMs.push(raw.ms);
          if (W.innerMs.length > 100) W.innerMs.shift();
        }
        if (raw.windows_error) {
          W.errors++;
          W.lastError = `window list unreadable \u2014 ${raw.windows_error}`.slice(0, 200);
          const keep = hostState?.windows ?? [];
          raw = { ...raw, windows: raw.partial ? keep.filter((w) => w.app === raw.app) : keep };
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
      return { content: [text(`watching (every ${W.intervalMs} ms${W.paths.length ? `, folders: ${W.paths.join(", ")}` : ""}; guest ${W.guest}) \u2014 baseline ${hostState ? `${hostState.windows_error ? `window list UNREADABLE (${hostState.windows_error.slice(0, 120)}), no window events` : `${hostState.windows.length} windows`}, front ${hostState.app}` : "n/a (no state on this backend)"}. New events now ride on every desktop result; watch {op:"events"} lists them; log ${eventsFile}`)] };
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
      if (hs.windows_error) L.push(`windows: UNREADABLE \u2014 ${hs.windows_error}. This is NOT "no windows"; {action:"windows"} reads the list through the Accessibility API.`);
      else L.push(`windows (${hs.windows.length}${hs.windows.length > lim ? `, first ${lim}` : ""}):`, ...hs.windows.slice(0, lim).map(winLine));
    }
    try {
      const bl = backend.blocked ? await backend.blocked() : null;
      if (bl) L.push(`BLOCKED: ${bl.note} (${bl.kind}) \u2014 input and capture fail until a person clears it; the tool never tries to get past it`);
    } catch {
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
    L.push(`safety: failsafe ${fc ?? "off"}${stopLatched ? ` \u2014 STOPPED by the user (${stopLatched}); do not act, report to the user` : stopActive() ? " \u2014 STOPPED by the user; do not act, report to the user" : ""}`);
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
      for (const m of p.macros ?? []) m.script.split("\n").forEach((l, i) => parseLine(l.replace(/\$\{([A-Za-z_]\w*)\}/g, (_x, k) => m.vars?.[k] ?? "0"), i + 1, { core: gated }));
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
      if (windowListProblems(w).length) return false;
      return !w.toLowerCase().split("\n").some((l) => l.toLowerCase().startsWith(want.toLowerCase()));
    } catch {
      return false;
    }
  }
  async function findElement(c, at = {}) {
    if (!backend.axScan) throw new Error(AX_ONLY);
    const want = c.label.toLowerCase(), role = c.role?.toLowerCase().replace(/^ax/, "");
    let cut = "";
    const read = async (q2, where, sheetOf) => {
      privateAt = ++reads;
      let tree = await backend.axScan({ ...q2, max: 250, depth: 12, budget_ms: 6e3 });
      if (gated && tree.truncated) {
        privateAt = ++reads;
        tree = { ...tree, ...await backend.axScan({ ...tree.coreId ? { id: tree.coreId } : q2, max: 2e3, depth: 12, budget_ms: 6e3 }) };
        if (tree.truncated || tree.els.length >= 2e3) cut = `the element tree of the window ${JSON.stringify(String(tree.window).replace(/[\u0000-\u001f]+/g, " ").slice(0, 60))} of ${JSON.stringify(tree.app.slice(0, 40))} was cut at ${tree.els.length} rows`;
      }
      const mine = { ...tree, ...where ? { where } : {}, ...sheetOf ? { sheetOf } : {}, by: "private" };
      lastReadApp = tree.app;
      lastReadWhere = mine.where ?? "";
      newest = mine;
      if (!gated) {
        callerScan = { ...tree, at: Date.now() };
        persist(axScanFile, callerScan);
      }
      return mine;
    };
    const sheetPart = (els) => {
      const heads = els.flatMap((el, i) => el.r === "Sheet" ? [i] : []);
      if (heads.length !== 1) return null;
      const h = heads[0], s = els[h];
      const under = s.cid ? els.flatMap((el, i) => el.cid?.startsWith(`${s.cid}.`) ? [i] : []) : [];
      const part = /* @__PURE__ */ new Set([h, ...under]);
      return under.length && part.size < els.length ? part : null;
    };
    const search = (tree) => {
      const cand = tree.els.map((el, i) => ({ el, i })).filter(({ el }) => (role ? `${el.r} ${el.sr ?? ""}`.toLowerCase().replace(/ax/g, "").includes(role) : true) && (el.w > 0 || el.h > 0 || !role));
      const text = (el) => [el.t, el.d].map((x) => (x ?? "").toLowerCase());
      const part = gated ? sheetPart(tree.els) : null;
      const rows = part ? [...cand.filter((x) => part.has(x.i)), ...cand.filter((x) => !part.has(x.i))] : cand;
      const whole = rows.find(({ el }) => text(el).includes(want)), hit = whole ?? rows.find(({ el }) => text(el).some((x) => x && x.includes(want)));
      if (!hit) return null;
      const of2 = () => `the window ${JSON.stringify(String(tree.window).replace(/[\u0000-\u001f]+/g, " ").slice(0, 60))} of ${JSON.stringify(String(tree.app).slice(0, 40))}`;
      const where = part?.has(hit.i) && !tree.sheetOf ? `the sheet of ${tree.where?.replace(", under its sheet", "") ?? of2()}` : null;
      return { ref: refOf(hit.el, hit.i), el: hit.el, read: where ? { ...tree, where, sheetOf: tree.coreId ?? "its window" } : tree, exact: !!whole };
    };
    const pair = gated ? await backend.sheetFor?.(at) ?? null : null;
    const or = (hit) => {
      if (cut && !hit?.exact) throw new Error(`${cut}: no row that was read has exactly that label, and no further row was read; nothing was sent`);
      return hit;
    };
    if (!pair) {
      const tree = await read(at);
      if (at.app && !tree.app.toLowerCase().includes(at.app.toLowerCase())) throw new Error(`the scan asked for ${JSON.stringify(at.app.slice(0, 40))} answered with a window of ${JSON.stringify(tree.app.slice(0, 40))}: nothing was sent`);
      return or(search(tree));
    }
    const of = `the window ${JSON.stringify(pair.under.title.replace(/[\u0000-\u001f]+/g, " ").slice(0, 60))} of ${JSON.stringify(pair.under.app.slice(0, 40))}`;
    const inSheet = () => read({ id: pair.sheet.id }, `the sheet of ${of}`, pair.under.id);
    const first = search(await inSheet());
    if (first?.exact) return first;
    const second = search(await read({ id: pair.under.id }, `${of}, under its sheet`));
    if (second && (second.exact || !first)) return or(second);
    return or(first ? search(await inSheet()) : null);
  }
  async function lookUp(a) {
    const sw = a._target;
    const at = !gated ? {} : sw ? sw.id ? { id: sw.id } : { app: sw.app } : { ...typeof a.app === "string" && a.app ? { app: a.app } : {}, ...typeof a.window === "string" && a.window || typeof a.window === "number" ? { window: a.window } : {} };
    const hit = await findElement({ role: a.role, label: String(a.label) }, at);
    if (!hit && (at.app || at.window !== void 0 || at.id)) throw new Error(`no element with that label in the window of ${JSON.stringify(lastReadApp.slice(0, 40))} that was read${lastReadWhere.includes("under its sheet") ? ", nor in its sheet" : ""}; nothing was sent (scan lists what is there)`);
    if (!hit) throw new Error(`no element ${a.role ? `${a.role} ` : ""}${JSON.stringify(a.label)} in the front window (scan lists what is there)`);
    return hit;
  }
  const inWindow = (a, r) => gated && !a._target && (typeof a.app === "string" && a.app || a.window !== void 0 && a.window !== "") ? ` \u2014 in ${r.where ?? `the window ${JSON.stringify(String(r.window).replace(/[\u0000-\u001f]+/g, " ").slice(0, 60))} of ${JSON.stringify(String(r.app).slice(0, 40))}`}` : "";
  const naming = (e, where) => {
    if (where && e instanceof Error) e.message += where.replace(" \u2014 in ", " (in ") + ")";
    return e;
  };
  const takesText = (el) => /^(AX)?(TextField|TextArea|SearchField|SecureTextField|ComboBox)$/.test(el.r) || /SecureTextField|SearchField/.test(el.sr ?? "") || !!el.st?.includes("editable");
  const handleOf = (found, ref) => found ? { el: found.el, read: found.read } : { el: refEl(String(ref ?? "")), read: callerScan };
  const roleAndName = (el) => `${el.r.replace(/^AX/, "")} ${JSON.stringify((el.t || el.d || "").slice(0, 80))}`;
  async function pressElement(a, el, read) {
    const sw = a._target;
    const win = !gated ? null : sw?.id ? { id: sw.id, app: sw.app } : read.coreId ? { id: read.coreId, app: read.app } : null;
    const gone = async () => !!win && backend.closed(win);
    try {
      const r = await backend.axAct({ app: read.app, window: read.window, path: el.p, act: "press" });
      return { r, closed: r.ok !== false && await gone() };
    } catch (e) {
      if (!(e instanceof CoreRefusal && /^[a-z0-9_]+: the outcome is UNKNOWN/.test(e.message) && await gone())) throw e;
      return { r: { ...el, ok: true, note: "element action" }, closed: true };
    }
  }
  async function writeElement(a) {
    const text = (t) => ({ type: "text", text: t });
    if (!backend.axAct) throw new Error(AX_ONLY);
    if (typeof a.text !== "string") throw new Error("set_value needs text");
    let where = "", found = a._hit ?? null;
    if (!found && !a.ref && a.label) {
      found = await lookUp(a);
      where = inWindow(a, found.read);
      if (!gated) a = { ...a, ref: found.ref };
    }
    const { el, read } = handleOf(found, a.ref);
    const name = found && gated ? roleAndName(el) : String(a.ref);
    const insert = a.insert === true;
    if (insert && !gated) throw new Error("set_value insert:true (text at the caret, nothing cleared) is on the native core backend only: nothing was sent. Without it, set_value replaces the value and type writes at the caret.");
    const r = await backend.axAct({ app: read.app, window: read.window, path: el.p, act: insert ? "insert" : "set", value: a.text }).catch((e) => {
      throw naming(e, where);
    });
    const mine = { ...gated && a._in_script ? found ? { byHit: found, elementAct: true } : { byRef: String(a.ref), elementAct: true } : {}, ...found ? { on: read } : {} };
    if (gated && r.note?.startsWith("read back failed")) return { content: [text(`${insert ? "inserted" : "set"} ${a.text.length} chars ${insert ? "into" : "on"} ${name} \u2014 ${r.note}: scan and check before doing it again${where}`)], ...mine };
    if (insert) {
      const back = r.v.includes(a.text) ? "read back: the value holds the inserted text" : r.vc ? `read back: ${cutNote(r)}, so the inserted text cannot be checked there` : `read back: the inserted text is NOT in the value (${r.v.length} chars): scan and check before inserting again`;
      return { content: [text(`inserted ${a.text.length} chars into ${name} at the caret, nothing cleared \u2014 ${back}${where}`)], ...mine };
    }
    const okv = r.vc ? r.vc === [...a.text].length && a.text.startsWith(r.v) : r.v === a.text;
    return { content: [text(okv ? `set ${name} value (${a.text.length} chars) \u2014 read back: matches${r.vc ? ` as far as it can be read (${cutNote(r)})` : ""}` : `set ${name}: read back DIFFERS (${r.vc ? cutNote(r) : `${r.v.length} chars`}) \u2014 the field may reformat or refuse direct set; use fill_field instead`), ...where ? [text(where.replace(/^ — /, ""))] : []], ...okv ? {} : { isError: true }, ...mine };
  }
  async function act(a) {
    const t0 = Date.now();
    if (gated && /^(osa|macshortcut|guest_[a-z_]+)$/.test(a.action)) throw new Error(`${a.action} is not available with the native core backend: it would reach the computer around the core's gate. Nothing was run.`);
    if (gated && a.action === "key" && typeof a.text === "string" && a.text) coreKeys(a.text);
    if (a.action === "lease") return leaseOp(a);
    if (a.action === "ack_runaway") {
      const r = runaway.ack(a.reason);
      return { content: [{ type: "text", text: r.message }], ...r.ok ? {} : { isError: true } };
    }
    if (a.action === "cleanup") return cleanupOp(a);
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
    const settleOn = a.settle_until_change === true && (a.screenshot ?? true) && !READ_ONLY_ACTIONS.test(a.action) && !noPictures();
    const preSig = settleOn ? await changeSig() : null;
    const adaptiveWait = settleCfg.mode === "adaptive" && typeof a.settle_ms !== "number" && !settleOn && (a.screenshot ?? true) && !READ_ONLY_ACTIONS.test(a.action) && a.action !== "run" && !noPictures();
    let point = null;
    if (adaptiveWait && Array.isArray(a.coordinate)) {
      try {
        point = toScreen(a.coordinate, g);
      } catch {
      }
    }
    const preRoi = adaptiveWait ? await roiNow(g, point, true).catch(() => null) : null;
    const preHash = adaptiveWait ? await screenHash(boxPx(preRoi, g), true).catch(() => null) : null;
    let settledHash = null;
    const settleWait = async (fixedMs) => {
      if (typeof a.settle_ms === "number") {
        await sleep(Math.max(0, Math.min(5e3, a.settle_ms)));
        return "";
      }
      if (settleCfg.mode === "adaptive" && !noPictures()) {
        try {
          const mayOpen = /^(launch|menu|hotkey|focus_window|press|shortcut)$/.test(a.action) || createsWindow(a).length > 0 || a.action === "key" && keyNeedsGuard(a.text) === false;
          const post = mayOpen ? await roiNow(g, point).catch(() => null) : preRoi;
          const roi = preRoi && post ? unionBox(preRoi, post) : null;
          const same = sameBox(roi, preRoi);
          const io2 = { hash: () => screenHash(boxPx(roi, g), true), sleep, now: () => Date.now() };
          const r = await adaptiveSettle(io2, { ...settleCfg.opts, capMs: Math.min(settleCfg.opts.capMs, Math.max(fixedMs, 100)), ...preHash && same ? { baseline: preHash } : {}, ...preHash && !same ? { startChanged: true } : {} });
          settledHash = { last: r.hash, seen: new Set(r.seen), outcome: r.outcome, roi };
          return ` \u2014 settle: ${r.outcome} (${Math.round(r.ms)} ms${r.changed ? "" : ", screen unchanged"}${roi ? `, region ${Math.round((roi[2] - roi[0]) / g.f)}x${Math.round((roi[3] - roi[1]) / g.f)}` : ", whole screen"}${r.outcome === "cap" ? "; the region never held still, frame returned as is" : ""})`;
        } catch {
        }
      }
      await sleep(fixedMs);
      return "";
    };
    const record = async () => {
      const f = await frontSignature().catch(() => null);
      if (f) shotFront = f;
    };
    const unseen = async (msg, remember, waitMs) => {
      if (waitMs) await sleep(waitMs);
      if (remember) await record();
      return { content: [text(msg + noPictureNote() + softNote)] };
    };
    const after = async (msg, remember = false) => {
      const want = a.screenshot ?? true;
      if (!want) {
        if (remember) await record();
        return { content: [text(msg + softNote)] };
      }
      if (noPictures()) return unseen(msg, remember, typeof a.settle_ms === "number" ? Math.max(0, Math.min(5e3, a.settle_ms)) : 300);
      let settled = "";
      if (preSig !== null) {
        const max = Math.max(0, Math.min(5e3, a.settle_ms ?? 1500));
        const t1 = Date.now();
        let changed = false;
        for (; ; ) {
          if (await changeSig() !== preSig) {
            changed = true;
            break;
          }
          if (Date.now() - t1 >= max) break;
          await sleep(Math.min(60, Math.max(0, max - (Date.now() - t1))));
        }
        if (changed) await sleep(settleCfg.mode === "fixed" ? 120 : 60);
        settled = ` \u2014 settled: ${changed ? "changed" : "timeout"} (${Date.now() - t1} ms)`;
      } else settled = await settleWait(600);
      if (noPictures()) return unseen(msg + settled, remember, 0);
      let first;
      try {
        first = await shotWithFront();
      } catch (e) {
        if (!gated) throw e;
        if (noPictures()) return unseen(msg + settled, remember, 0);
        return { content: [text(`${msg}${settled} \u2014 done, but no screenshot: ${String(e?.message ?? e).slice(0, 500)}`)] };
      }
      let { s, front } = first;
      if (settledHash && settledHash.outcome !== "cap" && process.env.NEXUS_DESKTOP_SETTLE_VERIFY !== "0") {
        const h1 = await screenHash(boxPx(settledHash.roi, g), true).catch(() => null);
        if (h1 !== null && !settledHash.seen.has(h1)) {
          const io3 = { hash: () => screenHash(boxPx(settledHash.roi, g), true), sleep, now: () => Date.now() };
          const r2 = await adaptiveSettle(io3, { ...settleCfg.opts, baseline: h1, capMs: 400, quietMs: 120, minMs: 0 }).catch(() => null);
          if (r2) {
            ({ s, front } = await shotWithFront());
            settled += ` \u2014 re-captured once: the region changed while the screenshot was being taken${r2.outcome === "cap" ? " and had not held still" : ""}`;
          }
        }
      }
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
          shared_stop_file: sharedStop,
          stopped: stopActive(),
          runaway_guard: { ...runaway.status(), window_observation: obsError ? `UNAVAILABLE (${obsError.slice(0, 160)}): only the input-pattern limits apply` : winSnap ? winBad.size ? `ok, except ${[...winBad].slice(0, 5).join(", ")} (the windows of those apps could not be read and are not observed)` : "ok" : "not started (first action takes the baseline)" },
          launch_allow_list: apps,
          state_bound_preflight: preflightOn() ? "on" : "off"
        })), text(`@nexus-cortex/desktop ${VERSION} (${backend.name}, ${o.mode})`), text(versionText())] };
      }
      case "screenshot": {
        let waited = "";
        if (a.settle_until_change === true) {
          const max = Math.max(0, Math.min(5e3, a.settle_ms ?? 1500));
          const t1 = Date.now();
          let prev = await changeSig(), stable = false;
          while (Date.now() - t1 < max) {
            await sleep(Math.min(60, Math.max(0, max - (Date.now() - t1))));
            const cur = await changeSig();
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
      case "shot": {
        const sc = Math.max(0.1, Math.min(2, Number(a.scale ?? 1)));
        const r = a.region !== void 0 ? normRegion(a.region) : null;
        if (a.region !== void 0 && !r) throw new Error("shot region must be [x1, y1, x2, y2] (or {x, y, width, height}) in screenshot pixels");
        let png, w, h;
        if (r) {
          const p1 = toScreen([r[0], r[1]], g), p2 = toScreen([r[2], r[3]], g);
          if (p2.x <= p1.x || p2.y <= p1.y) throw new Error("region must have x2 > x1 and y2 > y1");
          w = Math.max(1, Math.round((r[2] - r[0]) * sc));
          h = Math.max(1, Math.round((r[3] - r[1]) * sc));
          png = await backend.capture(w, h, [p1.x, p1.y, p2.x, p2.y]);
        } else {
          w = Math.max(1, Math.round(g.sw * sc));
          h = Math.max(1, Math.round(g.sh * sc));
          png = await backend.capture(w, h);
        }
        const sv = saveShot(png, a);
        return { content: [text(`shot ${w}\xD7${h}${r ? ` of [${r.join(", ")}]` : ""} at scale ${sc}${r ? " (coordinates in this image are NOT screen coordinates)" : ""}${sv ? ` \u2014 ${sv}` : ""}`), ...sv && a.return_image === false ? [] : [img({ png, width: w, height: h })]] };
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
        const tree = await backend.axScan({ app: a.app, window: a.window, ...a._window_id ? { id: a._window_id } : {}, max: a.max ?? 250, depth: a.depth ?? 12, budget_ms: a.budget_ms });
        const took = Date.now() - ts;
        callerScan = { ...tree, at: Date.now() };
        persist(axScanFile, callerScan);
        callerRead = ++reads;
        lastReadApp = tree.app;
        const f = a.filter ?? {};
        const q2 = typeof f.hasText === "string" ? f.hasText.toLowerCase() : null;
        const rows = tree.els.map((el, i) => ({ el, i })).filter(({ el }) => (f.interactive ? interactive(el) : true) && (f.role ? `${el.r} ${el.sr ?? ""}`.toLowerCase().includes(String(f.role).toLowerCase().replace(/^ax/, "")) : true) && (q2 ? `${el.t}
${el.d}
${el.v}`.toLowerCase().includes(q2) : true) && (a.include_hidden ? true : el.w > 0 && el.h > 0));
        const shown = rows.slice(0, a.limit ?? 120);
        return { content: [text(`accessibility scan \u2014 ${tree.app} / ${JSON.stringify(tree.window)}${tree.pick ? ` \u2014 read ${tree.pick}` : ""} \u2014 ${tree.els.length} elements in ${took} ms${tree.timed_out ? ` \u2014 PARTIAL: stopped at the ${Math.round((a.budget_ms ?? 9e4) / 1e3)} s budget (scope it: window + depth 3-5 + a filter; or budget_ms)` : ""}${tree.diag ? ` \u2014 biggest batched node: ${tree.diag.children} children in ${tree.diag.ms} ms (${Object.entries(tree.diag.attr_ms).map(([k, v]) => `${k} ${v}`).join(", ")})` : ""}${tree.events ? ` (${tree.events} Apple Events, ${tree.abatched ?? 0} attribute-batched nodes, ${tree.batch === false ? "properties batch refused \u2192 per-element below 4 children, containers only" : `${tree.batched ?? 0} properties-batched`})` : ""}${tree.truncated ? ' (TRUNCATED at max \u2014 for big windows scope it up front: window:"\u2026", depth:4\u20136, and filter {interactive:true} or {hasText:\u2026}; raise max only if needed)' : ""}; ${rows.length} match${rows.length > shown.length ? `, first ${shown.length} shown` : ""}. Coordinates are screenshot px; act with press {ref} / set_value {ref, text} / grab {ref}.
` + shown.map(({ el, i }) => elLine(el, i, g)).join("\n"))] };
      }
      case "grab": {
        if (!backend.axAct) throw new Error(AX_ONLY);
        let el;
        const point2 = gated && !a.ref && !!a.coordinate && reads !== callerRead ? newest : null;
        if (a.ref) el = refEl(a.ref);
        else if (a.coordinate) {
          if (!point2 && !ensureScan()) throw new Error("grab by coordinate needs a scan first (it picks the smallest scanned element containing the point)");
          const pt = toScreen(a.coordinate, g);
          el = (point2 ?? callerScan).els.filter((e) => e.w > 0 && e.h > 0 && pt.x >= e.x && pt.x <= e.x + e.w && pt.y >= e.y && pt.y <= e.y + e.h).sort((x, y) => x.w * x.h - y.w * y.h)[0];
          if (!el) throw new Error(`no scanned element contains [${a.coordinate}]`);
        } else throw new Error("grab needs ref (from scan) or coordinate");
        const from = point2 ?? callerScan;
        const live = await backend.axAct({ app: from.app, window: from.window, path: el.p, act: "get" });
        const i = from.els.indexOf(el);
        return { content: [text(JSON.stringify({
          ref: point2 ? void 0 : refOf(el, i),
          role: live.r,
          subrole: live.sr || void 0,
          title: live.t,
          description: live.d || void 0,
          value: live.v,
          ...live.vc ? { value_note: cutNote(live), value_truncated: true, value_chars: live.vc } : {},
          help: live.help || void 0,
          enabled: live.e,
          focused: live.f,
          ...live.st ? { states: live.st } : {},
          children: live.n,
          center_px: centerPx(live, g),
          size_px: [Math.round(live.w / g.f), Math.round(live.h / g.f)]
        }, null, 1))] };
      }
      // native core, `_held` (the verbs surface asks before it uses an address of its last scan): after a read the tool made for itself since that scan, the address is stale
      case "verb_gate":
        if (gated && a._held && privateAt > verbsAt) throw new CoreRefusal(CORE_STALE_REF, "stale");
        return { content: [text("ok")] };
      case "verb_refuse": {
        const why = String(a.reason ?? "refused");
        (a._pre ??= {}).refusal = why;
        throw new Error(why);
      }
      // 0.15: a state_id the verb layer refused: an error that goes through handle() so the refusal is audited
      case "verb_front": {
        const sig = await frontSignature().catch(() => null);
        if (sig && typeGuardOn) shotFront = sig;
        const fr = await backend.frontFrame?.().catch(() => null);
        return { content: [text(JSON.stringify({ front: sig, rect: fr ? { x: Math.round(fr[0] / g.f), y: Math.round(fr[1] / g.f), w: Math.round((fr[2] - fr[0]) / g.f), h: Math.round((fr[3] - fr[1]) / g.f) } : null }))] };
      }
      case "verb_front_report":
        return { content: [text(JSON.stringify(await frontReport()))] };
      // rc4: `nexus-desktop doctor --front` (read-only; no titles)
      case "verb_front_window":
        return { content: [text(JSON.stringify(await frontWindowNow()))] };
      // 0.15.0: what the verb layer compares before it sends keys or text (never refuses itself: { why } says it could not be read)
      case "verb_workspace": {
        const w = await verbWindows(g);
        const c = await backend.cursor().catch(() => null);
        if (typeGuardOn && w.front.app && !guestAlive()) shotFront = `${w.front.app}${w.front.window ? ` \u2014 ${w.front.window}` : ""}`;
        else if (typeGuardOn) {
          const sig = await frontSignature().catch(() => null);
          if (sig) shotFront = sig;
        }
        return { content: [text(JSON.stringify({ backend: backend.name, screen: { w: g.w, h: g.h, shot: [g.sw, g.sh], scale: +g.f.toFixed(4) }, cursor: c ? [Math.round(c.x / g.f), Math.round(c.y / g.f)] : null, front: w.front, windows: w.rows, ...w.note ? { note: w.note } : {} }))] };
      }
      case "verb_scan": {
        const f = a.filter ?? {};
        const q2 = typeof f.hasText === "string" && f.hasText ? f.hasText.toLowerCase() : null;
        const role = f.role ? String(f.role).toLowerCase().replace(/^ax/, "") : null;
        if (backend.axScan) {
          const ownScan = !(gated && a._private === true);
          if (!ownScan) privateAt = ++reads;
          const ts2 = Date.now();
          const tree = await backend.axScan({ app: a.app, window: a.window, ...a._how ? { how: a._how } : {}, max: a.max ?? 250, depth: a.depth ?? 12, budget_ms: a.budget_ms });
          if (ownScan) {
            callerScan = { ...tree, at: Date.now() };
            persist(axScanFile, callerScan);
            callerRead = ++reads;
            verbsAt = reads;
          } else newest = { ...tree, by: "private" };
          lastReadApp = tree.app;
          const rows2 = tree.els.map((el, i) => ({ el, i })).filter(({ el }) => (f.interactive ? interactive(el) : true) && (role ? `${el.r} ${el.sr ?? ""}`.toLowerCase().includes(role) : true) && (q2 ? `${el.t}
${el.d}
${secure(el) ? "" : el.v}`.toLowerCase().includes(q2) : true) && (a.include_hidden ? true : el.w > 0 && el.h > 0)).map(({ el, i }) => verbRow(el, i, g));
          let winHits = [];
          if (a.windows_too && q2 && backend.state) winHits = (await verbWindows(g).catch(() => ({ rows: [] }))).rows.filter((x) => `${x.title}
${x.app}`.toLowerCase().includes(q2));
          const own2 = await scanOwner(g, tree.app, tree.window, tree.wid);
          let lookId = own2.owner?.ident;
          if (!lookId) {
            const fw = await frontWindowNow().catch(() => null);
            if (fw && !("why" in fw) && fw.id && appMatches(fw.app, tree.app) && (!fw.title || !tree.window || fw.title === tree.window) && (!tree.wid || fw.id.endsWith(`:${tree.wid}`))) lookId = fw.id;
          }
          return { content: [text(JSON.stringify({ level: "elements", app: tree.app, window: tree.window, ...lookId ? { look_id: lookId } : {}, total: tree.els.length, ms: Date.now() - ts2, partial: !!tree.timed_out, rows: rows2, ...winHits.length ? { windows: winHits } : {}, ...tree.pick ? { note: tree.pick } : {}, owner: own2.owner, ...own2.why ? { owner_note: own2.why } : {} }))] };
        }
        const ts = Date.now();
        const w = await verbWindows(g);
        const want = (s) => typeof s === "string" && s ? s.toLowerCase() : null;
        const wa = want(a.app), ww = want(a.window);
        const rows = w.rows.map((x, i) => ({ x, i })).filter(({ x }) => (wa ? x.app.toLowerCase().includes(wa) : true) && (ww ? x.title.toLowerCase().includes(ww) : true) && (q2 ? `${x.title}
${x.app}`.toLowerCase().includes(q2) : true) && (role ? "window".includes(role) : true) && (a.include_hidden ? true : x.w > 0 && x.h > 0)).map(({ x, i }) => ({
          ref: `e${i + 1}`,
          role: "window",
          name: x.title.slice(0, 80),
          app: x.app,
          ...x.id ? { id: x.id } : {},
          cx: x.x + Math.round(x.w / 2),
          cy: x.y + Math.round(x.h / 2),
          w: x.w,
          h: x.h,
          ...x.focused ? { focused: true } : {},
          interactive: true,
          ...x.id && !x.min ? { win: ownerOf(x) } : {}
        }));
        return { content: [text(JSON.stringify({ level: "windows", app: w.front.app, window: w.front.window, ...w.frontId ? { front_id: tagId(idKindFor(backend.name, "state"), w.frontId) } : {}, total: w.rows.length, ms: Date.now() - ts, partial: false, rows, ...w.note ? { note: w.note } : {} }))] };
      }
      case "verb_grab": {
        if (a.win_id) {
          const w = (await verbWindows(g)).rows.find((x) => x.id === String(a.win_id));
          if (!w) throw new Error(`the window ${a.win_id} is gone (workspace lists the open ones)`);
          return { content: [text(JSON.stringify({ ref: a.ref, role: "window", name: w.title, app: w.app, id: w.id, focused: w.focused, at: [w.x + Math.round(w.w / 2), w.y + Math.round(w.h / 2)], size: [w.w, w.h] }))] };
        }
        if (!backend.axAct) throw new Error("grab of an element needs the accessibility tree, which this backend does not have (grab a window address from scan, or use screenshot)");
        const el = refEl(a.ref);
        const live = await backend.axAct({ app: callerScan.app, window: callerScan.window, path: el.p, act: "get" });
        const [cx, cy] = centerPx(live, g);
        const sec = secure(live);
        return { content: [text(JSON.stringify({
          ref: a.ref,
          role: live.r.replace(/^AX/, ""),
          ...live.sr ? { sub: live.sr.replace(/^AX/, "") } : {},
          name: live.t || live.d || "",
          ...live.d && live.t && live.d !== live.t ? { description: live.d } : {},
          value: sec ? "(hidden: secure field)" : live.v,
          ...live.vc ? { value_note: cutNote(live), value_truncated: true, value_chars: live.vc } : {},
          ...live.help ? { help: live.help } : {},
          enabled: live.e,
          focused: !!live.f,
          ...live.st ? { states: live.st } : {},
          children: live.n,
          at: [cx, cy],
          size: [Math.round(live.w / g.f), Math.round(live.h / g.f)]
        }))] };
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
    {
      const refuse = runaway.gate(a, !!a._in_script);
      if (refuse) throw new Error(refuse);
      if (!winSnap && !READ_ONLY_ACTIONS.test(a.action)) {
        const r = await readWindows();
        winSnap = r ? r.rows : null;
        winBad = new Set(r ? r.bad.keys() : []);
      }
    }
    const hold = typeof a._hold === "function" ? a._hold : null;
    if (hold && a.ref && !a.coordinate && /_click$/.test(a.action) && !refEl(a.ref).e) throw new CoreRefusal("disabled: the element is disabled; scan again or choose another", "disabled");
    if (hold) await hold(/^(left_click|right_click|middle_click|double_click|triple_click|mouse_move|left_click_drag|scroll|fill_field)$/.test(a.action) ? a.coordinate ? toScreen(a.coordinate, g) : a.ref ? toScreen(centerPx(refEl(a.ref), g), g) : void 0 : void 0);
    await frontGuard(a);
    await preflightGate(a, g);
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
        const target = gated && !a.coordinate && a.ref ? refEl(a.ref) : null;
        if (target && !target.e) throw new CoreRefusal("disabled: the element is disabled; scan again or choose another", "disabled");
        const named = target ? `${a.action} on ${target.r.replace(/^AX/, "")} ${JSON.stringify((target.t || target.d || "").slice(0, 80))} [${a.ref}]` : "";
        if (target && a._in_script && a.action === "left_click" && backend.axAct) {
          const { r, closed } = await pressElement(a, target, callerScan);
          const gone = closed ? `pressed ${roleAndName(target)}; its window closed` : "";
          return { ...await after(gone || `${named} via ${r.note}`), byRef: String(a.ref), elementAct: true, ...gone ? { closed: gone } : {} };
        }
        const p = a.coordinate ? toScreen(a.coordinate, g) : a.ref ? toScreen(centerPx(refEl(a.ref), g), g) : await backend.cursor();
        await backend.click(p, button, n);
        await verifyAt(p, a.action);
        const front = a.report_front && backend.frontApp ? ` \u2014 frontmost app: ${await backend.frontApp().catch(() => "?")}` : "";
        const clicked = await after(target ? `${named}${front}` : `${a.action} at [${a.coordinate ?? "cursor"}]${front}`);
        return target && a._in_script ? { ...clicked, byRef: String(a.ref) } : clicked;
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
        if (byElement(a)) {
          if (a.press_enter === true || a.press_enter === "true") throw new Error('type with a ref puts the text into that element and cannot press Return (a key goes to the front window): send it without press_enter, then key "Return". Nothing was sent.');
          return writeElement({ ...a, insert: true });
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
          await hold?.(void 0, true);
          try {
            await backend.key("Return");
          } catch (e) {
            const code = gated ? unknownOutcome(String(e?.message ?? e)) : null;
            if (code) throw new CoreRefusal(`${code}: ${CORE_UNKNOWN_OUTCOME} \u2014 typed ${typed.length} chars; whether the Return key was pressed is NOT known`, code);
            throw new Error(`typed ${typed.length} chars but the Return key was NOT sent (${String(e?.message ?? e).slice(0, 160)})`);
          }
          ret = trailing ? " + Return sent as its own key event (the trailing newline)" : " + Return sent as its own key event";
        }
        return after(`typed ${typed.length} chars${a.type_via === "paste" ? " (paste)" : a.char_delay_ms ? ` (${a.char_delay_ms} ms/char)` : ""}${ret}${enter ? " \u2014 the tool cannot see whether the program acted on it: check with a screenshot or scan" : ""}`);
      }
      case "key": {
        if (typeof a.text !== "string" || !a.text) throw new Error('key needs text, e.g. "Return", "cmd+space", "ctrl+shift+t"');
        const k = await guestKey(a.text, a.guest_keys);
        const combos = hold ? k.combo.trim().split(/\s+/) : [k.combo];
        for (const [i, c] of combos.entries()) {
          if (i) await hold(void 0, true);
          await backend.key(c);
        }
        return after(`pressed ${k.combo}${k.note}`);
      }
      case "fill_field": {
        const p = toScreen(a.coordinate, g);
        const sel = a.select ?? "triple_click";
        await backend.click(p, "left", sel === "double_click" ? 2 : sel === "triple_click" ? 3 : 1);
        await verifyAt(p, "fill_field");
        const still = async () => {
          await hold?.(void 0, true);
        };
        if (a.escape_first) {
          await sleep(120);
          await still();
          await backend.key("Escape");
          await sleep(120);
        }
        if (sel === "select_all" || a.escape_first && sel !== "none") await still();
        if (sel === "select_all" || a.escape_first && sel !== "none") await backend.key((await guestKey(a.select_all_key ?? (backend.name.startsWith("macos") ? "cmd+a" : "ctrl+a"), a.guest_keys)).combo);
        if (typeof a.text === "string" && a.text.length) {
          await still();
          await backend.type(a.text, { via: a.type_via, charDelayMs: a.char_delay_ms, pasteKey: a.paste_key });
        }
        const commit = typeof a.commit_key === "string" && !/^(none|)$/i.test(a.commit_key.trim()) ? a.commit_key : null;
        if (commit) {
          await still();
          await backend.key(commit);
        }
        if (a._no_zoom) {
          if (typeof a.settle_ms === "number") await sleep(Math.max(0, Math.min(5e3, a.settle_ms)));
          return { content: [text(`filled field at [${a.coordinate}] (${sel}${a.escape_first ? " + Escape" : ""}, ${a.text?.length ?? 0} chars${a.type_via === "paste" ? " via paste" : a.char_delay_ms ? ` @${a.char_delay_ms} ms/char` : ""}${commit ? `, then ${commit}` : ", no commit key"}) \u2014 no zoom in run (add: zoom X1,Y1,X2,Y2 or shot region=\u2026 to verify)`)] };
        }
        await settleWait(400);
        const half = { w: Math.round(240 * g.f), h: Math.round(30 * g.f) };
        const r = [Math.max(0, p.x - half.w), Math.max(0, p.y - half.h), Math.min(g.w, p.x + half.w), Math.min(g.h, p.y + half.h)];
        const zw = Math.min(960, (r[2] - r[0]) * 2), zh = Math.round(zw * (r[3] - r[1]) / (r[2] - r[0]));
        let crop = null;
        if (gated) {
          let why = "";
          if (!noPictures()) {
            try {
              crop = await backend.capture(zw, zh, r);
            } catch (e) {
              why = ` \u2014 done, but no zoom: ${String(e?.message ?? e).slice(0, 500)}`;
            }
          }
          if (!crop) return { content: [text(`filled field at [${a.coordinate}] (${sel}${a.escape_first ? " + Escape" : ""}, ${a.text?.length ?? 0} chars${commit ? `, then ${commit}` : ", no commit key"})${noPictures() ? noPictureNote() : why}`)] };
        } else crop = await backend.capture(zw, zh, r);
        const parts = [text(`filled field at [${a.coordinate}] (${sel}${a.escape_first ? " + Escape" : ""}, ${a.text?.length ?? 0} chars${a.type_via === "paste" ? " via paste" : a.char_delay_ms ? ` @${a.char_delay_ms} ms/char` : ""}${commit ? `, then ${commit}` : ", no commit key"}) \u2014 zoom of the field below (verify the value; NOT screen coordinates)`), img({ png: crop, width: zw, height: zh })];
        if (a.screenshot === true) {
          const s = await shot();
          parts.push(text(`screenshot ${s.width}\xD7${s.height}`), img(s));
        }
        return { content: parts };
      }
      case "press": {
        if (!backend.axAct) throw new Error(AX_ONLY);
        let where = "", found = null;
        if (!a.ref && a.label) {
          found = await lookUp(a);
          where = inWindow(a, found.read);
          if (!gated) a = { ...a, ref: found.ref };
        }
        const { el, read } = handleOf(found, a.ref);
        const { r, closed } = await pressElement(a, el, found?.read ?? callerScan).catch((e) => {
          throw naming(e, where);
        });
        const name = found && gated ? roleAndName(el) : String(a.ref);
        if (!r.ok) {
          const [cx, cy] = centerPx(el, g);
          const p = toScreen([cx, cy], g);
          await backend.click(p, "left", 1);
          await verifyAt(p, "press");
          return after(`pressed ${name} by clicking its center (${r.note})`);
        }
        const gone = closed ? `pressed ${roleAndName(el)}; ${found?.read.sheetOf && found.read.sheetOf !== found.read.coreId ? "the sheet closed" : "its window closed"}` : "";
        const pressed = await after(gone ? `${gone}${where}` : `pressed ${found && gated ? name : `${a.ref} (${el.r.replace(/^AX/, "")} ${JSON.stringify(el.t || el.d)})`} via ${gated ? r.note : "AXPress"}${where}`);
        const on = found ? { on: read } : {};
        return gated && a._in_script ? { ...pressed, ...on, ...found ? { byHit: found } : { byRef: String(a.ref) }, elementAct: true, ...gone ? { closed: gone } : {} } : { ...pressed, ...on };
      }
      case "set_value":
        return writeElement(a);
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
        const prog = compileProgram(src, { core: gated, vars: { ...a.vars ?? {} }, readMacro: (n) => {
          try {
            return readMacro(n);
          } catch {
            return null;
          }
        } });
        const runnable = process.env.NEXUS_DESKTOP_RUN_PRECHECK === "0" ? { ...prog, errors: [] } : prog;
        if (runnable.errors.length) return { content: [text(`script NOT RUN (nothing was executed) \u2014 ${runnable.errors.length} error(s) found before the first step:
${runnable.errors.map((e) => `  ${humanLabel(e.label)}: ${e.message}`).join("\n")}
run {script, validate:true} also checks hotkey names, menu paths and the allow-list.`)], isError: true };
        const countCreators = (steps) => steps.reduce((n, st) => n + (st.kind === "act" ? createsWindow(fromRequest(st.req)).length : st.kind === "if" ? Math.max(countCreators(st.then), countCreators(st.else)) : 0), 0);
        lastRunCreators = countCreators(runnable.steps);
        if (lastRunCreators > maxScriptWindows) return { content: [text(`runaway guard: this script would create ${lastRunCreators} windows (more than ${maxScriptWindows}); NOTHING was run. A window-creating input (cmd+n, cmd+t, ctrl+n, launch, File > New ...) is never looped: open what the task needs with a few separate, observed steps. Lever: NEXUS_DESKTOP_MAX_SCRIPT_WINDOWS=<n>.`)], isError: true };
        if (policy.active && policy.unattended) await policy.enforce(requirementsForScript(collectSteps(src, { ...a.vars ?? {} }, a.macro ? 1 : 0)), "run");
        const fixedMode = settleCfg.mode === "fixed", fillZoom = /^(1|true|on)$/i.test(process.env.NEXUS_DESKTOP_RUN_FILL_ZOOM ?? "");
        const pngWH = (b) => b.length > 24 && b.subarray(1, 4).toString() === "PNG" ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : { width: 0, height: 0 };
        const me = asName(a);
        const hb = me ? setInterval(() => {
          try {
            const l = readLease();
            if (l && l.holder === me) writeLease(me, leaseTtlMs, l.since);
          } catch {
          }
        }, Math.max(2e3, Math.floor(leaseTtlMs / 4))) : null;
        let focusSet = false;
        const FOCUSING = /^(left_click|right_click|middle_click|double_click|triple_click|left_click_drag|focus_window|launch|menu|hotkey|press|fill_field|shortcut|osa|macshortcut|guest_focus)$/;
        let onElement = null;
        const core = gated ? backend : null;
        let target = null, before = 0, lastElement = false, elementLines = 0;
        let scanSaid = "";
        const notes = /* @__PURE__ */ new Map();
        const note = (n, t) => {
          const l = notes.get(n) ?? [];
          if (!l.includes(t)) notes.set(n, [...l, t]);
        };
        const called = (t) => `${t.app.slice(0, 40)}${t.title ? ` ${JSON.stringify(t.title.replace(/[\u0000-\u001f]+/g, " ").slice(0, 60))}` : ""}`;
        const take = (t, n, read) => {
          if (!target || target.id !== t.id || target.app !== t.app) note(n, `${target ? "the script's window is now" : "the script's window:"} ${called(t)}${read ? ` (read ${read})` : ""}`);
          if (target && target.id !== t.id) onElement = null;
          if (target && (target.id !== t.id || target.app !== t.app)) scanSaid = "";
          target = t;
        };
        const scanned = async () => {
          const sc = ensureScan();
          const t = await core.windowOf({ ...sc.coreId ? { id: sc.coreId } : {}, app: sc.app, title: sc.window });
          sc.coreId = t.id;
          return t;
        };
        const firstIsRef = (steps) => {
          for (const st of steps) {
            if (st.kind === "if") {
              const v = firstIsRef(st.then) ?? firstIsRef(st.else);
              if (v !== null) return v;
              continue;
            }
            if (st.kind !== "act") continue;
            if (/^(scan|focus_window|launch)$/.test(st.action)) return false;
            if (fromRequest(st.req).ref) return true;
          }
          return null;
        };
        let fromHeld = !!core && firstIsRef(runnable.steps) === true;
        const start = async (n) => {
          if (!fromHeld) return;
          fromHeld = false;
          if (ensureScan()) take(await scanned(), n);
        };
        const toSheet = [];
        let noFrame = false;
        const holder = (n, keyLine) => {
          const keys = keyLine ? {} : void 0;
          return async (point2, partial) => {
            const h = await core.holdWindow(target, { point: point2, partial, keys }).catch((e) => {
              if (e instanceof CoreRefusal && e.data?.unanswered) noFrame = true;
              throw e;
            });
            target = h.w;
            toSheet.push(!!h.sheet);
            if (h.brought) note(n, `brought ${called(h.w)} to the front first`);
            if (h.brought || h.focused) audit({ action: "focus_window", via: "script", ms: 0, ok: true, ...coreFields(coreClient?.current()) });
          };
        };
        const io = {
          async act(step) {
            const t1 = Date.now(), action = step.action, args = fromRequest(step.req);
            try {
              await dialogGate(action);
              if (core) await start(step.n);
              let enter = false;
              if (onElement && action === "type" && !args.ref) {
                const after2 = `type after ${onElement.verb} ${onElement.what}`;
                if (onElement.moved) throw new Error(`${after2} and ${onElement.moved}: the focus may be elsewhere; give a ref or use set_value. Nothing was typed.`);
                if (onElement.read !== reads) throw new Error(`${after2}: the window was scanned again since; give a ref or use set_value. Nothing was typed.`);
                if (!takesText(handleOf(onElement.hit ?? null, onElement.ref).el)) throw new Error(`${after2}: the element takes no text; give a ref or use set_value`);
                if (onElement.hit) args._hit = onElement.hit;
                else args.ref = onElement.ref;
                if (backend.name.startsWith("macos") && /[\r\n]$/.test(String(args.text)) && String(args.text).replace(/[\r\n]+$/, "")) {
                  args.text = String(args.text).replace(/[\r\n]+$/, "");
                  enter = true;
                }
                if (args.press_enter === true) enter = true;
                if (enter) delete args.press_enter;
              }
              let kind = "read";
              let extra = {};
              if (core) {
                kind = /^(screenshot|shot|zoom|wait)$/.test(action) || action === "menu" && !backend.menuInvoke || action === "shortcut" && !backend.shortcutSet ? "read" : action === "scan" ? "scan" : action === "focus_window" || action === "launch" ? "name" : action === "press" || action === "set_value" || action === "left_click" && args.ref && !args.coordinate || action === "type" && (args.ref || args._hit) ? "element" : "front";
                if (args.ref && !target && ensureScan()) take(await scanned(), step.n);
                const t2 = target;
                const named = args._named;
                delete args._named;
                if (!t2 && named && !args.ref) throw new CoreRefusal("no_target: the line names an application (or a window) and the script has no window yet: scan app=\u2026 first; nothing was sent", "no_target");
                if (t2 && named?.app && !args.ref && ![t2.app, scanSaid].some((n) => n.toLowerCase() === named.app.toLowerCase())) throw new CoreRefusal(`no_target: the line names the application ${JSON.stringify(named.app.slice(0, 40))} and the script's window is ${called(t2)}: scan that application first (scan app=\u2026); nothing was sent`, "no_target");
                if (t2 && (kind === "element" || kind === "front")) {
                  if (args.ref) {
                    const sc = ensureScan();
                    if (!sc || !t2.id || sc.coreId !== t2.id) throw new CoreRefusal(`no_target: ${String(args.ref).slice(0, 12)} is not from a scan of the script's window (${called(t2)}): scan it first; nothing was sent`, "no_target");
                  }
                  if (kind === "element") {
                    const w = (await core.holdWindow(t2, { bring: false })).w;
                    target = w;
                    extra = { _target: w, _element: true };
                  } else extra = { _hold: holder(step.n, action === "key" || action === "hotkey"), _focus_set: true };
                } else if (t2 && kind === "scan" && !args.app && args.window === void 0 && !await core.frontIsOf(t2)) {
                  extra = t2.id ? { _window_id: t2.id } : { app: t2.app };
                }
              }
              const stepArgs = { screenshot: false, ...fixedMode ? { settle_ms: 150 } : {}, _in_script: true, _focus_set: focusSet, ...a.expect_front ? { expect_front: a.expect_front } : {}, ...!fillZoom ? { _no_zoom: true } : {} };
              toSheet.length = 0;
              const sheetNote = (sent) => {
                if (toSheet.includes(true)) note(step.n, `${!sent ? "the keys of this line were for" : toSheet.every(Boolean) ? "sent to" : "part of this line was sent to"} the sheet of ${called(target)}`);
              };
              const send = () => act({ ...stepArgs, ...args, ...extra }).then((r2) => {
                sheetNote(true);
                return r2;
              }, (e) => {
                sheetNote(false);
                throw e;
              });
              if (core && kind === "element") elementLines++;
              const retry = !!core && kind === "element" && elementLines === 1 && !!target;
              let r;
              try {
                r = await send();
              } catch (e) {
                if (!retry || !(e instanceof CoreRefusal) || e.code !== "covered" || unknownOutcome(e.message)) throw e;
                const t2 = target;
                audit({ action, via: "script", ms: Date.now() - t1, ok: false, ...coreFields(coreClient?.current()), err_class: "covered", error: auditError(e.message, e) });
                await dialogGate(action);
                if (!await core.bringOnce(t2)) throw new CoreRefusal(`covered: the script's window (${called(t2)}) is behind another application and could not be brought forward; nothing was sent`, "covered");
                audit({ action: "focus_window", via: "script", ms: 0, ok: true, ...coreFields(coreClient?.current()) });
                note(step.n, `it was covered: ${called(t2)} was brought to the front and the line sent once more`);
                r = await send();
              }
              if (core && args.label && r.byHit) {
                if (r.byHit.read.sheetOf) note(step.n, "found in the sheet of the window");
                else if (r.byHit.read.where?.includes("under its sheet")) note(step.n, "found in the window under its sheet");
              }
              if (!r.elementAct && (FOCUSING.test(action) || action === "key" && !keyNeedsGuard(args.text))) focusSet = true;
              if (r.isError) throw new Error(r.content?.[0]?.text ?? "failed");
              if (r.closed) {
                note(step.n, r.closed);
                onElement = null;
              } else if (r.byRef || r.byHit) {
                if (action !== "type") onElement = { verb: step.display.split(" ")[0], what: r.byRef ?? roleAndName(r.byHit.el), ...r.byHit ? { hit: r.byHit } : { ref: r.byRef }, read: reads };
              } else if (/^(left_click|right_click|middle_click|double_click|triple_click|left_click_drag|focus_window|launch|fill_field)$/.test(action)) onElement = null;
              else if (onElement && /^(key|hotkey|menu|shortcut|osa|macshortcut)$/.test(action)) onElement.moved = `${action === "osa" ? "an" : "a"} ${action} step`;
              if (enter) {
                const el = handleOf(args._hit ?? null, args.ref).el, unread = /read back failed|is NOT in the value/.test(String(r.content?.[0]?.text ?? ""));
                throw new CoreRefusal(`no_element_return: the Return key could not be addressed to ${el.r.replace(/^AX/, "")} ${JSON.stringify((el.t || el.d || "").slice(0, 80))}; ${unread ? "the text was sent to the element but reading it back did not show it (scan and check)" : "the text was entered"}, Return was not sent`, "no_element_return");
              }
              if (core) {
                if (action === "scan" && (target || args.app || args.window !== void 0)) {
                  take(await scanned(), step.n, callerScan?.where);
                  if (typeof args.app === "string" && args.app) scanSaid = args.app;
                } else if (action === "focus_window") {
                  const f = core.lastFocused();
                  if (f) take(f, step.n);
                } else if (action === "launch") take({ id: null, app: String(args.app), pid: null, title: "" }, step.n);
                else if (!target && (kind === "front" || kind === "element")) before++;
                if (kind === "front" || kind === "element") lastElement = kind === "element";
              }
              const frames = [];
              let t;
              for (const c of r.content ?? []) {
                if (c.type === "image") {
                  const png = Buffer.from(c.data, "base64");
                  frames.push({ png, ...pngWH(png) });
                } else if (t === void 0 && /^(scan|grab)$/.test(action)) t = c.text;
              }
              audit({ action, via: "script", ms: Date.now() - t1, ok: true, ...coreFields(coreClient?.current()), chars: typeof args.text === "string" && (action === "type" || action === "fill_field") ? args.text.length : void 0 });
              return { ...t !== void 0 ? { text: t } : {}, frames };
            } catch (e) {
              const m = String(e?.message ?? e);
              audit({ action, via: "script", ms: Date.now() - t1, ok: false, ...coreFields(coreClient?.current()), err_class: errClass(m), error: auditError(m, e) });
              const code = gated ? unknownOutcome(m) : null;
              if (code && e && typeof e === "object") e.unknownOutcome = code;
              throw e;
            }
          },
          async front() {
            try {
              if (backend.state && await policy.known([AX, autoReq(SYSTEM_EVENTS)])) {
                const st = await backend.state({ full: false, timeoutMs: 4e3 });
                return { app: st.app, window: st.window };
              }
              if (backend.frontApp) return { app: await backend.frontApp(), window: "" };
            } catch {
            }
            return { app: "", window: "" };
          },
          windows: () => backend.windows(),
          async element(c) {
            if (!backend.axScan) return null;
            if (core) await start(0);
            const t = target;
            const hit = await findElement(c, t ? t.id ? { id: t.id } : { app: t.app } : {});
            return { found: !!hit, enabled: !!hit?.el.e };
          },
          hash: (r) => screenHash(r),
          async observe(mode, region) {
            if (mode === "text") {
              const f = await io.front();
              return { text: `front: ${f.app || "-"}${f.window ? ` \u2014 ${f.window}` : ""}` };
            }
            const none = () => {
              const n = noPictureNote().replace(/^ — /, "");
              return n ? { text: n } : {};
            };
            if (noPictures()) return none();
            let r;
            try {
              r = mode === "region" ? await act({ action: "zoom", region, zoom_factor: 1, _in_script: true }) : await act({ action: "screenshot", _in_script: true });
            } catch (e) {
              if (!noPictures()) throw e;
              return none();
            }
            const im = (r.content ?? []).find((c) => c.type === "image");
            const tx = (r.content ?? []).find((c) => c.type === "text");
            if (!im) return { text: tx?.text };
            const png = Buffer.from(im.data, "base64");
            return { text: tx?.text, frame: { png, ...pngWH(png) } };
          },
          sleep,
          now: () => Date.now()
        };
        const ret = prog.ret ?? (a.return ? { mode: String(a.return), region: a.region !== void 0 ? normRegion(a.region) ?? void 0 : void 0 } : a.screenshot === false ? { mode: "none" } : { mode: "full" });
        let rep;
        try {
          rep = await runProgram({ ...runnable, ret }, io, {});
        } finally {
          if (hb) clearInterval(hb);
        }
        const lines = rep.steps.filter((r) => r.status !== "skipped").map((r) => r.status === "unknown" ? `${String(r.note).split(":")[0]} \u2014 ${r.label} ${r.display} \u2014 ${r.ms} ms \u2014 UNKNOWN \u2014 read again before repeating; the script stopped here \u2014 ${r.note}` : `${r.label} ${r.display}${r.kind === "if" || /^(wait_|scan|shot|zoom)/.test(r.kind) ? ` [${r.kind}]` : ""} \u2014 ${r.ms} ms${r.status === "ok" ? "" : ` \u2014 ${r.status.toUpperCase()}`}${r.note && (r.kind === "if" || r.kind.startsWith("wait_") || r.status !== "ok") ? ` \u2014 ${r.note}` : ""}`).map((line, i) => {
          const n = notes.get(rep.steps.filter((r) => r.status !== "skipped")[i].n);
          return n ? `${line} \u2014 ${n.join("; ")}` : line;
        });
        if (notes.has(0)) lines.unshift(notes.get(0).join("; "));
        if (core && target && before) lines.push(`${before} input line(s) before the script's window was set went to the front window`);
        if (core) {
          const t = target;
          elementSeen = lastElement && t ? { app: t.app, title: t.title } : null;
        }
        const jsonPart = (extra) => text(`run-result ${JSON.stringify({ ok: rep.ok, ms: rep.ms, steps: rep.steps.map((r) => ({ n: r.n, label: r.label, kind: r.kind, status: r.status, ms: r.ms })), ...extra })}`);
        const parts = [];
        const framePart = (f) => [text(f.label ?? "frame"), img({ png: f.png, width: f.width, height: f.height })];
        if (!rep.ok) {
          const f = rep.failure;
          const st = f.front ? `
state at that point: front "${f.front.app || "-"}${f.front.window ? ` \u2014 ${f.front.window}` : ""}"` : "";
          parts.push(text(`script STOPPED at ${humanLabel(f.step.label)} (${f.step.display}), step ${f.step.n}: ${f.message}${st}
${lines.join("\n")}`), ...rep.frames.flatMap(framePart));
          if (!noPictures() && !noFrame) try {
            const gg = geo ?? await geometry();
            const crop = f.at ? await act({ action: "zoom", region: [Math.max(0, f.at[0] - 200), Math.max(0, f.at[1] - 130), Math.min(gg.sw, f.at[0] + 200), Math.min(gg.sh, f.at[1] + 130)], zoom_factor: 1, _in_script: true }) : await act({ action: "shot", scale: 0.5, _in_script: true });
            const im = (crop.content ?? []).find((c) => c.type === "image");
            if (im) parts.push(text(f.at ? `[failure: region around ${f.at.join(",")}]` : "[failure: whole screen at half size]"), im);
          } catch {
          }
          parts.push(jsonPart({ failed: { n: f.step.n, label: f.step.label, status: f.step.status } }));
          return { content: parts, isError: true };
        }
        parts.push(text(`script ok \u2014 ${rep.steps.filter((r) => r.kind !== "if").length} steps in ${Date.now() - t0} ms
${lines.join("\n")}${softNote}`), ...rep.frames.flatMap(framePart));
        if (rep.final?.frame) parts.push(text(`${rep.final.text ?? "final observation"}`), img({ png: rep.final.frame.png, width: rep.final.frame.width, height: rep.final.frame.height }));
        else if (rep.final?.text) parts.push(text(rep.final.text));
        parts.push(jsonPart({ return: rep.final?.mode ?? "none" }));
        return { content: parts };
      }
      case "launch": {
        if (!a.app) throw new Error("launch needs app");
        const before = await frontNow();
        await backend.launch(a.app);
        if (!backend.frontApp) return after(`launched ${a.app}`, true);
        let v = await settleFront(a.app, before, 3e3);
        if (!v.matched && !v.changed && backend.activateApp) {
          try {
            await backend.activateApp(a.app);
          } catch {
          }
          v = await settleFront(a.app, before, 1500);
        }
        if (!v.matched && !v.changed && v.now) throw new Error(`launch: "${a.app}" was opened but did not come to the front \u2014 the front app is still "${v.now}" (it may still be starting; take a screenshot, or focus_window it)`);
        return after(`launched ${a.app}${v.now ? ` \u2014 front app now "${v.now}"${v.matched ? "" : " (not the name you gave \u2014 check)"}` : ""}`, true);
      }
      case "focus_window": {
        if (gated && typeof a.window === "number") {
          if (a.title) throw new Error("focus_window takes window: <number> or title, not both: nothing was focused");
          return after(`focused ${await backend.focusListed({ ...a.app ? { app: a.app } : {}, window: a.window })}`, true);
        }
        const w = a.app ?? a.window;
        const title = typeof a.title === "string" && a.title ? a.title : a.app && a.window ? a.window : void 0;
        if (!w) throw new Error("focus_window needs `window` (window id, title, or app name) \u2014 `app` also accepted");
        if (!backend.frontApp) {
          const note = await backend.focus(w, { title });
          return after(`focused ${title ?? w}${note ? ` \u2014 ${note}` : ""}`, true);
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
          return after(`focused ${w}${title ? ` / ${JSON.stringify(title)}` : ""} \u2014 front app now "${v.now}"${v.matched ? "" : " (not the name you gave \u2014 check)"}${tnote}`, true);
        }
        const noWin = await noWindowFor(w);
        throw new Error(`focus_window: "${w}" did not come to the front \u2014 the front app is still "${v.now || before || "unknown"}" after System Events frontmost and activate-by-name${errs.length ? ` (${errs.join("; ")})` : ""}.${noWin ? ` "${w}" has no accessibility window.` : ""}${VM_RE.test(w) ? VM_NOTE : ""}`);
      }
    }
    throw new Error(`unknown action "${a.action}"`);
  }
  async function handleCall(a0, opts, cap) {
    const t0 = Date.now();
    const argNotes = [];
    const a = normalizeArgs(a0, argNotes, { internal: !!opts?.verb });
    const numbered = gated && (/^(scan|verb_scan)$/.test(a?.action) || a?.action === "focus_window" && !!backend.focusListed || /^(press|set_value)$/.test(a?.action) && !!a.label && !a.ref);
    if (typeof a?.window === "number" && !numbered) a.window = String(a.window);
    if (gated && a?.action === "verb_scan" && opts?.verb) a._how = opts.verb;
    if (a._bind) a._pre = {};
    const bound = () => a._bind ? { state_id: a._bind.state_id, ...a._bind.state_id_given ? { state_id_given: a._bind.state_id_given } : {}, ref: a._bind.ref, ...typeof a._bind.acts === "number" ? { acts: a._bind.acts } : {}, preflight: summarizePreflight(a._pre), ...a._pre?.out ? { preflight_checks: a._pre.out } : {} } : {};
    const base = () => ({
      action: a.action,
      ms: Date.now() - t0,
      coordinate: a.coordinate,
      key: a.action === "key" ? loggedKey(a.text) : void 0,
      ...coreFields(cap),
      ...bound(),
      chars: (a.action === "type" || a.action === "fill_field" || a.action === "set_value" || a.action === "guest_set_value") && typeof a.text === "string" ? a.text.length : a.action === "verb_refuse" && Number.isFinite(a.chars) ? a.chars : void 0,
      via: byElement(a) && a.action === "type" ? "element" : a.action === "type" || a.action === "fill_field" ? a.type_via ?? (a.char_delay_ms ? `keys+${a.char_delay_ms}ms` : "keys") : void 0,
      app: a.app,
      window: a.window,
      shot: a.screenshot ?? void 0,
      ...opts?.verb ? { verb: opts.verb } : {}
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
      if (!/^(stats|lease|macro|bus|info|verb_gate|verb_refuse|guest_.*)$/.test(a.action) && !(a.action === "app" && a.op !== "run") && !a.list) dlg = await openDialogs();
      if (dlg.length && !READ_ONLY_ACTIONS.test(a.action)) {
        const m = `${a.action} not performed: ${dialogMessage(dlg, true)}`;
        audit({ ...base(), ok: false, err_class: "dialog_open", error: m.slice(0, 300), dialog: dlg.map((d) => d.proc) });
        return noteArgs(await decorate({ content: [{ type: "text", text: `desktop ${a.action} failed: ${m}` }], isError: true }));
      }
      if (opts?.strictRead && READ_ONLY_ACTIONS.test(a.action)) await guard(true);
      if (gated && !/^(scan|verb_scan|focus_window|press|set_value|verb_gate|verb_refuse)$/.test(a.action)) backend.forgetList();
      const r = await act(a);
      if (gated && !r.isError) {
        const on = r.on ?? callerScan;
        if (a.action === "press" || a.action === "set_value" || a.action === "type" && byElement(a)) elementSeen = on ? { app: on.app, title: on.window } : null;
        else if (a.action !== "run" && (!READ_ONLY_ACTIONS.test(a.action) || a.action === "screenshot")) elementSeen = null;
      }
      if (a._pre?.out && !r.isError) r.content = [...r.content, { type: "text", text: `preflight: ${JSON.stringify(a._pre.out)}` }];
      if (!r.isError) {
        const trip = await runawayAfter(a).catch(() => null);
        if (trip) r.content = [...r.content, { type: "text", text: trip }];
      }
      if (a.action !== "stats" && !(a.action === "verb_gate" && !r.isError)) audit({ ...base(), ok: !r.isError });
      if (dlg.length) r.content = [...r.content, { type: "text", text: `NOTE: ${dialogMessage(dlg, false)}` }];
      return noteArgs(await decorate(r));
    } catch (e) {
      let m = String(e?.message ?? e);
      const windowsRefused = a.action === "windows" && (e?.code === "PERMISSION_REFUSED" || m.startsWith(WINDOWS_NOT_PERMITTED));
      if (windowsRefused && !m.startsWith(WINDOWS_NOT_PERMITTED)) m = windowsRefusalText(Array.isArray(e?.missing) ? e.missing : [], policy.host);
      else if (!dlg.length && /osascript|execution error|timed out|\(-\d+\)/i.test(m)) {
        const rows = await openDialogs(true);
        if (rows.length) {
          dlg = rows;
          m = `${dialogMessage(rows, false)} (the call failed: ${m.slice(0, 140)})`;
        }
      }
      const code = gated && e instanceof CoreRefusal ? e.code : void 0;
      audit({ ...base(), ok: false, err_class: errClass(m), error: auditError(m, e), ...code ? { code } : {}, ...e?.needs ? { needs: e.needs } : {} });
      const bare = windowsRefused || gated && (code && m.startsWith(`${code}: `) || m.startsWith("uncertain: "));
      return noteArgs(await decorate({ content: [{ type: "text", text: bare ? m : `desktop ${a.action} failed: ${m}` }], isError: true }));
    }
  }
  if (/^(1|true|on)$/i.test(process.env.NEXUS_BROWSER_DESKTOP_WATCH ?? "")) void startWatch({}).catch(() => {
  });
  return {
    backend,
    stopFile,
    sharedStopFile: sharedStop,
    runaway,
    logFile,
    act,
    stopWatch,
    async close() {
      stopWatch();
      try {
        await backend.close?.();
      } catch {
      }
    },
    /** opts.strictRead (0.15, the NexusSense verbs): a READ-ONLY action is refused while the agent is stopped, exactly like a mutating one; opts.verb is recorded in the audit row. Default: unchanged. */
    async handle(a0, opts) {
      if (!coreClient) return handleCall(a0, opts);
      return coreClient.withCapture({ run: a0?.run, task_id: a0?.task_id, step: a0?.step }, async (call) => {
        const r = await handleCall(a0, opts, call);
        if (call.bad.length) r.content = [...r.content, { type: "text", text: `capture id not sent (not in the core's format): ${call.bad.join(", ")}` }];
        return r;
      });
    }
  };
}
var DESCRIPTION = `KEYBOARD FIRST (standing rule): on any program you have not driven before, FIRST build its keyboard/shortcut schema \u2014 menu {list:true} (every menu item with its shortcut, macOS), hotkey {list:true}, on Windows the Alt-letter menus and underlined accelerators (Alt, then the letters; F10; Shift+F10 context menu), and the app's own shortcut list (Help / Keyboard Shortcuts / its docs) \u2014 then drive it by keys, run scripts and macros. Mouse clicks are the LAST resort (no key path exists) or for gates that need human-like movement.
NATIVE AUTOMATION FIRST on macOS (0.11): before driving the UI, check whether a script reaches it \u2014 osa {source, lang?:"applescript"|"jxa", validate?:true} compiles (validate) or runs an AppleScript/JXA (errors come back with line or character position, error number and a permission hint), and macshortcut {op:"list"} / {op:"run", name, input?, output_type?} runs the user's EXISTING Shortcuts (System Settings toggles and Maps/Freeform/Screenshot are reachable only through Shortcuts/App Intents). Validate a script before running it.
RUN IS THE NORMAL WAY TO ACT (0.14): any sequence you can foresee goes into ONE run call \u2014 a script of one command per line \u2014 not one call per step: it costs one model round trip instead of one per step (measured on 0.13.0: five default calls 4.7 s, the same five steps as one run 0.3-0.6 s), and the result is ONE observation of your choosing instead of a screenshot per step. Besides the step lines listed under FASTEST PATH (4): wait 250ms (a bare number is seconds) \xB7 wait_change [region=X1,Y1,X2,Y2] [timeout=MS] (the screen, or a region, differs from before the last acting step; cheap hash, no screenshots) \xB7 wait_until COND [timeout=MS] \xB7 if COND / else / end (ONE level, no loops) \xB7 scan / press ROLE "LABEL" / set_value ROLE "LABEL" -- TEXT (accessibility elements, macOS and Windows) \xB7 shot [region=X1,Y1,X2,Y2] [scale=0.5] \xB7 return none | full | text | region X1,Y1,X2,Y2 (the final observation; default full screenshot, none = nothing, text = the front window only). COND is front REGEX | title REGEX | window REGEX (matched against each row and each column of the window list, so ^Save As$ works) | no_window REGEX | element ROLE "LABEL" | enabled ROLE "LABEL" | changed [region=\u2026]. The whole script is checked BEFORE the first step; a failing step stops the run and reports which step, the front window at that point, per-step timings and a crop of the screen around the failure. Prefer keys to clicks inside a script (Tab between fields, Return to confirm, hotkey go_to_folder in a file dialog). Example, export through a file dialog (one call):
hotkey save_as
wait_until window Save|Export timeout=4000
type -- report.csv
key Return
wait_until no_window Save|Export timeout=5000
return text
Example, fill a 4-field dialog (one call; click the first field, Tab between the rest):
click 320,140
type -- Ada
key Tab
type -- Lovelace
key Tab
type -- ada@example.org
key Tab
type -- 12 Main St
key Return
wait_until no_window New contact timeout=3000
return region 200,100,700,500
Single-action calls still work unchanged; use them to look (screenshot, context) or when the next step depends on what you see.
See and drive the WHOLE screen with mouse and keyboard (not just a browser page). Use when a task needs other apps (Disk Utility, Terminal, Finder, installers, system dialogs). Take a screenshot first; coordinates are pixels IN THAT SCREENSHOT at the size "info" reports (info.screenshot) \u2014 if your viewer shows the image downscaled, scale your coordinates back up first (0.2.3 field trap: a 640-wide render of a 1280-wide shot put a click in the wrong menu).
FASTEST PATH (keyboard first) \u2014 always try in this order, clicks LAST: (1) a native shortcut: hotkey {name} (hotkey {list:true} = the catalog: spotlight, go_to_folder (works in every Open/Save dialog: type a path + Return \u2014 the whole file-picker flow: cmd+shift+g, type the folder path, Return, then the panel's Open/Upload button and a browser confirm sheet ("Upload N files to this site?") may each need ONE click, Return did not confirm them; WARNING: a native open panel shows the LAST-USED folder's file names in the screenshot, which can be personal files), help_search (runs ANY menu item by typing its name + Return), save_as, app_switcher, menu_bar \u2026; platform:"win" for a Windows VM) or key {text}; (2) a menu item BY NAME: menu {path:"File > Export > History", app?} (menu {list:true, top?} shows every item WITH its existing shortcut \u2014 macOS); (3) for a menu item you will use repeatedly that has no shortcut: shortcut {op:"set", app, menu_item, keys:"cmd+opt+e"} creates a real macOS App Shortcut (the app must be quit + reopened; op:"remove" undoes it); (4) a whole multi-step task in ONE call (this is the normal way to act, see RUN IS THE NORMAL WAY): run {script} \u2014 one command per line: hotkey NAME \xB7 key COMBO\u2026 \xB7 type [enter] TEXT \xB7 paste TEXT \xB7 fill X,Y [commit=tab|enter|none] [delay=MS] [escape] [paste] -- TEXT \xB7 click|dclick|tclick|rclick X,Y \xB7 move X,Y \xB7 drag X1,Y1 X2,Y2 \xB7 scroll X,Y DIR [N] \xB7 menu A > B [@App] \xB7 shortcut App | Item | keys \xB7 launch APP \xB7 focus WINDOW (or focus APP | TITLE) \xB7 wait SECONDS (1\u20132) or wait 250ms \xB7 wait_window REGEX [S] \xB7 zoom X1,Y1,X2,Y2 \xB7 screenshot \xB7 set NAME VALUE \xB7 macro NAME [k=v\u2026] \xB7 # comment; \${name} = a variable; stops at the first failing line and says which; save a working sequence with macro {op:"save", name, script, description} and replay it with run {macro, vars} \u2014 macros are your own created shortcuts (macro {op:"list"}) \u2014 CHECK a new or long script FIRST with run {script, validate:true} (or macro {op:"validate", name}): nothing runs, every line is checked (vars, hotkey names, key combos, live menu paths, nested macros, allow-list, coordinates) and errors come back with line numbers + suggestions; (5) only then single clicks.
CONTEXT + EVENTS (0.6): context = one compact header (front app + window + focused element, every window, the Windows guest's front window and focus when its helper runs, scan freshness, watch state, recent events, safety) \u2014 call it FIRST and whenever you are unsure what is on screen; it is far cheaper than a screenshot. watch {op:"start", paths?, interval_ms?, guest?} then streams events (app_activated, window_opened [dialog], window_closed, window_focused, window_retitled, focus_changed, value_changed as a character COUNT only, app_launched/quit, file_created/changed/removed in watched folders, guest:\u2026 for the VM) and EVERY later desktop result ends with the events you have not seen, split into "during this action" (its effects: the dialog that opened, the window that closed) and "since your last call" (things that happened on their own: a download landing, an alert). React to events instead of re-screenshotting; watch {op:"events"} lists them, watch {op:"status"} shows poll cost. Acting on a ref whose window has since closed or been retitled returns a WARNING \u2014 rescan. Events are also appended to desktop-events.jsonl in the home folder.
BUS (0.8): bus {op:"start", key_file, host?, titles?} forwards watch events + the front-window snapshot to the user's own Nexus Terminal (CORTEX sees them as DESKTOP:<host> events and a "Remote desktops" line) through the inbound relay with the user's nrl_ key \u2014 one-way, nothing drives this machine back. bus {op:"status"} shows whether the SPA claimed the first batch. Needs the SPA open and signed in.
APP PROFILES (0.7): an app profile is the operating manual + keyboard schema for ONE application (contexts, shortcuts with verified flags, named macros). When the app in front has a profile, context says so and lists the keys valid in the current context. app {op:"list"} \xB7 app {op:"show", name} (read it BEFORE driving the app) \xB7 app {op:"run", name, id, vars?} runs a shortcut or macro by id \xB7 after an UNVERIFIED one works, app {op:"verify", name, id}; when something differs, app {op:"note", name, text} \u2014 the profile is how the next agent drives the app faster. Profiles are JSON files in the apps folder of the home (app {op:"save", profile_json} writes one).
PERCEPTION (macOS apps \u2014 nexus-sense scan/grab parity): scan {app?, window?, filter?: {role?, hasText?, interactive?}, depth?, max?} (cost grows with the element count \u2014 on macOS 11 about 0.15\u20130.25 s per element; big windows: pass window + depth 3\u20135 + a filter up front) lists the window's accessibility elements as refs e1\u2026eN with role, title, value and screenshot-px center \u2014 read text and find controls WITHOUT screenshots; grab {ref | coordinate} returns one element's full details (complete value text, enabled, children); press {ref} activates it via AXPress (works even when covered; falls back to a center click); set_value {ref, text} writes a text field directly and verifies by reading it back (no typing, no dropped keys); clicks also take ref. Prefer scan \u2192 press/set_value over screenshot \u2192 coordinates. INSIDE A WINDOWS VM (macOS accessibility cannot see guest controls): guest_scan {window?, filter?} / guest_grab {ref} / guest_press {ref} / guest_set_value {ref, text} / guest_windows / guest_focus {window} / guest_ping talk to the in-guest helper (guest/nexus-guest-uia.ps1, Windows UI Automation, started once inside the VM; refs g1\u2026gN; positions are GUEST pixels \u2014 on a Retina host they can be 2\xD7 the host screenshot pixels, so prefer guest_press/guest_set_value, which need no coordinates). Some apps draw custom widgets with no UI Automation controls (FXCM Trading Station: guest_scan shows only anonymous panes) \u2014 drive those by screenshot + keyboard/macros; the helper shines on native dialogs (Run, Save As, Explorer). On Windows 7 guests many controls are MSAA-bridged: role shows as Pane (the row then shows the class, e.g. Pane[Edit]; filter {interactive:true} matches by class too) and they expose NO UI Automation patterns \u2014 so guest PERCEPTION = names / classes / automation ids, guest ACTION = keyboard (focus the window, Tab / Alt+letter / accelerators, type) rather than guest_press/guest_set_value. Refs (e\u2026 and g\u2026) survive a restart: the last scan of each kind is kept in the session home. Without the helper there: screenshot/zoom + keyboard/macros.
Actions (Anthropic computer-use names): screenshot \xB7 info \xB7 left_click/right_click/middle_click/double_click/triple_click {coordinate} \xB7 mouse_move {coordinate} \xB7 left_click_drag {start_coordinate, coordinate} \xB7 scroll {coordinate?, scroll_direction, scroll_amount} (with a coordinate it scrolls the PANE UNDER THAT POINT \u2014 grids, lists, side panels) \xB7 fill_field {coordinate, text, select?, escape_first?, commit_key?, type_via?, char_delay_ms?} \u2014 PREFERRED for any input box, ONE call: click + select + type + commit, returns a zoom of the field. DATE/TIME FIELDS: never page through a calendar \u2014 fill_field on the field's text with the date in the format the field displays (escape_first:true if a calendar pops up, char_delay_ms 40\u201360, commit_key "Tab"; segmented pickers advance on '/' or Right) \xB7 type {text, type_via?: "paste", char_delay_ms?} (if characters drop or garble \u2014 VMs, remote desktops, legacy apps \u2014 use type_via:"paste", or char_delay_ms 40\u201380) \xB7 key {text: "Return" | "cmd+space" | "ctrl+shift+t", space-separated for a sequence} \xB7 cursor_position \xB7 wait {duration s} \xB7 zoom {region [x1,y1,x2,y2]} (read small text) \xB7 launch {app} (allow-listed) \xB7 windows (list) \xB7 focus_window {window} \xB7 stats {since_min?} (per-action counts, errors, p50/p95 ms from the audit log \u2014 attach to feedback).
PERMISSIONS (0.13, macOS): macOS asks the app that hosts you (iTerm2, Terminal ...) for Accessibility, Screen Recording and, per target app, Automation. When nobody is at the keyboard (NEXUS_DESKTOP_UNATTENDED=1, or no terminal) an operation whose permission is not known-granted is REFUSED before it can raise a dialog, with the exact fix (the person runs setup-permissions once); the refusal is audited. The window list (windows) is read through the Accessibility API and needs Accessibility only (no Automation). A refused list is an error whose text starts with "windows: not permitted \u2014"; a list that could not be read (Accessibility refused every app, or the listing failed) is an error too, and an app that did not answer is named in a "WINDOW LIST INCOMPLETE: app ..." line after the windows. None of these is "no windows": "(no windows \u2014 ...)" is printed only when Accessibility answered for every app, and cleanup refuses to claim nothing is left when the list is unreadable. A macOS permission dialog already on screen is reported ("a macOS permission dialog is open: \u2026") and mutating actions wait \u2014 you never click Allow. info shows unattended + host_app. focus_window {app, title} raises the window whose title contains title (iTerm2 / Terminal windows share one process). type {text, press_enter:true} sends Return as its own key event and says so. screenshot / zoom {save:true | path:"name.png"} writes the PNG under the home screenshots folder (or NEXUS_DESKTOP_SAVE_DIRS) and returns the file name (return_image:false = name only). An unknown argument is reported in the result, never silently dropped.
Mutating actions return a fresh screenshot (screenshot:false to skip), taken after an ADAPTIVE settle (0.14): the tool polls a cheap screen hash and returns as soon as the screen has changed and held still (or did not change within ~300 ms), at most 600 ms \u2014 settle_ms:N still means wait exactly N ms; NEXUS_DESKTOP_SETTLE=fixed restores the old fixed 600 ms. If that screenshot can show the PREVIOUS state (a click that opens a sheet, a page load), pass settle_until_change:true (settle_ms = max wait, default 1500): it polls the front window + a screenshot hash until the screen differs and reports "settled: changed" or "settled: timeout". focus_window and launch VERIFY the front app (macOS): if it did not come to the front they return an error with the reason; a full-screen or Coherence VM window has no accessibility window and cannot be focused by keys. FRONT-WINDOW GUARD (rc2): every screenshot reports the front window ("front: \u2026"). type, unmodified keys (letters, Return, Tab, BackSpace, arrows), fill and set_value REFUSE, and name the front window, when it is not the one you last looked at (a screenshot, focus_window or launch records it; a brand-new process has recorded nothing, so the first call needs a screenshot, expect_front:"regex", app / window (+ focus_first:true) or allow_front_change:true). The same guard runs for those steps inside run; pass expect_front to run to check every typing step against a regex. cmd / ctrl / alt / win key combos are exempt (they reach apps and switchers on purpose). Use expect_front when typing into the Windows guest, where a click can raise another guest window.
RUNAWAY GUARD (rc2, always on): more than 5 new windows in 60 s (12 per session), the SAME window-creating input (cmd+n, cmd+t, ctrl+n, launch, File > New) more than 3 times in 60 s, or the SAME action more than 15 times in 60 s (60 for single characters and arrow keys) is REFUSED, nothing sent, and after a window-budget trip every action is refused until {action:"ack_runaway", reason:"why it is safe to continue"} (once per 5 minutes). Never loop in repeated calls: put a loop in ONE run script (a script that would create more than 3 windows is rejected before it runs). {action:"cleanup", op:"list"|"close"} lists / closes exactly the windows this server opened, without saving. A per-user stop file (~/.nexus-cortex/DESKTOP_STOP) stops every desktop server of the user, including one started later; the refusal text names the lever that raises each limit. Known limits: in Parallels Coherence the guest's windows are not listed by "windows" \u2014 drive them by screenshot; a click can surface a background window (pass report_front:true to see which app is in front). Use ONE persistent home for a whole session \u2014 the failsafe stop file and the audit log (stats) live there. The operator can stop you at any time (failsafe spot \u2014 see info); if an action says STOPPED or FAILSAFE, stop and report.
NATIVE CORE BACKEND ONLY (NEXUS_DESKTOP_CORE=1): in a run script click e1 / left_click e1 is the element's own action (no coordinates); a following type with no ref goes into THAT element when it takes text, else the script stops; A RUN SCRIPT HAS ONE TARGET WINDOW: from the first line that names an application or uses a ref (scan app=\u2026, a by-ref step) that window is the script's; element lines go to it, and before key / hotkey / a bare type / a point click it is brought to the front and confirmed, else the script stops with nothing sent; only another scan, focus or launch names a new one. A label-addressed press / set_value with app is looked up in that application's window only, and the result names the window; a scan by app reads the main one of several windows when the core names exactly one (the app named exactly), else it lists them (window: <number>, also for focus_window).`;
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
    "shot",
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
    "lease",
    "ack_runaway",
    "cleanup"
  ]),
  reason: z.string().optional().describe("ack_runaway: why continuing is safe (required, at least 8 characters; usable once per 5 minutes)"),
  return: z.enum(["none", "full", "text", "region"]).optional().describe("run: the ONE final observation (default full = a screenshot; none = nothing; text = the front window; region = a crop, give region). A return line inside the script wins"),
  scale: z.number().min(0.1).max(2).optional().describe("shot: image scale (0.5 = half size, a quarter of the tokens)"),
  label: z.string().optional().describe("press / set_value: the element NAMED instead of a ref (with role, e.g. Button) \u2014 scans the front window first"),
  role: z.string().optional().describe("press / set_value with label: the element role, e.g. Button, Edit, TextField"),
  source: z.string().optional().describe("osa: the AppleScript (default) or JXA source"),
  lang: z.enum(["applescript", "jxa"]).optional().describe("osa: script language (default applescript)"),
  input: z.string().optional().describe("macshortcut run: text passed to the shortcut as its input"),
  output_type: z.string().optional().describe("macshortcut run: output UTI, e.g. public.plain-text"),
  ref: z.string().optional().describe('scan ref like "e12" \u2014 for grab / press / set_value / clicks'),
  insert: z.boolean().optional().describe("set_value (native core backend only): true = put the text in at the caret and clear nothing (default: the value is replaced)"),
  run: z.string().optional().describe("native core backend only: capture run id (letters, digits, . _ -; at most 40; no leading dot)"),
  task_id: z.string().optional().describe("native core backend only: capture task id (letters, digits, . _ : -; at most 64). An id, never a description of the task"),
  step: z.union([z.number(), z.string()]).optional().describe("native core backend only: capture step number (0 to 1000000); omitted = counts up for each call of a run"),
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
  op: z.enum(["set", "list", "remove", "save", "show", "delete", "validate", "start", "stop", "status", "events", "run", "verify", "note", "flush", "acquire", "release", "close", "register"]).optional().describe("cleanup: list|close|register; shortcut: set|list|remove; macro: save|list|show|delete|validate; watch: start|stop|status|events; app: list|show|run|verify|note|save; bus: start|stop|status|flush"),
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
  focus_first: z.boolean().optional().describe("type / key / fill_field with app or window: focus that app / window first when it is not already in front (rc2 front-window guard)"),
  expect_front: z.string().optional().describe('type / key / fill_field / set_value / run: refuse unless the current front window (host app \u2014 title, and "guest: proc \u2014 title" for the Windows guest) matches this case-insensitive regex, e.g. "cmd.exe|Command Prompt"'),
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
  region: z.union([z.array(z.number()), z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }), z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() })]).optional().describe("zoom / shot / run return region: [x1, y1, x2, y2] or {x, y, width, height} in screenshot pixels"),
  zoom_factor: z.number().min(1).max(4).optional(),
  app: z.string().optional().describe("launch: app to open (allow-listed); focus_window: the app (with title: the app whose window you want)"),
  window: z.union([z.string(), z.number().int().min(1)]).optional().describe("focus_window: app name, window id or title (with app: the window title); scan: a window title, or (native core backend) the number of one of several matching windows, as the scan listed them. Native core backend on macOS: focus_window and press / set_value with label take that number too. A NUMBER is a list number; a string is a title (in a scan a string of digits is also read as the number when the list has it or no title holds it)"),
  title: z.string().optional().describe("focus_window: a substring of the WINDOW title to raise, inside the app named by app (iTerm2 / Terminal keep every window in one process; the title picks the one)"),
  press_enter: z.boolean().optional().describe("type: press Return as its OWN key event after the text (a short pause between), and say so in the result. A trailing newline in text does the same on macOS"),
  save: z.union([z.boolean(), z.string()]).optional().describe("screenshot / zoom: write the PNG to disk and return its file name. true = <home>/screenshots/desktop-<time>.png; a string = a .png name under <home>/screenshots (or a folder in NEXUS_DESKTOP_SAVE_DIRS)"),
  overwrite: z.boolean().optional().describe("screenshot / zoom with save: replace an existing file (default: refuse)"),
  return_image: z.boolean().optional().describe("screenshot / zoom with save: false = return only the file name, not the image (default true)"),
  screenshot: z.boolean().optional().describe("return a screenshot after a mutating action (default true)"),
  settle_ms: z.number().int().min(0).max(5e3).optional().describe("wait EXACTLY this many ms before the screenshot after an action (omit for the adaptive settle, at most 600 ms); with settle_until_change: the MAX wait (default 1500)"),
  settle_until_change: z.boolean().optional().describe('after a mutating action, poll the front window + a cheap screenshot hash until it differs from before the action (or settle_ms runs out), then screenshot; the result says "settled: changed" or "settled: timeout". Use when the first screenshot after a click shows the previous state. Default off.')
};
var DESKTOP_PARAMS = Object.keys(SHAPE);
var INTERNAL_PARAMS = ["windows_too", "win_id", "_bind", "_private", "_held", "chars"];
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
function normalizeArgs(a, notes, o = {}) {
  if (!a || typeof a !== "object") return a;
  const known = /* @__PURE__ */ new Set([...DESKTOP_PARAMS, ...INTERNAL_PARAMS]);
  const out = {};
  const unknown = [];
  let count = 0;
  for (const [k, v] of Object.entries(a)) {
    if (known.has(k) && (o.internal || !k.startsWith("_"))) {
      out[k] = v;
      continue;
    }
    const al = own(ARG_ALIASES, k);
    if (al && !Object.hasOwn(a, al)) {
      out[al] = v;
      notes.push(`"${k}" accepted as "${al}"`);
      continue;
    }
    if (++count <= MAX_NAMED) unknown.push(k);
  }
  for (const k of unknown) {
    const short = k.length <= MAX_NAME;
    const hint = short && !k.startsWith("_") ? closest(k, [...known].filter((n) => !n.startsWith("_"))) : [];
    notes.push(`unknown argument "${short ? k : `${k.slice(0, MAX_NAME)}...`}" was IGNORED${hint.length ? ` (did you mean ${hint.map((h) => `"${h}"`).join(" / ")}?)` : ""}`);
  }
  if (count > MAX_NAMED) notes.push(`and ${count - MAX_NAMED} more`);
  return out;
}
var MAX_NAMED = 5;
var MAX_NAME = 40;
function registerDesktopTool(server, home, opts = {}) {
  const mode = desktopMode();
  if (!mode) return null;
  const d = createDesktop({ mode, home, ...typeof opts.preflight === "boolean" ? { preflight: opts.preflight } : {} });
  registerServer(d.sharedStopFile, { version: VERSION, home, script: String(process.argv[1] ?? "") });
  const reg = server.tool("desktop", DESCRIPTION, SHAPE, async (args) => d.handle(args));
  try {
    if (reg?.inputSchema) reg.inputSchema = z.object(SHAPE).passthrough();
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
  xwdHash,
  X11_SLOW_APPS_DEFAULT,
  x11TypeDelay,
  x11Backend,
  MAC_WINDOW_STACK_JXA,
  macAxWindowRead,
  MAC_HASH_DEFAULT_FORMAT,
  macHashFormats,
  macBackend,
  desktopMode,
  createDesktop,
  DESKTOP_PARAMS,
  normalizeArgs,
  registerDesktopTool
};
//# sourceMappingURL=chunk-O3LON7GO.js.map

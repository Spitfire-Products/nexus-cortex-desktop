import {
  own
} from "./chunk-DAFMYE6V.js";

// src/permissions.ts
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
var permKey = (r) => r.kind === "automation" ? `automation:${r.target ?? "?"}` : r.kind;
var AX = { kind: "accessibility" };
var SR = { kind: "screen_recording" };
var SYSTEM_EVENTS = "System Events";
var autoReq = (target) => ({ kind: "automation", target });
var PERM_LABEL = { accessibility: "Accessibility", screen_recording: "Screen Recording", automation: "Automation", input_monitoring: "Input Monitoring" };
var reqLabel = (r) => r.kind === "automation" ? `Automation for ${r.target}` : PERM_LABEL[r.kind];
var PERM_ALLOWS = {
  accessibility: "move the mouse, click and press keys on your behalf, and read the windows and menus of other apps",
  screen_recording: "take screenshots that show the other apps' windows (without it a screenshot is only the wallpaper and menu bar)",
  automation: "send AppleScript / System Events commands to ONE named app (typing text, the System Events accessibility tree and window snapshot)",
  input_monitoring: "listen to keystrokes in other apps (this tool does not use it)"
};
var BACKEND_CALL_REQS = {
  size: () => [],
  // NSScreen via JXA, then system_profiler; Finder (Automation) only when already granted
  capture: () => [SR],
  // screencapture
  hash: () => [SR],
  // 0.14: screencapture of the region to a raw file (no sips, no PNG)
  frontSig: () => [],
  frontFrame: () => [],
  closeWindow: () => [AX],
  blocked: () => [],
  close: () => [],
  windowStack: () => [],
  // 0.15: the public window-server list (CGWindowListCopyWindowInfo): frames and owners need no grant, so no dialog can come from it
  move: () => [AX],
  click: () => [AX],
  drag: () => [AX],
  scroll: () => [AX],
  // cliclick / CGEventPost
  type: () => [AX, autoReq(SYSTEM_EVENTS)],
  // System Events `keystroke` (paste: pbcopy + System Events key)
  key: () => [AX, autoReq(SYSTEM_EVENTS)],
  // System Events `key code` / `keystroke`
  cursor: () => [],
  // cliclick p / CGEventGetLocation
  launch: () => [],
  // `open -a`
  windows: () => [AX],
  // 0.14.0 rc4: the Accessibility API (AXWindows / AXTitle); System Events is only an interactive fallback
  focus: () => [AX],
  // AX first (AXFrontmost + AXRaise); the System Events form is only a fallback
  activateApp: () => [],
  // NSRunningApplication.activate; `tell application … to activate` is only a fallback
  frontApp: () => [],
  // NSWorkspace.frontmostApplication
  state: () => [AX, autoReq(SYSTEM_EVENTS)],
  // System Events window snapshot (watch / context / type guard)
  menuList: () => [AX, autoReq(SYSTEM_EVENTS)],
  menuInvoke: () => [AX],
  // AX first (AXPress on the menu item); System Events only as a fallback
  axScan: () => [AX, autoReq(SYSTEM_EVENTS)],
  axAct: () => [AX, autoReq(SYSTEM_EVENTS)],
  shortcutSet: () => [],
  shortcutList: () => [],
  shortcutRemove: () => [],
  // `defaults` + `id of app` (resolved by Launch Services; assumption, see README)
  permissions: () => [],
  hotCorners: () => [],
  systemDialogs: () => []
};
var ACTION_NEEDS = [
  { actions: ["screenshot", "zoom", "shot"], needs: [SR], why: "screencapture" },
  { actions: ["left_click", "right_click", "middle_click", "double_click", "triple_click", "mouse_move", "left_click_drag", "scroll"], needs: [AX, { ...SR, soft: true }], why: "cliclick / CGEventPost; the after-action screenshot needs Screen Recording (dropped, with a note, when it is missing in unattended mode)" },
  { actions: ["type", "key", "hotkey"], needs: [AX, autoReq(SYSTEM_EVENTS), { ...SR, soft: true }], why: "System Events keystroke / key code" },
  { actions: ["fill_field"], needs: [AX, autoReq(SYSTEM_EVENTS), SR], why: "click + System Events keys + the zoom that verifies the field" },
  { actions: ["windows"], needs: [AX], why: "Accessibility window list (AXWindows / AXTitle); no Automation. System Events is only an interactive fallback" },
  { actions: ["focus_window", "launch"], needs: [AX, { ...SR, soft: true }], why: "AX first; launch uses `open -a`" },
  { actions: ["menu"], needs: [AX], why: "AX press on the menu item (menu {list:true} also needs System Events)" },
  { actions: ["scan", "grab", "press", "set_value", "context", "watch"], needs: [AX, autoReq(SYSTEM_EVENTS)], why: "System Events accessibility tree / window snapshot" },
  { actions: ["info", "cursor_position", "stats", "lease", "macro", "app", "bus", "shortcut", "guest_ping", "guest_windows", "guest_scan", "guest_grab", "guest_press", "guest_set_value", "guest_focus"], needs: [], why: "no macOS permission" },
  { actions: ["wait", "run"], needs: [{ ...SR, soft: true }], why: "only the screenshot returned at the end; `run` additionally needs whatever its steps need (checked as a whole first)" },
  { actions: ["osa"], needs: [AX], why: "plus Automation for every app the script talks to (read from the source)" },
  { actions: ["macshortcut"], needs: [], why: "the Shortcuts CLI; a shortcut's own actions can raise their own prompts, so `run` is refused unattended unless NEXUS_DESKTOP_ALLOW_SHORTCUT_RUN=1" }
];
function automationTargetsFromSource(src) {
  const out = /* @__PURE__ */ new Set();
  for (const m of src.matchAll(/\btell\s+(?:application|app)\s+"([^"]+)"/gi)) out.add(m[1]);
  for (const m of src.matchAll(/\btell\s+(?:application|app)\s+id\s+"([^"]+)"/gi)) out.add(m[1]);
  for (const m of src.matchAll(/\bapplication\s+"([^"]+)"/gi)) out.add(m[1]);
  for (const m of src.matchAll(/\bApplication\(\s*(['"])([^'"]+)\1\s*\)/g)) out.add(m[2]);
  if (/\btell\s+(?:application|app)\s+"System Events"/i.test(src) || /\bsystem events\b/i.test(src)) out.add(SYSTEM_EVENTS);
  return [...out].map(canonicalAppName);
}
var APP_ALIASES = { "system events": SYSTEM_EVENTS, "systemevents": SYSTEM_EVENTS, finder: "Finder", iterm: "iTerm2", iterm2: "iTerm2", "iterm.app": "iTerm2", terminal: "Terminal", "terminal.app": "Terminal" };
function canonicalAppName(n) {
  const t = n.trim().replace(/\.app$/i, "");
  return own(APP_ALIASES, t.toLowerCase()) ?? own(APP_ALIASES, `${t.toLowerCase()}.app`) ?? t;
}
var KNOWN_BUNDLE_IDS = {
  "System Events": "com.apple.systemevents",
  Finder: "com.apple.finder",
  iTerm2: "com.googlecode.iterm2",
  Terminal: "com.apple.Terminal",
  Safari: "com.apple.Safari",
  "System Settings": "com.apple.systempreferences",
  "System Preferences": "com.apple.systempreferences",
  TextEdit: "com.apple.TextEdit",
  "Google Chrome": "com.google.Chrome"
};
function requirementsForAction(action, args = {}) {
  const row = ACTION_NEEDS.find((r) => r.actions.includes(action));
  let reqs = row ? row.needs.map((r) => ({ ...r })) : [];
  if (action === "menu") {
    if (args.list || !args.path) reqs.push(autoReq(SYSTEM_EVENTS));
  }
  if (action === "shortcut") reqs = [];
  if (action === "watch" && args.op && args.op !== "start" && args.op !== "events") reqs = [];
  if (action === "app" || action === "macro") reqs = [];
  if (action === "osa") for (const t of automationTargetsFromSource(String(args.source ?? ""))) reqs.push(autoReq(t));
  if (args.screenshot === false) reqs = reqs.filter((r) => !(r.kind === "screen_recording" && r.soft));
  return dedupe(reqs);
}
var dedupe = (rs) => {
  const m = /* @__PURE__ */ new Map();
  for (const r of rs) {
    const k = permKey(r);
    const p = m.get(k);
    if (!p || p.soft && !r.soft) m.set(k, r);
  }
  return [...m.values()];
};
function requirementsForScript(lines) {
  const all = [];
  for (const l of lines) if (l.action) all.push(...requirementsForAction(l.action, { ...l.args ?? {}, screenshot: false }));
  return dedupe(all);
}
var HOST_BY_BUNDLE = {
  "com.googlecode.iterm2": "iTerm2",
  "com.apple.Terminal": "Terminal",
  "com.microsoft.VSCode": "Visual Studio Code",
  "com.mitchellh.ghostty": "Ghostty",
  "dev.warp.Warp-Stable": "Warp",
  "net.kovidgoyal.kitty": "kitty",
  "org.alacritty": "Alacritty",
  "com.github.wez.wezterm": "WezTerm",
  "co.zeit.hyper": "Hyper",
  "com.todesktop.230313mzl4w4u92": "Cursor"
};
var HOST_BY_TERM_PROGRAM = {
  "iTerm.app": ["iTerm2", "com.googlecode.iterm2"],
  Apple_Terminal: ["Terminal", "com.apple.Terminal"],
  vscode: ["Visual Studio Code", "com.microsoft.VSCode"],
  ghostty: ["Ghostty", "com.mitchellh.ghostty"],
  WarpTerminal: ["Warp", "dev.warp.Warp-Stable"],
  WezTerm: ["WezTerm", "com.github.wez.wezterm"],
  Hyper: ["Hyper", "co.zeit.hyper"]
};
function detectHostApp(env = process.env) {
  const bid = (env.__CFBundleIdentifier ?? "").trim();
  if (bid) return { name: HOST_BY_BUNDLE[bid] ?? bid, bundle_id: bid, source: "__CFBundleIdentifier" };
  const tp = (env.TERM_PROGRAM ?? "").trim();
  if (tp === "tmux") return { name: "tmux (the app that started the tmux server)", source: "TERM_PROGRAM=tmux", note: "macOS holds the app that started the tmux server responsible; run doctor from a window of that app" };
  if (tp && HOST_BY_TERM_PROGRAM[tp]) return { name: HOST_BY_TERM_PROGRAM[tp][0], ...HOST_BY_TERM_PROGRAM[tp][1] ? { bundle_id: HOST_BY_TERM_PROGRAM[tp][1] } : {}, source: `TERM_PROGRAM=${tp}` };
  if (env.SSH_CONNECTION || env.SSH_TTY) return { name: "an SSH session", source: "SSH_CONNECTION", note: "a remote login has no screen to show a dialog on: grant the permissions to the terminal app on the Mac itself and run the agent from there" };
  if (env.XPC_SERVICE_NAME && env.XPC_SERVICE_NAME !== "0") return { name: `a launchd job (${env.XPC_SERVICE_NAME})`, source: "XPC_SERVICE_NAME", note: "permissions are held by whatever launched the job; a scheduler should start the agent from the terminal app that has them" };
  return { name: "unknown (not started from a known terminal app)", source: "none", note: "cron / launchd / an unknown host: macOS may hold a different app responsible than the one you granted" };
}
function isUnattended(env = process.env, tty = { stdin: !!process.stdin.isTTY, stdout: !!process.stdout.isTTY, stderr: !!process.stderr.isTTY }) {
  const v = (env.NEXUS_DESKTOP_UNATTENDED ?? "").trim().toLowerCase();
  if (/^(1|true|on|yes)$/.test(v)) return true;
  if (/^(0|false|off|no)$/.test(v)) return false;
  return !(tty.stdin || tty.stdout || tty.stderr);
}
function mapAutomationStatus(code) {
  if (code === 0) return { state: "granted" };
  if (code === -1743) return { state: "denied" };
  if (code === -1744) return { state: "not_asked" };
  if (code === -600) return { state: "unknown", detail: "the target app is not running, so macOS cannot say (start it, then check again)" };
  if (code === "no-bundle") return { state: "unknown", detail: "that app was not found on this Mac" };
  return { state: "unknown", detail: `the check returned ${String(code)}` };
}
var mapBool = (v) => v === 1 ? "granted" : v === 0 ? "not_granted" : "unknown";
function parseProbeOutput(stdout, names) {
  const at = Date.now();
  let j;
  try {
    j = JSON.parse(stdout.trim().split("\n").pop() ?? "");
  } catch {
    return { accessibility: "unknown", screen_recording: "unknown", automation: Object.fromEntries(names.map((n) => [n, "unknown"])), error: "the macOS check printed nothing readable", at };
  }
  const automation = {};
  const detail = {};
  for (const n of names) {
    const m = mapAutomationStatus(own(j?.automation ?? {}, n));
    automation[n] = m.state;
    if (m.detail) detail[n] = m.detail;
  }
  return { accessibility: mapBool(j?.ax), screen_recording: mapBool(j?.sr), automation, ...Object.keys(detail).length ? { detail } : {}, at };
}
var PROBE_JXA = `ObjC.import('ApplicationServices'); ObjC.import('CoreServices'); ObjC.import('AppKit');
function ax() { try { return $.AXIsProcessTrusted() ? 1 : 0; } catch (e) { return -1; } }
function sr() { try { ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]); return $.CGPreflightScreenCaptureAccess() ? 1 : 0; } catch (e) { return -1; } }
function bundleOf(t) { if (t.bundle) return t.bundle; try { var p = $.NSWorkspace.sharedWorkspace.fullPathForApplication(t.name); if (p) { var b = $.NSBundle.bundleWithPath(p); if (b) return ObjC.unwrap(b.bundleIdentifier); } } catch (e) {} return ''; }
function auto(bid) { try {
    ObjC.bindFunction('AECreateDesc', ['int', ['unsigned int', 'void *', 'long', 'void *']]);
    ObjC.bindFunction('AEDeterminePermissionToAutomateTarget', ['int', ['void *', 'unsigned int', 'unsigned int', 'bool']]);
    ObjC.bindFunction('AEDisposeDesc', ['int', ['void *']]);
    var data = $(bid).dataUsingEncoding(4), desc = $.NSMutableData.dataWithLength(16);
    var st = $.AECreateDesc(0x62756e64, data.bytes, data.length, desc.mutableBytes);
    if (st !== 0) return 'create:' + st;
    var r = $.AEDeterminePermissionToAutomateTarget(desc.mutableBytes, 0x2a2a2a2a, 0x2a2a2a2a, false);
    $.AEDisposeDesc(desc.mutableBytes); return r;
  } catch (e) { return 'bridge:' + e; } }
function run(argv) { var ts = JSON.parse(argv[0] || '[]'), out = { ax: ax(), sr: sr(), automation: {} };
  for (var i = 0; i < ts.length; i++) { var b = bundleOf(ts[i]); out.automation[ts[i].name] = b ? auto(b) : 'no-bundle'; }
  return JSON.stringify(out); }`;
var defaultExec = (cmd, args, o) => new Promise((resolve) => {
  const c = execFile(cmd, args, { timeout: o?.timeoutMs ?? 1e4, maxBuffer: 4 << 20, encoding: "utf8" }, (err, stdout, stderr) => resolve({ code: err ? typeof err.code === "number" ? err.code : 1 : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") }));
  c.stdin?.end();
});
function macProbe(exec = defaultExec) {
  return async (names) => {
    const ts = names.map((n) => ({ name: n, ...own(KNOWN_BUNDLE_IDS, n) ? { bundle: own(KNOWN_BUNDLE_IDS, n) } : {} }));
    const r = await exec("osascript", ["-l", "JavaScript", "-e", PROBE_JXA, JSON.stringify(ts)], { timeoutMs: 1e4 });
    if (r.code !== 0) return { accessibility: "unknown", screen_recording: "unknown", automation: Object.fromEntries(names.map((n) => [n, "unknown"])), error: (r.stderr.trim().split("\n").pop() ?? `osascript exit ${r.code}`).slice(0, 200), at: Date.now() };
    return parseProbeOutput(r.stdout, names);
  };
}
var TRIGGER_AX_JXA = `ObjC.import('ApplicationServices');
function run() { var o = $.NSDictionary.dictionaryWithObjectForKey($.NSNumber.numberWithBool(true), 'AXTrustedCheckOptionPrompt'); return $.AXIsProcessTrustedWithOptions(o) ? '1' : '0'; }`;
var TRIGGER_SR_JXA = `ObjC.import('ApplicationServices');
function run() { ObjC.bindFunction('CGRequestScreenCaptureAccess', ['bool', []]); return $.CGRequestScreenCaptureAccess() ? '1' : '0'; }`;
var triggerAutomationScript = (target) => `tell application "${target.replace(/"/g, "")}" to get name`;
var SETTINGS_URL = {
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  screen_recording: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  automation: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
};
var recordFile = (home) => path.join(home, "permissions.json");
function readRecord(home) {
  try {
    const j = JSON.parse(fs.readFileSync(recordFile(home), "utf8"));
    if (j && j.version === 1 && j.recorded) return j;
  } catch {
  }
  return { version: 1, recorded: {} };
}
function writeRecord(home, rec) {
  try {
    fs.mkdirSync(home, { recursive: true });
    const f = recordFile(home);
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(rec, null, 1));
    fs.renameSync(`${f}.tmp`, f);
  } catch {
  }
}
var STATE_WORDS = { granted: "granted", denied: "denied", not_asked: "not asked yet", not_granted: "not granted (denied or never asked)", unknown: "cannot tell" };
var stateWord = (s) => STATE_WORDS[s];
var SETUP_COMMAND = "nexus-desktop setup-permissions";
var SETUP_COMMAND_ALT = "cortex desktop setup-permissions";
function refusalMessage(missing, host, op) {
  const what = missing.map((m) => `${reqLabel(m.req)} (${stateWord(m.state)})`).join(", ");
  const first = missing[0].req;
  const lead = first.kind === "automation" ? `needs Automation permission for ${first.target}${missing.length > 1 ? ` (and ${missing.length - 1} more)` : ""}` : `needs ${reqLabel(first)} permission${missing.length > 1 ? ` (and ${missing.length - 1} more)` : ""}`;
  return `${lead}: run \`${SETUP_COMMAND}\` (or \`${SETUP_COMMAND_ALT}\`) once at the keyboard. Unattended mode never shows the macOS dialog, so ${op ? `\`${op}\`` : "this operation"} was not attempted. Missing for ${host.name}: ${what}.`;
}
var WINDOWS_NOT_PERMITTED = "windows: not permitted \u2014";
function windowsRefusalText(missing = [], host) {
  const what = missing.length ? ` Missing${host ? ` for ${host.name}` : ""}: ${missing.map((m) => `${reqLabel(m.req)} (${stateWord(m.state)})`).join(", ")}.` : "";
  return `${WINDOWS_NOT_PERMITTED} listing the windows needs Accessibility (no Automation permission is needed), and that is not granted.${what} Run \`${SETUP_COMMAND}\` (or \`${SETUP_COMMAND_ALT}\`) once at the keyboard. Unattended mode never shows the macOS dialog, so the window list was not read; this is NOT an empty list.`;
}
var PermissionRefused = class extends Error {
  code = "PERMISSION_REFUSED";
  needs;
  missing;
  constructor(msg, needs, missing = []) {
    super(msg);
    this.needs = needs;
    this.missing = missing;
  }
};
function createPermissionPolicy(o) {
  const host = o.host ?? detectHostApp();
  const now = o.now ?? Date.now;
  const cache = /* @__PURE__ */ new Map();
  const TTL_OK = 3e4, TTL_BAD = 3e3;
  const fresh = (k) => {
    const c = cache.get(k);
    return c && now() - c.at < (c.state === "granted" ? TTL_OK : TTL_BAD) ? c : null;
  };
  async function states(reqs) {
    const hard = reqs.filter((r) => !r.soft);
    if (!o.active || !o.probe || !hard.length) return hard.map((req) => ({ req, state: o.active && !o.probe ? "unknown" : "granted" }));
    const stale = hard.filter((r) => !fresh(permKey(r)));
    if (stale.length) {
      const targets = [...new Set(stale.filter((r) => r.kind === "automation").map((r) => r.target))];
      const res = await o.probe(targets).catch((e) => ({ accessibility: "unknown", screen_recording: "unknown", automation: {}, error: String(e?.message ?? e), at: now() }));
      const rec = readRecord(o.home);
      const sameHost = !rec.host || !host.bundle_id || rec.host === host.bundle_id;
      for (const r of stale) {
        const raw = r.kind === "accessibility" ? res.accessibility : r.kind === "screen_recording" ? res.screen_recording : r.kind === "automation" ? own(res.automation, r.target) ?? "unknown" : "granted";
        const state = raw === "unknown" && sameHost && rec.recorded[permKey(r)] ? "granted" : raw;
        cache.set(permKey(r), { state, at: now() });
      }
    }
    return hard.map((req) => ({ req, state: cache.get(permKey(req))?.state ?? "unknown" }));
  }
  const missingOf = (ms) => ms.filter((m) => m.state !== "granted");
  return {
    active: o.active,
    unattended: o.unattended,
    host,
    states,
    async known(reqs) {
      if (!o.active) return true;
      return missingOf(await states(reqs)).length === 0;
    },
    async enforce(reqs, op) {
      if (!o.active || !o.unattended) return;
      const miss = missingOf(await states(reqs));
      if (!miss.length) return;
      const needs = miss.map((m) => permKey(m.req));
      o.onRefuse?.({ op, needs, states: Object.fromEntries(miss.map((m) => [permKey(m.req), m.state])) });
      throw new PermissionRefused(refusalMessage(miss, host, op), needs, miss);
    },
    wrap(b) {
      if (!o.active || !o.unattended) return b;
      const self = this;
      const raw = b;
      const out = { ...raw };
      for (const k of Object.keys(raw)) {
        const f = raw[k];
        const reqs = own(BACKEND_CALL_REQS, k);
        if (typeof f !== "function" || !reqs) continue;
        out[k] = async (...args) => {
          const r = reqs(args);
          if (r.length) await self.enforce(r, k);
          return f.apply(raw, args);
        };
      }
      return out;
    },
    forget() {
      cache.clear();
    }
  };
}
var NEEDED_FOR = {
  accessibility: ["clicks, mouse moves, drags, scroll", "type / key / hotkey", "windows (the window list), focus_window, menu by name", "scan / grab / press / set_value", "watch / context"],
  screen_recording: ["screenshot, zoom, fill_field", "the screenshot returned after every action"],
  [`automation:${SYSTEM_EVENTS}`]: ["type / key / hotkey", "context, watch", "scan / grab / press / set_value", "menu {list:true}"]
};
function automationTargets(extra = []) {
  return [.../* @__PURE__ */ new Set([SYSTEM_EVENTS, ...extra.map(canonicalAppName).filter(Boolean)])];
}
async function collectStatus(o) {
  const host = o.host ?? detectHostApp();
  const platform = o.platform ?? process.platform;
  const unattended = o.unattended ?? isUnattended();
  if (platform !== "darwin") return { platform, host, unattended, rows: [] };
  const targets = automationTargets(o.targets);
  const res = await o.probe(targets);
  const rec = o.home ? readRecord(o.home) : null;
  const rows = [
    { id: "accessibility", kind: "accessibility", state: res.accessibility, label: "Accessibility", allows: PERM_ALLOWS.accessibility, needed_for: NEEDED_FOR.accessibility },
    { id: "screen_recording", kind: "screen_recording", state: res.screen_recording, label: "Screen Recording", allows: PERM_ALLOWS.screen_recording, needed_for: NEEDED_FOR.screen_recording },
    ...targets.map((t) => ({
      id: `automation:${t}`,
      kind: "automation",
      target: t,
      state: own(res.automation, t) ?? "unknown",
      label: `Automation: ${t}`,
      allows: PERM_ALLOWS.automation,
      needed_for: own(NEEDED_FOR, `automation:${t}`) ?? ["osa scripts / AppleScript fallbacks that talk to this app"],
      ...own(res.detail ?? {}, t) ? { note: own(res.detail ?? {}, t) } : {}
    })),
    { id: "input_monitoring", kind: "input_monitoring", state: "granted", label: "Input Monitoring", allows: PERM_ALLOWS.input_monitoring, needed_for: [], note: "not used: this tool posts events, it never listens to the keyboard" }
  ];
  for (const r of rows) if (r.state === "unknown" && rec?.recorded[r.id] && r.kind !== "input_monitoring") r.note = `${r.note ? r.note + "; " : ""}recorded as granted by ${rec.recorded[r.id].via} on ${rec.recorded[r.id].at.slice(0, 10)} (the silent check cannot tell)`;
  return { platform, host, unattended, rows, ...res.error ? { probe_error: res.error } : {}, ...rec?.host ? { recorded_host: rec.host } : {} };
}
function formatStatus(s) {
  if (s.platform !== "darwin") return `permissions: nothing to grant on ${s.platform} (macOS permissions apply only to a Mac; on Windows see the Windows section of the README)`;
  const L = [];
  L.push(`macOS permissions for the app held responsible: ${s.host.name}${s.host.bundle_id ? ` (${s.host.bundle_id})` : ""} [from ${s.host.source}]`);
  if (s.host.note) L.push(`  note: ${s.host.note}`);
  L.push(`mode: ${s.unattended ? "UNATTENDED (an operation without a known grant is refused; no dialog is ever raised)" : "interactive (a missing grant may raise the macOS dialog once)"}`);
  const mark = { granted: "granted      ", denied: "DENIED       ", not_asked: "not asked yet", not_granted: "NOT GRANTED  ", unknown: "cannot tell  " };
  for (const r of s.rows) L.push(`  ${mark[r.state]}  ${r.label}${r.note ? `  \u2014 ${r.note}` : r.state === "not_granted" ? "  \u2014 denied or never asked (macOS does not say which without Full Disk Access)" : ""}`);
  if (s.probe_error) L.push(`  (the silent check failed: ${s.probe_error})`);
  const bad = s.rows.filter((r) => r.state !== "granted" && r.state !== "unknown");
  const unsure = s.rows.filter((r) => r.state === "unknown");
  if (bad.length) L.push(`${bad.length} not granted: run \`${SETUP_COMMAND}\` once at the keyboard.`);
  if (unsure.length) L.push(`${unsure.length} cannot be told right now (see the note on the row; for Automation start the target app and check again).`);
  if (!bad.length && !unsure.length) L.push("everything the tool needs is granted: no dialog will appear.");
  return L.join("\n");
}
var SYSTEM_DIALOG_PROCS = /^(UserNotificationCenter|universalAccessAuthWarn|SecurityAgent|CoreServicesUIAgent|ScreenCaptureApprovals)$/;
function parseDialogRows(stdout) {
  let rows;
  try {
    rows = JSON.parse(stdout.trim().split("\n").pop() ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(rows)) return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const r of rows) {
    const proc = String(r?.proc ?? "");
    if (!SYSTEM_DIALOG_PROCS.test(proc)) continue;
    const d = { proc, ...Number.isFinite(r?.pid) ? { pid: Number(r.pid) } : {}, title: String(r?.title ?? "").slice(0, 120), text: String(r?.text ?? "").replace(/\s+/g, " ").slice(0, 240) };
    const k = `${d.proc}|${d.title}|${d.text}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(d);
  }
  return out;
}
function describeDialogs(ds) {
  return ds.map((d) => `${d.proc}${d.title ? ` \u2014 "${d.title}"` : ""}${d.text ? ` \u2014 ${d.text}` : " \u2014 (text not readable)"}`).join("; ");
}
function dialogMessage(ds, acted) {
  return `a macOS permission dialog is open: ${describeDialogs(ds)}. The tool never clicks Allow or Deny. ${acted ? "Nothing was done" : "Ask the person at the Mac to answer it"}; once it is closed, retry. To grant permissions on purpose, run \`${SETUP_COMMAND}\` at the keyboard.`;
}
var DIALOGS_JXA = `ObjC.import('CoreGraphics'); ObjC.import('ApplicationServices'); ObjC.import('Foundation');
var NAMES = /^(UserNotificationCenter|universalAccessAuthWarn|SecurityAgent|CoreServicesUIAgent|ScreenCaptureApprovals)$/;
function axv(el, a) { try { var r = Ref(); var e = $.AXUIElementCopyAttributeValue(el, a, r); return e === 0 ? r[0] : null; } catch (x) { return null; } }
function sv(v) { try { return v === null || v === undefined ? '' : String(ObjC.unwrap(v)); } catch (x) { return ''; } }
function texts(el, d, acc) { if (d > 5 || acc.length >= 3) return; var ch = axv(el, 'AXChildren'); if (!ch) return; var n = ch.count;
  for (var i = 0; i < n && acc.length < 3; i++) { var c = ch.objectAtIndex(i); if (sv(axv(c, 'AXRole')) === 'AXStaticText') { var v = sv(axv(c, 'AXValue')); if (v) acc.push(v); } else texts(c, d + 1, acc); } }
function run(argv) { var all = argv[0] === 'all', list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) || [], out = [], done = {};
  for (var i = 0; i < list.length; i++) { var w = list[i], n = w.kCGWindowOwnerName || ''; if (!all && !NAMES.test(n)) continue;
    var row = { proc: n, pid: w.kCGWindowOwnerPID, title: w.kCGWindowName || '', text: '', layer: w.kCGWindowLayer };
    if (NAMES.test(n) && !done[w.kCGWindowOwnerPID]) { done[w.kCGWindowOwnerPID] = 1; try { var app = $.AXUIElementCreateApplication(w.kCGWindowOwnerPID), wins = axv(app, 'AXWindows');
      if (wins && wins.count) { var win = wins.objectAtIndex(0); if (!row.title) row.title = sv(axv(win, 'AXTitle')); var acc = []; texts(win, 0, acc); row.text = acc.join(' '); } } catch (e) {} }
    out.push(row); }
  return JSON.stringify(out); }`;
function macDialogCheck(exec = defaultExec) {
  return async () => {
    try {
      const r = await exec("osascript", ["-l", "JavaScript", "-e", DIALOGS_JXA, "system"], { timeoutMs: 6e3 });
      return r.code === 0 ? parseDialogRows(r.stdout) : [];
    } catch {
      return [];
    }
  };
}
function simulatedDialogRows(windows, env = process.env) {
  const re = env.NEXUS_DESKTOP_SIMULATE_SYSTEM_DIALOG;
  if (!re) return [];
  let rx;
  try {
    rx = new RegExp(re, "i");
  } catch {
    return [];
  }
  return windows.filter((w) => rx.test(w.title)).map((w) => ({ proc: "UserNotificationCenter", title: w.title, text: "(simulated system dialog)" }));
}
function saveDirs(home, env = process.env) {
  return [path.join(home, "screenshots"), ...String(env.NEXUS_DESKTOP_SAVE_DIRS ?? "").split(path.delimiter).filter(Boolean).map((d) => path.resolve(d))];
}
function resolveSavePath(req, home, env = process.env, nowMs = Date.now(), seq = 0) {
  const dirs = saveDirs(home, env);
  const auto = `desktop-${new Date(nowMs).toISOString().replace(/[:.]/g, "-")}${seq ? `-${seq}` : ""}.png`;
  const want = req === true ? auto : String(req).trim();
  if (!want) throw new Error("save: empty path");
  if (/\0/.test(want)) throw new Error("save: invalid path");
  const full = path.isAbsolute(want) ? path.resolve(want) : path.resolve(dirs[0], want);
  if (!/\.png$/i.test(full)) throw new Error("save: the file name must end in .png");
  const ok = dirs.some((d) => full === d || full.startsWith(d + path.sep));
  if (!ok) throw new Error(`save: "${path.basename(full)}" is outside the allowed folders (${dirs.map((d) => path.basename(d) === "screenshots" ? `<home>/screenshots` : d).join(", ")}); NEXUS_DESKTOP_SAVE_DIRS adds more`);
  return full;
}

export {
  permKey,
  AX,
  SR,
  SYSTEM_EVENTS,
  autoReq,
  PERM_LABEL,
  reqLabel,
  PERM_ALLOWS,
  BACKEND_CALL_REQS,
  ACTION_NEEDS,
  automationTargetsFromSource,
  canonicalAppName,
  KNOWN_BUNDLE_IDS,
  requirementsForAction,
  requirementsForScript,
  detectHostApp,
  isUnattended,
  mapAutomationStatus,
  parseProbeOutput,
  PROBE_JXA,
  macProbe,
  TRIGGER_AX_JXA,
  TRIGGER_SR_JXA,
  triggerAutomationScript,
  SETTINGS_URL,
  recordFile,
  readRecord,
  writeRecord,
  stateWord,
  SETUP_COMMAND,
  SETUP_COMMAND_ALT,
  refusalMessage,
  WINDOWS_NOT_PERMITTED,
  windowsRefusalText,
  PermissionRefused,
  createPermissionPolicy,
  automationTargets,
  collectStatus,
  formatStatus,
  SYSTEM_DIALOG_PROCS,
  parseDialogRows,
  describeDialogs,
  dialogMessage,
  DIALOGS_JXA,
  macDialogCheck,
  simulatedDialogRows,
  saveDirs,
  resolveSavePath
};
//# sourceMappingURL=chunk-S6BBHKYN.js.map

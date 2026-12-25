import {
  own
} from "./chunk-DAFMYE6V.js";

// src/backends/windows-protocol.ts
var WIN_PROTOCOL_VERSION = 1;
var WIN_OPS = ["ping", "init", "size", "capture", "hash", "cursor", "move", "click", "drag", "scroll", "type", "key", "paste", "windows", "state", "front", "focus", "launch", "close", "blocked", "doctor", "inspect", "ui_scan", "ui_act", "ui_at", "exit"];
function encodeRequest(req) {
  return JSON.stringify(req).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`) + "\n";
}
function decodeResponse(line) {
  const t = line.trim();
  if (!t.startsWith("{")) return null;
  let o;
  try {
    o = JSON.parse(t);
  } catch {
    return null;
  }
  if (o && o.ready === true) return o;
  if (o && typeof o.id === "number" && typeof o.ok === "boolean") return o;
  return null;
}
function splitLines(buf) {
  const parts = buf.split("\n");
  const rest = parts.pop() ?? "";
  return { lines: parts.map((l) => l.replace(/\r$/, "")), rest };
}
function mapHelperError(code, message) {
  const m = message.replace(/^[a-z_]+\|/, "");
  switch (code) {
    case "uipi":
      return `${m} (UIPI: Windows drops input sent from a normal process to an elevated one. Run the agent elevated, or operate that window yourself.)`;
    case "secure_desktop":
      return `${m} (the secure desktop is up - UAC prompt or lock screen - input and capture are impossible until a person dismisses it; the tool never tries to get past it)`;
    case "locked_session":
      return `${m} (the Windows session is locked or disconnected: input and capture fail until someone unlocks / reconnects it)`;
    case "foreground_refused":
      return `${m} (Windows refused to change the foreground window: another program holds foreground rights, or the target is elevated)`;
    case "uia_unavailable":
      return `${m} (UI Automation could not be loaded in this PowerShell; run "nexus-desktop doctor")`;
    default:
      return m;
  }
}
function parseHelperError(raw) {
  const m = /^([a-z_]+)\|([\s\S]*)$/.exec(raw);
  return m ? { code: m[1], message: m[2] } : { code: "exception", message: raw };
}
var SHELL_CANDIDATES = ["powershell.exe", "pwsh.exe", "pwsh"];
function chooseShell(env, exists) {
  const forced = (env.NEXUS_DESKTOP_WIN_POWERSHELL ?? "").trim();
  if (forced) return { cmd: forced, kind: "custom" };
  for (const c of SHELL_CANDIDATES) if (exists(c)) return { cmd: c, kind: /^pwsh/.test(c) ? "pwsh" : "windows-powershell" };
  return null;
}
function shellArgs(script) {
  return ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-ExecutionPolicy", "Bypass", "-File", script];
}
function toAbsolute(p, s) {
  const nx = Math.round(Math.max(0, Math.min(s.w - 1, p.x)) * 65535 / Math.max(1, s.w - 1));
  const ny = Math.round(Math.max(0, Math.min(s.h - 1, p.y)) * 65535 / Math.max(1, s.h - 1));
  return { x: nx, y: ny };
}
function fromAbsolute(n, s) {
  return { x: Math.round(n.x * Math.max(1, s.w - 1) / 65535), y: Math.round(n.y * Math.max(1, s.h - 1) / 65535) };
}
var toVirtual = (p, s) => ({ x: p.x + s.ox, y: p.y + s.oy });
var fromVirtual = (p, s) => ({ x: p.x - s.ox, y: p.y - s.oy });
function wheelDelta(dir, amount) {
  const n = Math.max(1, Math.round(amount)) * 120;
  return { vertical: dir === "up" ? n : dir === "down" ? -n : 0, horizontal: dir === "right" ? n : dir === "left" ? -n : 0 };
}
var T = {};
var add = (names, vk, ext = false) => {
  for (const n of names) T[n] = { vk, ...ext ? { ext: true } : {} };
};
for (let i = 0; i < 26; i++) add([String.fromCharCode(97 + i)], 65 + i);
for (let i = 0; i < 10; i++) add([String(i)], 48 + i);
for (let i = 1; i <= 24; i++) add([`f${i}`], 112 + i - 1);
for (let i = 0; i < 10; i++) add([`kp_${i}`, `numpad${i}`, `kp${i}`], 96 + i);
add(["kp_multiply", "multiply", "numpad_multiply"], 106);
add(["kp_add", "add", "numpad_add"], 107);
add(["kp_separator", "separator"], 108);
add(["kp_subtract", "subtract", "numpad_subtract"], 109);
add(["kp_decimal", "decimal", "numpad_decimal"], 110);
add(["kp_divide", "divide", "numpad_divide"], 111, true);
add(["kp_enter", "numpad_enter"], 13, true);
add(["return", "enter"], 13);
add(["tab"], 9);
add(["escape", "esc"], 27);
add(["space", "spacebar"], 32);
add(["backspace", "bksp"], 8);
add(["delete", "del"], 46, true);
add(["insert", "ins"], 45, true);
add(["home"], 36, true);
add(["end"], 35, true);
add(["page_up", "pageup", "prior", "pgup"], 33, true);
add(["page_down", "pagedown", "next", "pgdn"], 34, true);
add(["left"], 37, true);
add(["up"], 38, true);
add(["right"], 39, true);
add(["down"], 40, true);
add(["capslock", "caps_lock", "caps"], 20);
add(["numlock", "num_lock"], 144, true);
add(["scrolllock", "scroll_lock"], 145);
add(["pause", "break"], 19);
add(["printscreen", "print_screen", "print", "prtsc", "snapshot"], 44, true);
add(["menu", "apps", "context_menu"], 93, true);
add(["volume_mute", "mute"], 173);
add(["volume_down"], 174);
add(["volume_up"], 175);
add(["media_next", "next_track"], 176);
add(["media_prev", "prev_track"], 177);
add(["media_stop"], 178);
add(["media_play", "play_pause"], 179);
add(["browser_back"], 166);
add(["browser_forward"], 167);
add(["browser_refresh"], 168);
add(["browser_home"], 172);
add([";", "semicolon"], 186);
add(["=", "equal", "equals"], 187);
add([",", "comma"], 188);
add(["-", "minus", "dash"], 189);
add([".", "period", "dot"], 190);
add(["/", "slash"], 191);
add(["`", "grave", "backtick"], 192);
add(["[", "bracketleft"], 219);
add(["\\", "backslash"], 220);
add(["]", "bracketright"], 221);
add(["'", "quote", "apostrophe"], 222);
var VK_TABLE = T;
var MOD_VK = { ctrl: { vk: 17 }, shift: { vk: 16 }, alt: { vk: 18 }, win: { vk: 91, ext: true } };
function modFor(word, env = {}) {
  switch (word.toLowerCase()) {
    case "ctrl":
    case "control":
      return "ctrl";
    case "shift":
      return "shift";
    case "alt":
    case "option":
    case "opt":
      return "alt";
    case "win":
    case "windows":
    case "super":
    case "meta":
      return "win";
    case "cmd":
    case "command":
      return (env.NEXUS_DESKTOP_WIN_CMD ?? "").toLowerCase() === "win" ? "win" : "ctrl";
  }
  return null;
}
function parseWinCombo(combo, env = {}) {
  const parts = combo.trim().split("+").map((s) => s.trim());
  if (parts.length > 1 && parts[parts.length - 1] === "" && parts[parts.length - 2] === "") {
    parts.pop();
    parts[parts.length - 1] = "+";
  }
  const raw = parts.pop() ?? "";
  if (!raw) throw new Error(`empty key in "${combo}"`);
  const mods = [];
  for (const w of parts.filter(Boolean)) {
    const m = modFor(w, env);
    if (!m) throw new Error(`"${w}" in "${combo}" is not a modifier (ctrl, shift, alt, win; cmd = ctrl)`);
    if (!mods.some((x) => x.name === m)) mods.push({ name: m, ...MOD_VK[m] });
  }
  const lower = raw.toLowerCase();
  const alone = own(MOD_ALONE, lower);
  if (alone) {
    const m = alone;
    return { mods, key: { vk: MOD_VK[m].vk, ext: !!MOD_VK[m].ext }, display: combo };
  }
  const hit = own(T, lower) ?? (raw === "+" ? { vk: 187 } : void 0);
  if (hit) return { mods, key: { vk: hit.vk, ext: !!hit.ext }, display: combo };
  if ([...raw].length === 1) return { mods, key: { vk: 0, ext: false, ch: raw }, display: combo };
  throw new Error(`unknown key "${raw}" in "${combo}" (a single character, or Return, Tab, Escape, Up, F5, Page_Down, kp_0 ...)`);
}
var MOD_ALONE = { ctrl: "ctrl", control: "ctrl", shift: "shift", alt: "alt", win: "win", super: "win", windows: "win", meta: "win" };
var planToArgs = (p) => ({ mods: p.mods.map((m) => m.vk), modsExt: p.mods.map((m) => !!m.ext), vk: p.key.vk, ext: p.key.ext, ...p.key.ch !== void 0 ? { ch: p.key.ch } : {} });
function splitTypeText(text) {
  const out = [];
  let cur = "";
  const flush = () => {
    if (cur) {
      out.push({ kind: "text", text: cur });
      cur = "";
    }
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\r") {
      if (text[i + 1] === "\n") i++;
      flush();
      out.push({ kind: "key", name: "Return" });
    } else if (c === "\n") {
      flush();
      out.push({ kind: "key", name: "Return" });
    } else if (c === "	") {
      flush();
      out.push({ kind: "key", name: "Tab" });
    } else cur += c;
  }
  flush();
  return out;
}
var UIA_TO_AX = {
  Button: "AXButton",
  Edit: "AXTextField",
  CheckBox: "AXCheckBox",
  ComboBox: "AXComboBox",
  RadioButton: "AXRadioButton",
  MenuItem: "AXMenuItem",
  Menu: "AXMenuButton",
  MenuBar: "AXMenuBar",
  Hyperlink: "AXLink",
  Tab: "AXTabGroup",
  TabItem: "AXTab",
  Slider: "AXSlider",
  Spinner: "AXIncrementor",
  ListItem: "AXRow",
  DataItem: "AXRow",
  List: "AXList",
  Tree: "AXOutline",
  TreeItem: "AXRow",
  Table: "AXTable",
  DataGrid: "AXTable",
  Text: "AXStaticText",
  Image: "AXImage",
  Window: "AXWindow",
  Pane: "AXGroup",
  Group: "AXGroup",
  Document: "AXTextArea",
  ToolBar: "AXToolbar",
  ScrollBar: "AXScrollBar",
  SplitButton: "AXPopUpButton",
  StatusBar: "AXGroup",
  TitleBar: "AXGroup",
  Header: "AXGroup",
  HeaderItem: "AXCell",
  ProgressBar: "AXProgressIndicator",
  ToolTip: "AXHelpTag",
  Thumb: "AXHandle",
  Calendar: "AXDateField",
  Custom: "AXUnknown",
  Separator: "AXSplitter",
  AppBar: "AXToolbar",
  SemanticZoom: "AXGroup"
};
function uiaRoleToAx(controlType) {
  return own(UIA_TO_AX, controlType.replace(/^ControlType\./, "")) ?? `AX${controlType.replace(/^ControlType\./, "") || "Unknown"}`;
}
function toAxEl(row) {
  return {
    p: row.p ?? [],
    r: uiaRoleToAx(String(row.r ?? "")),
    sr: `${row.r ?? ""}${row.cls ? `/${row.cls}` : ""}`,
    t: String(row.t ?? ""),
    d: String(row.aid ?? ""),
    v: String(row.v ?? ""),
    x: Number(row.x) || 0,
    y: Number(row.y) || 0,
    w: Number(row.w) || 0,
    h: Number(row.h) || 0,
    e: row.e !== false,
    f: row.f === true,
    ...row.n !== void 0 ? { n: Number(row.n) } : {}
  };
}
function formatDoctor(d) {
  const row = (ok, name, v, fix) => `${ok ? "ok     " : "PROBLEM"} ${name.padEnd(22)} ${v}${!ok && fix ? `  -> ${fix}` : ""}`;
  return [
    row(true, "shell", `${d.shell} (PowerShell ${d.powershell}, CLR ${d.clr})`),
    row(d.uia, "UI Automation", d.uia ? "loaded" : "NOT loaded", "scan / press / set_value / element conditions are unavailable; use Windows PowerShell 5.1 (powershell.exe) instead of pwsh"),
    row(d.dpi === "per-monitor-v2", "DPI awareness", d.dpi, "coordinates may be scaled on a high-DPI display; Windows 10 1703+ is needed for per-monitor-v2"),
    row(true, "screen", `${d.screen}; ${d.monitors} monitor(s)`),
    row(true, "elevated (this agent)", String(d.elevated_self)),
    row(d.elevated_foreground !== true || d.elevated_self, "foreground elevated", d.elevated_foreground === null ? "unknown" : String(d.elevated_foreground), "the front window is an administrator program and this agent is not: Windows drops its input (UIPI) - run the agent elevated"),
    row(d.blocked === null && /^(console|rdp:active)/.test(d.session), "session", `${d.session}${d.blocked ? `; BLOCKED: ${d.blocked}` : ""}`, "input and capture fail on a locked, disconnected or secure-desktop session"),
    ...d.notes.map((n) => `note    ${n}`)
  ];
}

export {
  WIN_PROTOCOL_VERSION,
  WIN_OPS,
  encodeRequest,
  decodeResponse,
  splitLines,
  mapHelperError,
  parseHelperError,
  SHELL_CANDIDATES,
  chooseShell,
  shellArgs,
  toAbsolute,
  fromAbsolute,
  toVirtual,
  fromVirtual,
  wheelDelta,
  VK_TABLE,
  MOD_VK,
  modFor,
  parseWinCombo,
  planToArgs,
  splitTypeText,
  uiaRoleToAx,
  toAxEl,
  formatDoctor
};
//# sourceMappingURL=chunk-B5QQ3GKT.js.map

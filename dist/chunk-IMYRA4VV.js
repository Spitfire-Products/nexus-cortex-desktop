// src/backends/native-core-protocol.ts
import { deflateSync } from "node:zlib";
var NATIVE_CORE_PROTOCOL_VERSION = 1;
var CORE_MAX_REQUEST = 64 * 1024;
var CORE_MAX_REPLY = 128 * 1024 * 1024;
var CORE_DEFAULT_TIMEOUT_MS = 5e3;
var CORE_MAX_SOCKET_PATH = 103;
var START_HINT = `Start the core with "nexus-core-gate serve --data <dir>" (it prints "socket <path>"), make a caller token for that data folder while it is stopped ("nexus-core-gate token create --data <dir> --label <name> --scope observe --scope capture ..."), write the token into a file only you can read (mode 0600), then set NEXUS_DESKTOP_CORE_SOCKET=<path> (or NEXUS_DESKTOP_CORE_DATA=<dir>) and NEXUS_DESKTOP_CORE_TOKEN_FILE=<file>. Unset NEXUS_DESKTOP_CORE to use the built-in backend instead; it is never used in the core's place on its own.`;
function encodeCoreRequest(req) {
  const line = JSON.stringify(req);
  const bytes = Buffer.byteLength(line, "utf8");
  if (bytes > CORE_MAX_REQUEST) throw new Error(`the request is ${bytes} bytes; the desktop core reads at most ${CORE_MAX_REQUEST}. Nothing was sent. Send less text in one call.`);
  return line + "\n";
}
function parseCoreReply(line) {
  let o;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || typeof o.ok !== "boolean") return null;
  if (o.ok === false && (!o.error || typeof o.error.code !== "string")) return null;
  return o;
}
var LineSplitter = class {
  constructor(max = CORE_MAX_REPLY) {
    this.max = max;
  }
  parts = [];
  size = 0;
  push(chunk2) {
    const lines = [];
    let from = 0;
    for (let nl = chunk2.indexOf(10, from); nl !== -1; nl = chunk2.indexOf(10, from)) {
      this.parts.push(chunk2.subarray(from, nl));
      const line = Buffer.concat(this.parts).toString("utf8");
      this.parts = [];
      this.size = 0;
      from = nl + 1;
      if (line.trim()) lines.push(line);
    }
    if (from < chunk2.length) {
      this.parts.push(chunk2.subarray(from));
      this.size += chunk2.length - from;
    }
    if (this.size > this.max) {
      this.parts = [];
      this.size = 0;
      throw new Error(`a reply of the desktop core is longer than ${this.max} bytes`);
    }
    return lines;
  }
};
var CoreRefusal = class extends Error {
  constructor(message, code, data) {
    super(message);
    this.code = code;
    this.data = data;
    this.name = "CoreRefusal";
  }
};
function refusalOf(what, e) {
  let tail = "";
  if (e.code === "needs_approval") tail = ` (approval ${String(e.data?.approval ?? "?")}: a person with the core's owner token decides; this backend cannot approve, and the call was not done. A caller token with a standing grant for this verb runs it without asking.)`;
  else if (e.code === "scope") tail = " (the scopes of a token are chosen when it is made)";
  const msg = String(e.message ?? "").trim();
  return new CoreRefusal(`the desktop core refused ${what} (${e.code}): ${msg}${tail}`, e.code, e.data);
}
function fnv1a64(bytes) {
  let h = 0xcbf29ce484222325n;
  for (const b of bytes) {
    h ^= BigInt(b);
    h = BigInt.asUintN(64, h * 0x100000001b3n);
  }
  return h.toString(16).padStart(16, "0");
}
function coreSocketForData(canonicalData, uid) {
  const preferred = `${canonicalData.replace(/\/+$/, "")}/run/core.sock`;
  if (Buffer.byteLength(preferred, "utf8") <= CORE_MAX_SOCKET_PATH) return preferred;
  return `/tmp/nxc-${uid}/${fnv1a64(Buffer.from(canonicalData, "utf8"))}/core.sock`;
}
function localWindowId(coreId) {
  const m = /^[a-z][a-z0-9]*:(\d+)$/.exec(coreId);
  return m ? m[1].padStart(4, "0") : coreId;
}
var clean = (s) => String(s ?? "").replace(/[\t\r\n]+/g, " ");
var toDeskWin = (w) => ({ id: localWindowId(w.id), app: w.app, title: w.title ?? "", ...w.pid ? { pid: w.pid } : {}, x: w.at[0], y: w.at[1], w: w.size[0], h: w.size[1], ...w.minimized ? { min: true } : {} });
var toStackWin = (w, layers) => ({ id: localWindowId(w.id), app: w.app, ...w.pid ? { pid: w.pid } : {}, title: w.title ?? "", x: w.at[0], y: w.at[1], w: w.size[0], h: w.size[1], ...w.minimized ? { min: true } : {}, ...layers ? { layer: w.layer } : {} });
var windowsText = (r) => r.windows.map((w) => `${localWindowId(w.id)}	${clean(w.title)}	${w.at[0]},${w.at[1]} ${w.size[0]}x${w.size[1]}	${clean(w.app)}`).join("\n") || "(no visible windows)";
function coreAxEl(row, path) {
  const secure = typeof row.hidden === "string";
  const [cx, cy] = row.at ?? [0, 0], [w, h] = row.size ?? [0, 0];
  const role = String(row.role ?? "Unknown");
  return {
    p: path,
    r: role.startsWith("AX") ? role : `AX${role}`,
    ...secure ? { sr: "AXSecureTextField" } : {},
    t: String(row.name ?? ""),
    d: "",
    v: secure ? "" : String(row.value ?? ""),
    x: cx - Math.floor(w / 2),
    y: cy - Math.floor(h / 2),
    w,
    h,
    e: true,
    ...row.focused ? { f: true } : {}
  };
}
var MODS = { ctrl: "ctrl", control: "ctrl", shift: "shift", alt: "alt", option: "alt", opt: "alt", cmd: "meta", command: "meta", meta: "meta", super: "meta", win: "meta", windows: "meta" };
var NAMED = {
  return: "Enter",
  enter: "Enter",
  tab: "Tab",
  escape: "Escape",
  esc: "Escape",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  up: "ArrowUp",
  arrowup: "ArrowUp",
  down: "ArrowDown",
  arrowdown: "ArrowDown",
  left: "ArrowLeft",
  arrowleft: "ArrowLeft",
  right: "ArrowRight",
  arrowright: "ArrowRight",
  home: "Home",
  end: "End",
  page_up: "PageUp",
  pageup: "PageUp",
  prior: "PageUp",
  page_down: "PageDown",
  pagedown: "PageDown",
  next: "PageDown",
  insert: "Insert",
  space: " "
};
for (let i = 1; i <= 12; i++) NAMED[`f${i}`] = `F${i}`;
function coreKey(combo) {
  const parts = combo.trim().split("+").map((s) => s.trim());
  if (parts.length > 1 && parts[parts.length - 1] === "" && parts[parts.length - 2] === "") {
    parts.pop();
    parts[parts.length - 1] = "+";
  }
  const raw = parts.pop() ?? "";
  const modifiers = [];
  for (const w of parts) {
    const m = MODS[w.toLowerCase()];
    if (!m) throw new Error(`"${w}" in "${combo}" is not a modifier (ctrl, shift, alt, cmd)`);
    if (!modifiers.includes(m)) modifiers.push(m);
  }
  const key = [...raw].length === 1 ? raw : NAMED[raw.toLowerCase()];
  if (!key) throw new Error(`the key "${raw}" is not available on the native core backend (a single character, Return, Tab, Escape, arrows, Page_Up, Page_Down, Home, End, F1 to F12, space, BackSpace, Delete)`);
  return { key, modifiers };
}
var CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b) {
  let c = 4294967295;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
function pngFromBgrx(src, sw, sh, w, h, region) {
  if (src.length !== sw * sh * 4) throw new Error(`the capture of the desktop core is ${src.length} bytes, not ${sw}x${sh} at 4 bytes a pixel`);
  const clamp = (v, hi) => Math.max(0, Math.min(hi, Math.round(v)));
  const [x1, y1, x2, y2] = region ? [clamp(region[0], sw), clamp(region[1], sh), clamp(region[2], sw), clamp(region[3], sh)] : [0, 0, sw, sh];
  const cw = x2 - x1, ch = y2 - y1;
  if (cw < 1 || ch < 1 || !(w >= 1 && h >= 1)) throw new Error("the capture region is empty");
  const W = Math.round(w), H = Math.round(h);
  const spans = (n, from, len) => Array.from({ length: n }, (_, i) => {
    const a = from + Math.floor(i * len / n);
    return [a, Math.max(a + 1, from + Math.floor((i + 1) * len / n))];
  });
  const xs = spans(W, x1, cw), ys = spans(H, y1, ch);
  const raw = Buffer.alloc(H * (1 + W * 3));
  let o = 0;
  for (let j = 0; j < H; j++) {
    raw[o++] = 0;
    const [ya, yb] = ys[j];
    for (let i = 0; i < W; i++) {
      const [xa, xb] = xs[i];
      let r = 0, g = 0, b = 0;
      for (let y = ya; y < yb; y++) for (let p = (y * sw + xa) * 4, end = (y * sw + xb) * 4; p < end; p += 4) {
        b += src[p];
        g += src[p + 1];
        r += src[p + 2];
      }
      const n = (xb - xa) * (yb - ya);
      raw[o++] = Math.round(r / n);
      raw[o++] = Math.round(g / n);
      raw[o++] = Math.round(b / n);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head[8] = 8;
  head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 3 })), chunk("IEND", Buffer.alloc(0))]);
}
var NATIVE_CORE_CAPABILITIES = {
  // Linux: the core reads the X display only. It has no act side there and reads no element tree.
  x11: { capture: "yes", cheap_hash: "no", front_sig: "yes", input_mouse: "no", input_keys: "no", type_unicode: "no", paste: "no", scroll: "no", drag: "no", windows_list: "yes", window_focus: "no", state_snapshot: "yes", element_scan: "no", element_press: "no", element_set_value: "no", menu_by_name: "no", region_capture: "yes", system_dialog_detect: "no", dpi_aware: "no", window_stack: "yes" },
  // macOS: a default build of the core reads windows and elements only: no capture, no input.
  macos: { capture: "no", cheap_hash: "no", front_sig: "untested", input_mouse: "no", input_keys: "no", type_unicode: "no", paste: "no", scroll: "no", drag: "no", windows_list: "untested", window_focus: "no", state_snapshot: "untested", element_scan: "untested", element_press: "no", element_set_value: "no", menu_by_name: "no", region_capture: "no", system_dialog_detect: "no", dpi_aware: "untested", window_stack: "untested" }
};

export {
  NATIVE_CORE_PROTOCOL_VERSION,
  CORE_MAX_REQUEST,
  CORE_MAX_REPLY,
  CORE_DEFAULT_TIMEOUT_MS,
  CORE_MAX_SOCKET_PATH,
  START_HINT,
  encodeCoreRequest,
  parseCoreReply,
  LineSplitter,
  CoreRefusal,
  refusalOf,
  fnv1a64,
  coreSocketForData,
  localWindowId,
  toDeskWin,
  toStackWin,
  windowsText,
  coreAxEl,
  coreKey,
  pngFromBgrx,
  NATIVE_CORE_CAPABILITIES
};
//# sourceMappingURL=chunk-IMYRA4VV.js.map

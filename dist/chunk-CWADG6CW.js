import {
  own
} from "./chunk-DAFMYE6V.js";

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
var CORE_REASONS = {
  stopped: "the core's stop switch is on: stop this task and tell the user, only they can lift it",
  bad_token: "the core does not accept the token: do not retry, tell the user a new caller token is needed",
  revoked: "the token was revoked: stop and tell the user",
  expired: "the token has expired: do not retry, tell the user",
  wrong_class: "this is an owner token and a caller token is needed: tell the user",
  not_owner: "only the owner of the core may do this",
  unknown_verb: "the core does not know this request: the core or this package needs an update",
  unsupported: "the core cannot do this: find another way",
  scope: "the token has no permission for this kind of call: do not retry, tell the user",
  no_platform: "the core cannot reach the desktop: tell the user",
  no_act_side: "this core only reads on this system: nothing can be clicked or typed through it",
  bad_args: "the request was not accepted as written: correct the arguments, nothing was done",
  runaway: "the same call was repeated too often: stop repeating it and scan the window to see what it already did",
  no_scan: "scan the window first, then use a ref from that scan",
  stale: "the window or element changed since the scan: scan again",
  no_target: "there is no target: scan the window you mean and act on a ref from it",
  app_scope: "this token may not use that application: do not retry",
  window_scope: "this token may not use that window: do not retry",
  launch_not_allowed: "that application is not on the core's launch list: do not retry",
  act_not_allowed: "that application is not on the act list, so nothing may be done in it: do not retry",
  act_never_listed: "this application may not be driven: stop, do not retry (three such refusals in a minute revoke the token)",
  secure_field: "that is a password or other secure field and an agent never types there: ask the user to do it",
  focus_unknown: "the keyboard focus cannot be read: scan the window and address the field by its ref",
  focus_changed: "the focus moved while typing, so part of the text may be in the field: read it before doing anything else",
  not_front: "the target's window is not in front: focus it, scan it, then try again",
  covered: "a sheet, dialog or other window is on top: scan that window (the windows action lists it), deal with it, then scan this one again",
  uncertain: "an earlier call of this kind has an unknown outcome: read again (scan) before repeating, do not retry blindly",
  needs_approval: "the owner of the core must approve this call: it was not done",
  approval_pending: "the owner has not decided yet: it was not done, wait",
  approval_denied: "the owner said no: do not retry",
  approval_expired: "the approval expired: it was not done, asking again starts a new one",
  approval_used: "the approval was already used (one approval, one call): it was not done",
  approval_mismatch: "the call or the screen differs from what was approved: it was not done",
  approval_unknown: "there is no such approval: it was not done",
  too_many_pending: "too many approvals are waiting for the owner: wait",
  log_failed: "the core could not write its log, so nothing was done: tell the user",
  platform_error: "the system refused or failed the call: scan again before repeating",
  internal: "the core failed internally: scan again before repeating",
  bad_request: "the core did not understand the request: the core or this package needs an update",
  too_large: "the request is too long: send less text in one call",
  busy: "the core has too many connections: try again shortly"
};
var CORE_UNKNOWN_OUTCOME = "the outcome is UNKNOWN: read again before repeating, do not retry blindly";
var CORE_WORDS_DROPPED = "(the core's own words were dropped: they could not be made safe)";
var NOT_RETRYABLE = "the core refused and nothing says it may be retried";
var coreReason = (code) => own(CORE_REASONS, code);
function refusalOf(what, e, clean2 = (s) => s) {
  const code = codeOf(e, clean2);
  try {
    return wordedRefusal(what, code, e, clean2);
  } catch {
    return wordlessRefusal(what, code, e);
  }
}
function codeOf(e, clean2) {
  try {
    const code = String(e.code);
    if (!/^[a-z0-9_]{1,40}$/i.test(code)) return "unknown";
    return Object.hasOwn(CORE_REASONS, code) || code === "no_result" || clean2(code) === code ? code : "unknown";
  } catch {
    return "unknown";
  }
}
var CORE_MAX_WORDS = 4e3;
function boundedClean(raw, max, clean2) {
  if (raw.length <= max) return clean2(raw);
  if (clean2("") === "<text>") return "<text>";
  let out = clean2(raw.slice(0, max + 256));
  if (!/<(text|token)>$/.test(out)) out = out.slice(0, -256);
  return `${out.slice(0, max)}... (cut at ${max.toLocaleString("en-US")} of ${raw.length.toLocaleString("en-US")} characters)`;
}
function wordlessRefusal(what, code, e) {
  let kind = "", raw = "";
  try {
    kind = String(e.data?.kind ?? "").toLowerCase();
  } catch {
  }
  try {
    raw = String(e.message ?? "");
  } catch {
  }
  const unknown = code !== "uncertain" && (kind === "uncertain" || kind === "timeout" || /outcome is unknown/i.test(raw));
  const head = unknown ? `the desktop core could not say whether ${what} was done (${code})` : `the desktop core refused ${what} (${code})`;
  return new CoreRefusal(`${code}: ${unknown ? CORE_UNKNOWN_OUTCOME : coreReason(code) ?? NOT_RETRYABLE} \u2014 ${head} ${CORE_WORDS_DROPPED}`, code);
}
function wordedRefusal(what, code, e, clean2) {
  const raw = String(e.message ?? "").trim();
  const msg = boundedClean(raw, CORE_MAX_WORDS, clean2);
  const kind = String(e.data?.kind ?? "").toLowerCase();
  const unknown = code !== "uncertain" && (kind === "uncertain" || kind === "timeout" || /outcome is unknown/i.test(raw));
  const head = unknown ? `the desktop core could not say whether ${what} was done (${code})` : `the desktop core refused ${what} (${code})`;
  let tail = "";
  if (code === "needs_approval") tail = ` (approval ${boundedClean(String(e.data?.approval ?? "?"), 200, clean2)}: a person with the core's owner token decides; this backend cannot approve, and the call was not done. A caller token with a standing grant for this verb runs it without asking.)`;
  else if (code === "scope") tail = " (the scopes of a token are chosen when it is made)";
  if (what === "screenshot") return new CoreRefusal(`${head}: ${msg}${tail}`, code, e.data);
  const say = unknown ? CORE_UNKNOWN_OUTCOME : coreReason(code) ?? NOT_RETRYABLE;
  return new CoreRefusal(`${code}: ${say} \u2014 ${head}: ${msg}${tail}`, code, e.data);
}
function noResult(what, act) {
  return new CoreRefusal(`no_result: the core said ok and gave no result: the outcome is unknown; read again before repeating, do not retry blindly (${what})${act ? ". The act may or may not have happened: scan before repeating." : ""}`, "no_result");
}
var SCRUB_MAX_TEXT = 1e5;
var WORD_CHAR = /[\p{L}\p{N}_]/u;
function fold(s) {
  if (!/[^\x00-\x7f]/.test(s)) return s.toLowerCase();
  let out = "";
  for (const c of s) {
    const both = c.toUpperCase().toLowerCase(), low = c.toLowerCase();
    out += both.length === c.length ? both : low.length === c.length ? low : c;
  }
  return out;
}
var wordEndsAt = (s, end) => end > 0 && WORD_CHAR.test(String.fromCodePoint(s.codePointAt(end > 1 && s.codePointAt(end - 2) > 65535 ? end - 2 : end - 1)));
var wordStartsAt = (s, start) => start < s.length && WORD_CHAR.test(String.fromCodePoint(s.codePointAt(start)));
function replaceFolded(s, needle, alone) {
  const hay = fold(s);
  let res = "", done = 0, at = 0;
  for (let i = hay.indexOf(needle, at); i !== -1; i = hay.indexOf(needle, at)) {
    const end = i + needle.length;
    if (alone && (wordEndsAt(s, i) || wordStartsAt(s, end))) {
      at = i + 1;
      continue;
    }
    res += s.slice(done, i) + "<text>";
    done = at = end;
  }
  return res + s.slice(done);
}
var SCRUB_MIN_END_PIECE = 6;
var SCRUB_MIN_PIECE = 12;
function scrubText(message, texts) {
  let out = message;
  for (const t of texts) {
    if (!t) continue;
    if (t.length > SCRUB_MAX_TEXT) return "<text>";
    const forms = [.../* @__PURE__ */ new Set([t, JSON.stringify(t).slice(1, -1), t.trim()])].filter(Boolean).sort((a, b) => b.length - a.length);
    const spellings = (f) => [.../* @__PURE__ */ new Set([fold(f), fold(f.toLowerCase()), fold(f.toUpperCase())])];
    const needles = [...new Set(forms.flatMap(spellings))].sort((a, b) => b.length - a.length);
    for (const n of needles) out = replaceFolded(out, n, n.length < 6);
    const N = SCRUB_MIN_PIECE;
    for (const f of forms) {
      if (f.length <= N) continue;
      const grams = /* @__PURE__ */ new Set();
      for (const s of spellings(f)) for (let i2 = 0; i2 + N <= s.length; i2++) grams.add(s.slice(i2, i2 + N));
      const hay = fold(out);
      let res = "", i = 0;
      while (i < out.length) {
        if (!grams.has(hay.slice(i, i + N))) {
          res += out[i++];
          continue;
        }
        let j = i + N;
        while (j < out.length && grams.has(hay.slice(j - N + 1, j + 1))) j++;
        res += "<text>";
        i = j;
      }
      out = res;
    }
    for (let len = N - 1; len >= SCRUB_MIN_END_PIECE; len--) {
      const ends = new Set(forms.filter((f) => f.length > len).flatMap((f) => [f.slice(0, len), f.slice(-len)]).filter((p) => p.trim()).flatMap(spellings));
      for (const n of ends) out = replaceFolded(out, n, false);
    }
  }
  return out;
}
var captureRunOk = (v) => typeof v === "string" && /^(?!\.)[A-Za-z0-9._-]{1,40}$/.test(v);
var captureTaskOk = (v) => typeof v === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(v);
var captureStepOk = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1e6;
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
function stateWords(raw) {
  let words = [];
  if (Array.isArray(raw)) words = raw;
  else if (raw && typeof raw === "object") {
    words = Object.entries(raw).map(([name, v]) => {
      const k = name.toLowerCase();
      if (k === "enabled") return v === false ? "disabled" : null;
      if (v === true) return k;
      return v === false && k === "checked" ? "unchecked" : v === false && k === "expanded" ? "collapsed" : null;
    });
  }
  return words.filter((w) => typeof w === "string").map((w) => w.toLowerCase()).filter((w) => /^[a-z][a-z_-]{0,23}$/.test(w)).slice(0, 8);
}
function coreAxEl(row, path) {
  const secure = typeof row.hidden === "string";
  const [cx, cy] = row.at ?? [0, 0], [w, h] = row.size ?? [0, 0];
  const role = String(row.role ?? "Unknown").replace(/^AX/, "");
  const cut = !secure && row.value_truncated === true && typeof row.value_chars === "number" ? row.value_chars : 0;
  const st = stateWords(row.states);
  return {
    p: path,
    ...row.ref ? { ref: String(row.ref) } : {},
    ...row.id ? { cid: String(row.id) } : {},
    r: role,
    ...secure ? { sr: "SecureTextField" } : {},
    t: String(row.name ?? ""),
    d: "",
    v: secure ? "" : String(row.value ?? ""),
    ...cut ? { vc: cut } : {},
    x: cx - Math.floor(w / 2),
    y: cy - Math.floor(h / 2),
    w,
    h,
    e: !st.includes("disabled"),
    ...row.focused || st.includes("focused") ? { f: true } : {},
    ...st.length ? { st } : {}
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
    const m = own(MODS, w.toLowerCase());
    if (!m) throw new Error(`"${w}" in "${combo}" is not a modifier (ctrl, shift, alt, cmd)`);
    if (!modifiers.includes(m)) modifiers.push(m);
  }
  const key = [...raw].length === 1 ? raw : own(NAMED, raw.toLowerCase());
  if (!key) throw new Error(`${/^f\d{1,3}$/i.test(raw) ? `the key "${raw}"` : `that is not a key name (${[...raw].length} characters); it`} is not available on the native core backend (a single character, Return, Tab, Escape, arrows, Page_Up, Page_Down, Home, End, F1 to F12, space, BackSpace, Delete). Text is sent with {action:"type", text} (or paste), not with key. Nothing was sent.`);
  return { key, modifiers };
}
var isPrintableKey = (k) => [...k.key].length === 1 && !k.modifiers.some((m) => m !== "shift");
function coreKeys(combo) {
  const all = combo.trim().split(/\s+/).filter(Boolean).map(coreKey);
  const n = all.filter(isPrintableKey).length;
  if (n > 1) throw new Error(`key is for real keys (Return, Tab, arrows, ctrl+s); ${n} printable characters would each be a separate key press: send text with {action:"type", text} (or paste). Nothing was sent.`);
  return all;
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
  CORE_REASONS,
  CORE_UNKNOWN_OUTCOME,
  CORE_WORDS_DROPPED,
  coreReason,
  refusalOf,
  CORE_MAX_WORDS,
  boundedClean,
  noResult,
  SCRUB_MAX_TEXT,
  SCRUB_MIN_END_PIECE,
  SCRUB_MIN_PIECE,
  scrubText,
  captureRunOk,
  captureTaskOk,
  captureStepOk,
  fnv1a64,
  coreSocketForData,
  localWindowId,
  toDeskWin,
  toStackWin,
  windowsText,
  coreAxEl,
  coreKey,
  isPrintableKey,
  coreKeys,
  pngFromBgrx,
  NATIVE_CORE_CAPABILITIES
};
//# sourceMappingURL=chunk-CWADG6CW.js.map

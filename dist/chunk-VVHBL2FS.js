import {
  CORE_DEFAULT_TIMEOUT_MS,
  CORE_MAX_WORDS,
  CORE_UNKNOWN_OUTCOME,
  CoreRefusal,
  LineSplitter,
  NATIVE_CORE_PROTOCOL_VERSION,
  START_HINT,
  boundedClean,
  captureRunOk,
  captureStepOk,
  captureTaskOk,
  coreAxEl,
  coreKeys,
  coreSocketForData,
  encodeCoreRequest,
  localWindowId,
  noResult,
  parseCoreReply,
  pngFromBgrx,
  refusalOf,
  scrubText,
  toDeskWin,
  toStackWin,
  windowsText
} from "./chunk-VN7ZNZIH.js";

// src/backends/native-core.ts
import fs from "node:fs";
import net from "node:net";
import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
function nativeCoreLever(env = process.env) {
  const v = (env.NEXUS_DESKTOP_CORE ?? "").trim().toLowerCase();
  if (["", "0", "false", "off", "no"].includes(v)) return false;
  if (["1", "true", "on", "yes"].includes(v)) return true;
  throw new Error(`NEXUS_DESKTOP_CORE="${v.slice(0, 20)}" is not understood: set it to 1 to use the Nexus desktop core, or unset it. Nothing was started.`);
}
var uidNow = () => typeof process.getuid === "function" ? process.getuid() : -1;
function resolveNativeCoreConfig(env = process.env, o = {}) {
  let socketPath = o.socketPath ?? env.NEXUS_DESKTOP_CORE_SOCKET ?? "";
  const data = env.NEXUS_DESKTOP_CORE_DATA ?? "";
  if (!socketPath && data) {
    let canon;
    try {
      canon = fs.realpathSync(data);
    } catch {
      throw new Error(`the desktop core's data folder ${data} (NEXUS_DESKTOP_CORE_DATA) does not exist. ${START_HINT}`);
    }
    socketPath = coreSocketForData(canon, uidNow());
  }
  if (!socketPath) throw new Error(`NEXUS_DESKTOP_CORE is set but the core's socket is not: set NEXUS_DESKTOP_CORE_SOCKET or NEXUS_DESKTOP_CORE_DATA. ${START_HINT}`);
  if (!path.isAbsolute(socketPath)) throw new Error(`the desktop core's socket must be an absolute path of a unix socket, not ${JSON.stringify(socketPath)} (there is no network address here). ${START_HINT}`);
  const tokenFile = o.tokenFile ?? env.NEXUS_DESKTOP_CORE_TOKEN_FILE ?? "";
  if (!tokenFile) throw new Error(`NEXUS_DESKTOP_CORE is set but there is no token: set NEXUS_DESKTOP_CORE_TOKEN_FILE to a file holding a caller token. ${START_HINT}`);
  const t = Number(o.timeoutMs ?? env.NEXUS_DESKTOP_CORE_TIMEOUT_MS ?? CORE_DEFAULT_TIMEOUT_MS);
  return { socketPath, tokenFile, timeoutMs: Number.isFinite(t) && t > 0 ? Math.max(50, Math.min(6e5, t)) : CORE_DEFAULT_TIMEOUT_MS };
}
var octal = (mode) => (mode & 511).toString(8).padStart(4, "0");
function checkCoreSocket(socketPath) {
  let st;
  try {
    st = fs.lstatSync(socketPath);
  } catch (e) {
    throw new Error(e?.code === "ENOENT" ? `no desktop core is running: there is no socket at ${socketPath}. ${START_HINT}` : `the desktop core's socket ${socketPath} cannot be read (${e?.code ?? "error"}). ${START_HINT}`);
  }
  if (!st.isSocket()) throw new Error(`${socketPath} is not a unix socket: refused, nothing was sent. ${START_HINT}`);
  if (uidNow() >= 0 && st.uid !== uidNow()) throw new Error(`the socket ${socketPath} belongs to another user: refused, nothing was sent.`);
  if (st.mode & 63) throw new Error(`the socket ${socketPath} is open to other users (mode ${octal(st.mode)}): it must be for its owner only. Refused, nothing was sent.`);
}
function readCoreToken(file) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
  } catch (e) {
    throw new Error(e?.code === "ENOENT" ? `the token file ${file} does not exist. ${START_HINT}` : e?.code === "ELOOP" ? `the token file ${file} is a symbolic link: refused, nothing was sent.` : `the token file ${file} cannot be opened (${e?.code ?? "error"}). Nothing was sent.`);
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw new Error(`the token file ${file} is not a plain file: refused, nothing was sent.`);
    if (uidNow() >= 0 && st.uid !== uidNow()) throw new Error(`the token file ${file} belongs to another user: refused, nothing was sent.`);
    if (st.mode & 63) throw new Error(`the token file ${file} can be read or written by other users (mode ${octal(st.mode)}): it must be for its owner only (chmod 600). Refused, nothing was sent.`);
    const buf = Buffer.alloc(1024);
    const token = buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).toString("utf8").trim();
    if (!token || token.length > 256 || /\s/.test(token)) throw new Error(`the token file ${file} does not hold exactly one token. Nothing was sent.`);
    return token;
  } finally {
    fs.closeSync(fd);
  }
}
var unreadableReply = (e) => Object.assign(e, { unreadableReply: true });
var Closed = class extends Error {
  constructor() {
    super("the desktop core closed the connection");
    this.name = "Closed";
  }
};
var unreadableAnswer = (what) => new CoreRefusal(`no_result: the core's answer could not be read (${what}): the outcome is unknown; read again before repeating, do not retry blindly`, "no_result");
var isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);
var isPair = (v) => Array.isArray(v) && v.length >= 2 && v.every((n) => typeof n === "number");
var scalars = (o, fields) => fields.every((f) => o[f] === null || typeof o[f] !== "object");
function checkRoster(r) {
  const good = Array.isArray(r?.windows) && Array.isArray(r?.displays) && scalars(r, ["front", "count"]) && r.displays.every((d) => isRecord(d) && typeof d.w === "number" && typeof d.h === "number" && scalars(d, ["x", "y"])) && r.windows.every((w) => isRecord(w) && typeof w.id === "string" && typeof w.app === "string" && (w.title === null || w.title === void 0 || typeof w.title === "string") && isPair(w.at) && isPair(w.size) && scalars(w, ["pid", "layer"]));
  if (!good) throw unreadableAnswer("the window list");
  return r;
}
function readElement(row, path2, what) {
  if (!isRecord(row) || row.at != null && !isPair(row.at) || row.size != null && !isPair(row.size) || !scalars(row, ["ref", "id", "role", "name", "value", "hidden", "value_truncated", "value_chars", "focused"])) throw unreadableAnswer(what);
  try {
    return coreAxEl(row, path2);
  } catch {
    throw unreadableAnswer(what);
  }
}
var NO_PICTURE = /* @__PURE__ */ new Set(["no_platform", "scope"]);
var NativeCoreClient = class {
  constructor(cfg, env = process.env) {
    this.cfg = cfg;
    this.env = env;
  }
  sock = null;
  pending = null;
  nextId = 1;
  chain = Promise.resolve();
  /** the answer of `hello` on the current or last connection */
  hello = null;
  /** connections opened so far */
  connects = 0;
  blind = null;
  /** the refusal, while the connection on which the core refused a screen capture is the current one: the automatic captures are then not asked for */
  noShots() {
    return this.blind && this.blind.connects === this.connects ? this.blind : null;
  }
  noteCapture(refusal) {
    if (refusal === void 0) {
      this.blind = null;
      return;
    }
    if (refusal instanceof CoreRefusal && NO_PICTURE.has(refusal.code)) this.blind = { connects: this.connects, code: refusal.code, words: refusal.message.slice(0, 500), said: !!this.noShots()?.said };
  }
  calls = new AsyncLocalStorage();
  steps = /* @__PURE__ */ new Map();
  // the last step of each run
  /** A tool call: every request made inside `fn` carries the same ids and the same step. */
  withCapture(args, fn) {
    const call = { args, sent: {}, bad: [] };
    return this.calls.run(call, () => fn(call));
  }
  /** the ids of the tool call that is running, when there is one */
  current() {
    return this.calls.getStore();
  }
  captureWire() {
    const call = this.calls.getStore() ?? { args: {}, sent: {}, bad: [] };
    if (call.wire) return call.wire;
    const wire = {};
    const take = (name, given, fromEnv, good) => {
      const v = given ?? (fromEnv || void 0);
      if (v === void 0 || v === "") return;
      if (good(v)) {
        wire[`_${name}`] = v;
        call.sent[name] = v;
      } else call.bad.push(name);
    };
    take("run", call.args.run, this.env.NEXUS_DESKTOP_CORE_RUN, captureRunOk);
    take("task_id", call.args.task_id, this.env.NEXUS_DESKTOP_CORE_TASK_ID, captureTaskOk);
    const run = call.sent.run;
    let step = call.args.step;
    if (step === void 0 && run !== void 0) step = (this.steps.get(run) ?? 0) + 1;
    if (step !== void 0) {
      if (captureStepOk(step)) {
        wire._step = step;
        call.sent.step = step;
        if (run !== void 0) this.steps.set(run, step);
      } else call.bad.push("step");
    }
    return call.wire = wire;
  }
  drop(err) {
    const s = this.sock;
    this.sock = null;
    const p = this.pending;
    this.pending = null;
    s?.destroy();
    if (p) p.reject(err ?? new Closed());
  }
  close() {
    this.drop();
  }
  open(ms) {
    checkCoreSocket(this.cfg.socketPath);
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ path: this.cfg.socketPath });
      const lines = new LineSplitter();
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error(`the desktop core did not accept a connection within ${ms} ms`));
      }, ms);
      sock.once("connect", () => {
        clearTimeout(timer);
        this.sock = sock;
        this.connects++;
        sock.unref();
        resolve();
      });
      sock.on("error", (e) => {
        clearTimeout(timer);
        if (this.sock === sock) this.drop();
        reject(new Error(e?.code === "ECONNREFUSED" ? `no desktop core answers on ${this.cfg.socketPath} (a socket left over from an earlier run). ${START_HINT}` : `cannot connect to the desktop core at ${this.cfg.socketPath} (${e?.code ?? "error"}). ${START_HINT}`));
      });
      sock.on("end", () => {
        if (this.sock === sock) this.drop();
      });
      sock.on("close", () => {
        if (this.sock === sock) this.drop();
      });
      sock.on("data", (d) => {
        if (this.sock !== sock) return;
        let got;
        try {
          got = lines.push(d);
        } catch (e) {
          return this.drop(unreadableReply(e));
        }
        for (const line of got) {
          const r = parseCoreReply(line);
          if (!r) return this.drop(unreadableReply(new Error("the desktop core sent a line that is not a reply of its protocol; the connection was closed")));
          if (r.v !== NATIVE_CORE_PROTOCOL_VERSION) return this.drop(unreadableReply(versionRefusal(r.v)));
          const p = this.pending;
          if (p && (r.id === p.id || r.id === null && !r.ok)) {
            this.pending = null;
            p.resolve(r);
          }
        }
      });
    });
  }
  exchange(op, args, token, ms) {
    const sock = this.sock;
    if (!sock || sock.destroyed || sock.readableEnded) {
      this.drop();
      return Promise.reject(new Closed());
    }
    const id = this.nextId++;
    const line = encodeCoreRequest({ v: NATIVE_CORE_PROTOCOL_VERSION, id, op, ...token ? { token } : {}, args });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending?.id === id) this.drop(Object.assign(new Error(`the desktop core did not answer within ${ms} ms`), { name: "Timeout" }));
      }, ms);
      this.pending = { id, resolve: (r) => {
        clearTimeout(timer);
        resolve(r);
      }, reject: (e) => {
        clearTimeout(timer);
        reject(e);
      } };
      sock.write(line, (err) => {
        if (err && this.pending?.id === id) this.drop();
      });
    });
  }
  async connect(ms, token) {
    await this.open(ms);
    const r = await this.exchange("hello", {}, void 0, ms);
    if (!r.ok) {
      const e = r.error;
      this.drop();
      const clean = (w) => w.split(token).join("<token>");
      let words = "";
      try {
        words = String(e.message);
      } catch {
      }
      if (/protocol version/i.test(words)) throw new CoreRefusal(`the desktop core refused the handshake: ${boundedClean(words, CORE_MAX_WORDS, clean)}. This package speaks protocol version ${NATIVE_CORE_PROTOCOL_VERSION}: update one of them.`, "version");
      throw refusalOf("the connection", e, clean);
    }
    if (!r.result) {
      this.drop();
      throw new CoreRefusal("no_result: the core said ok to the handshake and gave no result; nothing else was sent", "no_result");
    }
    if (r.result.protocol !== NATIVE_CORE_PROTOCOL_VERSION) {
      this.drop();
      throw versionRefusal(r.result?.protocol);
    }
    this.hello = r.result;
  }
  /** `act` = the request changes the desktop: it is sent once, and a lost answer is reported as unknown, never retried. */
  call(op, args, o) {
    if (op === "tree") args = { ...args, ...this.captureWire() };
    else if (op === "act") args = { ...args, args: { ...args.args, ...this.captureWire() } };
    const typed = args.args?.text;
    const texts = typeof typed === "string" ? [typed] : [];
    const run = async () => {
      const token = readCoreToken(this.cfg.tokenFile);
      const ms = o.timeoutMs ?? this.cfg.timeoutMs;
      const unknown = o.act ? ` Whether ${o.what} was done is NOT known: read the screen again before repeating.` : "";
      const lost = (m) => new Error(o.act ? `uncertain: ${CORE_UNKNOWN_OUTCOME} \u2014 ${m}${unknown}` : m);
      try {
        if (!this.sock) await this.connect(ms, token);
        else if (o.act) {
          try {
            const p2 = await this.exchange("hello", {}, void 0, ms);
            if (!p2.ok) throw new Closed();
          } catch (e) {
            if (!(e instanceof Closed)) throw e;
            this.drop();
            await this.connect(ms, token);
          }
        }
      } catch (e) {
        if (e instanceof Closed) throw new Error(`the desktop core closed the connection; ${o.what} was not sent. ${START_HINT}`);
        if (e?.name === "Timeout") throw new Error(`${e.message}; ${o.what} was not sent`);
        throw e;
      }
      let reply;
      try {
        try {
          reply = await this.exchange(op, args, token, ms);
        } catch (e) {
          if (!(e instanceof Closed) || o.act) throw e;
          await this.connect(ms, token);
          reply = await this.exchange(op, args, token, ms);
        }
      } catch (e) {
        if (e instanceof Closed) throw lost(`the desktop core closed the connection before it answered ${o.what}.`);
        if (e?.name === "Timeout") throw lost(`${e.message} (${o.what}).`);
        if (o.act && e?.unreadableReply) throw lost(`the answer to ${o.what} could not be read: ${e.message}.`);
        throw e;
      }
      if (!reply.ok) {
        const e = refusalOf(o.what, reply.error, (words) => scrubText(words.split(token).join("<token>"), texts));
        throw new CoreRefusal(e.message, e.code);
      }
      const r = reply.result;
      if (!r || typeof r !== "object" || !r.result || typeof r.result !== "object") throw noResult(o.what);
      return r;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => void 0);
    return p;
  }
};
var versionRefusal = (v) => new CoreRefusal(`the desktop core speaks protocol version ${/^\d{1,6}$/.test(String(v)) || v === void 0 ? String(v) : "unknown"}; this package speaks version ${NATIVE_CORE_PROTOCOL_VERSION}. Nothing else was sent: update the core or the package.`, "version");
function nativeCoreBackend(apps, o = {}) {
  const env = o.env ?? process.env;
  const platform = o.platform ?? process.platform;
  if (platform === "win32") throw new Error("the native core backend has no Windows side yet: unset NEXUS_DESKTOP_CORE to use the Windows backend. Nothing was started.");
  const cfg = resolveNativeCoreConfig(env, o);
  checkCoreSocket(cfg.socketPath);
  readCoreToken(cfg.tokenFile);
  const client = new NativeCoreClient(cfg, env);
  const mac = platform === "darwin";
  const name = `${mac ? "macos" : "x11"} native core`;
  const notAvailable = (what) => new Error(`${what} is not available on this backend (${name}): the desktop core does not offer it. Nothing was sent.`);
  const roster = async () => checkRoster((await client.call("roster", {}, { what: "the window list" })).result);
  const verb = async (v, args, o2 = {}) => (await client.call("act", { verb: v, args }, { what: v, ...o2 })).result;
  const act = (v, args, timeoutMs) => verb(v, args, { act: true, ...timeoutMs ? { timeoutMs } : {} });
  const front = (r) => r.windows.find((w) => w.id === r.front);
  const int = (n) => Math.round(n);
  const findWindow = (r, target, title) => {
    const t = target.toLowerCase(), has = (w) => !title || (w.title ?? "").toLowerCase().includes(title.toLowerCase());
    const rows = r.windows.filter((w) => !w.own);
    return rows.find((w) => (w.id === target || localWindowId(w.id) === target || /^\d+$/.test(target) && Number(localWindowId(w.id)) === Number(target)) && has(w)) ?? rows.find((w) => w.app.toLowerCase() === t && has(w)) ?? (title ? void 0 : rows.find((w) => !!t && (w.title ?? "").toLowerCase().includes(t)));
  };
  const b = {
    name,
    gated: true,
    client,
    async size() {
      const d = (await roster()).displays;
      const m = d.find((x) => x.x === 0 && x.y === 0) ?? d[0];
      if (!m) throw new Error("the desktop core reports no display");
      return { w: m.w, h: m.h };
    },
    async capture(w, h, region) {
      let c;
      try {
        c = await verb("screenshot", {}, { timeoutMs: Math.max(cfg.timeoutMs, 15e3) });
      } catch (e) {
        client.noteCapture(e);
        throw e;
      }
      client.noteCapture();
      if (!scalars(c, ["data_b64url", "format", "width", "height"])) throw unreadableAnswer("the screen capture");
      const bytes = Buffer.from(String(c.data_b64url ?? ""), "base64url");
      if (c.format === "raw_bgrx") return pngFromBgrx(bytes, Number(c.width), Number(c.height), w, h, region);
      if (c.format === "png" && !region && c.width === w && c.height === h) return bytes;
      throw new Error(`screen capture in the format ${JSON.stringify(String(c.format).slice(0, 20))} is not available on this backend (${name})`);
    },
    async frontSig() {
      return localWindowId((await roster()).front ?? "");
    },
    async frontFrame() {
      const f = front(await roster());
      return f ? [f.at[0], f.at[1], f.at[0] + f.size[0], f.at[1] + f.size[1]] : null;
    },
    async move(p) {
      await act("hover", { x: int(p.x), y: int(p.y) });
    },
    async click(p, button, count) {
      await act("click", { x: int(p.x), y: int(p.y), button, clickCount: count });
    },
    async drag() {
      throw notAvailable("drag");
    },
    async scroll(p, dir, amount) {
      await act("scroll", { x: int(p.x), y: int(p.y), direction: dir, amount: Math.max(1, Math.min(3e3, int(amount) * 100)) });
    },
    // one notch = 100 of the core's units
    async type(text, opts) {
      if (opts?.charDelayMs) throw notAvailable("typing with a delay between characters");
      const ms = cfg.timeoutMs + text.length * 20;
      if (opts?.via === "paste") {
        if (opts.pasteKey) throw notAvailable("a chosen paste key");
        await act("paste", { text }, ms);
        return;
      }
      await act("type", { text }, ms);
    },
    async key(combo) {
      for (const k of coreKeys(combo)) await act("keypress", { key: k.key, modifiers: k.modifiers });
    },
    // all are checked before the first is sent
    async cursor() {
      if (!o.pointer) throw notAvailable("the pointer position");
      return o.pointer();
    },
    async launch(app) {
      if (!apps.includes(app) || app.includes("|")) throw new Error(`"${app}" is not in the launch allow-list (${apps.join(", ")}); set NEXUS_BROWSER_DESKTOP_APPS to change it`);
      await act("execute", { command: app });
    },
    async windows() {
      return windowsText(await roster());
    },
    async windowStack() {
      const r = await roster();
      const rows = r.windows.filter((w) => !w.own).map((w) => toStackWin(w, mac));
      if (mac) {
        const f = front(r);
        rows.ctx = { displays: r.displays, ...f?.pid ? { frontPid: f.pid } : {}, ...f ? { frontApp: f.app } : {} };
      }
      return rows;
    },
    async state() {
      const r = await roster();
      const f = front(r);
      const windows = r.windows.map(toDeskWin);
      return { app: f?.app ?? "", window: f?.title ?? "", ...f ? { frontId: localWindowId(f.id) } : {}, windows, apps: [...new Set(windows.map((w) => w.app))], focus: null };
    },
    async focus(target, opts) {
      const w = findWindow(await roster(), target, opts?.title);
      if (!w) throw new Error(`no window matches ${JSON.stringify(target)}${opts?.title ? ` with the title ${JSON.stringify(opts.title)}` : ""} (the desktop core's window list)`);
      await act("windowAction", { action: "focus", windowId: w.id });
    },
    async close() {
      client.close();
    }
  };
  if (mac) {
    let scan = null;
    let scans = 0;
    const held = /* @__PURE__ */ new Map();
    const matching = (r, a, t) => {
      const rows = r.windows.filter((w) => !w.own && (!t || (w.title ?? "").toLowerCase().includes(t)));
      if (!a) return rows;
      const exact = rows.filter((w) => w.app.toLowerCase() === a);
      return exact.length ? exact : rows.filter((w) => w.app.toLowerCase().includes(a));
    };
    const appKey = (r, a) => a ? [...new Set(matching(r, a, "").map((w) => w.app.toLowerCase()))].sort().join("\n") : "";
    const frame = (w) => `${int(w.size[0])}x${int(w.size[1])} at ${int(w.at[0])},${int(w.at[1])}`;
    const named = (w) => `${w.title ? JSON.stringify(w.title.replace(/[\u0000-\u001f]+/g, " ").slice(0, 60)) : "(untitled)"} ${frame(w)}`;
    const listing = (lead, key, title, ws) => {
      held.set(key, { title, entries: ws.map((w) => ({ id: w.id, app: w.app, pid: w.pid ?? null, title: w.title ?? "", name: named(w) })) });
      const several = new Set(ws.map((x) => x.app)).size > 1;
      const rows = ws.map((w, i) => `#${i + 1} ${named(w)}${w.minimized ? " (minimised)" : ""}${several ? ` [${w.app.slice(0, 40)}]` : ""}`).join(", ");
      const range = ws.length === 1 ? "1" : ws.length === 2 ? "1 or 2" : `1 to ${ws.length}`;
      return new CoreRefusal(`${lead}${ws.length} window${ws.length === 1 ? " matches" : "s match"}: ${rows} (pass window: ${range}). Nothing was scanned: keep the same app and pass window: <number>`, "ambiguous_window");
    };
    const pickWindow = async (q) => {
      const given = q.window ?? "";
      if (!q.app && given === "") return null;
      const r = await roster(), a = (q.app ?? "").toLowerCase(), t = String(given).toLowerCase();
      const none = () => new Error(`no window matches ${JSON.stringify(q.app ?? "")} ${JSON.stringify(String(given))} (the desktop core's window list)`);
      if (a && !matching(r, a, "").length) throw none();
      const key = appKey(r, a), list = held.get(key);
      const byNumber = typeof given === "number" || /^\d{1,3}$/.test(given) && (!!list && Number(given) >= 1 && Number(given) <= list.entries.length || !matching(r, a, t).length);
      if (!byNumber) {
        const hits = matching(r, a, t);
        if (!hits.length) throw none();
        if (hits.length > 1) throw listing("", key, t, hits);
        return { w: hits[0] };
      }
      const n = Number(given), title = list?.title ?? "";
      const again = (lead) => {
        const now = matching(r, a, title);
        const ws = now.length ? now : matching(r, a, "");
        return ws.length ? listing(lead, key, now.length ? title : "", ws) : none();
      };
      if (!list) {
        if (!a) throw new Error("no window list is held for this request (window: <number> picks from the list a scan returned): scan with app (or a window title) first. Nothing was scanned.");
        throw again(`no window list is held for ${JSON.stringify(q.app)}: here it is. `);
      }
      const entry = list.entries[n - 1];
      if (!entry) throw again(`there is no window ${n} in that list; the windows now: `);
      const w = r.windows.find((x) => !x.own && x.id === entry.id);
      const changed = !w ? "it is gone" : w.app !== entry.app || (w.pid ?? null) !== entry.pid ? "it belongs to another application now" : (w.title ?? "") !== entry.title ? "it has another title now" : "";
      if (!w || changed) throw again(`the listed window #${n} has changed: ${changed} (it was ${entry.name}); the windows now: `);
      return { w, pick: `window #${n} of ${list.entries.length} listed: ${named(w)}` };
    };
    b.axScan = async (q) => {
      const t0 = Date.now();
      const hit = await pickWindow(q);
      const limit = Math.max(1, Math.min(2e3, int(q.max ?? 250)));
      const s = (await client.call("tree", { limit, ...hit ? { container: hit.w.id } : {} }, { what: "the element scan", timeoutMs: Math.max(cfg.timeoutMs, q.budget_ms ?? 0) })).result;
      const n = ++scans;
      const rows = s.rows === void 0 ? [] : s.rows;
      if (!Array.isArray(rows) || !scalars(s, ["state_id", "app", "title", "more"])) throw unreadableAnswer("the element scan");
      const els = rows.map((row, i) => readElement(row, [n, i], "the element scan"));
      const stateId = String(s.state_id), app = String(s.app ?? ""), title = String(s.title ?? "");
      scan = { n, stateId, refs: rows.map((x) => x.ref), els };
      return { app, window: title, els, ...hit?.pick ? { pick: hit.pick, wid: localWindowId(hit.w.id) } : {}, truncated: Number(s.more) > 0, ms: Date.now() - t0 };
    };
    b.axAct = async (q) => {
      const s = scan, [n, i] = q.path ?? [];
      if (!s || n !== s.n || !s.refs[i]) throw new CoreRefusal("stale: that element is not from the current scan of the desktop core; scan again. Nothing was sent.", "stale");
      if (q.act !== "get" && !s.els[i].e) throw new CoreRefusal("disabled: the element is disabled; scan again or choose another", "disabled");
      const at = { ref: s.refs[i], state_id: s.stateId };
      const read = async () => {
        const row = await verb("grab", at), el = readElement(row, q.path, "the element");
        return row.states === void 0 && s.els[i].st ? { ...el, st: s.els[i].st, e: s.els[i].e } : el;
      };
      if (q.act === "get") return { ...await read(), ok: true };
      if (q.act === "press") {
        const r = await act("click", at);
        return { ...s.els[i], ok: true, note: r?.via === "element" ? "element action" : "synthetic click" };
      }
      await act("type", { ...at, text: String(q.value ?? ""), clear: q.act !== "insert" }, cfg.timeoutMs + String(q.value ?? "").length * 20);
      try {
        return { ...await read(), ok: true };
      } catch (e) {
        return { ...s.els[i], v: "", ok: true, note: `read back failed (${e instanceof CoreRefusal ? e.code : "no answer"})` };
      }
    };
  }
  return b;
}

export {
  nativeCoreLever,
  resolveNativeCoreConfig,
  checkCoreSocket,
  readCoreToken,
  unreadableAnswer,
  NativeCoreClient,
  nativeCoreBackend
};
//# sourceMappingURL=chunk-VVHBL2FS.js.map

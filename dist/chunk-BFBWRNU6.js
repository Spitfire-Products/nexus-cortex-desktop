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
} from "./chunk-CWADG6CW.js";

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
        if (o.act && e?.unreadableReply) throw new Error(`uncertain: ${CORE_UNKNOWN_OUTCOME} \u2014 the answer to ${o.what} could not be read: ${e.message}. The act may or may not have happened: scan before repeating.`);
        throw e;
      }
      if (!reply.ok) {
        const e = refusalOf(o.what, reply.error, (words) => scrubText(words.split(token).join("<token>"), texts));
        throw new CoreRefusal(e.message, e.code);
      }
      const r = reply.result;
      if (!r || typeof r !== "object" || !r.result || typeof r.result !== "object") throw noResult(o.what, o.act);
      return r;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => void 0);
    return p;
  }
};
var versionRefusal = (v) => new CoreRefusal(`the desktop core speaks protocol version ${/^\d{1,6}$/.test(String(v)) || v === void 0 ? String(v) : "unknown"}; this package speaks version ${NATIVE_CORE_PROTOCOL_VERSION}. Nothing else was sent: update the core or the package.`, "version");
var SHEET_ASK_MS = 300;
var CORE_STALE_REF = "stale: that element is not from the current scan of the desktop core; scan again. Nothing was sent.";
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
  let fresh = null;
  const act = (v, args, timeoutMs) => {
    fresh = null;
    return verb(v, args, { act: true, ...timeoutMs ? { timeoutMs } : {} });
  };
  const front = (r) => r.windows.find((w) => w.id === r.front);
  const int = (n) => Math.round(n);
  const asTarget = (w) => ({ id: w.id, app: w.app, pid: w.pid ?? null, title: w.title ?? "" });
  let lastFocus = null;
  const appName = (s) => s.toLowerCase().replace(/\.app$/, "");
  const isTarget = (w, t) => !w.own && w.id === t.id && w.app === t.app && (w.pid ?? null) === t.pid;
  const whichOf = (t) => `${t.app.slice(0, 40)}${t.title ? ` ${JSON.stringify(t.title.replace(/[\u0000-\u001f]+/g, " ").slice(0, 60))}` : ""}`;
  const gone = (t, tail) => new CoreRefusal(`no_target: the script's window (${whichOf(t)}) is gone; ${tail}`, "no_target");
  const TOKEN_ENDED = ["stopped", "revoked", "expired", "bad_token"];
  const focusAsked = async (w) => {
    try {
      await act("windowAction", { action: "focus", windowId: w.id });
    } catch (e) {
      if (e instanceof CoreRefusal && e.code === "not_front" && !e.message.startsWith(`not_front: ${CORE_UNKNOWN_OUTCOME}`)) throw new CoreRefusal(`not_front: the window (${whichOf(asTarget(w))}) was not brought to the front; nothing was sent`, "not_front");
      throw e;
    }
  };
  const mainRoster = async () => {
    try {
      return checkRoster((await client.call("roster", { main: true }, { what: "the window list" })).result);
    } catch (e) {
      if (e instanceof CoreRefusal && ["stopped", "revoked", "expired", "bad_token"].includes(e.code)) throw e;
      return null;
    }
  };
  const askForSheet = async (t, found, ask) => {
    ask.asked = true;
    const ms = Math.min(cfg.timeoutMs, SHEET_ASK_MS), t0 = Date.now();
    let m;
    try {
      m = checkRoster((await client.call("roster", { main: true }, { what: "the window list", timeoutMs: ms })).result);
    } catch (e) {
      if (e instanceof CoreRefusal && TOKEN_ENDED.includes(e.code)) throw e;
      ask.unanswered = Date.now() - t0 >= ms - 20;
      return;
    }
    const f = front(m);
    if (f && !f.own && f.id !== found && f.sheet_of === found && f.app === t.app && (f.pid ?? null) === t.pid && m.windows.some((w) => w.id === found && !w.own)) ask.id = f.id;
  };
  const findWindow = (r, target, title) => {
    const t = target.toLowerCase(), has = (w) => !title || (w.title ?? "").toLowerCase().includes(title.toLowerCase());
    const rows = r.windows.filter((w) => !w.own);
    return rows.find((w) => (w.id === target || localWindowId(w.id) === target || /^\d+$/.test(target) && Number(localWindowId(w.id)) === Number(target)) && has(w)) ?? rows.find((w) => w.app.toLowerCase() === t && has(w)) ?? (title ? void 0 : rows.find((w) => !!t && (w.title ?? "").toLowerCase().includes(t)));
  };
  let listedNumber = (_w) => 0;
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
      lastFocus = null;
      await focusAsked(w);
      lastFocus = asTarget(w);
    },
    lastFocused: () => lastFocus,
    forgetList() {
      fresh = null;
    },
    async windowOf(q) {
      const rows = (await roster()).windows.filter((w) => !w.own);
      let hits = q.id ? rows.filter((w) => w.id === q.id) : rows.filter((w) => w.app === q.app && (w.title ?? "") === q.title);
      if (hits.length !== 1) throw new CoreRefusal("no_target: the script's window could not be told (the window of that scan is gone, or two look alike): scan again; nothing was sent", "no_target");
      return asTarget(hits[0]);
    },
    async frontIsOf(t) {
      const f = front(await roster());
      return !!f && !f.own && appName(f.app) === appName(t.app) && (t.pid === null || (f.pid ?? null) === t.pid);
    },
    async bringOnce(t) {
      const stillThere = async () => {
        if (!(await roster()).windows.some((w) => isTarget(w, t))) throw gone(t, "nothing was sent");
      };
      await stillThere();
      try {
        await act("windowAction", { action: "focus", windowId: t.id });
      } catch (e) {
        if (e instanceof CoreRefusal && (TOKEN_ENDED.includes(e.code) || /^(needs_approval$|approval_)/.test(e.code))) throw e;
        await stillThere();
        return false;
      }
      await stillThere();
      return true;
    },
    async holdWindow(t, h = {}) {
      const tail = h.partial ? "the rest of this line was not sent" : "nothing was sent";
      const which = whichOf(t);
      const no = (code) => new CoreRefusal(`${code}: the script's window (${which}) is not in front and could not be brought there; ${tail}`, code, h.keys?.unanswered ? { unanswered: true } : void 0);
      const same = (w2) => isTarget(w2, t);
      let r = await roster();
      let w;
      if (t.id !== null) w = r.windows.find(same);
      else {
        for (let i = 0; ; i++) {
          const f = front(r), mine = r.windows.filter((x) => !x.own && !x.minimized && appName(x.app) === appName(t.app));
          w = f && mine.includes(f) ? f : mine.length === 1 ? mine[0] : void 0;
          if (w || i >= 8) break;
          await new Promise((res) => setTimeout(res, 250));
          r = await roster();
        }
      }
      if (!w) throw t.id !== null || h.bring === false ? gone(t, tail) : no("no_target");
      const found = w.id, now = t.id !== null ? t : asTarget(w);
      if (h.bring === false) return { w: now, brought: false };
      let brought = false;
      const ask = h.keys;
      if (r.front !== found) {
        let code = "not_front";
        try {
          await act("windowAction", { action: "focus", windowId: found });
          brought = true;
        } catch (e) {
          if (e instanceof CoreRefusal) {
            if (["stopped", "revoked", "expired", "bad_token"].includes(e.code)) throw e;
            code = e.code;
          } else if (!/^uncertain: /.test(String(e?.message))) throw e;
        }
        for (let i = 0; ; i++) {
          r = await roster();
          if (r.front === found || i >= 3 || code !== "not_front") break;
          await new Promise((res) => setTimeout(res, 150));
        }
        const f = front(r);
        if (r.front !== found && ask && !ask.asked && t.id !== null && f && !f.own && appName(f.app) === appName(t.app) && (f.pid ?? null) === t.pid && r.windows.some((x) => x.id === found && !x.own)) {
          await askForSheet(now, found, ask);
        }
        if (ask?.id && r.front === ask.id) {
          const n = listedNumber(front(r));
          throw new CoreRefusal(`no_target: the script's window has its own sheet in front: scan the sheet (scan app=\u2026 ${n ? `window=${n}` : "to see its number"}) and send the key there; ${tail}`, "no_target");
        }
        if (r.front !== found) throw r.windows.some((x) => x.id === found && !x.own) ? no(code) : gone(now, tail);
      }
      const at = r.windows.findIndex((x) => x.id === found && !x.own);
      if (at < 0) throw gone(now, tail);
      w = r.windows[at];
      if (h.point) {
        const p = h.point, holds = (x) => p.x >= x.at[0] && p.x < x.at[0] + x.size[0] && p.y >= x.at[1] && p.y < x.at[1] + x.size[1];
        const why = !holds(w) ? "outside" : r.windows.some((x, i) => !x.own && !x.minimized && (i < at || x.layer > w.layer) && (x.app !== w.app || x.pid !== w.pid) && holds(x)) ? "covered" : "";
        if (why) throw new CoreRefusal(`${why === "covered" ? "covered" : "no_target"}: that point is ${why === "covered" ? "under another application's window, not in" : "outside"} the script's window (${which}); ${tail}`, why === "covered" ? "covered" : "no_target");
      }
      return { w: now, brought };
    },
    async closed(t) {
      try {
        return !(await roster()).windows.some((w) => !w.own && w.id === t.id && w.app === t.app);
      } catch {
        return false;
      }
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
    listedNumber = (w) => (held.get(w.app.toLowerCase())?.entries.findIndex((e) => e.id === w.id && e.pid === (w.pid ?? null) && e.title === (w.title ?? "")) ?? -1) + 1;
    const appKey = (r, a) => a ? [...new Set(matching(r, a, "").map((w) => w.app.toLowerCase()))].sort().join("\n") : "";
    const frame = (w) => `${int(w.size[0])}x${int(w.size[1])} at ${int(w.at[0])},${int(w.at[1])}`;
    const named = (w) => `${w.title ? JSON.stringify(w.title.replace(/[\u0000-\u001f]+/g, " ").slice(0, 60)) : "(untitled)"} ${frame(w)}`;
    const another = (q, n) => q.how ? `${q.how === "snapshot" ? "root" : "container"}: "${(q.app ?? "<app>").slice(0, 40)}/${n}"` : `window: ${n}`;
    const remember = (key, title, ws) => {
      held.set(key, { title, entries: ws.map((w) => ({ id: w.id, app: w.app, pid: w.pid ?? null, title: w.title ?? "", name: named(w) })) });
      fresh = key && new Set(ws.map((w) => w.app)).size === 1 ? { key, app: ws[0].app.toLowerCase() } : null;
    };
    const titled = (w) => w.title ? JSON.stringify(w.title.replace(/[\u0000-\u001f]+/g, " ").slice(0, 60)) : "(untitled)";
    const LIST_ROWS = 20, LIST_CHARS = 1400;
    const listing = (q, lead, key, title, ws) => {
      remember(key, title, ws);
      const several = new Set(ws.map((x) => x.app)).size > 1;
      const rows = [];
      let length = 0;
      for (const [i, w] of ws.entries()) {
        const row = `#${i + 1} ${named(w)}${w.minimized ? " (minimised)" : ""}${several ? ` [${w.app.slice(0, 40)}]` : ""}`;
        if (rows.length >= LIST_ROWS || rows.length && length + row.length > LIST_CHARS) break;
        rows.push(row);
        length += row.length + 2;
      }
      const rest = ws.length - rows.length;
      const range = ws.length === 1 ? "1" : ws.length === 2 ? "1 or 2" : `1 to ${ws.length}`;
      const pass = q.how ? `pass ${another(q, "N")}, N = ${range}` : `pass window: ${range}`;
      const tail = q.how ? `Nothing was scanned: pass ${another(q, "<number>")}` : `Nothing was ${q.focus ? "focused" : "scanned"}: keep the same app and pass window: <number>`;
      return new CoreRefusal(`${lead}${ws.length} window${ws.length === 1 ? " matches" : "s match"}: ${rows.join(", ")}${rest ? `, and ${rest} more: name a title` : ""} (${pass}). ${tail}`, "ambiguous_window");
    };
    const pickWindow = async (q, prior) => {
      const given = q.window ?? "";
      if (!q.app && given === "") return null;
      const r = await roster(), t = String(given).toLowerCase();
      let a = (q.app ?? "").toLowerCase();
      const none = () => new Error(`no window matches ${JSON.stringify((q.app ?? "").slice(0, 60))} ${JSON.stringify(String(given).slice(0, 60))} (the desktop core's window list)`);
      if (!a && typeof given === "number" && prior) {
        const l = held.get(prior.key), now = l ? matching(r, prior.app, l.title) : [];
        if (l && appKey(r, prior.app) === prior.key && now.length === l.entries.length && now.every((w2, i) => w2.id === l.entries[i].id)) a = prior.app;
      }
      if (a && !matching(r, a, "").length) throw none();
      const key = appKey(r, a), list = held.get(key);
      const byNumber = typeof given === "number" || /^\d{1,3}$/.test(given) && (!!list && Number(given) >= 1 && Number(given) <= list.entries.length || !matching(r, a, t).length);
      if (!byNumber) {
        let hits = matching(r, a, t);
        if (!hits.length) throw none();
        if (hits.length === 1) return { w: hits[0] };
        const exact = (w2) => w2.app.toLowerCase() === a;
        const marked = a && !t && hits.every(exact) ? await mainRoster() : null;
        if (marked) {
          hits = matching(marked, a, "").filter(exact);
          if (!hits.length) throw none();
          if (hits.length === 1) return { w: hits[0] };
          const mains = hits.filter((w2) => w2.main === true);
          if (mains.length === 1) {
            remember(appKey(marked, a), "", hits);
            const where2 = `the main window (#${hits.indexOf(mains[0]) + 1} of ${hits.length}: ${titled(mains[0])})`;
            const rows = [];
            let length = 0, others = 0;
            for (const [i, w2] of hits.entries()) {
              if (w2 === mains[0]) continue;
              others++;
              const row = `#${i + 1} ${titled(w2)}`;
              if (rows.length + 1 >= LIST_ROWS || rows.length && length + row.length > LIST_CHARS) continue;
              rows.push(row);
              length += row.length + 2;
            }
            const rest = others - rows.length;
            return { w: mains[0], where: where2, pick: `${where2}; pass ${another(q, "<number>")} for another (the others: ${rows.join(", ")}${rest ? `, and ${rest} more: name a title` : ""})` };
          }
          throw listing(q, "", appKey(marked, a), "", hits);
        }
        throw listing(q, "", key, t, hits);
      }
      const n = Number(given), title = list?.title ?? "";
      const again = (lead) => {
        const now = matching(r, a, title);
        const ws = now.length ? now : matching(r, a, "");
        return ws.length ? listing(q, lead, key, now.length ? title : "", ws) : none();
      };
      if (!list) {
        if (!a) throw new Error(`no window list is held for this request (window: <number> picks from the list a scan returned): scan with app (or a window title) first. Nothing was ${q.focus ? "focused" : "scanned"}.`);
        const only = matching(r, a, "");
        if (n === 1 && only.length === 1) return { w: only[0] };
        throw again(`no window list is held for ${JSON.stringify((q.app ?? a).slice(0, 40))}: here it is. `);
      }
      const entry = list.entries[n - 1];
      if (!entry) throw again(`there is no window ${n} in that list; the windows now: `);
      const w = r.windows.find((x) => !x.own && x.id === entry.id);
      const changed = !w ? "it is gone" : w.app !== entry.app || (w.pid ?? null) !== entry.pid ? "it belongs to another application now" : (w.title ?? "") !== entry.title ? "it has another title now" : "";
      if (!w || changed) throw again(`the listed window #${n} has changed: ${changed} (it was ${entry.name}); the windows now: `);
      const where = `window #${n} of ${list.entries.length} listed: ${named(w)}`;
      return { w, pick: where, where };
    };
    b.focusListed = async (q) => {
      const prior = fresh;
      fresh = null;
      const hit = await pickWindow({ ...q, focus: true }, prior);
      lastFocus = null;
      await focusAsked(hit.w);
      lastFocus = asTarget(hit.w);
      return hit.pick ?? named(hit.w);
    };
    b.sheetFor = async (q) => {
      if (!q.id && !q.app) return null;
      const a = (q.app ?? "").toLowerCase();
      const plain = await roster();
      const row = q.id ? plain.windows.find((w) => !w.own && w.id === q.id) : void 0;
      if (q.id && !row) return null;
      const ofIt = (r) => row ? r.windows.filter((w) => !w.own && w.app === row.app && (w.pid ?? null) === (row.pid ?? null)) : matching(r, a, "");
      const rows = ofIt(plain);
      if (rows.length < 2 || !row && !rows.every((w) => w.app.toLowerCase() === a)) return null;
      const marked = await mainRoster();
      if (!marked) return null;
      const now = ofIt(marked);
      const under = (w) => now.find((x) => x !== w && x.id === w.sheet_of && x.app === w.app && (x.pid ?? null) === (w.pid ?? null));
      if (!now.some((w) => under(w))) return null;
      let target;
      if (row) target = now.find((w) => w.id === row.id);
      else if (q.window !== void 0 && q.window !== "") target = (await pickWindow({ app: q.app, window: q.window }, null))?.w;
      else {
        const root = (w) => {
          let x = w;
          for (let i = 0; i < 4 && under(x); i++) x = under(x);
          return x;
        };
        const mains = now.filter((w) => w.main === true), roots = now.filter((w) => !under(w));
        target = mains.length === 1 ? root(mains[0]) : roots.length === 1 ? roots[0] : void 0;
      }
      if (!target) return null;
      const sheets = now.filter((w) => under(w)?.id === target.id);
      if (!sheets.length) return null;
      if (sheets.length > 1) {
        if (row) return null;
        throw listing({ app: q.app }, "", appKey(marked, a), "", now);
      }
      return { sheet: { id: sheets[0].id }, under: { id: target.id, app: target.app, title: target.title ?? "" } };
    };
    b.axScan = async (q) => {
      const t0 = Date.now();
      const prior = fresh;
      fresh = null;
      let hit;
      if (q.id) {
        const w = (await roster()).windows.find((x) => !x.own && x.id === q.id);
        if (!w) throw new CoreRefusal("no_target: the script's window is gone; nothing was sent", "no_target");
        hit = { w };
      } else hit = await pickWindow(q, prior);
      const limit = Math.max(1, Math.min(2e3, int(q.max ?? 250)));
      const s = (await client.call("tree", { limit, ...hit ? { container: hit.w.id } : {} }, { what: "the element scan", timeoutMs: Math.max(cfg.timeoutMs, q.budget_ms ?? 0) })).result;
      const n = ++scans;
      const rows = s.rows === void 0 ? [] : s.rows;
      if (!Array.isArray(rows) || !scalars(s, ["state_id", "app", "title", "more"])) throw unreadableAnswer("the element scan");
      const els = rows.map((row, i) => readElement(row, [n, i], "the element scan"));
      const stateId = String(s.state_id), app = String(s.app ?? ""), title = String(s.title ?? "");
      scan = { n, stateId, refs: rows.map((x) => x.ref), els };
      const coreId = hit?.w.id ?? (typeof s.window === "string" && /^[a-z][a-z0-9]*:\d+$/.test(s.window) ? s.window : void 0);
      return { app, window: title, els, ...hit?.pick ? { pick: hit.pick, wid: localWindowId(hit.w.id) } : {}, ...hit?.where ? { where: hit.where } : {}, ...coreId ? { coreId } : {}, truncated: Number(s.more) > 0, ms: Date.now() - t0 };
    };
    b.axAct = async (q) => {
      const s = scan, [n, i] = q.path ?? [];
      if (!s || n !== s.n || !s.refs[i]) throw new CoreRefusal(CORE_STALE_REF, "stale");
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
  SHEET_ASK_MS,
  CORE_STALE_REF,
  nativeCoreBackend
};
//# sourceMappingURL=chunk-BFBWRNU6.js.map

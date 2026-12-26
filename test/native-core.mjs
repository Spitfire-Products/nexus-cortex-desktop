// test/native-core.mjs — the native core backend (src/backends/native-core*.ts) against a FAKE core: a unix-socket server in a temporary folder that speaks the core's line protocol.
// Also the dark control: with NEXUS_DESKTOP_CORE unset the backend chooser gives what it gave before, on darwin, linux and win32.
// Nothing here reads or writes under the home directory: every path (home, stop files, socket, token) is in a temporary folder and passed explicitly. No desktop is driven.
// Against the real core binary: test/native-core-live.mjs. Run: node test/native-core.mjs   (after npm run build)
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createDesktop, registerDesktopTool, CAPABILITIES } from '../dist/desktop.js';
import { parseWindowRows } from '../dist/guards.js';
import { parseLine } from '../dist/desktop-script.js';
import { createVerbs } from '../dist/verbs.js';
import { nativeCoreBackend, nativeCoreLever, resolveNativeCoreConfig } from '../dist/native-core.js';
import { CORE_REASONS, CORE_UNKNOWN_OUTCOME, CORE_WORDS_DROPPED, refusalOf, CoreRefusal, LineSplitter, NATIVE_CORE_CAPABILITIES, coreKey, coreKeys, scrubText, coreSocketForData, encodeCoreRequest, fnv1a64, pngFromBgrx } from '../dist/native-core-protocol.js';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
if (process.platform === 'win32') { console.log('SKIP native-core (the core listens on a unix socket and has no Windows side)'); process.exit(0); }

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'ncp-'));
process.on('exit', () => { fs.rmSync(ROOT, { recursive: true, force: true }); });
let seq = 0;
const folder = () => { const d = path.join(ROOT, `d${++seq}`); fs.mkdirSync(d, { mode: 0o700 }); return d; };

// FOUR FAKE MODES, and the whole file is run against each (NCT_CORE=old, then NCT_CORE=real, then NCT_CORE=capture):
//   capture: the answers in the shape of `real`, but THE PARENT'S TREE HOLDS NONE OF THE SHEET'S ROWS (the sheet is read by its own id; row ids are places in ONE tree). A core may answer
//     either way. The 0.16.6 checks also give the sheet no title (null) and a tree of 30 rows where no limit is asked.
//   real: the `new` behaviour, answering in the SHAPE of the core: window ids of one form `cg:<n>` in the window list and as a tree's `window`; the list asked with `main: true` has `main`,
//     `has_sheet` and `sheet_of` (null when none) on EVERY row and none of them otherwise; a tree answer has app, more, rows, shown, state_id, title, total, window; and THE TREE OF A WINDOW
//     WHOSE SHEET IS OPEN CONTAINS THE SHEET'S ROWS (a row of role Sheet, then the sheet's controls). The checks write `x11:` ids: they are turned into `cg:` on the way out and back on the
//     way in, so one file says the same thing in every mode.
//   new (the default): a core that confirms a focus (`not_front` when the window cannot be shown in front), refuses `covered` for an element under another application's window or under a sheet,
//     and marks a sheet in the window list asked with `main: true` (`sheet_of` on the sheet's row, `has_sheet` on its window's)
//   old: a focus answers done whether or not anything came to the front, no `covered` for it, and no sheet marks
const CORE_MODE = ['old', 'real', 'capture'].includes(process.env.NCT_CORE) ? process.env.NCT_CORE : 'new';
/** what a window list may carry: without `main: true` none of the marks; a core of the old kind marks no sheet */
function marksOf(mode, req, out) {
  const rows = req.op === 'roster' && out?.result?.result?.windows;
  if (!Array.isArray(rows)) return out;
  const marked = req.args?.main === true, parents = new Set(rows.map(w => w?.sheet_of).filter(Boolean));
  const windows = rows.map(w => {
    if (!w || typeof w !== 'object') return w;
    const x = { ...w };
    if (!marked) delete x.main;
    if (!marked || mode === 'old') { delete x.sheet_of; delete x.has_sheet; }
    else if (parents.has(x.id)) x.has_sheet = true;
    return x;
  });
  return { result: { ...out.result, result: { ...out.result.result, windows } } };
}
/** the shape of the core's own answers (mode `real`) */
function realShape(req, o) {
  const res = o?.ok && o.result?.result;
  if (!res) return o;
  if (req.op === 'roster' && Array.isArray(res.windows)) {
    const parents = new Set(res.windows.map(w => w?.sheet_of).filter(Boolean));
    res.windows = res.windows.map(w => {
      if (!w || typeof w !== 'object') return w;
      const { main, sheet_of, has_sheet, ...x } = w;
      return req.args?.main === true ? { ...x, main: main === true, sheet_of: sheet_of ?? null, has_sheet: parents.has(x.id) } : x;
    });
  } else if (req.op === 'tree' && Array.isArray(res.rows)) {
    res.rows = res.rows.map(r => { if (!r || typeof r !== 'object') return r; const { _sheet, ...x } = r; return { focused: false, interactive: true, value: null, ...x }; });
    o.result.result = { app: res.app, more: res.more ?? 0, rows: res.rows, shown: res.shown ?? res.rows.length, state_id: res.state_id, title: res.title, total: res.total ?? res.rows.length, window: res.window };
  }
  return o;
}
const toFake = (v) => JSON.parse(JSON.stringify(v).replace(/"cg:(\d+)"/g, '"x11:$1"'));
const TOKEN = `ncg1.aaaaaaaaaaaa.${'b'.repeat(43)}`;
const win = (id, app, title, at, size, o = {}) => ({ id: `x11:${id}`, app, title, pid: 4000 + (id % 100), at, size, layer: 0, focused: false, minimized: false, own: false, ambiguous: false, ...o });
const ROSTER = { displays: [{ x: 0, y: 0, w: 1280, h: 800 }], front: 'x11:6291457', count: 3, windows: [
  win(6291457, 'Editor', 'Notes\tdraft', [100, 100], [600, 400], { focused: true }),
  win(6291458, 'Mailer', 'Inbox', [400, 200], [500, 400]),
  win(12, 'Tiny', 'T', [0, 0], [50, 50], { minimized: true }),
] };
const TREE = { window: 'x11:6291457', app: 'Editor', title: 'Notes\tdraft', state_id: 's1-0badcafe', total: 3, shown: 3, more: 0, rows: [
  { ref: 'e1', id: 'el:0.0', role: 'Button', name: 'Save', value: null, at: [160, 122], size: [80, 24], interactive: true, focused: false },
  { ref: 'e2', id: 'el:0.1', role: 'AXTextField', name: 'Subject', value: 'hello', at: [260, 162], size: [200, 25], interactive: true, focused: true },
  { ref: 'e3', id: 'el:0.2', role: 'TextField', name: 'Password', hidden: '(hidden: secure field)', at: [260, 202], size: [200, 24], interactive: true, focused: false },
] };
/** 4x2 pixels, 4 bytes each, blue first: red, green, blue, white / black, one dark, two black */
const PIXELS = Buffer.from([0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0, 0, 0, 0, 0, 10, 20, 30, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

// The fake core. `twist` lets a check change what happens to a request: 'close', 'silent', { error }, { result }, { raw: (normalLine) => pieces }.
class FakeCore {
  dir = folder();
  sock = path.join(this.dir, 'core.sock');
  tokenFile = path.join(this.dir, 'caller.token');
  requests = [];
  connections = 0;
  protocol = 1;
  replyVersion = 1;
  typedValue = 'hello';
  mode = CORE_MODE;
  twist = () => undefined;
  /** the token's LAST SCAN (the newest tree read, of any kind) and the front window of the list: what the core's key rule compares */
  lastTree = null;
  frontWindow = () => ROSTER.windows.find(w => w.id === ROSTER.front);
  conns = new Set();
  server = net.createServer((c) => {
    const conn = ++this.connections; this.conns.add(c); c.on('error', () => {}); c.on('close', () => this.conns.delete(c));
    const lines = new LineSplitter();
    c.on('data', (d) => { for (const line of lines.push(d)) this.handle(c, conn, JSON.parse(line)); });
  });

  static async start() {
    const f = new FakeCore();
    fs.writeFileSync(f.tokenFile, `${TOKEN}\n`, { mode: 0o600 });
    await new Promise((res) => f.server.listen(f.sock, res));
    fs.chmodSync(f.sock, 0o600);
    return f;
  }
  async stop() { for (const c of this.conns) c.destroy(); await new Promise((res) => this.server.close(() => res())); }
  closeAll() { for (const c of this.conns) c.destroy(); }
  /** requests other than the handshake */
  ops() { return this.requests.filter(r => r.op !== 'hello'); }
  verbs() { return this.ops().filter(r => r.op === 'act').map(r => r.args.verb); }
  backend(o = {}, apps = ['xclock']) { return nativeCoreBackend(apps, { env: {}, platform: 'linux', socketPath: this.sock, tokenFile: this.tokenFile, timeoutMs: 2000, ...o }); }

  verbResult(verb, args) {
    switch (verb) {
      case 'screenshot': return { width: 4, height: 2, format: 'raw_bgrx', bytes: PIXELS.length, data_b64url: PIXELS.toString('base64url') };
      case 'grab': { const row = TREE.rows.find(r => r.ref === args.ref); return { ...row, ...(row.hidden ? {} : { value: args.ref === 'e2' ? this.typedValue : row.value }), window: TREE.window }; }
      case 'click': return args.ref ? { clicked: args.ref, via: 'element', action: 'press' } : { clicked: `${args.x},${args.y}`, at: [args.x, args.y] };
      case 'type': if (args.ref) this.typedValue = args.text; return { typed: args.text.length, enter: false };
      default: return { done: verb };
    }
  }
  /** THE CORE'S KEY RULE (every core that marks; `old` is as it was): type / paste / keypress / scroll with no address. With `app`: only the front application. Without: there must have been a
   *  tree read and the front window must be THE WINDOW OF THAT READ. The rule knows no sheet. */
  keyRule(req) {
    const args = req.args?.args ?? {};
    if (this.mode === 'old' || req.token !== TOKEN || req.op !== 'act' || !['keypress', 'type', 'paste', 'scroll'].includes(req.args.verb) || args.ref !== undefined || args.x !== undefined) return null;
    const f = this.frontWindow(), no = (message) => ({ code: 'no_target', message: `no_target: ${message}` });
    if (args.app !== undefined) return args.app === f?.app ? null : no(`the front application is "${f?.app}", not "${args.app}"`);
    if (!this.lastTree) return no('needs an address from scan, or app');
    return f?.id === this.lastTree.id ? null : no(`the front window of "${f?.app}" is not the window you scanned ("${this.lastTree.title ?? ''}"); pass an address (it clicks the element first), bring that window forward, or pass app: "<name>" to type into the front application on purpose`);
  }
  handle(c, conn, sent) {
    const real = this.mode === 'real' || this.mode === 'capture';
    const req = real ? toFake(sent) : sent;
    this.requests.push({ ...req, conn });
    const refused = this.keyRule(req);   // before the twist: a refused key reaches nothing
    const t = refused ? { error: refused } : marksOf(this.mode, req, this.twist(req, conn));
    if (t === 'close') { c.destroy(); return; }
    if (t === 'silent') return;
    const reply = (o) => { if (req.op === 'tree' && o.ok) { const r = o.result?.result; this.lastTree = { id: r?.window, app: r?.app, title: r?.title }; } const line = JSON.stringify(real ? realShape(req, structuredClone({ v: this.replyVersion, id: req.id, ...o })) : { v: this.replyVersion, id: req.id, ...o }) + '\n'; return real ? line.replace(/"x11:(\d+)"/g, '"cg:$1"') : line; };
    let line;
    if (t && 'error' in t) line = reply({ ok: false, error: t.error });
    else if (t && 'result' in t) line = reply({ ok: true, result: t.result });
    else if (req.op === 'hello') line = reply({ ok: true, result: { core: '0.0.0-fake', protocol: this.protocol, platform: { present: true, name: 'fake' }, stopped: false } });
    else if (req.token !== TOKEN) line = reply({ ok: false, error: { code: 'bad_token', message: 'the token is not valid' } });
    else if (req.op === 'roster') line = reply({ ok: true, result: { intent: 'i-1', result: ROSTER, preflight: null } });
    else if (req.op === 'tree') line = reply({ ok: true, result: { intent: 'i-2', result: TREE, preflight: null } });
    else line = reply({ ok: true, result: { intent: 'i-3', result: this.verbResult(req.args.verb, req.args.args), preflight: null } });
    if (t && 'raw' in t) { t.raw(line).forEach((p, i) => setTimeout(() => c.write(p), i * 2)); return; }
    c.write(line);
  }
}

let core;
/** one check: a fresh fake core, the check, PASS or FAIL with the reason */
async function check(name, fn) {
  core = await FakeCore.start();
  try { await fn(); ok(true, name); }
  catch (e) { ok(false, `${name} -- ${String(e?.message ?? e).slice(0, 600)}`); }
  finally { await core.stop(); }
}
/** a real core takes text or a key with no address only after the token has read the window that is in front: that read, as if made before the check */
const looked = () => { const f = core.frontWindow(); core.lastTree = { id: f.id, app: f.app, title: f.title }; };
/** 0.16.7: a key line with the script window's own sheet in front stops and says how to send the key; `n` = the sheet's number when a list the caller holds shows it */
const SHEET_STOP = /no_target: the script's window has its own sheet in front: scan the sheet \(scan app=… (window=\d+|to see its number)\) and send the key there; nothing was sent/;
const fails = async (p) => { try { await p; } catch (e) { return e; } throw new Error('expected a failure'); };

// ── the lever and the configuration ──
await check('lever: unset and off values are off, on values are on, anything else is an error', () => {
  for (const v of [undefined, '', '0', 'false', 'off', 'no', ' OFF ']) assert.equal(nativeCoreLever({ NEXUS_DESKTOP_CORE: v }), false);
  for (const v of ['1', 'true', 'on', 'yes', ' TRUE ']) assert.equal(nativeCoreLever({ NEXUS_DESKTOP_CORE: v }), true);
  assert.throws(() => nativeCoreLever({ NEXUS_DESKTOP_CORE: 'maybe' }), /not understood/);
});
await check('config: the socket variable wins over the data folder; a relative path, no socket and no token file are refused', () => {
  const data = folder();
  const env = { NEXUS_DESKTOP_CORE_DATA: data, NEXUS_DESKTOP_CORE_TOKEN_FILE: '/x/t' };
  assert.equal(resolveNativeCoreConfig(env).socketPath, `${fs.realpathSync(data)}/run/core.sock`);
  assert.equal(resolveNativeCoreConfig({ ...env, NEXUS_DESKTOP_CORE_SOCKET: '/x/own.sock' }).socketPath, '/x/own.sock');
  assert.throws(() => resolveNativeCoreConfig({ NEXUS_DESKTOP_CORE_TOKEN_FILE: '/x/t' }), /socket is not.*nexus-core-gate serve/s);
  assert.throws(() => resolveNativeCoreConfig({ NEXUS_DESKTOP_CORE_SOCKET: '127.0.0.1:4000', NEXUS_DESKTOP_CORE_TOKEN_FILE: '/x/t' }), /absolute path/);
  assert.throws(() => resolveNativeCoreConfig({ NEXUS_DESKTOP_CORE_SOCKET: '/x/s' }), /NEXUS_DESKTOP_CORE_TOKEN_FILE/);
});
await check('config: the timeout is 5 s unless NEXUS_DESKTOP_CORE_TIMEOUT_MS says otherwise', () => {
  const env = { NEXUS_DESKTOP_CORE_SOCKET: '/x/s', NEXUS_DESKTOP_CORE_TOKEN_FILE: '/x/t' };
  assert.equal(resolveNativeCoreConfig(env).timeoutMs, 5000);
  assert.equal(resolveNativeCoreConfig({ ...env, NEXUS_DESKTOP_CORE_TIMEOUT_MS: '900' }).timeoutMs, 900);
  assert.equal(resolveNativeCoreConfig({ ...env, NEXUS_DESKTOP_CORE_TIMEOUT_MS: 'soon' }).timeoutMs, 5000);
});
await check('config: the short runtime folder for a data folder whose socket path would be too long', () => {
  assert.equal(fnv1a64(Buffer.from('')), 'cbf29ce484222325');
  assert.equal(fnv1a64(Buffer.from('a')), 'af63dc4c8601ec8c');
  assert.equal(coreSocketForData('/short', 7), '/short/run/core.sock');
  const long = '/l/' + 'x'.repeat(100);
  assert.equal(coreSocketForData(long, 7), `/tmp/nxc-7/${fnv1a64(Buffer.from(long))}/core.sock`);
});
await check('no socket: the error says how to start the core', () => {
  assert.throws(() => core.backend({ socketPath: path.join(core.dir, 'none.sock') }), /no desktop core is running.*nexus-core-gate serve --data/s);
});
await check('a token file that others can read, a symbolic link and a missing one are refused; nothing is sent', () => {
  fs.chmodSync(core.tokenFile, 0o644);
  assert.throws(() => core.backend(), /can be read or written by other users \(mode 0644\)/);
  fs.chmodSync(core.tokenFile, 0o600);
  const link = path.join(core.dir, 'link'); fs.symlinkSync(core.tokenFile, link);
  assert.throws(() => core.backend({ tokenFile: link }), /symbolic link/);
  assert.throws(() => core.backend({ tokenFile: path.join(core.dir, 'absent') }), /does not exist/);
  assert.deepEqual(core.requests, []);
});
await check('a socket that is open to others, and a path that is not a socket, are refused', () => {
  fs.chmodSync(core.sock, 0o666);
  assert.throws(() => core.backend(), /open to other users \(mode 0666\)/);
  fs.chmodSync(core.sock, 0o600);
  assert.throws(() => core.backend({ socketPath: core.tokenFile }), /not a unix socket/);
});
await check('permissions are checked at each call: nothing is sent once the token file is too open', async () => {
  const b = core.backend();
  await b.size();
  fs.chmodSync(core.tokenFile, 0o640);
  const before = core.requests.length;
  assert.match((await fails(b.size())).message, /other users \(mode 0640\)/);
  assert.equal(core.requests.length, before);
  await b.close();
});
await check('there is no Windows side', () => { assert.throws(() => core.backend({ platform: 'win32' }), /no Windows side/); });

// ── every mapped method ──
await check('reads: size, windows, stack, state, front; one connection, the token on every request but the handshake', async () => {
  const b = core.backend();
  assert.equal(b.name, 'x11 native core');
  assert.deepEqual(await b.size(), { w: 1280, h: 800 });
  const text = await b.windows();
  assert.equal(text.split('\n')[0], '6291457\tNotes draft\t100,100 600x400\tEditor');
  assert.deepEqual(parseWindowRows(text).map(r => [r.id, r.app]), [['6291457', 'Editor'], ['6291458', 'Mailer'], ['0012', 'Tiny']]);
  const stack = await b.windowStack();
  assert.deepEqual(stack.map(w => w.id), ['6291457', '6291458', '0012']);
  assert.deepEqual({ ...stack[0] }, { id: '6291457', app: 'Editor', pid: 4057, title: 'Notes\tdraft', x: 100, y: 100, w: 600, h: 400 });
  assert.equal(stack[2].min, true);
  assert.equal(stack.ctx, undefined);
  const st = await b.state();
  assert.deepEqual([st.app, st.frontId, st.focus, st.windows.length, st.apps], ['Editor', '6291457', null, 3, ['Editor', 'Mailer', 'Tiny']]);
  assert.equal(await b.frontSig(), '6291457');
  assert.deepEqual(await b.frontFrame(), [100, 100, 700, 500]);
  assert.ok(core.ops().every(r => r.op === 'roster' && r.token === TOKEN && r.v === 1));
  assert.equal(new Set(core.requests.map(r => r.id)).size, core.requests.length);
  assert.equal(core.requests[0].op, 'hello');
  assert.equal(core.requests[0].token, undefined);
  assert.equal(core.connections, 1);
  await b.close();
});
await check('acts: the verb and arguments sent for each method', async () => {
  looked();
  const b = core.backend();
  await b.move({ x: 10.4, y: 20.6 });
  await b.click({ x: 5, y: 6 }, 'left', 2);
  await b.scroll({ x: 1, y: 2 }, 'down', 3);
  await b.type('some text');
  await b.type('pasted', { via: 'paste' });
  await b.key('ctrl+shift+Tab Return');
  await b.launch('xclock');
  await b.focus('Mailer');
  await b.focus('12');
  assert.deepEqual(core.ops().filter(r => r.op === 'act').map(r => [r.args.verb, r.args.args]), [
    ['hover', { x: 10, y: 21 }],
    ['click', { x: 5, y: 6, button: 'left', clickCount: 2 }],
    ['scroll', { x: 1, y: 2, direction: 'down', amount: 300 }],
    ['type', { text: 'some text' }],
    ['paste', { text: 'pasted' }],
    ['keypress', { key: 'Tab', modifiers: ['ctrl', 'shift'] }],
    ['keypress', { key: 'Enter', modifiers: [] }],
    ['execute', { command: 'xclock' }],
    ['windowAction', { action: 'focus', windowId: 'x11:6291458' }],
    ['windowAction', { action: 'focus', windowId: 'x11:12' }],
  ]);
  await b.close();
});
await check('capture: the raw pixels of the core become a PNG, whole or a region', async () => {
  const b = core.backend();
  const rgb = (png) => { const raw = zlib.inflateSync(png.subarray(41, png.length - 16)); return { w: png.readUInt32BE(16), h: png.readUInt32BE(20), px: [...raw] }; };
  assert.deepEqual(rgb(await b.capture(4, 2)), { w: 4, h: 2, px: [0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0, 30, 20, 10, 0, 0, 0, 0, 0, 0] });
  assert.deepEqual(rgb(await b.capture(1, 1, [1, 0, 2, 1])), { w: 1, h: 1, px: [0, 0, 255, 0] });
  assert.deepEqual(core.verbs(), ['screenshot', 'screenshot']);
  assert.throws(() => pngFromBgrx(PIXELS, 5, 5, 5, 5), /bytes, not 5x5/);
  await b.close();
});
await check('what the core does not offer is "not available", and nothing is sent', async () => {
  const b = core.backend();
  for (const p of [b.drag({ x: 0, y: 0 }, { x: 1, y: 1 }), b.cursor(), b.type('x', { charDelayMs: 5 }), b.type('x', { via: 'paste', pasteKey: 'ctrl+shift+v' })]) assert.match((await fails(p)).message, /not available on this backend \(x11 native core\)/);
  assert.match((await fails(b.key('ctrl+a F13'))).message, /"F13" is not available/);
  assert.match((await fails(b.launch('notallowed'))).message, /launch allow-list/);
  assert.match((await fails(core.backend({}, ['a|b']).launch('a|b'))).message, /launch allow-list/);
  assert.deepEqual(core.ops(), []);
  for (const m of ['hash', 'axScan', 'axAct', 'frontApp', 'activateApp', 'systemDialogs', 'menuList', 'menuInvoke', 'closeWindow', 'permissions', 'blocked', 'hotCorners', 'shortcutSet']) assert.equal(b[m], undefined, m);
  await b.close();
});
await check('the pointer position comes from the reader the backend is given', async () => {
  const b = core.backend({ pointer: async () => ({ x: 7, y: 8 }) });
  assert.deepEqual(await b.cursor(), { x: 7, y: 8 });
  assert.deepEqual(core.requests, []);
});
await check('macOS shape only: element scan and element actions; an element of an earlier scan is stale', async () => {
  const b = core.backend({ platform: 'darwin' });
  assert.equal(b.name, 'macos native core');
  const t = await b.axScan({ app: 'editor', max: 50 });
  assert.deepEqual(core.ops().map(r => [r.op, r.args]), [['roster', {}], ['tree', { limit: 50, container: 'x11:6291457' }]]);
  assert.equal(t.app, 'Editor');
  assert.deepEqual(t.els.map(e => [e.ref, e.r, e.t, e.v, e.x, e.y, e.w, e.h]), [['e1', 'Button', 'Save', '', 120, 110, 80, 24], ['e2', 'TextField', 'Subject', 'hello', 160, 150, 200, 25], ['e3', 'TextField', 'Password', '', 160, 190, 200, 24]]);
  assert.equal(t.els[2].sr, 'SecureTextField');
  const q = { app: t.app, window: t.window };
  assert.equal((await b.axAct({ ...q, path: t.els[0].p, act: 'press' })).note, 'element action');
  assert.equal((await b.axAct({ ...q, path: t.els[1].p, act: 'get' })).v, 'hello');
  assert.equal((await b.axAct({ ...q, path: t.els[1].p, act: 'set', value: 'new value' })).v, 'new value');
  assert.deepEqual(core.ops().slice(2).map(r => [r.args.verb, r.args.args]), [
    ['click', { ref: 'e1', state_id: 's1-0badcafe' }],
    ['grab', { ref: 'e2', state_id: 's1-0badcafe' }],
    ['type', { ref: 'e2', state_id: 's1-0badcafe', text: 'new value', clear: true }],
    ['grab', { ref: 'e2', state_id: 's1-0badcafe' }],
  ]);
  const n = core.requests.length;
  await b.axScan({});
  assert.equal((await fails(b.axAct({ ...q, path: t.els[0].p, act: 'press' }))).code, 'stale');
  assert.deepEqual(core.requests.slice(n).filter(r => r.op === 'act'), []);
  const s = await b.windowStack();
  assert.deepEqual([s[0].layer, s.ctx.frontApp], [0, 'Editor']);
  await b.close();
});
await check('the capability table names every capability and claims no input', () => {
  for (const row of Object.values(NATIVE_CORE_CAPABILITIES)) {
    assert.deepEqual(Object.keys(row).sort(), [...CAPABILITIES].sort());
    for (const c of ['input_mouse', 'input_keys', 'type_unicode', 'paste', 'scroll', 'drag', 'window_focus', 'element_press', 'element_set_value', 'menu_by_name']) assert.equal(row[c], 'no', c);
  }
});

// ── refusals ──
const CODES = ['stopped', 'bad_token', 'revoked', 'expired', 'wrong_class', 'unknown_verb', 'unsupported', 'scope', 'no_platform', 'no_act_side', 'bad_args', 'runaway', 'no_scan', 'stale', 'no_target', 'app_scope', 'window_scope',
  'launch_not_allowed', 'act_not_allowed', 'secure_field', 'focus_unknown', 'focus_changed', 'not_front', 'covered', 'uncertain', 'needs_approval', 'approval_pending', 'approval_denied', 'approval_expired', 'approval_used',
  'approval_mismatch', 'approval_unknown', 'too_many_pending', 'log_failed', 'platform_error', 'internal', 'bad_request'];
await check(`refusals: each of ${CODES.length} codes reaches the caller with the core's reason, is sent once and takes no other route`, async () => {
  const b = core.backend();
  for (const code of CODES) {
    core.twist = (r) => (r.op === 'hello' ? undefined : { error: { code, message: `reason for ${code}`, data: { approval: 'a-1' } } });
    const n = core.ops().length;
    const e = await fails(b.click({ x: 1, y: 1 }, 'left', 1));
    assert.ok(e instanceof CoreRefusal, code);
    assert.equal(e.code, code);
    assert.ok(e.message.includes(`the desktop core refused click (${code}): reason for ${code}`), e.message);
    assert.equal(core.ops().length, n + 1, code);
  }
  assert.equal(core.connections, 1);
  await b.close();
});
await check('needs_approval says the call was not done', async () => {
  looked();
  core.twist = (r) => (r.op === 'hello' ? undefined : { error: { code: 'needs_approval', message: 'not done', data: { approval: 'a-42' } } });
  const b = core.backend();
  assert.match((await fails(b.type('abc'))).message, /approval a-42.*not done/);
  await b.close();
});
await check('a wrong token is refused, and neither the token nor the typed text is in the error', async () => {
  const wrong = `ncg1.cccccccccccc.${'d'.repeat(43)}`;
  fs.writeFileSync(core.tokenFile, wrong, { mode: 0o600 });
  const b = core.backend();
  const e = await fails(b.type('my typed words'));
  assert.equal(e.code, 'bad_token');
  assert.ok(!e.message.includes(wrong) && !e.message.includes('my typed words'));
  core.twist = (r) => (r.op === 'hello' ? undefined : { error: { code: 'bad_args', message: `echo ${r.token}` } });
  assert.ok((await fails(b.size())).message.includes('echo <token>'));
  await b.close();
});
await check('a request longer than the core reads is not sent', async () => {
  assert.throws(() => encodeCoreRequest({ v: 1, id: 1, op: 'act', args: { t: 'é'.repeat(40_000) } }), /at most 65536/);
  const b = core.backend();
  assert.match((await fails(b.type('x'.repeat(70_000)))).message, /Nothing was sent/);
  assert.deepEqual(core.ops(), []);
  await b.close();
});
await check('an unknown protocol version is a plain refusal and the token is never sent', async () => {
  core.protocol = 2;
  const b = core.backend();
  const e = await fails(b.size());
  assert.equal(e.code, 'version');
  assert.match(e.message, /protocol version 2; this package speaks version 1/);
  core.protocol = 1; core.replyVersion = 7;
  assert.match((await fails(b.size())).message, /protocol version 7/);
  core.replyVersion = 1;
  core.twist = () => ({ error: { code: 'bad_request', message: 'this core speaks protocol version 3' } });
  assert.match((await fails(b.size())).message, /refused the handshake.*version 3/);
  assert.ok(core.requests.every(r => r.op === 'hello' && r.token === undefined));
  await b.close();
});

// ── the connection ──
await check('a slow act times out: said to be unknown, not sent again, and the next call works', async () => {
  const b = core.backend({ timeoutMs: 150 });
  core.twist = (r) => (r.op === 'act' ? 'silent' : undefined);
  const e = await fails(b.click({ x: 1, y: 1 }, 'left', 1));
  assert.match(e.message, /did not answer within 150 ms \(click\)\. Whether click was done is NOT known/);
  assert.deepEqual(core.verbs(), ['click']);
  core.twist = () => undefined;
  assert.deepEqual(await b.size(), { w: 1280, h: 800 });
  assert.equal(core.connections, 2);
  await b.close();
});
await check('a slow read times out too, with no word about an act', async () => {
  const b = core.backend({ timeoutMs: 100 });
  core.twist = (r) => (r.op === 'roster' ? 'silent' : undefined);
  const e = await fails(b.size());
  assert.match(e.message, /did not answer within 100 ms/);
  assert.doesNotMatch(e.message, /NOT known/);
  assert.equal(core.ops().length, 1);
  await b.close();
});
await check('a connection the core closed between calls is opened again, for a read and for an act', async () => {
  const b = core.backend();
  await b.size();
  core.closeAll();
  assert.deepEqual(await b.size(), { w: 1280, h: 800 });
  assert.equal(core.connections, 2);
  core.closeAll();
  await b.move({ x: 1, y: 1 });
  assert.deepEqual(core.verbs(), ['hover']);
  assert.equal(core.connections, 3);
  await b.close();
});
await check('a read that meets a closing connection is asked once more, and only once', async () => {
  let closes = 1;
  core.twist = (r) => (r.op === 'roster' && closes-- > 0 ? 'close' : undefined);
  const b = core.backend();
  assert.deepEqual(await b.size(), { w: 1280, h: 800 });
  assert.equal(core.ops().length, 2);
  core.twist = (r) => (r.op === 'roster' ? 'close' : undefined);
  assert.match((await fails(b.size())).message, /closed the connection before it answered/);
  assert.equal(core.ops().length, 4);
  await b.close();
});
await check('an act whose connection closes before the answer is never sent twice', async () => {
  looked();
  core.twist = (r) => (r.op === 'act' ? 'close' : undefined);
  const b = core.backend();
  assert.match((await fails(b.type('abc'))).message, /closed the connection before it answered type\. Whether type was done is NOT known/);
  assert.deepEqual(core.verbs(), ['type']);
  await b.close();
});
await check('a reply in pieces, and several lines in one read', async () => {
  const b = core.backend();
  core.twist = () => ({ raw: (line) => line.match(/[\s\S]{1,7}/g) });
  assert.deepEqual(await b.size(), { w: 1280, h: 800 });
  core.twist = () => ({ raw: (line) => [`\n{"v":1,"id":999,"ok":true,"result":{}}\n${line}{"v":1,"id":998,"ok":true,"result":{}}\n`] });
  assert.deepEqual(await b.size(), { w: 1280, h: 800 });
  const s = new LineSplitter(64);
  assert.deepEqual([s.push(Buffer.from('ab')), s.push(Buffer.from('c\nd\ne')), s.push(Buffer.from('\n'))], [[], ['abc', 'd'], ['e']]);
  assert.throws(() => s.push(Buffer.alloc(100, 97)), /longer than/);
  await b.close();
});
await check('a line that is not a reply ends the connection with a plain sentence', async () => {
  core.twist = (r) => (r.op === 'roster' ? { raw: () => ['nonsense\n'] } : undefined);
  const b = core.backend();
  assert.match((await fails(b.size())).message, /not a reply of its protocol/);
  await b.close();
});
await check('a core that stopped after the start is an error that says how to start it', async () => {
  const b = core.backend();
  await core.stop();
  assert.match((await fails(b.click({ x: 1, y: 1 }, 'left', 1))).message, /no desktop core is running.*nexus-core-gate/s);
});
await check('keys: web names, aliases and combos', () => {
  assert.deepEqual(coreKey('cmd+s'), { key: 's', modifiers: ['meta'] });
  assert.deepEqual(coreKey('ctrl++'), { key: '+', modifiers: ['ctrl'] });
  assert.deepEqual(coreKey('Page_Down'), { key: 'PageDown', modifiers: [] });
  assert.deepEqual(coreKey('space'), { key: ' ', modifiers: [] });
  assert.throws(() => coreKey('hyper+a'), /not a modifier/);
});

// ── inside the tool (createDesktop): the guards stay in front ──
const tool = (b = core.backend(), extra = {}) => {
  const home = folder();
  return { home, d: createDesktop({ mode: 'virtual', home, sharedStopFile: path.join(home, 'shared-stop'), guestDir: path.join(home, 'guest'), backend: b, failsafe: 'off', ...extra }) };
};
const text = (r) => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
/** what was asked of the core that could change the desktop (the tool also reads the screen around an action) */
const acts = () => core.verbs().filter(v => v !== 'screenshot');

await check('tool: a refusal is an error with the core\'s reason, never a success; the audit log has no token', async () => {
  core.twist = (r) => (r.op === 'act' && r.args.verb === 'click' ? { error: { code: 'act_not_allowed', message: 'that application is not on the act allow-list; nothing was done' } } : undefined);
  const { d, home } = tool();
  const r = await d.handle({ action: 'left_click', coordinate: [200, 200] });
  assert.equal(r.isError, true);
  assert.ok(text(r).includes('act_not_allowed'));
  assert.deepEqual(acts(), ['click']);
  assert.ok(!fs.readFileSync(path.join(home, 'desktop-actions.log'), 'utf8').includes(TOKEN));
  await d.close();
});
await check('tool: the stop file and the launch allow-list answer before the core is asked to act', async () => {
  const { d, home } = tool();
  const l = await d.handle({ action: 'launch', app: 'not-on-the-list' });
  assert.equal(l.isError, true);
  assert.match(text(l), /launch allow-list/);
  assert.deepEqual(acts(), []);
  fs.writeFileSync(path.join(home, 'DESKTOP_STOP'), 'x');
  const r = await d.handle({ action: 'left_click', coordinate: [10, 10] });
  assert.match(text(r), /STOPPED/);
  assert.deepEqual(acts(), []);   // the tool may read the screen before it looks at the stop file (as with every backend); it sends nothing that acts
  await d.close();
});
await check('tool: the fail-safe spot trips on the pointer reader, and nothing is sent to act', async () => {
  const { d } = tool(core.backend({ pointer: async () => ({ x: 0, y: 0 }) }), { mode: 'real', failsafe: 'tl' });
  const r = await d.handle({ action: 'left_click', coordinate: [100, 100] });
  assert.match(text(r), /FAILSAFE/);
  assert.deepEqual(acts(), []);
  await d.close();
});
await check('tool: the routes that would go around the gate are refused', async () => {
  const { d } = tool();
  for (const action of ['osa', 'macshortcut', 'guest_press', 'guest_set_value', 'guest_focus', 'guest_scan']) {
    const r = await d.handle({ action, source: 'return 1', ref: 'g1', text: 'x', op: 'run', name: 'n' });
    assert.equal(r.isError, true, action);
    assert.match(text(r), /around the core's gate/, action);
  }
  assert.deepEqual(core.requests, []);
  await d.close();
});
await check('tool: an action the core did is not reported as failed when the core then refuses the screenshot', async () => {
  core.twist = (r) => (r.op === 'act' && r.args.verb === 'screenshot' ? { error: { code: 'scope', message: 'the token has no scope for screenshot' } } : undefined);
  const { d } = tool();
  const r = await d.handle({ action: 'left_click', coordinate: [200, 200] });
  assert.ok(!r.isError, text(r));
  assert.match(text(r), /done, but no screenshot: the desktop core refused screenshot \(scope\)/);
  assert.deepEqual(acts(), ['click']);
  await d.close();
});
await check('tool: windows and screenshot work', async () => {
  core.twist = (r) => (r.op === 'act' && r.args.verb === 'screenshot' ? { result: { intent: 'i', preflight: null, result: { width: 1280, height: 800, format: 'raw_bgrx', data_b64url: Buffer.alloc(1280 * 800 * 4).toString('base64url') } } } : undefined);
  const { d } = tool();
  assert.ok(text(await d.handle({ action: 'windows' })).includes('Mailer'));
  const s = await d.handle({ action: 'screenshot' });
  assert.ok(!s.isError, text(s));
  assert.match(text(s), /screenshot 1280×800 \(x11 native core\)/);
  assert.ok(s.content.some(c => c.type === 'image'));
  await d.close();
});

// ── 0.16.1 ──
/** the tool over the macOS shape of the core backend (elements), with a settable environment for the backend */
const eltool = (env = {}) => tool(core.backend({ platform: 'darwin', env }));
const log = (home) => fs.readFileSync(path.join(home, 'desktop-actions.log'), 'utf8');
const rows = (home) => log(home).trim().split('\n').map(l => JSON.parse(l));
const step1 = { screenshot: false, expect_front: 'Editor' };
const ids = (r) => { const a = r.op === 'act' ? r.args.args : r.args; return [a._run, a._task_id, a._step]; };
const carried = () => core.ops().filter(r => r.op !== 'roster');

await check('capture ids: from the environment on every tree and act request, the step counting up per tool call; never a sentence; the audit line has them and says capture on', async () => {
  core.twist = (r) => (r.op === 'hello' ? { result: { protocol: 1, capture_on: true } } : undefined);
  const { d, home } = eltool({ NEXUS_DESKTOP_CORE_RUN: 'run-1.a', NEXUS_DESKTOP_CORE_TASK_ID: 'task:7' });
  await d.handle({ action: 'scan', _task: 'a sentence about the task' });
  await d.handle({ action: 'press', ref: 'e1', ...step1 });
  await d.handle({ action: 'set_value', ref: 'e2', text: 'x1', ...step1 });
  assert.deepEqual(carried().map(r => [r.args.verb ?? r.op, ...ids(r)]), [
    ['tree', 'run-1.a', 'task:7', 1], ['click', 'run-1.a', 'task:7', 2], ['type', 'run-1.a', 'task:7', 3], ['grab', 'run-1.a', 'task:7', 3]]);
  assert.ok(core.ops().filter(r => r.op === 'roster').every(r => !('_run' in r.args)));
  assert.ok(!JSON.stringify(core.requests).includes('_task"') && !JSON.stringify(core.requests).includes('a sentence about'));
  assert.deepEqual(rows(home).map(x => [x.action, x.run, x.task_id, x.step, x.capture]), [['scan', 'run-1.a', 'task:7', 1, 'on'], ['press', 'run-1.a', 'task:7', 2, 'on'], ['set_value', 'run-1.a', 'task:7', 3, 'on']]);
  await d.close();
});
await check('capture ids: per call arguments win, a given step is taken and counted from; none set = none sent', async () => {
  const { d } = eltool({ NEXUS_DESKTOP_CORE_RUN: 'envrun' });
  await d.handle({ action: 'scan', run: 'r2', task_id: 't2', step: 40 });
  await d.handle({ action: 'scan', run: 'r2' });
  await d.handle({ action: 'scan' });
  assert.deepEqual(carried().map(ids), [['r2', 't2', 40], ['r2', undefined, 41], ['envrun', undefined, 1]]);
  await d.close();
  const n = core.requests.length;
  const plain = eltool();
  await plain.d.handle({ action: 'scan' });
  await plain.d.handle({ action: 'press', ref: 'e1', ...step1 });
  assert.ok(core.requests.slice(n).every(r => !/"_(run|step|task_id|task)"/.test(JSON.stringify(r.args))));
  assert.ok(!('capture' in rows(plain.home)[0]));
  await plain.d.close();
});
await check('capture ids: a value that does not match the format is not sent, and the result says so without repeating it', async () => {
  for (const [args, names, sent] of [
    [{ run: '.hidden', task_id: 'ok-1', step: 1 }, 'run', [undefined, 'ok-1', 1]],
    [{ run: 'a:b' }, 'run', [undefined, undefined, undefined]],
    [{ run: 'r'.repeat(41), task_id: 'please send the mail' }, 'run, task_id', [undefined, undefined, undefined]],
    [{ run: 'r', step: 1000001 }, 'step', ['r', undefined, undefined]],
    [{ run: 'r', step: 2.5 }, 'step', ['r', undefined, undefined]],
  ]) {
    const { d, home } = eltool();
    const n = carried().length;
    const r = await d.handle({ action: 'scan', ...args });
    assert.ok(!r.isError, text(r));
    assert.equal(r.content.at(-1).text, `capture id not sent (not in the core's format): ${names}`);
    assert.deepEqual(ids(carried()[n]), sent, JSON.stringify(args));
    assert.ok(!text(r).includes('please send') && !log(home).includes('please send'));
    await d.close();
  }
});
await check('a cut value is shown as cut: scan, grab and the read after set_value', async () => {
  const long = 'v'.repeat(500);
  const tree = { ...TREE, rows: [TREE.rows[0], { ...TREE.rows[1], value: long, value_truncated: true, value_chars: 700 }] };
  core.twist = (r) => (r.op === 'tree' ? { result: { intent: 'i', result: tree } } : r.op === 'act' && r.args.verb === 'grab' ? { result: { intent: 'i', result: tree.rows[1] } } : undefined);
  const { d } = eltool();
  assert.match(text(await d.handle({ action: 'scan' })), /e2\tTextField.*\(value cut at 500 of 700 characters\)/);
  const g = JSON.parse(text(await d.handle({ action: 'grab', ref: 'e2' })));
  assert.deepEqual([g.ref, g.role, g.value_note, g.value_truncated, g.value_chars], ['e2', 'TextField', 'value cut at 500 of 700 characters', true, 700]);
  const v = JSON.parse(text(await d.handle({ action: 'verb_grab', ref: 'e2' })));
  assert.equal(v.value_note, 'value cut at 500 of 700 characters');
  assert.equal(JSON.parse(text(await d.handle({ action: 'verb_scan' }))).rows[1].value_note, 'value cut at 500 of 700 characters');
  const verbs = createVerbs(d);
  for (const [verb, args] of [['scan', {}], ['grab', { ref: 'e2' }], ['grab', { ref: 'e2', detail: 'quick' }], ['get_content', { ref: 'e2' }], ['get_content', {}]]) {
    const out = text(await verbs.call(verb, args));
    assert.match(out, /value cut at 500 of 700 characters/, `${verb} ${JSON.stringify(args)}: ${out.slice(0, 300)}`);
  }
  const set = await d.handle({ action: 'set_value', ref: 'e2', text: 'v'.repeat(700), ...step1 });
  assert.ok(!set.isError, text(set));
  assert.match(text(set), /matches as far as it can be read \(value cut at 500 of 700 characters\)/);
  await d.close();
});
await check('insert: set_value insert:true types without clearing; set_value alone still clears; a backend without it sends nothing', async () => {
  const { d } = eltool();
  await d.handle({ action: 'scan' });
  const r = await d.handle({ action: 'set_value', ref: 'e2', text: 'added', insert: true, ...step1 });
  assert.ok(!r.isError, text(r));
  assert.match(text(r), /^inserted 5 chars into e2 at the caret, nothing cleared — read back: the value holds the inserted text/);
  await d.handle({ action: 'set_value', ref: 'e2', text: 'whole', ...step1 });
  assert.deepEqual(core.ops().filter(x => x.args.verb === 'type').map(x => [x.args.args.text, x.args.args.clear]), [['added', false], ['whole', true]]);
  core.twist = (x) => (x.args?.verb === 'grab' ? { error: { code: 'stale', message: 'stale: gone' } } : undefined);
  const lost = await d.handle({ action: 'set_value', ref: 'e2', text: 'more', insert: true, ...step1 });
  assert.ok(!lost.isError, text(lost));
  assert.match(text(lost), /read back failed \(stale\): scan and check before doing it again/);
  await d.close();
  const other = tool({ name: 'other', size: async () => ({ w: 100, h: 100 }), windows: async () => '', cursor: async () => ({ x: 5, y: 5 }), axScan: async () => ({ app: 'A', window: 'W', els: [{ p: [0], r: 'AXTextField', t: 'f', d: '', v: '', x: 1, y: 1, w: 5, h: 5, e: true }] }), axAct: async () => { throw new Error('must not be called'); } });
  await other.d.handle({ action: 'scan' });
  assert.match(text(await other.d.handle({ action: 'set_value', ref: 'e1', text: 'q', insert: true, screenshot: false, allow_front_change: true })), /native core backend only: nothing was sent/);
  await other.d.close();
});
await check('text is sent as text: printable characters given to key are refused, naming type; nothing is sent or written down', async () => {
  looked();
  const { d, home } = eltool();
  for (const t of ['h u n t e r 2', 'hunter2', 'a b', 'shift+a shift+b']) {
    const r = await d.handle({ action: 'key', text: t, ...step1 });
    assert.equal(r.isError, true, t);
    assert.match(text(r), /action:"type"/, t);
    assert.ok(!text(r).includes('hunter'), text(r));
  }
  assert.deepEqual(acts(), []);
  assert.ok(!log(home).includes('hunter') && !log(home).includes('h u n'));
  for (const t of ['y', 'ctrl+s', 'Tab y', 'Return']) assert.ok(!(await d.handle({ action: 'key', text: t, ...step1 })).isError, t);
  assert.deepEqual(core.ops().filter(x => x.args.verb === 'keypress').map(x => x.args.args.key), ['y', 's', 'Tab', 'y', 'Enter']);
  assert.deepEqual(rows(home).slice(-4).map(x => x.key), ['char', 'ctrl+s', 'char', 'Return']);
  assert.throws(() => coreKeys('o k'), /2 printable characters/);
  await d.close();
});
await check('one form for an element: scan, press, grab and set_value name it by its ref, roles without AX', async () => {
  const { d } = eltool();
  const scan = text(await d.handle({ action: 'scan' }));
  assert.match(scan, /\ne1\tButton\t"Save".*\ne2\tTextField\t"Subject".*\ne3\tTextField\/SecureTextField\t"Password"/);
  const press = text(await d.handle({ action: 'press', ref: 'e1', ...step1 }));
  assert.match(press, /^pressed e1 \(Button "Save"\) via element action/);
  const grab = text(await d.handle({ action: 'grab', ref: 'e3' }));
  assert.equal(JSON.parse(grab).ref, 'e3');
  for (const s of [scan, press, grab, text(await d.handle({ action: 'verb_scan', filter: { interactive: true } }))]) assert.doesNotMatch(s, /AX|\[\d+,\s*\d+\]\s*path|"p":/);
  assert.equal(JSON.parse(text(await d.handle({ action: 'verb_scan', filter: { interactive: true } }))).rows.length, 3);
  await d.close();
});
const table = [];
await check('tool: every reason code comes first in the result, then a sentence; the log holds the code and not the message', async () => {
  const { d, home } = tool();
  for (const code of CODES) {
    core.twist = (r) => (r.op === 'act' ? { error: { code, message: 'words of the core', data: { approval: 'a-1' } } } : undefined);
    const n = core.ops().filter(r => r.op === 'act').length;
    const r = await d.handle({ action: 'left_click', coordinate: [CODES.indexOf(code) + 20, 300], screenshot: false });
    assert.equal(r.isError, true, code);
    assert.ok(CORE_REASONS[code], `no sentence for ${code}`);
    assert.ok(text(r).startsWith(`${code}: ${CORE_REASONS[code]} — the desktop core refused click (${code}): words of the core`), text(r));
    assert.equal(core.ops().filter(x => x.op === 'act').length, n + 1, code);
    const row = rows(home).at(-1);
    assert.deepEqual([row.error, row.code], [code, code]);
    table.push(text(r).split('\n')[0]);
  }
  assert.ok(!log(home).includes('words of the core'));
  assert.match(CORE_REASONS.act_never_listed, /stop, do not retry/);
  assert.match(CORE_REASONS.covered, /sheet, dialog.*scan that window/);
  await d.close();
});
await check('an unknown outcome says: read again, do not retry blindly', async () => {
  const b = core.backend();
  for (const error of [{ code: 'platform_error', message: 'lost; the outcome is unknown: read the screen again before repeating', data: { kind: 'uncertain' } }, { code: 'platform_error', message: 'too slow', data: { kind: 'timeout' } }]) {
    core.twist = (r) => (r.op === 'act' ? { error } : undefined);
    const e = await fails(b.click({ x: 1, y: 1 }, 'left', 1));
    assert.ok(e.message.startsWith('platform_error: the outcome is UNKNOWN: read again before repeating, do not retry blindly'), e.message);
    assert.match(e.message, /could not say whether click was done/);
    assert.doesNotMatch(e.message, /refused/);
  }
  await b.close();
  const s = core.backend({ timeoutMs: 120 });
  core.twist = (r) => (r.op === 'act' ? 'silent' : undefined);
  assert.match((await fails(s.click({ x: 1, y: 1 }, 'left', 1))).message, /^uncertain: the outcome is UNKNOWN: read again before repeating, do not retry blindly/);
  await s.close();
});
await check('ok:true with no result: the outcome is unknown, never a JavaScript error and never called a failure', async () => {
  const { d } = tool();
  for (const result of [undefined, null, {}, { intent: 'i' }, { intent: 'i', result: null }]) {
    core.twist = (r) => (r.op === 'act' ? { raw: () => [JSON.stringify({ v: 1, id: r.id, ok: true, ...(result === undefined ? {} : { result }) }) + '\n'] } : undefined);
    const r = await d.handle({ action: 'mouse_move', coordinate: [50 + core.ops().length, 60], screenshot: false });
    assert.equal(r.isError, true);
    assert.match(text(r), /^no_result: the core said ok and gave no result: the outcome is unknown/, text(r));
    assert.doesNotMatch(text(r), /failed|Cannot read|undefined|TypeError/);
  }
  core.twist = (r) => (r.op === 'roster' ? { result: {} } : undefined);
  assert.match((await fails(core.backend().size())).message, /^no_result: /);
  await d.close();
});
await check('a core that repeats the request: the typed text is replaced in the result and in the log', async () => {
  const { d, home } = eltool();
  await d.handle({ action: 'scan' });
  const secret = 'Correct "horse"\nbattery staple 4711';
  const cases = [
    [secret, (a) => `bad request ${JSON.stringify(a)}`],
    [secret, (a) => `cannot type ${a.text} here`],
    [secret, (a) => `request was cut: ${JSON.stringify(a.text).slice(1, 30)}`],
    ['9431', (a) => `bad value '${a.text}' given`],
    ['zq', (a) => `value ${a.text} refused`],
  ];
  for (const [t, say] of cases) {
    for (const extra of [{ action: 'set_value', ref: 'e2' }, { action: 'type', allow_front_change: true }]) {
      core.twist = (r) => (r.op === 'act' && ['type', 'paste'].includes(r.args.verb) ? { error: { code: 'bad_args', message: say(r.args.args), data: { echo: r.args.args.text } } } : undefined);
      const r = await d.handle({ ...extra, ...step1, text: t });
      assert.equal(r.isError, true);
      assert.match(text(r), /^bad_args: /);
      assert.ok(text(r).includes('<text>'), text(r));
      for (const piece of [t, 'horse', 'battery staple', '4711', '9431']) assert.ok(!text(r).includes(piece) && !log(home).includes(piece), `${piece} -- ${text(r)}`);
    }
  }
  core.twist = (r) => (r.op === 'act' ? { error: { code: 'scope', message: 'no scope for click' } } : undefined);
  const own = await d.handle({ action: 'type', ...step1, allow_front_change: true, text: 'scope' });
  assert.ok(text(own).startsWith(`scope: ${CORE_REASONS.scope} — the desktop core refused type (scope): no <text> for click`), text(own));   // only the core's words are changed
  assert.equal(scrubText('the window is gone', ['is']), 'the window <text> gone');
  assert.equal(scrubText('the window is gone', ['o']), 'the window is gone');
  await d.close();
});
await check("screen capture refusals are the core's own words, unchanged", async () => {
  for (const [code, message] of [['app_scope', 'a capture of the whole screen shows every window; a token limited to applications or windows must name a window'], ['platform_error', 'screen capture is not built on macOS yet']]) {
    core.twist = (r) => (r.args?.verb === 'screenshot' ? { error: { code, message } } : undefined);
    const { d } = tool();
    const r = await d.handle({ action: 'screenshot' });
    assert.equal(r.isError, true);
    assert.equal(text(r), `desktop screenshot failed: the desktop core refused screenshot (${code}): ${message}`);
    await d.close();
  }
});
await check('the CLI with the lever set and no core, or a mistyped value: one sentence, exit 2, no stack trace', () => {
  const home = folder();
  const server = new URL('../dist/server.js', import.meta.url).pathname;
  const env = { PATH: process.env.PATH, HOME: home, NEXUS_BROWSER_HOME: home, NEXUS_DESKTOP_STOP_FILE: 'home', NEXUS_DESKTOP: 'real', DISPLAY: ':7' };
  for (const [lever, want] of [['1', /^no desktop core is running: there is no socket at /], ['yess', /^NEXUS_DESKTOP_CORE="yess" is not understood/]]) {
    for (const args of [['windows'], ['cleanup', '--dry-run'], ['cleanup', '--close'], ['doctor', '--front'], []]) {
      const r = spawnSync(process.execPath, [server, ...args], { env: { ...env, NEXUS_DESKTOP_CORE: lever, NEXUS_DESKTOP_CORE_SOCKET: path.join(home, 'none.sock'), NEXUS_DESKTOP_CORE_TOKEN_FILE: core.tokenFile }, encoding: 'utf8', input: '', timeout: 20_000 });
      const lines = r.stderr.trim().split('\n');
      assert.deepEqual([r.status, lines.length, r.stdout], [2, 1, ''], `${lever} ${args}: ${r.status} ${r.stderr.slice(0, 400)}`);
      assert.match(lines[0], want);
    }
  }
});
// ── a long request text: no regular expression is built from it, and a scrubber that fails passes nothing on ──
const PASSWORD_LINE = 'DB_PASSWORD=Fake-Hunter2-Secret!9931';   // invented
// lines like a settings file: this is content on which a pattern built from the text threw from about 21,000 characters
const varied = (n) => { let s = `${PASSWORD_LINE}\n`; for (let i = 0; s.length < n; i++) s += `setting_line_${i} = some ordinary value\n`; return s.slice(0, n); };
const repeated = (n) => 'x'.repeat(n);
const spellings = (t) => [t, JSON.stringify(t).slice(1, -1), t.toUpperCase(), t.toLowerCase()];
/** the first 12-character piece of the text (in any of its spellings) that `hay` holds, or null */
const leak = (hay, t) => {
  const grams = new Set(); for (const f of spellings(t)) for (let i = 0; i + 12 <= f.length; i++) grams.add(f.slice(i, i + 12));
  for (let i = 0; i + 12 <= hay.length; i++) if (grams.has(hay.slice(i, i + 12))) return hay.slice(i, i + 12);
  return null;
};
/** a core message that repeats the request: whole, as JSON, in capitals, and a cut piece */
const echoing = (t) => `could not put "${t}" (json ${JSON.stringify(t)}) capitals ${t.toUpperCase()} cut ${t.slice(40, 90)} into the field`;
const clean = (r, home, t, where) => { assert.equal(leak(text(r), t), null, `${where}: the result holds the text`); assert.equal(leak(log(home), t), null, `${where}: the log holds the text`); };
const LONG_CASES = [['secure_field', 'type'], ['uncertain', 'type'], ['act_never_listed', 'type'], ['covered', 'paste'], ['stale', 'run']];
const longCall = (how, t) => (how === 'run' ? { action: 'run', script: `type ${JSON.stringify(t)}`, expect_front: 'Editor', screenshot: false } : { action: 'type', ...step1, allow_front_change: true, text: t, ...(how === 'paste' ? { type_via: 'paste' } : {}) });
const refusing = (code) => (r) => (r.op === 'act' && ['type', 'paste'].includes(r.args.verb) ? { error: { code, message: echoing(r.args.args.text) } } : undefined);

await check('a refused type, paste and run script of 30,000 characters: the reason code comes first, and no piece of the text is in the result or the log', async () => {
  looked();
  for (const [name, t] of [['varied', varied(30_000)], ['one character', repeated(30_000)]]) {
    for (const [code, how] of LONG_CASES) {
      core.twist = refusing(code);
      const { d, home } = tool();
      const where = `${name} ${code} ${how}`, n = core.verbs().length;
      const r = await d.handle(longCall(how, t));
      assert.equal(r.isError, true, where);
      assert.ok(core.verbs().slice(n).includes(how === 'paste' ? 'paste' : 'type'), `${where}: the core was not asked`);
      clean(r, home, t, where);
      const verb = how === 'paste' ? 'paste' : 'type', said = `${code}: ${CORE_REASONS[code]} — the desktop core refused ${verb} (${code}): `;
      assert.ok(how === 'run' ? text(r).includes(`step 1: ${said}`) : text(r).startsWith(said), `${where}: ${text(r).slice(0, 300)}`);
      assert.ok(text(r).includes('<text>') && !text(r).includes(CORE_WORDS_DROPPED), `${where}: the scrubber itself did the work`);
      assert.ok(rows(home).some(x => x.error === code), `${where}: ${log(home).slice(0, 300)}`);
      await d.close();
    }
  }
});
await check('200,000 characters: more than one request holds, so nothing is sent; each call answers within 5 s with no piece of the text', async () => {
  for (const t of [varied(200_000), repeated(200_000)]) {
    for (const [code, how] of LONG_CASES) {
      core.twist = refusing(code);
      const { d, home } = tool();
      const t0 = Date.now(), r = await d.handle(longCall(how, t));
      assert.ok(Date.now() - t0 < 5000, `${how}: ${Date.now() - t0} ms`);
      assert.equal(r.isError, true);
      assert.match(text(r), /the desktop core reads at most 65536\. Nothing was sent\./);
      clean(r, home, t, how);
      await d.close();
    }
  }
  assert.ok(!core.verbs().some(v => v === 'type' || v === 'paste'));
});
await check('200,000 and 100,000 characters in a refusal: the reason code first, no piece of the text, within 5 s', () => {
  for (const n of [100_000, 100_001, 200_000]) {
    for (const t of [varied(n), repeated(n)]) {
      for (const [code] of LONG_CASES) {
        const t0 = Date.now();
        const e = refusalOf('type', { code, message: echoing(t) }, (words) => scrubText(words, [t]));
        assert.ok(Date.now() - t0 < 5000, `${n} ${code}: ${Date.now() - t0} ms`);
        assert.ok(e.message.startsWith(`${code}: ${CORE_REASONS[code]} — the desktop core refused type (${code}): `), e.message.slice(0, 300));
        assert.equal(leak(e.message, t), null, `${n} ${code}`);
        assert.ok(e.message.includes('<text>'));
        if (n > 100_000) assert.ok(e.message.endsWith(': <text>'), 'above the cap the words of the core are replaced whole');
      }
    }
  }
});
await check('characters whose case changes the length (U+0130, sharp s, ligatures), echoed in another case: replaced', async () => {
  looked();
  let t = ''; for (let i = 0; t.length < 300; i++) t += `İs${i} groß ﬁle ǰ ΐ ŉ ΟΔΟΣ Ünï K;`;
  t = t.slice(0, 300);
  assert.ok(t.toLowerCase().length !== t.length && t.toUpperCase().length !== t.length);
  const swapped = t.replace(/[a-z]/gi, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));
  for (const echo of [t, t.toUpperCase(), t.toLowerCase(), swapped]) assert.equal(scrubText(`no ${echo} here`, [t]), 'no <text> here', echo.slice(0, 40));
  const { d, home } = tool();
  for (const up of [true, false]) {
    core.twist = (r) => (r.op === 'act' && r.args.verb === 'type' ? { error: { code: 'bad_args', message: `value ${up ? r.args.args.text.toUpperCase() : r.args.args.text.toLowerCase()} refused` } } : undefined);
    const r = await d.handle(longCall('type', up ? t : `${t}.`));
    assert.ok(text(r).startsWith(`bad_args: ${CORE_REASONS.bad_args}`) && text(r).includes('value <text> refused'), text(r).slice(0, 300));
    clean(r, home, t, up ? 'capitals' : 'small');
  }
  // the text is text, never a pattern; a very short one is replaced only where no letter or digit touches it (surrogate pairs included)
  assert.equal(scrubText('got abc and A.C+(d)[e]$ here', ['a.c+(d)[e]$']), 'got abc and <text> here');
  assert.equal(scrubText('𝐀is is𝐀 9is is_ (IS) is', ['is']), '𝐀is is𝐀 9is is_ (<text>) <text>');
  await d.close();
});
await check('a scrub step that throws: the reason code, its sentence and the dropped-words note; nothing of the core\'s words or of the failure', () => {
  const t = `${PASSWORD_LINE} and more words of the request`;
  const boom = () => { throw new SyntaxError(`Invalid regular expression: /${t}/giu: Stack overflow`); };
  for (const code of CODES) {
    const e = refusalOf('type', { code, message: `echo ${t}`, data: { echo: t } }, boom);
    assert.ok(e instanceof CoreRefusal);
    assert.equal(e.code, code);
    assert.equal(e.message, `${code}: ${CORE_REASONS[code]} — the desktop core refused type (${code}) ${CORE_WORDS_DROPPED}`);
    assert.equal(e.data, undefined);
    assert.equal(e.cause, undefined);
  }
  const u = refusalOf('click', { code: 'platform_error', message: t, data: { kind: 'uncertain' } }, boom);
  assert.equal(u.message, `platform_error: ${CORE_UNKNOWN_OUTCOME} — the desktop core could not say whether click was done (platform_error) ${CORE_WORDS_DROPPED}`);
  const s = refusalOf('screenshot', { code: 'scope', message: t }, boom);
  assert.ok(s.message.startsWith(`scope: ${CORE_REASONS.scope} — `) && !leak(s.message, t), s.message);
});
await check('a reply the client cannot put into words (through the tool and at the handshake): the code and the note, no text', async () => {
  looked();
  const t = `${PASSWORD_LINE} and more words of the request`;
  const unreadable = { toString: 1, valueOf: 1 };   // as JSON may carry it: String() of this throws
  for (const error of [(a) => ({ code: 'secure_field', message: `echo ${a.text}`, data: { kind: unreadable } }), () => ({ code: 'secure_field', message: unreadable })]) {
    core.twist = (r) => (r.op === 'act' && r.args.verb === 'type' ? { error: error(r.args.args) } : undefined);
    const { d, home } = tool();
    const r = await d.handle(longCall('type', t));
    assert.equal(text(r).split('\n')[0], `secure_field: ${CORE_REASONS.secure_field} — the desktop core refused type (secure_field) ${CORE_WORDS_DROPPED}`);
    clean(r, home, t, 'unreadable');
    assert.equal(rows(home).at(-1).error, 'secure_field');
    await d.close();
  }
  core.twist = (r) => (r.op === 'hello' ? { error: { code: 'bad_token', message: unreadable } } : undefined);
  const e = await fails(core.backend().size());
  assert.equal(e.message, `bad_token: ${CORE_REASONS.bad_token} — the desktop core refused the connection (bad_token) ${CORE_WORDS_DROPPED}`);
});
await check('an error of the JavaScript engine that quotes the text: the audit log keeps its kind only', async () => {
  const t = `${PASSWORD_LINE} and more words of the request`;
  const b = core.backend();
  b.type = async (words) => { throw new SyntaxError(`Invalid regular expression: /${words}/giu: Stack overflow`); };
  const { d, home } = tool(b);
  for (const how of ['type', 'run']) assert.equal((await d.handle(longCall(how, t))).isError, true, how);
  assert.equal(leak(log(home), t), null, log(home));
  assert.ok(rows(home).filter(x => x.error === 'internal error (SyntaxError)').length >= 2, log(home));
  await d.close();
});
// ── 0.16.2 (the first run on a Mac) ──
const err = (code, message, data) => ({ error: { code, message, ...(data ? { data } : {}) } });
const rosterOf = (windows, front = windows[0].id) => ({ result: { intent: 'i', result: { displays: ROSTER.displays, front, count: windows.length, windows } } });
const treeOf = (rows) => ({ result: { intent: 'i', result: { ...TREE, rows } } });
/** another application is in front of the window that was scanned */
/** the Mailer in front and nothing can change that: a core of the new kind says `not_front` to a focus, an old one says done */
const mailerInFront = (r) => (r.op === 'roster' ? rosterOf(ROSTER.windows, 'x11:6291458')
  : CORE_MODE !== 'old' && r.op === 'act' && r.args.verb === 'windowAction' ? { error: { code: 'not_front', message: 'the window did not come to the front' } } : undefined);
const sent = (verb) => core.ops().filter(r => r.args.verb === verb).map(r => r.args.args);

await check('1: with another application in front, an element action goes to the core without allow_front_change; synthetic input is still refused', async () => {
  core.twist = mailerInFront;
  const { d, home } = eltool();
  await d.handle({ action: 'scan', app: 'Editor' });
  const set = await d.handle({ action: 'set_value', ref: 'e2', text: 'one', screenshot: false });
  assert.ok(!set.isError, text(set));
  const typed = await d.handle({ action: 'type', ref: 'e2', text: 'two', screenshot: false });
  assert.ok(!typed.isError, text(typed));
  assert.match(text(typed), /^inserted 3 chars into e2 at the caret, nothing cleared/);
  assert.ok(!(await d.handle({ action: 'press', ref: 'e1', screenshot: false })).isError);
  assert.deepEqual(sent('type').map(a => [a.ref, a.text, a.clear]), [['e2', 'one', true], ['e2', 'two', false]]);
  assert.equal(rows(home).find(x => x.action === 'type').via, 'element');
  const run = await d.handle({ action: 'run', script: 'set_value e2 -- three\ninsert e2 -- four\npress e1', screenshot: false });
  assert.ok(!run.isError, text(run));
  const n = sent('type').length + sent('keypress').length;
  for (const a of [{ action: 'type', text: 'x' }, { action: 'key', text: 'Return' }, { action: 'set_value', label: 'Subject', text: 'x' },
    { action: 'set_value', ref: 'e2', text: 'x', expect_front: 'Editor' }, { action: 'type', ref: 'e2', text: 'x', app: 'Editor' }]) {
    const r = await d.handle({ ...a, screenshot: false });
    assert.equal(r.isError, true, JSON.stringify(a));
    assert.match(text(r), /refused: /, JSON.stringify(a));
  }
  const enter = await d.handle({ action: 'type', ref: 'e2', text: 'x', press_enter: true, screenshot: false });
  assert.match(text(enter), /cannot press Return .* Nothing was sent\./);
  assert.equal(sent('type').length + sent('keypress').length, n);
  await d.close();
});
await check('1: a backend that is not the core keeps the guard for set_value and type with a ref', async () => {
  const other = tool({ name: 'other', size: async () => ({ w: 100, h: 100 }), windows: async () => '', cursor: async () => ({ x: 5, y: 5 }), state: async () => ({ app: 'Mailer', window: 'Inbox', windows: [], apps: [], focus: null }),
    type: async () => { throw new Error('must not be called'); }, axScan: async () => ({ app: 'Editor', window: 'W', els: [{ p: [0], r: 'AXTextField', t: 'f', d: '', v: '', x: 1, y: 1, w: 5, h: 5, e: true }] }), axAct: async () => { throw new Error('must not be called'); } });
  await other.d.handle({ action: 'scan' });
  for (const action of ['set_value', 'type']) assert.match(text(await other.d.handle({ action, ref: 'e1', text: 'q', screenshot: false })), /refused: /, action);
  await other.d.close();
});

const noShots = (code, message) => (r) => (r.args?.verb === 'screenshot' ? err(code, message) : undefined);
const NOTE = (code) => `this core takes no screenshots (${code}): results carry no picture; scan to see the state`;
const asked = () => core.verbs().filter(v => v === 'screenshot').length;
await check('2: after no_platform or scope the after-act screenshot is asked for once, said once; the screenshot action still asks and returns the core\'s words', async () => {
  for (const [code, message] of [['no_platform', 'capture is not built here'], ['scope', 'the token has no scope for screenshot']]) {
    core.twist = noShots(code, message);
    const { d } = tool();
    const before = asked();
    const first = await d.handle({ action: 'left_click', coordinate: [200, 200] });
    assert.ok(!first.isError, text(first));
    assert.ok(text(first).includes(NOTE(code)) && text(first).includes(message), text(first));
    for (const a of [{ action: 'left_click', coordinate: [210, 200] }, { action: 'scroll', coordinate: [210, 200] }, { action: 'mouse_move', coordinate: [220, 200], settle_until_change: true, settle_ms: 100 }]) {
      const r = await d.handle(a);
      assert.ok(!r.isError, text(r));
      assert.doesNotMatch(text(r), /screenshot|picture/, text(r));
    }
    assert.equal(asked() - before, 1, `${code}: ${asked() - before} screenshots asked for`);
    for (let i = 1; i <= 2; i++) {
      const s = await d.handle({ action: 'screenshot' });
      assert.equal(s.isError, true);
      assert.equal(text(s), `desktop screenshot failed: the desktop core refused screenshot (${code}): ${message}${code === 'scope' ? ' (the scopes of a token are chosen when it is made)' : ''}`);
      assert.equal(asked() - before, 1 + i);
    }
    // a new connection: asked for once more, and said once more
    core.closeAll();
    assert.ok(text(await d.handle({ action: 'left_click', coordinate: [230, 200] })).includes(NOTE(code)));
    assert.doesNotMatch(text(await d.handle({ action: 'left_click', coordinate: [240, 200] })), /screenshot/);
    assert.equal(asked() - before, 4);
    await d.close();
  }
});
await check('2: a run and a fill say it once and ask no more; a refusal that does not mean "no pictures" is reported each time, as before', async () => {
  looked();
  core.twist = noShots('no_platform', 'capture is not built here');
  const { d } = tool();
  const run = await d.handle({ action: 'run', script: 'click 5,5' });
  assert.ok(!run.isError, text(run));
  assert.ok(text(run).includes(NOTE('no_platform')), text(run));
  const again = await d.handle({ action: 'run', script: 'click 6,5' });
  assert.ok(!again.isError && !/screenshot|picture|failed/.test(text(again).split('run-result')[0]), text(again));
  const fill = await d.handle({ action: 'fill_field', coordinate: [200, 200], text: 'abc', expect_front: 'Editor' });
  assert.ok(!fill.isError, text(fill));
  assert.match(text(fill), /^filled field at \[200,200\]/);
  assert.equal(asked(), 1);
  await d.close();
  core.twist = noShots('platform_error', 'the display did not answer');
  const other = tool();
  for (const x of [1, 2]) assert.match(text(await other.d.handle({ action: 'left_click', coordinate: [x * 20, 200] })), /done, but no screenshot: the desktop core refused screenshot \(platform_error\)/);
  await other.d.close();
});

const PANELS = [win(31, 'Panel', 'Test panel', [40, 40], [600, 400]), win(33, 'Panel', '', [100, 120], [300, 120]), win(32, 'Panel', 'Test panel', [700, 40], [600, 400]), win(34, 'Other', 'Test panel', [0, 0], [200, 200])];
const trees = () => core.ops().filter(r => r.op === 'tree').map(r => r.args.container);
await check('3: two windows that both match are listed and none is scanned; window: <number> reads that one, also after the order changed', async () => {
  let order = PANELS;
  core.twist = (r) => (r.op === 'roster' ? rosterOf(order) : undefined);
  const { d, home } = eltool();
  const all = await d.handle({ action: 'scan', app: 'panel' });
  assert.equal(all.isError, true);
  assert.equal(text(all), 'desktop scan failed: 3 windows match: #1 "Test panel" 600x400 at 40,40, #2 (untitled) 300x120 at 100,120, #3 "Test panel" 600x400 at 700,40 (pass window: 1 to 3). Nothing was scanned: keep the same app and pass window: <number>');
  const two = await d.handle({ action: 'scan', app: 'Panel', window: 'test panel' });
  assert.match(text(two), /2 windows match: #1 "Test panel" 600x400 at 40,40, #2 "Test panel" 600x400 at 700,40 \(pass window: 1 or 2\)\. Nothing was scanned: keep the same app and pass window: <number>$/);
  assert.deepEqual(trees(), []);
  assert.equal(rows(home).at(-1).error, 'ambiguous_window');
  order = [PANELS[2], PANELS[3], PANELS[0], PANELS[1]];   // another window was raised since
  const picked = await d.handle({ action: 'scan', app: 'Panel', window: 2 });
  assert.ok(!picked.isError, text(picked));
  assert.match(text(picked), /^accessibility scan — Editor \/ "Notes\\tdraft" — read window #2 of 2 listed: "Test panel" 600x400 at 700,40 — /);
  assert.match(text(await d.handle({ action: 'scan', window: 1 })), /no window list is held for this request.*Nothing was scanned\./);
  assert.match(text(await d.handle({ action: 'scan', app: 'Panel', window: '2' })), /read window #2 of 2 listed/);
  assert.deepEqual(trees(), ['x11:32', 'x11:32']);
  assert.match(JSON.parse(text(await d.handle({ action: 'verb_scan', app: 'Panel', window: 1 }))).note, /^window #1 of 2 listed/);
  const beyond = await d.handle({ action: 'scan', app: 'Panel', window: 9 });
  assert.match(text(beyond), /there is no window 9 in that list; the windows now: 2 windows match: .*Nothing was scanned: keep the same app and pass window: <number>$/);
  assert.match(text(await d.handle({ action: 'scan', app: 'Panel' })), /3 windows match: #1 .*#3 \(untitled\)/);
  assert.equal(trees().length, 3);
  // the sheet, #3 of that list, closed since: its number is refused with the list as it is now; the others keep their numbers
  order = [PANELS[0], PANELS[2], PANELS[3]];
  assert.match(text(await d.handle({ action: 'scan', app: 'Panel', window: 3 })), /the listed window #3 has changed: it is gone \(it was \(untitled\) 300x120 at 100,120\); the windows now: 2 windows match: .*pass window: 1 or 2/);
  assert.equal(trees().length, 3);
  // one match: no list and no note
  const one = await d.handle({ action: 'scan', app: 'Other' });
  assert.ok(!one.isError && !/read window/.test(text(one)), text(one));
  await d.close();
});
await check('3: the untitled sheet is reached by its number; a number with nothing to pick from is refused; a title with digits stays a title', async () => {
  let order = [win(33, 'Panel', '', [100, 120], [300, 120]), win(31, 'Panel', 'Report 1', [40, 40], [600, 400])];
  core.twist = (r) => (r.op === 'roster' ? rosterOf(order) : undefined);
  const { d } = eltool();
  assert.match(text(await d.handle({ action: 'scan', window: 1 })), /scan with app \(or a window title\) first/);
  const titled = await d.handle({ action: 'scan', app: 'Panel', window: '1' });   // no list yet: a title holds the digit
  assert.ok(!titled.isError && !/read window/.test(text(titled)), text(titled));
  assert.match(text(await d.handle({ action: 'scan', app: 'Panel' })), /2 windows match: #1 \(untitled\)/);
  assert.match(text(await d.handle({ action: 'scan', app: 'Panel', window: '1' })), /read window #1 of 2 listed: \(untitled\) 300x120 at 100,120/);   // a list is held: the digit is its number
  assert.deepEqual(trees(), ['x11:31', 'x11:33']);
  await d.close();
});
await check('3: on another backend a number for window is the string it would have been', async () => {
  const seen = [];
  const other = tool({ name: 'other', size: async () => ({ w: 100, h: 100 }), windows: async () => '', cursor: async () => ({ x: 5, y: 5 }), axScan: async (q) => { seen.push(q.window); return { app: 'A', window: 'W', els: [] }; }, axAct: async () => { throw new Error('unused'); } });
  await other.d.handle({ action: 'scan', window: 2 });
  assert.deepEqual(seen, ['2']);
  await other.d.close();
});

/** the longest piece of `t` (any case) that `hay` holds, from 3 characters */
const longest = (hay, t) => { const h = hay.toLowerCase(), x = t.toLowerCase(); for (let n = x.length; n >= 3; n--) for (let i = 0; i + n <= x.length; i++) if (h.includes(x.slice(i, i + n))) return n; return 0; };
const P6 = 'Pw9!xQ', P11 = 'Sup3r$ecr3t', P40 = 'CorrectHorse-Battery-Staple-9931-tail-zz';   // invented
await check('4: a cut echo of 6 characters or more from the start or the end is replaced, in any case; under 6 and short middle pieces stay', async () => {
  for (const t of [P6, P11, P40]) {
    for (let n = 1; n < t.length; n++) {
      for (const piece of [t.slice(0, n), t.slice(-n)]) {
        for (const echo of [piece, piece.toUpperCase(), piece.toLowerCase()]) {
          const out = scrubText(`no "${echo}" here`, [t]);
          if (n >= 6) assert.equal(out, 'no "<text>" here', `${t.length}/${n} ${echo}`);
          else assert.equal(out, `no "${echo}" here`, `${t.length}/${n} ${echo}`);
        }
      }
    }
  }
  const middle = P40.slice(10, 21);
  assert.equal(scrubText(`no ${middle} here`, [P40]), `no ${middle} here`);
  assert.equal(scrubText(`no ${P40.slice(10, 22).toUpperCase()} here`, [P40]), 'no <text> here');
  assert.equal(scrubText('gap      here', ['      secret']), 'gap      here');   // blanks alone are not a piece
  const { d, home } = eltool();
  for (const code of ['bad_args', 'zzz_new']) {
    core.twist = (r) => (r.op === 'act' && r.args.verb === 'type' ? err(code, `could not put "${r.args.args.text.slice(0, 10).toUpperCase()}" into the field`) : undefined);
    const r = await d.handle({ action: 'type', text: P11, ...step1, allow_front_change: true });
    assert.ok(longest(text(r).split(':').slice(2).join(':'), P11) === 0 && longest(log(home), P11) < 6, text(r));
  }
  await d.close();
});

await check('5: the approval id is cleaned like the message; a code that is not a code is unknown (a token sent as the code)', async () => {
  looked();
  const typed = 'quartz lamp 3141';
  const { d, home } = tool();
  core.twist = (r) => (r.op === 'act' && r.args.verb === 'type' ? err('needs_approval', 'not done', { approval: `id-${r.token}-${r.args.args.text}` }) : undefined);
  const a = await d.handle(longCall('type', typed));
  assert.ok(text(a).includes('(approval id-<token>-<text>:'), text(a));
  for (const [code, t] of [[() => TOKEN, typed], [(x) => x.text, 'hunter2word']]) {
    core.twist = (r) => (r.op === 'act' && r.args.verb === 'type' ? err(code(r.args.args), 'no', undefined) : undefined);
    const r = await d.handle(longCall('type', t));
    assert.ok(text(r).startsWith('unknown: '), text(r));
    assert.ok(!text(r).includes('bbbbbbbbbb') && !text(r).includes(t), text(r));
    assert.equal(rows(home).at(-1).code, 'unknown');
  }
  assert.ok(!log(home).includes('bbbbbbbbbb') && !log(home).includes('hunter2word') && !log(home).includes(typed));
  core.twist = (r) => (r.op === 'hello' ? err('bad_request', `this core speaks protocol version 3 ${'z'.repeat(9000)}`) : undefined);
  const long = await fails(core.backend().size());
  assert.ok(long.message.length < 4400 && /\(cut at 4,000 of 9,0\d\d characters\)/.test(long.message), long.message.slice(-200));
  await d.close();
});
await check('5: a refusal of 5 MB comes back in under a second, cut and said to be cut', async () => {
  looked();
  const lorem = 'lorem ipsum '.repeat(440_000);
  const typed = `\n${'x'.repeat(4999)}`;
  for (const [say, t] of [[() => lorem, 'some words here'], [(x) => `${x}${lorem}`, 'some words here'], [(x) => x.repeat(1000), typed]]) {
    core.twist = (r) => (r.op === 'act' && r.args.verb === 'type' ? err('bad_args', say(r.args.args.text)) : undefined);
    const { d, home } = tool();
    const t0 = Date.now(), r = await d.handle(longCall('type', t));
    const ms = Date.now() - t0;
    assert.ok(ms < 1000, `${ms} ms`);
    assert.ok(text(r).startsWith(`bad_args: ${CORE_REASONS.bad_args}`), text(r).slice(0, 200));
    assert.match(text(r), /\.\.\. \(cut at 4,000 of [\d,]+ characters\)/);
    assert.ok(text(r).length < 4500, `${text(r).length}`);
    assert.equal(leak(text(r), t), null);
    assert.equal(leak(log(home), t), null);
    await d.close();
  }
  // a cut through an echo or a token leaves no part of it
  for (let at = 3900; at <= 4010; at += 3) {
    const e = refusalOf('type', { code: 'bad_args', message: `${'.'.repeat(at)}${P11} and ${TOKEN}${'.'.repeat(500)}` }, (w) => scrubText(w.split(TOKEN).join('<token>'), [P11]));
    assert.ok(longest(e.message.split('refused type')[1], P11) === 0 && !e.message.includes('ncg1.') && !e.message.includes('bbbbbbbb'), `at ${at}: ${e.message.slice(-120)}`);
  }
});
await check('5: a null row, rows that are no list, a place that is no pair, a null window: the worded no_result, never a JavaScript error', async () => {
  const JS = /TypeError|Cannot read|is not a function|not iterable|undefined/;
  const bad = [
    ['tree', { rows: [TREE.rows[0], null] }], ['tree', { rows: 'nope' }], ['tree', { rows: null }], ['tree', { rows: { length: 1 } }], ['tree', { rows: [{ ...TREE.rows[0], at: 5 }] }],
    ['tree', { rows: [{ ...TREE.rows[0], name: { toString: 1, valueOf: 1 } }] }],
  ];
  const { d } = eltool();
  for (const [, part] of bad) {
    core.twist = (r) => (r.op === 'tree' ? { result: { intent: 'i', result: { ...TREE, ...part } } } : undefined);
    const r = await d.handle({ action: 'scan' });
    assert.match(text(r), /^no_result: the core's answer could not be read \(the element scan\)/, `${JSON.stringify(part)}: ${text(r)}`);
    assert.doesNotMatch(text(r), JS);
  }
  for (const part of [{ windows: null }, { windows: [null] }, { windows: 'no' }, { displays: null }, { windows: [{ ...ROSTER.windows[0], at: null }] }]) {
    core.twist = (r) => (r.op === 'roster' ? { result: { intent: 'i', result: { ...ROSTER, ...part } } } : undefined);
    for (const a of [{ action: 'windows' }, { action: 'scan', app: 'Editor' }, { action: 'left_click', coordinate: [5, 50] }]) {
      const fresh = eltool();
      const r = await fresh.d.handle(a);
      assert.equal(r.isError, true, `${JSON.stringify(part)} ${a.action}: ${text(r)}`);
      assert.match(text(r), /no_result: the core's answer could not be read \(the window list\)/);
      assert.doesNotMatch(text(r), JS);
      await fresh.d.close();
    }
  }
  core.twist = () => undefined;
  await d.handle({ action: 'scan' });
  core.twist = (r) => (r.args?.verb === 'grab' ? { result: { intent: 'i', result: { ...TREE.rows[1], size: 'big' } } } : undefined);
  assert.match(text(await d.handle({ action: 'grab', ref: 'e2' })), /^no_result: the core's answer could not be read \(the element\)/);
  await d.close();
});

await check('6: a click by ref names the element; a run script can click by ref and insert, on this backend only', async () => {
  const { d } = eltool();
  await d.handle({ action: 'scan' });
  assert.match(text(await d.handle({ action: 'left_click', ref: 'e1', screenshot: false })), /^left_click on Button "Save" \[e1\]/);
  assert.match(text(await d.handle({ action: 'double_click', ref: 'e2', screenshot: false })), /^double_click on TextField "Subject" \[e2\]/);
  assert.match(text(await d.handle({ action: 'left_click', coordinate: [5, 50], screenshot: false })), /^left_click at \[5,50\]/);
  const n = sent('click').length;
  const run = await d.handle({ action: 'run', script: 'click e1\ninsert e2 -- more words', screenshot: false });
  assert.ok(!run.isError, text(run));
  assert.match(text(run), /L2 insert \(10 chars\)/);
  assert.ok(!text(run).includes('more words'));
  assert.deepEqual(sent('click')[n], { ref: 'e1', state_id: 's1-0badcafe' });
  assert.deepEqual(sent('type').at(-1), { ref: 'e2', state_id: 's1-0badcafe', text: 'more words', clear: false });
  assert.match(text(await d.handle({ action: 'run', script: 'click e1\ninsert TextField "Subject" -- z', validate: true })), /^VALID/);
  await d.close();
  const other = tool({ name: 'other', size: async () => ({ w: 100, h: 100 }), windows: async () => '', cursor: async () => ({ x: 5, y: 5 }), click: async () => { throw new Error('must not be called'); } });
  const r = await other.d.handle({ action: 'run', script: 'click e1\ninsert e2 -- z', screenshot: false });
  assert.match(text(r), /script NOT RUN/);
  assert.match(text(r), /unknown command "insert"/);
  assert.match(text(await other.d.handle({ action: 'run', script: 'click e1', validate: true })), /^INVALID/);
  await other.d.close();
});

await check('7: inside run an unknown outcome is UNKNOWN, not FAILED; its line starts with the reason code and the script stops there', async () => {
  looked();
  const cases = [
    ['no_result', (r) => ({ raw: () => [JSON.stringify({ v: 1, id: r.id, ok: true }) + '\n'] })],
    ['uncertain', () => err('uncertain', 'an earlier call is open')],
    ['platform_error', () => err('platform_error', 'lost; the outcome is unknown', { kind: 'uncertain' })],
    ['uncertain', () => 'silent'],
  ];
  for (const [code, how] of cases) {
    const { d } = tool(core.backend({ timeoutMs: 300 }));
    core.twist = (r) => (r.op === 'act' && r.args.verb === 'type' ? how(r) : undefined);
    const n = sent('click').length;
    const r = await d.handle({ action: 'run', script: 'click 5,50\ntype abc\nclick 6,50', expect_front: 'Editor', screenshot: false });
    assert.equal(r.isError, true);
    const line = text(r).split('\n').find(l => l.includes('L2 type (3 chars)') && l.includes(' ms '));
    assert.ok(line?.startsWith(`${code} — L2 `) && line.includes('UNKNOWN') && line.includes('read again before repeating'), `${code}: ${text(r)}`);
    assert.doesNotMatch(text(r), /FAILED/);
    assert.equal(sent('click').length, n + 1, `${code}: the step after it ran`);
    assert.ok(text(r).includes('"status":"unknown"'), text(r));
    await d.close();
  }
  const { d } = tool();
  core.twist = (r) => (r.op === 'act' && r.args.verb === 'type' ? err('stale', 'gone') : undefined);
  const r = await d.handle({ action: 'run', script: 'type abc', expect_front: 'Editor', screenshot: false });
  assert.match(text(r), /L1 type \(3 chars\) — \d+ ms — FAILED — stale: /);
  // the Return after the text: unknown is not "NOT sent"
  core.twist = (x) => (x.op === 'act' && x.args.verb === 'keypress' ? { raw: () => [JSON.stringify({ v: 1, id: x.id, ok: true }) + '\n'] } : undefined);
  const e = await d.handle({ action: 'run', script: 'type enter -- abc', expect_front: 'Editor', screenshot: false });
  assert.match(text(e), /\nno_result — L1 .*UNKNOWN/);
  assert.doesNotMatch(text(e), /NOT sent/);
  await d.close();
});

// the real core's shape is an object of true / false / null; a list of words is read too
const flags = (o) => ({ enabled: true, checked: null, selected: null, expanded: null, ...o });
const STATES = [
  { ...TREE.rows[0], states: flags({ enabled: false }) },
  { ...TREE.rows[1], states: ['Focused', 'expanded', 'not a word!', 7] },
  { ref: 'e4', id: 'el:0.3', role: 'Row', name: 'First', value: null, at: [160, 300], size: [80, 20], states: flags({ selected: true }) },
  { ref: 'e5', id: 'el:0.4', role: 'CheckBox', name: 'Keep', value: '0', at: [160, 330], size: [20, 20], states: flags({ checked: false, selected: false, expanded: false }) },
  { ref: 'e6', id: 'el:0.5', role: 'Button', name: 'Plain', value: null, at: [160, 360], size: [80, 20], states: flags({ selected: false }) },
];
await check('8: the states of a row are shown after the role; a disabled element is refused before anything is sent', async () => {
  core.twist = (r) => (r.op === 'tree' ? treeOf(STATES) : undefined);
  const { d, home } = eltool();
  const scan = text(await d.handle({ action: 'scan' }));
  assert.match(scan, /\ne1\tButton disabled\t"Save"\t@\[\d+,\d+\] \d+×\d+\n/);
  assert.match(scan, /\ne2\tTextField focused expanded\t"Subject".*value="hello"\n/);
  assert.match(scan, /\ne4\tRow selected\t"First"/);
  assert.match(scan, /\ne5\tCheckBox unchecked collapsed\t"Keep"/);
  assert.match(scan, /\ne6\tButton\t"Plain"/);
  assert.doesNotMatch(scan, /\(disabled\)|\(focused\)|not a word/);
  const n = core.ops().filter(r => r.op === 'act').length;
  for (const a of [{ action: 'press', ref: 'e1' }, { action: 'set_value', ref: 'e1', text: 'q' }, { action: 'type', ref: 'e1', text: 'q' }]) {
    const r = await d.handle({ ...a, screenshot: false });
    assert.equal(r.isError, true, a.action);
    assert.equal(text(r), 'disabled: the element is disabled; scan again or choose another');
    assert.equal(rows(home).at(-1).code, 'disabled');
  }
  assert.equal(core.ops().filter(r => r.op === 'act').length, n);
  const g = JSON.parse(text(await d.handle({ action: 'grab', ref: 'e1' })));   // the read of one element carries no states: the scan's stand
  assert.deepEqual([g.enabled, g.states], [false, ['disabled']]);
  const vs = JSON.parse(text(await d.handle({ action: 'verb_scan' }))).rows;
  assert.deepEqual(vs.map(x => [x.disabled ?? false, x.states]), [[true, ['disabled']], [false, ['focused', 'expanded']], [false, ['selected']], [false, ['unchecked', 'collapsed']], [false, undefined]]);
  const verbs = createVerbs(d);
  assert.match(text(await verbs.call('scan', {})), /\ne1 Button disabled "Save" @\d+,\d+ \d+x\d+\n/);
  assert.match(text(await verbs.call('snapshot', {})), /\ne4 Row selected "First"/);
  await d.close();
});
await check('8: a core that sends no states: every element is enabled and the lines are those of 0.16.1', async () => {
  const { d } = eltool();
  const scan = text(await d.handle({ action: 'scan' }));
  assert.match(scan, /\ne1\tButton\t"Save"\t@\[\d+,\d+\] \d+×\d+\ne2\tTextField\t"Subject"\t@\[\d+,\d+\] \d+×\d+\tvalue="hello"\t\(focused\)\ne3\t/);
  assert.ok(!(await d.handle({ action: 'press', ref: 'e1', screenshot: false })).isError);
  assert.ok(!('states' in JSON.parse(text(await d.handle({ action: 'grab', ref: 'e1' })))));
  await d.close();
});

// ── 0.16.2, the window pick (pre-publish pass): a number never means a place in the present order ──
const APPS = () => [win(11, 'Editor', 'Main', [0, 0], [800, 600]), win(12, 'Editor', 'Panel', [100, 100], [300, 200]), win(13, 'Editor', 'Panel', [500, 100], [320, 220]),
  win(2, 'Mailer', 'Inbox', [400, 200], [500, 400]), win(3, 'Mailer', 'Draft', [10, 500], [200, 100])];
/** a tool over a roster that the check changes */
const pickTool = (env) => { const state = { windows: APPS() }; core.twist = (r) => (r.op === 'roster' ? rosterOf(state.windows) : undefined); return { state, ...eltool(env) }; };
const reads = () => core.ops().filter(r => r.op === 'tree' || (r.op === 'act' && r.args.verb !== 'screenshot')).length;
const HELD = /no window list is held for "[a-z]+": here it is\. \d windows? match(es)?: #1 .*Nothing was scanned: keep the same app and pass window: <number>$/i;

await check('3: a pick reads the listed window: another application listed between, another spelling, windows reordered, opened and closed', async () => {
  const { d, state } = pickTool();
  await d.handle({ action: 'scan', app: 'Editor' });
  await d.handle({ action: 'scan', app: 'Mailer' });
  state.windows = APPS().reverse();
  assert.match(text(await d.handle({ action: 'scan', app: 'Editor', window: 1 })), /read window #1 of 3 listed: "Main" 800x600 at 0,0/);
  assert.match(text(await d.handle({ action: 'scan', app: 'edit', window: 2 })), /read window #2 of 3 listed: "Panel" 300x200 at 100,100/);
  assert.match(text(await d.handle({ action: 'scan', app: 'Mailer', window: 2 })), /read window #2 of 2 listed: "Draft"/);
  state.windows = [win(14, 'Editor', 'New', [1, 1], [90, 90]), ...APPS().reverse().filter(w => w.id !== 'x11:12')];
  assert.match(text(await d.handle({ action: 'scan', app: 'Editor', window: 3 })), /read window #3 of 3 listed: "Panel" 320x220 at 500,100/);
  assert.deepEqual(trees(), ['x11:11', 'x11:12', 'x11:3', 'x11:13']);
  const n = reads();
  const gone = await d.handle({ action: 'scan', app: 'Editor', window: 2 });
  assert.match(text(gone), /the listed window #2 has changed: it is gone \(it was "Panel" 300x200 at 100,100\); the windows now: 3 windows match: .*pass window: <number>$/);
  assert.equal(reads(), n);
  await d.close();
});
await check('3: with no list held for the application nothing is read or written: a different set of applications, no app, a restart', async () => {
  const none = async (d, a, re = HELD) => {
    const n = reads(), r = await d.handle({ action: 'scan', ...a });
    assert.equal(r.isError, true, `${JSON.stringify(a)}: ${text(r)}`);
    assert.match(text(r), re, JSON.stringify(a));
    assert.equal(reads(), n, JSON.stringify(a));
  };
  const { d, state } = pickTool();
  await d.handle({ action: 'scan', app: 'Editor' });
  state.windows = [win(40, 'TextEdit', 'Notes', [5, 5], [50, 50]), ...APPS().reverse()];
  await none(d, { app: 'Mailer', window: 1 });
  await none(d, { app: 'edit', window: 1 });   // 'edit' now names two applications: not the list of one of them
  await none(d, { window: 1 }, /no window list is held for this request.*Nothing was scanned\./);
  await d.close();
  const restarted = eltool();
  await none(restarted.d, { app: 'Editor', window: 1 });
  const n = reads();
  const w = await restarted.d.handle({ action: 'set_value', ref: 'e2', text: 'q', screenshot: false });
  assert.equal(w.isError, true, text(w));
  assert.equal(reads(), n);
  await restarted.d.close();
});

await check('3: a reconnect keeps the list: a pick 31 seconds later, across a closed and reopened connection, reads the listed window, also after it moved', async () => {
  const { d, state } = pickTool();
  await d.handle({ action: 'scan', app: 'Editor' });
  const before = core.connections;
  await new Promise((res) => setTimeout(res, 31_000));
  core.closeAll();   // what a core does to an idle connection
  state.windows = APPS().reverse().map(w => (w.id === 'x11:12' ? { ...w, at: [640, 320], size: [333, 222] } : w));
  assert.match(text(await d.handle({ action: 'scan', app: 'Editor', window: 2 })), /read window #2 of 3 listed: "Panel" 333x222 at 640,320/);
  assert.deepEqual(trees(), ['x11:12']);
  assert.ok(core.connections > before);
  await d.close();
});
await check('3: after a reconnect, the same id in another application, another process or under another title is not read: a fresh list comes', async () => {
  for (const [change, why] of [[{ app: 'Mailer', pid: 9 }, 'it belongs to another application now'], [{ pid: 9999 }, 'it belongs to another application now'], [{ title: 'Secrets' }, 'it has another title now']]) {
    const { d, state } = pickTool();
    await d.handle({ action: 'scan', app: 'Editor' });
    core.closeAll();
    state.windows = APPS().map(w => (w.id === 'x11:12' ? { ...w, ...change } : w));
    const n = reads();
    const r = await d.handle({ action: 'scan', app: 'Editor', window: 2 });
    assert.equal(r.isError, true, why);
    assert.ok(text(r).includes(`the listed window #2 has changed: ${why} (it was "Panel" 300x200 at 100,100); the windows now: `), text(r));
    assert.match(text(r), /keep the same app and pass window: <number>$/);
    assert.equal(reads(), n, why);
    await d.close();
  }
});

const INHERITED = ['constructor', 'toString', '__proto__', 'valueOf', 'hasOwnProperty', 'toLocaleString', 'isPrototypeOf', 'propertyIsEnumerable', '__defineGetter__', '__lookupSetter__'];
await check('6: a name every object inherits, as a reason code or a state, is an ordinary unknown word', async () => {
  const { d } = tool();
  for (const [i, code] of INHERITED.entries()) {
    core.twist = (r) => (r.op === 'act' ? err(code, 'words') : undefined);
    const r = await d.handle({ action: 'left_click', coordinate: [20 + i * 9, 300], screenshot: false });
    assert.doesNotMatch(text(r), /native code|\[object|function/, `${code}: ${text(r)}`);
    assert.ok(text(r).includes('the core refused and nothing says it may be retried'), `${code}: ${text(r)}`);
    assert.doesNotMatch(refusalOf('click', { code, message: 'm' }, () => { throw new Error('x'); }).message, /native code|function/, code);
  }
  await d.close();
  const states = Object.fromEntries(INHERITED.map(k => [k, true]));
  for (const s of [JSON.parse(JSON.stringify(states)), INHERITED]) {
    core.twist = (r) => (r.op === 'tree' ? treeOf([{ ...TREE.rows[0], states: s }]) : undefined);
    const e = eltool();
    const scan = await e.d.handle({ action: 'scan' });
    assert.ok(!scan.isError, text(scan));
    assert.doesNotMatch(text(scan), /native code|\[object|\(disabled\)/);
    await e.d.close();
  }
});
await check('6: a tree field that is an object where a text or a number is expected is the worded refusal', async () => {
  const odd = { toString: 1, valueOf: 1 };
  const { d } = eltool();
  for (const part of [{ more: odd }, { app: odd }, { title: {} }, { state_id: [] }, { rows: [{ ...TREE.rows[0], ref: odd }] }, { rows: [{ ...TREE.rows[0], role: {} }] }, { rows: [{ ...TREE.rows[0], value: odd }] }]) {
    core.twist = (r) => (r.op === 'tree' ? { result: { intent: 'i', result: { ...TREE, ...part } } } : undefined);
    assert.match(text(await d.handle({ action: 'scan' })), /^no_result: the core's answer could not be read \(the element scan\)/, JSON.stringify(part));
  }
  await d.close();
});
await check('8: an unreadable reply to an act is an unknown outcome, not a failure; to a read it is not', async () => {
  for (const reply of [() => 'nonsense\n', (r) => `{"v":7,"id":${r.id},"ok":true,"result":{}}\n`, (r) => `{"v":1,"id":${r.id},"ok":false,"error":{"code":5}}\n`]) {
    core.twist = (r) => (r.op === 'act' && r.args.verb === 'click' ? { raw: () => [reply(r)] } : undefined);
    const { d, home } = tool();
    const r = await d.handle({ action: 'left_click', coordinate: [20, 300], screenshot: false });
    assert.match(text(r), /^uncertain: the outcome is UNKNOWN: read again before repeating.*could not be read/, text(r));
    assert.doesNotMatch(text(r), /failed/);
    assert.equal(rows(home).at(-1).error, 'uncertain');
    core.twist = (x) => (x.op === 'roster' ? { raw: () => [reply(x)] } : undefined);
    assert.doesNotMatch((await fails(core.backend().size())).message, /UNKNOWN/);
    await d.close();
  }
});
await check('9: the MCP registration keeps unknown arguments (also where the SDK\'s schema has no passthrough), and the result names them', async () => {
  const saved = ['NEXUS_DESKTOP', 'NEXUS_DESKTOP_CORE', 'NEXUS_DESKTOP_CORE_SOCKET', 'NEXUS_DESKTOP_CORE_TOKEN_FILE'].map(k => [k, process.env[k]]);
  Object.assign(process.env, { NEXUS_DESKTOP: 'virtual', NEXUS_DESKTOP_CORE: '1', NEXUS_DESKTOP_CORE_SOCKET: core.sock, NEXUS_DESKTOP_CORE_TOKEN_FILE: core.tokenFile });
  try {
    let reg, call;
    const d = registerDesktopTool({ tool: (name, description, shape, cb) => { call = cb; return (reg = { inputSchema: { strict: 'no passthrough here, as with zod 4' } }); } }, folder());
    const parsed = reg.inputSchema.safeParse({ action: 'key', text: 'Return', enter: true, pressEnter: true });
    assert.deepEqual([parsed.data?.enter, parsed.data?.pressEnter], [true, true]);
    const r = text(await call({ action: 'key', text: 'Return', enter: true, submit: true, screenshot: false, expect_front: 'Editor' }));
    assert.match(r, /unknown argument "enter" was IGNORED/);
    assert.match(r, /"submit" accepted as "press_enter"/);   // a known other spelling is taken, and said
    await d.close();
  } finally { for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

// ── 0.16.3 ──
const clicks = () => sent('click'), typed = () => sent('type');
const keys = () => sent('keypress');
/** a scanned Editor window while another application is in front, in a process that has looked at nothing else */
const behind = async (rows) => {
  core.twist = (r) => (rows && r.op === 'tree' ? treeOf(rows) : mailerInFront(r));
  const t = eltool();
  await t.d.handle({ action: 'scan', app: 'Editor' });
  return t;
};
const script = (d, src, extra = {}) => d.handle({ action: 'run', script: src, screenshot: false, ...extra });

await check('1.3: in a script click / left_click / press by ref are element actions, and the type that follows lands in that element with another application in front', async () => {
  for (const line of ['click e2', 'left_click e2', 'press e2']) {
    const { d } = await behind();
    const n = clicks().length, m = typed().length;
    const r = await script(d, `${line}\nwait 10ms\ntype INVENTED-q7\ntype more`);
    assert.ok(!r.isError, `${line}: ${text(r)}`);
    assert.deepEqual(clicks().slice(n), [{ ref: 'e2', state_id: 's1-0badcafe' }], line);
    assert.deepEqual(typed().slice(m), [{ ref: 'e2', state_id: 's1-0badcafe', text: 'INVENTED-q7', clear: false }, { ref: 'e2', state_id: 's1-0badcafe', text: 'more', clear: false }], line);
    assert.doesNotMatch(text(r), /INVENTED-q7/);
    await d.close();
  }
});
await check('1.3: the element takes no text, or a key / a new scan came between: the script stops and nothing is typed; the front window is not trusted after an element action', async () => {
  for (const [src, extra, say] of [
    ['click e1\ntype INVENTED-q7', {}, /type after click e1: the element takes no text; give a ref or use set_value/],
    ['press e1\ntype INVENTED-q7', {}, /type after press e1: the element takes no text; give a ref or use set_value/],
    ['click e2\nkey Tab\ntype INVENTED-q7', {}, /not_front: the script's window \(Editor "Notes draft"\) is not in front and could not be brought there; nothing was sent/],
    ['click e2\nscan\ntype INVENTED-q7', {}, /type after click e2: the window was scanned again since/],
    ['click e2\ntype enter -- INVENTED-q7', {}, /no_element_return: the Return key could not be addressed to TextField "Subject"; the text was entered, Return was not sent/],
    ['click e2\ntype a\nkey Return', {}, /not_front: the script's window .* is not in front/],
  ]) {
    const { d } = await behind();
    const m = typed().length, k = keys().length;
    const r = await script(d, src, extra);
    assert.equal(r.isError, true, `${src}: ${text(r)}`);
    assert.match(text(r), say, src);
    assert.ok(typed().slice(m).every(a => a.ref === 'e2' && (a.text === 'a' || src.includes('type enter'))), `${src}: ${JSON.stringify(typed().slice(m))}`);
    if (src.endsWith('Return')) assert.equal(keys().length, k, 'Return went to the front window');
    assert.doesNotMatch(text(r), /INVENTED-q7/);
    await d.close();
  }
  core.twist = () => undefined;
  const { d } = eltool();
  await d.handle({ action: 'scan' });
  const m = typed().length;
  const r = await script(d, 'click e2\nclick 150,150\ntype abc', { expect_front: 'Editor' });   // a point click inside the script's window, then a bare type: both go to it
  assert.ok(!r.isError, text(r));
  assert.deepEqual(typed().slice(m), [{ text: 'abc' }]);
  const c = clicks().length;
  assert.match(text(await script(d, 'scan app=Editor\nclick e2\nclick 5,50\ntype abc')), /STOPPED at line 3 .*no_target: that point is outside the script's window \(Editor "Notes draft"\); nothing was sent/s);
  assert.equal(clicks().length, c + 1);
  assert.equal(typed().length, m + 1);
  await d.close();
});
await check('1.3: a disabled element is refused before anything is sent, by ref in a script and directly', async () => {
  const off = [{ ...TREE.rows[0], states: flags({ enabled: false }) }, TREE.rows[1]];
  const { d } = await behind(off);
  const n = core.verbs().filter(v => v !== 'screenshot').length;
  for (const line of ['click e1', 'left_click e1', 'press e1', 'dclick e1']) assert.match(text(await script(d, line)), /STOPPED.*disabled: the element is disabled/s, line);
  for (const action of ['left_click', 'right_click', 'double_click']) assert.equal(text(await d.handle({ action, ref: 'e1', screenshot: false })), 'disabled: the element is disabled; scan again or choose another');
  assert.equal(core.verbs().filter(v => v !== 'screenshot').length, n);
  await d.close();
});

const focused = () => sent('windowAction');
await check('2.3: focus_window with window: <number> picks from the list of the application; without a list it answers with the list; a string stays a title', async () => {
  const { d, state } = pickTool();
  const first = await d.handle({ action: 'focus_window', app: 'Editor', window: 2 });
  assert.equal(first.isError, true);
  assert.match(text(first), /^desktop focus_window failed: no window list is held for "Editor": here it is\. 3 windows match: #1 .*Nothing was focused: keep the same app and pass window: <number>$/);
  assert.deepEqual(focused(), []);
  assert.match(text(await d.handle({ action: 'focus_window', app: 'Editor', window: 2, screenshot: false })), /^focused window #2 of 3 listed: "Panel" 300x200 at 100,100/);
  assert.deepEqual(focused(), [{ action: 'focus', windowId: 'x11:12' }]);
  state.windows = APPS().filter(w => w.id !== 'x11:12');
  assert.match(text(await d.handle({ action: 'focus_window', app: 'Editor', window: 2 })), /the listed window #2 has changed: it is gone.*Nothing was focused/s);
  assert.equal(focused().length, 1);
  assert.match(text(await d.handle({ action: 'focus_window', app: 'Editor', window: 1, title: 'Main' })), /window: <number> or title, not both/);
  state.windows = [win(101, 'Editor', 'A', [0, 0], [10, 10]), win(102, 'Editor', 'B', [0, 0], [10, 10]), win(103, 'Editor', '7', [0, 0], [10, 10])];
  await d.handle({ action: 'focus_window', window: '7', screenshot: false });
  assert.deepEqual(focused().at(-1), { action: 'focus', windowId: 'x11:103' });
  await d.close();
});

/** the roster with the main flag, given only when it is asked for */
const mainTool = (ids, windows = APPS()) => {
  const state = { ids, windows, asked: 0, reply: null };
  core.twist = (r) => {
    if (r.op !== 'roster') return undefined;
    if (!r.args.main) return rosterOf(state.windows);
    state.asked++;
    return state.reply ?? rosterOf(state.windows.map(w => ({ ...w, main: state.ids.includes(w.id) })));
  };
  return { state, ...eltool() };
};
await check('3.3: a scan by application reads the main window when exactly one is named, and says so; 0 or 2 main rows give the list', async () => {
  const one = mainTool(['x11:12']);
  const r = await one.d.handle({ action: 'scan', app: 'Editor' });
  assert.ok(!r.isError, text(r));
  assert.match(text(r).split('\n')[0], /read the main window \(#2 of 3: "Panel"\); pass window: <number> for another/);
  assert.deepEqual(trees(), ['x11:12']);
  assert.match(text(await one.d.handle({ action: 'scan', app: 'Editor', window: 1 })), /read window #1 of 3 listed: "Main"/);
  assert.equal(one.state.asked, 1);
  await one.d.close();
  for (const ids of [[], ['x11:11', 'x11:13']]) {
    const t = mainTool(ids), n = trees().length;
    const list = await t.d.handle({ action: 'scan', app: 'Editor' });
    assert.match(text(list), /^desktop scan failed: 3 windows match: #1 "Main".*pass window: <number>$/, `${ids.length}: ${text(list)}`);
    assert.equal(list.isError, true);
    assert.equal(trees().length, n);
    await t.d.close();
  }
});
await check('3.3: a title that several windows match is listed and the core is not asked for a main window; a single window neither', async () => {
  const { d, state } = mainTool(['x11:12']);
  assert.match(text(await d.handle({ action: 'scan', app: 'Editor', window: 'Panel' })), /2 windows match/);
  assert.ok(!(await d.handle({ action: 'scan', app: 'Editor', window: 'Main' })).isError);
  assert.equal(state.asked, 0);
  assert.deepEqual(trees(), ['x11:11']);
  await d.close();
});
await check('3.3: a core that ignores or refuses the argument behaves as before', async () => {
  for (const reply of [rosterOf(APPS()), err('bad_args', 'unknown argument'), { result: { intent: 'i', result: {} } }]) {
    const { d, state } = mainTool([]);
    state.reply = reply;
    const n = trees().length;
    const r = await d.handle({ action: 'scan', app: 'Editor' });
    assert.match(text(r), /3 windows match: #1 "Main".*Nothing was scanned: keep the same app and pass window: <number>$/, text(r));
    assert.equal(trees().length, n);
    await d.close();
  }
});
await check('3.3: a main flag that moves reads the window that the result names, and no other', async () => {
  const { d, state } = mainTool(['x11:11']);
  for (const [id, say] of [['x11:13', /#3 of 3: "Panel"/], ['x11:11', /#1 of 3: "Main"/], ['x11:12', /#2 of 3: "Panel"/]]) {
    state.ids = [id];
    assert.match(text(await d.handle({ action: 'scan', app: 'Editor' })), say);
    assert.equal(trees().at(-1), id);
  }
  assert.match(text(await createVerbs(d).call('scan', { container: 'Editor' })).split('\n')[0], /^scan .* — read the main window \(#2 of 3: "Panel"\); pass container: "Editor\/<number>" for another \(the others: #1 "Main", #3 "Panel"\)$/);
  await d.close();
});

await check('4.3: a label with app is looked up in that application\'s window only, with another application in front', async () => {
  core.twist = mailerInFront;
  const { d } = eltool();
  const r = await d.handle({ action: 'press', label: 'Save', app: 'Editor', screenshot: false });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(trees(), ['x11:6291457']);
  assert.deepEqual(clicks(), [{ ref: 'e1', state_id: 's1-0badcafe' }]);
  const n = core.verbs().filter(v => v !== 'screenshot').length;
  for (const [a, say] of [
    [{ action: 'press', label: 'Save', app: 'Nowhere' }, /no window matches "Nowhere"/],
    [{ action: 'press', label: 'INVENTED-label', app: 'Editor' }, /no element with that label in the window of "Editor" that was read; nothing was sent/],
    [{ action: 'press', label: 'Save', app: 'Mailer' }, /asked for "Mailer" answered with a window of "Editor": nothing was sent/],
    [{ action: 'set_value', label: 'Subject', app: 'Editor', text: 'INVENTED-q7' }, /set_value refused: "Editor" is not the front window/],
  ]) {
    const x = await d.handle({ ...a, screenshot: false });
    assert.equal(x.isError, true, JSON.stringify(a));
    assert.match(text(x), say);
    assert.doesNotMatch(text(x), /INVENTED/);
  }
  assert.equal(core.verbs().filter(v => v !== 'screenshot').length, n);
  core.twist = () => undefined;
  assert.ok(!(await d.handle({ action: 'set_value', label: 'Subject', app: 'Editor', text: 'v', screenshot: false })).isError);
  await d.close();
});
await check('4.3: several windows and no main one: a label with app lists them and presses nothing; with one main it looks there', async () => {
  const t = mainTool([]);
  assert.match(text(await t.d.handle({ action: 'press', label: 'Save', app: 'Editor', screenshot: false })), /3 windows match/);
  assert.deepEqual(clicks(), []);
  t.state.ids = ['x11:13'];
  assert.ok(!(await t.d.handle({ action: 'press', label: 'Save', app: 'Editor', screenshot: false })).isError);
  assert.equal(trees().at(-1), 'x11:13');
  await t.d.close();
});

await check('5.3: an unreadable reply to any act says that the act may or may not have happened, with the reason code first', async () => {
  const SAY = /may or may not have happened: scan before repeating/i;
  for (const reply of [() => 'nonsense\n', (r) => JSON.stringify({ v: 1, id: r.id, ok: true }) + '\n', (r) => `{"v":1,"id":${r.id},"ok":true,"result":{"result":7}}\n`]) {
    for (const a of [{ action: 'left_click', coordinate: [5, 50] }, { action: 'press', ref: 'e1' }, { action: 'set_value', ref: 'e2', text: 'q' }]) {
      const { d } = eltool();
      core.twist = () => undefined;
      await d.handle({ action: 'scan' });
      core.twist = (r) => (r.op === 'act' && r.args.verb !== 'grab' && r.args.verb !== 'screenshot' ? { raw: () => [reply(r)] } : undefined);
      const x = await d.handle({ ...a, screenshot: false, expect_front: 'Editor' });
      assert.match(text(x), /^(uncertain|no_result): /, text(x));
      assert.match(text(x), SAY, text(x));
      assert.doesNotMatch(text(x), /failed/i);
      await d.close();
    }
  }
});

const NAMES = ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__'];
const NOFN = /native code|\[object|function /;
await check('6.3: an argument, key, hotkey, variable or verb with a name every object inherits is an unknown word', async () => {
  const { d } = eltool();
  for (const k of NAMES) {
    const r = await d.handle(JSON.parse(`{"action":"windows","${k}":1}`));
    assert.ok(text(r).includes(`unknown argument "${k}" was IGNORED`), `${k}: ${text(r)}`);
    assert.doesNotMatch(text(r), NOFN, k);
    for (const a of [{ action: 'hotkey', name: k }, { action: 'key', text: k }, { action: 'key', text: `${k}+a` }, { action: 'run', script: `type \${${k}}` }, { action: 'run', script: `hotkey ${k}` }, { action: 'run', script: `key ${k}` }]) {
      const x = await d.handle({ ...a, screenshot: false, expect_front: 'Editor' });
      assert.equal(x.isError, true, `${JSON.stringify(a)}: ${text(x)}`);
      assert.doesNotMatch(text(x), NOFN, JSON.stringify(a));
    }
    const v = createVerbs(d);
    assert.match(text(await v.call(k, {})), /unknown verb/);
    assert.doesNotMatch(text(await v.call('scan', JSON.parse(`{"${k}":1}`))), NOFN, k);
    assert.match(text(await v.call('dispatch', { tool: k })), /is not a desktop verb/);
  }
  assert.deepEqual(typed(), []); assert.deepEqual(keys(), []);
  await d.close();
});
await check('7.3: unknown names are at most five and cut at 40 characters, quickly; a caller\'s _bind never reaches the tool', async () => {
  const { d } = tool();
  const t0 = Date.now();
  const long = await d.handle({ action: 'windows', ['x'.repeat(200_000)]: 1 });
  const ms = Date.now() - t0;
  assert.ok(ms < 100 && text(long).length < 1000, `${ms} ms, ${text(long).length} chars`);
  assert.ok(text(long).includes(`unknown argument "${'x'.repeat(40)}..." was IGNORED`), text(long));
  const many = await d.handle({ action: 'windows', ...Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`odd${i}`, 1])) });
  assert.ok(text(many).includes('and 4995 more') && text(many).length < 1000, `${text(many).length}: ${text(many).slice(-200)}`);
  const n = clicks().length;
  const b = await d.handle({ action: 'left_click', coordinate: [5, 50], screenshot: false, _bind: { win: 5 }, _in_script: true });
  assert.ok(!b.isError, text(b));
  assert.match(text(b), /unknown argument "_bind" was IGNORED; unknown argument "_in_script" was IGNORED/);
  assert.doesNotMatch(text(b), /preflight|undefined|did you mean/);
  assert.equal(clicks().length, n + 1);
  await d.close();
});

await check('8.3: the list of 500 windows is at most 20 rows and under 2,000 characters; a number beyond the rows still picks', async () => {
  for (const [title, apps] of [['T', ['Many']], ['a long "quoted" title '.repeat(9), ['Many Application With A Long Name One', 'Many Application With A Long Name Two']]]) {
    const many = Array.from({ length: 500 }, (_, i) => win(1000 + i, apps[i % apps.length], `${title}${i}`, [-1920, -1080], [1920, 1080], { minimized: true }));
    core.twist = (r) => (r.op === 'roster' ? rosterOf(many) : undefined);
    const { d } = eltool();
    const r = text(await d.handle({ action: 'scan', app: 'Many' }));
    const shown = (r.match(/#\d+ /g) ?? []).length;
    assert.ok(r.length < 2000 && shown <= 20 && shown >= 8, `${r.length} chars, ${shown} rows`);
    assert.ok(r.includes(`, and ${500 - shown} more: name a title (pass window: 1 to 500)`), r.slice(-300));
    assert.ok(!(await d.handle({ action: 'scan', app: 'Many', window: 400 })).isError);
    assert.equal(trees().at(-1), 'x11:1399');
    await d.close();
  }
});
await check('9.3: the verbs surface is told the argument it takes, and that argument reads the window', async () => {
  core.twist = (r) => (r.op === 'roster' ? rosterOf(APPS()) : undefined);
  const { d } = eltool();
  const v = createVerbs(d);
  for (const [verb, arg] of [['scan', 'container'], ['snapshot', 'root']]) {
    const r = text(await v.call(verb, { [arg]: 'Editor' }));
    assert.ok(r.includes(`(pass ${arg}: "Editor/N", N = 1 to 3). Nothing was scanned: pass ${arg}: "Editor/<number>"`), r);
    assert.doesNotMatch(r, /window: /);
    assert.ok(!(await v.call(verb, { [arg]: 'Editor/2' })).isError);
    assert.equal(trees().at(-1), 'x11:12');
  }
  await d.close();
});
await check('10.3: a pick with no app directly after one application\'s list reads that list while it is unchanged', async () => {
  const { d, state } = pickTool();
  const refused = async (re = /no window list is held for this request/) => {
    const n = trees().length, r = await d.handle({ action: 'scan', window: 2 });
    assert.equal(r.isError, true, text(r)); assert.match(text(r), re); assert.equal(trees().length, n);
  };
  await d.handle({ action: 'scan', app: 'Editor' });
  assert.match(text(await d.handle({ action: 'scan', window: 2 })), /read window #2 of 3 listed: "Panel" 300x200/);
  await refused();   // a read came between
  await d.handle({ action: 'scan', app: 'Editor' });
  state.windows = APPS().reverse();   // same ids, another order
  await refused();
  await d.handle({ action: 'scan', app: 'Editor' });
  state.windows = APPS().filter(w => w.id !== 'x11:11');
  await refused();
  state.windows = APPS();
  await d.handle({ action: 'scan', app: 'Editor' });
  await d.handle({ action: 'left_click', coordinate: [5, 50], screenshot: false });   // an act came between
  await refused();
  await d.handle({ action: 'scan', app: 'Editor' });
  await d.handle({ action: 'scan', app: 'Mailer' });
  assert.match(text(await d.handle({ action: 'scan', window: 2 })), /read window #2 of 2 listed: "Draft"/);
  await d.close();
});

// ── 0.16.3 step 2: a run script has ONE target window ──
/** a desktop that behaves like one: a point click raises the window under the point, the core's focus verb raises a window, an element action raises nothing. The list is front first.
 *  `reached` = for every input, the application it reached */
const desk = (kind = CORE_MODE) => {
  const mode = (CORE_MODE === 'real' || CORE_MODE === 'capture') && kind === 'new' ? CORE_MODE : kind, confirms = mode !== 'old';   // in the `real` run a check that asks for a new core gets the real-shaped one
  core.mode = mode;
  core.frontWindow = () => st.windows[0];
  const st = { mode, windows: [win(6291458, 'Mailer', 'Inbox', [400, 200], [500, 400]), win(6291457, 'Editor', 'Notes', [100, 100], [600, 400])], refuse: null, deaf: false, steal: false, read: '', readId: '', reached: [], after: null,
    main: null, rowsOf: {}, stuck: false, refused: [], answer: null, strict: false, sheetBlocks: true, state: 's1-0badcafe', nReads: 0, acted: [] };
  const lift = (id) => { const i = st.windows.findIndex(w => w.id === id); if (i > 0) st.windows.unshift(...st.windows.splice(i, 1)); };
  const raise = (id) => { lift(id); for (const s of st.windows.filter(w => w.sheet_of === id).reverse()) lift(s.id); };   // a window's sheet stays in front of it
  /** a window's rows; the real core's tree of a window whose sheet is open holds the sheet's rows too: a row of role Sheet, then the sheet's controls */
  const rowsOf = (id) => {
    const own = st.rowsOf[id] ?? TREE.rows, par = st.windows.find(w => w.id === id);
    const sheets = mode === 'real' ? st.windows.filter(w => w.sheet_of === id && w.pid === par?.pid) : [];
    const out = [...own]; let n = own.length;
    for (const sh of sheets) {
      const theirs = st.rowsOf[sh.id] ?? [];
      const box = { at: [sh.at[0] + Math.floor(sh.size[0] / 2), sh.at[1] + Math.floor(sh.size[1] / 2)], size: sh.size };
      const rows = theirs[0]?.role === 'Sheet' ? theirs : [{ id: 'el:sheet', role: 'Sheet', name: null, ...box }, ...theirs];
      const head = `el:0.${90 + n}`;   // the core's ids are places in the tree: the sheet's controls lie under its row
      rows.forEach((r, j) => out.push({ ...r, ref: `e${++n}`, id: j ? `${head}.${j}` : head, _sheet: sh.id }));
    }
    return out;
  };
  const inside = (w, [x, y]) => x >= w.at[0] && x < w.at[0] + w.size[0] && y >= w.at[1] && y < w.at[1] + w.size[1];
  /** a core of the new kind: an element under another application's window, or under its window's sheet, is not acted on */
  const covered = (id, ref) => {
    const i = st.windows.findIndex(w => w.id === id), row = rowsOf(id).find(r => r.ref === ref);
    return i >= 0 && !!row && ((st.sheetBlocks && !row._sheet && st.windows.some(w => w.sheet_of === id && w.pid === st.windows[i].pid)) || st.windows.slice(0, i).some(w => w.app !== st.windows[i].app && inside(w, row.at)));
  };
  const reply = (result) => ({ result: { intent: 'i', result, preflight: null } });
  const held = (limit) => Math.min(st.cap ?? 2000, limit ?? (mode === 'capture' ? 30 : 250));
  st.front = () => { raise('x11:6291458'); st.reached.length = 0; };
  core.twist = (r) => {
    const answered = st.answer?.(r); if (answered !== undefined) return answered;
    if (r.op === 'roster') return reply({ displays: ROSTER.displays, front: st.windows[0]?.id ?? null, count: st.windows.length, windows: st.windows.map(w => (r.args.main ? { ...w, main: w.id === st.main } : w)) });
    if (r.op === 'tree') { const w = st.windows.find(x => x.id === (r.args.container ?? st.windows[0].id)); if (!w) return { error: { code: 'no_target', message: 'gone' } }; st.read = w.app; st.readId = w.id; if (st.strict) st.state = `s${++st.nReads + 1}-0badcafe`; return reply({ ...TREE, state_id: st.state, window: w.id, app: w.app, title: w.title, rows: rowsOf(w.id).slice(0, held(r.args.limit)), total: rowsOf(w.id).length, shown: Math.min(rowsOf(w.id).length, held(r.args.limit)), more: Math.max(0, rowsOf(w.id).length - held(r.args.limit)) }); }
    if (r.op !== 'act') return undefined;
    const { verb, args } = r.args;
    if (st.strict && args.ref && args.state_id !== st.state) return { error: { code: 'stale', message: 'that state is not the current scan' } };   // the core acts only from its newest read
    if (verb === 'grab' && (st.rowsOf[st.readId] || (mode === 'real' && st.windows.some(w => w.sheet_of === st.readId)))) return reply({ ...rowsOf(st.readId).find(r => r.ref === args.ref), value: core.typedValue });
    if (verb === 'screenshot' || verb === 'grab') return undefined;
    if (verb === 'windowAction') {
      if (st.refuse) return { error: { code: st.refuse, message: 'no' } };
      if (!st.windows.some(w => w.id === args.windowId)) return { error: { code: 'no_target', message: 'gone' } };
      if (st.deaf) return confirms ? { error: { code: 'not_front', message: 'the window did not come to the front' } } : undefined;
      raise(args.windowId); return undefined;
    }
    if (confirms && args.ref && (st.stuck || covered(st.readId, args.ref))) { st.refused.push([verb, args.ref]); return { error: { code: 'covered', message: 'another window is on top of that element; nothing was done' } }; }
    let to = st.windows[0]?.app;
    if (args.ref) to = st.read;
    else if (args.x !== undefined) { const hit = st.windows.find(w => args.x >= w.at[0] && args.x < w.at[0] + w.size[0] && args.y >= w.at[1] && args.y < w.at[1] + w.size[1]); to = hit?.app ?? '(desktop)'; if (hit && verb === 'click') raise(hit.id); }
    if (verb !== 'execute') st.reached.push([verb, to]);
    if (args.ref) { const row = rowsOf(st.readId).find(x => x.ref === args.ref); st.acted.push(`${verb} ${st.readId === 'x11:6291459' || row?._sheet ? 'sheet' : 'window'}:${row?.name}`); }
    st.after?.(verb, args);
    if (st.steal) raise('x11:6291458');   // another application takes the front after every input
    return undefined;
  };
  return st;
};
const elsewhere = (st, app = 'Editor') => st.reached.filter(([, to]) => to !== app);
const HEAD = 'scan app=Editor\nclick e2\n';
const TABLE = [   // the rows of the pre-publish pass: [the line after `click e2`, what the script does]
  ['key cmd+a', 'ok'], ['key cmd+v', 'ok'], ['key cmd+w', 'ok'], ['key cmd+Return', 'ok'], ['hotkey paste', 'ok'], ['key Return', 'ok'], ['key cmd+w cmd+v', 'ok'],
  ['type enter -- INVENTED-q7', 'no_element_return'], ['type INVENTED-q7', 'ok'], ['type paste -- INVENTED-q7', 'ok'],
  ['press TextField "Subject"\ntype INVENTED-q7', 'ok'], ['press Button "Save"', 'ok'], ['set_value TextField "Subject" -- INVENTED-q7', 'ok'], ['insert TextField "Subject" -- INVENTED-q7', 'ok'],
  ['click e1\ntype INVENTED-q7', 'takes no text'], ['key cmd+a\ntype INVENTED-q7', 'focus may be elsewhere'], ['rclick e2', 'ok'], ['dclick e2\ntype INVENTED-q7', 'ok'], ['fill 300,200 -- INVENTED-q7', 'ok'],
];
await check('S.1: every row of the pass: with another application in front each line goes to the script\'s window, or the script stops; 0 lines reach the other application', async () => {
  for (const steal of [false, true]) for (const looked of [false, true]) for (const [line, want] of TABLE) {
    const st = desk(); const { d } = eltool(); st.front(); st.steal = steal;
    if (looked) await d.handle({ action: 'screenshot' });
    const r = await script(d, HEAD + line);
    const at = `${line} (steal ${steal}, screenshot before ${looked}): ${text(r)}`;
    assert.deepEqual(elsewhere(st), [], at);
    if (want === 'ok') assert.ok(!r.isError && /^script ok/.test(text(r)), at); else assert.ok(r.isError && text(r).includes(want), at);
    assert.doesNotMatch(text(r), /INVENTED/);
    await d.close();
  }
});
await check('S.2: `type enter` after a click by ref puts the text into the element and stops before the Return: no key is sent, nothing is brought to the front', async () => {
  const st = desk(); const { d, home } = eltool(); st.front();
  const m = typed().length, k = keys().length, f = focused().length;
  const r = await script(d, `${HEAD}type enter -- INVENTED-q7\nkey cmd+a`);
  assert.equal(r.isError, true, text(r));
  assert.match(text(r), /STOPPED at line 3 .*: no_element_return: the Return key could not be addressed to TextField "Subject"; the text was entered, Return was not sent/);
  assert.deepEqual(typed().slice(m), [{ ref: 'e2', state_id: 's1-0badcafe', text: 'INVENTED-q7', clear: false }]);
  assert.deepEqual([keys().length - k, focused().length - f, st.reached.map(([v]) => v)], [0, 0, ['click', 'type']]);
  assert.doesNotMatch(text(r), /INVENTED|L4 key/);
  assert.doesNotMatch(log(home), /INVENTED/);
  assert.ok(rows(home).some(x => x.err_class === 'no_element_return'), log(home));
  await d.close();
});
await check('S.3: the focus verb refused, or answered and not done: the script stops at that line, says the lines done and sends nothing', async () => {
  for (const [set, code] of [[(st) => { st.refuse = 'scope'; }, 'scope'], [(st) => { st.refuse = 'act_not_allowed'; }, 'act_not_allowed'], [(st) => { st.deaf = true; }, 'not_front']]) {
    for (const line of ['key cmd+a', 'key Return', 'hotkey paste', 'click 150,150', 'scroll 150,150 down 2', 'move 150,150', 'rclick e2', 'fill 300,200 -- hi']) {
      const st = desk(); const { d, home } = eltool(); st.front(); set(st);
      const r = await script(d, HEAD + line);
      assert.equal(r.isError, true, `${line}: ${text(r)}`);
      assert.ok(text(r).includes(`${code}: the script's window (Editor "Notes") is not in front and could not be brought there; nothing was sent`), text(r));
      assert.match(text(r), /L1 scan app=Editor[\s\S]*L2 click e2/);
      assert.deepEqual(st.reached.map(([v]) => v), ['click'], line);   // the element action only
      assert.ok(rows(home).some(x => x.code === code || x.error === code), log(home));
      await d.close();
    }
    const st = desk(); const { d } = eltool(); st.front(); set(st);
    assert.ok(text(await script(d, 'scan app=Editor\ntype hi')).includes(`${code}: the script's window (Editor "Notes") is not in front`), 'a bare type');
    assert.deepEqual(st.reached, []);
    await d.close();
  }
});
await check('S.4: the target window closes in the middle: the next line of every kind stops, nothing reaches another application', async () => {
  for (const line of ['key cmd+v', 'hotkey paste', 'click 150,150', 'press e1', 'press Button "Save"', 'set_value TextField "Subject" -- hi', 'if element Button "Save"\nkey cmd+s\nend']) {
    const st = desk(); const { d } = eltool(); st.front();
    st.after = (verb) => { if (verb === 'keypress') st.windows = st.windows.filter(w => w.app !== 'Editor'); };
    const r = await script(d, `${HEAD}key cmd+w\n${line}\nkey cmd+a`);
    assert.equal(r.isError, true, `${line}: ${text(r)}`);
    assert.match(text(r), /no_target: (the script's window|that element)/, line);
    assert.deepEqual(elsewhere(st), [], line);
    assert.equal(st.reached.length, 2, `${line}: ${JSON.stringify(st.reached)}`);
    await d.close();
  }
});
await check('S.5: a second scan names a new target and says so; a ref of the earlier scan and a ref after `focus` are not sent', async () => {
  const st = desk(); const { d } = eltool(); st.front();
  const r = await script(d, `${HEAD}key cmd+a\nscan app=Mailer\nkey cmd+v\ntype hi`);
  assert.ok(!r.isError, text(r));
  assert.match(text(r), /L1 scan app=Editor .*the script's window: Editor "Notes"/);
  assert.match(text(r), /L4 scan app=Mailer .*the script's window is now Mailer "Inbox"/);
  assert.deepEqual(st.reached.map(([v, to]) => `${v}:${to}`), ['click:Editor', 'keypress:Editor', 'keypress:Mailer', 'type:Mailer']);
  st.front();
  const f = await script(d, `${HEAD}focus Mailer\nscan\nkey cmd+a`);   // (the core takes a key only for the window of the last read)
  assert.ok(!f.isError, text(f));
  assert.match(text(f), /L3 focus Mailer .*the script's window is now Mailer "Inbox"/);
  assert.deepEqual(st.reached.map(([v, to]) => `${v}:${to}`), ['click:Editor', 'keypress:Mailer']);
  st.front();
  const g = await script(d, `${HEAD}focus Mailer\npress e1`);
  assert.match(text(g), /no_target: e1 is not from a scan of the script's window \(Mailer "Inbox"\): scan it first; nothing was sent/);
  assert.deepEqual(st.reached.map(([v]) => v), ['click']);
  await d.close();
});
await check('S.6: a bare scan reads the script\'s window when another application is in front; a condition reads it too', async () => {
  const st = desk(); const { d } = eltool(); st.front();
  const n = trees().length;
  const r = await script(d, `${HEAD}scan\nif element Button "Save"\nscan\npress e1\nend\nkey cmd+a`);
  assert.ok(!r.isError, text(r));
  assert.deepEqual([...new Set(trees().slice(n))], ['x11:6291457']);
  assert.deepEqual(elsewhere(st), []);
  await d.close();
});
await check('S.7: a script whose first name is a ref the caller holds: that window is the target from the first line; lines before a first `scan app` are said', async () => {
  const st = desk(); const { d } = eltool();
  await d.handle({ action: 'scan', app: 'Editor' }); st.front();
  const r = await script(d, 'key cmd+a\npress e1\nkey cmd+s');
  assert.ok(!r.isError, text(r));
  assert.deepEqual(elsewhere(st), []);
  st.front();
  await d.handle({ action: 'scan', app: 'Mailer' });   // the core takes a key with no address only for the window of the last read
  const s2 = await script(d, 'key cmd+a\nscan app=Editor\nkey cmd+s');
  assert.ok(!s2.isError, text(s2));
  assert.match(text(s2), /1 input line\(s\) before the script's window was set went to the front window/);
  assert.deepEqual(st.reached.map(([, to]) => to), ['Mailer', 'Editor']);
  await d.close();
});
await check('S.8: a point under another application\'s window is not clicked; `launch` makes the launched application the target', async () => {
  const st = desk(); const { d } = eltool(); st.front();
  st.windows.unshift(win(77, 'Overlay', 'Float', [100, 100], [100, 100], { layer: 3 }));
  assert.match(text(await script(d, `${HEAD}click 150,150`)), /covered: that point is under another application's window, not in the script's window \(Editor "Notes"\); nothing was sent/);
  assert.deepEqual(st.reached.map(([v]) => v), ['click']);
  st.windows = st.windows.filter(w => w.app !== 'Overlay');
  st.front();
  const none = await script(d, `${HEAD}launch xclock\nkey cmd+a`);
  assert.match(text(none), /no_target: the script's window \(xclock\) is not in front and could not be brought there; nothing was sent/);
  assert.deepEqual(st.reached.map(([v]) => v), ['click']);
  st.front();
  st.after = (verb) => { if (verb === 'execute') st.windows.unshift(win(88, 'xclock', 'Clock', [10, 10], [50, 50])); };
  const ok2 = await script(d, `${HEAD}launch xclock\nscan app=xclock\nkey cmd+a`);   // (the core takes a key only for the window of the last read)
  assert.ok(!ok2.isError, text(ok2));
  assert.deepEqual(st.reached.map(([v, to]) => `${v}:${to}`), ['click:Editor', 'keypress:xclock']);
  assert.match(text(await script(d, 'scan app=Editor\nlaunch xclock\npress e1')), /no_target: e1 is not from a scan of the script's window/);
  await d.close();
});
await check('S.9: 30 mixed scripts with another application in front: 0 lines reach it', async () => {
  const LINES = ['click e2', 'press e1', 'click e1', 'type hi', 'type enter -- hi', 'key cmd+a', 'key Return', 'key Tab', 'hotkey paste', 'key cmd+w cmd+v', 'paste -- hi', 'click 150,150', 'click 850,550', 'rclick e2', 'dclick e2',
    'scroll 150,150 down 2', 'move 150,150', 'fill 300,200 -- hi', 'press TextField "Subject"', 'press Button "Save"', 'set_value TextField "Subject" -- hi', 'insert e2 -- yo', 'wait 10ms', 'scan', 'if element Button "Save"\nkey cmd+s\nend'];
  let seed = 7; const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  let inputs = 0, okRuns = 0;
  for (let i = 0; i < 30; i++) {
    const st = desk(); const { d } = eltool(); st.front(); st.steal = i % 2 === 1;
    const src = `scan app=Editor\n${Array.from({ length: 3 + rnd(6) }, () => LINES[rnd(LINES.length)]).join('\n')}`;
    const r = await script(d, src);
    assert.deepEqual(elsewhere(st), [], `${src}\n${text(r)}`);
    inputs += st.reached.length; if (!r.isError) okRuns++;
    await d.close();
  }
  assert.ok(inputs > 60 && okRuns > 5, `${inputs} inputs, ${okRuns} scripts ran to the end`);
});
await check('F79: press / set_value by label with app name the window they acted in, also when the outcome is unknown', async () => {
  const t = mainTool(['x11:13']);
  for (const a of [{ action: 'press', label: 'Save', app: 'Editor' }, { action: 'set_value', label: 'Subject', app: 'Editor', text: 'INVENTED-q7', allow_front_change: true }]) {
    t.state.windows = [win(11, 'Editor', 'Draft A', [0, 0], [800, 600]), win(13, 'Editor', 'Draft C', [500, 100], [320, 220])];
    const r = text(await t.d.handle({ ...a, screenshot: false, ...(a.action === 'set_value' ? { expect_front: 'Editor' } : {}) }));
    assert.ok(r.includes('in the main window (#2 of 2: "Draft C")'), r);
    assert.doesNotMatch(r, /INVENTED/);
  }
  const prev = core.twist; core.twist = (q) => (q.op === 'act' && q.args.verb === 'click' ? { result: { intent: 'i' } } : prev(q));
  const u = text(await t.d.handle({ action: 'press', label: 'Save', app: 'Editor', screenshot: false }));
  assert.match(u, /^no_result: .*\(in the main window \(#2 of 2: "Draft C"\)\)$/s);
  core.twist = () => undefined;
  assert.match(text(await t.d.handle({ action: 'press', label: 'Save', app: 'Editor', screenshot: false })), / — in the window "Notes draft" of "Editor"$/);
  await t.d.close();
});
await check('F80: a partial application name is listed as before: the main window is not asked for', async () => {
  const t = mainTool(['x11:11'], [...APPS().slice(0, 3), win(20, 'TextEdit', 'Plain', [0, 0], [300, 300])]);
  for (const a of [{ action: 'scan', app: 'edit' }, { action: 'press', label: 'Save', app: 'edit' }]) {
    const n = trees().length, r = await t.d.handle(a);
    assert.equal(r.isError, true, text(r));
    assert.match(text(r), /4 windows match/);
    assert.equal(trees().length, n);
  }
  assert.equal(t.state.asked, 0);
  await t.d.close();
});
await check('F81: the refusal of a bare key after an element action names focus_window first and offers no screenshot', async () => {
  for (const first of [{ action: 'press', ref: 'e1' }, { action: 'set_value', ref: 'e2', text: 'v' }, { action: 'type', ref: 'e2', text: 'v' }]) {
    const st = desk(); const { d } = eltool(); await d.handle({ action: 'scan', app: 'Editor' }); st.front();
    await d.handle({ ...first, screenshot: false });
    const r = text(await d.handle({ action: 'key', text: 'Return', screenshot: false }));
    assert.match(r, /key refused: the last element action brought no window to the front\. First call focus_window app: "Editor" title: "Notes", then send this again\./);
    assert.doesNotMatch(r, /screenshot/i);
    assert.ok(!(await d.handle({ action: 'focus_window', app: 'Editor', title: 'Notes', screenshot: false })).isError);
    assert.ok(!(await d.handle({ action: 'key', text: 'Return', screenshot: false })).isError);
    assert.deepEqual(st.reached.at(-1), ['keypress', 'Editor']);
    await d.close();
  }
});
await check('F83: a number with no app is refused after a `windows`, a `screenshot` or any other call came between', async () => {
  for (const between of [{ action: 'windows' }, { action: 'screenshot' }, { action: 'info' }, { action: 'wait', duration: 0, screenshot: false }, { action: 'cursor_position' }]) {
    const { d } = pickTool();
    await d.handle({ action: 'scan', app: 'Editor' });
    await d.handle(between);
    const n = trees().length, r = await d.handle({ action: 'scan', window: 2 });
    assert.match(text(r), /no window list is held for this request/, `${between.action}: ${text(r)}`);
    assert.equal(trees().length, n);
    await d.close();
  }
});
await check('F84: the main-window line names the other windows, at most 20 rows', async () => {
  const many = Array.from({ length: 60 }, (_, i) => win(100 + i, 'Editor', `Doc ${i + 1}`, [0, 0], [300, 200]));
  const t = mainTool(['x11:101'], many);
  const r = text(await t.d.handle({ action: 'scan', app: 'Editor' })).split('\n')[0];
  assert.match(r, /read the main window \(#2 of 60: "Doc 2"\); pass window: <number> for another \(the others: #1 "Doc 1", #3 "Doc 3",.* #20 "Doc 20", and 40 more: name a title\)/);
  assert.ok(r.length < 2000, String(r.length));
  await t.d.close();
});

// ── 0.16.4: a confirmed focus, `covered`, marked sheets, the Return after an element step, a closed window ──
// Every check below names the kind of core it is about (desk('new') / desk('old')), so it says the same in both runs of this file.
const cover = (st) => { st.windows.unshift(win(6291460, 'Browser', 'Web', [0, 0], [1280, 800])); st.reached.length = 0; };
const BROUGHT = /it was covered: Editor "Notes" was brought to the front and the line sent once more/;
const NOT_BROUGHT = /covered: the script's window \(Editor "Notes"\) is behind another application and could not be brought forward; nothing was sent/;

await check('V.1: the first element line refused `covered`: the window is asked to the front once and that one line is sent once more', async () => {
  for (const line of ['click e2', 'press e1', 'press Button "Save"', 'set_value TextField "Subject" -- INVENTED-q7', 'insert e2 -- INVENTED-q7']) {
    const st = desk('new'); const { d, home } = eltool(); cover(st);
    const f = focused().length;
    const r = await script(d, `scan app=Editor\n${line}\nkey cmd+a`);
    assert.ok(!r.isError && /^script ok/.test(text(r)), `${line}: ${text(r)}`);
    assert.equal(st.refused.length, 1, line);
    assert.equal(focused().length - f, 1, line);
    assert.deepEqual(st.reached.map(([, to]) => to), ['Editor', 'Editor'], line);
    assert.match(text(r), BROUGHT, line);
    assert.doesNotMatch(text(r) + log(home), /INVENTED/);
    assert.ok(rows(home).some(x => x.err_class === 'covered') && rows(home).some(x => x.action === 'focus_window' && x.ok), log(home));
    await d.close();
  }
});
await check('V.2: the window cannot be brought forward: one sentence, one attempt of the line, nothing sent; a stopped core keeps its own word', async () => {
  for (const set of [(st) => { st.deaf = true; }, (st) => { st.refuse = 'scope'; }, (st) => { st.refuse = 'act_not_allowed'; }]) {
    const st = desk('new'); const { d } = eltool(); cover(st); set(st);
    const f = focused().length;
    const r = await script(d, 'scan app=Editor\npress e1\nkey cmd+a');
    assert.equal(r.isError, true);
    assert.match(text(r), /STOPPED at line 2 \(press e1\), step 2: covered: the script's window/);
    assert.match(text(r), NOT_BROUGHT);
    assert.deepEqual([st.refused.length, focused().length - f, st.reached], [1, 1, []]);
    await d.close();
  }
  const st = desk('new'); const { d } = eltool(); cover(st); st.refuse = 'stopped';
  const r = text(await script(d, 'scan app=Editor\npress e1'));
  assert.match(r, /step 2: stopped: /); assert.doesNotMatch(r, /could not be brought forward/);
  assert.deepEqual([st.refused.length, st.reached], [1, []]);
  await d.close();
});
await check('V.3: still covered after the focus: the line was sent twice at most, then the core\'s own words; never a third time', async () => {
  const st = desk('new'); const { d } = eltool(); cover(st); st.stuck = true;
  const f = focused().length;
  const r = await script(d, 'scan app=Editor\npress e1\nkey cmd+a');
  assert.equal(r.isError, true);
  assert.match(text(r), /STOPPED at line 2 .*covered: a sheet, dialog or other window is on top/s);
  assert.doesNotMatch(text(r), NOT_BROUGHT);
  assert.deepEqual([st.refused.length, focused().length - f, st.reached], [2, 1, []]);
  await d.close();
});
await check('V.4: only the first element line is retried, and a line that was sent is never sent again', async () => {
  const st = desk('new'); const { d } = eltool(); st.front();
  st.after = (verb) => { if (verb === 'click' && !st.windows.some(w => w.app === 'Browser')) st.windows.unshift(win(6291460, 'Browser', 'Web', [0, 0], [1280, 800])); };
  const f = focused().length;
  const r = await script(d, 'scan app=Editor\npress e1\npress e1\nkey cmd+a');
  assert.match(text(r), /STOPPED at line 3 .*covered: a sheet, dialog or other window is on top/s);
  assert.deepEqual([st.refused.length, focused().length - f, st.reached.map(([v]) => v)], [1, 0, ['click']]);
  await d.close();
});
await check('V.5: an unknown outcome, another refusal and a call outside a script are not retried', async () => {
  for (const [error, say] of [[{ code: 'covered', message: 'x', data: { kind: 'uncertain' } }, /covered: the outcome is UNKNOWN/], [{ code: 'stale', message: 'the window changed' }, /stale: /]]) {
    const st = desk('new'); const { d } = eltool(); st.front();
    st.answer = (q) => (q.op === 'act' && q.args.verb === 'click' ? { error } : undefined);
    const f = focused().length, n = clicks().length;
    assert.match(text(await script(d, 'scan app=Editor\npress e1')), say);
    assert.deepEqual([clicks().length - n, focused().length - f], [1, 0]);
    await d.close();
  }
  const st = desk('new'); const { d } = eltool(); await d.handle({ action: 'scan', app: 'Editor' }); cover(st);
  const f = focused().length;
  assert.match(text(await d.handle({ action: 'press', ref: 'e1', screenshot: false })), /^covered: /);
  assert.deepEqual([st.refused.length, focused().length - f], [1, 0]);
  await d.close();
});
await check('V.6: a core of the old kind: no `covered`, so element lines go as they did, with no focus', async () => {
  const st = desk('old'); const { d } = eltool(); cover(st);
  const f = focused().length;
  const r = await script(d, 'scan app=Editor\npress e1\nset_value TextField "Subject" -- INVENTED-q7');
  assert.doesNotMatch(text(r), /covered/);
  assert.deepEqual([focused().length - f, st.reached.map(([v]) => v)], [0, ['click', 'type']]);
  await d.close();
});

await check('V.7: focus_window passes `not_front` on: the reason code, not brought to the front, nothing sent (by name, by title, by number, in a script)', async () => {
  const st = desk('new'); const { d, home } = eltool(); st.front(); st.deaf = true;
  st.windows.push(win(6291461, 'Editor', 'Second', [0, 0], [300, 200], { pid: 4057 }));
  await d.handle({ action: 'scan', app: 'Editor' });   // two windows, none main: the list a number picks from
  for (const [a, which] of [[{ app: 'Editor' }, 'Editor "Notes"'], [{ window: 'Second' }, 'Editor "Second"'], [{ app: 'Editor', window: 2 }, 'Editor "Second"']]) {
    const r = await d.handle({ action: 'focus_window', ...a, screenshot: false });
    assert.equal(r.isError, true, text(r));
    assert.equal(text(r), `not_front: the window (${which}) was not brought to the front; nothing was sent`);
  }
  const s = text(await script(d, 'focus Editor\nkey cmd+a'));
  assert.match(s, /STOPPED at line 1 .*not_front: the window \(Editor "Notes"\) was not brought to the front; nothing was sent/s);
  assert.deepEqual(st.reached, []);
  assert.ok(rows(home).filter(x => x.code === 'not_front' && x.err_class === 'not_front').length >= 3, log(home));
  st.deaf = false;
  assert.match(text(await d.handle({ action: 'focus_window', app: 'Editor', screenshot: false })), /^focused Editor/);
  st.answer = (q) => (q.op === 'act' && q.args.verb === 'windowAction' ? { error: { code: 'not_front', message: 'x', data: { kind: 'uncertain' } } } : undefined);
  assert.match(text(await d.handle({ action: 'focus_window', app: 'Editor', screenshot: false })), /^not_front: the outcome is UNKNOWN/);
  await d.close();
});
await check('V.8: a core of the old kind: focus_window says what it said', async () => {
  const st = desk('old'); const { d } = eltool(); st.front(); st.deaf = true;
  const r = await d.handle({ action: 'focus_window', app: 'Editor', screenshot: false });
  assert.ok(!r.isError, text(r));
  assert.match(text(r), /^focused Editor/);
  await d.close();
});

const PARENT = 'x11:6291457', SHEET = 'x11:6291459';
const SHEET_ROWS = [
  { ref: 'e1', id: 'el:1.0', role: 'Button', name: 'OK', value: null, at: [200, 150], size: [60, 24] },
  { ref: 'e2', id: 'el:1.1', role: 'Button', name: 'Save', value: null, at: [280, 150], size: [60, 24] },
  { ref: 'e3', id: 'el:1.2', role: 'TextField', name: 'Name', value: '', at: [250, 200], size: [100, 24] },
];
const sheetWin = (o = {}) => win(6291459, 'Editor', '', [150, 120], [400, 300], { pid: 4057, sheet_of: PARENT, ...o });
/** a desktop whose Editor window has a sheet open; `main` marks the Editor window */
const sheetDesk = (mode = 'new', sheetRows = SHEET_ROWS) => { const st = desk(mode); st.windows = [sheetWin(), st.windows[1], st.windows[0]]; st.rowsOf[SHEET] = sheetRows; st.main = PARENT; return st; };
const readSince = (n) => trees().slice(n);
const byLabel = (label, extra = {}) => ({ action: 'press', label, app: 'Editor', screenshot: false, ...extra });
const IN_SHEET = / — in the sheet of the window "Notes" of "Editor"$/;

await check('V.9: press by label with app: the one sheet of the window is looked in first, then the window; the result says which', async () => {
  for (const [label, ref] of [['OK', 'e1'], ['Save', 'e2']]) {   // `Save` is in both: the sheet's
    sheetDesk(); const { d } = eltool(); const n = trees().length, c = clicks().length;
    const r = await d.handle(byLabel(label));
    assert.ok(!r.isError, text(r));
    assert.match(text(r), IN_SHEET);
    assert.deepEqual(readSince(n), [SHEET]);
    assert.deepEqual(clicks().slice(c).map(a => a.ref), [ref]);
    await d.close();
  }
  const st = sheetDesk(); const { d } = eltool(); const n = trees().length;   // only in the window under the sheet: looked up there, and the core answers for the sheet
  const r = text(await d.handle({ action: 'set_value', label: 'Subject', app: 'Editor', text: 'INVENTED-q7', allow_front_change: true, screenshot: false }));
  assert.match(r, /^covered: .*\(in the window "Notes" of "Editor", under its sheet\)$/s);
  assert.doesNotMatch(r, /INVENTED/);
  assert.deepEqual([readSince(n), st.reached], [[SHEET, PARENT], []]);
  assert.match(text(await d.handle(byLabel('Nothing like it'))), /no element with that label in the window of "Editor" that was read, nor in its sheet; nothing was sent/);
  await d.close();
});
await check('V.10: an exact label beats a partial one; between equals the sheet wins', async () => {
  const partial = [{ ...SHEET_ROWS[0], name: 'Save As' }];
  const a = sheetDesk('new', partial); let { d } = eltool(); let n = trees().length;
  assert.match(text(await d.handle(byLabel('Save'))), /covered: .*under its sheet\)$/s);   // the window's own `Save` is exact; the sheet keeps it from being pressed
  assert.deepEqual([readSince(n), a.reached], [[SHEET, PARENT], []]);
  await d.close();
  sheetDesk('new', [{ ...SHEET_ROWS[0], name: 'Sav now' }]); ({ d } = eltool()); n = trees().length; const c = clicks().length;
  const r = await d.handle(byLabel('Sav n'));
  assert.ok(!r.isError, text(r));
  assert.match(text(r), IN_SHEET);
  assert.deepEqual([readSince(n), clicks().slice(c).map(x => x.ref)], [[SHEET, PARENT, SHEET], ['e1']]);   // the last read is the sheet: the ref is one of its own
  await d.close();
});
await check('V.11: the sheet rule needs one marked sheet: two sheets give the list; no main mark still finds it; a title naming the window too', async () => {
  const two = sheetDesk(); two.windows.unshift(win(6291462, 'Editor', '', [160, 130], [200, 100], { pid: 4057, sheet_of: PARENT }));
  let { d } = eltool(); let n = trees().length;
  const r = await d.handle(byLabel('OK'));
  assert.equal(r.isError, true);
  assert.match(text(r), /3 windows match: #1 \(untitled\).*pass window: <number>/);
  assert.deepEqual([readSince(n), two.reached], [[], []]);
  await d.close();
  const unmarked = sheetDesk(); unmarked.main = null; ({ d } = eltool());
  assert.match(text(await d.handle(byLabel('OK'))), IN_SHEET);
  await d.close();
  sheetDesk(); ({ d } = eltool()); n = trees().length;
  assert.match(text(await d.handle(byLabel('OK', { window: 'Notes' }))), IN_SHEET);
  assert.deepEqual(readSince(n), [SHEET]);
  await d.close();
  const mainSheet = sheetDesk(); mainSheet.main = SHEET; ({ d } = eltool());   // the mark on the sheet means the window it is on
  assert.match(text(await d.handle(byLabel('OK'))), IN_SHEET);
  await d.close();
});
await check('V.12: a core that marks no sheet, and a `sheet_of` across processes: as before (the list, or the main window)', async () => {
  for (const make of [() => sheetDesk('old'), () => { const st = sheetDesk('new'); st.windows[0] = sheetWin({ pid: 9999 }); return st; }]) {
    const a = make(); a.main = null; let { d } = eltool(); let n = trees().length;
    assert.match(text(await d.handle(byLabel('OK'))), /2 windows match/);
    assert.equal(trees().length, n);
    await d.close();
    const b = make(); ({ d } = eltool()); n = trees().length;
    const r = text(await d.handle(byLabel('Save')));
    assert.match(r, /in the main window \(#2 of 2: "Notes"\)$/);
    assert.doesNotMatch(r, /sheet/);
    assert.deepEqual(readSince(n), [PARENT]);
    await d.close();
  }
});
await check('V.13: in a script the label lines act in the sheet of the script\'s window; a condition reads it too', async () => {
  const st = sheetDesk(); const { d, home } = eltool();
  const c = clicks().length, m = typed().length;
  const r = await script(d, 'scan app=Editor\nif element Button "OK"\nset_value TextField "Name" -- INVENTED-q7\ntype more\npress Button "Save"\nend');
  assert.ok(!r.isError && /^script ok/.test(text(r)), text(r));
  assert.match(text(r), /L3 set_value .*found in the sheet of the window/);
  assert.deepEqual(typed().slice(m).map(a => [a.ref, a.clear]), [['e3', true], ['e3', false]]);
  assert.deepEqual(clicks().slice(c).map(a => a.ref), ['e2']);
  assert.ok(st.reached.every(([, to]) => to === 'Editor') && st.reached.length === 3, JSON.stringify(st.reached));
  assert.doesNotMatch(text(r) + log(home), /INVENTED/);
  await d.close();
});
await check('V.14: a script label that is only under the sheet: one retry, then the core\'s words; a key line with the sheet in front stops (0.16.7)', async () => {
  const st = sheetDesk(); let { d } = eltool(); let f = focused().length;
  const r = text(await script(d, 'scan app=Editor\nset_value TextField "Subject" -- INVENTED-q7'));
  assert.match(r, /STOPPED at line 2 .*covered: a sheet, dialog or other window is on top/s);
  assert.deepEqual([st.refused.length, focused().length - f, st.reached], [2, 1, []]);
  await d.close();
  const k = sheetDesk(); ({ d } = eltool()); f = focused().length;
  const q = text(await script(d, 'scan app=Editor\npress Button "OK"\nkey Return'));
  assert.match(q, /STOPPED at line 3 /); assert.match(q, SHEET_STOP);
  assert.deepEqual(k.reached.map(([v]) => v), ['click']);
  await d.close();
});

await check('V.15: text + Return after an element step, in both kinds of core: the text goes into that element, no key goes anywhere, the script stops with one sentence', async () => {
  for (const mode of ['new', 'old']) for (const [first, line] of [['click e2', 'type enter -- INVENTED-q7'], ['press e2', 'type enter -- INVENTED-q7'], ['press TextField "Subject"', 'type "INVENTED-q7\\n"'], ['set_value e2 -- v', 'type paste enter -- INVENTED-q7']]) {
    const st = desk(mode); const { d, home } = eltool(); st.front();
    const k = keys().length, m = typed().length;
    const r = await script(d, `scan app=Editor\n${first}\n${line}\nkey cmd+a`);
    assert.equal(r.isError, true, `${line}: ${text(r)}`);
    assert.match(text(r), /STOPPED at line 3 .*: no_element_return: the Return key could not be addressed to TextField "Subject"; the text was (entered|sent to the element but reading it back did not show it \(scan and check\)), Return was not sent/, `${mode} ${first}`);
    assert.equal(typed().slice(m).at(-1).text, 'INVENTED-q7');
    assert.deepEqual([keys().length - k, elsewhere(st)], [0, []]);
    assert.doesNotMatch(text(r) + log(home), /INVENTED/);
    const after = await d.handle({ action: 'key', text: 'Return', screenshot: false });   // nor does a single key afterwards slip through
    assert.equal(after.isError, true, text(after));
    assert.equal(keys().length, k);
    await d.close();
  }
});

await check('V.16: a window that has closed is said to be gone on every kind of line, in both kinds of core', async () => {
  const LINES = ['key cmd+a', 'key Return', 'hotkey paste', 'type hi', 'type enter -- hi', 'paste -- hi', 'click 150,150', 'rclick e2', 'dclick e2', 'scroll 150,150 down 2', 'move 150,150', 'fill 300,200 -- hi',
    'click e2', 'press e1', 'press Button "Save"', 'set_value TextField "Subject" -- hi', 'insert e2 -- yo', 'scan', 'if element Button "Save"\nkey cmd+a\nend'];
  for (const mode of ['new', 'old']) for (const line of LINES) {
    const st = desk(mode); const { d } = eltool(); st.front();
    st.after = (verb) => { if (verb === 'click') st.windows = st.windows.filter(w => w.app !== 'Editor'); };
    const r = await script(d, `${HEAD}${line}`);
    assert.equal(r.isError, true, `${line}: ${text(r)}`);
    assert.match(text(r), /no_target: the script's window( \(Editor "Notes"\))? is gone; nothing was sent/, `${mode} ${line}: ${text(r)}`);
    assert.doesNotMatch(text(r), /is not in front/);
    assert.deepEqual(st.reached, [['click', 'Editor']], line);
    await d.close();
  }
});
await check('V.17: closed in the middle of a line, and while it was being brought to the front', async () => {
  const st = desk(); let { d } = eltool(); st.front();
  st.after = (verb) => { if (verb === 'keypress') st.windows = st.windows.filter(w => w.app !== 'Editor'); };
  assert.match(text(await script(d, `${HEAD}key cmd+w cmd+v`)), /no_target: the script's window \(Editor "Notes"\) is gone; the rest of this line was not sent/);
  assert.deepEqual(st.reached.map(([v]) => v), ['click', 'keypress']);
  await d.close();
  const b = desk(); ({ d } = eltool()); b.front();
  b.answer = (q) => { if (q.op !== 'act' || q.args.verb !== 'windowAction') return undefined; b.windows = b.windows.filter(w => w.app !== 'Editor'); return { error: { code: 'no_target', message: 'gone' } }; };
  assert.match(text(await script(d, `${HEAD}key cmd+a`)), /no_target: the script's window \(Editor "Notes"\) is gone; nothing was sent/);
  assert.deepEqual(b.reached.map(([v]) => v), ['click']);
  await d.close();
});
await check('V.18: a key whose effect the core could not confirm stops the script at that line, as UNKNOWN', async () => {
  const st = desk(); const { d } = eltool(); st.front();
  st.answer = (q) => (q.op === 'act' && q.args.verb === 'keypress' ? { error: { code: 'uncertain', message: 'no change showed', data: { kind: 'uncertain' } } } : undefined);
  const k = keys().length;
  const r = text(await script(d, `${HEAD}key cmd+a\nkey cmd+b`));
  assert.match(r, /STOPPED at line 3 \(key cmd\+a\)/);
  assert.match(r, /uncertain — L3 key cmd\+a .*UNKNOWN — read again before repeating; the script stopped here/);
  assert.equal(keys().length - k, 1);
  await d.close();
});

// ── 0.16.4: A REF BELONGS TO THE READ THAT PRINTED IT, and only the caller's own reads print refs ──
// The same ref number means one element in the window and another in its sheet. A label lookup and a condition read for themselves; no ref reaches what they read.
const WIN_ROWS = [
  { ref: 'e1', id: 'el:0.0', role: 'Button', name: 'Save', value: null, at: [160, 122], size: [80, 24] },
  { ref: 'e2', id: 'el:0.1', role: 'TextField', name: 'Subject', value: '', at: [260, 162], size: [200, 25] },
  { ref: 'e3', id: 'el:0.2', role: 'Button', name: 'Preview', value: null, at: [360, 122], size: [80, 24] },
];
const OTHER_ROWS = [
  { ref: 'e1', id: 'el:1.0', role: 'TextField', name: 'Name', value: '', at: [250, 200], size: [100, 24] },
  { ref: 'e2', id: 'el:1.1', role: 'TextField', name: 'Confirm', value: '', at: [250, 240], size: [100, 24] },
  { ref: 'e3', id: 'el:1.2', role: 'Button', name: 'Delete', value: null, at: [280, 280], size: [60, 24] },
  { ref: 'e4', id: 'el:1.3', role: 'Button', name: 'OK', value: null, at: [200, 280], size: [60, 24] },
];
/** the sheet desk as a core of either kind, acting only from its newest read; `blocks` = whether the fake refuses the window's elements under the sheet */
const refDesk = (mode = 'new', blocks = false) => { const st = sheetDesk(mode, OTHER_ROWS); st.rowsOf[PARENT] = WIN_ROWS.map(r => ({ ...r })); st.strict = true; st.sheetBlocks = blocks; return st; };
const lookups = {
  'label in the window': { action: 'press', label: 'Preview', app: 'Editor', screenshot: false },
  'label in the sheet': { action: 'press', label: 'OK', app: 'Editor', screenshot: false },
  'label in neither': { action: 'press', label: 'Nowhere', app: 'Editor', screenshot: false },
  'condition true': { action: 'run', script: 'if element Button "OK"\nwait 10ms\nend', screenshot: false },
  'condition false': { action: 'run', script: 'if element Button "Nowhere"\nwait 10ms\nend', screenshot: false },
};
const refLines = {
  'click e2': ['click window:Subject'],
  'press e3': ['click window:Preview'],
  'set_value e2 -- INVENTED-q7': ['type window:Subject'],
  'insert e2 -- INVENTED-q7': ['type window:Subject'],
  'click e2\ntype INVENTED-q7': ['click window:Subject', 'type window:Subject'],
};
const STALE = /stale: that element is not from the current scan of the desktop core; scan again\. Nothing was sent\./;
for (const [how, lookup] of Object.entries(lookups)) for (const [line, want] of Object.entries(refLines)) {
  await check(`R: after a ${how}, \`${line.replace('\n', '; ')}\` stops stale and sends nothing; with a \`scan\` again it acts on what that scan printed`, async () => {
    for (const mode of ['new', 'old']) {
      const st = refDesk(mode); const { d, home } = eltool();
      await d.handle({ action: 'scan', app: 'Editor' });
      await d.handle(lookup);
      st.acted.length = 0; const n = trees().length;
      const r = await script(d, line);
      assert.equal(r.isError, true, `${mode}: ${text(r)}`);
      assert.match(text(r), STALE, mode);
      assert.deepEqual([st.acted, trees().length - n], [[], 0], mode);   // nothing is read again to revive the ref
      const again = await script(d, `scan app=Editor\n${line}`);
      assert.ok(!again.isError, `${mode}: ${text(again)}`);
      assert.deepEqual(st.acted, want, mode);
      assert.doesNotMatch(text(r) + text(again) + log(home), /INVENTED/);
      await d.close();
    }
  });
}

// the first pre-publish pass's rows: the lookup and the ref line in one script
const P = {
  'P1 condition, then set_value e2': ['scan app=Editor\nif element Button "OK"\nset_value e2 -- INVENTED-zz\nend', []],
  'P2 condition, then press e3': ['scan app=Editor\nif element Button "OK"\npress e3\nend', []],
  'P3 condition, then click e2; type': ['scan app=Editor\nif enabled Button "OK"\nclick e2\ntype INVENTED-zz\nend', []],
  'P3b label press, then click e2': ['scan app=Editor\npress Button "OK"\nclick e2', ['click sheet:OK']],
};
for (const [name, [src, want]] of Object.entries(P)) {
  await check(`R.${name}: the ref line stops stale; nothing in the sheet or the window is touched by a ref`, async () => {
    for (const blocks of [false, true]) {
      const st = refDesk('new', blocks); const { d } = eltool();
      const r = await script(d, src);
      assert.equal(r.isError, true, text(r));
      assert.match(text(r), STALE);
      assert.deepEqual(st.acted, want);
      await d.close();
    }
  });
}
await check('R.P4: direct calls scan, press by label (in the sheet), then a ref: stale; the label result prints no ref; labels still act', async () => {
  const st = refDesk(); const { d } = eltool();
  await d.handle({ action: 'scan', app: 'Editor' });
  const p = text(await d.handle({ action: 'press', label: 'OK', app: 'Editor', screenshot: false }));
  assert.match(p, /^pressed Button "OK" via element action — in the sheet of the window "Notes" of "Editor"$/);
  for (const a of [{ action: 'set_value', ref: 'e2', text: 'INVENTED-zz' }, { action: 'type', ref: 'e2', text: 'INVENTED-zz' }, { action: 'press', ref: 'e3' }, { action: 'grab', ref: 'e3' }]) {
    const r = await d.handle({ ...a, screenshot: false });
    assert.equal(r.isError, true, `${a.action}: ${text(r)}`);
    assert.match(text(r), /^stale: /, a.action);
  }
  assert.deepEqual(st.acted, ['click sheet:OK']);
  const i = text(await d.handle({ action: 'set_value', label: 'Name', app: 'Editor', text: 'INVENTED-zz', insert: true, allow_front_change: true, screenshot: false }));
  assert.match(i, /^inserted 11 chars into TextField "Name" at the caret/);
  await d.close();
});
await check('R.shifted: the tree shifts after the lookup (a field inserted, a row above removed, a same-named row inserted): the ref line sends nothing', async () => {
  const changes = [(rows) => { rows.splice(1, 0, { ref: 'e9', id: 'el:0.1', role: 'TextField', name: 'Cc', value: '', at: [260, 162], size: [200, 25] }); },
    (rows) => { rows.splice(0, 1); }, (rows) => { rows.splice(2, 0, { ...rows[2], ref: 'e9' }); }, (rows) => { rows[1].name = 'Another field'; }];
  for (const change of changes) for (const lookup of ['condition true', 'label in the window']) for (const line of ['press e3', 'set_value e2 -- INVENTED-zz']) {
    const st = refDesk(); const { d } = eltool();
    await d.handle({ action: 'scan', app: 'Editor' });
    await d.handle(lookups[lookup]);
    change(st.rowsOf[PARENT]); st.acted.length = 0;
    const r = await script(d, line);
    assert.equal(r.isError, true, text(r));
    assert.match(text(r), STALE);
    assert.deepEqual(st.acted, []);
    await d.close();
  }
});
await check('R.point: a click at a ref\'s coordinates (dclick, rclick, tclick, a direct click) is a use of the ref too: stale after a lookup, nothing sent', async () => {
  for (const line of ['dclick e2', 'rclick e2', 'tclick e2']) {
    const st = refDesk(); const { d } = eltool();
    const r = await script(d, `scan app=Editor\nif element Button "OK"\n${line}\nend`);
    assert.equal(r.isError, true, `${line}: ${text(r)}`);
    assert.match(text(r), STALE, line);
    assert.deepEqual(st.reached, [], line);
    await d.close();
  }
  const st = refDesk(); const { d } = eltool();
  await d.handle({ action: 'scan', app: 'Editor' });
  await d.handle(lookups['condition true']);
  for (const action of ['left_click', 'double_click', 'right_click']) assert.match(text(await d.handle({ action, ref: 'e2', screenshot: false })), /^stale: /, action);
  assert.deepEqual(st.reached, []);
  await d.close();
});
await check('R.restart: a scan kept from an earlier process is never matched with a read made for a lookup', async () => {
  const st = refDesk(); const a = eltool();
  await a.d.handle({ action: 'scan', app: 'Editor' });
  await a.d.close();
  const d = createDesktop({ mode: 'virtual', home: a.home, sharedStopFile: path.join(a.home, 'shared-stop'), guestDir: path.join(a.home, 'guest'), backend: core.backend({ platform: 'darwin', env: {} }), failsafe: 'off' });
  await d.handle({ action: 'press', label: 'OK', app: 'Editor', screenshot: false });
  st.acted.length = 0;
  for (const action of ['set_value', 'left_click']) {
    const r = await d.handle({ action, ref: 'e2', text: 'INVENTED-zz', screenshot: false });
    assert.equal(r.isError, true, text(r));
    assert.match(text(r), /^stale: /);
  }
  assert.deepEqual(st.acted, []);
  await d.close();
});
await check('R.none: with no scan of the caller\'s own, a label line gives no ref to use', async () => {
  const st = refDesk(); const { d } = eltool();
  const r = await script(d, 'press Button "OK"\npress e1');
  assert.equal(r.isError, true, text(r));
  assert.match(text(r), /STOPPED at line 2 .*no scan yet/s);
  assert.equal(st.acted.length, 1);
  await d.close();
});
await check('R.after: `type` after a label step still goes into that element; after a condition in between it stops, as before', async () => {
  const st = refDesk(); const { d } = eltool();
  const r = await script(d, 'scan app=Editor\npress TextField "Name"\ntype INVENTED-q7');
  assert.ok(!r.isError, text(r));
  assert.deepEqual(st.acted, ['click sheet:Name', 'type sheet:Name']);
  const q = text(await script(d, 'scan app=Editor\npress TextField "Name"\nif element Button "OK"\ntype INVENTED-q7\nend'));
  assert.match(q, /type after press TextField "Name": the window was scanned again since/);
  await d.close();
});

await check('R.verbs: a wait for a text is a read of its own: it is not stored, and a ref after it stops stale until a scan again', async () => {
  const st = refDesk(); const { d } = eltool(); const v = createVerbs(d);
  await v.call('scan', { container: 'Editor' });
  const w = await v.call('wait_for', { text: 'Delete' });   // the front window is the sheet
  assert.ok(!w.isError, text(w));
  st.acted.length = 0;
  assert.match(text(await d.handle({ action: 'set_value', ref: 'e2', text: 'INVENTED-zz', screenshot: false })), /^stale: /);
  assert.deepEqual(st.acted, []);
  await v.call('scan', { container: 'Editor' });
  const r = await d.handle({ action: 'set_value', ref: 'e2', text: 'INVENTED-zz', screenshot: false });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(st.acted, ['type window:Subject']);
  await d.close();
});
await check('V.19: a window that closes during the focus of the covered retry is gone, not covered', async () => {
  for (const answer of [{ error: { code: 'no_target', message: 'gone' } }, { result: { intent: 'i', result: { done: 'focus' }, preflight: null } }]) {
    const st = desk('new'); const { d } = eltool(); cover(st);
    st.answer = (q) => { if (q.op !== 'act' || q.args.verb !== 'windowAction') return undefined; st.windows = st.windows.filter(w => w.app !== 'Editor'); return answer; };
    const r = text(await script(d, 'scan app=Editor\npress e1'));
    assert.match(r, /step 2: no_target: the script's window \(Editor "Notes"\) is gone; nothing was sent/);
    assert.doesNotMatch(r, /behind another application/);
    assert.deepEqual(st.reached, []);
    await d.close();
  }
});
await check('V.20: a focus that waits for an approval, or was refused one, keeps the core\'s code and sentence', async () => {
  for (const code of ['needs_approval', 'approval_pending', 'approval_denied']) {
    const st = desk('new'); const { d, home } = eltool(); cover(st);
    st.answer = (q) => (q.op === 'act' && q.args.verb === 'windowAction' ? { error: { code, message: 'the owner must approve the focus', data: { approval: 'a-1' } } } : undefined);
    const r = text(await script(d, 'scan app=Editor\npress e1'));
    assert.match(r, new RegExp(`step 2: ${code}: .*the owner must approve the focus`), r);
    assert.doesNotMatch(r, /behind another application/);
    assert.ok(rows(home).some(x => x.action === 'press' && x.ok === false), log(home));
    assert.deepEqual([st.refused.length, st.reached], [1, []]);
    await d.close();
  }
});

// ── 0.16.5: the sheet's rows in the window's own tree, a key to the window's own sheet, a press that closes its window, one match by number, the verbs' refs, a point grab ──
// desk('real') / sheetDesk('real') answer in the core's shape in every run of this file.
const row = (ref, role, name, at, size, o = {}) => ({ ref, id: `el:${ref}`, role, name, value: null, at, size, ...o });
const PANEL_ROWS = [row('e1', 'Button', 'Save', [160, 122], [80, 24]), row('e2', 'TextField', 'Subject', [260, 162], [200, 25], { value: '' }), row('e3', 'Button', 'open sheet', [360, 122], [80, 24])];
const PANEL_SHEET = [row('e1', 'Sheet', null, [350, 320], [400, 300]), row('e2', 'TextField', 'sheet field', [300, 260], [200, 24], { value: '' }), row('e3', 'Button', 'close sheet', [300, 300], [120, 24])];
/** a panel with its sheet open, a small untitled helper window of the same application beside it, and another application */
const realDesk = (sheetRows = PANEL_SHEET, panelRows = PANEL_ROWS) => {
  const st = sheetDesk('real', sheetRows); st.rowsOf[PARENT] = panelRows.map(r => ({ ...r }));
  st.windows.splice(1, 0, win(6291465, 'Editor', '', [73, 361], [104, 38], { pid: 4057 }));
  return st;
};
/** the same desk with the sheet shut */
const shut = (st) => { st.windows = st.windows.filter(w => w.id !== SHEET); return st; };
const LABEL_SCRIPT = 'scan app=Editor\npress "close sheet" app="Editor"';

await check('W.1: the field run: with the sheet open, its button is found by label and pressed, in a script and as a direct call, by app and by window number', async () => {
  for (const call of ['script', 'direct', 'numbered']) {
    const st = realDesk(); const { d } = eltool();
    if (call === 'numbered') await d.handle({ action: 'scan', app: 'Editor' });
    const r = call === 'script' ? await script(d, LABEL_SCRIPT) : await d.handle(byLabel('close sheet', call === 'numbered' ? { window: 3 } : {}));
    assert.ok(!r.isError, `${call}: ${text(r)}`);
    assert.match(text(r), call === 'script' ? /found in the sheet of the window/ : IN_SHEET, call);
    assert.deepEqual(st.acted, ['click sheet:close sheet'], call);
    await d.close();
  }
});
await check('W.2: the core marks no sheet but the window\'s tree holds the sheet\'s rows: a label that stands in both means the sheet\'s row, and the result says so', async () => {
  const twice = [...PANEL_SHEET, row('e4', 'Button', 'Save', [400, 300], [80, 24])];
  {
    const st = realDesk(twice); const { d } = eltool();
    st.answer = (q) => (q.op === 'roster' ? { result: { intent: 'i', preflight: null, result: { displays: ROSTER.displays, front: SHEET, count: st.windows.length, windows: st.windows.map(({ sheet_of, ...w }) => ({ ...w, main: w.id === PARENT })) } } } : undefined);
    const r = await script(d, 'scan app=Editor window=Notes\npress Button "Save"');
    assert.ok(!r.isError, text(r));
    assert.match(text(r), /L2 press .*found in the sheet of the window/);
    assert.deepEqual(st.acted, ['click sheet:Save']);
    await d.close();
  }
  // a sheet row the sheet's rule does not touch: a label only in the window stays the window's, and the core says it is under the sheet
  const st = realDesk(); const { d } = eltool();
  const r = await script(d, 'scan app=Editor\npress Button "open sheet"');
  assert.match(text(r), /covered: a sheet, dialog or other window is on top/);
  assert.doesNotMatch(text(r), /found in the sheet/);
  assert.deepEqual(st.acted, []);
  await d.close();
});
await check('W.3: a label in the sheet of ANOTHER window is not reached', async () => {
  const st = shut(realDesk()); const other = win(6291470, 'Editor', 'Other', [700, 100], [300, 300], { pid: 4057 });
  st.windows.push(other, win(6291471, 'Editor', '', [720, 120], [200, 200], { pid: 4057, sheet_of: other.id })); st.rowsOf['x11:6291471'] = PANEL_SHEET;
  const { d } = eltool();
  const r = await script(d, 'scan app=Editor window=Notes\npress "close sheet"');
  assert.equal(r.isError, true, text(r));
  assert.match(text(r), /no element with that label in the window of "Editor" that was read; nothing was sent/);
  assert.deepEqual(st.acted, []);
  await d.close();
});
await check('W.4: a tree with more rows than one read is read to its end; a tree that is still cut is said, never "not there"', async () => {
  const filler = (n) => Array.from({ length: n }, (_, i) => row(`e${i + 1}`, 'Button', `row ${i + 1}`, [160, 122], [80, 24]));
  const far = (n) => [...filler(n), row(`e${n + 1}`, 'Button', 'far away', [160, 122], [80, 24])];
  let st = shut(realDesk(PANEL_SHEET, far(400))); let { d } = eltool(); let n = trees().length;
  let r = await d.handle(byLabel('far away', { window: 'Notes' }));
  assert.ok(!r.isError, text(r));
  assert.deepEqual([st.acted, trees().length - n], [['click window:far away'], 2]);
  await d.close();
  st = shut(realDesk(PANEL_SHEET, far(2100))); ({ d } = eltool());
  for (const call of [() => d.handle(byLabel('far away', { window: 'Notes' })), () => script(d, 'scan app=Editor window=Notes\nif element Button "far away"\nwait 10ms\nend')]) {
    r = await call();
    assert.equal(r.isError, true, text(r));
    assert.match(text(r), /the element tree of the window .* was cut .* nothing was sent/);
    assert.doesNotMatch(text(r), /no element with that label/);
  }
  assert.deepEqual(st.acted, []);
  await d.close();
});

await check('W.5: a key line with the window\'s own sheet in front stops, sends nothing and says how; the window list is asked about the sheet once', async () => {
  for (const line of ['key Return', 'key cmd+a', 'hotkey paste']) {
    for (const behind of [false, true]) {   // the sheet in front already, or brought with its window from behind another application
      const st = realDesk(); const { d } = eltool(); if (behind) cover(st);
      const n = trees().length;
      const r = await script(d, `scan app=Editor\n${line}`);
      assert.equal(r.isError, true, `${line}: ${text(r)}`);
      assert.match(text(r), SHEET_STOP, line);
      assert.doesNotMatch(text(r), /script ok|sent to the sheet|brought/, line);
      assert.deepEqual([st.reached, trees().slice(n)], [[], [PARENT]], line);
      await d.close();
    }
  }
  // without a sheet the key goes and nothing is said
  const q = shut(realDesk()); const t = eltool(); q.windows = [q.windows.find(w => w.id === PARENT), ...q.windows.filter(w => w.id !== PARENT)];
  const p = await script(t.d, 'scan app=Editor window=Notes\nkey Return');
  assert.ok(!p.isError, text(p)); assert.doesNotMatch(text(p), /sheet/);
  await t.d.close();
});
await check('W.6: another application\'s sheet, another window\'s sheet, a sheet of another process: the key line stops; a line that is no key line stops as before', async () => {
  const front = (st, ...w) => { st.windows.unshift(...w); st.deaf = true; return st; };
  const mail = (st) => front(shut(st), win(6291480, 'Mailer', '', [450, 220], [300, 200], { pid: 4058, sheet_of: 'x11:6291458' }));
  const sibling = (st) => front(shut(st), win(6291481, 'Editor', '', [720, 120], [200, 200], { pid: 4057, sheet_of: 'x11:6291482' }), win(6291482, 'Editor', 'Other', [700, 100], [300, 300], { pid: 4057 }));
  const stranger = (st) => front(shut(st), win(6291483, 'Helper', '', [150, 120], [400, 300], { pid: 999, sheet_of: PARENT }));
  for (const make of [mail, sibling, stranger]) {
    const st = make(realDesk()); const { d } = eltool();
    const r = await script(d, 'scan app=Editor window=Notes\nkey Return');
    assert.equal(r.isError, true, text(r));
    assert.match(text(r), /not_front: the script's window \(Editor "Notes"\) is not in front/);
    assert.doesNotMatch(text(r), /sheet of/);
    assert.deepEqual(st.reached, []);
    await d.close();
  }
  for (const line of ['type hi', 'paste -- hi', 'click 150,150', 'move 150,150']) {
    const st = realDesk(); const { d } = eltool();
    const r = await script(d, `scan app=Editor\n${line}`);
    assert.equal(r.isError, true, `${line}: ${text(r)}`);
    assert.match(text(r), /not_front: /, line);
    assert.deepEqual(st.reached, [], line);
    await d.close();
  }
  // a core of the old kind marks no sheet: as before
  const st = sheetDesk('old'); st.deaf = true; const { d } = eltool();
  const r = await script(d, 'scan app=Editor window=Notes\nkey Return');
  assert.match(text(r), /not_front: the script's window/);
  assert.deepEqual(st.reached, []);
  await d.close();
});

const CLOSED = (name) => new RegExp(`pressed Button "${name}"; its window closed`);
const UNKNOWN = { error: { code: 'platform_error', message: 'no change showed in its window within 400 ms; the outcome is unknown: read the screen again before repeating', data: { kind: 'uncertain' } } };
/** the press of `close me` closes the panel; `answer` = what the core says to it */
const closing = (answer) => {
  const st = shut(realDesk(PANEL_SHEET, [...PANEL_ROWS, row('e4', 'Button', 'close me', [460, 122], [80, 24])]));
  st.windows = st.windows.filter(w => w.pid !== 4057 || w.id === PARENT);
  st.answer = (q) => { if (q.op !== 'act' || q.args.verb !== 'click') return undefined; st.windows = st.windows.filter(w => w.id !== PARENT); if (answer) st.reached.push(['click', 'Editor']); return answer; };
  return st;
};
await check('W.7: a press that closes its window says so, on `done` and on `unknown`; every later line is `gone`', async () => {
  for (const answer of [undefined, UNKNOWN]) for (const line of ['press "close me"', 'press e4', 'click e4', 'press Button "close me"']) {
    for (const next of ['key Return', 'type hi', 'press e1', 'press Button "Save"', 'scan', 'click 150,150', 'if element Button "Save"\nwait 10ms\nend']) {
      const st = closing(answer); const { d } = eltool();
      const r = await script(d, `scan app=Editor\n${line}\n${next}`);
      const at = `${line} / ${next} (${answer ? 'unknown' : 'done'}): ${text(r)}`;
      assert.equal(r.isError, true, at);
      assert.match(text(r), CLOSED('close me'), at);
      assert.match(text(r), /step 3: no_target: the script's window( \(Editor "Notes"\))? is gone; nothing was sent/, at);
      assert.doesNotMatch(text(r), /UNKNOWN|takes no text/, at);
      assert.deepEqual(st.reached, [['click', 'Editor']], at);
      await d.close();
    }
    const st = closing(answer); const { d } = eltool();
    const r = await script(d, `scan app=Editor\n${line}`);
    assert.ok(!r.isError && /^script ok/.test(text(r)), text(r));
    assert.match(text(r), CLOSED('close me'));
    await d.close();
  }
  for (const answer of [undefined, UNKNOWN]) for (const call of [{ action: 'press', ref: 'e4' }, byLabel('close me')]) {
    closing(answer); const { d } = eltool();
    await d.handle({ action: 'scan', app: 'Editor' });
    const r = await d.handle({ ...call, screenshot: false });
    assert.ok(!r.isError, text(r));
    assert.match(text(r), /its window closed/);
    await d.close();
  }
});
await check('W.8: an unknown press whose window is still listed stays unknown; a refusal that says nothing was done stays a refusal; the sheet\'s own close is no closed window', async () => {
  for (const [answer, gone, want] of [[UNKNOWN, false, /platform_error: the outcome is UNKNOWN/], [{ error: { code: 'uncertain', message: 'an earlier call has an unknown outcome' } }, true, /uncertain: /], [{ error: { code: 'act_not_allowed', message: 'no' } }, true, /act_not_allowed: /]]) {
    const st = closing(answer); if (!gone) st.answer = (q) => (q.op === 'act' && q.args.verb === 'click' ? answer : undefined);
    const { d } = eltool();
    const r = await script(d, 'scan app=Editor\npress e4\nkey cmd+a');
    assert.equal(r.isError, true, text(r));
    assert.match(text(r), want);
    assert.doesNotMatch(text(r), /window closed/);
    await d.close();
  }
  const st = realDesk(); const { d } = eltool();
  st.after = (verb, args) => { if (verb === 'click') st.windows = st.windows.filter(w => w.id !== SHEET); };
  const r = await script(d, 'scan app=Editor\npress "close sheet"\nscan\nkey cmd+a');   // (after the sheet's read the core takes no key for the window until it is read again)
  assert.ok(!r.isError, text(r));
  assert.doesNotMatch(text(r), /window closed/);
  await d.close();
});

await check('W.9: scan by application beside a small helper window reads the one main window, in a script and as a direct call; with no main mark it is the list', async () => {
  for (const call of [(d) => d.handle({ action: 'scan', app: 'Editor' }), (d) => script(d, 'scan app=Editor\nkey cmd+a')]) {
    const st = shut(realDesk()); st.windows = [st.windows.find(w => w.id === PARENT), ...st.windows.filter(w => w.id !== PARENT)]; const { d } = eltool();
    const r = await call(d);
    assert.ok(!r.isError, text(r));
    assert.match(text(r), /main window \(#\d of 2: "Notes"\)/);
    await d.close();
  }
  const st = shut(realDesk()); st.main = null; const { d } = eltool();
  assert.match(text(await d.handle({ action: 'scan', app: 'Editor' })), /^desktop scan failed: 2 windows match: /);
  await d.close();
});
await check('W.10: `window: 1` is taken when exactly one window matches and no list is held; with two it lists first, as before', async () => {
  for (const call of [(d) => d.handle({ action: 'scan', app: 'Editor', window: 1 }), (d) => script(d, 'scan app=Editor window=1\nkey cmd+a'), (d) => d.handle(byLabel('Save', { window: 1 })), (d) => d.handle({ action: 'focus_window', app: 'Editor', window: 1, screenshot: false })]) {
    const st = shut(realDesk()); st.windows = st.windows.filter(w => w.pid !== 4057 || w.id === PARENT); const { d } = eltool();
    const r = await call(d);
    assert.ok(!r.isError, text(r));
    await d.close();
  }
  shut(realDesk()); const { d } = eltool(); const n = trees().length;
  assert.match(text(await d.handle({ action: 'scan', app: 'Editor', window: 1 })), /no window list is held for "Editor": here it is\. 2 windows match/);
  assert.equal(trees().length, n);
  await d.close();
  shut(realDesk()).windows = []; const t = eltool();
  assert.match(text(await t.d.handle({ action: 'scan', app: 'Editor', window: 1 })), /no window matches/);
  await t.d.close();
});

await check('W.11: on the verbs surface a ref stops `stale` after any read the tool made for itself, until a new scan', async () => {
  const reads = [(v) => v.call('wait_for', { text: 'Delete' }), (v) => v.call('click', { text: 'OK', app: 'Editor' }), (v, d) => d.handle(lookups['label in the sheet'])];
  for (const read of reads) {
    const st = refDesk(); const { d, home } = eltool(); const v = createVerbs(d, { home });
    await v.call('scan', { container: 'Editor' });
    await read(v, d);
    const n = st.reached.length;
    for (const [verb, args] of [['click', { ref: 'e2' }], ['type', { ref: 'e2', text: 'INVENTED-zz' }], ['paste', { ref: 'e2', text: 'INVENTED-zz' }], ['hover', { ref: 'e1' }], ['keypress', { ref: 'e2', key: 'Enter' }], ['scroll', { ref: 'e2', direction: 'down' }], ['click', { selector: 'e1' }]]) {
      const r = await v.call(verb, args);
      assert.equal(r.isError, true, `${verb}: ${text(r)}`);
      assert.match(text(r), STALE, `${verb}: ${text(r)}`);
    }
    assert.equal(st.reached.length, n, JSON.stringify(st.reached));
    assert.doesNotMatch(log(home), /INVENTED/);
    st.windows = st.windows.filter(w => w.id !== SHEET);   // the sheet is shut: a click at a point of the window under it is refused `covered`
    await v.call('scan', { container: 'Editor' });
    const r = await v.call('click', { ref: 'e2' });
    assert.ok(!r.isError, text(r));
    assert.equal(st.reached.length, n + 1);
    await d.close();
  }
});
await check('W.12: `grab` at a coordinate after a label lookup returns the element at that point and prints no ref; a ref is still stale', async () => {
  const st = shut(realDesk()); const { d } = eltool();
  await d.handle({ action: 'scan', app: 'Editor', window: 'Notes' });
  const at = [160, 122];
  const before = JSON.parse(text(await d.handle({ action: 'grab', coordinate: at })));
  await d.handle(byLabel('Subject', { window: 'Notes' }));
  const r = await d.handle({ action: 'grab', coordinate: at });
  assert.ok(!r.isError, text(r));
  const after = JSON.parse(text(r));
  assert.deepEqual([before.ref, before.title, after.ref, after.title], ['e1', 'Save', undefined, 'Save']);
  assert.match(text(await d.handle({ action: 'grab', ref: 'e1' })), /stale: /);
  await d.close();
});

/** the reads of the main-marked window list made after the script's scan */
const marksAsked = (from = 0) => { const ops = core.ops().slice(from); return ops.slice(ops.findIndex(r => r.op === 'tree') + 1).filter(r => r.op === 'roster' && r.args.main === true).length; };
await check('W.13: one line asks the marked list at most once, and only when the front window is of the target\'s application; a silent list costs one short wait and nothing is sent', async () => {
  for (const line of ['key Return', 'hotkey paste', 'key cmd+a cmd+b Return']) {
    const st = realDesk(); const { d } = eltool();
    const n = core.ops().length; const r = await script(d, `scan app=Editor\n${line}`);
    assert.match(text(r), SHEET_STOP, line);
    assert.deepEqual([marksAsked(n), st.reached], [1, []], line);
    await d.close();
  }
  for (const line of ['key Return', 'key cmd+a cmd+b']) {
    const st = realDesk(); const { d } = eltool(); let shots = 0; const n = core.ops().length;
    st.answer = (q) => { if (q.op === 'act' && q.args.verb === 'screenshot') shots++; return q.op === 'roster' && q.args.main === true && core.ops().slice(n).some(x => x.op === 'tree') ? 'silent' : undefined; };
    const t0 = Date.now(); const r = await script(d, `scan app=Editor\n${line}`); const ms = Date.now() - t0;
    assert.match(text(r), /STOPPED at line 2 .*not_front: the script's window \(Editor "Notes"\) is not in front/s, line);
    assert.doesNotMatch(text(r), /the sheet of/);
    assert.deepEqual([marksAsked(n), st.reached, shots], [1, [], 0], line);
    assert.ok(ms < 1500, `${line}: ${ms} ms`);
    await d.close();
  }
  // another application in front: the list is not asked at all
  const st = shut(realDesk()); st.windows = [st.windows.find(w => w.app === 'Mailer'), ...st.windows.filter(w => w.app !== 'Mailer')]; st.deaf = true; const { d } = eltool();
  const n = core.ops().length; const r = await script(d, 'scan app=Editor window=Notes\nkey Return');
  assert.match(text(r), /not_front: /);
  assert.deepEqual([marksAsked(n), st.reached], [0, []]);
  await d.close();
});
await check('W.14: a sheet is named only where the ids prove it: flat ids and a Sheet row with nothing under it leave the window\'s own order and say nothing of a sheet', async () => {
  for (const after of [[row('e8', 'Button', 'other', [300, 300], [120, 24]), row('e9', 'Button', 'Alone', [300, 320], [80, 24])], [row('e9', 'Button', 'Alone', [300, 320], [80, 24])]]) {
    const st = shut(realDesk(PANEL_SHEET, [row('e1', 'Button', 'Save', [160, 122], [80, 24]), row('e7', 'Sheet', null, [350, 320], [400, 300]), ...after])); const { d } = eltool();
    const r = await script(d, 'scan app=Editor window=Notes\npress Button "Alone"');
    assert.ok(!r.isError, text(r));
    assert.doesNotMatch(text(r), /sheet of|in the sheet/);
    assert.deepEqual(st.acted, ['click window:Alone']);
    await d.close();
  }
});
await check('W.15: of a cut tree only an exact label is acted on: a partial one stops the line, in the window and in its sheet', async () => {
  const many = (first) => [row('e1', 'Button', first, [160, 122], [80, 24]), ...Array.from({ length: 2100 }, (_, i) => row(`e${i + 2}`, 'Button', `row ${i}`, [160, 122], [80, 24])), row('e2102', 'Button', 'Apply', [160, 122], [80, 24])];
  for (const sheet of [false, true]) {
    const st = realDesk(PANEL_SHEET, many('Apply all')); if (!sheet) shut(st); const { d } = eltool();
    for (const call of [() => d.handle(byLabel('Apply', { window: 'Notes' })), () => script(d, 'scan app=Editor window=Notes\nif element Button "Apply"\nwait 10ms\nend')]) {
      const r = await call();
      assert.equal(r.isError, true, text(r));
      assert.match(text(r), /was cut at 2000 rows: no row that was read has exactly that label.*nothing was sent/);
    }
    assert.deepEqual(st.acted, []);
    await d.close();
  }
  const st = shut(realDesk(PANEL_SHEET, many('Apply'))); const { d } = eltool();
  const r = await d.handle(byLabel('Apply', { window: 'Notes' }));
  assert.ok(!r.isError, text(r));
  assert.deepEqual(st.acted, ['click window:Apply']);
  await d.close();
});

if (process.env.NCT_TABLE) console.log(table.join('\n'));

// ── the dark control: with NEXUS_DESKTOP_CORE unset the chooser is what it was ──
const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
const KEYS = ['NEXUS_DESKTOP_CORE', 'NEXUS_DESKTOP_CORE_SOCKET', 'NEXUS_DESKTOP_CORE_TOKEN_FILE', 'NEXUS_DESKTOP_CORE_DATA', 'DISPLAY', 'NEXUS_BROWSER_DESKTOP_DISPLAY'];
const darkCheck = (name, fn) => check(name, async () => {
  const saved = KEYS.map(k => [k, process.env[k]]);
  for (const k of KEYS) delete process.env[k];
  process.env.DISPLAY = ':7';
  try { await fn(); }
  finally { for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } Object.defineProperty(process, 'platform', realPlatform); }
});
const make = (platform, mode) => {
  Object.defineProperty(process, 'platform', { ...realPlatform, value: platform });
  const home = folder();
  try { return createDesktop({ mode, home, sharedStopFile: path.join(home, 'shared-stop'), guestDir: path.join(home, 'guest'), apps: ['xclock'] }).backend.name; }
  catch (e) { return `error: ${e.message}`; }
  finally { Object.defineProperty(process, 'platform', realPlatform); }
};
// what createDesktop chose before the core backend existed (0.15.1)
const BEFORE = [
  ['darwin', 'real', /^macos(?!.*native core)/], ['darwin', 'virtual', /^x11 :99$/], ['linux', 'real', /^x11 :7$/], ['linux', 'virtual', /^x11 :99$/],
  ['win32', 'real', /^windows \(powershell helper\)$/], ['win32', 'virtual', /^error: NEXUS_DESKTOP=virtual is a separate Linux X display; on Windows/],
];
for (const lever of [undefined, '', '0', 'off']) {
  await darkCheck(`dark control, lever ${lever === undefined ? 'unset' : JSON.stringify(lever)}: darwin, linux and win32, real and virtual, even with the core's other variables set`, () => {
    if (lever !== undefined) process.env.NEXUS_DESKTOP_CORE = lever;
    process.env.NEXUS_DESKTOP_CORE_SOCKET = core.sock; process.env.NEXUS_DESKTOP_CORE_TOKEN_FILE = core.tokenFile;
    for (const [platform, mode, want] of BEFORE) assert.match(make(platform, mode), want, `${platform} ${mode}`);
    assert.deepEqual(core.requests, []);
  });
}
await darkCheck('lever set: the core on linux and darwin; an error on win32 and for a virtual display on darwin', () => {
  process.env.NEXUS_DESKTOP_CORE = '1'; process.env.NEXUS_DESKTOP_CORE_SOCKET = core.sock; process.env.NEXUS_DESKTOP_CORE_TOKEN_FILE = core.tokenFile;
  assert.equal(make('linux', 'real'), 'x11 native core');
  assert.equal(make('linux', 'virtual'), 'x11 native core');
  assert.equal(make('darwin', 'real'), 'macos native core');
  assert.match(make('darwin', 'virtual'), /^error: NEXUS_DESKTOP=virtual/);
  assert.match(make('win32', 'real'), /^error: .*no Windows side/);
});
await darkCheck('lever set and no core: a plain error, and no built-in backend in its place', () => {
  process.env.NEXUS_DESKTOP_CORE = '1';
  assert.match(make('linux', 'real'), /^error: NEXUS_DESKTOP_CORE is set but the core's socket is not/);
  process.env.NEXUS_DESKTOP_CORE_SOCKET = path.join(core.dir, 'none.sock'); process.env.NEXUS_DESKTOP_CORE_TOKEN_FILE = core.tokenFile;
  for (const p of ['linux', 'darwin']) assert.match(make(p, 'real'), /^error: no desktop core is running/);
});

// ── 0.16.6: a core that keeps the sheet's rows out of the window's tree, and the field's lines written with braces ──
// captureDesk() answers as that core does, in every run of this file: the untitled sheet listed first and in front; the parent's tree without the sheet's rows; 'el:0.1' is one control in each tree.
const at = (id, ref, role, name, o = {}) => ({ ref, id, role, name, value: null, at: [200, 320], size: [80, 24], ...o });
const BARE_PARENT = [at('el:0', 'e1', 'Window', 'Notes'), at('el:0.0', 'e2', 'Button', 'clicks: 0'), at('el:0.1', 'e3', 'Button', 'open sheet'), at('el:0.2', 'e4', 'TextField', 'plain field', { value: '' }),
  at('el:0.3', 'e5', 'TextField', 'secure field'), at('el:0.4', 'e6', 'ScrollArea', 'rows'), ...Array.from({ length: 42 }, (_, i) => at(`el:0.4.${i}`, `e${i + 7}`, 'StaticText', `row ${i}`))];
const BARE_SHEET = [at('el:0', 'e1', 'Sheet', null), at('el:0.0', 'e2', 'TextField', 'sheet field', { value: '' }), at('el:0.1', 'e3', 'Button', 'close sheet')];
const captureDesk = (sheetRows = BARE_SHEET, parentRows = BARE_PARENT) => {
  const st = desk('capture');
  st.windows = [sheetWin({ title: null, at: [120, 297], size: [300, 120], focused: true }), win(6291457, 'Editor', 'Notes', [60, 178], [420, 358])];
  st.rowsOf[SHEET] = sheetRows.map(r => ({ ...r })); st.rowsOf[PARENT] = parentRows.map(r => ({ ...r })); st.main = PARENT; st.strict = true;
  return st;
};
/** a tool whose script has the PARENT as its window: a scan of the application gives the list, `window=2` picks the parent from it */
const onParent = async () => { const { d, home } = eltool(); const r = await d.handle({ action: 'scan', app: 'Editor' }); assert.ok(!r.isError, text(r)); return { d, home }; };
const PICK = 'scan app="Editor" window=2\n';
const pressed = () => clicks().map(a => a.ref);
const FIELD_LINES = ['press {"close sheet", app="Editor"}', 'press {"close sheet", app="Editor", window=2}', 'press {"close sheet", app="Editor", window=1}', 'press "close sheet"',
  'press "close sheet" app="Editor"', 'press "close sheet" app="Editor" window=2', 'press "close sheet" app="Editor" window=1'];

await check('X.0: the fake answers as the capture: the sheet first, untitled and marked; the parent tree cut at 30 of 48 without the sheet\'s rows; row ids per tree', async () => {
  captureDesk(); const b = core.backend({ platform: 'darwin' }).client;
  const roster = (await b.call('roster', { main: true }, { what: 'the window list' })).result;
  assert.deepEqual(roster.windows.map(w => [w.title, w.main, w.has_sheet, w.sheet_of]), [[null, false, false, 'cg:6291457'], ['Notes', true, true, null]]);
  const parent = (await b.call('tree', { container: 'cg:6291457' }, { what: 'the element scan' })).result, sheet = (await b.call('tree', { container: 'cg:6291459' }, { what: 'the element scan' })).result;
  assert.deepEqual([parent.shown, parent.total, parent.more, sheet.shown, sheet.total, sheet.more], [30, 48, 18, 3, 3, 0]);
  assert.ok(!parent.rows.some(r => r.name === 'close sheet' || r.role === 'Sheet'));
  assert.deepEqual([parent.rows.find(r => r.id === 'el:0.1').name, sheet.rows.find(r => r.id === 'el:0.1').name], ['open sheet', 'close sheet']);
});
for (const line of FIELD_LINES) await check(`X.1: after a scan of the parent, ${line} presses the sheet's button, once, from the sheet's own read, and says so`, async () => {
  const st = captureDesk(); const { d } = await onParent(); const c = pressed().length;
  const r = await script(d, PICK + line);
  assert.ok(!r.isError, text(r));
  assert.match(text(r), /L2 press .*found in the sheet of the window/);
  assert.deepEqual([st.acted, pressed().slice(c), trees().at(-1)], [['click sheet:close sheet'], ['e3'], SHEET]);
  await d.close();
});
await check('X.2: set_value and insert written with braces go to the sheet\'s field; nothing typed is in a result', async () => {
  for (const line of ['set_value {"sheet field", app="Editor"} -- INVENTED-q7', 'insert {"sheet field", app="Editor", window=2} -- INVENTED-q7', 'set_value TextField "sheet field" -- INVENTED-q7']) {
    const st = captureDesk(); const { d, home } = await onParent();
    const r = await script(d, PICK + line);
    assert.ok(!r.isError, `${line}: ${text(r)}`);
    assert.match(text(r), /found in the sheet of the window/, line);
    assert.deepEqual(st.acted, ['type sheet:sheet field'], line);
    assert.doesNotMatch(text(r) + log(home), /INVENTED/, line);
    await d.close();
  }
});
await check('X.3: a label only in the parent means the parent\'s control (a row past the first 30 too); one in both means the sheet\'s', async () => {
  for (const [label, sheetRows, want] of [['open sheet', BARE_SHEET, 'click window:open sheet'], ['row 40', BARE_SHEET, 'click window:row 40'],
    ['plain field', [...BARE_SHEET, at('el:0.2', 'e4', 'Button', 'plain field')], 'click sheet:plain field']]) {
    for (const line of [`press {"${label}", app="Editor"}`, `press {"${label}", app="Editor", window=2}`, `press "${label}"`]) {
      const st = captureDesk(sheetRows); st.sheetBlocks = false; const { d } = await onParent();
      const r = await script(d, PICK + line);
      assert.ok(!r.isError, `${line}: ${text(r)}`);
      assert.deepEqual(st.acted, [want], line);
      if (want.startsWith('click sheet')) assert.match(text(r), /found in the sheet of the window/, line); else assert.doesNotMatch(text(r), /found in the sheet/, line);
      await d.close();
    }
  }
});
await check('X.4: the sheet of ANOTHER window of the application is never used, and `window=` on the line does not reach it', async () => {
  for (const line of ['press {"close sheet", app="Editor"}', 'press {"close sheet", app="Editor", window=1}', 'press "close sheet" app="Editor" window=3']) {
    const st = shut(captureDesk()); const other = win(6291470, 'Editor', 'Other', [700, 100], [300, 300], { pid: 4057 });
    st.windows.unshift(win(6291471, 'Editor', null, [720, 120], [200, 200], { pid: 4057, sheet_of: other.id }), other); st.rowsOf['x11:6291471'] = BARE_SHEET;
    const { d } = eltool(); const c = pressed().length;
    const r = await script(d, `scan app=Editor window=Notes\n${line}`);
    assert.equal(r.isError, true, `${line}: ${text(r)}`);
    assert.match(text(r), /no element with that label in the window of "Editor" that was read; nothing was sent/, line);
    assert.deepEqual([st.acted, pressed().length - c], [[], 0], line);
    await d.close();
  }
});
await check('X.5: a parent tree that stays cut does not stop a hit found whole in the sheet\'s own tree', async () => {
  const st = captureDesk(); st.cap = 30; const { d } = await onParent();
  const r = await script(d, `${PICK}press {"close sheet", app="Editor"}`);
  assert.ok(!r.isError, text(r));
  assert.deepEqual(st.acted, ['click sheet:close sheet']);
  await d.close();
});
await check('X.6: a line that names another application than the script\'s window stops and sends nothing: no partial or containing name passes', async () => {
  for (const line of ['press {"close sheet", app="Mailer"}', 'press "open sheet" app="Mailer"', 'set_value "sheet field" app="Mailer" -- INVENTED-q7',
    'press {"close sheet", app="Editor Pro"}', 'press "close sheet" app="MetaEditor"', 'press {"close sheet", app="dit"}']) {
    const st = captureDesk(); const { d } = await onParent();
    const r = await script(d, PICK + line);
    assert.equal(r.isError, true, `${line}: ${text(r)}`);
    assert.match(text(r), /no_target: the line names the application .* and the script's window is Editor "Notes": .*nothing was sent/, line);
    assert.deepEqual(st.acted, [], line);
    await d.close();
  }
  for (const [scan, line] of [[PICK, 'press {"close sheet", app="eDITOR"}'], ['scan app=Edit window=Notes\n', 'press "close sheet" app="edit"']]) {
    const st = captureDesk(); const { d } = await onParent();
    if (scan !== PICK) await d.handle({ action: 'scan', app: 'Edit' });
    const r = await script(d, scan + line);
    assert.ok(!r.isError, `${line}: ${text(r)}`);
    assert.deepEqual(st.acted, ['click sheet:close sheet'], line);
    await d.close();
  }
});
const MAIL_ROWS = [at('el:0', 'e1', 'Button', 'Send'), at('el:1', 'e2', 'Button', 'Close'), at('el:2', 'e3', 'TextField', 'Body', { value: '' })];
const mailDesk = (front) => { const st = desk(); if (front !== 'Mailer') st.windows.reverse(); st.rowsOf['x11:6291458'] = MAIL_ROWS.map(r => ({ ...r })); return st; };
const NAMED_LINES = (app) => [`press {"Send", app="${app}"}`, `press "Send" app="${app}"`, `set_value {"Body", app="${app}"} -- INVENTED-q7`, `set_value TextField "Body" app="${app}" -- INVENTED-q7`,
  `insert {"Body", app="${app}"} -- INVENTED-q7`, `insert TextField "Body" app="${app}" -- INVENTED-q7`, `press {"Send", app="${app}", window=1}`, 'press {"Send", window="Inbox"}', 'press "Send" window="Inbox"'];
await check('X.8: with no script window a label line with app= / window= is refused: nothing is looked up, brought forward or sent, whatever is in front', async () => {
  for (const [front, app] of [['Editor', 'Mailer'], ['Mailer', 'Mailer'], ['Editor', 'Ghost']]) {
    for (const first of NAMED_LINES(app)) {
      const st = mailDesk(front); const { d } = eltool(); await d.handle({ action: 'screenshot' }); const n = core.ops().length;
      const r = await script(d, `${first}\nkey Return`);
      const at1 = `${front} in front: ${first}: ${text(r)}`;
      assert.equal(r.isError, true, at1);
      assert.match(text(r), /STOPPED at line 1 .*no_target: the line names an application \(or a window\) and the script has no window yet: scan app=… first; nothing was sent/, at1);
      assert.doesNotMatch(text(r), /script ok|INVENTED|— in the window|the script's window:/, at1);
      const beyond = core.ops().slice(n).filter(o => !(o.op === 'roster' || (o.op === 'act' && o.args.verb === 'screenshot')));
      assert.deepEqual([beyond, st.acted, st.reached], [[], [], []], at1);
      await d.close();
    }
  }
});
await check('X.9: after a scan of the application the same lines act in it; a label line without app= / window= and no script window is looked up in the front window, as before', async () => {
  for (const line of NAMED_LINES('Mailer')) {
    const st = mailDesk('Editor'); const { d } = eltool();
    const r = await script(d, `scan app=Mailer\n${line}`);
    assert.ok(!r.isError, `${line}: ${text(r)}`);
    assert.deepEqual(st.acted, [line.startsWith('press') ? 'click window:Send' : 'type window:Body'], line);
    assert.doesNotMatch(text(r), /INVENTED/, line);
    await d.close();
  }
  for (const line of ['press "Send"', 'press {"Send"}']) {
    const st = mailDesk('Mailer'); const { d } = eltool();
    const r = await script(d, line);
    assert.ok(!r.isError && /^script ok/.test(text(r)), `${line}: ${text(r)}`);
    assert.deepEqual(st.acted, ['click window:Send'], line);
    await d.close();
  }
});
await check('X.7: the braces take app=, window= and role= and nothing else; a label that itself has braces stays a label', async () => {
  captureDesk(); const { d } = eltool(); const c = pressed().length;
  for (const line of ['press {"close sheet", aap="Editor"}', 'press {"close sheet" "other"}', 'press {"close sheet", app="Editor"']) {
    const r = await script(d, line);
    assert.match(text(r), /script NOT RUN/, `${line}: ${text(r)}`);
  }
  assert.equal(parseLine('press "{x}"', 1, { core: true }).action.label, '{x}');
  assert.equal(parseLine('press {x}', 1, { core: true }).action.label, '{x}');
  assert.deepEqual(parseLine('press {"a, {b}", app="E, F", role=Button}', 1, { core: true }).action, { action: 'press', role: 'Button', label: 'a, {b}', named: { app: 'E, F' } });
  assert.equal(pressed().length, c);
  await d.close();
});

// ── 0.16.7: a key line and the script window's own sheet, on the core's key rule (the fake's keyRule: no address = only the window of the token's last tree read) ──
const KEYS_167 = ['key Return', 'key space', 'key Tab', 'key escape', 'hotkey paste'];
const NOTES = 'scan app=Editor window=Notes';
/** the tree reads (by id) and keypresses from request `n` on, in order */
const calls = (n) => core.ops().slice(n).flatMap(o => (o.op === 'tree' ? [`tree ${o.args.container}`] : o.op === 'act' && o.args.verb === 'keypress' ? [o.args.args.app === undefined ? 'keypress' : 'keypress app='] : []));
const S = `tree ${SHEET}`, PT = `tree ${PARENT}`;

await check('Y.0: the fake follows the core\'s key rule: no scan and no app is refused; no app only for the window of the last read; app only for the front application', async () => {
  realDesk(); const b = core.backend({ platform: 'darwin' });
  assert.match((await fails(b.key('Return'))).message, /needs an address from scan, or app/);
  await b.axScan({ id: PARENT.replace('x11', 'cg') });   // (this desk answers in the core's shape)
  assert.match((await fails(b.key('Return'))).message, /the front window of "Editor" is not the window you scanned \("Notes"\)/);
  assert.match((await fails(b.client.call('act', { verb: 'keypress', args: { key: 'Tab', modifiers: [], app: 'Mailer' } }, { what: 'keypress', act: true }))).message, /the front application is "Editor", not "Mailer"/);
  await b.client.call('act', { verb: 'keypress', args: { key: 'Tab', modifiers: [], app: 'Editor' } }, { what: 'keypress', act: true });
  await b.axScan({ id: SHEET.replace('x11', 'cg') });
  await b.key('Return');
});
await check('Y.1: with the script window\'s own sheet in front, Return, space, Tab, Escape and a hotkey send nothing and the sheet is not read, in every core that marks', async () => {
  for (const mode of ['new', 'real', 'capture']) for (const line of KEYS_167) {
    const st = sheetDesk(mode, PANEL_SHEET); const { d } = eltool(); const n = core.ops().length;
    const r = await script(d, `${NOTES}\n${line}`);
    assert.equal(r.isError, true, `${mode} ${line}: ${text(r)}`);
    assert.match(text(r), /STOPPED at line 2 /, line); assert.match(text(r), SHEET_STOP, line);
    assert.match(text(r), /to see its number/, line);   // no list is held after a scan by title
    assert.doesNotMatch(text(r), /script ok|sent to the sheet/, line);
    assert.deepEqual([calls(n), st.reached], [[PT], []], `${mode} ${line}`);
    await d.close();
  }
});
await check('Y.2: the way that works: scan the sheet\'s own window, then the key goes to it; the stop gives its number from the list held', async () => {
  for (const mode of ['new', 'real', 'capture']) for (const line of KEYS_167) {
    const st = sheetDesk(mode, PANEL_SHEET); const { d } = eltool();
    await d.handle({ action: 'scan', app: 'Editor' });   // the caller holds the application's list
    const stop = await script(d, `scan app=Editor\n${line}`);
    const number = /scan app=… window=(\d+)\)/.exec(text(stop))?.[1];
    assert.ok(stop.isError && number, `${mode} ${line}: ${text(stop)}`);
    assert.deepEqual(st.reached, [], line);
    const n = core.ops().length;
    const r = await script(d, `scan app=Editor window=${number}\n${line}`);
    assert.ok(!r.isError && /^script ok/.test(text(r)), `${mode} ${line}: ${text(r)}`);
    assert.match(text(r), /the script's window: Editor \(read window #\d+ of \d+ listed: \(untitled\)/, line);
    assert.deepEqual([calls(n), st.reached], [[S, 'keypress'], [['keypress', 'Editor']]], `${mode} ${line}`);
    await d.close();
  }
});
await check('Y.3: a script of three key lines stops at the first; a sheet that opens between two keys of one line stops the rest', async () => {
  let st = realDesk(); let { d } = eltool(); let n = core.ops().length;
  const r = await script(d, `${NOTES}\nkey Tab\nkey Return\nkey Escape`);
  assert.match(text(r), /STOPPED at line 2 /); assert.match(text(r), SHEET_STOP);
  assert.deepEqual([calls(n), st.reached], [[PT], []]);
  await d.close();
  st = realDesk(); const sheet = st.windows.find(w => w.id === SHEET); shut(st); ({ d } = eltool());
  st.after = (verb) => { if (verb === 'keypress') st.windows.unshift(sheet); };
  const q = await script(d, `${NOTES}\nkey Tab Return`);
  assert.match(text(q), /has its own sheet in front: .*; the rest of this line was not sent/);
  assert.equal(st.reached.length, 1);
  await d.close();
});

console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);

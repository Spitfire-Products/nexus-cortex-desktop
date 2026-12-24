// test/native-core.mjs — the native core backend (src/backends/native-core*.ts) against a FAKE core: a unix-socket server in a temporary folder that speaks the core's line protocol.
// Also the dark control: with NEXUS_DESKTOP_CORE unset the backend chooser gives what it gave before, on darwin, linux and win32.
// Nothing here reads or writes under the home directory: every path (home, stop files, socket, token) is in a temporary folder and passed explicitly. No desktop is driven.
// Against the real core binary: test/native-core-live.mjs. Run: node test/native-core.mjs   (after npm run build)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createDesktop, CAPABILITIES } from '../dist/desktop.js';
import { parseWindowRows } from '../dist/guards.js';
import { nativeCoreBackend, nativeCoreLever, resolveNativeCoreConfig } from '../dist/native-core.js';
import { CoreRefusal, LineSplitter, NATIVE_CORE_CAPABILITIES, coreKey, coreSocketForData, encodeCoreRequest, fnv1a64, pngFromBgrx } from '../dist/native-core-protocol.js';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
if (process.platform === 'win32') { console.log('SKIP native-core (the core listens on a unix socket and has no Windows side)'); process.exit(0); }

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'ncp-'));
process.on('exit', () => { fs.rmSync(ROOT, { recursive: true, force: true }); });
let seq = 0;
const folder = () => { const d = path.join(ROOT, `d${++seq}`); fs.mkdirSync(d, { mode: 0o700 }); return d; };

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
  twist = () => undefined;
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
  handle(c, conn, req) {
    this.requests.push({ ...req, conn });
    const t = this.twist(req, conn);
    if (t === 'close') { c.destroy(); return; }
    if (t === 'silent') return;
    const reply = (o) => JSON.stringify({ v: this.replyVersion, id: req.id, ...o }) + '\n';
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
  assert.deepEqual(t.els.map(e => [e.r, e.t, e.v, e.x, e.y, e.w, e.h]), [['AXButton', 'Save', '', 120, 110, 80, 24], ['AXTextField', 'Subject', 'hello', 160, 150, 200, 25], ['AXTextField', 'Password', '', 160, 190, 200, 24]]);
  assert.equal(t.els[2].sr, 'AXSecureTextField');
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

console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);

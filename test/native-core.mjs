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
import { createDesktop, CAPABILITIES } from '../dist/desktop.js';
import { parseWindowRows } from '../dist/guards.js';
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

console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);

// test/native-core-live.mjs — the native core backend against the REAL core binary. It skips itself (one line) unless NEXUS_CORE_GATE_BIN names it.
// Two parts: the core's in-memory demo desktop (`serve --fake`: nothing on this computer is touched), and on Linux its X11 read side against a private virtual display (Xvfb, started and stopped here).
// Every data folder, socket, token, stop file and HOME is in a temporary folder; tokens are never printed. About 40 s (one check waits out the core's 30 s idle limit).
// Run: NEXUS_CORE_GATE_BIN=/path/to/nexus-core-gate node test/native-core-live.mjs   (after npm run build)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BIN = process.env.NEXUS_CORE_GATE_BIN ?? '';
if (!BIN) { console.log('SKIP native-core-live: NEXUS_CORE_GATE_BIN is not set (the real core binary); nothing was run'); process.exit(0); }
if (process.platform === 'win32') { console.log('SKIP native-core-live: the core has no Windows side; nothing was run'); process.exit(0); }
const { nativeCoreBackend } = await import('../dist/native-core.js');
const { coreSocketForData } = await import('../dist/native-core-protocol.js');
const { createDesktop } = await import('../dist/desktop.js');

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
async function check(name, fn) { try { await fn(); ok(true, name); } catch (e) { ok(false, `${name} -- ${String(e?.message ?? e).slice(0, 600)}`); } }
const seen = (what, v) => console.log(`  seen: ${what}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

/** on PATH, else (Nix systems) in the store */
function findTool(name, pkg) {
  for (const d of (process.env.PATH ?? '').split(':')) if (d && fs.existsSync(path.join(d, name))) return path.join(d, name);
  try {
    for (const e of fs.readdirSync('/nix/store').sort()) if (e.slice(33).startsWith(pkg) && !/\.(drv|xz|gz)/.test(e)) { const p = path.join('/nix/store', e, 'bin', name); if (fs.existsSync(p)) return p; }
  } catch { /* no store */ }
  return null;
}

const children = [];
const folders = [];
const tmp = (tag) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `ncl-${tag}-`)); folders.push(d); return d; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function stopAll() {
  for (const c of children.splice(0).reverse()) {
    if (c.exitCode !== null || c.signalCode !== null) continue;
    const gone = new Promise(r => c.once('exit', () => r()));
    c.kill('SIGTERM'); const t = setTimeout(() => c.kill('SIGKILL'), 3000); await gone; clearTimeout(t);
  }
}
process.on('exit', () => { for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill('SIGKILL'); for (const d of folders) fs.rmSync(d, { recursive: true, force: true }); });

const coreEnv = (data, extra = {}) => ({ HOME: data, XDG_RUNTIME_DIR: data, PATH: '/usr/bin:/bin', ...extra });
/** `token create` (offline, before the core serves the folder) into an owner-only file */
function makeToken(data, name, args) {
  const token = execFileSync(BIN, ['token', 'create', '--data', data, '--stop-file', path.join(data, 'STOP'), '--label', name, ...args], { env: coreEnv(data), stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  const file = path.join(data, `${name}.token`);
  fs.writeFileSync(file, token + '\n', { mode: 0o600 });
  return file;
}
async function serve(data, args, env = {}) {
  const c = spawn(BIN, ['serve', '--data', data, '--stop-file', path.join(data, 'STOP'), ...args], { env: coreEnv(data, env), stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(c);
  let out = '', err = '';
  c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
  c.on('error', e => { err += String(e.message); });
  for (let i = 0; i < 200; i++) {
    const m = /^socket (.+)$/m.exec(out);
    if (m) return { sock: m[1], lines: out.trim().split('\n') };
    if (c.exitCode !== null) break;
    await sleep(25);
  }
  throw new Error(`the core did not print its socket. stdout: ${out} stderr: ${err}`);
}
const fails = async (p) => { try { await p; } catch (e) { return e; } throw new Error('expected a failure'); };
const pngSize = (b) => { assert.equal(b.subarray(1, 4).toString(), 'PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const full = ['--scope', 'observe', '--scope', 'capture', '--scope', 'act', '--scope', 'act.coords'];

try {
  // ── the real core, its demo desktop ──
  const data = tmp('fake');
  const tokenFile = makeToken(data, 'agent', [...full, '--standing', 'act']);
  const askFile = makeToken(data, 'asks', full);
  const { sock } = await serve(data, ['--fake', '--act-allow', 'Mail', '--launch-allow', 'Calculator']);
  const env = { NEXUS_DESKTOP_CORE_DATA: data, NEXUS_DESKTOP_CORE_TOKEN_FILE: tokenFile };
  const backend = (o = {}) => nativeCoreBackend(['Calculator', 'xclock'], { env, platform: 'linux', ...o });

  await check('the socket is where this package computes it, and the handshake answers', async () => {
    assert.equal(sock, coreSocketForData(fs.realpathSync(data), process.getuid()));
    const b = backend();
    assert.deepEqual(await b.size(), { w: 1920, h: 1080 });
    assert.equal(b.client.hello.protocol, 1);
    assert.equal(b.client.hello.platform.name, 'fake');
    assert.ok((await b.windows()).includes('Notes'));
    assert.ok((await b.state()).windows.map(w => w.app).includes('Mail'));
    await b.close();
  });
  await check('an act on an application that is not on the act allow-list is refused; one that is goes through', async () => {
    const b = backend();
    const e = await fails(b.click({ x: 150, y: 450 }, 'left', 1));
    seen('allow-list', e.message);
    assert.equal(e.code, 'act_not_allowed');
    assert.match(e.message, /desktop core refused click \(act_not_allowed\): .*allow-list/);
    await b.click({ x: 800, y: 550 }, 'left', 1);
    await b.move({ x: 800, y: 550 });
    await b.scroll({ x: 800, y: 550 }, 'down', 3);
    await b.focus('Mail');
    await b.launch('Calculator');
    assert.equal((await fails(b.launch('xclock'))).code, 'launch_not_allowed');
    await b.close();
  });
  await check('a token without a standing grant gets needs_approval, not a success', async () => {
    const b = backend({ tokenFile: askFile });
    const e = await fails(b.click({ x: 800, y: 550 }, 'left', 1));
    assert.equal(e.code, 'needs_approval');
    assert.match(e.message, /approval a-[0-9a-f]+: .*was not done/);
    await b.close();
  });
  await check('a capture format the demo desktop makes up is "not available", not a picture', async () => {
    const b = backend();
    assert.match((await fails(b.capture(10, 10))).message, /format "raw" is not available/);
    await b.close();
  });
  await check('keys and text: the core wants to know which window they are for', async () => {
    const b = backend();
    for (const p of [b.type('words'), b.key('Return')]) assert.equal((await fails(p)).code, 'no_target');
    await b.close();
  });
  await check('element scan and element actions (the macOS shape of the backend, over the demo desktop)', async () => {
    const b = backend({ platform: 'darwin' });
    const t = await b.axScan({ app: 'Vault' });
    assert.equal(t.app, 'Vault');
    const pw = t.els.find(e => e.t === 'Password');
    assert.deepEqual([pw.v, pw.sr], ['', 'SecureTextField']);
    // Vault is not on the act allow-list
    assert.equal((await fails(b.axAct({ app: t.app, window: t.window, path: pw.p, act: 'set', value: 'x' }))).code, 'act_not_allowed');
    const got = await b.axAct({ app: t.app, window: t.window, path: t.els.find(e => e.t === 'Username').p, act: 'get' });
    assert.deepEqual([got.t, got.v, got.x, got.y, got.w, got.h], ['Username', 'alice', 1010, 140, 300, 24]);
    const m = await b.axScan({ app: 'Mail' });
    assert.deepEqual(m.els.map(e => e.t), ['Compose']);
    assert.equal((await b.axAct({ app: m.app, window: m.window, path: m.els[0].p, act: 'press' })).ok, true);
    await b.close();
  });
  await check('a bad token is refused', async () => {
    const bad = path.join(data, 'bad.token');
    fs.writeFileSync(bad, `ncg1.aaaaaaaaaaaa.${'b'.repeat(43)}\n`, { mode: 0o600 });
    const b = backend({ tokenFile: bad });
    const e = await fails(b.size());
    assert.equal(e.code, 'bad_token');
    assert.match(e.message, /refused the window list \(bad_token\)/);
    await b.close();
  });
  await check('the core ends an idle connection after 30 s: the next read and the next act connect again', async () => {
    const b = backend(), c = backend();
    await b.size(); await c.size();
    await sleep(31_000);
    assert.deepEqual(await b.size(), { w: 1920, h: 1080 });
    await c.move({ x: 800, y: 550 });
    assert.deepEqual([b.client.connects, c.client.connects], [2, 2]);
    await b.close(); await c.close();
  });
  await check('once the core\'s own stop file exists, everything is refused', async () => {
    const b = backend();
    fs.writeFileSync(path.join(data, 'STOP'), 'test');
    assert.equal((await fails(b.size())).code, 'stopped');
    assert.equal((await fails(b.click({ x: 800, y: 550 }, 'left', 1))).code, 'stopped');
    await b.close();
  });
  await check('a data folder with a long name: the core\'s short socket folder is computed the same way', async () => {
    const long = path.join(tmp('long'), 'a'.repeat(90));
    fs.mkdirSync(long, { mode: 0o700 });
    const file = makeToken(long, 'agent', full);
    const s = await serve(long, ['--fake']);
    assert.equal(s.sock, coreSocketForData(fs.realpathSync(long), process.getuid()));
    const b = nativeCoreBackend([], { env: { NEXUS_DESKTOP_CORE_DATA: long, NEXUS_DESKTOP_CORE_TOKEN_FILE: file }, platform: 'linux' });
    assert.equal((await b.size()).w, 1920);
    await b.close();
  });

  await check('the capture ids arrive as sent, a refused act has its reason code first, and no sentence or typed text is in anything the core or this package wrote', async () => {
    const cdata = tmp('capture'), toolHome = tmp('capturehome');
    const ctoken = makeToken(cdata, 'agent', [...full, '--standing', 'act']);
    // capture on, for a fixture name only: this demo desktop has no such application, so what is written is the refused acts
    await serve(cdata, ['--fake', '--act-allow', 'Mail', '--capture-app', 'name:panel']);
    const b = nativeCoreBackend([], { env: { NEXUS_DESKTOP_CORE_DATA: cdata, NEXUS_DESKTOP_CORE_TOKEN_FILE: ctoken, NEXUS_DESKTOP_CORE_RUN: 'live-run', NEXUS_DESKTOP_CORE_TASK_ID: 'task:live' }, platform: 'linux' });
    const d = createDesktop({ mode: 'virtual', home: toolHome, sharedStopFile: path.join(toolHome, 'shared-stop'), guestDir: path.join(toolHome, 'guest'), backend: b, failsafe: 'off', maxWidth: 1920 });
    const text = (r) => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
    const first = await d.handle({ action: 'left_click', coordinate: [150, 450], screenshot: false, _task: 'a sentence that must stay here' });
    seen('refused act through the tool', text(first).split('\n')[0].slice(0, 160));
    assert.equal(first.isError, true);
    assert.ok(text(first).startsWith('act_not_allowed: '), text(first));
    const second = await d.handle({ action: 'type', text: 'words that must stay here', screenshot: false, allow_front_change: true });
    assert.equal(second.isError, true);
    assert.match(text(second), /^[a-z_]+: /);
    await d.close();
    const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : []));
    const captured = files(path.join(cdata, 'gate', 'capture')).filter(f => /-live-run\.jsonl$/.test(f)).flatMap(f => fs.readFileSync(f, 'utf8').trim().split('\n').map(l => JSON.parse(l)));
    seen('capture rows', captured.map(r => [r.kind, r.run, r.task, r.step]));
    assert.deepEqual(captured.map(r => [r.kind, r.run, r.task, r.step]), [['refused', 'live-run', 'task:live', 1], ['refused', 'live-run', 'task:live', 2]]);
    const written = [...files(path.join(cdata, 'gate')), ...files(toolHome)].map(f => fs.readFileSync(f, 'utf8')).join('\n');
    assert.ok(written.includes('act_not_allowed'));
    for (const t of ['a sentence that must stay here', 'words that must stay here']) assert.ok(!written.includes(t), t);
    const audit = fs.readFileSync(path.join(toolHome, 'desktop-actions.log'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(audit.map(r => [r.run, r.task_id, r.step, r.capture]), [['live-run', 'task:live', 1, 'on'], ['live-run', 'task:live', 2, 'on']]);
  });

  // ── the real core on a virtual X display (Linux read side), through the tool ──
  const XVFB = process.platform === 'linux' ? findTool('Xvfb', 'xorg-server-') : null;
  const XTERM = process.platform === 'linux' ? findTool('xterm', 'xterm-') : null;
  const XDOTOOL = process.platform === 'linux' ? findTool('xdotool', 'xdotool-') : null;
  if (!XVFB || !XTERM || !XDOTOOL) console.log('SKIP the X11 checks: Linux with Xvfb, xterm and xdotool is needed (they are NOT passed)');
  else {
    const home = tmp('x');
    let n = 180 + (process.pid % 50);
    while (fs.existsSync(`/tmp/.X11-unix/X${n}`) || fs.existsSync(`/tmp/.X${n}-lock`)) n++;
    const display = `:${n}`;
    children.push(spawn(XVFB, [display, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { env: { HOME: home }, stdio: 'ignore' }));
    for (let i = 0; i < 300 && !fs.existsSync(`/tmp/.X11-unix/X${n}`); i++) await sleep(50);
    await sleep(400);
    children.push(spawn(XTERM, ['-fn', 'fixed', '-T', 'live-window', '-geometry', '40x10+100+60', '-e', 'sleep', '600'], { env: { HOME: home, DISPLAY: display, PATH: '/usr/bin:/bin' }, stdio: 'ignore' }));
    const xdata = tmp('xcore');
    const xtoken = makeToken(xdata, 'agent', [...full, '--standing', 'act']);
    const { lines } = await serve(xdata, ['--act-allow', 'SomeOtherApp'], { DISPLAY: display });
    // the lever and the core's variables, as a user sets them
    Object.assign(process.env, { NEXUS_DESKTOP_CORE: '1', NEXUS_DESKTOP_CORE_DATA: xdata, NEXUS_DESKTOP_CORE_TOKEN_FILE: xtoken, DISPLAY: display, PATH: `${process.env.PATH}:${path.dirname(XDOTOOL)}` });
    delete process.env.NEXUS_DESKTOP_CORE_SOCKET;
    await sleep(800);

    await check('X11: handshake, window and state reads, screen capture, the pointer, and a refused act', async () => {
      assert.ok(lines.includes('platform x11'), lines.join(' / '));
      const toolHome = tmp('toolhome');
      const d = createDesktop({ mode: 'virtual', display, home: toolHome, sharedStopFile: path.join(toolHome, 'shared-stop'), guestDir: path.join(toolHome, 'guest'), failsafe: 'tl' });
      const b = d.backend;
      assert.equal(b.name, 'x11 native core');
      assert.deepEqual(await b.size(), { w: 1280, h: 800 });
      assert.deepEqual([b.client.hello.protocol, b.client.hello.platform.name, b.client.hello.platform.can_act], [1, 'x11', false]);
      seen('handshake', { protocol: b.client.hello.protocol, core: b.client.hello.core, platform: b.client.hello.platform.name, can_act: b.client.hello.platform.can_act, element_tree: b.client.hello.platform.capabilities?.tree });
      const st = await b.state();
      seen('windows', await b.windows());
      assert.deepEqual([st.app, st.window], ['XTerm', 'live-window']);
      assert.match(st.frontId, /^\d{4,}$/);
      assert.equal(await b.frontSig(), st.frontId);
      assert.deepEqual((await b.frontFrame()).slice(0, 2), [100, 60]);
      const top = (await b.windowStack())[0];
      assert.deepEqual([top.app, top.title, top.x, top.y], ['XTerm', 'live-window', 100, 60]);
      assert.deepEqual(pngSize(await b.capture(320, 200)), [320, 200]);
      assert.deepEqual(pngSize(await b.capture(50, 40, [100, 60, 200, 140])), [50, 40]);
      const text = (r) => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
      assert.ok(text(await d.handle({ action: 'windows' })).includes('live-window'));
      const shot = await d.handle({ action: 'screenshot' });
      assert.ok(!shot.isError, text(shot));
      assert.match(text(shot), /screenshot 1280×800 \(x11 native core\)/);
      const cursor = JSON.parse(text(await d.handle({ action: 'cursor_position' })));
      assert.ok(Number.isFinite(cursor.x) && Number.isFinite(cursor.y));
      const click = await d.handle({ action: 'left_click', coordinate: [200, 100] });
      seen('refused act', text(click).split('\n')[0]);
      assert.equal(click.isError, true);
      assert.match(text(click), /the desktop core refused click \(no_act_side\)/);
      assert.ok(text(click).startsWith('no_act_side: '), text(click));
      assert.equal((await fails(b.click({ x: 200, y: 100 }, 'left', 1))).code, 'no_act_side');
      assert.equal((await fails(b.focus('XTerm'))).code, 'no_act_side');
      await d.close();
    });
    await check('X11: a bad token is refused', async () => {
      const bad = path.join(xdata, 'bad.token');
      fs.writeFileSync(bad, `ncg1.cccccccccccc.${'d'.repeat(43)}\n`, { mode: 0o600 });
      const b = nativeCoreBackend([], { tokenFile: bad });
      const e = await fails(b.windows());
      seen('bad token', e.message);
      assert.equal(e.code, 'bad_token');
      await b.close();
    });
  }
} catch (e) { ok(false, `set-up: ${String(e?.message ?? e).slice(0, 600)}`); }
finally { await stopAll(); }
console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);

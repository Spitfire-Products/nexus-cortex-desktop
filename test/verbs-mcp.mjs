// test/verbs-mcp.mjs — the verbs through the REAL MCP stdio path, the path an agent uses: the BUILT server (dist/server.js) is spawned as a child with
// NEXUS_DESKTOP=real NEXUS_DESKTOP_VERBS=1 on a private X11 display (Xvfb, never any other display), a @modelcontextprotocol/sdk client calls the tools.
// What it proves that a direct handler call cannot: the zod object schema of a verb does not strip the desktop extensions (state_id, app) on their way to the handler.
//   scan, scan again, click with the FIRST scan's state_id -> refused "stale: ..." and nothing reaches the window; the current id is accepted;
//   the audit row of an acted call and of a refused one records BOTH state_id_given (what the caller passed; absent when none) and state_id (the current scan's);
//   `app` passes through (type with app naming another application is refused by the keys rule, with the refusal that names it).
//   The same through the command line: `nexus-desktop doctor --front` prints a read-only report (no titles) and exits 0.
//   rc5: the extensions are DECLARED in every tool's input schema (tools/list lists state_id on each addressed verb and app on each key verb) and an unknown state_id is stale.
//   Three modes (the same checks in each):
//     node test/verbs-mcp.mjs                    the built workspace server (dist/server.js) with the workspace's dependency tree
//     node test/verbs-mcp.mjs --fresh            `npm pack` of this package into a temp folder, `npm install --prefix <temp> <tarball>` (fresh dependency resolution: the versions a user gets), and the SAME
//                                                entry the field used, <temp>/node_modules/.bin/nexus-desktop. rc4 passed in the workspace and failed there: the newer SDK / zod drop keys a schema does not declare.
//     node test/verbs-mcp.mjs --bin <path>       any installed nexus-desktop entry (e.g. an older tarball's install: this is how the field failure is reproduced)
//   Everything is written under a temp folder (npm's cache too); nothing under the real home.
// Run: node test/verbs-mcp.mjs [--fresh | --bin <path>]   (after node build.mjs; Xvfb, xdotool, ImageMagick display on PATH)
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tempRoot } from './verbs-fake.mjs';
import { VERBS, ADDRESSED_VERBS, KEY_VERBS } from '../dist/verbs.js';

const onPath = b => (process.env.PATH ?? '').split(':').some(d => { try { fs.accessSync(path.join(d, b), fs.constants.X_OK); return true; } catch { return false; } });
if (!['Xvfb', 'xdotool', 'display'].every(onPath)) { console.log('SKIP verbs-mcp: Xvfb / xdotool / ImageMagick display not on PATH'); process.exit(0); }
const T = tempRoot('verbs-mcp');
const argv = process.argv.slice(2); const FRESH = argv.includes('--fresh'); const BIN_ARG = argv.includes('--bin') ? path.resolve(argv[argv.indexOf('--bin') + 1] ?? '') : '';
const MODE = FRESH ? 'fresh install' : BIN_ARG ? `installed entry ${BIN_ARG}` : 'workspace dist';
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DISPLAY = ':215'; const denv = { ...process.env, DISPLAY };
const xdo = (...a) => execFileSync('xdotool', a, { env: denv, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
const pkg = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkgVer = (dir, name) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', ...name.split('/'), 'package.json'), 'utf8')).version; } catch { return '?'; } };
console.log(`mode: ${MODE}`);
// the server entry the client spawns: [command, args, dir whose node_modules the server resolves its dependencies from]
let server = { command: process.execPath, args: [path.join(pkg, 'dist', 'server.js')], deps: path.resolve(pkg, '..', '..') };
if (FRESH) {
  const npmEnv = { ...process.env, npm_config_cache: T.mk('npm-cache'), npm_config_update_notifier: 'false', npm_config_audit: 'false', npm_config_fund: 'false' };   // npm's cache is a temp folder too
  const packDir = T.mk('pack'); const inst = T.mk('fresh-install');
  const pk = spawnSync('npm', ['pack', '--pack-destination', packDir], { cwd: pkg, env: npmEnv, encoding: 'utf8', timeout: 240_000 });
  const tgz = fs.readdirSync(packDir).find(f => f.endsWith('.tgz'));
  ok(pk.status === 0 && !!tgz, `npm pack -> ${tgz} (exit ${pk.status})`);
  const ins = spawnSync('npm', ['install', '--prefix', inst, '--no-audit', '--no-fund', path.join(packDir, tgz ?? 'missing.tgz')], { env: npmEnv, encoding: 'utf8', timeout: 400_000 });
  ok(ins.status === 0, `npm install --prefix <temp> <tarball> (exit ${ins.status}${ins.status ? ` ${String(ins.stderr).slice(0, 200)}` : ''})`);
  const bin = path.join(inst, 'node_modules', '.bin', 'nexus-desktop');
  ok(fs.existsSync(bin), 'the installed entry node_modules/.bin/nexus-desktop exists');
  server = { command: bin, args: [], deps: inst };
} else if (BIN_ARG) server = { command: BIN_ARG, args: [], deps: path.resolve(path.dirname(BIN_ARG), '..', '..') };
console.log(`server dependencies: @modelcontextprotocol/sdk ${pkgVer(server.deps, '@modelcontextprotocol/sdk')}, zod ${pkgVer(server.deps, 'zod')}  (the workspace's: sdk ${pkgVer(path.resolve(pkg, '..', '..'), '@modelcontextprotocol/sdk')}, zod ${pkgVer(path.resolve(pkg, '..', '..'), 'zod')})`);
const text = r => (r.content ?? []).filter(p => p.type === 'text').map(p => p.text).join('\n');

const xvfb = spawn('Xvfb', [DISPLAY, '-screen', '0', '1280x800x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
const spawned = []; let client = null;
const stop = () => { for (const p of [xvfb, ...spawned]) { try { p.kill(); } catch { /* gone */ } } };
process.on('exit', stop);
try {
  for (let i = 0; i < 60; i++) { try { xdo('getdisplaygeometry'); break; } catch { await sleep(150); } }
  ok(xdo('getdisplaygeometry') === '1280 800', `a private Xvfb ${DISPLAY} 1280x800 (the only display this test touches)`);
  if (onPath('fluxbox')) { spawned.push(spawn('fluxbox', [], { env: { ...denv, HOME: T.mk('fluxhome') }, stdio: 'ignore' })); await sleep(2500); }   // a window manager: the front window is a real notion (its own throw-away HOME)
  const win = name => { const p = spawn('display', ['-size', '300x200', '-geometry', '+50+50', '-title', name, 'xc:orange'], { env: denv, stdio: 'ignore' }); spawned.push(p); return p; };
  win('mcp-target');
  for (let i = 0; i < 60; i++) { try { if (xdo('search', '--onlyvisible', '--name', '^mcp-target$')) break; } catch { /* not yet */ } await sleep(100); }
  try { xdo('windowactivate', '--sync', xdo('search', '--onlyvisible', '--name', '^mcp-target$').split('\n')[0]); } catch { /* no window manager: the front window may be unreadable, the test says so */ } await sleep(500);
  const home = T.mk('home'); const guest = T.mk('guest');
  const env = { ...process.env, DISPLAY, NEXUS_DESKTOP: 'real', NEXUS_DESKTOP_VERBS: '1', NEXUS_BROWSER_HOME: home, NEXUS_DESKTOP_STOP_FILE: 'home', NEXUS_BROWSER_GUEST_DIR: guest, NEXUS_DESKTOP_MAX_NEW_WINDOWS_60S: '100', NEXUS_DESKTOP_MAX_NEW_WINDOWS_SESSION: '200' };
  client = new Client({ name: 'verbs-mcp-test', version: '1.0.0' }, { capabilities: {} });
  await client.connect(new StdioClientTransport({ command: server.command, args: server.args, env, cwd: T.mk('cwd'), stderr: 'ignore' }));
  const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); return { r, t: text(r) }; };
  const audit = () => fs.readFileSync(path.join(home, 'desktop-actions.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));

  // the schema the client sees: every extension is DECLARED (state_id on each addressed verb, app on each key verb) and every argument a verb declares is listed
  const tools = (await client.listTools()).tools; const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  const props = n => Object.keys(byName[n]?.inputSchema?.properties ?? {});
  const noState = [...ADDRESSED_VERBS].filter(v => !props(v).includes('state_id')); const noApp = [...KEY_VERBS].filter(v => !props(v).includes('app'));
  ok(noState.length === 0, `tools/list: state_id is in the input schema of every addressed verb (${[...ADDRESSED_VERBS].join(', ')})${noState.length ? ` — MISSING on ${noState}` : ''}`);
  ok(noApp.length === 0, `tools/list: app is in the input schema of every key verb (${[...KEY_VERBS].join(', ')})${noApp.length ? ` — MISSING on ${noApp}` : ''}`);
  const lost = VERBS.flatMap(v => Object.keys(v.args).filter(k => !props(v.name).includes(k)).map(k => `${v.name}.${k}`));
  ok(lost.length === 0, `tools/list: every argument a verb declares is in its input schema (${VERBS.length} verbs)${lost.length ? ` — MISSING ${lost}` : ''}`);
  ok(VERBS.every(v => byName[v.name]) && !!byName.desktop, 'tools/list: every verb is a tool next to desktop');
  const clickTool = byName.click; const typeTool = byName.type;
  ok(/state_id/.test(clickTool.description ?? '') && typeTool.inputSchema?.additionalProperties !== false, `tools/list: the descriptions still say the extensions (additionalProperties ${JSON.stringify(typeTool.inputSchema?.additionalProperties)})`);

  const scan = async () => { const x = await call('scan', { filter: { hasText: 'mcp-target' } }); return { ref: /^(e\d+) window "mcp-target"/m.exec(x.t)?.[1], sid: /— state (s\d+-[0-9a-f]{8})/.exec(x.t)?.[1], t: x.t }; };
  const first = await scan(); const second = await scan();
  ok(first.ref && first.sid && second.sid && first.sid !== second.sid, `scan twice: ${first.ref} state ${first.sid}, then state ${second.sid}`);
  // THE FIELD CASE: click with the id of the FIRST scan
  let before = audit().length;
  let x = await call('click', { selector: second.ref, state_id: first.sid });
  ok(x.r.isError === true && x.t === `click: stale: ${second.ref} was given with state ${first.sid}, the current scan is ${second.sid}; scan again`, `click with the FIRST scan's state_id through MCP: refused — ${x.t}`);
  const stale = audit().slice(before).filter(r => r.err_class === 'stale').at(-1);
  ok(stale && stale.state_id_given === first.sid && stale.state_id === second.sid && stale.ref === second.ref && stale.ok === false, `audit of the refusal: state_id_given ${stale?.state_id_given} (what the caller passed), state_id ${stale?.state_id} (the current scan)`);
  ok(!audit().slice(before).some(r => r.action === 'left_click' && r.ok), 'nothing was clicked: no left_click row after the refusal');
  // the current id is accepted, and the acted row carries both
  before = audit().length; x = await call('click', { selector: second.ref, state_id: second.sid });
  ok(!x.r.isError && /clicked e\d+ window/.test(x.t), `click with the CURRENT state_id: acted — ${x.t.split('\n')[0]}`);
  const acted = audit().slice(before).find(r => r.action === 'left_click');
  ok(acted && acted.state_id === second.sid && acted.state_id_given === second.sid && acted.ok === true, `audit of the acted click: state_id ${acted?.state_id}, state_id_given ${acted?.state_id_given}`);
  // no state_id given: the row has no state_id_given at all
  before = audit().length; x = await call('click', { selector: second.ref });
  const none = audit().slice(before).find(r => r.action === 'left_click');
  ok(!x.r.isError && none && none.state_id === second.sid && !('state_id_given' in none), 'audit of a click with no state_id: state_id is the current scan, state_id_given is absent');
  // other addressed verbs pass it too
  for (const [verb, args] of [['hover', {}], ['grab', {}], ['keypress', { key: 'a' }], ['type', { text: 'q' }]]) {
    x = await call(verb, { selector: second.ref, state_id: first.sid, ...args });
    ok(x.r.isError === true && /^[a-z]+: stale: /.test(x.t), `${verb} with the old state_id through MCP: refused as stale`);
  }
  // an id that NEVER existed is not the current one: refused as stale (click and hover), nothing sent
  for (const verb of ['click', 'hover']) {
    before = audit().length; x = await call(verb, { selector: second.ref, state_id: 's999-bogus' });
    const rowB = audit().slice(before).filter(r => r.err_class === 'stale').at(-1);
    ok(x.r.isError === true && x.t === `${verb}: stale: ${second.ref} was given with state s999-bogus, the current scan is ${second.sid}; scan again` && rowB?.state_id_given === 's999-bogus' && !audit().slice(before).some(r => r.ok && (r.action === 'left_click' || r.action === 'mouse_move')),
      `${verb} with state_id "s999-bogus" (never existed): refused as stale, nothing sent, audited with state_id_given — ${x.t.slice(0, 100)}`);
  }
  // app passes through: a key verb with no address that names another application is refused by the rule that reads it
  x = await call('keypress', { key: 'End', app: 'definitely-not-this' });
  ok(x.r.isError === true && /not "definitely-not-this" \(the application you named with app\)/.test(x.t), `app passes through MCP to the handler: ${x.t.slice(0, 150)}`);
  // app on EVERY key verb (no address): not matching = refused by the rule that reads it; matching = allowed (the caller named the application on purpose)
  const wsText = (await call('workspace')).t; const frontApp = /— front: (.+?)(?: — |\n|$)/.exec(wsText)?.[1];
  ok(!!frontApp, `workspace names the front application (${frontApp})`);
  const keyCalls = { type: { text: 'j' },   // not q: the ImageMagick fixture window quits on q
     keypress: { key: 'End' }, run_shortcut: { shortcut: 'ctrl+shift+F12' }, scroll: { direction: 'down' } };
  for (const [verb, args] of Object.entries(keyCalls)) {
    x = await call(verb, { ...args, app: 'definitely-not-this' });
    ok(x.r.isError === true && /not "definitely-not-this" \(the application you named with app\)/.test(x.t), `${verb} app not matching: refused by the app rule — ${x.t.slice(0, 110)}`);
    before = audit().length; x = await call(verb, { ...args, app: frontApp });
    ok(!x.r.isError && audit().slice(before).some(r => r.ok), `${verb} app "${frontApp}" matching, no address: allowed — ${x.t.split('\n')[0].slice(0, 90)}`);
  }
  // a bad type for the extension is refused, not swallowed
  const before2 = audit().length;
  x = await call('click', { selector: second.ref, state_id: 12 });
  ok(x.r.isError === true && /state_id/.test(x.t) && !audit().slice(before2).some(r => r.ok && r.action === 'left_click'), `a non-string state_id is refused (by the declared schema type or by the handler) and nothing is clicked: ${x.t.slice(0, 120)}`);

  // the command line: a read-only report, no titles
  const rep = spawnSync(server.command, [...server.args, 'doctor', '--front'], { env, encoding: 'utf8', timeout: 60_000 });
  ok(rep.status === 0 && /^nexus-desktop doctor --front/m.test(rep.stdout) && /front application/.test(rep.stdout) && /sameWindow\(front, look\)/.test(rep.stdout) && /windows of the front application in the stack: [1-9]/.test(rep.stdout) && /why the rule picked it:/.test(rep.stdout), `doctor --front prints the report and exits 0 (exit ${rep.status})`);
  ok(!rep.stdout.includes('mcp-target'), 'doctor --front prints no window title (the fixture title is nowhere in the output)');
  console.log(rep.stdout.split('\n').map(l => `  | ${l}`).join('\n'));
} finally { try { await client?.close(); } catch { /* gone */ } stop(); }
ok(T.inside(T.root), `everything this test wrote is under ${T.root}`);
console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);

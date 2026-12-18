// test/speed/micro.mjs — the per-call costs behind the settle: one cheap hash, a region hash, the front-window id, the old PNG signature, a screenshot capture, typing 40 characters.
//   node test/speed/micro.mjs [--dist ../../dist/desktop.js] [--display :126] [--n 30]      (private Xvfb 1920x1080; needs Xvfb, xdotool, xwd, ImageMagick import)
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const { x11Backend } = await import(pathToFileURL(path.resolve(arg('dist', path.join(here, '../../dist/desktop.js')))).href);
const disp = arg('display', ':126'), N = Number(arg('n', 30)), env = { ...process.env, DISPLAY: disp };
const xvfb = spawn('Xvfb', [disp, '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
for (let i = 0; i < 60; i++) { try { execFileSync('xdotool', ['getdisplaygeometry'], { env, stdio: 'ignore' }); break; } catch { await new Promise(r => setTimeout(r, 150)); } }
const b = x11Backend(disp, []);
const med = xs => { const v = [...xs].sort((a, c) => a - c); return Math.round(v[Math.floor(v.length / 2)] * 10) / 10; };
const time = async (name, f, n = N) => { await f(); const xs = []; for (let i = 0; i < n; i++) { const t = process.hrtime.bigint(); await f(); xs.push(Number(process.hrtime.bigint() - t) / 1e6); } console.log(`${name}: median ${med(xs)} ms`); return med(xs); };
const out = {};
out.hash_full = await time('hash (xwd, full 1920x1080)', () => b.hash());
out.hash_region = await time('hash (xwd, region 320x200)', () => b.hash([100, 100, 420, 300]));
out.front = await time('frontSig (xdotool getactivewindow)', () => b.frontSig());
out.legacy = await time('old signature: capture(64,40) PNG', () => b.capture(64, 40));
out.capture = await time('screenshot capture 1280x720 PNG', () => b.capture(1280, 720));
const same = await b.hash(); out.stable = (await b.hash()) === same;
console.log(`hash stable on a still screen: ${out.stable}`);
const txt = 'x'.repeat(40);
process.env.NEXUS_DESKTOP_X11_TYPE_PROBE = '0';
process.env.NEXUS_DESKTOP_X11_TYPE_DELAY_MS = '12'; out.type12 = await time('type 40 chars, 12 ms/char (the old default)', () => b.type(txt), 8);
process.env.NEXUS_DESKTOP_X11_TYPE_DELAY_MS = '2'; out.type2 = await time('type 40 chars, 2 ms/char (the new default)', () => b.type(txt), 8);
console.log(JSON.stringify(out)); xvfb.kill(); process.exit(0);

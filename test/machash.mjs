// test/machash.mjs — 0.14.0 rc5: the macOS settle hash asks `screencapture` for a TIFF first (field data, macOS 15.3.1: tiff was the cheapest and the only STABLE format; jpg, the old default, was the
// least stable and the slowest). Runs on Linux: macBackend().hash() is driven through a FAKE `screencapture` on PATH (a shell script that logs its arguments, refuses the formats listed in
// FAKE_SC_REFUSE and otherwise writes bytes that depend only on the format). What only a Mac can prove (that tiff is stable and that the adaptive settle then stops before its cap) is in the README.
// Run: node test/machash.mjs   (after npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { macBackend, macHashFormats, MAC_HASH_DEFAULT_FORMAT } from '../dist/desktop.js';

let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
if (process.platform === 'win32') { console.log('SKIP machash (needs a POSIX shell for the fake screencapture)'); process.exit(0); }
const md5 = (s) => createHash('md5').update(s).digest('hex');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── the chain, as a pure function ──
ok(MAC_HASH_DEFAULT_FORMAT === 'tiff', 'the default macOS hash format is tiff');
ok(same(macHashFormats(''), ['tiff', 'bmp', 'png', 'jpg']) && same(macHashFormats('   '), ['tiff', 'bmp', 'png', 'jpg']), 'a blank override is no override');
ok(same(macHashFormats('tiff'), ['tiff', 'bmp', 'png', 'jpg']), 'override = the default: no duplicate in the chain');
ok(same(macHashFormats('jpg'), ['jpg', 'tiff', 'bmp', 'png']), 'override jpg (the old default): jpg first, then tiff, bmp, png');
ok(same(macHashFormats('BMP'), ['bmp', 'tiff', 'png', 'jpg']) && same(macHashFormats(' Png '), ['png', 'tiff', 'bmp', 'jpg']), 'the override is case- and space-insensitive');
ok(same(macHashFormats('gif'), ['gif', 'tiff', 'bmp', 'png', 'jpg']), 'an unknown override is tried first and the whole default chain follows it');
{ const saved = process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT;
  try { delete process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT; ok(same(macHashFormats(), ['tiff', 'bmp', 'png', 'jpg']), 'macHashFormats() reads the environment: unset = the default chain');
    process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT = 'png'; ok(same(macHashFormats(), ['png', 'tiff', 'bmp', 'jpg']), 'macHashFormats() reads the environment: NEXUS_DESKTOP_MAC_HASH_FORMAT=png'); }
  finally { if (saved === undefined) delete process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT; else process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT = saved; } }

// ── macBackend().hash() against a fake screencapture on PATH ──
const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-sc-')); const log = path.join(bin, 'calls.log');
fs.writeFileSync(path.join(bin, 'screencapture'), [
  '#!/bin/sh', 'fmt=""; out=""; region="none"; main=0',
  'while [ $# -gt 0 ]; do case "$1" in -t) fmt="$2"; shift 2;; -R) region="$2"; shift 2;; -m) main=1; shift;; -x) shift;; *) out="$1"; shift;; esac; done',
  'echo "fmt=$fmt region=$region main=$main" >> "$FAKE_SC_LOG"',
  'case " $FAKE_SC_REFUSE " in *" $fmt "*) echo "screencapture: unsupported image format $fmt" >&2; exit 1;; esac',
  'printf "pixels-%s" "$fmt" > "$out"', ''].join('\n'), { mode: 0o755 });
const oldPath = process.env.PATH, oldFmt = process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT;
process.env.PATH = `${bin}${path.delimiter}${oldPath}`; process.env.FAKE_SC_LOG = log; delete process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT;
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
const fmts = () => calls().map((l) => /fmt=(\S+)/.exec(l)[1]);
const reset = (refuse = '') => { fs.rmSync(log, { force: true }); process.env.FAKE_SC_REFUSE = refuse; };
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(`nexus-desktop-${process.pid}-`));
try {
  const b = macBackend([], false, { mayPrompt: () => false, known: async () => true });
  const REGION = [10, 20, 300, 200];

  reset(); let h = await b.hash(REGION);
  ok(same(fmts(), ['tiff']) && h === md5('pixels-tiff'), `default: ONE screencapture call, asking for tiff, and the tiff bytes are what is hashed (${fmts().join(',')})`);
  ok(/region=10,20,290,180 /.test(calls()[0]), `the region is passed as x,y,width,height (${calls()[0]})`);
  const h2 = await b.hash(REGION); ok(h2 === h, 'identical bytes give an identical hash on a second call');

  reset(); await b.hash(null); ok(/region=none main=1/.test(calls()[0]) && same(fmts(), ['tiff']), `no region: the main display (-m), tiff (${calls()[0]})`);

  reset('tiff'); h = await b.hash(REGION);
  ok(same(fmts(), ['tiff', 'bmp']) && h === md5('pixels-bmp'), `tiff refused: falls back to bmp, which is what is hashed (${fmts().join(',')})`);
  reset('tiff bmp'); h = await b.hash(REGION);
  ok(same(fmts(), ['tiff', 'bmp', 'png']) && h === md5('pixels-png'), `tiff and bmp refused: png (${fmts().join(',')})`);
  reset('tiff bmp png'); h = await b.hash(REGION);
  ok(same(fmts(), ['tiff', 'bmp', 'png', 'jpg']) && h === md5('pixels-jpg'), `tiff, bmp and png refused: jpg is the last resort (${fmts().join(',')})`);
  reset('tiff bmp png jpg'); let err = null; try { await b.hash(REGION); } catch (e) { err = e; }
  ok(same(fmts(), ['tiff', 'bmp', 'png', 'jpg']) && err && /unsupported image format jpg/.test(err.message), `every format refused: the LAST error is thrown, nothing is hashed (${String(err?.message).slice(0, 80)})`);

  // the environment override still wins (and its own fallback still ends in the default chain)
  process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT = 'jpg'; reset(); h = await b.hash(REGION);
  ok(same(fmts(), ['jpg']) && h === md5('pixels-jpg'), `NEXUS_DESKTOP_MAC_HASH_FORMAT=jpg still asks for jpg first (${fmts().join(',')})`);
  process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT = 'png'; reset('png'); h = await b.hash(REGION);
  ok(same(fmts(), ['png', 'tiff']) && h === md5('pixels-tiff'), `override png refused: falls back to tiff, not to jpg (${fmts().join(',')})`);
  process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT = 'BMP'; reset(); h = await b.hash(REGION);
  ok(same(fmts(), ['bmp']) && h === md5('pixels-bmp'), 'the override is case-insensitive (BMP)');
  delete process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT;

  // the settle's region cap is untouched by the format change: a big region is cut to 640 x 400 points around the click
  reset(); await b.hash([0, 0, 2000, 1000], { maxPts: [640, 400], center: { x: 100, y: 100 } });
  ok(/region=0,0,640,400 /.test(calls()[0]) && same(fmts(), ['tiff']), `the settle region is still capped at 640x400 points (${calls()[0]})`);

  ok(leftovers().length === 0, `no temporary capture file is left behind (${leftovers().join(',') || 'none'})`);
} finally {
  process.env.PATH = oldPath; delete process.env.FAKE_SC_LOG; delete process.env.FAKE_SC_REFUSE;
  if (oldFmt === undefined) delete process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT; else process.env.NEXUS_DESKTOP_MAC_HASH_FORMAT = oldFmt;
  fs.rmSync(bin, { recursive: true, force: true });
}

// ── the docs say the same as the code ──
{ const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const row = readme.split('\n').find((l) => l.startsWith('| `NEXUS_DESKTOP_MAC_HASH_FORMAT`')) ?? '';
  ok(/\| tiff \/ 640 \/ 400 \|/.test(row), `README lever table: the macOS hash format default is tiff (${row.slice(0, 90)})`);
  ok(!/\| jpg \/ 640/.test(readme) && !/as a small JPEG/.test(readme), 'README: no line still says the default macOS hash format is jpg / a small JPEG');
  ok(/rc5: the macOS settle hash/.test(readme) && /\| tiff \| 98 ms \|/.test(readme) && /\| jpg[^|]*\| 123 ms \|[^|]*\| 4 distinct in 5 \|/.test(readme), 'README: the rc5 Changes entry and the measured table (tiff 98 ms ... jpg 123 ms, 4 distinct in 5) are there');
  ok(/NOT changed: macOS stays on `fixed`/.test(readme.replace(/\*/g, '')), 'README: the settle default on macOS is stated as unchanged (fixed)');
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')); ok(/test\/machash\.mjs/.test(pkg.scripts.test), 'package.json runs this test');
  const src = fs.readFileSync(new URL('../src/desktop.ts', import.meta.url), 'utf8'); ok(!/\?\? 'jpg'/.test(src) && !/small JPEG/.test(src), 'src/desktop.ts: no comment or default still says jpg'); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);

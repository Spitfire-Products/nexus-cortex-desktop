// test/speed/settle-sweep.mjs — how good is the settle? One table: for each settle configuration, how often the frame returned after a click is STILL the old state
// (a frame captured mid-transition), and how long the click took, across four kinds of screen:
//   static    the click changes nothing                      -> time only (a settle that waits for nothing should be fast)
//   delayed D the screen is silent, then repaints once D ms after the click (a slow handler / network call)
//   steps G   the screen changes in 5 steps G ms apart (a progress bar, a staged animation)
// "miss" = the returned frame does not show the FINAL state. The fixed 600 ms wait is the baseline every adaptive configuration is compared with.
//   node test/speed/settle-sweep.mjs [--dist ../../dist/desktop.js] [--reps 8] [--out file.json] [--configs fixed,adaptive,...]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { startFixture, GEOM, pixelAt } from './fixture.mjs';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home'; process.env.NEXUS_DESKTOP_MAX_REPEAT ??= '100000'; process.env.NEXUS_DESKTOP_MAX_REPEAT_SMALL ??= '100000';   // a benchmark repeats identical actions on purpose   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(arg('dist', path.join(here, '../../dist/desktop.js'))), REPS = Number(arg('reps', 8)), out = arg('out', '');
const { createDesktop } = await import(pathToFileURL(dist).href);
const CONFIGS = {
  fixed: { NEXUS_DESKTOP_SETTLE: 'fixed' },
  default: {},
  'q400': { NEXUS_DESKTOP_SETTLE_QUIET_MS: '400' },
  'q475': { NEXUS_DESKTOP_SETTLE_QUIET_MS: '475' },
  'q550': { NEXUS_DESKTOP_SETTLE_QUIET_MS: '550' },
  'quiet600-safe': { NEXUS_DESKTOP_SETTLE_QUIET_MS: '600' },
  'a-stable2-q300': { NEXUS_DESKTOP_SETTLE: 'adaptive' },
  'a-stable3-q300': { NEXUS_DESKTOP_SETTLE_STABLE_POLLS: '3' },
  'a-stable3-q300-min200': { NEXUS_DESKTOP_SETTLE_STABLE_POLLS: '3', NEXUS_DESKTOP_SETTLE_MIN_MS: '200' },
  'a-stable3-q400-min200': { NEXUS_DESKTOP_SETTLE_STABLE_POLLS: '3', NEXUS_DESKTOP_SETTLE_QUIET_MS: '400', NEXUS_DESKTOP_SETTLE_MIN_MS: '200' },
  'a-stable4-q400-min250': { NEXUS_DESKTOP_SETTLE_STABLE_POLLS: '4', NEXUS_DESKTOP_SETTLE_QUIET_MS: '400', NEXUS_DESKTOP_SETTLE_MIN_MS: '250' },
};
const names = arg('configs', Object.keys(CONFIGS).join(',')).split(',');
const DELAYS = arg('delays', '0,100,200,300,400,500').split(',').filter(Boolean).map(Number), GAPS = arg('gaps', '30,60,100,150').split(',').filter(Boolean).map(Number);
const SCEN = [{ k: 'static' }, ...DELAYS.map(d => ({ k: 'delayed', d })), ...GAPS.map(g => ({ k: 'steps', g }))];
const pct = (xs, p) => { const v = [...xs].sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(p * v.length))]; };
const fx = await startFixture({ display: arg('display', ':122') });
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-sweep-'));
const res = {};
for (const name of names) {
  const env = CONFIGS[name]; const saved = {}; for (const k of Object.keys(process.env)) if (k.startsWith('NEXUS_DESKTOP_SETTLE')) { saved[k] = process.env[k]; delete process.env[k]; }
  Object.assign(process.env, env); const d = createDesktop({ ...fx.desktopOptions, home });
  res[name] = {};
  for (const sc of SCEN) {
    const ms = [], miss = []; const key = sc.k === 'static' ? 'static' : sc.k === 'delayed' ? `delayed ${sc.d}` : `steps ${sc.g}`;
    for (let i = 0; i < REPS + 1; i++) {
      await fx.reset(); if (sc.k === 'delayed') fx.setDelay(sc.d); if (sc.k === 'steps') fx.setGap(sc.g);
      await new Promise(r => setTimeout(r, 200));
      const target = sc.k === 'static' ? [1000, 700] : sc.k === 'delayed' ? GEOM.go : GEOM.anim;
      const t = process.hrtime.bigint(); const r = await d.handle({ action: 'left_click', coordinate: target }); const dt = Number(process.hrtime.bigint() - t) / 1e6;
      const img = r.content.find(c => c.type === 'image'); if (i === 0) continue;
      ms.push(dt); if (sc.k !== 'static') miss.push(pixelAt(Buffer.from(img.data, 'base64'), ...GEOM.panelProbe) === GEOM.colorNew ? 0 : 1);
    }
    res[name][key] = { ms_median: Math.round(pct(ms, 0.5)), ms_p90: Math.round(pct(ms, 0.9)), ...(miss.length ? { miss: `${miss.reduce((a, b) => a + b, 0)}/${miss.length}` } : {}) };
  }
  for (const k of Object.keys(env)) delete process.env[k]; Object.assign(process.env, saved);
  console.log(name, JSON.stringify(res[name]));
}
const cols = Object.keys(res[names[0]]);
const table = [`| config | ${cols.join(' | ')} |`, `|---|${cols.map(() => '---').join('|')}|`, ...names.map(n => `| ${n} | ${cols.map(c => `${res[n][c].ms_median} ms${res[n][c].miss !== undefined ? ` (miss ${res[n][c].miss})` : ''}`).join(' | ')} |`)];
console.log(`\nreps ${REPS}; cell = median click+screenshot ms, and how many frames did NOT show the final state\n${table.join('\n')}`);
if (out) fs.writeFileSync(out, JSON.stringify({ dist, reps: REPS, results: res, table }, null, 1));
await fx.stop(); process.exit(0);

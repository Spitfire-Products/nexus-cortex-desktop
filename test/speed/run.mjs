// test/speed/run.mjs — the desktop speed benchmark: six tasks on the X11 fixture, each as (i) the single-call pixel loop a naive agent uses and (ii) the best batched script.
//   node test/speed/run.mjs [--dist ../../dist/desktop.js] [--flavor new|old] [--label 0.14.0] [--runs 20] [--tasks T1,T2,...] [--out result.json] [--display :121] [--delay 700]
// --dist points at the built desktop.js to measure (the scratch-extracted 0.13.0 tarball for the baseline); --flavor old = scripts that exist in 0.13.0 (no wait_until / wait_change / return).
// WALL CLOCK = the sum of the tool-call durations of the scripted agent (client wall time of d.handle(), in-process); model thinking time is not included. CALLS = model round trips.
// FRAMES = image parts returned. TOKENS = sum over images of ceil(w/28)*ceil(h/28) (the vision-token formula in .bench/tmp-smoke/desktop-speed/tables.md) + ceil(chars/4) for text.
// Every task is verified from the PRIMARY (what the fixture app received), not from a screenshot; ok_rate is the share of runs that passed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { startFixture, GEOM, pixelAt } from './fixture.mjs';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home'; process.env.NEXUS_DESKTOP_MAX_REPEAT ??= '100000'; process.env.NEXUS_DESKTOP_MAX_REPEAT_SMALL ??= '100000';   // a benchmark repeats identical actions on purpose   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(arg('dist', path.join(here, '../../dist/desktop.js')));
const flavor = arg('flavor', 'new'), label = arg('label', flavor === 'old' ? '0.13.0' : 'build'), RUNS = Number(arg('runs', 20)), display = arg('display', ':121'), delay = Number(arg('delay', 700));
const only = arg('tasks', 'T1,T2,T3,T4,T5,T6').split(','), out = arg('out', '');
const { createDesktop } = await import(pathToFileURL(dist).href);

const pct = (xs, p) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : null; };
const pngWH = b => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const TEXT200 = 'The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs. How vexingly quick daft zebras jump! Sphinx of black quartz, judge my vow. 0123456789 ABCDEFGHIJ'.repeat(2).slice(0, 200);

const fx = await startFixture({ display, delay });
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-speed-'));
const d = createDesktop({ ...fx.desktopOptions, home });
process.on('exit', () => { try { fx.stop(); } catch { /* gone */ } });

// a metering wrapper: one handle() = one model round trip
function meter() {
  const m = { ms: 0, calls: 0, frames: 0, tokens: 0, images: [] };
  m.call = async (args) => {
    const t = process.hrtime.bigint(); const r = await d.handle(args); m.ms += Number(process.hrtime.bigint() - t) / 1e6; m.calls++;
    for (const c of r.content ?? []) { if (c.type === 'image') { const b = Buffer.from(c.data, 'base64'); const { w, h } = pngWH(b); m.frames++; m.tokens += Math.ceil(w / 28) * Math.ceil(h / 28); m.images.push(b); } else if (c.type === 'text') m.tokens += Math.ceil(String(c.text).length / 4); }
    if (r.isError) throw new Error(`tool error in ${args.action}: ${String(r.content?.[0]?.text).slice(0, 200)}`);
    return r;
  };
  return m;
}
const click = ([x, y], extra = {}) => ({ action: 'left_click', coordinate: [x, y], ...extra });
const R = (r) => r.join(',');
const newF = flavor === 'new';

const tasks = {
  T1: { name: 'fill a 4-field dialog',
    async naive(m) { await m.call({ action: 'screenshot' }); const vals = ['Ada', 'Lovelace', 'ada@example.org', 'Paris'];
      for (let i = 0; i < 4; i++) { await m.call(click(GEOM.field[i])); await m.call({ action: 'type', text: vals[i] }); } await m.call(click(GEOM.ok)); },
    async batched(m) { const s = [`click ${R(GEOM.field[0])}`, 'type -- Ada', 'key Tab', 'type -- Lovelace', 'key Tab', 'type -- ada@example.org', 'key Tab', 'type -- Paris', 'key Return'];
      if (newF) s.push(`return region ${R(GEOM.dialogRegion)}`); else s.push(`zoom ${R(GEOM.dialogRegion)}`);
      await m.call({ action: 'run', script: s.join('\n'), ...(newF ? {} : { screenshot: false }) }); },
    verify: fx => { const c = fx.of('contact').at(-1); return !!c && JSON.stringify(c.fields) === JSON.stringify(['Ada', 'Lovelace', 'ada@example.org', 'Paris']); } },
  T2: { name: 'open + export through a file dialog',
    async naive(m) { await m.call({ action: 'key', text: 'ctrl+o' }); await m.call(click(GEOM.openList)); await m.call(click(GEOM.openButton)); await m.call({ action: 'key', text: 'ctrl+e' });
      await m.call(click(GEOM.saveField)); await m.call({ action: 'type', text: 'out.csv' }); await m.call(click(GEOM.saveButton)); await m.call({ action: 'screenshot' }); },
    async batched(m) { const s = newF
        ? ['key ctrl+o', 'wait_until window ^Open$ timeout=4000', 'type -- data.csv', 'key Return', 'wait_until window data.csv timeout=4000', 'key ctrl+e', 'wait_until window ^Save As$ timeout=4000', 'type -- out.csv', 'key Return', 'wait_until no_window ^Save As$ timeout=4000', 'return text']
        : ['key ctrl+o', 'wait_window \\tOpen\\t 4', 'type -- data.csv', 'key Return', 'wait_window data.csv 4', 'key ctrl+e', 'wait_window \\tSave As\\t 4', 'type -- out.csv', 'key Return', 'wait 1'];
      await m.call({ action: 'run', script: s.join('\n'), ...(newF ? {} : { screenshot: false }) }); },
    verify: fx => { const s = fx.of('save').at(-1); return !!s && s.name === 'out.csv' && s.from === 'data.csv'; } },
  T3: { name: 'menu path by name (File > Export > History)',
    async naive(m) { await m.call(click(GEOM.fileMenu)); await m.call(click(GEOM.exportItem)); await m.call(click(GEOM.historyItem)); },
    async batched(m) { await m.call({ action: 'run', script: ['key alt+f', 'key e', 'key h', ...(newF ? ['return none'] : [])].join('\n'), ...(newF ? {} : { screenshot: false }) }); },
    verify: fx => fx.of('menu').at(-1)?.path === 'File>Export>History' },
  T4: { name: '20 clicks',
    async naive(m) { for (let i = 0; i < 20; i++) await m.call(click(GEOM.button(i))); },
    async batched(m) { const s = Array.from({ length: 20 }, (_, i) => `click ${R(GEOM.button(i))}`); if (newF) s.push('return none');
      await m.call({ action: 'run', script: s.join('\n'), ...(newF ? {} : { screenshot: false }) }); },
    verify: fx => { const c = fx.of('click').map(e => e.n); return c.length === 20 && c.every((n, i) => n === i + 1); } },
  T5: { name: 'type 200 characters',
    async naive(m) { await m.call(click(GEOM.textarea)); await m.call({ action: 'type', text: TEXT200 }); },
    async batched(m) { const s = [`click ${R(GEOM.textarea)}`, `type -- ${TEXT200}`]; if (newF) s.push('return none');
      await m.call({ action: 'run', script: s.join('\n'), ...(newF ? {} : { screenshot: false }) }); },
    async verify(fx) { await sleep(300); const t = fx.of('typed').at(-1); return !!t && t.text === TEXT200; } },
  T6: { name: 'detect a screen change after a delayed repaint',
    async naive(m) { m.seen = false; await m.call(click(GEOM.go)); let k = 0;
      for (;;) { const img = m.images.at(-1); m.seen = pixelAt(img, ...GEOM.panelProbe) === GEOM.colorNew; if (m.seen || ++k > 5) break; await m.call({ action: 'screenshot' }); } },
    async batched(m) { m.seen = false;
      if (newF) await m.call({ action: 'run', script: [`click ${R(GEOM.go)}`, `wait_change region=${R(GEOM.panelRegion)} timeout=4000`, `return region ${R(GEOM.panelRegion)}`].join('\n') });
      else await m.call({ ...click(GEOM.go), settle_until_change: true, settle_ms: 4000 });
      const img = m.images.at(-1); const rel = newF ? [GEOM.panelProbe[0] - GEOM.panelRegion[0], GEOM.panelProbe[1] - GEOM.panelRegion[1]] : GEOM.panelProbe; m.seen = pixelAt(img, ...rel) === GEOM.colorNew; },
    verify: (fx, m) => !!m.seen },
};

const results = { label, flavor, dist, runs: RUNS, display, repaint_delay_ms: delay, node: process.version, started: new Date().toISOString(), tasks: {} };
for (const id of only) {
  const t = tasks[id]; if (!t) continue; const rec = { name: t.name };
  for (const mode of ['naive', 'batched']) {
    const wall = [], calls = [], frames = [], tokens = []; let okN = 0, errs = [];
    for (let i = 0; i < RUNS + 1; i++) {   // the first run is a warm-up and is not counted
      await fx.reset(); const m = meter();
      try { await t[mode](m); const ok = await t.verify(fx, m); if (i > 0) { wall.push(m.ms); calls.push(m.calls); frames.push(m.frames); tokens.push(m.tokens); if (ok) okN++; else errs.push(`run ${i}: verify failed (app saw: ${JSON.stringify(fx.state().events.filter(e => e.type !== 'ready').slice(-3)).slice(0, 220)})`); } }
      catch (e) { if (i > 0) errs.push(`run ${i}: ${String(e.message).slice(0, 160)}`); }
    }
    rec[mode] = { wall_ms_median: Math.round(pct(wall, 0.5) ?? -1), wall_ms_p90: Math.round(pct(wall, 0.9) ?? -1), calls: pct(calls, 0.5), frames: pct(frames, 0.5), tokens_est: pct(tokens, 0.5), ok_rate: `${okN}/${RUNS}`, ...(errs.length ? { errors: errs.slice(0, 4) } : {}), wall_ms_all: wall.map(Math.round) };
    console.log(`${label} ${id} ${mode}: median ${rec[mode].wall_ms_median} ms p90 ${rec[mode].wall_ms_p90} ms, ${rec[mode].calls} calls, ${rec[mode].frames} frames, ~${rec[mode].tokens_est} tokens, ok ${rec[mode].ok_rate}${errs.length ? ` (${errs[0]})` : ''}`);
  }
  results.tasks[id] = rec;
}
results.finished = new Date().toISOString();
const table = ['| task | variant | wall median ms | p90 ms | calls | frames | tokens (est) | verified |', '|---|---|---|---|---|---|---|---|'];
for (const [id, r] of Object.entries(results.tasks)) for (const mode of ['naive', 'batched']) { const x = r[mode]; table.push(`| ${id} ${r.name} | ${mode} | ${x.wall_ms_median} | ${x.wall_ms_p90} | ${x.calls} | ${x.frames} | ${x.tokens_est} | ${x.ok_rate} |`); }
console.log(`\n${label}\n${table.join('\n')}`);
if (out) { fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, JSON.stringify({ ...results, table }, null, 1)); console.log(`wrote ${out}`); }
await d.close?.(); await fx.stop(); process.exit(0);

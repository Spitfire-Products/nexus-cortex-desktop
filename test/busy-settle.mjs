// test/busy-settle.mjs — rc2: a desktop that is never globally still. A SECOND window elsewhere on the screen repaints every 100 ms; an action in the FIRST window must still settle (the
// settle hashes the front window's region, not the whole screen). Before = NEXUS_DESKTOP_SETTLE_ROI=0 (the rc1 whole-screen hash: it never converges and ends on the cap), after = the default,
// plus the fixed 600 ms wait for reference. Chromium x2 on a private Xvfb 1920x800.   Run: node test/busy-settle.mjs   (after npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDesktop } from '../dist/desktop.js';
import { startFixture, GEOM, findChromium } from './speed/fixture.mjs';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const onPath = b => (process.env.PATH ?? '').split(':').some(d => { try { fs.accessSync(path.join(d, b), fs.constants.X_OK); return true; } catch { return false; } });
if (!['Xvfb', 'xdotool', 'import'].every(onPath) || !findChromium()) { console.log('SKIP busy-settle (needs Xvfb, xdotool, ImageMagick, Chromium)'); process.exit(0); }
const med = xs => { const v = [...xs].sort((a, b) => a - b); return v[Math.floor(v.length / 2)]; };
const fx = await startFixture({ display: ':129', blinker: true });
const modes = { 'fixed 600 ms': { NEXUS_DESKTOP_SETTLE: 'fixed' }, 'adaptive, whole-screen hash (rc1)': { NEXUS_DESKTOP_SETTLE: 'adaptive', NEXUS_DESKTOP_SETTLE_ROI: '0' }, 'adaptive, region of the front window (rc2)': { NEXUS_DESKTOP_SETTLE: 'adaptive' } };
const actions = [['click a button', d => d.handle({ action: 'left_click', coordinate: GEOM.button(3) })],
  ['click the text area', d => d.handle({ action: 'left_click', coordinate: GEOM.textarea })],
  ['type 3 characters', d => d.handle({ action: 'type', text: 'abc', app: 'chrom' })],
  ['key Return', d => d.handle({ action: 'key', text: 'Return', app: 'chrom' })]];
const res = {};
try {
  for (const [mode, env] of Object.entries(modes)) {
    for (const k of Object.keys(process.env)) if (k.startsWith('NEXUS_DESKTOP_SETTLE')) delete process.env[k];
    Object.assign(process.env, env); const d = createDesktop({ ...fx.desktopOptions, home: fs.mkdtempSync(path.join(os.tmpdir(), 'busy-')) }); res[mode] = {};
    for (const [name, f] of actions) {
      const ms = [], outs = [];
      for (let i = 0; i < 4; i++) { if (name !== 'click the text area') { await fx.reset(); await new Promise(r => setTimeout(r, 150)); await d.handle({ action: 'left_click', coordinate: GEOM.textarea, screenshot: false }); }
        const t = Date.now(); const r = await f(d); ms.push(Date.now() - t); const m = /settle: (\w+)/.exec(r.content[0].text); outs.push(m ? m[1] : 'fixed'); if (r.isError) throw new Error(r.content[0].text); }
      res[mode][name] = { ms: med(ms), outs };
    }
  }
} finally { for (const k of Object.keys(process.env)) if (k.startsWith('NEXUS_DESKTOP_SETTLE')) delete process.env[k]; await fx.stop(); }
const names = actions.map(a => a[0]);
console.log(`\nmedian action + screenshot ms (4 runs; outcome words in brackets)\n| mode | ${names.join(' | ')} |\n|---|${names.map(() => '---').join('|')}|`);
for (const [mode, r] of Object.entries(res)) console.log(`| ${mode} | ${names.map(n => `${r[n].ms} [${[...new Set(r[n].outs)].join('/')}]`).join(' | ')} |`);
const rc1 = res['adaptive, whole-screen hash (rc1)'], rc2 = res['adaptive, region of the front window (rc2)'], fixed = res['fixed 600 ms'];
const capsRc1 = names.flatMap(n => rc1[n].outs).filter(o => o === 'cap').length, capsRc2 = names.flatMap(n => rc2[n].outs).filter(o => o === 'cap').length;
ok(capsRc1 >= 8, `the whole-screen hash is kept from converging by the busy second window (${capsRc1} of 16 actions ended on the cap)`);
ok(capsRc2 <= 2, `with the region of the front window at most 2 of 16 actions end on the cap (${capsRc2}; the whole-screen hash: ${capsRc1}; one cap in a run is a blinking caret under machine load)`);
ok(names.every(n => rc2[n].ms <= fixed[n].ms + 350), `every action costs no more than 350 ms over the fixed wait (a caret blinks in the region) (${names.map(n => `${n}: ${rc2[n].ms} vs ${fixed[n].ms}`).join('; ')})`);
ok(names.reduce((s, n) => s + rc2[n].ms, 0) < names.reduce((s, n) => s + rc1[n].ms, 0), `... and the total is lower than the whole-screen hash's (${names.map(n => `${rc1[n].ms}->${rc2[n].ms}`).join(', ')})`);
console.log(fail ? `\n${fail} FAILED` : '\nall passed'); process.exit(fail ? 1 : 0);

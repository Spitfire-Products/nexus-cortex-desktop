// test/settle-cost.mjs — rc6: WHY the adaptive settle was slower than the fixed 600 ms wait on macOS (field data, two Macs, 18 actions each: adaptive 1525-2496 ms vs fixed 1312-2259 ms on every action).
// The settle spends the hash cost on every poll, and the tool takes one hash BEFORE the action (the baseline) and one AFTER the screenshot (the verify). On X11 one hash is ~25 ms; on macOS one
// `screencapture -R` + md5 was 98-190 ms in the field. This test drives the REAL adaptiveSettle with a simulated clock in which every hash costs `cost` ms and adds the two extra hashes,
// to show the break-even: adaptive can beat the fixed 600 ms only when one hash costs well under ~40 ms. It is a model of the arithmetic, not a measurement: the measurements are the field numbers.
// Run: node test/settle-cost.mjs   (after npm run build)
import fs from 'node:fs';
import { adaptiveSettle, SETTLE_DEFAULTS, settleConfig, defaultSettleMode } from '../dist/settle.js';

let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const FIXED = 600;

/** One action as the tool does it in adaptive mode: baseline hash, [the action happens at t=0 of the poll loop], the settle, then the verify hash. `repaintAt` = when the screen changes (null = it does not). */
async function adaptiveAction(cost, repaintAt) {
  let t = 0, actionAt = Infinity; const io = { now: () => t, sleep: async (ms) => { t += ms; }, hash: async () => { t += cost; return t - actionAt >= repaintAt && repaintAt !== null ? 'after' : 'before'; } };
  const base = await io.hash(); const pre = t;   // the baseline hash, taken BEFORE the action
  actionAt = t; t = 0; actionAt = 0;               // the action happens now; the settle's own clock starts at 0
  const r = await adaptiveSettle(io, { baseline: base });
  await io.hash();   // the verify hash after the screenshot
  return { outcome: r.outcome, settleMs: r.ms, totalMs: pre + t, pre };
}
const SCEN = { 'nothing visible happens': null, 'the screen repaints after 60 ms': 60 };
const row = async (cost) => { const o = {}; for (const [n, at] of Object.entries(SCEN)) o[n] = await adaptiveAction(cost, at); return o; };

const x11 = await row(25), fast = await row(40), mac98 = await row(98), mac123 = await row(123), mac190 = await row(190);
for (const [name, r] of [['25 ms (X11)', x11], ['98 ms (macOS tiff, best field value)', mac98], ['123 ms (macOS jpg)', mac123], ['190 ms (macOS, first field run)', mac190]]) console.log(`  hash ${name}: ${Object.entries(r).map(([n, v]) => `${n}: ${v.outcome} ${Math.round(v.settleMs)} ms settle, ${Math.round(v.totalMs)} ms with baseline + verify hash`).join(' | ')}`);

ok(Object.values(x11).every(v => v.totalMs < FIXED) && Object.values(fast).every(v => v.totalMs < FIXED + 40), `a ~25 ms hash (X11): adaptive beats the fixed ${FIXED} ms even with the baseline and verify hashes (${Object.values(x11).map(v => Math.round(v.totalMs)).join(', ')} ms)`);
ok(Object.entries(mac98).every(([n, v]) => v.totalMs > FIXED), `a 98 ms hash (the BEST macOS value measured): adaptive costs MORE than ${FIXED} ms in both situations (${Object.values(mac98).map(v => Math.round(v.totalMs)).join(', ')} ms)`);
ok(Object.values(mac123).every(v => v.totalMs > FIXED + 100) && Object.values(mac190).every(v => v.totalMs > FIXED + 200), `123 ms and 190 ms hashes: more than ${FIXED} ms by 100 and 200 ms or more (${Object.values(mac123).map(v => Math.round(v.totalMs)).join(', ')} / ${Object.values(mac190).map(v => Math.round(v.totalMs)).join(', ')})`);
ok(mac190['the screen repaints after 60 ms'].outcome === 'cap' && mac98['nothing visible happens'].outcome === 'quiet', `with a 190 ms hash a repainting screen cannot read as stable before the cap (outcome ${mac190['the screen repaints after 60 ms'].outcome}); a quiet screen is detected (${mac98['nothing visible happens'].outcome})`);
// the break-even, found by search over the same model
{ let c = 5; while (c < 400) { const r = await row(c); if (!Object.values(r).every(v => v.totalMs < FIXED)) break; c += 5; }
  console.log(`  break-even: adaptive beats the fixed ${FIXED} ms (baseline + settle + verify hash, both situations) only while one hash costs less than about ${c} ms`);
  ok(c >= 20 && c <= 70, `the break-even hash cost is about ${c} ms: between X11 (~25 ms) and macOS (98-190 ms)`); }
ok(SETTLE_DEFAULTS.capMs === 600 && SETTLE_DEFAULTS.quietMs === 475 && SETTLE_DEFAULTS.stablePolls === 3, 'the model uses the real defaults (cap 600, quiet 475, 3 stable polls)');
ok(defaultSettleMode('darwin') === 'fixed' && defaultSettleMode('win32') === 'fixed' && defaultSettleMode('linux') === 'adaptive' && settleConfig({ NEXUS_DESKTOP_SETTLE: 'adaptive' }, 'darwin').mode === 'adaptive' && settleConfig({}, 'darwin').mode === 'fixed', 'the macOS default stays fixed; NEXUS_DESKTOP_SETTLE=adaptive opts in');
// the cursor: the macOS hash never draws it
{ const src = fs.readFileSync(new URL('../src/desktop.ts', import.meta.url), 'utf8'); const i = src.indexOf('async hash(region, opts) {', src.indexOf('macBackend')), j = src.indexOf('async frontFrame()', i);
  const body = src.slice(i, j).split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  ok(i > 0 && j > i && /'screencapture', \['-x', '-t', fmt, \.\.\.args, out\]/.test(body) && !/'-C'/.test(body), 'the macOS hash capture is `screencapture -x -t <fmt> -R ...` with no -C: the mouse cursor is NOT drawn into the hashed pixels'); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);

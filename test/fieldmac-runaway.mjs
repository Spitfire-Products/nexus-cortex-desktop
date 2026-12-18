// test/fieldmac-runaway.mjs — rc8: the Mac field check must respect the tool's own runaway guard (src/guards.ts), never work around it.
// Field (rc7, macOS 15.3.1): the check called focus_window before EVERY input action; the 16th identical call inside 60 s was refused ("the identical action focus_window was already sent 15 times in the last
// 60 s (limit 15)"), so the settle comparison and both `run` items never typed anything. rc8 READS the front window first (a depth-1 scan: not gated) and calls focus_window only when the scratch window
// is not in front. This test drives the REAL settle comparison loop of the check (test/field-mac-lib.mjs settleComparisonLoop) and the real RunawayGuard with the default limits against a fake desktop,
// counts focus_window calls and the repeats of every identical action, and asserts margin. It also proves a lost front window gets exactly one refocus per loss, and that a refocus that does not help refuses.
// Run: node test/fieldmac-runaway.mjs   (after npm run build)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RunawayGuard, GUARD_DEFAULTS, guardLimits, repeatKey, isSmallRepeat } from '../dist/guards.js';
import * as lib from './field-mac-lib.mjs';

let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const BASE = 'nx-field-check-4242.txt';
const sleep = async () => {};
// what src/desktop.ts answers BEFORE it reaches the runaway gate (its first `switch`): these are never counted
const NOT_GATED = /^(info|screenshot|zoom|shot|cursor_position|wait|windows|stats|scan|grab|cleanup|lease|ack_runaway)$/;

/** A fake desktop behind the REAL RunawayGuard (default limits, one fixed clock = the worst case: everything inside one 60 s window). front = the title of the TextEdit window in front. */
function desk({ limits = guardLimits({}), focusWorks = true, base = BASE } = {}) {
  const guard = new RunawayGuard({ limits, now: () => 1_000_000, file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fmr-')), 'runaway.json') });
  const w = { front: base, calls: [], gated: new Map(), refusals: [], typedInto: [], focusCalls: 0, inputN: 0, scans: 0 };
  const text = t => ({ content: [{ type: 'text', text: t }] });
  w.handle = async (a) => {
    w.calls.push(a.action);
    if (!NOT_GATED.test(a.action)) {
      const k = repeatKey(a); w.gated.set(k, (w.gated.get(k) ?? 0) + 1);
      const why = guard.gate(a, false);
      if (why) { w.refusals.push(why); return { isError: true, content: [{ type: 'text', text: why }] }; }
    }
    if (a.action === 'scan') { w.scans++; return text(`accessibility scan \u2014 TextEdit / ${JSON.stringify(w.front)} \u2014 2 elements in 4 ms`); }
    if (a.action === 'focus_window') { w.focusCalls++; if (focusWorks) w.front = base; return text('ok'); }
    if (a.action === 'screenshot') return text('screenshot 1280x800');
    if (a.action === 'key' || a.action === 'type' || a.action === 'run') {
      w.inputN++; w.typedInto.push(w.front); return text(`${a.action} ok \u2014 settle: stable (210 ms, screen unchanged, region 600x400)`);
    }
    return text('ok');
  };
  w.lose = (title = 'Untitled 21') => { w.front = title; };
  w.maxIdentical = () => Math.max(0, ...w.gated.values());
  return w;
}
const mkActor = (w, extra = {}) => lib.makeScratchActor({ handle: w.handle, base: BASE, sleep, ...extra });
const rounds = lib.SETTLE_VARIANTS.length * lib.SETTLE_ACTS.length * 3;

// ── A. the scratch window stays in front: a full settle comparison, 3 modes x 6 actions x 3 rounds ──
{ const w = desk(); const actor = mkActor(w);
  const settle = await lib.settleComparisonLoop({ setup: async () => {}, actor, now: (() => { let t = 0; return () => (t += 7); })() });
  const inputs = w.calls.filter(c => c === 'key' || c === 'type').length;
  ok(rounds === 54 && inputs === 54 && Object.keys(settle).length === 3, `the real settle loop sent ${inputs} input actions (3 modes x 6 actions x 3 rounds = ${rounds})`);
  console.log(`  simulated full run: focus_window calls = ${w.focusCalls}; front-window reads (scan, not gated) = ${w.scans}; input actions = ${inputs}; most repeats of one identical action = ${w.maxIdentical()} (limits: ${GUARD_DEFAULTS.repeat} normal, ${GUARD_DEFAULTS.repeatSmall} for single characters / navigation keys)`);
  ok(w.focusCalls === 0, `the scratch window stays in front: ZERO focus_window calls (limit 4 allowed; the guard refuses at ${GUARD_DEFAULTS.repeat + 1}) (got ${w.focusCalls})`);
  ok(w.refusals.length === 0, 'the runaway guard refused nothing');
  ok(w.typedInto.every(t => t === BASE), 'every input went into the scratch window');
  // every identical action vs ITS limit (small repeats: single characters and navigation keys get the higher limit)
  const worst = [...w.gated.entries()].map(([k, n]) => { const a = JSON.parse(k); const lim = isSmallRepeat(a) ? GUARD_DEFAULTS.repeatSmall : GUARD_DEFAULTS.repeat; return { id: `${a.action} ${a.text ?? ''}`.trim(), n, lim, margin: lim - n }; }).sort((x, y) => x.margin - y.margin);
  console.log(`  tightest margins: ${worst.slice(0, 4).map(x => `${x.id}: ${x.n} of ${x.lim}`).join('; ')}`);
  ok(worst.every(x => x.n <= 9) && worst.every(x => x.margin >= 5), `every identical action stays far below its limit: at most ${Math.max(...worst.map(x => x.n))} repeats, margin ${Math.min(...worst.map(x => x.margin))} or more (3 modes x 3 rounds = 9 at most, even with all modes inside one 60 s window)`);
  ok(w.scans >= rounds, 'the front window was READ before every input (scan is a read: never counted by the guard)'); }

// ── B. a window loses the front: exactly ONE refocus per loss ──
{ const w = desk(); const actor = mkActor(w);
  // lose the front right before the 10th and the 30th timed input is READ: do it in a wrapper around ensure()
  let timed = 0; const act = actor.act; const ensure = actor.ensure;
  const actor2 = { ...actor, ensure: async () => { timed++; if (timed === 10 || timed === 30) w.lose('Untitled 21'); return ensure(); }, act };
  await lib.settleComparisonLoop({ setup: async () => {}, actor: actor2 });
  ok(w.focusCalls === 2, `two losses of the front window = exactly 2 focus_window calls (got ${w.focusCalls})`);
  ok(w.typedInto.every(t => t === BASE) && w.refusals.length === 0, 'nothing was typed into the other window and the guard refused nothing'); }

// ── C. a refocus that does not help: refuse, nothing typed, capped per item ──
{ const w = desk({ focusWorks: false }); const actor = mkActor(w, { maxFocus: 3 }); w.lose('Untitled 21'); let err = null;
  try { await actor.act({ action: 'type', text: 'abc' }); } catch (e) { err = e; }
  ok(err instanceof lib.ScratchNotFront && /even after one focus_window/.test(err.message) && w.focusCalls === 1 && !w.calls.includes('type'), `focus_window did not bring it back: ONE call, then refused, nothing typed (${w.focusCalls} call, "${String(err?.message).slice(0, 70)}...")`);
  for (let i = 0; i < 5; i++) { try { await actor.act({ action: 'key', text: 'Right' }); } catch { /* refused */ } }
  ok(w.focusCalls === 3 && !w.calls.includes('key'), `the cap: at most 3 refocus attempts per item, then it refuses WITHOUT calling focus_window (${w.focusCalls} calls over 6 refused actions)`);
  actor.startItem(); try { await actor.act({ action: 'key', text: 'Right' }); } catch { /* refused */ }
  ok(w.focusCalls === 4, 'startItem() gives the next item its own allowance');
  ok(actor.stats().events.length === 4 && /Untitled 21/.test(actor.stats().events[0]), 'stats() reports every refocus and what was in front');
  const w2 = desk(); w2.lose('Untitled 21'); const a2 = mkActor(w2); await a2.act({ action: 'key', text: 'Left' }); ok(w2.focusCalls === 1 && w2.typedInto[0] === BASE, 'a lost front that focus_window repairs: one refocus, the key then goes to the scratch window'); }

// ── D. the rc7 behaviour would have tripped the guard (the test is sensitive) ──
{ const w = desk(); let refused = null; for (let i = 1; i <= 18 && !refused; i++) { const r = await w.handle({ action: 'focus_window', app: 'TextEdit', title: BASE, screenshot: false }); if (r.isError) refused = i; }
  ok(refused === 16 && /identical action focus_window was already sent 15 times in the last 60 s \(limit 15\)/.test(w.refusals[0]), `focus_window before every action is refused at the 16th call, as in the field (refused at call ${refused})`); }

// ── E. the other repeating actions of the check: cleanup (key cmd+w, focus_window, cmd+q ...) in a pathological run ──
{ // 12 extra windows with the SAME title (identical focus_window actions), every one closes with cmd+w; then a quit that needs a round per document
  const before = { rows: [], unreadable: [], procs: { ok: true, pids: [] } };
  const g = new RunawayGuard({ limits: guardLimits({}), now: () => 5_000_000, file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fmr-')), 'r.json') });
  const wins = Array.from({ length: 12 }, () => ({ app: 'TextEdit', title: 'Untitled' })); let pids = ['77']; let front = null; const counts = new Map(); let refused = 0;
  const handle = async a => {
    if (!NOT_GATED.test(a.action)) { const k = repeatKey(a); counts.set(k, (counts.get(k) ?? 0) + 1); const why = g.gate(a, false); if (why) { refused++; return { isError: true, content: [{ type: 'text', text: why }] }; } }
    const text = t => ({ content: [{ type: 'text', text: t }] });
    if (a.action === 'focus_window') { front = 'TextEdit'; return text('ok'); }
    if (a.action === 'scan') return text(`accessibility scan \u2014 TextEdit / "Untitled" \u2014 1 elements`);
    if (a.action === 'key' && front === 'TextEdit') { if (a.text === 'cmd+w') wins.shift(); if (a.text === 'cmd+q' && wins.length === 0) pids = []; }
    return text('ok');
  };
  const r = await lib.cleanupApp({ handle, readWindows: async () => wins.length ? wins.map(x => `${x.app}\t${x.title}\t1,1 2x2`).join('\n') : '(no windows \u2014 the Accessibility API answered for all 1 apps)', listProcs: () => ({ ok: true, pids: [...pids] }), sleep, app: 'TextEdit', before, startedByCheck: true });
  const worst = Math.max(...counts.values());
  ok(r.closed.length === 12 && r.quit.gone && refused === 0, `12 extra windows with one identical title: all closed, TextEdit quit, the guard refused nothing (closed ${r.closed.length}, refused ${refused})`);
  ok(worst <= 13 && worst < GUARD_DEFAULTS.repeat, `the cleanup's most repeated identical action ran ${worst} times in one 60 s window, below the limit of ${GUARD_DEFAULTS.repeat} (12 windows is the cleanup's own cap)`); }

// ── F. the source of the check does what the test assumes ──
{ const src = fs.readFileSync(new URL('./field-mac.mjs', import.meta.url), 'utf8'); const code = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
  ok(/settleComparisonLoop\(\{ variants, acts, setup:/.test(code) && !/focus_window.*await fronted/.test(code), 'field-mac.mjs runs the shared settleComparisonLoop (the loop this test drives)');
  ok(/makeScratchActor\(\{[^}]*sleep \}\)/.test(code) && /actor\.startItem\(\)/.test(code) && /focus_window calls \$\{fs0\.itemFocuses\}/.test(code), 'field-mac.mjs: starts each item\'s focus allowance and prints the front-window reads and focus_window calls of each item');
  const lsrc = fs.readFileSync(new URL('./field-mac-lib.mjs', import.meta.url), 'utf8');
  ok(!/NEXUS_DESKTOP_MAX_REPEAT/.test(src + lsrc.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')), 'no lever of the runaway guard is touched or raised by the check'); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);

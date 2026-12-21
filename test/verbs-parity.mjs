// test/verbs-parity.mjs — the NexusSense verb layer (src/verbs.ts): PARITY with the web verb set, and the behaviour of every verb on a stateful fake desktop.
// Part 1 reads test/fixtures/web-verb-schema.json (verb -> argument names, names only) and asserts, for every verb and every argument, that the desktop layer
// accepts it (and how: same / differs / ignored) or rejects it with a one-line reason. It prints the parity count.
// Part 2 runs every verb end to end on the fake desktop (Retina scale 2): scan -> click by address -> grab shows the change, type, paste, keypress, scroll, ...
// Part 3 is the MCP registration (off by default, on with the switch). Safety gates have their own file (verbs-gates.mjs).
// Run: node test/verbs-parity.mjs   (after npm run build)
import fs from 'node:fs';
import path from 'node:path';
import { createDesktop } from '../dist/desktop.js';
import { createDesktopMCP } from '../dist/index.js';
import { VERBS, VERB_BY_NAME, ADDRESSED_VERBS, KEY_VERBS, EXTENSION_ARGS, VERB_READS, TARGET_KEYS, declaredArgs, createVerbs, checkVerb, parityTable, verbStatus, webKeyToCombo, comboFromShortcut, wheelNotches, pickByText, fmtRow } from '../dist/verbs.js';
import { makeFake, tempRoot } from './verbs-fake.mjs';

const T = tempRoot('verbs-parity');
process.env.NEXUS_DESKTOP_STOP_FILE = 'home';                          // the per-home stop file (inside the temp root), never the per-user one
process.env.NEXUS_BROWSER_GUEST_DIR = T.mk('guest');
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const text = r => r.content.filter(p => p.type === 'text').map(p => p.text).join('\n');
const oneLine = s => !/\n/.test(s) && s.length > 5;
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/web-verb-schema.json', import.meta.url), 'utf8')).verbs;

// ── Part 1: parity ───────────────────────────────────────────────────────────────────────────────────────────────────────────
console.log('── parity with the web verb set ──');
const names = Object.keys(fixture);
ok(names.length === 20, `fixture lists 20 web verbs (${names.length})`);
ok(names.every(n => VERB_BY_NAME[n]) && VERBS.every(v => fixture[v.name]), 'every web verb exists here, and every verb here exists on the web (same names)');
const argCount = { used: 0, differs: 0, ignored: 0, refused: 0, missing: 0 };
for (const [verb, f] of Object.entries(fixture)) {
  const spec = VERB_BY_NAME[verb];
  const missing = f.args.filter(a => !(a in spec.args)); argCount.missing += missing.length;
  ok(missing.length === 0, `${verb}: every web argument (${f.args.join(', ')}) is known here${missing.length ? ` — MISSING ${missing}` : ''}`);
  const extra = Object.keys(spec.args).filter(a => !f.args.includes(a)); ok(extra.length === 0, `${verb}: no argument invented beyond the web set${extra.length ? ` — ${extra}` : ''}`);
  ok(JSON.stringify([...(f.required ?? [])].sort()) === JSON.stringify(Object.entries(spec.args).filter(([, a]) => a.required).map(([k]) => k).sort()) || spec.semantics === 'unsupported' && (f.required ?? []).every(r => r in spec.args), `${verb}: required arguments match the web ones (${(f.required ?? []).join(', ') || 'none'})`);
  for (const a of f.args) { const c = spec.args[a]?.cls; if (c) argCount[c]++; }
}
if (fixture.windowAction.enums) ok(JSON.stringify(fixture.windowAction.enums.action) === JSON.stringify(VERB_BY_NAME.windowAction.args.action.enum), 'windowAction: the action names are the web ones');
// ── the EXTENSIONS (rc5): declared in the schema, listed as extensions here, never part of the web set ──
{
  let nExt = 0;
  for (const v of VERBS) {
    const ext = Object.keys(EXTENSION_ARGS[v.name] ?? {}); nExt += ext.length;
    const want = [...(ADDRESSED_VERBS.has(v.name) ? ['state_id'] : []), ...(KEY_VERBS.has(v.name) ? ['app'] : []), ...('selector' in v.args && !('ref' in v.args) ? ['ref'] : [])];
    ok(JSON.stringify(ext) === JSON.stringify(want) && ext.every(k => !fixture[v.name].args.includes(k) && !(k in v.args)), `${v.name}: extensions [${ext.join(', ') || 'none'}] are exactly the documented ones and none is a web argument`);
    ok(JSON.stringify(Object.keys(declaredArgs(v.name)).sort()) === JSON.stringify([...fixture[v.name].args, ...ext].sort()), `${v.name}: the declared set is the web set plus the extensions`);
  }
  console.log(`EXTENSIONS: ${nExt} declared across ${VERBS.length} verbs (state_id on ${ADDRESSED_VERBS.size} addressed verbs, app on ${KEY_VERBS.size} key verbs, ref as an alias of selector where the web verb has only selector)`);
}
// ── THE HANDLER-READS TEST (rc5): every key a handler reads is declared in its schema; the per-verb list kept in verbs.ts matches what the SOURCE reads ──
{
  const src = fs.readFileSync(new URL('../src/verbs.ts', import.meta.url), 'utf8');
  const hStart = src.indexOf('const handlers: Record<string'); const hEnd = src.indexOf('async function grabRow', hStart);
  ok(hStart > 0 && hEnd > hStart, 'the handlers block of src/verbs.ts is found');
  const block = src.slice(hStart, hEnd); const starts = [...block.matchAll(/^    async (\w+)\(([^)]*)\) \{/gm)];
  ok(starts.length === VERBS.length && VERBS.every(v => starts.some(m => m[1] === v.name)), `the source has one handler per verb (${starts.length})`);
  const readsOf = (code, who) => new Set([...code.matchAll(/(?<![\w.])a\.(\w+)/g)].map(m => m[1]).concat([...code.matchAll(/(?<![\w.])a\[['"](\w+)['"]\]/g)].map(m => m[1])));
  const fnBody = (open, close) => { const i = src.indexOf(open); const j = src.indexOf(close, i); return src.slice(i, j); };
  const tRead = readsOf(fnBody('async function target(', 'async function afterWait('), 'target');
  ok([...tRead].every(k => [...TARGET_KEYS, 'text', 'state_id'].includes(k)) && fnBody('async function target(', 'async function afterWait(').includes("const has = (k: string) => k in declaredArgs(verb)"), `target(): reads only ${[...tRead].sort()} and only the ones the verb declares (has())`);
  const kRead = readsOf(fnBody('async function keysGate(', '// ── the verbs'), 'keysGate'); ok([...kRead].join() === 'app', `keysGate(): reads only app (${[...kRead]})`);
  const callBody = fnBody('async function call(name', 'return { call, check'); ok([...readsOf(callBody.replace(/args\??\./g, 'a.'))].every(k => k === 'state_id' || ['ref', 'selector'].includes(k)), 'call(): reads only state_id (and ref / selector for the refusal text)');
  let bad = 0; let checked = 0;
  for (let i = 0; i < starts.length; i++) {
    const name = starts[i][1]; const code = block.slice(starts[i].index, i + 1 < starts.length ? starts[i + 1].index : undefined);
    const own = readsOf(code.slice(code.indexOf('{') + 1), name); const dec = declaredArgs(name);
    for (const m of code.matchAll(/target\('(\w+)', a(, true)?\)/g)) { for (const k of TARGET_KEYS) if (k in dec) own.add(k); if (m[2] && 'text' in dec) own.add('text'); own.add('state_id'); }
    for (const m of code.matchAll(/keysGate\('(\w+)', a,/g)) own.add('app');
    if (ADDRESSED_VERBS.has(name)) own.add('state_id');
    const c2 = code.slice(code.indexOf('{') + 1); const stray = [...c2.matchAll(/[(,]\s*a\s*[,)]/g)].filter(m => !/(?:target|keysGate)\([^)]*$/.test(c2.slice(Math.max(0, m.index - 40), m.index + 1)));
    const reads = [...own].sort(); const kept = [...(VERB_READS[name] ?? [])].sort(); const undeclared = reads.filter(k => !(k in dec));
    checked += reads.length;
    if (undeclared.length || JSON.stringify(reads) !== JSON.stringify(kept) || stray.length) { bad++; ok(false, `${name}: reads [${reads}], VERB_READS [${kept}], undeclared [${undeclared}], whole-object uses ${stray.length}`); }
  }
  ok(bad === 0, `every handler reads only declared keys, and VERB_READS equals what the source reads (${checked} reads over ${starts.length} handlers)`);
  ok(VERBS.every(v => (VERB_READS[v.name] ?? []).every(k => k in declaredArgs(v.name))), 'VERB_READS: every key is declared for its verb (web set or extension)');
  // the paste alias: ref is declared as an extension on paste (the web paste has selector only) and reaches the target resolver
  ok('ref' in declaredArgs('paste') && !('ref' in VERB_BY_NAME.paste.args) && !('x' in declaredArgs('keypress')), 'paste.ref is an extension alias; keypress.x / y are not declared, so are not read');
}
// every argument, called: accepted (check ok) or rejected with ONE line
const SAMPLE = { string: 'x', number: 5, boolean: true, object: {}, array: [], any: [] };
let accepted = 0, rejected = 0;
for (const [verb, f] of Object.entries(fixture)) {
  const spec = VERB_BY_NAME[verb];
  for (const a of f.args) {
    const as = spec.args[a]; const val = as.enum ? as.enum[0] : as.t === 'string' && (a === 'selector' || a === 'ref') ? 'e1' : as.t === 'string' && a === 'tool' ? 'workspace' : SAMPLE[as.t];
    const base = Object.fromEntries((f.required ?? []).map(r => [r, VERB_BY_NAME[verb].args[r].enum ? VERB_BY_NAME[verb].args[r].enum[0] : r === 'tool' ? 'workspace' : SAMPLE[spec.args[r].t]]));
    if (verb === 'click' || verb === 'hover') base.x = 1, base.y = 1;
    const c = checkVerb(verb, { ...base, [a]: val });
    if (c.ok) accepted++; else { rejected++; ok(oneLine(c.reason) , `${verb}.${a}: rejected with a one-line reason — ${c.reason}`); }
  }
}
console.log(`argument calls: ${accepted} accepted, ${rejected} rejected with a reason`);
const table = parityTable();
const count = { supported: 0, 'supported with difference': 0, 'not supported': 0 }; for (const r of table) count[r.status]++;
console.log(`PARITY COUNT (verbs): accepted ${count.supported}, accepted-with-difference ${count['supported with difference']}, not supported ${count['not supported']}  (of ${table.length})`);
console.log(`PARITY COUNT (web arguments): used as on the web ${argCount.used}, used with a difference ${argCount.differs}, accepted and ignored with a note ${argCount.ignored}, refused with a reason ${argCount.refused}, unknown ${argCount.missing}`);
ok(count['not supported'] === 1 && verbStatus(VERB_BY_NAME.select) === 'not supported', 'exactly one verb is not supported: select (the slice leaves it out)');
ok(count.supported + count['supported with difference'] + count['not supported'] === 20 && argCount.missing === 0, 'every one of the 20 verbs and every argument is classified');

// refusals: one line each, never a throw
{
  const f = makeFake(); const h = T.mk('h-refuse'); const d = createDesktop({ mode: 'real', home: h, backend: f.backend, maxWidth: 1280, failsafe: 'off' }); const V = createVerbs(d, { home: h });
  const cases = [
    ['select', { selector: 'e1', value: 'a' }, /not available on the desktop yet/], ['click', { selector: '#submit' }, /CSS selector has no meaning/], ['click', { ref: '#x' }, /not an address/],
    ['scan', { filter: { className: 'btn' } }, /web-page attribute/], ['scan', { filter: { id: 'x' } }, /web-page attribute/], ['wait_for', { selector: '.done' }, /CSS/], ['click', { selector: 'e1', waitFor: { selectorAppear: '.x' } }, /CSS/],
    ['get_content', { format: 'html' }, /html is not available/], ['windowAction', { action: 'tile' }, /not available on macOS yet/], ['windowAction', { action: 'createPage' }, /not applicable on a desktop/],
    ['windowAction', { action: 'focus' }, /needs windowId/], ['click', {}, /needs a target/], ['type', {}, /needs text/], ['scroll', { direction: 'sideways' }, /one of/], ['keypress', { key: 'a', modifiers: ['hyper'] }, /unknown modifier/],
    ['dispatch', { tool: 'nope' }, /not a desktop verb/], ['dispatch', { tool: 'dispatch' }, /cannot call itself/], ['nothing', {}, /unknown verb/], ['click', { x: 3 }, /go together/],
  ];
  for (const [v, a, re] of cases) { const r = await V.call(v, a); const t = text(r); ok(r.isError === true && re.test(t) && oneLine(t), `${v} ${JSON.stringify(a).slice(0, 50)} -> ${t.slice(0, 110)}`); }
  const linux = makeFake({ name: 'x11 :1' }); const dl = createDesktop({ mode: 'virtual', home: T.mk('h-linux'), backend: linux.backend, maxWidth: 1280 }); const Vl = createVerbs(dl, {});
  const w = await Vl.call('windowAction', { action: 'move', windowId: '1' }); ok(w.isError && /not available on Linux X11 yet/.test(text(w)), `windowAction move on X11 -> ${text(w)}`);
  const p = await Vl.call('paste', { text: 'hello' }); ok(p.isError && /not available on Linux X11 yet/.test(text(p)) && /use type/.test(text(p)), `paste on X11 says why and what to use -> ${text(p)}`);
  const ig = await V.call('workspace', { _forceRefresh: true, pageId: 2 }); ok(!ig.isError && /ignored: the windows are always read fresh/.test(text(ig)) && /pageId ignored/.test(text(ig)), 'accepted-and-ignored arguments are said in a note, not dropped silently');
  const unk = await V.call('workspace', { bogus: 1 }); ok(!unk.isError && /argument "bogus" is not a workspace argument on the desktop and was ignored/.test(text(unk)), 'an unknown argument is reported');
}
// pure helpers
ok(webKeyToCombo('Enter', []) === 'Return' && webKeyToCombo('ArrowDown', ['shift']) === 'shift+Down' && webKeyToCombo('a', ['ctrl', 'meta']) === 'ctrl+cmd+a' && webKeyToCombo('Escape', { ctrl: true, alt: false }) === 'ctrl+Escape' && webKeyToCombo('F5', []) === 'F5' && webKeyToCombo('PageDown', []) === 'Page_Down', 'web key names map to desktop combos');
ok(webKeyToCombo('Delete', [], true) === 'forwarddelete' && webKeyToCombo('Delete', []) === 'Delete', 'Delete is the forward delete on macOS');
ok(comboFromShortcut('Ctrl+Shift+M') === 'ctrl+shift+M' && wheelNotches(300) === 3 && wheelNotches(50) === 1 && wheelNotches(99999) === 30 && wheelNotches(undefined) === 3, 'shortcut combos and wheel notches');
{ const rows = [{ ref: 'e1', role: 'Button', name: 'Save as...', cx: 1, cy: 1, w: 1, h: 1, interactive: true }, { ref: 'e2', role: 'Button', name: 'Save', cx: 1, cy: 1, w: 1, h: 1, interactive: true }, { ref: 'e3', role: 'StaticText', name: 'Save the date now', cx: 1, cy: 1, w: 1, h: 1 }];
  ok(pickByText(rows, 'save').ref === 'e2' && pickByText(rows, 'the date').ref === 'e3' && pickByText(rows, 'zzz') === null, 'text lookup: exact first, then shortest containing'); }
ok(fmtRow({ ref: 'e4', role: 'TextField', name: 'Name', value: 'x', cx: 10, cy: 20, w: 30, h: 8, focused: true }) === 'e4 TextField "Name" @10,20 30x8 value="x" (focused)', 'a scan row is one short line');

// ── Part 2: every verb on the fake desktop (scale 2) ─────────────────────────────────────────────────────────────────────────
console.log('── every verb on a fake desktop ──');
{
  const f = makeFake({ name: 'macos fake', scale: 2 }); const h = T.mk('h-fake'); const d = createDesktop({ mode: 'real', home: h, backend: f.backend, maxWidth: 1280, failsafe: 'off' });
  const V = createVerbs(d, { home: h }); const call = async (v, a) => { const r = await V.call(v, a); return { r, t: text(r) }; };
  let x = await call('workspace', {});
  ok(!x.r.isError && /screen 1280x800/.test(x.t) && /front: Notes/.test(x.t) && !x.r.content.some(p => p.type === 'image'), `workspace: text, no image — ${x.t.split('\n')[0].slice(0, 100)}`);
  const wins = JSON.parse(/windows \(\d+\): (\[.*\])/.exec(x.t)[1]);
  ok(wins.length === 2 && wins[0].id === 'Notes::Notes — idle' && wins[0].focused === true && JSON.stringify(wins[0].at) === '[200,100]' && JSON.stringify(wins[0].size) === '[800,500]', 'workspace: windows in SCREENSHOT pixels (Retina halved), focused flagged, an id per window');
  x = await call('scan', {});
  ok(!x.r.isError && /^scan Notes/.test(x.t) && /e1 TextField "Name" @\d+,\d+ \d+x\d+/.test(x.t) && /e2 Button "Save"/.test(x.t) && !/Cancel/.test(x.t), `scan: rows with addresses, zero-size elements hidden — ${x.t.split('\n').length - 1} rows`);
  ok(!/hunter2/.test(x.t) && /\(hidden: secure field\)/.test(x.t), 'scan: a secure field\'s value is never returned');
  ok(/@(\d+),(\d+)/.exec(/e2 .*/.exec(x.t)[0]).slice(1).join() === `${200 + 40 + 60},${100 + 120 + 16}`, 'scan: centre of Save is (300,236) in screenshot pixels (screen units / 2)');
  x = await call('scan', { filter: { isInteractive: true }, limit: 2 }); ok(/\+\d+ more/.test(x.t) && x.t.split('\n').length === 4, `scan: a cap with "N more" — ${x.t.split('\n').slice(-1)}`);
  x = await call('scan', { filter: { hasText: 'save' } }); ok(/e2 Button "Save"/.test(x.t) && !/e1 /.test(x.t) && /1 match/.test(x.t), 'scan: filter.hasText');
  x = await call('scan', { filter: { tagName: 'button' }, includeOffscreen: true }); ok(/e2 /.test(x.t) && /e6 Button "Cancel"/.test(x.t) && /\(disabled\)/.test(x.t), 'scan: filter.tagName is the role; includeOffscreen lists zero-size elements');
  x = await call('scan', { snapshot: { countOnly: true } }); ok(!x.r.isError && JSON.parse(x.t).total === 6 && JSON.parse(x.t).matching === 5 && JSON.parse(x.t).buttons === 1 && JSON.parse(x.t).interactive === 4, `scan: snapshot.countOnly -> ${x.t}`);
  x = await call('scan', { region: { x: 0, y: 0, width: 200, height: 200 } }); ok(/0 match/.test(x.t), 'scan: region filters by centre');
  x = await call('snapshot', {}); ok(/^snapshot Notes/.test(x.t) && /^e1 TextField "Name"$/m.test(x.t), 'snapshot: the same rows, shortest form');
  // scan -> click by address -> grab shows the change
  await call('scan', {}); const typed0 = f.st.typed.length;
  x = await call('click', { selector: 'e1' }); ok(!x.r.isError && /clicked e1 TextField "Name" at \[\d+,\d+\]/.test(x.t) && f.st.focus === 'name', `click by address (selector form) focuses the field — ${x.t}`);
  ok(JSON.stringify([f.st.clicks.at(-1).x, f.st.clicks.at(-1).y]) === JSON.stringify([(200 + 40 + 150) * 2, (100 + 60 + 15) * 2]), 'click: the point sent to the backend is in SCREEN units (x2)');
  x = await call('type', { text: 'Ada' }); ok(!x.r.isError && f.st.name === 'Ada' && /typed 3 chars/.test(x.t), `type into the focused field — ${x.t}`);
  x = await call('grab', { selector: 'e1' }); ok(!x.r.isError && JSON.parse(x.t).value === 'Ada' && x.t.length < 200, `grab reads the typed value back (${x.t.length} chars): ${x.t}`);
  x = await call('click', { ref: 'e2' }); ok(/clicked e2 Button "Save"/.test(x.t) && f.st.saved === 1, 'click by ref (web snapshot form)');
  x = await call('grab', { selector: 'e1', detail: 'quick' }); ok(JSON.parse(x.t).value === 'Ada', 'grab quick = name and value');
  x = await call('scan', { filter: { hasText: 'saved' } }); ok(/e5 StaticText/.test(x.t) && /saved Ada/.test(x.t), 'scan finds the status text the click changed');
  await call('scan', {}); x = await call('grab', { x: 300, y: 236 }); ok(JSON.parse(x.t).name === 'Save' && JSON.parse(x.t).ref === 'e2', `grab by point picks the smallest scanned element containing it — ${x.t}`);
  x = await call('grab', { selector: 'e4' }); ok(JSON.parse(x.t).value === '(hidden: secure field)' && !/hunter2/.test(x.t), 'grab: a secure field is hidden');
  // type with an address (clicks first), clear, pressEnter
  await call('scan', {}); x = await call('type', { selector: 'e1', text: 'Grace', clear: true, pressEnter: true });
  ok(!x.r.isError && f.st.name === 'Grace' && f.st.keys.includes('cmd+a') && f.st.keys.includes('Return') && /into e1/.test(x.t), `type {selector, clear, pressEnter}: clicked, select-all (cmd+a on macOS), typed, Return — ${x.t}`);
  x = await call('click', { text: 'Remember' }); ok(!x.r.isError && f.st.checked === true && /clicked e3 CheckBox/.test(x.t), `click by text: ${x.t}`);
  x = await call('click', { text: 'no such thing' }); ok(x.r.isError && /no element with the text/.test(x.t), 'click by text: a clear refusal when nothing matches');
  x = await call('click', { x: 300, y: 236, button: 'right' }); ok(f.st.clicks.at(-1).button === 'right', 'click: right button');
  x = await call('click', { x: 301, y: 236, clickCount: 2 }); ok(f.st.clicks.at(-1).count === 2, 'click: clickCount 2');
  x = await call('paste', { selector: 'e1', text: 'pasted', pressEnter: false }); ok(!x.r.isError && f.st.typed.at(-1).via === 'paste', 'paste: type via the clipboard path');
  x = await call('keypress', { key: 'a', modifiers: ['meta'] }); ok(!x.r.isError && f.st.keys.at(-1) === 'cmd+a', `keypress {a, meta} = cmd+a on macOS — ${x.t}`);
  x = await call('keypress', { key: 'Enter', selector: 'e1' }); ok(f.st.keys.at(-1) === 'Return' && /entered/.test(f.st.status), 'keypress {Enter, selector}: clicks the element, then the key');
  x = await call('scroll', { direction: 'down', amount: 500 }); ok(!x.r.isError && f.st.scrolls.at(-1).n === 5 && f.st.scrolls.at(-1).dir === 'down' && f.st.scrolls.at(-1).x === (200 + 400) * 2, `scroll: 500 px = 5 notches at the centre of the front window — ${x.t}`);
  x = await call('scroll', { direction: 'up', selector: 'e1' }); ok(f.st.scrolls.at(-1).n === 3, 'scroll at an address, default 300 px = 3 notches');
  x = await call('hover', { selector: 'e2' }); ok(!x.r.isError && /hovering e2/.test(x.t), 'hover by address');
  x = await call('screenshot', {}); ok(!x.r.isError && x.r.content.filter(p => p.type === 'image').length === 1, 'screenshot: the ONLY verb that returns an image');
  x = await call('screenshot', { selector: 'e2', width: 60 }); ok(!x.r.isError && x.r.content.some(p => p.type === 'image') && /shot 60\u00d7\d+ of \[/.test(x.t), `screenshot of one element, scaled — ${x.t}`);
  x = await call('get_content', {}); ok(!x.r.isError && /Remember me/.test(x.t) && /saved|entered/.test(x.t) && !/hunter2/.test(x.t), `get_content: the window's text, secure value never — ${x.t.split('\n').length} lines`);
  x = await call('wait_for', { text: 'Remember', timeout: 2000 }); ok(!x.r.isError && /found after/.test(x.t), `wait_for text present — ${x.t}`);
  x = await call('wait_for', { text: 'never appears', timeout: 300 }); ok(x.r.isError && /timed out/.test(x.t), `wait_for times out with an error — ${x.t}`);
  x = await call('wait_for', { timeout: 100 }); ok(!x.r.isError && /waited/.test(x.t), 'wait_for with nothing = a plain delay');
  x = await call('list_shortcuts', { query: 'save' }); ok(!x.r.isError && /"id":"save"/.test(x.t) && /cmd\+s/.test(x.t), `list_shortcuts: the catalogue, filtered — ${x.t.slice(0, 80)}`);
  x = await call('run_shortcut', { id: 'select_all' }); ok(!x.r.isError && f.st.keys.at(-1) === 'cmd+a', `run_shortcut by id -> ${f.st.keys.at(-1)}`);
  x = await call('run_shortcut', { shortcut: 'Ctrl+Shift+M', repeat: 2 }); ok(f.st.keys.slice(-2).join() === 'ctrl+shift+M,ctrl+shift+M', 'run_shortcut by combo, repeat 2');
  x = await call('windowAction', { action: 'focus', windowId: 'Finder::Docs' }); ok(!x.r.isError && f.st.front === 'Finder', `windowAction focus by the id workspace shows — ${x.t}`);
  x = await call('execute', { command: 'Notes' }); ok(!x.r.isError && f.st.front === 'Notes' && /focused/.test(x.t), `execute: an open application is focused, not launched — ${x.t}`);
  x = await call('execute', { command: 'Finder | Notes' }); ok(!x.r.isError && x.t.split('\n').length === 2, 'execute: chained with |');
  x = await call('execute', { command: 'Calculator' }); ok(x.r.isError && /allow-list/.test(x.t), `execute: a program outside the allow-list is refused — ${x.t.slice(0, 90)}`);
  x = await call('searchTools', {}); ok(!x.r.isError && x.t.split('\n').length === 20 && /select — NOT AVAILABLE/.test(x.t), 'searchTools: lists the 20 verbs and flags select');
  x = await call('searchTools', { detail: 'schema', query: 'click' }); ok(/^click\(selector\[differs\], ref, text/.test(x.t), `searchTools schema: ${x.t.slice(0, 70)}`);
  x = await call('dispatch', { tool: 'workspace', args: {} }); ok(!x.r.isError && /^workspace /.test(x.t), 'dispatch calls a verb by name');
  x = await call('dispatch', { tool: 'click', args: { selector: '.css' } }); ok(x.r.isError && /CSS/.test(x.t), 'dispatch: same refusals as the direct call');
  // an address after a missing scan / unknown address
  const f2 = makeFake(); const h2 = T.mk('h-fake2'); const d2 = createDesktop({ mode: 'real', home: h2, backend: f2.backend, maxWidth: 1280, failsafe: 'off' }); const V2 = createVerbs(d2, { home: h2 });
  let y = text(await V2.call('click', { selector: 'e3' })); ok(/no scan yet/.test(y), `an address before any scan: ${y}`);
  await V2.call('scan', {}); y = text(await V2.call('click', { selector: 'e99' })); ok(/unknown address e99/.test(y) && /scan again/.test(y), `an unknown address: ${y.slice(0, 120)}`);
  // addresses survive a new process (the memo is on disk under the home)
  const V3 = createVerbs(d2, { home: h2 }); y = text(await V3.call('click', { selector: 'e2' })); ok(/clicked e2 Button "Save"/.test(y), 'addresses survive a new verb layer (kept on disk, like the package\'s own refs)');
  ok(T.inside(h2) && fs.existsSync(path.join(h2, 'last-verb-scan.json')), 'the scan memo lives under the temp home');
  // keys and text with no address: refused until a scan has been made (a workspace look is not enough), then allowed while that window is in front, refused again when another application is
  const f4 = makeFake(); const h4 = T.mk('h-fake4'); const d4 = createDesktop({ mode: 'real', home: h4, backend: f4.backend, maxWidth: 1280, failsafe: 'off' }); const V4 = createVerbs(d4, { home: h4 });
  y = text(await V4.call('type', { text: 'abc' })); ok(/no_target: type needs an address from scan/.test(y) && f4.st.typed.length === 0, `type before any scan is refused: ${y.slice(0, 100)}`);
  await V4.call('workspace', {}); y = text(await V4.call('type', { text: 'abc' })); ok(/no_target/.test(y) && f4.st.typed.length === 0, 'a workspace look alone is not a target');
  await V4.call('scan', {}); y = text(await V4.call('type', { text: 'abc' })); ok(/typed 3 chars/.test(y), 'after a scan (the scanned window is in front) type is allowed');
  f4.st.front = 'Finder'; y = text(await V4.call('type', { text: 'zzz' })); ok(/no_target: the front application is "Finder"/.test(y) && f4.st.typed.length === 1, `...and refused when another application is in front: ${y.slice(0, 100)}`);
  // the extension argument: accepted on the verbs that send keys, said in the description, not in the web argument set
  for (const v of ['type', 'paste', 'keypress', 'run_shortcut', 'scroll']) { const base = { type: { text: 't' }, paste: { text: 't' }, keypress: { key: 'a' }, run_shortcut: { id: 'save' }, scroll: { direction: 'down' } }[v];
    ok(checkVerb(v, { ...base, app: 'Notes' }).ok && !checkVerb(v, { ...base, app: 'Notes' }).notes.length && !checkVerb(v, { ...base, app: 3 }).ok && !(('app') in VERB_BY_NAME[v].args), `${v}: app is an accepted desktop extension (not a web argument), and must be a string`); }
  ok(checkVerb('click', { x: 1, y: 1, app: 'Notes' }).notes.some(n => /not a click argument/.test(n)), 'click: app is not an extension there: ignored with a note');
  // Windows-like backend names
  const fw = makeFake({ name: 'windows (powershell helper)', scale: 1 }); const hw = T.mk('h-win'); const dw = createDesktop({ mode: 'real', home: hw, backend: fw.backend, maxWidth: 1280, failsafe: 'off' }); const Vw = createVerbs(dw, { home: hw });
  await Vw.call('workspace', {}); await Vw.call('scan', {}); await Vw.call('type', { selector: 'e1', text: 'q', clear: true }); ok(fw.st.keys.includes('ctrl+a'), 'on Windows the select-all key is ctrl+a');
  y = text(await Vw.call('windowAction', { action: 'close', windowId: '1' })); ok(/not available on Windows yet/.test(y), y);
}

// ── Part 3: MCP registration ─────────────────────────────────────────────────────────────────────────────────────────────────
console.log('── MCP registration ──');
{
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js'); const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const list = async (opts, env = {}) => {
    const keep = { ...process.env }; Object.assign(process.env, { NEXUS_DESKTOP: 'virtual', NEXUS_BROWSER_DESKTOP_DISPLAY: ':249', ...env });
    const origErr = process.stderr.write.bind(process.stderr); process.stderr.write = () => true;
    try { const m = await createDesktopMCP({ home: T.mk(`mcp-${Math.random().toString(36).slice(2, 6)}`), ...opts });
      const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: 't', version: '1' }); await Promise.all([m.server.connect(a), c.connect(b)]);
      const tools = (await c.listTools()).tools; await c.close(); await m.close(); return tools; }
    finally { process.stderr.write = origErr; for (const k of ['NEXUS_DESKTOP', 'NEXUS_BROWSER_DESKTOP_DISPLAY', 'NEXUS_DESKTOP_VERBS']) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; } }
  };
  let tools = await list({}); ok(tools.length === 1 && tools[0].name === 'desktop', `default: only the desktop tool is offered (${tools.map(t => t.name)}) — a current user sees no change`);
  tools = await list({ verbs: true }); const nm = tools.map(t => t.name);
  ok(nm.includes('desktop') && VERBS.every(v => nm.includes(v.name)) && nm.length === 21, `verbs: true -> desktop + the 20 verbs (${nm.length} tools)`);
  tools = await list({}, { NEXUS_DESKTOP_VERBS: '1' }); ok(tools.length === 21, 'NEXUS_DESKTOP_VERBS=1 switches the surface on');
  tools = await list({}, { NEXUS_DESKTOP_VERBS: '0' }); ok(tools.length === 1, 'NEXUS_DESKTOP_VERBS=0 leaves it off');
  tools = await list({ verbs: true }); const click = tools.find(t => t.name === 'click');
  ok(click && Object.keys(click.inputSchema.properties).sort().join() === [...fixture.click.args, ...Object.keys(EXTENSION_ARGS.click)].sort().join(), `the click tool's schema lists the web argument names and its extensions (${Object.keys(click.inputSchema.properties)})`);
  ok(/DIFFERENCE/.test(click.description) && tools.find(t => t.name === 'select').description.includes('not available on the desktop yet'), 'tool descriptions state the desktop difference / the refusal');
  for (const v of ['type', 'paste', 'keypress', 'run_shortcut', 'scroll']) { const t = tools.find(q => q.name === v);
    ok(/DESKTOP EXTENSION: with no address it is refused \(no_target\)/.test(t.description) && /not_front/.test(t.description) && 'app' in t.inputSchema.properties && 'state_id' in t.inputSchema.properties && Object.keys(t.inputSchema.properties).every(k => fixture[v].args.includes(k) || k in EXTENSION_ARGS[v]), `${v}: the description says the rule in one sentence and the schema lists the web names plus the declared extensions (app, state_id)`); }
  ok(!/no_target/.test(tools.find(q => q.name === 'click').description) && !('app' in tools.find(q => q.name === 'click').inputSchema.properties) && /state_id/.test(tools.find(q => q.name === 'type').description), 'the app extension is on the key verbs only; state_id stays on the addressed ones');
  const lostX = VERBS.flatMap(v => { const t = tools.find(q => q.name === v.name); return Object.keys(declaredArgs(v.name)).filter(k => !(k in t.inputSchema.properties)).map(k => `${v.name}.${k}`); });
  ok(lostX.length === 0, `every declared argument (web set + extensions) of every verb is in its tool's input schema${lostX.length ? ` — MISSING ${lostX}` : ''}`);
  ok(VERBS.every(v => (VERB_READS[v.name] ?? []).every(k => k in tools.find(q => q.name === v.name).inputSchema.properties)), 'every key a handler reads is in the input schema the client sees');
  const sch = tools.find(t => t.name === 'scan').inputSchema.properties; ok(Object.keys(sch).every(k => fixture.scan.args.includes(k)) && Object.keys(sch).length === fixture.scan.args.length, 'scan: no argument beyond the web set (it has no extension)');
}
ok(T.inside(T.root), `every stop file, audit log and scan memo lived under ${T.root}`);
console.log(fail ? `${fail} FAILED` : 'ALL PASS'); process.exit(fail ? 1 : 0);

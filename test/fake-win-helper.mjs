// test/fake-win-helper.mjs — a protocol-level FAKE of guest/nexus-desktop-win.ps1: same line-delimited JSON on stdin / stdout, a tiny simulated Windows desktop behind it.
// It lets the backend's process management (start, ready line, serialised requests, timeouts, restart after a crash), the step interpreter and the tool run end to end on Linux.
// It proves the PROTOCOL and the backend; it proves nothing about Windows itself (that is test/field-windows.ps1 on a real machine).
// Env: FAKE_LOG=<file> appends every request line; FAKE_CRASH_ON=<op> exits on the first such request (once per FAKE_STATE file); FAKE_HANG_ON=<op> never answers it;
//      FAKE_START_MS=<ms> delays the ready line; FAKE_NO_UIA=1 reports uia:false; FAKE_BLOCKED=secure_desktop|locked_session|uipi makes input ops fail like the real helper.
import fs from 'node:fs';
import readline from 'node:readline';

const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const log = l => { if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, l + '\n'); };
const S = { w: 1920, h: 1080, cursor: process.env.FAKE_CURSOR ? { x: Number(process.env.FAKE_CURSOR.split(',')[0]), y: Number(process.env.FAKE_CURSOR.split(',')[1]) } : { x: 640, y: 540 }, version: 0, typed: '', clip: 'old-clipboard', title: 'Untitled - Notepad', dialog: null,
  windows: [{ id: '0x100', title: 'Untitled - Notepad', cls: 'Notepad', proc: 'notepad', pid: 4242, x: 100, y: 100, w: 800, h: 600, min: false }] };
const els = () => [
  { p: [0], r: 'Edit', t: 'Text Editor', aid: '15', cls: 'Edit', v: S.typed.slice(0, 160), x: 110, y: 160, w: 780, h: 500, e: true, f: true, off: false },
  { p: [1], r: 'Button', t: 'Save', aid: 'btnSave', cls: 'Button', v: '', x: 700, y: 120, w: 80, h: 30, e: !!S.title, f: false, off: false },
  { p: [2], r: 'CheckBox', t: 'Word wrap', aid: 'chk', cls: 'Button', v: '', x: 700, y: 160, w: 120, h: 24, e: true, f: false, off: false },
];
const fg = () => { const w = S.dialog ? { id: '0x200', title: S.dialog, cls: '#32770', proc: 'notepad', pid: 4242, x: 300, y: 250, w: 500, h: 300 } : S.windows[0]; return { ...w, elevated: 0 }; };
const wins = () => (S.dialog ? [fg(), ...S.windows] : S.windows);
const blocked = () => (process.env.FAKE_BLOCKED && process.env.FAKE_BLOCKED !== 'uipi' ? { kind: process.env.FAKE_BLOCKED, note: 'fake: ' + process.env.FAKE_BLOCKED } : null);
const guard = () => { const b = blocked(); if (b) throw Object.assign(new Error(`${b.kind}|${b.note}`), { code: b.kind }); if (process.env.FAKE_BLOCKED === 'uipi') throw new Error('uipi|the front window belongs to an elevated (administrator) program and this agent is not elevated'); };
const bump = () => { S.version++; };

function handle(r) {
  switch (r.op) {
    case 'ping': return { version: '0.14.0', protocol: 1, shell: 'Windows PowerShell', powershell: '5.1.fake', uia: !process.env.FAKE_NO_UIA, dpi: 'per-monitor-v2', compile_ms: 5 };
    case 'init': return { dpi: 'per-monitor-v2', w: S.w, h: S.h, ox: 0, oy: 0, virtual: false, monitors: 1 };
    case 'size': return { w: S.w, h: S.h, ox: 0, oy: 0 };
    case 'capture': { const b = blocked(); if (b) throw Object.assign(new Error(`${b.kind}|${b.note}`), { code: b.kind }); return { w: r.w, h: r.h, png: PNG1 }; }
    case 'hash': return { hash: `${S.w}x${S.h}:${S.version.toString(16).padStart(16, '0')}${r.region ? ':' + r.region.join('-') : ''}` };
    case 'cursor': return { ...S.cursor };
    case 'move': guard(); S.cursor = { x: r.x, y: r.y }; return { ...S.cursor };
    case 'click': guard(); S.cursor = { x: r.x, y: r.y }; bump(); log(`#click ${r.x},${r.y} ${r.button} x${r.count}`); return { ...S.cursor };
    case 'drag': guard(); S.cursor = { x: r.x2, y: r.y2 }; bump(); return { ...S.cursor };
    case 'scroll': guard(); S.cursor = { x: r.x, y: r.y }; bump(); return { ...S.cursor };
    case 'type': guard(); S.typed += r.text; bump(); return { typed: r.text.length };
    case 'key': { guard(); bump();
      if (r.mods?.includes(0x11) && r.vk === 0x53) { S.dialog = 'Save As'; }                      // ctrl+s opens a Save As dialog
      else if (r.vk === 0x0D && S.dialog) { S.dialog = null; S.title = 'saved.txt - Notepad'; S.windows[0].title = S.title; }   // Return closes it
      else if (r.vk === 0x1B) S.dialog = null;
      return { how: 'vk' }; }
    case 'paste': { guard(); const prev = S.clip; S.clip = r.text; S.typed += r.text; S.clip = prev; bump(); return { pasted: r.text.length, restored: true, non_text_clipboard_lost: false }; }
    case 'windows': return { windows: wins() };
    case 'front': return { fg: fg() };
    case 'state': return { fg: fg(), windows: wins(), ...S.cursor, blocked: blocked() };
    case 'focus': { if (r.target === 'nothing') throw new Error('not_found|no visible window matches "nothing"'); if (r.target === 'stubborn') throw new Error('foreground_refused|Windows did not bring "stubborn" to the front'); return { foreground: true, title: S.windows[0].title, reshown: r.target === 'shy' }; }
    case 'launch': return { pid: 999 };
    case 'close': { S.windows = S.windows.filter(w => w.id !== r.target); return { closed: true }; }
    case 'blocked': return { blocked: blocked() };
    case 'doctor': return { shell: 'Windows PowerShell', powershell: '5.1.fake', clr: '4.0.30319.42000', uia: !process.env.FAKE_NO_UIA, dpi: 'per-monitor-v2', screen: `${S.w}x${S.h} (primary monitor)`, monitors: 1, elevated_self: false, elevated_foreground: false, session: 'console:active', blocked: blocked() };
    case 'ui_scan': { if (process.env.FAKE_NO_UIA) throw new Error('uia_unavailable|UI Automation is not available'); return { window: fg().title, app: 'notepad', els: els(), truncated: false, timed_out: false, ms: 3 }; }
    case 'ui_act': { if (process.env.FAKE_NO_UIA) throw new Error('uia_unavailable|UI Automation is not available');
      const e = els().find(x => x.p[0] === r.path[0]); if (!e) throw new Error('stale_ref|the element path is no longer valid');
      if (r.act === 'set') { if (e.r !== 'Edit') throw new Error('no_pattern|the element has no Value pattern'); S.typed = r.value; bump(); return { how: 'Value', el: { ...e, v: S.typed }, n: 0 }; }
      if (r.act === 'press') { bump(); if (e.t === 'Save') S.dialog = 'Save As'; return { how: 'Invoke', el: e, n: 0 }; }
      return { how: '', el: e, n: 0 }; }
    case 'ui_at': return { el: els()[0] };
    default: throw new Error(`bad_request|unknown op ${r.op}`);
  }
}

const startMs = Number(process.env.FAKE_START_MS ?? 0);
setTimeout(() => {
  process.stdout.write(JSON.stringify({ ready: true, version: '0.14.0', protocol: 1, shell: 'Windows PowerShell', powershell: '5.1.fake', uia: !process.env.FAKE_NO_UIA, dpi: 'per-monitor-v2', w: S.w, h: S.h, ox: 0, oy: 0, virtual: false, monitors: 1, compile_ms: 5 }) + '\n');
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', line => {
    if (!line.trim()) return; log(line); let r; try { r = JSON.parse(line); } catch { process.stdout.write('{"id":0,"ok":false,"error":"bad json"}\n'); return; }
    if (r.op === 'exit') { process.stdout.write(JSON.stringify({ id: r.id, ok: true }) + '\n'); process.exit(0); }
    if (process.env.FAKE_CRASH_ON === r.op) { const flag = process.env.FAKE_STATE; if (!flag || !fs.existsSync(flag)) { if (flag) fs.writeFileSync(flag, '1'); process.exit(3); } }
    if (process.env.FAKE_HANG_ON === r.op) return;
    try { const body = handle(r); process.stdout.write(JSON.stringify({ id: r.id, ok: true, ...body }) + '\n'); }
    catch (e) { const m = String(e.message); const i = m.indexOf('|'); process.stdout.write(JSON.stringify({ id: r.id, ok: false, error: m, code: i > 0 ? m.slice(0, i) : 'exception' }) + '\n'); }
  });
  rl.on('close', () => process.exit(0));
}, startMs);

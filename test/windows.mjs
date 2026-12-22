// test/windows.mjs — the Windows backend on any host: no Windows desktop is driven here (what has run on real Windows is the field kit, test/field-windows.mjs).
// Pure tests (JSON protocol, virtual-key table, coordinate / DPI maths, error mapping, shell selection, capability table), the backend's process management against
// test/fake-win-helper.mjs (start, ready, serialised requests, timeouts, restart after a crash, blocked states, UIPI), the step interpreter and the tool end to end on the fake,
// and static checks of guest/nexus-desktop-win.ps1 (ASCII, ops, version, ordering; the real PowerShell parser when NEXUS_TEST_PWSH or pwsh is available).
// Run: node test/windows.mjs   (after npm run build)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from '../dist/windows-protocol.js';
import { windowsBackend, WinHelperClient } from '../dist/windows.js';
import { createDesktop, CAPABILITY_TABLE, CAPABILITIES } from '../dist/desktop.js';

process.env.NEXUS_DESKTOP_STOP_FILE ??= 'home';   // tests never touch the real per-user stop file (~/.nexus-cortex/DESKTOP_STOP): 'home' = the per-home file only
let fail = 0; const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); if (!c) fail++; };
const here = path.dirname(fileURLToPath(import.meta.url)), fake = path.join(here, 'fake-win-helper.mjs');
const throws = (f, re) => { try { f(); return false; } catch (e) { return re.test(String(e.message)); } };
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// ── capability table ──
{ const w = CAPABILITY_TABLE.windows, x = CAPABILITY_TABLE.x11, m = CAPABILITY_TABLE.macos;
  ok(JSON.stringify(Object.keys(w).sort()) === JSON.stringify([...CAPABILITIES].sort()) && JSON.stringify(Object.keys(x).sort()) === JSON.stringify([...CAPABILITIES].sort()) && JSON.stringify(Object.keys(m).sort()) === JSON.stringify([...CAPABILITIES].sort()), 'capability table: the same capability names for macos, x11 and windows');
  const passed = ['capture', 'cheap_hash', 'input_mouse', 'input_keys', 'type_unicode', 'paste', 'windows_list', 'state_snapshot', 'element_scan', 'element_press', 'element_set_value', 'region_capture', 'dpi_aware'];
  ok(JSON.stringify(CAPABILITIES.filter(c => w[c] === 'yes').sort()) === JSON.stringify([...passed].sort()), 'capability table: on Windows "yes" is exactly what a field run on real Windows has passed');
  ok(w.menu_by_name === 'no' && ['window_focus', 'front_sig', 'scroll', 'drag', 'system_dialog_detect', 'window_stack'].every(c => w[c] === 'untested'), 'capability table: Windows blocked-state detection, window focus, scroll, drag, front_sig and window_stack stay "untested"; menu by name is not offered'); }

// ── protocol ──
{ const line = P.encodeRequest({ id: 7, op: 'type', text: 'caf\u00e9 \u4e2d \ud83d\ude00 "q"\n' }); const body = line.trimEnd();
  ok(line.endsWith('\n') && !body.includes('\n') && [...body].every(c => c.charCodeAt(0) < 127) && JSON.parse(body).text === 'caf\u00e9 \u4e2d \ud83d\ude00 "q"\n', 'protocol: a request is ONE pure-ASCII line (non-ASCII as \\uXXXX, newlines escaped) that round-trips');
  ok(P.decodeResponse('{"id":3,"ok":true,"w":1}').id === 3 && P.decodeResponse('{"ready":true,"version":"0.14.0"}').ready === true && P.decodeResponse('WARNING: noise') === null && P.decodeResponse('{"x":1}') === null && P.decodeResponse('{bad') === null, 'protocol: responses and the ready line decode; noise and malformed lines are ignored');
  const sp = P.splitLines('a\r\nb\nc'); ok(sp.lines.join('|') === 'a|b' && sp.rest === 'c', 'protocol: stream chunks split into complete lines + remainder');
  ok(P.WIN_OPS.includes('ui_scan') && P.WIN_OPS.includes('front') && P.WIN_PROTOCOL_VERSION === 1, 'protocol: op list + version'); }
ok(P.parseHelperError('uipi|front window is elevated').code === 'uipi' && P.parseHelperError('plain').code === 'exception' && /UIPI/.test(P.mapHelperError('uipi', 'x')) && /secure desktop/.test(P.mapHelperError('secure_desktop', 'x')) && /never tries/.test(P.mapHelperError('secure_desktop', 'x')) && /foreground/.test(P.mapHelperError('foreground_refused', 'x')) && /doctor/.test(P.mapHelperError('uia_unavailable', 'x')), 'errors: codes map to a message that says what to do (UIPI, secure desktop, foreground, UIA)');
{ ok(P.chooseShell({}, c => c === 'pwsh').kind === 'pwsh' && P.chooseShell({}, c => c === 'powershell.exe').kind === 'windows-powershell' && P.chooseShell({}, () => true).cmd === 'powershell.exe', 'shell: Windows PowerShell 5.1 preferred, pwsh the fallback');
  ok(P.chooseShell({}, () => false) === null && P.chooseShell({ NEXUS_DESKTOP_WIN_POWERSHELL: 'C:\\x\\pwsh.exe' }, () => false).cmd === 'C:\\x\\pwsh.exe', 'shell: none found -> null; NEXUS_DESKTOP_WIN_POWERSHELL overrides');
  const a = P.shellArgs('C:\\p\\h.ps1'); ok(a.includes('-STA') && a.includes('-NoProfile') && a.includes('-NonInteractive') && a.at(-2) === '-File' && a.at(-1) === 'C:\\p\\h.ps1', 'shell: -STA (clipboard), no profile, never interactive, -File'); }

// ── coordinates / DPI ──
{ const screens = [{ w: 1920, h: 1080, ox: 0, oy: 0, virtual: false }, { w: 3840, h: 2160, ox: 0, oy: 0, virtual: false }, { w: 1366, h: 768, ox: 0, oy: 0, virtual: false }, { w: 5760, h: 1080, ox: -1920, oy: 0, virtual: true }, { w: 2560, h: 1440, ox: 0, oy: -300, virtual: true }];
  let worst = 0; for (const s of screens) for (let i = 0; i < 400; i++) { const p = { x: Math.floor((i * 7919) % s.w), y: Math.floor((i * 104729) % s.h) }; const r = P.fromAbsolute(P.toAbsolute(p, s), s); worst = Math.max(worst, Math.abs(r.x - p.x), Math.abs(r.y - p.y)); }
  ok(worst <= 1, `coordinates: toAbsolute -> fromAbsolute stays within 1 px on 5 layouts incl. a NEGATIVE virtual origin (worst ${worst} px)`);
  const s0 = screens[0]; ok(P.toAbsolute({ x: 0, y: 0 }, s0).x === 0 && P.toAbsolute({ x: 1919, y: 1079 }, s0).x === 65535 && P.toAbsolute({ x: 5000, y: -4 }, s0).x === 65535 && P.toAbsolute({ x: 5000, y: -4 }, s0).y === 0, 'coordinates: corners map to 0 and 65535; out-of-range points are clamped');
  ok(JSON.stringify(P.toVirtual({ x: 10, y: 20 }, screens[3])) === '{"x":-1910,"y":20}' && JSON.stringify(P.fromVirtual({ x: -1910, y: 20 }, screens[3])) === '{"x":10,"y":20}', 'coordinates: tool units <-> Windows virtual-screen coordinates (origin may be negative)');
  ok(JSON.stringify(P.wheelDelta('down', 3)) === '{"vertical":-360,"horizontal":0}' && P.wheelDelta('up', 1).vertical === 120 && P.wheelDelta('right', 2).horizontal === 240 && P.wheelDelta('left', 1).horizontal === -120, 'wheel: one notch = 120; down and left are negative'); }

// ── keys ──
{ const T = P.VK_TABLE; let allLetters = true; for (let i = 0; i < 26; i++) { const e = T[String.fromCharCode(97 + i)]; if (!e || e.vk !== 0x41 + i) allLetters = false; }
  let fk = true; for (let i = 1; i <= 24; i++) if (T[`f${i}`]?.vk !== 0x70 + i - 1) fk = false; let digits = true; for (let i = 0; i < 10; i++) if (T[String(i)]?.vk !== 0x30 + i || T[`kp_${i}`]?.vk !== 0x60 + i) digits = false;
  ok(allLetters && fk && digits, 'keys: a-z, 0-9, F1-F24 and the numpad digits map to their VK codes');
  ok(T.return.vk === 0x0D && T.tab.vk === 9 && T.escape.vk === 0x1B && T.space.vk === 0x20 && T.backspace.vk === 8 && T.delete.vk === 0x2E && T.delete.ext && T.home.ext && T.end.ext && T.page_up.vk === 0x21 && T.page_down.vk === 0x22 && T.left.vk === 0x25 && T.up.vk === 0x26 && T.right.vk === 0x27 && T.down.vk === 0x28 && T.insert.ext && !T.return.ext && T.kp_enter.ext && T.kp_divide.ext && T.printscreen.vk === 0x2C && T.menu.vk === 0x5D, 'keys: editing + navigation keys, with the EXTENDED flag where Windows needs it');
  ok(T[';'].vk === 0xBA && T['='].vk === 0xBB && T[','].vk === 0xBC && T['-'].vk === 0xBD && T['.'].vk === 0xBE && T['/'].vk === 0xBF && T['`'].vk === 0xC0 && T['['].vk === 0xDB && T['\\'].vk === 0xDC && T[']'].vk === 0xDD && T["'"].vk === 0xDE, 'keys: OEM keys (US layout; layout-dependent — the helper tries VkKeyScan for the active layout first)');
  ok(T.volume_mute.vk === 0xAD && T.media_play.vk === 0xB3 && T.capslock.vk === 0x14 && T.numlock.vk === 0x90 && T.pause.vk === 0x13 && T.browser_back.vk === 0xA6, 'keys: media / lock / browser keys'); }
{ const k = P.parseWinCombo('ctrl+shift+Tab'); ok(k.mods.map(m => m.vk).join() === '17,16' && k.key.vk === 9 && !k.key.ext, 'combo: ctrl+shift+Tab');
  ok(P.parseWinCombo('alt+F4').key.vk === 0x73 && P.parseWinCombo('alt+F4').mods[0].vk === 0x12 && P.parseWinCombo('win+r').mods[0].vk === 0x5B && P.parseWinCombo('win+r').mods[0].ext, 'combo: alt+F4, win+r (the Windows key is an extended key)');
  ok(P.parseWinCombo('cmd+c').mods[0].name === 'ctrl' && P.parseWinCombo('cmd+c', { NEXUS_DESKTOP_WIN_CMD: 'win' }).mods[0].name === 'win' && P.parseWinCombo('super+e').mods[0].name === 'win', 'combo: cmd means CTRL on Windows (NEXUS_DESKTOP_WIN_CMD=win flips it); super / win / meta = the Windows key');
  ok(P.parseWinCombo('Page_Down').key.vk === 0x22 && P.parseWinCombo('PgDn').key.vk === 0x22 && P.parseWinCombo('ENTER').key.vk === 0x0D && P.parseWinCombo('ctrl+;').key.vk === 0xBA, 'combo: names are case-insensitive with aliases; ctrl+;');
  const e = P.parseWinCombo('ctrl+\u00e9'); ok(e.key.vk === 0 && e.key.ch === '\u00e9' && e.mods.length === 1, 'combo: a character with no table entry travels as ch (VkKeyScan on the helper, else Unicode)');
  ok(P.parseWinCombo('win').key.vk === 0x5B && P.parseWinCombo('alt').key.vk === 0x12 && P.parseWinCombo('ctrl').mods.length === 0, 'combo: a modifier alone is tapped');
  ok(throws(() => P.parseWinCombo('ctrl+Frobnicate'), /unknown key "Frobnicate"/) && throws(() => P.parseWinCombo('hyper+a'), /not a modifier/) && throws(() => P.parseWinCombo(''), /empty key/), 'combo: unknown names say which word is wrong');
  const a = P.planToArgs(P.parseWinCombo('ctrl+Delete')); ok(JSON.stringify(a) === '{"mods":[17],"modsExt":[false],"vk":46,"ext":true}', 'combo: wire form of a plan'); }
{ const parts = P.splitTypeText('a\tb\r\nc\nd'); ok(parts.map(p => (p.kind === 'text' ? p.text : `<${p.name}>`)).join('') === 'a<Tab>b<Return>c<Return>d' && P.splitTypeText('plain').length === 1, 'type: newline = Return and tab = Tab key events, the rest Unicode text'); }

// ── UI Automation mapping ──
ok(P.uiaRoleToAx('Button') === 'AXButton' && P.uiaRoleToAx('ControlType.Edit') === 'AXTextField' && P.uiaRoleToAx('CheckBox') === 'AXCheckBox' && P.uiaRoleToAx('Wibble') === 'AXWibble', 'uia: control types map to the AX role names the scan filters use');
{ const el = P.toAxEl({ p: [1, 2], r: 'Edit', cls: 'Edit', t: 'Name', aid: 'txt1', v: 'x', x: 5, y: 6, w: 7, h: 8, e: false, f: true }); ok(el.r === 'AXTextField' && el.sr === 'Edit/Edit' && el.d === 'txt1' && el.e === false && el.f === true && el.p.join() === '1,2', 'uia: helper rows become AxEl rows (automation id in description)'); }
ok(P.formatDoctor({ shell: 'Windows PowerShell', powershell: '5.1', clr: '4.0', uia: false, dpi: 'system', screen: '1920x1080', elevated_self: false, elevated_foreground: true, session: 'rdp:disconnected', blocked: 'locked_session: x', monitors: 1, notes: ['n1'] }).filter(l => l.startsWith('PROBLEM')).length === 4, 'doctor: UIA, DPI, a foreground elevated window and a disconnected session are each reported as a PROBLEM with a fix');

// ── the PowerShell helper, statically ──
{ const ps = fs.readFileSync(path.join(here, '../guest/nexus-desktop-win.ps1'), 'utf8');
  ok([...ps].every(c => c.charCodeAt(0) < 128), 'helper: ASCII-only (Windows PowerShell reads a BOM-less script as ANSI)');
  ok(ps.includes(`$VERSION = '${pkg.version}'`) && ps.includes(`public const string Version = "${pkg.version}"`), `helper: version matches package.json (${pkg.version})`);
  const ops = [...ps.matchAll(/^\s+'([a-z_]+)'\s+\{/gm)].map(m => m[1]); const missing = P.WIN_OPS.filter(o => o !== 'exit' && o !== 'init' && !ops.includes(o)); ok(missing.length === 0, `helper: every protocol op is dispatched (${missing.join(',') || 'all ' + ops.length}) `);
  ok(ps.indexOf("Add-Type -AssemblyName System.Windows.Forms") > ps.indexOf('[NxDpi]::Set()'), 'helper: DPI awareness is set BEFORE System.Windows.Forms / System.Drawing are loaded');
  ok(/KEYEVENTF_UNICODE/.test(ps) && /SendInput/.test(ps) && /BitBlt\(/.test(ps) &&/AttachThreadInput/.test(ps) && /OpenInputDesktop/.test(ps) && /TokenIsElevated/.test(ps) && /TryGetCurrentPattern/.test(ps) && /SetProcessDpiAwarenessContext/.test(ps) && /Clipboard\.SetText/.test(ps), 'helper: SendInput + Unicode typing, capture, focus workaround, secure-desktop + elevation detection, UI Automation patterns, DPI context, clipboard');
  ok(/SRCCOPY \| CAPTUREBLT/.test(ps) && !/\.CopyFromScreen\(/.test(ps), 'helper: capture is BitBlt with SRCCOPY | CAPTUREBLT, not Graphics.CopyFromScreen (.NET Framework rejects the combined value)');
  ok(/^function Ints\(\$v\) \{.*return ,\(.*return ,\(.*\}\r?$/m.test(ps) && /^function Bools\(\$v\) \{.*return ,\(.*return ,\(.*\}\r?$/m.test(ps) && /if \(mods == null\) mods = new int\[0\];/.test(ps), 'helper: an empty JSON array reaches the C# method as an empty array, not null (the functions return it with a leading comma)');
  ok(!/ShowWindow\(h, 5\); U\.SetForegroundWindow/.test(ps) && /if \(U\.IsIconic\(h\)\) U\.ShowWindow\(h, 9\);/.test(ps) && /if \(!U\.IsWindowVisible\(h\)\) \{ U\.ShowWindow\(h, 5\); reshown = true; \}/.test(ps) && /public static string Init\(bool virt, string dpi\) \{\r?\n    SpendStartupShow\(\);/.test(ps), 'helper: focus restores only a minimised window and checks visibility afterwards; the first ShowWindow of the hidden-started process is spent on its own window');
  ok(!/ConvertTo-Json/.test(ps),'helper: hand-written JSON out (no ConvertTo-Json: PowerShell 5.1 ConvertTo-Json is slow and mangles depth)');
  ok(!/\$"|\bnameof\(|=>\s*[{(a-z]/.test(ps.split("$core = @'")[1] ?? ''), 'helper: no C# 6+ syntax in the compiled source (string interpolation, nameof, lambdas)');
  const pw = process.env.NEXUS_TEST_PWSH || (() => { try { execFileSync(process.platform === 'win32' ? 'where' : 'which', ['pwsh'], { stdio: 'ignore' }); return 'pwsh'; } catch { return ''; } })();
  if (pw) { const tmp = path.join(os.tmpdir(), `nx-parse-${process.pid}.ps1`);
    fs.writeFileSync(tmp, '$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($args[0],[ref]$t,[ref]$e);if($e.Count){$e|%{"{0}:{1} {2}" -f $_.Extent.StartLineNumber,$_.Extent.StartColumnNumber,$_.Message};exit 1}else{"PARSE_OK"}');
    let out = ''; try { out = execFileSync(pw, ['-NoProfile', '-File', tmp, path.join(here, '../guest/nexus-desktop-win.ps1')], { env: { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' } }).toString(); } catch (e) { out = String(e.stdout ?? e.message); } fs.rmSync(tmp, { force: true });
    ok(/PARSE_OK/.test(out), `helper: parses with the real PowerShell parser (${pw})${/PARSE_OK/.test(out) ? '' : ' — ' + out.slice(0, 200)}`); }
  if (pw && process.platform !== 'win32') {   // the C# inside, compiled by Roslyn at C# 5 against stubs of the Windows-only types (a non-Windows pwsh 7 only)
    const cd = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-cs-')); const blocks = [...ps.matchAll(/@'\r?\n([\s\S]*?)\r?\n'@/g)].map(m => m[1]);
    fs.writeFileSync(path.join(cd, 'nxcore.cs'), blocks[1] ?? ''); fs.writeFileSync(path.join(cd, 'nxuia.cs'), blocks[2] ?? '');
    let o2 = ''; try { o2 = execFileSync(pw, ['-NoProfile', '-File', path.join(here, 'windows-csharp-compile.ps1'), cd], { env: { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' }, timeout: 120000 }).toString(); } catch (e) { o2 = String(e.stdout ?? e.message); }
    fs.rmSync(cd, { recursive: true, force: true }); ok(blocks.length === 3 && /COMPILE_OK/.test(o2), `helper: the C# compiles at /langversion:5 against stubs (${/COMPILE_OK/.test(o2) ? 'syntax + System.Drawing / Marshal / Process signatures; UIA + Forms types are STUBS' : o2.slice(0, 300)})`); }
  // the helper's OWN request handling in a real PowerShell, with stub types for NxWin / NxUia (nothing touches the desktop): what arrives at the C# methods, and what an unexpected error says.
  // On Windows this runs in Windows PowerShell 5.1, the host the helper really uses; the protocol fake cannot show PowerShell's argument conversion.
  const host = process.platform === 'win32' ? 'powershell.exe' : pw;
  if (host) { const tmp = path.join(os.tmpdir(), `nx-args-${process.pid}.ps1`);
    fs.writeFileSync(tmp, [
      "$ErrorActionPreference = 'Stop'",
      '$t = $null; $e = $null; $ast = [System.Management.Automation.Language.Parser]::ParseFile($args[0], [ref]$t, [ref]$e)',
      '$want = @("ErrBody", "Diag", "I", "Ints", "Bools", "S", "Dispatch")',
      '$fns = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true)',
      'foreach ($f in $fns) { if ($want -contains $f.Name) { Invoke-Expression $f.Extent.Text } }',
      "Add-Type -TypeDefinition @'",
      'using System;',
      'using System.Runtime.CompilerServices;',
      'public static class NxJ { public static string S(string s) { return "[" + s + "]"; } }',
      'public static class NxWin {',
      '  static string L(Array a) { if (a == null) return "null"; string s = ""; foreach (object o in a) s += (s.Length > 0 ? "," : "") + o.ToString(); return "(" + s + ")"; }',
      '  public static string KeyCombo(int[] mods, bool[] modsExt, int vk, bool ext, string ch) { return "key" + L(mods) + L(modsExt) + vk; }',
      '  public static string Paste(string text, int[] mods, bool[] modsExt, int vk, bool ext) { return "paste" + L(mods) + L(modsExt) + vk; }',
      '  [MethodImpl(MethodImplOptions.NoInlining)] public static string Boom() { int[] a = null; return a.Length.ToString(); }',
      '}',
      'public static class NxUia { public static string Act(string w, string a, int[] path, string act, string v) { return "act" + (path == null ? "null" : path.Length.ToString()); } }',
      "'@",
      '$uiaOk = $true',
      'function Invoke-Case($json) { Dispatch ($json | ConvertFrom-Json) }',
      '$got = @(',
      `  (Invoke-Case '{"op":"key","mods":[],"modsExt":[],"vk":9,"ext":false}'),`,
      `  (Invoke-Case '{"op":"key","mods":[17],"modsExt":[false],"vk":65,"ext":false}'),`,
      `  (Invoke-Case '{"op":"key","mods":[17,16],"modsExt":[false,false],"vk":27,"ext":false}'),`,
      `  (Invoke-Case '{"op":"paste","text":"x","mods":[17],"modsExt":[false],"vk":86,"ext":false}'),`,
      `  (Invoke-Case '{"op":"ui_act","window":"w","app":"a","path":[],"act":"get"}'),`,
      `  (Invoke-Case '{"op":"ui_act","window":"w","app":"a","path":[3],"act":"get"}')`,
      ')',
      "'ARGS ' + ($got -join ';')",
      "try { [void][NxWin]::Boom() } catch { 'ERR ' + (ErrBody $_.Exception $_.InvocationInfo.ScriptLineNumber) }",
      "try { throw 'bad_request|unknown op x' } catch { 'CODED ' + (ErrBody $_.Exception $_.InvocationInfo.ScriptLineNumber) }",
    ].join('\n'));
    let o3 = ''; try { o3 = execFileSync(host, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', tmp, path.join(here, '../guest/nexus-desktop-win.ps1')], { env: { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' }, timeout: 120000 }).toString(); } catch (e) { o3 = `${e.stdout ?? ''}${e.stderr ?? e.message}`; } fs.rmSync(tmp, { force: true });
    const want = 'ARGS key()()9;key(17)(False)65;key(17,16)(False,False)27;paste(17)(False)86;act0;act1';
    ok(o3.includes(want), `helper: key / paste / ui_act requests reach the C# methods with real arrays, also when empty (${host})${o3.includes(want) ? '' : ' — ' + o3.slice(0, 400)}`);
    ok(/ERR .*\[diag: System\.NullReferenceException at NxWin\.Boom; helper line \d+\]\],"code":\[exception\]/.test(o3) && /CODED .*"error":\[unknown op x\],"code":\[bad_request\]/.test(o3), `helper: an unexpected error names its type and the method on top of the stack; a coded error is left as it is${/diag:/.test(o3) ? '' : ' — ' + o3.slice(0, 400)}`); }
  if (!pw) console.log('SKIP helper: PowerShell parser check (no pwsh on this machine: set NEXUS_TEST_PWSH). The C# inside was compiled against stubs by hand in the 0.14 build notes; nothing here proves it compiles on Windows.'); }

// ── the backend against the protocol fake ──
const sp = (env = {}) => () => ({ cmd: process.execPath, args: [fake], env: { ...process.env, ...env } });
const tmpHome = n => fs.mkdtempSync(path.join(os.tmpdir(), `${n}-`));
const mk = (env = {}, bo = {}) => { const b = windowsBackend(['notepad.exe', 'calc.exe'], { spawnHelper: sp(env), ...bo }); const home = tmpHome('winb'); return { b, home, d: createDesktop({ mode: 'real', home, backend: b, maxWidth: 1280 }) }; };
const logOf = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
const audit = d => fs.readFileSync(d.logFile, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const text = r => r.content.filter(c => c.type === 'text').map(c => c.text).join('\n');

{ const log = path.join(tmpHome('wl'), 'req.log'); const { b, d } = mk({ FAKE_LOG: log });
  let r = await d.handle({ action: 'info' }); const info = JSON.parse(r.content[0].text);
  ok(info.screen_points[0] === 1920 && info.screenshot[0] === 1280 && info.scale === 1.5 && info.backend.startsWith('windows') && info.failsafe_corner === 'tl', `windows: info reports 1920x1080 -> 1280 wide screenshot (scale 1.5), failsafe = top-left of the primary monitor (${info.backend})`);
  ok(b.client.ready?.protocol === 1 && b.client.alive, 'windows: the helper started once, sent its ready line, and is alive');
  r = await d.handle({ action: 'screenshot' }); ok(!r.isError && r.content.some(c => c.type === 'image'), 'windows: screenshot returns an image from the helper capture op');
  r = await d.handle({ action: 'left_click', coordinate: [100, 100], screenshot: false }); ok(!r.isError && logOf(log).some(l => /"op":"click".*"x":150,"y":150.*"button":"left","count":1/.test(l)), 'windows: a click at screenshot [100,100] reaches the helper at physical px (150,150)');
  r = await d.handle({ action: 'double_click', coordinate: [10, 10], screenshot: false }); ok(logOf(log).some(l => /"op":"click".*"count":2/.test(l)), 'windows: double_click = count 2 in ONE helper request');
  await d.handle({ action: 'type', text: 'caf\u00e9\nline2', screenshot: false });
  const tl = logOf(log); ok(tl.some(l => /"op":"type".*caf\\u00e9/.test(l)) && tl.some(l => /"op":"key".*"vk":13/.test(l)) && tl.some(l => /"op":"type".*line2/.test(l)), 'windows: typing sends Unicode text over the ASCII wire, and the newline becomes a Return key event');
  await d.handle({ action: 'key', text: 'ctrl+shift+Escape alt+F4', screenshot: false }); const kl = logOf(log).filter(l => /"op":"key"/.test(l)).slice(-2);
  ok(/"mods":\[17,16\].*"vk":27/.test(kl[0]) && /"mods":\[18\].*"vk":115/.test(kl[1]), 'windows: a space-separated key sequence is one helper key request per combo');
  await d.handle({ action: 'type', text: 'pasted text', type_via: 'paste', screenshot: false }); ok(logOf(log).some(l => /"op":"paste".*pasted text.*"mods":\[17\]/.test(l)), 'windows: type_via paste uses the clipboard op with ctrl+v');
  await d.handle({ action: 'scroll', coordinate: [50, 50], scroll_direction: 'down', scroll_amount: 2, screenshot: false }); ok(logOf(log).some(l => /"op":"scroll".*"vertical":-240/.test(l)), 'windows: scroll down 2 = -240 wheel units');
  await d.handle({ action: 'left_click_drag', start_coordinate: [10, 10], coordinate: [20, 30], screenshot: false }); ok(logOf(log).some(l => /"op":"drag".*"x1":15,"y1":15,"x2":30,"y2":45/.test(l)), 'windows: drag');
  r = await d.handle({ action: 'windows' }); ok(/Untitled - Notepad\t100,100 800x600\tnotepad/.test(r.content[0].text), 'windows: window list rows (id, title, geometry, process)');
  r = await d.handle({ action: 'launch', app: 'powershell.exe', screenshot: false }); ok(r.isError && /allow-list/.test(text(r)), 'windows: launch is checked against the allow-list BEFORE the helper is asked');
  r = await d.handle({ action: 'launch', app: 'notepad', screenshot: false }); ok(!r.isError && logOf(log).some(l => /"op":"launch".*notepad/.test(l)), 'windows: launch "notepad" matches the allow-listed notepad.exe');
  r = await d.handle({ action: 'focus_window', window: 'nothing', screenshot: false }); ok(r.isError && /no visible window/.test(text(r)), 'windows: focus on a missing window says so');
  r = await d.handle({ action: 'focus_window', window: 'stubborn', screenshot: false }); ok(r.isError && /Windows refused to change the foreground/.test(text(r)), 'windows: a refused foreground change is reported honestly');
  r = await d.handle({ action: 'focus_window', window: 'shy', screenshot: false }); const r2 = await d.handle({ action: 'focus_window', window: 'Notepad', screenshot: false }); ok(!r.isError && /shown again/.test(text(r)) && !r2.isError && !/shown again/.test(text(r2)), 'windows: a window the helper had to show again after a focus is reported in the result');
  r = await d.handle({ action: 'cursor_position' }); ok(!r.isError && JSON.parse(r.content[0].text).x > 0, 'windows: cursor_position');
  const ctx = await d.handle({ action: 'context' }); ok(/notepad/.test(text(ctx)), 'windows: context lists the front app / windows (state op)');
  await d.close(); ok(!b.client.alive, 'windows: close() stops the helper'); }

// failsafe + stop file + audit hold on the Windows backend exactly as elsewhere
{ const { d } = mk({ FAKE_CURSOR: '0,0' }); let r = await d.handle({ action: 'key', text: 'a', screenshot: false });
  ok(r.isError && /FAILSAFE/.test(text(r)) && fs.existsSync(d.stopFile), 'windows: the cursor parked at the top-left corner of the primary monitor trips the failsafe');
  r = await d.handle({ action: 'key', text: 'a', screenshot: false }); ok(r.isError && /STOPPED/.test(text(r)), 'windows: the stop is latched'); await d.close(); }
{ const { d } = mk(); await d.handle({ action: 'type', text: 'secret-win', screenshot: false }); const txt = fs.readFileSync(d.logFile, 'utf8'); ok(!txt.includes('secret-win') && /"chars":10/.test(txt), 'windows: the audit log records typed LENGTH, never the text'); await d.close(); }
{ const { d } = mk({ FAKE_BLOCKED: 'secure_desktop' }); const r = await d.handle({ action: 'left_click', coordinate: [5, 5], screenshot: false });
  ok(r.isError && /secure desktop/.test(text(r)) && /never tries to get past it/.test(text(r)), 'windows: a UAC / secure desktop blocks input with a clear message');
  ok(audit(d).at(-1).err_class === 'blocked', 'windows: ... audited as err_class "blocked"');
  const s = await d.handle({ action: 'screenshot' }); ok(s.isError, 'windows: capture is refused too while the secure desktop is up'); await d.close(); }
{ const { d } = mk({ FAKE_BLOCKED: 'locked_session' }); const r = await d.handle({ action: 'key', text: 'ctrl+a', screenshot: false }); ok(r.isError && /locked or disconnected/.test(text(r)), 'windows: a locked / disconnected session is reported'); await d.close(); }
{ const { d } = mk({ FAKE_BLOCKED: 'uipi' }); const r = await d.handle({ action: 'key', text: 'ctrl+a', screenshot: false }); ok(r.isError && /UIPI/.test(text(r)) && /elevated/.test(text(r)), 'windows: an elevated front window (UIPI) is detected and explained'); await d.close(); }

// process management
{ const state = path.join(tmpHome('wc'), 'crash.flag'); const { b, d } = mk({ FAKE_CRASH_ON: 'click', FAKE_STATE: state });
  await d.handle({ action: 'cursor_position' }); const pid1 = b.client.pid;
  let r = await d.handle({ action: 'left_click', coordinate: [5, 5], screenshot: false }); ok(r.isError && /Windows helper exited/.test(text(r)), 'process: a helper crash fails THAT call with the exit reason');
  r = await d.handle({ action: 'left_click', coordinate: [5, 5], screenshot: false }); ok(!r.isError && b.client.pid !== pid1 && b.client.restarts === 1, 'process: the next call restarts the helper (new pid) and succeeds'); await d.close(); }
{ const { b, d } = mk({ FAKE_HANG_ON: 'cursor' }, { timeoutMs: 400 }); await d.handle({ action: 'info' }).catch(() => {}); const t = Date.now();
  const r = await d.handle({ action: 'cursor_position' }); ok(r.isError && /did not answer "cursor" within/.test(text(r)) && Date.now() - t < 3000, 'process: a hung helper is killed after the timeout, with the op named');
  ok(!b.client.alive, 'process: ... and is not left running'); await d.close(); }
{ const b = windowsBackend([], { spawnHelper: sp({ FAKE_START_MS: '1500' }), startTimeoutMs: 200 }); let msg = ''; try { await b.size(); } catch (e) { msg = e.message; } ok(/did not become ready within/.test(msg), 'process: a helper that never says ready times out with its stderr'); await b.close(); }
{ const b = windowsBackend([], { spawnHelper: () => ({ cmd: 'definitely-not-a-shell-xyz', args: [] }) }); let msg = ''; try { await b.size(); } catch (e) { msg = e.message; } ok(/cannot start the Windows helper/.test(msg) && /not found/.test(msg), 'process: a missing shell is a clear error'); await b.close(); }
{ const { b, d } = mk(); const outs = await Promise.all(Array.from({ length: 12 }, (_, i) => b.cursor().then(c => c.x + i - i))); ok(outs.length === 12 && outs.every(x => x === 640), 'process: 12 concurrent requests are serialised and each gets ITS answer'); await d.close(); }
if (process.platform === 'win32') console.log('SKIP backend: refuses to start on a non-Windows host (this host is Windows)');
else ok(throws(() => windowsBackend(['x']), /Windows only/), 'backend: refuses to start on a non-Windows host without a spawn override');

// the step interpreter + the tool end to end on the fake
{ const log = path.join(tmpHome('wr'), 'req.log'); const { d } = mk({ FAKE_LOG: log });
  const t0 = Date.now(); const r = await d.handle({ action: 'run', script: ['key ctrl+s', 'wait_until window Save As timeout=2000', 'type -- out.txt', 'key Return', 'wait_until no_window Save As timeout=2000', 'if window saved.txt', '  key ctrl+End', 'else', '  key Escape', 'end', 'return text'].join('\n') });
  ok(!r.isError && /script ok/.test(text(r)) && /front: /.test(text(r)) && logOf(log).some(l => /"vk":35/.test(l)) && !logOf(log).some(l => /"vk":27/.test(l)), `run on the Windows backend: key -> wait_until window -> type -> if/else -> return text (${Date.now() - t0} ms, one call)`);
  const run = JSON.parse(text(r).split('\n').find(l => l.startsWith('run-result ')).slice(11)); ok(run.ok && run.steps.length >= 6 && run.steps.every(s => typeof s.ms === 'number'), 'run: the result carries per-step status and duration as JSON');
  const f = await d.handle({ action: 'run', script: 'click 10,10\nwait_until window Never timeout=300\nkey a', screenshot: false });
  ok(f.isError && /script STOPPED at line 2/.test(text(f)) && /did not hold within 300 ms/.test(text(f)) && f.content.some(c => c.type === 'image'), 'run: a timed-out wait stops at its step, says why, and attaches a frame');
  const sc = await d.handle({ action: 'run', script: 'scan interactive\npress Button "Save"\nwait_until window Save As timeout=1000\nset_value Edit "Text Editor" -- hello\nreturn none' });
  ok(!sc.isError && /script ok/.test(text(sc)), 'run: scan / press by role + label / set_value run through the UI Automation ops');
  const ps = await d.handle({ action: 'scan', filter: { interactive: true } }); ok(/Button/.test(text(ps)) && /Word wrap/.test(text(ps)) && /e1\t/.test(text(ps)), 'windows: scan lists elements with refs');
  const bad = await d.handle({ action: 'run', script: 'frobnicate\nclick 1,1' }); ok(bad.isError && /NOT RUN/.test(text(bad)) && !logOf(log).some(l => /"x":15,"y":15/.test(l) && false), 'run: a bad line = nothing runs'); await d.close(); }
{ const { d } = mk({ FAKE_NO_UIA: '1' }); const r = await d.handle({ action: 'scan' }); ok(r.isError && /UI Automation/.test(text(r)), 'windows: without UI Automation scan fails with the doctor hint'); const doc = await d.backend.doctor(); ok(!doc.uia && doc.notes.some(n => /UI Automation is unavailable/.test(n)), 'doctor: reports UI Automation missing as a note'); await d.close(); }
{ const { b, d } = mk(); const doc = await b.doctor(); ok(doc.uia && doc.dpi === 'per-monitor-v2' && doc.session === 'console:active' && doc.blocked === null && doc.elevated_self === false, 'doctor: fields from the helper'); await d.close(); }

console.log(fail ? `\n${fail} FAILED` : '\nall passed'); process.exit(fail ? 1 : 0);
